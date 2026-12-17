import { isBotSentRef } from '../transport/msgid-cache.js';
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
  // quoteState = ctx.state.quote（SDK quoteRef 解析结果）：
  //   { refKey, source, text, entry? }，refKey 就是被引用消息的引用索引（msg_idx）
  // 引用机器人自己发的消息 / 用户 @ 机器人产生的消息时，回复带 message_reference。
  // 只对 group/c2c 的正文消息启用（卡片/媒体走别的发送路径，不支持/不需要）。
  let quoteRefId = '';
  try {
    const q = quoteState && typeof quoteState === 'object' ? quoteState : null;
    const fromQuote = q && q.refKey ? String(q.refKey).trim() : '';
    if (fromQuote) {
      const entryIsBot = q.entry && (q.entry.isBot === true || q.entry.senderId === config.appId);
      const isAtBot = Boolean(force || mentioned);
      // 机器人自己发的消息不会被 quoteRef 的 store 记录（它只记录收到的消息），
      // 所以用我们自己发消息时缓存的 ref_idx 反查。
      const scope = String(message?.kind === 'group' ? 'group' : (message?.kind === 'c2c' ? 'c2c' : ''));
      const targetId = String(message?.groupOpenid ?? message?.groupId ?? message?.senderId ?? '');
      const isBotRef = Boolean(fromQuote && scope && targetId && isBotSentRef(scope, targetId, fromQuote));
      // 引用机器人消息（entry.isBot / senderId / 发出缓存反查）或引用 @ 机器人的消息（isAtBot）
      // 才允许引用回敬；引用普通成员消息平台不支持，跳过（保持普通回复）。
      if (entryIsBot || isBotRef || isAtBot) quoteRefId = fromQuote;
    }
  } catch { /* 引用解析失败不影响 @ 回敬 */ }

  // 配置开关：引用回敬默认开启（quoteReply=true），可关
  if (config.quoteReply === false) quoteRefId = '';

  return {
    mentionPrefix,
    shouldMention: mentionPrefix !== '',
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
