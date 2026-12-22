/**
 * card/model — 统一卡片 IR（唯一真源）+ 归一化 + 校验
 *
 * 旧写法（{title, body, footer, buttons:[{text, action:'cmd:/积分'}]}）是这份 IR 的语法糖：
 * normalizeCard 把它转成语义动作对象，再交给渲染器。
 * 语义动作只有 3 类：cmd（执行命令）/ play（已注册动作 id）/ url（外链）。
 */

export const CARD_KINDS = ['card', 'link-card', 'approval', 'question'];

/**
 * 归一化一个按钮动作：字符串 → 语义对象。
 *   'cmd:/签到' → { type:'cmd', cmd:'/签到' }
 *   'dice:1d6'  → { type:'play', id:'dice:1d6' }
 *   {type:'cmd',cmd:'/积分'} → 原样
 */
export function normalizeAction(action) {
  if (action && typeof action === 'object' && typeof action.type === 'string') {
    if (action.type === 'cmd') return { type: 'cmd', cmd: String(action.cmd || '').trim() };
    if (action.type === 'play') return { type: 'play', id: String(action.id || action.action || '').trim() };
    if (action.type === 'url') return { type: 'url', url: String(action.url || '').trim() };
    return { ...action };
  }
  const s = String(action ?? '').trim();
  if (!s) return { type: 'play', id: '' };
  if (s.startsWith('cmd:')) return { type: 'cmd', cmd: s.slice(4).trim() };
  if (/^https?:\/\//i.test(s)) return { type: 'url', url: s };
  return { type: 'play', id: s };
}

/** 语义动作 → QQ 按钮字符串（cmdButton/navButton 的输入形态） */
export function actionToString(action) {
  const a = normalizeAction(action);
  if (a.type === 'cmd') return 'cmd:' + a.cmd;
  if (a.type === 'url') return a.url;
  return a.id;
}

/** 归一化按钮：兼容 {text, action|cmd, style} 与语义对象 */
export function normalizeButton(b) {
  if (!b || typeof b !== 'object') return null;
  const label = String(b.label ?? b.text ?? '').trim();
  if (!label) return null;
  const action = normalizeAction(b.action ?? b.cmd ?? '');
  const style = b.style === 1 || b.style === 'primary' ? 1 : 0;
  return { label, action, style, ...(b.url ? { url: String(b.url) } : {}) };
}

/**
 * 归一化整张卡片（旧糖 → 统一 IR）。
 * 保持旧字段（title/body/footer/buttons/perRow）不变，同时给出 buttons[].action 语义对象。
 */
export function normalizeCard(input = {}) {
  const c = input && typeof input === 'object' ? input : {};
  const kind = CARD_KINDS.includes(c.kind) ? c.kind : (c.url && c.description ? 'link-card' : 'card');
  const buttons = (Array.isArray(c.buttons) ? c.buttons : []).map(normalizeButton).filter(Boolean);
  return {
    kind,
    title: String(c.title ?? '').trim(),
    body: String(c.body ?? c.description ?? c.text ?? ''),
    footer: String(c.footer ?? '').trim(),
    image: c.image ?? (c.pic_url ? { url: String(c.pic_url), alt: String(c.title || '') } : null),
    fields: Array.isArray(c.fields) ? c.fields.map((f) => ({ label: String(f?.label ?? ''), value: String(f?.value ?? '') })) : [],
    links: Array.isArray(c.links) ? c.links.slice() : [],
    url: c.url ? String(c.url) : '',
    description: c.description ? String(c.description) : '',
    pic_url: c.pic_url ? String(c.pic_url) : '',
    buttons,
    perRow: Number(c.perRow) || 2,
    meta: c.meta && typeof c.meta === 'object' ? c.meta : {},
    raw: c,
  };
}

/** 校验归一化结果（渲染前拦明显错误） */
export function validateCard(card) {
  const errors = [];
  if (!card || typeof card !== 'object') return { ok: false, errors: ['card 不是对象'] };
  if (!CARD_KINDS.includes(card.kind)) errors.push('kind 非法：' + card.kind);
  if (card.kind === 'card' && !card.title && !card.body) errors.push('卡片既无标题也无正文');
  for (const [i, b] of (card.buttons || []).entries()) {
    if (!b.action || !b.action.type) errors.push('按钮 ' + i + ' 缺 action');
    if (b.action.type === 'url' && !/^https?:\/\//i.test(b.action.url)) errors.push('按钮 ' + i + ' url 非法');
    if (b.action.type === 'cmd' && !b.action.cmd) errors.push('按钮 ' + i + ' cmd 为空');
  }
  return { ok: errors.length === 0, errors };
}

export default { CARD_KINDS, normalizeAction, actionToString, normalizeButton, normalizeCard, validateCard };
