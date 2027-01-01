import { isAbsolute } from 'node:path';
import { rpcFailure, rpcOk } from "../rpc-carrier.js";
import { diag } from "../transport/diag.js";
import { updateProfileConfig, readProfileAccessSnapshot, readProfileConfigValues, AccessConfigConflict, } from "../setup/persist.js";
import { getProfileDir } from "../shared/index.js";
import { CONFIG_METHODS, RPC_ERROR_CODES } from "../shared/rpc-protocol.js";
import { describeConfigSchema } from "../config-meta.js";
import { MESSAGE_HANDLING_MODES } from "../shared/message-handling-mode.js";
import { normalizeOwnerPolicy } from "../shared/owner-policy.js";
import { PLATFORM_IDS, resolvePlatforms, platformWireConfig } from "../platform/settings.js";
import { isClaudeModel, CLAUDE_BLOCK_MESSAGE } from "../model/claude-guard.js";
/**
 * 设置页可编辑的配置键（白名单：只收「主人真会调 + 代码里确有读取点」的字段）。
 *
 * 准入标准（缺一不可）：
 *   ① 代码里存在实际读取点（不是只出现在 schema 里）；
 *   ② 保存后行为真的会变（不存在「存进去但下游静默压回」的情况）；
 *   ③ 主人能凭常识填写，不需要了解内部实现。
 *
 * 刻意不暴露的字段与理由：
 *   · appId / appSecret —— 凭据归绑定/更换/解绑流程管，面板直写会绕过扫码校验；
 *   · ownerIds —— 主人名单的唯一事实源是 members-<appId>.json（配对码认领），
 *     直接改 config 会与 MemberStore 分叉，导致「配了主人却不是主人」；
 *   · dataRoot —— 迁移数据盘需要连带搬目录，写错等于把数据写到空目录，
 *     属于一次性运维动作，留在 cordis.patch.yml 手工配置；
 *   · modulesEnabled / modulesDefaultEnabled / modulesAutoInstall —— 模块系统
 *     生命周期的开关，改了要重装/重扫模块目录，不是面板一次保存能正确完成的；
 *   · media / vision / sendFile 的其余子项 —— 走子集白名单（见 NESTED_MERGE_KEYS），
 *     maxMB/ttlHours 等属于调参，改错会悄悄丢附件或占满磁盘；
 *   · proactiveDelivery / textChunkLimit —— 前者只影响定时任务等外源回合且选项
 *     组合容易误解；后者是官方兼容保留的废弃键（字符口径），暴露只会让人填错。
 */
const EDITABLE_CONFIG_KEYS = new Set([
    // 基础运行
    'requireMention', 'streaming', 'showToolResults', 'debug',
    'provider', 'model', 'preset', 'reasoningEffort',
    'groupPrompt', 'directPrompt',
    'messageHandlingMode',
    'access',
    'cwd',
    'vision',
    'sendFile',
    // 回复形态（全部有读取点，见各 Schema 注释）
    'replyGate', 'mentionReply', 'quoteReply', 'autoSessionTitle', 'replyFormat', 'messageSplit', 'messageSplitMax',
    // 免@追问窗口 + 人格压缩
    'followupEnabled', 'followupWindowMin', 'followupMaxTurns', 'personaCompactAfter',
    // 上下文与资源上限
    'suppressRuntimeContext', 'historyLimit', 'sessionIdleTimeout', 'maxQueue',
    'textChunkBytes',
    // 工具分类开关
    'toolsRead', 'toolsWrite', 'toolsPlay',
    // 回复形态补充 / 超时 / 模块系统 / 数据根 / 非 QQ 回合推送
    'atStyle', 'textChunkLimit', 'processingTimeoutMs', 'askTimeoutMs', 'followupClosingHints',
    'modulesEnabled', 'modulesDefaultEnabled', 'modulesAutoInstall',
    'dataRoot', 'proactiveDelivery', 'media', 'imageGen', 'backup', 'dedup', 'outbox', 'send', 'diag', 'logging', 'knowledge', 'recentMedia', 'newcomer', 'pairing', 'llm', 'qq', 'onebot',
    // 主人识别策略（source/markOwner；主人名单本身走账号端点增删）
    'ownerPolicy',
    // 多平台（扁平键；凭据类与 appId/appSecret 同属凭据：走 setup 或 profile patch，不在面板直写）
    'platform', 'platformsManaged', 'platforms', 'onebotWsUrl', 'onebotToken', 'telegramBotToken', 'satoriWsUrl', 'satoriToken', 'discordBotToken', 'matrixHomeserver', 'matrixAccessToken', 'matrixUserId', 'ownersByPlatform',
]);
/**
 * 设置页只编辑其子集的嵌套对象：线上只传输子集键（见下方 wire 投影），
 * 写入时与当前生效对象合并，保留 restrictPaths / defaultPrompt 等未在设置页暴露的手写项。
 */
const NESTED_MERGE_KEYS = ['vision', 'imageGen', 'sendFile', 'ownerPolicy', 'proactiveDelivery', 'media', 'ownersByPlatform', 'backup', 'dedup', 'outbox', 'send', 'diag', 'logging', 'knowledge', 'recentMedia', 'newcomer', 'pairing', 'llm', 'qq', 'onebot'];
/** ownersByPlatform 在设置页可编辑的子集 */
const OWNERS_PLATFORM_WIRE_KEYS = ['qq', 'onebot11', 'telegram', 'satori', 'discord', 'matrix'];
/** ownerPolicy 在设置页可编辑的子集 */
const OWNER_POLICY_WIRE_KEYS = ['source', 'markOwner'];
/** vision 在设置页可编辑的子集 */
const VISION_WIRE_KEYS = ['enabled', 'provider', 'model', 'defaultPrompt', 'maxBytes', 'maxTokens', 'timeoutMs'];
/** imageGen 在设置页可编辑的子集（apiKey 只写不读，回显 hasKey） */
const IMAGEGEN_WIRE_KEYS = ['enabled', 'baseUrl', 'model', 'size', 'timeoutMs', 'maxPerDay'];
/** knowledge 在设置页可编辑的子集（embeddingApiKey 只写不读，回显 hasKey） */
const KNOWLEDGE_WIRE_KEYS = ['autoScan', 'embeddingEnabled', 'embeddingBaseUrl', 'embeddingModel', 'embeddingTimeoutMs'];
/** sendFile 在设置页可编辑的子集 */
const SENDFILE_WIRE_KEYS = ['restrictPaths', 'extraRoots', 'sendPresentedFiles', 'maxFiles'];
/** proactiveDelivery 在设置页可编辑的子集 */
const PROACTIVE_WIRE_KEYS = ['externalTurns'];
/** media（富媒体下载/保留）在设置页可编辑的子集 */
const MEDIA_WIRE_KEYS = ['enabled', 'maxMB', 'ttlHours', 'downloadTimeoutMs', 'downloadConcurrency', 'cleanupIntervalMin'];
/** extraRoots 条目数上限（每条都会做一次 realpath，过长只会拖慢每次发文件） */
const MAX_EXTRA_ROOTS = 32;
/** access 可编辑子集键 */
const ACCESS_WIRE_KEYS = ['c2cMode', 'c2cAllow', 'groupMode', 'groupAllow', 'commandMode'];
/** access 模式枚举（与 AccessControlSchema 一致） */
const ACCESS_MODES = ['open', 'allowlist', 'disabled'];
/**
 * 数值字段范围（毫秒字段用 ms 口径）。
 *
 * 服务端校验是唯一可信的（客户端校验只为输入体验）：范围必须与 config.js
 * 里 Schema 的 min/max 保持一致，否则「面板存得进去、宿主校验失败」会让
 * 插件整个起不来，或者「面板存了、运行时静默按别的值走」。
 */
