/**
 * market — 轻量插件市场（本地索引 + 一键安装/升级/卸载/回滚）
 *
 * 索引来源：{dataRoot}/market/index.json（用户可在面板粘贴索引 URL 拉取，或直接维护本地文件）；
 * 条目字段：{ id, name, version, description, author, license, homepage, zipUrl, sha256, tags[], minApi }
 * 下载走 fetch（http/https 白名单），zip 走现有 modules/install 的 inspect/commit（校验+staging+可回滚）。
 * 安全红线：只允许 http(s) 下载、限制体积、校验 sha256、禁止内置模块 id 覆盖。
 *
 * @module dsh-bnnqqbot/market
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

export const MARKET_INDEX_FILE = 'market/index.json';
export const MARKET_INDEX_URLS_FILE = 'market/index-urls.json';

export function marketRoot(dataRoot) {
  return join(String(dataRoot || ''), 'market');
}

export function readMarketIndex(dataRoot) {
  const f = join(String(dataRoot || ''), MARKET_INDEX_FILE);
  try {
    if (!existsSync(f)) return { version: 1, plugins: [], source: 'local' };
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    const plugins = Array.isArray(raw?.plugins) ? raw.plugins : [];
    return { version: 1, plugins, source: String(raw?.source || 'local'), updatedAt: String(raw?.updatedAt || '') };
  } catch { return { version: 1, plugins: [], source: 'local' }; }
}

export function writeMarketIndex(dataRoot, index) {
  const dir = marketRoot(dataRoot);
  mkdirSync(dir, { recursive: true });
  const f = join(dataRoot, MARKET_INDEX_FILE);
  const cleaned = {
    version: 1,
    source: String(index?.source || 'local'),
    updatedAt: new Date().toISOString(),
    plugins: (Array.isArray(index?.plugins) ? index.plugins : []).map((p) => ({
      id: String(p.id || '').trim().slice(0, 40),
      name: String(p.name || p.id || '').trim().slice(0, 80),
      version: String(p.version || '').trim().slice(0, 20),
      description: String(p.description || '').slice(0, 400),
      author: String(p.author || '').slice(0, 60),
      license: String(p.license || '').slice(0, 30),
      homepage: String(p.homepage || '').slice(0, 200),
      zipUrl: String(p.zipUrl || '').slice(0, 500),
      sha256: String(p.sha256 || '').trim().toLowerCase().slice(0, 64),
      tags: Array.isArray(p.tags) ? p.tags.map((t) => String(t).slice(0, 20)).slice(0, 8) : [],
      minApi: String(p.minApi || '1').slice(0, 10),
    })).filter((p) => p.id && p.name),
  };
  writeFileSync(f, JSON.stringify(cleaned, null, 2), 'utf8');
  return cleaned;
}

/** 从远程 URL 拉取索引 JSON（限 1MB、仅 http/https、10s 超时）。 */
export async function fetchMarketIndex(url, { timeoutMs = 10000 } = {}) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: '索引地址必须是 http(s) URL' };
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch { /* ignore */ } }, timeoutMs);
  try {
    const res = await fetch(u, { signal: ctl.signal, redirect: 'error', headers: { accept: 'application/json' } });
    if (!res.ok) return { ok: false, error: '下载失败 HTTP ' + res.status };
    const text = await res.text();
    if (text.length > 1024 * 1024) return { ok: false, error: '索引过大（>1MB）' };
    const raw = JSON.parse(text);
    if (!raw || !Array.isArray(raw.plugins)) return { ok: false, error: '索引格式不对：缺 plugins 数组' };
    return { ok: true, raw, url: u };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally { clearTimeout(timer); }
}

/** 下载 zip（限 8MB、仅 http/https、拒绝重定向）。 */
export async function fetchZip(url, { timeoutMs = 20000, maxBytes = 8 * 1024 * 1024 } = {}) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: '下载地址必须是 http(s) URL' };
  const ctl = new AbortController();
  const timer = setTimeout(() => { try { ctl.abort(); } catch { /* ignore */ } }, timeoutMs);
  try {
    const res = await fetch(u, { signal: ctl.signal, redirect: 'error' });
    if (!res.ok) return { ok: false, error: '下载失败 HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return { ok: false, error: 'zip 过大（>' + Math.round(maxBytes / 1024 / 1024) + 'MB）' };
    return { ok: true, buf };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally { clearTimeout(timer); }
}

/** sha256 hex。 */
export function sha256Of(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export default { MARKET_INDEX_FILE, MARKET_INDEX_URLS_FILE, marketRoot, readMarketIndex, writeMarketIndex, fetchMarketIndex, fetchZip, sha256Of };
