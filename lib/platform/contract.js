/**
 * platform/contract — 平台适配器契约（唯一真源）
 *
 * 每个平台（QQ 官方 / OneBot11 / Telegram / Satori / …）实现同一组方法 + 能力声明。
 * 契约是代码而不是文档：validateAdapter 会被自检调用，缺方法/非法能力直接判失败。
 */

/** 平台能力矩阵（按平台声明的布尔值；缺省一律 false） */
export const CAPABILITY_KEYS = [
  'markdown', 'card', 'keyboard', 'quote', 'mention', 'recall', 'mute',
  'voice', 'file', 'video', 'edit', 'thread', 'reaction', 'pin', 'passiveReply',
];

/** 适配器必须实现的方法（都可选实现但必须存在函数） */
export const REQUIRED_METHODS = ['start', 'stop', 'health', 'send', 'recall'];

export function normalizeCapabilities(raw = {}) {
  const out = {};
  for (const k of CAPABILITY_KEYS) out[k] = raw && raw[k] === true;
  return out;
}

/**
 * 校验一个适配器对象。
 * @returns {{ok:boolean, errors:string[], adapter?:object}}
 */
export function validateAdapter(adapter) {
  const errors = [];
  if (!adapter || typeof adapter !== 'object') return { ok: false, errors: ['adapter 不是对象'] };
  if (!adapter.id || typeof adapter.id !== 'string') errors.push('缺 id');
  if (!adapter.label || typeof adapter.label !== 'string') errors.push('缺 label');
  for (const m of REQUIRED_METHODS) {
    if (typeof adapter[m] !== 'function') errors.push('缺方法 ' + m);
  }
  if (adapter.capabilities && typeof adapter.capabilities === 'object') {
    for (const k of Object.keys(adapter.capabilities)) {
      if (!CAPABILITY_KEYS.includes(k)) errors.push('未知能力 ' + k);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, errors: [], adapter: { ...adapter, capabilities: normalizeCapabilities(adapter.capabilities) } };
}

/**
 * 统一入站消息结构（平台事件归一化后的唯一形态）
 *
 * attachments：入站富媒体（image/voice/video/file），形状与 QQ 附件一致
 * （content_type / filename / size / url），交给基础层统一的媒体下载管线。
 */
export function makeMessage({ platform, accountId, scope, peerId, threadId, senderId, senderName, parts, content, replyTo, messageId, ts, attachments, raw } = {}) {
  const errors = [];
  if (!platform) errors.push('缺 platform');
  if (!scope || !['group', 'private', 'channel'].includes(scope)) errors.push('scope 非法');
  if (!peerId) errors.push('缺 peerId');
  if (!senderId) errors.push('缺 senderId');
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    message: {
      platform: String(platform),
      accountId: String(accountId || ''),
      scope,
      peerId: String(peerId),
      threadId: threadId ? String(threadId) : '',
      senderId: String(senderId),
      senderName: String(senderName || ''),
      parts: Array.isArray(parts) ? parts.slice() : [],
      content: String(content || ''),
      replyTo: replyTo ? String(replyTo) : '',
      messageId: messageId ? String(messageId) : '',
      ts: Number(ts) || Date.now(),
      attachments: Array.isArray(attachments) ? attachments.slice() : [],
      raw: raw ?? null,
    },
  };
}

export default { CAPABILITY_KEYS, REQUIRED_METHODS, normalizeCapabilities, validateAdapter, makeMessage };
