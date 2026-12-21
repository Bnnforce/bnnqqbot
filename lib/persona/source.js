/**
 * persona/source — 人格与规则的注入源
 *
 * 官方 dsh-qqbot 的 prompt 管道已经完整（systemPrompt.section + 分节解析），
 * 但 session-manager 里 `personaCard: () => ''` 是**恒空**的（TODO split-2）。
 * 本文件补上数据源：从 {workspace}/Bot/人格/ 读配置、规则、角色卡。
 *
 * 目录约定（来自 persona-config.json）：
 *   {人格根}/persona-config.json   { defaultPersona, rulesDir, personasDir }
 *   {人格根}/{rulesDir}/*.md       规则（按文件名排序）
 *   {人格根}/{personasDir}/<名字>.md  角色卡
 *
 * 注入格式：单段 markdown。群/私差异用 `[群聊]` / `[私聊]` 标记，
 * 官方 selectPersonaText 会按标记过滤（见 lib/prompt/persona.js）。
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from '../base/io/write.js';

const DEFAULT_ROOT = 'Bot/人格';

/** resolvePersona 结果缓存 TTL：每轮 prompt 组装都会调用（读配置 + 3 次 existsSync）。 */
const RESOLVE_TTL_MS = 2000;
/** workspace -> { at, value } */
const RESOLVE_CACHE = new Map();

/** 读 JSON，失败返回 fallback。 */
function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

/** 读文本，失败返回空串。 */
function readText(file) {
  try { return readFileSync(file, 'utf8'); } catch { return ''; }
}

/**
 * 解析人格根目录与配置。
 *
 * @param {string} workspace
 * @returns {{root:string, config:object, rulesDir:string, personasDir:string, defaultPersona:string}}
 */
export function resolvePersona(workspace) {
  const ws = String(workspace || process.cwd());
  const now = Date.now();
  const hit = RESOLVE_CACHE.get(ws);
  if (hit && now - hit.at < RESOLVE_TTL_MS) return hit.value;
  // workspace 在不同调用点含义不同：config.cwd 往往已经是 {项目}/Bot，
  // 而 initBase 传的是项目根。按候选路径找，以 persona-config.json 存在为准。
  const candidates = [
    join(ws, DEFAULT_ROOT),        // ws = 项目根 → {ws}/Bot/人格
    join(ws, '人格'),               // ws = Bot 目录 → {ws}/人格
    join(ws, '..', DEFAULT_ROOT),  // ws = Bot 的子目录
  ];
  const root = candidates.find((p) => existsSync(join(p, 'persona-config.json'))) ?? candidates[0];
  const config = readJson(join(root, 'persona-config.json'), {}) || {};
  const value = {
    root,
    config,
    rulesDir: join(root, String(config.rulesDir || '规则')),
    personasDir: join(root, String(config.personasDir || '角色卡')),
    defaultPersona: String(config.defaultPersona || ''),
    /** 按群覆盖的人格：{ [groupId]: personaName } */
    byGroup: config.byGroup && typeof config.byGroup === 'object' ? config.byGroup : {},
  };
  RESOLVE_CACHE.set(ws, { at: now, value });
  return value;
}

/**
 * 读规则目录下所有用户自定义规则 .md（按文件名排序）；跳过自动生成的门禁文档。
 *
 * @param {string} rulesDir
 * @returns {Array<{name:string, text:string}>}
 */
export const AUTO_RULE_DOC = '40-门禁规则.md';
export function loadRules(rulesDir) {
  let names = [];
  // 自动生成的门禁文档不进人格提示词：规则摘要由 lib/prompt/rules.js 的 buildRulesText 注入
  //（同一份门禁摘要注入两遍既费 token 又互相干扰）。用户自定义规则 md 照常加载。
  try { names = readdirSync(rulesDir).filter((n) => n.endsWith('.md') && n !== AUTO_RULE_DOC); } catch { return []; }
  names.sort();
  const out = [];
  for (const n of names) {
    const text = readText(join(rulesDir, n)).trim();
    if (text) out.push({ name: n, text });
  }
  return out;
}

/**
 * 列出可用人格（角色卡文件名，去掉 .md）。
 *
 * @param {string} personasDir
 * @returns {string[]}
 */
export function listPersonas(personasDir) {
  try {
    return readdirSync(personasDir)
      .filter((n) => n.endsWith('.md'))
      .map((n) => n.replace(/\.md$/, ''));
  } catch { return []; }
}

/**
 * 读某个人格的角色卡。
 *
 * @param {string} personasDir
 * @param {string} name
 * @returns {string}
 */
export function loadPersonaCard(personasDir, name) {
  if (!name) return '';
  const file = join(personasDir, String(name) + '.md');
  if (!existsSync(file)) return '';
  try { if (!statSync(file).isFile()) return ''; } catch { return ''; }
  return readText(file).trim();
}

/**
 * 组装人格注入文本。
 *
 * @param {{workspace:string, persona?:string, scope?:string, withRules?:boolean}} p
 * @returns {string}
 */