const NUMBER_RANGES = {
    /** 一次回复最多切几条：与发送层上限一致（见 transport/send-out.js 的 clamp） */
    messageSplitMax: { min: 1, max: 4 },
    /** 单条消息字节上限：平台硬上限 3500 */
    textChunkBytes: { min: 100, max: 3500 },
    /** 会话闲置回收：0 = 不回收；上限 24h */
    sessionIdleTimeout: { min: 0, max: 24 * 60 * 60 * 1000 },
    /** 并发队列长度 */
    maxQueue: { min: 1, max: 1000 },
    /** 群历史缓冲条数 */
    historyLimit: { min: 0, max: 200 },
    /** 免@窗口分钟数 */
    followupWindowMin: { min: 1, max: 60 },
    /** 免@轮数：0 = 关闭窗口 */
    followupMaxTurns: { min: 0, max: 20 },
    /** 人格压缩阈值：0 = 始终用完整卡 */
    personaCompactAfter: { min: 0, max: 1000 },
    /** 单条消息字符上限（兜底键，与 config.js textChunkLimit 一致） */
    textChunkLimit: { min: 100, max: 8000 },
    /** 单次处理超时（config.js：10s 起，上限 24h） */
    processingTimeoutMs: { min: 10000, max: 24 * 60 * 60 * 1000 },
    /** 提问/审批等待上限（config.js：10s 起，上限 1h） */
    askTimeoutMs: { min: 10000, max: 60 * 60 * 1000 },
};
/** 回复判定模式（config.js 里是 Schema.string()，取值约束由这里和 prompt/rules.js 一起兜） */
const REPLY_GATES = ['all', 'mention', 'smart'];
/** 白名单键的子 Schema（服务端校验：客户端校验仅为体验） */
const EDITABLE_CONFIG_SCHEMAS = {
    requireMention: (v) => booleanSchema(v, 'requireMention'),
    streaming: (v) => booleanSchema(v, 'streaming'),
    showToolResults: (v) => booleanSchema(v, 'showToolResults'),
    debug: (v) => booleanSchema(v, 'debug'),
    provider: stringSchema('provider'),
    model: stringSchema('model'),
    preset: stringSchema('preset'),
    reasoningEffort: (value) => {
        if (typeof value !== 'string') throw new TypeError('reasoningEffort 必须是字符串');
        const v = value.trim();
        if (v === '') return '';
        if (!/^[a-z0-9_-]{1,32}$/i.test(v)) throw new TypeError('reasoningEffort 只能是字母/数字/_/-，长度 1-32（或留空）');
        return v;
    },
    groupPrompt: stringSchema('groupPrompt'),
    directPrompt: stringSchema('directPrompt'),
    messageHandlingMode: messageHandlingModeSchema,
    access: accessSchema,
    cwd: (v) => pathSchema(v, 'cwd'),
    vision: visionSchema,
    imageGen: (v) => imageGenSchema(v),
    sendFile: sendFileSchema,
    // ── 回复形态：读取点见 config.js 各字段注释 ──
    replyGate: (v) => enumSchema(v, 'replyGate', REPLY_GATES),
    mentionReply: (v) => booleanSchema(v, 'mentionReply'),
    quoteReply: (v) => booleanSchema(v, 'quoteReply'),
    autoSessionTitle: (v) => booleanSchema(v, 'autoSessionTitle'),
    replyFormat: (v) => enumSchema(v, 'replyFormat', ['text', 'markdown']),
    messageSplit: (v) => booleanSchema(v, 'messageSplit'),
    messageSplitMax: (v) => numberInRange(v, 'messageSplitMax', NUMBER_RANGES.messageSplitMax),
    // ── 免@窗口 / 人格压缩 ──
    followupEnabled: (v) => booleanSchema(v, 'followupEnabled'),
    followupWindowMin: (v) => numberInRange(v, 'followupWindowMin', NUMBER_RANGES.followupWindowMin),
    followupMaxTurns: (v) => numberInRange(v, 'followupMaxTurns', NUMBER_RANGES.followupMaxTurns),
    followupClosingHints: (v) => followupHintsSchema(v),
    personaCompactAfter: (v) => numberInRange(v, 'personaCompactAfter', NUMBER_RANGES.personaCompactAfter),
    // ── 上下文与资源上限 ──
    suppressRuntimeContext: (v) => booleanSchema(v, 'suppressRuntimeContext'),
    historyLimit: (v) => numberInRange(v, 'historyLimit', NUMBER_RANGES.historyLimit),
    sessionIdleTimeout: (v) => numberInRange(v, 'sessionIdleTimeout', NUMBER_RANGES.sessionIdleTimeout),
    maxQueue: (v) => numberInRange(v, 'maxQueue', NUMBER_RANGES.maxQueue),
    textChunkBytes: (v) => numberInRange(v, 'textChunkBytes', NUMBER_RANGES.textChunkBytes),
    // ── 工具分类开关 ──
    toolsRead: (v) => booleanSchema(v, 'toolsRead'),
    toolsWrite: (v) => booleanSchema(v, 'toolsWrite'),
    toolsPlay: (v) => booleanSchema(v, 'toolsPlay'),
    // ── 回复形态补充 / 超时 / 模块系统 / 数据根 / 推送 ──
    atStyle: (v) => enumSchema(v, 'atStyle', ['new', 'legacy']),
    textChunkLimit: (v) => numberInRange(v, 'textChunkLimit', NUMBER_RANGES.textChunkLimit),
    processingTimeoutMs: (v) => numberInRange(v, 'processingTimeoutMs', NUMBER_RANGES.processingTimeoutMs),
    askTimeoutMs: (v) => numberInRange(v, 'askTimeoutMs', NUMBER_RANGES.askTimeoutMs),
    modulesEnabled: (v) => booleanSchema(v, 'modulesEnabled'),
    modulesDefaultEnabled: (v) => booleanSchema(v, 'modulesDefaultEnabled'),
    modulesAutoInstall: (v) => booleanSchema(v, 'modulesAutoInstall'),
    dataRoot: (v) => pathSchema(v, 'dataRoot'),
    proactiveDelivery: (v) => proactiveDeliverySchema(v),
    media: (v) => mediaSchema(v),
    backup: (v) => backupSchema(v),
    dedup: (v) => dedupSchema(v),
    outbox: (v) => outboxSchema(v),
    send: (v) => sendSchema(v),
    diag: (v) => diagSchema(v),
    logging: (v) => loggingSchema(v),
    knowledge: (v) => knowledgeSchema(v),
    recentMedia: (v) => recentMediaSchema(v),
    newcomer: (v) => newcomerSchema(v),
    pairing: (v) => pairingSchema(v),
    llm: (v) => llmSchema(v),
    qq: (v) => qqSchema(v),
    onebot: (v) => onebotSchema(v),
    // ── 主人识别策略 ──
    ownerPolicy: (v) => ownerPolicySchema(v),
    // ── 多平台 ──
    platform: (v) => enumSchema(v, 'platform', ['qq', 'onebot11', 'telegram', 'satori', 'discord', 'matrix', 'none']),
    platformsManaged: (v) => booleanSchema(v, 'platformsManaged'),
    platforms: (v) => platformsSchema(v),
    onebotWsUrl: (v) => stringSchema('onebotWsUrl')(v),
    onebotToken: (v) => stringSchema('onebotToken')(v),
    telegramBotToken: (v) => stringSchema('telegramBotToken')(v),
    satoriWsUrl: (v) => stringSchema('satoriWsUrl')(v),
    satoriToken: (v) => stringSchema('satoriToken')(v),
    discordBotToken: (v) => stringSchema('discordBotToken')(v),
    matrixHomeserver: (v) => stringSchema('matrixHomeserver')(v),
    matrixAccessToken: (v) => stringSchema('matrixAccessToken')(v),
    matrixUserId: (v) => stringSchema('matrixUserId')(v),
    ownersByPlatform: (v) => ownersByPlatformSchema(v),
};
function messageHandlingModeSchema(value) {
    if (typeof value !== 'string' || !MESSAGE_HANDLING_MODES.includes(value)) {
        throw new TypeError(`messageHandlingMode 必须是 ${MESSAGE_HANDLING_MODES.join(' 或 ')}`);
    }
    return value;
}
/**
 * 枚举校验。字符串里带空格/换行也一律拒绝 —— 这类脏值能过 schema，
 * 但下游是 === 比较，永远不会命中任何分支，表现为「保存成功、行为没变」。
 */
