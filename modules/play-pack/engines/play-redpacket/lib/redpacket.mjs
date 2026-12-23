/**
 * play-redpacket/lib/redpacket — 群红包纯函数（拆分/校验/格式化）。
 *
 * 规则：
 *   · 单个红包 1-200 分、2-20 个包、总金额 2-1000 分；
 *   · 拆分：前 n-1 个随机，最后一人拿剩余（保证每包至少 1 分）；
 *   · 过期：默认 24 小时，过期后未抢金额退回发红包的人。
 */
export const REDPACKET_MIN_TOTAL = 2;
export const REDPACKET_MAX_TOTAL = 1000;
export const REDPACKET_MAX_COUNT = 20;
export const REDPACKET_TTL_MS = 24 * 60 * 60 * 1000;

export function parsePacketArgs(raw) {
  const parts = String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { ok: false, error: '格式：/红包 [总积分] [个数]（如 /红包 20 5）' };
  const total = Number(parts[0]);
  // 省略个数时默认 5 个；总额不足 5 时按总额拆（避免「/红包 2」报错）
  const count = parts[1] === undefined
    ? (Number.isFinite(total) && total >= 2 ? Math.min(5, Math.floor(total)) : 5)
    : Number(parts[1]);
  if (!Number.isFinite(total) || !Number.isInteger(total)) return { ok: false, error: '总积分必须是整数。' };
  if (total < REDPACKET_MIN_TOTAL || total > REDPACKET_MAX_TOTAL) return { ok: false, error: '总积分需在 ' + REDPACKET_MIN_TOTAL + '-' + REDPACKET_MAX_TOTAL + ' 之间。' };
  if (!Number.isFinite(count) || !Number.isInteger(count)) return { ok: false, error: '个数必须是整数。' };
  if (count < 2 || count > REDPACKET_MAX_COUNT) return { ok: false, error: '个数需在 2-' + REDPACKET_MAX_COUNT + ' 之间。' };
  if (total < count) return { ok: false, error: '总积分至少等于个数（每人至少 1 分）。' };
  return { ok: true, total, count };
}

/** 随机拆分：返回长度 count 的正整数数组，和 = total。 */
export function splitPacket(total, count, random = Math.random) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const sum = Math.max(n, Math.floor(Number(total) || n));
  const parts = [];
  let left = sum;
  let slots = n;
  for (let i = 0; i < n - 1; i += 1) {
    slots = n - i;
    const max = left - (slots - 1);
    const r = Math.max(0, Math.min(0.999999, Number(random()) || 0));
    const take = Math.max(1, Math.min(max, 1 + Math.floor(r * max)));
    parts.push(take);
    left -= take;
  }
  parts.push(left);
  return parts;
}
