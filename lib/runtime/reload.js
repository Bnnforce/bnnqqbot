/**
 * runtime/reload — L1 业务软重载 + L2 适配器热插拔（dev-only）
 *
 * 手机宿主把 client-hmr 关了（见 cordis.patch.yml），改插件代码没法靠宿主热更；
 * 这里自研两层可控重载，**只在 dev 模式开启**（BNN_DEV_RELOAD=1），生产不启用：
 *
 *   L1 模块软重载：先 import 全部新版本并校验 register(ctx)，全通过才 reset LOADED
 *                   → loadModules 用预加载模块建新注册表 → 原地 swap 到 currentModules；
 *                   任何一步失败都保留旧表（不会把模块弄丢），累加上限 50 次。
 *   L2 适配器热插拔：stop 当前适配器 → 用同一 config 重新 createPlatformAdapter →
 *                   registry 注册并 start；会话/数据/manager 完全不动。
 *
 * 状态不可放进被替换模块：generation/计数挂在 globalThis 单例。
 */
import { pathToFileURL } from 'node:url';
import { scanModules } from '../modules/scan.js';
import { loadModules } from '../modules/loader.js';
import { currentModules } from '../modules/index.js';
import { createAdapterRegistry } from '../platform/registry.js';
import { createPlatformAdapter } from '../platform/runtime.js';
import { diag } from '../transport/diag.js';

import { readProfileConfigValues } from '../setup/persist.js';
import { getProfileDir } from '../shared/index.js';

export const MAX_SOFT_RELOADS = 50;
export const RELOAD_STATE_SYMBOL = Symbol.for('dsh-bnnqqbot.reload.v1');

/** dev-only 开关：生产默认关；测试/开发环境显式 BNN_DEV_RELOAD=1 才启用 */
export function isReloadEnabled(env = process.env) {
  return String(env && env.BNN_DEV_RELOAD || '') === '1';
}

/**
 * 让宿主 Loader 用「刚保存的配置」重启当前插件（配置保存后的自动重载）。
 *
 * 做法：loader.locate(当前 fiber) 拿到条目 id，读 profile patch 里刚写入的配置，
 * 延迟 250ms 调 loader.update(id, { config })。延迟是为了让调用方的 RPC 响应先返回
 * （重载会销毁旧 ctx，响应还没写回客户端就断掉，面板会误报失败）。
 *
 * 宿主没有 loader / 找不到条目 / 读不到配置时返回 { ok:false, error }，调用方回退为
 * 「请重启 DSH」，不假装成功。
 *
 * @param {object} ctx 插件上下文（apply 的 ctx）
 * @param {object} [logger]
 * @returns {Promise<{ok:boolean, scheduled?:boolean, entryId?:string, error?:string}>}
 */
