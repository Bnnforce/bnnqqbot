/**
 * modules/mount — 挂载系统
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么需要它
 *
 * 模块原来只在启动时加载一次，启停必须重启整个 DSH。这个管理器让
 * **挂载 / 卸载 / 重载** 都变成运行时操作。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 一个模块挂载时注册了五类东西，卸载时都要撤干净
 *
 *   commands  斜杠命令     → bot.slashCommands.unregister
 *   tools     模型工具     → toolsRegistry.register 返回的 disposer
 *   tasks     定时任务     → scheduler.remove
 *   prompts   提示词段     → 记在 mods.prompts（filter 掉）
 *   events    事件订阅     → 记在 mods.events（filter 掉）
 *
 * 漏一样就会出现「卸载了还在跑」「重载后命令重复」这类问题。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 状态
 *
 *   未挂载（stopped）   —— 在 _state.json 的 disabled 里
 *   已挂载（mounted）   —— 在 LOADED 里，命令/工具/任务都生效
 *   加载失败（failed）  —— register 抛错
 *
 * @module dsh-bnnqqbot/modules/mount
 */
import { currentModules } from './index.js';
import { forgetLoaded, getLoadedCtx, loadModules } from './loader.js';
import { scanModules } from './scan.js';
import { pathToFileURL } from 'node:url';
import { setEnabled } from './state.js';
import { ensureHostDefinition, wrapModuleTool } from '../base/tools/register.js';

/** 每个模块挂载时拿到的资源，卸载时按这个撤 */
const mounted = new Map();

/**
 * 创建挂载管理器。
 *
 * @param {{
 *   modulesRoot: string, dataRoot: string, logger?: object,
 *   owners?: string[], defaultEnabled?: boolean,
 *   getBase: () => object, getBot: () => object,
 *   getTools: () => object, getScheduler: () => object,
 * }} p
 */
