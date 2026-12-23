/**
 * misc-activity/lib/activity — 群活跃统计纯函数（排序/摘要/相对时间）。
 *
 * 数据来源：基础层成员台账 content/members/<gid>.json 的 messageCount 与 lastSeenAt；
 * 纯函数便于自检与复用。
 */

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前；未知返回空串。 */
export function relativeTime(ms, now = Date.now()) {
  const t = Number(ms) || 0;
  if (!t) return '';
  const diff = Math.max(0, Number(now) - t);
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const hour = Math.floor(min / 60);
  if (hour < 24) return hour + ' 小时前';
  return Math.floor(hour / 24) + ' 天前';
}

/**
 * 把成员台账对象整理成排名。
 *
 * @param {Record<string, {name?:string,messageCount?:number,lastSeenAt?:number,left?:boolean}>} members
 * @param {{mode?:'top'|'lurk', limit?:number, now?:number}} [opts]
 * @returns {{total:number, active:number, totalMessages:number, items:Array<{openid:string,name:string,messageCount:number,lastSeenAt:number,inactiveDays:number}>}}
 */
export function rankMembers(members, opts = {}) {
  const mode = opts.mode === 'lurk' ? 'lurk' : 'top';
  const limit = Math.min(Math.max(Number(opts.limit) || 10, 1), 20);
  const now = Number(opts.now) || Date.now();
  const rows = [];
  let totalMessages = 0;
  for (const [openid, m] of Object.entries(members && typeof members === 'object' ? members : {})) {
    if (!openid || !m || m.left === true) continue;
    const messageCount = Math.max(0, Number(m.messageCount) || 0);
    const lastSeenAt = Math.max(0, Number(m.lastSeenAt) || 0);
    totalMessages += messageCount;
    rows.push({
      openid,
      name: String(m.name || '').slice(0, 24),
      messageCount,
      lastSeenAt,
      inactiveDays: lastSeenAt ? Math.max(0, Math.floor((now - lastSeenAt) / 86400000)) : -1,
    });
  }
  if (mode === 'top') {
    rows.sort((a, b) => (b.messageCount - a.messageCount) || (b.lastSeenAt - a.lastSeenAt) || a.openid.localeCompare(b.openid));
  } else {
    rows.sort((a, b) => (a.messageCount - b.messageCount) || (a.lastSeenAt - b.lastSeenAt) || a.openid.localeCompare(b.openid));
  }
  return { total: rows.length, active: rows.filter((r) => r.messageCount > 0).length, totalMessages, items: rows.slice(0, limit) };
}
