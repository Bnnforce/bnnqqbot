#!/usr/bin/env node
/**
 * push-snapshot — 把当前工作树推成 GitHub 仓库快照（增量 blob 上传）
 *
 * 从 ship.mjs 抽出来：发版时 GitHub Release 或网络偶发超时后，可以单独重跑这一步，
 * 不必重打包/重发 npm。token 从 ~/.git-credentials 读，不落日志。
 *
 *   node scripts/push-snapshot.mjs
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const owner = 'Bnnforce';
const name = 'bnnqqbot';
const cred = readFileSync(join(homedir(), '.git-credentials'), 'utf8').split(/\r?\n/).find((x) => x.includes('github.com'));
if (!cred) {
    console.error('✗ 找不到 ~/.git-credentials 里的 github token');
    process.exit(1);
}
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
const commitMsg = git('log', '-1', '--pretty=%B').trim() || 'snapshot';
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
console.log('快照已推送：' + commit.sha.slice(0, 10) + '（变更 ' + changed.length + ' / 删除 ' + deleted.length + '）');
