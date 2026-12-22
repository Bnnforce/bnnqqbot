/**
 * platform/runtime — 非 QQ 平台运行时（OneBot11 / Telegram）
 *
 * 目标：同一套会话/人格/数据/出站链路，喂不同平台适配器。
 * 不复刻 QQ 网关（QR 绑定/被动窗口/卡片），而是：
 *   · 适配器事件 → 归一化 → 与 QQ 同形的消息 → handleInbound；
 *   · 出站：现有 outbound/sendOutgoing 走 bot shim → 适配器 send；
 *   · 会话键带平台命名空间（qqbot:<platform>:<account>:<scope>:<peer>）；
 *   · 斜杠命令走 buildCommandList 直连（QQ 是 SDK 中间件链）。
 *
 * 只负责非 QQ；QQ 仍走 gateway/bootstrap（零行为变化、零回归）。
 */
import { createAdapterRegistry } from './registry.js';
import { createFakeAdapter } from './adapters/fake.js';
import { createOneBot11Adapter } from './adapters/onebot11.js';
import { createTelegramAdapter } from './adapters/telegram.js';
import { createSatoriAdapter } from './adapters/satori.js';
import { SessionManager } from '../session/index.js';
import { AccountAccessService } from '../runtime/account-service.js';
import { ReplyLimiter } from '../transport/reply-limiter.js';
import { createOutboundHandler, createTurnTracker, QqInputRegistry } from '../transport/index.js';
import { handleInbound } from '../transport/inbound.js';
import { sendOutgoing } from '../transport/send-out.js';
import { inputOriginTtlMs } from '../transport/qq-input-origin.js';
import { parseStreamFrame } from '../transport/events.js';
import { diag } from '../transport/diag.js';
import { runWithTrace, newTraceId } from '../base/trace.js';
import { currentBase, currentModules } from '../modules/index.js';
import { buildCommandList } from '../commands/index.js';
import { PLATFORM_IDS, resolvePlatforms, enabledPlatformIds, platformReady, platformAccountId, managerConfigForPlatform, platformWireConfig } from './settings.js';

export const SUPPORTED_PLATFORMS = ['qq', 'onebot11', 'telegram', 'satori', 'none'];

/**
 * 平台配置投影（唯一读取点；config-consumers 要求键有读者）。
 * 兼容旧测试的 platform/onebot/telegram/satori 字段，同时暴露多平台解析结果。
 */
export function platformConfigOf(config = {}) {
  const r = resolvePlatforms(config);
  const platform = r.managed ? 'multi' : String(config.platform || 'qq');
  const ownerBlock = r[platform] || r.qq;
  return {
    platform,
    managed: r.managed,
    owners: Array.isArray(ownerBlock.owners) ? ownerBlock.owners : [],
    onebot: { url: r.onebot11.wsUrl, token: r.onebot11.token, selfId: r.onebot11.selfId },
    satori: { url: r.satori.wsUrl, token: r.satori.token },
    telegram: { token: r.telegram.botToken },
    platforms: r,
  };
}

/** 造单个非 QQ 平台的适配器实例（按 platformId 选择；未配置返回 null） */
export function createPlatformAdapter(config = {}, { logger = null, wsImpl = null, fetchImpl = null, platformId = null } = {}) {
  const r = resolvePlatforms(config);
  const id = String(platformId || config.platform || 'qq');
  if (id === 'onebot11') return createOneBot11Adapter({ url: r.onebot11.wsUrl, token: r.onebot11.token, logger, wsImpl });
  if (id === 'telegram') return createTelegramAdapter({ token: r.telegram.botToken, logger, fetchImpl });
  if (id === 'satori') return createSatoriAdapter({ url: r.satori.wsUrl, token: r.satori.token, logger, wsImpl, fetchImpl });
  if (id === 'fake') return createFakeAdapter();
  return null;
}

/**
 * 把统一 BnnMessage 转成 inbound 认得的消息形状（与 QQ SDK 事件同形）。
 * 群聊：kind='group' / groupOpenid；私聊：kind='c2c'。
 */
