import { authorOf, authorId, authorIsBot } from '../shared/author.js';
import { errorHandler, messageFilter, accessPolicy, mentionGate, contentSanitizer, rateLimiter, slashCommand, typingIndicator, quoteRef, historyBuffer, } from '@tencent-connect/qqbot-nodejs';
import { buildCommandList } from "../commands/index.js";
import { currentModules, currentBase } from "../modules/index.js";
import { sendOutgoing } from "../transport/send-out.js";
import { diag } from "../transport/diag.js";
import { antiSpoof } from "../middleware/anti-spoof.js";
import { createFollowupWindow } from "../middleware/followup-window.js";
import { recentMedia, configureRecentMedia } from "../middleware/recent-media.js";
import { bilibiliLink } from "../middleware/bilibili-link.js";
import { createAddressedBy } from "../middleware/addressee.js";

/**
 * 把事件时间统一成毫秒时间戳。
 *
 * 官方下发的形态有三种：
 *   · 消息事件 / interaction：RFC3339 字符串
 *   · 生命周期事件：Unix **秒**
 *   · 少数场景：Unix 毫秒
 *
 * @param {unknown} value
 * @returns {number} 毫秒；解析不出来就用当前时间
 */
function parseEventTs(value) {
    if (value === undefined || value === null || value === '') return Date.now();
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value <= 0) return Date.now();
        return value > 1e12 ? value : value * 1000;
    }
    const s = String(value).trim();
    if (!s) return Date.now();
    if (/^\d+$/.test(s)) {
        const n = Number(s);
        return n > 1e12 ? n : n * 1000;
    }
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : Date.now();
}

/**
 * 模块注册的斜杠命令 → 官方命令结构。
 *
 * 模块写法：
 *   ctx.command({ name: ['签到','checkin'], description, run(msg) })
 * 转成官方要求的 { name, description, handler }。
 */
/**
 * 把官方 SDK 的命令 ctx 归一化成模块契约的扁平形状。
 *
 * 官方 slashCommand 把 `handlerCtx` 直接交给 handler，形状是
 * `{ message, replyTarget, state, bot, ... }`；而模块文档约定的是
 * `{ scope, groupId, senderId, senderName, text }`。
 * 不改这里的话，模块里 `ctx.senderId` 恒为 undefined（签到/掷骰/猜拳真机失效）。
 *
 * 归一化后两种形状都在：扁平字段给简单模块，`message`/`raw` 给需要官方的模块。
 *
 * @param {object} ctx 官方命令 ctx
 * @returns {object}
 */
function normalizeCommandCtx(ctx) {
  const msg = (ctx && ctx.message) || {};
  const scope = msg.kind === 'group' || msg.groupOpenid ? 'group' : 'c2c';
  const who = authorOf(msg);
  const peerId = scope === 'group' ? (msg.groupOpenid ?? who.id) : who.id;
  // 命令参数：先去掉 <@bot> 标记，再去掉开头的 /命令，剩下就是参数。
  // 之前模块各自用 `^[/／]?\S*\s*` 解析 —— 消息是 "<@bot> /猜拳" 时
  // 该正则只吃掉了 "@bot"，把 "/猜拳" 当成参数传下去（实测猜拳直接报
  // 「出什么？」而不是弹卡片）。
  const rawText = String(msg.content ?? '');
  const withoutMention = rawText.replace(/<@!?[^>]+>/g, '').trim();
  const args = withoutMention.replace(/^[/／]\S*\s*/, '').trim();
  return {
    scope,
    groupId: scope === 'group' ? String(peerId ?? '') : '',
    peerId: String(peerId ?? ''),
    senderId: who.id,
    senderName: who.name,
    // text 保留 "/命令 参数"，但已去掉 <@bot> 标记 ——
    // 这样所有模块现有的 `^[/／]\S*\s*` 解析都能正确工作。
    text: withoutMention,
    /** 去掉 @ 与 /命令 之后的纯参数（模块更推荐直接用这个） */
    args,
    message: msg,
    replyTarget: ctx?.replyTarget,
    state: ctx?.state,
    bot: ctx?.bot,
    raw: ctx,
  };
}

