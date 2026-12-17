/**
 * base/tools/register — 把工具注册给宿主
 *
 * 官方走 `ctx.get('tools')` + `tools.register(definition)`（见官方
 * media/send-file-tool.js）。之前我们的 29 个基础工具和模块工具**只造不注册**，
 * 模型完全调不到 —— 能力都在，就是没接上。
 *
 * @module dsh-bnnqqbot/base/tools/register
 */
import { defineTool, assertSupportedJsonSchema } from '@deepseek-ai/dsh-tools';

/**
 * 工具分类。
 *
 * 43 个工具对模型是负担，按类可关：
 *   · read  —— 只读（read_* / list_data / qqbot_group_info）
 *   · write —— 会改盘或改平台状态（write_* / data_* / qqbot_recall / qqbot_mute
 *              / qqbot_join / qqbot_menu —— 后两个既有查询也有写动作，整体归 write）
 *   · play  —— 玩法（play_* / checkin_status）
 *
 * @param {string} name 工具名
 * @returns {'read'|'write'|'play'}
 */
export function classifyTool(name) {
  const n = String(name || '');
  if (/^play_|^checkin_/.test(n)) return 'play';
  if (/^write_|^data_|^qqbot_(recall|mute|join|menu)$/.test(n)) return 'write';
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

/**
 * 给模块工具构造调用者门禁帮手（挂到 run 的第二参数 callCtx.actor）。
 *
 * 模块不能 import 宿主 lib；但写工具需要「真实发起人 / 是否主人 / 规则门禁」。
 * 这里把基础层解析结果包成纯函数交给模块，身份只信会话记录（caller），
 * 不信任模型传的 requested_by。
 *
 * @param {object|null} caller base.getCaller(agent) 的结果
 * @param {object} deps 工具依赖（getCaller/isOwner/canManage/ownerIds/rules）
 */
export function makeToolActor(caller, deps) {
  const rules = () => { try { return deps && typeof deps.rules === 'function' ? deps.rules() : {}; } catch { return {}; } };
  return {
    caller: caller && typeof caller === 'object' ? caller : null,
    /** 本次操作的发起人：系统回合为空串（fail-closed）；有真实发送者就用他；否则退回参数。 */
    requestedBy: (args) => {
      if (caller && caller.system === true) return '';
      if (caller && caller.senderId) return String(caller.senderId);
      return String((args && args.requested_by) ?? '');
    },
    isOwner: (id) => {
      try { return !!(deps && typeof deps.isOwner === 'function' && deps.isOwner(String(id ?? ''))); } catch { return false; }
    },
    canManage: (id) => {
      try { return !!(deps && typeof deps.canManage === 'function' && deps.canManage(String(id ?? ''))); } catch { return false; }
    },
    ownerIds: () => {
      try { return deps && typeof deps.ownerIds === 'function' ? deps.ownerIds().map(String) : []; } catch { return []; }
    },
    rules,
  };
}

/**
 * 把模块工具统一成宿主可注册的 definition。
 *
 * 两类来源：
 *   · 基础工具 / 已编译 definition（parameters 已是 object schema 且 output.schema 通过宿主校验）→ 原样
 *   · 迁移来的裸 execute 定义（output.schema 里仍是作者写法，例如属性里的 required:true，
 *     宿主 assertSupportedJsonSchema 只认对象层 required 数组）→ 过一遍 defineTool 编译
 *   · { name, run } 的模块工具 → wrapModuleTool
 *
 * 这一步是必须的：宿主 tools.register 会校验 output.schema，裸定义会被直接拒掉
 * （2026-12-17 真机重启实测：57 个工具只注册上 40 个，17 个迁移工具全失败）。
 *
 * @param {object} spec
 * @returns {object}
 */
export function ensureHostDefinition(spec) {
  if (!spec || typeof spec.execute !== 'function') return spec;
  // 已经通过宿主校验的 definition（如 base/tools 里的 defineTool 产物）原样返回
  try {
    if (spec.parameters && spec.parameters.type === 'object' && spec.parameters.properties && typeof spec.parameters.properties === 'object') {
      assertSupportedJsonSchema(spec.output && spec.output.schema);
      return spec;
    }
  } catch { /* 落到下面重建 */ }
  // 裸 execute 定义：用宿主 defineTool 重新编译参数与输出 schema
  return defineTool({
    name: spec.name,
    description: String(spec.description ?? ''),
    parameters: spec.parameters || {},
    output: spec.output || { schema: { type: 'object', additionalProperties: true, properties: {} }, render: (_a, v) => [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v ?? {}) }] },
    execute: spec.execute,
    ...(Number.isFinite(Number(spec.timeoutMs)) && Number(spec.timeoutMs) > 0 ? { timeoutMs: Number(spec.timeoutMs) } : {}),
  });
}

