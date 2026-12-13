#!/usr/bin/env node
/**
 * 版本号单一来源同步
 *
 * 唯一的版本来源是 package.json 的 version。客户端 bundle 里的
 * PLUGIN_VERSION 是构建期常量（官方同样做法：src/client/plugin-version.ts
 * 由构建器从 package.json 内联），此处用脚本代替构建器，保证两边不会漂移。
 *
 *   node scripts/version.mjs          写入（prepack 自动跑）
 *   node scripts/version.mjs --check  只校验，不一致时退出码 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT = resolve(ROOT, 'lib/client.js');
const INDEX = resolve(ROOT, 'lib/index.js');
const PACKAGE = resolve(ROOT, 'package.json');
const PATTERN = /(const PLUGIN_VERSION = ")([^"]*)(";)/;
const INDEX_PATTERN = /(export const version = ')([^']*)(';)/;

const check = process.argv.includes('--check');
const version = JSON.parse(readFileSync(PACKAGE, 'utf8')).version;

if (typeof version !== 'string' || version.length === 0) {
  console.error('version: package.json 缺少 version');
  process.exit(1);
}

const source = readFileSync(CLIENT, 'utf8');
const match = PATTERN.exec(source);
if (match === null) {
  console.error('version: lib/client.js 未找到 PLUGIN_VERSION 常量');
  process.exit(1);
}

const current = match[2];
if (current === version) {
  console.log(`version: 一致（${version}）`);
  process.exit(0);
}

if (check) {
  console.error(`version: 不一致 —— package.json=${version}, lib/client.js=${current}`);
  console.error('       运行 node scripts/version.mjs 同步');
  process.exit(1);
}

writeFileSync(CLIENT, source.replace(PATTERN, `$1${version}$3`), 'utf8');
console.log(`version: 已同步 lib/client.js → ${version}`);
