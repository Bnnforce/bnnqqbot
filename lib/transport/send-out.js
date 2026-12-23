/**
 * transport/send-out — 出站文本的**唯一出口**
 *
 * 为什么要单一出口：插件里有 5 处会发正文，分散改容易漏
 * （已经踩过两次：改了 outbound.send，群聊走的是 OutboundBuffer，命令走的是
 *  sendMarkdownChunked —— 结果 @ 回敬和引用回敬对那些路径全部失效）。
 *
 * 所有正文发送都必须走这里，它统一负责：
 *   ① replyStyle：@ 回敬前缀（被 @ 时）
 *   ② 分条：按句子切，条数与字节受平台限制
 *   ③ 条间间隔：避免连发触发频控
 *   ⑤ 诊断：每笔发送记一条（hasStyle / mentionLen / chunks）
 *
 * 不使用本出口的三类（各有专门理由）：
 *   · 带 keyboard 的提问/审批 → 必须用 sendMarkdown（send 也可，但官方封装带 keyboard）
 *   · 富媒体（图/视频/语音/文件）→ sendImage/sendVideo/sendVoice/sendFile
 *   · 流式输出 → StreamingWriter（官方群聊不支持流式，仅单聊）
 *
 * @module dsh-bnnqqbot/transport/send-out
 */
import { chunkMarkdownText } from './chunker.js';
import { applyMention } from '../base/reply-style.js';
import { diag } from './diag.js';
import { cacheSentRef } from './msgid-cache.js';
import { withRateLimitRetry } from './retry.js';
import { sanitizeOutgoing } from './send-out-sanitize.js';
import { currentBase } from '../modules/index.js';

/** 多段之间的间隔（毫秒） */
const GAP_MS = 300;

/** QQ 消息类型 */
const MSG_TYPE_TEXT = 0;
const MSG_TYPE_MARKDOWN = 2;
/** 对话默认走纯文本：markdown 是卡片样式，@ 与引用在纯文本里才稳定 */
const DEFAULT_FORMAT = 'text';

/**
 * 算配置里的分条参数。
 *
 * @param {object} config
 */
export function splitOf(config = {}) {
  // messageSplit=false → 不分条，整段一次发出。
  // 之前这个开关只在 schema 里存在、没有任何代码读它 —— 关掉等于没关。
  const splitEnabled = config.messageSplit !== false;
  const maxMessages = splitEnabled
    ? Math.max(1, Math.min(Number(config.messageSplitMax) || 4, 4))
    : 1;
  // textChunkBytes 是字节口径（推荐）；textChunkLimit 是官方的**字符**口径，
  // 直接当字节用会把上限放大约 3 倍，撞平台 40054007。这里换算并压回上限。
  const PLATFORM_MAX_BYTES = 3500;
  const byBytes = Number(config.textChunkBytes);
  const byChars = Number(config.textChunkLimit);
  const estimated = Number.isFinite(byChars) && byChars > 0 ? byChars * 3 : 0;
  const chosen = Number.isFinite(byBytes) && byBytes > 0 ? byBytes : estimated;
  const maxBytes = Math.max(512, Math.min(chosen || PLATFORM_MAX_BYTES, PLATFORM_MAX_BYTES));
  return { maxMessages, maxBytes };
}

/**
 * 发送正文（唯一出口）。
 *
 * @param {{
 *   bot: object,
 *   target: object,         // 必须含 scope / targetId；可有 msgId / eventId / replyStyle
 *   text: string,
 *   config?: object,
 *   tag?: string,           // 诊断用：谁发的
 *   keyboard?: object,      // 有 keyboard 时回退 sendMarkdown
 *   onError?: Function,
 * }} p
 * @returns {Promise<{sent:number, chunks:number, error?:string}>}
 */
/** 模型选择不回复时输出的哨兵（与 lib/prompt/rules.js 保持一致） */
const NO_REPLY_MARKER = '[[NOREPLY]]';

