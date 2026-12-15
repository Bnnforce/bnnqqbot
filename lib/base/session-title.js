/**
 * base/session-title — QQ 会话 → DSH 会话标题
 *
 * 主人要求（2026-12-12）：dsh 里 qqbot 会话自动改群名称。
 *
 * 用宿主 sessionTitle 服务（DSH 公开接口）：
 *   const titles = ctx.get('sessionTitle');
 *   titles.rename(session, '群名');
 *
 * 名字来源优先级：
 *   1. QQ 群名（能拿到时）
 *   2. 群 openid 前 8 位 + 后缀（拿不到群名时）
 *   3. 私聊：对方昵称 > openid 前 8 位
 *
 * 只在"标题为空/自动生成"时改名，不覆盖用户手动改过的。
 */
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { diag } from '../transport/diag.js';
import { join, dirname } from 'node:path';
import { resolveGroupTitle } from './group-alias.js';

/** 最近改名尝试的诊断记录（环形，最多 20 条） */
const TITLE_LOG = [];

/** 记录一次改名尝试 */
function record(entry) {
  TITLE_LOG.push({ at: Date.now(), ...entry });
  if (TITLE_LOG.length > 20) TITLE_LOG.shift();
  // 同时落盘：内存环重启就没了，实机验证必须能回看
  try {
    diag('session-title', {
      key: String(entry.sessionKey ?? '').slice(-12),
      title: String(entry.title ?? '').slice(0, 24),
      ok: entry.ok === true,
      reason: String(entry.reason ?? '').slice(0, 40),
    });
  } catch { /* 诊断失败不影响主流程 */ }
}

/** 记录一次改名尝试（供外部诊断用：开关关闭、无 agent 等提前返回路径）。 */
export function recordTitle(entry) {
  try { record(entry); } catch { /* 诊断失败不影响主流程 */ }
}

/** 读诊断：面板显示标题为什么没改 */
export function titleDiagnostics() {
  return [...TITLE_LOG].reverse();
}

/** 已知用户手动改过的标题（记忆在这里，避免覆盖）。 */
function overridesFile(dataRoot) {
  return join(dataRoot || '', 'state', 'session-titles.json');
}

function readOverrides(dataRoot) {
  try {
    const j = JSON.parse(readFileSync(overridesFile(dataRoot), 'utf8'));
    return j && typeof j === 'object' ? j : {};
  } catch { return {}; }
}

function writeOverrides(dataRoot, map) {
  try {
    const f = overridesFile(dataRoot);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, JSON.stringify(map, null, 2) + '\n', 'utf8');
    return true;
  } catch { return false; }
}

/** 记录某个会话标题是用户手动设的（别自动改）。 */
export function markUserRenamed(dataRoot, sessionKey, title) {
  const m = readOverrides(dataRoot);
  m[String(sessionKey)] = { title: String(title), at: Date.now() };
  return writeOverrides(dataRoot, m);
}

/** 该会话是否被用户手动改过。 */
export function isUserRenamed(dataRoot, sessionKey) {
  const m = readOverrides(dataRoot);
  return Boolean(m[String(sessionKey)]);
}

/**
 * 群/私聊显示名。
 *
 * 优先级：显式群名 > 别名表 > 台账最活跃成员 > openid 后 6 位。
 * QQ 开放平台不提供群名，所以前两级只能靠别名表与台账。
 *
 * @param {{scope?:string, peerId?:string, name?:string, dataRoot?:string}} p
 */
export function displayNameOf({ scope, peerId, name, dataRoot } = {}) {
  const explicit = String(name || '').trim();
  if (explicit) return explicit;
  if (dataRoot && peerId) {
    try {
      const r = resolveGroupTitle({ dataRoot, groupId: peerId, scope });
      if (r.title) return r.title;
    } catch { /* 回落 */ }
  }
  const id = String(peerId || '');
  return (scope === 'c2c' ? '私聊-' : '群-') + (id.slice(-6) || '未知');
}

/**
 * 尝试改会话标题（fail-soft：任何异常只返回 false）。
 *
 * @param {{agentCtx:object, session:object, title:string, dataRoot:string, sessionKey:string, logger?:object}} p
 * @returns {{ok:boolean, reason?:string}}
 */
export function applySessionTitle({ agentCtx, session, title, dataRoot, sessionKey, logger } = {}) {
  const t = String(title || '').trim();
  if (!t || !session) return { ok: false, reason: 'no-title' };
  if (isUserRenamed(dataRoot, sessionKey)) {
    record({ sessionKey, title: t, ok: false, reason: 'user-renamed' });
    return { ok: false, reason: 'user-renamed' };
  }

  let service;
  try {
    service = typeof agentCtx.get === 'function' ? agentCtx.get('sessionTitle') : null;
  } catch { service = null; }
  if (!service || typeof service.rename !== 'function') {
    record({ sessionKey, title: t, ok: false, reason: 'no-service' });
    return { ok: false, reason: 'no-service' };
  }

  try {
    service.rename(session, t);
    record({ sessionKey, title: t, ok: true, reason: '' });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    record({ sessionKey, title: t, ok: false, reason: 'rename-failed: ' + msg.slice(0, 120) });
    try { logger?.warn?.('[标题] 改失败：' + msg); } catch { /* ignore */ }
    return { ok: false, reason: 'rename-failed' };
  }
}
