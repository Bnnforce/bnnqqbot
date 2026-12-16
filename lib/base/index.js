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
import { createStore, loadRegistry } from './store.js';
import { createEventBus } from './events.js';
import { createScheduler } from './scheduler.js';
import * as moodEngine from '../mood/engine.js';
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
import * as maintenance from './maintenance.js';
import { createDataLayer } from '../data/index.js';
import * as registry from './registry.js';
import * as membersKinds from './kinds/members.js';
import * as memoryKinds from './kinds/memory.js';
import * as peopleKinds from './kinds/people.js';
import * as historyKinds from './kinds/history.js';
import * as chronicleKinds from './kinds/chronicle.js';
import * as diaryKinds from './kinds/diary.js';
import * as lifeKinds from './kinds/life.js';
import * as roamCore from '../roam/index.mjs';
import { resolveConfig as roamResolveConfig } from '../roam/config.mjs';
import { readState as roamReadState } from '../roam/store.mjs';
import * as roamStore from '../roam/store.mjs';
import { parseBvid as roamParseBvid } from '../roam/core.mjs';
import * as slangKinds from './kinds/slang.js';
import * as pointsKinds from './kinds/points.js';
import * as moodKinds from './kinds/mood.js';
import * as birthdayKinds from './kinds/birthday.js';
import * as relationsKinds from './kinds/relations.js';
import * as tasteKinds from './kinds/taste.js';
// 玩法基础设施：模块通过 ctx.base.games / points / lottery / pairing 使用，
// **不允许模块直接 import 宿主内部路径**（模块装在 Bot/modules 下，相对路径解析不到插件包）
import * as games from './games.js';
import * as points from './points.js';
import * as playCard from './play/card.js';
import * as roamKind from './kinds/roam.js';
import * as eventsKind from './kinds/events.js';
import * as personaSource from '../persona/source.js';
import * as errors from './errors.js';
import * as roamKinds from './kinds/roam.js';
import * as scenarioStore from './scenario/store.mjs';
import * as scenarioPick from './scenario/pick.mjs';
import * as scenarioRender from './scenario/render.mjs';
import * as overlayCompact from './overlay/compact.mjs';
import * as misc from './misc.js';
import { sendOutgoing } from '../transport/send-out.js';
import { diag as diagEvent } from '../transport/diag.js';
import * as lottery from './lottery/index.js';
import * as pairing from './pairing/index.js';
import * as chronicle from './chronicle/index.js';
import * as diary from './diary/index.js';
import * as memoir from './memoir/index.js';
import * as people from './people/index.js';
import * as slang from './slang/index.js';
import * as ioRead from './io/read.js';
import * as ioWrite from './io/write.js';
import { createLifeSim } from '../life-sim/index.mjs';

/**
 * 初始化基础层。
 *
 * @param {{workspace:string, logger?:object, config?:object}} p
 */
