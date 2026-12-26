/**
 * life-sim/mood — 生活 → 情绪（六轴基线）与八维补全
 *
 * 两个方向：
 *   ① 六轴：生活事件的标签（暖/冷/精力/想说话/安静/从容/紧张）与活动类型
 *      对 valence/arousal/calm 做「轻推」基线（复用 persona.applyBaseline，ALPHA×0.5），
 *      不覆盖对话漂移出来的情绪。
 *   ② 八维：把当前六轴 + 当前活动忙碌度映射成 8 个有来源的维度，
 *      每天写 content/mood/<date>.json（writeMoodDay，此前没有任何调用方）。
 *
 * 所有维度都是 0–1 且由状态推导，不是常量；公式在 docs/生活模拟.md 有说明。
 *
 * @module dsh-bnnqqbot/life-sim/mood
 */
import { readMoodAxes, writeMoodAxes, writeMoodDay } from './caps.mjs';
import { applyBaseline, normalizeAxes, refreshDerived } from './caps.mjs';
import { clamp01, dayKey } from './util.mjs';

/** 八维 key（与 read_mood / content/mood 一致）。 */
export const DIM_KEYS = Object.freeze(['mood', 'energy', 'connection', 'composure', 'closeness', 'patience', 'confidence', 'focus']);

/** 标签 → 六轴偏移（只作用在情感层三轴；表达层由 refreshDerived 派生）。 */
export const TAG_DELTAS = Object.freeze({
  warm: { valence: 0.16 },
  cold: { valence: -0.16 },
  energetic: { arousal: 0.14 },
  tired: { arousal: -0.14 },
  calm: { calm: 0.12 },
  tense: { calm: -0.12 },
  // 想说话 / 想安静 是表达层倾向：通过轻微推 valence/calm 让派生表达层跟着动
  talkative: { valence: 0.06, calm: 0.04 },
  quiet: { valence: -0.04, arousal: -0.04 },
});

/** 活动类型 → 六轴偏移（轻微）。 */
export const ACTIVITY_DELTAS = Object.freeze({
  rest: { arousal: -0.06 },
  sleep: { arousal: -0.06 },
  check_time: {},
  recall: { valence: 0.02 },
  organize: { calm: 0.03 },
  idle_think: {},
  work: { calm: -0.05, arousal: 0.04 },
  meal: { valence: 0.05 },
  walk: { arousal: 0.05, calm: 0.03 },
  create: { valence: 0.06, calm: 0.04 },
  social: { valence: 0.08 },
  play: { valence: 0.08, arousal: 0.05 },
  study: { calm: 0.04 },
  roam: { valence: 0.03, arousal: 0.03 },
});

/**
 * 计算一个生活事件对六轴的偏移。
 *
 * @param {{activity?:string, tags?:string[], busy?:number}} ev
 * @returns {Record<string, number>}
 */
export function eventDeltas(ev = {}) {
  const out = {};
  const add = (src, weight = 1) => {
    for (const [k, v] of Object.entries(src || {})) out[k] = (out[k] || 0) + Number(v) * weight;
  };
  for (const t of (Array.isArray(ev.tags) ? ev.tags : [])) add(TAG_DELTAS[t] || {});
  add(ACTIVITY_DELTAS[String(ev.activity || '')] || {});
  // 忙碌度高 → 稍微紧绷；很闲 → 更松弛（只轻微）
  const busy = clamp01(ev.busy, 0.4);
  out.calm = (out.calm || 0) + (busy > 0.7 ? -0.03 : 0) + (busy < 0.25 ? 0.03 : 0);
  // 限制单次幅度，避免一条事件把情绪推翻
  for (const k of Object.keys(out)) out[k] = Math.max(-0.2, Math.min(0.2, out[k]));
  return out;
}

/**
 * 应用生活事件到六轴（轻推基线）。
 *
 * @param {{deps:object, event:object, now?:number}} p
 * @returns {{ok:boolean, axes?:object, deltas?:object, error?:string}}
 */
