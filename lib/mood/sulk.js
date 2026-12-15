/**
 * mood/sulk — 被冷落后的"小脾气"（旧插件 sulk 的克制版）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么做
 *   旧插件 r4 有 `sulk.js`：cooldown 到期后第一次正常回复，强制注入一次
 *   小脾气前缀（「哼，刚才没人理我」）。对照表里这一项是 ❌ 缺失。
 *
 * ── 但要克制 ──────────────────────────────────────────────────────────────
 *   旧实现依赖 heartbeat 的 waiting/cooldown/cold 三态状态机（25KB）。
 *   那套东西在主动说话有配额体系的新插件里会冲突，而且"装死 → 被冷落 → 生气"
 *   这个链路对用户体验是负面的：用户可能只是去吃饭了。
 *
 *   所以这里只保留**最轻的一层**，语义改成「她刚才很想说话但没人接」：
 *     · 她主动说过一次话（proactive 或 promptAgent），之后 N 分钟群里没人回应
 *     · 下一次有人说话时，她可以带一点点"刚才没人理我"的语气
 *     · 只在**确实是她主动开口**时触发（被动回复别人不算被冷落）
 *     · 最多影响一句话，且 24 小时内只出现一次
 *     · 默认**关闭**，需要主人在配置里开 —— 因为这是很有争议的行为
 *
 * ── 明确不做 ──────────────────────────────────────────────────────────────
 *   · 不做"拒绝回复"（那会让用户觉得机器人坏了）
 *   · 不做多轮冷战、不做惩罚性延迟
 *   · 不改任何输出内容，只提供一句可选的语气提示
 *
 * @module dsh-bnnqqbot/mood/sulk
 */

import { join } from 'node:path';
import { readJson, writeJsonAtomic } from '../base/store.js';
import { diag } from '../transport/diag.js';

/** 被冷落判定窗口：她主动说话后这么久没人接，才算"被冷落"。 */
const NEGLECT_WINDOW_MS = 20 * 60 * 1000;
/** 小脾气有效期：过了这个时间就不提了（别记仇一整天）。 */
const SULK_TTL_MS = 3 * 60 * 60 * 1000;
/** 同一群两次小脾气的最小间隔（一天一次）。 */
const SULK_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** 每群状态：{ lastProactiveAt, pendingSince, lastSulkAt } */
const state = new Map();

/**
 * 状态文件路径。
 *
 * @param {object} deps
 * @returns {string|null}
 */
function statePath(deps) {
  const root = String(deps?.dataRoot ?? deps?.paths?.userData ?? '');
  if (!root) return null;
  return join(root, 'state', 'sulk.json');
}

/**
 * 从磁盘载入（进程启动后第一次用）。
 *
 * @param {object} deps
 */
function ensureLoaded(deps) {
  if (state.loaded === true) return;
  state.loaded = true;
  const p = statePath(deps);
  if (!p) return;
  const raw = readJson(p, null);
  if (!raw || typeof raw !== 'object') return;
  for (const [gid, v] of Object.entries(raw)) {
    if (v && typeof v === 'object') state.set(gid, v);
  }
}

/**
 * 落盘（失败不抛，最多丢一次小脾气）。
 *
 * @param {object} deps
 */
function persist(deps) {
  const p = statePath(deps);
  if (!p) return;
  const out = {};
  for (const [gid, v] of state) {
    if (gid === 'loaded') continue;
    out[gid] = v;
  }
  try { writeJsonAtomic(p, out); } catch { /* 丢一次状态不影响聊天 */ }
}

/**
 * 她主动说了一句话 —— 记下时间点，等看看有没有人接。
 *
 * @param {object} deps
 * @param {{groupId:string, now?:number}} p
 */
export function noteProactiveSpoken(deps, p) {
  const gid = String(p?.groupId || '');
  if (!gid) return;
  ensureLoaded(deps);
  const now = Number(p?.now) || Date.now();
  const cur = state.get(gid) ?? {};
  state.set(gid, { ...cur, lastProactiveAt: now, pendingSince: now });
  persist(deps);
}

/**
 * 有人说话了 —— 判断她要不要带一点小脾气。
 *
 * 返回的文本由 prompt 层注入；返回空串表示不需要。
 *
 * @param {object} deps
 * @param {{groupId:string, now?:number, config?:object}} p
 * @returns {{text:string, reason:string}}
 */
export function consumeSulk(deps, p) {
  const cfg = p?.config ?? deps?.config ?? {};
  // 默认关闭：这是有争议的行为，主人明确开了才生效
  if (cfg.sulkEnabled !== true) return { text: '', reason: 'disabled' };

  const gid = String(p?.groupId || '');
  if (!gid) return { text: '', reason: 'no-group' };
  ensureLoaded(deps);

  const now = Number(p?.now) || Date.now();
  const cur = state.get(gid) ?? {};

  // 有 pending 且已经过了"被冷落窗口"但还没超时
  const pending = Number(cur.pendingSince) || 0;
  if (!pending) return { text: '', reason: 'no-pending' };

  const waited = now - pending;
  if (waited < NEGLECT_WINDOW_MS) {
    // 还没等到"被冷落"的程度就有人接了 → 清除 pending
    state.set(gid, { ...cur, pendingSince: 0 });
    persist(deps);
    return { text: '', reason: 'answered-in-time' };
  }
  if (waited > SULK_TTL_MS) {
    state.set(gid, { ...cur, pendingSince: 0 });
    persist(deps);
    return { text: '', reason: 'expired' };
  }
  const lastSulk = Number(cur.lastSulkAt) || 0;
  if (lastSulk > 0 && now - lastSulk < SULK_COOLDOWN_MS) {
    state.set(gid, { ...cur, pendingSince: 0 });
    persist(deps);
    return { text: '', reason: 'cooldown' };
  }

  // 触发一次
  state.set(gid, { ...cur, pendingSince: 0, lastSulkAt: now });
  persist(deps);
  diag('mood.sulk', { group: gid.slice(0, 8), waitedMin: Math.round(waited / 60000) });
  return {
    text: '（你刚才想说话但没人接，等了 ' + Math.round(waited / 60000) + ' 分钟。'
      + '可以带一点点"刚才没人理我"的语气，但别真的生气、别说教、别重复提。'
      + '这句是给你自己的提示，不要说出来。）',
    reason: 'fired',
  };
}

/** 测试用：重置内存状态。 */
export function resetSulkState() {
  state.clear();
  state.loaded = false;
}

export default { noteProactiveSpoken, consumeSulk, resetSulkState };
