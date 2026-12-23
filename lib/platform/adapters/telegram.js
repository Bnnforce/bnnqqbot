/**
 * platform/adapters/telegram — Telegram Bot API 适配器（原生 fetch + long-poll，零新依赖）
 *
 * 为什么 long-poll 不用 webhook：无公网入口（安全），无证书/回调路由维护；TG 官方为无公网设计。
 * 约定：
 *   · 鉴权：bot token 必填（空则拒绝启动并报错）；
 *   · 入站：getUpdates?offset&timeout=50 → message/callback_query；offset 只在提交后才前进（不丢更新）；
 *   · 网络错误：退避 + 窗口阈值（连续 3 次才重建，不是每错一次都重连）；
 *   · 发送：sendMessage（markdown 不可用→HTML 子集转义 / plain），inline keyboard 支持；
 *   · 能力：markdown=false / card=false / keyboard=true / quote=true / mention=true / recall=true / edit=true；
 *     无卡片 → 走 numbered/plain 降级。
 */
import { makeMessage } from '../contract.js';
import { splitMediaParts } from '../media-parts.js';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

export const TELEGRAM_CAPABILITIES = {
  markdown: false, card: false, keyboard: true, quote: true, mention: true,
  recall: true, mute: false, voice: true, file: true, video: true,
  edit: true, thread: true, reaction: true, pin: true, passiveReply: false,
};

const API_BASE = 'https://api.telegram.org';

/** Telegram update → 统一 BnnMessage（纯函数） */
export function telegramUpdateToMessage(update) {
  if (!update || typeof update !== 'object') return null;
  const m = update.message || update.edited_message || update.channel_post;
  if (!m) return null;
  const chat = m.chat || {};
  const isGroup = chat.type === 'group' || chat.type === 'supergroup';
  const sender = m.from || {};
  const text = String(m.text ?? m.caption ?? '');
  const parts = [];
  if (text) parts.push('text');
  if (Array.isArray(m.photo) && m.photo.length) parts.push('image');
  if (m.document) parts.push('file');
  if (m.voice || m.audio) parts.push('voice');
  if (m.video) parts.push('video');
  if (m.reply_to_message) parts.push('reply');
  if (Array.isArray(m.entities) && m.entities.some((e) => e.type === 'mention' || e.type === 'text_mention')) parts.push('mention');
  const r = makeMessage({
    platform: 'telegram',
    accountId: String(update.__botId ?? ''),
    scope: isGroup ? 'group' : 'private',
    peerId: String(chat.id ?? ''),
    senderId: String(sender.id ?? chat.id ?? ''),
    senderName: String([sender.first_name, sender.last_name].filter(Boolean).join(' ') || sender.username || ''),
    parts,
    content: text,
    replyTo: m.reply_to_message ? String(m.reply_to_message.message_id ?? '') : '',
    messageId: m.message_id !== undefined ? String(m.message_id) : String(update.update_id ?? ''),
    ts: Number(m.date) ? Number(m.date) * 1000 : Date.now(),
    raw: update,
  });
  return r.ok ? r.message : null;
}

