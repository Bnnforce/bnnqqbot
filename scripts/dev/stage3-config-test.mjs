// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };

// 配置回显/保存：用 mock profile 目录验证 ownerPolicy 校验与落盘
const { createConfigRpcHandler } = await import(NEW + '/lib/runtime/config-routes.js');
const dir = mkdtempSync(join(tmpdir(), 'bnn-prof-'));
const current = { appId: '1000000000', ownerIds: ['CFG1'], ownerPolicy: { source: 'merge', markOwner: true }, access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' }, streaming: false };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
let updates = [];
const h = createConfigRpcHandler(quiet, {
  currentConfig: () => current,
  boundAppId: () => '1000000000',
  commands: () => [],
  onUpdateConfig: (patch) => { updates.push(patch); Object.assign(current, patch); return true; },
});
// get
const g = await h('config.get', {});
ok('config.get 成功', g.ok === true && g.value && g.value.config);
ok('回显 ownerPolicy 默认值', g.value.config.ownerPolicy && g.value.config.ownerPolicy.source === 'merge' && g.value.config.ownerPolicy.markOwner === true, JSON.stringify(g.value.config.ownerPolicy));
// set 合法
const s1 = await h('config.set', { ownerPolicy: { source: 'members', markOwner: false }, expectedAppId: '1000000000' });
ok('config.set 合法 ownerPolicy', s1.ok === true, JSON.stringify(s1));
ok('落盘值正确', updates.length === 1 && updates[0].ownerPolicy.source === 'members' && updates[0].ownerPolicy.markOwner === false, JSON.stringify(updates[0]));
// set 非法枚举
const s2 = await h('config.set', { ownerPolicy: { source: 'hack' }, expectedAppId: '1000000000' });
ok('非法 source 被拒', s2.ok === false && /ownerPolicy\.source/.test(s2.error?.message || ''), JSON.stringify(s2));
// set 非法字段
const s3 = await h('config.set', { ownerPolicy: { source: 'merge', extra: 1 }, expectedAppId: '1000000000' });
ok('ownerPolicy 未知字段被拒', s3.ok === false && /不支持修改字段/.test(s3.error?.message || ''), JSON.stringify(s3));
// set 非布尔 markOwner
const s4 = await h('config.set', { ownerPolicy: { markOwner: 'yes' }, expectedAppId: '1000000000' });
ok('非布尔 markOwner 被拒', s4.ok === false && /markOwner/.test(s4.error?.message || ''), JSON.stringify(s4));
// 部分提交只改 markOwner 保留 source（NESTED_MERGE）
const s5 = await h('config.set', { ownerPolicy: { markOwner: true }, expectedAppId: '1000000000' });
ok('部分提交保留 source', s5.ok === true && updates[updates.length-1].ownerPolicy.source === 'members' && updates[updates.length-1].ownerPolicy.markOwner === true, JSON.stringify(updates[updates.length-1]));
rmSync(dir, { recursive: true, force: true });
console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