export function initBase({ workspace, logger = console, config = {} } = {}) {
  const ws = String(workspace || process.cwd());
  const botRoot = resolveBotRoot(ws);
  // 场景数据根：{Bot}/场景（用户自己写的地方）
  try { scenarioStore.setScenarioRoot(join(botRoot, '场景')); } catch { /* 场景不可用就跳过 */ }
  // 数据根可被 config.dataRoot 覆盖（迁移到别的盘/共享目录时用）
  const dataRoot = config.dataRoot ? String(config.dataRoot) : join(botRoot, '用户数据');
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
  /** 会话管理器引用（bootstrap 创建后注入，模块侧通过 base.wake 使用） */
  let managerRef = null;
  /** 模块命令表（initModules 加载完注入） */
  const commandsRef = new Map();
  let pluginRoot = '';
  try {
    const here = dirname(fileURLToPath(import.meta.url));   // <插件>/lib/base
    pluginRoot = resolve(here, '..', '..');                 // <插件>
  } catch { pluginRoot = ''; }
  const scheduler = createScheduler({ dataRoot, logger, bus });
  const ledger = createLedger({ dataRoot, logger });
  /** 身份权限（self/owner/system）：模块判"谁能做什么" */
  const policy = createPolicy(config.ownerIds || []);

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
    isOwner: (userId) => {
      try { return policy.isOwner(String(userId ?? '')); } catch { return false; }
    },
    store,
    /** 数据层：基础数据 + 模块数据统一入口 */
    data,
    bus,
    scheduler,
    ledger,
    /** 数据 kinds 命名空间（模块读台账/记忆/小传用） */
    kinds: {
      members: membersKinds,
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
      roam: roamKind,
      events: eventsKind,
    },
    /** 会话管理器注入点（bootstrap 创建后调 setManager） */
    setManager: (m) => {
      managerRef = m || null;
    },
    /** 把异常转成给用户看的一句话（模块失败提示用） */
    friendlyError: errors.friendlyError,
    /**
     * 官方 API 门面（`createQqApi` 的返回值）。
     *
     * initBase 时还拿不到 bot，所以先占位；`lib/index.js` 在 gateway 就绪后赋值。
     * 声明在这里是为了让模块可以安全地写 `ctx.base.qqApi?.xxx()`。
     */
    qqApi: null,
    /** 去年今天：查同月同日的历史消息（模块用） */
    onThisDay: (groupId, limit) => misc.onThisDay(deps, { groupId: String(groupId || ''), limit }),
    /**
     * 主动推送到群/私聊（无被动锚点）。
     *
     * 注意配额：官方对主动消息有限制（60/qpm、1000/群/天），
     * 超出会报 40034100。调用方自己控制频率。
     *
     * @param {{scope:'group'|'c2c', targetId:string, text:string, tag?:string}} p
     */
    sendProactive: async ({ scope = 'group', targetId, text, tag = 'proactive' } = {}) => {
      // bot 实例由 gateway 创建后放进全局槽（Symbol.for 保证跨模块一致）
      const bot = (() => {
        try { return globalThis[Symbol.for('dsh-bnnqqbot.bot.v1')] ?? null; } catch { return null; }
      })();
      const body = String(text ?? '').trim();
      if (!bot || !targetId || !body) return { ok: false, error: '缺少 bot/目标/正文' };
      try {
        const r = await sendOutgoing({
          bot,
          target: { scope, targetId: String(targetId) },
          text: body,
          config,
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
      const m = managerRef;
      if (!m || typeof m.findByAgent !== 'function') return null;
      try {
        const rec = m.findByAgent(agent);
        if (rec && rec.replyTarget) return rec.replyTarget;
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

    bilibili: {
      /** 解析配置（每次现读，支持热改配置文件）。 */
      config: () => roamResolveConfig(deps),
      /** 解析输入里的 BV/av/短链。 */
      parseBvid: (text) => roamParseBvid(text),
      /** 读某群漫游状态。 */
      state: (groupId) => roamReadState(deps, String(groupId || '')),
      /** 手动看一个视频。 */
      watchManual: (input) => roamCore.watchManual(deps, input),
      /** 主动逛：返回 {roamed, prompt, reason}。 */
      proactive: (input) => roamCore.proactiveRoam(deps, input),
      /** 分享成卡片。 */
      share: (input) => roamCore.shareVideo(deps, input),
      /** 处理群里的链接（被动响应）。 */
      handleLink: (input) => roamCore.handleLink(deps, input),
      /** 构造图文卡片载荷。 */
      buildCard: (meta, narr) => roamCore.buildCard(meta, narr),
      /** 发图文卡片（官方 msg_type=8；失败降级 markdown）。caps 需带 bot/target/config/limiter。 */
      sendCard: (depsArg, caps, card) => roamCore.sendCard(depsArg, caps, card),
      /** 读该群最近看过的 bvid。 */
      lastWatched: (groupId) => {
        try { return roamStore.getLastWatched(deps, String(groupId || '')) || ''; } catch { return ''; }
      },
    },

    /**
     * 情感引擎门面（供 prompt 注入与会话层读取）。
     *
     * 为什么不直接 import：base 是装配层，mood 引擎需要 base.deps（registry/paths），
     * 由这里统一持有 deps 再暴露给上层，避免循环依赖。
     */
    mood: {
      /** 当前生效轴（含时间回归）。 */
      effectiveAxes: (now) => moodEngine.effectiveAxes(deps, now),
      /** 给她注入的语气提示。 */
      moodPromptText: (now) => moodEngine.moodPromptText(deps, now),
      /** 记录一轮对话对情绪的影响。 */
      recordTurnMood: (input) => moodEngine.recordTurnMood(deps, input),
      /** 记录一次互动对关系轴的影响。 */
      recordInteraction: (input) => moodEngine.recordInteraction(deps, input),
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
        return readdirSync(dir).filter((n) => n.startsWith('group_')).map((n) => n.slice('group_'.length));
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
          return readdirSync(dir).filter((n) => n.startsWith('group_')).map((n) => n.slice('group_'.length));
        } catch { return []; }
      })()) {
        try {
          const dir = join(dataRoot, 'content', 'history', 'group_' + gid);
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
    wake: (scope, peerId, text) => {
      const m = managerRef;
      if (!m || typeof m.wake !== 'function') return { ok: false, error: '会话管理器不可用' };
      return m.wake(scope, peerId, text);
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
    promptAgent: async ({ scope = 'group', targetId, text, tag = 'prompt' } = {}) => {
      const m = managerRef;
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
    /** 玩法基础设施（模块用，禁止模块直接 import 宿主路径） */
    games,
    points,
    lottery,
    pairing,
    /** 叙事生成（读数据 + 拼 prompt） */
    chronicle,
    diary,
    memoir,
    /** 记忆类 */
    people,
    slang,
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
    /** 重载注册表（面板改路径后） */
    reloadRegistry: () => {
      deps.registry = loadRegistry(dataRoot).registry;
      return deps.registry;
    },
  };
  baseObj.lifeSim = createLifeSim({ deps, base: baseObj });
  return baseObj;
}
