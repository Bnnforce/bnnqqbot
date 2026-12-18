/**
 * play-lottery/caps — 模块侧能力适配层
 *
 * 抽卡引擎原先是插件内嵌的 lib/base/lottery/，迁到模块后不能 import 宿主路径。
 *
 * @module play-lottery/lib/caps
 */

/** @type {null | {points:object, media:object}} */
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
function need(name) {
  if (!CAPS) throw new Error('抽卡能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}
export const createStore = (deps, cfg) => need('points').createStore(deps, cfg);
export const loadGameConfig = (deps) => need('points').loadGameConfig(deps);
export const pay = (store, p) => need('points').pay(store, p);
export const refund = (store, p) => need('points').refund(store, p);
export const pickImage = (deps, random) => need('media').pickImage(deps, random);
