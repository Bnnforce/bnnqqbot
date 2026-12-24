/**
 * play-guess/lib/guess — 猜数字纯函数。
 *
 * 规则：1-100 整数，7 次机会；猜中按「剩余机会 ×2」发积分（下限 2，每日奖励上限 30）。
 */
export const MIN_NUM = 1;
export const MAX_NUM = 100;
export const MAX_ATTEMPTS = 7;
export const STALE_MS = 10 * 60 * 1000;
export const REWARD_DAILY_CAP = 30;

/** 生成答案（1-100）；rand 可注入便于测试 */
export function pickSecret(rand = Math.random) {
  const r = Number(rand());
  const f = Number.isFinite(r) ? Math.min(Math.max(r, 0), 0.999999999) : 0;
  return Math.floor(f * (MAX_NUM - MIN_NUM + 1)) + MIN_NUM;
}

/** 判定一次猜测：win / tooHigh（猜大了）/ tooLow（猜小了）/ invalid */
export function judgeGuess(secret, raw) {
  const g = Number(raw);
  if (!Number.isInteger(g) || g < MIN_NUM || g > MAX_NUM) return { kind: 'invalid' };
  const s = Number(secret);
  if (g === s) return { kind: 'win' };
  return { kind: g > s ? 'tooHigh' : 'tooLow' };
}

/** 猜中奖励：剩余机会 ×2，至少 2；上限 100 */
export function rewardFor(attemptsLeft) {
  const n = Math.max(0, Math.floor(Number(attemptsLeft) || 0));
  return Math.min(100, Math.max(2, n * 2));
}