function enumSchema(value, name, allowed) {
    if (typeof value !== 'string' || !allowed.includes(value)) {
        throw new TypeError(`${name} 必须是 ${allowed.join(' / ')} 之一`);
    }
    return value;
}
/**
 * 数值校验（服务端权威范围）。
 *
 * 为什么不能只靠 config.js 的 Schema：保存路径写的是 cordis.patch.yml，
 * 宿主下次启动才用它做 Schema 校验 —— 非法值会在那时让插件加载失败，
 * 用户完全看不出是刚才哪一次保存造成的。这里当场拒掉。
 *
 * 同时拒绝 NaN/Infinity/字符串数字：JSON 传输里 "30" 和 30 都可能出现，
 * 前者一旦落盘，下游 Number(...) 之外的比较（如 === 0）会静默走错分支。
 */
function numberInRange(value, name, range) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TypeError(`${name} 必须是数字`);
    }
    const { min, max } = range;
    if (value < min || value > max) {
        throw new TypeError(`${name} 必须在 ${min} 到 ${max} 之间`);
    }
    return value;
}
/**
 * 目录路径校验（cwd 与 extraRoots 条目共用）：空串表示未配置；其余必须是绝对路径，
 * 或以 `~` / `~/` 开头（使用时展开为家目录）。相对路径会落在宿主进程的启动目录下，
 * 难以预期，故拒绝。含控制字符的路径能通过路径校验，但创建目录时会失败，
 * 导致后续会话都无法建立，故一并拒绝。
 */
function pathSchema(value, name) {
    if (typeof value !== 'string')
        throw new TypeError(`${name} 必须是字符串`);
    const path = value.trim();
    if (path.length > 4096)
        throw new TypeError(`${name} 过长`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(path))
        throw new TypeError(`${name} 不能包含控制字符`);
    if (path === '' || path === '~' || path.startsWith('~/') || isAbsolute(path))
        return path;
    throw new TypeError(`${name} 必须是绝对路径或以 ~ 开头`);
}
/**
 * 名单条目校验（c2cAllow / groupAllow）。
 *
 * 与 runtime/member-store.js 的 text() 同口径：非空、≤1024、无空白、无 NUL。
 * 不校验格式（加空白）的理由：含空白的 openid 能被 parseWhitelistEntries
 * 之外的所有入口写进去（面板/API），而中间件是精确字符串比较 —— 永远不会
 * 命中，表现为「加白了却不放行」。这类值必须当场拒绝。
 */
function openidListSchema(value, name) {
    if (!Array.isArray(value))
        throw new TypeError(`${name} 必须是数组`);
    if (value.length > 500)
        throw new TypeError(`${name} 最多 500 条`);
    const seen = new Set();
    const out = [];
    for (const item of value) {
        if (typeof item !== 'string')
            throw new TypeError(`${name} 的条目必须是字符串`);
        const id = item.trim();
        if (id === '')
            throw new TypeError(`${name} 不能有空条目`);
        if (id.length > 1024)
            throw new TypeError(`${name} 的条目过长`);
        if (/[\s\u0000]/.test(id))
            throw new TypeError(`${name} 的条目不能含空格或控制字符`);
        if (seen.has(id))
            continue;
        seen.add(id);
        out.push(id);
    }
    return out;
}
/** 嵌套对象的子集校验：非对象、或含子集之外的键都拒绝 */
function subsetSchema(value, name, keys) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new TypeError(`${name} 必须是对象`);
    for (const key of Object.keys(value)) {
        if (!keys.includes(key))
            throw new TypeError(`${name} 不支持修改字段: ${key}`);
    }
    return { ...value };
}
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
/**
 * access 校验：模式枚举 + 名单条目格式。
 *
 * 只校验提交上来的键，未提交的键保持 undefined —— 由调用方合并到当前生效值。
 * 早前这里直接用 AccessControlSchema 整体转换，缺省键会被填成 schema 默认值，
 * 于是一次只改 c2cAllow 的提交会把 commandMode 悄悄重置回 open。
 */
function accessSchema(value) {
    const access = subsetSchema(value, 'access', ACCESS_WIRE_KEYS);
    for (const key of ['c2cMode', 'commandMode', 'groupMode']) {
        if (access[key] !== undefined)
            access[key] = enumSchema(access[key], `access.${key}`, ACCESS_MODES);
    }
    for (const key of ['c2cAllow', 'groupAllow']) {
        if (access[key] !== undefined)
            access[key] = openidListSchema(access[key], `access.${key}`);
    }
    return access;
}
/**
 * vision 子集：enabled / provider / model。
 * 视觉理解（默认开启）：模型原生读图；/识屏 走 vision.provider/model —— 给出 provider 与 model 才能调用，
 * 用户却以为已经开启。
 */
