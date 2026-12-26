/**
 * base/index — 基础层统一装配（完整版）
 *
 * 目标（主人要求）：**后面开发者往里补东西时，不要发现少东西**。
 *
 * 提供：
 *   数据：store（原子 IO / 锁 / 注册表 / kindDir / listKind）
 *   事件：bus（message / member_join / member_leave / tick）
 *   调度：scheduler（注册 / 执行 / 历史）
 *   LLM ：llm（路由 / 超时 / 收集文本）
 *   账本：ledger（pay / refund / award / balance + 每日上限）
 *   权限：policy（self / owner / system）
 *   标题：sessionTitle（群名 → 会话标题）
 *   回复：replyStyle（引用回敬 / @回敬）
 *   维护：maintenance（清理 / 巡检）
 *   管理：admin（面板用的 status / content / logs / paths / selftest / audit）
 *   校验：valid（assertId 等）
 *   日志：log
 *
 * 依赖方向：模块 → 本层 → 官方基础设施。**本层不 import 任何模块**。
 */
import { join, dirname, resolve } from 'node:path';
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolveBotRoot } from '../shared/utils.js';
import { PLUGIN_HOME } from '../shared/dirs.js';
import { createOwnerResolver } from '../shared/owner-policy.js';
import { readMemberOwners } from '../shared/member-owners.js';
import { readRules, saveRules as saveRulesFile, rulesInfo as rulesInfoOf } from '../rules/store.js';
import { gateOf } from '../rules/engine.js';
import { createStore, loadRegistry, ensureRegistry } from './store.js';
import { groupDirsOf, groupDirName } from './group-key.js';
import { currentTrace } from './trace.js';
import { PLATFORM_IDS, resolvePlatforms } from '../platform/settings.js';
import { createMetrics as createMetricsBase } from './metrics.js';
import { createDedup as createDedupBase } from './dedup.js';
import { createOutbox as createOutboxBase } from './outbox.js';
import { createQueue as createQueueBase } from './queue.js';
import { createEventBus } from './events.js';
import { createScheduler } from './scheduler.js';
import * as personaMath from './persona.js';
import * as speakBudget from './speak-budget.js';
import * as media from './media.js';
import * as groupActivity from './group-activity.mjs';
import { recordCall as costRecord, costSummary as costSum, resetCosts as costReset } from './cost.js';
import { generateImage as generateImageFile } from './imagegen.js';
import { extractDocumentText } from './parse.js';
import { createLedger } from './ledger.js';
import { createPolicy } from '../modules/policy.js';
import * as dataPolicy from './policy.js';
import * as llm from './llm.js';
import * as replyStyle from './reply-style.js';
import * as sessionTitle from './session-title.js';
import * as groupAlias from './group-alias.js';
import { createArchiveOnMessage, createMemberTouchOnMessage, createRelationAccumulate, createMemberJoinHandler, createMemberLeaveHandler } from './pipeline/collect.js';
import { createBuiltinJobs } from './pipeline/jobs.js';
import * as valid from './valid.js';
import * as actor from './tools/actor.js';
import * as maintenance from './maintenance.js';
import { createDataLayer } from '../data/index.js';
import * as registry from './registry.js';
import * as membersKinds from './kinds/members.js';
import * as memoryKinds from './kinds/memory.js';
import * as knowledgeKinds from './kinds/knowledge.js';
import { scanKnowledgeSources, knowledgeStats } from './kinds/knowledge.js';
import { configureLog } from './log.js';
import * as peopleKinds from './kinds/people.js';
import * as historyKinds from './kinds/history.js';
import * as chronicleKinds from './kinds/chronicle.js';
import * as diaryKinds from './kinds/diary.js';
import * as lifeKinds from './kinds/life.js';
import * as slangKinds from './kinds/slang.js';
import * as pointsKinds from './kinds/points.js';
import * as moodKinds from './kinds/mood.js';
import * as birthdayKinds from './kinds/birthday.js';
import * as relationsKinds from './kinds/relations.js';
import * as tasteKinds from './kinds/taste.js';
// 经济系统（积分/账本/次数上限）：通用基础能力，模块通过 ctx.base.points / ledger 使用；
// **不允许模块直接 import 宿主内部路径**（模块装在 Bot/modules 下，相对路径解析不到插件包）
import * as points from './points.js';
import * as playCard from './play/card.js';
import * as eventsKind from './kinds/events.js';
import * as personaSource from '../persona/source.js';
import { ensurePersonaScaffold } from '../persona/scaffold.js';
import * as errors from './errors.js';
import * as roamKinds from './kinds/roam.js';
import * as scenarioStore from './scenario/store.mjs';
import * as scenarioPick from './scenario/pick.mjs';
import * as scenarioRender from './scenario/render.mjs';
import * as scenarioPlaces from './scenario/places.mjs';
import * as scenarioPeople from './scenario/people.mjs';
import * as overlayCompact from './overlay/compact.mjs';
import { sendOutgoing } from '../transport/send-out.js';
import { getCachedReplyIds } from '../transport/msgid-cache.js';
import { diag as diagEvent } from '../transport/diag.js';
import * as ioRead from './io/read.js';
import * as ioWrite from './io/write.js';

/**
 * 初始化基础层。
 *
 * @param {{workspace:string, logger?:object, config?:object}} p
 */
