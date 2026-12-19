#!/usr/bin/env node
/**
 * ship — 一条命令发版（自检 → 打包 → 发布 npm → 提交 → GitHub Release → 推送快照）
 *
 *   node scripts/ship.mjs patch --msg "修复 xxx"
 *   node scripts/ship.mjs 3.5.0 --msg "..." --no-publish   # 只发 GitHub
 *   node scripts/ship.mjs --dry-run patch                 # 只打印步骤
 *
 * 设计：任何一步失败立刻停（不带着坏状态继续发）。版本号只允许语义化；
 * npm 与 GitHub 的失败会原样打印，不吞。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const dryRun = flags.includes('--dry-run');
const noPublish = flags.includes('--no-publish');
const msgIdx = process.argv.indexOf('--msg');
const message = msgIdx >= 0 ? String(process.argv[msgIdx + 1] || '') : '';
const bump = args[0] || '';

const pkgPath = join(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const parseVer = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(String(v || ''));
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' } : null;
};
const current = parseVer(pkg.version);
if (!current) { console.error('ship: 当前 package.json 版本号不合法：' + pkg.version); process.exit(1); }
let next = pkg.version;
if (bump === 'patch') next = current.major + '.' + current.minor + '.' + (current.patch + 1);
else if (bump === 'minor') next = current.major + '.' + (current.minor + 1) + '.0';
else if (bump === 'major') next = (current.major + 1) + '.0.0';
else if (parseVer(bump)) next = bump;
else if (bump) { console.error('ship: 版本参数只能是 patch/minor/major 或 x.y.z，收到：' + bump); process.exit(1); }
if (parseVer(next).pre) { /* 预发布版本照发 */ }

const steps = [];
const run = (label, cmd, cmdArgs, opts = {}) => {
  steps.push(label);
  console.log('▶ ' + label);
  if (dryRun) { console.log('  (dry-run) ' + cmd + ' ' + cmdArgs.join(' ')); return; }
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('✗ 失败：' + label);
    if (opts.quiet) console.error(String(r.stdout || '') + String(r.stderr || ''));
    process.exit(r.status ?? 1);
  }
};

console.log('== ship v' + next + (dryRun ? '（dry-run）' : '') + ' ==');
if (next !== pkg.version) {
  if (!dryRun) {
    pkg.version = next;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  }
  console.log('▶ 版本号 ' + pkg.version + ' → ' + next);
} else {
  console.log('▶ 版本号保持 ' + next);
}

run('同步版本到源码/文档', 'node', ['scripts/version.mjs']);
// 发布前核对 = 自检 + 全部审计 + 生成 docs/发布核对.md（单次执行，避免重复跑 check）
run('发布前核对（含自检）', 'node', ['scripts/release-checklist.mjs']);
run('打包', 'node', ['scripts/pack.mjs']);
// 本机安装的插件目录也要同步，否则「仓库是新的、跑的插件还是旧的」（踩过）
run('同步本机安装', 'node', ['scripts/dev-sync.mjs']);
if (!noPublish) run('发布 npm', 'npm', ['publish', '--access', 'public', '--registry', 'https://registry.npmjs.org/'], { quiet: true });
run('提交', 'git', ['add', '-A']);
const commitMsg = 'v' + next + (message ? '：' + message : '：发版');
run('git commit', 'git', ['commit', '-m', commitMsg]);
run('GitHub Release', 'node', ['scripts/release.mjs', next]);

// 推送 GitHub 快照（增量 blob 上传；token 从 ~/.git-credentials 读，不落日志）
if (dryRun) console.log('▶ 推送 GitHub 快照（dry-run 跳过）');
if (!dryRun) {
  console.log('▶ 推送 GitHub 快照');
  const owner = 'Bnnforce', name = 'bnnqqbot';
  const cred = readFileSync(join(homedir(), '.git-credentials'), 'utf8').split(/\r?\n/).find((x) => x.includes('github.com'));
  if (!cred) { console.error('✗ 找不到 ~/.git-credentials 里的 github token'); process.exit(1); }
  const token = decodeURIComponent(new URL(cred).password);
  const H = { Authorization: 'token ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'bnnqqbot-ship' };
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 }).toString();
  const sha1 = (b) => createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
  const api = async (method, path, body) => {
    const res = await fetch('https://api.github.com' + path, { method, headers: body ? { ...H, 'Content-Type': 'application/json' } : H, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!res.ok) throw new Error(method + ' ' + path + ' ' + res.status + ' ' + text.slice(0, 200));
    return JSON.parse(text);
  };
  const ref = await api('GET', '/repos/' + owner + '/' + name + '/git/ref/heads/main');
  const parent = ref.object.sha;
  const parentCommit = await api('GET', '/repos/' + owner + '/' + name + '/git/commits/' + parent);
  const tree = await api('GET', '/repos/' + owner + '/' + name + '/git/trees/' + parentCommit.tree.sha + '?recursive=1');
  const remote = new Map((tree.tree || []).filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]));
  const files = git('ls-files', '-z').split('\0').filter(Boolean);
  const changed = [];
  const local = new Set();
  for (const f of files) {
    const buf = readFileSync(join(ROOT, f));
    const sha = sha1(buf);
    local.add(f);
    if (remote.get(f) !== sha) changed.push({ path: f, buf, sha });
  }
  const deleted = [...remote.keys()].filter((p) => !local.has(p));
  for (const c of changed) await api('POST', '/repos/' + owner + '/' + name + '/git/blobs', { content: c.buf.toString('base64'), encoding: 'base64' });
  const entries = [
    ...changed.map((c) => ({ path: c.path, mode: '100644', type: 'blob', sha: c.sha })),
    ...deleted.map((p) => ({ path: p, mode: '100644', type: 'blob', sha: null })),
  ];
  const newTree = await api('POST', '/repos/' + owner + '/' + name + '/git/trees', { base_tree: parentCommit.tree.sha, tree: entries });
  const commit = await api('POST', '/repos/' + owner + '/' + name + '/git/commits', { message: commitMsg, tree: newTree.sha, parents: [parent] });
  await api('PATCH', '/repos/' + owner + '/' + name + '/git/refs/heads/main', { sha: commit.sha });
  console.log('  快照已推送：' + commit.sha.slice(0, 10) + '（变更 ' + changed.length + ' / 删除 ' + deleted.length + '）');
}

console.log('');
console.log('✓ ship 完成：v' + next + (dryRun ? '（dry-run，未执行任何变更）' : ''));
