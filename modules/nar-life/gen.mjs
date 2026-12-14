/**
 * 生活流生成器（纯函数部分）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么是纯函数 + 模板，不用 LLM
 *
 *   每小时 × 24 × N 群 = 一天几十上百次。用 LLM 是几十块钱一天的纯背景噪音。
 *   模板足够生成「她在做什么」，而且**可复现**：同样输入永远同样输出，
 *   出了问题能查，不会「凌晨三点为什么在发呆」永远复现不了。
 *
 * ── 判定优先级（顺序即语义，改顺序 = 改行为）──────────────────────────────
 *   1. 夜间 [0,6)         → rest        她在睡觉，不可能是别的事
 *   2. 精力 < 0.3         → rest        真没力气，别硬撑「想事情」
 *   3. 整点 minute < 5    → check_time  真实时间，最扎实的依据
 *   4. 有历史可翻         → recall      有旧东西才翻，不编
 *   5. 其他               → idle_think  默认：从当前情绪转一句
 *
 * ── 防复读机 ──────────────────────────────────────────────────────────────
 *   同一类型在最近 3 条里出现 ≥2 次 → 降级 idle_think。
 *   连 rest 一起降级（曾经想开后门）—— 夜间连着四条「夜深了有点困」就是复读机，
 *   而生活流的唯一消费方是心跳引用，重复句子被引用的价值是 0。
 *   对所有类型一律生效，不设例外。
 *
 * @module dsh-bnnqqbot/modules/nar-life/gen
 */

/** 全部活动类型（与基础层 life kind 的 KINDS 对齐）。 */
export const ACTIVITY_KINDS = Object.freeze(['rest', 'check_time', 'recall', 'idle_think', 'organize']);

/** 夜间区间 [0, 6)。 */
const NIGHT_START = 0;
const NIGHT_END = 6;
/** 精力低于此值休息。 */
const LOW_ENERGY = 0.3;
/** 同类型在最近几条里出现到此数就降级。 */
const REPEAT_LIMIT = 2;
/** 判整点的窗口（分钟）。 */
const ON_HOUR_MINUTES = 5;

/**
 * 取 0~1 的值；缺失/非法回落 fallback。
 *
 * ⚠️ 不能回落 0：读不到状态 ≠ 真的没力气。
 *    回落 0 会让「状态文件读失败」伪装成「每小时都在睡觉」。
 *
 * @param {unknown} v
 * @param {number} fallback
 * @returns {number}
 */
function clamp01(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, 0), 1);
}

/**
 * 选活动类型。
 *
 * @param {{
 *   hour: number, minute: number,
 *   energy: number, mood: number,
 *   hasHistory: boolean,
 *   recentKinds: string[],
 * }} p
 * @returns {{kind:string, reason:string}}
 */
export function pickActivity(p) {
  const hour = Number(p.hour) || 0;
  const minute = Number(p.minute) || 0;
  const energy = clamp01(p.energy, 0.6);
  const recent = Array.isArray(p.recentKinds) ? p.recentKinds : [];

  let kind = '';
  let reason = '';

  if (hour >= NIGHT_START && hour < NIGHT_END) {
    kind = 'rest'; reason = 'night';
  } else if (energy < LOW_ENERGY) {
    kind = 'rest'; reason = 'low_energy';
  } else if (minute < ON_HOUR_MINUTES) {
    kind = 'check_time'; reason = 'on_hour';
  } else if (p.hasHistory === true) {
    kind = 'recall'; reason = 'has_history';
  } else {
    kind = 'idle_think'; reason = 'default';
  }

  // 防复读：最近 3 条里同类型 ≥2 次就降级
  const tail = recent.slice(-3);
  const same = tail.filter((k) => k === kind).length;
  if (same >= REPEAT_LIMIT && kind !== 'idle_think') {
    kind = 'idle_think';
    reason = 'anti_repeat';
  }

  return { kind, reason };
}

