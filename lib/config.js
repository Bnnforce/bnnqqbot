/**
 * dsh-im-qqbot 插件配置 Schema
 */
import Schema from '@deepseek-ai/schemastery';
import { MESSAGE_HANDLING_MODES } from "./shared/message-handling-mode.js";
/** 访问控制子 Schema（独立导出：config 路由的服务端校验复用） */
export const AccessControlSchema = Schema.object({
    c2cMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description('C2C访问模式（默认开放）'),
    commandMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description('斜杠命令模式（所有人／白名单／关闭）'),
    c2cAllow: Schema.array(Schema.string()).default([]).description('C2C白名单（QQ OpenID）'),
    groupMode: Schema.union(['open', 'allowlist', 'disabled']).default('open').description('群聊访问模式（默认开放：群自带进群门槛 + @bot 触发）'),
    groupAllow: Schema.array(Schema.string()).default([]).description('群聊白名单（群 OpenID）'),
});
export const ConfigSchema = Schema.object({
    /** 主人 OpenID：权限判定的唯一依据（/黑话加 等主人命令、面板敏感操作） */
    ownerIds: Schema.array(Schema.string()).default([]).description('主人 OpenID 列表（逗号分隔或数组）；主人可用管理类命令'),
    /** 模块系统：是否启用（关掉后所有模块命令/工具不加载） */
    toolsRead: Schema.boolean().default(true).description('注册只读工具（read_* / list_data / qqbot_group_info 等）'),
    toolsWrite: Schema.boolean().default(true).description('注册写工具（write_* / data_* / qqbot_recall / qqbot_mute）'),
    toolsPlay: Schema.boolean().default(true).description('注册玩法工具（play_* / checkin_status）'),
    modulesEnabled: Schema.boolean().default(true).description('是否启用模块系统'),
    /** 模块系统：新模块默认是否启用（安全默认关，装完要显式开） */
    modulesDefaultEnabled: Schema.boolean().default(false).description('新装的模块默认是否启用'),
    /** 模块系统：插件自带的模块是否自动装到 Bot/modules */
    modulesAutoInstall: Schema.boolean().default(true).description('首次启动时把插件自带模块复制到 Bot/modules（目标已存在则不覆盖）'),
    appId: Schema.string().default('').description('QQ 机器人 AppID'),
    appSecret: Schema.string().default('').description('QQ 机器人 AppSecret'),
    provider: Schema.string().description('LLM provider name'),
    model: Schema.string().description('Model name'),
    preset: Schema.string().description('Agent preset id'),
    cwd: Schema.string().description('Agent working directory (default ~/.dsh-qqbot/workspace)'),
    dataRoot: Schema.string().description('数据根目录覆盖（留空则用 <Bot根>/用户数据）；迁移到别的盘时用'),
    requireMention: Schema.boolean().default(true).description('群聊是否需要@bot触发（默认 true：只回被 @ / 叫名字 / 追问窗口内的消息；群聊全量放开用 replyGate=all）'),
    suppressRuntimeContext: Schema.boolean().default(true).description('关闭 DSH 运行时上下文注入（省 token）'),
    mentionReply: Schema.boolean().default(true).description('被@时自动@回去'),
    replyGate: Schema.string().default('smart')
      .description('回复判定：all=每条都回 / mention=只回被@的 / smart=模型自己判断（默认）'),
    autoSessionTitle: Schema.boolean().default(true).description('会话标题自动设为群名'),
    groupPrompt: Schema.string().description('群聊额外system prompt'),
    directPrompt: Schema.string().description('私聊额外system prompt'),
    replyFormat: Schema.union(['text', 'markdown']).default('text').description('对话回复格式：text=纯文本（推荐，@与引用稳定）/ markdown=卡片样式'),
    messageSplit: Schema.boolean().default(true).description('按换行把回复切成多条短消息（像真人聊天）'),
    messageSplitMax: Schema.number().default(4).description('一次回复最多切几条（群聊被动回复上限 5 次）'),
    textChunkBytes: Schema.number().default(3500).description('单条消息 UTF-8 字节上限（超限平台报 40054007；中文 1 字≈3 字节）'),
    /** 兼容旧配置名：读不到 textChunkBytes 时用这个 */
    textChunkLimit: Schema.number().default(4500).description('（已废弃，用 textChunkBytes）单条消息最大字符数；保留官方默认值仅为 schema 兼容'),
    streaming: Schema.boolean().default(true).description('是否启用流式输出（群聊始终不启用）'),
    sessionIdleTimeout: Schema.number().default(30 * 60 * 1000).description('会话闲置超时(ms)，<=0 不回收'),
    maxQueue: Schema.number().default(20).description('并发队列最大长度'),
    messageHandlingMode: Schema.union(MESSAGE_HANDLING_MODES).default('queue')
        .description('消息处理方式：排队=当前任务结束后处理新消息，插话=新消息补充到当前任务'),
    processingTimeoutMs: Schema.number().default(30 * 60 * 1000).description('处理超时(ms)，超时中断当前 turn；<=0 不超时'),
    askTimeoutMs: Schema.number().default(5 * 60 * 1000).description('待答问题超时(ms)，超时自动拒绝并提示'),
    historyLimit: Schema.number().default(10).description('群历史缓冲条数'),
    access: AccessControlSchema.default({
        c2cMode: 'open',
        c2cAllow: [],
        groupMode: 'open',
        groupAllow: [],
    }).description('访问控制'),
    showToolResults: Schema.boolean().default(false).description('是否展示工具调用成功结果（错误始终展示）'),
    debug: Schema.boolean().default(false),
    media: Schema.object({
        enabled: Schema.boolean().default(true).description('是否启用富媒体理解（图片/视频下载 + 工具分析）'),
        maxMB: Schema.number().default(200).description('富媒体下载大小上限(MB)'),
        ttlHours: Schema.number().default(24).description('富媒体存活时长(小时)，0=永不过期'),
    }).default({
        enabled: true,
        maxMB: 200,
        ttlHours: 24,
    }).description('富媒体理解配置'),
    vision: Schema.object({
        enabled: Schema.boolean().default(false).description('是否启用视觉理解（qqbot_describe_image 工具）'),
        provider: Schema.string().default('').description('视觉模型 provider（dsh 注册的 llm adapter，如 pi-ai）'),
        model: Schema.string().default('').description('视觉模型 id（如 qwen-vl-max）'),
        defaultPrompt: Schema.string().default('Describe this image in detail.').description('默认描述 prompt'),
        maxBytes: Schema.number().default(10 * 1024 * 1024).description('图片字节上限'),
        maxTokens: Schema.number().default(1024).description('输出 token 上限'),
        timeoutMs: Schema.number().default(120000).description('视觉调用超时(ms)'),
    }).default({
        enabled: false,
        provider: '',
        model: '',
        defaultPrompt: 'Describe this image in detail.',
        maxBytes: 10 * 1024 * 1024,
        maxTokens: 1024,
        timeoutMs: 120000,
    }).description('视觉理解配置'),
    sendFile: Schema.object({
        restrictPaths: Schema.boolean().default(true).description('是否启用路径白名单（默认 true，仅允许 media + cwd + extraRoots）'),
        extraRoots: Schema.array(Schema.string()).default([]).description('额外允许访问的根目录'),
        sendPresentedFiles: Schema.boolean().default(true).description('是否将 present 声明的交付文件发送到当前会话'),
        maxFiles: Schema.number().default(4).description('单轮最多投递的交付文件数'),
    }).default({
        restrictPaths: true,
        extraRoots: [],
        sendPresentedFiles: true,
        maxFiles: 4,
    }).description('附件发送配置'),
    /** 免 @ 追问窗口：@ 一次后，同群同人可以接着聊几句不用再 @ */
    followupEnabled: Schema.boolean()
      .default(true)
      .description('免@追问窗口：@ 一次后，同一个群里的同一个人可以接着发几句不用再 @'),
    followupWindowMin: Schema.number()
      .min(1)
      .max(60)
      .default(5)
      .description('免@窗口有效分钟数'),
    followupMaxTurns: Schema.number()
      .min(0)
      .max(20)
      .default(2)
      .description('免@窗口内最多免@几条（0 = 关闭窗口）'),
    personaCompactAfter: Schema.number()
      .min(0)
      .max(1000)
      .default(0)
      .description('超过这么多条消息后，人格注入改用压缩版（0 = 始终用完整卡，建议 30）'),
    proactiveDelivery: Schema.object({
        externalTurns: Schema.union(['off', 'c2c', 'all']).default('c2c')
            .description('非 QQ 输入（如桌面续聊）的回合是否推送到 QQ：off=不推送，c2c=仅私聊，all=私聊和群聊'),
    }).default({
        externalTurns: 'c2c',
    }).description('主动推送策略（定时任务等服务回合始终推送）'),
});
//# sourceMappingURL=config.js.map