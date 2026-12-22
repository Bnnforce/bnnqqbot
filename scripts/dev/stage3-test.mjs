// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');

import { mkdtempSync, rmSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 隔离：PLUGIN_HOME 在模块加载时从 QQBOT_DATA_DIR 解析，必须在任何 lib 导入前设置，
// 否则 AccountAccessService 会写进真实 ~/.dsh-qqbot（测试污染生产名单）。
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-owner-home-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;

const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };

// 1. owner-policy 纯函数
{
  const op = await import(NEW + '/lib/shared/owner-policy.js');
  ok('默认策略', JSON.stringify(op.normalizeOwnerPolicy(undefined)) === JSON.stringify({ source: 'merge', markOwner: true }));
  ok('非法值回默认', op.normalizeOwnerPolicy({ source: 'hack', markOwner: 'no' }).source === 'merge' && op.normalizeOwnerPolicy({ source: 'hack' }).markOwner === true);
  ok('markOwner=false 保留', op.normalizeOwnerPolicy({ source: 'config', markOwner: false }).markOwner === false);
  const cfg = ['C1', 'C2', 'C1', ' '], mem = ['M1', 'C1'];
  ok('merge 并集去重', JSON.stringify(op.resolveOwnerIds({ configOwners: cfg, memberOwners: mem, source: 'merge' })) === JSON.stringify(['C1', 'C2', 'M1']));
  ok('config 仅配置', JSON.stringify(op.resolveOwnerIds({ configOwners: cfg, memberOwners: mem, source: 'config' })) === JSON.stringify(['C1', 'C2']));
  ok('members 仅名单', JSON.stringify(op.resolveOwnerIds({ configOwners: cfg, memberOwners: mem, source: 'members' })) === JSON.stringify(['M1', 'C1']));
  ok('来源判定', op.ownerSourceOf('C1', { configOwners: cfg, memberOwners: mem }) === 'both'
    && op.ownerSourceOf('C2', { configOwners: cfg, memberOwners: mem }) === 'config'
    && op.ownerSourceOf('M1', { configOwners: cfg, memberOwners: mem }) === 'members'
    && op.ownerSourceOf('X', { configOwners: cfg, memberOwners: mem }) === '');
  const res = op.createOwnerResolver({ configOwners: () => cfg, memberOwners: () => mem, policy: () => ({ source: 'members' }) });
  ok('resolver 动态来源', res.isOwner('M1') === true && res.isOwner('C2') === false);
  ok('resolver 快照', res.snapshot().list.join(',') === 'M1,C1' && res.policy().source === 'members');
}

// 2. member-owners 读取（独立 PLUGIN_HOME 临时目录不可注入，用真实文件结构验证路径函数与容错）
{
  const mo = await import(NEW + '/lib/shared/member-owners.js');
  const p = mo.memberStorePath('/home/x/.dsh-qqbot', '1000000000');
  ok('路径含 sha256(appId)', /members-[0-9a-f]{64}\.json$/.test(p), p);
  ok('缺参数返回空', mo.memberStorePath('', '1') === '' && mo.memberStorePath('/x', '') === '');
  ok('读不存在→空名单', JSON.stringify(mo.readMemberOwners('/tmp/no-such-dir-xyz', '123')) === JSON.stringify({ owners: [], profiles: {} }));
}

