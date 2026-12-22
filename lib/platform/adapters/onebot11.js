/**
 * platform/adapters/onebot11 — OneBot v11 适配器（正向 WebSocket，零新依赖）
 *
 * 为什么自写：Node ≥22.4 原生 WebSocket 已稳定（undici），不引 ws（省 158KB+传递依赖），
 * 也避开 OneBot 生态里常见框架的 AGPL 传染。
 *
 * 约定：
 *   · 事件：post_type=message（message_type=group/private）→ makeMessage 归一化；
 *     支持字符串消息与消息段数组（text/at/image/reply/face）。
 *   · 发送：action=send_msg，params={message_type, group_id|user_id, message:[{type:'text',data:{text}}]}；
 *     按 echo 匹配响应。
 *   · token 必填（空 token 拒绝启动，不静默）；端点可注入（测试用）。
 *   · 能力：markdown=false / keyboard=false / quote=true / mention=true / recall=true / mute=true；
 *     无卡片/无流式/无被动窗口 → 走 numbered/plain 降级。
 */
import { makeMessage } from '../contract.js';
import { onebotPartsToSegments } from '../media-parts.js';

export const ONEBOT_CAPABILITIES = {
  markdown: false, card: false, keyboard: false, quote: true, mention: true,
  recall: true, mute: true, voice: true, file: true, video: true,
  edit: false, thread: false, reaction: false, pin: false, passiveReply: false,
};

/** OneBot 事件 → 统一 BnnMessage（纯函数，可单测） */
export function onebotEventToMessage(event) {
  if (!event || event.post_type !== 'message') return null;
  const raw = event;
  const isGroup = event.message_type === 'group';
  const segments = Array.isArray(event.message) ? event.message : null;
  const content = segments
    ? segments.filter((s) => s && s.type === 'text').map((s) => String(s.data?.text ?? '')).join('')
    : String(event.message ?? event.raw_message ?? '');
  const parts = [];
  let replyTo = '';
  if (segments) {
    for (const s of segments) {
      if (!s || !s.type) continue;
      if (s.type === 'text') { if (!parts.includes('text')) parts.push('text'); }
      else if (s.type === 'image') parts.push('image');
      else if (s.type === 'record') parts.push('voice');
      else if (s.type === 'video') parts.push('video');
      else if (s.type === 'file') parts.push('file');
      else if (s.type === 'at') parts.push('mention');
      else if (s.type === 'reply') { parts.push('reply'); replyTo = String(s.data?.id ?? s.data?.message_id ?? ''); }
    }
  }
  const r = makeMessage({
    platform: 'onebot11',
    accountId: String(event.self_id ?? ''),
    scope: isGroup ? 'group' : 'private',
    peerId: String(isGroup ? (event.group_id ?? '') : (event.user_id ?? event.sender?.user_id ?? '')),
    senderId: String(event.sender?.user_id ?? event.user_id ?? ''),
    senderName: String(event.sender?.card || event.sender?.nickname || ''),
    parts,
    content,
    replyTo,
    messageId: event.message_id !== undefined ? String(event.message_id) : '',
    ts: Number(event.time) ? Number(event.time) * 1000 : Date.now(),
    raw,
  });
  return r.ok ? r.message : null;
}

/** 统一出站文本 → OneBot 消息段数组 */
export function onebotTextToSegments(text) {
  return [{ type: 'text', data: { text: String(text ?? '') } }];
}

/** 构造 send_msg 动作载荷（纯函数） */
export function onebotSendPayload(target, text, echo) {
  const isGroup = target?.scope === 'group';
  const params = { message_type: isGroup ? 'group' : 'private', message: onebotTextToSegments(text) };
  if (isGroup) params.group_id = target.targetId;
  else params.user_id = target.targetId;
  return { action: 'send_msg', params, echo: String(echo ?? '') };
}

