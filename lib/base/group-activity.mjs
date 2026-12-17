/**
 * base/group-activity — 群活跃度（通用能力）
 *
 * 判据是**历史存档里最近一条消息的时间**（content/history/group_<gid>/<date>.jsonl）。
 * 主动开口的功能（逛B站、生活心跳）用它决定「群里最近有没有人说话」，
 * 避免对着空气说话。
 *
 * 读不到/没有数据 → lastAt=0（调用方按「不活跃」处理，不猜）。
 *
 * @module dsh-bnnqqbot/base/group-activity
 */
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { readJsonl, listFiles } from './io/read.js';

/** 上海时区的日期键（与历史存档文件名一致）。 */
function dayKey(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * 某群最近一条消息的时间。
 *
 * @param {{dataRoot:string, gid:string, now?:number, maxDays?:number}} p
 * @returns {{lastAt:number, ageMs:number, date:string}}
 */
export function lastMessageAt({ dataRoot, gid, now = Date.now(), maxDays = 1 } = {}) {
  const root = String(dataRoot || '');
  const group = String(gid || '');
  if (!root || !group) return { lastAt: 0, ageMs: Number.MAX_SAFE_INTEGER, date: '' };
  const dir = join(root, 'content', 'history', 'group_' + group);
  let files = [];
  try { files = listFiles(dir).filter((f) => f.endsWith('.jsonl')).sort().reverse(); } catch { return { lastAt: 0, ageMs: Number.MAX_SAFE_INTEGER, date: '' }; }
  const today = dayKey(now);
  const wanted = new Set([today, dayKey(now - 86400_000)]);
  let last = 0;
  let date = '';
  for (const f of files.slice(0, Math.max(1, Number(maxDays) || 1) + 1)) {
    const day = f.replace(/\.jsonl$/, '');
    if (!wanted.has(day)) continue;
    try {
      const parsed = readJsonl(join(dir, f));
      const rows = Array.isArray(parsed?.items) ? parsed.items : [];
      for (const row of rows) {
        const t = Number(row && row.t) || 0;
        if (t > last) { last = t; date = day; }
      }
    } catch { /* 单文件坏不影响其它 */ }
  }
  return { lastAt: last, ageMs: last > 0 ? Math.max(0, now - last) : Number.MAX_SAFE_INTEGER, date };
}

/**
 * 群在 activeWithinMs 内是否活跃。
 *
 * @param {{dataRoot:string, gid:string, now?:number, activeWithinMs?:number}} p
 * @returns {{active:boolean, lastAt:number, ageMs:number, date:string}}
 */
export function isGroupActive({ dataRoot, gid, now = Date.now(), activeWithinMs = 30 * 60_000 } = {}) {
  const r = lastMessageAt({ dataRoot, gid, now });
  return { active: r.lastAt > 0 && r.ageMs <= Number(activeWithinMs || 30 * 60_000), ...r };
}

export default { lastMessageAt, isGroupActive };
