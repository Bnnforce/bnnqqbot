import { ConfigSchema } from "./config.js";
import { bootstrapGateway } from "./gateway/index.js";
import { initModules, currentModules } from "./modules/index.js";
import { join } from 'node:path';
import { registerAllTools } from "./base/tools/register.js";
import { isClaudeModel } from "./model/claude-guard.js";

import { registerAdminRpc } from "./ui/service.js";
import { createAliasCommands } from "./base/pipeline/alias-command.js";
import { createQqApi } from "./base/qq-api.js";
import { currentQqBot, currentBase } from "./modules/index.js";
import { createConnectionStatus } from "./gateway/connection-status.js";
import { getProfileDir, resolveEnv } from "./shared/index.js";
import { diag } from "./transport/diag.js";
import { handleMemberJoin as handleNewcomerJoin, configureNewcomer } from "./newcomer/welcome.js";
import { ensureCredentials, persistCredentialsToProfile, registerBoundCredentialRoutes } from "./setup/index.js";
import { buildStatusData, buildStatusView, buildStripData } from './dshgo/view.js';
import { initSentRefStore, flushSentRefStore } from "./transport/msgid-cache.js";
import { startPlatformSupervisor, platformStatusOf } from "./platform/runtime.js";
import { resolvePlatforms, enabledPlatformIds } from "./platform/settings.js";
import { registerMcpFromConfig } from "./mcp/index.js";
// ── Cordis 插件元数据 ──
export const name = 'bnnqqbot';
/** 插件版本（与 package.json 的 version 由 scripts/version.mjs 保持一致） */
export const version = '4.6.2';
export const inject = ['agents', 'sessions'];
export const Config = ConfigSchema;
// ── 插件主体 ──
export async function apply(ctx, config) {
    // ── 原生设置页策略（dsh-Go / DSH 设置页） ──
    // 本插件自带网页设置页（面板「管理」里的配置/数据/日志），按 DSH 官方写法声明
    // 「不使用自动生成的设置页」（configure({auto:false}, ctx.fiber)）：
    // dsh-Go 原生页面会给出「在网页版设置」入口，而不是尝试渲染整页原生表单
    // （本插件配置字段很多，App 侧渲染会长时间停在骨架屏）。
    try {
        ctx.inject(['settings'], (child) => {
            try { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)); } catch { /* 旧宿主没有 configure */ }
        });
    }
    catch { /* 旧宿主没有 inject */ }

    const agents = ctx.agents;
    const logger = ctx.logger ?? console;

    // ── 台账退出兜底 ──
    // 台账是 800ms 去抖写盘的，进程退出前必须刷干净。
    // DSH 的 plugin dispose 钩子名随版本变，这里用进程钩子兜底最稳。
    if (!globalThis.__bnnInfraDrainHook) {
        globalThis.__bnnInfraDrainHook = true;
        // 优雅停机：停出站队列 + flush 指标/去重（在途发送由 outbox 续发）
        const drainInfra = () => {
            try { const b = currentBase(); if (b) { b.outbox?.stop?.(); b.dedup?.flush?.(); b.metrics?.flush?.(); } } catch { /* 退出路径不抛 */ }
        };
        process.once('SIGTERM', drainInfra);
        process.once('SIGINT', drainInfra);
        process.once('beforeExit', drainInfra);
    }
    if (!globalThis.__bnnMembersFlushHook) {
        globalThis.__bnnMembersFlushHook = true;
        const flush = () => {
            try {
                const b = currentBase();
                if (b && b.deps) flushAllMembers(b.deps, logger);
            } catch { /* 退出路径不抛 */ }
            try { flushSentRefStore(); } catch { /* 退出路径不抛 */ }
        };
        process.once('exit', flush);
        process.once('SIGTERM', flush);
        process.once('SIGINT', flush);
    }

    // ── 关闭 DSH 运行时上下文注入 ──
    // ⚠️ 不能在这里（插件 apply 早期）调用 global suppressRuntimeContext：
    //   bnnqqbot 的 inject 只有 ['agents']，apply 执行时 systemPrompt 服务可能
    //   还没就绪，ctx.get('systemPrompt') 为 undefined → 抑制器根本没装上，
    //   新会话照样收到 runtime-context / skill-catalog / time-context。
    // 正确位置：prompt/install.js 的 installQQPrompt —— 挂在每个 QQ agent 自己的
    //   作用域上（时机确定，且只影响 QQ 会话，不干扰 DSH 客户端自己的对话）。
    let appId = resolveEnv(config.appId, 'QQBOT_APPID');
    let appSecret = resolveEnv(config.appSecret, 'QQBOT_SECRET');
    // 多平台：platformsManaged=false 时按旧 platform 单选语义（qq 默认）；true 时允许同时在线。
    const platformProfile = resolvePlatforms({ ...config, appId, appSecret });
    const enabledIds = enabledPlatformIds({ ...config, appId, appSecret });
    const qqEnabled = platformProfile.qq.enabled === true;
    const primaryPlatform = qqEnabled ? 'qq' : (enabledIds[0] || 'none');
    // ── 凭据缺失时唤起扫码绑定（仅 QQ 且只启用 QQ 的旧模式）──
    if (qqEnabled && (!appId || !appSecret) && enabledIds.length === 1 && enabledIds[0] === 'qq') {
        logger.info('凭据未配置，启动扫码绑定...');
        // 关键：不 await 扫码结果。boot 会等 Loader 树稳定（loader.await()），
        // 无限期等待用户扫码会阻塞 Host ready——Desktop 界面无法进入、
        // Web 的 URL 延迟输出。绑定编排（路由/呈现/生命周期）在
        // ensureCredentials 的同步阶段即完成，凭据就绪后由异步链接管。
        void ensureCredentials(ctx, { logger, config: { ...config } })
            .then((credentials) => {
            if (!credentials) {
                // null 包括：扫码取消、手动提交（已另行持久化）、流程失败
                logger.info('扫码绑定流程结束（未获取凭据或已手动配置）');
                return;
            }
            // 持久化到 profile：成功则等待热更新重载，失败则用凭据直接启动。
            // 注意：不写入 process.env——resolveEnv 的 env 回退属于用户显式
            // export 的配置语义，运行时写入会与解绑清理不对齐（解绑后 HMR
            // 重载的新 fiber 仍从 env 读到旧凭据，状态停留 bound）
            const persisted = persistCredentialsToProfile(credentials, getProfileDir() ?? undefined, logger);
            if (persisted) {
                // 写入 cordis.patch.yml 会触发 dsh 热更新，自动重新加载本插件。
                logger.info('配置已保存，等待热更新重新加载...');
                return;
            }
            logger.warn('凭据未能持久化，本次进程将使用环境变量凭据启动（重启后需重新绑定）');
            // 本 fiber 已激活（ctx 有效），直接以凭据启动网关
            void bootstrapGateway(ctx, agents, {
                ...config,
                appId: credentials.appId,
                appSecret: credentials.appSecret,
            }, logger).catch((err) => {
                logger.error(`网关启动失败: ${err instanceof Error ? err.message : String(err)}`);
            });
        })
            .catch((err) => {
            // 全兜：unhandled rejection 会被宿主 fail-loud 判致命
            logger.error(`扫码绑定流程异常: ${err instanceof Error ? err.message : String(err)}`);
        });
        // apply 立即完成，插件 fiber 进入 ACTIVE，Host ready 不再被阻塞
        return;
    }
    if (qqEnabled && (!appId || !appSecret)) {
        logger.warn('[platform] QQ 凭据未配置，已跳过 QQ 网关；其他已启用平台继续启动。');
    }
    // 已绑定：注册常驻路由（状态回显 + 手动编辑/更换凭据 + 配置编辑）。
    // 连接详情直读 SDK 的 connectionState（见 gateway/connection-status.ts），设置页据此显示状态点。
    const connection = createConnectionStatus();
    if (qqEnabled && appId && appSecret) registerBoundCredentialRoutes(ctx, logger, appId, connection);
    const resolvedConfig = { ...config, appId, appSecret, platform: primaryPlatform, platformsManaged: config.platformsManaged === true, platforms: config.platforms };

    // ── 模块系统 + 基础层 + 管理桥 ──
    let modsResult = null;
    // 必须在 bootstrapGateway 之前：命令表在 gateway 里一次性构建。
    try {
        modsResult = await initModules({ config: resolvedConfig, logger, workspace: config.cwd, defaultEnabled: config.modulesDefaultEnabled === true });
        if (modsResult && modsResult.base) {
            // 4.0 共享库：启动后自动扫描工作区资料（场景/事件库/人格/旧事实库/项目资料/图库索引）
            try {
                if (resolvedConfig?.knowledge?.autoScan !== false && typeof modsResult.base.knowledgeScan === 'function') {
                    modsResult.base.knowledgeScan().then((r) => {
                        if (r && r.ok) logger.info('[知识] 共享库自动扫描：新增 ' + r.added + ' / 更新 ' + r.updated + ' / 跳过 ' + r.skipped + ' / 清理 ' + r.removed);
                    }).catch((e) => logger.warn('[知识] 共享库自动扫描失败：' + (e instanceof Error ? e.message : String(e))));
                }
            } catch (e) { logger.warn('[知识] 共享库自动扫描装配失败：' + (e instanceof Error ? e.message : String(e))); }
            // 引用缓存落盘：重启后仍能识别「用户引用的是机器人哪条消息」，
            // 否则每次重启前发的消息都反查不到（表现：只引用不 @ 没反应）。
            try {
                initSentRefStore(join(modsResult.base.dataRoot, 'state', 'sent-refs.json'));
            } catch (e) {
                logger.warn('[引用] 缓存初始化失败：' + (e instanceof Error ? e.message : String(e)));
            }
            // ── 平台侧 MCP：把配置里的 MCP server 贡献给宿主 mcpManager（工具自动进宿主工具表） ──
            try {
                const mcpR = registerMcpFromConfig(ctx, modsResult.base.dataRoot, logger);
                if (mcpR.supported === false) logger.info('[MCP] ' + (mcpR.reason || '宿主不支持 mcpManager，跳过'));
                else if (mcpR.registered.length > 0 || mcpR.failed.length > 0) logger.info('[MCP] 已注册 ' + mcpR.registered.length + ' 个 server' + (mcpR.failed.length ? '，失败 ' + mcpR.failed.length : ''));
            } catch (e) { logger.warn('[MCP] 注册失败：' + (e instanceof Error ? e.message : String(e))); }
            // ── dsh-Go 原生面板（有 dsh-Go 桥接的主机才进回调；没有桥接不影响插件） ──
            // 面板声明在 package.json 的 dshGo.contributes.panels（id=status）；
            // 这里提供视图与点按动作（点按只能回效果，不能直接动 App）。
            try {
                ctx.inject(['dshGo'], (sub) => {
                    try {
                        const statsOf = () => {
                            const mods = modsResult;
                            const base = mods && mods.base;
                            let tasks = 0;
                            try { tasks = base && base.scheduler && typeof base.scheduler.list === 'function' ? base.scheduler.list().length : 0; } catch { tasks = 0; }
                            return {
                                modules: mods && mods.loaded ? mods.loaded.length : 0,
                                commands: mods && mods.commands ? mods.commands.length : 0,
                                tools: (mods && mods.baseTools ? mods.baseTools.length : 0) + (mods && mods.tools ? mods.tools.length : 0),
                                tasks,
                                version,
                            };
                        };
                        const buildView = () => buildStatusView(statsOf());
                        // 诊断：面板注册成功/失败各写一行，重启后从日志确认
                        diag('dshgo.panel-registered', { id: 'status' });
                        sub.dshGo.panel('status', {
                            view: () => buildView(),
                            // 实时数据：先推一次，之后每 5 秒推完整对象；返回取消函数由桥接在取消订阅时调用
                            data: (scope, emit) => {
                                try { emit(buildStatusData(statsOf())); } catch { /* ignore */ }
                                const timer = setInterval(() => {
                                    try { emit(buildStatusData(statsOf())); } catch { /* ignore */ }
                                }, 5000);
                                try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
                                return () => clearInterval(timer);
                            },
                            actions: {
                                quick: (_scope, event) => {
                                    const value = String((event && event.value && event.value.value) || '');
                                    if (value === 'help') return { command: 'bot-help' };
                                    if (value === 'selfcheck') return { command: '自检' };
                                    return { toast: '未识别的操作' };
                                },
                                play: (_scope, event) => {
                                    const value = String((event && event.value && event.value.value) || '');
                                    if (value === 'checkin') return { command: '签到' };
                                    if (value === 'fortune') return { command: '抽签' };
                                    return { toast: '未识别的操作' };
                                },
                            },
                        });
                        // 状态条：动态文字（静态 "BnnBot" 为兜底）；30 秒推一次，取消订阅时清理
                        try {
                            sub.dshGo.strip('bot-status', (_scope, emit) => {
                                const push = () => { try { emit(buildStripData(statsOf())); } catch { /* ignore */ } };
                                push();
                                const timer = setInterval(push, 30000);
                                try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
                                return () => clearInterval(timer);
                            });
                        }
                        catch (error) {
                            diag('dshgo.strip-failed', { error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
                        }
                        // 静态 effect 已能执行；再挂 on 兜底（某些 App 版本对静态 effect 失败会回落 invoke）
                        try {
                            sub.dshGo.on('help', () => ({ command: 'bot-help' }));
                            sub.dshGo.on('checkin', () => ({ command: 'checkin' }));
                        }
                        catch { /* 旧桥不支持 on：忽略 */ }
                    }
                    catch (error) {
                        diag('dshgo.panel-failed', { error: (error instanceof Error ? error.message : String(error)).slice(0, 200) });
                        logger.warn('[dshGo] 原生面板注册失败：' + (error instanceof Error ? error.message : String(error)));
                    }
                });
            }
            catch { /* 旧宿主没有 ctx.inject：忽略 */ }
            // ── 内置管道：事件自动落数据 + 定时任务 ──
            try {
                const base = modsResult.base;
                const deps = base.deps;
                // 官方 OpenAPI 门面（群名 / 昵称），bot 实例惰性取
                base.qqApi = createQqApi({ getBot: currentQqBot, logger });
                // 宿主 LLM 服务：日记 / 群史 / 回忆录生成需要它。
                // initBase 拿不到 cordis ctx，只能在这里注入。
                try {
                    base.deps.ctx = ctx;
                    base.llmService = ctx.get('llm') ?? null;
                    if (base.llmService) logger.info('[LLM] 宿主服务已注入');
                    else logger.warn('[LLM] 宿主没有 llm 服务，生成类功能会降级');
                    // 思考强度：配置里的 reasoningEffort（空=跟随模型默认）
                    base.reasoningEffort = String(resolvedConfig.reasoningEffort || '').trim();

                    // 给模块用的文本生成入口：内部解析路由 + 调宿主 llm。
                    // 模块拿不到 cordis ctx，只能从这里走。
                    // maxTokens 默认 256 → 800：推理模型先出 reasoning 块，
  // 太小会把预算吃光，正文一个 token 都不剩（EMPTY）。
  base.generateText = async ({ system, user, maxTokens = 800, source = 'qqbot-bnn' } = {}) => {
                        const svc = base.llmService;
                        if (!svc) return { ok: false, error: 'NO_LLM' };
                        // 空 prompt 不发请求（宿主会报 messages: at least one message is required）；
                        // 提前返回，并带上来源便于排查是哪个调用方没素材。
                        if (String(user ?? '').trim() === '') {
                            try { diag('llm.empty-prompt', { source: String(source || 'qqbot-bnn') }); } catch { /* ignore */ }
                            return { ok: false, error: 'EMPTY_PROMPT' };
                        }
                        // resolveRoute 的第一个参数是 llm 实例（它要先问服务有哪些
                        // provider/model）。原来传 null，listProviders 直接抛错，
                        // 只剩 routeFromConfig 兜着；这里传真实 service。
                        // 优先用插件配置的 provider/model（全局同一路由；Claude 一律跳过），
                        // 再退回宿主可用模型 / state/model-default.json
                        let route = null;
                        const cfgProvider = String(resolvedConfig.provider || '').trim();
                        const cfgModel = String(resolvedConfig.model || '').trim();
                        if (cfgProvider && cfgModel && !isClaudeModel(cfgModel, cfgProvider)) route = { provider: cfgProvider, model: cfgModel };
                        if (!route) {
                            try { route = await base.llm.resolveRoute(svc, { dataRoot: base.dataRoot }); }
                            catch { route = null; }
                        }
                        if (!route) return { ok: false, error: '无可用模型路由' };
                        try {
                            return await base.llm.callText({
                                llm: svc,
                                // 成本台账需要 dataRoot：以前没传，recordCall 收到空串直接跳过，面板「模型与成本」永远是 0
                                dataRoot: base.dataRoot,
                                provider: route.provider,
                                model: route.model,
                                ...(base.reasoningEffort ? { reasoningEffort: base.reasoningEffort } : {}),
                                system: String(system || ''),
                                user: String(user || ''),
                                maxTokens,
                                source,
                            });
                        }
                        catch (error) {
                            return { ok: false, error: error instanceof Error ? error.message : String(error) };
                        }
                    };
                }
                catch { base.llmService = null; }
                logger.info('[管道] 启动内置收集与生成');
                base.bus.on('message', base.pipeline.createArchiveOnMessage({ deps, logger }));
                base.bus.on('message', base.pipeline.createMemberTouchOnMessage({ deps, logger }));
                // 互动累计已迁入 mem-relation 模块（模块自己订阅 message，relation-dims 落盘）
                base.bus.on('member_join', async (payload) => {
                    // ① 台账（原有行为）
                    await base.pipeline.createMemberJoinHandler({ deps, logger })(payload);
                    // ② 新人欢迎（旧插件 newcomer 的等价物；有防刷屏闸）
                    try {
                        const gid = String(payload?.groupId ?? payload?.peerId ?? '');
                        const mid = String(payload?.memberId ?? '');
                        if (!gid || !mid) return;
                        const name = (() => {
                            try { return base.memberName?.(gid, mid) || ''; } catch { return ''; }
                        })();
                        configureNewcomer(resolvedConfig.newcomer);
                        const r = await handleNewcomerJoin({
                            deps,
                            groupId: gid,
                            memberId: mid,
                            memberName: name,
                            logger,
                            // 走基础层 promptAgent（内部持有 managerRef），
                            // 这里拿不到 SessionManager 实例，也不该拿 —— 跨层耦合。
                            promptAgent: base.promptAgent,
                        });
                        if (r && r.sent) logger.info('[新人] 已欢迎 ' + gid.slice(0, 8));
                    }
                    catch (e) {
                        logger.warn('[新人] 欢迎失败：' + (e instanceof Error ? e.message : String(e)));
                    }
                });
                base.bus.on('member_leave', base.pipeline.createMemberLeaveHandler({ deps, logger }));
                // ── 模块注册的定时任务 ──
                // 之前只加了内置任务（群史/日记/生活流），模块的 ctx.task() 全部
                // 只进了 sink.tasks，从来没进 scheduler —— 所以 misc-proactive
                // 的 proactive 任务根本不存在，/主动 一直回「未知任务」。
                try {
                    for (const job of (modsResult.tasks ?? [])) {
                        if (!job || !job.id) continue;
                        try {
                            base.scheduler.add(job);
                            logger.info('[调度] 模块任务已注册：' + job.id);
                        }
                        catch (e) {
                            logger.warn('[调度] 模块任务注册失败 ' + job.id + '：' + (e instanceof Error ? e.message : String(e)));
                        }
                    }
                }
                catch { /* 模块任务不可用就跳过 */ }

                for (const job of base.pipeline.createBuiltinJobs({
                    dataRoot: base.dataRoot,
                    logger,
                    llm: base.llm,
                    llmService: base.llmService,
                    deps: base.deps,
                    getModel: async () => {
                        try { return await base.llm.resolveRoute(base.llmService, { dataRoot: base.dataRoot }); }
                        catch { return null; }
                    },
                })) {
                    base.scheduler.add(job);
                }
                base.scheduler.start();
                // 群别名命令（会话标题数据来源）：并入模块命令表，
                // bootstrapGateway → buildCommandList 会一起收进命令清单。
                const aliasCmds = createAliasCommands({
                    dataRoot: base.dataRoot,
                    logger,
                    // 官方群名（/v2/groups/{id}/info）走 base.qqApi —— 模块里也一样
                    getQqApi: () => base.qqApi,
                });
                if (Array.isArray(modsResult.commands)) {
                    modsResult.commands.push(...aliasCmds);
                    logger.info('[管道] 内置命令 +' + aliasCmds.length + '（改群名 / 群名）');
                }
                logger.info('[管道] 已注册 ' + base.scheduler.list().length + ' 个内置任务');
            }
            catch (e) {
                logger.warn('[管道] 启动失败：' + (e instanceof Error ? e.message : String(e)));
            }
            // ── 工具注册（关键：只造不注册 = 模型调不到）──
            /** 工具名 → disposer（热卸载用） */
            let toolDisposers = new Map();
            try {
                const toolsRegistry = ctx.get('tools');
                // initModules 已经构造好基础工具（baseTools）和模块工具（tools），
                // 这里只负责注册，不重复构造。
                const reg = registerAllTools({
                    toolsRegistry,
                    toolMakers: [],
                    deps: modsResult.base.deps,
                    moduleTools: [...(modsResult.baseTools || []), ...(modsResult.tools || [])],
                    logger,
                    // 工具分类开关：43 个工具对模型是负担，可按类关
                    allow: {
                        read: resolvedConfig.toolsRead !== false,
                        write: resolvedConfig.toolsWrite !== false,
                        play: resolvedConfig.toolsPlay !== false,
                    },
                });
                diag('tools.register', { registered: reg.registered, failed: reg.failed.length });
                toolDisposers = reg.disposers ?? new Map();
            }
            catch (e) {
                logger.warn('[工具] 注册失败：' + (e instanceof Error ? e.message : String(e)));
            }
            // ── 挂载系统（运行时挂载/卸载/重载模块）──
            try {
                const { createMountManager } = await import('./modules/mount.js');
                modsResult.base.mount = createMountManager({
                    modulesRoot: modsResult.root,
                    builtinRoot: modsResult.builtinRoot || '',
                    dataRoot: modsResult.base.dataRoot,
                    logger,
                    owners: resolvedConfig.ownerIds || [],
                    defaultEnabled: resolvedConfig.modulesDefaultEnabled === true,
                    getBase: () => modsResult.base,
                    getBot: () => currentQqBot(),
                    getScheduler: () => modsResult.base.scheduler,
                    getTools: () => ctx.get('tools'),
                    getToolDisposers: () => toolDisposers,
                });
                logger.info('[挂载] 挂载系统已就绪');

                // ── 安装器（本地 zip 安装 / 移除 / 详情）──
                const { createInstaller } = await import('./modules/install.js');
                modsResult.base.installer = createInstaller({
                    modulesRoot: modsResult.root,
                    builtinRoot: modsResult.builtinRoot || '',
                    archiveRoot: join(modsResult.base.dataRoot, 'archive', 'modules'),
                    logger,
                    getMount: () => modsResult.base.mount,
                });
                logger.info('[安装] 模块安装器已就绪');
            }
            catch (e) {
                logger.warn('[挂载] 装配失败：' + (e instanceof Error ? e.message : String(e)));
            }

        }
    } catch (e) {
        logger.warn('[模块] 初始化失败：' + (e instanceof Error ? e.message : String(e)));
        try { diag('apply.failed', { error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }); } catch { /* ignore */ }
    }
    // 面板端点必须在初始化 try 之外注册：模块初始化失败也要能打开面板排障，
    // 并且 panel 404 不能再被「初始化异常」静默吞掉（2026-12-20 真机事故）。
    try {
        diag('apply.rpc-begin', { version });
        registerAdminRpc(ctx, {
            getBase: () => modsResult?.base ?? null,
            getModules: () => currentModules(),
            logger,
        });
    } catch (e) {
        logger.warn('[面板] RPC 注册失败：' + (e instanceof Error ? e.message : String(e)));
        try { diag('apply.rpc-failed', { error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }); } catch { /* ignore */ }
    }

    // ── 平台启动：QQ 官方网关 + 任意多个非 QQ 适配器可同时在线 ──
    const baseRef = modsResult && modsResult.base ? modsResult.base : null;
    if (baseRef) {
        if (!baseRef.platforms || typeof baseRef.platforms !== 'object') baseRef.platforms = {};
        baseRef.platformStatus = () => platformStatusOf(baseRef, resolvedConfig);
    }
    if (enabledIds.length === 0) {
        logger.info('[platform] 没有启用的平台（platform=none / 全部关闭）');
        return;
    }
    const nonQq = enabledIds.filter((id) => id !== 'qq');
    if (nonQq.length > 0) {
        try {
            const r = await startPlatformSupervisor({ ctx, agents, config: resolvedConfig, logger, base: baseRef });
            for (const item of r.results || []) {
                if (item.ok === false) logger.error('[platform] ' + item.platform + ' 启动失败：' + String(item.error || '未知原因'));
            }
        } catch (err) {
            logger.error('[platform] 非 QQ 平台启动异常：' + (err instanceof Error ? err.message : String(err)));
            try { diag('apply.platform-failed', { error: (err instanceof Error ? err.message : String(err)).slice(0, 300) }); } catch { /* ignore */ }
        }
    }
    if (qqEnabled) {
        if (!appId || !appSecret) {
            logger.warn('[platform] QQ 已启用但凭据缺失，跳过 QQ 网关');
        } else {
            await bootstrapGateway(ctx, agents, resolvedConfig, logger, connection);
        }
    } else {
        logger.info('[platform] QQ 官方未启用');
    }
}
//# sourceMappingURL=index.js.map