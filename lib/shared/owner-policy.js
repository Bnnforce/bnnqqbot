/**
 * shared/owner-policy — 主人身份的统一判定
 *
 * 之前两套口径打架：
 *   · base.policy / 工具 读 config.ownerIds（cordis.patch.yml）
 *   · account-service / 配对面板 读 MemberStore.owners（members-<appId>.json）
 * 结果：面板里加的主人工具不认，配置里的主人面板看不到。
 *
 * 现在统一到这里：
 *   owners = resolveOwnerIds({ configOwners, memberOwners, source })
 *   source = 'merge'（默认，两边并集）| 'config'（只认配置）| 'members'（只认名单）
 *
 * 单一判定函数，base / 模块 / 工具 / 面板 / 配对全部走它。
 * 纯函数、零 node 依赖（客户端可内联校验同一套枚举）。
 *
 * @module dsh-bnnqqbot/shared/owner-policy
 */

/** 可选的识别来源。 */
export const OWNER_SOURCES = Object.freeze(['merge', 'config', 'members']);

/** 默认策略：两边并集 + 给主人消息打标记。 */
export const OWNER_POLICY_DEFAULTS = Object.freeze({ source: 'merge', markOwner: true });

/** 来源的中文说明（面板/错误文案共用）。 */
export const OWNER_SOURCE_LABELS = Object.freeze({
  merge: '配置 + 名单（并集）',
  config: '仅配置文件 ownerIds',
  members: '仅面板名单（配对/手动添加）',
});

/**
 * openid 归一化：trim + 大写。
 *
 * 为什么需要：QQ 官方 openid 是大写十六进制，但从面板手填 / 配对回填 / 旧配置里
 * 进来的可能是小写或带空格。以前 isOwner / ownerSourceOf 用严格字符串相等，
 * 大小写不一致的主人会被静默判成「陌生人」（权限、★主人标记、卡按钮门禁全失效）。
 * 只折叠大小写与首尾空白，不改内容，返回给面板的名单仍是原样。
 */
export function normalizeOwnerId(id) {
  return String(id ?? '').trim().toUpperCase();
}

/** 两个 openid 是否同一个（大小写/空白不敏感） */
export function sameOwnerId(a, b) {
  const x = normalizeOwnerId(a);
  return x !== '' && x === normalizeOwnerId(b);
}

function listOf(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const item of value) {
    const s = String(item ?? '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/**
 * 归一化 ownerPolicy（非法值回默认，不抛错——配置热改时不能让插件起不来）。
 *
 * @param {unknown} raw
 * @returns {{source:'merge'|'config'|'members', markOwner:boolean}}
 */
export function normalizeOwnerPolicy(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const source = OWNER_SOURCES.includes(String(src.source)) ? String(src.source) : OWNER_POLICY_DEFAULTS.source;
  return { source, markOwner: src.markOwner !== false };
}

/**
 * 解析最终主人名单。
 *
 * @param {{configOwners?:string[], memberOwners?:string[], source?:string}} p
 * @returns {string[]}
 */
export function resolveOwnerIds({ configOwners = [], memberOwners = [], source = 'merge' } = {}) {
  const cfg = listOf(configOwners);
  const mem = listOf(memberOwners);
  const s = OWNER_SOURCES.includes(String(source)) ? String(source) : 'merge';
  if (s === 'config') return cfg;
  if (s === 'members') return mem;
  return listOf([...cfg, ...mem]);
}

/**
 * 某个 openid 的来源：config / members / both / ''（不是主人）。
 *
 * @param {string} id
 * @param {{configOwners?:string[], memberOwners?:string[]}} p
 * @returns {'config'|'members'|'both'|''}
 */
export function ownerSourceOf(id, { configOwners = [], memberOwners = [] } = {}) {
  const key = normalizeOwnerId(id);
  if (!key) return '';
  const inCfg = listOf(configOwners).some((x) => normalizeOwnerId(x) === key);
  const inMem = listOf(memberOwners).some((x) => normalizeOwnerId(x) === key);
  if (inCfg && inMem) return 'both';
  if (inCfg) return 'config';
  if (inMem) return 'members';
  return '';
}

/**
 * 造一个活体解析器：每次调用都读最新来源（配置热改 / 面板增删立刻生效）。
 *
 * @param {{configOwners?:Function|string[], memberOwners?:Function|string[], policy?:Function|object}} p
 */
export function createOwnerResolver({ configOwners = () => [], memberOwners = () => [], policy = () => ({}) } = {}) {
  const readList = (v) => listOf(typeof v === 'function' ? v() : v);
  const readPolicy = () => normalizeOwnerPolicy(typeof policy === 'function' ? policy() : policy);
  const snapshot = () => {
    const cfg = readList(configOwners);
    const mem = readList(memberOwners);
    const pol = readPolicy();
    return {
      config: cfg,
      members: mem,
      policy: pol,
      list: resolveOwnerIds({ configOwners: cfg, memberOwners: mem, source: pol.source }),
    };
  };
  return {
    snapshot,
    owners: () => snapshot().list,
    policy: () => snapshot().policy,
    isOwner: (id) => {
      const key = normalizeOwnerId(id);
      return key !== '' && snapshot().list.some((x) => normalizeOwnerId(x) === key);
    },
    sourceOf: (id) => {
      const s = snapshot();
      return ownerSourceOf(id, { configOwners: s.config, memberOwners: s.members });
    },
  };
}
