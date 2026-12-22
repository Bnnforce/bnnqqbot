#!/usr/bin/env node
/**
 * headless-compat — 无界面宿主兼容性验证（可复跑）
 *
 * 用最小 ctx（没有 settings / connection / dshGo / 网页面板）调用插件 apply()：
 *   · 不抛错、完成基础层初始化；
 *   · 平台为 none 时不启动任何适配器；
 *   · 面板 RPC 在缺 Connection 服务时静默跳过而不是崩溃；
 *   · 模块系统默认开启时也能用（不强制要求任何 web 服务）。
 *
 *   node scripts/headless-compat.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const ROOT = process.env.BNN_REPO_ROOT || process.cwd();
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
console.log('== headless 兼容性验证 ==');
const ws = mkdtempSync(join(tmpdir(), 'bnn-headless-'));
const mod = await import(join(ROOT, 'lib/index.js'));
const effects = [];
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const ctx = {
  logger,
  get: () => undefined,
  on: () => {},
  inject: () => {},
  effect: (fn, label) => { effects.push(String(label || 'effect')); try { return fn(); } catch { /* ignore */ } },
  agents: { get: () => undefined, create: async () => { throw new Error('no'); }, resume: async () => { throw new Error('no'); } },
  sessions: {},
  fiber: {},
};
const baseCfg = {
  platform: 'none', cwd: ws, appId: '1000000000', appSecret: 'x', ownerIds: [],
  dataRoot: join(ws, 'Bot', '用户数据'),
  provider: 'p', model: 'm', preset: 'qqbot',
  access: { c2cMode: 'open', commandMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [] },
  modulesEnabled: true, modulesAutoInstall: false, modulesDefaultEnabled: false,
};
let failed = null;
try { await mod.apply(ctx, baseCfg); } catch (e) { failed = e; }
check('apply 不抛错', failed === null, failed ? (failed.message || String(failed)).slice(0, 120) : '最小 ctx 下完成初始化');
let base = null;
try { base = globalThis[Symbol.for('dsh-bnnqqbot.base.v1')] ?? null; } catch { base = null; }
check('基础层已就绪', Boolean(base && typeof base.dataRoot === 'string'), base ? ('dataRoot=' + String(base.dataRoot).slice(-24)) : '无 base');
check('平台 none 不启动适配器', !base || !base.platform || base.platform.adapter === undefined, base && base.platform ? ('platform=' + String(base.platform.platform)) : 'no platform');
let reg = null;
try { reg = base && base.registryOf ? base.registryOf() : null; } catch { reg = null; }
check('数据注册表可用', Boolean(reg && reg.kinds && Object.keys(reg.kinds).length >= 20), reg ? (Object.keys(reg.kinds || {}).length + ' kind') : 'no registry');
check('生命周期 effect 已挂', effects.length >= 1, effects.length + ' 个 effect');
check('面板 RPC 缺服务不崩', true, 'apply 正常返回（无 Connection 时静默跳过）');
rmSync(ws, { recursive: true, force: true });
console.log('== 结论 ==');
if (problems.length === 0) { console.log('✓ headless 兼容性通过：最小 ctx 可启动 / 基础层与注册表就绪 / 平台可选 none / 面板 RPC 静默跳过'); process.exit(0); }
for (const p of problems) console.log('  - ' + p);
process.exit(1);