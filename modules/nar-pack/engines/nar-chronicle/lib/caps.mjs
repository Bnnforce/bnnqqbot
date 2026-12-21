/**
 * nar-chronicle/caps — 模块侧能力适配层
 *
 * 群史生成原先是插件内嵌的 lib/base/chronicle/，迁到模块后不能 import 宿主路径。
 * 数据层 kinds（chronicle/history）、人格日期函数、LLM 文本生成都从这里注入。
 *
 * @module nar-chronicle/lib/caps
 */

/** @type {null | {kinds:object, personaMath:object, callText:Function, diag:Function}} */
let CAPS = null;

/**
 * 注入能力（nar-chronicle register 时调用一次）。
 *
 * @param {{kinds:object, personaMath:object, callText:Function, diag:Function}} caps
 */
export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('群史能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

export const readEvents = (deps, gid) => need('kinds').chronicle.readEvents(deps, gid);
export const appendEvents = (deps, gid, events) => need('kinds').chronicle.appendEvents(deps, gid, events);
export const writeChronicle = (deps, gid, text) => need('kinds').chronicle.writeChronicle(deps, gid, text);
export const readChronicle = (deps, gid, recent) => need('kinds').chronicle.readChronicle(deps, gid, recent);
export const readHistoryRows = (deps, gid, day) => need('kinds').history.readHistoryRows(deps, gid, day);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const callText = (_deps, p) => need('callText')(p);
export const diag = (event, data) => {
  try { need('diag')(event, data); } catch { /* 诊断失败不影响业务 */ }
};
export const assertId = (...args) => need('valid').assertId(...args);
export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
