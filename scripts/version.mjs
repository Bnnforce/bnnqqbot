#!/usr/bin/env node
/**
 * 版本号单一来源同步
 *
 * 唯一的版本来源是 package.json 的 version。三处需要保持一致：
 *   · src/client/plugin-version.js 的 PLUGIN_VERSION（源码）
 *   · lib/client.js 的 PLUGIN_VERSION（构建产物，由 npm run build 生成）
 *   · lib/index.js   的 export const version（插件元数据）
 *   · package.json   （唯一来源）
 *
 * 客户端从 src/client 分片构建；版本脚本同时更新源码并重建产物。
 *
 *   node scripts/version.mjs          写入
 *   node scripts/version.mjs --check  只校验，不一致时退出码 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = resolve(ROOT, 'package.json');
const CLIENT_SOURCE = resolve(ROOT, 'src/client/plugin-version.js');
const CLIENT = resolve(ROOT, 'lib/client.js');
const INDEX = resolve(ROOT, 'lib/index.js');

const CLIENT_PATTERN = /(const PLUGIN_VERSION = ")([^"]*)(";)/;
const INDEX_PATTERN = /(export const version = ')([^']*)(';)/;

const check = process.argv.includes('--check');
const version = JSON.parse(readFileSync(PACKAGE, 'utf8')).version;

if (typeof version !== 'string' || version.length === 0) {
  console.error('version: package.json 缺少 version');
  process.exit(1);
}

/** 读文件并取出当前版本；找不到常量时报错退出。 */
function readCurrent(file, pattern, label) {
  const src = readFileSync(file, 'utf8');
  const m = pattern.exec(src);
  if (m === null) {
    console.error('version: ' + label + ' 里找不到版本常量');
    process.exit(1);
  }
  return { src, current: m[2] };
}

const client = readCurrent(CLIENT_SOURCE, CLIENT_PATTERN, 'src/client/plugin-version.js');
const index = readCurrent(INDEX, INDEX_PATTERN, 'lib/index.js');

const drift = [];
if (client.current !== version) drift.push('src/client/plugin-version.js=' + client.current);
try {
  const built = readFileSync(CLIENT, 'utf8');
  const bm = CLIENT_PATTERN.exec(built);
  if (bm === null) drift.push('lib/client.js 缺 PLUGIN_VERSION');
  else if (bm[2] !== version) drift.push('lib/client.js=' + bm[2]);
} catch { drift.push('lib/client.js 不存在（先 npm run build）'); }
if (index.current !== version) drift.push('lib/index.js=' + index.current);

if (drift.length === 0) {
  console.log('version: 一致（' + version + '）');
  process.exit(0);
}

if (check) {
  console.error('version: 不一致 —— package.json=' + version + ', ' + drift.join(', '));
  console.error('       运行 node scripts/version.mjs 同步');
  process.exit(1);
}

if (client.current !== version) {
  writeFileSync(CLIENT_SOURCE, client.src.replace(CLIENT_PATTERN, '$1' + version + '$3'), 'utf8');
  console.log('version: 已同步 src/client/plugin-version.js → ' + version);
}
if (client.current !== version || drift.some((d) => d.startsWith('lib/client.js'))) {
  const { spawnSync } = await import('node:child_process');
  const nodeBin = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
  const r = spawnSync(nodeBin, [resolve(ROOT, 'scripts/build-client.mjs')], { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status || 1);
}
if (index.current !== version) {
  writeFileSync(INDEX, index.src.replace(INDEX_PATTERN, '$1' + version + '$3'), 'utf8');
  console.log('version: 已同步 lib/index.js → ' + version);
}
