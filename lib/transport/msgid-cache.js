import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX_PER_TARGET = 10;
// 群消息被动回复窗口（官方 2026-12 版原文：60 分钟，每条最多 5 次；
// 开发者是该群群主/管理员时 50 次）。
// 注意：旧版 GitHub 文档写的是 5 分钟，已过时，别照抄。
const TTL_GROUP = 60 * 60 * 1000;
const TTL_C2C = 30 * 60 * 1000; // 私聊 30 分钟
const MAX_TARGETS = 200;
const EVENT_PREFIX = 'INTERACTION_CREATE:';
const cache = new Map();
/**
 * 机器人自己发出的消息的引用索引（ref_idx）。
 * 官方 wiki：message_reference.message_id 对机器人自己发的消息用发消息响应里的
 * ext_info.ref_idx（或群消息事件 msg_idx）。这张表只在进程内，按 target 存最近几条，
 * 供「用户引用机器人消息 → 机器人引用回敬」时反查。
 */
const SENT_KEY_MAX = 200;
const sentRefs = new Map(); // key = scope:targetId → [{ ref, text, at }]
const SENT_REF_TTL = 60 * 60 * 1000;
/**
 * 发出记录的持久化（跨重启保留）。
 *
 * 为什么必须落盘：引用反查是进程内缓存，DSH 一重启就全丢 ——
 * 重启前机器人发的消息，用户再引用时就判不出「引用的是机器人」，
 * 表现就是「只引用不 @ 完全没反应」。开发期一天重启好几次，必须持久化。
 *
 * 存 { version, entries: [{ key, ref, text, at }] }，最多 200 条 / 24 小时。
 */
const SENT_REF_FILE_MAX = 200;
const SENT_REF_PERSIST_TTL = 24 * 60 * 60 * 1000;
/** @type {string} */
let sentRefFile = '';
/** 写盘去抖定时器 */
let sentRefSaveTimer = null;

/**
 * 初始化持久化（插件启动时调用一次）。
 *
 * @param {string} file 状态文件绝对路径（建议 {dataRoot}/state/sent-refs.json）
 */
export function initSentRefStore(file) {
    sentRefFile = String(file || '');
    if (!sentRefFile) return;
    try {
        const raw = JSON.parse(readFileSync(sentRefFile, 'utf8'));
        const entries = Array.isArray(raw?.entries) ? raw.entries : [];
        const now = Date.now();
        for (const e of entries) {
            if (!e || !e.key || !e.ref) continue;
            if (now - Number(e.at || 0) > SENT_REF_PERSIST_TTL) continue;
            const list = sentRefs.get(String(e.key)) || [];
            const raw = String(e.text || '');
            list.push({ ref: String(e.ref), text: raw, norm: normText(raw), at: Number(e.at) || now });
            if (list.length > 20) list.shift();
            sentRefs.set(String(e.key), list);
        }
    } catch { /* 首次启动/文件损坏：从空开始 */ }
}

/** 落盘（去抖 1 秒，退出前由 flushSentRefStore 强制写）。 */
function scheduleSentRefSave() {
    if (!sentRefFile) return;
    if (sentRefSaveTimer) return;
    sentRefSaveTimer = setTimeout(() => {
        sentRefSaveTimer = null;
        flushSentRefStore();
    }, 1000);
    sentRefSaveTimer.unref?.();
}

/** 立即落盘（退出钩子/测试用）。 */
export function flushSentRefStore() {
    if (!sentRefFile) return { ok: false, error: '未初始化' };
    const now = Date.now();
    const entries = [];
    for (const [key, list] of sentRefs) {
        for (const item of list) {
            if (now - item.at > SENT_REF_PERSIST_TTL) continue;
            entries.push({ key, ref: item.ref, text: item.text, at: item.at });
        }
    }
    entries.sort((a, b) => a.at - b.at);
    const kept = entries.slice(-SENT_REF_FILE_MAX);
    try {
        mkdirSync(dirname(sentRefFile), { recursive: true });
        writeFileSync(sentRefFile, JSON.stringify({ version: 1, entries: kept }), 'utf8');
        return { ok: true, count: kept.length };
    } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}

