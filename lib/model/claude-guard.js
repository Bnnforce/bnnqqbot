/**
 * model/claude-guard — 全局禁用 Claude 模型（Anthropic 系列及其代理/命名）。
 *
 * 为什么要有：仓库使用限制明确禁止 Claude 系列模型使用本仓库；
 * 同时插件内的任何 LLM 调用（对话 / 生成 / 视觉 / 后台任务）都不允许走 Claude，
 * 模型目录与下拉候选也不展示 Claude 提供方/模型（含名字里带 Claude 系模型名的）。
 *
 * 判定规则（不区分大小写）：
 *   claude / anthropic / sonnet / opus / haiku
 * 命中 provider 的 id/name、model 的 id/name、或两者组合任一 → 视为 Claude，拒绝/过滤。
 *
 * @module dsh-bnnqqbot/model/claude-guard
 */

/** 命中即视为 Claude 系列（含 Anthropic 及 Claude 模型家族名） */
export const CLAUDE_RE = /claude|anthropic|sonnet|opus|haiku/i;
/** 错误码 */
export const CLAUDE_BLOCK_CODE = 'CLAUDE_BLOCKED';
/** 统一提示 */
export const CLAUDE_BLOCK_MESSAGE = 'Claude 模型已被全局禁用：不允许使用、读取本仓库，也不允许在 QQ Bot / 插件的任何 LLM 调用中使用。';

/**
 * 任意文本是否含 Claude 标识（数组/对象会展开常见字段）。
 * @param {...any} values
 * @returns {boolean}
 */
export function isClaudeText(...values) {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      if (isClaudeText(...value)) return true;
      continue;
    }
    if (typeof value === 'object') {
      if (isClaudeText(value.id, value.name, value.label, value.displayName, value.title, value.model, value.provider)) return true;
      continue;
    }
    if (CLAUDE_RE.test(String(value))) return true;
  }
  return false;
}

/** 归一 provider 描述（string 或 {id,name}） */
export function providerOf(provider) {
  if (typeof provider === 'string') return { id: provider, name: provider };
  if (!provider || typeof provider !== 'object') return { id: '', name: '' };
  return {
    id: String(provider.id ?? provider.provider ?? ''),
    name: String(provider.name ?? provider.label ?? provider.displayName ?? ''),
    raw: provider,
  };
}

/** provider 是否是 Claude 系（id/name 任一含 Claude 标识；名字里带 Claude 模型名的也命中） */
export function isClaudeProvider(provider) {
  const p = providerOf(provider);
  return isClaudeText(p.id, p.name);
}

/** model 是否是 Claude 系（provider 或 model 的 id/name 任一命中） */
export function isClaudeModel(model, provider = '') {
  if (isClaudeProvider(provider)) return true;
  if (model && typeof model === 'object') {
    return isClaudeText(model.id, model.name, model.label, model.displayName, model.model);
  }
  return isClaudeText(model);
}

/** 过滤 provider 列表（保留原始条目形态） */
export function filterProviders(providers) {
  if (!Array.isArray(providers)) return [];
  return providers.filter((p) => !isClaudeProvider(p));
}

/** 过滤某 provider 下的 model 列表 */
export function filterModels(provider, models) {
  if (isClaudeProvider(provider)) return [];
  if (!Array.isArray(models)) return [];
  return models.filter((m) => !isClaudeModel(m, provider));
}

/**
 * 校验路由是否被禁用。
 * @param {{provider?:string, model?:string}} route
 * @returns {{blocked:boolean, code?:string, message?:string}}
 */
export function checkRoute(route) {
  if (!route || typeof route !== 'object') return { blocked: false };
  if (isClaudeModel(route.model, route.provider ?? '')) {
    return { blocked: true, code: CLAUDE_BLOCK_CODE, message: CLAUDE_BLOCK_MESSAGE };
  }
  return { blocked: false };
}

/** 不安全（Claude）的路由返回 null，供解析链跳过 */
export function safeRoute(route) {
  const r = checkRoute(route);
  return r.blocked ? null : route;
}

export default {
  CLAUDE_RE,
  CLAUDE_BLOCK_CODE,
  CLAUDE_BLOCK_MESSAGE,
  isClaudeText,
  isClaudeProvider,
  isClaudeModel,
  filterProviders,
  filterModels,
  checkRoute,
  safeRoute,
};
