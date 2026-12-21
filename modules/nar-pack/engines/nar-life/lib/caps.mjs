/**
 * nar-life/caps — 模块侧能力适配层
 *
 * 生活模拟引擎原先是插件内嵌的 lib/life-sim/，迁到模块后**不能 import 宿主路径**
 * （模块装在 Bot/modules 下，相对 ../../lib 解析不到插件包）。
 * 所有对基础层的依赖都收口到这里，由 index.mjs 在 register 时注入 ctx.base。
 *
 * 这样引擎文件本身保持纯逻辑（只依赖 node 内置模块 + ./caps.mjs）。
 *
 * @module nar-life/lib/caps
 */

/** @type {null | {scenario:object, kinds:object, personaMath:object, io:object, speakBudget:object, diag:Function}} */
let CAPS = null;

/**
 * 注入能力（nar-life register 时调用一次）。
 *
 * @param {{scenario:object, kinds:object, personaMath:object, io:object, speakBudget:object, diag:Function}} caps
 */
export function setCaps(caps) {
  CAPS = caps || null;
}

function need(name) {
  if (!CAPS) throw new Error('生活模拟能力未初始化（缺少 ctx.base 能力）');
  return CAPS[name];
}

/* ── 数据层 kinds ── */
export const readMoodAxes = (deps) => need('kinds').mood.readMoodAxes(deps);
export const writeMoodAxes = (deps, axes) => need('kinds').mood.writeMoodAxes(deps, axes);
export const writeMoodDay = (deps, date, dims, meta) => need('kinds').mood.writeMoodDay(deps, date, dims, meta);
export const readTaste = (deps, opts) => need('kinds').taste.readTaste(deps, opts || {});
export const appendLifeRow = (deps, gid, row) => need('kinds').life.appendLifeRow(deps, gid, row);
export const lifeDir = (deps, gid) => need('kinds').life.lifeDir(deps, gid);
export const readHistoryRows = (deps, gid, day) => need('kinds').history.readHistoryRows(deps, gid, day);

/* ── 人格纯函数 ── */
export const NEUTRAL = 0.5;
export const applyBaseline = (...args) => need('personaMath').applyBaseline(...args);
export const normalizeAxes = (...args) => need('personaMath').normalizeAxes(...args);
export const refreshDerived = (...args) => need('personaMath').refreshDerived(...args);

/* ── 场景素材 ── */
export const listScenarios = () => need('scenario').list();
export const readMeta = (name) => need('scenario').readMeta(name);
export const scenarioDir = (name) => need('scenario').dir(name);
export const readPlaces = (name) => need('scenario').readPlaces(name);
export const readAllPeople = (name) => need('scenario').readAllPeople(name);

/* ── 通用 IO ── */
export const writeJsonAtomic = (file, value) => need('io').write.writeJsonAtomic(file, value);

/* ── 全局主动发言预算 ── */
export const SPEAK_FEATURES = Object.freeze({ HEARTBEAT: 'heartbeat' });
export const speakAcquire = (deps, gid, feature, cfg) => need('speakBudget').acquire(deps, gid, feature, cfg);
export const speakCommit = (deps, gid, feature) => need('speakBudget').commit(deps, gid, feature);

/* ── 诊断 ── */
export const diag = (event, data) => {
  try { need('diag')(event, data); } catch { /* 诊断失败不影响业务 */ }
};

export const readLife = (deps, gid, limit) => need('kinds').life.readLife(deps, gid, limit);
export const assertId = (...args) => need('valid').assertId(...args);

export const currentGroupIdOf = (deps, exec) => { try { return (deps && typeof deps.currentGroupId === 'function' ? deps.currentGroupId(exec && exec.agent) : '') || ''; } catch { return ''; } };
