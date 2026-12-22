/** card/render/plain — 纯文本渲染（无 markdown/无按钮平台的降级形态） */
const NL = String.fromCharCode(10);

export function renderPlain(card) {
  const c = card || {};
  const lines = [];
  if (c.title) lines.push(String(c.title));
  if (c.body) lines.push('', String(c.body));
  if (c.url) lines.push('', String(c.url));
  if (c.footer) lines.push('', '—— ' + String(c.footer));
  return lines.join(NL).trim();
}

export function renderNumbered(card) {
  const c = card || {};
  const lines = [renderPlain({ ...c, footer: '' })];
  const buttons = Array.isArray(c.buttons) ? c.buttons : [];
  if (buttons.length > 0) {
    lines.push('');
    buttons.forEach((b, i) => lines.push((i + 1) + '. ' + b.label));
    lines.push('');
    lines.push('> 回复编号选择');
  }
  if (c.footer) lines.push('', '—— ' + String(c.footer));
  return lines.join(NL).trim();
}

export default { renderPlain, renderNumbered };
