/**
 * life-sim/heartbeat — 生活事件驱动的冒泡（非定时）
 *
 * 触发条件（全部满足）：
 *   ① 当前处于计划里的「冒泡窗」：正在做的这段活动 bubble=true 且已进行 ≥10 分钟，
 *      或上一段 bubble=true 且刚结束 ≤20 分钟（做完一件事想看看群）
 *   ② 该事件还没冒过（同群同事件只冒一次）
 *   ③ 不在静默时段（默认 23:00–09:00）
 *   ④ 群最近 activeWindowMs 内有消息（死群不打扰）
 *   ⑤ 距群里最后一条消息 ≥ minQuietMs（不打断正在聊的天）
 *   ⑥ 每群每日 ≤ groupDailyCap、两次之间 ≥ groupMinGapMs
 *   ⑦ 全局主动预算（speak-budget + roam 的 lastProactiveAt）：最小间隔 globalMinGapMs、每日上限 globalDailyCap
 *   ⑧ 一次 tick 最多冒 1 个群（选最近活跃的）
 *
 * 通过后走 base.promptAgent（她自己生成回复，可 [[NOREPLY]]），绝不原样发提示词。
 * 手动 /主动：manual 跳过 ④⑥ 的配额；force 跳过 ⑦；ignoreSleepWindow 跳过 03。
 *
 * @module dsh-bnnqqbot/life-sim/heartbeat
 */
import { dayKey, shParts, minutesOf } from './util.mjs';
import { readPlan, readState, writeState } from './store.mjs';
import { currentBlockOf, prevBlockOf, eventOfBlock, eventKeyOf } from './tick.mjs';
import { ACTIVITY_LABELS } from './materials.mjs';
import { readHistoryRows } from './caps.mjs';
import { speakAcquire, speakCommit, SPEAK_FEATURES } from './caps.mjs';

/** 静默时段判断（跨零点）。 */
export function inQuietHours(hour, quiet) {
  const s = Number(quiet?.start);
  const e = Number(quiet?.end);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false;
  if (s === e) return false;
  const h = ((Number(hour) % 24) + 24) % 24;
  return s < e ? (h >= s && h < e) : (h >= s || h < e);
}

/**
 * 找可冒泡的事件（当前或刚结束的 bubble 块）。
 *
 * @returns {{event:object, blockId:string, key:string, why:string}|null}
 */
export function bubbleCandidate({ plan, date, minutes }) {
  if (!plan || !Array.isArray(plan.blocks)) return null;
  const cur = currentBlockOf(plan, minutes);
  if (cur && cur.bubble === true) {
    const s = minutesOf(cur.start);
    if (Number.isFinite(s) && minutes - s >= 10) {
      const ev = eventOfBlock(plan, cur, date);
      return { event: ev, blockId: cur.id, key: eventKeyOf(date, cur.id), why: 'current' };
    }
  }
  const prev = prevBlockOf(plan, minutes);
  if (prev && prev.bubble === true) {
    const e = minutesOf(prev.end);
    if (Number.isFinite(e) && minutes - e <= 20) {
      const ev = eventOfBlock(plan, prev, date);
      return { event: ev, blockId: prev.id, key: eventKeyOf(date, prev.id), why: 'just-finished' };
    }
  }
  return null;
}

/**
 * 拼「生活心跳」给 agent 的提示（不直接发群）。
 *
 * @param {{why:string, event:object}} cand
 * @param {{cfg?:object, now?:number, interests?:object, moodWords?:string[], prevEvent?:object}} [extra]
 * @returns {string}
 */
