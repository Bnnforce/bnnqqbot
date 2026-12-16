/**
 * roam/speak-budget — 全局主动发言预算
 *
 * 为什么需要：会主动说话的功能不止一个（逛 B 站、生活心跳、生日祝福…）。
 * 每个功能只看自己的限流，没有全局视角 ⇒ 加起来就刷屏。
 * 所有「主动开口」的功能说话前先向本模块申请预算：
 *   · 全局最小间隔（默认 2 小时）
 *   · 全局日上限（默认 8 次/群）
 * 先到先得：acquire 通过 → 真正发送 → commit 记账；发送失败不 commit。
 *
 * 2026-12-16 修复（根因）：
 *   · 旧版 budgetFile()/saveBudget() 引用了未定义的 deps（ReferenceError 被 catch 吞掉，
 *     预算永远不落盘，重启即清零）；
 *   · trySpeak 调 acquire(gid, feature, cfg)/commit(gid, feature) 少传 deps，
 *     参数整体错位（把 gid 当 deps）—— 从未真正生效。
 *   现在所有函数统一 (deps, gid, feature, cfg)，并在首次访问时从磁盘恢复。
 *
 * @module dsh-bnnqqbot/roam/speak-budget
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { stateDir, nowMs } from './config.mjs';
import { diag } from './store.mjs';

/** 全局单例 key（跨模块共享）。 */
const BUDGET_KEY = Symbol.for('qqbot.speak-budget.v1');

/** 预算默认值。 */
export const BUDGET_DEFAULTS = Object.freeze({
  /** 全局最小间隔：两次主动发言之间至少隔多久（默认 2 小时）。 */
  globalMinGapMs: 2 * 3600 * 1000,
  /** 全局日上限：一个群一天最多被主动打扰几次（默认 8 次）。 */
  globalDailyCap: 8,
});

/** 每个功能在日志里的标签（便于排查「是谁说的话」）。 */
export const FEATURES = Object.freeze({
  ROAM: 'roam',
  LOTTERY: 'lottery',
  HEARTBEAT: 'heartbeat',
  BIRTHDAY: 'birthday',
});

/** 取（或创建）全局单例。 */
function budget() {
  let b = globalThis[BUDGET_KEY];
  if (!b) {
    b = new Map();
    globalThis[BUDGET_KEY] = b;
  }
  return b;
}

/** 已从磁盘恢复过的 deps 集合（同进程只需恢复一次）。 */
let loadedFor = new WeakSet();
/** 无法用对象做 key 时的退化标记。 */
let loadedOnce = false;

/** 状态文件（持久化，重启后不重置）。 */
function budgetFile(deps) {
  const dir = stateDir(deps);
  return dir ? join(dir, 'speak-budget.json') : '';
}

/** 从磁盘读回（进程重启后恢复当日计数）。 */
export function loadBudget(deps) {
  try {
    const f = budgetFile(deps);
    if (!f || !existsSync(f)) return;
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    if (!raw || typeof raw !== 'object') return;
    const b = budget();
    for (const [gid, rec] of Object.entries(raw)) {
      if (rec && typeof rec === 'object') {
        b.set(gid, {
          date: typeof rec.date === 'string' ? rec.date : '',
          today: Number.isFinite(rec.today) ? rec.today : 0,
          lastAt: Number.isFinite(rec.lastAt) ? rec.lastAt : 0,
          lastFeature: typeof rec.lastFeature === 'string' ? rec.lastFeature : '',
        });
      }
    }
  } catch { /* 坏文件当空，绝不抛 */ }
}

/** 确保本 deps 的磁盘状态已恢复一次。 */
function ensureLoaded(deps) {
  if (deps && typeof deps === 'object') {
    if (loadedFor.has(deps)) return;
    loadedFor.add(deps);
  } else {
    if (loadedOnce) return;
    loadedOnce = true;
  }
  loadBudget(deps);
}

/** 写回磁盘（原子 + 失败静默）。 */
function saveBudget(deps) {
  try {
    const f = budgetFile(deps);
    if (!f) return;
    mkdirSync(dirname(f), { recursive: true });
    const obj = {};
    for (const [gid, rec] of budget()) obj[gid] = rec;
    const tmp = f + '.' + process.pid + '.' + Math.random().toString(16).slice(2, 8) + '.tmp';
    writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    renameSync(tmp, f);
  } catch { /* 写不进去不影响内存态 */ }
}

/** 今天（按 her 时区）。 */
function todayOf(ms) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '1970-01-01';
  }
}

