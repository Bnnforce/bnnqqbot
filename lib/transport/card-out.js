/**
 * transport/card-out — QQ 卡片发送（实测 2026-12-16 真实群）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 实测结论（/卡片测试 逐条跑出来的，不是文档推测）
 *
 *   ✗ ark template=1  (主动)  → 无 ark 模板权限     模板 1 不在白名单
 *   ✓ ark template=23 (主动)  → 成功                 主动 ARK 默认开放
 *   ✗ ark template=23 (被动)  → 无 ark 模板权限     被动 ARK 需申请权限
 *   ✗ tuwen (msg_type=8)      → 图片转存失败         8 不在官方发送列表
 *   ✓ markdown (msg_type=2)   → 成功（但图需真实可访问）
 *   ✗ embed (msg_type=4)      → API ok 但群里不显示   群聊不支持
 *   ✗ ark template=1/23 被动  → 无 ark 模板权限
 *
 * ── 关键 ─────────────────────────────────────────────────────────────────
 * 官方 wiki（archive/wiki-github-stale-20261212 ark.md）原文：
 *   「主动消息 ARK：默认开放可用。
 *     被动消息 ARK：达到准入条件的开发者，向平台运营申请后获得权限。」
 *
 * 所以发 ark 必须**主动**（不带 msgId/eventId）。这解释了为什么之前
 * 一直失败 —— 我们发卡片时带了被动锚点（msgId），撞上了权限墙。
 *
 * ── 模板 23（链接+文本列表）───────────────────────────────────────────────
 *   kv: [
 *     { key: '#DESC#', value: 描述 },
 *     { key: '#PROMPT#', value: 提示 },
 *     { key: '#LIST#', obj: [ { obj_kv: [ {key:'desc',value:...}, {key:'link',value:...} ] } ] }
 *   ]
 *   注意：#LIST# 是 obj 数组，不是纯字符串。之前传 #TITLE#/#PIC# 都是错的。
 *
 * ── 代价 ─────────────────────────────────────────────────────────────────
 * 主动消息有每日限额（QQ 平台对机器人主动消息有配额）。所以：
 *   ① 优先 ark 主动（带角标的卡片形态）
 *   ② 额度用尽/失败 → 降级 markdown（被动锚点，不受主动配额限制）
 *   ③ markdown 也失败 → 降级纯文本
 *
 * @module dsh-bnnqqbot/transport/card-out
 */
import { resolveReplyTarget } from './reply-target.js';
import { diag } from './diag.js';

/** msg_type 常量。 */
export const CARD_MSG_TYPE = {
  TEXT: 0,
  MARKDOWN: 2,
  ARK: 3,
  EMBED: 4,
  MEDIA: 7,
  TUWEN: 8,
};

/**
 * 可用的 ark 模板（实测 23 号可用；1 号不在白名单）。
 * 若以后申请到其它模板，往这里加。
 */
const ARK_TEMPLATE_ID = 23;

/** 封面在 markdown 里的显示尺寸。 */
const COVER_W = 480;
const COVER_H = 270;

/**
 * 把卡片数据转成 ark 载荷（template 23 链接+文本列表）。
 *
 * 23 号模板只有 3 个变量：#DESC# / #PROMPT# / #LIST#(obj 数组)。
 * 没有图片槽位 —— 这是实测唯一能用的模板，所以卡片封面只能走 markdown 降级路径。
 *
 * @param {object} card
 * @returns {object}
 */
function toArk(card) {
  const title = String(card.title || '').trim();
  const desc = String(card.description || '').trim();
  const url = String(card.url || '').trim();
  const list = [];
  if (title) list.push({ obj_kv: [{ key: 'desc', value: title.slice(0, 80) }] });
  if (desc) list.push({ obj_kv: [{ key: 'desc', value: desc.slice(0, 120) }] });
  if (url) list.push({ obj_kv: [{ key: 'desc', value: '查看视频' }, { key: 'link', value: url.slice(0, 1024) }] });

  return {
    template_id: ARK_TEMPLATE_ID,
    kv: [
      { key: '#DESC#', value: (title || 'B站视频').slice(0, 80) },
      { key: '#PROMPT#', value: '来自 B站' },
      { key: '#LIST#', obj: list },
    ],
  };
}

/**
 * 把卡片数据转成 tuwen 载荷（msg_type=8 图文卡，带「哔哩哔哩」来源角标）。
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
 * 把卡片数据转成 Markdown 富卡片文本（降级路径，带封面）。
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

  // 官方语法：![alt #宽px #高px](url) —— 尺寸必须写在 alt 里
  if (pic) lines.push('![' + (title ? '封面' : '') + ' #' + COVER_W + 'px #' + COVER_H + 'px](' + pic + ')');
  if (title && url) lines.push('**[' + title + '](' + url + ')**');
  else if (title) lines.push('**' + title + '**');
  else if (url) lines.push(url);
  if (desc) lines.push(desc);
  return lines.join(String.fromCharCode(10));
}

/**
 * 发送一张卡片。
 *
 * 顺序：ark 主动（模板 23，带「哔哩哔哩」角标的卡片形态）
 *       → markdown 被动（带封面，不受主动配额限制）
 *       → 纯文本
 *
 * @param {{bot:object, target:object, card:object, limiter?:object, tag?:string}} p
 * @returns {Promise<{ok:boolean, form:'card'|'text'|'none', msgType?:number, markdown?:string, error?:string}>}
 */
