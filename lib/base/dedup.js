/**
 * base/dedup — 入站事件幂等去重（有界、持久化、TTL）
 *
 * 为什么要：平台会重投事件（QQ 回调重试、TG getUpdates 重复、OneBot 重连重发）。
 * 不去重 → 同一条消息触发两次回复；群里看到两条一模一样的回复。
 *
 * 设计：
 *   · 键 = 平台 + 事件 id（messageId / eventId / update_id），没有 id 时用「内容指纹」兜底；
 *   · 内存 Map（插入序）做快路径；超过 max 或 TTL 自动淘汰；
 *   · 去抖落盘到 {dataRoot}/state/dedup.json（最多 500 条），重启后仍能挡重投；
 *   · 只有「命中未过期」才返回重复；TTL 后可重新处理（避免永久封死）。
 */
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './store.js';

const DEFAULT_MAX = 2000;
const DEFAULT_TTL_MS = 10 * 60 * 1000;
const PERSIST_MAX = 500;

export function createDedup({ dataRoot, logger, max = DEFAULT_MAX, ttlMs = DEFAULT_TTL_MS } = {}) {
  const file = dataRoot ? join(dataRoot, 'state', 'dedup.json') : '';
  /** @type {Map<string, number>} key -> expiresAt */
  const seen = new Map();
  let dirty = false;
  let timer = null;

  // 恢复：只保留未过期的
  try {
    const saved = file ? readJson(file, null) : null;
    if (saved && Array.isArray(saved.entries)) {
      const now = Date.now();
      for (const e of saved.entries) {
        if (e && e.key && Number(e.exp) > now) seen.set(String(e.key), Number(e.exp));
      }
    }
  } catch { /* 坏文件按空开始 */ }

  function persist() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!file || !dirty) return;
    try {
      const entries = [...seen.entries()].slice(-PERSIST_MAX).map(([key, exp]) => ({ key, exp }));
      writeJsonAtomic(file, { version: 1, updatedAt: new Date().toISOString(), entries });
      dirty = false;
    } catch (e) { logger?.warn?.('dedup persist failed: ' + (e instanceof Error ? e.message : String(e))); }
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; persist(); }, 1500);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  function prune(now = Date.now()) {
    for (const [k, exp] of seen) if (exp <= now) seen.delete(k);
    while (seen.size > max) { const first = seen.keys().next().value; if (first === undefined) break; seen.delete(first); }
  }

  /**
   * @param {string} key 平台+事件 id
   * @returns {{duplicate:boolean, ttlLeftMs:number}}
   */
  function check(key) {
    const k = String(key || '');
    if (!k) return { duplicate: false, ttlLeftMs: 0 };
    const now = Date.now();
    const exp = seen.get(k);
    if (exp !== undefined && exp > now) return { duplicate: true, ttlLeftMs: exp - now };
    if (exp !== undefined) seen.delete(k);
    return { duplicate: false, ttlLeftMs: 0 };
  }
  /** 记一条（返回 true = 新记录；false = 已存在且未过期） */
  function hit(key) {
    const k = String(key || '');
    if (!k) return true;
    const now = Date.now();
    const exp = seen.get(k);
    if (exp !== undefined && exp > now) return false;
    seen.delete(k);
    seen.set(k, now + ttlMs);
    dirty = true;
    prune(now);
    schedule();
    return true;
  }
  function size() { prune(); return seen.size; }
  function clear() { seen.clear(); dirty = true; persist(); }

  return { check, hit, size, clear, flush: persist, file: () => file, ttlMs, max };
}

export default { createDedup };
