/**
 * middleware/addressee — 群聊里「这条是不是在叫我」的确定性判定
 *
 * 只认三类可验证的信号（顺序固定）：
 *   1. 被 @：官方 GROUP_AT_MESSAGE_CREATE / mentions[].is_you / <@appId> 标记
 *   2. 名字：当前群生效人格名 + persona-aliases.json 里的称呼
 *      （如「爱莉希雅」「爱莉」），以及机器人 QQ 账号昵称
 *   3. 明确引用机器人的上一条消息（quote-ref 反查 senderId === 机器人 openid）
 *
 * 为什么不用自然语言/语义猜：猜错了就是插话；判定必须是确定性的、可测试的。
 * 这段判定在 mentionGate 之前装进 followup-window 的开窗逻辑 ——
 * 被点名就开 5 分钟 / 2 轮追问窗，窗内同群同人接着说不用再点名。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { resolveBotRoot } from '../shared/utils.js';
import { isBotSentRef, findSentRefByText } from '../transport/msgid-cache.js';

/** 允许被当作「名字」的短变体（1 个字的名字容易误命中，不纳入）。 */
const MIN_NAME_LEN = 2;

/**
 * 读取该工作区的称呼表。
 *
 * 候选路径：
 *   · {workspace}/Bot/人格/persona-aliases.json（当前数据布局）
 *   · {workspace}/人格/persona-aliases.json（cwd 已是 Bot 时）
 *   · {workspace}/Bot/人格/角色卡/*.md 的文件名（标题也算名字）
 *
 * 文件指纹（mtime+size）变化即重读；人格切换/改称呼后下一条消息就生效。
 *
 * @param {string} workspace
 * @returns {{defaultPersona:string, byGroup:object, aliases:object}}
 */
function readPersonaTables(workspace) {
  const ws = String(workspace || process.cwd());
  const botRoot = resolveBotRoot(ws);
  const personaRoots = [join(botRoot, '人格'), join(ws, '人格')];
  const root = personaRoots.find((p) => existsSync(join(p, 'persona-config.json'))) ?? personaRoots[0];
  const readJson = (file, fallback) => {
    try { return JSON.parse(readFileSync(file, 'utf8')) ?? fallback; } catch { return fallback; }
  };
  const config = readJson(join(root, 'persona-config.json'), {});
  const aliases = readJson(join(root, 'persona-aliases.json'), {});
  return {
    root,
    config: config && typeof config === 'object' ? config : {},
    aliases: aliases && typeof aliases === 'object' ? aliases : {},
  };
}

/**
 * 当前群生效的人格名（byGroup 覆盖 > defaultPersona）。
 *
 * @param {{config:object}} p
 * @param {string} gid
 * @returns {string}
 */
export function personaOfGroup(p, gid) {
  const cfg = p?.config ?? {};
  const byGroup = cfg.byGroup && typeof cfg.byGroup === 'object' ? cfg.byGroup : {};
  return String(byGroup[String(gid || '')] || cfg.defaultPersona || '').trim();
}

/**
 * 某个称呼集合：人格名 + aliases[人格名] + 角色卡文件名。
 *
 * @param {{root:string, config:object, aliases:object}} p
 * @param {string} persona
 * @returns {string[]}
 */
export function namesOfPersona(p, persona) {
  const out = new Set();
  const add = (s) => { const v = String(s ?? '').trim(); if (v.length >= MIN_NAME_LEN) out.add(v); };
  add(persona);
  const extra = p?.aliases?.[persona];
  if (Array.isArray(extra)) for (const a of extra) add(a);
  // 角色卡文件名：人格卡标题也常被群友当名字叫
  try {
    const dir = join(p.root, String(p.config?.personasDir || '角色卡'));
    for (const n of readdirSafe(dir)) {
      if (n.endsWith('.md') && !n.startsWith('_')) add(n.slice(0, -3));
    }
  } catch { /* 目录不可读不影响已有人格名 */ }
  return [...out];
}

function readdirSafe(dir) {
  try { return readdirSync(dir); } catch { return []; }
}

/**
 * 读取机器人账号昵称（.qqbot/bot-self.json 的 username）。
 *
 * 两处候选：{workspace}/Bot/dshqqbot/.qqbot/bot-self.json（旧数据布局）、
 * {workspace}/Bot/用户数据/.qqbot/bot-self.json（新数据布局）。
 * 只作为人格名的补充——群里很多人直接叫头像上的昵称。
 *
 * @param {string} workspace
 * @returns {string}
 */
export function accountNameOf(workspace) {
  const ws = String(workspace || process.cwd());
  const botRoot = resolveBotRoot(ws);
  const candidates = [
    join(botRoot, 'dshqqbot', '.qqbot', 'bot-self.json'),
    join(botRoot, '用户数据', '.qqbot', 'bot-self.json'),
    join(ws, '.qqbot', 'bot-self.json'),
  ];
  for (const file of candidates) {
    try {
      const j = JSON.parse(readFileSync(file, 'utf8'));
      const name = String(j?.username ?? '').trim();
      if (name.length >= MIN_NAME_LEN) return name;
    } catch { /* 下一个 */ }
  }
  return '';
}

