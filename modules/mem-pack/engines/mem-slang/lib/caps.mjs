/**
 * mem-slang/caps — 模块侧能力适配层
 *
 * 黑话业务原先是插件内嵌的 lib/base/slang/，迁到模块后不能 import 宿主路径。
 *
 * @module mem-slang/lib/caps
 */

/** @type {null | {kinds:object, personaMath:object, valid:object}} */
let CAPS = null;

export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('黑话能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

export const readConfirmedText = (deps, gid) => need('kinds').slang.readConfirmedText(deps, gid);
export const readCandidatesText = (deps, gid) => need('kinds').slang.readCandidatesText(deps, gid);
export const writeCandidatesText = (deps, gid, text) => need('kinds').slang.writeCandidatesText(deps, gid, text);
export const writeConfirmedText = (deps, gid, text) => need('kinds').slang.writeConfirmedText(deps, gid, text);
export const readHistory = (deps, gid, day, opts) => need('kinds').history.readHistory(deps, gid, day, opts);
export const listHistoryDays = (deps, gid) => need('kinds').history.listHistoryDays(deps, gid);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const assertId = (...args) => need('valid').assertId(...args);
export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };

