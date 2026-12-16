/**
 * life-sim/tick — 按真实时钟推进生活流
 *
 * 输入：当日计划（plan）+ 当前时间（Asia/Shanghai）。
 * 输出：当前活动块；当活动块变化时：
 *   ① 写一条生活流到每个已知群（content/life/group_<gid>/today.jsonl，兼容 /生活流 与 read_life）
 *   ② 记进 state.recent（全局最近生活事件，供注入/工具/冒泡读）
 *   ③ 生活→情绪（六轴轻推，每个事件只推一次）+ 写当日八维
 * 没有计划 / 没有活动块 / 同一事件已写过 → 什么都不写（不编）。
 *
 * @module dsh-bnnqqbot/life-sim/tick
 */
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
import { dayKey, shParts, minutesOf, hhmmOf, clip } from './util.mjs';
import { readPlan, readState, writeState } from './store.mjs';
import { applyLifeMood, writeDayDims, currentAxes } from './mood.mjs';
import { appendLifeRow, lifeDir } from '../base/kinds/life.js';

/** 事件 key：日期|块 id（唯一标识一次生活事件）。 */
export function eventKeyOf(date, blockId) {
  return String(date || '') + '|' + String(blockId || '');
}

/**
 * 找当前活动块（start <= minutes < end）。
 *
 * @param {object} plan
 * @param {number} minutes 当天分钟数
 * @returns {object|null}
 */
