/**
 * base/trace — 统一追踪上下文（traceId / eventId）
 *
 * 一条消息从入站 → 门控 → agent → 出站 → 发送结果，所有 diag 都带同一个 traceId，
 * 排查时一次 grep 就能把全链路串起来。
 *
 * 用 AsyncLocalStorage（Node 内置）实现隐式传播：业务代码不用逐层传参。
 * 测试进程里同样可用，无副作用。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

const als = new AsyncLocalStorage();

/** 生成 12 位十六进制 traceId（时间+随机，够定位且不泄露任何内容） */
export function newTraceId() {
  return (Date.now().toString(36).slice(-5) + randomBytes(4).toString('hex')).slice(0, 12);
}

/** 当前上下文（没有则 null） */
export function currentTrace() {
  return als.getStore() ?? null;
}

/** 当前 traceId（没有则空串） */
export function currentTraceId() {
  const s = als.getStore();
  return s && s.traceId ? String(s.traceId) : '';
}

/**
 * 在 trace 上下文里执行函数。
 * @template T
 * @param {{traceId?:string, eventId?:string, platform?:string, scope?:string}} seed
 * @param {() => T} fn
 * @returns {T}
 */
export function runWithTrace(seed, fn) {
  const s = seed && typeof seed === 'object' ? seed : {};
  const store = {
    traceId: String(s.traceId || newTraceId()),
    eventId: s.eventId ? String(s.eventId) : '',
    platform: s.platform ? String(s.platform) : 'qq',
    scope: s.scope ? String(s.scope) : '',
  };
  return als.run(store, fn);
}

/** 给当前上下文补字段（不可变地替换 store 对象） */
export function annotateTrace(patch) {
  const cur = als.getStore();
  if (!cur) return null;
  const next = { ...cur, ...(patch || {}) };
  als.enterWith(next);
  return next;
}

export default { newTraceId, currentTrace, currentTraceId, runWithTrace, annotateTrace };