function imageGenSchema(value) {
    const d = subsetSchema(value, 'imageGen', ['enabled', 'baseUrl', 'apiKey', 'model', 'size', 'timeoutMs', 'maxPerDay']);
    if (d.enabled !== undefined) d.enabled = booleanSchema(d.enabled, 'imageGen.enabled');
    for (const k of ['baseUrl', 'apiKey', 'model', 'size']) if (d[k] !== undefined) d[k] = stringSchema('imageGen.' + k)(d[k]);
    if (d.size !== undefined && !/^\d{2,4}x\d{2,4}$/.test(d.size)) throw new TypeError('imageGen.size 必须是 宽x高（如 1024x1024）');
    for (const [key, min, max] of [['timeoutMs', 5000, 300000], ['maxPerDay', 0, 100]]) {
        if (d[key] !== undefined) d[key] = numberInRange(d[key], 'imageGen.' + key, { min, max });
    }
    return d;
}
function visionSchema(value) {
    const vision = subsetSchema(value, 'vision', VISION_WIRE_KEYS);
    if (vision.enabled !== undefined)
        vision.enabled = booleanSchema(vision.enabled, 'vision.enabled');
    for (const key of ['provider', 'model']) {
        if (vision[key] === undefined)
            continue;
        const text = stringSchema(`vision.${key}`)(vision[key]);
        vision[key] = text.trim();
    }
    if (vision.defaultPrompt !== undefined) {
        const prompt = stringSchema('vision.defaultPrompt')(vision.defaultPrompt);
        if (prompt.length > 2000)
            throw new TypeError('vision.defaultPrompt 过长（上限 2000 字符）');
        vision.defaultPrompt = prompt;
    }
    const visionRanges = {
        maxBytes: { min: 1024, max: 50 * 1024 * 1024 },
        maxTokens: { min: 64, max: 32768 },
        timeoutMs: { min: 1000, max: 30 * 60 * 1000 },
    };
    for (const [key, range] of Object.entries(visionRanges)) {
        if (vision[key] === undefined)
            continue;
        vision[key] = numberInRange(vision[key], 'vision.' + key, range);
    }
    if (vision.enabled === true && ((vision.provider ?? '') === '' || (vision.model ?? '') === '')) {
        throw new TypeError('启用视觉理解需要先选择视觉模型（提供方/模型）');
    }
    return vision;
}
/** sendFile 子集：extraRoots。逐条按目录路径校验，去首尾空白、丢弃空行、去重 */
function sendFileSchema(value) {
    const sendFile = subsetSchema(value, 'sendFile', SENDFILE_WIRE_KEYS);
    for (const key of ['restrictPaths', 'sendPresentedFiles']) {
        if (sendFile[key] !== undefined)
            sendFile[key] = booleanSchema(sendFile[key], 'sendFile.' + key);
    }
    if (sendFile.maxFiles !== undefined)
        sendFile.maxFiles = numberInRange(sendFile.maxFiles, 'sendFile.maxFiles', { min: 1, max: 20 });
    const roots = sendFile.extraRoots;
    if (roots === undefined)
        return sendFile;
    if (!Array.isArray(roots))
        throw new TypeError('sendFile.extraRoots 必须是字符串数组');
    if (roots.length > MAX_EXTRA_ROOTS)
        throw new TypeError(`sendFile.extraRoots 最多 ${MAX_EXTRA_ROOTS} 条`);
    const extraRoots = [...new Set(roots.map((root) => pathSchema(root, 'sendFile.extraRoots')).filter((root) => root !== ''))];
    return { ...sendFile, extraRoots };
}
/** media 子集：enabled / maxMB（1-2000）/ ttlHours（0-8760） */
function mediaSchema(value) {
    const media = subsetSchema(value, 'media', MEDIA_WIRE_KEYS);
    if (media.enabled !== undefined)
        media.enabled = booleanSchema(media.enabled, 'media.enabled');
    if (media.maxMB !== undefined)
        media.maxMB = numberInRange(media.maxMB, 'media.maxMB', { min: 1, max: 2000 });
    if (media.ttlHours !== undefined)
        media.ttlHours = numberInRange(media.ttlHours, 'media.ttlHours', { min: 0, max: 24 * 365 });
    if (media.downloadTimeoutMs !== undefined)
        media.downloadTimeoutMs = numberInRange(media.downloadTimeoutMs, 'media.downloadTimeoutMs', { min: 10000, max: 600000 });
    if (media.downloadConcurrency !== undefined)
        media.downloadConcurrency = numberInRange(media.downloadConcurrency, 'media.downloadConcurrency', { min: 1, max: 4 });
    if (media.cleanupIntervalMin !== undefined)
        media.cleanupIntervalMin = numberInRange(media.cleanupIntervalMin, 'media.cleanupIntervalMin', { min: 15, max: 1440 });
    return media;
}
/** backup 子集：文件数 / 总量 MB / 单文件 MB */
const BACKUP_WIRE_KEYS = ['maxFiles', 'maxTotalMB', 'maxFileMB'];
function backupSchema(value) {
    const backup = subsetSchema(value, 'backup', BACKUP_WIRE_KEYS);
    if (backup.maxFiles !== undefined)
        backup.maxFiles = numberInRange(backup.maxFiles, 'backup.maxFiles', { min: 500, max: 100000 });
    if (backup.maxTotalMB !== undefined)
        backup.maxTotalMB = numberInRange(backup.maxTotalMB, 'backup.maxTotalMB', { min: 8, max: 2048 });
    if (backup.maxFileMB !== undefined)
        backup.maxFileMB = numberInRange(backup.maxFileMB, 'backup.maxFileMB', { min: 1, max: 512 });
    return backup;
}
/** dedup 子集：ttlMin / maxEntries */
function dedupSchema(value) {
    const d = subsetSchema(value, 'dedup', ['ttlMin', 'maxEntries']);
    if (d.ttlMin !== undefined) d.ttlMin = numberInRange(d.ttlMin, 'dedup.ttlMin', { min: 1, max: 120 });
    if (d.maxEntries !== undefined) d.maxEntries = numberInRange(d.maxEntries, 'dedup.maxEntries', { min: 200, max: 20000 });
    return d;
}
/** outbox 子集：maxItems / maxAttempts */
function outboxSchema(value) {
    const o = subsetSchema(value, 'outbox', ['maxItems', 'maxAttempts']);
    if (o.maxItems !== undefined) o.maxItems = numberInRange(o.maxItems, 'outbox.maxItems', { min: 20, max: 2000 });
    if (o.maxAttempts !== undefined) o.maxAttempts = numberInRange(o.maxAttempts, 'outbox.maxAttempts', { min: 1, max: 10 });
    return o;
}
/** send 子集：ratePerSec / burst / chunkGapMs / rateLimitRetryDelaysMs */
function sendSchema(value) {
    const s = subsetSchema(value, 'send', ['ratePerSec', 'burst', 'chunkGapMs', 'rateLimitRetryDelaysMs']);
    if (s.ratePerSec !== undefined) s.ratePerSec = numberInRange(s.ratePerSec, 'send.ratePerSec', { min: 1, max: 20 });
    if (s.burst !== undefined) s.burst = numberInRange(s.burst, 'send.burst', { min: 1, max: 30 });
    if (s.chunkGapMs !== undefined) s.chunkGapMs = numberInRange(s.chunkGapMs, 'send.chunkGapMs', { min: 100, max: 2000 });
    if (s.rateLimitRetryDelaysMs !== undefined) {
        if (!Array.isArray(s.rateLimitRetryDelaysMs) || s.rateLimitRetryDelaysMs.length > 5)
            throw new TypeError('send.rateLimitRetryDelaysMs 必须是 0-5 段数组');
        s.rateLimitRetryDelaysMs = s.rateLimitRetryDelaysMs.map((n) => numberInRange(n, 'send.rateLimitRetryDelaysMs', { min: 100, max: 30000 }));
    }
    return s;
}
/** diag 子集：maxKB / keepLines */
function diagSchema(value) {
    const d = subsetSchema(value, 'diag', ['maxKB', 'keepLines']);
    if (d.maxKB !== undefined) d.maxKB = numberInRange(d.maxKB, 'diag.maxKB', { min: 64, max: 4096 });
    if (d.keepLines !== undefined) d.keepLines = numberInRange(d.keepLines, 'diag.keepLines', { min: 50, max: 5000 });
    return d;
}
/** knowledge 子集：autoScan + embedding（embeddingApiKey 只写不读） */
function knowledgeSchema(value) {
    const d = subsetSchema(value, 'knowledge', ['autoScan', 'embeddingEnabled', 'embeddingBaseUrl', 'embeddingApiKey', 'embeddingModel', 'embeddingTimeoutMs']);
    if (d.autoScan !== undefined) d.autoScan = booleanSchema(d.autoScan, 'knowledge.autoScan');
    if (d.embeddingEnabled !== undefined) d.embeddingEnabled = booleanSchema(d.embeddingEnabled, 'knowledge.embeddingEnabled');
    for (const k of ['embeddingBaseUrl', 'embeddingApiKey', 'embeddingModel']) {
        if (d[k] !== undefined) d[k] = stringSchema('knowledge.' + k)(d[k]).trim();
    }
    if (d.embeddingBaseUrl !== undefined && d.embeddingBaseUrl !== '' && !/^https?:\/\//i.test(d.embeddingBaseUrl)) throw new TypeError('knowledge.embeddingBaseUrl 必须是 http(s) URL');
    if (d.embeddingTimeoutMs !== undefined) d.embeddingTimeoutMs = numberInRange(d.embeddingTimeoutMs, 'knowledge.embeddingTimeoutMs', { min: 5000, max: 120000 });
    return d;
}

/** logging 子集：keepDays */
function loggingSchema(value) {
    const d = subsetSchema(value, 'logging', ['keepDays']);
    if (d.keepDays !== undefined) d.keepDays = numberInRange(d.keepDays, 'logging.keepDays', { min: 1, max: 90 });
    return d;
}

/** recentMedia 子集：windowSec / maxImages */
function recentMediaSchema(value) {
    const r = subsetSchema(value, 'recentMedia', ['windowSec', 'maxImages']);
    if (r.windowSec !== undefined) r.windowSec = numberInRange(r.windowSec, 'recentMedia.windowSec', { min: 30, max: 600 });
    if (r.maxImages !== undefined) r.maxImages = numberInRange(r.maxImages, 'recentMedia.maxImages', { min: 1, max: 6 });
    return r;
}
/** newcomer 子集：gapMin / dailyCap */
function newcomerSchema(value) {
    const n = subsetSchema(value, 'newcomer', ['gapMin', 'dailyCap']);
    if (n.gapMin !== undefined) n.gapMin = numberInRange(n.gapMin, 'newcomer.gapMin', { min: 1, max: 120 });
    if (n.dailyCap !== undefined) n.dailyCap = numberInRange(n.dailyCap, 'newcomer.dailyCap', { min: 0, max: 20 });
    return n;
}
/** pairing 子集：codeTtlMin / maxPending */
function pairingSchema(value) {
    const p = subsetSchema(value, 'pairing', ['codeTtlMin', 'maxPending']);
    if (p.codeTtlMin !== undefined) p.codeTtlMin = numberInRange(p.codeTtlMin, 'pairing.codeTtlMin', { min: 1, max: 60 });
    if (p.maxPending !== undefined) p.maxPending = numberInRange(p.maxPending, 'pairing.maxPending', { min: 1, max: 50 });
    return p;
}
/** 收尾话术：去空白、去重、最多 20 条、每条 ≤20 字 */
function followupHintsSchema(value) {
    if (!Array.isArray(value)) throw new TypeError('followupClosingHints 必须是字符串数组');
    const list = [...new Set(value.map((x) => String(x ?? '').trim()).filter(Boolean))];
    if (list.length > 20) throw new TypeError('followupClosingHints 最多 20 条');
    for (const s of list) if (s.length > 20) throw new TypeError('followupClosingHints 每条最多 20 字');
    return list;
}
/** llm 子集：timeoutMs / maxTokens / retries */
function llmSchema(value) {
    const l = subsetSchema(value, 'llm', ['timeoutMs', 'maxTokens', 'retries']);
    if (l.timeoutMs !== undefined) l.timeoutMs = numberInRange(l.timeoutMs, 'llm.timeoutMs', { min: 5000, max: 180000 });
    if (l.maxTokens !== undefined) l.maxTokens = numberInRange(l.maxTokens, 'llm.maxTokens', { min: 128, max: 8192 });
    if (l.retries !== undefined) l.retries = numberInRange(l.retries, 'llm.retries', { min: 0, max: 3 });
    return l;
}
/** qq 子集：startRetrySecs（1-5 段，每段 1-300 秒） */
function qqSchema(value) {
    const q = subsetSchema(value, 'qq', ['startRetrySecs']);
    if (q.startRetrySecs !== undefined) {
        if (!Array.isArray(q.startRetrySecs) || q.startRetrySecs.length > 5) throw new TypeError('qq.startRetrySecs 必须是 0-5 段数组');
        q.startRetrySecs = q.startRetrySecs.map((n) => numberInRange(n, 'qq.startRetrySecs', { min: 1, max: 300 }));
    }
    return q;
}
/** onebot 子集：scanPorts（最多 12 个端口，去重） */
function onebotSchema(value) {
    const o = subsetSchema(value, 'onebot', ['scanPorts']);
    if (o.scanPorts !== undefined) {
        if (!Array.isArray(o.scanPorts) || o.scanPorts.length === 0 || o.scanPorts.length > 12) throw new TypeError('onebot.scanPorts 必须是 1-12 个端口');
        o.scanPorts = [...new Set(o.scanPorts.map((n) => numberInRange(n, 'onebot.scanPorts', { min: 1, max: 65535 })))];
    }
    return o;
}
/** proactiveDelivery 子集：externalTurns（off/c2c/all） */
function proactiveDeliverySchema(value) {
    const delivery = subsetSchema(value, 'proactiveDelivery', PROACTIVE_WIRE_KEYS);
    if (delivery.externalTurns !== undefined)
        delivery.externalTurns = enumSchema(delivery.externalTurns, 'proactiveDelivery.externalTurns', ['off', 'c2c', 'all']);
    return delivery;
}
/**
 * ownerPolicy 子集：source（merge/config/members）+ markOwner（boolean）。
 * 与 config.js 的 ownerPolicy schema、shared/owner-policy.js 的枚举三处一致。
 */
/**
 * 多平台配置校验：只收已知平台与已知子键；字符串有长度上限，owners 必须是字符串数组。
 * token/botToken 允许空串（空串表示「保持已保存值」，由 handleConfigSet 深度合并时处理）。
 */
function platformsSchema(value) {
    const src = isRecord(value) ? value : null;
    if (!src) throw new TypeError('platforms 必须是对象');
    const out = {};
    const allowed = {
        qq: ['enabled', 'owners'],
        onebot11: ['enabled', 'wsUrl', 'token', 'selfId', 'reconnectMs', 'timeoutMs', 'heartbeatTimeoutMs', 'owners'],
        telegram: ['enabled', 'botToken', 'pollTimeoutSec', 'apiTimeoutMs', 'owners'],
        satori: ['enabled', 'wsUrl', 'token', 'pingIntervalMs', 'reconnectMs', 'owners'],
        discord: ['enabled', 'botToken', 'reconnectMs', 'apiTimeoutMs', 'owners'],
        matrix: ['enabled', 'homeserver', 'accessToken', 'userId', 'syncTimeoutMs', 'owners'],
    };
    for (const pid of PLATFORM_IDS) {
        const raw = src[pid];
        if (raw === undefined) continue;
        if (!isRecord(raw)) throw new TypeError('platforms.' + pid + ' 必须是对象');
        const block = {};
        for (const key of Object.keys(raw)) {
            if (!allowed[pid].includes(key)) throw new TypeError('platforms.' + pid + ' 不支持的字段：' + key);
        }
        if (raw.enabled !== undefined) {
            if (typeof raw.enabled !== 'boolean') throw new TypeError('platforms.' + pid + '.enabled 必须是布尔值');
            block.enabled = raw.enabled;
        }
        for (const key of ['wsUrl', 'token', 'selfId', 'botToken', 'homeserver', 'accessToken', 'userId']) {
            if (raw[key] === undefined) continue;
            if (typeof raw[key] !== 'string') throw new TypeError('platforms.' + pid + '.' + key + ' 必须是字符串');
            if (raw[key].length > 4096) throw new TypeError('platforms.' + pid + '.' + key + ' 过长');
            block[key] = raw[key].trim();
        }
        // OneBot11 运行参数（整数、有上下界；与 config.js schema / 面板表单同一套范围）
        if (pid === 'onebot11') {
            for (const [key, min, max] of [['reconnectMs', 500, 60000], ['timeoutMs', 1000, 60000], ['heartbeatTimeoutMs', 5000, 600000]]) {
                if (raw[key] === undefined) continue;
                const n = Number(raw[key]);
                if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new TypeError('platforms.onebot11.' + key + ' 必须是 ' + min + '-' + max + ' 的整数');
                block[key] = n;
            }
        }
        if (pid === 'telegram') {
            for (const [key, min, max] of [['pollTimeoutSec', 5, 120], ['apiTimeoutMs', 1000, 120000]]) {
                if (raw[key] === undefined) continue;
                const n = Number(raw[key]);
                if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new TypeError('platforms.telegram.' + key + ' 必须是 ' + min + '-' + max + ' 的整数');
                block[key] = n;
            }
        }
        if (pid === 'satori') {
            for (const [key, min, max] of [['pingIntervalMs', 1000, 120000], ['reconnectMs', 500, 60000]]) {
                if (raw[key] === undefined) continue;
                const n = Number(raw[key]);
                if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new TypeError('platforms.satori.' + key + ' 必须是 ' + min + '-' + max + ' 的整数');
                block[key] = n;
            }
        }
        if (pid === 'discord') {
            for (const [key, min, max] of [['reconnectMs', 500, 60000], ['apiTimeoutMs', 1000, 120000]]) {
                if (raw[key] === undefined) continue;
                const n = Number(raw[key]);
                if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new TypeError('platforms.discord.' + key + ' 必须是 ' + min + '-' + max + ' 的整数');
                block[key] = n;
            }
        }
        if (pid === 'matrix') {
            for (const [key, min, max] of [['syncTimeoutMs', 0, 60000]]) {
                if (raw[key] === undefined) continue;
                const n = Number(raw[key]);
                if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) throw new TypeError('platforms.matrix.' + key + ' 必须是 ' + min + '-' + max + ' 的整数');
                block[key] = n;
            }
        }
        if (raw.owners !== undefined) block.owners = openidListSchema(raw.owners, 'platforms.' + pid + '.owners');
        out[pid] = block;
    }
    return out;
}

