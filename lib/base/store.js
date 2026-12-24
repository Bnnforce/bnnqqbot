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
 * 内置默认注册表：首次安装（数据根还没有 _registry.json）自举用，也是旧注册表缺项时的补齐来源。
 *
 * 唯一真相源是文件（{dataRoot}/_registry.json）；这里只描述「一份完整注册表长什么样」。
 * 新增数据路径时必须同时加在这里 —— ensureRegistry() 会在启动时把缺的项写回文件，
 * 否则就会出现「代码在写、注册表没登记」的孤儿目录（2026-12-22 查出的 aliases / life-sim / modules）。
 */
export const DEFAULT_REGISTRY = Object.freeze({
  version: 1,
  root: 'Bot/用户数据',
  sources: {
    bot: '{WORKSPACE}/Bot',
    persona: '{bot}/人格',
    ext: '{DATA_ROOT}/.qqbot-extensions/data',
    personaData: '~/.dsh/data/dsh-anti-ai-persona',
    qqbot: '{DATA_ROOT}/.qqbot',
  },
  rules: {
    singleTruth: '本文件是数据路径的唯一真相源；代码只按 kind 取路径，不硬编码',
    writer: '每条数据的 writer 是唯一许可写者；新增第二写者必须先改这里',
    noOrphanDir: 'content/ 下不允许注册表未登记的子目录',
    noOrphanFile: 'content/ 根下不允许直接放文件，必须进某个 kind 目录',
    legacy: 'legacy 为迁移来源（token:相对路径），null 表示需人工确认',
    notManaged: 'Bot/dshqqbot/.qqbot/ 与 ~/.dsh/ 不在管理范围，见 note',
    retention: 'retentionDays 是自动清理的唯一年限来源；null = 永不自动清理',
  },
  kinds: {
    points: { label: '积分账本', path: 'content/points', format: 'json-per-user', scope: 'user', writer: 'extension', readable: true, writable: 'self' },
    birthday: { label: '生日档', path: 'content/birthday', format: 'markdown-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'owner_or_self' },
    diary: { label: '日记', path: 'content/diary', format: 'markdown', scope: 'global', writer: 'extension', readable: true, writable: 'owner' },
    slang: { label: '黑话本', path: 'content/slang', format: 'md-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'owner' },
    taste: { label: '人生清单', path: 'content/taste', format: 'markdown', scope: 'global', writer: 'extension', readable: true, writable: 'owner' },
    knowledge: { label: '知识记忆库', path: 'content/knowledge', format: 'markdown', scope: 'group', writer: 'extension', readable: true, writable: 'owner' },
    memory: { label: '群记忆（旧）', path: 'content/memory', format: 'markdown', scope: 'group', writer: 'extension', readable: true, writable: 'owner' },
    history: { label: '消息存档', path: 'content/history', format: 'jsonl-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    chronicle: { label: '群史', path: 'content/chronicle', format: 'markdown', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    relationsInteractions: { label: '互动计分', path: 'content/relations/interactions', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    relationsPairing: { label: '结缘', path: 'content/relations/pairing', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'owner' },
    relationsScores: { label: '关系分', path: 'content/relations/scores', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    life: { label: '生活流', path: 'content/life', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    lifePlans: { label: '生活计划', path: 'content/life-sim', format: 'json', scope: 'global', writer: 'extension', readable: true, writable: 'system' },
    aliases: { label: '群别名', path: 'content/aliases', format: 'json', scope: 'group', writer: 'extension', readable: true, writable: 'all' },
    people: { label: '群友小传', path: 'content/people', format: 'markdown-per-user', scope: 'user', writer: 'extension', readable: true, writable: 'owner' },
    members: { label: '群成员台账', path: 'content/members', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    mood: { label: '情感', path: 'content/mood', format: 'json', scope: 'global', writer: 'plugin', readable: true, writable: 'system' },
    roam: { label: '逛逛历史', path: 'content/roam', format: 'json-per-group', scope: 'group', writer: 'extension', readable: true, writable: 'system' },
    events: { label: '人生事件', path: 'content/events', format: 'jsonl', scope: 'global', writer: 'plugin', readable: true, writable: 'system' },
    modules: { label: '模块数据', path: 'content/modules', format: 'dir', scope: 'global', writer: 'extension', readable: true, writable: 'all' },
  },
  configs: {
    birthday: { label: '生日配置', path: 'config/birthday.json', writer: 'extension' },
    game: { label: '玩法参数', path: 'config/game.json', writer: 'extension' },
    memory: { label: '记忆配置', path: 'config/memory.json', writer: 'extension' },
    peopleMemo: { label: '群友备忘配置', path: 'config/people-memo.json', writer: 'extension' },
    roam: { label: '逛逛配置', path: 'config/roam.json', writer: 'extension' },
    splitBubbles: { label: '分条发送配置', path: 'config/split-bubbles.json', writer: 'extension' },
    selfEvolve: { label: '自我演化配置', path: 'config/self-evolve.json', writer: 'extension' },
    weeklyReport: { label: '周报配置', path: 'config/weekly-report.json', writer: 'extension' },
  },
  states: {
    chronicle: { label: '群史游标', path: 'state/chronicle.json', writer: 'extension' },
    diary: { label: '日记游标', path: 'state/diary.json', writer: 'extension' },
    weeklyReport: { label: '周报游标', path: 'state/weekly-report.json', writer: 'extension' },
    birthday: { label: '生日调度游标', path: 'state/birthday.json', writer: 'extension' },
    modelDefault: { label: '默认模型', path: 'state/model-default.json', writer: 'extension' },
    versionGuard: { label: '版本守卫', path: 'state/version-guard.json', writer: 'extension' },
    personaLint: { label: '人格体检', path: 'state/persona-lint.json', writer: 'extension' },
    personaGroups: { label: '人格分组', path: 'state/persona-groups.json', writer: 'extension' },
    lifeStream: { label: '生活流游标', path: 'state/life-stream.json', writer: 'extension' },
    lifeSim: { label: '生活模拟', path: 'state/life-sim.json', writer: 'plugin' },
    ownTime: { label: '自有时间', path: 'state/own-time.json', writer: 'extension' },
    botIdentity: { label: '自我认同', path: 'state/bot-identity.json', writer: 'extension' },
    moodAxes: { label: '情感轴', path: 'state/mood-axes.json', writer: 'plugin' },
    sendLedger: { label: '发送台账', path: 'state/send-ledger.json', writer: 'extension' },
    sentRefs: { label: '引用缓存（机器人发出消息索引+正文）', path: 'state/sent-refs.json', writer: 'plugin' },
    tasksState: { label: '定时任务状态', path: 'state/tasks.json', writer: 'plugin' },
    groupNames: { label: '官方群名缓存', path: 'state/group-names.json', writer: 'extension' },
    sessionTitles: { label: '会话标题覆盖', path: 'state/session-titles.json', writer: 'extension' },
    sulk: { label: '小脾气状态', path: 'state/sulk.json', writer: 'extension' },
  },
  logs: {
    securityGuard: { path: 'logs/security-guard.log', writer: 'extension', retentionDays: 30 },
    diaryDiag: { path: 'logs/diary-diag.log', writer: 'extension', retentionDays: 30 },
    chronicleDiag: { path: 'logs/chronicle-diag.log', writer: 'extension', retentionDays: 30 },
    memoryGc: { path: 'logs/memory-gc.log', writer: 'extension', retentionDays: 30 },
    msgArchive: { path: 'logs/msg-archive.log', writer: 'extension', retentionDays: 30 },
    relationDims: { path: 'logs/relation-dims.log', writer: 'extension', retentionDays: 30 },
    roamDiag: { path: 'logs/roam-diag.log', writer: 'extension', retentionDays: 30 },
    heartbeatBridge: { path: 'logs/heartbeat-bridge.log', writer: 'extension', retentionDays: 30 },
    lifeStreamDiag: { path: 'logs/life-stream-diag.log', writer: 'extension', retentionDays: 30 },
    slangHarvest: { path: 'logs/slang-harvest.log', writer: 'extension', retentionDays: 30 },
    trimDiag: { path: 'logs/trim-diag.log', writer: 'extension', retentionDays: 30 },
    taskRegistryDiag: { path: 'logs/task-registry-diag.log', writer: 'extension', retentionDays: 30 },
    settingsRouteDiag: { path: 'logs/settings-route-diag.log', writer: 'extension', retentionDays: 30 },
    memoryRecall: { path: 'logs/memory-recall.log', writer: 'extension', retentionDays: 30 },
  },
  caches: {
    lastBotImage: { label: '最近bot图片', path: 'cache/last-bot-image.json', writer: 'extension', retentionDays: 7 },
    fileAttachment: { label: '文件转附件', path: 'cache/file-to-attachment.jsonl', writer: 'extension', retentionDays: 7 },
    randomImage: { label: '随机图历史', path: 'cache/random-image-history.json', writer: 'extension', retentionDays: 7 },
    recentReplies: { label: '近期回复去重', path: 'cache/recent-replies.json', writer: 'extension', retentionDays: 7 },
  },
  archive: {
    tasks: { label: '任务中心改前快照', path: 'archive/tasks', writer: 'plugin' },
    bak: { label: '*.bak 收口', path: 'archive/bak', writer: 'extension' },
    migrated: { label: '迁移前原样备份', path: 'archive/migrated', writer: 'migrator' },
  },
});

/** 注册表各段（counts 按这些段统计；archive 只展示不计数，与 userdata-check 口径一致）。 */
const COUNTED_SECTIONS = ['kinds', 'configs', 'states', 'logs', 'caches'];

/** 把文件里已有的段与默认注册表逐项合并（文件优先，缺项补齐）。 */
function mergeRegistryWithDefaults(raw) {
  const base = raw && raw.kinds && Object.keys(raw.kinds).length > 0 ? raw : {};
  const merged = {
    ...DEFAULT_REGISTRY,
    ...base,
    version: 1,
    kinds: { ...DEFAULT_REGISTRY.kinds, ...(base.kinds || {}) },
    configs: { ...DEFAULT_REGISTRY.configs, ...(base.configs || {}) },
    states: { ...DEFAULT_REGISTRY.states, ...(base.states || {}) },
    logs: { ...DEFAULT_REGISTRY.logs, ...(base.logs || {}) },
    caches: { ...DEFAULT_REGISTRY.caches, ...(base.caches || {}) },
    archive: { ...DEFAULT_REGISTRY.archive, ...(base.archive || {}) },
  };
  merged.counts = {};
  for (const sec of COUNTED_SECTIONS) merged.counts[sec] = Object.keys(merged[sec]).length;
  return merged;
}

/**
 * 注册表自愈：把默认注册表里缺的登记项写回 {dataRoot}/_registry.json。
 *
 * 为什么必须写回（不能只在内存合并）：
 *   · 文件才是真相源（data/README、userdata-check、面板路径页都读文件）；
 *   · 只在内存补默认值 → 代码写 content/aliases、content/life-sim、content/modules，
 *     文件里却没登记 → 检查报「孤儿目录」，面板也看不到这些数据；
 *   · 用户升级后新加的 kind/state 也只有写回才会出现在面板与备份里。
 *
 * 幂等：内容没变就不写（不刷 mtime、不重建缓存）。已有条目的自定义字段原样保留。
 *
 * @param {string} dataRoot
 * @returns {{ok:boolean, file:string, changed:boolean, registry:object}}
 */
export function ensureRegistry(dataRoot) {
  const root = String(dataRoot || '');
  const file = join(root, '_registry.json');
  const raw = readJson(file, null);
  const merged = mergeRegistryWithDefaults(raw);
  // 新装不落盘：数据根还不存在时只返回内存默认表（首次写入/迁移再物化），
  // 否则「装个插件就建用户数据目录」会破坏安装干净度（fresh-install 断言守这条）。
  if (!raw && !existsSync(root)) return { ok: true, file, changed: false, materialized: false, registry: merged };
  const changed = !raw || JSON.stringify(raw) !== JSON.stringify(merged);
  if (changed) {
    merged.updatedAt = new Date().toISOString();
    writeJsonAtomic(file, merged);
  }
  return { ok: true, file, changed, materialized: true, registry: merged };
}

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
  let sig = registryFileSig(file);
  // 数据根已存在但注册表缺失（首次写入后 / 旧版本升级）→ 物化一次默认表，
  // 保证「文件是唯一真相源」对每个真实数据根都成立；新装（数据根不存在）不落盘。
  if (sig === '' && existsSync(String(dataRoot || ''))) {
    try { ensureRegistry(dataRoot); sig = registryFileSig(file); } catch { /* 自愈失败按内存默认表继续 */ }
  }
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
    return { ok: true, registry: mergeRegistryWithDefaults(j), file };
  }
  return { ok: false, registry: mergeRegistryWithDefaults({}), file };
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
