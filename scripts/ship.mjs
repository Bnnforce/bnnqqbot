#!/usr/bin/env node
/**
 * ship — 一条命令发版（自检 → 打包 → 发布 npm → 提交 → GitHub Release → 推送快照）
 *
 *   node scripts/ship.mjs patch --msg "修复 xxx"
 *   node scripts/ship.mjs 3.5.0 --msg "..." --no-publish   # 只发 GitHub
 *   node scripts/ship.mjs --dry-run patch                 # 只打印步骤
 *
 * 设计：任何一步失败立刻停（不带着坏状态继续发）。版本号只允许语义化；
 * npm 与 GitHub 的失败会原样打印，不吞。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { } from 'node:crypto';
import { } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const dryRun = flags.includes('--dry-run');
const noPublish = flags.includes('--no-publish');
const msgIdx = process.argv.indexOf('--msg');
const message = msgIdx >= 0 ? String(process.argv[msgIdx + 1] || '') : '';
const bump = args[0] || '';

const pkgPath = join(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const parseVer = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(String(v || ''));
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' } : null;
};
const current = parseVer(pkg.version);
if (!current) { console.error('ship: 当前 package.json 版本号不合法：' + pkg.version); process.exit(1); }
let next = pkg.version;
if (bump === 'patch') next = current.major + '.' + current.minor + '.' + (current.patch + 1);
else if (bump === 'minor') next = current.major + '.' + (current.minor + 1) + '.0';
else if (bump === 'major') next = (current.major + 1) + '.0.0';
else if (parseVer(bump)) next = bump;
else if (bump) { console.error('ship: 版本参数只能是 patch/minor/major 或 x.y.z，收到：' + bump); process.exit(1); }
if (parseVer(next).pre) { /* 预发布版本照发 */ }

const steps = [];
const run = (label, cmd, cmdArgs, opts = {}) => {
  steps.push(label);
  console.log('▶ ' + label);
  if (dryRun) { console.log('  (dry-run) ' + cmd + ' ' + cmdArgs.join(' ')); return; }
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('✗ 失败：' + label);
    if (opts.quiet) console.error(String(r.stdout || '') + String(r.stderr || ''));
    process.exit(r.status ?? 1);
  }
};

console.log('== ship v' + next + (dryRun ? '（dry-run）' : '') + ' ==');
if (next !== pkg.version) {
  if (!dryRun) {
    pkg.version = next;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  }
  console.log('▶ 版本号 ' + pkg.version + ' → ' + next);
} else {
  console.log('▶ 版本号保持 ' + next);
}

run('同步版本到源码/文档', 'node', ['scripts/version.mjs']);
// 发布前核对 = 自检 + 全部审计 + 生成 docs/发布核对.md（单次执行，避免重复跑 check）
// 质量报告先跑：自检会断言报告版本与 package.json 一致，报告过期会拦发布
run('质量报告（全部套件）', 'node', ['scripts/quality-report.mjs']);
run('发布前核对（含自检）', 'node', ['scripts/release-checklist.mjs']);
run('打包', 'node', ['scripts/pack.mjs']);
// 本机安装的插件目录也要同步，否则「仓库是新的、跑的插件还是旧的」（踩过）
run('同步本机安装', 'node', ['scripts/dev-sync.mjs']);
if (!noPublish) run('发布 npm', 'npm', ['publish', '--access', 'public', '--registry', 'https://registry.npmjs.org/'], { quiet: true });
run('提交', 'git', ['add', '-A']);
const commitMsg = 'v' + next + (message ? '：' + message : '：发版');
run('git commit', 'git', ['commit', '-m', commitMsg]);
run('GitHub Release', 'node', ['scripts/release.mjs', next]);

// 推送 GitHub 快照（独立脚本：网络失败可单独重试 node scripts/push-snapshot.mjs）
run('推送 GitHub 快照', 'node', ['scripts/push-snapshot.mjs']);

console.log('');
console.log('✓ ship 完成：v' + next + (dryRun ? '（dry-run，未执行任何变更）' : ''));
