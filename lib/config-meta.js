/**
 * 配置描述：把 lib/config.js 的 Schema 转成面板可渲染的元数据。
 *
 * 单一真相：类型/默认值/范围/枚举/描述全部从 ConfigSchema 取；
 * 这里只补「分组 / 层级 / 展示面 / 中文名 / 中文描述」这类 schema 不表达的意图。
 * 客户端不再手抄默认值，也不再维护 EDITABLE_KEYS 的字段表单。
 */
import { ConfigSchema } from "./config.js";
import { FIELD_LABELS, ENUM_VALUE_LABELS, DESCRIPTION_OVERRIDES } from "./config-labels.js";

/** 面板配置分组（标准 10 组，全部在「设置中心」展示） */
export const CONFIG_GROUPS = [
    { id: "access", label: "权限与访问", domain: "settings", order: 10, desc: "谁能用、主人怎么认、哪些工具可用。" },
    { id: "chat", label: "对话与回复", domain: "settings", order: 20, desc: "怎么回：回复判定、@ 与引用、分条与发送节奏、追问窗口、新人欢迎。" },
    { id: "session", label: "会话与运行", domain: "settings", order: 25, desc: "会话生命周期：消息处理方式、超时、队列、历史缓存、上下文注入与主动推送。" },
    { id: "model", label: "模型与提示词", domain: "settings", order: 30, desc: "模型提供方、模型、预设、思考强度与补充提示词。" },
    { id: "media", label: "媒体与文件", domain: "settings", order: 40, desc: "图片/视频下载、视觉识别、附件发送与最近媒体回看。" },
    { id: "platform", label: "平台与接入", domain: "settings", order: 50, desc: "平台超时、重连与探测端口；凭据在各平台页填写。" },
    { id: "data", label: "数据与存储", domain: "settings", order: 60, desc: "备份上限、数据目录、工作目录、入站去重与离线队列。" },
    { id: "knowledge", label: "知识记忆", domain: "settings", order: 62, desc: "共享知识库与资料自动扫描（QQ 端 /知识 与面板共用）。" },
    { id: "logs", label: "日志与诊断", domain: "settings", order: 68, desc: "结构化日志、诊断日志轮转与调试开关。" },
    { id: "system", label: "系统与维护", domain: "settings", order: 70, desc: "模块系统：启用、默认启用与自动安装。" },
];

/** 顶层键 → 配置组 */
const GROUP_OF_KEY = {
    access: "access", ownerPolicy: "access", toolsRead: "access", toolsWrite: "access", toolsPlay: "access", pairing: "access",
    requireMention: "chat", replyGate: "chat", mentionReply: "chat", quoteReply: "chat",
    replyFormat: "chat", atStyle: "chat",
    messageSplit: "chat", messageSplitMax: "chat", textChunkBytes: "chat", textChunkLimit: "chat",
    streaming: "chat", newcomer: "chat", send: "chat",
    followupEnabled: "chat", followupWindowMin: "chat", followupMaxTurns: "chat", followupClosingHints: "chat",
    messageHandlingMode: "session", processingTimeoutMs: "session", askTimeoutMs: "session",
    sessionIdleTimeout: "session", historyLimit: "session", maxQueue: "session",
    personaCompactAfter: "session", showToolResults: "session", suppressRuntimeContext: "session",
    autoSessionTitle: "session", proactiveDelivery: "session",
    provider: "model", model: "model", preset: "model", reasoningEffort: "model",
    groupPrompt: "model", directPrompt: "model", llm: "model",
    media: "media", vision: "media", imageGen: "media", sendFile: "media", recentMedia: "media",
    platforms: "platform", qq: "platform", onebot: "platform",
    backup: "data", dataRoot: "data", dedup: "data", outbox: "data", cwd: "data",
    modulesEnabled: "system", modulesDefaultEnabled: "system", modulesAutoInstall: "system",
    debug: "logs", knowledge: "knowledge", logging: "logs", diag: "logs",
    appId: "platform", appSecret: "platform", ownerIds: "platform",
    platform: "platform", platformsManaged: "platform",
    onebotWsUrl: "platform", onebotToken: "platform", telegramBotToken: "platform",
    satoriWsUrl: "platform", satoriToken: "platform", ownersByPlatform: "platform",
    discordBotToken: "platform", matrixHomeserver: "platform", matrixAccessToken: "platform", matrixUserId: "platform",
};

