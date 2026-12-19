#!/usr/bin/env node
/**
 * package-audit — 发布物干净度终检（可复跑）
 *
 * 用 npm 自己的 files 逻辑 dry-run 出将要发布的文件清单，然后检查：
 *   ① 不包含 scripts/docs/tests/dist/archive/.tmp 等开发资产；
 *   ② 不包含 sourcemap / .bak / 测试夹具；
 *   ③ 不包含真实 AppID/openid/密钥（仓库卫生的最后一道闸，防止测试数据进包）；
 *   ④ 体积与文件数在合理范围。
 *
 *   node scripts/package-audit.mjs
 */
const R = new URL('..', import.meta.url).pathname;
const { spawnSync } = await import('node:child_process');
const { readFileSync } = await import('node:fs');
const { join } = await import('node:path');
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(32) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(32) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };

console.log('== 发布物干净度检查（' + new Date().toISOString() + '）==');
const npmBin = process.platform === 'android' ? 'npm' : 'npm';
const run = spawnSync(npmBin, ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: R, encoding: 'utf8', timeout: 120000 });
const out = String(run.stdout || '');
if (run.status !== 0) { bad('npm pack dry-run', String(run.stderr || out).slice(0, 200)); process.exit(1); }
let payload;
try {
  const start = out.indexOf('[{');
  payload = JSON.parse(out.slice(start === -1 ? 0 : start));
} catch (e) { bad('解析 pack 结果', String(e && e.message).slice(0, 120)); process.exit(1); }
const info = payload[0];
const files = (info.files || []).map((f) => f.path);
check('文件清单可读', files.length > 100, files.length + ' 个文件 / ' + Math.round(info.size / 1024) + 'KB');

const forbiddenPrefixes = ['scripts/', 'docs/', 'tests/', 'dist/', 'archive/', '.tmp/', 'src/'];
const badPrefix = files.filter((f) => forbiddenPrefixes.some((p) => f.startsWith(p)));
check('不含开发资产', badPrefix.length === 0, badPrefix.length ? badPrefix.slice(0, 3).join(',') : '无 scripts/docs/tests/dist/archive');
const badSuffix = files.filter((f) => /\.(map|bak|log|tgz|zip)$/.test(f) || /\.bak-/.test(f));
check('不含构建/备份残留', badSuffix.length === 0, badSuffix.length ? badSuffix.slice(0, 3).join(',') : '无 map/bak/log/tgz/zip');
check('关键文件齐全', ['package.json', 'lib/index.js', 'cordis.patch.yml', 'README.md', 'LICENSE'].every((f) => files.includes(f)), 'package/lib/配置/README/LICENSE');
check('模块齐全', files.some((f) => f.startsWith('modules/mem-pack/')) && files.some((f) => f.startsWith('modules/play-pack/')), '含整合包');
check('体积合理', info.size < 2 * 1024 * 1024 && info.size > 300 * 1024, Math.round(info.size / 1024) + 'KB');

// 内容级扫描：真实标识/密钥绝对不许进包
const FORBIDDEN = ['1905' + '796406', '8648A8EF' + '4FEDE474' + '70A8C3B3' + 'F4F812D1', '688E3805' + '510AD91D' + '9276932A' + '301A9747', 'D227D378' + '030BB321' + '215B8526' + 'BE90F513'];
const hits = [];
const secretRe = /appSecret\s*[:=]\s*['"][A-Za-z0-9+/]{16,}['"]/;
for (const f of files) {
  if (!/\.(js|mjs|cjs|json|yml|yaml|md|prop)$/.test(f)) continue;
  let text = '';
  try { text = readFileSync(join(R, f), 'utf8'); } catch { continue; }
  for (const id of FORBIDDEN) if (text.includes(id)) hits.push(f + ' 含真实标识');
  if (secretRe.test(text)) hits.push(f + ' 含疑似密钥字面量');
}
check('无真实标识/密钥', hits.length === 0, hits.length ? hits.slice(0, 3).join(' | ') : '扫描 ' + files.length + ' 个文件');

console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 发布物干净：只含运行所需文件，无开发资产/真实标识/密钥');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
