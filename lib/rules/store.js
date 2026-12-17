/**
 * rules/store — 规则持久化 + 文档同步
 *
 * 存储位置：{dataRoot}/config/rules.json（由 base deps.paths.config 推导）。
 * 文档同步：{Bot}/人格/规则/40-门禁规则.md（模型可见）与仓库 docs/门禁规则.md。
 * 读取：按 mtime+size 缓存（改文件后下一次判定/下一轮提示词立即生效）。
 *
 * 失败策略：
 *   · 文件缺失/损坏 → 全部回默认（不抛错、不阻断收发）
 *   · 写入失败 → 返回 {ok:false,error}，由调用方（RPC/自检）呈现
 *
 * @module dsh-bnnqqbot/rules/store
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { writeTextAtomic, writeJsonAtomic } from '../base/io/write.js';
import { DEFAULT_RULES, buildGateDoc, mergeRules, normalizeRules } from './engine.js';

/** 缓存：path -> { sig, rules } */
const CACHE = new Map();

/** 规则文件路径。 */
export function rulesFile(dataRoot) {
  const root = String(dataRoot ?? '');
  return root ? join(root, 'config', 'rules.json') : '';
}

/** 读规则（带缓存；缺失/损坏 → 默认值）。 */
export function readRules(dataRoot) {
  const file = rulesFile(dataRoot);
  if (!file) return { ...DEFAULT_RULES };
  let sig = '';
  try {
    const st = statSync(file);
    sig = st.ino + ':' + st.mtimeMs + ':' + st.size;
  } catch {
    CACHE.delete(file);
    return { ...DEFAULT_RULES };
  }
  const hit = CACHE.get(file);
  if (hit && hit.sig === sig) return { ...hit.rules };
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    // 落盘形状：{ version: 1, rules: {...} }；也兼容直接写扁平的旧文件
    const body = raw && typeof raw === 'object' && raw.rules && typeof raw.rules === 'object' ? raw.rules : raw;
    const rules = normalizeRules(body);
    CACHE.set(file, { sig, rules });
    return { ...rules };
  } catch {
    CACHE.delete(file);
    return { ...DEFAULT_RULES };
  }
}

/** 清缓存（测试/强制刷新）。 */
export function clearRulesCache() {
  CACHE.clear();
}

/**
 * 保存规则补丁并同步门禁文档。
 *
 * @param {{dataRoot:string, botRoot?:string, repoRoot?:string, patch:object}} p
 * @returns {{ok:boolean, rules?:object, error?:string, synced?:string[]}}
 */
export function saveRules({ dataRoot, botRoot, repoRoot, patch } = {}) {
  const file = rulesFile(dataRoot);
  if (!file) return { ok: false, error: '找不到数据目录，规则未保存' };
  let merged;
  try {
    const current = readRules(dataRoot);
    merged = mergeRules(current, patch);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  const w = writeJsonAtomic(file, { version: 1, rules: merged });
  if (!w || w.ok === false) return { ok: false, error: (w && w.error) || '规则写入失败' };
  CACHE.delete(file);
  const synced = syncRuleDocs({ dataRoot, botRoot, repoRoot, rules: merged });
  return { ok: true, rules: merged, synced };
}

/**
 * 把当前规则渲染成文档并写到模型可见规则目录与仓库文档。
 *
 * @param {{dataRoot:string, botRoot?:string, repoRoot?:string, rules?:object}} p
 * @returns {string[]} 实际写入的路径
 */
export function syncRuleDocs({ dataRoot, botRoot, repoRoot, rules } = {}) {
  const current = rules || readRules(dataRoot);
  const doc = buildGateDoc(current);
  const targets = [];
  const bot = String(botRoot ?? '');
  if (bot) targets.push(join(bot, '人格', '规则', '40-门禁规则.md'));
  const repo = String(repoRoot ?? '');
  // 只有仓库里本来就有 docs/ 才同步（安装后的包体不带 docs，别在 node_modules 里造目录）
  if (repo && existsSync(join(repo, 'docs'))) targets.push(join(repo, 'docs', '门禁规则.md'));
  const written = [];
  for (const file of targets) {
    try {
      const r = writeTextAtomic(file, doc);
      if (r && r.ok) written.push(file);
    } catch { /* 单个目标失败不阻断另一个 */ }
  }
  return written;
}

/** 规则文件路径（给 RPC/自检展示）。 */
export function rulesInfo(dataRoot, botRoot, repoRoot) {
  const file = rulesFile(dataRoot);
  const rules = readRules(dataRoot);
  const docs = [];
  if (botRoot) docs.push(join(String(botRoot), '人格', '规则', '40-门禁规则.md'));
  if (repoRoot && existsSync(join(String(repoRoot), 'docs'))) docs.push(join(String(repoRoot), 'docs', '门禁规则.md'));
  return { file, rules, docs };
}

/** 从 dataRoot 反推 botRoot（{Bot}/用户数据 → {Bot}）。 */
export function botRootOfDataRoot(dataRoot) {
  const root = String(dataRoot ?? '');
  if (!root) return '';
  const parent = dirname(resolve(root));
  return parent;
}
