#!/usr/bin/env node
/**
 * build-client — 把 src/client 的分片与 CSS 组装成 DSH 浏览器入口 lib/client.js。
 *
 * 源文件按 src/client/manifest.json 的顺序拼接（共享同一 factory 闭包，避免
 * 运行时跨模块解析），CSS 文件通过 __BNN_CSS_<NAME>__ 占位符注入。
 * 同时输出两份产物：
 *   lib/client.js     可读构建（静态检查/调试读它）
 *   lib/client.min.js esbuild-wasm 压缩后的运行时入口（package exports ./client 指向它）
 *
 *   node scripts/build-client.mjs            # 生成两份产物
 *   node scripts/build-client.mjs --check    # 校验产物与源码一致
 *   node scripts/build-client.mjs --bench    # 打印体积对比
 */
import { readFileSync, writeFileSync, existsSync, statSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const MANIFEST = join(ROOT, 'src/client/manifest.json');
const OUT = join(ROOT, 'lib/client.js');
const MAP = join(ROOT, 'lib/client.js.map');
const OUT_MIN = join(ROOT, 'lib/client.min.js');
const BT = String.fromCharCode(96);

function readManifest() {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (!Array.isArray(manifest.fragments) || manifest.fragments.length === 0) throw new Error('manifest 缺少 fragments');
  return manifest;
}

function cssKey(file) {
  return file.replace(/\.css$/, '').replace(/[^A-Za-z0-9]+/g, '_').toUpperCase();
}

function escapeTemplate(css) {
  return css.replace(/\\/g, '\\\\').replace(new RegExp(BT, 'g'), '\\' + BT).replace(/\$\{/g, '\\\${');
}

/** 组装可读产物（与 lib/client.js 的 loader 格式完全一致）。 */
function assemble() {
  const manifest = readManifest();
  const css = new Map();
  for (const file of manifest.styles || []) {
    const rel = 'src/client/styles/' + file;
    const full = join(ROOT, rel);
    if (!existsSync(full)) throw new Error('缺少 CSS：' + rel);
    css.set(cssKey(file), readFileSync(full, 'utf8'));
  }
  let body = manifest.fragments.map((rel) => {
    const full = join(ROOT, rel);
    if (!existsSync(full)) throw new Error('缺少分片：' + rel);
    return readFileSync(full, 'utf8').replace(/\n$/, '');
  }).join('\n');
  const used = new Set();
  body = body.replace(/__BNN_CSS_([A-Z0-9_]+)__/g, (_m, key) => {
    if (!css.has(key)) throw new Error('未找到 CSS 占位符对应文件：' + key);
    used.add(key);
    return BT + escapeTemplate(css.get(key)) + BT;
  });
  for (const key of css.keys()) if (!used.has(key)) throw new Error('CSS 未被引用：' + key);
  const tpl = readFileSync(join(ROOT, 'src/client/loader.template.js'), 'utf8');
  if (!tpl.includes('/*__BNN_FACTORY_BODY__*/')) throw new Error('loader.template.js 缺少 factory 占位符');
  return tpl.replace('/*__BNN_FACTORY_BODY__*/', body);
}

async function loadEsbuildWasm() {
  const candidates = [
    process.env.ESBUILD_WASM,
    join(ROOT, 'node_modules/esbuild-wasm/lib/main.js'),
    join(homedir(), '.dsh/tools/esbuild-wasm/node_modules/esbuild-wasm/lib/main.js')
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('未找到 esbuild-wasm：npm install 后重试，或设置 ESBUILD_WASM=/path/to/esbuild-wasm/lib/main.js');
  const require = createRequire(import.meta.url);
  const esbuild = require(found);
  await esbuild.initialize();
  return esbuild;
}

async function minify(code) {
  const esbuild = await loadEsbuildWasm();
  try {
    const r = await esbuild.transform(code, { minify: true, target: 'es2020', legalComments: 'none' });
    return r.code;
  } finally {
    try { await esbuild.stop(); } catch { /* ignore */ }
  }
}

function statSize(p) {
  try { return statSync(p).size; } catch { return 0; }
}

const readable = assemble();
const wantCheck = args.has('--check');
const wantBench = args.has('--bench');
const minified = await minify(readable);

if (wantCheck) {
  const curReadable = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  const curMin = existsSync(OUT_MIN) ? readFileSync(OUT_MIN, 'utf8') : '';
  if (curReadable !== readable) {
    console.error('✗ lib/client.js 与 src/client 不一致；请运行 node scripts/build-client.mjs');
    process.exit(1);
  }
  if (curMin !== minified) {
    console.error('✗ lib/client.min.js 与 src/client 不一致；请运行 node scripts/build-client.mjs');
    process.exit(1);
  }
  console.log('✓ 构建产物与源码一致（可读 ' + readable.length + ' 字节 / 压缩 ' + minified.length + ' 字节）');
  process.exit(0);
}

if (wantBench) {
  console.log('readable: ' + readable.length + ' bytes / ' + readable.split('\n').length + ' lines');
  console.log('minified: ' + minified.length + ' bytes (' + (minified.length / readable.length * 100).toFixed(1) + '%)');
  console.log('current lib/client.js: ' + statSize(OUT) + ' bytes');
  console.log('current lib/client.min.js: ' + statSize(OUT_MIN) + ' bytes');
  process.exit(0);
}

writeFileSync(OUT, readable);
writeFileSync(OUT_MIN, minified);
if (existsSync(MAP)) rmSync(MAP);
console.log('✓ 已生成 lib/client.js（' + readable.length + ' 字节，可读构建）与 lib/client.min.js（' + minified.length + ' 字节，esbuild-wasm 压缩）');
