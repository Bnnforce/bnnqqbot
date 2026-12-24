#!/usr/bin/env node
/**
 * migrate-knowledge — 把旧的「群记忆卡」与 kb.json 迁进统一知识记忆库。
 *
 * 用法：
 *   node scripts/migrate-knowledge.mjs            # 只读预览（默认）
 *   node scripts/migrate-knowledge.mjs --apply    # 真写（幂等，可重跑）
 *   node scripts/migrate-knowledge.mjs --workspace /path/to/ws
 *
 * 来源：
 *   · {dataRoot}/content/memory/groups/<gid>/entities/groups/*.md  → kind=memory 笔记
 *   · {dataRoot}/content/modules/<模块>/kb.json → 每群 docs → kind=knowledge 笔记
 * 去向：{dataRoot}/content/knowledge/<gid>/<id>.md（Markdown + frontmatter）
 * 原文件不动（保留可回滚）；重复运行不会重复导入（按标题/内容去重）。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { initBase } from '../lib/base/index.js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const wsArg = (() => { const i = args.indexOf('--workspace'); return i >= 0 ? args[i + 1] : ''; })();
const workspace = resolve(wsArg || process.env.DSH_WORKSPACE || join(process.cwd(), '..', '..'));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const base = initBase({ workspace, logger: quiet, config: { personaScaffold: false } });
const dataRoot = base.dataRoot;
const K = base.kinds.knowledge;

function listDirs(dir) {
  try { return readdirSync(dir).filter((n) => { try { return statSync(join(dir, n)).isDirectory(); } catch { return false; } }); } catch { return []; }
}
function listFiles(dir, suffix) {
  try { return readdirSync(dir).filter((n) => n.endsWith(suffix)); } catch { return []; }
}

const plans = new Map();
const addPlan = (gid, patch) => {
  const cur = plans.get(gid) || { memoryText: '', kbDocs: [] };
  if (patch.memoryText) cur.memoryText = (cur.memoryText ? cur.memoryText + '\n\n' : '') + patch.memoryText;
  if (patch.kbDocs) cur.kbDocs.push(...patch.kbDocs);
  plans.set(gid, cur);
};

// ① 旧记忆卡
const memGroups = join(dataRoot, 'content', 'memory', 'groups');
for (const gid of listDirs(memGroups)) {
  const cardDir = join(memGroups, gid, 'entities', 'groups');
  const parts = listFiles(cardDir, '.md').map((f) => { try { return readFileSync(join(cardDir, f), 'utf8').trim(); } catch { return ''; } }).filter(Boolean);
  if (parts.length) addPlan(gid, { memoryText: parts.join('\n\n') });
}
// ② 旧 kb.json（模块数据目录）
const modRoot = join(dataRoot, 'content', 'modules');
for (const mod of listDirs(modRoot)) {
  const f = join(modRoot, mod, 'kb.json');
  if (!existsSync(f)) continue;
  let raw = null;
  try { raw = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
  if (!raw || typeof raw !== 'object') continue;
  for (const gid of Object.keys(raw)) {
    const docs = raw[gid] && Array.isArray(raw[gid].docs) ? raw[gid].docs : [];
    if (docs.length) addPlan(gid, { kbDocs: docs });
  }
}

const report = [];
let totalMemory = 0, totalKb = 0, totalSkipped = 0;
for (const [gid, legacy] of plans) {
  if (!apply) {
    const has = K.listNotes(base.deps, gid).length;
    report.push({ group: gid, memoryChars: legacy.memoryText.length, kbDocs: legacy.kbDocs.length, existingNotes: has, action: 'preview' });
    continue;
  }
  try {
    const r = await K.importLegacy(base.deps, gid, legacy);
    totalMemory += r.memory ? 1 : 0;
    totalKb += r.kb;
    totalSkipped += r.skipped;
    report.push({ group: gid, memoryImported: r.memory, kbImported: r.kb, skipped: r.skipped });
  } catch (e) {
    report.push({ group: gid, error: e instanceof Error ? e.message : String(e) });
  }
}

console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', dataRoot, groups: plans.size, report, totals: apply ? { memory: totalMemory, kb: totalKb, skipped: totalSkipped } : undefined }, null, 1));
console.log(apply ? '✓ 迁移完成（幂等，可重跑）' : '（预览模式，未写入；加 --apply 执行）');
