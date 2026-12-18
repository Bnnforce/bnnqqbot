/**
 * base/store — 数据存储基础
 *
 * 为什么是基础（不是模块）：
 *   · 原子写 + 锁 + 权限，模块自己做会坏数据
 *   · 多模块共享同一份注册表
 *
 * 提供：
 *   store.io.*        原子读写（writeJson / writeText / appendLine）
 *   store.registry()  注册表（17 类数据的路径定义）
 *   store.kindPath()  取某类的绝对路径
 *   store.list()      列某类的条目
 *
 * 数据根：{workspace}/Bot/用户数据/
 */
import { readFileSync, writeFileSync, appendFileSync, renameSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';

const LOCKED = new Map();

/* ── 原子 IO ── */

export function writeTextAtomic(file, text) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
    writeFileSync(tmp, String(text), 'utf8');
    renameSync(tmp, file);
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}

export function writeJsonAtomic(file, value) {
  return writeTextAtomic(file, JSON.stringify(value, null, 2) + '\n');
}

export function appendLine(file, line) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, String(line) + '\n', 'utf8');
    return { ok: true };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function readText(file, fallback = '') {
  try { return readFileSync(file, 'utf8'); } catch { return fallback; }
}

/**
 * 串行化同名 key 的写操作（防并发双写）。
 *
 * @param {string} key
 * @param {Function} fn
 */
export async function withLock(key, fn) {
  const prev = LOCKED.get(key) || Promise.resolve();
  let release;
  const cur = new Promise((r) => { release = r; });
  LOCKED.set(key, prev.then(() => cur));
  try {
    await prev;
    return await fn();
  } finally {
    release();
    if (LOCKED.get(key) === prev.then(() => cur)) LOCKED.delete(key);
  }
}

/* ── 注册表 ── */

/**
 * 载入注册表。
 *
 * @param {string} dataRoot
 */
/**
 * 内置默认注册表：首次安装（数据根还没有 _registry.json）时自举用。
 * 有文件就以文件为准，文件缺项时这里兜底。
 */
export const DEFAULT_REGISTRY = Object.freeze({
  version: 1,
  kinds: {
    points: { label: '积分账户', path: 'content/points', format: 'json', writable: 'system' },
    birthday: { label: '生日档', path: 'content/birthday', format: 'json', writable: 'all' },
    diary: { label: '群日记', path: 'content/diary', format: 'markdown', writable: 'system' },
    slang: { label: '群内黑话', path: 'content/slang', format: 'json', writable: 'all' },
    taste: { label: '人生清单', path: 'content/taste', format: 'markdown', writable: 'owner' },
    memory: { label: '群记忆', path: 'content/memory', format: 'markdown', writable: 'owner_or_self' },
    history: { label: '消息存档', path: 'content/history', format: 'jsonl', writable: 'system' },
    chronicle: { label: '群史', path: 'content/chronicle', format: 'json', writable: 'system' },
    relationsInteractions: { label: '互动记录', path: 'content/relations/interactions', format: 'json', writable: 'system' },
    relationsPairing: { label: '结缘结果', path: 'content/relations/pairing', format: 'json', writable: 'system' },
    relationsScores: { label: '关系分', path: 'content/relations/scores', format: 'json', writable: 'system' },
    life: { label: '生活流', path: 'content/life', format: 'jsonl', writable: 'system' },
    people: { label: '群友小传', path: 'content/people', format: 'markdown', writable: 'owner' },
    members: { label: '群成员台账', path: 'content/members', format: 'json', writable: 'system' },
    mood: { label: '情绪状态', path: 'content/mood', format: 'json', writable: 'system' },
    roam: { label: '漫游记录', path: 'content/roam', format: 'json', writable: 'system' },
    events: { label: '群事件', path: 'content/events', format: 'jsonl', writable: 'system' },
    modules: { label: '模块数据', path: 'content/modules', format: 'dir', writable: 'all' },
  },
  configs: {},
  states: {
    modelDefault: { label: '默认模型', path: 'state/model-default.json', format: 'json' },
    moodAxes: { label: '情感轴', path: 'state/mood-axes.json', writer: 'plugin' },
    lifeSim: { label: '生活模拟', path: 'state/life-sim.json', writer: 'plugin' },
    sentRefs: { label: '引用缓存（机器人发出消息索引+正文）', path: 'state/sent-refs.json', writer: 'plugin' },
  },
  logs: {},
  caches: {},
});

