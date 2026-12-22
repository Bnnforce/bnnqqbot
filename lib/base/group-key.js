/**
 * base/group-key — 群数据目录的平台命名空间
 *
 * QQ 沿用旧目录名（group_<gid> / <gid>），零迁移；
 * 其他平台（onebot11 / telegram）用 <platform>_<gid>，避免数字群号跨平台撞车。
 * 读取侧按当前平台过滤（优先异步上下文 trace.platform，其次 config.platform）：
 * 其他平台的目录不会被当成本平台数据。
 */
import { currentTrace } from './trace.js';

export function platformOf(deps) {
  // 多平台并行：先看当前异步上下文的平台（trace），再看 deps 配置，最后 qq。
  try {
    const t = currentTrace();
    if (t && t.platform) return String(t.platform);
  } catch { /* 无上下文时回落配置 */ }
  const p = String(deps && deps.config && deps.config.platform || 'qq');
  return p === 'qq' ? 'qq' : p;
}

/** 群 gid → 存储键（qq: 原样；其他平台: <platform>_<gid>） */
export function groupKey(deps, gid) {
  const id = String(gid ?? '');
  const p = platformOf(deps);
  return p === 'qq' ? id : p + '_' + id;
}

/** 群存储键 → 本平台 gid；不是本平台的返回 null */
export function parseGroupKey(deps, key) {
  const s = String(key ?? '');
  const p = platformOf(deps);
  if (p === 'qq') {
    if (!s) return null;
    if (/^(onebot11|telegram)_/.test(s)) return null;
    return s;
  }
  const pre = p + '_';
  return s.startsWith(pre) ? s.slice(pre.length) || null : null;
}

/** 历史/群史/生活类目录名（始终以 group_ 开头，内部是存储键） */
export function groupDirName(deps, gid) {
  return 'group_' + groupKey(deps, gid);
}

/** 目录名 → 本平台 gid；不匹配返回 null */
export function parseGroupDirName(deps, name) {
  const s = String(name ?? '');
  if (!s.startsWith('group_')) return null;
  return parseGroupKey(deps, s.slice('group_'.length));
}

/** 一批目录/条目名 → 本平台 gids（保持顺序、去空） */
export function groupDirsOf(deps, names) {
  const out = [];
  for (const n of Array.isArray(names) ? names : []) {
    const gid = parseGroupDirName(deps, n);
    if (gid) out.push(gid);
  }
  return out;
}

export default { platformOf, groupKey, parseGroupKey, groupDirName, parseGroupDirName, groupDirsOf };
