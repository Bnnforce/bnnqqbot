/**
 * base/ledger — 积分账本（基础层的唯一入口）
 *
 * **一体化原则（2026-12-12 重构）**：
 * 仓库里曾经有两套积分实现：
 *   · `base/ledger.js`（通用 pay/refund/award + `daily[桶]` 计数）
 *   · `base/points.js`（签到/抽签/猜拳/骰子/抽卡，用 `dailyPlay.byGame` 计数）
 * 它们读写**同一个文件**（`content/points/<openid>.json`）但字段不同，
 * 结果就是"签到看到的余额"和"抽签看到的余额"对不上。
 *
 * 现在统一到 points.js 的存储与字段：
 *   · 余额       `balance`
 *   · 流水       `ledger[]`（points.pushLedger 维护）
 *   · 每日计数   `dailyPlay.byGame[桶]`（与 points 的玩法计数同一个字段）
 *
 * 对外 API 不变（模块继续用 `ctx.base.ledger`），但底层只有一套实现。
 * 旧字段 `daily[桶]` 仍会被读（迁移期兼容），写只写 `dailyPlay`。
 *
 * @module dsh-bnnqqbot/base/ledger
 */
import { join } from 'node:path';
import { createPointsStore } from './points.js';
import { readJson } from './io/read.js';

/** 空账户（与 points.js 的形状对齐） */
function emptyAccount(openid) {
  return {
    version: 1,
    openid: String(openid ?? ''),
    name: '',
    balance: 0,
    ledger: [],
    dailyPlay: { date: '', used: 0, byGame: {} },
  };
}

