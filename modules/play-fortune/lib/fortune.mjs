/**
 * play-fortune/lib/fortune — 抽签纯逻辑（原 lib/base/games.js 的抽签段，阶段 5 迁入模块）
 *
 * 种子散列 → mulberry32 → 签等/签文；同一天同一人固定。
 *
 * @module play-fortune/lib/fortune
 */

export const FORTUNE_TIERS = [
  { key: 'great', label: '大吉', weight: 1, emoji: '🌟', min: 9, max: 10, tone: 'best' },
  { key: 'good', label: '中吉', weight: 3, emoji: '✨', min: 8, max: 8, tone: 'good' },
  { key: 'small', label: '小吉', weight: 5, emoji: '🍀', min: 7, max: 7, tone: 'good' },
  { key: 'last', label: '末吉', weight: 6, emoji: '🌱', min: 6, max: 6, tone: 'mild' },
  { key: 'plain', label: '平', weight: 5, emoji: '☁️', min: 5, max: 5, tone: 'mild' },
  { key: 'minor', label: '小凶', weight: 3, emoji: '🌧️', min: 3, max: 4, tone: 'low' },
  { key: 'bad', label: '凶', weight: 1, emoji: '⛈️', min: 1, max: 2, tone: 'low' },
];

/** 兼容：只要「吉」档的旧接口（外部若还按 key 取）。 */

export const FORTUNE_TIERS_LUCKY_ONLY = FORTUNE_TIERS.filter((t) => t.min >= 6);

/**
 * 签文来源：**外部金句库优先**（`人格/每日金句.txt`，300+ 条），读不到回退内置。
 *
 * 为什么用金句当签文（主人 2026-11-09 第三轮要求）：
 *   「金句库给抽签用」—— 原来的今日金句功能被移除，那批金句（都是积极、温和的）
 *   正好当签文：**不管抽到几分的签，配的话都是暖的**。
 *   这样即使抽到「凶」，读到的也是「慢一点也没关系」，不会真让人难受。
 */
const BUILTIN_LINES = [
  '慢一点也没关系，你又不赶着去成为别人。',
  '把今天过好，就已经赢过昨天的自己了。',
  '不必事事满分，及格也是一种活法。',
  '你不是懒，你只是电量需要充一会儿。',
  '能好好吃饭的人，运气一般不会太差。',
  '先照顾好自己的心情，再去照顾世界。',
  '有些事做不成，是老天在帮你省力气。',
  '别急，属于你的会在你准备好的时候来。',
  '允许自己普通，也允许自己闪闪发光。',
  '今天也要记得，你不是一个人在扛。',
  '休息不是偷懒，是为了走更远的路。',
  '你不需要向任何人证明你值得被喜欢。',
  '走慢一点，风景才看得清。',
  '遇到难过的事，先睡一觉，明天再想。',
  '好好吃饭、好好睡觉，是最低成本的转运。',
  '不是所有努力都要立刻有回声。',
  '世界很吵，记得听听自己的声音。',
  '别把别人的标准，当成自己的尺子。',
  '今天的你，已经比昨天更厉害一点了。',
  '遇到烂人烂事，绕开就是赢。',
  '想做的事现在就做，想见的人现在就见。',
  '生活不是考试，没有标准答案。',
];

/**
 * 加载签文库。
 *
 * @param deps.root  可选，数据根（`{root}/人格/每日金句.txt`）
 * @param deps.readFile  可选，读文件函数（测试注入，避免真读盘）
 * @returns 非空数组；任何失败都回退内置
 */

export function loadFortuneLines(deps) {
  try {
    const root = String(deps?.root ?? '').trim();
    if (!root) return BUILTIN_LINES.slice();
    const join = deps?.join;
    const readFile = deps?.readFile;
    if (typeof join !== 'function' || typeof readFile !== 'function') return BUILTIN_LINES.slice();
    const raw = readFile(join(root, '人格', '每日金句.txt'), 'utf8');
    const list = String(raw ?? '')
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter((x) => x && !x.startsWith('#') && !x.startsWith('//'));
    return list.length > 0 ? list : BUILTIN_LINES.slice();
  } catch {
    return BUILTIN_LINES.slice();
  }
}

/** 兼容旧接口：全部签文（内置那份，测试/诊断用）。 */

export const FORTUNE_LINES = BUILTIN_LINES.slice();

/**
 * 按权重抽一个签等（可注入 rng）。
 * @returns 签等对象（永远合法）
 */

export function pickFortuneTier(rng = Math.random) {
  const total = FORTUNE_TIERS.reduce((s, t) => s + t.weight, 0);
  let r = rng() * total;
  for (const t of FORTUNE_TIERS) {
    r -= t.weight;
    if (r < 0) return t;
  }
  return FORTUNE_TIERS[FORTUNE_TIERS.length - 1];
}

/** 在签等区间内取一个分数（1-10）。 */

