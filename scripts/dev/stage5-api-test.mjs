// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-mapi-home-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };
const ws = mkdtempSync(join(tmpdir(), 'bnn-mapi-ws-'));
const modRoot = join(ws, 'Bot', 'modules');
const mk = (id, src) => {
  mkdirSync(join(modRoot, id), { recursive: true });
  writeFileSync(join(modRoot, id, 'module.prop'), 'id=' + id + '\nname=' + id + '\nversion=1.0.0\ndescription=t\n');
  writeFileSync(join(modRoot, id, 'index.mjs'), src);
};
mk('prov-a', `
export default { id: 'prov-a', name: 'A', version: '1.0.0', register(ctx) {
  ctx.provide('demo.echo', { hi: (x) => 'echo:' + x });
  ctx.turnContext({ name: 'demo.ctx', order: 530, text: (scope, peerId) => 'CTX:' + scope + ':' + peerId });
  ctx.onTurnEnd(async (p) => { globalThis.__turnEnd = p; });
  ctx.defineConfig({ fields: [{ key: 'n', type: 'number', label: 'N', default: 1, min: 0, max: 9 }] });
} };
`);
mk('prov-b', `
export default { id: 'prov-b', name: 'B', version: '1.0.0', register(ctx) {
  ctx.defineConfig({ fields: [{ key: 'n', type: 'number', label: 'N', default: 5, min: 0, max: 9 }] });
  ctx.tool({ name: 'demo_probe', description: 'p', parameters: {}, run: async () => ({
    echo: ctx.require('demo.echo')?.hi?.('x') ?? null,
    llmAvail: ctx.llm.available(),
    cardHasSend: typeof ctx.card.send === 'function',
    cfg: ctx.config,
  }) });
} };
`);
writeFileSync(join(modRoot, '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: ['prov-a', 'prov-b'] }));
const { initModules } = await import(NEW + '/lib/modules/index.js');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const mods = await initModules({ config: { cwd: ws, modulesEnabled: true, modulesAutoInstall: false, ownerIds: [] }, logger: quiet, workspace: ws, defaultEnabled: false });
ok('两模块加载', mods.loaded.length === 2, String(mods.loaded.length));
ok('capability 注册到 base', typeof mods.base.capability('demo.echo')?.hi === 'function');
ok('capabilityNames 含 demo.echo', mods.base.capabilityNames().includes('demo.echo'));
ok('turnContext 注册到 base', mods.base.turnContexts().some((x) => x.name === 'demo.ctx'));
ok('turnEnd 注册到 base', mods.base.turnEnds().length === 1);
ok('sink 暴露 contexts/turnEnds', mods.contexts.length === 1 && mods.turnEnds.length === 1);
// B 模块工具：跨模块能力 + llm/card 门面 + 配置
const tool = mods.tools.find((t) => t.name === 'demo_probe');
ok('模块工具存在', !!tool);
const out = await tool.run({});
ok('ctx.require 拿到 A 的能力', out.echo === 'echo:x', JSON.stringify(out.echo));
ok('ctx.llm 门面可用（无宿主时 available=false）', out.llmAvail === false);
ok('ctx.card 门面齐全', out.cardHasSend === true);
ok('ctx.config 默认值（按模块隔离）', out.cfg.n === 5, JSON.stringify(out.cfg));
// turn context 函数可调用
const tc = mods.base.turnContexts().find((x) => x.name === 'demo.ctx');
ok('turnContext.text 可调用', tc.text('group', 'G1') === 'CTX:group:G1');
// turnEnd 可调用（outbound 语义）
await mods.base.turnEnds()[0].fn({ scope: 'group', targetId: 'G1', herText: 'hi' });
ok('turnEnd 收到 payload', globalThis.__turnEnd && globalThis.__turnEnd.targetId === 'G1');
// prompt/install 能消费模块 turn contexts（无宿主 systemPrompt 会抛，这里只验证源码接线）
const instSrc = (await import('node:fs')).readFileSync(NEW + '/lib/prompt/install.js', 'utf8');
ok('install 接模块 turnContexts', /turnContexts/.test(instSrc) && /qqbot:mod:/.test(instSrc));
const outSrc = (await import('node:fs')).readFileSync(NEW + '/lib/transport/outbound.js', 'utf8');
ok('outbound 接 turnEnds', /turnEnds/.test(outSrc) && /item\.fn\(payload\)/.test(outSrc));
// 卸载模块 A：能力/上下文/钩子都清掉
const { getLoadedCtx } = await import(NEW + '/lib/modules/loader.js');
const actx = getLoadedCtx('prov-a');
ok('getLoadedCtx 可取', !!actx);
for (const d of (actx.owned.disposers || [])) { try { d(); } catch {} }
ok('dispose 后能力清空', mods.base.capability('demo.echo') === undefined);
ok('dispose 后 turnContext 清空', mods.base.turnContexts().length === 0);
ok('dispose 后 turnEnd 清空', mods.base.turnEnds().length === 0);
rmSync(ws, { recursive: true, force: true });
rmSync(TEST_HOME, { recursive: true, force: true });
console.log('RESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