/** 注册表解析缓存：file -> { sig, raw }。registryOf() 每次调用都读+解析同一个文件。 */
const REGISTRY_RAW_CACHE = new Map();
function registryFileSig(file) {
  try {
    const st = statSync(file);
    return String(st.ino) + ':' + String(st.mtimeMs) + ':' + String(st.size);
  } catch { return ''; }
}

export function loadRegistry(dataRoot) {
  const file = join(dataRoot, '_registry.json');
  const sig = registryFileSig(file);
  let j = null;
  if (sig !== '') {
    const hit = REGISTRY_RAW_CACHE.get(file);
    if (hit && hit.sig === sig) {
      j = hit.raw;
    } else {
      j = readJson(file, null);
      REGISTRY_RAW_CACHE.set(file, { sig, raw: j });
    }
  } else {
    j = readJson(file, null);
  }
  if (j && j.kinds && Object.keys(j.kinds).length > 0) {
    // states/logs/configs 也要逐项合并：文件里缺的键用默认值补齐
    //（否则首次安装缺 moodAxes → 情绪轴写不进去；旧注册表缺 lifeSim 同理）。
    return {
      ok: true,
      registry: {
        ...DEFAULT_REGISTRY,
        ...j,
        kinds: { ...DEFAULT_REGISTRY.kinds, ...(j.kinds || {}) },
        states: { ...DEFAULT_REGISTRY.states, ...(j.states || {}) },
        logs: { ...DEFAULT_REGISTRY.logs, ...(j.logs || {}) },
        configs: { ...DEFAULT_REGISTRY.configs, ...(j.configs || {}) },
      },
      file,
    };
  }
  return { ok: false, registry: { ...DEFAULT_REGISTRY, kinds: { ...DEFAULT_REGISTRY.kinds } }, file };
}

/**
 * 取某个 kind 的绝对目录。
 *
 * @param {string} dataRoot
 * @param {object} registry
 * @param {string} kindId
 */
export function kindDir(dataRoot, registry, kindId) {
  const k = registry && registry.kinds && registry.kinds[kindId];
  if (!k) return '';
  return join(dataRoot, k.path);
}

/** 列某 kind 的条目（文件名 + 大小 + mtime）。 */
export function listKind(dataRoot, registry, kindId) {
  const dir = kindDir(dataRoot, registry, kindId);
  if (!dir || !existsSync(dir)) return [];
  const out = [];
  const walk = (d, rel) => {
    let ns = [];
    try { ns = readdirSync(d); } catch { return; }
    for (const n of ns) {
      if (n.startsWith('.')) continue;
      const f = join(d, n);
      const r = rel ? rel + '/' + n : n;
      let st; try { st = statSync(f); } catch { continue; }
      if (st.isDirectory()) walk(f, r);
      else out.push({ key: r, bytes: st.size, updatedAt: st.mtimeMs });
    }
  };
  walk(dir, '');
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * 造 store 对象（给模块 ctx.store）。
 *
 * @param {{dataRoot:string}} p
 */
export function createStore({ dataRoot }) {
  const registry = () => loadRegistry(dataRoot).registry;
  return {
    dataRoot,
    io: { writeTextAtomic, writeJsonAtomic, appendLine, readJson, readText, withLock },
    registry,
    kindDir: (id) => kindDir(dataRoot, registry(), id),
    list: (id) => listKind(dataRoot, registry(), id),
    json: (rel, fallback) => readJson(join(dataRoot, rel), fallback),
    writeJson: (rel, v) => writeJsonAtomic(join(dataRoot, rel), v),
    text: (rel, fallback) => readText(join(dataRoot, rel), fallback),
    writeText: (rel, t) => writeTextAtomic(join(dataRoot, rel), t),
  };
}
