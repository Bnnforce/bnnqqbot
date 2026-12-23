import { installQQPrompt } from "../prompt/install.js";
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { buildPersonaCached } from "../persona/source.js";
import { applySessionTitle, displayNameOf, recordTitle } from "../base/session-title.js";
import { resolveGroupTitleAsync } from "../base/group-alias.js";
import { currentBase } from "../modules/index.js";
import { resolveBotRoot } from "../shared/utils.js";
import { join } from "node:path";
/**
 * SessionManager — 管理 QQ peer → dsh Agent 的映射和生命周期
 *
 * sessionKey 格式: `qqbot:${appId}:${kind}:${peerId}`
 *   - c2c:   peerId = senderId (用户 openid)
 *   - group: peerId = groupOpenid
 *
 * sessionKey → sessionId 的映射存于 prefs（`model-prefs.json`），新会话 id 由
 * `mintSessionId()` 铸造（`session-` + UUID，与宿主一致）。0.5.x 的 SHA-256 确定性
 * 派生 id 仅用于探测存量会话并迁移，不再用于新建——确定性 id 跨进程必然相同，
 * 两个进程各自新建会把同一 id 写入不同 project 目录。
 *
 * 支持 agent-presets 系统：通过 setup hook 在 create/resume 时
 * 挂载 preset（工具集、prompt sections 等），实现场景化配置。
 */
import { legacyDerivedSessionId, mintSessionId } from "./session-id.js";
import { SessionId } from '@deepseek-ai/dsh-session';
import { diag } from '../transport/diag.js';
import { createHostAdapter } from "../host/adapter.js";
import { mkdirSync } from 'node:fs';
import { resolveAgentCwd } from "../shared/dirs.js";
import { ModelResolver } from "../model/model-resolver.js";
import { IdleEvictor } from "./idle-evictor.js";
import { SessionArchivedError, SessionBusyError, classifySessionError, isSessionOwnedError } from "./errors.js";
/**
 * resume 撞上活跃写句柄时的重试间隔（ms）。
 *
 * 写句柄的释放发生在 `handle.dispose()` 内部（停循环 → 注销 agent → 释放句柄），
 * 注销与释放之间的窗口里 `agents.get()` 已查不到、resume 却仍会撞
 * "already owned by an active write handle"。空闲回收与插件热重载都会经过它，
 * 通常几十毫秒内释放完，短暂重试即可跨过。
 */
const RESUME_OWNERSHIP_RETRY_DELAYS_MS = [100, 250, 500];
/** 等待上一代会话释放写句柄的上限；超时照常往下走，交给 resume 重试与提示兜底。 */
const DISPOSAL_WAIT_MAX_MS = 5_000;
/** 会话存在性缓存上限（会话 id 会随删会话重建而变，缓存必须有界）。 */
const MAX_EXISTS_CACHE = 512;
/** 同一会话同一种失败提示的最短间隔：连续失败只提示一次，避免刷屏。 */
const FAILURE_NOTICE_REPEAT_MS = 15_000;
/** ManualCompactionError 各 code 的友好提示 */
const COMPACTION_ERROR_HINTS = {
    busy: '压缩服务忙，请稍后重试',
    cancelled: '压缩已取消',
    changed: '历史在压缩过程中发生变化，请重试',
    commit: '压缩提交失败',
    persistence: '压缩完成但保存失败',
};
/** 复刻宿主 latestCompletedPrefixBoundary：最后一个 turn/end 起到下一 turn 开始前的边界 */
export function latestCompletedPrefixBoundary(events) {
    const list = events;
    let lastTurnEndSeq;
    for (let i = list.length - 1; i >= 0; i -= 1) {
        const candidate = list[i];
        if (candidate?.type === 'turn/end') {
            lastTurnEndSeq = candidate.seq;
            break;
        }
    }
    if (lastTurnEndSeq === undefined)
        return undefined;
    let boundary = lastTurnEndSeq;
    for (const next of list.slice(boundary + 1)) {
        if (next.type === 'turn/start'
            || (next.type === 'user/message' && next.surfaceOp === 'append')
            || next.type === 'agent/inbox/spliced')
            break;
        if (next.seq !== undefined)
            boundary = next.seq;
    }
    return boundary;
}
export class SessionManager {
    accountAccess;
    sessions = new Map();
    /**
     * 同 key 正在进行的 getOrCreate（singleflight）。
     *
     * 斜杠命令与待答问题截获位于 concurrencyGuard 之前（见 gateway/middleware-setup），
     * 与普通消息不串行：同 key 并发进入会各自 resume/create，产出两个 agent，
     * 后写入 sessions 的覆盖前者且前者无人 dispose（泄漏）。
     */
    inflight = new Map();
    /**
     * 正在释放的会话句柄：key → 释放完成的 Promise。
     *
     * `handle.dispose()` 先注销 agent、后释放写句柄；中间窗口里到达的消息如果直接
     * resume，会被宿主当成"会话被别人占着"。`getOrCreate` 先等这里的 Promise。
     *
     * 只登记「下一条消息仍会落到同一条会话」的释放（空闲回收、fork 降级）；
     * `/new` 不登记——它已把对话换到新会话，旧句柄释放快慢与新消息无关。
     */
    disposing = new Map();
    /** 每个会话最近一次已提示的失败种类与时间（提示去重用）。 */
    failureNoticeAt = new Map();
    /**
     * 会话存在性缓存：sessionId → { at, exists }。
     * 每条入站消息都 stat 持久化（FUSE 上也有成本），高频群里不划算；
     * 正向结果缓存 5 秒（外部删除最多晚 5 秒被我们发现，但仍保证下一轮能重建）。
     * 负向结果不缓存：确认不存在就直接走重建，立即生效。
     */
    existsCache = new Map();
    evictor;
    modelResolver;
    ctx;
    host;
    agents;
    config;
    logger;
    /** 由 bootstrap 注入的问答通道（ask_user_question → QQ），会话回收时清理其待答问题 */
    questionChannel;
    /** 由 bootstrap 注入的审批通道（approval/request → QQ），会话回收时清理其待批审批 */
    approvalChannel;
    constructor(ctx, agents, config, logger) {
        this.ctx = ctx;
        this.agents = agents;
        this.config = config;
        this.logger = logger;
        this.host = createHostAdapter(ctx, logger);
        this.logger.info(`host adapter capabilities: ${this.host.capabilities.join(', ')}`);
        this.modelResolver = new ModelResolver(ctx, config, logger);
        this.evictor = new IdleEvictor(this.sessions, config.sessionIdleTimeout, (key, record) => {
            this.logger.info(`evicting idle session: key=${key}`);
            this.sessions.delete(key);
            this.invalidateSessionIndex();
            this.existsCache.delete(String(record.sessionId));
            this.pendingTurnContext.delete(key);
            this.releasePrompt(record.agent);
            record.agent.cancel({ kind: 'user' });
            // 下一次消息仍会落回这条会话，登记释放过程让 getOrCreate 等它结束
            void this.releaseHandle(key, record.handle);
            // 回收会话时统一清理其待答问题/待批审批，避免 pending 悬挂泄漏
            this.questionChannel?.cancelPending(key);
            this.approvalChannel?.cancelPending(key);
        });
    }
    /**
     * 登记句柄释放：把释放过程挂到 key 上，下一次 `getOrCreate` 会等它结束。
     *
     * 只用于「下一条消息仍落回同一条会话」的路径（空闲回收、fork 降级）；
     * `/new` 换到新会话，不登记。
     */
    releaseHandle(key, handle) {
        const tracked = handle.dispose().catch(() => { }).finally(() => {
            // 同一 key 可能连续释放两代：只删自己的登记，别误删后一代
            if (this.disposing.get(key) === tracked)
                this.disposing.delete(key);
        });
        this.disposing.set(key, tracked);
        return tracked;
    }
    /**
     * 等一件可能很久的事，但最多 `ms` 毫秒。
     *
     * 无上限等待会把用户消息永久挂起；超时只记一行 warn 就继续，
     * 真正的占用交给 resume 重试与 `session-busy` 提示兜底。
     */
    async waitAtMost(work, ms, label) {
        let timer;
        const deadline = new Promise((resolve) => {
            timer = setTimeout(() => {
                this.logger.warn(`${label} still running after ${ms}ms, proceeding`);
                resolve();
            }, ms);
            timer.unref?.();
        });
        try {
            await Promise.race([work, deadline]);
        }
        finally {
            if (timer !== undefined)
                clearTimeout(timer);
        }
    }
    /** 已装 prompt 的 agent → 句柄。释放时须同步 delete：live 复用的 agent 要能重装，否则 prompt 永久丢失。 */
    promptHandles = new WeakMap();
    /**
     * 每会话「本轮运行时上下文」（turn-meta / 群聊背景）。
     *
     * inbound 在投递消息前写入，prompt 的 context 段在组包时同步读取。
     * 用会话 key 而不是 sessionId：prompt 的闭包捕获的是 key（scope+peerId），
     * 用它读才和写侧对得上（sessionId 在重建后会变，key 不会）。
     *
     * 值形状：{ turnMetaText?:string, backgroundText?:string }
     */
    pendingTurnContext = new Map();
    /**
     * 置入本轮的运行时上下文（inbound 调用）。
     *
     * @param {'group'|'c2c'} scope
     * @param {string} peerId
     * @param {{turnMetaText?:string, backgroundText?:string}} ctx
     */
    setTurnContext(scope, peerId, ctx) {
        const key = this.sessionKey(scope, peerId);
        if (!ctx) { this.pendingTurnContext.delete(key); return; }
        this.pendingTurnContext.set(key, ctx);
    }
    /**
     * 在 agent.ctx 上安装 QQ prompt（幂等、fail-soft）：失败仅 warn，不打断会话建立。
     * personaCard / turnContext 已由 inbound 与本类接线（v3 补齐）。
     */
    attachPrompt(agent, scope, peerId, displayName) {
        if (this.promptHandles.has(agent))
            return;
        if (!agent.ctx.get?.('systemPrompt'))
            return;
        try {
            this.promptHandles.set(agent, installQQPrompt(agent.ctx, {
                scope,
                peerId,
                // 官方这里原本恒空（TODO split-2 遗留），v3 已接上我们的人格源。
                //   {workspace}/Bot/人格/：persona-config.json + 规则/ + 角色卡/
                personaCard: () => {
                    try {
                        // 长对话切压缩版：完整卡 16KB，几十轮后上下文里全是它。
                        // 超过 personaCompactAfter 轮就换成 ≤1500 字的身份提醒
                        // （八条硬约束 + 两副声音 + 禁语 + 雷区）。
                        //
                        // 0 = 不切（默认），要开就配成正整数（建议 30）。
                        const threshold = Math.max(0, Number(this.config.personaCompactAfter) || 0);
                        if (threshold > 0) {
                            const rec = this.findByPeer(scope, peerId);
                            if (rec && this.countMessages(rec) >= threshold) {
                                const compact = currentBase()?.personaCompact?.();
                                if (compact) return compact;
                            }
                        }
                        // 带上 peerId：支持按群切换人格（persona-config.json 的 byGroup）
                        return buildPersonaCached({
                            workspace: this.config.cwd || process.cwd(),
                            scope,
                            peerId,
                        });
                    }
                    catch {
                        return '';
                    }
                },
                /**
                 * 人格卡的压缩版（≤1500 字身份提醒）。
                 *
                 * 完整卡 22KB，长对话里占掉大量上下文；这份摘要只在
                 * 「需要提醒她是谁」的场合用（由宿主或模块按需取）。
                 */
                /**
                 * 已废弃（2026-12-21 统一）：规则层不再由人格规则文件提供，
                 * 「什么时候该回」由确定性预筛 + 回复判定段负责；保留字段只为兼容旧调用方，
                 * buildRulesText 不再按它分叉。
                 */
                hasPersonaRules: () => false,
                personaCompact: () => {
                    try {
                        const active = currentBase();
                        const fn = active && active.personaCompact;
                        if (typeof fn === 'function') return fn();
                        return '';
                    }
                    catch {
                        return '';
                    }
                },
                extraPrompts: () => ({ group: this.config.groupPrompt, direct: this.config.directPrompt }),
                // 回复判定模式：all / mention / smart（smart 时 prompt 里带判定规则 + [[NOREPLY]] 哨兵）
                replyGate: () => this.config.replyGate || 'all',
                // 当前门禁规则表（面板「规则」Tab 可调；提示词摘要与代码门禁同源）
                rules: () => {
                    try { return currentBase()?.rules?.(); } catch { return undefined; }
                },
                // 按 QQ agent 作用域关闭 DSH 运行时上下文（见 prompt/install.js 注释）
                suppressRuntimeContext: this.config.suppressRuntimeContext !== false,
                /**
                 * 本轮运行时上下文（turn-meta / 背景）。
                 *
                 * ⚠️ 2026-12-15 修复：这里原来是**完全缺失**的（官方 TODO split-2 遗留），
                 *    installQQPrompt 里 entry.turnContext?.() 恒为 undefined，导致
                 *    「来源/发送者/时间/@」这段元信息从来没进过模型上下文。
                 *
                 * 取值优先级：
                 *   · turnMetaText / backgroundText 由 inbound 在每轮置入 pendingTurnContext
                 *   · 主观状态（情绪/生活等）不走这里：模块用 ctx.turnContext 每次组包现算
                 */
                turnContext: () => {
                    const pending = this.pendingTurnContext.get(this.sessionKey(scope, peerId)) ?? {};
                    // 情绪/生活等主观状态已迁到模块：由模块的 ctx.turnContext 每次组包现算
                    // （prompt/install 从 base.turnContexts() 取），这里只留本轮客观事实。
                    return {
                        turnMetaText: String(pending.turnMetaText || ''),
                        backgroundText: String(pending.backgroundText || ''),
                    };
                },
            }));
        }
        catch (err) {
            this.logger.warn(`qq prompt install failed (session keeps working without it): ${errorText(err)}`);
        }
    }

