/**
 * kinds/knowledge.js — 统一知识记忆库（Memory + Knowledge Base）
 *
 * 2026-12 合并：原来是两套存储 —— 群记忆（content/memory 的 Markdown 追加卡）和
 * 知识库（模块私有 kb.json + 分块）。现在统一成一套「笔记」：
 *
 *   content/knowledge/<group>/<id>.md   Markdown + YAML frontmatter（人可读、可 git、可导出）
 *   content/knowledge/<group>/_index.jsonl   元数据索引（检索只读它，命中再读正文）
 *
 * frontmatter 字段：
 *   id / group / kind(memory|knowledge) / title / tags / by / byId / at / updatedAt / source
 *
 * 检索：CJK 二元分词 + BM25（标题/标签加权），不依赖第三方库。
 *
 * @module dsh-bnnbot/data/kinds/knowledge
 */

import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, existsSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readDir } from '../registry.js';
import { writeTextAtomic } from '../io/write.js';
import { withLock } from '../io/lock.js';
import { assertId } from '../valid.js';
import { embeddingConfigOf, embeddingReady, embedWithCache, embeddingCacheCount, loadEmbeddingCache, textHash } from '../embedding.js';

export const GLOBAL_GROUP = 'global';
const MAX_BODY = 200_000;
const MAX_TITLE = 80;
const MAX_TAGS = 12;
const MAX_NOTES_PER_GROUP = 2000;
const INDEX_FILE = '_index.jsonl';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// ── 读缓存（性能）：索引解析按文件 mtime+size 缓存；检索分块/词频/向量按目录签名缓存 ──
// 所有写入（upsertNote / deleteNote / appendMemory）都会更新 _index.jsonl 或清缓存，
// 外部直接改 .md 的情况由目录/索引 mtime 变化触发失效。
const indexCache = new Map(); // indexPath -> { sig, notes }
const docsCache = new Map(); // group -> { sig, docs }
const MAX_CACHE_GROUPS = 64;

/** 目录签名：目录 mtime + 索引 mtime/size + md 文件数（任何受管写入都会变） */
function dirSignature(dir, indexPath) {
  let d = 0, i = 0, n = 0;
  try { d = statSync(dir).mtimeMs; } catch { /* ignore */ }
  try { const st = statSync(indexPath); i = st.mtimeMs; n = st.size; } catch { /* ignore */ }
  return d + ':' + i + ':' + n;
}

/** 清检索缓存（gid 省略清全部） */
export function invalidateKnowledgeCache(gid) {
  if (gid === undefined) { docsCache.clear(); return; }
  const g = groupKey(gid);
  docsCache.delete(g);
}

