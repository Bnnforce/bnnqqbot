/**
 * platform/adapters/satori — Satori 协议适配器（原生 WebSocket + fetch，零新依赖）
 *
 * 一次接入 QQ/TG/Discord/KOOK 等 Satori 服务端（Koishi 生态的协议网关）。
 * 约定：
 *   · 鉴权：token 必填（Authorization: Bearer），空 token 拒绝启动；
 *   · 事件：WebSocket 帧 OP 0(EVENT)/1(PING)/2(PONG)/3(IDENTIFY)/4(READY)；
 *     message-created / guild-member-added 等统一事件；内容以元素编码。
 *   · 发送：HTTP POST /v1/message.create（channel_id + elements + guild_id）；
 *   · 能力：markdown=false / keyboard=false / quote=true / mention=true / recall=true；
 *     无卡片 → 走 numbered/plain 降级。
 */
import { makeMessage } from '../contract.js';

export const SATORI_CAPABILITIES = {
  markdown: false, card: false, keyboard: false, quote: true, mention: true,
  recall: true, mute: true, voice: true, file: true, video: true,
  edit: false, thread: false, reaction: false, pin: false, passiveReply: false,
};

/** 解析 WS 数据帧（JSON 或字符串）→ { op, sn?, payload? }；非法返回 null */
export function parseSatoriFrame(raw) {
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object' || typeof obj.op !== 'number') return null;
    return { op: obj.op, sn: obj.sn, payload: obj.body ?? obj.payload ?? null };
  } catch { return null; }
}

/** Satori 元素数组 → 纯文本（text/at/p 等） */
export function satoriElementsToText(elements) {
  if (!Array.isArray(elements)) return '';
  return elements.map((el) => {
    if (typeof el === 'string') return el;
    if (!el || typeof el !== 'object') return '';
    if (el.type === 'text') return String(el.attributes?.content ?? el.text ?? '');
    if (el.type === 'at') return '@' + String(el.attributes?.name || el.attributes?.id || '');
    return '';
  }).join('');
}

/** 统一部件 → Satori 元素数组 */
export function satoriPartsToElements(parts) {
  const list = Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }];
  const out = [];
  for (const p of list) {
    if (!p) continue;
    if (p.type === 'text') { if (p.text !== undefined && p.text !== '') out.push({ type: 'text', content: String(p.text) }); continue; }
    const src = String(p.path || p.url || '');
    if (!src) continue;
    if (p.type === 'image') out.push({ type: 'img', src });
    else if (p.type === 'voice') out.push({ type: 'audio', src });
    else if (p.type === 'video') out.push({ type: 'video', src });
    else out.push({ type: 'file', src, title: String(p.name || '') });
  }
  if (out.length === 0) out.push({ type: 'text', content: '' });
  return out;
}

/** Satori message-created 事件 → 统一 BnnMessage（纯函数） */
export function satoriEventToMessage(event) {
  if (!event || typeof event !== 'object') return null;
  const type = String(event.type || '');
  if (type !== 'message-created') return null;
  const m = event.message || event;
  const channel = m.channel || event.channel || {};
  const user = m.user || m.member?.user || event.user || {};
  const ctype = String(channel.type || '');
  const isGroup = ctype === 'group' || ctype === 'guild' || ctype === 'channel';
  const content = satoriElementsToText(m.elements ?? m.content);
  const parts = ['text'];
  const els = Array.isArray(m.elements) ? m.elements : [];
  for (const el of els) {
    if (!el || typeof el !== 'object') continue;
    if (el.type === 'img' || el.type === 'image') parts.push('image');
    else if (el.type === 'audio' || el.type === 'voice') parts.push('voice');
    else if (el.type === 'video') parts.push('video');
    else if (el.type === 'file') parts.push('file');
    else if (el.type === 'at') parts.push('mention');
  }
  const r = makeMessage({
    platform: 'satori',
    accountId: String(event.platform ?? m.platform ?? ''),
    scope: isGroup ? 'group' : 'private',
    peerId: String(channel.id ?? event.channel_id ?? user.id ?? ''),
    senderId: String(user.id ?? ''),
    senderName: String(user.name || user.nick || ''),
    parts,
    content,
    replyTo: String(m.quote?.id ?? ''),
    messageId: String(m.id ?? ''),
    ts: Number(event.timestamp ?? m.created_at ?? Date.now()),
    raw: event,
  });
  return r.ok ? r.message : null;
}

/** Satori 发送请求载荷（纯函数）：POST /v1/message.create */
export function satoriSendPayload(target, parts) {
  const els = satoriPartsToElements(parts);
  const isGroup = target?.scope === 'group';
  const body = { channel_id: String(target?.targetId ?? ''), content: els };
  if (isGroup && target?.guildId) body.guild_id = String(target.guildId);
  return body;
}