export function initBase({ workspace, logger = console, config = {} } = {}) {
  const ws = String(workspace || process.cwd());
  const botRoot = resolveBotRoot(ws);
  // 新用户零配置人格：全新工作区首次启动落下 persona-config.json + 一张默认角色卡
  // （幂等、不覆盖已有；规则层已经代码化，不再需要手写规则 md）。
  if (config.personaScaffold !== false) {
    try { ensurePersonaScaffold({ workspace: ws, logger }); } catch { /* 骨架失败不阻断启动 */ }
  }
  // 场景数据根：{Bot}/场景（用户自己写的地方）
  try { scenarioStore.setScenarioRoot(join(botRoot, '场景')); } catch { /* 场景不可用就跳过 */ }
  // 数据根可被 config.dataRoot 覆盖（迁移到别的盘/共享目录时用）
  const dataRoot = config.dataRoot ? String(config.dataRoot) : join(botRoot, '用户数据');
  // 注册表自愈：把默认注册表里缺的登记项写回文件（幂等）。
  // 新装/升级后新增的 kind/state 必须落进 {dataRoot}/_registry.json，否则会出现
  // 「代码在写、注册表没登记」的孤儿目录（content/aliases、content/life-sim、content/modules）。
  // 在读取 registry 之前执行，保证 deps.registry 与文件一致。
  try { ensureRegistry(dataRoot); } catch (e) { logger?.warn?.('im-qqbot: registry heal failed: ' + (e instanceof Error ? e.message : String(e))); }
  try { configureLog({ dataRoot, keepDays: config?.logging?.keepDays }); } catch { /* 日志配置失败不阻断启动 */ }
  const data = createDataLayer({ workspace: ws });
  const store = createStore({ dataRoot });
  const bus = createEventBus({ logger });

  /**
   * 插件安装根目录。
   *
   * 模块跑在 `Bot/modules/<id>/` 下，跟插件本体（`profile/node_modules/dsh-bnnqqbot/`）
   * 不是同一个树 —— 模块要读插件内嵌资源（如农历历表）必须知道插件在哪。
   * 这里用本文件的 URL 反推，不依赖 cwd。
   */
  /** 会话管理器引用（主平台；多平台并存时用 managerRefs 按平台查） */
  let managerRef = null;
  /** 平台 → SessionManager（多平台并行；QQ 也在内） */
  const managerRefs = new Map();
  /** 当前上下文平台：优先 trace.platform，其次旧 platform 配置，最后 qq */
  const platformContext = (platform = '') => {
    if (platform) return String(platform);
    try { const t = currentTrace(); if (t && t.platform) return String(t.platform); } catch { /* ignore */ }
    const r = resolvePlatforms(config || {});
    if (r.managed) {
      const ids = PLATFORM_IDS.filter((id) => r[id].enabled);
      return ids.includes('qq') ? 'qq' : (ids[0] || 'qq');
    }
    const legacy = String((config && config.platform) || 'qq');
    return legacy === 'none' ? 'qq' : legacy;
  };
  const ownersForPlatform = (platform) => {
    try { const r = resolvePlatforms(config || {}); const p = r[platform]; return p && Array.isArray(p.owners) ? p.owners.slice() : []; } catch { return []; }
  };
  const allPlatformOwners = () => {
    const out = [];
    try {
      const r = resolvePlatforms(config || {});
      for (const id of PLATFORM_IDS) for (const x of (r[id].owners || [])) if (!out.includes(x)) out.push(x);
    } catch { /* ignore */ }
    return out;
  };
  const resolverCache = new Map();
  const ownerResolverOf = (platform) => {
    const pf = platformContext(platform);
    const hit = resolverCache.get(pf);
    if (hit) return hit;
    const resolver = createOwnerResolver({
      configOwners: () => ownersForPlatform(pf),
      memberOwners: () => (pf === 'qq' ? readMemberOwners(PLUGIN_HOME, String(config?.appId ?? '')).owners : []),
      policy: () => config?.ownerPolicy,
    });
    resolverCache.set(pf, resolver);
    return resolver;
  };
  /** 模块命令表（initModules 加载完注入） */
  const commandsRef = new Map();
  let pluginRoot = '';
  try {
    const here = dirname(fileURLToPath(import.meta.url));   // <插件>/lib/base
    pluginRoot = resolve(here, '..', '..');                 // <插件>
  } catch { pluginRoot = ''; }
  const scheduler = createScheduler({ dataRoot, logger, bus });
  const ledger = createLedger({ dataRoot, logger });
  /** 基础设施：指标 / 去重 / 出站队列（供 inbound/outbound/健康检查/面板共用） */
  const metrics = createMetricsBase({ dataRoot, logger });
  const dedup = createDedupBase({
    dataRoot, logger,
    max: Number(config?.dedup?.maxEntries) || undefined,
    ttlMs: config?.dedup?.ttlMin ? Number(config.dedup.ttlMin) * 60000 : undefined,
  });
  const outbox = createOutboxBase({
    dataRoot, logger, file: join(dataRoot, 'state', 'outbox.jsonl'),
    maxItems: Number(config?.outbox?.maxItems) || undefined,
    maxAttempts: Number(config?.outbox?.maxAttempts) || undefined,
  });
  const queue = createQueueBase({ dataRoot, logger, file: join(dataRoot, 'state', 'queue.jsonl') });
  /**
   * 主人身份解析器（唯一判定源，按平台隔离）。
   *
   * 名单来源：platforms.<id>.owners / ownersByPlatform（按平台）+ 旧 ownerIds(QQ)
   * + 面板主人名单（members-<appId>.json，仅 QQ）。base.isOwner / policy / 工具 / 模块全部走它。
   */
  /** 身份权限（self/owner/system）：模块判"谁能做什么" */
  const policy = createPolicy([]);
  // 把静态 policy 换成活体：owners/isOwner 每次都按当前名单算
  Object.defineProperty(policy, 'owners', { get: () => ownerResolverOf().owners(), enumerable: true, configurable: true });
  policy.isOwner = (openid, platform) => ownerResolverOf(platform).isOwner(openid);
  policy.check = (p = {}) => {
    const owners = ownerResolverOf(p && p.platform).owners();
    const normActor = (v) => String(v ?? '').trim().toUpperCase();
    const actor = String(p.actor ?? '').trim();
    const target = String(p.target ?? actor).trim();
    const req = String(p.require ?? 'self');
    if (!actor) return { allowed: false, reason: 'NO_ACTOR', message: '认不出你是谁（拿不到 openid）' };
    if (req === 'any') return { allowed: true };
    if (req === 'owner') return owners.some((x) => normActor(x) === normActor(actor)) ? { allowed: true } : { allowed: false, reason: 'NOT_OWNER', message: '这个操作只有主人能做' };
    if (req === 'system') return { allowed: false, reason: 'SYSTEM_ONLY', message: '这个操作不对用户开放' };
    if (actor === target || owners.some((x) => normActor(x) === normActor(actor))) return { allowed: true };
    return { allowed: false, reason: 'NOT_SELF', message: '只能操作自己的数据' };
  };

  /**
   * 玩法按钮动作表（点击回调，type 1）。
   *
   * 模块注册 `ctx.base.play.onAction('rps:rock', fn)`，按钮 data 里写
   * `{ t:'play', a:'rps:rock' }`；用户点按钮 → 平台发 interaction →
   * play-channel 查表执行 → 直接回结果卡片。
   *
   * 比"指令按钮"（type 2，点了等于自动发命令）体验好：一步到位，
   * 不在聊天里留下"命令被输入"的痕迹。
   */
  const playActions = new Map();

  /**
   * 模块能力表（跨模块共享；ctx.provide/ctx.require 与 base.provide/capability 同一张表）。
   * 典型用法：模块 A 提供 'life.sim' 门面，模块 B / 插件核心按名字取用。
   */
  const capabilities = new Map();
  /** 模块注册的「每轮动态上下文」与「轮末钩子」（由 prompt/install 与 outbound 消费）。 */
  const moduleTurnContexts = [];
  const moduleTurnEnds = [];

  /** deps：给 registry / admin / maintenance 用的最小上下文 */
  const deps = {
    dataRoot,
    workspace: ws,
    /** 插件安装根（模块读内嵌资源用，如 lib/vendor/lunar） */
    pluginRoot,
    paths: {
      userData: dataRoot,
      workspace: ws,
      bot: botRoot,
      registry: join(dataRoot, '_registry.json'),
      snapshot: join(dataRoot, 'state', 'paths-snapshot.json'),
      state: join(dataRoot, 'state'),
      logs: join(dataRoot, 'logs'),
      archive: join(dataRoot, 'archive'),
      content: join(dataRoot, 'content'),
      config: join(dataRoot, 'config'),
      caches: join(dataRoot, 'caches'),
      taskCenter: join(botRoot, '任务中心'),
      /** 图库目录（/来张图 从这里随机取图；用户自己放文件） */
      imageRoot: join(botRoot, '图库'),
    },
    registry: loadRegistry(dataRoot).registry,
    logger,
    config,
    /** 主人名单解析器（按平台；工具/管道判身份用） */
    ownerResolver: {
      snapshot: (platform) => ownerResolverOf(platform).snapshot(),
      owners: (platform) => ownerResolverOf(platform).owners(),
      isOwner: (id, platform) => ownerResolverOf(platform).isOwner(id),
      sourceOf: (id, platform) => ownerResolverOf(platform).sourceOf(id),
      policy: (platform) => ownerResolverOf(platform).policy(),
    },
    /** 当前平台主人名单（合并后） */
    ownerIds: (platform) => ownerResolverOf(platform).owners(),
    /** 当前规则表（lib/rules/engine.js；门禁与提示词同源） */
    rules: () => readRules(dataRoot),
    /** 管理准入（gates.owner=owner 时仅主人；=anyone 时所有人）。 */
    canManage: (id, platform) => {
      try {
        if (gateOf(readRules(dataRoot), 'gates.owner') === 'anyone') return true;
        return ownerResolverOf(platform).isOwner(String(id ?? ''));
      } catch { return false; }
    },
    /** 当前平台（trace 优先；面板/后台无上下文时回落到主平台） */
    currentPlatform: (platform) => platformContext(platform),
  };

  const baseObj = {
    dataRoot,
    workspace: ws,
    /** 插件安装根（模块读内嵌资源用） */
    pluginRoot,
    deps,
    /** 已注册的命令表（名字 → 命令；自检和帮助用） */
    commands: () => Array.from(commandsRef.values()),
    /** 插件配置（ownerIds 等；模块用 ctx.base.config 读） */
    config,
    /**
     * 判断某人是不是主人。
     *
     * 读的是 config.ownerIds（面板「主人 OpenID」那一项）。
     * 模块自己做管理类操作前应该调这个，别自己解析配置。
     *
     * @param {string} userId
     * @returns {boolean}
     */
    isOwner: (userId, platform) => {
      try { return ownerResolverOf(platform).isOwner(String(userId ?? '')); } catch { return false; }
    },
    /** 主人名单快照（配置 + 面板名单按策略合并后）。 */
    ownerIds: (platform) => {
      try { return ownerResolverOf(platform).owners(); } catch { return []; }
    },
    /** 某个 openid 的主人来源：config / members / both / ''。 */
    ownerSourceOf: (userId, platform) => {
      try { return ownerResolverOf(platform).sourceOf(String(userId ?? '')); } catch { return ''; }
    },
    /** 主人识别策略（{source, markOwner}）。 */
    ownerPolicy: (platform) => {
      try { return ownerResolverOf(platform).policy(); } catch { return { source: 'merge', markOwner: true }; }
    },
    /**
     * 管理权限：按规则 gates.owner 决定「谁能做管理操作」。
     *   · owner（默认）：只有主人
     *   · anyone：任何人（门禁关闭，不推荐）
     * 与 base.isOwner 区分：isOwner 是身份事实（★主人标记/数据归属用），
     * canManage 是当前规则下的管理准入。
     */
    canManage: (userId, platform) => {
      try {
        if (gateOf(readRules(dataRoot), 'gates.owner') === 'anyone') return true;
        return ownerResolverOf(platform).isOwner(String(userId ?? ''));
      } catch { return false; }
    },
    /** 当前规则表（门禁与提示词同源）。 */
    rules: () => {
      try { return readRules(dataRoot); } catch { return {}; }
    },
    /** 规则文件/文档位置（面板展示）。 */
    rulesInfo: () => {
      try { return rulesInfoOf(dataRoot, botRoot, pluginRoot); } catch { return { file: '', rules: {}, docs: [] }; }
    },
    /** 保存规则补丁（严格校验 + 落盘 + 同步门禁文档）。 */
    saveRules: (patch) => {
      try {
        return saveRulesFile({ dataRoot, botRoot, repoRoot: pluginRoot, patch });
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    store,
    /** 基础设施门面（指标/去重/出站队列） */
    infra: { metrics, dedup, outbox, queue },
    queue,
    metrics,
    dedup,
    outbox,
    /** 数据层：基础数据 + 模块数据统一入口 */
    data,
    bus,
    scheduler,
    ledger,
    /** 数据 kinds 命名空间（模块读台账/记忆/小传用） */
    kinds: {
      members: membersKinds,
      knowledge: knowledgeKinds,
      memory: memoryKinds,
      people: peopleKinds,
      history: historyKinds,
      chronicle: chronicleKinds,
      diary: diaryKinds,
      life: lifeKinds,
      slang: slangKinds,
      points: pointsKinds,
      mood: moodKinds,
      birthday: birthdayKinds,
      relations: relationsKinds,
      taste: tasteKinds,
      roam: roamKinds,
      events: eventsKind,
    },
    /** 会话管理器注入点（兼容旧调用；等价于 registerManager('qq', m)） */
    setManager: (m, platform = 'qq') => {
      managerRef = m || null;
      if (m) managerRefs.set(String(platform || 'qq'), m);
    },
    /** 多平台管理器注册（每个平台独立 SessionManager；QQ 也可注册） */
    registerManager: (platform, m) => {
      const pid = String(platform || 'qq');
      if (!m) return false;
      managerRefs.set(pid, m);
      if (pid === 'qq' || managerRef === null) managerRef = m;
      return true;
    },
    unregisterManager: (platform) => {
      const pid = String(platform || 'qq');
      const m = managerRefs.get(pid);
      managerRefs.delete(pid);
      if (managerRef === m) managerRef = managerRefs.values().next().value || null;
      return true;
    },
    managerOf: (platform) => managerRefs.get(String(platform || '')) || (String(platform || '') === platformContext() ? managerRef : null),
    managers: () => Object.fromEntries(managerRefs.entries()),
    /** 按 agent 找所属 manager（多平台时工具/回调必须按 agent 归属解析） */
    managerForAgent: (agent) => {
      for (const [pid, m] of managerRefs.entries()) {
        try { const rec = m && typeof m.findByAgent === 'function' ? m.findByAgent(agent) : null; if (rec) return { platform: pid, manager: m, record: rec }; } catch { /* ignore */ }
      }
      if (managerRef) {
        try { const rec = managerRef.findByAgent?.(agent); if (rec) return { platform: platformContext(), manager: managerRef, record: rec }; } catch { /* ignore */ }
      }
      return null;
    },
    /** 当前所有平台运行态（面板用；platform runtime 持续更新） */
    platforms: {},
    /** 把异常转成给用户看的一句话（模块失败提示用） */
    friendlyError: errors.friendlyError,
    /** 暴露/取用模块能力（跨模块共享）。 */
    provide: (name, api) => {
      const n = String(name || '').trim();
      if (!n) return { ok: false, error: '能力名不能为空' };
      capabilities.set(n, api);
      return { ok: true, name: n, dispose() { if (capabilities.get(n) === api) capabilities.delete(n); } };
    },
    capability: (name) => capabilities.get(String(name || '')),
    capabilityNames: () => [...capabilities.keys()],
    /** 注册每轮动态上下文（模块用；prompt 组包时调用 text(scope, peerId, now)）。 */
    registerTurnContext: (item) => {
      if (!item || !item.name || typeof item.text !== 'function') return { ok: false, error: '需要 name 与 text' };
      moduleTurnContexts.push(item);
      return {
        ok: true,
        name: item.name,
        dispose() { const i = moduleTurnContexts.indexOf(item); if (i >= 0) moduleTurnContexts.splice(i, 1); },
      };
    },
    turnContexts: () => moduleTurnContexts.slice(),
    /** 注册轮末钩子（模块用；outbound 在 turn/end 时调用）。 */
    registerTurnEnd: (item) => {
      if (!item || typeof item.fn !== 'function') return { ok: false, error: '需要 fn' };
      moduleTurnEnds.push(item);
      return { ok: true, dispose() { const i = moduleTurnEnds.indexOf(item); if (i >= 0) moduleTurnEnds.splice(i, 1); } };
    },
    turnEnds: () => moduleTurnEnds.slice(),
    /**
     * 官方 API 门面（`createQqApi` 的返回值）。
     *
     * initBase 时还拿不到 bot，所以先占位；`lib/index.js` 在 gateway 就绪后赋值。
     * 声明在这里是为了让模块可以安全地写 `ctx.base.qqApi?.xxx()`。
     */
    qqApi: null,
    /**
     * 当前平台的 API 门面（工具/标题服务按平台取用）。
     *
     *   · QQ → base.qqApi（官方 OpenAPI）
     *   · 其它平台 → 平台运行时登记的 api（lib/platform/api.js；OneBot 映射到适配器动作）
     * 平台未启动/未连接时返回 null，调用方按「接口未就绪」处理。
     */
    apiForPlatform: (platform) => {
      const pf = platformContext(platform);
      try {
        if (pf === 'qq') return baseObj.qqApi ?? null;
        return (baseObj.platforms && baseObj.platforms[pf] ? baseObj.platforms[pf].api : null) ?? null;
      } catch { return null; }
    },
    /**
     * 去年今天能力门面：由 mem-thisday 模块注册（ctx.provide('onThisDay', fn)）。
     * 基础层不再内嵌历史检索逻辑；模块未启用时返回 null。
     */
    get onThisDay() {
      try { return capabilities.get('onThisDay') || null; } catch { return null; }
    },
    /**
     * 主动推送到群/私聊（无被动锚点）。
     *
     * 注意配额：官方对主动消息有限制（60/qpm、1000/群/天），
     * 超出会报 40034100。调用方自己控制频率。
     *
     * @param {{scope:'group'|'c2c', targetId:string, text:string, tag?:string}} p
     */
    sendProactive: async ({ scope = 'group', targetId, text, tag = 'proactive', platform = '' } = {}) => {
      const pf = platformContext(platform);
      const runtime = (baseObj.platforms && baseObj.platforms[pf]) || null;
      // QQ 的 bot 由 gateway 放进全局槽；其他平台用各自 runtime 的 botShim
      const bot = (pf !== 'qq' && runtime && runtime.botShim)
        ? runtime.botShim
        : (() => { try { return globalThis[Symbol.for('dsh-bnnqqbot.bot.v1')] ?? null; } catch { return null; } })();
      const cfg = (pf !== 'qq' && runtime && runtime.config) ? runtime.config : config;
      const body = String(text ?? '').trim();
      if (!bot || !targetId || !body) return { ok: false, error: '缺少 bot/目标/正文' };
      try {
        const r = await sendOutgoing({
          bot,
          target: { scope, targetId: String(targetId), platform: pf },
          text: body,
          config: cfg,
          tag,
        });
        return r && r.error ? { ok: false, error: r.error } : { ok: true, sent: r?.sent ?? 0 };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    /**
     * 当前 agent 对应的 QQ 投递目标（bili_watch 等工具用：exec.agent → 会话表）。
     * 无 manager 或找不到时返回 null，由调用方报错。
     */
    getSendTarget: (agent) => {
      try {
        const found = baseObj.managerForAgent(agent);
        if (found && found.record && found.record.replyTarget) return found.record.replyTarget;
      } catch { /* ignore */ }
      return null;
    },
    /**
     * 当前 agent 对应的「可撤回锚点」：本轮触发消息 id 优先，其次最近缓存的入站消息。
     *
     * 之前这里恒为 null（getLastMsgId: () => null），qqbot_recall 不填
     * message_id 永远报「没有可撤回的消息 id」。现在接真实数据：
     *   1. turnCaller.msgId（本轮用户消息）
     *   2. msgid-cache 里该会话最近一条 msg 类型 id
     * 机器人自己发出的消息 id 不落缓存，要撤回自己发的消息需显式传 message_id。
     *
     * @param {object} agent
     * @returns {string}
     */
    getLastMsgId: (agent) => {
      try {
        const caller = baseObj.getCaller(agent);
        if (caller && caller.msgId) return String(caller.msgId);
        const found = baseObj.managerForAgent(agent);
        const rec = found && found.record;
        if (rec && rec.replyTarget) {
          const ids = getCachedReplyIds(rec.replyTarget.scope, rec.replyTarget.targetId);
          const msg = ids.find((x) => x.kind === 'msg' && x.id);
          if (msg) return String(msg.id);
          if (rec.replyTarget.msgId) return String(rec.replyTarget.msgId);
        }
      } catch { /* ignore */ }
      return '';
    },
    /**
     * 当前 agent 对应的「本轮调用者」（工具权限门禁用）。
     *
     * 数据来自 SessionManager 记录：turnCaller 是每次入站时写入的真实发送者，
     * 系统回合（定时/主动/唤醒）带 system:true。返回 null 表示认不出调用者，
     * 调用方必须 fail-closed（拒绝），不能退回「谁都可以」。
     *
     * @param {object} agent
     * @returns {{senderId:string, scope:string, targetId:string, displayName:string, system?:boolean}|null}
     */
    getCaller: (agent) => {
      let found = null;
      try { found = baseObj.managerForAgent(agent); } catch { found = null; }
      if (!found) return null;
      try {
        const rec = found.record;
        const platform = found.platform;
        const tc = rec.turnCaller;
        if (tc && typeof tc === 'object') {
          return {
            senderId: String(tc.senderId ?? ''),
            scope: String(tc.scope ?? rec.scope ?? ''),
            targetId: String(tc.targetId ?? rec.peerId ?? ''),
            displayName: String(tc.displayName ?? rec.replyTarget?.displayName ?? ''),
            msgId: String(tc.msgId ?? rec.replyTarget?.msgId ?? ''),
            platform,
            ...(tc.system === true ? { system: true } : {}),
          };
        }
        // 老记录没有 turnCaller（升级前建的会话）：用建会话时的 senderId 兜底，
        // 但仅当它与 peerId 一致（私聊）时才可信；群聊里无法判断本轮是谁，返回 null。
        if (rec.scope === 'c2c' && rec.senderId) {
          return {
            senderId: String(rec.senderId),
            scope: 'c2c',
            targetId: String(rec.peerId ?? ''),
            displayName: String(rec.replyTarget?.displayName ?? ''),
            platform,
          };
        }
      } catch { /* ignore */ }
      return null;
    },
    /** 读漫游记录（主动任务的节流依据） */
    /**
     * B站漫游能力（misc-roam 模块用）。
     *
     * ⚠️ 叫 bilibili 不叫 roam —— base.kinds.roam 是数据层（读写漫游记录），
     *    这个是能力层（看视频/主动逛）。同名会让调用方分不清。
     *
     * 模块装在 Bot/modules 下，**不能 import 插件的 lib/** ——
     * 相对路径 ../../lib 会解析到 Bot/lib（不存在）。
     * 所有跨层能力一律从这里取。
     */
    /**
     * 被动回复限流器（bootstrap 注入）。
     *
     * ⚠️ 之前这里根本没有这个字段，导致 `base.cardLimiter` 恒为 undefined ——
     *    而 bili_watch / roam 发卡片时传的是 `limiter: deps.getLimiter?.()`，
     *    拿不到 limiter 就不会解析被动回复锚点（msg_id/event_id），
     *    卡片只能以**主动消息**发出，而 QQ 的主动图文卡窗口极窄 →
     *    msg_type=8 必然被拒 → 降级成纯文本 → 群里只看到文字没有卡片。
     */
    get cardLimiter() {
      try { return globalThis[Symbol.for('dsh-bnnqqbot.cardLimiter.v1')] ?? null; }
      catch { return null; }
    },

    /**
     * B站漫游能力门面：由 misc-roam 模块注册（ctx.provide('bilibili', api)）。
     * 模块未启用时返回 null，调用方给出明确提示；基础层不再内嵌漫游实现。
     */
    get bilibili() {
      try { return capabilities.get('bilibili') || null; } catch { return null; }
    },

    /**
     * 情绪引擎门面：由 nar-mood 模块注册（ctx.provide('mood.engine', api)）。
     * 模块未启用时返回 null；读情绪数据仍可直接走 kinds.mood。
     */
    get mood() {
      try { return capabilities.get('mood.engine') || null; } catch { return null; }
    },

    /**
     * 生活模拟门面：由 nar-life 模块注册（ctx.provide('life.sim', api)）。
     * 模块未启用时返回 null；基础层不再内嵌生活模拟引擎。
     */
    get lifeSim() {
      try { return capabilities.get('life.sim') || null; } catch { return null; }
    },

    /** 人格纯函数（信号抽取/漂移/回归等）：供模块做情绪、生活推导，避免模块自带算法副本。 */
    personaMath,
    /** 全局主动发言预算（跨功能主动开口门禁）：模块申请/记账用。 */
    speakBudget,
    /** 媒体发送与上下文注入（官方卡片/正文发送，deferContext 用）。 */
    media,
    /** 群活跃度（读历史存档判最近有没有人说话）：主动开口功能用。 */
    groupActivity,
    cost: {
      record: (rec) => { try { return costRecord(deps.dataRoot, rec); } catch { return { ok: false }; } },
      summary: (opts) => { try { return costSum(deps.dataRoot, opts); } catch { return null; } },
      reset: () => { try { return costReset(deps.dataRoot); } catch { return { ok: false }; } },
    },
    /** 多格式文档解析（txt/md/csv/json/html/docx/xlsx/pdf；纯 JS，零依赖）。 */
    document: {
      extractText: (buf, filename) => { try { return extractDocumentText(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8'), filename); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; } },
    },
    /** 图像生成（OpenAI 兼容 images API；默认关闭，需 config.imageGen 配置）。 */
    imageGen: {
      enabled: () => {
        try { const c = deps.config && deps.config.imageGen; return Boolean(c && c.enabled === true && c.baseUrl && c.apiKey && c.model); } catch { return false; }
      },
      generate: async (args = {}) => {
        try { return await generateImageFile({ dataRoot, config: deps.config || {} }, args); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
      },
    },
    /** 当前 QQBot 实例（模块确实需要底层 bot 时用，如卡片格式实测）。 */
    getBot: () => {
      try { return globalThis[Symbol.for('dsh-bnnqqbot.bot.v1')] ?? null; } catch { return null; }
    },
    /** 宿主 attachments 服务（图片注入上下文用）；不可用时返回 null。 */
    attachments: () => {
      try { return deps.ctx?.get?.('attachments') ?? null; } catch { return null; }
    },

    roamOf: (groupId) => {
      try { return roamKinds.readRoam(deps, String(groupId || '')); } catch { return null; }
    },
    /** 更新漫游记录 */
    updateRoam: async (groupId, mutator) => {
      try { return await roamKinds.updateRoam(deps, String(groupId || ''), mutator); } catch { return null; }
    },
    /** 列出有历史存档的群 */
    listGroups: () => {
      try {
        const dir = join(dataRoot, 'content', 'history');
        return groupDirsOf(deps, readdirSync(dir).filter((n) => n.startsWith('group_')));
      } catch { return []; }
    },
    /**
     * 列出"最近还活跃"的群。
     *
     * 判据是**当天历史文件的修改时间**，不是 roam.lastResponseAt ——
     * 后者根本没有写入方（更新漫游记录的函数没人调），用它永远是空。
     *
     * @param {number} [hours] 回看小时数，默认 6
     * @returns {string[]} 群 openid
     */
    listActiveGroups: (hours = 6) => {
      const cutoff = Date.now() - Math.max(1, Number(hours) || 6) * 3600_000;
      const out = [];
      for (const gid of (() => {
        try {
          const dir = join(dataRoot, 'content', 'history');
          return groupDirsOf(deps, readdirSync(dir).filter((n) => n.startsWith('group_')));
        } catch { return []; }
      })()) {
        try {
          const dir = join(dataRoot, 'content', 'history', groupDirName(deps, gid));
          // 目录里最新的日文件
          let newest = 0;
          for (const f of readdirSync(dir)) {
            if (!f.endsWith('.jsonl')) continue;
            const st = statSync(join(dir, f));
            if (st.mtimeMs > newest) newest = st.mtimeMs;
          }
          if (newest >= cutoff) out.push(gid);
        } catch { /* 单个群失败跳过 */ }
      }
      return out;
    },
    /**
     * 文本生成入口（占位）。
     *
     * initBase 时还拿不到宿主的 llm 服务，`lib/index.js` 在 cordis ctx
     * 就绪后会赋值。声明在这里是为了让模块能安全写 `ctx.base.generateText?.()`。
     */
    generateText: null,
    /** 宿主 LLM 服务（`lib/index.js` 在 cordis ctx 就绪后注入；initBase 时为 null） */
    llmService: null,
    /**
     * 场景系统（她在哪个世界、身边有谁）。
     *
     * 数据在 {Bot}/场景/<name>/ 下，用户自己写；缺数据时所有函数返回空，
     * 上游退回旧行为 —— 功能消失但不报错。
     */
    scenario: {
      setRoot: scenarioStore.setScenarioRoot,
      root: scenarioStore.scenarioRoot,
      probe: scenarioStore.probe,
      list: scenarioStore.listScenarios,
      readMeta: scenarioStore.readMeta,
      dir: scenarioStore.scenarioDir,
      readPlaces: scenarioPlaces.readPlaces,
      readAllPeople: scenarioPeople.readAllPeople,
      pick: scenarioPick.pickScene,
      renderHeader: scenarioRender.renderSceneHeader,
      renderFrag: scenarioRender.renderFrag,
    },
    /**
     * 取人格卡的压缩版（≤1500 字身份提醒）。
     *
     * @param {string} [name] 人格名，不传用默认
     */
    personaCompact: (name) => {
      try {
        const p = personaSource.resolvePersona(ws);
        const who = String(name || p.defaultPersona || '');
        const card = personaSource.loadPersonaCard(p.personasDir, who);
        if (!card) return '';
        return String(overlayCompact.buildCompactOverlay(card, who) || '').trim();
      } catch { return ''; }
    },
    /**
     * 人格卡压缩：
     *   buildCompactOverlay(cardText, name) → ≤1500 字的身份提醒
     *   buildFullOverlay(cardText, name)    → 完整叠加文本
     */
    overlay: {
      compact: overlayCompact.buildCompactOverlay,
      full: overlayCompact.buildFullOverlay,
      maxChars: overlayCompact.COMPACT_MAX_CHARS,
    },
    /** 诊断日志（模块写 diag.log 用；排查线上问题看这个） */
    diag: (event, data) => {
      try { diagEvent(String(event), data && typeof data === 'object' ? data : {}); } catch { /* 写日志失败不影响业务 */ }
    },
    /** 唤醒：模块要手动叫醒会话时用（私聊不能 @） */
    wake: (scope, peerId, text, senderId = '', platform = '') => {
      const m = baseObj.managerOf(platform) || managerRef;
      if (!m || typeof m.wake !== 'function') return { ok: false, error: '会话管理器不可用' };
      return m.wake(scope, peerId, text, senderId);
    },
    /**
     * 把一段内部提示交给 QQ 会话的 agent（定时任务 / 漫游 / 生日提醒用）。
     *
     * 与 sendProactive 的区别：sendProactive 把文字原样发到 QQ（提示词会泄漏给群友）；
     * promptAgent 走 agent 回合，由她自己生成回复。source 用 { kind:'schedule' }，
     * 对齐宿主定时任务，turn-origin 会按「服务回合」主动推送到 QQ。
     *
     * @param {{scope:'group'|'c2c', targetId:string, text:string, tag?:string}} p
     * @returns {Promise<{ok:boolean, error?:string}>}
     */
    promptAgent: async ({ scope = 'group', targetId, text, tag = 'prompt', platform = '' } = {}) => {
      const m = baseObj.managerOf(platform) || managerRef;
      if (!m || typeof m.promptAgent !== 'function') return { ok: false, error: '会话管理器不可用' };
      const gid = String(targetId ?? '');
      if (!gid) return { ok: false, error: '缺少目标' };
      const r = await m.promptAgent(scope, gid, String(text ?? ''), { senderId: gid });
      diagEvent('base.promptAgent', { tag, ok: r?.ok === true, gid: gid.slice(0, 8), ...(r?.error ? { error: String(r.error).slice(0, 120) } : {}) });
      return r && typeof r === 'object' ? r : { ok: false, error: '无返回' };
    },
    /** 人格源（模块读/切换人格用） */
    persona: {
      listChoices: (wsArg) => personaSource.listPersonaChoices(wsArg || ws),
      currentOf: (wsArg, peerId) => {
        const p = personaSource.resolvePersona(wsArg || ws);
        return String(p.byGroup[String(peerId || '')] || p.defaultPersona || '');
      },
      setFor: (wsArg, peerId, name) => personaSource.setPersonaFor(wsArg || ws, peerId, name),
      text: (opts) => personaSource.buildPersonaCached(opts),
    },
    /**
     * 模块命令表（按钮点「cmd:/xxx」时要能直接执行）。
     *
     * 模块命令原本只走消息文本匹配，卡片按钮拿不到它们 ——
     * initModules 加载完把表塞进来，PlayChannel 就能按名字找。
     */
    registerCommands: (list) => {
      commandsRef.clear();
      for (const c of Array.isArray(list) ? list : []) {
        const names = Array.isArray(c.name) ? c.name : [String(c.name || '')];
        for (const n of names) {
          const k = String(n || '').replace(/^[/／]/, '').trim();
          if (k) commandsRef.set(k, c);
        }
      }
    },
    /** 按名字找模块命令（去前导斜杠） */
    findCommand: (name) => {
      const k = String(name || '').replace(/^[/／]/, '').trim();
      return k ? commandsRef.get(k) ?? null : null;
    },
    /** 玩法卡片（官方 markdown + 指令按钮） */
    play: {
      sendCard: playCard.sendPlayCard,
      keyboard: playCard.playKeyboard,
      button: playCard.cmdButton,
      navButton: playCard.navButton,
      markdown: playCard.playMarkdown,
      label: playCard.label,
      /** 注册按钮动作（type 1 回调） */
      onAction: (id, fn) => {
        const key = String(id ?? '').trim();
        if (!key || typeof fn !== 'function') return { ok: false, error: '动作需要 id 与处理函数' };
        playActions.set(key, fn);
        return { ok: true, id: key };
      },
      /** 查动作（play-channel 用） */
      /**
       * 找按钮动作。
       *
       * 精确匹配优先；找不到时按 `前缀:*` 通配再找一次 ——
       * 否则像「再来一次」这种带动态参数的按钮（`dice:3d6`）永远找不到，
       * 表现是点了弹「请勿重复操作」（回执 code=3）。
       *
       * 通配命中时，冒号后面的部分作为第三个参数传给处理函数。
       */
      actionOf: (id) => {
        const key = String(id ?? '');
        const exact = playActions.get(key);
        if (exact) return exact;
        const idx = key.indexOf(':');
        if (idx > 0) {
          const wildcard = playActions.get(key.slice(0, idx) + ':*');
          if (typeof wildcard === 'function') {
            const arg = key.slice(idx + 1);
            return (ctx, button) => wildcard(ctx, button, arg);
          }
        }
        return null;
      },
      /** 已注册的动作 id（诊断用） */
      actionIds: () => [...playActions.keys()],
      /**
       * 发图片 + 按钮（**一条消息**）。
       *
       * 为什么单独做这个：SDK 的 sendImage 走 sendMediaMessage，那条路只发
       * { msg_type: 7, media }，**不带 keyboard**；而 markdown 里嵌
       * `![](qqbot-media://...)` 实测客户端不渲染（只显示成链接文本）。
       *
       * 所以走底层组合：先用 uploadMedia 拿 file_info，再用 bot.send
       * 同一条消息里带 media + keyboard（keyboard 是独立字段，不挑 msg_type）。
       *
       * @param {object} cmdCtx 命令上下文
       * @param {string} filePath 本地图片路径
       * @param {{buttons?:Array, perRow?:number}} card 按钮配置
       * @returns {Promise<{ok:boolean, error?:string}>}
       */
      sendImageCard: async (cmdCtx, filePath, card = {}) => {
        const bot = cmdCtx?.bot;
        const target = cmdCtx?.replyTarget;
        const path = String(filePath ?? '');
        if (!bot || !target) return { ok: false, error: '没有可用的发送上下文' };
        if (!path) return { ok: false, error: '没有可发的文件路径' };
        if (typeof bot.uploadMedia !== 'function' || typeof bot.send !== 'function') {
          return { ok: false, error: '当前 SDK 不支持媒体+按钮组合' };
        }
        try {
          // ① 上传拿 file_info（fileType 1 = IMAGE）
          const up = await bot.uploadMedia({ target, fileType: 1, localPath: path });
          const fileInfo = up?.file_info;
          if (!fileInfo) return { ok: false, error: '上传没有返回 file_info' };
          // ② 同一条消息：media + keyboard
          const buttons = Array.isArray(card.buttons) ? card.buttons : [];
          const keyboard = buttons.length > 0 ? playCard.playKeyboard(buttons, card.perRow) : undefined;
          await bot.send({
            target,
            msgType: 7,   // 富媒体
            media: { file_info: fileInfo },
            keyboard: keyboard === undefined ? undefined : keyboard,
          });
          return { ok: true };
        }
        catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
      /** 发语音/文件/视频（统一走 sendMediaFile；按扩展名分类） */
      sendMedia: async (cmdCtx, filePath) => {
        const bot = cmdCtx?.bot;
        const target = cmdCtx?.replyTarget;
        const path = String(filePath ?? '');
        if (!bot || !target) return { ok: false, error: '没有可用的发送上下文' };
        if (!path) return { ok: false, error: '没有可发的文件路径' };
        try {
          const { sendMediaFile } = await import('../media/send-media.js');
          const r = await sendMediaFile(bot, target, path);
          if (r && r.outcome === 'sent') return { ok: true, size: r.size };
          return { ok: false, error: r && r.outcome === 'missing' ? '文件不存在或不可读' : String((r && r.error) || '发送失败') };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
      sendVoice: async (cmdCtx, filePath) => baseObj.play.sendMedia(cmdCtx, filePath),
      sendFile: async (cmdCtx, filePath) => baseObj.play.sendMedia(cmdCtx, filePath),
      sendVideo: async (cmdCtx, filePath) => baseObj.play.sendMedia(cmdCtx, filePath),
      /** 发图片（走官方 sendImage；模块不直接碰 bot） */
      sendImage: async (cmdCtx, filePath) => {
        const bot = cmdCtx?.bot;
        const target = cmdCtx?.replyTarget;
        const path = String(filePath ?? '');
        if (!bot || !target || typeof bot.sendImage !== 'function') {
          return { ok: false, error: '没有可用的发送上下文' };
        }
        if (!path) return { ok: false, error: '没有可发的文件路径' };
        try {
          // ⚠ 官方 SDK 的 media 参数是**对象**，不是路径字符串。
          // 传裸字符串会变成 {0:'/',1:'s',...}，SDK 抛
          // "one of url/fileData/buffer/localPath is required"，图片静默发不出去。
          await bot.sendImage(target, { localPath: path });
          return { ok: true };
        }
        catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
      },
    },
    /** 经济系统（积分账本/每日上限/玩法配置）：通用能力，玩法模块通过它记账 */
    points,
    policy,
    /** 数据权限（canWrite）：判某个 kind 能不能写 */
    dataPolicy,
    llm,
    replyStyle,
    sessionTitle,
    groupAlias,
    /** 内置自动管道：消息存档 / 成员台账 / 定时生成 */
    pipeline: {
      createArchiveOnMessage,
      createMemberTouchOnMessage,
      createRelationAccumulate,
      createMemberJoinHandler,
      createMemberLeaveHandler,
      createBuiltinJobs,
    },
    valid,
    /** 工具调用者解析/权限门禁（模块写工具用；身份取自会话记录，不信模型传参）。 */
    actor,
    maintenance,
    registry,
    io: { read: ioRead, write: ioWrite },
    /** 注册表快捷方式 */
    registryOf: () => loadRegistry(dataRoot).registry,
    /**
     * 取某个 kind 的绝对目录（模块用，避免自己拼 content/xxx）。
     *
     * @param {string} kindId 注册表里的 kind id
     * @returns {string} 绝对路径；未知 kind 返回空串
     */
    kindDirOf: (kindId) => {
      const reg = loadRegistry(dataRoot).registry;
      const k = reg && reg.kinds ? reg.kinds[kindId] : null;
      return k && k.path ? join(dataRoot, k.path) : '';
    },
    /** 4.0 共享库：扫描工作区资料（场景/事件库/人格/旧事实库/项目资料/图库索引）→ global 共享库 */
    knowledgeScan: (opts) => scanKnowledgeSources(deps, opts),
    /** 4.0 共享库统计 */
    knowledgeStats: () => knowledgeStats(deps),
    /** 重载注册表（面板改路径后） */
    reloadRegistry: () => {
      deps.registry = loadRegistry(dataRoot).registry;
      return deps.registry;
    },
  };
  // 把 base 级能力补进 deps：模块工具用 `{...base.deps}` 构造 toolDeps，
  // 之前 deps 里没有 getCaller/isOwner → 模块工具的「按调用者解析当前群」拿不到人。
  // 这里统一补上（getCaller 依赖 managerRef，运行时读取，不缓存）。
  try {
    deps.getCaller = (agent) => baseObj.getCaller(agent);
    deps.isOwner = (id) => baseObj.isOwner(id);
    deps.canManage = (id) => baseObj.canManage(id);
    deps.currentGroupId = (agent) => {
      try {
        const c = baseObj.getCaller(agent);
        if (!c || c.system === true || c.scope !== 'group' || !c.targetId) return '';
        return String(c.targetId);
      } catch { return ''; }
    };
  } catch { /* 补能力失败不阻断 */ }
  return baseObj;
}