/** HTML 转义（Telegram parse_mode=HTML 子集） */
export function tgEscapeHtml(text) {
  return String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 统一出站文本 → sendMessage 载荷（纯函数） */
export function telegramSendPayload(target, text, opts = {}) {
  const payload = { chat_id: target?.targetId, text: tgEscapeHtml(text), parse_mode: opts.parseMode || 'HTML' };
  if (opts.keyboard && Array.isArray(opts.keyboard.inline_keyboard)) payload.reply_markup = { inline_keyboard: opts.keyboard.inline_keyboard };
  if (target?.threadId) payload.message_thread_id = target.threadId;
  return payload;
}

/** 构造 Telegram multipart 表单（媒体发送） */
export function makeMediaForm(target, item) {
  return { chat_id: target?.targetId, fileField: item.type === 'image' ? 'photo' : item.type === 'voice' ? 'voice' : item.type === 'video' ? 'video' : 'document', path: item.path, name: item.name, kind: item.type, threadId: target?.threadId };
}
export function createTelegramAdapter({ token = '', fetchImpl = null, apiBase = API_BASE, logger = null, pollTimeoutSec = 50, apiTimeoutMs = 25000 } = {}) {
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  let running = false;
  let emit = null;
  let offset = 0;
  let pollTimer = null;
  let consecutiveFailures = 0;
  let lastError = '';
  let reconnects = 0;
  let botId = '';
  const FAIL_WINDOW_MS = 60_000;
  const FAIL_THRESHOLD = 3;
  let failWindowStart = 0;

  async function api(method, body, { timeoutMs = Math.min(120000, Math.max(1000, Number(apiTimeoutMs) || 25000)) } = {}) {
    if (!F) throw new Error('当前环境没有 fetch');
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch { /* ignore */ } }, timeoutMs) : null;
    if (timer && typeof timer.unref === 'function') timer.unref();
    try {
      const res = await F(apiBase + '/bot' + token + '/' + method, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}), ...(ctrl ? { signal: ctrl.signal } : {}),
      });
      const json = await res.json().catch(() => null);
      if (!json || json.ok !== true) {
        const desc = json && json.description ? String(json.description) : ('HTTP ' + (res?.status ?? '?'));
        const err = new Error(desc);
        err.status = res?.status;
        throw err;
      }
      return json.result;
    } finally { if (timer) clearTimeout(timer); }
  }

  async function apiMultipart(method, form) {
    const fd = new FormData();
    fd.set('chat_id', String(form.chat_id));
    if (form.threadId) fd.set('message_thread_id', String(form.threadId));
    fd.set(form.fileField, new Blob([readFileSync(form.path)]), form.name || basename(form.path));
    let res;
    const timeout = AbortSignal.timeout(60000);
    try { res = await F(apiBase + '/bot' + token + '/' + method, { method: 'POST', body: fd, signal: timeout }); }
    catch (e) { throw new Error('telegram ' + method + ' failed: ' + (e instanceof Error ? e.message : String(e))); }
    let json = null; try { json = await res.json(); } catch { json = null; }
    if (!json || json.ok !== true) { const desc = json && json.description ? String(json.description) : ('HTTP ' + (res?.status ?? '?')); throw new Error(desc); }
    return json.result;
  }

  async function pollOnce() {
    if (!running) return;
    try {
      const updates = await api('getUpdates', { offset, timeout: pollTimeoutSec, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: (pollTimeoutSec + 10) * 1000 });
      consecutiveFailures = 0;
      if (Array.isArray(updates)) {
        for (const u of updates) {
          if (Number.isFinite(Number(u?.update_id))) offset = Math.max(offset, Number(u.update_id) + 1);
          if (u?.callback_query) {
            try { emit?.({ type: 'interaction', payload: { platform: 'telegram', data: String(u.callback_query.data ?? ''), update: u } }); } catch { /* ignore */ }
            continue;
          }
          const msg = telegramUpdateToMessage({ ...u, __botId: botId });
          if (msg) {
            try { emit?.({ type: 'message', message: { ...msg, platform: 'telegram', accountId: botId } }); } catch (e) { logger?.warn?.('tg emit failed: ' + (e instanceof Error ? e.message : String(e))); }
          }
        }
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      const now = Date.now();
      if (!failWindowStart || now - failWindowStart > FAIL_WINDOW_MS) { failWindowStart = now; consecutiveFailures = 0; }
      consecutiveFailures += 1;
      if (consecutiveFailures >= FAIL_THRESHOLD) { reconnects += 1; consecutiveFailures = 0; failWindowStart = 0; }
      else await new Promise((r) => setTimeout(r, 1000));
    }
    if (running) {
      pollTimer = setTimeout(() => { pollTimer = null; void pollOnce(); }, 50);
      if (pollTimer && typeof pollTimer.unref === 'function') pollTimer.unref();
    }
  }

  return {
    id: 'telegram',
    label: 'Telegram',
    capabilities: TELEGRAM_CAPABILITIES,
    async start({ emit: e } = {}) {
      if (!String(token || '').trim()) throw new Error('telegram bot token 未配置（安全要求：拒绝空 token 启动）');
      if (!F) throw new Error('当前环境没有 fetch');
      const me = await api('getMe', {});
      botId = String(me?.id ?? '');
      emit = e; running = true; consecutiveFailures = 0;
      void pollOnce();
    },
    async stop() { running = false; if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; } },
    health() { return { state: running ? 'online' : 'offline', lastError, reconnects, offset, consecutiveFailures, botId }; },
    async send(target, parts) {
      const split = splitMediaParts(parts);
      let last = null;
      if (split.text) {
        const payload = telegramSendPayload(target, split.text, { keyboard: target?.keyboard });
        last = await api('sendMessage', payload);
      }
      for (const item of split.media) {
        const form = makeMediaForm(target, item);
        const method = item.type === 'image' ? 'sendPhoto' : item.type === 'voice' ? 'sendVoice' : item.type === 'video' ? 'sendVideo' : 'sendDocument';
        last = await apiMultipart(method, form);
      }
      return { ok: true, messageId: String(last?.message_id ?? '') };
    },
    async recall(target, messageId) { return { ok: true, data: await api('deleteMessage', { chat_id: target?.targetId, message_id: Number(messageId) }) }; },
  };
}

export default { createTelegramAdapter, telegramUpdateToMessage, telegramSendPayload, tgEscapeHtml, TELEGRAM_CAPABILITIES };
