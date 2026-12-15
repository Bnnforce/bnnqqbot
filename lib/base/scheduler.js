/**
 * base/scheduler — 任务调度（基础）
 *
 * 为什么是基础：定时器、去重、执行历史是共享的；模块只提供"做什么"。
 */
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './store.js';

/**
 * 造调度器。
 *
 * @param {{dataRoot:string, logger?:object, bus?:object}} p
 */
export function createScheduler({ dataRoot, logger, bus } = {}) {
  const tasks = new Map();
  const timers = new Map();
  /**
   * 正在执行的任务 id。
   *
   * 之前 setInterval 直接 void runOne(d)，**没有重入保护**：
   * 任务执行时间（LLM 生成可能几十分钟）超过 everyMs 时会并发跑多个实例，
   * 同时写同一个数据文件。这里做单飞：上一轮没结束就跳过这一轮。
   */
  const running = new Set();
  const stateFile = join(dataRoot || '', 'state', 'tasks.json');

  function readState() {
    const j = readJson(stateFile, null);
    return j && typeof j === 'object' ? j : {};
  }

  function writeState(s) {
    return writeJsonAtomic(stateFile, s);
  }

  async function runOne(def, extra = null) {
    if (!def || !def.id) return { ok: false, error: '任务缺少 id' };
    if (running.has(def.id)) {
      logger?.debug?.('[任务 ' + def.id + '] 上一轮还没结束，跳过本次');
      return { ok: false, skipped: true, reason: 'still-running' };
    }
    running.add(def.id);
    try {
      return await runOneInner(def, extra);
    }
    finally {
      running.delete(def.id);
    }
  }

  /**
   * 执行一次任务并记账。
   *
   * ⚠️ 记账必须是「读-改-写」的原子操作，不能像原来那样「开始时读整份 +
   *    结束时写整份」：多个任务同时在跑时，先开始的那个会用**自己开始时的
   *    旧快照**覆盖掉别人刚写进去的结果 —— 表现为「任务明明跑了，
   *    lastRunAt 却停在很久以前」（重启后补跑一批任务时必现）。
   *
   * 现在：
   *   · run() 之前不动状态（不需要 cur）
   *   · run() 结束后**重新读一次**，只合并自己这一条
   *   · 合并写入串行化（stateLock），避免同进程内互相覆盖
   */
  let stateLock = Promise.resolve();
  function patchState(id, patch) {
    const task = stateLock.then(() => {
      const st = readState();
      st[id] = { ...(st[id] || {}), ...patch };
      writeState(st);
      return st;
    });
    // 无论成功失败都让锁继续往下走
    stateLock = task.then(() => undefined, () => undefined);
    return task;
  }

  async function runOneInner(def, extra = null) {
    const startedAt = Date.now();
    let result = { ok: true };
    try {
      // extra 让调用方传自定义参数（如 { manual:true }）——
      // 手动触发和定时触发走的是同一个 run，但行为要能不同。
      const r = await def.run({ at: startedAt, scope: extra ? 'manual' : 'scheduler', ...(extra || {}) });
      result = r === undefined ? { ok: true } : (r && typeof r === 'object' ? r : { ok: true, detail: String(r) });
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message : String(e) };
      logger?.warn?.('[任务 ' + def.id + '] 失败：' + result.error);
    }
    try {
      await patchState(def.id, {
        lastRunAt: startedAt,
        lastResult: result.ok === false ? 'fail' : 'ok',
        lastDetail: String(result.detail || result.error || '').slice(0, 200),
        everyMs: def.everyMs,
        enabled: def.enabled !== false,
      });
    } catch (e) {
      logger?.warn?.('[任务 ' + def.id + '] 记账失败：' + (e instanceof Error ? e.message : String(e)));
    }
    return result;
  }

  return {
    /** 注册任务（模块用）。 */
    add(def) {
      if (!def || !def.id || typeof def.run !== 'function') return { ok: false, error: '任务需要 id 与 run' };
      if (tasks.has(def.id)) return { ok: false, error: '任务 id 重复：' + def.id };
      const st = readState();
      const cur = st[def.id] || {};
      tasks.set(def.id, {
        ...def,
        everyMs: Number(cur.everyMs) || Number(def.everyMs) || 3600000,
        enabled: cur.enabled !== false,
      });
      return { ok: true, id: def.id };
    },

    list() {
      const st = readState();
      return Array.from(tasks.values()).map((d) => {
        const c = st[d.id] || {};
        return {
          id: d.id, label: d.label || d.id, enabled: c.enabled !== false,
          everyMs: c.everyMs || d.everyMs,
          lastRunAt: c.lastRunAt || 0, lastResult: c.lastResult || '', lastDetail: c.lastDetail || '',
          module: d.module || '',
        };
      });
    },

    async runNow(id) {
      const d = tasks.get(String(id));
      if (!d) return { ok: false, error: '未知任务' };
      return runOne(d);
    },

    /**
     * 带自定义参数跑一次。
     *
     * 和 runNow 的区别：能往 run(opts) 里塞参数。
     * 手动触发（/主动）靠这个传 { manual: true } 绕过配额。
     *
     * @param {string} id
     * @param {object} extra 合并进 run 的参数
     * @returns {Promise<object>}
     */
    async runWith(id, extra = {}) {
      const d = tasks.get(String(id));
      if (!d) return { ok: false, error: '未知任务' };
      return runOne(d, extra && typeof extra === 'object' ? extra : null);
    },

    /**
     * 改写一个任务的开关/周期。
     *
     * @param {string} id
     * @param {{enabled?:boolean, everyMs?:number}} patch
     * @returns {{ok:boolean, error?:string}}
     */
    configure(id, patch = {}) {
      const d = tasks.get(String(id));
      if (!d) return { ok: false, error: '未知任务' };
      const st = readState();
      const cur = st[d.id] || {};
      if (typeof patch.enabled === 'boolean') {
        cur.enabled = patch.enabled;
        d.enabled = patch.enabled;
      }
      const every = Number(patch.everyMs);
      if (Number.isFinite(every) && every >= 60_000) {
        cur.everyMs = every;
        d.everyMs = every;
      }
      st[d.id] = { ...cur, everyMs: cur.everyMs || d.everyMs, enabled: cur.enabled !== false };
      writeState(st);

      // 已经在跑的定时器：开关或周期变了要立即生效（等重启太慢，而且用户改完看不到变化）
      // ⚠️ 原实现只在 disabled 时 clearInterval；改 everyMs 时老 timer 还按旧周期跑，
      //    面板显示新周期、实际仍是旧周期 —— 静默不一致。
      const t = timers.get(d.id);
      if (t) { clearInterval(t); timers.delete(d.id); }
      if (cur.enabled !== false) {
        const timer = setInterval(() => {
          void runOne(d).catch((e) => logger?.warn?.('[任务 ' + d.id + '] 调度异常：' + (e instanceof Error ? e.message : String(e))));
        }, d.everyMs);
        if (typeof timer.unref === 'function') timer.unref();
        timers.set(d.id, timer);
      }
      return { ok: true, id: d.id, enabled: cur.enabled !== false, everyMs: d.everyMs };
    },

    /** 移除一个任务（热重载用）。 */
    remove(id) {
      const sid = String(id);
      const t = timers.get(sid);
      if (t) { try { clearInterval(t); } catch { /* ignore */ } timers.delete(sid); }
      return tasks.delete(sid);
    },

    /**
     * 开始调度。
     *
     * 补跑：进程重启后 setInterval 会**重新等满一整个周期**才第一次跑。
     * 长周期任务（日记 24h、群史 24h、生活流 6h）遇上一天多次重启就永远跑不到 ——
     * 实测 12-14 之后日记/群史/生活流全部停摆，就是这个原因。
     * 这里在启动时对「已超期」的任务补跑一次（延迟 10s，避开启动高峰），
     * 再进入正常周期。
     */
    start() {
      const overdue = [];
      for (const d of tasks.values()) {
        if (!d.enabled) continue;
        const t = setInterval(() => {
          void runOne(d).catch((e) => logger?.warn?.('[任务 ' + d.id + '] 调度异常：' + (e instanceof Error ? e.message : String(e))));
        }, d.everyMs);
        if (typeof t.unref === 'function') t.unref();
        timers.set(d.id, t);
        const last = Number(readState()[d.id]?.lastRunAt) || 0;
        if (last === 0 || Date.now() - last >= d.everyMs) overdue.push(d);
      }
      if (overdue.length > 0) {
        const timer = setTimeout(() => {
          for (const d of overdue) {
            if (!d.enabled) continue;
            void runOne(d).catch((e) => logger?.warn?.('[任务 ' + d.id + '] 补跑异常：' + (e instanceof Error ? e.message : String(e))));
          }
          logger?.info?.('[调度] 补跑 ' + overdue.length + ' 个超期任务');
        }, 10_000);
        if (typeof timer.unref === 'function') timer.unref();
      }
      logger?.info?.('[调度] 已启动 ' + timers.size + ' 个任务（超期 ' + overdue.length + ' 个将补跑）');
      return { ok: true, count: timers.size, catchUp: overdue.length };
    },

    stop() {
      for (const t of timers.values()) { try { clearInterval(t); } catch { /* ignore */ } }
      timers.clear();
      running.clear();
      return { ok: true };
    },

    /** 当前正在执行的任务 id（诊断用） */
    runningIds: () => [...running],
  };
}
