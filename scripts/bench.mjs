#!/usr/bin/env node
/**
 * bench — 热路径微基准（可复跑）
 *
 * 只测「每条消息都会走」的同步路径：这些调用要么在第一个 await 之前跑完，
 * 要么每条消息都会执行一次；它们的总耗时就是事件循环每条消息被钉住的时间。
 *
 *   node scripts/bench.mjs
 *
 * 输出单位：单次调用 ms（越低越好）。绝对值随设备负载波动，看数量级与相互关系。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const t0 = globalThis.performance.now.bind(globalThis.performance);
const R = new URL('..', import.meta.url).pathname;

function bench(label, runs, fn) {
  // 预热，避免 JIT 把首轮算进来
  for (let i = 0; i < Math.min(50, runs); i += 1) fn(i);
  const start = t0();
  for (let i = 0; i < runs; i += 1) fn(i);
  const ms = t0() - start;
  const per = ms / runs;
  console.log(label.padEnd(34) + (ms.toFixed(1) + ' ms total').padEnd(16) + per.toFixed(4) + ' ms/call');
  return per;
}

const { diag } = await import(R + 'lib/transport/diag.js');
const mc = await import(R + 'lib/transport/msgid-cache.js');
const rs = await import(R + 'lib/base/reply-style.js');
const chunker = await import(R + 'lib/transport/chunker.js');
const persona = await import(R + 'lib/persona/source.js');
const kwLib = await import(R + 'modules/misc-pack/engines/misc-keyword/lib/keyword.mjs');

console.log('== 热路径微基准（' + new Date().toISOString() + '）==');
bench('diag() 写一行', 2000, (i) => diag('bench.probe', { i }));

// 引用缓存：按 200 个会话 × 20 条填满，测最坏情况
for (let g = 0; g < 200; g += 1) {
  for (let n = 0; n < 20; n += 1) mc.cacheSentRef('group', 'G' + g, 'REFIDX_' + g + '_' + n, '第' + g + '个群第' + n + '条消息');
}
bench('isBotSentRef 命中（200 会话）', 5000, () => mc.isBotSentRef('group', 'G100', 'REFIDX_100_5'));
bench('isBotSentRef 未命中（200 会话）', 5000, () => mc.isBotSentRef('group', 'G100', 'REFIDX_NONE'));
bench('findSentRefByText 命中（200 会话）', 2000, () => mc.findSentRefByText('group', 'G100', '第100个群第5条消息'));
bench('findSentRefByText 未命中（200 会话）', 2000, () => mc.findSentRefByText('group', 'G100', '完全不相干的内容'));

const msgPlain = { kind: 'group', groupOpenid: 'G1', rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN' };
const msgAt = { ...msgPlain, rawEventType: 'GROUP_AT_MESSAGE_CREATE' };
bench('replyStyleOf 普通消息', 5000, () => rs.replyStyleOf({ message: msgPlain, senderId: 'U1', config: {} }));
bench('replyStyleOf @ + 引用', 5000, () => rs.replyStyleOf({ message: msgAt, senderId: 'U1', config: {}, quoteState: { refKey: 'REFIDX_Q', text: '原话' } }));
bench('chunker 典型回复', 3000, () => chunker.chunkMarkdownText('第一句话。第二句话。第三句话。第四句话。……', 3500, 4));
bench('buildPersonaCached（缓存命中）', 500, () => persona.buildPersonaCached({ workspace: '/storage/emulated/0/DSH' }));
// 关键词自动回复热路径：每群最多 100 个关键词；命中走直接查表，未命中走回退遍历
{
  const kwTable = {};
  for (let i = 0; i < 100; i += 1) kwTable['关键词' + i] = '回复' + i;
  bench('matchKeywordFast 命中（100 关键词）', 5000, () => kwLib.matchKeywordFast(kwTable, '关键词50'));
  bench('matchKeywordFast 未命中（100 关键词）', 5000, () => kwLib.matchKeywordFast(kwTable, '完全不会被命中的消息内容'));
}


// ── 大数据量读取（面板「记忆 / 日志 / 历史」的真实底层开销）──
console.log('');
console.log('== 大数据量读取（合成数据）==');
{
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import('node:fs');
  const os = await import('node:os');
  const { join } = await import('node:path');
  const { readJsonl, readText, listFiles } = await import(R + 'lib/base/io/read.js');
  const { readDiag } = await import(R + 'lib/transport/diag.js');
  const tmp = mkdtempSync(join(os.tmpdir(), 'bnn-bench-'));

  const lines = [];
  for (let i = 0; i < 5000; i += 1) {
    lines.push(JSON.stringify({ id: 'M' + i, s: 'U' + (i % 40), n: '群友' + (i % 40), t: Date.now() - i * 1000, k: i % 7 === 0 ? 'image' : 'text', x: '这是一条用于基准测试的群消息内容，长度大约几十个字符。' }));
  }
  const jsonl = join(tmp, 'day.jsonl');
  writeFileSync(jsonl, lines.join('\n') + '\n');

  const md = join(tmp, 'memory.md');
  const paragraphs = [];
  for (let i = 0; i < 2000; i += 1) paragraphs.push('## 2026-12-' + String((i % 28) + 1).padStart(2, '0') + '\n群友' + (i % 50) + '喜欢在周末打游戏、偶尔分享歌单；最近在准备考试。');
  writeFileSync(md, paragraphs.join('\n'));

  const listDir = join(tmp, 'files');
  mkdirSync(listDir, { recursive: true });
  for (let i = 0; i < 300; i += 1) writeFileSync(join(listDir, 'f' + i + '.md'), 'x');

  const budgets = [];
  const timed = (label, budget, fn) => {
    const start = t0();
    const out = fn();
    const per = t0() - start;
    const hit = per <= budget;
    console.log(label.padEnd(34) + (per.toFixed(1) + ' ms').padEnd(14) + (hit ? '✓ ≤ ' : '✗ > ') + budget + 'ms');
    if (!hit) budgets.push(label + ' ' + per.toFixed(1) + 'ms > ' + budget + 'ms');
    return out;
  };

  const rows = timed('readJsonl 5000 行', 400, () => readJsonl(jsonl).items.length);
  const text = timed('readText 200KB 群记忆', 60, () => readText(md, '').length);
  const listed = timed('listFiles 300 个文件', 40, () => listFiles(listDir).length);
  const logs = timed('readDiag 2000 行', 120, () => readDiag(2000).length);
  if (rows !== 5000) budgets.push('readJsonl 行数不对：' + rows);
  if (text < 80000) budgets.push('readText 读到的内容过少：' + text);
  if (listed !== 300) budgets.push('listFiles 数量不对：' + listed);

  rmSync(tmp, { recursive: true, force: true });
  if (budgets.length > 0) {
    console.log('✗ 大数据量读取超预算：' + budgets.join(' | '));
    process.exitCode = 1;
  } else {
    console.log('✓ 大数据量读取在预算内（面板打开大群历史/长记忆不会卡）');
  }
}


// ── 面板 RPC 大数据量（真实 createAdminHandler）──
console.log('');
console.log('== 面板 RPC 大数据量（真实 handler）==');
{
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const { join } = await import('node:path');
  const { initBase } = await import(R + 'lib/base/index.js');
  const { createAdminHandler } = await import(R + 'lib/ui/service.js');
  const { BNN_METHODS } = await import(R + 'lib/ui/rpc.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-bench-rpc-'));
  const base = initBase({ workspace: ws, logger: quiet });
  const reg = base.registryOf();
  const kinds = Object.entries(reg.kinds || {}).slice(0, 15);
  // 合成 30 群 × 8 文件 × 15 类 = 3600 个数据文件
  for (const [id, k] of kinds) {
    const dir = join(base.dataRoot, k.path);
    for (let g = 0; g < 30; g += 1) {
      const gd = join(dir, 'group_G' + g);
      mkdirSync(gd, { recursive: true });
      for (let f = 0; f < 8; f += 1) writeFileSync(join(gd, 'f' + f + '.md'), '# 数据\n内容内容内容');
    }
  }
  const handler = createAdminHandler({ getBase: () => base, getModules: () => null, getCtx: () => null, logger: quiet });
  let failed = false;
  const timedAsync = async (label, budget, fn) => {
    const start = t0();
    const out = await fn();
    const per = t0() - start;
    const hit = per <= budget;
    console.log(label.padEnd(34) + (per.toFixed(1) + ' ms').padEnd(14) + (hit ? '✓ ≤ ' : '✗ > ') + budget + 'ms');
    if (!hit) failed = true;
    return out;
  };
  const summary = await timedAsync('data.summary（30 群×8 文件×15 类）', 120, () => handler(BNN_METHODS.dataSummary, {}));
  const logs = await timedAsync('logs.list（200 行）', 100, () => handler(BNN_METHODS.logsList, { limit: 200 }));
  const items = summary && summary.value && Array.isArray(summary.value.items) ? summary.value.items : [];
  const total = items.reduce((n, it) => n + Number(it.count || 0), 0);
  if (summary && summary.ok === false) { failed = true; console.log('✗ data.summary 返回失败：' + JSON.stringify(summary).slice(0, 120)); }
  if (total < 3000) { failed = true; console.log('✗ data.summary 统计文件数异常：' + total); }
  if (logs && logs.ok === false) { failed = true; console.log('✗ logs.list 返回失败'); }
  rmSync(ws, { recursive: true, force: true });
  if (!failed) console.log('✓ 面板 RPC 在大数据量下在预算内（' + kinds.length + ' 类 / ' + total + ' 个文件）');
  else process.exitCode = 1;
}

console.log('== 说明 ==');
console.log('diag 已缓存文件大小；引用缓存查询按 key O(1)；人格按 mtime TTL 缓存。');
