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
    platform: Schema.union(['qq', 'onebot11', 'telegram', 'satori', 'none']).default('qq').description({ zh: '旧版单平台选择（兼容保留）：qq / onebot11 / telegram / satori / none', en: 'Legacy single-platform selector (compat): qq / onebot11 / telegram / satori / none' }),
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
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Telegram 平台主人 ID', en: 'Telegram owner ids' }),
        }).collapse().default({ enabled: false, botToken: '', owners: [] }),
        satori: Schema.object({
            enabled: Schema.boolean().default(false).description({ zh: '启用 Satori 适配器', en: 'Enable Satori adapter' }),
            wsUrl: Schema.string().default('').description({ zh: 'Satori WebSocket 地址', en: 'Satori WebSocket URL' }),
            token: Schema.string().default('').description({ zh: 'Satori access token（必填）', en: 'Satori access token (required)' }),
            owners: Schema.array(Schema.string()).default([]).description({ zh: 'Satori 平台主人 ID', en: 'Satori owner ids' }),
        }).collapse().default({ enabled: false, wsUrl: '', token: '', owners: [] }),
    }).collapse().default({ qq: { enabled: true, owners: [] }, onebot11: { enabled: false, wsUrl: '', token: '', selfId: '', reconnectMs: 3000, timeoutMs: 15000, heartbeatTimeoutMs: 60000, owners: [] }, telegram: { enabled: false, botToken: '', owners: [] }, satori: { enabled: false, wsUrl: '', token: '', owners: [] } }).description({ zh: '多平台配置（每个平台独立启停/凭据/主人）', en: 'Per-platform configuration' }),
    onebotWsUrl: Schema.string().default('').description({ zh: 'OneBot11 正向 WebSocket 地址（如 ws://127.0.0.1:3001）', en: 'OneBot11 forward WebSocket URL' }),
    onebotToken: Schema.string().default('').description({ zh: 'OneBot11 access_token（安全要求：必填，空 token 拒绝启动）', en: 'OneBot11 access token (required; empty refuses to start)' }),
    telegramBotToken: Schema.string().default('').description({ zh: 'Telegram Bot Token（BotFather 发放；必填，空则拒绝启动）', en: 'Telegram bot token (required)' }),
    satoriWsUrl: Schema.string().default('').description({ zh: 'Satori 协议 WebSocket 地址（如 ws://127.0.0.1:5140）', en: 'Satori protocol WebSocket URL' }),
    satoriToken: Schema.string().default('').description({ zh: 'Satori access token（必填，空 token 拒绝启动）', en: 'Satori access token (required)' }),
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
    processingTimeoutMs: Schema.number().min(10_000).max(24 * 3600 * 1000).default(30 * 60 * 1000).description({ zh: '处理超时(ms)，超时中断当前 turn；<=0 不超时', en: 'Processing timeout in ms; aborts the current turn (<=0 = no timeout)' }),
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
    }).collapse().default({
        enabled: true,
        maxMB: 200,
        ttlHours: 24,
    }).description({ zh: '富媒体理解配置', en: 'Rich-media understanding config' }),
    vision: Schema.object({
        enabled: Schema.boolean().default(false).description({ zh: '是否启用视觉理解（qqbot_describe_image 工具）', en: 'Enable vision understanding (qqbot_describe_image tool)' }),
        provider: Schema.string().default('').description({ zh: '视觉模型 provider（dsh 注册的 llm adapter，如 pi-ai）', en: 'Vision provider (registered DSH LLM adapter, e.g. pi-ai)' }),
        model: Schema.string().default('').description({ zh: '视觉模型 id（如 qwen-vl-max）', en: 'Vision model id (e.g. qwen-vl-max)' }),
        defaultPrompt: Schema.string().default('Describe this image in detail.').description({ zh: '默认描述 prompt', en: 'Default description prompt' }),
        maxBytes: Schema.number().default(10 * 1024 * 1024).description({ zh: '图片字节上限', en: 'Max image bytes' }),
        maxTokens: Schema.number().default(1024).description({ zh: '输出 token 上限', en: 'Max output tokens' }),
        /** 视觉调用超时（毫秒）：与宿主回合 signal 合流，任一触发即中止（实现见 media/vision-tool.js composeVisionSignal）。 */
        timeoutMs: Schema.number().default(120000).description({ zh: '视觉调用超时(ms)；与宿主回合超时取先到者', en: 'Vision call timeout in ms (whichever of this and the host turn timeout fires first)' }),
    }).collapse().default({
        enabled: false,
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