export function bnnToInboundMessage(bnn) {
  const scope = bnn.scope === 'group' ? 'group' : 'c2c';
  const wasMentioned = Array.isArray(bnn.parts) && bnn.parts.includes('mention');
  const msg = {
    kind: scope,
    rawEventType: scope === 'group' ? 'GROUP_AT_MESSAGE_CREATE' : 'C2C_MESSAGE_CREATE',
    messageId: bnn.messageId || '',
    timestamp: bnn.ts || Date.now(),
    content: String(bnn.content || ''),
    author: { id: String(bnn.senderId || ''), name: String(bnn.senderName || '') },
    mentions: wasMentioned ? [{ is_you: true }] : [],
    attachments: [],
    ...(scope === 'group' ? { groupOpenid: String(bnn.peerId || ''), groupId: String(bnn.peerId || '') } : {}),
  };
  const state = { mention: { wasMentioned }, quote: { source: 'none' }, history: '', downloadedFiles: [], processedAttachments: [] };
  return { msg, state, wasMentioned, scope, peerId: scope === 'group' ? String(bnn.peerId || bnn.senderId || '') : String(bnn.senderId || bnn.peerId || '') };
}

/** 造一个 bot shim：让 sendOutgoing / outbound / sendMarkdownChunked 直接走适配器 */
export function createPlatformBotShim({ adapter, logger = null } = {}) {
  const sendText = async (target, text, keyboard) => {
    const parts = [{ type: 'text', text: String(text ?? '') }];
    const res = await adapter.send(target, parts);
    return res;
  };
  return {
    async send(opts = {}) {
      const target = opts.target || {};
      const text = opts.markdown?.content !== undefined ? String(opts.markdown.content) : String(opts.content ?? '');
      return sendText(target, text, opts.keyboard);
    },
    async sendMarkdown(target, content, opts) { return sendText(target, content, opts?.keyboard); },
    async sendImage(target, source) { return adapter.send(target, [{ type: 'image', path: String(source && (source.localPath || source.path || source) || '') }]); },
    async sendFile(target, source) { return adapter.send(target, [{ type: 'file', path: String(source?.localPath || source?.path || source || ''), name: String(source?.fileName || '') }]); },
    async sendVoice(target, source) { return adapter.send(target, [{ type: 'voice', path: String(source?.localPath || source?.path || source || '') }]); },
    async sendVideo(target, source) { return adapter.send(target, [{ type: 'video', path: String(source?.localPath || source?.path || source || '') }]); },
  };
}

/** 斜杠命令分发（非 QQ 平台）：返回已处理=true 时不再进 agent */
export async function dispatchSlashCommand({ text, manager, config, logger, cmdCtx }) {
  const raw = String(text || '').trim();
  if (!raw.startsWith('/') && !raw.startsWith('／')) return { handled: false };
  const body = raw.replace(/^[/／]/, '');
  const sp = body.split(/\s+/);
  const name = sp[0] || '';
  const args = sp.slice(1).join(' ');
  if (!name) return { handled: false };
  const base = currentBase();
  const mods = currentModules();
  const platformId = String((cmdCtx && (cmdCtx.platform || (cmdCtx.replyTarget && cmdCtx.replyTarget.platform))) || config?.platform || 'qq');
  const moduleCommands = Array.isArray(mods?.commands) ? mods.commands : [];
  let cmd = null;
  try {
    // 与 QQ 中间件同一套命令清单/门禁：带当前平台上下文（ownerOnly/canManage 按平台主人）
    await runWithTrace({ platform: platformId, scope: String(cmdCtx?.scope || '') }, async () => {
      const builtins = buildCommandList({
        manager, config, logger,
        moduleCommands: () => moduleCommands.map((c) => ({ name: c.name, description: c.description || '', run: async (cx) => c.run(cx) })),
        isOwner: (id) => { try { return base?.isOwner(id, platformId) === true; } catch { return false; } },
      });
      cmd = builtins.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes(name)) || null;
      if (!cmd) {
        const m = moduleCommands.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes(name));
        if (m) cmd = { name: m.name, run: m.run, description: m.description, ownerOnly: m.ownerOnly === true };
      }
    });
  } catch { cmd = null; }
  if (!cmd) {
    // 未知命令：交给 agent（它可能自然语言处理）；不吞消息
    return { handled: false };
  }
  const full = { ...cmdCtx, args, text: raw };
  try {
    const out = typeof cmd.handler === 'function' ? await cmd.handler(full) : await cmd.run(full);
    if (out && typeof out === 'object' && out.kind === 'noop') return { handled: true };
    const result = typeof out === 'string' ? out : (out && typeof out === 'object' && out.kind === 'text' ? String(out.content || '') : (out == null ? '' : String(out)));
    if (result && cmdCtx.bot) {
      await sendOutgoing({ bot: cmdCtx.bot, target: cmdCtx.replyTarget, text: result, config, tag: 'platform-command' });
    }
    return { handled: true };
  } catch (e) {
    diag('platform.command-fail', { name, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) });
    try { await sendOutgoing({ bot: cmdCtx.bot, target: cmdCtx.replyTarget, text: '命令出错了：' + (e instanceof Error ? e.message : String(e)), config, tag: 'platform-command-err' }); } catch { /* ignore */ }
    return { handled: true };
  }
}

