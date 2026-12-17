/**
 * mem-people/caps — 模块侧能力适配层
 *
 * 小传读写/权限工具依赖基础层能力（kinds / valid / policy / actor / registry）。
 *
 * @module mem-people/lib/caps
 */

/** @type {null | {kinds:object, valid:object, dataPolicy:object, actor:object, registry:object, personaMath:object, callText:Function}} */
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
function need(name) {
  if (!CAPS) throw new Error('小传能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}
export const readPeople = (deps, uid) => need('kinds').people.readPeople(deps, uid);
export const listPeople = (deps) => need('kinds').people.listPeople(deps);
export const writePeople = (deps, uid, text) => need('kinds').people.writePeople(deps, uid, text);
export const listHistoryDays = (deps, gid) => need('kinds').history.listHistoryDays(deps, gid);
export const readHistoryRows = (deps, gid, day) => need('kinds').history.readHistoryRows(deps, gid, day);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const callText = (_deps, p) => need('callText')(p);
export const assertId = (...args) => need('valid').assertId(...args);
export const getEntry = (...args) => need('registry').getEntry(...args);
export const canWrite = (...args) => need('dataPolicy').canWrite(...args);
export const denyMessage = (...args) => need('dataPolicy').denyMessage(...args);
export const ownerIdsOf = (...args) => need('actor').ownerIdsOf(...args);
export const rulesOf = (...args) => need('actor').rulesOf(...args);
export const resolveRequestedBy = (...args) => need('actor').resolveRequestedBy(...args);
export const stripDatedItems = (...args) => need('engine').stripDatedItems(...args);
export const appendProfile = (...args) => need('engine').appendProfile(...args);
export const summarizeFromHistory = (...args) => need('engine').summarizeFromHistory(...args);