function moduleCommands(manager) {
  const mods = currentModules();
  if (!mods || !Array.isArray(mods.commands) || !mods.commands.length) return [];
  return mods.commands.map((c) => ({
    name: c.name,
    description: c.description || '',
    usage: c.usage || '',
    category: 'module',
    handler: async (ctx) => {
      // QQ 上下文门禁：模块命令都按 QQ 会话语义写（senderId/groupId/QQ 卡片推送）。
      // 在 DSH 客户端会话（dsh-Go 原生胶囊、DSH Web 聊天）里执行没有 QQ 对端，
      // 会写出错误的 QQ 数据或发不出卡片。这里统一拦下并给出可操作提示。
      const replyTarget = ctx.replyTarget || (ctx.state && ctx.state.replyTarget);
      const scope = replyTarget && replyTarget.scope;
      if (scope !== 'group' && scope !== 'c2c') {
        return '这是 QQ 机器人命令，只在 QQ 会话里生效；当前会话请用 BnnBot 面板（dsh-Go 里是「状态」入口）。';
      }
      // 斜杠命令门禁对模块命令同样生效（之前只包了内置命令，/签到 等模块命令
      // 在 commandMode=allowlist/disabled 或 gates.command=owner 时仍能执行）。
      try {
        const service = manager && manager.accountAccess;
        const error = service ? service.commandAccessError(authorId(ctx.message)) : '斜杠命令服务尚未就绪。';
        if (error) return error;
      } catch { /* 门禁异常不阻断（fail-open 仅限取不到服务） */ }
      // ownerOnly：结构化门禁（不再靠命令内部各自写一遍）。
      // 规则 gates.owner=anyone 时 base.canManage 会放开；默认仅主人。
      if (c.ownerOnly === true) {
        const base = currentModules()?.base;
        const allowed = Boolean(base && typeof base.canManage === 'function' && base.canManage(authorId(ctx.message)) === true);
        if (!allowed) return '这个只有主人能用。';
      }
      try {
        const out = await c.run(normalizeCommandCtx(ctx));
        return out === undefined || out === null ? '' : out;
      } catch (e) {
        return '命令出错了：' + (e instanceof Error ? e.message : String(e));
      }
    },
  }));
}
import { attachmentProcessor } from "../middleware/attachment.js";
import { questionAnswer } from "../middleware/question-answer.js";
import { createMessageHandlingMiddleware } from "../middleware/message-handling.js";
import { getHistoryStore, historyGroupKey } from "../features/history-store.js";
import { messageSenderName } from "../shared/message-sender-name.js";
export function setupMiddlewares(bot, config, manager, logger) {
    // 1. 错误兜底（最外层洋葱皮）
    //    对外只回固定文案：SDK 默认会把 err.message 原样回给用户（"xxx is not a function"
    //    这类内部错误会直接漏到 QQ），副作用是用户看不懂、还可能暴露实现细节。
    //    原始错误由上一层的 chain.error 写进诊断日志。
    bot.use(errorHandler({ format: () => '⚠️ 处理消息时出错了，请稍后再发一次（已记录诊断日志）。' }));
    // 1.5 链路异常留痕：errorHandler 在最外层会吞掉异常（只回一句报错，diag 里看不到），
    // 这里先记一笔再抛，排查「发了没反应」时能定位到底哪条中间件炸了。
    bot.use(async (ctx, next) => {
        try {
            await next();
        }
        catch (err) {
            try {
                diag('chain.error', {
                    kind: String(ctx?.message?.kind ?? ''),
                    msgId: String(ctx?.message?.messageId ?? '').slice(-10),
                    error: (err instanceof Error ? err.message : String(err)).slice(0, 160),
                });
            }
            catch { /* 诊断失败不影响主流程 */ }
            throw err;
        }
    });
    // 2. 消息过滤：bot 回声 + 消息去重
    bot.use(messageFilter({ skipSelfEcho: false }));
    // ── 引用消息解析（记录 + 解析被引用原文）──
    // 必须放在 followup / mentionGate 之前：addressee 要用 state.quote 判断「引用的是机器人消息」；
    // antiSpoof 也要清洗引用正文。它只读 msg、写 ctx.state.quote，没有别的依赖。
    bot.use(quoteRef({
        maxSize: 500,
        preferMsgElements: true,
    }));
    // ── 免 @ 追问窗口 ──
    // @ 一次之后，同群同人可以接着聊 2 句不用再 @（5 分钟 / 2 轮上限）。
    // 必须在 mentionGate 之前装配（开窗），并通过 isImplicitMention 让它放行。
    const addressedBy = createAddressedBy({ workspace: config.cwd || process.cwd(), appId: config.appId, logger });
    const followup = createFollowupWindow({
        logger,
        config: {
            enabled: config.followupEnabled !== false,
            windowMin: config.followupWindowMin,
            maxTurns: config.followupMaxTurns,
            ...(Array.isArray(config.followupClosingHints) ? { closingHints: config.followupClosingHints } : {}),
        },
        // 确定性称呼判定：@ / 叫当前群人格名（含 persona-aliases）/ 机器人昵称 / 引用机器人。
        // 之前只有「@」一种信号 —— 需求要求「叫名字也算叫我」。
        addressedBy,
    });
    try { bot.use(followup.middleware); }
    catch (error) {
        logger.warn?.('[免@窗口] 装配失败：' + (error instanceof Error ? error.message : String(error)));
    }

    // 群聊硬门控：默认只放行「被 @ / 叫名字 / 追问窗口内」的群消息。
    // 配置 requireMention:false 曾让所有群消息进入 agent，再由模型判断回不回 ——
    // 模型会把无关对话也接上（实测问题）。现在确定性预筛是唯一入口：
    //   · 常规：requireMention=true（默认）→ 只放行被 @ / 叫名字 / 追问窗口
    //   · 显式放开全部：replyGate='all' 才放开（requireMention 旧开关不再单独放开全群聊天）
    const effectiveRequireMention = config.replyGate === 'all' ? false : true;
    const mention = mentionGate({
        requireMentionInGroup: effectiveRequireMention,
        isImplicitMention: followup.isImplicitMention,
    });
    const limit = rateLimiter();
    // 有效网页邀请是加白入口，必须先于访问控制；普通消息仍走下方策略。
    bot.use(async (ctx, next) => {
        const service = manager.accountAccess;
        const content = ctx.message.content
            .replaceAll(`<@!${config.appId}>`, '').replaceAll(`<@${config.appId}>`, '').trim();
        // M2：配对码固定 6 位 [2-9A-HJ-NP-Z]；先做格式前置判断，
        // 绝大多数消息（长度/字符不符）不进 isActivePairCode → 不触发状态文件 refresh。
        if (!service || !content || content.length > 32 || !/^[2-9A-HJ-NP-Z]{6}$/.test(content) || !service.isActivePairCode(content)) {
            await next();
            return;
        }
        await mention(ctx, async () => limit(ctx, async () => {
            try {
                const result = service.beginClaimFromMessage(ctx.replyTarget.scope, ctx.replyTarget.targetId, content, authorId(ctx.message), messageSenderName(ctx.message));
                await sendOutgoing({ bot: ctx.bot, target: ctx.replyTarget, text: result.message, config, tag: 'claim-result' });
            }
            catch (err) {
                logger.error(`im-qqbot: 认领处理失败: ${err instanceof Error ? err.message : String(err)}`);
                try {
                    await sendOutgoing({ bot: ctx.bot, target: ctx.replyTarget, text: '⚠️ 认领处理失败，请稍后重试。', config, tag: 'claim-fail' });
                }
                catch (sendErr) {
                    // 连"认领失败"这条提示都发不出去 —— 用户看到的是完全没反应
                    diag('claim.fail-reply', { error: (sendErr instanceof Error ? sendErr.message : String(sendErr)).slice(0, 160) });
                }
            }
            ctx.stop('claim-result');
        }));
    });
    // 2.4 收信诊断：记录每条到达中间件链的消息（含后续被门控/去重拦掉的）
    bot.use(async (ctx, next) => {
        try {
            const msg = ctx.message;
            if (msg) {
                diag('recv', {
                    ev: String(msg.rawEventType ?? ''),
                    kind: msg.kind,
                    msgId: String(msg.messageId ?? '').slice(-10),
                    chars: String(msg.content ?? '').length,
                    bot: authorIsBot(msg),
                    mentions: Array.isArray(msg.mentions) ? msg.mentions.length : 0,
                });
            }
        }
        catch { /* 诊断失败不影响主流程 */ }
        return next();
    });
    // 2.5 内置管道：**所有**消息（含未 @bot 的）投到基础层事件总线
    //     存档/成员台账/群史素材都靠它；放门控之前，被拒的消息也留痕。
    bot.use(async (ctx, next) => {
        try {
            const base = currentBase();
            const msg = ctx.message;
            if (base && msg) {
                const scope = msg.kind === 'group' ? 'group' : 'c2c';
                const peerId = scope === 'group' ? (msg.groupOpenid ?? authorId(msg)) : authorId(msg);
                void base.bus.emit('message', {
                    platform: 'qq',
                    scope,
                    peerId: String(peerId ?? ''),
                    groupId: scope === 'group' ? String(peerId ?? '') : '',
                    senderId: authorId(msg),
                    senderName: authorOf(msg).name,
                    // 机器人自己的回声消息必须显式标出来：互动累计/关键词/违禁词/提醒都靠它跳过自己
                    fromBot: authorIsBot(msg),
                    // 是否 @ 了机器人：关键词自动回复据此跳过（交给 agent，避免双回复）
                    wasMentioned: (Array.isArray(msg.mentions) ? msg.mentions : []).some((m) => m && m.is_you === true),
                    msgId: String(msg.messageId ?? ''),
                    text: String(msg.content ?? ''),
                    kind: 'text',
                    // 官方消息事件的 timestamp 是 **RFC3339 字符串**（如 2026-12-12T15:23:56.177Z），
                    // 生命周期事件才是 Unix 秒。直接 Number() 对字符串恒为 NaN，
                    // 之前等于全部退化成"收信时刻"。这里按三种形态兼容解析。
                    ts: parseEventTs(msg.timestamp),
                });
            }
        }
        catch (err) {
            // 管道失败不影响消息处理，但会让历史存档/台账/事件订阅漏掉这条 ——
            // 必须留痕，否则"明明聊过但历史里没有"这种问题查不出来。
            diag('pipeline.fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 160) });
        }
        return next();
    });
    // 3. 访问控制（空名单 = 拒绝所有人，fail-closed）
    //    M1：access 配置对象引用没变时复用同一个 accessPolicy 中间件
    //    （之前每条消息都新建一个闭包 + 选项对象）。
    let cachedAccess = null;
    let cachedPolicy = null;
    bot.use((ctx, next) => {
        const access = manager.accountAccess?.currentAccess() ?? config.access;
        if (access !== cachedAccess || cachedPolicy === null) {
            cachedAccess = access;
            cachedPolicy = accessPolicy({
                c2c: { mode: access.c2cMode, allow: access.c2cAllow },
                group: { mode: access.groupMode, allow: access.groupAllow },
                onBlock: (_ctx, reason) => {
                    diag('gate.blocked', { reason: String(reason ?? '').slice(0, 80) });
                    if (config.debug)
                        logger.debug('Access blocked: ' + reason);
                },
            });
        }
        return cachedPolicy(ctx, next);
    });
    // 4. 群历史缓冲 — 放在门控之前，确保所有消息（含未 @bot）都计入上下文
    //    store 走共享单例（getHistoryStore），groupKey 带 appId 前缀，供回复后清空
    bot.use(historyBuffer({
        limit: config.historyLimit,
        store: getHistoryStore(),
        recordOnSkip: true,
        groupKey: (ctx) => {
            const gid = ctx.message.groupOpenid;
            if (ctx.message.kind !== 'group' || !gid)
                return undefined;
            return historyGroupKey(config.appId, gid);
        },
    }));
    // ── 最近媒体缓冲 + B站链接识别 ──
    // 都必须在 mentionGate **之前**：没被 @ 的群消息会在这里被门控拦掉，
    // 但"刚才发的图/链接"仍然要有记录，否则 @ 她时上下文拼不出来。
    try { configureRecentMedia(config.recentMedia); bot.use(recentMedia()); } catch { /* 缓冲不可用不影响主链 */ }
    try { bot.use(bilibiliLink()); } catch { /* 识别不可用不影响主链 */ }

    // 5. 群聊 @bot 门控
    // 「为什么不回我」可解释：群消息没被 @/叫名/引用且不在免@窗口时会走到门控被静默拦掉。
    // 只对「@ 了别人」的消息记一行（量小、正好解释最容易困惑的情况），不刷屏。
    bot.use(async (ctx, next) => {
      try {
        const target = ctx.replyTarget;
        if (effectiveRequireMention && target && target.scope === 'group') {
          const msg = ctx.message || {};
          const mentions = Array.isArray(msg.mentions) ? msg.mentions.length : 0;
          if (mentions > 0 && !addressedBy(ctx) && !(followup.isOpen && followup.isOpen(ctx))) {
            diag('gate.skip', {
              why: 'mention',
              mentions,
              gid: String(target.targetId ?? '').slice(0, 8),
              chars: String(msg.content ?? '').length,
            });
          }
        }
      } catch { /* 诊断失败不影响主链 */ }
      return next();
    });
    bot.use(mention);
    // 6. 内容清洗（去 @marker、表情标签、多余空白）
    // ── 防提示注入：洗掉三个通道里的 <system-reminder> 框架标签 ──
    // 必须在 contentSanitizer 之前 —— 先把伪造的框架边界废掉，
    // 再让官方的清洗器处理其余内容。
    try {
        bot.use(antiSpoof({ logger }));
    }
    catch (error) {
        logger.warn?.('[防注入] 装配失败：' + (error instanceof Error ? error.message : String(error)));
    }

    bot.use(contentSanitizer({
        parseFaceTags: true,
    }));
    // 7. 三层限流（sender / group / global）
    bot.use(limit);
    // 8. 斜杠命令（在 concurrencyGuard 之前，命令匹配后不排队直接响应）
    // 合并内置命令与模块命令，并按名字去重：
    // slash-command 注册遇到重名会抛错 → 整个插件激活失败（2026-12-20 真实事故：
    // 内置 /自检 与模块 misc-selfcheck 的 /自检 重名，服务端直接没起来，面板 404）。
    // 这里保留内置命令优先，丢弃重名的模块命令并留诊断，绝不让激活失败。
    const baseCommands = buildCommandList({
        manager, config, logger,
        // help 用：热重载后命令会变，用 provider 每次现算；isOwner 用于过滤仅主人指令
        moduleCommands: () => moduleCommands(manager),
        isOwner: (id) => { try { return currentModules()?.base?.isOwner(id) === true; } catch { return false; } },
    });
    const mergedCommands = [];
    const seenNames = new Set();
    for (const cmd of baseCommands) {
        for (const name of Array.isArray(cmd.name) ? cmd.name : [cmd.name]) seenNames.add(String(name));
        mergedCommands.push(cmd);
    }
    for (const cmd of moduleCommands(manager)) {
        const names = Array.isArray(cmd.name) ? cmd.name : [cmd.name];
        const dup = names.filter((n) => seenNames.has(String(n)));
        if (dup.length > 0) {
            logger.warn?.('[命令] 模块命令与内置命令重名，已跳过：' + dup.join(',') + '（' + names[0] + '）');
            try { diag('command.duplicate', { skipped: String(names[0]), dup: dup.map(String) }); } catch { /* ignore */ }
            continue;
        }
        for (const name of names) seenNames.add(String(name));
        mergedCommands.push(cmd);
    }
    const slash = slashCommand({
        // 关闭 autoHelp：help 命令由 qqbot 注册为 /bot-help，
        // 避免 SDK 再自动注册一个无前缀的 /help 造成重复
        autoHelp: false,
        commands: mergedCommands,
    });
    // 暴露给热重载（模块启停后要增删命令）
    bot.slashCommands = slash;
    bot.use(slash.middleware);
    bot.use(async (ctx, next) => {
        if (ctx.message.content.trim().startsWith('/')) {
            const service = manager.accountAccess;
            const error = service ? service.commandAccessError(authorId(ctx.message)) : '斜杠命令服务尚未就绪。';
            await sendOutgoing({ bot: ctx.bot, target: ctx.replyTarget, text: error ?? '未知命令，请发送 /bot-help 查看可用命令。', config, tag: 'command-error' });
            ctx.stop(error ? 'slash-command-access-denied' : 'unknown-command');
            return;
        }
        await next();
    });
    // 8.5. 待答问题截获（在 concurrencyGuard 之前，答案消息不排队直接作答）
    bot.use(questionAnswer(manager));
    // 9. 消息处理方式：排队（同 peer 串行 + 忙时缓冲合并）／插话（不串行直通）
    //    斜杠命令与待答问题在上方，不受影响。插话模式不挂守卫，消息直接抵达
    //    handleInbound 后由 agent.steer() 补充到当前任务。
    const handling = createMessageHandlingMiddleware(config);
    if (handling)
        bot.use(handling);
    // 10. C2C 输入状态指示
    bot.use(typingIndicator());
    // 11. 附件下载（file 附件下载到本地，供 @提及 / 工具访问；引用消息解析已在链首）
    bot.use(attachmentProcessor(config, logger));
    // 12. 链路出口留痕：走到这里说明中间件链完整通过（之后就是 handleInbound）。
    //     「有 recv 没 inbound」时，看有没有 chain.pass 就能判断是门控拦掉还是处理层失败。
    bot.use(async (ctx, next) => {
        try {
            diag('chain.pass', {
                kind: String(ctx?.message?.kind ?? ''),
                msgId: String(ctx?.message?.messageId ?? '').slice(-10),
                chars: String(ctx?.message?.content ?? '').length,
            });
        }
        catch { /* 诊断失败不影响主流程 */ }
        return next();
    });
    // 12. 不装 envelopeFormatter：它每条消息把 <from>/<reply_to>/<history> 拼成
    //     ctx.state.envelope，但全项目没有任何读者（inbound 直接用 state.history /
    //     state.quote / sender 拼 turn-meta）。装着等于每条消息白做一次字符串拼接。
}
//# sourceMappingURL=middleware-setup.js.map