const MAX_PER_TARGET = 10;
// 群消息被动回复窗口（官方 2026-12 版原文：60 分钟，每条最多 5 次；
// 开发者是该群群主/管理员时 50 次）。
// 注意：旧版 GitHub 文档写的是 5 分钟，已过时，别照抄。
const TTL_GROUP = 60 * 60 * 1000;
const TTL_C2C = 30 * 60 * 1000; // 私聊 30 分钟
const MAX_TARGETS = 200;
const EVENT_PREFIX = 'INTERACTION_CREATE:';
const cache = new Map();
function cacheKey(scope, targetId) {
    return `${scope}:${targetId}`;
}
function push(scope, targetId, target) {
    if (!scope || !targetId || !target.id)
        return;
    const key = cacheKey(scope, targetId);
    const existing = cache.get(key);
    if (existing) {
        cache.delete(key);
        existing.push({ target, timestamp: Date.now() });
        if (existing.length > MAX_PER_TARGET)
            existing.shift();
        cache.set(key, existing);
        return;
    }
    cache.set(key, [{ target, timestamp: Date.now() }]);
    if (cache.size > MAX_TARGETS) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined)
            cache.delete(oldest);
    }
}
/** 记录普通消息 msgId */
export function cacheMsgId(scope, targetId, msgId) {
    if (!msgId)
        return;
    push(scope, targetId, { kind: 'msg', id: msgId });
}
/**
 * 记录互动事件的被动回复锚点。
 *
 * @param {string} eventId
 * @param {{raw?:boolean}} [opts]
 *   raw=true 表示传进来的已经是 SDK 处理好的 `ctx.eventId`
 *   （外层 packet id，或已经带 `INTERACTION_CREATE:` 前缀），**不能再拼一次**。
 *   不传 raw 则按旧行为拼前缀（兼容旧调用）。
 *
 * 踩坑记录：SDK 的 `InteractionContext.eventId` 注释写明
 *   "Outer packet `id`, or `INTERACTION_CREATE:{event.id}` when the packet has none"
 * 我们之前直接拿 `event.id` 拼前缀，多拼了一层，平台报「请求参数event_id无效」。
 */
export function cacheEventId(scope, targetId, eventId, opts = {}) {
    if (!eventId)
        return;
    const id = opts && opts.raw ? String(eventId) : `${EVENT_PREFIX}${eventId}`;
    push(scope, targetId, { kind: 'event', id });
}
/** 获取所有未过期的被动回复目标（按时间倒序，最新在前） */
export function getCachedReplyIds(scope, targetId) {
    const list = cache.get(cacheKey(scope, targetId));
    if (!list || list.length === 0)
        return [];
    const now = Date.now();
    const ttl = scope === 'group' ? TTL_GROUP : TTL_C2C;
    const result = [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
        if (now - list[i].timestamp < ttl) {
            result.push(list[i].target);
        }
    }
    return result;
}
//# sourceMappingURL=msgid-cache.js.map