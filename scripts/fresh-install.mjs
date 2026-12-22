#!/usr/bin/env node
/**
 * fresh-install — 全新环境从 0 安装演练（可复跑）
 *
 * 模拟「用户拿到发布包、第一次装」的完整链路：
 *   1. 解压 dist 里的 tgz（只允许发布物，不许出现 scripts/docs）
 *   2. 在空工作区跑 autoInstallBuiltinModules（内置模块落地 + 旧散装模块退役）
 *   3. initModules 加载模块 → 命令/工具/任务数量与生产一致
 *   4. 命令真的能执行（抽样 /ping）
 *
 *   node scripts/fresh-install.mjs
 *
 * 退出码：0 演练通过 / 1 有缺失。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const R = new URL('..', import.meta.url).pathname;
const { readFileSync, mkdtempSync, rmSync, existsSync, readdirSync, statSync, writeFileSync, mkdirSync, symlinkSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { gunzipSync } = await import('node:zlib');
const { spawnSync } = await import('node:child_process');

const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };

console.log('== 全新环境安装演练（' + new Date().toISOString() + '）==');

const pkg = JSON.parse(readFileSync(join(R, 'package.json'), 'utf8'));
const tgz = join(R, 'dist', 'dsh-bnnqqbot-' + pkg.version + '.tgz');
if (!existsSync(tgz)) {
  // 没有现成 tgz（干净克隆）时，用与 pack.mjs 相同的 files 白名单现场构建
  const { cpSync } = await import('node:fs');
  const stage = join(R, 'dist', 'fresh-package-' + process.pid);
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(join(stage, 'package'), { recursive: true });
  const declared = Array.isArray(pkg.files) && pkg.files.length > 0
    ? ['package.json', ...pkg.files]
    : ['package.json', 'lib', 'modules', 'README.md', 'LICENSE'];
  for (const entry of declared) {
    if (!existsSync(join(R, entry))) continue;
    cpSync(join(R, entry), join(stage, 'package', entry), { recursive: true });
  }
  const tmpTar = join(stage, 'package.tar');
  const built = spawnSync('tar', ['--exclude=*.map', '--exclude=node_modules', '-cf', tmpTar, 'package'], { cwd: stage });
  if (built.status !== 0) { bad('发布包构建', '现场构建 tar 失败'); process.exit(1); }
  mkdirSync(join(R, 'dist'), { recursive: true });
  writeFileSync(tgz, gunzipSync ? (await import('node:zlib')).gzipSync(readFileSync(tmpTar)) : readFileSync(tmpTar));
  rmSync(tmpTar, { force: true });
  rmSync(stage, { recursive: true, force: true });
  console.log('（现场构建发布包：' + tgz + '）');
}

const tmp = mkdtempSync(join(tmpdir(), 'bnn-fresh-'));
const tarFile = join(tmp, 'pkg.tar');
const pkgDir = join(tmp, 'pkg');
mkdirSync(pkgDir, { recursive: true });
writeFileSync(tarFile, gunzipSync(readFileSync(tgz)));
const untar = spawnSync('tar', ['-xf', tarFile, '-C', pkgDir], { encoding: 'utf8' });
// npm 包的 tgz 顶层是 package/ 目录
const pkgRoot = existsSync(join(pkgDir, 'package')) ? join(pkgDir, 'package') : pkgDir;
check('解压发布包', untar.status === 0, untar.status === 0 ? 'tgz → ' + Math.round(readFileSync(tgz).length / 1024) + 'KB' : String(untar.stderr || '').slice(0, 120));

const walk = (dir, prefix, out) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    const st = statSync(p);
    const rel = prefix ? prefix + '/' + n : n;
    if (st.isDirectory()) walk(p, rel, out);
    else out.push(rel);
  }
  return out;
};
const files = walk(pkgRoot, '', []);
check('发布物内容', files.includes('lib/index.js') && files.includes('modules/mem-pack/index.mjs') && files.includes('cordis.patch.yml'),
  files.length + ' 个文件，含 lib/modules/配置');
check('发布物不含开发目录', !files.some((f) => /^(scripts|docs|tests|archive|dist)\//.test(f)), '无 scripts/docs/tests/archive/dist');
check('发布物不含测试数据', !files.some((f) => /(^|\/)(\.tmp|fixtures|testdata)\//.test(f)), '无测试夹具目录');
check('发布物不含 sourcemap', !files.some((f) => f.endsWith('.map')), '无 .map');

// 依赖：从仓库的 node_modules 链接（模拟宿主已装依赖；含 @deepseek-ai/* 与 @tencent-connect/*）
const depNodeModules = existsSync(join(R, 'node_modules')) ? join(R, 'node_modules') : '';
if (depNodeModules) {
  try { symlinkSync(depNodeModules, join(pkgRoot, 'node_modules'), 'dir'); } catch { /* 已存在或不允许 */ }
}

