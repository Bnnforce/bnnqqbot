/**
 * platform/adapters/discord — Discord Bot 适配器（Gateway WebSocket + REST，原生 WebSocket/fetch，零新依赖）
 *
 * 约定：
 *   · 鉴权：botToken 必填；REST 用 Authorization: Bot <token>；
 *   · 入站：Gateway v10（JSON 帧：Hello=10 / Identify=2 / Ready=0 / MESSAGE_CREATE dispatch）；
 *     心跳按 hello.heartbeat_interval；reconnect/resume 简化为重连 + 重新 Identify；
 *   · 发送：POST /channels/{id}/messages（content ≤ 2000 字符，超长截断并标注）；
 *     媒体发送用 multipart/form-data（附件）；
 *   · 能力：markdown=true / quote=true（message_reference）/ mention=true / recall=true / edit=true；
 *     无卡片 → 文本降级。
 */
import { makeMessage } from '../contract.js';
import { readFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';

export const DISCORD_CAPABILITIES = {
  markdown: true, card: false, keyboard: false, quote: true, mention: true,
  recall: true, mute: false, voice: false, file: true, video: true,
  edit: true, thread: true, reaction: true, pin: false, passiveReply: false,
};

export const DISCORD_API = 'https://discord.com/api/v10';
export const DISCORD_GATEWAY = 'wss://gateway.discord.gg/?v=10&encoding=json';
/** intents：GUILD_MESSAGES(1<<9) + DIRECT_MESSAGES(1<<12) + MESSAGE_CONTENT(1<<15) */
export const DISCORD_INTENTS = (1 << 9) | (1 << 12) | (1 << 15);

/** Discord MESSAGE_CREATE → 统一 BnnMessage（纯函数） */
export function discordMessageToMessage(d) {
  if (!d || typeof d !== 'object' || !d.id || !d.channel_id) return null;
  const author = d.author || {};
  if (author.bot === true) return null;
  const isGuild = Boolean(d.guild_id);
  const mentions = Array.isArray(d.mentions) ? d.mentions : [];
  const parts = ['text'];
  for (const a of (Array.isArray(d.attachments) ? d.attachments : [])) {
    const ct = String(a.content_type || '');
    if (ct.startsWith('image/')) parts.push('image');
    else if (ct.startsWith('audio/') || ct.startsWith('voice/')) parts.push('voice');
    else if (ct.startsWith('video/')) parts.push('video');
    else parts.push('file');
  }
  if (d.message_reference) parts.push('reply');
  const mentionMe = Array.isArray(d.mentions) && d.mentions.some((m) => m && m.bot === true);
  if (mentionMe && isGuild) parts.push('mention');
  const attachments = (Array.isArray(d.attachments) ? d.attachments : []).map((a) => ({
    content_type: String(a.content_type || 'application/octet-stream').startsWith('image/') ? 'image' : (String(a.content_type || '').startsWith('audio/') ? 'voice' : (String(a.content_type || '').startsWith('video/') ? 'video' : 'file')),
    filename: String(a.filename || 'file'),
    size: Number(a.size) || 0,
    url: String(a.url || ''),
  }));
  const r = makeMessage({
    platform: 'discord',
    accountId: String(d.application_id || ''),
    scope: isGuild ? 'group' : 'private',
    peerId: String(d.channel_id),
    threadId: d.thread ? String(d.channel_id) : '',
    senderId: String(author.id || ''),
    senderName: String(author.global_name || author.username || ''),
    parts,
    content: String(d.content ?? ''),
    replyTo: d.message_reference && d.message_reference.message_id ? String(d.message_reference.message_id) : '',
    messageId: String(d.id),
    ts: Number(d.timestamp ? Date.parse(d.timestamp) : 0) || Date.now(),
    attachments,
    raw: d,
  });
  return r.ok ? r.message : null;
}

/** 统一出站 → Discord REST 消息载荷（纯函数；超 2000 截断） */
export function discordSendPayload(target, text, opts = {}) {
  const content = String(text ?? '');
  const body = { content: content.length > 2000 ? content.slice(0, 1997) + '…' : content };
  if (target?.messageId && opts.quote !== false) body.message_reference = { message_id: String(target.messageId) };
  return body;
}

/** 构造媒体 multipart 的 form-data（Node ≥ 18 有 FormData/Blob） */
export function discordMediaForm(target, item) {
  return { channelId: String(target?.targetId ?? ''), content: String(item?.caption ?? ''), filePath: String(item?.path || item?.localPath || ''), name: String(item?.name || basename(String(item?.path || item?.localPath || 'file'))) };
}

export function createDiscordAdapter({ token = '', wsUrl = DISCORD_GATEWAY, fetchImpl = null, wsImpl = null, logger = null, reconnectMs = 3000, apiTimeoutMs = 15000 } = {}) {
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  const WS = wsImpl || (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null);
  let sock = null;
  let running = false;
  let emit = null;
  let lastError = '';
  let reconnects = 0;
  let heartbeatTimer = null;
  let seq = null;
  let botUserId = '';
  let botTag = '';
  let reconnectTimer = null;

  async function api(method, path, body = undefined, { raw = false, timeoutMs = apiTimeoutMs } = {}) {
    if (!F) throw new Error('当前环境没有 fetch');
    const res = await F(DISCORD_API + path, {
      method,
      headers: { authorization: 'Bot ' + token, ...(body && !raw ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined && !raw ? { body: JSON.stringify(body) } : raw && body !== undefined ? { body } : {}),
      signal: AbortSignal.timeout(Math.max(1000, Math.min(120000, Number(timeoutMs) || 15000))),
    });
    if (!res.ok) {
      let detail = '';
      try { detail = String(await res.text()).slice(0, 160); } catch { /* ignore */ }
      throw new Error('discord ' + method + ' ' + path + ' failed HTTP ' + res.status + (detail ? ': ' + detail : ''));
    }
    if (res.status === 204) return null;
    try { return await res.json(); } catch { return null; }
  }

  function sendHeartbeat() {
    try { sock?.send?.(JSON.stringify({ op: 1, d: seq })); } catch { /* ignore */ }
  }
  function identify() {
    const payload = { op: 2, d: { token, intents: DISCORD_INTENTS, properties: { os: 'linux', browser: 'bnnqqbot', device: 'bnnqqbot' } } };
    try { sock?.send?.(JSON.stringify(payload)); } catch { /* ignore */ }
  }
  function onFrame(raw) {
    let frame = null;
    try { frame = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(String(raw?.data ?? raw)); } catch { return; }
    if (!frame || typeof frame !== 'object') return;
    if (frame.s !== undefined && frame.s !== null) seq = frame.s;
    if (frame.op === 10) {
      const interval = Math.max(1000, Number(frame.d?.heartbeat_interval) || 30000);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(sendHeartbeat, interval);
      if (heartbeatTimer && typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();
      identify();
      return;
    }
    if (frame.op === 1) { sendHeartbeat(); return; }
    if (frame.op === 7 || frame.op === 9) { scheduleReconnect(); return; }
    if (frame.op === 0 && frame.t === 'READY') {
      botUserId = String(frame.d?.user?.id || '');
      botTag = String(frame.d?.user?.username || '');
      return;
    }
    if (frame.op === 0 && frame.t === 'MESSAGE_CREATE') {
      const msg = discordMessageToMessage(frame.d);
      if (!msg) return;
      const withMention = Array.isArray(frame.d?.mentions) && frame.d.mentions.some((m) => m && m.bot === true);
      if (withMention && !msg.parts.includes('mention')) msg.parts.push('mention');
      try { emit?.({ type: 'message', message: { ...msg, accountId: botUserId } }); } catch (e) { logger?.warn?.('discord emit failed: ' + (e instanceof Error ? e.message : String(e))); }
    }
  }
  function scheduleReconnect() {
    if (!running) return;
    reconnects += 1;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { reconnectTimer = null; if (running) connect().catch(() => {}); }, Math.min(60000, Math.max(500, Number(reconnectMs) || 3000)));
    if (reconnectTimer && typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
  }
  function connect() {
    return new Promise((resolve, reject) => {
      if (!WS) { reject(new Error('当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）')); return; }
      let settled = false;
      try { sock = new WS(String(wsUrl)); } catch (e) { reject(e); return; }
      const onOpen = () => { if (settled) return; settled = true; resolve(); };
      const onErr = (e) => { lastError = String(e?.message || e || 'ws error'); if (!settled) { settled = true; reject(new Error(lastError)); } };
      const onMsg = (ev) => onFrame(ev?.data ?? ev);
      const onClose = () => { if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; } if (running) scheduleReconnect(); };
      if (typeof sock.addEventListener === 'function') {
        sock.addEventListener('open', onOpen);
        sock.addEventListener('error', onErr);
        sock.addEventListener('message', onMsg);
        sock.addEventListener('close', onClose);
      } else {
        sock.onopen = onOpen; sock.onerror = onErr; sock.onmessage = onMsg; sock.onclose = onClose;
      }
    });
  }

  return {
    id: 'discord',
    label: 'Discord',
    capabilities: DISCORD_CAPABILITIES,
    async start({ emit: e } = {}) {
      if (!String(token || '').trim()) throw new Error('Discord 需要 Bot Token（空 token 拒绝启动）');
      if (!F || !WS) throw new Error('Discord 适配器需要 fetch 与 WebSocket（Node ≥ 22.4）');
      emit = e; running = true;
      try { await connect(); } catch (e) { running = false; throw e; }
    },
    async stop() {
      running = false;
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      try { sock?.close?.(); } catch { /* ignore */ }
      sock = null;
    },
    health() { return { state: running ? (sock ? 'online' : 'connecting') : 'offline', lastError, reconnects, selfId: botUserId, nickname: botTag }; },
    async send(target, parts) {
      const list = Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }];
      const texts = list.filter((p) => p && p.type === 'text').map((p) => String(p.text ?? '')).join('');
      const media = list.filter((p) => p && p.type !== 'text' && (p.path || p.localPath));
      if (media.length === 0) {
        const r = await api('POST', '/channels/' + encodeURIComponent(String(target?.targetId ?? '')) + '/messages', discordSendPayload(target, texts, { quote: Boolean(target?.messageId) }));
        return { ok: true, messageId: String(r?.id ?? '') };
      }
      const out = [];
      for (const item of media.slice(0, 4)) {
        const path = String(item.path || item.localPath || '');
        if (!existsSync(path)) throw new Error('媒体文件不存在：' + path);
        const form = new FormData();
        form.append('payload_json', JSON.stringify({ content: texts.slice(0, 2000) }));
        const buf = readFileSync(path);
        form.append('files[0]', new Blob([buf]), String(item.name || basename(path)));
        const r = await api('POST', '/channels/' + encodeURIComponent(String(target?.targetId ?? '')) + '/messages', form, { raw: true, timeoutMs: 60000 });
        out.push(String(r?.id ?? ''));
      }
      return { ok: true, messageId: out[0] || '' };
    },
    async recall(target, messageId) {
      await api('DELETE', '/channels/' + encodeURIComponent(String(target?.targetId ?? '')) + '/messages/' + encodeURIComponent(String(messageId)));
      return { ok: true };
    },
  };
}

export default { createDiscordAdapter, discordMessageToMessage, discordSendPayload, discordMediaForm, DISCORD_CAPABILITIES, DISCORD_INTENTS, DISCORD_API, DISCORD_GATEWAY };
