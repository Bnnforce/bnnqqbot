/**
 * mem-relation/dims — 关系三维补算
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么是定时任务，不是入站钩子
 *
 *   入站是热路径 —— 每条消息都跑一遍。三维计算要遍历整个互动表，
 *   放进入站会拖慢每条消息（旧插件实测过这个坑）。
 *
 *   所以拆开：
 *     入站   只累计 interactions 次数（轻）
 *     定时   遍历全表，补算 closeness / sync / tension（重）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 三维怎么算（纯函数，可复现）
 *
 *   interactions  互动次数 —— 入站累计，这里只读
 *   closeness     亲近度   = 1 - e^(-n/8)      互动越多越接近 1，但边际递减
 *   sync          同步度   = 对话占比（一来一回）—— 互动数相同，交替越多越同步
 *   tension       张力     = 情绪越负面越高（读 mood 轴的 valence）
 *
 * 设计取舍：
 *   · 不用 LLM。三维是统计量，用模型算等于花几十块钱猜一个除法
 *   · 可复现：同样的互动表永远算出同样的数，出问题能查
 *   · 单调：互动增多时 closeness 不会下降（除了时间衰减）
 *
 * @module dsh-bnnqqbot/modules/mem-relation/dims
 */

/** 亲密度的「半衰互动数」：8 次互动到 0.63，20 次到 0.92。 */
const CLOSENESS_K = 8;

/**
 * 互动次数 → 亲近度。
 *
 * 用 1 - e^(-n/k) 而不是 min(n/20, 1)：
 *   后者在 20 次时突然封顶，前者平滑逼近 1，更符合「越熟越难再熟」。
 *
 * @param {number} n
 * @returns {number} 0~1
 */
export function closenessOf(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v === 0) return 0;
  return Math.round((1 - Math.exp(-v / CLOSENESS_K)) * 1000) / 1000;
}

/**
 * 同步度：两人对话的「交替率」。
 *
 * 判据：同一对人之间，A 说完 B 说、B 说完 A 说的次数占比。
 * 交替越多 = 越像在真正对话，而不是各说各的。
 *
 * @param {number} interactions 总互动数
 * @param {number} alternations 交替次数
 * @returns {number} 0~1
 */
export function syncOf(interactions, alternations) {
  const total = Number(interactions) || 0;
  const alt = Number(alternations) || 0;
  if (total <= 1) return 0;
  // 最多 total-1 次交替（完全交替）
  return Math.round(Math.min(alt / (total - 1), 1) * 1000) / 1000;
}

/**
 * 张力：情绪越负面越高。
 *
 * @param {number} valence 情绪价 0~1（0 最负面，1 最正面）
 * @returns {number} 0~1
 */
export function tensionOf(valence) {
  const v = Number(valence);
  if (!Number.isFinite(v)) return 0;
  // valence 0.5 是中性 → 张力 0；越往下越高
  const t = Math.max(0, (0.5 - v) / 0.5);
  return Math.round(Math.min(t, 1) * 1000) / 1000;
}

/** 一天多少毫秒。 */
const DAY = 86400_000;
/** 超过这么多天没互动，closeness 开始衰减。 */
const DECAY_AFTER_DAYS = 14;
/** 每过一天衰减多少（乘性）。 */
const DECAY_PER_DAY = 0.992;

/**
 * 时间衰减：久不互动，亲近度往下掉。
 *
 * @param {number} closeness
 * @param {number} lastAt 上次互动时间戳
 * @param {number} now
 * @returns {number}
 */
export function decayed(closeness, lastAt, now) {
  const base = Number(closeness) || 0;
  const last = Number(lastAt) || 0;
  if (base <= 0 || last <= 0) return base;
  const days = (Number(now) - last) / DAY;
  if (days <= DECAY_AFTER_DAYS) return base;
  const over = Math.floor(days - DECAY_AFTER_DAYS);
  return Math.round(base * Math.pow(DECAY_PER_DAY, over) * 1000) / 1000;
}

/**
 * 给一个互动表补算三维。
 *
 * @param {Record<string, object>} table 键 "uidA|uidB"
 * @param {{valence?: number, now?: number}} [opts]
 * @returns {{table: Record<string, object>, changed: number}}
 */
export function recomputeDims(table, opts = {}) {
  const now = Number(opts.now) || Date.now();
  const valence = Number.isFinite(Number(opts.valence)) ? Number(opts.valence) : 0.5;
  const next = {};
  let changed = 0;

  for (const key of Object.keys(table || {})) {
    const e = table[key] || {};
    const interactions = Math.max(0, Number(e.interactions) || 0);
    const alternations = Math.max(0, Number(e.alternations) || 0);
    const lastAt = Number(e.lastAt) || 0;

    const closeness = decayed(closenessOf(interactions), lastAt, now);
    const sync = syncOf(interactions, alternations);
    // 张力是全局情绪驱动的，只对「有互动」的生效
    const tension = interactions > 0 ? tensionOf(valence) : 0;

    const before = {
      closeness: Number(e.closeness) || 0,
      sync: Number(e.sync) || 0,
      tension: Number(e.tension) || 0,
    };
    if (Math.abs(before.closeness - closeness) > 0.001
      || Math.abs(before.sync - sync) > 0.001
      || Math.abs(before.tension - tension) > 0.001) {
      changed += 1;
    }

    next[key] = {
      ...e,
      interactions,
      alternations,
      closeness,
      sync,
      tension,
      close: closeness >= 0.6,
      updatedAt: now,
    };
  }
  return { table: next, changed };
}

export default { closenessOf, syncOf, tensionOf, decayed, recomputeDims };
