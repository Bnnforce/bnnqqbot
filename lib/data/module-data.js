/**
 * data/module-data — 模块数据命名空间
 *
 * 模块的数据**也归数据层管**（不是各写各的目录）：统一落在
 * `{dataRoot}/content/modules/<moduleId>/`，注册表里有 `modules` 条目，
 * 面板能统一浏览，模块装卸不影响数据留存。
 *
 * 隔离：每个模块只能看到自己 id 下的目录，路径里的 `..` 一律拒绝。
 *
 * @module dsh-bnnqqbot/data/module-data
 */
import { join, normalize, sep } from 'node:path';
import { mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { readJson, readText } from '../base/io/read.js';
import { writeJsonAtomic, writeTextAtomic, appendLine, withLock } from '../base/store.js';

/** 模块 id 合法形态（与模块扫描同源，避免路径注入）。 */
const MODULE_ID = /^[a-z][a-z0-9_-]{1,39}$/;

/**
 * 校验模块 id。
 *
 * @param {string} moduleId
 * @returns {string}
 */
export function assertModuleId(moduleId) {
  const id = String(moduleId ?? '');
  if (!MODULE_ID.test(id)) throw new Error('非法模块 id：' + id);
  return id;
}

/**
 * 造一个模块的数据入口。
 *
 * @param {{dataRoot:string, moduleId:string}} p
 */
/**
 * 把任意 key 压成安全的文件名片段（锁文件用）。
 *
 * @param {string} key
 * @returns {string}
 */
function sanitizeKey(key) {
  const s = String(key ?? '').trim();
  if (!s) return 'default';
  // 只留字母数字连字符下划线；其余换成 _；最长 40
  return s.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'default';
}

export function createModuleData({ dataRoot, moduleId }) {
  const id = assertModuleId(moduleId);
  const baseDir = join(dataRoot, 'content', 'modules', id);
  /** 把相对路径解析到模块目录内；越界一律拒绝（不改写、不静默降级）。 */
  const resolveInside = (rel) => {
    const raw = String(rel ?? '');
    if (raw === '') return baseDir;
    if (raw.startsWith('/') || raw.startsWith('\\') || /^[A-Za-z]:/.test(raw)) {
      throw new Error('模块数据不接受绝对路径：' + raw);
    }
    if (raw.split(/[/\\]/).includes('..')) {
      throw new Error('模块数据路径越界：' + raw);
    }
    const full = join(baseDir, normalize(raw));
    // 双保险：解析结果必须仍在模块目录下
    if (full !== baseDir && !full.startsWith(baseDir + sep)) {
      throw new Error('模块数据路径越界：' + raw);
    }
    return full;
  };

  return {
    id,
    dir: baseDir,

    /** 目录是否已存在 */
    exists: (rel = '') => existsSync(resolveInside(rel)),

    /** 读 JSON（缺失返回 fallback） */
    json: (rel, fallback = null) => readJson(resolveInside(rel), fallback),

    /** 原子写 JSON */
    writeJson: (rel, value) => writeJsonAtomic(resolveInside(rel), value),

    /** 读文本 */
    text: (rel, fallback = '') => readText(resolveInside(rel), fallback),

    /** 原子写文本 */
    writeText: (rel, text) => writeTextAtomic(resolveInside(rel), text),

    /** 追加一行（jsonl 用） */
    append: (rel, line) => appendLine(resolveInside(rel), line),

    /** 建目录 */
    mkdir: (rel = '') => {
      try { mkdirSync(resolveInside(rel), { recursive: true }); return { ok: true }; }
      catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    },

    /**
     * 列条目（一级，不含递归）。
     *
     * @param {string} rel
     */
    list: (rel = '') => {
      const dir = resolveInside(rel);
      if (!existsSync(dir)) return [];
      const out = [];
      for (const name of readdirSync(dir)) {
        if (name.startsWith('.')) continue;
        const full = join(dir, name);
        let st;
        try { st = statSync(full); } catch { continue; }
        out.push({ name, dir: st.isDirectory(), bytes: st.isDirectory() ? 0 : st.size, updatedAt: st.mtimeMs });
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    },

    /**
     * 串行化本模块内同名 key 的写操作。
     *
     * @param {string} key
     * @param {Function} fn
     */
    // 锁文件必须是**真实路径**（withLock 用它算同目录），
    // 所以把 key 映射成模块目录下的一个虚拟锁文件。
    lock: (key, fn) => {
      // 锁文件放模块目录下（withLock 要真实路径）。内容会被 list() 过滤掉。
      const lockTarget = resolveInside('state-' + sanitizeKey(key) + '.json');
      return withLock(lockTarget, fn);
    },

    /**
     * 带锁的读-改-写 JSON。
     *
     * 模块常见写法是 `const all = data.json(f); all[k] = v; data.writeJson(f, all)` ——
     * 两个群同时触发时都会读到同样的旧内容，后写的覆盖先写的，**丢更新**。
     * 用这个包一层，同文件名的读改写串行化。
     *
     * @param {string} rel 相对路径（如 'state.json'）
     * @param {(current:any) => any} mutator 收到当前内容，返回新内容（返回 undefined 表示不改）
     * @param {any} [fallback] 文件不存在时的初始值
     * @returns {Promise<{ok:boolean, value?:any, error?:string}>}
     */
    async update(rel, mutator, fallback = {}) {
      if (typeof mutator !== 'function') return { ok: false, error: 'mutator 必须是函数' };
      const path = resolveInside(rel);
      return withLock(path, async () => {
        const current = readJson(path, fallback);
        const next = await mutator(current);
        if (next === undefined) return { ok: true, value: current };
        const w = writeJsonAtomic(path, next);
        return w && w.ok === false ? { ok: false, error: w.error } : { ok: true, value: next };
      });
    },
  };
}
