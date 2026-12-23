/**
 * base/points — 积分账本（统一入口）
 *
 * 统一化（2026-12-12）：store / config / earn / spend / leaderboard 五合一。
 * 对外导出的名字不变，内部拆成小节。
 */
import { join } from 'node:path';
import { existsSync, readdirSync, mkdirSync, renameSync } from 'node:fs';
import { readJson } from './io/read.js';
import { writeTextAtomic } from './io/write.js';
import { withLock } from './io/lock.js';
import { ERR, shopErr } from './errors.js';
import { kindPath, kindDir, getEntry } from './registry.js';
// dateKeyOf 定义在 pipeline/collect.js；points.js 多处调用它算「今天」，
// 之前漏了这行 import，调用时会 ReferenceError（模块能加载，一调就炸）
import { dateKeyOf } from './pipeline/collect.js';
import { gateOf } from '../rules/engine.js';
// canPlaySelf 用 canWrite 判定玩法写入权限；之前漏了 import（真调 play_* 时会 ReferenceError）
import { canWrite } from './policy.js';

/**
 * play/points/index.js — 积分门面（把店铺接到新插件的路径层与配置层）
 *
 * 这里只做三件事：
 *   ① 按注册表算出「写新路径 / 读旧优先」的双根
 *   ② 把 玩法参数（config/game.json）喂给店铺
 *   ③ 暴露几个常用动作给工具层
 *
 * 玩法算法本身在 earn.mjs / spend.mjs（从旧扩展包 1:1 搬来，未改逻辑）。
 *
 * @module dsh-bnnbot/play/points
 */


/**
 * 读玩法参数（config/game.json），缺失用默认值。
 *
 * @param {{paths:object, registry:object}} deps
 * @returns {object}
 */
