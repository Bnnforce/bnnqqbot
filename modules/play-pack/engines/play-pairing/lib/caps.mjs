/**
 * play-pairing/caps — 模块侧能力适配层
 *
 * 结缘引擎原先是插件内嵌的 lib/base/pairing/，迁到模块后不能 import 宿主路径。
 * 数据层 kinds.relations / 积分 / 人格日期函数从这里注入。
 *
 * @module play-pairing/lib/caps
 */

/** @type {null | {kinds:object, points:object, personaMath:object, valid:object}} */
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
function need(name) {
  if (!CAPS) throw new Error('结缘能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}
export const readPairingState = (deps, gid) => need('kinds').relations.readPairingState(deps, gid);
export const writePairingState = (deps, gid, state) => need('kinds').relations.writePairingState(deps, gid, state);
export const readPairing = (deps, gid, date) => need('kinds').relations.readPairing(deps, gid, date);
export const createStore = (deps, cfg) => need('points').createStore(deps, cfg);
export const loadGameConfig = (deps) => need('points').loadGameConfig(deps);
export const fromPairing = (store, p) => need('points').fromPairing(store, p);
export const dayKeyOf = (...args) => need('personaMath').dayKeyOf(...args);
export const assertId = (...args) => need('valid').assertId(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
