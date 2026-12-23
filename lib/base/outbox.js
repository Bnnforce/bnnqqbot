/**
 * base/outbox — 持久化出站队列（重启续发、有界、失败重试）
 *
 * 存储：{dataRoot}/state/outbox.jsonl 追加式 JSONL（每条一行 {id, at, platform, scope, targetId,
 *   payload, attempts, lastError, nextAt}）。入队 = 追加一行；成功 = 追加 {id, done:true} 墓碑；
 * 失败 = 递增 attempts 并退避；重启 = 重放文件（有墓碑的丢弃，未完成的继续）。
 * 上限 200 条（超限丢最老并记日志），单条最大字节由调用方控制。永不抛错。
 */
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX_ITEMS = 200;
const BACKOFF = [500, 2000, 5000, 15000, 30000];
const MAX_ATTEMPTS = 5;
const NL = String.fromCharCode(10);

export function createOutbox({ file, logger, sender, onDead, maxItems = MAX_ITEMS, maxAttempts = MAX_ATTEMPTS } = {}) {
  const limitItems = Math.min(2000, Math.max(20, Number(maxItems) || MAX_ITEMS));
  const limitAttempts = Math.min(10, Math.max(1, Number(maxAttempts) || MAX_ATTEMPTS));
  let sendFn = sender || null;
  const items = new Map();
  const done = new Set();
  let seq = 0;
  let timer = null;
  let running = false;
  let stopped = false;

  function load() {
    if (!file || !existsSync(file)) return;
    try {
      const lines = readFileSync(file, 'utf8').split(NL).filter(Boolean);
      for (const line of lines) {
        let o; try { o = JSON.parse(line); } catch { continue; }
        if (!o || !o.id) continue;
        if (o.done) { done.add(String(o.id)); items.delete(String(o.id)); continue; }
        if (o.pending) items.set(String(o.id), o);
      }
      if (done.size > 500) { const keep = [...done].slice(-500); done.clear(); for (const k of keep) done.add(k); }
      for (const id of done) items.delete(id);
    } catch (e) { logger?.warn?.('outbox load failed: ' + (e instanceof Error ? e.message : String(e))); }
  }
  function append(obj) {
    if (!file) return false;
    try {
      mkdirSync(dirname(file), { recursive: true });
      appendFileSync(file, JSON.stringify(obj) + NL, 'utf8');
      return true;
    } catch (e) { logger?.warn?.('outbox append failed: ' + (e instanceof Error ? e.message : String(e))); return false; }
  }
  function diagDrop(id, reason) {
    try { logger?.warn?.('outbox drop ' + id + ' (' + reason + ')'); onDead?.(id, reason); } catch { /* ignore */ }
  }
  /** 入队。返回 id（空串=写盘失败，调用方应退回直接发送） */
  function enqueue(job) {
    const id = 'ob-' + Date.now().toString(36) + '-' + (++seq).toString(36);
    const now = Date.now();
    const item = {
      id, pending: true, at: now, nextAt: now, attempts: 0, lastError: '',
      platform: String(job?.platform || 'qq'), scope: String(job?.scope || ''), targetId: String(job?.targetId || ''),
      payload: job?.payload && typeof job.payload === 'object' ? job.payload : {},
    };
    if (items.size >= limitItems) {
      const oldest = items.keys().next().value;
      if (oldest !== undefined) { items.delete(oldest); diagDrop(oldest, 'overflow'); }
    }
    items.set(id, item);
    if (!append(item)) { items.delete(id); return ''; }
    schedule(0);
    return id;
  }
  async function tick() {
    if (running || stopped || !sendFn) return;
    running = true;
    try {
      const now = Date.now();
      for (const [id, it] of [...items]) {
        if (stopped) break;
        if (it.nextAt > now) continue;
        try {
          await sendFn(it);
          items.delete(id); done.add(id);
          append({ id, done: true, at: Date.now() });
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          it.attempts = (it.attempts || 0) + 1;
          it.lastError = msg.slice(0, 200);
          if (it.attempts >= limitAttempts) {
            items.delete(id);
            append({ id, done: true, dead: true, at: Date.now(), error: it.lastError });
            diagDrop(id, 'max-attempts: ' + it.lastError);
            continue;
          }
          it.nextAt = Date.now() + (BACKOFF[it.attempts - 1] ?? BACKOFF[BACKOFF.length - 1]);
          append({ ...it, pending: true, updatedAt: Date.now() });
        }
      }
    } finally { running = false; }
    schedule(nextWait());
  }
  function nextWait() {
    const now = Date.now();
    let min = Infinity;
    for (const it of items.values()) if (it.nextAt < min) min = it.nextAt;
    if (!Number.isFinite(min)) return 2000;
    return Math.max(50, Math.min(2000, min - now));
  }
  function schedule(ms) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void tick(); }, Math.max(0, ms));
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  function flush() { if (timer) { clearTimeout(timer); timer = null; } }
  function stop() { stopped = true; flush(); }
  function start() { stopped = false; schedule(0); }
  function pending() { return [...items.values()].map((it) => ({ ...it, payload: it.payload })); }
  function depth() { return items.size; }
  function oldestAgeMs() {
    if (items.size === 0) return 0;
    let min = Infinity;
    for (const it of items.values()) if (it.at < min) min = it.at;
    return Number.isFinite(min) ? Date.now() - min : 0;
  }

  load();
  return { enqueue, pending, depth, oldestAgeMs, start, stop, flush, tick, setSender: (fn) => { sendFn = typeof fn === 'function' ? fn : null; }, file: () => file, MAX_ITEMS: limitItems, MAX_ATTEMPTS: limitAttempts };
}

export default { createOutbox };