/** 名字是否出现在正文里（短名字无词界限制，直接 includes）。 */
export function textCallsName(text, names) {
  const t = String(text ?? '');
  if (!t) return false;
  for (const n of names || []) {
    if (n && t.includes(n)) return true;
  }
  return false;
}

/** 正文是否包含 @机器人 的三种官方标记。 */
export function textMentionsBot(content, appId) {
  const t = String(content ?? '');
  if (!t) return false;
  if (/<@!?[^>]+>|qqbot-at-user/.test(t)) {
    // 只有 @ 的是本机器人才算
    if (appId) {
      const esc = String(appId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('<@!?' + esc + '>').test(t) || t.includes('qqbot-at-user');
    }
    return true;
  }
  return false;
}

/**
 * 是否明确 @ 了机器人（官方权威字段优先）。
 *
 * @param {object} msg SDK 消息对象
 * @param {string} appId
 * @returns {boolean}
 */
export function wasMentioned(msg, appId) {
  if (!msg) return false;
  if (msg.rawEventType === 'GROUP_AT_MESSAGE_CREATE') return true;
  if (Array.isArray(msg.mentions) && msg.mentions.some((m) => m?.is_you === true)) return true;
  return textMentionsBot(msg.content, appId);
}

/**
 * 构造 followup-window 的 addressedBy 钩子。
 *
 * 返回函数：ctx → boolean（这条消息是否在叫机器人）。
 * 为了性能，按（工作区 + 人格配置指纹）缓存命名表；每条消息只做一次纯字符串 includes。
 *
 * @param {{workspace:string, appId:string, logger?:object}} p
 * @returns {(ctx:object) => boolean}
 */
export function createAddressedBy({ workspace, appId, logger } = {}) {
  const ws = String(workspace || process.cwd());
  let cache = null;
  let cacheAt = 0;
  /** 30 秒内复用；FUSE 上每次 stat 也有成本。人格切换最多晚 30 秒生效。 */
  const REVALIDATE_MS = 30000;

  function loadCache() {
    const now = Date.now();
    if (cache && now - cacheAt < REVALIDATE_MS) return cache;
    const p = readPersonaTables(ws);
    const accounts = accountNameOf(ws);
    cache = { p, accounts, byGroupNames: new Map(), checkedAt: now };
    cacheAt = now;
    return cache;
  }

  function namesForGroup(gid) {
    const c = loadCache();
    const key = String(gid || '');
    if (c.byGroupNames.has(key)) return c.byGroupNames.get(key);
    const persona = personaOfGroup(c.p, key);
    const names = new Set(namesOfPersona(c.p, persona));
    if (c.accounts) names.add(c.accounts);
    // 所有人格名都算？不算。只认当前群生效人格 + 账号昵称，避免群里叫别的角色名也触发。
    const arr = [...names];
    c.byGroupNames.set(key, arr);
    return arr;
  }

  return function addressedBy(ctx) {
    try {
      const msg = ctx?.message ?? {};
      if (msg.kind !== 'group' && !msg.groupOpenid) return false;
      if (wasMentioned(msg, appId)) return true;
      // 引用回复：被引用的那条是机器人发的 → 视为在跟机器人说话
      try {
        const q = ctx?.state?.quote;
        const entry = q?.entry;
        if (entry && entry.isBot === true) return true;
        // quote-ref 的 entry 可能没有 isBot（缓存来自旧消息），用 bot 自身 openid 判断
        if (entry && entry.senderId && appId && String(entry.senderId) === String(appId)) return true;
        // 机器人自己发的消息不进 quoteRef store（只记录收到的消息；SDK messageFilter
        // skipSelfEcho=false 会收到自己的回声但 quoteRef 记录的是收到的、含机器人回声）。
        // 所以用发消息响应 ext_info.ref_idx 的缓存反查：refKey 命中即视为引用机器人。
        const refKey = q?.refKey ? String(q.refKey) : '';
        const gid0 = String(msg.groupOpenid ?? msg.groupId ?? ctx?.replyTarget?.targetId ?? '');
        if (refKey && gid0 && isBotSentRef('group', gid0, refKey)) return true;
        // 引用索引对不上时用被引用正文反查：引用机器人消息 = 在跟机器人说话，不用 @ 也要入站。
        if (gid0 && findSentRefByText('group', gid0, q?.text)) return true;
      } catch { /* quote 不可用就跳过 */ }
      const gid = String(msg.groupOpenid ?? msg.groupId ?? ctx?.replyTarget?.targetId ?? '');
      const text = String(msg.content ?? '');
      return textCallsName(text, namesForGroup(gid));
    } catch (error) {
      logger?.debug?.('[addressee] 判定失败：' + (error instanceof Error ? error.message : String(error)));
      return false;
    }
  };
}

export default { createAddressedBy, wasMentioned, textCallsName, textMentionsBot, personaOfGroup, namesOfPersona, accountNameOf };
