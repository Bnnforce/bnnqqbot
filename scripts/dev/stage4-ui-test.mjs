// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-rules-ui-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };

const ws = mkdtempSync(join(tmpdir(), 'bnn-rules-ui-ws-'));
const { initBase } = await import(NEW + '/lib/base/index.js');
const { createAdminHandler } = await import(NEW + '/lib/ui/service.js');
const { BNN_METHODS } = await import(NEW + '/lib/ui/rpc.js');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['OWNER1'] } });
const h = createAdminHandler({ getBase: () => b, getModules: () => ({ loaded: [], skipped: [], errors: [], root: ws }), logger: quiet });

// rules.list
const list = await h(BNN_METHODS.rulesList, {});
ok('rules.list 返回 ok', list.ok === true);
ok('带规则当前值', list.value.rules && list.value.rules['gates.owner'] === 'owner');
ok('带规则定义表', Array.isArray(list.value.specs) && list.value.specs.length === 9, String(list.value.specs?.length));
ok('带分组', Array.isArray(list.value.groups) && list.value.groups.length === 3);
ok('带规则文件路径', typeof list.value.file === 'string' && /rules\.json$/.test(list.value.file), list.value.file);
ok('带同步文档路径', Array.isArray(list.value.docs) && list.value.docs.length === 2);

// rules.set 合法
const set1 = await h(BNN_METHODS.rulesSet, { patch: { 'gates.play': 'owner_proxy', 'params.muteDefaultMinutes': 15 } });
ok('rules.set 合法', set1.ok === true, JSON.stringify(set1.error || ''));
ok('保存后当前值更新', set1.value.rules['gates.play'] === 'owner_proxy' && set1.value.rules['params.muteDefaultMinutes'] === 15);
ok('同步文档 2 份', Array.isArray(set1.value.synced) && set1.value.synced.length === 2);
ok('base.rules 同步生效', b.rules()['gates.play'] === 'owner_proxy');

// rules.set 非法
const bad1 = await h(BNN_METHODS.rulesSet, { patch: { 'gates.play': 'hack' } });
ok('非法枚举被拒', bad1.ok === false && /gates\.play/.test(bad1.error?.message || ''), bad1.error?.message);
const bad2 = await h(BNN_METHODS.rulesSet, { patch: { nope: 1 } });
ok('未知键被拒', bad2.ok === false && /不支持/.test(bad2.error?.message || ''));
const bad3 = await h(BNN_METHODS.rulesSet, {});
ok('缺 patch 被拒', bad3.ok === false && /patch/.test(bad3.error?.message || ''));
const bad4 = await h(BNN_METHODS.rulesSet, { patch: { 'params.muteMaxMinutes': 999999 } });
ok('超范围被拒', bad4.ok === false && /范围|之间/.test(bad4.error?.message || ''), bad4.error?.message);
ok('非法提交后值不变', b.rules()['gates.play'] === 'owner_proxy');

// 部分提交保留其它值
const set2 = await h(BNN_METHODS.rulesSet, { patch: { 'gates.admin': false } });
ok('部分提交保留', set2.ok === true && set2.value.rules['gates.admin'] === false && set2.value.rules['gates.play'] === 'owner_proxy' && set2.value.rules['gates.data'] === 'registry');

// 配置读取 ownerPolicy 与 rules 不冲突：rules 不进 config schema（独立文件）
const { ConfigSchema } = await import(NEW + '/lib/config.js');
ok('rules 不污染 config schema', ConfigSchema({ appId: '1' }).rules === undefined);

rmSync(ws, { recursive: true, force: true });
rmSync(TEST_HOME, { recursive: true, force: true });
console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
