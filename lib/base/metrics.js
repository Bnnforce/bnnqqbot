/**
 * base/metrics — 本地指标计数器（无外部依赖、有界、可持久化）
 *
 * 只统计「排查/验收真的会看」的少量数字，不追求 Prometheus：
 *   inbound / replied / sendFail / rateLimit / dedupHit / errors / agentRuns / tokens
 * 内存累加，去抖落到 {dataRoot}/state/metrics.json；重启后接着累加（跨天自动清零）。
 *
 * 键集合是固定白名单（不接受任意 key，避免无界增长）。
 */
import { readJson, writeJsonAtomic } from './store.js';
import { join } from 'node:path';

export const METRIC_KEYS = ['inbound', 'replied', 'sendFail', 'rateLimit', 'dedupHit', 'errors', 'agentRuns', 'tokens'];

export function createMetrics({ dataRoot, logger } = {}) {
  const file = dataRoot ? join(dataRoot, 'state', 'metrics.json') : '';
  let day = new Date().toISOString().slice(0, 10);
  let counts = {};
  for (const k of METRIC_KEYS) counts[k] = 0;
  try {
    const saved = file ? readJson(file, null) : null;
    if (saved && saved.day === day && saved.counts && typeof saved.counts === 'object') {
      for (const k of METRIC_KEYS) counts[k] = Number(saved.counts[k]) || 0;
    }
  } catch { /* 读失败按 0 开始 */ }
  let dirty = false;
  let timer = null;

  function rollDay() {
    const now = new Date().toISOString().slice(0, 10);
    if (now !== day) {
      day = now;
      for (const k of METRIC_KEYS) counts[k] = 0;
      dirty = true;
    }
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!file || !dirty) return;
    try { writeJsonAtomic(file, { day, updatedAt: new Date().toISOString(), counts }); dirty = false; }
    catch (e) { logger?.warn?.('metrics flush failed: ' + (e instanceof Error ? e.message : String(e))); }
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, 2000);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  function inc(key, n = 1) {
    if (!counts || !Object.prototype.hasOwnProperty.call(counts, key)) return 0;
    rollDay();
    counts[key] += Number(n) || 0;
    dirty = true;
    schedule();
    return counts[key];
  }
  return {
    inc,
    get: (key) => (Object.prototype.hasOwnProperty.call(counts, key) ? counts[key] : 0),
    snapshot: () => { rollDay(); return { day, ...counts }; },
    flush,
    file: () => file,
  };
}

export default { createMetrics, METRIC_KEYS };