export function wrapModuleTool(spec) {
  // 模块可以自定义 output.render（给人看的文案）；不写就用通用 JSON 展示。
  // 模块不能 import 宿主 SDK（Bot/modules 解析不到包），所以定义由这里造。
  const customRender = spec.output && typeof spec.output.render === 'function' ? spec.output.render : null;
  return defineTool({
    name: spec.name,
    description: String(spec.description ?? ''),
    parameters: normalizeParameters(spec.parameters),
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: customRender
        ? (args, value) => customRender(args, value)
        : (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value ?? {}) }],
    },
    async execute(args, exec) {
      // 模块工具声明的门禁（spec.gate）：
      //   · 'owner'  → 只有主人能调（按真实调用者，不信任模型传参）
      //   · 'self'   → 只能操作调用者自己的 user_id（模型传别人的 openid 会被拒）
      //   · 其它/缺省 → 模块自行判定
      // 规则 gates.owner=anyone 时 owner 门禁放开；调用者身份来自 base.getCaller。
      const gate = String(spec.gate ?? '');
      const deps = spec.deps;
      const caller = deps && typeof deps.getCaller === 'function' ? deps.getCaller(exec?.agent) : null;
      // 第二个参数把真实调用者与执行上下文交给模块工具（run(args, { caller, exec })）：
      //   · caller 判身份优先用它，不要只信模型传的 requested_by
      //   · exec 用于 deferContext（把画面/附件注入本轮模型上下文）等宿主能力
      const callCtx = {
        caller: caller && typeof caller === 'object' ? caller : null,
        exec: exec ?? null,
        actor: makeToolActor(caller, deps),
      };
      const run = () => spec.run(args ?? {}, callCtx);
      if (gate !== 'owner' && gate !== 'self' && gate !== 'play') return run();
      if (!deps) return run();
      if (!caller || caller.system === true || !caller.senderId) {
        return { ok: false, error: '认不出是谁在调用（拿不到会话里的发送者），不能执行该操作', kind: 'no_caller' };
      }
      const rules = (() => { try { return deps.rules ? deps.rules() : {}; } catch { return {}; } })();
      const isOwner = typeof deps.isOwner === 'function' ? deps.isOwner(caller.senderId) === true : false;
      if (gate === 'owner') {
        if (rules['gates.owner'] !== 'anyone' && !isOwner) {
          return { ok: false, error: '这个操作只有主人能做', kind: 'not_owner' };
        }
        return run();
      }
      // self / play：只能操作调用者自己（play 还受 gates.play 规则约束）
      const claimed = String((args && (args.user_id ?? args.userId ?? args.openid)) ?? '').trim();
      if (gate === 'play') {
        const playGate = rules['gates.play'] || 'self';
        if (playGate === 'anyone') return run();
        if (claimed && claimed !== String(caller.senderId)) {
          if (playGate === 'owner_proxy' && isOwner) return run();
          return { ok: false, error: '只能给自己玩；替别人玩需要主人操作', kind: 'not_self' };
        }
        return run();
      }
      if (claimed && claimed !== String(caller.senderId)) {
        return { ok: false, error: '只能操作自己的数据', kind: 'not_self' };
      }
      return run();
    },
  });
}

/**
 * 把任意返回值压成「无损 JSON」。
 *
 * 为什么必须有：`run_code`（PTC 运行时）对程序返回值做严格校验 ——
 * 只接受 null/布尔/有限数/字符串/纯数组/纯对象，且不允许循环引用、
 * 不允许 undefined、不允许 -0/NaN/Infinity、不允许 Date/Map/Class 实例。
 * 工具只要返回了其中一个（比如 `new Date()`、`undefined` 字段、
 * 或某个内部对象的实例），整段程序就以
 * `code run failed (invalid-output): program completion must be lossless JSON` 失败。
 *
 * 这类失败的报错在群里毫无意义（模型看不懂、群友更看不懂），
 * 所以在**工具出口**统一压一次：工具的实现怎么写都不会把 run_code 搞崩。
 *
 * @param {unknown} value
 * @param {number} [depth]
 * @returns {unknown} 可直接 JSON.stringify 的值
 */
export function toLosslessJson(value, depth = 0) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : String(value);
  if (t === 'undefined' || t === 'function' || t === 'symbol' || t === 'bigint') return undefined;
  if (depth > 8) return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return '<Buffer ' + value.length + ' bytes>';
  if (Array.isArray(value)) {
    // ⚠️ 不能用 value.map()：稀疏数组（[1, , 3]）的 map 会**跳过空洞**，
    //    结果仍然是稀疏数组，PTC 判 "cannot encode a sparse JSON array" 直接失败。
    //    必须按下标显式遍历，把空洞补成 null。
    const out = [];
    for (let i = 0; i < value.length; i++) {
      const v = toLosslessJson(value[i], depth + 1);
      out.push(v === undefined ? null : v);
    }
    return out;
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const conv = toLosslessJson(v, depth + 1);
      if (conv !== undefined) out[k] = conv;
    }
    return out;
  }
  return String(value);
}

/**
 * 包一层 execute：返回值先过 toLosslessJson。
 *
 * 只包 execute，不动 render / presentResult —— 那两个是给**人**看的，
 * 可以返回任意结构，PTC 不校验它们。
 *
 * @param {object} definition defineTool 出来的工具定义
 * @returns {object} 同名、execute 已加固的新定义
 */
export function withLosslessOutput(definition) {
  if (!definition || typeof definition.execute !== 'function') return definition;
  const run = definition.execute;
  return {
    ...definition,
    async execute(args, exec) {
      const value = await run(args, exec);
      const safe = toLosslessJson(value);
      return safe === undefined ? {} : safe;
    },
  };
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
        const d = toolsRegistry.register(withLosslessOutput(definition));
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
      const definition = typeof spec.execute === 'function' ? ensureHostDefinition(spec) : wrapModuleTool(spec);
      const d = toolsRegistry.register(withLosslessOutput(definition));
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
