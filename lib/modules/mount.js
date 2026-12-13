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
import { forgetLoaded, loadModules } from './loader.js';
import { scanModules } from './scan.js';
import { setEnabled } from './state.js';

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
  const { modulesRoot, dataRoot, logger = console, owners = [], defaultEnabled = false } = p;
  const getBase = p.getBase;
  const getBot = p.getBot;
  const getTools = p.getTools;
  const getScheduler = p.getScheduler;

  const log = (msg) => { try { logger?.info?.('[挂载] ' + msg); } catch { /* ignore */ } };
  const warn = (msg) => { try { logger?.warn?.('[挂载] ' + msg); } catch { /* ignore */ } };

  /** 从 mods 的某个数组里剔除该模块的项 */
  function dropFrom(mods, key, id) {
    if (!mods || !Array.isArray(mods[key])) return 0;
    const before = mods[key].length;
    mods[key] = mods[key].filter((x) => String(x?.module ?? '') !== id);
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
    const removed = { commands: 0, tools: 0, tasks: 0, prompts: 0, events: 0 };

    // ① 斜杠命令
    try {
      const slash = getBot()?.slashCommands;
      const list = (mods?.commands || []).filter((c) => String(c?.module ?? '') === sid);
      if (slash && typeof slash.unregister === 'function') {
        for (const c of list) {
          for (const n of (Array.isArray(c.name) ? c.name : [c.name])) {
            try { slash.unregister(n); removed.commands += 1; } catch { /* 单条失败不影响其它 */ }
          }
        }
      }
    } catch (e) { warn('注销命令失败 ' + sid + '：' + (e instanceof Error ? e.message : String(e))); }

    // ② 模型工具（靠 register 返回的 disposer）
    try {
      for (const dispose of (rec?.toolDisposers || [])) {
        try { dispose(); removed.tools += 1; } catch { /* ignore */ }
      }
    } catch { /* ignore */ }

    // ③ 定时任务
    try {
      const sched = getScheduler();
      if (sched && typeof sched.remove === 'function') {
        for (const t of (mods?.tasks || []).filter((x) => String(x?.module ?? '') === sid)) {
          try { if (sched.remove(t.id)) removed.tasks += 1; } catch { /* ignore */ }
        }
      }
    } catch { /* ignore */ }

    // ④ prompt / event
    removed.prompts = dropFrom(mods, 'prompts', sid);
    removed.events = dropFrom(mods, 'events', sid);

    // ⑤ 命令 / 工具 / 任务也从 mods 里剔掉（slash/scheduler 已单独处理）
    dropFrom(mods, 'commands', sid);
    dropFrom(mods, 'tools', sid);
    dropFrom(mods, 'tasks', sid);

    // ⑤b 去重表也要清 —— 不清的话重载时 '工具重名' / '任务 id 重复' 直接抛错
    try {
      const dead = (mods?.tools || []).filter((t) => String(t?.module ?? '') === sid);
      for (const t of dead) mods.toolNames?.delete?.(String(t.name));
      const deadTasks = (mods?.tasks || []).filter((t) => String(t?.module ?? '') === sid);
      for (const t of deadTasks) mods.taskIds?.delete?.(String(t.id));
    } catch { /* ignore */ }

    // ⑤c caps（能力表是个对象，不是数组）
    try {
      const rec2 = mounted.get(sid);
      for (const name of (rec2?.caps || [])) {
        if (mods && mods.caps && Object.prototype.hasOwnProperty.call(mods.caps, name)) delete mods.caps[name];
      }
    } catch { /* ignore */ }

    // ⑥ 从「已加载」表忘掉
    try { forgetLoaded(sid); } catch { /* ignore */ }
    mounted.delete(sid);

    log('已卸载 ' + sid + '（命令 ' + removed.commands + ' / 工具 ' + removed.tools + ' / 任务 ' + removed.tasks + '）');
    return { ok: true, removed };
  }

  /**
   * 挂载一个模块。
   *
   * @param {string} id
   * @returns {Promise<{ok:boolean, id:string, error?:string}>}
   */
  async function mount(id) {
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
      const r = await loadModules({
        modulesRoot, dataRoot, logger, defaultEnabled, owners,
        base: getBase(),
      });

      const err = (r.errors || []).find((e) => String(e.id ?? '') === sid);
      if (err) return { ok: false, id: sid, error: err.error || '加载失败' };

      // loadModules 每次都新建 sink —— 新注册的东西必须合并回全局的 mods，
      // 否则 mods.commands 还是旧数组，新挂载的模块看起来「没生效」。
      try {
        for (const k of ['commands', 'tools', 'tasks', 'prompts', 'events']) {
          const fresh = r.sink?.[k];
          if (Array.isArray(fresh) && fresh.length > 0 && Array.isArray(mods[k])) {
            mods[k].push(...fresh);
          }
        }
        if (r.sink?.caps && typeof r.sink.caps === 'object' && mods.caps) {
          Object.assign(mods.caps, r.sink.caps);
        }
      } catch { /* 合并失败不影响已注册的命令 */ }

      // 收集这个模块新增的注册
      const newCommands = (mods.commands || []).filter((c) => String(c?.module ?? '') === sid);
      const newTools = (mods.tools || []).filter((t) => String(t?.module ?? '') === sid);
      const newTasks = (mods.tasks || []).filter((t) => String(t?.module ?? '') === sid);

      // ① 斜杠命令注册到 bot
      try {
        const slash = getBot()?.slashCommands;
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

      // 记下这个模块的工具 disposer（工具注册由 lib/index.js 统一做，
      // 它通过 registerAllTools 的返回值暴露出来，这里从外部注入的取）
      const toolDisposers = [];
      try {
        const all = typeof p.getToolDisposers === 'function' ? p.getToolDisposers() : null;
        if (all && typeof all.get === 'function') {
          for (const t of newTools) {
            const d = all.get(String(t.name));
            if (typeof d === 'function') toolDisposers.push(d);
          }
        }
      } catch { /* ignore */ }

      const caps = Object.keys(mods?.caps || {});
      mounted.set(sid, { at: Date.now(), toolDisposers, caps });
      log('已挂载 ' + sid + '（命令 ' + newCommands.length + ' / 工具 ' + newTools.length + ' / 任务 ' + newTasks.length + '）');
      return { ok: true, id: sid };
    }
    catch (e) {
      return { ok: false, id: sid, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** 重载 = 卸载 + 挂载 */
  async function reload(id) {
    unmount(id);
    return mount(id);
  }

  /** 当前挂载状态清单（合并磁盘扫描与运行态） */
  function status() {
    const mods = currentModules();
    const scanned = (() => { try { return scanModules(modulesRoot); } catch { return { items: [], errors: [] }; } })();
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
