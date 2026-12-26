/**
 * base/cost — 模型调用成本/用量台账（按天/模型/来源/群汇总）
 *
 * 数据：{dataRoot}/state/cost-ledger.json（按日聚合，保留 31 天）。
 * 每次 callText 成功后由 base/llm.js 记一笔；失败也记（errors 计数）。
 * 口径：token 来自宿主 BlockAssembler.usage（inputTokens/outputTokens 若提供）；
 *       适配器可能不给 usage，此时只记 calls/errors/ms，不猜 token。
 *
 * @module dsh-bnnqqbot/base/cost
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';

const KEEP_DAYS = 31;
let cache = null;
let cacheAt = 0;

function fileOf(dataRoot) {
  return join(String(dataRoot || ''), 'state', 'cost-ledger.json');
}

function todayKey(now = Date.now()) {
  return new Date(Number(now) + 8 * 3600_000).toISOString().slice(0, 10);
}

function load(dataRoot) {
  const now = Date.now();
  if (cache && now - cacheAt < 1500) return cache;
  let obj = { version: 1, days: {} };
  try {
    const f = fileOf(dataRoot);
    if (existsSync(f)) {
      const raw = JSON.parse(readFileSync(f, 'utf8'));
      if (raw && typeof raw === 'object' && raw.days && typeof raw.days === 'object') obj = { version: 1, days: raw.days };
    }
  } catch { /* 坏文件按空 */ }
  cache = obj;
  cacheAt = now;
  return obj;
}

function save(dataRoot, obj) {
  try {
    const f = fileOf(dataRoot);
    mkdirSync(dirname(f), { recursive: true });
    const tmp = f + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    renameSync(tmp, f);
  } catch { /* 写失败不影响调用 */ }
  cache = obj;
  cacheAt = Date.now();
}

/** 把日期之外的老数据裁掉。 */
function prune(obj, now = Date.now()) {
  const cutoff = todayKey(now - KEEP_DAYS * 86400_000);
  for (const day of Object.keys(obj.days)) if (day < cutoff) delete obj.days[day];
}

/**
 * 记一笔模型调用。
 *
 * @param {string} dataRoot
 * @param {{provider?:string, model?:string, source?:string, scope?:string, targetId?:string, ok?:boolean, ms?:number, inputTokens?:number, outputTokens?:number, kind?:string, at?:number}} rec
 */
export function recordCall(dataRoot, rec = {}) {
  if (!dataRoot) return { ok: false };
  const obj = load(dataRoot);
  const now = Number(rec.at) || Date.now();
  const day = todayKey(now);
  const box = obj.days[day] || { total: { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 }, byModel: {}, bySource: {}, byGroup: {} };
  const modelKey = (String(rec.provider || '') || 'default') + '/' + (String(rec.model || '') || 'default');
  const srcKey = String(rec.source || 'qqbot-bnn').slice(0, 60);
  const grpKey = String(rec.targetId || rec.scope || '').slice(0, 40) || 'direct';
  const add = (slot) => {
    slot.calls = (Number(slot.calls) || 0) + 1;
    if (rec.ok !== true) slot.errors = (Number(slot.errors) || 0) + 1;
    slot.ms = (Number(slot.ms) || 0) + Math.max(0, Number(rec.ms) || 0);
    const inT = Number(rec.inputTokens);
    const outT = Number(rec.outputTokens);
    if (Number.isFinite(inT) && inT >= 0) slot.inTokens = (Number(slot.inTokens) || 0) + inT;
    if (Number.isFinite(outT) && outT >= 0) slot.outTokens = (Number(slot.outTokens) || 0) + outT;
  };
  add(box.total);
  box.byModel[modelKey] = box.byModel[modelKey] || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 };
  add(box.byModel[modelKey]);
  box.bySource[srcKey] = box.bySource[srcKey] || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 };
  add(box.bySource[srcKey]);
  box.byGroup[grpKey] = box.byGroup[grpKey] || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 };
  add(box.byGroup[grpKey]);
  obj.days[day] = box;
  prune(obj, now);
  save(dataRoot, obj);
  return { ok: true, day };
}

/**
 * 读用量汇总（最近 N 天）。只读，不猜。
 *
 * @param {string} dataRoot
 * @param {{days?:number}} [opts]
 */
export function costSummary(dataRoot, { days = 7 } = {}) {
  const obj = load(dataRoot);
  const n = Math.min(Math.max(Number(days) || 7, 1), KEEP_DAYS);
  const today = todayKey();
  const keys = Object.keys(obj.days).sort().slice(-n);
  const totals = { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 };
  const byModel = {};
  const bySource = {};
  const byDay = [];
  const mergeSlot = (dst, src) => {
    dst.calls += Number(src.calls) || 0;
    dst.errors += Number(src.errors) || 0;
    dst.ms += Number(src.ms) || 0;
    dst.inTokens += Number(src.inTokens) || 0;
    dst.outTokens += Number(src.outTokens) || 0;
  };
  for (const k of keys) {
    const box = obj.days[k];
    if (!box) continue;
    mergeSlot(totals, box.total || {});
    for (const [m, s] of Object.entries(box.byModel || {})) { byModel[m] = byModel[m] || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 }; mergeSlot(byModel[m], s); }
    for (const [m, s] of Object.entries(box.bySource || {})) { bySource[m] = bySource[m] || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 }; mergeSlot(bySource[m], s); }
    byDay.push({ day: k, ...box.total, isToday: k === today });
  }
  return { days: keys.length, totals, byModel, bySource, byDay, file: fileOf(dataRoot) };
}

/** 清空台账（面板「重置统计」用）。 */
export function resetCosts(dataRoot) {
  save(dataRoot, { version: 1, days: {} });
  return { ok: true };
}

/** 强制从磁盘刷新（测试用）。 */
export function resetCostCache() { cache = null; cacheAt = 0; }

export default { recordCall, costSummary, resetCosts, resetCostCache };
