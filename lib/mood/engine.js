/**
 * mood/engine — 情感管线（把 persona.js 里的纯函数真正接起来）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么单独一个文件
 *
 *   lib/base/persona.js 里有完整的六轴情感算法（extractSignals / drift /
 *   applyBaseline / applyRelation / refreshDerived …），旧插件 r4 里是接线的：
 *   每条她的回复 → 抽信号 → drift → 写盘。
 *
 *   迁移到新插件后**这些函数一个都没接**（2026-12-15 审计确认）：
 *   state/mood-axes.json 从 12-10 起纹丝不动，只有 mood_refresh 定时任务在做
 *   「时间回归」。也就是说她的"情绪"是个常量 0.5，永远不变 —— 情感系统名存实亡。
 *
 *   这个文件补的就是那段接线：
 *     · 她说完一句话 → 从她的回复 + 用户那句话抽信号 → drift 写盘
 *     · 读的时候永远是「时间回归 + 当前轴」的合成结果
 *
 * ── 为什么不直接照抄旧插件 ─────────────────────────────────────────────────
 *   旧插件 r4 是 660 行 mood-axis + 25KB heartbeat 状态机 + 事件回流。
 *   全搬过来会把"QQ 插件"变成"情感引擎"，维护成本不成比例。
 *
 *   这里只保留**对聊天质量真正有影响**的三件事：
 *     ① 情绪六轴随对话漂移（她说话的语气真的会变）
 *     ② 时间回归（不僵硬、也不会永远高亢）
 *     ③ 给她注入一句"你现在什么状态"的提示
 *
 *   明确**不做**的（旧插件有、这里舍弃）：
 *     · heartbeat 心跳状态机（waiting / cooldown / cold）—— 主动说话的时机
 *       已由 misc-proactive + roam 的配额体系负责，再叠一层会冲突
 *     · 日维八轴写入 —— read_mood 保留读取兼容，不做新写入
 *     · 事件回流（events-recall / events-close）—— 依赖旧插件存储形状
 *
 * @module dsh-bnnqqbot/mood/engine
 */

import {
  readMoodAxes,
  writeMoodAxes,
} from '../base/kinds/mood.js';
import {
  extractSignals,
  extractDialogueSignals,
  mergeSignals,
  drift,
  applyTimeRevert,
  applyDailyRecover,
  applyRelation,
  normalizeAxes,
  refreshDerived,
} from '../base/persona.js';
import { diag } from '../transport/diag.js';

/** 单次 drift 的学习率（与旧插件 ALPHA 一致，保持手感）。 */
const DEFAULT_ALPHA = 0.25;
/** 两次 drift 的最小间隔：同一回合多次 assistant/message 不该重复累积。 */
const MIN_DRIFT_GAP_MS = 60_000;
/** 每群最后一次 drift 时间（防抖）。 */
const lastDriftAt = new Map();

/**
 * 轴读取缓存。
 *
 * 为什么需要：effectiveAxes 每次都要 readMoodAxes → 读盘 + JSON.parse，
 * 实测 1.24ms/次。而它会被 prompt 组包（每轮至少 1 次）+ 工具调用反复触发，
 * 高频下是纯浪费 —— 情绪的变化粒度本来就是分钟级，缓存 5 秒完全够。
 *
 * 失效条件：任何写入（recordTurnMood / recordInteraction）立即清缓存。
 */
let axesCache = { at: 0, deps: null, value: null };
const AXES_CACHE_TTL_MS = 5_000;

/** 清空轴缓存（写入后必须调）。 */
function invalidateAxesCache() { axesCache = { at: 0, deps: null, value: null }; }

/**
 * 把多种 deps 形状归一化成 kinds/mood 需要的 { dataRoot, paths, registry }。
 *
 * outbound 拿不到 base 的完整 deps（传输层不该依赖业务层），所以 bootstrap 注入的是
 * 一个惰性 getter。这里统一收口，引擎内部不再关心外部怎么拼的。
 *
 * @param {object|null} deps
 * @returns {object|null}
 */
