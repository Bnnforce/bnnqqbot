/**
 * shared/author — 统一读取消息发送者
 *
 * SDK 1.0.6 起，消息事件的发送者信息归一化到 `msg.author`：
 *
 *   senderId / senderName / senderIsBot   ← **已标 @deprecated**
 *   author: { id, name?, avatar?, isBot? } ← 新规范
 *
 * 平台以后新增的发送者字段只会映射到 `author` 下，
 * 继续读扁平字段会在某次升级后静默变空。这里统一兜底。
 *
 * @module dsh-bnnqqbot/shared/author
 */

/**
 * 取发送者 id（openid）。
 *
 * @param {object} msg 归一化后的消息
 * @returns {string}
 */
export function authorId(msg) {
  const a = msg && msg.author;
  if (a && typeof a === 'object' && a.id) return String(a.id);
  return String((msg && msg.senderId) ?? '');
}

/**
 * 取发送者昵称。
 *
 * 昵称来源优先级：
 *   1. `author.name`（新规范）
 *   2. `senderName`（旧字段，兼容）
 *   3. 群内昵称 `member_nickname`（群消息才有）
 *
 * @param {object} msg
 * @returns {string}
 */
export function authorName(msg) {
  const a = msg && msg.author;
  if (a && typeof a === 'object' && a.name) return String(a.name);
  const flat = String((msg && msg.senderName) ?? '');
  if (flat) return flat;
  return String((msg && (msg.memberNickname ?? msg.member_nickname)) ?? '');
}

/**
 * 发送者头像（拿不到返回空串）。
 *
 * @param {object} msg
 * @returns {string}
 */
export function authorAvatar(msg) {
  const a = msg && msg.author;
  return a && typeof a === 'object' && a.avatar ? String(a.avatar) : '';
}

/**
 * 是否是机器人发的。
 *
 * @param {object} msg
 * @returns {boolean}
 */
export function authorIsBot(msg) {
  const a = msg && msg.author;
  if (a && typeof a === 'object' && typeof a.isBot === 'boolean') return a.isBot;
  return (msg && msg.senderIsBot) === true;
}

/**
 * 一次取全（避免调用方到处解构）。
 *
 * @param {object} msg
 * @returns {{id:string, name:string, avatar:string, isBot:boolean}}
 */
export function authorOf(msg) {
  return {
    id: authorId(msg),
    name: authorName(msg),
    avatar: authorAvatar(msg),
    isBot: authorIsBot(msg),
  };
}
