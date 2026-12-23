/**
 * misc-badword/lib/badword — 违禁词解析/归一化/匹配纯函数。
 *
 * 规则：去首尾空白并转小写；命中按「包含」判断；单条最长 20 字符；每群最多 50 条。
 */

export const MAX_WORDS = 50;
export const MAX_WORD_LEN = 20;
export const MAX_RECALL_PER_MIN = 10;

/** 归一化一个词（匹配/存储都用它） */
export function normalizeWord(value) {
  return String(value ?? '').trim().toLowerCase().slice(0, MAX_WORD_LEN);
}

/** 归一化列表：去空、去重、截断到 MAX_WORDS */
export function normalizeWordList(list) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(list) ? list : []) {
    const w = normalizeWord(item);
    if (!w || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= MAX_WORDS) break;
  }
  return out;
}

/**
 * 解析 /违禁词 参数 → { op, word?, error? }
 * op: list | add | del | clear
 */
export function parseBadwordCommand(raw) {
  const s = String(raw ?? '').trim();
  if (!s || s === '查看' || s === '列表' || s === 'list') return { op: 'list' };
  if (s === '清空' || s === 'clear') return { op: 'clear' };
  let m = /^(?:添加|add)\s+([\s\S]+)$/i.exec(s);
  if (m) {
    const word = normalizeWord(m[1]);
    return word ? { op: 'add', word } : { op: 'add', error: '违禁词不能为空。' };
  }
  m = /^(?:删除|删|del|remove)\s+([\s\S]+)$/i.exec(s);
  if (m) {
    const word = normalizeWord(m[1]);
    return word ? { op: 'del', word } : { op: 'del', error: '要删除哪个词？' };
  }
  return { error: '用法：/违禁词 查看 | /违禁词 添加 词 | /违禁词 删除 词 | /违禁词 清空' };
}

/** 在文本里找第一个命中的违禁词；没命中返回 '' */
export function matchBadword(list, text) {
  const t = String(text ?? '').toLowerCase();
  if (!t) return '';
  for (const item of Array.isArray(list) ? list : []) {
    const w = normalizeWord(item);
    if (w && t.includes(w)) return w;
  }
  return '';
}
