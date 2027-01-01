/**
 * ui/service — 面板端点实现
 *
 * 规范（对照官方 dsh-qqbot/lib/setup/index.js）：
 *   · 用 registerPluginRpc 挂宿主 /api 通道，**不注册 webServer 路由**
 *   · 来源围栏与浏览器认证由宿主施加，这里只做授权后的业务校验
 *   · 返回 rpcOk / rpcFailure 信封
 *
 * @module dsh-bnnqqbot/ui/service
 */
import { registerPluginRpc, rpcOk, rpcFailure } from '../rpc-carrier.js';
import { BNN_RPC_ENDPOINT, BNN_METHODS } from './rpc.js';
import { existsSync, readdirSync, statSync, readFileSync, writeFileSync, cpSync, mkdirSync, renameSync } from 'node:fs';
import { buildPersonaCached, resolvePersona } from '../persona/source.js';
import { exportBackup } from '../backup/export.js';
import { titleDiagnostics } from '../base/session-title.js';
import { readDiag, readDiagForPlatform, diagPath, diag } from '../transport/diag.js';
import { queryLogs, logInfo } from '../base/log.js';
import { listFeatureToggles, setFeatureEnabled, discoverFeatureIds } from '../modules/feature-toggles.js';
import * as knowledgeKind from '../base/kinds/knowledge.js';
import { readToolToggles, setToolEnabled, toolTogglesFile } from '../modules/tool-toggles.js';
import { join, resolve, sep, dirname, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { setEnabled, pendingOf } from '../modules/state.js';
import { currentModules } from '../modules/index.js';
import { listPersonas, readPersonaFile, writePersonaFile, removePersonaFile, selectPersona, importPersonaFiles, readPersonaZip } from './persona.js';
import { costSummary, resetCosts } from '../base/cost.js';
import { readMcpConfig, writeMcpConfig, sanitizeServer, mcpStatus } from '../mcp/index.js';
import { readMarketIndex, writeMarketIndex, fetchMarketIndex, fetchZip, sha256Of } from '../market/index.js';
import { unzipTo } from '../modules/zip.js';
import { extractDocumentText } from '../base/parse.js';
import { RULE_SPECS, RULE_GROUPS, normalizeRules } from '../rules/engine.js';
import { PLUGIN_VERSION } from '../shared/index.js';
import { resolveBotRoot } from '../shared/utils.js';
import { fileURLToPath } from 'node:url';
import { readModuleConfig, saveModuleConfig } from '../modules/config-store.js';
import { softReload, hotSwapAdapter, reloadState, isReloadEnabled, reloadSelf } from '../runtime/reload.js';
import { resolvePlatforms } from '../platform/settings.js';
import { createOneBot11Adapter } from '../platform/adapters/onebot11.js';
import { scanOneBotLocal } from '../platform/scan.js';
import { integrationsStatus } from '../integrations/status.js';
import { QQ_MENU_PRESET, qqMenuPresetItems } from '../base/qq-menu-preset.js';
import { checkItem, toOfficial } from '../base/tools/qqbot-menu.js';

/**
 * 造端点处理器。
 *
 * @param {{getBase:Function, getModules:Function, logger?:object}} deps
 */
/** 进程启动时间（用于面板显示 uptime；进程一直不重启时能看出「代码是旧的」）。 */
const PROCESS_STARTED_AT = Date.now();
/**
 * 磁盘上的 package.json 版本。
 *
 * 为什么需要：插件代码更新后，DSH 进程如果没重启，跑的还是旧代码 ——
 * 用户看到「新功能没生效」时，先确认「运行版本 vs 插件包版本」是否一致。
 */
function diskPluginVersion() {
    try {
        const pkgPath = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json');
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        return String(pkg.version || '');
    }
    catch {
        return '';
    }
}
/**
 * 路径推导（纯函数）：输入 → 展开 ~ → 相对解析 → 规范化 → Bot 根 → 存在性。
 *
 * @param {string} raw 用户输入（可空）
 * @param {string} workspace 解析相对路径的基准
 * @returns {{ok:boolean,error?:string,input?:string,resolved?:string,botRoot?:string,exists?:boolean,isDir?:boolean,parent?:string,parentExists?:boolean,insideBot?:boolean,hint?:string,steps?:Array<{label:string,path:string,note?:string}>}}
 */
export function derivePath(raw, workspace) {
    const text = String(raw ?? '').trim();
    if (text === '') return { ok: false, error: '请输入要推导的路径' };
    if (text.length > 1024) return { ok: false, error: '路径过长' };
    const ws = resolve(String(workspace || process.cwd()));
    // 客户端数据根：dsh-Go / DSH 引擎的 HOME（DSH_HOME 或 ~/.dsh）。
    // 它是 App/引擎自己的配置与 profile，不是 Bot 数据；只用来标注「这段路径属于客户端」。
    const clientRoots = [];
    const envHome = String(process.env.DSH_HOME || '').trim();
    if (envHome !== '' && isAbsolute(envHome)) clientRoots.push(resolve(envHome));
    try {
        const homeDsh = join(homedir(), '.dsh');
        if (existsSync(homeDsh)) clientRoots.push(resolve(homeDsh));
    } catch { /* ignore */ }
    const steps = [];
    let cur = text;
    if (cur === '~' || cur.startsWith('~/') || cur.startsWith('~\\')) {
        cur = join(homedir(), cur.slice(1));
        steps.push({ label: '展开 ~', path: cur, note: '~ = ' + homedir() });
    }
    if (!isAbsolute(cur)) {
        cur = resolve(ws, cur);
        steps.push({ label: '相对路径解析', path: cur, note: '相对路径按工作区解析' });
    } else {
        steps.push({ label: '绝对路径', path: cur, note: '原样使用' });
    }
    const resolved = resolve(cur);
    steps.push({ label: '规范化', path: resolved, note: '去掉 . / .. / 重复分隔符' });
    const inWorkspace = resolved === ws || resolved.startsWith(ws + sep);
    const inside = (root) => root !== null && (resolved === root || resolved.startsWith(root + sep));
    const clientRoot = clientRoots.find((root) => inside(root)) ?? null;
    // 只有工作区内的路径才推导 Bot 根（工作区即 Bot 时原样；含 Bot 段则截断；否则追加 Bot）。
    // 工作区外的路径（例如客户端数据根、系统目录或其它应用目录）不硬套 Bot 根，避免给出误导性路径。
    let botRoot = null;
    if (inWorkspace) {
        botRoot = resolveBotRoot(resolved);
        steps.push({ label: '推导 Bot 根', path: botRoot, note: resolved === ws ? '工作区本身就是 Bot 根' : '工作区内：最近 Bot 段 / 追加 Bot' });
    } else {
        steps.push({ label: '不在工作区', path: resolved, note: '不套用 Bot 根（只有工作区内的路径会映射到数据/模块）' });
    }
    if (clientRoot !== null) steps.push({ label: '客户端数据根内', path: clientRoot, note: 'App/引擎的 HOME（插件安装与 profile），不是 Bot 数据' });
    const exists = existsSync(resolved);
    const parent = dirname(resolved);
    return {
        ok: true, input: text, resolved, botRoot, workspace: ws, clientRoot, exists,
        isDir: exists ? (() => { try { return statSync(resolved).isDirectory(); } catch { return false; } })() : false,
        parent, parentExists: existsSync(parent),
        inWorkspace, insideBot: botRoot !== null && (resolved === botRoot || resolved.startsWith(botRoot + sep)),
        inClientRoot: clientRoot !== null,
        steps,
        hint: exists ? '路径已存在' : (existsSync(parent) ? '父目录存在，可直接创建' : '父目录也缺失，创建时会递归补齐'),
    };
}

export function createAdminHandler({ getBase, getModules, getCtx, logger }) {
  return async (method, _payload) => {
    const base = getBase();
    if (!base) return rpcFailure('bnn/not-ready', '基础层尚未初始化');

    // ── 结构化日志查询（4.0）──
    if (method === BNN_METHODS.logsQuery) {
      try {
        const q = queryLogs({
          level: String(_payload?.level ?? ''),
          module: String(_payload?.module ?? ''),
          keyword: String(_payload?.keyword ?? ''),
          limit: Math.max(1, Math.min(500, Number(_payload?.limit) || 200)),
        });
        return rpcOk({ ...q, info: logInfo() });
      } catch (e) {
        return rpcFailure('bnn/log-failed', e instanceof Error ? e.message : String(e));
      }
    }

    // ── 内置功能开关（4.0）：不可卸载，只能按引擎关 ──
    if (method === BNN_METHODS.featuresList) {
      try {
        const pluginRoot = base.pluginRoot || '';
        const ids = discoverFeatureIds(join(pluginRoot, 'modules'));
        const t = listFeatureToggles(base.dataRoot, ids);
        const modsNow = getModules ? getModules() : currentModules();
        const loaded = new Set((modsNow?.loaded || []).map((l) => String(l.id)));
        return rpcOk({ ...t, items: t.toggles.map((x) => ({ ...x, loaded: loaded.has(x.id) })) });
      } catch (e) {
        return rpcFailure('bnn/feature-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.featuresSet) {
      const id = String(_payload?.id ?? '').trim();
      const enabled = _payload?.enabled === true;
      if (!id) return rpcFailure('bnn/bad-param', '缺少功能 id');
      const pluginRoot = base.pluginRoot || '';
      const known = new Set(discoverFeatureIds(join(pluginRoot, 'modules')));
      if (!known.has(id)) return rpcFailure('bnn/bad-param', '未知功能：' + id.slice(0, 40));
      const r = setFeatureEnabled(base.dataRoot, id, enabled);
      if (!r.ok) return rpcFailure('bnn/feature-failed', r.error || '写入失败');
      diag('features.set', { id, enabled });
      // 功能开关在加载时读取：保存后自动重载插件使其立即生效（宿主不支持时退回重启提示）
      const reload = await reloadSelf(getCtx ? getCtx() : null, logger);
      return rpcOk({ ...r, restartRequired: reload.ok !== true, reload });
    }
    if (method === BNN_METHODS.pluginReload) {
      try {
        const reload = await reloadSelf(getCtx ? getCtx() : null, logger);
        diag('plugin.reload', { ok: reload.ok === true });
        if (reload.ok !== true) return rpcFailure('bnn/reload-failed', String(reload.error || '插件重载失败'));
        return rpcOk({ reload, restartRequired: false });
      } catch (e) {
        return rpcFailure('bnn/reload-failed', e instanceof Error ? e.message : String(e));
      }
    }

    // ── 工具开关（4.0）：列出已注册工具（含模块工具）及开关状态；关闭后重启不注册 ──
    if (method === BNN_METHODS.toolsList) {
      try {
        const modsNow = getModules ? getModules() : currentModules();
        const toolFamily = (name) => {
          const n = String(name || '');
          if (n.startsWith('memory_') || n === 'search_kb') return '知识记忆';
          if (n.startsWith('qqbot_')) return 'QQ 管理';
          if (n.startsWith('data_')) return '数据';
          if (n.startsWith('play_')) return '玩法';
          if (n.startsWith('read_')) return '查询';
          if (n.startsWith('write_')) return '写入';
          if (n.startsWith('bili_')) return 'B站';
          if (n.startsWith('list_')) return '列表';
          if (n.startsWith('set_')) return '设置';
          if (n.startsWith('fire_')) return '主动能力';
          if (n.startsWith('get_')) return '日历';
          if (n.startsWith('ocr_')) return '图像识别';
          if (n.startsWith('checkin_') || n.startsWith('module_')) return '其它';
          return '其它';
        };
        const all = [
          ...((modsNow && modsNow.baseTools) || []).map((t) => ({ name: String(t.name || ''), module: 'base', description: String(t.description || '') })),
          ...((modsNow && modsNow.tools) || []).map((t) => ({ name: String(t.name || ''), module: String(t.module || 'module'), description: String(t.description || '') })),
        ].filter((t) => t.name);
        const off = new Set(readToolToggles(base.dataRoot).disabled);
        all.sort((a, b) => a.name.localeCompare(b.name));
        const items = all.map((t) => ({ ...t, description: t.description.slice(0, 140), family: toolFamily(t.name), enabled: !off.has(t.name) }));
        // 已关闭、当前未注册的工具也要列出来，否则重启后就没法在面板里重新开启
        for (const n of [...off].sort()) {
          if (items.some((x) => x.name === n)) continue;
          items.push({ name: n, module: '', description: '已关闭（重启后不注册）', family: toolFamily(n), enabled: false });
        }
        items.sort((a, b) => (b.enabled === a.enabled ? a.name.localeCompare(b.name) : (b.enabled ? 1 : -1)));
        return rpcOk({
          items,
          total: items.length,
          disabled: [...off],
          file: toolTogglesFile(base.dataRoot),
        });
      } catch (e) {
        return rpcFailure('bnn/tools-read-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.toolsSet) {
      const name = String(_payload?.name ?? _payload?.id ?? '').trim();
      const enabled = _payload?.enabled === true;
      if (!name) return rpcFailure('bnn/bad-param', '缺少工具名');
      const modsNow = getModules ? getModules() : currentModules();
      const known = new Set([
        ...(((modsNow && modsNow.baseTools) || []).map((t) => String(t.name || ''))),
        ...(((modsNow && modsNow.tools) || []).map((t) => String(t.name || ''))),
        ...readToolToggles(base.dataRoot).disabled,
      ]);
      if (known.size > 0 && !known.has(name)) return rpcFailure('bnn/bad-param', '未知工具：' + name.slice(0, 40));
      const r = setToolEnabled(base.dataRoot, name, enabled);
      if (!r.ok) return rpcFailure('bnn/tool-failed', r.error || '写入失败');
      diag('tools.set', { name, enabled });
      const reload = await reloadSelf(getCtx ? getCtx() : null, logger);
      return rpcOk({ ...r, restartRequired: reload.ok !== true, reload });
    }

    // ── 共享知识库（4.0）：统计 / 列表 / 添加 / 删除 / 扫描 ──
    if (method === BNN_METHODS.knowledgeStatus) {
      try {
        const stats = typeof base.knowledgeStats === 'function' ? base.knowledgeStats() : knowledgeKind.knowledgeStats(base.deps);
        const items = [];
        for (const g of (stats.groups || [])) {
          for (const n of knowledgeKind.listNotes(base.deps, g.group)) {
            items.push({ id: n.id, title: n.title, kind: n.kind, group: g.group, shared: g.shared, chars: n.chars, updatedAt: n.updatedAt, source: n.source, byId: n.byId });
          }
        }
        items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
        let embedding = null;
        try { embedding = typeof knowledgeKind.embeddingStatus === 'function' ? knowledgeKind.embeddingStatus(base.deps) : null; } catch { embedding = null; }
        return rpcOk({ stats, items: items.slice(0, 300), groups: stats.groups || [], embedding });
      } catch (e) {
        return rpcFailure('bnn/knowledge-read-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.knowledgeAdd) {
      const title = String(_payload?.title ?? '').trim().slice(0, 80);
      const text = String(_payload?.text ?? '').trim();
      const scope = String(_payload?.scope ?? 'global').trim() || 'global';
      if (!title || !text) return rpcFailure('bnn/bad-param', '标题与正文都不能为空');
      if (!/^(global|[0-9A-Fa-f]{16,64})$/.test(scope)) return rpcFailure('bnn/bad-param', 'scope 不合法（用 global 或群 id）');
      if (text.length > 200_000) return rpcFailure('bnn/bad-param', '正文太长（>200000 字）');
      try {
        const r = await knowledgeKind.upsertNote(base.deps, scope, { kind: 'knowledge', title, body: text, by: 'DSH 面板', byId: 'dsh-panel', source: 'panel' });
        diag('knowledge.add', { scope, title, chars: text.length });
        return rpcOk({ id: r.id, scope, title });
      } catch (e) {
        return rpcFailure('bnn/knowledge-save-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.knowledgeDelete) {
      const id = String(_payload?.id ?? '').trim();
      const scope = String(_payload?.scope ?? 'global').trim() || 'global';
      if (!/^(global|[0-9A-Fa-f]{16,64})$/.test(scope)) return rpcFailure('bnn/bad-param', 'scope 不合法');
      if (!/^[a-z0-9-]{1,64}$/.test(id)) return rpcFailure('bnn/bad-param', 'id 不合法');
      try {
        const r = await knowledgeKind.deleteNote(base.deps, scope, id);
        if (r && r.ok === false) return rpcFailure('bnn/delete-failed', r.error || '删除失败');
        diag('knowledge.delete', { scope, id });
        return rpcOk({ id, scope });
      } catch (e) {
        return rpcFailure('bnn/delete-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.knowledgeScan) {
      try {
        const r = await base.knowledgeScan({ force: _payload?.force === true });
        diag('knowledge.scan', { added: r.added, updated: r.updated, skipped: r.skipped });
        return rpcOk(r);
      } catch (e) {
        return rpcFailure('bnn/knowledge-scan-failed', e instanceof Error ? e.message : String(e));
      }
    }

    if (method === BNN_METHODS.status) {
      const reg = base.registryOf();
      // 人格是否真的生效（踩过：workspace 传成 Bot 目录 → 拼成 Bot/Bot/人格 → 恒空）
      let persona;
      try {
        const ws = String(base.workspace || '');
        const resolved = resolvePersona(ws);
        const chars = buildPersonaCached({ workspace: ws, scope: 'group' }).length;
        let cards = 0;
        try { cards = readdirSync(resolved.personasDir).filter((n) => n.endsWith('.md') && !n.startsWith('_')).length; } catch { cards = 0; }
        persona = {
          root: resolved.root,
          exists: existsSync(resolved.root),
          chars,
          ok: chars > 0,
          name: resolved.defaultPersona || '',
          cards,
        };
      } catch (e) {
        persona = { root: '', exists: false, chars: 0, ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      const mods = getModules ? getModules() : null;
      const diskVersion = diskPluginVersion();
      return rpcOk({
        // 版本与运行时长：运行版本 ≠ 插件包版本时提示重启（「改了没生效」最常见原因）
        version: {
          running: PLUGIN_VERSION,
          disk: diskVersion,
          needsRestart: diskVersion !== '' && diskVersion !== PLUGIN_VERSION,
        },
        startedAt: PROCESS_STARTED_AT,
        uptimeMs: Date.now() - PROCESS_STARTED_AT,
        workspace: base.workspace,
        dataRoot: base.dataRoot,
        kinds: Object.keys(reg.kinds || {}).length,
        configs: Object.keys(reg.configs || {}).length,
        states: Object.keys(reg.states || {}).length,
        logs: Object.keys(reg.logs || {}).length,
        caches: Object.keys(reg.caches || {}).length,
        reload: { enabled: isReloadEnabled(), generation: reloadState().generation, moduleReloads: reloadState().moduleReloads, adapterSwaps: reloadState().adapterSwaps, lastError: reloadState().lastError },
        platform: (() => {
            const st = (() => { try { return typeof base.platformStatus === 'function' ? base.platformStatus() : null; } catch { return null; } })();
            return {
                default: String(base.config?.platform || 'qq'),
                adapter: base.platform && base.platform.adapter ? String(base.platform.adapter.id || '') : '',
                running: Boolean(base.platform && base.platform.adapter),
                managed: Boolean(st && st.managed),
                items: Array.isArray(st && st.items) ? st.items : [],
                wire: st && st.wire ? st.wire : null,
            };
        })(),
        modules: mods ? (mods.loaded || []).length : 0,
        moduleRoot: mods?.root || '',
        moduleErrors: mods ? (mods.errors || []).length : 0,
        tasks: base.scheduler.list().length,
        persona,
        // 当前生效的模型/预设（面板总览展示用，不含凭据）
        currentModel: {
          provider: String(base.config?.provider || ''),
          model: String(base.config?.model || ''),
          preset: String(base.config?.preset || ''),
        },
        // 会话标题改名诊断：看得到为什么没改成群名
        // 4.0 能力标记：面板/自检据此判断「运行中的插件是否已重启到 4.0」
        v4: { sharedKnowledge: true, features: true, logs: true },
        titleAttempts: titleDiagnostics().slice(0, 5),
        diagPath: diagPath(),
        diag: readDiag(20),
        platformDiag: Object.fromEntries(['qq', 'onebot11', 'telegram', 'satori', 'discord', 'matrix'].map((pid) => [pid, readDiagForPlatform(pid, 20)])),
      });
    }

    if (method === BNN_METHODS.dataSummary) {
      const reg = base.registryOf();
      const items = [];
      for (const [id, k] of Object.entries(reg.kinds || {})) {
        const dir = join(base.dataRoot, k.path);
        let count = 0;
        try {
          if (existsSync(dir)) {
            const walk = (d) => {
              let entries;
              try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
              for (const e of entries) {
                if (e.name.startsWith('.')) continue;
                if (e.isDirectory()) walk(join(d, e.name));
                else count += 1;
              }
            };
            walk(dir);
          }
        } catch { /* 缺目录按 0 */ }
        items.push({ id, label: k.label || id, path: k.path, count, exists: existsSync(dir) });
      }
      return rpcOk({ items });
    }

    // ── 数据备份导出（用户数据 + 人格 + 模块配置 → zip 落工作区，便于用户自己拷走）──
    if (method === BNN_METHODS.dataBackup) {
      const r = exportBackup(base);
      if (r.ok !== true) return rpcFailure(r.code || 'bnn/backup-failed', r.message || '备份失败');
      diag('data.backup', { files: r.files, bytes: r.bytes, skipped: r.skippedCount });
      return rpcOk({ path: r.path, bytes: r.bytes, files: r.files, skipped: r.skipped.slice(0, 20), skippedCount: r.skippedCount });
    }

    if (method === BNN_METHODS.modulesList) {
      const mods = getModules ? getModules() : null;
      if (!mods) return rpcOk({ root: '', items: [] });
      const items = [];
      const pendingList = (() => { try { return pendingOf(mods.root || ''); } catch { return []; } })();
      for (const l of (mods.loaded || [])) {
        // 内置模块已固化在插件里（由 features 开关控制），模块页/API 只返回自装模块
        if (l.builtin === true) continue;
        items.push({
          id: l.id,
          name: l.name || l.id,
          version: l.version || '',
          author: l.author || '',
          description: l.description || '',
          dir: l.dir || '',
          apiVersion: l.apiVersion || '',
          enabled: true,
          pending: pendingList.includes(String(l.id)),
          builtin: l.builtin === true,
          error: '',
          status: 'ok',
          // 模块声明式配置（ctx.defineConfig）：字段定义 + 当前生效值（面板自动渲染）
          ...(mods.configs && mods.configs[l.id] && Array.isArray(mods.configs[l.id].fields) && mods.configs[l.id].fields.length
            ? { config: { title: mods.configs[l.id].title || l.name || l.id, fields: mods.configs[l.id].fields, values: readModuleConfig(base.dataRoot, l.id, mods.configs[l.id].fields) } }
            : {}),
        });
      }
      // skipped = 用户主动停用（不是错误）；errors = 真的加载失败
      //
      // ⚠️ 必须过滤 reason='已加载'：那是加载器「这一轮跳过、但已在运行」的内部标记，
      // 不是用户停用。不过滤的话热挂载一次，所有老模块会集体显示成「已停用」（踩过）。
      for (const s of (mods.skipped || [])) {
        if (String(s.reason || '') === '已加载') continue;
        // Bot/modules 里的内置旧副本：不算自装模块，也不该出现在模块页
        if (String(s.reason || '') === '内置已在插件内加载') continue;
        items.push({
          id: s.id, name: s.id, version: '', author: '', description: '',
          dir: '', enabled: false, pending: pendingList.includes(String(s.id)),
          error: '', status: 'disabled', note: s.reason || '未启用',
        });
      }
      for (const e of (mods.errors || [])) {
        items.push({
          id: e.id || '?', name: e.id || '?', version: '', author: '', description: '',
          dir: e.path || '', enabled: false, error: e.error || '', status: 'error',
        });
      }
      return rpcOk({ root: mods.root || '', items });
    }

    if (method === BNN_METHODS.modulesToggle) {
      // 启停落在 Bot/modules/_state.json；下次启动生效（模块在启动时一次性加载）
      const id = String(_payload?.id ?? '').trim();
      const wanted = _payload?.enabled === true;
      if (!id) return rpcFailure('bnn/bad-param', '缺少模块 id');
      const mods = getModules ? getModules() : null;
      const root = String(mods?.root ?? '').trim();
      if (!root) return rpcFailure('bnn/not-ready', '模块目录尚未就绪');
      const r = setEnabled(root, id, wanted);
      if (!r.ok) return rpcFailure('bnn/toggle-failed', r.error || '写入失败');
      diag('modules.toggle', { id, enabled: wanted });
      return rpcOk({ id, enabled: wanted, restartRequired: true });
    }

    // ── 模块配置（声明式字段，面板自动渲染）──
    if (method === BNN_METHODS.modulesConfig) {
      const id = String(_payload?.id ?? '').trim();
      if (!id) return rpcFailure('bnn/bad-param', '缺少模块 id');
      const mods = getModules ? getModules() : null;
      const spec = mods?.configs?.[id] || null;
      if (!spec || !Array.isArray(spec.fields) || spec.fields.length === 0) {
        return rpcFailure('bnn/not-found', '这个模块没有声明可配置项');
      }
      try {
        return rpcOk({ id, title: spec.title || id, fields: spec.fields, values: readModuleConfig(base.dataRoot, id, spec.fields) });
      } catch (e) {
        return rpcFailure('bnn/config-read-failed', e instanceof Error ? e.message : String(e));
      }
    }

    if (method === BNN_METHODS.modulesConfigSet) {
      const id = String(_payload?.id ?? '').trim();
      const patch = _payload?.patch;
      if (!id) return rpcFailure('bnn/bad-param', '缺少模块 id');
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return rpcFailure('bnn/bad-param', '缺少配置补丁（patch）');
      const mods = getModules ? getModules() : null;
      const spec = mods?.configs?.[id] || null;
      if (!spec || !Array.isArray(spec.fields) || spec.fields.length === 0) {
        return rpcFailure('bnn/not-found', '这个模块没有声明可配置项');
      }
      const r = saveModuleConfig({ dataRoot: base.dataRoot, id, fields: spec.fields, patch });
      if (!r || r.ok !== true) return rpcFailure('bnn/config-save-failed', (r && r.error) || '保存失败');
      diag('modules.config.set', { id, keys: Object.keys(patch) });
      return rpcOk({ id, values: r.values, message: '配置已保存，立即生效' });
    }

    // ── 调度器（任务管理）──
    if (method === BNN_METHODS.tasksList) {
      try {
        return rpcOk({ items: base.scheduler.list() });
      } catch (e) {
        return rpcFailure('bnn/tasks-failed', e instanceof Error ? e.message : String(e));
      }
    }

    if (method === BNN_METHODS.tasksRun) {
      const id = String(_payload?.id ?? '').trim();
      if (!id) return rpcFailure('bnn/bad-param', '缺少任务 id');
      try {
        const r = await base.scheduler.runNow(id);
        diag('tasks.run', { id, ok: r?.ok !== false });
        return rpcOk(r ?? { ok: false });
      } catch (e) {
        return rpcFailure('bnn/tasks-run-failed', e instanceof Error ? e.message : String(e));
      }
    }

    if (method === BNN_METHODS.tasksConfigure) {
      const id = String(_payload?.id ?? '').trim();
      if (!id) return rpcFailure('bnn/bad-param', '缺少任务 id');
      try {
        const patch = {};
        if (typeof _payload?.enabled === 'boolean') patch.enabled = _payload.enabled;
        if (Number.isFinite(Number(_payload?.everyMs))) patch.everyMs = Number(_payload.everyMs);
        const r = base.scheduler.configure ? base.scheduler.configure(id, patch) : { ok: false, error: '调度器不支持改写' };
        diag('tasks.configure', { id, ...patch });
        return rpcOk(r ?? { ok: false });
      } catch (e) {
        return rpcFailure('bnn/tasks-config-failed', e instanceof Error ? e.message : String(e));
      }
    }


    // ── 模块安装 / 移除 / 详情 ──
    if (method === BNN_METHODS.modulesInspect
      || method === BNN_METHODS.modulesCommit
      || method === BNN_METHODS.modulesDiscard
      || method === BNN_METHODS.modulesRemove
      || method === BNN_METHODS.modulesDetail) {
      const inst = base.installer;
      if (!inst) return rpcFailure('bnn/not-ready', '安装器未就绪（重启 DSH 后可用）');
      try {
        if (method === BNN_METHODS.modulesInspect) {
          const b64 = String(_payload?.zipBase64 ?? '');
          if (!b64) return rpcFailure('bnn/bad-param', '缺少 zip 内容');
          // base64 → Buffer。超限在 inspect 里判，这里只做解码。
          let buf;
          try { buf = Buffer.from(b64, 'base64'); }
          catch { return rpcFailure('bnn/bad-param', 'zip 内容不是合法的 base64'); }
          if (buf.length === 0) return rpcFailure('bnn/bad-param', 'zip 内容为空');
          const r = await inst.inspect(buf);
          diag('modules.inspect', { ok: r.ok !== false, id: r.id || '', bytes: buf.length });
          return r.ok === false ? rpcFailure('bnn/install-failed', r.error || '校验失败') : rpcOk(r);
        }
        if (method === BNN_METHODS.modulesCommit) {
          const r = await inst.commit(String(_payload?.token ?? ''), { force: _payload?.force === true });
          diag('modules.commit', { ok: r.ok !== false, id: r.id || '', action: r.action || '' });
          return r.ok === false ? rpcFailure('bnn/install-failed', r.error || '安装失败') : rpcOk(r);
        }
        if (method === BNN_METHODS.modulesDiscard) {
          return rpcOk(inst.discard(String(_payload?.token ?? '')));
        }
        if (method === BNN_METHODS.modulesRemove) {
          const r = await inst.remove(String(_payload?.id ?? ''));
          diag('modules.remove', { ok: r.ok !== false, id: String(_payload?.id ?? '') });
          return r.ok === false ? rpcFailure('bnn/remove-failed', r.error || '移除失败') : rpcOk(r);
        }
        // detail
        const r = inst.detail(String(_payload?.id ?? ''));
        return r.ok === false ? rpcFailure('bnn/not-found', r.error || '读取失败') : rpcOk(r);
      } catch (e) {
        return rpcFailure('bnn/install-failed', e instanceof Error ? e.message : String(e));
      }
    }

    // ── 模块热挂载 / 卸载 / 重载 ──
    if (method === BNN_METHODS.modulesMount || method === BNN_METHODS.modulesUnmount || method === BNN_METHODS.modulesReload) {
      const id = String(_payload?.id ?? '').trim();
      if (!id) return rpcFailure('bnn/bad-param', '缺少模块 id');
      const mountMgr = base.mount;
      if (!mountMgr) return rpcFailure('bnn/not-ready', '挂载系统未就绪（重启 DSH 后可用）');
      try {
        let r;
        if (method === BNN_METHODS.modulesMount) r = await mountMgr.mount(id);
        else if (method === BNN_METHODS.modulesUnmount) r = mountMgr.unmount(id);
        else r = await mountMgr.reload(id);
        diag('modules.mount', { op: method, id, ok: r?.ok !== false });
        return r && r.ok === false ? rpcFailure('bnn/mount-failed', r.error || '操作失败') : rpcOk(r);
      } catch (e) {
        return rpcFailure('bnn/mount-failed', e instanceof Error ? e.message : String(e));
      }
    }

    // ── 模块挂载状态 ──
    if (method === BNN_METHODS.modulesList) {
      // 已在下面处理；这里只为让挂载状态可读，不改原逻辑
    }

    // ── 内容浏览（只读）──
    if (method === BNN_METHODS.contentList) {
      const kindId = String(_payload?.kind ?? '').trim();
      const reg = base.registryOf();
      const kind = reg && reg.kinds ? reg.kinds[kindId] : null;
      if (!kind) return rpcFailure('bnn/bad-param', '未知的数据类别：' + kindId);
      const dir = join(base.dataRoot, kind.path);
      let entries = [];
      try {
        // 递归列文件（有些类别是 group_xxx/日期.json 的嵌套结构，
        // 只列顶层的话会看到一堆目录、size 全是 0）
        const walk = (d, prefix, depth) => {
          if (depth > 4 || entries.length >= 500) return;
          let names = [];
          try { names = readdirSync(d); } catch { return; }
          for (const name of names) {
            if (entries.length >= 500) return;
            if (name.startsWith('.')) continue;
            const full = join(d, name);
            const rel = prefix ? prefix + '/' + name : name;
            let st;
            try { st = statSync(full); } catch { continue; }
            if (st.isDirectory()) { walk(full, rel, depth + 1); continue; }
            // 只列可能是文本的文件；二进制跳过
            if (!/\.(json|jsonl|md|txt|ya?ml|log)$/i.test(name)) continue;
            entries.push({ name: rel, size: st.size, mtime: st.mtimeMs });
          }
        };
        walk(dir, '', 0);
      } catch {
        return rpcOk({ kind: kindId, dir, entries: [], note: '目录尚不存在' });
      }
      entries.sort((a, b) => b.mtime - a.mtime);
      return rpcOk({ kind: kindId, dir, entries });
    }

    if (method === BNN_METHODS.contentRead) {
      const kindId = String(_payload?.kind ?? '').trim();
      const name = String(_payload?.name ?? '').trim();
      if (!name || name.includes('..')) return rpcFailure('bnn/bad-param', '非法文件名');
      const reg = base.registryOf();
      const kind = reg && reg.kinds ? reg.kinds[kindId] : null;
      if (!kind) return rpcFailure('bnn/bad-param', '未知的数据类别：' + kindId);
      // 允许子路径（group_xxx/日期.json），但解析后必须仍在类别目录内
      const baseDir = join(base.dataRoot, kind.path);
      const full = resolve(baseDir, name);
      if (!full.startsWith(resolve(baseDir) + sep) && full !== resolve(baseDir)) {
        return rpcFailure('bnn/bad-param', '非法路径');
      }
      try {
        const st = statSync(full);
        if (!st.isFile()) return rpcFailure('bnn/bad-param', '不是文件');
        // 大文件只读尾部 64KB，避免把面板拖死
        const LIMIT = 64 * 1024;
        const buf = readFileSync(full);
        const text = buf.length > LIMIT
          ? '（文件 ' + buf.length + ' 字节，只显示最后 64KB）\n' + buf.slice(buf.length - LIMIT).toString('utf8')
          : buf.toString('utf8');
        return rpcOk({ kind: kindId, name, size: st.size, text });
      } catch (error) {
        return rpcFailure('bnn/read-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 内容写入（保存）──
    if (method === BNN_METHODS.contentWrite) {
      const kindId = String(_payload?.kind ?? '').trim();
      const name = String(_payload?.name ?? '').trim();
      const text = String(_payload?.text ?? '');
      if (!name || name.includes('..')) return rpcFailure('bnn/bad-param', '非法文件名');
      const reg = base.registryOf();
      const kind = reg && reg.kinds ? reg.kinds[kindId] : null;
      if (!kind) return rpcFailure('bnn/bad-param', '未知的数据类别：' + kindId);
      // 允许子路径（group_xxx/日期.json），但解析后必须仍在类别目录内
      const baseDir = join(base.dataRoot, kind.path);
      const full = resolve(baseDir, name);
      if (!full.startsWith(resolve(baseDir) + sep) && full !== resolve(baseDir)) {
        return rpcFailure('bnn/bad-param', '非法路径');
      }
      try {
        // 子路径文件（如 group_x/日期.json）的父目录可能还不存在：
        // 先按类别目录内规则补齐，否则 writeFileSync 直接 ENOENT（面板显示「写入失败」）。
        mkdirSync(dirname(full), { recursive: true });
        // 保存前先备份，改坏了能找回
        if (existsSync(full)) {
          try { cpSync(full, full + '.bak-' + Date.now(), { force: true }); } catch { /* 备份失败不阻断 */ }
        }
        writeFileSync(full, text, 'utf8');
        diag('content.write', { kind: kindId, name, bytes: Buffer.byteLength(text, 'utf8') });
        return rpcOk({ kind: kindId, name, bytes: Buffer.byteLength(text, 'utf8') });
      } catch (error) {
        return rpcFailure('bnn/write-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 内容删除（移到归档，可恢复）──
    if (method === BNN_METHODS.contentDelete) {
      const kindId = String(_payload?.kind ?? '').trim();
      const name = String(_payload?.name ?? '').trim();
      if (!name || name.includes('..')) return rpcFailure('bnn/bad-param', '非法文件名');
      const reg = base.registryOf();
      const kind = reg && reg.kinds ? reg.kinds[kindId] : null;
      if (!kind) return rpcFailure('bnn/bad-param', '未知的数据类别：' + kindId);
      // 允许子路径（group_xxx/日期.json），但解析后必须仍在类别目录内
      const baseDir = join(base.dataRoot, kind.path);
      const full = resolve(baseDir, name);
      if (!full.startsWith(resolve(baseDir) + sep) && full !== resolve(baseDir)) {
        return rpcFailure('bnn/bad-param', '非法路径');
      }
      try {
        if (!existsSync(full)) return rpcFailure('bnn/not-found', '文件不存在');
        const trash = join(base.dataRoot, 'archive', 'deleted-' + new Date().toISOString().slice(0, 10));
        mkdirSync(trash, { recursive: true });
        const dest = join(trash, kindId + '__' + name);
        // name 允许子路径（如 group_xxx/日期.json）：归档目标父目录要先建出来，
        // 否则 rename 会 ENOENT（面板删历史存档一直失败）。
        mkdirSync(dirname(dest), { recursive: true });
        renameSync(full, dest);
        diag('content.delete', { kind: kindId, name, movedTo: dest });
        return rpcOk({ kind: kindId, name, archivedTo: dest });
      } catch (error) {
        return rpcFailure('bnn/delete-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 日志 ──
    if (method === BNN_METHODS.logsList) {
      const dir = String(base.deps?.paths?.logs ?? join(base.dataRoot, 'logs'));
      try {
        const items = readdirSync(dir).filter((n) => n.endsWith('.log') || n.endsWith('.jsonl')).map((name) => {
          const full = join(dir, name);
          let size = 0;
          let mtime = 0;
          try { const st = statSync(full); size = st.size; mtime = st.mtimeMs; } catch { /* ignore */ }
          return { name, size, mtime };
        });
        items.sort((a, b) => b.mtime - a.mtime);
        return rpcOk({ dir, items });
      } catch {
        return rpcOk({ dir, items: [], note: '日志目录尚不存在' });
      }
    }

    if (method === BNN_METHODS.logsRead) {
      const name = String(_payload?.name ?? '').trim();
      const lines = Math.max(1, Math.min(Number(_payload?.lines) || 200, 2000));
      if (!name || name.includes('..') || name.includes('/')) return rpcFailure('bnn/bad-param', '非法日志名');
      const dir = String(base.deps?.paths?.logs ?? join(base.dataRoot, 'logs'));
      try {
        const all = readFileSync(join(dir, name), 'utf8').split('\n');
        return rpcOk({ name, total: all.length, lines: all.slice(-lines).join('\n') });
      } catch (error) {
        return rpcFailure('bnn/read-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 路径 ──
    if (method === BNN_METHODS.pathsList) {
      const reg = base.registryOf();
      const kinds = reg && reg.kinds ? reg.kinds : {};
      const items = Object.entries(kinds).map(([id, k]) => ({
        id,
        label: k.label ?? id,
        path: k.path ?? '',
        format: k.format ?? '',
        writable: k.writable ?? '',
        exists: existsSync(join(base.dataRoot, k.path ?? '')),
      }));
      return rpcOk({
        dataRoot: base.dataRoot,
        workspace: base.workspace,
        registryFile: join(base.dataRoot, '_registry.json'),
        kinds: items,
      });
    }

    if (method === BNN_METHODS.pathsCheck) {
      const reg = base.registryOf();
      const kinds = reg && reg.kinds ? reg.kinds : {};
      const missing = [];
      for (const [id, k] of Object.entries(kinds)) {
        if (!existsSync(join(base.dataRoot, k.path ?? ''))) missing.push(id);
      }
      // 双重 Bot 目录是历史踩过的坑，直接报出来
      const doubleBot = existsSync(join(base.workspace || '', 'Bot', 'Bot'));
      return rpcOk({ ok: missing.length === 0 && !doubleBot, missing, doubleBot });
    }


    // ── 路径管理：推导 / 补全 / 创建 ──
    if (method === BNN_METHODS.pathsOverview || method === BNN_METHODS.pathsEnsure || method === BNN_METHODS.pathsDerive) {
      const buildRows = () => {
        const ws = String(base.workspace || process.cwd());
        const botRoot = resolveBotRoot(ws);
        const dataRoot = String(base.dataRoot || join(botRoot, '用户数据'));
        const rows = [
          { id: 'workspace', group: '核心', label: '工作区', path: ws, derived: '宿主传入的工作区（Agent 工作目录 / 进程 cwd）' },
          { id: 'bot-root', group: '核心', label: 'Bot 根', path: botRoot, derived: '从工作区推导：已是 Bot 则原样；含 Bot 段则截到该段；否则 <工作区>/Bot' },
          { id: 'data-root', group: '核心', label: '用户数据根', path: dataRoot, derived: '配置 dataRoot 覆盖；留空 = <Bot根>/用户数据' },
          { id: 'modules', group: '核心', label: '模块目录', path: join(botRoot, 'modules'), derived: '<Bot根>/modules（内置模块自动安装 + 自装模块）' },
          { id: 'persona', group: '核心', label: '人格目录', path: join(botRoot, '人格'), derived: '<Bot根>/人格（角色卡 / 规则 / persona-config.json）' },
          { id: 'backups', group: '核心', label: '备份目录', path: join(botRoot, '备份'), derived: '<Bot根>/备份（面板导出的 zip）' },
        ];
        // 客户端数据根（App/引擎 HOME）：只展示，不参与补全白名单
        try {
          const envHome = String(process.env.DSH_HOME || '').trim();
          const candidates = [];
          if (envHome !== '' && isAbsolute(envHome)) candidates.push(resolve(envHome));
          const homeDsh = join(homedir(), '.dsh');
          if (existsSync(homeDsh)) candidates.push(resolve(homeDsh));
          if (candidates.length > 0) rows.push({ id: 'client-root', group: '客户端', label: '客户端数据根', path: candidates[0], derived: 'App/引擎 HOME（DSH_HOME 或 ~/.dsh）：插件安装与 profile，不是 Bot 数据', displayOnly: true });
        }
        catch { /* ignore */ }
        const p = base.paths || {};
        for (const [key, label] of [['state', '状态'], ['logs', '运行日志'], ['archive', '归档'], ['content', '内容数据'], ['config', '配置'], ['caches', '缓存']]) {
          if (p[key]) rows.push({ id: 'data:' + key, group: '数据子目录', label, path: p[key], derived: '<数据根>/' + key });
        }
        const reg = base.registryOf();
        for (const [id, k] of Object.entries((reg && reg.kinds) || {})) {
          rows.push({ id: 'kind:' + id, group: '数据类别', label: k.label ?? id, path: join(dataRoot, k.path ?? ''), derived: '数据注册表 kind=' + id + (k.writable ? ' · 可写' : '') });
        }
        for (const row of rows) {
          row.exists = existsSync(row.path);
          row.isDir = row.exists && (() => { try { return statSync(row.path).isDirectory(); } catch { return false; } })();
          row.parent = dirname(row.path);
          row.parentExists = existsSync(row.parent);
          row.creatable = !row.displayOnly && !row.isDir;
        }
        return { workspace: ws, botRoot, dataRoot, rows };
      };
      try {
        if (method === BNN_METHODS.pathsOverview) {
          const info = buildRows();
          const cfg = base.config || {};
          const inputs = [];
          for (const [key, label, fallback] of [['cwd', '工作目录 cwd', '留空 = 继承宿主工作区'], ['dataRoot', '数据根 dataRoot', '留空 = <Bot根>/用户数据']]) {
            const raw = String(cfg[key] ?? '').trim();
            const derived = raw === '' ? null : derivePath(raw, info.workspace);
            inputs.push({ key, label, raw, fallback, ...(derived && derived.ok ? { resolved: derived.resolved, exists: derived.exists, hint: derived.hint } : {}), ...(derived && !derived.ok ? { error: derived.error } : {}) });
          }
          return rpcOk({ workspace: info.workspace, botRoot: info.botRoot, dataRoot: info.dataRoot, rows: info.rows, inputs, config: { cwd: cfg.cwd ?? '', dataRoot: cfg.dataRoot ?? '' } });
        }
        if (method === BNN_METHODS.pathsDerive) {
          const out = derivePath(_payload?.input, base.workspace);
          if (out.ok !== true) return rpcFailure('bnn/bad-param', out.error || '路径不合法');
          return rpcOk(out);
        }
        // pathsEnsure：只允许白名单 id（来自上面的推导表），逐条创建缺失目录
        const ids = Array.isArray(_payload?.ids) ? _payload.ids.map((x) => String(x)) : [];
        if (ids.length === 0) return rpcFailure('bnn/bad-param', '没有要补全的目录');
        if (ids.length > 100) return rpcFailure('bnn/bad-param', '一次最多补全 100 个目录');
        const info = buildRows();
        const byId = new Map(info.rows.map((r) => [r.id, r]));
        const displayOnly = ids.filter((id) => byId.get(id)?.displayOnly === true);
        if (displayOnly.length > 0) return rpcFailure('bnn/bad-param', '该目录只展示、不由插件创建：' + displayOnly.join(','));
        const unknown = ids.filter((id) => !byId.has(id));
        if (unknown.length > 0) return rpcFailure('bnn/bad-param', '未知目录 id：' + unknown.slice(0, 3).join(','));
        const created = [];
        const existed = [];
        const failed = [];
        for (const id of ids) {
          const row = byId.get(id);
          try {
            if (existsSync(row.path) && statSync(row.path).isDirectory()) { existed.push(id); continue; }
            mkdirSync(row.path, { recursive: true });
            if (!statSync(row.path).isDirectory()) throw new Error('创建后不是目录');
            created.push(id);
          } catch (error) {
            failed.push({ id, error: error instanceof Error ? error.message : String(error) });
          }
        }
        diag('paths.ensure', { created: created.length, existed: existed.length, failed: failed.length });
        return rpcOk({ created, existed, failed });
      } catch (error) {
        return rpcFailure('bnn/paths-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 自检 ──
    if (method === BNN_METHODS.selftest) {
      const reg = base.registryOf();
      const kinds = reg && reg.kinds ? reg.kinds : {};
      const missing = Object.entries(kinds)
        .filter(([, k]) => !existsSync(join(base.dataRoot, k.path ?? '')))
        .map(([id]) => id);
      const mods = getModules ? getModules() : null;
      const persona = (() => {
        try {
          const ws = String(base.workspace || '');
          const chars = buildPersonaCached({ workspace: ws, scope: 'group' }).length;
          return { ok: chars > 0, chars };
        } catch { return { ok: false, chars: 0 }; }
      })();
      // 会话标题服务：`applySessionTitle` 靠 `agentCtx.get('sessionTitle')` 改名。
      // 这个服务由 DSH 的 dsh-session-title 插件提供，拿不到就永远改不了名。
      // 之前只能靠发群消息观察，现在面板里直接能看。
      const titleService = (() => {
        try {
          const ctx = getCtx ? getCtx() : null;
          if (!ctx || typeof ctx.get !== 'function') return { ok: false, reason: 'no-ctx' };
          const svc = ctx.get('sessionTitle');
          if (!svc) return { ok: false, reason: 'service-missing' };
          return {
            ok: typeof svc.rename === 'function',
            reason: typeof svc.rename === 'function' ? '' : 'no-rename-method',
            canGet: typeof svc.get === 'function',
          };
        } catch (error) {
          return { ok: false, reason: (error instanceof Error ? error.message : String(error)).slice(0, 60) };
        }
      })();

      return rpcOk({
        dataRootExists: existsSync(base.dataRoot),
        kinds: Object.keys(kinds).length,
        kindsMissing: missing,
        doubleBotDir: existsSync(join(base.workspace || '', 'Bot', 'Bot')),
        modules: mods ? (mods.loaded || []).length : 0,
        moduleErrors: mods ? (mods.errors || []).length : 0,
        persona,
        titleService,
        ok: missing.length === 0 && persona.ok && titleService.ok,
      });
    }

    // ── 人格 ──
    //
    // 面板「人格」Tab 的后端。路径全部由后端从 persona-config.json 推导，
    // 前端只传「角色卡 / 规则」+ 文件名 —— 不接受任何绝对路径。
    if (method === BNN_METHODS.personaList) {
      try {
        const ws = String(base.workspace || '');
        const info = listPersonas(ws);
        diag('persona.list', { personas: info.personas.length, rules: info.rules.length });
        return rpcOk(info);
      } catch (error) {
        return rpcFailure('bnn/persona-list-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.personaRead) {
      try {
        const ws = String(base.workspace || '');
        const r = readPersonaFile(ws, String(_payload?.dir ?? ''), String(_payload?.name ?? ''));
        if (!r.ok) return rpcFailure('bnn/persona-read-failed', r.error || '读取失败');
        return rpcOk({ text: r.text, name: r.name, dir: r.dir, size: r.size });
      } catch (error) {
        return rpcFailure('bnn/persona-read-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.personaWrite) {
      try {
        const ws = String(base.workspace || '');
        const r = writePersonaFile(ws, String(_payload?.dir ?? ''), String(_payload?.name ?? ''), String(_payload?.text ?? ''));
        if (!r.ok) return rpcFailure('bnn/persona-write-failed', r.error || '保存失败');
        return rpcOk({ bytes: r.bytes, backup: r.backup ?? '' });
      } catch (error) {
        return rpcFailure('bnn/persona-write-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.personaImport) {
      try {
        const ws = String(base.workspace || '');
        const overwrite = _payload?.overwrite === true;
        let files = Array.isArray(_payload?.files) ? _payload.files : [];
        // 也支持整包 zip（前端把 zip 读成 base64 传上来，后端解）
        const b64 = String(_payload?.zipBase64 ?? '');
        if (files.length === 0 && b64) {
          let buf;
          try { buf = Buffer.from(b64, 'base64'); } catch { return rpcFailure('bnn/bad-param', 'zip 内容不是合法的 base64'); }
          const z = readPersonaZip(buf);
          if (!z.ok) return rpcFailure('bnn/persona-import-failed', z.error || '解压失败');
          files = z.files;
        }
        if (files.length === 0) return rpcFailure('bnn/bad-param', '没有可导入的文件');
        const r = importPersonaFiles(ws, files, { overwrite });
        if (!r.ok) {
          // rpcFailure 只接 (code, message)；冲突清单拼进 message 里，
          // 前端按「有同名文件」前缀识别并提供覆盖选项。
          const msg = r.conflicts && r.conflicts.length
            ? '有同名文件：' + r.conflicts.slice(0, 5).join('、') + '（确认覆盖后重试）'
            : (r.error || '导入失败');
          return rpcFailure('bnn/persona-import-failed', msg);
        }
        return rpcOk({ written: r.written ?? [] });
      } catch (error) {
        return rpcFailure('bnn/persona-import-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.personaSelect) {
      try {
        const ws = String(base.workspace || '');
        const r = selectPersona(ws, {
          persona: String(_payload?.name ?? ''),
          groupId: String(_payload?.groupId ?? ''),
        });
        if (!r.ok) return rpcFailure('bnn/persona-select-failed', r.error || '切换失败');
        return rpcOk({ defaultPersona: r.defaultPersona, byGroup: r.byGroup });
      } catch (error) {
        return rpcFailure('bnn/persona-select-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.personaRemove) {
      try {
        const ws = String(base.workspace || '');
        const r = removePersonaFile(ws, String(_payload?.dir ?? ''), String(_payload?.name ?? ''));
        if (!r.ok) return rpcFailure('bnn/persona-remove-failed', r.error || '删除失败');
        return rpcOk({ archivedTo: r.archivedTo ?? '' });
      } catch (error) {
        return rpcFailure('bnn/persona-remove-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── 规则（代码门禁）：读 / 写 / 同步文档 ──
    if (method === BNN_METHODS.rulesList) {
      try {
        const info = typeof base.rulesInfo === 'function'
          ? base.rulesInfo()
          : { file: '', rules: normalizeRules(undefined), docs: [] };
        return rpcOk({
          rules: info.rules,
          file: info.file,
          docs: info.docs,
          groups: RULE_GROUPS,
          specs: RULE_SPECS,
        });
      } catch (error) {
        return rpcFailure('bnn/rules-read-failed', error instanceof Error ? error.message : String(error));
      }
    }

    if (method === BNN_METHODS.rulesSet) {
      try {
        const patch = _payload && typeof _payload === 'object' && !Array.isArray(_payload) ? _payload.patch : null;
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          return rpcFailure('bnn/bad-param', '缺少规则补丁（patch）');
        }
        if (typeof base.saveRules !== 'function') {
          return rpcFailure('bnn/not-ready', '规则引擎未就绪');
        }
        const r = base.saveRules(patch);
        if (!r || r.ok !== true) {
          return rpcFailure('bnn/rules-save-failed', (r && r.error) || '规则保存失败');
        }
        diag('rules.save', { keys: Object.keys(patch), synced: Array.isArray(r.synced) ? r.synced.length : 0 });
        return rpcOk({ ok: true, rules: r.rules, synced: r.synced || [], message: '规则已保存并生效（门禁与提示词同源）' });
      } catch (error) {
        return rpcFailure('bnn/rules-save-failed', error instanceof Error ? error.message : String(error));
      }
    }

    // ── OneBot 端口探测（一键接入向导）：只扫本机固定常见端口，不接任意 host ──
    if (method === BNN_METHODS.platformScan) {
      const saved = resolvePlatforms(base.config || {}).onebot11 || {};
      const token = String(_payload?.token || saved.token || '').trim();
      try {
        const ports = Array.isArray(base.config?.onebot?.scanPorts) ? base.config.onebot.scanPorts : undefined;
        const results = await scanOneBotLocal({ token, timeoutMs: 2000, ports });
        return rpcOk({ ok: true, found: results.filter((r) => r.ok === true).length, results });
      } catch (e) {
        return rpcFailure('bnn/platform-scan-failed', e instanceof Error ? e.message : String(e));
      }
    }
    // ── 平台探活（OneBot11）：只连接+取登录信息，不写配置、不落 token ──
    if (method === BNN_METHODS.platformProbe) {
      const id = String(_payload?.id || 'onebot11');
      if (id !== 'onebot11') return rpcFailure('bnn/bad-param', '目前只支持 OneBot11 探活');
      const saved = resolvePlatforms(base.config || {}).onebot11 || {};
      const wsUrl = String(_payload?.wsUrl || saved.wsUrl || '').trim();
      const token = String(_payload?.token || saved.token || '').trim();
      const selfId = String(_payload?.selfId || saved.selfId || '').trim();
      if (!wsUrl) return rpcFailure('bnn/bad-param', '需要 WebSocket 地址（如 ws://127.0.0.1:3001）');
      if (!token) return rpcFailure('bnn/bad-param', '需要 access_token：OneBot 空 token 拒绝启动');
      const adapter = createOneBot11Adapter({
        url: wsUrl, token, selfId, logger,
        reconnectMs: 800, timeoutMs: 6000, heartbeatTimeoutMs: 60000,
      });
      const withTimeout = (promise, ms, message) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        if (typeof timer.unref === 'function') timer.unref();
        promise.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
      });
      const t0 = Date.now();
      try {
        await withTimeout(adapter.start({ emit: () => {} }), 8000,
          '连接超时（8s）：检查地址/端口，以及 OneBot 是否已开启「正向 WebSocket」');
        const login = await withTimeout(adapter.getLoginInfo(), 6000,
          '拿不到登录信息：access_token 可能不正确，或 OneBot 侧还没有登录 QQ');
        const version = await withTimeout(adapter.getVersionInfo(), 4000, 'get_version_info 超时').catch(() => null);
        const status = await withTimeout(adapter.getStatus(), 4000, 'get_status 超时').catch(() => null);
        const health = adapter.health();
        return rpcOk({
          ok: true, id, latencyMs: Date.now() - t0,
          login: { userId: String(login?.user_id ?? ''), nickname: String(login?.nickname ?? '') },
          version, status, selfId: String(health.selfId || ''),
        });
      } catch (e) {
        const message = String(e instanceof Error ? e.message : e).slice(0, 240);
        try { diag('platform.probe-fail', { platform: 'onebot11', error: message.slice(0, 160) }); } catch { /* ignore */ }
        return rpcFailure('bnn/platform-probe-failed', message);
      } finally {
        try { await adapter.stop(); } catch { /* ignore */ }
      }
    }
    // ── 热重载（dev-only）──
    if (method === BNN_METHODS.devReload) {
      try {
        if (!isReloadEnabled()) return rpcFailure('bnn/reload-disabled', '热重载是 dev-only：设置 BNN_DEV_RELOAD=1 后重启引擎启用');
        diag('panel.devReload');
        const r = await softReload({ base, logger });
        if (r && r.ok === true) return rpcOk(r);
        return rpcFailure('bnn/reload-failed', String(r && r.error || '重载失败'));
      } catch (e) {
        return rpcFailure('bnn/reload-failed', e instanceof Error ? e.message : String(e));
      }
    }
    if (method === BNN_METHODS.platformSwap) {
      try {
        diag('panel.platformSwap');
        const r = await hotSwapAdapter({ base, config: base.config || {}, logger });
        if (r && r.ok === true) return rpcOk(r);
        return rpcFailure('bnn/platform-swap-failed', String(r && r.error || '适配器热插拔失败'));
      } catch (e) {
        return rpcFailure('bnn/platform-swap-failed', e instanceof Error ? e.message : String(e));
      }
    }
    // ── 模型/成本看板 ──
    if (method === BNN_METHODS.costSummary) {
      try {
        const days = Math.max(1, Math.min(31, Number(_payload?.days) || 7));
        return rpcOk(costSummary(base.dataRoot, { days }));
      } catch (e) { return rpcFailure('bnn/cost-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.costReset) {
      try { resetCosts(base.dataRoot); diag('cost.reset'); return rpcOk({ ok: true }); }
      catch (e) { return rpcFailure('bnn/cost-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── MCP 扩展配置（宿主 mcpManager 贡献层） ──
    if (method === BNN_METHODS.mcpList) {
      try {
        const ctx = getCtx ? getCtx() : null;
        const st = await mcpStatus(ctx);
        return rpcOk({ ...st, config: readMcpConfig(base.dataRoot), file: join(base.dataRoot, 'config', 'mcp-servers.json') });
      } catch (e) { return rpcFailure('bnn/mcp-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.mcpSet) {
      try {
        const s = sanitizeServer(_payload?.server ?? _payload ?? {});
        if (!s) return rpcFailure('bnn/bad-param', 'MCP server 配置不合法（name 需 a-z0-9_-，stdio 需 command，HTTP 需 url）');
        const cur = readMcpConfig(base.dataRoot);
        const rest = cur.servers.filter((x) => x.name !== s.name);
        const next = writeMcpConfig(base.dataRoot, { servers: [...rest, s] });
        diag('mcp.set', { name: s.name, transport: s.transport, enabled: s.enabled });
        return rpcOk({ ok: true, server: s, total: next.servers.length, restartRequired: true });
      } catch (e) { return rpcFailure('bnn/mcp-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.mcpRemove) {
      try {
        const name = String(_payload?.name || '').trim().toLowerCase();
        if (!name) return rpcFailure('bnn/bad-param', '缺 name');
        const cur = readMcpConfig(base.dataRoot);
        const next = writeMcpConfig(base.dataRoot, { servers: cur.servers.filter((x) => x.name !== name) });
        diag('mcp.remove', { name });
        return rpcOk({ ok: true, total: next.servers.length, restartRequired: true });
      } catch (e) { return rpcFailure('bnn/mcp-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.mcpProbe || method === BNN_METHODS.mcpRestart) {
      try {
        const ctx = getCtx ? getCtx() : null;
        const mgr = (() => { try { return ctx?.get?.('mcpManager') ?? null; } catch { return null; } })();
        if (!mgr) return rpcOk({ ok: false, error: '宿主没有 mcpManager（需要 web profile 的 dsh-mcp-manager 行）' });
        const name = String(_payload?.name || '').trim().toLowerCase();
        const full = name.startsWith('bnn-') ? name : 'bnn-' + name;
        if (method === BNN_METHODS.mcpRestart) {
          if (typeof mgr.restart !== 'function') return rpcOk({ ok: false, error: '宿主 mcpManager 不支持 restart' });
          await mgr.restart(full);
          return rpcOk({ ok: true, restarted: full });
        }
        if (typeof mgr.probe !== 'function') return rpcOk({ ok: false, error: '宿主 mcpManager 不支持 probe' });
        const r = await mgr.probe(full);
        return rpcOk({ ok: true, result: r ?? null });
      } catch (e) { return rpcFailure('bnn/mcp-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── 插件市场（轻量索引 + 安装/卸载） ──
    if (method === BNN_METHODS.marketStatus) {
      try {
        const idx = readMarketIndex(base.dataRoot);
        const modsNow = getModules ? getModules() : null;
        const installed = new Map();
        for (const l of (modsNow?.loaded || [])) installed.set(String(l.id || ''), String(l.version || ''));
        return rpcOk({ index: idx, installed: [...installed].map(([id, version]) => ({ id, version })) });
      } catch (e) { return rpcFailure('bnn/market-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.marketRefresh) {
      try {
        const url = String(_payload?.url || '').trim();
        if (url) {
          const r = await fetchMarketIndex(url);
          if (!r.ok) return rpcFailure('bnn/market-failed', r.error || '拉取索引失败');
          const written = writeMarketIndex(base.dataRoot, { ...r.raw, source: r.url });
          return rpcOk({ ok: true, source: r.url, total: written.plugins.length, plugins: written.plugins });
        }
        return rpcOk({ ok: true, ...readMarketIndex(base.dataRoot) });
      } catch (e) { return rpcFailure('bnn/market-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.marketInstall) {
      try {
        const id = String(_payload?.id || '').trim();
        const idx = readMarketIndex(base.dataRoot);
        const entry = idx.plugins.find((p) => p.id === id);
        if (!entry) return rpcFailure('bnn/bad-param', '索引里没有这个插件：' + id.slice(0, 40));
        if (!/^https?:\/\//i.test(entry.zipUrl)) return rpcFailure('bnn/bad-param', '该条目没有可下载的 zipUrl');
        const dl = await fetchZip(entry.zipUrl);
        if (!dl.ok) return rpcFailure('bnn/market-failed', dl.error || '下载 zip 失败');
        if (entry.sha256 && sha256Of(dl.buf) !== entry.sha256) return rpcFailure('bnn/market-failed', 'sha256 校验失败，已拒绝安装');
        const inst = base.installer;
        if (!inst || typeof inst.inspect !== 'function') return rpcFailure('bnn/market-failed', '模块安装器未就绪');
        const ins = await inst.inspect(dl.buf);
        if (!ins.ok) return rpcFailure('bnn/market-failed', ins.error || '模块校验失败');
        if (ins.id !== id) return rpcFailure('bnn/market-failed', 'zip 内模块 id（' + ins.id + '）与索引条目（' + id + '）不一致');
        if ((ins.existing && !ins.existingBuiltin) ? false : ins.existingBuiltin) return rpcFailure('bnn/market-failed', '内置模块不能被市场覆盖');
        const com = await inst.commit(ins.token, { force: ins.existing === true });
        if (!com.ok) return rpcFailure('bnn/market-failed', com.error || '安装失败');
        diag('market.install', { id, action: com.action || 'install', mounted: com.mounted === true });
        return rpcOk({ ok: true, id, action: com.action || 'install', mounted: com.mounted === true, version: entry.version });
      } catch (e) { return rpcFailure('bnn/market-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.marketUninstall) {
      try {
        const id = String(_payload?.id || '').trim();
        const inst = base.installer;
        if (!inst || typeof inst.remove !== 'function') return rpcFailure('bnn/market-failed', '模块安装器未就绪');
        const r = await inst.remove(id);
        if (!r.ok) return rpcFailure('bnn/market-failed', r.error || '卸载失败');
        diag('market.uninstall', { id });
        return rpcOk({ ok: true, id, archivedTo: r.archivedTo || '' });
      } catch (e) { return rpcFailure('bnn/market-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── 知识库：多格式正文导入 / 重建索引 ──
    if (method === BNN_METHODS.knowledgeImport) {
      try {
        let title = String(_payload?.title || '').trim().slice(0, 80);
        let text = String(_payload?.text || '');
        let format = String(_payload?.format || 'text').toLowerCase();
        const scope = String(_payload?.scope || 'global').trim() || 'global';
        const base64 = String(_payload?.base64 || '');
        const filename = String(_payload?.filename || '').slice(0, 120);
        if (base64) {
          let buf;
          try { buf = Buffer.from(base64.replace(/^data:[^,]+,/, ''), 'base64'); } catch { return rpcFailure('bnn/bad-param', 'base64 解码失败'); }
          const parsed = extractDocumentText(buf, filename || 'doc.txt');
          if (!parsed.ok) return rpcFailure('bnn/parse-failed', parsed.error || '文档解析失败');
          text = parsed.text || '';
          format = parsed.format || 'doc';
          if (!title) title = filename.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || '导入文档';
        } else if (format === 'html') {
          text = knowledgeKind.htmlToText(text);
        }
        if (!title || !text.trim()) return rpcFailure('bnn/bad-param', '标题与正文都不能为空');
        if (text.length > 200_000) return rpcFailure('bnn/bad-param', '正文太长（>200000 字）');
        if (!/^(global|[0-9A-Fa-f]{16,64})$/.test(scope)) return rpcFailure('bnn/bad-param', 'scope 不合法');
        const r = await knowledgeKind.upsertNote(base.deps, scope, { kind: 'knowledge', title, body: text, by: 'DSH 面板', byId: 'dsh-panel', source: 'panel-' + format });
        diag('knowledge.import', { scope, title, format, chars: text.length });
        return rpcOk({ id: r.id, scope, title, chars: text.length, format, hybrid: true });
      } catch (e) { return rpcFailure('bnn/knowledge-save-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.knowledgeReindex) {
      try {
        // P0：配置了 embedding 时构建向量缓存；未配置则保持 BM25 + 64 维哈希向量，返回说明不报错
        const stats = typeof base.knowledgeStats === 'function' ? base.knowledgeStats() : knowledgeKind.knowledgeStats(base.deps);
        const scope = String(_payload?.scope || 'all').trim() || 'all';
        if (typeof knowledgeKind.reindexEmbeddings === 'function') {
          const r = await knowledgeKind.reindexEmbeddings(base.deps, scope);
          if (r && r.ok === true) {
            diag('knowledge.reindex', { notes: r.notes || 0, chunks: r.chunks || 0, embedded: r.embedded || 0, cached: r.cached || 0 });
            return rpcOk({ ok: true, total: r.notes || 0, chunks: r.chunks || 0, embedded: r.embedded || 0, cached: r.cached || 0, model: r.model || '', hybrid: 'bm25+dense', note: '已构建 embedding 向量缓存（模型 ' + String(r.model || '') + '）' });
          }
        }
        diag('knowledge.reindex', { notes: stats.total || 0 });
        return rpcOk({ ok: true, total: stats.total || 0, hybrid: 'bm25+vector', note: '检索为 BM25 + 64 维哈希向量融合（配置 knowledge.embedding* 可启用语义检索）' });
      } catch (e) { return rpcFailure('bnn/knowledge-reindex-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── 备份：列出备份 / 恢复 ──
    if (method === BNN_METHODS.backupList) {
      try {
        const botRoot = String(base.deps?.paths?.bot || '');
        const dir = join(botRoot, '备份');
        const items = [];
        let names = [];
        try { names = readdirSync(dir).filter((n) => /\.zip$/i.test(n)); } catch { names = []; }
        for (const n of names.sort().reverse().slice(0, 50)) {
          try { const st = statSync(join(dir, n)); items.push({ name: n, bytes: st.size, mtimeMs: st.mtimeMs }); } catch { /* ignore */ }
        }
        return rpcOk({ dir, items });
      } catch (e) { return rpcFailure('bnn/backup-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.backupRestore) {
      try {
        const name = String(_payload?.name || '').trim();
        if (!/\.zip$/i.test(name) || name.includes('/') || name.includes('\\')) return rpcFailure('bnn/bad-param', '备份文件名不合法');
        const botRoot = String(base.deps?.paths?.bot || '');
        const file = join(botRoot, '备份', name);
        if (!existsSync(file)) return rpcFailure('bnn/not-found', '备份不存在：' + name);
        const dataRoot = String(base.dataRoot || '');
        const buf = readFileSync(file);
        const r = unzipTo(buf, dataRoot);
        if (!r || r.ok !== true) return rpcFailure('bnn/backup-failed', (r && r.error) || '解压失败');
        diag('backup.restore', { name, files: r.files || 0 });
        return rpcOk({ ok: true, name, files: r.files || 0, note: '已恢复到数据根；覆盖前请重启引擎让缓存失效' });
      } catch (e) { return rpcFailure('bnn/backup-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── 能力接入层总览 ──
    if (method === BNN_METHODS.integrationsStatus) {
      try {
        const ctx = getCtx ? getCtx() : null;
        const modsNow = getModules ? getModules() : null;
        return rpcOk(integrationsStatus({ ctx, base, config: base.config || base.deps?.config || {}, modules: modsNow }));
      } catch (e) { return rpcFailure('bnn/integrations-failed', e instanceof Error ? e.message : String(e)); }
    }
    // ── QQ 官方全局自定义菜单（单聊生效，最多 10 项） ──
    if (method === BNN_METHODS.qqMenuPreset) {
      try {
        return rpcOk({ limit: 10, items: qqMenuPresetItems(), commands: QQ_MENU_PRESET.map((x) => ({ ...x })), note: '点击「写入 QQ 菜单」后，单聊输入框上方的菜单会显示这 10 项；点一下等价于发送对应指令。' });
      } catch (e) { return rpcFailure('bnn/menu-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.qqMenuGet) {
      try {
        const api = base.apiForPlatform ? base.apiForPlatform('qq') : null;
        if (!api || typeof api.menuGet !== 'function') return rpcFailure('bnn/menu-failed', 'QQ 官方接口未就绪（需要 QQ 机器人已连接）');
        const r = await api.menuGet();
        if (!r || r.ok !== true) {
          const hint = r && r.error && r.error.hint ? String(r.error.hint) : '读取菜单失败';
          return rpcFailure('bnn/menu-failed', hint);
        }
        const menu = (r.data && r.data.menu && typeof r.data.menu === 'object') ? r.data.menu : {};
        const items = Array.isArray(menu.items) ? menu.items : [];
        return rpcOk({ items, count: items.length, limit: 10 });
      } catch (e) { return rpcFailure('bnn/menu-failed', e instanceof Error ? e.message : String(e)); }
    }
    if (method === BNN_METHODS.qqMenuSet) {
      try {
        const api = base.apiForPlatform ? base.apiForPlatform('qq') : null;
        if (!api || typeof api.menuSet !== 'function') return rpcFailure('bnn/menu-failed', 'QQ 官方接口未就绪（需要 QQ 机器人已连接）');
        const rawItems = Array.isArray(_payload?.items) ? _payload.items : null;
        if (!rawItems || rawItems.length === 0) return rpcFailure('bnn/bad-param', '菜单至少需要 1 项（官方没有删除接口，不能用空菜单覆盖）');
        if (rawItems.length > 10) return rpcFailure('bnn/bad-param', '菜单最多 10 项，当前 ' + rawItems.length + ' 项');
        for (let i = 0; i < rawItems.length; i += 1) {
          const bad = checkItem(rawItems[i], i);
          if (bad) return rpcFailure('bnn/bad-param', bad);
        }
        const r = await api.menuSet({ items: rawItems.map(toOfficial) });
        if (!r || r.ok !== true) {
          const hint = r && r.error && r.error.hint ? String(r.error.hint) : '设置菜单失败';
          return rpcFailure('bnn/menu-failed', hint);
        }
        diag('qqmenu.set', { count: rawItems.length });
        return rpcOk({ ok: true, count: rawItems.length });
      } catch (e) { return rpcFailure('bnn/menu-failed', e instanceof Error ? e.message : String(e)); }
    }    logger?.debug?.('[面板] 未知方法：' + method);
    return rpcFailure('bnn/unknown-method', '未知方法：' + method);
  };
}

/**
 * 注册面板端点（fail-soft：宿主没有 connection 服务时静默跳过）。
 *
 * @param {object} ctx cordis 上下文
 * @param {{getBase:Function, getModules:Function, logger?:object}} deps
 */
export function registerAdminRpc(ctx, deps) {
  try {
    diag('rpc.register', { endpoint: BNN_RPC_ENDPOINT, path: '/api/' + BNN_RPC_ENDPOINT });
    return registerPluginRpc(ctx, BNN_RPC_ENDPOINT, createAdminHandler({ ...deps, getCtx: () => ctx }));
  } catch (e) {
    diag('rpc.register.fail', { error: e instanceof Error ? e.message : String(e) });
    deps.logger?.warn?.('[面板] 端点注册失败：' + (e instanceof Error ? e.message : String(e)));
    return undefined;
  }
}
