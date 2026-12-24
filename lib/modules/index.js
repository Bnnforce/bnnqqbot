/**
 * modules/index — 模块系统入口
 *
 * 用法（在插件 apply 里）：
 *   const mods = await initModules({ config, logger, workspace });
 *   // mods.commands  交给 buildCommandList 拼接
 *   // mods.tools     逐个 ctx.tools.register
 *   // mods.caps      给扩展包调
 *
 * 为什么用 globalThis 传：官方插件的命令表在 gateway/middleware-setup 里构建，
 * 那里拿不到 apply 的局部变量。用 Symbol 桥传是最小侵入。
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, statSync, mkdirSync, cpSync, readFileSync, rmSync, renameSync } from 'node:fs';
import { loadModules, resetLoaded } from './loader.js';
import { clearPending } from './state.js';
import { initBase } from '../base/index.js';
import { resolveBotRoot } from '../shared/utils.js';
import { TOOL_MAKERS } from '../base/tools/index.js';
import { isToolEnabled } from './tool-toggles.js';

export const MODULES_SYMBOL = Symbol.for('dsh-bnnqqbot.modules.v1');
/** 基础层实例的全局槽（与 modules 同款做法，供 transport 投事件用）。 */
const BASE_SYMBOL = Symbol.for('dsh-bnnqqbot.base.v1');

/**
 * 读 module.prop 里的 version 字段（导出供自检使用）。
 *
 * 注意：读不到时返回空串，**不要在这里抛** —— 调用方按"版本未知"处理更安全。
 * 但异常要能被看见：之前这里 catch 全静默，掩盖了 readFileSync 忘了 import
 * 导致永远返回空的问题（2026-12-13 踩过）。
 */
export function readModuleVersion(propFile) {
  try {
    const text = readFileSync(propFile, 'utf8');
    for (const line of text.split('\n')) {
      if (line.startsWith('version=')) return line.slice('version='.length).trim();
    }
  } catch (error) {
    if (!(error && error.code === 'ENOENT')) {
      // 不是"文件不存在"就别装没事：类型错误、忘了 import 都会落到这里
      console.warn('[模块] 读版本失败 ' + propFile + '：' + (error instanceof Error ? error.message : String(error)));
    }
  }
  return '';
}