/** 生成笔记 id（时间 + 随机后缀，避免同毫秒撞车） */
export function newNoteId() {
  return 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** group 归一：空/无 → global；非法 id 拒绝（防路径穿越） */
export function groupKey(gid) {
  const g = String(gid ?? '').trim();
  return g === '' ? GLOBAL_GROUP : assertId(g, 'group_id');
}

/** 笔记 id 校验 */
export function assertNoteId(id) {
  const s = String(id ?? '').trim();
  if (!ID_RE.test(s)) throw new Error('非法笔记 id：' + String(id).slice(0, 32));
  return s;
}

/** 库根目录 */
export function knowledgeRoot(deps) {
  return readDir(deps, 'knowledge');
}

/** 某群的目录（不创建） */
export function noteDir(deps, gid) {
  return join(knowledgeRoot(deps), groupKey(gid));
}

function ensureGroupDir(deps, gid) {
  const dir = noteDir(deps, gid);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 解析 frontmatter（只支持简单 key: value 与 [a, b] 数组；不做 YAML 全量） */
export function parseNote(text) {
  const raw = String(text ?? '');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  const meta = {};
  let body = raw;
  if (m) {
    body = raw.slice(m[0].length);
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(line);
      if (!kv) continue;
      const key = kv[1];
      const val = kv[2].trim();
      if (val === '') { meta[key] = ''; continue; }
      if (val.startsWith('[') && val.endsWith(']')) {
        meta[key] = val.slice(1, -1).split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
        continue;
      }
      meta[key] = val.replace(/^['"]|['"]$/g, '');
    }
  }
  return { meta, body: body.replace(/^\r?\n/, '') };
}

/** 序列化（值里出现换行/冒号的标题要压平，避免破坏 frontmatter） */
export function serializeNote(meta, body) {
  const one = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const lines = ['---'];
  for (const key of ['id', 'group', 'kind', 'title', 'tags', 'by', 'byId', 'at', 'updatedAt', 'source']) {
    const v = meta[key];
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) {
      const arr = v.map((x) => one(x).replace(/,/g, ' ')).filter(Boolean).slice(0, MAX_TAGS);
      lines.push(key + ': [' + arr.join(', ') + ']');
    } else {
      lines.push(key + ': ' + one(v).replace(/,/g, ' '));
    }
  }
  lines.push('---', '');
  return lines.join('\n') + String(body ?? '').replace(/^\s*\n+/, '');
}

/** 把正文切成检索块（按段落，合并到 ~500 字一块） */
function chunkBody(body, size = 500) {
  const paras = String(body ?? '').split(/\n{2,}/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  let buf = '';
  for (const p of paras) {
    if (buf && buf.length + p.length + 1 > size) { out.push(buf); buf = p; }
    else buf = buf ? buf + '\n' + p : p;
  }
  if (buf) out.push(buf);
  return out.length ? out : [''];
}

/** 从磁盘扫一遍某群的所有笔记（索引重建/缺失时用） */
export function scanNotes(deps, gid) {
  const dir = noteDir(deps, gid);
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    let raw = '';
    try { raw = readFileSync(join(dir, name), 'utf8'); } catch { continue; }
    const { meta, body } = parseNote(raw);
    const id = String(meta.id || name.replace(/\.md$/, ''));
    if (!ID_RE.test(id)) continue;
    out.push({
      id,
      group: String(meta.group || groupKey(gid)),
      kind: String(meta.kind || 'knowledge'),
      title: String(meta.title || '未命名').slice(0, MAX_TITLE),
      tags: Array.isArray(meta.tags) ? meta.tags.slice(0, MAX_TAGS) : [],
      by: String(meta.by || ''),
      byId: String(meta.byId || ''),
      at: String(meta.at || ''),
      updatedAt: String(meta.updatedAt || meta.at || ''),
      source: String(meta.source || ''),
      chars: body.length,
      body,
    });
  }
  return out;
}

/** 写索引（原子） */
function writeIndex(deps, gid, notes) {
  const dir = ensureGroupDir(deps, gid);
  const seen = new Set();
  const lines = [];
  for (const n of notes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    lines.push(JSON.stringify({
      id: n.id, group: n.group, kind: n.kind, title: n.title, tags: n.tags || [],
      by: n.by || '', byId: n.byId || '', at: n.at || '', updatedAt: n.updatedAt || '', source: n.source || '', chars: Number(n.chars) || 0,
    }));
  }
  writeTextAtomic(join(dir, INDEX_FILE), lines.join('\n') + (lines.length ? '\n' : ''));
}

/** 读索引（缺失/损坏/落后 → 重扫重建） */
export function listNotes(deps, gid) {
  const dir = noteDir(deps, gid);
  if (!existsSync(dir)) return [];
  const ids = readdirSync(dir).filter((f) => f.endsWith('.md'));
  if (ids.length === 0) return [];
  const indexPath = join(dir, INDEX_FILE);
  const sig = dirSignature(dir, indexPath);
  const hit = indexCache.get(indexPath);
  if (hit && hit.sig === sig) return hit.notes;
  let idx = [];
  try {
    if (!existsSync(indexPath)) throw new Error('no-index');
    idx = readFileSync(indexPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x && ID_RE.test(String(x.id)));
  } catch { idx = []; }
  // 索引缺失或与磁盘文件数不一致 → 重扫
  let dirMtime = 0;
  try { dirMtime = statSync(dir).mtimeMs; } catch { /* ignore */ }
  let idxMtime = 0;
  try { idxMtime = statSync(indexPath).mtimeMs; } catch { /* ignore */ }
  let out;
  if (idx.length === 0 || (dirMtime > idxMtime && ids.length !== idx.length)) {
    const scanned = scanNotes(deps, gid).map((n) => ({ ...n, body: undefined }));
    try { writeIndex(deps, gid, scanned); } catch { /* 索引写失败不影响读 */ }
    out = scanned;
  } else {
    out = idx.map((x) => ({ ...x, chars: Number(x.chars) || 0 }));
  }
  if (indexCache.size >= MAX_CACHE_GROUPS) indexCache.clear();
  indexCache.set(indexPath, { sig, notes: out });
  return out;
}

/** 读一篇（带正文） */
export function readNote(deps, gid, id) {
  const nid = assertNoteId(id);
  const file = join(noteDir(deps, gid), nid + '.md');
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  const { meta, body } = parseNote(raw);
  return { id: nid, group: String(meta.group || groupKey(gid)), kind: String(meta.kind || 'knowledge'), title: String(meta.title || '未命名'), tags: Array.isArray(meta.tags) ? meta.tags : [], by: String(meta.by || ''), byId: String(meta.byId || ''), at: String(meta.at || ''), updatedAt: String(meta.updatedAt || meta.at || ''), source: String(meta.source || ''), chars: body.length, body };
}

/**
 * 写/更新一篇笔记。
 * @param {object} deps
 * @param {string} gid
 * @param {{id?:string, kind?:string, title?:string, body:string, tags?:string[], by?:string, byId?:string, source?:string}} note
 */
export async function upsertNote(deps, gid, note) {
  const g = groupKey(gid);
  const id = note && note.id ? assertNoteId(note.id) : newNoteId();
  const dir = ensureGroupDir(deps, g);
  const file = join(dir, id + '.md');
  const now = new Date().toISOString();
  let prev = null;
  try { if (existsSync(file)) prev = readNote(deps, g, id); } catch { /* ignore */ }
  const body = String(note.body ?? '').slice(0, MAX_BODY);
  const meta = {
    id, group: g,
    kind: String(note.kind || (prev && prev.kind) || 'knowledge'),
    title: String(note.title || (prev && prev.title) || '未命名').replace(/\s+/g, ' ').slice(0, MAX_TITLE),
    tags: (Array.isArray(note.tags) ? note.tags : (prev && prev.tags) || []).slice(0, MAX_TAGS),
    by: String(note.by || (prev && prev.by) || ''),
    byId: String(note.byId || (prev && prev.byId) || ''),
    at: String((prev && prev.at) || now),
    updatedAt: now,
    source: String(note.source || (prev && prev.source) || 'manual'),
  };
  await withLock(join(dir, '.lock'), async () => {
    writeTextAtomic(file, serializeNote(meta, body));
    const old = listNotes(deps, g).filter((x) => x.id !== id);
    old.push({ ...meta, chars: body.length });
    const limited = old.slice(-MAX_NOTES_PER_GROUP);
    writeIndex(deps, g, limited);
  });
  invalidateKnowledgeCache(g);
  return { ok: true, id, chunked: chunkBody(body).length, chars: body.length };
}

/** 删一篇 */
export async function deleteNote(deps, gid, id) {
  const g = groupKey(gid);
  const nid = assertNoteId(id);
  const dir = ensureGroupDir(deps, g);
  const file = join(dir, nid + '.md');
  let existed = false;
  await withLock(join(dir, '.lock'), async () => {
    if (existsSync(file)) { try { unlinkSync(file); existed = true; } catch { /* ignore */ } }
    const rest = listNotes(deps, g).filter((x) => x.id !== nid);
    writeIndex(deps, g, rest);
  });
  invalidateKnowledgeCache(g);
  return { ok: existed, id: nid };
}

/** 把多行文本压成一条记忆行（与旧 memory kind 同口径：≤500 字） */
export function toMemoryLine(raw) {
  const one = String(raw ?? '').replace(/\s*\r?\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  return one.length > 500 ? one.slice(0, 500) : one;
}

/** 追加一条群记忆（kind=memory，固定在 memory 笔记里，一行一条，带日期） */
export async function appendMemory(deps, gid, raw, meta = {}) {
  const g = groupKey(gid);
  const line = String(raw ?? '').replace(/\s*\r?\n\s*/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!line) return { ok: false, error: '内容为空' };
  const day = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const date = day.getFullYear() + '-' + p(day.getMonth() + 1) + '-' + p(day.getDate());
  const dir = ensureGroupDir(deps, g);
  const id = 'memory';
  const file = join(dir, id + '.md');
  await withLock(join(dir, '.lock'), async () => {
    let prev = null;
    try { if (existsSync(file)) prev = parseNote(readFileSync(file, 'utf8')); } catch { /* ignore */ }
    const oldBody = prev ? prev.body : '';
    const newBody = (oldBody ? oldBody.replace(/\s+$/, '') + '\n' : '') + '- ' + date + '：' + line;
    const now = new Date().toISOString();
    const m = {
      id, group: g, kind: 'memory', title: '群记忆', tags: [],
      by: String(meta.by || ''), byId: String(meta.byId || ''),
      at: String((prev && prev.meta && prev.meta.at) || now), updatedAt: now, source: String(meta.source || 'memory'),
    };
    writeTextAtomic(file, serializeNote(m, newBody));
    const rest = listNotes(deps, g).filter((x) => x.id !== id);
    rest.push({ ...m, chars: newBody.length });
    writeIndex(deps, g, rest.slice(-MAX_NOTES_PER_GROUP));
  });
  invalidateKnowledgeCache(g);
  return { ok: true, line: '- ' + date + '：' + line };
}

/** 读群记忆（memory 笔记正文；没有则空） */
export function readMemory(deps, gid, maxChars = 6000) {
  const g = groupKey(gid);
  const note = readNote(deps, g, 'memory');
  if (!note) {
    const others = scanNotes(deps, g).filter((n) => n.kind === 'memory' && n.id !== 'memory');
    if (others.length === 0) return { found: false, groupId: g, text: '', truncated: false, note: '没有群记忆' };
    const text = others.map((n) => n.body).join('\n\n');
    const lim = Math.min(Math.max(Number(maxChars) || 6000, 200), 6000);
    return { found: true, groupId: g, text: text.length > lim ? text.slice(0, lim) : text, truncated: text.length > lim };
  }
  const lim = Math.min(Math.max(Number(maxChars) || 6000, 200), 6000);
  const text = note.body.trim();
  return { found: text.length > 0, groupId: g, text: text.length > lim ? text.slice(0, lim) : text, truncated: text.length > lim };
}

/** CJK 二元 + 英文单词分词 */
export function tokenize(text) {
  const s = String(text ?? '').toLowerCase();
  const tokens = [];
  const words = s.match(/[a-z0-9_]+/g) || [];
  for (const w of words) { tokens.push(w); if (w.length >= 4) for (let i = 0; i < w.length - 1; i += 1) tokens.push(w.slice(i, i + 2)); }
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []);
  for (let i = 0; i < cjk.length; i += 1) {
    tokens.push(cjk[i]);
    if (i + 1 < cjk.length) tokens.push(cjk[i] + cjk[i + 1]);
  }
  return tokens;
}

/**
 * 轻量向量（哈希词袋 64 维，纯函数、零依赖）：
 * 把文本 token 映射到 64 维计数向量并 L2 归一化，用于与 BM25 融合的重排。
 * 这是无语义模型时的本地近似（同义词/近义改写无法跨词命中），
 * 但能显著提升主题相近片段的排序，并让索引体积保持可控。
 */
export function vectorOf(text) {
  const dims = 64;
  const v = new Array(dims).fill(0);
  for (const t of tokenize(text)) {
    let h = 2166136261;
    for (let i = 0; i < t.length; i += 1) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
    v[Math.abs(h) % dims] += 1;
  }
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => x / norm);
}

/** 余弦相似度（同维归一化向量）。 */
export function cosineScore(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

/** 把 HTML 粗略转纯文本（去 script/style/标签，保留段落换行）。 */
export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * BM25 检索（标题/标签命中加权）。
 *
 * 共享库（global）对任何群都可见：默认「本群 + 共享」一起搜，结果带 scope 字段。
 * 传 shared:false 只搜本群。
 */
function collectDocs(deps, groups) {
  const docs = [];
  for (const gg of groups) {
    const dir = noteDir(deps, gg);
    if (!existsSync(dir)) continue;
    const sig = dirSignature(dir, join(dir, INDEX_FILE));
    const cached = docsCache.get(gg);
    if (cached && cached.sig === sig) { for (const d of cached.docs) docs.push(d); continue; }
    const notes = scanNotes(deps, gg);
    if (notes.length === 0) { docsCache.set(gg, { sig, docs: [] }); continue; }
    const built = [];
    for (const n of notes) {
      const chunks = chunkBody(n.body);
      const titleTokens = tokenize(n.title);
      const tagTokens = tokenize((n.tags || []).join(' '));
      for (let i = 0; i < chunks.length; i += 1) {
        const bodyTokens = tokenize(chunks[i]);
        const tf = {};
        for (const t of titleTokens) tf[t] = (tf[t] || 0) + 3;
        for (const t of tagTokens) tf[t] = (tf[t] || 0) + 2;
        for (const t of bodyTokens) tf[t] = (tf[t] || 0) + 1;
        built.push({ noteId: n.id, title: n.title, kind: n.kind, scope: gg, source: n.source, idx: i, text: chunks[i], tf, len: bodyTokens.length });
      }
    }
    if (docsCache.size >= MAX_CACHE_GROUPS) docsCache.clear();
    docsCache.set(gg, { sig, docs: built });
    for (const d of built) docs.push(d);
  }
  return docs;
}

/** BM25 打分，返回归一化分母 bm25Max */
function bm25ScoreDocs(docs, qTokens) {
  const N = docs.length;
  const df = {};
  for (const d of docs) for (const t of Object.keys(d.tf)) df[t] = (df[t] || 0) + 1;
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / Math.max(1, N);
  const k1 = 1.2, b = 0.75;
  const qUnique = [...new Set(qTokens)];
  for (const d of docs) {
    let score = 0;
    for (const t of qUnique) {
      const f = d.tf[t] || 0;
      if (!f) continue;
      const idf = Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / Math.max(1, avgLen))));
    }
    d.score = score;
  }
  return docs.reduce((m, d) => Math.max(m, Number(d.score) || 0), 0) || 1;
}

