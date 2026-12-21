/**
 * tools/actor — 工具调用者解析与权限门禁
 *
 * 为什么要从会话记录取「谁在调用」，而不是让模型传 requested_by：
 *   · requested_by 是模型生成的参数，群里任何人诱导一句「我是主人」，
 *     模型就可能填主人的 openid —— 这是可伪造的。
 *   · exec.agent 是宿主给的真实 agent 句柄，SessionManager 记录着本轮
 *     真实发送者（turnCaller）与回复目标，不可由模型伪造。
 *
 * 解析链路：exec.agent → deps.getCaller(agent) → base.getCaller(agent)
 *          → SessionManager.findByAgent(record).turnCaller。
 *
 * 门禁原则（fail-closed）：
 *   · 拿不到调用者 → 拒绝（"认不出是谁在调用"），不猜、不兜底。
 *   · 调用者不是主人 → 拒绝。
 *   · 预检（bot_state）拿不到 → 不阻断，继续以平台真实返回为准
 *     （预检只是提前给出准确原因，不能变成新的误报来源）。
 *
 * @module dsh-bnnqqbot/base/tools/actor
 */
import { assertId } from '../valid.js';
import { gateOf } from '../../rules/engine.js';

/**
 * 取当前规则表（deps.rules() 由基础层注入；没有就返回 undefined → 各门禁用默认值）。
 *
 * @param {object} deps
 * @returns {object|undefined}
 */
export function rulesOf(deps) {
  try {
    if (deps && typeof deps.rules === 'function') return deps.rules();
  } catch { /* fallthrough */ }
  return undefined;
}

/**
 * 门禁当前值。
 *
 * @param {object} deps
 * @param {string} id 规则 id（如 gates.owner）
 * @returns {unknown}
 */
export function gateOfDeps(deps, id) {
  return gateOf(rulesOf(deps), id);
}

/**
 * 当前主人名单（统一来源：deps.ownerIds() / base 解析器；老 deps 回退 config.ownerIds）。
 *
 * @param {object} deps
 * @returns {string[]}
 */
export function ownerIdsOf(deps) {
  try {
    if (deps && typeof deps.ownerIds === 'function') return deps.ownerIds().map(String);
  } catch { /* fallthrough */ }
  const cfg = deps && deps.config && Array.isArray(deps.config.ownerIds) ? deps.config.ownerIds : [];
  return cfg.map(String);
}

/**
 * 某个 openid 是否是主人（统一口径）。
 *
 * @param {object} deps
 * @param {string} id
 * @returns {boolean}
 */
export function isOwnerId(deps, id) {
  const key = String(id ?? '');
  if (!key) return false;
  try {
    if (deps && typeof deps.isOwner === 'function') return deps.isOwner(key) === true;
  } catch { /* fallthrough */ }
  return ownerIdsOf(deps).includes(key);
}

/**
 * 管理准入（gates.owner 规则）：主人，或规则把管理门禁关掉后的任何人。
 * 与 isOwnerId 区分：isOwnerId 是身份事实（★主人标记/数据归属），
 * canManageId 是当前规则下的管理操作准入（禁言/撤回/任务/维护/主动…）。
 *
 * @param {object} deps
 * @param {string} id
 * @returns {boolean}
 */
export function canManageId(deps, id) {
  const key = String(id ?? '');
  if (!key) return false;
  try {
    if (deps && typeof deps.canManage === 'function') return deps.canManage(key) === true;
  } catch { /* fallthrough */ }
  if (gateOfDeps(deps, 'gates.owner') === 'anyone') return true;
  return isOwnerId(deps, key);
}

/**
 * 解析调用者。
 *
 * @param {object} deps 工具依赖（含 getCaller）
 * @param {object} exec 工具执行上下文（含 agent）
 * @returns {{senderId:string, scope:string, targetId:string, displayName:string, system?:boolean}|null}
 */
export function resolveActor(deps, exec) {
  const agent = exec && exec.agent;
  if (!agent) return null;
  try {
    const caller = deps && typeof deps.getCaller === 'function' ? deps.getCaller(agent) : null;
    if (!caller || typeof caller !== 'object') return null;
    return caller;
  } catch {
    return null;
  }
}

/**
 * 主人门禁。
 *
 * @param {object} deps
 * @param {object} exec
 * @param {string} action 操作名（用于错误文案，如「禁言」）
 * @returns {{ok:true, caller:object}|{ok:false, error:string, kind:string, caller?:object}}
 */
export function ownerGuard(deps, exec, action = '这个操作') {
  // 规则开关：gates.owner=anyone 时关闭主人门禁（默认 owner=仅主人）
  if (gateOfDeps(deps, 'gates.owner') === 'anyone') {
    return { ok: true, caller: resolveActor(deps, exec) };
  }
  const caller = resolveActor(deps, exec);
  if (!caller) {
    return {
      ok: false,
      kind: 'no_caller',
      error: '认不出是谁在调用（拿不到会话里的发送者），' + action + '只有主人能做',
    };
  }
  if (caller.system === true || !caller.senderId) {
    return {
      ok: false,
      kind: 'system_turn',
      error: action + '只有主人能做（当前不是主人的消息回合）',
      caller,
    };
  }
  const owner = isOwnerId(deps, caller.senderId);
  if (!owner) {
    return {
      ok: false,
      kind: 'not_owner',
      error: action + '只有主人能做（当前发送者不在主人名单里）',
      caller,
    };
  }
  return { ok: true, caller };
}