// 3. base 统一主人解析（配置 + 面板名单）
{
  const ws = mkdtempSync(join(tmpdir(), 'bnn-owner-'));
  const { initBase } = await import(NEW + '/lib/base/index.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['CFG1'], ownerPolicy: { source: 'merge', markOwner: true } } });
  ok('配置主人可识别', b.isOwner('CFG1') === true);
  ok('非主人被拒', b.isOwner('NOBODY') === false);
  ok('ownerIds() 返回名单', Array.isArray(b.ownerIds()) && b.ownerIds().includes('CFG1'));
  ok('ownerPolicy() 返回策略', b.ownerPolicy().source === 'merge' && b.ownerPolicy().markOwner === true);
  ok('policy.isOwner 同步', b.policy.isOwner('CFG1') === true && b.policy.isOwner('X') === false);
  ok('policy.owners 同步', Array.isArray(b.policy.owners) && b.policy.owners.includes('CFG1'));
  ok('policy.check owner', b.policy.check({ actor: 'CFG1', require: 'owner' }).allowed === true && b.policy.check({ actor: 'X', require: 'owner' }).allowed === false);
  ok('policy.check self 主人可代', b.policy.check({ actor: 'CFG1', target: 'OTHER', require: 'self' }).allowed === true && b.policy.check({ actor: 'X', target: 'OTHER', require: 'self' }).allowed === false);
  ok('ownerSourceOf', b.ownerSourceOf('CFG1') === 'config');
  // 空名单 fail-closed
  const b2 = initBase({ workspace: ws, logger: quiet, config: { ownerIds: [] } });
  ok('空名单没人能当主人', b2.isOwner('ANYONE') === false);
  rmSync(ws, { recursive: true, force: true });
}

// 4. ★主人 turn-meta
{
  const { turnMetaText } = await import(NEW + '/lib/prompt/turn-meta.js');
  const baseMeta = { scope: 'group', senderName: 'Bnnforce', senderId: 'U1', mentioned: true, at: Date.now() - 60000, now: Date.now() };
  const tmOwner = turnMetaText({ ...baseMeta, isOwner: true });
  const tmOther = turnMetaText({ ...baseMeta, isOwner: false });
  const tmNone = turnMetaText(baseMeta);
  ok('主人标记第一行', tmOwner.split('\n')[0] === '★主人', JSON.stringify(tmOwner.split('\n')[0]));
  ok('非主人无标记', !tmOther.includes('★主人') && !tmNone.includes('★主人'));
  ok('其余字段保留', tmOwner.includes('QQ 群聊') && tmOwner.includes('Bnnforce') && tmOwner.includes('@ 了你') && /时间：\d{2}:\d{2}/.test(tmOwner));
}

// 5. AccountAccessService 统一主人判定（配置 + 面板名单 + 策略）
{
  const { AccountAccessService } = await import(NEW + '/lib/runtime/account-service.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const svc = new AccountAccessService({
    appId: '1000000000',
    ownerIds: ['CFG1'],
    ownerPolicy: { source: 'merge', markOwner: true },
    access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' },
  }, quiet);
  ok('配置主人', svc.isOwner('CFG1') === true);
  ok('非主人', svc.isOwner('X') === false);
  const st = svc.pairStatus();
  ok('pairStatus 带策略', st.ownerPolicy && st.ownerPolicy.source === 'merge' && typeof st.ownerSourceLabel === 'string', JSON.stringify(st.ownerPolicy));
  ok('pairStatus 主人含来源', st.owners.length === 1 && st.owners[0].openid === 'CFG1' && st.owners[0].source === 'config', JSON.stringify(st.owners));
  ok('pairStatus 暴露两来源', JSON.stringify(st.configOwnerIds) === JSON.stringify(['CFG1']) && Array.isArray(st.memberOwnerIds));
  // 面板名单增删（写 members 文件）
  svc.applyMember('owner', 'MEM1', '群友', 'c2c', '私聊');
  ok('面板添加后 merge 生效', svc.isOwner('MEM1') === true, 'MEM1=' + svc.isOwner('MEM1'));
  ok('来源=members', svc.pairStatus().owners.find((m) => m.openid === 'MEM1')?.source === 'members');
  // 切到 config：面板名单不生效
  svc.config.ownerPolicy = { source: 'config', markOwner: true };
  ok('仅配置策略下面板主人不生效', svc.isOwner('MEM1') === false && svc.isOwner('CFG1') === true);
  // 切到 members：配置主人不生效
  svc.config.ownerPolicy = { source: 'members', markOwner: true };
  ok('仅名单策略下配置主人不生效', svc.isOwner('CFG1') === false && svc.isOwner('MEM1') === true);
  // 撤销
  svc.config.ownerPolicy = { source: 'merge', markOwner: true };
  const rv = svc.revokePair('MEM1', 'owner');
  ok('撤销面板主人', rv.ok === true && svc.isOwner('MEM1') === false);
  const rv2 = svc.revokePair('CFG1', 'owner');
  ok('撤销配置主人时提示仍在配置', rv2.ok === true && /配置文件/.test(rv2.message), rv2.message);
  rmSync(TEST_HOME, { recursive: true, force: true });
}

console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
