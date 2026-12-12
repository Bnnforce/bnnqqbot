/**
 * kinds/members-cache — 成员台账的内存态 + 去抖写盘
 *
 * 为什么需要：台账更新是**每条消息**的必经路径。之前每条消息都
 * `readMembers → 改 → withLock → writeJsonAtomic`（含 2 次 fsync + rename），
 * 真机在 外部存储（FUSE）上实测 **9.7–11.1 ms/条**，直接钉住事件循环。
 *
 * 现在：
 *   · 读：直接命中内存
 *   · 写：改内存 + 标记 dirty，800ms 去抖后批量落盘
 *   · 累积 30 条强制刷一次，避免长时间不落盘
 *   · 进程退出前调 flushAllMembers() 兜底
 *
 * 一致性取舍：极端情况（进程被强杀）最多丢最后 800ms 的 messageCount，
 * 台账是统计用途，可以接受；换来每条消息省 10ms。
 *
 * @module dsh-bnnqqbot/kinds/members-cache
 */
import { readMembers, membersFile } from './members.js';
import { writeJsonAtomic } from '../io/write.js';
import { mkdirSync } from 'node:fs';

/** 去抖间隔 */
const FLUSH_MS = 800;
/** 累积多少条强制刷一次 */
const MAX_PENDING = 30;

/** groupId -> { data, dirty, pending, timer } */
const cache = new Map();

/** 取（或装载）某群的内存态 */
function entryOf(deps, groupId) {
  const gid = String(groupId);
  let e = cache.get(gid);
  if (!e) {
    e = { data: readMembers(deps, gid), dirty: false, pending: 0, timer: null };
    cache.set(gid, e);
  }
  return e;
}

/**
 * 落盘一个群（内部）。
 *
 * @returns {boolean} 是否写成功
 */
function flushOne(deps, groupId, logger) {
  const gid = String(groupId);
  const e = cache.get(gid);
  if (!e || !e.dirty) return true;
  e.dirty = false;
  e.pending = 0;
  try {
    const file = membersFile(deps, gid);
    mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
    const w = writeJsonAtomic(file, e.data);
    if (w && w.ok === false) {
      e.dirty = true;   // 写失败，标记回脏下次重试
      logger?.warn?.('[台账] 落盘失败：' + (w.error || '未知'));
      return false;
    }
    return true;
  } catch (error) {
    e.dirty = true;
    logger?.warn?.('[台账] 落盘异常：' + (error instanceof Error ? error.message : String(error)));
    return false;
  }
}

/** 排一次去抖刷盘 */
function schedule(deps, groupId, logger) {
  const gid = String(groupId);
  const e = entryOf(deps, gid);
  if (e.pending >= MAX_PENDING) {
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    flushOne(deps, gid, logger);
    return;
  }
  if (e.timer) return;
  e.timer = setTimeout(() => {
    e.timer = null;
    flushOne(deps, gid, logger);
  }, FLUSH_MS);
  if (typeof e.timer.unref === 'function') e.timer.unref();
}

/**
 * 记一次消息（内存态，立即返回）。
 *
 * @param {object} deps
 * @param {string} groupId
 * @param {string} userId
 * @param {{name?:string, ts?:number, logger?:object}} opts
 */
export function touchMember(deps, groupId, userId, opts = {}) {
  const gid = String(groupId ?? '');
  const uid = String(userId ?? '');
  if (!gid || !uid) return;
  const ts = Number(opts.ts) || Date.now();
  const e = entryOf(deps, gid);
  const data = e.data;
  data.members = data.members && typeof data.members === 'object' ? data.members : {};
  const m = data.members[uid] ?? { firstSeenAt: ts, messageCount: 0 };
  const name = String(opts.name ?? '');
  if (name) m.name = name;
  m.firstSeenAt = Number(m.firstSeenAt) || ts;
  m.lastSeenAt = ts;
  m.messageCount = (Number(m.messageCount) || 0) + 1;
  if (m.left === true) {
    m.left = false;
    delete m.leftAt;
  }
  data.members[uid] = m;
  e.dirty = true;
  e.pending += 1;
  schedule(deps, gid, opts.logger);
}

/**
 * 进群/退群（低频，直接写穿并同步内存）。
 *
 * @param {object} deps
 * @param {string} groupId
 * @param {string} userId
 * @param {{left:boolean, ts?:number, logger?:object}} opts
 */
export function setMemberPresence(deps, groupId, userId, opts = {}) {
  const gid = String(groupId ?? '');
  const uid = String(userId ?? '');
  if (!gid || !uid) return;
  const ts = Number(opts.ts) || Date.now();
  const e = entryOf(deps, gid);
  const data = e.data;
  data.members = data.members && typeof data.members === 'object' ? data.members : {};
  const m = data.members[uid] ?? { firstSeenAt: ts, messageCount: 0 };
  m.firstSeenAt = Number(m.firstSeenAt) || ts;
  m.lastSeenAt = ts;
  if (opts.left === true) {
    m.left = true;
    m.leftAt = ts;
  } else {
    m.left = false;
    delete m.leftAt;
  }
  data.members[uid] = m;
  e.dirty = true;
  if (e.timer) { clearTimeout(e.timer); e.timer = null; }
  flushOne(deps, gid, opts.logger);
}

/**
 * 把全部脏数据落盘（进程退出 / 停止时调）。
 *
 * @param {object} deps
 * @param {object} [logger]
 */
export function flushAllMembers(deps, logger) {
  let ok = 0;
  let bad = 0;
  for (const [gid, e] of cache) {
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    if (!e.dirty) continue;
    if (flushOne(deps, gid, logger)) ok += 1;
    else bad += 1;
  }
  return { flushed: ok, failed: bad };
}

/** 诊断：当前缓存了哪些群、有没有脏数据 */
export function membersCacheStats() {
  const out = [];
  for (const [gid, e] of cache) {
    out.push({ groupId: gid, dirty: e.dirty, pending: e.pending, members: Object.keys(e.data?.members || {}).length });
  }
  return out;
}
