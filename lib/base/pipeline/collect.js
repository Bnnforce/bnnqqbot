/**
 * pipeline/collect — 事件 → 数据（内置自动收集）
 *
 * 这是"基础能力"：装好插件就自动跑，不需要模块。
 *   · 消息 → 消息存档（content/history/group_<gid>/<day>.jsonl，只追加）
 *   · 消息 → 成员台账（content/members/<gid>.json：昵称/首见/末见/消息数）
 *   · 进退群 → 台账上的 left 标记
 *
 * 数据形状与数据层的 kinds 对齐，面板可直接浏览；保留期由注册表管。
 *
 * @module dsh-bnnqqbot/base/pipeline/collect
 */
import { join } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { appendLine } from '../io/write.js';
import { readMembers, updateMembers } from '../kinds/members.js';
import { touchMember, setMemberPresence } from '../kinds/members-cache.js';

/** 日期键（YYYY-MM-DD，Asia/Shanghai 口径，与 persona 同源）。 */
export function dateKeyOf(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 消息 → 存档。
 *
 * @param {{deps:object, logger?:object}} p
 */
export function createArchiveOnMessage({ deps, logger }) {
  return async function onMessage(payload) {
    const groupId = String(payload.groupId ?? payload.peerId ?? '');
    if (!groupId) return;
    try {
      const dir = join(deps.paths.userData, 'content', 'history', 'group_' + groupId);
      const file = join(dir, dateKeyOf(payload.ts) + '.jsonl');
      mkdirSync(dir, { recursive: true });
      const line = JSON.stringify({
        id: String(payload.msgId ?? ''),
        s: String(payload.senderId ?? ''),
        n: String(payload.senderName ?? ''),
        t: Number(payload.ts) || Date.now(),
        k: String(payload.kind ?? 'text'),
        x: String(payload.text ?? ''),
      });
      const r = appendLine(file, line);
      if (!r.ok) throw new Error(r.error || '未知');
    } catch (error) {
      logger?.warn?.('[存档] 写入失败：' + (error instanceof Error ? error.message : String(error)));
    }
  };
}

/**
 * 消息 → 成员台账（读改写持锁，防丢更新）。
 *
 * @param {{deps:object, logger?:object}} p
 */
export function createMemberTouchOnMessage({ deps, logger }) {
  return async function onMessage(payload) {
    const groupId = String(payload.groupId ?? payload.peerId ?? '');
    const userId = String(payload.senderId ?? '');
    if (!groupId || !userId) return;
    // 内存态 + 800ms 去抖落盘。
    // 之前每条消息都 read+改+锁+fsync 写盘，真机在外部存储 上 10ms/条。
    touchMember(deps, groupId, userId, {
      name: String(payload.senderName ?? ''),
      ts: Number(payload.ts) || Date.now(),
      logger,
    });
  };
}

/**
 * 进群 → 台账新增。
 *
 * @param {{deps:object, logger?:object}} p
 */
export function createMemberJoinHandler({ deps, logger }) {
  return async function onMemberJoin(payload) {
    const groupId = String(payload.groupId ?? payload.peerId ?? '');
    const userId = String(payload.memberId ?? '');
    if (!groupId || !userId) return;
    const ts = Number(payload.ts) || Date.now();
    // 进出群是低频事件，同步落盘（也能立刻反映到内存态）
    setMemberPresence(deps, groupId, userId, { left: false, ts, logger });
  };
}

/**
 * 退群 → 台账打标记（不删，保留历史）。
 *
 * @param {{deps:object, logger?:object}} p
 */
export function createMemberLeaveHandler({ deps, logger }) {
  return async function onMemberLeave(payload) {
    const groupId = String(payload.groupId ?? payload.peerId ?? '');
    const userId = String(payload.memberId ?? '');
    if (!groupId || !userId) return;
    // 退群同样低频，同步落盘
    setMemberPresence(deps, groupId, userId, { left: true, ts: Number(payload.ts) || Date.now(), logger });
  };
}

/** 已记录过的群（面板/诊断用）。 */
export function listKnownGroups(deps) {
  const dir = join(deps.paths.userData, 'content', 'members');
  try {
    return readdirSync(dir).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5));
  } catch {
    return [];
  }
}