/** 每日时间段的称呼。 */
function partOfDay(hour) {
  const h = Number(hour) || 0;
  if (h < 6) return '深夜';
  if (h < 9) return '清晨';
  if (h < 12) return '上午';
  if (h < 14) return '中午';
  if (h < 18) return '下午';
  if (h < 22) return '晚上';
  return '夜里';
}

/** 情绪 → 词。 */
function moodWord(v) {
  const n = clamp01(v, 0.5);
  if (n < 0.3) return '低落';
  if (n < 0.45) return '发闷';
  if (n < 0.6) return '平静';
  if (n < 0.75) return '轻快';
  return '很好';
}

/** 精力 → 词。 */
function energyWord(v) {
  const n = clamp01(v, 0.6);
  if (n < 0.3) return '没什么力气';
  if (n < 0.5) return '有点累';
  if (n < 0.7) return '还行';
  return '精神头足';
}

/**
 * 模板：每个类型一组句子，按 seed 选一句。
 *
 * 句子必须**只说状态、不编事件** —— 生活流是给心跳引用的素材，
 * 编一个「我去买了杯咖啡」然后下次聊天提到它，就是凭空造记忆。
 */
const TEMPLATES = Object.freeze({
  rest: [
    (c) => c.part + '了，眼皮有点沉，索性先躺下。',
    (c) => '窝在椅子上没动，' + c.part + '嘛，困是正常的。',
    (c) => c.part + '没什么精神，闭着眼缓一会儿。',
    (c) => '灯还亮着，人已经蜷起来了。' + c.part + '就该这样。',
  ],
  check_time: [
    (c) => '抬头看了眼时间，已经' + c.clock + '了。',
    (c) => c.clock + '，' + c.part + '过得比想象中快。',
    (c) => '瞄了眼钟——' + c.clock + '，' + c.mood + '的一天。',
    (c) => '时间走到' + c.clock + '，' + c.energy + '，还能撑。',
  ],
  recall: [
    () => '翻了几页旧记录，想起些有的没的。',
    () => '把之前的事在脑子里过了一遍，有些细节还挺清楚。',
    () => '想起以前群里聊过的话，笑了一下。',
    () => '翻了翻旧东西，' + '没什么目的，就是看看。',
  ],
  idle_think: [
    (c) => c.part + '，' + c.mood + '，脑子里转着些不成形的念头。',
    (c) => '坐着发呆，' + c.energy + '，不想动。',
    (c) => '盯着窗外看了会儿，' + c.part + '的光有点钝。',
    (c) => '什么都没做，' + c.mood + '的时候就容易这样。',
  ],
  organize: [
    () => '把桌上的东西归了归位，看着顺眼多了。',
    () => '收拾了一阵，东西各回各处。',
  ],
});

/** 用 seed 选一个模板（同一 seed 恒定）。 */
function pickTemplate(arr, seed) {
  if (!Array.isArray(arr) || arr.length === 0) return '';
  let h = 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const fn = arr[h % arr.length];
  return typeof fn === 'function' ? fn : '';
}

/**
 * 渲染一句生活流。
 *
 * @param {string} kind
 * @param {{hour:number, minute:number, mood:number, energy:number, seed:string}} p
 * @returns {string}
 */
export function renderActivity(kind, p) {
  const list = TEMPLATES[kind] || TEMPLATES.idle_think;
  const hour = Number(p.hour) || 0;
  const minute = Number(p.minute) || 0;
  const clock = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  const ctx = {
    part: partOfDay(hour),
    clock,
    mood: moodWord(p.mood),
    energy: energyWord(p.energy),
  };
  const fn = pickTemplate(list, p.seed);
  if (typeof fn !== 'function') return '';
  try { return String(fn(ctx) || '').trim(); } catch { return ''; }
}

export default { ACTIVITY_KINDS, pickActivity, renderActivity };
