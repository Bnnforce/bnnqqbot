/**
 * life-sim/util — 时间 / 哈希 / 文本工具（纯函数，零 IO）
 *
 * 生活模拟统一走 Asia/Shanghai（可在配置 lifeSim.timezone 覆盖）。
 * 不依赖设备本地时区：同一份状态在别的时区打开也不会错位。
 *
 * @module dsh-bnnqqbot/life-sim/util
 */

/** 默认时区。 */
export const DEFAULT_TZ = 'Asia/Shanghai';

/** 钳制到 0~1；非法值 → fallback（默认 0.5）。 */
export function clamp01(v, fallback = 0.5) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n));
}

/** 某毫秒时间在指定时区的日期与时分。 */
export function shParts(now = Date.now(), tz = DEFAULT_TZ) {
  const d = new Date(Number(now) || Date.now());
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz || DEFAULT_TZ,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
      weekday: 'short',
    }).formatToParts(d);
  } catch {
    // 时区名非法 → 退回 UTC，不让整个功能崩
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
      weekday: 'short',
    }).formatToParts(d);
  }
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute')) || 0;
  return {
    date: get('year') + '-' + get('month') + '-' + get('day'),
    hour,
    minute,
    minutes: hour * 60 + minute,
    weekday: get('weekday'),
  };
}

/** 日期键 YYYY-MM-DD（指定时区）。 */
export function dayKey(now = Date.now(), tz = DEFAULT_TZ) {
  return shParts(now, tz).date;
}

/** "HH:MM" → 当天分钟数；非法返回 NaN。 */
export function minutesOf(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? '').trim());
  if (!m) return NaN;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h < 0 || h > 24 || mi < 0 || mi > 59) return NaN;
  if (h === 24 && mi !== 0) return NaN;
  return h * 60 + mi;
}

/** 分钟数 → "HH:MM"（1440 → "24:00"）。 */
export function hhmmOf(minutes) {
  const m = Math.max(0, Math.min(1440, Math.trunc(Number(minutes) || 0)));
  const h = Math.floor(m / 60);
  const mi = m % 60;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}

/** 稳定字符串哈希（FNV-1a 32 位，hex）。 */
export function hashText(text) {
  const s = String(text ?? '');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** 截到最多 max 个字符（按码点，不切坏 emoji），超了加省略号。 */
export function clip(text, max) {
  const s = String(text ?? '');
  const chars = [...s];
  const n = Math.max(1, Number(max) || 1);
  if (chars.length <= n) return s;
  return chars.slice(0, Math.max(1, n - 1)).join('') + '…';
}

/** 取当天 00:00 的毫秒时间戳（指定时区）。 */
export function dayStartMs(now = Date.now(), tz = DEFAULT_TZ) {
  const p = shParts(now, tz);
  // 用当天日期 + 时区偏移反推：先取 UTC 的 00:00 再按该时区偏移修正。
  // 简化：用 Intl 拿到的小时/分钟，从 now 里扣掉当天已过的分钟。
  return Number(now) - (p.hour * 60 + p.minute) * 60_000 - new Date(Number(now)).getSeconds() * 1000 - new Date(Number(now)).getMilliseconds();
}

/** 日期键加减天数（YYYY-MM-DD）。 */
export function shiftDate(date, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(deltaDays) || 0));
  const p = (n) => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

export default { DEFAULT_TZ, clamp01, shParts, dayKey, minutesOf, hhmmOf, hashText, clip, dayStartMs, shiftDate };
