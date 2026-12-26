#!/usr/bin/env node
/**
 * arch-stats — 从源码统计架构数字并生成 docs/架构数据.md。
 *
 * 目的：引擎/模块/工具/配置/RPC/客户端源码等数字不再手写，避免文档漂移。
 *   node scripts/arch-stats.mjs           # 生成/更新 docs/架构数据.md
 *   node scripts/arch-stats.mjs --check   # 只校验文档是否与源码一致
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOC = join(ROOT, 'docs/架构数据.md');
const checkOnly = process.argv.includes('--check');

function walk(dir, ext) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist' || name === '.tmp') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}
function lineCount(text) {
  if (!text) return 0;
  const n = text.split('\n').length;
  return text.endsWith('\n') ? n - 1 : n;
}
function countLines(files) {
  let n = 0;
  for (const f of files) n += lineCount(readFileSync(f, 'utf8'));
  return n;
}
function dirsOf(parent) {
  return readdirSync(parent).filter((n) => {
    try { return statSync(join(parent, n)).isDirectory(); } catch { return false; }
  });
}

const libJs = walk(join(ROOT, 'lib'), '.js');
const modules = dirsOf(join(ROOT, 'modules')).filter((d) => existsSync(join(ROOT, 'modules', d, 'module.prop')));
const engineDirs = [];
for (const m of modules) {
  const engRoot = join(ROOT, 'modules', m, 'engines');
  if (!existsSync(engRoot)) continue;
  for (const e of dirsOf(engRoot)) if (existsSync(join(engRoot, e, 'index.mjs'))) engineDirs.push(m + '/' + e);
}
const toolsDoc = readFileSync(join(ROOT, 'docs/工具清单.md'), 'utf8');
const toolSummary = /共 (\d+) 个工具（基础层 (\d+) 个 \+ 模块 (\d+) 个）/.exec(toolsDoc);
const tools = toolSummary ? Number(toolSummary[1]) : 0;
const baseTools = toolSummary ? Number(toolSummary[2]) : 0;
const moduleTools = toolSummary ? Number(toolSummary[3]) : 0;
const kinds = readdirSync(join(ROOT, 'lib/base/kinds')).filter((f) => f.endsWith('.js')).length;
const configSrc = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
const configKeys = [...configSrc.matchAll(/^    ([A-Za-z][A-Za-z0-9]*): Schema/gm)].length;
const metaSrc = readFileSync(join(ROOT, 'lib/config-meta.js'), 'utf8');
const configGroups = [...metaSrc.matchAll(/\{ id: "[a-z]+", label:/g)].length;
const rpcSrc = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
const rpcMethods = [...rpcSrc.matchAll(/^  [A-Za-z0-9_]+: '[a-z.]+',$/gm)].length;
const clientSrcFiles = walk(join(ROOT, 'src/client'), '.js').filter((f) => !f.endsWith('loader.template.js'));
const sharedSrcFiles = walk(join(ROOT, 'src/shared'), '.js');
const cssFiles = walk(join(ROOT, 'src/client/styles'), '.css');
const clientFile = join(ROOT, 'lib/client.js');
const clientText = readFileSync(clientFile, 'utf8');
const stats = {
  modules: modules.length,
  engines: engineDirs.length,
  tools,
  baseTools,
  moduleTools,
  kinds,
  configKeys,
  configGroups,
  rpcMethods,
  libFiles: libJs.length,
  libLines: countLines(libJs),
  clientSourceFiles: clientSrcFiles.length + sharedSrcFiles.length,
  clientSourceLines: countLines([...clientSrcFiles, ...sharedSrcFiles]),
  cssFiles: cssFiles.length,
  cssLines: countLines(cssFiles),
  clientLines: lineCount(clientText),
  clientBytes: Buffer.byteLength(clientText, 'utf8')
};

const md = [
  '# 架构数据（自动生成）',
  '',
  '> 由 `node scripts/arch-stats.mjs` 生成；check 校验本文件与源码一致。不要手改。',
  '',
  '| 指标 | 数值 | 来源 |',
  '|---|---:|---|',
  '| 内置模块 | ' + stats.modules + ' | `modules/*/module.prop` |',
  '| 引擎 | ' + stats.engines + ' | `modules/*/engines/*/index.mjs` |',
  '| 工具（基础 + 模块） | ' + stats.tools + '（' + stats.baseTools + ' + ' + stats.moduleTools + '） | `docs/工具清单.md`（由 tools-catalog 生成，check 校验） |',
  '| 数据 kind | ' + stats.kinds + ' | `lib/base/kinds/*.js` |',
  '| 配置键 | ' + stats.configKeys + ' | `lib/config.js` Schema |',
  '| 配置分组 | ' + stats.configGroups + ' | `lib/config-meta.js` CONFIG_GROUPS |',
  '| Admin RPC 方法 | ' + stats.rpcMethods + ' | `lib/ui/rpc.js` BNN_METHODS |',
  '| lib JS 文件 / 行数 | ' + stats.libFiles + ' / ' + stats.libLines + ' | `lib/**/*.js`（含 client.js） |',
  '| 客户端源码文件 / 行数 | ' + stats.clientSourceFiles + ' / ' + stats.clientSourceLines + ' | `src/client/*.js` + `src/shared/*.js`（不含 loader 模板） |',
  '| 客户端 CSS 文件 / 行数 | ' + stats.cssFiles + ' / ' + stats.cssLines + ' | `src/client/styles/*.css` |',
  '| 构建产物 lib/client.js | ' + stats.clientLines + ' 行 / ' + stats.clientBytes + ' 字节 | `npm run build` |',
  '',
  '## 说明',
  '',
  '- 客户端由 `src/client/manifest.json` 顺序拼接分片并注入 CSS；`npm run build` 生成 `lib/client.js`，`npm run build:check` 校验一致。',
  '- 工具数来自 `docs/工具清单.md`（由 `scripts/tools-catalog.mjs` 生成，check 的 tools-catalog 断言与运行结果一致）。',
  '- 本文件只列可自动统计的指标；自检项数量以 `npm run check` 输出为准。',
  ''
].join('\n');

if (checkOnly) {
  const current = existsSync(DOC) ? readFileSync(DOC, 'utf8') : '';
  if (current !== md) {
    console.error('✗ docs/架构数据.md 与源码统计不一致；运行 node scripts/arch-stats.mjs');
    process.exit(1);
  }
  const docRules = [
    ['docs/ARCHITECTURE.md', [stats.modules + ' 个内置模块', stats.engines + ' 个引擎', stats.tools + ' 个工具']],
    ['docs/项目状态.md', [stats.engines + ' 个引擎', stats.tools + ' 个工具', stats.modules + ' 个内置模块']],
    ['README.md', [stats.engines + ' 个引擎']]
  ];
  for (const [rel, needles] of docRules) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    for (const needle of needles) {
      if (!text.includes(needle)) {
        console.error('✗ ' + rel + ' 缺少当前统计「' + needle + '」（运行 node scripts/arch-stats.mjs 查看最新数字）');
        process.exit(1);
      }
    }
  }
  console.log('✓ docs/架构数据.md 与源码一致（' + stats.modules + ' 模块 / ' + stats.engines + ' 引擎 / ' + stats.tools + ' 工具 / ' + stats.kinds + ' kind / ' + stats.configKeys + ' 配置键）');
  process.exit(0);
}
writeFileSync(DOC, md);
console.log('✓ 已生成 docs/架构数据.md：' + stats.modules + ' 模块 / ' + stats.engines + ' 引擎 / ' + stats.tools + ' 工具 / ' + stats.kinds + ' kind / ' + stats.configKeys + ' 配置键 / ' + stats.configGroups + ' 组 / ' + stats.rpcMethods + ' RPC');
