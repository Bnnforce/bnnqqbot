#!/usr/bin/env node
/**
 * 工具清单生成：node scripts/tools-catalog.mjs
 * 扫描仓库当前注册的全部工具（基础层内置 + 各模块），写 docs/工具清单.md。
 * check 的 tools-catalog 断言会校验清单与运行结果一致（名称/数量）。
 */
import { writeFileSync } from 'node:fs';
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { initModules } = await import(join(ROOT, 'lib/modules/index.js'));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const ws = mkdtempSync(join(tmpdir(), 'bnn-tools-doc-'));
let mods;
try {
  mods = await initModules({ workspace: ws, logger: quiet, defaultEnabled: true });
} finally {
  try { rmSync(ws, { recursive: true, force: true }); } catch { /* ignore */ }
}
const toolFamily = (name) => {
  const n = String(name || '');
  if (n.startsWith('memory_') || n === 'search_kb') return '知识记忆';
  if (n.startsWith('qqbot_')) return 'QQ 管理';
  if (n.startsWith('data_')) return '数据';
  if (n.startsWith('play_')) return '玩法';
  if (n.startsWith('read_')) return '查询';
  if (n.startsWith('write_')) return '写入';
  if (n.startsWith('bili_')) return 'B站';
  if (n.startsWith('list_')) return '列表';
  if (n.startsWith('set_')) return '设置';
  if (n.startsWith('fire_')) return '主动能力';
  if (n.startsWith('get_')) return '日历';
  if (n.startsWith('ocr_')) return '图像识别';
  return '其它';
};
const all = [
  ...((mods.baseTools || []).map((t) => ({ name: String(t.name), module: 'base', description: String(t.description || '') }))),
  ...((mods.tools || []).map((t) => ({ name: String(t.name), module: String(t.module || 'module'), description: String(t.description || '') }))),
].filter((t) => t.name).sort((a, b) => a.name.localeCompare(b.name));
const lines = [];
lines.push('# 工具清单（自动生成）');
lines.push('');
lines.push('> 由 `node scripts/tools-catalog.mjs` 生成；check 的 `tools-catalog` 断言校验与运行结果一致。');
lines.push('');
lines.push('## 概览');
lines.push('');
lines.push('- 共 ' + all.length + ' 个工具（基础层 ' + (mods.baseTools || []).length + ' 个 + 模块 ' + (mods.tools || []).length + ' 个）。');
lines.push('- 开关：DSH 面板「系统 › 工具」或 `{dataRoot}/state/tools.json` 的 `disabled` 列表；关闭后重启 DSH 生效，不注册该工具（模型看不到）。');
lines.push('- 功能级开关：DSH 面板「系统 › 功能」（`features.<engineId>`，关闭整套引擎的命令/工具/事件）。');
lines.push('- 合并与兼容：记忆与知识库合并为统一知识记忆族（`memory_search` / `memory_write` / `memory_list`；旧名 `search_kb` 保留）；`read_group_*` 与 `read_*` 同义并存（旧名保留）。');
lines.push('');
lines.push('## 按模块');
lines.push('');
const byMod = new Map();
for (const t of all) {
  if (!byMod.has(t.module)) byMod.set(t.module, []);
  byMod.get(t.module).push(t);
}
for (const [mod, list] of [...byMod.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  lines.push('### ' + mod + '（' + list.length + '）');
  lines.push('');
  lines.push('| 工具名 | 分类 | 说明 |');
  lines.push('|---|---|---|');
  for (const t of list) lines.push('| `' + t.name + '` | ' + toolFamily(t.name) + ' | ' + t.description.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 120) + ' |');
  lines.push('');
}
writeFileSync(join(ROOT, 'docs', '工具清单.md'), lines.join('\n') + '\n', 'utf8');
console.log('✓ 已生成 docs/工具清单.md：' + all.length + ' 个工具 / ' + byMod.size + ' 个模块');
process.exit(0);
