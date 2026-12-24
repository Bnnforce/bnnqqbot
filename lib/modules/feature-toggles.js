/**
 * modules/feature-toggles — 内置功能开关
 *
 * 内置模块固化后不再能卸载/改装；每个引擎（约 39 个）有自己的开关：
 *   {dataRoot}/state/features.json  { "version": 1, "disabled": ["engineId", ...] }
 *
 * 默认全开；只有显式关掉的才不注册（命令/工具/事件都不注册）。
 * 关闭后重启生效（模块在启动时一次性装配）。
 *
 * @module dsh-bnnqqbot/modules/feature-toggles
 */
import { readFileSync, mkdirSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { writeJsonAtomic } from '../base/io/write.js';

export function togglesFile(dataRoot) {
  return join(String(dataRoot || '.'), 'state', 'features.json');
}

export function readToggles(dataRoot) {
  try {
    const j = JSON.parse(readFileSync(togglesFile(dataRoot), 'utf8'));
    return { version: 1, disabled: Array.isArray(j.disabled) ? j.disabled.map(String).filter(Boolean) : [] };
  } catch {
    return { version: 1, disabled: [] };
  }
}

/** 某个内置功能是否启用（默认 true；非法 id 一律 false 防注入） */
export function isFeatureEnabled(dataRoot, id) {
  const key = String(id || '').trim();
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(key)) return false;
  return !readToggles(dataRoot).disabled.includes(key);
}

/** 设置功能开关；enabled=true 表示打开。返回 {ok, id, enabled, pending} */
export function setFeatureEnabled(dataRoot, id, enabled) {
  const key = String(id || '').trim();
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(key)) return { ok: false, error: '功能 id 不合法：' + key.slice(0, 32) };
  const cur = readToggles(dataRoot);
  const disabled = enabled
    ? cur.disabled.filter((x) => x !== key)
    : Array.from(new Set(cur.disabled.concat(key)));
  try {
    mkdirSync(dirname(togglesFile(dataRoot)), { recursive: true });
    writeJsonAtomic(togglesFile(dataRoot), { version: 1, disabled });
    return { ok: true, id: key, enabled: Boolean(enabled), pending: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 列出全部开关状态（ids 可传已知引擎 id 列表；不传只看已关闭的） */
export function listFeatureToggles(dataRoot, ids = []) {
  const off = new Set(readToggles(dataRoot).disabled);
  const list = Array.isArray(ids) && ids.length
    ? ids.map((id) => ({ id: String(id), enabled: !off.has(String(id)) }))
    : [...off].map((id) => ({ id, enabled: false }));
  return { ok: true, toggles: list, disabled: [...off], file: togglesFile(dataRoot) };
}

/**
 * 从插件模块目录列出全部可开关的功能 id（pack 取 engines/*，单模块取 module.prop id）。
 * @param {string} pluginModulesRoot
 * @returns {string[]}
 */
export function discoverFeatureIds(pluginModulesRoot) {
  const out = new Set();
  const dirs = (p) => { try { return readdirSync(p).filter((n) => { try { return statSync(join(p, n)).isDirectory(); } catch { return false; } }); } catch { return []; } };
  for (const pack of dirs(pluginModulesRoot)) {
    if (pack.startsWith('_') || pack.startsWith('.')) continue;
    const enginesDir = join(pluginModulesRoot, pack, 'engines');
    if (existsSync(enginesDir)) {
      for (const eng of dirs(enginesDir)) if (!eng.startsWith('_')) out.add(eng);
      continue;
    }
    if (existsSync(join(pluginModulesRoot, pack, 'module.prop'))) out.add(pack);
  }
  return [...out].sort();
}

export default { togglesFile, readToggles, isFeatureEnabled, setFeatureEnabled, listFeatureToggles, discoverFeatureIds };
