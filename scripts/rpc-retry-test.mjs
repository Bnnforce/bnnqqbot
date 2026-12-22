#!/usr/bin/env node
/**
 * rpc-retry-test — 验证 RPC 注册撞「已注册」时的退避重试真实行为。
 *
 * 必须设置 BNN_DIAG_TEST=1：诊断日志写临时文件，绝不污染生产 diag
 * （2026-12-20 手工仿真就污染过一次，这里用脚本固化隔离）。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const problems = [];
const check = (name, cond, detail) => { if (cond) console.log('✓ ' + name.padEnd(30) + (detail || '')); else { problems.push(name); console.log('✗ ' + name.padEnd(30) + (detail || '')); } };
const { registerPluginRpc, rpcTransportInfo } = await import('../lib/rpc-carrier.js');

// 场景 A3：注册失败时 transport 标志不得假装成功（fetch/intercept 失败 → 不置 true）
let attempts3 = 0;
let interceptor3 = null;
const scoped3 = { connection: { fetch: { register: () => { attempts3 += 1; throw new Error('already registered'); } }, rpc: { handle: () => { throw new Error('already registered'); }, intercept: () => { throw new Error('already has an interceptor'); } } }, webServer: {}, effect: (fn) => { fn(); } };
registerPluginRpc({ inject: (_d, cb) => { cb(scoped3); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined }, 'z/admin', async () => ({ ok: true, value: {} }));
await new Promise((r) => setTimeout(r, 800));
const info3 = rpcTransportInfo();
check('失败时不假装 ready', info3.ready === false && info3.fetchRoute === false && info3.channel === false && info3.intercept === false, JSON.stringify(info3));


// 场景 A：fetch 连续「已注册」5 次后成功（约 3.4s）
let attempts = 0;
let route = null;
let channel = null;
const scoped = {
  connection: {
    fetch: { register: (r) => { attempts += 1; if (attempts < 6) throw new Error('already registered'); route = r; return () => Promise.resolve(); } },
    rpc: { handle: (ch, h) => { if (!channel) { channel = { ch, h }; return () => Promise.resolve(); } throw new Error('already registered'); } },
  },
  webServer: {},
  effect: (fn) => { fn(); },
};
registerPluginRpc({ inject: (_d, cb) => { cb(scoped); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined }, 'x/admin', async () => ({ ok: true, value: { ok: true } }));
await new Promise((r) => setTimeout(r, 4500));
check('fetch 重试后注册成功', Boolean(route) && attempts >= 6, 'attempts=' + attempts);
check('channel 注册成功', Boolean(channel) && channel.ch === '/bnnqqbot-rpc', channel ? channel.ch : 'none');

// 场景 A2：共享 /api channel 拦截（远程 relay 最通用的通道）
let interceptor = null;
const scoped2 = { connection: { fetch: { register: () => (() => Promise.resolve()) }, rpc: { handle: () => (() => Promise.resolve()), intercept: (ch, m, h) => { interceptor = { ch, m, h }; return () => Promise.resolve(); } } }, webServer: {}, effect: (fn) => { fn(); } };
registerPluginRpc({ inject: (_d, cb) => { cb(scoped2); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined }, 'dsh-bnnqqbot/admin', async (method, payload) => ({ ok: true, value: { method, payload } }));
await new Promise((r) => setTimeout(r, 50));
const matched = Boolean(interceptor && interceptor.m('dsh-bnnqqbot/admin'));
const result2 = interceptor ? await interceptor.h('dsh-bnnqqbot/admin', { method: 'admin.status', payload: { x: 1 } }) : null;
check('/api 拦截已注册', Boolean(interceptor) && interceptor.ch === '/api' && matched, interceptor ? interceptor.ch : 'none');
check('/api 拦截载荷映射', Boolean(result2 && result2.ok === true && result2.value.method === 'admin.status' && result2.value.payload.x === 1), JSON.stringify(result2));

// 场景 B：一直失败 → 用尽重试也不崩（进程仍可退出）
let attemptsB = 0;
const scopedB = { connection: { fetch: { register: () => { attemptsB += 1; throw new Error('already registered'); } }, rpc: { handle: () => { throw new Error('already registered'); } } }, webServer: {}, effect: (fn) => { fn(); } };
registerPluginRpc({ inject: (_d, cb) => { cb(scopedB); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined }, 'y/admin', async () => ({ ok: true, value: {} }));
await new Promise((r) => setTimeout(r, 1200));
check('持续失败不崩溃（有界重试）', attemptsB >= 3, 'attempts=' + attemptsB);

console.log('');
if (problems.length === 0) { console.log('✓ rpc-retry 通过：退避重试/成功注册/有界失败（diag 已隔离）'); process.exit(0); }
for (const p of problems) console.log('  - ' + p);
process.exit(1);