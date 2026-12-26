/**
 * base/imagegen — 图像生成（OpenAI 兼容 images API；纯 fetch，零新依赖）
 *
 * 配置：imageGen { enabled, baseUrl, apiKey, model, size, timeoutMs, maxPerDay }
 * 调用：POST {baseUrl}/images/generations  JSON { model, prompt, n:1, size, response_format:'b64_json' }
 *       Authorization: Bearer {apiKey}
 * 返回：b64_json 或 url（下载到本地，限制 8MB）→ 落到 {dataRoot}/content/imagegen/<时间戳>.png
 *
 * 安全：仅 https/http baseUrl；apiKey 不写日志/不回显；每日次数上限由调用方（模块）计数。
 * 失败：返回 { ok:false, error }，不抛。
 *
 * @module dsh-bnnqqbot/base/imagegen
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PROMPT_CHARS = 2000;

function sniffExt(buf) {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return 'png';
}

/**
 * 生成一张图并落盘。
 *
 * @param {{dataRoot:string, config?:object}} deps
 * @param {{prompt:string, signal?:AbortSignal, fetchImpl?:Function}} args
 * @returns {Promise<{ok:boolean, path?:string, bytes?:number, model?:string, error?:string}>}
 */
export async function generateImage(deps, { prompt = '', signal = undefined, fetchImpl = null } = {}) {
  const cfg = (deps && deps.config && deps.config.imageGen) || {};
  if (cfg.enabled !== true) return { ok: false, error: '图像生成未启用：先在配置里打开 imageGen.enabled 并填 baseUrl/apiKey/model' };
  const baseUrl = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(cfg.apiKey || '').trim();
  const model = String(cfg.model || '').trim();
  if (!/^https?:\/\//i.test(baseUrl)) return { ok: false, error: 'imageGen.baseUrl 必须是 http(s) URL' };
  if (!apiKey) return { ok: false, error: 'imageGen.apiKey 未配置' };
  if (!model) return { ok: false, error: 'imageGen.model 未配置' };
  const p = String(prompt || '').trim().slice(0, MAX_PROMPT_CHARS);
  if (!p) return { ok: false, error: '缺少画面描述（prompt）' };
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  if (!F) return { ok: false, error: '当前环境没有 fetch' };
  const timeoutMs = Math.min(300000, Math.max(5000, Number(cfg.timeoutMs) || 60000));
  const size = String(cfg.size || '1024x1024').trim();
  const signalOut = signal || new AbortController().signal;
  const combined = AbortSignal.any ? AbortSignal.any([signalOut, AbortSignal.timeout(timeoutMs)]) : signalOut;
  try {
    const res = await F(baseUrl + '/images/generations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, prompt: p, n: 1, size, response_format: 'b64_json' }),
      signal: combined,
    });
    if (!res.ok) {
      let detail = ''; try { detail = String(await res.text()).slice(0, 160); } catch { /* ignore */ }
      return { ok: false, error: '图像接口失败 HTTP ' + res.status + (detail ? '：' + detail : '') };
    }
    let json = null; try { json = await res.json(); } catch { return { ok: false, error: '图像接口返回不是 JSON' }; }
    const item = Array.isArray(json?.data) ? json.data[0] : null;
    if (!item) return { ok: false, error: '图像接口没有返回 data[0]' };
    let buf = null;
    if (item.b64_json) {
      buf = Buffer.from(String(item.b64_json), 'base64');
    } else if (item.url) {
      if (!/^https?:\/\//i.test(String(item.url))) return { ok: false, error: '图像 URL 不是 http(s)' };
      const imgRes = await F(String(item.url), { signal: combined });
      if (!imgRes.ok) return { ok: false, error: '下载生成图失败 HTTP ' + imgRes.status };
      buf = Buffer.from(await imgRes.arrayBuffer());
    }
    if (!buf || buf.length === 0) return { ok: false, error: '生成图数据为空' };
    if (buf.length > MAX_IMAGE_BYTES) return { ok: false, error: '生成图过大（' + Math.round(buf.length / 1024) + 'KB，上限 ' + Math.round(MAX_IMAGE_BYTES / 1024) + 'KB）' };
    const dir = join(String(deps?.dataRoot || ''), 'content', 'imagegen');
    mkdirSync(dir, { recursive: true });
    const file = 'img-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + '.' + sniffExt(buf);
    const path = join(dir, file);
    writeFileSync(path, buf);
    return { ok: true, path, bytes: buf.length, model };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: /abort|timeout/i.test(msg) ? '图像生成超时' : msg };
  }
}

export default { MAX_IMAGE_BYTES, MAX_PROMPT_CHARS, generateImage };
