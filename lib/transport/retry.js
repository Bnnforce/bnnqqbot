/**
 * transport/retry — 出站发送的「只重试频控」策略
 *
 * 为什么只重试频控（40034100 / HTTP 429）：
 *   频控是**确定没发出去**的失败，重试安全；
 *   超时 / 连接重置 / 5xx 是「不确定发没发出去」，重试会造成重复消息 ——
 *   群里出现两条一样的回复比少一条更难解释，所以那类失败不重试，直接走错误提示。
 *
 * 退避 700ms → 2000ms，共最多 3 次尝试；仍失败交给调用方决定怎么告诉用户。
 *
 * @module dsh-bnnqqbot/transport/retry
 */
import { diag } from './diag.js';

/** 频控类错误码（平台业务码 + HTTP 状态） */
const RATE_LIMIT_CODES = new Set([40034100, 429]);

/** 默认退避（毫秒）：第一次失败后等 700ms，第二次失败后等 2000ms */
export const RETRY_DELAYS_MS = [700, 2000];

/**
 * 判断错误是不是「确定没发出去」的频控失败。
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isRateLimitError(error) {
  if (!error || typeof error !== 'object') {
    return /限流|频繁|rate.?limit|too many requests/i.test(String(error ?? ''));
  }
  const code = Number(error.code ?? error.errCode ?? error.status ?? error.httpStatus);
  if (RATE_LIMIT_CODES.has(code)) return true;
  const text = [error.message, error.name, error.cause?.message, error.cause?.code].filter(Boolean).join(' ');
  return /限流|频繁|rate.?limit|too many requests/i.test(text);
}

/**
 * 频控自动重试。
 *
 * @param {Function} fn 真正发送（**必须**是幂等安全的位置：频控失败时消息未发出）
 * @param {{tag?:string, delays?:number[], sleep?:Function, onRetry?:Function}} [opts]
 * @returns {Promise<any>}
 */
export async function withRateLimitRetry(fn, opts = {}) {
  const delays = Array.isArray(opts.delays) ? opts.delays : RETRY_DELAYS_MS;
  const sleep = typeof opts.sleep === 'function' ? opts.sleep : (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      const canRetry = attempt < delays.length && isRateLimitError(error);
      if (!canRetry) throw error;
      const wait = delays[attempt];
      attempt += 1;
      diag('send.rate-limit-retry', { tag: opts.tag ?? '', attempt, wait });
      opts.onRetry?.(error, attempt);
      await sleep(wait);
    }
  }
}

/**
 * 统一失败分类：可重试（网络/429/5xx）vs 永久（403/blocked/参数错误）vs 未知。
 * 用于出站队列的重试决策与告警：永久失败不该重试（重试只会刷日志/重复发）。
 */
export function classifySendError(error) {
  if (!error) return 'unknown';
  const status = Number(error.status ?? error.httpStatus ?? error.code ?? error.errCode);
  const text = [error.message, error.name, error.cause?.message, error.cause?.code].filter(Boolean).join(' ');
  const code = String(error.code ?? error.errCode ?? '');
  // 永久：无权限/被拉黑/被屏蔽/参数错/不存在的目标
  if (status === 403 || status === 400 || status === 404 || /blocked|forbidden|not.?found|invalid|bad.?request|被拉黑|无权限|参数/i.test(text) || code === '403' || code === '400' || code === '404') return 'permanent';
  // 可重试：频控/5xx/网络/超时
  if (isRateLimitError(error) || (status >= 500 && status < 600) || /timeout|timed out|ECONN|ETIMEDOUT|ENOTFOUND|socket|network|reset/i.test(text)) return 'retriable';
  return 'unknown';
}

export default { isRateLimitError, withRateLimitRetry, classifySendError, RETRY_DELAYS_MS };