export function currentBlockOf(plan, minutes) {
  if (!plan || !Array.isArray(plan.blocks)) return null;
  const m = Number(minutes);
  if (!Number.isFinite(m)) return null;
  for (const b of plan.blocks) {
    const s = minutesOf(b.start);
    const e = minutesOf(b.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue;
    if (m >= s && m < e) return b;
  }
  return null;
}

/** 上一个活动块（end <= minutes 里结束最晚的）。 */
export function prevBlockOf(plan, minutes) {
  if (!plan || !Array.isArray(plan.blocks)) return null;
  const m = Number(minutes);
  let best = null;
  let bestEnd = -1;
  for (const b of plan.blocks) {
    const e = minutesOf(b.end);
    if (!Number.isFinite(e)) continue;
    if (e <= m && e > bestEnd) { best = b; bestEnd = e; }
  }
  return best;
}

/** 某个块 → 生活事件对象。 */
export function eventOfBlock(plan, block, date) {
  return {
    key: eventKeyOf(date, block.id),
    date: String(date || ''),
    blockId: String(block.id || ''),
    start: String(block.start || ''),
    end: String(block.end || ''),
    activity: String(block.activity || ''),
    detail: clip(String(block.detail || '').trim(), 100),
    place: String(block.place || ''),
    people: Array.isArray(block.people) ? block.people.slice(0, 3) : [],
    tags: Array.isArray(block.tags) ? block.tags.slice(0, 4) : [],
    busy: Number.isFinite(Number(block.busy)) ? Number(block.busy) : 0.4,
    bubble: block.bubble === true,
    source: String(plan.source || ''),
  };
}

/** 已知群列表（有历史存档的群）。 */
export function knownGroups(base) {
  try {
    if (base && typeof base.listGroups === 'function') {
      const l = base.listGroups();
      if (Array.isArray(l)) return l.map(String).filter(Boolean);
    }
  } catch { /* ignore */ }
  return [];
}

/** 取某群今日生活流行（含 chat 统计）。 */
export function readTodayLifeRows(base, deps, gid, date) {
  try {
    if (!base || !base.io || !base.io.read || typeof base.io.read.readJsonl !== 'function') return [];
    const dir = lifeDir(deps, gid);
    const parsed = base.io.read.readJsonl(join(dir, 'today.jsonl'));
    const rows = Array.isArray(parsed?.items) ? parsed.items : [];
    return rows.filter((x) => x && typeof x === 'object' && Number(x.at) > 0 && dayKey(Number(x.at)) === date);
  } catch { return []; }
}

/**
 * 推进一步（纯读状态 + 必要时写）。
 *
 * @param {{base:object, deps:object, botRoot:string, dataRoot:string, cfg:object, now?:number, plan?:object, state?:object, writeGroups?:boolean}} p
 * @returns {{ok:boolean, date:string, block:object|null, event:object|null, wrote:boolean, groups:string[], reason?:string}}
 */
export function tick({ base, deps, dataRoot, cfg, now = Date.now(), plan, state, writeGroups = true } = {}) {
  const tz = cfg?.timezone;
  const date = dayKey(now, tz);
  const p = shParts(now, tz);
  const st = state || readState(dataRoot);
  const pl = plan || readPlan(dataRoot, date);
  if (!pl) return { ok: false, date, block: null, event: null, wrote: false, groups: [], reason: 'no-plan' };
  const block = currentBlockOf(pl, p.minutes);
  if (!block) {
    // 不在任何活动块里（起床前/入睡后/间隙）：不写，不编
    return { ok: true, date, block: null, event: null, wrote: false, groups: [], reason: 'gap' };
  }
  const ev = eventOfBlock(pl, block, date);
  const last = st.lastTick && typeof st.lastTick === 'object' ? st.lastTick : { date: '', key: '' };
  if (last.date === date && last.key === ev.key) {
    return { ok: true, date, block, event: ev, wrote: false, groups: [], reason: 'already' };
  }

  // ① 写生活流到各群（全局生活 → 每群一份，兼容 /生活流）
  const groups = writeGroups ? knownGroups(base) : [];
  const axesNow = currentAxes(deps);
  const moodSnap = {
    mood: Math.round((Number(axesNow.axes?.valence) || 0.5) * 100) / 100,
    energy: Math.round((Number(axesNow.axes?.arousal) || 0.5) * 100) / 100,
  };
  let wroteGroups = 0;
  for (const gid of groups) {
    try {
      // 同群同事件不重复写：按 detail+hour 去重（防止状态被回滚后重复写）
      const rows = readTodayLifeRows(base, deps, gid, date);
      const dup = rows.some((r) => String(r.activity || '') === ev.activity && String(r.detail || '') === ev.detail && Number(r.hour) === p.hour);
      if (dup) continue;
      const w = appendLifeRow(deps, gid, {
        at: now, hour: p.hour, activity: ev.activity, detail: ev.detail, mood: moodSnap, dayKey: date,
      });
      if (w && w.ok) wroteGroups += 1;
    } catch { /* 单群失败不影响其它群与状态 */ }
  }

  // ② 记 state.recent（倒序，最多 12 条）
  const recent = Array.isArray(st.recent) ? st.recent.slice() : [];
  if (!recent.some((x) => x && x.key === ev.key)) recent.unshift({ ...ev, at: now });
  st.recent = recent.slice(0, 12);
  st.lastTick = { date, key: ev.key };

  // ③ 生活→情绪（每事件一次）+ 八维
  if (st.lastMoodKey !== ev.key) {
    const m = applyLifeMood({ deps, event: ev, now });
    if (m.ok) st.lastMoodKey = ev.key;
    try {
      const ax = currentAxes(deps);
      const d = writeDayDims({ deps, date, axes: ax.axes, busy: ev.busy, samples: (Number(ax.samples) || 0) + 1 });
      if (d.ok) st.lastDimsDate = date;
    } catch { /* 八维写失败不影响生活流 */ }
  }
  writeState(dataRoot, st);
  base?.diag?.('life.tick', { date, key: ev.key, activity: ev.activity, groups: wroteGroups });
  return { ok: true, date, block, event: ev, recorded: true, wrote: wroteGroups > 0, groups, reason: wroteGroups > 0 ? 'written' : 'no-groups' };
}

/**
 * 取「今天她做了什么」：优先群生活流，没有就用 state.recent（全局）。
 *
 * @param {{base:object, deps:object, dataRoot:string, cfg:object, groupId:string, limit?:number, now?:number}} p
 * @returns {{found:boolean, count:number, items:Array<object>, source:'group'|'global'}}
 */
export function todayLife({ base, deps, dataRoot, cfg, groupId, limit = 15, now = Date.now() } = {}) {
  const date = dayKey(now, cfg?.timezone);
  const cap = Math.min(Math.max(Number(limit) || 15, 1), 40);
  let rows = [];
  if (groupId) rows = readTodayLifeRows(base, deps, groupId, date);
  // 过滤 chat 统计行：/生活流 展示的是「她自己做的事」，群聊统计单列说明
  const own = rows.filter((r) => String(r.activity || '') !== 'chat');
  if (own.length) {
    const items = own.slice(-cap).map((r) => ({
      hour: Number(r.hour) || 0,
      activity: String(r.activity || ''),
      detail: String(r.detail || ''),
    }));
    return { found: true, count: own.length, items, source: 'group' };
  }
  // 回退：全局最近事件（只取今天的）
  const st = readState(dataRoot);
  const items = (Array.isArray(st.recent) ? st.recent : [])
    .filter((e) => e && String(e.date || '') === date)
    .slice(0, cap)
    .map((e) => ({ hour: Number(String(e.start || '0:0').split(':')[0]) || 0, activity: String(e.activity || ''), detail: String(e.detail || '') }));
  return { found: items.length > 0, count: items.length, items, source: 'global' };
}

export default { eventKeyOf, currentBlockOf, prevBlockOf, eventOfBlock, knownGroups, readTodayLifeRows, tick, todayLife };