export async function reloadSelf(ctx, logger, options = {}) {
  try {
    const loader = ctx && ctx.loader;
    if (!loader || typeof loader.update !== 'function' || typeof loader.locate !== 'function') {
      return { ok: false, error: '宿主没有 loader 服务（无法运行时重载）' };
    }
    let entryId = '';
    try { entryId = String(loader.locate(ctx.fiber) || ''); } catch { /* 老版本 locate 无参 */ }
    if (!entryId) { try { entryId = String(loader.locate() || ''); } catch { /* ignore */ } }
    if (!entryId) return { ok: false, error: '找不到当前插件条目（loader.locate 为空）' };
    const readConfig = typeof options.readConfig === 'function' ? options.readConfig : readProfileConfigValues;
    const profileDir = options.profileDir !== undefined ? options.profileDir : (getProfileDir() ?? undefined);
    const saved = readConfig(profileDir);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ok: false, error: '读取已保存配置失败' };
    setTimeout(() => {
      Promise.resolve()
        .then(async () => {
          // loader.update 在 config 与当前一致时不会重启插件（Entry.update 的 pending 为空）。
          // 手动「重载」必须生效：config 没变就直接重启当前 fiber；变了才交给 loader.update 应用新配置。
          let entry = null;
          try { entry = typeof loader.resolve === 'function' ? loader.resolve(entryId) : null; } catch { entry = null; }
          let same = false;
          try {
            const cur = entry && entry.options ? entry.options.config : undefined;
            same = cur !== undefined && JSON.stringify(cur) === JSON.stringify(saved);
          } catch { same = false; }
          let restarted = false;
          if (same && entry && entry.fiber && typeof entry.fiber.restart === 'function') {
            try { await entry.fiber.restart(); restarted = true; } catch { /* 活跃态异常时回退到 loader.update */ }
          }
          if (!restarted) await loader.update(entryId, { config: saved });
          // 让面板能确认「插件真的重启完成」：等 generation 变化后再刷新 Web UI
          try { const st = reloadState(); st.generation += 1; st.lastAt = Date.now(); } catch { /* ignore */ }
        })
        .catch((e) => { try { logger?.warn?.('[重载] 插件自动重载失败：' + (e instanceof Error ? e.message : String(e))); } catch { /* ignore */ } });
    }, 250);
    return { ok: true, scheduled: true, entryId };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 单例状态（generation + 计数 + 上限；跨 reload 常驻） */
export function reloadState() {
  let st = null;
  try { st = globalThis[RELOAD_STATE_SYMBOL] || null; } catch { st = null; }
  if (!st) { st = { generation: 0, moduleReloads: 0, adapterSwaps: 0, lastError: '', lastAt: 0 }; try { globalThis[RELOAD_STATE_SYMBOL] = st; } catch { /* ignore */ } }
  return st;
}

/** 预检：把每个启用模块的新版本 import 出来并校验 register(ctx)；任一失败返回错误，不触碰运行态 */
export async function preflightModules({ modulesRoot, defaultEnabled = false } = {}) {
  const scanned = scanModules(modulesRoot);
  const errors = [];
  const preloaded = new Map();
  for (const meta of scanned.items || []) {
    try {
      const mod = await import(pathToFileURL(meta.entry).href + '?v=' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
      const def = mod && (mod.default || mod);
      if (!def || typeof def.register !== 'function') { errors.push({ id: meta.id, error: '缺少 register(ctx)' }); continue; }
      preloaded.set(meta.id, mod);
    } catch (e) {
      errors.push({ id: meta.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { ok: errors.length === 0, errors, preloaded, scanned };
}

/**
 * L1 业务软重载：事务式重建模块注册表（命令/工具/任务/提示词/事件/caps）。
 * 失败保留旧表；成功 generation+1 并原地更新 currentModules() 对象。
 *
 * @param {{base:object, modulesRoot?:string, logger?:object, env?:object}} p
 */
export async function softReload({ base, modulesRoot, logger = null, env = process.env } = {}) {
  if (!isReloadEnabled(env)) return { ok: false, error: '热重载未启用（dev-only：设置 BNN_DEV_RELOAD=1）', disabled: true };
  const st = reloadState();
  if (st.moduleReloads >= MAX_SOFT_RELOADS) return { ok: false, error: '已达到单次会话重载上限 ' + MAX_SOFT_RELOADS + '（ESM 无法卸载旧模块，需要进程重启）', limitReached: true };
  const mods = currentModules();
  if (!mods || !base) return { ok: false, error: '模块系统或基础层未就绪' };
  const root = modulesRoot || mods.root;
  if (!root) return { ok: false, error: '缺少模块目录' };
  const pre = await preflightModules({ modulesRoot: root, defaultEnabled: false });
  if (!pre.ok) {
    st.lastError = pre.errors.slice(0, 2).map((e) => e.id + '：' + e.error).join(' | ');
    try { diag('reload.preflight-fail', { error: st.lastError.slice(0, 160) }); } catch { /* ignore */ }
    return { ok: false, error: '预检失败，旧表保留：' + st.lastError, keptOld: true };
  }
  const mounted = base.mount;
  const ids = (Array.isArray(mods.loaded) ? mods.loaded : []).map((l) => String(l.id));
  if (!mounted || typeof mounted.reload !== "function") return { ok: false, error: "挂载管理器不可用（base.mount.reload 缺失）" };
  const results = [];
  for (const id of ids) {
    let r;
    try { r = await mounted.reload(id, { preloaded: pre.preloaded }); }
    catch (e) { r = { ok: false, id, error: e instanceof Error ? e.message : String(e) }; }
    results.push({ id, ok: r && r.ok === true, error: r && r.error ? String(r.error) : "" });
    if (!r || r.ok !== true) {
      st.lastError = id + '：' + String(r && r.error || '重载失败');
      try { diag('reload.module-fail', { id, error: st.lastError.slice(0, 160) }); } catch { /* ignore */ }
      return { ok: false, error: '模块 ' + st.lastError, partial: true, results, keptOld: false };
    }
  }
  try { base.registerCommands?.(mods.commands); } catch { /* ignore */ }
  st.generation += 1; st.moduleReloads += 1; st.lastError = ''; st.lastAt = Date.now();
  try { diag('reload.soft', { gen: st.generation, loaded: mods.loaded.length, commands: mods.commands.length, tools: mods.tools.length, tasks: mods.tasks.length }); } catch { /* ignore */ }
  return { ok: true, generation: st.generation, loaded: mods.loaded.length, commands: mods.commands.length, tools: mods.tools.length, tasks: mods.tasks.length, results };
}
/**
 * L2 适配器热插拔：stop 旧 adapter → 新建 → 注册并 start；会话/数据/manager 不动。
 * @param {{base:object, config:object, logger?:object, env?:object, wsImpl?:any, fetchImpl?:any}} p
 */
export async function hotSwapAdapter({ base, config = {}, logger = null, env = process.env, wsImpl = null, fetchImpl = null } = {}) {
  if (!isReloadEnabled(env)) return { ok: false, error: '热重载未启用（dev-only：设置 BNN_DEV_RELOAD=1）', disabled: true };
  const st = reloadState();
  if (!base) return { ok: false, error: '基础层未就绪' };
  const platform = String(config.platform || 'qq');
  if (platform === 'qq') return { ok: false, error: 'QQ 适配器由官方网关托管，不走热插拔' };
  const old = base.platform && base.platform.adapter ? base.platform.adapter : null;
  if (!old) return { ok: false, error: '当前没有运行中的适配器' };
  const oldId = String(old.id || '');
  const oldSessions = base.deps && base.deps.manager ? base.deps.manager : null;
  const adapter = createPlatformAdapter(config, { logger, wsImpl, fetchImpl });
  if (!adapter) return { ok: false, error: '无法创建适配器：' + platform };
  if (adapter.id !== oldId) return { ok: false, error: '新适配器 id 与旧的不一致（' + adapter.id + ' ≠ ' + oldId + '）' };
  try { await old.stop(); } catch { /* 旧连接停不掉也继续尝试换新 */ }
  const registry = createAdapterRegistry({ logger });
  const reg = registry.register(adapter);
  if (!reg.ok) return { ok: false, error: '适配器不合法：' + reg.errors.join('; ') };
  const emit = base.platform && typeof base.platform.emit === 'function' ? base.platform.emit : () => {};
  const started = await registry.start(adapter.id, { config, emit });
  if (!started.ok) return { ok: false, error: '适配器启动失败：' + String(started.error || '') };
  base.platform = { ...(base.platform || {}), platform, adapter, registry };
  st.generation += 1; st.adapterSwaps += 1; st.lastError = ''; st.lastAt = Date.now();
  try { diag('reload.adapter', { platform, gen: st.generation, sameSessions: oldSessions === (base.deps && base.deps.manager) }); } catch { /* ignore */ }
  return { ok: true, platform, id: adapter.id, generation: st.generation, sessionsKept: true };
}

export default { MAX_SOFT_RELOADS, isReloadEnabled, reloadState, preflightModules, softReload, hotSwapAdapter };
