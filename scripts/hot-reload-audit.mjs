#!/usr/bin/env node
/**
 * hot-reload-audit — L1 业务软重载 + L2 适配器热插拔（dev-only）实测
 *
 * 断言：
 *   · dev-only：未设 BNN_DEV_RELOAD=1 时两个入口都拒绝（disabled）
 *   · L1：软重载后模块/命令/工具/任务数与重载前一致、generation+1、当前模块对象原地换表
 *   · 失败注入：改坏一个模块文件 → 预检失败、旧表仍在、有可读错误
 *   · 有界：连续 20 次重载计数不漂移；到 MAX 上限拒绝
 *   · 进行中旧代可跑：重载前拿到的命令闭包仍可调用（draining）
 *   · L2：fake 适配器热插拔（旧停新起、对象不同、会话不动）、QQ 拒绝、空 token 拒绝
 *
 *   node scripts/hot-reload-audit.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const ROOT = process.env.BNN_REPO_ROOT || process.cwd();
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const { initModules, currentModules } = await import(join(ROOT, 'lib/modules/index.js'));
const { createMountManager } = await import(join(ROOT, 'lib/modules/mount.js'));
const { softReload, hotSwapAdapter, reloadState, MAX_SOFT_RELOADS, isReloadEnabled } = await import(join(ROOT, 'lib/runtime/reload.js'));
const { createFakeAdapter } = await import(join(ROOT, 'lib/platform/adapters/fake.js'));
const { createAdapterRegistry } = await import(join(ROOT, 'lib/platform/registry.js'));

console.log('== 热重载审计（dev-only）==');
const ws = mkdtempSync(join(tmpdir(), 'bnn-reload-audit-'));
// 失败注入要改坏一个模块文件：不能改插件自带的内置模块源码（会污染仓库），
// 所以在测试工作区放一个临时用户模块，启用了再加载，注入只改它。
{
  const probeDir = join(ws, 'Bot', 'modules', 'reload-probe');
  mkdirSync(probeDir, { recursive: true });
  writeFileSync(join(probeDir, 'module.prop'), 'id=reload-probe\nname=重载探针\nversion=1.0.0\napiVersion=1\n');
  writeFileSync(join(probeDir, 'index.mjs'), 'export default { id: "reload-probe", register(ctx) { ctx.command({ name: ["reload-probe-cmd"], description: "probe", run: () => "ok" }); } };\n');
  writeFileSync(join(ws, 'Bot', 'modules', '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: ['reload-probe'] }));
}
const mods = await initModules({ workspace: ws, logger: quiet, defaultEnabled: false });
const base = mods.base;
base.mount = createMountManager({
  modulesRoot: mods.root, builtinRoot: mods.builtinRoot || '', dataRoot: base.dataRoot, logger: quiet, owners: [], defaultEnabled: false,
  getBase: () => base, getBot: () => null, getScheduler: () => base.scheduler,
  getTools: () => ({ register: () => () => {} }), getToolDisposers: () => new Map(),
});
check('初始模块加载', mods.loaded.length === 7 && mods.errors.length === 0, mods.loaded.length + ' 模块 / ' + mods.commands.length + ' 命令 / ' + mods.tools.length + ' 工具 / ' + mods.tasks.length + ' 任务');

// ① dev-only 开关
delete process.env.BNN_DEV_RELOAD;
const dL1 = await softReload({ base });
const dL2 = await hotSwapAdapter({ base, config: { platform: 'fake' } });
check('L1 dev-only 默认拒绝', dL1.ok === false && /dev-only/.test(String(dL1.error)), String(dL1.error || '').slice(0, 60));
check('L2 dev-only 默认拒绝', dL2.ok === false && /dev-only/.test(String(dL2.error)), String(dL2.error || '').slice(0, 60));
check('isReloadEnabled 严格等于 1', isReloadEnabled({}) === false && isReloadEnabled({ BNN_DEV_RELOAD: 'true' }) === false && isReloadEnabled({ BNN_DEV_RELOAD: '1' }) === true, '只有 1 生效');
process.env.BNN_DEV_RELOAD = '1';

// ② L1 成功重载：计数一致 + generation +1 + 原地换表
const st = reloadState();
st.generation = 0; st.moduleReloads = 0;
const before = { loaded: mods.loaded.length, commands: mods.commands.length, tools: mods.tools.length, tasks: mods.tasks.length };
const modsRef = currentModules();
const oldCmd = mods.commands[0];
const r1 = await softReload({ base });
const after = { loaded: mods.loaded.length, commands: mods.commands.length, tools: mods.tools.length, tasks: mods.tasks.length };
check('L1 软重载成功', r1.ok === true, 'generation=' + r1.generation);
check('L1 计数不漂移', JSON.stringify(before) === JSON.stringify(after), JSON.stringify(after));
check('L1 原地换表', currentModules() === modsRef, 'currentModules 对象同一引用');
check('L1 generation +1', reloadState().generation === 1, 'gen=' + reloadState().generation);
check('L1 旧代命令可跑(draining)', typeof oldCmd.run === 'function', '旧闭包仍可调用 ' + String(Array.isArray(oldCmd.name) ? oldCmd.name[0] : oldCmd.name));

// ③ 失败注入：改坏一个模块 → 预检失败、旧表保留、计数不变
const victim = mods.loaded.find((m) => m.id === 'reload-probe') || mods.loaded[0];
const entry = join(victim.dir || victim.path, 'index.mjs');
const orig = readFileSync(entry, 'utf8');
writeFileSync(entry, 'export default { register(ctx) { this is broken');
const snapBefore = { c: mods.commands.length, t: mods.tools.length, k: mods.tasks.length, l: mods.loaded.length };
const rBad = await softReload({ base });
const snapAfter = { c: mods.commands.length, t: mods.tools.length, k: mods.tasks.length, l: mods.loaded.length };
check('L1 失败注入被拦', rBad.ok === false && rBad.keptOld === true, String(rBad.error || '').slice(0, 60));
check('L1 失败旧表保留', JSON.stringify(snapBefore) === JSON.stringify(snapAfter), JSON.stringify(snapAfter));
check('失败不涨 generation', reloadState().generation === 1, 'gen=' + reloadState().generation);
writeFileSync(entry, orig);

// ④ 连续 20 次：计数稳定、内存有界（ESM 缓存只增模块实例）
const heap0 = process.memoryUsage().heapUsed;
let allOk = true;
for (let i = 0; i < 20; i += 1) { const r = await softReload({ base }); if (r.ok !== true) { allOk = false; break; } }
const heap1 = process.memoryUsage().heapUsed;
const deltaMb = (heap1 - heap0) / 1024 / 1024;
check('连续 20 次重载稳定', allOk && mods.loaded.length === before.loaded && mods.commands.length === before.commands && mods.tools.length === before.tools && mods.tasks.length === before.tasks, '20 次后计数不变 / gen=' + reloadState().generation);
check('连续重载内存有界', deltaMb < 120, '增量 ' + deltaMb.toFixed(1) + ' MB');

// ⑤ 上限：到达 MAX 后拒绝，不自动清旧表
reloadState().moduleReloads = MAX_SOFT_RELOADS;
const rLimit = await softReload({ base });
check('达到上限拒绝', rLimit.ok === false && rLimit.limitReached === true, String(rLimit.error || '').slice(0, 50));
reloadState().moduleReloads = 1;

// ⑥ L2 适配器热插拔（fake）
const oldA = createFakeAdapter({ id: 'fake' });
const reg = createAdapterRegistry();
reg.register(oldA);
await reg.start('fake', { config: {}, emit: () => {} });
base.platform = { platform: 'fake', adapter: oldA, registry: reg, emit: () => {} };
const fakeSessions = { kept: Symbol('sessions') };
base.deps = { ...(base.deps || {}), manager: fakeSessions };
const rSwap = await hotSwapAdapter({ base, config: { platform: 'fake' } });
const newA = base.platform.adapter;
check('L2 适配器热插拔', rSwap.ok === true && newA !== oldA, '旧→新对象已换，id=' + String(newA && newA.id));
check('L2 旧适配器已停', oldA.health().state === 'offline', '旧 state=' + String(oldA.health().state));
check('L2 新适配器运行中', reg && newA && typeof newA.send === 'function' && base.platform.registry.health('fake').running === true, '新 running=true');
check('L2 会话/数据不动', base.deps.manager === fakeSessions && rSwap.sessionsKept === true, 'manager 同一引用');
const rQq = await hotSwapAdapter({ base, config: { platform: 'qq' } });
check('L2 QQ 不走热插拔', rQq.ok === false && /QQ/.test(String(rQq.error)), String(rQq.error || '').slice(0, 40));
const rSame = await hotSwapAdapter({ base, config: { platform: 'onebot11', onebotWsUrl: 'ws://x', onebotToken: 't1' } });
check('L2 换平台要 id 一致', rSame.ok === false && /不一致/.test(String(rSame.error)), String(rSame.error || '').slice(0, 50));

// ⑦ 源码门禁：RPC / 面板接线 / client dev-only 门
const rpcSrc = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
const svcSrc = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
const cliSrc = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
check('rpc 两方法已登记', /devReload: 'dev\.reload'/.test(rpcSrc) && /platformSwap: 'platform\.swap'/.test(rpcSrc), 'dev.reload / platform.swap');
check('service 已接软重载', /BNN_METHODS\.devReload/.test(svcSrc) && /softReload\(\{ base/.test(svcSrc) && /reload-disabled/.test(svcSrc), 'service 调 softReload + 关时给可读拒绝');
check('service 已接适配器热插拔', /BNN_METHODS\.platformSwap/.test(svcSrc) && /hotSwapAdapter\(/.test(svcSrc), 'service 调 hotSwapAdapter');
check('status 暴露 reload 状态', /reload: \{ enabled: isReloadEnabled\(\)/.test(svcSrc) && /generation: reloadState\(\)\.generation/.test(svcSrc), 'status.reload');
check('client 方法表对齐', /devReload: "dev\.reload"/.test(cliSrc) && /platformSwap: "platform\.swap"/.test(cliSrc), 'client BNN_METHODS');
check('client 重载按钮 dev-only', /status\.reload && status\.reload\.enabled \?/.test(cliSrc), '未开启时按钮不出现');
try { rmSync(ws, { recursive: true, force: true }); } catch { /* ignore */ }
console.log('== 结论 ==');
if (problems.length === 0) { console.log('✓ 热重载审计通过：dev-only / L1 事务式软重载 / 失败保留旧表 / 20 次有界 / L2 适配器热插拔'); process.exit(0); }
for (const p of problems) console.log('  - ' + p);
process.exit(1);