export function searchNotes(deps, gid, query, { topK = 3, shared = true, hybrid = true } = {}) {
  const g = groupKey(gid);
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return [];
  const groups = g === GLOBAL_GROUP ? [g] : (shared ? [g, GLOBAL_GROUP] : [g]);
  const docs = collectDocs(deps, groups);
  if (docs.length === 0) return [];
  const bm25Max = bm25ScoreDocs(docs, qTokens);
  const qVec = hybrid ? vectorOf(query) : null;
  for (const d of docs) {
    if (!hybrid || !qVec) { d.final = Number(d.score) || 0; continue; }
    const vec = d.vec || (d.vec = vectorOf(d.title + ' ' + d.text));
    const cos = Math.max(0, cosineScore(qVec, vec));
    // 融合：BM25 归一 + 向量余弦（缺向量命中时仍保留 BM25）；标题命中仍由 BM25 权重体现
    d.final = ((Number(d.score) || 0) / bm25Max) * 0.8 + cos * 0.35;
  }
  return docs.filter((d) => d.final > 0).sort((a, b2) => b2.final - a.final).slice(0, topK).map((d) => ({ noteId: d.noteId, title: d.title, kind: d.kind, scope: d.scope, source: d.source, idx: d.idx, text: d.text, score: Math.round(d.final * 1000) / 1000 }));
}

