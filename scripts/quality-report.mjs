#!/usr/bin/env node
/**
 * quality-report — 跑全部质量套件并生成 docs/质量报告.md（发版/开源交付的可复跑证据）
 *
 *   node scripts/quality-report.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const NODE_BIN = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
const suites = [
  ['自检（脚本全部断言）', ['scripts/check.mjs']],
  ['端到端链路', ['scripts/e2e-check.mjs']],
  ['用户旅程冒烟（全新工作区）', ['scripts/smoke.mjs']],
  ['客户端 RPC 逻辑（真实代码执行）', ['scripts/client-logic.mjs']],
  ['RPC 注册退避重试（HMR 叠加）', ['scripts/rpc-retry-test.mjs']],
  ['真实引擎面板 RPC（无引擎自动跳过）', ['scripts/panel-e2e.mjs']],
  ['卡片链路', ['scripts/card-check.mjs']],
  ['安全审计', ['scripts/security-audit.mjs']],
  ['媒体/附件链路', ['scripts/media-audit.mjs']],
  ['配置端到端生效', ['scripts/config-behavior.mjs']],
  ['长跑资源审计', ['scripts/longrun-audit.mjs']],
  ['升级/迁移兼容', ['scripts/migration-audit.mjs']],
  ['静态残留（未用 import=0）', ['scripts/deadcode-audit.mjs']],
  ['发布物干净度', ['scripts/package-audit.mjs']],
  ['性能基准', ['scripts/bench.mjs']],
  ['长跑压力（有界）', ['scripts/stress.mjs']],
  ['并发行为（排队/插话/合并）', ['scripts/concurrency-behavior.mjs']],
  ['提示词预算（独立脚本）', ['scripts/prompt-audit.mjs']],
];
const rows = [];
let failed = 0;
// 先写一份「运行中」占位：自检里的 quality-report 断言会读这份文档，
// 若沿用上一次的失败结果会变成「因旧失败而永远失败」的死锁。
writeFileSync(join(ROOT, 'docs/质量报告.md'), [
    '# 质量报告（自动生成）',
    '',
    '> 由 npm run quality 生成；套件执行中，结束后会覆盖为最终结果。',
    '',
    '## 版本',
    '',
    '- 插件版本：v' + pkg.version,
    '- 生成时间：' + new Date().toISOString(),
    '- 结论：**运行中**',
    '',
    '## 套件结果',
    '',
    '（执行中）',
    '',
].join('\n'));
for (const [name, args] of suites) {
  const started = Date.now();
  const r = spawnSync(NODE_BIN, args.map((a) => join(ROOT, a)), { cwd: ROOT, encoding: 'utf8', timeout: 300000, env: { ...process.env, BNN_DIAG_TEST: '1' } });
  const out = String(r.stdout || '') + String(r.stderr || '');
  const ok = r.status === 0;
  const ms = Date.now() - started;
  const tail = out.trim().split('\n').filter(Boolean).slice(-1)[0] || '';
  rows.push({ name, ok, ms, detail: tail.slice(0, 110) });
  if (!ok) failed += 1;
  console.log((ok ? '✓ ' : '✗ ') + name + ' (' + ms + 'ms) —— ' + tail.slice(0, 90));
}
const lines = [];
lines.push('# 质量报告（自动生成）', '');
lines.push('> 由 `npm run quality` 生成：全部质量套件一次跑完，结果落盘作为发版/开源交付证据。', '');
lines.push('## 版本', '');
lines.push('- 插件版本：`v' + pkg.version + '`');
lines.push('- 生成时间：' + new Date().toISOString());
lines.push('- 结论：' + (failed === 0 ? '**全部通过**' : '**' + failed + ' 项失败**'), '');
lines.push('## 套件结果', '');
lines.push('| 套件 | 结果 | 耗时 | 最后一行输出 |');
lines.push('|---|---|---|---|');
for (const row of rows) lines.push('| ' + row.name + ' | ' + (row.ok ? '✅ 通过' : '❌ 失败') + ' | ' + row.ms + 'ms | ' + row.detail.replace(/\|/g, '\\|') + ' |');
lines.push('');
lines.push('## 说明', '');
lines.push('- 自检覆盖：语法/安全/官方兼容/并发/性能/行为/文档/发布物/UI 文案/隐私；');
lines.push('- 套件与发布前核对（`npm run release-checklist`）互补：核对清单更偏向发版流程与合规项，质量报告偏向代码与链路。');
writeFileSync(join(ROOT, 'docs/质量报告.md'), lines.join('\n'));
console.log('');
console.log(failed === 0 ? '✓ 质量报告已生成：docs/质量报告.md（全部通过）' : '✗ 质量报告显示 ' + failed + ' 项失败');
process.exit(failed === 0 ? 0 : 1);