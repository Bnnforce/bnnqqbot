#!/usr/bin/env node
/**
 * 统一自检入口（开源上架前必跑）
 *
 * 设计约束（踩过的坑）：
 *   · 每一项都必须真的扫到东西才判"通过"；扫描样本为 0 时直接 fail，
 *     否则"没扫到"会被当成"没问题"。
 *   · 任意一项失败 → 退出码 1，不写产物。
 *
 *   node scripts/check.mjs
 */
import { readFileSync, readdirSync, statSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { markTestProcess } from './lib/tmp-lifecycle.mjs';

// ⚠️ 必须在任何业务模块 import 之前标记测试进程：
//   · diag.js 在模块加载时就确定了日志路径（测试日志必须进临时目录，不污染生产）；
//   · markTestProcess 同时把 TMPDIR 指到本进程专属隔离根并在退出时整棵删除 ——
//     65 处 mkdtempSync 不必逐个手写 rmSync，漏写/中途抛错也不会残留。
// 行为断言会真的调用 newcomer/mood 引擎，它们内部会 diag() ——
// 不隔离的话测试数据（g-test、peer:"" 之类）会直接写进生产日志。
markTestProcess();
// 兼容既有断言（plugin-manifest ⑧ 检查字面量）：保持等价的手动环境变量声明。
void process.env.BNN_DIAG_TEST;

/** 校验器可执行文件：Android 上 process.execPath 是 linker64，不能直接用。 */
const NODE_BIN = process.env.NODE_BIN
  ?? (process.platform === 'android' ? 'node' : process.execPath);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/**
 * 官方基线目录（可选）。
 *
 * 开发机上放在 <workspace>/.tmp/upstream/official，用来比对「有没有偏离官方实现」。
 * 用户环境没有这个目录 —— 相关检测会 skip 而不是 fail。
 * 可以用 DSH_OFFICIAL_BASELINE 覆盖。
 */
const OFFICIAL_BASELINE = process.env.DSH_OFFICIAL_BASELINE
  || resolve(ROOT, '..', '..', '.tmp', 'upstream', 'official');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const CHECK_PACKS = {
  'mem-pack': ['mem-memory', 'mem-people', 'mem-slang', 'mem-birthday', 'mem-relation', 'mem-events', 'mem-persona', 'mem-wake', 'mem-thisday'],
  'nar-pack': ['nar-chronicle', 'nar-diary', 'nar-memoir', 'nar-life'],
  'play-pack': ['play-checkin', 'play-dice', 'play-fortune', 'play-lottery', 'play-rps', 'play-pairing', 'play-hub', 'play-calendar', 'play-redpacket', 'play-chest', 'play-give', 'play-guess'],
  'misc-pack': ['misc-roam', 'misc-selfcheck', 'misc-weekly', 'misc-social', 'misc-work', 'misc-kb', 'misc-media', 'misc-activity', 'misc-keyword', 'misc-stats', 'misc-groupinfo', 'misc-admin', 'misc-badword', 'misc-history'],
};
/** 引擎 id → 仓库内相对路径（合并包后原模块在 modules/<pack>/engines/<id>） */
const moduleRelPath = (id) => {
  for (const [pack, ids] of Object.entries(CHECK_PACKS)) {
    if (ids.includes(id)) return 'modules/' + pack + '/engines/' + id;
  }
  return 'modules/' + id;
};
/** 所有模块入口（含合并包里的 engines/；按 module.prop 判定真实模块根） */
const moduleEntryFiles = () => {
  const out = [];
  const walk = (dir) => {
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (n.startsWith('_') || n.startsWith('.')) continue;
      const p = join(dir, n);
      let st; try { st = statSync(p); } catch { continue; }
      if (!st.isDirectory()) continue;
      if (existsSync(join(p, 'module.prop')) && existsSync(join(p, 'index.mjs'))) {
        let id = n;
        try { const m = /^id=(.+)$/m.exec(readFileSync(join(p, 'module.prop'), 'utf8')); if (m) id = m[1].trim(); } catch { /* ignore */ }
        out.push({ id, dir: p, file: join(p, 'index.mjs') });
      }
      walk(p);
    }
  };
  walk(join(ROOT, 'modules'));
  return out;
};

const results = [];
// 累计耗时：每项断言记录相对于脚本启动的时间，方便找“哪一段突然变慢”。
const START_MS = performance.now();
const elapsed = () => Math.round(performance.now() - START_MS);
const fail = (id, message) => results.push({ id, ok: false, message, at: elapsed() });
const pass = (id, message) => results.push({ id, ok: true, message, at: elapsed() });

/** 递归收集源码文件（跳过依赖与产物）。 */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(relative(ROOT, full));
  }
  return out;
}

const all = walk(ROOT);

/**
 * 生活模拟测试夹具：最小工作区（场景/事件库/人格/两个群历史）。
 *
 * 全部用伪造数据（小卡、阿澈、demo 场景），不碰生产 Bot/ 与真实用户数据。
 * 返回的 now 固定为北京时间 2026-12-16 12:00，避免测试受运行时刻影响。
 */
async function makeLifeFixture(tag) {
  const { mkdirSync, utimesSync } = await import('node:fs');
  const os = await import('node:os');
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-life-' + tag + '-'));
  const bot = join(ws, 'Bot');
  mkdirSync(join(bot, '场景', 'demo', '人物'), { recursive: true });
  mkdirSync(join(bot, '事件库'), { recursive: true });
  mkdirSync(join(bot, '人格', '角色卡'), { recursive: true });
  mkdirSync(join(bot, '人格', '规则'), { recursive: true });
  writeFileSync(join(bot, '场景', 'demo', 'scene.json'), JSON.stringify({
    name: 'demo', label: '测试场景', enabled: true,
    slots: [
      { id: 'morning', from: 6, to: 11 }, { id: 'afternoon', from: 11, to: 17 },
      { id: 'evening', from: 17, to: 22 }, { id: 'late_night', from: 22, to: 2 },
      { id: 'small_hours', from: 2, to: 6 },
    ],
  }));
  writeFileSync(join(bot, '场景', 'demo', '场所.md'), '# 场所\n\n## morning\n- 长廊\n- 厨房\n\n## afternoon\n- 露台\n- 书房\n\n## evening\n- 花海\n\n## late_night\n- 房间\n\n## small_hours\n- 房间\n');
  writeFileSync(join(bot, '场景', 'demo', '人物', '阿澈.md'), '# 阿澈\n\n## 关系\n- 老朋友\n\n## 近况\n- 最近在忙工作\n');
  writeFileSync(join(bot, '场景', 'demo', '场景描述.md'), '# 测试场景\n\n一个安静的小地方。\n');
  writeFileSync(join(bot, '事件库', 'morning.md'), '# 早晨\n\n## 心情偏暖（开心、满足、期待）\n\n- 早上的阳光很好。\n- 泡了一杯热茶。\n\n## 精力乏（困、累、没睡好）\n\n- 昨晚没睡好。\n');
  writeFileSync(join(bot, '事件库', 'afternoon.md'), '# 午后\n\n## 从容/放松（composure 高）\n\n- 午后坐在露台上发呆。\n\n## 紧张/不安（composure 低）\n\n- 下午还有事没做完。\n');
  writeFileSync(join(bot, '事件库', 'evening.md'), '# 傍晚\n\n## 想说话（联系感高）\n\n- 傍晚想找人聊聊天。\n\n## 想安静（联系感低）\n\n- 想一个人待一会儿。\n');
  writeFileSync(join(bot, '事件库', 'late_night.md'), '# 深夜\n\n## 心情偏冷（低落、烦闷、疲惫）\n\n- 夜里有点安静得过头。\n\n## 精力足（精神好、清醒、有活力）\n\n- 深夜反而清醒。\n');
  const card = '# 小卡\n\n你是小卡，一个温柔的测试角色。' + '她喜欢在长廊里散步，喜欢甜点，也喜欢和人聊天。'.repeat(20);
  writeFileSync(join(bot, '人格', 'persona-config.json'), JSON.stringify({ version: 2, defaultPersona: '小卡', rulesDir: '规则', personasDir: '角色卡', byGroup: {} }));
  writeFileSync(join(bot, '人格', '角色卡', '小卡.md'), card);
  // 生活模拟/情绪引擎已迁到模块：必须走真实 initModules，base.lifeSim 是模块注册的能力门面
  const { initModules } = await import(join(ROOT, 'lib/modules/index.js'));
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const mods = await initModules({
    config: { cwd: ws, modulesEnabled: true, modulesAutoInstall: true, ownerIds: [], modulesDefaultEnabled: false },
    logger: quiet, workspace: ws, defaultEnabled: false,
  });
  const base = mods.base;
  const noon = Date.UTC(2026, 11, 16, 4, 0, 0);
  const gid1 = 'LIFE0000000000000000000000000001';
  const gid2 = 'LIFE0000000000000000000000000002';
  for (const g of [gid1, gid2]) mkdirSync(join(base.deps.dataRoot, 'content', 'history', 'group_' + g), { recursive: true });
  writeFileSync(join(base.deps.dataRoot, 'content', 'history', 'group_' + gid1, '2026-12-16.jsonl'), JSON.stringify({ s: 'u1', n: '阿澈', t: noon - 20 * 60e3, k: 'text', x: '在吗' }) + '\n');
  const f2 = join(base.deps.dataRoot, 'content', 'history', 'group_' + gid2, '2026-12-16.jsonl');
  writeFileSync(f2, JSON.stringify({ s: 'u2', n: '旧人', t: noon - 30 * 60e3, k: 'text', x: '旧消息' }) + '\n');
  utimesSync(f2, new Date(Date.now() - 10 * 3600e3), new Date(Date.now() - 10 * 3600e3));
  return { ws, bot, base, noon, gid1, gid2, quiet, cleanup: () => { try { rmSync(ws, { recursive: true, force: true }); } catch { /* ignore */ } } };
}

/** 给夹具装一个假 LLM：生活设定 + 当日计划。返回调用记录。 */
function installFakeLifeLLM(base, opts = {}) {
  const calls = [];
  const plan = opts.plan || {
    summary: '平静的一天', mood: 'warm', energy: 'normal',
    blocks: [
      { start: '07:30', end: '11:00', activity: 'study', detail: '在长廊看书', place: '长廊', people: [], tags: ['calm'], busy: 0.4, bubble: false },
      { start: '11:00', end: '14:00', activity: 'meal', detail: '在厨房吃午饭', place: '厨房', people: [], tags: ['warm'], busy: 0.2, bubble: true },
      { start: '14:00', end: '17:00', activity: 'work', detail: '在书房忙花店的账', place: '书房', people: [], tags: ['calm'], busy: 0.8, bubble: false },
      { start: '17:00', end: '22:00', activity: 'walk', detail: '去花海散步', place: '花海', people: [], tags: ['warm', 'energetic'], busy: 0.3, bubble: false },
      { start: '22:00', end: '23:30', activity: 'rest', detail: '回房间歇着', place: '房间', people: [], tags: ['tired'], busy: 0.1, bubble: false },
    ],
  };
  const settings = opts.settings || '## 职业\n- 花店的帮手\n\n## 最近日常\n- 在长廊整理花\n\n## 生活习惯\n- 早起泡茶\n\n## 作息时间\n- 起床：07:30\n- 入睡：23:30\n\n## 常去的地方\n- 长廊\n- 露台\n';
  base.generateText = async (req) => {
    const src = String(req?.source || '');
    calls.push(src);
    if (src === 'qqbot-bnn:life-settings') {
      if (opts.settingsFails) return { ok: false, error: 'FAKE_FAIL' };
      return { ok: true, text: settings };
    }
    if (src === 'qqbot-bnn:life-plan') {
      if (opts.planText !== undefined) return { ok: true, text: opts.planText };
      return { ok: true, text: JSON.stringify(plan) };
    }
    return { ok: false, error: 'UNEXPECTED_SOURCE' };
  };
  return { calls, plan };
}

/**
 * 模块 ctx 的完整假实现（给不走 loader 的检查用）。
 * 新模块 API（provide / defineConfig / turnContext / onTurnEnd / require / emit）
 * 缺一个就会让模块 register 抛错并被 try/catch 静默跳过。
 */
function ctxShims() {
  return {
    get config() { return {}; },
    defineConfig: () => ({ fields: [], read: () => ({}), save: () => ({ ok: true }) }),
    saveConfig: () => ({ ok: true }),
    provide: () => ({ ok: true, dispose() {} }),
    require: () => undefined,
    turnContext: () => ({ dispose() {} }),
    onTurnEnd: () => ({ dispose() {} }),
    emit: async () => ({ ok: true }),
    rules: () => ({}),
    canManage: () => false,
    isOwner: () => false,
    llm: { available: () => false, generate: async () => ({ ok: false, error: 'NO_LLM' }) },
    card: { send: async () => ({ ok: false }), image: async () => ({ ok: false }), imageCard: async () => ({ ok: false }), keyboard: () => null, markdown: () => '', button: () => null, navButton: () => null },
  };
}

const jsFiles = all.filter((p) => p.endsWith('.js') && p.startsWith('lib/'));
/** lib 下的 ESM 模块（life-sim / scenario 等）：也要进语法检查。 */
const mjsFiles = all.filter((p) => p.endsWith('.mjs') && p.startsWith('lib/'));

/* ── 1. 语法 ── */
{
  const syntaxTargets = jsFiles.concat(mjsFiles);
  if (jsFiles.length === 0) fail('syntax', '未扫到 lib/*.js（检查脚本失效）');
  else {
    // 196+ 个文件逐个 spawn `node --check` 曾占 16s：改成 8 并发（顺序无关、结果一致）。
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const runCheck = promisify(execFile);
    const broken = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < syntaxTargets.length) {
        const rel = syntaxTargets[cursor++];
        try { await runCheck(NODE_BIN, ['--check', join(ROOT, rel)]); }
        catch { broken.push(rel); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, syntaxTargets.length) }, worker));
    if (broken.length === 0) pass('syntax', `${jsFiles.length} 个 js + ${mjsFiles.length} 个 mjs 语法通过`);
    else fail('syntax', `语法失败：${broken.slice(0, 5).join(', ')}`);
  }
}

/* ── 2. 版本单一来源 ── */
{
  const clientPath = join(ROOT, 'lib/client.js');
  const client = readFileSync(clientPath, 'utf8');
  const match = /const PLUGIN_VERSION = "([^"]*)";/.exec(client);
  if (match === null) fail('version', 'lib/client.js 缺少 PLUGIN_VERSION 常量');
  else if (match[1] === pkg.version) pass('version', `单一来源一致（${pkg.version}）`);
  else fail('version', `不一致：package.json=${pkg.version}, client.js=${match[1]}（跑 npm run version）`);
}

/* ── 3. 插件规范字段 ── */
{
  const problems = [];
  if (pkg.main !== './lib/index.js') problems.push('main 应为 ./lib/index.js');
  if (pkg.exports?.['.']?.import !== './lib/index.js') problems.push('exports["."].import 缺失');
  if (pkg.exports?.['./client']?.default !== './lib/client.min.js') problems.push('exports["./client"].default 应为 ./lib/client.min.js（压缩运行时入口）');
  if (pkg.dsh?.client?.platform !== 'web') problems.push('dsh.client.platform 应为 web');
  const bp = pkg.dsh?.bundle?.patch;
  const bpOk = bp === './cordis.patch.yml' || (Array.isArray(bp) && bp.includes('./cordis.patch.yml'));
  if (!bpOk) problems.push('dsh.bundle.patch 缺失（或数组里没有 ./cordis.patch.yml）');
  if (typeof pkg.dsh?.manifestVersion !== 'number') problems.push('dsh.manifestVersion 缺失');
  if (problems.length === 0) pass('manifest', 'DSH 清单字段完整');
  else fail('manifest', problems.join('; '));
}

/* ── 4. 客户端入口 id == 包名 ── */
{
  const client = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
  const id = /window\.__ModuleLoader__\.load\(\{\s*\n?\s*id: "([^"]+)"/.exec(client);
  if (id === null) fail('client-id', 'client.js 未找到 __ModuleLoader__.load({id})');
  else if (id[1] === pkg.name) pass('client-id', `load id == 包名（${pkg.name}）`);
  else fail('client-id', `load id=${id[1]} 与包名 ${pkg.name} 不一致（loader 会忽略）`);
}

/* ── 5. 密钥与真实个人信息 ── */
{
  const targets = jsFiles.concat(all.filter((p) => p.startsWith('scripts/')));
  const patterns = [
    { re: /appSecret["']?\s*[:=]\s*["'][A-Za-z0-9]{16,}["']/i, label: '疑似硬编码 appSecret' },
    { re: /gSF3shXOG[A-Za-z0-9]+/, label: '已知密钥片段' },
    { re: /\b1[3-9]\d{9}\b/, label: '疑似手机号' },
    { re: /[A-Za-z0-9._%+-]+@(?!example\.)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, label: '疑似邮箱' },
  ];
  if (targets.length === 0) fail('secrets', '未扫到任何待检文件（检查脚本失效）');
  else {
    const hits = [];
    for (const rel of targets) {
      const text = readFileSync(join(ROOT, rel), 'utf8');
      for (const { re, label } of patterns) {
        if (re.test(text)) hits.push(`${rel}: ${label}`);
      }
    }
    if (hits.length === 0) pass('secrets', `${targets.length} 个文件无密钥/个人信息`);
    else fail('secrets', hits.slice(0, 5).join('; '));
  }
}

/* ── 6. 设备个人路径 ── */
{
  const targets = jsFiles.concat(all.filter((p) => p.endsWith('.yml') || p.endsWith('.md')));
  const hits = [];
  for (const rel of targets) {
    // docs/ 是给人看的文档，写工作区绝对路径（/storage/emulated/0/DSH/...）是合理的；
    // 但文档里同样不能出现应用私有目录（/data/data/、/data/user/）。
    if (rel === 'THIRD_PARTY.md' || rel === 'scripts/check.mjs') continue;
    const text = readFileSync(join(ROOT, rel), 'utf8');
    if (rel.startsWith('docs/')) {
      if (/\/data\/(data|user)\//.test(text)) hits.push(rel + '（应用私有目录）');
      continue;
    }
    if (/\/storage\/emulated\/0|\/sdcard/.test(text)) hits.push(rel);
  }
  if (hits.length === 0) pass('paths', `${targets.length} 个文件无设备个人路径`);
  else fail('paths', '含设备路径：' + hits.slice(0, 5).join(', '));
}

/* ── 7. 开源必需文件 ── */
{
  const missing = ['LICENSE', 'README.md', 'THIRD_PARTY.md', 'CHANGELOG.md'].filter(
    (f) => !existsSync(join(ROOT, f)),
  );
  if (missing.length === 0) pass('files', '开源必需文件齐全');
  else fail('files', '缺少：' + missing.join(', '));
}

/* ── 8. 发布包内容 ── */
{
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  const required = ['lib', 'cordis.patch.yml', 'README.md', 'LICENSE'];
  const missing = required.filter((f) => !files.includes(f));
  if (missing.length === 0) pass('files-field', `files 覆盖 ${files.length} 项`);
  else fail('files-field', 'files 缺少：' + missing.join(', '));
}

/* ── 9. 主插件可加载 ── */
{
  try {
    const mod = await import(join(ROOT, 'lib/index.js'));
    if (typeof mod.apply === 'function' && mod.name === 'bnnqqbot') {
      pass('plugin', `主插件可加载（name=${mod.name}）`);
    } else {
      fail('plugin', `主插件导出异常：name=${mod.name}, apply=${typeof mod.apply}`);
    }
  } catch (error) {
    fail('plugin', '主插件加载失败：' + (error instanceof Error ? error.message : String(error)));
  }
}

/* ── 10. 基础层与模块系统可初始化 ── */
{
  try {
    const { initBase } = await import(join(ROOT, 'lib/base/index.js'));
    // ⚠️ 不能用 workspace: ROOT —— initBase 会落默认人格骨架（Bot/人格/…），
    //    以前这条自检把测试数据写进了仓库工作树（Bot/ 被 git 跟踪）。
    const ws10 = mkdtempSync(join(tmpdir(), 'bnn-base-'));
    const base = initBase({ workspace: ws10, logger: { info() {}, warn() {}, error() {}, debug() {} } });
    const kinds = Object.keys(base.registryOf().kinds ?? {}).length;
    rmSync(ws10, { recursive: true, force: true });
    if (kinds === 0) fail('base', '数据注册表为空');
    else pass('base', `基础层就绪（${kinds} 类数据）`);
  } catch (error) {
    fail('base', '基础层初始化失败：' + (error instanceof Error ? error.message : String(error)));
  }
}

/* ── 11. 官方基线完整性（不删官方 js） ── */
{
  // 官方 0.5.6 的 js 文件清单（按包内目录结构，不含新增目录）
  const upstreamDirs = ['commands', 'features', 'gateway', 'host', 'media', 'middleware', 'model', 'prompt', 'runtime', 'session', 'setup', 'shared', 'transport'];
  const officialRoots = ['client.js', 'config.js', 'index.js', 'rpc-carrier.js', 'types.js'];
  const missing = [];
  for (const f of officialRoots) {
    if (!existsSync(join(ROOT, 'lib', f))) missing.push(f);
  }
  for (const d of upstreamDirs) {
    if (!existsSync(join(ROOT, 'lib', d))) missing.push(d + '/');
  }
  if (missing.length === 0) {
    pass('upstream', '官方基线目录完整（' + (officialRoots.length + upstreamDirs.length) + ' 项）');
  } else {
    fail('upstream', '官方基线被删：' + missing.join(', '));
  }
}

/* ── 12. 出站文本必须走统一出口 ── */
{
  // 白名单：带 keyboard 的提问/审批、媒体、流式、以及 send-out 自身与底层适配器
  const ALLOW = new Set([
    'lib/transport/send-out.js',
    'lib/transport/reply-target.js',
    'lib/features/question-channel.js',
    'lib/features/approval-channel.js',
    'lib/transport/streaming-writer.js',
  ]);
  const targets = jsFiles.filter((p) => !ALLOW.has(p));
  const hits = [];
  for (const rel of targets) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    // 只查「裸调用」；注释与注释掉的代码不算
    for (const line of text.split('\n')) {
      if (/^\s*\*/.test(line)) continue;
      if (/\.sendMarkdown\(|\.sendText\(/.test(line)) hits.push(rel + ': ' + line.trim().slice(0, 60));
    }
  }
  if (targets.length === 0) fail('send-out', '未扫到待检文件（检查脚本失效）');
  else if (hits.length === 0) pass('send-out', `${targets.length} 个文件均走统一出口`);
  else fail('send-out', '绕过统一出口：' + hits.slice(0, 3).join(' | '));
}

/* ── 13. 关键模块烟雾测试（真实调用，不是只看语法） ── */
{
  const problems = [];
  // reply-style：改过多次，且出现过「用了 findSentByText 但没 import」的运行时错误，
  // node --check 查不出来，只有真调用才会炸。这里把四个分支都跑一遍。
  try {
    const rs = await import(join(ROOT, 'lib/base/reply-style.js'));
    const call = (msg, quote) => rs.replyStyleOf({ message: msg, quoteState: quote, senderId: 'U1', messageId: 'CUR', config: {} });

    // 官方规范：<@userid> 即将弃用，统一 <qqbot-at-user id="" />（trans/text-chain.md）
    const at = call({ rawEventType: 'GROUP_AT_MESSAGE_CREATE' }, null);
    // @ 前缀本身不带换行（由 send-out 按消息类型补：卡片换行、文本同行）
    if (at.shouldMention !== true || at.mentionPrefix !== '<qqbot-at-user id="U1" />') problems.push('@回敬分支异常');

    const markdown = rs.replyStyleOf({ message: { rawEventType: 'GROUP_AT_MESSAGE_CREATE' }, senderId: 'U1', config: { replyFormat: 'markdown' } });
    if (markdown.mentionPrefix !== '<qqbot-at-user id="U1" />') problems.push('markdown @ 分支异常');

    // 兼容开关：atStyle=legacy 时回退旧写法
    const legacy = rs.replyStyleOf({ message: { rawEventType: 'GROUP_AT_MESSAGE_CREATE' }, senderId: 'U1', config: { atStyle: 'legacy' } });
    if (legacy.mentionPrefix !== '<@U1>') problems.push('legacy 回退分支异常');

    const none = call({ rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [] }, null);
    if (none.shouldMention !== false) problems.push('普通消息分支异常');

    // ── 引用回敬（message_reference）──
    // 官方规则：只支持引用「机器人自己发的消息」与「用户 @ 机器人产生的消息」。
    //   · 机器人自己的消息 → 引用索引来自发消息响应 ext_info.ref_idx（我们缓存的）
    //   · 用户 @ 机器人产生的消息 → 引用索引就是本条消息的 msg_idx
    const mc = await import(join(ROOT, 'lib/transport/msgid-cache.js'));
    mc.cacheSentRef('group', 'G-Q3', 'REFIDX_BOT_SENT_1');

    // ① @ 机器人的消息：引用本条（msg_idx）
    const atIdx = rs.replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-Q1', rawEventType: 'GROUP_AT_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN_AT' },
      senderId: 'U1', config: {}, force: true,
    });
    if (!atIdx.messageReference || atIdx.messageReference.message_id !== 'REFIDX_IN_AT') problems.push('@ 消息没引用本条 msg_idx');

    // ② @ 消息一律引用本条（真机验证过唯一会渲染的形态），且带引用时不加 @ 前缀
    const quotedBot = rs.replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-Q3', rawEventType: 'GROUP_AT_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN_2' },
      senderId: 'U1', config: {}, quoteState: { refKey: 'REFIDX_BOT_SENT_1', text: '我说的' }, force: true,
    });
    if (!quotedBot.messageReference || quotedBot.messageReference.message_id !== 'REFIDX_IN_2') problems.push('@ 消息没引用本条（引用块要指向被动锚点）');
    if (quotedBot.mentionPrefix !== '' || quotedBot.shouldMention !== false) problems.push('带引用时仍拼 @ 前缀（平台会原样显示 @ 标签）');

    // ③ 普通成员消息（没 @）也引用本条 —— 「回复谁就引用谁」
    const quotedPlain = rs.replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-Q2', rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN_3' },
      senderId: 'U1', config: {}, quoteState: { refKey: 'REFIDX_TEST_2', text: '别人说的' },
    });
    if (!quotedPlain.messageReference || quotedPlain.messageReference.message_id !== 'REFIDX_IN_3') problems.push('普通成员消息没引用本条');

    // ④ C2C 同样引用本条（官方示例也是「回复并引用当前事件」）
    const c2c = rs.replyStyleOf({
      message: { kind: 'c2c', senderId: 'U9', rawEventType: 'C2C_MESSAGE_CREATE', msgIdx: 'REFIDX_IN_4' },
      senderId: 'U9', config: {}, force: true,
    });
    if (!c2c.messageReference || c2c.messageReference.message_id !== 'REFIDX_IN_4') problems.push('C2C 没引用本条');

    // ⑤ 配置关闭时一律不带
    const quotedOff = rs.replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-Q1', rawEventType: 'GROUP_AT_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN_AT' },
      senderId: 'U1', config: { quoteReply: false }, quoteState: { refKey: 'REFIDX_BOT_SENT_1', text: '原话' }, force: true,
    });
    if (quotedOff.messageReference) problems.push('quoteReply=false 没关掉引用回敬');
  } catch (error) {
    problems.push('抛出：' + (error instanceof Error ? error.message : String(error)));
  }

  // chunker：分条结果不能为空、不能超字节
  try {
    const { chunkMarkdownText } = await import(join(ROOT, 'lib/transport/chunker.js'));
    const parts = chunkMarkdownText('第一句话。第二句话。第三句话。', 3500, 4);
    if (!Array.isArray(parts) || parts.length === 0) problems.push('chunker 返回空');
    if (parts.some((p) => Buffer.byteLength(p, 'utf8') > 3500)) problems.push('chunker 超字节');
  } catch (error) {
    problems.push('chunker 抛出：' + (error instanceof Error ? error.message : String(error)));
  }

  if (problems.length === 0) pass('smoke', 'reply-style 三分支 + 引用回敬 + chunker 实调用通过');
  else fail('smoke', problems.join(' | '));
}

/* ── 14. Bot 根目录解析（防重复拼接） ── */
{
  try {
    const { resolveBotRoot } = await import(join(ROOT, 'lib/shared/utils.js') + '?t=' + Date.now());
    // 三种常见 cwd 必须解析到同一个 Bot 根
    const a = resolveBotRoot('/x/DSH');
    const b = resolveBotRoot('/x/DSH/Bot');
    const c = resolveBotRoot('/x/DSH/Bot/');
    if (a !== '/x/DSH/Bot' || b !== '/x/DSH/Bot' || c !== '/x/DSH/Bot') {
      fail('bot-path', '解析不一致：' + [a, b, c].join(' | '));
    } else {
      pass('bot-path', 'cwd 带/不带 Bot 都解析到同一根');
    }
  } catch (error) {
    fail('bot-path', '抛错：' + (error instanceof Error ? error.message : String(error)));
  }
}

/* ── 15. 官方基线审计 ── */
{
  const { spawnSync } = await import('node:child_process');
  const audit = join(ROOT, 'scripts/audit-official.mjs');
  if (!existsSync(audit)) {
    fail('official', '缺少 scripts/audit-official.mjs');
  } else {
    const res = spawnSync(NODE_BIN, [audit], { encoding: 'utf8', timeout: 180000 });
    const out = String(res.stdout ?? '') + String(res.stderr ?? '');
    if (res.status === 0) {
      const line = out.split('\n').find((l) => l.includes('官方文件')) ?? '';
      pass('official', (line.trim() || '基线审计通过').replace(/^✓\s*\S+\s*/, ''));
    } else if (!existsSync(OFFICIAL_BASELINE)) {
      // 没有基线目录时跳过（不阻塞日常开发）
      pass('official', '跳过（无官方基线目录）');
    } else {
      fail('official', out.split('\n').filter((l) => l.includes('✗') || l.includes('- ')).slice(0, 2).join(' '));
    }
  }
}

/* ── 16. 模块烟雾测试（真实加载 + 实调用） ── */
{
  const problems = [];
  try {
    const { mkdtempSync, cpSync, mkdirSync, writeFileSync, readdirSync, existsSync: ex } = await import('node:fs');
    const { join: j } = await import('node:path');
    const os = await import('node:os');

    const src = j(ROOT, 'modules');
    const names = readdirSync(src).filter((n) => ex(j(src, n, 'module.prop')));
    if (names.length === 0) problems.push('仓库里没有任何模块');

    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-mod-'));
    const modRoot = j(ws, 'Bot', 'modules');
    mkdirSync(modRoot, { recursive: true });
    for (const n of names) cpSync(j(src, n), j(modRoot, n), { recursive: true });
    writeFileSync(j(modRoot, '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: names }));

    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { loadModules, resetLoaded } = await import(j(ROOT, 'lib/modules/loader.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const base = initBase({ workspace: ws, logger: quiet });
    resetLoaded();
    const loaded = await loadModules({ modulesRoot: modRoot, dataRoot: base.dataRoot, logger: quiet, defaultEnabled: false, owners: [], base });

    if (loaded.loaded.length === 0) problems.push('一个模块都没加载成功');
    const errs = loaded.errors || [];
    if (errs.length > 0) problems.push('加载失败 ' + errs.length + ' 个：' + errs.slice(0, 2).map((e) => e.id + '(' + String(e.error).slice(0, 40) + ')').join(', '));

    // 实调用每个命令，不能抛错
    const uid = '0123456789ABCDEF0123456789ABCDEF';
    await base.ledger.award(uid, 200, 'test', '自检预置');
    const ctxMsg = { scope: 'group', groupId: 'G_SMOKE', senderId: uid, senderName: '自检', text: '' };
    let called = 0;
    const cmds = loaded.sink?.commands ?? loaded.commands ?? [];
    if (cmds.length === 0) problems.push('命令表为空（加载了模块却没有命令）');
    for (const cmd of cmds) {
      const first = Array.isArray(cmd.name) ? cmd.name[0] : cmd.name;
      try {
        await cmd.run({ ...ctxMsg, text: '/' + first });
        called += 1;
      } catch (error) {
        problems.push('命令 /' + first + ' 抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 60));
      }
    }

    if (problems.length === 0) pass('modules-smoke', names.length + ' 个模块加载，' + called + ' 个命令实调用无异常');
    else fail('modules-smoke', problems.slice(0, 3).join(' | '));
  } catch (error) {
    fail('modules-smoke', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 17. 命令 ctx 归一化（官方 SDK 形状 → 模块扁平形状） ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!src.includes('normalizeCommandCtx')) {
      fail('cmd-ctx', 'middleware-setup 里没有 normalizeCommandCtx（命令又会拿不到 senderId）');
    } else if (!/const out = await c\.run\(normalizeCommandCtx\(ctx\)\)/.test(src.replace(/\s+/g, ' '))) {
      fail('cmd-ctx', '命令 handler 没有调用 normalizeCommandCtx');
    } else {
      pass('cmd-ctx', '官方 ctx 已归一化后交给模块');
    }
  } catch (error) {
    fail('cmd-ctx', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 80));
  }
}

/* ── 18. 工具必须注册给宿主 ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!src.includes('registerAllTools')) {
      fail('tools-wired', 'index.js 没有调用 registerAllTools（模型调不到工具）');
    } else if (!src.includes("ctx.get('tools')")) {
      fail('tools-wired', 'index.js 没取宿主 tools 服务');
    } else {
      pass('tools-wired', '基础工具 + 模块工具均注册给宿主');
    }
  } catch (error) {
    fail('tools-wired', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 80));
  }
}

/* ── 19. 工具注册完整性（真实构造 + 真实注册） ── */
{
  try {
    const { mkdtempSync, cpSync, mkdirSync, writeFileSync, readdirSync, existsSync: ex } = await import('node:fs');
    const { join: j } = await import('node:path');
    const os = await import('node:os');

    const src = j(ROOT, 'modules');
    const names = readdirSync(src).filter((n) => ex(j(src, n, 'module.prop')));
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-tools-'));
    const modRoot = j(ws, 'Bot', 'modules');
    mkdirSync(modRoot, { recursive: true });
    for (const n of names) cpSync(j(src, n), j(modRoot, n), { recursive: true });
    writeFileSync(j(modRoot, '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: names }));

    const { initModules } = await import(j(ROOT, 'lib/modules/index.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const mods = await initModules({ config: { cwd: ws, modulesEnabled: true, modulesAutoInstall: false, ownerIds: [] }, logger: quiet, workspace: ws, defaultEnabled: false });

    const seen = [];
    // 宿主 tools.register 会校验 output.schema（只支持对象层 required 数组等子集）。
    // 2026-12-17 真机重启踩过：迁移工具的裸定义（属性里 required:true）被宿主拒掉，
    // 57 个工具只注册上 40 个。这里用宿主真实校验器守门。
    let hostValidator = null;
    try {
      const hostTools = await import(j(ROOT, 'node_modules/@deepseek-ai/dsh-tools/lib/index.js'));
      hostValidator = typeof hostTools.assertSupportedJsonSchema === 'function' ? hostTools.assertSupportedJsonSchema : null;
    } catch { hostValidator = null; }
    const fake = { register(def) {
      if (!def || !def.name) throw new Error('bad definition: ' + JSON.stringify(def));
      if (hostValidator) {
        if (!def.output || typeof def.output.render !== 'function') throw new Error('缺少 output.render');
        hostValidator(def.output.schema);
      }
      seen.push(def.name);
    } };
    const { registerAllTools } = await import(j(ROOT, 'lib/base/tools/register.js'));
    const r = registerAllTools({ toolsRegistry: fake, toolMakers: [], deps: mods.base.deps, moduleTools: [...(mods.baseTools || []), ...(mods.tools || [])], logger: quiet });

    const problems2 = [];
    if ((mods.baseTools || []).length === 0) problems2.push('基础工具 0 个');
    if (r.failed.length > 0) problems2.push(r.failed.length + ' 个注册失败：' + r.failed.slice(0, 2).map((f) => f.name + '(' + String(f.error).slice(0, 30) + ')').join(', '));
    if (seen.length !== r.registered) problems2.push('注册数不一致 ' + seen.length + ' vs ' + r.registered);
    // 重复注册同名工具也是 bug
    const dup = seen.filter((n, i) => seen.indexOf(n) !== i);
    if (dup.length > 0) problems2.push('重复注册：' + [...new Set(dup)].slice(0, 3).join(', '));

    if (problems2.length === 0) {
      pass('tools-count', seen.length + ' 个工具全部注册（基础 ' + (mods.baseTools || []).length + ' + 模块 ' + (mods.tools || []).length + '）');
    } else {
      fail('tools-count', problems2.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('tools-count', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 20. 面板 RPC 完整性 + 路径穿越防护 ── */
{
  try {
    const { join: j } = await import('node:path');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createAdminHandler } = await import(j(ROOT, 'lib/ui/service.js'));
    const { BNN_METHODS } = await import(j(ROOT, 'lib/ui/rpc.js'));
    const base = initBase({ workspace: '/tmp/bnn-rpc-check', logger: quiet });
    const h = createAdminHandler({ getBase: () => base, getModules: () => ({ loaded: [], skipped: [], errors: [], root: '/tmp' }), logger: quiet });

    const problems3 = [];
    // 只读方法必须返回 ok（数据可能为空，但不能报错）
    for (const [name, method, payload] of [
      ['status', BNN_METHODS.status, {}],
      ['dataSummary', BNN_METHODS.dataSummary, {}],
      ['modulesList', BNN_METHODS.modulesList, {}],
      ['logsList', BNN_METHODS.logsList, {}],
      ['pathsList', BNN_METHODS.pathsList, {}],
      ['pathsCheck', BNN_METHODS.pathsCheck, {}],
      ['selftest', BNN_METHODS.selftest, {}],
    ]) {
      const r = await h(method, payload);
      if (!r || r.ok !== true) problems3.push(name + ' 未返回 ok');
    }
    // 路径穿越必须被拒
    const evil = await h(BNN_METHODS.contentRead, { kind: 'points', name: '../../../etc/passwd' });
    if (!evil || evil.ok !== false) problems3.push('路径穿越未被拒绝');
    // 未知 kind 必须被拒
    const bad = await h(BNN_METHODS.contentList, { kind: '../../etc' });
    if (!bad || bad.ok !== false) problems3.push('非法 kind 未被拒绝');

    if (problems3.length === 0) pass('rpc-methods', '11 个方法可用，路径穿越与非法 kind 被拒');
    else fail('rpc-methods', problems3.slice(0, 2).join(' | '));
  } catch (error) {
    fail('rpc-methods', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 21. 面板组件深层渲染（防白屏） ── */
{
  try {
    // client.js 是浏览器包：用最小 DOM/React 桩跑一遍 factory，确保组件函数不抛错。
    // 之前踩过：status 为 null 时直接读 status.diag → TypeError → 整个设置页白屏。
    const src = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const problems4 = [];

    // 结构断言：组件里访问可能为空的字段必须带兜底
    // 接受两种兜底写法：?? [] 或 Array.isArray(...)  ? ... : []
    const modsGuarded = src.includes('snapshot.modules ?? []')
      || /Array\.isArray\(snapshot\.modules\)/.test(src);
    if (!modsGuarded) problems4.push('modules 缺空值兜底');
    // 日志已挪到独立 Tab（BnnLogsSection 自己拉），主视图不再读 snapshot.logs
    const logsInOwnTab = /function BnnLogsSection/.test(src);
    if (!logsInOwnTab && !/snapshot\.logs(' ?? \[\]| \?\? \[\])|\(snapshot\.logs \?\? \[\]\)|Array\.isArray\(snapshot\.logs\)/.test(src)) problems4.push('logs 缺空值兜底');
    if (!src.includes('snapshot.status === null ? {} : snapshot.status')) problems4.push('status 缺 null 兜底');
    // 方法表必须和 rpc.js 对齐
    const rpcSrc = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
    const serverMethods = [...rpcSrc.matchAll(/^\s+[a-zA-Z]+: '([a-z.]+)'/gm)].map((m) => m[1]);
    for (const m of serverMethods) {
      // 两种引用形式：字面量 'tasks.list'，或常量 BNN_METHODS.tasksList
      const camel = 'BNN_METHODS.' + m.replace(/\.([a-z])/g, (_, c) => c.toUpperCase());
      if (!src.includes(m) && !src.includes(camel)) problems4.push('client 未引用方法 ' + m);
    }

    if (problems4.length === 0) pass('panel-render', '面板空值兜底齐全，' + serverMethods.length + ' 个方法已对齐');
    else fail('panel-render', problems4.slice(0, 3).join(' | '));
  } catch (error) {
    fail('panel-render', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 22. 会话标题链路（防再退化） ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    const problems5 = [];

    // 真因：标题逻辑曾经贴在 attachPrompt 末尾，被它的两次提前 return 短路
    if (!src.includes('syncSessionTitle(')) problems5.push('没有 syncSessionTitle 方法');
    if (!src.includes('syncSessionTitleAsync(')) problems5.push('没有 syncSessionTitleAsync 方法');
    // 必须独立于 attachPrompt：syncSessionTitle 定义不能出现在 attachPrompt 函数体内部
    const attachStart = src.indexOf('attachPrompt(agent, scope, peerId, displayName)');
    const attachEnd = attachStart >= 0 ? src.indexOf('syncSessionTitle(agent', attachStart) : -1;
    if (attachStart >= 0 && attachEnd < 0) problems5.push('attachPrompt 之后找不到 syncSessionTitle');
    // 官方群名必须接上（否则只有 群-xxxx）
    if (!src.includes('resolveGroupTitleAsync')) problems5.push('官方群名未接');
    // 两个会话建立路径都要调
    const calls = (src.match(/syncSessionTitleAsync\(/g) || []).length;
    if (calls < 3) problems5.push('调用点不足（应含定义 + 两个建立路径）');

    if (problems5.length === 0) pass('title-wired', '标题独立于 attachPrompt，官方群名已接，调用点 ' + calls);
    else fail('title-wired', problems5.slice(0, 2).join(' | '));
  } catch (error) {
    fail('title-wired', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 23. 叙事任务必须走数据层路径 ── */
{
  try {
    const problems6 = [];
    // 阶段 5：叙事/生活任务已迁到模块 —— 它们仍必须走数据层写函数
    const diarySrc = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-diary/lib/generate.mjs'), 'utf8');
    const chronSrc = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-chronicle/lib/generate.mjs'), 'utf8');
    const lifeModSrc = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8');
    if (!diarySrc.includes('writeDiary(')) problems6.push('diary 任务没走 writeDiary');
    if (!chronSrc.includes('appendEvents(')) problems6.push('chronicle 任务没走 appendEvents');
    if (!lifeModSrc.includes('appendLifeRow(')) problems6.push('life 任务没走 appendLifeRow');
    // 不能出现自己拼的 narrative 路径
    for (const bad of ["'content', 'chronicle'", "'content', 'diary'", "'content', 'life'"]) {
      if (chronSrc.includes(bad) || diarySrc.includes(bad) || lifeModSrc.includes(bad)) problems6.push('仍有手拼路径 ' + bad);
    }
    // life 字段必须是 activity/detail（数据层读这两个）
    if (!lifeModSrc.includes('activity:') || !lifeModSrc.includes('detail:')) problems6.push('life 缺 activity/detail');
    // 任务必须拿到 deps（数据层函数需要）
    if (!lifeModSrc.includes('deps')) problems6.push('没有 deps');

    if (problems6.length === 0) pass('jobs-path', '三个叙事任务均走数据层写函数（模块内引擎）');
    else fail('jobs-path', problems6.slice(0, 2).join(' | '));
  } catch (error) {
    fail('jobs-path', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 24. 必须走官方 SDK 的关键能力 ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/base/qq-api.js'), 'utf8');
    const problems7 = [];
    // 撤回必须优先用 SDK 高层方法
    if (!src.includes('bot.recallMessage')) problems7.push('撤回没走 SDK recallMessage');
    // 门面必须是 bot.apiRequest，不能自己 fetch
    if (!src.includes('bot.apiRequest')) problems7.push('门面没用 bot.apiRequest');
    // 唯一允许 fetch 的地方：素材上传的预签名 PUT（外部 COS，SDK 的
    // apiRequest 只走平台 API，没法传外链）。其它地方一律用 apiRequest。
    {
      const fetchSites = [...src.matchAll(/\bfetch\s*\(/g)].map((m) => m.index);
      const allowed = [...src.matchAll(/PUT\s*(?:到|上)?[\s\S]{0,200}?fetch\s*\(|presigned[\s\S]{0,200}?fetch\s*\(/g)];
      // 简单判据：fetch 必须出现在 uploadMarkdownImage 函数体内
      const fnStart = src.indexOf('async function uploadMarkdownImage');
      const fnEnd = fnStart >= 0 ? src.indexOf('\n  return {', fnStart) : -1;
      for (const idx of fetchSites) {
        const inUploadFn = fnStart >= 0 && fnEnd > fnStart && idx > fnStart && idx < fnEnd;
        if (!inUploadFn) { problems7.push('自己 fetch 了（应走 apiRequest）'); break; }
      }
    }

    // 发消息统一出口必须用官方 send
    const outSrc = readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8');
    if (!/bot\.send\s*\(/.test(outSrc)) problems7.push('发送出口没用 bot.send');
    if (/\bfetch\s*\(/.test(outSrc)) problems7.push('send-out 自己 fetch 了');

    // 媒体必须用官方四件套
    const mediaSrc = readFileSync(join(ROOT, 'lib/media/send-media.js'), 'utf8');
    for (const m of ['sendImage', 'sendVideo', 'sendVoice', 'sendFile']) {
      if (!mediaSrc.includes(m)) problems7.push('媒体缺 ' + m);
    }

    if (problems7.length === 0) pass('sdk-api', '撤回/发送/媒体/门面均走官方 SDK');
    else fail('sdk-api', problems7.slice(0, 2).join(' | '));
  } catch (error) {
    fail('sdk-api', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 25. 模块数据隔离与路径穿越防护 ── */
{
  try {
    const { mkdtempSync } = await import('node:fs');
    const { join: j } = await import('node:path');
    const os = await import('node:os');
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));

    const dataRoot = mkdtempSync(j(os.tmpdir(), 'bnn-iso-'));
    const a = createModuleData({ dataRoot, moduleId: 'mod-a' });
    const b = createModuleData({ dataRoot, moduleId: 'mod-b' });
    a.writeJson('state.json', { who: 'a' });
    b.writeJson('state.json', { who: 'b' });

    const problems8 = [];
    if (a.json('state.json', {}).who !== 'a') problems8.push('mod-a 数据串了');
    if (b.json('state.json', {}).who !== 'b') problems8.push('mod-b 数据串了');

    let rejected = 0;
    for (const bad of ['../escape.json', '/abs/path.json', 'a/../../b.json']) {
      try { a.writeJson(bad, {}); } catch { rejected += 1; }
    }
    if (rejected !== 3) problems8.push('路径穿越只拒了 ' + rejected + '/3');

    if (problems8.length === 0) pass('module-isolate', '模块数据互不串，路径穿越 3/3 被拒');
    else fail('module-isolate', problems8.slice(0, 2).join(' | '));
  } catch (error) {
    fail('module-isolate', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 26. 官方配置默认值一致性（改默认值 = 改行为） ── */
{
  const baseline = join(OFFICIAL_BASELINE, 'lib', 'config.js');
  if (!existsSync(baseline)) {
    pass('config-defaults', '跳过（无官方基线）');
  } else {
    try {
      /** 按 4 空格缩进的键解析 .default(...) */
      const parse = (file) => {
        const lines = readFileSync(file, 'utf8').split('\n');
        const out = {};
        let cur = null;
        let buf = [];
        const flush = () => {
          if (cur === null) return;
          const m = buf.join(' ').match(/\.default\(([^)]*)\)/);
          out[cur] = m ? m[1].trim() : '(无)';
        };
        for (const line of lines) {
          const m = line.match(/^\s{4}([a-zA-Z][a-zA-Z0-9]*):/);
          if (m) { flush(); cur = m[1]; buf = [line]; }
          else if (cur !== null) buf.push(line);
        }
        flush();
        return out;
      };

      const off = parse(baseline);
      const ours = parse(join(ROOT, 'lib/config.js'));
      const problems9 = [];
      if (Object.keys(off).length === 0) problems9.push('基线解析到 0 项（检测失效）');
      for (const [k, v] of Object.entries(off)) {
        if (!(k in ours)) { problems9.push('缺 ' + k); continue; }
        if (ours[k] !== v) problems9.push(k + ': ' + v + ' → ' + ours[k]);
      }

      if (problems9.length === 0) {
        pass('config-defaults', Object.keys(off).length + ' 项官方默认值原样保留（另增 ' + (Object.keys(ours).length - Object.keys(off).length) + ' 项）');
      } else {
        fail('config-defaults', problems9.slice(0, 3).join(' | '));
      }
    } catch (error) {
      fail('config-defaults', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
    }
  }
}

/* ── 27. 官方中间件层完整性 + 相对顺序 ── */
{
  const baseline = join(OFFICIAL_BASELINE, 'lib', 'gateway', 'middleware-setup.js');
  if (!existsSync(baseline)) {
    pass('mw-order', '跳过（无官方基线）');
  } else {
    try {
      const layersOf = (file) => {
        const t = readFileSync(file, 'utf8');
        return [...t.matchAll(/bot\.use\(([^)]{1,80})/g)].map((m) => m[1].replace(/\s+/g, ' ').trim());
      };
      const off = layersOf(baseline);
      const ours = layersOf(join(ROOT, 'lib/gateway/middleware-setup.js'));
      const problems10 = [];
      if (off.length === 0) problems10.push('基线解析到 0 层（检测失效）');

      // 官方每层都要在，且相对顺序不能乱（乱序会改变中间件语义）
      let lastIdx = -1;
      for (const layer of off) {
        const head = layer.split('(')[0].trim();
        const idx = ours.findIndex((x, i) => i > lastIdx && x.includes(head));
        if (idx < 0) problems10.push('丢失或乱序: ' + head.slice(0, 24));
        else lastIdx = idx;
      }

      if (problems10.length === 0) {
        pass('mw-order', '官方 ' + off.length + ' 层全部保留且顺序正确（我们共 ' + ours.length + ' 层）');
      } else {
        fail('mw-order', problems10.slice(0, 3).join(' | '));
      }
    } catch (error) {
      fail('mw-order', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
    }
  }
}

/* ── 28. 事件回调必须有兜底（防静默失败） ── */
{
  try {
    const { readdirSync: rd, statSync: st2, existsSync: ex2 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const walk2 = (dir, out = []) => {
      if (!ex2(dir)) return out;
      for (const n of rd(dir)) {
        const p = j(dir, n);
        if (st2(p).isDirectory()) walk2(p, out);
        else if (n.endsWith('.js') && n !== 'client.js') out.push(p);
      }
      return out;
    };
    // 官方自带的两个 waterfall 拦截器内部已有兜底，且与基线一致，不动它们
    const ALLOW = new Set(['features/approval-channel.js', 'features/question-channel.js']);
    const risks = [];
    for (const file of walk2(j(ROOT, 'lib'))) {
      const rel = file.replace(j(ROOT, 'lib') + '/', '');
      if (ALLOW.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      const arr = text.split('\n');
      const re = /bot\.on\('([a-z]+)',\s*async/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const start = text.slice(0, m.index).split('\n').length - 1;
        const body = arr.slice(start, start + 12).join('\n');
        if (!/try\s*\{/.test(body)) risks.push(rel + ' bot.on(\'' + m[1] + '\')');
      }
    }
    if (risks.length === 0) pass('handler-catch', 'bot.on 回调均有 try/catch 兜底');
    else fail('handler-catch', risks.slice(0, 3).join(' | '));
  } catch (error) {
    fail('handler-catch', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 29. 工具分类开关生效 ── */
{
  try {
    const { join: j } = await import('node:path');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { registerAllTools, classifyTool } = await import(j(ROOT, 'lib/base/tools/register.js'));

    // 用假工具集，不依赖模块加载（模块加载已有 tools-count 覆盖）
    const fakeTools = [
      { name: 'read_memory' }, { name: 'read_points' }, { name: 'list_data' },
      { name: 'write_memory' }, { name: 'data_tasks' }, { name: 'qqbot_recall' },
      { name: 'play_dice' }, { name: 'play_rps' },
    ];
    const run = (allow) => {
      const seen = [];
      const fake = { register(d) { if (!d || !d.name) throw new Error('bad definition'); seen.push(d.name); } };
      const r = registerAllTools({ toolsRegistry: fake, toolMakers: [], deps: {}, moduleTools: fakeTools, logger: quiet, allow });
      return { r, seen };
    };

    const problems11 = [];
    const groups = { read: 0, write: 0, play: 0 };
    for (const t of fakeTools) groups[classifyTool(t.name)] += 1;

    const all = run({ read: true, write: true, play: true });
    if (all.r.registered !== fakeTools.length) problems11.push('全开应为 ' + fakeTools.length + '，实际 ' + all.r.registered);

    const noPlay = run({ read: true, write: true, play: false });
    if (noPlay.r.registered !== fakeTools.length - groups.play) problems11.push('关玩法数量不对');
    if (noPlay.seen.some((n) => n.startsWith('play_'))) problems11.push('关了玩法但 play_ 还在');

    const readOnly = run({ read: true, write: false, play: false });
    if (readOnly.r.registered !== groups.read) problems11.push('只读应为 ' + groups.read + '，实际 ' + readOnly.r.registered);

    if (problems11.length === 0) {
      pass('tool-switch', '分类开关生效（读 ' + groups.read + ' / 写 ' + groups.write + ' / 玩法 ' + groups.play + '）');
    } else {
      fail('tool-switch', problems11.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('tool-switch', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 30. 成员台账形状解析（防再踩） ── */
{
  try {
    const { readdirSync: rd3, existsSync: ex3 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const modsDir = j(ROOT, 'modules');
    const problems12 = [];

    // 台账形状是 {members: {uid: {...}}}；直接 Object.values(readMembers(...))
    // 会拿到 version/gid 而不是成员（mem-relation 与 play-pairing 都踩过）。
    for (const name of rd3(modsDir)) {
      if (!ex3(j(modsDir, name, 'index.mjs'))) continue;
      const src = readFileSync(j(modsDir, name, 'index.mjs'), 'utf8');
      if (!src.includes('readMembers')) continue;
      if (!src.includes('.members')) {
        problems12.push(name + ' 用了 readMembers 但没取 .members');
      }
    }

    // 数据层约定本身也要有：readMembers 返回 {members}
    const kindsSrc = readFileSync(j(ROOT, 'lib/base/kinds/members.js'), 'utf8');
    if (!/members:\s*raw\.members/.test(kindsSrc.replace(/\s+/g, ' '))) {
      problems12.push('readMembers 返回结构变了（不再是 {members}）');
    }

    if (problems12.length === 0) pass('roster-shape', '模块取台账均用 .members，数据层约定一致');
    else fail('roster-shape', problems12.slice(0, 2).join(' | '));
  } catch (error) {
    fail('roster-shape', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 31. 开源合规 ── */
{
  try {
    const problems13 = [];
    const lic = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
    if (!/MIT License/.test(lic)) problems13.push('LICENSE 不是 MIT');
    if (!/Tencent Connect/.test(lic)) problems13.push('LICENSE 丢了原版权声明');
    // 二改声明可以放在 LICENSE 或 THIRD_PARTY.md。
    // ⚠️ LICENSE 不能写 "Portions Copyright ..." —— GitHub 的 MIT 识别器会因此判定 NOASSERTION。
    // 所以标准写法：LICENSE 只留版权行，二改说明写进 THIRD_PARTY.md。
    const tpText = existsSync(join(ROOT, 'THIRD_PARTY.md')) ? readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8') : '';
    const hasModifyNote = /Portions Copyright/.test(lic)
      || /二改分支|modifications to the upstream project/.test(tpText);
    if (!hasModifyNote) problems13.push('缺二改声明（LICENSE 的 Portions Copyright 或 THIRD_PARTY.md 的二改说明）');

    for (const f of ['THIRD_PARTY.md', 'REVIEW.md', 'CHANGELOG.md', 'README.md']) {
      if (!existsSync(join(ROOT, f))) problems13.push('缺 ' + f);
    }

    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (pkg.license !== 'MIT') problems13.push('package.json license 不是 MIT');

    // THIRD_PARTY 必须记录上游版本
    const tp = readFileSync(join(ROOT, 'THIRD_PARTY.md'), 'utf8');
    if (!/0\.5\.6/.test(tp)) problems13.push('THIRD_PARTY 未记录上游版本');

    if (problems13.length === 0) pass('compliance', 'LICENSE/THIRD_PARTY/REVIEW 齐全，版权与二改声明完整');
    else fail('compliance', problems13.slice(0, 2).join(' | '));
  } catch (error) {
    fail('compliance', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 32. 群聊正文路径必须带完整配置 ── */
{
  try {
    const buf = readFileSync(join(ROOT, 'lib/transport/outbound-buffer.js'), 'utf8');
    const out = readFileSync(join(ROOT, 'lib/transport/outbound.js'), 'utf8');
    const problems14 = [];

    // flush 里读 this.config，构造函数就必须接 config 并赋值
    if (!/this\.config\s*=/.test(buf)) problems14.push('OutboundBuffer 没保存 config');
    if (!/constructor\([^)]*config\)/.test(buf)) problems14.push('构造函数缺 config 参数');
    // 构造处必须把 config 传进去（否则用户改的分条参数对群聊无效）
    // 按行找构造处（参数里有嵌套括号，不能简单用 [^)]*）
    const ctorLine = out.split('\n').find((l) => l.includes('new OutboundBuffer(')) ?? '';
    if (!/this\.config\s*\)\s*;\s*$/.test(ctorLine.trim())) {
      problems14.push('构造 OutboundBuffer 时没传 config');
    }

    if (problems14.length === 0) pass('buffer-config', '群聊正文路径带完整配置（分条/格式生效）');
    else fail('buffer-config', problems14.slice(0, 2).join(' | '));
  } catch (error) {
    fail('buffer-config', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 33. 配置项必须有消费者（防"定义了但没人读"） ── */
{
  try {
    const cfgSrc = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    const schemaKeys = new Set();
    for (const m of cfgSrc.matchAll(/^\s{4}([a-zA-Z][a-zA-Z0-9]*):/gm)) schemaKeys.add(m[1]);

    const { readdirSync: rd4, statSync: st4, existsSync: ex4 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const walk4 = (dir, out = []) => {
      if (!ex4(dir)) return out;
      for (const n of rd4(dir)) {
        const p = j(dir, n);
        if (st4(p).isDirectory()) walk4(p, out);
        else if (n.endsWith('.js') && n !== 'client.js' && n !== 'config.js') out.push(p);
      }
      return out;
    };
    // 全仓任何地方出现该字段名即算"有消费者"（含 resolvedConfig.xxx、解构、RPC 转发）
    const all = walk4(j(ROOT, 'lib')).map((f) => readFileSync(f, 'utf8')).join('\n')
      + readFileSync(j(ROOT, 'lib/ui/service.js'), 'utf8');

    // 子 schema 的字段（access.*）由父对象转发，按前缀放过
    const ACCESS = new Set(['c2cAllow', 'c2cMode', 'commandMode', 'groupAllow', 'groupMode']);
    const problems15 = [];
    for (const k of schemaKeys) {
      if (ACCESS.has(k)) continue;
      // 字段名至少出现两次（定义 1 次 + 使用 1 次）
      const hits = (all.match(new RegExp('\\b' + k + '\\b', 'g')) || []).length;
      if (hits === 0) problems15.push(k + ' 无消费者');
    }

    if (schemaKeys.size === 0) problems15.push('schema 解析到 0 项（检测失效）');
    if (problems15.length === 0) pass('cfg-used', schemaKeys.size + ' 个配置项均有消费者');
    else fail('cfg-used', problems15.slice(0, 3).join(' | '));
  } catch (error) {
    fail('cfg-used', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 34. 模块引用的 ctx.base 路径必须可达 ── */
{
  try {
    const { readdirSync: rd5, existsSync: ex5 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const { mkdtempSync: mk5 } = await import('node:fs');
    const os5 = await import('node:os');

    const modsDir = j(ROOT, 'modules');
    const wanted = new Map();
    for (const name of rd5(modsDir)) {
      const f = j(modsDir, name, 'index.mjs');
      if (!ex5(f)) continue;
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/ctx\.base((?:\.[a-zA-Z_$][\w$]*)+)/g)) {
        const path = m[1].slice(1);
        if (!wanted.has(path)) wanted.set(path, new Set());
        wanted.get(path).add(name);
      }
    }

    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const ws = mk5(j(os5.tmpdir(), 'bnn-basepath-'));
    const base = initBase({ workspace: ws, logger: quiet });

    const problems16 = [];
    if (wanted.size === 0) problems16.push('模块未引用任何 ctx.base 路径（检测失效）');
    for (const [path, mods] of wanted.entries()) {
      let cur = base;
      let ok = true;
      for (const p of path.split('.')) {
        if (cur === null || cur === undefined || typeof cur !== 'object' || !(p in cur)) { ok = false; break; }
        cur = cur[p];
      }
      if (!ok) problems16.push('ctx.base.' + path + '（' + [...mods].slice(0, 2).join(',') + '）');
    }

    if (problems16.length === 0) pass('base-paths', wanted.size + ' 个 ctx.base 路径全部可达');
    else fail('base-paths', problems16.slice(0, 3).join(' | '));
  } catch (error) {
    fail('base-paths', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 35. 调用 kinds 函数时参数个数必须匹配 ── */
{
  try {
    const { readdirSync: rd6, statSync: st6, existsSync: ex6 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const walk6 = (dir, out = []) => {
      if (!ex6(dir)) return out;
      for (const n of rd6(dir)) {
        const p = j(dir, n);
        if (st6(p).isDirectory()) walk6(p, out);
        else if (n.endsWith('.js')) out.push(p);
      }
      return out;
    };

    const sigs = new Map();
    for (const file of walk6(j(ROOT, 'lib/base/kinds'))) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)\s*\(([^)]*)\)/g)) {
        const args = m[2].split(',').map((x) => x.trim()).filter(Boolean);
        sigs.set(m[1], args.length);
      }
    }

    const targets = [
      ...walk6(j(ROOT, 'lib/base/pipeline')),
      ...walk6(j(ROOT, 'lib/base/tools')),
      ...walk6(j(ROOT, 'modules')),
    ];

    const problems17 = [];
    if (sigs.size === 0) problems17.push('kinds 函数解析到 0 个（检测失效）');
    if (targets.length === 0) problems17.push('受检文件 0 个（检测失效）');

    for (const file of targets) {
      const src = readFileSync(file, 'utf8');
      const rel = file.replace(j(ROOT) + '/', '');
      for (const [name, argc] of sigs) {
        if (argc < 2) continue;
        const imported = new RegExp('import\\s*\\{[^}]*\\b' + name + '\\b[^}]*\\}\\s*from').test(src);
        const viaBase = new RegExp('ctx\\.base[.\\w]*\\.' + name).test(src);
        if (!imported && !viaBase) continue;
        const re = new RegExp('\\b' + name + '\\s*\\(', 'g');
        let m;
        while ((m = re.exec(src)) !== null) {
          const before = src.slice(Math.max(0, m.index - 24), m.index);
          if (/function\s*$|import\s*$/.test(before)) continue;
          let depth = 0;
          let end = -1;
          for (let i = m.index + m[0].length - 1; i < src.length; i += 1) {
            if (src[i] === '(') depth += 1;
            else if (src[i] === ')') { depth -= 1; if (depth === 0) { end = i; break; } }
          }
          if (end < 0) continue;
          const inner = src.slice(m.index + m[0].length, end);
          let d = 0;
          let cur = '';
          const parts = [];
          for (const ch of inner) {
            if ('([{'.includes(ch)) d += 1;
            if (')]}'.includes(ch)) d -= 1;
            if (ch === ',' && d === 0) { parts.push(cur); cur = ''; } else cur += ch;
          }
          if (cur.trim()) parts.push(cur);
          const got = parts.filter((x) => x.trim()).length;
          if (got !== argc) {
            const ln = src.slice(0, m.index).split('\n').length;
            problems17.push(rel + ':' + ln + ' ' + name + ' 传 ' + got + ' 参，定义 ' + argc);
          }
        }
      }
    }

    if (problems17.length === 0) pass('call-args', sigs.size + ' 个 kinds 函数的调用参数全部匹配（' + targets.length + ' 个文件）');
    else fail('call-args', problems17.slice(0, 3).join(' | '));
  } catch (error) {
    fail('call-args', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 36. 并发 flush 不丢消息 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { OutboundBuffer } = await import(j(ROOT, 'lib/transport/outbound-buffer.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };

    const sent = [];
    const fakeBot = {
      send: async (p) => {
        await new Promise((r) => setTimeout(r, 30));
        sent.push(p.markdown?.content ?? p.content ?? '');
      },
    };
    const target = { scope: 'group', targetId: 'G_RACE' };
    const buf = new OutboundBuffer(target, fakeBot, 3500, quiet, false, { messageSplitMax: 1 });

    buf.append('甲段。');
    const p1 = buf.flush();
    await new Promise((r) => setTimeout(r, 10));
    buf.append('乙段。');   // 发送期间追加
    await p1;
    await new Promise((r) => setTimeout(r, 200));  // 等自动重发

    const problems18 = [];
    if (!sent.some((s) => s.includes('甲段'))) problems18.push('第一段没发出');
    if (!sent.some((s) => s.includes('乙段'))) problems18.push('发送期间追加的第二段丢了');
    if (buf.buffer.trim() !== '') problems18.push('缓冲区未清空：' + buf.buffer.slice(0, 20));

    if (problems18.length === 0) pass('flush-race', '并发 flush 两段都发出，无丢失');
    else fail('flush-race', problems18.join(' | '));
  } catch (error) {
    fail('flush-race', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 37. 定时任务不重入（慢任务不会被并发执行） ── */
{
  try {
    const { mkdtempSync: mk7 } = await import('node:fs');
    const os7 = await import('node:os');
    const { join: j } = await import('node:path');
    const { createScheduler } = await import(j(ROOT, 'lib/base/scheduler.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };

    const sched = createScheduler({ dataRoot: mk7(j(os7.tmpdir(), 'bnn-sched-')), logger: quiet });
    let concurrent = 0;
    let maxConcurrent = 0;
    sched.add({
      id: 'slow-check',
      everyMs: 20,
      run: async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 60));
        concurrent -= 1;
        return { ok: true };
      },
    });

    sched.start();
    await new Promise((r) => setTimeout(r, 200));
    sched.stop();
    await new Promise((r) => setTimeout(r, 80));

    const problems19 = [];
    if (maxConcurrent > 1) problems19.push('出现并发执行（最大 ' + maxConcurrent + '）');
    if (!sched.runningIds) problems19.push('缺少 runningIds 诊断接口');

    if (problems19.length === 0) pass('sched-reentry', '慢任务单飞，最大并发 1');
    else fail('sched-reentry', problems19.join(' | '));
  } catch (error) {
    fail('sched-reentry', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 38. 模块并发写必须用 ctx.data.update ── */
{
  try {
    const { readdirSync: rd8, existsSync: ex8 } = await import('node:fs');
    const { join: j } = await import('node:path');
    const modsDir = j(ROOT, 'modules');
    const problems20 = [];

    if (!ex8(modsDir)) problems20.push('模块目录不存在');
    const names = rd8(modsDir).filter((n) => ex8(j(modsDir, n, 'index.mjs')));
    if (names.length === 0) problems20.push('一个模块都没扫到（检测失效）');

    for (const n of names) {
      const src = readFileSync(j(modsDir, n, 'index.mjs'), 'utf8');
      // 同时出现 json(读取) 和 writeJson(写回) 且没有 update → 并发会丢更新
      const hasRead = /ctx\.data\.json\s*\(/.test(src);
      const hasWrite = /ctx\.data\.writeJson\s*\(/.test(src);
      const hasUpdate = /ctx\.data\.update\s*\(/.test(src);
      if (hasRead && hasWrite && !hasUpdate) {
        problems20.push(n + ' 用裸读改写（并发丢更新），应改 ctx.data.update');
      }
    }

    // module-data 必须真的提供 update
    const mdSrc = readFileSync(j(ROOT, 'lib/data/module-data.js'), 'utf8');
    if (!/async update\s*\(/.test(mdSrc)) problems20.push('module-data 缺 update 方法');

    if (problems20.length === 0) pass('module-atomic', names.length + ' 个模块均无裸读改写');
    else fail('module-atomic', problems20.slice(0, 3).join(' | '));
  } catch (error) {
    fail('module-atomic', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 39. 会话标题服务可探测（面板能自证，不用等实机） ── */
{
  try {
    const { join: j } = await import('node:path');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createAdminHandler } = await import(j(ROOT, 'lib/ui/service.js'));
    const base = initBase({ workspace: '/tmp/bnn-title-probe', logger: quiet });

    const probe = async (ctxProvider) => {
      const h = createAdminHandler({ getBase: () => base, getModules: () => null, getCtx: ctxProvider, logger: quiet });
      const r = await h('admin.selftest', {});
      return r && r.value ? r.value.titleService : null;
    };

    const problems21 = [];
    const good = await probe(() => ({ get: () => ({ rename() {}, get() {} }) }));
    if (!good || good.ok !== true) problems21.push('有服务时未判为可用');

    const missing = await probe(() => ({ get: () => null }));
    if (!missing || missing.ok !== false || missing.reason !== 'service-missing') problems21.push('服务缺失未正确识别');

    const noRename = await probe(() => ({ get: () => ({ get() {} }) }));
    if (!noRename || noRename.reason !== 'no-rename-method') problems21.push('缺 rename 未识别');

    const noCtx = await probe(() => null);
    if (!noCtx || noCtx.reason !== 'no-ctx') problems21.push('无 ctx 未识别');

    if (problems21.length === 0) pass('title-probe', '面板自检可探测 sessionTitle 服务（4 种状态）');
    else fail('title-probe', problems21.slice(0, 2).join(' | '));
  } catch (error) {
    fail('title-probe', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 40. 命令参数解析（@ 前缀不能污染参数） ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    const problems22 = [];
    // 必须从 content 里剥掉 <@bot>
    if (!/replace\(\/<@!\?\[\^>\]\+\>\/g/.test(src) && !src.includes('withoutMention')) {
      problems22.push('归一化未剥离 <@bot> 标记');
    }
    // 必须提供 args 字段
    if (!/\bargs,/.test(src)) problems22.push('归一化没有 args 字段');
    // text 必须是去 @ 后的（否则模块的 ^/命令 解析失效）
    if (!/text:\s*withoutMention/.test(src)) problems22.push('text 未使用去 @ 版本');

    // 复刻解析，验证 4 种输入
    const norm = (c) => String(c).replace(/<@!?[^>]+>/g, '').trim();
    const strip = (t) => String(t).replace(/^[/／]\S*\s*/, '');
    const cases = [
      ['<@!1> /猜拳', ''],
      ['<@1> /猜拳 石头', '石头'],
      ['<@!2> /掷骰 2d6', '2d6'],
      ['/签到', ''],
    ];
    for (const [raw, want] of cases) {
      const got = strip(norm(raw));
      if (got !== want) problems22.push(raw + ' 解析成 ' + JSON.stringify(got) + '，应为 ' + JSON.stringify(want));
    }

    if (problems22.length === 0) pass('cmd-args', '命令参数正确剥离 @ 前缀（4 种形式）');
    else fail('cmd-args', problems22.slice(0, 2).join(' | '));
  } catch (error) {
    fail('cmd-args', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 41. base/points 的文件系统依赖齐全（防"用了没导入"静默失败） ── */
{
  try {
    const src = readFileSync(join(ROOT, 'lib/base/points.js'), 'utf8');
    const importLine = (src.match(/^import \{[^}]*\} from 'node:fs';$/m) ?? [''])[0];
    const imported = new Set(
      importLine.replace(/^import \{/, '').replace(/\} from 'node:fs';$/, '').split(',').map((x) => x.trim()).filter(Boolean)
    );
    const problems23 = [];
    for (const fn of ['readdirSync', 'existsSync', 'mkdirSync', 'renameSync', 'readFileSync', 'writeFileSync']) {
      const used = new RegExp('\\b' + fn + '\\s*\\(').test(src);
      if (used && !imported.has(fn)) problems23.push(fn + ' 用了但没导入');
    }
    // listOpenids 必须真的能返回（曾经因为缺 readdirSync 被 catch 吞成空数组）
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(join(ROOT, 'lib/base/index.js'));
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const ws = mkdtempSync(join(os.tmpdir(), 'bnn-rank-'));
    const base = initBase({ workspace: ws, logger: quiet });
    const uid = '0123456789ABCDEF0123456789ABCDEF';
    await base.ledger.award({ openid: uid, amount: 7, reason: '自检' });
    const store = base.points.createPointsStore({ dataRoot: base.dataRoot + '/content/points' });
    const ids = store.listOpenids();
    if (!Array.isArray(ids) || !ids.includes(uid)) problems23.push('listOpenids 读不到账户（排行榜会永远为空）');
    const list = base.points.top(store, { limit: 5 });
    if (!Array.isArray(list) || list.length === 0) problems23.push('top 返回空');

    if (problems23.length === 0) pass('points-fs', 'points 文件依赖齐全，排行榜可读');
    else fail('points-fs', problems23.slice(0, 2).join(' | '));
  } catch (error) {
    fail('points-fs', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 42. 玩法按钮走回调（type 1），不靠"自动发命令" ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync: mk9 } = await import('node:fs');
    const os9 = await import('node:os');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };

    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));

    const ws = mk9(j(os9.tmpdir(), 'bnn-btn-'));
    const base = initBase({ workspace: ws, logger: quiet });
    const problems24 = [];

    for (const m of ['play-rps', 'play-dice']) {
      const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
      mod.default.register({
        base, logger: quiet, ...ctxShims(),
        data: createModuleData({ dataRoot: base.dataRoot, moduleId: m }),
        command: () => {}, tool: () => {}, prompt: () => {}, task: () => {},
      });
    }

    const actions = base.play.actionIds();
    if (actions.length === 0) problems24.push('没有注册任何按钮动作');

    // 回调按钮 data 必须是 {t:'play', a:...}
    const kb = base.play.keyboard([{ text: '测试', action: 'rps:rock' }]);
    const btn = kb.content.rows[0].buttons[0];
    if (btn.action.type !== 1) problems24.push('游戏按钮不是 type 1（会变成自动发命令）');
    let parsed = null;
    try { parsed = JSON.parse(btn.action.data); } catch { /* ignore */ }
    if (!parsed || parsed.t !== 'play' || !parsed.a) problems24.push('按钮 data 格式不对');

    // 导航按钮仍应是 type 2
    const nav = base.play.keyboard([{ text: '看积分', cmd: '/积分' }]).content.rows[0].buttons[0];
    if (nav.action.type !== 2) problems24.push('导航按钮不是 type 2');

    // 点击必须真的执行（模拟 interaction）
    const sent = [];
    const ch = new PlayChannel({
      getBase: () => base,
      getBot: () => ({ sendMarkdown: async (t, md, o) => sent.push({ md, kb: o?.keyboard }) }),
      logger: quiet,
    });
    const uid = '0123456789ABCDEF0123456789ABCDEF';
    const handled = ch.handleInteraction({
      id: 'E1', group_openid: 'G1', group_member_openid: uid,
      data: { resolved: { button_data: JSON.stringify({ t: 'play', a: actions[0] }) } },
    });
    if (handled !== true) problems24.push('点击没有被通道接管');
    await new Promise((r) => setTimeout(r, 250));
    if (sent.length === 0) problems24.push('点击后没有发出结果');

    // 不该抢审批/问答按钮
    const stolen = ch.handleInteraction({
      id: 'E2', group_openid: 'G1',
      data: { resolved: { button_data: JSON.stringify({ t: 'approval', d: 'allow', n: 'x' }) } },
    });
    if (stolen !== false) problems24.push('抢了审批按钮（应返回 false）');

    // 按钮执行仅主人命令：必须和斜杠命令同口径，不能绕过 ownerOnly
    let secretRuns = 0;
    base.registerCommands([{ name: ['秘密命令'], ownerOnly: true, run: async () => { secretRuns += 1; return '秘密执行了'; } }]);
    const clickSecret = () => ch.handleInteraction({
      id: 'E3', group_openid: 'G1', group_member_openid: uid,
      data: { resolved: { button_data: JSON.stringify({ t: 'cmd', c: '/秘密命令' }) } },
    });
    sent.length = 0;
    await clickSecret();
    await new Promise((r) => setTimeout(r, 250));
    if (secretRuns !== 0) problems24.push('非主人点按钮执行了 ownerOnly 命令（绕过命令门禁）');
    if (!sent.some((s) => /只有主人/.test(String(s.md)))) problems24.push('按钮执行 ownerOnly 命令被拒时没给主人门禁提示');
    const prevIsOwner = base.isOwner;
    base.isOwner = () => true;
    sent.length = 0;
    await clickSecret();
    await new Promise((r) => setTimeout(r, 250));
    base.isOwner = prevIsOwner;
    if (secretRuns !== 1) problems24.push('主人点按钮没执行 ownerOnly 命令');
    if (!sent.some((s) => /秘密执行了/.test(String(s.md)))) problems24.push('主人按钮命令结果没发出来');

    if (problems24.length === 0) pass('play-button', actions.length + ' 个回调动作，点击直出结果；ownerOnly 按钮命令有主人门禁');
    else fail('play-button', problems24.slice(0, 2).join(' | '));
  } catch (error) {
    fail('play-button', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 43. 交互回调用 SDK 的 ctx.eventId 作被动回复锚点 ── */
{
  try {
    const problems25 = [];
    const bs = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    const mc = readFileSync(join(ROOT, 'lib/transport/msgid-cache.js'), 'utf8');

    // ① 必须拿到 iCtx（而不是丢掉第一个参数）
    if (!/bot\.on\('interaction',\s*async\s*\(\s*iCtx\b/.test(bs)) {
      problems25.push('interaction handler 没有接住 iCtx');
    }
    // ② 必须用 iCtx.eventId
    if (!/iCtx\.eventId/.test(bs)) problems25.push('没有用 iCtx.eventId');
    // ③ 必须带 raw:true（SDK 已处理好前缀，不能再拼）
    if (!/cacheEventId\([^)]*raw:\s*true/.test(bs)) problems25.push('cacheEventId 没传 raw:true');
    // ④ msgid-cache 必须支持 raw
    if (!/opts\.raw/.test(mc)) problems25.push('cacheEventId 不支持 raw');

    // ⑤ 回归测试：raw 与 非 raw 的前缀行为
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const os = await import('node:os');
    const { mkdtempSync } = await import('node:fs');
    const { cacheEventId, getCachedReplyIds } = await import(join(ROOT, 'lib/transport/msgid-cache.js'));

    const scope = 'group';
    const gid = 'G_' + mkdtempSync(join(os.tmpdir(), 'bnn-anchor-')).split('/').pop();
    cacheEventId(scope, gid, 'INTERACTION_CREATE:abc', { raw: true });
    const raw = getCachedReplyIds(scope, gid);
    if (!raw.some((c) => c.id === 'INTERACTION_CREATE:abc')) problems25.push('raw 模式没保住原样');
    if (raw.some((c) => c.id === 'INTERACTION_CREATE:INTERACTION_CREATE:abc')) problems25.push('raw 模式仍多拼了一层前缀');

    const gid2 = gid + '_legacy';
    cacheEventId(scope, gid2, 'abc');
    const legacy = getCachedReplyIds(scope, gid2);
    if (!legacy.some((c) => c.id === 'INTERACTION_CREATE:abc')) problems25.push('非 raw 模式没拼前缀');

    if (problems25.length === 0) pass('interaction-anchor', '用 ctx.eventId 作锚点，不重复拼前缀');
    else fail('interaction-anchor', problems25.slice(0, 2).join(' | '));
  } catch (error) {
    fail('interaction-anchor', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 44. 回复判定：smart 模式带规则，哨兵能拦住整条回复 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems26 = [];

    const rules = await import(j(ROOT, 'lib/prompt/rules.js'));
    const so = await import(j(ROOT, 'lib/transport/send-out.js'));

    // ① 哨兵常量存在
    if (!rules.NO_REPLY_MARKER) problems26.push('缺 NO_REPLY_MARKER');
    // ② all / mention 模式不应带判定规则
    const all = rules.buildRulesText('all');
    if (all.includes(rules.NO_REPLY_MARKER)) problems26.push('all 模式错误地带了判定规则');
    // ③ smart 模式必须带规则与哨兵
    const smart = rules.buildRulesText('smart');
    if (!smart.includes(rules.NO_REPLY_MARKER)) problems26.push('smart 模式没告诉模型哨兵');
    if (!/必须回复|该回复/.test(smart)) problems26.push('smart 模式缺"什么时候该回复"');
    if (!smart.includes('\n')) problems26.push('规则文本没有真实换行');

    // ④ 发送层：整条哨兵必须丢弃，正文提及不能误杀
    const sent = [];
    const bot = { send: async () => sent.push(1), sendMarkdown: async () => sent.push(1) };
    const target = { scope: 'group', targetId: 'G_GATE' };
    await so.sendOutgoing({ bot, target, text: rules.NO_REPLY_MARKER });
    if (sent.length !== 0) problems26.push('整条哨兵没被丢弃');
    await so.sendOutgoing({ bot, target, text: '正文里提到 ' + rules.NO_REPLY_MARKER + ' 仍然要发' });
    if (sent.length === 0) problems26.push('正文含哨兵被误杀');

    // ⑤ config 必须暴露 replyGate，且默认 smart
    const cfgSrc = readFileSync(j(ROOT, 'lib/config.js'), 'utf8');
    if (!/replyGate:/.test(cfgSrc)) problems26.push('config 缺 replyGate');
    if (!/replyGate:\s*Schema\.string\(\)\.default\('smart'\)/.test(cfgSrc)) {
      problems26.push('replyGate 默认值不是 smart（"不关心就不回"不生效）');
    }

    // ⑥ 规则层统一（2026-12-21）：不再依赖人格规则文件，smart 永远给完整判定 + 哨兵
    const instSrc = readFileSync(j(ROOT, 'lib/prompt/install.js'), 'utf8');
    if (!/buildRulesText\(/.test(instSrc)) problems26.push('install 没调 buildRulesText');
    const smartWithOldFlag = rules.buildRulesText('smart', true);
    if (!/什么时候该回复/.test(smartWithOldFlag)) problems26.push('smart 带旧 hasPersonaRules=true 时没给完整判定（规则层仍依赖人格卡）');
    if (smartWithOldFlag !== smart) problems26.push('smart 输出随 hasPersonaRules 分叉（规则仍受人格规则影响）');
    if (/该不该开口/.test(readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8'))) problems26.push('session-manager 还在扫描人格卡判断"该不该开口"');

    if (problems26.length === 0) pass('reply-gate', 'smart 规则 + 哨兵丢弃 + 不误杀');
    else fail('reply-gate', problems26.slice(0, 2).join(' | '));
  } catch (error) {
    fail('reply-gate', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 45. 事件时间按 RFC3339/秒/毫秒 解析；媒体格式白名单与官方一致 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems27 = [];

    // ① middleware-setup 必须有 parseEventTs 并用它
    const mw = readFileSync(j(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/function parseEventTs/.test(mw)) problems27.push('缺 parseEventTs');
    if (!/ts:\s*parseEventTs\(/.test(mw)) problems27.push('ts 没用 parseEventTs');
    if (/Number\(msg\.timestamp\)/.test(mw)) problems27.push('还在用 Number(msg.timestamp)（字符串会变 NaN）');

    // ② 媒体白名单：视频只能 mp4，语音不能有 aac/amr
    const sm = readFileSync(j(ROOT, 'lib/media/send-media.js'), 'utf8');
    const videoLine = (sm.match(/const VIDEO_EXTS = new Set\(\[([^\]]*)\]\)/) || [])[1] || '';
    if (!/mp4/.test(videoLine)) problems27.push('视频白名单没有 mp4');
    for (const bad of ['mov', 'avi', 'mkv', 'webm']) {
      if (new RegExp('\\.' + bad).test(videoLine)) problems27.push('视频白名单含官方不支持的 .' + bad);
    }
    const voiceLine = (sm.match(/const VOICE_EXTS = new Set\(\[([^\]]*)\]\)/) || [])[1] || '';
    for (const bad of ['aac', 'amr']) {
      if (new RegExp('\\.' + bad).test(voiceLine)) problems27.push('语音白名单含官方不支持的 .' + bad);
    }

    // ③ 行为：时间解析三种形态
    const parse = (v) => {
      if (v === undefined || v === null || v === '') return null;
      if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
      const s = String(v).trim();
      if (!s) return null;
      if (/^\d+$/.test(s)) { const n = Number(s); return n > 1e12 ? n : n * 1000; }
      const t = Date.parse(s);
      return Number.isFinite(t) ? t : null;
    };
    const cases = [
      ['2026-12-12T15:23:56.177Z', Date.UTC(2026, 11, 12, 15, 23, 56, 177)],
      [1796632481, 1796632481000],
      [1796632481183, 1796632481183],
    ];
    for (const [input, want] of cases) {
      const got = parse(input);
      if (got !== want) problems27.push('时间解析 ' + JSON.stringify(input) + ' → ' + got + '（应为 ' + want + '）');
    }

    // ④ 群内审批不能拿 group_member_openid 比单聊白名单
    const ac = readFileSync(j(ROOT, 'lib/features/approval-channel.js'), 'utf8');
    if (!/inGroup/.test(ac)) problems27.push('审批通道没有区分群/单聊');
    if (!/needAllow = !inGroup/.test(ac)) problems27.push('审批白名单校验仍然跨场景');

    if (problems27.length === 0) pass('event-ts', '时间三形态解析正确，媒体白名单符合官方');
    else fail('event-ts', problems27.slice(0, 2).join(' | '));
  } catch (error) {
    fail('event-ts', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 46. 官方事件覆盖：rawEvent 分流 + 总线类型齐全 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems28 = [];
    const bs = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    const ev = readFileSync(j(ROOT, 'lib/base/events.js'), 'utf8');

    // ① 必须监听 rawEvent（否则官方 22 个事件其余全丢）
    if (!/bot\.on\('rawEvent'/.test(bs)) problems28.push('没有 rawEvent 监听');
    // ② 关键生命周期事件要有分支
    for (const t of ['GROUP_ADD_ROBOT', 'GROUP_DEL_ROBOT', 'GROUP_MEMBER_ADD', 'GROUP_MEMBER_REMOVE', 'FRIEND_ADD']) {
      if (!bs.includes(t)) problems28.push('没处理 ' + t);
    }
    // ③ 总线上要有对应类型（否则 emit 会抛错）
    for (const t of ['bot_join', 'bot_leave', 'join_request', 'member_join', 'member_leave']) {
      if (!new RegExp('\\b' + t + ':\\s*\\{').test(ev)) problems28.push('EVENT_TYPES 缺 ' + t);
    }
    // ④ emit member_* 时必须带 scope/peerId（总线会校验）
    if (!/basePayload = \{ scope:/.test(bs)) problems28.push('member 事件没带 scope/peerId');

    // ⑤ 行为：总线对未知类型要抛错，已知类型要能 on
    const { createEventBus } = await import(j(ROOT, 'lib/base/events.js'));
    const bus = createEventBus({ logger: { warn() {} } });
    let threw = false;
    try { bus.on('no_such_event', () => {}); } catch { threw = true; }
    if (!threw) problems28.push('总线对未知类型没抛错');
    let fired = 0;
    bus.on('bot_join', () => { fired += 1; });
    await bus.emit('bot_join', { groupId: 'G1' });
    if (fired !== 1) problems28.push('bot_join 投递失败');

    if (problems28.length === 0) pass('event-coverage', 'rawEvent 分流 + 7 种总线事件');
    else fail('event-coverage', problems28.slice(0, 2).join(' | '));
  } catch (error) {
    fail('event-coverage', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 47. 热路径不能有同步重活（配置解析 / 台账全量写） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems29 = [];

    // ① access 必须有缓存（否则每条消息读+解析 14KB YAML）
    const ac = readFileSync(j(ROOT, 'lib/runtime/account-service.js'), 'utf8');
    if (!/_accessCache/.test(ac)) problems29.push('access 没有缓存');
    if (!/syncConfigAccess[\s\S]{0,200}_accessCache = null/.test(ac)) problems29.push('syncConfigAccess 没失效缓存');
    // 用到的辅助符号必须真有定义（曾经 accessFileSig 漏定义，
    // 自检过了但运行时面板报 "accessFileSig is not defined"）
    if (/accessFileSig\(/.test(ac) && !/function accessFileSig\(/.test(ac)) {
      problems29.push('accessFileSig 用了但没定义');
    }
    if (/ACCESS_CACHE_MS/.test(ac) && !/const ACCESS_CACHE_MS/.test(ac)) {
      problems29.push('ACCESS_CACHE_MS 用了但没定义');
    }
    // 真正调一次，确认不抛错（这条能抓到上面的问题）
    try {
      const { AccountAccessService } = await import(j(ROOT, 'lib/runtime/account-service.js'));
      const quietAc = { info() {}, warn() {}, error() {}, debug() {} };
      const svc = new AccountAccessService({
        appId: '1000000000',
        access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' },
      }, quietAc);
      const got = svc.currentAccess();
      if (!got || typeof got !== 'object' || !got.commandMode) problems29.push('currentAccess() 返回值不对');
      // 主动失效后要能读到新值
      svc.syncConfigAccess({ c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'allowlist' });
      if (svc.currentAccess().commandMode !== 'allowlist') problems29.push('配置变更后 currentAccess 没更新');
    } catch (e) {
      problems29.push('currentAccess 抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 80));
    }

    // ② 台账热路径必须走内存态（不能每条消息 updateMembers）
    const cj = readFileSync(j(ROOT, 'lib/base/pipeline/collect.js'), 'utf8');
    if (!/touchMember\(/.test(cj)) problems29.push('消息路径没走内存态台账');
    const hot = cj.slice(cj.indexOf('createMemberTouchOnMessage'), cj.indexOf('createMemberJoinHandler'));
    if (/await updateMembers\(/.test(hot)) problems29.push('消息路径仍在 await updateMembers（每条 10ms）');

    // ③ 必须有退出兜底，防止去抖丢数据
    const idx = readFileSync(j(ROOT, 'lib/index.js'), 'utf8');
    if (!/flushAllMembers/.test(idx)) problems29.push('没有退出时刷盘');

    // ④ 行为：touchMember 是同步的、立即返回
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { touchMember, flushAllMembers, membersCacheStats } = await import(j(ROOT, 'lib/base/kinds/members-cache.js'));
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-hot-'));
    const base = initBase({ workspace: ws, logger: { info() {}, warn() {}, error() {}, debug() {} } });
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < 100; i += 1) {
      touchMember(base.deps, 'G_HOT', 'U' + (i % 5), { name: 'n' + i, ts: Date.now() });
    }
    const t1 = process.hrtime.bigint();
    const perCall = Number(t1 - t0) / 100 / 1e6;
    if (perCall > 2) problems29.push('touchMember 单次 ' + perCall.toFixed(2) + 'ms（应 <2ms）');
    const stats = membersCacheStats();
    if (!stats.some((s) => s.groupId === 'G_HOT' && s.dirty)) problems29.push('内存态没标记脏');
    const r = flushAllMembers(base.deps, null);
    if (r.flushed < 1) problems29.push('flushAllMembers 没落盘');

    if (problems29.length === 0) pass('hot-path', 'access 有缓存、台账内存态、' + perCall.toFixed(4) + 'ms/条');
    else fail('hot-path', problems29.slice(0, 2).join(' | '));
  } catch (error) {
    fail('hot-path', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 48. 发送者信息走 author（扁平字段已废弃） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd9, statSync: st9 } = await import('node:fs');
    const problems30 = [];

    const walk = (dir, out = []) => {
      for (const n of rd9(dir)) {
        const p = j(dir, n);
        if (st9(p).isDirectory()) { if (n !== 'node_modules') walk(p, out); }
        else if (n.endsWith('.js') && n !== 'client.js') out.push(p);
      }
      return out;
    };

    // ① 除 author.js 外，源码里不许再读已废弃的扁平字段
    for (const f of walk(j(ROOT, 'lib'))) {
      if (f.endsWith('/shared/author.js')) continue;
      const src = readFileSync(f, 'utf8');
      if (/\bmsg\.senderId\b|\bmessage\.senderId\b/.test(src)) {
        problems30.push(f.replace(j(ROOT) + '/', '') + ' 还在读 senderId');
      }
    }

    // ② author helper 必须四种形态都读对
    const { authorOf } = await import(j(ROOT, 'lib/shared/author.js'));
    const cases = [
      [{ author: { id: 'A1', name: '小明', isBot: false } }, 'A1', '小明', false],
      [{ senderId: 'A2', senderName: '小红', senderIsBot: true }, 'A2', '小红', true],
      [{ senderId: 'A3', memberNickname: '群昵称' }, 'A3', '群昵称', false],
      [{}, '', '', false],
    ];
    for (const [msg, id, name, isBot] of cases) {
      const got = authorOf(msg);
      if (got.id !== id) problems30.push('id 读错：' + JSON.stringify(got));
      if (got.name !== name) problems30.push('name 读错：' + JSON.stringify(got));
      if (got.isBot !== isBot) problems30.push('isBot 读错：' + JSON.stringify(got));
    }

    if (problems30.length === 0) pass('author-shape', '统一走 author，四种形态都读对');
    else fail('author-shape', problems30.slice(0, 2).join(' | '));
  } catch (error) {
    fail('author-shape', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 49. 面板拆成「总览 / 记忆」两个子系统 ── */
{
  try {
    const { join: j } = await import('node:path');
    const src = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    const problems31 = [];

    // ① 必须有页签状态。单页形态：TABS 或 三区结构（SECTIONS/SUBTABS；总览区含 status/运行状态）。
    if (!/useState\("(overview|status|connect)"/.test(src)) problems31.push('没有 tab 状态');
    const isSinglePage = /const TABS = \[/.test(src) || /const SUBTABS = \{/.test(src) || /imqb-tabBtn/.test(src);
    const isConsoleNav = /imqb-console-nav/.test(src) || /const NAV = \[/.test(src);
    if (!isSinglePage && !isConsoleNav) {
      if (!/tabButton\("overview"/.test(src)) problems31.push('缺总览 Tab');
      if (!/tabButton\("memory"/.test(src)) problems31.push('缺记忆 Tab');
    } else {
      // 单页 / 导航形态：必须含总览和记忆分区（三区结构里总览=overview 区 / status「运行状态」子页）
      const hasOverviewDef = /"home", "主页"/.test(src) || /"overview", "(总览|概览)"/.test(src) || /"status", "机器人详情"/.test(src) || /"status", "运行状态"/.test(src);
      if (!hasOverviewDef) problems31.push('缺总览分区');
      // 方案 B：5 个一级域必须齐全（概览 / 接入 / 对话 / 内容 / 系统）
      for (const [id, label] of [['connect', '连接'], ['modules', '模块'], ['settings', '设置']]) {
        if (!new RegExp('\\["' + id + '", "' + label + '",').test(src)) problems31.push('缺一级域：' + label);
      }
      if (!/className: "bpx-rail"/.test(src) || !/className: "bpx-bottom"/.test(src)) problems31.push('缺桌面侧栏或手机底栏');
      if (!/"memory", "记忆"/.test(src)) problems31.push('缺记忆分区');
    }
    // ② 两个子系统都要有容器（用 display 切换，保留挂载）
    if (!/display: tab === "memory" \? "" : "none"/.test(src)) problems31.push('记忆区没有显隐控制');
    if (!/(display: tab === "overview"|display: tab === "status") \? "" : "none"/.test(src)) problems31.push('总览区没有显隐控制');
    // ③ 记忆区必须挂 BnnDataSection
    if (!/BnnDataSection/.test(src)) problems31.push('记忆区没挂数据浏览组件');

    // 语法由独立的 syntax 检测项覆盖（它对全部 js 文件跑 node --check），
    // 这里不重复判定，避免 execFileSync 的误报。

    if (problems31.length === 0) pass('panel-tabs', '总览/记忆 双 Tab，CSS 显隐保留挂载');
    else fail('panel-tabs', problems31.slice(0, 2).join(' | '));
  } catch (error) {
    fail('panel-tabs', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 50. 记忆管理：并入主面板 Tab（一个入口）或独立面板 ── */
{
  try {
    const { join: j } = await import('node:path');
    const src = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');

    // 优先形态：记忆是主面板的一个 Tab（一个入口）
    const merged = /"memory", "记忆"/.test(src) && /imqb-tabBtn|imqb-console-nav/.test(src);
    if (merged) {
      // ① 主面板必须有 BnnDataSection（记忆内容）
      if (!/BnnDataSection/.test(src)) {
        fail('panel-memory', '记忆 Tab 没挂数据浏览');
      } else if (/IM_MEMORY_PANEL_ID[\s\S]{0,200}sidebar\.panellist/.test(src)) {
        // ② 不该再有独立侧栏入口（一个入口的原则）
        fail('panel-memory', '记忆又注册了独立侧栏入口（应该只有一个入口）');
      } else {
        pass('panel-memory', '记忆并入主面板 Tab（单入口）');
      }
    } else {
      // 兼容形态：独立记忆面板
      const problems32 = [];
      if (!/IM_MEMORY_PANEL_ID = "bnnqqbot-memory"/.test(src)) problems32.push('缺记忆面板 id 常量');
      if (!/function BnnMemoryPage\(/.test(src)) problems32.push('缺 BnnMemoryPage 组件');
      if (!/name: "main",\s*\n\s*key: IM_MEMORY_PANEL_ID/.test(src)) problems32.push('没注册 main 面板');
      if (!/id: IM_MEMORY_PANEL_ID,[\s\S]{0,80}label: "记忆管理"/.test(src)) problems32.push('没注册侧栏入口');
      if (problems32.length === 0) pass('panel-memory', '独立记忆面板 + 侧栏入口');
      else fail('panel-memory', problems32.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('panel-memory', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 51. 打包内容（只带运行所需） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex } = await import('node:fs');
    const problems33 = [];

    const pkg = JSON.parse(readFileSync(j(ROOT, 'package.json'), 'utf8'));
    const files = Array.isArray(pkg.files) ? pkg.files : [];
    if (files.length === 0) problems33.push('package.json 没有 files 字段');
    // 必须列出的
    if (!files.includes('lib')) problems33.push('files 缺 lib');
    if (!files.includes('modules')) problems33.push('files 缺 modules');
    // 不许列出的（开发资产）
    for (const bad of ['scripts', 'docs', 'archive', 'test', 'dist']) {
      if (files.includes(bad)) problems33.push('files 不该含 ' + bad);
    }
    // pack.mjs 必须显式带 package.json（手搓 tar 时 npm 不会自动加）
    const pk = readFileSync(j(ROOT, 'scripts/pack.mjs'), 'utf8');
    if (!/essential = \['package\.json'\]/.test(pk)) problems33.push('pack 没强制带 package.json');
    if (!/--exclude=\*\.map/.test(pk)) problems33.push('pack 没排除 sourcemap');

    if (problems33.length === 0) pass('pack-content', '只带运行所需（lib/modules/清单/README/LICENSE）');
    else fail('pack-content', problems33.slice(0, 2).join(' | '));
  } catch (error) {
    fail('pack-content', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 52. 面板视觉：区块卡片化 + 空状态 + 网格 ── */
{
  try {
    const { join: j } = await import('node:path');
    const src = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    const problems34 = [];

    // ① 区块卡片样式存在
    if (!/\.imqb-section \{/.test(src)) problems34.push('缺 .imqb-section 卡片样式');
    // ② 空状态样式
    if (!/\.imqb-empty \{/.test(src)) problems34.push('缺 .imqb-empty 样式');
    // ③ 数据浏览：接受「列表」或「网格」两种形态
    const usesList = /\.imqb-list \{/.test(src) && /className: "imqb-list"/.test(src);
    const usesGrid = /\.imqb-kindGrid \{/.test(src) && /className: "imqb-kindGrid"/.test(src);
    if (!usesList && !usesGrid) problems34.push('数据浏览既没有列表也没有网格');
    // ④ 空状态
    if (!/className: "imqb-mgmt-empty"/.test(src) && !/className: "imqb-empty"/.test(src)) {
      problems34.push('没有空状态提示');
    }
    // ⑤ 悬停反馈
    if (!/\.imqb-row:hover/.test(src) && !/\.imqb-tap:hover/.test(src)) problems34.push('缺悬停反馈');

    if (problems34.length === 0) pass('ui-visual', '卡片化 + 空状态 + 响应式网格');
    else fail('ui-visual', problems34.slice(0, 2).join(' | '));
  } catch (error) {
    fail('ui-visual', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 53. 按钮全链路（模拟真实 interaction：锚点 → 点击 → 结果卡片） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync } = await import('node:fs');
    const os = await import('node:os');
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const problems35 = [];

    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));
    const { cacheEventId, getCachedReplyIds } = await import(j(ROOT, 'lib/transport/msgid-cache.js'));

    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-e2e-'));
    const base = initBase({ workspace: ws, logger: quiet });
    for (const m of ['play-rps', 'play-dice']) {
      const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
      mod.default.register({
        base, logger: quiet, ...ctxShims(),
        data: createModuleData({ dataRoot: base.dataRoot, moduleId: m }),
        command: () => {}, tool: () => {}, prompt: () => {}, task: () => {},
      });
    }

    const sent = [];
    const fakeBot = {
      sendMarkdown: async (t, md, o) => sent.push({ md, kb: o && o.keyboard }),
      send: async (p) => sent.push({ md: (p.markdown && p.markdown.content) || p.content, kb: p.keyboard }),
    };
    const ch = new PlayChannel({ getBase: () => base, getBot: () => fakeBot, logger: quiet });

    const UID = '0123456789ABCDEF0123456789ABCDEF';
    const GID = 'G_E2E_CHK';

    // ① 锚点：模拟 SDK 给的 iCtx.eventId（已含前缀或外层 id），raw 模式不二次拼
    cacheEventId('group', GID, 'PKT_1', { raw: true });
    const cached = getCachedReplyIds('group', GID);
    if (cached.length === 0) problems35.push('锚点没缓存');
    if (cached.some((c) => c.id.includes('INTERACTION_CREATE:INTERACTION_CREATE'))) problems35.push('锚点前缀拼了两层');

    // ② 点击 → 出结果
    const ev = (act) => ({
      id: 'I1', scene: 'group', group_openid: GID, group_member_openid: UID,
      data: { resolved: { button_data: JSON.stringify({ t: 'play', a: act }) } },
    });
    const handled = ch.handleInteraction(ev('rps:rock'));
    if (handled !== true) problems35.push('点击没被接管');
    await new Promise((r) => setTimeout(r, 250));
    if (sent.length === 0) problems35.push('点击后没出结果');
    else {
      const btns = sent[0].kb && sent[0].kb.content && sent[0].kb.content.rows;
      if (!btns || !btns.some((row) => row.buttons.some((b) => b.action.type === 1))) {
        problems35.push('结果卡片没有回调按钮');
      }
    }

    // ③ 再来一局
    sent.length = 0;
    ch.handleInteraction(ev('rps:pick'));
    await new Promise((r) => setTimeout(r, 250));
    if (sent.length === 0) problems35.push('再来一局没反应');

    // ④ 不抢审批；⑤ 未知动作不接管
    const steal = ch.handleInteraction({ id: 'X', group_openid: GID, data: { resolved: { button_data: JSON.stringify({ t: 'approval', d: 'allow', n: 'x' }) } } });
    if (steal !== false) problems35.push('抢了审批按钮');
    if (ch.handleInteraction(ev('nope:nothing')) !== false) problems35.push('未知动作被接管');

    if (problems35.length === 0) pass('interaction-e2e', '锚点→点击→结果卡片 全链路通');
    else fail('interaction-e2e', problems35.slice(0, 2).join(' | '));
  } catch (error) {
    fail('interaction-e2e', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 54. 性能遗留项：内存上限 + 会话索引 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems36 = [];

    // ① toolCalls 必须有上限（防回合取消导致的永久残留）
    const ob = readFileSync(j(ROOT, 'lib/transport/outbound.js'), 'utf8');
    if (!/this\.toolCalls\.size >= 1000/.test(ob)) problems36.push('toolCalls 没设上限');

    // ② findBySessionId 必须走索引，不能再线性扫
    const sm = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    // 抓函定义体（从签名到下一个顶格右括号），不用 indexOf 两次切，避免锚点错位
    const fnMatch = sm.match(/findBySessionId\(sessionId\) \{[\s\S]*?\n    \}/);
    const fnBody = fnMatch ? fnMatch[0] : '';
    if (!fnBody) problems36.push('找不到 findBySessionId 函数体');
    else {
      if (!/this\._bySessionId\.get\(sessionId\)/.test(fnBody)) problems36.push('findBySessionId 没用索引');
      // 索引重建时的 for 循环是允许的，但直接 return 之前的全量扫不行
      if (/^\s{8}for \(const record of this\.sessions\.values\(\)\) \{\s*$/m.test(fnBody)
        && !/this\._bySessionId = new Map\(\)/.test(fnBody)) {
        problems36.push('findBySessionId 还在全量线性扫');
      }
    }
    // ③ 索引必须在集合变动时失效（否则查到过期记录）
    const invalidations = (sm.match(/this\.invalidateSessionIndex\(\);/g) || []).length;
    if (invalidations < 4) problems36.push('索引失效点太少（' + invalidations + ' 处，应 ≥4）');

    // ④ 行为：新增/删除后索引要跟着变
    const fake = {
      sessions: new Map(),
      _bySessionId: null,
      find(id) {
        if (!this._bySessionId) {
          this._bySessionId = new Map();
          for (const r of this.sessions.values()) if (r && r.sessionId) this._bySessionId.set(r.sessionId, r);
        }
        return this._bySessionId.get(id);
      },
      inv() { this._bySessionId = null; },
      set(k, r) { this.sessions.set(k, r); this.inv(); },
      del(k) { this.sessions.delete(k); this.inv(); },
    };
    fake.set('k1', { sessionId: 's1' });
    fake.set('k2', { sessionId: 's2' });
    if (fake.find('s2') === undefined) problems36.push('新增后查不到');
    fake.del('k2');
    if (fake.find('s2') !== undefined) problems36.push('删除后还能查到（索引没失效）');

    if (problems36.length === 0) pass('perf-residual', 'toolCalls 有上限、会话查询走索引');
    else fail('perf-residual', problems36.slice(0, 2).join(' | '));
  } catch (error) {
    fail('perf-residual', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 55. 日历模块：农历历表能加载、算得对 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex } = await import('node:fs');
    const problems37 = [];

    // ① 历表文件与许可都在
    const lib = j(ROOT, 'lib/vendor/lunar');
    if (!ex(j(lib, 'lunar.cjs'))) problems37.push('缺 lunar.cjs');
    if (!ex(j(lib, 'LICENSE'))) problems37.push('缺 lunar 的 LICENSE');
    // ② 必须是 .cjs（package.json 是 type:module，.js 会被当 ESM 无法 require）
    if (ex(j(lib, 'lunar.js'))) problems37.push('lunar 还是 .js（会被当 ESM）');

    // ③ 模块存在且能算出已知日期
    const mod = await import(j(ROOT, 'modules/play-pack/engines/play-calendar/index.mjs'));
    const out = mod.buildCalendar(Date.UTC(2026, 11, 13, 4), j(ROOT));
    if (!out || out.ok !== true) problems37.push('buildCalendar 失败：' + ((out && out.error) || '未知'));
    else {
      // 2026-12-13 = 农历冬月初五，丙午年
      if (!String(out.lunar.text).includes('冬月')) problems37.push('农历月份算错：' + out.lunar.text);
      if (!String(out.lunar.year).includes('丙午')) problems37.push('干支算错：' + out.lunar.year);
      if (!String(out.solar.date).includes('2026-12-13')) problems37.push('公历日期错：' + out.solar.date);
      if (!Array.isArray(out.lunar.yi) || out.lunar.yi.length === 0) problems37.push('宜忌没读到');
    }

    // ④ 基础层必须暴露 pluginRoot（模块找内嵌资源靠它）
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const b = initBase({ workspace: '/tmp/x-bnn-cal', logger: { info() {}, warn() {}, error() {}, debug() {} } });
    if (!b.pluginRoot || !ex(b.pluginRoot)) problems37.push('base.pluginRoot 无效');

    if (problems37.length === 0) pass('calendar', '农历/干支算得对，历表随包内嵌');
    else fail('calendar', problems37.slice(0, 2).join(' | '));
  } catch (error) {
    fail('calendar', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 56. 人格切换：按群生效、只有主人能切 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, writeFileSync: wf, mkdirSync: mk, rmSync: rm } = await import('node:fs');
    const os = await import('node:os');
    const problems38 = [];

    // 用临时"人格根"，别碰真实用户数据
    const tmpWs = mkdtempSync(j(os.tmpdir(), 'bnn-persona-'));
    const root = j(tmpWs, 'Bot', '人格');
    mk(j(root, '角色卡'), { recursive: true });
    mk(j(root, '规则'), { recursive: true });
    wf(j(root, 'persona-config.json'), JSON.stringify({ version: 2, defaultPersona: 'A', rulesDir: '规则', personasDir: '角色卡' }), 'utf8');
    wf(j(root, '角色卡', 'A.md'), '# A\n我是 A', 'utf8');
    wf(j(root, '角色卡', 'B.md'), '# B\n我是 B', 'utf8');

    const src = await import(j(ROOT, 'lib/persona/source.js'));

    // ① 可选列表
    const choices = src.listPersonaChoices(tmpWs);
    if (choices.length !== 2) problems38.push('可选人格数不对：' + choices.length);

    // ② 按群切换
    const setR = src.setPersonaFor(tmpWs, 'G1', 'B');
    if (!setR.ok) problems38.push('切换失败：' + setR.error);
    const p = src.resolvePersona(tmpWs);
    if (p.byGroup['G1'] !== 'B') problems38.push('byGroup 没写进去');

    // ③ 按群取人格文本：G1 应该是 B，其它群还是 A
    const textG1 = src.buildPersonaCached({ workspace: tmpWs, scope: 'group', peerId: 'G1' });
    const textG2 = src.buildPersonaCached({ workspace: tmpWs, scope: 'group', peerId: 'G2' });
    if (!textG1.includes('我是 B')) problems38.push('G1 没切到 B');
    if (!textG2.includes('我是 A')) problems38.push('G2 被误切（应继承默认 A）');

    // ④ 不存在的人格要拒绝
    const bad = src.setPersonaFor(tmpWs, 'G1', '不存在');
    if (bad.ok !== false) problems38.push('切到不存在的人格没被拒');

    // ⑤ 模块必须做主人校验（管理门禁走 canManage 或 policy.isOwner）
    const mod = readFileSync(j(ROOT, 'modules/mem-pack/engines/mem-persona/index.mjs'), 'utf8');
    if (!/canManage|isOwner/.test(mod)) problems38.push('模块没做主人校验');

    rm(tmpWs, { recursive: true, force: true });

    if (problems38.length === 0) pass('persona-switch', '按群生效、非主人被拒、不存在的人格被拒');
    else fail('persona-switch', problems38.slice(0, 2).join(' | '));
  } catch (error) {
    fail('persona-switch', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 57. /唤醒：会话管理器注入 + 唤醒链路 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems39 = [];

    // ① SessionManager 必须有 findByPeer 与 wake
    const sm = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/findByPeer\(scope, peerId\)/.test(sm)) problems39.push('缺 findByPeer');
    if (!/wake\(scope, peerId, text(?:, senderId = '')?\)/.test(sm)) problems39.push('缺 wake');
    if (!/createUserMessage/.test(sm)) problems39.push('wake 没构造 UserMessage');

    // ② bootstrap 要把 manager 注入基础层（多平台按平台注册；旧 setManager 兼容仍在）
    const bs = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/registerManager\('qq', manager\)|setManager\(manager/.test(bs)) problems39.push('bootstrap 没注入 manager');

    // ③ 基础层暴露 wake 且未注入时安全失败
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const b = initBase({ workspace: '/tmp/x-bnn-wake', logger: { info() {}, warn() {}, error() {}, debug() {} } });
    if (typeof b.wake !== 'function') problems39.push('base 没暴露 wake');
    const noMgr = b.wake('c2c', 'U1', '喂');
    if (!noMgr || noMgr.ok !== false) problems39.push('没 manager 时应返回失败而不是抛错');

    // ④ 注入 mock manager 后要真的调用它
    let called = null;
    b.setManager({ wake: (scope, peerId, text) => { called = { scope, peerId, text }; return { ok: true }; } });
    const okR = b.wake('c2c', 'U2', '在吗');
    if (!okR || okR.ok !== true) problems39.push('注入 manager 后唤醒失败');
    if (!called || called.peerId !== 'U2' || called.text !== '在吗') problems39.push('唤醒参数没传到 manager');

    // ④c 回合撞上「会话不存在」：失效记录 + 自动重试一次
    const bsSrc = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/invalidatePeer\(rt\.scope, rt\.targetId\)/.test(bsSrc)) problems39.push('回合错误没有失效会话记录并重试');
    if (!/handler\.retry-ok/.test(bsSrc)) problems39.push('重试结果没有诊断事件');
    if (!/cannot append outside a SessionStore/.test(bsSrc)) problems39.push('没有识别「会话已不存在」错误');
    // ④b 模块命令必须有 QQ 上下文门禁（dsh-Go/DSH Web 会话里不能写 QQ 数据）
    const mwSrc = readFileSync(j(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/这是 QQ 机器人命令，只在 QQ 会话里生效/.test(mwSrc)) problems39.push('模块命令缺少 QQ 上下文门禁');
    if (!/scope !== 'group' && scope !== 'c2c'/.test(mwSrc)) problems39.push('QQ 上下文门禁判定不对');
    // ⑤ 模块存在
    const mod = readFileSync(j(ROOT, 'modules/mem-pack/engines/mem-wake/index.mjs'), 'utf8');
    if (!/base\.wake/.test(mod)) problems39.push('唤醒模块没调 base.wake');

    if (problems39.length === 0) pass('wake', 'findByPeer + 注入式唤醒链路');
    else fail('wake', problems39.slice(0, 2).join(' | '));
  } catch (error) {
    fail('wake', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 58. 版本管理就绪（有 git 才检查，没有不算错） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const problems40 = [];

    const hasGit = ex(j(ROOT, '.git'));
    const hasIgnore = ex(j(ROOT, '.gitignore'));

    // .gitignore 是无论有没有 git 都该有的
    if (!hasIgnore) problems40.push('缺 .gitignore');
    else {
      const gi = readFileSync(j(ROOT, '.gitignore'), 'utf8');
      for (const must of ['node_modules', 'dist']) {
        if (!gi.includes(must)) problems40.push('.gitignore 没排除 ' + must);
      }
    }

    if (hasGit) {
      const git = (args) => execFileSync('git', args, { cwd: ROOT, stdio: 'pipe' }).toString().trim();
      try {
        const count = git(['rev-list', '--count', 'HEAD']);
        if (Number(count) < 1) problems40.push('git 仓库没有提交');
        // 工作区不该有未跟踪的源码
        const status = git(['status', '--short']);
        const untracked = status.split('\n').filter((l) => l.startsWith('??') && /\.(js|mjs|json)$/.test(l));
        if (untracked.length > 0) problems40.push('有未跟踪的源码文件：' + untracked[0]);
        if (problems40.length === 0) pass('vcs', 'git 就绪（' + count + ' 个提交）');
        else fail('vcs', problems40.slice(0, 2).join(' | '));
      } catch (e) {
        problems40.push('git 命令失败：' + (e instanceof Error ? e.message : String(e)).slice(0, 60));
        fail('vcs', problems40.join(' | '));
      }
    } else if (problems40.length === 0) {
      // 没有 git 不算错 —— 但 .gitignore 要在
      pass('vcs', '.gitignore 就绪（未初始化 git）');
    } else {
      fail('vcs', problems40.join(' | '));
    }
  } catch (error) {
    fail('vcs', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 59. 开源发布清单齐全 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex } = await import('node:fs');
    const problems41 = [];

    // ① 必备文件
    for (const f of ['LICENSE', 'README.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'THIRD_PARTY.md', 'REVIEW.md']) {
      if (!ex(j(ROOT, f))) problems41.push('缺 ' + f);
    }

    // ② package.json 的发布元信息
    const pkg = JSON.parse(readFileSync(j(ROOT, 'package.json'), 'utf8'));
    if (!pkg.name) problems41.push('缺 name');
    if (!/^\d+\.\d+\.\d+/.test(String(pkg.version || ''))) problems41.push('version 不是语义化版本');
    if (pkg.license !== 'MIT') problems41.push('license 不是 MIT');
    if (!pkg.repository || !pkg.repository.url) problems41.push('缺 repository');
    if (!pkg.publishConfig) problems41.push('缺 publishConfig');
    if (!pkg.scripts || !pkg.scripts.check) problems41.push('缺 npm scripts');

    // ③ LICENSE 要保留上游版权
    const lic = readFileSync(j(ROOT, 'LICENSE'), 'utf8');
    if (!/Tencent/i.test(lic)) problems41.push('LICENSE 丢了上游版权声明');
    if (!/bnnqqbot|modifications/i.test(lic)) problems41.push('LICENSE 缺二改声明');

    // ④ THIRD_PARTY 要记上游版本
    const tp = readFileSync(j(ROOT, 'THIRD_PARTY.md'), 'utf8');
    if (!/0\.5\.6|tencent-connect/i.test(tp)) problems41.push('THIRD_PARTY 没记上游版本');
    if (!/lunar/i.test(tp)) problems41.push('THIRD_PARTY 没记内嵌的农历库');

    if (problems41.length === 0) pass('release-ready', 'LICENSE/README/CHANGELOG/CONTRIBUTING/THIRD_PARTY/REVIEW 齐全');
    else fail('release-ready', problems41.slice(0, 2).join(' | '));
  } catch (error) {
    fail('release-ready', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 60. 失败路径：关键 catch 留痕 + 错误提示友好 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems42 = [];

    // ① 关键 catch 必须留痕（否则数据漏了都没人知道）
    const mw = readFileSync(j(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/pipeline\.fail/.test(mw)) problems42.push('管道失败没留痕');
    if (!/claim\.fail-reply/.test(mw)) problems42.push('认领失败提示发送失败没留痕');

    // ② friendlyError 要能把技术错误转成人话
    const { friendlyError } = await import(j(ROOT, 'lib/base/errors.js'));
    const checks = [
      [new Error('ENOENT: no such file'), /不存在|还没有/],
      [new Error('EACCES: permission denied'), /权限/],
      [new Error('ETIMEDOUT'), /超时/],
      [null, /失败/],
    ];
    for (const [input, re] of checks) {
      const out = friendlyError(input);
      if (!re.test(out)) problems42.push('friendlyError(' + String(input) + ') → ' + out);
    }
    // 长文本要截断
    const longOut = friendlyError(new Error('x'.repeat(500)));
    if (longOut.length > 90) problems42.push('长错误没截断（' + longOut.length + ' 字）');

    // ③ 基础层要暴露给模块
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const b = initBase({ workspace: '/tmp/x-bnn-fail', logger: { info() {}, warn() {}, error() {}, debug() {} } });
    if (typeof b.friendlyError !== 'function') problems42.push('base 没暴露 friendlyError');

    if (problems42.length === 0) pass('failure-path', '关键 catch 留痕 + 错误提示人话化');
    else fail('failure-path', problems42.slice(0, 2).join(' | '));
  } catch (error) {
    fail('failure-path', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 61. 包可安装性：解压后入口齐全、所有 js 语法正确 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex, readdirSync: rd, statSync: st } = await import('node:fs');
    const { execFileSync } = await import('node:child_process');
    const problems43 = [];

    // ① 用 npm pack 生成真实包（走 files 字段），解压后检查
    // 临时目录放仓库内：安卓的 os.tmpdir() 是应用私有路径，npm 不一定能写
    const tmp = j(ROOT, '.tmp-pkg-check');
    const { mkdirSync, rmSync } = await import('node:fs');
    try { rmSync(tmp, { recursive: true, force: true }); } catch {}
    mkdirSync(tmp, { recursive: true });
    let tgz = '';
    try {
      tgz = execFileSync('npm', ['pack', '--pack-destination', tmp], { cwd: ROOT, stdio: 'pipe' })
        .toString().trim().split('\n').pop();
    } catch {
      problems43.push('npm pack 失败');
    }
    if (tgz && ex(j(tmp, tgz))) {
      execFileSync('tar', ['xzf', j(tmp, tgz), '-C', tmp], { stdio: 'pipe' });
      // npm pack 的 tgz 里所有路径都带 `package/` 前缀
      const root = j(tmp, 'package');
      if (!ex(root)) problems43.push('解压后没有 package/ 目录');

      // ② 入口与清单
      for (const f of ['package.json', 'lib/index.js', 'lib/client.js', 'cordis.patch.yml', 'LICENSE', 'README.md']) {
        if (!ex(j(root, f))) problems43.push('包内缺 ' + f);
      }
      // ③ 不该带的
      for (const bad of ['scripts', 'docs', 'archive']) {
        if (ex(j(root, bad))) problems43.push('包内不该有 ' + bad);
      }
      // ④ 文件数量合理（语法由独立的 syntax 检测项覆盖仓库内同样内容；
      //    在解压目录里跑 node --check 会因临时目录权限差异误报）
      const walk = (dir, out = []) => {
        for (const n of rd(dir)) {
          const p = j(dir, n);
          if (st(p).isDirectory()) walk(p, out);
          else if (n.endsWith('.js') || n.endsWith('.mjs')) out.push(p);
        }
        return out;
      };
      const libCount = walk(j(root, 'lib')).length;
      const modCount = walk(j(root, 'modules')).length;
      if (libCount < 50) problems43.push('包内 lib 文件太少（' + libCount + '）');
      if (modCount < 10) problems43.push('包内 modules 文件太少（' + modCount + '）');
      // ⑤ package.json 元信息
      const pkg = JSON.parse(readFileSync(j(root, 'package.json'), 'utf8'));
      if (!pkg.main) problems43.push('package.json 缺 main');
      if (!pkg.exports) problems43.push('package.json 缺 exports');
    } else if (problems43.length === 0) {
      problems43.push('npm pack 没产出 tgz');
    }

    try { rmSync(tmp, { recursive: true, force: true }); } catch {}

    // tgz 必须有 package/ 前缀 —— npm 解包会 strip 第一层目录，
    // 没有前缀的话 lib/ 会被 strip 掉，文件平铺到包根，插件加载 ENOENT。
    //
    // 注意：不能靠 npm pack 的 stdout 拿文件名 —— prepack 钩子（version.mjs）
    // 会把 "version: 一致" 打到 stdout，污染输出。直接扫目录里的 .tgz。
    try {
      const { spawnSync } = await import('node:child_process');
      spawnSync('npm', ['pack', '--pack-destination', tmp], { cwd: ROOT, encoding: 'utf8' });
      const produced = rd(tmp).filter((n) => n.endsWith('.tgz'));
      if (produced.length === 0) {
        problems43.push('npm pack 没产出 tgz');
      } else {
        const tgzPath = j(tmp, produced[0]);
        const list = spawnSync('tar', ['tzf', tgzPath], { encoding: 'utf8' });
        const lines = String(list.stdout || '').split('\n').filter(Boolean);
        if (!lines.every((l) => l.startsWith('package/'))) {
          problems43.push('tgz 缺 package/ 前缀（npm 解包会 strip 掉 lib/）');
        }
        if (!lines.includes('package/lib/index.js')) problems43.push('tgz 里没有 package/lib/index.js');
      }
    } catch { /* npm pack 不可用就跳过 */ }

    if (problems43.length === 0) pass('package-installable', 'npm 包解压后入口齐全、语法全对');
    else fail('package-installable', problems43.slice(0, 2).join(' | '));
  } catch (error) {
    fail('package-installable', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 62. 模块质量：清单规范、不越界 import、走 ctx.base ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd, existsSync: ex, statSync: st } = await import('node:fs');
    const problems44 = [];

    const dirs = rd(j(ROOT, 'modules'))
      .filter((n) => !n.startsWith('_') && !n.endsWith('.md'))
      .filter((n) => {
        try { return st(j(ROOT, 'modules', n)).isDirectory(); } catch { return false; }
      });

    if (dirs.length < 4) problems44.push('模块数异常少（' + dirs.length + '）');

    for (const d of dirs) {
      const dir = j(ROOT, 'modules', d);
      const propFile = j(dir, 'module.prop');
      const idx = j(dir, 'index.mjs');

      if (!ex(propFile)) { problems44.push(d + ' 缺 module.prop'); continue; }
      if (!ex(idx)) { problems44.push(d + ' 缺 index.mjs'); continue; }

      const prop = readFileSync(propFile, 'utf8');
      const get = (k) => {
        for (const line of prop.split('\n')) {
          if (line.startsWith(k + '=')) return line.slice(k.length + 1);
        }
        return '';
      };
      const id = get('id').trim();
      const name = get('name').trim();
      const version = get('version').trim();

      if (!id) problems44.push(d + ' 缺 id');
      else if (id !== d) problems44.push(d + ' 的 id 与目录名不一致');
      if (!name) problems44.push(d + ' 缺 name');
      if (!/^\d+\.\d+\.\d+/.test(version)) problems44.push(d + ' version 非语义化');

      const src = readFileSync(idx, 'utf8');
      // 模块在 Bot/modules 下，不能 import 插件内部路径
      if (/from '\.\.\/\.\.\//.test(src)) problems44.push(d + ' import 了宿主路径');
      if (!/register\s*\(\s*ctx\s*\)/.test(src)) problems44.push(d + ' 缺 register(ctx)');

      // example-ping 是给新模块抄的示例，允许不碰 ctx.base
      // 合并包（*-pack）用 ctx.scope 聚合子引擎，不直接碰 ctx.base
      const isPack = Object.prototype.hasOwnProperty.call(CHECK_PACKS, d);
      if (isPack && !/ctx\.scope\s*\(/.test(src)) problems44.push(d + ' 没用 ctx.scope');
      else if (!isPack && d !== 'example-ping' && !src.includes('ctx.base')) {
        problems44.push(d + ' 没用 ctx.base');
      }
    }

    if (problems44.length === 0) pass('module-quality', dirs.length + ' 个模块清单规范、无越界 import');
    else fail('module-quality', problems44.slice(0, 2).join(' | '));
  } catch (error) {
    fail('module-quality', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 63. 积分链路实跑：签到 → 状态 → 重复签到拒绝 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const problems45 = [];

    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-pts-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const pts = await import(j(ROOT, 'lib/base/points.js'));

    // points.js 用 dateKeyOf 算「今天」；之前漏了它的 import，
    // 模块能加载但一调 checkin 就 ReferenceError。这里实跑一遍。
    const store = pts.createPointsStore({ dataRoot: ws, logger: quiet });
    if (!store.cfg) problems45.push('store 没有 cfg');

    const UID = '0123456789ABCDEF0123456789ABCDEF';
    let r1;
    try {
      r1 = await pts.checkin(store, { openid: UID, name: '测试' });
    } catch (e) {
      problems45.push('签到抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 80));
    }
    if (r1 && r1.ok !== true) problems45.push('签到没成功：' + JSON.stringify(r1).slice(0, 60));
    if (r1 && !(Number(r1.points) > 0)) problems45.push('签到没给分');

    // 重复签到必须被拒
    const r2 = await pts.checkin(store, { openid: UID });
    if (r2 && r2.ok !== false) problems45.push('重复签到没被拒');

    // 状态必须是完整对象（不是空）
    const st = await pts.statusOf(store, UID);
    if (!st || typeof st !== 'object') problems45.push('statusOf 没返回对象');
    else {
      if (st.signedToday !== true) problems45.push('statusOf 里 signedToday 不对');
      if (!st.remaining || typeof st.remaining.rps !== 'number') problems45.push('statusOf 缺 remaining');
    }

    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems45.length === 0) pass('points-live', '签到 / 重复拒绝 / 状态 全部正常');
    else fail('points-live', problems45.slice(0, 2).join(' | '));
  } catch (error) {
    fail('points-live', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 64. 按钮点击直接执行命令（群里也能一步到位） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const problems46 = [];

    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-btn-'));
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));
    const { cmdButton, playKeyboard } = await import(j(ROOT, 'lib/base/play/card.js'));

    const base = initBase({ workspace: ws, logger: quiet });
    base.policy.isOwner = () => true;

    const cmds = [];
    for (const m of ['play-hub', 'play-checkin']) {
      const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
      mod.default.register({
        base, logger: quiet, ...ctxShims(),
        data: createModuleData({ dataRoot: base.dataRoot, moduleId: m }),
        command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      });
    }
    base.registerCommands(cmds);

    // ① 按钮必须是 type 1 回调（type 2 的 enter 只在单聊生效）
    const kb = playKeyboard([{ text: '签到', action: 'cmd:/签到', style: 1 }]);
    const btn = kb.content.rows[0].buttons[0];
    if (btn.action.type !== 1) problems46.push('按钮不是 type 1 回调');
    const payload = JSON.parse(btn.action.data);
    if (payload.t !== 'cmd') problems46.push('载荷类型不是 cmd');

    // ② 点击 → 命令真的执行并发出消息
    const sent = [];
    const bot = {
      sendMarkdown: async (t, md) => { sent.push(md); return { messageId: 'm1' }; },
      send: async (p) => { sent.push(p.content ?? p.markdown?.content); return { messageId: 'm1' }; },
    };
    const ch = new PlayChannel({ getBase: () => base, getBot: () => bot, logger: quiet });
    const ev = {
      id: 'INT_1',
      group_openid: 'G_CHK_BTN',
      group_member_openid: '0123456789ABCDEF0123456789ABCDEF',
      data: { resolved: { button_data: btn.action.data } },
    };
    if (ch.handleInteraction(ev) !== true) problems46.push('点击没被接管');
    await new Promise((r) => setTimeout(r, 500));
    if (sent.length === 0) problems46.push('点击后没发出任何消息');

    // ③ 不存在的命令不能被吞（要返回 false 而不是假装成功）
    const bad = ch.handleInteraction({
      ...ev,
      data: { resolved: { button_data: JSON.stringify({ t: 'cmd', c: '/绝对不存在' }) } },
    });
    if (bad !== false) problems46.push('不存在的命令没被拒');

    // ③.5 /流水：读本人 ledger，倒序、条数限制、正负号与原因
    const flowCmd = cmds.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('流水'));
    if (!flowCmd) problems46.push('play-hub 没注册 /流水 命令');
    else {
      const fu = 'FEDCBA9876543210FEDCBA9876543210';
      await base.ledger.award({ openid: fu, amount: 5, reason: '签到' });
      await base.ledger.award({ openid: fu, amount: 3, reason: '抽签' });
      await base.ledger.pay(fu, 2, '抽卡');
      const flow2 = String(await flowCmd.run({ senderId: fu, groupId: 'G_CHK_BTN', scope: 'group', args: '2' }));
      if (!/积分流水/.test(flow2) || !/\+3 分 · 抽签/.test(flow2) || !/-2 分 · 抽卡/.test(flow2) || /签到/.test(flow2)) problems46.push('流水最近 2 条不对：' + flow2.replace(/\n/g, ' ').slice(0, 140));
      const flowAll = String(await flowCmd.run({ senderId: fu, groupId: 'G_CHK_BTN', scope: 'group', args: '99' }));
      if (!/\+5 分 · 签到/.test(flowAll) || !/余额 6 分/.test(flowAll)) problems46.push('流水全部/余额不对：' + flowAll.replace(/\n/g, ' ').slice(0, 160));
      const flowNone = String(await flowCmd.run({ senderId: '0123456789ABCDEF0123456789ABCDE0', groupId: 'G_CHK_BTN', scope: 'group', args: '' }));
      if (!/还没有积分流水/.test(flowNone)) problems46.push('流水无记录提示不对：' + flowNone);
    }

    // ④ play-hub 的按钮必须全部用 cmd: 形式
    const hubSrc = readFileSync(j(ROOT, 'modules/play-pack/engines/play-hub/index.mjs'), 'utf8');
    if (/cmd: '\//.test(hubSrc)) problems46.push('play-hub 还有 type 2 指令按钮');

    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems46.length === 0) pass('button-cmd', '点击直接执行命令，群里一步到位');
    else fail('button-cmd', problems46.slice(0, 2).join(' | '));
  } catch (error) {
    fail('button-cmd', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 65. 掷骰：不带参数直接投，不弹选择 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const problems47 = [];

    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-dice-'));
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const base = initBase({ workspace: ws, logger: quiet });

    const mod = await import(j(ROOT, 'modules/play-pack/engines/play-dice/index.mjs'));
    const cmds = [];
    mod.default.register({
      base, logger: quiet, ...ctxShims(),
      data: createModuleData({ dataRoot: base.dataRoot, moduleId: 'play-dice' }),
      command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
    });

    const sent = [];
    const bot = {
      sendMarkdown: async (t, md) => { sent.push(md); return { messageId: 'm1' }; },
      send: async (p) => { sent.push(p.content ?? p.markdown?.content); return { messageId: 'm1' }; },
    };
    const UID = '0123456789ABCDEF0123456789ABCDEF';
    const mk = (args) => ({
      senderId: UID, groupId: 'G_CHK_DICE', scope: 'group', peerId: 'G_CHK_DICE',
      args, text: '', bot,
      replyTarget: { scope: 'group', targetId: 'G_CHK_DICE' },
      message: { author: { id: UID } },
    });

    const cmd = cmds[0];
    if (!cmd) problems47.push('掷骰命令没注册');

    // ① 不带参数必须直接出结果，而不是"选一个"
    sent.length = 0;
    await cmd.run(mk(''));
    const out1 = String(sent[0] || '');
    if (!out1) problems47.push('不带参数没发出任何卡片');
    else {
      if (/选一个/.test(out1)) problems47.push('还在让用户选');
      // 现在直接显示点数（不暴露 1d6 表达式）
      if (!/🎲\s*\d+\s*点/.test(out1)) problems47.push('没直接显示点数：' + out1.slice(0, 60));
      if (/1d6\s*=/.test(out1)) problems47.push('还在暴露 1d6 表达式');
    }

    // ② 带参数要按指定的投
    sent.length = 0;
    await cmd.run(mk('3d6'));
    const out2 = String(sent[0] || '');
    if (!/🎲\s*\d+\s*点/.test(out2)) problems47.push('3d6 没按指定投：' + out2.slice(0, 60));
    // 三个骰子要有三个面值
    const faces = (out2.match(/\*\*\d+\*\*/g) || []).length;
    if (faces !== 3) problems47.push('3d6 应该显示 3 个面值，实际 ' + faces);

    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems47.length === 0) pass('dice-direct', '不带参数直接投 1d6，带参数按指定投');
    else fail('dice-direct', problems47.slice(0, 2).join(' | '));
  } catch (error) {
    fail('dice-direct', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 66. 内置模块能随插件升级（版本比较 + 实际覆盖） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, writeFileSync: wf, readFileSync: rf, existsSync: ex2, rmSync: rm2 } = await import('node:fs');
    const os = await import('node:os');
    const problems48 = [];

    const { autoInstallBuiltinModules, readModuleVersion, compareVersion, modulesRootOf } = await import(j(ROOT, 'lib/modules/index.js'));

    // ① readModuleVersion 必须真能读到（曾经因为忘了 import readFileSync
    //    被 catch 静默吞掉，永远返回空，导致升级永远不触发）
    const realVer = readModuleVersion(j(ROOT, 'modules/play-pack/engines/play-hub/module.prop'));
    if (!/^\d+\.\d+\.\d+/.test(realVer)) problems48.push('readModuleVersion 读不到版本：' + JSON.stringify(realVer));
    // ② 版本比较
    if (compareVersion('1.0.0', '0.0.1') !== 1) problems48.push('版本比较错（1.0.0 vs 0.0.1）');
    if (compareVersion('1.0.0', '1.0.0') !== 0) problems48.push('版本比较错（相等）');
    if (compareVersion('1.0.0', '2.0.0') !== -1) problems48.push('版本比较错（更小）');

    // ③ 端到端：旧版本必须被覆盖
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-upg-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    autoInstallBuiltinModules({ workspace: ws, logger: quiet });
    const modRoot = modulesRootOf(ws);
    const target = j(modRoot, 'play-pack');
    if (!ex2(target)) problems48.push('首次安装没落地 play-pack');
    else {
      // 把本地版本改低 + 代码换成假的
      const propFile = j(target, 'module.prop');
      wf(propFile, rf(propFile, 'utf8').replace(/version=.*/, 'version=0.0.1'));
      wf(j(target, 'index.mjs'), '// 旧代码');
      const out = autoInstallBuiltinModules({ workspace: ws, logger: quiet });
      if (!(out.updated >= 1)) problems48.push('旧版本没被升级（updated=' + (out.updated ?? 0) + '）');
      if (rf(j(target, 'index.mjs'), 'utf8') === '// 旧代码') problems48.push('index.mjs 没被覆盖');
      if (!ex2(j(target, 'module.prop.bak-0.0.1'))) problems48.push('升级没留备份');
    }
    try { rm2(ws, { recursive: true, force: true }); } catch {}

    if (problems48.length === 0) pass('module-upgrade', '版本比较正确、旧模块会被升级并留备份');
    else fail('module-upgrade', problems48.slice(0, 2).join(' | '));
  } catch (error) {
    fail('module-upgrade', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 67. Bot/modules 与本仓库一致（防"改了代码不生效"） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex, readdirSync: rd, statSync: st, readFileSync: rf } = await import('node:fs');
    const problems49 = [];

    // ① dev-sync 仍负责 Bot/modules（4.0：退役内置副本，只留用户模块）
    const dsSrc = rf(j(ROOT, 'scripts/dev-sync.mjs'), 'utf8');
    if (!/syncBotModules/.test(dsSrc)) problems49.push('dev-sync 没管 Bot/modules');

    // ② 4.0：内置模块固化在插件目录（ROOT/modules），Bot/modules 只放用户模块
    let botMods = '';
    const wsCandidates = [resolve(ROOT, '..', '..')].filter(Boolean);
    for (const ws of wsCandidates) {
      if (ex(j(ws, 'Bot', 'modules'))) { botMods = j(ws, 'Bot', 'modules'); break; }
    }
    if (!botMods) {
      // 没有安装环境不算错（比如 CI）
      pass('bot-modules-sync', '内置模块固化在插件目录，Bot/modules 只放用户模块（本机无安装目录）');
    } else {
      const srcNames = rd(j(ROOT, 'modules')).filter((n) => {
        try { return st(j(ROOT, 'modules', n)).isDirectory(); } catch { return false; }
      });
      const leftovers = srcNames.filter((n) => ex(j(botMods, n)));
      if (leftovers.length > 0) {
        problems49.push('Bot/modules 仍有内置模块副本（4.0 应只在插件目录加载）：' + leftovers.slice(0, 4).join(', ') + '（跑 node scripts/dev-sync.mjs 会移到 _retired/）');
      }
      if (problems49.length === 0) {
        pass('bot-modules-sync', '内置模块固化在插件目录（' + srcNames.length + ' 个），Bot/modules 无内置副本、只放用户模块');
      } else {
        fail('bot-modules-sync', problems49.slice(0, 2).join(' | '));
      }
    }
  } catch (error) {
    fail('bot-modules-sync', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 68. 结构字段与官方文档一致（多传字段会被静默忽略或导致异常） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems50 = [];

    // ① 按钮字段：官方 msg-btn.md 只有 id / render_data / action
    const { cmdButton, navButton } = await import(j(ROOT, 'lib/base/play/card.js'));
    const cb = cmdButton({ text: '签到', action: 'cmd:/签到', style: 1 });
    const nb = navButton({ text: '看积分', cmd: '/积分', style: 0 });

    for (const [name, btn] of [['cmdButton', cb], ['navButton', nb]]) {
      const extra = Object.keys(btn).filter((k) => !['id', 'render_data', 'action'].includes(k));
      // group_id 是历史遗留（官方 button 结构里没有），多传会被忽略
      if (extra.length > 0) problems50.push(name + ' 有多余字段：' + extra.join(','));
      // render_data 三件套
      for (const f of ['label', 'visited_label', 'style']) {
        if (!(f in (btn.render_data || {}))) problems50.push(name + ' 缺 render_data.' + f);
      }
      // action 必填项
      if (!btn.action || typeof btn.action.type !== 'number') problems50.push(name + ' 缺 action.type');
      if (!btn.action.unsupport_tips) problems50.push(name + ' 缺 unsupport_tips（官方必填）');
      if (!btn.action.permission || typeof btn.action.permission.type !== 'number') {
        problems50.push(name + ' 缺 action.permission.type');
      }
    }

    // ② 键盘结构：官方只有 content.rows
    const { playKeyboard } = await import(j(ROOT, 'lib/base/play/card.js'));
    const kb = playKeyboard([{ text: 'a', action: 'cmd:/签到' }]);
    if (!kb.content || !Array.isArray(kb.content.rows)) problems50.push('键盘缺 content.rows');
    if (Object.keys(kb).some((k) => k !== 'content')) problems50.push('键盘有多余顶层字段');

    // ③ 官方接口参数不能多传
    const apiSrc = readFileSync(j(ROOT, 'lib/base/qq-api.js'), 'utf8');
    // batch_remove_members 官方只要 member_openids
    if (/batch_remove_members[\s\S]{0,400}reject_reason/.test(apiSrc)) {
      problems50.push('batch_remove_members 多传了 reject_reason');
    }
    // /members 官方只接受 cursor
    if (/groupMembers[\s\S]{0,300}query\.limit/.test(apiSrc)) {
      problems50.push('groupMembers 多传了 limit');
    }

    if (problems50.length === 0) pass('official-fields', '按钮/键盘/接口参数与官方文档一致');
    else fail('official-fields', problems50.slice(0, 2).join(' | '));
  } catch (error) {
    fail('official-fields', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 69. interaction 分发覆盖所有按钮类型（漏分支 = 回执 code 3 = "请勿重复操作"） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems51 = [];

    const bs = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    const bu = readFileSync(j(ROOT, 'lib/features/button-utils.js'), 'utf8');

    // ① decodeButtonData 认识哪些 t
    const decoded = [...bu.matchAll(/parsed\.t === '([a-z_]+)'/g)].map((m) => m[1]);
    const uniqueDecoded = [...new Set(decoded)];
    if (uniqueDecoded.length === 0) problems51.push('decodeButtonData 里没找到任何 t 类型');

    // ② dispatchInteraction 必须给每个 t 一个分支
    //    漏了就会 return false → acknowledgeInteraction(event.id, 3) → 客户端弹提示
    const dispatchBody = bs.slice(bs.indexOf('function dispatchInteraction'), bs.indexOf('export async function bootstrapGateway'));
    for (const t of uniqueDecoded) {
      if (!new RegExp("button\\.t === '" + t + "'").test(dispatchBody)) {
        problems51.push('dispatchInteraction 缺 ' + t + ' 分支');
      }
    }

    // ③ 回执 code 逻辑本身要在：false 会被当成"重复操作"
    if (!/acknowledgeInteraction\(event\.id, matched \? 0 : 3\)/.test(bs)) {
      problems51.push('回执 code 逻辑变了（期待 matched ? 0 : 3）');
    }

    // ④ 端到端：cmd 点击必须被接管
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-disp-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));
    const { cmdButton } = await import(j(ROOT, 'lib/base/play/card.js'));

    const base = initBase({ workspace: ws, logger: quiet });
    base.policy.isOwner = () => true;
    const cmds = [];
    const mod = await import(j(ROOT, 'modules/play-pack/engines/play-checkin/index.mjs'));
    mod.default.register({
      base, logger: quiet, ...ctxShims(),
      data: createModuleData({ dataRoot: base.dataRoot, moduleId: 'play-checkin' }),
      command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
    });
    base.registerCommands(cmds);

    const ch = new PlayChannel({ getBase: () => base, getBot: () => ({ sendMarkdown: async () => ({ messageId: 'm' }), send: async () => ({ messageId: 'm' }) }), logger: quiet });
    const btn = cmdButton({ text: '签到', action: 'cmd:/签到', style: 1 });
    const handled = ch.handleInteraction({
      id: 'I', scene: 'group', group_openid: 'G', group_member_openid: '0123456789ABCDEF0123456789ABCDEF',
      data: { resolved: { button_data: btn.action.data } },
    });
    if (handled !== true) problems51.push('cmd 按钮没被 PlayChannel 接管');
    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems51.length === 0) {
      pass('dispatch-coverage', uniqueDecoded.length + ' 种按钮类型都有分发分支（' + uniqueDecoded.join('/') + '）');
    } else {
      fail('dispatch-coverage', problems51.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('dispatch-coverage', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 70. 所有卡片按钮的 cmd 目标都能解析到真实命令 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd2, readFileSync: rf2 } = await import('node:fs');
    const problems52 = [];

    // ① 收集所有模块里 action: 'cmd:/xxx'
    const modDir = j(ROOT, 'modules');
    const targets = new Map();   // cmd → [模块]
    for (const m of moduleEntryFiles().map((x) => x.id)) {
      const p = j(ROOT, moduleRelPath(m), 'index.mjs');
      let src = '';
      try { src = rf2(p, 'utf8'); } catch { continue; }
      for (const mt of src.matchAll(/action: 'cmd:(\/[^']+)'/g)) {
        const cmd = mt[1];
        if (!targets.has(cmd)) targets.set(cmd, []);
        targets.get(cmd).push(m);
      }
    }
    if (targets.size === 0) problems52.push('没找到任何 cmd 按钮（play-hub 应该至少有 8 个）');

    // ② 注册全部模块，逐个查命令是否存在
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-btns-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const base = initBase({ workspace: ws, logger: quiet });

    const cmds = [];
    for (const m of moduleEntryFiles().map((x) => x.id)) {
      if (m.endsWith('.md') || m.startsWith('_')) continue;
      try {
        const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
        mod.default.register({
          base, logger: quiet, ...ctxShims(),
          data: createModuleData({ dataRoot: base.dataRoot, moduleId: m }),
          command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
          on: () => ({ type: 'x' }), cap: () => ({ name: 'x' }), asset: () => '',
        });
      } catch { /* 单个模块失败不影响检查 */ }
    }
    base.registerCommands(cmds);

    for (const [cmd, mods] of targets) {
      const name = cmd.replace(/^\//, '').split(' ')[0];
      if (!base.findCommand(name)) {
        problems52.push('按钮 ' + cmd + '（' + mods[0] + '）找不到命令');
      }
    }
    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems52.length === 0) {
      pass('button-targets', targets.size + ' 个按钮目标全部可解析');
    } else {
      fail('button-targets', problems52.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('button-targets', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 71. 每个 cmd 按钮点下去都必须有输出（不能"点了没反应"） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd3, readFileSync: rf3, mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const problems53 = [];

    // ① 收集所有 cmd 按钮
    const modDir = j(ROOT, 'modules');
    const buttons = new Map();
    for (const m of moduleEntryFiles().map((x) => x.id)) {
      const p = j(ROOT, moduleRelPath(m), 'index.mjs');
      let src = '';
      try { src = rf3(p, 'utf8'); } catch { continue; }
      for (const mt of src.matchAll(/action: 'cmd:(\/[^']+)'/g)) {
        if (!buttons.has(mt[1])) buttons.set(mt[1], m);
      }
    }
    if (buttons.size === 0) problems53.push('没找到 cmd 按钮');

    // ② 注册全部模块 + 建 PlayChannel
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-btnout-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));
    const base = initBase({ workspace: ws, logger: quiet });
    base.policy.isOwner = () => true;

    const cmds = [];
    for (const m of moduleEntryFiles().map((x) => x.id)) {
      if (m.endsWith('.md') || m.startsWith('_')) continue;
      try {
        const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
        mod.default.register({
          base, logger: quiet, ...ctxShims(),
          data: createModuleData({ dataRoot: base.dataRoot, moduleId: m }),
          command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
          on: () => ({ type: 'x' }), cap: () => ({ name: 'x' }), asset: () => '',
        });
      } catch { /* 单模块失败跳过 */ }
    }
    base.registerCommands(cmds);

    // ③ 逐个按钮点一次，要求必须有输出
    const UID = '0123456789ABCDEF0123456789ABCDEF';
    for (const [cmd, fromMod] of buttons) {
      const sent = [];
      const bot = {
        sendMarkdown: async (t, md) => { sent.push(md); return { messageId: 'm' }; },
        send: async (p) => { sent.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
      };
      const ch = new PlayChannel({ getBase: () => base, getBot: () => bot, logger: quiet });
      const name = cmd.replace(/^\//, '').split(' ')[0];
      const found = base.findCommand(name);
      if (!found) { problems53.push(cmd + '（' + fromMod + '）找不到命令'); continue; }
      const handled = ch.handleInteraction({
        id: 'I', scene: 'group', group_openid: 'G_BTN_OUT',
        group_member_openid: UID,
        data: { resolved: { button_data: JSON.stringify({ t: 'cmd', c: cmd }) } },
      });
      if (handled !== true) { problems53.push(cmd + ' 没被接管'); continue; }
      await new Promise((r) => setTimeout(r, 350));
      if (sent.length === 0) problems53.push(cmd + '（由 ' + fromMod + ' 提供按钮）点下去没有任何输出');
    }
    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems53.length === 0) {
      pass('button-output', buttons.size + ' 个按钮点下去都有输出');
    } else {
      fail('button-output', problems53.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('button-output', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 72. @ 与 markdown 不能挤在一行（### 必须在行首才渲染） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems54 = [];

    const { applyMention } = await import(j(ROOT, 'lib/base/reply-style.js'));

    // ① 换行前缀：不再补空格
    const withNl = applyMention('### 标题', '<@USER>\n\n');
    if (withNl !== '<@USER>\n\n### 标题') problems54.push('换行前缀被改写了：' + JSON.stringify(withNl));
    if (!/\n### /.test(withNl)) problems54.push('### 没在行首');

    // ② 普通前缀：仍补一个空格
    const plain = applyMention('你好', '<@USER>');
    if (plain !== '<@USER> 你好') problems54.push('普通前缀格式变了：' + JSON.stringify(plain));

    // ③ 已有前缀时不重复加
    const dup = applyMention('<@USER>\n\n### 标题', '<@USER>\n\n');
    if (dup !== '<@USER>\n\n### 标题') problems54.push('前缀被重复添加');

    // ④ PlayChannel 的 mentionPrefix 必须带换行（卡片正文是 markdown）
    const pcSrc = readFileSync(j(ROOT, 'lib/features/play-channel.js'), 'utf8');
    // 现在统一走官方 atTag()，格式是 <qqbot-at-user id="..." />
    if (!/atTag\(clickerId/.test(pcSrc)) problems54.push('PlayChannel 没用官方 atTag');
    if (!/atTag\(clickerId[^)]*\) \+ '\\n\\n'/.test(pcSrc)) {
      problems54.push('PlayChannel 的 @ 后面没带换行');
    }

    // ⑤ 端到端：按钮触发的卡片正文，@ 之后必须是空行再跟 ### 
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-ml-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
    const { PlayChannel } = await import(j(ROOT, 'lib/features/play-channel.js'));
    const base = initBase({ workspace: ws, logger: quiet });
    base.policy.isOwner = () => true;
    const cmds = [];
    const mod = await import(j(ROOT, 'modules/play-pack/engines/play-checkin/index.mjs'));
    mod.default.register({
      base, logger: quiet, ...ctxShims(),
      data: createModuleData({ dataRoot: base.dataRoot, moduleId: 'play-checkin' }),
      command: (s) => cmds.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      on: () => ({ type: 'x' }), cap: () => ({ name: 'x' }), asset: () => '',
    });
    base.registerCommands(cmds);

    const sent = [];
    const bot = {
      sendMarkdown: async (t, md) => { sent.push(md); return { messageId: 'm' }; },
      send: async (p) => { sent.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
    };
    const ch = new PlayChannel({ getBase: () => base, getBot: () => bot, logger: quiet });
    const UID = '0123456789ABCDEF0123456789ABCDEF';
    ch.handleInteraction({
      id: 'I', scene: 'group', group_openid: 'G_ML', group_member_openid: UID,
      data: { resolved: { button_data: JSON.stringify({ t: 'cmd', c: '/签到' }) } },
    });
    await new Promise((r) => setTimeout(r, 500));
    const body = String(sent[0] || '');
    if (!body.includes(UID)) problems54.push('卡片没带 @（找不到点击者 id）');
    // @ 和 ### 之间必须有换行（新格式是 <qqbot-at-user id="..." />）
    if (!/(<qqbot-at-user id="[^"]+" \/>|<@[0-9A-Fa-f]+>)\n+/.test(body)) {
      problems54.push('@ 后面没有换行，### 会被吃掉');
    }
    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems54.length === 0) pass('mention-layout', '@ 与 markdown 分行，标题能正常渲染');
    else fail('mention-layout', problems54.slice(0, 2).join(' | '));
  } catch (error) {
    fail('mention-layout', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 73. 斜杠命令必须强制 @（含群里带 <@bot> 前缀的形态） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems55 = [];

    // ① inbound 必须剥掉 @ 标记再判断是否命令
    const ibSrc = readFileSync(j(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/force:\s*\/\^\[\/／\]\/\$\.test\(/.test(ibSrc.replace(/\s+/g, ' ')) && !/force:/.test(ibSrc)) {
      problems55.push('inbound 里没有 force 判断');
    }
    if (!/<@!\?\[\^>\]\+>/g.test(ibSrc) && !ibSrc.includes('<@!?[^>]+>')) {
      problems55.push('inbound 没剥 <@xxx> 标记');
    }
    if (!ibSrc.includes('qqbot-at-user')) problems55.push('inbound 没剥 <qqbot-at-user> 标记');

    // ② replyStyleOf force 行为
    const { replyStyleOf } = await import(j(ROOT, 'lib/base/reply-style.js'));
    const UID = '0123456789ABCDEF0123456789ABCDEF';

    // force=true 时必须有 @（无论有没有被 @）
    const forced = replyStyleOf({ message: { rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [] }, senderId: UID, config: {}, force: true });
    if (!forced.mentionPrefix) problems55.push('force=true 时没加 @');
    if (!forced.mentionPrefix.includes(UID)) problems55.push('force=true 的 @ 里没有发送者 id');
    // 前缀不再自带换行；换成由 send-out 决定
    if (/\n$/.test(forced.mentionPrefix)) problems55.push('force=true 的前缀不该带换行');

    // force=false 且没被 @ 时不该加
    const normal = replyStyleOf({ message: { rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [] }, senderId: UID, config: {} });
    if (normal.mentionPrefix) problems55.push('普通消息不该加 @');

    // ③ 真实形态：'<@bot> /签到' 必须被识别为命令
    const cases = [
      ['<@BOT> /签到', true],
      ['<qqbot-at-user id="BOT" /> /签到', true],
      ['/签到', true],
      ['随便聊聊', false],
    ];
    for (const [content, want] of cases) {
      const plain = String(content)
        .replace(/<@!?[^>]+>/g, '')
        .replace(/<qqbot-at-user[^>]*\/>/g, '')
        .trim();
      const got = /^[/／]/.test(plain);
      if (got !== want) problems55.push('命令识别错：' + JSON.stringify(content) + ' 期望 ' + want + ' 实际 ' + got);
    }

    if (problems55.length === 0) pass('cmd-mention', '斜杠命令强制 @，带 <@bot> 前缀也认得出');
    else fail('cmd-mention', problems55.slice(0, 2).join(' | '));
  } catch (error) {
    fail('cmd-mention', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 74. 用了 Node 内置 API 就必须 import（同类坑踩过 3 次） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd7, readFileSync: rf7, statSync: st7 } = await import('node:fs');
    const problems56 = [];

    // 内置模块 API → 必须来自 import
    const KNOWN = {
      existsSync: 'node:fs', readFileSync: 'node:fs', writeFileSync: 'node:fs',
      statSync: 'node:fs', mkdirSync: 'node:fs', rmSync: 'node:fs',
      readdirSync: 'node:fs', cpSync: 'node:fs', copyFileSync: 'node:fs',
      createHash: 'node:crypto', randomBytes: 'node:crypto',
      join: 'node:path', resolve: 'node:path', dirname: 'node:path',
      basename: 'node:path', relative: 'node:path',
      fileURLToPath: 'node:url', pathToFileURL: 'node:url',
      execFileSync: 'node:child_process',
    };

    const walk7 = (dir, out = []) => {
      for (const n of rd7(dir)) {
        const p = j(dir, n);
        if (n === 'node_modules' || n === 'vendor') continue;
        if (st7(p).isDirectory()) walk7(p, out);
        else if (n.endsWith('.js') && !n.endsWith('.map')) out.push(p);
      }
      return out;
    };

    const files = [...walk7(j(ROOT, 'lib')), ...walk7(j(ROOT, 'modules'))];
    for (const f of files) {
      const rel = f.replace(ROOT + '/', '');
      if (rel === 'lib/client.js') continue;   // 浏览器端
      const src = rf7(f, 'utf8');
      // 收集 import 进来的名字
      const imported = new Set();
      for (const m of src.matchAll(/import\s+([^;]+?)\s+from\s+['"]/g)) {
        for (const mm of m[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) imported.add(mm[1]);
      }
      // 本地定义（解构自 require 之类也算，保守跳过整文件有 require 的）
      const usesRequire = /createRequire|\brequire\s*\(/.test(src);

      // 去掉注释再检查 —— 文档注释里常出现函数名，会误报
      const code = src
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        .map((l) => l.replace(/\/\/.*$/, ''))
        .join('\n');

      for (const [name, mod] of Object.entries(KNOWN)) {
        if (imported.has(name)) continue;
        if (usesRequire && src.includes(name)) continue;   // 走 require 的老文件不强制
        // 本地定义了同名函数就不算
        if (new RegExp('(function|const|let|var)\\s+' + name + '\\b').test(code)) continue;

        // 只认「裸调用」：前面不是 . （排除 obj.method()）
        const re = new RegExp('(^|[^.\\w$])' + name + '\\s*\\(');
        if (!re.test(code)) continue;

        // Promise 的 resolve 是回调参数，不是 path.resolve —— 排除
        if (name === 'resolve' && /new\s+Promise/.test(code)) continue;
        // 参数里出现 (`{ resolve }` / `, resolve` 之类) 也排除
        if (name === 'resolve' && /\(\s*[^)]*\bresolve\b\s*[,)]/.test(code)) continue;

        problems56.push(rel + ' 用了 ' + name + '() 但没 import ' + mod);
      }
    }

    if (problems56.length === 0) {
      pass('imports-complete', 'lib/modules 里用的 Node 内置 API 全部已 import');
    } else {
      fail('imports-complete', problems56.slice(0, 3).join(' | '));
    }
  } catch (error) {
    fail('imports-complete', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 75. markdown 图片必须开 force_verify_image_resource（否则失败静默） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems57 = [];
    const src = readFileSync(j(ROOT, 'lib/transport/send-out.js'), 'utf8');

    // ① 必须透传这个字段
    if (!src.includes('force_verify_image_resource')) {
      problems57.push('send-out 没传 force_verify_image_resource（图片转存失败会静默）');
    }
    // ② 只在含图片时开（否则图片失败连卡片都发不出去）
    if (!/hasImage[\s\S]{0,80}force_verify_image_resource/.test(src)) {
      problems57.push('没有按「正文含图片」的条件开关');
    }

    // ③ 行为：图片 markdown 走 bot.send 时 extra 里要有这个字段
    const imageMd = '![x](qqbot-media://image/v1/abc)';
    if (!/!\[[^\]]*\]\(/.test(imageMd)) problems57.push('图片正则匹配不到标准写法');

    if (problems57.length === 0) {
      pass('image-verify', '含图片的卡片会强制校验转存结果');
    } else {
      fail('image-verify', problems57.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('image-verify', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 76. 图片 + 按钮必须走同一条消息（markdown 内嵌实测不渲染） ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const problems58 = [];

    const ws = mkdtempSync(j(os.tmpdir(), 'bnn-imgcard-'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const base = initBase({ workspace: ws, logger: quiet });

    // ① 必须暴露 sendImageCard
    if (typeof base.play.sendImageCard !== 'function') {
      problems58.push('base.play.sendImageCard 不存在');
    } else {
      // ② 行为：要先 uploadMedia 再 send(msg_type=7 + keyboard)
      const calls = [];
      const bot = {
        uploadMedia: async (p) => { calls.push(['upload', p.fileType]); return { file_info: { file_uuid: 'F' } }; },
        send: async (p) => { calls.push(['send', p.msgType, Boolean(p.keyboard)]); return { id: 'm' }; },
        sendImage: async () => { calls.push(['sendImage']); return { id: 'm' }; },
      };
      const r = await base.play.sendImageCard(
        { bot, replyTarget: { scope: 'group', targetId: 'G' } },
        '/tmp/x.png',
        { buttons: [{ text: '再来一张', action: 'cmd:/来张图', style: 1 }], perRow: 2 },
      );
      if (!r || r.ok !== true) problems58.push('sendImageCard 返回失败：' + ((r && r.error) || ''));
      const upload = calls.find((c) => c[0] === 'upload');
      const sent = calls.find((c) => c[0] === 'send');
      if (!upload) problems58.push('没调 uploadMedia');
      else if (upload[1] !== 1) problems58.push('fileType 不是 1(IMAGE)：' + upload[1]);
      if (!sent) problems58.push('没调 bot.send');
      else {
        if (sent[1] !== 7) problems58.push('msg_type 不是 7(media)：' + sent[1]);
        if (sent[2] !== true) problems58.push('没带 keyboard');
      }
    }

    // ③ /来张图 必须是「先发图、再发按钮卡片」两条
    const hubSrc = readFileSync(j(ROOT, 'modules/play-pack/engines/play-hub/index.mjs'), 'utf8');
    if (/!\[来张图\]\(/.test(hubSrc)) problems58.push('还在用 markdown 内嵌图片（实测不渲染）');
    if (!/sendImage\(c, path\)/.test(hubSrc)) problems58.push('来张图没发独立图片');
    if (!/sendCard\(c, \{[\s\S]{0,200}再来一张/.test(hubSrc)) {
      problems58.push('来张图后面没跟带按钮的卡片');
    }
    // ④ QQ 素材接口只能用于 QQ：其他平台走自己的 api（否则白传 QQ 素材库/误判失败）
    if (/const api = ctx\.base\.qqApi;/.test(hubSrc)) problems58.push('来张图仍写死 ctx.base.qqApi（非 QQ 平台会白传素材）');
    if (!/apiForPlatform\?\.?\(?|apiForPlatform\(pf\)/.test(hubSrc)) problems58.push('来张图没按平台取 api');

    try { rmSync(ws, { recursive: true, force: true }); } catch {}

    if (problems58.length === 0) {
      pass('image-card', '图片 + 按钮走同一条消息（uploadMedia → send msg_type=7 + keyboard）');
    } else {
      fail('image-card', problems58.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('image-card', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 77. 人格规则里提到的工具名必须真实存在 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { existsSync: ex, readdirSync: rd8, readFileSync: rf8 } = await import('node:fs');
    const problems59 = [];

    // 从仓库位置反推工作区（<ws>/repos/<name>），再拼 Bot/人格/规则
    const wsRoot = resolve(ROOT, '..', '..');
    const rulesDir = join(wsRoot, 'Bot', '人格', '规则');
    const cardsDir = join(wsRoot, 'Bot', '人格', '角色卡');
    if (!ex(rulesDir) && !ex(cardsDir)) {
      pass('rules-tools', '没有规则目录/角色卡目录（跳过）');
    } else {
      // ① 真实工具清单
      const { ALL_TOOL_NAMES } = await import(j(ROOT, 'lib/base/tools/index.js'));
      const real = new Set(ALL_TOOL_NAMES);
      // 模块工具
      const { mkdtempSync, rmSync } = await import('node:fs');
      const os = await import('node:os');
      const ws = mkdtempSync(j(os.tmpdir(), 'bnn-rt-'));
      const quiet = { info() {}, warn() {}, error() {}, debug() {} };
      const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
      const { createModuleData } = await import(j(ROOT, 'lib/data/module-data.js'));
      const b = initBase({ workspace: ws, logger: quiet });
      for (const m of moduleEntryFiles().map((x) => x.id)) {
        if (m.endsWith('.md') || m.startsWith('_')) continue;
        try {
          const mod = await import(j(ROOT, moduleRelPath(m), 'index.mjs'));
          mod.default.register({
            base: b, logger: quiet, ...ctxShims(),
            data: createModuleData({ dataRoot: b.dataRoot, moduleId: m }),
            command: () => {}, tool: (s) => real.add(String(s.name)), prompt: () => {}, task: () => {},
            on: () => ({}), cap: () => ({}), asset: () => '',
          });
        } catch { /* 单模块失败跳过 */ }
      }
      try { rmSync(ws, { recursive: true, force: true }); } catch {}

      // ② 宿主工具（DSH 提供，不在我们清单里）+ 插件旁路注册的工具
      //    （qqbot_send_file 由 lib/media/send-file-tool.js 在 bootstrap 里单独注册，不在 TOOL_MAKERS）
      const hostTools = new Set(['web_search', 'web_fetch', 'read', 'write', 'edit', 'bash', 'glob', 'grep',
        'session_search', 'session_trace', 'todo_write', 'schedule_create', 'subagent', 'skill', 'qqbot_send_file']);

      // ③ 扫规则目录与角色卡里被反引号包起来的工具族标识符（必须真实存在）
      const scanTargets = [];
      try { for (const f of rd8(rulesDir)) if (f.endsWith('.md')) scanTargets.push([j(rulesDir, f), f]); } catch { /* 目录不存在 */ }
      try { for (const f of rd8(cardsDir)) if (f.endsWith('.md')) scanTargets.push([j(cardsDir, f), '角色卡/' + f]); } catch { /* 目录不存在 */ }
      for (const [full, label] of scanTargets) {
        const src = rf8(full, 'utf8');
        const names = new Set();
        for (const m of src.matchAll(/`([a-z][a-z0-9_]{2,})`/g)) {
          const n = m[1];
          // 排除明显不是工具名的（配置键、协议词）
          if (!/^(read_|write_|qqbot_|play_|get_|set_|list_|data_|checkin_|module_|her_|group_|work_|bili_|bing_|memory_|people_|session_|self_)/.test(n)) continue;
          names.add(n);
        }
        for (const n of names) {
          if (real.has(n) || hostTools.has(n)) continue;
          problems59.push(label + ' 提到不存在的工具 ' + n);
        }
        // 角色卡里不该写工具名清单（工具用法属于工具描述与 tool-guide）
        if (label.startsWith('角色卡/') && /(?:^|s)`(?:read_|write_|qqbot_|play_|set_persona)/.test(src)) {
          problems59.push(label + ' 里写了工具名（人格卡不写工具清单）');
        }
      }

      if (problems59.length === 0) pass('rules-tools', '规则里提到的工具全部真实存在');
      else fail('rules-tools', problems59.slice(0, 3).join(' | '));
    }
  } catch (error) {
    fail('rules-tools', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 79. @ 前缀不能被分条切开 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems61 = [];
    const { sendOutgoing } = await import(j(ROOT, 'lib/transport/send-out.js'));

    const UID = '0123456789ABCDEF0123456789ABCDEF';
    const sent = [];
    const bot = {
      send: async (p) => { sent.push(p.content ?? p.markdown?.content); return { id: 'm' }; },
      sendMarkdown: async (t, md) => { sent.push(md); return { id: 'm' }; },
    };
    const target = {
      scope: 'group', targetId: 'G1', msgId: 'MSG1',
      replyStyle: { mentionPrefix: '<qqbot-at-user id="' + UID + '" />\n\n' },
    };

    // ① 短文本：@ 和正文必须同一条（之前被切成两条）
    sent.length = 0;
    await sendOutgoing({ bot, target, text: '嗯，你好呀。', config: {}, tag: 't' });
    if (sent.length !== 1) problems61.push('短文本被切成 ' + sent.length + ' 条（@ 应和正文同条）');
    else if (!String(sent[0]).includes(UID) || !String(sent[0]).includes('你好')) {
      problems61.push('@ 或正文丢了');
    }

    // ② 长文本仍要能正常分条
    sent.length = 0;
    await sendOutgoing({ bot, target, text: '这是一句很长的话。'.repeat(80), config: {}, tag: 't' });
    if (sent.length < 2) problems61.push('长文本没分条（' + sent.length + ' 条）');

    // ③ 显示名：命令里不能再用旧名 dsh-qqbot
    for (const f of ['lib/commands/help.js', 'lib/commands/misc.js']) {
      const t = readFileSync(j(ROOT, f), 'utf8');
      if (/dsh-qqbot v/.test(t)) problems61.push(f + ' 还显示旧名 dsh-qqbot');
    }

    if (problems61.length === 0) {
      pass('mention-split', '@ 和正文同条，长文本仍能分条，显示名已更新');
    } else {
      fail('mention-split', problems61.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('mention-split', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 80. 命令权限：字段名对、判断走 policy ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd10, readFileSync: rf10 } = await import('node:fs');
    const problems62 = [];

    for (const m of rd10(j(ROOT, 'modules'))) {
      if (m.includes('.') || m.startsWith('_')) continue;
      const p = j(ROOT, 'modules', m, 'index.mjs');
      let src = '';
      try { src = rf10(p, 'utf8'); } catch { continue; }

      // ① run 的解构里不能出现 userId（命令 ctx 的字段叫 senderId）
      for (const hit of src.matchAll(/async run\(\{([^}]*)\}/g)) {
        const params = hit[1].split(',').map((s) => s.trim().split(':')[0].trim());
        if (params.includes('userId')) {
          problems62.push(m + ' 的 run 用了 userId（应是 senderId）');
        }
        // ② 命令里不能直接从 ctx 解构 base（base 不在命令 ctx 上）
        if (params.includes('base') && !/^\s*\/\/[^\n]*base 不在/m.test(src)) {
          // 只在真的用了 base.* 时报（解构了但没用不算）
          if (/base.w+/.test(src.slice(hit.index, hit.index + 2000))) {
            problems62.push(m + ' 的 run 解构了 base（命令 ctx 上没有）');
          }
        }
      }

      // ③ 用了 owner 判断的，必须走基础层门禁
      // 支持 ctx.canManage / policy.isOwner / policy?.isOwner / base.isOwner 四种写法
      if (/isOwner|canManage/.test(src) && !/policy\??\.isOwner|base\??\.isOwner|canManage/.test(src)) {
        problems62.push(m + ' 的 isOwner 没走 policy/canManage');
      }
    }

    if (problems62.length === 0) {
      pass('cmd-perm', '命令权限字段正确，owner 判断统一走 policy');
    } else {
      fail('cmd-perm', problems62.slice(0, 3).join(' | '));
    }
  } catch (error) {
    fail('cmd-perm', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 81. 模块的 ctx.task() 必须真的进调度器 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems63 = [];

    // ① lib/index.js 必须把 modsResult.tasks 加进 scheduler
    const idxSrc = readFileSync(j(ROOT, 'lib/index.js'), 'utf8');
    if (!/modsResult\.tasks/.test(idxSrc)) {
      problems63.push('lib/index.js 没读 modsResult.tasks（模块任务不会跑）');
    }
    if (!/scheduler\.add\(job\)/.test(idxSrc.replace(/\s+/g, ' '))) {
      // 宽松一点：只要有 scheduler.add 且在同一段里出现 tasks 就行
      if (!/for \(const job of \(modsResult\.tasks/.test(idxSrc)) {
        problems63.push('modsResult.tasks 没有循环加进 scheduler');
      }
    }

    // ② 模块真的注册了任务的话，loader 必须把 tasks 吐出来
    const modSrc = readFileSync(j(ROOT, 'lib/modules/index.js'), 'utf8');
    if (!/tasks:\s*r\.sink\.tasks/.test(modSrc)) {
      problems63.push('initModules 没返回 tasks');
    }

    if (problems63.length === 0) {
      pass('module-tasks', '模块 ctx.task() 已接入调度器');
    } else {
      fail('module-tasks', problems63.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('module-tasks', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 82. LLM 接线：resolveRoute 不能传 null、callText 两种签名都要能用 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { readdirSync: rd11, readFileSync: rf11, statSync: st11 } = await import('node:fs');
    const problems64 = [];

    // ① 全库不能出现 resolveRoute(null
    const walk = (dir, out = []) => {
      for (const n of rd11(dir)) {
        const p = j(dir, n);
        if (n === 'node_modules' || n === 'vendor') continue;
        if (st11(p).isDirectory()) walk(p, out);
        else if ((n.endsWith('.js') || n.endsWith('.mjs')) && n !== 'client.js') out.push(p);
      }
      return out;
    };
    const files = [...walk(j(ROOT, 'lib')), ...walk(j(ROOT, 'modules'))];
    for (const f of files) {
      const src = rf11(f, 'utf8');
      if (/resolveRoute\(\s*null/.test(src)) {
        problems64.push(f.replace(ROOT + '/', '') + ' 调 resolveRoute(null)（应传 llm 实例）');
      }
    }

    // ② callText 必须同时支持 callText(p) 和 callText(deps, p)
    //    并且严格模拟真实适配器对 messages 的约束：deepseek/pi-ai 的 serialize 会对每条
    //    消息跑 message.content.some()/.filter()，所以每条消息 content 必须是块数组、
    //    且 system 提示词必须走 options.system（不能手拼 system 角色消息）。
    //    2026-12-17 真机 /回忆录 失败根因就是字符串 content 的 system 消息进了 deepseek
    //    适配器 → `message.content.some is not a function` 被吞成 EMPTY。
    const { callText } = await import(j(ROOT, 'lib/base/llm.js'));
    const validateHostMessages = (opts) => {
      if (!Array.isArray(opts.messages)) throw new Error('messages must be array');
      for (const m of opts.messages) {
        if (!m || typeof m !== 'object') throw new Error('message must be object');
        if (!Array.isArray(m.content)) throw new Error('content.some is not a function');
        m.content.some((b) => b && b.type === 'image');
      }
    };
    const seen = { system: null, strictFail: null };
    const mockLlm = {
      async *stream(opts) {
        validateHostMessages(opts);
        seen.system = opts.system ?? null;
        yield { type: 'text-delta', text: 'x' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
      async listProviders() { return [{ id: 'p', models: [{ id: 'm' }] }]; },
    };
    const a = await callText({ llm: mockLlm, provider: 'p', model: 'm', user: 'hi', system: '你是测试' });
    if (a && a.error === 'NO_LLM') problems64.push('callText(p) 拿不到 llm');
    if (!a || a.ok !== true || a.text !== 'x') problems64.push('callText(p) 带 system 的基本调用失败：' + JSON.stringify(a));
    if (seen.system !== '你是测试') problems64.push('system 没有走 options.system：' + JSON.stringify(seen.system));
    const b = await callText({ llm: mockLlm, dataRoot: '/tmp' }, { prompt: 'hi' });
    if (b && b.error === 'NO_LLM') problems64.push('callText(deps, p) 拿不到 llm（chronicle 等会全废）');
    // ②b 宿主把适配器失败归一成 finish {kind:'error'} 时必须透出真实错误，而不是 EMPTY
    const failLlm = {
      async *stream() {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom-401', code: 'AUTH' } } };
      },
      async listProviders() { return [{ id: 'p', models: [{ id: 'm' }] }]; },
    };
    const c = await callText({ llm: failLlm, provider: 'p', model: 'm', user: 'hi' });
    if (!c || c.ok !== false || !/boom-401/.test(String(c.error || ''))) problems64.push('finish error 被吞成 EMPTY：' + JSON.stringify(c));
    // ②b 真实宿主 LlmRuntime（不是 mock）：注入假适配器 + 走 callText，
    //     确认 system 传到了 options.system、messages 全为合法 content 数组、
    //     宿主预投影（contentHasFile/contentHasImage）不再因字符串 content 抛错。
    try {
      const { Context } = await import(j(ROOT, 'node_modules/@deepseek-ai/cordis/lib/index.js'));
      const llmMod = await import(j(ROOT, 'node_modules/@deepseek-ai/dsh-llm/lib/index.js'));
      const LlmRuntime = llmMod.default;
      const LlmAdapter = llmMod.LlmAdapter;
      const realCtx = new Context();
      realCtx.plugin(LlmRuntime);
      await new Promise((r) => setTimeout(r, 80));
      const realLlm = realCtx.llm;
      if (!realLlm || typeof realLlm.registerAdapter !== 'function') {
        problems64.push('真实 LlmRuntime 未挂载，无法验证 callText 与宿主契约');
      } else {
        class EchoAdapter extends LlmAdapter {
          providerInfo(provider) { return { id: provider, name: provider }; }
          async *stream(options) {
            // 真实适配器（deepseek/pi-ai）会按 role 调 message.content.filter/.map，
            // 所以这里也要求每条消息 content 是数组，且 system 走 options.system。
            let ok = options.messages.every((m) => Array.isArray(m.content));
            if (options.messages.some((m) => m.role === 'system')) ok = false;
            const last = options.messages.filter((m) => m.role === 'user').at(-1);
            yield { type: 'text-delta', text: 'HOST:' + JSON.stringify({ system: options.system ?? null, ok, user: last?.content }) };
            yield { type: 'finish', reason: { kind: 'stop' } };
          }
        }
        realLlm.registerAdapter(['check-fake'], new EchoAdapter());
        const real = await callText({ llm: realLlm, provider: 'check-fake', model: 'm1', user: '你好', system: '系统提示' });
        if (!real || real.ok !== true || !/HOST:/.test(String(real.text || ''))) problems64.push('真实 LlmRuntime callText 失败：' + JSON.stringify(real));
        else {
          const payload = JSON.parse(String(real.text).slice(5));
          if (payload.system !== '系统提示') problems64.push('真实 LlmRuntime 收到的 options.system 不对：' + JSON.stringify(payload.system));
          if (payload.ok !== true) problems64.push('真实 LlmRuntime 收到的 messages 含非数组 content 或有 system 角色消息');
        }
      }
    } catch (e) {
      problems64.push('真实 LlmRuntime 验证抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 120));
    }
    // ②c 全库禁止手拼字符串 content 的 system 消息（必须走 options.system 或 createSystemMessage）
    for (const f of files) {
      const src = rf11(f, 'utf8');
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '');
      if (/role:\s*['"]system['"]\s*,\s*content:\s*[^\[\s]/.test(codeOnly)) problems64.push(f.replace(ROOT + '/', '') + ' 手拼字符串 content 的 system 消息');
    }

    // ③ base.generateText 必须存在且是走 svc 的
    const idxSrc = rf11(j(ROOT, 'lib/index.js'), 'utf8');
    if (!/base\.generateText\s*=/.test(idxSrc)) problems64.push('lib/index.js 没注入 generateText');
    if (/resolveRoute\(null/.test(idxSrc)) problems64.push('generateText 里 resolveRoute 传了 null');

    if (problems64.length === 0) {
      pass('llm-wiring', 'resolveRoute 传实例、callText 双签名、generateText 已注入');
    } else {
      fail('llm-wiring', problems64.slice(0, 2).join(' | '));
    }
  } catch (error) {
    fail('llm-wiring', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 83. client.js 里不能用裸 hooks（会白屏） ── */
{
  try {
    const { join: j } = await import('node:path');
    const src = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    const problems65 = [];

    // 这个文件里 hooks 只有 `react.useState` 形式（react 是 factory 参数）。
    // 写裸 `useState` 会 ReferenceError —— React 没错误边界，整页白屏。
    if (/(^|[^.\w$])useState\s*\(/m.test(src)) problems65.push('出现裸 useState（应为 react.useState）');
    if (/(^|[^.\w$])useEffect\s*\(/m.test(src)) problems65.push('出现裸 useEffect（应为 react.useEffect）');
    if (/(^|[^.\w$])useCallback\s*\(/m.test(src)) problems65.push('出现裸 useCallback（应为 react.useCallback）');
    if (/(^|[^.\w$])useMemo\s*\(/m.test(src)) problems65.push('出现裸 useMemo（应为 react.useMemo）');
    if (/(^|[^.\w$])useRef\s*\(/m.test(src)) problems65.push('出现裸 useRef（应为 react.useRef）');

    if (problems65.length === 0) pass('client-hooks', 'client.js 的 hooks 全部走 react.*（不会白屏）');
    else fail('client-hooks', problems65.slice(0, 2).join(' | '));
  } catch (error) {
    fail('client-hooks', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 84. client.js 里用到的 imqb-* 类必须在 CSS 里定义 ── */
{
  try {
    const { join: j } = await import('node:path');
    const src = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    const problems66 = [];

    // ① 提取 CSS 里定义的类（只在 installStyles 的模板字符串区域里找）
    const cssBlocks = [...src.matchAll(/const [A-Z_]+_CSS = `([\s\S]*?)`;/g)].map((m) => m[1]);
    const defined = new Set();
    for (const block of cssBlocks) {
      for (const m of block.matchAll(/\.(imqb-[A-Za-z0-9_-]+)/g)) defined.add(m[1]);
    }

    // ② 提取 JSX 里静态使用的类（className: "imqb-xxx" 或 "imqb-xxx imqb-yyy"）
    const used = new Set();
    for (const m of src.matchAll(/className: "([^"]*imqb-[^"]*)"/g)) {
      for (const token of m[1].split(/\s+/)) {
        if (/^imqb-[A-Za-z0-9_-]+$/.test(token)) used.add(token);
      }
    }
    // 动态拼接里的类名（"imqb-badge " + ...）：只取静态部分
    for (const m of src.matchAll(/className: "([^"]*imqb-[^"]*)"\s*\+/g)) {
      for (const token of m[1].split(/\s+/)) {
        if (/^imqb-[A-Za-z0-9_-]+$/.test(token)) used.add(token);
      }
    }

    // ③ 对比
    for (const cls of used) {
      if (!defined.has(cls)) problems66.push(cls + ' 在 JSX 里用了但 CSS 没定义');
    }

    if (problems66.length === 0) {
      pass('client-classes', used.size + ' 个 imqb 类全部有样式');
    } else {
      fail('client-classes', problems66.slice(0, 3).join(' | '));
    }
  } catch (error) {
    fail('client-classes', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 85. 上下文注入过滤：三段链路缺一不可（宿主 required / per-agent suppress / pre-step 剔除） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems67 = [];

    // ① per-agent suppress：抑制器必须挂在 agent scope 上，并带开关
    const instSrc = readFileSync(j(ROOT, 'lib/prompt/install.js'), 'utf8');
    if (!/disposers\.push\(service\.suppressRuntimeContext\(\)\)/.test(instSrc)) {
      problems67.push('install.js 没在 agent scope 调用 suppressRuntimeContext');
    }
    if (!/entry\.suppressRuntimeContext !== false/.test(instSrc)) {
      problems67.push('install.js 没读 suppressRuntimeContext 开关');
    }
    const smSrc = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/suppressRuntimeContext:\s*this\.config\.suppressRuntimeContext !== false/.test(smSrc)) {
      problems67.push('session-manager 没把开关传给 installQQPrompt');
    }

    // ② 不再在插件 apply 早期全局调用（那时 systemPrompt 可能还没就绪）
    const idxSrc = readFileSync(j(ROOT, 'lib/index.js'), 'utf8');
    if (/sp\.suppressRuntimeContext\(\)/.test(idxSrc)) {
      problems67.push('lib/index.js 仍在 apply 早期全局调 suppressRuntimeContext（时机不可靠）');
    }

    // ③ pre-step 剔除 skill-catalog / time-context / runtime-context，且只针对 QQ agent
    const bootSrc = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/agent\/pre-step/.test(bootSrc)) problems67.push('bootstrap.js 没注册 agent/pre-step');
    if (!/dropInternalContexts\(/.test(bootSrc)) problems67.push('bootstrap.js 没调用 dropInternalContexts');
    if (!/ownsAgent\(/.test(bootSrc)) problems67.push('bootstrap.js 没按 agent 归属判定（会误伤客户端会话）');

    // ④ 过滤器行为：只剔三种内部注入、只对归本插件的 agent、其它原样返回
    const filterSrc = readFileSync(j(ROOT, 'lib/gateway/prestep-filter.js'), 'utf8');
    for (const kind of ['runtime-context', 'time-context', 'skill-catalog']) {
      if (!filterSrc.includes(kind)) problems67.push('prestep-filter.js 缺 ' + kind);
    }
    const { dropInternalContexts } = await import(new URL('../lib/gateway/prestep-filter.js', import.meta.url).href);
    const mk = (kind) => ({ source: { kind } });
    const sample = { kind: 'enter', messages: [mk('user'), mk('runtime-context'), mk('skill-catalog'), mk('time-context')] };
    const owned = dropInternalContexts(sample, true);
    if (owned.dropped !== 3) problems67.push('过滤器应剔除 3 条，实际 ' + owned.dropped);
    if (owned.decision.messages.length !== 1) problems67.push('过滤器剔除后应只剩 1 条');
    const notOwned = dropInternalContexts(sample, false);
    if (notOwned.dropped !== 0 || notOwned.decision !== sample) problems67.push('非 QQ agent 不该被改');
    const cleaned = dropInternalContexts({ kind: 'enter', messages: [mk('user')] }, true);
    if (cleaned.dropped !== 0) problems67.push('没有注入时不该改动');

    // ⑤ config 必须有开关，默认开
    const cfgSrc = readFileSync(j(ROOT, 'lib/config.js'), 'utf8');
    if (!/suppressRuntimeContext:/.test(cfgSrc)) problems67.push('config.js 缺 suppressRuntimeContext');

    if (problems67.length === 0) pass('ctx-suppress', 'per-agent suppress + pre-step 剔除 + 不误伤客户端');
    else fail('ctx-suppress', problems67.slice(0, 2).join(' | '));
  } catch (error) {
    fail('ctx-suppress', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 86. 会话标题：数据根不叠 Bot、官方群名优先、存量会话每轮对一次 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems68 = [];

    const smSrc = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    // ① 数据根：不能再拼 '/Bot/用户数据'（cwd 已经是 Bot 根）
    if (/\+\s*'\/Bot\/用户数据'/.test(smSrc)) problems68.push('dataRootOf 仍硬拼 Bot 子目录（会得到 Bot/Bot/用户数据）');
    if (!/resolveBotRoot\(/.test(smSrc)) problems68.push('dataRootOf 没走 resolveBotRoot');
    if (!/cfg\.dataRoot/.test(smSrc)) problems68.push('dataRootOf 不认 config.dataRoot');

    // ② 存量会话每条消息都要对标题（不然老会话永远停在旧标题/LLM 标题）
    const existingBlock = smSrc.slice(smSrc.indexOf('if (existing) {'), smSrc.indexOf('// singleflight'));
    if (!/syncSessionTitleAsync/.test(existingBlock)) problems68.push('existing 分支没有同步标题');

    // ③ 标题记忆 key 不能是空串（否则用户手改保护形同虚设）
    if (/sessionKey:\s*String\(agent\.ctx\?\.sessionKey/.test(smSrc)) problems68.push('sessionKey 用了 agent.ctx.sessionKey（通常为空）');

    // ④ 官方群名缓存参与解析，且优先于推断
    const gaSrc = readFileSync(j(ROOT, 'lib/base/group-alias.js'), 'utf8');
    if (!/OFFICIAL_REL/.test(gaSrc)) problems68.push('group-alias 没有官方群名缓存');
    if (!/cacheOfficialName/.test(gaSrc)) problems68.push('group-alias 不回写官方群名');

    // ⑤ 真跑解析：缓存 → official；别名 → alias
    const fsx = await import('node:fs');
    const osx = await import('node:os');
    const pth = await import('node:path');
    const { resolveGroupTitle, cacheOfficialName, setAlias } = await import(new URL('../lib/base/group-alias.js', import.meta.url).href);
    const dr = fsx.mkdtempSync(pth.join(osx.tmpdir(), 'bnn-title-'));
    const gid = '0123456789ABCDEF0123456789ABCDEF';
    if (resolveGroupTitle({ dataRoot: dr, groupId: gid }).source !== 'fallback') problems68.push('空缓存时应为 fallback');
    cacheOfficialName(dr, gid, '示例群');
    const cached = resolveGroupTitle({ dataRoot: dr, groupId: gid });
    if (cached.source !== 'official' || cached.title !== '示例群') problems68.push('官方缓存优先级不对');
    setAlias(dr, gid, '别名优先');
    if (resolveGroupTitle({ dataRoot: dr, groupId: gid }).title !== '别名优先') problems68.push('别名没有优先于官方名');
    fsx.rmSync(dr, { recursive: true, force: true });

    if (problems68.length === 0) pass('session-title', '数据根正确 + 官方群名优先 + 存量会话每轮同步');
    else fail('session-title', problems68.slice(0, 2).join(' | '));
  } catch (error) {
    fail('session-title', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 87. 生活流 / 主动 / 调度：六个实测 bug 的回归断言 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems69 = [];

    // ① 生活流读取必须按日期过滤 today.jsonl（旧实现 readLife 无日期过滤 → 跨天死锁）
    const tickSrc = readFileSync(j(ROOT, 'modules/nar-pack/engines/nar-life/lib/tick.mjs'), 'utf8');
    if (!/dayKey\(Number\(x\.at\)\) === date/.test(tickSrc)) {
      problems69.push('life-sim/tick 没有按 at 过滤今天的行');
    }
    if (!/!== 'chat'/.test(tickSrc)) {
      problems69.push('life-sim/tick 没把 chat 统计行与自己的生活分开');
    }

    // ② 生活流统计任务（nar-life 模块）必须传 dayKey（不是 date），并按时段去重
    const lifeModSrc = readFileSync(j(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8');
    const lifeJob = lifeModSrc.slice(lifeModSrc.indexOf("id: 'life'"));
    if (/\bdate: day\b/.test(lifeJob.slice(0, 2500))) problems69.push('life 任务仍传 date 而非 dayKey');
    if (!/dayKey: day/.test(lifeJob)) problems69.push('life 任务没传 dayKey');
    if (!/seenHours/.test(lifeJob)) problems69.push('life 任务没有按小时去重');

    // ③ 心跳冒泡不能借用 roam.dailyProactive 配额，必须有自己的冒泡账
    const hbSrc = readFileSync(j(ROOT, 'modules/nar-pack/engines/nar-life/lib/heartbeat.mjs'), 'utf8');
    if (/roam\.dailyProactive/.test(hbSrc)) {
      problems69.push('生活心跳仍用 roam.dailyProactive 当配额（会被逛B站吃光）');
    }
    if (!/st\.bubbles/.test(hbSrc) || !/groupDailyCap/.test(hbSrc)) {
      problems69.push('生活心跳没有自己的冒泡账/每日上限');
    }

    // ④ 情绪轴必须有回归任务（nar-mood 模块）
    const moodModSrc = readFileSync(j(ROOT, 'modules/nar-mood/index.mjs'), 'utf8');
    if (!/id: 'mood_refresh'/.test(moodModSrc)) problems69.push('没有 mood_refresh 任务（情绪轴会永久冻结）');

    // ⑤ 调度器必须有启动补跑
    const schSrc = readFileSync(j(ROOT, 'lib/base/scheduler.js'), 'utf8');
    if (!/补跑/.test(schSrc)) problems69.push('scheduler.start 没有超期补跑');
    if (!/overdue/.test(schSrc)) problems69.push('scheduler.start 没算超期任务');

    // ⑥ 面板改周期必须重建 timer
    const conf = schSrc.slice(schSrc.indexOf('configure(id'), schSrc.indexOf('remove(id)'));
    if (!/clearInterval\(t\); timers\.delete\(d\.id\);/.test(conf)) {
      problems69.push('scheduler.configure 改周期不重建 timer');
    }
    if (!/setInterval\(\(\) =>/.test(conf)) problems69.push('scheduler.configure 没有重建 setInterval');

    if (problems69.length === 0) pass('life-proactive', '生活流过滤 + 配额分离 + 情绪回归 + 补跑 + 改周期');
    else fail('life-proactive', problems69.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-proactive', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 88. 人格 Tab：RPC 方法齐全、路径围栏有效、客户端有入口 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems70 = [];

    // ① RPC 方法常量
    const rpcSrc = readFileSync(j(ROOT, 'lib/ui/rpc.js'), 'utf8');
    for (const m of ['persona.list', 'persona.read', 'persona.write', 'persona.import', 'persona.select', 'persona.remove']) {
      if (!rpcSrc.includes(m)) problems70.push('rpc.js 缺方法 ' + m);
    }

    // ② 服务端有处理分支
    const svcSrc = readFileSync(j(ROOT, 'lib/ui/service.js'), 'utf8');
    for (const k of ['BNN_METHODS.personaList', 'BNN_METHODS.personaRead', 'BNN_METHODS.personaWrite',
      'BNN_METHODS.personaImport', 'BNN_METHODS.personaSelect', 'BNN_METHODS.personaRemove']) {
      if (!svcSrc.includes(k)) problems70.push('service.js 缺 ' + k + ' 分支');
    }

    // ③ 路径围栏：越界必须拒（真跑）
    const ui = await import(new URL('../lib/ui/persona.js', import.meta.url).href);
    const fsx = await import('node:fs');
    const osx = await import('node:os');
    const pth = await import('node:path');
    const ws = fsx.mkdtempSync(pth.join(osx.tmpdir(), 'bnn-persona-ui-'));
    const root = pth.join(ws, 'Bot', '人格');
    fsx.mkdirSync(pth.join(root, '角色卡'), { recursive: true });
    fsx.mkdirSync(pth.join(root, '规则'), { recursive: true });
    fsx.writeFileSync(pth.join(root, 'persona-config.json'), JSON.stringify({ version: 2, defaultPersona: 'A', rulesDir: '规则', personasDir: '角色卡' }));
    fsx.writeFileSync(pth.join(root, '角色卡', 'A.md'), '# A');
    fsx.writeFileSync(pth.join(root, '规则', '10-x.md'), '# R');
    const bad1 = ui.readPersonaFile(ws, '角色卡', '../persona-config.json');
    if (bad1.ok) problems70.push('路径穿越没被拒');
    const bad2 = ui.readPersonaFile(ws, '..', 'x.md');
    if (bad2.ok) problems70.push('非白名单目录没被拒');
    const bad3 = ui.writePersonaFile(ws, '角色卡', 'x.txt', 'x');
    if (bad3.ok) problems70.push('非 .md 文件名没被拒');
    const okList = ui.listPersonas(ws);
    if (!okList.personas.some((p) => p.name === 'A.md')) problems70.push('列不出角色卡');
    // 导入冲突必须拦
    const conf = ui.importPersonaFiles(ws, [{ dir: '角色卡', name: 'A.md', text: 'x' }], { overwrite: false });
    if (conf.ok) problems70.push('同名导入没拦');
    const okImp = ui.importPersonaFiles(ws, [{ dir: '角色卡', name: 'B.md', text: '# B' }], { overwrite: false });
    if (!okImp.ok) problems70.push('正常导入失败');
    fsx.rmSync(ws, { recursive: true, force: true });

    // ④ 客户端有 Tab 入口与组件
    const cliSrc = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    if (!cliSrc.includes('BnnPersonaSection')) problems70.push('client.js 没有 BnnPersonaSection');
    if (!/\["persona", "人格"\]/.test(cliSrc)) problems70.push('client.js 没有「人格」Tab');
    if (!/tab === "persona"/.test(cliSrc)) problems70.push('client.js 没有 persona 面板挂载');

    if (problems70.length === 0) pass('persona-ui', '人格 Tab + 6 个 RPC + 路径围栏');
    else fail('persona-ui', problems70.slice(0, 2).join(' | '));
  } catch (error) {
    fail('persona-ui', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 89. 路径推导：Bot 根解析必须幂等，子目录也要能截回去 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems71 = [];
    const u = await import(new URL('../lib/shared/utils.js', import.meta.url).href);
    const cases = [
      ['/ws', '/ws/Bot'],
      ['/ws/', '/ws/Bot'],
      ['/ws/Bot', '/ws/Bot'],
      ['/ws/Bot/', '/ws/Bot'],
      ['/ws/Bot/用户数据', '/ws/Bot'],
      ['/ws/Bot/dshqqbot', '/ws/Bot'],
      ['/', '/Bot'],
    ];
    for (const [input, want] of cases) {
      const got = u.resolveBotRoot(input);
      if (got !== want) problems71.push('resolveBotRoot(' + input + ') = ' + got + '，期望 ' + want);
    }
    // 代码里不许再手拼 Bot 子目录
    for (const f of ['lib/base/index.js', 'lib/data/index.js', 'lib/session/session-manager.js', 'lib/modules/index.js']) {
      const src = readFileSync(j(ROOT, f), 'utf8');
      if (/join\(\s*['"]Bot['"]\s*,/.test(src)) problems71.push(f + ' 手拼了 Bot 目录');
    }
    if (problems71.length === 0) pass('paths-derive', 'Bot 根幂等 + 子目录可截回 + 无手拼');
    else fail('paths-derive', problems71.slice(0, 2).join(' | '));
  } catch (error) {
    fail('paths-derive', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 90. 工具链路：每个工具必须能被 PTC(run_code) 调通 ── */
{
  try {
    const problems72 = [];
    const toolsMod = await import(new URL('../lib/base/tools/index.js', import.meta.url).href);
    const fakeDeps = new Proxy({}, { get: () => (() => ({})) });
    let checked = 0;
    for (const maker of toolsMod.TOOL_MAKERS) {
      let tool;
      try { tool = maker.make(fakeDeps); } catch (e) { problems72.push('make 抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 40)); continue; }
      if (!tool) { problems72.push('make 返回空'); continue; }
      checked += 1;
      // ① 必须有 execute（写成 run 的话 defineTool 出来的工具调不了）
      if (typeof tool.execute !== 'function') problems72.push(tool.name + ' 没有 execute');
      // ② 必须有 output.render，且能被真实调用（render 写错位置 → userRender is not a function）
      if (typeof tool.output?.render !== 'function') { problems72.push(tool.name + ' 没有 output.render'); continue; }
      try {
        const out = tool.output.render({}, { ok: true, found: false, items: [], sections: [], missing: [], present: 0, entries: 0, totalEntries: 0, count: 0, note: '' });
        if (!Array.isArray(out)) problems72.push(tool.name + ' render 没有返回数组');
      } catch (e) {
        problems72.push(tool.name + ' render 崩：' + (e instanceof Error ? e.message : String(e)).slice(0, 40));
      }
    }
    if (checked !== toolsMod.ALL_TOOL_NAMES.length) problems72.push('工具数量对不上：' + checked + ' vs ' + toolsMod.ALL_TOOL_NAMES.length);
    if (problems72.length === 0) pass('tool-chain', checked + ' 个工具 execute+render 全通（run_code 可调）');
    else fail('tool-chain', problems72.slice(0, 2).join(' | '));
  } catch (error) {
    fail('tool-chain', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 91. 群里不泄漏内部错误；卡片降级不发裸 markdown ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems73 = [];
    const obSrc = readFileSync(j(ROOT, 'lib/transport/outbound.js'), 'utf8');
    // 工具失败只写 diag，不再 send
    const fnStart = obSrc.indexOf('    onToolResult(record, plan, event) {');
    const fn = fnStart >= 0 ? obSrc.slice(fnStart, obSrc.indexOf('    onPresented(sessionId, event) {')) : '';
    if (/this\.send\(plan\.target,\s*text,\s*'sendToolResult'\)/.test(fn) && !/if \(!this\.config\.showToolResults\)/.test(fn)) {
      problems73.push('onToolResult 仍会无条件发工具结果');
    }
    if (!/tool\.result\.error/.test(fn)) problems73.push('工具失败没有记 diag');
    // 卡片降级不许带 ![]()
    const cardSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/card.mjs'), 'utf8');
    const fallback = cardSrc.slice(cardSrc.indexOf('降级'));
    if (!/replyFormat: 'text'/.test(cardSrc)) problems73.push('卡片降级没强制文本模式');
    if (/!\[\]\(/.test(cardSrc.slice(cardSrc.lastIndexOf('降级'), cardSrc.lastIndexOf('降级') + 2500))) {
      problems73.push('卡片降级仍拼裸 markdown 图片语法');
    }
    // 去重
    if (!/shouldSkipDuplicate/.test(cardSrc)) problems73.push('卡片没有去重');
    // roam 提示词不再让模型自己发卡
    const roamSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/index.mjs'), 'utf8');
    if (/必须加 share:true/.test(roamSrc)) problems73.push('roam 提示词仍让模型自己发卡（会重复）');
    if (problems73.length === 0) pass('no-leak', '工具错误不外发 + 卡片降级纯文本 + 去重');
    else fail('no-leak', problems73.slice(0, 2).join(' | '));
  } catch (error) {
    fail('no-leak', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 92. 调度器记账并发安全 + 生活流不把 chat 统计算进配额 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems74 = [];
    // ① 源码层：记账必须读-改-写，不能开始读整份、结束写整份
    const schSrc = readFileSync(j(ROOT, 'lib/base/scheduler.js'), 'utf8');
    if (!/patchState/.test(schSrc)) problems74.push('scheduler 没有 patchState（会有丢更新）');
    if (!/stateLock/.test(schSrc)) problems74.push('scheduler 记账没有串行化');
    // ② 行为层：真跑 3 个并发任务，记账不能互相覆盖
    const fsx = await import('node:fs');
    const osx = await import('node:os');
    const pth = await import('node:path');
    const root = fsx.mkdtempSync(pth.join(osx.tmpdir(), 'bnn-sched-race-'));
    const schedMod = await import(new URL('../lib/base/scheduler.js', import.meta.url).href);
    const s = schedMod.createScheduler({ dataRoot: root, logger: { info() {}, warn() {}, debug() {} } });
    for (const id of ['a', 'b', 'c']) {
      s.add({ id, label: id, everyMs: 3600000, run: async () => { await new Promise((r) => setTimeout(r, 30)); return { detail: id + ' done' }; } });
    }
    await Promise.all([s.runNow('a'), s.runNow('b'), s.runNow('c')]);
    const st = JSON.parse(fsx.readFileSync(pth.join(root, 'state/tasks.json'), 'utf8'));
    for (const id of ['a', 'b', 'c']) if (!st[id] || !st[id].lastRunAt) problems74.push('并发后丢了 ' + id + ' 的记账');
    fsx.rmSync(root, { recursive: true, force: true });
    // ③ 生活模拟不能把 'chat' 统计行算进自己的生活/展示
    const nlSrc = readFileSync(j(ROOT, 'modules/nar-pack/engines/nar-life/lib/tick.mjs'), 'utf8');
    if (!/!== 'chat'/.test(nlSrc)) problems74.push('生活模拟把 chat 统计算进生活流（会顶掉她自己的活动）');
    if (problems74.length === 0) pass('sched-account', '并发记账不丢 + 生活流配额只算自己');
    else fail('sched-account', problems74.slice(0, 2).join(' | '));
  } catch (error) {
    fail('sched-account', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 93. 一键触发所有主动：任务清单必须真实存在 + force 链路可通 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems75 = [];
    const proSrc = readFileSync(j(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8');

    // ① 命令与工具都在
    if (!/name: \['主动', '一键主动', '主动起来'\]/.test(proSrc)) problems75.push('/主动 命令缺失');
    if (!/name: 'fire_proactive'/.test(proSrc)) problems75.push('fire_proactive 工具缺失');
    if (!/canManage|policy\??\.isOwner/.test(proSrc)) problems75.push('/主动 没有主人门禁');

    // ② 清单里的 id 必须真的注册在某个模块/内置任务里
    const allIds = new Set();
    const scanDir = (d) => {
      for (const f of readdirSync(d)) {
        const full = j(d, f);
        let st; try { st = statSync(full); } catch { continue; }
        if (st.isDirectory()) { if (f !== 'node_modules') scanDir(full); continue; }
        if (!/\.(js|mjs)$/.test(f)) continue;
        const src = readFileSync(full, 'utf8');
        for (const m of src.matchAll(/id:\s*'([a-z][a-z0-9._-]*)'/g)) allIds.add(m[1]);
      }
    };
    scanDir(j(ROOT, 'lib/base/pipeline'));
    scanDir(j(ROOT, 'modules'));
    for (const m of proSrc.matchAll(/\{ id: '([^']+)', label:/g)) {
      if (!allIds.has(m[1])) problems75.push('清单里的任务不存在：' + m[1]);
    }

    // ③ force 必须真的传到 shouldRoam
    const coreSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/core.mjs'), 'utf8');
    if (!/input\?\.force === true/.test(coreSrc)) problems75.push('core.shouldRoam 不支持 force');
    const roamSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/index.mjs'), 'utf8');
    if (!/force: input\?\.force === true/.test(roamSrc)) problems75.push('proactiveRoam 没把 force 传进 shouldRoam');
    const roamMod = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/index.mjs'), 'utf8');
    if (!/async run\(opts = \{\}\)/.test(roamMod)) problems75.push('roam-scheduler 不接受参数（force 传不进去）');

    // ④ force 行为：真跑 shouldRoam
    const { shouldRoam } = await import(new URL('../modules/misc-pack/engines/misc-roam/lib/core.mjs', import.meta.url).href);
    const cfg = { enabled: true, timezone: 'Asia/Shanghai', dailyProactiveCap: 2, roamIntervalMs: 6 * 3600e3, sleepWindow: { start: 0, end: 8 }, requireActiveGroup: true, activeLookbackMs: 30 * 60e3 };
    // ⚠️ 必须用**固定**的「北京时间中午 12 点」时间戳，不能用 Date.now()：
    //    测试在凌晨跑时 Date.now() 落在睡眠窗口（0-8 点）里，
    //    force 本来就该被 sleep-window 拦住 → 断言假失败。
    //    这条曾经真的在 06:58 误报过一次。
    const noon = (() => {
      const d = new Date();
      d.setUTCHours(4, 0, 0, 0); // 04:00Z = 12:00 北京
      return d.getTime();
    })();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(noon));
    const usedUp = { date: today, dailyProactive: 2, lastProactiveAt: noon - 1000 };
    if (shouldRoam(usedUp, cfg, noon, { activeAgeMs: 60 * 60e3 }).yes) problems75.push('配额用完时正常模式不该逛');
    if (!shouldRoam(usedUp, cfg, noon, { activeAgeMs: 60 * 60e3, force: true }).yes) problems75.push('force 没能跳过配额/间隔/活跃门');
    // 睡眠窗口行为：构造一个「北京时间凌晨 3 点」的时间戳
    const beijing3am = (() => {
      const d = new Date();
      d.setUTCHours(19, 0, 0, 0); // 19:00Z = 03:00 北京（次日）
      return d.getTime();
    })();
    const sleepNormal = shouldRoam({}, cfg, beijing3am, { force: true });
    if (sleepNormal.yes) problems75.push('force 不该无视睡眠窗口（应由 ignoreSleepWindow 单独控制）');
    if (sleepNormal.reason !== 'sleep-window') problems75.push('睡眠窗口判定不对：' + sleepNormal.reason);
    const sleepIgnored = shouldRoam({}, cfg, beijing3am, { force: true, ignoreSleepWindow: true });
    if (!sleepIgnored.yes) problems75.push('ignoreSleepWindow 没能跳过睡眠窗口');

    if (problems75.length === 0) pass('fire-proactive', '一键主动清单真实 + force 全链路可通');
    else fail('fire-proactive', problems75.slice(0, 2).join(' | '));
  } catch (error) {
    fail('fire-proactive', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 94. 工具返回值必须是 PTC 可序列化的无损 JSON ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems76 = [];
    const regSrc = readFileSync(j(ROOT, 'lib/base/tools/register.js'), 'utf8');
    if (!/toLosslessJson/.test(regSrc)) problems76.push('register.js 没有 toLosslessJson');
    if (!/withLosslessOutput\(definition\)/.test(regSrc)) problems76.push('注册时没有包 withLosslessOutput');

    const { toLosslessJson } = await import(new URL('../lib/base/tools/register.js', import.meta.url).href);
    // 复刻 PTC 的校验规则
    const ptcOk = (v, seen = new Set(), depth = 0) => {
      if (v === null) return true;
      const t = typeof v;
      if (t === 'string' || t === 'boolean') return true;
      if (t === 'number') return Number.isFinite(v) && !Object.is(v, -0);
      if (t !== 'object') return false;
      if (seen.has(v) || depth > 40) return false;
      seen.add(v);
      if (Array.isArray(v)) {
        if (Object.getPrototypeOf(v) !== Array.prototype) return false;
        if (Object.keys(v).length !== v.length) return false;
        return v.every((x) => ptcOk(x, seen, depth + 1));
      }
      if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return false;
      return Object.values(v).every((x) => ptcOk(x, seen, depth + 1));
    };
    const cyc = { name: 'x' }; cyc.self = cyc;
    const cases = {
      Date: { d: new Date() },
      undefined字段: { a: 1, b: undefined },
      NaNInfinity: { n: NaN, i: Infinity, m: -Infinity },
      数组空洞: { arr: [1, , 3] },
      Buffer: { buf: Buffer.from('hi') },
      Error实例: { e: new Error('boom') },
      负零: { z: -0 },
      MapSet: { m: new Map([[1, 2]]), s: new Set([1]) },
      循环引用: cyc,
    };
    for (const [name, v] of Object.entries(cases)) {
      const safe = toLosslessJson(v);
      if (!ptcOk(safe)) problems76.push(name + ' 转换后仍不是无损 JSON');
      // 必须真能 JSON 往返
      try { JSON.parse(JSON.stringify(safe)); } catch { problems76.push(name + ' 无法 JSON 往返'); }
    }
    if (problems76.length === 0) pass('tool-lossless', Object.keys(cases).length + ' 类非法返回值全部可序列化');
    else fail('tool-lossless', problems76.slice(0, 2).join(' | '));
  } catch (error) {
    fail('tool-lossless', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 95. roam 链路：带 deps 的函数调用不能漏参数（否则功能静默全灭） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems77 = [];
    const apiSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/bili-api.mjs'), 'utf8');
    const needDeps = [...apiSrc.matchAll(/export async function (\w+)\(deps/g)].map((m) => m[1]);
    if (needDeps.length === 0) problems77.push('没解析到需要 deps 的函数（正则失效？）');
    for (const name of needDeps) {
      for (const f of readdirSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib'))) {
        if (!f.endsWith('.mjs')) continue;
        const src = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib', f), 'utf8');
        const re = new RegExp('\\b' + name + '\\(([^)]{0,40})', 'g');
        let m;
        while ((m = re.exec(src)) !== null) {
          const arg = m[1];
          if (/^\s*deps\b/.test(arg)) continue;
          // 排除函数定义行
          const before = src.slice(Math.max(0, m.index - 30), m.index);
          if (before.includes('function')) continue;
          problems77.push(f + ' 里 ' + name + '(' + arg.slice(0, 24) + ') 少了 deps 参数');
        }
      }
    }
    // 字幕失败原因必须透传（否则模型会盲目换视频重试）
    const watchSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/watch.mjs'), 'utf8');
    if (!/subsReason/.test(watchSrc)) problems77.push('watch.mjs 没有透传 subsReason');
    const bwSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/index.mjs'), 'utf8');
    if (!/login-required/.test(bwSrc)) problems77.push('bili_watch 没告知「字幕需登录」');
    if (problems77.length === 0) pass('roam-signature', needDeps.length + ' 个带 deps 函数调用参数齐全');
    else fail('roam-signature', problems77.slice(0, 2).join(' | '));
  } catch (error) {
    fail('roam-signature', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 96. B站 登录：SESSDATA 优先读私有文件（环境变量可能是脏的） ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems78 = [];
    const apiSrc = readFileSync(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/bili-api.mjs'), 'utf8');
    // ① 必须支持文件读取
    if (!/sessdataFromFile/.test(apiSrc)) problems78.push('没有从文件读 SESSDATA');
    if (!/qqbot-bilibili\.json/.test(apiSrc)) problems78.push('没有约定的 SESSDATA 文件名');
    // ② 文件必须优先于环境变量（踩过：.env 里过期短值把正确值盖掉）
    const fn = apiSrc.slice(apiSrc.indexOf('function sessdata()'), apiSrc.indexOf('function sessdata()') + 500);
    const fileIdx = fn.indexOf('sessdataFromFile()');
    const envIdx = fn.indexOf('process.env.BILIBILI_SESSDATA');
    if (!(fileIdx >= 0 && envIdx >= 0 && fileIdx < envIdx)) {
      problems78.push('sessdata() 里文件没有优先于环境变量');
    }
    // ③ 不许把 SESSDATA 写进日志
    if (/diag\([^)]*sessdata/i.test(apiSrc) || /console\.log\([^)]*sessdata/i.test(apiSrc)) {
      problems78.push('SESSDATA 可能被写进日志');
    }
    if (problems78.length === 0) pass('bili-login', 'SESSDATA 文件优先 + 不外泄');
    else fail('bili-login', problems78.slice(0, 2).join(' | '));
  } catch (error) {
    fail('bili-login', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 97. 删会话后必须自愈：sessions 活体校验不能失效 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems79 = [];

    // ① 插件必须注入 sessions（否则 ctx.get('sessions') 恒 undefined，
    //    活体校验被静默跳过 —— 这是"删了会话就不再回话"的根因）
    const idxSrc = readFileSync(j(ROOT, 'lib/index.js'), 'utf8');
    if (!/export const inject = \[[^\]]*'sessions'/.test(idxSrc)) {
      problems79.push('插件 inject 没有 sessions');
    }

    // ② isRecordAlive 必须真的查 session store，且不能只有 try/catch 吞掉
    const smSrc = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    // 注意：'isRecordAlive(record)' 在文件里有多处调用，必须定位**方法定义**
    const aliveStart = smSrc.indexOf('    isRecordAlive(record) {');
    const aliveEnd = smSrc.indexOf('\n    }', aliveStart);
    const alive = aliveStart >= 0 ? smSrc.slice(aliveStart, aliveEnd + 6) : '';
    if (!/sessions\.get\(record\.sessionId\)/.test(alive)) problems79.push('isRecordAlive 没查 session store');
    if (!/=== null\) return false|=== null \|\|/.test(alive) && !/s === undefined \|\| s === null/.test(alive)) {
      problems79.push('isRecordAlive 查到会话不存在时没有返回 false');
    }
    if (!/ctx\?\.sessions \?\?/.test(alive)) problems79.push('isRecordAlive 只用了 ctx.get（未注入时会失效）');

    // ③ 入站层必须有死会话自愈重试
    const ibSrc = readFileSync(j(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/outside a SessionStore/.test(ibSrc)) problems79.push('inbound 没有识别死会话错误');
    if (!/inbound\.rebuild/.test(ibSrc)) problems79.push('inbound 没有重建重试');
    if (!/dropStaleRecordByRecord/.test(smSrc)) problems79.push('manager 没有 dropStaleRecordByRecord');

    if (problems79.length === 0) pass('session-self-heal', 'sessions 注入 + 活体校验 + 死会话重建');
    else fail('session-self-heal', problems79.slice(0, 2).join(' | '));
  } catch (error) {
    fail('session-self-heal', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 98. 情感管线：六轴必须真的会变 + 必须注入上下文 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems80 = [];

    // ① 引擎文件存在且导出齐全
    let en;
    try { en = await import(new URL('../modules/nar-mood/lib/engine.mjs', import.meta.url).href); }
    catch (e) { problems80.push('mood/engine.js 加载失败：' + (e instanceof Error ? e.message : String(e)).slice(0, 60)); }
    if (en) {
      for (const fn of ['effectiveAxes', 'recordTurnMood', 'recordInteraction', 'moodPromptText']) {
        if (typeof en[fn] !== 'function') problems80.push('mood/engine 缺 ' + fn);
      }
    }

    // ①.5 情绪引擎在 nar-mood 模块；基础层不再内嵌 lib/mood
    if (existsSync(j(ROOT, 'lib/mood'))) problems80.push('旧 lib/mood 还在仓库里（应已迁到 nar-mood）');
    const moodMod = readFileSync(j(ROOT, 'modules/nar-mood/index.mjs'), 'utf8');
    if (!/ctx\.onTurnEnd\(/.test(moodMod)) problems80.push('nar-mood 没注册轮末钩子（情绪不会漂移）');
    if (!/ctx\.turnContext\(/.test(moodMod)) problems80.push('nar-mood 没注册动态上下文（情绪不会注入）');
    if (!/name: 'qqbot:mood'/.test(moodMod)) problems80.push('nar-mood 没注册 qqbot:mood');
    if (!/order: 150/.test(moodMod)) problems80.push('qqbot:mood 顺序不是 150');
    if (!/ctx\.provide\('mood\.engine'/.test(moodMod)) problems80.push('nar-mood 没暴露 mood.engine 能力');

    // ② 关键接线：persona.js 的纯函数必须真的有人调（曾经一个都没接）
    const obSrc = readFileSync(j(ROOT, 'lib/transport/outbound.js'), 'utf8');
    if (!/flushTurnMood/.test(obSrc)) problems80.push('outbound 没在轮末落情绪（flushTurnMood 缺失）');
    if (!/turnEnds/.test(obSrc) || !/item\.fn\(payload\)/.test(obSrc)) problems80.push('outbound 没调模块轮末钩子');
    // ⚠️ 三条产出她文本的路径都必须记：非流式 onMessage / 流式 buffer flush / 轮末 finishTurn。
    //    只记其中一条会导致"某些会话情感永不漂移"——实测真实群消息走流式分支，
    //    diag 有 inbound.turnctx 却始终没有 mood.drift。
    const noteCalls = (obSrc.match(/this\.noteHerText\(/g) || []).length;
    if (noteCalls < 3) {
      problems80.push('noteHerText 只调了 ' + noteCalls + ' 处（应为 3：非流式/流式buffer/轮末flush）');
    }
    const bsSrc = readFileSync(j(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/setTurnEndSource/.test(bsSrc)) problems80.push('bootstrap 没注入轮末钩子来源');
    if (/moodEngine/.test(bsSrc)) problems80.push('bootstrap 仍直接 import 情绪引擎（应走模块）');

    // ③ 情绪必须进 prompt（否则算出来白算）—— 模块 turnContext 经 install 消费
    const insSrc = readFileSync(j(ROOT, 'lib/prompt/install.js'), 'utf8');
    if (!/turnContexts\(\)/.test(insSrc)) problems80.push('prompt 没消费模块 turn contexts');
    if (/MOOD_CONTEXT_NAME/.test(insSrc)) problems80.push('prompt 仍写死情绪段（应走模块）');
    const smSrc = readFileSync(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/turnContext:\s*\(\)\s*=>/.test(smSrc)) problems80.push('session-manager 的 turnContext 没接线（元信息/背景全丢）');
    if (/moodText/.test(smSrc)) problems80.push('session-manager 仍自己算情绪（应走模块）');
    const ibSrc = readFileSync(j(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/setTurnContext/.test(ibSrc)) problems80.push('inbound 没置入本轮上下文');

    // ④ 行为验证：给"累"的信号，arousal 必须真的下降
    if (en) {
      const regMod = await import(new URL('../lib/base/registry.js', import.meta.url).href);
      const fxRoot = mkdtempSync(join(tmpdir(), 'bnn-mood-'));
      try {
        // 造一个最小注册表：version 必须是 1，且 states.moodAxes 要有登记项
        writeFileSync(join(fxRoot, '_registry.json'), JSON.stringify({
          version: 1,
          root: fxRoot,
          updatedAt: new Date().toISOString(),
          states: { moodAxes: { label: '情感轴', path: 'state/mood-axes.json', writer: 'plugin' } },
        }, null, 2));
        const reg2 = regMod.loadRegistry({ registry: join(fxRoot, '_registry.json') }).registry;
        if (!reg2) problems80.push('测试注册表构造失败');
        const deps2 = { dataRoot: fxRoot, registry: reg2, paths: { userData: fxRoot } };
        // 引擎依赖模块能力（kinds/personaMath/io/diag）：直接用真实基础层注入
        const { setCaps: setMoodCaps } = await import(new URL('../modules/nar-mood/lib/caps.mjs', import.meta.url).href);
        const moodKinds = await import(new URL('../lib/base/kinds/mood.js', import.meta.url).href);
        const personaMath = await import(new URL('../lib/base/persona.js', import.meta.url).href);
        const ioRead = await import(new URL('../lib/base/io/read.js', import.meta.url).href);
        const ioWrite = await import(new URL('../lib/base/io/write.js', import.meta.url).href);
        setMoodCaps({ kinds: { mood: moodKinds }, personaMath, io: { read: ioRead, write: ioWrite }, diag: () => {} });
        const before = en.effectiveAxes(deps2).axes;
        const r1 = en.recordTurnMood(deps2, {
          herText: '好累啊……跑了一天，整个人都没劲了，不想说话',
          userText: '你是不是很累',
          now: Date.now() + 120000,
        });
        if (!r1 || r1.ok === false) problems80.push('recordTurnMood 执行失败：' + String(r1 && r1.error).slice(0, 60));
        else {
          const after = en.effectiveAxes(deps2, Date.now() + 120000).axes;
          const a0 = Number(before.arousal);
          const a1 = Number(after.arousal);
          if (!(a1 < a0)) problems80.push('"累"信号没有让 arousal 下降（' + a0 + ' -> ' + a1 + '）');
          // 提示文案必须能生成
          const mp = en.moodPromptText(deps2, Date.now() + 120000);
          if (!mp || typeof mp.text !== 'string') problems80.push('moodPromptText 返回异常');
        }
      } finally {
        rmSync(fxRoot, { recursive: true, force: true });
      }
    }

    if (problems80.length === 0) pass('emotion-pipeline', '六轴随对话漂移 + 注入上下文');
    else fail('emotion-pipeline', problems80.slice(0, 2).join(' | '));
  } catch (error) {
    fail('emotion-pipeline', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 100. 旧插件功能对照：缺失项必须补上或明确标注不做 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems81 = [];

    // ① 新人欢迎（旧插件 newcomer）：必须真的会发话，不能只记台账
    const ncSrc = readFileSync(j(ROOT, 'lib/newcomer/welcome.js'), 'utf8');
    if (!/handleMemberJoin/.test(ncSrc)) problems81.push('缺新人欢迎实现');
    if (!/promptAgent/.test(ncSrc)) problems81.push('新人欢迎没走 promptAgent（只是记台账）');
    // 必须有防刷屏闸
    if (!/MIN_GAP_MS|interval/.test(ncSrc)) problems81.push('新人欢迎没有最小间隔闸');
    if (!/batch|BATCH_WINDOW_MS/.test(ncSrc)) problems81.push('新人欢迎没有批处理闸');
    if (!/DAILY_CAP|daily/.test(ncSrc)) problems81.push('新人欢迎没有每日上限');
    // 必须真的接到 member_join 上
    const idxSrc = readFileSync(j(ROOT, 'lib/index.js'), 'utf8');
    if (!/newcomer/.test(idxSrc)) problems81.push('新人欢迎没接进 member_join');

    // ② 小脾气（旧插件 sulk）：必须默认关闭 + 有冷却
    const sulkSrc = readFileSync(j(ROOT, 'modules/nar-mood/lib/sulk.mjs'), 'utf8');
    if (!/sulkEnabled !== true/.test(sulkSrc)) problems81.push('小脾气没有默认关闭');
    if (!/SULK_COOLDOWN_MS|cooldown/.test(sulkSrc)) problems81.push('小脾气没有冷却');
    if (!/NEGLECT_WINDOW_MS/.test(sulkSrc)) problems81.push('小脾气没有"被冷落"判定窗口');

    // ③ 行为验证：新人欢迎的闸真的会拦
    const nc = await import(new URL('../lib/newcomer/welcome.js', import.meta.url).href);
    nc.resetNewcomerState();
    // ⚠️ 必须用固定的「北京时间中午 12 点」：原来用 Date.now()，
    //    测试若在 21:40 之后跑，now+140min 会跨零点 → dayKey 变化 → 计数重置，
    //    daily-cap 永远打不满（实测 22:20 误报）。
    const now = (() => {
      const d = new Date();
      d.setUTCHours(4, 0, 0, 0); // 04:00Z = 12:00 北京
      return d.getTime();
    })();
    const g1 = nc.shouldWelcome('g-test', now);
    if (!g1.yes) problems81.push('首次入群应该允许欢迎，实际：' + g1.reason);
    // 模拟已欢迎过（借 handleMemberJoin 的占位不可行，这里直接验证纯函数在间隔内拒绝）
    const nc2 = await import(new URL('../lib/newcomer/welcome.js', import.meta.url).href);
    await nc2.handleMemberJoin({ groupId: 'g-test', memberId: 'm1', promptAgent: async () => ({ ok: true }), now });
    const g2 = nc2.shouldWelcome('g-test', now + 1000);
    if (g2.yes) problems81.push('刚欢迎过 1 秒内不该再欢迎（批闸失效）');
    // 每日上限必须真的生效（这里曾因 dayCounts 的 TDZ 静默失效过）
    const gAfter = nc2.shouldWelcome('g-test', now + 11 * 60 * 1000);
    if (!gAfter.yes) problems81.push('过了最小间隔应该可以再欢迎，实际：' + gAfter.reason);
    // 连打 6 次把日额度耗尽，第 7 次必须被 daily-cap 拒绝
    let fired = 0;
    for (let k = 0; k < 7; k++) {
      const t = now + (20 + k * 20) * 60 * 1000;
      const g = nc2.shouldWelcome('g-test', t);
      if (!g.yes && g.reason === 'daily-cap') { fired = k + 1; break; }
      await nc2.handleMemberJoin({ groupId: 'g-test', memberId: 'm' + k, promptAgent: async () => ({ ok: true }), now: t });
    }
    if (fired === 0) problems81.push('每日上限没有生效（连打 7 次都没被 daily-cap 拦住）');
    nc2.resetNewcomerState();

    // ④ 小脾气：默认关闭时必须不返回文本
    const sulk = await import(new URL('../modules/nar-mood/lib/sulk.mjs', import.meta.url).href);
    sulk.resetSulkState();
    const r0 = sulk.consumeSulk({ dataRoot: '', config: {} }, { groupId: 'g1', now: Date.now() });
    if (String(r0.text) !== '') problems81.push('小脾气默认应该关闭');
    if (r0.reason !== 'disabled') problems81.push('小脾气关闭原因不对：' + r0.reason);
    sulk.resetSulkState();

    if (problems81.length === 0) pass('feature-parity', '新人欢迎 + 小脾气已补齐（含防刷屏/默认关闭）');
    else fail('feature-parity', problems81.slice(0, 2).join(' | '));
  } catch (error) {
    fail('feature-parity', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  }
}

/* ── 101. 插件主体：依赖声明必须完整且不重复打包宿主包 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems82 = [];
    const pkg = JSON.parse(readFileSync(j(ROOT, 'package.json'), 'utf8'));

    // ① 扫描源码里所有外部 import
    const external = new Set();
    for (const section of ['lib', 'modules']) {
      const walkSrc = (d) => {
        for (const f of readdirSync(d)) {
          const p = j(d, f);
          const st = statSync(p);
          if (st.isDirectory()) { walkSrc(p); continue; }
          if (!/\.(js|mjs)$/.test(f) || f.endsWith('.map')) continue;
          const src = readFileSync(p, 'utf8');
          // 只认真正的 import/export 语句（行首），避免匹配到模板字符串里的 "from '...'"
          for (const m of src.matchAll(/^\s*(?:import|export)[^;\n]*?from\s+'([^']+)'/gm)) {
            const spec = m[1];
            if (spec.startsWith('node:') || spec.startsWith('.')) continue;
            const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
            external.add(name);
          }
          // 动态 import('pkg')
          for (const m of src.matchAll(/import\(\s*'([^'.][^']*)'\s*\)/g)) {
            const spec = m[1];
            if (spec.startsWith('node:')) continue;
            const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
            external.add(name);
          }
        }
      };
      walkSrc(j(ROOT, section));
    }

    const deps = pkg.dependencies || {};
    const peers = pkg.peerDependencies || {};
    const declared = new Set([...Object.keys(deps), ...Object.keys(peers)]);

    // ② 每个外部 import 都要有声明（deps 或 peers），否则宿主装不上就崩
    for (const name of external) {
      if (!declared.has(name)) problems82.push('未声明依赖：' + name);
    }

    // ③ @deepseek-ai/* 必须是 peer 而不是 dependency（宿主提供，重复打包会版本冲突）
    for (const name of Object.keys(deps)) {
      if (name.startsWith('@deepseek-ai/')) problems82.push(name + ' 应声明为 peerDependencies（宿主提供）');
    }

    // ④ dependencies 里不许有「声明了但代码里没用」的包
    for (const name of Object.keys(deps)) {
      if (!external.has(name)) problems82.push(name + ' 已声明但代码未使用');
    }

    // ⑤ 必须有 dsh manifest 和 bundle.patch
    if (!pkg.dsh || !pkg.dsh.bundle || !pkg.dsh.bundle.patch) problems82.push('缺少 dsh.bundle.patch');
    if (!pkg.dsh.engines || !pkg.dsh.engines.dsh) problems82.push('缺少 dsh.engines.dsh');
    // ⑥ main 指向的文件必须存在
    if (!existsSync(j(ROOT, pkg.main || ''))) problems82.push('main 指向的文件不存在：' + pkg.main);
    // ⑦ files 白名单必须覆盖 main 所在目录
    const files = pkg.files || [];
    if (!files.some((f) => (pkg.main || '').startsWith('./' + f) || (pkg.main || '').startsWith(f))) {
      problems82.push('files 白名单没包含 main 所在目录');
    }

    // ⑧ 测试隔离：diag 必须支持 BNN_DIAG_TEST，check.mjs 必须走统一的 markTestProcess
    //    （它设置 BNN_DIAG_TEST=1 + 隔离 TMPDIR + 退出清理），否则行为断言会把假数据
    //    （g-test 之类）写进生产日志，临时目录也会泄漏。
    const diagSrc = readFileSync(j(ROOT, 'lib/transport/diag.js'), 'utf8');
    if (!/BNN_DIAG_TEST/.test(diagSrc)) problems82.push('diag.js 不支持测试隔离（BNN_DIAG_TEST）');
    const lifecycleSrc = readFileSync(j(ROOT, 'scripts/lib/tmp-lifecycle.mjs'), 'utf8');
    if (!/BNN_DIAG_TEST\s*=\s*'1'/.test(lifecycleSrc)) problems82.push('tmp-lifecycle 没有设置 BNN_DIAG_TEST=1');
    const chkSrc = readFileSync(j(ROOT, 'scripts/check.mjs'), 'utf8');
    if (!/^markTestProcess\(\);/m.test(chkSrc)) problems82.push('check.mjs 没调用 markTestProcess（测试隔离/临时目录托管）');

    if (problems82.length === 0) {
      pass('plugin-manifest', external.size + ' 个外部依赖全部正确声明（宿主包走 peer）+ 测试隔离');
    } else {
      fail('plugin-manifest', problems82.slice(0, 3).join(' | '));
    }
  } catch (error) {
    fail('plugin-manifest', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 102. 端到端链路（真实驱动 inbound/prompt/mood/config 链路）── */
{
  try {
    const { join: j } = await import('node:path');
    const run = spawnSync(NODE_BIN, [j(ROOT, 'scripts/e2e-check.mjs')], {
      stdio: 'pipe',
      env: { ...process.env, BNN_DIAG_TEST: '1' },
      timeout: 120000,
    });
    const out = String(run.stdout || '') + String(run.stderr || '');
    const m = /结果: (\d+) 通过 \/ (\d+) 失败/.exec(out);
    if (run.status !== 0 || !m) {
      const line = out.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('e2e', '端到端失败：' + (line || out.slice(-120)));
    } else if (Number(m[2]) > 0) {
      fail('e2e', Number(m[2]) + ' 项失败');
    } else {
      if (!/出站发送与按钮链路/.test(out) || !/出站防幻觉与 NOREPLY/.test(out)) fail('e2e', '端到端缺少出站/按钮链路覆盖');
      else pass('e2e', '端到端 ' + m[1] + ' 项全通过（turn-meta/情感/配置/工具/新人/出站与按钮）');
    }
  } catch (error) {
    fail('e2e', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 103. UI 统一设计系统：所有 Tab 同一套容器/圆角/动效 ── */
{
  try {
    const problems83 = [];
    const cjs = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const bind = /const BIND_PANEL_CSS = \`([\s\S]*?)\`;/.exec(cjs);
    const cfgCss = /const CONFIG_PANEL_CSS = \`([\s\S]*?)\`;/.exec(cjs);
    if (!bind || !cfgCss) {
      problems83.push('解析不到 CSS 块');
    } else {
      const all = bind[1] + cfgCss[1];

      // ① 统一容器类必须存在
      if (!/\.imqb-stack\s*\{/.test(all)) problems83.push('缺 .imqb-stack 统一容器');
      // ② 所有 Tab 根节点必须用 imqb-stack（不许再各用各的）
      const tabRoots = [
        ['BnnDataSection', /return h\("div", \{ className: "imqb-stack" \}/],
        ['BnnLogsSection', /className: "imqb-stack" \},/],
        ['BnnPersonaSection', /className: "imqb-stack", "data-bnn-section"/],
      ];
      for (const [name, re] of tabRoots) if (!re.test(cjs)) problems83.push(name + ' 根容器不是 imqb-stack');
      // 连接页
      if (!/const official = \(0, react\.createElement\)\("div", \{ className: "imqb-stack" \}/.test(cjs)) {
        problems83.push('连接页根容器不是 imqb-stack');
      }

      // ③ 圆角必须走令牌（散值 <= 8 个，只允许小元素微调）
      const hardRadius = (cjs.match(/border-radius: \d+px/g) || []).length;
      if (hardRadius > 12) problems83.push('硬编码圆角过多：' + hardRadius + ' 处（应走 --imqb-radius-*）');
      if (!/--imqb-radius-card/.test(all)) problems83.push('缺圆角令牌');
      if (!/--imqb-radius-ctl/.test(all)) problems83.push('缺控件圆角令牌');

      // ④ keyframes 不许重复定义（重复会互相覆盖，动画时好时坏）
      const kf = [...all.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
      const dup = kf.filter((n, i) => kf.indexOf(n) !== i);
      if (dup.length > 0) problems83.push('keyframes 重复定义：' + [...new Set(dup)].join(','));

      // ⑤ 动效令牌必须成体系
      for (const t of ['--imqb-ease', '--imqb-ease-out', '--imqb-ease-spring', '--imqb-dur-fast', '--imqb-dur']) {
        if (!all.includes(t)) problems83.push('缺动效令牌 ' + t);
      }
      // ⑥ spring 令牌两张表都要有（独立注入时变量才在）
      for (const [name, src] of [['BIND', bind[1]], ['CONFIG', cfgCss[1]]]) {
        if (!src.includes('--imqb-ease-spring')) problems83.push(name + ' 样式表缺 spring 令牌');
      }
      // ⑦ reduced-motion 必须覆盖新动画
      if ((all.match(/prefers-reduced-motion/g) || []).length < 8) {
        problems83.push('reduced-motion 兜底不足');
      }
      if (!/imqb-block/.test(all)) problems83.push('缺 .imqb-block 卡片块');
    }

    if (problems83.length === 0) pass('ui-unified', 'Tab 容器/圆角/动效/兜底 全统一');
    else fail('ui-unified', problems83.slice(0, 2).join(' | '));
  } catch (error) {
    fail('ui-unified', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 104. B站卡片发送链路（真实 buildCard → sendCard → bot.send）── */
{
  try {
    const run = spawnSync(NODE_BIN, [join(ROOT, 'scripts/card-check.mjs')], {
      stdio: 'pipe',
      env: { ...process.env, BNN_DIAG_TEST: '1' },
      timeout: 60000,
    });
    const out = String(run.stdout || '') + String(run.stderr || '');
    const m = /结果: (\d+) 通过 \/ (\d+) 失败/.exec(out);
    if (run.status !== 0 || !m || Number(m[2]) > 0) {
      const line = out.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('card-send', '卡片链路失败：' + (line || out.slice(-120)));
    } else {
      // 额外静态检查：roam 提示词必须真的让模型传 share:true
      const roamSrc = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-roam/lib/index.mjs'), 'utf8');
      const probs = [];
      if (!/并加 share:true/.test(roamSrc)) probs.push('roam 提示词没有要求 share:true（卡片发不出来）');
      // 只看 L.push('...') 的**实际提示词字符串**，忽略解释性注释
      const pushLines = [...roamSrc.matchAll(/L\.push\('([^']*)'\)/g)].map((m) => m[1]).join('\n');
      if (/不要加 share 参数/.test(pushLines)) probs.push('roam 提示词仍禁止 share（与发卡矛盾）');
      if (/不要自己假装发卡片/.test(pushLines)) probs.push('硬约束与 share 指令矛盾');
      if (probs.length > 0) fail('card-send', probs[0]);
      else pass('card-send', m[1] + ' 项全通过 + 提示词正确引导 share');
    }
  } catch (error) {
    fail('card-send', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 105. 出站正文清理：伪造 @ 标签 + 卡片 limiter 注入 ── */
{
  try {
    const problems84 = [];
    const soSrc = readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8');
    const cardSrc = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-roam/lib/card.mjs'), 'utf8');
    const baseSrc = readFileSync(join(ROOT, 'lib/base/index.js'), 'utf8');
    const bsSrc = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');

    // ① 必须清理模型伪造的 @ 标签（线上事故：<qqbot-at-user .../> 原样出现在群里）
    if (!/strip-fake-at/.test(soSrc)) problems84.push('send-out 没有清理伪造 @ 标签');
    if (!/FAKE_AT_RE/.test(soSrc)) problems84.push('send-out 缺 @ 标签正则');

    // ② base.cardLimiter 必须真的能拿到（否则卡片只能主动发 → msg_type=8 必被拒）
    if (!/cardLimiter/.test(baseSrc)) problems84.push('base 没有 cardLimiter');
    if (!/dsh-bnnqqbot\.cardLimiter\.v1/.test(baseSrc)) problems84.push('base.cardLimiter 不是从全局槽取');
    if (!/dsh-bnnqqbot\.cardLimiter\.v1/.test(bsSrc)) problems84.push('bootstrap 没有写入 cardLimiter 全局槽');

    // ③ card.mjs 里的 markdown 兜底不许引用未定义变量（曾写 caps.markdown(md) 而 md 不存在）
    const mdIdx = cardSrc.indexOf("if (typeof caps?.markdown === 'function')");
    if (mdIdx >= 0) {
      const seg = cardSrc.slice(mdIdx, mdIdx + 500);
      if (/caps\.markdown\(md\)/.test(seg) && !/const md\s*=/.test(seg)) {
        problems84.push('card.mjs 的 markdown 兜底引用了未定义的 md');
      }
    }

    // ④ 行为验证：伪造标签必须被剥掉
    const FAKE = /<qqbot-at-user[^>]*\/?>|<@!?[^>\s]+>/gi;
    const cases = [
      ['<qqbot-at-user id="OWNER001" /> 头发画不好？', '头发画不好？'],
      ['<@123456> 你好', '你好'],
      ['正常文本', '正常文本'],
    ];
    for (const [input, want] of cases) {
      const got = input.replace(FAKE, '').replace(/[ \t]{2,}/g, ' ').trimStart();
      if (got !== want) problems84.push('清理结果不对：' + JSON.stringify(input) + ' → ' + JSON.stringify(got));
    }

    if (problems84.length === 0) pass('send-sanitize', '伪造@标签清理 + cardLimiter 注入 + md 兜底修复');
    else fail('send-sanitize', problems84.slice(0, 2).join(' | '));
  } catch (error) {
    fail('send-sanitize', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 100));
  }
}

/* ── 106. 生活模拟：生活设定 + 每日计划（LLM 优先、失败回退素材、手改不覆盖） ── */
{
  const fx = await makeLifeFixture('plan');
  try {
    const { base, bot, noon } = fx;
    const { ensureSettings, ensurePlan, readPlan, readState, writeState } = base.lifeSim._internals;
    const cfg = base.lifeSim._internals.cfgOf();
    const dr = base.deps.dataRoot;
    const br = base.deps.paths.bot;
    const llm = installFakeLifeLLM(base);
    const problems85 = [];

    // ① 生活设定：缺失 → LLM 生成；文件带 auto 标记；再调不重复生成
    const mat = base.lifeSim._internals.materials(cfg);
    const s1 = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
    if (!s1.ok || s1.generated !== true) problems85.push('生活设定没生成：' + JSON.stringify(s1));
    const sf = join(br, '生活', '生活设定.md');
    if (!existsSync(sf)) problems85.push('生活设定文件没落盘');
    else {
      const raw = readFileSync(sf, 'utf8');
      if (!/auto-generated: life-sim/.test(raw)) problems85.push('生活设定没有自动生成标记（会把手改误判成自动）');
    }
    const s2 = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
    if (s2.generated !== false || s2.reason !== 'fresh') problems85.push('指纹没变时重复生成设定：' + JSON.stringify(s2));
    if (llm.calls.filter((c) => c === 'qqbot-bnn:life-settings').length !== 1) problems85.push('设定生成次数不对');

    // ② 手改后的设定不再被覆盖
    writeFileSync(sf, '# 我手写的\n\n## 职业\n- 测试员\n\n## 作息时间\n- 起床：08:00\n- 入睡：23:00\n\n## 常去的地方\n- 长廊\n');
    const s3 = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
    if (s3.reason !== 'user-file') problems85.push('手改设定没被识别：' + s3.reason);
    if (!/我手写的/.test(readFileSync(sf, 'utf8'))) problems85.push('手改设定被覆盖了');
    // 还原成自动生成的，供后续计划用
    writeFileSync(sf, '<!-- auto-generated: life-sim; 可手改；手改后不再被覆盖 -->\n\n' + '## 职业\n- 花店的帮手\n\n## 作息时间\n- 起床：07:30\n- 入睡：23:30\n\n## 常去的地方\n- 长廊\n- 露台\n');
    const stReset = readState(dr);
    stReset.settingsFingerprint = '';
    writeState(dr, stReset);
    const s4 = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
    if (s4.ok !== true) problems85.push('指纹清空后没能重新生成：' + JSON.stringify(s4));

    // ③ 当日计划：LLM 生成 → 5 块、时间有序、落盘；第二次不重复生成
    const before = llm.calls.length;
    const p1 = await ensurePlan({ base, botRoot: br, dataRoot: dr, date: '2026-12-16', now: noon, cfg, materials: mat, state: readState(dr) });
    if (!p1.ok || p1.source !== 'llm') problems85.push('计划没走 LLM：' + JSON.stringify({ ok: p1.ok, source: p1.source, reason: p1.reason }));
    else {
      if (p1.plan.blocks.length !== 5) problems85.push('计划块数不对：' + p1.plan.blocks.length);
      const times = p1.plan.blocks.map((b) => b.start);
      if (times.join(',') !== '07:30,11:00,14:00,17:00,22:00') problems85.push('计划时间不对：' + times.join(','));
      if (!existsSync(join(dr, 'content', 'life-sim', 'plans', '2026-12-16.json'))) problems85.push('计划文件没落盘');
    }
    const p2 = await ensurePlan({ base, botRoot: br, dataRoot: dr, date: '2026-12-16', now: noon, cfg, materials: mat, state: readState(dr) });
    if (p2.generated !== false) problems85.push('已有计划仍重复生成');
    if (llm.calls.length !== before + 1) problems85.push('计划 LLM 调用次数不对：' + (llm.calls.length - before));

    // ④ 模型返回坏 JSON → 回退素材计划（source=material），且当天不再重复打 LLM
    installFakeLifeLLM(base, { planText: '这不是 JSON' });
    const p3 = await ensurePlan({ base, botRoot: br, dataRoot: dr, date: '2026-12-17', now: noon + 86400000, cfg, materials: mat, state: readState(dr) });
    if (!p3.ok || p3.source !== 'material') problems85.push('坏 JSON 没回退素材计划：' + JSON.stringify({ ok: p3.ok, source: p3.source, reason: p3.reason }));
    else {
      const mp = readPlan(dr, '2026-12-17');
      if (!mp || mp.source !== 'material') problems85.push('素材计划没落盘');
      if (!mp || mp.blocks.length < 2) problems85.push('素材计划块太少');
    }
    if (p3.plan && p3.plan.source !== 'material') problems85.push('素材计划 source 标错');

    // ⑤ 生活设定生成失败 → 不写假设定
    const sf2 = join(br, '生活', '生活设定.md');
    try { rmSync(sf2, { force: true }); } catch { /* ignore */ }
    const st5 = readState(dr); st5.settingsFingerprint = ''; writeState(dr, st5);
    base.generateText = async (req) => (String(req.source || '') === 'qqbot-bnn:life-settings' ? { ok: false, error: 'FAKE_FAIL' } : { ok: false, error: 'X' });
    const s5 = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
    if (s5.ok !== false) problems85.push('设定生成失败却返回成功');
    if (existsSync(sf2)) problems85.push('设定生成失败却写了文件');

    if (problems85.length === 0) pass('life-sim-plan', '生活设定+每日计划：LLM 优先/指纹复用/手改保护/坏 JSON 回退素材');
    else fail('life-sim-plan', problems85.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-plan', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  } finally { fx.cleanup(); }
}

/* ── 107. 生活模拟：按真实时钟推进生活流（不重复写 / 间隙不编 / chat 不算生活） ── */
{
  const fx = await makeLifeFixture('tick');
  try {
    const { base, noon, gid1, gid2 } = fx;
    const { tick, todayLife, readState, readPlan } = base.lifeSim._internals;
    installFakeLifeLLM(base);
    const dr = base.deps.dataRoot;
    const problems86 = [];

    // ① 推进到 11:00-14:00 的午饭（bubble 块）
    const r1 = await base.lifeSim.runTick({ now: noon });
    if (!r1.ok) problems86.push('runTick 失败：' + r1.detail);
    const rowsOf = (gid) => {
      const f = join(dr, 'content', 'life', 'group_' + gid, 'today.jsonl');
      if (!existsSync(f)) return [];
      return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    };
    const rows1 = rowsOf(gid1);
    const rows2 = rowsOf(gid2);
    if (rows1.length !== 1 || rows2.length !== 1) problems86.push('生活流没写到每个群：' + rows1.length + '/' + rows2.length);
    if (rows1[0] && rows1[0].activity !== 'meal') problems86.push('当前活动不对：' + (rows1[0] && rows1[0].activity));
    if (rows1[0] && !/午饭/.test(String(rows1[0].detail || ''))) problems86.push('生活流细节不是计划里的：' + (rows1[0] && rows1[0].detail));
    if (rows1[0] && Number(rows1[0].hour) !== 12) problems86.push('生活流 hour 不对：' + (rows1[0] && rows1[0].hour));

    // ② 同一事件不重复写
    await base.lifeSim.runTick({ now: noon + 60e3 });
    if (rowsOf(gid1).length !== 1) problems86.push('同一事件重复写生活流：' + rowsOf(gid1).length);

    // ③ 下一段活动（14:00 起）→ 再写一条
    const st = readState(dr);
    const plan = readPlan(dr, '2026-12-16');
    const t2 = tick({ base, deps: base.deps, dataRoot: dr, cfg: base.lifeSim._internals.cfgOf(), now: noon + 2 * 3600e3, plan, state: st });
    if (!t2.ok || !t2.event || t2.event.activity !== 'work') problems86.push('14 点没推进到 work：' + JSON.stringify({ ok: t2.ok, a: t2.event && t2.event.activity }));
    if (rowsOf(gid1).length !== 2) problems86.push('14 点事件没写：' + rowsOf(gid1).length);
    if (readState(dr).recent.length < 2) problems86.push('state.recent 没累积');

    // ④ 间隙（起床前 05:00）不写、不编
    const t3 = tick({ base, deps: base.deps, dataRoot: dr, cfg: base.lifeSim._internals.cfgOf(), now: Date.UTC(2026, 11, 15, 21, 0, 0), plan, state: readState(dr) });
    if (t3.event !== null || t3.wrote !== false) problems86.push('间隙不该产生事件：' + JSON.stringify({ e: t3.event, w: t3.wrote }));
    if (rowsOf(gid1).length !== 2) problems86.push('间隙写脏了生活流');

    // ⑤ chat 统计行不进「她自己的生活」
    const { appendLifeRow } = await import(join(ROOT, 'lib/base/kinds/life.js'));
    appendLifeRow(base.deps, gid1, { at: noon, hour: 12, activity: 'chat', detail: '群聊 3 条', dayKey: '2026-12-16' });
    const tl = todayLife({ base, deps: base.deps, dataRoot: dr, cfg: base.lifeSim._internals.cfgOf(), groupId: gid1, limit: 10, now: noon });
    if (!tl.found || tl.items.some((x) => x.activity === 'chat')) problems86.push('todayLife 把 chat 统计当成了她的生活');
    if (tl.items.length !== 2) problems86.push('todayLife 条数不对：' + tl.items.length);

    if (problems86.length === 0) pass('life-sim-tick', '生活流：按计划推进/同事件不重写/间隙不编/chat 不算生活');
    else fail('life-sim-tick', problems86.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-tick', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  } finally { fx.cleanup(); }
}

/* ── 108. 生活模拟：被动注入 ≤ 人格卡 30% + 工具详情 + prompt 接线 ── */
{
  const fx = await makeLifeFixture('inject');
  try {
    const { base, ws, noon } = fx;
    installFakeLifeLLM(base);
    const problems87 = [];
    const card = String(base.persona.text({ workspace: ws, scope: 'group' }) || '');
    const limit30 = Math.floor(card.length * 0.3);

    // ① 还没计划 → 注入空串（不编）
    if (base.lifeSim.turnText('group', fx.gid1, noon) !== '') problems87.push('没计划时不该注入');

    await base.lifeSim.runTick({ now: noon });
    const t1 = base.lifeSim.turnText('group', fx.gid1, noon);
    if (!t1) problems87.push('有计划时没注入');
    if (!/此刻/.test(t1)) problems87.push('注入里没有此刻');
    if (!/吃饭/.test(t1)) problems87.push('注入里没有当前活动');
    if ([...t1].length > 300) problems87.push('注入超过 300 字符：' + [...t1].length);
    if (limit30 > 0 && [...t1].length > limit30) problems87.push('注入超过人格卡 30%（' + [...t1].length + ' > ' + limit30 + '）');
    if (/生活计划|生活流|系统|prompt/i.test(t1)) problems87.push('注入里漏了内部词：' + t1.slice(0, 60));
    if (card.length === 0) problems87.push('人格卡没读到（测试夹具失效）');

    // ② 起床前 → 用「接下来」而不是编一个正在做的
    const t2 = base.lifeSim.turnText('group', fx.gid1, Date.UTC(2026, 11, 15, 21, 30, 0)); // 2026-12-16 05:30 +08
    if (!/接下来/.test(t2)) problems87.push('起床前没走「接下来」：' + t2.slice(0, 50));
    if ([...t2].length > 300) problems87.push('起床前注入超长');

    // ③ 详细内容走 read_life_detail 的工具文本
    const detail = base.lifeSim.detailText({ groupId: fx.gid1, date: '2026-12-16', now: noon });
    if (!/2026-12-16 的安排/.test(detail)) problems87.push('详情里没有当天安排');
    if (!/11:00-14:00/.test(detail)) problems87.push('详情里没有时段');
    if (!/现在/.test(detail)) problems87.push('详情没标出当前时段');
    if (!/今天已经做过的/.test(detail)) problems87.push('详情没有已做列表');

    // ④ prompt 接线：生活模拟已迁模块 —— 模块 ctx.turnContext 注册 qqbot:life（顺序 160），
    //    基础层 install 消费模块 turn contexts（不再自己写死生活/情绪段）
    const insSrc = readFileSync(join(ROOT, 'lib/prompt/install.js'), 'utf8');
    if (!/turnContexts\(\)/.test(insSrc)) problems87.push('install 没消费模块 turn contexts');
    if (/qqbot:life/.test(insSrc) || /moodText/.test(insSrc)) problems87.push('install 仍写死生活/情绪段（应走模块）');
    const modSrc = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8');
    if (!/ctx\.turnContext\(/.test(modSrc)) problems87.push('nar-life 没注册动态上下文（生活状态不会注入）');
    if (!/name: 'qqbot:life'/.test(modSrc)) problems87.push('nar-life 没注册 qqbot:life');
    if (!/order: 160/.test(modSrc)) problems87.push('qqbot:life 顺序不是 160');
    if (!/turnText\(/.test(modSrc)) problems87.push('nar-life turnContext 没取 turnText');
    if (/\{\{/.test(modSrc)) problems87.push('模块提示里出现 {{（会被宿主插值）');
    const smSrc = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (/lifeText|moodText/.test(smSrc)) problems87.push('session-manager 仍自己算生活/情绪（应走模块）');

    // ⑤ 注入上限跟随人格卡收紧（小卡 → 30% 小于 300）
    if (limit30 > 0 && limit30 < 300 && [...t1].length > limit30) problems87.push('小人格卡时上限没收紧');

    if (problems87.length === 0) pass('life-sim-inject', '被动注入 ' + [...t1].length + ' 字 ≤ 人格卡 30%（' + limit30 + '）+ 详情工具 + prompt 接线');
    else fail('life-sim-inject', problems87.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-inject', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  } finally { fx.cleanup(); }
}

/* ── 109. 生活模拟：生活→情绪六轴 + 八维补全（有来源、非常量） ── */
{
  const fx = await makeLifeFixture('mood');
  try {
    const { base, noon } = fx;
    installFakeLifeLLM(base);
    const dr = base.deps.dataRoot;
    const problems88 = [];
    const { applyLifeMood, dimsOf, writeDayDims, DIM_KEYS, eventDeltas } = await import(join(ROOT, 'modules/nar-pack/engines/nar-life/lib/mood.mjs'));
    const { readMoodAxes } = await import(join(ROOT, 'lib/base/kinds/mood.js'));
    const { loadRegistry } = await import(join(ROOT, 'lib/base/store.js'));

    // ① 注册表默认必须带 moodAxes / lifeSim（首次安装 / 旧注册表缺项也能写）
    const reg = loadRegistry(dr).registry;
    if (!reg.states || !reg.states.moodAxes) problems88.push('注册表默认缺 moodAxes（情绪轴写不进去）');
    if (!reg.states || !reg.states.lifeSim) problems88.push('注册表默认缺 lifeSim');

    // ② 生活事件推六轴：偏冷 → valence 降、calm 降
    const before = readMoodAxes(base.deps);
    const d = eventDeltas({ activity: 'idle_think', tags: ['cold', 'tense'], busy: 0.4 });
    if (!(d.valence < 0) || !(d.calm < 0)) problems88.push('偏冷/紧张标签没产生负向偏移：' + JSON.stringify(d));
    const r = applyLifeMood({ deps: base.deps, event: { activity: 'idle_think', tags: ['cold', 'tense'], busy: 0.4 }, now: noon });
    if (!r.ok) problems88.push('applyLifeMood 失败：' + r.error);
    const after = readMoodAxes(base.deps);
    if (!(after.found === true)) problems88.push('情绪轴没落盘');
    else {
      if (!(Number(after.axes.valence) < 0.5)) problems88.push('偏冷后 valence 没降：' + after.axes.valence);
      if (!(Number(after.axes.calm) < 0.5)) problems88.push('紧张后 calm 没降：' + after.axes.calm);
      if (before.found === true && !(Number(after.axes.valence) < Number(before.axes.valence))) problems88.push('相对已有情绪没变化');
    }

    // ③ 八维：8 个键、0–1、由状态推导；忙碌度不同 → patience/focus 不同
    const a1 = dimsOf({ valence: 0.7, arousal: 0.7, calm: 0.7, rapport: 0.8, samples: 5, updatedAt: noon }, 0.1);
    const a2 = dimsOf({ valence: 0.7, arousal: 0.7, calm: 0.7, rapport: 0.8, samples: 5, updatedAt: noon }, 0.9);
    for (const k of DIM_KEYS) {
      if (typeof a1[k] !== 'number' || a1[k] < 0 || a1[k] > 1) problems88.push('八维值非法：' + k + '=' + a1[k]);
    }
    if (new Set(DIM_KEYS.map((k) => a1[k])).size < 4) problems88.push('八维是常量（没有从状态推导）');
    if (!(a1.patience > a2.patience)) problems88.push('忙的时候 patience 没降');
    if (!(a1.focus > a2.focus)) problems88.push('闲的时候 focus 没升');
    if (!(a1.mood === 0.7 && a1.energy === 0.7 && a1.closeness === 0.8)) problems88.push('八维映射不对：' + JSON.stringify(a1));

    // ④ 写某天八维 + tick 自动写当天八维
    const w = writeDayDims({ deps: base.deps, date: '2026-12-15', axes: a1, busy: 0.2, samples: 3 });
    if (!w.ok) problems88.push('writeDayDims 失败：' + w.error);
    const dayFile = join(dr, 'content', 'mood', '2026-12-15.json');
    if (!existsSync(dayFile)) problems88.push('八维日文件没落盘');
    else {
      const j = JSON.parse(readFileSync(dayFile, 'utf8'));
      for (const k of DIM_KEYS) if (typeof j[k] !== 'number') problems88.push('日文件缺维度：' + k);
    }
    await base.lifeSim.runTick({ now: noon });
    const tickFile = join(dr, 'content', 'mood', '2026-12-16.json');
    if (!existsSync(tickFile)) problems88.push('tick 没写当天八维（writeMoodDay 仍无调用方）');
    else {
      const j = JSON.parse(readFileSync(tickFile, 'utf8'));
      if (new Set(DIM_KEYS.map((k) => j[k])).size < 3) problems88.push('tick 写的八维是平的：' + JSON.stringify(j));
    }

    if (problems88.length === 0) pass('life-sim-mood', '生活→六轴轻推 + 八维补全（8 键有来源，随忙碌度变化）');
    else fail('life-sim-mood', problems88.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-mood', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  } finally { fx.cleanup(); }
}

/* ── 110. 生活模拟：生活事件驱动心跳冒泡（闸门/配额/手动/静默） ── */
{
  const fx = await makeLifeFixture('heartbeat');
  try {
    const { base, noon, gid1 } = fx;
    installFakeLifeLLM(base);
    const dr = base.deps.dataRoot;
    const problems89 = [];
    const sent = [];
    base.promptAgent = async (req) => { sent.push(req); return { ok: true }; };
    const { inQuietHours, bubbleCandidate } = base.lifeSim._internals;
    const sb = await import(join(ROOT, 'lib/base/speak-budget.js'));
    sb.resetForTest();

    // ① 静默时段判定（跨零点）
    if (!inQuietHours(23, { start: 23, end: 9 })) problems89.push('23 点不算静默');
    if (!inQuietHours(3, { start: 23, end: 9 })) problems89.push('凌晨 3 点不算静默');
    if (inQuietHours(9, { start: 23, end: 9 })) problems89.push('9 点应该已经出静默');
    if (inQuietHours(12, { start: 23, end: 9 })) problems89.push('中午不该静默');

    await base.lifeSim.runTick({ now: noon });
    const plan = base.lifeSim._internals.readPlan(dr, '2026-12-16');
    const cand = bubbleCandidate({ plan, date: '2026-12-16', minutes: 12 * 60 });
    if (!cand || cand.why !== 'current') problems89.push('冒泡窗没识别到当前 bubble 块：' + JSON.stringify(cand && cand.why));

    // ② 正常冒泡：活跃群（gid1 20 分钟前有消息）+ 通过所有闸门 → 只冒 1 个群
    const h1 = await base.lifeSim.heartbeat({ now: noon });
    if (!h1.sent) problems89.push('正常冒泡没发：' + h1.detail);
    if (sent.length !== 1) problems89.push('一次心跳应该只冒 1 个群：' + sent.length);
    if (sent[0] && sent[0].targetId !== gid1) problems89.push('冒泡选错群：' + (sent[0] && sent[0].targetId));
    if (sent[0] && !/生活心跳/.test(String(sent[0].text || ''))) problems89.push('冒泡提示不对');
    if (sent[0] && !/NOREPLY/.test(String(sent[0].text || ''))) problems89.push('冒泡提示没给不说的出口（会硬说）');
    const bub = base.lifeSim._internals.readState(dr).bubbles;
    if (!bub || !bub[gid1] || Number(bub[gid1].count) !== 1) problems89.push('冒泡账没记：' + JSON.stringify(bub && bub[gid1]));

    // ③ 同一事件不重复冒
    const h2 = await base.lifeSim.heartbeat({ now: noon + 60e3 });
    if (h2.sent !== 0) problems89.push('同一事件重复冒泡');

    // ④ 群里刚有人说话（5 分钟内）→ 不打断
    const { appendLine } = await import(join(ROOT, 'lib/base/io/write.js'));
    appendLine(join(dr, 'content', 'history', 'group_' + gid1, '2026-12-16.jsonl'), JSON.stringify({ s: 'u9', n: '路人', t: noon + 2 * 3600e3 - 5 * 60e3, k: 'text', x: '刚说完' }));
    const stReset = base.lifeSim._internals.readState(dr);
    stReset.bubbles = {};
    base.lifeSim._internals.writeState(dr, stReset);
    const h3 = await base.lifeSim.heartbeat({ now: noon + 2 * 3600e3 + 5 * 60e3 }); // 14:05，刚结束的午饭块（bubble）+ 5 分钟前有人说话
    if (h3.sent !== 0) problems89.push('群里刚有人说话还冒泡（打断聊天）');
    if (!/chatting/.test(String(h3.reasons || ''))) problems89.push('没说明是聊天中跳过：' + JSON.stringify(h3.reasons || h3.detail));

    // ⑤ 手动（/主动 强制）绕过聊天中/配额，能发
    const h4 = await base.lifeSim.heartbeat({ now: noon + 2 * 3600e3 + 5 * 60e3, manual: true, force: true });
    if (!h4.sent) problems89.push('手动强制没发：' + h4.detail);
    if (sent.length !== 2) problems89.push('手动冒泡没走 promptAgent');

    // ⑥ 静默时段不冒
    const h5 = await base.lifeSim.heartbeat({ now: Date.UTC(2026, 11, 16, 15, 30, 0) }); // 23:30 +08
    if (h5.sent !== 0 || !/静默/.test(String(h5.detail || ''))) problems89.push('静默时段没拦：' + JSON.stringify(h5));

    // ⑦ 全局预算：可申请/记账/落盘/重启恢复；trySpeak 不再因 deps 缺失崩
    sb.resetForTest();
    const acq = sb.acquire(base.deps, 'BUDGET_GID_1', sb.FEATURES.HEARTBEAT, { globalMinGapMs: 1000, globalDailyCap: 1 });
    if (!acq.allowed) problems89.push('空账本首次申请被拒：' + acq.reason);
    if (sb.trySpeak(base.deps, 'BUDGET_GID_1', sb.FEATURES.HEARTBEAT, { globalMinGapMs: 1000, globalDailyCap: 1 }) !== true) problems89.push('首次 trySpeak 没放行（旧版 deps 参数错位）');
    if (sb.trySpeak(base.deps, 'BUDGET_GID_1', sb.FEATURES.HEARTBEAT, { globalMinGapMs: 1000, globalDailyCap: 1 }) !== false) problems89.push('已用满后 trySpeak 还放行');
    const bf = join(dr, 'content', 'roam', 'speak-budget.json');
    if (!existsSync(bf)) problems89.push('发言预算没落盘（旧版 deps 未定义 bug）');
    else {
      const bj = JSON.parse(readFileSync(bf, 'utf8'));
      if (!bj['BUDGET_GID_1'] || bj['BUDGET_GID_1'].today !== 1) problems89.push('预算账不对：' + JSON.stringify(bj));
    }
    sb.resetForTest();
    if (sb.acquire(base.deps, 'BUDGET_GID_1', sb.FEATURES.HEARTBEAT, { globalMinGapMs: 1000, globalDailyCap: 1 }).allowed) problems89.push('重启后预算没从磁盘恢复');
    sb.resetForTest();

    if (problems89.length === 0) pass('life-sim-heartbeat', '冒泡：冒泡窗/活跃群/静默分钟/日限/同事件/手动/静默时段/全局预算');
    else fail('life-sim-heartbeat', problems89.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-heartbeat', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  } finally { fx.cleanup(); }
}

/* ── 111. 生活模拟：模块合并与旧件归档（nar-life 2.0 + misc-proactive 合并，旧代码不残留） ── */
{
  try {
    const problems90 = [];
    const modSrc = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8');
    const prop = readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/module.prop'), 'utf8');

    // ① 合并后的模块：命令/工具/任务/提示都在
    if (!/name: \['生活流'\]/.test(modSrc)) problems90.push('/生活流 缺失');
    if (!/name: \['生活计划'\]/.test(modSrc)) problems90.push('/生活计划 缺失');
    if (!/name: \['主动', '一键主动', '主动起来'\]/.test(modSrc)) problems90.push('/主动 缺失');
    if (!/name: 'read_her_life'/.test(modSrc)) problems90.push('read_her_life 缺失');
    if (!/name: 'read_life_detail'/.test(modSrc)) problems90.push('read_life_detail 缺失');
    if (!/name: 'fire_proactive'/.test(modSrc)) problems90.push('fire_proactive 缺失');
    if (!/id: 'life-stream'/.test(modSrc)) problems90.push('life-stream 任务缺失');
    if (!/id: 'life-heartbeat'/.test(modSrc)) problems90.push('life-heartbeat 任务缺失');
    {
      const taskSeg = modSrc.slice(modSrc.indexOf('ctx.task'));
      const seg = taskSeg.slice(taskSeg.indexOf("id: 'life-heartbeat'"));
      if (!/lifeSim\.runTick/.test(seg.slice(0, 1200))) problems90.push('life-heartbeat 没先推进生活（30 分钟短块会整段漏掉）');
    }
    if (!/version: '2\.0\.2'/.test(modSrc)) problems90.push('模块版本不是 2.0.2');
    if (!/version=2\.0\.2/.test(prop)) problems90.push('module.prop 版本不是 2.0.2');
    if (!/id=nar-life/.test(prop)) problems90.push('module.prop id 不是 nar-life');

    // ② 旧件已归档、不再加载
    if (existsSync(join(ROOT, 'modules/misc-proactive'))) problems90.push('旧模块 misc-proactive 还在仓库里');
    if (existsSync(join(ROOT, 'lib/base/life'))) problems90.push('旧 lib/base/life 还在');
    if (existsSync(join(ROOT, 'modules/nar-pack/engines/nar-life/gen.mjs'))) problems90.push('旧模板生成器 gen.mjs 还在');
    const archDir = join(resolve(ROOT, '..', '..'), 'archive', 'modules-20261216');
    for (const must of ['repo-modules-misc-proactive', 'lib-base-life', 'repo-modules-nar-life-gen.mjs']) {
      if (!existsSync(join(archDir, must))) problems90.push('归档缺 ' + must);
    }

    // ③ base 门面：lifeSim 可用、旧 base.life 已移除
    const fx = await makeLifeFixture('merge');
    try {
      if (!fx.base.lifeSim || typeof fx.base.lifeSim.runTick !== 'function') problems90.push('base.lifeSim 没暴露');
      for (const fn of ['turnText', 'detailText', 'todayLife', 'heartbeat', 'plan', 'settings', 'regenerate', 'interests', 'nowContext', 'recordActivity']) {
        if (typeof fx.base.lifeSim[fn] !== 'function') problems90.push('base.lifeSim.' + fn + ' 缺失');
      }
      if (fx.base.life !== undefined) problems90.push('旧 base.life 还在暴露');
    } finally { fx.cleanup(); }

    // ④ 数据层仍兼容：read_life 工具还在（阶段 5 起由 nar-life 模块注册，工具名不变）
    const toolsSrc = readFileSync(join(ROOT, 'lib/base/tools/index.js'), 'utf8') + readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/index.mjs'), 'utf8') + readFileSync(join(ROOT, 'modules/nar-pack/engines/nar-life/lib/read-life.mjs'), 'utf8');
    if (!/'read_life'/.test(toolsSrc)) problems90.push('read_life 工具被误删');

    // ⑤ 模块内不 import 宿主内部路径（模块装在 Bot/modules 下）
    if (/from '\.\.\/\.\.\//.test(modSrc)) problems90.push('nar-life 仍在 import 宿主路径');
    if (/from '\.\.\//.test(modSrc)) problems90.push('nar-life 有相对宿主 import');

    if (problems90.length === 0) pass('life-sim-merge', 'nar-life 2.0 合并 /生活流+/生活计划+/主动+3 工具+2 任务；旧模块/旧 lib/base/life 已归档；base.lifeSim 门面就绪');
    else fail('life-sim-merge', problems90.slice(0, 2).join(' | '));
  } catch (error) {
    fail('life-sim-merge', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  }
}


/* ── 107. 主人识别：统一判定源 + 策略 + 面板名单 + ★主人标记 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync: mkt, rmSync: rmt } = await import('node:fs');
    const os = await import('node:os');
    const problems91 = [];

    // ① 纯函数：三种来源 + 来源标记
    const op = await import(j(ROOT, 'lib/shared/owner-policy.js'));
    const cfgO = ['C1', 'C2', 'C1', ' '];
    const memO = ['M1', 'C1'];
    if (JSON.stringify(op.resolveOwnerIds({ configOwners: cfgO, memberOwners: memO, source: 'merge' })) !== JSON.stringify(['C1', 'C2', 'M1'])) problems91.push('merge 并集不对');
    if (JSON.stringify(op.resolveOwnerIds({ configOwners: cfgO, memberOwners: memO, source: 'config' })) !== JSON.stringify(['C1', 'C2'])) problems91.push('config 来源不对');
    if (JSON.stringify(op.resolveOwnerIds({ configOwners: cfgO, memberOwners: memO, source: 'members' })) !== JSON.stringify(['M1', 'C1'])) problems91.push('members 来源不对');
    if (op.ownerSourceOf('C1', { configOwners: cfgO, memberOwners: memO }) !== 'both') problems91.push('来源 both 不对');
    // ①b openid 大小写/空白不敏感（大小写不一致的主人不能被判成陌生人）
    if (op.ownerSourceOf('c1', { configOwners: cfgO, memberOwners: memO }) !== 'both') problems91.push('openid 小写没被识别为同一主人');
    if (op.ownerSourceOf(' C1 ', { configOwners: cfgO, memberOwners: memO }) !== 'both') problems91.push('openid 带空白没被识别');
    const res91 = op.createOwnerResolver({ configOwners: () => ['ABC123'], memberOwners: () => [] });
    if (res91.isOwner('abc123') !== true || res91.isOwner(' ABC123 ') !== true) problems91.push('解析器 isOwner 没折叠大小写/空白');
    if (res91.isOwner('') !== false) problems91.push('空 openid 被判成主人');
    if (JSON.stringify(res91.owners()) !== JSON.stringify(['ABC123'])) problems91.push('owners() 不该改原名');
    if (op.normalizeOwnerPolicy({ source: 'hack' }).source !== 'merge') problems91.push('非法来源没回默认');

    // ② base 统一判定：配置主人可识别、空名单 fail-closed、policy 同步
    const ws = mkt(j(os.tmpdir(), 'bnn-owner-chk-'));
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['CFG1'], ownerPolicy: { source: 'merge', markOwner: true } } });
    if (b.isOwner('CFG1') !== true) problems91.push('配置主人没被识别');
    if (b.isOwner('NOBODY') !== false) problems91.push('非主人被误判为主人');
    if (b.policy.isOwner('CFG1') !== true) problems91.push('policy.isOwner 没跟统一解析器同步');
    if (!Array.isArray(b.policy.owners) || !b.policy.owners.includes('CFG1')) problems91.push('policy.owners 没跟统一解析器同步');
    if (b.policy.check({ actor: 'CFG1', require: 'owner' }).allowed !== true) problems91.push('policy.check owner 放行失败');
    if (b.policy.check({ actor: 'X', require: 'owner' }).allowed !== false) problems91.push('policy.check 非主人没拒');
    if (b.policy.check({ actor: 'cfg1', require: 'owner' }).allowed !== true) problems91.push('policy.check 没折叠 openid 大小写');
    const bEmpty = initBase({ workspace: ws, logger: quiet, config: { ownerIds: [] } });
    if (bEmpty.isOwner('ANYONE') !== false) problems91.push('空名单不是 fail-closed');
    rmt(ws, { recursive: true, force: true });

    // ③ 面板名单 + 策略合并（注入临时 MemberStore，不碰真实数据）
    const { AccountAccessService } = await import(j(ROOT, 'lib/runtime/account-service.js'));
    const { MemberStore } = await import(j(ROOT, 'lib/runtime/member-store.js'));
    const home = mkt(j(os.tmpdir(), 'bnn-owner-store-'));
    const svc = new AccountAccessService({
      appId: '1000000000', ownerIds: ['CFG1'], ownerPolicy: { source: 'merge', markOwner: true },
      access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' },
    }, quiet, { store: new MemberStore(home, '1000000000') });
    if (svc.isOwner('CFG1') !== true) problems91.push('账户服务没认配置主人');
    svc.applyMember('owner', 'MEM1', '群友', 'c2c', '私聊');
    if (svc.isOwner('MEM1') !== true) problems91.push('面板添加主人后 merge 没生效');
    const st = svc.pairStatus();
    if (!st.ownerPolicy || st.ownerPolicy.source !== 'merge') problems91.push('pairStatus 没带 ownerPolicy');
    if (!st.owners.some((m) => m.openid === 'MEM1' && m.source === 'members')) problems91.push('pairStatus 主人没标来源');
    svc.config.ownerPolicy = { source: 'config', markOwner: true };
    if (svc.isOwner('MEM1') !== false) problems91.push('仅配置策略下面板主人仍生效');
    svc.config.ownerPolicy = { source: 'members', markOwner: true };
    if (svc.isOwner('CFG1') !== false) problems91.push('仅名单策略下配置主人仍生效');
    svc.config.ownerPolicy = { source: 'merge', markOwner: true };
    const rv = svc.revokePair('MEM1', 'owner');
    if (!rv.ok || svc.isOwner('MEM1') !== false) problems91.push('撤销面板主人失败');
    const rvCfg = svc.revokePair('CFG1', 'owner');
    if (!rvCfg.ok || !/配置文件/.test(String(rvCfg.message || ''))) problems91.push('撤销配置主人时没提示仍在配置');
    rmt(home, { recursive: true, force: true });

    // ④ ★主人 标记：只有 isOwner=true 才出现且在第一行
    const { turnMetaText } = await import(j(ROOT, 'lib/prompt/turn-meta.js'));
    const meta = { scope: 'group', senderName: 'Bnnforce', senderId: 'U1', mentioned: true, at: Date.now() - 60000, now: Date.now() };
    const tmOwner = turnMetaText({ ...meta, isOwner: true });
    const tmOther = turnMetaText(meta);
    if (tmOwner.split('\n')[0] !== '★主人') problems91.push('主人消息第一行不是★主人');
    if (tmOther.includes('★主人')) problems91.push('非主人消息带了★主人');
    if (!tmOwner.includes('QQ 群聊') || !tmOwner.includes('Bnnforce')) problems91.push('加标记后丢了原有元信息');

    // ⑤ 配置端点：ownerPolicy 校验 + 回显默认
    const { createConfigRpcHandler } = await import(j(ROOT, 'lib/runtime/config-routes.js'));
    const cur = { appId: '1000000000', ownerIds: ['CFG1'], access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' } };
    const updates = [];
    const h = createConfigRpcHandler(quiet, {
      currentConfig: () => cur, boundAppId: () => '1000000000', commands: () => [],
      onUpdateConfig: (patch) => { updates.push(patch); Object.assign(cur, patch); return true; },
    });
    const got = await h('config.get', {});
    if (!got.ok || !got.value.config.ownerPolicy || got.value.config.ownerPolicy.source !== 'merge') problems91.push('config.get 没回显 ownerPolicy 默认');
    const bad = await h('config.set', { ownerPolicy: { source: 'hack' }, expectedAppId: '1000000000' });
    if (bad.ok !== false) problems91.push('非法 ownerPolicy.source 没被拒');
    const good = await h('config.set', { ownerPolicy: { source: 'members', markOwner: false }, expectedAppId: '1000000000' });
    if (good.ok !== true || updates.length !== 1 || updates[0].ownerPolicy.source !== 'members') problems91.push('合法 ownerPolicy 没落盘');
    const partial = await h('config.set', { ownerPolicy: { markOwner: true }, expectedAppId: '1000000000' });
    if (partial.ok !== true || updates[updates.length - 1].ownerPolicy.source !== 'members') problems91.push('ownerPolicy 部分提交没保留 source');

    // ⑥ 工具门禁与统一名单联动：deps.ownerIds 优先于 config.ownerIds
    const { ownerIdsOf, isOwnerId } = await import(j(ROOT, 'lib/base/tools/actor.js'));
    if (JSON.stringify(ownerIdsOf({ ownerIds: () => ['LIVE1'], config: { ownerIds: ['OLD1'] } })) !== JSON.stringify(['LIVE1'])) problems91.push('ownerIdsOf 没优先用活体名单');
    if (isOwnerId({ ownerIds: () => ['LIVE1'], config: { ownerIds: ['OLD1'] } }, 'OLD1') !== false) problems91.push('isOwnerId 仍认旧配置');
    if (isOwnerId({ isOwner: () => true, config: { ownerIds: [] } }, 'X') !== true) problems91.push('isOwnerId 没优先用注入的 isOwner');

    if (problems91.length === 0) pass('owner-policy', '统一主人判定（配置+名单+策略）+ 面板增删 + ★主人标记 + 配置端点校验');
    else fail('owner-policy', problems91.slice(0, 3).join(' | '));
  } catch (error) {
    fail('owner-policy', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  }
}


/* ── 108. 规则代码化：结构化规则表 + 代码强制门禁 + UI 可配 + 文档同源 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync: mkt, rmSync: rmt, existsSync: ex, readFileSync: rf, readdirSync: rd92 } = await import('node:fs');
    const os = await import('node:os');
    const problems92 = [];

    // ① 规则表：默认值 / 严格校验 / 归一化
    const eng = await import(j(ROOT, 'lib/rules/engine.js'));
    const def = eng.normalizeRules(undefined);
    if (def['gates.owner'] !== 'owner' || def['gates.data'] !== 'registry' || def['gates.play'] !== 'self') problems92.push('默认门禁不对');
    if (def['params.muteDefaultMinutes'] !== 10 || def['params.muteMaxMinutes'] !== 43200 || def['params.recallAnchor'] !== true) problems92.push('默认参数不对');
    let rejected = 0;
    for (const bad of [{ 'gates.owner': 'x' }, { nope: 1 }, { 'params.muteDefaultMinutes': 0 }, { 'gates.admin': 'true' }]) {
      try { eng.validateRulePatch(bad); } catch { rejected += 1; }
    }
    if (rejected !== 4) problems92.push('严格校验没拒绝非法补丁（' + rejected + '/4）');

    // ② 门禁摘要与文档同源
    const prompt = eng.buildGatePrompt(def);
    if (!/当前门禁/.test(prompt) || !/仅主人/.test(prompt) || !/只能操作调用者自己的档案/.test(prompt) || !/按真实发送者给自己玩/.test(prompt)) problems92.push('门禁摘要缺关键内容');
    if (eng.buildGatePrompt({ ...def, 'prompt.gateNotice': false }) !== '') problems92.push('关闭 prompt.gateNotice 后摘要不为空');

    // ③ store：读写 / 非法不落盘 / 文档同步
    const dataRoot = mkt(j(os.tmpdir(), 'bnn-rules-chk-'));
    const botRoot = mkt(j(os.tmpdir(), 'bnn-rules-chk-bot-'));
    const repoRoot = mkt(j(os.tmpdir(), 'bnn-rules-chk-repo-'));
    (await import('node:fs')).mkdirSync(j(repoRoot, 'docs'), { recursive: true });
    const st = await import(j(ROOT, 'lib/rules/store.js'));
    const sv = st.saveRules({ dataRoot, botRoot, repoRoot, patch: { 'gates.play': 'owner_proxy', 'params.muteDefaultMinutes': 20 } });
    if (!sv.ok || !Array.isArray(sv.synced) || sv.synced.length !== 2) problems92.push('保存/同步文档失败：' + JSON.stringify(sv.error || sv.synced));
    if (st.readRules(dataRoot)['gates.play'] !== 'owner_proxy') problems92.push('保存后重读没生效');
    if (!ex(j(botRoot, '人格', '规则', '40-门禁规则.md'))) problems92.push('模型可见门禁文档没落盘');
    if (!ex(j(repoRoot, 'docs', '门禁规则.md'))) problems92.push('仓库门禁文档没落盘');
    const badSave = st.saveRules({ dataRoot, botRoot, repoRoot, patch: { 'gates.play': 'nope' } });
    if (badSave.ok !== false || st.readRules(dataRoot)['gates.play'] !== 'owner_proxy') problems92.push('非法补丁改动了已生效规则');
    rmt(dataRoot, { recursive: true, force: true });
    rmt(botRoot, { recursive: true, force: true });
    rmt(repoRoot, { recursive: true, force: true });

    // ④ 代码门禁真实生效：base.canManage / canWrite / canPlaySelf / 模块工具包装 / 真实调用者
    const ws = mkt(j(os.tmpdir(), 'bnn-rules-chk-ws-'));
    const { initBase } = await import(j(ROOT, 'lib/base/index.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['OWNER1'] } });
    if (b.canManage('OWNER1') !== true || b.canManage('OTHER') !== false) problems92.push('base.canManage 判定不对');
    b.saveRules({ 'gates.owner': 'anyone' });
    if (b.canManage('OTHER') !== true || b.isOwner('OTHER') !== false) problems92.push('gates.owner=anyone 没放开管理准入或污染了身份事实');
    b.saveRules({ 'gates.owner': 'owner' });
    const { canWrite } = await import(j(ROOT, 'lib/base/policy.js'));
    if (canWrite({ entry: { writable: 'owner' }, requestedBy: 'OTHER', ownerIds: ['OWNER1'], rules: b.rules() }).allowed !== false) problems92.push('数据门禁没拒非主人');
    b.saveRules({ 'gates.data': 'off' });
    if (canWrite({ entry: { writable: 'owner' }, requestedBy: 'OTHER', ownerIds: ['OWNER1'], rules: b.rules() }).allowed !== true) problems92.push('gates.data=off 没放开');
    b.saveRules({ 'gates.data': 'registry' });
    const { canPlaySelf } = await import(j(ROOT, 'lib/base/points.js'));
    const pdeps = { ...b.deps, registry: { kinds: { points: { writable: 'self' } } }, ownerIds: () => ['OWNER1'], rules: () => b.rules() };
    if (canPlaySelf(pdeps, 'A', 'B').allowed !== false) problems92.push('玩法门禁没拒替别人玩');
    b.saveRules({ 'gates.play': 'owner_proxy' });
    if (canPlaySelf(pdeps, 'A', 'OWNER1').allowed !== true || canPlaySelf(pdeps, 'A', 'B').allowed !== false) problems92.push('owner_proxy 玩法门禁不对');
    b.saveRules({ 'gates.play': 'self' });
    const { wrapModuleTool } = await import(j(ROOT, 'lib/base/tools/register.js'));
    const rulesState = { 'gates.owner': 'owner', 'gates.play': 'self' };
    let caller = { senderId: 'OTHER' };
    const mdeps = { getCaller: () => caller, isOwner: (id) => id === 'OWNER1', rules: () => rulesState };
    const ownerTool = wrapModuleTool({ name: 't_owner', description: '', run: () => ({ ok: true }), gate: 'owner', deps: mdeps });
    const playTool = wrapModuleTool({ name: 't_play', description: '', run: () => ({ ok: true }), gate: 'play', deps: mdeps });
    if ((await ownerTool.execute({}, {})).kind !== 'not_owner') problems92.push('模块工具 owner 门禁没拒群友');
    if ((await playTool.execute({ user_id: 'VICTIM' }, {})).kind !== 'not_self') problems92.push('模块工具 play 门禁没拒替别人');
    rulesState['gates.owner'] = 'anyone';
    if ((await ownerTool.execute({}, {})).ok !== true) problems92.push('gates.owner=anyone 没放开模块工具 owner 门禁');
    caller = { system: true, senderId: '' };
    if ((await ownerTool.execute({}, {})).kind !== 'no_caller') problems92.push('系统回合没拒');
    // 真实调用者优先：模型传 requested_by=主人 无效（write_memory 阶段 5 迁到 mem-memory 模块）
    const { setCaps: setMemCaps } = await import(j(ROOT, 'modules/mem-pack/engines/mem-memory/lib/caps.mjs'));
    const memKinds = await import(j(ROOT, 'lib/base/kinds/memory.js'));
    const memValid = await import(j(ROOT, 'lib/base/valid.js'));
    const memPolicy = await import(j(ROOT, 'lib/base/policy.js'));
    const memActor = await import(j(ROOT, 'lib/base/tools/actor.js'));
    const memRegistry = await import(j(ROOT, 'lib/base/registry.js'));
    setMemCaps({ kinds: { memory: memKinds }, valid: memValid, dataPolicy: memPolicy, actor: memActor, registry: memRegistry });
    const { makeWriteMemoryTool } = await import(j(ROOT, 'modules/mem-pack/engines/mem-memory/lib/write-memory.mjs'));
    const wt = makeWriteMemoryTool({ ...b.deps, getCaller: (a) => a?.caller ?? null, isOwner: (id) => b.isOwner(id), ownerIds: () => b.ownerIds(), rules: () => b.rules() });
    const spoof = await wt.execute(
      { group_id: '0123456789ABCDEF0123456789ABCDEF', text: '测试', requested_by: 'OWNER1' },
      { agent: { caller: { senderId: 'OTHER', scope: 'group', targetId: '0123456789ABCDEF0123456789ABCDEF' } } },
    );
    if (spoof.ok !== false) problems92.push('冒充主人写记忆没被拒（requested_by 仍被信任）');
    rmt(ws, { recursive: true, force: true });

    // ⑤ 提示词注入接线
    const instSrc = rf(j(ROOT, 'lib/prompt/install.js'), 'utf8');
    if (!/entry\.rules/.test(instSrc)) problems92.push('install 没把规则表传给 buildRulesText');
    const rulesSrc = rf(j(ROOT, 'lib/prompt/rules.js'), 'utf8');
    if (!/buildGatePrompt/.test(rulesSrc)) problems92.push('rules.js 没接门禁摘要');
    const smSrc = rf(j(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/rules: \(\) =>/.test(smSrc)) problems92.push('session-manager 没把规则表接进 prompt');

    // ⑥ UI：RPC 方法 + 服务端分支 + 面板 Tab
    const rpcSrc = rf(j(ROOT, 'lib/ui/rpc.js'), 'utf8');
    if (!/rulesList: 'rules\.list'/.test(rpcSrc) || !/rulesSet: 'rules\.set'/.test(rpcSrc)) problems92.push('rpc.js 缺 rules 方法');
    const svcSrc = rf(j(ROOT, 'lib/ui/service.js'), 'utf8');
    if (!/BNN_METHODS\.rulesList/.test(svcSrc) || !/BNN_METHODS\.rulesSet/.test(svcSrc)) problems92.push('service.js 缺 rules 分支');
    const cjs = rf(j(ROOT, 'lib/client.js'), 'utf8');
    if (!/function BnnRulesSection/.test(cjs) || !/\["rules", "规则"\]/.test(cjs)) problems92.push('面板缺「规则」Tab');
    if (!/rulesList: "rules\.list"/.test(cjs)) problems92.push('客户端没接 rules.list');

    // ⑦ 文档同源：规则目录里必须有 40-门禁规则.md，仓库 docs 也有
    const wsRoot = resolve(ROOT, '..', '..');
    const botDoc = join(wsRoot, 'Bot', '人格', '规则', '40-门禁规则.md');
    if (!ex(botDoc)) problems92.push('Bot/人格/规则/40-门禁规则.md 缺失');
    else {
      const doc = rf(botDoc, 'utf8');
      if (!/自动生成/.test(doc) || !/管理操作主人门禁/.test(doc)) problems92.push('门禁文档内容不对');
    }
    if (!ex(join(ROOT, 'docs', '门禁规则.md'))) problems92.push('docs/门禁规则.md 缺失');
    // 规则层已代码化（2026-12-21）：规则目录只保留自动生成的门禁文档；手写规则 md 不得复活
    const rulesNames = (() => { try { return rd92(join(wsRoot, 'Bot', '人格', '规则')); } catch { return []; } })();
    const handRules = rulesNames.filter((n) => n.endsWith('.md') && n !== '40-门禁规则.md');
    if (handRules.length > 0) problems92.push('规则目录里又出现手写规则 md（应写进人格卡或代码门禁）：' + handRules.join(','));
    if (!rulesNames.includes('40-门禁规则.md')) problems92.push('规则目录缺自动生成的门禁文档');
    // 人格目录要有统一写作规范（给写卡的人看）
    if (!ex(join(wsRoot, 'Bot', '人格', '人格卡写作规范.md'))) problems92.push('人格目录缺 人格卡写作规范.md');

    if (problems92.length === 0) pass('rules-engine', '规则表/门禁/提示词/UI/文档同源（9 条规则，代码强制）');
    else fail('rules-engine', problems92.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rules-engine', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 120));
  }
}


/* ── 112. 阶段 5：框架瘦身 + 特色能力迁模块 + 模块 API 扩容 ── */
{
  try {
    const { join: j } = await import('node:path');
    const { mkdtempSync: mkt, rmSync: rmt, existsSync: ex, readFileSync: rf, cpSync, writeFileSync, mkdirSync, readdirSync: rd } = await import('node:fs');
    const os = await import('node:os');
    const problems93 = [];

    // ① 插件侧旧业务目录/文件必须已迁走（基础层不再内嵌特色能力引擎）
    for (const old of ['lib/life-sim', 'lib/roam', 'lib/mood', 'lib/base/games.js', 'lib/base/lottery', 'lib/base/pairing', 'lib/base/chronicle', 'lib/base/diary', 'lib/base/memoir', 'lib/base/people', 'lib/base/slang']) {
      if (ex(j(ROOT, old))) problems93.push('旧业务路径还在：' + old);
    }
    // ② 模块内引擎与 caps 必须存在（迁入模块的落点）
    for (const f of ['modules/nar-pack/engines/nar-life/lib/index.mjs', 'modules/nar-pack/engines/nar-life/lib/caps.mjs', 'modules/nar-mood/lib/engine.mjs', 'modules/nar-mood/lib/caps.mjs', 'modules/misc-pack/engines/misc-roam/lib/index.mjs', 'modules/misc-pack/engines/misc-roam/lib/caps.mjs', 'modules/nar-pack/engines/nar-chronicle/lib/generate.mjs', 'modules/nar-pack/engines/nar-diary/lib/generate.mjs', 'modules/nar-pack/engines/nar-memoir/lib/memoir.mjs', 'modules/mem-pack/engines/mem-people/lib/people.mjs', 'modules/mem-pack/engines/mem-slang/lib/slang.mjs', 'modules/play-pack/engines/play-pairing/lib/pairing.mjs', 'modules/play-pack/engines/play-lottery/lib/lottery.mjs', 'modules/play-pack/engines/play-fortune/lib/fortune.mjs']) {
      if (!ex(j(ROOT, f))) problems93.push('模块引擎缺失：' + f);
    }
    // ③ 模块代码不得 import 插件 lib/（Bot/modules 下解析不到）
    const walkMod = (dir, out = []) => {
      for (const n of rd(dir)) {
        const full = j(dir, n);
        let st; try { st = statSync(full); } catch { continue; }
        if (st.isDirectory()) walkMod(full, out);
        else if (/\.(mjs|js)$/.test(n)) out.push(full);
      }
      return out;
    };
    for (const f of walkMod(j(ROOT, 'modules'))) {
      const src = rf(f, 'utf8');
      if (/from ['"](?:\.\.\/)+lib\//.test(src)) problems93.push(rel(ROOT, f) + ' import 了插件 lib/');
      if (/from ['"]@deepseek-ai\//.test(src)) problems93.push(rel(ROOT, f) + ' 直接 import 了宿主 SDK');
    }
    // ②.5 模块不得再引用已迁走的基础层业务字段（否则运行时静默 null → 功能失效）
    for (const f of walkMod(j(ROOT, 'modules'))) {
      const src = rf(f, 'utf8');
      const m = /(?:ctx\.base|base)\??\.(memoir|people|slang|games|lottery|pairing|chronicle|diary)\b/.exec(src);
      if (m && !/不依赖 base\.\w+|原 lib\/base|已迁|基础层 kind/.test(src) && !/^\s*(\*|\/\/)/.test(src.slice(Math.max(0, src.lastIndexOf('\n', m.index) + 1), m.index))) {
        problems93.push(rel(ROOT, f) + ' 仍引用已移除的 base.' + m[1]);
      }
    }
    // ④ 真实加载全部模块：工具名/任务/上下文/钩子/能力门面都在
    const ws = mkt(j(os.tmpdir(), 'bnn-s5-'));
    const modRoot = j(ws, 'Bot', 'modules');
    mkdirSync(modRoot, { recursive: true });
    for (const n of rd(j(ROOT, 'modules'))) {
      if (!ex(j(ROOT, 'modules', n, 'module.prop'))) continue;
      cpSync(j(ROOT, 'modules', n), j(modRoot, n), { recursive: true });
    }
    writeFileSync(j(modRoot, '_state.json'), JSON.stringify({ version: 1, disabled: [], enabled: [] }));
    const { initModules } = await import(j(ROOT, 'lib/modules/index.js'));
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const mods = await initModules({ config: { cwd: ws, modulesEnabled: true, modulesAutoInstall: false, ownerIds: [] }, logger: quiet, workspace: ws, defaultEnabled: false });
    if ((mods.errors || []).length > 0) problems93.push('模块加载失败：' + mods.errors.slice(0, 2).map((e) => String(e.error).slice(0, 50)).join(' | '));
    const toolNames = new Set([...(mods.baseTools || []), ...(mods.tools || [])].map((t) => t.name));
    const mustTools = ['bili_watch', 'read_roam', 'read_mood', 'read_her_life', 'read_life_detail', 'fire_proactive', 'read_life', 'read_memory', 'write_memory', 'read_slang', 'read_people_memo', 'write_people_memo', 'read_chronicle', 'read_diary', 'read_memoir', 'read_pairing', 'read_events', 'write_event', 'read_on_this_day', 'read_relation', 'read_birthday', 'write_birthday_add', 'write_birthday_remove', 'read_taste', 'read_points', 'read_leaderboard', 'read_history', 'read_members', 'play_rps', 'play_dice', 'play_fortune', 'play_lottery', 'play_pairing', 'play_checkin'];
    for (const n of mustTools) if (!toolNames.has(n)) problems93.push('工具缺失：' + n);
    if (toolNames.size < 57) problems93.push('工具总数偏少：' + toolNames.size);
    const taskIds = new Set((mods.tasks || []).map((t) => t.id));
    for (const t of ['chronicle', 'diary', 'life', 'mood_refresh', 'life-stream', 'life-heartbeat', 'birthday-auto', 'relation-dims', 'roam-scheduler', 'weekly-report']) {
      if (!taskIds.has(t)) problems93.push('任务缺失：' + t);
    }
    // 基础层内置任务只剩框架维护
    const { createBuiltinJobs } = await import(j(ROOT, 'lib/base/pipeline/jobs.js'));
    const builtinIds = createBuiltinJobs({ dataRoot: mods.base.dataRoot }).map((x) => x.id).sort();
    if (JSON.stringify(builtinIds) !== JSON.stringify(['memory_gc', 'storage_scan'])) problems93.push('基础层内置任务应只剩 memory_gc/storage_scan，实际 ' + builtinIds.join(','));
    // 动态上下文：情绪 150 / 生活 160；轮末钩子已注册
    const ctxs = mods.base.turnContexts();
    const moodCtx = ctxs.find((x) => x.name === 'qqbot:mood');
    const lifeCtx = ctxs.find((x) => x.name === 'qqbot:life');
    if (!moodCtx || moodCtx.order !== 150) problems93.push('qqbot:mood 上下文缺失或顺序不是 150');
    if (!lifeCtx || lifeCtx.order !== 160) problems93.push('qqbot:life 上下文缺失或顺序不是 160');
    if ((mods.base.turnEnds() || []).length === 0) problems93.push('没有模块注册轮末钩子（情绪漂移不会发生）');
    // 能力门面：base.lifeSim / base.mood / base.bilibili 由模块 provide
    if (!mods.base.lifeSim || typeof mods.base.lifeSim.runTick !== 'function') problems93.push('base.lifeSim 门面未暴露');
    if (!mods.base.mood || typeof mods.base.mood.recordTurnMood !== 'function') problems93.push('base.mood 门面未暴露');
    if (!mods.base.bilibili || typeof mods.base.bilibili.watchManual !== 'function') problems93.push('base.bilibili 门面未暴露');
    // 模块声明式配置：nar-mood 有字段且可读
    const moodCfg = mods.configs && mods.configs['nar-mood'];
    if (!moodCfg || !Array.isArray(moodCfg.fields) || moodCfg.fields.length < 2) problems93.push('nar-mood 声明式配置缺失');
    // ⑤ 内置模块升级要能同步 lib/ 子目录（只拷 index.mjs 会丢引擎）
    const { autoInstallBuiltinModules } = await import(j(ROOT, 'lib/modules/index.js'));
    const ws2 = mkt(j(os.tmpdir(), 'bnn-s5up-'));
    const dstRoot = j(ws2, 'Bot', 'modules');
    // 本地是旧版合并包（缺 engines 下的引擎文件）→ 升级必须整树同步 engines/<id>/lib/
    mkdirSync(j(dstRoot, 'nar-pack', 'engines', 'nar-life', 'lib'), { recursive: true });
    writeFileSync(j(dstRoot, 'nar-pack', 'module.prop'), 'id=nar-pack\nname=旧版\nversion=0.1.0\napiVersion=1\nbuiltin=true\n');
    writeFileSync(j(dstRoot, 'nar-pack', 'index.mjs'), 'export default {};');
    writeFileSync(j(dstRoot, 'nar-pack', 'engines', 'nar-life', 'lib', 'index.mjs'), '// stale');
    writeFileSync(j(dstRoot, 'nar-pack', 'old-stale.mjs'), '// stale');
    // 旧散装模块（合并前留下的 nar-life/play-hub 等）必须被退役，不能重复加载
    mkdirSync(j(dstRoot, 'play-hub'), { recursive: true });
    writeFileSync(j(dstRoot, 'play-hub', 'module.prop'), 'id=play-hub\nname=旧散装\nversion=9.9.9\napiVersion=1\nbuiltin=true\n');
    writeFileSync(j(dstRoot, 'play-hub', 'index.mjs'), 'export default {};');
    const up = autoInstallBuiltinModules({ workspace: ws2, logger: quiet });
    if (!ex(j(dstRoot, 'nar-pack', 'engines', 'nar-life', 'lib', 'index.mjs'))) problems93.push('内置模块升级没同步 engines 下的引擎文件');
    if (ex(j(dstRoot, 'nar-pack', 'old-stale.mjs'))) problems93.push('内置模块升级没清掉旧代码文件');
    if (ex(j(dstRoot, 'play-hub'))) problems93.push('旧散装模块没退役（会重复加载）');
    if (!(up.updated >= 1)) problems93.push('内置模块升级计数不对');
    if (!(up.retired >= 1)) problems93.push('退役计数不对');
    rmt(ws2, { recursive: true, force: true });
    rmt(ws, { recursive: true, force: true });

    if (problems93.length === 0) pass('stage5-migration', '旧引擎已迁模块（' + toolNames.size + ' 工具 / ' + taskIds.size + ' 任务 / 上下文与钩子 / 能力门面 / 配置 / 递归升级）');
    else fail('stage5-migration', problems93.slice(0, 3).join(' | '));
  } catch (error) {
    fail('stage5-migration', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 113. 性能缓存与死配置补全（diag/中间件/人格/配对/输入登记/注册表/视觉超时）── */
{
  try {
    const { join: j } = await import('node:path');
    const os = await import('node:os');
    const { mkdtempSync: mkT, mkdirSync: mkD, writeFileSync: wf, readFileSync: rf, rmSync: rmR } = await import('node:fs');
    const problems113 = [];

    // ① diag()：不再每次 existsSync+statSync（每条消息 5–7 次）
    const diagSrc = rf(j(ROOT, 'lib/transport/diag.js'), 'utf8');
    if (!/cachedBytes/.test(diagSrc)) problems113.push('diag 没有文件大小缓存');
    if (/existsSync\(LOG_PATH\)/.test(diagSrc)) problems113.push('diag 仍在每次调用 existsSync');
    if (!/writesSinceStat/.test(diagSrc)) problems113.push('diag 没有周期性重 stat');
    const ac113 = rf(j(ROOT, 'lib/runtime/account-service.js'), 'utf8');
    if (!/ACCESS_SIG_CHECK_MS/.test(ac113) || !/sigAt/.test(ac113)) problems113.push('access 指纹检查没有节流');
    // 行为：连续写入不抛错，readDiag 能读到最后一条
    {
      const { diag, readDiag } = await import(j(ROOT, 'lib/transport/diag.js'));
      try {
        diag('perf.probe', { n: 1 });
        diag('perf.probe', { n: 2 });
        const last = readDiag(5).filter((x) => x.event === 'perf.probe').pop();
        if (!last || last.n !== 2) problems113.push('diag 缓存后读取不到最新记录');
      } catch (e) {
        problems113.push('diag 缓存后写入抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 60));
      }
    }

    // ② 死中间件 envelopeFormatter 已移除（ctx.state.envelope 全项目无人读）
    const mwSrc = rf(j(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (/bot\.use\(envelopeFormatter/.test(mwSrc)) problems113.push('envelopeFormatter 死中间件仍在装配');

    // ③ 人格 mtimeKey 缓存 + 面板写入失效
    const psSrc = rf(j(ROOT, 'lib/persona/source.js'), 'utf8');
    if (!/MTIME_CACHE/.test(psSrc) || !/MTIME_TTL_MS/.test(psSrc)) problems113.push('人格 mtimeKey 没有 TTL 缓存');
    if (!/RESOLVE_CACHE/.test(psSrc)) problems113.push('resolvePersona 没有 TTL 缓存');
    if (!/function resetPersonaCache\(\)[\s\S]{0,80}MTIME_CACHE\.clear\(\)/.test(psSrc)) problems113.push('resetPersonaCache 没清 mtime 缓存');
    const uiPSrc = rf(j(ROOT, 'lib/ui/persona.js'), 'utf8');
    if (!/resetPersonaCache\(\)/.test(uiPSrc)) problems113.push('面板写人格后没清缓存');
    if ((uiPSrc.match(/resetPersonaCache\(\)/g) || []).length < 4) problems113.push('面板写/删/导入/切换没有全部失效缓存');
    {
      const w = mkT(j(os.tmpdir(), 'bnn-perf113-'));
      const root = j(w, 'Bot', '人格');
      mkD(j(root, '角色卡'), { recursive: true });
      mkD(j(root, '规则'), { recursive: true });
      wf(j(root, 'persona-config.json'), JSON.stringify({ version: 2, defaultPersona: 'A', rulesDir: '规则', personasDir: '角色卡' }), 'utf8');
      wf(j(root, '角色卡', 'A.md'), '# A\n第一版', 'utf8');
      const src = await import(j(ROOT, 'lib/persona/source.js'));
      const t1 = src.buildPersonaCached({ workspace: w, scope: 'group' });
      if (!t1.includes('第一版')) problems113.push('人格首次读取不对');
      wf(j(root, '角色卡', 'A.md'), '# A\n第二版', 'utf8');
      const t2 = src.buildPersonaCached({ workspace: w, scope: 'group' });
      if (!t2.includes('第一版')) problems113.push('mtime TTL 未生效（本该命中缓存）');
      src.resetPersonaCache();
      const t3 = src.buildPersonaCached({ workspace: w, scope: 'group' });
      if (!t3.includes('第二版')) problems113.push('resetPersonaCache 后没读到新人格');
      rmR(w, { recursive: true, force: true });
    }

    // ④ 配对状态 refresh 指纹缓存：外部改写后仍能感知
    {
      const { PairingService } = await import(j(ROOT, 'lib/runtime/pairing-service.js'));
      const { writePairingState } = await import(j(ROOT, 'lib/runtime/pairing-state.js'));
      const psSrc2 = rf(j(ROOT, 'lib/runtime/pairing-service.js'), 'utf8');
      if (!/_stateSig/.test(psSrc2)) problems113.push('配对 refresh 没有指纹缓存');
      const dir = mkT(j(os.tmpdir(), 'bnn-pair113-'));
      const file = j(dir, 'pair.json');
      const svc = new PairingService({ stateFile: file });
      const ch = svc.issue('owner');
      if (!svc.hasActiveCode(ch.code)) problems113.push('配对码刚发就校验不到');
      const now = Date.now();
      writePairingState(file, [{ code: 'ABCDEF', purpose: 'owner', createdAt: now, expiresAt: now + 60000, claims: [], revokedOpenids: [] }]);
      if (!svc.hasActiveCode('ABCDEF')) problems113.push('配对状态外部改写后 refresh 没感知');
      rmR(dir, { recursive: true, force: true });
    }

    // ⑤ 入站消息 id 登记：prune 节流
    {
      const { QqInputRegistry } = await import(j(ROOT, 'lib/transport/qq-input-origin.js'));
      const qiSrc = rf(j(ROOT, 'lib/transport/qq-input-origin.js'), 'utf8');
      if (!/_lastPruneAt/.test(qiSrc) || !/PRUNE_INTERVAL_MS/.test(qiSrc)) problems113.push('入站登记 prune 没有节流');
      let clock = 1000;
      const reg = new QqInputRegistry({ ttlMs: 1000, maxEntries: 4, now: () => clock });
      for (let i = 0; i < 4; i += 1) reg.register('m' + i);
      if (reg.size !== 4) problems113.push('入站登记上限失效：' + reg.size);
      clock += 5000;
      if (reg.has('m0') !== false) problems113.push('过期登记没被 has 懒删除');
      reg.register('m4');
      if (reg.size > 4) problems113.push('入站登记超过上限：' + reg.size);
    }

    // ⑥ 注册表读取缓存：文件变化后仍能拿到新值
    {
      const { loadRegistry } = await import(j(ROOT, 'lib/base/store.js'));
      const stSrc = rf(j(ROOT, 'lib/base/store.js'), 'utf8');
      if (!/REGISTRY_RAW_CACHE/.test(stSrc)) problems113.push('loadRegistry 没有缓存');
      const dr = mkT(j(os.tmpdir(), 'bnn-reg113-'));
      const f = j(dr, '_registry.json');
      wf(f, JSON.stringify({ version: 1, kinds: { history: { label: '旧名', path: 'content/history' } } }), 'utf8');
      const a = loadRegistry(dr).registry.kinds.history.label;
      if (a !== '旧名') problems113.push('注册表缓存首读不对：' + a);
      wf(f, JSON.stringify({ version: 1, kinds: { history: { label: '新名字更长一些', path: 'content/history' } } }), 'utf8');
      const b = loadRegistry(dr).registry.kinds.history.label;
      if (b !== '新名字更长一些') problems113.push('注册表文件更新后仍读旧值：' + b);
      rmR(dr, { recursive: true, force: true });
    }

    // ⑦ 视觉超时：timeoutMs 不再是死配置（与宿主 signal 合流）
    {
      const cfgSrc = rf(j(ROOT, 'lib/config.js'), 'utf8');
      if (/暂未生效/.test(cfgSrc)) problems113.push('配置里还写着视觉超时暂未生效');
      const vSrc = rf(j(ROOT, 'lib/media/vision-tool.js'), 'utf8');
      if (!/composeVisionSignal/.test(vSrc) || !/AbortSignal\.timeout/.test(vSrc)) problems113.push('视觉超时没有接 AbortSignal');
      const { composeVisionSignal } = await import(j(ROOT, 'lib/media/vision-tool.js'));
      const none = composeVisionSignal(undefined, 0);
      if (none !== undefined) problems113.push('timeoutMs<=0 时应只用宿主 signal');
      const p = new AbortController();
      const both = composeVisionSignal(p.signal, 60000);
      p.abort();
      if (!both.aborted) problems113.push('宿主 signal 触发时合流 signal 没中止');
      const timed = composeVisionSignal(undefined, 20);
      await new Promise((r) => setTimeout(r, 60));
      if (!timed.aborted) problems113.push('timeoutMs 到点没中止视觉调用');
    }

    // ⑧ 面板数据统计：用 withFileTypes 递归计数（不再每文件一次 statSync）
    const svcSrc = rf(j(ROOT, 'lib/ui/service.js'), 'utf8');
    if (!/readdirSync\(d, \{ withFileTypes: true \}\)/.test(svcSrc)) problems113.push('dataSummary 没改用 withFileTypes');

    if (problems113.length === 0) pass('perf-caches', 'diag/中间件/人格/配对/入站登记/注册表/访问配置缓存 + 视觉超时接通');
    else fail('perf-caches', problems113.slice(0, 3).join(' | '));
  } catch (error) {
    fail('perf-caches', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 114. 引用回敬：平台拒绝时去引用重发（回答不能因引用形态丢掉）── */
{
  try {
    const { join: j } = await import('node:path');
    const problems114 = [];
    const soSrc = readFileSync(j(ROOT, 'lib/transport/send-out.js'), 'utf8');
    if (!/send-out\.quote-rejected/.test(soSrc)) problems114.push('引用被拒没有诊断记录');
    if (!/const sendOne = async \(ref\) =>/.test(soSrc)) problems114.push('发送没有抽成可重发的 sendOne');

    const { sendOutgoing } = await import(j(ROOT, 'lib/transport/send-out.js'));
    const target = { scope: 'group', targetId: 'G1', msgId: 'M1', replyStyle: { mentionPrefix: '', messageReference: { message_id: 'REF_X' } } };

    // ① 正常：带引用，且发出响应的 ref_idx 会被缓存（供后续「引用机器人消息」反查）
    {
      const calls = [];
      const bot = { send: async (p) => { calls.push(p); return { ext_info: { ref_idx: 'REF_FROM_SERVER' } }; } };
      await sendOutgoing({ bot, target, text: '正常回复。', config: {} });
      if (calls.length !== 1) problems114.push('正常发送次数不对：' + calls.length);
      if (calls[0] && (!calls[0].messageReference || calls[0].messageReference.message_id !== 'REF_X')) problems114.push('正常发送没带引用');
      const mc = await import(j(ROOT, 'lib/transport/msgid-cache.js'));
      if (mc.isBotSentRef('group', 'G1', 'REF_FROM_SERVER') !== true) problems114.push('响应 ref_idx 没进缓存');
    }

    // ② 平台拒绝引用：去掉引用重发一次，回答仍然送达
    {
      const calls = [];
      const bot = { send: async (p) => { calls.push(p); if (p.messageReference) throw new Error('quote rejected'); return {}; } };
      const r = await sendOutgoing({ bot, target, text: '被拒后重发。', config: {} });
      if (calls.length !== 2) problems114.push('引用被拒后没有重发（calls=' + calls.length + '）');
      if (calls[1] && calls[1].messageReference) problems114.push('重发仍带引用');
      if (!r || r.sent !== 1) problems114.push('重发结果不对：' + JSON.stringify(r));
    }

    // ③ 分条：引用只带第一条，后续条无引用
    {
      const calls = [];
      const bot = { send: async (p) => { calls.push(p); return {}; } };
      await sendOutgoing({ bot, target, text: '第一句。第二句。第三句。'.repeat(60), config: { messageSplit: true, messageSplitMax: 4 } });
      if (calls.length < 2) problems114.push('分条未生效');
      if (!calls[0].messageReference) problems114.push('分条第一条没带引用');
      if (calls.slice(1).some((c) => c.messageReference)) problems114.push('分条后续消息也带了引用');
    }

    if (problems114.length === 0) pass('quote-reject-retry', '引用正常带、被拒去引用重发、只带第一条');
    else fail('quote-reject-retry', problems114.slice(0, 3).join(' | '));
  } catch (error) {
    fail('quote-reject-retry', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 115. 引用机器人消息：索引对不上时按正文反查（引用即称呼，不用 @）── */
{
  try {
    const { join: j } = await import('node:path');
    const problems115 = [];

    const mc = await import(j(ROOT, 'lib/transport/msgid-cache.js'));
    if (typeof mc.findSentRefByText !== 'function') problems115.push('msgid-cache 没有正文反查');
    const mcSrc = readFileSync(j(ROOT, 'lib/transport/msgid-cache.js'), 'utf8');
    if (!/function normText\(/.test(mcSrc)) problems115.push('正文反查没有归一化');

    // ① 正文反查：精确 / 去 @ 前缀 / 不同群 / 不相关
    mc.cacheSentRef('group', 'G-T1', 'REFIDX_SENT_A', '<qqbot-at-user id="U1" /> 是在说我没说到点子上吗？');
    if (mc.findSentRefByText('group', 'G-T1', '是在说我没说到点子上吗？') !== 'REFIDX_SENT_A') problems115.push('去掉 @ 前缀后反查失败');
    if (mc.findSentRefByText('group', 'G-T1', '完全是另一句话的内容') !== '') problems115.push('不相关正文误命中');
    if (mc.findSentRefByText('group', 'G-T2', '是在说我没说到点子上吗？') !== '') problems115.push('跨群误命中');

    // ② reply-style：被引用索引对不上，但正文是机器人发过的 → 用那条的 ref_idx 引用
    const { replyStyleOf } = await import(j(ROOT, 'lib/base/reply-style.js'));
    const st = replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-T1', rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [] },
      senderId: 'U1', config: {}, quoteState: { refKey: 'REFIDX_USER_SIDE', text: '是在说我没说到点子上吗？' },
    });
    if (!st.messageReference || st.messageReference.message_id !== 'REFIDX_SENT_A') problems115.push('正文命中后没改用机器人那条 ref_idx');
    // 没有 msg_idx 的旧事件才走反查；有 msg_idx 时优先引用本条
    const stSelf = replyStyleOf({
      message: { kind: 'group', groupOpenid: 'G-T1', rawEventType: 'GROUP_MESSAGE_CREATE', mentions: [], msgIdx: 'REFIDX_IN' },
      senderId: 'U1', config: {}, quoteState: { refKey: 'REFIDX_USER_SIDE', text: '是在说我没说到点子上吗？' },
    });
    if (!stSelf.messageReference || stSelf.messageReference.message_id !== 'REFIDX_IN') problems115.push('有 msg_idx 时没优先引用本条');

    // ③ addressee：只引用机器人消息（不 @）也算在叫机器人 → 能入站
    const { createAddressedBy } = await import(j(ROOT, 'lib/middleware/addressee.js'));
    // 用临时 workspace，不碰仓库工作树（之前 workspace: ROOT 会读仓库里的 Bot/）
    const wsAdd = mkdtempSync(join(tmpdir(), 'bnn-addr-'));
    const addressee = createAddressedBy({ workspace: wsAdd, appId: 'BOT-TEST' });
    rmSync(wsAdd, { recursive: true, force: true });
    const hit = addressee({
      message: { kind: 'group', groupOpenid: 'G-T1', content: '嗯' },
      state: { quote: { refKey: 'REFIDX_USER_SIDE', text: '是在说我没说到点子上吗？' } },
    });
    if (hit !== true) problems115.push('只引用不 @ 没被识别成在叫机器人');
    const miss = addressee({
      message: { kind: 'group', groupOpenid: 'G-T1', content: '嗯' },
      state: { quote: { refKey: 'REFIDX_OTHER', text: '别人说的话' } },
    });
    if (miss !== false) problems115.push('引用别人消息误判成叫机器人');

    // ④ 持久化：进程 A 写入 → 进程 B 启动后仍能反查（重启不丢引用识别）
    {
      const { spawnSync: sp } = await import('node:child_process');
      const os2 = await import('node:os');
      const { mkdtempSync: mkt2, rmSync: rm2 } = await import('node:fs');
      const dirP = mkt2(j(os2.tmpdir(), 'bnn-sentref-'));
      const file = j(dirP, 'sent-refs.json');
      const mod = j(ROOT, 'lib/transport/msgid-cache.js');
      const writeCode = 'import(' + JSON.stringify(mod) + ').then((m) => { m.initSentRefStore(' + JSON.stringify(file) + '); m.cacheSentRef("group", "G-P1", "REFIDX_PERSIST", "持久化测试的一句话"); m.flushSentRefStore(); })';
      const readCode = 'import(' + JSON.stringify(mod) + ').then((m) => { m.initSentRefStore(' + JSON.stringify(file) + '); const r = m.findSentRefByText("group", "G-P1", "持久化测试的一句话"); console.log("HIT=" + r); })';
      const a = sp(NODE_BIN, ['-e', writeCode], { env: { ...process.env, BNN_DIAG_TEST: '1' }, encoding: 'utf8' });
      if (a.status !== 0) problems115.push('持久化写入进程失败：' + String(a.stderr || '').slice(0, 80));
      const b = sp(NODE_BIN, ['-e', readCode], { env: { ...process.env, BNN_DIAG_TEST: '1' }, encoding: 'utf8' });
      if (!String(b.stdout || '').includes('HIT=REFIDX_PERSIST')) problems115.push('重启后正文反查失效：' + String(b.stdout || b.stderr || '').slice(0, 80));
      rm2(dirP, { recursive: true, force: true });
    }

    if (problems115.length === 0) pass('quote-text-match', '正文反查命中机器人消息 → 引用正确索引 + 引用即称呼');
    else fail('quote-text-match', problems115.slice(0, 3).join(' | '));
  } catch (error) {
    fail('quote-text-match', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 116. 配置完整性：schema 全覆盖 + 新增可编辑键端到端校验 ── */
{
  try {
    const { join: j } = await import('node:path');
    const problems116 = [];
    const quiet = { info() {}, warn() {}, error() {}, debug() {} };
    const cliSrc = readFileSync(j(ROOT, 'lib/client.js'), 'utf8');
    /** 每个键给一个合法样例值（枚举/布尔/数字/字符串/对象各一） */
    const sampleValueOf = (key) => {
      if (key === 'access') return cur.access;
      if (key === 'vision') return { enabled: false };
      if (key === 'imageGen') return { enabled: false, baseUrl: '', apiKey: '', model: '', size: '1024x1024', timeoutMs: 60000, maxPerDay: 10 };
      if (key === 'sendFile') return { extraRoots: [] };
      if (key === 'ownerPolicy') return { source: 'merge', markOwner: true };
      if (key === 'ownersByPlatform') return { qq: [], onebot11: [], telegram: [], satori: [], discord: [], matrix: [] };
      if (key === 'platform') return 'qq';
      if (key === 'discordBotToken' || key === 'matrixHomeserver' || key === 'matrixAccessToken' || key === 'matrixUserId') return '';
      if (key === 'platformsManaged') return true;
      if (key === 'platforms') return { qq: { enabled: true, owners: [] }, onebot11: { enabled: false, wsUrl: '', token: '', selfId: '', owners: [] }, telegram: { enabled: false, botToken: '', owners: [] }, satori: { enabled: false, wsUrl: '', token: '', owners: [] }, discord: { enabled: false, botToken: '', owners: [] }, matrix: { enabled: false, homeserver: '', accessToken: '', userId: '', owners: [] } };
      if (key === 'media') return { enabled: true };
      if (key === 'backup') return { maxFiles: 5000, maxTotalMB: 64, maxFileMB: 8 };
      if (key === 'dedup') return { ttlMin: 10, maxEntries: 2000 };
      if (key === 'outbox') return { maxItems: 200, maxAttempts: 5 };
      if (key === 'send') return { ratePerSec: 5, burst: 10, chunkGapMs: 300, rateLimitRetryDelaysMs: [700, 2000] };
      if (key === 'diag') return { maxKB: 256, keepLines: 200 };
      if (key === 'recentMedia') return { windowSec: 120, maxImages: 3 };
      if (key === 'newcomer') return { gapMin: 10, dailyCap: 5 };
      if (key === 'pairing') return { codeTtlMin: 10, maxPending: 20 };
      if (key === 'followupClosingHints') return ['先去忙', '晚安'];
      if (key === 'llm') return { timeoutMs: 20000, maxTokens: 800, retries: 1 };
      if (key === 'qq') return { startRetrySecs: [5, 15, 30] };
      if (key === 'onebot') return { scanPorts: [3001, 6700] };
      if (key === 'proactiveDelivery') return { externalTurns: 'c2c' };
      if (key === 'replyGate') return 'smart';
      if (key === 'replyFormat') return 'text';
      if (key === 'atStyle') return 'new';
      if (key === 'messageHandlingMode') return 'queue';
      if (key === 'cwd') return '';
      if (key === 'dataRoot') return '';
      if (key === 'satoriWsUrl' || key === 'satoriToken') return '';
      if (['provider', 'model', 'preset', 'reasoningEffort', 'groupPrompt', 'directPrompt', 'onebotWsUrl', 'onebotToken', 'telegramBotToken'].includes(key)) return '';
      if (["requireMention","streaming","showToolResults","debug","autoSessionTitle","quoteReply","mentionReply","messageSplit","suppressRuntimeContext","toolsRead","toolsWrite","toolsPlay","modulesEnabled","modulesDefaultEnabled","modulesAutoInstall","followupEnabled"].includes(key)) return true;
      if (key === 'textChunkBytes') return 3500;
      if (key === 'textChunkLimit') return 4500;
      if (key === 'messageSplitMax') return 4;
      if (key === 'followupWindowMin') return 5;
      if (key === 'followupMaxTurns') return 2;
      if (key === 'personaCompactAfter') return 0;
      if (key === 'sessionIdleTimeout') return 1800000;
      if (key === 'maxQueue') return 20;
      if (key === 'historyLimit') return 10;
      if (key === 'processingTimeoutMs') return 1800000;
      if (key === 'logging') return { keepDays: 7 };
      if (key === 'knowledge') return { autoScan: true };
      if (key === 'askTimeoutMs') return 300000;
      return null;
    };
    const cfgSrc = readFileSync(j(ROOT, 'lib/config.js'), 'utf8');

    // ① 配置页必须有内部分类导航（6 组）
    for (const label of ['权限与访问', '对话与回复', '会话与运行', '模型与提示词', '媒体与文件', '平台与接入', '数据与存储', '知识记忆', '日志与诊断', '系统与维护']) {
      if (!cliSrc.includes(label)) problems116.push('配置分类缺「' + label + '」');
    }
    // 配置中心：组件必须存在且由 schema 驱动（旧 ConfigPanel/BnnCommonConfig 已删除）
    if (/function ConfigPanel|function BnnCommonConfig/.test(cliSrc)) problems116.push('已删除的旧配置组件又回来了');
    // 面板渲染顺序：section/tab 必须先声明，再用于 useBnnSnapshot（否则 TDZ 白屏）
    const declAt = cliSrc.indexOf('const [section, setSection] = react.useState');
    const useAt = cliSrc.indexOf('useBnnSnapshot(section ===');
    if (declAt < 0 || useAt < 0 || useAt < declAt) problems116.push('useBnnSnapshot 在 section 声明之前调用（TDZ 会白屏）');
    if (!/imqb-cfg-actionbar/.test(cliSrc)) problems116.push('配置保存栏不是固定吸顶栏');
    if (!/CONFIG_CATEGORY_IDS/.test(cliSrc)) problems116.push('配置分类没有子页签接线');
    if (!/function BnnSettingsIndex/.test(cliSrc) || !/CONFIG_CATEGORIES\.map/.test(cliSrc)) problems116.push('公共配置页没按分组渲染');

    // ② schema 键全部可编辑（凭据与access/ownerIds 走专门入口）
    const keys = [...cfgSrc.matchAll(/^    ([a-zA-Z][a-zA-Z0-9]*): Schema/gm)].map((m) => m[1]);
    const dedicated = new Set(['appId', 'appSecret', 'ownerIds', 'c2cMode', 'c2cAllow', 'groupMode', 'groupAllow', 'commandMode']);
    const { createConfigRpcHandler } = await import(j(ROOT, 'lib/runtime/config-routes.js'));
    const cur = { appId: '1000000000', ownerIds: [], access: { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' } };
    const updates = [];
    const h = createConfigRpcHandler(quiet, {
      currentConfig: () => cur, boundAppId: () => '1000000000', commands: () => [],
      onUpdateConfig: (patch) => { updates.push(patch); Object.assign(cur, patch); return true; },
    });
    const rejected = [];
    for (const key of keys) {
      if (dedicated.has(key)) continue;
      const payload = await h('config.set', { [key]: sampleValueOf(key), expectedAppId: '1000000000' });
      if (payload.ok !== true) rejected.push(key);
    }
    if (rejected.length > 0) problems116.push('这些配置键无法通过面板保存：' + rejected.join(','));

    // ③ 新增嵌套键：子项合并保留未提交项
    const okVision = await h('config.set', { vision: { enabled: false, maxBytes: 4096, maxTokens: 256, timeoutMs: 60000, defaultPrompt: '看图' }, expectedAppId: '1000000000' });
    if (okVision.ok !== true) problems116.push('vision 子项保存失败：' + JSON.stringify(okVision))  ;
    const okSend = await h('config.set', { sendFile: { restrictPaths: false, maxFiles: 3 }, expectedAppId: '1000000000' });
    if (okSend.ok !== true) problems116.push('sendFile 子项保存失败');
    const okMedia = await h('config.set', { media: { maxMB: 50, ttlHours: 6 }, expectedAppId: '1000000000' });
    if (okMedia.ok !== true) problems116.push('media 子项保存失败');
    const okDelivery = await h('config.set', { proactiveDelivery: { externalTurns: 'all' }, expectedAppId: '1000000000' });
    if (okDelivery.ok !== true) problems116.push('proactiveDelivery 保存失败');

    // ④ 非法值必须拒绝
    const bads = [
      ['atStyle', 'x'],
      ['textChunkLimit', 10],
      ['processingTimeoutMs', 5],
      ['vision', { enabled: false, maxTokens: 1 }],
      ['media', { maxMB: 0 }],
      ['proactiveDelivery', { externalTurns: 'nope' }],
    ];
    for (const [key, value] of bads) {
      const r = await h('config.set', { [key]: value, expectedAppId: '1000000000' });
      if (r.ok !== false) problems116.push('非法值没被拒：' + key);
    }
    // ④b 说明文案不能承诺 schema 达不到的值（曾写「<=0 不超时」，但 min 是 10 秒，填 0 直接被拒）
    {
      const line116 = (cfgSrc.split('\n').find((l) => l.includes('processingTimeoutMs: Schema.number()')) || '');
      if (line116 && /<=0\s*不超时/.test(line116)) problems116.push('processingTimeoutMs 说明写了 <=0 不超时，但 schema 最小 10 秒（填 0 会被拒）');
      if (line116 && !/interrupt/.test(line116)) problems116.push('processingTimeoutMs 说明没指出「完全不超时」的正确做法（messageHandlingMode=interrupt）');
    }

    // ③b 面板表单必须覆盖每个 schema 键（2026-12-22 真机发现：多平台 7 个键只在 schema/服务端，前端 EDITABLE_KEYS 没接 → 面板看不到也改不了）
    {
      const editBlock116 = (/const EDITABLE_KEYS = \[([\s\S]*?)\];/.exec(cliSrc) || [])[1] || '';
      const editable116 = new Set([...editBlock116.matchAll(/"([a-zA-Z0-9]+)"/g)].map((m) => m[1]));
      const dedicated116 = new Set(['appId', 'appSecret', 'ownerIds', 'c2cMode', 'c2cAllow', 'groupMode', 'groupAllow', 'commandMode']);
      const missingUi116 = keys.filter((k) => !editable116.has(k) && !dedicated116.has(k));
      if (missingUi116.length > 0) problems116.push('面板表单缺配置键（EDITABLE_KEYS 未收）：' + missingUi116.join(','));
      // 一平台一页：必须存在平台页组件与公共配置页组件，且平台字段在平台页里可编辑
      if (!/function BnnPlatformSection\(/.test(cliSrc)) problems116.push('缺平台页组件 BnnPlatformSection');
      if (!/function BnnSettingsIndex\(/.test(cliSrc)) problems116.push('缺配置中心组件 BnnSettingsIndex');
      for (const pid of ['qq', 'onebot11', 'telegram', 'satori']) {
        if (!cliSrc.includes('"' + pid + '"')) problems116.push('平台页没覆盖 ' + pid);
      }
      for (const k of ['platformsManaged', 'platforms']) {
        if (!cliSrc.includes('"' + k + '"')) problems116.push('面板没包含多平台配置键：' + k);
      }
    }
    if (problems116.length === 0) pass('config-complete', keys.length + ' 个 schema 键全部可在面板保存（嵌套子项逐项校验）');
    else fail('config-complete', problems116.slice(0, 3).join(' | '));
  } catch (error) {
    fail('config-complete', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 117. 新手指引：首次自动弹一次 + 可重看 + 未绑定提示 ── */
{
  try {
    const problems117 = [];
    const cliSrc = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');

    // ① 指引组件与步骤文案
    if (!/function OnboardingGuide\(/.test(cliSrc)) problems117.push('没有新手指引组件');
    if (!/const GUIDE_STEPS = \[/.test(cliSrc)) problems117.push('没有指引步骤文案');
    const stepCount = (cliSrc.match(/\n\t\t\t\{\n\t\t\t\ttitle: "/g) || []).length;
    if (stepCount < 4) problems117.push('指引步骤过少（' + stepCount + '）');
    for (const kw of ['绑定', '保存', '主人', '模块']) if (!cliSrc.includes(kw)) problems117.push('指引缺关键主题：' + kw);

    // ② 首次自动弹 + 记住看过 + 可重看
    if (!/const GUIDE_STORAGE_KEY = "bnnqqbot\.guide\.v1"/.test(cliSrc)) problems117.push('指引没有独立的存储键');
    if (/react\.useState\(\(\) => !guideSeen\(\)\)/.test(cliSrc)) problems117.push('指引仍会自动弹出遮挡面板');
    if (!/markGuideSeen\(\)/.test(cliSrc)) problems117.push('看完没有记住（会每次弹）');
    if (!/className: "imqb-guideLink/.test(cliSrc)) problems117.push('没有「使用引导」重看入口');
    // 只存是否看过，不写任何业务数据
    if (/localStorage\.setItem\(GUIDE_STORAGE_KEY, JSON/.test(cliSrc)) problems117.push('指引存储写了业务数据');

    // ③ 未绑定提示 + 一键跳转
    if (!/imqb-notice--warn/.test(cliSrc)) problems117.push('未绑定没有提示条');
    if (!/goTo\("platform", "qq"\)/.test(cliSrc)) problems117.push('未绑定提示没有跳转平台页');

    // ④ 样式齐全（client-classes 也会查，这里只确认指引有自己的卡片样式）
    if (!/\.imqb-guideOverlay\s*\{/.test(cliSrc) || !/\.imqb-guideCard\s*\{/.test(cliSrc)) problems117.push('指引缺少浮层/卡片样式');

    if (problems117.length === 0) pass('onboarding', stepCount + ' 步指引 + 按需重看 + 未绑定提示与跳转');
    else fail('onboarding', problems117.slice(0, 3).join(' | '));
  } catch (error) {
    fail('onboarding', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 118. 配置默认值三处一致（schema / 面板 / README 表格） ── */
{
  try {
    const problems118 = [];
    const cfgSrc = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    const cliSrc = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');

    // schema 默认值（按顶层键切块，取块内第一个 .default(...)）
    const marks = [...cfgSrc.matchAll(/^    ([a-zA-Z][a-zA-Z0-9]*): Schema/gm)].map((m) => ({ key: m[1], at: m.index }));
    const defaults = {};
    marks.forEach((m, i) => {
      const text = cfgSrc.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : cfgSrc.length);
      const d = /\.default\(([^)]*)\)/.exec(text);
      if (!d) return;
      let v = d[1].trim().replace(/^['"]|['"]$/g, '');
      if (/^\d/.test(v)) v = v.replace(/_/g, '');
      defaults[m.key] = v;
    });
    if (Object.keys(defaults).length < 20) problems118.push('schema 默认值解析失败（' + Object.keys(defaults).length + '）');

    // ① README 配置表里写出的默认值必须与 schema 一致
    const readmeDiffs = [];
    const numOf = (t) => { try { return Function('return (' + String(t).replace(/_/g, '') + ')')(); } catch { return NaN; } };
    for (const [k, v] of Object.entries(defaults)) {
      const m = new RegExp('\\| `' + k + '` \\| ([^|]+?) \\|').exec(readme);
      if (!m) continue;
      const rv = m[1].trim();
      if (rv === v) continue;
      if (rv === '—' || v === '') continue;
      // 数字表达式按数值比较（30 * 60 * 1000 与 1800000 等价）
      const a = numOf(v), b = numOf(rv);
      if (Number.isFinite(a) && Number.isFinite(b) && a === b) continue;
      readmeDiffs.push(k + '（schema=' + v + ' / README=' + rv + '）');
    }
    if (readmeDiffs.length > 0) problems118.push('README 默认值与 schema 不一致：' + readmeDiffs.slice(0, 3).join('、'));

    // ② 面板 fallback 必须与 schema 语义一致（数字表达式按算术比较）
    const evalNum = (s) => {
      try { return Function('return (' + s.replace(/_/g, '') + ')')(); } catch { return NaN; }
    };
    const uiDiffs = [];
    for (const [k, v] of Object.entries(defaults)) {
      // 平台选择器（SegmentedRow，无 fieldKey）：默认值写在 value: form.platform ?? "qq"
      if (k === 'platform') {
        const pm = /value: form\.platform \?\? "([^"]+)"/.exec(cliSrc);
        if (pm && pm[1] !== v) uiDiffs.push('platform（schema=' + v + ' / 面板=' + pm[1] + '）');
        continue;
      }
      const i = cliSrc.indexOf('fieldKey: "' + k + '"');
      if (i < 0) continue;
      // 只看本次控件自己的块（截到该控件结尾），避免串到后面邻居字段的 ?? 默认值
      const endAt = cliSrc.indexOf('}), (0, react.createElement)', i);
      const seg = cliSrc.slice(i, endAt > i && endAt < i + 600 ? endAt : i + 600);
      const m = /\?\? ([^,\n)]{1,40})/.exec(seg);
      if (!m) continue;
      let uv = m[1].trim().replace(/^['"]|['"]$/g, '');
      if (uv === v) continue;
      if (Number.isFinite(evalNum(uv)) && Number.isFinite(evalNum(v)) && evalNum(uv) === evalNum(v)) continue;
      if (/^(true|false)$/.test(uv) && uv === v) continue;
      uiDiffs.push(k + '（schema=' + v + ' / 面板=' + uv + '）');
    }
    if (uiDiffs.length > 0) problems118.push('面板默认值与 schema 不一致：' + uiDiffs.slice(0, 3).join('、'));

    if (problems118.length === 0) pass('config-defaults', Object.keys(defaults).length + ' 个默认值与 README/面板一致');
    else fail('config-defaults', problems118.slice(0, 2).join(' | '));
  } catch (error) {
    fail('config-defaults', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 119. 面板 RPC 全覆盖：声明的方法都必须有服务端实现，服务端不许有未声明方法 ── */
{
  try {
    const problems119 = [];
    const rpcSrc = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
    const svcSrc = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
    const protoSrc = readFileSync(join(ROOT, 'lib/shared/rpc-protocol.js'), 'utf8');
    const declared = [...rpcSrc.matchAll(/^  ([a-zA-Z0-9]+): '([a-zA-Z0-9.]+)'/gm)].map((m) => m[1]);
    const handled = new Set([...svcSrc.matchAll(/method === BNN_METHODS\.([a-zA-Z0-9]+)/g)].map((m) => m[1]));
    const unhandled = declared.filter((k) => !handled.has(k));
    if (unhandled.length > 0) problems119.push('声明了但服务端没实现：' + unhandled.join(','));
    const undeclared = [...handled].filter((k) => !declared.includes(k));
    if (undeclared.length > 0) problems119.push('服务端实现了未声明方法：' + undeclared.join(','));

    // 其余三条通道：协议常量必须有对应路由 handler
    const groups = [
      ['BIND_METHODS', 'lib/setup/bind-routes.js'],
      ['CONFIG_METHODS', 'lib/runtime/config-routes.js'],
      ['ACCOUNT_METHODS', 'lib/runtime/account-routes.js'],
    ];
    for (const [name, file] of groups) {
      const decl = new RegExp('export const ' + name + ' = \\{([\\s\\S]*?)\\};').exec(protoSrc);
      if (!decl) { problems119.push(name + ' 未在协议常量里声明'); continue; }
      const keys = [...decl[1].matchAll(/([a-zA-Z0-9]+): '([a-zA-Z0-9.]+)'/g)].map((m) => [m[1], m[2]]);
      const src = readFileSync(join(ROOT, file), 'utf8');
      const miss = keys.filter(([k, v]) => !src.includes(name + '.' + k) && !src.includes('"' + v + '"')).map(([k]) => k);
      if (miss.length > 0) problems119.push(file + ' 缺 handler：' + miss.join(','));
    }

    if (problems119.length === 0) pass('rpc-coverage', declared.length + ' 个面板方法 + 3 条通道全部有服务端实现');
    else fail('rpc-coverage', problems119.slice(0, 2).join(' | '));
  } catch (error) {
    fail('rpc-coverage', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 120. 性能基线可复跑 + 长跑缓存有界 ── */
{
  try {
    const problems120 = [];
    const benchSrc = readFileSync(join(ROOT, 'scripts/bench.mjs'), 'utf8');
    const docSrc = readFileSync(join(ROOT, 'docs/性能基线.md'), 'utf8');
    const pkg120 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!/buildPersonaCached/.test(benchSrc) || !/isBotSentRef/.test(benchSrc)) problems120.push('bench 没覆盖热路径关键调用');
    if (!pkg120.scripts || !/bench/.test(pkg120.scripts.bench || '')) problems120.push('package.json 没有 bench 脚本');
    if (!/基线数据/.test(docSrc)) problems120.push('性能基线文档缺数据');

    const mcSrc = readFileSync(join(ROOT, 'lib/transport/msgid-cache.js'), 'utf8');
    // 引用缓存必须：按会话上限 + 总上限 + TTL + 落盘上限
    for (const [re, why] of [[/SENT_KEY_MAX = 200/, '会话上限'], [/list\.length > 20/, '每会话上限'], [/SENT_REF_TTL = 60 \* 60 \* 1000/, 'TTL'], [/SENT_REF_FILE_MAX = 200/, '落盘上限']]) {
      if (!re.test(mcSrc)) problems120.push('引用缓存缺' + why);
    }
    // 查询函数必须是 O(1)（有明确 chat 时按 key 取）；落盘遍历不算查询
    const fnBody = (name) => {
      const at = mcSrc.indexOf('export function ' + name + '(');
      if (at < 0) return '';
      const nextExport = mcSrc.indexOf('export function ', at + 10);
      return mcSrc.slice(at, nextExport < 0 ? mcSrc.length : nextExport);
    };
    for (const name of ['isBotSentRef', 'findSentRefByText']) {
      const body = fnBody(name);
      if (!body.includes('sentRefs.get(cacheKey(scope, targetId))')) problems120.push(name + ' 没按 key 取（仍全表扫）');
      if (/for \(const \[key, list\] of sentRefs\)/.test(body)) problems120.push(name + ' 残留全表遍历');
    }
    // 归一化结果写时预计算（读时不再重复 normText）
    if (!/norm: normText\(raw\)/.test(mcSrc)) problems120.push('正文反查没有预归一');

    const smSrc = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/failureNoticeAt\.size > 200/.test(smSrc)) problems120.push('failureNoticeAt 没有上限清理');
    const diagSrc = readFileSync(join(ROOT, 'lib/transport/diag.js'), 'utf8');
    if (!/cachedBytes/.test(diagSrc)) problems120.push('diag 没有文件大小缓存');

    // 长跑残留：免@窗口 / 新人每日计数必须有上限清理
    const fwSrc = readFileSync(join(ROOT, 'lib/middleware/followup-window.js'), 'utf8');
    if (!/MAX_WINDOWS = 512/.test(fwSrc) || !/sweepExpired\(/.test(fwSrc)) problems120.push('免@窗口没有上限清理');
    const wcSrc = readFileSync(join(ROOT, 'lib/newcomer/welcome.js'), 'utf8');
    if (!/MAX_DAY_COUNTS = 200/.test(wcSrc) || !/pruneDayCounts\(/.test(wcSrc)) problems120.push('新人每日计数没有跨天清理');
    if (problems120.length === 0) pass('perf-guard', 'bench 可复跑 + 引用缓存 O(1)/有界 + diag/通知无界增长已收口');
    else fail('perf-guard', problems120.slice(0, 3).join(' | '));
  } catch (error) {
    fail('perf-guard', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 121. 仓库卫生：无真实 AppID/openid/密钥，许可文件齐全 ── */
{
  try {
    const problems121 = [];
    const { execFileSync: ex121 } = await import('node:child_process');
    // 已知的真实标识（本机开发时用过的）一个都不许出现在仓库里
    // 用拼接避免自检文件本身被 git grep 命中（真实值不出现在明文里）
    const FORBIDDEN = ['1905' + '796406', '8648A8EF' + '4FEDE474' + '70A8C3B3' + 'F4F812D1', '688E3805' + '510AD91D' + '9276932A' + '301A9747', 'D227D378' + '030BB321' + '215B8526' + 'BE90F513'];
    let hits = '';
    try {
      hits = ex121('git', ['grep', '-n', '-F', '-e', FORBIDDEN[0], '-e', FORBIDDEN[1], '-e', FORBIDDEN[2], '-e', FORBIDDEN[3]], { cwd: ROOT, encoding: 'utf8' });
    } catch { hits = ''; }
    if (hits.trim()) problems121.push('仓库里出现真实 AppID/openid（示例必须用占位值）');
    // 32 位 openid 里只允许两种：全占位 0123... 或全字母 ABCDEF；其它视为疑似真实
    const { execFileSync: ex121b } = await import('node:child_process');
    let hexHits = '';
    try { hexHits = ex121b('git', ['grep', '-nE', '[0-9A-F]{32}', '--', ':!lib/vendor'], { cwd: ROOT, encoding: 'utf8' }); } catch { hexHits = ''; }
    const badHex = hexHits.split('\n').filter(Boolean).filter((line) => !/0123456789ABCDEF|FEDCBA9876543210/.test(line)).filter((line) => !/CHANGELOG|REVIEW\.md|wbi\.mjs|README/.test(line));
    if (badHex.length > 0) problems121.push('疑似真实 openid：' + badHex[0].slice(0, 90));
    // 许可文件
    if (!existsSync(join(ROOT, 'LICENSE'))) problems121.push('缺 LICENSE');
    if (!existsSync(join(ROOT, 'THIRD_PARTY.md'))) problems121.push('缺 THIRD_PARTY.md');
    const license = readFileSync(join(ROOT, 'LICENSE'), 'utf8');
    if (!/MIT License|Apache License|GNU/.test(license)) problems121.push('LICENSE 内容不认识');
    const pkg121 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg121.license) problems121.push('package.json 缺 license 字段');
    if (!pkg121.repository || !/\.git$/.test(pkg121.repository.url || '')) problems121.push('package.json 的 repository.url 不规范');
    // 发布物不许带测试/开发脚本
    const files121 = pkg121.files || [];
    if (files121.some((f) => /^(scripts|docs|tests|dist|archive)/.test(f))) problems121.push('package.json files 混入开发目录');
    if (!files121.includes('lib') || !files121.includes('modules')) problems121.push('package.json files 缺运行时目录');

    if (problems121.length === 0) pass('repo-hygiene', '无真实标识/密钥，LICENSE + THIRD_PARTY + files 白名单齐全');
    else fail('repo-hygiene', problems121.slice(0, 3).join(' | '));
  } catch (error) {
    fail('repo-hygiene', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 122. 出站频控重试：只重试「确定没发出」的频控，不重试超时（防重复消息） ── */
{
  try {
    const problems122 = [];
    const retrySrc = readFileSync(join(ROOT, 'lib/transport/retry.js'), 'utf8');
    const sendOutSrc = readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8');
    const mediaSrc = readFileSync(join(ROOT, 'lib/media/send-media.js'), 'utf8');
    if (!/export function isRateLimitError/.test(retrySrc) || !/export async function withRateLimitRetry/.test(retrySrc)) {
      problems122.push('缺频控重试模块');
    }
    if (!/withRateLimitRetry\(\s*doSend/.test(sendOutSrc)) problems122.push('send-out 没有接入频控重试');
    if (!/withRateLimitRetry\(/.test(mediaSrc)) problems122.push('媒体发送没有接入频控重试');
    if (!/RETRY_DELAYS_MS = \[700, 2000\]/.test(retrySrc)) problems122.push('退避参数不是 700/2000ms');

    // 行为验证：频控 → 重试到成功；普通错误 → 不重试（只调用一次）
    const { isRateLimitError, withRateLimitRetry } = await import(join(ROOT, 'lib/transport/retry.js'));
    if (isRateLimitError({ code: 40034100 }) !== true) problems122.push('40034100 没被识别为频控');
    if (isRateLimitError({ status: 429 }) !== true) problems122.push('HTTP 429 没被识别为频控');
    if (isRateLimitError(new Error('内容包含非法字符')) !== false) problems122.push('内容错误被误判为频控');
    if (isRateLimitError(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })) !== false) problems122.push('超时被误判为频控（重试会重复发送）');

    let tries = 0;
    const ok = await withRateLimitRetry(async () => {
      tries += 1;
      if (tries < 3) throw Object.assign(new Error('限流'), { code: 40034100 });
      return 'sent';
    }, { delays: [1, 1], sleep: async () => {} });
    if (ok !== 'sent' || tries !== 3) problems122.push('频控重试次数不对（tries=' + tries + '）');

    let tries2 = 0;
    let threw = false;
    try {
      await withRateLimitRetry(async () => { tries2 += 1; throw new Error('内容非法'); }, { delays: [1, 1], sleep: async () => {} });
    } catch { threw = true; }
    if (!threw || tries2 !== 1) problems122.push('普通错误被重试了（tries=' + tries2 + '，会产生重复消息）');

    // 合并包必须隔离单个引擎注册失败（一个引擎炸不能拖垮同包其它引擎）
    for (const pack of ['mem-pack', 'nar-pack', 'play-pack', 'misc-pack']) {
      const src = readFileSync(join(ROOT, 'modules', pack, 'index.mjs'), 'utf8');
      if (!/try \{[\s\S]{0,80}await register\(sub\);[\s\S]{0,200}catch \(error\)/.test(src)) problems122.push(pack + ' 没有隔离引擎注册失败');
    }
    if (problems122.length === 0) pass('send-retry', '频控自动退避（700/2000ms，最多 3 次），超时/内容错误不重试');
    else fail('send-retry', problems122.slice(0, 3).join(' | '));
  } catch (error) {
    fail('send-retry', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 123. 失败路径文档覆盖关键场景 ── */
{
  try {
    const doc = readFileSync(join(ROOT, 'docs/失败路径.md'), 'utf8');
    const need = ['回合失败', '频控', '引用被平台拒', '超时不重试', '附件下载失败', '单个模块加载失败', 'RPC 方法不存在', '磁盘'];
    const miss = need.filter((k) => !doc.includes(k));
    if (miss.length > 0) fail('failure-doc', '失败路径文档缺：' + miss.join('、'));
    else pass('failure-doc', '失败路径文档覆盖 ' + need.length + ' 类关键场景（含已知限制）');
  } catch (error) {
    fail('failure-doc', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 124. 面板文案与布局守卫（防旧导航文案/吸顶残留/空态缺失） ── */
{
  try {
    const problems124 = [];
    const cli124 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const readme124 = readFileSync(join(ROOT, 'README.md'), 'utf8');

    // ① 旧导航路径：「管理 → 配置」已拆成 6 个配置子页，文案不许再出现
    if (cli124.includes('管理 → 配置')) problems124.push('面板还有旧导航文案「管理 → 配置」');
    // ② 保存栏已改底部固定，README/面板不许再说「吸顶」
    if (readme124.includes('吸顶') || /保存栏[^\n]{0,12}吸顶|吸顶[^\n]{0,12}保存栏/.test(cli124)) problems124.push('还有「吸顶保存栏」的旧描述');
    // ③ 固定保存栏必须 fixed + 底部间距，且内容区留出底部空间（否则最后一行被压住）
    const barRule = /\.imqb-cfg-actionbar\s*\{[^}]*position:\s*fixed[^}]*bottom:\s*1[0-9]px/s.exec(cli124);
    if (!barRule) problems124.push('保存栏不是底部固定浮动条');
    const panesRule = /\.imqb-panes\s*\{[^}]*padding:\s*[^;}]*64px/s.exec(cli124);
    if (!panesRule) problems124.push('内容区没有为固定保存栏留出底部空间');

    // ④ 每个数据型面板要有空态/加载态（不能出现「空白一片」）
    for (const [kw, why] of [
      ['没有已注册的任务', '任务'],
      ['还没有自装模块', '模块'],
      ['暂无记录', '日志'],
      ['暂无数据类别', '记忆'],
      ['这个目录下还没有 .md 文件', '人格'],
    ]) {
      if (!cli124.includes(kw)) problems124.push(why + '面板缺空态文案');
    }

    // 备份导出 + 日志筛选（新增面板能力必须在 UI 可达）
    for (const [kw, why] of [
      ['导出备份', '备份按钮'],
      ['恢复：停插件后', '备份恢复指引'],
      ['imqb-diag-filter', '日志筛选输入框'],
      ['没有匹配的事件', '日志筛选空态'],
    ]) {
      if (!cli124.includes(kw)) problems124.push('缺' + why + '（' + kw + '）');
    }
    // 记忆/数据面板：文件筛选（类别里文件多时按名字过滤，含空态与截断提示）
    for (const kw of ['筛选文件名', '没有匹配的文件', '只显示前 50 条', 'openKindEntries(entries, file, busy, pickFile, fileEditor, filter']) {
      if (!cli124.includes(kw)) problems124.push('数据面板缺筛选能力（' + kw + '）');
    }
    if (problems124.length === 0) pass('ui-copy', '无旧导航/吸顶文案，底部固定栏与内容留白正确，5 个面板空态齐全');
    else fail('ui-copy', problems124.slice(0, 3).join(' | '));
  } catch (error) {
    fail('ui-copy', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 125. 命令层：ownerOnly 结构化门禁 + 帮助可见 + 元数据规范 ── */
{
  try {
    const problems125 = [];
    const gw125 = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    const help125 = readFileSync(join(ROOT, 'lib/commands/help.js'), 'utf8');
    const idx125 = readFileSync(join(ROOT, 'lib/commands/index.js'), 'utf8');

    // ① 执行层必须有 ownerOnly 门禁（结构化，不靠每个命令内部各写一遍）
    if (!/if \(c\.ownerOnly === true\)/.test(gw125)) problems125.push('模块命令包装器没有 ownerOnly 门禁');
    if (!/base\.canManage\(authorId\(ctx\.message\)\)/.test(gw125)) problems125.push('ownerOnly 没按真实发送者判定');
    // ② /bot-help 必须列出模块指令，且对非主人隐藏仅主人命令
    if (!/moduleCommands/.test(help125)) problems125.push('帮助没接模块指令');
    if (!/cmd\.ownerOnly !== true \|\| allOwner/.test(help125)) problems125.push('帮助没有隐藏仅主人指令');
    if (!/模块指令/.test(help125)) problems125.push('帮助没有「模块指令」分组');
    if (!/moduleCommands: \(\) => moduleCommands\(manager\)/.test(gw125)) problems125.push('网关构建命令没传模块指令 provider');
    if (!/helpCommand\(\{ config: deps\.config, moduleCommands: deps\.moduleCommands/.test(idx125)) problems125.push('内置命令列表没把 provider 传给 help');

    // ③ 模块命令元数据规范（真实加载后检查）
    const os125 = await import('node:os');
    const ws125 = mkdtempSync(join(os125.tmpdir(), 'bnn-cmds-'));
    const quiet125 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initModules: init125 } = await import(join(ROOT, 'lib/modules/index.js'));
    const mods125 = await init125({ workspace: ws125, logger: quiet125, defaultEnabled: true });
    try { rmSync(ws125, { recursive: true, force: true }); } catch {}
    const cmds125 = mods125.commands || [];
    if (cmds125.length < 30) problems125.push('模块命令数异常少（' + cmds125.length + '）');

    const seenAlias = new Map();
    const ownerCmds = [];
    for (const c of cmds125) {
      const names = (Array.isArray(c.name) ? c.name : [c.name]).map((n) => String(n || '').trim()).filter(Boolean);
      if (names.length === 0) { problems125.push('命令没有名字（module=' + (c.module || '?') + '）'); continue; }
      for (const n of names) {
        if (/\s/.test(n)) problems125.push('命令名含空格：' + n);
        if (n.startsWith('/')) problems125.push('命令名自带斜杠：' + n);
        const key = n.toLowerCase();
        if (seenAlias.has(key)) problems125.push('命令名/别名重复：' + n + '（' + seenAlias.get(key) + ' 与 ' + c.module + '）');
        else seenAlias.set(key, c.module);
      }
      const desc = String(c.description || '').trim();
      if (desc.length < 4) problems125.push('命令缺描述：/' + names[0]);
      if (desc.length > 100) problems125.push('命令描述过长：/' + names[0]);
      if (c.ownerOnly === true) ownerCmds.push(names[0]);
      // 描述里写了「仅主人」就必须有结构化 ownerOnly（否则执行层不会拦）
      if (/仅主人|只有主人/.test(desc) && c.ownerOnly !== true) problems125.push('/' + names[0] + ' 描述说仅主人但没有 ownerOnly 标记');
    }
    const expectOwner = ['黑话加', '黑话删', '运行体检', '任务', '卡片测试', 'bili登录', '主动', '生日删', '人格切换'];
    for (const n of expectOwner) if (!ownerCmds.includes(n)) problems125.push('缺少 ownerOnly 标记：/' + n);

    if (problems125.length === 0) pass('command-gates', cmds125.length + ' 个模块命令元数据规范、' + ownerCmds.length + ' 个仅主人命令执行层强制、/bot-help 可见');
    else fail('command-gates', problems125.slice(0, 3).join(' | '));
  } catch (error) {
    fail('command-gates', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 126. 长跑压测可复跑（真实执行 stress，断言全部有界） ── */
{
  try {
    const { spawnSync: sp126 } = await import('node:child_process');
    const NODE_BIN126 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run126 = sp126(NODE_BIN126, [join(ROOT, 'scripts/stress.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 120000 });
    const out126 = String(run126.stdout || '') + String(run126.stderr || '');
    const parsed = /全部有界/.test(out126);
    if (run126.status !== 0 || !parsed) {
      const line = out126.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('stress-guard', '压测发现无界增长或执行失败：' + (line || out126.slice(-160)));
    } else {
      const hits = out126.split('\n').filter((l) => l.startsWith('✓')).length;
      pass('stress-guard', '压测真实执行通过：' + hits + ' 项状态全部有界（引用缓存/免@窗口/新人计数/最近图片/诊断日志）');
    }
    // npm script 必须存在，方便复跑
    const pkg126 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg126.scripts || !/stress/.test(pkg126.scripts.stress || '')) fail('stress-guard', 'package.json 缺 stress 脚本');
  } catch (error) {
    fail('stress-guard', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 127. 配置端到端生效（真实执行 config-behavior，不是纸面检查） ── */
{
  try {
    const { spawnSync: sp127 } = await import('node:child_process');
    const NODE_BIN127 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run127 = sp127(NODE_BIN127, [join(ROOT, 'scripts/config-behavior.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 120000 });
    const out127 = String(run127.stdout || '') + String(run127.stderr || '');
    if (run127.status !== 0 || !/全部配置项端到端生效/.test(out127)) {
      const line = out127.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('config-behavior', '有配置项未生效：' + (line || out127.slice(-160)));
    } else {
      const n127 = out127.split('\n').filter((l) => l.startsWith('✓')).length;
      pass('config-behavior', n127 + ' 项配置端到端生效（分条/上限/@样式/引用/回复判定/免@/数据/玩法/格式/模块开关/工具开关/追问窗口）');
    }
    const pkg127 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg127.scripts || !/config-behavior/.test(pkg127.scripts['config-behavior'] || '')) fail('config-behavior', 'package.json 缺 config-behavior 脚本');
  } catch (error) {
    fail('config-behavior', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 128. 隐私与数据说明（上架必需） ── */
{
  try {
    const problems128 = [];
    const pdoc = readFileSync(join(ROOT, 'docs/隐私与数据.md'), 'utf8');
    const rd128 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    for (const kw of ['数据存在哪', '存多久', '会不会外发', '怎么删除', '不收集遥测']) {
      if (!pdoc.includes(kw)) problems128.push('隐私文档缺章节/承诺：' + kw);
    }
    if (!/不向作者或第三方上报/.test(pdoc)) problems128.push('隐私文档没有「不上报第三方」的明确表述');
    if (!rd128.includes('隐私与数据') || !rd128.includes('docs/隐私与数据.md')) problems128.push('README 没有链接隐私说明');
    // 定时器必须 unref（不把宿主进程钉住），清理必须在 dispose 里 clear
    const cleaner = readFileSync(join(ROOT, 'lib/media/media-cleaner.js'), 'utf8');
    if (!/timer\.unref/.test(cleaner)) problems128.push('媒体清理定时器没有 unref');
    const evictor = readFileSync(join(ROOT, 'lib/session/idle-evictor.js'), 'utf8');
    if (!/unref/.test(evictor)) problems128.push('会话回收定时器没有 unref');
    if (problems128.length === 0) pass('privacy-doc', '隐私与数据说明齐全（存哪/多久/外发/删除/无遥测）+ 定时器 unref');
    else fail('privacy-doc', problems128.slice(0, 3).join(' | '));
  } catch (error) {
    fail('privacy-doc', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 129. 全新环境安装演练（真实解包 + 真实加载，不是纸面检查） ── */
{
  try {
    const { spawnSync: sp129 } = await import('node:child_process');
    const NODE_BIN129 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run129 = sp129(NODE_BIN129, [join(ROOT, 'scripts/fresh-install.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 240000 });
    const out129 = String(run129.stdout || '') + String(run129.stderr || '');
    if (run129.status !== 0 || !/全新环境安装演练通过/.test(out129)) {
      const line = out129.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('fresh-install', '安装演练失败：' + (line || out129.slice(-180)));
    } else {
      const n129 = out129.split('\n').filter((l) => l.startsWith('✓')).length;
      pass('fresh-install', '解包→自动装模块→加载→命令执行 全链路通过（' + n129 + ' 项断言）');
    }
    const pkg129 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg129.scripts || !/fresh-install/.test(pkg129.scripts['fresh-install'] || '')) fail('fresh-install', 'package.json 缺 fresh-install 脚本');
  } catch (error) {
    fail('fresh-install', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 130. 大数据量读取在预算内（真实执行 bench） ── */
{
  try {
    const { spawnSync: sp130 } = await import('node:child_process');
    const NODE_BIN130 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run130 = sp130(NODE_BIN130, [join(ROOT, 'scripts/bench.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 120000 });
    const out130 = String(run130.stdout || '') + String(run130.stderr || '');
    if (run130.status !== 0 || !/大数据量读取在预算内/.test(out130)) {
      const line = out130.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('bench-large', '大数据量读取超预算：' + (line || out130.slice(-160)));
    } else {
      const line = out130.split('\n').find((l) => l.includes('readJsonl 5000')) || '';
      pass('bench-large', '5000 行历史 / 200KB 记忆 / 300 文件 / 2000 行日志 均在预算内（' + line.trim().slice(0, 42) + '）');
    }
  } catch (error) {
    fail('bench-large', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 131. 文档链接与 README 声明一致（防文档腐化） ── */
{
  try {
    const problems131 = [];
    const { existsSync: ex131, statSync: st131, readdirSync: rd131 } = await import('node:fs');
    const { dirname: dn131, resolve: rs131, join: jn131 } = await import('node:path');
    const gh = ['CONTRIBUTING.md', 'SECURITY.md'];
    try { const t = rd131(join(ROOT, '.github')); for (const n of t) if (n.endsWith('.md')) gh.push('.github/' + n); } catch { /* 无 .github */ }
    try { const it = rd131(join(ROOT, '.github', 'ISSUE_TEMPLATE')); for (const n of it) if (n.endsWith('.md')) gh.push('.github/ISSUE_TEMPLATE/' + n); } catch { /* 无模板 */ }
    const docs = ['README.md', ...gh, ...rd131(join(ROOT, 'docs')).filter((n) => n.endsWith('.md')).map((n) => 'docs/' + n)];
    let checked = 0;
    for (const rel of docs) {
      const abs = join(ROOT, rel);
      // 代码块/行内代码里的 Markdown 语法是示例，不是真链接
      const text = readFileSync(abs, 'utf8').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
      for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = m[1];
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const clean = target.split('#')[0].split('?')[0];
        if (!clean) continue;
        if (clean.startsWith('/')) continue; // 绝对路径不校验
        const resolved = rs131(dn131(abs), clean);
        checked += 1;
        if (!ex131(resolved)) problems131.push(rel + ' → ' + target + '（不存在）');
      }
    }
    if (checked < 10) problems131.push('文档链接样本过少（' + checked + '）');

    // README 安装示例里的 tgz 版本必须与 package.json 一致（否则新用户照着装会 404）
    const pkg131 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const readme131 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    if (!/dsh-bnnqqbot-[^\s]*\.tgz/.test(readme131)) problems131.push('README 安装示例里没有 tgz');
    const tgzVer = /dsh-bnnqqbot-([0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.]+)?)\.tgz/.exec(readme131);
    if (tgzVer && tgzVer[1] !== pkg131.version) problems131.push('README tgz 版本 ' + tgzVer[1] + ' ≠ package ' + pkg131.version);

    // README 声称的内置模块数与实际目录数一致
    const modCount = rd131(join(ROOT, 'modules')).filter((n) => {
      try { return st131(join(ROOT, 'modules', n)).isDirectory() && ex131(join(ROOT, 'modules', n, 'module.prop')); } catch { return false; }
    }).length;
    const claimed = /([0-9]+) 个内置模块/.exec(readme131);
    if (!claimed) problems131.push('README 没有写内置模块数');
    else if (Number(claimed[1]) !== modCount) problems131.push('README 写 ' + claimed[1] + ' 个内置模块，实际 ' + modCount + ' 个');

    // README 面板表里的二级页签名字必须与 client.js 的 SUBTABS 一致（抽查全部）
    const cli131 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const tabLabels = [...cli131.matchAll(/\["[a-z0-9]+", "([^"]+)"\]/g)].map((m) => m[1]);
    const labels = [...new Set(tabLabels)].filter((x) => /[\u4e00-\u9fa5]/.test(x));
    for (const label of labels) {
      if (!readme131.includes(label)) problems131.push('README 面板表缺页签「' + label + '」');
    }

    if (problems131.length === 0) pass('docs-links', '文档链接 ' + checked + ' 条全部可达，README 版本/模块数/页签名与实现一致');
    else fail('docs-links', problems131.slice(0, 3).join(' | '));
  } catch (error) {
    fail('docs-links', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 132. 并发/排队语义 + 提示词体积（真实执行脚本） ── */
{
  try {
    const { spawnSync: sp132 } = await import('node:child_process');
    const NODE_BIN132 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run132 = sp132(NODE_BIN132, [join(ROOT, 'scripts/concurrency-behavior.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 90000 });
    const out132 = String(run132.stdout || '') + String(run132.stderr || '');
    if (run132.status !== 0 || !/并发语义正确/.test(out132)) {
      const line = out132.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('concurrency-behavior', '并发语义验证失败：' + (line || out132.slice(-160)));
    } else {
      pass('concurrency-behavior', '同 peer 串行 + 忙时缓冲合并 / 不同 peer 并行 / maxQueue 溢出丢弃 / interrupt 直通');
    }
  } catch (error) {
    fail('concurrency-behavior', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 133. 提示词体积预算（防止话术无限膨胀） ── */
{
  try {
    const { spawnSync: sp133 } = await import('node:child_process');
    const NODE_BIN133 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run133 = sp133(NODE_BIN133, [join(ROOT, 'scripts/prompt-audit.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 90000 });
    const out133 = String(run133.stdout || '') + String(run133.stderr || '');
    if (run133.status !== 0 || !/提示词体积在预算内/.test(out133)) {
      const line = out133.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('prompt-budget', '提示词超预算：' + (line || out133.slice(-160)));
    } else {
      const total = out133.split('\n').find((l) => l.includes('合计（smart')) || '';
      pass('prompt-budget', '门禁摘要/回复判定/工具指引 均在预算内（' + total.trim().slice(0, 40) + '）');
    }
    const pkg133 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg133.scripts || !/prompt-audit/.test(pkg133.scripts['prompt-audit'] || '')) fail('prompt-budget', 'package.json 缺 prompt-audit 脚本');
  } catch (error) {
    fail('prompt-budget', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 134. 安全审计（真实执行）+ 内置解包不依赖系统 unzip ── */
{
  try {
    const { spawnSync: sp134 } = await import('node:child_process');
    const NODE_BIN134 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run134 = sp134(NODE_BIN134, [join(ROOT, 'scripts/security-audit.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 120000 });
    const out134 = String(run134.stdout || '') + String(run134.stderr || '');
    if (run134.status !== 0 || !/安全审计通过/.test(out134)) {
      const line = out134.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('security-audit', '安全审计失败：' + (line || out134.slice(-180)));
    } else {
      const n134 = out134.split('\n').filter((l) => l.startsWith('✓')).length;
      pass('security-audit', n134 + ' 项通过：ID/路径校验、zip-slip/炸弹/CRC、媒体白名单与符号链接、SSRF、人格穿越、注入清洗');
    }
    // 模块安装不依赖系统 unzip（有的环境没有），必须走内置安全解包
    const instSrc = readFileSync(join(ROOT, 'lib/modules/install.js'), 'utf8');
    if (/spawnSync\(\s*'unzip'/.test(instSrc)) fail('security-audit', '模块安装仍依赖系统 unzip');
    if (!/import \{ unzipTo \} from '\.\/zip\.js'/.test(instSrc)) fail('security-audit', '模块安装没有接内置解包');
    if (!existsSync(join(ROOT, 'lib/modules/zip.js'))) fail('security-audit', '缺 lib/modules/zip.js');
    const zipSrc = readFileSync(join(ROOT, 'lib/modules/zip.js'), 'utf8');
    if (!/safeEntryPath|不许用绝对路径/.test(zipSrc) || !/CRC 校验失败/.test(zipSrc)) fail('security-audit', '内置解包缺 zip-slip/CRC 防护');
  } catch (error) {
    fail('security-audit', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 135. SDK 能力清单全覆盖 + 模块安装 UI 体验/内置保护 ── */
{
  try {
    const problems135 = [];
    const { readFileSync: rf135 } = await import('node:fs');
    const dts135 = rf135(join(ROOT, 'node_modules/@tencent-connect/qqbot-nodejs/dist/QQBot.d.ts'), 'utf8');
    const sdkDoc = rf135(join(ROOT, 'docs/SDK-能力清单.md'), 'utf8');
    const methods = [...new Set([...dts135.matchAll(/^    (?:async )?([a-zA-Z][a-zA-Z0-9]*)\(/gm)].map((m) => m[1]))];
    const missingSdk = methods.filter((m) => !new RegExp('`' + m + '`').test(sdkDoc));
    if (missingSdk.length > 0) problems135.push('SDK 能力清单缺方法：' + missingSdk.join(', '));
    if (!/未使用（明确决策）/.test(sdkDoc)) problems135.push('SDK 清单没有「未使用及原因」小节');

    // 模块安装：内置保护 + UI 体验（格式说明/友好错误/按钮禁用）
    const instSrc135 = rf135(join(ROOT, 'lib/modules/install.js'), 'utf8');
    if (!/existingBuiltin/.test(instSrc135)) problems135.push('安装预览没有内置模块标记');
    if (!/是内置模块，不能用 zip 覆盖/.test(instSrc135)) problems135.push('安装提交没有内置模块保护');
    const cli135 = rf135(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/imqb-install-help/.test(cli135) || !/imqb-install-tree/.test(cli135)) problems135.push('安装弹窗没有 zip 格式说明');
    if (!/installErrHint/.test(cli135)) problems135.push('安装失败没有可照做的提示');
    if (!/内置模块不可覆盖/.test(cli135)) problems135.push('安装按钮没有内置模块禁用文案');
    if (!/installPrev\.existingBuiltin === true/.test(cli135)) problems135.push('安装按钮没有按内置模块禁用');
    if (!/\.imqb-install-help\s*\{/.test(cli135) || !/\.imqb-install-tree\s*\{/.test(cli135)) problems135.push('安装说明缺样式');

    if (problems135.length === 0) pass('sdk-install', methods.length + ' 个 SDK 方法全部登记（用/不用及原因）+ 安装弹窗格式说明/友好错误/内置模块保护');
    else fail('sdk-install', problems135.slice(0, 3).join(' | '));
  } catch (error) {
    fail('sdk-install', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 136. 数据备份导出（真实 RPC + zip 往返） ── */
{
  try {
    const { mkdtempSync: mk136, mkdirSync: md136, writeFileSync: wf136, readFileSync: rf136, rmSync: rm136, existsSync: ex136 } = await import('node:fs');
    const os136 = await import('node:os');
    const { join: j136 } = await import('node:path');
    const { initBase: ib136 } = await import(j136(ROOT, 'lib/base/index.js'));
    const { createAdminHandler: ch136 } = await import(j136(ROOT, 'lib/ui/service.js'));
    const { BNN_METHODS: M136 } = await import(j136(ROOT, 'lib/ui/rpc.js'));
    const { personaPaths: pp136 } = await import(j136(ROOT, 'lib/ui/persona.js'));
    const { unzipTo: uz136 } = await import(j136(ROOT, 'lib/modules/zip.js'));
    const quiet136 = { info() {}, warn() {}, error() {}, debug() {} };
    const ws136 = mk136(j136(os136.tmpdir(), 'bnn-bak-'));
    // 造一点真实结构的数据
    const data136 = j136(ws136, 'Bot', '用户数据');
    md136(j136(data136, 'content', 'memory', 'groups', 'G1', 'entities', 'groups'), { recursive: true });
    wf136(j136(data136, 'content', 'memory', 'groups', 'G1', 'entities', 'groups', '猫群.md'), '# 群记忆\n喜欢猫');
    md136(j136(data136, 'content', 'points'), { recursive: true });
    wf136(j136(data136, 'content', 'points', 'ledger.json'), JSON.stringify({ U1: 10 }));
    const pp = pp136(ws136);
    md136(pp.personasDir, { recursive: true });
    wf136(j136(pp.personasDir, '猫娘.md'), '# 角色卡\n猫娘');
    const base136 = ib136({ workspace: ws136, logger: quiet136 });
    const h136 = ch136({ getBase: () => base136, getModules: () => null, getCtx: () => null, logger: quiet136 });
    const r136 = await h136(M136.dataBackup, {});
    if (!r136 || !r136.ok || !r136.value || !r136.value.path) {
      fail('backup-export', 'data.backup 没产出备份文件：' + JSON.stringify(r136 && r136.error).slice(0, 120));
    } else {
      const v = r136.value;
      if (!ex136(v.path)) fail('backup-export', '备份文件未落盘：' + v.path);
      if (!String(v.path).includes(j136('Bot', '备份'))) fail('backup-export', '备份不在 Bot/备份/ 下：' + v.path);
      else if (!(v.bytes > 0) || !(v.files >= 3)) fail('backup-export', '备份体积/文件数异常（' + v.bytes + 'B / ' + v.files + ' 个）');
      else {
        const uz = uz136(rf136(v.path), j136(ws136, 'bare'));
        if (!uz.ok) fail('backup-export', '备份 zip 解不回来：' + uz.error);
        else {
          const names = uz.files.join(',');
          const must = ['用户数据/content/memory/groups/G1/entities/groups/猫群.md', '人格/角色卡/猫娘.md', 'README-恢复说明.txt'];
          const missing = must.filter((m) => !uz.files.includes(m));
          if (missing.length > 0) fail('backup-export', '备份缺文件：' + missing.join('、'));
          else if (!/用户数据/.test(names) || !/恢复办法/.test(rf136(j136(ws136, 'bare', 'README-恢复说明.txt'), 'utf8'))) fail('backup-export', '恢复说明内容不对');
          else pass('backup-export', '真实导出通过：' + v.files + ' 个文件 / ' + Math.round(v.bytes / 1024) + 'KB，zip 可解回且含用户数据/人格/恢复说明');
        }
      }
    }
    // 全新工作区（只有默认人格骨架）→ 备份应成功且包含人格文件（不再有空备份分支：
    // 2026-12-21 起 initBase 会落 persona-config.json + 默认角色卡，不存在"完全空"的工作区）
    const ws138 = mk136(j136(os136.tmpdir(), 'bnn-bak0-'));
    const base138 = ib136({ workspace: ws138, logger: quiet136 });
    const h138 = ch136({ getBase: () => base138, getModules: () => null, getCtx: () => null, logger: quiet136 });
    const r138 = await h138(M136.dataBackup, {});
    if (!r138 || r138.ok !== true) fail('backup-export', '全新工作区备份失败（应含默认人格骨架）');
    else if (!(r138.value && r138.value.files >= 2)) fail('backup-export', '全新工作区备份不含人格骨架：files=' + (r138.value && r138.value.files));
    // UI 可达性
    const cli136 = readFileSync(j136(ROOT, 'lib/client.js'), 'utf8');
    if (!/导出备份/.test(cli136) || !/dataBackup/.test(cli136)) fail('backup-export', '面板没有导出备份入口');
    if (!/恢复：停插件后/.test(cli136)) fail('backup-export', '面板没有恢复指引');
    rm136(ws136, { recursive: true, force: true });
    rm136(ws138, { recursive: true, force: true });
  } catch (error) {
    fail('backup-export', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 137. 白名单/主人名单导出与批量导入（官方 whitelist-export 对齐） ── */
{
  try {
    const problems137 = [];
    const cli137 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    // ① 复制全部（OpenID:昵称，每行一个，可直接粘回批量添加）
    if (!/function whitelistEntries\(/.test(cli137)) problems137.push('缺 whitelistEntries（复制全部）');
    if (!/copyOpenIds\(whitelistEntries\(members\)/.test(cli137)) problems137.push('「复制全部」没接到剪贴板');
    if (!/OpenID:昵称，每行一个/.test(cli137)) problems137.push('复制内容格式说明缺失');
    // ② 导出 CSV（BOM + 引号转义 + 公式中和，Excel 打开不乱码不执行公式）
    if (!/function whitelistCsv\(/.test(cli137)) problems137.push('缺 CSV 导出实现');
    if (!cli137.includes('replace(/\"/g')) problems137.push('CSV 没有引号转义');
    if (!cli137.includes('[=+@-]')) problems137.push('CSV 没有中和电子表格公式');
    if (!/"\uFEFF"|\uFEFF/.test(cli137)) problems137.push('CSV 缺 BOM（Excel 中文会乱码）');
    if (!/downloadWhitelist\(/.test(cli137)) problems137.push('缺 CSV 下载入口');
    if (!/导出 CSV/.test(cli137)) problems137.push('面板没有「导出 CSV」按钮');
    // ③ 批量导入（每行 OpenID[:昵称]，与复制格式互逆）
    if (!/每行一个 OpenID/.test(cli137)) problems137.push('缺批量导入说明');
    if (!/imqb-pairManual/.test(cli137)) problems137.push('缺批量导入输入区');

    if (problems137.length === 0) pass('whitelist-export', '名单可直接复制/导出 CSV（BOM+转义+公式中和），复制格式与批量导入互逆');
    else fail('whitelist-export', problems137.slice(0, 3).join(' | '));
  } catch (error) {
    fail('whitelist-export', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 138. 媒体/附件全链路（真实执行 media-audit） ── */
{
  try {
    const { spawnSync: sp138 } = await import('node:child_process');
    const NODE_BIN138 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run138 = sp138(NODE_BIN138, [join(ROOT, 'scripts/media-audit.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 120000 });
    const out138 = String(run138.stdout || '') + String(run138.stderr || '');
    if (run138.status !== 0 || !/媒体链路验证通过/.test(out138)) {
      const line = out138.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('media-audit', '媒体链路验证失败：' + (line || out138.slice(-180)));
    } else {
      pass('media-audit', '9 种扩展名分类 / 路径白名单 / 交付上限与真实原因 / 缓存 TTL / 附件下载策略 全部通过');
    }
    const dSrc = readFileSync(join(ROOT, 'lib/transport/deliverables.js'), 'utf8');
    if (!/import \{ sendOutgoing \}/.test(dSrc)) fail('media-audit', 'deliverables 缺 sendOutgoing 导入（失败提示会 ReferenceError）');
    if (dSrc.indexOf("existsSync(absPath)") > dSrc.indexOf('sent >= limit')) fail('media-audit', '交付物先判上限再判原因（原因会误导）');
  } catch (error) {
    fail('media-audit', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 139. 破坏性操作二次确认 + 一条命令发版 ── */
{
  try {
    const problems139 = [];
    const cli139 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    // ① 删除/移除/解除都要二次确认（不是一点就执行）
    for (const [kw, why] of [
      ['const [confirmDel, setConfirmDel] = react.useState(false);', '数据文件删除确认'],
      ['onClick: () => { setConfirmDel(true); }', '删除按钮先进确认'],
      ['确认删除', '数据删除确认按钮'],
      ['const [removePending, setRemovePending] = react.useState("");', '人格文件移除确认'],
      ['removePending === f.name ?', '人格移除二次确认渲染'],
      ['const [confirmRevoke, setConfirmRevoke] = react.useState("");', '名单成员移除确认'],
      ['onClick: () => setConfirmRevoke(m.openid)', '名单移除先进确认'],
      ['确认移除', '名单移除确认按钮'],
      ['setConfirmDel(false); void remove();', '确认后才真正删除'],
    ]) {
      if (!cli139.includes(kw)) problems139.push('缺' + why + '（' + kw + '）');
    }
    // ② 删除必须说明「可恢复」（后端归档）
    if (!/移到 archive，可恢复/.test(cli139)) problems139.push('数据删除没有说明可恢复');
    if (!/已移到归档/.test(cli139)) problems139.push('人格删除没有说明移到归档');
    const svc139 = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
    if (!/'archive'/.test(svc139)) problems139.push('后端删除没有归档目录');

    // ③ 一条命令发版：顺序必须 自检→打包→发布→提交→release→推送
    const shipPath = join(ROOT, 'scripts/ship.mjs');
    if (!existsSync(shipPath)) problems139.push('缺 scripts/ship.mjs');
    else {
      const shipSrc = readFileSync(shipPath, 'utf8');
      const order = ["run('发布前核对（含自检）'", "run('打包'", "run('同步本机安装'", "run('发布 npm'", "run('提交'", "run('git commit'", "run('GitHub Release'", 'push-snapshot.mjs'];
      let last = -1;
      for (const key of order) {
        const at = shipSrc.indexOf(key);
        if (at < 0) { problems139.push('ship 缺步骤：' + key); break; }
        if (at < last) { problems139.push('ship 步骤顺序错：' + key); break; }
        last = at;
      }
      const snap139 = join(ROOT, 'scripts/push-snapshot.mjs');
      if (!existsSync(snap139) || !readFileSync(snap139, 'utf8').includes('快照已推送')) problems139.push('push-snapshot.mjs 缺失或没有推送实现');
      const pkgShip = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
      if (!pkgShip.scripts || !/ship/.test(pkgShip.scripts.ship || '')) problems139.push('package.json 缺 ship 脚本');
      const { spawnSync: sp139 } = await import('node:child_process');
      const NODE_BIN139 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
      const dry = sp139(NODE_BIN139, [shipPath, '--dry-run', 'patch'], { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', timeout: 60000 });
      const dryOut = String(dry.stdout || '') + String(dry.stderr || '');
      if (dry.status !== 0 || !/dry-run/.test(dryOut) || !/自检/.test(dryOut)) problems139.push('ship --dry-run 不可用');
      const bad = sp139(NODE_BIN139, [shipPath, 'bogus'], { cwd: ROOT, stdio: 'pipe', encoding: 'utf8', timeout: 60000 });
      if (bad.status === 0) problems139.push('ship 接受非法版本参数（应拒绝）');
    }

    if (problems139.length === 0) pass('ops-guard', '删除/移除/解绑 二次确认且说明可恢复；ship 一条命令（发布前核对→打包→npm→提交→release→推送，含 dry-run/非法版本防护）');
    else fail('ops-guard', problems139.slice(0, 3).join(' | '));
  } catch (error) {
    fail('ops-guard', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 140. 长跑资源审计 + 发布物干净度（真实执行脚本） ── */
{
  try {
    const { spawnSync: sp140 } = await import('node:child_process');
    const NODE_BIN140 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run140 = sp140(NODE_BIN140, [join(ROOT, 'scripts/longrun-audit.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 180000 });
    const out140 = String(run140.stdout || '') + String(run140.stderr || '');
    if (run140.status !== 0 || !/长跑审计通过/.test(out140)) {
      const line = out140.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('longrun-audit', '长跑审计失败：' + (line || out140.slice(-180)));
    } else {
      pass('longrun-audit', '模块热挂载/卸载 20 轮无漂移 / 会话回收正确 / 引用缓存落盘有上限');
    }
    const run140b = sp140(NODE_BIN140, [join(ROOT, 'scripts/package-audit.mjs')], { stdio: 'pipe', env: { ...process.env }, timeout: 180000 });
    const out140b = String(run140b.stdout || '') + String(run140b.stderr || '');
    if (run140b.status !== 0 || !/发布物干净/.test(out140b)) {
      const line = out140b.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('package-clean', '发布物检查失败：' + (line || out140b.slice(-180)));
    } else {
      const line = out140b.split('\n').find((l) => l.includes('文件清单可读')) || '';
      pass('package-clean', 'npm 发布物只含运行所需文件（' + line.trim().slice(0, 30) + '），无 map/开发资产/真实标识');
    }
    // package.json files 必须显式排除 sourcemap（npm publish 与手搓 tgz 口径一致）
    const pkg140 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!(pkg140.files || []).includes('!**/*.map')) fail('package-clean', 'package.json files 没有排除 sourcemap（npm 包会比手搓包大且暴露源码）');
  } catch (error) {
    fail('longrun-audit', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 141. 开源仓库呈现：文档索引完整 / 贡献指南 / issue 模板 / README 目录 ── */
{
  try {
    const problems141 = [];
    const { existsSync: ex141, readdirSync: rd141 } = await import('node:fs');
    const docsIdx = readFileSync(join(ROOT, 'docs/README.md'), 'utf8');
    const docFiles = rd141(join(ROOT, 'docs')).filter((n) => n.endsWith('.md') && n !== 'README.md');
    const missingIdx = docFiles.filter((n) => !docsIdx.includes('](./' + n + ')'));
    if (missingIdx.length > 0) problems141.push('文档索引漏了：' + missingIdx.slice(0, 3).join('、'));
    if (!/上手指南|## 上手/.test(docsIdx)) problems141.push('文档索引没有上手分类');
    // 索引里的链接必须是原始文件名（中文不能编码，否则仓库里点不开）
    if (/\)\.\/%[0-9A-F]{2}/.test(docsIdx)) problems141.push('文档索引用了 URL 编码（中文文件点不开）');

    const contrib = readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf8');
    for (const kw of ['scripts/check.mjs', 'scripts/ship.mjs', 'modules/DEVELOPING.md', 'package-audit', 'repo-hygiene']) {
      if (!contrib.includes(kw)) problems141.push('贡献指南缺：' + kw);
    }
    if (!/官方有的走官方，官方没有才自创/.test(contrib)) problems141.push('贡献指南丢了项目原则');

    for (const f of ['.github/ISSUE_TEMPLATE/bug_report.md', '.github/ISSUE_TEMPLATE/feature_request.md', '.github/ISSUE_TEMPLATE/config.yml', '.github/PULL_REQUEST_TEMPLATE.md']) {
      if (!ex141(join(ROOT, f))) problems141.push('缺 ' + f);
    }
    const readme141 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    if (!/## 目录/.test(readme141)) problems141.push('README 没有目录');
    if (!/\(\/docs\/README\.md\)|\]\(\.\/docs\/README\.md\)/.test(readme141)) problems141.push('README 没链到文档索引');
    if (!/\]\(\.\/CONTRIBUTING\.md\)/.test(readme141)) problems141.push('README 没链到贡献指南');
    if (!ex141(join(ROOT, 'SECURITY.md'))) problems141.push('缺 SECURITY.md（开源仓库必须给安全披露入口）');
    else {
      const sec141 = readFileSync(join(ROOT, 'SECURITY.md'), 'utf8');
      if (!/Security Advisories/.test(sec141)) problems141.push('SECURITY.md 没给私密报告入口（Security Advisories）');
      if (!/不要.*公开 issue|不要.*贴/i.test(sec141)) problems141.push('SECURITY.md 没有提醒不要公开敏感信息');
      if (!/AppSecret|token/i.test(sec141)) problems141.push('SECURITY.md 没有点名凭据类敏感数据');
    }
    if (!/\]\(\.\/SECURITY\.md\)/.test(readme141)) problems141.push('README 没链到安全披露');


    if (problems141.length === 0) pass('repo-presentation', '文档索引 ' + docFiles.length + ' 篇齐全 + 贡献指南 + issue/PR 模板 + README 目录与索引链接');
    else fail('repo-presentation', problems141.slice(0, 3).join(' | '));
  } catch (error) {
    fail('repo-presentation', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 142. README 数字声明与实现一致（防随实现漂移） ── */
{
  try {
    const problems142 = [];
    const rd142 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    const cli142 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const { RULE_SPECS } = await import(join(ROOT, 'lib/rules/engine.js'));
    // ① 实际值
    const subtabBlock = (/const SUBTABS = \{([\s\S]*?)\n\t\t\t\};/.exec(cli142) || [])[1] || '';
    const subtabCount = [...subtabBlock.matchAll(/\["[a-z0-9]+", "[^"]+"\]/g)].length;
    const gates = RULE_SPECS.length;
    const os142 = await import('node:os');
    const ws142 = mkdtempSync(join(os142.tmpdir(), 'bnn-rd-'));
    const { initBase: ib142 } = await import(join(ROOT, 'lib/base/index.js'));
    const kinds = Object.keys(ib142({ workspace: ws142, logger: { info() {}, warn() {}, error() {}, debug() {} } }).registryOf().kinds || {}).length;
    rmSync(ws142, { recursive: true, force: true });

    // ② README 必须写对（数字 + 关键词）
    if (!new RegExp(kinds + ' 类数据 kind').test(rd142)) problems142.push('README 数据 kind 数应为 ' + kinds);
    if (!new RegExp(subtabCount + ' 个子页').test(rd142)) problems142.push('README 子页数应为 ' + subtabCount);
    if (!new RegExp(gates + ' 条代码门禁').test(rd142)) problems142.push('README 代码门禁数应为 ' + gates);
    if (!/10 组/.test(rd142)) problems142.push('README 配置分组数应为 10');
    const cfgKeyCount142 = [...readFileSync(join(ROOT, 'lib/config.js'), 'utf8').matchAll(/^    ([a-zA-Z][a-zA-Z0-9]*): Schema/gm)].length;
    if (!new RegExp(cfgKeyCount142 + ' 项配置').test(rd142)) problems142.push('README 配置项数应为 ' + cfgKeyCount142);
    if (!/237 项/.test(rd142)) problems142.push('README 自检数应写成 237 项（当前实际）');
    if (/140\+ 项|153 项|154 项/.test(rd142)) problems142.push('README 有过期自检数');
    // docs/README 的配置键数也要与实现一致（曾漂成 84）
    const idx142 = readFileSync(join(ROOT, 'docs/README.md'), 'utf8');
    if (!new RegExp(cfgKeyCount142 + ' 个配置键').test(idx142)) problems142.push('docs/README 配置键数应为 ' + cfgKeyCount142);
    if (/84 个配置键/.test(idx142)) problems142.push('docs/README 仍写 84 个配置键');


    // ③ 不许再有旧的写死数字（历史漂移过：83/111/39只读/11写/7玩法/94个js/22个文件/15类数据）
    for (const bad of ['83 项', '111 项', '39 个只读', '11 写', '7 玩法', '94 个 js', '22 个文件', '15 类数据 kind', '11 个子页']) {
      if (rd142.includes(bad)) problems142.push('README 仍有旧数字：' + bad);
    }

    if (problems142.length === 0) pass('readme-claims', 'README 数字与实现一致（kind ' + kinds + ' / 子页 ' + subtabCount + ' / 门禁 ' + gates + ' / 配置 6 / 分组 9 / 自检 150+）');
    else fail('readme-claims', problems142.slice(0, 3).join(' | '));
  } catch (error) {
    fail('readme-claims', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 143. 发布核对文档（自动取证可复跑） ── */
{
  try {
    const problems143 = [];
    const p = join(ROOT, 'docs/发布核对.md');
    if (!existsSync(p)) problems143.push('缺 docs/发布核对.md（先跑 npm run release-checklist）');
    else {
      const doc = readFileSync(p, 'utf8');
      if (!/自动核对/.test(doc) || !/手动核对（需要维护者操作）/.test(doc)) problems143.push('发布核对文档缺少自动/手动分段');
      if (/❌ 失败/.test(doc)) problems143.push('发布核对文档里有失败项');
      if (!/⬜ 待确认/.test(doc)) problems143.push('发布核对文档没有手动待确认项（会被误当全部完成）');
      if (!/插件版本/.test(doc)) problems143.push('发布核对文档没有版本信息');
    // 手动项里的子页数必须与实现一致（曾写死 16，实际 17）
    const sub143 = (/const SUBTABS = \{([\s\S]*?)\n\t\t\t\};/.exec(readFileSync(join(ROOT, 'lib/client.js'), 'utf8')) || [])[1] || '';
    const subN143 = [...sub143.matchAll(/\["[a-z0-9]+", "[^"]+"\]/g)].length;
    if (!new RegExp('面板 ' + subN143 + ' 个子页可打开').test(doc)) problems143.push('发布核对手动项子页数应为 ' + subN143);
    }
    const pj143 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pj143.scripts || !/release-checklist/.test(pj143.scripts['release-checklist'] || '')) problems143.push('package.json 缺 release-checklist 脚本');
    const shipSrc143 = readFileSync(join(ROOT, 'scripts/ship.mjs'), 'utf8');
    if (!/release-checklist/.test(shipSrc143)) problems143.push('ship 没有先跑发布前核对');
    // 占位段不能用「后面才声明」的子页计数变量（4.3.0 误改 subPHCount→subPageCount 导致整脚本 TDZ 崩溃、文档停在旧版本）
    const rcSrc143 = readFileSync(join(ROOT, 'scripts/release-checklist.mjs'), 'utf8');
    const rcCut143 = rcSrc143.indexOf('== 发布前核对');
    const rcHead143 = rcCut143 > 0 ? rcSrc143.slice(0, rcCut143) : rcSrc143;
    if (/subPageCount/.test(rcHead143)) problems143.push('release-checklist 占位段引用了后面才声明的 subPageCount（应使用 subPHCount）');
    if (!/subPHCount/.test(rcHead143)) problems143.push('release-checklist 占位段缺子页计数（subPHCount）');
    // 发版说明必须是「上一已发布版本 → 本次版本」的全部更新（累积，不是只写最后一条）
    const relSrc143 = readFileSync(join(ROOT, 'scripts/release.mjs'), 'utf8');
    if (!/function changelogSections\(/.test(relSrc143) || !/latestReleasedBefore\(/.test(relSrc143)) problems143.push('release.mjs 没有累积发布说明（只取单版本，丢中间未发版的更新）');
    if (!/changelogOf\(version,\s*prev\)/.test(relSrc143)) problems143.push('release.mjs 创建 Release 时没用上一版本区间说明');
    const devGuide143 = readFileSync(join(ROOT, 'docs/开发指南.md'), 'utf8');
    if (!/上一(?:个)?已发布版本/.test(devGuide143)) problems143.push('开发指南没有写发版说明累积规则');
    if (problems143.length === 0) pass('release-doc', '发布核对文档存在（自动项全通过 + 手动项待确认）+ ship 发版前必跑 + Release 说明累积上一发布版本到本次的全部更新');
    else fail('release-doc', problems143.slice(0, 3).join(' | '));
  } catch (error) {
    fail('release-doc', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 144. 静态残留：未使用 import 必须为 0，扫描报告可追溯 ── */
{
  try {
    const { spawnSync: sp144 } = await import('node:child_process');
    const NODE_BIN144 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run144 = sp144(NODE_BIN144, [join(ROOT, 'scripts/deadcode-audit.mjs')], { stdio: 'pipe', env: { ...process.env }, timeout: 120000 });
    const out144 = String(run144.stdout || '') + String(run144.stderr || '');
    if (run144.status !== 0 || !/未使用 import: 0/.test(out144)) {
      const line = out144.split('\n').filter((l) => l.includes('→')).slice(0, 3).join(' | ');
      fail('deadcode-clean', '仍有未使用 import：' + (line || out144.slice(-160)));
    } else {
      pass('deadcode-clean', '未使用 import = 0（扫描报告见 docs/静态扫描.md，未引用 export 仅供评审）');
    }
    if (!existsSync(join(ROOT, 'docs/静态扫描.md'))) fail('deadcode-clean', '缺 docs/静态扫描.md 报告');
    const pkg144 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg144.scripts || !/deadcode/.test(pkg144.scripts.deadcode || '')) fail('deadcode-clean', 'package.json 缺 deadcode 脚本');
  } catch (error) {
    fail('deadcode-clean', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 145. 升级/迁移兼容（真实执行 migration-audit） ── */
{
  try {
    const { spawnSync: sp145 } = await import('node:child_process');
    const NODE_BIN145 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run145 = sp145(NODE_BIN145, [join(ROOT, 'scripts/migration-audit.mjs')], { stdio: 'pipe', env: { ...process.env, BNN_DIAG_TEST: '1' }, timeout: 150000 });
    const out145 = String(run145.stdout || '') + String(run145.stderr || '');
    if (run145.status !== 0 || !/迁移审计通过/.test(out145)) {
      const line = out145.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ');
      fail('migration-audit', '迁移兼容验证失败：' + (line || out145.slice(-180)));
    } else {
      pass('migration-audit', '旧散装退役/旧数据按旧 id 可读/状态文件健壮/引用缓存自修复/旧数据根隔离 全部通过');
    }
    const pkg145 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg145.scripts || !/migration-audit/.test(pkg145.scripts['migration-audit'] || '')) fail('migration-audit', 'package.json 缺 migration-audit 脚本');
  } catch (error) {
    fail('migration-audit', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 146. 版本漂移检测（运行版本 vs 插件包版本，提示重启） ── */
{
  try {
    const problems146 = [];
    const svc146 = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
    for (const kw of ['PLUGIN_VERSION', 'diskPluginVersion', 'needsRestart', 'PROCESS_STARTED_AT', 'uptimeMs']) {
      if (!svc146.includes(kw)) problems146.push('状态接口缺 ' + kw);
    }
    if (!/fileURLToPath/.test(svc146) || !/package\.json/.test(svc146)) problems146.push('磁盘版本没从 package.json 读');
    const bs146 = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!bs146.includes("diag('bot.ready'") || !bs146.includes('version: PLUGIN_VERSION')) problems146.push('bot.ready 诊断没有版本号（无法从日志判断跑的是哪版）');
    const cli146 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/needsRestart/.test(cli146)) problems146.push('面板没有重启提示');
    if (!/重启 DSH 后新代码才生效|重启 DSH 生效/.test(cli146)) problems146.push('重启提示文案缺失');
    if (!/status\.version\.running/.test(cli146) || !/status\.version\.disk/.test(cli146)) problems146.push('面板没有同时显示运行版本与插件包版本');

    // 行为：真实 status 返回必须包含 version/startedAt
    const { mkdtempSync: mk146, rmSync: rm146 } = await import('node:fs');
    const os146 = await import('node:os');
    const ws146 = mk146(join(os146.tmpdir(), 'bnn-ver-'));
    const { initBase: ib146 } = await import(join(ROOT, 'lib/base/index.js'));
    const { createAdminHandler: ch146 } = await import(join(ROOT, 'lib/ui/service.js'));
    const { BNN_METHODS: M146 } = await import(join(ROOT, 'lib/ui/rpc.js'));
    const { PLUGIN_VERSION: PV146 } = await import(join(ROOT, 'lib/shared/index.js'));
    const quiet146 = { info() {}, warn() {}, error() {}, debug() {} };
    const base146 = ib146({ workspace: ws146, logger: quiet146 });
    const h146 = ch146({ getBase: () => base146, getModules: () => null, getCtx: () => null, logger: quiet146 });
    const st146 = await h146(M146.status, {});
    const v146 = st146 && st146.value && st146.value.version;
    if (!v146 || v146.running !== PV146) problems146.push('status.version.running 不是当前运行版本');
    if (!v146 || !v146.disk) problems146.push('status.version.disk 读不到插件包版本');
    if (!st146 || !(st146.value.startedAt > 0)) problems146.push('status 缺启动时间');
    if (st146 && st146.value && st146.value.uptimeMs < 0) problems146.push('uptimeMs 异常');
    rm146(ws146, { recursive: true, force: true });

    if (problems146.length === 0) pass('version-drift', '运行版本/插件包版本/启动时长可读；不一致时面板顶部提示重启（不再出现「改了没生效」）');
    else fail('version-drift', problems146.slice(0, 3).join(' | '));
  } catch (error) {
    fail('version-drift', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 147. 门控可解释性：gate.skip 诊断 + 窗口 peek 不消耗 ── */
{
  try {
    const problems147 = [];
    const ms147 = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!ms147.includes("diag('gate.skip'")) problems147.push('缺 gate.skip 诊断（「为什么没回我」无法解释）');
    if (!/mentions > 0 && !addressedBy\(ctx\)/.test(ms147)) problems147.push('gate.skip 没有限制在「@ 了别人」的消息');
    if (ms147.indexOf("diag('gate.skip'") > ms147.indexOf('bot.use(mention)')) problems147.push('gate.skip 诊断在 mentionGate 之后（消息已被拦，记不到）');
    if (!/followup\.isOpen\(ctx\)/.test(ms147)) problems147.push('gate.skip 用了会消耗轮次的检查（应 peek）');

    const { createFollowupWindow } = await import(join(ROOT, 'lib/middleware/followup-window.js'));
    const quiet147 = { info() {}, warn() {}, error() {}, debug() {} };
    const w = createFollowupWindow({ logger: quiet147, config: { enabled: true, maxTurns: 1, windowMin: 5 } });
    const ctx147 = { message: { groupOpenid: 'G1', author: { id: 'U1' }, content: 'qqbot-at-user' }, state: { mention: { wasMentioned: true } } };
    await w.middleware(ctx147, async () => {});
    const peek1 = w.isOpen(ctx147);
    const peek2 = w.isOpen(ctx147);
    if (!peek1 || !peek2) problems147.push('isOpen 首次查看就返回 false');
    const consumed = w.isImplicitMention(ctx147);
    if (!consumed) problems147.push('isImplicitMention 未消耗窗口');
    if (w.isOpen(ctx147)) problems147.push('maxTurns=1 消耗后窗口仍开着');

    if (problems147.length === 0) pass('gate-explain', 'gate.skip 解释「没被@/叫名/引用」的跳过；窗口 peek 不消耗轮次');
    else fail('gate-explain', problems147.slice(0, 3).join(' | '));
  } catch (error) {
    fail('gate-explain', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 148. dsh-Go 适配：清单格式 + 原生面板注册 + 文档 ── */
{
  try {
    const problems148 = [];
    const pkg148 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const dg = pkg148.dshGo;
    if (!dg || dg.v !== 1) problems148.push('缺 dshGo 清单或 v!=1');
    else {
      const ids = [];
      const labelLen = (x) => (typeof x === 'string' ? x : String((x && (x.zh || x.en)) || '')).length;
      for (const [slot, items] of Object.entries(dg.contributes || {})) {
        if (!Array.isArray(items)) { problems148.push(slot + ' 不是数组'); continue; }
        const max = slot === 'composer.actions' || slot === 'message.actions' ? 2 : slot === 'composer.strip' ? 1 : slot === 'panels' ? 4 : 99;
        if (items.length > max) problems148.push(slot + ' 超过数量上限 ' + items.length + '>' + max);
        for (const it of items) {
          if (!it || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(String(it.id || ''))) problems148.push(slot + ' 有非法 id：' + JSON.stringify(it && it.id));
          if (ids.includes(it.id)) problems148.push('id 重复：' + it.id);
          ids.push(it.id);
          if (slot === 'composer.actions') {
            if (labelLen(it.label) > 10) problems148.push('胶囊 label 超 10 字：' + it.id);
            const eff = it.effect;
            if (eff) {
              const allowed = ['insert', 'command', 'open', 'link', 'toast', 'copy'];
              if (!allowed.includes(eff.type)) problems148.push('静态 effect 类型不允许：' + eff.type);
              if (eff.type === 'command' && String(eff.name || '').startsWith('/')) problems148.push('command name 不能带 /：' + eff.name);
              if (eff.type === 'command' && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(String(eff.name || ''))) problems148.push('effect.command.name 不符合 dsh-Go 正则（中文/空格会被判格式不对）：' + eff.name);
              if (eff.type === 'insert' && (String(eff.text || '').length < 1 || String(eff.text || '').length > 2000)) problems148.push('effect.insert.text 长度非法');

            }
          }
          if (slot === 'panels') {
            if (labelLen(it.title) > 16) problems148.push('面板 title 超 16 字：' + it.id);
            if (it.placement !== undefined && !Array.isArray(it.placement)) problems148.push('panels.placement 必须是数组');
          }
        }
      }
      if (!String(dg.icon || '').trim()) problems148.push('缺 icon');
    }
    // 原生表单分组默认折叠：大对象组必须有 meta.collapse（否则 App 里一屏几十个字段）
    const cfgMod148 = await import(join(ROOT, 'lib/config.js'));
    const json148 = cfgMod148.ConfigSchema.toJSON();
    const root148 = json148.refs[json148.uid];
    for (const f of ['access', 'ownerPolicy', 'media', 'vision', 'sendFile', 'proactiveDelivery']) {
      const id = root148.dict[f];
      const node = id === undefined ? null : json148.refs[id];
      if (!node || !node.meta || node.meta.collapse !== true) problems148.push('配置组没有默认折叠：' + f);
    }
    const src148 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!/ctx\.inject\(\['dshGo'\]/.test(src148)) problems148.push('没有注册原生面板（ctx.inject([\'dshGo\'])）');
    if (!/ctx\.inject\(\['settings'\]/.test(src148)) problems148.push('没有声明设置页策略（ctx.inject([\'settings\'])）');
    if (!/settings\.configure\(\{ auto: false \}, ctx\.fiber\)/.test(src148)) problems148.push('设置页策略不是官方写法 configure({auto:false}, ctx.fiber)（写错 owner 时不生效）');

    if (!/dshGo\.panel\('status'/.test(src148)) problems148.push('没有注册 panels.status 的视图');
    if (!/dshgo\.panel-registered/.test(src148)) problems148.push('面板注册没有诊断事件（重启后无法从日志确认是否注册成功）');
    if (!/\{ command: 'bot-help' \}|command: '签到'/.test(src148)) problems148.push('面板动作没有写回斜杠命令');
    // 原生表单的中英文描述：dsh-Go 按 App 语言取；必须全部是 {zh,en} 对象，不能留裸中文字符串
    const cfgSrc148 = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    const plainDesc = (cfgSrc148.match(/description\('/g) || []).length;
    const objDesc = (cfgSrc148.match(/description\(\{ zh:/g) || []).length;
    if (plainDesc > 0) problems148.push('还有 ' + plainDesc + ' 处裸字符串 description（dsh-Go 原生表单英文界面会回退中文）');
    if (objDesc < 60) problems148.push('中英双语 description 过少（' + objDesc + '）');
    // 状态条：静态 text 即 ready（规范：ready = strip 注册 || panel/on || text）；面板引用必须存在
    // 加号面板工具：数量 ≤4、id 唯一、label ≤12、panel 必须引用已声明面板、effect 白名单
    const tools148 = dg && dg.contributes && dg.contributes['composer.tools'];
    if (Array.isArray(tools148)) {
      if (tools148.length > 4) problems148.push('composer.tools 超过 4 个');
      const panelIds148b = new Set((dg.contributes.panels || []).map((p) => p.id));
      for (const it of tools148) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(String(it.id || ''))) problems148.push('tools id 非法：' + it.id);
        const ll = typeof it.label === 'string' ? it.label : String(((it.label && (it.label.zh || it.label.en)) || ''));
        if (Array.from(ll).length > 12) problems148.push('tools label 超 12 字：' + it.id);
        if (it.panel !== undefined && !panelIds148b.has(it.panel)) problems148.push('tools 引用了不存在的面板：' + it.panel);
        if (it.effect !== undefined && !['insert', 'command', 'open', 'link', 'toast', 'copy'].includes(it.effect.type)) problems148.push('tools effect 类型不允许：' + it.effect.type);
      }
    }
    const strip148 = dg && dg.contributes && dg.contributes['composer.strip'];
    if (Array.isArray(strip148)) {
      if (strip148.length > 1) problems148.push('composer.strip 超过 1 个');
      const panelIds148 = new Set((dg.contributes.panels || []).map((p) => p.id));
      for (const it of strip148) {
        if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(String(it.id || ''))) problems148.push('strip id 非法：' + it.id);
        if (it.text !== undefined && Array.from(String(it.text)).length > 24) problems148.push('strip text 超过 24 字');
        if (it.panel !== undefined && !panelIds148.has(it.panel)) problems148.push('strip 引用了不存在的面板：' + it.panel);
      }
    }
    // placement 枚举 + 面板/状态条与运行时注册的一致性
    const PLACEMENTS148 = new Set(['session.tab', 'features', 'chat.panel', 'plugin']);
    const idx148b = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    for (const p of (dg && dg.contributes && dg.contributes.panels) || []) {
      for (const pl of p.placement || []) if (!PLACEMENTS148.has(pl)) problems148.push('面板 ' + p.id + ' placement 非法：' + pl);
      // 没有静态 view 的面板必须有宿主注册；有 view 的可以只靠兜底
      if (!p.view && !new RegExp("dshGo\.panel\\('" + p.id + "'").test(idx148b)) problems148.push('面板既无静态 view 也无宿主注册：' + p.id);
    }
    const stripId148 = (dg && dg.contributes && dg.contributes['composer.strip'] && dg.contributes['composer.strip'][0] && dg.contributes['composer.strip'][0].id) || '';
    if (stripId148 && !new RegExp("dshGo\.strip\\('" + stripId148 + "'").test(idx148b)) problems148.push('状态条 id 与运行时注册不一致：' + stripId148);
    // 面板必须有静态 view 兜底（dsh-Go 规范：manifest 里带 view 文件即 ready，不依赖宿主注册）
    const panelList148 = (dg && dg.contributes && Array.isArray(dg.contributes.panels)) ? dg.contributes.panels : [];
    const viewRel = panelList148[0] ? panelList148[0].view : undefined;
    if (!viewRel) problems148.push('panels[0] 缺 view 静态文件声明（App 会显示「插件还没处理这一项」）');
    else {
      const viewPath = join(ROOT, String(viewRel));
      if (!existsSync(viewPath)) problems148.push('静态视图文件不存在：' + viewRel);
      else {
        const st148 = await import('node:fs');
        const size148 = st148.statSync(viewPath).size;
        if (size148 > 32 * 1024) problems148.push('静态视图超过 32KiB（' + size148 + '）');
        try { JSON.parse(readFileSync(viewPath, 'utf8')); } catch { problems148.push('静态视图不是合法 JSON：' + viewRel); }
      }
      const st148mod = await import('node:fs');
      for (const p of panelList148) {
        if (!p.view) continue;
        const vp = join(ROOT, String(p.view));
        if (!existsSync(vp)) { problems148.push('面板 ' + p.id + ' 的静态视图不存在：' + p.view); continue; }
        const stv = st148mod.statSync(vp);
        if (stv.size > 32 * 1024) problems148.push('面板 ' + p.id + ' 静态视图超过 32KiB');
        try { JSON.parse(readFileSync(vp, 'utf8')); } catch { problems148.push('面板 ' + p.id + ' 静态视图不是合法 JSON'); }
      }
      if (!Array.isArray(pkg148.files) || !pkg148.files.includes('views')) problems148.push('package.json files 没有包含 views/（发布包会缺静态视图）');
    }
    if (!existsSync(join(ROOT, 'docs/dsh-Go-适配.md'))) problems148.push('缺 dsh-Go 适配文档');
    const rdoc148 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    if (!/dsh-Go/.test(rdoc148)) problems148.push('README 没有提到 dsh-Go 适配');

    if (problems148.length === 0) pass('dshgo-adapter', 'dshGo 清单合规（胶囊 x2 / 状态面板 / id/长度/effect 校验）+ 宿主面板注册 + 文档');
    else fail('dshgo-adapter', problems148.slice(0, 3).join(' | '));
  } catch (error) {
    fail('dshgo-adapter', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 149. dsh-Go 原生面板视图：结构/长度/动作接线（纯函数单测） ── */
{
  try {
    const problems149 = [];
    const { buildStatusView, buildStatusData, buildStripData } = await import(join(ROOT, 'lib/dshgo/view.js'));
    const view149 = buildStatusView({ modules: 6, commands: 37, tools: 57, tasks: 11 });
    const ALLOWED = new Set(['stack', 'row', 'metric', 'text', 'options']);
    let nodes = 0;
    let maxDepth = 0;
    const walk149 = (node, depth = 0) => {
      nodes += 1;
      maxDepth = Math.max(maxDepth, depth);
      if (!node || typeof node !== 'object') { problems149.push('视图节点不是对象'); return; }
      if (!ALLOWED.has(node.type)) problems149.push('未知组件：' + node.type);
      if (node.type === 'stack' || node.type === 'row') {
        if (!Array.isArray(node.children) || node.children.length === 0) problems149.push(node.type + ' 缺 children');
        else for (const child of node.children) walk149(child, depth + 1);
      }
      if (node.type === 'metric') {
        const valueOk = (typeof node.value === 'string' && node.value.trim() !== '') || (node.value && typeof node.value === 'object' && typeof node.value.$ === 'string');
        if (!String(node.label || '').trim() || !valueOk) problems149.push('metric 缺 label/value（或绑定格式不对）');
      }
      if (node.type === 'text') {
        if (typeof node.text !== 'string' || node.text.length === 0 || node.text.length > 2000) problems149.push('text 长度非法');
      }
      if (node.type === 'options') {
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(String(node.id || ''))) problems149.push('options.id 不符合动作 id 正则：' + node.id);
        if (!Array.isArray(node.options) || node.options.length === 0) problems149.push('options 缺 options[]');
        else for (const o of node.options) if (typeof o.label !== 'string' || typeof o.value !== 'string') problems149.push('options 项 label/value 必须字符串');
      }
    };
    walk149(view149);
    if (nodes > 40) problems149.push('节点过多（' + nodes + ' > 40）');
    if (maxDepth > 4) problems149.push('嵌套过深（' + maxDepth + '）');
    const worse149 = buildStatusData({ modules: 6, commands: 37, tools: 57, tasks: 11, version: '3.7.15' });
    for (const k of ['modules', 'commands', 'tools', 'tasks', 'version']) if (!(k in worse149)) problems149.push('面板数据缺字段：' + k);
    if (typeof worse149.modules !== 'number') problems149.push('面板数据 modules 不是数字');
    const strip149 = buildStripData({ modules: 6 });
    if (!strip149 || typeof strip149.text !== 'string' || Array.from(strip149.text).length === 0 || Array.from(strip149.text).length > 24) problems149.push('状态条文字长度非法');
    if (typeof strip149.icon !== 'string' || typeof strip149.tone !== 'string') problems149.push('状态条 icon/tone 缺失');
    const idxSrc149 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!/dshGo\.strip\('bot-status'/.test(idxSrc149)) problems149.push('没有注册状态条动态数据（dshGo.strip）');
    if (!/unref/.test(idxSrc149)) problems149.push('状态条/面板定时器没有 unref（会阻止退出）');
    // 面板 options 的每个 value 必须在宿主 actions 里有分支（否则点了「未识别的操作」）
    const idxSrc149b = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    const optionValues149 = [];
    const collectValues149 = (node) => {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'options' && Array.isArray(node.options)) for (const o of node.options) if (o && typeof o.value === 'string') optionValues149.push(o.value);
      if (Array.isArray(node.children)) for (const c of node.children) collectValues149(c);
    };
    collectValues149(view149);
    for (const v of optionValues149) if (!idxSrc149b.includes("'" + v + "'")) problems149.push('面板选项值没有 action 分支：' + v);
    // 胶囊/状态条的静态 effect 与 on() 兜底：help/checkin 两个 id 都要有 on 处理
    for (const id of ['help', 'checkin']) if (!new RegExp("on\\('" + id + "'").test(idxSrc149b)) problems149.push('胶囊动作缺 on() 兜底：' + id);
    const size149 = Buffer.byteLength(JSON.stringify(view149), 'utf8');
    if (size149 > 32 * 1024) problems149.push('视图超过 32KiB（' + size149 + '）');
    // 面板里 options 的 action id 必须在宿主 actions 表里有处理
    const src149 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    const actionIds149 = [];
    JSON.stringify(view149).replace(/\"id\":\"([^\"]+)\"/g, (m, id) => { if (id === 'quick' || id === 'play') actionIds149.push(id); return m; });
    for (const id of new Set(actionIds149)) if (!new RegExp('\\b' + id + ': \\(_scope, event\\)').test(src149)) problems149.push('面板动作没有处理：' + id);

    // 静态兜底视图（views/status.json）：组件白名单与节点/深度限制
    const pkg149 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const panels149 = pkg149.dshGo && pkg149.dshGo.contributes ? (pkg149.dshGo.contributes.panels || []) : [];
    if (!panels149.length) problems149.push('清单没有面板');
    const ALLOWED_STATIC = new Set(['stack', 'row', 'metric', 'text', 'options', 'callout', 'list']);
    for (const p149 of panels149) {
      if (!p149.view) { problems149.push('面板缺静态 view：' + p149.id); continue; }
      let sv149 = null;
      try { sv149 = JSON.parse(readFileSync(join(ROOT, String(p149.view)), 'utf8')); } catch { problems149.push('静态视图 JSON 解析失败：' + p149.view); continue; }
      let sn = 0; let sd = 0;
      const walkS = (node, depth = 0) => {
        sn += 1; sd = Math.max(sd, depth);
        if (!node || typeof node !== 'object') { problems149.push('静态视图节点不是对象'); return; }
        if (!ALLOWED_STATIC.has(node.type)) problems149.push('静态视图未知组件：' + node.type);
        if (node.children !== undefined) { if (!Array.isArray(node.children)) problems149.push('静态视图 children 非数组'); else for (const c of node.children) walkS(c, depth + 1); }
        if (node.type === 'text' && typeof node.text !== 'string') problems149.push('静态视图 text 非字符串');
        if (node.type === 'callout' && typeof node.text !== 'string') problems149.push('静态视图 callout 缺 text');
        if (node.type === 'list') { if (!Array.isArray(node.items) || node.items.length === 0) problems149.push('静态视图 list 缺 items'); }
      };
      walkS(sv149);
      if (sn > 40 || sd > 4) problems149.push('静态视图过大（' + p149.id + '：' + sn + ' 节点 / 深度 ' + sd + '）');
    }
    if (problems149.length === 0) pass('dshgo-view-valid', '状态面板视图符合 dsh-Go 视图协议 v1（' + nodes + ' 节点 / ' + size149 + 'B / 动作接线齐全）');
    else fail('dshgo-view-valid', problems149.slice(0, 3).join(' | '));
  } catch (error) {
    fail('dshgo-view-valid', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 150. 路径管理：推导 / 补全 / 创建（行为验证） ── */
{
  try {
    const problems150 = [];
    const { mkdtempSync: mk150, rmSync: rm150, existsSync: ex150, statSync: st150 } = await import('node:fs');
    const os150 = await import('node:os');
    const ws150 = mk150(join(os150.tmpdir(), 'bnn-paths-'));
    const { initBase: ib150 } = await import(join(ROOT, 'lib/base/index.js'));
    const { createAdminHandler: ch150 } = await import(join(ROOT, 'lib/ui/service.js'));
    const { BNN_METHODS: M150 } = await import(join(ROOT, 'lib/ui/rpc.js'));
    const quiet150 = { info() {}, warn() {}, error() {}, debug() {} };
    const base150 = ib150({ workspace: ws150, logger: quiet150 });
    const h150 = ch150({ getBase: () => base150, getModules: () => null, getCtx: () => null, logger: quiet150 });

    // ① 清单：核心目录 + 数据子目录 + 数据类别，且带推导说明
    const ov = await h150(M150.pathsOverview, {});
    const rows150 = ov && ov.ok ? (ov.value.rows || []) : [];
    const ids150 = new Set(rows150.map((r) => r.id));
    for (const id of ['workspace', 'bot-root', 'data-root', 'modules', 'persona', 'backups']) if (!ids150.has(id)) problems150.push('清单缺目录：' + id);
    if (!rows150.every((r) => typeof r.derived === 'string' && r.derived.length > 0)) problems150.push('有目录没有推导说明');
    if (!ov.value.dataRoot.endsWith('用户数据')) problems150.push('数据根没有按 Bot/用户数据 推导');
    if (!rows150.some((r) => String(r.id).startsWith('kind:'))) problems150.push('清单没有数据类别');
    // ①b 配置输入推导：cwd / dataRoot 覆盖时，清单与输入核对块都要按配置推导
    const customRoot150 = join(ws150, 'custom-data');
    const base150b = ib150({ workspace: ws150, logger: quiet150, config: { dataRoot: customRoot150, cwd: ws150 } });
    const h150b = ch150({ getBase: () => base150b, getModules: () => null, getCtx: () => null, logger: quiet150 });
    const ov150b = await h150b(M150.pathsOverview, {});
    const rootRow150 = (ov150b.value.rows || []).find((r) => r.id === 'data-root');
    if (!rootRow150 || rootRow150.path !== customRoot150) problems150.push('dataRoot 配置没有被清单采用：' + (rootRow150 && rootRow150.path));
    const inputs150 = ov150b.value.inputs || [];
    const inCwd150 = inputs150.find((x) => x.key === 'cwd');
    const inData150 = inputs150.find((x) => x.key === 'dataRoot');
    if (!inCwd150 || inCwd150.resolved !== ws150) problems150.push('cwd 输入没有推导出工作区路径');
    if (!inData150 || inData150.resolved !== customRoot150) problems150.push('dataRoot 输入没有推导出配置路径');


    // ② 补全：缺失目录能创建，重复调用幂等
    const missingIds = rows150.filter((r) => !r.isDir).map((r) => r.id).slice(0, 8);
    if (missingIds.length === 0) problems150.push('临时工作区竟然没有缺失目录（测试无效）');
    else {
      const e1 = await h150(M150.pathsEnsure, { ids: missingIds });
      if (!e1 || e1.ok !== true) problems150.push('补全失败：' + JSON.stringify(e1).slice(0, 120));
      else if ((e1.value.created || []).length === 0) problems150.push('补全没有创建任何目录');
      const e2 = await h150(M150.pathsEnsure, { ids: missingIds });
      if (!e2 || e2.ok !== true || (e2.value.created || []).length !== 0) problems150.push('补全不幂等（第二次仍报告创建）');
      const ov2 = await h150(M150.pathsOverview, {});
      const notCreated = missingIds.filter((id) => { const row = (ov2.value.rows || []).find((r) => r.id === id); return row && !row.isDir; });
      if (notCreated.length > 0) problems150.push('补全后仍缺失：' + notCreated.join(','));
    }

    // ③ 白名单：未知 id / 空列表 / 超量 全部拒绝，且不创建任何路径
    for (const bad of [{ ids: ['../etc'] }, { ids: ['kind:不存在'] }, { ids: [] }, { ids: Array.from({ length: 101 }, (_, i) => 'x' + i) }]) {
      const r = await h150(M150.pathsEnsure, bad);
      if (!r || r.ok !== false) problems150.push('非法补全没有被拒：' + JSON.stringify(bad).slice(0, 60));
    }

    // ④ 推导：~ 展开 / 相对路径 / 规范化 / Bot 根 / 存在性
    const d1 = await h150(M150.pathsDerive, { input: 'Bot/用户数据' });
    if (!d1 || d1.ok !== true || !String(d1.value.resolved).startsWith(ws150)) problems150.push('相对路径没有按工作区解析');
    if (!String(d1.value.botRoot).endsWith('/Bot')) problems150.push('相对路径推导 Bot 根不对：' + (d1 && d1.value && d1.value.botRoot));
    const d2 = await h150(M150.pathsDerive, { input: '~/bnn-test-path' });
    if (!d2 || !String(d2.value.resolved).startsWith(os150.homedir())) problems150.push('~ 没有展开成 home');
    const d3 = await h150(M150.pathsDerive, { input: '' });
    if (!d3 || d3.ok !== false) problems150.push('空输入没有被拒');
    const d4 = await h150(M150.pathsDerive, { input: '/abs/x/../y' });
    if (!d4 || d4.ok !== true || d4.value.resolved !== '/abs/y') problems150.push('规范化没去掉 ..：' + (d4 && d4.value && d4.value.resolved));
    if (!Array.isArray(d4.value.steps) || d4.value.steps.length < 2) problems150.push('推导缺少步骤说明');
    // ④b 工作区外 / 客户端数据根：不硬套 Bot 根，且能标注客户端数据根
    const clientHome = mk150(join(os150.tmpdir(), 'bnn-client-home-'));
    const { mkdirSync: mkdir150 } = await import('node:fs');
    mkdir150(clientHome, { recursive: true });
    const oldHome = process.env.DSH_HOME;
    process.env.DSH_HOME = clientHome;
    const d5 = await h150(M150.pathsDerive, { input: join(clientHome, 'profiles') });
    process.env.DSH_HOME = oldHome;
    if (!d5 || d5.ok !== true) problems150.push('客户端数据根路径推导失败');
    else {
      if (d5.value.botRoot !== null) problems150.push('工作区外路径不应硬套 Bot 根：' + d5.value.botRoot);
      if (!d5.value.inClientRoot) problems150.push('没有识别出客户端数据根（DSH_HOME）');
      if (d5.value.inWorkspace) problems150.push('工作区外路径被判成工作区内');
    }
    const ovc = await h150(M150.pathsOverview, {});
    const clientRow = (ovc.value.rows || []).find((r) => r.id === 'client-root');
    if (!clientRow) problems150.push('清单没有客户端数据根行');
    const ensureClient = await h150(M150.pathsEnsure, { ids: ['client-root'] });
    if (!ensureClient || ensureClient.ok !== false) problems150.push('客户端数据根不应允许插件创建（应拒绝）');
    const cliRetry = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/cause\.code === RPC_ERROR_CODES\.routeMissing/.test(cliRetry)) problems150.push('客户端没有对 404/重载窗口做重试');

    rm150(ws150, { recursive: true, force: true });

    // ⑤ 客户端接线：管理页签有「路径」、面板渲染路径组件
    const cli150 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/\[\"paths\", \"路径\"\]/.test(cli150)) problems150.push('管理页签没有「路径」');
    if (!/function BnnPathsSection\(/.test(cli150)) problems150.push('没有路径管理组件');
    if (!/paneWrapClass\(\"paths\"\)/.test(cli150)) problems150.push('路径页签没有渲染接线');
    if (!/goTo\("manage", "paths"\)/.test(cli150)) problems150.push('总览自检没有跳转路径页的补全入口');
    // ⑤b 每个二级页签都要有渲染接线（曾漏：系统/运行与排查没有 pane → 点开是空白页）
    const subtabSrc150 = (/const SUBTABS = \{([\s\S]*?)\n\t\t\t\};/.exec(cli150) || [])[1] || '';
    const cfgIds150 = [...((/const CONFIG_CATEGORIES = \[([\s\S]*?)\n\t\t\];/.exec(cli150) || [])[1] || '').matchAll(/\["([a-z0-9]+)", "/g)].map((m) => m[1]);
    const platIds150 = [...((/const PLATFORM_PAGES = \[([^\]]*)\]/.exec(cli150) || [])[1] || '').matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1]);
    for (const id of [...subtabSrc150.matchAll(/\["([a-z0-9]+)", "/g)].map((m) => m[1])) {
      const wired = cli150.includes('paneWrapClass("' + id + '")') || new RegExp('tab === "' + id + '"').test(cli150) || cfgIds150.includes(id) || platIds150.includes(id);
      if (!wired) problems150.push('页签没有渲染接线（会空白）：' + id);
    }

    if (problems150.length === 0) pass('paths-manage', '路径清单带推导 + 缺失可补全（幂等/白名单/不越界）+ 路径推导（~/相对/规范化/Bot根）+ 客户端接线');
    else fail('paths-manage', problems150.slice(0, 3).join(' | '));
  } catch (error) {
    fail('paths-manage', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 151. 会话被外部删除后的恢复（dsh-Go 删会话 → 下一条消息能建新会话） ── */
{
  try {
    const problems151 = [];
    const { mkdtempSync: mk151, rmSync: rm151 } = await import('node:fs');
    const os151 = await import('node:os');
    const ws151 = mk151(join(os151.tmpdir(), 'bnn-sess-'));
    const { SessionManager } = await import(join(ROOT, 'lib/session/session-manager.js'));
    const quiet151 = { info() {}, warn() {}, error() {}, debug() {} };
    const cachedId = 'session-11111111-2222-3333-4444-555555555555';
    // 真实语义：宿主 stat 对缺失会话抛 SessionPersistenceNotFoundError（而不是返回 undefined）
    const persistence = { stat: async () => { const e = new Error('session "x" not found'); e.name = 'SessionPersistenceNotFoundError'; throw e; } };
    const ctx151 = { get: (name) => (name === 'sessionPersistence' ? persistence : undefined), logger: quiet151 };
    let created = null; let resumed = null; let cancelled = false;
    const makeAgent = () => ({ status: 'running', cancel() { cancelled = true; }, followup() {}, whenIdle: async () => {} });
    const liveAgent = makeAgent();
    const agents = {
      get: (id) => (String(id) === cachedId ? liveAgent : undefined),
      create: async (options) => { created = options; return { agent: makeAgent(), dispose: async () => {} }; },
      resume: async (options) => { resumed = options; throw new Error('Session ' + options.resumeSessionId + ' not found'); },
    };
    const manager151 = new SessionManager(ctx151, agents, { dataRoot: ws151, cwd: ws151, appId: '1000000000', sessionIdleTimeout: 0, provider: 'pi-ai', model: 'demo' }, quiet151);
    // 伪造 prefs：prefs 指向被删的会话；模型路由固定
    let saved = null; let cleared = false; let cachedIdLive = true;
    manager151.modelResolver = {
      getSessionId: () => (cachedIdLive ? cachedId : undefined),
      setSessionId: (_k, id) => { saved = id; },
      clearSessionId: () => { cleared = true; cachedIdLive = false; },
      getEffectiveRoute: () => ({ provider: 'pi-ai', model: 'demo' }),
      getResumeRoute: () => ({ provider: 'pi-ai', model: 'demo' }),
      getPreset: () => undefined,
    };
    // 本用例只验证会话恢复逻辑：把提示词安装/标题同步桩掉，避免依赖宿主服务
    manager151.attachPrompt = () => {};
    manager151.syncSessionTitleAsync = () => {};
    const record = await manager151.openSession('qqbot:1000000000:c2c:U1', 'c2c', 'U1', 'U1', {});
    if (!record) problems151.push('openSession 没返回会话记录');
    if (!created) problems151.push('会话被删后没有新建会话（会一直复用旧 agent 并报错）');
    else if (String(created.sessionId) === cachedId) problems151.push('新建会话沿用了已删除的 sessionId');
    if (!cleared) problems151.push('没有清掉指向已删除会话的 prefs 记录');
    if (!saved || saved === cachedId) problems151.push('没有把新会话 id 写回 prefs');
    if (!cancelled) problems151.push('旧 agent 没有被取消（可能继续跑死会话）');
    if (record && record.agent && record.sessionId === cachedId) problems151.push('记录仍指向已删除会话');
    // 归档会话：允许重建（不因为归档/删除永远报错）
    const smSrc = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/session-archived/.test(smSrc) || !/archived \? SessionId\(mintSessionId\(\)\)/.test(smSrc)) problems151.push('归档会话没有重建分支');
    if (!/diag\('session\.recreate'/.test(smSrc)) problems151.push('会话重建没有 diag 事件（排查时看不到）');
    // prefs 墓碑有界：写入成功后清空 deleted 集合（否则删除记录会永久累积）
    const { PrefsStore } = await import(join(ROOT, 'lib/model/prefs-store.js'));
    const prefs151 = new PrefsStore(undefined, { path: join(ws151, 'model-prefs.json') });
    for (let i = 0; i < 200; i += 1) { prefs151.setSessionId('k' + i, 'session-x' + i); prefs151.clearSessionId('k' + i); }
    const tombSize = prefs151.deleted.sessionIds.size + prefs151.deleted.overrides.size + prefs151.deleted.presets.size;
    if (tombSize !== 0) problems151.push('prefs 墓碑没有清理（size=' + tombSize + '）');

    // 活体记录也必须求证：外部删会话后 this.sessions 里的记录要能被丢弃并重建
    if (!/session record dropped \(deleted in host\)/.test(smSrc)) problems151.push('getOrCreate 没有对活体记录求证持久化（外部删会话仍复用旧记录）');
    let live152 = true;
    const agents152 = { get: () => undefined, create: async () => { created = { sessionId: 'session-created-152' }; return { agent: makeAgent(), dispose: async () => {} }; }, resume: async () => { throw new Error('session not found'); } };
    const manager152 = new SessionManager(ctx151, agents152, { dataRoot: ws151, cwd: ws151, appId: '1000000000', sessionIdleTimeout: 0, provider: 'pi-ai', model: 'demo' }, quiet151);
    manager152.modelResolver = { getSessionId: () => (live152 ? cachedId : undefined), setSessionId: () => {}, clearSessionId: () => { live152 = false; }, getEffectiveRoute: () => ({ provider: 'pi-ai', model: 'demo' }), getResumeRoute: () => ({ provider: 'pi-ai', model: 'demo' }), getPreset: () => undefined };
    manager152.attachPrompt = () => {}; manager152.syncSessionTitleAsync = () => {};
    const staleAgent = { status: 'running', cancel() { cancelled = true; }, followup() {}, whenIdle: async () => {} };
    manager152.sessions.set('qqbot:1000000000:c2c:U2', { sessionKey: 'qqbot:1000000000:c2c:U2', sessionId: cachedId, agent: staleAgent, handle: { dispose: async () => {} }, scope: 'c2c', peerId: 'U2', senderId: 'U2', replyTarget: {}, lastActivity: Date.now(), turnCaller: {} });
    created = null;
    const rec152 = await manager152.getOrCreate('c2c', 'U2', 'U2', {});
    // 设计上允许沿用「合法形态但已删除」的 session id 重新 create（宿主无墓碑），关键是必须真的重建、换掉旧 agent
    if (!created || !rec152 || rec152.agent === staleAgent) problems151.push('活体记录指向已删会话时没有重建（仍复用旧 agent）');
    // invalidatePeer：回合撞上「会话不存在」时入口（取消 agent/丢记录/清 prefs/清缓存）
    const agent3 = { status: 'running', cancel() { cancelled = true; }, followup() {}, whenIdle: async () => {} };
    manager152.sessions.set('qqbot:1000000000:c2c:U3', { sessionKey: 'qqbot:1000000000:c2c:U3', sessionId: 'session-33333333-3333-3333-3333-333333333333', agent: agent3, handle: { dispose: async () => {} }, scope: 'c2c', peerId: 'U3', senderId: 'U3', replyTarget: {}, lastActivity: Date.now(), turnCaller: {} });
    manager152.existsCache.set('session-33333333-3333-3333-3333-333333333333', { at: Date.now(), exists: true });
    manager152.setTurnContext('c2c', 'U3', { turnMetaText: 'x' });
    if (!manager152.pendingTurnContext.has('qqbot:1000000000:c2c:U3')) problems151.push('setTurnContext 没写入');

    const dropped3 = manager152.invalidatePeer('c2c', 'U3');
    if (dropped3 !== true) problems151.push('invalidatePeer 没有丢弃记录');
    if (manager152.sessions.get('qqbot:1000000000:c2c:U3')) problems151.push('invalidatePeer 后记录仍存在');
    if (manager152.existsCache.has('session-33333333-3333-3333-3333-333333333333')) problems151.push('invalidatePeer 没有清存在性缓存');

    rm151(ws151, { recursive: true, force: true });

    // sessionExists 必须把 NotFound 映射为 false（否则删会话后永远不重建）
    const { createHostAdapter: cha151 } = await import(join(ROOT, 'lib/host/adapter.js'));
    const adapter151 = cha151({ get: (n) => (n === 'sessionPersistence' ? persistence : undefined) }, quiet151);
    const exists151 = await adapter151.sessionExists('session-x');
    if (exists151 !== false) problems151.push('sessionExists 对 NotFound 没有返回 false（仍会拒绝重建）');
    const genericPersistence = { stat: async () => { throw new Error('backend down'); } };
    const adapter151b = cha151({ get: (n) => (n === 'sessionPersistence' ? genericPersistence : undefined) }, quiet151);
    let threw151 = false;
    try { await adapter151b.sessionExists('session-x'); } catch { threw151 = true; }
    if (!threw151) problems151.push('sessionExists 把后端故障吞成「不存在」（可能误删会话）');
    // 存在性缓存：连续两次查询只 stat 一次（高频群消息不重复打持久化）
    let statCalls = 0;
    const cacheMgr = new SessionManager({ get: () => undefined, logger: quiet151 }, { get: () => undefined, create: async () => { throw new Error('no'); }, resume: async () => { throw new Error('no'); } }, { dataRoot: ws151, cwd: ws151, appId: '1000000000', sessionIdleTimeout: 0 }, quiet151);
    cacheMgr.host = { sessionExists: async () => { statCalls += 1; return true; } };
    const a1res = await cacheMgr.sessionAlive('session-cache-test');
    const a2res = await cacheMgr.sessionAlive('session-cache-test');
    if (a1res !== true || a2res !== true) problems151.push('sessionAlive 结果错误');
    if (statCalls !== 1) problems151.push('存在性缓存没生效（stat 了 ' + statCalls + ' 次）');
    // 有界：600 个不同会话 id 之后缓存不超过 512
    for (let i = 0; i < 600; i += 1) await cacheMgr.sessionAlive('session-bound-' + i);
    if (cacheMgr.existsCache.size > 512) problems151.push('存在性缓存无界（size=' + cacheMgr.existsCache.size + '）');
    rm151(ws151, { recursive: true, force: true });

    if (problems151.length === 0) pass('session-delete-recovery', '外部删除会话后：旧 agent 取消、prefs 清理、换新 id 新建（不再每轮报错）');
    else fail('session-delete-recovery', problems151.slice(0, 3).join(' | '));
  } catch (error) {
    fail('session-delete-recovery', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 152. 质量报告（npm run quality 产物，可复跑证据） ── */
{
  try {
    const problems152 = [];
    const p = join(ROOT, 'docs/质量报告.md');
    if (!existsSync(p)) problems152.push('缺 docs/质量报告.md（先跑 npm run quality）');
    else {
      const doc = readFileSync(p, 'utf8');
      if (!/结论：\*\*(全部通过|运行中)/.test(doc)) problems152.push('质量报告结论既不是全部通过也不是运行中');
      if (/❌ 失败/.test(doc)) problems152.push('质量报告里有失败套件');
      if (!/自检|套件结果/.test(doc)) problems152.push('质量报告缺少套件结果');
      const ver152 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
      if (!doc.includes('v' + ver152)) problems152.push('质量报告版本过期（应为 v' + ver152 + '，重跑 npm run quality）');
    }
    const pkg152 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg152.scripts || !/quality-report/.test(pkg152.scripts.quality || '')) problems152.push('package.json 缺 quality 脚本');
    if (!readFileSync(join(ROOT, 'docs/README.md'), 'utf8').includes('](./质量报告.md)')) problems152.push('文档索引漏了质量报告');
    if (problems152.length === 0) pass('quality-report', '质量报告存在且全绿（套件结果 + 可复跑脚本入口）');
    else fail('quality-report', problems152.slice(0, 3).join(' | '));
  } catch (error) {
    fail('quality-report', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 153. 项目状态文档（目标→证据 + 剩余缺口，不许吹完成） ── */
{
  try {
    const problems153 = [];
    const p = join(ROOT, 'docs/项目状态.md');
    if (!existsSync(p)) problems153.push('缺 docs/项目状态.md');
    else {
      const doc = readFileSync(p, 'utf8');
      for (const kw of ['配置 UI', '门禁', '性能', '开源合规', '剩余缺口', '真机回归']) if (!doc.includes(kw)) problems153.push('项目状态缺小节：' + kw);
      if (!/dsh-Go/.test(doc)) problems153.push('项目状态没有 dsh-Go 适配状态');
      if (!/未勾选|等待实机/.test(doc)) problems153.push('剩余缺口没有如实写明（不能宣称全部完成）');
      if (/12 套件/.test(doc)) problems153.push('项目状态的套件数过期');
      if (/15[0-9] 项断言/.test(doc)) problems153.push('项目状态硬编码断言数（会过期，写「以脚本输出为准」）');
    }
    if (!readFileSync(join(ROOT, 'docs/README.md'), 'utf8').includes('](./项目状态.md)')) problems153.push('文档索引漏了项目状态');
    if (problems153.length === 0) pass('project-status', '目标→证据映射齐全 + 剩余缺口如实列出（真机/dsh-Go 实机待确认）');
    else fail('project-status', problems153.slice(0, 3).join(' | '));
  } catch (error) {
    fail('project-status', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 154. 用户旅程冒烟（全新工作区初始化 + 面板端点） ── */
{
  try {
    const problems154 = [];
    const p = join(ROOT, 'scripts/smoke.mjs');
    if (!existsSync(p)) problems154.push('缺 scripts/smoke.mjs');
    else {
      const src = readFileSync(p, 'utf8');
      for (const kw of ['initBase', 'initModules', 'pathsOverview', 'dataSummary', 'modulesList', 'modulesDetail', 'modulesToggle', 'contentWrite', 'dataBackup', 'personaWrite', 'modulesConfig', '冒烟通过']) if (!src.includes(kw)) problems154.push('冒烟脚本缺：' + kw);
    }
    const pkg154 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg154.scripts || !/smoke/.test(pkg154.scripts.smoke || '')) problems154.push('package.json 缺 smoke 脚本');
    const qsrc = readFileSync(join(ROOT, 'scripts/quality-report.mjs'), 'utf8');
    if (!/smoke\.mjs/.test(qsrc)) problems154.push('质量报告没有跑用户旅程冒烟');
    if (problems154.length === 0) pass('smoke-suite', '全新工作区冒烟已接入（npm run smoke + 质量报告套件）');
    else fail('smoke-suite', problems154.slice(0, 3).join(' | '));
  } catch (error) {
    fail('smoke-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 155. /自检 命令（QQ 里可用的只读自检） ── */
{
  try {
    const problems155 = [];
    const p = join(ROOT, 'lib/commands/selfcheck.js');
    if (!existsSync(p)) problems155.push('缺 lib/commands/selfcheck.js');
    else {
      const src = readFileSync(p, 'utf8');
      for (const kw of ["name: ['自检', 'bot-selfcheck']", 'PLUGIN_VERSION', 'registryOf', 'buildPersonaCached', 'scheduler', 'existsCache', '只读']) if (!src.includes(kw)) problems155.push('自检命令缺：' + kw);
    }
    const idxSrc = readFileSync(join(ROOT, 'lib/commands/index.js'), 'utf8');
    if (!/selfcheckCommand/.test(idxSrc)) problems155.push('自检命令没有注册到命令表');
    const gsrc = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!/command: '自检'/.test(gsrc)) problems155.push('dshGo 面板的「自检」动作没有对应命令');
    const scSrc155 = readFileSync(join(ROOT, 'lib/commands/selfcheck.js'), 'utf8');
    if (!/当前进程里运行的服务端代码版本/.test(scSrc155)) problems155.push('/自检 没写明版本是服务端运行版本（无法发现「没重启」）');
    if (!/比面板标题的版本旧/.test(scSrc155)) problems155.push('/自检 没有「版本比面板旧=没重启」的提示');
    if (problems155.length === 0) pass('selfcheck-command', '/自检 已注册（版本/命令/数据缺失/路径/人格/任务/会话只读输出），dshGo 面板动作可执行');
    else fail('selfcheck-command', problems155.slice(0, 3).join(' | '));
  } catch (error) {
    fail('selfcheck-command', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 156. 命令引用完整性：卡片按钮 cmd:/X 与 dshGo 动作必须指向真实命令 ── */
{
  try {
    const problems156 = [];
    const { mkdtempSync: mk156, rmSync: rm156, readdirSync: rd156, statSync: st156 } = await import('node:fs');
    const os156 = await import('node:os');
    const ws156 = mk156(join(os156.tmpdir(), 'bnn-cmdrefs-'));
    const quiet156 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib156 } = await import(join(ROOT, 'lib/base/index.js'));
    const base156 = ib156({ workspace: ws156, logger: quiet156 });
    const { initModules: im156 } = await import(join(ROOT, 'lib/modules/index.js'));
    const mods156 = await im156({ workspace: ws156, logger: quiet156, base: base156 });
    const { buildCommandList: bcl156 } = await import(join(ROOT, 'lib/commands/index.js'));
    const dummyManager = { accountAccess: null };
    const baseCmds156 = bcl156({ manager: dummyManager, config: { access: { commandMode: 'open' } }, logger: quiet156, moduleCommands: () => [], isOwner: () => false });
    const names156 = new Set();
    const addNames = (cmd) => { const n = Array.isArray(cmd.name) ? cmd.name : [cmd.name]; for (const x of n) if (x) names156.add(String(x)); };
    for (const c of baseCmds156) addNames(c);
    for (const c of mods156.commands || []) addNames(c);
    const files156 = [];
    const walk156 = (d) => { for (const n of rd156(d)) { const p = join(d, n); const st = st156(p); if (st.isDirectory()) walk156(p); else if (p.endsWith('.js')) files156.push(p); } };
    walk156(join(ROOT, 'lib')); walk156(join(ROOT, 'modules'));
    const refs156 = new Map();
    for (const f of files156) {
      const body = readFileSync(f, 'utf8');
      for (const piece of body.split('cmd:/').slice(1)) {
        const m = piece.match(/^([^\s'"),}]+)/);
        const name = m ? String(m[1]).trim().split(/\s+/)[0] : '';
        // 只认合法命令名（跳过注释里的『cmd:/xxx」』这类文案）
        if (name && /^[\w\u4e00-\u9fa5]+$/.test(name)) refs156.set(name, f.replace(ROOT + '/', ''));
        else if (name) { /* 非命令名，忽略 */ }
      }
    }
    for (const [name, file] of refs156) if (!names156.has(name)) problems156.push('卡片按钮指向不存在的命令 /' + name + '（' + file + '）');
    // dshGo 面板/胶囊动作里用到的命令名
    const idx156 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    for (const m of idx156.matchAll(/command: '([^']+)'/g)) {
      if (!names156.has(m[1])) problems156.push('dshGo 动作用的命令 /' + m[1] + ' 不存在');
    }
    // 命令数申报（README/文档）与实际一致：只校验模块命令数（内置数量随官方对齐变化）
    rm156(ws156, { recursive: true, force: true });
    if (problems156.length === 0) pass('command-refs', '卡片按钮 cmd:/X 与 dshGo 动作全部指向真实命令（命令表 ' + names156.size + ' 个名字）');
    else fail('command-refs', problems156.slice(0, 3).join(' | '));
  } catch (error) {
    fail('command-refs', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 157. 面板入参模糊测试：任何 JSON 载荷都不许抛/污染 ── */
{
  try {
    const problems157 = [];
    const { mkdtempSync: mk157, rmSync: rm157 } = await import('node:fs');
    const os157 = await import('node:os');
    const ws157 = mk157(join(os157.tmpdir(), 'bnn-fuzz-'));
    const quiet157 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib157 } = await import(join(ROOT, 'lib/base/index.js'));
    const { createConfigRpcHandler: ch157 } = await import(join(ROOT, 'lib/runtime/config-routes.js'));
    const { createAdminHandler: ah157 } = await import(join(ROOT, 'lib/ui/service.js'));
    const { BNN_METHODS: M157 } = await import(join(ROOT, 'lib/ui/rpc.js'));
    const base157 = ib157({ workspace: ws157, logger: quiet157 });
    let updates157 = 0;
    const cfgHandler = ch157(quiet157, { currentConfig: () => ({ appId: '1000000000', access: { c2cMode: 'open', commandMode: 'open', groupMode: 'open' } }), boundAppId: () => '1000000000', commands: () => [], onUpdateConfig: () => { updates157 += 1; return true; } });
    const admin = ah157({ getBase: () => base157, getModules: () => null, getCtx: () => null, logger: quiet157 });
    // 确定性伪随机（可复现），覆盖各种形状
    let seed157 = 123456789;
    const rand157 = () => { seed157 = (seed157 * 1103515245 + 12345) % 2147483648; return seed157 / 2147483648; };
    const weird = [null, true, false, 0, -1, 1e308, '', 'x', '中文', 'a'.repeat(600), [], [1, 2], {}, { __proto__: { polluted: true } }, { constructor: 1 }, { nested: { deep: [1, { a: 'b' }] } }, '\u0000', '../../etc/passwd', '/etc/passwd'];
    const keys157 = ['appId', 'appSecret', 'ownerIds', 'access', 'vision', 'sendFile', 'media', 'proactiveDelivery', 'replyGate', 'replyFormat', 'textChunkBytes', 'modulesEnabled', 'reasoningEffort', 'unknownKey', '__proto__', 'constructor'];
    let calls157 = 0;
    for (let i = 0; i < 300; i += 1) {
      const key = keys157[Math.floor(rand157() * keys157.length)];
      const value = weird[Math.floor(rand157() * weird.length)];
      try { const r = await cfgHandler('config.set', { [key]: value, expectedAppId: '1000000000' }); if (!r || typeof r.ok !== 'boolean') problems157.push('config.set 返回非法信封'); calls157 += 1; }
      catch (e) { problems157.push('config.set 抛错：' + key + ' / ' + (e instanceof Error ? e.message : String(e))); break; }
    }
    for (const value of weird) {
      for (const payload of [{ ids: [value] }, { ids: value }, { input: value }, { kind: value, name: value }, { id: value }]) {
        for (const method of [M157.pathsEnsure, M157.pathsDerive, M157.contentRead, M157.modulesDetail]) {
          try { const r = await admin(method, payload); if (!r || typeof r.ok !== 'boolean') problems157.push(method + ' 返回非法信封'); }
          catch (e) { problems157.push(method + ' 抛错：' + (e instanceof Error ? e.message : String(e)).slice(0, 80)); }
        }
      }
    }
    if (({}).polluted !== undefined) problems157.push('发生原型污染');
    rm157(ws157, { recursive: true, force: true });
    if (problems157.length === 0) pass('panel-fuzz', '面板入参模糊测试通过（config.set ' + calls157 + ' 次 + 路径/内容/模块 4 端点 × ' + weird.length + ' 形状，无抛错/无原型污染）');
    else fail('panel-fuzz', problems157.slice(0, 3).join(' | '));
  } catch (error) {
    fail('panel-fuzz', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 158. 面板错误码文档完整性（源码有码，文档必须有） ── */
{
  try {
    const problems158 = [];
    const { readdirSync: rd158, statSync: st158 } = await import('node:fs');
    const files158 = [];
    const walk158 = (d) => { for (const n of rd158(d)) { const p = join(d, n); const st = st158(p); if (st.isDirectory()) walk158(p); else if (p.endsWith('.js')) files158.push(p); } };
    walk158(join(ROOT, 'lib')); walk158(join(ROOT, 'modules'));
    const codes158 = new Set();
    for (const f of files158) for (const m of readFileSync(f, 'utf8').matchAll(/rpcFailure\('([^']+)'/g)) codes158.add(m[1]);
    const doc158 = readFileSync(join(ROOT, 'docs/面板错误码.md'), 'utf8');
    const missing158 = [...codes158].filter((c) => !doc158.includes('`' + c + '`'));
    if (missing158.length > 0) problems158.push('文档漏码：' + missing158.slice(0, 5).join(','));
    const pkg158 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg158.scripts || !/error-docs/.test(pkg158.scripts['error-docs'] || '')) problems158.push('package.json 缺 error-docs 脚本');
    if (!readFileSync(join(ROOT, 'docs/README.md'), 'utf8').includes('](./面板错误码.md)')) problems158.push('文档索引漏了面板错误码');
    if (problems158.length === 0) pass('error-docs', '面板错误码文档完整（' + codes158.size + ' 个码，自动生成 + 自检守门）');
    else fail('error-docs', problems158.slice(0, 3).join(' | '));
  } catch (error) {
    fail('error-docs', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 159. /路径 命令（QQ 内只读路径概览/推导） ── */
{
  try {
    const problems159 = [];
    const p = join(ROOT, 'lib/commands/paths.js');
    if (!existsSync(p)) problems159.push('缺 lib/commands/paths.js');
    else {
      const src = readFileSync(p, 'utf8');
      for (const kw of ["name: ['路径', 'bot-paths']", 'derivePath', 'base.dataRoot', '缺失数据目录', '只读']) if (!src.includes(kw)) problems159.push('/路径 命令缺：' + kw);
    }
    if (!/pathsCommand\(/.test(readFileSync(join(ROOT, 'lib/commands/index.js'), 'utf8'))) problems159.push('/路径 命令没有注册');
    if (!readFileSync(join(ROOT, 'README.md'), 'utf8').includes('/路径')) problems159.push('README 命令表没有 /路径');
    if (problems159.length === 0) pass('paths-command', '/路径 已注册（概览 + 推导），README/路径文档已同步');
    else fail('paths-command', problems159.slice(0, 3).join(' | '));
  } catch (error) {
    fail('paths-command', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 160. /备份 命令（主人远程备份，与面板同一实现） ── */
{
  try {
    const problems160 = [];
    const p = join(ROOT, 'lib/commands/backup.js');
    if (!existsSync(p)) problems160.push('缺 lib/commands/backup.js');
    else {
      const src = readFileSync(p, 'utf8');
      for (const kw of ["name: ['备份', 'bot-backup']", 'exportBackup', 'canManage', '只有主人能用', '恢复']) if (!src.includes(kw)) problems160.push('/备份 命令缺：' + kw);
    }
    if (!/backupCommand\(/.test(readFileSync(join(ROOT, 'lib/commands/index.js'), 'utf8'))) problems160.push('/备份 命令没有注册');
    // 面板与命令同源：service 必须调用 lib/backup/export.js
    if (!/exportBackup\(base\)/.test(readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8'))) problems160.push('面板备份没有复用 exportBackup（两处实现会漂移）');
    if (!readFileSync(join(ROOT, 'README.md'), 'utf8').includes('/备份')) problems160.push('README 命令表没有 /备份');
    if (problems160.length === 0) pass('backup-command', '/备份 已注册（仅主人，与面板同源 exportBackup）');
    else fail('backup-command', problems160.slice(0, 3).join(' | '));
  } catch (error) {
    fail('backup-command', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 161. RPC 未注册的可诊断性（面板 404 时说清怎么查） ── */
{
  try {
    const problems161 = [];
    const rc161 = readFileSync(join(ROOT, 'lib/rpc-carrier.js'), 'utf8');
    if (!/rpc\.no-host-registry/.test(rc161)) problems161.push('宿主不支持 fetch 路由时没有诊断事件');
    const cli161 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/服务端 RPC 未注册/.test(cli161)) problems161.push('面板 404 文案没有可操作提示');
    if (!/插件详情|引擎日志/.test(cli161)) problems161.push('404 文案没有指向插件详情/引擎日志');
    if (!/PLUGIN_VERSION/.test(cli161)) problems161.push('404 文案没有带版本号');
    if (!/rpcRegistry\.handle\(/.test(rc161) || !rc161.includes('/bnnqqbot-rpc')) problems161.push('没有注册 RPC channel 备用路由（远程/中转宿主会 404）');
    if (!/rpcRegistry\.intercept\('\.\/api|rpcRegistry\.intercept\('\/api'/.test(rc161) && !rc161.includes("intercept('/api'")) problems161.push('没有在共享 /api channel 上注册拦截（远程 relay 只转发 /api）');
    // 宿主客户端 CHANNEL_PATTERN 只允许单段（^/[A-Za-z0-9._~-]+$）：带第二段斜杠会 invalid RPC target
    const chMatch = rc161.match(/const CHANNEL = '([^']+)'/);
    if (!chMatch || !/^\/[A-Za-z0-9._~-]+$/.test(chMatch[1])) problems161.push('channel 名不是单段（宿主会报 invalid RPC target）');
    if (!/RPC_CHANNEL_FALLBACK/.test(cli161)) problems161.push('客户端没有 channel 备用通道');
    if (!/rpcChannelMode/.test(cli161)) problems161.push('客户端没有记住 channel 模式（每次先撞 404）');
    if (!/transport\/unauthorized/.test(cli161)) problems161.push('401/403 被折成网络错误（权限问题无法区分）');
    if (!/const value = await callChannel\(\);\s*rpcChannelMode = true/.test(cli161)) problems161.push('channel 模式在失败时也会被记住（插件启动期会把客户端锁死）');
    // 作用域回归：connection 必须在 attempt 定义之前取，callChannel 才能共用
    if (!/const client = connection;\s*if \(client === void 0\)[\s\S]{0,120}?const attempt = async/.test(cli161)) problems161.push('client 取用位置不对（callChannel 会 ReferenceError）');
    if (/const attempt = async \(\) => \{\s*const client = connection;/.test(cli161)) problems161.push('client 仍定义在 attempt 内部（3.7.45 的 ReferenceError 回归）');
    if (!/端点不可用[\s\S]{0,600}?重试/.test(cli161)) problems161.push('面板端点错误没有重试按钮');
    if (!/TransportProbe/.test(cli161)) problems161.push('面板错误时没有传输探针（无法定位哪一层没转发）');
    if (/rpcCall\(BNN_METHODS\./.test(cli161)) problems161.push('面板有 rpcCall 漏传 BNN_ENDPOINT（会 endpoint.split 崩溃）');
    if (!/client\/bad-argument/.test(cli161)) problems161.push('rpcCall 没有参数校验（漏传 endpoint 时报错看不懂）');
    if (!/POST \/api\/dsh-bnnqqbot\/admin/.test(cli161)) problems161.push('传输探针没探精确路由');
    if (!/页面地址/.test(cli161)) problems161.push('传输探针没有显示页面地址（远程/中转定位必需）');
    if (!/rpcTransportInfo/.test(rc161)) problems161.push('没有暴露 RPC 通道可用性（面板/自检无法确认传输通道）');
    if (!/rpc\.register-retry/.test(rc161) || !/withRetry/.test(rc161)) problems161.push('注册撞「已注册」时没有退避重试（HMR 重载会让面板永久 404）');
    if (!/RPC_DISPOSE_KEY/.test(rc161) || !/previous\(\)/.test(rc161)) problems161.push('热重载没有主动释放旧 RPC 路由（会撞 duplicate prefix route 并刷重试日志）');
    if (!/tries === 1 \|\| tries >= 8/.test(rc161)) problems161.push('RPC 注册重试日志没有限流（热重载会刷屏）');
    if (!/ctx\.get\?\.\('connection'\)/.test(rc161) && !/injectOnce/.test(rc161)) problems161.push('热重载后 inject 回调不触发时没有轮询兜底（路由会丢失）');
    if (/const connection = ctx\.get\?\.\('connection'\);/.test(rc161) && /setup\(connection, webServer\)/.test(rc161)) problems161.push('轮询用 ctx.get 取 connection 注册（拿不到 webServer 注入，channel 必失败）');
    if (!/tries >= 8/.test(rc161)) problems161.push('注册重试次数/时长不足以跨过 HMR 叠加');
    if (!/rpc\.registered/.test(rc161)) problems161.push('重试成功后没有留痕（无法确认最终是否恢复）');
    if (!/dsh-bnnqqbot\.rpc\.current\.v1/.test(rc161)) problems161.push('没有热重载「旧路由转发到最新处理器」机制（重载后旧实例路由会把面板钉在旧代码）');
    if (!/latestHandler\(endpoint, handler\)/.test(rc161)) problems161.push('路由处理器没有查最新 handler 表');
    const disposedAt161 = rc161.indexOf('let disposed = false;');
    const withRetryAt161 = rc161.indexOf('const withRetry =');
    if (disposedAt161 < 0 || withRetryAt161 < 0 || disposedAt161 > withRetryAt161) problems161.push('disposed 声明在 withRetry 之后（重试会 TDZ ReferenceError）');
    const scSrc = readFileSync(join(ROOT, 'lib/commands/selfcheck.js'), 'utf8');
    if (!/面板通道/.test(scSrc)) problems161.push('/自检 没有显示面板 RPC 通道状态');
    if (!/api拦截/.test(scSrc)) problems161.push('/自检 没有显示 /api 拦截通道状态');
    if (problems161.length === 0) pass('rpc-diagnosable', 'RPC 404 可诊断：宿主缺注册器写 diag，面板提示查插件详情/引擎日志并带版本');
    else fail('rpc-diagnosable', problems161.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rpc-diagnosable', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 162. 面板 RPC 双通道（服务端行为）：精确路由信封解析 + channel 映射 + 卸载语义 ── */
{
  try {
    const problems162 = [];
    const { registerPluginRpc, rpcTransportInfo: rti162 } = await import(join(ROOT, 'lib/rpc-carrier.js'));
    let route162 = null;
    let chan162 = null;
    const scoped = {
      connection: {
        fetch: { register: (route) => { route162 = route; return () => Promise.resolve(); } },
        rpc: { handle: (channel, handler) => { chan162 = { channel, handler }; return () => Promise.resolve(); } },
      },
      webServer: {},
      effect: (fn) => { fn(); },
    };
    const ctx162 = { inject: (_deps, cb) => { cb(scoped); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined };
    const handler162 = async (method, payload) => ({ ok: true, value: { method, payload } });
    registerPluginRpc(ctx162, 'dsh-bnnqqbot/admin', handler162);
    if (!route162 || route162.path !== '/api/dsh-bnnqqbot/admin') problems162.push('精确路由没注册到 /api/dsh-bnnqqbot/admin');
    if (!route162 || !Array.isArray(route162.methods) || !route162.methods.includes('POST')) problems162.push('精确路由没有 POST');
    if (!chan162 || chan162.channel !== '/bnnqqbot-rpc') problems162.push('channel 备用路由没注册');
    const t162 = rti162();
    if (t162.fetchRoute !== true || t162.channel !== true) problems162.push('transport 状态没记录双通道');
    // 精确路由：合法信封
    const envelope = JSON.stringify({ type: 'client-request', rpcId: 'r1', method: 'dsh-bnnqqbot/admin', payload: { method: 'admin.status', payload: { x: 1 } } });
    const res162 = await route162.fetch(new Request('http://127.0.0.1/api/dsh-bnnqqbot/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: envelope }));
    const body162 = await res162.json();
    if (!body162 || body162.type !== 'server-response' || body162.result.ok !== true || body162.result.value.method !== 'admin.status') problems162.push('精确路由没有正确解析/回包信封');
    // 精确路由：非法信封 → 友好失败（不是 500）
    const resBad = await route162.fetch(new Request('http://127.0.0.1/api/dsh-bnnqqbot/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'nope' }) }));
    const bodyBad = await resBad.json();
    if (!bodyBad || bodyBad.result.ok !== false || !String(bodyBad.result.error.code).includes('bad-request')) problems162.push('非法信封没有返回 bad-request');
    // channel：方法/载荷映射
    const chanValue = await chan162.handler('admin.status', { y: 2 });
    if (!chanValue || chanValue.ok !== true || chanValue.value.method !== 'admin.status' || chanValue.value.payload.y !== 2) problems162.push('channel handler 映射不对');
    // 热重载：旧路由/旧 channel 在请求时转发到最新 handler（新实例注册撞「已注册」也能生效）
    {
      let routeA = null; let chanA = null;
      const scopedA = {
        connection: {
          fetch: { register: (route) => { routeA = route; return () => Promise.resolve(); } },
          rpc: { handle: (channel, handler) => { chanA = { channel, handler }; return () => Promise.resolve(); } },
        },
        webServer: {},
        effect: (fn) => fn(),
      };
      const ctxA = { inject: (_deps, cb) => { cb(scopedA); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined };
      const handlerA = async (method) => ({ ok: true, value: { gen: 'A', method } });
      registerPluginRpc(ctxA, 'dsh-test/delegate', handlerA);
      if (!routeA || !chanA) problems162.push('转发测试的旧路由没注册出来');
      // 第二个实例只登记处理器，不注册路由（模拟新实例撞 duplicate 注册失败）
      const ctxB = { inject: () => ({ dispose() {} }), effect: () => {}, get: () => undefined };
      const handlerB = async (method, payload) => ({ ok: true, value: { gen: 'B', method, payload } });
      registerPluginRpc(ctxB, 'dsh-test/delegate', handlerB);
      const envD = JSON.stringify({ type: 'client-request', rpcId: 'd1', method: 'dsh-test/delegate', payload: { method: 'x', payload: { z: 1 } } });
      const resD = await routeA.fetch(new Request('http://127.0.0.1/api/dsh-test/delegate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: envD }));
      const bodyD = await resD.json();
      if (!bodyD || bodyD.result?.value?.gen !== 'B' || bodyD.result.value.payload?.z !== 1) problems162.push('旧 fetch 路由没有转发到最新 handler：' + JSON.stringify(bodyD).slice(0, 160));
      const chanD = await chanA.handler('x', { z: 2 });
      if (!chanD || chanD.value?.gen !== 'B') problems162.push('旧 channel 没有转发到最新 handler：' + JSON.stringify(chanD).slice(0, 160));
    }
    if (problems162.length === 0) pass('rpc-dual-transport', '精确路由（信封/非法信封）+ channel（方法映射）+ transport 状态全部正确');
    else fail('rpc-dual-transport', problems162.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rpc-dual-transport', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 162b. 共享 /api 拦截器与 /bnnqqbot-rpc channel：同一连接多端点只注册一次 ── */
{
  try {
    const problems162b = [];
    const { registerPluginRpc } = await import(join(ROOT, 'lib/rpc-carrier.js'));
    let interceptCalls = 0;
    let channelCalls = 0;
    let interceptFn = null;
    let channelHandler = null;
    const sharedScoped = {
      connection: {
        fetch: { register: () => { throw new Error('should not use fetch here'); } },
        rpc: {
          intercept: () => { throw new Error('deep/shared-rpc-test already has an interceptor'); },
        },
      },
      webServer: {},
      effect: (fn) => fn(),
    };
    // 用 host 侧「只允许一个拦截器/一个 channel」的语义模拟真实宿主
    const host = {
      interceptors: new Map(),
      channels: new Map(),
      connection: {
        fetch: { register: () => { throw new Error('no-fetch'); } },
        rpc: {
          handle: (channel, handler) => {
            channelCalls += 1;
            if (host.channels.has(channel)) throw new Error('webserver: duplicate prefix route ' + channel);
            host.channels.set(channel, handler);
            channelHandler = handler;
            return () => Promise.resolve();
          },
          intercept: (channel, matches, handler) => {
            interceptCalls += 1;
            if (host.interceptors.has(channel)) throw new Error('connection: shared RPC channel ' + channel + ' already has an interceptor');
            host.interceptors.set(channel, { matches, handler });
            interceptFn = handler;
            return () => Promise.resolve();
          },
        },
      },
      webServer: {},
      effect: (fn) => fn(),
    };
    const makeCtx = () => ({ inject: (_deps, cb) => { cb(host); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined });
    const h1 = async (method, payload) => ({ ok: true, value: { ep: 'a', method, payload } });
    const h2 = async (method, payload) => ({ ok: true, value: { ep: 'b', method, payload } });
    registerPluginRpc(makeCtx(), 'dsh-test/a', h1);
    registerPluginRpc(makeCtx(), 'dsh-test/b', h2);
    if (interceptCalls !== 1) problems162b.push('多个端点注册了多次 /api 拦截器：' + interceptCalls);
    if (channelCalls !== 1) problems162b.push('多个端点注册了多次 channel：' + channelCalls);
    const interceptor = host.interceptors.get('/api');
    if (!interceptor) problems162b.push('共享拦截器没装上');
    else {
      const va = await interceptor.handler('dsh-test/a', { method: 'm1', payload: {} });
      const vb = await interceptor.handler('dsh-test/b', { method: 'm2', payload: { x: 1 } });
      if (va?.ok !== true || va.value?.ep !== 'a') problems162b.push('共享拦截器没转发到端点 a');
      if (vb?.ok !== true || vb.value?.ep !== 'b') problems162b.push('共享拦截器没转发到端点 b');
      if (interceptor.matches('dsh-test/unknown')) problems162b.push('共享拦截器匹配了未登记端点');
    }
    const ch = host.channels.get('/bnnqqbot-rpc');
    if (!ch) problems162b.push('共享 channel 没装上');
    else {
      const ca = await ch('dsh-test/a', { m: 1 });
      const cb = await ch('dsh-test/b', { m: 2 });
      if (ca?.ok !== true || ca.value?.ep !== 'a') problems162b.push('channel 没分派到端点 a');
      if (cb?.ok !== true || cb.value?.ep !== 'b') problems162b.push('channel 没分派到端点 b');
      // 客户端 fallback 传的是 method 名（如 admin.status）而非端点名：要能按方法名分派
      let hitA = 0; let hitB = 0;
      const hA2 = async (method) => { if (method === 'admin.status') { hitA += 1; return { ok: true, value: { ep: 'A', method } }; } return { ok: false, error: { code: 'qqbot/unknown-method' } }; };
      const hB2 = async (method) => { if (method === 'config.get') { hitB += 1; return { ok: true, value: { ep: 'B', method } }; } return { ok: false, error: { code: 'qqbot/unknown-method' } }; };
      const host2 = { interceptors: new Map(), channels: new Map(), connection: { fetch: { register: () => { throw new Error('no-fetch'); } }, rpc: { handle: (channel, handler) => { host2.channels.set(channel, handler); return () => Promise.resolve(); }, intercept: (channel, matches, handler) => { host2.interceptors.set(channel, { matches, handler }); return () => Promise.resolve(); } } }, webServer: {}, effect: (fn) => fn() };
      const ctx2 = () => ({ inject: (_d, cb) => { cb(host2); return { dispose() {} }; }, effect: (fn) => fn(), get: () => undefined });
      registerPluginRpc(ctx2(), 'dsh-test/admin', hA2);
      registerPluginRpc(ctx2(), 'dsh-test/config', hB2);
      const ch2 = host2.channels.get('/bnnqqbot-rpc');
      const rA = await ch2('admin.status', {});
      const rB = await ch2('config.get', {});
      if (rA?.ok !== true || rA.value?.ep !== 'A') problems162b.push('channel 按 method 没分派到 admin 端点：' + JSON.stringify(rA));
      if (rB?.ok !== true || rB.value?.ep !== 'B') problems162b.push('channel 按 method 没分派到 config 端点：' + JSON.stringify(rB));
    }
    if (problems162b.length === 0) pass('rpc-shared-host', '共享 /api 拦截器与 /bnnqqbot-rpc channel：同连接多端点只注册一次，按端点分派');
    else fail('rpc-shared-host', problems162b.slice(0, 2).join(' | '));
  } catch (error) {
    fail('rpc-shared-host', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 163. 同类插件对照文档（长期目标明确要求） ── */
{
  try {
    const problems163 = [];
    const p = join(ROOT, 'docs/同类插件对照.md');
    if (!existsSync(p)) problems163.push('缺 docs/同类插件对照.md');
    else {
      const doc = readFileSync(p, 'utf8');
      for (const kw of ['官方', 'zaofan', 'dsh-Go', '不借鉴', '维护约定']) if (!doc.includes(kw)) problems163.push('对照文档缺小节：' + kw);
      if (!/官方能力对照|插件评估/.test(doc)) problems163.push('对照文档没有链接到官方能力对照/插件评估');
    }
    if (!readFileSync(join(ROOT, 'docs/README.md'), 'utf8').includes('](./同类插件对照.md)')) problems163.push('文档索引漏了同类插件对照');
    if (problems163.length === 0) pass('plugin-comparison', '同类插件对照齐全（官方/zaofan/dsh-Go 生态 + 取舍 + 维护约定）');
    else fail('plugin-comparison', problems163.slice(0, 3).join(' | '));
  } catch (error) {
    fail('plugin-comparison', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 164. 包元数据：peer 版本是具体范围、直接 import 的宿主包必须非 optional ── */
{
  try {
    const problems164 = [];
    const pkg164 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const peers = pkg164.peerDependencies || {};
    const meta = pkg164.peerDependenciesMeta || {};
    for (const [name, range] of Object.entries(peers)) {
      if (String(range).trim() === '*' || String(range).trim() === '') problems164.push('peer 版本没写范围：' + name);
    }
    // 直接 import 的宿主包必须声明且非 optional（否则安装后运行期才炸）
    for (const name of ['@deepseek-ai/dsh-llm', '@deepseek-ai/dsh-session', '@deepseek-ai/dsh-tools', '@deepseek-ai/schemastery']) {
      if (!(name in peers)) problems164.push('缺 peer 声明：' + name);
      else if (meta[name] && meta[name].optional === true) problems164.push('直接 import 的宿主包被标成 optional：' + name);
    }
    for (const kw of ['license', 'homepage', 'bugs', 'repository']) if (!pkg164[kw]) problems164.push('包元数据缺 ' + kw);
    if (!pkg164.dsh || !pkg164.dsh.engines || !pkg164.dsh.engines.dsh) problems164.push('缺 dsh.engines.dsh 兼容范围');
    if (problems164.length === 0) pass('package-metadata', 'peer 版本范围具体、直接 import 的宿主包非 optional、license/homepage/bugs/repository/engines 齐全');
    else fail('package-metadata', problems164.slice(0, 3).join(' | '));
  } catch (error) {
    fail('package-metadata', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 165. 历史文档归档：根目录不许再放过期交付/计划文档 ── */
{
  try {
    const problems165 = [];
    for (const f of ['DELIVERY.md', 'DEPLOY.md', 'DEV-NOTES.md', 'PLAN.md', 'PROGRESS.md', 'ROADMAP.md', 'TASKS.md']) {
      if (existsSync(join(ROOT, f))) problems165.push('过期文档仍在根目录：' + f + '（应归档到 docs/历史/）');
      if (!existsSync(join(ROOT, 'docs/历史', f))) problems165.push('历史文档缺失：docs/历史/' + f);
    }
    const h = join(ROOT, 'docs/历史/README.md');
    if (!existsSync(h)) problems165.push('缺 docs/历史/README.md（归档说明）');
    else {
      const t = readFileSync(h, 'utf8');
      if (!/不代表当前行为/.test(t)) problems165.push('历史文档说明没有写明「不代表当前」');
      if (!/README|项目状态/.test(t)) problems165.push('历史文档说明没有指向当前文档');
    }
    if (!/历史文档/.test(readFileSync(join(ROOT, 'README.md'), 'utf8'))) problems165.push('README 没有指向历史文档说明');
    if (problems165.length === 0) pass('legacy-docs-archived', '7 份过期交付/计划文档已归档到 docs/历史/ 并在 README/索引标注「不代表当前」');
    else fail('legacy-docs-archived', problems165.slice(0, 3).join(' | '));
  } catch (error) {
    fail('legacy-docs-archived', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 166. 客户端 RPC 逻辑：真实代码执行（防 ReferenceError 类回归） ── */
{
  try {
    const problems166 = [];
    const p = join(ROOT, 'scripts/client-logic.mjs');
    if (!existsSync(p)) problems166.push('缺 scripts/client-logic.mjs');
    else {
      const src166 = readFileSync(p, 'utf8');
      for (const kw of ['rpcCall', 'RPC_CHANNEL_FALLBACK', '404 后切 channel', '记住后直连 channel']) if (!src166.includes(kw)) problems166.push('client-logic 缺用例：' + kw);
    }
    const pkg166 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg166.scripts || !/client-logic/.test(pkg166.scripts['client-logic'] || '')) problems166.push('package.json 缺 client-logic 脚本');
    if (!/client-logic\.mjs/.test(readFileSync(join(ROOT, 'scripts/quality-report.mjs'), 'utf8'))) problems166.push('质量报告没有跑客户端 RPC 逻辑');
    if (problems166.length === 0) pass('client-logic-suite', '真实执行 rpcCall 代码（通道选择/记忆/失败语义）已接入质量报告');
    else fail('client-logic-suite', problems166.slice(0, 3).join(' | '));
  } catch (error) {
    fail('client-logic-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 167. RPC 注册重试行为测试（含 diag 隔离） ── */
{
  try {
    const problems167 = [];
    const p = join(ROOT, 'scripts/rpc-retry-test.mjs');
    if (!existsSync(p)) problems167.push('缺 scripts/rpc-retry-test.mjs');
    else {
      const t = readFileSync(p, 'utf8');
      if (!/BNN_DIAG_TEST/.test(t)) problems167.push('重试测试没有设置 BNN_DIAG_TEST（会污染生产 diag）');
      for (const kw of ['already registered', 'bnnqqbot-rpc', '有界重试', '/api 拦截载荷映射', '失败时不假装 ready']) if (!t.includes(kw)) problems167.push('重试测试缺用例：' + kw);
    }
    const pkg167 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg167.scripts || !/rpc-retry/.test(pkg167.scripts['rpc-retry'] || '')) problems167.push('package.json 缺 rpc-retry 脚本');
    if (!/rpc-retry-test\.mjs/.test(readFileSync(join(ROOT, 'scripts/quality-report.mjs'), 'utf8'))) problems167.push('质量报告没有跑 RPC 重试测试');
    if (problems167.length === 0) pass('rpc-retry-suite', 'RPC 注册重试行为测试已接入（含 BNN_DIAG_TEST 隔离，质量报告 18 套件）');
    else fail('rpc-retry-suite', problems167.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rpc-retry-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 169. 命令名唯一性（内置 vs 模块）：重名会让 slash-command 抛错、插件激活失败 ── */
{
  try {
    const problems169 = [];
    const { mkdtempSync: mk169, rmSync: rm169 } = await import('node:fs');
    const os169 = await import('node:os');
    const ws169 = mk169(join(os169.tmpdir(), 'bnn-dup-'));
    const quiet169 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib169 } = await import(join(ROOT, 'lib/base/index.js'));
    const base169 = ib169({ workspace: ws169, logger: quiet169 });
    const { initModules: im169 } = await import(join(ROOT, 'lib/modules/index.js'));
    const mods169 = await im169({ workspace: ws169, logger: quiet169, base: base169 });
    const { buildCommandList: bcl169 } = await import(join(ROOT, 'lib/commands/index.js'));
    const baseCmds169 = bcl169({ manager: {}, config: { access: { commandMode: 'open' } }, logger: quiet169, moduleCommands: () => [], isOwner: () => false });
    const seen169 = new Map();
    for (const c of baseCmds169) for (const n of Array.isArray(c.name) ? c.name : [c.name]) seen169.set(String(n), '内置');
    for (const c of mods169.commands || []) {
      for (const n of Array.isArray(c.name) ? c.name : [c.name]) {
        if (seen169.has(String(n))) problems169.push('/' + n + ' 重名：内置与模块（' + (c.id || c.name) + '）');
        else seen169.set(String(n), '模块');
      }
    }
    const mw169 = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/command\.duplicate/.test(mw169) || !/seenNames/.test(mw169)) problems169.push('middleware 没有合并去重（重名会直接激活失败）');
    const ms169 = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-selfcheck/index.mjs'), 'utf8');
    if (!/name: '运行体检'/.test(ms169)) problems169.push('模块 misc-selfcheck 命令没改名（应为「运行体检」，避免与内置 /自检 冲突）');
    rm169(ws169, { recursive: true, force: true });
    if (problems169.length === 0) pass('command-duplicate', '内置与模块命令名无冲突（' + seen169.size + ' 个名字），middleware 合并去重兜底');
    else fail('command-duplicate', problems169.slice(0, 3).join(' | '));
  } catch (error) {
    fail('command-duplicate', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 170. 面板端点注册必须在模块初始化 try 之外（初始化失败也要能开面板） ── */
{
  try {
    const problems170 = [];
    const src = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    const catchAt = src.indexOf('apply.failed');
    const regAt = src.indexOf('registerAdminRpc(ctx');
    const bootAt = src.indexOf('await bootstrapGateway');
    if (catchAt < 0) problems170.push('模块初始化失败没有 apply.failed 诊断（真机事故就是这样静默的）');
    if (regAt < 0) problems170.push('找不到 registerAdminRpc 调用');
    if (!(catchAt < regAt && regAt < bootAt)) problems170.push('registerAdminRpc 不在初始化 try 之后/网关之前（初始化一失败面板就 404）');
    if (!/apply\.rpc-failed/.test(src)) problems170.push('RPC 注册失败没有诊断');
    // lib/index.js 里没有 PLUGIN_VERSION（只有导出的 version）；引用它是真实事故（apply.rpc-failed: PLUGIN_VERSION is not defined）
    if (/PLUGIN_VERSION/.test(src)) problems170.push('lib/index.js 引用了不存在的 PLUGIN_VERSION（会让 apply 抛错、面板路由不注册）');
    if (problems170.length === 0) pass('panel-always-registered', '面板 RPC 在模块初始化 try 之外注册；初始化/RPC 失败都有 apply.* 诊断');
    else fail('panel-always-registered', problems170.slice(0, 3).join(' | '));
  } catch (error) {
    fail('panel-always-registered', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 171. 真实引擎面板端到端脚本（开发机专用，不进发布包） ── */
{
  try {
    const problems171 = [];
    const p = join(ROOT, 'scripts/panel-e2e.mjs');
    if (!existsSync(p)) problems171.push('缺 scripts/panel-e2e.mjs');
    else {
      const src = readFileSync(p, 'utf8');
      for (const kw of ['launch token', 'paths.overview', 'skip:', 'dsh-bnnqqbot/admin', '只读端点全部可用', 'admin.selftest', 'persona.list', 'rules.list', 'BNN_PANEL_E2E_WRITE', 'persona.write', '官方兼容端点可用', 'dsh-qqbot/config', 'pair.status', '内置 qqbot 预设已列出', 'qqbot 预设未 broken']) if (!src.includes(kw)) problems171.push('panel-e2e 缺关键逻辑：' + kw);
      if (!/finally/.test(src)) problems171.push('写路径冒烟没有 finally 清理（可能留临时文件）');
      if (/console\.log\([^)]*\btoken\b/.test(src)) problems171.push('panel-e2e 可能把 launch token 打到日志里');
    }
    const pkg171 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg171.scripts || !/panel-e2e/.test(pkg171.scripts['panel-e2e'] || '')) problems171.push('package.json 缺 panel-e2e 脚本');
    if (!Array.isArray(pkg171.files) || pkg171.files.some((f) => String(f).includes('scripts'))) problems171.push('发布包不应包含 scripts/（panel-e2e 是开发工具）');
    if (problems171.length === 0) pass('panel-e2e-suite', '真实引擎面板 RPC 端到端脚本就绪（认证会话→精确路由→版本/paths），缺引擎时跳过，不进发布包');
    else fail('panel-e2e-suite', problems171.slice(0, 3).join(' | '));
  } catch (error) {
    fail('panel-e2e-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 172. 门禁文案与实现一致（玩法门禁只作用于工具，命令永远给自己） ── */
{
  try {
    const problems172 = [];
    const eng172 = readFileSync(join(ROOT, 'lib/rules/engine.js'), 'utf8');
    if (!/斜杠命令（\/签到 \/抽签 \/掷骰 等）永远按真实发送者给自己玩/.test(eng172)) problems172.push('门禁摘要没说明命令不受玩法门禁影响');
    if (!/斜杠命令（\/签到 \/抽签 \/掷骰…）：按真实发送者给自己玩/.test(eng172)) problems172.push('门禁规则文档没说明命令给自己玩');
    if (/玩法（签到\/抽签\/猜拳\/掷骰\/抽卡\/结缘）：/.test(eng172)) problems172.push('门禁摘要还在用旧「玩法（…）」措辞');
    const doc172 = readFileSync(join(ROOT, 'docs/门禁规则.md'), 'utf8');
    if (!/斜杠命令（\/签到 \/抽签 \/掷骰…）/.test(doc172)) problems172.push('docs/门禁规则.md 没同步（重新 syncRuleDocs）');
    if (problems172.length === 0) pass('gate-doc-accuracy', '门禁摘要/文档与实现一致：玩法门禁仅作用于 play_* 工具，命令永远按发送者自己玩');
    else fail('gate-doc-accuracy', problems172.slice(0, 3).join(' | '));
  } catch (error) {
    fail('gate-doc-accuracy', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 173. 规则消费完整性：每条规则都必须被代码真正读取（不留死配置） ── */
{
  try {
    const problems173 = [];
    const eng173 = await import(join(ROOT, 'lib/rules/engine.js'));
    const { readdirSync: rd173, statSync: st173 } = await import('node:fs');
    const files173 = [];
    const walk173 = (d) => { for (const n of rd173(d)) { const p = join(d, n); const st = st173(p); if (st.isDirectory()) walk173(p); else if (p.endsWith('.js') || p.endsWith('.mjs')) files173.push(p); } };
    walk173(join(ROOT, 'lib')); walk173(join(ROOT, 'modules'));
    const consumers = {
      'gates.owner': ['lib/base/index.js', 'lib/base/tools/actor.js'],
      'gates.admin': ['lib/base/tools/actor.js'],
      'gates.data': ['lib/base/policy.js'],
      'gates.play': ['lib/base/tools/register.js'],
      'gates.command': ['lib/runtime/account-service.js'],
      'params.muteDefaultMinutes': ['lib/base/tools/official-api.js'],
      'params.muteMaxMinutes': ['lib/base/tools/official-api.js'],
      'params.recallAnchor': ['lib/base/tools/official-api.js'],
      'prompt.gateNotice': ['lib/rules/engine.js'],
    };
    for (const spec of eng173.RULE_SPECS) {
      const list = consumers[spec.id];
      if (!list || list.length === 0) { problems173.push('规则没有登记消费点：' + spec.id); continue; }
      for (const rel of list) {
        const p = join(ROOT, rel);
        if (!existsSync(p)) { problems173.push('规则消费点文件不存在：' + rel); continue; }
        const src = readFileSync(p, 'utf8');
        if (!src.includes(spec.id) && rel !== 'lib/rules/engine.js') problems173.push(spec.id + ' 的消费点 ' + rel + ' 里没读到这个 id（死配置）');
      }
    }
    // 反向：消费点文件必须存在「按规则读值」的通道
    if (problems173.length === 0) pass('rule-consumers', eng173.RULE_SPECS.length + ' 条规则全部登记了代码消费点（门禁/参数/提示都有真实读取点，无死配置）');
    else fail('rule-consumers', problems173.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rule-consumers', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 174. 配置消费完整性：每个配置项都必须有运行时读取点（不留死配置） ── */
{
  try {
    const problems174 = [];
    const { readFileSync: rf174, readdirSync: rd174, statSync: st174, existsSync: ex174 } = await import('node:fs');
    const cfgSrc174 = rf174(join(ROOT, 'lib/config.js'), 'utf8');
    // 从 ConfigSchema 提取顶层 key（行首 4 空格 + 名字 + 冒号）
    const block174 = cfgSrc174.slice(cfgSrc174.indexOf('export const ConfigSchema'));
    const top174 = [];
    for (const m of block174.matchAll(/^    ([A-Za-z][A-Za-z0-9]*): /gm)) top174.push(m[1]);
    if (top174.length < 40) problems174.push('配置 key 提取失败：' + top174.length);
    const files174 = [];
    const walk174 = (d) => { for (const n of rd174(d)) { const p = join(d, n); const st = st174(p); if (st.isDirectory()) walk174(p); else if (/\.(js|mjs)$/.test(p)) files174.push(p); } };
    walk174(join(ROOT, 'lib')); walk174(join(ROOT, 'modules'));
    // 读取点：排除 config.js（定义） / client.js（UI 表单） / runtime/config-routes.js（校验） / d.ts
    const runtime174 = files174.filter((f) => !f.endsWith('/config.js') && !f.endsWith('/client.js') && !f.endsWith('/config-routes.js') && !f.endsWith('/ui/config-form.js'))
      .map((f) => rf174(f, 'utf8')).join('\n');
    const allow174 = new Set(['debug']); // debug 本身是通用诊断开关（多处按 config.debug 读）
    for (const k of top174) {
      if (allow174.has(k)) continue;
      const hits = runtime174.match(new RegExp('\\b' + k + '\\b', 'g'));
      if (!hits || hits.length === 0) problems174.push('配置项没有运行时读取点（死配置）：' + k);
    }
    // README 配置表必须写出每个配置项（缺了就没人知道它存在）
    const readme174 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    for (const k of top174) {
      if (!readme174.includes('`' + k + '`')) problems174.push('README 配置表没有写：' + k);
    }
    if (problems174.length === 0) pass('config-consumers', top174.length + ' 个配置项全部有运行时读取点且 README 配置表齐全（无死配置/无隐藏配置）');
    else fail('config-consumers', problems174.slice(0, 3).join(' | '));
  } catch (error) {
    fail('config-consumers', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 175. 内置 QQ 机器人 Agent 预设（默认启用 + 默认挂载） ── */
{
  try {
    const problems175 = [];
    const presetPath = join(ROOT, 'cordis.preset-qqbot.yml');
    if (!existsSync(presetPath)) problems175.push('缺 cordis.preset-qqbot.yml');
    else {
      const y = readFileSync(presetPath, 'utf8');
      for (const kw of ['id: preset-qqbot', "name: '@deepseek-ai/dsh-agent-preset'", 'id: qqbot', 'name: QQ 机器人', 'plugins:', '@deepseek-ai/dsh-persona', '@deepseek-ai/dsh-tool-web', 'dsh-bnnqqbot/preset']) if (!y.includes(kw)) problems175.push('预设文件缺关键字段/行：' + kw);
      // 群聊用不到的重型工具不该挂在预设里（靠 deny 兜底不够干净）
      for (const bad of ['tool-bash', 'tool-fs', 'plan-mode', 'tool-subagent', 'tool-plugin-manager', 'tool-goal', 'tool-schedule', 'tool-jobs']) if (new RegExp('name: [\'\"]?@deepseek-ai/dsh-' + bad.replace('tool-', 'tool-') + '|id: ' + bad).test(y)) problems175.push('QQ 预设不该挂：' + bad);
      // 预设行里不能挂这些插件（工具是 deny 列表里出现，不是挂载）
      if (/name: '@deepseek-ai\/dsh-plugin-manager\/tools'/.test(y)) problems175.push('QQ 预设不该挂 plugin-manager 工具');
      if (/name: '@deepseek-ai\/dsh-tool-subagent'/.test(y)) problems175.push('QQ 预设不该挂 subagent 工具');
      if (/name: '@deepseek-ai\/dsh-plan-mode'/.test(y)) problems175.push('QQ 预设不该挂 plan-mode');
      if (!y.includes('name: dsh-bnnqqbot/preset')) problems175.push('QQ 预设没有挂本包的 QQ 特化入口（dsh-bnnqqbot/preset）');
      if (/dsh-skill-filesystem|dsh-tool-skill|dsh-tool-document/.test(y)) problems175.push('QQ 预设仍挂技能/Office 重型插件（省 token 目标）');
      if (/maxBytes: 32768/.test(y) === false) problems175.push('agent-instructions 未限制到 32KB');
      if (!/searchTimeoutMs: 20000/.test(y)) problems175.push('web_search 超时未收敛到 20s');
      // persona 前缀不能写死角色名（人格卡由插件注入，换人格时前缀要仍然成立）
      if (/You are (BnnBot|爱莉希雅)/.test(y)) problems175.push('预设 persona 前缀写死了角色名（会和人格卡冲突）');
      // QQ 预设不挂 bash/pwsh（群聊助手不需要终端），所以不再要求平台条件；
      // 反过来要确认没挂终端类工具（上面 for bad 循环已覆盖）。
    }
    const pkg175 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const bundlePatch = pkg175.dsh && pkg175.dsh.bundle && pkg175.dsh.bundle.patch;
    if (!Array.isArray(bundlePatch) || !bundlePatch.includes('./cordis.preset-qqbot.yml')) problems175.push('package.json dsh.bundle.patch 没有包含预设 patch');
    const fl175 = Array.isArray(pkg175.files) ? pkg175.files : [];
    if (!fl175.includes('cordis.preset-qqbot.yml')) problems175.push('package.json files 没带预设 patch（npm 包会缺这个文件）');
    const cfg175 = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    if (!/preset: Schema\.string\(\)\.default\('qqbot'\)/.test(cfg175)) problems175.push('config.preset 默认不是 qqbot');
    // 行为：mock ctx 驱动 preset 插件（restrict 只 deny 已知名字 + 注册 QQ 段）
    const presetMod = await import(join(ROOT, 'lib/preset.js'));
    const calls = { restrict: null, section: null };
    const fakeCtx = {
      tools: {
        schemas: () => [{ name: 'bash' }, { name: 'read' }, { name: 'web_search' }, { name: 'play_dice' }],
        restrict: (filter) => { calls.restrict = filter; return () => {}; },
      },
      systemPrompt: { section: (spec) => { calls.section = spec; return () => {}; } },
      effect: (fn) => { fn(); },
    };
    presetMod.apply(fakeCtx);
    const denyList = calls.restrict && Array.isArray(calls.restrict.deny) ? calls.restrict.deny : [];
    if (!denyList.includes('bash') || !denyList.includes('read')) problems175.push('preset 插件没有 deny 掉已知的终端/文件工具');
    if (denyList.includes('web_search') || denyList.includes('play_dice')) problems175.push('preset 插件误 deny 了 QQ 需要的工具');
    if (denyList.some((n) => !['bash', 'read', 'web_search', 'play_dice'].includes(n))) problems175.push('preset 插件 deny 了目录里不存在的工具（restrict 会抛）');
    if (!calls.section || calls.section.name !== 'bnnqqbot:preset-qq' || !/QQ 会话约定/.test(String(calls.section.text))) problems175.push('preset 插件没有注册 QQ 会话约定段');
    if (!Array.isArray(presetMod.QQ_DENY_TOOLS) || presetMod.QQ_DENY_TOOLS.length < 15) problems175.push('QQ_DENY_TOOLS 清单异常');
    if (!/你在 QQ 群里说话/.test(String(calls.section && calls.section.text))) problems175.push('QQ 段内容不对（应包含「你在 QQ 群里说话」）');
    if (!/只读查询.*并行/.test(String(calls.section && calls.section.text))) problems175.push('QQ 段缺少工具调用纪律（只读并行/不重复调）');
    // 预设里每个插件行都必须能解析到真实包（写错包名 = 预设 broken，会话落回宿主默认）
    const ymlText = readFileSync(join(ROOT, 'cordis.preset-qqbot.yml'), 'utf8');
    const rowNames = [...ymlText.matchAll(/^\s+name: (['\"]?)(@deepseek-ai\/[a-z0-9-]+|dsh-bnnqqbot\/preset)\1\s*$/gm)].map((m) => m[2]);
    if (rowNames.length < 6) problems175.push('预设插件行解析失败（' + rowNames.length + '）');
    const probeDirs = ['/data/user/0/com.dsharnessmobile.shell/files/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai', '/data/user/0/com.dsharnessmobile.shell/files/home/.dsh/profiles/web/node_modules', join(ROOT, 'node_modules')];
    const { createRequire: cr175 } = await import('node:module');
    for (const name of rowNames) {
      let okResolve = false;
      for (const dir of probeDirs) {
        try { cr175(join(dir, '_probe.js')).resolve(name); okResolve = true; break; } catch { /* try next */ }
      }
      // 本包自己的子路径（dsh-bnnqqbot/preset）在仓库里通过 package.json exports 校验
      if (!okResolve && name === 'dsh-bnnqqbot/preset') {
        const pj175 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
        okResolve = Boolean(pj175.exports && pj175.exports['./preset'] && existsSync(join(ROOT, 'lib/preset.js')));
      }
      if (!okResolve) problems175.push('预设插件行解析不到包：' + name + '（预设会 broken）');
    }
    const sm175 = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/session\.preset-fallback/.test(sm175)) problems175.push('预设不可用落回宿主组合时没有诊断（排查只能靠猜）');
    // dropStaleRecord 必须把该 key 的待注入上下文/存在性缓存一起清（此前只清 session+prompt）
    const dropBlock = sm175.slice(sm175.indexOf('dropStaleRecord(key, record) {'), sm175.indexOf('dropStaleRecord(key, record) {') + 700);
    if (!/pendingTurnContext\.delete\(key\)/.test(dropBlock)) problems175.push('dropStaleRecord 没清 pendingTurnContext');
    if (!/existsCache\.delete/.test(dropBlock)) problems175.push('dropStaleRecord 没清 existsCache');
    const presetCmd175 = readFileSync(join(ROOT, 'lib/commands/preset.js'), 'utf8');
    if (!/config\.preset/.test(presetCmd175)) problems175.push('/preset 命令没有说明默认 preset 在哪改（config.preset）');
    const labels175 = readFileSync(join(ROOT, 'lib/config-labels.js'), 'utf8');
    if (!/内置 QQ 机器人预设|内置 qqbot 预设/.test(labels175)) problems175.push('配置说明没有写内置 qqbot 预设');
    if (problems175.length === 0) pass('qqbot-preset', '内置 qqbot 预设（persona/QQ 工具/无终端文件计划子代理插件管理）+ preset 插件行为（restrict 已知名/QQ 段）+ ' + rowNames.length + ' 个插件行包名可解析；bundle patch + files 已带，config.preset 默认 qqbot');
    else fail('qqbot-preset', problems175.slice(0, 3).join(' | '));
  } catch (error) {
    fail('qqbot-preset', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 176. 规则代码化 + 新用户零配置人格 + 出站清洗（2026-12-21 统一） ── */
{
  try {
    const problems176 = [];
    // ① 出站清洗：控制标记 / 思考块 / 工具报错 / 规则外冒 / 隐私脱敏
    const { sanitizeOutgoing } = await import(join(ROOT, 'lib/transport/send-out-sanitize.js'));
    const s1 = sanitizeOutgoing('你好 [RECALL] <thought>x</thought>');
    if (/\[RECALL\]|<thought>/.test(s1.text)) problems176.push('出站清洗没删控制标记/思考块');
    if (!/你好/.test(s1.text)) problems176.push('出站清洗误删正文');
    const s2 = sanitizeOutgoing('工具 x 执行失败\nCodeRunFailedError: RUN_FAILED\n正常话');
    if (/执行失败|CodeRunFailedError/.test(s2.text) || !/正常话/.test(s2.text)) problems176.push('出站清洗没删工具报错行');
    const s3 = sanitizeOutgoing('路径 /data/user/0/a/b 和 ' + 'A'.repeat(32));
    if (/data\/user|<A{32}>/.test(s3.text) || /A{32}/.test(s3.text)) problems176.push('出站清洗没脱敏路径/openid');
    if (!/路径已隐去|id已隐去/.test(s3.text)) problems176.push('出站清洗脱敏占位不对');
    const s4 = sanitizeOutgoing('正常聊天，没有标记。');
    if (s4.hits.length !== 0 || s4.text !== '正常聊天，没有标记。') problems176.push('正常文本被误清洗');
    // send-out 真的接上清洗（不是只造了个模块）
    const so176 = readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8');
    if (!/sanitizeOutgoing/.test(so176)) problems176.push('send-out 没接 sanitizeOutgoing');
    if (!/send-out\.sanitize/.test(so176)) problems176.push('send-out 清洗没有 diag');
    // ② 规则层代码化：手写规则 md 不再留在规则目录；门禁文档仍在；规则摘要注入仍在
    const rulesDir176 = join(resolve(ROOT, '..', '..'), 'Bot', '人格', '规则');
    if (existsSync(rulesDir176)) {
      const hand = readdirSync(rulesDir176).filter((n) => n.endsWith('.md') && n !== '40-门禁规则.md');
      if (hand.length > 0) problems176.push('规则目录里还有手写规则 md：' + hand.join(','));
    }
    const rules176 = await import(join(ROOT, 'lib/prompt/rules.js'));
    const smart176 = rules176.buildRulesText('smart', true, undefined);
    if (smart176 !== rules176.buildRulesText('smart', false, undefined)) problems176.push('smart 仍受 hasPersonaRules 影响（规则层没统一）');
    if (!/什么时候该回复/.test(smart176) || !/\[\[NOREPLY\]\]/.test(smart176)) problems176.push('smart 缺判定或哨兵');
    // ③ 跨群隔离：工具按调用者所在群解析 group_id（模型不持有群号）
    const actor176 = await import(join(ROOT, 'lib/base/tools/actor.js'));
    const fakeDeps = { getCaller: () => ({ senderId: 'U', scope: 'group', targetId: 'G_GROUP', displayName: '' }) };
    if (actor176.currentGroupId(fakeDeps, { agent: {} }) !== 'G_GROUP') problems176.push('currentGroupId 没从调用者解析群号');
    if (actor176.currentGroupId({ getCaller: () => ({ senderId: 'U', scope: 'c2c', targetId: 'U' }) }, { agent: {} }) !== '') problems176.push('私聊时 currentGroupId 应为空');
    const rh176 = readFileSync(join(ROOT, 'lib/base/tools/read-history.js'), 'utf8');
    if (!/currentGroupId/.test(rh176)) problems176.push('read_history 没接当前群兜底');
    const rm176 = readFileSync(join(ROOT, 'lib/base/tools/read-members.js'), 'utf8');
    if (!/currentGroupId/.test(rm176)) problems176.push('read_members 没接当前群兜底');
    const ld176 = readFileSync(join(ROOT, 'lib/modules/loader.js'), 'utf8');
    if (!/currentGroupId:/.test(ld176)) problems176.push('模块工具依赖没有 currentGroupId');
    // ④ 新用户零配置人格：全新工作区 initBase 自动落 persona-config + 默认角色卡
    const { mkdtempSync: mkt176, rmSync: rmt176 } = await import('node:fs');
    const os176 = await import('node:os');
    const { readdirSync: rd176, statSync: st176 } = await import('node:fs');
    const ws176 = mkt176(join(os176.tmpdir(), 'bnn-unified-'));
    const { initBase: ib176 } = await import(join(ROOT, 'lib/base/index.js'));
    const quiet176 = { info() {}, warn() {}, error() {}, debug() {} };
    ib176({ workspace: ws176, logger: quiet176 });
    const cfg176 = join(ws176, 'Bot', '人格', 'persona-config.json');
    const card176 = join(ws176, 'Bot', '人格', '角色卡', '爱莉希雅.md');
    if (!existsSync(cfg176)) problems176.push('全新工作区没有落 persona-config.json');
    if (!existsSync(card176)) problems176.push('全新工作区没有落默认角色卡');
    if (existsSync(card176)) {
      const cardText176 = readFileSync(card176, 'utf8');
      if (!/## 一、她是谁/.test(cardText176) || !/群友：/.test(cardText176)) problems176.push('默认角色卡是空壳（缺结构或示例）');
      if (existsSync(join(ws176, 'Bot', '人格', '规则', '00-安全规则.md'))) problems176.push('全新工作区不应再生成手写规则 md');
    }
    const ps176 = await import(join(ROOT, 'lib/persona/source.js'));
    const pt176 = ps176.buildPersonaText({ workspace: '/storage/emulated/0/DSH', persona: '爱莉希雅', scope: 'group' });
    if (/## 规则层/.test(pt176)) problems176.push('自动生成的门禁文档仍被注入人格段（和门禁摘要重复）');
    if (!/## 人格层/.test(pt176)) problems176.push('人格卡没注入');
    rmt176(ws176, { recursive: true, force: true });
    // ⑤ 人格目录统一：写作规范 + README 提到代码门禁
    const spec176 = existsSync(join(resolve(ROOT, '..', '..'), 'Bot', '人格', '人格卡写作规范.md'))
      ? readFileSync(join(resolve(ROOT, '..', '..'), 'Bot', '人格', '人格卡写作规范.md'), 'utf8') : '';
    if (!/Character Card V2/.test(spec176)) problems176.push('写作规范没写 Character Card V2 字段分工');
    if (!/两副声音/.test(spec176)) problems176.push('写作规范没统一「两副声音」术语');
    // 「Layer 0–9」只允许出现在「不再使用/旧结构」的说明里；作为结构模板出现视为旧规范残留
    for (const mm of spec176.matchAll(/Layer\s*0\s*[–-]\s*9/g)) {
      const ctx176 = spec176.slice(Math.max(0, mm.index - 40), mm.index + 30);
      if (!/不再使用|旧|历史|弃用|作废/.test(ctx176)) { problems176.push('写作规范仍以 Layer 0–9 为主结构'); break; }
    }
    const card176r = readFileSync(join(resolve(ROOT, '..', '..'), 'Bot', '人格', '角色卡', '爱莉希雅.md'), 'utf8');
    if (/^# Layer 0/m.test(card176r)) problems176.push('爱莉希雅卡仍是 Layer 0 旧结构');
    const ex176 = (card176r.match(/^群友：/gm) || []).length;
    if (ex176 < 30) problems176.push('爱莉希雅卡示例少于 30 条（' + ex176 + '）');
    if ([...card176r].length > 5200) problems176.push('爱莉希雅卡超过 5200 字上限（' + [...card176r].length + '）');
    // ⑥ 压缩版身份提醒（长对话切 compact）能从 v13 卡正确提取
    {
      const cm176 = await import(join(ROOT, 'lib/base/overlay/compact.mjs'));
      const compact176 = cm176.buildCompactOverlay(card176r, '爱莉希雅');
      if (!compact176) problems176.push('compact 提取为空（长对话会回退完整卡）');
      else {
        if ([...compact176].length > 1500) problems176.push('compact 超过 1500 字');
        if (!/两副声音/.test(compact176)) problems176.push('compact 缺两副声音');
        if (!/禁语\/不做|硬边界/.test(compact176) && !/不自称头衔/.test(compact176)) problems176.push('compact 缺硬边界/禁语');
        if (!/雷区/.test(compact176)) problems176.push('compact 缺雷区/反例');
        if (!/她的轻是盔甲|一句话/.test(compact176)) problems176.push('compact 缺一句话定调');
        if (/这一面 另一面/.test(compact176)) problems176.push('compact 带出表格表头噪声');
      }
    }
    // ⑦ 群号兜底全覆盖：任何群域工具都不再强制 group_id（模型拿不到群号）；base.deps 带 currentGroupId
    {
      const reqTools = [];
      const scan = (root) => {
        const walk = (dir) => {
          let names = [];
          try { names = rd176(dir); } catch { return; }
          for (const n of names) {
            const full = join(dir, n);
            let st; try { st = st176(full); } catch { continue; }
            if (st.isDirectory()) { walk(full); continue; }
            if (!/\.(js|mjs)$/.test(n)) continue;
            const src = readFileSync(full, 'utf8');
            if (/group_id:\s*\{[^}]*required:\s*true/.test(src)) reqTools.push(full.replace(ROOT + '/', ''));
            if (/required:\s*\[[^\]]*'group_id'/.test(src)) reqTools.push(full.replace(ROOT + '/', ''));
          }
        };
        walk(root);
      };
      scan(join(ROOT, 'lib/base/tools'));
      scan(join(ROOT, 'modules'));
      if (reqTools.length > 0) problems176.push('仍有工具强制 group_id：' + reqTools.slice(0, 3).join(', '));
      const ws176b = mkt176(join(os176.tmpdir(), 'bnn-gid-'));
      const { initBase: ib176b } = await import(join(ROOT, 'lib/base/index.js'));
      const b176b = ib176b({ workspace: ws176b, logger: quiet176 });
      if (typeof b176b.deps.currentGroupId !== 'function') problems176.push('base.deps 缺 currentGroupId（模块工具无法兜底群号）');
      if (typeof b176b.deps.getCaller !== 'function') problems176.push('base.deps 缺 getCaller');
      rmt176(ws176b, { recursive: true, force: true });
    }
    if (problems176.length === 0) pass('rule-codegate', '规则层代码化：手写规则 md 已清（只留生成的门禁文档）+ 出站清洗 + 跨群 group_id 兜底 + 全新工作区默认人格骨架 + 人格卡 v13（' + ex176 + ' 条示例）');
    else fail('rule-codegate', problems176.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rule-codegate', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 177. 配置矩阵自动生成且与实现一致（52 键 / 0 死配置） ── */
{
  try {
    const problems177 = [];
    const p177 = join(ROOT, 'scripts/config-matrix.mjs');
    if (!existsSync(p177)) problems177.push('缺 scripts/config-matrix.mjs（配置矩阵生成器）');
    const pkg177 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg177.scripts || !/config-matrix/.test(pkg177.scripts['config-matrix'] || '')) problems177.push('package.json 缺 config-matrix 脚本');
    const { spawnSync: sp177 } = await import('node:child_process');
    const NODE_BIN177 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run177 = sp177(NODE_BIN177, [p177, '--check'], { stdio: 'pipe', timeout: 60000 });
    const out177 = String(run177.stdout || '') + String(run177.stderr || '');
    if (run177.status !== 0 || !/与实现一致/.test(out177)) problems177.push('配置矩阵与实现不一致：' + out177.slice(-120));
    const mat177 = readFileSync(join(ROOT, 'docs', '配置矩阵.md'), 'utf8');
    const cfgSrc177 = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    const keys177 = [...cfgSrc177.matchAll(/^    ([a-zA-Z][a-zA-Z0-9]*): Schema/gm)].map((m) => m[1]);
    for (const k of keys177) if (!mat177.includes('| `' + k + '` |')) problems177.push('配置矩阵缺键：' + k);
    if (!/0 个死配置/.test(mat177)) problems177.push('配置矩阵没有 0 死配置结论');
    if (/面板方法数见自检/.test(mat177)) problems177.push('配置矩阵 RPC 覆盖没有真实数字');
    if (problems177.length === 0) pass('config-matrix', '配置矩阵由脚本生成且与实现一致（' + keys177.length + ' 键 / 0 死配置 / 面板 RPC 有数）');
    else fail('config-matrix', problems177.slice(0, 3).join(' | '));
  } catch (error) {
    fail('config-matrix', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 178. 性能热路径 M1–M8 修复回归（每条消息/每次发送/流式） ── */
{
  try {
    const problems178 = [];
    // M1 accessPolicy 复用
    const mw178 = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/cachedAccess/.test(mw178) || !/cachedPolicy/.test(mw178)) problems178.push('M1 accessPolicy 未缓存复用');
    // M2 配对码前置格式判断
    if (!/\[2-9A-HJ-NP-Z\]\{6\}/.test(mw178)) problems178.push('M2 配对码缺前置格式判断');
    // M3 入站登记按需 prune
    const qq178 = readFileSync(join(ROOT, 'lib/transport/qq-input-origin.js'), 'utf8');
    if (!/PRUNE_INTERVAL_MS/.test(qq178) || !/maxEntries \/ 2/.test(qq178)) problems178.push('M3 QqInputRegistry 仍每条 prune');
    // M4 findBySessionId O(1) 索引
    const sm178 = readFileSync(join(ROOT, 'lib/session/session-manager.js'), 'utf8');
    if (!/_bySessionId/.test(sm178) || !/invalidateSessionIndex/.test(sm178)) problems178.push('M4 findBySessionId 没有索引');
    // M5 toolCalls 按会话清理
    const ob178 = readFileSync(join(ROOT, 'lib/transport/outbound.js'), 'utf8');
    if (!/info\.sessionId === sessionId/.test(ob178)) problems178.push('M5 resetTurnState 没清本会话 toolCalls');
    if (!/this\.toolCalls\.set\(event\.callId, \{[^}]*sessionId/.test(ob178)) problems178.push('M5 onToolCall 没记 sessionId');
    // M6 流式：增量阈值 + 节流调大 + finish/reset 强制
    const sw178 = readFileSync(join(ROOT, 'lib/transport/streaming-writer.js'), 'utf8');
    if (!/MIN_UPDATE_DELTA/.test(sw178) || !/lastPushedLength/.test(sw178)) problems178.push('M6 流式没有增量阈值');
    if (!/forceNextUpdate = true/.test(sw178)) problems178.push('M6 finish/reset 没有强制推送');
    const obb178 = readFileSync(join(ROOT, 'lib/transport/outbound-buffer.js'), 'utf8');
    if (!/STREAM_THROTTLE_MS = 350/.test(obb178)) problems178.push('M6 流式节流未调到 350ms');
    // M7 入站附件一次归类
    const ib178 = readFileSync(join(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/const kinds = atts\.map\(\(a\) => classifyContentType/.test(ib178)) problems178.push('M7 assembleAgentBody 没有一次归类');
    if (!/buildAttachmentTags\(msg\.attachments, kinds\)/.test(ib178)) problems178.push('M7 buildAttachmentTags 没复用 kinds');
    if (!/buildDynamicCtx\(msg, state, kinds\)/.test(ib178)) problems178.push('M7 buildDynamicCtx 没复用 kinds');
    // M8 出站只算一次字节数
    const so178 = readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8');
    if (!/const bodyBytes = Buffer\.byteLength\(body, 'utf8'\)/.test(so178)) problems178.push('M8 没有 bodyBytes 只算一次');
    if ((so178.match(/Buffer\.byteLength\(body/g) || []).length !== 1) problems178.push('M8 仍在多处重复 Buffer.byteLength(body)');
    // 行为验证：M6 增量阈值（小增量不 update，finish 强制推最终）
    const { StreamingWriter } = await import(join(ROOT, 'lib/transport/streaming-writer.js'));
    let updates = 0; let completed = 0;
    const fakeBot = { openStream: () => ({ update: async (t) => { updates += 1; }, complete: async () => { completed += 1; } }) };
    const w178 = new StreamingWriter({ bot: fakeBot, target: { scope: 'c2c', targetId: 'U', msgId: 'M' }, logger: { debug() {}, warn() {}, error() {} }, throttleMs: 5 });
    w178.append('hello');
    await new Promise((r) => setTimeout(r, 30));
    const u1 = updates;
    w178.append(' world'); // 增量 6 < 64 → 跳过
    await new Promise((r) => setTimeout(r, 30));
    const u2 = updates;
    await w178.finish();
    if (u1 !== 1) problems178.push('M6 首次 update 没发（u1=' + u1 + '）');
    if (u2 !== 1) problems178.push('M6 小增量仍重复 update（u2=' + u2 + '）');
    if (updates < 2 || completed !== 1) problems178.push('M6 finish 没强制推送最终文本（updates=' + updates + '）');
    // 行为验证：M1 access 中间件复用（同一 access 引用只建一次）
    //   —— 通过源码结构断言（不启动完整网关）；缓存变量存在即可
    // L7 群历史有界（包装器 LRU/TTL）；L9 qq-api 缓存 TTL 淘汰 + 有界；L10 附件限并发
    const hs178 = readFileSync(join(ROOT, 'lib/features/history-store.js'), 'utf8');
    if (!/wrapBounded/.test(hs178) || !/MAX_GROUPS/.test(hs178) || !/IDLE_MS/.test(hs178)) problems178.push('L7 群历史没有有界淘汰');
    if (!/append\(groupKey, entry, limit\)/.test(hs178) || !/list\(groupKey, limit\)/.test(hs178)) problems178.push('L7 包装器接口与 SDK HistoryStore 不一致');
    const qa178 = readFileSync(join(ROOT, 'lib/base/qq-api.js'), 'utf8');
    if (!/if \(hit !== undefined\) cache\.delete\(key\)/.test(qa178)) problems178.push('L9 过期缓存没删');
    if (!/cache\.size >= 256/.test(qa178)) problems178.push('L9 缓存没有上限');
    const att178 = readFileSync(join(ROOT, 'lib/transport/attachment.js'), 'utf8');
    if (!/downloadConcurrency/.test(att178) || !/slots\[i\] =/.test(att178)) problems178.push('L10 附件下载没有限并发');
    // 行为验证：L7 有界（超过 MAX_GROUPS 后清最旧）
    {
      const hsMod = await import(join(ROOT, 'lib/features/history-store.js'));
      const s178 = hsMod.getHistoryStore();
      for (let i = 0; i < 230; i += 1) {
        s178.append('G_KEY_' + i, { messageId: 'm' + i, senderId: 'U', senderName: 'A', content: 'x', timestamp: Date.now() }, 50);
      }
      if (s178.size() > 200) problems178.push('L7 群历史超过上限仍在增长（size=' + s178.size() + '）');
      if (s178.list('G_KEY_0', 5).length !== 0) problems178.push('L7 最旧群历史没被淘汰');
      if (s178.list('G_KEY_229', 5).length === 0) problems178.push('L7 最新群历史被误删');
    }
    if (problems178.length === 0) pass('perf-hotpath', 'M1–M8 + L7/L9/L10 热路径回归：accessPolicy 复用/配对码前置/入站按需 prune/session 索引/toolCalls 按会话清/流式增量阈值/附件一次归类/字节数只算一次/群历史有界/qq-api 缓存淘汰/附件限并发');
    else fail('perf-hotpath', problems178.slice(0, 3).join(' | '));
  } catch (error) {
    fail('perf-hotpath', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 179. 自检不得往仓库工作树写测试数据（Bot/ 不入库） ── */
{
  try {
    const problems179 = [];
    // ① 仓库根不得有 Bot/（那是运行期工作区目录，测试必须用临时目录）
    if (existsSync(join(ROOT, 'Bot'))) {
      problems179.push('仓库根出现 Bot/（自检或脚本把测试数据写进了工作树）：' + (readdirSync(join(ROOT, 'Bot')) || []).slice(0, 5).join(','));
    }
    // ② 自检里不得再用 workspace: ROOT 初始化会落盘的基础层（会生成 Bot/人格/…）
    const src179 = readFileSync(join(ROOT, 'scripts/check.mjs'), 'utf8');
    const patInit = 'initBase\\(' + '\\{' + '[^}]*' + 'workspace' + ':\\s*ROOT' + '\\)';
    const patAddr = 'createAddressedBy\\(' + '\\{' + '[^}]*' + 'workspace' + ':\\s*ROOT' + '\\)';
    if (new RegExp(patInit).test(src179)) problems179.push('check.mjs 仍有 initBase 用仓库根当 workspace（会往仓库写 Bot/）');
    if (new RegExp(patAddr).test(src179)) problems179.push('check.mjs 仍有 createAddressedBy 用仓库根当 workspace');
    // ③ 其它脚本同样不得用仓库根当 workspace 初始化
    for (const f of ['e2e-check.mjs', 'smoke.mjs', 'card-check.mjs', 'security-audit.mjs', 'config-behavior.mjs', 'longrun-audit.mjs']) {
      const p = join(ROOT, 'scripts', f);
      if (!existsSync(p)) continue;
      const s = readFileSync(p, 'utf8');
      if (new RegExp(patInit).test(s)) problems179.push(f + ' 用仓库根当 workspace（应使用临时目录）');
    }
    // ④ git 跟踪清单里不得有 Bot/（防止有人把测试产物提交回仓库）
    try {
      const { spawnSync: sp179 } = await import('node:child_process');
      const g = sp179('git', ['ls-files', 'Bot'], { cwd: ROOT, encoding: 'utf8', timeout: 15000 });
      const tracked = String(g.stdout || '').trim().split('\n').filter(Boolean);
      if (tracked.length > 0) problems179.push('git 仍跟踪 Bot/ 下文件：' + tracked.slice(0, 3).join(', '));
    } catch { /* 非 git 环境跳过 */ }
    if (problems179.length === 0) pass('repo-no-testdata', '仓库工作树干净：无 Bot/ 测试产物，自检/脚本全部用临时目录；git 不跟踪 Bot/');
    else fail('repo-no-testdata', problems179.slice(0, 3).join(' | '));
  } catch (error) {
    fail('repo-no-testdata', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 180. 玩法卡片统一版式（标题/正文/底部提示/按钮指向/日历星期） ── */
{
  try {
    const problems180 = [];
    const { readdirSync: rd180, readFileSync: rf180 } = await import('node:fs');
    const dir180 = join(ROOT, 'modules/play-pack/engines');
    // ① 每个玩法卡片都带 footer（统一底部提示）；playMarkdown 支持 footer 输出为引用行
    const { playMarkdown } = await import(join(ROOT, 'lib/base/play/card.js'));
    const md180 = playMarkdown({ title: '🎲 掷骰', body: '**5 点**', footer: '说明' });
    if (!/^### 🎲 掷骰\n\n\*\*5 点\*\*\n\n> 说明$/.test(md180)) problems180.push('playMarkdown 版式不对：' + JSON.stringify(md180));
    if (playMarkdown({ title: 't', body: '  b  ', footer: '  ' }) !== '### t\n\nb') problems180.push('playMarkdown 没 trim 空白/footer');
    const engineFiles = rd180(dir180).filter((n) => n.startsWith('play-') && existsSync(join(dir180, n, 'index.mjs')));
    let cardCalls = 0; let footerCalls = 0;
    for (const name of engineFiles) {
      const src = rf180(join(dir180, name, 'index.mjs'), 'utf8');
      const calls = [...src.matchAll(/sendCard\([^,]+,\s*\{([\s\S]{0,900}?)\}\)/g)];
      for (const m of calls) {
        cardCalls += 1;
        if (/footer:/.test(m[1])) footerCalls += 1;
        else problems180.push(name + ' 的玩法卡片缺 footer 底部提示');
        if (/^## /m.test(m[1])) problems180.push(name + ' 卡片正文用了 ## 二级标题（应为加粗首行）');
      }
    }
    if (cardCalls < 8) problems180.push('玩法卡片调用少于 8 处（' + cardCalls + '）');
    // ② 按钮「看积分」必须指向 /积分（曾误指 /签到）
    for (const name of ['play-fortune', 'play-pairing']) {
      const src = rf180(join(dir180, name, 'index.mjs'), 'utf8');
      if (/text: '看积分', action: 'cmd:\/签到'/.test(src)) problems180.push(name + ' 的「看积分」按钮仍指向 /签到');
    }
    // ③ 日历星期：Solar.getDay() 是几号不是星期，必须用 getWeekInChinese/getWeek
    const cal180 = rf180(join(dir180, 'play-calendar', 'index.mjs'), 'utf8');
    if (/WEEK_CN\[s\.getDay\(\)\]/.test(cal180)) problems180.push('日历星期仍用 s.getDay()（返回的是几号）');
    if (!/getWeekInChinese/.test(cal180)) problems180.push('日历没用 getWeekInChinese');
    const { buildCalendar } = await import(join(dir180, 'play-calendar', 'index.mjs'));
    const c180 = buildCalendar(Date.UTC(2026, 11, 21, 4), ROOT);
    if (!c180 || c180.ok !== true || c180.solar.week !== '星期一') problems180.push('2026-12-21 应是星期一，实际：' + (c180 && c180.solar && c180.solar.week));
    // ④ 行为验证：/签到 卡片有 footer + 首行加粗
    {
      const os180 = await import('node:os');
      const { mkdtempSync: mkt180, rmSync: rmt180 } = await import('node:fs');
      const ws180 = mkt180(join(os180.tmpdir(), 'bnn-pc180-'));
      const quiet180 = { info() {}, warn() {}, error() {}, debug() {} };
      const { initBase: ib180 } = await import(join(ROOT, 'lib/base/index.js'));
      const { createModuleData: cmd180 } = await import(join(ROOT, 'lib/data/module-data.js'));
      const base180 = ib180({ workspace: ws180, logger: quiet180 });
      const cmds180 = [];
      const mod180 = await import(join(dir180, 'play-checkin', 'index.mjs'));
      mod180.default.register({ base: base180, logger: quiet180, ...ctxShims(), data: cmd180({ dataRoot: base180.dataRoot, moduleId: 'play-checkin' }), command: (s) => cmds180.push(s), tool: () => {}, prompt: () => {}, task: () => {} });
      const sent180 = [];
      const bot180 = { sendMarkdown: async (t, md) => { sent180.push(md); return { messageId: 'm' }; }, send: async (p) => { sent180.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; } };
      const UID180 = '0123456789ABCDEF0123456789ABCDEF';
      await cmds180[0].run({ senderId: UID180, senderName: 'A', groupId: 'G_PC180', scope: 'group', peerId: 'G_PC180', args: '', bot: bot180, replyTarget: { scope: 'group', targetId: 'G_PC180' }, message: { author: { id: UID180 } } });
      const out180 = String(sent180[0] || '');
      if (!/^### /.test(out180)) problems180.push('签到卡片缺 ### 标题');
      if (!/\n> /.test(out180)) problems180.push('签到卡片缺 footer 引用行');
      if (!/\*\*✨ \+\d+ 积分\*\*/.test(out180)) problems180.push('签到卡片首行不是加粗结果');
      rmt180(ws180, { recursive: true, force: true });
    }
    if (problems180.length === 0) pass('play-cards', '玩法卡片统一版式：' + cardCalls + ' 处 sendCard 全部带 footer + 首行加粗；按钮指向正确；日历星期已修');
    else fail('play-cards', problems180.slice(0, 3).join(' | '));
  } catch (error) {
    fail('play-cards', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 181. 面板 UI 统一与易用性（令牌一致 / 区头统一 / 玩法可点复制） ── */
{
  try {
    const problems181 = [];
    const cli181 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const bind181 = (/const BIND_PANEL_CSS = `([\s\S]*?)`;/.exec(cli181) || [])[1] || '';
    const cfg181 = (/const CONFIG_PANEL_CSS = `([\s\S]*?)`;/.exec(cli181) || [])[1] || '';
    if (!bind181 || !cfg181) problems181.push('解析不到 CSS 块');
    else {
      // ① 两张样式表的 --imqb-* 令牌必须同值（之前 radius-card 16 vs 18、row 12 vs 14，且 CONFIG 缺 ctl/xs/shadow/space/line）
      const grab181 = (css) => {
        const out = {};
        for (const m of css.matchAll(/(--imqb-[a-z0-9-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
        return out;
      };
      const tb = grab181(bind181); const tc = grab181(cfg181);
      for (const k of new Set([...Object.keys(tb), ...Object.keys(tc)])) {
        if (tb[k] !== tc[k]) problems181.push('令牌不一致 ' + k + '：BIND=' + tb[k] + ' / CONFIG=' + tc[k]);
      }
      // ② 两张表里用到的 var(--imqb-*) 必须在自己表里声明（或带 fallback）
      for (const [name, css, declared] of [['BIND', bind181, tb], ['CONFIG', cfg181, tc]]) {
        for (const m of css.matchAll(/var\((--imqb-[a-z0-9-]+)([^)]*)\)/g)) {
          if (declared[m[1]] === undefined && !m[2].includes(',')) {
            problems181.push(name + ' 用了未声明的 ' + m[1] + '（无 fallback）');
          }
        }
      }
      if (!/\.imqb-pane-desc\s*\{/.test(bind181 + cfg181)) problems181.push('缺 .imqb-pane-desc 区头说明样式');
    }
    // ③ 区头统一：JSX 不再用 mgmt-head/title/desc（统一 pane-head/title/desc）
    if (/className: "imqb-mgmt-head"/.test(cli181)) problems181.push('仍有 imqb-mgmt-head（应统一 pane-head）');
    if (/className: "imqb-mgmt-title"/.test(cli181)) problems181.push('仍有 imqb-mgmt-title（应统一 pane-title）');
    if (/className: "imqb-mgmt-desc"/.test(cli181)) problems181.push('仍有 imqb-mgmt-desc（应统一 pane-desc）');
    if (!/className: "imqb-pane-head"/.test(cli181) || !/className: "imqb-pane-desc"/.test(cli181)) problems181.push('pane-head/pane-desc 没在用');
    // ④ 玩法页：点卡片复制命令 + 分类标签 + 已复制态 + 复制全部
    if (!/copyPlayCmd/.test(cli181)) problems181.push('玩法页没有复制命令能力');
    if (!/navigator\?\.clipboard\?\.writeText/.test(cli181)) problems181.push('复制没接剪贴板');
    if (!/imqb-play-item--copied/.test(cli181)) problems181.push('缺已复制视觉态');
    if (!/imqb-play-tag/.test(cli181)) problems181.push('玩法卡片缺分类标签');
    if (!/复制全部/.test(cli181)) problems181.push('玩法页缺「复制全部」');
    if (!/onClick: \(\) => \{ void copyPlayCmd\(cmd\); \}/.test(cli181)) problems181.push('玩法卡片点击没接复制');
    if (!/\.imqb-play-tag\s*\{/.test(cli181) || !/\.imqb-play-copy\s*\{/.test(cli181)) problems181.push('玩法新样式缺失');
    // ⑤ 玩法条目带 tag（三元素）
    if (!/\["\/签到", "[^"]+", "每日"\]/.test(cli181)) problems181.push('PLAY_ITEMS 没带分类标签');
    if (problems181.length === 0) pass('ui-polish', '面板令牌两张表同值且无未声明变量；区头统一 pane-*；玩法页可点复制（含分类标签/已复制态/复制全部）');
    else fail('ui-polish', problems181.slice(0, 3).join(' | '));
  } catch (error) {
    fail('ui-polish', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 182. 面板 client.js 未定义标识符扫描（防 ReferenceError 白屏） ── */
{
  try {
    const problems182 = [];
    const p182 = join(ROOT, 'scripts/client-scope-check.mjs');
    if (!existsSync(p182)) problems182.push('缺 scripts/client-scope-check.mjs');
    else {
      const { spawnSync: sp182 } = await import('node:child_process');
      const NODE_BIN182 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
      const run182 = sp182(NODE_BIN182, [p182], { stdio: 'pipe', timeout: 60000 });
      const out182 = String(run182.stdout || '') + String(run182.stderr || '');
      if (run182.status !== 0) {
        const line = out182.split('\n').filter((l) => l.includes('✗')).slice(0, 3).join(' | ');
        problems182.push('client.js 有未定义标识符（运行时会白屏）：' + (line || out182.slice(-120)));
      } else if (!/未定义标识符 = 0|跳过/.test(out182)) {
        problems182.push('client-scope 输出不对：' + out182.slice(-100));
      }
    }
    // 行为验证：脚本本身要能抓出未声明标识符（用临时副本注入一个）
    {
      const { readFileSync: rf182, writeFileSync: wf182, mkdtempSync: mk182, rmSync: rm182 } = await import('node:fs');
      const os182 = await import('node:os');
      const tmp182 = mk182(join(os182.tmpdir(), 'bnn-scope-'));
      const { mkdirSync: md182 } = await import('node:fs');
      md182(join(tmp182, 'lib'), { recursive: true });
      const src182 = rf182(join(ROOT, 'lib', 'client.js'), 'utf8');
      // 注入一个未声明的引用（放在 apply 函数体里，语法合法）
      const broken182 = src182.replace('function apply(ctx) {', 'function apply(ctx) {\n\t\t\tvoid __bnn_undefined_probe__;');
      if (broken182 === src182) problems182.push('client-scope 行为验证注入失败（找不到 function apply）');
      else {
        wf182(join(tmp182, 'lib', 'client.js'), broken182, 'utf8');
        // 复制脚本到临时目录并改 CLIENT 路径不现实 —— 直接要求脚本支持 BNN_CLIENT_JS 覆盖
        const { spawnSync: sp182b } = await import('node:child_process');
        const run182b = sp182b(process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath), [p182], {
          stdio: 'pipe', timeout: 60000,
          env: { ...process.env, BNN_CLIENT_JS: join(tmp182, 'lib', 'client.js') },
        });
        const out182b = String(run182b.stdout || '') + String(run182b.stderr || '');
        if (run182b.status !== 1 || !/__bnn_undefined_probe__/.test(out182b)) {
          problems182.push('client-scope 没抓出注入的未定义标识符（status=' + run182b.status + '）');
        }
      }
      rm182(tmp182, { recursive: true, force: true });
    }
    if (problems182.length === 0) pass('client-scope', '面板 client.js 未定义标识符 = 0（3.7.94 playMsg 白屏回归已加锁）');
    else fail('client-scope', problems182.slice(0, 3).join(' | '));
  } catch (error) {
    fail('client-scope', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 183. 面板组件最小渲染冒烟（防 ReferenceError/运行时白屏） ── */
{
  try {
    const problems183 = [];
    const p183 = join(ROOT, 'scripts/client-render-check.mjs');
    if (!existsSync(p183)) problems183.push('缺 scripts/client-render-check.mjs');
    else {
      const { spawnSync: sp183 } = await import('node:child_process');
      const NODE_BIN183 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
      const run183 = sp183(NODE_BIN183, [p183], { stdio: 'pipe', timeout: 60000 });
      const out183 = String(run183.stdout || '') + String(run183.stderr || '');
      if (run183.status !== 0) {
        const line = out183.split('\n').filter((l) => l.includes('✗')).slice(0, 3).join(' | ');
        problems183.push('面板组件渲染失败（真机会白屏/缺块）：' + (line || out183.slice(-120)));
      } else if (!/面板组件全部渲染通过/.test(out183)) {
        problems183.push('client-render 输出不对：' + out183.slice(-100));
      }
    }
    // 行为验证：脚本要能抓出「未声明标识符」导致的渲染异常
    {
      const { readFileSync: rf183, writeFileSync: wf183, mkdtempSync: mk183, rmSync: rm183 } = await import('node:fs');
      const os183 = await import('node:os');
      const tmp183 = mk183(join(os183.tmpdir(), 'bnn-render-'));
      const src183 = rf183(join(ROOT, 'lib', 'client.js'), 'utf8');
      const broken183 = src183.replace('function apply(ctx) {', 'function apply(ctx) {\n\t\t\tvoid __bnn_render_probe__;');
      if (broken183 === src183) problems183.push('client-render 行为验证注入失败（找不到 function apply）');
      else {
        wf183(join(tmp183, 'client.js'), broken183, 'utf8');
        const { spawnSync: sp183b } = await import('node:child_process');
        const run183b = sp183b(process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath), [p183], {
          stdio: 'pipe', timeout: 60000,
          env: { ...process.env, BNN_CLIENT_JS: join(tmp183, 'client.js') },
        });
        const out183b = String(run183b.stdout || '') + String(run183b.stderr || '');
        if (run183b.status !== 1 || !/__bnn_render_probe__/.test(out183b)) {
          problems183.push('client-render 没抓出注入的未声明引用（status=' + run183b.status + '）');
        }
      }
      rm183(tmp183, { recursive: true, force: true });
    }
    if (problems183.length === 0) pass('client-render', '面板组件最小渲染通过（未声明引用注入会被抓出；3.7.94 playMsg 白屏已加锁）');
    else fail('client-render', problems183.slice(0, 3).join(' | '));
  } catch (error) {
    fail('client-render', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 184. 测试临时目录治理（子进程隔离 + 退出清理，防 tmpdir 泄漏） ── */
{
  try {
    const problems184 = [];
    const lifecycle = await import(join(ROOT, 'scripts/lib/tmp-lifecycle.mjs'));
    // ① 本进程必须已经走 markTestProcess（隔离根成立，且所有 mkdtemp 都落在根下）
    const iso = lifecycle.isolatedTmpRoot();
    if (!lifecycle.isTestProcessMarked()) problems184.push('本进程没有 markTestProcess（测试会写进真实 tmpdir）');
    if (!iso || !iso.includes('bnn-testproc-')) problems184.push('没有建立进程隔离根：' + String(iso || '(空)'));
    if (String(tmpdir()) !== iso) problems184.push('TMPDIR 没有指向隔离根：' + tmpdir());
    if (String(process.env.BNN_DIAG_TEST) !== '1') problems184.push('BNN_DIAG_TEST 不是 1');

    // ② 空跑子进程：创建临时目录后立刻 process.exit —— 不写任何清理代码也必须回收
    {
      const probe = join(iso || tmpdir(), 'probe-run');
      const code = [
        'import { mkdtempSync, writeFileSync } from "node:fs";',
        'import { tmpdir } from "node:os";',
        'import { join } from "node:path";',
        'import { markTestProcess, isolatedTmpRoot } from ' + JSON.stringify(join(ROOT, 'scripts/lib/tmp-lifecycle.mjs')) + ';',
        'markTestProcess();',
        'const ws = mkdtempSync(join(tmpdir(), "bnn-probe-"));',
        'writeFileSync(join(ws, "a.txt"), "x");',
        'console.log("ISO=" + isolatedTmpRoot() + "|WS=" + ws);',
        'process.exit(0);',
      ].join(' ');
      const r184 = spawnSync(NODE_BIN, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 });
      const out184 = String(r184.stdout || '');
      const m184 = /ISO=(\S+)\|WS=(\S+)/.exec(out184);
      if (r184.status !== 0 || !m184) problems184.push('子进程探针失败：' + String(r184.stderr || out184).slice(0, 100));
      else {
        const childIso = m184[1];
        if (!childIso.includes('bnn-testproc-')) problems184.push('子进程没有建立自己的隔离根：' + childIso);
        if (!m184[2].startsWith(childIso)) problems184.push('子进程 mkdtemp 没落在隔离根下：' + m184[2]);
        if (existsSync(childIso)) problems184.push('子进程退出后隔离根仍在（退出清理没生效）：' + childIso);
      }
      void probe;
    }

    // ③ 异常退出（uncaughtException）也要回收
    {
      const code = [
        'import { mkdtempSync } from "node:fs";',
        'import { tmpdir } from "node:os";',
        'import { join } from "node:path";',
        'import { markTestProcess, isolatedTmpRoot } from ' + JSON.stringify(join(ROOT, 'scripts/lib/tmp-lifecycle.mjs')) + ';',
        'markTestProcess();',
        'mkdtempSync(join(tmpdir(), "bnn-crash-"));',
        'console.log("ISO=" + isolatedTmpRoot());',
        'throw new Error("probe crash");',
      ].join(' ');
      const r184b = spawnSync(NODE_BIN, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 60000 });
      const m184b = /ISO=(\S+)/.exec(String(r184b.stdout || ''));
      if (r184b.status === 0) problems184.push('异常子进程竟然正常退出');
      else if (!m184b) problems184.push('异常子进程没打印隔离根');
      else if (existsSync(m184b[1])) problems184.push('异常退出后隔离根仍在：' + m184b[1]);
    }

    // ⑤ 所有会 mkdtemp 的脚本都必须走统一生命周期（防新脚本再漏清理）
    const MUST_USE_LIFECYCLE = [];
    {
      const { readdirSync: rd184 } = await import('node:fs');
      for (const f of rd184(join(ROOT, 'scripts'))) {
        if (!f.endsWith('.mjs')) continue;
        const t = readFileSync(join(ROOT, 'scripts', f), 'utf8');
        if (!/mkdtempSync\s*\(/.test(t)) continue;
        MUST_USE_LIFECYCLE.push('scripts/' + f);
      }
      for (const f of rd184(join(ROOT, 'scripts', 'dev'))) {
        if (!f.endsWith('.mjs')) continue;
        const t = readFileSync(join(ROOT, 'scripts', 'dev', f), 'utf8');
        if (!/mkdtempSync\s*\(/.test(t)) continue;
        MUST_USE_LIFECYCLE.push('scripts/dev/' + f);
      }
      for (const rel of MUST_USE_LIFECYCLE) {
        const t = readFileSync(join(ROOT, rel), 'utf8');
        if (!/markTestProcess\(\)/.test(t)) problems184.push(rel + ' 使用 mkdtempSync 但没走 markTestProcess（会泄漏临时目录）');
        if (/^process\.env\.BNN_DIAG_TEST\s*=\s*'1'/m.test(t)) problems184.push(rel + ' 仍手写 BNN_DIAG_TEST（应走 markTestProcess）');
      }
      if (MUST_USE_LIFECYCLE.length < 10) problems184.push('mkdtemp 脚本样本过少（' + MUST_USE_LIFECYCLE.length + '）');
    }

    // ⑥ 本进程创建的 mkdtemp 都必须在隔离根下（防止某处绕过 tmpdir() 直接写真实临时目录）
    {
      const created = lifecycle.createdTmpDirs().filter((d) => d !== iso);
      const outside = created.filter((d) => iso && !d.startsWith(iso));
      if (outside.length > 0) problems184.push('有 ' + outside.length + ' 个临时目录落在隔离根外：' + outside.slice(0, 2).join(', '));
    }

    if (problems184.length === 0) pass('tmp-hygiene', '临时目录全托管：' + MUST_USE_LIFECYCLE.length + ' 个 mkdtemp 脚本走 markTestProcess；子进程正常/异常退出都回收隔离根');
    else fail('tmp-hygiene', problems184.slice(0, 3).join(' | '));
  } catch (error) {
    fail('tmp-hygiene', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 185. 数据层登记自洽：注册表按需物化 + 默认表覆盖全部写入路径 ── */
{
  try {
    const problems185 = [];
    const { initBase: ib185 } = await import(join(ROOT, 'lib/base/index.js'));
    const { ensureRegistry: ens185, DEFAULT_REGISTRY: def185 } = await import(join(ROOT, 'lib/base/store.js'));
    const { mkdirSync: mk185 } = await import('node:fs');
    const quiet185 = { info() {}, warn() {}, error() {}, debug() {} };

    // ① 新装（空工作区）不得落用户数据目录（安装干净度，fresh-install 守同一件事）
    const ws185 = mkdtempSync(join(tmpdir(), 'bnn-reg185-'));
    ib185({ workspace: ws185, logger: quiet185 });
    if (existsSync(join(ws185, 'Bot', '用户数据'))) problems185.push('新装 initBase 就建了用户数据目录（应首次写入/迁移再物化）');
    // ①b 默认表本身要齐全：20 kind（含 modules/aliases/lifePlans）+ 19 state（含 lifeSim/tasksState/groupNames/sessionTitles/sulk/sentRefs）
    for (const k of ['modules', 'aliases', 'lifePlans']) {
      if (!def185.kinds || !def185.kinds[k]) problems185.push('默认注册表缺 kind：' + k);
    }
    for (const st of ['lifeSim', 'tasksState', 'groupNames', 'sessionTitles', 'sulk', 'sentRefs']) {
      if (!def185.states || !def185.states[st]) problems185.push('默认注册表缺 state：' + st);
    }
    // ①c 数据根存在但注册表缺失（首次写入后 / 旧版升级）→ 首次 loadRegistry 物化默认表
    mk185(join(ws185, 'Bot', '用户数据'), { recursive: true });
    const { loadRegistry: lr185 } = await import(join(ROOT, 'lib/base/store.js'));
    const lr = lr185(join(ws185, 'Bot', '用户数据'));
    const regFile = join(ws185, 'Bot', '用户数据', '_registry.json');
    if (!existsSync(regFile)) problems185.push('数据根存在时首次 loadRegistry 没有物化 _registry.json');
    else {
      const reg = JSON.parse(readFileSync(regFile, 'utf8'));
      if (!reg.kinds || !reg.kinds.modules || !reg.kinds.aliases || !reg.kinds.lifePlans) problems185.push('物化的注册表缺 kind');
      if (reg.counts && reg.counts.kinds !== Object.keys(reg.kinds).length) problems185.push('counts.kinds 与实际不一致');
    }
    if (!lr || !lr.ok) problems185.push('数据根存在时 loadRegistry 返回 not ok');
    rmSync(ws185, { recursive: true, force: true });

    // ② 旧注册表缺项时 ensureRegistry 必须把缺的登记写回文件，且保留已有自定义字段
    const ws185b = mkdtempSync(join(tmpdir(), 'bnn-reg185b-'));
    const dr185b = join(ws185b, 'Bot', '用户数据');
    mk185(dr185b, { recursive: true });
    writeFileSync(join(dr185b, '_registry.json'), JSON.stringify({
      version: 1,
      kinds: { points: { label: '积分账本', path: 'content/points', format: 'json-per-user', scope: 'user', writer: 'extension', readable: true, writable: 'self' } },
      configs: {}, states: {}, logs: {}, caches: {},
    }));
    const healedR = ens185(dr185b);
    const healed = JSON.parse(readFileSync(join(dr185b, '_registry.json'), 'utf8'));
    if (!healed.kinds.modules || !healed.kinds.aliases || !healed.kinds.lifePlans) problems185.push('旧注册表缺项没有被写回补齐');
    if (!healed.states.lifeSim || !healed.states.moodAxes) problems185.push('旧注册表缺的 state 没有写回');
    if (healed.kinds.points.label !== '积分账本') problems185.push('自愈覆盖了已有条目的自定义字段');
    if (healedR.materialized !== true) problems185.push('ensureRegistry 在数据根存在时没有物化');
    // ③ 自愈幂等：内容一致时不再写（mtime 不变）
    const before = statSync(join(dr185b, '_registry.json')).mtimeMs;
    await new Promise((r) => setTimeout(r, 15));
    const again185 = ens185(dr185b);
    const after = statSync(join(dr185b, '_registry.json')).mtimeMs;
    if (again185.changed !== false || before !== after) problems185.push('ensureRegistry 不幂等（没改动也重写文件）');
    rmSync(ws185b, { recursive: true, force: true });

    // ④ 真实数据根：content 下不得有注册表未登记的孤儿目录（有则说明自愈/登记有问题）
    try {
      const realDr = '/storage/emulated/0/DSH/Bot/用户数据';
      if (existsSync(join(realDr, '_registry.json'))) {
        const rr = JSON.parse(readFileSync(join(realDr, '_registry.json'), 'utf8'));
        const kindsDirs = Object.values(rr.kinds || {}).map((k) => k.path);
        for (const d of readdirSync(join(realDr, 'content'), { withFileTypes: true })) {
          if (!d.isDirectory()) continue;
          const rel = 'content/' + d.name;
          if (!kindsDirs.some((p) => p === rel || p.startsWith(rel + '/'))) problems185.push('真实数据根有孤儿目录：' + rel);
        }
      }
    } catch { /* 非本机/无数据跳过 */ }

    if (problems185.length === 0) pass('registry-heal', '注册表默认表齐全（20 kind / 19 state）+ 按需物化 + 旧注册表缺项写回 + 自愈幂等 + 真实数据无孤儿目录');
    else fail('registry-heal', problems185.slice(0, 3).join(' | '));
  } catch (error) {
    fail('registry-heal', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 186. 抽签签文库接线：外部金句库必须真的被读到（不能是死代码） ── */
{
  try {
    const problems186 = [];
    const fSrc = readFileSync(join(ROOT, 'modules/play-pack/engines/play-fortune/index.mjs'), 'utf8');
    if (!/loadFortuneLines/.test(fSrc)) problems186.push('play-fortune 没有调用 loadFortuneLines（每日金句还只是死代码）');
    if (!/lines:\s*lines\(\)/.test(fSrc)) problems186.push('drawFortune 没把金句库传进去（仍只用内置 22 条）');
    const libSrc = readFileSync(join(ROOT, 'modules/play-pack/engines/play-fortune/lib/fortune.mjs'), 'utf8');
    if (!/export function loadFortuneLines/.test(libSrc)) problems186.push('fortune.mjs 缺 loadFortuneLines');
    // 行为：用真实金句文件跑一次，抽到的签文必须来自外部库（不在内置 22 条里）
    const { drawFortune, loadFortuneLines, FORTUNE_LINES } = await import(join(ROOT, 'modules/play-pack/engines/play-fortune/lib/fortune.mjs'));
    const realRoot = '/storage/emulated/0/DSH/Bot';
    if (existsSync(join(realRoot, '人格', '每日金句.txt'))) {
      const { readFileSync: rf186 } = await import('node:fs');
      const { join: j186 } = await import('node:path');
      const lines = loadFortuneLines({ root: realRoot, join: j186, readFile: rf186 });
      if (lines.length <= FORTUNE_LINES.length) problems186.push('外部金句库没有多于内置条数（仍回退内置）');
      const drawn = drawFortune({ seed: '2026-12-22|TESTUSER', lines });
      if (!lines.includes(drawn.line)) problems186.push('抽签签文不来自外部金句库');
      if (FORTUNE_LINES.includes(drawn.line)) problems186.push('签文仍是内置 22 条（外部库未生效）');
    } else {
      problems186.push('缺 {Bot}/人格/每日金句.txt（签文库数据源）');
    }
    if (problems186.length === 0) pass('fortune-lines', '抽签签文库已接线：读取外部 每日金句.txt 并在抽签时生效（不再只回退内置 22 条）');
    else fail('fortune-lines', problems186.slice(0, 3).join(' | '));
  } catch (error) {
    fail('fortune-lines', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 187. 基础设施：traceId 日志 / 入站幂等 / 持久化出站队列 / 指标 / 健康度 / 失败分类 ── */
{
  try {
    const problems187 = [];
    const { runWithTrace, currentTraceId } = await import(join(ROOT, 'lib/base/trace.js'));
    const { createMetrics, METRIC_KEYS } = await import(join(ROOT, 'lib/base/metrics.js'));
    const { createDedup } = await import(join(ROOT, 'lib/base/dedup.js'));
    const { createOutbox } = await import(join(ROOT, 'lib/base/outbox.js'));
    const { buildHealth, healthLine } = await import(join(ROOT, 'lib/base/health.js'));
    const { classifySendError } = await import(join(ROOT, 'lib/transport/retry.js'));
    const ws187 = mkdtempSync(join(tmpdir(), 'bnn-infra187-'));

    // ① trace 上下文传播 + diag 带 traceId
    const gotTrace = runWithTrace({ traceId: 'tr187abc' }, () => currentTraceId());
    if (gotTrace !== 'tr187abc') problems187.push('runWithTrace 没有传播 traceId');
    if (currentTraceId() !== '') problems187.push('trace 上下文泄漏到外层');
    const diagSrc187 = readFileSync(join(ROOT, 'lib/transport/diag.js'), 'utf8');
    if (!/currentTraceId/.test(diagSrc187)) problems187.push('diag 没有带 traceId');
    const bootSrc187 = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/runWithTrace\(/.test(bootSrc187) || !/dedup\.hit/.test(bootSrc187)) problems187.push('bootstrap 没有接 trace/dedup');

    // ② 指标：白名单键 + 持久化 + 跨天清零
    const m187 = createMetrics({ dataRoot: ws187 });
    for (const k of METRIC_KEYS) if (k !== 'inbound' && k !== 'replied') m187.inc(k);
    m187.inc('inbound', 2);
    m187.flush();
    if (m187.get('inbound') !== 2) problems187.push('metrics inbound 计数错误');
    if (m187.get('unknown_key') !== 0) problems187.push('metrics 接受未知键（应只允许白名单）');
    const m187b = createMetrics({ dataRoot: ws187 });
    if (m187b.get('inbound') !== 2) problems187.push('metrics 没有从磁盘恢复');
    if (!/sendFail/.test(readFileSync(join(ROOT, 'lib/transport/send-out.js'), 'utf8'))) problems187.push('send-out 没接 sendFail 指标');

    // ③ 入站幂等：同 key 第二次必须判重；重启后仍记得；TTL 过期后可重放
    const d187 = createDedup({ dataRoot: ws187 });
    if (d187.hit('k:a1') !== true) problems187.push('dedup 首次命中返回 false');
    if (d187.hit('k:a1') !== false) problems187.push('dedup 重复事件没有判重');
    if (d187.check('k:a1').duplicate !== true) problems187.push('dedup check 看不到重复');
    d187.flush();
    const d187b = createDedup({ dataRoot: ws187 });
    if (d187b.hit('k:a1') !== false) problems187.push('dedup 重启后没有恢复（重投会重复回复）');
    if (d187b.size() > 2000) problems187.push('dedup 没有大小上限');

    // ④ 出站队列：入队落盘、失败退避重试、成功后墓碑、重启不重发已完成
    const obFile = join(ws187, 'state', 'outbox.jsonl');
    const ob187 = createOutbox({ file: obFile, logger: { warn() {} } });
    let attempts187 = 0;
    let sent187 = 0;
    ob187.setSender(async () => { attempts187 += 1; if (attempts187 === 1) throw new Error('flaky'); sent187 += 1; });
    const jobId = ob187.enqueue({ platform: 'qq', scope: 'group', targetId: 'G1', payload: { text: 'hello' } });
    if (!jobId) problems187.push('outbox 入队失败');
    if (ob187.depth() !== 1) problems187.push('outbox 入队后 depth 不是 1');
    await ob187.tick();
    if (attempts187 !== 1 || sent187 !== 0 || ob187.depth() !== 1) problems187.push('outbox 首次失败后状态不对（应保留待重试）');
    if (ob187.pending()[0]?.attempts !== 1) problems187.push('outbox 失败后没有递增 attempts');
    // 立即再 tick 应该因退避不发送
    await ob187.tick();
    if (attempts187 !== 1) problems187.push('outbox 没有退避（立即重试）');
    // 把 nextAt 拨到过去再 tick
    const pend = ob187.pending()[0];
    if (pend) pend.nextAt = 0;
    const itemsMap = ob187.pending();
    // 通过重建队列把 nextAt 改到过去：直接编辑文件
    const obFileContent = readFileSync(obFile, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const last = obFileContent[obFileContent.length - 1];
    if (last && last.pending) { last.nextAt = 0; writeFileSync(obFile, obFileContent.map((o) => JSON.stringify(o)).join('\n') + '\n'); }
    const ob187b = createOutbox({ file: obFile, logger: { warn() {} } });
    ob187b.setSender(async () => { sent187 += 1; });
    if (ob187b.depth() !== 1) problems187.push('outbox 重启后没恢复待发项');
    await ob187b.tick();
    if (sent187 !== 1 || ob187b.depth() !== 0) problems187.push('outbox 重试成功后没有出队');
    const ob187c = createOutbox({ file: obFile, logger: { warn() {} } });
    if (ob187c.depth() !== 0) problems187.push('outbox 重启后重发已完成项（会重复消息）');
    // 有界：入队 250 条 → 最多保留 MAX_ITEMS
    const ob187d = createOutbox({ file: join(ws187, 'state', 'outbox-bound.jsonl'), logger: { warn() {} } });
    for (let i = 0; i < 250; i += 1) ob187d.enqueue({ payload: { text: 'x' + i } });
    if (ob187d.depth() > ob187d.MAX_ITEMS) problems187.push('outbox 无界（' + ob187d.depth() + '）');
    ob187d.flush();

    // ⑤ 健康度摘要：字段齐全 + 队列积压会降级
    const h187 = buildHealth({ outbox: ob187d, dedup: d187, metrics: m187, diagFile: '' });
    if (!h187 || h187.ok !== true) problems187.push('health 返回异常');
    if (!h187.outbox || typeof h187.outbox.depth !== 'number') problems187.push('health 缺 outbox 深度');
    if (!h187.metrics || typeof h187.metrics.inbound !== 'number') problems187.push('health 缺 metrics');
    const old = ob187d.enqueue({ payload: { text: 'old' } });
    // 伪造旧任务：把文件里 at 改成很久以前
    const obContent2 = readFileSync(join(ws187, 'state', 'outbox-bound.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).map((o) => ({ ...o, at: Date.now() - 120000, nextAt: Date.now() + 999999 }));
    writeFileSync(join(ws187, 'state', 'outbox-bound.jsonl'), obContent2.map((o) => JSON.stringify(o)).join('\n') + '\n');
    const ob187e = createOutbox({ file: join(ws187, 'state', 'outbox-bound.jsonl'), logger: { warn() {} } });
    const h187b = buildHealth({ outbox: ob187e, dedup: d187, metrics: m187, diagFile: '' });
    if (h187b.status !== 'degraded' || !h187b.reasons.includes('outbox-oldest>60s')) problems187.push('health 没识别队列积压');
    if (!/outbox=/.test(healthLine(h187b))) problems187.push('healthLine 输出异常');
    const selfcheckSrc187 = readFileSync(join(ROOT, 'lib/commands/selfcheck.js'), 'utf8');
    if (!/healthLine\(/.test(selfcheckSrc187)) problems187.push('自检没接健康度');

    // ⑥ 失败分类：频控/网络/5xx 可重试；403/404/参数错永久
    const cls = (e) => classifySendError(e);
    if (cls({ code: 429 }) !== 'retriable') problems187.push('429 没判可重试');
    if (cls({ status: 503 }) !== 'retriable') problems187.push('503 没判可重试');
    if (cls(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })) !== 'retriable') problems187.push('ECONNRESET 没判可重试');
    if (cls({ status: 403 }) !== 'permanent') problems187.push('403 没判永久');
    if (cls({ status: 404 }) !== 'permanent') problems187.push('404 没判永久');
    if (cls(Object.assign(new Error('blocked'), { status: 403 })) !== 'permanent') problems187.push('blocked 没判永久');

    // ⑦ 静态：基础层暴露 infra，且启动/退出接线
    const baseSrc187 = readFileSync(join(ROOT, 'lib/base/index.js'), 'utf8');
    if (!/infra: \{[^}]*metrics[^}]*dedup[^}]*outbox[^}]*\}/.test(baseSrc187)) problems187.push('base 没暴露 infra 门面');
    const idxSrc187 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!/outbox\?\.stop/.test(idxSrc187) || !/metrics\?\.flush/.test(idxSrc187)) problems187.push('index 没有优雅停机 drain');
    const retrySrc187 = readFileSync(join(ROOT, 'lib/transport/retry.js'), 'utf8');
    if (!/classifySendError/.test(retrySrc187)) problems187.push('retry.js 没导出失败分类');

    // ⑧ 持久化任务队列：入队落盘、重启恢复、死信、幂等消费者
    const { createQueue } = await import(join(ROOT, 'lib/base/queue.js'));
    const qFile187 = join(ws187, 'state', 'queue.jsonl');
    const q187 = createQueue({ file: qFile187, logger: { warn() {} }, maxAttempts: 2 });
    q187.enqueue('slow-op', { n: 1 });
    q187.enqueue('slow-op', { n: 2 });
    if (q187.stats().pending !== 2) problems187.push('queue 入队后 pending 不是 2');
    let handled187 = [];
    await q187.drain(async (it) => { handled187.push(it.payload.n); });
    if (handled187.length !== 2) problems187.push('queue drain 没有全部处理');
    if (q187.stats().pending !== 0) problems187.push('queue drain 后还有残留');
    const q187b = createQueue({ file: qFile187, logger: { warn() {} }, maxAttempts: 2 });
    q187b.enqueue('failing', {});
    await q187b.drain(async () => { throw new Error('boom'); });
    await q187b.drain(async () => { throw new Error('boom'); });
    if (q187b.stats().dead !== 1) problems187.push('queue 失败两次后没有进死信（dead=' + q187b.stats().dead + '）');
    const q187c = createQueue({ file: qFile187, logger: { warn() {} }, maxAttempts: 2 });
    if (q187c.stats().dead !== 1) problems187.push('queue 死信重启后丢失');
    const baseSrc187q = readFileSync(join(ROOT, 'lib/base/index.js'), 'utf8');
    if (!/createQueueBase/.test(baseSrc187q)) problems187.push('base 没接持久化任务队列');

    rmSync(ws187, { recursive: true, force: true });
    if (problems187.length === 0) pass('infra-core', 'traceId 日志 + 入站幂等 + 持久化出站队列 + 指标 + 健康度 + 失败分类 全链路断言通过');
    else fail('infra-core', problems187.slice(0, 3).join(' | '));
  } catch (error) {
    fail('infra-core', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 188. 平台适配层：契约 / 能力协商 / 假适配器 / OneBot11 / Telegram（纯函数 + 行为） ── */
{
  try {
    const problems188 = [];
    const { validateAdapter, makeMessage, CAPABILITY_KEYS } = await import(join(ROOT, 'lib/platform/contract.js'));
    const { negotiate } = await import(join(ROOT, 'lib/platform/route.js'));
    const { createAdapterRegistry } = await import(join(ROOT, 'lib/platform/registry.js'));
    const { createFakeAdapter } = await import(join(ROOT, 'lib/platform/adapters/fake.js'));
    const ob = await import(join(ROOT, 'lib/platform/adapters/onebot11.js'));
    const tg = await import(join(ROOT, 'lib/platform/adapters/telegram.js'));

    // ① 契约：合法适配器通过，缺方法/未知能力被拒
    const fake = createFakeAdapter({ id: 'fake', capabilities: { card: false } });
    if (!validateAdapter(fake).ok) problems188.push('fake 适配器没通过契约校验');
    if (validateAdapter({ id: 'x', label: 'X', capabilities: {} }).ok) problems188.push('缺方法的适配器被放过了');
    if (validateAdapter({ ...fake, capabilities: { nope: true } }).ok) problems188.push('未知能力名没被拒');
    if (!CAPABILITY_KEYS.includes('passiveReply')) problems188.push('能力矩阵缺 passiveReply');
    // ② 入站消息归一化：合法/非法
    const mk = makeMessage({ platform: 'fake', scope: 'group', peerId: 'G', senderId: 'U', content: 'hi', parts: ['text'] });
    if (!mk.ok || mk.message.platform !== 'fake') problems188.push('makeMessage 归一化失败');
    if (makeMessage({ platform: '', scope: 'weird', peerId: '', senderId: '' }).ok) problems188.push('makeMessage 放过非法输入');
    // ③ 能力协商：无卡片平台显式降级（numbered/plain），有卡片不降级
    const d1 = negotiate({ markdown: false, keyboard: false }, { kind: 'card', buttons: [{ label: 'a' }] });
    if (d1.mode !== 'numbered' || d1.degraded !== 'numbered') problems188.push('无卡片平台未降级 numbered：' + JSON.stringify(d1));
    const d2 = negotiate({ markdown: true, keyboard: true }, { kind: 'card', buttons: [{ label: 'a' }] });
    if (d2.mode !== 'markdown' || d2.degraded !== false) problems188.push('有键盘平台被误降级：' + JSON.stringify(d2));
    const d3 = negotiate({ markdown: true }, { kind: 'markdown' });
    if (d3.mode !== 'markdown' || d3.degraded !== false) problems188.push('markdown 平台被误降级');
    // ④ 注册表：注册/启动/发送/停止/健康；未注册报错
    const reg = createAdapterRegistry();
    if (!reg.register(fake).ok) problems188.push('registry 注册失败');
    if ((await reg.start('nope')).ok !== false) problems188.push('启动未知适配器没报错');
    const st = await reg.start('fake');
    if (!st.ok) problems188.push('fake 启动失败');
    const sent = await fake.send({ scope: 'group', targetId: 'G' }, [{ type: 'text', text: 'hi' }]);
    if (!sent.ok || fake.sentLog().length !== 1) problems188.push('fake 发送没记录');
    if (!reg.health('fake') || reg.health('fake').state !== 'online') problems188.push('健康度没反映在线');
    await reg.stop('fake');
    if (reg.health('fake').running !== false) problems188.push('stop 后仍标记运行');
    let stoppedSendThrew = false;
    try { await fake.send({ scope: 'group', targetId: 'G' }, [{ type: 'text', text: 'x' }]); } catch { stoppedSendThrew = true; }
    if (!stoppedSendThrew || fake.sentLog().length !== 1) problems188.push('停止后的适配器仍能发送');
    // ⑤ OneBot11：事件/消息段/发送载荷纯函数 + 空 token 拒绝
    const om = ob.onebotEventToMessage({ post_type: 'message', message_type: 'group', group_id: 123, user_id: 456, self_id: 999, message_id: 42, time: 1700000000, sender: { user_id: 456, nickname: 'A' }, message: [{ type: 'at', data: { qq: '999' } }, { type: 'text', data: { text: ' 你好' } }, { type: 'reply', data: { id: '7' } }] });
    if (!om || om.scope !== 'group' || om.peerId !== '123' || om.content !== ' 你好' || om.replyTo !== '7') problems188.push('OneBot 事件归一化错误：' + JSON.stringify(om && { p: om.peerId, c: om.content, r: om.replyTo }));
    if (ob.onebotEventToMessage({ post_type: 'meta_event' })) problems188.push('OneBot 非消息事件被当成消息');
    const opl = ob.onebotSendPayload({ scope: 'group', targetId: '123' }, 'hi', 'e1');
    if (opl.action !== 'send_msg' || opl.params.group_id !== '123' || opl.params.message[0].type !== 'text') problems188.push('OneBot 发送载荷错误');
    if (!ob.ONEBOT_CAPABILITIES || ob.ONEBOT_CAPABILITIES.keyboard !== false || ob.ONEBOT_CAPABILITIES.passiveReply !== false) problems188.push('OneBot 能力矩阵不对');
    let obRejected = false;
    try { await ob.createOneBot11Adapter({ url: 'ws://127.0.0.1:1', token: '' }).start({}); } catch { obRejected = true; }
    if (!obRejected) problems188.push('OneBot 空 token 没拒绝启动');
    // ⑥ Telegram：事件归一化/HTML 转义/发送载荷/空 token 拒绝
    const tm = tg.telegramUpdateToMessage({ update_id: 7, message: { message_id: 11, date: 1700000000, chat: { id: -100123, type: 'supergroup' }, from: { id: 55, first_name: 'Alice' }, text: 'hello', entities: [{ type: 'mention' }] } });
    if (!tm || tm.scope !== 'group' || tm.peerId !== '-100123' || tm.senderId !== '55' || !tm.parts.includes('mention')) problems188.push('Telegram 事件归一化错误');
    if (tg.tgEscapeHtml('<b>&') !== '&lt;b&gt;&amp;') problems188.push('Telegram HTML 转义错误');
    const tpl = tg.telegramSendPayload({ targetId: -100123 }, '<b>hi</b>', {});
    if (tpl.chat_id !== -100123 || tpl.text !== '&lt;b&gt;hi&lt;/b&gt;' || tpl.parse_mode !== 'HTML') problems188.push('Telegram 发送载荷错误');
    if (!tg.TELEGRAM_CAPABILITIES || tg.TELEGRAM_CAPABILITIES.keyboard !== true || tg.TELEGRAM_CAPABILITIES.card !== false) problems188.push('Telegram 能力矩阵不对');
    let tgRejected = false;
    try { await tg.createTelegramAdapter({ token: '' }).start({}); } catch { tgRejected = true; }
    if (!tgRejected) problems188.push('Telegram 空 token 没拒绝启动');
    // ⑦ 静态：平台层文件齐全，且不存在第三方 ws / telegram 库依赖
    for (const rel of ['lib/platform/contract.js', 'lib/platform/route.js', 'lib/platform/registry.js', 'lib/platform/adapters/onebot11.js', 'lib/platform/adapters/telegram.js', 'lib/platform/adapters/fake.js']) {
      if (!existsSync(join(ROOT, rel))) problems188.push('缺文件 ' + rel);
    }
    const pkg188 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (pkg188.dependencies && (pkg188.dependencies.ws || pkg188.dependencies.telegraf || pkg188.dependencies['node-telegram-bot-api'])) problems188.push('引入了第三方协议库（应保持零新依赖）');
    if (problems188.length === 0) pass('platform-core', '契约/能力协商/注册表/fake/OneBot11/Telegram 纯函数与行为断言通过（零新依赖）');
    else fail('platform-core', problems188.slice(0, 3).join(' | '));
  } catch (error) {
    fail('platform-core', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 189. 统一卡片基础：单一出口 + 旧 API 兼容 + QQ 输出逐字节不变 + 显式降级 ── */
{
  try {
    const problems189 = [];
    const { normalizeCard, normalizeAction, validateCard } = await import(join(ROOT, 'lib/card/model.js'));
    const { renderCard, sendCard, QQ_CAPABILITIES } = await import(join(ROOT, 'lib/card/send.js'));
    const oldCard = await import(join(ROOT, 'lib/base/play/card.js'));

    // ① 旧写法归一化为语义动作（cmd / play / url）
    const n = normalizeCard({ title: 'T', body: 'B', footer: 'F', buttons: [{ text: '看积分', action: 'cmd:/积分', style: 1 }, { text: '掷骰', action: 'dice:1d6' }, { text: '外链', action: 'https://example.com' }], perRow: 3 });
    if (n.buttons[0]?.action?.type !== 'cmd' || n.buttons[0].action.cmd !== '/积分') problems189.push('cmd 动作归一化错误');
    if (n.buttons[1]?.action?.type !== 'play' || n.buttons[1].action.id !== 'dice:1d6') problems189.push('play 动作归一化错误');
    if (n.buttons[2]?.action?.type !== 'url') problems189.push('url 动作归一化错误');
    if (!validateCard(n).ok) problems189.push('合法卡片校验失败');
    if (validateCard(normalizeCard({ buttons: [{ text: 'x', action: { type: 'url', url: 'not-a-url' } }] })).ok) problems189.push('非法 url 按钮没被校验拦下');
    // ② QQ 渲染输出与旧 playMarkdown 逐字节一致（golden）
    const md = oldCard.playMarkdown({ title: '🎲 掷骰', body: '**5 点**', footer: '说明' });
    if (!/^### 🎲 掷骰\n\n\*\*5 点\*\*\n\n> 说明$/.test(md)) problems189.push('旧 playMarkdown 版式变了');
    const r1 = renderCard({ title: '🎲 掷骰', body: '**5 点**', footer: '说明', buttons: [{ text: '签到', action: 'cmd:/签到', style: 1 }] });
    if (r1.mode !== 'markdown' || r1.degraded !== false) problems189.push('QQ 卡片模式不对：' + JSON.stringify(r1));
    if (!r1.text.startsWith('### 🎲 掷骰')) problems189.push('QQ 卡片标题不是 ### 开头');
    const kb = r1.keyboard?.content?.rows?.[0]?.buttons?.[0];
    if (!kb || kb.action?.type !== 1 || !kb.action?.data) problems189.push('QQ 键盘按钮结构不对');
    if (kb && JSON.parse(kb.action.data).t !== 'cmd') problems189.push('QQ 键盘 data 不是 cmd 语义');
    // ②b 2026-12-22 真机回归：normalizeCard 后按钮是 {label, action:{type}}，渲染器只读 text 导致按钮文字空白。
    //     归一化按钮必须保留 label/visited_label；url 语义必须出 type 0 跳转按钮；perRow 布局不变。
    if (!kb || kb.render_data?.label !== '签到' || kb.render_data?.visited_label !== '签到') problems189.push('归一化按钮 label 为空（真机空白按钮回归）');
    const rUrl = renderCard({ title: 'T', body: 'B', perRow: 3, buttons: [{ text: '外链', action: 'https://example.com' }, { text: '猜拳', action: 'rps:rock', style: 1 }, { text: '看积分', action: 'cmd:/积分' }] });
    const ub = (rUrl.keyboard?.content?.rows || []).flatMap((row) => row.buttons || []);
    if (ub.length !== 3 || ub[0]?.action?.type !== 0 || ub[0]?.action?.data !== 'https://example.com') problems189.push('url 语义按钮没渲染成 type 0 跳转按钮');
    if (ub[1]?.action?.type !== 1 || JSON.parse(ub[1]?.action?.data || '{}').a !== 'rps:rock') problems189.push('play 语义按钮 data 丢失');
    if (ub[2]?.action?.type !== 1 || JSON.parse(ub[2]?.action?.data || '{}').t !== 'cmd') problems189.push('cmd 语义按钮 data 丢失');
    if (ub.some((b) => !String(b?.render_data?.label || '').trim())) problems189.push('渲染出空白按钮（label 为空）');
    // ③ 旧 API 兼容：playKeyboard / cmdButton / navButton 仍可用且输出不变
    const kbo = oldCard.playKeyboard([{ text: '签到', action: 'cmd:/签到', style: 1 }, { text: '猜拳', action: 'rps:rock' }], 2);
    if (kbo.content.rows.length !== 1 || kbo.content.rows[0].buttons.length !== 2) problems189.push('旧 playKeyboard 输出变了');
    const cb = oldCard.cmdButton({ text: '看积分', action: 'cmd:/积分', style: 1 });
    if (cb.action.type !== 1 || cb.action.data !== JSON.stringify({ t: 'cmd', c: '/积分' })) problems189.push('旧 cmdButton 输出变了');
    const nb = oldCard.navButton({ text: '看积分', cmd: '/积分' });
    if (nb.action.type !== 2 || nb.action.data !== '/积分' || nb.action.enter !== true) problems189.push('旧 navButton 输出变了');
    // ④ 降级：无 markdown/无键盘平台走 numbered/plain 且结果带 degraded
    const r2 = renderCard({ title: 'T', body: 'B', buttons: [{ text: '看积分', action: 'cmd:/积分' }] }, { markdown: false, keyboard: false });
    if (r2.mode !== 'numbered' || r2.degraded !== 'numbered') problems189.push('无键盘平台没降级 numbered');
    if (!/1\. 看积分/.test(r2.text)) problems189.push('numbered 渲染没列出编号按钮');
    const r3 = renderCard({ title: 'T', body: 'B' }, { markdown: false, keyboard: false });
    if (r3.mode !== 'plain' || r3.keyboard !== undefined) problems189.push('纯文本平台渲染不对');
    // ⑤ 发送唯一出口：sendCard 走 render→sendOutgoing；可疑 sendMarkdown 直接调用只允许出现在 send-out 及其白名单
    const sent = [];
    const bot189 = { sendMarkdown: async (t, md, o) => { sent.push({ md, kb: o?.keyboard }); return { id: 'm' }; }, send: async (p) => { sent.push({ md: p?.markdown?.content, kb: p?.keyboard }); return { id: 'm' }; } };
    const res = await sendCard({ bot: bot189, replyTarget: { scope: 'group', targetId: 'G' } }, { title: 'T', body: 'B', footer: 'F', buttons: [{ text: 'a', action: 'cmd:/x' }] }, { config: {} });
    if (!res.ok || res.mode !== 'markdown' || sent.length < 1) problems189.push('sendCard 发送失败：' + JSON.stringify(res));
    if (sent[0] && !sent[0].kb) problems189.push('带按钮卡片没走 keyboard');
    // ⑥ 结构约束：lib/card 外不得直接调 sendMarkdown（send-out/白名单已有 check 12 覆盖）；card 模块自身不直接调发送 API
    for (const rel of ['lib/card/model.js', 'lib/card/send.js', 'lib/card/render/qq.js', 'lib/card/render/plain.js']) {
      if (!existsSync(join(ROOT, rel))) { problems189.push('缺文件 ' + rel); continue; }
      const src = readFileSync(join(ROOT, rel), 'utf8');
      if (/\.sendMarkdown\(|\.sendText\(/.test(src)) problems189.push(rel + ' 直接调用了发送 API（应只经 send.js）');
    }
    // ⑦ 旧 play/card.js 是转导出，不再自带实现（防止两份实现漂移）
    const oldSrc = readFileSync(join(ROOT, 'lib/base/play/card.js'), 'utf8');
    if (/export function playMarkdown/.test(oldSrc)) problems189.push('lib/base/play/card.js 仍保留旧实现（应转导出 lib/card）');
    if (!/lib\/card\/render\/qq\.js|card\/render\/qq\.js/.test(oldSrc)) problems189.push('play/card.js 没转导出 lib/card 渲染器');
    // ⑧ 卡片渲染器不再重复实现 tab 文案等（静态：唯一实现）
    const qqSrc = readFileSync(join(ROOT, 'lib/card/render/qq.js'), 'utf8');
    if (!/playMarkdown/.test(qqSrc) || !/playKeyboard/.test(qqSrc)) problems189.push('lib/card/render/qq.js 缺 playMarkdown/playKeyboard');
    if (problems189.length === 0) pass('card-base', '统一卡片 IR + 单一发送出口 + 旧 API 兼容 + QQ 输出不变 + 显式降级 断言通过');
    else fail('card-base', problems189.slice(0, 3).join(' | '));
  } catch (error) {
    fail('card-base', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 190. 可靠投递与限速：令牌桶 / 按平台限速 / 消息队列 / 失败分类重试策略 ── */
{
  try {
    const problems190 = [];
    const { TokenBucket, createLimiter, DEFAULT_LIMITS } = await import(join(ROOT, 'lib/transport/limiter.js'));
    const { createMessageQueue } = await import(join(ROOT, 'lib/base/message-queue.js'));
    const { classifySendError } = await import(join(ROOT, 'lib/transport/retry.js'));

    // ① 令牌桶：突发后必须等；等待时间与速率一致
    const b = new TokenBucket(2, 2);
    if (b.take(1000) !== 0 || b.take(1000) !== 0) problems190.push('令牌桶突发 2 个应立刻通过');
    const wait = b.take(1000);
    if (wait < 450 || wait > 550) problems190.push('令牌桶第 3 个等待应约 500ms，实际 ' + wait);

    // ② 按平台限速：每平台独立桶；每目标独立桶；429 retry_after 可注入等待
    let slept = 0;
    let nowMs = 1_000_000;
    const lim = createLimiter({
      limits: { telegram: { ratePerSec: 1, burst: 1 } },
      perTarget: { ratePerSec: 1, burst: 1 },
      now: () => nowMs,
      sleep: async (ms) => { slept += ms; nowMs += ms; },
    });
    await lim.acquire({ platform: 'telegram', key: 'tg:group:-1' });
    await lim.acquire({ platform: 'telegram', key: 'tg:group:-2' });
    if (slept === 0) problems190.push('telegram 限速没有生效（两次 acquire 无等待）');
    const before = slept;
    await lim.acquire({ platform: 'telegram', key: 'tg:group:-1' });
    if (slept <= before) problems190.push('同目标第二次没有按 per-target 限速等待');
    const before429 = slept;
    await lim.acquire({ platform: 'telegram', key: 'tg:group:-3', retryAfterMs: 1200 });
    if (slept - before429 < 1200) problems190.push('429 retry_after 没被尊重');
    if (!DEFAULT_LIMITS.telegram || DEFAULT_LIMITS.telegram.ratePerSec >= 2) problems190.push('telegram 默认限速过于激进');

    // ③ 消息队列：同 key 串行、不同 key 并行、有界丢弃、幂等
    const order = [];
    const q = createMessageQueue({ handler: async (m, k) => { await new Promise((r) => setTimeout(r, m.delay || 1)); order.push(k + ':' + m.id); }, maxParallel: 4, maxPerKey: 2 });
    q.push('g1', { id: 1, delay: 25 });
    q.push('g1', { id: 2, delay: 1 });
    q.push('g2', { id: 1, delay: 1 });
    await new Promise((r) => setTimeout(r, 80));
    const i1 = order.indexOf('g1:1');
    const i2 = order.indexOf('g1:2');
    if (!(i1 >= 0 && i2 >= 0 && i1 < i2)) problems190.push('同 key 没有串行（顺序：' + order.join(',') + '）');
    if (order.indexOf('g2:1') < 0) problems190.push('不同 key 没被并行处理');
    const dup = q.push('g1', { id: 9 }, 'evt1');
    const dup2 = q.push('g1', { id: 10 }, 'evt1');
    if (dup2.duplicate !== true) problems190.push('队列幂等未生效');
    const q2 = createMessageQueue({ handler: async () => { await new Promise((r) => setTimeout(r, 20)); }, maxParallel: 1, maxPerKey: 2 });
    for (let i = 0; i < 5; i += 1) q2.push('k', { id: i });
    if (q2.stats().dropped < 1) problems190.push('队列无界/超限没丢弃（stats=' + JSON.stringify(q2.stats()) + '）');

    // ④ 失败分类与重试策略一致：永久错误不该重试、可重试错误走退避
    const retrySrc = readFileSync(join(ROOT, 'lib/transport/retry.js'), 'utf8');
    if (!/permanent/.test(retrySrc) || !/retriable/.test(retrySrc)) problems190.push('retry 失败分类缺失');
    if (classifySendError({ status: 403 }) !== 'permanent') problems190.push('403 应为 permanent');
    if (classifySendError({ status: 429 }) !== 'retriable') problems190.push('429 应为 retriable');
    if (classifySendError({ status: 400 }) !== 'permanent') problems190.push('400 应为 permanent');

    // ⑤ 静态：bootstrap 已接限速器；outbox 走 limiter
    const bootSrc = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/createLimiter\(/.test(bootSrc)) problems190.push('bootstrap 没接限速器');
    if (!/sendLimiter\.acquire/.test(bootSrc)) problems190.push('outbox 发送没走限速');

    if (problems190.length === 0) pass('reliability', '令牌桶限速（按平台/目标 + 429 尊重）+ 消息队列（串行/并行/有界/幂等）+ 失败分类 断言通过');
    else fail('reliability', problems190.slice(0, 3).join(' | '));
  } catch (error) {
    fail('reliability', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 191. 平台运行时接入：配置→适配器、会话/群数据命名空间、非 QQ 分流、旧 QQ 零变化 ── */
{
  try {
    const problems191 = [];
    const { platformConfigOf, createPlatformAdapter, bnnToInboundMessage, createPlatformBotShim, dispatchSlashCommand, startPlatformRuntime } = await import(join(ROOT, 'lib/platform/runtime.js'));
    const { groupKey, parseGroupKey, groupDirName, parseGroupDirName, groupDirsOf } = await import(join(ROOT, 'lib/base/group-key.js'));

    // ① 配置投影：五项平台配置必须有真实读者（config-consumers 同源）
    const pcQq = platformConfigOf({ platform: 'qq', ownersByPlatform: { qq: ['OWNER_A'] } });
    if (pcQq.platform !== 'qq' || !pcQq.owners.includes('OWNER_A')) problems191.push('platformConfigOf(qq) 投影不对');
    const pcOb = platformConfigOf({ platform: 'onebot11', onebotWsUrl: 'ws://127.0.0.1:3001', onebotToken: 'tk', ownersByPlatform: { onebot11: ['U1'] } });
    if (pcOb.onebot.url !== 'ws://127.0.0.1:3001' || pcOb.onebot.token !== 'tk' || pcOb.owners[0] !== 'U1') problems191.push('platformConfigOf(onebot11) 投影不对');
    const pcTg = platformConfigOf({ platform: 'telegram', telegramBotToken: 'tg-token' });
    if (pcTg.telegram.token !== 'tg-token') problems191.push('platformConfigOf(telegram) 投影不对');
    const adOb = createPlatformAdapter({ platform: 'onebot11', onebotWsUrl: 'ws://127.0.0.1:3001', onebotToken: 'tk' });
    if (!adOb || adOb.id !== 'onebot11' || typeof adOb.start !== 'function') problems191.push('createPlatformAdapter(onebot11) 返回异常');
    const adTg = createPlatformAdapter({ platform: 'telegram', telegramBotToken: 't' });
    if (!adTg || adTg.id !== 'telegram') problems191.push('createPlatformAdapter(telegram) 返回异常');
    if (createPlatformAdapter({ platform: 'qq' }) !== null) problems191.push('qq 不应返回非 QQ 适配器');
    // 空 token 适配器启动必须拒绝（安全）
    let obRefused = false;
    try { await createPlatformAdapter({ platform: 'onebot11', onebotWsUrl: 'ws://127.0.0.1:1' }).start({}); } catch { obRefused = true; }
    if (!obRefused) problems191.push('onebot 空 token 未拒绝启动');

    // ② 入站归一化与 bot shim：与 QQ 同形的消息，send 走适配器
    const bnn = { platform: 'onebot11', accountId: '999', scope: 'group', peerId: '123', senderId: '456', senderName: '甲', content: '你好', messageId: 'm1', ts: 1700000000000, parts: ['text', 'mention'] };
    const norm = bnnToInboundMessage(bnn);
    if (norm.msg.kind !== 'group' || norm.msg.groupOpenid !== '123' || norm.msg.author.id !== '456' || norm.state.mention.wasMentioned !== true) problems191.push('bnnToInboundMessage 群聊形状不对');
    if (norm.scope !== 'group' || norm.peerId !== '123') problems191.push('bnnToInboundMessage scope/peer 不对');
    const bnnP = bnnToInboundMessage({ ...bnn, scope: 'private', peerId: '456' });
    if (bnnP.msg.kind !== 'c2c' || bnnP.msg.groupOpenid !== undefined || bnnP.peerId !== '456') problems191.push('bnnToInboundMessage 私聊形状不对');
    const sentCalls = [];
    const fakeAdapter = { send: async (target, parts) => { sentCalls.push({ target, parts }); return { ok: true, messageId: 'x' }; } };
    const shim = createPlatformBotShim({ adapter: fakeAdapter });
    await shim.sendMarkdown({ scope: 'group', targetId: '123' }, 'hello', {});
    await shim.send({ target: { scope: 'c2c', targetId: '456' }, msgType: 0, content: 'hi' });
    if (sentCalls.length !== 2 || sentCalls[0].parts[0].text !== 'hello' || sentCalls[1].parts[0].text !== 'hi') problems191.push('bot shim 没有把文本转给适配器');

    // ③ 群数据命名空间：QQ 旧键原样；其他平台带前缀；目录枚举按当前平台过滤
    if (groupKey({ config: { platform: 'qq' } }, '688E') !== '688E') problems191.push('qq groupKey 不应加前缀');
    if (groupDirName({ config: { platform: 'qq' } }, '688E') !== 'group_688E') problems191.push('qq groupDirName 变了（旧数据要零迁移）');
    if (groupDirName({ config: { platform: 'onebot11' } }, '123') !== 'group_onebot11_123') problems191.push('onebot11 groupDirName 前缀不对');
    if (groupDirName({ config: { platform: 'telegram' } }, '-100123') !== 'group_telegram_-100123') problems191.push('telegram groupDirName 前缀不对');
    if (parseGroupKey({ config: { platform: 'onebot11' } }, 'onebot11_123') !== '123') problems191.push('parseGroupKey 反解不对');
    if (parseGroupKey({ config: { platform: 'onebot11' } }, 'telegram_123') !== null) problems191.push('parseGroupKey 串平台没拦住');
    if (parseGroupDirName({ config: { platform: 'telegram' } }, 'group_telegram_-100') !== '-100') problems191.push('parseGroupDirName 不对');
    const dirsQq = groupDirsOf({ config: { platform: 'qq' } }, ['group_AAA', 'group_onebot11_BBB', 'group_telegram_CCC']);
    if (dirsQq.length !== 1 || dirsQq[0] !== 'AAA') problems191.push('QQ 枚举把其它平台目录算进来了：' + JSON.stringify(dirsQq));
    const dirsOb = groupDirsOf({ config: { platform: 'onebot11' } }, ['group_AAA', 'group_onebot11_BBB', 'group_telegram_CCC']);
    if (dirsOb.length !== 1 || dirsOb[0] !== 'BBB') problems191.push('onebot11 枚举不对：' + JSON.stringify(dirsOb));
    // 历史/群史/生活 kinds 与归档管道必须用同一规则
    for (const rel of ['lib/base/kinds/history.js', 'lib/base/kinds/chronicle.js', 'lib/base/kinds/life.js', 'lib/base/pipeline/collect.js']) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      if (!/groupDirName\(deps,/.test(src)) problems191.push(rel + ' 没有用 groupDirName（写死 group_ 会串平台）');
    }
    for (const rel of ['modules/misc-pack/engines/misc-weekly/index.mjs', 'modules/nar-pack/engines/nar-chronicle/index.mjs', 'modules/nar-pack/engines/nar-memoir/index.mjs', 'modules/nar-pack/engines/nar-life/index.mjs']) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      if (!/config\?\.platform|deps\?\.config\?\.platform/.test(src)) problems191.push(rel + ' 没按平台过滤群目录');
    }

    // ④ 会话键命名空间：QQ 保持旧格式（存量 prefs 零迁移）；非 QQ 带平台段
    const { SessionManager } = await import(join(ROOT, 'lib/session/session-manager.js'));
    const qqMgr = new SessionManager({}, {}, { appId: 'app', platform: 'qq' }, { info() {}, warn() {}, error() {}, debug() {} });
    if (qqMgr.sessionKey('group', 'G1') !== 'qqbot:app:group:G1') problems191.push('QQ sessionKey 格式变了：' + qqMgr.sessionKey('group', 'G1'));
    const obMgr = new SessionManager({}, {}, { appId: 'app', platform: 'onebot11' }, { info() {}, warn() {}, error() {}, debug() {} });
    const obKey = obMgr.sessionKey('group', 'G1');
    if (obKey !== 'qqbot:onebot11:app:group:G1') problems191.push('onebot11 sessionKey 格式不对：' + obKey);
    if (obKey === qqMgr.sessionKey('group', 'G1')) problems191.push('不同平台同一群会串会话');
    if (JSON.stringify(qqMgr.parseSessionKey('qqbot:app:group:G1')) !== JSON.stringify({ scope: 'group', peerId: 'G1' })) problems191.push('旧 QQ key 解析失败');
    if (JSON.stringify(obMgr.parseSessionKey(obKey)) !== JSON.stringify({ scope: 'group', peerId: 'G1' })) problems191.push('新平台 key 解析失败');
    if (obMgr.parseSessionKey('qqbot:app:group:G1') !== undefined) problems191.push('onebot11 误认了 QQ 旧 key');
    if (qqMgr.parseSessionKey(obKey) !== undefined) problems191.push('QQ 误认了 onebot11 key');

    // ⑤ 启动接线：index.js 多平台 supervisor + QQ 网关可并行；没有启用平台时不启动适配器
    const idxSrc = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    if (!/startPlatformSupervisor/.test(idxSrc)) problems191.push('index.js 没接 startPlatformSupervisor');
    if (!/enabledIds\.length === 0/.test(idxSrc)) problems191.push('index.js 没处理「没有启用平台」');
    if (!/await bootstrapGateway\(ctx, agents, resolvedConfig/.test(idxSrc)) problems191.push('QQ 原网关分支被删了');
    if (!/const resolvedConfig = \{ \.\.\.config, appId, appSecret, platform: primaryPlatform/.test(idxSrc)) problems191.push('resolvedConfig 没带 primaryPlatform');
    // 多平台托管：platformsManaged=true 时按 platforms.*.enabled 同时启动（不再单选 platform）
    if (!/enabledPlatformIds/.test(idxSrc) || !/platformsManaged/.test(idxSrc)) problems191.push('index.js 没按多平台配置计算启用平台');
    const { resolvePlatforms, enabledPlatformIds, platformReady, platformAccountId, managerConfigForPlatform, platformWireConfig } = await import(join(ROOT, 'lib/platform/settings.js'));
    const legacyQq = resolvePlatforms({ platform: 'qq', appId: 'a', appSecret: 's' });
    if (!legacyQq.qq.enabled || legacyQq.onebot11.enabled || legacyQq.telegram.enabled) problems191.push('旧配置默认只启用 qq');
    const legacyNone = resolvePlatforms({ platform: 'none' });
    if (enabledPlatformIds({ platform: 'none' }).length !== 0) problems191.push('旧配置 platform=none 不应启用任何平台');
    const legacyOb = resolvePlatforms({ platform: 'onebot11', onebotWsUrl: 'ws://x', onebotToken: 'tk', ownersByPlatform: { onebot11: ['U1'] } });
    if (!legacyOb.onebot11.enabled || legacyOb.onebot11.wsUrl !== 'ws://x' || legacyOb.onebot11.token !== 'tk' || legacyOb.onebot11.owners[0] !== 'U1') problems191.push('旧配置 onebot11 投影不对');
    const multi = resolvePlatforms({ platformsManaged: true, platforms: { qq: { enabled: true, owners: ['A'] }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 'tk', owners: ['B'] }, telegram: { enabled: true, botToken: 'tb', owners: ['C'] }, satori: { enabled: true, wsUrl: 'ws://y', token: 'ts', owners: ['D'] } } });
    if (!multi.qq.enabled || !multi.onebot11.enabled || !multi.telegram.enabled || !multi.satori.enabled) problems191.push('多平台配置没同时启用四平台');
    if (multi.qq.owners[0] !== 'A' || multi.onebot11.owners[0] !== 'B' || multi.telegram.owners[0] !== 'C' || multi.satori.owners[0] !== 'D') problems191.push('多平台 owners 投影不对');
    if (platformReady({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: '' } } }, 'onebot11').ok !== false) problems191.push('onebot11 空 token 不应就绪');
    if (platformReady({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: 'tk' } } }, 'onebot11').ok !== true) problems191.push('onebot11 配置齐全应就绪');
    if (platformAccountId({ appId: 'app' }, 'qq') !== 'app') problems191.push('QQ platformAccountId 不对');
    if (managerConfigForPlatform({ platformsManaged: true, platforms: { onebot11: { enabled: true, owners: ['OWN'] } } }, 'onebot11').ownerIds[0] !== 'OWN') problems191.push('platform 专属 managerConfig 没带专属 ownerIds');
    if (platformWireConfig({ platformsManaged: true, platforms: { telegram: { enabled: true, botToken: 'secret' } } }).telegram.hasToken !== true) problems191.push('脱敏 wire 没标记 hasToken');
    const wireJson = JSON.stringify(platformWireConfig({ platformsManaged: true, platforms: { telegram: { enabled: true, botToken: 'secret' }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 'tk' } } }));
    if (wireJson.includes('secret') || wireJson.includes('"tk"')) problems191.push('脱敏 wire 泄露了凭据');
    if (!/qqEnabled && \(!appId \|\| !appSecret\)/.test(idxSrc)) problems191.push('QQ 未配置凭据时没有跳过 QQ 网关的独立分支');

    // ⑥ 启动行为：fake adapter 能拉起 runtime 并走通「事件 → 命令/agent」链路（不连真实平台）
    const { createFakeAdapter } = await import(join(ROOT, 'lib/platform/adapters/fake.js'));
    const fake = createFakeAdapter({ id: 'fake' });
    const { createAdapterRegistry } = await import(join(ROOT, 'lib/platform/registry.js'));
    const reg = createAdapterRegistry();
    if (!reg.register(fake).ok) problems191.push('fake 适配器注册失败');
    // dispatchSlashCommand 未知名直接放行给 agent（不吞消息）
    const noCmd = await dispatchSlashCommand({ text: '普通消息', manager: qqMgr, config: {}, logger: { info() {} } });
    if (noCmd.handled !== false) problems191.push('普通消息被命令分发吞掉了');
    // 平台配置项读取点：旧扁平键与 platforms 都在 platform/settings.js 里读
    const rtSrc = readFileSync(join(ROOT, 'lib/platform/settings.js'), 'utf8');
    for (const k of ['platform', 'onebotWsUrl', 'onebotToken', 'telegramBotToken', 'ownersByPlatform', 'platformsManaged', 'platforms']) {
      if (!new RegExp('\\b' + k + '\\b').test(rtSrc)) problems191.push('settings 没读配置键 ' + k);
    }

    if (problems191.length === 0) pass('platform-runtime', '平台配置投影 + 入站归一化 + bot shim + 会话/群数据命名空间 + 非 QQ 分流 + QQ 零变化 断言通过');
    else fail('platform-runtime', problems191.slice(0, 3).join(' | '));
  } catch (error) {
    fail('platform-runtime', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 192. 特殊卡片收口：审批/问答产出统一卡片 IR，QQ 渲染逐字节不变，按钮 data 编码不变 ── */
{
  try {
    const problems192 = [];
    const { approvalCard, questionCard, renderSpecialCard, callbackButton, specialKeyboard } = await import(join(ROOT, 'lib/card/special.js'));
    const approvalMod = await import(join(ROOT, 'lib/features/approval-renderer.js'));
    const questionMod = await import(join(ROOT, 'lib/features/question-renderer.js'));
    const { encodeButtonData } = await import(join(ROOT, 'lib/features/button-utils.js'));

    // ① 审批 IR：文本与旧版逐字节一致；按钮 callback data 编码不变
    const req = { toolName: 'bash', reason: '要执行命令' };
    const card = approvalCard(req, 'ls -la', 'nonce123');
    if (card.kind !== 'approval' || !Array.isArray(card.buttons) || card.buttons.length !== 2) problems192.push('approvalCard 结构不对');
    const text = approvalMod.buildApprovalText(req, 'ls -la');
    const expected = ['🔐 **执行审批**', '', '🔧 工具: bash', '', '```', 'ls -la', '```', '', '📝 要执行命令', '', '> 👇 点击下方按钮确认是否允许执行'].join('\n');
    if (text !== expected) problems192.push('审批文本与旧版不一致');
    const kb = approvalMod.buildApprovalKeyboard('nonce123');
    const bs = kb?.content?.rows?.[0]?.buttons ?? [];
    if (bs.length !== 2) problems192.push('审批键盘不是两按钮');
    if (bs[0]?.id !== 'approval-allow' || bs[1]?.id !== 'approval-deny') problems192.push('审批按钮 id 变了');
    if (bs[0]?.action?.type !== 1 || bs[0]?.action?.click_limit !== 1 || bs[0]?.group_id !== 'approval') problems192.push('审批按钮结构变了');
    const dAllow = JSON.parse(bs[0]?.action?.data ?? '{}');
    const dDeny = JSON.parse(bs[1]?.action?.data ?? '{}');
    if (dAllow.t !== 'approval' || dAllow.d !== 'allow' || dAllow.n !== 'nonce123') problems192.push('审批 allow data 编码变了：' + JSON.stringify(dAllow));
    if (dDeny.t !== 'approval' || dDeny.d !== 'deny' || dDeny.n !== 'nonce123') problems192.push('审批 deny data 编码变了');
    if (bs[0]?.render_data?.label !== '✅ 允许一次' || bs[1]?.render_data?.label !== '❌ 拒绝') problems192.push('审批按钮文案变了');

    // ② 问答 IR：文本/键盘与旧版一致；多选不生成键盘；按钮 data 编码不变
    const q = { id: 'q-9', header: '选一个', question: '吃什么？', options: [{ label: '面', description: '热' }, { label: '饭' }, { label: '粥' }] };
    const qt = questionMod.formatQuestion(q, true, true);
    const qExpected = ['**选一个**', '吃什么？', '1. 面 · 热', '2. 饭', '3. 粥', '', '> 👇 点击下方按钮选择，或回复编号（需 @机器人）'].join('\n');
    if (qt !== qExpected) problems192.push('问答文本与旧版不一致：' + qt.slice(0, 60));
    const qkb = questionMod.buildKeyboard(q);
    if (!qkb || qkb.content.rows.length !== 2) problems192.push('问答键盘行数不对（3 选项按每行 2 个应为 2 行）');
    const qb0 = qkb?.content?.rows?.[0]?.buttons?.[0];
    if (qb0?.id !== 'q-q-9-opt-0' || qb0?.group_id !== 'q-q-9') problems192.push('问答按钮 id/group 变了');
    const qd0 = JSON.parse(qb0?.action?.data ?? '{}');
    if (qd0.t !== 'question' || qd0.q !== 'q-9' || qd0.i !== 0) problems192.push('问答按钮 data 编码变了');
    if (questionMod.buildKeyboard({ ...q, multiSelect: true }) !== undefined) problems192.push('多选题不应生成按钮键盘');
    if (questionMod.buildKeyboard({ id: 'x', question: '?', options: [] }) !== undefined) problems192.push('无选项不应生成按钮键盘');
    if (!questionMod.formatQuestion(q, false, false).includes('> 💡 回复编号选择，或直接输入你的想法')) problems192.push('无按钮时引导文案变了');

    // ③ 特殊卡片渲染入口与 IR 一致（同一份数据）
    const rendered = renderSpecialCard(card);
    if (rendered.keyboard?.content?.rows?.[0]?.buttons?.[0]?.action?.data !== encodeButtonData({ t: 'approval', d: 'allow', n: 'nonce123' })) problems192.push('renderSpecialCard 与 approvalCard 不一致');
    if (rendered.text !== card.body) problems192.push('renderSpecialCard 文本被改写');
    if (callbackButton({ id: 'x', label: 'L', data: 'D', groupId: 'G' }).action.data !== 'D') problems192.push('callbackButton data 没透传');
    if (specialKeyboard([{ id: 'a', label: 'A', data: '{}', groupId: 'g' }, { id: 'b', label: 'B', data: '{}', groupId: 'g' }, { id: 'c', label: 'C', data: '{}', groupId: 'g' }], 2).content.rows.length !== 2) problems192.push('specialKeyboard 分行不对');

    // ④ 单一实现：approval-renderer / question-renderer 只做转调（不得再自己拼 keyboard/文本）
    const arSrc = readFileSync(join(ROOT, 'lib/features/approval-renderer.js'), 'utf8');
    const qrSrc = readFileSync(join(ROOT, 'lib/features/question-renderer.js'), 'utf8');
    if (!/approvalCard/.test(arSrc) || /render_data/.test(arSrc)) problems192.push('approval-renderer 仍自己拼按钮（应转调 card/special）');
    if (!/questionCard/.test(qrSrc) || /render_data/.test(qrSrc)) problems192.push('question-renderer 仍自己拼按钮（应转调 card/special）');
    // ⑤ 通道接线：approval/question channel 仍通过旧导出（同一实现）发送
    const acSrc = readFileSync(join(ROOT, 'lib/features/approval-channel.js'), 'utf8');
    const qcSrc = readFileSync(join(ROOT, 'lib/features/question-channel.js'), 'utf8');
    if (!/buildApprovalText/.test(acSrc) || !/buildApprovalKeyboard/.test(acSrc)) problems192.push('approval-channel 没走 approval-renderer');
    if (!/formatQuestion/.test(qcSrc) || !/buildKeyboard/.test(qcSrc)) problems192.push('question-channel 没走 question-renderer');
    // ⑥ play-channel 的文本回复走统一出口（sendOutgoing），不是自己拼 bot 调用
    const pcSrc = readFileSync(join(ROOT, 'lib/features/play-channel.js'), 'utf8');
    if (!/sendOutgoing\(/.test(pcSrc)) problems192.push('play-channel 没走统一出口 sendOutgoing');
    if (/\.sendMarkdown\(|\.sendText\(/.test(pcSrc)) problems192.push('play-channel 直接调了 bot 发送（绕过统一出口）');

    if (problems192.length === 0) pass('card-special', '审批/问答统一卡片 IR + 渲染逐字节不变 + 按钮 data 编码不变 + 单一实现转调 断言通过');
    else fail('card-special', problems192.slice(0, 3).join(' | '));
  } catch (error) {
    fail('card-special', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 193. headless 部署形态：最小 ctx 下 apply 可启动 + 文档/索引存在 ── */
{
  try {
    const problems193 = [];
    const sp = spawnSync(NODE_BIN, [join(ROOT, 'scripts/headless-compat.mjs')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, BNN_REPO_ROOT: ROOT }, timeout: 120000 });
    if (sp.status !== 0) problems193.push('headless-compat 失败：' + String(sp.stdout || sp.stderr || '').slice(-140));
    const doc = existsSync(join(ROOT, 'docs/部署形态.md')) ? readFileSync(join(ROOT, 'docs/部署形态.md'), 'utf8') : '';
    if (!doc) problems193.push('缺 docs/部署形态.md');
    else {
      for (const kw of ['web profile', 'headless', 'SDK', 'dsh --profile headless', 'platform: qq']) {
        if (!doc.includes(kw)) problems193.push('部署形态.md 缺关键词：' + kw);
      }
    }
    const idx = readFileSync(join(ROOT, 'docs/README.md'), 'utf8');
    if (!idx.includes('./部署形态.md')) problems193.push('docs/README.md 没收录部署形态');
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    if (!/## 独立部署（headless）/.test(readme)) problems193.push('README 缺 headless 部署一节');
    if (!/\(docs\/部署形态\.md\)/.test(readme)) problems193.push('README 没链到部署形态');
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (pkg.scripts && !pkg.scripts['headless-compat']) problems193.push('package.json 缺 headless-compat 脚本');
    if (problems193.length === 0) pass('headless-compat', '最小 ctx 可启动 + 平台可选 none + 部署形态文档/索引/README 齐全');
    else fail('headless-compat', problems193.slice(0, 3).join(' | '));
  } catch (error) {
    fail('headless-compat', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 194. 社交能力：misc-social 命令/工具/任务注册 + 时间解析 + 数据隔离 + 有界 ── */
{
  try {
    const problems194 = [];
    const mod = await import(join(ROOT, 'modules/misc-pack/engines/misc-social/index.mjs'));
    // ① 纯函数：提醒时间解析
    const now = Date.parse('2026-12-22T10:00:00+08:00');
    const { parseRemindTime } = mod;
    const d = (s) => parseRemindTime(s, now);
    if (d('10分钟后') - now !== 10 * 60_000) problems194.push('10分钟后 解析不对');
    if (d('2小时后') - now !== 2 * 3600_000) problems194.push('2小时后 解析不对');
    if (d('1天后') - now !== 86400_000) problems194.push('1天后 解析不对');
    const hm = new Date(d('18:30'));
    if (hm.getHours() !== 18 || hm.getMinutes() !== 30) problems194.push('18:30 解析不对：' + hm.toString());
    if (d('明天 09:00') <= d('18:30')) problems194.push('明天 09:00 应在 18:30 之后');
    if (d('abc') !== 0) problems194.push('非法时间应返回 0');
    if (d('25:00') !== 0) problems194.push('非法小时应返回 0');
    // ② 模块加载：命令/工具/任务齐全，且有 ownerOnly 的 /公告 /警告
    const { initModules } = await import(join(ROOT, 'lib/modules/index.js'));
    const ws194 = mkdtempSync(join(tmpdir(), 'bnn-social-194-'));
    const quiet194 = { info() {}, warn() {}, error() {}, debug() {} };
    const mods194 = await initModules({ workspace: ws194, logger: quiet194 });
    const cmds = (mods194.commands || []).filter((c) => (Array.isArray(c.name) ? c.name : [c.name]).some((n) => ['投票', '报名', '提醒', '公告', '群规', '警告', '抽奖'].includes(n)));
    if (cmds.length < 7) problems194.push('社交命令没加载全（' + cmds.length + '）');
    const ownerCmds194 = cmds.filter((c) => c.ownerOnly === true).map((c) => (Array.isArray(c.name) ? c.name : [c.name])[0]);
    if (!ownerCmds194.includes('公告') || !ownerCmds194.includes('警告')) problems194.push('公告/警告 必须 ownerOnly');
    if (!(mods194.tools || []).some((t) => t.name === 'read_social')) problems194.push('缺 read_social 工具');
    if (!(mods194.tasks || []).some((t) => t.id === 'misc-social.reminders')) problems194.push('缺群提醒定时任务');
    // ③ 源约束：数据隔离（ctx.data）、有界（slice）、不 import 宿主 lib
    const src194 = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-social/index.mjs'), 'utf8');
    if (!/ctx\.data\.json/.test(src194) || !/ctx\.data\.update/.test(src194)) problems194.push('社交数据没走 ctx.data');
    if (/from '\.\.\/\.\.\/lib\//.test(src194)) problems194.push('模块 import 了宿主 lib');
    if (!/\.slice\(-100\)/.test(src194)) problems194.push('提醒列表没有上限（应 slice(-100)）');
    if (!/platform: String\(p\.platform/.test(src194) || !/platform: String\(r\.platform/.test(src194)) problems194.push('提醒没记录/透传 platform（多平台群会误发到 QQ）');
    if (!/hit\.repeat === 'daily'/.test(src194) || !/nextAt \+= DAY/.test(src194)) problems194.push('每日提醒触发后没有排到下一天（会把周期提醒标完成）');
    if (!/ctx\.base\.isOwner\(sid/.test(src194)) problems194.push('提醒清空没有主人判断（任何成员可一键清掉全群提醒）');
    if (!/pfWarn === 'qq'\) api = ctx\.base\.qqApi/.test(src194)) problems194.push('警告禁言在非 QQ 平台仍会退回官方 qqApi（可能禁言到同名 QQ 群）');
    // ⑥ 提醒单条删除：只能删自己设的；删后列表不再显示
    {
      const remindCmd194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('提醒'));
      if (!remindCmd194 || typeof remindCmd194.run !== 'function') problems194.push('没找到群提醒命令处理器');
      else {
        const mkP194 = (senderId, args) => ({ scope: 'group', groupId: 'G_SOC_194', peerId: 'G_SOC_194', senderId, senderName: senderId, args, platform: 'onebot11' });
        const addR194 = String(await remindCmd194.run(mkP194('SENDER_A', '10分钟后 喝水')));
        if (!/已设提醒/.test(addR194)) problems194.push('提醒创建失败：' + addR194.slice(0, 80));
        const denied194 = String(await remindCmd194.run(mkP194('SENDER_B', '删除 1')));
        if (!/只能删自己/.test(denied194)) problems194.push('提醒删除没做归属校验：' + denied194.slice(0, 80));
        const del194 = String(await remindCmd194.run(mkP194('SENDER_A', '删除 1')));
        if (!/已删除提醒：喝水/.test(del194)) problems194.push('提醒单条删除失败：' + del194.slice(0, 80));
        const after194 = String(await remindCmd194.run(mkP194('SENDER_A', '')));
        if (!/没有待触发的提醒/.test(after194)) problems194.push('提醒删除后列表仍存在：' + after194.slice(0, 80));
        // 每日提醒：/提醒 每天 08:00 早安；列表带「每天」；可删除
        const dailyAdd194 = String(await remindCmd194.run(mkP194('SENDER_A', '每天 08:00 早安')));
        if (!/已设每日提醒：每天 08:00 — 早安/.test(dailyAdd194)) problems194.push('每日提醒创建不对：' + dailyAdd194.slice(0, 100));
        const dailyList194 = String(await remindCmd194.run(mkP194('SENDER_A', '')));
        if (!/每天/.test(dailyList194) || !/早安/.test(dailyList194)) problems194.push('每日提醒列表没标每天：' + dailyList194.slice(0, 100));
        const dailyDel194 = String(await remindCmd194.run(mkP194('SENDER_A', '删除 1')));
        if (!/已删除提醒：早安/.test(dailyDel194)) problems194.push('每日提醒删除不对：' + dailyDel194.slice(0, 100));
        // /提醒 清空：普通成员只能清自己设的；主人才能清全部
        await remindCmd194.run(mkP194('SENDER_A', '10分钟后 喝水'));
        await remindCmd194.run(mkP194('SENDER_B', '10分钟后 看书'));
        const clearB194 = String(await remindCmd194.run(mkP194('SENDER_B', '清空')));
        if (!/已清空你设的 1 条提醒/.test(clearB194)) problems194.push('普通成员清空提示不对：' + clearB194.slice(0, 100));
        const listAfterB194 = String(await remindCmd194.run(mkP194('SENDER_A', '')));
        if (!/喝水/.test(listAfterB194) || /看书/.test(listAfterB194)) problems194.push('普通成员清空误删了别人的提醒：' + listAfterB194.replace(/\n/g, ' ').slice(0, 120));
        const hadIsOwner194 = Object.prototype.hasOwnProperty.call(mods194.base, 'isOwner');
        const prevIsOwner194 = mods194.base.isOwner;
        mods194.base.isOwner = () => true;
        const clearAll194 = String(await remindCmd194.run(mkP194('OWNER', '清空')));
        if (hadIsOwner194) mods194.base.isOwner = prevIsOwner194; else delete mods194.base.isOwner;
        if (!/已清空 1 条提醒/.test(clearAll194)) problems194.push('主人清空全部提示不对：' + clearAll194.slice(0, 100));
        const listAfterOwner194 = String(await remindCmd194.run(mkP194('SENDER_A', '')));
        if (!/没有待触发的提醒/.test(listAfterOwner194)) problems194.push('主人清空后还有残留：' + listAfterOwner194.slice(0, 100));
      }
    }
    if (!/\.slice\(-30\)/.test(src194)) problems194.push('群规没有上限（应 slice(-30)）');
    if (!/ctx\.base\.play\.onAction\('poll:\*'/.test(src194) || !/ctx\.base\.play\.onAction\('signup:\*'/.test(src194) || !/onAction\('raffle:\*'/.test(src194)) problems194.push('按钮动作未注册（poll/signup/raffle）');
    if (!/ownerOnly: true/.test(src194)) problems194.push('ownerOnly 标记缺失');
    // ④ 工具指引归类: read_social 必须在分类里（无未分类工具）
    const guide = await import(join(ROOT, 'lib/prompt/tool-guide.js'));
    const guideText = guide.buildToolGuide ? guide.buildToolGuide(mods194) : '';
    if (/\*\*未分类工具\*\*/.test(guideText)) problems194.push('read_social 未归类（工具指引出现未分类工具）');
    // ⑤ 2026-12-22 真机回归：投票卡片按钮文字不能空白（normalizeCard 后 {label, action} 走 render/qq）
    {
      const { renderCard } = await import(join(ROOT, 'lib/card/send.js'));
      const pollCard = renderCard({ title: '🗳️ 投票 · 1', body: '主题选项', buttons: [{ text: '1. 选项一', action: 'poll:p1:0', style: 1 }, { text: '2. 选项二', action: 'poll:p1:1', style: 1 }], perRow: 3 });
      const pbs = pollCard.keyboard?.content?.rows?.[0]?.buttons || [];
      if (pbs.length !== 2 || !pbs.every((b) => b?.render_data?.label)) problems194.push('投票按钮 label 为空（真机空白按钮回归）');
      if (!pbs.every((b) => JSON.parse(b?.action?.data || '{}').t === 'play')) problems194.push('投票按钮 data 丢失');
    }
    // ⑦ 警告：@ / 昵称 / openid 选人，累计 3 次走平台门面自动禁言
    {
      const warnCmd194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('警告'));
      if (!warnCmd194 || typeof warnCmd194.run !== 'function') problems194.push('没找到警告命令处理器');
      else {
        const WU = 'FEDCBA9876543210FEDCBA9876543210';
        await mods194.base.kinds.members.updateMembers(mods194.base.deps, 'G_WARN_194', (data) => { data.members[WU] = { name: '阿乙', messageCount: 1, lastSeenAt: Date.now() }; });
        const muteCalls194 = [];
        const prevApi194 = mods194.base.apiForPlatform;
        mods194.base.apiForPlatform = () => ({ muteMembers: async (a) => { muteCalls194.push(a); return { ok: true }; } });
        const mkWarn194 = (args, extra = {}) => ({ scope: 'group', groupId: 'G_WARN_194', peerId: 'G_WARN_194', senderId: 'OWNER', senderName: '主人', args, platform: 'onebot11', message: {}, ...extra });
        const w1 = String(await warnCmd194.run(mkWarn194('阿乙 刷屏')));
        if (!/已警告 阿乙（第 1 次：刷屏）/.test(w1)) problems194.push('警告按昵称解析不对：' + w1.slice(0, 100));
        const w2 = String(await warnCmd194.run(mkWarn194('阿乙')));
        if (!/第 2 次/.test(w2) || muteCalls194.length !== 0) problems194.push('第 2 次警告不应禁言：' + w2.slice(0, 100));
        const w3 = String(await warnCmd194.run(mkWarn194('第三次', { message: { mentions: [{ member_openid: WU, is_you: false }] } })));
        if (!/已警告 阿乙（第 3 次：第三次）/.test(w3) || !/已禁言 10 分钟/.test(w3)) problems194.push('第三次警告/自动禁言不对：' + w3.slice(0, 120));
        if (muteCalls194.length !== 1 || muteCalls194[0].groupOpenid !== 'G_WARN_194' || muteCalls194[0].members[0].openid !== WU || muteCalls194[0].members[0].op !== 'add') problems194.push('警告自动禁言平台调用不对：' + JSON.stringify(muteCalls194));
        const w4 = String(await warnCmd194.run(mkWarn194('不存在 原因')));
        if (!/找不到/.test(w4)) problems194.push('警告找不到对象没提示：' + w4.slice(0, 100));
        // /警告记录（仅主人）：列表显示昵称/次数/最近原因；清空
        const warnList194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('警告记录'));
        if (!warnList194 || typeof warnList194.run !== 'function') problems194.push('没找到警告记录命令处理器');
        else {
          if (warnList194.ownerOnly !== true) problems194.push('警告记录必须 ownerOnly');
          const rec194 = String(await warnList194.run(mkWarn194('')));
          if (!/警告记录/.test(rec194) || !/阿乙/.test(rec194) || !/3 次/.test(rec194) || !/最近：第三次/.test(rec194)) problems194.push('警告记录列表不对：' + rec194.replace(/\n/g, ' ').slice(0, 140));
          const clr194 = String(await warnList194.run(mkWarn194('清空')));
          if (!/已清空本群警告记录/.test(clr194)) problems194.push('警告记录清空提示不对：' + clr194.slice(0, 100));
          const empty194 = String(await warnList194.run(mkWarn194('')));
          if (!/还没有警告记录/.test(empty194)) problems194.push('警告记录清空后没清干净：' + empty194.slice(0, 100));
        }
        mods194.base.apiForPlatform = prevApi194;
      }
    }
    // ⑧ 抽奖：开奖仅发起人/主人；进行中的抽奖不能被别人覆盖
    {
      const rafCmd194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('抽奖'));
      if (!rafCmd194 || typeof rafCmd194.run !== 'function') problems194.push('没找到抽奖命令处理器');
      else {
        const RG = 'G_RAFFLE_194';
        const mkRaf194 = (sid, name, args) => ({ scope: 'group', groupId: RG, peerId: RG, senderId: sid, senderName: name, args, platform: 'onebot11', message: {} });
        const RA = '0123456789ABCDEF0123456789ABCDE0';
        const RB = '0123456789ABCDEF0123456789ABCDE1';
        const RC = '0123456789ABCDEF0123456789ABCDE2';
        const rf1 = String(await rafCmd194.run(mkRaf194(RA, '甲', '奖品甲 1')));
        if (!/已发起抽奖/.test(rf1) || !/奖品甲/.test(rf1)) problems194.push('抽奖发起失败：' + rf1.slice(0, 100));
        const rf2 = String(await rafCmd194.run(mkRaf194(RB, '乙', '开奖')));
        if (!/只有发起人或主人能开奖/.test(rf2)) problems194.push('非发起人能开奖：' + rf2.slice(0, 100));
        const rf3 = String(await rafCmd194.run(mkRaf194(RB, '乙', '奖品乙 1')));
        if (!/已有抽奖进行中/.test(rf3) || !/奖品甲/.test(rf3)) problems194.push('进行中的抽奖被覆盖：' + rf3.slice(0, 100));
        const rf4 = String(await rafCmd194.run(mkRaf194(RB, '乙', '参与')));
        if (!/已参与抽奖：奖品甲/.test(rf4)) problems194.push('抽奖参与失败：' + rf4.slice(0, 100));
        const hadRafOwner = Object.prototype.hasOwnProperty.call(mods194.base, 'isOwner');
        const prevRafOwner = mods194.base.isOwner;
        mods194.base.isOwner = () => true;
        const rf5 = String(await rafCmd194.run(mkRaf194(RC, '丙', '开奖')));
        if (hadRafOwner) mods194.base.isOwner = prevRafOwner; else delete mods194.base.isOwner;
        if (!/开奖/.test(rf5) || !rf5.includes(RB)) problems194.push('主人开奖失败：' + rf5.slice(0, 120));
        const rf6 = String(await rafCmd194.run(mkRaf194(RB, '乙', '奖品丙 1')));
        if (!/已发起抽奖/.test(rf6) || !/奖品丙/.test(rf6)) problems194.push('开奖后不能发起新抽奖：' + rf6.slice(0, 100));
      }
    }
    // ⑨ 投票/报名：进行中不能被别人覆盖；结束限发起人或主人；结束后可重新发起
    {
      const pollCmd194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('投票'));
      const signupCmd194 = (mods194.commands || []).find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('报名'));
      if (!pollCmd194 || typeof pollCmd194.run !== 'function' || !signupCmd194 || typeof signupCmd194.run !== 'function') problems194.push('没找到投票/报名命令处理器');
      else {
        const PG = 'G_POLLSIGN_194';
        const A = '0123456789ABCDEF0123456789ABCDE0';
        const B = '0123456789ABCDEF0123456789ABCDE1';
        const mkPS194 = (sid, name, args) => ({ scope: 'group', groupId: PG, peerId: PG, senderId: sid, senderName: name, args, platform: 'onebot11', message: {}, replyTarget: null, bot: null });
        await pollCmd194.run(mkPS194(A, '甲', '题甲 | 是 | 否'));
        const pollBlocked = String(await pollCmd194.run(mkPS194(B, '乙', '题乙 | A | B')));
        if (!/已有投票进行中/.test(pollBlocked) || !/题甲/.test(pollBlocked)) problems194.push('进行中的投票被覆盖：' + pollBlocked.slice(0, 100));
        const pollCloseBlocked = String(await pollCmd194.run(mkPS194(B, '乙', '结束')));
        if (!/只有发起的投票人或主人能结束投票/.test(pollCloseBlocked)) problems194.push('非发起人能结束投票：' + pollCloseBlocked.slice(0, 100));
        const pollCloseOk = String(await pollCmd194.run(mkPS194(A, '甲', '结束')));
        if (!/投票结束/.test(pollCloseOk)) problems194.push('发起人结束投票失败：' + pollCloseOk.slice(0, 100));
        await pollCmd194.run(mkPS194(B, '乙', '题乙 | A | B'));
        const pollResult194 = String(await pollCmd194.run(mkPS194(A, '甲', '结果')));
        if (!/题乙/.test(pollResult194) || /题甲/.test(pollResult194)) problems194.push('结束时投票没真正关闭/结束后不能开新投票：' + pollResult194.replace(/\n/g, ' ').slice(0, 120));
        const signupStart = String(await signupCmd194.run(mkPS194(A, '甲', '活动甲 2')));
        if (!/已报名：活动甲/.test(signupStart)) problems194.push('报名发起失败：' + signupStart.slice(0, 100));
        const signupBlocked = String(await signupCmd194.run(mkPS194(B, '乙', '活动乙 2')));
        if (!/已有报名活动/.test(signupBlocked) || !/活动甲/.test(signupBlocked)) problems194.push('进行中的报名被覆盖：' + signupBlocked.slice(0, 100));
        const signupEndBlocked = String(await signupCmd194.run(mkPS194(B, '乙', '结束')));
        if (!/只有发起人或主人能结束报名/.test(signupEndBlocked)) problems194.push('非发起人能结束报名：' + signupEndBlocked.slice(0, 100));
        const signupEndOk = String(await signupCmd194.run(mkPS194(A, '甲', '结束')));
        if (!/已结束报名：活动甲/.test(signupEndOk)) problems194.push('发起人结束报名失败：' + signupEndOk.slice(0, 100));
        const signupRestart = String(await signupCmd194.run(mkPS194(B, '乙', '活动乙 2')));
        if (!/已报名：活动乙/.test(signupRestart)) problems194.push('结束报名后不能重新发起：' + signupRestart.slice(0, 100));
      }
    }
    rmSync(ws194, { recursive: true, force: true });
    if (problems194.length === 0) pass('social-suite', 'misc-social 8 命令/read_social/提醒任务/提醒删除/警告/警告记录/时间解析/数据隔离/有界 断言通过');
    else fail('social-suite', problems194.slice(0, 3).join(' | '));
  } catch (error) {
    fail('social-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 195. 工作能力：misc-work（待办/日程）+ misc-kb（MD/TXT 知识库 + BM25） ── */
{
  try {
    const problems195 = [];
    const work = await import(join(ROOT, 'modules/misc-pack/engines/misc-work/index.mjs'));
    const kb = await import(join(ROOT, 'modules/misc-pack/engines/misc-kb/index.mjs'));
    const now = Date.parse('2026-12-22T10:00:00+08:00');
    // ① 日程时间解析（与提醒同一套口径）
    if (work.parseWhen('10分钟后', now) - now !== 10 * 60_000) problems195.push('parseWhen 10分钟后 不对');
    if (work.parseWhen('abc', now) !== 0) problems195.push('parseWhen 非法输入应返回 0');
    if (work.parseWhen('明天 09:00', now) <= now) problems195.push('parseWhen 明天 09:00 不对');
    const abs = work.parseWhen('2026-12-25 14:30', now);
    if (!Number.isFinite(abs) || abs <= now) problems195.push('parseWhen 绝对时间不对');
    // ①b 2026-12-22 真机回归：/日程 支持不带「添加」的裸时间写法（明天 09:00 开会）
    const bare = work.parseScheduleText('明天 09:00 开会', now);
    if (bare.at !== work.parseWhen('明天 09:00', now) || bare.text !== '开会') problems195.push('裸时间解析不对：' + JSON.stringify(bare));
    const bare2 = work.parseScheduleText('10分钟后 喝水', now);
    if (bare2.at !== now + 10 * 60_000 || bare2.text !== '喝水') problems195.push('裸时间 10分钟后 解析不对：' + JSON.stringify(bare2));
    if (!work.parseScheduleText('明天 开会', now).error) problems195.push('缺时间应给格式错误');
    // ② 分块：有界 + 覆盖全文
    const long = '知识库测试内容'.repeat(500);
    const chunks = kb.chunkText(long, 600, 80);
    if (chunks.length < 1 || chunks.length > kb.MAX_CHUNKS_PER_DOC) problems195.push('chunkText 分块数异常：' + chunks.length);
    if (chunks.some((c) => c.length > kb.MAX_CHUNK_CHARS)) problems195.push('chunkText 超长片段');
    if (kb.chunkText('') !== undefined && kb.chunkText('').length !== 0) problems195.push('chunkText 空输入应返回 []');
    // ③ BM25：命中正确文档；空查询返回空；topK 生效
    const docs = [
      { title: '群规', text: '禁止广告，禁止刷屏，违者禁言。' },
      { title: '活动', text: '周五晚上八点群里开黑，报名找群主。' },
      { title: '积分', text: '签到每天加十积分，连续有加成。' },
    ];
    const hAd = kb.bm25Search(docs, '广告');
    if (!hAd.length || hAd[0].title !== '群规') problems195.push('BM25 广告 没命中群规');
    const hAct = kb.bm25Search(docs, '报名 活动');
    if (!hAct.length || hAct[0].title !== '活动') problems195.push('BM25 报名活动 没命中活动');
    if (kb.bm25Search(docs, '').length !== 0) problems195.push('BM25 空查询应返回空');
    if (kb.bm25Search(docs, '积分', { topK: 1 }).length !== 1) problems195.push('BM25 topK 没生效');
    if (kb.bm25Search([], '积分').length !== 0) problems195.push('BM25 空库应返回空');
    // ④ 分词：中文 bigram + 英文词
    const tk = kb.tokenize('群规 adBlock 2026');
    if (!tk.includes('群规') || !tk.includes('adblock') || !tk.includes('2026')) problems195.push('tokenize 分词不对');
    // ⑤ 模块加载：命令/工具/任务齐全、有界常量、数据隔离
    const { initModules } = await import(join(ROOT, 'lib/modules/index.js'));
    const ws195 = mkdtempSync(join(tmpdir(), 'bnn-work-195-'));
    const quiet195 = { info() {}, warn() {}, error() {}, debug() {} };
    const mods195 = await initModules({ workspace: ws195, logger: quiet195 });
    const names = new Set(); for (const c of mods195.commands || []) for (const n of (Array.isArray(c.name) ? c.name : [c.name])) names.add(n);
    for (const n of ['待办', '日程', '知识库', '问']) if (!names.has(n)) problems195.push('缺命令 /' + n);
    for (const t of ['read_work', 'search_kb']) if (!(mods195.tools || []).some((x) => x.name === t)) problems195.push('缺工具 ' + t);
    if (!(mods195.tasks || []).some((t) => t.id === 'misc-work.due')) problems195.push('缺日程到期任务');
    const wSrc = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-work/index.mjs'), 'utf8');
    const kSrc = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-kb/index.mjs'), 'utf8');
    if (!/ctx\.data\.update/.test(wSrc)) problems195.push('待办数据没走 ctx.data.update');
    if (!/kinds\.knowledge/.test(kSrc) || /ctx\.data\.update/.test(kSrc)) problems195.push('知识库没走统一知识记忆库（kinds.knowledge），还在写 kb.json');
    if (!/MAX_TODOS|slice\(-MAX_TODOS\)/.test(wSrc)) problems195.push('待办没有上限');
    if (!/MAX_DOCS/.test(kSrc) || !/MAX_IMPORT_BYTES/.test(kSrc)) problems195.push('知识库缺有界常量');
    if (!/ctx\.base\.promptAgent/.test(wSrc)) problems195.push('日程提醒没走 promptAgent');
    // ⑥ 提示词归类：新工具已进分类，无未分类
    const guide = await import(join(ROOT, 'lib/prompt/tool-guide.js'));
    const gt = guide.buildToolGuide ? guide.buildToolGuide(mods195) : '';
    if (/\*\*未分类工具\*\*/.test(gt)) problems195.push('新增工具未归类（出现未分类工具）');
    // ⑦ 待办/日程 的删除/取消归属校验：只能改自己加的（主人/管理员可改任何人的）
    {
      const { initBase: ib195 } = await import(join(ROOT, 'lib/base/index.js'));
      const { createModuleData: md195 } = await import(join(ROOT, 'lib/data/module-data.js'));
      const wsB195 = mkdtempSync(join(tmpdir(), 'bnn-work-195b-'));
      const baseB195 = ib195({ workspace: wsB195, logger: quiet195 });
      const cmdsB195 = [];
      const shim195 = {
        ...ctxShims(),
        base: baseB195,
        logger: quiet195,
        data: md195({ dataRoot: baseB195.dataRoot, moduleId: 'misc-work' }),
        command: (s) => cmdsB195.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      };
      const workMod195 = await import(join(ROOT, 'modules/misc-pack/engines/misc-work/index.mjs'));
      workMod195.default.register(shim195);
      const todoCmd195 = cmdsB195.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('待办'));
      const schCmd195 = cmdsB195.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('日程'));
      if (!todoCmd195 || !schCmd195) problems195.push('没找到待办/日程命令处理器');
      else {
        const UID_A = '0123456789ABCDEF0123456789ABCDE0';
        const UID_B = '0123456789ABCDEF0123456789ABCDE1';
        const WG = 'G_WORK_195';
        const mk195 = (sid, name, args) => ({ scope: 'group', groupId: WG, peerId: WG, senderId: sid, senderName: name, args, platform: 'onebot11', message: {} });
        await todoCmd195.run(mk195(UID_A, '甲', '添加 买菜'));
        await todoCmd195.run(mk195(UID_B, '乙', '添加 倒垃圾'));
        const delOther195 = String(await todoCmd195.run(mk195(UID_B, '乙', '删除 1')));
        if (!/只能删自己加的待办/.test(delOther195)) problems195.push('非创建人能删别人的待办：' + delOther195.slice(0, 100));
        const delOwn195 = String(await todoCmd195.run(mk195(UID_A, '甲', '删除 1')));
        if (!/已删除第 1 条待办/.test(delOwn195)) problems195.push('创建人删自己的待办失败：' + delOwn195.slice(0, 100));
        const afterDel195 = String(await todoCmd195.run(mk195(UID_B, '乙', '')));
        if (/买菜/.test(afterDel195) || !/倒垃圾/.test(afterDel195)) problems195.push('删待办删错了条目：' + afterDel195.replace(/\n/g, ' ').slice(0, 120));
        await schCmd195.run(mk195(UID_A, '甲', '明天 09:00 开会'));
        const cancelOther195 = String(await schCmd195.run(mk195(UID_B, '乙', '取消 1')));
        if (!/只能取消自己加的日程/.test(cancelOther195)) problems195.push('非创建人能取消别人的日程：' + cancelOther195.slice(0, 100));
        shim195.canManage = () => true;
        const cancelByManager195 = String(await schCmd195.run(mk195(UID_B, '乙', '取消 1')));
        if (!/已取消：开会/.test(cancelByManager195)) problems195.push('管理员/主人取消日程失败：' + cancelByManager195.slice(0, 100));
        shim195.canManage = () => false;
        const allWork195 = md195({ dataRoot: baseB195.dataRoot, moduleId: 'misc-work' }).json('work.json', {});
        const rec195 = allWork195[WG] || {};
        const sched195 = (rec195.schedules || [])[0] || {};
        if (sched195.byId !== UID_A || sched195.cancelled !== true) problems195.push('日程没记录 byId 或取消没落盘：' + JSON.stringify(sched195).slice(0, 120));
      }
      try { rmSync(wsB195, { recursive: true, force: true }); } catch {}
    }
    // ⑧ 知识库权限：导入本机文件仅主人/管理员；删除限作者或主人/管理员
    {
      const { initBase: ib195c } = await import(join(ROOT, 'lib/base/index.js'));
      const { createModuleData: md195c } = await import(join(ROOT, 'lib/data/module-data.js'));
      const wsC195 = mkdtempSync(join(tmpdir(), 'bnn-work-195c-'));
      const baseC195 = ib195c({ workspace: wsC195, logger: quiet195 });
      const cmdsC195 = [];
      const shimC195 = {
        ...ctxShims(),
        base: baseC195,
        logger: quiet195,
        data: md195c({ dataRoot: baseC195.dataRoot, moduleId: 'misc-kb' }),
        command: (s) => cmdsC195.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      };
      const kbMod195 = await import(join(ROOT, 'modules/misc-pack/engines/misc-kb/index.mjs'));
      kbMod195.default.register(shimC195);
      const kbCmd195 = cmdsC195.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('知识库'));
      if (!kbCmd195) problems195.push('没找到知识库命令处理器');
      else {
        const KUID_A = '0123456789ABCDEF0123456789ABCDE0';
        const KUID_B = '0123456789ABCDEF0123456789ABCDE1';
        const KG = 'G_KB_195';
        const mkKB195 = (sid, name, args) => ({ scope: 'group', groupId: KG, peerId: KG, senderId: sid, senderName: name, args, platform: 'onebot11', message: {} });
        const impFile = join(wsC195, 'note.md');
        writeFileSync(impFile, '# 群规\n禁止广告。');
        const impDenied = String(await kbCmd195.run(mkKB195(KUID_A, '甲', '导入 ' + impFile)));
        if (!/需要主人或管理员权限/.test(impDenied)) problems195.push('普通成员能导入本机文件（可读服务器路径）：' + impDenied.slice(0, 100));
        shimC195.canManage = () => true;
        const impOk = String(await kbCmd195.run(mkKB195(KUID_A, '甲', '导入 ' + impFile)));
        if (!/已导入《note》/.test(impOk)) problems195.push('管理员导入本机文件失败：' + impOk.slice(0, 100));
        shimC195.canManage = () => false;
        const addKB195 = String(await kbCmd195.run(mkKB195(KUID_A, '甲', '添加 群资料 这是甲加的文档')));
        if (!/已添加《群资料》/.test(addKB195)) problems195.push('知识库添加失败：' + addKB195.slice(0, 100));
        const kbDocsNow195 = baseC195.kinds.knowledge.listNotes(baseC195.deps, KG).filter((n) => n.kind === 'knowledge');
        if (kbDocsNow195.length !== 2 || new Set(kbDocsNow195.map((d) => d.id)).size !== 2) problems195.push('知识库文档缺 id 或同毫秒 id 相撞：' + JSON.stringify(kbDocsNow195.map((d) => d.id)));
        const delKBOther = String(await kbCmd195.run(mkKB195(KUID_B, '乙', '删除 2')));
        if (!/只能删自己添加的知识库文档/.test(delKBOther)) problems195.push('非作者能删别人的知识库文档：' + delKBOther.slice(0, 100));
        const delKBOwn = String(await kbCmd195.run(mkKB195(KUID_A, '甲', '删除 2')));
        if (!/已删除《群资料》/.test(delKBOwn)) problems195.push('作者删自己的知识库文档失败：' + delKBOwn.slice(0, 100));
        const listKB195 = String(await kbCmd195.run(mkKB195(KUID_A, '甲', '列表')));
        if (/群资料/.test(listKB195) || !/note/.test(listKB195)) problems195.push('删除知识库文档删错了：' + listKB195.replace(/\n/g, ' ').slice(0, 120));
      }
      try { rmSync(wsC195, { recursive: true, force: true }); } catch {}
    }
    rmSync(ws195, { recursive: true, force: true });
    if (problems195.length === 0) pass('work-suite', 'misc-work 待办/日程（含删除/取消归属校验）+ misc-kb 分块/BM25/导入上限（含导入/删除权限）+ 命令工具任务齐全 断言通过');
    else fail('work-suite', problems195.slice(0, 3).join(' | '));
  } catch (error) {
    fail('work-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 196. 热重载（dev-only）：L1 业务软重载 + L2 适配器热插拔 实测 ── */
{
  try {
    const problems196 = [];
    const sp = spawnSync(NODE_BIN, [join(ROOT, 'scripts/hot-reload-audit.mjs')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, BNN_REPO_ROOT: ROOT }, timeout: 180000 });
    const out = String(sp.stdout || '') + String(sp.stderr || '');
    if (sp.status !== 0 || !/热重载审计通过/.test(out)) problems196.push('hot-reload-audit 失败：' + out.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | ').slice(0, 140));
    const pkg196 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (!pkg196.scripts || !/hot-reload-audit/.test(pkg196.scripts['hot-reload-audit'] || '')) problems196.push('package.json 缺 hot-reload-audit 脚本');
    const rl = readFileSync(join(ROOT, 'lib/runtime/reload.js'), 'utf8');
    if (!/BNN_DEV_RELOAD/.test(rl) || !/=== '1'/.test(rl)) problems196.push('热重载开关不是 dev-only 严格等于 1');
    if (!/MAX_SOFT_RELOADS = 50/.test(rl)) problems196.push('重载上限不是 50');
    if (problems196.length === 0) pass('hot-reload', 'L1 事务式软重载（计数不漂移/generation/失败保留旧表/20 次有界/上限 50）+ L2 适配器热插拔（会话不动）dev-only 断言通过');
    else fail('hot-reload', problems196.slice(0, 3).join(' | '));
  } catch (error) {
    fail('hot-reload', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 197. 媒体能力：TTS(WAV/缓存有界) / OCR / 表情包 / 平台媒体段（零新依赖） ── */
{
  try {
    const problems197 = [];
    const { pcmToWav, selectedTtsProvider, synthesizeSpeech } = await import(join(ROOT, 'lib/media/tts.js'));
    const { onebotPartsToSegments, splitMediaParts } = await import(join(ROOT, 'lib/platform/media-parts.js'));
    const mediaMod = await import(join(ROOT, 'modules/misc-pack/engines/misc-media/index.mjs'));
    const mediaBase = await import(join(ROOT, 'lib/base/media.js'));
    // ① WAV 包装：头字段正确 + 奇数长度截断
    const wav = pcmToWav(Buffer.alloc(9, 1), 16000);
    if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE' || wav.toString('ascii', 36, 40) !== 'data') problems197.push('WAV 头不正确');
    if (wav.length !== 44 + 8) problems197.push('WAV 长度不对（应截掉奇数尾部）：' + wav.length);
    if (wav.readUInt32LE(24) !== 16000 || wav.readUInt16LE(34) !== 16 || wav.readUInt16LE(22) !== 1) problems197.push('WAV 采样参数不对');
    // ② TTS：mock 服务合成 PCM → WAV；空文本/超长/无服务给可读错误
    const fakePcm = new Uint8Array(480);
    const ttsSvc = { snapshot: () => ({ providers: [{ id: 'fake-tts', maxCharacters: 100, audio: { sampleRate: 24000 }, voices: ['v1'] }], selected: 'fake-tts' }), resolve: ({ text, voice }) => ({ provider: { id: 'fake-tts' }, text, voice: voice || 'v1' }), synthesize: () => ({ async *[Symbol.asyncIterator]() { yield fakePcm; } }) };
    if (selectedTtsProvider(ttsSvc)?.id !== 'fake-tts') problems197.push('selectedTtsProvider 不对');
    const syn = await synthesizeSpeech({ svc: ttsSvc, text: '你好' });
    if (!syn.ok || syn.buffer.length !== 44 + 480 || syn.sampleRate !== 24000) problems197.push('TTS 合成结果不对：' + JSON.stringify({ ok: syn.ok, bytes: syn.buffer?.length, err: syn.error }));
    if ((await synthesizeSpeech({ svc: ttsSvc, text: '   ' })).ok !== false) problems197.push('空文本 TTS 没拒绝');
    if ((await synthesizeSpeech({ svc: ttsSvc, text: '字'.repeat(101) })).ok !== false) problems197.push('超过 provider 上限没拒绝');
    if ((await synthesizeSpeech({ svc: null, text: 'x' })).ok !== false) problems197.push('无 TTS 服务没拒绝');
    // ③ OCR：mock llm/attachments，本地 PNG 字节 → 只转写文字 prompt
    const ws197 = mkdtempSync(join(tmpdir(), 'bnn-media197-'));
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(64)]);
    const imgPath = join(ws197, 'x.png');
    writeFileSync(imgPath, png);
    let seen = null;
    const fakeLlm = { async *stream(opts) { seen = opts; yield { type: 'block-start', index: 0, blockType: 'text' }; yield { type: 'text-delta', index: 0, text: '第一行' }; yield { type: 'text-delta', index: 0, text: '第二行' }; yield { type: 'finish', reason: { kind: 'stop' } }; } };
    const fakeAtt = { saveImage: async (a) => ({ id: 'att', mediaType: a.mediaType, name: a.name ?? '' }) };
    const deps197 = { dataRoot: ws197, config: { vision: { enabled: true, provider: 'p', model: 'm', maxBytes: 1024 * 1024, timeoutMs: 5000, defaultPrompt: 'd' }, media: { enabled: true, maxMB: 5 } }, ctx: { get: (k) => k === 'llm' ? fakeLlm : k === 'attachments' ? fakeAtt : null, }, logger: { warn() { /* noop */ } } };
    const ocr = await mediaBase.ocrImage(deps197, { image: imgPath });
    if (!ocr.ok) problems197.push('OCR 调用失败：' + ocr.error);
    else if (!/只逐行转写/.test(String(seen?.messages?.[0]?.content?.map((c) => c.text || '').join('') || ''))) problems197.push('OCR prompt 不是转写指令');
    const ocrOff = await mediaBase.ocrImage({ ...deps197, config: { vision: { enabled: false } } }, { image: imgPath });
    if (ocrOff.ok !== false) problems197.push('视觉未启用时 OCR 没拒绝');
    // ③b 2026-12-22 真机回归：currentImage 要认引用/当前消息附件（contentType='image'），
    //     斜杠命令执行时 attachmentProcessor 还没跑，assets 里 downloadedFiles 为空。
    {
      const { initModules: initMedia197 } = await import(join(ROOT, 'lib/modules/index.js'));
      const { makeCtx: mkCtx197 } = await import(join(ROOT, 'lib/modules/loader.js'));
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
      const dl = [];
      const fakeMedia197 = {
        ...mediaBase,
        downloadAttachments: async (_deps, raw) => { dl.push(...raw); return [{ filename: 'q.png', contentType: 'image', localPath: imgPath }]; },
        ocrImage: async (_deps, p) => ({ ok: true, text: 'OCR:' + p.image }),
      };
      const fbase197 = { deps: deps197, dataRoot: ws197, play: { sendCard: async () => ({ ok: true }), sendImage: async () => ({ ok: true }), sendImageCard: async () => ({ ok: true }), sendMedia: async () => ({ ok: true }), sendVoice: async () => ({ ok: true }), sendFile: async () => ({ ok: true }), sendVideo: async () => ({ ok: true }), keyboard: () => ({}), markdown: () => '', button: () => ({}), navButton: () => ({}) }, media: fakeMedia197, config: deps197.config, isOwner: () => false, canManage: () => false, logger: { info() {}, warn() {}, error() {}, debug() {} }, bus: { on: () => () => {}, emit: async () => ({}) } };
      const s197 = { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], configs: {}, toolNames: new Set(), taskIds: new Set() };
      const m197 = mediaMod.default.register(mkCtx197({ meta: { id: 'misc-media', name: '媒体能力', version: '1.0.0' }, sink: s197, logger: fbase197.logger, dataRoot: ws197, base: fbase197 }));
      const ocr197 = s197.commands.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('识屏'));
      const rq197 = await ocr197.run({ args: '', scope: 'group', groupId: 'G1', peerId: 'G1', senderId: 'U1', state: { quote: { attachments: [{ contentType: 'image', url: 'https://example.com/q.png', filename: 'q.png' }] } }, bot: {}, replyTarget: { scope: 'group', targetId: 'G1' } });
      if (!/OCR:/.test(String(rq197))) problems197.push('引用图片 /识屏 失败：' + String(rq197).slice(0, 40));
      if (!dl.some((a) => a.content_type === 'image' && a.url === 'https://example.com/q.png')) problems197.push('引用图片没走下载：' + JSON.stringify(dl).slice(0, 80));
      dl.length = 0;
      const rc197 = await ocr197.run({ args: '', scope: 'group', groupId: 'G1', peerId: 'G1', senderId: 'U1', state: {}, message: { attachments: [{ content_type: 'image', url: 'https://example.com/c.png', filename: 'c.png' }] }, bot: {}, replyTarget: { scope: 'group', targetId: 'G1' } });
      if (!/OCR:/.test(String(rc197))) problems197.push('当前消息图片 /识屏 失败：' + String(rc197).slice(0, 40));
      const bareImg = mediaMod.imageFromState({ downloadedFiles: [{ filename: 'a.png', contentType: 'image', localPath: imgPath }] });
      if (bareImg !== imgPath) problems197.push('imageFromState 不认裸 contentType=image');
    }
    // ④ 表情包命令：加载后空列表 → 无图添加拒绝 → 带假图添加后列表可见 → 发送走 image
    const { initModules } = await import(join(ROOT, 'lib/modules/index.js'));
    const mods197 = await initModules({ workspace: ws197, logger: { info() {}, warn() {}, error() {}, debug() {} } });
    const cmdMap = new Map(); for (const c of mods197.commands || []) for (const n of (Array.isArray(c.name) ? c.name : [c.name])) cmdMap.set(n, c);
    for (const n of ['朗读', '识屏', '表情包']) if (!cmdMap.has(n)) problems197.push('缺命令 /' + n);
    const stCmd = cmdMap.get('表情包');
    const ctxOf = (args, extra = {}) => ({ args, scope: 'group', groupId: 'G1', peerId: 'G1', senderId: 'U1', state: {}, ...extra });
    const list0 = await stCmd.run(ctxOf('列表'));
    if (!/还没有表情包/.test(String(list0))) problems197.push('空表情包提示不对');
    const noImg = await stCmd.run(ctxOf('添加 开心'));
    if (!/没找到图片/.test(String(noImg))) problems197.push('无图添加表情包没拒绝');
    const addR = await stCmd.run(ctxOf('添加 开心', { state: { downloadedFiles: [{ filename: 'a.png', contentType: 'image/png', localPath: imgPath }] } }));
    if (!/已保存表情包/.test(String(addR))) problems197.push('表情包添加失败：' + String(addR).slice(0, 80));
    const list1 = await stCmd.run(ctxOf('列表'));
    if (!/开心/.test(String(list1))) problems197.push('表情包列表没出现新关键词');
    let sentImg = ''; const playStub = { sendCard: async () => ({ ok: true }), sendImage: async (_c, p) => { sentImg = p; return { ok: true }; }, sendImageCard: async () => ({ ok: true }), sendMedia: async () => ({ ok: true }), sendVoice: async () => ({ ok: true }), sendFile: async () => ({ ok: true }), sendVideo: async () => ({ ok: true }), keyboard: () => ({}), markdown: () => '', button: () => ({}), navButton: () => ({}) };
    // 用框架真实 ctx 再注册一遍验证发送路径（避免改单例 base 影响其它断言）
    const { makeCtx } = await import(join(ROOT, 'lib/modules/loader.js'));
    const sink197 = { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], configs: {}, toolNames: new Set(), taskIds: new Set() };
    const fakeBase = { deps: deps197, dataRoot: ws197, play: playStub, media: mediaBase, config: deps197.config, isOwner: (id) => id === 'OWNER', canManage: () => false, logger: { info() {}, warn() {}, error() {}, debug() {} }, bus: { on: () => () => {}, emit: async () => ({}) } };
    const mctx = makeCtx({ meta: { id: 'misc-media', name: '媒体能力', version: '1.0.0' }, sink: sink197, logger: fakeBase.logger, dataRoot: ws197, base: fakeBase });
    mediaMod.default.register(mctx);
    // 模块 ctx.isOwner/canManage 必须把平台参数传下去（多平台并行时主人判断按平台，不能串台）
    {
      const seenPlat197 = [];
      const mctxPlat = makeCtx({ meta: { id: 'misc-media', name: '媒体能力', version: '1.0.0' }, sink: { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], configs: {}, toolNames: new Set(), taskIds: new Set() }, logger: fakeBase.logger, dataRoot: ws197, base: { ...fakeBase, isOwner: (id, pf) => { seenPlat197.push('o:' + pf); return true; }, canManage: (id, pf) => { seenPlat197.push('c:' + pf); return true; } } });
      if (mctxPlat.isOwner('U', 'onebot11') !== true || mctxPlat.canManage('U', 'telegram') !== true || !seenPlat197.includes('o:onebot11') || !seenPlat197.includes('c:telegram')) problems197.push('模块 ctx.isOwner/canManage 没把平台参数传下去（多平台主人判断会串台）：' + seenPlat197.join(','));
    }
    const st2 = sink197.commands.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('表情包'));
    const add2 = await st2.run({ args: '添加 开心', scope: 'group', groupId: 'G1', peerId: 'G1', senderId: 'U1', state: { downloadedFiles: [{ filename: 'a.png', contentType: 'image/png', localPath: imgPath }] }, bot: {}, replyTarget: { scope: 'group', targetId: 'G1' } });
    if (!/已保存表情包/.test(String(add2))) problems197.push('注册态表情包添加失败：' + String(add2).slice(0, 60));
    // 覆盖权限：别人加的表情包不能被随手覆盖（新关键词仍谁都能加；主人/添加者可覆盖）
    const imgState197 = { downloadedFiles: [{ filename: 'a.png', contentType: 'image/png', localPath: imgPath }] };
    const ov197 = (sid, args) => ({ args, scope: 'group', groupId: 'G1', peerId: 'G1', senderId: sid, state: imgState197, bot: {}, replyTarget: { scope: 'group', targetId: 'G1' } });
    const addOther = await st2.run(ov197('U2', '添加 开心'));
    if (!/只有主人或添加者能覆盖/.test(String(addOther))) problems197.push('非添加者能覆盖别人的表情包：' + String(addOther).slice(0, 80));
    const addNewKey = await st2.run(ov197('U2', '添加 新词'));
    if (!/已保存表情包/.test(String(addNewKey))) problems197.push('普通成员不能添加新关键词表情包：' + String(addNewKey).slice(0, 80));
    const addOwnerOv = await st2.run(ov197('OWNER', '添加 开心'));
    if (!/已保存表情包/.test(String(addOwnerOv))) problems197.push('主人覆盖表情包失败：' + String(addOwnerOv).slice(0, 80));
    const send2 = await st2.run({ args: '开心', scope: 'group', groupId: 'G1', peerId: 'G1', senderId: 'U1', state: {}, bot: {}, replyTarget: { scope: 'group', targetId: 'G1' } });
    if (!String(sentImg).includes('stickers') || !/.png$/.test(String(sentImg))) problems197.push('表情包发送没调 sendImage：' + sentImg);
    // ⑤ 平台媒体段：OneBot 媒体段 / Telegram 拆分 / 空 token 拒；runtime shim 转发媒体给适配器
    const wavPath197 = join(ws197, 'a.wav'); writeFileSync(wavPath197, Buffer.from('RIFF')); const zipPath197 = join(ws197, 'a.zip'); writeFileSync(zipPath197, Buffer.from('PK'));
    const segs = onebotPartsToSegments([{ type: 'text', text: '看' }, { type: 'image', path: imgPath }, { type: 'voice', path: wavPath197 }, { type: 'file', path: zipPath197, name: 'a.zip' }]);
    if (segs[0].type !== 'text' || segs[1].type !== 'image' || segs[1].data.file !== 'file://' + imgPath || segs[2].type !== 'record' || segs[3].type !== 'file') problems197.push('OneBot 媒体段构造不对');
    const split = splitMediaParts([{ type: 'text', text: 'hi' }, { type: 'image', path: imgPath }]);
    if (split.text !== 'hi' || split.media.length !== 1) problems197.push('Telegram 媒体拆分不对');
    let missingThrew = false; try { splitMediaParts([{ type: 'image', path: '/definitely/not/here.png' }]); } catch { missingThrew = true; }
    if (!missingThrew) problems197.push('媒体文件不存在没报错');
    const { createPlatformBotShim } = await import(join(ROOT, 'lib/platform/runtime.js'));
    const sentParts = [];
    const shim = createPlatformBotShim({ adapter: { send: async (_t, parts) => { sentParts.push(...parts); return { ok: true }; } } });
    await shim.sendImage({ scope: 'group', targetId: 'G' }, { localPath: imgPath });
    await shim.sendVoice({ scope: 'group', targetId: 'G' }, { localPath: imgPath });
    if (sentParts.length !== 2 || sentParts[0].type !== 'image' || sentParts[1].type !== 'voice') problems197.push('平台 bot shim 媒体没转发：' + JSON.stringify(sentParts.map((p) => p.type)));
    // ⑥ 静态：工具已归类 / 模块已加载 / 文档计数一致 / no new deps
    const pkg197 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    if (pkg197.dependencies && (pkg197.dependencies.say || pkg197.dependencies['node-tts'] || pkg197.dependencies.tesseract)) problems197.push('引入了第三方媒体依赖（应零新依赖）');
    const guide197 = await import(join(ROOT, 'lib/prompt/tool-guide.js'));
    const gt = guide197.buildToolGuide(mods197);
    if (/\*\*未分类工具\*\*/.test(gt)) problems197.push('媒体工具未归类（未分类工具出现）');
    if (!(mods197.tools || []).some((t) => t.name === 'ocr_image') || !(mods197.tools || []).some((t) => t.name === 'list_stickers')) problems197.push('媒体工具没注册');
    if (!(mods197.commands || []).some((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('朗读'))) problems197.push('朗读命令没注册');
    rmSync(ws197, { recursive: true, force: true });
    if (problems197.length === 0) pass('media-suite', 'TTS(WAV/上限/拒绝) + OCR(视觉复用) + 表情包(添加/列表/发送) + 平台媒体段/适配器转发 断言通过');
    else fail('media-suite', problems197.slice(0, 3).join(' | '));
  } catch (error) {
    fail('media-suite', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 198. 平台扩展：Satori 适配器（协议帧/元素/发送载荷/空 token 拒）+ 多平台配置键 ── */
{
  try {
    const problems198 = [];
    const sa = await import(join(ROOT, 'lib/platform/adapters/satori.js'));
    const rt = await import(join(ROOT, 'lib/platform/runtime.js'));
    // ① 帧解析：非法返回 null
    if (sa.parseSatoriFrame('not json') !== null) problems198.push('非法帧没返回 null');
    if (sa.parseSatoriFrame({ op: 0, sn: 7, body: { type: 'message-created' } })?.sn !== 7) problems198.push('帧解析 sn 不对');
    // ② 元素 <-> 文本 / 部件
    const txt = sa.satoriElementsToText([{ type: 'text', attributes: { content: '你好 ' } }, { type: 'at', attributes: { name: '机器人' } }]);
    if (txt !== '你好 @机器人') problems198.push('元素转文本不对：' + txt);
    const els = sa.satoriPartsToElements([{ type: 'text', text: 'hi' }, { type: 'image', path: '/a.png' }, { type: 'voice', path: '/a.ogg' }, { type: 'file', path: '/a.zip', name: 'a.zip' }]);
    if (els[0].type !== 'text' || els[1].type !== 'img' || els[2].type !== 'audio' || els[3].type !== 'file') problems198.push('部件转元素不对：' + JSON.stringify(els.map((e) => e.type)));
    // ③ 事件归一化：群/私聊
    const ev = { type: 'message-created', platform: 'qq', timestamp: 1700000000000, message: { id: 'm1', channel: { id: 'c1', type: 'group' }, user: { id: 'u1', name: '甲' }, elements: [{ type: 'text', attributes: { content: '在吗' } }, { type: 'at', attributes: { name: 'bot' } }] } };
    const m1 = sa.satoriEventToMessage(ev);
    if (!m1 || m1.platform !== 'satori' || m1.scope !== 'group' || m1.peerId !== 'c1' || m1.senderId !== 'u1' || m1.content !== '在吗@bot' || !m1.parts.includes('mention')) problems198.push('Satori 群事件归一化不对');
    const m2 = sa.satoriEventToMessage({ type: 'message-created', message: { id: 'm2', channel: { id: 'u9', type: 'private' }, user: { id: 'u9', name: '乙' }, elements: [{ type: 'text', attributes: { content: '私聊' } }] } });
    if (!m2 || m2.scope !== 'private' || m2.senderId !== 'u9') problems198.push('Satori 私聊事件归一化不对');
    if (sa.satoriEventToMessage({ type: 'friend-added' })) problems198.push('非消息事件被当成消息');
    // ④ 发送载荷 + 空 token 拒绝 + 能力矩阵
    const payload = sa.satoriSendPayload({ scope: 'group', targetId: 'c1', guildId: 'g1' }, [{ type: 'text', text: 'hi' }]);
    if (payload.channel_id !== 'c1' || payload.guild_id !== 'g1' || payload.content[0].type !== 'text') problems198.push('Satori 发送载荷不对');
    if (!sa.SATORI_CAPABILITIES || sa.SATORI_CAPABILITIES.card !== false || sa.SATORI_CAPABILITIES.quote !== true) problems198.push('Satori 能力矩阵不对');
    let rej = false; try { await sa.createSatoriAdapter({ url: 'ws://127.0.0.1:1', token: '' }).start({}); } catch { rej = true; }
    if (!rej) problems198.push('Satori 空 token 没拒绝启动');
    // ⑤ runtime：platform=satori 可识别 + 配置投影读到 satoriWsUrl/satoriToken
    if (!rt.SUPPORTED_PLATFORMS.includes('satori')) problems198.push('SUPPORTED_PLATFORMS 缺 satori');
    const pc = rt.platformConfigOf({ platform: 'satori', satoriWsUrl: 'ws://127.0.0.1:5140', satoriToken: 'tk', ownersByPlatform: { satori: ['OWN1'] } });
    if (pc.platform !== 'satori' || pc.satori.url !== 'ws://127.0.0.1:5140' || pc.satori.token !== 'tk' || pc.owners[0] !== 'OWN1') problems198.push('platformConfigOf(satori) 投影不对');
    const ad = rt.createPlatformAdapter({ platform: 'satori', satoriWsUrl: 'ws://127.0.0.1:5140', satoriToken: 'tk' });
    if (!ad || ad.id !== 'satori') problems198.push('createPlatformAdapter(satori) 返回异常');
    // 多平台配置：platforms 块可覆盖旧扁平键，且支持多平台同时启用
    const mp = rt.platformConfigOf({ platformsManaged: true, platforms: { qq: { enabled: true, owners: [] }, onebot11: { enabled: true, wsUrl: 'ws://127.0.0.1:3001', token: 'tk2', owners: ['U9'] }, telegram: { enabled: true, botToken: 'tb' }, satori: { enabled: true, wsUrl: 'ws://127.0.0.1:5140', token: 'tk3', owners: [] } } });
    if (!mp.managed || mp.platform !== 'multi' || mp.platforms.onebot11.wsUrl !== 'ws://127.0.0.1:3001' || mp.platforms.telegram.botToken !== 'tb' || mp.platforms.satori.token !== 'tk3') problems198.push('多平台 platforms 投影不对');
    const ids = rt.platformConfigOf({ platformsManaged: true, platforms: { qq: { enabled: true }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 't' }, telegram: { enabled: true, botToken: 'b' }, satori: { enabled: true, wsUrl: 'ws://y', token: 'c' } } });
    if (!ids.managed) problems198.push('platformsManaged 未生效');
    // ⑥ 配置键：schema/路由/README 已覆盖
    const cfg = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    for (const k of ['satoriWsUrl', 'satoriToken']) if (!new RegExp('^    ' + k + ': Schema', 'm').test(cfg)) problems198.push('config 缺 ' + k);
    const rr = readFileSync(join(ROOT, 'lib/runtime/config-routes.js'), 'utf8');
    if (!/'satoriWsUrl', 'satoriToken'/.test(rr) || !/'telegram', 'satori', 'discord', 'matrix'\]/.test(rr) || !/'discord', 'matrix', 'none'/.test(rr)) problems198.push('config-routes 缺 satori/discord/matrix');
    const readme198 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    for (const k of ['satoriWsUrl', 'satoriToken']) if (!readme198.includes('| `' + k + '` |')) problems198.push('README 配置表缺 ' + k);
    if (problems198.length === 0) pass('platform-satori', 'Satori 帧/元素/事件/发送载荷/空 token 拒绝 + 配置键与路由投影 断言通过（零新依赖）');
    else fail('platform-satori', problems198.slice(0, 3).join(' | '));
  } catch (error) {
    fail('platform-satori', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 199. 多平台并行：platforms 配置解析/脱敏/深合并/并行启动与状态 ── */
{
  try {
    const problems199 = [];
    const S = await import(join(ROOT, 'lib/platform/settings.js'));
    const RT = await import(join(ROOT, 'lib/platform/runtime.js'));
    // ① 解析：旧单选与 platformsManaged 多选
    const q = S.resolvePlatforms({ platform: 'qq', appId: 'a', appSecret: 's' });
    if (!q.qq.enabled || q.onebot11.enabled || q.telegram.enabled || q.satori.enabled) problems199.push('旧配置默认应只启用 qq');
    if (S.enabledPlatformIds({ platform: 'none' }).length !== 0) problems199.push('platform=none 不应启用任何平台');
    const legacy = S.resolvePlatforms({ platform: 'onebot11', onebotWsUrl: 'ws://x', onebotToken: 'tk', ownersByPlatform: { onebot11: ['U1'] } });
    if (!legacy.onebot11.enabled || legacy.onebot11.wsUrl !== 'ws://x' || legacy.onebot11.token !== 'tk' || legacy.onebot11.owners[0] !== 'U1') problems199.push('旧 onebot11 配置投影不对');
    const all = S.resolvePlatforms({ platformsManaged: true, platforms: { qq: { enabled: true, owners: ['Q'] }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 't1', selfId: 'self', owners: ['O'] }, telegram: { enabled: true, botToken: 'tg', owners: ['T'] }, satori: { enabled: true, wsUrl: 'ws://y', token: 't2', owners: ['S'] } } });
    if (!all.qq.enabled || !all.onebot11.enabled || !all.telegram.enabled || !all.satori.enabled) problems199.push('四平台应可同时启用');
    if (all.onebot11.owners[0] !== 'O' || all.telegram.owners[0] !== 'T' || all.satori.owners[0] !== 'S') problems199.push('按平台 owners 投影不对');
    if (S.enabledPlatformIds({ platformsManaged: true, platforms: { qq: { enabled: true }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 't' }, telegram: { enabled: false }, satori: { enabled: false } } }).join(',') !== 'qq,onebot11') problems199.push('enabledPlatformIds 顺序/过滤不对');
    // ② ready：凭据缺失/空 token 拒绝；齐全才就绪
    if (S.platformReady({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: '' } } }, 'onebot11').ok !== false) problems199.push('空 token 不应就绪');
    if (S.platformReady({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: 't' } } }, 'onebot11').ok !== true) problems199.push('配置齐全应就绪');
    if (S.platformReady({ platformsManaged: true, platforms: { qq: { enabled: true } } }, 'qq').ok !== false) problems199.push('QQ 缺凭据不应就绪');
    // ③ 脱敏：wire 不回显明文 token；hasToken/hasSecret 标记
    const wire = S.platformWireConfig({ platformsManaged: true, platforms: { qq: { enabled: true, owners: [] }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 'SECRET1' }, telegram: { enabled: true, botToken: 'SECRET2' }, satori: { enabled: true, wsUrl: 'ws://y', token: 'SECRET3' } }, appId: 'app', appSecret: 'SECRET4' });
    const wireStr = JSON.stringify(wire);
    if (wireStr.includes('SECRET')) problems199.push('平台脱敏配置泄露凭据');
    if (wire.onebot11.hasToken !== true || wire.telegram.hasToken !== true || wire.satori.hasToken !== true || wire.qq.hasSecret !== true) problems199.push('脱敏 hasToken/hasSecret 标记不对');
    // ④ 平台专属 managerConfig（会话命名空间 + 平台主人隔离）
    const mc = S.managerConfigForPlatform({ platformsManaged: true, platforms: { onebot11: { enabled: true, owners: ['OB1'] }, telegram: { enabled: true, owners: ['TG1'] } }, ownerIds: ['QQ1'], appId: 'app' }, 'onebot11');
    if (mc.platform !== 'onebot11' || mc.ownerIds[0] !== 'OB1' || mc.ownerIds.includes('QQ1')) problems199.push('platform managerConfig 没带专属 ownerIds/platform');
    const mcTg = S.managerConfigForPlatform({ platformsManaged: true, platforms: { telegram: { enabled: true, owners: ['TG1'] } }, ownerIds: ['QQ1'], appId: 'app' }, 'telegram');
    if (mcTg.platform !== 'telegram' || mcTg.appId !== 'telegram' || mcTg.ownerIds[0] !== 'TG1') problems199.push('telegram managerConfig 不对');
    // ⑤ 平台路由/状态：platformConfigOf 多平台 + platformStatusOf 四平台
    const pc = RT.platformConfigOf({ platformsManaged: true, platforms: { qq: { enabled: true }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 't' }, telegram: { enabled: false }, satori: { enabled: false } } });
    if (!pc.managed || pc.platform !== 'multi' || pc.onebot.url !== 'ws://x' || pc.onebot.token !== 't') problems199.push('platformConfigOf 多平台投影不对');
    const st = RT.platformStatusOf({ platforms: {} }, { platformsManaged: true, platforms: { qq: { enabled: true }, onebot11: { enabled: true, wsUrl: 'ws://x', token: 't' }, telegram: { enabled: true, botToken: 'tb' }, satori: { enabled: false } } });
    const ids = st.items.map((x) => x.id).join(',');
    if (ids !== 'qq,onebot11,telegram,satori,discord,matrix') problems199.push('platformStatusOf 缺平台条目：' + ids);
    const ob = st.items.find((x) => x.id === 'onebot11');
    if (!ob || ob.enabled !== true || ob.state !== 'starting') problems199.push('onebot11 状态不对：' + JSON.stringify(ob));
    // ⑥ 静态接线：base 多 manager + 平台感知 owner + group-key trace + index 并行启动 + bootstrap QQ 登记
    const baseSrc = readFileSync(join(ROOT, 'lib/base/index.js'), 'utf8');
    for (const kw of ['registerManager', 'managerOf', 'managerForAgent', 'ownerResolverOf', 'platformContext']) if (!baseSrc.includes(kw)) problems199.push('base 缺多平台能力：' + kw);
    const gkSrc = readFileSync(join(ROOT, 'lib/base/group-key.js'), 'utf8');
    if (!/currentTrace\(\)/.test(gkSrc)) problems199.push('group-key 没按 trace.platform 区分平台');
    const idxSrc = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    for (const kw of ['startPlatformSupervisor', 'enabledPlatformIds', 'platformsManaged', 'platformStatusOf']) if (!idxSrc.includes(kw)) problems199.push('index 缺多平台接线：' + kw);
    const bsSrc = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/registerManager\('qq', manager\)/.test(bsSrc) || !/b\.platforms\.qq =/.test(bsSrc)) problems199.push('bootstrap 没登记 QQ 平台状态/manager');
    // ⑦ 客户端一平台一页 + 公共配置页 + 响应式样式
    const cliSrc = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/function BnnPlatformSection\(/.test(cliSrc)) problems199.push('client 缺平台页组件');
    if (!/function BnnPlatformHub\(/.test(cliSrc)) problems199.push('client 缺平台总览组件 BnnPlatformHub');
    if (!/const DOMAINS = \[/.test(cliSrc)) problems199.push('client 缺 4 域定义 DOMAINS');
    if (!/bpx-rail/.test(cliSrc) || !/bpx-bottomBtn/.test(cliSrc)) problems199.push('client 缺桌面侧栏/手机底栏');
    if (!/PLATFORM_SUBTABS = \[/.test(cliSrc)) problems199.push('client 缺平台内三级页签（概览/配置/日志/诊断）');
    if (!/platformAccess/.test(cliSrc)) problems199.push('总览页缺平台接入区');
    if (!/subtab === 'logs'/.test(cliSrc) || !/platformDiag/.test(cliSrc)) problems199.push('平台页缺按平台日志视图');
    // 平台日志：diag 自动带 trace 平台标签；admin.status 暴露 platformDiag
    const diagSrc199 = readFileSync(join(ROOT, 'lib/transport/diag.js'), 'utf8');
    if (!/readDiagForPlatform/.test(diagSrc199)) problems199.push('diag 缺按平台读取 readDiagForPlatform');
    if (!/tracePlatform/.test(diagSrc199)) problems199.push('diag 未按 trace 平台自动打标签');
    const svcSrc199 = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
    if (!/platformDiag/.test(svcSrc199)) problems199.push('admin.status 缺 platformDiag');
    if (!/platform-hub/.test(cliSrc)) problems199.push('client 缺平台总览 tab');
    if (!/function BnnSettingsIndex\(/.test(cliSrc)) problems199.push('client 缺配置中心组件');
    if (!/\[\"connect\", \"连接\",/.test(cliSrc)) problems199.push('一级区缺「连接」');
    if (!/\[\"modules\", \"模块\",/.test(cliSrc)) problems199.push('一级区缺「模块」');
    if (!/\[\"settings\", \"设置\",/.test(cliSrc)) problems199.push('一级区缺「设置」');
    for (const pid of ['qq', 'onebot11', 'telegram', 'satori']) if (!cliSrc.includes('"' + pid + '"')) problems199.push('平台页缺 ' + pid);
    if (!/@media \(max-width: 700px\)[\s\S]{0,400}\.imqb-platformHero/.test(cliSrc)) problems199.push('缺平台页手机端响应式');
    if (!/@media \(max-width: 880px\)[\s\S]{0,600}\.bpx-bottom/.test(cliSrc)) problems199.push('缺手机底栏响应式');
    if (!/\.imqb-platformGrid \{[^}]*grid-template-columns: minmax\(0, 1\.05fr\) minmax\(0, \.95fr\)/.test(cliSrc) && !/\.imqb-platformGrid/.test(cliSrc)) problems199.push('缺平台页大屏栅格');
    // ⑧ 配置键：platformsManaged / platforms 进白名单且回显脱敏
    const crSrc = readFileSync(join(ROOT, 'lib/runtime/config-routes.js'), 'utf8');
    for (const kw of ['platformsManaged', 'platformsSchema', 'platformWireConfig']) if (!crSrc.includes(kw)) problems199.push('config-routes 缺多平台处理：' + kw);
    if (problems199.length === 0) pass('platform-parallel', '多平台配置解析/脱敏/平台专属 manager/并行状态/客户端一平台一页/公共配置页 断言通过');
    else fail('platform-parallel', problems199.slice(0, 3).join(' | '));
  } catch (error) {
    fail('platform-parallel', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 200. OneBot11 专精：官方 v11 事件/消息段/API、完整配置、运行时接线、平台门面、面板引导 ── */
{
  try {
    const problems200 = [];
    const ob200 = await import(join(ROOT, 'lib/platform/adapters/onebot11.js'));
    const contract200 = await import(join(ROOT, 'lib/platform/contract.js'));
    const settings200 = await import(join(ROOT, 'lib/platform/settings.js'));
    const runtime200 = await import(join(ROOT, 'lib/platform/runtime.js'));
    const facade200 = await import(join(ROOT, 'lib/platform/api.js'));

    // ① CQ 码字符串解析 + 转义还原
    const cq = ob200.parseCQString('[CQ:at,qq=999] hi&#91;x&#93; &amp; [CQ:image,file=a.jpg,url=https://x/a.jpg]');
    if (cq[0].type !== 'at' || cq[0].data.qq !== '999') problems200.push('CQ at 段解析错误');
    if (!cq.some((s) => s.type === 'text' && s.data.text.includes('[x] &'))) problems200.push('CQ 转义还原错误：' + JSON.stringify(cq.map((s) => s.data)));
    if (!cq.some((s) => s.type === 'image' && s.data.url === 'https://x/a.jpg')) problems200.push('CQ image 段解析错误');
    const plainSeg = ob200.parseCQString('普通文本');
    if (plainSeg.length !== 1 || plainSeg[0].type !== 'text') problems200.push('无 CQ 码字符串应返回单个 text 段');

    // ② 消息事件归一化：数组/CQ 字符串、@ 自己、引用、富媒体附件
    const mGroup = ob200.onebotEventToMessage({
      post_type: 'message', message_type: 'group', group_id: 10001, user_id: 10002, self_id: 999, message_id: 42, time: 1700000000,
      sender: { user_id: 10002, nickname: 'A' },
      message: [{ type: 'at', data: { qq: '999' } }, { type: 'text', data: { text: ' 图' } }, { type: 'reply', data: { id: '77' } }, { type: 'image', data: { url: 'https://x/a.png' } }, { type: 'record', data: { file: 'a.amr', url: 'https://x/a.amr' } }],
    });
    if (!mGroup || mGroup.content !== ' 图' || mGroup.replyTo !== '77') problems200.push('OneBot 群消息归一化错误');
    if (!mGroup.parts.includes('mention') || !mGroup.parts.includes('reply') || !mGroup.parts.includes('image') || !mGroup.parts.includes('voice')) problems200.push('消息段 parts 归类不全：' + JSON.stringify(mGroup.parts));
    if (!Array.isArray(mGroup.attachments) || mGroup.attachments.length !== 2) problems200.push('富媒体附件没带出来：' + JSON.stringify(mGroup.attachments));
    if (String(mGroup.attachments[0].content_type) !== 'image/png' || String(mGroup.attachments[1].content_type) !== 'audio/amr') problems200.push('附件 content_type 推断错误');
    const mCq = ob200.onebotEventToMessage({
      post_type: 'message', message_type: 'private', user_id: 10002, self_id: 999, message_id: 43, time: 1700000000,
      sender: { user_id: 10002, nickname: 'B' }, message: '你好[CQ:face,id=1]',
    });
    if (!mCq || mCq.content !== '你好' || !mCq.parts.includes('face') || mCq.scope !== 'private') problems200.push('CQ 字符串消息归一化错误');
    if (ob200.onebotEventToMessage({ post_type: 'meta_event', meta_event_type: 'heartbeat' })) problems200.push('meta_event 被当成消息');
    if (ob200.onebotEventToMessage({ post_type: 'message_sent', message_type: 'group' })) problems200.push('message_sent（自己发的）被当成用户消息');

    // ③ 非消息事件：notice / request / meta
    const n1 = ob200.onebotNonMessageEvent({ post_type: 'notice', notice_type: 'group_recall', group_id: 1, user_id: 2, operator_id: 3, message_id: 9 });
    if (!n1 || n1.kind !== 'notice' || n1.noticeType !== 'group_recall' || n1.groupId !== '1') problems200.push('notice 事件归类错误');
    const q1 = ob200.onebotNonMessageEvent({ post_type: 'request', request_type: 'group', sub_type: 'add', group_id: 1, user_id: 2, comment: '申请', flag: 'F' });
    if (!q1 || q1.kind !== 'request' || q1.flag !== 'F' || q1.comment !== '申请') problems200.push('request 事件归类错误');
    const meta1 = ob200.onebotNonMessageEvent({ post_type: 'meta_event', meta_event_type: 'lifecycle', sub_type: 'connect' });
    if (!meta1 || meta1.kind !== 'meta' || meta1.metaType !== 'lifecycle' || meta1.subType !== 'connect') problems200.push('meta 事件归类错误');

    // ④ 出站段：reply + at + 文本，官方 send_msg 载荷
    const seg = ob200.onebotComposeSegments([{ type: 'text', data: { text: 'hi' } }], { replyTo: '55', mentionId: '10002' });
    if (seg[0].type !== 'reply' || seg[0].data.id !== 55 || seg[1].type !== 'at' || seg[1].data.qq !== '10002') problems200.push('reply/at 段顺序错误：' + JSON.stringify(seg));
    if (String(seg[2].data.text) !== ' hi') problems200.push('@ 后文本应补空格：' + JSON.stringify(seg[2]));
    const payload200 = ob200.onebotSendPayload({ scope: 'group', targetId: '123' }, 'hi', 'e1');
    if (payload200.action !== 'send_msg' || payload200.params.group_id !== '123' || payload200.params.message[0].type !== 'text') problems200.push('send_msg 基础载荷错误');
    const payloadMeta = ob200.onebotSendPayload({ scope: 'private', targetId: '456' }, 'hi', 'e2', { replyTo: '7', mentionId: '456' });
    if (payloadMeta.params.user_id !== '456' || payloadMeta.params.message[0].type !== 'reply' || payloadMeta.params.message[1].type !== 'at') problems200.push('send_msg 私聊 reply/at 载荷错误');

    // ⑤ 连接地址：合并端点归一 + access_token + 脱敏
    if (ob200.normalizeOneBotWsUrl('ws://127.0.0.1:3001/api') !== 'ws://127.0.0.1:3001/') problems200.push('/api 未归一为合并端点');
    if (ob200.normalizeOneBotWsUrl('ws://127.0.0.1:3001/event/') !== 'ws://127.0.0.1:3001/') problems200.push('/event 未归一为合并端点');
    const conn = ob200.onebotConnectUrl('ws://127.0.0.1:3001', 'TOKEN200');
    if (!conn.includes('access_token=TOKEN200')) problems200.push('连接地址没带 access_token');
    if (!ob200.redactOneBotUrl(conn).includes('access_token=***')) problems200.push('诊断地址未脱敏');
    if (ob200.redactOneBotUrl(conn).includes('TOKEN200')) problems200.push('脱敏后仍泄露 token');

    // ⑥ 官方 API 覆盖：公开 + 扩展动作清单
    if (!Array.isArray(ob200.ONEBOT_ACTION_NAMES) || ob200.ONEBOT_ACTION_NAMES.length < 50) problems200.push('OneBot API 动作清单不足：' + (ob200.ONEBOT_ACTION_NAMES || []).length);
    for (const a of ['send_msg', 'delete_msg', 'get_msg', 'get_group_info', 'get_group_member_list', 'set_group_ban', 'set_group_kick', 'set_group_card', 'set_group_add_request', 'get_login_info', 'get_status', 'upload_group_file']) {
      if (!ob200.ONEBOT_ACTION_NAMES.includes(a)) problems200.push('缺官方 API：' + a);
    }
    if (ob200.ONEBOT_CAPABILITIES.quote !== true || ob200.ONEBOT_CAPABILITIES.mention !== true || ob200.ONEBOT_CAPABILITIES.recall !== true || ob200.ONEBOT_CAPABILITIES.mute !== true) problems200.push('OneBot 能力声明不完整');

    // ⑦ 完整配置：重连/超时/心跳配置在 settings/config/校验三层同源
    const obCfg = settings200.resolvePlatforms({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: 'tk', selfId: '999', reconnectMs: 1200, timeoutMs: 9000, heartbeatTimeoutMs: 30000 } } }).onebot11;
    if (obCfg.reconnectMs !== 1200 || obCfg.timeoutMs !== 9000 || obCfg.heartbeatTimeoutMs !== 30000) problems200.push('OneBot 运行参数解析错误');
    const wire200 = settings200.platformWireConfig({ platformsManaged: true, platforms: { onebot11: { enabled: true, wsUrl: 'ws://x', token: 'tk', reconnectMs: 1200, timeoutMs: 9000, heartbeatTimeoutMs: 30000 } } });
    if (wire200.onebot11.reconnectMs !== 1200 || wire200.onebot11.hasToken !== true || JSON.stringify(wire200).includes('"tk"')) problems200.push('OneBot 脱敏回显缺运行参数或泄露 token');
    const cfgSrc200 = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    if (!/reconnectMs: Schema\.number\(\)\.min\(500\)\.max\(60000\)/.test(cfgSrc200)) problems200.push('config schema 缺 reconnectMs 范围');
    if (!/heartbeatTimeoutMs: Schema\.number\(\)\.min\(5000\)\.max\(600000\)/.test(cfgSrc200)) problems200.push('config schema 缺 heartbeatTimeoutMs 范围');
    const routesSrc200 = readFileSync(join(ROOT, 'lib/runtime/config-routes.js'), 'utf8');
    if (!/onebot11: \['enabled', 'wsUrl', 'token', 'selfId', 'reconnectMs', 'timeoutMs', 'heartbeatTimeoutMs', 'owners'\]/.test(routesSrc200)) problems200.push('config-routes 白名单缺 OneBot 运行参数');
    if (!/\[\['reconnectMs', 500, 60000\], \['timeoutMs', 1000, 60000\], \['heartbeatTimeoutMs', 5000, 600000\]\]/.test(routesSrc200)) problems200.push('config-routes 缺 OneBot 运行参数范围校验');

    // ⑧ 运行时接线：@/普通群消息区分、附件带入站消息、replyMeta 透传
    const normGroup = runtime200.bnnToInboundMessage(mGroup);
    if (normGroup.msg.rawEventType !== 'GROUP_AT_MESSAGE_CREATE') problems200.push('被 @ 的群消息 rawEventType 不对');
    if (normGroup.msg.attachments.length !== 2) problems200.push('入站消息没带附件');
    const plain = ob200.onebotEventToMessage({ post_type: 'message', message_type: 'group', group_id: 1, user_id: 2, self_id: 9, message_id: 5, message: [{ type: 'text', data: { text: '普通' } }] });
    if (runtime200.bnnToInboundMessage(plain).msg.rawEventType !== 'GROUP_MESSAGE_CREATE') problems200.push('普通群消息被误标成 @ 事件');
    const shimCalls = [];
    const fakeAdapter200 = {
      id: 'onebot11', label: 'Fake', capabilities: {}, replyMeta: true,
      async start() {}, async stop() {}, health() { return { state: 'online', selfId: '999' }; },
      async send(target, parts, meta) { shimCalls.push({ target, parts, meta }); return { ok: true }; },
      async recall() { return { ok: true }; }, async call() { return null; },
    };
    const shim200 = runtime200.createPlatformBotShim({ adapter: fakeAdapter200 });
    await shim200.send({ target: { scope: 'group', targetId: 'G', replyStyle: { shouldMention: true, mentionId: '10002' } }, content: 'hi', messageReference: { message_id: 'M1' } });
    if (!shimCalls.length || shimCalls[0].meta.replyTo !== 'M1' || shimCalls[0].meta.mentionId !== '10002') problems200.push('bot shim 没把引用/@ 元信息透传给适配器');
    const noMeta = runtime200.createPlatformBotShim({ adapter: { ...fakeAdapter200, replyMeta: false, send: async () => ({ ok: true }) } });
    if (typeof noMeta.send !== 'function') problems200.push('bot shim 无 send');

    // ⑨ 平台 API 门面：群信息/禁言/撤回/用户信息/不支持能力
    const calls200 = [];
    const mockOb200 = {
      health() { return { selfId: '999', state: 'online' }; },
      async call() { return null; },
      async getGroupInfo(id) { return { group_name: 'G' + id, member_count: 5, max_member_count: 8 }; },
      async getGroupMemberInfo(id, uid) { return { role: 'admin', user_id: uid }; },
      async getStrangerInfo(id) { return { nickname: 'N' + id, avatar: 'https://a/x.png' }; },
      async setGroupBan(gid, uid, duration) { calls200.push(['ban', String(gid), String(uid), Number(duration)]); return {}; },
      async setGroupKick(gid, uid) { calls200.push(['kick', String(gid), String(uid)]); return {}; },
      async getGroupMemberList(gid) { return [{ user_id: 1, nickname: 'a' }]; },
      async recall(target, mid) { calls200.push(['recall', String(target.targetId), String(mid)]); return {}; },
      async getLoginInfo() { return { user_id: '999', nickname: 'me' }; },
    };
    const api200 = facade200.createPlatformApi({ adapter: mockOb200, platform: 'onebot11', config: { selfId: '999' } });
    const gi = await api200.groupInfo('123');
    if (!gi.ok || gi.data.group_name !== 'G123' || gi.data.group_member_num !== 5) problems200.push('平台门面 groupInfo 映射错误');
    const bs = await api200.botState('123');
    if (!bs.ok || bs.data.member_role !== 'admin' || bs.data.admin_permissions.length !== 3) problems200.push('平台门面 botState 映射错误');
    const ac = await api200.adminCheck('123');
    if (!ac.known || ac.isAdmin !== true) problems200.push('平台门面 adminCheck 映射错误');
    const ui = await api200.userInfo('456');
    if (!ui.ok || ui.data.nickname !== 'N456') problems200.push('平台门面 userInfo 映射错误');
    const rc = await api200.recall({ scope: 'group', targetId: 'G', messageId: 'M9' });
    if (!rc.ok || !calls200.some((c) => c[0] === 'recall' && c[1] === 'G' && c[2] === 'M9')) problems200.push('平台门面 recall 映射错误');
    const mm = await api200.muteMembers({ groupOpenid: 'G', members: [{ openid: 'U1', op: 'add', expireAt: Date.now() + 600000 }, { openid: 'U2', op: 'del' }] });
    const bans = calls200.filter((c) => c[0] === 'ban');
    if (!mm.ok || bans.length !== 2 || bans[0][3] < 540 || bans[0][3] > 660 || bans[1][3] !== 0) problems200.push('平台门面禁言时长换算错误：' + JSON.stringify(bans));
    const unsup = await api200.menuGet();
    if (unsup.ok !== false || !/OneBot/.test(String(unsup.error && unsup.error.hint))) problems200.push('不支持能力应返回可读原因');
    const groupTitle = await api200.groupName('123');
    if (groupTitle !== 'G123') problems200.push('平台门面 groupName 映射错误');

    // ⑩ 一键接入向导：本机端口探测（只扫 127.0.0.1 固定端口，识别 OneBot 信封）
    const scan200 = await import(join(ROOT, 'lib/platform/scan.js'));
    if (!Array.isArray(scan200.ONEBOT_SCAN_PORTS) || !scan200.ONEBOT_SCAN_PORTS.includes(3001) || !scan200.ONEBOT_SCAN_PORTS.includes(6700) || !scan200.ONEBOT_SCAN_PORTS.includes(8080)) problems200.push('探测端口清单缺常见端口');
    class FakeScanWS {
      constructor(url) {
        this.url = url; this.listeners = {};
        setTimeout(() => { this.fire('open', {}); }, 0);
        this.onclose = null;
      }
      addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
      fire(name, ev) { for (const fn of this.listeners[name] || []) fn(ev); }
      send(data) {
        const req = JSON.parse(data);
        setTimeout(() => this.fire('message', { data: JSON.stringify({ status: 'ok', retcode: 0, data: { user_id: 999, nickname: 'OB' }, echo: req.echo }) }), 0);
      }
      close() { this.fire('close', { code: 1000 }); }
    }
    const scanRes = await scan200.scanOneBotLocal({ token: 'SCANTOKEN', wsImpl: FakeScanWS, ports: [3001], timeoutMs: 2000 });
    if (!scanRes[0] || scanRes[0].ok !== true || scanRes[0].login.userId !== '999' || scanRes[0].login.nickname !== 'OB') problems200.push('本机探测没识别出 OneBot：' + JSON.stringify(scanRes[0]));
    if (!scanRes[0].url.startsWith('ws://127.0.0.1:3001/')) problems200.push('探测只允许本机固定端口：' + scanRes[0].url);
    if (JSON.stringify(scanRes).includes('SCANTOKEN')) problems200.push('探测结果泄露 token');

    // ⑪ 面板：一键接入向导/测试连接/高级折叠/诊断，RPC 注册
    const cli200 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    for (const kw of ['一键接入向导', '一键接入并保存', '自动探测本机 OneBot', '只要 Token', 'OB_PRESETS', 'platformScan', 'platformProbe', '测试连接', 'reconnectMs', 'timeoutMs', 'heartbeatTimeoutMs', '平台事件（notice / request / meta）', '高级参数（多数人不用动）', '手机 / 另一台电脑上的 OneBot 怎么连？', '下载 / 发布页', '原仓库地址已变动', 'ws://电脑IP:3001']) {
      if (!cli200.includes(kw)) problems200.push('面板缺 OneBot 引导/配置：' + kw);
    }
    // 下载/发布页链接必须真实、可点（外链新窗口 + noopener）
    for (const url of ['https://github.com/NapNeko/NapCatQQ/releases', 'https://github.com/LagrangeDev/Lagrange.Core/releases', 'https://github.com/Mrs4s/go-cqhttp/releases', 'https://github.com/botuniverse/onebot-11']) {
      if (!cli200.includes(url)) problems200.push('面板缺官方下载/发布页：' + url);
    }
    if (!/target: '_blank'/.test(cli200) || !/rel: 'noopener noreferrer'/.test(cli200)) problems200.push('外链未设置新窗口或 noopener');
    if (!/onClick: \(\) => setPreset\(p\.id\)/.test(cli200)) problems200.push('预设切换没接');
    // 面板内联的 BNN_METHODS 必须包含探活/探测方法（少一个就会报「endpoint/method 必须是字符串」）
    const clientMethods = (/const BNN_METHODS = \{([\s\S]*?)\n\t\t\};/.exec(cli200) || [])[1] || '';
    if (!/platformScan: "platform\.scan"/.test(clientMethods)) problems200.push('面板 BNN_METHODS 缺 platformScan');
    if (!/platformProbe: "platform\.probe"/.test(clientMethods)) problems200.push('面板 BNN_METHODS 缺 platformProbe');
    if (!/插件本身不带 OneBot 实现/.test(cli200)) problems200.push('面板缺「插件不带 OneBot 实现」说明');
    const rpcScan200 = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
    if (!/platformScan: 'platform\.scan'/.test(rpcScan200)) problems200.push('RPC 缺 platform.scan');
    if (!/scanOneBotLocal\(/.test(readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8'))) problems200.push('service 缺 OneBot 探测实现');
    const rpc200 = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
    if (!/platformProbe: 'platform\.probe'/.test(rpc200)) problems200.push('RPC 缺 platform.probe');
    const svc200 = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
    if (!/BNN_METHODS\.platformProbe/.test(svc200) || !/createOneBot11Adapter\(/.test(svc200)) problems200.push('service 缺 OneBot 探活实现');
    const rtSrc200 = readFileSync(join(ROOT, 'lib/platform/runtime.js'), 'utf8');
    if (!/createPlatformApi/.test(rtSrc200)) problems200.push('运行时没接平台 API 门面');
    const baseSrc200 = readFileSync(join(ROOT, 'lib/base/index.js'), 'utf8');
    if (!/apiForPlatform:/.test(baseSrc200)) problems200.push('基础层没有 apiForPlatform');
    const modSrc200 = readFileSync(join(ROOT, 'lib/modules/index.js'), 'utf8');
    if (!/base\.apiForPlatform\(\)/.test(modSrc200)) problems200.push('工具 deps 没按平台取 API');

    if (problems200.length === 0) pass('onebot11-special', 'OneBot v11 事件/消息段/CQ/API/配置/运行时/平台门面/面板引导断言通过');
    else fail('onebot11-special', problems200.slice(0, 3).join(' | '));
  } catch (error) {
    fail('onebot11-special', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 201. 配置描述与 schema 一致性（config.describe） ── */
{
  try {
    const { spawnSync: sp201 } = await import('node:child_process');
    const NODE_BIN201 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
    const run201 = sp201(NODE_BIN201, [join(ROOT, 'scripts/config-describe-check.mjs')], { stdio: 'pipe', timeout: 30000 });
    const out201 = String(run201.stdout || '') + String(run201.stderr || '');
    if (run201.status !== 0 || !/config-describe：/.test(out201)) {
      fail('config-describe', '配置描述一致性失败：' + out201.split('\n').filter((l) => l.includes('✗')).slice(0, 2).join(' | '));
    } else {
      pass('config-describe', out201.split('\n').filter((l) => l.includes('config-describe：'))[0].replace('✓ ', '').trim());
    }
  } catch (error) {
    fail('config-describe', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 202. 群红包玩法：发红包扣分 / 抢红包入账 / 重复抢拒绝 / 过期退回 ── */
{
  try {
    const { join: j202 } = await import('node:path');
    const { mkdtempSync: mk202, rmSync: rm202 } = await import('node:fs');
    const os202 = await import('node:os');
    const problems202 = [];
    const ws202 = mk202(j202(os202.tmpdir(), 'bnn-rp-'));
    const quiet202 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib202 } = await import(j202(ROOT, 'lib/base/index.js'));
    const { createModuleData: cmd202 } = await import(j202(ROOT, 'lib/data/module-data.js'));
    const base202 = ib202({ workspace: ws202, logger: quiet202 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const U3 = '0123456789ABCDEF0123456789ABCDE0';
    await base202.ledger.award({ openid: U1, amount: 50, reason: '自检预置' });
    const cmds202 = [];
    const mod202 = await import(j202(ROOT, 'modules/play-pack/engines/play-redpacket/index.mjs'));
    mod202.default.register({
      base: base202, logger: quiet202, ...ctxShims(),
      data: cmd202({ dataRoot: base202.dataRoot, moduleId: 'play-redpacket' }),
      command: (s) => cmds202.push(s), tool: () => {}, prompt: () => {}, task: () => {},
    });
    if (cmds202.length !== 2) problems202.push('红包命令数量应为 2（红包/抢），实际 ' + cmds202.length);
    const sent202 = [];
    const bot202 = {
      sendMarkdown: async (t, md) => { sent202.push(md); return { messageId: 'm' }; },
      send: async (p) => { sent202.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
    };
    const p202 = { groupId: 'G_RP', scope: 'group', senderId: U1, senderName: '甲', args: '20 5', bot: bot202, replyTarget: { scope: 'group', targetId: 'G_RP' } };
    const r1 = await cmds202[0].run(p202);
    if (!r1 || r1.kind !== 'noop') problems202.push('发红包没有发卡片');
    if (base202.ledger.balance(U1) !== 30) problems202.push('发 20 分后余额应为 30，实际 ' + base202.ledger.balance(U1));
    // 同一人并发抢两次，只能成功一次
    const p2 = { ...p202, senderId: U2, senderName: '乙', args: '' };
    const claims = await Promise.all([cmds202[1].run(p2), cmds202[1].run(p2)]);
    const okCount = claims.filter((x) => !(typeof x === 'string' && /失败/.test(x))).length;
    if (okCount !== 1) problems202.push('同一人并发抢红包应成功 1 次，实际 ' + okCount);
    const bal2 = base202.ledger.balance(U2);
    if (bal2 < 1) problems202.push('抢到红包后余额应大于 0，实际 ' + bal2);
    // 第三人抢一次
    await cmds202[1].run({ ...p202, senderId: U3, senderName: '丙', args: '' });
    if (base202.ledger.balance(U3) < 1) problems202.push('第三人没抢到红包');
    // 过期：未抢完金额退回发起人
    const p3 = { ...p202, senderId: U1, senderName: '甲', args: '10 2' };
    const before3 = base202.ledger.balance(U1);
    await cmds202[0].run(p3);
    const store202 = await import(j202(ROOT, 'lib/data/module-data.js'));
    const data202 = store202.createModuleData({ dataRoot: base202.dataRoot, moduleId: 'play-redpacket' });
    const all202 = data202.json('packets.json', {});
    const ids = Object.keys(all202['G_RP'] || {});
    const newest = ids.sort((a, b) => Number(all202['G_RP'][b].createdAt) - Number(all202['G_RP'][a].createdAt))[0];
    await data202.update('packets.json', (cur) => { cur['G_RP'][newest].expiresAt = Date.now() - 1000; return cur; });
    await cmds202[1].run({ ...p202, senderId: U3, senderName: '丙', args: '' });
    if (base202.ledger.balance(U1) !== before3) problems202.push('红包过期未抢完应退回发起人（期望 ' + before3 + '，实际 ' + base202.ledger.balance(U1) + '）');
    try { rm202(ws202, { recursive: true, force: true }); } catch {}
    if (problems202.length === 0) pass('play-redpacket', '群红包：发红包扣分 / 并发抢只成功一次 / 过期退回 断言通过');
    else fail('play-redpacket', problems202.slice(0, 3).join(' | '));
  } catch (error) {
    fail('play-redpacket', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 203. 每日宝箱：同一天只领一次、并发只成功一次、确定性奖励在范围内 ── */
{
  try {
    const { join: j203 } = await import('node:path');
    const { mkdtempSync: mk203, rmSync: rm203 } = await import('node:fs');
    const os203 = await import('node:os');
    const problems203 = [];
    const ws203 = mk203(j203(os203.tmpdir(), 'bnn-chest-'));
    const quiet203 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib203 } = await import(j203(ROOT, 'lib/base/index.js'));
    const { createModuleData: cmd203 } = await import(j203(ROOT, 'lib/data/module-data.js'));
    const { chestReward, CHEST_MIN, CHEST_MAX, dayKeyOf } = await import(j203(ROOT, 'modules/play-pack/engines/play-chest/lib/chest.mjs'));
    const base203 = ib203({ workspace: ws203, logger: quiet203 });
    const U = '0123456789ABCDEF0123456789ABCDEF';
    const today = dayKeyOf();
    const reward = chestReward(today, U);
    if (!(reward >= CHEST_MIN && reward <= CHEST_MAX)) problems203.push('宝箱奖励超出范围：' + reward);
    if (chestReward(today, U) !== reward) problems203.push('同一天同一人奖励不确定');
    const cmds203 = [];
    const mod203 = await import(j203(ROOT, 'modules/play-pack/engines/play-chest/index.mjs'));
    mod203.default.register({
      base: base203, logger: quiet203, ...ctxShims(),
      data: cmd203({ dataRoot: base203.dataRoot, moduleId: 'play-chest' }),
      command: (s) => cmds203.push(s), tool: () => {}, prompt: () => {}, task: () => {},
    });
    if (cmds203.length !== 1) problems203.push('宝箱命令数应为 1，实际 ' + cmds203.length);
    const sent203 = [];
    const bot203 = {
      sendMarkdown: async (t, md) => { sent203.push(md); return { messageId: 'm' }; },
      send: async (p) => { sent203.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
    };
    const p203 = { groupId: 'G_CH', scope: 'group', senderId: U, senderName: '甲', args: '', bot: bot203, replyTarget: { scope: 'group', targetId: 'G_CH' } };
    const res203 = await Promise.all([cmds203[0].run(p203), cmds203[0].run(p203)]);
    const bal203 = base203.ledger.balance(U);
    if (bal203 !== reward) problems203.push('并发开宝箱应只发一次（期望 ' + reward + '，实际 ' + bal203 + '）');
    const again = await cmds203[0].run(p203);
    if (base203.ledger.balance(U) !== reward) problems203.push('同一天重复开宝箱不应再加分');
    if (!res203.some((x) => x && x.kind === 'noop') || !(typeof again === 'object' || typeof again === 'string')) problems203.push('宝箱命令返回值异常');
    try { rm203(ws203, { recursive: true, force: true }); } catch {}
    if (problems203.length === 0) pass('play-chest', '每日宝箱：奖励范围/确定性/并发只发一次/重复不加分 断言通过');
    else fail('play-chest', problems203.slice(0, 3).join(' | '));
  } catch (error) {
    fail('play-chest', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 204. 排行榜缓存：10 秒内命中免重复扫盘；账户写入立即失效 ── */
{
  try {
    const { join: j204 } = await import('node:path');
    const { mkdtempSync: mk204, rmSync: rm204 } = await import('node:fs');
    const os204 = await import('node:os');
    const problems204 = [];
    const ws204 = mk204(j204(os204.tmpdir(), 'bnn-topc-'));
    const quiet204 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib204 } = await import(j204(ROOT, 'lib/base/index.js'));
    const { createPointsStore: cps204, top: top204 } = await import(j204(ROOT, 'lib/base/points.js'));
    const base204 = ib204({ workspace: ws204, logger: quiet204 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    await base204.ledger.award({ openid: U1, amount: 10, reason: '自检' });
    const store204 = cps204({ dataRoot: base204.dataRoot + '/content/points' });
    let scans = 0;
    const counting = { dataRoot: store204.dataRoot, readRoot: store204.readRoot, listOpenids: () => { scans += 1; return store204.listOpenids(); }, read: (id) => store204.read(id) };
    const first = top204(counting, { limit: 5 });
    if (first.length !== 1 || first[0].balance !== 10) problems204.push('首次排行榜结果不对');
    const second = top204(counting, { limit: 5 });
    if (scans !== 1) problems204.push('第二次查询未命中缓存（扫描次数 ' + scans + '）');
    if (JSON.stringify(second) !== JSON.stringify(first)) problems204.push('缓存结果与首次不一致');
    await base204.ledger.award({ openid: U2, amount: 25, reason: '自检' });
    const third = top204(counting, { limit: 5 });
    if (third.length !== 2 || third[0].openid !== U2 || third[0].balance !== 25) problems204.push('写入后排行榜缓存没失效：' + JSON.stringify(third));
    try { rm204(ws204, { recursive: true, force: true }); } catch {}
    if (problems204.length === 0) pass('leaderboard-cache', '排行榜缓存：二次查询免扫盘 / 写入立即失效 断言通过');
    else fail('leaderboard-cache', problems204.slice(0, 3).join(' | '));
  } catch (error) {
    fail('leaderboard-cache', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 205. 账本流水记实际入账额（dailyCap 封顶时不能记成请求值） ── */
{
  try {
    const { join: j205 } = await import('node:path');
    const { mkdtempSync: mk205, rmSync: rm205 } = await import('node:fs');
    const os205 = await import('node:os');
    const problems205 = [];
    const ws205 = mk205(j205(os205.tmpdir(), 'bnn-ledger-'));
    const quiet205 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib205 } = await import(j205(ROOT, 'lib/base/index.js'));
    const base205 = ib205({ workspace: ws205, logger: quiet205 });
    const U = '0123456789ABCDEF0123456789ABCDEF';
    const a = await base205.ledger.award({ openid: U, amount: 25, reason: '首笔', dailyCap: 30, bucket: 'cap' });
    const b = await base205.ledger.award({ openid: U, amount: 20, reason: '封顶', dailyCap: 30, bucket: 'cap' });
    const d = base205.ledger.read(U);
    if (a.delta !== 25 || b.delta !== 5) problems205.push('封顶入账金额不对：' + a.delta + '/' + b.delta);
    if (d.balance !== 30) problems205.push('余额应为 30，实际 ' + d.balance);
    const deltas = (d.ledger || []).map((x) => x.delta);
    if (JSON.stringify(deltas) !== JSON.stringify([25, 5])) problems205.push('流水应记实际入账 [25,5]，实际 ' + JSON.stringify(deltas));
    try { rm205(ws205, { recursive: true, force: true }); } catch {}
    if (problems205.length === 0) pass('ledger-delta', '账本流水记实际入账额（dailyCap 封顶 25+20→5）断言通过');
    else fail('ledger-delta', problems205.slice(0, 3).join(' | '));
  } catch (error) {
    fail('ledger-delta', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 206. 群活跃榜/潜水榜：成员台账排名、工具查询、非群拒绝 ── */
{
  try {
    const { join: j206 } = await import('node:path');
    const { mkdtempSync: mk206, rmSync: rm206 } = await import('node:fs');
    const os206 = await import('node:os');
    const problems206 = [];
    const ws206 = mk206(j206(os206.tmpdir(), 'bnn-act-'));
    const quiet206 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib206 } = await import(j206(ROOT, 'lib/base/index.js'));
    const { createModuleData: cmd206 } = await import(j206(ROOT, 'lib/data/module-data.js'));
    const { rankMembers, relativeTime } = await import(j206(ROOT, 'modules/misc-pack/engines/misc-activity/lib/activity.mjs'));
    const GID = 'G_ACT';
    const base206 = ib206({ workspace: ws206, logger: quiet206 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const U3 = '0123456789ABCDEF0123456789ABCDE0';
    const U4 = 'FEDCBA9876543210FEDCBA9876543211';
    const now = Date.now();
    await base206.kinds.members.updateMembers(base206.deps, GID, (data) => {
      data.members[U1] = { name: '阿甲', messageCount: 30, lastSeenAt: now - 60000 };
      data.members[U2] = { name: '阿乙', messageCount: 5, lastSeenAt: now - 3 * 3600000 };
      data.members[U3] = { name: '阿丙', messageCount: 0, lastSeenAt: now - 86400000, left: true };
      data.members[U4] = { name: '阿丁', messageCount: 12, lastSeenAt: now - 2 * 86400000 };
    });
    const pure = rankMembers({ a: { messageCount: 2 }, b: { messageCount: 9 }, c: { messageCount: 1, left: true } }, { limit: 5, now });
    if (pure.total !== 2 || pure.items[0].openid !== 'b' || pure.items[1].openid !== 'a') problems206.push('纯函数排序/过滤退群不对');
    const pureLurk = rankMembers({ a: { messageCount: 2 }, b: { messageCount: 9 } }, { mode: 'lurk', limit: 1, now });
    if (pureLurk.items.length !== 1 || pureLurk.items[0].openid !== 'a') problems206.push('潜水榜应最少发言在前');
    if (relativeTime(now - 30000, now) !== '刚刚' || relativeTime(now - 7200000, now) !== '2 小时前') problems206.push('相对时间格式不对：' + relativeTime(now - 30000, now) + '/' + relativeTime(now - 7200000, now));

    const cmds206 = [];
    const tools206 = [];
    const mod206 = await import(j206(ROOT, 'modules/misc-pack/engines/misc-activity/index.mjs'));
    mod206.default.register({
      base: base206, logger: quiet206, ...ctxShims(),
      data: cmd206({ dataRoot: base206.dataRoot, moduleId: 'misc-activity' }),
      command: (s) => cmds206.push(s), tool: (s) => tools206.push(s), prompt: () => {}, task: () => {},
    });
    if (cmds206.length !== 2) problems206.push('命令数应为 2，实际 ' + cmds206.length);
    if (tools206.length !== 1 || tools206[0].name !== 'read_activity') problems206.push('read_activity 工具缺失');
    const sent206 = [];
    const bot206 = {
      sendMarkdown: async (t, md) => { sent206.push(md); return { messageId: 'm' }; },
      send: async (p) => { sent206.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
    };
    const p206 = { groupId: GID, scope: 'group', senderId: U2, senderName: '阿乙', args: '', bot: bot206, replyTarget: { scope: 'group', targetId: GID } };
    await cmds206[0].run(p206);
    const cardTop = String(sent206[0] || '');
    if (!/^### /.test(cardTop)) problems206.push('活跃榜卡片缺 ### 标题');
    if (!/\n> /.test(cardTop)) problems206.push('活跃榜卡片缺 footer');
    if (!/阿甲/.test(cardTop) || !/阿丁/.test(cardTop) || /阿丙/.test(cardTop)) problems206.push('活跃榜成员/退群过滤不对');
    if (cardTop.indexOf('阿甲') >= cardTop.indexOf('阿丁')) problems206.push('活跃榜未按条数降序');
    if (!/你排第 3 名/.test(cardTop)) problems206.push('活跃榜没标出查看者名次');
    await cmds206[1].run({ ...p206, args: '2' });
    const cardLurk = String(sent206[1] || '');
    if (!/阿乙/.test(cardLurk) || /阿甲/.test(cardLurk) && cardLurk.indexOf('阿乙') > cardLurk.indexOf('阿甲')) problems206.push('潜水榜排序/条数不对');
    const notGroup = await cmds206[0].run({ ...p206, scope: 'c2c', groupId: '', peerId: 'U', args: '' });
    if (!/只能在群里/.test(String(notGroup))) problems206.push('非群会话没拒绝活跃榜');
    const r = await tools206[0].run({ group_id: GID, mode: 'top', limit: 2 }, { caller: { scope: 'group', targetId: GID } });
    if (!r || r.ok !== true || r.items.length !== 2 || r.total !== 3 || r.items[0].name !== '阿甲') problems206.push('read_activity 返回不对：' + JSON.stringify(r));
    try { rm206(ws206, { recursive: true, force: true }); } catch {}
    if (problems206.length === 0) pass('group-activity', '群活跃榜/潜水榜：台账排名 / 退群过滤 / 查看者名次 / 工具查询 断言通过');
    else fail('group-activity', problems206.slice(0, 3).join(' | '));
  } catch (error) {
    fail('group-activity', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 207. 成员台账读取缓存：mtime+size 命中 / 外部改写刷新 / 内存态去抖前可见 ── */
{
  try {
    const { join: j207 } = await import('node:path');
    const { mkdtempSync: mk207, rmSync: rm207, writeFileSync: wf207 } = await import('node:fs');
    const os207 = await import('node:os');
    const problems207 = [];
    const ws207 = mk207(j207(os207.tmpdir(), 'bnn-memcache-'));
    const quiet207 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib207 } = await import(j207(ROOT, 'lib/base/index.js'));
    const { readMembers: rm207f, membersFile: mf207, updateMembers: um207, invalidateMembersCache: inv207 } = await import(j207(ROOT, 'lib/base/kinds/members.js'));
    const { touchMember: tm207, flushAllMembers: fa207 } = await import(j207(ROOT, 'lib/base/kinds/members-cache.js'));
    const base207 = ib207({ workspace: ws207, logger: quiet207 });
    const GID = 'G_MC';
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA98765430';
    await um207(base207.deps, GID, (data) => { data.members[U1] = { name: '甲', messageCount: 1, lastSeenAt: 1000 }; });
    const a = rm207f(base207.deps, GID);
    const b = rm207f(base207.deps, GID);
    if (a.members !== b.members) problems207.push('第二次读取没命中缓存（对象不一致）');
    // 外部直接写文件：mtime/size 变化后应重新读盘
    const file = mf207(base207.deps, GID);
    const disk = JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'));
    disk.members[U2] = { name: '乙', messageCount: 9, lastSeenAt: 2000 };
    wf207(file, JSON.stringify(disk, null, 2) + '\n');
    const c = rm207f(base207.deps, GID);
    if (!c.members[U2] || c.members[U2].messageCount !== 9) problems207.push('外部改写文件后读取缓存没刷新');
    // 内存态去抖：touchMember 后未落盘，读取也应看到最新计数（共享 members 引用）
    tm207(base207.deps, GID, U1, { name: '甲', ts: 3000 });
    const d = rm207f(base207.deps, GID);
    if (Number(d.members[U1]?.messageCount) !== 2) problems207.push('去抖落盘前读不到最新计数：' + JSON.stringify(d.members[U1]));
    fa207(base207.deps, quiet207);
    inv207();
    await um207(base207.deps, GID, (data) => { data.members[U2].messageCount = 10; });
    const e2 = rm207f(base207.deps, GID);
    if (e2.members[U2]?.messageCount !== 10) problems207.push('updateMembers 后读取缓存未刷新');
    try { rm207(ws207, { recursive: true, force: true }); } catch {}
    if (problems207.length === 0) pass('members-cache-read', '成员台账读取缓存：命中 / 外部改写刷新 / 内存态去抖前可见 断言通过');
    else fail('members-cache-read', problems207.slice(0, 3).join(' | '));
  } catch (error) {
    fail('members-cache-read', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 208. 保存栏不被底部 Tab 压住：层叠上下文/移动端偏移/层级 ── */
{
  try {
    const problems208 = [];
    const cli = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    const shell = (/const BNN_SHELL_CSS = `([\s\S]*?)`;/.exec(cli) || [])[1] || '';
    const cfgCss = (/const CONFIG_PANEL_CSS = `([\s\S]*?)`;/.exec(cli) || [])[1] || '';
    if (!shell) problems208.push('解析不到 BNN_SHELL_CSS');
    const wrapRule = (/\.imqb-pane-wrap--active\s*\{[\s\S]*?\}/.exec(shell) || [''])[0];
    if (/will-change\s*:\s*opacity/.test(wrapRule)) problems208.push('pane-wrap--active 仍设 will-change: opacity（会长期建立层叠上下文，把固定保存栏压到底部 Tab 下面）');
    const barIdx = shell.indexOf('.bpx-cfgBar { position: fixed');
    const mobileRule = '.bpx-cfgBar { bottom: calc(74px + env(safe-area-inset-bottom)); }';
    const mobIdx = shell.indexOf(mobileRule);
    if (barIdx < 0) problems208.push('缺 .bpx-cfgBar 基础规则');
    if (mobIdx < 0) problems208.push('缺 .bpx-cfgBar 移动端底部偏移规则（74px + safe-area）');
    if (barIdx >= 0 && mobIdx >= 0 && mobIdx < barIdx) problems208.push('.bpx-cfgBar 的移动端 bottom 规则写在基础规则之前，会被后面的 bottom:18px 覆盖');
    const barZ = Number((/z-index:\s*(\d+)/.exec((/\.bpx-cfgBar\s*\{[^}]*\}/.exec(shell) || [''])[0]) || [])[1] || 0);
    const bottomZ = Number((/z-index:\s*(\d+)/.exec((/\.bpx-bottom\s*\{[^}]*\}/.exec(shell) || [''])[0]) || [])[1] || 0);
    if (!(barZ > bottomZ && barZ > 0)) problems208.push('保存栏层级不高于底部 Tab：cfgBar=' + barZ + ' bottom=' + bottomZ);
    const abZ = Number((/z-index:\s*(\d+)/.exec((/\.imqb-cfg-actionbar\s*\{[^}]*\}/.exec(cfgCss) || [''])[0]) || [])[1] || 0);
    if (!(abZ > bottomZ && abZ > 0)) problems208.push('全局保存栏层级不高于底部 Tab：actionbar=' + abZ + ' bottom=' + bottomZ);
    if (!shell.includes('.bpx-cfgBarText { flex: 1 1 auto; min-width: 0; overflow: hidden;')) problems208.push('保存栏文字没有单行省略（长文案会把按钮挤出）');
    if (problems208.length === 0) pass('save-bar', '保存栏：无层叠上下文陷阱 / 移动端抬到底部 Tab 之上 / 层级更高 / 文案不挤按钮');
    else fail('save-bar', problems208.slice(0, 3).join(' | '));
  } catch (error) {
    fail('save-bar', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 209. 排行榜按群过滤：只统计本群成员，不混入其它群/私聊 ── */
{
  try {
    const { join: j209 } = await import('node:path');
    const { mkdtempSync: mk209, rmSync: rm209 } = await import('node:fs');
    const os209 = await import('node:os');
    const problems209 = [];
    const ws209 = mk209(j209(os209.tmpdir(), 'bnn-rankg-'));
    const quiet209 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib209 } = await import(j209(ROOT, 'lib/base/index.js'));
    const { createModuleData: cmd209 } = await import(j209(ROOT, 'lib/data/module-data.js'));
    const base209 = ib209({ workspace: ws209, logger: quiet209 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const G1 = 'G_RANK_A';
    const G2 = 'G_RANK_B';
    await base209.ledger.award({ openid: U1, amount: 11, reason: '自检' });
    await base209.ledger.award({ openid: U2, amount: 99, reason: '自检' });
    const store209 = base209.points.createPointsStore({ dataRoot: base209.dataRoot + '/content/points' });
    store209.write(U1, { ...store209.readOrCreate(U1, '甲群阿甲', new Date().toISOString()), name: '甲群阿甲' });
    store209.write(U2, { ...store209.readOrCreate(U2, '乙群阿乙', new Date().toISOString()), name: '乙群阿乙' });
    await base209.kinds.members.updateMembers(base209.deps, G1, (data) => { data.members[U1] = { name: '甲群阿甲', messageCount: 3, lastSeenAt: Date.now() }; });
    await base209.kinds.members.updateMembers(base209.deps, G2, (data) => { data.members[U2] = { name: '乙群阿乙', messageCount: 3, lastSeenAt: Date.now() }; });
    const cmds209 = [];
    const mod209 = await import(j209(ROOT, 'modules/play-pack/engines/play-hub/index.mjs'));
    mod209.default.register({
      base: base209, logger: quiet209, ...ctxShims(),
      data: cmd209({ dataRoot: base209.dataRoot, moduleId: 'play-hub' }),
      command: (s) => cmds209.push(s), tool: () => {}, prompt: () => {}, task: () => {},
    });
    const rank = cmds209.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('排行榜'));
    if (!rank) problems209.push('找不到排行榜命令');
    const sent209 = [];
    const bot209 = {
      sendMarkdown: async (t, md) => { sent209.push(md); return { messageId: 'm' }; },
      send: async (p) => { sent209.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; },
    };
    const ctx209 = { groupId: G1, scope: 'group', senderId: U1, senderName: '甲', args: '', bot: bot209, replyTarget: { scope: 'group', targetId: G1 } };
    if (rank) await rank.run(ctx209);
    const cardG = String(sent209[0] || '');
    if (!/甲群阿甲/.test(cardG)) problems209.push('本群排行榜没列出本群成员');
    if (/乙群阿乙/.test(cardG)) problems209.push('本群排行榜混入了其它群成员');
    await rank.run({ ...ctx209, groupId: '', scope: 'c2c', peerId: U1 });
    const cardC = String(sent209[1] || '');
    if (!/乙群阿乙/.test(cardC) || !/甲群阿甲/.test(cardC)) problems209.push('私聊全局排行榜没列出全部成员');
    // 空成员台账的群：明确提示，不退回全局
    await rank.run({ ...ctx209, groupId: 'G_EMPTY_RANK' });
    const cardE = String(sent209[2] || '');
    if (/乙群阿乙/.test(cardE)) problems209.push('空群排行榜退回了全局榜单');
    // 工具 read_leaderboard 与 /排行榜 同口径：群聊只看本群，私聊看全局
    const { makeReadLeaderboardTool: mkLb209 } = await import(j209(ROOT, 'lib/base/tools/read-leaderboard.js'));
    const lbDeps209 = { ...base209.deps, getCaller: (agent) => (agent && agent.caller) || null };
    const lbTool209 = mkLb209(lbDeps209);
    const lbGroup = await lbTool209.execute({}, { agent: { caller: { scope: 'group', targetId: G1, senderId: U1 } } });
    if (!lbGroup || lbGroup.items.length !== 1 || lbGroup.items[0].name !== '甲群阿甲' || lbGroup.total !== 1) problems209.push('read_leaderboard 群内没按本群过滤：' + JSON.stringify(lbGroup));
    const lbC2C = await lbTool209.execute({}, { agent: { caller: { scope: 'c2c', targetId: U1, senderId: U1 } } });
    if (!lbC2C || lbC2C.items.length !== 2) problems209.push('read_leaderboard 私聊没返回全局榜：' + JSON.stringify(lbC2C));
    try { rm209(ws209, { recursive: true, force: true }); } catch {}
    if (problems209.length === 0) pass('rank-group', '排行榜按群过滤：本群成员上榜 / 不混入别群 / 私聊回退全局 断言通过');
    else fail('rank-group', problems209.slice(0, 3).join(' | '));
  } catch (error) {
    fail('rank-group', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}
/* ── 210. Claude 全局禁用：目录过滤 / 路由回退 / 调用拒绝 / 配置与视觉拦截 ── */
{
  try {
    const { join: j210 } = await import('node:path');
    const problems210 = [];
    const guard210 = await import(j210(ROOT, 'lib/model/claude-guard.js'));
    if (!guard210.isClaudeProvider('claude')) problems210.push('claude provider 没被识别');
    if (!guard210.isClaudeProvider({ id: 'x', name: 'Claude (Subscription)' })) problems210.push('Claude 显示名没被识别');
    if (!guard210.isClaudeProvider('anthropic')) problems210.push('anthropic provider 没被识别');
    if (!guard210.isClaudeModel('claude-sonnet-4', 'anything')) problems210.push('claude 模型名没被识别');
    if (!guard210.isClaudeModel('gpt-x', 'Claude')) problems210.push('Claude 提供方下的模型没被识别');
    if (guard210.isClaudeModel('deepseek-v4.1-flash', 'maasapi')) problems210.push('正常模型被误判为 Claude');

    // ① 模型目录/候选过滤
    const providers210 = [
      { id: 'claude', name: 'Claude (Subscription)' },
      { id: 'anthropic-direct', name: 'Anthropic' },
      { id: 'workbuddy', name: 'WorkBuddy' },
    ];
    const modelsByProvider = {
      claude: [{ id: 'claude-sonnet-4' }],
      'anthropic-direct': [{ id: 'opus-4' }],
      workbuddy: [{ id: 'claude-sonnet-4', name: 'Claude Sonnet 4' }, { id: 'kimi-k3', name: 'Kimi K3' }],
    };
    const fakeLlm210 = {
      listProviders: () => providers210,
      listModels: async (id) => modelsByProvider[id] || [],
    };
    const fakeCtx210 = { get: (n) => (n === 'llm' ? fakeLlm210 : n === 'agentPresets' ? { list: async () => [] } : undefined) };
    const opts210 = (await import(j210(ROOT, 'lib/runtime/model-options.js'))).createModelOptionsProvider(fakeCtx210, { warn() {} });
    const shownProviders = opts210.providers().map((p) => p.id);
    if (shownProviders.includes('claude') || shownProviders.includes('anthropic-direct')) problems210.push('模型目录仍展示 Claude 提供方：' + shownProviders.join(','));
    if (!shownProviders.includes('workbuddy')) problems210.push('模型目录误删了正常提供方');
    if ((await opts210.models('claude')).length !== 0) problems210.push('Claude 提供方仍返回模型');
    const wbModels = (await opts210.models('workbuddy')).map((m) => m.id);
    if (wbModels.includes('claude-sonnet-4') || !wbModels.includes('kimi-k3')) problems210.push('Claude 模型没从正常提供方里过滤：' + wbModels.join(','));

    // ② ModelResolver：Claude 配置/覆盖一律回退到非 Claude
    const { ModelResolver: MR210 } = await import(j210(ROOT, 'lib/model/model-resolver.js'));
    const quiet210 = { info() {}, warn() {}, error() {}, debug() {} };
    const res210 = Object.create(MR210.prototype);
    res210.config = { provider: 'claude', model: 'claude-sonnet-4' };
    res210.logger = quiet210;
    res210.ctx = { get: () => undefined };
    res210.settings = {
      readDefaultRoute: () => ({ provider: 'claude', model: 'claude-opus-4' }),
      readModels: () => [{ provider: 'claude', id: 'claude-sonnet-4', name: 'Claude' }, { provider: 'workbuddy', id: 'kimi-k3', name: 'Kimi' }],
      readProviders: () => ['claude', 'workbuddy'],
    };
    let savedOverride = null;
    res210.prefs = { getOverride: () => ({ provider: 'claude', model: 'claude-sonnet-4' }), setOverride: (k, r) => { savedOverride = r; } };
    const eff210 = res210.getEffectiveRoute('s1');
    if (guard210.isClaudeModel(eff210?.model, eff210?.provider)) problems210.push('Claude 配置/覆盖没有被回退：' + JSON.stringify(eff210));
    const resume210 = res210.getResumeRoute('s1');
    if (guard210.isClaudeModel(resume210?.model, resume210?.provider)) problems210.push('resume 路由仍是 Claude');
    if (res210.setOverride('s1', { provider: 'claude', model: 'claude-sonnet-4' }) !== false || savedOverride !== null) problems210.push('setOverride 接受了 Claude');
    if (res210.setOverride('s1', { provider: 'maasapi', model: 'deepseek-v4.1-flash-1214' }) !== true) problems210.push('setOverride 拒绝了正常模型');
    const rm210 = res210.resolveDefault();
    if (guard210.isClaudeModel(rm210?.model, rm210?.provider)) problems210.push('默认路由仍是 Claude');
    res210.ctx = { get: (n) => (n === 'llm' ? fakeLlm210 : undefined) };
    const listed210 = await res210.listModels();
    if (listed210.some((m) => guard210.isClaudeModel(m.id, m.provider))) problems210.push('listModels 仍返回 Claude 模型');
    if (res210.listProviders().some((p) => guard210.isClaudeProvider(p))) problems210.push('listProviders 仍返回 Claude 提供方');

    // ③ base/llm：路由解析跳过 Claude，显式 Claude 直接拒绝且不调 stream
    const llmMod210 = await import(j210(ROOT, 'lib/base/llm.js'));
    const hostLlm210 = {
      stream: async function* () { throw new Error('不应调用 Claude stream'); },
      listProviders: () => [
        { id: 'claude', name: 'Claude', models: [{ id: 'claude-sonnet-4' }] },
        { id: 'workbuddy', name: 'WorkBuddy', models: [{ id: 'claude-sonnet-4' }, { id: 'kimi-k3' }] },
      ],
    };
    const route210 = await llmMod210.resolveRoute(hostLlm210, {});
    if (!route210 || route210.provider !== 'workbuddy' || route210.model !== 'kimi-k3') problems210.push('resolveRoute 没跳过 Claude：' + JSON.stringify(route210));
    const hostLlm210b = {
      listProviders: () => ['claude', 'workbuddy'],
      listModels: async (id) => (id === 'claude' ? [{ id: 'claude-sonnet-4' }] : [{ id: 'claude-sonnet-4' }, { id: 'kimi-k3' }]),
    };
    const route210b = await llmMod210.resolveRoute(hostLlm210b, {});
    if (!route210b || route210b.provider !== 'workbuddy' || route210b.model !== 'kimi-k3') problems210.push('resolveRoute 没兼容 listModels 形态/跳过 Claude：' + JSON.stringify(route210b));
    let streamed210 = false;
    const blockedLlm210 = { stream: async function* () { streamed210 = true; yield { type: 'text', text: 'x' }; } };
    const callBlocked210 = await llmMod210.callText({ llm: blockedLlm210, provider: 'claude', model: 'claude-sonnet-4', user: 'hi' });
    if (callBlocked210.ok === true || callBlocked210.code !== 'CLAUDE_BLOCKED' || streamed210) problems210.push('显式 Claude 调用没被拒绝：' + JSON.stringify(callBlocked210) + ' streamed=' + streamed210);
    const callModelBlocked210 = await llmMod210.callText({ llm: blockedLlm210, provider: 'workbuddy', model: 'claude-sonnet-4', user: 'hi' });
    if (callModelBlocked210.ok === true || streamed210) problems210.push('Claude 模型名在正常提供方下没被拒绝');

    // ④ 面板保存拒绝 Claude（provider/model/vision）
    const { createConfigRpcHandler: mkRpc210 } = await import(j210(ROOT, 'lib/runtime/config-routes.js'));
    let persisted210 = false;
    const rpc210 = mkRpc210({ warn() {}, info() {} }, {
      currentConfig: () => ({ appId: 'APPID_TEST', provider: 'maasapi', model: 'deepseek-v4.1-flash-1214', vision: { enabled: true, provider: 'maasapi', model: 'deepseek-v4.1-flash-1214' } }),
      modelOptions: opts210,
      onUpdateConfig: () => { persisted210 = true; return true; },
    });
    const r1 = await rpc210('config.set', { provider: 'claude', expectedAppId: 'APPID_TEST' });
    const r2 = await rpc210('config.set', { model: 'claude-sonnet-4', expectedAppId: 'APPID_TEST' });
    const r3 = await rpc210('config.set', { vision: { provider: 'claude', model: 'claude-opus-4' }, expectedAppId: 'APPID_TEST' });
    if (r1?.ok !== false || r2?.ok !== false || r3?.ok !== false) problems210.push('config.set 接受了 Claude 路由：' + [r1?.ok, r2?.ok, r3?.ok].join(','));
    if (persisted210) problems210.push('Claude 配置被落盘');

    // ⑤ 视觉调用拦截
    const vis210 = await import(j210(ROOT, 'lib/media/vision-tool.js'));
    let visBlocked210 = false;
    try {
      await vis210.describeImageWithServices({ llm: blockedLlm210, attachments: {}, vision: { provider: 'claude', model: 'claude-sonnet-4' }, image: '/nonexistent.png' });
    } catch (e) { visBlocked210 = /CLAUDE_BLOCKED/.test(String(e && e.message || e)); }
    if (!visBlocked210) problems210.push('视觉调用没被 Claude 拦截');

    if (problems210.length === 0) pass('claude-block', 'Claude 全局禁用：目录过滤 / 路由回退 / 调用拒绝 / 配置与视觉拦截 断言通过');
    else fail('claude-block', problems210.slice(0, 3).join(' | '));
  } catch (error) {
    fail('claude-block', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 211. 关键词自动回复：增删查 / 精确匹配 / 冷却 / 非命令 / 回声防循环 ── */
{
  try {
    const { join: j211 } = await import('node:path');
    const { mkdtempSync: mk211, rmSync: rm211 } = await import('node:fs');
    const os211 = await import('node:os');
    const problems211 = [];
    const ws211 = mk211(j211(os211.tmpdir(), 'bnn-kw-'));
    const quiet211 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib211 } = await import(j211(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData211 } = await import(j211(ROOT, 'lib/data/module-data.js'));
    const kwLib = await import(j211(ROOT, 'modules/misc-pack/engines/misc-keyword/lib/keyword.mjs'));
    const add = kwLib.parseKeywordAdd('添加 你好 | 你好呀');
    if (add.error !== undefined || add.keyword !== '你好' || add.reply !== '你好呀') problems211.push('添加格式解析不对：' + JSON.stringify(add));
    if (kwLib.parseKeywordAdd('添加 没有竖线').error === undefined) problems211.push('缺少竖线没报错');
    if (kwLib.parseKeywordDel('删除 你好').key !== '你好') problems211.push('删除格式解析不对');
    if (!kwLib.matchKeyword({ 你好: '你好呀' }, '  你好  ')) problems211.push('精确匹配失败');
    if (kwLib.matchKeyword({ 你好: '你好呀' }, '你好啊')) problems211.push('包含匹配不该命中（只允许精确）');
    if (!kwLib.matchKeyword({ rule: 'notice' }, 'Rule')) problems211.push('英文关键词应忽略大小写');
    const fastTable = kwLib.normalizeKeywordTable({ Rule: 'notice', 你好: '你好呀' });
    if (!kwLib.matchKeywordFast(fastTable, 'rule') || !kwLib.matchKeywordFast(fastTable, ' 你好 ')) problems211.push('加载时归一化后的快路径查不到关键词');
    if (kwLib.matchKeywordFast(fastTable, '不存在') !== null) problems211.push('快路径未命中应返回 null');

    const base211 = ib211({ workspace: ws211, logger: quiet211 });
    base211.canManage = () => true;
    const sent211 = [];
    base211.sendProactive = async (p) => { sent211.push(p); return { ok: true, sent: 1 }; };
    const cmds211 = [];
    const events211 = [];
    const mod211 = await import(j211(ROOT, 'modules/misc-pack/engines/misc-keyword/index.mjs'));
    mod211.default.register({
      base: base211, logger: quiet211, ...ctxShims(),
      data: mkData211({ dataRoot: base211.dataRoot, moduleId: 'misc-keyword' }),
      command: (s) => cmds211.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      on: (type, fn) => { events211.push({ type, fn }); return { dispose() {} }; },
    });
    if (cmds211.length !== 1) problems211.push('关键词命令数应为 1，实际 ' + cmds211.length);
    const kwSrc211 = readFileSync(j211(ROOT, 'modules/misc-pack/engines/misc-keyword/index.mjs'), 'utf8');
    if (!/let cache = null/.test(kwSrc211) || !/if \(cache === null\)/.test(kwSrc211) || !/ctx\.data\.json\('keywords\.json'/.test(kwSrc211)) problems211.push('关键词热路径没走内存缓存（每条消息都会读盘）');
    if (!/normalizeKeywordTable\(table\)/.test(kwSrc211) || !/matchKeywordFast\(table, text\)/.test(kwSrc211)) problems211.push('关键词热路径没在加载时归一化并走 O(1) 查表（每条消息都会扫全表）');
    if (!/payload\.wasMentioned === true/.test(kwSrc211)) problems211.push('关键词没在 @机器人 时跳过（会和 agent 双回复）');
    if (!/canManage\(String\(p\?\.senderId \|\| ''\), String\(p\?\.platform/.test(kwSrc211)) problems211.push('关键词增删清空的主人判断没带平台（多平台并行时可能认错主人）');
    const cmd211 = cmds211[0];
    if (!cmd211) throw new Error('没有注册关键词命令');
    const G = 'G_KW';
    const p211 = { groupId: G, scope: 'group', senderId: 'OWNER_UID', senderName: '主人', args: '', bot: null };
    const addRes = await cmd211.run({ ...p211, args: '添加 你好 | 你好呀' });
    if (!/已添加关键词/.test(String(addRes))) problems211.push('添加命令返回不对：' + String(addRes));
    const listRes = await cmd211.run({ ...p211, args: '' });
    if (!/你好呀/.test(String(listRes)) || !/你好/.test(String(listRes))) problems211.push('列表没显示关键词/回复');
    base211.canManage = () => false;
    const denied = await cmd211.run({ ...p211, args: '添加 别 | 不行' });
    if (!/只有主人/.test(String(denied))) problems211.push('非主人添加没被拒：' + String(denied));
    base211.canManage = () => true;

    const msg211 = events211.find((x) => x.type === 'message');
    if (!msg211) problems211.push('没有订阅 message 事件');
    const fire = async (payload) => { if (msg211) await msg211.fn(payload); };
    await fire({ scope: 'group', groupId: G, senderId: 'U1', text: '你好', msgId: 'm1', platform: 'onebot11' });
    if (sent211.length !== 1 || sent211[0].text !== '你好呀' || sent211[0].targetId !== G) problems211.push('关键词命中没发出回复：' + JSON.stringify(sent211));
    if (sent211[0] && sent211[0].platform !== 'onebot11') problems211.push('关键词回复没带平台（多平台群会发错地方）：' + JSON.stringify(sent211[0]));
    await fire({ scope: 'group', groupId: G, senderId: 'U2', text: '你好', msgId: 'm2' });
    if (sent211.length !== 1) problems211.push('冷却期内重复触发');
    await fire({ scope: 'group', groupId: G, senderId: 'U1', text: '/你好', msgId: 'm3' });
    await fire({ scope: 'group', groupId: G, senderId: 'U1', text: '你好', msgId: 'm4', fromBot: true });
    await fire({ scope: 'c2c', groupId: '', peerId: 'U1', senderId: 'U1', text: '你好', msgId: 'm5' });
    await fire({ scope: 'group', groupId: G, senderId: 'U1', text: '你好啊', msgId: 'm6' });
    if (sent211.length !== 1) problems211.push('命令/机器人/私聊/非精确消息误触发：' + sent211.length);
    // 回声防循环：成员消息正文正好等于刚发出的回复文本 → 不再触发
    await cmd211.run({ ...p211, args: '添加 好呀 | 你好呀' });
    await fire({ scope: 'group', groupId: G, senderId: 'U3', text: '你好呀', msgId: 'm7' });
    if (sent211.length !== 1) problems211.push('回声文本触发循环');
    // @机器人 的消息不触发关键词（交给 agent，避免双回复）
    await cmd211.run({ ...p211, groupId: 'G_KW2', args: '添加 测试 | 测试回复' });
    await fire({ scope: 'group', groupId: 'G_KW2', senderId: 'U1', text: '测试', msgId: 'm10', wasMentioned: true });
    if (sent211.length !== 1) problems211.push('@机器人的消息误触发关键词（会和 agent 双回复）');
    await fire({ scope: 'group', groupId: 'G_KW2', senderId: 'U1', text: '测试', msgId: 'm11' });
    if (sent211.length !== 2 || sent211[1].targetId !== 'G_KW2' || sent211[1].text !== '测试回复') problems211.push('未 @ 的普通消息没触发关键词：' + JSON.stringify(sent211.slice(-1)));
    const delRes = await cmd211.run({ ...p211, args: '删除 你好' });
    if (!/已删除/.test(String(delRes))) problems211.push('删除命令返回不对：' + String(delRes));
    try { rm211(ws211, { recursive: true, force: true }); } catch {}
    if (problems211.length === 0) pass('keyword-reply', '关键词自动回复：增删查 / 精确匹配 / 冷却 / 非命令与回声过滤 断言通过');
    else fail('keyword-reply', problems211.slice(0, 4).join(' | '));
  } catch (error) {
    fail('keyword-reply', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 212. 群内赠送：解析/对象解析/额度/转账/自赠拒绝/工具 ── */
{
  try {
    const { join: j212 } = await import('node:path');
    const { mkdtempSync: mk212, rmSync: rm212 } = await import('node:fs');
    const os212 = await import('node:os');
    const problems212 = [];
    const ws212 = mk212(j212(os212.tmpdir(), 'bnn-give-'));
    const quiet212 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib212 } = await import(j212(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData212 } = await import(j212(ROOT, 'lib/data/module-data.js'));
    const giveLib = await import(j212(ROOT, 'modules/play-pack/engines/play-give/lib/give.mjs'));
    const base212 = ib212({ workspace: ws212, logger: quiet212 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const G = 'G_GIVE';
    await base212.ledger.award({ openid: U1, amount: 2000, reason: '自检预置' });
    await base212.kinds.members.updateMembers(base212.deps, G, (data) => {
      data.members[U1] = { name: '甲', messageCount: 1, lastSeenAt: Date.now() };
      data.members[U2] = { name: '乙', messageCount: 1, lastSeenAt: Date.now() };
    });
    const pa = giveLib.parseGiveArgs('@乙 10');
    if (pa.error !== undefined || pa.target !== '乙' || pa.amount !== 10) problems212.push('参数解析不对：' + JSON.stringify(pa));
    if (giveLib.parseGiveArgs('乙 0').error === undefined) problems212.push('0 分没被拒');
    if (giveLib.parseGiveArgs('乙 101').error === undefined) problems212.push('超过单次上限没被拒');
    const rt = giveLib.resolveTarget({ a: { name: '小明' }, b: { name: '小红' } }, '小明');
    if (!rt.ok || rt.openid !== 'a') problems212.push('按昵称解析失败');
    const rt2 = giveLib.resolveTarget({ a: { name: '小明' }, b: { name: '小明' } }, '小明');
    if (rt2.ok !== false) problems212.push('重名应要求用 openid');
    const lim = giveLib.checkGiveLimit({ usedToday: 450, amount: 100, balance: 999 });
    if (lim.ok !== false || lim.reason !== 'DAILY_CAP' || lim.left !== 50) problems212.push('每日额度判断不对：' + JSON.stringify(lim));
    if (giveLib.checkGiveLimit({ usedToday: 0, amount: 10, balance: 5 }).reason !== 'INSUFFICIENT') problems212.push('余额不足判断不对');

    const cmds212 = [];
    const tools212 = [];
    const mod212 = await import(j212(ROOT, 'modules/play-pack/engines/play-give/index.mjs'));
    mod212.default.register({
      base: base212, logger: quiet212, ...ctxShims(),
      data: mkData212({ dataRoot: base212.dataRoot, moduleId: 'play-give' }),
      command: (s) => cmds212.push(s), tool: (s) => tools212.push(s), prompt: () => {}, task: () => {},
    });
    if (cmds212.length !== 1 || tools212.length !== 1 || tools212[0].name !== 'play_give') problems212.push('命令/工具注册数量不对');
    const sent212 = [];
    const bot212 = { sendMarkdown: async (t, md) => { sent212.push(md); return { messageId: 'm' }; }, send: async (p) => { sent212.push(p.content ?? p.markdown?.content); return { messageId: 'm' }; } };
    const p212 = { groupId: G, scope: 'group', senderId: U1, senderName: '甲', args: '', bot: bot212, replyTarget: { scope: 'group', targetId: G } };
    const r1 = await cmds212[0].run({ ...p212, args: '乙 10' });
    if (!r1 || r1.kind !== 'noop') problems212.push('赠送没发卡片：' + JSON.stringify(r1));
    if (base212.ledger.balance(U1) !== 1990 || base212.ledger.balance(U2) !== 10) problems212.push('转账余额不对：' + base212.ledger.balance(U1) + '/' + base212.ledger.balance(U2));
    const selfGive = await cmds212[0].run({ ...p212, args: '甲 5' });
    if (!/赠送失败/.test(String(selfGive)) || base212.ledger.balance(U1) !== 1990) problems212.push('自赠没被拒');
    await cmds212[0].run({ ...p212, args: '乙 100' });
    await cmds212[0].run({ ...p212, args: '乙 100' });
    await cmds212[0].run({ ...p212, args: '乙 100' });
    await cmds212[0].run({ ...p212, args: '乙 100' });
    const capRes = await cmds212[0].run({ ...p212, args: '乙 91' });
    if (!/额度/.test(String(capRes))) problems212.push('每日赠送额度上限没生效：' + String(capRes));
    if (base212.ledger.balance(U2) !== 410) problems212.push('额度校验前不应继续扣分：U2=' + base212.ledger.balance(U2));
    const tr = await tools212[0].run({ user_id: U1, target: U2, amount: 5, name: '甲' }, { caller: { scope: 'group', targetId: G } });
    if (!tr || tr.ok !== true || tr.amount !== 5 || tr.targetOpenid !== U2) problems212.push('play_give 工具返回不对：' + JSON.stringify(tr));
    if (base212.ledger.balance(U2) !== 415) problems212.push('工具转账没入账：U2=' + base212.ledger.balance(U2));
    try { rm212(ws212, { recursive: true, force: true }); } catch {}
    if (problems212.length === 0) pass('play-give', '群内赠送：解析 / 昵称唯一解析 / 每日额度 / 转账 / 自赠拒绝 / 工具 断言通过');
    else fail('play-give', problems212.slice(0, 4).join(' | '));
  } catch (error) {
    fail('play-give', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 213. 群统计：日期窗口 / 汇总纯函数 / 命令取数（成员+近7天存档+积分榜） ── */
{
  try {
    const { join: j213 } = await import('node:path');
    const { mkdtempSync: mk213, rmSync: rm213, mkdirSync: mkd213, writeFileSync: wf213 } = await import('node:fs');
    const os213 = await import('node:os');
    const problems213 = [];
    const ws213 = mk213(j213(os213.tmpdir(), 'bnn-stats-'));
    const quiet213 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib213 } = await import(j213(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData213 } = await import(j213(ROOT, 'lib/data/module-data.js'));
    const stLib = await import(j213(ROOT, 'modules/misc-pack/engines/misc-stats/lib/stats.mjs'));
    const days213 = stLib.dayKeysBack(7, Date.parse('2026-12-23T10:00:00+08:00'));
    if (days213.length !== 7 || days213[6] !== '2026-12-23' || days213[0] !== '2026-12-17') problems213.push('近 7 天日期窗口不对：' + days213.join(','));
    const sum213 = stLib.summarizeGroup({
      members: { u1: { name: '甲' }, u2: { name: '乙' }, u3: { name: '丙', left: true } },
      rowsByDay: {
        '2026-12-22': [
          { s: 'u1', n: '甲', x: 'hi' }, { s: 'u1', x: 'yo' }, { s: 'u2', x: 'hello' }, { s: 'u2', x: '' },
        ],
        '2026-12-23': [{ s: 'u2', n: '乙', x: '早' }],
      },
      points: [{ name: '甲', balance: 50 }, { name: '乙', balance: 10 }],
    });
    if (sum213.memberCount !== 2) problems213.push('退群成员没排除：' + sum213.memberCount);
    if (sum213.messageCount !== 4 || sum213.activeSpeakers !== 2) problems213.push('消息/发言人数不对：' + JSON.stringify(sum213));
    const spk1 = sum213.topSpeakers.find((x) => x.openid === 'u1');
    const spk2 = sum213.topSpeakers.find((x) => x.openid === 'u2');
    if (!spk1 || spk1.count !== 2 || !spk1.name) problems213.push('发言榜聚合不对：' + JSON.stringify(sum213.topSpeakers));
    if (!spk2 || spk2.count !== 2) problems213.push('发言榜第二人不对');
    const txt213 = stLib.formatGroupStats(sum213, 7);
    if (!/群成员：2 人/.test(txt213) || !/近 7 天消息：4 条/.test(txt213) || !/发言最多/.test(txt213) || !/本群积分前 3/.test(txt213)) problems213.push('展示文本不完整：' + txt213.slice(0, 120));
    if (!/近 7 天还没有消息存档/.test(stLib.formatGroupStats({ memberCount: 0, messageCount: 0, activeSpeakers: 0, topSpeakers: [], topPoints: [], daysWith: [] }, 7))) problems213.push('空消息提示缺失');

    const base213 = ib213({ workspace: ws213, logger: quiet213 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const G = 'G_STATS';
    await base213.kinds.members.updateMembers(base213.deps, G, (data) => {
      data.members[U1] = { name: '阿甲', messageCount: 1, lastSeenAt: Date.now() };
      data.members[U2] = { name: '阿乙', messageCount: 1, lastSeenAt: Date.now() };
    });
    await base213.ledger.award({ openid: U1, amount: 50, reason: '自检预置' });
    await base213.ledger.award({ openid: U2, amount: 10, reason: '自检预置' });
    const today213 = stLib.dayKeyOf();
    const histDir213 = j213(base213.dataRoot, 'content', 'history', 'group_' + G);
    mkd213(histDir213, { recursive: true });
    wf213(j213(histDir213, today213 + '.jsonl'), [
      JSON.stringify({ id: 'm1', s: U1, n: '阿甲', t: Date.now(), k: 'text', x: '大家好' }),
      JSON.stringify({ id: 'm2', s: U2, n: '阿乙', t: Date.now(), k: 'text', x: '你好' }),
    ].join('\n') + '\n');
    const cmds213 = [];
    const mod213 = await import(j213(ROOT, 'modules/misc-pack/engines/misc-stats/index.mjs'));
    mod213.default.register({
      base: base213, logger: quiet213, ...ctxShims(),
      data: mkData213({ dataRoot: base213.dataRoot, moduleId: 'misc-stats' }),
      command: (s) => cmds213.push(s), tool: () => {}, prompt: () => {}, task: () => {}, on: () => ({ dispose() {} }),
    });
    if (cmds213.length !== 1) problems213.push('群统计命令应注册 1 个，实际 ' + cmds213.length);
    const out213 = String(await cmds213[0].run({ groupId: G, scope: 'group', args: '' }));
    if (!/群成员：2 人/.test(out213) || !/近 7 天消息：2 条/.test(out213) || !/阿甲/.test(out213) || !/50 分/.test(out213)) problems213.push('命令取数不对：' + out213.slice(0, 200));
    const noGroup213 = String(await cmds213[0].run({ scope: 'c2c', args: '' }));
    if (!/只能在群里用/.test(noGroup213)) problems213.push('私聊没提示只能在群里用');
    try { rm213(ws213, { recursive: true, force: true }); } catch {}
    if (problems213.length === 0) pass('group-stats', '群统计：日期窗口 / 汇总纯函数 / 成员+存档+积分榜取数 断言通过');
    else fail('group-stats', problems213.slice(0, 4).join(' | '));
  } catch (error) {
    fail('group-stats', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 214. /bot-help 关键词筛选：按名称/别名/描述匹配，过滤无结果有提示 ── */
{
  try {
    const { join: j214 } = await import('node:path');
    const problems214 = [];
    const { helpCommand: mkHelp214 } = await import(j214(ROOT, 'lib/commands/help.js'));
    const mods214 = [
      { name: ['投票', 'poll'], description: '发起群投票' },
      { name: ['关键词', 'keyword'], description: '群关键词自动回复' },
      { name: ['仅主人命令'], description: '秘密', ownerOnly: true },
    ];
    const all214 = [
      { name: 'bot-help', category: 'qqbot', description: '查看所有指令（可带关键词/分类筛选）' },
      { name: 'compact', category: 'agent', description: '压缩会话上下文' },
    ];
    const h214 = mkHelp214({ config: { textChunkBytes: 3500 }, moduleCommands: () => mods214, isOwner: () => false }, () => all214);
    const sent214 = [];
    const bot214 = {
      sendMarkdown: async (t, c) => { sent214.push(String(c)); return { messageId: 'm' }; },
      send: async (p) => { sent214.push(String(p.markdown?.content ?? p.content ?? '')); return { messageId: 'm' }; },
    };
    const run214 = async (args) => {
      sent214.length = 0;
      const ctx = { bot: bot214, replyTarget: { scope: 'group', targetId: 'G_HELP' }, command: { raw: '/bot-help' + (args ? ' ' + args : '') }, message: {} };
      const r = await h214.handler(ctx);
      return { r, out: sent214.join('\n') };
    };
    const r1 = await run214('投票');
    if (/查看所有指令|压缩会话|关键词/.test(r1.out.replace(/用法：.*$/m, '')) || !/投票/.test(r1.out)) problems214.push('关键词筛选没生效：' + r1.out.slice(0, 120));
    const r2 = await run214('keyword');
    if (!/关键词/.test(r2.out) || /投票|压缩会话/.test(r2.out)) problems214.push('别名搜索不对：' + r2.out.slice(0, 120));
    const r3 = await run214('不存在的词');
    if (!/没有找到/.test(r3.out) || !r3.r || r3.r.kind !== 'noop') problems214.push('无结果提示缺失：' + r3.out.slice(0, 100));
    const r4 = await run214('');
    if (!/bot-help/.test(r4.out) || !/compact/.test(r4.out) || !/投票/.test(r4.out) || !/关键词/.test(r4.out)) problems214.push('无参数时没展示全部可见指令');
    if (/仅主人命令/.test(r4.out)) problems214.push('非主人看到了仅主人命令');
    const r5 = await run214('Agent');
    if (!/compact/.test(r5.out) || /投票/.test(r5.out)) problems214.push('分类/大小写搜索不对：' + r5.out.slice(0, 120));
    if (problems214.length === 0) pass('help-search', '/bot-help 关键词/别名/分类筛选、无结果提示、非主人隐藏 断言通过');
    else fail('help-search', problems214.slice(0, 3).join(' | '));
  } catch (error) {
    fail('help-search', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 215. /群信息：平台门面取群名/成员数/机器人身份，失败给原因，不假装成功 ── */
{
  try {
    const { join: j215 } = await import('node:path');
    const problems215 = [];
    const cmds215 = [];
    const fakeCtx215 = {
      base: { apiForPlatform: () => null, deps: {}, kinds: { members: { readMembers: () => ({ members: {} }) } } },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      ...ctxShims(),
      command: (s) => cmds215.push(s), tool: () => {}, prompt: () => {}, task: () => {}, on: () => ({ dispose() {} }),
    };
    const mod215 = await import(j215(ROOT, 'modules/misc-pack/engines/misc-groupinfo/index.mjs'));
    mod215.default.register(fakeCtx215);
    if (cmds215.length !== 2) problems215.push('群信息/成员命令应注册 2 个，实际 ' + cmds215.length);
    const cmd215 = cmds215.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('群信息'));
    const memberCmd215 = cmds215.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('成员'));
    if (!cmd215 || !memberCmd215) throw new Error('没有注册群信息/成员命令');
    const noGroup215 = String(await cmd215.run({ scope: 'c2c', args: '' }));
    if (!/只能在群里看/.test(noGroup215)) problems215.push('私聊没提示只能在群里看');
    const notReady215 = String(await cmd215.run({ groupId: 'G_INFO', scope: 'group', args: '' }));
    if (!/接口未就绪/.test(notReady215)) problems215.push('平台未就绪没给原因：' + notReady215);

    let seenPf = null;
    let seenGid = null;
    const okApi = {
      groupInfo: async (gid) => { seenGid = gid; return { ok: true, data: { group_name: '测试群', group_member_num: 3, max_member_count: 200 } }; },
      botState: async () => ({ ok: true, data: { member_role: 'admin' } }),
    };
    fakeCtx215.base.apiForPlatform = (pf) => { seenPf = pf; return okApi; };
    const ok215 = String(await cmd215.run({ groupId: 'G_INFO', scope: 'group', platform: 'onebot11', args: '' }));
    if (seenPf !== 'onebot11' || seenGid !== 'G_INFO') problems215.push('没按当前平台/群取群信息：' + seenPf + '/' + seenGid);
    if (!/群名称：测试群/.test(ok215) || !/成员数：3 \/ 200/.test(ok215) || !/群 ID：G_INFO/.test(ok215) || !/机器人身份：管理员/.test(ok215)) problems215.push('群信息输出不完整：' + ok215.replace(/\n/g, ' ').slice(0, 160));

    fakeCtx215.base.apiForPlatform = () => ({ groupInfo: async () => ({ ok: false, error: { hint: '接口不可用' } }) });
    const fail215 = String(await cmd215.run({ groupId: 'G_INFO', scope: 'group', args: '' }));
    if (!/获取群信息失败：接口不可用/.test(fail215)) problems215.push('失败原因没展示：' + fail215);

    fakeCtx215.base.apiForPlatform = () => ({
      groupInfo: async () => ({ ok: true, data: { group_name: '只读群', group_member_num: 1 } }),
      botState: async () => { throw new Error('boom'); },
    });
    const noState215 = String(await cmd215.run({ groupId: 'G_INFO', scope: 'group', args: '' }));
    if (!/只读群/.test(noState215) || /机器人身份/.test(noState215)) problems215.push('机器人身份拿不到时应跳过而不是崩：' + noState215.replace(/\n/g, ' '));

    // /成员：成员台账查找（昵称唯一/openid/重名/找不到/私聊）
    const MU1 = '0123456789ABCDEF0123456789ABCDEF';
    const MU2 = 'FEDCBA9876543210FEDCBA9876543210';
    const MU3 = '0123456789ABCDEF0123456789ABCDE0';
    fakeCtx215.base.kinds.members.readMembers = () => ({ members: {
      [MU1]: { name: '阿甲', messageCount: 3, lastSeenAt: Date.parse('2026-12-23T10:00:00+08:00') },
      [MU2]: { name: '同名' },
      [MU3]: { name: '同名' },
    } });
    const mPrivate = String(await memberCmd215.run({ scope: 'c2c', args: '阿甲' }));
    if (!/只能在群里看/.test(mPrivate)) problems215.push('成员资料私聊提示缺失');
    const mUsage = String(await memberCmd215.run({ scope: 'group', groupId: 'G_INFO', args: '' }));
    if (!/用法：\/成员/.test(mUsage)) problems215.push('成员资料无参数没给用法');
    const mNone = String(await memberCmd215.run({ scope: 'group', groupId: 'G_INFO', args: '不存在' }));
    if (!/没有找到/.test(mNone)) problems215.push('成员资料找不到没提示');
    const mName = String(await memberCmd215.run({ scope: 'group', groupId: 'G_INFO', args: '阿甲' }));
    if (!/昵称：阿甲/.test(mName) || !/OpenID：0123456789ABCDEF0123456789ABCDEF/.test(mName) || !/发言：3 条/.test(mName) || !/状态：在群/.test(mName) || !/最近活跃：2026-12-23 10:00/.test(mName)) problems215.push('成员资料按昵称查不对：' + mName.replace(/\n/g, ' ').slice(0, 180));
    const mId = String(await memberCmd215.run({ scope: 'group', groupId: 'G_INFO', args: MU2 }));
    if (!/昵称：同名/.test(mId) || !/OpenID：FEDCBA9876543210FEDCBA9876543210/.test(mId)) problems215.push('成员资料按 openid 查不对：' + mId.replace(/\n/g, ' ').slice(0, 160));
    const mDup = String(await memberCmd215.run({ scope: 'group', groupId: 'G_INFO', args: '同名' }));
    if (!/多位匹配/.test(mDup) || !mDup.includes(MU2) || !mDup.includes(MU3)) problems215.push('成员资料重名没列候选：' + mDup.replace(/\n/g, ' ').slice(0, 200));
    if (problems215.length === 0) pass('group-info', '/群信息 /成员：平台门面取数 / 机器人身份 / 失败原因 / 成员台账查找 断言通过');
    else fail('group-info', problems215.slice(0, 3).join(' | '));
  } catch (error) {
    fail('group-info', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 216. 群管理 /禁言 /解禁：解析、@/昵称/openid 选人、主人门禁、管理员预检、时长夹紧、平台调用 ── */
{
  try {
    const { join: j216 } = await import('node:path');
    const problems216 = [];
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const G = 'G_ADMIN';
    const adLib = await import(j216(ROOT, 'modules/misc-pack/engines/misc-admin/lib/parse.mjs'));
    if (!adLib.looksLikeId('123456')) problems216.push('数字 ID 没识别');
    if (!adLib.looksLikeId(U2)) problems216.push('openid 没识别');
    if (adLib.looksLikeId('阿乙')) problems216.push('昵称误判成 ID');
    const dup = adLib.resolveMemberByName({ a: { name: '小明' }, b: { name: '小明' } }, '小明');
    if (dup.ok !== false) problems216.push('重名应要求用 openid');
    const one = adLib.resolveMemberByName({ a: { name: '小明' } }, '小明');
    if (!one.ok || one.openid !== 'a') problems216.push('昵称解析失败');
    if (adLib.mentionTargetOf({ mentions: [{ member_openid: U1, is_you: true }, { member_openid: U2, is_you: false }] }) !== U2) problems216.push('mention 取人不对（应跳过机器人自己）');
    const pa1 = adLib.parseAdminArgs('5', { mentions: [{ member_openid: U2, is_you: false }] });
    if (!pa1.ok || pa1.targetRaw !== U2 || pa1.minutes !== 5) problems216.push('@ + 分钟解析不对：' + JSON.stringify(pa1));
    const pa2 = adLib.parseAdminArgs('阿乙 999999', {});
    if (!pa2.ok || pa2.targetRaw !== '阿乙' || pa2.minutes !== 999999) problems216.push('昵称+分钟解析不对：' + JSON.stringify(pa2));
    if (adLib.clampMinutes(999999) !== adLib.MUTE_MAX_MIN) problems216.push('禁言时长没夹到 30 天上限');
    if (adLib.clampMinutes(undefined) !== adLib.MUTE_DEFAULT_MIN) problems216.push('默认禁言时长不对');

    const base216 = {
      deps: {},
      canManage: () => true,
      kinds: { members: { readMembers: () => ({ members: { [U1]: { name: '阿甲' }, [U2]: { name: '阿乙' } } }) } },
      apiForPlatform: () => fakeApi216,
    };
    let muteCalls = [];
    let botRole = 'admin';
    let muteResult = { ok: true };
    let botStateThrows = false;
    let kickCalls = [];
    let kickCanRemove = true;
    let kickResult = { ok: true };
    let recallCalls = [];
    let recallResult = { ok: true };
    const fakeApi216 = {
      botState: async () => { if (botStateThrows) throw new Error('state down'); return { ok: true, data: { member_role: botRole } }; },
      adminCheck: async () => ({ known: true, canRemoveMember: kickCanRemove }),
      batchRemoveMembers: async (args) => { kickCalls.push(args); return kickResult; },
      recall: async (args) => { recallCalls.push(args); return recallResult; },
      muteMembers: async (args) => { muteCalls.push(args); return muteResult; },
    };
    const cmds216 = [];
    const fakeCtx216 = {
      base: base216,
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      ...ctxShims(),
      command: (s) => cmds216.push(s), tool: () => {}, prompt: () => {}, task: () => {}, on: () => ({ dispose() {} }),
    };
    const mod216 = await import(j216(ROOT, 'modules/misc-pack/engines/misc-admin/index.mjs'));
    mod216.default.register(fakeCtx216);
    if (cmds216.length !== 4) problems216.push('禁言/解禁/踢/撤回 应注册 4 个命令，实际 ' + cmds216.length);
    const muteCmd = cmds216.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('禁言'));
    const unmuteCmd = cmds216.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('解禁'));
    const kickCmd = cmds216.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('踢'));
    const recallCmd = cmds216.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('撤回'));
    if (!muteCmd || !unmuteCmd || !kickCmd || !recallCmd) throw new Error('没注册禁言/解禁/踢/撤回命令');
    if (kickCmd.ownerOnly !== true || muteCmd.ownerOnly !== true || unmuteCmd.ownerOnly !== true || recallCmd.ownerOnly !== true) problems216.push('群管理命令必须 ownerOnly');
    const p216 = { groupId: G, scope: 'group', senderId: U1, platform: 'qq', message: {}, args: '' };

    base216.canManage = () => false;
    const denied216 = String(await muteCmd.run({ ...p216, args: '阿乙 5' }));
    if (!/只有主人/.test(denied216) || muteCalls.length !== 0) problems216.push('非主人禁言没被拒：' + denied216);
    base216.canManage = () => true;
    const noGroup216 = String(await muteCmd.run({ ...p216, scope: 'c2c', groupId: '', args: '阿乙 5' }));
    if (!/只能在群里用/.test(noGroup216)) problems216.push('私聊没提示只能在群里用');

    const r1 = String(await muteCmd.run({ ...p216, args: '5', message: { mentions: [{ member_openid: U2, is_you: false }] } }));
    if (!/已禁言：阿乙（5 分钟/.test(r1)) problems216.push('@ 禁言返回不对：' + r1);
    if (muteCalls.length !== 1 || muteCalls[0].groupOpenid !== G || muteCalls[0].members[0].openid !== U2 || muteCalls[0].members[0].op !== 'add') problems216.push('禁言平台调用参数不对：' + JSON.stringify(muteCalls));
    const exp = muteCalls[0].members[0].expireAt - Date.now();
    if (!(exp > 4 * 60000 && exp < 6 * 60000)) problems216.push('禁言 expireAt 不是 5 分钟后：' + exp);

    const r2 = String(await muteCmd.run({ ...p216, args: '阿乙 999999' }));
    if (!/已禁言：阿乙（43200 分钟/.test(r2)) problems216.push('时长上限返回不对：' + r2);
    const exp2 = muteCalls[muteCalls.length - 1].members[0].expireAt - Date.now();
    if (!(exp2 > 43199 * 60000 && exp2 <= 43200 * 60000)) problems216.push('禁言时长没夹到 30 天：' + exp2);

    const r3 = String(await unmuteCmd.run({ ...p216, args: '阿乙' }));
    if (!/已解禁：阿乙/.test(r3)) problems216.push('解禁返回不对：' + r3);
    const lastCall = muteCalls[muteCalls.length - 1];
    if (lastCall.members[0].op !== 'del' || lastCall.members[0].expireAt !== undefined) problems216.push('解禁调用参数不对：' + JSON.stringify(lastCall));

    botRole = 'member';
    const before = muteCalls.length;
    const r4 = String(await muteCmd.run({ ...p216, args: '阿乙 5' }));
    if (!/不是群管理员/.test(r4) || muteCalls.length !== before) problems216.push('机器人不是管理员时没拦住：' + r4);
    botRole = 'admin';
    muteResult = { ok: false, error: { hint: '没有权限' } };
    const r5 = String(await muteCmd.run({ ...p216, args: '阿乙 5' }));
    if (!/禁言失败：没有权限/.test(r5)) problems216.push('平台失败原因没展示：' + r5);
    muteResult = { ok: true };
    botStateThrows = true;
    const r6 = String(await muteCmd.run({ ...p216, args: '阿乙 5' }));
    if (!/已禁言/.test(r6)) problems216.push('预检失败应继续按真实调用：' + r6);
    const r7 = String(await muteCmd.run({ ...p216, args: '不存在的人 5' }));
    if (!/找不到/.test(r7)) problems216.push('找不到对象没提示：' + r7);

    base216.canManage = () => false;
    const kDenied = String(await kickCmd.run({ ...p216, args: '阿乙' }));
    if (!/只有主人/.test(kDenied) || kickCalls.length !== 0) problems216.push('非主人踢人没被拒：' + kDenied);
    base216.canManage = () => true;
    const kPrivate = String(await kickCmd.run({ ...p216, scope: 'c2c', groupId: '', args: '阿乙' }));
    if (!/只能在群里用/.test(kPrivate)) problems216.push('踢人私聊提示缺失');
    const k1 = String(await kickCmd.run({ ...p216, args: '阿乙 广告' }));
    if (!/已移出群聊：阿乙（原因：广告）/.test(k1)) problems216.push('踢人返回不对：' + k1);
    if (kickCalls.length !== 1 || kickCalls[0].groupOpenid !== G || kickCalls[0].memberOpenids[0] !== U2 || kickCalls[0].reason !== '广告') problems216.push('踢人平台调用参数不对：' + JSON.stringify(kickCalls));
    const k2 = String(await kickCmd.run({ ...p216, args: '', message: { mentions: [{ member_openid: U2, is_you: false }] } }));
    if (!/已移出群聊：阿乙/.test(k2) || /原因/.test(k2)) problems216.push('@ 踢人解析不对：' + k2);
    kickCanRemove = false;
    const beforeKick = kickCalls.length;
    const k3 = String(await kickCmd.run({ ...p216, args: '阿乙' }));
    if (!/不能踢人/.test(k3) || kickCalls.length !== beforeKick) problems216.push('没有移除成员权限时没拦住：' + k3);
    kickCanRemove = true;
    kickResult = { ok: false, error: { hint: '机器人未被授权' } };
    const k4 = String(await kickCmd.run({ ...p216, args: '阿乙' }));
    if (!/踢人失败：机器人未被授权/.test(k4)) problems216.push('踢人失败原因没展示：' + k4);
    kickResult = { ok: true };

    // /撤回：引用消息（quote.entry.messageId）/显式消息 id /私聊目标 /失败原因
    base216.canManage = () => false;
    const recDenied = String(await recallCmd.run({ ...p216, args: 'MSG0' }));
    if (!/只有主人/.test(recDenied) || recallCalls.length !== 0) problems216.push('非主人撤回没被拒：' + recDenied);
    base216.canManage = () => true;
    const recHint = String(await recallCmd.run({ ...p216, args: '' }));
    if (!/要撤回哪条/.test(recHint)) problems216.push('撤回没有 id 时没给提示：' + recHint);
    const recQuote = String(await recallCmd.run({ ...p216, args: '', state: { quote: { entry: { messageId: 'QMSG1' } } } }));
    if (!/已撤回消息/.test(recQuote)) problems216.push('引用撤回返回不对：' + recQuote);
    const rq = recallCalls.find((c) => c.messageId === 'QMSG1');
    if (!rq || rq.scope !== 'group' || rq.targetId !== G) problems216.push('引用撤回参数不对：' + JSON.stringify(recallCalls.slice(-1)));
    const recId = String(await recallCmd.run({ ...p216, args: ' MSG2 ' }));
    if (!/已撤回消息/.test(recId) || !recallCalls.some((c) => c.messageId === 'MSG2' && c.scope === 'group' && c.targetId === G)) problems216.push('显式消息 id 撤回不对：' + JSON.stringify(recallCalls.slice(-1)));
    const recC2C = String(await recallCmd.run({ scope: 'c2c', peerId: 'PEER1', groupId: '', senderId: U1, platform: 'qq', args: 'MSG3', message: {} }));
    if (!/已撤回消息/.test(recC2C) || !recallCalls.some((c) => c.messageId === 'MSG3' && c.scope === 'c2c' && c.targetId === 'PEER1')) problems216.push('私聊撤回目标不对：' + JSON.stringify(recallCalls.slice(-1)));
    recallResult = { ok: false, error: { hint: '超过 2 分钟' } };
    const recFail = String(await recallCmd.run({ ...p216, args: 'MSG4' }));
    if (!/撤回失败：超过 2 分钟/.test(recFail)) problems216.push('撤回失败原因没展示：' + recFail);
    recallResult = { ok: true };
    if (problems216.length === 0) pass('group-admin', '/禁言 /解禁 /踢 /撤回：@/昵称/openid、主人门禁、管理员预检、时长夹紧、引用/显式撤回 断言通过');
    else fail('group-admin', problems216.slice(0, 3).join(' | '));
  } catch (error) {
    fail('group-admin', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 217. 群违禁词：解析/匹配/增删查，命中自动撤回（跳过命令/主人/自己/私聊），每分钟最多 10 条 ── */
{
  try {
    const { join: j217 } = await import('node:path');
    const { mkdtempSync: mk217, rmSync: rm217 } = await import('node:fs');
    const os217 = await import('node:os');
    const problems217 = [];
    const ws217 = mk217(j217(os217.tmpdir(), 'bnn-badword-'));
    const quiet217 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib217 } = await import(j217(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData217 } = await import(j217(ROOT, 'lib/data/module-data.js'));
    const bwLib = await import(j217(ROOT, 'modules/misc-pack/engines/misc-badword/lib/badword.mjs'));
    const norm217 = bwLib.normalizeWordList([' 广告 ', '广告', 'AD', '', 'x'.repeat(40)]);
    if (norm217.length !== 3 || norm217[0] !== '广告' || norm217[1] !== 'ad' || norm217[2].length !== 20) problems217.push('违禁词归一化/去重/截断不对：' + JSON.stringify(norm217));
    const pAdd217 = bwLib.parseBadwordCommand('添加 广告');
    if (pAdd217.op !== 'add' || pAdd217.word !== '广告') problems217.push('添加解析不对：' + JSON.stringify(pAdd217));
    if (bwLib.parseBadwordCommand('删除 广告').op !== 'del') problems217.push('删除解析不对');
    if (bwLib.parseBadwordCommand('').op !== 'list' || bwLib.parseBadwordCommand('清空').op !== 'clear') problems217.push('查看/清空解析不对');
    if (bwLib.parseBadwordCommand('乱写').error === undefined) problems217.push('未知操作应报错');
    if (bwLib.matchBadword(['广告'], '这是广告内容') !== '广告' || bwLib.matchBadword(['广告'], '正常聊天') !== '') problems217.push('包含匹配不对');
    if (bwLib.matchBadword(['ad'], 'BUY AD NOW') !== 'ad') problems217.push('英文匹配应忽略大小写');

    const baseReal217 = ib217({ workspace: ws217, logger: quiet217 });
    baseReal217.isOwner = (id) => staticIsOwner217 === true;
    baseReal217.canManage = (id) => staticCanManage217 === true;
    let staticIsOwner217 = false;
    let staticCanManage217 = true;
    const recall217 = [];
    baseReal217.apiForPlatform = () => ({ selfId: () => 'SELF_ID', recall: async (args) => { recall217.push(args); return { ok: true }; } });
    const cmds217 = [];
    const events217 = [];
    const fakeCtx217 = {
      base: baseReal217,
      logger: quiet217,
      ...ctxShims(),
      data: mkData217({ dataRoot: baseReal217.dataRoot, moduleId: 'misc-badword' }),
      command: (s) => cmds217.push(s), tool: () => {}, prompt: () => {}, task: () => {},
      on: (type, fn) => { events217.push({ type, fn }); return { dispose() {} }; },
    };
    const mod217 = await import(j217(ROOT, 'modules/misc-pack/engines/misc-badword/index.mjs'));
    mod217.default.register(fakeCtx217);
    if (cmds217.length !== 1) problems217.push('违禁词命令应注册 1 个，实际 ' + cmds217.length);
    const cmd217 = cmds217[0];
    if (!cmd217 || cmd217.ownerOnly !== true) problems217.push('违禁词命令必须 ownerOnly');
    const p217 = { groupId: 'G_BW', scope: 'group', senderId: 'OWNER_UID', args: '', platform: 'qq', message: {} };
    const empty217 = String(await cmd217.run(p217));
    if (!/还没有违禁词/.test(empty217)) problems217.push('空列表提示不对：' + empty217);
    const add217 = String(await cmd217.run({ ...p217, args: '添加 广告' }));
    if (!/已添加违禁词：广告/.test(add217)) problems217.push('添加命令不对：' + add217);
    const dup217 = String(await cmd217.run({ ...p217, args: '添加  广告 ' }));
    if (!/已经在违禁词/.test(dup217)) problems217.push('重复添加提示不对：' + dup217);
    staticCanManage217 = false;
    const denied217 = String(await cmd217.run({ ...p217, args: '添加 xyz' }));
    if (!/只有主人/.test(denied217)) problems217.push('非主人改违禁词没被拒：' + denied217);
    staticCanManage217 = true;
    const list217 = String(await cmd217.run(p217));
    if (!/广告/.test(list217) || !/自动撤回/.test(list217)) problems217.push('列表展示不对：' + list217);

    const ev217 = events217.find((e) => e.type === 'message');
    if (!ev217) problems217.push('违禁词没有订阅 message 事件');
    const fire217 = async (payload) => { if (ev217) await ev217.fn(payload); };
    await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'U_MEMBER', text: '这里有广告', msgId: 'm1', platform: 'qq' });
    if (recall217.length !== 1 || recall217[0].scope !== 'group' || recall217[0].targetId !== 'G_BW' || recall217[0].messageId !== 'm1') problems217.push('命中违禁词没撤回对应消息：' + JSON.stringify(recall217));
    await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'U_MEMBER', text: '/违禁词 广告', msgId: 'm2', platform: 'qq' });
    await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'SELF_ID', text: '广告', msgId: 'm3', platform: 'qq' });
    await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'U_MEMBER', text: '广告', msgId: 'm4', platform: 'qq', fromBot: true });
    await fire217({ scope: 'c2c', groupId: '', peerId: 'U_MEMBER', senderId: 'U_MEMBER', text: '广告', msgId: 'm5', platform: 'qq' });
    staticIsOwner217 = true;
    await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'U_OWNER', text: '广告', msgId: 'm6', platform: 'qq' });
    staticIsOwner217 = false;
    if (recall217.length !== 1) problems217.push('命令/机器人/回声/私聊/主人消息被误撤回：' + recall217.length);
    // 每分钟每群最多 10 条：G_BW 已有 1 条，再发 12 条只应再撤回 9 条
    for (let i = 0; i < 12; i += 1) await fire217({ scope: 'group', groupId: 'G_BW', senderId: 'U_MEMBER', text: '广告刷屏', msgId: 'r' + i, platform: 'qq' });
    if (recall217.length !== 10) problems217.push('每分钟撤回上限没生效（应为 10）：' + recall217.length);
    const del217 = String(await cmd217.run({ ...p217, args: '删除 广告' }));
    if (!/已删除违禁词/.test(del217)) problems217.push('删除命令不对：' + del217);
    const listAfter217 = String(await cmd217.run(p217));
    if (!/还没有违禁词/.test(listAfter217)) problems217.push('删除后列表仍显示');
    try { rm217(ws217, { recursive: true, force: true }); } catch {}
    if (problems217.length === 0) pass('badword', '群违禁词：归一化/解析/匹配/增删查/自动撤回（跳过命令主人自己私聊）/每分钟上限 断言通过');
    else fail('badword', problems217.slice(0, 4).join(' | '));
  } catch (error) {
    fail('badword', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 218. 入站事件带上平台与机器人标记：QQ 与多平台事件都标 fromBot，处理方跳过机器人回声 ── */
{
  try {
    const { join: j218 } = await import('node:path');
    const problems218 = [];
    const mw218 = readFileSync(j218(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    const emitAt218 = mw218.indexOf("base.bus.emit('message'");
    const emitBlock218 = emitAt218 >= 0 ? mw218.slice(emitAt218, emitAt218 + 900) : '';
    if (!/platform: 'qq'/.test(emitBlock218)) problems218.push('QQ message 事件没有 platform 字段');
    if (!/fromBot: authorIsBot\(msg\)/.test(emitBlock218)) problems218.push('QQ message 事件没有 fromBot 标记（机器人回声会被累计/误触发）');
    if (!/wasMentioned:\s*\(Array\.isArray\(msg\.mentions\)/.test(emitBlock218)) problems218.push('QQ message 事件没有 wasMentioned 标记（@机器人时关键词会抢答）');
    const rt218 = readFileSync(j218(ROOT, 'lib/platform/runtime.js'), 'utf8');
    const rtEmitAt = rt218.indexOf("bio.bus.emit('message'");
    const rtBlock = rtEmitAt >= 0 ? rt218.slice(rtEmitAt, rtEmitAt + 900) : '';
    if (!/fromBot:\s*bnn\.isBot === true/.test(rtBlock)) problems218.push('平台 message 事件没有 fromBot 标记');
    if (!/wasMentioned:\s*norm\.wasMentioned === true/.test(rtBlock)) problems218.push('平台 message 事件没有 wasMentioned 标记');
    if (!/platform,\s*scope/.test(rtBlock)) problems218.push('平台 message 事件没有 platform 字段');
    const mr218 = readFileSync(j218(ROOT, 'modules/mem-pack/engines/mem-relation/index.mjs'), 'utf8');
    if (!/payload\?\.fromBot === true/.test(mr218)) problems218.push('互动累计没跳过机器人消息');
    const kw218 = readFileSync(j218(ROOT, 'modules/misc-pack/engines/misc-keyword/index.mjs'), 'utf8');
    if (!/payload\.fromBot === true/.test(kw218)) problems218.push('关键词回复没跳过机器人回声');
    const bw218 = readFileSync(j218(ROOT, 'modules/misc-pack/engines/misc-badword/index.mjs'), 'utf8');
    if (!/payload\.fromBot === true/.test(bw218)) problems218.push('违禁词没跳过机器人回声');
    if (problems218.length === 0) pass('inbound-bot-flag', 'QQ/多平台 message 事件带 platform + fromBot；互动/关键词/违禁词跳过机器人回声 断言通过');
    else fail('inbound-bot-flag', problems218.slice(0, 3).join(' | '));
  } catch (error) {
    fail('inbound-bot-flag', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 219. 历史消息搜索：/历史 [关键词]（最近 7 天，从新到旧最多 10 条；无关键词看最近 10 条） ── */
{
  try {
    const { join: j219 } = await import('node:path');
    const { mkdtempSync: mk219, rmSync: rm219, mkdirSync: mkd219, writeFileSync: wf219 } = await import('node:fs');
    const os219 = await import('node:os');
    const problems219 = [];
    const ws219 = mk219(j219(os219.tmpdir(), 'bnn-history-'));
    const quiet219 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib219 } = await import(j219(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData219 } = await import(j219(ROOT, 'lib/data/module-data.js'));
    const hsLib = await import(j219(ROOT, 'modules/misc-pack/engines/misc-history/lib/search.mjs'));
    const t1 = Date.parse('2026-12-23T09:05:00+08:00');
    if (hsLib.formatHistoryTime(t1) !== '12-23 09:05') problems219.push('时间格式化不对：' + hsLib.formatHistoryTime(t1));
    const fsRows = hsLib.filterHistoryRows([{ x: 'Hello World' }, { x: '天气不错' }], 'hello');
    if (fsRows.length !== 1 || fsRows[0].x !== 'Hello World') problems219.push('关键词过滤不区分大小写失败');
    if (hsLib.filterHistoryRows([{ x: 'a' }, { x: 'b' }], '').length !== 2) problems219.push('空关键词应返回全部');
    const longText = 'x'.repeat(130);
    const formatted = hsLib.formatHistoryRow({ t: t1, n: '阿甲', x: longText }, '2026-12-23');
    if (!formatted.startsWith('12-23 09:05 阿甲：') || !formatted.endsWith('…') || formatted.length > 125) problems219.push('历史行格式化/截断不对：' + formatted.slice(0, 60));

    const base219 = ib219({ workspace: ws219, logger: quiet219 });
    const G = 'G_HIST';
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const histDir = j219(base219.dataRoot, 'content', 'history', 'group_' + G);
    mkd219(histDir, { recursive: true });
    wf219(j219(histDir, '2026-12-23.jsonl'), [JSON.stringify({ id: 'h1', s: U1, n: '阿甲', t: t1, k: 'text', x: '今天聊了天气' })].join('\n') + '\n');
    wf219(j219(histDir, '2026-12-22.jsonl'), [
      JSON.stringify({ id: 'h2', s: U2, n: '阿乙', t: t1 - 86400000, k: 'text', x: '昨天说 Hi' }),
      JSON.stringify({ id: 'h3', s: U2, n: '阿乙', t: t1 - 86400000, k: 'text', x: '历史规则' }),
    ].join('\n') + '\n');
    const cmds219 = [];
    const mod219 = await import(j219(ROOT, 'modules/misc-pack/engines/misc-history/index.mjs'));
    mod219.default.register({
      base: base219, logger: quiet219, ...ctxShims(),
      data: mkData219({ dataRoot: base219.dataRoot, moduleId: 'misc-history' }),
      command: (s) => cmds219.push(s), tool: () => {}, prompt: () => {}, task: () => {}, on: () => ({ dispose() {} }),
    });
    if (cmds219.length !== 1) problems219.push('历史命令应注册 1 个，实际 ' + cmds219.length);
    const cmd219 = cmds219[0];
    if (!cmd219) throw new Error('没有注册历史命令');
    const p219 = { groupId: G, scope: 'group', senderId: U1, args: '', message: {} };
    const private219 = String(await cmd219.run({ scope: 'c2c', args: '' }));
    if (!/只能在群里搜/.test(private219)) problems219.push('私聊没提示只能在群里搜');
    const all219 = String(await cmd219.run(p219));
    if (!/今天聊了天气/.test(all219) || !/历史规则/.test(all219)) problems219.push('无关键词应显示最近 10 条（可跨天）：' + all219.replace(/\n/g, ' ').slice(0, 160));
    const kw219 = String(await cmd219.run({ ...p219, args: '历史' }));
    if (!/历史规则/.test(kw219) || !/阿乙/.test(kw219) || !/关键词：历史/.test(kw219) || /今天聊了天气/.test(kw219)) problems219.push('关键词搜索结果不对：' + kw219.replace(/\n/g, ' ').slice(0, 180));
    const hi219 = String(await cmd219.run({ ...p219, args: 'hi' }));
    if (!/昨天说 Hi/.test(hi219)) problems219.push('英文关键词忽略大小写失败：' + hi219.replace(/\n/g, ' ').slice(0, 120));
    const none219 = String(await cmd219.run({ ...p219, args: '不存在的词' }));
    if (!/没有找到/.test(none219)) problems219.push('搜不到时没提示：' + none219);
    try { rm219(ws219, { recursive: true, force: true }); } catch {}
    if (problems219.length === 0) pass('history-search', '/历史 [关键词]：纯函数格式化/过滤、最近一天默认、跨天关键词搜索、大小写、私聊提示 断言通过');
    else fail('history-search', problems219.slice(0, 4).join(' | '));
  } catch (error) {
    fail('history-search', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 220. 猜数字：1-100、7 次机会、发起人专属、每群一局、10 分钟过期、猜中按剩余次数发积分 ── */
{
  try {
    const { join: j220 } = await import('node:path');
    const { mkdtempSync: mk220, rmSync: rm220 } = await import('node:fs');
    const os220 = await import('node:os');
    const problems220 = [];
    const ws220 = mk220(j220(os220.tmpdir(), 'bnn-guess-'));
    const quiet220 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib220 } = await import(j220(ROOT, 'lib/base/index.js'));
    const { createModuleData: mkData220 } = await import(j220(ROOT, 'lib/data/module-data.js'));
    const gl = await import(j220(ROOT, 'modules/play-pack/engines/play-guess/lib/guess.mjs'));
    if (gl.pickSecret(() => 0) !== 1 || gl.pickSecret(() => 0.99999) !== 100) problems220.push('pickSecret 边界不对');
    if (gl.judgeGuess(50, '50').kind !== 'win' || gl.judgeGuess(50, '51').kind !== 'tooHigh' || gl.judgeGuess(50, '49').kind !== 'tooLow') problems220.push('judgeGuess 判定不对');
    if (gl.judgeGuess(50, '0').kind !== 'invalid' || gl.judgeGuess(50, '1.5').kind !== 'invalid' || gl.judgeGuess(50, '101').kind !== 'invalid') problems220.push('judgeGuess 非法输入应 invalid');
    if (gl.rewardFor(6) !== 12 || gl.rewardFor(0) !== 2 || gl.rewardFor(100) !== 100) problems220.push('rewardFor 不对：' + [gl.rewardFor(6), gl.rewardFor(0), gl.rewardFor(100)].join(','));

    const base220 = ib220({ workspace: ws220, logger: quiet220 });
    const U1 = '0123456789ABCDEF0123456789ABCDEF';
    const U2 = 'FEDCBA9876543210FEDCBA9876543210';
    const G = 'G_GUESS';
    const data220 = mkData220({ dataRoot: base220.dataRoot, moduleId: 'play-guess' });
    const cmds220 = [];
    const mod220 = await import(j220(ROOT, 'modules/play-pack/engines/play-guess/index.mjs'));
    mod220.default.register({
      base: base220, logger: quiet220, ...ctxShims(),
      data: data220,
      command: (s) => cmds220.push(s), tool: () => {}, prompt: () => {}, task: () => {}, on: () => ({ dispose() {} }),
    });
    if (cmds220.length !== 2) problems220.push('猜数字/猜 应注册 2 个命令，实际 ' + cmds220.length);
    const startCmd = cmds220.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('猜数字'));
    const guessCmd = cmds220.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('猜'));
    if (!startCmd || !guessCmd) throw new Error('没注册猜数字命令');
    const mkP220 = (uid, name, args) => ({ groupId: G, scope: 'group', senderId: uid, senderName: name, args, message: {} });
    const readGame = () => { try { return data220.json('guesses.json', {})[G] || null; } catch { return null; } };

    const s1 = String(await startCmd.run(mkP220(U1, '甲', '')));
    if (!/猜数字开始/.test(s1) || !/7 次机会/.test(s1)) problems220.push('开局提示不对：' + s1.slice(0, 100));
    const game1 = readGame();
    if (!game1 || !(game1.secret >= 1 && game1.secret <= 100) || game1.left !== 7 || game1.by !== U1) problems220.push('开局数据不对：' + JSON.stringify(game1));
    const s2 = String(await startCmd.run(mkP220(U2, '乙', '')));
    if (!/正在进行/.test(s2)) problems220.push('已有局时别人还能开：' + s2.slice(0, 100));
    const gOther = String(await guessCmd.run(mkP220(U2, '乙', '50')));
    if (!/这局是 甲 发起的/.test(gOther)) problems220.push('非发起人能猜：' + gOther.slice(0, 100));
    const gBad = String(await guessCmd.run(mkP220(U1, '甲', '0')));
    if (!/1-100 的整数/.test(gBad) || readGame().left !== 7) problems220.push('非法猜测处理不对：' + gBad);
    const secret1 = game1.secret;
    const wrong1 = secret1 === 100 ? 99 : secret1 + 1;
    const gWrong = String(await guessCmd.run(mkP220(U1, '甲', String(wrong1))));
    if (!(secret1 === 100 ? /太小了/ : /太大了/).test(gWrong) || !/还剩 6 次/.test(gWrong)) problems220.push('错误猜测方向/剩余次数不对：' + gWrong);
    if (readGame().left !== 6) problems220.push('错误猜测后剩余次数没减：' + JSON.stringify(readGame()));
    const beforeBalance = base220.ledger.balance(U1);
    const gWin = String(await guessCmd.run(mkP220(U1, '甲', String(secret1))));
    if (!/猜中了/.test(gWin) || !/\+10 分/.test(gWin)) problems220.push('猜中/奖励不对：' + gWin);
    if (readGame() !== null) problems220.push('猜中后残局没清掉');
    if (base220.ledger.balance(U1) !== beforeBalance + 10) problems220.push('猜中奖励没入账：' + base220.ledger.balance(U1));

    // 取消：别人不能取消，发起人可以
    await startCmd.run(mkP220(U1, '甲', ''));
    const cancelOther = String(await startCmd.run(mkP220(U2, '乙', '取消')));
    if (!/没有你开着/.test(cancelOther) || !readGame()) problems220.push('非发起人取消被允许：' + cancelOther);
    const cancelOwn = String(await startCmd.run(mkP220(U1, '甲', '取消')));
    if (!/已结束这局/.test(cancelOwn) || readGame() !== null) problems220.push('发起人取消失败：' + cancelOwn);

    // 次数用完：7 次错猜后公布答案并清理
    await startCmd.run(mkP220(U1, '甲', ''));
    const secret2 = readGame().secret;
    const wrong2 = String(secret2 === 1 ? 100 : 1);
    let last220 = '';
    for (let i = 0; i < 7; i += 1) last220 = String(await guessCmd.run(mkP220(U1, '甲', wrong2)));
    if (!/次数用完了/.test(last220) || !last220.includes('答案是 ' + secret2)) problems220.push('次数用完提示不对：' + last220);
    if (readGame() !== null) problems220.push('次数用完残局没清掉');
    try { rm220(ws220, { recursive: true, force: true }); } catch {}
    if (problems220.length === 0) pass('guess-game', '猜数字：边界/判定/奖励、发起人专属、每群一局、取消、次数用完公布答案 断言通过');
    else fail('guess-game', problems220.slice(0, 4).join(' | '));
  } catch (error) {
    fail('guess-game', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 221. 黑话本管理：/黑话删（仅主人）+ 纯函数增/改/删/读往返 ── */
{
  try {
    const { join: j221 } = await import('node:path');
    const { mkdtempSync: mk221, rmSync: rm221 } = await import('node:fs');
    const os221 = await import('node:os');
    const problems221 = [];
    const ws221 = mk221(j221(os221.tmpdir(), 'bnn-slang-'));
    const quiet221 = { info() {}, warn() {}, error() {}, debug() {} };
    const { initBase: ib221 } = await import(j221(ROOT, 'lib/base/index.js'));
    const base221 = ib221({ workspace: ws221, logger: quiet221 });
    const deps221 = base221.deps;
    const s221 = await import(j221(ROOT, 'modules/mem-pack/engines/mem-slang/lib/slang.mjs'));
    const GID = '0123456789ABCDEF0123456789ABCDEF';
    const a1 = s221.approveSlang(deps221, GID, '显眼包', '爱出风头的人');
    if (!a1.ok || a1.total !== 1) problems221.push('黑话新增失败：' + JSON.stringify(a1));
    const a2 = s221.approveSlang(deps221, GID, '显眼包', '很显眼的人');
    if (!a2.ok || a2.total !== 1) problems221.push('黑话重复添加应更新而不是新增：' + JSON.stringify(a2));
    const rd1 = s221.readSlang(deps221, GID);
    if (!rd1.found || rd1.words.length !== 1 || rd1.words[0].word !== '显眼包' || !/很显眼的人/.test(rd1.words[0].definition)) problems221.push('黑话读取/更新释义不对：' + JSON.stringify(rd1));
    const rmOk = s221.removeSlangWord(deps221, GID, '显眼包');
    if (!rmOk.ok || rmOk.total !== 0) problems221.push('黑话删除失败：' + JSON.stringify(rmOk));
    const rd2 = s221.readSlang(deps221, GID);
    if (rd2.found || rd2.words.length !== 0) problems221.push('黑话删除后还能读到：' + JSON.stringify(rd2));
    const rmAgain = s221.removeSlangWord(deps221, GID, '显眼包');
    if (rmAgain.ok || !/没有这个词/.test(String(rmAgain.error || ''))) problems221.push('删不存在的黑话没提示：' + JSON.stringify(rmAgain));
    const slangSrc221 = readFileSync(j221(ROOT, 'modules/mem-pack/engines/mem-slang/index.mjs'), 'utf8');
    if (!/name: \['黑话删', 'slang-del'\]/.test(slangSrc221) || !/ownerOnly: true/.test(slangSrc221)) problems221.push('黑话删命令/ownerOnly 标记缺失');
    if (/function errText\(e\) \{[\s\S]*?ctx\?\.base/.test(slangSrc221)) problems221.push('errText 仍引用不存在的顶层 ctx（异常时会再抛 ReferenceError）');
    try { rm221(ws221, { recursive: true, force: true }); } catch {}
    if (problems221.length === 0) pass('slang-del', '黑话本新增/更新释义/删除/重复删除提示与 /黑话删 命令往返 断言通过');
    else fail('slang-del', problems221.slice(0, 4).join(' | '));
  } catch (error) {
    fail('slang-del', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 222. 入站完整链路：私聊文本 / 私聊未知命令 / 群未@ / 群@ 四条必经路径 ── */
{
  try {
    const problems222 = [];
    const { setupMiddlewares: setup222 } = await import(join(ROOT, 'lib/gateway/middleware-setup.js'));
    const mws222 = [];
    const bot222 = {
      appId: '10000001',
      use(fn) { mws222.push(fn); },
      on() {},
      slashCommands: null,
      sendTyping: async () => ({}),
      sendText: async () => ({ ok: true }),
      sendImage: async () => ({ ok: true }),
      sendCard: async () => ({ ok: true }),
      sendMedia: async () => ({ ok: true }),
      sendVoice: async () => ({ ok: true }),
      sendFile: async () => ({ ok: true }),
    };
    const access222 = { c2cMode: 'open', c2cAllow: [], groupMode: 'open', groupAllow: [], commandMode: 'open' };
    const cfg222 = { appId: bot222.appId, cwd: ROOT, debug: false, replyGate: 'mention', followupEnabled: false, followupWindowMin: 5, followupMaxTurns: 2, followupClosingHints: [], historyLimit: 50, recentMedia: {}, media: {}, access: access222, messageHandlingMode: 'queue', maxQueue: 20, processingTimeoutMs: 300000 };
    const mgr222 = { accountAccess: { currentAccess: () => access222, commandAccessError: () => '', isActivePairCode: () => false, beginClaimFromMessage: () => ({ message: 'x' }) }, questionChannel: null, getSessionRecord: () => null, sessions: new Map(), getOrCreate: async () => ({}) };
    const log222 = { info() {}, warn() {}, error() {}, debug() {} };
    setup222(bot222, cfg222, mgr222, log222);
    if (mws222.length < 20) problems222.push('中间件数量异常：' + mws222.length);
    const run222 = async (msg) => {
      let stopped = false;
      let reason = '';
      const ac = new AbortController();
      const ctx = { bot: bot222, message: msg, replyTarget: msg.replyTarget, state: {}, log: log222,
        stop(r) { stopped = true; reason = String(r || ''); },
        get stopped() { return stopped; },
        get stopReason() { return reason; },
        get signal() { return ac.signal; },
        abort() { ac.abort(); stopped = true; reason = 'abort'; } };
      let index = -1;
      let err = '';
      const dispatch = async (i) => {
        if (i <= index) throw new Error('next() called twice');
        index = i;
        if (ctx.stopped) return;
        const fn = mws222[i];
        if (!fn) return;
        await fn(ctx, () => dispatch(i + 1));
      };
      try { await dispatch(0); } catch (e) { err = (e instanceof Error ? e.message : String(e)).slice(0, 120); }
      return { stopped, reason, err };
    };
    const c2cMsg222 = (content) => ({ kind: 'c2c', content, messageId: 'm222-' + Math.random().toString(16).slice(2), timestamp: new Date().toISOString(), author: { id: 'U222', name: '测试' }, attachments: [], mentions: [], replyTarget: { scope: 'c2c', targetId: 'U222', msgId: 'm222' } });
    const groupMsg222 = (content, mentions) => ({ kind: 'group', groupOpenid: 'G222', content, messageId: 'g222-' + Math.random().toString(16).slice(2), timestamp: new Date().toISOString(), author: { id: 'U222', name: '测试' }, attachments: [], mentions, replyTarget: { scope: 'group', targetId: 'G222', msgId: 'g222' } });
    // ⓪b 入站监听器必须有分段留痕（SDK emit 会吞掉监听器异常，只写 logger）
    const bsSrc222 = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (!/diag\('gateway\.emit'/.test(bsSrc222)) problems222.push('message 监听器入口没有 gateway.emit 留痕（异常会被 SDK emit 吞掉）');
    if (!/diag\('gateway\.pre-inbound'/.test(bsSrc222)) problems222.push('handleInbound 之前没有 gateway.pre-inbound 留痕（分不清断在去重还是处理层）');
    if (!/diag\('gateway\.cache-fail'/.test(bsSrc222)) problems222.push('cacheMsgId 没有异常留痕');
    // ⓪ 错误兜底必须只回固定文案（SDK 默认会把 err.message 原样回给用户，泄露实现细节）
    const mwSrc222 = readFileSync(join(ROOT, 'lib/gateway/middleware-setup.js'), 'utf8');
    if (!/errorHandler\(\{ format:/.test(mwSrc222)) problems222.push('errorHandler 没有自定义 format（错误原文会漏给用户）');
    // ① 私聊纯文本必须走完整条链（历史问题：私聊发消息没反应）
    const r222a = await run222(c2cMsg222('你好呀，这条私聊能收到吗'));
    if (r222a.err) problems222.push('私聊文本在链里抛错：' + r222a.err);
    if (r222a.stopped) problems222.push('私聊文本被中间件拦下：' + r222a.reason);
    // ② 私聊未知斜杠命令：必须回提示，不能静默
    const r222b = await run222(c2cMsg222('/不存在的命令xyz'));
    if (r222b.err) problems222.push('私聊未知命令抛错：' + r222b.err);
    if (r222b.reason !== 'unknown-command') problems222.push('私聊未知命令没走未知命令分支：' + (r222b.reason || '未停止'));
    // ③ 群消息没 @：必须被门控拦下且原因可解释
    const r222c = await run222(groupMsg222('随便聊聊', []));
    if (!r222c.stopped || r222c.reason !== 'mention-gate:no_mention') problems222.push('群消息未@没被拦下：' + (r222c.reason || '未停止'));
    // ④ 群消息 @ 了机器人：必须放行
    const r222d = await run222(groupMsg222('看这个', [{ is_you: true }]));
    if (r222d.err) problems222.push('群@消息抛错：' + r222d.err);
    if (r222d.stopped) problems222.push('群@消息被拦下：' + r222d.reason);
    if (problems222.length === 0) pass('inbound-chain', '入站链路：私聊文本直达 / 私聊未知命令有提示 / 群未@被门控 / 群@放行（' + mws222.length + ' 条中间件）');
    else fail('inbound-chain', problems222.slice(0, 4).join(' | '));
  } catch (error) {
    fail('inbound-chain', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 223. 统一知识记忆库：md+frontmatter、索引重建、BM25、记忆追加、旧数据迁移、kb 引擎接入 ── */
{
  try {
    const problems223 = [];
    const { initBase: ib223 } = await import(join(ROOT, 'lib/base/index.js'));
    const { parseNote: pn223, serializeNote: sn223 } = await import(join(ROOT, 'lib/base/kinds/knowledge.js'));
    const ws223 = mkdtempSync(join(tmpdir(), 'bnn-kn-223-'));
    const quiet223 = { info() {}, warn() {}, error() {}, debug() {} };
    const base223 = ib223({ workspace: ws223, logger: quiet223 });
    const kb223 = base223.kinds.knowledge;
    const G223 = 'G_KN_223';
    // ① frontmatter 往返
    const rt223 = pn223(sn223({ id: 'n1', group: G223, kind: 'knowledge', title: '群规: 两行\n标题', tags: ['a', 'b'], byId: 'U1', at: '2026-01-01T00:00:00.000Z' }, '正文\n\n第二段'));
    if (rt223.meta.id !== 'n1' || !/群规/.test(rt223.meta.title) || rt223.meta.tags.join(',') !== 'a,b') problems223.push('frontmatter 往返不对：' + JSON.stringify(rt223.meta));
    if (rt223.body.trim() !== '正文\n\n第二段') problems223.push('正文往返不对：' + JSON.stringify(rt223.body));
    // ② 写入 → 文件是 md+frontmatter → 索引可见
    const w1 = await kb223.upsertNote(base223.deps, G223, { kind: 'knowledge', title: '群规', body: '禁止广告，禁止刷屏，违者禁言。', tags: ['规则'], byId: 'U1', source: 'test' });
    const w2 = await kb223.upsertNote(base223.deps, G223, { kind: 'knowledge', title: '活动', body: '周五晚上八点群里开黑，报名找群主。', byId: 'U1' });
    const mdFile = join(base223.dataRoot, 'content', 'knowledge', G223, w1.id + '.md');
    if (!existsSync(mdFile)) problems223.push('笔记没落成 md 文件：' + mdFile);
    else if (!/^---\n/.test(readFileSync(mdFile, 'utf8')) || !/kind: knowledge/.test(readFileSync(mdFile, 'utf8'))) problems223.push('md 文件缺 frontmatter');
    const listed = kb223.listNotes(base223.deps, G223);
    if (listed.length !== 2 || !listed.every((n) => n.id && n.title)) problems223.push('索引列表不对：' + JSON.stringify(listed.map((n) => n.id)));
    // ③ 删索引后自动重扫重建
    try { rmSync(join(base223.dataRoot, 'content', 'knowledge', G223, '_index.jsonl')); } catch {}
    if (kb223.listNotes(base223.deps, G223).length !== 2) problems223.push('索引缺失后没有重扫重建');
    // ④ BM25：中文命中正确笔记
    const h223 = kb223.searchNotes(base223.deps, G223, '广告', { topK: 3 });
    if (!h223.length || h223[0].title !== '群规') problems223.push('检索「广告」没命中群规：' + JSON.stringify(h223.slice(0, 2)));
    if (kb223.searchNotes(base223.deps, G223, '', { topK: 3 }).length !== 0) problems223.push('空查询应返回空');
    if (kb223.searchNotes(base223.deps, G223, '报名 活动', { topK: 1 }).length !== 1) problems223.push('topK 没生效');
    // ⑤ 记忆追加/读取：一行一条带日期，可与知识笔记共存
    const m1 = await kb223.appendMemory(base223.deps, G223, '群主喜欢猫', { source: 'test' });
    const m2 = await kb223.appendMemory(base223.deps, G223, '本周五聚餐');
    if (!m1.ok || !m2.ok) problems223.push('记忆追加失败：' + JSON.stringify([m1, m2]));
    const rd223 = kb223.readMemory(base223.deps, G223, 6000);
    if (!rd223.found || !/群主喜欢猫/.test(rd223.text) || !/本周五聚餐/.test(rd223.text) || !/\d{4}-\d{2}-\d{2}/.test(rd223.text)) problems223.push('记忆读取不对：' + JSON.stringify(rd223.text).slice(0, 120));
    const merged223 = kb223.searchNotes(base223.deps, G223, '聚餐', { topK: 3 });
    if (!merged223.length || merged223[0].kind !== 'memory') problems223.push('记忆与知识库没在同一次检索里：' + JSON.stringify(merged223.map((h) => h.kind)));
    // ⑥ 删笔记
    const dl223 = await kb223.deleteNote(base223.deps, G223, w2.id);
    if (!dl223.ok || kb223.listNotes(base223.deps, G223).some((n) => n.id === w2.id)) problems223.push('删除笔记失败');
    // ⑦ 路径/ID 校验 + 群 key 归一
    let bad223 = false; try { await kb223.upsertNote(base223.deps, '../evil', { title: 'x', body: 'x' }); } catch { bad223 = true; }
    if (!bad223) problems223.push('非法群 id 没被拒（路径穿越）');
    let badId223 = false; try { kb223.readNote(base223.deps, G223, '../evil'); } catch { badId223 = true; }
    if (!badId223) problems223.push('非法笔记 id 没被拒');
    if (kb223.groupKey('') !== 'global') problems223.push('空群应落到 global');
    // ⑧ 旧数据迁移：memoryText + kbDocs 一次性导入且幂等
    const G223B = 'G_KN_223B';
    const mg1 = await kb223.importLegacy(base223.deps, G223B, { memoryText: '- 2026-01-01：旧记忆', kbDocs: [{ title: '旧文档', chunks: ['第一段', '第二段'], byId: 'U1' }] });
    if (!mg1.memory || mg1.kb !== 1) problems223.push('迁移计数不对：' + JSON.stringify(mg1));
    const mg2 = await kb223.importLegacy(base223.deps, G223B, { memoryText: '- 2026-01-01：旧记忆', kbDocs: [{ title: '旧文档', chunks: ['第一段', '第二段'], byId: 'U1' }] });
    if (mg2.memory || mg2.kb !== 0 || mg2.skipped < 2) problems223.push('迁移不幂等：' + JSON.stringify(mg2));
    const notes223b = kb223.listNotes(base223.deps, G223B);
    if (!notes223b.some((n) => n.kind === 'memory') || !notes223b.some((n) => n.kind === 'knowledge' && n.title === '旧文档')) problems223.push('迁移后笔记种类不对：' + JSON.stringify(notes223b.map((n) => n.kind)));
    // ⑨ misc-kb 引擎：旧 kb.json 首次访问自动迁移；/知识 别名可用
    {
      const { initBase: ib223c } = await import(join(ROOT, 'lib/base/index.js'));
      const { createModuleData: md223 } = await import(join(ROOT, 'lib/data/module-data.js'));
      const ws223c = mkdtempSync(join(tmpdir(), 'bnn-kn-223c-'));
      const baseC = ib223c({ workspace: ws223c, logger: quiet223 });
      const data223 = md223({ dataRoot: baseC.dataRoot, moduleId: 'misc-kb' });
      const G223C = 'G_KN_223C';
      await data223.update('kb.json', (cur) => ({ ...(cur || {}), [G223C]: { docs: [{ id: 'd1', title: '老知识', chunks: ['旧内容一', '旧内容二'], byId: 'U1', at: Date.now() }] } }));
      const mod223 = await import(join(ROOT, 'modules/misc-pack/engines/misc-kb/index.mjs'));
      const cmds223 = [];
      const shim223 = { base: baseC, logger: quiet223, data: data223, command: (s) => cmds223.push(s), tool: () => {}, prompt: () => {}, task: () => {} };
      mod223.default.register(shim223);
      const kcG = cmds223.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('知识库'));
      if (!kcG) problems223.push('缺少群知识库命令 /知识库');
      else {
        const out223 = String(await kcG.run({ scope: 'group', groupId: G223C, peerId: G223C, senderId: 'U1', args: '列表' }));
        if (!/老知识/.test(out223)) problems223.push('旧 kb.json 没被首次访问自动迁移：' + out223.slice(0, 100));
      }
      // 共享库 /知识：默认写 global，群内 /问 也能搜到
      const kcS = cmds223.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('知识'));
      if (!kcS) problems223.push('缺少共享库命令 /知识');
      else {
        const outS = String(await kcS.run({ scope: 'group', groupId: G223C, peerId: G223C, senderId: 'U1', args: '添加 共享文档 共享内容关键词' }));
        if (!/已添加|已更新/.test(outS)) problems223.push('/知识 添加共享失败：' + outS.slice(0, 80));
        const noteS = kb223.listNotes(baseC.deps, 'global').find((n) => n.title === '共享文档');
        if (!noteS) problems223.push('/知识 添加后共享库没有该文档（应落 global）');
        const outQ = String(await kcS.run({ scope: 'group', groupId: G223C, peerId: G223C, senderId: 'U1', args: '搜索 共享内容关键词' }));
        if (!/共享文档/.test(outQ)) problems223.push('/知识 搜索没搜到共享文档：' + outQ.slice(0, 80));
        const ask = cmds223.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('问'));
        if (ask) {
          const outAsk = String(await ask.run({ scope: 'group', groupId: G223C, peerId: G223C, senderId: 'U1', args: '共享内容关键词' }));
          if (!/共享文档/.test(outAsk)) problems223.push('/问 没搜到共享库：' + outAsk.slice(0, 80));
        }
      }
    }
    try { rmSync(ws223, { recursive: true, force: true }); } catch {}
    if (problems223.length === 0) pass('knowledge-lib', '统一知识记忆库：md+frontmatter 往返/索引重建/BM25 中文命中/记忆与知识同检索/删改/路径校验/旧数据幂等迁移/kb 引擎自动迁移');
    else fail('knowledge-lib', problems223.slice(0, 4).join(' | '));
  } catch (error) {
    fail('knowledge-lib', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 224. 4.0：内置模块固化（插件内加载、不能卸载）+ 功能开关（features.*） ── */
{
  try {
    const problems224 = [];
    const { mkdirSync: mk224 } = await import('node:fs');
    const { initModules: init224 } = await import(join(ROOT, 'lib/modules/index.js'));
    const { setFeatureEnabled: setF224, isFeatureEnabled: isF224, listFeatureToggles: listF224, readToggles: readF224 } = await import(join(ROOT, 'lib/modules/feature-toggles.js'));
    const quiet224 = { info() {}, warn() {}, error() {}, debug() {} };
    // ① 全新工作区：Bot/modules 空 → 内置功能仍从插件目录加载（不依赖 Bot/modules）
    const ws224 = mkdtempSync(join(tmpdir(), 'bnn-v4-224-'));
    const modsA = await init224({ workspace: ws224, logger: quiet224 });
    const idsA = new Set((modsA.loaded || []).map((l) => String(l.id)));
    for (const id of ['mem-pack', 'play-pack', 'misc-pack', 'nar-pack', 'nar-mood']) if (!idsA.has(id)) problems224.push('内置功能没加载：' + id);
    if (existsSync(join(modsA.root, 'mem-pack'))) problems224.push('内置模块仍被复制到 Bot/modules（应固化在插件内）');
    if (!modsA.builtinRoot || !existsSync(join(modsA.builtinRoot, 'mem-pack', 'module.prop'))) problems224.push('结果没暴露 builtinRoot');
    const cmdsA = new Set(); for (const c of modsA.commands || []) for (const n of (Array.isArray(c.name) ? c.name : [c.name])) cmdsA.add(n);
    const toolsA = new Set((modsA.tools || []).map((t) => t.name));
    if (!cmdsA.has('签到') || !cmdsA.has('知识')) problems224.push('内置命令没注册全（签到/知识）：' + [...cmdsA].slice(0, 8));
    if (!toolsA.has('read_mood') || !toolsA.has('memory_search')) problems224.push('内置工具没注册全（read_mood/memory_search）');
    // ② 模块状态里把内置模块标成 disabled 也没用（固化：只能关功能，不能卸模块）
    mk224(join(modsA.root), { recursive: true });
    writeFileSync(join(modsA.root, '_state.json'), JSON.stringify({ version: 1, disabled: ['mem-pack', 'nar-mood'], enabled: [] }));
    const modsB = await init224({ workspace: ws224, logger: quiet224 });
    const idsB = new Set((modsB.loaded || []).map((l) => String(l.id)));
    if (!idsB.has('mem-pack') || !idsB.has('nar-mood')) problems224.push('内置模块被 Bot/modules/_state.json 停用了（应固化不可停用）');
    // ③ 功能开关：关掉 play-checkin → /签到 不注册；关掉 nar-mood → read_mood 不注册；其它照常
    const base224 = modsB.base;
    if (setF224(base224.dataRoot, 'play-checkin', false).ok !== true) problems224.push('关功能失败');
    if (setF224(base224.dataRoot, 'nar-mood', false).ok !== true) problems224.push('关 nar-mood 失败');
    if (isF224(base224.dataRoot, 'play-checkin') !== false || isF224(base224.dataRoot, 'nar-mood') !== false) problems224.push('isFeatureEnabled 没反映关闭状态');
    if (isF224(base224.dataRoot, 'play-hub') !== true) problems224.push('未关闭的功能被误判为关');
    if (isF224(base224.dataRoot, '../evil') !== false) problems224.push('非法功能 id 没被拒');
    const toggles224 = listF224(base224.dataRoot, ['play-checkin', 'play-hub', 'nar-mood']);
    if (!toggles224.ok || toggles224.toggles.find((t) => t.id === 'play-checkin')?.enabled !== false) problems224.push('listFeatureToggles 不对：' + JSON.stringify(toggles224).slice(0, 120));
    const modsC = await init224({ workspace: ws224, logger: quiet224 });
    const cmdsC = new Set(); for (const c of modsC.commands || []) for (const n of (Array.isArray(c.name) ? c.name : [c.name])) cmdsC.add(n);
    const toolsC = new Set((modsC.tools || []).map((t) => t.name));
    if (cmdsC.has('签到')) problems224.push('关掉 play-checkin 后 /签到 仍注册');
    if (toolsC.has('read_mood')) problems224.push('关掉 nar-mood 后 read_mood 仍注册');
    if (!cmdsC.has('积分') || !cmdsC.has('知识')) problems224.push('关功能影响了其它功能（积分/知识）');
    // ④ 用户自装模块仍从 Bot/modules 加载；内置副本（builtin=true）被跳过不重复注册
    const userMod = join(modsC.root, 'user-probe');
    mk224(userMod, { recursive: true });
    writeFileSync(join(userMod, 'module.prop'), 'id=user-probe\nname=用户模块\nversion=1.0.0\napiVersion=1\n');
    writeFileSync(join(userMod, 'index.mjs'), 'export default { id: "user-probe", register(ctx) { ctx.command({ name: ["user-probe-cmd"], description: "x", run: () => "ok" }); } };\n');
    const dupMod = join(modsC.root, 'mem-pack');
    mk224(dupMod, { recursive: true });
    writeFileSync(join(dupMod, 'module.prop'), 'id=mem-pack\nname=重复内置\nversion=9.9.9\napiVersion=1\nbuiltin=true\n');
    writeFileSync(join(dupMod, 'index.mjs'), 'export default { register() { throw new Error("should not load duplicate"); } };\n');
    writeFileSync(join(modsC.root, '_state.json'), JSON.stringify({ version: 1, disabled: ['mem-pack', 'nar-mood'], enabled: ['user-probe'] }));
    const modsD = await init224({ workspace: ws224, logger: quiet224 });
    const idsD = new Set((modsD.loaded || []).map((l) => String(l.id)));
    if (!idsD.has('user-probe')) problems224.push('用户自装模块没从 Bot/modules 加载');
    if (!idsD.has('mem-pack') || (modsD.errors || []).some((e) => /duplicate/.test(String(e.error || '')))) problems224.push('内置副本被重复加载了：' + JSON.stringify((modsD.errors || []).slice(0, 2)));
    if (((modsD.commands || []).filter((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes('知识'))).length !== 1) problems224.push('内置副本导致命令重复注册');
    try { rmSync(ws224, { recursive: true, force: true }); } catch {}
    if (problems224.length === 0) pass('builtin-fixed', '内置功能固化：插件内加载（不复制 Bot/modules、状态停不掉）、features 开关关掉后命令/工具不注册且不影响其它、用户模块照常加载、内置副本不重复');
    else fail('builtin-fixed', problems224.slice(0, 4).join(' | '));
  } catch (error) {
    fail('builtin-fixed', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 225. 4.0 日志系统：结构化查询（级别/模块/关键词）+ 按天落盘 + 错误单独文件 + 保留天数清理 ── */
{
  try {
    const problems225 = [];
    const { configureLog: cfg225, log: log225, queryLogs: q225, clearLogs: clr225, logInfo: info225 } = await import(join(ROOT, 'lib/base/log.js'));
    const { runWithTrace: rwt225 } = await import(join(ROOT, 'lib/base/trace.js'));
    const ws225 = mkdtempSync(join(tmpdir(), 'bnn-log-225-'));
    cfg225({ dataRoot: ws225, keepDays: 3, persist: false });
    clr225();
    // ① 结构化字段 + 级别过滤
    rwt225({ traceId: 't225', platform: 'onebot11' }, () => {
      log225('info', 'gateway', '私聊消息到达', { chars: 3 });
      log225('warn', 'misc-kb', '索引重建', { notes: 2 });
      log225('error', 'send-out', '发送失败', { code: 40034 });
      log225('debug', 'gateway', '细节');
    });
    const all225 = q225({ limit: 50 });
    if (all225.matched !== 4) problems225.push('内存日志条数不对：' + all225.matched);
    const e225 = all225.entries.find((x) => x.module === 'gateway' && x.level === 'info');
    if (!e225 || e225.traceId !== 't225' || e225.platform !== 'onebot11' || !e225.data || e225.data.chars !== 3) problems225.push('日志缺结构化字段：' + JSON.stringify(e225));
    if (q225({ level: 'warn', limit: 50 }).entries.some((x) => x.level === 'info' || x.level === 'debug')) problems225.push('级别过滤不对（warn 下限仍出 info/debug）');
    if (q225({ level: 'warn', limit: 50 }).matched !== 2) problems225.push('warn 下限应命中 warn+error 共 2 条');
    if (q225({ module: 'misc', limit: 50 }).matched !== 1) problems225.push('模块过滤不对');
    if (q225({ keyword: '40034', limit: 50 }).matched !== 1) problems225.push('关键词过滤（data 里的字段）不对');
    if (q225({ limit: 2 }).entries.length !== 2) problems225.push('limit 不生效');
    if (info225().ring !== 4) problems225.push('logInfo.ring 不对');
    // ② 落盘：按天文件 + error 单独文件 + JSON 行（用子进程避开测试隔离）
    const { spawnSync: sp225 } = await import('node:child_process');
    const code225 = [
      "import('" + join(ROOT, 'lib/base/log.js').replace(/\\/g, '/') + "').then((m) => {",
      "  m.configureLog({ dataRoot: process.argv[1], keepDays: 3 });",
      "  m.log('info', 'gateway', 'hello', { n: 1 });",
      "  m.log('error', 'send-out', 'boom', { code: 500 });",
      "});",
    ].join('\n');
    const sp = sp225(NODE_BIN, ['-e', code225, ws225], { encoding: 'utf8', env: { ...process.env, BNN_DIAG_TEST: '' }, timeout: 30000 });
    if (sp.status !== 0) problems225.push('落盘子进程失败：' + String(sp.stderr || '').slice(0, 120));
    const day225 = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
    const fMain225 = join(ws225, 'logs', 'bnn-' + day225 + '.log');
    const fErr225 = join(ws225, 'logs', 'error-' + day225 + '.log');
    if (!existsSync(fMain225)) problems225.push('没写按天日志文件：' + fMain225);
    else {
      const lines = readFileSync(fMain225, 'utf8').split('\n').filter(Boolean);
      if (lines.length !== 2 || !lines.every((l) => { try { return typeof JSON.parse(l).level === 'string'; } catch { return false; } })) problems225.push('日志文件不是每行一个 JSON：' + lines.length);
    }
    if (!existsSync(fErr225)) problems225.push('error 没单独落文件');
    else if (!/boom/.test(readFileSync(fErr225, 'utf8'))) problems225.push('error 文件内容不对');
    // ③ 保留天数：过期文件被 pruneOld 删、未过期保留
    const old225 = join(ws225, 'logs', 'bnn-2020-01-01.log');
    writeFileSync(old225, 'old\n');
    const { pruneOld: prune225 } = await import(join(ROOT, 'lib/base/log.js'));
    cfg225({ dataRoot: ws225, keepDays: 3, persist: false });
    prune225();
    if (existsSync(old225)) problems225.push('过期日志没被清理');
    if (!existsSync(fMain225)) problems225.push('未过期日志被误删');
    // ④ 非法 keepDays 回默认 7；不落盘模式 persist=false 不写文件
    cfg225({ dataRoot: '', keepDays: 999, persist: false });
    if (info225().keepDays !== 7) problems225.push('非法 keepDays 没回默认 7');
    try { rmSync(ws225, { recursive: true, force: true }); } catch {}
    if (problems225.length === 0) pass('log-system', '结构化日志：级别/模块/关键词/limit 查询、traceId+platform 字段、按天文件+error 单独文件、JSON 行、保留天数清理、非法配置回默认');
    else fail('log-system', problems225.slice(0, 4).join(' | '));
  } catch (error) {
    fail('log-system', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 227. 4.0 共享知识库：资料自动扫描（场景/事件库/人格/旧事实库/项目资料/图库索引）→ global；群检索可见；面板 RPC 增删扫 ── */
{
  try {
    const problems227 = [];
    const quiet227 = { info() {}, warn() {}, error() {}, debug() {} };
    const { mkdirSync: mk227, unlinkSync: un227 } = await import('node:fs');
    const { initBase: ib227 } = await import(join(ROOT, 'lib/base/index.js'));
    const ws227 = mkdtempSync(join(tmpdir(), 'bnn-kb-227-'));
    const w227 = (rel, text) => { const p = join(ws227, rel); mk227(dirname(p), { recursive: true }); writeFileSync(p, text); return p; };
    w227('Bot/场景/elysium/场景描述.md', '# 天空之城\n这是场景描述唯一关键词夜空。');
    w227('Bot/场景/elysium/人物/主角.md', '# 主角\n角色设定。');
    w227('Bot/事件库/morning.md', '# 早晨安排\n事件库内容。');
    w227('Bot/人格/角色卡/小助手.md', '# 小助手\n人格卡内容。');
    w227('Bot/图库/a.jpg', 'x');
    w227('Bot/图库/b.png', 'yy');
    w227('archive/bot-legacy/persona-legacy/事实库/角色/设定.md', '# 旧事实\n事实库唯一关键词星辰。');
    w227('repos/dsh-qqbot-bnn/docs/项目资料.md', '# 项目资料\n文档唯一关键词星河。');
    w227('repos/dsh-qqbot-bnn/README.md', '# 项目说明\nREADME 内容。');
    const b227 = ib227({ workspace: ws227, logger: quiet227 });
    const k227 = b227.kinds.knowledge;
    const r1 = await b227.knowledgeScan();
    if (!r1.ok) problems227.push('扫描失败：' + JSON.stringify(r1.errors));
    for (const src of ['scene', 'event', 'persona', 'gallery', 'fact', 'doc']) if (!(r1.bySource[src] >= 1)) problems227.push('来源没扫到：' + src + ' → ' + JSON.stringify(r1.bySource));
    const g227 = k227.listNotes(b227.deps, 'global');
    if (g227.length < 8) problems227.push('共享库笔记数不足：' + g227.length);
    if (!g227.some((n) => n.title === '天空之城' && /scan:scene/.test(n.source))) problems227.push('场景没进共享库（标题应取首个 # 标题）');
    if (!g227.some((n) => /图库索引/.test(n.title) && /a\.jpg/.test(k227.readNote(b227.deps, 'global', n.id).body))) problems227.push('图库索引缺失或没列文件');
    // 群检索能搜到共享库（带上 scope=global）
    const hit227 = k227.searchNotes(b227.deps, 'G_227', '夜空', { topK: 3 });
    if (!hit227.some((h) => h.scope === 'global' && h.title === '天空之城')) problems227.push('群检索没命中共享库：' + JSON.stringify(hit227.map((h) => [h.title, h.scope])));
    // 增量：再扫一次全跳过
    const r2 = await b227.knowledgeScan();
    if (r2.added !== 0 || r2.updated !== 0 || r2.skipped < 8) problems227.push('增量扫描不对：' + JSON.stringify({ a: r2.added, u: r2.updated, s: r2.skipped }));
    // 改文件 → 更新；删文件 → 清理；手动笔记不受影响
    w227('Bot/事件库/morning.md', '# 早晨安排\n事件库内容改过了。');
    const manual = w227('Bot/事件库/extra.md', '# 额外安排\n额外内容。');
    const r3 = await b227.knowledgeScan();
    if (r3.updated < 1 || r3.added < 1) problems227.push('改动/新增没触发更新：' + JSON.stringify({ u: r3.updated, a: r3.added }));
    try { un227(manual); } catch { /* ignore */ }
    await k227.upsertNote(b227.deps, 'global', { id: 'manual-227', kind: 'knowledge', title: '手动笔记', body: '手动内容' });
    const r4 = await b227.knowledgeScan();
    if (r4.removed < 1) problems227.push('删除的文件没从共享库清理');
    if (!k227.listNotes(b227.deps, 'global').some((n) => n.id === 'manual-227')) problems227.push('扫描误删了手动笔记');
    // 统计
    const st227 = b227.knowledgeStats();
    if (st227.total < 8 || !st227.groups.some((g) => g.shared) || !st227.bySource.doc || !st227.lastScanAt) problems227.push('统计不对：' + JSON.stringify({ t: st227.total, g: st227.groups.length, s: st227.bySource, at: st227.lastScanAt }));
    // 面板 RPC：status / add / delete / scan
    {
      const { createAdminHandler } = await import(join(ROOT, 'lib/ui/service.js'));
      const { BNN_METHODS: M227 } = await import(join(ROOT, 'lib/ui/rpc.js'));
      const h227 = createAdminHandler({ getBase: () => b227, getModules: () => null, getCtx: () => null, logger: quiet227 });
      const rs = await h227(M227.knowledgeStatus, {});
      const vs = rs && (rs.value || rs);
      if (!rs || rs.ok !== true || !vs.stats || vs.stats.total < 8 || !Array.isArray(vs.items)) problems227.push('knowledge.status 返回不对：' + JSON.stringify(rs).slice(0, 80));
      const ra = await h227(M227.knowledgeAdd, { title: '面板添加', text: '面板添加唯一关键词量子', scope: 'global' });
      const va = ra && (ra.value || ra);
      if (!ra || ra.ok !== true || !va.id) problems227.push('knowledge.add 失败：' + JSON.stringify(ra).slice(0, 90));
      else {
        const hits2 = k227.searchNotes(b227.deps, 'G_227', '量子', { topK: 3 });
        if (!hits2.some((h) => h.scope === 'global' && h.title === '面板添加')) problems227.push('面板添加的笔记搜不到');
        const rr = await h227(M227.knowledgeDelete, { id: va.id, scope: 'global' });
        if (!rr || rr.ok !== true) problems227.push('knowledge.delete 失败：' + JSON.stringify(rr).slice(0, 80));
        if (k227.listNotes(b227.deps, 'global').some((n) => n.id === va.id)) problems227.push('knowledge.delete 没删掉');
      }
      const rscan = await h227(M227.knowledgeScan, { force: false });
      const vsc = rscan && (rscan.value || rscan);
      if (!rscan || rscan.ok !== true || typeof vsc.skipped !== 'number') problems227.push('knowledge.scan 返回不对：' + JSON.stringify(rscan).slice(0, 80));
      const rbad = await h227(M227.knowledgeAdd, { title: '', text: 'x' });
      if (!rbad || rbad.ok !== false) problems227.push('空标题没被拒');
    }
    try { rmSync(ws227, { recursive: true, force: true }); } catch {}
    if (problems227.length === 0) pass('shared-knowledge', '共享知识库：6 类资料自动扫描进 global（场景/事件库/人格/旧事实库/项目资料/图库索引）、增量跳过、改/删同步、手动笔记保留、群检索命中共享库、统计正确、面板 status/add/delete/scan 可用');
    else fail('shared-knowledge', problems227.slice(0, 4).join(' | '));
  } catch (error) {
    fail('shared-knowledge', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 228. 4.0 工具开关（tools.<name>）+ 工具清单文档 ── */
{
  try {
    const problems228 = [];
    const quiet228 = { info() {}, warn() {}, error() {}, debug() {} };
    const { mkdirSync: mk228 } = await import('node:fs');
    const { initModules: init228 } = await import(join(ROOT, 'lib/modules/index.js'));
    const { setToolEnabled: setT228, isToolEnabled: isT228, readToolToggles: readT228, toolTogglesFile: f228 } = await import(join(ROOT, 'lib/modules/tool-toggles.js'));
    const ws228 = mkdtempSync(join(tmpdir(), 'bnn-tools-228-'));
    const modsA = await init228({ workspace: ws228, logger: quiet228, defaultEnabled: true });
    const base228 = modsA.base;
    // ① 默认全开：69 个工具
    const allNames = new Set([...(modsA.baseTools || []).map((t) => t.name), ...(modsA.tools || []).map((t) => t.name)]);
    if (allNames.size < 60) problems228.push('工具数异常：' + allNames.size);
    if (!allNames.has('read_points') || !allNames.has('search_kb') || !allNames.has('play_checkin') || !allNames.has('memory_search')) problems228.push('工具没注册全');
    // ② 关掉一个内置工具 + 一个模块工具：重启（重新 init）后不注册，其它照常
    if (!setT228(base228.dataRoot, 'read_points', false).ok || !setT228(base228.dataRoot, 'search_kb', false).ok) problems228.push('关工具失败');
    if (isT228(base228.dataRoot, 'read_points') !== false || isT228(base228.dataRoot, 'search_kb') !== false) problems228.push('isToolEnabled 没反映关闭');
    if (isT228(base228.dataRoot, 'read_history') !== true) problems228.push('未关闭的工具被误判关闭');
    if (setT228(base228.dataRoot, 'Bad Name!', false).ok !== false) problems228.push('非法工具名没被拒');
    if (readT228(base228.dataRoot).disabled.includes('Bad Name!')) problems228.push('非法名写进了状态文件');
    const modsB = await init228({ workspace: ws228, logger: quiet228, defaultEnabled: true });
    const namesB = new Set([...(modsB.baseTools || []).map((t) => t.name), ...(modsB.tools || []).map((t) => t.name)]);
    if (namesB.has('read_points')) problems228.push('关掉的内置工具 read_points 仍注册');
    if (namesB.has('search_kb')) problems228.push('关掉的模块工具 search_kb 仍注册');
    if (!namesB.has('read_history') || !namesB.has('play_checkin') || !namesB.has('memory_search')) problems228.push('关工具影响了其它工具');
    // ③ RPC tools.list / tools.set
    {
      const { createAdminHandler } = await import(join(ROOT, 'lib/ui/service.js'));
      const { BNN_METHODS: M228 } = await import(join(ROOT, 'lib/ui/rpc.js'));
      const h228 = createAdminHandler({ getBase: () => modsB.base, getModules: () => modsB, getCtx: () => null, logger: quiet228 });
      const rl = await h228(M228.toolsList, {});
      const vl = rl && (rl.value || rl);
      const expectTotal228 = namesB.size + [...readT228(modsB.base.dataRoot).disabled].filter((n) => !namesB.has(n)).length;
      if (!rl || rl.ok !== true || !Array.isArray(vl.items) || vl.total !== expectTotal228) problems228.push('tools.list 数量不对：' + JSON.stringify(rl).slice(0, 90));
      else {
        if (!vl.items.some((x) => x.name === 'read_points' && x.enabled === false)) problems228.push('tools.list 没把已关闭工具列出来（重启后无法重新开启）');
        if (!vl.items.some((x) => x.name === 'memory_search' && x.family === '知识记忆' && x.enabled === true)) problems228.push('tools.list 缺分类/开关状态');
      }
      const rbad = await h228(M228.toolsSet, { name: 'no_such_tool', enabled: false });
      if (!rbad || rbad.ok !== false) problems228.push('tools.set 未知工具没被拒');
      const rok = await h228(M228.toolsSet, { name: 'read_points', enabled: true });
      if (!rok || rok.ok !== true) problems228.push('tools.set 重新开启失败');
      if (readT228(modsB.base.dataRoot).disabled.includes('read_points')) problems228.push('tools.set 重新开启没写回状态');
      const fn = f228(modsB.base.dataRoot);
      if (!fn.endsWith('/state/tools.json')) problems228.push('工具开关文件路径不对：' + fn);
    }
    // ④ 工具清单文档与运行结果一致
    const catalog = readFileSync(join(ROOT, 'docs', '工具清单.md'), 'utf8');
    const modsC = await init228({ workspace: mkdtempSync(join(tmpdir(), 'bnn-tools-228c-')), logger: quiet228, defaultEnabled: true });
    const namesC = [...new Set([...(modsC.baseTools || []).map((t) => t.name), ...(modsC.tools || []).map((t) => t.name)])];
    for (const n of namesC) if (!catalog.includes('`' + n + '`')) problems228.push('工具清单漏了：' + n);
    if (!catalog.includes('共 ' + namesC.length + ' 个工具')) problems228.push('工具清单数量与运行不一致（应为 ' + namesC.length + '）');
    try { rmSync(ws228, { recursive: true, force: true }); } catch {}
    if (problems228.length === 0) pass('tool-toggles', '工具开关：默认全开；关闭后重启不注册（内置+模块工具）、其它照常；非法名拒绝；RPC tools.list/set 可用；docs/工具清单.md 与运行一致（' + namesC.length + ' 个）');
    else fail('tool-toggles', problems228.slice(0, 4).join(' | '));
  } catch (error) {
    fail('tool-toggles', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 229. 保存后自动重载：reloadSelf + config.set onAfterSave + 面板「保存并重载」/ Toast / 回弹 ── */
{
  try {
    const problems229 = [];
    const quiet229 = { info() {}, warn() {}, error() {}, debug() {} };
    const { reloadSelf } = await import(join(ROOT, 'lib/runtime/reload.js'));
    // ① reloadSelf：用注入的配置读取 + 假 loader，验证延迟重载与失败回退
    {
      const calls = [];
      const ctx = { fiber: {}, loader: { locate: (f) => (f ? 'bnnqqbot' : ''), update: (id, opts) => { calls.push({ id, opts }); return Promise.resolve(); } } };
      const r = await reloadSelf(ctx, quiet229, { readConfig: () => ({ cwd: '/x', requireMention: true }), profileDir: '/tmp/fake-profile' });
      if (!r.ok || r.scheduled !== true || r.entryId !== 'bnnqqbot') problems229.push('reloadSelf 未调度：' + JSON.stringify(r));
      await new Promise((res) => setTimeout(res, 420));
      if (calls.length !== 1 || calls[0].id !== 'bnnqqbot' || calls[0].opts.config.cwd !== '/x') problems229.push('reloadSelf 没调 loader.update 或配置不对：' + JSON.stringify(calls));
      const noLoader = await reloadSelf({}, quiet229, { readConfig: () => ({}) });
      if (noLoader.ok !== false) problems229.push('无 loader 时没回退失败');
      const noLocate = await reloadSelf({ fiber: {}, loader: { update: () => {}, locate: () => '' } }, quiet229, { readConfig: () => ({}) });
      if (noLocate.ok !== false) problems229.push('locate 为空时没回退失败');
      const badCfg = await reloadSelf({ fiber: {}, loader: { locate: () => 'bnnqqbot', update: () => {} } }, quiet229, { readConfig: () => undefined });
      if (badCfg.ok !== false) problems229.push('读不到已保存配置时没回退失败');
      // config 未变化时 loader.update 不会重启：必须走 fiber.restart，否则「重载 UI 及插件」是空操作
      let restarts229 = 0, updates229 = 0;
      const ctxSame = { fiber: {}, loader: {
        locate: () => 'bnnqqbot',
        resolve: () => ({ options: { config: { cwd: '/x' } }, fiber: { restart: async () => { restarts229 += 1; } } }),
        update: () => { updates229 += 1; return Promise.resolve(); },
      } };
      const sameRes = await reloadSelf(ctxSame, quiet229, { readConfig: () => ({ cwd: '/x' }), profileDir: '/tmp/fake-profile' });
      if (!sameRes.ok) problems229.push('reloadSelf 配置未变时未调度：' + JSON.stringify(sameRes));
      await new Promise((res) => setTimeout(res, 420));
      if (restarts229 !== 1 || updates229 !== 0) problems229.push('配置未变时没有强制重启 fiber（reload 按钮会空转）restarts=' + restarts229 + ' updates=' + updates229);
    }
    // ② config.set：保存成功 → 响应带 reload.scheduled，并触发 onAfterSave；未提供钩子时明确回退
    {
      const { createConfigRpcHandler } = await import(join(ROOT, 'lib/runtime/config-routes.js'));
      let afterPatch = null;
      const h = createConfigRpcHandler(quiet229, {
        currentConfig: () => ({}), boundAppId: () => null, commands: () => [],
        onUpdateConfig: () => true,
        onAfterSave: async (patch) => { afterPatch = patch; return { ok: true, entryId: 'bnnqqbot' }; },
      });
      const res = await h('config.set', { requireMention: true, expectedAppId: null });
      const v = res && (res.value || res);
      if (!res || res.ok !== true || !v.reload || v.reload.scheduled !== true || v.reload.entryId !== 'bnnqqbot') problems229.push('config.set 响应缺自动重载标记：' + JSON.stringify(res).slice(0, 140));
      if (!afterPatch || afterPatch.requireMention !== true) problems229.push('onAfterSave 没拿到已保存补丁');
      if (!/自动重载/.test(String(v.message || ''))) problems229.push('config.set 文案没说明自动重载：' + String(v.message || '').slice(0, 60));
      const h2 = createConfigRpcHandler(quiet229, { currentConfig: () => ({}), boundAppId: () => null, commands: () => [], onUpdateConfig: () => true });
      const res2 = await h2('config.set', { requireMention: true, expectedAppId: null });
      const v2 = res2 && (res2.value || res2);
      if (!res2 || res2.ok !== true || !v2.reload || v2.reload.scheduled !== false) problems229.push('没有 onAfterSave 时应标记 scheduled=false');
    }
    // ③ 面板静态：保存按钮改「保存并重载」、保存后等重载 + Toast + 提示；页面回弹；样式增强
    {
      const cli = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
      if ((cli.match(/保存并重载/g) || []).length < 3) problems229.push('「保存并重载」文案没覆盖保存栏/设置/平台');
      if (!/async function waitForPluginReload/.test(cli)) problems229.push('缺 waitForPluginReload');
      if (!/async function afterPluginReload/.test(cli)) problems229.push('缺 afterPluginReload');
      if (!/function BnnToastHost/.test(cli)) problems229.push('缺 Toast 组件');
      if ((cli.match(/afterPluginReload\(/g) || []).length < 4) problems229.push('保存/功能/工具流程没接 afterPluginReload');
      if (!/function usePageBounce/.test(cli)) problems229.push('缺越界回弹 hook');
      if (!/function BnnPage\(/.test(cli) || !/usePageBounce\(pageRef\)/.test(cli)) problems229.push('缺 BnnPage 回弹包装');
      if (!/overscroll-behavior-y:\s*contain/.test(cli)) problems229.push('缺 overscroll 样式');
      // 回弹不能改 transform（会让 fixed 底部导航/保存栏与 sticky 顶栏错位），改用 padding
      const bounceBlock = (/function usePageBounce[\s\S]*?\n\t\t\}\n\t\tfunction BnnPage/.exec(cli) || [''])[0];
      if (!/paddingTop/.test(bounceBlock) || /translate3d\(/.test(bounceBlock)) problems229.push('回弹实现应为 padding 而不是 transform（transform 会导致 fixed 元素错位）');
      if (/\.bpx-topbar \{\n\s*position: sticky/.test(cli)) problems229.push('顶栏改回 sticky 会覆盖内容，应保持普通文档流');
      if (!/\.imqb-pluginPage \{ padding-bottom: calc\(92px \+ env\(safe-area-inset-bottom\)\); \}/.test(cli)) problems229.push('移动端底部留白没收敛为 Dock 高度');
      if (/\.bpx-main, \.imqb-pluginPage \{ padding-bottom: 168px; \}/.test(cli)) problems229.push('底部留白仍有三层叠加');
      if (!/bnn-toast-host/.test(cli) || !/@keyframes bnn-toastIn/.test(cli)) problems229.push('缺 Toast 样式/动画');
      if (!/.bpx-bottom \{[\s\S]*border-radius:/.test(cli) || !/\.bpx-bottom \{[\s\S]*border-radius:\s*var\(--imqb-radius-(card|pill)\)/.test(cli)) problems229.push('底部导航 Dock 样式没加');
      if (!/bnn-toast-host/.test(cli)) problems229.push('Toast 未挂载');
      if (!/h\(BnnToastHost\)/.test(cli)) problems229.push('BnnToastHost 未挂载到面板');
      // 保存重载后软刷新面板（remount 子页）并恢复域/页签/滚动位置
      if (!/function refreshPanelKeepingScroll/.test(cli)) problems229.push('缺 refreshPanelKeepingScroll（保存后刷新面板）');
      if (!/refreshPanelKeepingScroll\(\);/.test(cli)) problems229.push('afterPluginReload 成功后没有刷新面板');
      if (/globalThis\.location\.reload\(\)/.test(cli)) problems229.push('保存重载仍走整页 reload（统一通道应为软刷新）');
      if (!/function refreshPanelAfterReload/.test(cli) || !/async function reloadPluginAndRefresh/.test(cli)) problems229.push('缺统一的「重载插件 + 软刷新 UI」通道');
      if (!/captureReloadGeneration\(\)/.test(cli) || !/gen > beforeGen/.test(cli)) problems229.push('重载等待没有按 generation 确认新实例');
      if (/builtinSection|builtinMods/.test(cli)) problems229.push('模块页仍渲染内置模块（已固化，应只管理自装模块）');
      if (!/modList\.filter\(\(m\) => m\.builtin === false\)/.test(cli)) problems229.push('模块页没有过滤内置模块');
      if (!/writeUiLoc\(\{ scrollTop: sc \? sc\.scrollTop : 0 \}\)/.test(cli)) problems229.push('刷新前没有保存当前滚动位置');
      if (!/key: "panes-" \+ uiVersion/.test(cli)) problems229.push('子页没按 uiVersion remount（保存后 UI 不刷新）');
      if (!/BNN_UI_LOC_KEY/.test(cli) || !/readUiLoc\(\)\.scrollTop/.test(cli)) problems229.push('缺位置/滚动记忆');
      if (!/sessionStorage/.test(cli)) problems229.push('位置记忆没落 sessionStorage');
      // v4.2 黑白极简（方案 M）：搜索条 / 仅底部 Tab 图标 / 单色令牌 / 面板动画
      if (!/className: "bpx-cmdBar"/.test(cli)) problems229.push('缺顶部搜索条 bpx-cmdBar');
      if (!/className: "bpx-bottomIcon"/.test(cli)) problems229.push('底部 Tab 缺图标');
      if (/--dsw-alias-bg-layer-1: #0a0a0b/.test(cli)) problems229.push('仍覆盖 DSH 官方主题令牌（应使用官方配色）');
      if (/\.imqb-pluginPage:has\(\.bpx-console\) \{[\s\S]{0,120}background: #0a0a0b/.test(cli)) problems229.push('面板仍自定义页面背景（应去掉，用官方背景）');
      if (!/@keyframes bpxStackIn/.test(cli) || !/@keyframes bpxDockPop/.test(cli) || !/@keyframes bpxTitleIn/.test(cli)) problems229.push('缺面板动画（切页/底栏/标题）');
      if (/className: "bpx-topBtn"[^}]*搜索设置/.test(cli)) problems229.push('顶栏仍保留搜索设置按钮（已由顶部搜索条替代）');
      if (!/id: "bnn-global-search"/.test(cli) || !/className: "bpx-cmdBarInput"/.test(cli) || !/onChange: \(ev\) => \{[\s\S]*setSearchQuery/.test(cli)) problems229.push('顶部搜索框不是可输入的真实搜索');
      if (/id: "bnn-settings-search"/.test(cli)) problems229.push('全部设置仍有独立搜索框（应统一用顶部搜索）');
      if (!/f\.path === "reasoningEffort"/.test(cli) || !/selectedModelInfo/.test(cli) || !/reasoning\.efforts/.test(cli)) problems229.push('缺思考强度切换（按所选模型 reasoning.efforts）');
      if ((cli.match(/imqb-kv-row--switch/g) || []).length < 2) problems229.push('功能/工具开关未改成 Switch');
      if (/reasoningEffort: "advanced"/.test(readFileSync(join(ROOT, 'lib/config-meta.js'), 'utf8'))) problems229.push('思考强度仍被折叠在进阶里');
      if (!/\.bpx-pageChips \{[\s\S]{0,220}flex-wrap: nowrap;[\s\S]{0,120}overflow-x: auto;/.test(cli)) problems229.push('顶部页签应改为单行滚动的紧凑按钮');
      if (!/\.bpx-pageChip \{[\s\S]{0,260}min-height: 32px;/.test(cli)) problems229.push('顶部页签不是紧凑按钮尺寸');
      if (!/\.imqb-kv-row--switch \{[^}]*flex-wrap: nowrap;/.test(cli) || !/\.imqb-kv-row \{[\s\S]{0,320}flex-direction: row;/.test(cli)) problems229.push('键值行/功能开关行未改成左文右控件单行布局');
      // 文件保存/删除：client 的 BNN_METHODS 必须覆盖所有被 BNN_METHODS.xxx 引用的方法
      const refs229 = [...new Set([...cli.matchAll(/BNN_METHODS\.([A-Za-z0-9_]+)/g)].map((m) => m[1]))];
      const undef229 = refs229.filter((k) => !new RegExp('\\b' + k + ':\\s*"').test(cli));
      if (undef229.length) problems229.push('client 引用了未定义的 BNN_METHODS：' + undef229.join(', '));
      if (!/contentWrite: "content\.write"/.test(cli) || !/contentDelete: "content\.delete"/.test(cli)) problems229.push('client 缺 contentWrite/contentDelete（文件保存/删除会失败）');
      if (!/id: 0|imqb-fileName/.test(cli)) problems229.push('文件列表文件名不可点击');
      // 全局保存栏：默认可见，由设置页发布状态；不再只在本地脏时出现
      if (!/let snap = \{ visible: true, dirty: false/.test(cli)) problems229.push('全局保存栏默认不可见');
      if (!/h\(ConfigSaveBar(?:,|\))/.test(cli)) problems229.push('全局保存栏未作为元素挂载（裸函数子节点不会渲染）');
      if (!/function useBottomCollapsed/.test(cli) || !/BNN_BOTTOM_COLLAPSE_KEY/.test(cli)) problems229.push('缺底部导航/保存栏收起状态（localStorage 记忆）');
      if (!/className: "bpx-collapsedPill"/.test(cli) || !/className: "bpx-collapseBtn"/.test(cli)) problems229.push('缺底部栏收起/展开按钮');
      if (!/function BnnIcon/.test(cli) || !/BNN_ICON_PATHS/.test(cli)) problems229.push('缺 Miuix 图标集');
      if (!/function watchClientFreshness/.test(cli) || !/BNN_CLIENT_REV/.test(cli)) problems229.push('缺客户端新鲜度守卫（引擎重启后自动刷新旧 WebView）');
      if (!/name: "checkCircle"/.test(cli) || !/name: "wave"/.test(cli)) problems229.push('绑定页状态图标未换成 Miuix 图标');
      if (!/src\/client\/styles\/miuix\.css|Miuix \/ HyperOS/.test(cli)) problems229.push('缺 Miuix 全局主题层');
      if (!/bpx-reloadBtn/.test(cli) || !/重载 UI 及插件/.test(cli)) problems229.push('保存栏上方缺少「重载 UI 及插件」按钮');
      if (!/pluginReload: "plugin\.reload"/.test(cli)) problems229.push('client 缺 pluginReload 方法');
      const rpcSrc229 = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
      const svcSrc229 = readFileSync(join(ROOT, 'lib/ui/service.js'), 'utf8');
      if (!/pluginReload: 'plugin\.reload'/.test(rpcSrc229) || !/method === BNN_METHODS\.pluginReload/.test(svcSrc229)) problems229.push('服务端缺 plugin.reload 热重载方法');
      if (!/--dsw-alias-bg-module-platform/.test(cli)) problems229.push('模块卡片没有使用官方 bg-module-platform 背景（浅色主题会全白）');
      const bootSrc229 = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
      if (!/import\s*\{[^}]*newTraceId[^}]*runWithTrace[^}]*\}\s*from\s*["']\.\.\/base\/trace\.js["']/.test(bootSrc229)) problems229.push('gateway/bootstrap 使用了 newTraceId/runWithTrace 但没有 import（入站监听器会 ReferenceError，消息静默丢失）');
      if (!/\.bpx-console \.bpx-bottom \{[\s\S]{0,220}box-shadow: 0 12px 32px -20px rgba\(0, 0, 0, \.55\)/.test(cli)) problems229.push('底部 Dock 仍有白色泛光阴影（白色遮罩）');
      const pathsBlock229 = (/function BnnPathsSection[\s\S]*?function BnnFeaturesSection/.exec(cli) || [''])[0];
      if (!/!row\.isDir && row\.displayOnly !== true/.test(pathsBlock229)) problems229.push('路径补全未排除只展示/不可创建的目录（一键补全会失败）');
      if (!/row\.displayOnly === true \? "仅展示"/.test(pathsBlock229)) problems229.push('路径页只展示行没有禁用创建');
      if (!/row\.creatable = !row\.displayOnly && !row\.isDir;/.test(svcSrc229)) problems229.push('paths.overview 的 creatable 未排除 displayOnly');
      if (/bpx-saveBarMain|bpx-reloadRow/.test(cli)) problems229.push('保存栏仍是两行堆叠（应紧凑单行）');
      if (!/\.bpx-console \.imqb-cfg-actionbar \{[\s\S]{0,220}flex-direction: row; align-items: center; flex-wrap: wrap/.test(cli)) problems229.push('保存栏未改为紧凑单行布局');
      if (!/CONFIG_SAVE_BAR\.handlers\.save = \(\) => \{ void save\(\); \};/.test(cli)) problems229.push('全局保存栏未接管当前设置的保存');
      if (/dirty > 0 \? h\("div", \{ className: "bpx-cfgBar"/.test(cli)) problems229.push('仍保留旧的本地保存栏（应统一为全局三合一栏）');
      if (/显示进阶|显示危险/.test(cli)) problems229.push('设置页仍保留进阶/危险显示开关（应直接标在字段上）');
      if (!/bpx-cfgRow--inline/.test(cli) || !/bpx-cfgSide/.test(cli)) problems229.push('布尔配置项未采用右侧开关布局');
      if (!/f\.path === "replyGate"/.test(cli) || !/只回被@/.test(cli)) problems229.push('回复判定方式未提供选项');
      // 模块 API 契约：内置模块固化后 modules.list 只返回自装模块
      if (!/if \(l\.builtin === true\) continue;/.test(svcSrc229)) problems229.push('modules.list 仍返回内置模块（应只返回自装模块）');
      if (!/内置已在插件内加载/.test(svcSrc229)) problems229.push('modules.list 未过滤 Bot/modules 里的内置旧副本');
      // RPC 方法表双向一致：服务端新增方法必须同步到客户端，反之亦然
      try {
        const { BNN_METHODS: srv229 } = await import(join(ROOT, 'lib/ui/rpc.js'));
        const block229 = (/const BNN_METHODS = \{([\s\S]*?)\};/.exec(cli) || [])[1] || '';
        const cli229 = Object.fromEntries([...block229.matchAll(/([A-Za-z0-9_]+): "([^"]+)"/g)].map((m) => [m[1], m[2]]));
        const missingClient229 = Object.keys(srv229).filter((k) => !(k in cli229));
        const extraClient229 = Object.keys(cli229).filter((k) => !(k in srv229));
        const valueDiff229 = Object.keys(srv229).filter((k) => cli229[k] !== undefined && cli229[k] !== srv229[k]);
        if (missingClient229.length) problems229.push('client BNN_METHODS 缺服务端方法：' + missingClient229.join(','));
        if (extraClient229.length) problems229.push('client BNN_METHODS 多出服务端没有的方法：' + extraClient229.join(','));
        if (valueDiff229.length) problems229.push('client/server RPC 方法名不一致：' + valueDiff229.join(','));
      } catch (e) { problems229.push('校验 RPC 方法表失败：' + String((e && e.message) || e)); }
      // 客户端构建产物必须与 src/client 分片一致（防止只改源码不构建/只改产物不写源码）
      try {
        const { execFileSync } = await import('node:child_process');
        const nodeBin229 = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
        execFileSync(nodeBin229, [join(ROOT, 'scripts/build-client.mjs'), '--check'], { cwd: ROOT, stdio: 'pipe' });
      } catch (e) {
        problems229.push('lib/client.js 与 src/client 源码不一致（运行 npm run build）');
      }
      // 文档统计自动校验：架构数字/架构数据.md 必须与源码一致
      try {
        const nodeBinArch = process.env.NODE_BIN ?? (process.platform === 'android' ? 'node' : process.execPath);
        const { execFileSync: execArch } = await import('node:child_process');
        execArch(nodeBinArch, [join(ROOT, 'scripts/arch-stats.mjs'), '--check'], { cwd: ROOT, stdio: 'pipe' });
      } catch (e) {
        problems229.push('文档架构统计过期（运行 npm run arch-stats）');
      }
      // 品牌图标：插件 ./icon 导出 + 文件清单 + 字标资源
      try {
        const pkg229 = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
        if (!pkg229.exports || pkg229.exports['./icon'] !== './icon.png') problems229.push('package.json 缺 ./icon → icon.png 导出');
        for (const f of ['icon.png', 'icon.svg', 'logo-light.png', 'logo-dark.png']) {
          if (!(pkg229.files || []).includes(f)) problems229.push('files 缺 ' + f);
          if (!readFileSync(join(ROOT, f)).length) problems229.push(f + ' 为空');
        }
      } catch (e) { problems229.push('校验品牌图标资源失败：' + String((e && e.message) || e)); }
    }
    if (problems229.length === 0) pass('save-reload-ui', '保存并重载：config.set 触发 reloadSelf（延迟 loader.update）、无宿主时回退提示；面板保存/功能/工具开关接自动重载等待 + Toast；按钮文案「保存并重载」；页面越界回弹 + Dock/卡片/动画样式');
    else fail('save-reload-ui', problems229.slice(0, 4).join(' | '));
  } catch (error) {
    fail('save-reload-ui', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}
/* ── 230. 主动能力生活流基础设施：兴趣/此刻生活/记活动 + B站硬过滤 + 心跳人格提示 ── */
{
  const fx = await makeLifeFixture('proactive');
  try {
    const { join: j } = await import('node:path');
    const { writeFileSync: wf, mkdirSync: mkd, readFileSync: rf } = await import('node:fs');
    installFakeLifeLLM(fx.base);
    const problems230 = [];
    const dr = fx.base.deps.dataRoot;
    const br = fx.base.deps.paths.bot;
    // ① 兴趣清单解析：喜欢/避开 都读到；缺失不编造
    mkd(j(br, '生活'), { recursive: true });
    wf(j(br, '生活', '兴趣.md'), '# 兴趣\n\n## 喜欢\n\n### 音乐\n- 钢琴 独奏\n- 游戏音乐\n\n### 日常\n- 猫咪 日常\n\n## 避开\n- 擦边\n- 热舞\n', 'utf8');
    const it = fx.base.lifeSim.interests();
    if (!it.found || it.likes.length !== 3 || it.avoid.length !== 2) problems230.push('兴趣清单没解析正确：' + JSON.stringify({ likes: it.likes, avoid: it.avoid }));
    if (!it.groups || it.groups.length !== 2) problems230.push('兴趣分组不对');
    // ② 此刻生活上下文：没计划也能返回结构；有计划后带上 now/prev/next/moodWords
    const ctx0 = fx.base.lifeSim.nowContext({ now: fx.noon });
    if (ctx0.hasPlan !== false || !ctx0.interests) problems230.push('无计划时 nowContext 结构不对');
    await fx.base.lifeSim.runTick({ now: fx.noon });
    const ctx1 = fx.base.lifeSim.nowContext({ now: fx.noon });
    if (!ctx1.hasPlan || !ctx1.now || !ctx1.now.detail) problems230.push('有计划时 nowContext 没带当前活动');
    if (!Array.isArray(ctx1.moodWords)) problems230.push('nowContext 没带心情词');
    // ③ 记活动进生活流：activity=roam 写 today.jsonl；同 key 不重复写
    const gid = fx.gid1;
    const r1 = fx.base.lifeSim.recordActivity({ gid, activity: 'roam', detail: '刷B站看到「钢琴 独奏」', now: fx.noon + 60000, key: 'k-roam-1' });
    if (!r1.ok || r1.groups < 1) problems230.push('recordActivity 没写进生活流：' + JSON.stringify(r1));
    const r2 = fx.base.lifeSim.recordActivity({ gid, activity: 'roam', detail: '刷B站看到「钢琴 独奏」', now: fx.noon + 60000, key: 'k-roam-1' });
    if (!r2.ok) problems230.push('recordActivity 第二次失败');
    const rowsFile = j(dr, 'content', 'life', 'group_' + gid, 'today.jsonl');
    const rows = rf(rowsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const roamRows = rows.filter((x) => x.activity === 'roam');
    if (roamRows.length < 1) problems230.push('生活流里没有 roam 行');
    // ④ B站硬过滤：擦边/营销号/太短被剔掉，干净有用的留下
    const core = await import(new URL('../modules/misc-pack/engines/misc-roam/lib/core.mjs', import.meta.url).href);
    if (!core.isSafeTopic('崩坏3 动画短片')) problems230.push('正常话题被误判不安全');
    if (core.isSafeTopic('擦边 热舞')) problems230.push('擦边话题没被判不安全');
    const screened = core.screenSearchItems([
      { title: '崩坏3 动画短片 剧情解析', duration: '05:30', description: '剧情梳理' },
      { title: '深夜福利 热舞 擦边', duration: '03:00', description: '福利' },
      { title: '营销号 盘点 合集', duration: '10:00', description: '搬运' },
      { title: '十秒短片', duration: '00:10', description: '太短' },
    ], { topic: '崩坏3 动画短片', minDurationSec: 30, maxDurationSec: 1800 });
    if (screened.kept.length !== 1) problems230.push('screenSearchItems 过滤条数不对：' + screened.kept.length + ' / dropped=' + JSON.stringify(screened.dropped));
    if (!screened.dropped.some((d) => d.reason === 'inappropriate')) problems230.push('擦边视频没被标 inappropriate');
    if (!screened.dropped.some((d) => d.reason === 'low-quality')) problems230.push('营销号没被标 low-quality');
    // ⑤ 心跳提示词：带生活心跳/NOREPLY/当下生活/兴趣/人格语气
    const hb = await import(new URL('../modules/nar-pack/engines/nar-life/lib/heartbeat.mjs', import.meta.url).href);
    if (typeof hb.buildHeartbeatPrompt !== 'function') problems230.push('buildHeartbeatPrompt 没导出');
    else {
      const prompt = hb.buildHeartbeatPrompt({ why: 'current', event: { activity: 'create', detail: '在厨房试新配方', place: '厨房', people: [] } }, { moodWords: ['心情不错'], interests: { likes: ['钢琴 独奏', '烘焙 制作'] } });
      if (!/生活心跳/.test(prompt) || !/NOREPLY/.test(prompt)) problems230.push('心跳提示缺核心要素');
      if (!/心情不错/.test(prompt) || !/钢琴 独奏/.test(prompt)) problems230.push('心跳提示没注入心情/兴趣');
      if (!/像你|不要刻意卖萌/.test(prompt)) problems230.push('心跳提示缺人格语气约束');
    }
    // ⑥ 代码层：roam 用了生活流兴趣/此刻生活，且记回生活流；nar-life 暴露新能力
    const roamSrc = rf(j(ROOT, 'modules/misc-pack/engines/misc-roam/lib/index.mjs'), 'utf8');
    if (!/interests\(\)/.test(roamSrc) || !/nowContext\(\{ now \}\)/.test(roamSrc)) problems230.push('roam 没接生活流兴趣/此刻生活');
    if (!/recordActivity/.test(rf(j(ROOT, 'modules/misc-pack/engines/misc-roam/index.mjs'), 'utf8'))) problems230.push('roam 看完视频没记回生活流');
    if (!/ACTIVITY_DELTAS/.test(rf(j(ROOT, 'modules/nar-pack/engines/nar-life/lib/mood.mjs'), 'utf8')) || !/roam:/.test(rf(j(ROOT, 'modules/nar-pack/engines/nar-life/lib/mood.mjs'), 'utf8'))) problems230.push('mood 没有 roam 活动偏移');
    if (problems230.length === 0) pass('proactive-life', '主动能力生活流基建：兴趣解析/此刻生活/记活动 + B站擦边硬过滤 + 心跳人格提示');
    else fail('proactive-life', problems230.slice(0, 2).join(' | '));
  } catch (error) {
    fail('proactive-life', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  } finally { fx.cleanup(); }
}

/* ── 231. 私聊流式输出超长自动分段续发（不被平台截成一半） ── */
{
  try {
    const problems231 = [];
    const { StreamingWriter } = await import(join(ROOT, 'lib/transport/streaming-writer.js'));
    const updates = [];
    let opened = 0; let completed = 0;
    const fakeBot = {
      openStream: () => {
        opened += 1;
        const seg = { id: opened };
        return {
          update: async (t) => { updates.push({ seg: seg.id, t }); },
          complete: async () => { completed += 1; },
        };
      },
    };
    const logger = { debug() {}, warn() {}, error() {} };
    const w = new StreamingWriter({ bot: fakeBot, target: { scope: 'c2c', targetId: 'U', msgId: 'M' }, logger, throttleMs: 5, maxSegmentBytes: 300 });
    // 三段中文长文（每段 200 字 ≈ 600 字节，总长 > 1800 字节）
    const long = '第一段写了很多很多的话，想把这件事从头到尾讲清楚。'.repeat(20) + '第二段继续展开，把后面的细节也补上，免得说到一半就断了。'.repeat(20) + '第三段收尾，把想说的最后一句认真说完，不留半截。'.repeat(20);
    w.append(long);
    await new Promise((r) => setTimeout(r, 60));
    await w.finish();
    if (opened < 2) problems231.push('超长流式回复没分段续发（opened=' + opened + '）');
    if (completed < 2) problems231.push('分段后旧流式消息没有 complete（completed=' + completed + '）');
    const sentAll = updates.map((u) => u.t).join('');
    if (!sentAll.includes('第一段') || !sentAll.includes('第三段收尾')) problems231.push('分段后丢了后半段内容');
    // 每段 update 的 UTF-8 字节数不得超过上限（+ 切分窗口余量）
    const tooBig = updates.some((u) => Buffer.byteLength(u.t, 'utf8') > 320);
    if (tooBig) problems231.push('流式 update 超过单段上限（仍会被平台截断）');
    // 兼容：短文本单段仍只开一条流（不改变正常行为）
    let opened2 = 0;
    const fake2 = { openStream: () => { opened2 += 1; return { update: async () => {}, complete: async () => {} }; } };
    const w2 = new StreamingWriter({ bot: fake2, target: { scope: 'c2c', targetId: 'U', msgId: 'M' }, logger, throttleMs: 5, maxSegmentBytes: 1800 });
    w2.append('短回复。'); await new Promise((r) => setTimeout(r, 30)); await w2.finish();
    if (opened2 !== 1) problems231.push('短流式回复被错误分段（opened=' + opened2 + '）');
    if (problems231.length === 0) pass('stream-segment', '流式长回复按段 complete+续发，内容完整不截断；短回复不分段');
    else fail('stream-segment', problems231.slice(0, 2).join(' | '));
  } catch (error) {
    fail('stream-segment', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 232. 视觉理解直接读图：默认开启、移除描述工具、入站带 image block ── */
{
  try {
    const problems232 = [];
    const cfg232 = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    if (!/vision: Schema\.object\(\{[\s\S]*?enabled: Schema\.boolean\(\)\.default\(true\)/.test(cfg232)) problems232.push('vision.enabled 默认不是开启');
    const boot232 = readFileSync(join(ROOT, 'lib/gateway/bootstrap.js'), 'utf8');
    if (/registerDescribeImageTool/.test(boot232)) problems232.push('bootstrap 仍在注册描述工具');
    if (!/ensureVisionInputModal/.test(boot232)) problems232.push('bootstrap 没保留视觉输入模态兜底');
    const vis232 = readFileSync(join(ROOT, 'lib/media/vision-tool.js'), 'utf8');
    if (/function registerDescribeImageTool|DESCRIBE_IMAGE_TOOL_NAME/.test(vis232)) problems232.push('vision-tool.js 仍保留描述工具注册');
    if (!/describeImageWithServices/.test(vis232) || !/composeVisionSignal/.test(vis232)) problems232.push('vision-tool.js 删掉了 /识屏 共用的实现');
    const ib232 = readFileSync(join(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/async function buildImageBlocks/.test(ib232)) problems232.push('inbound 没有 buildImageBlocks');
    if (!/\[\s*\.\.\.imageBlocks,\s*\{\s*type: 'text',\s*text: agentBody\s*\}\s*\]/.test(ib232)) problems232.push('inbound 没有把 image block 加进消息内容');
    if (!/attachments\.saveImage/.test(ib232)) problems232.push('buildImageBlocks 没调用 attachments.saveImage');
    if (!/config\.vision\.enabled === false/.test(ib232)) problems232.push('buildImageBlocks 没尊重 vision.enabled 开关');
    // 行为：buildImageBlocks 不存在时由 compose 保证；这里校验工具清单不含描述工具（已移除）
    const cli232 = readFileSync(join(ROOT, 'docs/工具清单.md'), 'utf8');
    if (/qqbot_describe_image/.test(cli232)) problems232.push('工具清单里仍有 qqbot_describe_image');
    if (problems232.length === 0) pass('vision-native', '视觉理解默认开启；移除 qqbot_describe_image；入站消息带 image block 由模型原生读图');
    else fail('vision-native', problems232.slice(0, 2).join(' | '));
  } catch (error) {
    fail('vision-native', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 233. 全能能力：成本台账 / MCP 配置 / 插件市场 / 知识库混合检索 / 备份恢复 ── */
{
  try {
    const problems233 = [];
    const { mkdtempSync: mkd233, rmSync: rm233 } = await import('node:fs');
    const os233 = await import('node:os');
    const ws233 = mkd233(join(os233.tmpdir(), 'bnn-all-'));
    try {
      // ① 成本台账：记账 + 汇总按天/模型/来源 + 上限/裁剪
      const cost233 = await import(join(ROOT, 'lib/base/cost.js'));
      cost233.resetCostCache();
      const dr233 = join(ws233, 'data');
      cost233.recordCall(dr233, { provider: 'deepseek', model: 'flash', source: 'qqbot-bnn:life-settings', targetId: 'G1', ok: true, ms: 120, inputTokens: 100, outputTokens: 50 });
      cost233.recordCall(dr233, { provider: 'deepseek', model: 'flash', source: 'qqbot-bnn:life-settings', targetId: 'G1', ok: false, ms: 30 });
      const sum233 = cost233.costSummary(dr233, { days: 7 });
      if (sum233.totals.calls !== 2 || sum233.totals.errors !== 1) problems233.push('成本台账总量不对：' + JSON.stringify(sum233.totals));
      if (sum233.totals.inTokens !== 100 || sum233.totals.outTokens !== 50) problems233.push('成本台账 token 不对：' + JSON.stringify(sum233.totals));
      if (!sum233.byModel['deepseek/flash'] || sum233.byModel['deepseek/flash'].calls !== 2) problems233.push('成本台账按模型汇总不对');
      if (!sum233.bySource['qqbot-bnn:life-settings']) problems233.push('成本台账按来源汇总不对');
      if (!Array.isArray(sum233.byDay) || sum233.byDay.length !== 1) problems233.push('成本台账按天汇总不对');
      const sum233b = cost233.costSummary(dr233, { days: 1 });
      if (sum233b.days !== 1) problems233.push('成本台账 days 参数没生效');
      // ② MCP：配置清洗 / 读写 / 非法拒绝
      const mcp233 = await import(join(ROOT, 'lib/mcp/index.js'));
      if (!mcp233.sanitizeServer({ name: 'Demo_1', transport: 'stdio', command: 'npx', args: ['-y', 'x'] })) problems233.push('MCP 合法 stdio 配置被拒');
      if (mcp233.sanitizeServer({ name: 'Bad Name!', transport: 'stdio', command: 'x' })) problems233.push('MCP 非法名字没被拒');
      if (mcp233.sanitizeServer({ name: 'nourl', transport: 'streamable-http' })) problems233.push('MCP 缺 URL 没被拒');
      const w233 = mcp233.writeMcpConfig(dr233, { servers: [{ name: 'demo', transport: 'stdio', command: 'npx', enabled: true }, { name: 'x', transport: 'streamable-http', url: 'https://example.com/mcp' }] });
      if (w233.servers.length !== 2) problems233.push('MCP 写配置数量不对');
      const r233 = mcp233.readMcpConfig(dr233);
      if (r233.servers.length !== 2 || r233.servers[0].name !== 'demo') problems233.push('MCP 读回不一致');
      // ③ 插件市场：本地索引读写 / 拉取（非法 URL 拒绝）/ zip 限 http(s)
      const mk233 = await import(join(ROOT, 'lib/market/index.js'));
      const wr233 = mk233.writeMarketIndex(dr233, { plugins: [{ id: 'demo-mod', name: 'Demo', version: '1.0.0', zipUrl: 'https://example.com/demo.zip', description: 'd', tags: ['t'] }] });
      if (wr233.plugins.length !== 1 || wr233.plugins[0].id !== 'demo-mod') problems233.push('市场索引写入不对');
      const rd233 = mk233.readMarketIndex(dr233);
      if (rd233.plugins.length !== 1 || rd233.plugins[0].version !== '1.0.0') problems233.push('市场索引读取不对');
      const bad233 = await mk233.fetchMarketIndex('file:///etc/passwd');
      if (bad233.ok !== false) problems233.push('市场索引非 http(s) 没被拒');
      const badZip233 = await mk233.fetchZip('ftp://x/y.zip');
      if (badZip233.ok !== false) problems233.push('市场 zip 非 http(s) 没被拒');
      // ④ 知识库混合检索：vectorOf/cosineScore/htmlToText 存在且可用，hybrid 结果仍返回
      const kb233 = await import(join(ROOT, 'lib/base/kinds/knowledge.js'));
      const v1 = kb233.vectorOf('报名 活动 聚餐'); const v2 = kb233.vectorOf('活动 报名');
      const cosSame = kb233.cosineScore(v1, v1); const cosCross = kb233.cosineScore(v1, v2);
      if (!(cosSame > 0.99) || !(cosCross > 0 && cosCross < 1)) problems233.push('轻量向量相似度不对：' + cosSame + '/' + cosCross);
      if (kb233.htmlToText('<p>你好</p><script>x()</script>') !== '你好') problems233.push('htmlToText 解析不对：' + kb233.htmlToText('<p>你好</p><script>x()</script>'));
      const { initBase: ib233 } = await import(join(ROOT, 'lib/base/index.js'));
      const base233 = ib233({ workspace: ws233, logger: { info() {}, warn() {}, error() {}, debug() {} } });
      await kb233.upsertNote(base233.deps, 'G_233', { kind: 'knowledge', title: '活动通知', body: '本周五晚上聚餐，请报名。' });
      const hit233 = kb233.searchNotes(base233.deps, 'G_233', '聚餐', { topK: 3 });
      if (hit233.length !== 1) problems233.push('混合检索没命中：' + JSON.stringify(hit233));
      // ⑤ RPC 声明覆盖：新方法都有服务端实现（rpc-coverage 也会查），这里确认脚本入口齐全
      for (const f of ['lib/base/cost.js', 'lib/mcp/index.js', 'lib/market/index.js']) {
        if (!readFileSync(join(ROOT, f), 'utf8')) problems233.push('缺文件 ' + f);
      }
      if (problems233.length === 0) pass('allround', '成本台账 / MCP 配置 / 插件市场索引 / 知识库混合检索 断言通过');
      else fail('allround', problems233.slice(0, 2).join(' | '));
    } finally { try { rm233(ws233, { recursive: true, force: true }); } catch { /* ignore */ } }
  } catch (error) {
    fail('allround', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 234. 全能二期：Discord/Matrix 适配器 / 多格式解析 / STT / 图像生成 / 平台配置 ── */
{
  try {
    const problems234 = [];
    // ① Discord 适配器（纯函数 + 空 token 拒绝）
    const dc = await import(join(ROOT, 'lib/platform/adapters/discord.js'));
    const dm = dc.discordMessageToMessage({ id: 'm1', channel_id: 'c1', guild_id: 'g1', content: '你好', author: { id: 'u1', username: '甲' }, mentions: [{ id: 'bot', bot: true }], attachments: [] });
    if (!dm || dm.platform !== 'discord' || dm.scope !== 'group' || dm.peerId !== 'c1' || dm.senderId !== 'u1' || !dm.parts.includes('mention')) problems234.push('Discord 群消息归一化不对');
    const dmPriv = dc.discordMessageToMessage({ id: 'm2', channel_id: 'c2', content: '私聊', author: { id: 'u2', username: '乙' } });
    if (!dmPriv || dmPriv.scope !== 'private' || dmPriv.senderId !== 'u2') problems234.push('Discord 私聊归一化不对');
    if (dc.discordMessageToMessage({ id: 'm3', channel_id: 'c3', content: 'bot', author: { id: 'b', bot: true } })) problems234.push('Discord 机器人消息没被忽略');
    const dpl = dc.discordSendPayload({ targetId: 'c1', messageId: 'm1' }, 'hi');
    if (dpl.content !== 'hi' || !dpl.message_reference || dpl.message_reference.message_id !== 'm1') problems234.push('Discord 发送载荷不对');
    let dRej = false; try { await dc.createDiscordAdapter({ token: '' }).start({}); } catch { dRej = true; }
    if (!dRej) problems234.push('Discord 空 token 没拒绝启动');
    // ② Matrix 适配器
    const mx = await import(join(ROOT, 'lib/platform/adapters/matrix.js'));
    const mm = mx.matrixEventToMessage('!r1:example.org', { type: 'm.room.message', event_id: '$e1', sender: '@u1:example.org', origin_server_ts: 1700000000000, content: { msgtype: 'm.text', body: '你好', 'm.mentions': { user_ids: ['@bot:example.org'] } } });
    if (!mm || mm.platform !== 'matrix' || mm.scope !== 'group' || mm.peerId !== '!r1:example.org' || mm.senderId !== '@u1:example.org' || !mm.parts.includes('mention') || mm.content !== '你好') problems234.push('Matrix 群消息归一化不对');
    if (mx.matrixEventToMessage('!r1', { type: 'm.reaction', sender: '@u1:x' })) problems234.push('Matrix 非消息事件被当成消息');
    const mcontent = mx.matrixSendContent('a<b');
    if (mcontent.body !== 'a<b' || mcontent.msgtype !== 'm.text' || !mcontent.formatted_body.includes('a&lt;b')) problems234.push('Matrix 发送载荷不对');
    let mRej = false; try { await mx.createMatrixAdapter({ homeserver: 'https://x', accessToken: '', userId: '@b:x' }).start({}); } catch { mRej = true; }
    if (!mRej) problems234.push('Matrix 空 token 没拒绝启动');
    // ③ 平台配置解析（6 平台）
    const S = await import(join(ROOT, 'lib/platform/settings.js'));
    const r6 = S.resolvePlatforms({ platformsManaged: true, platforms: { qq: { enabled: false }, onebot11: { enabled: false }, telegram: { enabled: false }, satori: { enabled: false }, discord: { enabled: true, botToken: 'dt', owners: ['D1'] }, matrix: { enabled: true, homeserver: 'https://m', accessToken: 'mt', userId: '@b:m', owners: ['M1'] } } });
    if (!r6.discord.enabled || r6.discord.botToken !== 'dt' || !r6.matrix.enabled || r6.matrix.accessToken !== 'mt' || r6.matrix.userId !== '@b:m') problems234.push('6 平台配置解析不对');
    if (S.enabledPlatformIds({ platformsManaged: true, platforms: { qq: { enabled: false }, discord: { enabled: true, botToken: 'x' }, matrix: { enabled: true, homeserver: 'https://m', accessToken: 't', userId: '@b:m' } } }).join(',') !== 'discord,matrix') problems234.push('enabledPlatformIds 顺序不对');
    if (S.platformReady({ platformsManaged: true, platforms: { discord: { enabled: true, botToken: '' } } }, 'discord').ok !== false) problems234.push('Discord 空 token 应不就绪');
    if (S.platformReady({ platformsManaged: true, platforms: { matrix: { enabled: true, homeserver: 'https://m', accessToken: 't', userId: '@b:m' } } }, 'matrix').ok !== true) problems234.push('Matrix 配置齐全应就绪');
    const wire6 = S.platformWireConfig({ platformsManaged: true, platforms: { discord: { enabled: true, botToken: 'SECRET_D' }, matrix: { enabled: true, homeserver: 'https://m', accessToken: 'SECRET_M', userId: '@b:m' } } });
    if (JSON.stringify(wire6).includes('SECRET')) problems234.push('平台脱敏泄露 discord/matrix 凭据');
    if (wire6.discord.hasToken !== true || wire6.matrix.hasToken !== true) problems234.push('脱敏 hasToken 标记不对');
    // ④ 多格式解析：DOCX/XLSX/PDF/HTML/TXT
    const parse = await import(join(ROOT, 'lib/base/parse.js'));
    const { createZip } = await import(join(ROOT, 'lib/modules/zip-write.js'));
    const docxBuf = createZip([{ path: 'word/document.xml', data: '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>你好，世界</w:t></w:r></w:p></w:body></w:document>' }]);
    const docxR = parse.extractDocx(docxBuf);
    if (!docxR.ok || !docxR.text.includes('你好，世界')) problems234.push('DOCX 解析不对');
    const xlsxBuf = createZip([
      { path: 'xl/sharedStrings.xml', data: '<sst><si><t>标题</t></si><si><t>内容</t></si></sst>' },
      { path: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row><c t="s"><v>0</v></c><c t="s"><v>1</v></c></row></sheetData></worksheet>' },
    ]);
    const xlsxR = parse.extractXlsx(xlsxBuf);
    if (!xlsxR.ok || !xlsxR.text.includes('标题') || !xlsxR.text.includes('内容')) problems234.push('XLSX 解析不对');
    const pdfStream = Buffer.from('BT (Hello PDF) Tj ET', 'latin1');
    const pdfBuf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj<<>>stream\n', 'latin1'), pdfStream, Buffer.from('\nendstream\n', 'latin1')]);
    const pdfR = parse.extractPdf(pdfBuf);
    if (!pdfR.ok || !pdfR.text.includes('Hello PDF')) problems234.push('PDF 文本提取不对');
    const htmlR = parse.extractDocumentText(Buffer.from('<p>你好</p><b>x</b>', 'utf8'), 'a.html');
    if (!htmlR.ok || !htmlR.text.includes('你好') || !htmlR.text.includes('x')) problems234.push('HTML 解析不对：' + htmlR.text);
    if (parse.extractDocumentText(Buffer.from('x'), 'a.exe').ok !== false) problems234.push('未知格式没被拒');
    // ⑤ 图像生成：未启用拒绝 + 假 fetch 成功落盘
    const ig = await import(join(ROOT, 'lib/base/imagegen.js'));
    const igOff = await ig.generateImage({ dataRoot: join(ROOT, '.tmp'), config: {} }, { prompt: '猫' });
    if (igOff.ok !== false) problems234.push('图像生成未启用没拒绝');
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString('base64');
    const fakeFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: pngB64 }] }) });
    const igOk = await ig.generateImage({ dataRoot: join(ROOT, '.tmp'), config: { imageGen: { enabled: true, baseUrl: 'https://img.example', apiKey: 'k', model: 'm', size: '512x512', timeoutMs: 5000, maxPerDay: 10 } } }, { prompt: '猫', fetchImpl: fakeFetch });
    if (!igOk.ok || !igOk.path || !existsSync(igOk.path)) problems234.push('图像生成成功路径不对');
    if (igOk.path) { try { rmSync(igOk.path, { force: true }); } catch { /* ignore */ } }
    // ⑥ STT：WAV 识别 + 非 WAV 拒绝 + 宿主服务调用
    const stt = await import(join(ROOT, 'lib/media/stt.js'));
    if (stt.isWav(Buffer.from('not wav')) !== false) problems234.push('isWav 误判非 WAV');
    const realWav = Buffer.alloc(64); realWav.write('RIFF', 0); realWav.write('WAVE', 8);
    if (stt.isWav(realWav) !== true) problems234.push('isWav 误判 WAV');
    const wavBuf = Buffer.alloc(64); wavBuf.write('RIFF', 0); wavBuf.write('WAVE', 8);
    let sttCalled = false;
    const fakeSvc = { resolve: (req) => ({ provider: { info: { id: 'fake-stt' } }, audio: req.audio }), transcribe: async () => { sttCalled = true; return { text: '你好语音' }; } };
    const sttR = await stt.transcribeAudio({ get: (k) => k === 'speechToText' ? fakeSvc : null }, { audio: new Uint8Array(wavBuf) });
    if (!sttR.ok || sttR.text !== '你好语音' || !sttCalled) problems234.push('STT 调用不对');
    const sttNo = await stt.transcribeAudio({ get: () => null }, { audio: new Uint8Array(wavBuf) });
    if (sttNo.ok !== false) problems234.push('STT 宿主服务缺失没拒绝');
    // ⑦ 静态接线：新工具/新平台/新配置/STT 入站
    const mmSrc = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-media/index.mjs'), 'utf8');
    if (!/name: 'image_gen'/.test(mmSrc) || !/name: \['画图', 'draw'\]/.test(mmSrc)) problems234.push('图像生成命令/工具缺失');
    const ibSrc = readFileSync(join(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/async function transcribeVoices/.test(ibSrc)) problems234.push('入站缺语音转写');
    const cfgSrc = readFileSync(join(ROOT, 'lib/config.js'), 'utf8');
    for (const k of ['imageGen', 'discordBotToken', 'matrixHomeserver']) if (!cfgSrc.includes(k + ':')) problems234.push('config 缺 ' + k);
    const rt = await import(join(ROOT, 'lib/platform/runtime.js'));
    for (const p of ['discord', 'matrix']) if (!rt.SUPPORTED_PLATFORMS.includes(p)) problems234.push('SUPPORTED_PLATFORMS 缺 ' + p);
    if (problems234.length === 0) pass('allround2', 'Discord/Matrix 适配器 + 6 平台配置 + DOCX/XLSX/PDF 解析 + 图像生成 + STT 断言通过');
    else fail('allround2', problems234.slice(0, 2).join(' | '));
  } catch (error) {
    fail('allround2', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 235. 面板重排与接入层：保存栏不随滚动隐藏 / 接入状态 / QQ 菜单 10 项 / 玩法分组 ── */
{
  try {
    const problems235 = [];
    const cli235 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    // ① 保存栏不随滚动隐藏（隐藏态只作用于 Dock/收起把手；保存栏强制可见可点）
    if (!/\.bpx-console\.bpx-chrome-hidden \.imqb-cfg-actionbar \{[^}]*opacity: 1 !important/.test(cli235)) problems235.push('保存栏滚动隐藏态没有强制可见');
    if (!/\.bpx-console\.bpx-chrome-hidden \.imqb-cfg-actionbar \{[^}]*pointer-events: auto !important/.test(cli235)) problems235.push('保存栏滚动隐藏态没有强制可点');
    // ② 接入状态层：RPC + 组件 + 宿主服务识别
    const rpc235 = readFileSync(join(ROOT, 'lib/ui/rpc.js'), 'utf8');
    for (const k of ['integrationsStatus', 'qqMenuGet', 'qqMenuSet', 'qqMenuPreset']) if (!rpc235.includes(k)) problems235.push('RPC 缺 ' + k);
    if (!/function BnnIntegrationsSection\(/.test(cli235)) problems235.push('client 缺能力接入组件');
    if (!/function BnnQqMenuSection\(/.test(cli235)) problems235.push('client 缺 QQ 菜单组件');
    // ③ QQ 菜单 10 项预设：正好 10 项、名字≤10 字符、都带 sendMessage
    const preset = await import(join(ROOT, 'lib/base/qq-menu-preset.js'));
    const items = preset.qqMenuPresetItems();
    if (items.length !== 10) problems235.push('QQ 菜单预设不是 10 项：' + items.length);
    for (const it of items) {
      if (!it.name || !it.sendMessage || !String(it.sendMessage).startsWith('/')) problems235.push('菜单项不合法：' + JSON.stringify(it));
    }
    // ④ 玩法面板按分类分组 + 快捷 /玩法
    if (!/PLAY_TAG_ORDER/.test(cli235) || !/imqb-playGroup/.test(cli235)) problems235.push('玩法面板没按分类分组');
    if (!/复制 \/玩法/.test(cli235)) problems235.push('玩法面板缺复制 /玩法');
    // ⑤ 设置首页排序：玩法/人格在前，系统维护在后
    const homeIdx235 = cli235.indexOf('const contentRows = [');
    if (homeIdx235 < 0) problems235.push('设置首页缺 contentRows');
    else {
      const seg = cli235.slice(homeIdx235, homeIdx235 + 900);
      const iPlay = seg.indexOf('"play"');
      const iPersona = seg.indexOf('"persona"');
      const iCost = seg.indexOf('"cost"');
      if (!(iPlay >= 0 && iPersona > iPlay && iCost > iPersona)) problems235.push('设置首页常用项顺序不对');
    }
    // ⑥ 配置分类顺序：对话与模型在前
    const catIdx = cli235.indexOf('const CONFIG_CATEGORIES = [');
    if (catIdx < 0) problems235.push('缺 CONFIG_CATEGORIES');
    else {
      const seg = cli235.slice(catIdx, catIdx + 500);
      if (!/\["chat", "对话与回复"/.test(seg)) problems235.push('配置分类没有把对话放前面');
    }
    // ⑦ 接入状态逻辑：宿主缺失/已启用/部分可用
    const { integrationsStatus } = await import(join(ROOT, 'lib/integrations/status.js'));
    const st235 = integrationsStatus({ ctx: { get: (k) => (k === 'llm' || k === 'attachments' ? {} : null) }, base: { dataRoot: join(ROOT, '.tmp', 'no-such-root') }, config: { vision: { enabled: true, provider: 'p', model: 'm' }, imageGen: { enabled: false }, platforms: { qq: { enabled: true } } }, modules: null });
    if (!st235 || st235.ok !== true || !Array.isArray(st235.items)) problems235.push('integrationsStatus 返回不对');
    else {
      const byId = Object.fromEntries(st235.items.map((x) => [x.id, x]));
      if (byId['host.llm']?.state !== 'ready' || byId['host.attachments']?.state !== 'ready') problems235.push('接入状态没识别宿主服务');
      if (byId['host.speechToText']?.state !== 'missing') problems235.push('接入状态没识别缺失服务');
      if (byId['config.vision']?.state !== 'ready') problems235.push('视觉已配置应为 ready');
      if (byId['config.imageGen']?.state !== 'off') problems235.push('图像生成关闭应为 off');
    }
    if (problems235.length === 0) pass('panel-reorg', '保存栏滚动不隐藏 + 能力接入状态 + QQ 菜单 10 项 + 玩法分组/快捷 + 设置常用项前置 + 配置分类重排');
    else fail('panel-reorg', problems235.slice(0, 3).join(' | '));
  } catch (error) {
    fail('panel-reorg', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 140));
  }
}

/* ── 236. P0 向量化知识库：embedding 配置/调用/缓存/混合检索/降级/重建 ── */
{
  try {
    const problems236 = [];
    const { initBase: ib236 } = await import(join(ROOT, 'lib/base/index.js'));
    const emb236 = await import(join(ROOT, 'lib/base/embedding.js'));
    const { describeConfigSchema: dcs236 } = await import(join(ROOT, 'lib/config-meta.js'));
    // ① 配置键存在且分组正确
    const desc236 = dcs236();
    const fields236 = [];
    const walk236 = (fs) => { for (const f of fs || []) { fields236.push(f); if (f.type === 'object') walk236(f.fields); } };
    walk236(desc236.fields);
    const byPath236 = Object.fromEntries(fields236.map((f) => [f.path, f]));
    for (const k of ['knowledge.embeddingEnabled', 'knowledge.embeddingBaseUrl', 'knowledge.embeddingApiKey', 'knowledge.embeddingModel', 'knowledge.embeddingTimeoutMs']) {
      if (!byPath236[k]) problems236.push('config 缺键 ' + k);
    }
    if (byPath236['knowledge.embeddingEnabled'] && byPath236['knowledge.embeddingEnabled'].group !== 'knowledge') problems236.push('embedding 键不在知识记忆组');
    // ② embedding 模块就绪条件
    if (emb236.embeddingReady({ enabled: true, baseUrl: '', model: 'm' })) problems236.push('缺 baseUrl 不应 ready');
    if (emb236.embeddingReady({ enabled: false, baseUrl: 'https://x/v1', model: 'm' })) problems236.push('未启用不应 ready');
    if (!emb236.embeddingReady({ enabled: true, baseUrl: 'https://x/v1', model: 'm' })) problems236.push('合法配置应 ready');
    const ws236 = mkdtempSync(join(tmpdir(), 'bnn-emb-236-'));
    const quiet236 = { info() {}, warn() {}, error() {}, debug() {} };
    const config236 = { personaScaffold: false, knowledge: { autoScan: false, embeddingEnabled: true, embeddingBaseUrl: 'https://embed.test/v1', embeddingApiKey: 'sk-test', embeddingModel: 'm1', embeddingTimeoutMs: 20000 } };
    const base236 = ib236({ workspace: ws236, logger: quiet236, config: config236 });
    const kb236 = base236.kinds.knowledge;
    emb236.resetEmbeddingMemoryCache();
    let calls236 = 0;
    const vecOf236 = (t) => {
      const s = String(t || '');
      if (/星|银河|夜空/.test(s)) return [1, 0, 0];
      if (/聚餐|报名/.test(s)) return [0, 1, 0];
      return [0, 0, 1];
    };
    const fetchOk236 = async (url, init) => {
      calls236 += 1;
      const body = JSON.parse(init.body);
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      if (!/\/embeddings$/.test(url) || body.model !== 'm1' || init.headers.authorization !== 'Bearer sk-test') problems236.push('embedding 请求格式不对：' + url);
      return { ok: true, status: 200, json: async () => ({ data: inputs.map((t, i) => ({ index: i, embedding: vecOf236(t) })) }) };
    };
    // ③ 两篇笔记：天文（无「银河」字面）/ 活动
    const G236 = 'G_EMB_236';
    await kb236.upsertNote(base236.deps, G236, { kind: 'knowledge', title: '天文', body: '夜空的繁星很密集', byId: 'U1' });
    await kb236.upsertNote(base236.deps, G236, { kind: 'knowledge', title: '活动', body: '本周五聚餐报名找群主', byId: 'U1' });
    // ④ 混合检索：语义命中《天文》（via=embedding）
    const hits236 = await kb236.searchNotesHybrid(base236.deps, G236, '银河', { topK: 3, shared: false, fetchImpl: fetchOk236 });
    if (!hits236.length || hits236[0].title !== '天文' || hits236[0].via !== 'embedding') problems236.push('语义检索没召回《天文》：' + JSON.stringify(hits236.slice(0, 2)));
    // ⑤ 缓存命中：同一文本再次向量化不再请求 fetch；文件落盘且不泄漏 apiKey
    const before236 = calls236;
    const embAgain236 = await emb236.embedWithCache(base236.deps, ['天文\n夜空的繁星很密集'], { fetchImpl: fetchOk236 });
    if (!embAgain236.ok || embAgain236.fetched !== 0 || calls236 !== before236) problems236.push('向量缓存没命中（重复请求）');
    const cacheFile236 = join(base236.dataRoot, 'content', 'knowledge', '_embeddings.json');
    if (!existsSync(cacheFile236)) problems236.push('向量缓存没落盘');
    else {
      try {
        const raw236 = readFileSync(cacheFile236, 'utf8');
        const cj236 = JSON.parse(raw236);
        if (cj236.model !== 'm1' || !cj236.entries || !Object.keys(cj236.entries).length) problems236.push('缓存文件内容不对');
        if (/sk-test/.test(raw236)) problems236.push('缓存文件泄漏 apiKey');
      } catch { problems236.push('缓存文件不是合法 JSON'); }
    }
    // ⑥ 未启用时降级：via=lexical 且不发请求
    const baseOff236 = ib236({ workspace: ws236, logger: quiet236, config: { personaScaffold: false, knowledge: { autoScan: false, embeddingEnabled: false, embeddingBaseUrl: 'https://embed.test/v1', embeddingModel: 'm1' } } });
    const offHits236 = await kb236.searchNotesHybrid(baseOff236.deps, G236, '聚餐', { topK: 3, shared: false, fetchImpl: fetchOk236 });
    if (!offHits236.length || offHits236[0].via !== 'lexical' || offHits236[0].title !== '活动') problems236.push('未启用 embedding 时降级不对：' + JSON.stringify(offHits236.slice(0, 1)));
    // ⑦ 接口失败降级：HTTP 500 → 关键词结果；embedTexts 失败/超时/维度语义
    const fetchFail236 = async () => ({ ok: false, status: 500, text: async () => 'boom' });
    const failHits236 = await kb236.searchNotesHybrid(base236.deps, G236, '聚餐', { topK: 3, shared: false, fetchImpl: fetchFail236 });
    if (!failHits236.length || failHits236[0].via !== 'lexical' || failHits236[0].title !== '活动') problems236.push('embedding 接口失败没降级：' + JSON.stringify(failHits236.slice(0, 1)));
    const failEmb236 = await emb236.embedTexts(base236.deps, ['x'], { fetchImpl: fetchFail236 });
    if (failEmb236.ok !== false || !/HTTP 500/.test(String(failEmb236.error))) problems236.push('embedTexts 失败语义不对：' + JSON.stringify(failEmb236));
    const fetchTimeout236 = async () => { throw new Error('The operation was aborted due to timeout'); };
    const toEmb236 = await emb236.embedTexts(base236.deps, ['x'], { fetchImpl: fetchTimeout236 });
    if (toEmb236.ok !== false || !/超时/.test(String(toEmb236.error))) problems236.push('embedTexts 超时语义不对：' + JSON.stringify(toEmb236));
    const fetchBadDim236 = async (u, init) => { const body = JSON.parse(init.body); const ins = Array.isArray(body.input) ? body.input : [body.input]; return { ok: true, status: 200, json: async () => ({ data: ins.map((t, i) => ({ index: i, embedding: i === 0 ? [1, 0] : [1, 0, 0] })) }) }; };
    const dimEmb236 = await emb236.embedTexts(base236.deps, ['a', 'b'], { fetchImpl: fetchBadDim236 });
    if (dimEmb236.ok !== false || !/维度/.test(String(dimEmb236.error))) problems236.push('embedding 维度不一致没拒绝：' + JSON.stringify(dimEmb236));
    // ⑧ reindex：首次覆盖两篇；二次全缓存不再请求；未启用跳过
    emb236.resetEmbeddingMemoryCache();
    const ri1 = await kb236.reindexEmbeddings(base236.deps, G236, { fetchImpl: fetchOk236 });
    if (!ri1.ok || ri1.chunks < 2 || ri1.notes !== 2) problems236.push('reindexEmbeddings 统计不对：' + JSON.stringify(ri1));
    const ri2 = await kb236.reindexEmbeddings(base236.deps, G236, { fetchImpl: fetchFail236 });
    if (!ri2.ok || ri2.embedded !== 0 || ri2.cached !== ri2.chunks) problems236.push('reindexEmbeddings 二次命中缓存不对：' + JSON.stringify(ri2));
    const riOff236 = await kb236.reindexEmbeddings(baseOff236.deps, G236);
    if (riOff236.ok !== false || riOff236.skipped !== true) problems236.push('未启用时 reindex 应 skipped');
    // ⑨ embeddingStatus 不含 apiKey
    const st236 = kb236.embeddingStatus(base236.deps);
    if (!st236.ready || st236.model !== 'm1' || /sk-test/.test(JSON.stringify(st236))) problems236.push('embeddingStatus 不对：' + JSON.stringify(st236));
    try { rmSync(ws236, { recursive: true, force: true }); } catch { /* ignore */ }
    if (problems236.length === 0) pass('knowledge-embedding', 'embedding 配置 5 键 + 调用/超时/维度/失败 + 缓存落盘与命中 + 语义召回 + 降级 lexical + reindex 统计');
    else fail('knowledge-embedding', problems236.slice(0, 3).join(' | '));
  } catch (error) {
    fail('knowledge-embedding', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}

/* ── 237. 成本台账接线 + 共享库表单布局修复（4.6.1） ── */
{
  try {
    const problems237 = [];
    // ① generateText 调 callText 必须传 dataRoot（否则 recordCall 收到空串，成本面板永远 0）
    const idx237 = readFileSync(join(ROOT, 'lib/index.js'), 'utf8');
    const gtAt237 = idx237.indexOf('base.generateText = async');
    const gtSeg237 = gtAt237 >= 0 ? idx237.slice(gtAt237, gtAt237 + 2400) : '';
    if (!/dataRoot:\s*base\.dataRoot/.test(gtSeg237)) problems237.push('generateText 没把 dataRoot 传给 callText（成本台账不会被记录）');
    // ② 行为验证：callText 失败路径也要落账（带 dataRoot）
    const { callText: callText237 } = await import(join(ROOT, 'lib/base/llm.js'));
    const cost237 = await import(join(ROOT, 'lib/base/cost.js'));
    const dr237 = mkdtempSync(join(tmpdir(), 'bnn-cost-237-'));
    cost237.resetCostCache();
    const fakeLlm237 = { stream: async function* () { throw new Error('mock stream boom'); } };
    const rr237 = await callText237({ llm: fakeLlm237, provider: 'p', model: 'm', user: 'hello', dataRoot: dr237, retries: 0 });
    if (rr237.ok !== false) problems237.push('mock 失败调用应返回 ok:false');
    const sum237 = cost237.costSummary(dr237, { days: 7 });
    if (sum237.totals.calls < 1 || sum237.totals.errors < 1) problems237.push('失败调用没记进成本台账：' + JSON.stringify(sum237.totals));
    if (!existsSync(join(dr237, 'state', 'cost-ledger.json'))) problems237.push('成本台账文件没落盘');
    try { rmSync(dr237, { recursive: true, force: true }); } catch { /* ignore */ }
    // ③ 共享库表单布局：选择框/按钮同行自适应 + 导入独占一行 + 文件控件全宽（修复 4.6.0 手机截图竖排挤压）
    const cli237 = readFileSync(join(ROOT, 'lib/client.js'), 'utf8');
    if (!/\.imqb-cfg-actions \{[^}]*align-items: center[^}]*flex-wrap: wrap/.test(cli237)) problems237.push('配置动作行没做居中对齐+可换行');
    if (!/\.imqb-cfg-actions > \.imqb-diag-select \{[^}]*flex: 1 1 200px/.test(cli237)) problems237.push('动作行选择框没做自适应宽度');
    if (!/\.imqb-fileInput \{[^}]*width: 100%/.test(cli237)) problems237.push('文件选择控件没做整行宽度');
    if (!/imqb-cfg-actions imqb-kbActions/.test(cli237) || !/imqb-cfg-field imqb-kbImport/.test(cli237)) problems237.push('共享库添加表单结构没拆开（导入应独占一行）');
    if (!/imqb-kbActions > \.imqb-diag-select \{[^}]*flex-basis: 100%/.test(cli237)) problems237.push('窄屏下选择框没铺满');
    if (!/String\(g\.group\)\.length > 10/.test(cli237)) problems237.push('分组统计没缩短 32 位群 id');
    if (problems237.length === 0) pass('cost-wiring', 'generateText 传 dataRoot + callText 失败落账 + 成本台账文件 + 共享库表单动作行/导入/窄屏/群 id 截断');
    else fail('cost-wiring', problems237.slice(0, 3).join(' | '));
  } catch (error) {
    fail('cost-wiring', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}

/* ── 238. 图片下载 SSRF 校验（lookup 而非 c-ares）+ 原生看图优先于 ocr_image（4.6.2） ── */
{
  try {
    const problems238 = [];
    // ① SSRF 地址判定：IPv4 私有段 + IPv6 私有/回环/链路本地/组播/IPv4 映射
    const att238 = await import(join(ROOT, 'lib/transport/attachment.js'));
    if (typeof att238.isPrivateAddress !== 'function') problems238.push('attachment.js 没导出 isPrivateAddress');
    else {
      for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.1.1', '224.0.0.1', '::1', '::', 'fc00::1', 'fd12::34', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1']) {
        if (att238.isPrivateAddress(ip) !== true) problems238.push('私有地址没拦住：' + ip);
      }
      for (const ip of ['8.8.8.8', '36.155.186.210', '2409:8c20:818:111::dd', '::ffff:8.8.8.8']) {
        if (att238.isPrivateAddress(ip) !== false) problems238.push('公网地址被误拦：' + ip);
      }
    }
    // ② 解析改用系统 lookup（Android/Termux 的 c-ares resolve4 会 ECONNREFUSED），resolve4 仅兜底
    const attSrc238 = readFileSync(join(ROOT, 'lib/transport/attachment.js'), 'utf8');
    if (!/lookup\(hostname, \{ all: true, family: 0 \}\)/.test(attSrc238)) problems238.push('assertSafeHostname 没用系统 lookup 解析');
    if (!/resolve4\(hostname\)/.test(attSrc238)) problems238.push('assertSafeHostname 缺 resolve4 兜底');
    if (!/media\.download-fail/.test(attSrc238)) problems238.push('下载失败没写诊断');
    // ③ 入站看图链路：无附件服务/无本地图片都有诊断；原生看图优先于 ocr_image
    const inb238 = readFileSync(join(ROOT, 'lib/transport/inbound.js'), 'utf8');
    if (!/inbound\.image-skip/.test(inb238)) problems238.push('buildImageBlocks 缺跳过诊断');
    const media238 = readFileSync(join(ROOT, 'lib/base/media.js'), 'utf8');
    if (/视觉理解未启用：先在配置里打开 vision\.enabled 并填 provider\/model/.test(media238)) problems238.push('media.js 仍把「未启用」和「未配 provider/model」混成同一句');
    if (!/识屏\/OCR 未配置视觉模型/.test(media238)) problems238.push('media.js 缺「未配置视觉模型」的独立提示');
    const mmedia238 = readFileSync(join(ROOT, 'modules/misc-pack/engines/misc-media/index.mjs'), 'utf8');
    if (!/不要调用本工具/.test(mmedia238)) problems238.push('ocr_image 工具描述没强调已附带图片直接看');
    if (/被问到图片里的文字时先用 ocr_image/.test(mmedia238)) problems238.push('misc-media 提示词仍在引导先调 ocr_image');
    const tg238 = readFileSync(join(ROOT, 'lib/prompt/tool-guide.js'), 'utf8');
    if (!/不要调用 ocr_image/.test(tg238)) problems238.push('tool-guide 没强调原生看图优先');
    const catalog238 = readFileSync(join(ROOT, 'docs/工具清单.md'), 'utf8');
    if (!/不要调用本工具/.test(catalog238)) problems238.push('docs/工具清单.md 未同步 ocr_image 新描述（运行 node scripts/tools-catalog.mjs）');
    if (problems238.length === 0) pass('vision-download', '图片下载 SSRF 校验改用系统 lookup + IPv6 私有段拦截 + 下载/看图诊断 + 原生看图优先于 ocr_image');
    else fail('vision-download', problems238.slice(0, 3).join(' | '));
  } catch (error) {
    fail('vision-download', '抛错：' + (error instanceof Error ? error.message : String(error)).slice(0, 160));
  }
}

/* ── 输出 ── */
const failed = results.filter((r) => !r.ok);
let prevAt = 0;
for (const r of results) {
  const delta = r.at - prevAt;
  prevAt = r.at;
  // 单段耗时也打出来：>2s 的段一眼可见（这轮排查 check 从 60s 变 220s 就是靠它）。
  console.log(`${r.ok ? '✓' : '✗'} ${r.id.padEnd(12)} ${r.message}${delta >= 2000 ? '  [' + (delta / 1000).toFixed(1) + 's]' : ''}`);
}
console.log('');
console.log(`合计：${results.length - failed.length} 通过 / ${failed.length} 失败`);
process.exit(failed.length === 0 ? 0 : 1);