export function pickFortuneScore(tier, rng = Math.random) {
  const t = tier && typeof tier === 'object' ? tier : FORTUNE_TIERS[4];
  const min = Math.max(1, Math.floor(Number(t.min) || 1));
  const max = Math.min(10, Math.floor(Number(t.max) || min));
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

/** 分数 → 星级（满分 5 星，按 10 分制换算）。 */

export function scoreStars(score) {
  const s = Math.max(0, Math.min(10, Math.floor(Number(score) || 0)));
  return Math.max(1, Math.round(s / 2));
}

/**
 * 抽一签（**每天固定一种** —— 2026-11-09 第四轮，主人要求）。
 *
 * 为什么改成按天固定：
 *   主人说「一天一种签，不用多种」。原来每次点都重抽，同一个人能反复抽到好签，
 *   签的意义就没了。现在**同一天同一个人永远是同一签**，第二天才换。
 *
 * 怎么做到「稳定」：
 *   · **不用 `Math.random`**（那每次都变）；用「日期 + 身份」做确定性散列当随机种子；
 *   · 种子输入：`日期键 | 用户身份 | 分组盐` —— 同一天同一人 → 同一种子 → 同一结果；
 *   · 跨天自动变（日期键变了）。
 *
 * 与旧行为的兼容：
 *   · 仍支持注入 `rng` 覆盖（测试/诊断用）；
 *   · 不传 `seed` 时退回旧行为（每次随机）—— 但**线上调用必须传 seed**。
 *
 * @param opts.seed   种子串（**线上必须给**：`YYYY-MM-DD|uid`）
 * @param opts.rng    可选，显式随机源（给了就忽略 seed，测试专用）
 * @param opts.lines  签文库
 * @returns `{ tier, score, line, seed, dateKey }`
 */

export function drawFortune(opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const lines = Array.isArray(o.lines) && o.lines.length ? o.lines : BUILTIN_LINES;
  const seed = String(o.seed ?? '').trim();

  // 有显式 rng → 用它（测试）；否则用 seed 派生确定性随机源
  const rng = typeof o.rng === 'function'
    ? o.rng
    : (seed ? seededRng(seed) : Math.random);

  const tier = pickFortuneTier(rng);
  const score = pickFortuneScore(tier, rng);
  const i = Math.floor(rng() * lines.length);
  const line = lines[i] ?? lines[0];

  return { tier, score, line, seed, dateKey: seed ? seed.split('|')[0] : '' };
}

/**
 * 由种子串派生**确定性**随机源（同一 seed 永远产生同一序列）。
 *
 * 算法：FNV-1a 32 位散列 → mulberry32 伪随机。
 * 选它的理由：无依赖、分布够均匀、状态只有 32 位、可复现 —— 抽签不需要密码学强度。
 *
 * @returns `() => number`（每次调用返回 [0,1) 的下一个值）
 */

export function seededRng(seed) {
  const s = String(seed ?? '');
  // FNV-1a
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  // mulberry32
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 日期键（`YYYY-MM-DD`，按 +08:00 算 —— 不能用宿主时区，Android 可能是别的）。
 *
 * @param now 毫秒时间戳（默认 Date.now()）
 */

export function fortuneDateKey(now) {
  const ms = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const t = new Date(ms + 8 * 3600_000);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const d = String(t.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}


export function createCooldown(cfg = DEFAULT_CONFIG) {
  const c = cfg ?? DEFAULT_CONFIG;
  const last = new Map();

  return {
    /**
     * 检查并占用一次。
     * @param key 通常是 `${gid}:${uid}`
     * @param now 当前时间（ms）
     * @returns `{ ok: true }` 放行；`{ ok: false, retryAfterMs }` 拒绝
     */
    check(key, now) {
      const k = String(key ?? '');
      const t = Number(now);
      const ms = Math.max(0, Number(c.cooldownMs) || 0);
      if (!k || !Number.isFinite(t)) return { ok: true };
      if (ms <= 0) return { ok: true };

      const prev = last.get(k);
      if (typeof prev === 'number' && t - prev < ms) {
        return { ok: false, retryAfterMs: ms - (t - prev) };
      }

      // 上限保护：超了清一半（Map 迭代序 = 插入序，够用）
      const cap = Math.max(1, Number(c.cooldownMaxKeys) || 5000);
      if (last.size >= cap && !last.has(k)) {
        let drop = Math.ceil(cap / 2);
        for (const kk of last.keys()) {
          if (drop-- <= 0) break;
          last.delete(kk);
        }
      }
      last.set(k, t);
      return { ok: true };
    },

    /** 清空（测试用 / 热重载时）。 */
    clear() { last.clear(); },

    /** 当前记录数（诊断用）。 */
    size() { return last.size; },
  };
}

/** 冷却拒绝时的统一回话（不报错、不禁言，只是提醒）。 */
