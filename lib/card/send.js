/**
 * card/send — 卡片唯一发送出口
 *
 * 流程：normalizeCard → validateCard → 平台能力协商（platform/route.negotiate）→ 渲染器 → sendOutgoing。
 * 平台能力默认 QQ（markdown+keyboard 均支持）；其他平台通过 capabilities 传入，按协商结果显式降级。
 * 降级信息随结果返回（degraded），调用方可见，不是静默丢。
 */
import { normalizeCard, validateCard } from './model.js';
import { negotiate } from '../platform/route.js';
import * as qq from './render/qq.js';
import { renderPlain, renderNumbered } from './render/plain.js';
import { sendOutgoing } from '../transport/send-out.js';

export const QQ_CAPABILITIES = { markdown: true, keyboard: true, card: false, quote: true, mention: true };

/** 渲染：QQ 走 markdown+keyboard；其他平台按协商结果走 plain/numbered */
export function renderCard(card, capabilities = QQ_CAPABILITIES) {
  const norm = normalizeCard(card);
  const r = negotiate(capabilities, { kind: norm.kind, buttons: norm.buttons, image: norm.image });
  if (r.mode === 'markdown' && capabilities.keyboard === true) {
    const md = qq.playMarkdown({ title: norm.title, body: norm.body, footer: norm.footer });
    const keyboard = norm.buttons.length > 0 ? qq.playKeyboard(norm.buttons, norm.perRow) : undefined;
    return { text: md, keyboard, mode: 'markdown', degraded: r.degraded };
  }
  if (r.mode === 'numbered') {
    return { text: renderNumbered(norm), keyboard: undefined, mode: 'numbered', degraded: r.degraded };
  }
  return { text: renderPlain(norm), keyboard: undefined, mode: 'plain', degraded: r.degraded };
}

/**
 * 发送一张卡片（命令 handler / 模块共用）。
 * @param {{bot:object, replyTarget:object}} cmdCtx
 * @param {object} card 旧糖或 IR 均可
 * @param {{capabilities?:object, config?:object, tag?:string}} [opts]
 * @returns {Promise<{ok:boolean, error?:string, degraded?:string|null, mode?:string}>}
 */
export async function sendCard(cmdCtx, card = {}, opts = {}) {
  const bot = cmdCtx?.bot;
  const target = cmdCtx?.replyTarget;
  if (!bot || !target) return { ok: false, error: '没有可用的发送上下文' };
  const caps = opts.capabilities || QQ_CAPABILITIES;
  const norm = normalizeCard(card);
  const v = validateCard(norm);
  if (!v.ok) return { ok: false, error: '卡片不合法：' + v.errors.slice(0, 2).join('; ') };
  const rendered = renderCard(norm, caps);
  try {
    const r = await sendOutgoing({
      bot,
      target,
      text: rendered.text,
      config: opts.config || card.config || {},
      tag: opts.tag || 'card',
      keyboard: rendered.keyboard,
      noSplit: true,
    });
    if (r && r.error) return { ok: false, error: r.error, degraded: rendered.degraded };
    return { ok: true, degraded: rendered.degraded, mode: rendered.mode };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error), mode: rendered.mode };
  }
}

export default { QQ_CAPABILITIES, renderCard, sendCard };