/**
 * 申请一次主动发言预算（不记账）。
 *
 * @param {object} deps 基础层 deps
 * @param {string} gid 群号
 * @param {string} feature 功能标签（FEATURES.*）
 * @param {object} [cfg] 可覆盖 { globalMinGapMs, globalDailyCap }
 * @returns {{allowed:boolean, reason:string, remainToday?:number, nextAt?:number}}
 */
export function acquire(deps, gid, feature, cfg) {
  const key = String(gid ?? '').trim();
  if (!key) return { allowed: false, reason: 'no-gid' };
  ensureLoaded(deps);

  const gapMs = Number.isFinite(cfg?.globalMinGapMs) ? cfg.globalMinGapMs : BUDGET_DEFAULTS.globalMinGapMs;
  const dailyCap = Number.isFinite(cfg?.globalDailyCap) ? cfg.globalDailyCap : BUDGET_DEFAULTS.globalDailyCap;

  const now = nowMs();
  const today = todayOf(now);
  const b = budget();
  const rec = b.get(key) || { date: '', today: 0, lastAt: 0, lastFeature: '' };

  if (rec.date !== today) {
    rec.date = today;
    rec.today = 0;
  }

  if (rec.lastAt > 0 && now - rec.lastAt < gapMs) {
    return {
      allowed: false,
      reason: 'gap',
      remainToday: Math.max(0, dailyCap - rec.today),
      nextAt: rec.lastAt + gapMs,
    };
  }

  if (rec.today >= dailyCap) {
    return { allowed: false, reason: 'daily-cap', remainToday: 0 };
  }

  return { allowed: true, reason: 'ok', remainToday: Math.max(0, dailyCap - rec.today - 1) };
}

/**
 * 记一次已经发生的主动发言（acquire 成功后调用）。
 *
 * @param {object} deps
 * @param {string} gid
 * @param {string} feature
 * @returns {boolean}
 */
export function commit(deps, gid, feature) {
  const key = String(gid ?? '').trim();
  if (!key) return false;
  ensureLoaded(deps);

  const now = nowMs();
  const today = todayOf(now);
  const b = budget();
  const rec = b.get(key) || { date: '', today: 0, lastAt: 0, lastFeature: '' };

  if (rec.date !== today) { rec.date = today; rec.today = 0; }
  rec.today += 1;
  rec.lastAt = now;
  rec.lastFeature = String(feature ?? '');

  b.set(key, rec);
  saveBudget(deps);

  diag(deps, '[发言预算] ' + key.slice(0, 12) + ' ' + String(feature) + ' 今日第 ' + rec.today + ' 次');
  return true;
}

/**
 * 一步到位：申请 + 记录（常用路径）。
 *
 * @param {object} deps
 * @param {string} gid
 * @param {string} feature
 * @param {object} [cfg]
 * @returns {boolean} true = 可以说；false = 该让路
 */
export function trySpeak(deps, gid, feature, cfg) {
  const r = acquire(deps, gid, feature, cfg);
  if (!r.allowed) {
    if (r.reason !== 'gap') {
      diag(deps, '[发言预算] ' + String(gid).slice(0, 12) + ' ' + String(feature) + ' 被拒 reason=' + r.reason);
    }
    return false;
  }
  commit(deps, gid, feature);
  return true;
}

/** 查某群当前预算状态（诊断用）。 */
export function status(deps, gid, cfg) {
  const key = String(gid ?? '').trim();
  ensureLoaded(deps);
  const gapMs = Number.isFinite(cfg?.globalMinGapMs) ? cfg.globalMinGapMs : BUDGET_DEFAULTS.globalMinGapMs;
  const dailyCap = Number.isFinite(cfg?.globalDailyCap) ? cfg.globalDailyCap : BUDGET_DEFAULTS.globalDailyCap;

  const now = nowMs();
  const today = todayOf(now);
  const rec = budget().get(key);

  if (!rec || rec.date !== today) {
    return { today: 0, cap: dailyCap, gapMs, nextAt: 0, lastFeature: '' };
  }
  return {
    today: rec.today,
    cap: dailyCap,
    gapMs,
    nextAt: rec.lastAt + gapMs,
    lastFeature: rec.lastFeature,
  };
}

/** 测试用：清空内存态与恢复标记。 */
export function resetForTest() {
  globalThis[BUDGET_KEY] = new Map();
  loadedOnce = false;
  loadedFor = new WeakSet();
}

export default {
  BUDGET_DEFAULTS,
  FEATURES,
  loadBudget,
  acquire,
  commit,
  trySpeak,
  status,
  resetForTest,
};
