/**
 * base/tools/register — 把工具注册给宿主
 *
 * 官方走 `ctx.get('tools')` + `tools.register(definition)`（见官方
 * media/send-file-tool.js）。之前我们的 29 个基础工具和模块工具**只造不注册**，
 * 模型完全调不到 —— 能力都在，就是没接上。
 *
 * @module dsh-bnnqqbot/base/tools/register
 */
import { defineTool } from '@deepseek-ai/dsh-tools';

/**
 * 工具分类。
 *
 * 43 个工具对模型是负担，按类可关：
 *   · read  —— 只读（read_* / list_data / qqbot_group_info）
 *   · write —— 会改盘（write_* / data_* / qqbot_recall / qqbot_mute）
 *   · play  —— 玩法（play_* / checkin_status）
 *
 * @param {string} name 工具名
 * @returns {'read'|'write'|'play'}
 */
export function classifyTool(name) {
  const n = String(name || '');
  if (/^play_|^checkin_/.test(n)) return 'play';
  if (/^write_|^data_|^qqbot_recall$|^qqbot_mute$/.test(n)) return 'write';
  return 'read';
}

/**
 * 把模块工具（`{name, description, parameters, run}`）包成官方 definition。
 *
 * @param {object} spec 模块 ctx.tool 收集到的条目
 * @returns {object} defineTool 出来的 definition
 */
/**
 * 参数格式归一化。
 *
 * 两种写法都支持：
 *   · 标准 JSON Schema：`{ type:'object', properties:{...}, required:['a'] }`
 *   · 简化属性表：`{ a: { type:'string', required:true, description:'…' } }`
 *
 * defineTool 只吃后者；直接把前者传进去会报
 * `unsupported JSON schema: parameters.type`（实测 10 个模块工具全挂）。
 *
 * @param {object} parameters
 * @returns {object} 简化属性表
 */
export function normalizeParameters(parameters) {
  if (!parameters || typeof parameters !== 'object') return {};
  if (parameters.type === 'object' && parameters.properties && typeof parameters.properties === 'object') {
    const required = Array.isArray(parameters.required) ? parameters.required : [];
    const out = {};
    for (const [name, schema] of Object.entries(parameters.properties)) {
      const s = schema && typeof schema === 'object' ? schema : {};
      const isRequired = required.includes(name) || s.required === true;
      const { required: _drop, ...rest } = s;
      out[name] = isRequired ? { ...rest, required: true } : rest;
    }
    return out;
  }
  return parameters;
}

export function wrapModuleTool(spec) {
  return defineTool({
    name: spec.name,
    description: String(spec.description ?? ''),
    parameters: normalizeParameters(spec.parameters),
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value ?? {}) }],
    },
    async execute(args) {
      return spec.run(args ?? {});
    },
  });
}

/**
 * 注册全部基础工具与模块工具。
 *
 * fail-soft：单个工具出错不影响其余。
 *
 * @param {{toolsRegistry:object, toolMakers:ReadonlyArray, deps:object, moduleTools:Array, logger:object}} p
 * @returns {{registered:number, failed:Array<{name:string, error:string}>}}
 */
export function registerAllTools({ toolsRegistry, toolMakers = [], deps, moduleTools = [], logger = console, allow } = {}) {
  // allow: { read?:false, write?:false, play?:false } —— 未给或 true 即注册
  const enabled = (group) => !allow || allow[group] !== false;
  const failed = [];
  /** 每个工具注册返回的 disposer —— 热卸载时要靠它撤掉 */
  const disposers = new Map();
  let registered = 0;
  let skipped = 0;
  if (!toolsRegistry || typeof toolsRegistry.register !== 'function') {
    return { registered: 0, failed: [{ name: '*', error: '宿主没有 tools 服务' }] };
  }

  for (const entry of toolMakers) {
    const make = entry && typeof entry.make === 'function' ? entry.make : entry;
    if (typeof make !== 'function') continue;
    try {
      const definition = make(deps);
      if (definition && definition.name) {
        if (!enabled(classifyTool(definition.name))) { skipped += 1; continue; }
        const d = toolsRegistry.register(definition);
        if (typeof d === 'function') disposers.set(definition.name, d);
        registered += 1;
      }
    } catch (error) {
      failed.push({ name: '(基础工具)', error: error instanceof Error ? error.message : String(error) });
    }
  }

  for (const spec of moduleTools) {
    if (!spec || !spec.name) continue;
    try {
      // 两种来源：
      //   · 基础工具（defineTool 出来的 definition，有 execute）
      //   · 模块工具（{ name, run } 的 spec）
      if (!enabled(classifyTool(spec.name))) { skipped += 1; continue; }
      const definition = typeof spec.execute === 'function' ? spec : wrapModuleTool(spec);
      const d = toolsRegistry.register(definition);
      if (typeof d === 'function') disposers.set(definition.name, d);
      registered += 1;
    } catch (error) {
      failed.push({ name: String(spec.name), error: error instanceof Error ? error.message : String(error) });
    }
  }

  if (failed.length > 0) {
    logger?.warn?.('[工具] ' + failed.length + ' 个注册失败：' + failed.slice(0, 3).map((f) => f.name + '(' + f.error.slice(0, 40) + ')').join(', '));
  }
  logger?.info?.('[工具] 已注册 ' + registered + ' 个（基础 ' + toolMakers.length + ' + 模块 ' + moduleTools.length + '）'
    + (skipped > 0 ? '，按开关跳过 ' + skipped + ' 个' : ''));
  return { registered, failed, skipped, disposers };
}
