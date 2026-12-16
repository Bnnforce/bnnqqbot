/**
 * transport/card-out — QQ 卡片发送（多种 msg_type，按实测可用性择优）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 实测结论（2026-12-16，/卡片测试 在真实群里跑出来的）
 *
 *   msg_type=3 (ark)      ✗  "消息发送失败，无 ark 模板权限"
 *                            → 机器人没开通 ark 模板，带「哔哩哔哩」角标那种做不了
 *   msg_type=4 (embed)    ✓  成功
 *   msg_type=8 (tuwen)    ✗  "图片转存失败，请重试"
 *                            → 原始封面 948KB 太大；压缩成 480x270 (28KB) 后应可过
 *   msg_type=2 (markdown) ✓  成功
 *
 * 所以发送顺序：**embed 优先**（实测最稳），tuwen 作为次选（封面压缩后可能也行），
 * 都失败才降级纯文本。
 *
 * ── embed 的字段形态 ─────────────────────────────────────────────────────
 * QQ embed 消息（msg_type=4）结构：
 *   { embed: { title, prompt, thumbnail: { url }, fields: [{ name, value }] } }
 * 群里渲染为一个带缩略图的卡片块，但没有「来源角标」（那是 ark 独有的）。
 *
 * @module dsh-bnnqqbot/transport/card-out
 */
import { resolveReplyTarget } from './reply-target.js';
import { diag } from './diag.js';

/** msg_type 常量（对齐官方 SDK 的 MsgType 枚举 + 我们用的 tuwen）。 */
export const CARD_MSG_TYPE = {
  TEXT: 0,
  MARKDOWN: 2,
  ARK: 3,
  EMBED: 4,
  MEDIA: 7,
  TUWEN: 8,
};

/**
 * 把卡片数据转成 embed 载荷。
 *
 * @param {object} card
 * @returns {object}
 */
function toEmbed(card) {
  const fields = [];
  if (card.description) fields.push({ name: '简介', value: String(card.description).slice(0, 100) });
  const embed = {
    title: String(card.title || '').slice(0, 100),
    prompt: String(card.description || card.title || '').slice(0, 100),
    ...(card.pic_url ? { thumbnail: { url: String(card.pic_url).slice(0, 1024) } } : {}),
    ...(fields.length > 0 ? { fields } : {}),
  };
  return embed;
}

/**
 * 把卡片数据转成 tuwen 载荷（msg_type=8）。
 *
 * @param {object} card
 * @returns {object}
 */
function toTuwen(card) {
  return {
    type: 'tuwen',
    content: {
      title: String(card.title || '').slice(0, 50),
      description: String(card.description ?? '').slice(0, 200),
      url: String(card.url || '').slice(0, 1024),
      audio_url: '',
      ...(card.pic_url ? { pic_url: String(card.pic_url).slice(0, 1024) } : {}),
    },
  };
}

/**
 * 发送一张卡片。按实测可用性依次尝试 embed → tuwen。
 *
 * @param {{bot:object, target:object, card:{title:string, description?:string, url:string, pic_url?:string}, limiter?:object, tag?:string}} p
 * @returns {Promise<{ok:boolean, form:'card'|'none', msgType?:number, error?:string}>}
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

  // 实测优先 embed（✓），tuwen 次选（封面压缩后可能可过）
  const attempts = [
    { msgType: CARD_MSG_TYPE.EMBED, extra: { embed: toEmbed(card) }, name: 'embed' },
    { msgType: CARD_MSG_TYPE.TUWEN, extra: { card: toTuwen(card) }, name: 'tuwen' },
  ];

  const errors = [];
  for (const a of attempts) {
    try {
      await bot.send({ target: sendTarget, msgType: a.msgType, extra: a.extra });
      diag(null, '[卡片] 发送成功 msg_type=' + a.msgType + ' (' + a.name + ') tag=' + tag);
      return { ok: true, form: 'card', msgType: a.msgType };
    } catch (error) {
      // 把 QQ 平台的真实拒绝原因完整报出来：
      // 只看 "send failed" 是查不出问题的。实测 ark 的失败原因就是
      // "无 ark 模板权限" —— 这种信息只有 body/code 里才有。
      const detail = {
        name: a.name,
        message: error instanceof Error ? error.message : String(error),
        code: error?.code ?? error?.errCode ?? error?.status,
        body: error?.body ?? error?.response?.data ?? error?.data,
        status: error?.status ?? error?.response?.status,
      };
      let brief = '';
      try { brief = JSON.stringify(detail).slice(0, 400); } catch { brief = String(detail.message); }
      errors.push(a.name + ': ' + brief);
      diag(null, '[卡片] msg_type=' + a.msgType + ' 失败: ' + brief);
    }
  }

  return { ok: false, form: 'none', error: errors.join(' | ').slice(0, 800) };
}

export default { sendCardMessage, CARD_MSG_TYPE };
