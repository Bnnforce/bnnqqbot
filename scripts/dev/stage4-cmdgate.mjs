// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-cmdgate-home-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };
const ws = mkdtempSync(join(tmpdir(), 'bnn-cmdgate-ws-'));
const { AccountAccessService } = await import(NEW + '/lib/runtime/account-service.js');
const { MemberStore } = await import(NEW + '/lib/runtime/member-store.js');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const svc = new AccountAccessService({
  appId: '1000000000', cwd: ws,
  ownerIds: ['OWNER1'], ownerPolicy: { source: 'merge', markOwner: true },
  access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'allowlist' },
}, quiet, { store: new MemberStore(TEST_HOME, '1000000000') });
// allowlist 模式：非主人被拒
ok('默认 allowlist：非主人被拒', /白名单/.test(svc.commandAccessError('OTHER') || ''));
ok('默认 allowlist：主人放行', svc.commandAccessError('OWNER1') === undefined);
// 写规则 gates.command=owner
mkdirSync(join(ws, 'Bot', '用户数据', 'config'), { recursive: true });
writeFileSync(join(ws, 'Bot', '用户数据', 'config', 'rules.json'), JSON.stringify({ version: 1, rules: { 'gates.command': 'owner' } }));
ok('gates.command=owner：非主人被拒', /仅主人/.test(svc.commandAccessError('OTHER') || ''));
ok('gates.command=owner：主人放行', svc.commandAccessError('OWNER1') === undefined);
// anyone
writeFileSync(join(ws, 'Bot', '用户数据', 'config', 'rules.json'), JSON.stringify({ version: 1, rules: { 'gates.command': 'anyone' } }));
ok('gates.command=anyone：所有人放行', svc.commandAccessError('OTHER') === undefined);
rmSync(ws, { recursive: true, force: true });
rmSync(TEST_HOME, { recursive: true, force: true });
console.log('RESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