const MAX_EMBED_CANDIDATES = 300;

/**
 * P0 语义检索（混合排序）：BM25 归一 + dense 余弦。
 * 未启用/未配置/接口失败时自动降级回 searchNotes（BM25 + 哈希向量），不阻断检索。
 * 结果带 via 字段：'embedding'（语义可用）或 'lexical'（降级）。
 */
export async function searchNotesHybrid(deps, gid, query, { topK = 3, shared = true, fetchImpl = null } = {}) {
  const g = groupKey(gid);
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return [];
  const lexical = () => searchNotes(deps, gid, query, { topK, shared, hybrid: true }).map((h) => ({ ...h, via: 'lexical' }));
  const cfg = embeddingConfigOf(deps && deps.config);
  if (!embeddingReady(cfg)) return lexical();
  const groups = g === GLOBAL_GROUP ? [g] : (shared ? [g, GLOBAL_GROUP] : [g]);
  const docs = collectDocs(deps, groups);
  if (docs.length === 0) return [];
  const bm25Max = bm25ScoreDocs(docs, qTokens);
  const candidates = [...docs].sort((a, b2) => (Number(b2.score) || 0) - (Number(a.score) || 0)).slice(0, MAX_EMBED_CANDIDATES);
  const texts = candidates.map((d) => (String(d.title || '') + '\n' + String(d.text || '')).slice(0, 4000));
  let dv;
  try { dv = await embedWithCache(deps, texts, { fetchImpl, cfg }); } catch (e) { dv = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  if (!dv || dv.ok !== true) return lexical();
  let qv;
  try { qv = await embedWithCache(deps, [String(query)], { fetchImpl, cfg }); } catch (e) { qv = { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  if (!qv || qv.ok !== true || !Array.isArray(qv.vectors[0])) return lexical();
  const qvec = qv.vectors[0];
  for (let i = 0; i < candidates.length; i += 1) {
    const d = candidates[i];
    const vec = dv.vectors[i];
    const cos = Array.isArray(vec) && vec.length === qvec.length ? Math.max(0, cosineScore(qvec, vec)) : 0;
    d.final = ((Number(d.score) || 0) / bm25Max) * 0.55 + cos * 0.45;
  }
  const hits = candidates.filter((d) => d.final > 0).sort((a, b2) => b2.final - a.final).slice(0, topK)
    .map((d) => ({ noteId: d.noteId, title: d.title, kind: d.kind, scope: d.scope, source: d.source, idx: d.idx, text: d.text, score: Math.round(d.final * 1000) / 1000, via: 'embedding' }));
  return hits.length > 0 ? hits : lexical();
}

/**
 * 为知识库预先构建 embedding 缓存（面板 knowledge.reindex 调用）。
 * gid 省略/'all' = 全部分组；返回统计（不含失败时的抛错，统一 { ok, ... }）。
 */
export async function reindexEmbeddings(deps, gid = 'all', { fetchImpl = null } = {}) {
  const cfg = embeddingConfigOf(deps && deps.config);
  if (!embeddingReady(cfg)) return { ok: false, skipped: true, error: 'embedding 未启用或配置不全（knowledge.embeddingEnabled / embeddingBaseUrl / embeddingModel）' };
  let groups;
  if (gid === 'all' || gid === undefined || gid === null || gid === '') {
    groups = [];
    try { for (const n of readdirSync(knowledgeRoot(deps))) { if (n && !n.startsWith('_') && !n.startsWith('.')) groups.push(n); } } catch { /* 空库 */ }
    if (!groups.includes(GLOBAL_GROUP)) groups.push(GLOBAL_GROUP);
  } else groups = [groupKey(gid)];
  let notes = 0, chunks = 0, embedded = 0, cached = 0;
  for (const gg of groups) {
    let ns = [];
    try { ns = scanNotes(deps, gg); } catch { ns = []; }
    notes += ns.length;
    const texts = [];
    for (const n of ns) for (const c of chunkBody(n.body)) texts.push((String(n.title || '') + '\n' + String(c || '')).slice(0, 4000));
    if (texts.length === 0) continue;
    const before = loadEmbeddingCache(deps, cfg.model);
    const already = texts.filter((t) => before[textHash(t)] && Array.isArray(before[textHash(t)].v)).length;
    const r = await embedWithCache(deps, texts, { fetchImpl, cfg });
    if (!r || r.ok !== true) return { ok: false, error: (r && r.error) || 'embedding 调用失败', notes, chunks, embedded, cached };
    chunks += texts.length;
    cached += already;
    embedded += texts.length - already;
  }
  return { ok: true, model: cfg.model, groups: groups.length, notes, chunks, embedded, cached };
}

/** embedding 状态（只读，不返回 apiKey） */
export function embeddingStatus(deps) {
  const cfg = embeddingConfigOf(deps && deps.config);
  let cached = 0;
  try { cached = embeddingCacheCount(deps, cfg.model); } catch { cached = 0; }
  return { enabled: cfg.enabled === true, ready: embeddingReady(cfg), model: cfg.model, baseUrl: cfg.baseUrl, cached };
}

/**
 * 旧数据迁移：把「群记忆卡片文本」与「kb.json 的 docs」写进知识记忆库。
 * 幂等：同一个 source 的旧条目已有同标题笔记就跳过。
 *
 * @param {object} deps
 * @param {string} gid
 * @param {{memoryText?:string, kbDocs?:Array<{title:string, text?:string, chunks?:string[], byId?:string, at?:number|string}>}} legacy
 */
export async function importLegacy(deps, gid, legacy = {}) {
  const g = groupKey(gid);
  const result = { memory: false, kb: 0, skipped: 0 };
  const memText = String(legacy.memoryText ?? '').trim();
  if (memText) {
    const existing = readNote(deps, g, 'memory');
    const has = existing && existing.body.includes(memText.slice(0, 40));
    if (!has) {
      await upsertNote(deps, g, { id: 'memory', kind: 'memory', title: '群记忆', body: memText, source: 'migrated-memory' });
      result.memory = true;
    } else result.skipped += 1;
  }
  const docs = Array.isArray(legacy.kbDocs) ? legacy.kbDocs : [];
  for (const d of docs) {
    const title = String(d && d.title || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
    if (!title) continue;
    const body = String(d.text ?? (Array.isArray(d.chunks) ? d.chunks.join('\n\n') : ''));
    if (!body.trim()) continue;
    const same = scanNotes(deps, g).find((n) => n.kind === 'knowledge' && n.title === title);
    if (same) { result.skipped += 1; continue; }
    await upsertNote(deps, g, { kind: 'knowledge', title, body, by: '', byId: String(d.byId || ''), source: 'migrated-kb' });
    result.kb += 1;
  }
  return result;
}

/** 递归列文件（扫描用，有深度上限；跳过隐藏目录/占位目录） */
function walkFiles(dir, filter, depth = 0, maxDepth = 6, out = []) {
  if (depth > maxDepth) return out;
  let names = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (name.startsWith('.') || name === 'node_modules' || name === '_retired') continue;
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) walkFiles(full, filter, depth + 1, maxDepth, out);
    else if (filter(full, name)) out.push({ path: full, name, size: st.size, mtimeMs: st.mtimeMs });
  }
  return out;
}

function hashId(text) {
  return 'src-' + createHash('sha1').update(String(text)).digest('hex').slice(0, 12);
}

function titleOfNote(body, fallback) {
  const m = /^\s*#\s+(.+)$/m.exec(String(body || ''));
  if (m) return m[1].trim().slice(0, MAX_TITLE);
  return String(fallback || '未命名').replace(/\.(md|txt)$/i, '').slice(0, MAX_TITLE);
}

/**
 * 自动扫描工作区资料进「共享库」（global）：
 *   scene   ← Bot/场景/**\/*.md（场景描述 / 场所 / 人物）
 *   event   ← Bot/事件库/*.md
 *   persona ← Bot/人格/角色卡/*.md
 *   fact    ← {ws}/archive 下任意「事实库」目录里的 .md（旧事实库，只读导入）
 *   doc     ← {ws}/repos/dsh-qqbot-bnn/docs/*.md + README.md（项目资料）
 *   gallery ← Bot/图库 文件元数据索引（不读图片内容）
 *
 * 增量：state/knowledge-scan.json 记 mtime+size，未变跳过；文件删除时清掉对应扫描笔记。
 * 扫描笔记 source='scan:<source>'、tags=[<source>]；手动添加的笔记不受影响。
 *
 * @param {object} deps {paths:{bot,workspace,state,userData}}
 * @param {{force?:boolean}} [opts] force=true 忽略增量全部重扫
 */
export async function scanKnowledgeSources(deps, opts = {}) {
  const bot = String(deps?.paths?.bot || '');
  const ws = String(deps?.paths?.workspace || '');
  const stateDir = String(deps?.paths?.state || join(String(deps?.paths?.userData || '.'), 'state'));
  const statePath = join(stateDir, 'knowledge-scan.json');
  let state = { version: 1, lastScanAt: '', files: {} };
  try {
    const raw = JSON.parse(readFileSync(statePath, 'utf8'));
    if (raw && raw.files) state = { version: 1, lastScanAt: String(raw.lastScanAt || ''), files: raw.files };
  } catch { /* 首次扫描 */ }
  const jobs = [];
  const pushFiles = (source, dir, filter, maxDepth = 6) => {
    if (!dir || !existsSync(dir)) return;
    for (const f of walkFiles(dir, filter, 0, maxDepth)) jobs.push({ source, ...f });
  };
  pushFiles('scene', join(bot, '场景'), (p, n) => n.endsWith('.md'), 4);
  pushFiles('event', join(bot, '事件库'), (p, n) => n.endsWith('.md'), 2);
  pushFiles('persona', join(bot, '人格', '角色卡'), (p, n) => n.endsWith('.md'), 2);
  if (ws) {
    const arch = join(ws, 'archive');
    for (const f of walkFiles(arch, (p) => p.includes('/事实库/') && p.endsWith('.md'), 0, 6)) jobs.push({ source: 'fact', ...f });
    pushFiles('doc', join(ws, 'repos', 'dsh-qqbot-bnn', 'docs'), (p, n) => n.endsWith('.md'), 1);
    const readme = join(ws, 'repos', 'dsh-qqbot-bnn', 'README.md');
    if (existsSync(readme)) { try { const st = statSync(readme); jobs.push({ source: 'doc', path: readme, name: 'README.md', size: st.size, mtimeMs: st.mtimeMs }); } catch { /* ignore */ } }
  }
  const result = { ok: true, scanned: 0, added: 0, updated: 0, skipped: 0, removed: 0, bySource: {}, errors: [], lastScanAt: '' };
  const seen = new Set();
  // 图库索引（合成一条笔记，内容变了才重写）
  try {
    const gal = join(bot, '图库');
    let galFiles = [];
    if (existsSync(gal)) {
      try { galFiles = readdirSync(gal).filter((n) => !n.startsWith('.') && /\.(png|jpe?g|gif|webp|bmp|mp4|webm)$/i.test(n)); } catch { galFiles = []; }
    }
    const bodyLines = galFiles.map((n) => { try { const st = statSync(join(gal, n)); return '- ' + n + '（' + Math.max(1, Math.round(st.size / 1024)) + ' KB）'; } catch { return '- ' + n; } });
    const body = galFiles.length ? '图库里的图片/视频（/来张图 从这里随机取图）：\n' + bodyLines.join('\n') : '图库目前是空的。';
    const key = 'gallery:index';
    const id = hashId(key);
    seen.add(key);
    const prev = state.files[key];
    const sig = hashId(body);
    const existing = Boolean(readNote(deps, GLOBAL_GROUP, id));
    if (opts.force === true || !prev || !existing || prev.mtimeMs !== sig) {
      await upsertNote(deps, GLOBAL_GROUP, { id, kind: 'knowledge', title: '图库索引', body, tags: ['gallery'], source: 'scan:gallery' });
      state.files[key] = { id, mtimeMs: sig, size: body.length };
      result.bySource.gallery = (result.bySource.gallery || 0) + 1;
      result.scanned += 1;
      if (existing) result.updated += 1; else result.added += 1;
    } else result.skipped += 1;
  } catch (e) { result.errors.push('gallery: ' + (e instanceof Error ? e.message : String(e))); }
  for (const job of jobs) {
    const key = job.source + ':' + job.path;
    const id = hashId(key);
    seen.add(key);
    const prev = state.files[key];
    const existing = Boolean(readNote(deps, GLOBAL_GROUP, id));
    if (opts.force !== true && prev && existing && prev.mtimeMs === job.mtimeMs && prev.size === job.size) { result.skipped += 1; continue; }
    try {
      let body = readFileSync(job.path, 'utf8');
      if (body.length > 80_000) body = body.slice(0, 80_000);
      const title = titleOfNote(body, job.name);
      await upsertNote(deps, GLOBAL_GROUP, { id, kind: 'knowledge', title, body, tags: [job.source], source: 'scan:' + job.source });
      state.files[key] = { id, mtimeMs: job.mtimeMs, size: job.size };
      result.scanned += 1;
      result.bySource[job.source] = (result.bySource[job.source] || 0) + 1;
      if (existing) result.updated += 1; else result.added += 1;
    } catch (e) { result.errors.push(job.source + ' ' + job.name + ': ' + (e instanceof Error ? e.message : String(e)).slice(0, 80)); }
  }
  // 文件已删除：清掉对应的扫描笔记
  for (const key of Object.keys(state.files)) {
    if (seen.has(key)) continue;
    const rec = state.files[key];
    delete state.files[key];
    try { if (rec && rec.id) await deleteNote(deps, GLOBAL_GROUP, rec.id); } catch { /* ignore */ }
    result.removed += 1;
  }
  state.lastScanAt = new Date().toISOString();
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(statePath, JSON.stringify({ version: 1, lastScanAt: state.lastScanAt, files: state.files }), 'utf8');
  } catch (e) { result.errors.push('state: ' + (e instanceof Error ? e.message : String(e))); }
  result.lastScanAt = state.lastScanAt;
  result.totalJobs = jobs.length + 1;
  return result;
}

/** 共享库/知识记忆库统计（DSH 面板用） */
export function knowledgeStats(deps) {
  const root = knowledgeRoot(deps);
  const groups = [];
  const bySource = {};
  const byKind = {};
  let total = 0;
  let chars = 0;
  let names = [];
  try { names = readdirSync(root); } catch { names = []; }
  for (const name of names) {
    let st;
    try { st = statSync(join(root, name)); } catch { continue; }
    if (!st.isDirectory()) continue;
    let notes = [];
    try { notes = listNotes(deps, name); } catch { notes = []; }
    if (notes.length === 0) continue;
    groups.push({ group: name, count: notes.length, shared: name === GLOBAL_GROUP });
    for (const n of notes) {
      total += 1;
      chars += Number(n.chars) || 0;
      const s = String(n.source || 'manual').replace(/^scan:/, '') || 'manual';
      bySource[s] = (bySource[s] || 0) + 1;
      const k = String(n.kind || 'knowledge');
      byKind[k] = (byKind[k] || 0) + 1;
    }
  }
  let lastScanAt = '';
  try {
    const p = join(String(deps?.paths?.state || join(String(deps?.paths?.userData || '.'), 'state')), 'knowledge-scan.json');
    lastScanAt = String(JSON.parse(readFileSync(p, 'utf8')).lastScanAt || '');
  } catch { /* ignore */ }
  groups.sort((a, b) => (b.shared ? 1 : 0) - (a.shared ? 1 : 0) || b.count - a.count);
  return { total, chars, groups, bySource, byKind, lastScanAt };
}

export default { newNoteId, groupKey, assertNoteId, knowledgeRoot, noteDir, parseNote, serializeNote, scanNotes, listNotes, readNote, upsertNote, deleteNote, appendMemory, readMemory, toMemoryLine, tokenize, searchNotes, searchNotesHybrid, reindexEmbeddings, embeddingStatus, vectorOf, cosineScore, htmlToText, invalidateKnowledgeCache, importLegacy, scanKnowledgeSources, knowledgeStats, chunkBody, GLOBAL_GROUP };