function ownersByPlatformSchema(value) {
    const obj = subsetSchema(value, 'ownersByPlatform', OWNERS_PLATFORM_WIRE_KEYS);
    for (const k of OWNERS_PLATFORM_WIRE_KEYS) {
        if (obj[k] !== undefined) {
            if (!Array.isArray(obj[k])) throw new TypeError('ownersByPlatform.' + k + ' 必须是数组');
            obj[k] = obj[k].map((x) => String(x));
        }
    }
    return obj;
}
function ownerPolicySchema(value) {
    const policy = subsetSchema(value, 'ownerPolicy', OWNER_POLICY_WIRE_KEYS);
    if (policy.source !== undefined) {
        policy.source = enumSchema(policy.source, 'ownerPolicy.source', ['merge', 'config', 'members']);
    }
    if (policy.markOwner !== undefined) {
        policy.markOwner = booleanSchema(policy.markOwner, 'ownerPolicy.markOwner');
    }
    return policy;
}
function booleanSchema(value, name) {
    if (typeof value !== 'boolean')
        throw new TypeError(`${name} 必须是布尔值`);
    return value;
}
function stringSchema(name) {
    return (value) => {
        if (typeof value !== 'string')
            throw new TypeError(`${name} 必须是字符串`);
        if (value.length > 20000)
            throw new TypeError(`${name} 过长`);
        return value;
    };
}
/**
 * 创建配置端点的方法处理器（bootstrap / setup 经 registerPluginRpc 注册）。
 *
 * @param logger - 日志
 * @param options - 行为注入（配置回显/写入、命令清单、模型候选）
 */