export function buildPersonaText({ workspace, persona, scope = 'group', withRules = true } = {}) {
  const p = resolvePersona(workspace);
  const name = String(persona || p.defaultPersona || '');
  const blocks = [];

  if (withRules) {
    const rules = loadRules(p.rulesDir);
    if (rules.length) {
      blocks.push('## 规则层');
      blocks.push('');
      for (const r of rules) {
        blocks.push('### ' + r.name.replace(/\.md$/, ''));
        blocks.push('');
        blocks.push(r.text);
        blocks.push('');
      }
    }
  }

  const card = loadPersonaCard(p.personasDir, name);
  if (card) {
    blocks.push('## 人格层');
    blocks.push('');
    blocks.push(card);
    blocks.push('');
  }

  return blocks.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 缓存：{ key -> { mtimeKey, text } } */
const CACHE = new Map();

/** mtimeKey 结果缓存 TTL：每轮 prompt 组装都会调用，目录 readdir+stat 在外部存储上 1–4ms。 */
const MTIME_TTL_MS = 2000;
/** root -> { at, key } */
const MTIME_CACHE = new Map();

/**
 * 规则目录 + 角色卡的最后修改时间（变了就重读）。
 *
 * 2 秒 TTL；面板写入（ui/persona）和切换人格都会调 resetPersonaCache() 立即失效。
 * 外部直接改文件最多延迟 2 秒被感知。
 */
function mtimeKey(p) {
  const now = Date.now();
  const hit = MTIME_CACHE.get(p.root);
  if (hit && now - hit.at < MTIME_TTL_MS) return hit.key;
  const parts = [p.rulesDir, p.personasDir].map((d) => {
    try {
      let latest = 0;
      for (const n of readdirSync(d)) {
        try { const s = statSync(join(d, n)); if (s.isFile()) latest = Math.max(latest, s.mtimeMs); } catch { /* ignore */ }
      }
      return latest;
    } catch { return 0; }
  });
  const key = parts.join(':');
  MTIME_CACHE.set(p.root, { at: now, key });
  return key;
}

/**
 * 带缓存的人格文本（人格卡/规则没变就不重读）。
 *
 * @param {{workspace:string, persona?:string, scope?:string}} p
 * @returns {string}
 */
/**
 * 取人格文本（带缓存）。
 *
 * 人格选择优先级：
 *   1. 显式 `persona` 参数
 *   2. `byGroup[peerId]` —— 这个群单独切过
 *   3. `defaultPersona`
 *
 * @param {{workspace:string, persona?:string, scope?:string, peerId?:string}} p
 */
export function buildPersonaCached({ workspace, persona, scope = 'group', peerId } = {}) {
  const p = resolvePersona(workspace);
  const groupPick = peerId ? String(p.byGroup[peerId] || '') : '';
  const name = String(persona || groupPick || p.defaultPersona || '');
  const key = p.root + '|' + name + '|' + scope + '|' + (peerId || '');
  const mk = mtimeKey(p);
  const hit = CACHE.get(key);
  if (hit && hit.mk === mk) return hit.text;
  const text = buildPersonaText({ workspace, persona: name, scope });
  CACHE.set(key, { mk, text });
  return text;
}

/**
 * 列出可选人格（带"是否当前默认"标记）。
 *
 * 注意与 `listPersonas(personasDir)` 区分：那个只要名字数组，
 * 这个要带上当前选中的是谁，供 /人格切换 显示。
 *
 * @param {string} workspace
 * @returns {Array<{name:string, current:boolean}>}
 */
export function listPersonaChoices(workspace) {
  const p = resolvePersona(workspace);
  return listPersonas(p.personasDir)
    .filter((n) => n && !n.startsWith('_'))
    .map((n) => ({ name: n, current: n === p.defaultPersona }));
}

/**
 * 给某个群设定人格（写回 persona-config.json 的 byGroup）。
 *
 * @param {string} workspace
 * @param {string} peerId 群 openid（空串 = 改全局 defaultPersona）
 * @param {string} name 人格名（空串 = 清除该群覆盖）
 * @returns {{ok:boolean, error?:string}}
 */
export function setPersonaFor(workspace, peerId, name) {
  const p = resolvePersona(workspace);
  const file = join(p.root, 'persona-config.json');
  const cardFile = join(p.personasDir, String(name) + '.md');
  if (name && !existsSync(cardFile)) {
    return { ok: false, error: '没有这个角色卡：' + name };
  }
  const cfg = readJson(file, null) || {};
  if (!cfg.byGroup || typeof cfg.byGroup !== 'object') cfg.byGroup = {};
  if (peerId) {
    if (name) cfg.byGroup[peerId] = name;
    else delete cfg.byGroup[peerId];
  } else {
    cfg.defaultPersona = name || cfg.defaultPersona;
  }
  const w = writeJsonAtomic(file, cfg);
  resetPersonaCache();   // 人格变了，缓存全失效
  return w && w.ok === false ? { ok: false, error: w.error } : { ok: true };
}

/** 清缓存（人格文件被改后可强制刷新）。 */
export function resetPersonaCache() {
  CACHE.clear();
  MTIME_CACHE.clear();
  RESOLVE_CACHE.clear();
}
