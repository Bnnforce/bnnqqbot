import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { authorId, authorName, authorOf } from '../shared/author.js';
import { replyStyleOf } from '../base/reply-style.js';
import { sendOutgoing } from './send-out.js';
import { diag } from './diag.js';
import { classifySessionError } from "../session/errors.js";
import { classifyContentType, isVoiceContentType, } from "./attachment.js";
import { clearGroupHistory } from "../features/history-store.js";
import { ARCHIVED_SESSION_NOTICE, SESSION_BUSY_NOTICE } from "../shared/session-notice.js";
import { currentBase } from "../modules/index.js";
import { normalizeOwnerPolicy } from "../shared/owner-policy.js";
import { readFileSync } from 'node:fs';
import { isWav } from '../media/stt.js';
// ── 主处理函数 ──
/**
 * 入站失败时的用户可见提示。
 *
 * 归档与占用都要说清"消息没有处理"并给出下一步；其余失败原因未知，
 * 只说没成功、请重发，不把内部错误文本抛给用户。
 */
export function sessionFailureReply(err) {
    switch (classifySessionError(err)) {
        case 'session-archived':
            return ARCHIVED_SESSION_NOTICE;
        case 'session-busy':
            return SESSION_BUSY_NOTICE;
        default:
            return '⚠️ 这条消息没有处理成功，请稍后再发一次。\n'
                + '如果一直这样，可以在 DSH 里看看服务是否正常。';
    }
}
/**
 * 把消息里已下载到本地的图片读成宿主附件引用（模型直接看图，不再走 qqbot_describe_image 工具）。
 *
 * 仅当视觉理解开启（默认开启）且宿主 attachments 服务可用时生效；
 * 不支持图片输入的模型由宿主自动降级成文字占位，不影响纯文本模型。
 *
 * @returns {Promise<Array<object>>} content blocks [{ type:'image', attachment: ref }]
 */
