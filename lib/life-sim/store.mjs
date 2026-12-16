/**
 * life-sim/store — 状态与计划落盘（原子、可恢复）
 *
 * 路径约定：
 *   {Bot}/生活/生活设定.md              人格的生活设定（LLM 生成，主人可手改）
 *   {Bot}/生活/配置.json                可选覆盖（见 materials.DEFAULT_CONFIG）
 *   {content}/life-sim/plans/<日期>.json 当日计划（保留 planKeepDays 天）
 *   {state}/life-sim.json               运行态（settings 指纹、已写事件、冒泡账、最近事件）
 *   {content}/life/group_<gid>/...      生活流（沿用既有 kind，兼容 /生活流 与 read_life）
 *
 * 所有写入走 writeJsonAtomic；读失败返回默认值，不抛。
 *
 * @module dsh-bnnqqbot/life-sim/store
 */
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '../base/io/write.js';
import { shiftDate, dayKey } from './util.mjs';

/** 读 JSON（失败 fallback）。 */
export function readJson(file, fallback = null) {
  try {
    if (!existsSync(file)) return fallback;
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return j && typeof j === 'object' ? j : fallback;
  } catch { return fallback; }
}

/** 写 JSON（原子）。返回 {ok, error?}。 */
export function writeJson(file, value) {
  return writeJsonAtomic(file, value);
}

/** 运行态默认值。 */
export function emptyState() {
  return {
    version: 1,
    /** 生活设定对应的素材指纹（变了才重新生成）。 */
    settingsFingerprint: '',
    /** 生活设定生成时间。 */
    settingsAt: 0,
    /** 最近一次写生活流的日期与活动键（防重复写）。 */
    lastTick: { date: '', key: '' },
    /** 最近生活事件（倒序，最多 12 条）：{at,date,start,end,activity,detail,place,people,tags,source} */
    recent: [],
    /** 冒泡账：{ [gid]: { date, count, lastAt, lastEventKey } } */
    bubbles: {},
    /** 最近一次生活→情绪基线应用的事件键（防重复推情绪）。 */
    lastMoodKey: '',
    /** 最近一次八维快照日期。 */
    lastDimsDate: '',
  };
}

/** 读运行态。 */
export function readState(dataRoot) {
  const base = emptyState();
  const cur = readJson(stateFile(dataRoot), null);
  if (!cur || typeof cur !== 'object') return base;
  return {
    ...base,
    ...cur,
    lastTick: { ...base.lastTick, ...(cur.lastTick && typeof cur.lastTick === 'object' ? cur.lastTick : {}) },
    recent: Array.isArray(cur.recent) ? cur.recent.filter((x) => x && typeof x === 'object').slice(0, 12) : [],
    bubbles: cur.bubbles && typeof cur.bubbles === 'object' ? cur.bubbles : {},
  };
}

/** 写运行态。 */
export function writeState(dataRoot, state) {
  return writeJson(stateFile(dataRoot), state);
}

/** 状态文件路径。 */
export function stateFile(dataRoot) {
  return join(String(dataRoot || ''), 'state', 'life-sim.json');
}

/** 计划目录。 */
export function plansDir(dataRoot) {
  return join(String(dataRoot || ''), 'content', 'life-sim', 'plans');
}

/** 某天计划文件。 */
export function planFile(dataRoot, date) {
  return join(plansDir(dataRoot), String(date || '') + '.json');
}

/** 读某天计划（不存在返回 null）。 */
export function readPlan(dataRoot, date) {
  const p = readJson(planFile(dataRoot, date), null);
  if (!p || typeof p !== 'object' || !Array.isArray(p.blocks)) return null;
  return p;
}

/** 写某天计划。 */
export function writePlan(dataRoot, date, plan) {
  return writeJson(planFile(dataRoot, date), plan);
}

/** 清理超过保留期的计划（返回删除数）。 */
export function prunePlans(dataRoot, keepDays = 14, today = dayKey()) {
  let removed = 0;
  try {
    const dir = plansDir(dataRoot);
    if (!existsSync(dir)) return 0;
    const cutoff = shiftDate(today, -Math.max(1, Number(keepDays) || 14));
    for (const f of readdirSync(dir)) {
      const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f);
      if (!m) continue;
      if (m[1] < cutoff) {
        try { unlinkSync(join(dir, f)); removed += 1; } catch { /* 删不掉不影响 */ }
      }
    }
  } catch { /* 目录不存在等 */ }
  return removed;
}

export default { readJson, writeJson, emptyState, readState, writeState, stateFile, plansDir, planFile, readPlan, writePlan, prunePlans };