export async function sendCardMessage({ bot, target, card, limiter, tag = 'card' } = {}) {
  if (!bot || !target || !card || !card.title || !card.url) {
    return { ok: false, form: 'none', error: '缺少卡片参数或目标' };
  }
  if (typeof bot.send !== 'function') {
    return { ok: false, form: 'none', error: 'bot.send 不可用' };
  }

  /* ── ① tuwen 图文卡（msg_type=8）——
   *
   * ⚠️ 2026-12-16 实测确认：这是**唯一能发「哔哩哔哩」来源角标卡片**的形态。
   *    之前一直报「图片转存失败」，根因是封面用了 404 的假 URL（我测试时写死的）。
   *    换成真实可访问的封面 + B站 CDN 压缩（@480w_270h_1c.jpg）后立刻成功。
   *
   *    而且 tuwen 走**被动回复**（带 msgId），不吃主动消息的每日配额。
   */
  const resolved0 = limiter && typeof limiter.checkLimit === 'function'
    ? resolveReplyTarget(target, limiter, true)
    : target;
  const passiveTarget = {
    scope: resolved0.scope,
    targetId: resolved0.targetId,
    ...(resolved0.msgId ? { msgId: resolved0.msgId } : {}),
    ...(resolved0.eventId ? { eventId: resolved0.eventId } : {}),
  };
  try {
    await bot.send({
      target: passiveTarget,
      msgType: CARD_MSG_TYPE.TUWEN,
      extra: { card: toTuwen(card) },
    });
    diag('card.send.ok', { form: 'tuwen', msgType: CARD_MSG_TYPE.TUWEN, tag });
    return { ok: true, form: 'card', msgType: CARD_MSG_TYPE.TUWEN };
  } catch (error) {
    const brief = briefErr(error);
    diag('card.send.fail', { form: 'tuwen', error: brief });

    /* tuwen 重试：改用「主动」发送（不带 msgId）。
     *
     * 为什么：被动回复锚点（msgId）有 5 分钟有效期。roam 是 promptAgent
     * 触发的回合 —— 那一刻的 msgId 可能早已过期（或压根没有），
     * QQ 会拒绝被动回复。此时用主动发送再试一次往往能成。
     */
    try {
      await bot.send({
        target: { scope: target.scope, targetId: target.targetId },
        msgType: CARD_MSG_TYPE.TUWEN,
        extra: { card: toTuwen(card) },
      });
      diag('card.send.ok', { form: 'tuwen', msgType: CARD_MSG_TYPE.TUWEN, tag, retry: 'proactive' });
      return { ok: true, form: 'card', msgType: CARD_MSG_TYPE.TUWEN };
    } catch (error2) {
      diag('card.send.fail', { form: 'tuwen', retry: 'proactive', error: briefErr(error2) });
    }
  }

  /* ── ② ark 主动（template 23，不吃权限墙：主动 ARK 默认开放）──
   *
   * 官方 wiki：主动消息 ARK 默认开放；被动 ARK 要申请。
   * 所以这里**不带 msgId**。
   */
  try {
    await bot.send({
      target: { scope: target.scope, targetId: target.targetId },
      msgType: CARD_MSG_TYPE.ARK,
      extra: { ark: toArk(card) },
    });
    diag('card.send.ok', { form: 'ark', msgType: CARD_MSG_TYPE.ARK, template: ARK_TEMPLATE_ID, tag });
    return { ok: true, form: 'card', msgType: CARD_MSG_TYPE.ARK };
  } catch (error) {
    diag('card.send.fail', { form: 'ark', error: briefErr(error) });
  }

  /* ── ② markdown 被动（带封面，不受主动配额限制）── */
  const markdown = toMarkdownCard(card);
  try {
    await bot.send({
      target: passiveTarget,
      msgType: CARD_MSG_TYPE.MARKDOWN,
      markdown: { content: markdown },
    });
    diag('card.send.ok', { form: 'markdown', msgType: CARD_MSG_TYPE.MARKDOWN, tag, bytes: Buffer.byteLength(markdown, 'utf8') });
    return { ok: true, form: 'card', msgType: CARD_MSG_TYPE.MARKDOWN, markdown };
  } catch (error) {
    const brief = briefErr(error);
    diag('card.send.fail', { form: 'markdown', error: brief });
    return { ok: false, form: 'none', error: brief };
  }
}

/** 把错误压成能看懂的一行（QQ 的拒绝原因在 code/body/status 里）。 */
function briefErr(error) {
  const detail = {
    message: error instanceof Error ? error.message : String(error),
    code: error?.code ?? error?.errCode ?? error?.status,
    body: error?.body ?? error?.response?.data ?? error?.data,
  };
  try { return JSON.stringify(detail).slice(0, 400); }
  catch { return String(detail.message).slice(0, 200); }
}

export default { sendCardMessage, toMarkdownCard, toArk, CARD_MSG_TYPE, ARK_TEMPLATE_ID };