async function buildImageBlocks(state, config, logger) {
  const blocks = [];
  if (!config || !config.vision || config.vision.enabled === false) return blocks;
  let attachments = null;
  try { attachments = currentBase()?.attachments?.() ?? null; } catch { attachments = null; }
  if (!attachments || typeof attachments.saveImage !== 'function') {
    try { diag('inbound.image-skip', { reason: 'no-attachments-service' }); } catch { /* ignore */ }
    return blocks;
  }
  // 当前消息 + 引用消息里的图片（去重优先当前消息），最多 4 张
  const files = [];
  for (const d of (state.downloadedFiles ?? [])) if (d && d.contentType === 'image' && d.localPath) files.push(d.localPath);
  for (const d of (state.downloadedQuoteFiles ?? [])) if (d && d.contentType === 'image' && d.localPath) files.push(d.localPath);
  if (files.length === 0) {
    const atts = (state.downloadedFiles ?? []).length + (state.downloadedQuoteFiles ?? []).length;
    if (atts > 0) { try { diag('inbound.image-skip', { reason: 'no-downloaded-image', files: atts }); } catch { /* ignore */ } }
    return blocks;
  }
  const maxBytes = Number(config.vision.maxBytes) > 0 ? Number(config.vision.maxBytes) : 10 * 1024 * 1024;
  for (const p of files.slice(0, 4)) {
    try {
      const buf = readFileSync(p);
      if (!buf || buf.length === 0 || buf.length > maxBytes) continue;
      const head = buf.subarray(0, 12);
      let mediaType = 'image/png';
      if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) mediaType = 'image/jpeg';
      else if (head.length >= 6 && /^GIF8/.test(buf.subarray(0, 4).toString('latin1'))) mediaType = 'image/gif';
      else if (head.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') mediaType = 'image/webp';
      else if (!(head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)) continue;
      const ref = await attachments.saveImage({ data: new Uint8Array(buf), mediaType, name: p.split('/').pop() || 'image' });
      if (ref) blocks.push({ type: 'image', attachment: ref });
    } catch (err) {
      try { diag('inbound.image-fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 120) }); } catch { /* ignore */ }
      logger?.debug?.('inbound: image block failed: ' + (err instanceof Error ? err.message : String(err)));
    }
  }
  return blocks;
}

/**
 * 语音入站转写（宿主 speechToText 服务；只接受 16kHz 单声道 WAV）。
 *
 * QQ/OneBot 语音通常是 silk/amr/ogg，无 ffmpeg 无法转码：不是 WAV 就跳过并留诊断，
 * 退回原有「Voice: url」提示，不伪装成功。QQ 官方事件带 asr_refer_text 时优先用平台转写。
 * 结果写进 state.processedAttachments（inbound 后面的 extractVoiceTexts 会读取）。
 */
async function transcribeVoices(msg, state, logger) {
  try {
    const list = Array.isArray(msg.attachments) ? msg.attachments : [];
    const voices = list.filter((a) => a && isVoiceContentType(a.content_type) && !a.asr_refer_text && a.url);
    if (voices.length === 0) return;
    let svc = null;
    try { svc = currentBase()?.deps?.ctx?.get?.('speechToText') ?? null; } catch { svc = null; }
    if (!svc || typeof svc.resolve !== 'function' || typeof svc.transcribe !== 'function') return;
    if (!Array.isArray(state.processedAttachments)) state.processedAttachments = [];
    const has = new Set(state.processedAttachments.filter((p) => p && p.type === 'voice').map((p) => p.filename || p.url || ''));
    for (const a of voices.slice(0, 2)) {
      if (has.has(a.filename || a.url)) continue;
      try {
        const u = String(a.url || '');
        if (!/^https?:\/\//i.test(u)) continue;
        const res = await fetch(u, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) { diag('inbound.stt-fail', { reason: 'http ' + res.status }); continue; }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > 10 * 1024 * 1024) { diag('inbound.stt-fail', { reason: 'size ' + buf.length }); continue; }
        if (!isWav(buf)) { diag('inbound.stt-skip', { reason: 'not-wav' }); continue; }
        const spec = svc.resolve({ audio: new Uint8Array(buf) });
        const result = await svc.transcribe(spec, new AbortController().signal);
        const text = String(result?.text ?? result?.transcript ?? '').trim();
        if (!text) { diag('inbound.stt-skip', { reason: 'empty' }); continue; }
        state.processedAttachments.push({ type: 'voice', filename: a.filename || '', url: a.url || '', voiceText: text, voiceSource: 'stt' });
        diag('inbound.stt', { chars: text.length });
      } catch (err) {
        diag('inbound.stt-fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 100) });
      }
    }
  } catch (err) {
    logger?.debug?.('inbound: stt skipped: ' + (err instanceof Error ? err.message : String(err)));
  }
}

/**
 * 处理 QQ 入站消息（已经过 SDK 中间件链）
 */
export async function handleInbound(ctx, manager, config, logger, inputs) {
    try { currentBase()?.metrics?.inc?.('agentRuns'); } catch { /* 指标失败不影响主流程 */ }
    const msg = ctx.message;
    const mwState = ctx.state;
    const { bot } = ctx;
    // 收信诊断：每条进到处理流程的消息都记一笔，用来定位「有时不回」
    diag('inbound', {
        event: String(msg.rawEventType ?? ''),
        kind: msg.kind,
        msgId: String(msg.messageId ?? '').slice(-12),
        sender: authorId(msg).slice(-8),
        chars: String(msg.content ?? '').length,
        quoted: Boolean(mwState?.quote && mwState.quote.source !== 'none'),
    });
    const scope = msg.kind === 'group' ? 'group' : 'c2c';
    const peerId = scope === 'group' ? (msg.groupOpenid ?? authorId(msg)) : authorId(msg);
    // 群名 / 昵称（会话标题用；拿不到就留空，标题层会回退）
    // 官方事件体里没有 groupName/sender_name，只有 senderName（旧）或 author.name（新）
    const displayName = authorName(msg).trim();
    const replyTarget = {
        scope,
        targetId: peerId,
        displayName,
        msgId: msg.messageId,
        // 回复形态：@回敬。
        //
        // 斜杠命令额外强制 @ —— 用户主动发的命令，回复必须点名，
        // 不然群里几十号人分不清这张卡是给谁的。
        //
        // 注意：群里的 content 是 `<@bot> /签到` 或 `<qqbot-at-user .../> /签到`，
        // **不以 / 开头**。直接 test 原文永远 false（踩过）。
        // 先把两种 @ 标记剥掉再判断。
        replyStyle: replyStyleOf({
            message: msg,
            senderId: authorId(msg),
            config,
            messageId: String(msg.messageId ?? ''),
            // 引用回敬：把 quoteRef 解析结果传进去（被引用消息的引用索引 + 是否机器人消息）
            quoteState: mwState?.quote ?? null,
            force: /^[/／]/.test(
                String(msg.content ?? '')
                    .replace(/<@!?[^>]+>/g, '')
                    .replace(/<qqbot-at-user[^>]*\/>/g, '')
                    .trim(),
            ),
        }),
    };
    // ── 组装 agentBody（下载结果经 mwState.downloadedFiles 提供） ──
    // 这里必须 fail-soft：曾经因为内部抛错而没有 try/catch，
    // 整条消息静默消失（有 recv 有 inbound，但既没回复也没日志）。
    // 语音转写要在组装正文前完成（结果进 mwState.processedAttachments）
    try { await transcribeVoices(msg, mwState, logger); } catch { /* 转写失败不阻断入站 */ }
    let agentBody;
    try {
        agentBody = assembleAgentBody(msg, mwState, scope, logger);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        diag('inbound.fail', { stage: 'assemble', error: message.slice(0, 200) });
        logger.error('assembleAgentBody failed: ' + message);
        agentBody = String(msg.content ?? '').trim();
    }
    if (!agentBody) {
        diag('inbound.skip', { reason: 'empty-body', chars: String(msg.content ?? '').length });
        return;
    }
    diag('inbound.body', { len: agentBody.length });
    // 事件投递统一在 middleware 做（含未 @bot 的消息），这里不再重复投。
    logger.info(`Processing: scope=${scope} peerId=${peerId} body="${agentBody.slice(0, 200)}"`);
    // ── 获取或创建会话 ──
    let record;
    try {
        record = await manager.getOrCreate(scope, peerId, authorId(msg), replyTarget);
    }
    catch (err) {
        diag('inbound.fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 160) });
        logger.error(`ERROR creating session: ${err instanceof Error ? err.message : String(err)}`);
        // 同一会话同一种原因连续失败时只提示一次：用户刚收到过同样的说明，
        // 再刷几条只会淹没有效信息（日志仍然逐条记录）。
        const kind = classifySessionError(err);
        if (!manager.shouldNotifyFailure(scope, peerId, kind)) {
            logger.info(`failure notice suppressed (repeated ${kind}): key=${scope}:${peerId}`);
            return;
        }
        // 兜底回复：会话创建失败时告知用户，避免静默无响应
        try {
            // 统一出口（带 @回敬 / 引用回敬）
            await sendOutgoing({ bot, target: replyTarget, text: sessionFailureReply(err), config, tag: 'session-failure' });
        }
        catch (sendErr) {
            logger.error(`fallback reply failed: ${sendErr instanceof Error ? sendErr.message : String(sendErr)}`);
        }
        return;
    }
    // ── 构建 UserMessage → followup / steer ──
    // 图片：视觉理解开启时直接作为 image block 交给模型（模型原生读图），不再注册描述工具。
    let imageBlocks = [];
    try { imageBlocks = await buildImageBlocks(mwState, config, logger); }
    catch { imageBlocks = []; }
    const content = [...imageBlocks, { type: 'text', text: agentBody }];
    if (imageBlocks.length > 0) { try { diag('inbound.images', { count: imageBlocks.length, scope }); } catch { /* ignore */ } }
    const message = createUserMessage({
        content,
        source: { kind: 'user' },
    });
    // ── 本轮运行时上下文（turn-meta / 群聊背景 / 情绪）──
    // 之前这块完全没接（installQQPrompt 的 turnContext 是 TODO），
    // 模型看不到"来源/发送者/时间/@"，也拿不到群聊背景。
    try {
        const at = Number(msg.timestamp ?? msg.at ?? 0) || Date.now();
        // 主人身份：统一走基础层解析器（配置 + 面板名单按 ownerPolicy 合并）。
        // 拿不到 base（模块系统关闭/早期）时按非主人处理（fail-closed）。
        let isOwner = false;
        let markOwner = true;
        try {
            const base = currentBase();
            if (base && typeof base.isOwner === 'function') isOwner = base.isOwner(authorId(msg)) === true;
            markOwner = normalizeOwnerPolicy(base && typeof base.ownerPolicy === 'function' ? base.ownerPolicy() : null).markOwner;
        } catch { isOwner = false; }
        const meta = {
            scope,
            groupId: scope === 'group' ? String(peerId || '') : '',
            senderName: displayName,
            senderId: authorId(msg),
            mentioned: mwState?.mention?.wasMentioned === true,
            at,
            now: Date.now(),
            isOwner: isOwner && markOwner,
        };
        let turnMetaText = '';
        try {
            const tm = await import('../prompt/turn-meta.js');
            turnMetaText = tm.turnMetaText(meta);
        } catch { turnMetaText = ''; }
        let backgroundText = '';
        try {
            backgroundText = String(mwState?.groupHistoryText ?? mwState?.historyText ?? '');
        } catch { backgroundText = ''; }
        if (typeof manager.setTurnContext === 'function') {
            manager.setTurnContext(scope, peerId, { turnMetaText, backgroundText });
        }
        diag('inbound.turnctx', { meta: turnMetaText.length, bg: backgroundText.length, owner: meta.isOwner === true });
    } catch (err) {
        diag('inbound.turnctx.fail', { error: (err instanceof Error ? err.message : String(err)).slice(0, 120) });
    }
    // 按宿主保证跨边界不变的 Message.id 登记 QQ 入站，出站据此认领回合归属
    //（不在 source 上写非契约字段，也不在 SessionRecord 上抢标记）。
    inputs.register(String(message.id));
    // 插话模式且任务运行中 → steer 补充到当前任务；否则 followup 开新任务
    const interject = config.messageHandlingMode === 'interrupt' && record.agent.status === 'running';
    // 群消息计入上下文后清空历史缓存（避免下次 @ 时重复组包）
    if (scope === 'group') {
        clearGroupHistory(config.appId, msg.groupOpenid ?? authorId(msg));
    }
    if (interject) {
        record.agent.steer(message);
        diag('inbound.steer', { key: scope + ':' + String(peerId).slice(-8) });
        logger.info(`→ steer sent: key=${scope}:${peerId}`);
        return; // fire-and-forget：宿主在下一步边界消费
    }
    const t0 = Date.now();
    try {
        record.agent.followup(message);
        diag('inbound.followup', { key: scope + ':' + String(peerId).slice(-8) });
        logger.info(`→ followup sent: key=${scope}:${peerId}`);
    }
    catch (err) {
        const msgText = err instanceof Error ? err.message : String(err);
        diag('inbound.fail', { stage: 'followup', error: msgText.slice(0, 200) });
        // ── 死会话自愈 ──
        // "cannot append outside a SessionStore" = 宿主侧会话已被删除/卸载，
        // 但我们表里还留着记录（isRecordAlive 的 sessions 那层曾经失效）。
        // 这里做一次显式重建：丢记录 → 重新 getOrCreate → 重投一次。
        // 只在明确的死会话错误上重试一次，其它异常照旧抛。
        const deadSession = /outside a SessionStore|already disposed|not live|no longer live/i.test(msgText);
        if (!deadSession) throw err;
        logger.warn(`stale session detected on followup, rebuilding: key=${scope}:${peerId} err=${msgText.slice(0, 120)}`);
        diag('inbound.rebuild', { key: scope + ':' + String(peerId).slice(-8) });
        try {
            manager.dropStaleRecordByRecord?.(record);
        }
        catch { /* ignore */ }
        let fresh;
        try {
            fresh = await manager.getOrCreate(scope, peerId, authorId(msg), replyTarget);
            fresh.agent.followup(message);
            record = fresh;
            diag('inbound.rebuild.ok', { key: scope + ':' + String(peerId).slice(-8) });
            logger.info(`→ followup sent after rebuild: key=${scope}:${peerId}`);
        }
        catch (retryErr) {
            diag('inbound.rebuild.fail', {
                stage: 'followup-retry',
                error: (retryErr instanceof Error ? retryErr.message : String(retryErr)).slice(0, 200),
            });
            throw retryErr;
        }
    }
    // 等待 turn 收敛；排队模式下这也是并发守卫释放锁的时机
    try {
        await record.agent.whenIdle();
        diag('inbound.idle', { ms: Date.now() - t0 });
    }
    catch (err) {
        diag('inbound.fail', { stage: 'whenIdle', ms: Date.now() - t0, error: (err instanceof Error ? err.message : String(err)).slice(0, 200) });
        logger.warn(`whenIdle rejected: ${err instanceof Error ? err.message : String(err)}`);
    }
}
// ══════════════════════════════════════════════════════════════
// Body Assembly（5 层组装）
// ══════════════════════════════════════════════════════════════
/**
 * 组装 agentBody — AI 实际看到的完整上下文
 */
function assembleAgentBody(msg, state, scope, logger) {
    const isGroup = scope === 'group';
    const wasMentioned = state.mention?.wasMentioned ?? false;
    // M7：附件类型只在这里归类一次（之前 isEmptyMessage / buildAttachmentTags / buildDynamicCtx
    // 各自遍历 attachments 并重复调 classifyContentType）。三层复用同一份 kinds。
    const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
    const kinds = atts.map((a) => classifyContentType(a?.content_type));
    const userContent = buildUserContent(msg, state, logger, kinds);
    if (isEmptyMessage(userContent, atts, isGroup, wasMentioned, kinds))
        return null;
    const quotePart = buildQuotePart(state.quote);
    const who = authorOf(msg);
    const userMessage = buildUserMessage(userContent, quotePart, who.id, who.name, isGroup, wasMentioned);
    const dynamicCtx = buildDynamicCtx(msg, state, kinds);
    const base = dynamicCtx ? `${dynamicCtx}${userMessage}` : userMessage;
    const agentBody = buildAgentBody(base, state.history, isGroup, wasMentioned);
    return agentBody;
}
/**
 * 判断消息是否为空：无文本/语音/附件，且非群聊 @。
 * 群聊被 @ 视为有效触发信号，即使内容为空也保留给 agent。
 */
function isEmptyMessage(userContent, attachments, isGroup, wasMentioned, kinds) {
    // ★ 视频处理不了就不要接话。
    //
    // 原逻辑：有附件就当成非空 → agent 收到「[视频]」标签 → 只能说
    // 「视频还是没能送到我这儿来呢」这种没意义的话（用户明确要求别这样）。
    //
    // 现在分两种情况：
    //   纯视频（没有别的）→ 整条跳过，不回复、不唤醒 agent，省一次模型调用
    //   视频 + 文字/图片   → 正常回复（用户自己打了字，不能不理）
    //
    // ⚠️ userContent 里可能已经带了附件标签，所以要先把标签剥掉再看有没有真文字。
    const list = Array.isArray(attachments) ? attachments : [];
    const ks = Array.isArray(kinds) ? kinds : list.map((a) => classifyContentType(a?.content_type));
    const hasRealContent = ks.some((k) => k === 'image' || k === 'file' || k === 'voice');
    const onlyVideo = list.length > 0 && !hasRealContent && ks.every((k) => k === 'video');

    if (onlyVideo) {
        // 剥掉标签看有没有真文字
        const stripped = String(userContent || '')
            .replace(/\[[^\]]*\]/g, '')
            .trim();
        if (!stripped) return true;   // 纯视频 / 视频+纯标签 → 不回复
    }

    if (userContent)
        return false;
    if (list.length > 0)
        return false;
    if (isGroup && wasMentioned)
        return false;
    return true;
}
/**
 * Layer 1: 用户文本内容 + 语音转录 + 附件类型标签（媒体路径由 buildDynamicCtx 提供）
 */
function buildUserContent(msg, state, logger, kinds) {
    const parts = [];
    const text = (msg.content ?? '').trim();
    if (text) {
        parts.push(text);
    }
    const voiceTexts = extractVoiceTexts(msg.attachments, state.processedAttachments, logger);
    if (voiceTexts.length > 0) {
        for (const vt of voiceTexts) {
            const durationTag = vt.duration ? ` (${vt.duration}s)` : '';
            parts.push(`[Voice message${durationTag}] ${vt.text}`);
        }
    }
    // 附件类型标签（媒体路径由 buildDynamicCtx 提供，这里只提示「带了什么」）
    const attachmentTags = buildAttachmentTags(msg.attachments, kinds);
    if (attachmentTags) {
        parts.push(attachmentTags);
    }
    return parts.join('\n');
}
/**
 * Layer 2: 引用消息块
 */
function buildQuotePart(quote) {
    if (!quote?.text && !quote?.entry?.content)
        return '';
    const quoteText = quote.text || quote.entry?.content || 'Original content unavailable';
    return `[Quoted message begins]\n${quoteText}\n[Quoted message ends]\n[Current message]\n`;
}
/**
 * Layer 3: 带发送者标签的用户消息
 */
function buildUserMessage(userContent, quotePart, senderId, senderName, isGroup, wasMentioned) {
    if (!isGroup) {
        return `${quotePart}${userContent}`;
    }
    const mentionTag = wasMentioned ? ' (@you)' : '';
    const displayName = senderName ?? shortSenderId(senderId);
    const senderTag = `[${displayName} (${senderId})]`;
    return `${quotePart}${senderTag} ${userContent}${mentionTag}`;
}
/**
 * Layer 4: 媒体元数据上下文（图片/视频/文件本地路径 + 语音 ASR + 引用附件）
 */
function buildDynamicCtx(msg, state, kinds) {
    const lines = [];
    if (msg.attachments && msg.attachments.length > 0) {
        const downloadedByFilename = new Map((state.downloadedFiles ?? []).map(d => [d.filename, d]));
        const voices = [];
        // 一次遍历归类 + 生成媒体行（kinds 由 assembleAgentBody 预归类，避免重复 classify）
        for (let i = 0; i < msg.attachments.length; i += 1) {
            const att = msg.attachments[i];
            const kind = Array.isArray(kinds) ? kinds[i] : classifyContentType(att.content_type);
            if (kind === 'voice') {
                voices.push(att);
                continue;
            }
            const d = downloadedByFilename.get(att.filename);
            lines.push(`- ${renderMediaLine(kind, att.filename, d?.localPath, att.url, att.size)}`);
        }
        // 语音：有 ASR 文本才带文本，否则只带链接（纯文本模型无法消费音频）
        if (voices.length > 0) {
            const asrTexts = voices.map(a => a.asr_refer_text).filter(Boolean);
            if (asrTexts.length > 0) {
                lines.push(`- ASR: ${asrTexts.join(' | ')}`);
            }
            else {
                const urls = voices.map(a => a.url).filter(Boolean);
                if (urls.length > 0)
                    lines.push(`- Voice: ${urls.join(', ')}`);
            }
        }
    }
    // 引用消息的附件（独立于当前消息媒体，不受上一步为空影响）
    const quoteAttachments = state.quote?.attachments;
    if (quoteAttachments && quoteAttachments.length > 0) {
        const downloadedQuote = new Map((state.downloadedQuoteFiles ?? []).map(d => [d.filename, d]));
        lines.push('[Reference attachments]');
        for (const qa of quoteAttachments) {
            const kind = classifyContentType(qa.contentType);
            const d = downloadedQuote.get(qa.filename ?? '');
            if (kind === 'voice') {
                if (qa.asrText)
                    lines.push(`  - Voice: ${qa.asrText}`);
                continue;
            }
            lines.push(`  - ${renderMediaLine(kind, qa.filename, d?.localPath, qa.url, undefined)}`);
        }
    }
    return lines.length > 0 ? lines.join('\n') + '\n\n' : '';
}
/**
 * 渲染单个媒体附件（image/video/file）的上下文行内容，不含列表前缀。
 * 当前消息与引用消息共用，保证附件格式统一。语音不在此处理（见 buildDynamicCtx）。
 */
function renderMediaLine(kind, filename, localPath, url, size) {
    switch (kind) {
        case 'image':
            return localPath
                ? `Image: ${localPath}`
                : `Image: ${url ?? filename ?? 'image'}`;
        case 'video':
            return localPath
                ? `Video: ${localPath}`
                : `Video: ${filename ?? 'video'} (download failed)`;
        case 'file':
            return localPath
                ? `File: ${localPath}`
                : `File: ${filename ?? 'file'} (${formatFileSize(size ?? 0)})`;
    }
}
/**
 * Layer 5: 最终 agentBody 拼合
 */
function buildAgentBody(base, history, isGroup, wasMentioned) {
    if (!isGroup || !wasMentioned || !history || history.length === 0) {
        return base;
    }
    const historyLines = history.map(h => {
        const name = h.senderName ?? shortSenderId(h.senderId);
        return `[${name} (${h.senderId})] ${h.content}`;
    });
    return [
        '[Chat history begins]',
        ...historyLines,
        '',
        '[Chat history ends]',
        '[Current message]',
        base,
    ].join('\n');
}
function extractVoiceTexts(attachments, processed, _logger) {
    const results = [];
    if (processed) {
        for (const pa of processed) {
            if (pa.type === 'voice' && pa.voiceText) {
                results.push({
                    text: pa.voiceText,
                    duration: pa.duration,
                    source: pa.voiceSource ?? 'stt',
                });
            }
        }
    }
    if (results.length === 0 && attachments) {
        for (const att of attachments) {
            if (isVoiceContentType(att.content_type) && att.asr_refer_text) {
                results.push({
                    text: att.asr_refer_text.trim(),
                    source: 'asr',
                });
            }
        }
    }
    return results;
}
/**
 * 附件类型标签（Layer 1 用户消息主体里的轻量提示）。
 * 只标注「带了什么类型的附件」，去重；媒体本地路径在 buildDynamicCtx 提供。
 */
function buildAttachmentTags(attachments, kinds) {
    if (!attachments || attachments.length === 0)
        return '';
    const ks = Array.isArray(kinds) ? kinds : null;
    const labels = {
        image: '[图片]',
        // 视频不生成标签 —— 模型读不了视频内容，给它「[视频]」只会让它编
        // 「视频没收到」这类无意义的话。纯视频消息在 isEmptyMessage 里已被跳过；
        // 图文混合时视频部分静默忽略。
        file: '[文件]',
    };
    const seen = new Set();
    const tags = [];
    for (let i = 0; i < attachments.length; i += 1) {
        const kind = ks ? ks[i] : classifyContentType(attachments[i].content_type);
        if (kind === 'voice' || seen.has(kind))
            continue;
        seen.add(kind);
        const label = labels[kind];
        if (label)
            tags.push(label);
    }
    return tags.join(' ');
}
function formatFileSize(bytes) {
    if (bytes < 1024)
        return `${bytes}B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}
/** 发送者短标识长度（openid 前 N 位，无昵称时兜底） */
const SENDER_SHORT_ID_LEN = 8;
/** 无昵称时用 openid 前 N 位作为匿名标识 */
function shortSenderId(senderId) {
    return senderId.slice(0, SENDER_SHORT_ID_LEN);
}
//# sourceMappingURL=inbound.js.map