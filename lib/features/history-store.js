/**
 * 群历史存储共享模块
 *
 * historyBuffer 中间件需要一个跨调用可访问的 HistoryStore 实例，
 * 以便在回复完成后清空某群的历史缓存（避免下次 @ 时重复组包）。
 */
import { MemoryHistoryStore } from '@tencent-connect/qqbot-nodejs';
/** 最多保留多少个群的历史（L7：SDK 的 MemoryHistoryStore 没有淘汰，群数多时只增不减） */
const MAX_GROUPS = 200;
/** 保留多久没被访问的群历史（ms） */
const IDLE_MS = 24 * 3600_000;
let _store = null;
/** 群 key → 最近访问时间（LRU/TTL 淘汰用） */
const _touched = new Map();
/**
 * 有界的群历史存储包装器。
 *
 * SDK 的 MemoryHistoryStore 只在「被 @ 后 clear」时清空某群，群 Map 本身无上限。
 * 这里在外面套一层：记录每个群最近访问时间，超过 MAX_GROUPS 或 IDLE_MS 的群清掉。
 * 清掉的历史只影响「被 @ 时附带的上下文」，下次消息会重新累积，不影响正确性。
 */
function wrapBounded(inner) {
    const touch = (key) => {
        _touched.delete(key);
        _touched.set(key, Date.now());
        if (_touched.size <= MAX_GROUPS) return;
        const now = Date.now();
        for (const [k, at] of _touched) {
            if (_touched.size <= MAX_GROUPS) break;
            if (now - at > IDLE_MS || _touched.size > MAX_GROUPS) {
                _touched.delete(k);
                try { inner.clear?.(k); } catch { /* 忽略 */ }
            }
        }
    };
    return {
        append(groupKey, entry, limit) {
            touch(groupKey);
            return inner.append(groupKey, entry, limit);
        },
        list(groupKey, limit) {
            touch(groupKey);
            return inner.list(groupKey, limit);
        },
        clear(groupKey) {
            _touched.delete(groupKey);
            return inner.clear?.(groupKey);
        },
        /** 当前保留的群数（诊断/测试用） */
        size() {
            return _touched.size;
        },
    };
}
/** 获取共享历史存储（单例） */
export function getHistoryStore() {
    if (!_store)
        _store = wrapBounded(new MemoryHistoryStore());
    return _store;
}
/** 用 appId 前缀隔离群历史（单账号下等价于 groupOpenid，保留多账号扩展） */
export function historyGroupKey(appId, groupId) {
    return `${appId}:${groupId}`;
}
/** 清空群历史（回复后调用，避免下次 @ 时重复组包） */
export function clearGroupHistory(appId, groupId) {
    _store?.clear?.(historyGroupKey(appId, groupId));
}
//# sourceMappingURL=history-store.js.map