export function applyLifeMood({ deps, event, now = Date.now() } = {}) {
  try {
    if (!deps || !event) return { ok: false, error: 'no-deps-or-event' };
    const cur = readMoodAxes(deps);
    const base = cur && cur.found === true
      ? { ...cur.axes, samples: cur.samples, updatedAt: cur.updatedAt }
      : normalizeAxes(null);
    const deltas = eventDeltas(event);
    if (Object.keys(deltas).length === 0) return { ok: true, axes: base, deltas, changed: false };
    const after = applyBaseline({ ...base, updatedAt: now }, deltas, now);
    const derived = refreshDerived({ ...after, updatedAt: now });
    const w = writeMoodAxes(deps, { ...derived, samples: (Number(cur?.samples) || 0) + 1, updatedAt: now });
    if (!w || w.ok === false) return { ok: false, error: w?.error || 'write-failed' };
    return { ok: true, axes: derived, deltas, changed: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 由六轴 + 当前活动忙碌度算八维。
 *
 * 公式（全部有来源，0–1）：
 *   mood       = valence
 *   energy     = arousal
 *   connection = expressiveness（由六轴派生：想不想跟人说话）
 *   composure  = calm
 *   closeness  = rapport
 *   patience   = calm*0.7 + (1-busy)*0.3
 *   confidence = valence*0.5 + calm*0.2 + playfulness*0.3
 *   focus      = energy*0.6 + (1-busy)*0.4
 *
 * @param {object} axes 六轴（可含派生）
 * @param {number} busy 当前活动忙碌度 0–1
 * @returns {Record<string, number>}
 */
export function dimsOf(axes, busy = 0.4) {
  const a = refreshDerived(normalizeAxes(axes));
  const b = clamp01(busy, 0.4);
  const dims = {
    mood: clamp01(a.valence),
    energy: clamp01(a.arousal),
    connection: clamp01(a.expressiveness),
    composure: clamp01(a.calm),
    closeness: clamp01(a.rapport),
    patience: clamp01(a.calm * 0.7 + (1 - b) * 0.3),
    confidence: clamp01(a.valence * 0.5 + a.calm * 0.2 + a.playfulness * 0.3),
    focus: clamp01(a.arousal * 0.6 + (1 - b) * 0.4),
  };
  for (const k of DIM_KEYS) dims[k] = Math.round(dims[k] * 1000) / 1000;
  return dims;
}

/**
 * 写某天八维快照（content/mood/<date>.json）。
 *
 * @param {{deps:object, date?:string, axes:object, busy?:number, samples?:number}} p
 * @returns {{ok:boolean, date?:string, dims?:object, error?:string}}
 */
export function writeDayDims({ deps, date, axes, busy = 0.4, samples } = {}) {
  try {
    if (!deps) return { ok: false, error: 'no-deps' };
    const day = String(date || dayKey());
    const dims = dimsOf(axes || {}, busy);
    const w = writeMoodDay(deps, day, dims, { samples: Math.max(1, Number(samples) || 1) });
    if (!w || w.ok === false) return { ok: false, error: w?.error || 'write-failed' };
    return { ok: true, date: day, dims };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 当前六轴（含派生），给注入/展示用。 */
export function currentAxes(deps) {
  try {
    const cur = readMoodAxes(deps);
    if (!cur || cur.found !== true) return { found: false, axes: refreshDerived(normalizeAxes(null)), samples: 0 };
    return { found: true, axes: refreshDerived(normalizeAxes({ ...cur.axes, updatedAt: cur.updatedAt })), samples: cur.samples };
  } catch {
    return { found: false, axes: refreshDerived(normalizeAxes(null)), samples: 0 };
  }
}

/** 六轴 → 一句心情词（给注入用，不暴露数值）。 */
export function moodWords(axes) {
  const a = refreshDerived(normalizeAxes(axes || {}));
  const words = [];
  if (a.valence < 0.35) words.push('有点低落');
  else if (a.valence > 0.68) words.push('心情不错');
  if (a.arousal < 0.32) words.push('有点累');
  else if (a.arousal > 0.68) words.push('精神挺足');
  if (a.calm < 0.32) words.push('有点紧绷');
  else if (a.calm > 0.7) words.push('挺放松');
  if (a.expressiveness > 0.68) words.push('想说话');
  else if (a.expressiveness < 0.32) words.push('想安静');
  return words;
}

export default {
  DIM_KEYS, TAG_DELTAS, ACTIVITY_DELTAS, eventDeltas, applyLifeMood, dimsOf, writeDayDims, currentAxes, moodWords,
};
