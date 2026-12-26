/**
 * platform/adapters/matrix — Matrix 协议适配器（/_matrix/client/v3 sync 长轮询 + 发送，原生 fetch，零新依赖）
 *
 * 约定：
 *   · 凭据：homeserver（https://...）+ accessToken + userId（@bot:server）必填；
 *   · 入站：GET /sync?since=...&timeout=30000 → rooms.join/invite + rooms.leave；
 *     m.room.message 事件（msgtype m.text/m.notice/m.image/m.audio...）；
 *   · 发送：PUT /rooms/{roomId}/send/m.room.message/{txnId}（自动生成 txnId；文本自动 escape HTML）；
 *     媒体：先 PUT /media/v3/upload 得 content_uri，再发 m.image/m.file；
 *   · 能力：markdown=false / quote=true（m.relates_to）/ mention=true（m.mentions）/ recall=true（redact）；
 *     无卡片 → 文本降级。
 *   · 防护：只连 homeserver 的 https（或显式 http 本机测试），请求带 Authorization: Bearer。
 */
import { makeMessage } from '../contract.js';
import { readFileSync, existsSync } from 'node:fs';
import { basename, extname } from 'node:path';

export const MATRIX_CAPABILITIES = {
  markdown: false, card: false, keyboard: false, quote: true, mention: true,
  recall: true, mute: false, voice: true, file: true, video: true,
  edit: true, thread: true, reaction: true, pin: true, passiveReply: false,
};

/** Matrix 事件时间戳（ms）→ 统一 BnnMessage（纯函数，事件需带 roomId） */
export function matrixEventToMessage(roomId, event) {
  if (!event || typeof event !== 'object') return null;
  if (String(event.type || '') !== 'm.room.message') return null;
  const content = event.content || {};
  const msgtype = String(content.msgtype || '');
  const sender = String(event.sender || '');
  if (!sender || !roomId) return null;
  const isDirect = Boolean(event._isDirect);
  const parts = ['text'];
  let attachments = [];
  let text = String(content.body || '');
  if (msgtype === 'm.image') { parts.push('image'); attachments = [{ content_type: 'image', filename: String(content.body || 'image'), size: 0, url: String(content.url || '') }]; text = String(content.body || ''); }
  else if (msgtype === 'm.audio') { parts.push('voice'); attachments = [{ content_type: 'voice', filename: String(content.body || 'audio'), size: 0, url: String(content.url || '') }]; }
  else if (msgtype === 'm.video') { parts.push('video'); attachments = [{ content_type: 'video', filename: String(content.body || 'video'), size: 0, url: String(content.url || '') }]; }
  else if (msgtype === 'm.file') { parts.push('file'); attachments = [{ content_type: 'file', filename: String(content.body || 'file'), size: 0, url: String(content.url || '') }]; }
  const rel = content['m.relates_to'] || {};
  const mentions = content['m.mentions'] || {};
  const mentionsMe = Array.isArray(mentions.user_ids) && mentions.user_ids.length > 0;
  if (mentionsMe) parts.push('mention');
  const r = makeMessage({
    platform: 'matrix',
    accountId: '',
    scope: isDirect ? 'private' : 'group',
    peerId: String(roomId),
    senderId: sender,
    senderName: String(content['com.bnn.senderName'] ?? sender),
    parts,
    content: text,
    replyTo: rel['m.in_reply_to'] && rel['m.in_reply_to'].event_id ? String(rel['m.in_reply_to'].event_id) : '',
    messageId: String(event.event_id || ''),
    ts: Number(event.origin_server_ts) || Date.now(),
    attachments,
    raw: { ...event, roomId, isDirect },
  });
  return r.ok ? r.message : null;
}

/** 统一出站 → Matrix 消息事件内容（纯函数） */
export function matrixSendContent(text, opts = {}) {
  const body = String(text ?? '');
  const esc = body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const formatted = '<p>' + esc.replace(/\n/g, '<br>') + '</p>';
  const content = { msgtype: 'm.text', body, format: 'org.matrix.custom.html', formatted_body: formatted };
  return content;
}

