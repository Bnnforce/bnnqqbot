/**
 * kinds/roam — 漫游记录（机器人"刷视频"的足迹）
 *
 * 数据形状（每群一个文件）：
 *   {
 *     date, dailyProactive, lastProactiveAt, lastResponseAt,
 *     seen: [bvid...],            // 看过的视频
 *     lastWatched, lastWatchedAt, // 最后一个
 *     byUser: { openid: { seen, lastAt } },
 *     _recentResponses: []
 *   }
 *
 * 为什么单独一类：这是"她自己的生活"，不是群记忆也不是日记。
 * 生活流（life）记的是她当下在做什么，roam 记的是她看过什么。
 *
 * @module dsh-bnnqqbot/kinds/roam
 */
import { readJson } from '../io/read.js';
import { writeJsonAtomic } from '../io/write.js';
import { withLock } from '../io/lock.js';
import { assertId } from '../valid.js';

/** 漫游文件路径 */
export function roamFile(deps, groupId) {
  const gid = assertId(groupId, 'group_id');
  return deps.paths.content + '/roam/' + gid + '.json';
}

/** 空记录 */
function empty(gid) {
  return {
    version: 1,
    gid,
    date: '',
    dailyProactive: 0,
    lastProactiveAt: 0,
    lastResponseAt: 0,
    seen: [],
    byUser: {},
    _recentResponses: [],
    lastWatched: '',
    lastWatchedAt: 0,
  };
}

/**
 * 读漫游记录。
 *
 * @param {object} deps
 * @param {string} groupId
 */
export function readRoam(deps, groupId) {
  const gid = assertId(groupId, 'group_id');
  const raw = readJson(roamFile(deps, gid), null);
  if (!raw || typeof raw !== 'object') return empty(gid);
  return {
    ...empty(gid),
    ...raw,
    gid,
    seen: Array.isArray(raw.seen) ? raw.seen.slice(-200) : [],
    byUser: raw.byUser && typeof raw.byUser === 'object' ? raw.byUser : {},
  };
}

/**
 * 更新漫游记录。
 *
 * @param {object} deps
 * @param {string} groupId
 * @param {(cur:object) => object|undefined} mutator
 */
export async function updateRoam(deps, groupId, mutator) {
  const gid = assertId(groupId, 'group_id');
  const file = roamFile(deps, gid);
  // ⚠️ withLock 的第一个参数是**被保护的文件路径**（锁文件 = 同目录 .<名>.lock），
  //    不是随便一个标识符。传 'roam:xxx' 会让 dirname 解析成 '.'，
  //    锁文件建在进程 CWD 里 —— CWD 不可写就 EPERM，整个 updateRoam 静默失败。
  return withLock(file, async () => {
    const cur = readRoam(deps, gid);
    const next = await mutator(cur);
    if (next === undefined) return { ok: true, skipped: true };
    const w = writeJsonAtomic(file, next);
    return w && w.ok === false ? { ok: false, error: w.error } : { ok: true, value: next };
  });
}
