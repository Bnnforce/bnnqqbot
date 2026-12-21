/**
 * mem-birthday/caps — 模块侧能力适配层
 *
 * @module mem-birthday/lib/caps
 */

/** @type {null | {kinds:object, valid:object, dataPolicy:object, actor:object, registry:object}} */
let CAPS = null;

export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('生日档能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

export const listBirthdaysDetailed = (deps, gid) => need('kinds').birthday.listBirthdaysDetailed(deps, gid);
export const addBirthday = (deps, input) => need('kinds').birthday.addBirthday(deps, input);
export const removeBirthday = (deps, input) => need('kinds').birthday.removeBirthday(deps, input);
export const birthdayFileName = (...args) => need('kinds').birthday.birthdayFileName(...args);
export const assertId = (...args) => need('valid').assertId(...args);
export const getEntry = (...args) => need('registry').getEntry(...args);
export const canWrite = (...args) => need('dataPolicy').canWrite(...args);
export const denyMessage = (...args) => need('dataPolicy').denyMessage(...args);
export const ownerIdsOf = (...args) => need('actor').ownerIdsOf(...args);
export const rulesOf = (...args) => need('actor').rulesOf(...args);
export const resolveRequestedBy = (...args) => need('actor').resolveRequestedBy(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
