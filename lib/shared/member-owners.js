/**
 * shared/member-owners — 读面板「主人名单」（members-<appId>.json）
 *
 * 主人名单的唯一持久化位置是 PLUGIN_HOME/members-<sha256(appId)>.json，
 * 由 AccountAccessService / MemberStore 写入。基础层（base）与传输层
 * （turn-meta 标记）需要在不持有 AccountAccessService 实例时也能读到它，
 * 所以这里提供只读访问（带 mtime+size 缓存，避免每条消息都读盘）。
 *
 * 文件缺失/损坏 → 返回空名单（fail-closed，不抛错、不猜测）。
 *
 * @module dsh-bnnqqbot/shared/member-owners
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** 缓存：{ path -> { sig, value } }（文件改了就重读） */
const CACHE = new Map();

/**
 * 名单文件路径。
 *
 * @param {string} pluginHome PLUGIN_HOME
 * @param {string} appId
 * @returns {string}
 */
export function memberStorePath(pluginHome, appId) {
  const home = String(pluginHome ?? '');
  const id = String(appId ?? '');
  if (!home || !id) return '';
  const hash = createHash('sha256').update(id).digest('hex');
  return join(home, 'members-' + hash + '.json');
}

/**
 * 读面板主人名单与成员资料（只读，带缓存）。
 *
 * @param {string} pluginHome
 * @param {string} appId
 * @returns {{owners:string[], profiles:Record<string,object>}}
 */
export function readMemberOwners(pluginHome, appId) {
  const path = memberStorePath(pluginHome, appId);
  if (!path) return { owners: [], profiles: {} };
  let sig = '';
  try {
    const st = statSync(path);
    sig = st.ino + ':' + st.mtimeMs + ':' + st.size;
  } catch {
    CACHE.delete(path);
    return { owners: [], profiles: {} };
  }
  const hit = CACHE.get(path);
  if (hit && hit.sig === sig) return hit.value;
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    const owners = Array.isArray(raw?.owners) ? raw.owners.map(String).filter(Boolean) : [];
    const profiles = raw?.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles) ? raw.profiles : {};
    const value = { owners, profiles };
    CACHE.set(path, { sig, value });
    return value;
  } catch {
    CACHE.delete(path);
    return { owners: [], profiles: {} };
  }
}

/** 测试/重载用：清缓存。 */
export function clearMemberOwnersCache() {
  CACHE.clear();
}
