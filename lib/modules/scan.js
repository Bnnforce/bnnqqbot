/**
 * modules/scan — 扫描模块目录
 *
 * 两种形态：
 *   · 目录模块  modules/<id>/module.prop + index.mjs
 *   · 单文件模块 modules/<name>.mjs（export const meta = {...}）
 *
 * 只扫描与校验，不执行代码。
 */
import { readdirSync, statSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ID_RE = /^[a-z][a-z0-9_-]{1,39}$/;
export const API_VERSION = 1;

export function parseProp(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i <= 0) continue;
    out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

export function validateMeta(meta, opts = {}) {
  const id = String(meta.id || '');
  if (!ID_RE.test(id)) return { ok: false, error: 'id 不合法（小写字母开头，2-40 字符）' };
  if (!meta.name) return { ok: false, error: '缺 name' };
  const v = Number(meta.apiVersion) || 0;
  if (v !== API_VERSION) return { ok: false, error: 'apiVersion 不支持：' + meta.apiVersion };
  if (opts.existingIds && opts.existingIds.has(id)) return { ok: false, error: 'id 重复：' + id };
  return { ok: true };
}

export function ensureModulesRoot(root) {
  try { mkdirSync(root, { recursive: true }); } catch { /* ignore */ }
  return root;
}

export function scanModules(modulesRoot) {
  const root = ensureModulesRoot(modulesRoot);
  const items = [];
  const errors = [];
  if (!existsSync(root)) return { root, items, errors };

  let names = [];
  try { names = readdirSync(root); } catch (e) {
    return { root, items, errors: [{ path: root, error: '读不到模块目录：' + e.message }] };
  }

  const seen = new Set();
  for (const name of names) {
    if (name.startsWith('.') || name.startsWith('_') || name === 'README.md') continue;
    const full = join(root, name);
    let st;
    try { st = statSync(full); } catch { continue; }

    let meta = null, entry = '', form = '';
    if (st.isDirectory()) {
      const prop = join(full, 'module.prop');
      const idx = join(full, 'index.mjs');
      if (!existsSync(prop)) { errors.push({ path: full, error: '缺 module.prop' }); continue; }
      if (!existsSync(idx)) { errors.push({ path: full, error: '缺 index.mjs' }); continue; }
      const p = parseProp(readFileSync(prop, 'utf8'));
      meta = { id: p.id, name: p.name, version: p.version || '0.0.0', author: p.author || '', description: p.description || '', apiVersion: p.apiVersion || '1', builtin: String(p.builtin || '') === 'true' };
      entry = idx; form = 'dir';
    } else if (st.isFile() && name.endsWith('.mjs')) {
      const base = name.replace(/\.mjs$/, '');
      meta = { id: base, name: base, version: '0.0.0', author: '', description: '单文件模块', apiVersion: '1' };
      entry = full; form = 'file';
    } else continue;

    if (seen.has(meta.id)) { errors.push({ path: full, error: 'id 重复：' + meta.id }); continue; }
    const v = validateMeta(meta);
    if (!v.ok) { errors.push({ path: full, error: v.error }); continue; }
    seen.add(meta.id);
    items.push({ id: String(meta.id), name: String(meta.name), version: String(meta.version), author: String(meta.author), description: String(meta.description), apiVersion: Number(meta.apiVersion) || 1, builtin: meta.builtin === true, form, path: full, entry });
  }
  items.sort((a, b) => a.id.localeCompare(b.id));
  return { root, items, errors };
}
