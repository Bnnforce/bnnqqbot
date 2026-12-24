/**
 * modules/loader — 加载模块并收集注册
 *
 * ⚠️ 安全：JS 模块无沙箱，可以 import node:fs。防护靠
 *    手动放置 + 显式启用 + 单模块失败隔离。
 *
 * 模块能注册：
 *   ctx.command({ name, description, run(ctx) })   斜杠命令
 *   ctx.tool({ name, description, schema, run })   模型工具
 *   ctx.task({ id, everyMs, run })                 定时任务
 *   ctx.on(type, fn)                               事件
 *   ctx.cap(name, fn)                              能力（给扩展包）
 *   ctx.asset(name)                                读模块内 assets/
 *
 * 模块拿到的基础设施：
 *   ctx.log / ctx.rng / ctx.config / ctx.store（读写自己的数据）
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanModules } from './scan.js';
import { isEnabled } from './state.js';
import { createModuleData } from '../data/module-data.js';
import { createPolicy } from './policy.js';
import { readModuleConfig, saveModuleConfig, sanitizeFields, defaultsOf } from './config-store.js';
import { isFeatureEnabled } from './feature-toggles.js';
import { isToolEnabled } from './tool-toggles.js';

const LOADED = new Map();

function defaultRng() {
  return {
    int: (a, b) => a + Math.floor(Math.random() * (b - a + 1)),
    pick: (list) => (list && list.length ? list[Math.floor(Math.random() * list.length)] : null),
    weighted: (pairs) => {
      const total = (pairs || []).reduce((s, p) => s + Number(p[1] || 0), 0);
      if (!total) return null;
      let r = Math.random() * total;
      for (const [v, w] of pairs) { r -= Number(w || 0); if (r <= 0) return v; }
      return pairs[pairs.length - 1][0];
    },
  };
}

/**
 * 造模块 ctx。
 *
 * @param {{meta:object, sink:object, logger:object, dataRoot:string}} p
 */
