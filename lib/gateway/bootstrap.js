import { QQBot } from '@tencent-connect/qqbot-nodejs';
import { SessionManager } from "../session/index.js";
import { handleInbound, createOutboundHandler, createTurnTracker } from "../transport/index.js";
import { QqInputRegistry, inputOriginTtlMs } from "../transport/qq-input-origin.js";
import { parseStreamFrame } from "../transport/events.js";
import { ReplyLimiter } from "../transport/reply-limiter.js";
import { createLimiter, DEFAULT_LIMITS } from "../transport/limiter.js";
import { cacheMsgId, cacheEventId } from "../transport/msgid-cache.js";
import { resolveReplyTarget, sendResolvedMarkdown } from "../transport/reply-target.js";
import { QuestionChannel } from "../features/question-channel.js";
import { ApprovalChannel } from "../features/approval-channel.js";
import { PlayChannel } from "../features/play-channel.js";
import { currentBase, currentQqBot } from "../modules/index.js";
import { decodeButtonData } from "../features/button-utils.js";
import { buildUserAgent, PLUGIN_VERSION } from "../shared/index.js";
import { AccountAccessService } from "../runtime/account-service.js";
import { createAccountRpcHandler } from "../runtime/account-routes.js";
import { createConfigRpcHandler } from "../runtime/config-routes.js";
import { createModelOptionsProvider } from "../runtime/model-options.js";
import { reloadSelf } from "../runtime/reload.js";
import { registerPluginRpc } from "../rpc-carrier.js";
import { ACCOUNT_RPC_ENDPOINT, CONFIG_RPC_ENDPOINT } from "../shared/rpc-protocol.js";
import { describeCommands } from "../commands/index.js";
import { newTraceId, runWithTrace } from "../base/trace.js";
import { setupMiddlewares } from "./middleware-setup.js";
import { registerQqBot } from "../modules/index.js";
import { diag, configureDiag } from "../transport/diag.js";
import { configureLlm } from "../base/llm.js";
import { dropInternalContexts } from "./prestep-filter.js";
import { startMediaCleanup } from "../media/media-cleaner.js";
import { ensureVisionInputModal, registerDescribeImageTool } from "../media/vision-tool.js";
import { registerSendFileTool } from "../media/send-file-tool.js";
import { DeliverablesDeliverer } from "../transport/deliverables.js";
/**
 * interaction 统一分发器：按 button_data 的顶层 `t` 判别字段，路由到对应
 * channel（question / approval）。QQ 只有一个 interaction 入口，集中路由
 * 避免多通道各自 try 导致误判。
 */
