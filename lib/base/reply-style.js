/**
 * base/reply-style — 回复形态：@ 回敬
 *
 * 只做一件事：群里被 @ 时，回复开头 @ 回去。
 *
 * **引用回敬已移除**（2026-12-12）：QQ 的 `message_reference` 需要「被引用消息的 id」，
 * 但 SDK 拿不到——机器人自己发的消息不进 quoteRef 的 store，`msg_elements` 里只有
 * `msg_idx`（序号）没有 messageId。试过自建发出缓存按内容反查，仍不稳定，放弃。
 * 保留 @ 回敬：纯文本 `<@member_openid>` 已实测生效。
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
export function replyStyleOf({ message, senderId, config = {}, force = false } = {}) {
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
  return { mentionPrefix, shouldMention: mentionPrefix !== '' };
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
