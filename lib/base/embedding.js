/**
 * base/embedding — OpenAI 兼容 /embeddings 客户端 + 本地向量缓存（P0 向量化知识库）
 *
 * 配置：knowledge { embeddingEnabled, embeddingBaseUrl, embeddingApiKey, embeddingModel, embeddingTimeoutMs }
 * 调用：POST {baseUrl}/embeddings  JSON { model, input: [...] } → { data: [{ embedding: number[] }] }
 * 缓存：{dataRoot}/content/knowledge/_embeddings.json  { version, model, dim, entries: { sha1(text): { v, at } } }
 *       模型变更时旧缓存自动失效（不删文件，不串向量）；容量上限 4000 条，按最近使用裁剪。
 * 安全：apiKey 不写日志/不回显；仅 http(s) baseUrl；失败返回 { ok:false, error }，不抛。
 *
 * @module dsh-bnnqqbot/base/embedding
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { writeTextAtomic } from './io/write.js';

const CACHE_FILE = '_embeddings.json';
// 缓存上限：1536 维向量按 JSON 存约 20-30KB/条，1200 条约 30MB 是手机端可接受的写入成本
const MAX_CACHE_ENTRIES = 1200;
const MAX_BATCH = 32;
const MAX_TEXT_CHARS = 4000;
const cacheMemory = new Map(); // path -> { model, entries }

/** 从 deps.config 读取 embedding 配置（字段全部做归一与兜底） */
export function embeddingConfigOf(config) {
  const k = (config && typeof config === 'object' && config.knowledge && typeof config.knowledge === 'object') ? config.knowledge : {};
  return {
    enabled: k.embeddingEnabled === true,
    baseUrl: String(k.embeddingBaseUrl || '').trim().replace(/\/+$/, ''),
    apiKey: String(k.embeddingApiKey || '').trim(),
    model: String(k.embeddingModel || '').trim(),
    timeoutMs: Math.min(120000, Math.max(5000, Number(k.embeddingTimeoutMs) || 20000)),
  };
}

/** 是否具备调用条件：enabled + http(s) baseUrl + model（apiKey 可选，本地服务可留空） */
export function embeddingReady(cfg) {
  if (!cfg || cfg.enabled !== true) return false;
  return /^https?:\/\//i.test(String(cfg.baseUrl || '')) && Boolean(String(cfg.model || '').trim());
}

/** 文本哈希（缓存键） */
export function textHash(text) {
  return createHash('sha1').update(String(text ?? '')).digest('hex');
}

/** 向量缓存文件路径 */
export function embeddingCachePath(deps) {
  return join(String(deps?.dataRoot || ''), 'content', 'knowledge', CACHE_FILE);
}

/** 读缓存（进程内按路径缓存；模型变更时重建空表，不沿用旧向量） */
export function loadEmbeddingCache(deps, model) {
  const path = embeddingCachePath(deps);
  const memo = cacheMemory.get(path);
  if (memo && memo.model === model) return memo.entries;
  let entries = {};
  if (existsSync(path)) {
    try {
      const j = JSON.parse(readFileSync(path, 'utf8'));
      if (j && j.model === model && j.entries && typeof j.entries === 'object') entries = j.entries;
    } catch { /* 损坏缓存当作空，下次写入覆盖 */ }
  }
  cacheMemory.set(path, { model, entries });
  return entries;
}

/** 写缓存（原子写；超上限按 at 最旧的裁剪）；失败返回 { ok:false } 不抛 */
export function saveEmbeddingCache(deps, model) {
  const path = embeddingCachePath(deps);
  const memo = cacheMemory.get(path);
  if (!memo || memo.model !== model) return { ok: false, error: '缓存未初始化' };
  const entries = memo.entries;
  const keys = Object.keys(entries);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys.sort((a, b) => Number(entries[a]?.at || 0) - Number(entries[b]?.at || 0));
    for (const k of keys.slice(0, keys.length - MAX_CACHE_ENTRIES)) delete entries[k];
  }
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeTextAtomic(path, JSON.stringify({ version: 1, model, entries }));
    return { ok: true, count: Object.keys(entries).length };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
}

/** 缓存当前条数 */
export function embeddingCacheCount(deps, model) {
  try { return Object.keys(loadEmbeddingCache(deps, model)).length; } catch { return 0; }
}

/** 清空内存缓存（测试/重载用） */
export function resetEmbeddingMemoryCache() { cacheMemory.clear(); }

/**
 * 调用 OpenAI 兼容 /embeddings。
 *
 * @returns {Promise<{ok:boolean, vectors?:number[][], dim?:number, model?:string, error?:string}>}
 */