    /**
     * 会话标题 = 群名 / 对方昵称。
     *
     * **必须独立于 attachPrompt**：那个方法有两个提前 return
     * （已有 prompt 句柄 / 拿不到 systemPrompt 服务），贴在它末尾意味着
     * 标题永远执行不到 —— 这就是"标题改了一直没生效"的真因。
     *
     * 幂等：目标标题与当前一致就不动（避免每次消息都写一遍）。
     *
     * @param {object} agent DSH agent 句柄
     * @param {'group'|'c2c'} scope
     * @param {string} peerId 群 openid 或用户 openid
     * @param {string} [displayName] 已知显示名（群名/昵称）
     */
    syncSessionTitle(agent, scope, peerId, displayName) {
        if (this.config.autoSessionTitle === false) {
            recordTitle({ sessionKey: this.sessionKey(scope, peerId), title: '', ok: false, reason: 'disabled' });
            return;
        }
        if (!agent || !agent.ctx || !agent.session) {
            recordTitle({ sessionKey: this.sessionKey(scope, peerId), title: '', ok: false, reason: 'no-agent' });
            return;
        }
        try {
            const dr = this.dataRootOf();
            const title = displayNameOf({ scope, peerId, name: displayName, dataRoot: dr });
            if (!title) return;
            // 已经是这个标题就不再写（rename 会触发落盘）
            let current = '';
            try {
                const svc = agent.ctx.get?.('sessionTitle');
                current = String(svc?.get?.(agent.session) ?? '');
            } catch { current = ''; }
            if (current === title) return;
            applySessionTitle({
                agentCtx: agent.ctx,
                session: agent.session,
                title,
                dataRoot: dr,
                // 用 peer 维度的 key（与 prefs/记录一致），否则「用户手动改过」的记忆
                // 会写到空 key 上 —— 等于没有保护。
                sessionKey: this.sessionKey(scope, peerId),
                logger: this.logger,
            });
        }
        catch (err) {
            this.logger.debug?.('[标题] 跳过：' + errorText(err));
        }
    }
    /**
     * 标题的异步版：先落本地名，再查官方群名覆盖。
     *
     * QQ 不提供群名给普通接口，`resolveGroupTitleAsync` 走官方
     * `/v2/groups/{gid}/info`（需群主开权限，失败自动降级）。
     * 这里有异步都要 fail-soft：标题改不了不能影响消息处理。
     *
     * @param {object} agent
     * @param {'group'|'c2c'} scope
     * @param {string} peerId
     * @param {string} [displayName]
     */
    async syncSessionTitleAsync(agent, scope, peerId, displayName) {
        this.syncSessionTitle(agent, scope, peerId, displayName);
        if (scope !== 'group') return;
        try {
            const base = currentBase?.();
            // 按本管理器的平台取门面：QQ 走官方 OpenAPI，OneBot 走适配器 get_group_info
            const api = (typeof base?.apiForPlatform === 'function'
              ? base.apiForPlatform(this.config && this.config.platform)
              : base?.qqApi);
            if (!api || typeof api.groupName !== 'function') return;
            const r = await resolveGroupTitleAsync({
                dataRoot: this.dataRootOf(),
                groupId: peerId,
                scope,
                peerId,
                api,
            });
            if (r && r.title && r.source === 'official') {
                this.syncSessionTitle(agent, scope, peerId, r.title);
            }
        }
        catch (err) {
            this.logger.debug?.('[标题] 官方群名查询失败：' + errorText(err));
        }
    }

