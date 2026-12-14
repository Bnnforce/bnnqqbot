#!/usr/bin/env node
/**
 * audit-official — 对照官方基线做完整性审计
 *
 * 基准：`@tencent-connect/dsh-qqbot@0.5.6`（解压在 .tmp/upstream/official）。
 *
 * 查四件事：
 *   ① 官方文件是否齐全（94 个 js 一个不少）
 *   ② 官方配置项是否齐全
 *   ③ 被改动的官方文件，**导出符号**是否丢失（改代码不能把功能改丢）
 *   ④ 官方命令 / 工具是否仍能注册
 *
 * 用法：
 *   node scripts/audit-official.mjs              对照基线
 *   node scripts/audit-official.mjs --baseline <dir>   指定基线目录
 *
 * 退出码：0 全部通过 / 1 有缺失
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const baseIdx = args.indexOf('--baseline');
// 默认值是开发机的工作区路径 —— 只在本地开发时用，不是运行时代码。
// 开源后别的机器跑这个脚本需要传 --baseline 参数。
const BASELINE = baseIdx >= 0 ? resolve(args[baseIdx + 1]) : '/storage/emulated/0/DSH/.tmp/upstream/official';

const problems = [];
const notes = [];
const pass = (name, detail) => console.log('  \u2713 ' + name.padEnd(26) + detail);
const fail = (name, detail) => { console.log('  \u2717 ' + name.padEnd(26) + detail); problems.push(name + ': ' + detail); };

if (!existsSync(BASELINE)) {
  console.error('audit-official: 找不到官方基线 ' + BASELINE);
  console.error('先解压官方包到该目录，或用 --baseline 指定。');
  process.exit(1);
}

/** 递归收集 js（跳过 map） */
function walkJs(dir, base, out) {
  for (const name of readdirSync(dir)) {
    if (name.endsWith('.map')) continue;
    const full = join(dir, name);
    const rel = base ? base + '/' + name : name;
    if (statSync(full).isDirectory()) walkJs(full, rel, out);
    else if (name.endsWith('.js')) out.push(rel);
  }
  return out;
}

/** 提取导出符号 */
function exportsOf(file) {
  const text = readFileSync(file, 'utf8');
  const names = new Set();
  // export function / const / let / class / async function
  for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  // export { a, b as c }
  for (const m of text.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const seg = part.trim();
      if (!seg) continue;
      const as = seg.split(/\s+as\s+/);
      names.add((as[1] ?? as[0]).trim());
    }
  }
  // export default
  if (/export\s+default\b/.test(text)) names.add('default');
  return names;
}

// ── ① 文件齐全 ──
const baseLib = join(BASELINE, 'lib');
if (!existsSync(baseLib)) {
  console.error('audit-official: 基线里没有 lib/ 目录');
  process.exit(1);
}
const baseFiles = walkJs(baseLib, '', []);
const missingFiles = baseFiles.filter((rel) => !existsSync(join(ROOT, 'lib', rel)));
if (baseFiles.length === 0) fail('official-files', '基线扫到 0 个文件（基线目录不对）');
else if (missingFiles.length === 0) pass('official-files', baseFiles.length + ' 个官方文件齐全');
else fail('official-files', '缺 ' + missingFiles.length + ' 个：' + missingFiles.slice(0, 5).join(', '));

// ── ② 导出符号不丢 ──
const lostExports = [];
let changedFiles = 0;
for (const rel of baseFiles) {
  const ours = join(ROOT, 'lib', rel);
  if (!existsSync(ours)) continue;
  const baseText = readFileSync(join(baseLib, rel), 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '');
  const ourText = readFileSync(ours, 'utf8').replace(/^\/\/# sourceMappingURL=.*$/m, '');
  if (baseText === ourText) continue;
  changedFiles += 1;
  const baseExports = exportsOf(join(baseLib, rel));
  const ourExports = exportsOf(ours);
  for (const name of baseExports) {
    if (!ourExports.has(name)) lostExports.push(rel + '#' + name);
  }
}
if (changedFiles === 0) fail('official-exports', '没有扫到任何改动（检测失效）');
else if (lostExports.length === 0) pass('official-exports', changedFiles + ' 个改动文件，导出符号完整');
else fail('official-exports', '丢了 ' + lostExports.length + ' 个导出：' + lostExports.slice(0, 6).join(', '));

// ── ③ 配置项齐全 ──
function configKeys(file) {
  const text = readFileSync(file, 'utf8');
  const keys = new Set();
  for (const m of text.matchAll(/^\s{4}([a-zA-Z][a-zA-Z0-9]*):\s*(?:Schema|z\.)/gm)) keys.add(m[1]);
  return keys;
}
const baseCfg = configKeys(join(baseLib, 'config.js'));
const ourCfg = configKeys(join(ROOT, 'lib/config.js'));
const lostCfg = [...baseCfg].filter((k) => !ourCfg.has(k));
if (baseCfg.size === 0) fail('official-config', '基线配置扫到 0 项（检测失效）');
else if (lostCfg.length === 0) pass('official-config', baseCfg.size + ' 个官方配置项齐全（另增 ' + [...ourCfg].filter((k) => !baseCfg.has(k)).length + ' 项）');
else fail('official-config', '缺 ' + lostCfg.join(', '));

// ── ④ 官方命令仍全部可构建 ──
try {
  const mod = await import(join(ROOT, 'lib/commands/index.js'));
  if (typeof mod.describeCommands !== 'function' || typeof mod.buildCommandList !== 'function') {
    fail('official-commands', 'commands/index.js 缺少 buildCommandList / describeCommands');
  } else {
    const fakeDeps = {
      config: { access: { commandMode: 'open' } },
      manager: { accountAccess: null },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
    };
    const list = mod.buildCommandList(fakeDeps);
    const names = list.map((c) => (Array.isArray(c.name) ? c.name[0] : c.name));
    // 官方命名：QQBot 特有的 5 个带 bot- 前缀（避免与群内其他 bot 命令冲突）
    const expected = ['new', 'unarchive', 'compact', 'model', 'preset', 'stop', 'bot-ping', 'bot-version', 'bot-me', 'bot-status', 'bot-help'];
    const lost = expected.filter((n) => !names.includes(n));
    if (list.length === 0) fail('official-commands', '构建出 0 个命令（检测失效）');
    else if (lost.length === 0) pass('official-commands', list.length + ' 个命令可构建（含 help）');
    else fail('official-commands', '缺 ' + lost.join(', '));
  }
} catch (error) {
  fail('official-commands', '构建抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
}

// ── 汇总 ──
console.log('');
if (problems.length === 0) {
  console.log('官方基线审计：通过（' + notes.length + ' 条备注）');
  process.exit(0);
}
console.log('官方基线审计：' + problems.length + ' 项不通过');
for (const p of problems) console.log('  - ' + p);
process.exit(1);
