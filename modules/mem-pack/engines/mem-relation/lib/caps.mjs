/**
 * mem-relation/caps — 模块侧能力适配层
 *
 * @module mem-relation/lib/caps
 */

/** @type {null | {kinds:object, valid:object}} */
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
function need(name) {
  if (!CAPS) throw new Error('关系能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}
export const readInteractions = (deps, gid) => need('kinds').relations.readInteractions(deps, gid);
export const relationsOf = (deps, gid, uid, limit) => need('kinds').relations.relationsOf(deps, gid, uid, limit);
export const scoreOf = (deps, gid, uid) => need('kinds').relations.scoreOf(deps, gid, uid);
export const readPairing = (deps, gid, date) => need('kinds').relations.readPairing(deps, gid, date);
export const assertId = (...args) => need('valid').assertId(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
