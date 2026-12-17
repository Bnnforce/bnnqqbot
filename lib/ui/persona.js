/**
 * ui/persona — 人格文件的面板后端
 *
 * 面板的「人格」Tab 需要能：
 *   · 看见人格目录的真实路径（角色卡 / 规则 / 配置）
 *   · 读、改单个文件（改完下一次注入就生效，人格有 mtime 缓存）
 *   · 导入整包人格（zip：角色卡 + 规则 + persona-config.json）
 *   · 切换全局默认 / 某个群的人格
 *
 * 安全边界（都是硬约束，不是建议）：
 *   · 只允许访问 {人格根}/角色卡、{人格根}/规则 两个目录，其余一律拒绝
 *   · 文件名只允许 [A-Za-z0-9._\u4e00-\u9fa5-]，且必须 .md；不允许路径分隔符
 *   · 写入前自动备份；导入按「新增 or 覆盖」逐文件确认，落盘失败整体回滚
 *
 * @module dsh-bnnqqbot/ui/persona
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync, rmSync, renameSync, mkdtempSync } from 'node:fs';
import { join, resolve, sep, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { resolvePersona, resetPersonaCache } from '../persona/source.js';
import { writeJsonAtomic } from '../base/io/write.js';
import { diag } from '../transport/diag.js';

/** 允许访问的子目录（其余一律拒）。 */
const ALLOWED_DIRS = new Set(['角色卡', '规则']);

/** 合法的文件名（不含路径分隔符、不以 . 开头）。 */
const NAME_RE = /^[A-Za-z0-9.\u4e00-\u9fa5_()（） -]{1,64}\.md$/;

/** 单个文件大小上限（人格卡 40KB 已经很大）。 */
const MAX_FILE_BYTES = 512 * 1024;

/**
 * 人格根目录（由 workspace 推导，和注入用的是同一套逻辑）。
 *
 * @param {string} workspace
 * @returns {{root:string, rulesDir:string, personasDir:string, configFile:string, defaultPersona:string, byGroup:object}}
 */
export function personaPaths(workspace) {
  const p = resolvePersona(workspace);
  return {
    root: p.root,
    rulesDir: p.rulesDir,
    personasDir: p.personasDir,
    configFile: join(p.root, 'persona-config.json'),
    defaultPersona: p.defaultPersona,
    byGroup: p.byGroup,
  };
}

/**
 * 解析「子目录 + 文件名」为绝对路径，并校验不越界。
 *
 * @param {object} paths personaPaths 的返回值
 * @param {string} dir '角色卡' | '规则'
 * @param {string} name 文件名（必须 .md）
 * @returns {{ok:true, dir:string, file:string} | {ok:false, error:string}}
 */
export function resolvePersonaFile(paths, dir, name) {
  const d = String(dir || '').trim();
  const n = String(name || '').trim();
  if (!ALLOWED_DIRS.has(d)) return { ok: false, error: '只允许访问「角色卡」或「规则」目录' };
  if (!n || n.includes('/') || n.includes('\\') || n.includes('..')) {
    return { ok: false, error: '非法文件名' };
  }
  if (!NAME_RE.test(n)) return { ok: false, error: '文件名只能用中英文、数字、括号和 .md 后缀' };
  const baseDir = d === '角色卡' ? paths.personasDir : paths.rulesDir;
  if (!baseDir) return { ok: false, error: '人格目录没有配置' };
  const full = resolve(baseDir, n);
  if (!full.startsWith(resolve(baseDir) + sep) && full !== resolve(baseDir)) {
    return { ok: false, error: '非法路径' };
  }
  return { ok: true, dir: baseDir, file: full };
}

/** 列目录下的 .md 文件（带大小与 mtime）。 */
function listMd(dir) {
  const out = [];
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names.sort()) {
    if (!n.endsWith('.md') || n.startsWith('_') || n.startsWith('.')) continue;
    const full = join(dir, n);
    try {
      const st = statSync(full);
      if (!st.isFile()) continue;
      out.push({ name: n, size: st.size, mtime: st.mtimeMs });
    } catch { /* 单个文件读失败跳过 */ }
  }
  return out;
}

