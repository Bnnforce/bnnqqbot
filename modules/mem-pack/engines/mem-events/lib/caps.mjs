/**
 * mem-events/caps — 模块侧能力适配层
 *
 * 人生事件的读写/权限工具依赖基础层能力（kinds / valid / policy / actor / registry）。
 *
 * @module mem-events/lib/caps
 */

/** @type {null | {kinds:object, valid:object, dataPolicy:object, actor:object, registry:object}} */
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
function need(name) {
  if (!CAPS) throw new Error('事件能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}
export const listGroupEvents = (deps, gid, opts) => need('kinds').events.listGroupEvents(deps, gid, opts);
export const appendEvent = (deps, p) => need('kinds').events.appendEvent(deps, p);
export const assertId = (...args) => need('valid').assertId(...args);
export const gateOfDeps = (...args) => need('actor').gateOfDeps(...args);
export const isOwnerId = (...args) => need('actor').isOwnerId(...args);
export const resolveRequestedBy = (...args) => need('actor').resolveRequestedBy(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
