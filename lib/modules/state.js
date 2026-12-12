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
  if (st.disabled.includes(sid)) return false;
  if (st.enabled.includes(sid)) return true;
  return opts.defaultEnabled === true;
}

export function setEnabled(modulesRoot, id, enabled) {
  const st = readState(modulesRoot);
  const sid = String(id);
  const disabled = enabled ? st.disabled.filter((x) => x !== sid) : Array.from(new Set(st.disabled.concat(sid)));
  const enabledList = enabled ? Array.from(new Set(st.enabled.concat(sid))) : st.enabled.filter((x) => x !== sid);
  try {
    mkdirSync(dirname(stateFile(modulesRoot)), { recursive: true });
    writeFileSync(stateFile(modulesRoot), JSON.stringify({ version: 1, disabled, enabled: enabledList }, null, 2) + '\n', 'utf8');
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
