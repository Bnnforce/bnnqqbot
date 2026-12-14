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
export function makeCtx({ meta, sink, logger, dataRoot, opts = {}, base = null }) {
  const log = (level) => (msg) => {
    try { logger?.[level]?.('[模块 ' + meta.id + '] ' + String(msg)); } catch { /* ignore */ }
  };
  const owned = { commands: [], tools: [], tasks: [], caps: [], events: [], disposers: [] };

  return {
    id: meta.id,
    version: meta.version,
    logger: { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') },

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
      if (!spec || !spec.name || typeof spec.run !== 'function') throw new Error('tool 需要 name 与 run');
      if (sink.toolNames.has(spec.name)) throw new Error('工具重名：' + spec.name);
      sink.toolNames.add(spec.name);
      const item = { ...spec, module: meta.id };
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

    policy: createPolicy(opts.owners || []),

    /** 模块自己的数据（隔离在 {dataRoot}/modules/<id>/）。 */
    /** 模块数据：由数据层统一落 content/modules/<id>/（隔离 + 越界拒绝） */
    data: createModuleData({ dataRoot, moduleId: meta.id }),

    rng: defaultRng(),
    config: {},
    dataRoot,
    owned,
  };
}

/**
 * 加载全部启用模块。
 *
 * @param {{modulesRoot:string, dataRoot:string, logger:object, defaultEnabled?:boolean}} p
 * @returns {Promise<{loaded:Array, skipped:Array, errors:Array, sink:object}>}
 */
export async function loadModules({ modulesRoot, dataRoot, logger, defaultEnabled = false, owners = [], base = null }) {
  const scanned = scanModules(modulesRoot);
  const sink = { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], toolNames: new Set(), taskIds: new Set() };
  const loaded = [];
  const skipped = [];
  const errors = scanned.errors.slice();

  for (const meta of scanned.items) {
    if (!isEnabled(modulesRoot, meta.id, { defaultEnabled, builtin: meta.builtin === true })) {
      skipped.push({ id: meta.id, reason: '未启用' });
      continue;
    }
    if (LOADED.has(meta.id)) { skipped.push({ id: meta.id, reason: '已加载' }); continue; }
    try {
      const mod = await import(pathToFileURL(meta.entry).href + '?v=' + Date.now());
      const def = mod.default || mod;
      const register = typeof def.register === 'function' ? def.register : null;
      if (!register) throw new Error('模块没有导出 register(ctx)');
      const ctx = makeCtx({ meta, sink, logger, dataRoot, opts: { owners }, base });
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
  return { loaded, skipped, errors, sink, root: scanned.root };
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