export async function embedTexts(deps, texts, { fetchImpl = null, cfg = null } = {}) {
  const config = cfg || embeddingConfigOf(deps?.config);
  if (!embeddingReady(config)) return { ok: false, vectors: [], error: '语义检索未启用或配置不全（需要 knowledge.embeddingEnabled + embeddingBaseUrl + embeddingModel）' };
  const list = (Array.isArray(texts) ? texts : []).map((t) => String(t ?? '').slice(0, MAX_TEXT_CHARS));
  if (list.length === 0) return { ok: true, vectors: [], dim: 0, model: config.model };
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (!F) return { ok: false, vectors: [], error: '当前环境没有 fetch' };
  const out = [];
  let dim = 0;
  for (let i = 0; i < list.length; i += MAX_BATCH) {
    const batch = list.slice(i, i + MAX_BATCH);
    const headers = { 'content-type': 'application/json' };
    if (config.apiKey) headers.authorization = 'Bearer ' + config.apiKey;
    let res;
    try {
      const sig = (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') ? AbortSignal.timeout(config.timeoutMs) : undefined;
      res = await F(config.baseUrl + '/embeddings', { method: 'POST', headers, body: JSON.stringify({ model: config.model, input: batch }), signal: sig });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, vectors: out, error: /abort|timeout/i.test(msg) ? 'embedding 请求超时（' + config.timeoutMs + 'ms）' : msg };
    }
    if (!res || res.ok !== true) {
      let detail = ''; try { detail = String(await res.text()).slice(0, 160); } catch { /* ignore */ }
      return { ok: false, vectors: out, error: 'embedding 接口失败 HTTP ' + (res ? res.status : '?') + (detail ? '：' + detail : '') };
    }
    let json = null;
    try { json = await res.json(); } catch { return { ok: false, vectors: out, error: 'embedding 接口返回不是 JSON' }; }
    const data = json && Array.isArray(json.data) ? json.data : null;
    if (!data || data.length !== batch.length) return { ok: false, vectors: out, error: 'embedding 接口返回数量不匹配（期望 ' + batch.length + ' 条）' };
    const sorted = data.every((x) => x && Number.isInteger(x.index)) ? [...data].sort((a, b) => a.index - b.index) : data;
    for (const item of sorted) {
      const v = item && Array.isArray(item.embedding) ? item.embedding : null;
      if (!v || v.length === 0 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return { ok: false, vectors: out, error: 'embedding 返回向量不合法' };
      if (dim === 0) dim = v.length;
      else if (v.length !== dim) return { ok: false, vectors: out, error: 'embedding 向量维度不一致（' + v.length + ' vs ' + dim + '）' };
      out.push(v);
    }
  }
  return { ok: true, vectors: out, dim, model: config.model };
}

/**
 * 带缓存的批量向量：命中缓存的文本不重复请求；缺的批量请求一次并写回缓存。
 * 只要有一条缺失且请求失败，整体返回 ok:false（调用方降级到关键词检索）。
 */
export async function embedWithCache(deps, texts, { fetchImpl = null, cfg = null } = {}) {
  const config = cfg || embeddingConfigOf(deps?.config);
  if (!embeddingReady(config)) return { ok: false, skipped: true, vectors: [], error: '未启用或未配置 embedding' };
  const list = (Array.isArray(texts) ? texts : []).map((t) => String(t ?? '').slice(0, MAX_TEXT_CHARS));
  if (list.length === 0) return { ok: true, vectors: [], dim: 0, model: config.model, cached: 0, fetched: 0 };
  const entries = loadEmbeddingCache(deps, config.model);
  const hashes = list.map(textHash);
  const missingIdx = [];
  const missingTexts = [];
  hashes.forEach((h, i) => { const e = entries[h]; if (!e || !Array.isArray(e.v) || e.v.length === 0) { missingIdx.push(i); missingTexts.push(list[i]); } });
  let fetched = 0;
  if (missingTexts.length > 0) {
    const r = await embedTexts(deps, missingTexts, { fetchImpl, cfg: config });
    if (!r.ok) return { ok: false, vectors: [], error: r.error, cached: list.length - missingTexts.length, fetched };
    const at = Date.now();
    for (let j = 0; j < missingIdx.length; j += 1) {
      const h = hashes[missingIdx[j]];
      // 缓存里按 6 位小数存，压缩 JSON 体积（余弦相似度不受影响）
      const rounded = Array.isArray(r.vectors[j]) ? r.vectors[j].map((n) => Math.round(n * 1e6) / 1e6) : r.vectors[j];
      entries[h] = { v: rounded, at };
    }
    fetched = missingTexts.length;
    saveEmbeddingCache(deps, config.model);
  }
  return { ok: true, vectors: hashes.map((h) => entries[h].v), dim: entries[hashes[0]]?.v?.length || 0, model: config.model, cached: list.length - fetched, fetched };
}

export default { embeddingConfigOf, embeddingReady, textHash, embeddingCachePath, loadEmbeddingCache, saveEmbeddingCache, embeddingCacheCount, resetEmbeddingMemoryCache, embedTexts, embedWithCache };
