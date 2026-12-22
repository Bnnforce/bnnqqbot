/**
 * transport/limiter — 按平台/会话令牌桶限速（跨平台通用）
 *
 * 为什么需要（多平台后必做）：
 *   · Telegram：每聊天约 1 msg/s、每群 20 msg/min、全局约 30 msg/s；
 *   · Discord：每路由 bucket + 全局约 50 req/s；
 *   · QQ：官方被动窗口 + 主动配额（已有 reply-limiter，这里不重复，只管通用令牌桶）；
 *   · 被 429 时按 retry_after 退避，不立刻重试（立刻重试会加重惩罚可能封 IP）。
 *
 * 令牌桶：短时突发允许 burst，长期受 rate 约束；按 key（platform:scope:targetId）与全局各一个桶。
 * 本模块纯内存、无外部依赖，可单测。
 */

export class TokenBucket {
  constructor(ratePerSec, burst) {
    this.rate = Math.max(0.001, Number(ratePerSec) || 1);
    this.cap = Math.max(1, Number(burst) || 1);
    this.tokens = this.cap;
    this.last = Date.now();
  }
  /** 取一个令牌，不够就等（返回等待毫秒数，实际等待在 acquire 里做） */
  take(nowMs = Date.now()) {
    const elapsed = Math.max(0, nowMs - this.last) / 1000;
    this.tokens = Math.min(this.cap, this.tokens + elapsed * this.rate);
    this.last = nowMs;
    if (this.tokens >= 1) { this.tokens -= 1; return 0; }
    return Math.ceil(((1 - this.tokens) / this.rate) * 1000);
  }
}

/** 默认限速表（可按平台覆盖；保守取值低于官方上限） */
export const DEFAULT_LIMITS = {
  default: { ratePerSec: 5, burst: 10 },
  telegram: { ratePerSec: 1, burst: 2 },
  onebot11: { ratePerSec: 5, burst: 10 },
  qq: { ratePerSec: 5, burst: 10 },
};

export function createLimiter({ limits = DEFAULT_LIMITS, perTarget = { ratePerSec: 1, burst: 2 }, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const globalBuckets = new Map();
  const targetBuckets = new Map();
  function cfgOf(platform) { return { ...DEFAULT_LIMITS.default, ...(limits[platform] || {}) }; }
  function bucketFor(map, key, rate, burst) {
    let b = map.get(key);
    if (!b) { b = new TokenBucket(rate, burst); map.set(key, b); }
    return b;
  }
  /**
   * 等待直到可以发送（返回实际等待毫秒；429 重试由调用方按 retry_after 传给 retryAfter）
   * @param {{platform?:string, key?:string, isRateLimit?:boolean, retryAfterMs?:number}} p
   */
  async function acquire({ platform = 'default', key = '', retryAfterMs = 0 } = {}) {
    let waited = 0;
    if (retryAfterMs > 0) {
      const ms = Math.min(Math.max(0, Number(retryAfterMs) || 0), 60_000);
      if (ms > 0) { await sleep(ms); waited += ms; }
    }
    const g = cfgOf(platform);
    const gb = bucketFor(globalBuckets, platform, g.ratePerSec, g.burst);
    const w1 = gb.take(now());
    if (w1 > 0) { await sleep(w1); waited += w1; gb.take(Date.now()); }
    if (key) {
      const tb = bucketFor(targetBuckets, String(key), perTarget.ratePerSec, perTarget.burst);
      const w2 = tb.take(now());
      if (w2 > 0) { await sleep(w2); waited += w2; tb.take(Date.now()); }
    }
    return waited;
  }
  function stats() {
    return { global: globalBuckets.size, targets: targetBuckets.size };
  }
  function reset() { globalBuckets.clear(); targetBuckets.clear(); }
  return { acquire, stats, reset };
}

export default { TokenBucket, createLimiter, DEFAULT_LIMITS };
