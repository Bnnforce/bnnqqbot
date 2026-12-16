/**
 * life-sim/inject — 被动紧凑注入（每轮 1–2 行）
 *
 * 目的：让她「此刻正在过自己的生活」，聊天时自然带出，而不是随时待命。
 * 约束：
 *   · 每轮只注入 1–2 行，硬上限 cfg.maxInjectChars（默认 300 字符），
 *     远低于人格卡运行时字符数的 30%（约 7200 字符）；详细内容走 read_life_detail 工具。
 *   · 没有计划/没有事件 → 返回空串（不编）。
 *   · 同一事件在文本里只出现一次。
 *
 * @module dsh-bnnqqbot/life-sim/inject
 */
import { dayKey, shParts, minutesOf, clip } from './util.mjs';
import { readPlan, readState } from './store.mjs';
import { currentBlockOf, prevBlockOf, eventOfBlock } from './tick.mjs';
import { currentAxes, moodWords } from './mood.mjs';
import { ACTIVITY_LABELS } from './materials.mjs';

/** 活动 → 自然描述。 */
function activityPhrase(activity) {
  const a = String(activity || '');
  const label = ACTIVITY_LABELS[a] || a;
  return label || '忙自己的事';
}

/**
 * 当前生活状态（结构化）：此刻 / 刚做完 / 接下来。
 *
 * @param {{dataRoot:string, cfg:object, now?:number, state?:object, plan?:object}} p
 */
export function lifeSnapshot({ dataRoot, cfg, now = Date.now(), state, plan } = {}) {
  const tz = cfg?.timezone;
  const date = dayKey(now, tz);
  const p = shParts(now, tz);
  const st = state || readState(dataRoot);
  const pl = plan || readPlan(dataRoot, date);
  if (!pl || !Array.isArray(pl.blocks)) return { date, hasPlan: false, now: null, prev: null, next: null, recent: [] };
  const cur = currentBlockOf(pl, p.minutes);
  const prev = cur ? prevBlockOf(pl, minutesOf(cur.start)) : prevBlockOf(pl, p.minutes);
  const next = pl.blocks.find((b) => minutesOf(b.start) > p.minutes) || null;
  return {
    date,
    hasPlan: true,
    now: cur ? eventOfBlock(pl, cur, date) : null,
    prev: prev ? eventOfBlock(pl, prev, date) : null,
    next: next ? eventOfBlock(pl, next, date) : null,
    recent: (Array.isArray(st.recent) ? st.recent : []).filter((e) => e && String(e.date || '') === date),
    summary: String(pl.summary || ''),
    source: String(pl.source || ''),
  };
}

/**
 * 本轮注入文本（1–2 行；无内容返回空串）。
 *
 * @param {{dataRoot:string, cfg:object, deps?:object, now?:number, state?:object, plan?:object}} p
 * @returns {string}
 */
export function turnText({ dataRoot, cfg, deps, now = Date.now(), state, plan } = {}) {
  try {
    const snap = lifeSnapshot({ dataRoot, cfg, now, state, plan });
    if (!snap.hasPlan) return '';
    const lines = [];
    if (snap.now) {
      const e = snap.now;
      const place = e.place ? '在' + e.place : '';
      const who = e.people && e.people.length ? '，和' + e.people.join('、') + '一起' : '';
      lines.push('此刻：' + activityPhrase(e.activity) + (place ? '（' + place + who + '）' : (who ? '（' + who.replace('，', '') + '）' : '')) + '——' + clip(e.detail, 70));
    } else if (snap.prev) {
      const e = snap.prev;
      lines.push('刚做完：' + activityPhrase(e.activity) + '——' + clip(e.detail, 70));
    } else if (snap.next) {
      const e = snap.next;
      lines.push('接下来：' + activityPhrase(e.activity) + '（' + e.start + ' 起）' + (e.detail ? '——' + clip(e.detail, 60) : ''));
    }
    if (snap.prev && snap.now) {
      // 上一件事只在跟此刻不同的时候补一句
      if (snap.prev.key !== snap.now.key) lines.push('上一件：' + activityPhrase(snap.prev.activity) + '——' + clip(snap.prev.detail, 50));
    }
    // 心情词（来自六轴，不暴露数值）
    try {
      const ax = currentAxes(deps);
      const w = moodWords(ax.axes);
      if (w.length) lines.push('状态：' + w.join('、'));
    } catch { /* 情绪不可用就不带 */ }
    if (!lines.length) return '';
    const body = '[她现在的生活]\n' + lines.join('\n');
    const max = Math.max(80, Number(cfg?.maxInjectChars) || 300);
    return clip(body, max);
  } catch {
    return '';
  }
}

/**
 * 详细生活信息（工具 read_life_detail 用）。
 *
 * @param {{dataRoot:string, cfg:object, deps?:object, groupId?:string, date?:string, now?:number}} p
 */
export function detailText({ dataRoot, cfg, deps, groupId, date, now = Date.now() } = {}) {
  const day = String(date || dayKey(now, cfg?.timezone));
  const plan = readPlan(dataRoot, day);
  const st = readState(dataRoot);
  const snap = lifeSnapshot({ dataRoot, cfg, now, state: st, plan });
  const today = (Array.isArray(st.recent) ? st.recent : []).filter((e) => e && String(e.date || '') === day);
  const lines = [];
  if (plan && Array.isArray(plan.blocks)) {
    lines.push('【' + day + ' 的安排】' + (plan.summary ? '（' + plan.summary + '）' : '') + ' [' + (plan.source === 'llm' ? 'LLM 计划' : '素材计划') + ']');
    for (const b of plan.blocks) {
      const mark = snap.now && snap.now.blockId === b.id ? ' ← 现在' : '';
      const tags = b.tags && b.tags.length ? '（' + b.tags.join('、') + '）' : '';
      const place = b.place ? ' @' + b.place : '';
      const ppl = b.people && b.people.length ? ' 与 ' + b.people.join('、') : '';
      lines.push('  ' + b.start + '-' + b.end + ' ' + activityPhrase(b.activity) + place + ppl + '：' + b.detail + tags + (b.bubble ? ' [想看看群]' : '') + mark);
    }
  } else {
    lines.push('【' + day + ' 的安排】还没有生成（生活模拟未跑或素材不足）。');
  }
  if (today.length) {
    lines.push('【今天已经做过的】');
    for (const e of today.slice(0, 8)) lines.push('  ' + e.start + '-' + e.end + ' ' + activityPhrase(e.activity) + (e.place ? ' @' + e.place : '') + '：' + e.detail);
  }
  const ax = currentAxes(deps);
  const w = moodWords(ax.axes);
  if (w.length) lines.push('【当前状态】' + w.join('、'));
  return lines.join('\n');
}

export default { lifeSnapshot, turnText, detailText };
