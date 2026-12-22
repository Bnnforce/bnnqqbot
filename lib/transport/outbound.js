import { ARCHIVED_SESSION_NOTICE } from "../shared/session-notice.js";

import { sendOutgoing } from "./send-out.js";
import { OutboundBuffer } from "./outbound-buffer.js";
import { formatToolResult } from "./tool-presenter.js";
import { diag } from "./diag.js";
import { QqInputRegistry } from "./qq-input-origin.js";
import { TurnTracker } from "./turn-tracker.js";
import { parseEvent, extractTurnError, } from "./events.js";
export { parseStreamFrame } from "./events.js";
/** 不展示给用户的轮次错误码（底层传输/网络错误，对用户无意义，且常被重试兜住） */
const SILENT_TURN_ERROR_CODES = new Set(['STREAM_CLOSED']);
/**
 * 出站路由器：持有会话级状态，按事件类型分发到处理器。
 * 回合归属与投递目标委托给 TurnTracker（与提问/审批/发文件共享）。
 */
class OutboundRouter {
    buffers = new Map();
    toolCalls = new Map();
    streamAttempts = new Map();
    /** 每会话本轮她说的话（情感漂移用；resetTurnState 清空） */
    turnHerText = new Map();
    /** 每会话本轮用户说的话（情感漂移用） */
    turnUserText = new Map();
    /** 每会话本轮开始时间（latency 信号用） */
    turnStartedAt = new Map();
    /** 每会话本轮已声明的交付文件（deliverables/presented，轮末清空） */
    presentedFiles = new Map();
    /** 每会话已见过的 present callId（轮内去重，防事件重放导致重复投递） */
    presentedCalls = new Map();
    /**
     * 每会话最后一笔在途文本发送（assistant/message 的 flush 是 fire-and-forget，
     * turn/end 时需等待其完成再投递交付文件，保证回复文本先于文件到达用户）。
     */
    pendingText = new Map();
    manager;
    bot;
    config;
    /** 轮末钩子注入（bootstrap 注入；兼容 setTurnEnds/base.turnEnds，缺失时静默降级） */
    turnEndSource = null;
    logger;
    toolsRegistry;
    deliverer;
    tracker;
    constructor(manager, bot, config, logger, tracker, toolsRegistry, deliverer) {
        this.manager = manager;
        this.bot = bot;
        this.config = config;
        this.logger = logger;
        this.tracker = tracker;
        this.toolsRegistry = toolsRegistry;
        this.deliverer = deliverer;
    }
    /**
     * 注入轮末钩子来源（bootstrap 注入）。
     *
     * 用 setter 而不是构造参数：outbound 是纯传输层，不该 import 业务层；
     * 情绪漂移/小脾气/统计等都在模块侧用 ctx.onTurnEnd 注册，
     * bootstrap 只负责给一个「取当前钩子列表」的函数（支持热挂载/卸载）。
     *
     * @param {() => Array<{fn:Function}>|null} source
     */
    setTurnEndSource(source) {
        this.turnEndSource = typeof source === 'function' ? source : null;
    }
    /** 事件分发入口 */
    route(session, raw) {
        const sessionId = session.header.id;
        // 多平台并行：只处理本 manager 拥有的会话（sessionId 不属于本管理器的直接忽略）
        try {
            if (this.manager && typeof this.manager.findBySessionId === 'function' && this.manager.findBySessionId(sessionId) === undefined && typeof this.manager.deliveryAddress === 'function' && this.manager.deliveryAddress(sessionId) === undefined) return;
        } catch { /* ignore ownership checks */ }
        if (raw.type === 'turn/start') {
            if (this.tracker.begin(sessionId, eventTurn(raw.data)))
                this.resetTurnState(sessionId);
            return;
        }
        if (raw.type === 'user/message') {
            this.tracker.note(sessionId, raw.data);
            try {
                // 记下用户这一轮说的话：情感漂移要用它抽「被怎么对待」的信号
                const parts = [];
                for (const block of (raw.data?.content ?? [])) {
                    if (block && block.type === 'text' && block.text) parts.push(String(block.text));
                }
                const txt = parts.join('\n').trim();
                if (txt) this.turnUserText.set(sessionId, txt);
                if (!this.turnStartedAt.has(sessionId)) this.turnStartedAt.set(sessionId, Date.now());
            } catch { /* ignore */ }
            return;
        }
        if (!this.tracker.isCurrent(sessionId, raw.type, eventTurn(raw.data)))
            return;
        const event = parseEvent(raw);
        if (event === undefined)
            return;
        const plan = this.tracker.planFor(sessionId);
        if (event.type === 'turn/end') {
            this.tracker.end(sessionId);
            this.finishTurn(sessionId, event, plan);
            return;
        }
        if (plan === undefined)
            return;
        const record = this.manager.findBySessionId(sessionId);
        switch (event.type) {
            case 'assistant/chunk':
                this.appendChunk(sessionId, plan, event.text);
                break;
            case 'assistant/message':
                this.onMessage(sessionId, plan, event);
                break;
            case 'tool/call':
                if (record !== undefined)
                    this.onToolCall(sessionId, event);
                break;
            case 'tool/result':
                if (record !== undefined)
                    this.onToolResult(record, plan, event);
                break;
            case 'deliverables/presented':
                this.onPresented(sessionId, event);
                break;
        }
    }
    /**
     * 实时流式帧入口（瞬态 agent/assistant-stream 事件）。
     *
     * attempt 语义：start 帧即新内容起点，无条件重置 buffer——清空旧 attempt 的
     * 累积文本但保留流式会话（QQ 流式 update 是全量替换，用户看到同一条消息被
     * 新内容重写）。不用 attemptId 对比判断"新 attempt"：agent replacement 后
     * attempt 计数重启、attemptId 可能与旧 agent 重叠（官方按 frame revision 的
     * gap 检测处理同一问题）。迟到帧（attemptId 不匹配）仍直接丢弃，防止旧
     * attempt 的尾巴混进新内容。
     */
    routeStreamFrame(agentId, delta) {
        if (delta.kind === 'attempt-start') {
            this.streamAttempts.set(agentId, delta.attemptId);
            this.buffers.get(agentId)?.reset();
            return;
        }
        // text-delta：首帧未见 start 时自愈记录，迟到帧丢弃
        const current = this.streamAttempts.get(agentId);
        if (current === undefined) {
            this.streamAttempts.set(agentId, delta.attemptId);
        }
        else if (current !== delta.attemptId) {
            return;
        }
        // 已有 buffer：目标在创建时已拍下，直接追加，避免每帧重新解析
        const existing = this.buffers.get(agentId);
        if (existing !== undefined) {
            existing.append(delta.text);
            return;
        }
        const plan = this.tracker.planFor(agentId);
        if (plan === undefined)
            return;
        this.appendChunk(agentId, plan, delta.text);
    }
    /** 获取或创建会话 buffer 并追加增量。目标在创建时拍下，本回合内不再改。 */
    appendChunk(sessionId, plan, text) {
        let buffer = this.buffers.get(sessionId);
        if (buffer === undefined) {
            buffer = new OutboundBuffer(plan.target, this.bot, this.config.textChunkBytes || 3500, this.logger, this.shouldStream(plan), this.config);
            this.buffers.set(sessionId, buffer);
        }
        buffer.append(text);
    }
    /** 被动回复且 c2c 有 msgId 才流式（群聊、主动推送均不流式） */
    shouldStream(plan) {
        return !plan.proactive
            && this.config.streaming
            && plan.target.scope === 'c2c'
            && !!plan.target.msgId;
    }
    /** 新回合开始：丢弃上一轮残留的出站状态 */
    resetTurnState(sessionId) {
        this.turnHerText.delete(sessionId);
        this.turnUserText.delete(sessionId);
        this.turnStartedAt.delete(sessionId);
        this.buffers.get(sessionId)?.cancel();
        this.buffers.delete(sessionId);
        this.streamAttempts.delete(sessionId);
        this.presentedFiles.delete(sessionId);
        this.presentedCalls.delete(sessionId);
        // M5：本轮被取消/迟到 tool/result 没清掉的条目，在这里按会话清掉
        if (this.toolCalls.size > 0) {
            for (const [callId, info] of this.toolCalls) {
                if (info && info.sessionId === sessionId) this.toolCalls.delete(callId);
            }
        }
    }
    /** 完整 assistant 消息：有流式 buffer 则 flush，否则直接发送文本块 */
    onMessage(sessionId, plan, event) {
        const buffer = this.buffers.get(sessionId);
        if (buffer !== undefined && buffer.text.trim()) {
            // ⚠️ 这个分支**必须**也记她的话：流式模式下每轮都走这里
            //    （buffer 有内容 → flush → 提前 return）。
            //    之前只在下面的非流式分支调 noteHerText，结果流式会话的
            //    turnHerText 恒为空 → flushTurnMood 直接 return → 情感永不漂移。
            //    实测：重启后第一次真实消息，diag 有 inbound.turnctx 但没有 mood.drift。
            const flushed = buffer.text;
            this.noteHerText(sessionId, flushed);
            this.trackText(sessionId, buffer.flush());
            this.buffers.delete(sessionId);
            return;
        }
        const textParts = [];
        for (const block of event.content) {
            if (block.type === 'text' && block.text)
                textParts.push(block.text);
        }
        const fullText = textParts.join('\n');
        if (!fullText.trim())
            return;
        this.noteHerText(sessionId, fullText);
        this.trackText(sessionId, this.send(plan.target, fullText, 'sendMarkdown'));
        this.buffers.delete(sessionId);
    }
    /** 记录每会话最后一笔在途文本任务（自身吞错：错误已由 send/flush 内部记录） */
    trackText(sessionId, task) {
        this.pendingText.set(sessionId, task.catch(() => { }));
    }
    /** 工具调用：仅记录，不发送（避免刷屏，等待结果） */
    onToolCall(sessionId, event) {
        // 长跑防漏：正常情况下 tool/result 会把条目删掉，但回合被取消、
        // 或 result 迟到被 isCurrent 提前 return 时，条目会永久残留。
        // M5：记录 sessionId，resetTurnState 时按会话清；另设 1000 条上限兜底。
        if (this.toolCalls.size >= 1000) this.toolCalls.clear();
        this.toolCalls.set(event.callId, { name: event.name, args: event.arguments, sessionId });
    }
    /**
     * 工具结果：默认**都不发到群里**，只记诊断。
     *
     * 原来的策略是「错误无条件发」，理由是"出错要让主人看见"。
     * 实际效果是群里会冒出：
     *   ❌ 工具 run_code 执行失败
     *   CodeRunFailedError: CODE_RUN_FAILED
     * —— 纯内部噪音，群友看不懂，也帮不上忙。
     *
     * 现在的规则：
     *   · 成功：只有显式打开 showToolResults 才发（默认关）
     *   · 失败：只写 diag（tool.result.error），不发给群友
     * 真正的失败由 agent 自己用人格语气说（提示段已要求"工具失败就说做不到"），
     * 而不是把异常栈甩到聊天里。
     */
    onToolResult(record, plan, event) {
        const call = this.toolCalls.get(event.callId);
        this.toolCalls.delete(event.callId);
        if (call === undefined)
            return;
        const failed = event.error !== undefined || event.isError === true;
        if (failed) {
            diag('tool.result.error', {
                name: call.name,
                scope: plan.target?.scope,
                error: String(event.error?.code ?? event.error?.name ?? '').slice(0, 60),
            });
            return;
        }
        if (!this.config.showToolResults)
            return;
        const text = formatToolResult(call.name, call.args, event.raw, this.toolsRegistry, record.agent);
        if (!text)
            return;
        void this.send(plan.target, text, 'sendToolResult');
    }
    /**
     * 记下她说的一句话（同一回合可能多次，拼起来算一次情感漂移）。
     *
     * @param {string} sessionId
     * @param {string} text
     */
    noteHerText(sessionId, text) {
        const t = String(text ?? '').trim();
        if (!t) return;
        const prev = this.turnHerText.get(sessionId) ?? '';
        this.turnHerText.set(sessionId, prev ? prev + '\n' + t : t);
    }
    /**
     * 轮末把这一轮的情绪变化落盘。
     *
     * 为什么放在 turn/end 而不是每次 assistant/message：
     * 一轮里她可能分多段说话（工具调用前后各一段），拼起来才是一次完整的表达。
     *
     * @param {string} sessionId
     * @param {object|undefined} plan
     */
    async flushTurnMood(sessionId, plan) {
        try {
            const herText = this.turnHerText.get(sessionId) ?? '';
            const userText = this.turnUserText.get(sessionId) ?? '';
            this.turnHerText.delete(sessionId);
            this.turnUserText.delete(sessionId);
            const startedAt = this.turnStartedAt.get(sessionId) ?? 0;
            this.turnStartedAt.delete(sessionId);
            if (!herText) return;
            const peerId = String(plan?.target?.targetId ?? '');
            const latencyMs = startedAt > 0 ? Math.max(0, Date.now() - startedAt) : undefined;
            // 模块轮末钩子（ctx.onTurnEnd）：情绪漂移/小脾气/统计都在这里。
            // 钩子来源：bootstrap 注入的 setTurnEndSource 优先；否则读基础层全局槽
            // （transport 不 import 业务层；模块热挂载/卸载立即生效）。
            let list = [];
            try {
                if (this.turnEndSource) list = this.turnEndSource() || [];
                if (!Array.isArray(list) || list.length === 0) {
                    const base = (() => { try { return globalThis[Symbol.for('dsh-bnnqqbot.base.v1')] ?? null; } catch { return null; } })();
                    list = base && typeof base.turnEnds === 'function' ? base.turnEnds() : [];
                }
            } catch { list = []; }
            const scope = String(plan?.target?.scope || 'group');
            const payload = {
                scope, targetId: peerId, sessionId, herText, userText, latencyMs,
                proactive: plan?.proactive === true, now: Date.now(),
                platform: String(this.config && this.config.platform || 'qq'),
            };
            for (const item of list) {
                try { await item.fn(payload); }
                catch (e) { this.logger?.debug?.('module turnEnd failed: ' + (e instanceof Error ? e.message : String(e))); }
            }
        } catch (e) {
            this.logger?.debug?.('flushTurnMood failed: ' + (e instanceof Error ? e.message : String(e)));
        }
    }
    /** 收集本轮声明的交付文件：事件总是先于 turn/end 到达，轮末统一投递 */
    onPresented(sessionId, event) {
        if (this.config.sendFile?.sendPresentedFiles === false)
            return;
        let calls = this.presentedCalls.get(sessionId);
        if (calls === undefined) {
            calls = new Set();
            this.presentedCalls.set(sessionId, calls);
        }
        if (calls.has(event.callId))
            return;
        calls.add(event.callId);
        const files = this.presentedFiles.get(sessionId) ?? [];
        files.push(...event.files);
        this.presentedFiles.set(sessionId, files);
    }
    /**
     * 轮次结束：文本先送达、再投递交付文件、最后清理状态，异常结束时告知用户。
     * 外层轮次失败不撤销已完成的声明（宿主契约），故失败轮的文件仍投递。
     */
    finishTurn(sessionId, event, plan) {
        const buffer = this.buffers.get(sessionId);
        // 文本 flush 可等待，保证回复先于交付文件到达用户
        let flushTask = Promise.resolve();
        if (buffer !== undefined) {
            if (buffer.text.trim()) {
                // 同上：流式模式下文本可能一直留在 buffer 到轮末才 flush，
                // 这条路径也必须记下她说的话，否则情感漂移拿不到输入。
                this.noteHerText(sessionId, buffer.text);
                flushTask = buffer.flush();
            }
            else {
                buffer.cancel();
            }
            this.buffers.delete(sessionId);
        }
        this.streamAttempts.delete(sessionId);
        const files = this.presentedFiles.get(sessionId) ?? [];
        this.presentedFiles.delete(sessionId);
        this.presentedCalls.delete(sessionId);
        // assistant/message 已在轮内先行发送的文本可能仍在途：与 turn/end 自身的 flush 一起等待
        const pending = this.pendingText.get(sessionId) ?? Promise.resolve();
        this.pendingText.delete(sessionId);
        const failure = extractTurnError(event.reason);
        // 归档门禁拒绝的回合没有 user/message 归属，只有 blocked 一条线索：
        // 这里再看一次归档集合，把"什么都没发生"变成一句可操作的话。
        const archived = failure?.code === 'TURN_BLOCKED' && this.sessionArchived(sessionId);
        void (async () => {
            await Promise.all([flushTask, pending]);
            if (plan !== undefined && failure !== undefined && !SILENT_TURN_ERROR_CODES.has(failure.code)) {
                await this.send(plan.target, turnFailureNotice(failure, archived), 'sendTurnEndError');
            }
            if (files.length > 0 && this.deliverer !== undefined && plan !== undefined) {
                await this.deliverer.deliver(plan.target, files);
            }
            await this.flushTurnMood(sessionId, plan);
            this.logger.debug(`im-qqbot: turn/end sessionId=${sessionId}`);
        })();
    }
    /** 会话是否已归档；管理层未提供该能力时按未归档处理 */
    sessionArchived(sessionId) {
        return this.manager.isSessionArchived?.(sessionId) === true;
    }
    /** 统一发送：切分 + 逐 chunk 发送 + 错误记录 */
    async send(target, text, tag) {
        // 统一出口：@回敬 / 引用回敬 / 分条 / 诊断都在 send-out 里
        const r = await sendOutgoing({
            bot: this.bot,
            target,
            text,
            config: this.config,
            tag: tag || 'send',
            onError: (err) => this.logger.error(`im-qqbot: ${tag} failed: ${err instanceof Error ? err.message : String(err)}`),
        });
        return r;
    }
}
function eventTurn(data) {
    return Number.isSafeInteger(data.turn) ? data.turn : undefined;
}
/**
 * 回合失败的用户可见文案。
 *
 * `blocked` 只有归档门禁这一条成因是确定的，其余仍按通用"被阻止"表述，
 * 避免把别的 pre-step 拒绝误说成归档。
 */
