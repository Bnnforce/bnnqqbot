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
export // 400 → 800：deepseek-flash 等推理模型会先输出 reasoning 块再输出正文，
// 400 在「生成一句话」的场景下都可能被推理吃光，导致 text 块为空（EMPTY）。
const DEFAULT_MAX_TOKENS = 800;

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
export async function callText(pOrDeps = {}, maybeParams) {
  const started = Date.now();
  // 两种调用形式历史上并存过：
  //   · callText({ llm, provider, model, user, ... })     ← llm.js 自己的签名
  //   · callText(deps, { prompt, system, ... })           ← chronicle/diary/memoir/people 用的
  // 后者传的 deps 里没有 llm，于是恒返回 NO_LLM —— 日记/群史/回忆录/小传
  // 全都生成不出来（静静失败，没人发现）。这里统一收口。
  const fromDeps = !!(maybeParams && typeof maybeParams === 'object');
  const deps = fromDeps ? (pOrDeps || {}) : null;
  const p = fromDeps ? maybeParams : (pOrDeps || {});

  // llm 实例：显式传入 > deps 上的（deps.llm / deps.llmService）
  const llm = p.llm
    ?? (deps && deps.llm)
    ?? (deps && deps.llmService)
    ?? null;

  // 正文：user 或 prompt 都认
  const userText = String(p.user ?? p.prompt ?? '');
  if (!llm || typeof llm.stream !== 'function') return { ok: false, error: 'NO_LLM' };

  // provider/model 没给就现解析
  let provider = p.provider;
  let model = p.model;
  if ((!provider || !model) && deps) {
    try {
      const route = await resolveRoute(llm, deps);
      if (route) { provider = provider || route.provider; model = model || route.model; }
    } catch { /* 解析失败就走调用处的错误分支 */ }
  }

  const timeoutMs = Number(p.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, timeoutMs);

  try {
    const message = createUserMessage({
      content: [{ type: 'text', text: userText }],
      source: { kind: p.source || 'qqbot-bnn:llm' },
    });
    const assembler = new BlockAssembler();
    const options = {
      provider,
      model,
      messages: p.system ? [{ role: 'system', content: p.system }, message] : [message],
      maxTokens: Number(p.maxTokens) || DEFAULT_MAX_TOKENS,
      signal: controller.signal,
    };
    for await (const chunk of llm.stream(options)) {
      assembler.push(chunk);
    }
    const blocks = assembler.blocks();
    const text = blocks
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text)
      .join(' ')
      .trim();
    if (text) return { ok: true, text, ms: Date.now() - started };

    // ★ 只有 reasoning 块、没有 text 块 → 原来直接返回 EMPTY，
    //   调用方（主动说话/日记/小传）全部静默失败。
    //
    //   这是推理模型的已知行为：预算被推理吃光，或者它把答案写在了 reasoning 里。
    //   两种都说明「模型确实输出了东西」，不该当空处理。
    //
    //   策略：把 reasoning 当降级输出，同时标记 degraded —— 调用方能知道
    //   这不是正常的正文，但至少不是「什么都没说」。
    const reasoning = blocks
      .filter((b) => b && b.type === 'reasoning')
      .map((b) => b.text)
      .join(' ')
      .trim();
    if (reasoning) {
      return { ok: true, text: reasoning, degraded: 'reasoning-only', ms: Date.now() - started };
    }
    return { ok: false, error: 'EMPTY', ms: Date.now() - started };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: /abort/i.test(msg) ? 'TIMEOUT' : msg, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}