export function createSatoriAdapter({ url = '', token = '', wsImpl = null, fetchImpl = null, logger = null, pingIntervalMs = 10000, reconnectMs = 2000 } = {}) {
  const F = fetchImpl || (typeof globalThis.fetch === 'function' ? globalThis.fetch : null);
  const WS = wsImpl || (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null);
  let sock = null;
  let running = false;
  let emit = null;
  let lastError = '';
  let reconnects = 0;
  let seq = 0;
  let pingTimer = null;
  const pending = new Map();
  function apiBase() {
    const raw = String(url || '').replace(/\/+$/, '');
    return raw.replace(/^ws(s?):/i, 'http$1:');
  }
  async function rpc(method, body = {}) {
    if (!F) throw new Error('当前环境没有 fetch');
    const res = await F(apiBase() + '/v1/' + method, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    let json = null; try { json = await res.json(); } catch { json = null; }
    if (!res.ok || (json && json.code && json.code !== 0)) {
      throw new Error('satori ' + method + ' failed: ' + String((json && json.message) || ('HTTP ' + res.status)));
    }
    return json;
  }
  function onFrame(data) {
    const frame = parseSatoriFrame(typeof data === 'string' ? data : (data?.data ?? data));
    if (!frame) return;
    if (frame.op === 1) { try { sock?.send?.(JSON.stringify({ op: 2 })); } catch { /* ignore */ } return; }
    if (frame.op === 2) return;
    if (frame.op === 0 && frame.sn !== undefined) { try { if (Number(frame.sn) > seq) seq = Number(frame.sn); } catch { /* ignore */ } }
    const evt = frame.payload;
    if (!evt || typeof evt !== 'object') return;
    const type = String(evt.type || '');
    if (type === 'message-created') {
      const msg = satoriEventToMessage(evt);
      if (msg) { try { emit?.({ type: 'message', message: { ...msg, accountId: msg.accountId || String(evt.platform ?? '') } }); } catch (e) { logger?.warn?.('satori emit failed: ' + (e instanceof Error ? e.message : String(e))); } }
      return;
    }
    if (type.includes('interaction') || type.includes('button')) {
      try { emit?.({ type: 'interaction', payload: { platform: 'satori', data: JSON.stringify(evt), event: evt } }); } catch { /* ignore */ }
    }
  }
  function connect() {
    return new Promise((resolve, reject) => {
      if (!WS) { reject(new Error('当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）')); return; }
      let settled = false;
      try {
        sock = new WS(String(url));
      } catch (e) { reject(e); return; }
      const onOpen = () => { if (settled) return; settled = true; resolve(); };
      const onErr = (e) => { lastError = String(e?.message || e || 'ws error'); if (!settled) { settled = true; reject(new Error(lastError)); } };
      const onMsg = (ev) => onFrame(ev?.data ?? ev);
      if (typeof sock.addEventListener === 'function') {
        sock.addEventListener('open', onOpen);
        sock.addEventListener('error', onErr);
        sock.addEventListener('message', onMsg);
        sock.addEventListener('close', () => { if (running) { reconnects += 1; setTimeout(() => { if (running) connect().catch(() => {}); }, Math.min(60000, Math.max(500, Number(reconnectMs) || 2000))); } });
      } else {
        sock.onopen = onOpen; sock.onerror = onErr; sock.onmessage = onMsg;
      }
      try { sock.send?.(JSON.stringify({ op: 3, body: { token } })); } catch { /* connect 后再发 */ }
    });
  }
  return {
    id: 'satori',
    label: 'Satori',
    capabilities: SATORI_CAPABILITIES,
    async start({ emit: e } = {}) {
      if (!String(token || '').trim()) throw new Error('satori token 未配置（安全要求：拒绝空 token 启动）');
      if (!String(url || '').trim()) throw new Error('satori wsUrl 未配置');
      if (!F) throw new Error('当前环境没有 fetch');
      emit = e; running = true;
      await connect();
      try { sock?.send?.(JSON.stringify({ op: 3, body: { token } })); } catch { /* ignore */ }
      pingTimer = setInterval(() => { try { sock?.send?.(JSON.stringify({ op: 1 })); } catch { /* ignore */ } }, Math.min(120000, Math.max(1000, Number(pingIntervalMs) || 10000)));
      if (pingTimer && typeof pingTimer.unref === 'function') pingTimer.unref();
    },
    async stop() { running = false; if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } try { sock?.close?.(); } catch { /* ignore */ } sock = null; },
    health() { return { state: running ? (sock ? 'online' : 'connecting') : 'offline', lastError, reconnects, seq, pending: pending.size }; },
    async send(target, parts) {
      const body = satoriSendPayload(target, parts);
      const r = await rpc('message.create', body);
      return { ok: true, messageId: String(r?.message?.id ?? r?.id ?? '') };
    },
    async recall(target, messageId) {
      return { ok: true, data: await rpc('message.delete', { channel_id: String(target?.targetId ?? ''), message_id: String(messageId) }) };
    },
  };
}

export default { createSatoriAdapter, satoriEventToMessage, satoriSendPayload, satoriElementsToText, satoriPartsToElements, parseSatoriFrame, SATORI_CAPABILITIES };