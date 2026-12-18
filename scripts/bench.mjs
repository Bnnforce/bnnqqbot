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
process.env.BNN_DIAG_TEST = '1';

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

console.log('== 说明 ==');
console.log('diag 已缓存文件大小；引用缓存查询按 key O(1)；人格按 mtime TTL 缓存。');
