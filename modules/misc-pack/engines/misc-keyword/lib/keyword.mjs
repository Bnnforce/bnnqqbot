/**
 * misc-keyword/lib/keyword — 关键词匹配纯函数。
 *
 * 匹配规则：去首尾空白、忽略英文大小写；中文原样。仅精确匹配（包含匹配容易误触发）。
 */

/** 归一关键词（匹配用） */
export function normalizeKeyword(text) {
  return String(text ?? '').trim().toLowerCase();
}

/** 解析「/关键词 添加 词 | 回复」整段参数 → { keyword, reply } 或 { error } */
export function parseKeywordAdd(raw) {
  const s = String(raw ?? '').trim();
  const m = /^(?:添加|add)\s+([\s\S]+)$/i.exec(s);
  if (!m) return { error: '格式：/关键词 添加 关键词 | 回复内容' };
  const body = m[1];
  const sep = body.indexOf('|');
  if (sep < 0) return { error: '格式：/关键词 添加 关键词 | 回复内容（用竖线分隔关键词和回复）' };
  const keyword = body.slice(0, sep).trim().slice(0, 30);
  const reply = body.slice(sep + 1).trim().slice(0, 500);
  if (!keyword) return { error: '关键词不能为空。' };
  if (!reply) return { error: '回复内容不能为空。' };
  return { keyword, reply, key: normalizeKeyword(keyword) };
}

/** 从参数里取要删除的关键词 */
export function parseKeywordDel(raw) {
  const s = String(raw ?? '').trim();
  const m = /^(?:删除|del|remove)\s+([\s\S]+)$/i.exec(s);
  if (!m) return { error: '格式：/关键词 删除 关键词' };
  const keyword = m[1].trim().slice(0, 30);
  if (!keyword) return { error: '关键词不能为空。' };
  return { keyword, key: normalizeKeyword(keyword) };
}

/** 把关键词表归一化成「小写键 → 值」的新对象（加载时做一次，热路径直接查表） */
export function normalizeKeywordTable(table) {
  const out = {};
  if (!table || typeof table !== 'object') return out;
  for (const [k, v] of Object.entries(table)) {
    const key = normalizeKeyword(k);
    if (key) out[key] = v;
  }
  return out;
}

/** 快路径：表已经过 normalizeKeywordTable，直接 O(1) 查；未命中返回 null */
export function matchKeywordFast(table, text) {
  const t = normalizeKeyword(text);
  if (!t || !table || typeof table !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(table, t)) return null;
  const value = table[t];
  const reply = typeof value === 'string' ? value : (value && typeof value.reply === 'string' ? value.reply : '');
  return reply.trim() ? { key: t, reply } : null;
}

/** 单条消息是否命中所属群的关键词表；返回命中的 { key, reply } 或 null */
export function matchKeyword(table, text) {
  const t = normalizeKeyword(text);
  if (!t) return null;
  if (!table || typeof table !== 'object') return null;
  const replyOf = (value) => (typeof value === 'string' ? value : (value && typeof value.reply === 'string' ? value.reply : ''));
  // 快路径：新增关键词时键已归一化（小写），直接 O(1) 查表；
  // 只有命中不到时才回退遍历（兼容手写/旧数据里未归一化的键）。
  if (Object.prototype.hasOwnProperty.call(table, t)) {
    const reply = replyOf(table[t]);
    if (reply.trim()) return { key: t, reply };
  }
  for (const [key, value] of Object.entries(table)) {
    if (normalizeKeyword(key) !== t) continue;
    const reply = replyOf(value);
    if (reply.trim()) return { key, reply };
  }
  return null;
}