/** 读 persona-config.json（失败返回空对象）。 */
function readConfig(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) || {}; } catch { return {}; }
}

/**
 * 人格清单。
 *
 * @param {string} workspace
 * @returns {object}
 */
export function listPersonas(workspace) {
  const paths = personaPaths(workspace);
  const cfg = readConfig(paths.configFile);
  const personas = listMd(paths.personasDir);
  const rules = listMd(paths.rulesDir);
  return {
    root: paths.root,
    exists: existsSync(paths.root),
    configFile: paths.configFile,
    rulesDir: paths.rulesDir,
    personasDir: paths.personasDir,
    defaultPersona: String(cfg.defaultPersona || ''),
    byGroup: cfg.byGroup && typeof cfg.byGroup === 'object' ? cfg.byGroup : {},
    /** 兼容旧字段名（面板可能读它） */
    personas,
    rules,
    // 当前真实生效的人格卡大小（验证注入链路是通的）
    activeChars: (() => {
      try {
        const name = String(cfg.defaultPersona || '');
        if (!name) return 0;
        const f = join(paths.personasDir, name + '.md');
        return existsSync(f) ? readFileSync(f, 'utf8').length : 0;
      } catch { return 0; }
    })(),
  };
}

/**
 * 读一个文件。
 *
 * @returns {{ok:boolean, text?:string, name?:string, dir?:string, size?:number, error?:string}}
 */