export function createConfigRpcHandler(logger, options = {}) {
    return async (method, payload) => {
        switch (method) {
            case CONFIG_METHODS.configGet:
                return handleConfigGet(options);
            case CONFIG_METHODS.configSet:
                return await handleConfigSet(payload, options, logger);
            case CONFIG_METHODS.configDescribe:
                return rpcOk(describeConfigSchema());
            case CONFIG_METHODS.commands:
                return rpcOk({ commands: options.commands?.() ?? [] });
            case CONFIG_METHODS.modelOptions:
                return rpcOk({
                    providers: options.modelOptions?.providers() ?? [],
                    presets: options.modelOptions === undefined ? [] : await options.modelOptions.presets(),
                });
            case CONFIG_METHODS.modelCatalog: {
                const modelOptions = options.modelOptions;
                if (modelOptions === undefined)
                    return rpcOk({ providers: [] });
                // 一次 RPC 聚合全部提供方：逐组 fail-soft，单个失败只缺该组
                const providers = modelOptions.providers();
                const catalog = await Promise.all(providers.map(async (provider) => ({
                    id: provider.id,
                    name: provider.name,
                    models: await modelOptions.models(provider.id).catch(() => []),
                })));
                return rpcOk({ providers: catalog });
            }
            default:
                return rpcFailure(RPC_ERROR_CODES.unknownMethod, `未知方法: ${method}`);
        }
    };
}
/**
 * 配置回显：当前生效配置（appSecret 剔除）；设置页只编辑子集的嵌套对象仅回显子集键。
 *
 * 回显以「patch 文件里已落盘的值」覆盖内存值：保存后宿主完成 HMR 重载之前，
 * 旧 fiber 内存里的 config 仍是旧值。若直接回显旧值，面板会出现两个症状：
 *   ① 保存成功后界面闪回旧值（用户以为没保存成功）；
 *   ② 客户端 confirmSavedConfig 在 5 秒窗口内读不到新值，报「保存结果未确认」。
 * patch 是保存的落点，读它才能立刻反映「已经生效（下一个 fiber 起）」。
 */
