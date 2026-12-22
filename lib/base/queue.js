/**
 * base/queue —— 持久化任务队列（慢/突发任务：AI 调用、广播、媒体处理、第三方 API）
 *
 * 为什么需要：bot 可靠性指南（rate limits/queues/idempotency）与 TG 容错实践都指向同一套：
 *   · 慢操作放队列，不阻塞事件循环；
 *   · 队列持久化，进程重启不丢；
 *   · 消费者幂等；
 *   · 死信（max attempts）不阻塞其它任务。
 *
 * 这里实现一个极简 JSONL 持久队列：enqueue / drain(handler) / stats。
 * 与 outbox 的区别：outbox 专管「消息投递」，queue 管「任意任务」。
 */
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const NL = String.fromCharCode(10);
export function createQueue({ file, logger, concurrency = 2, maxAttempts = 3 } = {}) {
  /** @type {Array<{id:string, kind:string, at:number, attempts:number, payload:object}>} */
  let items = [];
  const dead = [];
  let seq = 0;
  let paused = false;
  let processing = false;
  function load() {
    items = [];
    if (!file || !existsSync(file)) return;
    try {
      const lines = readFileSync(file, 'utf8').split(NL).filter(Boolean);
      for (const line of lines) {
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (!o || !o.id) continue;
        if (o.dead) { dead.push(o); continue; }
        if (o.pending) items.push(o);
      }
    } catch (e) { logger?.warn?.('queue load failed: ' + (e instanceof Error ? e.message : String(e))); }
  }
  function persist() {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const body = items.map((o) => JSON.stringify({ ...o, pending: true })).concat(dead.slice(-200).map((o) => JSON.stringify({ ...o, dead: true }))).join(NL) + NL;
      writeFileSync(file, body, 'utf8');
    } catch (e) { logger?.warn?.('queue persist failed: ' + (e instanceof Error ? e.message : String(e))); }
  }
  function enqueue(kind, payload = {}) {
    const id = 'q-' + Date.now().toString(36) + '-' + (++seq).toString(36);
    const item = { id, kind: String(kind || 'task'), at: Date.now(), attempts: 0, payload: payload && typeof payload === 'object' ? payload : {} };
    items.push(item);
    persist();
    return id;
  }
  function drain(handler) {
    if (paused || processing || !handler) return Promise.resolve(0);
    processing = true;
    let done = 0;
    return (async () => {
      try {
        while (!paused && items.length > 0) {
          const it = items.shift();
          try {
            await handler(it);
            done += 1;
          } catch (e) {
            it.attempts = (it.attempts || 0) + 1;
            it.lastError = (e instanceof Error ? e.message : String(e)).slice(0, 200);
            if (it.attempts >= maxAttempts) {
              dead.push({ ...it, dead: true, at: Date.now() });
              logger?.warn?.('queue dead-letter ' + it.id + ' (' + it.kind + '): ' + it.lastError);
            } else {
              items.push(it);
            }
          }
        }
      } finally { processing = false; persist(); }
      return done;
    })();
  }
  function pause() { paused = true; }
  function resume() { paused = false; }
  function stats() {
    return { pending: items.length, dead: dead.length, concurrency, maxAttempts };
  }
  load();
  return { enqueue, drain, pause, resume, stats, flush: persist, file: () => file };
}

export default { createQueue };