/** 引用缓存规模（压测/诊断用：验证长跑不会无界增长）。 */
export function sentRefStats() {
    let entries = 0;
    for (const list of sentRefs.values()) entries += list.length;
    return { keys: sentRefs.size, entries };
}
export function cacheSentRef(scope, targetId, ref, text = '') {
    const r = String(ref || '').trim();
    if (!scope || !targetId || !r) return;
    const key = cacheKey(scope, targetId);
    const list = sentRefs.get(key) || [];
    const raw = String(text || '');
    list.push({ ref: r, text: raw, norm: normText(raw), at: Date.now() });
    if (list.length > 20) list.shift();
    sentRefs.set(key, list);
    if (sentRefs.size > SENT_KEY_MAX) {
        const oldest = sentRefs.keys().next().value;
        if (oldest !== undefined) sentRefs.delete(oldest);
    }
    scheduleSentRefSave();
}

/**
 * 正文归一：去 @ 标记、空白、常见引号，便于把用户引用里的正文和发出记录对上。
 *
 * @param {string} value
 * @returns {string}
 */
function normText(value) {
    return String(value || '')
        .replace(/<qqbot-at-user[^>]*\/?>/g, '')
        .replace(/<qqbot-at-everyone\s*\/?>/g, '')
        .replace(/<@!?[^>]+>/g, '')
        .replace(/[\s“”"'\u0060]+/g, '')
        .toLowerCase();
}

/**
 * 按正文反查：用户引用的这条内容，是不是我们发过的消息。
 *
 * 为什么要正文反查：用户侧引用事件里的 ref_msg_idx 与机器人发消息响应里的 ref_idx
 * 实测不是同一个值 —— 既判不出「引用的是机器人」，发出的 message_reference 也不渲染。
 * 正文是唯一稳定可比对的东西。
 *
 * @param {string} scope
 * @param {string} targetId
 * @param {string} text 被引用消息的正文（ctx.state.quote.text）
 * @returns {string} 命中的 ref_idx；没命中返回空串
 */
/**
 * 最近一条发出消息的 ref_idx（诊断/兜实用）。
 *
 * @param {string} scope
 * @param {string} targetId
 * @returns {string}
 */
export function latestSentRef(scope, targetId) {
    const list = sentRefs.get(cacheKey(scope, targetId));
    if (!list || list.length === 0) return '';
    const now = Date.now();
    for (let i = list.length - 1; i >= 0; i -= 1) {
        if (now - list[i].at <= SENT_REF_TTL) return list[i].ref;
    }
    return '';
}

export function findSentRefByText(scope, targetId, text) {
    const want = normText(text);
    if (!want) return '';
    const now = Date.now();
    const lists = scope && targetId
        ? [sentRefs.get(cacheKey(scope, targetId))].filter(Boolean)
        : [...sentRefs.values()];
    for (const list of lists) {
        for (let i = list.length - 1; i >= 0; i -= 1) {
            const item = list[i];
            if (now - item.at > SENT_REF_TTL) continue;
            const got = item.norm !== undefined ? item.norm : normText(item.text);
            if (!got) continue;
            if (got === want) return item.ref;
            // 引用侧可能被截断（平台只给前 200 字）或我们分条后只剩前半句：
            // 取公共前缀判断，至少 12 个字且几乎等长才算同一句。
            const n = Math.min(got.length, want.length);
            if (n < 12) continue;
            let k = 0;
            while (k < n && got[k] === want[k]) k += 1;
            if (k >= 12 && k >= n - 2) return item.ref;
        }
    }
    return '';
}
/** 反查：这个 refKey 是不是机器人自己发过的消息（返回 true 表示是） */
export function isBotSentRef(scope, targetId, ref) {
    const r = String(ref || '').trim();
    if (!r) return false;
    const now = Date.now();
    // 热路径（每条引用消息都查）：有明确 chat 时直接按 key 取，别扫全表。
    // 之前是 for..of sentRefs 全表遍历 + 每个 key 比较，长跑（200 个会话）时白扫。
    const lists = scope && targetId
        ? [sentRefs.get(cacheKey(scope, targetId))].filter(Boolean)
        : [...sentRefs.values()];
    for (const list of lists) {
        for (let i = list.length - 1; i >= 0; i -= 1) {
            const item = list[i];
            if (now - item.at > SENT_REF_TTL) continue;
            if (item.ref === r) return true;
        }
    }
    return false;
}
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