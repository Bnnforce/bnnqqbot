/**
 * platform/route — 出站能力协商（显式降级，不静默丢）
 *
 * 输入：平台能力 + 想发的东西（card/markdown/text/buttons/image），输出：实际用哪条路、是否降级。
 */

export function negotiate(capabilities, intent = {}) {
  const c = capabilities || {};
  const kind = String(intent.kind || 'text');
  const wantsButtons = Array.isArray(intent.buttons) ? intent.buttons.length > 0 : false;
  const wantsImage = Boolean(intent.image);
  if (kind === 'card') {
    if (c.card === true) return { mode: 'card', degraded: false };
    if (c.markdown === true && c.keyboard === true) return { mode: 'markdown', degraded: false };
    if (c.markdown === true) return { mode: 'markdown', degraded: wantsButtons ? 'numbered' : 'plain' };
    if (wantsButtons) return { mode: 'numbered', degraded: 'numbered' };
    return { mode: 'plain', degraded: 'plain' };
  }
  if (kind === 'markdown') {
    if (c.markdown === true) return { mode: 'markdown', degraded: false };
    return { mode: 'plain', degraded: 'plain' };
  }
  if (wantsButtons) {
    if (c.keyboard === true) return { mode: 'markdown', degraded: false };
    return { mode: 'numbered', degraded: 'numbered' };
  }
  if (wantsImage && c.file !== true) return { mode: 'plain', degraded: 'plain' };
  return { mode: 'plain', degraded: false };
}

export default { negotiate };
