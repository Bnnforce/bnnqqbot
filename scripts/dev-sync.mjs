#!/usr/bin/env node
/**
 * dev-sync — 开发期把源码同步到已安装的 profile 目录
 *
 * 为什么需要：改一行代码都要 pack(10s) + pnpm install(15s)，太慢。
 * 装好的插件在 `{profile}/node_modules/<包名>`，直接覆盖文件即可，
 * DSH 重启后生效（JS 插件不走 HMR）。
 *
 *   node scripts/dev-sync.mjs            同步一次
 *   node scripts/dev-sync.mjs --watch    持续监听源码变化自动同步
 *   node scripts/dev-sync.mjs --status   只看目标目录与差异
 *
 * 只同步源码与清单，不碰 node_modules / dist。
 */
import { readFileSync, readdirSync, statSync, mkdirSync, copyFileSync, existsSync, rmSync, realpathSync, renameSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const PKG_NAME = pkg.name;

/** 同步的顶层条目 */
const ENTRIES = ['lib', 'modules', 'cordis.patch.yml', 'cordis.yml', 'package.json', 'README.md', 'LICENSE'];
/** 不同步的目录名 */
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'archive']);

/**
 * 找已安装目录：优先 profile 的 node_modules。
 *
 * @returns {string} 空串表示没找到
 */
function findInstalled() {
  // 1) 环境变量直指
  if (process.env.QQBOT_BNN_INSTALL) return process.env.QQBOT_BNN_INSTALL;

  // 2) 扫所有 profile 的 node_modules（最可靠；排除仓库自身）
  const dshHome = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const profiles = join(dshHome, 'profiles');
  const found = [];
  if (existsSync(profiles)) {
    for (const name of readdirSync(profiles)) {
      const p = join(profiles, name, 'node_modules', PKG_NAME);
      if (!existsSync(join(p, 'package.json'))) continue;
      let real = p;
      try { real = realpathSync(p); } catch { /* 保持原样 */ }
      // 排除「安装目录就是仓库自己」（link 安装时会发生）
      if (resolve(real) === resolve(ROOT)) continue;
      found.push({ profile: name, path: real });
    }
  }
  if (found.length === 0) return '';
  return found[0].path;
}

/** 全部安装位置（多 profile 时都要同步） */
function findAllInstalled() {
  const dshHome = process.env.DSH_HOME ?? join(homedir(), '.dsh');
  const profiles = join(dshHome, 'profiles');
  const out = [];
  if (existsSync(profiles)) {
    for (const name of readdirSync(profiles)) {
      const p = join(profiles, name, 'node_modules', PKG_NAME);
      if (!existsSync(join(p, 'package.json'))) continue;
      let real = p;
      try { real = realpathSync(p); } catch { /* 保持原样 */ }
      if (resolve(real) === resolve(ROOT)) continue;
      out.push(real);
    }
  }
  return out;
}

/** 递归收集文件（相对路径） */
function walk(dir, base, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const rel = base ? base + '/' + name : name;
    const st = statSync(full);
    if (st.isDirectory()) walk(full, rel, out);
    else out.push(rel);
  }
  return out;
}

/**
 * 同步一次。
 *
 * @returns {{copied:number, skipped:number, target:string}}
 */
function syncOnce() {
  const targets = process.env.QQBOT_BNN_INSTALL ? [process.env.QQBOT_BNN_INSTALL] : findAllInstalled();
  if (targets.length === 0) {
    console.error('dev-sync: 找不到已安装的 ' + PKG_NAME + '（先跑一次 dsh plugin add，或设 QQBOT_BNN_INSTALL）');
    process.exit(1);
  }
  const target = targets[0];
  for (const t of targets) syncInto(t);
  return lastResult;
}

