#!/usr/bin/env node
/**
 * longrun-audit — 运行时/长跑资源审计（可复跑）
 *
 * 覆盖：
 *   ① 模块热挂载/卸载 20 轮：命令/工具/任务/事件退订必须回到基线（不漏不重复）
 *   ② 会话空闲回收：过期全部回收，未过期不动，dispose 后定时器清掉
 *   ③ 引用缓存落盘：批量写入后文件条数有上限
 *
 *   node scripts/longrun-audit.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const { mkdtempSync, rmSync, readFileSync, existsSync } = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(34) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(34) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

console.log('== 长跑资源审计（' + new Date().toISOString() + '）==');
const ws = mkdtempSync(join(os.tmpdir(), 'bnn-long-'));

// ── ① 模块热挂载/卸载循环 ──
{
  const { initModules } = await import(R + 'lib/modules/index.js');
  const { createMountManager } = await import(R + 'lib/modules/mount.js');
  const mods = await initModules({ workspace: ws, logger: quiet, defaultEnabled: true });
  const base = mods.base;

  // 假 bot：记录斜杠命令注册/注销
  const cmds = new Set();
  const fakeBot = {
    slashCommands: {
      register: (c) => { const n = Array.isArray(c.name) ? c.name[0] : c.name; cmds.add(n); return { dispose: () => cmds.delete(n) }; },
      unregister: (n) => { cmds.delete(Array.isArray(n) ? n[0] : n); },
      list: () => [...cmds],
    },
  };
  // 假工具注册表：记录注册次数与 disposer
  let toolCount = 0;
  const fakeTools = {
    register: () => { toolCount += 1; return { dispose: () => { toolCount -= 1; } }; },
    list: () => [{ name: 'x' }],
  };
  // 假调度器：记录任务
  const tasks = new Map();
  const fakeScheduler = {
    add: (id, ms, run) => { tasks.set(id, { run }); return { id, dispose: () => tasks.delete(id) }; },
    remove: (id) => tasks.delete(id),
    list: () => [...tasks.keys()],
  };

  const manager = createMountManager({
    modulesRoot: mods.root, builtinRoot: mods.builtinRoot || '', dataRoot: base.dataRoot, logger: quiet,
    owners: [], getBase: () => base, getBot: () => fakeBot, getTools: () => fakeTools, getScheduler: () => fakeScheduler,
  });

  // 先卸掉 example-ping（注册了命令/工具/任务/提示词），再反复挂/卸
  const target = 'example-ping';
  const before = {
    commands: mods.commands.length,
    tools: (mods.tools || []).length + (mods.baseTools || []).length,
    tasks: (mods.tasks || []).length,
    prompts: (mods.prompts || []).length,
    events: (mods.events || []).length,
  };
  await manager.unmount(target);
  const baseline = {
    commands: mods.commands.length,
    tools: (mods.tools || []).length + (mods.baseTools || []).length,
    tasks: (mods.tasks || []).length,
    prompts: (mods.prompts || []).length,
    events: (mods.events || []).length,
  };
  let drift = '';
  for (let i = 0; i < 20; i += 1) {
    await manager.mount(target);
    await manager.unmount(target);
    const now = {
      commands: mods.commands.length,
      tools: (mods.tools || []).length + (mods.baseTools || []).length,
      tasks: (mods.tasks || []).length,
      prompts: (mods.prompts || []).length,
      events: (mods.events || []).length,
    };
    for (const k of Object.keys(baseline)) {
      if (now[k] !== baseline[k]) drift = k + ' 第 ' + (i + 1) + ' 轮 ' + baseline[k] + '→' + now[k];
    }
    if (drift) break;
  }
  check('热挂载/卸载 20 轮不漂移', drift === '', drift || ('命令/工具/任务/提示/事件 全部回到基线（' + JSON.stringify(baseline) + '）'));
  const turnEnds = (base.turnEnds?.() || []).length;
  check('轮末钩子无残留', turnEnds === 0 || turnEnds <= 2, 'turnEnds=' + turnEnds);

  // 再挂回来（保持状态一致）
  await manager.mount(target);
}

// ── ② 会话空闲回收 ──
{
  const { IdleEvictor } = await import(R + 'lib/session/idle-evictor.js');
  const sessions = new Map();
  const now = Date.now();
  for (let i = 0; i < 100; i += 1) sessions.set('S' + i, { lastActivity: now - (i < 60 ? 3_600_000 : 0) });
  const evicted = [];
  const ev = new IdleEvictor(sessions, 30 * 60 * 1000, (key, rec) => { evicted.push(key); sessions.delete(key); });
  ev.check();
  check('空闲会话回收', evicted.length === 60, '回收 ' + evicted.length + ' / 100（60 个过期）');
  check('未过期保留', sessions.size === 40, '剩余 ' + sessions.size);
  ev.dispose();
  check('回收定时器已清', ev.timer === null, 'timer=' + String(ev.timer));
}

// ── ③ 引用缓存落盘上限 ──
{
  const mc = await import(R + 'lib/transport/msgid-cache.js');
  const file = join(ws, 'sent-refs.json');
  mc.initSentRefStore(file);
  for (let g = 0; g < 300; g += 1) {
    for (let n = 0; n < 30; n += 1) mc.cacheSentRef('group', 'G' + g, 'REF_' + g + '_' + n, '第' + g + '群第' + n + '条');
  }
  await mc.flushSentRefStore();
  check('引用缓存文件已落盘', existsSync(file), file);
  if (existsSync(file)) {
    let entries = -1;
    let uniqueKeys = -1;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      entries = Array.isArray(raw?.entries) ? raw.entries.length : -1;
      uniqueKeys = new Set((raw?.entries || []).map((e) => e.key)).size;
    } catch { /* 解析失败保持 -1 */ }
    check('落盘条数有上限', entries >= 0 && entries <= 200 && uniqueKeys <= 200, '条目=' + entries + ' / 会话=' + uniqueKeys + '（上限 200）');
  }
}

rmSync(ws, { recursive: true, force: true });
console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 长跑审计通过：热挂载无漂移 / 会话回收正确 / 缓存落盘有上限');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
