#!/usr/bin/env node
/**
 * stress — 长跑状态压测（可复跑）
 *
 * 目的：证明「每条消息都会写的内存结构」在长时间运行后不会无界增长，
 * 并且诊断日志有轮转上限。不是性能基准（那是 scripts/bench.mjs）。
 *
 *   node scripts/stress.mjs
 *
 * 退出码：0 全部有界 / 1 出现无界增长。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const R = new URL('..', import.meta.url).pathname;
const { statSync, existsSync } = await import('node:fs');
const { join } = await import('node:path');

const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(28) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(28) + detail); };
const mb = () => Math.round(process.memoryUsage().heapUsed / 1024 / 1024);
const t0 = () => globalThis.performance.now();
const ms = (start) => Math.round(globalThis.performance.now() - start);

console.log('== 长跑状态压测（' + new Date().toISOString() + '）==');
const heap0 = mb();

// ① 引用缓存：300 个会话 × 30 条 = 9000 次写入
{
  const { cacheSentRef, sentRefStats, isBotSentRef } = await import(R + 'lib/transport/msgid-cache.js');
  const start = t0();
  for (let g = 0; g < 300; g += 1) {
    for (let n = 0; n < 30; n += 1) cacheSentRef('group', 'G' + g, 'REF_' + g + '_' + n, '第' + g + '群第' + n + '条');
  }
  const s = sentRefStats();
  const hit = isBotSentRef('group', 'G299', 'REF_299_29');
  if (s.keys > 200) bad('引用缓存会话上限', 'keys=' + s.keys + '（应 ≤200）');
  else if (s.entries > 200 * 20) bad('引用缓存条目上限', 'entries=' + s.entries + '（应 ≤' + 200 * 20 + '）');
  else ok('引用缓存有界', 'keys=' + s.keys + ' entries=' + s.entries + ' 写入 9000 次用时 ' + ms(start) + 'ms 命中=' + hit);
}

// ② 免@窗口：10000 次开窗（不同群/人）
{
  const { createFollowupWindow, followupWindowSize } = await import(R + 'lib/middleware/followup-window.js');
  const w = createFollowupWindow({ logger: { info() {}, warn() {}, error() {}, debug() {} } });
  const start = t0();
  for (let i = 0; i < 10000; i += 1) {
    const ctx = { message: { groupOpenid: 'G' + (i % 500), author: { id: 'U' + (i % 900) }, content: '<qqbot-at-user id="x" /> hi' }, state: { mention: { wasMentioned: true } } };
    await w.middleware(ctx, async () => {});
  }
  const size = followupWindowSize();
  if (size > 512) bad('免@窗口上限', 'size=' + size + '（应 ≤512）');
  else ok('免@窗口有界', 'size=' + size + ' 开窗 10000 次用时 ' + ms(start) + 'ms');
}

// ③ 新人每日计数：500 个群 × 20 天
{
  const { handleMemberJoin, newcomerStats, resetNewcomerState } = await import(R + 'lib/newcomer/welcome.js');
  resetNewcomerState();
  const start = t0();
  const base = Date.now();
  for (let d = 0; d < 20; d += 1) {
    for (let g = 0; g < 500; g += 1) {
      // 注入失败会回滚，但每日计数键会留下 —— 正是要验证的「会攒」路径
      await handleMemberJoin({
        groupId: 'G' + g,
        memberId: 'M' + g,
        now: base + d * 86400000,
        promptAgent: async () => ({ ok: false, error: 'stress' }),
      });
    }
  }
  const s = newcomerStats();
  if (s.dayCounts > 200) bad('新人每日计数上限', 'dayCounts=' + s.dayCounts + '（应 ≤200）');
  else ok('新人每日计数有界', 'dayCounts=' + s.dayCounts + ' 调用 10000 次用时 ' + ms(start) + 'ms');
  resetNewcomerState();
}

// ④ 最近图片缓存：10000 条消息 × 500 个群 × 每群 40 条
{
  const { remember, recentMediaStats, clear } = await import(R + 'lib/middleware/recent-media.js');
  clear();
  const start = t0();
  for (let i = 0; i < 10000; i += 1) {
    remember({
      message: {
        groupOpenid: 'G' + (i % 500),
        id: 'M' + i,
        author: { id: 'U1' },
        attachments: [{ url: 'https://example.com/x' + i + '.png', content_type: 'image/png' }],
      },
    });
  }
  const s = recentMediaStats();
  if (s.peers > 200) bad('最近图片缓存会话上限', 'peers=' + s.peers + '（应 ≤200）');
  else if (s.entries > 200 * 20) bad('最近图片缓存条目上限', 'entries=' + s.entries + '（应 ≤' + 200 * 20 + '）');
  else ok('最近图片缓存有界', 'peers=' + s.peers + ' entries=' + s.entries + ' 写入 10000 次用时 ' + ms(start) + 'ms');
  clear();
}

// ⑤ 诊断日志：20000 行后文件不得超过轮转上限
{
  const { diag, diagPath } = await import(R + 'lib/transport/diag.js');
  const start = t0();
  for (let i = 0; i < 20000; i += 1) diag('stress.probe', { i });
  const p = diagPath();
  const size = existsSync(p) ? statSync(p).size : 0;
  const MAX = 256 * 1024;
  if (size > MAX + 4096) bad('诊断日志轮转', 'size=' + size + '（上限 ' + MAX + ' + 一行）');
  else ok('诊断日志有界', 'size=' + Math.round(size / 1024) + 'KB 写入 20000 行用时 ' + ms(start) + 'ms');
}

const heap1 = mb();
console.log('== 结论 ==');
console.log('堆占用：' + heap0 + 'MB → ' + heap1 + 'MB（压测样本 5 万次写入）');
if (problems.length === 0) {
  console.log('✓ 全部有界：引用缓存 / 免@窗口 / 新人计数 / 最近图片 / 诊断日志');
  process.exit(0);
}
console.log('✗ 发现无界增长：');
for (const p of problems) console.log('  - ' + p);
process.exit(1);
