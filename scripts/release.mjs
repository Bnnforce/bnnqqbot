#!/usr/bin/env node
/**
 * GitHub Release 发布脚本。
 *
 * 为一个版本创建 Release 并上传 dist 里的 tgz 附件。
 * 幂等：已存在同名 release 则跳过（不覆盖）。
 *
 * 用法：
 *   node scripts/release.mjs 2.3.12          # 发布单个版本
 *   node scripts/release.mjs --all           # 发布所有 dist 里有的版本
 *
 * 依赖：~/.git-credentials 里的 GitHub token（格式 https://<user>:<token>@github.com）
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setDefaultResultOrder } from 'node:dns';

// 本机网络下 Node 默认（IPv6 优先）连 uploads.github.com 会 ConnectTimeout，而 curl 正常；
// 发布附件上传统一走 IPv4，避免假性网络失败。
setDefaultResultOrder('ipv4first');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const REPO = process.env.GH_REPO || 'Bnnforce/bnnqqbot';

/** 从 ~/.git-credentials 取 token。
 *  ⚠️ 必须从行首匹配 https://<user>:<token>@github.com ——
 *  用 /:([^@]+)@/ 会匹配到 "//x-access-token:<token>"（57 字符，401）。 */
function readToken() {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  const p = process.env.HOME + '/.git-credentials';
  const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
  for (const line of lines) {
    const m = /^https:\/\/[^:]+:([^@]+)@github\.com$/.exec(line.trim());
    if (m) return m[1];
  }
  throw new Error('读不到 GitHub token（~/.git-credentials）');
}

const TOKEN = readToken();
const API = 'https://api.github.com/repos/' + REPO;

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: 'token ' + TOKEN,
      Accept: 'application/vnd.github+json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      'User-Agent': 'bnnqqbot-release',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

/** 语义化版本比较（只比 x.y.z，忽略预发布后缀）。 */
function cmpVer(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const x = Number(pa[i]) || 0;
    const y = Number(pb[i]) || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 解析 CHANGELOG 的全部版本段落（按文件顺序，新版本在前）。 */
function changelogSections() {
  try {
    const cl = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
    const heads = [];
    const re = /^#{2,3}\s*(\d+\.\d+\.\d+)[^\n]*$/gm;
    let m;
    while ((m = re.exec(cl))) heads.push({ version: m[1], start: m.index });
    return heads.map((h, i) => ({
      version: h.version,
      text: cl.slice(h.start, i + 1 < heads.length ? heads[i + 1].start : cl.length).trim(),
    }));
  } catch { return []; }
}

/**
 * 取「上一已发布版本 → 本次版本」之间的全部更新（不含上一版本本身）。
 *
 * 发布说明不能只写最后一条改动：中间没单独发版的版本段落要一起带出去。
 * 版本区间内的段落按 CHANGELOG 原顺序拼接；找不到任何段落时退回简版。
 *
 * @param {string} version 本次版本
 * @param {string} [prev] 上一已发布版本（空 = 不限下界）
 * @returns {string}
 */
function changelogOf(version, prev) {
  const sections = changelogSections();
  const picked = sections.filter((s) => cmpVer(s.version, version) <= 0 && (!prev || cmpVer(s.version, prev) > 0));
  if (picked.length === 0) return 'Release ' + version;
  return picked.map((s) => s.text).join('\n\n');
}

/** 查 GitHub 上比 version 小的最新已发布版本（查不到返回空串，退回单版本说明）。 */
async function latestReleasedBefore(version) {
  const r = await api('GET', '/releases?per_page=100');
  if (r.status !== 200 || !Array.isArray(r.json)) return '';
  let best = '';
  for (const rel of r.json) {
    const tag = String(rel?.tag_name || '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(tag)) continue;
    if (cmpVer(tag, version) < 0 && (!best || cmpVer(tag, best) > 0)) best = tag;
  }
  return best;
}

/** 上传 tgz 附件。 */
async function uploadAsset(releaseId, version) {
  const tgz = join(DIST, 'dsh-bnnqqbot-' + version + '.tgz');
  if (!existsSync(tgz)) { console.log('  · 无 tgz，跳过附件'); return; }
  const buf = readFileSync(tgz);
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const up = await fetch('https://uploads.github.com/repos/' + REPO + '/releases/' + releaseId +
        '/assets?name=dsh-bnnqqbot-' + version + '.tgz', {
        method: 'POST',
        headers: {
          Authorization: 'token ' + TOKEN,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/gzip',
          'User-Agent': 'bnnqqbot-release',
        },
        body: buf,
      });
      if (up.status === 201) { console.log('  ✓ 附件', version + '.tgz', (buf.length / 1024).toFixed(0) + 'KB'); return; }
      lastError = new Error('附件上传失败 ' + up.status + ' ' + (await up.text()).slice(0, 120));
    } catch (error) {
      lastError = error;
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1500));
  }
  throw lastError || new Error('附件上传失败');
}

async function releaseVersion(version) {
  const tag = 'v' + version;
  const existing = await api('GET', '/releases/tags/' + tag);
  if (existing.status === 200) {
    const hasAsset = Array.isArray(existing.json?.assets) && existing.json.assets.some((a) => String(a.name || '').endsWith('.tgz'));
    if (hasAsset) { console.log('skip（已存在）', tag); return; }
    // 之前创建成功但附件上传失败（网络超时）：补传，不要当成「已完成」跳过
    console.log('补传附件', tag);
    await uploadAsset(existing.json.id, version);
    return;
  }
  // 发布说明 = 「上一已发布版本 → 本次版本」的全部更新（中间未单独发版的段落一起带出）
  const prev = await latestReleasedBefore(version);
  const body = changelogOf(version, prev);
  console.log('  说明区间：' + (prev ? 'v' + prev + ' → ' : '（无上一版本）→ ') + 'v' + version + '（' + body.length + ' 字符）');
  const r = await api('POST', '/releases', {
    tag_name: tag,
    name: 'dsh-bnnqqbot ' + version,
    body,
    draft: false,
    prerelease: false,
  });
  if (r.status !== 201) {
    console.log('✗', tag, '创建失败:', r.status, (r.json?.message || r.text).slice(0, 120));
    return;
  }
  console.log('✓ release', tag, 'id=' + r.json.id);
  await uploadAsset(r.json.id, version);
}

const args = process.argv.slice(2);
if (args.includes('--all')) {
  // 扫 dist 里有的版本（按版本号排序）
  const versions = readdirSync(DIST)
    .map((n) => /^dsh-bnnqqbot-(.+)\.tgz$/.exec(n)?.[1])
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const v of versions) await releaseVersion(v);
} else if (args[0] === '--notes') {
  // 只打印将写进 Release 的说明正文，供发版前核对（不创建、不上传）
  const target = String(args[1] || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+$/.test(target)) {
    console.log('用法: node scripts/release.mjs --notes <version>');
  } else {
    const prev = await latestReleasedBefore(target);
    console.log('上一已发布版本：' + (prev ? 'v' + prev : '（无）'));
    console.log('---- 说明正文 ----');
    console.log(changelogOf(target, prev));
  }
} else if (args[0]) {
  await releaseVersion(args[0].replace(/^v/, ''));
} else {
  console.log('用法: node scripts/release.mjs <version> | --all | --notes <version>');
}
