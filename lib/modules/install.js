/**
 * modules/install — 模块安装 / 移除 / 详情
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 设计原则：**先验证，后落盘**
 *
 * 安装分两阶段：
 *   ① staging   解压到 .staging/<随机>/，所有校验在这里做
 *   ② commit    全部通过才 rename 到 Bot/modules/<id>/
 *
 * 任何一步失败，staging 目录直接删掉 —— **Bot/modules/ 里不留半成品**。
 * 半成品模块会让插件启动时静默跳过，用户看到的是「装了但没反应」，
 * 这是最难查的一类问题（本项目踩过多次）。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * zip 结构要求（KernelSU 风格）
 *
 *   合法：
 *     module.zip
 *       ├── module.prop
 *       └── index.mjs
 *
 *   也兼容：
 *     module.zip
 *       └── my-module/          ← 单层目录包裹
 *             ├── module.prop
 *             └── index.mjs
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 校验清单（任一失败即拒绝，附具体原因）
 *
 *   ① zip 能解压，非空
 *   ② 有 module.prop，能解析出 id / name / version
 *   ③ id 合法：[a-z0-9][a-z0-9-]{0,39}
 *   ④ 有 index.mjs
 *   ⑤ index.mjs 能 import（真跑一次，抓语法错和顶层异常）
 *   ⑥ 模块必须导出 register(ctx) 或 default.register
 *   ⑦ 目录大小 < 限制（防把整个仓库塞进来）
 *
 * @module dsh-bnnqqbot/modules/install
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipTo } from './zip.js';
import { pathToFileURL } from 'node:url';

/** 单个模块解压后的大小上限（字节）。模块都是纯 JS，100KB 已经很宽松。 */
const MAX_MODULE_BYTES = 2 * 1024 * 1024;
/** zip 上传体积上限（base64 解码后）。 */
const MAX_ZIP_BYTES = 8 * 1024 * 1024;
/** 模块文件数上限。 */
const MAX_FILES = 500;
/** id 合法格式。 */
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * 解析 module.prop（key=value，忽略注释和空行）。
 *
 * @param {string} text
 * @returns {Record<string,string>}
 */
export function parseProp(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const i = s.indexOf('=');
    if (i <= 0) continue;
    out[s.slice(0, i).trim()] = s.slice(i + 1).trim();
  }
  return out;
}

/**
 * 序列化 module.prop。
 *
 * @param {Record<string,string>} prop
 * @returns {string}
 */
export function stringifyProp(prop) {
  const order = ['id', 'name', 'version', 'apiVersion', 'description', 'author'];
  const seen = new Set();
  const lines = [];
  for (const k of order) {
    if (prop[k] !== undefined) { lines.push(k + '=' + prop[k]); seen.add(k); }
  }
  for (const k of Object.keys(prop)) {
    if (!seen.has(k)) lines.push(k + '=' + prop[k]);
  }
  return lines.join('\n') + '\n';
}

/** 递归统计文件数与字节数。 */
function statTree(dir) {
  let files = 0;
  let bytes = 0;
  const walk = (d) => {
    let names = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const full = join(d, n);
      let st;
      try { st = statSync(full); } catch { continue; }
      if (st.isDirectory()) walk(full);
      else { files += 1; bytes += st.size; }
    }
  };
  walk(dir);
  return { files, bytes };
}

/** 相对路径列表（用于详情展示）。 */
function listTree(dir, prefix = '', out = [], limit = MAX_FILES) {
  if (out.length >= limit) return out;
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (out.length >= limit) break;
    const full = join(dir, n);
    let st;
    try { st = statSync(full); } catch { continue; }
    const rel = prefix ? prefix + '/' + n : n;
    if (st.isDirectory()) listTree(full, rel, out, limit);
    else out.push({ path: rel, size: st.size });
  }
  return out;
}

/**
 * 找 zip 解压后的模块根。
 *
 * 兼容两种结构：根目录直接有 module.prop，或者被一层目录包裹。
 *
 * @param {string} dir
 * @returns {string|null}
 */
