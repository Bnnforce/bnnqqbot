#!/usr/bin/env node
/**
 * client-logic — 从 lib/client.js 抽出 rpcCall 真实代码，在 Node 里驱动通道选择逻辑。
 *
 * 存在的意义：3.7.45 出过 `client is not defined`（channel 兜底引用 attempt 内变量），
 * 静态断言抓不到，必须真的执行这段代码。这里直接切片源码 + new Function 注入依赖，
 * 测「精确路由成功 / 404 后切 channel / 记住 channel / 两条都失败」。
 *
 *   node scripts/client-logic.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
const start = src.indexOf('async function rpcCall(');
const marker = '\n\t\t}\n\t\t//#endregion';
const end = src.indexOf(marker, start);
if (start < 0 || end < 0) { console.error('✗ 找不到 rpcCall 源码边界'); process.exit(1); }
// marker 以 \n\t\t} 开头：把函数自身的右括号包含进来
const fnSrc = src.slice(start, end + 4);
const problems = [];
const check = (name, cond, detail) => { if (cond) console.log('✓ ' + name.padEnd(34) + (detail || '')); else { problems.push(name + '：' + (detail || '')); console.log('✗ ' + name.padEnd(34) + (detail || '')); } };

class RpcError extends Error { constructor(code, message, gone = false) { super(message); this.code = code; this.gone = gone; } }
const RPC_CHANNEL = '/api';
const RPC_CHANNEL_FALLBACK = '/bnnqqbot-rpc';
// 宿主 client 的 CHANNEL_PATTERN：^\/[A-Za-z0-9._~-]+$（只能单段）
const CHANNEL_PATTERN = /^\/[A-Za-z0-9._~-]+$/;
const PLUGIN_VERSION = 'test';
const RPC_ERROR_CODES = { routeMissing: 'transport/404' };

const build = (connection) => new Function('RpcError', 'connection', 'RPC_CHANNEL', 'RPC_CHANNEL_FALLBACK', 'PLUGIN_VERSION', 'RPC_ERROR_CODES',
  'let rpcChannelMode = false;' + fnSrc + '; return { call: (...a) => rpcCall(...a), mode: () => rpcChannelMode };')(RpcError, connection, RPC_CHANNEL, RPC_CHANNEL_FALLBACK, PLUGIN_VERSION, RPC_ERROR_CODES);

// ① 精确路由直接成功
let calls = [];
let h = build({ rpc: { call: async (channel, endpoint, payload) => { calls.push(channel); return { ok: true, value: { via: channel } }; } } });
const v1 = await h.call('dsh-bnnqqbot/admin', 'admin.status', {});
check('精确路由成功', v1.via === '/api' && h.mode() === false, 'via=' + v1.via);
check('channel 名单段合法', CHANNEL_PATTERN.test(RPC_CHANNEL_FALLBACK), RPC_CHANNEL_FALLBACK);

// ② 精确路由 404 → 自动切 channel（3.7.45 的 ReferenceError 回归点）
calls = [];
h = build({ rpc: { call: async (channel, endpoint, payload) => {
  calls.push(channel);
  if (channel === '/api') throw new Error('transport failure for /api/x: HTTP 404');
  return { ok: true, value: { via: channel, endpoint } };
} } });
const v2 = await h.call('dsh-bnnqqbot/admin', 'admin.status', {});
check('404 后切 channel', v2.via === RPC_CHANNEL_FALLBACK && v2.endpoint === 'admin.status', JSON.stringify(v2));
check('切过后记住 channel', h.mode() === true, 'calls=' + calls.join(','));

// ③ 记住之后直接走 channel（不再撞 404）
calls = [];
const v3 = await h.call('dsh-bnnqqbot/admin', 'admin.selftest', {});
check('记住后直连 channel', v3.via === RPC_CHANNEL_FALLBACK && calls.filter((c) => c === '/api').length === 0, 'calls=' + calls.join(','));

// ④ 两条都不通：抛错（不能吞）
h = build({ rpc: { call: async (channel) => { if (channel === '/api') throw new Error('HTTP 404'); throw new Error('channel down'); } } });
let threw = null;
try { await h.call('dsh-bnnqqbot/admin', 'admin.status', {}); } catch (e) { threw = e; }
check('两条都不通会抛错', Boolean(threw), threw ? String(threw.message).slice(0, 40) : '没抛');

// ④b HTTP 401/403 → 独立的 unauthorized 错误（和 404 路由未注册区分开）
h = build({ rpc: { call: async () => { throw new Error('transport failure for /api/x: HTTP 403'); } } });
let denied = null;
try { await h.call('dsh-bnnqqbot/admin', 'admin.status', {}); } catch (e) { denied = e; }
check('403 映射为 unauthorized', denied instanceof RpcError && denied.code === 'transport/unauthorized' && /服务端拒绝/.test(denied.message), denied ? denied.code : 'not RpcError');

// ④c 漏传 endpoint（第一参数是对象）→ 明确 client/bad-argument，而不是宿主 endpoint.split 崩溃
h = build({ rpc: { call: async () => ({ ok: true, value: {} }) } });
let badArgs = null;
try { await h.call({ ids: ['state'] }, { ids: ['state'] }); } catch (e) { badArgs = e; }
check('参数错误说清楚', badArgs instanceof RpcError && badArgs.code === 'client/bad-argument', badArgs ? badArgs.code : 'not RpcError');

// ⑤ 业务失败信封 → RpcError(code)
h = build({ rpc: { call: async () => ({ ok: false, error: { code: 'bnn/bad-param', message: '参数不对' } }) } });
let biz = null;
try { await h.call('dsh-bnnqqbot/admin', 'admin.status', {}); } catch (e) { biz = e; }
check('业务错误码透传', biz instanceof RpcError && biz.code === 'bnn/bad-param', biz ? biz.code : 'not RpcError');

console.log('');
if (problems.length === 0) { console.log('✓ client-logic 通过：rpcCall 通道选择/记忆/失败语义正确（真实代码执行）'); process.exit(0); }
for (const p of problems) console.log('  - ' + p);
process.exit(1);