#!/usr/bin/env node
/**
 * 补齐全版本发行包：从 git tag 检出文件 → 按 package.json 的 files 字段打 tgz。
 *
 * 用 git archive 取 tag 内容到临时目录，避免污染工作区。
 * 输出：dist/dsh-bnnqqbot-<version>.tgz
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, cpSync, statSync, readdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const TMP = join(ROOT, '.tmp-release');
mkdirSync(DIST, { recursive: true });

const VERSIONS = ['2.1.5','2.1.6','2.2.3','2.2.4','2.3.0','2.3.1','2.3.2','2.3.3','2.3.4','2.3.5','2.3.6','2.3.7','2.3.8','2.3.9','2.3.10','2.3.11','2.3.12'];

function sh(cmd) {
  return spawnSync('bash', ['-c', cmd], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
}

let done = 0, failed = 0;
for (const v of VERSIONS) {
  const out = join(DIST, 'dsh-bnnqqbot-' + v + '.tgz');
  if (existsSync(out)) { console.log('skip（已存在）', v); done++; continue; }
  // 1) 检出该 tag 的文件到临时目录
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(TMP, { recursive: true });
  const arch = sh('git archive "v' + v + '" | tar -x -C "' + TMP + '"');
  if (arch.status !== 0) { console.log('✗', v, 'git archive 失败:', arch.stderr.slice(0, 120)); failed++; continue; }
  // 2) 读该版本的 package.json，取 files 列表
  let pkg;
  try { pkg = JSON.parse(readFileSync(join(TMP, 'package.json'), 'utf8')); }
  catch (e) { console.log('✗', v, 'package.json 解析失败'); failed++; continue; }
  const files = pkg.files || [];
  if (files.length === 0) { console.log('✗', v, 'package.json 无 files 字段'); failed++; continue; }
  // 3) 打 tar（Node zlib 压缩，本机无 gzip 命令）
  // ⚠️ npm 标准包必须带 package/ 前缀层 —— 直接打文件会变成平铺路径，
  //    npm install 解析不到 package.json（实测报 ERR）。
  const pkgDir = join(TMP, 'package');
  mkdirSync(pkgDir, { recursive: true });
  // ⚠️ npm 包必须包含 package.json（npm pack 自动带，但我们的 tar 方式要手动拷）
  cpSync(join(TMP, 'package.json'), join(pkgDir, 'package.json'));
  // 排除 .map（与 pack.mjs 一致：sourcemap 是开发资产，不进发布包）
  const copyWithoutMaps = (src, dst) => {
    if (statSync(src).isFile()) { cpSync(src, dst); return; }
    mkdirSync(dst, { recursive: true });
    for (const name of readdirSync(src)) {
      if (name.endsWith('.map')) continue;
      copyWithoutMaps(join(src, name), join(dst, name));
    }
  };
  for (const f of files) {
    const src = join(TMP, f);
    if (!existsSync(src)) continue;
    copyWithoutMaps(src, join(pkgDir, f));
  }
  const tarPath = join(TMP, 'pkg.tar');
  const tar = sh('tar -cf "' + tarPath + '" -C "' + TMP + '" package');
  if (tar.status !== 0 || !existsSync(tarPath)) { console.log('✗', v, 'tar 失败:', tar.stderr.slice(0, 120)); failed++; continue; }
  const buf = readFileSync(tarPath);
  writeFileSync(out, gzipSync(buf, { level: 9 }));
  const size = (statSync(out).size / 1024).toFixed(0);
  console.log('✓', v, size + 'KB', '(' + files.length + ' 项)');
  done++;
}
rmSync(TMP, { recursive: true, force: true });
console.log('\n完成:', done, '个 | 失败:', failed);