function findModuleRoot(dir) {
  if (existsSync(join(dir, 'module.prop'))) return dir;
  let names = [];
  try { names = readdirSync(dir); } catch { return null; }
  // 忽略 macOS 打包附带的 __MACOSX / .DS_Store
  const dirs = names.filter((n) => {
    if (n === '__MACOSX' || n.startsWith('.')) return false;
    try { return statSync(join(dir, n)).isDirectory(); } catch { return false; }
  });
  if (dirs.length === 1) {
    const sub = join(dir, dirs[0]);
    if (existsSync(join(sub, 'module.prop'))) return sub;
  }
  return null;
}

/**
 * 校验一个已解压的模块目录。
 *
 * @param {string} dir 模块根
 * @param {{existing?: boolean}} [opts] existing=true 表示是升级（允许 id 已存在）
 * @returns {Promise<{ok:boolean, prop?:object, error?:string, warnings?:string[], files?:number, bytes?:number}>}
 */
export async function validateModule(dir, opts = {}) {
  const warnings = [];

  // ② module.prop
  const propFile = join(dir, 'module.prop');
  if (!existsSync(propFile)) return { ok: false, error: '缺少 module.prop' };
  let propText = '';
  try { propText = readFileSync(propFile, 'utf8'); } catch (e) {
    return { ok: false, error: 'module.prop 读不出来：' + (e instanceof Error ? e.message : String(e)) };
  }
  const prop = parseProp(propText);

  // ③ id
  const id = String(prop.id || '').trim();
  if (!id) return { ok: false, error: 'module.prop 缺 id' };
  if (!ID_RE.test(id)) {
    return { ok: false, error: 'id "' + id + '" 不合法（只能小写字母/数字/连字符，2-40 字符）' };
  }
  if (!String(prop.name || '').trim()) return { ok: false, error: 'module.prop 缺 name' };
  if (!String(prop.version || '').trim()) warnings.push('module.prop 没写 version，按 0.0.0 处理');

  // ④ index.mjs
  const entry = join(dir, 'index.mjs');
  if (!existsSync(entry)) return { ok: false, error: '缺少 index.mjs（模块入口）' };

  // ⑥ 导出了 register 吗（静态检查，避免 import 一个有副作用的模块）
  let src = '';
  try { src = readFileSync(entry, 'utf8'); } catch { /* 下面 import 会报 */ }
  const hasRegister = /export\s+default\s*\{[\s\S]{0,800}?register\s*\(/.test(src)
    || /export\s+(async\s+)?function\s+register\s*\(/.test(src)
    || /register\s*:\s*(async\s+)?function/.test(src);
  if (!hasRegister) warnings.push('没找到 register(ctx) 导出，装载后可能什么都不做');

  // ⑤ 真 import 一次
  try {
    const mod = await import(pathToFileURL(entry).href + '?validate=' + Date.now());
    const def = mod.default || mod;
    if (!def || typeof def !== 'object') return { ok: false, error: 'index.mjs 没有导出模块对象' };
    if (typeof def.register !== 'function') {
      if (typeof mod.register === 'function') warnings.push('register 是具名导出（建议用 default.register）');
      else return { ok: false, error: 'index.mjs 没导出 register(ctx)' };
    }
  } catch (e) {
    return { ok: false, error: 'index.mjs 加载失败：' + (e instanceof Error ? e.message : String(e)) };
  }

  // ⑦ 体积
  const { files, bytes } = statTree(dir);
  if (files > MAX_FILES) return { ok: false, error: '文件数 ' + files + ' 超过上限 ' + MAX_FILES };
  if (bytes > MAX_MODULE_BYTES) {
    return { ok: false, error: '解压后 ' + Math.round(bytes / 1024) + ' KB，超过上限 ' + Math.round(MAX_MODULE_BYTES / 1024) + ' KB' };
  }

  // 兼容性
  const api = String(prop.apiVersion || '1');
  if (api !== '1') warnings.push('apiVersion=' + api + '，当前模块系统是 1');

  return { ok: true, prop: { ...prop, id, version: String(prop.version || '0.0.0') }, warnings, files, bytes };
}

/**
 * 安装器。
 *
 * @param {{modulesRoot: string, archiveRoot: string, logger?: object, getMount?: () => object}} p
 */
export function createInstaller(p) {
  const { modulesRoot, builtinRoot = '', archiveRoot, logger = console } = p;
  const getMount = p.getMount;
  /** 模块所在目录：先看用户目录，再看内置目录（4.0 内置模块固化在插件内） */
  const dirOf = (id) => {
    const sid = String(id || '');
    const userDir = join(modulesRoot, sid);
    if (existsSync(userDir)) return userDir;
    if (builtinRoot) {
      const bd = join(builtinRoot, sid);
      if (existsSync(bd)) return bd;
    }
    return userDir;
  };

  const log = (m) => { try { logger?.info?.('[安装] ' + m); } catch { /* ignore */ } };
  const stagingRoot = join(modulesRoot, '.staging');
  const ensureStaging = () => { mkdirSync(stagingRoot, { recursive: true }); return stagingRoot; };

  /** 清理 staging 里的残留（上次崩在中间留下的）。 */
  function sweepStaging() {
    try {
      for (const n of readdirSync(stagingRoot)) {
        const full = join(stagingRoot, n);
        try {
          if (Date.now() - statSync(full).mtimeMs > 3600_000) rmSync(full, { recursive: true, force: true });
        } catch { /* ignore */ }
      }
    } catch { /* staging 不存在 */ }
  }

  /**
   * 第一步：只解压和校验，不落盘。
   *
   * 面板用它做「安装前预览」。
   *
   * @param {Buffer} zipBuf
   * @returns {Promise<{ok:boolean, prop?:object, id?:string, warnings?:string[], files?:number, bytes?:number, existing?:boolean, error?:string, token?:string}>}
   */
  async function inspect(zipBuf) {
    if (!Buffer.isBuffer(zipBuf) || zipBuf.length === 0) return { ok: false, error: '空文件' };
    if (zipBuf.length > MAX_ZIP_BYTES) {
      return { ok: false, error: 'zip 太大（' + Math.round(zipBuf.length / 1024) + ' KB，上限 ' + Math.round(MAX_ZIP_BYTES / 1024) + ' KB）' };
    }
    ensureStaging();
    const token = 'ins-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const dir = join(stagingRoot, token);
    mkdirSync(dir, { recursive: true });

    try {
      // 落 zip 并解压
      // 纯 JS 解包（zip-slip 防护 + 体积上限），不依赖系统 unzip。
      const un = unzipTo(zipBuf, join(dir, 'x'));
      if (!un.ok) {
        return { ok: false, error: 'zip 解压失败：' + String(un.error || '文件可能不是 zip').slice(0, 200) };
      }

      const root = findModuleRoot(join(dir, 'x'));
      if (!root) return { ok: false, error: 'zip 里找不到 module.prop（根目录或单层目录下）' };

      const v = await validateModule(root);
      if (!v.ok) return v;

      const target = join(modulesRoot, v.prop.id);
      const existing = existsSync(target);
      // 内置模块不允许被 zip 覆盖（否则用户/第三方包可替换随插件发布的代码，
      // 升级后又被覆盖，行为不可预期）。面板据此禁用安装按钮。
      let existingBuiltin = false;
      if (existing) {
        try { existingBuiltin = /^builtin=true$/m.test(readFileSync(join(target, 'module.prop'), 'utf8')); } catch { /* 读不到按非内置 */ }
      }

      // 保留 staging 供 commit 用
      return {
        ok: true, ...v, id: v.prop.id, existing, existingBuiltin, token,
        detail: { files: listTree(root).slice(0, 100) },
      };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * 第二步：提交（把 staging 里的模块移到正式目录）。
   *
   * @param {string} token inspect 返回的 token
   * @param {{force?: boolean}} [opts]
   * @returns {Promise<{ok:boolean, id?:string, action?:string, backup?:string, error?:string}>}
   */
  async function commit(token, opts = {}) {
    const dir = join(stagingRoot, String(token || ''));
    const root = join(dir, 'x');
    if (!token || !existsSync(root)) return { ok: false, error: '安装会话已失效，请重新选择文件' };

    const found = findModuleRoot(root);
    if (!found) return { ok: false, error: 'staging 里找不到模块' };

    const v = await validateModule(found);
    if (!v.ok) return v;

    const id = v.prop.id;
    const target = join(modulesRoot, id);
    const existing = existsSync(target);

    if (existing) {
      let builtin = false;
      try { builtin = /^builtin=true$/m.test(readFileSync(join(target, 'module.prop'), 'utf8')); } catch { /* 读不到按非内置 */ }
      if (builtin) {
        return { ok: false, error: '模块 ' + id + ' 是内置模块，不能用 zip 覆盖（随插件版本更新）' };
      }
    }
    if (existing && opts.force !== true) {
      return { ok: false, error: '模块 ' + id + ' 已存在（更新请带 force）' };
    }

    let backup = '';
    try {
      // 升级：先卸旧 → 再备份 → 再覆盖
      if (existing) {
        try { getMount()?.unmount?.(id); } catch { /* 卸不掉也继续，下面会覆盖 */ }
        mkdirSync(archiveRoot, { recursive: true });
        backup = join(archiveRoot, id + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
        renameSync(target, backup);
        log('已备份旧版 ' + id + ' → ' + backup);
      }

      // 移动新模块
      renameSync(found, target);

      // 补一个 module.prop（validate 时可能修过 version）
      try {
        writeFileSync(join(target, 'module.prop'), stringifyProp(v.prop), 'utf8');
      } catch { /* 写不了就用原文件 */ }

      log('已安装 ' + id + ' v' + v.prop.version);

      // 装完自动挂载（立即生效）
      let mounted = false;
      try {
        const r = await getMount()?.mount?.(id);
        mounted = !!(r && r.ok !== false);
      } catch { /* 挂载失败不影响安装本身 */ }

      return { ok: true, id, action: existing ? 'update' : 'install', backup, mounted, prop: v.prop };
    } catch (e) {
      // 回滚：新模块没进去就把备份挪回来
      try {
        if (backup && existsSync(backup) && !existsSync(target)) renameSync(backup, target);
      } catch { /* 回滚失败只能保留备份 */ }
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }

  /** 丢弃一个安装会话。 */
  function discard(token) {
    try { rmSync(join(stagingRoot, String(token || '')), { recursive: true, force: true }); return { ok: true }; }
    catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }

  /**
   * 移除模块：先 unmount，再把目录移到归档。
   *
   * 不真删 —— 用户可能装错、想恢复，或者误点。
   *
   * @param {string} id
   * @returns {Promise<{ok:boolean, id?:string, archivedTo?:string, error?:string}>}
   */
  async function remove(id) {
    const sid = String(id || '').trim();
    if (!ID_RE.test(sid)) return { ok: false, error: 'id 不合法' };
    // 内置模块不允许移除（会破坏基础功能）；4.0 起内置模块在插件目录，直接拒绝
    const dir = dirOf(sid);
    if (!existsSync(dir)) return { ok: false, error: '模块不存在' };
    if (builtinRoot && dir === join(builtinRoot, sid)) return { ok: false, error: '内置模块不能移除（随插件版本更新；可在功能开关里关闭单个功能）' };
    if (existsSync(join(dir, 'module.prop'))) {
      try {
        const prop = parseProp(readFileSync(join(dir, 'module.prop'), 'utf8'));
        if (String(prop.builtin || '') === 'true') return { ok: false, error: '内置模块不能移除' };
      } catch { /* ignore */ }
    }
    try {
      try { getMount()?.unmount?.(sid); } catch { /* 卸不掉也继续 */ }
      mkdirSync(archiveRoot, { recursive: true });
      const dest = join(archiveRoot, sid + '-' + new Date().toISOString().replace(/[:.]/g, '-'));
      renameSync(dir, dest);
      log('已移除 ' + sid + ' → ' + dest);
      return { ok: true, id: sid, archivedTo: dest };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * 模块详情：文件列表 + 体积 + 注册的资源。
   *
   * @param {string} id
   * @returns {{ok:boolean, id?:string, prop?:object, files?:Array, bytes?:number, dir?:string, error?:string}}
   */
  function detail(id) {
    const sid = String(id || '').trim();
    if (!ID_RE.test(sid)) return { ok: false, error: 'id 不合法' };
    const dir = dirOf(sid);
    if (!existsSync(dir)) return { ok: false, error: '模块不存在' };
    try {
      const prop = existsSync(join(dir, 'module.prop')) ? parseProp(readFileSync(join(dir, 'module.prop'), 'utf8')) : {};
      const files = listTree(dir);
      const { bytes } = statTree(dir);
      return { ok: true, id: sid, prop, dir, files, bytes };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  // 启动时清一次 staging 残留
  sweepStaging();

  return { inspect, commit, discard, remove, detail, _stagingRoot: stagingRoot };
}

export default { createInstaller, parseProp, stringifyProp, validateModule };