export function buildHeartbeatPrompt(cand, extra = {}) {
  const ev = cand?.event || {};
  const place = ev.place ? '在' + ev.place : '';
  const what = (ev.detail || '').trim() || (ACTIVITY_LABELS[ev.activity] || ev.activity || '忙自己的事');
  const who = Array.isArray(ev.people) && ev.people.length ? '，和' + ev.people.join('、') + '一起' : '';
  const lines = [];
  lines.push('【生活心跳】' + (cand?.why === 'just-finished' ? '你刚做完一件事：' : '你正在做的事：') + what + (place ? '（' + place + who + '）' : (who ? '（' + who.replace('，', '') + '）' : '')));
  if (extra.moodWords && extra.moodWords.length) lines.push('你此刻的状态：' + extra.moodWords.join('、') + '。');
  if (extra.interests && Array.isArray(extra.interests.likes) && extra.interests.likes.length) {
    lines.push('最近你感兴趣的事：' + extra.interests.likes.slice(0, 8).join('、') + '（只是你最近在想的事，不一定非要说）。');
  }
  lines.push('你现在想打开手机，看看群里有没有人在说话。');
  lines.push('如果群里有合适的话题，就用你自己的语气自然地说一句，像真人忙里偷闲看一眼手机；');
  lines.push('说话要像你：轻一点、带点玩笑，但不要刻意卖萌，不要提「生活计划/生活流」这些词。');
  lines.push('如果觉得现在没什么好说的，就只回复 [[NOREPLY]]，不用勉强。');
  return lines.join(String.fromCharCode(10));
}

/** 群最近一条消息的时间（毫秒）；没有返回 0。 */
export function lastMessageAt(deps, gid, now = Date.now(), tz) {
  try {
    const day = dayKey(now, tz);
    const r = readHistoryRows(deps, gid, day);
    let last = 0;
    for (const row of (r.rows || [])) {
      const t = Number(row.t) || 0;
      if (t > last) last = t;
    }
    // 跨天（凌晨 0 点刚过）：再看昨天最后一条
    if (!last) {
      const y = dayKey(now - 86400_000, tz);
      const ry = readHistoryRows(deps, gid, y);
      for (const row of (ry.rows || [])) {
        const t = Number(row.t) || 0;
        if (t > last) last = t;
      }
    }
    return last;
  } catch { return 0; }
}

/**
 * 检查冒泡闸门并执行（一次最多一个群）。
 *
 * @param {{
 *   base:object, deps:object, dataRoot:string, botRoot:string, cfg:object,
 *   now?:number, plan?:object, state?:object, manual?:boolean, force?:boolean,
 *   ignoreSleepWindow?:boolean, groupId?:string, activeWindowMs?:number,
 * }} p
 * @returns {Promise<{ok:boolean, sent:number, detail:string, reasons?:Array<string>}>}
 */