/**
 * 启动非 QQ 平台运行时。
 * @returns {Promise<{ok:boolean, error?:string, platform?:string, stop?:Function}>}
 */
/**
 * 启动单个非 QQ 平台运行时（可与其他平台并行）。
 * @param {{ctx:object,agents:object,config:object,logger?:object,base?:object,platformId?:string}} p
 */
export async function startPlatformRuntime({ ctx, agents, config, logger, base, platformId = null } = {}) {
  const platform = String(platformId || config?.platform || 'qq');
  if (platform === 'qq' || platform === 'none') return { ok: false, skipped: true, platform };
  const bio = base || currentBase();
  if (!bio) return { ok: false, error: '基础层未就绪', platform };
  const ready = platformReady(config, platform);
  if (!ready.ok) return { ok: false, error: ready.error, platform };
  const adapter = createPlatformAdapter(config, { logger, platformId: platform });
  if (!adapter) return { ok: false, error: '未知平台：' + platform, platform };
  const registry = createAdapterRegistry({ logger });
  const reg = registry.register(adapter);
  if (!reg.ok) return { ok: false, error: '适配器不合法：' + reg.errors.join('; '), platform };
  const managerConfig = managerConfigForPlatform(config, platform);
  const manager = new SessionManager(ctx, agents, managerConfig, logger);
  try {
    if (typeof bio.registerManager === 'function') bio.registerManager(platform, manager);
    else bio.setManager?.(manager);
  } catch { /* ignore */ }
  try { manager.accountAccess = new AccountAccessService(managerConfig, logger); } catch { /* ignore */ }
  const replyLimiter = new ReplyLimiter({ limit: 4 });
  const botShim = createPlatformBotShim({ adapter, logger });
  const inputRegistry = new QqInputRegistry({ ttlMs: inputOriginTtlMs(managerConfig.processingTimeoutMs) });
  const turnTracker = createTurnTracker(manager, managerConfig, logger, inputRegistry);
  let toolsRegistry; try { toolsRegistry = ctx?.get?.('tools'); } catch { toolsRegistry = undefined; }
  const outbound = createOutboundHandler(manager, botShim, managerConfig, logger, toolsRegistry, undefined, turnTracker);
  try {
    outbound.setTurnEndSource(() => { try { return currentBase()?.turnEnds?.() || []; } catch { return []; } });
  } catch { /* ignore */ }
  const ownsSession = (sessionId) => {
    try { if (manager.findBySessionId?.(sessionId) !== undefined) return true; } catch { /* ignore */ }
    try { return manager.deliveryAddress?.(sessionId) !== undefined; } catch { return false; }
  };
  const offs = [];
  try {
    const off = ctx.on('session/event', (session, event) => {
      const sid = session && session.header ? String(session.header.id || '') : '';
      if (!sid || !ownsSession(sid)) return;
      return outbound.routeSessionEvent(session, event);
    }, { global: true });
    if (typeof off === 'function') offs.push(off);
  } catch { /* ignore */ }
  try {
    const off = ctx.on('agent/assistant-stream', (payload) => {
      const parsed = parseStreamFrame(payload);
      if (parsed === undefined) return;
      if (!ownsSession(parsed.agentId)) return;
      outbound.routeStreamFrame(parsed.agentId, parsed.delta);
    }, { global: true });
    if (typeof off === 'function') offs.push(off);
  } catch { /* ignore */ }
  // ── 入站：适配器事件 → 归一化 → 命令/agent ──
  const onEmit = async (evt) => {
    if (!evt || evt.type !== 'message' || !evt.message) return;
    const bnn = evt.message;
    const traceId = newTraceId();
    const eventKey = platform + ':' + String(bnn.messageId || '') + ':' + String(bnn.senderId || '');
    if (bnn.messageId && bio.dedup) {
      if (!bio.dedup.hit(eventKey)) {
        try { bio.metrics?.inc?.('dedupHit'); } catch { /* ignore */ }
        diag('inbound.duplicate', { platform, eventKey: eventKey.slice(0, 40) });
        return;
      }
    }
    try { bio.metrics?.inc?.('inbound'); } catch { /* ignore */ }
    const norm = bnnToInboundMessage(bnn);
    const { msg, state, scope, peerId } = norm;
    const replyTarget = { scope, targetId: peerId, displayName: String(bnn.senderName || ''), msgId: String(bnn.messageId || ''), replyStyle: { mentionPrefix: '', shouldMention: false, quoteMessageId: '' } };
    const sendCtx = (m) => ({
      platform, scope,
      groupId: scope === 'group' ? peerId : '',
      peerId,
      senderId: String(bnn.senderId || ''),
      senderName: String(bnn.senderName || ''),
      text: String(bnn.content || ''),
      args: '',
      message: m,
      replyTarget,
      state,
      bot: botShim,
    });
    // 与 QQ 同一条数据管道：入站先投基础层事件总线（存档/成员台账/群史素材）
    try {
      if (bio.bus && typeof bio.bus.emit === 'function') {
        void bio.bus.emit('message', {
          platform, scope, peerId: String(peerId ?? ''),
          groupId: scope === 'group' ? String(peerId ?? '') : '',
          senderId: String(bnn.senderId || ''), senderName: String(bnn.senderName || ''),
          msgId: String(bnn.messageId || ''), text: String(bnn.content || ''), kind: 'text', ts: Number(bnn.ts) || Date.now(),
        });
      }
    } catch { /* 数据管道失败不影响回复 */ }
    await runWithTrace({ traceId, eventId: String(bnn.messageId || ''), platform, scope }, async () => {
      try {
        // 斜杠命令（模块/内置）：先于 agent
        const cmd = await dispatchSlashCommand({ text: String(bnn.content || ''), manager, config: managerConfig, logger, cmdCtx: sendCtx(msg) });
        if (cmd.handled) return;
        await handleInbound({ message: msg, state, bot: botShim, replyTarget }, manager, managerConfig, logger, inputRegistry);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        diag('platform.inbound-fail', { platform, error: message.slice(0, 160) });
        try { bio.metrics?.inc?.('errors'); } catch { /* ignore */ }
        logger?.warn?.('[platform] inbound failed: ' + message);
      }
    });
  };
  const started = await registry.start(platform, { config: managerConfig, emit: (evt) => { void onEmit(evt); } });
  if (!started.ok) { for (const off of offs) { try { off(); } catch { /* ignore */ } } return { ok: false, error: started.error || '适配器启动失败', platform }; }
  bio.platforms = bio.platforms && typeof bio.platforms === 'object' ? bio.platforms : {};
  bio.platforms[platform] = { id: platform, label: adapter.label, adapter, registry, manager, botShim, config: managerConfig, startedAt: Date.now() };
  bio.platform = { ...(bio.platform || {}), platform, adapter, registry, platforms: bio.platforms };
  const stop = async () => {
    for (const off of offs) { try { off(); } catch { /* ignore */ } }
    try { await registry.stop(platform); } catch { /* ignore */ }
    try { await manager.disposeAll?.(); } catch { /* ignore */ }
    try { bio.unregisterManager?.(platform); } catch { /* ignore */ }
    if (bio.platforms) delete bio.platforms[platform];
  };
  try { ctx.effect(() => stop, 'bnn.platform.lifecycle.' + platform); } catch { /* ignore */ }
  logger?.info?.('[platform] 已启动 ' + platform + '（' + adapter.label + '）');
  return { ok: true, platform, adapter, registry, manager, stop };
}

