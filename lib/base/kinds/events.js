/**
 * kinds/events — 人生事件（按用户存）
 *
 * 从群聊里提取"某人要去考试 / 换工作了 / 生病了"这类**有时间性的事**，
 * 让机器人能记住并在之后关心一句。
 *
 * 数据形状（每用户一个文件）：
 *   {
 *     version: 1,
 *     userId,
 *     events: [{
 *       id, userId, groupId, type, keywords[], summary,
 *       mentions: [{ at, text }],
 *       status: 'open' | 'done' | 'expired',
 *       createdAt, updatedAt, lastReferencedAt
 *     }]
 *   }
 *
 * @module dsh-bnnqqbot/kinds/events
 */
import { readdirSync } from 'node:fs';
import { readJson } from '../io/read.js';
import { writeJsonAtomic } from '../io/write.js';
import { withLock } from '../io/lock.js';
import { assertId } from '../valid.js';

/** 单个用户的事件文件 */
export function eventsFile(deps, userId) {
  const uid = assertId(userId, 'user_id');
  return deps.paths.content + '/events/' + uid + '.json';
}

/** 空档案 */
function empty(uid) {
  return { version: 1, userId: uid, events: [] };
}

/**
 * 读某人的事件档案。
 *
 * @param {object} deps
 * @param {string} userId
 */
export function readUserEvents(deps, userId) {
  const uid = assertId(userId, 'user_id');
  const raw = readJson(eventsFile(deps, uid), null);
  if (!raw || typeof raw !== 'object') return empty(uid);
  return {
    version: 1,
    userId: uid,
    events: Array.isArray(raw.events) ? raw.events : [],
  };
}

/**
 * 列出某群所有用户的事件（扫目录）。
 *
 * @param {object} deps
 * @param {string} groupId 只看这个群的事件
 * @param {{status?:string, limit?:number}} [opts]
 */
export function listGroupEvents(deps, groupId, opts = {}) {
  const gid = assertId(groupId, 'group_id');
  const limit = Math.max(1, Math.min(200, Number(opts.limit) || 50));
  const dir = deps.paths.content + '/events';
  const out = [];
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    const uid = n.slice(0, -5);
    let data;
    try { data = readUserEvents(deps, uid); } catch { continue; }
    for (const ev of data.events) {
      if (String(ev.groupId || '') !== gid) continue;
      if (opts.status && String(ev.status || '') !== opts.status) continue;
      out.push(ev);
    }
  }
  out.sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  return out.slice(0, limit);
}

/**
 * 追加一条事件。
 *
 * @param {object} deps
 * @param {{userId:string, groupId:string, type?:string, summary:string, keywords?:string[], mention?:{at?:number,text?:string}}} p
 */
export async function appendEvent(deps, p = {}) {
  const uid = assertId(p.userId, 'user_id');
  const gid = assertId(p.groupId, 'group_id');
  const summary = String(p.summary || '').trim().slice(0, 200);
  if (!summary) return { ok: false, error: '事件摘要不能为空' };
  const file = eventsFile(deps, uid);
  const now = Date.now();
  // withLock 要文件路径（锁文件 = 同目录 .<名>.lock），不是标识符
  return withLock(file, async () => {
    const cur = readUserEvents(deps, uid);
    const event = {
      id: 'evt_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      userId: uid,
      groupId: gid,
      type: String(p.type || 'note'),
      keywords: Array.isArray(p.keywords) ? p.keywords.map(String).slice(0, 10) : [],
      summary,
      mentions: p.mention ? [{ at: Number(p.mention.at) || now, text: String(p.mention.text || '').slice(0, 200) }] : [],
      status: 'open',
      createdAt: now,
      updatedAt: now,
      lastReferencedAt: 0,
    };
    cur.events.push(event);
    if (cur.events.length > 200) cur.events = cur.events.slice(-200);
    const w = writeJsonAtomic(file, cur);
    return w && w.ok === false ? { ok: false, error: w.error } : { ok: true, event };
  });
}
