/**
 * platform/settings — 多平台配置解析（唯一真源）
 *
 * 新配置：config.platforms.{qq,onebot11,telegram,satori,discord,matrix} = { enabled, 凭据, owners }
 * 旧配置：platform 单选 + onebotWsUrl / onebotToken / telegramBotToken / satoriWsUrl / satoriToken
 *
 * 规则：
 *   · platformsManaged === true → 以 platforms.*.enabled 为准，允许同时在线；
 *   · 否则按旧 platform 单选语义推导（qq 默认，none 不启动），保证升级零行为变化；
 *   · 凭据与 owners 在两种模式下都有 legacy 兜底（旧 profile 不改也能继续跑）。
 */
export const PLATFORM_IDS = ['qq', 'onebot11', 'telegram', 'satori', 'discord', 'matrix'];

export const PLATFORM_LABELS = { qq: 'QQ 官方', onebot11: 'OneBot11', telegram: 'Telegram', satori: 'Satori', discord: 'Discord', matrix: 'Matrix' };

export const PLATFORM_DEFAULT = {
  qq: { enabled: true, owners: [] },
  onebot11: { enabled: false, wsUrl: '', token: '', selfId: '', reconnectMs: 3000, timeoutMs: 15000, heartbeatTimeoutMs: 60000, owners: [] },
  telegram: { enabled: false, botToken: '', pollTimeoutSec: 50, apiTimeoutMs: 25000, owners: [] },
  satori: { enabled: false, wsUrl: '', token: '', pingIntervalMs: 10000, reconnectMs: 2000, owners: [] },
  discord: { enabled: false, botToken: '', reconnectMs: 3000, apiTimeoutMs: 15000, owners: [] },
  matrix: { enabled: false, homeserver: '', accessToken: '', userId: '', syncTimeoutMs: 30000, owners: [] },
};

