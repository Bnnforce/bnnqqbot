/**
 * nar-mood/caps — 模块侧能力适配层
 *
 * 情绪引擎原先是插件内嵌的 lib/mood/，迁到模块后不能 import 宿主路径。
 * 所有对基础层的依赖（情绪轴读写 / 人格纯函数 / IO / 诊断）在这里收口，
 * 由 index.mjs 在 register 时用 ctx.base 注入。
 *
 * @module nar-mood/lib/caps
 */

/** @type {null | {kinds:object, personaMath:object, io:object, diag:Function}} */
let CAPS = null;

/**
 * 注入能力（nar-mood register 时调用一次）。
 *
 * @param {{kinds:object, personaMath:object, io:object, diag:Function}} caps
 */
export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('情绪能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

/* ── 数据层 kinds（情绪轴） ── */
export const readMoodAxes = (deps) => need('kinds').mood.readMoodAxes(deps);
export const writeMoodAxes = (deps, axes) => need('kinds').mood.writeMoodAxes(deps, axes);

/* ── 人格纯函数（信号抽取 / 漂移 / 回归） ── */
export const extractSignals = (...args) => need('personaMath').extractSignals(...args);
export const extractDialogueSignals = (...args) => need('personaMath').extractDialogueSignals(...args);
export const mergeSignals = (...args) => need('personaMath').mergeSignals(...args);
export const drift = (...args) => need('personaMath').drift(...args);
export const applyTimeRevert = (...args) => need('personaMath').applyTimeRevert(...args);
export const applyDailyRecover = (...args) => need('personaMath').applyDailyRecover(...args);
export const applyRelation = (...args) => need('personaMath').applyRelation(...args);
export const normalizeAxes = (...args) => need('personaMath').normalizeAxes(...args);
export const refreshDerived = (...args) => need('personaMath').refreshDerived(...args);
export const NEUTRAL = 0.5;

/* ── 通用 IO（小脾气状态） ── */
export const readJson = (file, fallback) => need('io').read.readJson(file, fallback);
export const writeJsonAtomic = (file, value) => need('io').write.writeJsonAtomic(file, value);

/* ── 诊断 ── */
export const diag = (event, data) => {
  try { need('diag')(event, data); } catch { /* 诊断失败不影响业务 */ }
};
