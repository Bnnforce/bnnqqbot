/**
 * transport/card-out — 官方图文卡片（msg_type=8）发送
 *
 * 官方协议（docs/wiki-live/.../v2_groups_group_openid_messages.post.md）：
 *   { msg_type: 8, card: { type:"tuwen", content: { title≤50, description≤200, url(https≤1024), pic_url(https≤1024) } } }
 * SDK 的 bot.send() 只自动识别 markdown/ark/embed/media，msg_type=8 必须显式传；
 * card 不在 SendMessageOptions 的强类型里，用 extra 透传（SDK 把 extra 合并进 body）。
 *
 * 卡片失败时返回 {ok:false}，由调用方决定降级文案；不在这里偷偷发文字。
 */
import { resolveReplyTarget } from './reply-target.js';

/**
 * 发送图文卡片。
 *
 * @param {{bot:object, target:object, card:{title:string, description?:string, url:string, pic_url?:string}, limiter?:object, tag?:string}} p
 * @returns {Promise<{ok:boolean, form:'card', error?:string}>}
 */
export async function sendCardMessage({ bot, target, card, limiter, tag = 'card' } = {}) {
  if (!bot || !target || !card || !card.title || !card.url) {
    return { ok: false, form: 'card', error: '缺少卡片参数或目标' };
  }
  if (typeof bot.send !== 'function') {
    return { ok: false, form: 'card', error: 'bot.send 不可用' };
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
  try {
    await bot.send({
      target: sendTarget,
      msgType: 8,
      extra: {
        card: {
          type: 'tuwen',
          content: {
            title: String(card.title).slice(0, 50),
            description: String(card.description ?? '').slice(0, 200),
            url: String(card.url).slice(0, 1024),
            audio_url: '',
            ...(card.pic_url ? { pic_url: String(card.pic_url).slice(0, 1024) } : {}),
          },
        },
      },
    });
    return { ok: true, form: 'card' };
  } catch (error) {
    return { ok: false, form: 'card', error: error instanceof Error ? error.message : String(error) };
  }
}

export default { sendCardMessage };