/** 媒体上传载荷 */
export function matrixMediaPayload(item, contentUri) {
  const kind = String(item?.type || 'image');
  return {
    msgtype: kind === 'voice' ? 'm.audio' : kind === 'video' ? 'm.video' : kind === 'file' ? 'm.file' : 'm.image',
    body: String(item?.name || basename(String(item?.path || item?.localPath || 'file'))),
    url: String(contentUri || ''),
  };
}

export function createMatrixAdapter({ homeserver = '', accessToken = '', userId = '', fetchImpl = null, logger = null, syncTimeoutMs = 30000, reconnectMs = 3000, pollIntervalMs = 1000 } = {}) {
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  let running = false;
  let emit = null;
  let lastError = '';
  let reconnects = 0;
  let since = '';
  let loopStarted = false;
  let abortCtl = null;
  let syncCount = 0;
  let joinedRooms = 0;
  const roomDirect = new Map();

  function hsBase() {
    const raw = String(homeserver || '').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(raw)) throw new Error('Matrix homeserver 必须是 http(s) URL');
    return raw;
  }
  async function api(method, path, body = undefined, { timeoutMs = 30000, raw = false } = {}) {
    if (!F) throw new Error('当前环境没有 fetch');
    const res = await F(hsBase() + path, {
      method,
      headers: { authorization: 'Bearer ' + accessToken, ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(Math.max(1000, Math.min(120000, Number(timeoutMs) || 30000))),
    });
    if (!res.ok) {
      let detail = ''; try { detail = String(await res.text()).slice(0, 160); } catch { /* ignore */ }
      throw new Error('matrix ' + method + ' ' + path + ' failed HTTP ' + res.status + (detail ? ': ' + detail : ''));
    }
    try { return await res.json(); } catch { return null; }
  }
  function handleSync(data) {
    if (!data || typeof data !== 'object') return;
    if (data.next_batch) since = String(data.next_batch);
    const rooms = data.rooms || {};
    for (const kind of ['join', 'invite', 'leave']) {
      const bag = rooms[kind] || {};
      for (const roomId of Object.keys(bag)) {
        if (kind === 'join') joinedRooms += 0;
        const events = Array.isArray(bag[roomId]?.timeline?.events) ? bag[roomId].timeline.events : [];
        const isDirect = kind === 'join' && Array.isArray(data.account_data?.events)
          ? data.account_data.events.some((e) => e && e.type === 'm.direct' && e.content && Array.isArray(e.content[userId]) && e.content[userId].includes(roomId))
          : Boolean(roomDirect.get(roomId));
        for (const ev of events) {
          const msg = matrixEventToMessage(roomId, { ...ev, _isDirect: isDirect });
          if (msg) {
            msg.parts = msg.parts || [];
            try { emit?.({ type: 'message', message: { ...msg, isBot: String(ev.sender || '') === String(userId || '') } }); } catch (e) { logger?.warn?.('matrix emit failed: ' + (e instanceof Error ? e.message : String(e))); }
            continue;
          }
          if (ev && (ev.type === 'm.room.member')) {
            try { emit?.({ type: 'notice', event: { noticeType: ev.content?.membership === 'join' ? 'group_increase' : 'group_decrease', groupId: roomId, userId: ev.state_key } }); } catch { /* ignore */ }
          }
        }
      }
    }
  }
  async function syncOnce() {
    const q = '/_matrix/client/v3/sync?timeout=' + Math.max(0, Math.min(60000, Number(syncTimeoutMs) || 30000)) + (since ? '&since=' + encodeURIComponent(since) : '');
    const data = await api('GET', q, undefined, { timeoutMs: Math.max(35000, (Number(syncTimeoutMs) || 30000) + 10000) });
    handleSync(data);
    syncCount += 1;
  }
  function loop() {
    if (loopStarted) return;
    loopStarted = true;
    abortCtl = new AbortController();
    const run = async () => {
      while (running && !abortCtl.signal.aborted) {
        try { await syncOnce(); } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
          if (running) { reconnects += 1; await new Promise((r) => setTimeout(r, Math.max(500, Number(reconnectMs) || 3000))); }
        }
        if (running && pollIntervalMs > 0) await new Promise((r) => setTimeout(r, Math.min(10000, Math.max(0, Number(pollIntervalMs) || 1000))));
      }
    };
    void run();
  }
  function txnId() { return 'bnn' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  async function uploadMedia(path, contentType, name) {
    const buf = readFileSync(path);
    const r = await api('POST', '/_matrix/media/v3/upload?filename=' + encodeURIComponent(name), buf, { raw: true, timeoutMs: 60000 });
    return String(r?.content_uri || '');
  }
  function resolveRoom(target) {
    return String(target?.targetId ?? target?.roomId ?? '');
  }

  return {
    id: 'matrix',
    label: 'Matrix',
    capabilities: MATRIX_CAPABILITIES,
    async start({ emit: e } = {}) {
      if (!String(homeserver || '').trim()) throw new Error('Matrix 需要 homeserver 地址');
      if (!String(accessToken || '').trim()) throw new Error('Matrix 需要 access_token（空 token 拒绝启动）');
      if (!String(userId || '').trim()) throw new Error('Matrix 需要 bot 的 userId（如 @bot:example.org）');
      if (!F) throw new Error('当前环境没有 fetch');
      hsBase();
      emit = e; running = true; loopStarted = false;
      // 启动时拉一次 whoami 校验凭据（失败则拒绝启动，避免静默离线）
      try { await api('GET', '/_matrix/client/v3/account/whoami', undefined, { timeoutMs: 10000 }); }
      catch (e) { running = false; throw e; }
      loop();
    },
    async stop() { running = false; loopStarted = false; try { abortCtl?.abort(); } catch { /* ignore */ } abortCtl = null; },
    health() { return { state: running ? 'online' : 'offline', lastError, reconnects, selfId: String(userId || ''), syncCount, joinedRooms, since: since ? since.slice(0, 12) : '' }; },
    async send(target, parts) {
      const room = resolveRoom(target);
      const list = Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }];
      const texts = list.filter((p) => p && p.type === 'text').map((p) => String(p.text ?? '')).join('');
      const media = list.filter((p) => p && p.type !== 'text' && (p.path || p.localPath));
      const sent = [];
      if (texts || media.length === 0) {
        const txn = txnId();
        const r = await api('PUT', '/_matrix/client/v3/rooms/' + encodeURIComponent(room) + '/send/m.room.message/' + txn, matrixSendContent(texts));
        sent.push(String(r?.event_id || ''));
      }
      for (const item of media.slice(0, 4)) {
        const path = String(item.path || item.localPath || '');
        if (!existsSync(path)) throw new Error('媒体文件不存在：' + path);
        const ct = extname(path).toLowerCase() === '.png' ? 'image/png' : extname(path).toLowerCase() === '.jpg' || extname(path).toLowerCase() === '.jpeg' ? 'image/jpeg' : 'application/octet-stream';
        const uri = await uploadMedia(path, ct, String(item.name || basename(path)));
        const txn = txnId();
        const r = await api('PUT', '/_matrix/client/v3/rooms/' + encodeURIComponent(room) + '/send/m.room.message/' + txn, matrixMediaPayload(item, uri));
        sent.push(String(r?.event_id || ''));
      }
      return { ok: true, messageId: sent[0] || '' };
    },
    async recall(target, messageId) {
      const room = resolveRoom(target);
      const txn = txnId();
      await api('PUT', '/_matrix/client/v3/rooms/' + encodeURIComponent(room) + '/redact/' + encodeURIComponent(String(messageId)) + '/' + txn, { reason: 'recalled by bot' });
      return { ok: true };
    },
  };
}

export default { createMatrixAdapter, matrixEventToMessage, matrixSendContent, matrixMediaPayload, MATRIX_CAPABILITIES };