export function loadGameConfig(deps) {
  try {
    const file = join(kindDir(deps.paths, deps.registry, 'points').path, '..', '..', 'config', 'game.json');
    const raw = readJson(file, null);
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

/**
 * 建积分店铺（双根：写新路径，读旧路径优先）。
 *
 * @param {{paths:object, registry:object}} deps
 * @param {object} [cfgOverride]
 * @returns {object} store
 */
export function createStore(deps, cfgOverride) {
  const writeRoot = kindPath(deps.paths, deps.registry, 'points');
  const readRoot = kindDir(deps.paths, deps.registry, 'points').path;
  const cfg = mergePointsConfig(DEFAULT_POINTS_CONFIG, cfgOverride || {});
  return createPointsStore({ dataRoot: writeRoot, readRoot, cfg });
}

/**
 * 签到。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, nowMs?:number}} p
 */
export function checkin(store, p) {
  return doCheckin(store, p);
}

/**
 * 今日状态。
 *
 * @param {object} store
 * @param {string} openid
 * @param {number} [nowMs]
 */
export function statusOf(store, openid, nowMs) {
  return todayStatus(store, openid, nowMs);
}

/**
 * 扣分 / 退分。
 */
export const spend = pay;
export const giveBack = refund;

/**
 * 玩法写入的权限判定：只能写自己的档案。
 *
 * 注册表 points 是 `writable: self` —— 群友给自己签到/抽签/猜拳/掷骰子，
 * 替别人一律拒。收在这里，玩法工具共用一份，避免各写一遍。
 *
 * @param {object} deps
 * @param {string} userId 要写谁的档案
 * @param {string} requestedBy 发起人
 * @returns {{allowed:boolean, rule:string, reason:string}}
 */
export function canPlaySelf(deps, userId, requestedBy) {
  // 规则门禁（gates.play，面板「规则」Tab 可调）：
  //   · self（默认）= 只能给自己玩（主人也不能替别人玩，按注册表 points=self）
  //   · owner_proxy = 只能给自己玩，主人可以替别人玩
  //   · anyone      = 不限制
  const rules = (() => { try { return deps && typeof deps.rules === 'function' ? deps.rules() : undefined; } catch { return undefined; } })();
  const gate = gateOf(rules, 'gates.play');
  const ownerIds = (() => { try { return deps && typeof deps.ownerIds === 'function' ? deps.ownerIds() : ((deps.config && deps.config.ownerIds) || []); } catch { return []; } })();
  if (gate === 'anyone') return { allowed: true, rule: 'play', reason: '玩法门禁已按规则关闭（不限制）' };
  if (gate === 'owner_proxy') {
    if (!requestedBy) return { allowed: false, rule: 'play', reason: '认不出你是谁（拿不到 openid）' };
    if (requestedBy === userId) return { allowed: true, rule: 'play', reason: '给自己玩' };
    if (ownerIds.includes(requestedBy)) return { allowed: true, rule: 'play', reason: '主人代玩' };
    return { allowed: false, rule: 'play', reason: '只能给自己玩；替别人玩需要主人操作' };
  }
  const entry = getEntry(deps.registry, 'kinds', 'points') || { writable: 'none' };
  return canWrite({
    entry,
    requestedBy,
    // 统一主人名单：配置 + 面板名单按 ownerPolicy 合并
    ownerIds,
    ownerId: userId,
    action: 'update',
    rules,
  });
}



// ── store ──
/**
 * points/store — 积分存档（2026-11-17）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 存档布局：
 *   <dataRoot>/<openid>.json
 *
 * 为什么按 openid（不按群）：
 *   实测验证 —— 同一人在不同群的 openid **完全相同**（主人 在 3 个群同 id），
 *   所以 openid 天然是跨群唯一键。这正是"全局积分"的存储基础。
 *
 * 铁律：
 *   · 所有写走原子写（临时文件 + rename）
 *   · 所有读有 try-catch，损坏 → 备份 .corrupt + 重建
 *   · 锁的 key 是 openid（按人串行，不同人并行）
 *   · **不与 groupId 锁嵌套**（见审查报告的死锁分析）
 * ═══════════════════════════════════════════════════════════════════════════
 */

const OPENID_RE = /^[0-9A-Za-z_-]{8,64}$/;

function assertOpenid(openid) {
  const o = String(openid ?? '');
  if (!OPENID_RE.test(o)) {
    throw shopErr(ERR.INVALID_ARG, `openid 非法: ${o.slice(0, 12)}`, { openid: o.slice(0, 12) });
  }
  return o;
}



/** 新建一个空档案。 */
export function createEmptyPoints(openid, name, nowIso) {
  return {
    version: DEFAULT_POINTS_CONFIG.stateVersion,
    openid,
    name: String(name ?? '').slice(0, 40),
    balance: 0,

    checkin: { lastDate: '', totalDays: 0 },
    fortune: { lastDateKey: '', lastScore: 0 },
    dailyPlay: { date: '', used: 0, byGame: {} },

    stats: {
      totalEarned: 0,
      totalSpent: 0,
      firstSeenAt: nowIso,
      lastActiveAt: nowIso,
    },

    ledger: [],
  };
}

/**
 * 创建积分存储。
 *
 * @param {{dataRoot:string, cfg?:object, logger?:object}} opts
 */
/**
 * 把任意形态的积分档案补成完整结构。
 *
 * 为什么需要：in 途换实现或手改文件都可能缺字段（实测：档案只有 balance 没有 stats，
 * 一签到就炸 Cannot read properties of undefined）。这里做一次浅合并，
 * 让「字段缺失」不再等于「功能不可用」。
 *
 * @param {object|null} data 读到的档案（可能缺字段）
 * @param {string} openid
 * @param {string} [name]
 * @param {string} [nowIso]
 * @returns {object}
 */
export function normalizePoints(data, openid, name, nowIso) {
  const base = createEmptyPoints(openid, name, nowIso);
  if (!data || typeof data !== 'object') return base;
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  return {
    ...base,
    ...data,
    openid: data.openid || openid,
    name: typeof data.name === 'string' ? data.name : (name || ''),
    balance: Number.isFinite(Number(data.balance)) ? Number(data.balance) : 0,
    checkin: { ...base.checkin, ...obj(data.checkin) },
    fortune: { ...base.fortune, ...obj(data.fortune) },
    dailyPlay: { ...base.dailyPlay, ...obj(data.dailyPlay), byGame: obj(obj(data.dailyPlay).byGame) },
    stats: { ...base.stats, ...obj(data.stats) },
    ledger: Array.isArray(data.ledger) ? data.ledger : [],
  };
}

export function createPointsStore(opts = {}) {
  const dataRoot = String(opts.dataRoot ?? '').trim();
  if (!dataRoot) throw shopErr(ERR.CONFIG_INVALID, 'createPointsStore 需要 dataRoot');
  const cfg = { ...DEFAULT_POINTS_CONFIG, ...(opts.cfg || {}) };
  const logger = opts.logger;

  // 迁移期双根：读走 readRoot（旧路径优先），写只写 dataRoot（新路径）。
  // 单根时两者相同，行为与旧实现完全一致。
  const readRoot = String(opts.readRoot ?? '').trim() || dataRoot;
  const fileOf = (openid) => join(dataRoot, `${assertOpenid(openid)}.json`);
  const readFileOf = (openid) => join(readRoot, `${assertOpenid(openid)}.json`);

  let ensured = false;
  const ensureRoot = () => {
    if (ensured) return;
    try { mkdirSync(dataRoot, { recursive: true }); ensured = true; } catch { /* retry next */ }
  };

  return {
    dataRoot,
    readRoot,
    cfg,


    /** 读档案（不存在返回 null）。 */
    read(openid) {
      ensureRoot();
      return readJson(readFileOf(openid));
    },

    /** 写档案（原子）。 */
    write(openid, data) {
      ensureRoot();
      try {
        writeTextAtomic(fileOf(openid), `${JSON.stringify(data, null, 2)}\n`);
        invalidateTopCache(dataRoot);
      } catch (e) {
        throw shopErr(ERR.STORE_WRITE_FAILED, `写积分失败: ${e instanceof Error ? e.message : String(e)}`);
      }
    },

    /** 读或建（不持锁，供只读场景）。 */
    readOrCreate(openid, name, nowIso) {
      return normalizePoints(this.read(openid), assertOpenid(openid), name, nowIso);
    },

    /**
     * 事务：读-改-写全程持锁。
     *
     * @param {string} openid
     * @param {(data:object) => (object|void|Promise<object|void>)} mutator
     * @param {{name?:string, nowIso?:string}} init 档案不存在时用于创建
     */
    async update(openid, mutator, init = {}) {
      const oid = assertOpenid(openid);
      return withLock(fileOf(oid), async () => {
        const nowIso = init.nowIso || new Date().toISOString();
        let d = normalizePoints(readJson(readFileOf(oid)), oid, init.name, nowIso);
        const next = await mutator(d);
        const out = next && typeof next === 'object' ? next : d;
        writeTextAtomic(fileOf(oid), `${JSON.stringify(out, null, 2)}\n`);
        invalidateTopCache(dataRoot);
        return out;
      });
    },

    /** 只读事务（持锁，保证读到一致快照）。 */
    async readLocked(openid, fn) {
      const oid = assertOpenid(openid);
      return withLock(fileOf(oid), async () => fn(readJson(readFileOf(oid))));
    },

    /**
     * 追加 ledger（自动裁剪到 maxLedger）。
     * @returns {object} 传入的 data（已修改）
     */
    pushLedger(data, entry) {
      const max = Number(cfg.maxLedger) > 0 ? Number(cfg.maxLedger) : 100;
      data.ledger = Array.isArray(data.ledger) ? data.ledger : [];
      data.ledger.push(entry);
      if (data.ledger.length > max) data.ledger = data.ledger.slice(-max);
      return data;
    },

    /** 列出所有有档案的 openid（排行榜/运维用）。 */
    listOpenids() {
      ensureRoot();
      try {
        const roots = readRoot === dataRoot ? [dataRoot] : [dataRoot, readRoot];
        const names = new Set();
        for (const root of roots) {
          try {
            for (const f of readdirSync(root)) names.add(f);
          } catch { /* 某个根不存在就跳过 */ }
        }
        return [...names]
          .filter((f) => f.endsWith('.json') && !f.includes('.corrupt-') && !f.includes('.tmp-'))
          .map((f) => f.replace(/\.json$/, ''))
          .filter((x) => OPENID_RE.test(x));
      } catch { return []; }
    },

    /** 删除某人档案（「清空积分」用）。 */
    remove(openid) {
      const f = fileOf(openid);
      try {
        if (!existsSync(f)) return false;
        renameSync(f, `${f}.deleted-${Date.now()}`);
        return true;
      } catch { return false; }
    },

    /** 从 ledger 重建余额（存档损坏时的保险）。 */
    rebuildFromLedger(data) {
      if (!Array.isArray(data?.ledger)) return null;
      let bal = 0;
      let earned = 0;
      let spent = 0;
      for (const e of data.ledger) {
        const d = Number(e?.delta) || 0;
        bal += d;
        if (d > 0) earned += d;
        else spent += -d;
      }
      return { balance: bal, totalEarned: earned, totalSpent: spent };
    },

    _assertOpenid: assertOpenid,
  };
}


// ── config ──
/**
 * points/config — 积分系统的全部参数（2026-11-17）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 设计红线（与 shop/config.mjs 同款）：
 *   ① 不允许硬编码本机路径 —— dataRoot 由调用方注入
 *   ② 不允许硬编码人格名 / 群 id
 *   ③ 所有时间口径统一走 timezone
 *
 * 经济参数已按实测校准（见 Bot/维护/积分方案-审查报告-20261117.md）：
 *   抽签期望 2.625（逐档计算验证）
 *   猜拳期望 0.333/次（赢1/3×2 + 平1/3×0 + 输1/3×−1）
 *   全勤日产出 14.29 / 常见 7.63 / 最低 5.00
 *   定价 8/14/25 → 常见买基础净 −0.37、全勤买常规净 +0.29（双最优）
 * ═══════════════════════════════════════════════════════════════════════════
 */

export const DEFAULT_POINTS_CONFIG = {
  enabled: true,

  // ── 时间 ──
  /**
   * 所有「每日」口径的时区。
   *
   * ═══════════════════════════════════════════════════════════════════════
   * ★★ 积分系统**没有**「每日重置」定时任务 —— 也不需要（2026-12-08 确认）
   *
   *   全部是**惰性判定（lazy reset）**：每次读写时把「档案里存的 dateKey」
   *   与「当前时区的 dateKey」比一次，不等就当新的一天算。
   *
   *   实现集中在两处：
   *     · lib/points/earn.mjs 的 todayStatus()  —— 统一状态视图
   *     · lib/points/earn.mjs 的各个 fromXxx() —— 写入时各自判断
   *
   *   落到数据上是这几个字段：
   *     checkin.lastDate        'YYYY-MM-DD'
   *     fortune.lastDateKey     'YYYY-MM-DD'
   *     pairing.lastDateKey     'YYYY-MM-DD'  + awardedToday 计数
   *     dailyPlay.date          'YYYY-MM-DD'  + byGame 计数（猜拳/骰子）
   *
   *   为什么不用定时任务：
   *     ✅ 不用在零点跑东西，省一次唤醒
   *     ✅ 进程重启/休眠/错过零点都不会漏重置
   *     ✅ 测试可以直接把 nowMs 往前拨一天来验证（已实测跨天）
   *     ⚠️ 档案里会留着昨天的旧值 —— 下次写入时自然覆盖，不影响正确性
   *
   *   唯一要注意：**日期键必须用同一个时区算**。这里统一用这个字段，
   *   换时区等于换日界，改之前想清楚。
   * ═══════════════════════════════════════════════════════════════════════
   */
  timezone: 'Asia/Shanghai',

  // ── 获取：签到 ──
  checkinPoints: 5,

  // ── 获取：抽签（score 1-10 → 积分）──
  /** index = score，数组 [0] 占位不用。期望值 2.625。 */
  fortunePoints: [0, 0, 0, 1, 1, 2, 3, 3, 4, 5, 5],
  //              ↑1↑2↑3↑4↑5↑6↑7↑8↑9↑10
  // score:       1→0  2→0  3→1  4→1  5→2  6→3  7→3  8→4  9→5  10→5

  // ── 获取：猜拳 ──
  rpsWinPoints: 2,
  rpsTiePoints: 0,
  rpsLosePoints: -1,
  /** 输了最多扣到 0（不允许负余额）。 */
  rpsAllowNegative: false,

  // ── 获取：骰子 ──
  dicePoints: 1,

  // ── 限次（每个玩法每天最多几次有分）──
  perGameDailyCap: 5,
  /**
   * ★ 2026-12-08 新增：结缘每天**前几次**给分。
   *
   * 主人 2026-12-02 定：「一天只能结一个人太奇怪了，可以再次结缘，但积分获取只有三次」。
   * 原来这个 3 是写死在 earn.mjs 里的魔法数字，取不到也改不了；
   * 现在挪到配置里，和 perGameDailyCap 并列。
   */
  pairingDailyAwardMax: 3,
  /**
   * 同一玩法两次得分之间的冷却。
   * ★ 2026-11-17 主人明确：「不限制分数上限，只限制拿分次数，每个玩法 5 次上限」
   *   → 冷却默认设为 0（即**不启用**）。保留这个字段是为了将来真需要时能开。
   */
  playCooldownMs: 0,

  // ── 上限 ──
  /** ledger 保留条数。 */
  maxLedger: 100,
  /** 排行榜显示条数。 */
  leaderboardSize: 5,
  leaderboardEnabled: true,

  // ── 隐私 ──
  /** 余额是否只对自己可见（默认是）。 */
  balancePrivate: true,

  // ── 存档 ──
  stateVersion: 1,
};

/** 深合并（只一层）。 */
export function mergePointsConfig(base = DEFAULT_POINTS_CONFIG, override = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(override || {})) {
    if (v === undefined) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = { ...base[k], ...v };
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** 校验配置（返回错误列表）。 */
export function validatePointsConfig(cfg) {
  const errs = [];
  if (!cfg || typeof cfg !== 'object') return ['config 不是对象'];
  const int = (k, min) => {
    const v = cfg[k];
    if (!Number.isInteger(v) || v < min) errs.push(`${k} 必须是非负整数`);
  };
  int('checkinPoints', 0);
  int('dicePoints', 0);
  int('perGameDailyCap', 1);
  int('pairingDailyAwardMax', 0);
  if (!Array.isArray(cfg.fortunePoints) || cfg.fortunePoints.length !== 11) {
    errs.push('fortunePoints 必须是长度 11 的数组（index 0 占位）');
  } else if (cfg.fortunePoints.some((x) => !Number.isInteger(x) || x < 0)) {
    errs.push('fortunePoints 元素必须是非负整数');
  }
  return errs;
}

/** score(1-10) → 积分。 */
export function fortunePointsOf(cfg, score) {
  const s = Math.max(1, Math.min(10, Math.floor(Number(score) || 0)));
  const arr = cfg?.fortunePoints;
  if (!Array.isArray(arr) || arr.length < 11) return 0;
  return Math.max(0, Number(arr[s]) || 0);
}


// ── earn ──
/**
 * points/earn — 积分产出（2026-11-17）
 *
 * 四个来源：签到 / 抽签 / 猜拳 / 骰子
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 防刷设计（这是本模块的核心）：
 *
 *   ① 签到 —— 按日期键判重（一天一次）
 *   ② 抽签 —— 按 dateKey 判重（抽签本来就是"一天一种"）
 *   ③ 猜拳/骰子 —— **只限次数，不限分数**（主人 2026-11-17 明确）：
 *        · 每个玩法每天最多 perGameDailyCap 次（默认 5）
 *        · **每日总分不设上限** —— 你抽到大吉 +5 就是 +5，玩满 5 次就该拿满
 *        · 冷却默认关闭（playCooldownMs=0）
 *        · 超限后**照样能玩**，只是没有分（绝不阻断游戏）
 *
 * 🔴 关键原则：限制的是「得分」，不是「玩」。
 *    让玩家觉得"不让玩了"才是真正的失败。
 * ═══════════════════════════════════════════════════════════════════════════
 */

/** 内存级冷却表：`${openid}:${gameId}` → 上次得分时间戳。 */
const COOLDOWN = new Map();

export function _resetCooldowns() {
  COOLDOWN.clear();
}

function cooldownOk(openid, gameId, ms, nowMs) {
  if (!(ms > 0)) return true;
  const k = `${openid}:${gameId}`;
  const last = COOLDOWN.get(k);
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (last && now - last < ms) return false;
  return true;
}

function markCooldown(openid, gameId, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  COOLDOWN.set(`${openid}:${gameId}`, now);
}

/** 推一条 ledger 并更新余额/统计。 */
function applyDelta(store, data, delta, entry) {
  const d = Number(delta) || 0;
  data.balance = Math.max(0, (Number(data.balance) || 0) + d);
  if (d > 0) data.stats.totalEarned = (Number(data.stats.totalEarned) || 0) + d;
  else data.stats.totalSpent = (Number(data.stats.totalSpent) || 0) + (-d);
  data.stats.lastActiveAt = entry.at;
  store.pushLedger(data, { ...entry, delta: d, balance: data.balance });
  return data;
}

// ─────────────────────────────────────────────────────────────────────────
// ① 签到
// ─────────────────────────────────────────────────────────────────────────

/**
 * 每日签到。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, nowMs?:number}} p
 * @returns {Promise<{ok:boolean, reason?:string, points?:number, balance?:number, totalDays?:number}>}
 */
export async function doCheckin(store, p) {
  const cfg = store.cfg;
  const nowMs = p.nowMs ?? Date.now();
  const today = dateKeyOf(nowMs, cfg.timezone);
  const points = Number(cfg.checkinPoints) || 0;

  return store.update(p.openid, (data) => {
    const last = String(data.checkin?.lastDate || '');
    if (last === today) {
      throw shopErr(ERR.ALREADY_DONE, '今天已经签过了', { today });
    }
    const at = new Date(nowMs).toISOString();
    data.checkin = {
      lastDate: today,
      totalDays: (Number(data.checkin?.totalDays) || 0) + 1,
    };
    applyDelta(store, data, points, { at, type: 'checkin' });
    return data;
  }, { name: p.name, nowIso: new Date(nowMs).toISOString() })
    .then((d) => ({ ok: true, points, balance: d.balance, totalDays: d.checkin.totalDays }))
    .catch((e) => {
      if (e?.code === ERR.ALREADY_DONE) return { ok: false, reason: 'ALREADY' };
      throw e;
    });
}

// ─────────────────────────────────────────────────────────────────────────
// ② 抽签
// ─────────────────────────────────────────────────────────────────────────

/**
 * 抽签发分（按 score，一天一次）。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, score:number, dateKey:string, nowMs?:number}} p
 */
/**
 * 结缘发分（2026-11-30）。
 *
 * 与 fromFortune 的区别：
 *   · 抽签的分数是 1~10 分制，用 fortunePoints 映射；
 *   · 结缘的「缘分值」是 20~99，且**积分由档位决定**（天作之合 +20 … 无缘 +1），
 *     不由分数线性映射 ⇒ 需要独立入口。
 *
 * 判重：同一人同一天只发一次（按 `dateKey`），防换号刷分。
 * 落库字段：`data.pairing = { lastDateKey, lastScore, lastTier }`。
 *
 * @param {object} store
 * @param {{openid:string, points:number, dateKey:string, score?:number, tier?:string, name?:string, nowMs?:number}} p
 * @returns {Promise<{ok:boolean, points?:number, balance?:number, reason?:string}>}
 */
export async function fromPairing(store, p) {
  const cfg = store.cfg;
  const nowMs = p.nowMs ?? Date.now();
  const dk = String(p.dateKey || dateKeyOf(nowMs, cfg.timezone));
  // ★ 2026-12-08：上限提到函数级（原来在 store.update 闭包里，外面取不到）
  const PAIRING_MAX = Number(cfg.pairingDailyAwardMax) || 3;
  // 闭包外收集结果（mutator 必须返回 data 本身，见下方注释）
  let _out = { awarded: false, points: 0, balance: 0, usedToday: 0 };
  const points = Math.max(0, Math.floor(Number(p.points) || 0));

  return store.update(p.openid, (data) => {
    // ★★ 2026-12-02 改（主人定）：
    //   「一天只能结一个人太奇怪了，可以再次结缘，但积分获取只有三次」
    //
    //   旧行为：同一天第二次直接抛 ALREADY_DONE，等于锁死只能结一次。
    //   新行为：
    //     · **可以反复结缘**（想抽几次抽几次）
    //     · 但**每天只前 3 次发积分**，第 4 次起只给结果、不给分
    //
    //   为什么用计数而不是「不给结」：
    //     结缘本质是社交玩笑，锁死次数反而让人扫兴；
    //     而积分是经济系统，必须防刷。两者分开才对。
    // ★ 2026-12-08：上限移进配置（不再是魔法数字），默认仍 3 次
    const PAIRING_DAILY_AWARD_MAX = Number(cfg.pairingDailyAwardMax) || 3;
    const last = String(data.pairing?.lastDateKey || '');
    // 同日重置计数；跨日清零
    const sameDay = last === dk;
    const usedToday = sameDay ? Math.max(0, Number(data.pairing?.awardedToday) || 0) : 0;
    const canAward = usedToday < PAIRING_DAILY_AWARD_MAX;

    const at = new Date(nowMs).toISOString();
    data.pairing = {
      lastDateKey: dk,
      lastScore: Number(p.score) || 0,
      lastTier: String(p.tier || ''),
      // 今天已发分的次数（用于「只剩 N 次」提示）
      awardedToday: usedToday + (canAward ? 1 : 0),
      drawToday: (sameDay ? Math.max(0, Number(data.pairing?.drawToday) || 0) : 0) + 1,
    };
    const awarded = canAward && points > 0;
    if (awarded) {
      applyDelta(store, data, points, { at, type: 'pairing', score: Number(p.score) || 0, tier: String(p.tier || '') });
    }
    // ★★ 2026-12-08 修（口径失真）：
    //   原来**无条件**返回 { ok:true, points }，即使 canAward=false 也报 points=10 ——
    //   调用方据此以为"发了 10 分"，实际账面没变（显示「+10」但余额不动）。
    //
    //   ⚠️ 关键约束：mutator 的返回值会被 store.update **原样写进档案**，
    //      所以这里**必须返回 data 本身**，不能包一层。
    //      结果信息用闭包外变量带出去（见下面的 _out）。
    _out = {
      awarded,
      points: awarded ? points : 0,
      balance: Number(data.balance) || 0,
      usedToday: Number(data.pairing?.awardedToday) || 0,
    };
    return data;
  }, { name: p.name, nowIso: new Date(nowMs).toISOString() })
    .then(() => ({
      ok: true,
      awarded: _out.awarded,
      points: _out.points,
      balance: _out.balance,
      reason: _out.awarded ? undefined : (points === 0 ? 'ZERO_POINTS' : 'DAILY_CAP'),
      pairingLeft: Math.max(0, PAIRING_MAX - _out.usedToday),
    }))
    .catch((e) => {
      if (e?.code === ERR.ALREADY_DONE) return { ok: false, reason: 'ALREADY', points: 0 };
      throw e;
    });
}

export async function fromFortune(store, p) {
  const cfg = store.cfg;
  const nowMs = p.nowMs ?? Date.now();
  const dk = String(p.dateKey || dateKeyOf(nowMs, cfg.timezone));
  const score = Math.max(1, Math.min(10, Math.floor(Number(p.score) || 0)));
  const points = fortunePointsOf(cfg, score);

  return store.update(p.openid, (data) => {
    const last = String(data.fortune?.lastDateKey || '');
    if (last === dk) {
      // 同一天已经领过 → 不改数据，用一个哨兵让外层知道
      throw shopErr(ERR.ALREADY_DONE, '今天已经领过抽签分', { dk });
    }
    const at = new Date(nowMs).toISOString();
    data.fortune = { lastDateKey: dk, lastScore: score };
    applyDelta(store, data, points, { at, type: 'fortune', score });
    return data;
  }, { name: p.name, nowIso: new Date(nowMs).toISOString() })
    .then((d) => ({ ok: true, points, balance: d.balance, score }))
    .catch((e) => {
      if (e?.code === ERR.ALREADY_DONE) return { ok: false, reason: 'ALREADY', points: 0 };
      throw e;
    });
}

// ─────────────────────────────────────────────────────────────────────────
// ③ 玩法（猜拳 / 骰子）
// ─────────────────────────────────────────────────────────────────────────

/**
 * 判断某个玩法现在还能不能得分（不写数据）。
 *
 * @param {object} store
 * @param {string} openid
 * @param {string} gameId 'rps' | 'dice'
 * @param {number} nowMs
 * @returns {Promise<{ok:boolean, reason?:string, used?:number, cap?:number}>}
 */
export async function canEarnPlay(store, openid, gameId, nowMs = Date.now()) {
  const cfg = store.cfg;
  const today = dateKeyOf(nowMs, cfg.timezone);
  const cap = Number(cfg.perGameDailyCap) || 5;

  return store.readLocked(openid, (data) => {
    if (!data) return { ok: true, used: 0, cap };
    const dp = data.dailyPlay || {};
    if (String(dp.date || '') !== today) return { ok: true, used: 0, cap };
    const used = Number(dp.byGame?.[gameId]) || 0;
    if (used >= cap) return { ok: false, reason: 'GAME_CAP', used, cap };
    if (!cooldownOk(openid, gameId, cfg.playCooldownMs, nowMs)) {
      return { ok: false, reason: 'COOLDOWN', used, cap };
    }
    return { ok: true, used, cap };
  });
}

/**
 * 玩法得分（猜拳用 delta，骰子用固定值）。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, gameId:string, delta?:number, nowMs?:number}} p
 *        delta 不传时用 cfg 里的默认值（骰子 = dicePoints）
 * @returns {Promise<{ok:boolean, reason?:string, delta:number, balance:number, left:number}>}
 */
export async function fromPlay(store, p) {
  const cfg = store.cfg;
  const nowMs = p.nowMs ?? Date.now();
  const today = dateKeyOf(nowMs, cfg.timezone);
  const cap = Number(cfg.perGameDailyCap) || 5;
  const gameId = String(p.gameId || '');

  // 前置检查（快速失败，不进锁）
  const pre = await canEarnPlay(store, p.openid, gameId, nowMs);
  if (!pre.ok) {
    const cur = store.read(p.openid);
    return {
      ok: false,
      reason: pre.reason,
      delta: 0,
      balance: Number(cur?.balance) || 0,
      left: Math.max(0, cap - (pre.used || 0)),
    };
  }

  let actualDelta = 0;
  return store.update(p.openid, (data) => {
    // 跨天重置
    if (String(data.dailyPlay?.date || '') !== today) {
      data.dailyPlay = { date: today, used: 0, byGame: {} };
    }
    data.dailyPlay.byGame = data.dailyPlay.byGame || {};
    const used = Number(data.dailyPlay.byGame[gameId]) || 0;
    if (used >= cap) {
      throw shopErr(ERR.GAME_CAP, '这个玩法今天的分拿满了', { gameId, used, cap });
    }

    // 计算增量
    let delta = Number.isFinite(Number(p.delta)) ? Number(p.delta) : Number(cfg.dicePoints) || 1;
    if (delta < 0 && cfg.rpsAllowNegative !== true) {
      // 不允许负余额 → 最多扣到 0
      delta = -Math.min(Math.abs(delta), Math.max(0, Number(data.balance) || 0));
    }

    const at = new Date(nowMs).toISOString();
    data.dailyPlay.byGame[gameId] = used + 1;
    data.dailyPlay.used = (Number(data.dailyPlay.used) || 0) + 1;

    actualDelta = delta;
    applyDelta(store, data, delta, { at, type: 'play', game: gameId });
    markCooldown(p.openid, gameId, nowMs);
    return data;
  }, { name: p.name, nowIso: new Date(nowMs).toISOString() })
    .then((d) => ({
      ok: true,
      delta: actualDelta,
      balance: d.balance,
      left: Math.max(0, cap - (Number(d.dailyPlay.byGame[gameId]) || 0)),
    }))
    .catch((e) => {
      if (e?.code === ERR.GAME_CAP) return { ok: false, reason: 'GAME_CAP', delta: 0, balance: 0, left: 0 };
      throw e;
    });
}

/**
 * 猜拳结算（按结果给分/扣分）。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, result:'win'|'tie'|'lose', nowMs?:number}} p
 */
export async function fromRps(store, p) {
  const cfg = store.cfg;
  const result = String(p.result || '');
  let delta = 0;
  if (result === 'win') delta = Number(cfg.rpsWinPoints) || 0;
  else if (result === 'tie') delta = Number(cfg.rpsTiePoints) || 0;
  else delta = Number(cfg.rpsLosePoints) || 0;

  const r = await fromPlay(store, {
    openid: p.openid, name: p.name, gameId: 'rps', delta, nowMs: p.nowMs,
  });
  return { ...r, result };
}

// ─────────────────────────────────────────────────────────────────────────
// ④ 查询
// ─────────────────────────────────────────────────────────────────────────

/** 读余额（不建档案）。 */
export function getBalance(store, openid) {
  const d = store.read(openid);
  return Number(d?.balance) || 0;
}

/**
 * 今日玩法状态的**唯一入口**（诊断 / 提示 / 卡片一律读这里）。
 *
 * ★★ 2026-12-08 重写：原来只覆盖「签到 / 抽签 / 猜拳 / 骰子」四样，
 *   结缘（每日 3 次）完全没进来 —— 于是 botplay/pairing.mjs 只能自己去猜，
 *   结果读错了 store，**永远提示「还能拿 3 次」**（主人实测指出）。
 *
 * 现在把**所有会每日重置的玩法**统一聚在这一处：
 *
 *   ┌────────┬──────────────────┬────────────┐
 *   │ 玩法   │ 落库字段          │ 每日上限    │
 *   ├────────┼──────────────────┼────────────┤
 *   │ 签到   │ checkin.lastDate  │ 1 次        │
 *   │ 抽签   │ fortune.lastDateKey│ 1 次       │
 *   │ 结缘   │ pairing.awardedToday│ 3 次      │
 *   │ 猜拳   │ dailyPlay.byGame.rps│ perGameDailyCap │
 *   │ 骰子   │ dailyPlay.byGame.dice│ perGameDailyCap │
 *   └────────┴──────────────────┴────────────┘
 *
 * ⚠️ **不需要定时任务清数据**：这里全部是**惰性判定** —— 每次读取时比较
 *   「落库的 dateKey」与「今天的 dateKey」，不同就当新的一天算。
 *   好处：不用零点跑任务、重启不会丢、离线跨天也对。
 *   代价：数据文件里会留着昨天的旧值（下次写入时自然覆盖）。
 *
 * @param {object} store
 * @param {string} openid
 * @param {number} [nowMs]
 */
export async function todayStatus(store, openid, nowMs = Date.now()) {
  const cfg = store.cfg;
  const today = dateKeyOf(nowMs, cfg.timezone);
  const d = store.read(openid);
  const cap = Number(cfg.perGameDailyCap) || 5;
  const pairingMax = Number(cfg.pairingDailyAwardMax) || 3;

  // ── 玩法类（猜拳/骰子）：整块按日期重置 ──
  const dp = d?.dailyPlay || {};
  const playFresh = String(dp.date || '') !== today;
  const byGame = playFresh ? {} : (dp.byGame || {});
  const leftOf = (id) => Math.max(0, cap - (Number(byGame?.[id]) || 0));

  // ── 签到 / 抽签：单日期字段 ──
  const signedToday = String(d?.checkin?.lastDate || '') === today;
  const fortuneToday = String(d?.fortune?.lastDateKey || '') === today;

  // ── 结缘：计数型（当天前 N 次给分） ──
  const pairingFresh = String(d?.pairing?.lastDateKey || '') !== today;
  const pairingUsed = pairingFresh ? 0 : Math.max(0, Number(d?.pairing?.awardedToday) || 0);

  return {
    dateKey: today,
    balance: Number(d?.balance) || 0,
    totalDays: Number(d?.checkin?.totalDays) || 0,

    // 签到
    signedToday,
    // 抽签
    fortuneToday,
    // 结缘
    pairingUsed,
    pairingMax,
    pairingLeft: Math.max(0, pairingMax - pairingUsed),
    pairedToday: pairingFresh ? 0 : Math.max(0, Number(d?.pairing?.drawToday) || 0),

    // 猜拳 / 骰子
    cap,
    byGame,
    remaining: { rps: leftOf('rps'), dice: leftOf('dice') },
  };
}


// ── spend ──
/**
 * points/spend — 积分消费（2026-11-17）
 *
 * 用途：抽奖、玩法扣分等需要付费的场景。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 🔴 关键：事务顺序（源自审查报告的死锁分析）
 *
 *   如果嵌套会死锁：
 *     用户1: 锁 gid_A → 等 openid_X
 *     用户2: 锁 openid_X → 等 gid_A
 *
 *   所以本模块**只做自己的事**：
 *     ① 调用方先 pay()（锁 openid，独立事务）
 *     ③ 库存失败 → 调用 refund()
 *
 *   两把锁永不嵌套。
 * ═══════════════════════════════════════════════════════════════════════════
 */

/**
 * 扣分。
 *
 * @param {object} store 积分存储
 * @param {{openid:string, name?:string, price:number, reason?:string, nowMs?:number}} p
 * @returns {Promise<{ok:boolean, reason?:string, balance:number, paid?:number}>}
 */
export async function pay(store, p) {
  const nowMs = p.nowMs ?? Date.now();
  const price = Math.max(0, Math.floor(Number(p.price) || 0));
  if (price === 0) {
    const cur = store.read(p.openid);
    return { ok: true, balance: Number(cur?.balance) || 0, paid: 0 };
  }

  try {
    const d = await store.update(p.openid, (data) => {
      const bal = Number(data.balance) || 0;
      if (bal < price) {
        throw shopErr(ERR.OUT_OF_STOCK, '积分不够', { need: price, have: bal });
      }
      const at = new Date(nowMs).toISOString();
      data.balance = bal - price;
      data.stats.totalSpent = (Number(data.stats.totalSpent) || 0) + price;
      data.stats.lastActiveAt = at;
      store.pushLedger(data, {
        at, type: 'spend', delta: -price, balance: data.balance,
        reason: String(p.reason ?? '').slice(0, 40),
      });
      return data;
    }, { name: p.name, nowIso: new Date(nowMs).toISOString() });

    return { ok: true, balance: d.balance, paid: price };
  } catch (e) {
    if (e?.code === ERR.OUT_OF_STOCK) {
      const cur = store.read(p.openid);
      return { ok: false, reason: 'NO_MONEY', balance: Number(cur?.balance) || 0 };
    }
    throw e;
  }
}

/**
 * 退款（点单失败时回滚）。
 *
 * @param {object} store
 * @param {{openid:string, name?:string, amount:number, reason?:string, nowMs?:number}} p
 */
export async function refund(store, p) {
  const nowMs = p.nowMs ?? Date.now();
  const amount = Math.max(0, Math.floor(Number(p.amount) || 0));
  if (amount === 0) return { ok: true, balance: store.read(p.openid)?.balance ?? 0 };

  const d = await store.update(p.openid, (data) => {
    const at = new Date(nowMs).toISOString();
    data.balance = (Number(data.balance) || 0) + amount;
    // 退款冲减 spent，不算 earn
    data.stats.totalSpent = Math.max(0, (Number(data.stats.totalSpent) || 0) - amount);
    data.stats.lastActiveAt = at;
    store.pushLedger(data, {
      at, type: 'refund', delta: amount, balance: data.balance,
      reason: String(p.reason ?? '').slice(0, 40),
    });
    return data;
  }, { name: p.name, nowIso: new Date(nowMs).toISOString() });

  return { ok: true, balance: d.balance };
}

/**
 * 「先扣分 → 再执行 → 失败退款」的组合事务。
 *
 * 用法：
 *   const r = await payThenRun(store, {openid, price, reason}, async () => {
 *   });
 *
 * @param {object} store
 * @param {{openid:string, name?:string, price:number, reason?:string, nowMs?:number}} payOpts
 * @param {() => Promise<{ok:boolean, [k:string]:any}>} run
 */
export async function payThenRun(store, payOpts, run) {
  // ① 扣分（锁 openid，独立事务）
  const payRes = await pay(store, payOpts);
  if (!payRes.ok) return { ok: false, reason: 'NO_MONEY', balance: payRes.balance };

  // ② 执行（锁 gid，独立事务）
  let runRes;
  try {
    runRes = await run();
  } catch (e) {
    // 执行抛错 → 退款
    await refund(store, {
      openid: payOpts.openid, name: payOpts.name,
      amount: payRes.paid, reason: `退款:${payOpts.reason || ''}`, nowMs: payOpts.nowMs,
    }).catch(() => {});
    throw e;
  }

  // ③ 失败 → 退款
  if (!runRes?.ok) {
    const back = await refund(store, {
      openid: payOpts.openid, name: payOpts.name,
      amount: payRes.paid, reason: `退款:${payOpts.reason || ''}`, nowMs: payOpts.nowMs,
    }).catch(() => ({ balance: payRes.balance }));
    // ★ 顺序重要：refunded 必须在展开后赋值，否则被 runRes 里的同名字段覆盖
    return { ...runRes, balance: back.balance, refunded: true, ok: false };
  }

  return { ...runRes, balance: payRes.balance, paid: payRes.paid };
}


// ── leaderboard ──
/**
 * play/points/leaderboard.js — 排行榜（纯计算，不渲染卡片）
 *
 * 旧实现里排行榜顺带渲染 QQ 卡片；新插件不该知道卡片长什么样，
 * 所以这里只返回结构化数据，渲染交给调用方。
 *
 * @module dsh-bnnbot/play/points/leaderboard
 */

/**
 * 取群内（或全局）积分榜。
 *
 * @param {object} store 积分店铺
 * @param {{members?:string[], limit?:number}} [opts] members 给了就只统计这些人
 * @returns {Array<{openid:string, name:string, balance:number}>}
 */
/**
 * 排行榜缓存：/排行榜 与 read_leaderboard 会遍历所有账户文件（每人一次 read+JSON.parse）。
 * 10 秒内重复查询直接命中；任何账户写入（store.write / store.update）立即失效。
 */
const TOP_CACHE_TTL_MS = 10_000;
const TOP_CACHE_MAX = 32;
const topCache = new Map();

/** 让某个数据根（或不传 = 全部）的排行榜缓存立即失效。 */
export function invalidateTopCache(dataRoot = '') {
  const root = String(dataRoot || '');
  if (!root) { topCache.clear(); return; }
  for (const key of [...topCache.keys()]) {
    if (key.startsWith(root + '|')) topCache.delete(key);
  }
}

/**
 * 取群内（或全局）积分榜。
 *
 * @param {object} store 积分店铺
 * @param {{members?:string[], limit?:number}} [opts] members 给了就只统计这些人
 * @returns {Array<{openid:string, name:string, balance:number}>}
 */
export function top(store, opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 10, 1), 50);
  const only = Array.isArray(opts.members) && opts.members.length
    ? new Set(opts.members.map((x) => String(x)))
    : null;
  const now = Date.now();
  const cacheKey = String(store.dataRoot || '') + '|' + String(store.readRoot || '') + '|' + limit + '|'
    + (only ? [...only].sort().join(',') : '*');
  const hit = topCache.get(cacheKey);
  if (hit && now - hit.at < TOP_CACHE_TTL_MS) return hit.rows.slice();

  const rows = [];
  for (const openid of store.listOpenids()) {
    if (only && !only.has(openid)) continue;
    const data = store.read(openid);
    if (!data) continue;
    rows.push({
      openid,
      name: typeof data.name === 'string' ? data.name : '',
      balance: Number(data.balance) || 0,
    });
  }
  rows.sort((a, b) => (b.balance - a.balance) || a.openid.localeCompare(b.openid));
  const out = rows.slice(0, limit);
  if (topCache.size >= TOP_CACHE_MAX) {
    const oldest = topCache.keys().next().value;
    if (oldest !== undefined) topCache.delete(oldest);
  }
  topCache.set(cacheKey, { at: now, rows: out });
  return out.slice();
}