function normalizeDeps(deps) {
  if (!deps) return null;
  // 已经是完整 deps（有 dataRoot 或 paths）
  if (deps.dataRoot || deps.paths) return deps;
  // 惰性 getter 形状（bootstrap 注入）：拿到完整 base.deps 后再归一化一次
  for (const fn of ['getDeps', 'getDataRoot']) {
    if (typeof deps[fn] !== 'function') continue;
    let inner = null;
    try { inner = deps[fn](); } catch { inner = null; }
    if (!inner) continue;
    if (inner === deps) continue;                       // 防自引用
    if (typeof inner === 'object') return normalizeDeps(inner);
    return { dataRoot: String(inner), paths: { userData: String(inner) } };
  }
  return null;
}

/**
 * 当前生效的情感轴 = 落盘轴经过时间回归。
 *
 * 读路径都走这里，而不是直接 readMoodAxes —— 否则「5 小时没说话」和「刚说完」
 * 读出来一模一样，注入的情绪会失真。
 *
 * @param {object} deps
 * @param {number} [now]
 * @returns {{found:boolean, axes:object, samples:number, updatedAt:number}}
 */
export function effectiveAxes(deps, now = Date.now()) {
  const nd = normalizeDeps(deps);
  const hit = axesCache.value
    && axesCache.deps === nd
    && now - axesCache.at < AXES_CACHE_TTL_MS;
  const cur = hit ? axesCache.value : readMoodAxes(nd);
  if (!hit) axesCache = { at: now, deps: nd, value: cur };

  if (!cur || cur.found !== true) {
    return { found: false, axes: normalizeAxes(null), samples: 0, updatedAt: 0 };
  }
  const reverted = applyTimeRevert({ ...cur.axes, updatedAt: cur.updatedAt }, now);
  return { found: true, axes: reverted, samples: cur.samples, updatedAt: cur.updatedAt };
}

/**
 * 记录一轮对话对情绪的影响。
 *
 * 双信号：她的回复（决定"她此刻是什么状态"）+ 用户的话（决定"她被怎么对待"）。
 * 只在她真的说了话时才记 —— 工具调用/空回合不改变情绪。
 *
 * @param {object} deps
 * @param {{peerId?:string, herText?:string, userText?:string, latencyMs?:number, now?:number}} input
 * @returns {{ok:boolean, changed?:string[], after?:object, error?:string, skipped?:string}}
 */