/** 同步到单个目录 */
function syncInto(target) {
  let copied = 0;
  let skipped = 0;
  for (const entry of ENTRIES) {
    const src = join(ROOT, entry);
    if (!existsSync(src)) continue;
    const st = statSync(src);
    if (st.isFile()) {
      copyFileSync(src, join(target, entry));
      copied += 1;
      continue;
    }
    for (const rel of walk(src, entry, [])) {
      const from = join(ROOT, rel);
      const to = join(target, rel);
      mkdirSync(dirname(to), { recursive: true });
      try {
        // 内容相同就跳过，减少无意义写入
        if (existsSync(to) && readFileSync(from).equals(readFileSync(to))) { skipped += 1; continue; }
      } catch { /* 读失败就照抄 */ }
      copyFileSync(from, to);
      copied += 1;
    }
  }
  // 完整性校验：装成「只有目录没有文件」的半成品时，插件会 import 失败，
  // 报错却是 ENOENT 到别的包，很难查。这里直接查关键文件。
  const entryFile = join(target, 'lib', 'index.js');
  const bootFile = join(target, 'lib', 'modules', 'mount.js');
  if (!existsSync(entryFile)) {
    console.error('dev-sync: ⚠️ 目标目录缺 lib/index.js —— 安装是坏的，插件会加载失败');
    console.error('  ' + target);
    console.error('  修法：cd 目标目录 && tar xzf <dist 包> 重新解压');
  } else if (!existsSync(bootFile)) {
    console.error('dev-sync: ⚠️ 目标目录缺 lib/modules/mount.js —— 版本不同步？');
  }

  // 清理已从源码删除的文件（只删 lib/modules 下我们控制的）。
  // ⚠️ rel 已带 entry 前缀（walk 以 entry 为 base），必须 join(target, rel)；
  //    曾经写成 join(tgt, rel) 变成 <target>/lib/lib/... —— 永远清不掉旧文件，
  //    阶段 5 删掉的 lib/life-sim、lib/roam、lib/mood、旧基础工具会残留在安装目录。
  for (const entry of ['lib', 'modules']) {
    const tgt = join(target, entry);
    if (!existsSync(tgt)) continue;
    for (const rel of walk(tgt, entry, [])) {
      if (existsSync(join(ROOT, rel))) continue;
      // 保留用户数据（Bot/modules 的 _state.json 等不在插件安装目录，但 modules 下可能有 .bak/prop 留档）
      if (/\.bak|_state\.json$|module\.prop\.bak-/.test(rel)) continue;
      try { rmSync(join(target, rel), { force: true }); copied += 1; } catch { /* ignore */ }
    }
  }
  lastResult = { copied, skipped, target };
  return lastResult;
}
let lastResult = { copied: 0, skipped: 0, target: '' };

/**
 * 把内置模块同步到 {workspace}/Bot/modules。
 *
 * 为什么 dev-sync 必须管这里：插件实际加载的是 Bot/modules 下的**用户副本**，
 * 不是 node_modules 里的。只同步 node_modules 的话，改完代码重启还是旧的
 * —— 2026-12-13 在这上面浪费了好几轮。
 *
 * 只覆盖 index.mjs / module.prop，保留 _state.json 等数据与用户其它文件。
 *
 * @returns {{copied:number, dirs:number}}
 */
