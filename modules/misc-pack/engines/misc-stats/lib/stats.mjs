/**
 * misc-stats/lib/stats — 群统计纯函数（不碰 IO，便于自检）。
 *
 * 近 N 天按北京时间的日期键取；消息数只统计正文非空的行；发言榜按发送者 openid 聚合，
 * 名字优先取存档里的昵称，其次成员台账。
 */

/** 时间戳 → 北京时间 YYYY-MM-DD */
export function dayKeyOf(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 最近 N 天日期键（含今天，升序） */
export function dayKeysBack(days = 7, nowMs = Date.now()) {
  const n = Math.min(Math.max(Math.floor(Number(days) || 7), 1), 30);
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) out.push(dayKeyOf(Number(nowMs) - i * 86400000));
  return out;
}

/** 纯函数汇总：rowsByDay {date: rows[]}, members {openid: {name, left?}}, points [{name, balance}] */
export function summarizeGroup({ rowsByDay = {}, members = {}, points = [] } = {}) {
  const memberTable = members && typeof members === 'object' ? members : {};
  const activeMembers = Object.entries(memberTable).filter(([, m]) => m && m.left !== true);
  const memberNames = new Map(activeMembers.map(([id, m]) => [id, String(m.name || '')]));
  const speakers = new Map();
  let messageCount = 0;
  const daysWith = [];
  for (const [day, rows] of Object.entries(rowsByDay || {})) {
    if (!Array.isArray(rows)) continue;
    if (rows.length > 0) daysWith.push(day);
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      if (!String(row.x ?? '').trim()) continue;
      messageCount += 1;
      const sid = String(row.s ?? row.senderId ?? '');
      if (!sid) continue;
      const cur = speakers.get(sid) || { openid: sid, name: '', count: 0 };
      cur.count += 1;
      if (!cur.name) cur.name = String(row.n || memberNames.get(sid) || '');
      speakers.set(sid, cur);
    }
  }
  const topSpeakers = [...speakers.values()]
    .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)))
    .slice(0, 3)
    .map((x) => ({ openid: x.openid, name: x.name || memberNames.get(x.openid) || '', count: x.count }));
  const topPoints = (Array.isArray(points) ? points : []).slice(0, 3).map((x) => ({ name: String(x && x.name || ''), balance: Number(x && x.balance) || 0 }));
  return {
    memberCount: activeMembers.length,
    messageCount,
    activeSpeakers: speakers.size,
    topSpeakers,
    topPoints,
    daysWith: daysWith.sort(),
  };
}

/** 组装展示文本（命令与测试共用） */
export function formatGroupStats(s, days = 7) {
  const lines = [
    '**📊 本群统计**',
    '',
    '群成员：' + (Number(s.memberCount) || 0) + ' 人',
    '近 ' + days + ' 天消息：' + (Number(s.messageCount) || 0) + ' 条（' + ((s.daysWith || []).length) + ' 天有存档）',
    '近 ' + days + ' 天发言人数：' + (Number(s.activeSpeakers) || 0) + ' 人',
  ];
  const ts = Array.isArray(s.topSpeakers) ? s.topSpeakers : [];
  if (ts.length > 0) {
    lines.push('', '**发言最多**');
    ts.forEach((x, i) => lines.push((i + 1) + '. ' + (x.name || String(x.openid || '').slice(0, 8)) + ' — ' + x.count + ' 条'));
  }
  const ps = Array.isArray(s.topPoints) ? s.topPoints : [];
  if (ps.length > 0) {
    lines.push('', '**本群积分前 3**');
    ps.forEach((x, i) => lines.push((i + 1) + '. ' + (x.name || '匿名') + ' — ' + x.balance + ' 分'));
  }
  if (!(Number(s.messageCount) > 0)) lines.push('', '近 ' + days + ' 天还没有消息存档。');
  return lines.join('\n');
}