/** 本地日期键（Asia/Shanghai） */
function dayKey(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 造账本。
 *
 * @param {{dataRoot:string, logger?:object}} p
 */
export function createLedger({ dataRoot, logger } = {}) {
  const pointsDir = join(dataRoot || '', 'content', 'points');
  const fileOf = (openid) => join(pointsDir, String(openid) + '.json');

  // 用 points.js 的 store：锁、原子写、ledger 裁剪都由它统一处理
  const store = () => createPointsStore({ dataRoot: pointsDir, logger });

  /** 读账户（补默认字段，保留原始字段） */
  function read(openid) {
    const id = String(openid || '');
    if (!id) return emptyAccount('');
    const j = readJson(fileOf(id), null);
    if (!j || typeof j !== 'object') return emptyAccount(id);
    const base = emptyAccount(id);
    const dp = j.dailyPlay && typeof j.dailyPlay === 'object' ? j.dailyPlay : {};
    return {
      ...base,
      ...j,
      dailyPlay: {
        date: String(dp.date || ''),
        used: Number(dp.used) || 0,
        byGame: dp.byGame && typeof dp.byGame === 'object' ? dp.byGame : {},
      },
    };
  }

  /** 取某桶今天的已用次数（新字段优先，旧 `daily` 兜底） */
  function usedOf(data, bucket, today) {
    const dp = data.dailyPlay || {};
    if (String(dp.date || '') === today) {
      const n = Number((dp.byGame || {})[bucket]) || 0;
      if (n > 0) return n;
    }
    const legacy = (data.daily || {})[bucket];
    if (legacy && String(legacy.date || '') === today) return Number(legacy.used) || 0;
    return 0;
  }

  /**
   * 统一变更（扣/退/加都在这里）。
   *
   * @param {string} openid
   * @param {number} delta 正数加、负数扣
   * @param {{type:string, reason:string, bucket?:string, cap?:number, gateInsufficient?:boolean, nowMs?:number}} opts
   */
  async function applyDelta(openid, delta, opts = {}) {
    const id = String(openid || '');
    if (!id) return { ok: false, reason: 'BAD_INPUT' };
    const now = Number(opts.nowMs) || Date.now();
    const today = dayKey(now);
    const s = store();
    let result = { ok: false, reason: 'WRITE_FAILED' };

    await s.update(id, (raw) => {
      const data = raw && typeof raw === 'object' ? { ...raw } : emptyAccount(id);
      const balance = Number(data.balance) || 0;

      if (delta < 0) {
        const need = -delta;
        if (balance < need) {
          result = { ok: false, reason: 'INSUFFICIENT', balance };
          return undefined;   // 不改
        }
        data.balance = balance - need;
        result = { ok: true, balance: data.balance, delta };
      }
      else if (delta > 0) {
        const cap = Math.max(0, Math.floor(Number(opts.cap) || 0));
        const bucket = String(opts.bucket || 'default');
        let grant = delta;
        if (cap > 0) {
          const used = usedOf(data, bucket, today);
          if (used >= cap) {
            result = { ok: false, reason: 'DAILY_CAP', balance, used, cap };
            return undefined;
          }
          grant = Math.min(delta, cap - used);
          data.dailyPlay = data.dailyPlay && typeof data.dailyPlay === 'object' ? { ...data.dailyPlay } : { date: today, used: 0, byGame: {} };
          if (String(data.dailyPlay.date || '') !== today) {
            data.dailyPlay.date = today;
            data.dailyPlay.used = 0;
            data.dailyPlay.byGame = {};
          }
          data.dailyPlay.byGame = { ...(data.dailyPlay.byGame || {}) };
          data.dailyPlay.byGame[bucket] = used + grant;
          data.dailyPlay.used = (Number(data.dailyPlay.used) || 0) + grant;
          result = { ok: true, balance: 0, delta: grant, used: used + grant, cap };
        }
        else {
          result = { ok: true, balance: 0, delta: grant };
        }
        data.balance = balance + grant;
        if (result.ok) result.balance = data.balance;
      }
      else {
        result = { ok: false, reason: 'BAD_INPUT' };
        return undefined;
      }

      // 流水统一走 points 的 pushLedger（同一格式、同一裁剪长度）
      s.pushLedger(data, {
        at: new Date(now).toISOString(),
        type: String(opts.type || 'award'),
        reason: String(opts.reason || ''),
        // 流水记实际入账/扣除额（dailyCap 封顶后可能小于请求值）
        delta: Number(result.delta) || 0,
      });
      return data;
    }, { openid: id, nowIso: new Date(now).toISOString() });

    if (!result.ok) {
      logger?.debug?.('[账本] ' + id.slice(0, 8) + ' ' + (result.reason || '') + ' delta=' + delta);
    }
    return result;
  }

  return {
    read,
    balance: (openid) => Number(read(openid).balance || 0),

    /** 扣分（不足返回 INSUFFICIENT，不会扣成负数）。 */
    pay(openid, amount, reason, nowMs) {
      const n = Math.max(0, Math.floor(Number(amount) || 0));
      if (!openid || n <= 0) return Promise.resolve({ ok: false, reason: 'BAD_INPUT' });
      return applyDelta(openid, -n, { type: 'pay', reason, nowMs });
    },

    /** 退款 / 加回（不受每日上限）。 */
    refund(openid, amount, reason, nowMs) {
      const n = Math.max(0, Math.floor(Number(amount) || 0));
      if (!openid || n <= 0) return Promise.resolve({ ok: false, reason: 'BAD_INPUT' });
      return applyDelta(openid, n, { type: 'refund', reason, nowMs });
    },

    /**
     * 加分（可带每日上限）。
     *
     * @param {{openid:string, amount:number, reason:string, dailyCap?:number, bucket?:string, nowMs?:number}} p
     */
    award({ openid, amount, reason, dailyCap = 0, bucket = 'default', nowMs } = {}) {
      const n = Math.max(0, Math.floor(Number(amount) || 0));
      if (!openid || n <= 0) return Promise.resolve({ ok: false, reason: 'BAD_INPUT' });
      return applyDelta(openid, n, { type: 'award', reason, bucket, cap: dailyCap, nowMs });
    },

    /** 今日某桶已用多少（新字段优先）。 */
    usedToday(openid, bucket = 'default', nowMs) {
      const today = dayKey(nowMs || Date.now());
      return usedOf(read(openid), String(bucket), today);
    },

    /** 今日某桶还剩多少（cap 为 0 表示不限，返回 -1）。 */
    remainToday(openid, bucket, cap, nowMs) {
      const c = Math.max(0, Math.floor(Number(cap) || 0));
      if (c === 0) return -1;
      return Math.max(0, c - this.usedToday(openid, bucket, nowMs));
    },
  };
}
