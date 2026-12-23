/**
 * misc-admin/lib/parse — 禁言/解禁参数解析（纯函数，便于自检）。
 *
 * 支持三种对象写法：
 *   · @某人（消息 mentions 里带 member_openid，且不是机器人自己）
 *   · 群昵称（必须唯一，重名要求用 openid）
 *   · openid 本身（数字或 16+ 位十六进制/字母数字串，且在成员台账里；也允许直接给出的任意 ID 结算）
 */
export const MUTE_DEFAULT_MIN = 10;
export const MUTE_MAX_MIN = 30 * 24 * 60;

/** 这个 id 像成员 ID 吗（QQ 数字 / openid 十六进制） */
export function looksLikeId(raw) {
  const s = String(raw ?? '').trim();
  return /^\d{5,}$/.test(s) || /^[0-9A-Fa-f]{16,}$/.test(s);
}

/** 取消息里第一个非机器人自己 @ 的成员 id（QQ 官方 mentions 形状） */
export function mentionTargetOf(message) {
  const mentions = Array.isArray(message?.mentions) ? message.mentions : [];
  for (const m of mentions) {
    if (!m || m.is_you === true) continue;
    const id = String(m.member_openid ?? m.openid ?? m.id ?? m.user_id ?? '').trim();
    if (id) return id;
  }
  return '';
}

/** 从成员台账找昵称（唯一匹配；重名报错提示用 openid） */
export function resolveMemberByName(members, name) {
  const wanted = String(name ?? '').trim().toLowerCase();
  if (!wanted) return { ok: false, error: '没指定对象。' };
  const table = members && typeof members === 'object' ? members : {};
  const hits = Object.entries(table).filter(([, v]) => v && v.left !== true && String(v.name ?? '').trim().toLowerCase() === wanted);
  if (hits.length === 1) return { ok: true, openid: hits[0][0], name: String(hits[0][1].name || '') };
  if (hits.length > 1) return { ok: false, error: '群里有多位叫「' + name + '」的，请改用 @TA 或 openid。' };
  return { ok: false, error: '本群找不到「' + name + '」（可用 @、昵称或 openid）。' };
}

/**
 * 解析 /禁言 或 /解禁 参数。
 * @returns {{ok:true, targetRaw:string, minutes?:number, viaMention:boolean} | {ok:false, error:string}}
 */
export function parseAdminArgs(raw, message) {
  const s = String(raw ?? '').trim();
  const mention = mentionTargetOf(message);
  // 1) 有 @ 且没写名字：/禁言 5 或 /禁言
  if (mention && (!s || /^\d+$/.test(s))) {
    if (!s) return { ok: true, targetRaw: mention, minutes: MUTE_DEFAULT_MIN, viaMention: true };
    return { ok: true, targetRaw: mention, minutes: Number(s), viaMention: true };
  }
  // 2) 取末尾纯数字当分钟数，其余作对象
  let targetRaw = s;
  let minutes;
  const m = /^(.*\S)\s+(\d+)$/.exec(s);
  if (m && !looksLikeId(s)) {
    targetRaw = m[1].trim();
    minutes = Number(m[2]);
  }
  if (!targetRaw) return { ok: false, error: '没指定对象。格式：/禁言 @某人 10  或  /禁言 昵称 10' };
  return { ok: true, targetRaw, minutes, viaMention: false };
}

/**
 * 解析 /踢 参数：/踢 @某人 [原因] 或 /踢 昵称 [原因]。
 * @returns {{ok:true, targetRaw:string, reason:string, viaMention:boolean} | {ok:false, error:string}}
 */
export function parseKickArgs(raw, message) {
  const s = String(raw ?? '').trim();
  const mention = mentionTargetOf(message);
  if (mention) {
    // 有 @：剩下的都当原因（@ 对象优先）
    const reason = s.replace(/^\d+\s+/, '').trim().slice(0, 80);
    return { ok: true, targetRaw: mention, reason, viaMention: true };
  }
  if (!s) return { ok: false, error: '没指定对象。格式：/踢 @某人 [原因]  或  /踢 昵称 [原因]' };
  const parts = s.split(/\s+/);
  // openid/数字 ID 后接原因：/踢 123456 广告
  if (parts.length > 1 && looksLikeId(parts[0])) return { ok: true, targetRaw: parts[0], reason: parts.slice(1).join(' ').slice(0, 80), viaMention: false };
  // 昵称可能带空格：优先把整段当昵称找？不猜——取第一个词当对象，其余当原因
  const targetRaw = parts[0];
  const reason = parts.slice(1).join(' ').trim().slice(0, 80);
  return { ok: true, targetRaw, reason, viaMention: false };
}

/** 分钟数夹紧到 1..MUTE_MAX_MIN，非法/缺省给默认值 */
export function clampMinutes(minutes, fallback = MUTE_DEFAULT_MIN) {
  const n = Number(minutes);
  if (!Number.isFinite(n) || n <= 0) return Math.min(Math.max(Number(fallback) || MUTE_DEFAULT_MIN, 1), MUTE_MAX_MIN);
  return Math.min(Math.max(Math.round(n), 1), MUTE_MAX_MIN);
}