export function recordTurnMood(deps, input = {}) {
  try {
    const herText = String(input.herText ?? '').trim();
    const userText = String(input.userText ?? '').trim();
    if (!herText) return { ok: true, changed: [] };

    const peer = String(input.peerId ?? '');
    const now = Number(input.now) || Date.now();
    /*
     * 防抖 key。
     *
     * ⚠️ peerId 为空时**不能**退化成固定字符串（原来写的是 `peer || '_'`）：
     *    所有拿不到 peerId 的会话会共用一个 key，1 分钟内的第一次之后
     *    全部被 debounce 吞掉 —— 表现为"有些会话情感永远不漂移"。
     *    实测：连续两条不同群的消息，第二条直接 skipped:'debounce'。
     *
     *    peerId 缺失时改用 sessionKey/时间片组合，保证不同来源互不影响。
     */
    const key = peer
      || ('anon:' + String(input.sessionId || '') + ':' + Math.floor(now / MIN_DRIFT_GAP_MS));

    const last = lastDriftAt.get(key) ?? 0;
    if (now - last < MIN_DRIFT_GAP_MS) return { ok: true, changed: [], skipped: 'debounce' };
    lastDriftAt.set(key, now);

    const cur = readMoodAxes(normalizeDeps(deps));
    const base = (cur && cur.found === true) ? { ...cur.axes, updatedAt: cur.updatedAt } : normalizeAxes(null);

    // ① 时间回归（跨天时先做日恢复，体力类维度拉回基准）
    let axes = applyTimeRevert(base, now);
    const daily = applyDailyRecover(axes, now);
    if (daily && daily.axes) axes = daily.axes;

    // ② 抽信号并合并
    const fromHer = extractDialogueSignals(herText, { latencyMs: input.latencyMs });
    const fromUser = extractSignals(userText);
    const merged = mergeSignals(fromHer, fromUser);

    // ③ 漂移
    const alphaRaw = Number(deps?.config?.moodAlpha);
    const after = drift(axes, merged, now, Number.isFinite(alphaRaw) && alphaRaw > 0 ? alphaRaw : DEFAULT_ALPHA);
    after.samples = (Number(cur?.samples) || 0) + 1;

    // ④ 落盘
    const w = writeMoodAxes(normalizeDeps(deps), after);
    invalidateAxesCache();
    if (!w || w.ok === false) return { ok: false, error: (w && w.error) || '写入失败' };

    const changed = Object.keys(merged).filter((k) => Number.isFinite(Number(merged[k])));
    if (changed.length > 0) {
      diag('mood.drift', { peer: peer.slice(0, 8), changed: changed.join(','), samples: after.samples });
    }
    return { ok: true, changed, after: { ...after } };
  } catch (e) {
    diag('mood.drift.fail', { error: String((e && e.message) || e).slice(0, 160) });
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 记录一次互动对关系轴的影响（rapport 缓慢上涨）。
 *
 * 天天聊天的人 rapport 高、陌生人低。步长很小，不因一句话大起大落。
 *
 * @param {object} deps
 * @param {{peerId?:string, now?:number}} input
 * @returns {{ok:boolean, rapport?:number, error?:string}}
 */
export function recordInteraction(deps, input = {}) {
  try {
    const now = Number(input.now) || Date.now();
    const cur = readMoodAxes(normalizeDeps(deps));
    if (!cur || cur.found !== true) return { ok: true };

    const axes = applyTimeRevert({ ...cur.axes, updatedAt: cur.updatedAt }, now);
    const prev = Number(axes.rapport);
    const nextRapport = Math.min(1, (Number.isFinite(prev) ? prev : 0.5) + 0.01);
    const next = applyRelation(axes, { rapport: nextRapport }, now);

    const w = writeMoodAxes(normalizeDeps(deps), {
      ...next,
      samples: Number(cur.samples) || 0,
      updatedAt: now,
    });
    invalidateAxesCache();
    if (!w || w.ok === false) return { ok: false, error: (w && w.error) || '写入失败' };
    return { ok: true, rapport: nextRapport };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 给她注入用的情绪提示（当前状态 → 一句人话）。
 *
 * @param {object} deps
 * @param {number} [now]
 * @returns {{text:string, state:string, axes:object}}
 */
export function moodPromptText(deps, now = Date.now()) {
  try {
    const { found, axes } = effectiveAxes(deps, now);
    if (!found) return { text: '', state: '', axes: {} };
    const derived = refreshDerived(axes);
    return buildMoodLine(derived);
  } catch {
    return { text: '', state: '', axes: {} };
  }
}

/**
 * 把六轴翻译成一句人话（给 prompt 用，不暴露数值）。
 *
 * @param {object} axes
 * @returns {{text:string, state:string, axes:object}}
 */
function buildMoodLine(axes) {
  const v = Number(axes.valence);
  const a = Number(axes.arousal);
  const c = Number(axes.calm);
  const e = Number(axes.expressiveness);
  const p = Number(axes.playfulness);

  const states = [];
  if (Number.isFinite(v) && v < 0.35) states.push('低落');
  if (Number.isFinite(a) && a < 0.35) states.push('累');
  if (Number.isFinite(c) && c < 0.35) states.push('紧绷');
  if (Number.isFinite(e) && e > 0.7) states.push('想说话');
  if (Number.isFinite(p) && p > 0.7) states.push('爱闹');
  if (states.length === 0) return { text: '', state: '', axes };

  const hints = {
    低落: '心情不太好，话少一点，不用强撑',
    累: '有点累，回得简短些',
    紧绷: '有点不安，语气放软',
    想说话: '挺想聊的，可以多接一句',
    爱闹: '心情好，可以开玩笑',
  };
  const text = '（你现在的状态：' + states.join('、')
    + '。' + states.map((s) => hints[s]).filter(Boolean).join('；')
    + '。这是给你自己的语气提示，不要把它说出来。）';
  return { text, state: states[0], axes };
}

/**
 * 测试用：清空防抖与缓存状态。
 *
 * 模块级 Map 会跨测试残留 —— 上一条用例写进去的 lastDriftAt 会让下一条
 * 直接被 debounce 拦掉，表现成"功能没生效"的假失败。
 */
export function resetMoodState() {
  lastDriftAt.clear();
  axesCache = { at: 0, deps: null, value: null };
}

export default {
  effectiveAxes,
  recordTurnMood,
  recordInteraction,
  moodPromptText,
  resetMoodState,
  DEFAULT_ALPHA,
};