function turnFailureNotice(failure, archived) {
    if (failure.code === 'TURN_BLOCKED') {
        return archived
            ? ARCHIVED_SESSION_NOTICE
            : '⚠️ 这一轮没有处理成功，请重新发一次。\n'
                + '如果一直这样，可以在 DSH 里查看这条对话的状态。';
    }
    return `⚠️ 本轮异常结束\n\`${failure.code}\`: ${failure.message}`;
}
/** 按配置组装回合跟踪器（入站登记表需与 handleInbound 共享同一实例） */
export function createTurnTracker(manager, config, logger, inputs = new QqInputRegistry()) {
    return new TurnTracker(manager, inputs, { externalTurns: config.proactiveDelivery?.externalTurns ?? 'c2c' }, logger);
}
/**
 * 创建出站事件处理器
 *
 * 返回 durable 事件与实时流式帧两个入口，分别注册到
 * ctx.on('session/event') 与 ctx.on('agent/assistant-stream', ..., { global: true })。
 * toolsRegistry 用于工具结果的结构化展示；deliverer 用于轮末投递 present 声明的交付文件；
 * tracker 为回合归属的单一事实源，需与提问/审批/发文件共享时由调用方注入。
 */
export function createOutboundHandler(manager, bot, config, logger, toolsRegistry, deliverer, tracker) {
    const turns = tracker ?? createTurnTracker(manager, config, logger);
    const router = new OutboundRouter(manager, bot, config, logger, turns, toolsRegistry, deliverer);
    return {
        routeSessionEvent: (session, event) => router.route(session, event),
        routeStreamFrame: (agentId, delta) => router.routeStreamFrame(agentId, delta),
        /** bootstrap 组装完成后注入轮末钩子来源（可选；不注入则读 base.turnEnds） */
        setTurnEndSource: (source) => router.setTurnEndSource(source),
    };
}
//# sourceMappingURL=outbound.js.map