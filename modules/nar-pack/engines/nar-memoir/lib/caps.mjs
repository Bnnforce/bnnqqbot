/**
 * nar-memoir/caps — 模块侧能力适配层
 *
 * 回忆录生成原先是插件内嵌的 lib/base/memoir/，迁到模块后不能 import 宿主路径。
 *
 * @module nar-memoir/lib/caps
 */

/** @type {null | {kinds:object, personaMath:object, callText:Function}} */
let CAPS = null;

export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('回忆录能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

export const listHistoryDays = (deps, gid) => need('kinds').history.listHistoryDays(deps, gid);
export const readHistory = (deps, gid, day, opts) => need('kinds').history.readHistory(deps, gid, day, opts);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const callText = (_deps, p) => need('callText')(p);
export const assertId = (...args) => need('valid').assertId(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