export function readPersonaFile(workspace, dir, name) {
  const paths = personaPaths(workspace);
  const r = resolvePersonaFile(paths, dir, name);
  if (!r.ok) return { ok: false, error: r.error };
  if (!existsSync(r.file)) return { ok: false, error: '文件不存在' };
  try {
    const st = statSync(r.file);
    if (!st.isFile()) return { ok: false, error: '不是文件' };
    if (st.size > MAX_FILE_BYTES) return { ok: false, error: '文件过大（上限 512KB）' };
    return { ok: true, text: readFileSync(r.file, 'utf8'), name: String(name), dir: String(dir), size: st.size };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 保存一个文件（自动备份原文件）。
 *
 * @returns {{ok:boolean, bytes?:number, backup?:string, error?:string}}
 */
export function writePersonaFile(workspace, dir, name, text) {
  const paths = personaPaths(workspace);
  const r = resolvePersonaFile(paths, dir, name);
  if (!r.ok) return { ok: false, error: r.error };
  const body = String(text ?? '');
  if (Buffer.byteLength(body, 'utf8') > MAX_FILE_BYTES) return { ok: false, error: '内容过大（上限 512KB）' };
  try {
    mkdirSync(r.dir, { recursive: true });
    let backup;
    if (existsSync(r.file)) {
      backup = r.file + '.bak-' + Date.now();
      copyFileSync(r.file, backup);
    }
    writeFileSync(r.file, body, 'utf8');
    resetPersonaCache();   // 立即生效（mtimeKey 有 2s TTL，面板写入必须主动失效）
    diag('persona.write', { dir: String(dir), name: String(name), bytes: Buffer.byteLength(body, 'utf8') });
    return { ok: true, bytes: Buffer.byteLength(body, 'utf8'), ...(backup ? { backup } : {}) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 删除一个文件（移到归档，可恢复）。
 *
 * @returns {{ok:boolean, archivedTo?:string, error?:string}}
 */
export function removePersonaFile(workspace, dir, name) {
  const paths = personaPaths(workspace);
  const r = resolvePersonaFile(paths, dir, name);
  if (!r.ok) return { ok: false, error: r.error };
  if (!existsSync(r.file)) return { ok: false, error: '文件不存在' };
  try {
    const trash = join(paths.root, '_归档', 'deleted-' + new Date().toISOString().slice(0, 10));
    mkdirSync(trash, { recursive: true });
    const dest = join(trash, String(dir) + '__' + String(name));
    renameSync(r.file, dest);
    resetPersonaCache();
    diag('persona.remove', { dir: String(dir), name: String(name), archivedTo: dest });
    return { ok: true, archivedTo: dest };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 切换人格（全局默认 / 某个群）。
 *
 * @param {string} workspace
 * @param {{persona:string, groupId?:string}} p
 * @returns {{ok:boolean, defaultPersona?:string, byGroup?:object, error?:string}}
 */
export function selectPersona(workspace, { persona, groupId } = {}) {
  const paths = personaPaths(workspace);
  const cfg = readConfig(paths.configFile);
  const name = String(persona ?? '').trim();
  const gid = String(groupId ?? '').trim();
  if (!cfg.byGroup || typeof cfg.byGroup !== 'object') cfg.byGroup = {};
  if (name) {
    const card = join(paths.personasDir, name + '.md');
    if (!existsSync(card)) return { ok: false, error: '没有这个角色卡：' + name };
  }
  if (!name) return { ok: false, error: '缺人格名' };
  if (gid) cfg.byGroup[gid] = name;
  else cfg.defaultPersona = name;
  const w = writeJsonAtomic(paths.configFile, cfg);
  if (w && w.ok === false) return { ok: false, error: w.error || '写入失败' };
  resetPersonaCache();
  diag('persona.select', { name, group: gid ? gid.slice(0, 8) : 'default' });
  return { ok: true, defaultPersona: String(cfg.defaultPersona || ''), byGroup: cfg.byGroup };
}

/** zip 上传体积上限（人格包都是文本，8MB 已非常宽松）。 */
const MAX_ZIP_BYTES = 8 * 1024 * 1024;
/** 单个人格包解压后允许的文件数上限。 */
const MAX_ZIP_FILES = 200;

/**
 * 把人格 zip 解成「角色卡/规则 + 文件名 + 正文」的列表。
 *
 * 支持两种结构：
 *   · 平铺：xxx.md + 规则/yyy.md（顶层若有 角色卡/ 也用它的名字）
 *   · 带一层目录：MyPersona/xxx.md + MyPersona/规则/yyy.md
 *
 * 解压用系统 unzip（模块安装也是这条路径，本机已验证可用）。
 *
 * @param {Buffer} zipBuf
 * @returns {{ok:true, files:Array<{dir:string,name:string,text:string}>} | {ok:false, error:string}}
 */
export function readPersonaZip(zipBuf) {
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length === 0) return { ok: false, error: '空文件' };
  if (zipBuf.length > MAX_ZIP_BYTES) return { ok: false, error: '压缩包过大（上限 8MB）' };
  const work = mkdtempSync(join(tmpdir(), 'bnn-persona-zip-'));
  try {
    const zipPath = join(work, 'in.zip');
    writeFileSync(zipPath, zipBuf);
    const out = join(work, 'x');
    mkdirSync(out, { recursive: true });
    // unzip 不一定在 DSH 进程的 PATH 里（而模块安装那条路径能跑通说明它在）。
    // 这里按候选路径找：PATH → usr/bin/unzip → /system/bin/unzip。
    const unzipBin = (() => {
      if (process.env.DSH_UNZIP && existsSync(process.env.DSH_UNZIP)) return process.env.DSH_UNZIP;
      for (const c of ['/data/user/0/com.dsharnessmobile.shell/files/usr/bin/unzip', '/system/bin/unzip']) {
        if (existsSync(c)) return c;
      }
      return 'unzip';
    })();
    const r = spawnSync(unzipBin, ['-o', '-q', zipPath, '-d', out], { encoding: 'utf8' });
    if (r.status !== 0) {
      return { ok: false, error: '解压失败：' + String(r.stderr || r.error?.message || '').slice(0, 120) };
    }
    // 收集所有 .md（跳掉 __MACOSX / 隐藏目录）
    const found = [];
    const walk = (dir, rel) => {
      let names = [];
      try { names = readdirSync(dir); } catch { return; }
      for (const n of names.sort()) {
        if (n === '__MACOSX' || n.startsWith('.')) continue;
        const full = join(dir, n);
        const relPath = rel ? rel + '/' + n : n;
        let st;
        try { st = statSync(full); } catch { continue; }
        if (st.isDirectory()) { walk(full, relPath); continue; }
        if (!n.endsWith('.md') || st.size > MAX_FILE_BYTES) continue;
        if (found.length >= MAX_ZIP_FILES) return;
        found.push({ relPath, dir, name: n });
      }
    };
    walk(out, '');
    if (found.length === 0) return { ok: false, error: '压缩包里没有 .md 文件' };

    // 判定每个文件属于哪个目录：看相对路径里有没有 角色卡 / 规则
    const files = [];
    for (const f of found) {
      const segs = f.relPath.split('/');
      let dir = '角色卡';
      const hit = segs.find((s) => s === '角色卡' || s === '规则' || s === 'personas' || s === 'rules');
      if (hit === '规则' || hit === 'rules') dir = '规则';
      else if (hit === '角色卡' || hit === 'personas') dir = '角色卡';
      // 顶层目录名就是人格名时的 xxx.md → 角色卡
      let text = '';
      try { text = readFileSync(join(f.dir, f.name), 'utf8'); } catch { continue; }
      files.push({ dir, name: f.name, text });
    }
    if (files.length === 0) return { ok: false, error: '压缩包里没有可导入的 .md' };
    return { ok: true, files };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    try { rmSync(work, { recursive: true, force: true }); } catch { /* 清理失败不影响结果 */ }
  }
}

/**
 * 导入人格文件。
 *
 * 输入是逐文件列表（前端解 zip 或选单文件后逐条发来）：
 *   [{ dir:'角色卡'|'规则', name:'xxx.md', text:'...' }]
 *
 * 为什么不全在后端解 zip：本机没有可靠的纯 JS zip 依赖，
 * 而模块安装那边是靠 `unzip` 二进制做的（宿主环境有，面板端不一定）。
 * 前端拿 File 直接读文本更稳：人格文件就是 markdown，一行都没二进制。
 *
 * 行为：
 *   · 同名文件默认不覆盖（conflict 返回给前端让用户选），overwrite=true 才覆盖
 *   · 全部校验通过才落盘；中途失败回滚已写的文件
 *
 * @returns {{ok:boolean, written?:string[], skipped?:string[], conflicts?:string[], error?:string}}
 */
export function importPersonaFiles(workspace, files, { overwrite = false } = {}) {
  const paths = personaPaths(workspace);
  if (!Array.isArray(files) || files.length === 0) return { ok: false, error: '没有文件' };
  if (files.length > 200) return { ok: false, error: '一次最多导入 200 个文件' };

  // ① 全部先校验
  const planned = [];
  const conflicts = [];
  for (const f of files) {
    const dir = String(f?.dir ?? '').trim();
    const name = String(f?.name ?? '').trim();
    const text = String(f?.text ?? '');
    const r = resolvePersonaFile(paths, dir, name);
    if (!r.ok) return { ok: false, error: name + '：' + r.error };
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) return { ok: false, error: name + '：文件过大' };
    if (!text.trim()) return { ok: false, error: name + '：内容为空' };
    if (existsSync(r.file)) {
      if (!overwrite) { conflicts.push(String(dir) + '/' + String(name)); continue; }
    }
    planned.push({ dir: String(dir), name: String(name), file: r.file, text });
  }
  if (conflicts.length > 0) {
    return { ok: false, error: '有同名文件，确认覆盖后才能导入', conflicts };
  }

  // ② 落盘（记住已写的，失败回滚）
  const written = [];
  try {
    for (const p of planned) {
      mkdirSync(join(paths.root, p.dir), { recursive: true });
      if (existsSync(p.file)) copyFileSync(p.file, p.file + '.bak-' + Date.now());
      writeFileSync(p.file, p.text, 'utf8');
      written.push(p.dir + '/' + p.name);
    }
  } catch (e) {
    for (const w of written) {
      try { rmSync(join(paths.root, w), { force: true }); } catch { /* 回滚尽力而为 */ }
    }
    return { ok: false, error: '写入失败已回滚：' + (e instanceof Error ? e.message : String(e)) };
  }
  resetPersonaCache();
  diag('persona.import', { count: written.length });
  return { ok: true, written };
}
