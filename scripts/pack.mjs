#!/usr/bin/env node
/**
 * 打包（开源发布用）
 *
 * 流程：自检 → 按 package.json 的 files 字段打 tgz 到 dist/
 *
 * 自检不通过不产出，避免把坏包发出去。
 * **只打 files 里列的**：开发脚本（scripts/）、文档（docs/）、归档（archive/）、
 * sourcemap（*.map）都不进包 —— 这些是本机开发资产，不是运行所需。
 *
 * 注意：本机没有独立的 gzip 可执行文件（tar -z 会失败），
 * 所以先用 tar -cf 生成 .tar，再用 Node 的 zlib 压缩。
 *
 *   node scripts/pack.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync, cpSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NODE_BIN = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);

function run(script, args = []) {
  const r = spawnSync(NODE_BIN, [join(ROOT, script), ...args], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run('scripts/check.mjs');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const dist = join(ROOT, 'dist');
mkdirSync(dist, { recursive: true });
for (const name of readdirSync(dist)) {
  if (name.endsWith('.tgz') || name.endsWith('.tar')) rmSync(join(dist, name), { force: true });
}

// 只打 package.json files 里列出的、且真实存在的条目
const declared = Array.isArray(pkg.files) && pkg.files.length > 0
  ? pkg.files
  : ['lib', 'modules', 'README.md', 'LICENSE'];
// package.json 是安装必需的（npm 会自动带，手搓 tar 必须显式加）
const essential = ['package.json'];
const entries = [...new Set([...essential, ...declared])].filter((p) => existsSync(join(ROOT, p)));
const missing = declared.filter((p) => !existsSync(join(ROOT, p)));
if (missing.length > 0) console.warn('pack: 跳过不存在的条目：' + missing.join(', '));
if (entries.length === 0) {
  console.error('pack: files 里没有一项存在，拒绝打包');
  process.exit(1);
}

// ⚠️ 必须有 package/ 前缀。
//
// npm（dsh plugin add 用的）解包 tgz 时会 strip 掉第一层目录。如果 tgz 里直接是
// 「package.json / lib/...」，strip 之后 lib/ 就没了，文件平铺到包根 ——
// 插件加载时找 ./lib/index.js 直接 ENOENT，报的还是别的包的错，极难查。
//
// 标准 npm tarball 都是 package/package.json / package/lib/...
const stageDir = join(dist, 'package');
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });
for (const entry of entries) {
  cpSync(join(ROOT, entry), join(stageDir, entry), { recursive: true });
}

const tarPath = join(dist, 'package.tar');
const tar = spawnSync('tar', [
  '--exclude=*.map',
  '--exclude=node_modules',
  '--exclude=.git',
  '--exclude=.DS_Store',
  '-cf', tarPath,
  'package',
], { cwd: dist, stdio: 'inherit' });

if (tar.status !== 0) {
  console.error('pack: tar 失败');
  process.exit(1);
}

const target = join(dist, pkg.name + '-' + version + '.tgz');
writeFileSync(target, gzipSync(readFileSync(tarPath)));
rmSync(tarPath, { force: true });
rmSync(stageDir, { recursive: true, force: true });
console.log('pack: ' + target + '（' + entries.join(', ') + '）');