function handleConfigGet(options) {
    const current = options.currentConfig?.() ?? {};
    // Never return secrets or configuration belonging to the retired memory backend.
    const { appSecret: _s, memory: _retired, ...safe } = current;
    const { vision: _fullVision, sendFile: _fullSendFile, ...flat } = safe;
    const config = { ...flat };
    // 已落盘的顶层键覆盖内存值（appId/appSecret 不在可编辑白名单，天然被排除）
    let saved;
    try {
        saved = readProfileConfigValues(getProfileDir() ?? undefined);
    }
    catch { saved = undefined; }
    if (saved !== undefined) {
        for (const key of EDITABLE_CONFIG_KEYS) {
            if (key === 'access')
                continue; // access 走 readProfileAccessSnapshot（带 appId/revision）
            if (saved[key] !== undefined)
                config[key] = saved[key];
        }
    }
    // 嵌套对象按「落盘值优先、内存值兜底」取完整对象（下面只投影子集键）
    const visionSource = isRecord(saved?.vision) ? saved.vision : _fullVision;
    const sendFileSource = isRecord(saved?.sendFile) ? saved.sendFile : _fullSendFile;
    const ownerPolicySource = isRecord(saved?.ownerPolicy) ? saved.ownerPolicy : current.ownerPolicy;
    if (isRecord(visionSource)) {
        config.vision = Object.fromEntries(VISION_WIRE_KEYS.filter((key) => visionSource[key] !== undefined).map((key) => [key, visionSource[key]]));
    }
    const imageGenSource = isRecord(saved?.imageGen) ? saved.imageGen : (isRecord(current.imageGen) ? current.imageGen : null);
    if (isRecord(imageGenSource)) {
        config.imageGen = Object.fromEntries(IMAGEGEN_WIRE_KEYS.filter((key) => imageGenSource[key] !== undefined).map((key) => [key, imageGenSource[key]]));
        config.imageGen.hasKey = Boolean(imageGenSource.apiKey);
        config.imageGen.apiKey = '';
    }
    const knowledgeSource = isRecord(saved?.knowledge) ? saved.knowledge : (isRecord(current.knowledge) ? current.knowledge : null);
    if (isRecord(knowledgeSource)) {
        config.knowledge = Object.fromEntries(KNOWLEDGE_WIRE_KEYS.filter((key) => knowledgeSource[key] !== undefined).map((key) => [key, knowledgeSource[key]]));
        config.knowledge.hasKey = Boolean(knowledgeSource.embeddingApiKey);
        config.knowledge.embeddingApiKey = '';
    }
    if (isRecord(sendFileSource)) {
        config.sendFile = Object.fromEntries(SENDFILE_WIRE_KEYS.filter((key) => sendFileSource[key] !== undefined).map((key) => [key, sendFileSource[key]]));
        if (config.ownersByPlatform && typeof config.ownersByPlatform === 'object') {
            config.ownersByPlatform = Object.fromEntries(OWNERS_PLATFORM_WIRE_KEYS.filter((k) => Array.isArray(config.ownersByPlatform[k])).map((k) => [k, config.ownersByPlatform[k]]));
        }
    }
    const mediaSource = isRecord(saved?.media) ? saved.media : current.media;
    if (isRecord(mediaSource)) {
        config.media = Object.fromEntries(MEDIA_WIRE_KEYS.filter((key) => mediaSource[key] !== undefined).map((key) => [key, mediaSource[key]]));
    }
    const proactiveSource = isRecord(saved?.proactiveDelivery) ? saved.proactiveDelivery : current.proactiveDelivery;
    if (isRecord(proactiveSource)) {
        config.proactiveDelivery = Object.fromEntries(PROACTIVE_WIRE_KEYS.filter((key) => proactiveSource[key] !== undefined).map((key) => [key, proactiveSource[key]]));
    }
    // ownerPolicy 缺省按默认值回显（面板表单需要确定值）
    config.ownerPolicy = normalizeOwnerPolicy(ownerPolicySource);
    // 多平台：回显按平台脱敏（凭据只给 hasToken/hasSecret，不回显明文）
    try {
        const effective = { ...current, ...(saved || {}) };
        const wire = platformWireConfig(effective);
        config.platforms = wire;
        config.platformsManaged = effective.platformsManaged === true;
        config.platformSecrets = {
            onebot11: Boolean(resolvePlatforms(effective).onebot11.token),
            telegram: Boolean(resolvePlatforms(effective).telegram.botToken),
            satori: Boolean(resolvePlatforms(effective).satori.token),
            discord: Boolean(resolvePlatforms(effective).discord.botToken),
            matrix: Boolean(resolvePlatforms(effective).matrix.accessToken),
        };
    } catch { /* 平台配置回显失败不阻断主配置 */ }
    // 旧凭据字段永不回显
    config.onebotToken = '';
    config.telegramBotToken = '';
    config.satoriToken = '';
    config.discordBotToken = '';
    config.matrixAccessToken = '';
    try {
        const expectedAppId = options.boundAppId?.() ?? (typeof current.appId === 'string' ? current.appId : undefined);
        const { access, appId, revision } = readProfileAccessSnapshot(current.access, getProfileDir() ?? undefined, expectedAppId);
        return rpcOk({ config: { ...config, ...(appId ? { appId } : {}), access, accessRevision: revision } });
    }
    catch (error) {
        return rpcFailure(RPC_ERROR_CODES.configUnreadable, error instanceof AccessConfigConflict ? error.message : '无法读取访问设置，请检查 profile 配置文件。');
    }
}
/**
 * 配置写入：白名单 + 子 Schema 校验 → 最小写入 profile patch → HMR 重载。
 */
