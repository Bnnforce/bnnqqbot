#!/usr/bin/env node
/**
 * tmp-clean — 清理测试/运行时临时垃圾（当前会话的测试残留 + 历史泄漏）
 *
 * 为什么需要：
 *   · 2026-12-21 之前，scripts/check.mjs 的 65 处 mkdtemp 中有 44 处没清理、diag 测试日志
 *     每进程一个且永不删除 → 应用私有 tmpdir 累积 2.5 万个条目 / 2.8GB。
 *   · 现在所有测试脚本都走 scripts/lib/tmp-lifecycle.mjs（隔离根 + 退出清理），新泄漏为 0；
 *     这个脚本负责：① 清理历史遗留（升级前留下的 bnn-* 等）；② 证实新机制没留残留。
 *
 * 清什么（只动 tmpdir 顶层条目，且默认只删「超龄」的，正在跑的测试不动）：
 *   1. bnn-*                自检/基准/审计脚本的临时目录（bnn-testproc- / bnn-diag-test- / bnn-mod- …）
 *   2. bnn-testproc-*       隔离根（正常退出后本不该存在；残留说明进程被硬杀）
 *   3. dsh-spill-* / dsh-subprocess-* / dsh-workspace-changes-*   DSH harness 临时目录（超龄才删）
 *   4. r9-* / evo-auto* / trigger-* / budget-test*   历史脚本残留（>24h）
 *   5. 通配 *.log 的 bnn-diag-test-* 文件
 *
 * 默认只报告（dry-run）；--apply 才删；--age <hours> 覆盖超龄阈值（默认 24；bnn-* 默认 1）。
 *
 *   node scripts/tmp-clean.mjs            # 只报告
 *   node scripts/tmp-clean.mjs --apply    # 单个删除
 *   node scripts/tmp-clean.mjs --apply --age 0   # 全删（连正在跑的也删 —— 不建议）
 *
 * 不碰：工作区 Bot/ 数据、~/.dsh 的会话与配置、正在运行进程的隔离根（<1h 的 bnn-testproc-*）。
 */
import { readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APPLY = process.argv.includes('--apply');
const AGE_ARG = process.argv.indexOf('--age');
const AGE_HOURS = AGE_ARG >= 0 ? Number(process.argv[AGE_ARG + 1]) : NaN;
const HOUR = 3600_000;

const TMP = tmpdir();

/** 前缀 → 默认超龄阈值（小时）。0 表示无论新旧都算残留。 */
const RULES = [
  { prefix: 'bnn-testproc-', age: 1, kind: '隔离根残留' },
  { prefix: 'bnn-diag-test-', age: 0, kind: 'diag 测试日志' },
  { prefix: 'bnn-', age: 1, kind: 'bnn 测试临时目录' },
  { prefix: 'dsh-spill-', age: 24, kind: 'harness 临时（spill）' },
  { prefix: 'dsh-subprocess-', age: 24, kind: 'harness 临时（subprocess）' },
  { prefix: 'dsh-workspace-changes-', age: 24, kind: 'harness 临时（workspace-changes）' },
  { prefix: 'dsh-shell-', age: 24, kind: 'harness 临时（shell）' },
  // 2026-12-22 清理：没有前缀的散落项（一次性脚本 *.mjs/*.sh/*.cjs、mkdtemp 目录、压缩包）
  // 统一按「超龄 + 非 dsh- 运行时前缀」判定，否则它们永远残留。
  { prefix: '', age: 24, kind: '散落临时项（超龄）', match: (name) => !name.startsWith('dsh-') && !/^(?:bnn-)/.test(name) },
  { prefix: 'r9-', age: 24, kind: '历史脚本残留' },
  { prefix: 'evo-auto', age: 24, kind: '历史脚本残留' },
  { prefix: 'trigger-', age: 24, kind: '历史脚本残留' },
  { prefix: 'budget-test', age: 24, kind: '历史脚本残留' },
];

function ruleFor(name) {
  // 最长前缀优先（bnn-testproc- 先于 bnn-）；带 match 的兜底规则最后匹配。
  let best = null;
  for (const r of RULES) {
    const hit = r.match ? r.match(name) : name.startsWith(r.prefix);
    if (!hit) continue;
    if (!best || (r.prefix || '').length > (best.prefix || '').length) best = r;
  }
  return best;
}

function sizeOf(p) {
  let st;
  try { st = statSync(p); } catch { return 0; }
  if (!st.isFile()) {
    let n = 0;
    try { for (const e of readdirSync(p, { withFileTypes: true })) n += sizeOf(join(p, e.name)); } catch { /* ignore */ }
    return n;
  }
  return st.size;
}

const human = (n) => (n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + 'M' : n > 1024 ? (n / 1024).toFixed(0) + 'K' : n + 'B');

const now = Date.now();
const hits = [];
let entries = [];
try { entries = readdirSync(TMP, { withFileTypes: true }); } catch (e) {
  console.log('✗ 读不了 tmpdir：' + TMP + '（' + (e && e.message ? e.message : e) + '）');
  process.exit(1);
}

for (const e of entries) {
  const rule = ruleFor(e.name);
  if (!rule) continue;
  const p = join(TMP, e.name);
  let st;
  try { st = statSync(p); } catch { continue; }
  const ageH = (now - st.mtimeMs) / HOUR;
  const threshold = Number.isFinite(AGE_HOURS) ? AGE_HOURS : rule.age;
  if (ageH < threshold) continue;
  hits.push({ name: e.name, path: p, kind: rule.kind, size: sizeOf(p), ageH, dir: e.isDirectory() });
}

console.log('════ 临时垃圾扫描 ════');
console.log('tmpdir: ' + TMP);
if (hits.length === 0) {
  console.log('✓ 没有需要清理的临时残留（测试生命周期机制工作正常）。');
  process.exit(0);
}

const byKind = new Map();
for (const h of hits) {
  if (!byKind.has(h.kind)) byKind.set(h.kind, { n: 0, size: 0 });
  const v = byKind.get(h.kind);
  v.n += 1; v.size += h.size;
}
const total = hits.reduce((a, h) => a + h.size, 0);
for (const [kind, v] of [...byKind.entries()].sort((a, b) => b[1].size - a[1].size)) {
  console.log('  ' + kind.padEnd(24) + String(v.n).padStart(5) + ' 个  ' + human(v.size));
}
console.log('  ' + '合计'.padEnd(24) + String(hits.length).padStart(5) + ' 个  ' + human(total));

const oldest = [...hits].sort((a, b) => b.ageH - a.ageH)[0];
if (oldest) console.log('最老: ' + oldest.name.slice(0, 40) + '  (' + Math.round(oldest.ageH) + 'h 前)');

if (!APPLY) {
  console.log('');
  console.log('（只读报告。要删除请加 --apply）');
  process.exit(0);
}

let removed = 0;
let freed = 0;
let failed = 0;
for (const h of hits) {
  try { rmSync(h.path, { recursive: true, force: true }); removed += 1; freed += h.size; } catch { failed += 1; }
}
console.log('');
console.log((failed === 0 ? '✓ ' : '✗ ') + '删除 ' + removed + ' 项，释放 ' + human(freed) + (failed ? '，失败 ' + failed + ' 项' : ''));
process.exit(failed === 0 ? 0 : 1);