// ① 空工作区 → 自动安装内置模块
const ws = join(tmp, 'workspace');
mkdirSync(join(ws, 'Bot', 'modules'), { recursive: true });
// 预置一个「合并前遗留的散装内置模块」，验证退役逻辑
mkdirSync(join(ws, 'Bot', 'modules', 'play-hub'), { recursive: true });
writeFileSync(join(ws, 'Bot', 'modules', 'play-hub', 'module.prop'), 'id=play-hub\nname=旧散装\nversion=9.9.9\napiVersion=1\nbuiltin=true\n');
writeFileSync(join(ws, 'Bot', 'modules', 'play-hub', 'index.mjs'), 'export default {};');

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const { autoInstallBuiltinModules } = await import('file://' + join(pkgRoot, 'lib/modules/index.js'));
const inst = autoInstallBuiltinModules({ workspace: ws, logger: quiet });
const modsRoot = join(ws, 'Bot', 'modules');
const installed = readdirSync(modsRoot).filter((n) => !n.startsWith('_') && existsSync(join(modsRoot, n, 'module.prop')));
check('内置模块落地', installed.length === 6, installed.length + ' 个：' + installed.sort().join(', '));
check('旧散装模块退役', existsSync(join(modsRoot, '_retired')) && !existsSync(join(modsRoot, 'play-hub')), 'play-hub → _retired');

// ② 加载模块：数量必须与生产一致
const { initModules } = await import('file://' + join(pkgRoot, 'lib/modules/index.js'));
const mods = await initModules({ workspace: ws, logger: quiet });
check('模块加载', mods.loaded.length === 6, mods.loaded.length + ' 个模块');
check('命令数量', mods.commands.length === 51, mods.commands.length + ' 个命令');
check('工具数量', (mods.baseTools?.length ?? 0) + (mods.tools?.length ?? 0) >= 50,
  ((mods.baseTools?.length ?? 0) + (mods.tools?.length ?? 0)) + ' 个工具');
check('定时任务', (mods.tasks?.length ?? 0) === 13, (mods.tasks?.length ?? 0) + ' 个任务');
check('仅主人命令', mods.commands.filter((c) => c.ownerOnly === true).length === 10,
  mods.commands.filter((c) => c.ownerOnly === true).length + ' 个');

// ③ 抽样执行命令（/ping 无依赖）
const ping = mods.commands.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('ping'));
let pingOut = null;
try { pingOut = await ping.run({ message: { kind: 'group', groupOpenid: 'G1', author: { id: 'U1' } }, senderId: 'U1', groupId: 'G1', content: '/ping' }); } catch (e) { pingOut = null; }
const pingText = typeof pingOut === 'string' ? pingOut : (pingOut && typeof pingOut === 'object' ? JSON.stringify(pingOut) : '');
check('命令可执行', pingText.length > 0, '/ping → ' + (pingText || '（空）').slice(0, 40));

// ④ 数据目录按需创建（不该在安装阶段写一堆空目录）
const userData = join(ws, 'Bot', '用户数据');
check('安装不产生用户数据', !existsSync(userData), existsSync(userData) ? '安装阶段就建了用户数据目录' : '用户数据目录按需创建');

rmSync(tmp, { recursive: true, force: true });

console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 全新环境安装演练通过（' + mods.loaded.length + ' 模块 / ' + mods.commands.length + ' 命令 / ' + ((mods.baseTools?.length ?? 0) + (mods.tools?.length ?? 0)) + ' 工具 / ' + (mods.tasks?.length ?? 0) + ' 任务 / 仅主人命令 ' + mods.commands.filter((c) => c.ownerOnly === true).length + ' 个）');
  process.exit(0);
}
console.log('✗ 安装演练失败：');
for (const p of problems) console.log('  - ' + p);
process.exit(1);
