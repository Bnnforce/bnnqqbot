/**
 * misc-history/lib/search — 历史消息搜索纯函数。
 *
 * 只负责把历史存档行按关键词过滤、格式化成展示行；读取与日期窗口由引擎用 base.kinds.history 完成。
 */

/** 时间戳 → MM-DD HH:MM（本地） */
export function formatHistoryTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/** 关键词过滤（不区分大小写；空关键词返回全部） */
export function filterHistoryRows(rows, keyword) {
  const list = Array.isArray(rows) ? rows : [];
  const kw = String(keyword ?? '').trim().toLowerCase();
  if (!kw) return list.slice();
  return list.filter((row) => row && String(row.x ?? '').toLowerCase().includes(kw));
}

/** 单行展示：时间 昵称：正文（正文截断 100 字） */
export function formatHistoryRow(row, fallbackDay = '') {
  const r = row && typeof row === 'object' ? row : {};
  const time = formatHistoryTime(r.t) || String(fallbackDay || '');
  const name = String(r.n || String(r.s || '').slice(0, 8) || '匿名').trim();
  const text = String(r.x ?? '').replace(/\s+/g, ' ').trim();
  const clipped = text.length > 100 ? text.slice(0, 100) + '…' : text;
  return (time ? time + ' ' : '') + name + '：' + clipped;
}