function dispatchInteraction(event, manager) {
    const raw = event.data?.resolved?.button_data;
    if (!raw)
        return false;
    const button = decodeButtonData(raw);
    if (!button)
        return false;
    if (button.t === 'question')
        return manager.questionChannel?.handleInteraction(event) ?? false;
    if (button.t === 'approval')
        return manager.approvalChannel?.handleInteraction(event) ?? false;
    if (button.t === 'play')
        return manager.playChannel?.handleInteraction(event) ?? false;
    // cmd：点击直接执行一条模块命令（{ t:'cmd', c:'/签到' }）。
    // 这条分支漏了会导致 dispatch 返回 false → 回执 code=3（重复操作）
    // → 客户端弹「请勿重复操作」，看起来像按钮坏了。
    if (button.t === 'cmd')
        return manager.playChannel?.handleInteraction(event) ?? false;
    return false;
}
export async function bootstrapGateway(ctx, agents, config, logger, 
/** 连接状态持有者：由 fiber 创建并同时交给 bind 端点回显 */
connection) {
    configureDiag(config.diag);
    configureLlm(config.llm);
    const manager = new SessionManager(ctx, agents, config, logger);
    // 让基础层能调 manager.wake（/唤醒 命令用），模块不直接碰 manager
    try {
        const baseRef = currentBase();
        if (baseRef && typeof baseRef.registerManager === 'function') baseRef.registerManager('qq', manager);
        else if (baseRef && typeof baseRef.setManager === 'function') baseRef.setManager(manager, 'qq');
    }
    catch { /* 基础层没起来就跳过，/唤醒 会返回"会话管理器不可用" */ }
    manager.accountAccess = new AccountAccessService(config, logger);
    // 配置端点：配置读写 + 配置页候选数据（命令清单、模型/预设）
    registerPluginRpc(ctx, CONFIG_RPC_ENDPOINT, createConfigRpcHandler(logger, {
        currentConfig: () => config,
        boundAppId: () => config.appId || null,
        commands: () => describeCommands({ manager, config, logger }),
        modelOptions: createModelOptionsProvider(ctx, logger),
        // 保存后自动重载本插件：新配置立即生效（不依赖宿主 HMR 是否开启）
        onAfterSave: async () => reloadSelf(ctx, logger),
    }));
    // 访问控制端点：配对码与名单
    registerPluginRpc(ctx, ACCOUNT_RPC_ENDPOINT, createAccountRpcHandler(manager.accountAccess));
    // ── 回合归属：入站登记 + 回合跟踪，出站/提问/审批/发文件共享同一投递目标解析 ──
    const qqInputs = new QqInputRegistry({ ttlMs: inputOriginTtlMs(config.processingTimeoutMs) });
    const turnTracker = createTurnTracker(manager, config, logger, qqInputs);
    // ── 初始化 QQ Bot SDK ──
    const userAgent = buildUserAgent();
    const bot = new QQBot({
        appId: config.appId,
        appSecret: config.appSecret,
        transport: 'websocket',
        baseUrl: process.env.QQBOT_BASE_URL?.replace(/\/+$/, '') || 'https://api.bot.qq.com',
        tokenBaseUrl: process.env.QQBOT_TOKEN_BASE_URL?.replace(/\/+$/, '') || 'https://api.bot.qq.com',
        userAgent,
        logger,
    });
    logger.info(`QQBot SDK initialized (UA: ${userAgent})`);

    // 官方 API 门面（群名/昵称）需要 bot 实例
    registerQqBot(bot);
    // 多平台状态：QQ 也登记进 base.platforms，面板与调度按平台读取
    try {
        const b = currentBase();
        if (b) {
            b.platforms = b.platforms && typeof b.platforms === 'object' ? b.platforms : {};
            b.platforms.qq = { id: 'qq', label: 'QQ 官方', manager, connection, get bot() { return bot; }, startedAt: Date.now() };
            b.platform = { ...(b.platform || {}), platform: 'qq', platforms: b.platforms };
        }
    }
    catch { /* 状态登记失败不影响网关 */ }
    // 状态迁移轨迹：排障时从日志即可还原断线/恢复时间线（设置页展示的连接详情见 connection-status.ts）
    bot.on('connection', (state, previous) => {
        logger.info(`gateway connection: ${previous} → ${state}`);
    });
    // ── 中间件链 ──
    setupMiddlewares(bot, config, manager, logger);
    // ── 入站：经过中间件链后的消息交给 dsh agent ──
    bot.on('message', async (mCtx) => {
        const msg = mCtx.message;
        // 到达监听器就先留痕：SDK 的 emit 会吞掉监听器异常（只写 logger），
        // 有了这一行才能分清「中间件跑完但监听器没被调」和「监听器里炸了」。
        try { diag('gateway.emit', { kind: String(msg?.kind ?? ''), msgId: String(msg?.messageId ?? '').slice(-10) }); } catch { /* 诊断失败不影响收信 */ }
        // 统一追踪 + 入站幂等：同一条平台事件重投只处理一次（TG/QQ/OneBot 都会重投）
        const traceId = newTraceId();
        const eventKey = 'qq:' + String(msg?.messageId ?? msg?.id ?? msg?.eventId ?? '') + ':' + String(msg?.author?.id ?? msg?.author?.member_openid ?? '');
        const baseRef = currentBase();
        if (baseRef && baseRef.infra) {
            try {
                if (baseRef.infra.dedup && msg?.messageId) {
                    const fd = baseRef.infra.dedup.hit(eventKey);
                    if (!fd) {
                        baseRef.infra.metrics?.inc?.('dedupHit');
                        diag('inbound.duplicate', { eventKey: String(eventKey).slice(0, 40) });
                        return;
                    }
                }
                baseRef.infra.metrics?.inc?.('inbound');
            } catch { /* 基础设施失败不影响收信 */ }
        }
        // 记录最近 msgId，供无上下文的出站发送（文件发送显式 target、主动推送等）获取被动回复目标
        try {
            cacheMsgId(mCtx.replyTarget.scope, mCtx.replyTarget.targetId, mCtx.replyTarget.msgId);
            // 第二道留痕：过完去重与 msgId 登记，马上进 handleInbound。
            // 只出现 gateway.emit 而不出现这一行，说明断在去重/登记这段。
            diag('gateway.pre-inbound', { kind: String(msg?.kind ?? ''), msgId: String(msg?.messageId ?? '').slice(-10) });
        }
        catch (err) {
            diag('gateway.cache-fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 160) });
        }
        if (config.debug) {
            logger.debug(`← message (post-middleware): ${JSON.stringify(msg, null, 2).slice(0, 500)}`);
        }
        // 任何异常都必须留痕：以前没有这层 catch，handleInbound 抛错会让
        // 整条消息静默消失（用户看到的是「有时候不回」）。
        try {
            await runWithTrace({ traceId, eventId: String(msg?.messageId ?? ''), scope: String(mCtx?.replyTarget?.scope || '') }, () => handleInbound(mCtx, manager, config, logger, qqInputs));
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            diag('handler.fail', { error: message.slice(0, 200) });
            try { currentBase()?.metrics?.inc?.('errors'); } catch { /* ignore */ }
            logger.error('handleInbound rejected: ' + message);
            // 外部删会话与回合并发时，宿主会抛「session 已不存在 / 不能 append」。
            // 失效本 peer 的记录后重试一次：新会话重建后这条消息就能正常处理，
            // 不再让用户看到一次错误、还要再发一遍。
            const missing = /cannot append outside a SessionStore|session\s*"[^"]*"\s*not found|SessionPersistenceNotFound/i.test(message);
            const rt = mCtx.replyTarget;
            if (missing && rt && (rt.scope === 'group' || rt.scope === 'c2c')) {
                try {
                    const dropped = manager.invalidatePeer(rt.scope, rt.targetId);
                    diag('handler.retry', { dropped, scope: rt.scope });
                    await runWithTrace({ traceId, eventId: String(msg?.messageId ?? ''), scope: String(mCtx?.replyTarget?.scope || '') }, () => handleInbound(mCtx, manager, config, logger, qqInputs));
                    diag('handler.retry-ok', {});
                }
                catch (retryError) {
                    diag('handler.retry-fail', { error: (retryError instanceof Error ? retryError.message : String(retryError)).slice(0, 200) });
                    logger.error('handleInbound retry rejected: ' + (retryError instanceof Error ? retryError.message : String(retryError)));
                }
            }
        }
    });
    // 注册留痕：确认 message 监听器真的挂上了（SDK 的 handlers.message 是运行时 Set，
    // 热重载/重复激活时能看出有没有挂上或被清空）。
    try {
        const handlers222 = bot.handlers?.message;
        diag('listener.registered', { count: handlers222 instanceof Set ? handlers222.size : -1 });
    }
    catch { /* 诊断失败不影响启动 */ }
    // ── 剔除 DSH 运行时注入（仅 QQ 会话）──
    //   suppressRuntimeContext 负责可选上下文；skill-catalog 是独立 user/message
    //   （dsh-tool-skill 在 pre-step 注入），不在 suppress 控制内，这里补一刀。
    //   只处理本插件管理的 agent，不碰 DSH 客户端自己的会话。
    try {
        ctx.on('agent/pre-step', async (payload, next) => {
            const decision = await next();
            try {
                const agent = payload?.agent;
                const owned = agent ? manager.ownsAgent(agent) : false;
                const { decision: filtered, dropped } = dropInternalContexts(decision, owned);
                if (dropped > 0)
                    diag('prestep.drop-context', { dropped, kept: filtered.messages.length });
                return filtered;
            }
            catch (err) {
                logger.warn('pre-step context filter: ' + (err instanceof Error ? err.message : String(err)));
                return decision;
            }
        }, { global: true, prepend: true });
    }
    catch (err) {
        logger.warn('pre-step context filter not installed: ' + (err instanceof Error ? err.message : String(err)));
    }
    // ── 会话生命周期：客户端的「删除会话」/宿主卸载 agent 时同步摘掉本插件记录 ──
    // 不摘的话下一条 QQ 消息会命中原记录，followup 抛
    // 'session "…" cannot append outside a SessionStore'，表现为删了会话后机器人不再回消息。
    try {
        ctx.on('session/disposed', (session) => {
            try { manager.handleSessionDisposed(session); } catch (err) { logger.warn('session/disposed handler: ' + (err instanceof Error ? err.message : String(err))); }
        }, { global: true });
        ctx.on('agent/disposed', (payload) => {
            try { manager.handleAgentDisposed(payload?.agent); } catch (err) { logger.warn('agent/disposed handler: ' + (err instanceof Error ? err.message : String(err))); }
        }, { global: true });
    } catch (err) {
        logger.warn('session lifecycle listeners not installed: ' + (err instanceof Error ? err.message : String(err)));
    }
    // ── 出站：dsh session/event → QQ 消息 ──
    // 获取 tools 服务（工具结果结构化展示），可选
    let toolsRegistry;
    try {
        toolsRegistry = ctx.get('tools');
    }
    catch {
        toolsRegistry = undefined;
    }
    // 发送适配器：将 QQBot 实例适配为 QQBotSender（openStream 参数形态不同）。
    // sendMarkdown 统一做被动回复限额管控：同一 msgId 超限/过期时降级主动推送。
    const replyLimiter = new ReplyLimiter({ limit: 4 });
    // 把同一个 limiter 放进全局槽：模块/工具发卡片时要靠它解析被动回复锚点。
    // 用全局槽而不是直接赋给 base —— bootstrap 执行时基础层可能还没就绪
    // （currentBase() 返回 null），那时赋值会静默丢掉。
    try {
        globalThis[Symbol.for('dsh-bnnqqbot.cardLimiter.v1')] = replyLimiter;
    }
    catch { /* 极端情况下全局槽不可写，降级为无锚点 */ }
    // 平台限速（多平台通用令牌桶；QQ 另由 replyLimiter 管被动窗口）
    const sendCfg = config.send || {};
    const sendRate = Math.min(20, Math.max(1, Number(sendCfg.ratePerSec) || 5));
    const sendBurst = Math.min(30, Math.max(1, Number(sendCfg.burst) || 10));
    const sendLimiter = createLimiter({
        limits: {
            ...DEFAULT_LIMITS,
            default: { ratePerSec: sendRate, burst: sendBurst },
            qq: { ratePerSec: sendRate, burst: sendBurst },
            onebot11: { ratePerSec: sendRate, burst: sendBurst },
        },
    });
    const sender = {
        /**
         * 正文发送（与 bot.send 同形）。
         *
         * ★ 必须提供：outbound 把 sender 当 bot 用（sendOutgoing 里 typeof bot.send）。
         *   之前 sender 只有 sendMarkdown —— 真实回复全走 sendMarkdown 分支，
         *   sendMarkdown 不接受 message_reference，引用被**静默丢弃**，
         *   所以直发路径有引用、正常回复永远没有（真机 2026-12-18 定位）。
         *   这里补上 send：过一遍被动回复限额解析，再把 target 交给官方 bot.send。
         */
        send: (opts = {}) => {
            const resolved = resolveReplyTarget(opts.target, replyLimiter, true);
            const target = {
                scope: resolved.scope,
                targetId: resolved.targetId,
                ...(resolved.msgId === undefined ? {} : { msgId: resolved.msgId }),
                ...(resolved.eventId === undefined ? {} : { eventId: resolved.eventId }),
            };
            return bot.send({ ...opts, target });
        },
        sendMarkdown: (target, content, opts) => sendResolvedMarkdown(bot, resolveReplyTarget(target, replyLimiter, true), content, opts),
        openStream: (target) => bot.openStream({
            target: {
                scope: target.scope,
                targetId: target.targetId,
                msgId: target.msgId,
            },
        }),
    };
    // ── 附件发送适配器（qqbot_send_file 工具与交付物投递共用） ──
    // 包装 bot：让文件发送也走 msgId 兜底 + 被动回复限额管控。
    // 注意：SDK 文件发送暂不支持 event_id，故 allowEvent=false，跳过 event 候选。
    const mediaSender = {
        sendImage: (target, source) => bot.sendImage(resolveReplyTarget(target, replyLimiter, false), source),
        sendVideo: (target, source) => bot.sendVideo(resolveReplyTarget(target, replyLimiter, false), source),
        sendVoice: (target, source) => bot.sendVoice(resolveReplyTarget(target, replyLimiter, false), source),
        sendFile: (target, source, opts) => bot.sendFile(resolveReplyTarget(target, replyLimiter, false), source, opts),
    };
    // 交付物投递：present 声明的文件在轮末发送到当前会话（outbound 路由触发）
    const deliverablesDeliverer = new DeliverablesDeliverer(sender, mediaSender, config, logger);
    const outbound = createOutboundHandler(manager, sender, config, logger, toolsRegistry, deliverablesDeliverer, turnTracker);
    // 出站队列（持久化续发）：绑定真实发送器（走 sender 的统一出口与被动回复限额）。
    // 队列只负责「可靠投递 + 失败重试」，内容清洗/分条/引用仍在 sender/sendOutgoing。
    try {
        const baseRef = currentBase();
        if (baseRef && baseRef.outbox) {
            baseRef.outbox.setSender(async (item) => {
                const target = { scope: item.scope || 'group', targetId: item.targetId };
                try { await sendLimiter.acquire({ platform: item.platform || 'qq', key: (item.platform || 'qq') + ':' + (item.scope || '') + ':' + (item.targetId || '') }); } catch { /* 限速失败不阻断发送 */ }
                const p = item.payload || {};
                const text = String(p.text || '');
                if (!text) return;
                const resolved = resolveReplyTarget(target, replyLimiter, true);
                if (p.keyboard !== undefined) await sendResolvedMarkdown(bot, resolved, text, { keyboard: p.keyboard });
                else if (config.replyFormat === 'markdown') await sendResolvedMarkdown(bot, resolved, text, {});
                else await bot.send({ target: resolved, msgType: 0, content: text });
            });
            baseRef.outbox.start();
        }
    } catch { /* 队列绑定失败：仍可直接发送 */ }
    // 轮末钩子：情绪漂移 / 小脾气 / 其它模块的 ctx.onTurnEnd 都在这里触发。
    // 用惰性 getter：bootstrap 执行时基础层可能还没就绪（currentBase() 返回 null，
    // 模块也可能还没热挂载），每次轮末现取当前注册表，热挂载/卸载立即生效。
    try {
        outbound.setTurnEndSource(() => {
            try {
                const b = currentBase();
                return b && typeof b.turnEnds === 'function' ? b.turnEnds() : [];
            } catch { return []; }
        });
    }
    catch (err) {
        logger.warn('turn-end hooks not wired: ' + (err instanceof Error ? err.message : String(err)));
    }
    // session/event 按会话作用域派发。根作用域监听不带 global 收不到
    // 桌面恢复出来的 agent，主动回合的 user/message 会直接丢。
    // 全局监听下非 QQ 会话在 TurnTracker.begin 即被过滤，不进入回合状态表。
    ctx
        .on('session/event', outbound.routeSessionEvent, { global: true });
    // ── 出站流式：agent/assistant-stream → 流式帧路由 ──
    // 实时流式走瞬态 agent/assistant-stream（chunk 不进 session log）。
    // 该事件按 agent 作用域派发，根作用域监听器不带 global 会被过滤（同
    // approval/request），帧到达后自行按 agent.id 路由，非 QQ 会话在 router 内忽略。
    ctx
        .on('agent/assistant-stream', (payload) => {
        const parsed = parseStreamFrame(payload);
        if (parsed !== undefined)
            outbound.routeStreamFrame(parsed.agentId, parsed.delta);
    }, { global: true });
    // ── 问答通道（ask_user_question → QQ 文本 + 按钮，waterfall answerer）──
    const questionChannel = new QuestionChannel(manager, sender, config, logger, turnTracker);
    manager.questionChannel = questionChannel;
    questionChannel.install(ctx);
    // ── 审批通道（approval/request → QQ 两按钮审批） ──
    const approvalChannel = new ApprovalChannel(manager, sender, config, logger, turnTracker);
    manager.approvalChannel = approvalChannel;
    approvalChannel.install(ctx);
    // ── 玩法按钮通道（type 1 回调：点一下直接出结果，不经过"自动发命令"）──
    const playChannel = new PlayChannel({
        getBase: () => currentBase(),
        getBot: () => currentQqBot(),
        logger,
    });
    manager.playChannel = playChannel;
    // ── 按钮点击回调（interaction）：统一分发到问答/审批通道 ──
    bot.on('interaction', async (iCtx, event) => {
        // 按钮点击：任何一步出错都要留痕（之前没包 catch，抛了就静默丢失，
        // 用户看到的是「点了按钮没反应」）。
        let matched = false;
        try {
            // scope/targetId 推导对齐消息事件（inbound.ts）：按 scene 判定类型，群用 group_openid，私聊用 user_openid
            const scope = event.scene === 'group' ? 'group' : 'c2c';
            const targetId = scope === 'group' ? (event.group_openid ?? event.user_openid) : event.user_openid;
            // 被动回复锚点用 SDK 给的 iCtx.eventId —— 它是「外层 packet id」，
            // 或在 packet 无 id 时已经是 `INTERACTION_CREATE:{event.id}`。
            // 所以这里用 raw:true，**不能再拼前缀**（拼了就多一层，平台报 event_id 无效）。
            // 回执仍用 event.id（见下面 acknowledgeInteraction）。
            if (iCtx && iCtx.eventId) cacheEventId(scope, targetId, iCtx.eventId, { raw: true });
            matched = dispatchInteraction(event, manager) === true;
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            diag('interaction.fail', { error: message.slice(0, 160) });
            logger.error('interaction handler failed: ' + message);
        }
        try {
            await bot.acknowledgeInteraction(event.id, matched ? 0 : 3);
        }
        catch { /* 回执失败不重试：平台会超时丢弃 */ }
    });
    // ── 生命周期与旁路事件（官方 22 个事件里的其余部分）──
    // SDK 对没有专门封装的事件统一投到 rawEvent，这里按 eventType 分流。
    // 之前只处理了 3 个消息事件 + interaction，其余全部静默丢弃；
    // 数据层的 member_join/member_leave 处理器也是断头管道（挂了但没人 emit）。
    bot.on('rawEvent', async (rctx) => {
        let type = '';
        try {
            type = String(rctx?.eventType || '');
            const d = rctx?.data && typeof rctx.data === 'object' ? rctx.data : {};
            const at = Number(rctx?.receivedAt) || Date.now();
            diag('event.raw', { type, at });

            const base = currentBase();
            const bus = base && base.bus;
            if (!bus || typeof bus.emit !== 'function') return;

            const groupId = String(d.group_openid ?? d.group_id ?? '');
            const memberId = String(d.member_openid ?? d.op_member_openid ?? d.user_openid ?? '');

            // 事件总线要求 member_* 带 scope/peerId，这里统一补齐
                const basePayload = { scope: 'group', peerId: groupId, groupId, at };
                switch (type) {
                    case 'GROUP_ADD_ROBOT':
                        void bus.emit('bot_join', { ...basePayload, operator: String(d.op_member_openid ?? '') });
                        break;
                    case 'GROUP_DEL_ROBOT':
                        void bus.emit('bot_leave', { ...basePayload, operator: String(d.op_member_openid ?? '') });
                        break;
                    case 'GROUP_MEMBER_ADD':
                    case 'GROUP_MEMBER_INCREASE':
                        void bus.emit('member_join', { ...basePayload, memberId, ts: at });
                        break;
                    case 'GROUP_MEMBER_REMOVE':
                    case 'GROUP_MEMBER_DECREASE':
                        void bus.emit('member_leave', { ...basePayload, memberId, ts: at });
                        break;
                    case 'GROUP_JOIN_REQUEST':
                        void bus.emit('join_request', { ...basePayload, memberId });
                        break;
                case 'FRIEND_ADD':
                    diag('friend.add', { openid: String(d.openid ?? '').slice(0, 10), at });
                    break;
                case 'FRIEND_DEL':
                    diag('friend.del', { openid: String(d.openid ?? '').slice(0, 10), at });
                    break;
                case 'GROUP_MSG_RECEIVE':
                case 'GROUP_MSG_REJECT':
                case 'C2C_MSG_RECEIVE':
                case 'C2C_MSG_REJECT':
                case 'SUBSCRIBE_MESSAGE_STATUS':
                    // 消息接收开关状态：只观测，不阻断
                    diag('event.msgswitch', { type, groupId: groupId.slice(0, 10) });
                    break;
                default:
                    // 频道类等不适用事件：已记 diag，直接放过
                    break;
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            diag('event.raw.fail', { type, error: message.slice(0, 160) });
        }
    });

    bot.on('error', (err) => {
        logger.error(`bot error: ${err instanceof Error ? err.message : String(err)}`);
    });
    // 掉线可观测：willReconnect=false 表示不会再重连（随后 bot.start() 的 Promise 会失败）。
    // 连接状态本身由 SDK 的 connectionState 维护，这里只负责日志。
    bot.on('disconnected', (event) => {
        const detail = `code=${event.code}${event.reason ? ` reason=${event.reason}` : ''}`;
        if (event.willReconnect) {
            logger.warn(`Bot disconnected (${detail}), reconnecting...`);
        }
        else {
            logger.error(`Bot disconnected permanently (${detail}), giving up`);
        }
    });
    bot.on('ready', () => {
        logger.info(`im-qqbot: Bot ready! appId=${config.appId}`);
        diag('bot.ready', { appId: String(config.appId ?? '').slice(0, 8), version: PLUGIN_VERSION });
    });
    // ── 富媒体过期清理 ──
    if (config.media.enabled) {
        startMediaCleanup(ctx, config.media.ttlHours, logger, config.media.cleanupIntervalMin);
    }
    // ── 视觉工具注册（qqbot_describe_image，复用 dsh llm + attachments） ──
    ensureVisionInputModal(config.vision, logger);
    registerDescribeImageTool(ctx, config.vision, logger);
    // ── 附件发送工具注册（qqbot_send_file，发送器见上方 mediaSender） ──
    registerSendFileTool(ctx, mediaSender, manager, config, logger, turnTracker);
    // ── 生命周期 ──
    // 启动重试：Android 上 DSH 刚起来时网络栈可能尚未就绪，
    // 首次拿 access_token 会撞 SDK 的 10s 超时（This operation was aborted）。
    // 按 5s/15s/30s 退避重试，成功即止；fiber 卸载时取消。
    const START_RETRY_DELAYS = Array.isArray(config.qq?.startRetrySecs) && config.qq.startRetrySecs.length
        ? config.qq.startRetrySecs.slice(0, 5).map((s) => Math.min(300, Math.max(1, Number(s) || 5)) * 1000)
        : [5000, 15000, 30000];
    let startToken = 0;
    const startWithRetry = async () => {
        const myToken = ++startToken;
        for (let attempt = 0; ; attempt += 1) {
            try {
                await bot.start();
                if (myToken === startToken) logger.info(`Bot started (attempt ${attempt + 1})`);
                return;
            }
            catch (err) {
                if (myToken !== startToken) return;
                const message = err instanceof Error ? err.message : String(err);
                const delay = START_RETRY_DELAYS[attempt];
                if (delay === undefined) {
                    logger.error(`Bot start failed: ${message}`);
                    connection?.recordStartFailure(err);
                    return;
                }
                logger.warn(`Bot start failed (attempt ${attempt + 1}), retrying in ${Math.round(delay / 1000)}s: ${message}`);
                connection?.recordStartFailure(err);
                await new Promise((resolve) => {
                    const timer = setTimeout(resolve, delay);
                    if (typeof timer?.unref === 'function') timer.unref();
                });
                if (myToken !== startToken) return;
            }
        }
    };
    ctx
        .effect(() => {
        logger.info(`Starting bot (appId=${config.appId})`);
        // 紧挨着 start()：两者之间没有 await，轮询不会读到「已 attach 但尚未启动」的 idle（否则会闪一下离线）
        connection?.attach(bot);
        void startWithRetry();
        return async () => {
            startToken += 1;
            logger.info('Shutting down');
            questionChannel.uninstall();
            await manager.disposeAll();
            bot.stop();
        };
    }, 'im-qqbot.lifecycle');
}
//# sourceMappingURL=bootstrap.js.map