export function createOneBot11Adapter({ wsImpl = null, url = '', token = '', logger = null } = {}) {
  let sock = null;
  let running = false;
  let emit = null;
  let lastError = '';
  let reconnects = 0;
  const pending = new Map();
  let seq = 0;
  const WS = wsImpl || (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null);

  function connect() {
    if (!WS) throw new Error('当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）');
    return new Promise((resolve, reject) => {
      let settled = false;
      try { sock = new WS(url); } catch (e) { reject(e); return; }
      const onOpen = () => { if (settled) return; settled = true; resolve(); };
      const onErr = (e) => { lastError = String(e?.message || e || 'ws error'); if (!settled) { settled = true; reject(new Error(lastError)); } };
      if (typeof sock.addEventListener === 'function') {
        sock.addEventListener('open', onOpen);
        sock.addEventListener('error', onErr);
        sock.addEventListener('message', (ev) => onSocketMessage(ev?.data ?? ev));
        sock.addEventListener('close', () => { if (running) { reconnects += 1; setTimeout(() => { if (running) connect().catch(() => {}); }, 2000); } });
      } else {
        sock.onopen = onOpen; sock.onerror = onErr;
        sock.onmessage = (ev) => onSocketMessage(ev?.data ?? ev);
        sock.onclose = () => { if (running) { reconnects += 1; } };
      }
    });
  }
  function onSocketMessage(data) {
    let obj; try { obj = typeof data === 'string' ? JSON.parse(data) : JSON.parse(String(data)); } catch { return; }
    if (!obj) return;
    if (obj.post_type === 'message') {
      const msg = onebotEventToMessage(obj);
      if (msg && typeof emit === 'function') {
        try { emit({ type: 'message', message: { ...msg, platform: 'onebot11', accountId: msg.accountId || String(obj.self_id ?? '') } }); } catch (e) { logger?.warn?.('onebot emit failed: ' + (e instanceof Error ? e.message : String(e))); }
      }
      return;
    }
    if (obj.echo !== undefined && pending.has(String(obj.echo))) {
      const p = pending.get(String(obj.echo)); pending.delete(String(obj.echo));
      if (obj.status === 'ok' || obj.retcode === 0) p.resolve(obj.data ?? obj);
      else p.reject(new Error(String(obj.message || obj.wording || 'onebot action failed')));
    }
  }
  function action(obj, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!sock) { reject(new Error('onebot 未连接')); return; }
      const key = obj.echo || ('e' + (++seq));
      const payload = { ...obj, echo: key };
      const timer = setTimeout(() => { pending.delete(String(key)); reject(new Error('onebot action timeout')); }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      pending.set(String(key), {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try { sock.send(JSON.stringify(payload)); } catch (e) { clearTimeout(timer); pending.delete(String(key)); reject(e); }
    });
  }
  return {
    id: 'onebot11',
    label: 'OneBot 11',
    capabilities: ONEBOT_CAPABILITIES,
    async start({ emit: e } = {}) {
      if (!String(token || '').trim()) throw new Error('onebot token 未配置（安全要求：拒绝空 token 启动）');
      if (!String(url || '').trim()) throw new Error('onebot wsUrl 未配置');
      emit = e; running = true;
      await connect();
    },
    async stop() { running = false; try { sock?.close?.(); } catch { /* ignore */ } sock = null; },
    health() { return { state: running ? (sock ? 'online' : 'connecting') : 'offline', lastError, reconnects, pending: pending.size }; },
    async send(target, parts) {
      const hasMedia = Array.isArray(parts) && parts.some((p) => p && p.type && p.type !== 'text' && p.path);
      const text = (Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }])
        .filter((p) => p && p.type === 'text').map((p) => String(p.text ?? '')).join('');
      const payload = onebotSendPayload(target, text);
      if (hasMedia) payload.params.message = onebotPartsToSegments(parts);
      return { ok: true, data: await action(payload) };
    },
    async recall(target, messageId) {
      const isGroup = target?.scope === 'group';
      return { ok: true, data: await action({ action: 'delete_msg', params: { message_id: messageId } }) };
    },
  };
}

export default { createOneBot11Adapter, onebotEventToMessage, onebotTextToSegments, onebotSendPayload, ONEBOT_CAPABILITIES };
