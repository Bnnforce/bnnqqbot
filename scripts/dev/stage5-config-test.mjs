// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-mcfg-home-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };
const cs = await import(NEW + '/lib/modules/config-store.js');
// 1. store pure
{
  const dr = mkdtempSync(join(tmpdir(), 'bnn-mcfg-'));
  const fields = [
    { key: 'enabled', type: 'boolean', label: '启用', default: true },
    { key: 'mode', type: 'enum', label: '模式', default: 'a', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
    { key: 'cap', type: 'number', label: '上限', default: 2, min: 1, max: 10 },
    { key: 'note', type: 'string', label: '备注', default: '', max: 20 },
  ];
  ok('缺失回默认', cs.readModuleConfig(dr, 'm1', fields).cap === 2 && cs.readModuleConfig(dr, 'm1', fields).enabled === true);
  const s1 = cs.saveModuleConfig({ dataRoot: dr, id: 'm1', fields, patch: { cap: 5, mode: 'b' } });
  ok('保存成功', s1.ok === true && s1.values.cap === 5 && s1.values.mode === 'b');
  ok('落盘在 config/modules', existsSync(join(dr, 'config', 'modules', 'm1.json')));
  ok('重读生效', cs.readModuleConfig(dr, 'm1', fields).cap === 5);
  const bad = [
    [{ cap: 99 }, '超范围'], [{ cap: 1.5 }, '非整数'], [{ mode: 'z' }, '非法枚举'], [{ enabled: 'yes' }, '非布尔'], [{ nope: 1 }, '未知键'], [{ note: 'x'.repeat(30) }, '超长'],
  ];
  let rejected = 0;
  for (const [patch] of bad) { if (cs.saveModuleConfig({ dataRoot: dr, id: 'm1', fields, patch }).ok === false) rejected++; }
  ok('6 类非法补丁全部拒绝', rejected === 6, String(rejected));
  ok('非法后值不变', cs.readModuleConfig(dr, 'm1', fields).cap === 5);
  // 坏 JSON → 默认
  writeFileSync(join(dr, 'config', 'modules', 'm1.json'), '{bad');
  ok('坏文件回默认', cs.readModuleConfig(dr, 'm1', fields).cap === 2);
  // 未知键丢弃 + 非法值回默认
  writeFileSync(join(dr, 'config', 'modules', 'm1.json'), JSON.stringify({ version: 1, values: { cap: 999, mode: 'b', hack: 1 } }));
  const r = cs.readModuleConfig(dr, 'm1', fields);
  ok('磁盘非法值回默认', r.cap === 2 && r.mode === 'b' && r.hack === undefined);
  rmSync(dr, { recursive: true, force: true });
}
// 2. loader ctx: defineConfig / ctx.config live / saveConfig / emit
{
  const ws = mkdtempSync(join(tmpdir(), 'bnn-mcfg-ws-'));
  const modRoot = join(ws, 'Bot', 'modules');
  mkdirSync(join(modRoot, 'cfg-demo'), { recursive: true });
  writeFileSync(join(modRoot, 'cfg-demo', 'module.prop'), 'id=cfg-demo\nname=配置示例\nversion=1.0.0\ndescription=测试\n');
  writeFileSync(join(modRoot, 'cfg-demo', 'index.mjs'), `
export default {
  id: 'cfg-demo', name: '配置示例', version: '1.0.0',
  register(ctx) {
    const c = ctx.defineConfig({
      title: '配置示例',
      fields: [
        { key: 'greet', type: 'boolean', label: '打招呼', default: true, help: '是否打招呼' },
        { key: 'times', type: 'number', label: '次数', default: 1, min: 0, max: 5 },
      ],
    });
    ctx.command({ name: ['cfgtest'], description: 't', run: async () => JSON.stringify({ cfg: ctx.config, emit: await ctx.emit('tick', { at: Date.now() }) }) });
    ctx.tool({ name: 'cfg_probe', description: 'p', parameters: {}, run: async () => ({ cfg: ctx.config }) });
  },
};
`);
  writeFileSync(join(modRoot, '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: ['cfg-demo'] }));
  const { initModules } = await import(NEW + '/lib/modules/index.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const mods = await initModules({ config: { cwd: ws, modulesEnabled: true, modulesAutoInstall: false, ownerIds: [] }, logger: quiet, workspace: ws, defaultEnabled: false });
  ok('模块声明配置进 sink.configs', !!(mods.configs && mods.configs['cfg-demo'] && mods.configs['cfg-demo'].fields.length === 2));
  ok('配置默认值可读', mods.configs['cfg-demo'].defaults.greet === true && mods.configs['cfg-demo'].defaults.times === 1);
  const loaded = mods.loaded.find((l) => l.id === 'cfg-demo');
  ok('模块已加载', !!loaded);
  // command via mods.commands
  const cmd = mods.commands.find((c) => String(c.name).includes('cfgtest'));
  const out = await cmd.run({ senderId: 'U1', groupId: 'G', text: '/cfgtest', scope: 'group' });
  const parsed = JSON.parse(out);
  ok('ctx.config 在命令里可读', parsed.cfg.greet === true && parsed.cfg.times === 1);
  ok('ctx.emit 走基础层总线', parsed.emit && parsed.emit.ok === true);
  // 写配置 → 实时生效
  const sv = mods.base.saveRules; // noop
  // use loader ctx via getLoadedCtx
  const { getLoadedCtx } = await import(NEW + '/lib/modules/loader.js');
  const mctx = getLoadedCtx('cfg-demo');
  const w = mctx.saveConfig({ greet: false, times: 3 });
  ok('ctx.saveConfig 保存', w.ok === true && w.values.greet === false && w.values.times === 3);
  ok('ctx.config 立即反映新值', mctx.config.greet === false && mctx.config.times === 3);
  ok('配置文件落盘', existsSync(join(mods.base.dataRoot, 'config', 'modules', 'cfg-demo.json')));
  // 非法值拒绝
  const bad = mctx.saveConfig({ times: 99 });
  ok('非法配置拒绝且不落盘', bad.ok === false && mctx.config.times === 3);
  // 面板 RPC
  const { createAdminHandler } = await import(NEW + '/lib/ui/service.js');
  const { BNN_METHODS } = await import(NEW + '/lib/ui/rpc.js');
  const h = createAdminHandler({ getBase: () => mods.base, getModules: () => ({ ...mods, loaded: mods.loaded, skipped: mods.skipped, errors: mods.errors, root: mods.root, configs: mods.configs }), logger: quiet });
  const list = await h(BNN_METHODS.modulesList, {});
  const item = (list.value.items || []).find((x) => x.id === 'cfg-demo');
  ok('modules.list 带 config 字段', !!(item && item.config && item.config.fields.length === 2 && item.config.values.times === 3), JSON.stringify(item && item.config && item.config.values));
  const got = await h(BNN_METHODS.modulesConfig, { id: 'cfg-demo' });
  ok('modules.config 读', got.ok === true && got.value.values.greet === false);
  const set = await h(BNN_METHODS.modulesConfigSet, { id: 'cfg-demo', patch: { times: 4 } });
  ok('modules.config.set 写', set.ok === true && set.value.values.times === 4);
  const badSet = await h(BNN_METHODS.modulesConfigSet, { id: 'cfg-demo', patch: { times: 99 } });
  ok('非法配置被 RPC 拒', badSet.ok === false);
  const notFound = await h(BNN_METHODS.modulesConfig, { id: 'nope' });
  ok('未声明配置的模块被拒', notFound.ok === false);
  rmSync(ws, { recursive: true, force: true });
}
rmSync(TEST_HOME, { recursive: true, force: true });
console.log('RESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
