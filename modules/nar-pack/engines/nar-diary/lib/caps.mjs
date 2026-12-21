/**
 * nar-diary/caps — 模块侧能力适配层
 *
 * 日记生成原先是插件内嵌的 lib/base/diary/，迁到模块后不能 import 宿主路径。
 *
 * @module nar-diary/lib/caps
 */

/** @type {null | {kinds:object, personaMath:object, callText:Function}} */
let CAPS = null;

export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('日记能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

export const readHistoryRows = (deps, gid, day) => need('kinds').history.readHistoryRows(deps, gid, day);
export const readDiary = (deps, gid, date) => need('kinds').diary.readDiary(deps, gid, date);
export const writeDiary = (deps, gid, day, text) => need('kinds').diary.writeDiary(deps, gid, day, text);
export const listDiaryDays = (deps, gid) => need('kinds').diary.listDiaryDays(deps, gid);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const callText = (_deps, p) => need('callText')(p);
export const assertId = (...args) => need('valid').assertId(...args);
export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
