/**
 * newcomer/welcome — 新人入群欢迎
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么需要
 *   旧插件 r4 有 `newcomer.js`（新人入群时由她主动说一句欢迎）。
 *   迁移到新插件后，`member_join` 事件只用来**记台账**（setMemberPresence），
 *   从来不发话 —— 群里进了新人也毫无反应，对照表里这一项是 ❌ 缺失。
 *
 * ── 设计取舍 ──────────────────────────────────────────────────────────────
 *   · 不走 sendProactive 直接发模板文案 —— 那样每来一个人都是同一句话，
 *     一眼就看出是机器人。走 promptAgent 让她自己说，带人格。
 *   · 但要有**防刷屏**：拉群/批量进人时可能连发十几条。这里做三道闸：
 *       ① 每群每 N 分钟最多欢迎 1 次（默认 10 分钟）
 *       ② 同一批进群（30 秒内多个）只欢迎第一个
 *       ③ 每群每天上限（默认 5 次）
 *   · 只对**真人群员**生效，机器人自己进群走 bot_join（另有处理），不重复。
 *
 * @module dsh-bnnqqbot/newcomer/welcome
 */

import { diag } from '../transport/diag.js';

/** 同群两次欢迎的最小间隔（默认 10 分钟，可被 newcomer.gapMin 覆盖）。 */
let MIN_GAP_MS = 10 * 60 * 1000;
/** 同一个"批次"的判定窗口：这段时间内的多个入群算一次。 */
const BATCH_WINDOW_MS = 30 * 1000;
/** 每群每天的欢迎次数上限（默认 5，0 = 关闭欢迎；可被 newcomer.dailyCap 覆盖）。 */
let DAILY_CAP = 5;
/** 应用面板配置（启动时/每次事件前调用都可，非法值忽略） */
export function configureNewcomer(cfg = {}) {
  const gap = Number(cfg.gapMin);
  if (Number.isFinite(gap) && gap >= 1 && gap <= 120) MIN_GAP_MS = gap * 60 * 1000;
  const cap = Number(cfg.dailyCap);
  if (Number.isFinite(cap) && cap >= 0 && cap <= 20) DAILY_CAP = Math.floor(cap);
}

/** 每群最后一次欢迎时间。 */
const lastWelcomeAt = new Map();
/** 每群正在处理的批次（防并发重复）。 */
const batchLocks = new Map();
/**
 * 每日计数（gid|YYYY-MM-DD → 次数）。
 *
 * ⚠️ 必须声明在 shouldWelcome **之前**：它是 const，放在函数后面会落进
 * Temporal Dead Zone —— 运行时访问抛 ReferenceError，而外层 try/catch
 * 一吞，就变成"每日上限永远不生效"（实测两天都返回 ready）。
 */
const dayCounts = new Map();
/**
 * 每日计数按「群|日期」存，跨天不清会一直攒（一天一条/群，长跑多年也不多但无界）。
 * 超过 200 条时机会性清理：只保留今天的键。
 */
const MAX_DAY_COUNTS = 200;
function pruneDayCounts(now) {
  // 调用点在计数 +1 之前，所以留一个空位：删到 MAX_DAY_COUNTS - 1，set 后正好 MAX_DAY_COUNTS。
  if (dayCounts.size < MAX_DAY_COUNTS) return;
  const today = dayKey(now);
  for (const k of dayCounts.keys()) if (!k.endsWith('|' + today)) dayCounts.delete(k);
  // 同一天很多群同时进人时，光删旧日期不够 —— 按插入顺序硬删最旧的，保持硬上限。
  for (const k of dayCounts.keys()) {
    if (dayCounts.size < MAX_DAY_COUNTS) break;
    dayCounts.delete(k);
  }
}

/**
 * 判断这次入群要不要欢迎。
 *
 * 纯函数（除了读写模块级 Map，不碰磁盘），方便测试。
 *
 * @param {string} groupId
 * @param {number} now
 * @returns {{yes:boolean, reason:string}}
 */