export function createMountManager(p) {
  const { modulesRoot, builtinRoot = '', dataRoot, logger = console, owners = [], defaultEnabled = false } = p;
  /** 4.0：内置模块固化在插件目录；挂载/重载/状态都要同时看内置根与用户根 */
  const scanRoots = () => {
    const seen = new Set();
    const items = [];
    const errors = [];
    for (const root of [builtinRoot, modulesRoot].filter(Boolean)) {
      let s;
      try { s = scanModules(root); } catch { continue; }
      for (const it of s.items || []) { if (seen.has(it.id)) continue; seen.add(it.id); items.push(it); }
      errors.push(...(s.errors || []));
    }
    return { items, errors };
  };
  const rootOf = (id) => {
    const sid = String(id);
    if (builtinRoot) {
      try { if ((scanModules(builtinRoot).items || []).some((m) => String(m.id) === sid)) return builtinRoot; } catch { /* ignore */ }
    }
    return modulesRoot;
  };
  const getBase = p.getBase;
  const getBot = p.getBot;
  const getTools = p.getTools;
  const getScheduler = p.getScheduler;

  // 启动时已经加载好的模块，也要登记进 mounted ——
  // 否则对它们 unmount 时拿不到 toolDisposers，工具会残留。
  try {
    const boot = currentModules();
    for (const rec of (boot?.loaded || [])) {
      const id = String(rec.id);
      if (!mounted.has(id)) mounted.set(id, { at: Date.now(), from: 'boot' });
    }
  } catch { /* ignore */ }

  const log = (msg) => { try { logger?.info?.('[挂载] ' + msg); } catch { /* ignore */ } };
  const warn = (msg) => { try { logger?.warn?.('[挂载] ' + msg); } catch { /* ignore */ } };

  /** 模块 id + 合并包子作用域 id 的集合（卸载要一并清掉子引擎注册） */
  function idSetOf(id) {
    const s = new Set([String(id)]);
    try { const c = getLoadedCtx(String(id)); for (const x of (c && c.subScopeIds ? c.subScopeIds : [])) s.add(String(x)); } catch { /* ignore */ }
    return s;
  }
  /** 从 mods 的某个数组里剔除该模块的项（含子作用域） */
  function dropFrom(mods, key, id) {
    if (!mods || !Array.isArray(mods[key])) return 0;
    const ids = id instanceof Set ? id : idSetOf(id);
    const before = mods[key].length;
    mods[key] = mods[key].filter((x) => !ids.has(String(x?.module ?? '')));
    return before - mods[key].length;
  }

  /**
   * 卸载一个模块：把五类注册全撤掉。
   *
   * @param {string} id
   * @returns {{ok:boolean, removed?:object, error?:string}}
   */
  function unmount(id) {
    const sid = String(id);
    const mods = currentModules();
    const rec = mounted.get(sid);
    const ids = idSetOf(sid);
    const removed = { commands: 0, tools: 0, tasks: 0, prompts: 0, events: 0, disposers: 0 };

    // ── 顺序很重要 ──
    //
    // ① 先把外部注册撤掉（slash / scheduler / toolsRegistry）。
    //    它们要靠 mods.commands 等查询，所以必须在 disposer 链清空之前跑；
    //    反过来的话 mods.commands 已经是空的，一个都撤不掉。
    //
    // ② 再跑模块自己的 disposer 链，清 mods 内部表（含去重 Set）。

    // ① 斜杠命令
    let botReady = false;
    try {
      const slash = getBot()?.slashCommands;
      botReady = !!(slash && typeof slash.unregister === 'function');
      const list = (mods?.commands || []).filter((c) => ids.has(String(c?.module ?? '')));
      if (slash && typeof slash.unregister === 'function') {
        for (const c of list) {
          for (const n of (Array.isArray(c.name) ? c.name : [c.name])) {
            try { slash.unregister(n); removed.commands += 1; } catch { /* ignore */ }
          }
        }
      }
    } catch (e) { warn('注销命令失败 ' + sid + '：' + (e instanceof Error ? e.message : String(e))); }

    // ② 模型工具
    //
    // 两条来源都要走：
    //   · rec.toolDisposers —— 运行时 mount 的模块，注册时直接记下的
    //   · 全局 Map         —— 启动时加载的模块，disposer 在 registerAllTools 手里
    // 漏掉第二条的话，卸载启动时加载的模块时工具会残留在宿主注册表里。
    try {
      const done = new Set();
      for (const dispose of (rec?.toolDisposers || [])) {
        try { dispose(); removed.tools += 1; done.add(dispose); } catch { /* ignore */ }
      }
      const all = typeof p.getToolDisposers === 'function' ? p.getToolDisposers() : null;
      if (all && typeof all.get === 'function') {
        for (const t of (mods?.tools || []).filter((x) => ids.has(String(x?.module ?? '')))) {
          const d = all.get(String(t.name));
          if (typeof d === 'function' && !done.has(d)) {
            try { d(); removed.tools += 1; } catch { /* ignore */ }
          }
        }
      }
    } catch { /* ignore */ }

    // ③ 定时任务
    try {
      const sched = getScheduler();
      if (sched && typeof sched.remove === 'function') {
        for (const t of (mods?.tasks || []).filter((x) => ids.has(String(x?.module ?? '')))) {
          try { if (sched.remove(t.id)) removed.tasks += 1; } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }

    // ④ 模块自己的 disposer 链（清 mods 内部表 + 去重 Set + caps + 事件退订）
    try {
      const ctx = getLoadedCtx(sid);
      const ds = ctx?.owned?.disposers;
      if (Array.isArray(ds)) {
        for (const d of ds) { try { d(); removed.disposers += 1; } catch { /* ignore */ } }
      }
    } catch { /* ignore */ }

    // ⑤ 兜底 filter（disposer 链万一漏了某样，这里再扫一遍）
    removed.prompts = dropFrom(mods, 'prompts', ids);
    removed.events = dropFrom(mods, 'events', ids);
    try { if (mods && mods.configs) delete mods.configs[sid]; } catch { /* ignore */ }
    dropFrom(mods, 'commands', ids);
    dropFrom(mods, 'tools', ids);
    dropFrom(mods, 'tasks', ids);

    // ⑥ 去重表（disposer 链已处理，这里兜底）
    try {
      const dead = (mods?.tools || []).filter((t) => ids.has(String(t?.module ?? '')));
      for (const t of dead) mods.toolNames?.delete?.(String(t.name));
      const deadTasks = (mods?.tasks || []).filter((t) => ids.has(String(t?.module ?? '')));
      for (const t of deadTasks) mods.taskIds?.delete?.(String(t.id));
    } catch { /* ignore */ }

    // ⑦ caps
    try {
      for (const name of (rec?.caps || [])) {
        if (mods && mods.caps && Object.prototype.hasOwnProperty.call(mods.caps, name)) delete mods.caps[name];
      }
    } catch { /* ignore */ }
    // ⑥ 从「已加载」表忘掉，并同步全局 loaded（否则面板还显示它）
    try {
      forgetLoaded(sid);
      if (mods && Array.isArray(mods.loaded)) {
        mods.loaded = mods.loaded.filter((l) => String(l?.id ?? '') !== sid);
      }
    } catch { /* ignore */ }
    mounted.delete(sid);

    log('已卸载 ' + sid + '（disposer ' + removed.disposers + ' 个；命令 ' + removed.commands + ' / 工具 ' + removed.tools + ' / 任务 ' + removed.tasks
      + (botReady ? '' : ' / ⚠️ bot 未连接，命令无法从列表移除') + '）');
    return { ok: true, removed, botReady };
  }

  /**
   * 挂载一个模块。
   *
   * @param {string} id
   * @returns {Promise<{ok:boolean, id:string, error?:string}>}
   */
  async function mount(id, opts = {}) {
    const sid = String(id);
    const mods = currentModules();
    if (!mods) return { ok: false, id: sid, error: '模块系统未初始化' };

    // 已经在挂载状态 → 先卸再挂（等价于 reload）
    if (mounted.has(sid)) unmount(sid);

    // 让加载器认为它是启用的（否则 loadModules 会 skip）
    try { setEnabled(modulesRoot, sid, true); } catch { /* ignore */ }

    const before = {
      commands: new Set((mods.commands || []).map((c) => c.name)),
      tools: new Set((mods.tools || []).map((t) => t.name)),
    };

    try {
      // 只加载这一个（loadModules 会扫全部，但已加载的会被 skip，所以实际只加载新的那个）
      const fromBuiltin = Boolean(builtinRoot) && rootOf(sid) === builtinRoot;
      const r = await loadModules(fromBuiltin
        ? { modulesRoot: builtinRoot, stateRoot: modulesRoot, dataRoot, logger, defaultEnabled: true, owners, base: getBase(), preloaded: opts.preloaded || null, fixedBuiltin: true }
        : { modulesRoot, stateRoot: modulesRoot, dataRoot, logger, defaultEnabled, owners, base: getBase(), preloaded: opts.preloaded || null, skipBuiltin: true });

      const err = (r.errors || []).find((e) => String(e.id ?? '') === sid);
      if (err) return { ok: false, id: sid, error: err.error || '加载失败' };

      // ★ 只把**本次新挂载**的模块并进全局列表。
      //
      // loadModules 每次运行只返回「这一轮新加载的」——已加载的会进 skipped
      // （reason: '已加载'），不在 r.loaded 里。
      // 所以直接用 r.loaded 覆盖全局 = 把其它模块全抹掉（踩过：
      // 装完一个示例模块，其它所有模块在面板里变成「已停用」）。
      try {
        if (mods && Array.isArray(mods.loaded) && Array.isArray(r.loaded)) {
          const have = new Set(mods.loaded.map((l) => String(l?.id ?? '')));
          for (const item of r.loaded) {
            if (item && !have.has(String(item.id))) mods.loaded.push(item);
          }
        }
        // errors 用新的（失败的模块要能显示）；skipped 同理但要排除「已加载」
        if (mods && Array.isArray(r.errors)) mods.errors = r.errors;
      } catch { /* 写不回也不影响注册 */ }

      // loadModules 每次都新建 sink —— 新注册的东西必须合并回全局的 mods，
      // 否则 mods.commands 还是旧数组，新挂载的模块看起来「没生效」。
      try {
        for (const k of ['commands', 'tools', 'tasks', 'prompts', 'events']) {
          const fresh = r.sink?.[k];
          if (Array.isArray(fresh) && fresh.length > 0 && Array.isArray(mods[k])) {
            const seen = new Set(mods[k]);
            for (const item of fresh) if (!seen.has(item)) mods[k].push(item);
          }
        }
        if (r.sink?.caps && typeof r.sink.caps === 'object' && mods.caps) {
          Object.assign(mods.caps, r.sink.caps);
        }
        if (r.sink?.configs && typeof r.sink.configs === 'object') {
          mods.configs = mods.configs || {};
          Object.assign(mods.configs, r.sink.configs);
        }
        // 去重表是 Set，push 不适用 —— 得逐个 add
        for (const t of (r.sink?.tools || [])) mods.toolNames?.add?.(String(t.name));
        for (const t of (r.sink?.tasks || [])) mods.taskIds?.add?.(String(t.id));
      } catch { /* 合并失败不影响已注册的命令 */ }

      // 收集这个模块新增的注册
      // 合并包的命令/工具/任务落在子引擎 id 下：按本模块 + 子作用域 id 收集
      const packIds = (() => { try { const c = getLoadedCtx(sid); return c && c.subScopeIds ? new Set([sid, ...c.subScopeIds]) : new Set([sid]); } catch { return new Set([sid]); } })();
      const newCommands = (mods.commands || []).filter((c) => packIds.has(String(c?.module ?? '')));
      const newTools = (mods.tools || []).filter((t) => packIds.has(String(t?.module ?? '')));
      const newTasks = (mods.tasks || []).filter((t) => packIds.has(String(t?.module ?? '')));

      // ① 斜杠命令注册到 bot
      //
      // getBot() 在 bot 还没连上时返回 null（currentQqBot 读的是 globalThis）。
      // 那时命令注册不了，模块「看起来挂上了」但群里发命令没反应 ——
      // 所以要把这个状态明确写进返回值，别让 UI 显示假成功。
      let botReady = false;
      try {
        const slash = getBot()?.slashCommands;
        botReady = !!(slash && typeof slash.register === 'function');
        if (slash && typeof slash.register === 'function') {
          for (const c of newCommands) {
            if (before.commands.has(c.name)) continue;   // 已存在的跳过（重载时旧的已注销）
            const handler = async (ctx) => {
              try {
                const out = await c.run(ctx);
                return out === undefined || out === null ? '' : out;
              } catch (e) {
                return '命令出错了：' + (e instanceof Error ? e.message : String(e));
              }
            };
            try { slash.register({ name: c.name, description: c.description || '', usage: c.usage || '', handler }); }
            catch { /* 重名跳过 */ }
          }
        }
      } catch (e) { warn('注册命令失败 ' + sid + '：' + (e instanceof Error ? e.message : String(e))); }

      // ② 定时任务进调度器
      try {
        const sched = getScheduler();
        if (sched && typeof sched.add === 'function') {
          for (const t of newTasks) { try { sched.add(t); } catch { /* 单条失败跳过 */ } }
        }
      } catch { /* ignore */ }

      // ③ 模型工具：热挂载的模块工具必须在这里真注册到宿主，
      //    否则模型永远调不到（registerAllTools 只在启动时跑过一次）。
      const toolDisposers = [];
      try {
        const toolsRegistry = getTools();
        if (toolsRegistry && typeof toolsRegistry.register === 'function') {
          for (const spec of newTools) {
            try {
              const definition = typeof spec.execute === 'function' ? ensureHostDefinition(spec) : wrapModuleTool(spec);
              const d = toolsRegistry.register(definition);
              if (typeof d === 'function') toolDisposers.push(d);
            } catch (e) {
              warn('注册工具失败 ' + String(spec?.name ?? '?') + '：' + (e instanceof Error ? e.message : String(e)));
            }
          }
        }
      } catch { /* ignore */ }

      const caps = Object.keys(mods?.caps || {});
      mounted.set(sid, { at: Date.now(), toolDisposers, caps });
      log('已挂载 ' + sid + '（命令 ' + newCommands.length + ' / 工具 ' + newTools.length + ' / 任务 ' + newTasks.length
        + (botReady ? '' : ' / ⚠️ bot 未连接，命令未注册') + '）');
      return { ok: true, id: sid, botReady, commands: newCommands.length, tools: newTools.length, tasks: newTasks.length };
    }
    catch (e) {
      return { ok: false, id: sid, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * 重载（事务语义）：先 import 新版本并校验入口，再卸载旧版、挂载新版。
   * import/入口校验失败时旧版本原样留着（常见失败：改坏了语法），不会把模块弄丢。
   */
  async function reload(id, opts = {}) {
    const sid = String(id);
    const scanned = scanRoots();
    const meta = (scanned.items || []).find((m) => String(m.id) === sid);
    if (!meta) return { ok: false, id: sid, error: "模块不存在：" + sid };
    let mod = opts.preloaded && typeof opts.preloaded.get === 'function' ? opts.preloaded.get(sid) : null;
    if (!mod) { try { mod = await import(pathToFileURL(meta.entry).href + String.fromCharCode(63) + "v=" + Date.now()); }
    catch (e) {
      return { ok: false, id: sid, error: "导入失败（旧版本保留）：" + (e instanceof Error ? e.message : String(e)), keptOld: true };
    } }
    const def = mod && (mod.default || mod);
    if (!def || typeof def.register !== "function") return { ok: false, id: sid, error: "新版本缺少 register(ctx)（旧版本保留）", keptOld: true };
    unmount(sid);
    const r = await mount(sid, { preloaded: new Map([[sid, mod]]) });
    return { ...r, reloaded: r.ok === true, keptOld: false };
  }

  /** 当前挂载状态清单（合并磁盘扫描与运行态） */
  function status() {
    const mods = currentModules();
    const scanned = scanRoots();
    const live = new Set((mods?.loaded || []).map((l) => String(l.id)));
    const failed = new Map((mods?.errors || []).map((e) => [String(e.id ?? ''), e.error || '加载失败']));

    return (scanned.items || []).map((meta) => {
      const id = String(meta.id);
      if (failed.has(id)) return { ...meta, state: 'failed', error: failed.get(id) };
      if (live.has(id)) return { ...meta, state: 'mounted' };
      return { ...meta, state: 'stopped' };
    });
  }

  return { mount, unmount, reload, status, _mounted: mounted };
}

export default { createMountManager };