export async function checkHeartbeat({
  base, deps, dataRoot, cfg, now = Date.now(), plan, state,
  manual = false, force = false, ignoreSleepWindow = false, groupId = '', context = null,
} = {}) {
  const tz = cfg?.timezone;
  const date = dayKey(now, tz);
  const p = shParts(now, tz);
  const st = state || readState(dataRoot);
  const pl = plan || readPlan(dataRoot, date);
  if (!pl) return { ok: true, sent: 0, detail: '没有今日计划，不冒泡' };
  if (!cfg?.enabled) return { ok: true, sent: 0, detail: '生活模拟已关闭' };

  // ③ 静默时段
  if (!manual && !ignoreSleepWindow && inQuietHours(p.hour, cfg.quietHours)) {
    return { ok: true, sent: 0, detail: '静默时段，不冒泡' };
  }
  // ① 冒泡窗
  const cand = bubbleCandidate({ plan: pl, date, minutes: p.minutes });
  if (!cand) return { ok: true, sent: 0, detail: '此刻没有冒泡窗' };

  // ④ 活跃群
  let groups = [];
  try {
    if (groupId) groups = [String(groupId)];
    else if (base && typeof base.listActiveGroups === 'function') {
      const hours = Math.max(1, Math.ceil((Number(cfg.activeWindowMs) || 3 * 3600_000) / 3600_000));
      groups = base.listActiveGroups(hours).map(String).filter(Boolean);
    }
  } catch { groups = []; }
  if (groups.length === 0) return { ok: true, sent: 0, detail: '没有活跃群' };

  // 候选排序：最近有消息的优先；同群冷却中/已达上限的跳过
  const scored = [];
  const reasons = [];
  for (const gid of groups) {
    const lastAt = lastMessageAt(deps, gid, now, tz);
    if (!manual && !force) {
      // ⑤ 静默分钟
      if (lastAt > 0 && now - lastAt < (Number(cfg.minQuietMs) || 15 * 60_000)) { reasons.push(gid.slice(0, 6) + ':chatting'); continue; }
      // ④ 活跃窗口
      if (lastAt > 0 && now - lastAt > (Number(cfg.activeWindowMs) || 3 * 3600_000)) { reasons.push(gid.slice(0, 6) + ':inactive'); continue; }
    }
    const rec = st.bubbles && st.bubbles[gid] && typeof st.bubbles[gid] === 'object' ? st.bubbles[gid] : null;
    if (!manual && !force && rec) {
      if (rec.date === date && Number(rec.count) >= (Number(cfg.groupDailyCap) || 2)) { reasons.push(gid.slice(0, 6) + ':daily-cap'); continue; }
      if (rec.lastAt && now - Number(rec.lastAt) < (Number(cfg.groupMinGapMs) || 90 * 60_000)) { reasons.push(gid.slice(0, 6) + ':gap'); continue; }
      if (rec.lastEventKey === cand.key) { reasons.push(gid.slice(0, 6) + ':same-event'); continue; }
    }
    // roam 主动逛刚说过话 → 让路（跨功能不撞车）
    if (!manual && !force) {
      try {
        const roam = base?.roamOf ? base.roamOf(gid) : null;
        if (roam && Number(roam.lastProactiveAt) > 0 && now - Number(roam.lastProactiveAt) < (Number(cfg.globalMinGapMs) || 2 * 3600_000)) {
          reasons.push(gid.slice(0, 6) + ':roam-recent'); continue;
        }
      } catch { /* ignore */ }
    }
    scored.push({ gid, lastAt });
  }
  scored.sort((a, b) => b.lastAt - a.lastAt);
  if (scored.length === 0) return { ok: true, sent: 0, detail: '冒泡闸门未通过', reasons };

  const target = scored[0].gid;
  // ⑦ 全局主动预算
  if (!manual && !force) {
    try {
      const acq = speakAcquire(deps, target, SPEAK_FEATURES.HEARTBEAT, {
        globalMinGapMs: Number(cfg.globalMinGapMs) || undefined,
        globalDailyCap: Number(cfg.globalDailyCap) || undefined,
      });
      if (!acq.allowed) return { ok: true, sent: 0, detail: '全局发言预算不足：' + acq.reason, reasons: reasons.concat('global:' + acq.reason) };
    } catch (e) {
      base?.diag?.('life.heartbeat.budget-fail', { error: e instanceof Error ? e.message : String(e) });
    }
  }

  // 构造给 agent 的提示（不直接发群）
  const prompt = buildHeartbeatPrompt(cand, { cfg, deps, now, ...(context && typeof context === 'object' ? context : {}) });

  let sent = 0;
  let failReason = '';
  try {
    if (!base || typeof base.promptAgent !== 'function') { failReason = 'no-promptAgent'; }
    else {
      const r = await base.promptAgent({ scope: 'group', targetId: target, text: prompt, tag: 'life-heartbeat' });
      if (r && r.ok === true) sent = 1;
      else failReason = String(r?.error || 'promptAgent-failed');
    }
  } catch (e) {
    failReason = e instanceof Error ? e.message : String(e);
  }
  if (sent) {
    // 记账：每群每日计数 + 全局预算
    const rec = st.bubbles && st.bubbles[target] && typeof st.bubbles[target] === 'object' ? st.bubbles[target] : {};
    const count = rec.date === date ? Number(rec.count) || 0 : 0;
    st.bubbles = { ...(st.bubbles || {}), [target]: { date, count: count + 1, lastAt: now, lastEventKey: cand.key } };
    writeState(dataRoot, st);
    if (!manual && !force) {
      try { speakCommit(deps, target, SPEAK_FEATURES.HEARTBEAT); } catch { /* ignore */ }
    }
    try {
      if (base && typeof base.updateRoam === 'function') {
        await base.updateRoam(target, (cur) => ({ ...cur, lastProactiveAt: now }));
      }
    } catch { /* ignore */ }
    base?.diag?.('life.heartbeat.sent', { gid: target.slice(0, 8), key: cand.key, why: cand.why });
  } else {
    base?.diag?.('life.heartbeat.fail', { gid: target.slice(0, 8), error: failReason });
  }
  return {
    ok: sent > 0,
    sent,
    detail: sent ? '生活心跳：对 ' + target.slice(0, 8) + ' 冒泡（' + cand.why + '）' : '生活心跳失败：' + (failReason || '未知'),
    ...(reasons.length ? { reasons } : {}),
  };
}

export default { inQuietHours, bubbleCandidate, lastMessageAt, buildHeartbeatPrompt, checkHeartbeat };