async function handleConfigSet(payload, options, logger) {
    diag('config.set.in', { keys: Object.keys(payload ?? {}), expectedAppId: payload?.expectedAppId ?? null });
    if (payload.expectedAppId !== null && (typeof payload.expectedAppId !== 'string'
        || payload.expectedAppId.length === 0
        || payload.expectedAppId.length > 128)) {
        return rpcFailure(RPC_ERROR_CODES.configInvalid, '配置保存必须携带预期账号，请刷新配置后重试。');
    }
    // 白名单与凭据字段拦截
    for (const key of Object.keys(payload)) {
        if (key !== 'accessRevision' && key !== 'expectedAppId' && !EDITABLE_CONFIG_KEYS.has(key)) {
            const reason = key === 'appId' || key === 'appSecret' ? '凭据请使用绑定/更换/解绑功能' : '不支持的字段';
            diag('config.set.reject', { key, reason });
            return rpcFailure(RPC_ERROR_CODES.configInvalid, `${reason}: ${key}`);
        }
    }
    // 逐键 Schema 校验（非法值拒绝，返回首个错误）
    let validated;
    try {
        validated = Object.fromEntries(Object.entries(payload).filter(([key]) => key !== 'accessRevision' && key !== 'expectedAppId').map(([key, value]) => {
            const check = EDITABLE_CONFIG_SCHEMAS[key];
            if (check === undefined)
                throw new TypeError(`不支持的字段: ${key}`);
            return [key, check(value)];
        }));
    }
    catch (err) {
        return rpcFailure(RPC_ERROR_CODES.configInvalid, err instanceof TypeError ? err.message : String(err));
    }
    // 嵌套对象：子集键覆盖到「当前已落盘对象」上，未在设置页暴露的手写项原样保留。
    // 基线优先取 patch 文件（保存后新 fiber 起来之前，内存值可能已过期），
    // 读不到再退回内存值。早前只合并内存值，连续两次保存中第二次会以旧基线
    // 合并，把上一次刚改的子项覆盖回去。
    const current = options.currentConfig?.() ?? {};
    // ── Claude 模型全局禁用：面板保存时直接拒绝（provider/model 或视觉模型的任一项命中） ──
    if (validated.provider !== undefined || validated.model !== undefined) {
        const candProvider = validated.provider !== undefined ? validated.provider : current.provider;
        const candModel = validated.model !== undefined ? validated.model : current.model;
        if (isClaudeModel(candModel, candProvider)) {
            diag('config.set.reject', { reason: 'claude-blocked' });
            return rpcFailure(RPC_ERROR_CODES.configInvalid, CLAUDE_BLOCK_MESSAGE);
        }
    }
    if (validated.vision !== undefined) {
        const visionWire = isRecord(validated.vision) ? validated.vision : {};
        const curVision = isRecord(current.vision) ? current.vision : {};
        const candVisionProvider = visionWire.provider !== undefined ? visionWire.provider : curVision.provider;
        const candVisionModel = visionWire.model !== undefined ? visionWire.model : curVision.model;
        if (isClaudeModel(candVisionModel, candVisionProvider)) {
            diag('config.set.reject', { reason: 'claude-blocked-vision' });
            return rpcFailure(RPC_ERROR_CODES.configInvalid, CLAUDE_BLOCK_MESSAGE);
        }
    }
    let savedConfig;
    try {
        savedConfig = readProfileConfigValues(getProfileDir() ?? undefined);
    }
    catch { savedConfig = undefined; }
    for (const key of NESTED_MERGE_KEYS) {
        if (validated[key] === undefined)
            continue;
        const base = isRecord(savedConfig?.[key]) ? savedConfig[key] : current[key];
        validated[key] = { ...(isRecord(base) ? base : {}), ...validated[key] };
    }
    // 只写凭据：面板回显为空时保留已保存值（与平台 token 同款；要清除请在配置文件中删键）
    if (isRecord(validated.knowledge) && (validated.knowledge.embeddingApiKey === '' || validated.knowledge.embeddingApiKey === undefined)) {
        const prevK = isRecord(savedConfig?.knowledge) ? savedConfig.knowledge : (isRecord(current.knowledge) ? current.knowledge : {});
        if (typeof prevK.embeddingApiKey === 'string' && prevK.embeddingApiKey !== '') validated.knowledge.embeddingApiKey = prevK.embeddingApiKey;
    }
    // platforms 是「平台块」的嵌套对象：按平台深合并，且空 token 保留已保存值（面板不回显凭据）。
    if (validated.platforms !== undefined) {
        const savedPlatforms = isRecord(savedConfig?.platforms) ? savedConfig.platforms : (isRecord(current.platforms) ? current.platforms : {});
        const merged = {};
        for (const pid of PLATFORM_IDS) {
            const prev = isRecord(savedPlatforms[pid]) ? savedPlatforms[pid] : {};
            const incoming = isRecord(validated.platforms[pid]) ? validated.platforms[pid] : {};
            const next = { ...prev, ...incoming };
            if (incoming.token === '' && typeof prev.token === 'string' && prev.token !== '') next.token = prev.token;
            if (incoming.botToken === '' && typeof prev.botToken === 'string' && prev.botToken !== '') next.botToken = prev.botToken;
            if (incoming.accessToken === '' && typeof prev.accessToken === 'string' && prev.accessToken !== '') next.accessToken = prev.accessToken;
            merged[pid] = next;
        }
        validated.platforms = merged;
        if (payload.platformsManaged === undefined) validated.platformsManaged = true;
    }
    let persisted;
    try {
        const profileDir = getProfileDir() ?? undefined;
        const expectedAppId = options.boundAppId?.() ?? (typeof current.appId === 'string' ? current.appId : undefined);
        const { revision, appId } = readProfileAccessSnapshot(current.access, profileDir, expectedAppId);
        if (payload.expectedAppId !== (appId.length === 0 ? null : appId)) {
            diag('config.set.reject', { reason: 'accountChanged', expected: payload.expectedAppId, actual: appId });
            return rpcFailure(RPC_ERROR_CODES.accountChanged, 'QQ 账号已变化，请刷新配置后重试。');
        }
        if (validated.access !== undefined && payload.accessRevision !== revision) {
            diag('config.set.reject', { reason: 'accessConflict', sentRevision: payload.accessRevision, actualRevision: revision });
            return rpcFailure(RPC_ERROR_CODES.configConflict, new AccessConfigConflict().message);
        }
        // access 支持部分提交（只改一个模式/名单）时，其余键沿用当前生效值。
        // 否则 config.set('access', 部分对象) 会把未提交的键从 patch 里抹掉，
        // 表现为「只改白名单，结果 groupMode 变回默认」。
        if (validated.access !== undefined) {
            const savedAccess = readProfileAccessSnapshot(current.access, profileDir, expectedAppId).access;
            validated.access = { ...savedAccess, ...validated.access };
        }
        persisted = options.onUpdateConfig === undefined
            ? updateProfileConfig(validated, profileDir, undefined, validated.access === undefined ? undefined : { revision, fallback: current.access, appId: expectedAppId })
            : options.onUpdateConfig(validated);
    }
    catch (error) {
        if (error instanceof AccessConfigConflict) {
            return rpcFailure(RPC_ERROR_CODES.configConflict, error.message);
        }
        logger.warn?.('config.set 落盘失败: ' + (error instanceof Error ? error.message : String(error)));
        return rpcFailure(RPC_ERROR_CODES.configPersistFailed, '无法写入配置，请检查 profile 配置文件是否可写。');
    }
    if (!persisted) {
        diag('config.set.not-persisted', { keys: Object.keys(validated) });
        return rpcFailure(RPC_ERROR_CODES.configPersistFailed, '无法定位 profile 目录或写入失败（写入窗口内文件被改动？请重试）');
    }
    let after = null;
    try {
        if (typeof options.onAfterSave === 'function') after = await options.onAfterSave(validated);
    }
    catch (error) {
        after = { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
    const reload = after && after.ok === true
        ? { scheduled: true, entryId: after.entryId || '' }
        : { scheduled: false, error: (after && after.error) || '宿主未提供自动重载' };
    logger.info('配置已保存，插件将自动重载');
    return rpcOk({ ok: true, message: reload.scheduled ? '配置已保存，插件正在自动重载（进行中的机器人会话将重置）' : '配置已保存；自动重载不可用，请重启 DSH 生效', reload });
}
//# sourceMappingURL=config-routes.js.map