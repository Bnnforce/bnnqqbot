/**
 * transport/card-out — QQ 卡片发送（群聊用 Markdown 富卡片）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 官方文档说的（bot.qq.com/wiki message/type/overview）
 *
 *   发送侧只支持 msg_type = 0(文本) / 2(Markdown) / 3(ark) / 7(富媒体)
 *
 *   | 类型            | 单聊 | 群聊 | 频道 |
 *   |-----------------|------|------|------|
 *   | 文本 0          | 收发 | 收发 | 收发 |
 *   | Markdown 2      | 发   | 收发 | 发   |
 *   | 结构化卡片 ark 3| 发❌ | 发❌ | 发❌ |  ← 只能**接收**，发不出去
 *   | Embed 4         | ❌   | ❌   | 发✅ |  ← 群聊不支持
 *
 * ── 实测印证（2026-12-16 /卡片测试 真实群）──────────────────────────────
 *   ark (3)    ✗ "消息发送失败，无 ark 模板权限"
 *   embed (4)  ✓ API 返回成功，但**群里什么都不显示**（群聊静默丢弃）
 *   tuwen (8)  ✗ "图片转存失败"（8 不在官方发送列表里，属灰色地带）
 *   markdown(2)✓ 真实渲染
 *
 * ── 结论 ─────────────────────────────────────────────────────────────────
 *   群聊里唯一能真正渲染的「卡片」形态 = **Markdown 富卡片**：
 *     ![封面 #宽px #高px](https://...)
 *     **[标题](视频链接)**
 *     简介 · UP · 时长
 *
 *   截图里那种带「哔哩哔哩」来源角标的是 ark 模板卡 ——
 *   官方文档明确「结构化卡片 发❌」，机器人侧永远发不出来，与权限无关。
 *
 * @module dsh-bnnqqbot/transport/card-out
 */
import { resolveReplyTarget } from './reply-target.js';
import { diag } from './diag.js';

/** msg_type 常量（对齐官方发送侧 0/2/3/7 + 我们弃用的 8）。 */
export const CARD_MSG_TYPE = {
  TEXT: 0,
  MARKDOWN: 2,
  ARK: 3,
  EMBED: 4,
  MEDIA: 7,
  TUWEN: 8,
};

/** 封面在 markdown 里的显示尺寸（QQ 支持 `![alt #宽px #高px](url)` 语法）。 */
const COVER_W = 480;
const COVER_H = 270;

/**
 * 把卡片数据转成 Markdown 富卡片文本。
 *
 * 形态：封面图 + 加粗可点标题 + 一行元信息。
 * 这是群聊唯一能真正渲染出「卡片感」的方式。
 *
 * @param {object} card
 * @returns {string}
 */
export function toMarkdownCard(card) {
  const lines = [];
  const title = String(card.title || '').trim();
  const url = String(card.url || '').trim();
  const desc = String(card.description || '').trim();
  const pic = String(card.pic_url || '').trim();

  // 封面：官方语法 `![#宽px #高px](url)`，尺寸必须写在 alt 里
  if (pic) {
    lines.push('![封面 #' + COVER_W + 'px #' + COVER_H + 'px](' + pic + ')');
  }
  // 标题做链接，群里可点
  if (title && url) lines.push('**[' + title + '](' + url + ')**');
  else if (title) lines.push('**' + title + '**');
  else if (url) lines.push(url);
  // 简介 + 元信息
  if (desc) lines.push(desc);

  return lines.join(String.fromCharCode(10));
}

/**
 * 发送一张卡片（群聊场景 = Markdown 富卡片）。
 *
 * @param {{bot:object, target:object, card:{title:string, description?:string, url:string, pic_url?:string}, limiter?:object, tag?:string}} p
 * @returns {Promise<{ok:boolean, form:'card'|'none', msgType?:number, markdown?:string, error?:string}>}
 */
export async function sendCardMessage({ bot, target, card, limiter, tag = 'card' } = {}) {
  if (!bot || !target || !card || !card.title || !card.url) {
    return { ok: false, form: 'none', error: '缺少卡片参数或目标' };
  }
  if (typeof bot.send !== 'function') {
    return { ok: false, form: 'none', error: 'bot.send 不可用' };
  }

  // 被动回复锚点：复用与正文一致的解析（显式 msgId > 缓存 > 主动）
  const resolved = limiter && typeof limiter.checkLimit === 'function'
    ? resolveReplyTarget(target, limiter, true)
    : target;
  const sendTarget = {
    scope: resolved.scope,
    targetId: resolved.targetId,
    ...(resolved.msgId ? { msgId: resolved.msgId } : {}),
    ...(resolved.eventId ? { eventId: resolved.eventId } : {}),
  };

  const markdown = toMarkdownCard(card);

  try {
    await bot.send({
      target: sendTarget,
      msgType: CARD_MSG_TYPE.MARKDOWN,
      markdown: { content: markdown },
    });
    diag(null, '[卡片] Markdown 富卡片发送成功 tag=' + tag + ' bytes=' + Buffer.byteLength(markdown, 'utf8'));
    return { ok: true, form: 'card', msgType: CARD_MSG_TYPE.MARKDOWN, markdown };
  } catch (error) {
    // 把 QQ 平台的真实拒绝原因完整报出来（code/body/status）。
    const detail = {
      message: error instanceof Error ? error.message : String(error),
      code: error?.code ?? error?.errCode ?? error?.status,
      body: error?.body ?? error?.response?.data ?? error?.data,
      status: error?.status ?? error?.response?.status,
    };
    let brief = '';
    try { brief = JSON.stringify(detail).slice(0, 400); } catch { brief = String(detail.message); }
    diag(null, '[卡片] Markdown 发送失败: ' + brief);
    return { ok: false, form: 'none', error: brief };
  }
}

export default { sendCardMessage, toMarkdownCard, CARD_MSG_TYPE };