/** 启动所有启用的非 QQ 平台（可并行；单平台失败不影响其他平台） */
export async function startPlatformSupervisor({ ctx, agents, config, logger, base } = {}) {
  const bio = base || currentBase();
  if (!bio) return { ok: false, error: '基础层未就绪', results: [] };
  const ids = enabledPlatformIds(config).filter((id) => id !== 'qq');
  const results = [];
  for (const pid of ids) {
    try {
      const r = await startPlatformRuntime({ ctx, agents, config, logger, base: bio, platformId: pid });
      results.push({ platform: pid, ...r });
    } catch (e) {
      results.push({ platform: pid, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { ok: results.every((r) => r.ok !== false), results, platforms: bio.platforms || {} };
}

/** 面板平台状态：启用、就绪、运行、健康、能力、主人 */
export function platformStatusOf(base, config = {}) {
  const r = resolvePlatforms(config);
  const bio = base || currentBase();
  const map = (bio && bio.platforms) || {};
  const items = [];
  for (const id of PLATFORM_IDS) {
    const p = r[id];
    const runtime = map[id] || null;
    const ready = platformReady(config, id);
    let health = null;
    try { health = runtime && runtime.adapter && typeof runtime.adapter.health === 'function' ? runtime.adapter.health() : null; } catch { health = null; }
    if (id === 'qq') {
      const qq = map.qq || {};
      let connection = null;
      try { connection = qq.connection && typeof qq.connection.get === 'function' ? qq.connection.get() : null; } catch { connection = null; }
      items.push({
        id, label: p.label, enabled: p.enabled, ready: ready.ok, readyError: ready.ok ? '' : ready.error,
        configured: Boolean(p.appId && p.appSecret), running: Boolean(qq.bot || qq.manager),
        state: connection ? String(connection.state || 'unknown') : (p.enabled ? (ready.ok ? 'connecting' : 'unconfigured') : 'disabled'),
        lastError: connection && connection.reason ? String(connection.reason) : '', reconnects: Number(connection && connection.attempts) || 0,
        account: p.appId ? String(p.appId).slice(0, 12) : '', owners: p.owners, capabilities: p.capabilities,
        detail: qq.detail || null,
      });
      continue;
    }
    const running = Boolean(runtime && runtime.adapter);
    items.push({
      id, label: p.label, enabled: p.enabled, ready: ready.ok, readyError: ready.ok ? '' : ready.error,
      configured: (id === 'onebot11' || id === 'satori') ? Boolean(p.wsUrl && p.token) : Boolean(p.botToken),
      running, state: running ? String(health && health.state || 'online') : (p.enabled ? (ready.ok ? 'starting' : 'unconfigured') : 'disabled'),
      lastError: String((health && health.lastError) || (runtime && runtime.lastError) || ''),
      reconnects: Number(health && health.reconnects) || 0,
      account: platformAccountId(config, id), owners: p.owners, capabilities: p.capabilities,
      health: health || null,
    });
  }
  return { managed: r.managed, items, wire: platformWireConfig(config) };
}

export default { SUPPORTED_PLATFORMS, platformConfigOf, createPlatformAdapter, bnnToInboundMessage, createPlatformBotShim, dispatchSlashCommand, startPlatformRuntime, startPlatformSupervisor, platformStatusOf };
