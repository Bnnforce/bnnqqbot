/**
 * modules/policy — 模块侧权限门禁
 *
 * 为什么模块需要这个：
 *   agent preset 只能限制"有哪些工具"，管不了"同一个人能不能用"。
 *   QQ 群里任何人都能触发命令/工具，必须按身份判。
 *
 * 三种档位（与数据层一致）：
 *   self   只能操作自己（自己的积分、自己的记录）
 *   owner  只有主人能操作（改配置、删数据）
 *   system 任何人可读，只有系统能写
 *
 * 用法：
 *   const v = ctx.policy.check({ actor, target, require: 'self' });
 *   if (!v.allowed) return { ok: false, error: v.message };
 */

/**
 * 判权限。
 *
 * @param {{actor:string, target?:string, owners?:string[], require?:'self'|'owner'|'system'|'any'}} p
 * @returns {{allowed:boolean, message?:string, reason?:string}}
 */
export function check({ actor, target, owners = [], require = 'self' } = {}) {
  const a = String(actor || '').trim();
  const t = String(target || a).trim();
  const isOwner = Array.isArray(owners) && owners.map(String).includes(a);

  if (!a) return { allowed: false, reason: 'NO_ACTOR', message: '认不出你是谁（拿不到 openid）' };

  if (require === 'any') return { allowed: true };

  if (require === 'owner') {
    if (isOwner) return { allowed: true };
    return { allowed: false, reason: 'NOT_OWNER', message: '这个操作只有主人能做' };
  }

  if (require === 'system') {
    return { allowed: false, reason: 'SYSTEM_ONLY', message: '这个操作不对用户开放' };
  }

  // self：只能给自己
  if (a === t) return { allowed: true };
  if (isOwner) return { allowed: true };   // 主人可以替别人
  return { allowed: false, reason: 'NOT_SELF', message: '只能操作自己的数据' };
}

/**
 * 造一个绑定 owners 的 policy（模块注册时调用）。
 *
 * @param {string[]} owners
 */
export function createPolicy(owners = []) {
  const list = Array.isArray(owners) ? owners.map(String) : [];
  return {
    owners: list,
    check: (p = {}) => check({ ...p, owners: list }),
    isOwner: (openid) => list.includes(String(openid || '')),
  };
}
