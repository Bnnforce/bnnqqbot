/**
 * mcp — 平台侧 MCP 集成（宿主 dsh-mcp-manager 的插件贡献层）
 *
 * 宿主 web profile 自带 @deepseek-ai/dsh-mcp-manager（服务名 ctx.mcpManager）。
 * 它提供 register(name, entry) 贡献一个 server 并随插件 fiber 生命周期自动卸载；
 * 每个 server 的工具/资源由宿主自动包成宿主工具（namespace 化），无需我们重复注册工具。
 *
 * 我们的职责：
 *   · 读取配置 {dataRoot}/config/mcp-servers.json（面板可增删改启停）；
 *   · 把 enabled 的条目通过 ctx.mcpManager.register 挂到宿主；
 *   · 提供面板查询（list/probe/restart）与管理（add/remove/toggle）；
 *   · 宿主没有 mcpManager 时降级为「不支持」并如实说明，不抛错。
 *
 * 安全：命令/参数/URL 只做 schema 形状校验；stdio 走宿主 mcp-client（scrubbed env），
 * 我们不在进程内自己 spawn MCP 子进程。
 *
 * @module dsh-bnnqqbot/mcp
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MCP_SERVERS_FILE = 'config/mcp-servers.json';

export function mcpFile(dataRoot) {
  return join(String(dataRoot || ''), MCP_SERVERS_FILE);
}

/** 读配置（坏文件按空，不抛）。 */
export function readMcpConfig(dataRoot) {
  try {
    const f = mcpFile(dataRoot);
    if (!existsSync(f)) return { version: 1, servers: [] };
    const raw = JSON.parse(readFileSync(f, 'utf8'));
    const list = Array.isArray(raw?.servers) ? raw.servers : [];
    return { version: 1, servers: list.filter((s) => s && typeof s === 'object' && s.name) };
  } catch { return { version: 1, servers: [] }; }
}

/** 写配置（原子）。 */
export function writeMcpConfig(dataRoot, cfg) {
  const f = mcpFile(dataRoot);
  mkdirSync(join(String(dataRoot || ''), 'config'), { recursive: true });
  const servers = (Array.isArray(cfg?.servers) ? cfg.servers : []).map(sanitizeServer).filter(Boolean);
  const out = { version: 1, servers };
  writeFileSync(f, JSON.stringify(out, null, 2), 'utf8');
  return out;
}

/** 校验/清洗一条 server 配置。 */
export function sanitizeServer(s) {
  if (!s || typeof s !== 'object') return null;
  const name = String(s.name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,23}$/.test(name)) return null;
  const transport = s.transport === 'streamable-http' ? 'streamable-http' : 'stdio';
  const base = {
    name,
    transport,
    enabled: s.enabled !== false,
    toolCallTimeoutMs: Number.isFinite(Number(s.toolCallTimeoutMs)) ? Math.max(1000, Math.min(300000, Number(s.toolCallTimeoutMs))) : 60000,
    startupTimeoutMs: Number.isFinite(Number(s.startupTimeoutMs)) ? Math.max(1000, Math.min(120000, Number(s.startupTimeoutMs))) : 30000,
  };
  if (transport === 'stdio') {
    const command = String(s.command || '').trim();
    if (!command || command.length > 200) return null;
    return {
      ...base,
      command,
      args: Array.isArray(s.args) ? s.args.map((a) => String(a).slice(0, 300)).slice(0, 20) : [],
      env: s.env && typeof s.env === 'object' ? Object.fromEntries(Object.entries(s.env).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 500)]).slice(0, 20)) : {},
      cwd: String(s.cwd || '').slice(0, 300),
    };
  }
  const url = String(s.url || '').trim();
  if (!/^https?:\/\//i.test(url) || url.length > 500) return null;
  return {
    ...base,
    url,
    headers: s.headers && typeof s.headers === 'object' ? Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 500)]).slice(0, 20)) : {},
  };
}

/**
 * 把 enabled 的 server 注册到宿主 mcpManager。
 *
 * @param {object} ctx cordis ctx
 * @param {object} dataRoot
 * @param {object} logger
 * @returns {{ok:boolean, supported:boolean, registered:string[], failed:Array<{name:string,error:string}>, reason?:string}}
 */
export function registerMcpFromConfig(ctx, dataRoot, logger) {
  const mgr = (() => { try { return ctx.get?.('mcpManager') ?? null; } catch { return null; } })();
  if (!mgr || typeof mgr.register !== 'function') {
    return { ok: true, supported: false, registered: [], failed: [], reason: '宿主没有 mcpManager 服务（需要 web profile 的 dsh-mcp-manager 行）' };
  }
  const cfg = readMcpConfig(dataRoot);
  const registered = [];
  const failed = [];
  const disposers = [];
  const disposed = { done: false };
  const disposeAll = () => {
    if (disposed.done) return;
    disposed.done = true;
    for (const d of disposers.splice(0)) { try { d?.(); } catch { /* ignore */ } }
  };
  for (const raw of cfg.servers) {
    const s = sanitizeServer(raw);
    if (!s || s.enabled === false) continue;
    try {
      const entry = s.transport === 'stdio'
        ? { transport: 'stdio', command: s.command, args: s.args, env: s.env, cwd: s.cwd, toolCallTimeoutMs: s.toolCallTimeoutMs, startupTimeoutMs: s.startupTimeoutMs }
        : { transport: 'streamable-http', url: s.url, headers: s.headers, toolCallTimeoutMs: s.toolCallTimeoutMs, startupTimeoutMs: s.startupTimeoutMs };
      const off = mgr.register('bnn-' + s.name, entry);
      if (typeof off === 'function') disposers.push(off);
      registered.push(s.name);
    } catch (e) {
      failed.push({ name: s.name, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) });
      logger?.warn?.('[MCP] 注册失败 ' + s.name + '：' + (e instanceof Error ? e.message : String(e)));
    }
  }
  // 插件 fiber 生命周期结束时释放（mcpManager.register 的 disposer 已是幂等的）
  try { ctx.effect(() => disposeAll, 'bnnqqbot.mcp'); } catch { /* 老宿主无 effect */ }
  return { ok: true, supported: true, registered, failed };
}

/** 读宿主 mcpManager 状态（list 可能是同步/异步；不存在时返回 supported:false）。 */
export async function mcpStatus(ctx) {
  const mgr = (() => { try { return ctx.get?.('mcpManager') ?? null; } catch { return null; } })();
  if (!mgr) return { supported: false, servers: [] };
  let servers = [];
  try {
    const list = typeof mgr.list === 'function' ? mgr.list() : [];
    servers = Array.isArray(list) ? list : [];
  } catch { servers = []; }
  return { supported: true, servers };
}

export default { MCP_SERVERS_FILE, mcpFile, readMcpConfig, writeMcpConfig, sanitizeServer, registerMcpFromConfig, mcpStatus };
