/**
 * base/group-alias — 群别名（会话标题的数据来源）
 *
 * 为什么需要：QQ 开放平台的群消息只给 `group_openid`，**不提供群名**，
 * 也没有群信息接口。所以"会话标题 = 群名"拿不到真实群名。
 *
 * 方案：维护一份「群 openid → 别名」的表。
 *   1. 主人在面板或聊天里给群起名 → 用别名
 *   2. 没有别名 → 用台账里最活跃成员拼一个（如「小明等人的群」）
 *   3. 台账也空 → 退化成「群-<openid 后 6 位>」
 *
 * 别名表落在数据层：`content/aliases/groups.json`。
 *
 * @module dsh-bnnqqbot/base/group-alias
 */
import { join } from 'node:path';
import { readJson } from './io/read.js';
import { writeJsonAtomic } from './io/write.js';

/** 别名表文件的相对路径（相对数据根）。 */
export const ALIAS_REL = 'content/aliases/groups.json';

/**
 * 读别名表。
 *
 * @param {string} dataRoot
 * @returns {Record<string,string>}
 */
export function readAliases(dataRoot) {
  const j = readJson(join(dataRoot, ALIAS_REL), null);
  return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
}

/**
 * 设别名。
 *
 * @param {string} dataRoot
 * @param {string} groupId
 * @param {string} alias
 */
export function setAlias(dataRoot, groupId, alias) {
  const id = String(groupId ?? '').trim();
  const name = String(alias ?? '').trim().slice(0, 40);
  if (!id) return { ok: false, error: '缺 groupId' };
  const all = readAliases(dataRoot);
  if (!name) {
    delete all[id];
    return { ok: Boolean(writeJsonAtomic(join(dataRoot, ALIAS_REL), all).ok) };
  }
  all[id] = name;
  return writeJsonAtomic(join(dataRoot, ALIAS_REL), all);
}

/**
 * 从成员台账里挑一个代表名（消息数最多的那个）。
 *
 * @param {string} dataRoot
 * @param {string} groupId
 * @returns {string}
 */
export function topMemberName(dataRoot, groupId) {
  const file = join(dataRoot, 'content', 'members', String(groupId) + '.json');
  const j = readJson(file, null);
  const members = j && j.members ? j.members : null;
  if (!members) return '';
  let best = '';
  let bestCount = -1;
  for (const m of Object.values(members)) {
    const count = Number(m?.messageCount) || 0;
    const name = String(m?.name ?? '').trim();
    if (name && count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/**
 * 算会话标题。
 *
 * 优先级（前面拿不到才往下走）：
 *   1. official  官方 GET /v2/groups/{openid}/info 的 group_name（需白名单权限）
 *   2. alias     本地别名表（/改群名 设置）
 *   3. member    台账里最活跃成员 → 「XX等人的群」
 *   4. fallback  「群-<openid 后 6 位>」
 *
 * @param {{dataRoot:string, groupId:string, scope?:string, peerId?:string}} p
 * @returns {{title:string, source:'official'|'alias'|'member'|'fallback'}}
 */
export function resolveGroupTitle({ dataRoot, groupId, scope = 'group', peerId }) {
  const id = String(groupId || peerId || '').trim();
  if (!id) return { title: '', source: 'fallback' };

  const alias = readAliases(dataRoot)[id];
  if (alias) return { title: alias, source: 'alias' };

  if (scope === 'group') {
    const name = topMemberName(dataRoot, id);
    if (name) return { title: name + '等人的群', source: 'member' };
  }

  const tail = id.slice(-6);
  return { title: (scope === 'group' ? '群-' : '私聊-') + tail, source: 'fallback' };
}

/**
 * 带官方群名的一步到位版本（异步）。
 *
 * 官方接口有权限就优先用官方群名；否则回落到本地四级。
 *
 * @param {{dataRoot:string, groupId:string, scope?:string, peerId?:string, api?:object}} p
 * @returns {Promise<{title:string, source:string}>}
 */
export async function resolveGroupTitleAsync({ dataRoot, groupId, scope = 'group', peerId, api }) {
  const id = String(groupId || peerId || '').trim();
  if (!id) return { title: '', source: 'fallback' };

  if (scope === 'group' && api && typeof api.groupName === 'function') {
    try {
      const name = await api.groupName(id);
      if (name) return { title: name, source: 'official' };
    } catch { /* 降级到本地 */ }
  }
  return resolveGroupTitle({ dataRoot, groupId: id, scope, peerId: id });
}