export function shouldWelcome(groupId, now) {
  const gid = String(groupId || '');
  if (!gid) return { yes: false, reason: 'no-group' };
  // 计数清理放在最前：不管这次走哪个分支（被批处理/间隔挡住）都要清理，
  // 否则大批群同时进人时计数器会一直攒到下一天。
  pruneDayCounts(now);

  // ① 批处理窗口：同一批只欢迎一次
  const lock = batchLocks.get(gid);
  if (lock !== undefined && now - lock < BATCH_WINDOW_MS) {
    return { yes: false, reason: 'batch' };
  }

  const last = lastWelcomeAt.get(gid) ?? 0;
  // ② 最小间隔
  if (last > 0 && now - last < MIN_GAP_MS) return { yes: false, reason: 'interval' };
  // 上限 0 = 关闭欢迎（首个人也要挡住）
  if (DAILY_CAP <= 0) return { yes: false, reason: 'daily-cap' };

  // ③ 每日上限（按本地日期分桶，用时间戳推导）
  const sameDay = last > 0 && dayKey(last) === dayKey(now);
  if (sameDay) {
    // 这里不额外维护计数器：间隔 10 分钟 + 每天 5 次 = 一天最多 144 次，
    // 但实际群不会一直进人；用 lastWelcomeAt 的简单计数即可
    const countKey = gid + '|' + dayKey(now);
    const n = (dayCounts.get(countKey) ?? 0);
    if (n >= DAILY_CAP) return { yes: false, reason: 'daily-cap' };
  }
  return { yes: true, reason: 'ready' };
}

/** 本地日期键。 */
function dayKey(ts) {
  const d = new Date(ts);
  const q = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + q(d.getMonth() + 1) + '-' + q(d.getDate());
}

/**
 * 处理一次入群事件：符合条件就让她说一句欢迎。
 *
 * @param {{deps:object, promptAgent:Function, groupId:string, memberId:string, memberName?:string, now?:number, logger?:object}} p
 * @returns {Promise<{ok:boolean, sent?:boolean, reason?:string, error?:string}>}
 */
export async function handleMemberJoin(p) {
  const groupId = String(p?.groupId || '');
  const memberId = String(p?.memberId || '');
  const now = Number(p?.now) || Date.now();
  if (!groupId || !memberId) return { ok: true, sent: false, reason: 'missing-id' };

  const gate = shouldWelcome(groupId, now);
  if (!gate.yes) {
    diag('newcomer.skip', { group: groupId.slice(0, 8), reason: gate.reason });
    return { ok: true, sent: false, reason: gate.reason };
  }

  const promptAgent = p.promptAgent;
  if (typeof promptAgent !== 'function') {
    return { ok: false, sent: false, error: '缺少 promptAgent 能力' };
  }

  // 占位：先标记，避免并发重复
  batchLocks.set(groupId, now);
  lastWelcomeAt.set(groupId, now);
  const countKey = groupId + '|' + dayKey(now);
  dayCounts.set(countKey, (dayCounts.get(countKey) ?? 0) + 1);

  const name = String(p.memberName || '').trim();
  const lines = [
    '【系统提示 · 不是群友说的话】',
    '',
    '群里刚进来了一个人' + (name ? '：' + name : '') + '。',
    '',
    '用你自己的方式打个招呼（一句话，≤30 字）：',
    '· 像老朋友招呼新来的人，别用「欢迎加入本群」这种模板话',
    '· 不要自我介绍超过半句，不要报群规，不要问"有什么可以帮你"',
    '· 如果这个群一直很安静，就简单点，别太热情',
    '· 绝对不要 @ 人',
  ];

  try {
    const r = await promptAgent({ scope: 'group', targetId: groupId, text: lines.join('\n'), tag: 'newcomer' });
    if (!r || r.ok === false) {
      // 注入失败：回滚计数，下次还能再试
      dayCounts.set(countKey, Math.max(0, (dayCounts.get(countKey) ?? 1) - 1));
      lastWelcomeAt.delete(groupId);
      batchLocks.delete(groupId);
      diag('newcomer.fail', { group: groupId.slice(0, 8), error: String(r?.error || 'unknown').slice(0, 80) });
      return { ok: false, sent: false, error: r?.error || 'promptAgent 失败' };
    }
    diag('newcomer.sent', { group: groupId.slice(0, 8), member: memberId.slice(-8) });
    return { ok: true, sent: true };
  } catch (e) {
    dayCounts.set(countKey, Math.max(0, (dayCounts.get(countKey) ?? 1) - 1));
    lastWelcomeAt.delete(groupId);
    batchLocks.delete(groupId);
    return { ok: false, sent: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 测试用：重置模块级状态。 */
export function resetNewcomerState() {
  lastWelcomeAt.clear();
  batchLocks.clear();
  dayCounts.clear();
}

/** 每日计数规模（压测/诊断用）。 */
export function newcomerStats() {
  return { dayCounts: dayCounts.size, lastWelcome: lastWelcomeAt.size, locks: batchLocks.size };
}
export default { shouldWelcome, handleMemberJoin, resetNewcomerState, newcomerStats, configureNewcomer };
