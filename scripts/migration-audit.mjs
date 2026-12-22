#!/usr/bin/env node
/**
 * migration-audit — 升级/迁移兼容性验证（可复跑）
 *
 * 覆盖真实老用户升级时会遇到的形态：
 *   ① 旧散装内置模块（Bot/modules/play-checkin）+ 旧数据目录 → 退役后数据仍按旧 id 可读
 *   ② _state.json 含旧模块 id / 文件损坏 → 内置模块仍能加载，不崩
 *   ③ sent-refs.json 损坏 → 从空开始，不崩；随写随修复
 *   ④ 官方旧数据根（Bot/dshqqbot）存在 → initBase 正常、数据根仍指向新目录
 *
 *   node scripts/migration-audit.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(34) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(34) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };
const quiet = { info() {}, warn() {}, error() {}, debug() {} };

console.log('== 迁移兼容性验证（' + new Date().toISOString() + '）==');

// ── ① 旧散装模块退役 + 旧数据仍可读 ──
{
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-mig1-'));
  const modsRoot = join(ws, 'Bot', 'modules');
  const dataRoot = join(ws, 'Bot', '用户数据');
  // 旧的散装模块目录（3.1.x 布局）
  mkdirSync(join(modsRoot, 'play-checkin'), { recursive: true });
  writeFileSync(join(modsRoot, 'play-checkin', 'module.prop'), 'id=play-checkin\nname=旧签到\nversion=1.0.0\napiVersion=1\nbuiltin=true\n');
  writeFileSync(join(modsRoot, 'play-checkin', 'index.mjs'), 'export default {};');
  // 旧模块数据（合并后仍应沿用 content/modules/play-checkin/）
  mkdirSync(join(dataRoot, 'content', 'modules', 'play-checkin'), { recursive: true });
  writeFileSync(join(dataRoot, 'content', 'modules', 'play-checkin', 'state.json'), JSON.stringify({ U1: { streak: 3 } }));

  const { autoInstallBuiltinModules } = await import(R + 'lib/modules/index.js');
  autoInstallBuiltinModules({ workspace: ws, logger: quiet });
  check('旧散装模块已退役', existsSync(join(modsRoot, '_retired')) && !existsSync(join(modsRoot, 'play-checkin')), 'play-checkin → _retired');
  check('合并包已落地', existsSync(join(modsRoot, 'play-pack', 'module.prop')), 'play-pack');

  const { createModuleData } = await import(R + 'lib/data/module-data.js');
  const data = createModuleData({ dataRoot, moduleId: 'play-checkin' });
  const state = data.json('state.json', null);
  check('旧数据按旧 id 可读', state && state.U1 && state.U1.streak === 3, JSON.stringify(state).slice(0, 60));
  rmSync(ws, { recursive: true, force: true });
}

// ── ② _state.json 含旧 id / 损坏 ──
{
  const { initModules } = await import(R + 'lib/modules/index.js');
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-mig2-'));
  mkdirSync(join(ws, 'Bot', 'modules'), { recursive: true });
  // 只含旧 id（升级前的状态文件）；当前模块 id 是整合包，旧 id 应被忽略而不是误判
  writeFileSync(join(ws, 'Bot', 'modules', '_state.json'), JSON.stringify({ enabled: ['play-checkin', 'mem-memory'], disabled: ['mem-relation', 'nar-life'] }));
  let loaded = 0;
  try { loaded = (await initModules({ workspace: ws, logger: quiet })).loaded.length; } catch (e) { loaded = -1; }
  check('旧 id 状态文件不阻断加载', loaded === 6, 'loaded=' + loaded);
  rmSync(ws, { recursive: true, force: true });

  const ws2 = mkdtempSync(join(os.tmpdir(), 'bnn-mig3-'));
  mkdirSync(join(ws2, 'Bot', 'modules'), { recursive: true });
  writeFileSync(join(ws2, 'Bot', 'modules', '_state.json'), 'not a json {{{');
  let loaded2 = 0;
  try { loaded2 = (await initModules({ workspace: ws2, logger: quiet })).loaded.length; } catch (e) { loaded2 = -1; }
  check('损坏状态文件不崩', loaded2 === 6, 'loaded=' + loaded2);
  rmSync(ws2, { recursive: true, force: true });
}

// ── ③ sent-refs 损坏 → 从空开始并可修复 ──
{
  const { initSentRefStore, cacheSentRef, flushSentRefStore, sentRefStats } = await import(R + 'lib/transport/msgid-cache.js');
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-mig4-'));
  const file = join(ws, 'sent-refs.json');
  writeFileSync(file, 'broken json !!!');
  try { initSentRefStore(file); } catch { /* 不应抛 */ }
  check('损坏引用缓存不崩', sentRefStats().keys === 0, 'keys=' + sentRefStats().keys);
  cacheSentRef('group', 'G1', 'REF_X', '测试消息');
  await flushSentRefStore();
  let fixed = false;
  try { fixed = Array.isArray(JSON.parse(readFileSync(file, 'utf8')).entries); } catch { fixed = false; }
  check('引用缓存可自修复', fixed, '写回合法 JSON');
  rmSync(ws, { recursive: true, force: true });
}

// ── ④ 官方旧数据根存在不影响新数据根 ──
{
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-mig5-'));
  mkdirSync(join(ws, 'Bot', 'dshqqbot', 'data'), { recursive: true });
  writeFileSync(join(ws, 'Bot', 'dshqqbot', 'data', 'x.json'), '{}');
  const { initBase } = await import(R + 'lib/base/index.js');
  let baseOk = true;
  let dataRoot = '';
  try { const b = initBase({ workspace: ws, logger: quiet }); dataRoot = b.dataRoot; } catch { baseOk = false; }
  check('旧数据根并存不冲突', baseOk && dataRoot.includes('用户数据'), dataRoot || 'init failed');
  rmSync(ws, { recursive: true, force: true });
}

console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 迁移审计通过：旧模块退役/旧数据可读/状态文件健壮/缓存自修复/旧数据根隔离');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
