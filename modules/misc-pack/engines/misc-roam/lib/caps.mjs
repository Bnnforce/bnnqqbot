/**
 * misc-roam/caps — 模块侧能力适配层
 *
 * 漫游引擎原先是插件内嵌的 lib/roam/，迁到模块后不能 import 宿主路径。
 * 所有对基础层的依赖（官方卡片/正文发送、群活跃度、诊断）在这里收口，
 * 由 index.mjs 在 register 时用 ctx.base 注入；卡片回归脚本也可直接注入真实实现。
 *
 * @module misc-roam/lib/caps
 */

/** @type {null | {sendCardMessage:Function, sendOutgoing:Function, groupActivity:object}} */
let CAPS = null;

/**
 * 注入能力。
 *
 * @param {{sendCardMessage:Function, sendOutgoing:Function, groupActivity:{isGroupActive:Function}}} caps
 */
export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('漫游能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

/** 官方卡片发送（msg_type=8 tuwen；失败在 transport 内处理）。 */
export const sendCardMessage = (args) => need('sendCardMessage')(args);

/** 官方正文发送（卡片降级纯文本用）。 */
export const sendOutgoing = (args) => need('sendOutgoing')(args);

/** 群活跃度：判最近有没有人说话。 */
export const isGroupActive = (args) => need('groupActivity').isGroupActive(args);