/** 比较语义化版本：a>b 返回 1，相等 0，a<b 返回 -1 */
export function compareVersion(a, b) {
  const pa = String(a).split('.').map((n) => Number(n) || 0);
  const pb = String(b).split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 解析模块目录：{workspace}/Bot/modules */
export function modulesRootOf(workspace) {
  return join(resolveBotRoot(workspace), 'modules');
}

/**
 * 把插件自带的模块复制到 Bot/modules（首次启动用）。
 *
 * 规则：**目标已存在就不覆盖** —— 用户可能改过，不能冲掉。
 *
 * @param {{workspace:string, logger?:object}} p
 * @returns {{copied:number, skipped:number, errors:Array}}
 */
export function autoInstallBuiltinModules({ workspace, logger } = {}) {
  const result = { copied: 0, skipped: 0, errors: [] };
  let srcRoot;
  try {
    srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'modules');
  } catch (error) {
    result.errors.push('定位插件模块目录失败：' + (error instanceof Error ? error.message : String(error)));
    return result;
  }
  if (!existsSync(srcRoot)) return result;

  const dstRoot = modulesRootOf(workspace);
  try {
    mkdirSync(dstRoot, { recursive: true });
  } catch (error) {
    result.errors.push('建模块目录失败：' + (error instanceof Error ? error.message : String(error)));
    return result;
  }

  for (const name of readdirSync(srcRoot)) {
    const src = join(srcRoot, name);
    try {
      if (!statSync(src).isDirectory()) continue;
      if (!existsSync(join(src, 'module.prop'))) continue;
      const dst = join(dstRoot, name);

      // 目标不存在 → 直接装
      if (!existsSync(dst)) {
        cpSync(src, dst, { recursive: true });
        result.copied += 1;
        continue;
      }

      // 目标已存在 → **按版本决定**。
      //
      // 原先的规则是"存在就跳过，怕冲掉用户改动"。问题是：内置模块的
      // 升级永远到不了 Bot/modules —— 插件包更新了，实际跑的还是旧模块，
      // 表现为"代码改了没生效"（2026-12-13 踩过：按钮改了样式，
      // 重启后还是旧的，因为 Bot/modules/play-hub 是昨天的）。
      //
      // 新规则：
      //   · 内置模块版本 > 本地版本 → 覆盖（带 .bak 备份）
      //   · 版本相同 → 跳过（可能用户改过）
      //   · 版本更低 → 跳过
      const srcVer = readModuleVersion(join(src, 'module.prop'));
      const dstVer = readModuleVersion(join(dst, 'module.prop'));
      if (!srcVer || !dstVer || compareVersion(srcVer, dstVer) <= 0) {
        result.skipped += 1;
        continue;
      }
      try {
        // 只覆盖代码与清单，保留用户的 _state.json 等数据文件。
        // 模块有子目录（如 lib/ 引擎文件）：升级必须整树同步，只拷 index.mjs
        // 会让新模块引用不到新拆出去的文件（阶段 5 迁入 lib/ 后尤其明显）。
        const walkRel = (dir, prefix, out) => {
          for (const n of readdirSync(dir)) {
            const full = join(dir, n);
            let st; try { st = statSync(full); } catch { continue; }
            const rel = prefix ? prefix + '/' + n : n;
            if (st.isDirectory()) walkRel(full, rel, out);
            else out.push(rel);
          }
          return out;
        };
        cpSync(join(src, 'module.prop'), join(dst, 'module.prop.bak-' + dstVer), { force: true });
        cpSync(join(src, 'module.prop'), join(dst, 'module.prop'), { force: true });
        const srcFiles = walkRel(src, '', []);
        for (const rel of srcFiles) {
          if (rel === 'module.prop') continue;
          const from = join(src, rel);
          const to = join(dst, rel);
          mkdirSync(dirname(to), { recursive: true });
          cpSync(from, to, { force: true });
        }
        // 清掉旧版本遗留、新版本已删除的代码文件（如 nar-life 1.x 的 gen.mjs / 已移除的子目录）。
        // 只清代码文件（.mjs/.js），保留 module.prop.bak-*、用户数据文件与其它资源。
        try {
          const known = new Set(srcFiles);
          const walkDst = (dir, prefix) => {
            for (const n of readdirSync(dir)) {
              const full = join(dir, n);
              let st; try { st = statSync(full); } catch { continue; }
              const rel = prefix ? prefix + '/' + n : n;
              if (st.isDirectory()) {
                walkDst(full, rel);
                // 空目录（旧代码目录）顺手删掉；失败不影响升级
                try { if (readdirSync(full).length === 0) rmSync(full, { recursive: false, force: true }); } catch { /* ignore */ }
                continue;
              }
              if (!/\.(mjs|js)$/.test(n)) continue;
              if (known.has(rel)) continue;
              rmSync(full, { force: true });
            }
          };
          walkDst(dst, '');
        } catch { /* 清理失败不影响升级 */ }
        result.updated = (result.updated ?? 0) + 1;
        logger?.info?.('[模块] 升级内置模块 ' + name + '：' + dstVer + ' → ' + srcVer);
      } catch (error) {
        result.errors.push(name + ' 升级失败：' + (error instanceof Error ? error.message : String(error)));
      }
    } catch (error) {
      result.errors.push(name + '：' + (error instanceof Error ? error.message : String(error)));
    }
  }
  // ── 退役清理：合并包上线后，旧的散装内置模块目录还留在 Bot/modules 里。
  //    它们仍带 module.prop（builtin=true），会被当成独立模块加载 → 命令/工具重复注册。
  //    这里把「插件已不再内置、但本地是 builtin」的目录移到 _retired/（不直接删，可恢复）。
  //    _retired 以 _ 开头，scanModules 会跳过，不会再被加载。
  try {
    const shipped = new Set();
    for (const name of readdirSync(srcRoot)) {
      if (existsSync(join(srcRoot, name, 'module.prop'))) shipped.add(name);
    }
    for (const name of readdirSync(dstRoot)) {
      if (name.startsWith('_') || name.startsWith('.')) continue;
      if (shipped.has(name)) continue;
      const propFile = join(dstRoot, name, 'module.prop');
      if (!existsSync(propFile)) continue;
      let builtin = false;
      try {
        builtin = /^builtin=true$/m.test(readFileSync(propFile, 'utf8')) || /\bbuiltin=true\b/.test(readFileSync(propFile, 'utf8'));
      } catch { continue; }
      if (!builtin) continue;
      try {
        const retired = join(dstRoot, '_retired');
        mkdirSync(retired, { recursive: true });
        renameSync(join(dstRoot, name), join(retired, name + '-' + Date.now()));
        result.retired = (result.retired ?? 0) + 1;
        logger?.info?.('[模块] 已退役内置模块 ' + name + '（合并进整合包）');
      } catch (error) {
        result.errors.push(name + ' 退役失败：' + (error instanceof Error ? error.message : String(error)));
      }
    }
  } catch (error) {
    result.errors.push('退役清理失败：' + (error instanceof Error ? error.message : String(error)));
  }
  if (result.copied > 0) logger?.info?.('[模块] 已自动安装 ' + result.copied + ' 个内置模块到 ' + dstRoot);
  return result;
}

