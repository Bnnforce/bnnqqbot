#!/usr/bin/env node
/**
 * concurrency-behavior — 并发/排队语义验证（可复跑）
 *
 * queue 模式：同 peer 串行；忙时新消息进缓冲；缓冲超过 maxQueue 丢弃。
 * interrupt 模式：不挂守卫（消息直达 agent.steer）。
 *
 *   node scripts/concurrency-behavior.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(32) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(32) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { createMessageHandlingMiddleware } = await import(R + 'lib/middleware/message-handling.js');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
let msgSeq = 0;
const ctxOf = (targetId, content) => ({
  log: quiet,
  message: { content, messageId: 'M' + (++msgSeq), replyTarget: { scope: 'group', targetId } },
  replyTarget: { scope: 'group', targetId },
  stop() {},
});

console.log('== 并发/排队语义验证（' + new Date().toISOString() + '）==');

// ① interrupt 模式：不挂守卫
check('interrupt 不挂守卫', createMessageHandlingMiddleware({ messageHandlingMode: 'interrupt' }) === undefined, 'undefined');
const guard = createMessageHandlingMiddleware({ messageHandlingMode: 'queue', maxQueue: 20, processingTimeoutMs: 5000 });
check('queue 挂守卫', typeof guard === 'function', 'function');

// ② queue(merge)：A 先跑完，B 在 A 完成后被作为合并幸存者处理一次
{
  const events = [];
  const A = ctxOf('G1', 'A');
  let releaseA;
  const aDone = new Promise((r) => { releaseA = r; });
  const runA = (async () => {
    await guard(A, async () => {
      events.push('A:start');
      await aDone;
      events.push('A:end');
    });
  })();
  await sleep(10);
  const B = ctxOf('G1', 'B');
  const runB = guard(B, async () => { events.push('B:start'); await sleep(5); events.push('B:end'); });
  await sleep(20);
  check('忙时 B 被缓冲', !events.includes('B:start'), 'events=' + events.join(','));
  releaseA();
  await Promise.all([runA, runB]);
  check('A 完成后 B 才开始', events.indexOf('A:end') >= 0 && events.indexOf('B:start') > events.indexOf('A:end'), events.join(','));
  check('B 只处理一次', events.filter((e) => e === 'B:start').length === 1, 'B:start 次数=' + events.filter((e) => e === 'B:start').length);
}

// ③ 不同 peer 可并行（不互相阻塞）
{
  const events = [];
  let releaseP;
  const hold = new Promise((r) => { releaseP = r; });
  const runP1 = guard(ctxOf('GA', 'P1'), async () => { events.push('P1:start'); await hold; events.push('P1:end'); });
  await sleep(10);
  await guard(ctxOf('GB', 'P2'), async () => { events.push('P2'); });
  check('不同 peer 并行', events.includes('P2') && !events.includes('P1:end'), events.join(','));
  releaseP();
  await runP1;
}

// ④ maxQueue 溢出：缓冲满了以后的新消息丢弃（不进链路）
{
  const g2 = createMessageHandlingMiddleware({ messageHandlingMode: 'queue', maxQueue: 1, processingTimeoutMs: 5000 });
  const events = [];
  let releaseA;
  const hold = new Promise((r) => { releaseA = r; });
  const runA = g2(ctxOf('GC', 'A'), async () => { events.push('A:start'); await hold; events.push('A:end'); });
  await sleep(10);
  const runB = g2(ctxOf('GC', 'B'), async () => { events.push('B'); });
  await sleep(10);
  await g2(ctxOf('GC', 'C'), async () => { events.push('C'); }); // 超出 maxQueue=1 → 丢弃
  releaseA();
  await Promise.all([runA, runB]);
  check('maxQueue 溢出丢弃', !events.includes('C'), 'events=' + events.join(','));
}

console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 并发语义正确：同 peer 串行 + 忙时缓冲合并、不同 peer 并行、超限丢弃、interrupt 直通');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