export async function sendOutgoing({ bot, target, text, config = {}, tag = 'text', keyboard, format, noSplit, onError } = {}) {
  let body0 = String(text ?? '');
  if (!bot || !target || body0.trim() === '') return { sent: 0, chunks: 0 };

  // 格式：显式传入 > config.replyFormat > 默认纯文本
  const fmt = format ?? (config.replyFormat === 'markdown' ? 'markdown' : DEFAULT_FORMAT);
  const style = target.replyStyle && typeof target.replyStyle === 'object' ? target.replyStyle : null;
  const mentionRaw = style && style.mentionPrefix ? style.mentionPrefix : '';
  // 引用回敬：target.replyStyle.messageReference（reply-style 算出来的）
  // 只带在第一条消息上（引用是回复这条消息的锚点，分条后续句不重复引用）。
  const messageReference = style && style.messageReference && typeof style.messageReference === 'object'
    ? style.messageReference
    : undefined;
  const referenceOnce = (index) => (index === 0 && messageReference ? messageReference : undefined);
  if (messageReference) {
    diag('send-out.quote', {
      tag,
      scope: target?.scope,
      id: String(messageReference.message_id ?? '').slice(0, 14),
    });
  }
  // 卡片（带 keyboard）必须让 @ 独占一行 —— markdown 的 ### 只有行首才渲染。
  // 普通文本不加分隔符：applyMention 会补一个空格，`@你 你好` 才是正常聊天。
  const mention = mentionRaw ? mentionRaw + (keyboard !== undefined ? '\n\n' : '') : '';
  // 模型判定"这条不该回"：整条丢弃，不发任何东西。
  // 只认「去空白后完全等于标记」的输出，避免正文里提到这个词被误杀。
  if (body0.trim() === NO_REPLY_MARKER) {
    diag('send-out.skip', { tag, scope: target?.scope });
    return { ok: true, sent: 0, chunks: 0, skipped: true };
  }
  /*
   * 出站正文清洗（代码门禁）：废弃控制标记 / 思考块 / 工具报错 / 规则外冒 / 隐私脱敏。
   * 取清洗结果；若整条只剩空白，直接不发（避免群里冒出残渣）。
   */
  {
    const cleaned = sanitizeOutgoing(body0);
    if (cleaned.hits.length > 0) {
      diag('send-out.sanitize', { tag, scope: target?.scope, hits: cleaned.hits });
      body0 = cleaned.text;
      if (body0.trim() === '') return { ok: true, sent: 0, chunks: 0, skipped: true, sanitized: cleaned.hits };
    }
  }
  /*
   * 清理模型伪造的 @ 标签。
   *
   * 线上事故（2026-12-16）：群里出现
   *   <qqbot-at-user id="OWNER001..." /> 头发画不好？
   * —— 模型模仿输入格式，自己拼了个 @ 标签当正文。
   * QQ 不解析这个标签（它只在我们主动拼 mentionPrefix 时才有意义），
   * 于是整串原样显示在群里。
   *
   * 为什么要在这里清理而不是只在提示词里禁止：
   *   提示词管不住幻觉，出站是最后一道闸。真实的 mentionPrefix 是
   *   applyMention 拼进去的，所以这里清理 body0（用户正文）不会误伤它。
   */
  const FAKE_AT_RE = /<qqbot-at-user[^>]*\/?>|<@!?[^>\s]+>/gi;
  const cleanedBody = body0.replace(FAKE_AT_RE, '').replace(/[ \t]{2,}/g, ' ').trimStart();
  if (cleanedBody !== body0) {
    diag('send-out.strip-fake-at', { tag, scope: target?.scope, removed: body0.length - cleanedBody.length });
  }
  const body = applyMention(cleanedBody, mention);

  const split = splitOf(config);
  // body 的 UTF-8 字节数在本次发送里要用于「是否超限 / 诊断 / 无锚点提示」三处，
  // 只算一次（M8：之前重复 Buffer.byteLength 2–3 次）。
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  let chunks;
  if (noSplit === true) {
    // 卡片：**原样发整条**。
    // 不能走 chunkMarkdownText —— 它会按句子重组、丢掉空行，
    // 标题和正文会粘成一行（实测 "### 猜拳出一个"）。
    chunks = bodyBytes > split.maxBytes
      ? chunkMarkdownText(body, split.maxBytes, 8)   // 真超限才退化成切分
      : [body];
  }
  else {
    chunks = chunkMarkdownText(body, split.maxBytes, split.maxMessages);
    // @ 前缀被切开就合并回去。
    //
    // mentionPrefix 是 `<@xxx>\n\n`，而 chunker 按换行分块 ——
    // 结果 @ 单独成一条消息，正文在下一句，看起来像两条不相干的消息。
    // 这里只在「第一条就是纯 @ 前缀」时合并，不影响正常的长度分条。
    if (mention && chunks.length > 1 && String(chunks[0] || '').trim() === mention.trim()) {
      diag('send-out.merge-mention', { before: chunks.length, first: String(chunks[0]).slice(0, 40) });
      chunks[1] = chunks[0] + '\n\n' + chunks[1];
      chunks.shift();
    }
    else if (mention && chunks.length > 1) {
      diag('send-out.merge-skip', {
        why: !mention ? 'no-mention' : 'first-mismatch',
        mention: String(mention).trim().slice(0, 40),
        first: String(chunks[0] || '').trim().slice(0, 40),
      });
    }
  }

  diag('send-out', {
    tag,
    format: fmt,
    scope: target.scope,
    bytes: bodyBytes,
    chunks: chunks.length,
    hasStyle: style !== null,
    hasQuote: Boolean(messageReference),
    mentionLen: mention.length,
    keyboard: keyboard !== undefined,
    // 按钮类型分布：1=回调（点了平台只发 interaction），2=指令（点了把命令填进输入框）。
    // 排查「按了没反应」时先看这里 —— 如果出现 type 2 说明发的是旧结构。
    kbTypes: (() => {
      try {
        const rows = keyboard?.content?.rows ?? [];
        const counts = {};
        for (const row of rows) {
          for (const btn of row.buttons ?? []) {
            const t = String(btn?.action?.type ?? '?');
            counts[t] = (counts[t] ?? 0) + 1;
          }
        }
        return counts;
      } catch { return null; }
    })(),
    targetMsgIdTail: target.msgId ? String(target.msgId).slice(-8) : '',
    // 有锚点 = 被动回复（不占主动配额）；没有 = 主动推送（受 60/qpm 限制）
    anchored: Boolean(target.msgId || target.eventId),
  });
  // 官方：被动回复窗口 60 分钟 / 每条最多 5 次（群主或管理员 50 次）。
  // 没锚点就只能主动推送，受频控（40034100）约束。这里留痕便于排查"发了但没收到"。
  if (!target.msgId && !target.eventId) {
    diag('send-out.no-anchor', { tag, scope: target.scope, bytes: bodyBytes });
  }

  let sent = 0;
  let lastSendResult = null;
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    /**
     * 发一条。messageReference 被平台拒绝时（官方：取被引用消息详情失败会整条不发），
     * 去掉引用重发一次 —— 用户要的是回答，引用只是形态；但必须落 diag，
     * 否则「引用静默失效」会像之前一样查不出来。
     */
    const sendOne = async (ref) => {
      // 真正发出去的那一步：频控失败（确定没发出）自动退避重试；其它失败直接抛。
      const doSend = async () => {
      const canSendRaw = typeof bot.send === 'function';
      if (keyboard !== undefined || canSendRaw === false) {
        // 带按钮的消息：必须用 markdown（keyboard 只能挂在 markdown 上）。
        //
        // 优先自己调 bot.send 而不是 sendMarkdown —— 因为要透传
        // force_verify_image_resource；SDK 的 sendMarkdown 不支持。
        //
        // 这个字段很关键：默认 false 时**图片转存失败消息照样发出去**，
        // 表现是「卡片到了但图不显示」，而且控制台一点提示都没有。
        // 设 true 后转存失败会直接报错，问题立刻可见。
        if (canSendRaw) {
          // 只有「正文里真的有图片」时才强制校验 —— 否则图片转存一失败，
          // 整条卡片都发不出去，连文字和按钮都看不到。
          const hasImage = /!\[[^\]]*\]\(/.test(chunk);
          lastSendResult = await bot.send({
            target,
            msgType: MSG_TYPE_MARKDOWN,
            markdown: { content: chunk },
            keyboard: keyboard === undefined ? undefined : keyboard,
            extra: hasImage ? { force_verify_image_resource: true } : undefined,
            messageReference: ref,
          });
        } else {
          lastSendResult = await bot.sendMarkdown(target, chunk, keyboard === undefined ? undefined : { keyboard });
        }
      } else {
        lastSendResult = await bot.send({
          target,
          ...(fmt === 'markdown'
            ? { msgType: MSG_TYPE_MARKDOWN, markdown: { content: chunk } }
            : { msgType: MSG_TYPE_TEXT, content: chunk }),
          messageReference: ref,
        });
      }
      };
      const retryDelays = Array.isArray(config.send?.rateLimitRetryDelaysMs) && config.send.rateLimitRetryDelaysMs.length ? config.send.rateLimitRetryDelaysMs : undefined;
      await withRateLimitRetry(doSend, { tag: 'send-out:' + tag, ...(retryDelays ? { delays: retryDelays } : {}) });
      sent += 1;
      try {
        const resp = lastSendResult;
        const refIdx = resp?.ext_info?.ref_idx || resp?.ref_idx || '';
        if (refIdx) cacheSentRef(target.scope, target.targetId, refIdx, chunk);
        // 落一条：响应里有没有 ref_idx（引用回敬缓存的反查源），以及本次带没带引用。
        diag('send-out.ref', {
          tag,
          index: i,
          gotRef: Boolean(refIdx),
          gotRefLen: String(refIdx || '').length,
          sentQuote: Boolean(referenceOnce(i)),
          hasExtInfo: Boolean(resp && resp.ext_info),
        });
      } catch { /* 反查缓存失败不影响发送 */ }
      if (i > 0 && i < chunks.length - 1) await new Promise((r) => setTimeout(r, Math.min(2000, Math.max(100, Number(config.send?.chunkGapMs) || GAP_MS))));
    };

    try {
      await sendOne(referenceOnce(i));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (referenceOnce(i)) {
        diag('send-out.quote-rejected', { tag, index: i, error: message.slice(0, 160) });
        try {
          await sendOne(undefined);
          continue;
        } catch (retryErr) {
          const retryMessage = retryErr instanceof Error ? retryErr.message : String(retryErr);
          diag('send-out.fail', { tag, index: i, retry: true, error: retryMessage.slice(0, 160) });
          try { currentBase()?.metrics?.inc?.('sendFail'); } catch { /* ignore */ }
          onError?.(retryErr);
          return { sent, chunks: chunks.length, error: retryMessage };
        }
      }
      diag('send-out.fail', { tag, index: i, error: message.slice(0, 160) });
      try { currentBase()?.metrics?.inc?.('sendFail'); } catch { /* ignore */ }
      onError?.(error);
      return { sent, chunks: chunks.length, error: message };
    }
  }
  if (sent > 0) { try { currentBase()?.metrics?.inc?.('replied'); } catch { /* ignore */ } }
  return { sent, chunks: chunks.length };
}
