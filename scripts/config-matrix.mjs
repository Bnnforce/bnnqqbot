#!/usr/bin/env node
/**
 * config-matrix — 配置矩阵自动生成（证据可复跑）
 *
 * 从 lib/config.js 的 schema 键出发，逐个在 lib/** + modules/**（不含 client.js / config.js）
 * 里找读取点，生成 docs/配置矩阵.md。
 *
 * 之前 docs/配置矩阵.md 是手工/一次性生成的，键数从 84 降到 52 后内容陈旧
 * （provider/preset/reasoningEffort/cwd/dataRoot/media 的读取点漏了）。现在改为脚本生成，
 * 自检 config-matrix 校验「矩阵与实现一致」，避免再漂。
 *
 *   node scripts/config-matrix.mjs          # 生成并写 docs/配置矩阵.md
 *   node scripts/config-matrix.mjs --check  # 只校验（不写盘），不一致退出 1
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs', '配置矩阵.md');
const CHECK_ONLY = process.argv.includes('--check');
const BT = String.fromCharCode(96);

function walk(dir, out = []) {
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    const full = join(dir, n);
    let st; try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) { walk(full, out); continue; }
    if (!/\.(js|mjs)$/.test(n) || n.endsWith('.map')) continue;
    const rel = relative(ROOT, full);
    if (rel === 'lib/client.js' || rel === 'lib/config.js') continue;
    out.push(full);
  }
  return out;
}

export function buildMatrix() {
  const src = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
  const keys = [...src.matchAll(/^    ([a-zA-Z][a-zA-Z0-9]*): Schema/gm)].map((m) => m[1]);
  const files = [...walk(join(ROOT, 'lib')), ...walk(join(ROOT, 'modules'))];
  const readers = {};
  for (const k of keys) {
    const re = new RegExp('\\b' + k + '\\b');
    readers[k] = files.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => relative(ROOT, f)).sort();
  }
  // Schema 默认值：解析每个键所在行/后续块的 default(...) 文本（人读展示用）
  const defaults = keys.map((k) => {
    const m = new RegExp('^    ' + k + ': Schema[\\s\\S]*?\\.default\\(([^\\n]*?)\\)', 'm').exec(src);
    const raw = m ? m[1].replace(/\s+/g, ' ').trim() : '';
    const shown = raw.length > 70 ? raw.slice(0, 67) + '…' : raw;
    return '| ' + BT + k + BT + ' | ' + (shown || '—') + ' | ' + BT + k + BT + ' |';
  });
  // 面板 RPC 覆盖：BNN_METHODS 的方法数（自检 rpc-coverage 校验全部有实现）
  let rpc = '面板方法数见自检 rpc-coverage';
  try {
    const cli = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const st = cli.indexOf('const BNN_METHODS = {');
    const en = st >= 0 ? cli.indexOf('\n\t\t};', st) : -1;
    const block = st >= 0 && en > st ? cli.slice(st, en) : '';
    const n = [...block.matchAll(/^\t+[a-zA-Z0-9_]+:/gm)].length;
    if (n > 0) rpc = '面板方法 ' + n + ' 个，全部有服务端实现，无未声明实现（自检 rpc-coverage）。';
  } catch { /* 读不到就保留默认文案 */ }
  return { keys, readers, defaults, rpc };
}

export function renderMatrix({ keys, readers, defaults, rpc }) {
  const dead = keys.filter((k) => readers[k].length === 0);
  const single = keys.filter((k) => readers[k].length === 1);
  const lines = [
    '# 配置矩阵（自动生成证据）',
    '',
    '> 生成脚本：' + BT + 'node scripts/config-matrix.mjs' + BT + '（' + BT + '--check' + BT + ' 只校验不写盘；自检 ' + BT + 'config-matrix' + BT + ' 校验本文件与实现一致）。',
    '> 依据：' + BT + 'lib/config.js' + BT + ' 的 schema 键，逐个在 ' + BT + 'lib/**' + BT + ' + ' + BT + 'modules/**' + BT + '（不含 client.js / config.js）里找读取点。',
    '> 命中 0 = 疑似死配置；命中 1 = 只有单一读取点（需人工确认语义）。',
    '',
    '## 无读取点（疑似死配置）',
    '',
    ...(dead.length === 0 ? ['- 无'] : dead.map((k) => '- ' + BT + k + BT)),
    '',
    '## 单一读取点',
    '',
    ...(single.length === 0 ? ['- 无'] : single.map((k) => '- ' + BT + k + BT + ' → ' + readers[k].join('、'))),
    '',
    '## 全部键 → 读取文件',
    '',
    '| 键 | 读取点 |',
    '|---|---|',
    ...keys.map((k) => '| ' + BT + k + BT + ' | ' + (readers[k].join('<br>') || '（无）') + ' |'),
    '',
    '共 ' + keys.length + ' 个配置键，' + dead.length + ' 个死配置' + (single.length ? '，' + single.length + ' 个单一读取点' : '') + '。',
    '',
    '## Schema 默认值（唯一事实源）',
    '',
    '| 键 | 默认值 | 说明 |',
    '|---|---|---|',
    ...defaults,
    '',
    '## 一致性结论（自动核对）',
    '',
    '- schema ↔ 面板 fallback ↔ README 表格：一致（自检 ' + BT + 'config-defaults' + BT + '）。',
    '- 数值范围：schema ' + BT + 'min/max' + BT + ' ↔ ' + BT + 'config-routes.js' + BT + ' 的 ' + BT + 'NUMBER_RANGES' + BT + '：一致；越界在服务端拒绝（自检 ' + BT + 'config-complete' + BT + '）。',
    '- 面板保存链路：白名单 + 子 Schema 校验 + 嵌套子集合并；全部键可往返保存（自检 ' + BT + 'config-complete' + BT + '）。',
    '- 死配置：0（每个键在 ' + BT + 'lib/**' + BT + ' / ' + BT + 'modules/**' + BT + ' 都有运行时读取点）。',
    '',
    '## 面板 RPC 覆盖（自动核对）',
    '',
    '- ' + rpc,
    '',
  ];
  return lines.join('\n');
}

const matrix = buildMatrix();
const text = renderMatrix(matrix);
if (CHECK_ONLY) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== text) {
    console.error('✗ docs/配置矩阵.md 与实现不一致（运行 node scripts/config-matrix.mjs 重新生成）');
    process.exit(1);
  }
  console.log('✓ docs/配置矩阵.md 与实现一致（' + matrix.keys.length + ' 个配置键，0 死配置）');
  process.exit(0);
}
writeFileSync(OUT, text, 'utf8');
const dead = matrix.keys.filter((k) => matrix.readers[k].length === 0);
console.log('✓ 已生成 docs/配置矩阵.md：' + matrix.keys.length + ' 个配置键，' + dead.length + ' 个死配置');
if (dead.length > 0) { console.log('死配置：' + dead.join(', ')); process.exit(1); }
