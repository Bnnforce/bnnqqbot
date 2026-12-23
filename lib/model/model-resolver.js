import { PrefsStore } from "./prefs-store.js";
import { SettingsReader } from "./settings-reader.js";
import { checkRoute, safeRoute, isClaudeProvider, isClaudeModel, CLAUDE_BLOCK_MESSAGE } from "./claude-guard.js";
export class ModelResolver {
    prefs;
    settings;
    ctx;
    config;
    logger;
    constructor(ctx, config, logger) {
        this.ctx = ctx;
        this.config = config;
        this.logger = logger;
        this.prefs = new PrefsStore(config.debug ? (msg) => this.logger?.debug(msg) : undefined, { onError: (msg) => this.logger?.warn(`im-qqbot: ${msg}`) });
        this.settings = new SettingsReader();
    }
    /**
     * 获取指定 sessionKey 的有效模型路由（create 用）
     *
     * 优先级：per-peer 偏好 > config 显式指定 > settings.yaml > 宿主服务
     */
    getEffectiveRoute(sessionKey) {
        // Claude 覆盖被全局禁用：历史偏好若指向 Claude，直接跳过回退到默认链
        const override = safeRoute(this.prefs.getOverride(sessionKey));
        return this.withEffort(override ?? this.resolveDefault());
    }
    /** 把配置里的思考强度合并进路由（override 没自带 effort 时用配置值）。 */
    withEffort(route) {
        if (!route || !route.provider || !route.model) return route;
        const effort = String(this.config.reasoningEffort || '').trim();
        if (!effort || route.reasoningEffort) return route;
        return { ...route, reasoningEffort: effort };
    }
    /**
     * 获取 resume 时覆盖 session 的模型路由
     *
     * 优先级：per-peer 偏好 > cordis.yml 显式配置 > 默认链（settings.yaml > host）
     *
     * 这里不返回 undefined，因为未装 installModelSelection，system-prompt 的
     * {{model}} 变量直接读 agent.options.model——若无值会抛
     * "prompt variable {{model}} has no value for this assembly"。
     * 因此兜底到默认链，确保 agent.options.model 始终有值。
     */
    getResumeRoute(sessionKey) {
        const override = safeRoute(this.prefs.getOverride(sessionKey));
        if (override)
            return this.withEffort(override);
        if (this.config.provider && this.config.model) {
            const configured = safeRoute({ provider: this.config.provider, model: this.config.model });
            if (configured)
                return this.withEffort(configured);
        }
        return this.resolveDefault();
    }
    /**
     * 设置 per-peer 模型偏好并持久化到隔离文件
     */
    setOverride(sessionKey, route) {
        // Claude 模型禁止切换（全局禁用）
        const blocked = checkRoute(route);
        if (blocked.blocked) {
            this.logger?.warn?.('im-qqbot: 拒绝切换到 Claude 模型：' + String(route?.provider ?? '') + '/' + String(route?.model ?? '') + '（' + CLAUDE_BLOCK_MESSAGE + '）');
            return false;
        }
        // 切换模型时保留配置里的思考强度（/model 只选 provider+model）
        this.prefs.setOverride(sessionKey, this.withEffort(route));
        return true;
    }
    /**
     * 清除 per-peer 模型偏好并持久化
     */
    clearOverride(sessionKey) {
        this.prefs.clearOverride(sessionKey);
    }
    /**
     * 是否存在指定 session 的模型偏好
     */
    hasOverride(sessionKey) {
        return this.prefs.hasOverride(sessionKey);
    }
    /**
     * 获取指定 sessionKey 的最新 sessionId（fork 后记录，重启恢复用）
     */
    getSessionId(sessionKey) {
        return this.prefs.getSessionId(sessionKey);
    }
    /** sessionId → sessionKey（prefs 的反向查找） */
    findSessionKey(sessionId) {
        return this.prefs.findSessionKey(sessionId);
    }
    /**
     * 记录指定 sessionKey 的最新 sessionId（fork 后调用）并持久化
     */
    setSessionId(sessionKey, sessionId) {
        this.prefs.setSessionId(sessionKey, sessionId);
    }
    /**
     * 清除指定 sessionKey 的 sessionId 记录
     */
    clearSessionId(sessionKey) {
        this.prefs.clearSessionId(sessionKey);
    }
    /**
     * 获取指定 sessionKey 的 per-peer preset 覆盖
     */
    getPreset(sessionKey) {
        return this.prefs.getPreset(sessionKey);
    }
    /**
     * 设置 per-peer preset 覆盖并持久化
     */
    setPreset(sessionKey, presetId) {
        this.prefs.setPreset(sessionKey, presetId);
    }
    /**
     * 清除 per-peer preset 覆盖并持久化
     */
    clearPreset(sessionKey) {
        return this.prefs.clearPreset(sessionKey);
    }
    /**
     * 解析默认模型路由（不含 per-peer 偏好）
     *
     * 优先级：config 显式指定 > settings.yaml（只读） > 宿主 agentDefaultModel
     * 最终兜底 deepseek-official/deepseek-v4-flash，确保 {{model}} 变量始终有值。
     */
    resolveDefault() {
        const withEffort = (route) => this.withEffort(route);
        // 配置 / settings / 宿主默认，任何一层指向 Claude 都跳过，落到下一个可用来源
        if (this.config.provider && this.config.model) {
            const configured = safeRoute({ provider: this.config.provider, model: this.config.model });
            if (configured)
                return this.withEffort(configured);
        }
        const fromSettings = safeRoute(this.settings.readDefaultRoute());
        if (fromSettings)
            return withEffort(fromSettings);
        const fromHost = safeRoute(this.readFromHost());
        if (fromHost)
            return withEffort(fromHost);
        return withEffort({ provider: 'deepseek-official', model: 'deepseek-v4-flash' });
    }
    /**
     * 列出所有可用模型
     *
     * 优先走 ctx.llm 服务动态发现，服务不可用或失败时回退 settings.yaml 静态配置。
     */
    async listModels() {
        const llm = this.getLlmService();
        if (!llm)
            return this.settings.readModels();
        try {
            const providers = llm.listProviders();
            const entries = [];
            for (const provider of providers) {
                const providerId = typeof provider === 'string' ? provider : provider.id;
                if (isClaudeProvider(providerId))
                    continue;
                try {
                    const models = await llm.listModels(providerId);
                    for (const model of models) {
                        if (isClaudeModel(model, providerId))
                            continue;
                        entries.push({ provider: providerId, id: model.id, name: model.name });
                    }
                }
                catch (err) {
                    // 单个 provider 失败，跳过
                    this.logger?.debug(`ModelResolver: provider ${providerId} 模型列表获取失败: ${err instanceof Error ? err.message : String(err)}`);
                }
            }
            if (entries.length > 0)
                return entries;
        }
        catch (err) {
            this.logger?.warn(`ModelResolver: 动态发现模型失败，回退 settings.yaml: ${err instanceof Error ? err.message : String(err)}`);
        }
        return this.settings.readModels().filter((m) => !isClaudeProvider(m.provider) && !isClaudeModel(m.id ?? m.name, m.provider));
    }
    /**
     * 列出可用 provider 名称
     */
    listProviders() {
        const llm = this.getLlmService();
        if (llm) {
            const providers = llm.listProviders();
            if (providers.length > 0) {
                const first = providers[0];
                if (typeof first === 'string')
                    return providers.filter((p) => !isClaudeProvider(p));
                return providers.filter((p) => !isClaudeProvider(p)).map((p) => p.id);
            }
        }
        return this.settings.readProviders().filter((p) => !isClaudeProvider(p));
    }
    // ── 私有方法 ──
    readFromHost() {
        try {
            const agentDefaultModel = this.getService('agentDefaultModel');
            if (agentDefaultModel && typeof agentDefaultModel.currentSelection === 'function') {
                const selection = agentDefaultModel.currentSelection();
                if (selection?.provider && selection?.model) {
                    return { provider: selection.provider, model: selection.model };
                }
            }
        }
        catch (err) {
            if (this.config.debug) {
                this.logger?.debug(`ModelResolver: host service failed: ${err instanceof Error ? err.message : String(err)}`);
            }
        }
        return undefined;
    }
    /** 统一的 Cordis 服务访问（可选获取：服务未注入时静默返回 undefined，避免 Proxy 抛错） */
    getService(name) {
        try {
            const ctxAny = this.ctx;
            return typeof ctxAny.get === 'function' ? ctxAny.get(name) : undefined;
        }
        catch {
            return undefined;
        }
    }
    /** 获取 ctx.llm 服务（最小接口收窄，不可用时返回 undefined） */
    getLlmService() {
        try {
            const llm = this.getService('llm');
            if (llm && typeof llm.listProviders === 'function' && typeof llm.listModels === 'function') {
                return llm;
            }
        }
        catch (err) {
            this.logger?.warn(`ModelResolver: ctx.llm 服务访问失败: ${err instanceof Error ? err.message : String(err)}`);
        }
        return undefined;
    }
}
//# sourceMappingURL=model-resolver.js.map