function syncBotModules(installedDirs = []) {
  const srcRoot = join(ROOT, 'modules');
  if (!existsSync(srcRoot)) return { copied: 0, dirs: 0 };

  // 找真实 workspace。
  //
  // 判据不能只是"有 Bot 目录" —— `.dsh/workspaces` 那种沙箱目录也可能有个 Bot/，
  // 一旦误判，模块就会同步到错的地方，而真环境永远还是旧的（踩过）。
  // 改成：**Bot/modules 里必须已经有我们的内置模块**（play-hub 之类）。
  const looksLikeOurWorkspace = (c) => {
    if (!c) return false;
    for (const probe of ['play-pack', 'mem-pack', 'nar-pack', 'misc-pack', 'play-hub', 'play-checkin', 'mem-relation']) {
      if (existsSync(join(c, 'Bot', 'modules', probe))) return true;
    }
    return false;
  };

  // 优先级（重要）：
  //   1. 显式 DSH_WORKSPACE
  //   2. 本仓库所在的共享目录 —— 仓库通常在 {workspace}/repos/<name>，
  //      这是最可靠的：模块就是要同步到"放这个仓库的那个工作区"
  //   3. 沙箱/配置里的 cwd（可能是 .dsh/workspaces 这种副本，排在后面）
  // `.dsh/workspaces` 是 DSH 自己的沙箱副本，不是用户实际在用的工作区 ——
  // 模块同步到那里等于白同步（真环境读的是 /sdcard/DSH）。直接排除。
  const isSandboxCopy = (p) => String(p).includes('/.dsh/workspaces');

  const candidates = [];
  {
    const envWs = process.env.DSH_WORKSPACE || '';
    if (envWs && !isSandboxCopy(envWs)) candidates.push(envWs);
  }
  {
    const m = ROOT.match(/^(.*)\/repos\/[^/]+$/);
    if (m) candidates.push(m[1]);
  }
  candidates.push('/storage/emulated/0/DSH', '/sdcard/DSH');
  try {
    const cfgText = readFileSync(join(ROOT, '..', '..', '..', 'cordis.yml'), 'utf8');
    const m = cfgText.match(/cwd:\s*["']?([^"'\n]+)/);
    if (m) candidates.push(m[1].trim());
  } catch { /* 没有配置 */ }
  for (const t of installedDirs) {
    const m = t.match(/^(.*)\/\.dsh\/profiles\//);
    if (m) candidates.push(join(m[1], 'DSH'));
  }

  const ws = candidates.find(looksLikeOurWorkspace);
  if (process.env.DEV_SYNC_DEBUG) {
    console.log('[debug] candidates:', JSON.stringify(candidates));
    console.log('[debug] ws:', ws || '(未找到)');
  }
  if (!ws) return { copied: 0, dirs: 0 };

  const dstRoot = join(ws, 'Bot', 'modules');
  let copied = 0;
  let dirs = 0;
  let retired = 0;
  for (const name of readdirSync(srcRoot)) {
    const srcDir = join(srcRoot, name);
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch { continue; }
    const dstDir = join(dstRoot, name);
    try {
      mkdirSync(dstDir, { recursive: true });
      // 复制模块目录下**所有**文件。
      //
      // 原来硬编码 ['index.mjs','module.prop'] —— 模块一旦加了 gen.mjs / 子目录，
      // 这些文件永远同步不过去，模块在 Bot/modules 下就是半成品，
      // 表现是「代码明明改了但功能没有」（踩过）。
      const walkFiles = (dir, prefix, out) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          let st;
          try { st = statSync(full); } catch { continue; }
          const rel = prefix ? prefix + '/' + name : name;
          if (st.isDirectory()) walkFiles(full, rel, out);
          else out.push(rel);
        }
        return out;
      };
      for (const f of walkFiles(srcDir, '', [])) {
        const s = join(srcDir, f);
        const d = join(dstDir, f);
        try {
          if (existsSync(d)) {
            try { if (readFileSync(s).equals(readFileSync(d))) continue; } catch { /* 照抄 */ }
          }
          mkdirSync(dirname(d), { recursive: true });
          copyFileSync(s, d);
          copied += 1;
        } catch { /* 单个文件失败继续 */ }
      }
      dirs += 1;
    } catch { /* 单个模块失败不影响其它 */ }
  }
  // 退役清理：合并包上线后，旧的散装内置模块目录还在 Bot/modules 里，
  // 会被当成独立模块重复加载。把「仓库已不再内置、本地是 builtin」的目录移到 _retired/。
  try {
    const shipped = new Set();
    for (const name of readdirSync(srcRoot)) {
      if (existsSync(join(srcRoot, name, 'module.prop'))) shipped.add(name);
    }
    mkdirSync(join(dstRoot, '_retired'), { recursive: true });
    for (const name of readdirSync(dstRoot)) {
      if (name.startsWith('_') || name.startsWith('.')) continue;
      if (shipped.has(name)) continue;
      const propFile = join(dstRoot, name, 'module.prop');
      if (!existsSync(propFile)) continue;
      let builtin = false;
      try { builtin = /^builtin=true$/m.test(readFileSync(propFile, 'utf8')); } catch { continue; }
      if (!builtin) continue;
      try {
        renameSync(join(dstRoot, name), join(dstRoot, '_retired', name + '-' + Date.now()));
        retired += 1;
      } catch { /* 退役失败不影响同步 */ }
    }
  } catch { /* 清理失败不影响同步 */ }
  return { copied, dirs, retired };
}

const wantStatus = process.argv.includes('--status');
const wantWatch = process.argv.includes('--watch');

if (wantStatus) {
  const target = findInstalled();
  console.log('安装目录:', target || '(未找到)');
  console.log('源码版本:', pkg.version);
  if (target) {
    try {
      const inst = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
      console.log('安装版本:', inst.version);
    } catch { console.log('安装版本: 读取失败'); }
  }
  process.exit(0);
}

const first = syncOnce();
console.log(`dev-sync: 同步 ${first.copied} 个文件（${first.skipped} 个未变）→ ${first.target}`);

// 内置模块还要落到 Bot/modules（插件实际加载的是那份）
const botMods = syncBotModules([first.target]);
if (botMods.dirs > 0) {
  console.log(`dev-sync: 内置模块同步 ${botMods.copied} 个文件到 Bot/modules（${botMods.dirs} 个模块）`);
} else {
  console.log('dev-sync: 没找到 workspace 的 Bot 目录，跳过 Bot/modules 同步');
}
console.log('重启 DSH 生效。');

if (wantWatch) {
  console.log('监听源码变化中（Ctrl+C 退出）…');
  let timer = null;
  const { watch } = await import('node:fs');
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        const r = syncOnce();
        if (r.copied > 0) console.log(`[${new Date().toLocaleTimeString()}] 同步 ${r.copied} 个文件`);
      } catch (e) { console.error('同步失败:', e.message); }
    }, 300);
  };
  for (const entry of ['lib', 'modules']) {
    const p = join(ROOT, entry);
    if (existsSync(p)) watch(p, { recursive: true }, trigger);
  }
  watch(join(ROOT, 'cordis.patch.yml'), trigger);
}
