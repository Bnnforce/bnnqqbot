/**
 * play-give/lib/give — 赠送解析/匹配纯函数。
 *
 * 参数：/赠送 <对象> <分数>（对象可以是群昵称或 openid；开头的 @ 会被去掉）。
 * 规则：单次 1-100 分，每日每人最多赠出 500 分，不能送给自己。
 */
export const GIVE_MAX = 100;
export const GIVE_DAILY_CAP = 500;

/** 本地日期键 YYYY-MM-DD（Asia/Shanghai） */
export function dayKeyOf(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/** 解析参数 → { target, amount } 或 { error } */
export function parseGiveArgs(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { error: '格式：/赠送 群友昵称 分数（如 /赠送 小明 10）' };
  const parts = s.split(/\s+/);
  if (parts.length < 2) return { error: '格式：/赠送 群友昵称 分数（如 /赠送 小明 10）' };
  const amount = Number(parts[parts.length - 1]);
  if (!Number.isFinite(amount) || !Number.isInteger(amount)) return { error: '分数必须是整数。' };
  if (amount < 1 || amount > GIVE_MAX) return { error: '单次赠送需在 1-' + GIVE_MAX + ' 分之间。' };
  const target = parts.slice(0, -1).join(' ').replace(/^@/, '').trim().slice(0, 40);
  if (!target) return { error: '要送给谁？填群昵称或 openid。' };
  return { target, amount };
}

/**
 * 在成员表里找对象：openid 精确优先；否则按昵称（去空白、忽略英文大小写）唯一匹配。
 * @returns {{ok:true, openid:string, name:string} | {ok:false, error:string}}
 */
export function resolveTarget(members, raw) {
  const wanted = String(raw ?? '').trim().replace(/^@/, '');
  const table = members && typeof members === 'object' ? members : {};
  if (!wanted) return { ok: false, error: '缺少赠送对象。' };
  if (Object.prototype.hasOwnProperty.call(table, wanted) && table[wanted] && table[wanted].left !== true) {
    return { ok: true, openid: wanted, name: String(table[wanted].name || wanted) };
  }
  const norm = (v) => String(v ?? '').trim().toLowerCase();
  const key = norm(wanted);
  const hits = Object.entries(table).filter(([, m]) => m && m.left !== true && norm(m.name) === key);
  if (hits.length === 1) return { ok: true, openid: hits[0][0], name: String(hits[0][1].name || '') };
  if (hits.length > 1) return { ok: false, error: '群里有多位叫「' + wanted + '」的，请改用 openid 指定。' };
  return { ok: false, error: '本群找不到「' + wanted + '」（按昵称或 openid）。' };
}

/** 校验今天还能不能赠（纯函数） */
export function checkGiveLimit({ usedToday = 0, amount = 0, balance = 0 } = {}) {
  const used = Math.max(0, Number(usedToday) || 0);
  const amt = Math.max(0, Math.floor(Number(amount) || 0));
  const bal = Number(balance) || 0;
  if (used + amt > GIVE_DAILY_CAP) return { ok: false, reason: 'DAILY_CAP', left: Math.max(0, GIVE_DAILY_CAP - used) };
  if (bal < amt) return { ok: false, reason: 'INSUFFICIENT', balance: bal };
  return { ok: true, left: GIVE_DAILY_CAP - used - amt };
}
