import { isBotSentRef, findSentRefByText } from '../transport/msgid-cache.js';
import { diag } from '../transport/diag.js';
/**
 * base/reply-style — 回复形态：@ 回敬 + 引用回敬
 *
 * 两件事：
 *   ① 群里被 @ 时，回复开头 @ 回去（纯文本 <qqbot-at-user> 官方新格式）。
 *   ② 用户引用了一条消息时，回复带上 `message_reference`（QQ 引用回敬）。
 *
 * 引用回敬的依据（官方 wiki，见 docs/wiki-live）：
 *   - `message_reference.message_id` 取被引用消息的引用索引：
 *       · 用户消息/被引用消息：从事件 message_scene.ext 的 `msg_idx` 或
 *         `msg_elements[].msg_idx`（SDK 事件里的 `message.msgIdx`）
 *       · 机器人自己发的消息：从发消息请求响应 `ext_info.ref_idx`（SDK 的
 *         `onMessageSent` 钩子 / 发送返回值里能拿到）
 *   - 只支持引用「机器人自己发送的消息」以及「用户 @ 机器人产生的消息」。
 *     引用别人的普通消息平台会拒绝（400 类错误），所以只对「引用的是机器人消息」
 *     或「引用的是 @ 机器人的消息」启用。
 *   - 引用回复会触发一条新的消息事件（平台行为），机器人回声由 messageFilter 挡掉。
 *
 * 引用指数缓存：quote-index-cache（按 scope+targetId 保留最近几条）。
 *
 * @module dsh-bnnqqbot/base/reply-style
 */

/**
 * 造 @ 片段。
 *
 * **官方规范**（wiki `trans/text-chain.md` 原文）：
 *   `<@userid>` **即将弃用**，统一用 `<qqbot-at-user id="" />`；
 *   @全体成员 用 `<qqbot-at-everyone />`（旧写法 `@everyone` 同样弃用）。
 *
 * 但纯文本消息对旧写法的兼容性在部分客户端版本上更好，
 * 所以留 `style` 开关：默认新格式，出问题可切 `legacy`。
 *
 * @param {string} openid
 * @param {'text'|'markdown'} format  兼容旧调用，新格式两种都能用
 * @param {'new'|'legacy'} [style]
 */
export function atTag(openid, format = 'text', style = 'new') {
  const id = String(openid ?? '').trim();
  if (!id) return '';
  if (style === 'legacy') {
    return format === 'markdown' ? '<qqbot-at-user id="' + id + '" />' : '<@' + id + '>';
  }
  // 新格式：纯文本与 markdown 通用
  return '<qqbot-at-user id="' + id + '" />';
}

/**
 * 本轮是否被 @ 了。
 *
 * @param {{rawEventType?:string, mentions?:Array, content?:string}} message
 */
export function wasMentioned(message) {
  // ① GROUP_AT_MESSAGE_CREATE 事件本身就是「群成员 @ 了机器人」
  if (String(message?.rawEventType ?? '') === 'GROUP_AT_MESSAGE_CREATE') return true;
  // ② mentions 里标了 is_you
  const mentions = message?.mentions;
  if (Array.isArray(mentions) && mentions.some((m) => m && m.is_you === true)) return true;
  // ③ 兜底：内容里带 @ 标记
  return /<@!?[^>]+>|<qqbot-at-user/.test(String(message?.content ?? ''));
}

/**
 * 计算回复形态。
 *
 * @param {{message?:object, senderId?:string, config?:object}} p
 * @returns {{mentionPrefix:string, shouldMention:boolean}}
 */
/**
 * 算一条回复的样式（主要是 @ 前缀）。
 *
 * @param {{message?:object, senderId?:string, config?:object, force?:boolean}} p
 *   force=true 时无论有没有被 @ 都加 @（斜杠命令走这条 ——
 *   用户主动发命令，回复不 @ 的话群里人多分不清是回谁）
 */