/**
 * 初始化模块系统。
 *
 * @param {{config?:object, logger?:object, workspace?:string, defaultEnabled?:boolean}} p
 */
export async function initModules({ config = {}, logger = console, workspace, defaultEnabled = false } = {}) {
  if (config.modulesEnabled === false) {
    logger.info?.('[模块] 模块系统已关闭（config.modulesEnabled=false）');
    return { loaded: [], errors: [], sink: null, root: '' };
  }
  const ws = workspace || config.cwd || process.cwd();
  const base = initBase({ workspace: ws, logger, config });
  const root = modulesRootOf(ws);
  const dataRoot = base.dataRoot;
  // 4.0：内置模块固化 —— 直接从插件目录加载，不再复制到 Bot/modules，也不能卸载。
  //       Bot/modules 只放用户自己装的模块（其中的内置副本跳过，避免重复注册）。
  const builtinRoot = (() => {
    try { return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'modules'); } catch { return ''; }
  })();
  resetLoaded();
  const sink = { commands: [], tools: [], tasks: [], caps: {}, events: [], prompts: [], configs: {}, toolNames: new Set(), taskIds: new Set() };
  let r1 = { loaded: [], skipped: [], errors: [], sink, root: builtinRoot };
  if (builtinRoot && existsSync(join(builtinRoot, 'mem-pack', 'module.prop'))) {
    r1 = await loadModules({ modulesRoot: builtinRoot, stateRoot: root, dataRoot, logger, defaultEnabled: true, owners: config.ownerIds || [], base, sink, fixedBuiltin: true });
  }
  const r2 = await loadModules({ modulesRoot: root, stateRoot: root, dataRoot, logger, defaultEnabled, owners: config.ownerIds || [], base, sink, skipBuiltin: true });
  const r = {
    loaded: [...r1.loaded, ...r2.loaded],
    skipped: [...r1.skipped, ...r2.skipped],
    errors: [...r1.errors, ...r2.errors],
    sink, root,
  };
  // 模块已按最新状态加载完 —— 之前的「待重启」标记作废
  try { clearPending(root); } catch { /* ignore */ }
  // 基础工具（框架级工具）：注册给宿主
  const baseTools = [];
  for (const item of TOOL_MAKERS) {
    try {
      const deps = {
        ...base.deps,
        // 按当前平台取 API 门面（QQ → 官方 OpenAPI；OneBot → 适配器动作映射）；
        // 多平台并存时不能固定打 QQ 官方接口，否则 OneBot 会话里的管理工具必然失败。
        getApi: () => {
          try {
            if (typeof base.apiForPlatform === 'function') {
              const api = base.apiForPlatform();
              if (api) return api;
            }
          } catch { /* 回落 QQ 门面 */ }
          return base.qqApi ?? null;
        },
        getLastMsgId: (agent) => {
          try { return base.getLastMsgId?.(agent) ?? ''; } catch { return ''; }
        },
        getCaller: (agent) => {
          try { return base.getCaller?.(agent) ?? null; } catch { return null; }
        },
        isOwner: (id) => {
          try { return base.isOwner?.(id) === true; } catch { return false; }
        },
        ownerIds: () => {
          try { return base.ownerIds?.() ?? []; } catch { return []; }
        },
        canManage: (id) => {
          try { return base.canManage?.(id) === true; } catch { return false; }
        },
      };
      const t = item.make ? item.make(deps) : item(deps);
      // 工具开关（tools.<name>）：关掉后不注册
      if (t && t.name && isToolEnabled(dataRoot, t.name)) baseTools.push(t);
    } catch (e) {
      logger.warn?.('[工具] 注册失败：' + (e instanceof Error ? e.message : String(e)));
    }
  }
  logger.info?.('[工具] 基础工具 ' + baseTools.length + ' 个');

  // 把模块命令表交给基础层：卡片按钮上的「cmd:/签到」要能直接执行
  try { base.registerCommands(r.sink.commands); } catch { /* 基础层没这个方法就算了 */ }
  try { globalThis[BASE_SYMBOL] = base; } catch { /* ignore */ }
  const result = {
    base,
    baseTools,
    root: r.root,
    builtinRoot,
    loaded: r.loaded,
    skipped: r.skipped,
    errors: r.errors,
    commands: r.sink.commands,
    tools: r.sink.tools,
    tasks: r.sink.tasks,
    prompts: r.sink.prompts,
    caps: r.sink.caps,
    events: r.sink.events,
    configs: r.sink.configs || {},
    contexts: r.sink.contexts || [],
    turnEnds: r.sink.turnEnds || [],
    // 去重表必须暴露 —— 热卸载要清它们，不清的话重载会报「工具重名」「任务 id 重复」
    toolNames: r.sink.toolNames,
    taskIds: r.sink.taskIds,
  };
  try { globalThis[MODULES_SYMBOL] = result; } catch { /* ignore */ }
  logger.info?.('[模块] 已加载 ' + r.loaded.length + ' 个（命令 ' + r.sink.commands.length + ' / 工具 ' + r.sink.tools.length + '）');
  for (const e of r.errors) logger.warn?.('[模块] ' + e.error);
  return result;
}

/** 取已加载的模块结果（middleware-setup 用）。 */
/** QQBot 实例槽（官方 API 门面要用它发请求）。 */
const BOT_SYMBOL = Symbol.for('dsh-bnnqqbot.bot.v1');

/** 记录当前 QQBot 实例（gateway 创建后调用）。 */
export function registerQqBot(bot) {
    try { globalThis[BOT_SYMBOL] = bot ?? null; } catch { /* ignore */ }
}

/** 取当前 QQBot 实例（可能还没起来）。 */
export function currentQqBot() {
    return globalThis[BOT_SYMBOL] ?? null;
}

/** 当前基础层实例（给非模块代码取用，如内置管道）。 */
export function currentBase() {
    return globalThis[BASE_SYMBOL] ?? null;
}

export function currentModules() {
  try { return globalThis[MODULES_SYMBOL] || null; } catch { return null; }
}
