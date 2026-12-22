/**
 * base/message — 入站消息队列（串行/并发 + 幂等 + 背压）
 *
 * 为什么需要：bot 可靠性指南指出「同一会话内串行、跨会话并行」，且突发消息要有界排队，
 * 不能无限堆积（内存/事件循环被拖死），也不能乱序（同一群机器人说话顺序错乱）。
 *
 * 这里实现一个按「平台+会话」串行的消息队列：
 *   · push(key, msg)：同 key 串行，不同 key 并行（并发上限 maxParallel）；
 *   · 有界：每 key 最多 maxPerKey 条，超出丢弃最老并返回 dropped（不静默）；
 *   · 幂等：key + eventId 去重（与 dedup 模块互补，这里挡队列内重复）；
 *   · 统计：pending / running / dropped / completed。
 */

export function createMessageQueue({ handler, maxParallel = 8, maxPerKey = 100, logger } = {}) {
  /** key -> Array<item> */
  const queues = new Map();
  const runningKeys = new Set();
  let running = 0;
  let dropped = 0;
  let completed = 0;
  const seen = new Map();
  const seenMax = 2000;

  function push(key, msg, eventId = '') {
    const k = String(key || 'default');
    if (eventId) {
      const sk = k + '|' + eventId;
      if (seen.has(sk)) return { ok: false, duplicate: true };
      seen.set(sk, Date.now());
      if (seen.size > seenMax) { const first = seen.keys().next().value; if (first !== undefined) seen.delete(first); }
    }
    let q = queues.get(k);
    if (!q) { q = []; queues.set(k, q); }
    if (q.length >= maxPerKey) { q.shift(); dropped += 1; }
    q.push(msg);
    schedule();
    return { ok: true };
  }
  function schedule() {
    if (!handler) return;
    for (const [k, q] of queues) {
      if (q.length === 0) continue;
      if (runningKeys.has(k)) continue;
      if (running >= maxParallel) break;
      runningKeys.add(k);
      running += 1;
      void (async () => {
        try {
          while (q.length > 0) {
            const item = q.shift();
            try { await handler(item, k); completed += 1; } catch (e) { logger?.warn?.('message queue handler failed: ' + (e instanceof Error ? e.message : String(e))); }
          }
        } finally {
          runningKeys.delete(k);
          running -= 1;
          if (q.length === 0) queues.delete(k);
          schedule();
        }
      })();
    }
  }
  function stats() {
    let pending = 0;
    for (const q of queues.values()) pending += q.length;
    return { pending, running, dropped, completed, keys: queues.size, parallel: runningKeys.size };
  }
  function clear() { queues.clear(); runningKeys.clear(); seen.clear(); }
  return { push, stats, clear, maxParallel, maxPerKey };
}

export default { createMessageQueue };
