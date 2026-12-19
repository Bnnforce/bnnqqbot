#!/usr/bin/env node
/**
 * deadcode-audit — 静态残留扫描（可复跑）
 *
 * 查三类：
 *   ① 未使用的具名 import
 *   ② TODO/FIXME/未实现 标记（必须只剩注释里的历史说明）
 *   ③ 未被任何其它文件引用的 export（仅报告，公共 API 可能由模块/测试动态使用）
 *
 *   node scripts/deadcode-audit.mjs
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const R = new URL('..', import.meta.url).pathname;
const files = [];
const walk = (dir) => {
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist' || n === '.git' || n === 'archive' || n === '.github') continue;
    const p = join(dir, n);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) walk(p);
    else if (/\.(js|mjs)$/.test(p) && !p.endsWith('.map')) files.push(p);
  }
};
walk(join(R, 'lib'));
walk(join(R, 'modules'));
walk(join(R, 'scripts'));

const rel = (p) => relative(R, p);
const texts = new Map(files.map((f) => [f, readFileSync(f, 'utf8')]));

// ① 未使用具名 import
const unusedImports = [];
for (const [file, text] of texts) {
  const importRe = /import\s+(?:[\w$]+\s*,\s*)?\{([^}]+)\}\s+from\s+['"][^'"]+['"]/g;
  let m;
  while ((m = importRe.exec(text))) {
    const names = m[1].split(',').map((s) => s.trim()).filter(Boolean)
      .map((s) => s.split(/\s+as\s+/).pop().trim())
      .filter((s) => /^[\w$]+$/.test(s) && s !== 'default');
    const rest = text.slice(0, m.index) + text.slice(m.index + m[0].length);
    for (const name of names) {
      const re = new RegExp('\\b' + name.replace(/[$]/g, '\\$') + '\\b');
      if (!re.test(rest)) unusedImports.push(rel(file) + ' → ' + name);
    }
  }
}

// ② TODO / 未实现
const todoHits = [];
for (const [file, text] of texts) {
  if (file.endsWith('scripts/deadcode-audit.mjs')) continue; // 扫描脚本自己的规则文本不算
  text.split('\n').forEach((line, i) => {
    if (/TODO|FIXME|未实现|占位函数/.test(line)) todoHits.push(rel(file) + ':' + (i + 1) + ' ' + line.trim().slice(0, 80));
  });
}

// ③ 未被引用的 export
const exportRe = /export\s+(?:async\s+)?function\s+([\w$]+)|export\s+const\s+([\w$]+)\s*=|export\s+class\s+([\w$]+)/g;
const exportsList = [];
for (const [file, text] of texts) {
  let m;
  while ((m = exportRe.exec(text))) {
    const name = m[1] || m[2] || m[3];
    if (!name) continue;
    let refs = 0;
    for (const [other, otherText] of texts) {
      if (other === file) continue;
      if (new RegExp('\\b' + name + '\\b').test(otherText)) refs += 1;
    }
    if (refs === 0) exportsList.push(rel(file) + ' → ' + name);
  }
}

const report = [];
report.push('# 静态残留扫描（自动生成）');
report.push('');
report.push('> 由 scripts/deadcode-audit.mjs 生成；未使用 import 必须为 0，TODO 只允许注释里的历史说明。');
report.push('');
report.push('## 未使用的具名 import（' + unusedImports.length + '）');
report.push('');
report.push(unusedImports.length ? unusedImports.slice(0, 80).map((x) => '- ' + x).join('\n') : '- 无');
report.push('');
report.push('## TODO / 未实现标记（' + todoHits.length + '）');
report.push('');
report.push(todoHits.length ? todoHits.slice(0, 60).map((x) => '- ' + x).join('\n') : '- 无');
report.push('');
report.push('## 仅在本文件出现的 export（' + exportsList.length + '，供评审，不阻断）');
report.push('');
report.push(exportsList.length ? exportsList.slice(0, 100).map((x) => '- ' + x).join('\n') : '- 无');
report.push('');
writeFileSync(join(R, 'docs/静态扫描.md'), report.join('\n'));
console.log('未使用 import:', unusedImports.length);
console.log('TODO/未实现 行:', todoHits.length);
console.log('仅本文件引用的 export:', exportsList.length);
if (unusedImports.length) console.log(unusedImports.slice(0, 15).join('\n'));
process.exit(unusedImports.length === 0 ? 0 : 1);
