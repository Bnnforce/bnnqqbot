/**
 * base/llm — LLM 调用（统一走官方 dsh-llm）
 *
 * 统一化（2026-12-12）：
 *   原实现自己写路由/超时/收流，与官方 vision-tool.js 的做法重复。
 *   现在全部复用官方 API：
 *     `@deepseek-ai/dsh-llm` 的 createUserMessage / BlockAssembler
 *     ctx.get('llm').stream()
 *
 * 保留的只有「业务默认值」：超时、maxTokens、路由回落。
 */
import { join } from 'node:path';
import { readJson } from './store.js';
import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm';

/** 默认超时（毫秒）。 */
export const DEFAULT_TIMEOUT_MS = 20_000;
/** 默认 maxTokens。 */
export const DEFAULT_MAX_TOKENS = 400;

/**
 * 取 llm 服务（没注入时返回 null）。
 *
 * @param {{ctx?:object}} deps
 * @returns {object|null}
 */
export function llmOf(deps) {
  try {
    const ctx = deps && deps.ctx;
    if (!ctx || typeof ctx.get !== 'function') return null;
    const llm = ctx.get('llm');
    return llm && typeof llm.stream === 'function' ? llm : null;
  } catch {
    return null;
  }
}

/**
 * 从 state/model-default.json 读兜底路由。
 *
 * @param {{dataRoot:string}} deps
 * @returns {{provider:string, model:string}|null}
 */
export function routeFromConfig(deps) {
  try {
    const f = deps && deps.dataRoot ? join(deps.dataRoot, 'state', 'model-default.json') : '';
    if (!f) return null;
    const cfg = readJson(f, null);
    if (!cfg || cfg.enabled === false) return null;
    const provider = String(cfg.provider || '').trim();
    const model = String(cfg.model || '').trim();
    if (!provider || !model) return null;
    return { provider, model };
  } catch {
    return null;
  }
}

/**
 * 选路由：先问服务，再回落配置文件。
 *
 * @param {object} llm
 * @param {{dataRoot:string}} deps
 * @returns {Promise<{provider:string, model:string}|null>}
 */
export async function resolveRoute(llm, deps) {
  try {
    const providers = typeof llm.listProviders === 'function' ? await llm.listProviders() : null;
    const list = Array.isArray(providers) ? providers : [];
    const first = list.find((p) => p && p.models && p.models.length);
    if (first) {
      const model = first.models[0];
      const provider = first.id || first.name || '';
      const modelId = model.id || model.name || '';
      if (provider && modelId) return { provider, model: modelId };
    }
  } catch { /* 回落配置 */ }
  return routeFromConfig(deps);
}

/**
 * 调模型拿文本（走官方 stream + BlockAssembler）。
 *
 * @param {{llm:object, provider:string, model:string, system?:string, user:string,
 *          maxTokens?:number, timeoutMs?:number, source?:string}} p
 * @returns {Promise<{ok:boolean, text?:string, error?:string, ms?:number}>}
 */
export async function callText(p = {}) {
  const started = Date.now();
  const llm = p.llm;
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: 'NO_LLM' };

  const timeoutMs = Number(p.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, timeoutMs);

  try {
    const message = createUserMessage({
      content: [{ type: 'text', text: String(p.user || '') }],
      source: { kind: p.source || 'qqbot-bnn:llm' },
    });
    const assembler = new BlockAssembler();
    const options = {
      provider: p.provider,
      model: p.model,
      messages: p.system ? [{ role: 'system', content: p.system }, message] : [message],
      maxTokens: Number(p.maxTokens) || DEFAULT_MAX_TOKENS,
      signal: controller.signal,
    };
    for await (const chunk of llm.stream(options)) {
      assembler.push(chunk);
    }
    const text = assembler.blocks()
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text)
      .join(' ')
      .trim();
    if (!text) return { ok: false, error: 'EMPTY', ms: Date.now() - started };
    return { ok: true, text, ms: Date.now() - started };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: /abort/i.test(msg) ? 'TIMEOUT' : msg, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}
