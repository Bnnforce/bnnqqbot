#!/usr/bin/env node
/** 生成 docs/面板错误码.md：面板 RPC 返回的所有错误码（从源码扫，避免文档漏码）。 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const st = statSync(p); if (st.isDirectory()) walk(p); else if (p.endsWith('.js')) files.push(p); } };
walk(join(ROOT, 'lib')); walk(join(ROOT, 'modules'));
const codes = new Map();
const add = (code, file) => { if (!code) return; const item = codes.get(code) ?? { count: 0, files: new Set() }; item.count += 1; item.files.add(relative(ROOT, file)); codes.set(code, item); };
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/rpcFailure\('([^']+)'/g)) add(m[1], f);
}
// QQ 侧业务码（base/qq-api ERROR_HINTS）单独一节
const qqSrc = readFileSync(join(ROOT, 'lib/base/qq-api.js'), 'utf8');
const qqCodes = [];
for (const m of qqSrc.matchAll(/^\s{2}(\d+):/gm)) qqCodes.push(m[1]);
const sorted = [...codes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
const lines = [];
lines.push('# 面板错误码（自动生成）', '');
lines.push('> 由 `node scripts/error-docs.mjs` 生成；每个错误码都来自源码里的 `rpcFailure(...)`，漏码会被 `error-docs` 自检拦下。', '');
lines.push('## 面板 RPC 错误码（' + sorted.length + ' 个）', '');
lines.push('| 错误码 | 次数 | 来源 |');
lines.push('|---|---|---|');
for (const [code, item] of sorted) lines.push('| `' + code + '` | ' + item.count + ' | ' + [...item.files].slice(0, 3).join('<br>') + ' |');
lines.push('');
lines.push('## QQ 官方业务码提示（' + qqCodes.length + ' 个）', '');
lines.push('见 `lib/base/qq-api.js` 的 ERROR_HINTS 表（错误码 → 用户可读提示 + 建议动作）；官方限频/白名单码在这里统一翻译。', '');
lines.push('## 约定', '');
lines.push('- `bnn/*`：本插件面板错误；`bind/*`：绑定流程错误；`pair/*`：配对错误；');
lines.push('- 返回信封固定为 `{ ok:false, error:{ code, message } }`；面板按 code 决定提示与是否可重试。');
writeFileSync(join(ROOT, 'docs/面板错误码.md'), lines.join('\n'));
console.log('已生成 docs/面板错误码.md（' + sorted.length + ' 个面板错误码 / ' + qqCodes.length + ' 个 QQ 业务码）');