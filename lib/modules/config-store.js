/**
 * modules/config-store — 模块配置（声明式字段 + 独立落盘 + 校验）
 *
 * 模块用 `ctx.defineConfig({ title, fields })` 声明配置字段：
 *   fields: [{ key, type: 'boolean'|'enum'|'number'|'string', label, help, default,
 *              options?: [{label,value}], min?, max?, step?, unit? }]
 *
 * 存到 `{dataRoot}/config/modules/<id>.json`（与插件 config schema 分开：
 * 模块配置不进 cordis.patch.yml，改完即时生效）。
 *
 * 规则：
 *   · 未声明的键丢弃（不污染文件）
 *   · 类型/范围不合法 → 回默认值（不信任磁盘内容）
 *   · 读取永远返回完整字段集（默认值补齐）
 *   · 写入前严格校验补丁，非法直接拒绝（不落盘）
 *
 * @module dsh-bnnqqbot/modules/config-store
 */
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { writeJsonAtomic } from '../base/io/write.js';

/** 模块配置文件路径。 */
export function moduleConfigFile(dataRoot, id) {
  const safe = String(id ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
  return safe ? join(String(dataRoot || ''), 'config', 'modules', safe + '.json') : '';
}

/** 字段默认值。 */
export function defaultOf(field) {
  if (!field || typeof field !== 'object') return undefined;
  if (field.default !== undefined) return field.default;
  if (field.type === 'boolean') return false;
  if (field.type === 'number') return Number.isFinite(Number(field.min)) ? Number(field.min) : 0;
  if (field.type === 'enum') return Array.isArray(field.options) && field.options.length ? field.options[0].value : '';
  return '';
}

/** 校验单个字段值。返回 {ok, value?, error?}。 */
export function validateField(field, value) {
  if (!field || typeof field !== 'object') return { ok: false, error: '字段定义不合法' };
  const label = String(field.label || field.key || '?');
  if (field.type === 'boolean') {
    if (typeof value !== 'boolean') return { ok: false, error: label + ' 必须是布尔值' };
    return { ok: true, value };
  }
  if (field.type === 'number') {
    const n = Number(value);
    if (!Number.isFinite(n) || !Number.isInteger(n)) return { ok: false, error: label + ' 必须是整数' };
    if (field.min !== undefined && n < Number(field.min)) return { ok: false, error: label + ' 不能小于 ' + field.min };
    if (field.max !== undefined && n > Number(field.max)) return { ok: false, error: label + ' 不能大于 ' + field.max };
    return { ok: true, value: n };
  }
  if (field.type === 'enum') {
    const opts = Array.isArray(field.options) ? field.options.map((o) => o.value) : [];
    if (!opts.includes(value)) return { ok: false, error: label + ' 必须是 ' + opts.join(' / ') + ' 之一' };
    return { ok: true, value };
  }
  // string
  if (typeof value !== 'string') return { ok: false, error: label + ' 必须是字符串' };
  const max = field.max !== undefined ? Number(field.max) : 2000;
  if (value.length > max) return { ok: false, error: label + ' 不能超过 ' + max + ' 字' };
  return { ok: true, value };
}

/** 字段表 → 默认配置对象。 */
export function defaultsOf(fields) {
  const out = {};
  for (const f of Array.isArray(fields) ? fields : []) {
    if (f && f.key) out[f.key] = defaultOf(f);
  }
  return out;
}

/**
 * 读模块配置（默认值 ← 磁盘值；非法值回默认；未知键丢弃）。
 *
 * @param {string} dataRoot
 * @param {string} id
 * @param {Array} fields
 * @returns {object}
 */
export function readModuleConfig(dataRoot, id, fields) {
  const out = defaultsOf(fields);
  const file = moduleConfigFile(dataRoot, id);
  if (!file || !existsSync(file)) return out;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const body = raw && typeof raw === 'object' && raw.values && typeof raw.values === 'object' ? raw.values : raw;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return out;
    for (const f of Array.isArray(fields) ? fields : []) {
      if (!f || !f.key) continue;
      if (!Object.prototype.hasOwnProperty.call(body, f.key)) continue;
      const v = validateField(f, body[f.key]);
      if (v.ok) out[f.key] = v.value;
    }
  } catch { /* 坏文件回默认，不抛 */ }
  return out;
}

/**
 * 写模块配置补丁（严格校验 + 合并 + 原子写）。
 *
 * @param {{dataRoot:string, id:string, fields:Array, patch:object}} p
 * @returns {{ok:boolean, values?:object, error?:string}}
 */
export function saveModuleConfig({ dataRoot, id, fields, patch }) {
  const file = moduleConfigFile(dataRoot, id);
  if (!file) return { ok: false, error: '模块 id 不合法' };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: '补丁必须是对象' };
  const byKey = new Map((Array.isArray(fields) ? fields : []).filter((f) => f && f.key).map((f) => [f.key, f]));
  const cur = readModuleConfig(dataRoot, id, fields);
  for (const key of Object.keys(patch)) {
    const f = byKey.get(key);
    if (!f) return { ok: false, error: '不支持的配置项：' + key };
    const v = validateField(f, patch[key]);
    if (!v.ok) return { ok: false, error: v.error };
    cur[key] = v.value;
  }
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeJsonAtomic(file, { version: 1, id, values: cur });
    return { ok: true, values: cur };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 清理字段定义（给面板与存储用）：去掉函数等不可序列化项。 */
export function sanitizeFields(fields) {
  return (Array.isArray(fields) ? fields : [])
    .filter((f) => f && typeof f === 'object' && f.key)
    .map((f) => ({
      key: String(f.key),
      type: ['boolean', 'enum', 'number', 'string'].includes(f.type) ? f.type : 'string',
      label: String(f.label || f.key),
      help: String(f.help || ''),
      ...(f.default !== undefined ? { default: f.default } : {}),
      ...(f.min !== undefined ? { min: Number(f.min) } : {}),
      ...(f.max !== undefined ? { max: Number(f.max) } : {}),
      ...(f.step !== undefined ? { step: Number(f.step) } : {}),
      ...(f.unit ? { unit: String(f.unit) } : {}),
      ...(Array.isArray(f.options) ? { options: f.options.map((o) => ({ label: String(o.label ?? o.value), value: o.value })) } : {}),
    }));
}

export default { moduleConfigFile, defaultOf, validateField, defaultsOf, readModuleConfig, saveModuleConfig, sanitizeFields };
