/**
 * play-chest/lib/chest — 每日宝箱纯函数。
 *
 * 奖励由「当天日期 + openid」决定：同一天重复打开是同一个值（幂等可验证），
 * 跨天自然变化。范围 5-20 分，走基础层账本 dailyCap 30 的 chest 桶兜底。
 */
export const CHEST_MIN = 5;
export const CHEST_MAX = 20;

/** 本地日期键 YYYY-MM-DD（按 Asia/Shanghai） */
export function dayKeyOf(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 稳定哈希：FNV-1a 32 位 */
export function hash32(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 当天该用户的宝箱奖励（5-20，确定性） */
export function chestReward(dayKey, openid) {
  const span = CHEST_MAX - CHEST_MIN + 1;
  return CHEST_MIN + (hash32(String(dayKey || '') + '|' + String(openid || '')) % span);
}