    /** 数据根（会话标题记忆用） */
    /**
     * 数据根（会话标题记忆、别名表、台账都用它）。
     *
     * ⚠️ 原实现是 config.cwd 再拼一层 Bot 子目录。而线上 cwd 本身就是
     * 工作区里的 Bot 根（形如 …/DSH/Bot），再拼一层 Bot 就变成 …/Bot/Bot/… —— 目录不存在，
     * 别名表与台账永远读空，标题只能退化成「群-<后6位>」。
     * 这里改走 util 的 resolveBotRoot（本来就是「已经是 Bot 就不再加一层」），
     * 并尊重 config.dataRoot 覆盖（与 base 层同一套规则）。
     */
    dataRootOf() {
        try {
            const cfg = this.config || {};
            if (cfg.dataRoot) return String(cfg.dataRoot);
            return join(resolveBotRoot(cfg.cwd || process.cwd()), '用户数据');
        }
        catch { return ''; }
    }
    /** 释放 prompt 注册项；须在 handle.dispose() 之前（agent 销毁后 ctx 可能失效）。 */
    releasePrompt(agent) {
        const handle = this.promptHandles.get(agent);
        if (!handle)
            return;
        this.promptHandles.delete(agent);
        try {
            handle.dispose();
        }
        catch (err) {
            this.logger.warn(`qq prompt dispose failed: ${errorText(err)}`);
        }
    }
    /**
     * 动态获取 agentPresets 服务（可选，未注入时返回 undefined）
     */
    getPresetsService() {
        try {
            return this.ctx.get('agentPresets');
        }
        catch {
            return undefined;
        }
    }
    /**
     * 从 session 持久化 header 读 session 当初的 preset（started 锁定语义）。
     * 读不到（服务缺失 / session 不存在 / 未记录 agentPreset）返回 undefined。
     */
    async resolvePersistedPreset(sessionId) {
        return (await this.host.sessionHeader(sessionId))?.agentPreset;
    }
    // ── 模型相关（委托给 ModelResolver） ──
    getEffectiveModel(scope, peerId) {
        return this.modelResolver.getEffectiveRoute(this.sessionKey(scope, peerId));
    }
    /**
     * 获取指定 peer 的生效 preset（per-peer 覆盖 > config.preset）
     */
    getEffectivePreset(scope, peerId) {
        return this.getEffectivePresetByKey(this.sessionKey(scope, peerId));
    }
    /** 按 sessionKey 解析生效 preset */
    getEffectivePresetByKey(key) {
        return this.modelResolver.getPreset(key) ?? this.config.preset;
    }
    /**
     * 列出所有可用 preset（/preset 命令用）
     */
    async listPresets() {
        const presets = this.getPresetsService();
        if (!presets)
            return [];
        try {
            const list = await presets.list();
            return list.map((p) => ({ id: p.id, name: p.name, description: p.description }));
        }
        catch (err) {
            this.logger.warn(`list presets failed: ${err instanceof Error ? err.message : String(err)}`);
            return [];
        }
    }
    /**
     * 切换模型（fork + 重建会话，保留历史）
     */
    async setModelOverride(scope, peerId, route) {
        const key = this.sessionKey(scope, peerId);
        // Claude 模型全局禁用：setOverride 返回 false 时不做任何重建/落盘
        if (this.modelResolver.setOverride(key, route) === false)
            return false;
        const record = this.sessions.get(key);
        if (!record) {
            this.logger.info(`model pref saved (no active session): key=${key} → ${route.provider}/${route.model}`);
            return true;
        }
        await this.rebuildSession(record, { route });
        this.logger.info(`model switched via fork: key=${key} → ${route.provider}/${route.model}`);
        return true;
    }
    /**
     * 切换指定 peer 的 agent preset（per-peer 覆盖）
     *
     * 已开始的会话保持锁定（blank-session contract）：只持久化为新会话默认，
     * 不 fork/rebuild 当前会话，避免历史工具调用与新 preset 工具集冲突。
     */
    async setPresetOverride(scope, peerId, presetId) {
        const key = this.sessionKey(scope, peerId);
        // 1. 校验 preset 存在 + 可加载（broken 拒绝）
        const presets = this.getPresetsService();
        if (!presets)
            return { ok: false, reason: 'unavailable' };
        let resolved;
        try {
            resolved = await presets.resolve(presetId);
        }
        catch (err) {
            return { ok: false, reason: 'unknown-preset', message: err instanceof Error ? err.message : String(err) };
        }
        if (resolved.broken !== undefined) {
            return { ok: false, reason: 'broken', message: resolved.broken };
        }
        // 2. 持久化 per-peer 覆盖（新会话生效）
        this.modelResolver.setPreset(key, presetId);
        const hasActive = this.sessions.has(key);
        this.logger.info(`preset pref saved: key=${key} → ${presetId}${hasActive ? ' (active session locked, next session applies)' : ''}`);
        return { ok: true, presetId };
    }
    /**
     * 清除 per-peer preset 覆盖，回到 config.preset / 默认（新会话生效）
     */
    async clearPresetOverride(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        this.modelResolver.clearPreset(key);
        this.logger.info(`preset pref cleared: key=${key} (next session applies)`);
        return { ok: true };
    }
    /**
     * fork + 重建会话（保留历史，换 model）
     *
     * options.route 缺省时沿用当前生效值。preset 沿用当前生效 preset（getEffectivePresetByKey）。
     * fork 不可用或失败时降级为 dispose（下次消息重建）。
     */
    async rebuildSession(record, options) {
        const key = record.sessionKey;
        // 对齐宿主官方 fork（commands.fork）：buildForkSeed 产物原样作 seed，
        // create 传 inheritedEventCount + isSeeded + parentSession
        const events = this.host.sessionEvents(record.agent.session);
        const boundary = latestCompletedPrefixBoundary(events);
        if (boundary === undefined) {
            this.logger.warn(`fork unavailable (no completed turn), fallback to dispose: key=${key}`);
            this.sessions.delete(key);
            this.invalidateSessionIndex();
            this.releasePrompt(record.agent);
            record.agent.cancel({ kind: 'user' });
            await this.releaseHandle(key, record.handle);
            return;
        }
        const seed = await this.host.buildForkSeed(events, boundary);
        if (seed === undefined) {
            this.logger.warn(`fork seed unavailable (old host), fallback to dispose: key=${key}`);
            this.sessions.delete(key);
            this.invalidateSessionIndex();
            this.releasePrompt(record.agent);
            record.agent.cancel({ kind: 'user' });
            await this.releaseHandle(key, record.handle);
            return;
        }
        const childId = SessionId(mintSessionId());
        const effectiveRoute = options.route ?? this.modelResolver.getEffectiveRoute(key);
        const composed = await this.composePreset(this.getEffectivePresetByKey(key));
        const created = await this.agents.create({
            sessionId: childId,
            seed,
            inheritedEventCount: boundary + 1,
            meta: {
                cwd: this.workspaceDir(),
                isSeeded: true,
                // 旧版宿主的 delivery 豁免要求 parentSession，新版忽略——都传
                parentSession: record.sessionId,
                ...(composed.agentPreset ? { agentPreset: composed.agentPreset } : {}),
            },
            ...(effectiveRoute ? { agentOptions: effectiveRoute } : {}),
            ...(composed.setup ? { setup: composed.setup } : {}),
        });
        this.modelResolver.setSessionId(key, childId);
        const oldHandle = record.handle;
        const oldAgent = record.agent;
        record.sessionId = childId;
        this.attachPrompt(created.agent, record.scope, record.peerId, record.replyTarget?.displayName);
        void this.syncSessionTitleAsync(created.agent, record.scope, record.peerId, record.replyTarget?.displayName);
        record.agent = created.agent;
        record.handle = created;
        record.agentPreset = composed.agentPreset;
        record.lastActivity = Date.now();
        this.releasePrompt(oldAgent);
        void oldHandle.dispose().catch(() => { });
        this.logger.info(`session rebuilt via fork: key=${key} preset=${composed.agentPreset ?? 'none'} sessionId=${childId}`);
    }
    clearModelOverride(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        this.modelResolver.clearOverride(key);
        this.modelResolver.clearSessionId(key);
    }
    async listAvailableModels() {
        return this.modelResolver.listModels();
    }
    listProviders() {
        return this.modelResolver.listProviders();
    }
    // ── 会话状态 / 统计 ──
    getSessionRecord(scope, peerId) {
        return this.sessions.get(this.sessionKey(scope, peerId));
    }
    getStatus(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        const route = this.getEffectiveModel(scope, peerId);
        return {
            active: !!record,
            sessionId: record?.sessionId,
            provider: route?.provider,
            model: route?.model,
            preset: record?.agentPreset,
            lastActivity: record?.lastActivity,
            messageCount: this.countMessages(record),
        };
    }
    getTokenUsage(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        const stats = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
        if (!record)
            return stats;
        const events = this.host.sessionEvents(record.agent.session);
        if (!events)
            return stats;
        for (const event of events) {
            if (event.type !== 'assistant/message' || !event.usage)
                continue;
            stats.input += event.usage.input ?? 0;
            stats.output += event.usage.output ?? 0;
            stats.cacheRead += event.usage.cacheRead ?? 0;
            stats.cacheWrite += event.usage.cacheWrite ?? 0;
        }
        return stats;
    }
    exportMarkdown(scope, peerId) {
        const record = this.getSessionRecord(scope, peerId);
        if (!record)
            return '';
        const events = this.host.sessionEvents(record.agent.session);
        if (!events || events.length === 0)
            return '';
        const lines = [`# QQ 会话导出\n`, `> session: ${record.sessionId}\n`];
        for (const event of events) {
            if (event.type === 'user/message') {
                const text = extractMessageText(event.message);
                if (text)
                    lines.push(`## 用户\n\n${text}\n`);
            }
            else if (event.type === 'assistant/message') {
                const text = extractMessageText(event.message);
                if (text)
                    lines.push(`## 助手\n\n${text}\n`);
            }
        }
        return lines.join('\n');
    }
    countMessages(record) {
        if (!record)
            return 0;
        const events = this.host.sessionEvents(record.agent.session);
        if (!events)
            return 0;
        let count = 0;
        for (const event of events) {
            if (event.type === 'user/message' || event.type === 'assistant/message') {
                count += 1;
            }
        }
        return count;
    }
    // ── Session 生命周期管理 ──
    sessionKey(scope, peerId) {
        // QQ 沿用旧键（零迁移）；其他平台加平台段避免同 id 串会话
        const pf = String(this.config.platform || 'qq');
        return pf === 'qq'
            ? `qqbot:${this.config.appId}:${scope}:${peerId}`
            : `qqbot:${pf}:${this.config.appId}:${scope}:${peerId}`;
    }
    /** prefs 命中沿用；miss 返回 0.5.x 派生候选，由 getOrCreate 按 resume 结果迁移或铸造 */
    /**
     * 会话是否仍存在于宿主持久化里（带 5 秒正向缓存）。
     *
     * @param {string} sessionId
     * @returns {Promise<boolean|undefined>} undefined = 宿主没有求真手段
     */
    async sessionAlive(sessionId) {
        const id = String(sessionId);
        const hit = this.existsCache.get(id);
        if (hit !== undefined && Date.now() - hit.at < 5000) return hit.exists;
        const exists = await this.host.sessionExists(id);
        if (exists === true) {
            this.existsCache.set(id, { at: Date.now(), exists: true });
            // 有界：超过上限按插入顺序丢最旧的（新会话重建会不断产生新 id）
            if (this.existsCache.size > MAX_EXISTS_CACHE) {
                for (const old of this.existsCache.keys()) {
                    if (this.existsCache.size <= MAX_EXISTS_CACHE) break;
                    this.existsCache.delete(old);
                }
            }
        }
        else this.existsCache.delete(id);
        return exists;
    }
    currentSessionId(sessionKey) {
        return this.modelResolver.getSessionId(sessionKey) ?? legacyDerivedSessionId(sessionKey);
    }
    /** 候选命中后落盘，后续永远走 prefs */
    persistSessionId(sessionKey, sessionId) {
        if (this.modelResolver.getSessionId(sessionKey) !== sessionId) {
            this.modelResolver.setSessionId(sessionKey, sessionId);
        }
    }
    async composePreset(presetId) {
        const presets = this.getPresetsService();
        if (!presets)
            return {};
        try {
            const resolved = await presets.resolve(presetId);
            const resolvedId = resolved.id;
            return {
                agentPreset: resolvedId,
                setup: async (agentCtx) => {
                    await presets.mount(agentCtx, resolvedId);
                },
            };
        }
        catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            // 预设不可用会静默落回宿主组合（QQ 会话将拿不到预设里的工具/提示段）——
            // 必须留诊断，否则「预设为什么没生效」只能靠猜。
            try { diag('session.preset-fallback', { preset: presetId ?? '(default)', error: message.slice(0, 200) }); } catch { /* ignore */ }
            this.logger.warn(`im-qqbot: preset ${presetId ?? '(default)'} unavailable: ${message} — using host composition`);
            return {};
        }
    }
    /** 获取或恢复或创建会话（get → resume → create）；同 key 并发合并为一次 */
    async getOrCreate(scope, peerId, senderId, replyTarget) {
        const key = this.sessionKey(scope, peerId);
        // 上一代会话还在释放写句柄时先等它结束：`dispose()` 先注销 agent、后释放
        // 句柄，这中间的窗口里 resume 会撞 "already owned by an active write handle"。
        const disposing = this.disposing.get(key);
        if (disposing !== undefined) {
            await this.waitAtMost(disposing, DISPOSAL_WAIT_MAX_MS, `session release (key=${key})`);
        }
        let existing = this.sessions.get(key);
        // 宿主侧会话可能被 DSH 客户端删除/释放（session/disposed → agent/disposed）：
        // 记录还在本表里，但 agent/session 已经不再是活的了。继续用它会得到
        // "session ... cannot append outside a SessionStore" / 消息静默丢失。
        // 这里同步核对活体状态，失效记录立刻丢弃（prefs 保留，交由 openSession 重新探测/新建）。
        if (existing && !this.isRecordAlive(existing)) {
            this.logger.warn(`stale session record dropped (host session disposed): key=${key} sessionId=${existing.sessionId}`);
            this.dropStaleRecord(key, existing);
            existing = undefined;
        }
        // 外部删除（dsh-Go / 桌面端删会话）后，本表里的记录与宿主 agent 可能都还「看起来活着」：
        // isRecordAlive 只看 disposed 标记，看不到持久化已经没了。这里异步求证一次：
        // 确认不存在就丢记录、清 prefs，让下面 openSession 走新建（否则每轮都拿已删会话跑，永远报错）。
        if (existing) {
            let exists;
            try { exists = await this.sessionAlive(existing.sessionId); }
            catch { exists = undefined; /* 求证失败：保持原行为，不误删 */ }
            if (exists === false) {
                this.logger.warn('session record dropped (deleted in host): key=' + key + ' sessionId=' + existing.sessionId);
                try { diag('session.recreate', { why: 'deleted', keyTail: key.slice(-12), oldIdTail: String(existing.sessionId).slice(-8) }); } catch { /* ignore */ }
                this.dropStaleRecord(key, existing);
                try { this.modelResolver.clearSessionId(key); } catch { /* ignore */ }
                existing = undefined;
            }
        }
        // 归档会话不会跑任何 model step：宿主的 archived-session-gate 在
        // `agent/pre-step` 直接拒绝，turn 以 `blocked` 收场，且本轮消息被丢弃。
        // 结果就是用户侧"发了没回应"（本轮没有 assistant/message，也没有 user/message
        // 可归属）。投递前先判一次，让入站层能给出可操作提示。
        this.assertSessionNotArchived(existing?.sessionId ?? this.currentSessionId(key));
        if (existing) {
            existing.replyTarget = replyTarget;
            existing.turnCaller = {
                senderId: String(senderId ?? ''),
                scope,
                targetId: String(peerId ?? ''),
                displayName: String(replyTarget?.displayName ?? ''),
                msgId: String(replyTarget?.msgId ?? ''),
                at: Date.now(),
            };
            existing.lastActivity = Date.now();
            // 存量会话也要对一次标题：标题可能是 DSH 自动生成的（LLM/fallback），
            // 或群名后来才拿到。只在 openSession 里同步的话，老会话永远改不过来。
            void this.syncSessionTitleAsync(existing.agent, existing.scope, existing.peerId, replyTarget?.displayName);
            return existing;
        }
        // singleflight：同 key 并发复用同一次 resume/create，后到者只更新回复目标
        const pending = this.inflight.get(key);
        if (pending) {
            const shared = await pending;
            shared.replyTarget = replyTarget;
            shared.turnCaller = {
                senderId: String(senderId ?? ''),
                scope,
                targetId: String(peerId ?? ''),
                displayName: String(replyTarget?.displayName ?? ''),
                msgId: String(replyTarget?.msgId ?? ''),
                at: Date.now(),
            };
            shared.lastActivity = Date.now();
            void this.syncSessionTitleAsync(shared.agent, shared.scope, shared.peerId, replyTarget?.displayName);
            return shared;
        }
        const task = this.openSession(key, scope, peerId, senderId, replyTarget);
        this.inflight.set(key, task);
        try {
            return await task;
        }
        finally {
            this.inflight.delete(key);
        }
    }
    /** getOrCreate 的实际打开流程（已通过 singleflight 保证同 key 串行） */
    async openSession(key, scope, peerId, senderId, replyTarget) {
        const route = this.modelResolver.getEffectiveRoute(key);
        // prefs 命中 = 已知存量会话；miss 时取 0.5.x 派生 id 仅作存量探测候选，不用于新建。
        // 旧版曾把裸 UUID（0.5.x 派生 id）写进 prefs —— 现在任何未带 session- 前缀的候选
        // 都按"旧 id"处理：允许 resume 探测，但新建时一律铸造 session-<uuid>。
        // 否则删除后 resume 失败会按裸 UUID 重建，DSH「删除会话」会报
        // 「session id must be session-<uuid>」。
        const candidateIsLegacy = this.modelResolver.getSessionId(key) === undefined
            || !/^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(this.modelResolver.getSessionId(key) ?? ''));
        let sessionId = SessionId(this.currentSessionId(key));
        this.logger.info(`getOrCreate: key=${key} route=${route ? `${route.provider}/${route.model}` : 'host-default'} sessionId=${sessionId}`);
        let agent;
        let handle;
        let agentPreset;
        const live = this.agents.get(sessionId);
        let reuseLive = Boolean(live);
        if (live) {
            // 外部删除会话（dsh-Go / 桌面端删除）后，宿主的持久化已无此 id，
            // 但我们的 agents 缓存里可能还留着旧 agent：继续复用会让每轮都报「会话不存在」，
            // 而且永远不会新建。这里先问持久化是否还在；不在就丢掉旧缓存、换新 id 重建。
            try {
                const exists = await this.sessionAlive(sessionId);
                if (exists === false) {
                    reuseLive = false;
                    this.logger.warn(`live agent points at a deleted session; recreating: key=${key} sessionId=${sessionId}`);
                    try { diag('session.recreate', { why: 'deleted', keyTail: key.slice(-12), oldIdTail: String(sessionId).slice(-8) }); } catch { /* ignore */ }
                    try { live.cancel?.({ kind: 'user' }); } catch { /* ignore */ }
                    this.sessions.delete(key);
                    this.invalidateSessionIndex();
                    this.modelResolver.clearSessionId(key);
                    sessionId = SessionId(mintSessionId());
                    // 立刻把新 id 落盘：否则下面的 resolveCreateId 会把 prefs 里的旧 id
                    // 当成「并发改写」再采用回来，新建又落到已删除的会话 id 上。
                    this.persistSessionId(key, sessionId);
                }
            }
            catch { /* 求证失败（持久化后端故障）：维持原有复用行为 */ }
        }
        if (reuseLive) {
            agent = live;
            this.persistSessionId(key, sessionId);
            this.logger.info(`reusing live agent: key=${key}`);
        }
        else {
            // preset 只解析一次：resume/create 共用同一组合，避免重复 resolve/mount 目录。
            // 优先 session 当初的 preset（started 锁定语义），无则用当前 effective preset。
            const presetId = (await this.resolvePersistedPreset(sessionId)) ?? this.getEffectivePresetByKey(key);
            const composed = await this.composePreset(presetId);
            agentPreset = composed.agentPreset;
            try {
                const resumeRoute = this.modelResolver.getResumeRoute(key);
                const resumed = await this.resumeWithOwnershipRetry({
                    resumeSessionId: sessionId,
                    ...(resumeRoute ? { agentOptions: resumeRoute } : {}),
                    ...(composed.setup ? { setup: composed.setup } : {}),
                });
                agent = resumed.agent;
                handle = resumed;
                // 0.5.x 迁移：候选命中老会话，沿用并落盘
                this.persistSessionId(key, sessionId);
                this.logger.info(`resumed session: key=${key} preset=${agentPreset ?? 'none'} route=${resumeRoute ? `${resumeRoute.provider}/${resumeRoute.model}` : 'session-own'}`);
            }
            catch (err) {
                const kind = classifySessionError(err);
                // 写句柄被占用 = 会话正在被使用，任何情况下都不能拿同一个 id 重建
                if (kind === 'session-busy')
                    throw err;
                // 已归档的会话不能继续跑回合（宿主 archived-session-gate 会拒绝）：
                // 允许换一个新 id 重建，旧会话仍可在 App 里取消归档查看。
                const archived = kind === 'session-archived';
                if (archived) { try { diag('session.recreate', { why: 'archived', keyTail: key.slice(-12), oldIdTail: String(sessionId).slice(-8) }); } catch { /* ignore */ } }
                if (!archived && !(await this.mayCreateAfterResumeFailure(key, sessionId, err)))
                    throw err;
                sessionId = archived ? SessionId(mintSessionId()) : this.resolveCreateId(key, sessionId, candidateIsLegacy);
                const created = await this.agents.create({
                    sessionId,
                    meta: {
                        cwd: this.workspaceDir(),
                        ...(agentPreset ? { agentPreset } : {}),
                    },
                    ...(route ? { agentOptions: route } : {}),
                    ...(composed.setup ? { setup: composed.setup } : {}),
                });
                agent = created.agent;
                handle = created;
                this.persistSessionId(key, sessionId);
                this.logger.info(`created new session: key=${key} sessionId=${sessionId} preset=${agentPreset ?? 'none'}`);
            }
        }
        const record = {
            sessionKey: key,
            sessionId,
            agent,
            handle: handle ?? { agent, dispose: async () => { } },
            replyTarget,
            scope,
            peerId,
            senderId,
            /**
             * 本轮真实调用者（工具权限门禁的唯一依据）。
             *
             * 为什么不能只靠 senderId：senderId 是建会话时的第一个发送者，
             * 群聊里几十个人共用一个会话，之后永远是旧值。turnCaller 在每次
             * 入站 getOrCreate 时更新为「这条消息的发送者」。
             * 系统回合（定时/主动/唤醒）会显式置 system:true 或带唤醒者。
             */
            turnCaller: {
                senderId: String(senderId ?? ''),
                scope,
                targetId: String(peerId ?? ''),
                displayName: String(replyTarget?.displayName ?? ''),
                msgId: String(replyTarget?.msgId ?? ''),
                at: Date.now(),
            },
            lastActivity: Date.now(),
            agentPreset,
        };
        this.attachPrompt(agent, scope, peerId, replyTarget?.displayName);
        void this.syncSessionTitleAsync(agent, scope, peerId, replyTarget?.displayName);
        this.sessions.set(key, record);
        this.existsCache.set(String(sessionId), { at: Date.now(), exists: true });
        this.invalidateSessionIndex();
        // 挂载到对应工作区（侧边栏可见性）；fail-soft、异步执行，不阻塞消息处理。
        // 宿主只在客户端 session.create RPC 时挂载会话，插件会话不走那条路径，
        // 闲置回收后会从侧边栏消失（详见 host/adapter.ts 的 attachSessionToWorkspace）。
        // cwd 必须与 meta.cwd 同源（workspaceDir()），否则 attachSession 的
        // header.cwd 校验（realpath 后须等于工作区 path）会失败。
        void this.host.attachSessionToWorkspace(sessionId, this.workspaceDir());
        return record;
    }
    /**
     * 恢复会话；写句柄被瞬时占用时短暂重试。
     *
     * 占用窗口来自释放链（先注销 agent、后释放句柄）与插件热重载的双 fiber 窗口，
     * 通常几十毫秒内自解。重试只跨过这段瞬时占用；确实被其他界面长期持有时，
     * 转成 {@link SessionBusyError} 让用户收到可操作提示，而不是笼统的"处理异常"。
     *
     * 不能在这里"拿到 live agent 就直接复用"：那份 agent 不属于本 manager，
     * 返回空 dispose 句柄会让回收无法释放写句柄。
     */
    async resumeWithOwnershipRetry(options) {
        for (let attempt = 0;; attempt += 1) {
            try {
                return await this.agents.resume(options);
            }
            catch (err) {
                if (!isSessionOwnedError(err))
                    throw err;
                const delay = RESUME_OWNERSHIP_RETRY_DELAYS_MS[attempt];
                if (delay === undefined) {
                    this.logger.warn(`resume still blocked by an active write handle after retries: sessionId=${String(options.resumeSessionId)}`);
                    throw new SessionBusyError(String(options.resumeSessionId), { cause: err });
                }
                this.logger.warn(`resume blocked by an active write handle, retrying in ${delay}ms `
                    + `(attempt ${attempt + 1}/${RESUME_OWNERSHIP_RETRY_DELAYS_MS.length}): ${errorText(err)}`);
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
        }
    }
    /**
     * resume 失败后是否允许首次创建。
     *
     * 只有「会话确实不在盘上」才可创建：损坏/占用/后端故障沿用同一 id 重建，会把
     * 同一 sessionId 写进多个 project 目录，宿主 `list()` 随后报 duplicate，会话
     * 列表整体打不开（对齐宿主 `restoreOrCreateConfigured` 的 fail-loud 语义）。
     *
     * @returns 允许创建返回 true；拒绝时已记录 warn，调用方应抛出原 resume 错误。
     */
    async mayCreateAfterResumeFailure(key, sessionId, resumeError) {
        const context = `key=${key} sessionId=${sessionId} resumeErr=${errorText(resumeError)}`;
        let exists;
        try {
            exists = await this.host.sessionExists(sessionId);
        }
        catch (probeError) {
            // 求证本身失败（持久化后端故障）：无法断言不在盘上，按存在处理
            this.logger.warn(`refusing to recreate session, existence unknown: ${context} probeErr=${errorText(probeError)}`);
            return false;
        }
        if (exists === true) {
            this.logger.warn(`refusing to recreate existing session: ${context}`);
            return false;
        }
        if (exists === undefined) {
            // 宿主无 sessionPersistence.stat：没有求证手段，只能按 resume 结果创建（= 修复前行为）
            this.logger.warn(`creating session without existence check (host lacks sessionPersistence.stat): ${context}`);
        }
        return true;
    }
    /**
     * 确认候选会话缺失后决定用哪个 id 新建。
     *
     * - resume 等待期间 prefs 被并发改写（`/new` 换新会话）：采用 prefs 的最新 id，
     *   否则内存与 prefs 指向不同会话，重启后用户被切走；
     * - 候选来自 0.5.x 确定性派生：一律铸造新 id，确定性 id 不进入新建路径；
     * - 候选来自 prefs 且确认缺失：沿用该 id 新建，prefs 无需改写。
     */
    resolveCreateId(key, candidate, candidateIsLegacy) {
        const latest = this.modelResolver.getSessionId(key);
        if (latest !== undefined && latest !== candidate) {
            this.logger.info(`adopting concurrently written session id: key=${key} sessionId=${latest}`);
            return SessionId(latest);
        }
        // 只要不是 session-<uuid> 形态就不允许进入新建路径（宿主删除插件只认这个前缀）。
        // 保持幂等：prefs 已被并发写成合法的 session-<uuid> 时上面的 latest 分支已接管。
        const validShape = /^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(candidate));
        if (candidateIsLegacy || !validShape) {
            const minted = SessionId(mintSessionId());
            this.logger.info(`migrated to minted session id: key=${key} sessionId=${minted}`);
            return minted;
        }
        return candidate;
    }
    /**
     * 失效某个 peer 的会话记录（外部删除 / 回合撞上「会话不存在」时用）。
     * 取消旧 agent、清 prefs 指向、清存在性缓存，下一条消息会走重建。
     *
     * @param {'group'|'c2c'} scope
     * @param {string} peerId
     * @returns {boolean} 是否确实丢掉了一条记录
     */
    invalidatePeer(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        const record = this.sessions.get(key);
        if (!record)
            return false;
        try { diag('session.recreate', { why: 'turn-error', keyTail: key.slice(-12), oldIdTail: String(record.sessionId).slice(-8) }); } catch { /* ignore */ }
        try { record.agent?.cancel?.({ kind: 'user' }); } catch { /* ignore */ }
        try { this.releasePrompt(record.agent); } catch { /* ignore */ }
        this.sessions.delete(key);
        this.invalidateSessionIndex();
        this.existsCache.delete(String(record.sessionId));
        try { this.modelResolver.clearSessionId(key); } catch { /* ignore */ }
        this.logger.warn('session record invalidated: key=' + key + ' sessionId=' + record.sessionId);
        return true;
    }
    /**
     * 按 sessionId 找会话记录。
     *
     * 出站事件每个 ≥2 次调用，之前是 O(n) 线性扫。会话数 ≈ 活跃群数，
     * 单次扫描不算慢，但每轮多次叠加就有意义了。
     *
     * 用惰性索引：会话集合变动时置空，下次查询重建。
     * 重建仅在会话增减后发生一次（低频），比每次线性扫划算。
     */
    findBySessionId(sessionId) {
        if (!this._bySessionId) {
            this._bySessionId = new Map();
            for (const record of this.sessions.values()) {
                if (record && record.sessionId) this._bySessionId.set(record.sessionId, record);
            }
        }
        return this._bySessionId.get(sessionId);
    }
    /** 会话集合变了：让索引失效（下次查询重建） */
    invalidateSessionIndex() {
        this._bySessionId = null;
    }
    /**
     * 按 (scope, peerId) 找会话记录。
     *
     * sessionKey 是 `qqbot:${appId}:${kind}:${peerId}`，直接拼出来查 Map，
     * 不用遍历。
     *
     * @param {'group'|'c2c'} scope
     * @param {string} peerId
     * @returns {object|undefined}
     */
    findByPeer(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        return this.sessions.get(key);
    }

    /**
     * 手动唤醒某个会话：给 agent 塞一条用户消息，开一个新回合。
     *
     * 用途：私聊里没法 @ 机器人，需要一个显式"叫它"的方式。
     *
     * @param {'group'|'c2c'} scope
     * @param {string} peerId
     * @param {string} [text]
     * @returns {{ok:boolean, error?:string}}
     */
    wake(scope, peerId, text, senderId = '') {
        const record = this.findByPeer(scope, peerId);
        if (!record || !record.agent) return { ok: false, error: '这个会话还没建立（先发一条消息）' };
        if (!this.isRecordAlive(record)) {
            this.dropStaleRecord(this.sessionKey(scope, peerId), record);
            return { ok: false, error: '这个会话已经被宿主关闭了，先发一条消息重新建立' };
        }
        try {
            const caller = String(senderId ?? '').trim();
            record.turnCaller = caller
                ? { senderId: caller, scope, targetId: String(peerId ?? ''), displayName: '', at: Date.now() }
                : { system: true, senderId: '', scope, targetId: String(peerId ?? ''), displayName: '', at: Date.now() };
            this.pendingTurnContext.delete(this.sessionKey(scope, peerId));
            const body = String(text || '').trim() || '（用户呼唤你）';
            const message = createUserMessage({
                content: [{ type: 'text', text: body }],
                source: { kind: 'user' },
            });
            record.agent.followup(message);
            return { ok: true };
        }
        catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    }
    /**
     * 把一段内部提示（系统/定时任务/漫游）注入 QQ 会话，让它像普通回合一样由 agent 生成回复。
     *
     * 为什么不用 sendProactive：sendProactive 是「把这段文字原样发到 QQ」，
     * 提示词会被群友看到；而这里要的是「让 agent 读这段提示、说人话」。
     * 走 createUserMessage + source:{kind:'schedule'}（宿主内部分类为 internal 回合）：
     * 这是宿主 schedule 用的同一条路，turn-origin 会把它当成服务回合主动推送。
     *
     * 会话不存在时先 getOrCreate 建一条（没有 replyTarget 的历史锚点，只用于主动推送）。
     *
     * @returns {Promise<{ok:boolean, error?:string}>}
     */
    async promptAgent(scope, peerId, text, opts) {
        const body = String(text || '').trim();
        if (!body) return { ok: false, error: '提示内容为空' };
        try {
            const replyTarget = { scope, targetId: String(peerId), displayName: opts?.displayName || '' };
            const key = this.sessionKey(scope, peerId);
            let record = this.sessions.get(key);
            if (record && !this.isRecordAlive(record)) {
                this.dropStaleRecord(key, record);
                record = undefined;
            }
            if (!record) {
                record = await this.getOrCreate(scope, String(peerId), opts?.senderId || String(peerId), replyTarget);
            }
            if (!await this.isRecordStillLiveAsync(record)) {
                return { ok: false, error: '会话已被宿主关闭，无法注入提示' };
            }
            // 系统回合：不是任何群友发的话。必须清掉上一轮残留的 turn-meta
            // （否则模型会把上一轮发送者当成本轮说话人），并显式标记 system，
            // 避免主人门禁被上一轮主人的身份误放行。
            record.turnCaller = {
                system: true,
                senderId: '',
                scope,
                targetId: String(peerId ?? ''),
                displayName: '',
                at: Date.now(),
            };
            this.pendingTurnContext.delete(key);
            const message = createUserMessage({
                content: [{ type: 'text', text: body }],
                source: { kind: 'schedule' },
            });
            try {
                record.agent.followup(message);
            }
            catch (err) {
                // 会话在 fetch 与 inject 之间被宿主流转掉/删掉：同步摘记录、返回可重试的错误
                const msg = err instanceof Error ? err.message : String(err);
                this.dropStaleRecord(key, record);
                return { ok: false, error: msg };
            }
            record.lastActivity = Date.now();
            // 等一个 turn 收敛（宿主没有 whenIdle 时跳过；promptAgent 是后台任务，不等它）
            if (opts?.wait === true && typeof record.agent.whenIdle === 'function') {
                try { await record.agent.whenIdle(); } catch { /* ignore */ }
            }
            return { ok: true };
        }
        catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    }
    /** promptAgent 用：注入前再核对一次宿主活体（异步，拿不到 sessions 服务时按内存状态） */
    async isRecordStillLiveAsync(record) {
        if (!this.isRecordAlive(record)) return false;
        const sessions = this.ctx?.sessions ?? this.ctx?.get?.('sessions') ?? null;
        if (sessions && typeof sessions.get === 'function') {
            const s = sessions.get(record.sessionId);
            return s !== undefined && s !== null;
        }
        return true;
    }

    /**
     * 记录还活着吗？宿主侧已释放/删除的会话不能继续用。
     *
     * 判据（从严）：agent 有 status 才算活体；mem 里有 agent 但 agents.get 查不到
     *（被 agent/disposed 注销）即视为死；handle 带 disposed 标记时也判死。
     * 宿主没有 agents.get（测试 fake）时只看对象字段的弱信号，沿用旧行为。
     */
    isRecordAlive(record) {
        if (!record || !record.agent) return false;
        const agent = record.agent;
        if (record.disposed === true) return false;
        if (typeof agent.status !== 'string') return false; // detached session 没有可运行 state
        if (typeof agent.cancel !== 'function' || typeof agent.followup !== 'function') return false;

        // ── ① agent 注册表 ──
        const live = this.agents?.get?.(record.sessionId);
        if (live !== undefined && live !== null && live !== agent) return false;
        if (live === undefined && this.agents && typeof this.agents.get === 'function') {
            // 宿主 agent 注册表查不到 → 已被释放（测试 fake 没有 get 时不会走到这里）
            return false;
        }

        // ── ② session store（这一层是删会话后能自愈的关键）──
        //
        // ⚠️ 原来写的是 `this.ctx?.get?.('sessions')`，但插件的 inject 只有 ['agents']，
        //    没声明 sessions ⇒ get() 返回 undefined ⇒ 整层校验被静默跳过 ⇒
        //    isRecordAlive 恒 true。用户在 DSH 侧栏删掉 qqbot 会话后，下一条群消息
        //    仍然 followup 到已死的 agent，报
        //    "session ... cannot append outside a SessionStore"，机器人再也不回话。
        //    现在 inject 里加了 'sessions'，这里优先用注入的服务；拿不到才退回 get()。
        const sessions = this.ctx?.sessions ?? this.ctx?.get?.('sessions') ?? null;
        if (sessions && typeof sessions.get === 'function') {
            const s = sessions.get(record.sessionId);
            if (s === undefined || s === null) return false;      // store 里没有 = 已删
            if (record.agent.session !== undefined && s !== record.agent.session) return false;
            return true;
        }
        // 拿不到 sessions 服务（极老宿主）时不做断言，但仍保留上面 agent 注册表那层
        return true;
    }
    /**
     * 丢弃一条已失效的内存记录（不动 prefs、不 dispose agent —— 宿主已经处理过）。
     * 同时清掉待答问题/审批与 prompt 注册，避免悬挂。
     */
    dropStaleRecord(key, record) {
        if (this.sessions.get(key) === record) this.sessions.delete(key);
        this.invalidateSessionIndex();
        // 该 key 的待答/待审批/待注入上下文/存在性缓存一起清掉：
        // 之前只清了 session 与 prompt，pendingTurnContext 与 existsCache 会残留。
        try { this.pendingTurnContext.delete(key); } catch { /* ignore */ }
        try { if (record && record.sessionId) this.existsCache.delete(String(record.sessionId)); } catch { /* ignore */ }
        try { this.releasePrompt?.(record.agent); } catch { /* ignore */ }
        try { this.questionChannel?.cancelPending(key); } catch { /* ignore */ }
        try { this.approvalChannel?.cancelPending(key); } catch { /* ignore */ }
    }
    /**
     * 宿主 session/disposed 回调：把对应记录从内存表里摘掉。
     *
     * DSH 客户端「删除会话」会先 detach 会话再删盘；DSH 自身的 agent-loop 也会在
     * session/disposed 后释放 agent。插件这边如果不同步摘记录，下一条 QQ 消息会
     * 命中一条 detached session，followup 抛 `cannot append outside a SessionStore`。
     *
     * 不删 prefs：prefs 指向的 sessionId 在盘上已被删，下一条消息 openSession
     * 走 resume 失败 → mayCreateAfterResumeFailure 确认不在盘上 → 新建会话并落新 id。
     */
    /**
     * 丢掉指定的记录（按对象身份匹配 key）。
     *
     * 入站层发现会话已死时调用：先摘记录，再重新 getOrCreate 重建。
     *
     * @param {object} record
     * @returns {boolean} 是否真的丢掉了
     */
    dropStaleRecordByRecord(record) {
        if (!record) return false;
        for (const [key, cur] of [...this.sessions]) {
            if (cur === record) {
                this.dropStaleRecord(key, cur);
                return true;
            }
        }
        return false;
    }
    handleSessionDisposed(session) {
        const sessionId = String(session?.header?.id ?? session?.id ?? '');
        if (!sessionId) return;
        let dropped = 0;
        for (const [key, record] of [...this.sessions]) {
            if (record && record.sessionId === sessionId) {
                this.dropStaleRecord(key, record);
                dropped += 1;
            }
        }
        if (dropped > 0) {
            this.logger.info(`session disposed by host, dropped ${dropped} record(s): sessionId=${sessionId}`);
        }
    }
    /**
     * 宿主 agent/disposed 回调：防御性兜底（session/disposed 可能先到也可能后到）。
     */
    handleAgentDisposed(agent) {
        const id = String(agent?.id ?? agent?.session?.id ?? '');
        if (!id) return;
        for (const [key, record] of [...this.sessions]) {
            if (record && record.sessionId === id) {
                this.dropStaleRecord(key, record);
                this.logger.info(`agent disposed by host, dropped record: key=${key} sessionId=${id}`);
            }
        }
    }
    /**
     * 会话是否处于宿主的归档集合。
     *
     * 同步只读：直接问 workspaceRegistry 的 archivedSessionIds，没有 registry
     *（headless profile）时按未归档处理 —— 那种部署也没有归档 UI。
     */
    isSessionArchived(sessionId) {
        return this.host.isSessionArchived(sessionId);
    }
    /**
     * 本次失败是否应回复用户。
     *
     * 归档/占用这类状态在同一会话上往往连续触发（用户连发几条、或一次发多段），
     * 每条都回一遍只会刷屏。同一会话 + 同一原因在窗口内只提示一次；换了原因、
     * 或过了窗口仍然失败，会再次提示。
     *
     * @returns false 表示本次跳过提示（日志仍会记录）
     */
    shouldNotifyFailure(scope, peerId, kind) {
        const key = this.sessionKey(scope, peerId);
        const now = Date.now();
        const last = this.failureNoticeAt.get(key);
        if (last !== undefined && last.kind === kind && now - last.at < FAILURE_NOTICE_REPEAT_MS)
            return false;
        this.failureNoticeAt.set(key, { kind, at: now });
        if (this.failureNoticeAt.size > 200) {
            const cutoff = now - FAILURE_NOTICE_REPEAT_MS * 8;
            for (const [k, v] of this.failureNoticeAt) {
                if (v.at < cutoff)
                    this.failureNoticeAt.delete(k);
            }
        }
        return true;
    }
    /**
     * 取消当前会话的归档（QQ 里唯一的自助入口，对应 `/unarchive`）。
     *
     * 只把 id 从宿主的归档集合里摘掉，不动会话内容，也不换 sessionId ——
     * 恢复成功后原绑定照旧，用户重发一条消息即可继续。
     */
    async unarchive(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        const sessionId = this.sessions.get(key)?.sessionId ?? this.modelResolver.getSessionId(key);
        if (sessionId === undefined)
            return 'no-session';
        if (!this.host.isSessionArchived(sessionId))
            return 'not-archived';
        if (!await this.host.unarchiveSession(sessionId)) {
            this.logger.warn(`unarchive failed (host capability missing or call failed): sessionId=${sessionId}`);
            return 'failed';
        }
        this.logger.info(`session unarchived from QQ: sessionId=${sessionId}`);
        return 'ok';
    }
    /**
     * 归档会话的 followup 会被宿主的 archived-session-gate 在 `agent/pre-step` 拒绝：
     * turn 以 `blocked` 结束、本轮消息被丢弃，模型一次都没跑。与其让用户等到超时
     * 或者完全没回应，这里直接抛 {@link SessionArchivedError}，由入站层转成可操作提示。
     *
     * 不自动反归档：归档是用户/宿主的显式状态，插件不替它反转；恢复入口交给
     * 用户（`/unarchive`、DSH 里取消归档，或 `/new` 换新会话）。
     */
    assertSessionNotArchived(sessionId) {
        if (!this.host.isSessionArchived(sessionId))
            return;
        this.logger.warn(`session is archived, refusing to deliver: sessionId=${sessionId}`);
        throw new SessionArchivedError(sessionId);
    }
    /**
     * 这条 session 对应的 QQ 地址。只读：不把宿主里的 agent 收进会话表，也不拥有它的生命周期。
     * 内存里有记录时沿用它的 replyTarget（含 msgId）；否则按 prefs 的 sessionId 反查对端。
     */
    deliveryAddress(sessionId) {
        const existing = this.findBySessionId(sessionId);
        if (existing)
            return existing.replyTarget;
        const key = this.modelResolver.findSessionKey(sessionId);
        if (key === undefined || this.sessions.has(key))
            return undefined;
        const parsed = this.parseSessionKey(key);
        if (parsed === undefined)
            return undefined;
        return { scope: parsed.scope, targetId: parsed.peerId };
    }
    /** `qqbot:${appId}:${scope}:${peerId}` → scope + peer。只认本机器人的 key。 */
    parseSessionKey(key) {
        const pf = String(this.config.platform || 'qq');
        // QQ 旧键：qqbot:<appId>:<scope>:<peerId>（只认 QQ 平台，兼容存量 prefs）
        if (pf === 'qq') {
            const m = /^qqbot:([^:]+):(c2c|group):(.+)$/.exec(key);
            if (m === null || m[1] !== this.config.appId) return undefined;
            const scope = m[2];
            const peerId = m[3];
            if ((scope !== 'c2c' && scope !== 'group') || !peerId) return undefined;
            return { scope, peerId };
        }
        // 非 QQ 平台：qqbot:<platform>:<appId>:<scope>:<peerId>（必须匹配当前平台，不认旧 QQ 键）
        const m = /^qqbot:([^:]+):([^:]+):(c2c|group):(.+)$/.exec(key);
        if (m === null || m[1] !== pf || m[2] !== this.config.appId) return undefined;
        const scope = m[3];
        const peerId = m[4];
        if ((scope !== 'c2c' && scope !== 'group') || !peerId) return undefined;
        return { scope, peerId };
    }
    findByAgent(agent) {
        for (const record of this.sessions.values()) {
            if (record.agent === agent)
                return record;
        }
        return undefined;
    }
    /**
     * 这个 agent 是否归本插件管。
     *
     * `findByAgent` 只按对象身份比；宿主事件里偶尔传的是包装过的 agent
     * （不同 fiber 的同一会话），身份比不中。这里补一层 session id 比对，
     * 免得上下文过滤器漏掉 QQ 会话、把注入又放进来。
     */
    ownsAgent(agent) {
        if (!agent)
            return false;
        if (this.findByAgent(agent))
            return true;
        const sessionId = agent.session?.id;
        if (!sessionId)
            return false;
        for (const record of this.sessions.values()) {
            if (record.agent?.session?.id === sessionId)
                return true;
        }
        return false;
    }
    async remove(scope, peerId) {
        const key = this.sessionKey(scope, peerId);
        const record = this.sessions.get(key);
        this.modelResolver.setSessionId(key, mintSessionId());
        if (!record)
            return;
        this.sessions.delete(key);
            this.invalidateSessionIndex();
        this.releasePrompt(record.agent);
        record.agent.cancel({ kind: 'user' });
        // 不登记释放：prefs 已指向新会话，下一条消息不会再碰这条旧句柄
        await record.handle.dispose().catch(() => { });
        this.logger.info(`session removed: key=${key}`);
    }
    /** Agent 工作目录：显式配置优先，缺省独立目录 ~/.dsh-qqbot/workspace（不随宿主进程 cwd） */
    workspaceCache;
    workspaceDir() {
        if (this.workspaceCache)
            return this.workspaceCache;
        const dir = resolveAgentCwd(this.config.cwd);
        mkdirSync(dir, { recursive: true });
        this.workspaceCache = dir;
        return dir;
    }
    /**
     * 原地压缩当前会话历史（保留 sessionId，用摘要替换旧历史）。
     *
     * compaction 是 preset 作用域服务，经 host adapter 从会话 preset 解析，
     * 全局注册的部署再兜底。这是「压缩上下文」的语义，区别于 remove() 的「换新会话」。
     */
    async compact(scope, peerId, revive) {
        const key = this.sessionKey(scope, peerId);
        let record = this.sessions.get(key);
        if (!record) {
            // 无活跃会话（重启/闲置回收）时从磁盘拉起，历史在磁盘上仍可压缩
            if (!revive)
                return { ok: false, reason: 'no-session' };
            try {
                record = await this.getOrCreate(scope, peerId, revive.senderId, revive.replyTarget);
            }
            catch (err) {
                // 归档/被占用都不能继续跑（压缩同样要过宿主门禁与写句柄），
                // 单独成结果而不是抛给命令层，否则 /compact 会没有任何回应。
                const kind = classifySessionError(err);
                if (kind === 'session-archived')
                    return { ok: false, reason: 'archived' };
                if (kind === 'session-busy')
                    return { ok: false, reason: 'in-use' };
                throw err;
            }
        }
        if (record.agent.status !== 'idle')
            return { ok: false, reason: 'busy' };
        const compaction = (await this.host.serviceFor(record.agent, 'compaction')
            ?? this.host.globalService('compaction'));
        if (!compaction)
            return { ok: false, reason: 'unavailable' };
        const route = this.modelResolver.getEffectiveRoute(key);
        const agentCtx = {
            session: record.agent.session,
            options: { provider: route?.provider, model: route?.model },
            runMaintenance: record.agent.runMaintenance.bind(record.agent),
        };
        try {
            const result = await compaction.compactNow(agentCtx, new AbortController().signal);
            if (result === null)
                return { ok: true, shadowed: 0, tokens: 0 };
            return { ok: true, shadowed: result.shadowedSeqs.length, tokens: result.shadowedTokenCount };
        }
        catch (err) {
            const code = err?.code;
            // summary = 摘要没有更小 = 历史不足以压缩，属正常结果而非失败
            if (code === 'summary') {
                return { ok: true, shadowed: 0, tokens: 0 };
            }
            // 其他 ManualCompactionError 预期失败，给友好文案（debug 记录，不 warn 刷屏）
            if (code !== undefined && code in COMPACTION_ERROR_HINTS) {
                this.logger.debug(`compact declined: key=${key} code=${code}`);
                return { ok: false, reason: 'failed', message: COMPACTION_ERROR_HINTS[code] };
            }
            const message = err instanceof Error ? err.message : String(err);
            this.logger.warn(`compact failed: key=${key} err=${message}`);
            return { ok: false, reason: 'failed', message };
        }
    }
    async disposeAll() {
        this.evictor.dispose();
        const records = [...this.sessions.values()];
        this.sessions.clear();
        for (const record of records) {
            this.releasePrompt(record.agent);
            record.agent.cancel({ kind: 'user' });
        }
        await Promise.allSettled(records.map((r) => r.handle.dispose()));
        this.disposing.clear();
        this.failureNoticeAt.clear();
        this.logger.info(`all sessions disposed (count=${records.length})`);
    }
    get size() {
        return this.sessions.size;
    }
}
/** 错误文案（日志用） */
function errorText(err) {
    return err instanceof Error ? err.message : String(err);
}
/** 从消息对象中提取纯文本（用于导出/统计） */
function extractMessageText(message) {
    const blocks = message?.content;
    if (!blocks || !Array.isArray(blocks))
        return '';
    const parts = [];
    for (const block of blocks) {
        if (block.type === 'text' && block.text) {
            parts.push(block.text);
        }
    }
    return parts.join('\n').trim();
}
//# sourceMappingURL=session-manager.js.map