/**
 * base/health — 健康度摘要（一条命令看懂当前状态）
 *
 * 用途：
 *   · /自检、面板「总览」、headless 运维
 *   · 运维排查：队列积压？最近错误？去重命中？日志多大？内存多少？
 *
 * 只读、无副作用、不抛错（拿不到的项填 null，不编造）。
 */
import { statSync } from 'node:fs';

function safeSize(file) {
  try { return statSync(file).size; } catch { return 0; }
}
function mb(bytes) { return Math.round((Number(bytes) || 0) / 1024 / 1024 * 10) / 10; }

/**
 * @param {{
 *   dataRoot?:string,
 *   outbox?:object|null,
 *   dedup?:object|null,
 *   metrics?:object|null,
 *   diagFile?:string,
 *   startedAt?:number,
 * }} p
 */
export function buildHealth(p = {}) {
  const now = Date.now();
  const mem = (() => { try { return process.memoryUsage(); } catch { return null; } })();
  const m = p.metrics && typeof p.metrics.snapshot === 'function' ? p.metrics.snapshot() : null;
  const out = {
    ok: true,
    at: new Date(now).toISOString(),
    uptimeSec: p.startedAt ? Math.round((now - p.startedAt) / 1000) : 0,
    node: process.version,
    memoryMB: mem ? { rss: mb(mem.rss), heapUsed: mb(mem.heapUsed) } : null,
    outbox: p.outbox ? { depth: p.outbox.depth?.() ?? 0, oldestMs: p.outbox.oldestAgeMs?.() ?? 0, max: p.outbox.MAX_ITEMS ?? 0 } : null,
    dedup: p.dedup ? { size: p.dedup.size?.() ?? 0, ttlMs: p.dedup.ttlMs ?? 0 } : null,
    metrics: m,
    diagBytes: p.diagFile ? safeSize(p.diagFile) : 0,
    dataRootBytes: null,
  };
  // 简单判断：有积压 / 老任务 / 错误率异常 → degraded
  const reasons = [];
  if (out.outbox && out.outbox.oldestMs > 60_000) reasons.push('outbox-oldest>60s');
  if (out.outbox && out.outbox.depth >= (out.outbox.max || 200) * 0.8) reasons.push('outbox-near-full');
  if (m && m.inbound > 0 && m.errors / Math.max(1, m.inbound) > 0.2) reasons.push('error-rate>20%');
  out.status = reasons.length ? 'degraded' : 'ok';
  out.reasons = reasons;
  return out;
}

/** 一行文字摘要（面板/诊断/自检用） */
export function healthLine(h) {
  if (!h) return 'health: 无数据';
  const q = h.outbox ? `outbox=${h.outbox.depth}/${h.outbox.max} oldest=${Math.round((h.outbox.oldestMs || 0) / 1000)}s` : 'outbox=off';
  const m = h.metrics ? `in=${h.metrics.inbound} rep=${h.metrics.replied} fail=${h.metrics.sendFail} dedup=${h.metrics.dedupHit}` : '';
  return `[${h.status}] ${q} ${m} mem=${h.memoryMB ? h.memoryMB.rss : '?'}MB diag=${h.diagBytes}B${h.reasons && h.reasons.length ? ' reasons=' + h.reasons.join(',') : ''}`;
}

export default { buildHealth, healthLine };
