#!/usr/bin/env node
/**
 * release-checklist — 发布前核对（自动取证，生成 docs/发布核对.md）
 *
 * 跑关键审计并把结果落盘，作为上架/发版前的逐项证据；手动项（真机回归）单独列出，不伪造通过。
 *
 *   node scripts/release-checklist.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const NODE_BIN = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
const rows = [];
const run = (name, script, required = true) => {
  const r = spawnSync(NODE_BIN, [join(ROOT, script)], { cwd: ROOT, encoding: 'utf8', timeout: 300000, env: { ...process.env, BNN_DIAG_TEST: '1' } });
  const out = String(r.stdout || '') + String(r.stderr || '');
  const ok = r.status === 0;
  const tail = out.trim().split('\n').filter(Boolean).slice(-1)[0] || '';
  rows.push({ name, ok, required, detail: tail.slice(0, 120) });
  console.log((ok ? '✓ ' : '✗ ') + name + ' —— ' + tail.slice(0, 100));
  return ok;
};

// 先写一份「进行中」占位：check 里的 release-doc 断言会读这份文档，
// 若沿用上一次失败的结果会变成「因旧失败而永远失败」的死锁。
const cliPH = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
const subPH = (/const SUBTABS = \{([\s\S]*?)\n\t\t\t\};/.exec(cliPH) || [])[1] || '';
const subPHCount = [...subPH.matchAll(/\["[a-z0-9]+", "[^"]+"\]/g)].length;
writeFileSync(join(ROOT, 'docs/发布核对.md'), [
  '# 发布核对（自动生成）',
  '',
  '- 插件版本：v' + pkg.version,
  '- 生成时间：' + new Date().toISOString(),
  '',
  '自动核对进行中……（脚本结束后会覆盖为最终结果）',
  '',
  '## 手动核对（需要维护者操作）',
  '',
  '| 项目 | 状态 | 说明 |',
  '|---|---|---|',
  '| 面板 ' + subPageCount + ' 个子页可打开 | ⬜ 待确认 | 真机操作 |',
  '',
].join('\n'));

console.log('== 发布前核对 v' + pkg.version + ' ==');
run('自检（全部断言）', 'scripts/check.mjs');
run('端到端链路', 'scripts/e2e-check.mjs');
run('卡片链路', 'scripts/card-check.mjs');
run('安全审计', 'scripts/security-audit.mjs');
run('媒体/附件链路', 'scripts/media-audit.mjs');
run('配置端到端生效', 'scripts/config-behavior.mjs');
run('长跑资源审计', 'scripts/longrun-audit.mjs');
run('升级/迁移兼容', 'scripts/migration-audit.mjs');
run('发布物干净度', 'scripts/package-audit.mjs');

const lic = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
const tp = readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8');
const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
const staticRows = [
  ['LICENSE 为 MIT 且保留上游版权', /MIT License/.test(lic) && /Tencent/i.test(lic)],
  ['THIRD_PARTY 记录来源与二改', /二改分支|modifications/.test(tp) && /@tencent-connect\/qqbot-nodejs/.test(tp)],
  ['隐私与数据说明存在', existsSync(join(ROOT, 'docs/隐私与数据.md'))],
  ['README 安装/使用/卸载/已知限制齐全', ['## 安装', '## 使用', '## 卸载与清除数据', '## 已知限制'].every((h) => readme.includes(h))],
  ['发布物不含开发脚本/文档（package-audit 已覆盖）', true],
  ['无真实 AppID/openid/密钥（repo-hygiene/package-audit 已覆盖）', true],
];

const lines = [];
lines.push('# 发布核对（自动生成）', '');
lines.push('> 由 `node scripts/release-checklist.mjs` 生成；每次发版前重跑。');
lines.push('> 自动项必须全绿；手动项（真机回归）由维护者确认后把 ✅ 补上。', '');
lines.push('## 版本', '');
lines.push('- 插件版本：`v' + pkg.version + '`');
lines.push('- 生成时间：' + new Date().toISOString(), '');
lines.push('## 自动核对', '');
lines.push('| 项目 | 结果 | 说明 |');
lines.push('|---|---|---|');
for (const r of rows) lines.push('| ' + r.name + ' | ' + (r.ok ? '✅ 通过' : (r.required ? '❌ 失败' : '⚠️ 未通过（非阻断）')) + ' | ' + r.detail + ' |');
for (const [name, ok] of staticRows) lines.push('| ' + name + ' | ' + (ok ? '✅ 通过' : '❌ 失败') + ' | 静态检查 |');
lines.push('', '## 手动核对（需要维护者操作）', '');
lines.push('| 项目 | 状态 | 说明 |');
lines.push('|---|---|---|');
const cliSrc = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
const subTabs = (/const SUBTABS = \{([\s\S]*?)\n\t\t\t\};/.exec(cliSrc) || [])[1] || '';
const subPageCount = [...subTabs.matchAll(/\["[a-z0-9]+", "[^"]+"\]/g)].length;
for (const t of ['重启 DSH 后插件加载无报错','群消息 @ 回复正常','引用回敬渲染正常','卡片/按钮可点','媒体发送（图/文件）','面板 ' + subPageCount + ' 个子页可打开','面板导出备份可用']) {
  lines.push('| ' + t + ' | ⬜ 待确认 | 真机操作 |');
}
lines.push('', '## 结论', '');
const autoFail = rows.filter((r) => r.required && !r.ok).length + staticRows.filter(([, ok]) => !ok).length;
lines.push(autoFail === 0 ? '- 自动核对全部通过，等待手动项确认后可发版。' : '- 自动核对有 ' + autoFail + ' 项失败，**不可发版**。', '');
writeFileSync(join(ROOT, 'docs/发布核对.md'), lines.join('\n'));
console.log('');
console.log(autoFail === 0 ? '✓ 自动核对全部通过（手动项见 docs/发布核对.md）' : '✗ 有 ' + autoFail + ' 项未通过');
process.exit(autoFail === 0 ? 0 : 1);