/**
 * modules/tool-toggles — 工具开关（4.0）
 *
 * 内置工具与模块工具都能在面板「系统 › 工具」单独开关：
 *   {dataRoot}/state/tools.json  { "version": 1, "disabled": ["tool_name", ...] }
 *
 * 默认全开；关闭后启动时不注册该工具（模型看不到，面板也不列）。
 * 与 features（功能开关）分开：features 管整套引擎，tools 管单个工具。
 *
 * @module dsh-bnnqqbot/modules/tool-toggles
 */
import { readFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { writeJsonAtomic } from '../base/io/write.js';

const NAME_RE = /^[a-z][a-z0-9_]{1,60}$/;

export function toolTogglesFile(dataRoot) {
  return join(String(dataRoot || '.'), 'state', 'tools.json');
}

export function readToolToggles(dataRoot) {
  try {
    const j = JSON.parse(readFileSync(toolTogglesFile(dataRoot), 'utf8'));
    return { version: 1, disabled: Array.isArray(j.disabled) ? j.disabled.map(String).filter(Boolean) : [] };
  } catch {
    return { version: 1, disabled: [] };
  }
}

export function isToolEnabled(dataRoot, name) {
  const key = String(name || '').trim();
  if (!NAME_RE.test(key)) return true; // 非标准名（测试桩/宿主工具）不拦
  return !readToolToggles(dataRoot).disabled.includes(key);
}

export function setToolEnabled(dataRoot, name, enabled) {
  const key = String(name || '').trim();
  if (!NAME_RE.test(key)) return { ok: false, error: '工具名不合法：' + key.slice(0, 40) };
  const cur = readToolToggles(dataRoot);
  const disabled = enabled ? cur.disabled.filter((x) => x !== key) : Array.from(new Set(cur.disabled.concat(key)));
  try {
    mkdirSync(dirname(toolTogglesFile(dataRoot)), { recursive: true });
    writeJsonAtomic(toolTogglesFile(dataRoot), { version: 1, disabled });
    return { ok: true, name: key, enabled: Boolean(enabled), pending: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 列出工具开关状态（names 传当前全部工具名） */
export function listToolToggles(dataRoot, names = []) {
  const off = new Set(readToolToggles(dataRoot).disabled);
  return {
    ok: true,
    items: (Array.isArray(names) ? names : []).map((n) => ({ name: String(n), enabled: !off.has(String(n)) })),
    disabled: [...off],
    file: toolTogglesFile(dataRoot),
  };
}

export default { toolTogglesFile, readToolToggles, isToolEnabled, setToolEnabled, listToolToggles };