export function makeCtx({ meta, sink, logger, dataRoot, opts = {}, base = null, subScopeIds = null }) {
  const log = (level) => (msg) => {
    try { logger?.[level]?.('[模块 ' + meta.id + '] ' + String(msg)); } catch { /* ignore */ }
  };
  const owned = { commands: [], tools: [], tasks: [], caps: [], events: [], disposers: [] };
  // 合并包 ctx.scope 子引擎 id：卸载时要按这些 id 一并清 sink 注册
  const scopeIds = subScopeIds || new Set();
  // 模块配置：defineConfig 声明的字段表；值实时从 {dataRoot}/config/modules/<id>.json 读
  let configFields = [];
  let configSpec = null;
  const configOf = () => readModuleConfig(dataRoot, meta.id, configFields);
  /** 模块级能力注册表（跨模块共享；base.provide/capability 同一张表）。 */
  const provide = (name, api) => {
    const n = String(name || '').trim();
    if (!n) return { ok: false, error: '能力名不能为空' };
    const reg = base && typeof base.provide === 'function' ? base.provide(n, api) : null;
    sink.caps[n] = api;
    owned.caps.push(n);
    const dispose = () => {
      try { if (reg && typeof reg.dispose === 'function') reg.dispose(); } catch { /* ignore */ }
      try { if (sink.caps && sink.caps[n] === api) delete sink.caps[n]; } catch { /* ignore */ }
    };
    owned.disposers.push(dispose);
    return { ok: true, name: n, dispose };
  };
  const requireCap = (name) => {
    try {
      if (base && typeof base.capability === 'function') {
        const hit = base.capability(String(name || ''));
        if (hit !== undefined) return hit;
      }
    } catch { /* fallthrough */ }
    return sink.caps ? sink.caps[String(name || '')] : undefined;
  };

  return {
    id: meta.id,
    version: meta.version,
    logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') },

    /**
     * 子作用域（给「合并包」用）。
     *
     * 合并包把多个原模块收进一个模块目录，但仍要让每个子引擎保持：
     *   · 自己的数据命名空间（content/modules/<原 id>/）
     *   · 自己的配置（config/modules/<原 id>.json）
     *   · 自己的日志前缀
     * 同时命令/工具/任务/能力注册都进**同一个** sink（所以外面看到的还是一个模块）。
     *
     * 卸载时子作用域的 disposer 会随父模块一起回收。
     *
     * @param {string} subId 子引擎 id（沿用原模块 id，旧数据目录可直接续用）
     */
    /** 本模块及其所有子作用域 id（合并包卸载用） */
    subScopeIds: scopeIds,
    scope(subId) {
      const childId = String(subId || '').trim();
      if (!childId) throw new Error('ctx.scope 需要子 id');
      if (!scopeIds.has(childId)) scopeIds.add(childId);
      const child = makeCtx({ meta: { ...meta, id: childId }, sink, logger, dataRoot, opts, base, subScopeIds: scopeIds });
      owned.disposers.push(() => {
        for (const dispose of [...(child.owned?.disposers || [])].reverse()) {
          try { dispose(); } catch { /* 子引擎卸载失败不影响其它 */ }
        }
      });
      return child;
    },

    command(spec) {
      if (!spec || !spec.name || typeof spec.run !== 'function') throw new Error('command 需要 name 与 run');
      const item = { ...spec, module: meta.id };
      sink.commands.push(item);
      owned.commands.push(String(Array.isArray(spec.name) ? spec.name[0] : spec.name));
      const d = { name: spec.name, dispose() { const i = sink.commands.indexOf(item); if (i >= 0) sink.commands.splice(i, 1); } };
      owned.disposers.push(d.dispose);
      return d;
    },

    tool(spec) {
      // 两种写法：
      //   · { name, run(args, callCtx) }   模块工具（由 register 包装成宿主 definition）
      //   · { name, execute(args, exec) }  自带完整宿主语义的定义（含 output.schema/render）
      if (!spec || !spec.name || (typeof spec.run !== 'function' && typeof spec.execute !== 'function')) {
        throw new Error('tool 需要 name 与 run（或 execute）');
      }
      // 工具开关（tools.<name>）：关掉后不注册（模型看不到）
      if (!isToolEnabled(dataRoot, spec.name)) {
        try { logger?.info?.('[工具] 已关闭，跳过 ' + spec.name); } catch { /* ignore */ }
        return;
      }
      if (sink.toolNames.has(spec.name)) throw new Error('工具重名：' + spec.name);
      sink.toolNames.add(spec.name);
      const item = {
        ...spec,
        module: meta.id,
        // 门禁依赖（wrapModuleTool 判调用者/主人用；模块不直接碰）
        deps: {
          getCaller: (agent) => { try { return base && typeof base.getCaller === 'function' ? base.getCaller(agent) : null; } catch { return null; } },
          isOwner: (id) => { try { return base && typeof base.isOwner === 'function' ? base.isOwner(id) === true : false; } catch { return false; } },
          canManage: (id) => { try { return base && typeof base.canManage === 'function' ? base.canManage(id) === true : false; } catch { return false; } },
          ownerIds: () => { try { return base && typeof base.ownerIds === 'function' ? base.ownerIds() : []; } catch { return []; } },
          rules: () => { try { return base && typeof base.rules === 'function' ? base.rules() : {}; } catch { return {}; } },
          // 当前会话所在群（跨群隔离：模块工具不填 group_id 时落在这里，模型不持有群号）
          currentGroupId: (agent) => {
            try {
              const c = base && typeof base.getCaller === 'function' ? base.getCaller(agent) : null;
              if (!c || c.system === true || c.scope !== 'group' || !c.targetId) return '';
              return String(c.targetId);
            } catch { return ''; }
          },
        },
      };
      sink.tools.push(item);
      owned.tools.push(spec.name);
      const d = {
        name: spec.name,
        dispose() {
          const i = sink.tools.indexOf(item); if (i >= 0) sink.tools.splice(i, 1);
          sink.toolNames.delete(String(spec.name));
        },
      };
      owned.disposers.push(d.dispose);
      return d;
    },

    task(spec) {
      if (!spec || !spec.id || typeof spec.run !== 'function') throw new Error('task 需要 id 与 run');
      if (sink.taskIds.has(spec.id)) throw new Error('任务 id 重复：' + spec.id);
      sink.taskIds.add(spec.id);
      const item = { ...spec, module: meta.id };
      sink.tasks.push(item);
      owned.tasks.push(spec.id);
      const d = {
        id: spec.id,
        dispose() {
          const i = sink.tasks.indexOf(item); if (i >= 0) sink.tasks.splice(i, 1);
          sink.taskIds.delete(String(spec.id));
        },
      };
      owned.disposers.push(d.dispose);
      return d;
    },

    /**
     * 注册 system prompt 段（模块给模型加指令）。
     *
     * @param {{name:string, order?:number, text:string|Function}} spec
     */
    prompt(spec) {
      if (!spec || !spec.name) throw new Error('prompt 需要 name');
      const item = { ...spec, module: meta.id };
      sink.prompts.push(item);
      owned.prompts = owned.prompts || [];
      owned.prompts.push(spec.name);
      const d = { name: spec.name, dispose() { const i = sink.prompts.indexOf(item); if (i >= 0) sink.prompts.splice(i, 1); } };
      owned.disposers.push(d.dispose);
      return d;
    },

    on(type, fn) {
      const t = String(type);
      const item = { type: t, fn, module: meta.id };
      sink.events.push(item);
      owned.events.push(t);
      // 之前只记录不订阅 —— 模块写 ctx.on(...) 其实从来没被调用过。
      // 现在真挂到 base.bus，并返回 disposer 供卸载。
      let off = null;
      try { if (base && base.bus && typeof base.bus.on === 'function') off = base.bus.on(t, fn); }
      catch (e) { log('warn')('事件订阅失败 ' + t + '：' + (e instanceof Error ? e.message : String(e))); }
      const d = {
        type: t,
        dispose() {
          const i = sink.events.indexOf(item); if (i >= 0) sink.events.splice(i, 1);
          try { if (typeof off === 'function') off(); } catch { /* ignore */ }
        },
      };
      owned.disposers.push(d.dispose);
      return d;
    },

    cap(name, fn) {
      const n = String(name);
      sink.caps[n] = fn;
      owned.caps.push(n);
      const d = { name: n, dispose() { try { delete sink.caps[n]; } catch { /* ignore */ } } };
      owned.disposers.push(d.dispose);
      return d;
    },

    asset(name) {
      try {
        const base = meta.form === 'dir' ? meta.path : join(meta.path, '..');
        const safe = String(name).replace(/\.\./g, '').replace(/^\/+/, '');
        const f = join(base, 'assets', safe);
        return existsSync(f) ? readFileSync(f, 'utf8') : '';
      } catch { return ''; }
    },

    /** 权限门禁（模块工具判身份用）。 */
    /** 基础层：数据 / 事件 / 调度 / LLM / 账本 / 权限。 */
    base,

    /**
     * 权限门禁：优先跟基础层的活体主人解析器走（配置 + 面板名单合并），
     * 没有基础层时退回静态 owners（老行为）。
     */
    policy: (() => {
      const p = createPolicy(opts.owners || []);
      if (base && typeof base.isOwner === 'function') {
        p.isOwner = (openid) => {
          try { return base.isOwner(openid) === true; } catch { return false; }
        };
        try {
          Object.defineProperty(p, 'owners', { get: () => (typeof base.ownerIds === 'function' ? base.ownerIds() : (opts.owners || [])), enumerable: true, configurable: true });
        } catch { /* ignore */ }
      }
      return p;
    })(),

    /** 模块自己的数据（隔离在 {dataRoot}/modules/<id>/）。 */
    /** 模块数据：由数据层统一落 content/modules/<id>/（隔离 + 越界拒绝） */
    data: createModuleData({ dataRoot, moduleId: meta.id }),

    rng: defaultRng(),
    /**
     * 模块配置（声明式）：`ctx.defineConfig({ title, fields })` 声明字段，
     * 之后 `ctx.config` 实时读当前值（改完下一条命令/工具立即生效）。
     */
    get config() { return configOf(); },
    /** 声明模块配置字段（面板「模块」Tab 自动渲染表单）。 */
    defineConfig(spec) {
      const fields = sanitizeFields(spec && spec.fields);
      configFields = fields;
      configSpec = {
        title: String(spec?.title || meta.name || meta.id),
        fields,
        defaults: defaultsOf(fields),
      };
      sink.configs = sink.configs || {};
      sink.configs[meta.id] = configSpec;
      return {
        fields: configFields,
        read: () => configOf(),
        save: (patch) => saveModuleConfig({ dataRoot, id: meta.id, fields: configFields, patch }),
      };
    },
    /** 读/改自己的配置（等价于 ctx.config / defineConfig().save）。 */
    saveConfig(patch) {
      return saveModuleConfig({ dataRoot, id: meta.id, fields: configFields, patch });
    },

    /**
     * 文本生成（走宿主 LLM；不直连模型 SDK）。
     *   ctx.llm.generate({ system, user, maxTokens, source }) → { ok, text } | { ok:false, error }
     *   ctx.llm.available() → boolean
     */
    llm: {
      available: () => {
        try { return !!(base && typeof base.generateText === 'function' && base.llmService); } catch { return false; }
      },
      generate: async (req = {}) => {
        try {
          if (!base || typeof base.generateText !== 'function') return { ok: false, error: 'NO_LLM' };
          return await base.generateText(req);
        } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      },
    },

    /**
     * 发卡片/图片/按钮（基础层 play 门面；模块不直接碰 bot）。
     *   ctx.card.send(cmdCtx, { title, body, buttons, perRow })
     *   ctx.card.image(cmdCtx, path) / imageCard(cmdCtx, path, card)
     *   ctx.card.keyboard / markdown / button / navButton
     */
    card: {
      send: (cmdCtx, card) => {
        try { return base && base.play ? base.play.sendCard(cmdCtx, card) : Promise.resolve({ ok: false, error: '无卡片能力' }); }
        catch (e) { return Promise.resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
      },
      image: (cmdCtx, filePath) => {
        try { return base && base.play ? base.play.sendImage(cmdCtx, filePath) : Promise.resolve({ ok: false, error: '无图片能力' }); }
        catch (e) { return Promise.resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
      },
      sendMedia: (cmdCtx, filePath) => {
        try { return base && base.play && base.play.sendMedia ? base.play.sendMedia(cmdCtx, filePath) : Promise.resolve({ ok: false, error: '无媒体能力' }); }
        catch (e) { return Promise.resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
      },
      imageCard: (cmdCtx, filePath, card) => {
        try { return base && base.play ? base.play.sendImageCard(cmdCtx, filePath, card) : Promise.resolve({ ok: false, error: '无图片卡片能力' }); }
        catch (e) { return Promise.resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
      },
      keyboard: (buttons, perRow) => {
        try { return base && base.play ? base.play.keyboard(buttons, perRow) : null; } catch { return null; }
      },
      markdown: (o) => {
        try { return base && base.play ? base.play.markdown(o) : ''; } catch { return ''; }
      },
      button: (o) => {
        try { return base && base.play ? base.play.button(o) : null; } catch { return null; }
      },
      navButton: (o) => {
        try { return base && base.play ? base.play.navButton(o) : null; } catch { return null; }
      },
    },

    /**
     * 注册「每轮动态上下文」：每次组 prompt 时调用 text(scope, peerId, now)，
     * 返回一段文本注入模型（空串则不注入）。适合生活状态/情绪/自定义状态。
     *   ctx.turnContext({ name: 'qqbot:mood', order: 150, text: (scope, peerId, now) => '…' })
     */
    turnContext(spec) {
      if (!spec || !spec.name || typeof spec.text !== 'function') throw new Error('turnContext 需要 name 与 text(scope, peerId, now)');
      const item = { ...spec, module: meta.id };
      sink.contexts = sink.contexts || [];
      sink.contexts.push(item);
      owned.contexts = owned.contexts || [];
      owned.contexts.push(String(spec.name));
      // 同步挂到基础层：prompt/install 每次组包从 base.turnContexts() 取（模块热挂载也能生效）
      let offBase = null;
      try { if (base && typeof base.registerTurnContext === 'function') offBase = base.registerTurnContext(item); } catch { /* ignore */ }
      const d = {
        name: spec.name,
        dispose() {
          const i = sink.contexts.indexOf(item); if (i >= 0) sink.contexts.splice(i, 1);
          try { if (offBase && typeof offBase.dispose === 'function') offBase.dispose(); } catch { /* ignore */ }
        },
      };
      owned.disposers.push(d.dispose);
      return d;
    },

    /**
     * 注册「轮末钩子」：她说完一轮后调用，payload = { scope, targetId, sessionId, herText, userText, latencyMs, now }。
     * 适合情绪漂移/统计/自定义记录；单个钩子抛错不影响其它。
     */
    onTurnEnd(fn) {
      if (typeof fn !== 'function') throw new Error('onTurnEnd 需要函数');
      const item = { fn, module: meta.id };
      sink.turnEnds = sink.turnEnds || [];
      sink.turnEnds.push(item);
      owned.turnEnds = owned.turnEnds || [];
      owned.turnEnds.push(fn);
      let offBase = null;
      try { if (base && typeof base.registerTurnEnd === 'function') offBase = base.registerTurnEnd(item); } catch { /* ignore */ }
      const d = {
        dispose() {
          const i = sink.turnEnds.indexOf(item); if (i >= 0) sink.turnEnds.splice(i, 1);
          try { if (offBase && typeof offBase.dispose === 'function') offBase.dispose(); } catch { /* ignore */ }
        },
      };
      owned.disposers.push(d.dispose);
      return d;
    },

    /** 暴露一个能力给其它模块（等价于 base.provide）。 */
    provide,
    /** 取其它模块暴露的能力（base.capability 优先）。 */
    require: requireCap,
    /**
     * 发事件到基础层总线（与其它模块共享；类型见 lib/base/events.js）。
     * 失败不抛，返回总线结果。
     */
    async emit(type, payload = {}) {
      try { return await (base && base.bus && typeof base.bus.emit === 'function' ? base.bus.emit(type, payload) : { ok: false, error: '无事件总线' }); }
      catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
    },
    dataRoot,
    owned,

    /**
     * 规则表（门禁与提示词同源；面板「规则」Tab 可调）。
     * 模块做权限判断时读这里，不要自己写死。
     */
    rules: () => {
      try { return base && typeof base.rules === 'function' ? base.rules() : {}; } catch { return {}; }
    },
    /** 管理准入（gates.owner=owner 时仅主人；=anyone 时所有人）。 */
    canManage: (userId, platform) => {
      try { return base && typeof base.canManage === 'function' ? base.canManage(userId, platform) === true : false; } catch { return false; }
    },
    /** 主人身份事实（不随 gates.owner 变化；★主人标记/数据归属用）。 */
    isOwner: (userId, platform) => {
      try { return base && typeof base.isOwner === 'function' ? base.isOwner(userId, platform) === true : false; } catch { return false; }
    },
    /** 内置功能开关（features.<engineId>；默认开，关掉后该引擎不注册） */
    featureEnabled: (id) => {
      try { return isFeatureEnabled(dataRoot, id); } catch { return true; }
    },
  };
}

/**
 * 加载全部启用模块。
 *
 * @param {{modulesRoot:string, dataRoot:string, logger:object, defaultEnabled?:boolean}} p
 * @returns {Promise<{loaded:Array, skipped:Array, errors:Array, sink:object}>}
 */
export async function loadModules({ modulesRoot, stateRoot = '', dataRoot, logger, defaultEnabled = false, owners = [], base = null, preloaded = null, sink = null, fixedBuiltin = false, skipBuiltin = false }) {
  const scanned = scanModules(modulesRoot);
  const outSink = sink || { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], configs: {}, toolNames: new Set(), taskIds: new Set() };
  const loaded = [];
  const skipped = [];
  const errors = scanned.errors.slice();
  const stateAt = stateRoot || modulesRoot;

  for (const meta of scanned.items) {
    // 用户目录里的内置副本跳过：内置功能已固化在插件内，从插件目录加载
    if (skipBuiltin && meta.builtin === true) { skipped.push({ id: meta.id, reason: '内置已在插件内加载' }); continue; }
    // 内置功能固化：不可通过模块状态停用（要关只能在 features 开关里关）
    if (!(fixedBuiltin && meta.builtin === true) && !isEnabled(stateAt, meta.id, { defaultEnabled, builtin: meta.builtin === true })) {
      skipped.push({ id: meta.id, reason: '未启用' });
      continue;
    }
    if (LOADED.has(meta.id)) { skipped.push({ id: meta.id, reason: '已加载' }); continue; }
    try {
      // 热重载事务：调用方已先 import 新版本并校验过了，这里直接用预加载模块，避免重复求值
      const mod = preloaded && typeof preloaded.get === 'function' && preloaded.get(meta.id)
        ? preloaded.get(meta.id)
        : await import(pathToFileURL(meta.entry).href + '?v=' + Date.now());
      const def = mod.default || mod;
      const register = typeof def.register === 'function' ? def.register : null;
      if (!register) throw new Error('模块没有导出 register(ctx)');
      const ctx = makeCtx({ meta, sink: outSink, logger, dataRoot, opts: { owners }, base });
      await register(ctx);
      LOADED.set(meta.id, { ...meta, ctx });
      loaded.push({
        id: meta.id,
        name: meta.name,
        version: meta.version,
        author: meta.author || '',
        description: meta.description || '',
        path: meta.path || '',
        dir: meta.form === 'dir' ? meta.path : (meta.path ? meta.path.replace(/\/index\.mjs$/, '') : ''),
        apiVersion: meta.apiVersion || '',
        builtin: meta.builtin === true,
        owned: ctx.owned,
      });
      logger?.info?.('[模块] 已加载 ' + meta.id + ' v' + meta.version);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push({ path: meta.path, error: meta.id + '：' + msg });
      logger?.warn?.('[模块] 加载失败 ' + meta.id + '：' + msg);
    }
  }
  return { loaded, skipped, errors, sink: outSink, root: scanned.root };
}

export function loadedModules() {
  return Array.from(LOADED.values());
}

/** 从「已加载」表里忘掉一个模块（热卸载用）。 */
/** 取某个已加载模块的 ctx（热卸载要靠它的 owned.disposers）。 */
export function getLoadedCtx(id) {
  const rec = LOADED.get(String(id));
  return rec && rec.ctx ? rec.ctx : null;
}

export function forgetLoaded(id) {
  return LOADED.delete(String(id));
}

export function resetLoaded() {
  LOADED.clear();
}