export function replyStyleOf({ message, senderId, config = {}, force = false, quoteState = null, messageId = '' } = {}) {
  const format = config.replyFormat === 'markdown' ? 'markdown' : 'text';
  const sender = String(senderId ?? '').trim();
  const mentioned = wasMentioned(message);
  // atStyle 默认 new（官方推荐格式）；出兼容问题可切 legacy
  const style = config.atStyle === 'legacy' ? 'legacy' : 'new';
  const wantMention = config.mentionReply !== false && sender && (force || mentioned);
  // @ 后面**不加换行**，由发送层按消息类型决定：
  //   · 卡片（带 keyboard，走 markdown）→ 必须换行，否则 ### 标题渲染不出来
  //   · 普通文本 → 同一行，`@你 你好` 才是正常聊天
  const mentionPrefix = wantMention ? atTag(sender, format, style) : '';

  // ── 引用回敬 ──
  //
  // 官方（v2 消息 API · MessageReference）：message_id 取值
  //   · 非机器人发的消息：事件 MessageScene.ext 的 msg_idx（REFIDX_…）
  //   · 机器人自己发的消息：发送响应 ext_info.ref_idx
  //
  // 真机结论（2026-12-18 三条形态对比）：
  //   · 引用**本条消息**（被动锚点 = 被引用消息）+ 正文不带 @ → 稳定渲染引用块；
  //   · 引用机器人更早的消息（引用目标 ≠ 锚点）→ 平台接受但不渲染；
  //   · 带 @ 标记 + 引用 → 也不渲染。
  // 所以主路径就是「回复谁就引用谁」：message_id = 本条消息的 msg_idx，同时不拼 @。
  // 本条没有 msg_idx（老版本事件/主动消息）时退回「引用机器人自己发过的消息」。
  let quoteRefId = '';
  let quoteWhy = 'none';
  const scope = String(message?.kind === 'group' ? 'group' : (message?.kind === 'c2c' ? 'c2c' : ''));
  const targetId = String(message?.groupOpenid ?? message?.groupId ?? message?.senderId ?? '');
  const inboundIdx = String(message?.msgIdx ?? '').trim();
  const addressed = Boolean(force || mentioned);

  if (config.quoteReply !== false) {
    try {
      const q = quoteState && typeof quoteState === 'object' ? quoteState : null;
      const fromQuote = q && q.refKey ? String(q.refKey).trim() : '';
      if (inboundIdx && scope) {
        // ★ 真机验证过的形态（2026-12-18 /qdebug A/B/C 三条全部渲染引用）：
        //   引用**本条消息**（被动锚点 = 被引用消息），message_id = 这条的 msg_idx，
        //   正文不带 @ 标记 —— 引用块已经表达了「在回谁」，叠 @ 会让引用不渲染。
        //   群聊 / 单聊都适用（官方示例同样是「回复并引用当前事件」）。
        quoteRefId = inboundIdx;
        quoteWhy = 'inbound';
      } else if (fromQuote) {
        const entry = q.entry || null;
        const entryIsBot = Boolean(entry && (entry.isBot === true || entry.senderId === config.appId));
        const isBotRef = Boolean(scope && targetId && isBotSentRef(scope, targetId, fromQuote));
        if (entryIsBot || isBotRef) {
          quoteRefId = fromQuote;
          quoteWhy = entryIsBot ? 'quoted-bot:store' : 'quoted-bot:sent-cache';
        } else {
          // 用户侧 ref_msg_idx 与机器人发出响应的 ref_idx 实测对不上：
          // 用被引用正文反查我们发过的消息，命中就用那条的 ref_idx。
          const byText = findSentRefByText(scope, targetId, q?.text);
          if (byText) {
            quoteRefId = byText;
            quoteWhy = 'quoted-bot:text-match';
          }
        }
      }
    } catch { /* 引用解析失败不影响 @ 回敬 */ }
  } else if (quoteRefId) {
    quoteWhy = 'disabled';
    quoteRefId = '';
  }

  // 带引用时不拼 @ 前缀 —— 真机（2026-12-18 13:36）确认：带 message_reference 的消息里
  // `<qqbot-at-user id="…" />` 不会被解析，会**原样显示成文本**。
  // 引用块本身已经指明在回谁，所以两者选引用；不带引用的回复照常 @ 回敬。
  const finalMention = quoteRefId ? '' : mentionPrefix;
  // 只记「涉及引用」的消息：普通消息每条都记会让文档日志白白写一行（群消息量大）。
  // 涉及引用但没有生成引用（why=none）同样要记 —— 那正是排查「引用不生效」的入口。
  const quoted = Boolean(quoteState && quoteState.refKey);
  if (quoted || quoteRefId) {
    diag('quote-style', {
      why: quoteWhy,
      scope,
      addressed,
      inboundLen: inboundIdx.length,
      refLen: quoteRefId.length,
      mentionLen: finalMention.length,
    });
  }

  return {
    mentionPrefix: finalMention,
    shouldMention: finalMention !== '',
    quoteMessageId: quoteRefId,
    ...(quoteRefId ? { messageReference: { message_id: quoteRefId } } : {}),
  };
}

/**
 * 把 @ 前缀拼到正文（只拼一次）。
 *
 * @param {string} text
 * @param {string} prefix
 */
export function applyMention(text, prefix) {
  const body = String(text ?? '');
  if (!prefix) return body;
  if (body.startsWith(prefix)) return body;
  // prefix 自带换行时不再补空格：
  // markdown 的 `#` 标题、`**` 加粗等必须在行首才渲染，
  // 直接拼成 `<@xxx> ### 标题` 会让 ### 变成字面文本（实测过）。
  if (/\n$/.test(prefix)) return prefix + body;
  return prefix + ' ' + body;
}
