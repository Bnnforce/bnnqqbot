/**
 * modules/state — 模块启用状态
 *
 * 落 `{workspace}/Bot/modules/_state.json`：
 *   { "version":1, "disabled":["id"], "enabled":["id"] }
 *
 * 新装模块默认**停用**（安全），只有显式启用的才在 enabled 里。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

export function stateFile(modulesRoot) {
  return join(modulesRoot, '_state.json');
}

export function readState(modulesRoot) {
  try {
    const j = JSON.parse(readFileSync(stateFile(modulesRoot), 'utf8'));
    return {
      version: 1,
      disabled: Array.isArray(j.disabled) ? j.disabled.map(String) : [],
      enabled: Array.isArray(j.enabled) ? j.enabled.map(String) : [],
    };
  } catch {
    return { version: 1, disabled: [], enabled: [] };
  }
}

export function isEnabled(modulesRoot, id, opts = {}) {
  const st = readState(modulesRoot);
  const sid = String(id);
  // 用户显式停用的，永远尊重
  if (st.disabled.includes(sid)) return false;
  // 用户显式启用的，永远尊重
  if (st.enabled.includes(sid)) return true;
  // 内置模块默认启用 —— 它们是插件自带的（记忆/玩法/自检），
  // 不是用户装的。用 modulesDefaultEnabled:false 挡掉会导致
  // 「升级插件后新加的内置模块永远是停用状态」，用户根本不知道要手动开。
  if (opts.builtin === true) return true;
  return opts.defaultEnabled === true;
}

export function setEnabled(modulesRoot, id, enabled) {
  const st = readState(modulesRoot);
  const sid = String(id);
  const disabled = enabled ? st.disabled.filter((x) => x !== sid) : Array.from(new Set(st.disabled.concat(sid)));
  const enabledList = enabled ? Array.from(new Set(st.enabled.concat(sid))) : st.enabled.filter((x) => x !== sid);
  // pending：这次改动要重启才生效（模块是启动时一次性加载的）。
  // 加载器启动后会自动清空它（见 clearPending）。
  const pending = Array.from(new Set((st.pending || []).concat(sid)));
  try {
    mkdirSync(dirname(stateFile(modulesRoot)), { recursive: true });
    writeFileSync(stateFile(modulesRoot), JSON.stringify({ version: 1, disabled, enabled: enabledList, pending }, null, 2) + '\n', 'utf8');
    return { ok: true, pending: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 读取「待重启」的模块 id 列表。 */
export function pendingOf(modulesRoot) {
  const st = readState(modulesRoot);
  return Array.isArray(st.pending) ? st.pending.map(String) : [];
}

/** 启动时清空 pending（模块已按最新状态加载）。 */
export function clearPending(modulesRoot) {
  const st = readState(modulesRoot);
  if (!Array.isArray(st.pending) || st.pending.length === 0) return;
  try {
    writeFileSync(stateFile(modulesRoot), JSON.stringify({ version: 1, disabled: st.disabled || [], enabled: st.enabled || [], pending: [] }, null, 2) + '\n', 'utf8');
  } catch { /* 清不掉不影响功能 */ }
}
