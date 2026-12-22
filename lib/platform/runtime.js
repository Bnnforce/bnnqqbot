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

export const SUPPORTED_PLATFORMS = ['qq', 'onebot11', 'telegram', 'satori', 'none'];

/** 平台配置投影（唯一读取点；config-consumers 要求键有读者） */
export function platformConfigOf(config = {}) {
  const platform = String(config.platform || 'qq');
  const ownersByPlatform = config.ownersByPlatform && typeof config.ownersByPlatform === 'object' ? config.ownersByPlatform : {};
  return {
    platform,
    owners: Array.isArray(ownersByPlatform[platform]) ? ownersByPlatform[platform].map(String) : [],
    onebot: { url: String(config.onebotWsUrl || ''), token: String(config.onebotToken || ''), selfId: String(config.onebotSelfId || '') },
    satori: { url: String(config.satoriWsUrl || ''), token: String(config.satoriToken || '') },
    telegram: { token: String(config.telegramBotToken || '') },
  };
}

/** 造非 QQ 平台的适配器实例（按 platform 选择；未配置抛可读错误） */
export function createPlatformAdapter(config = {}, { logger = null, wsImpl = null, fetchImpl = null } = {}) {
  const pc = platformConfigOf(config);
  if (pc.platform === 'onebot11') return createOneBot11Adapter({ url: pc.onebot.url, token: pc.onebot.token, logger, wsImpl });
  if (pc.platform === 'telegram') return createTelegramAdapter({ token: pc.telegram.token, logger, fetchImpl });
  if (pc.platform === 'satori') return createSatoriAdapter({ url: pc.satori.url, token: pc.satori.token, logger, wsImpl, fetchImpl });
  if (pc.platform === 'fake') return createFakeAdapter();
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
  const moduleCommands = Array.isArray(mods?.commands) ? mods.commands : [];
  let cmd = null;
  try {
    const builtins = buildCommandList({
      manager, config, logger,
      moduleCommands: () => moduleCommands.map((c) => ({ name: c.name, description: c.description || '', run: async (cx) => c.run(cx) })),
      isOwner: (id) => { try { return base?.isOwner(id) === true; } catch { return false; } },
    });
    cmd = builtins.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes(name)) || null;
    if (!cmd) {
      const m = moduleCommands.find((c) => (Array.isArray(c.name) ? c.name : [c.name]).includes(name));
      if (m) cmd = { name: m.name, run: m.run, description: m.description, ownerOnly: m.ownerOnly === true };
    }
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
export async function startPlatformRuntime({ ctx, agents, config, logger, base } = {}) {
  const platform = String(config?.platform || 'qq');
  if (platform === 'qq' || platform === 'none') return { ok: false, skipped: true, platform };
  const bio = base || currentBase();
  if (!bio) return { ok: false, error: '基础层未就绪' };
  const adapter = createPlatformAdapter(config, { logger });
  if (!adapter) return { ok: false, error: '未知平台：' + platform };
  const registry = createAdapterRegistry({ logger });
  const reg = registry.register(adapter);
  if (!reg.ok) return { ok: false, error: '适配器不合法：' + reg.errors.join('; ') };
  if (bio.platform) bio.platform.registry = registry;
  const managerConfig = { ...config, platform, appId: String(config.appId || platform) };
  const manager = new SessionManager(ctx, agents, managerConfig, logger);
  try { bio.setManager?.(manager); } catch { /* ignore */ }
  try { manager.accountAccess = new AccountAccessService(managerConfig, logger); } catch { /* ignore */ }
  const replyLimiter = new ReplyLimiter({ limit: 4 });
  try { globalThis[Symbol.for('dsh-bnnqqbot.cardLimiter.v1')] = replyLimiter; } catch { /* ignore */ }
  const botShim = createPlatformBotShim({ adapter, logger });
  const inputRegistry = new QqInputRegistry({ ttlMs: inputOriginTtlMs(config.processingTimeoutMs) });
  const turnTracker = createTurnTracker(manager, config, logger, inputRegistry);
  let toolsRegistry; try { toolsRegistry = ctx?.get?.('tools'); } catch { toolsRegistry = undefined; }
  const outbound = createOutboundHandler(manager, botShim, config, logger, toolsRegistry, undefined, turnTracker);
  try {
    outbound.setTurnEndSource(() => { try { return currentBase()?.turnEnds?.() || []; } catch { return []; } });
  } catch { /* ignore */ }
  try { ctx.on('session/event', outbound.routeSessionEvent, { global: true }); } catch { /* ignore */ }
  try {
    ctx.on('agent/assistant-stream', (payload) => {
      const parsed = parseStreamFrame(payload);
      if (parsed !== undefined) outbound.routeStreamFrame(parsed.agentId, parsed.delta);
    }, { global: true });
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
      scope,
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
    // 斜杠命令（模块/内置）：先于 agent
    const cmd = await dispatchSlashCommand({ text: String(bnn.content || ''), manager, config, logger, cmdCtx: sendCtx(msg) });
    if (cmd.handled) return;
    await runWithTrace({ traceId, eventId: String(bnn.messageId || ''), platform, scope }, async () => {
      try {
        await handleInbound({ message: msg, state, bot: botShim, replyTarget }, manager, config, logger, inputRegistry);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        diag('platform.inbound-fail', { platform, error: message.slice(0, 160) });
        try { bio.metrics?.inc?.('errors'); } catch { /* ignore */ }
        logger?.warn?.('[platform] inbound failed: ' + message);
      }
    });
  };
  const started = await registry.start(platform, { config, emit: (evt) => { void onEmit(evt); } });
  if (!started.ok) return { ok: false, error: started.error || '适配器启动失败', platform };
  bio.platform = { ...(bio.platform || {}), platform, adapter, registry };
  try { ctx.effect(() => async () => { try { await registry.stop(platform); } catch { /* ignore */ } try { await manager.disposeAll?.(); } catch { /* ignore */ } }, 'bnn.platform.lifecycle'); } catch { /* ignore */ }
  logger?.info?.('[platform] 已启动 ' + platform + '（' + adapter.label + '）');
  return { ok: true, platform, adapter, registry };
}

export default { SUPPORTED_PLATFORMS, platformConfigOf, createPlatformAdapter, bnnToInboundMessage, createPlatformBotShim, dispatchSlashCommand, startPlatformRuntime };
