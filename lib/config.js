/**
 * dsh-im-qqbot 插件配置 Schema
 */
import Schema from '@deepseek-ai/schemastery';
import { MESSAGE_HANDLING_MODES } from "./shared/message-handling-mode.js";
/** 访问控制子 Schema（独立导出：config 路由的服务端校验复用） */
export const AccessControlSchema = Schema.object({
    c2cMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description({ zh: 'C2C访问模式（默认开放）', en: 'C2C access mode (open by default)' }),
    commandMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description({ zh: '斜杠命令模式（所有人／白名单／关闭）', en: 'Slash command mode (everyone / allowlist / off)' }),
    c2cAllow: Schema.array(Schema.string()).default([]).description({ zh: 'C2C白名单（QQ OpenID）', en: 'C2C allowlist (QQ OpenIDs)' }),
    groupMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description({ zh: '群聊访问模式（默认开放：群自带进群门槛 + @bot 触发）', en: 'Group access mode (open by default: bot must be @-mentioned)' }),
    groupAllow: Schema.array(Schema.string()).default([]).description({ zh: '群聊白名单（群 OpenID）', en: 'Group allowlist (group OpenIDs)' }),
});
export const ConfigSchema = Schema.object({
    /** 主人 OpenID（配置文件侧）：与面板名单并集后作为主人判定依据，见 ownerPolicy */
    ownerIds: Schema.array(Schema.string()).default([]).description({ zh: '主人 OpenID 列表（配置文件侧；与面板名单按 ownerPolicy 合并）', en: 'Owner OpenIDs from config file (merged with panel owners per ownerPolicy)' }),
    /**
     * 主人识别策略。
     *
     * 主人名单有两个来源：
     *   · 配置文件 ownerIds（手工配置，高级）
     *   · 面板「主人」名单（配对码/手动添加，存 members-<appId>.json）
     * source 决定怎么合并：merge=并集（默认）/ config=只认配置 / members=只认面板名单。
     * markOwner 决定主人消息的 turn-meta 里是否带「★主人」标记。
     * 管理类工具的门禁一律按真实调用者判定（不看标记），标记只影响口气。
     */
    ownerPolicy: Schema.object({
        source: Schema.union(['merge', 'config', 'members']).default('merge').description({ zh: '主人来源：merge=配置+名单并集 / config=仅配置 ownerIds / members=仅面板名单', en: 'Owner source: merge = config + panel list / config = config ownerIds only / members = panel list only' }),
        markOwner: Schema.boolean().default(true).description({ zh: '主人消息是否在 turn-meta 里带「★主人」标记', en: 'Whether owner messages carry the "★owner" mark in turn metadata' }),
    }).collapse().default({ source: 'merge', markOwner: true }).description({ zh: '主人识别策略', en: 'Owner resolution policy' }),
    /** 模块系统：是否启用（关掉后所有模块命令/工具不加载） */
    toolsRead: Schema.boolean().default(true).description({ zh: '注册只读工具（read_* / list_data / qqbot_group_info 等）', en: 'Register read-only tools (read_*, list_data, qqbot_group_info, ...)' }),
    toolsWrite: Schema.boolean().default(true).description({ zh: '注册写工具（write_* / data_* / qqbot_recall / qqbot_mute）', en: 'Register write tools (write_*, data_*, qqbot_recall, qqbot_mute)' }),
    toolsPlay: Schema.boolean().default(true).description({ zh: '注册玩法工具（play_* / checkin_status）', en: 'Register play tools (play_*, checkin_status)' }),
    modulesEnabled: Schema.boolean().default(true).description({ zh: '是否启用模块系统', en: 'Enable the module system' }),
    /** 模块系统：新模块默认是否启用（安全默认关，装完要显式开） */
    modulesDefaultEnabled: Schema.boolean().default(false).description({ zh: '新装的模块默认是否启用', en: 'Whether newly installed modules are enabled by default' }),
    /** 模块系统：插件自带的模块是否自动装到 Bot/modules */
    modulesAutoInstall: Schema.boolean().default(true).description({ zh: '首次启动时把插件自带模块复制到 Bot/modules（目标已存在则不覆盖）', en: 'Copy bundled modules into Bot/modules on first start (skip existing)' }),
    appId: Schema.string().default('').description({ zh: 'QQ 机器人 AppID', en: 'QQ bot AppID' }),
    appSecret: Schema.string().default('').description({ zh: 'QQ 机器人 AppSecret', en: 'QQ bot AppSecret' }),
    // ══════ 多平台（扁平键：适配 config-matrix 0 死配置 + 面板 6 子页不膨胀）══════
    /**
     * 旧版单平台选择（兼容保留）：platformsManaged=false 时按它决定唯一启用平台。
     * 新版多平台配置见 platforms；面板保存平台设置会置 platformsManaged=true。
     */
    platform: Schema.union(['qq', 'onebot11', 'telegram', 'satori', 'discord', 'matrix', 'none']).default('qq').description({ zh: '旧版单平台选择（兼容保留）：qq / onebot11 / telegram / satori / discord / matrix / none', en: 'Legacy single-platform selector (compat): qq / onebot11 / telegram / satori / discord / matrix / none' }),
    /** 多平台是否由新配置对象管理（true = 以 platforms.*.enabled 为准，允许同时在线） */
    platformsManaged: Schema.boolean().default(false).description({ zh: '多平台配置已接管（面板保存平台设置后为 true）', en: 'Multi-platform object is authoritative' }),
    /** 多平台配置（每个平台独立的启用开关、地址、凭据、按平台主人名单） */
    platforms: Schema.object({
        qq: Schema.object({
            enabled: Schema.boolean().default(true).description({ zh: '启用 QQ 官方网关', en: 'Enable QQ official gateway' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'QQ 平台主人 OpenID', en: 'QQ owner openids' }),
        }).collapse().default({ enabled: true, owners: [] }),
        onebot11: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 OneBot11 适配器', en: 'Enable OneBot11 adapter' }),
            wsUrl: Schema.string().default('').description({ zh: 'OneBot11 正向 WebSocket 地址', en: 'OneBot11 forward WebSocket URL' }),
            token: Schema.string().default('').description({ zh: 'OneBot11 access_token（必填，空 token 拒绝启动）', en: 'OneBot11 access token (required)' }),
            selfId: Schema.string().default('').description({ zh: 'OneBot11 自身账号（可选；留空自动取 get_login_info 的 QQ 号）', en: 'OneBot11 self id (optional; falls back to get_login_info user_id)' }),
            reconnectMs: Schema.number().min(500).max(60000).default(3000).description({ zh: '断线重连间隔(ms)：500-60000', en: 'Reconnect interval in ms (500-60000)' }),
            timeoutMs: Schema.number().min(1000).max(60000).default(15000).description({ zh: 'OneBot API 调用超时(ms)：1000-60000', en: 'OneBot API call timeout in ms (1000-60000)' }),
            heartbeatTimeoutMs: Schema.number().min(5000).max(600000).default(60000).description({ zh: '心跳/静默超时(ms)：超过此时长没有任何事件就重连，5000-600000', en: 'Heartbeat/silence timeout in ms before reconnect (5000-600000)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'OneBot11 平台主人 ID', en: 'OneBot11 owner ids' }),
        }).collapse().default({ enabled: false, wsUrl: '', token: '', selfId: '', reconnectMs: 3000, timeoutMs: 15000, heartbeatTimeoutMs: 60000, owners: [] }),
        telegram: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 Telegram 适配器', en: 'Enable Telegram adapter' }),
            botToken: Schema.string().default('').description({ zh: 'Telegram Bot Token（必填）', en: 'Telegram bot token (required)' }),
            pollTimeoutSec: Schema.number().min(5).max(120).default(50).description({ zh: 'Telegram 长轮询挂起(秒)：5-120，默认 50', en: 'Telegram long-poll timeout seconds (5-120, default 50)' }),
            apiTimeoutMs: Schema.number().min(1000).max(120000).default(25000).description({ zh: 'Telegram 单次 API 超时(ms)：1000-120000，默认 25000', en: 'Telegram API timeout ms (1000-120000, default 25000)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Telegram 平台主人 ID', en: 'Telegram owner ids' }),
        }).collapse().default({ enabled: false, botToken: '', pollTimeoutSec: 50, apiTimeoutMs: 25000, owners: [] }),
        satori: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 Satori 适配器', en: 'Enable Satori adapter' }),
            wsUrl: Schema.string().default('').description({ zh: 'Satori WebSocket 地址', en: 'Satori WebSocket URL' }),
            token: Schema.string().default('').description({ zh: 'Satori access token（必填）', en: 'Satori access token (required)' }),
            pingIntervalMs: Schema.number().min(1000).max(120000).default(10000).description({ zh: 'Satori 心跳间隔(ms)：1000-120000，默认 10000', en: 'Satori ping interval ms (1000-120000, default 10000)' }),
            reconnectMs: Schema.number().min(500).max(60000).default(2000).description({ zh: 'Satori 断线重连(ms)：500-60000，默认 2000', en: 'Satori reconnect interval ms (500-60000, default 2000)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Satori 平台主人 ID', en: 'Satori owner ids' }),
            discord: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 Discord 适配器', en: 'Enable Discord adapter' }),
            botToken: Schema.string().default('').description({ zh: 'Discord Bot Token（必填）', en: 'Discord bot token (required)' }),
            reconnectMs: Schema.number().min(500).max(60000).default(3000).description({ zh: 'Discord 断线重连(ms)：500-60000', en: 'Discord reconnect interval ms (500-60000)' }),
            apiTimeoutMs: Schema.number().min(1000).max(120000).default(15000).description({ zh: 'Discord REST 超时(ms)：1000-120000', en: 'Discord REST timeout ms (1000-120000)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Discord 平台主人 ID', en: 'Discord owner ids' }),
        }).collapse().default({ enabled: false, botToken: '', reconnectMs: 3000, apiTimeoutMs: 15000, owners: [] }),
        matrix: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 Matrix 适配器', en: 'Enable Matrix adapter' }),
            homeserver: Schema.string().default('').description({ zh: 'Matrix homeserver 地址（如 https://matrix.org）', en: 'Matrix homeserver URL' }),
            accessToken: Schema.string().default('').description({ zh: 'Matrix access token（必填）', en: 'Matrix access token (required)' }),
            userId: Schema.string().default('').description({ zh: 'Matrix bot 用户 ID（如 @bot:example.org）', en: 'Matrix bot user id' }),
            syncTimeoutMs: Schema.number().min(0).max(60000).default(30000).description({ zh: 'Matrix sync 长轮询超时(ms)：0-60000', en: 'Matrix sync long-poll timeout ms (0-60000)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Matrix 平台主人 ID', en: 'Matrix owner ids' }),
        }).collapse().default({ enabled: false, homeserver: '', accessToken: '', userId: '', syncTimeoutMs: 30000, owners: [] }),
    }).collapse().default({ enabled: false, wsUrl: '', token: '', pingIntervalMs: 10000, reconnectMs: 2000, owners: [] }),
    }).collapse().default({ qq: { enabled: true, owners: [] }, onebot11: { enabled: false, wsUrl: '', token: '', selfId: '', reconnectMs: 3000, timeoutMs: 15000, heartbeatTimeoutMs: 60000, owners: [] }, telegram: { enabled: false, botToken: '', pollTimeoutSec: 50, apiTimeoutMs: 25000, owners: [] }, satori: { enabled: false, wsUrl: '', token: '', pingIntervalMs: 10000, reconnectMs: 2000, owners: [] }, discord: { enabled: false, botToken: '', reconnectMs: 3000, apiTimeoutMs: 15000, owners: [] }, matrix: { enabled: false, homeserver: '', accessToken: '', userId: '', syncTimeoutMs: 30000, owners: [] } }).description({ zh: '多平台配置（每个平台独立启停/凭据/主人）', en: 'Per-platform configuration' }),
    onebotWsUrl: Schema.string().default('').description({ zh: 'OneBot11 正向 WebSocket 地址（如 ws://127.0.0.1:3001）', en: 'OneBot11 forward WebSocket URL' }),
    onebotToken: Schema.string().default('').description({ zh: 'OneBot11 access_token（安全要求：必填，空 token 拒绝启动）', en: 'OneBot11 access token (required; empty refuses to start)' }),
    telegramBotToken: Schema.string().default('').description({ zh: 'Telegram Bot Token（BotFather 发放；必填，空则拒绝启动）', en: 'Telegram bot token (required)' }),
    satoriWsUrl: Schema.string().default('').description({ zh: 'Satori 协议 WebSocket 地址（如 ws://127.0.0.1:5140）', en: 'Satori protocol WebSocket URL' }),
    satoriToken: Schema.string().default('').description({ zh: 'Satori access token（必填，空 token 拒绝启动）', en: 'Satori access token (required)' }),
    discordBotToken: Schema.string().default('').description({ zh: 'Discord Bot Token（旧扁平键，兼容保留）', en: 'Discord bot token (legacy flat key)' }),
    matrixHomeserver: Schema.string().default('').description({ zh: 'Matrix homeserver 地址（旧扁平键，兼容保留）', en: 'Matrix homeserver URL (legacy flat key)' }),
    matrixAccessToken: Schema.string().default('').description({ zh: 'Matrix access token（旧扁平键，兼容保留）', en: 'Matrix access token (legacy flat key)' }),
    matrixUserId: Schema.string().default('').description({ zh: 'Matrix bot user id（旧扁平键，兼容保留）', en: 'Matrix bot user id (legacy flat key)' }),
    ownersByPlatform: Schema.object({
        qq: Schema.array(Schema.string()).default([]),
        onebot11: Schema.array(Schema.string()).default([]),
        telegram: Schema.array(Schema.string()).default([]),
        satori: Schema.array(Schema.string()).default([]),
    }).collapse().default({ qq: [], onebot11: [], telegram: [], satori: [] }).description({ zh: '按平台的主人名单（旧 ownerIds 视为 qq）', en: 'Owner IDs per platform (legacy ownerIds treated as qq)' }),
    provider: Schema.string().description({ zh: 'LLM provider name', en: 'LLM provider name' }),
    model: Schema.string().description({ zh: 'Model name', en: 'Model name' }),
    preset: Schema.string().default('qqbot').description({ zh: 'Agent preset id（默认 qqbot：插件内置的 QQ 机器人预设；留空用宿主默认 preset）', en: 'Agent preset id (default qqbot = the built-in QQ bot preset; empty = host default preset)' }),
    reasoningEffort: Schema.string().default('').description({ zh: '思考强度（reasoningEffort）：留空跟随模型默认；常见 low/medium/high，需模型与提供方支持', en: 'Reasoning effort: empty = model default; common values low/medium/high when the model supports them' }),
    cwd: Schema.string().description({ zh: 'Agent working directory (default ~/.dsh-qqbot/workspace)', en: 'Agent working directory (default ~/.dsh-qqbot/workspace)' }),
    dataRoot: Schema.string().description({ zh: '数据根目录覆盖（留空则用 <Bot根>/用户数据）；迁移到别的盘时用', en: 'Override the data root (default <BotRoot>/用户数据); use when moving data to another volume' }),
    /**
     * 群聊是否只回被 @ 的消息。
     *
     * ⚠ 自 replyGate 上线后，群聊的硬门控只认 replyGate（见
     * gateway/middleware-setup.js 的 effectiveRequireMention）：
     * replyGate=all 才放开全群，其余取值一律只放行「被 @ / 叫名字 / 免@窗口内」。
     * 本字段因此**不再单独控制门控**，只剩两个作用：
     *   ① 提问/审批卡片是否提示「需要 @」；
     *   ② 旧配置的语义兼容。
     * 保留且不删除的理由：改成由它放开全群是破坏性行为变更（会突然开始
     * 回全群消息），需要主人明确决策，这里只做说明。
     */
    requireMention: Schema.boolean().default(true).description({ zh: '（已被 replyGate 接管，仅影响提示文案）群聊是否只回被 @ 的消息', en: '(superseded by replyGate; affects help text only) Whether group replies require an @ mention' }),
    suppressRuntimeContext: Schema.boolean().default(true).description({ zh: '关闭 DSH 运行时上下文注入（省 token）', en: 'Disable DSH runtime context injection (saves tokens)' }),
    mentionReply: Schema.boolean().default(true).description({ zh: '被@时自动@回去', en: 'Mention the sender back when mentioned' }),
    quoteReply: Schema.boolean().default(true).description({ zh: '引用回敬：用户引用机器人消息或 @ 机器人的消息时，回复带引用（message_reference）', en: 'Quote-reply: attach message_reference when replying to a quoted/@ message' }),
    replyGate: Schema.string().default('smart')
      .pattern(/^(all|mention|smart)$/)
      .description({ zh: '回复判定：all=每条都回 / mention=只回被@的 / smart=模型自己判断（默认）', en: 'Reply gate: all = reply to everything / mention = only when @-mentioned / smart = model decides (default)' }),
    autoSessionTitle: Schema.boolean().default(true).description({ zh: '会话标题自动设为群名（关掉后由宿主/模型自行命名）', en: 'Auto-set session title to the group name (otherwise host/model decides)' }),
    groupPrompt: Schema.string().description({ zh: '群聊额外system prompt', en: 'Extra system prompt for group chats' }),
    directPrompt: Schema.string().description({ zh: '私聊额外system prompt', en: 'Extra system prompt for direct messages' }),
    replyFormat: Schema.union(['text', 'markdown']).default('text').description({ zh: '对话回复格式：text=纯文本（推荐，@与引用稳定）/ markdown=卡片样式', en: 'Reply format: text = plain (recommended; stable @ and quotes) / markdown = card style' }),
    /**
     * @ 标记格式。reply-style.js 读 config.atStyle，但 schema 里一直没有这个键 ——
     * 配置里手写 legacy 会被 schema 丢弃（保留未知键取决于宿主实现，不可依赖），
     * 等于「写在 patch 里也不保证生效」。补声明后 legacy 才真的可切换。
     */
    atStyle: Schema.union(['new', 'legacy']).default('new').description({ zh: '@ 标记格式：new=<qqbot-at-user> 官方新格式 / legacy=<@openid> 旧格式（老客户端不显示 @ 时切）', en: 'Mention format: new = <qqbot-at-user> (official) / legacy = <@openid> (switch if old clients hide @)' }),
    messageSplit: Schema.boolean().default(true).description({ zh: '按换行把回复切成多条短消息（像真人聊天）；关闭则整段一次发出', en: 'Split replies into short messages by line breaks; disable to send one message' }),
    /**
     * 上限必须是 4，不能是 5：发送层 splitOf() 把 messageSplitMax 压到
     * 最多 4 条（平台被动回复上限 5 次，留 1 次余量给后续主动发送）。
     * schema 若允许 5，面板存 5 而实际发 4 ——「保存了不生效」。
     */
    messageSplitMax: Schema.number().min(1).max(4).default(4).description({ zh: '一次回复最多切几条（1-4；平台被动回复共 5 次，留 1 次余量）', en: 'Max chunks per reply (1-4; platform allows 5 passive replies, keep 1 spare)' }),
    /**
     * 上限必须是 3500：这是平台单条消息的硬上限（超限报 40054007），
     * 发送层 send-out.js 的 splitOf() 会把更大的值静默压回 3500。
     * schema 若允许更大，就是「面板存 4500、实际发 3500」的静默降级。
     */
    textChunkBytes: Schema.number().min(100).max(3500).default(3500).description({ zh: '单条消息 UTF-8 字节上限（100-3500；平台硬上限 3500，中文 1 字≈3 字节）', en: 'Max UTF-8 bytes per message (100-3500; platform cap 3500, 1 CJK char ≈ 3 bytes)' }),
    /**
     * 兼容旧配置名：send-out.js 只在 textChunkBytes 缺失/非法时才用它
     * （且按「字符 × 3」估字节后仍压回 3500）。面板不暴露，避免两个长度键互相打脸。
     */
    textChunkLimit: Schema.number().min(100).max(8000).default(4500).description({ zh: '（已废弃，用 textChunkBytes）单条消息最大字符数；仅 textChunkBytes 缺失时兜底', en: '(deprecated, use textChunkBytes) Max characters per message; fallback only' }),
    streaming: Schema.boolean().default(true).description({ zh: '是否启用流式输出（群聊始终不启用）', en: 'Enable streaming output (group chats are always non-streaming)' }),
    sessionIdleTimeout: Schema.number().min(0).max(24 * 3600 * 1000).default(30 * 60 * 1000).description({ zh: '会话闲置超时(ms)，<=0 不回收', en: 'Idle session timeout in ms (<=0 disables eviction)' }),
    maxQueue: Schema.number().min(1).max(1000).default(20).description({ zh: '并发队列最大长度', en: 'Max concurrent queue length' }),
    messageHandlingMode: Schema.union(MESSAGE_HANDLING_MODES).default('queue')
        .description({ zh: '消息处理方式：排队=当前任务结束后处理新消息，插话=新消息补充到当前任务', en: 'Message handling: queue = handle new messages after the current turn, interrupt = append to the current turn' }),
    processingTimeoutMs: Schema.number().min(10_000).max(24 * 3600 * 1000).default(30 * 60 * 1000).description({ zh: '处理超时(ms)，超时中断当前 turn（最小 10 秒）；要完全不超时，把 messageHandlingMode 设为 interrupt（该模式不挂并发守卫）', en: 'Processing timeout in ms; aborts the current turn (min 10s). To disable entirely, use messageHandlingMode=interrupt (no concurrency guard)' }),
    askTimeoutMs: Schema.number().min(10_000).max(3600 * 1000).default(5 * 60 * 1000).description({ zh: '待答问题超时(ms)，超时自动拒绝并提示', en: 'Pending-question timeout in ms; auto-declines with a notice' }),
    historyLimit: Schema.number().min(0).max(200).default(10).description({ zh: '群历史缓冲条数', en: 'Group history buffer size' }),
    access: AccessControlSchema.collapse().default({
        c2cMode: 'open',
        c2cAllow: [],
        groupMode: 'open',
        groupAllow: [],
    }).description({ zh: '访问控制', en: 'Access control' }),
    showToolResults: Schema.boolean().default(false).description({ zh: '是否展示工具调用成功结果（错误始终展示）', en: 'Show successful tool results (errors are always shown)' }),
    debug: Schema.boolean().default(false).description({ zh: '调试日志：打印收到的消息与访问拦截原因，排查问题时临时打开', en: 'Debug logs: print inbound messages and access denials (enable temporarily)' }),
    media: Schema.object({
        enabled: Schema.boolean().default(true).description({ zh: '是否启用富媒体理解（图片/视频下载 + 工具分析）', en: 'Enable rich-media understanding (download images/videos + tool analysis)' }),
        maxMB: Schema.number().min(1).max(2000).default(200).description({ zh: '富媒体下载大小上限(MB)', en: 'Rich-media download size cap (MB)' }),
        ttlHours: Schema.number().min(0).max(24 * 365).default(24).description({ zh: '富媒体存活时长(小时)，0=永不过期', en: 'Rich-media retention in hours (0 = never expire)' }),
        downloadTimeoutMs: Schema.number().min(10000).max(600000).default(120000).description({ zh: '单个附件下载超时(ms)：10000-600000，默认 120000', en: 'Per-attachment download timeout in ms (10000-600000, default 120000)' }),
        downloadConcurrency: Schema.number().min(1).max(4).default(2).description({ zh: '附件并发下载数：1-4，默认 2（手机带宽有限，别调太高）', en: 'Concurrent attachment downloads (1-4, default 2)' }),
        cleanupIntervalMin: Schema.number().min(15).max(1440).default(60).description({ zh: '过期附件清理间隔(分钟)：15-1440，默认 60', en: 'Interval between expired-media cleanups in minutes (15-1440, default 60)' }),
    }).collapse().default({
        enabled: true,
        maxMB: 200,
        ttlHours: 24,
        downloadTimeoutMs: 120000,
        downloadConcurrency: 2,
        cleanupIntervalMin: 60,
    }).description({ zh: '富媒体理解配置', en: 'Rich-media understanding config' }),
    /** 图像生成（OpenAI 兼容 images/generations；默认关闭，需显式配置） */
    imageGen: Schema.object({
        enabled: Schema.boolean().default(false).description({ zh: '是否启用图像生成（需填 baseUrl/apiKey/model）', en: 'Enable image generation (needs baseUrl/apiKey/model)' }),
        baseUrl: Schema.string().default('').description({ zh: '图像 API 地址（OpenAI 兼容，如 https://api.openai.com/v1）', en: 'Image API base URL (OpenAI compatible)' }),
        apiKey: Schema.string().default('').description({ zh: '图像 API Key（只在服务端使用，不回显）', en: 'Image API key (server-side only, never echoed)' }),
        model: Schema.string().default('').description({ zh: '图像模型 id（如 gpt-image-1）', en: 'Image model id' }),
        size: Schema.string().default('1024x1024').description({ zh: '生成尺寸（如 1024x1024 / 512x512）', en: 'Image size' }),
        timeoutMs: Schema.number().min(5000).max(300000).default(60000).description({ zh: '生成超时(ms)：5000-300000，默认 60000', en: 'Generation timeout ms (5000-300000)' }),
        maxPerDay: Schema.number().min(0).max(100).default(10).description({ zh: '每群每天生成次数上限（0 = 不限制）', en: 'Daily generation cap per group (0 = unlimited)' }),
    }).collapse().default({ enabled: false, baseUrl: '', apiKey: '', model: '', size: '1024x1024', timeoutMs: 60000, maxPerDay: 10 }).description({ zh: '图像生成', en: 'Image generation' }),
    vision: Schema.object({
        enabled: Schema.boolean().default(true).description({ zh: '是否启用视觉理解（支持图片输入的模型直接看图；/识屏 也用它）', en: 'Enable vision understanding (image-capable models read images directly; also used by OCR)' }),
        provider: Schema.string().default('').description({ zh: '视觉模型 provider（dsh 注册的 llm adapter，如 pi-ai）', en: 'Vision provider (registered DSH LLM adapter, e.g. pi-ai)' }),
        model: Schema.string().default('').description({ zh: '视觉模型 id（如 qwen-vl-max）', en: 'Vision model id (e.g. qwen-vl-max)' }),
        defaultPrompt: Schema.string().default('Describe this image in detail.').description({ zh: '默认描述 prompt', en: 'Default description prompt' }),
        maxBytes: Schema.number().default(10 * 1024 * 1024).description({ zh: '图片字节上限', en: 'Max image bytes' }),
        maxTokens: Schema.number().default(1024).description({ zh: '输出 token 上限', en: 'Max output tokens' }),
        /** 视觉调用超时（毫秒）：与宿主回合 signal 合流，任一触发即中止（实现见 media/vision-tool.js composeVisionSignal）。 */
        timeoutMs: Schema.number().default(120000).description({ zh: '视觉调用超时(ms)；与宿主回合超时取先到者', en: 'Vision call timeout in ms (whichever of this and the host turn timeout fires first)' }),
    }).collapse().default({
        enabled: true,
        provider: '',
        model: '',
        defaultPrompt: 'Describe this image in detail.',
        maxBytes: 10 * 1024 * 1024,
        maxTokens: 1024,
        timeoutMs: 120000,
    }).description({ zh: '视觉理解配置', en: 'Vision understanding config' }),
    sendFile: Schema.object({
        restrictPaths: Schema.boolean().default(true).description({ zh: '是否启用路径白名单（默认 true，仅允许 media + cwd + extraRoots）', en: 'Enable path allowlist (default true; only media + cwd + extraRoots)' }),
        extraRoots: Schema.array(Schema.string()).default([]).description({ zh: '额外允许访问的根目录', en: 'Additional allowed root directories' }),
        sendPresentedFiles: Schema.boolean().default(true).description({ zh: '是否将 present 声明的交付文件发送到当前会话', en: 'Send files declared by present to the current conversation' }),
        maxFiles: Schema.number().default(4).description({ zh: '单轮最多投递的交付文件数', en: 'Max delivered files per turn' }),
    }).collapse().default({
        restrictPaths: true,
        extraRoots: [],
        sendPresentedFiles: true,
        maxFiles: 4,
    }).description({ zh: '附件发送配置', en: 'Attachment sending config' }),

    /** 数据备份上限（面板「导出备份」与 /备份 命令共用） */
    backup: Schema.object({
        maxFiles: Schema.number().min(500).max(100000).default(5000).description({ zh: '备份最多文件数：500-100000，默认 5000', en: 'Max files in a backup (500-100000, default 5000)' }),
        maxTotalMB: Schema.number().min(8).max(2048).default(64).description({ zh: '备份总量上限(MB)：8-2048，默认 64', en: 'Max total backup size in MB (8-2048, default 64)' }),
        maxFileMB: Schema.number().min(1).max(512).default(8).description({ zh: '备份单文件上限(MB)：1-512，默认 8', en: 'Max single file size in a backup in MB (1-512, default 8)' }),
    }).collapse().default({
        maxFiles: 5000,
        maxTotalMB: 64,
        maxFileMB: 8,
    }).description({ zh: '数据备份上限', en: 'Data backup limits' }),

    /** 入站去重（平台重投保护） */
    dedup: Schema.object({
        ttlMin: Schema.number().min(1).max(120).default(10).description({ zh: '去重窗口(分钟)：1-120，默认 10；平台重投窗口更长时调大', en: 'Dedup TTL in minutes (1-120, default 10)' }),
        maxEntries: Schema.number().min(200).max(20000).default(2000).description({ zh: '去重表最大条数：200-20000，默认 2000', en: 'Max dedup entries (200-20000, default 2000)' }),
    }).collapse().default({
        ttlMin: 10,
        maxEntries: 2000,
    }).description({ zh: '入站去重配置', en: 'Inbound dedup config' }),

    /** 出站队列（离线积压/重试） */
    outbox: Schema.object({
        maxItems: Schema.number().min(20).max(2000).default(200).description({ zh: '离线出站队列上限：20-2000，默认 200；超限丢最老', en: 'Max outbox items (20-2000, default 200)' }),
        maxAttempts: Schema.number().min(1).max(10).default(5).description({ zh: '单条最多重试次数：1-10，默认 5', en: 'Max send attempts per item (1-10, default 5)' }),
    }).collapse().default({
        maxItems: 200,
        maxAttempts: 5,
    }).description({ zh: '出站队列配置', en: 'Outbound queue config' }),

    /** 出站发送节奏（限流 / 分条 / 频控重试） */
    send: Schema.object({
        ratePerSec: Schema.number().min(1).max(20).default(5).description({ zh: '全局发送速率(条/秒)：1-20，默认 5；调低可减少 40034100', en: 'Global send rate per second (1-20, default 5)' }),
        burst: Schema.number().min(1).max(30).default(10).description({ zh: '突发额度：1-30，默认 10', en: 'Token bucket burst (1-30, default 10)' }),
        chunkGapMs: Schema.number().min(100).max(2000).default(300).description({ zh: '分条间隔(ms)：100-2000，默认 300', en: 'Delay between split messages in ms (100-2000, default 300)' }),
        rateLimitRetryDelaysMs: Schema.array(Schema.number().min(100).max(30000)).default([700, 2000]).description({ zh: '频控重试退避(ms，最多 5 段)：默认 [700,2000]', en: 'Rate-limit retry delays in ms (max 5, default [700,2000])' }),
    }).collapse().default({
        ratePerSec: 5,
        burst: 10,
        chunkGapMs: 300,
        rateLimitRetryDelaysMs: [700, 2000],
    }).description({ zh: '出站发送节奏', en: 'Outbound send pacing' }),

    /** 诊断日志轮转（排查用） */
    diag: Schema.object({
        maxKB: Schema.number().min(64).max(4096).default(256).description({ zh: '诊断日志轮转阈值(KB)：64-4096，默认 256', en: 'Diag log rotation threshold in KB (64-4096, default 256)' }),
        keepLines: Schema.number().min(50).max(5000).default(200).description({ zh: '轮转后保留行数：50-5000，默认 200', en: 'Lines kept after rotation (50-5000, default 200)' }),
    }).collapse().default({
        maxKB: 256,
        keepLines: 200,
    }).description({ zh: '诊断日志轮转', en: 'Diagnostic log rotation' }),

    /** 共享知识库（4.0：QQ 与 DSH 面板共用；自动扫描工作区资料） */
    knowledge: Schema.object({
        autoScan: Schema.boolean().default(true).description({ zh: '启动时自动扫描工作区资料进共享库（场景/事件库/人格/旧事实库/项目资料/图库索引）', en: 'Auto-scan workspace materials into the shared library on startup' }),
        embeddingEnabled: Schema.boolean().default(false).description({ zh: '是否启用语义检索（embedding；需填 baseUrl/model）', en: 'Enable semantic retrieval via embeddings (needs baseUrl/model)' }),
        embeddingBaseUrl: Schema.string().default('').description({ zh: 'Embedding API 地址（OpenAI 兼容，如 https://api.openai.com/v1）', en: 'Embedding API base URL (OpenAI compatible)' }),
        embeddingApiKey: Schema.string().default('').description({ zh: 'Embedding API Key（只在服务端使用，不回显）', en: 'Embedding API key (server-side only, never echoed)' }),
        embeddingModel: Schema.string().default('').description({ zh: 'Embedding 模型 id（如 text-embedding-3-small）', en: 'Embedding model id' }),
        embeddingTimeoutMs: Schema.number().min(5000).max(120000).default(20000).description({ zh: 'Embedding 调用超时(ms)：5000-120000，默认 20000', en: 'Embedding call timeout ms (5000-120000, default 20000)' }),
    }).collapse().default({ autoScan: true, embeddingEnabled: false, embeddingBaseUrl: '', embeddingApiKey: '', embeddingModel: '', embeddingTimeoutMs: 20000 }).description({ zh: '共享知识库', en: 'Shared knowledge library' }),

    /** 结构化日志（4.0：logs/bnn-日期.log + logs/error-日期.log） */
    logging: Schema.object({
        keepDays: Schema.number().min(1).max(90).default(7).description({ zh: '结构化日志保留天数：1-90，默认 7', en: 'Structured log retention in days (1-90, default 7)' }),
    }).collapse().default({ keepDays: 7 }).description({ zh: '结构化日志', en: 'Structured logging' }),

    /** 最近消息媒体回看（先发图再问「这是什么」） */
    recentMedia: Schema.object({
        windowSec: Schema.number().min(30).max(600).default(120).description({ zh: '回看窗口(秒)：30-600，默认 120', en: 'Recent media lookback window in seconds (30-600, default 120)' }),
        maxImages: Schema.number().min(1).max(6).default(3).description({ zh: '最多回看图片数：1-6，默认 3', en: 'Max recent images to look back (1-6, default 3)' }),
    }).collapse().default({
        windowSec: 120,
        maxImages: 3,
    }).description({ zh: '最近媒体回看', en: 'Recent media lookback' }),

    /** 新人入群欢迎 */
    newcomer: Schema.object({
        gapMin: Schema.number().min(1).max(120).default(10).description({ zh: '同群两次欢迎最小间隔(分钟)：1-120，默认 10', en: 'Min interval between welcomes in a group, minutes (1-120, default 10)' }),
        dailyCap: Schema.number().min(0).max(20).default(5).description({ zh: '每群每天欢迎上限：0-20，0 = 关闭欢迎，默认 5', en: 'Daily welcome cap per group (0-20, 0 = off, default 5)' }),
    }).collapse().default({
        gapMin: 10,
        dailyCap: 5,
    }).description({ zh: '新人欢迎', en: 'Newcomer welcome' }),

    /** 主人配对码 */
    pairing: Schema.object({
        codeTtlMin: Schema.number().min(1).max(60).default(10).description({ zh: '配对码有效期(分钟)：1-60，默认 10', en: 'Pairing code TTL in minutes (1-60, default 10)' }),
        maxPending: Schema.number().min(1).max(50).default(20).description({ zh: '同时挂起的配对码上限：1-50，默认 20', en: 'Max pending pairing codes (1-50, default 20)' }),
    }).collapse().default({
        codeTtlMin: 10,
        maxPending: 20,
    }).description({ zh: '主人配对码', en: 'Owner pairing codes' }),

    /** 生成类 LLM 调用默认值（日记/群史/回忆录/小传等） */
    llm: Schema.object({
        timeoutMs: Schema.number().min(5000).max(180000).default(20000).description({ zh: '生成调用默认超时(ms)：5000-180000，默认 20000', en: 'Default LLM call timeout in ms (5000-180000, default 20000)' }),
        maxTokens: Schema.number().min(128).max(8192).default(800).description({ zh: '生成默认 maxTokens：128-8192，默认 800；推理模型会先吃 reasoning 预算', en: 'Default maxTokens (128-8192, default 800)' }),
        retries: Schema.number().min(0).max(3).default(1).description({ zh: '瞬时网络失败重试次数：0-3，默认 1', en: 'Retries for transient network failures (0-3, default 1)' }),
    }).collapse().default({
        timeoutMs: 20000,
        maxTokens: 800,
        retries: 1,
    }).description({ zh: '生成调用默认值', en: 'LLM generation defaults' }),

    /** QQ 官方网关启动重试 */
    qq: Schema.object({
        startRetrySecs: Schema.array(Schema.number().min(1).max(300)).default([5, 15, 30]).description({ zh: '启动失败重试间隔(秒，最多 5 段)：默认 [5,15,30]', en: 'Start retry delays in seconds (max 5, default [5,15,30])' }),
    }).collapse().default({ startRetrySecs: [5, 15, 30] }).description({ zh: 'QQ 网关启动重试', en: 'QQ gateway start retry' }),

    /** OneBot 一键接入探测端口 */
    onebot: Schema.object({
        scanPorts: Schema.array(Schema.number().min(1).max(65535)).default([3001, 6700, 6701, 8080, 8081, 3000, 18080, 2536]).description({ zh: '一键探测端口（最多 12 个）：默认常见 8 端口', en: 'OneBot scan ports (max 12, default 8 common ports)' }),
    }).collapse().default({ scanPorts: [3001, 6700, 6701, 8080, 8081, 3000, 18080, 2536] }).description({ zh: 'OneBot 探测端口', en: 'OneBot scan ports' }),
    /** 免 @ 追问窗口：@ 一次后，同群同人可以接着聊几句不用再 @ */
    followupEnabled: Schema.boolean()
      .default(true)
      .description({ zh: '免@追问窗口：@ 一次后，同一个群里的同一个人可以接着发几句不用再 @', en: 'Follow-up window: after one @, the same person in the same group can continue without mentioning again' }),
    followupWindowMin: Schema.number()
      .min(1)
      .max(60)
      .default(5)
      .description({ zh: '免@窗口有效分钟数', en: 'Follow-up window length in minutes' }),
    followupMaxTurns: Schema.number()
      .min(0)
      .max(20)
      .default(2)
      .description({ zh: '免@窗口内最多免@几条（0 = 关闭窗口）', en: 'Max messages inside the follow-up window (0 = disable window)' }),

    /** 免@窗口的收尾话术：命中即关窗，避免一直免 @ */
    followupClosingHints: Schema.array(Schema.string()).default(['先去忙', '先这样', '回头聊', '不聊了', '拜拜', '晚安']).description({ zh: '收尾话术（最多 20 条，每条 ≤20 字）：窗口内她说了这些就关窗', en: 'Closing hints that close the follow-up window (max 20, each <=20 chars)' }),
    personaCompactAfter: Schema.number()
      .min(0)
      .max(1000)
      .default(0)
      .description({ zh: '超过这么多条消息后，人格注入改用压缩版（0 = 始终用完整卡，建议 30）', en: 'Switch persona injection to the compact card after this many messages (0 = always full, 30 recommended)' }),
    proactiveDelivery: Schema.object({
        externalTurns: Schema.union(['off', 'c2c', 'all']).default('c2c')
            .description({ zh: '非 QQ 输入（如桌面续聊）的回合是否推送到 QQ：off=不推送，c2c=仅私聊，all=私聊和群聊', en: 'Whether non-QQ turns are pushed to QQ: off / c2c only / all' }),
    }).collapse().default({
        externalTurns: 'c2c',
    }).description({ zh: '主动推送策略（定时任务等服务回合始终推送）', en: 'Proactive push policy (service turns such as scheduled tasks are always pushed)' }),
});
//# sourceMappingURL=config.js.map