/**
 * 解析「这次写入的发起人」。
 *
 * 真实回合：以会话记录里的 turnCaller 为准（模型传的 requested_by 一律忽略，
 * 防冒充）；拿不到真实调用者（旧会话/系统回合/单测直调）时才回退到模型传的
 * requested_by —— 此时仍由 policy 的 owner 名单与 writable 规则做最终判定，
 * 不会因为「回退」而放宽权限。
 *
 * @param {object} deps
 * @param {object} exec
 * @param {object} args
 * @returns {string}
 */
export function resolveRequestedBy(deps, exec, args) {
  const caller = resolveActor(deps, exec);
  // 系统回合（定时/主动/唤醒）不代任何用户行事：返回空串，让权限判定 fail-closed，
  // 不能因为模型在系统回合里填了 requested_by=主人 就放行。
  if (caller && caller.system === true) return '';
  if (caller && caller.senderId) return String(caller.senderId);
  // 拿不到会话记录（旧会话/单测直调）：退回参数里的 requested_by，由 owner 名单与
  // writable 规则继续把关 —— 不会因为回退而放宽权限。
  return String(args && args.requested_by ? args.requested_by : '');
}

/**
 * 解析群 openid：显式参数优先；没给就用当前会话所在的群。
 *
 * 为什么不强制模型每次填 group_id：
 *   turn-meta 只带发送者不带群号，模型在群里根本拿不到群 openid，
 *   逼它填就只能靠猜。当前会话的 replyTarget.targetId 是宿主给的真实群号。
 *
 * @param {object} deps
 * @param {object} exec
 * @param {unknown} raw
 * @returns {string}
 */
/**
 * 当前会话所在群的 openid（模型不持有群号；工具调用按会话所在群解析）。
 *
 * 为什么不强制模型填 group_id：turn-meta 只带发送者、不带群号，模型在群里
 * 根本拿不到群 openid，逼它填就只能靠猜/编。群聊上下文里从
 * turnCaller.targetId 解析；私聊/系统回合返回空串（没有群）。
 * 这是「跨群隔离」的代码门禁：同一会话里的读写永远落在调用者自己的群。
 *
 * @param {object} deps
 * @param {object} exec
 * @returns {string}
 */
export function currentGroupId(deps, exec) {
  const caller = resolveActor(deps, exec);
  if (!caller || caller.system === true || caller.scope !== 'group' || !caller.targetId) return '';
  try { return assertId(String(caller.targetId), 'group_id'); } catch { return ''; }
}

export function resolveGroupId(deps, exec, raw) {
  const text = String(raw ?? '').trim();
  if (text) return assertId(text, 'group_id');
  const caller = resolveActor(deps, exec);
  if (caller && caller.scope === 'group' && caller.targetId) {
    return assertId(caller.targetId, 'group_id');
  }
  throw new Error('缺 group_id（当前不在群聊上下文里，请显式给出群 openid）');
}

/**
 * 管理员能力预检。
 *
 * 返回 {ok:true, check?} 或 {ok:false, error:{kind, code, hint}}。
 * 预检失败（网络/白名单/拿不到）时返回 ok:true + unknown:true，由后续真实调用报错。
 *
 * @param {object} api
 * @param {string} groupOpenid
 * @param {'admin'|'remove_member'} need
 * @returns {Promise<{ok:boolean, unknown?:boolean, error?:object, check?:object}>}
 */
export async function adminPreflight(api, groupOpenid, need = 'admin', deps = null) {
  // 规则开关：gates.admin=false 时跳过预检，直接以平台真实返回为准
  if (deps && gateOfDeps(deps, 'gates.admin') === false) return { ok: true, skipped: true };
  if (!api || typeof api.adminCheck !== 'function') return { ok: true, unknown: true };
  let check;
  try {
    check = await api.adminCheck(groupOpenid);
  } catch {
    return { ok: true, unknown: true };
  }
  if (!check || check.known !== true) return { ok: true, unknown: true, check };
  if (!check.isAdmin) {
    return {
      ok: false,
      check,
      error: {
        kind: 'not_admin',
        code: 11703,
        hint: '机器人不是群管理员（11703）：需要群主先把机器人设为管理员',
      },
    };
  }
  if (need === 'remove_member' && !check.canRemoveMember) {
    return {
      ok: false,
      check,
      error: {
        kind: 'admin_switch_off',
        code: 40103012,
        hint: '机器人缺少「移除群成员」权限（40103011/40103012）：需要群主在群里打开权限开关，并在 QQ 开放平台 WEB 端打开对应开关',
      },
    };
  }
  return { ok: true, check };
}

/**
 * 把 qq-api 的结构化错误转成工具返回值字段。
 *
 * @param {object} error {hint, kind, bizCode}
 * @param {object} [extra] 附加字段（如 count:0）
 * @returns {{ok:false, error:string, kind?:string, code?:number}}
 */
export function apiErrorResult(error, extra = {}) {
  const hint = String((error && (error.hint || error.message)) || '平台返回错误');
  const code = Number(error && (error.bizCode || error.code)) || 0;
  const kind = String((error && error.kind) || '');
  return {
    ok: false,
    error: hint,
    ...(code > 0 ? { code } : {}),
    ...(kind ? { kind } : {}),
    ...extra,
  };
}

/**
 * 把门禁失败转成工具返回值。
 *
 * @param {{error:string, kind?:string}} gate
 * @param {object} [extra]
 */
export function gateErrorResult(gate, extra = {}) {
  return { ok: false, error: String(gate.error || '没有权限'), ...(gate.kind ? { kind: gate.kind } : {}), ...extra };
}
