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
import { diag as diagEvent } from '../transport/diag.js';
import { checkRoute, isClaudeProvider, isClaudeModel, isClaudeText } from '../model/claude-guard.js';
import { recordCall } from './cost.js';

/** 默认超时（毫秒）。 */
export const DEFAULT_TIMEOUT_MS = 20_000;
/** 运行时默认值（可被 config.llm 覆盖；保持 const 作为出厂值） */
let defaultTimeoutMs = DEFAULT_TIMEOUT_MS;
let defaultRetries = 1;
/** 默认 maxTokens。 */
export // 400 → 800：deepseek-flash 等推理模型会先输出 reasoning 块再输出正文，
// 400 在「生成一句话」的场景下都可能被推理吃光，导致 text 块为空（EMPTY）。
const DEFAULT_MAX_TOKENS = 800;
let defaultMaxTokens = DEFAULT_MAX_TOKENS;
/** 应用面板配置（启动时调用；非法值保持出厂默认） */
export function configureLlm(cfg = {}) {
  const t = Number(cfg.timeoutMs);
  if (Number.isFinite(t) && t >= 5000 && t <= 180000) defaultTimeoutMs = Math.floor(t);
  const mt = Number(cfg.maxTokens);
  if (Number.isFinite(mt) && mt >= 128 && mt <= 8192) defaultMaxTokens = Math.floor(mt);
  const r = Number(cfg.retries);
  if (Number.isFinite(r) && r >= 0 && r <= 3) defaultRetries = Math.floor(r);
}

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
    // Claude 全局禁用：配置文件里的 Claude 路由直接视为不可用
    if (isClaudeModel(model, provider)) return null;
    const effort = String(cfg.reasoningEffort || '').trim();
    return { provider, model, ...(effort ? { reasoningEffort: effort } : {}) };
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
    for (const p of list) {
      const provider = typeof p === 'string' ? p : (p && (p.id || p.name)) || '';
      if (!provider || isClaudeProvider(p) || isClaudeText(provider)) continue;
      // Claude 提供方/模型全部跳过：有的宿主 listProviders 直接带 models，
      // 有的要另调 listModels，两种形态都兼容
      let models = p && Array.isArray(p.models) ? p.models : [];
      if (models.length === 0 && typeof llm.listModels === 'function') {
        try { const got = await llm.listModels(provider); if (Array.isArray(got)) models = got; } catch { /* 换下一个 provider */ }
      }
      const model = models.find((m) => m && !isClaudeModel(m, provider));
      if (!model) continue;
      const modelId = model.id || model.name || '';
      if (modelId) return { provider, model: modelId };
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
  // 空 prompt 不发请求：真机出现过宿主报 `messages: at least one message is required`
  // （上游把空文本消息滤掉了）。这里提前给出明确错误，调用方好判断「没素材」。
  if (userText.trim() === '') {
    try { diagEvent('llm.empty-prompt', { source: p.source || 'qqbot-bnn:llm' }); } catch { /* ignore */ }
    return { ok: false, error: 'EMPTY_PROMPT' };
  }

  // provider/model 没给就现解析
  let provider = p.provider;
  let model = p.model;
  if ((!provider || !model) && deps) {
    try {
      const route = await resolveRoute(llm, deps);
      if (route) { provider = provider || route.provider; model = model || route.model; }
    } catch { /* 解析失败就走调用处的错误分支 */ }
  }

  // Claude 模型全局禁用：任何来源的路由命中都直接拒绝，不向宿主发请求
  const blocked = checkRoute({ provider, model });
  if (blocked.blocked) {
    try { diagEvent('llm.claude-blocked', { source: p.source || 'qqbot-bnn:llm', provider: String(provider || ''), model: String(model || '') }); } catch { /* ignore */ }
    return { ok: false, error: blocked.message, code: blocked.code, ms: Date.now() - started };
  }

  const timeoutMs = Number(p.timeoutMs) || defaultTimeoutMs;
  const source = p.source || 'qqbot-bnn:llm';
  // 一次尝试：超时/传输失败/空结果都原样返回。
  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => { try { controller.abort(); } catch { /* ignore */ } }, timeoutMs);
    try {
    const message = createUserMessage({
      content: [{ type: 'text', text: userText }],
      source: { kind: p.source || 'qqbot-bnn:llm' },
    });
    const assembler = new BlockAssembler();
    // 系统提示词走官方 GenerateOptions.system（宿主文档明确：direct one-shot 调用方用
    // system 字段；title 等辅助调用同款）。
    //
    // ⚠️ 2026-12-17 真机根因：之前手拼 `{ role:'system', content: p.system }`（content 是
    // 字符串）塞进 messages。宿主 LlmRuntime 不校验 content 类型，直接透给适配器；
    // deepseek 适配器 serialize 对每条消息跑 `message.content.some/.filter` →
    // 字符串抛 `message.content.some is not a function`，被 LlmRuntime 归一成
    // finish {kind:'error'}；callText 又只读 assembler.blocks() 不看 finish，
    // 于是所有带 system 的生成（回忆录/日记/群史/小传/主动说话/生活计划）全部静默变成 EMPTY。
    // 系统提示词必须走官方 GenerateOptions.system（title 等辅助调用同款），
    // 消息 content 一律是块数组（createUserMessage 已保证）。
    const options = {
      provider,
      model,
      // 思考强度：只在显式配置时透传（空=跟随模型/适配器默认）
      ...(p.reasoningEffort ? { reasoningEffort: String(p.reasoningEffort) } : {}),
      messages: [message],
      ...(p.system ? { system: String(p.system) } : {}),
      maxTokens: Number(p.maxTokens) || defaultMaxTokens,
      signal: controller.signal,
    };
    for await (const chunk of llm.stream(options)) {
      assembler.push(chunk);
    }
    const finish = assembler.finish;
    // 宿主把适配器失败归一成 finish error/aborted；以前直接当空结果 → 一律 EMPTY，
    // 真因被吞。这里原样透出，调用方和日志能看到真实失败原因。
    if (finish && (finish.kind === 'error' || finish.kind === 'aborted')) {
      const failure = finish.failure || {};
      const reason = String(failure.message || failure.code || '');
      const err = finish.kind === 'aborted' || /abort/i.test(reason) ? 'TIMEOUT' : (reason || 'LLM_ERROR');
      // 失败要可见：以前静默成 EMPTY，真机排查只能猜。
      try { diagEvent('llm.call-fail', { source: p.source || '', provider, model, error: err.slice(0, 200), kind: finish.kind }); } catch { /* ignore */ }
      try { recordCall(deps?.dataRoot || p.dataRoot || '', { provider, model, source: p.source || 'qqbot-bnn:llm', scope: p.targetScope || '', targetId: p.targetId || '', ok: false, ms: Date.now() - started, error: err.slice(0, 80) }); } catch { /* ignore */ }
      return { ok: false, error: err, ms: Date.now() - started };
    }
    const blocks = assembler.blocks();
    const usage = assembler.usage || {};
    const inTokens = Number(usage.inputTokens ?? usage.promptTokens ?? usage.input_tokens);
    const outTokens = Number(usage.outputTokens ?? usage.completionTokens ?? usage.output_tokens);
    const usageFields = {
      ...(Number.isFinite(inTokens) && inTokens >= 0 ? { inputTokens: inTokens } : {}),
      ...(Number.isFinite(outTokens) && outTokens >= 0 ? { outputTokens: outTokens } : {}),
    };
    try { recordCall(deps?.dataRoot || p.dataRoot || '', { provider, model, source: p.source || 'qqbot-bnn:llm', scope: p.targetScope || '', targetId: p.targetId || '', ok: true, ms: Date.now() - started, ...usageFields }); } catch { /* 成本记录失败不影响调用 */ }
    const text = blocks
      .filter((b) => b && b.type === 'text')
      .map((b) => b.text)
      .join(' ')
      .trim();
    if (text) return { ok: true, text, ms: Date.now() - started, ...usageFields };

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
    const err = /abort/i.test(msg) ? 'TIMEOUT' : msg;
    try { diagEvent('llm.call-fail', { source: p.source || '', provider, model, error: String(err).slice(0, 200), kind: 'throw' }); } catch { /* ignore */ }
    try { recordCall(deps?.dataRoot || p.dataRoot || '', { provider, model, source: p.source || 'qqbot-bnn:llm', scope: p.targetScope || '', targetId: p.targetId || '', ok: false, ms: Date.now() - started, error: String(err).slice(0, 80) }); } catch { /* ignore */ }
    return { ok: false, error: err, ms: Date.now() - started };

    } finally {
      clearTimeout(timer);
    }
  };
  // 瞬时传输失败（网络抖动/连接被重置）重试一次；TIMEOUT/EMPTY/NO_LLM 不重试（重试只会白花钱）。
  const isTransient = (err) => /transport failed|network|ECONNRESET|ECONNREFUSED|socket hang up|fetch failed|ETIMEDOUT|EAI_AGAIN/i.test(String(err || ''));
  let r = await attempt();
  if (r && r.ok !== true && isTransient(r.error) && (p.retries ?? defaultRetries) > 0) {
    try { diagEvent('llm.retry', { source, error: String(r.error).slice(0, 120) }); } catch { /* ignore */ }
    await new Promise((res) => setTimeout(res, 600));
    r = await attempt();
    if (r && r.ok === true) { try { diagEvent('llm.retry-ok', { source }); } catch { /* ignore */ } }
  }
  return r;
}