#!/usr/bin/env node
/**
 * 4.0 共享知识库扫描 CLI：
 *   node scripts/scan-knowledge.mjs --workspace /storage/emulated/0/DSH [--force]
 *
 * 扫描工作区资料（场景 / 事件库 / 人格角色卡 / archive 旧事实库 / 仓库 docs+README / 图库索引）
 * 进 dataRoot/content/knowledge/global/。增量：state/knowledge-scan.json。
 */
import { resolve } from 'node:path';
import { initBase } from '../lib/base/index.js';

const argv = process.argv.slice(2);
const arg = (name, def = '') => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const workspace = resolve(arg('workspace', process.cwd()));
const force = argv.includes('--force');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const base = initBase({ workspace, logger: quiet });
const r = await base.knowledgeScan({ force });
console.log(JSON.stringify({ workspace, dataRoot: base.dataRoot, added: r.added, updated: r.updated, skipped: r.skipped, removed: r.removed, bySource: r.bySource, errors: r.errors.slice(0, 5), lastScanAt: r.lastScanAt }, null, 2));
console.log('共享库统计：', JSON.stringify(base.knowledgeStats()));
process.exit(r.ok ? 0 : 1);