/** 层级覆盖：basic=默认显示；advanced=折叠；danger=需确认 */
const TIER_OF_KEY = {
    requireMention: "advanced", textChunkLimit: "advanced", suppressRuntimeContext: "advanced",
    followupClosingHints: "advanced", sessionIdleTimeout: "advanced", historyLimit: "advanced",
    maxQueue: "advanced", processingTimeoutMs: "advanced", askTimeoutMs: "advanced",
    recentMedia: "advanced", send: "advanced",
    cwd: "advanced", llm: "danger",
    sendFile: "advanced",
    qq: "advanced", onebot: "advanced", proactiveDelivery: "advanced",
    "platforms.telegram.pollTimeoutSec": "advanced", "platforms.telegram.apiTimeoutMs": "advanced",
    "platforms.satori.pingIntervalMs": "advanced", "platforms.satori.reconnectMs": "advanced",
    "platforms.discord.reconnectMs": "advanced", "platforms.discord.apiTimeoutMs": "advanced", "platforms.matrix.syncTimeoutMs": "advanced",
    backup: "advanced", dataRoot: "danger", dedup: "danger", outbox: "advanced",
    modulesEnabled: "danger", modulesDefaultEnabled: "advanced", modulesAutoInstall: "advanced",
    diag: "advanced",
};

/** 不在设置中心直接编辑的键（由绑定/主人页或平台页负责） */
const SURFACE_OF_KEY = {
    appId: "account", appSecret: "account", ownerIds: "account",
    platform: "platform", platformsManaged: "platform", platforms: "platform",
    "platforms.telegram.pollTimeoutSec": "config", "platforms.telegram.apiTimeoutMs": "config",
    "platforms.satori.pingIntervalMs": "config", "platforms.satori.reconnectMs": "config",
    onebotWsUrl: "platform", onebotToken: "platform", telegramBotToken: "platform",
    satoriWsUrl: "platform", satoriToken: "platform", ownersByPlatform: "platform",
    "platforms.discord.reconnectMs": "config", "platforms.discord.apiTimeoutMs": "config", "platforms.matrix.syncTimeoutMs": "config",
    discordBotToken: "platform", matrixHomeserver: "platform", matrixAccessToken: "platform", matrixUserId: "platform",
};

function zhOf(meta) {
    const d = meta && meta.description;
    return d && typeof d === "object" ? String(d.zh || d.en || "") : "";
}

function labelOf(description, fallback) {
    const s = String(description || "").split(/[：:（(]/)[0].trim();
    return s || fallback;
}

function unionValues(node) {
    const list = Array.isArray(node.list) ? node.list : [];
    const out = [];
    for (const ref of list) {
        if (ref && typeof ref.value !== "undefined") { out.push(ref.value); continue; }
        const refs = ref && ref.refs ? Object.values(ref.refs) : [];
        for (const n of refs) if (n && typeof n.value !== "undefined") out.push(n.value);
    }
    return out;
}

function serialize(node, path, fallbackGroup, fallbackTier, orderSeed, fallbackSurface = "config") {
    if (!node) return null;
    const rawDescription = zhOf(node.meta);
    const description = DESCRIPTION_OVERRIDES[path] || rawDescription;
    const type = node.type;
    const group = GROUP_OF_KEY[path] || fallbackGroup || "system";
    const tier = TIER_OF_KEY[path] || fallbackTier || "basic";
    const surface = SURFACE_OF_KEY[path] || fallbackSurface;
    const label = FIELD_LABELS[path] || labelOf(description, path);
    const base = { path, group, tier, surface, order: orderSeed, description, label };
    if (type === "object") {
        const children = [];
        let i = 0;
        for (const [key, child] of Object.entries(node.dict || {})) {
            children.push(serialize(child, path + "." + key, group, tier, orderSeed * 100 + (++i), surface));
        }
        return { ...base, type: "object", default: node.meta?.default, fields: children };
    }
    if (type === "array") {
        return { ...base, type: "array", default: node.meta?.default, item: serialize(node.inner, path + "[]", group, tier, 0, surface) };
    }
    if (type === "union") {
        const values = unionValues(node);
        const map = ENUM_VALUE_LABELS[path] || {};
        return { ...base, type: "enum", default: node.meta?.default, values, valueLabels: values.map((v) => ({ value: v, label: map[v] || String(v) })) };
    }
    if (type === "const") {
        return { ...base, type: "const", default: node.value };
    }
    return {
        ...base,
        type,
        default: node.meta?.default,
        min: node.meta?.min,
        max: node.meta?.max,
        pattern: node.meta?.pattern?.source,
        multiline: /Prompt|prompt/.test(path),
    };
}

/** 供 config.describe RPC 使用：不返回任何当前值或凭据，只返回结构元数据。 */
export function describeConfigSchema() {
    const root = ConfigSchema.dict || {};
    const fields = [];
    let i = 0;
    for (const [key, node] of Object.entries(root)) {
        fields.push(serialize(node, key, GROUP_OF_KEY[key], TIER_OF_KEY[key], ++i));
    }
    return { version: 1, groups: CONFIG_GROUPS, fields };
}

export default { CONFIG_GROUPS, describeConfigSchema };