function obj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
function str(v) { return String(v ?? '').trim(); }
/** 整数配置：非法/缺省回落默认值，并压回安全区间（配置校验之外的第二道闸） */
function intOf(v, def, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function list(v) {
  const out = [];
  for (const item of Array.isArray(v) ? v : []) {
    const s = str(item);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** 某个平台的主人名单：platforms.<id>.owners 优先，回落 ownersByPlatform / 旧 ownerIds(qq) */
function ownersOf(config, id) {
  const raw = obj(config && config.platforms);
  const block = obj(raw[id]);
  const direct = list(block.owners);
  if (direct.length > 0) return direct;
  const by = obj(config && config.ownersByPlatform);
  const legacy = list(by[id]);
  if (legacy.length > 0) return legacy;
  if (id === 'qq') return list(config && config.ownerIds);
  return [];
}

/**
 * 把新旧两种配置统一成平台描述。
 * @returns {{managed:boolean, qq:object, onebot11:object, telegram:object, satori:object}}
 */
export function resolvePlatforms(config = {}) {
  const c = obj(config);
  const raw = obj(c.platforms);
  const managed = c.platformsManaged === true;
  const legacy = str(c.platform) || 'qq';
  const blockOf = (id) => obj(raw[id]);

  const qqBlock = blockOf('qq');
  const qq = {
    id: 'qq', label: PLATFORM_LABELS.qq,
    enabled: managed ? qqBlock.enabled !== false : legacy === 'qq',
    appId: str(c.appId), appSecret: str(c.appSecret),
    owners: ownersOf(c, 'qq'),
    capabilities: { markdown: true, card: true, keyboard: true, quote: true, mention: true, recall: true, mute: true, voice: true, file: true, video: true, passiveReply: true },
  };

  const obBlock = blockOf('onebot11');
  const onebot11 = {
    id: 'onebot11', label: PLATFORM_LABELS.onebot11,
    enabled: managed ? obBlock.enabled === true : legacy === 'onebot11',
    wsUrl: str(obBlock.wsUrl || c.onebotWsUrl),
    token: str(obBlock.token || c.onebotToken),
    selfId: str(obBlock.selfId || c.onebotSelfId),
    reconnectMs: intOf(obBlock.reconnectMs, 3000, 500, 60000),
    timeoutMs: intOf(obBlock.timeoutMs, 15000, 1000, 60000),
    heartbeatTimeoutMs: intOf(obBlock.heartbeatTimeoutMs, 60000, 5000, 600000),
    owners: ownersOf(c, 'onebot11'),
    capabilities: { markdown: false, card: false, keyboard: false, quote: true, mention: true, recall: true, mute: true, voice: true, file: true, video: true, passiveReply: false },
  };

  const tgBlock = blockOf('telegram');
  const telegram = {
    id: 'telegram', label: PLATFORM_LABELS.telegram,
    enabled: managed ? tgBlock.enabled === true : legacy === 'telegram',
    botToken: str(tgBlock.botToken || c.telegramBotToken),
    pollTimeoutSec: intOf(tgBlock.pollTimeoutSec, 50, 5, 120),
    apiTimeoutMs: intOf(tgBlock.apiTimeoutMs, 25000, 1000, 120000),
    owners: ownersOf(c, 'telegram'),
    capabilities: { markdown: false, card: false, keyboard: false, quote: true, mention: true, recall: true, mute: false, voice: true, file: true, video: true, passiveReply: false },
  };

  const saBlock = blockOf('satori');
  const satori = {
    id: 'satori', label: PLATFORM_LABELS.satori,
    enabled: managed ? saBlock.enabled === true : legacy === 'satori',
    wsUrl: str(saBlock.wsUrl || c.satoriWsUrl),
    token: str(saBlock.token || c.satoriToken),
    pingIntervalMs: intOf(saBlock.pingIntervalMs, 10000, 1000, 120000),
    reconnectMs: intOf(saBlock.reconnectMs, 2000, 500, 60000),
    owners: ownersOf(c, 'satori'),
    capabilities: { markdown: false, card: false, keyboard: false, quote: true, mention: true, recall: true, mute: true, voice: true, file: true, video: true, passiveReply: false },
  };

  const dcBlock = blockOf('discord');
  const discord = {
    id: 'discord', label: PLATFORM_LABELS.discord,
    enabled: managed ? dcBlock.enabled === true : legacy === 'discord',
    botToken: str(dcBlock.botToken || c.discordBotToken),
    reconnectMs: intOf(dcBlock.reconnectMs, 3000, 500, 60000),
    apiTimeoutMs: intOf(dcBlock.apiTimeoutMs, 15000, 1000, 120000),
    owners: ownersOf(c, 'discord'),
    capabilities: { markdown: true, card: false, keyboard: false, quote: true, mention: true, recall: true, mute: false, voice: false, file: true, video: true, edit: true, thread: true, reaction: true, pin: false, passiveReply: false },
  };

  const mxBlock = blockOf('matrix');
  const matrix = {
    id: 'matrix', label: PLATFORM_LABELS.matrix,
    enabled: managed ? mxBlock.enabled === true : legacy === 'matrix',
    homeserver: str(mxBlock.homeserver || c.matrixHomeserver),
    accessToken: str(mxBlock.accessToken || c.matrixAccessToken),
    userId: str(mxBlock.userId || c.matrixUserId),
    syncTimeoutMs: intOf(mxBlock.syncTimeoutMs, 30000, 0, 60000),
    owners: ownersOf(c, 'matrix'),
    capabilities: { markdown: false, card: false, keyboard: false, quote: true, mention: true, recall: true, mute: false, voice: true, file: true, video: true, edit: true, thread: true, reaction: true, pin: true, passiveReply: false },
  };

  return { managed, qq, onebot11, telegram, satori, discord, matrix };
}

/** 当前启用平台 id 列表（保持稳定顺序） */
export function enabledPlatformIds(config = {}) {
  const r = resolvePlatforms(config);
  return PLATFORM_IDS.filter((id) => r[id].enabled === true);
}

/** 某个平台是否具备启动条件（QQ 需要 appId+appSecret；其他平台必填项） */
export function platformReady(config, id) {
  const p = resolvePlatforms(config)[id];
  if (!p) return { ok: false, error: '未知平台：' + id };
  if (id === 'qq') {
    if (!p.appId || !p.appSecret) return { ok: false, error: 'QQ 凭据未配置' };
    return { ok: true };
  }
  if (id === 'onebot11') {
    if (!p.wsUrl || !p.token) return { ok: false, error: 'OneBot11 需要 WebSocket 地址与 token（空 token 拒绝启动）' };
    return { ok: true };
  }
  if (id === 'telegram') return p.botToken ? { ok: true } : { ok: false, error: 'Telegram 需要 Bot Token' };
  if (id === 'satori') {
    if (!p.wsUrl || !p.token) return { ok: false, error: 'Satori 需要 WebSocket 地址与 token（空 token 拒绝启动）' };
    return { ok: true };
  }
  if (id === 'discord') return p.botToken ? { ok: true } : { ok: false, error: 'Discord 需要 Bot Token' };
  if (id === 'matrix') {
    if (!p.homeserver || !p.accessToken || !p.userId) return { ok: false, error: 'Matrix 需要 homeserver、access_token 与 userId（空 token 拒绝启动）' };
    return { ok: true };
  }
  return { ok: false, error: '未知平台' };
}

/** 平台账号标识（会话命名空间用；QQ 用 appId，其他平台用自身 id/可选 selfId） */
export function platformAccountId(config, id) {
  const p = resolvePlatforms(config)[id];
  if (id === 'qq') return str(p && p.appId) || 'qq';
  if (id === 'onebot11') return str(p && p.selfId) || 'onebot11';
  return id;
}

/** 给某个平台构造 manager/outbound 用的 config（platform 固定、ownerIds 为该平台主人） */
export function managerConfigForPlatform(config, id) {
  const p = resolvePlatforms(config)[id] || {};
  return {
    ...config,
    platform: id,
    appId: platformAccountId(config, id),
    ownerIds: Array.isArray(p.owners) ? p.owners.slice() : [],
  };
}

/** 给面板回显的脱敏平台配置（凭据只返回是否已设置，不回显明文） */
export function platformWireConfig(config = {}) {
  const r = resolvePlatforms(config);
  const out = {};
  for (const id of PLATFORM_IDS) {
    const p = r[id];
    const base = { enabled: p.enabled, owners: Array.isArray(p.owners) ? p.owners.slice() : [] };
    if (id === 'qq') out[id] = { ...base, appId: p.appId, hasSecret: Boolean(p.appSecret) };
    else if (id === 'onebot11') out[id] = { ...base, wsUrl: p.wsUrl, hasToken: Boolean(p.token), selfId: p.selfId, reconnectMs: p.reconnectMs, timeoutMs: p.timeoutMs, heartbeatTimeoutMs: p.heartbeatTimeoutMs };
    else if (id === 'telegram') out[id] = { ...base, hasToken: Boolean(p.botToken) };
    else if (id === 'discord') out[id] = { ...base, hasToken: Boolean(p.botToken), reconnectMs: p.reconnectMs, apiTimeoutMs: p.apiTimeoutMs };
    else if (id === 'matrix') out[id] = { ...base, homeserver: p.homeserver, hasToken: Boolean(p.accessToken), userId: p.userId, syncTimeoutMs: p.syncTimeoutMs };
    else out[id] = { ...base, wsUrl: p.wsUrl, hasToken: Boolean(p.token) };
  }
  return out;
}

export default { PLATFORM_IDS, PLATFORM_LABELS, PLATFORM_DEFAULT, resolvePlatforms, enabledPlatformIds, platformReady, platformAccountId, managerConfigForPlatform, platformWireConfig };
