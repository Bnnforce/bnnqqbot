/**
 * platform/adapters/onebot11 — OneBot v11 适配器（正向 WebSocket，零新依赖）
 *
 * 对齐 OneBot v11 官方规范（botuniverse/onebot-11）：
 *   · 通信：正向 WebSocket（合并端点 `/`；自动把误填的 `/api`、`/event` 归一成根路径）
 *   · 鉴权：access_token 用官方 query 参数（Node 内置 WebSocket 不能自定义请求头）
 *   · 事件：message / message_sent / notice / request / meta_event（心跳、生命周期）
 *   · 消息段：数组格式与 CQ 码字符串格式都解析；text/face/image/record/video/file/at/reply/forward 等
 *   · API：全部公开动作 + 常用扩展动作，统一 `call(action, params)` 与便捷方法
 *   · 发送：send_msg（群/私聊），支持 reply 引用段、at @段、图片/语音/视频/文件段
 *   · 稳定性：可配置重连间隔/API 超时/心跳超时；断开清理 pending；诊断只记脱敏地址
 *
 * 为什么自写：Node ≥22.4 原生 WebSocket 已稳定（undici），不引 ws（省 158KB+传递依赖），
 * 也避开 OneBot 生态里常见框架的 AGPL 传染。
 *
 * 能力声明：markdown=false / card=false / keyboard=false（官方 v11 无此语义，走 numbered/plain 降级）；
 * quote/mention/recall/mute/voice/file/video=true 且已真实接线。
 */
import { makeMessage } from '../contract.js';
import { onebotPartsToSegments } from '../media-parts.js';
import { diag } from '../../transport/diag.js';

export const ONEBOT_CAPABILITIES = {
  markdown: false, card: false, keyboard: false, quote: true, mention: true,
  recall: true, mute: true, voice: true, file: true, video: true,
  edit: false, thread: false, reaction: false, pin: false, passiveReply: false,
};

/** OneBot v11 公开 API（官方 api/public.md） */
export const ONEBOT_PUBLIC_ACTIONS = Object.freeze([
  'send_private_msg', 'send_group_msg', 'send_msg', 'delete_msg', 'get_msg', 'get_forward_msg',
  'send_like', 'set_group_kick', 'set_group_ban', 'set_group_anonymous_ban', 'set_group_whole_ban',
  'set_group_admin', 'set_group_anonymous', 'set_group_card', 'set_group_name', 'set_group_leave',
  'set_group_special_title', 'set_friend_add_request', 'set_group_add_request',
  'get_login_info', 'get_stranger_info', 'get_friend_list', 'get_group_info', 'get_group_list',
  'get_group_member_info', 'get_group_member_list', 'get_group_honor_info', 'get_cookies',
  'get_csrf_token', 'get_credentials', 'get_record', 'get_image', 'can_send_image',
  'can_send_record', 'get_status', 'get_version_info', 'set_restart', 'clean_cache',
]);

/** OneBot v11 扩展/隐藏 API（api/hidden.md；各实现支持度不同，调用失败如实返回） */
export const ONEBOT_EXTRA_ACTIONS = Object.freeze([
  'send_group_forward_msg', 'send_private_forward_msg', 'mark_msg_as_read',
  'get_group_file_system_info', 'get_group_root_files', 'get_group_files_by_folder',
  'get_group_file_url', 'upload_group_file', 'delete_group_file', 'create_group_file_folder',
  'delete_group_folder', 'upload_private_file', 'get_group_msg_history', 'get_friend_msg_history',
  'get_online_clients', 'set_group_remark',
]);

export const ONEBOT_ACTION_NAMES = Object.freeze([...ONEBOT_PUBLIC_ACTIONS, ...ONEBOT_EXTRA_ACTIONS]);

/** CQ 码转义解码（官方 message/string.md） */
export function cqUnescape(text) {
  return String(text ?? '')
    .replace(/&#91;/g, '[')
    .replace(/&#93;/g, ']')
    .replace(/&#44;/g, ',')
    .replace(/&amp;/g, '&');
}

/** CQ 码字符串 → 消息段数组（纯函数；无 CQ 码时返回单个 text 段） */
export function parseCQString(input) {
  const s = String(input ?? '');
  if (!s.includes('[CQ:')) return [{ type: 'text', data: { text: s } }];
  const out = [];
  const re = /\[CQ:([A-Za-z0-9_.-]+)((?:,[^,\]]+=[^\]]*)*)\]/g;
  let m;
  let last = 0;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) {
      const text = cqUnescape(s.slice(last, m.index));
      if (text) out.push({ type: 'text', data: { text } });
    }
    const data = {};
    if (m[2]) {
      for (const kv of m[2].slice(1).split(',')) {
        const i = kv.indexOf('=');
        if (i > 0) data[kv.slice(0, i)] = cqUnescape(kv.slice(i + 1));
      }
    }
    out.push({ type: m[1], data });
    last = re.lastIndex;
  }
  if (last < s.length) {
    const text = cqUnescape(s.slice(last));
    if (text) out.push({ type: 'text', data: { text } });
  }
  return out.length > 0 ? out : [{ type: 'text', data: { text: s } }];
}

/** 从事件取消息段：数组优先；字符串按 CQ 码解析；raw_message 兜底 */
export function onebotSegmentsOfEvent(event) {
  const raw = event && typeof event === 'object' ? event : {};
  if (Array.isArray(raw.message)) return raw.message.filter((seg) => seg && typeof seg === 'object');
  if (typeof raw.message === 'string') return parseCQString(raw.message);
  if (typeof raw.raw_message === 'string' && raw.raw_message.includes('[CQ:')) return parseCQString(raw.raw_message);
  return [];
}

const IMAGE_EXT_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

function extOf(s) {
  const m = /\.([A-Za-z0-9]{1,8})(?:[?#]|$)/.exec(String(s || ''));
  return m ? m[1].toLowerCase() : '';
}

/** 从消息段取一个安全文件名（OneBot 的 file 可能是路径/URL/哈希名） */
function filenameOfSegment(seg, index) {
  const d = seg && seg.data ? seg.data : {};
  const raw = String(d.name || d.file || d.url || '');
  const clean = raw.split(/[?#]/)[0];
  const pieces = clean.split(/[\\/]/);
  const base = pieces[pieces.length - 1] || '';
  if (base && base.length <= 80 && /\.[A-Za-z0-9]{1,8}$/.test(base)) return base;
  const ext = seg.type === 'image' ? '.png' : seg.type === 'record' ? '.amr' : seg.type === 'video' ? '.mp4' : '';
  return 'onebot-' + String(seg.type || 'file') + '-' + index + ext;
}

/** 消息段 → 统一附件（供基础层媒体下载链路；只带 http(s) URL 可下载） */
function attachmentOfSegment(seg, index) {
  const d = seg && seg.data ? seg.data : {};
  const urlRaw = String(d.url || '');
  const fileRaw = String(d.file || '');
  const url = /^https:\/\//i.test(urlRaw) ? urlRaw : (/^https:\/\//i.test(fileRaw) ? fileRaw : '');
  const filename = filenameOfSegment(seg, index);
  let contentType = 'application/octet-stream';
  if (seg.type === 'image') {
    contentType = IMAGE_EXT_TYPES[extOf(filename || urlRaw)] || IMAGE_EXT_TYPES[extOf(urlRaw)] || 'image/png';
  } else if (seg.type === 'record') contentType = 'audio/amr';
  else if (seg.type === 'video') contentType = 'video/mp4';
  else if (seg.type === 'file') {
    const ext = extOf(filename || urlRaw);
    if (ext === 'mp4' || ext === 'mov') contentType = 'video/' + (ext === 'mov' ? 'quicktime' : 'mp4');
    else if (IMAGE_EXT_TYPES[ext]) contentType = IMAGE_EXT_TYPES[ext];
    else if (ext === 'pdf') contentType = 'application/pdf';
  }
  const out = { content_type: contentType, filename, size: 0, url };
  if (!url && !fileRaw) return null;
  return out;
}

/** parts 里去重的段类型 → 统一部件名 */
const PART_OF_SEGMENT = {
  text: 'text', face: 'face', image: 'image', record: 'voice', video: 'video', file: 'file',
  reply: 'reply', forward: 'forward', node: 'forward', rps: 'rps', dice: 'dice', shake: 'poke',
  poke: 'poke', location: 'location', contact: 'contact', music: 'music', share: 'share',
  xml: 'xml', json: 'json', card: 'card', markdown: 'markdown',
};

/**
 * OneBot 消息事件 → 统一 BnnMessage（纯函数，可单测）
 *
 * @returns {object|null} 非 message 事件返回 null（meta_event / notice / request 走 onebotNonMessageEvent）
 */
export function onebotEventToMessage(event) {
  if (!event || event.post_type !== 'message') return null;
  const selfId = String(event.self_id ?? '');
  const isGroup = event.message_type === 'group';
  const segments = onebotSegmentsOfEvent(event);
  const content = segments
    .filter((s) => s && s.type === 'text')
    .map((s) => String(s.data?.text ?? ''))
    .join('');
  const parts = [];
  const attachments = [];
  let replyTo = '';
  const addPart = (name) => { if (name && !parts.includes(name)) parts.push(name); };
  segments.forEach((s, i) => {
    if (!s || !s.type) return;
    const type = String(s.type);
    if (type === 'at') {
      const qq = String(s.data?.qq ?? '');
      if (qq && qq === selfId) addPart('mention');
      else addPart('at');
      return;
    }
    if (type === 'reply') {
      addPart('reply');
      const id = s.data?.id ?? s.data?.message_id ?? s.data?.msg_id;
      if (id !== undefined && id !== '') replyTo = String(id);
      return;
    }
    if (type === 'image' || type === 'record' || type === 'video' || type === 'file') {
      addPart(PART_OF_SEGMENT[type] || type);
      const att = attachmentOfSegment(s, i);
      if (att) attachments.push(att);
      return;
    }
    const mapped = PART_OF_SEGMENT[type];
    if (mapped) addPart(mapped);
  });
  const r = makeMessage({
    platform: 'onebot11',
    accountId: selfId,
    scope: isGroup ? 'group' : 'private',
    peerId: String(isGroup ? (event.group_id ?? '') : (event.user_id ?? event.sender?.user_id ?? '')),
    senderId: String(event.sender?.user_id ?? event.user_id ?? ''),
    senderName: String(event.sender?.card || event.sender?.nickname || event.sender?.screen_name || ''),
    parts,
    content,
    replyTo,
    messageId: event.message_id !== undefined ? String(event.message_id) : '',
    ts: Number(event.time) ? Number(event.time) * 1000 : Date.now(),
    attachments,
    raw: event,
  });
  return r.ok ? r.message : null;
}

/** 非消息事件（notice / request / meta_event / message_sent）→ 结构化事件（纯函数） */
export function onebotNonMessageEvent(event) {
  if (!event || typeof event !== 'object' || !event.post_type) return null;
  if (event.post_type === 'notice') {
    return {
      kind: 'notice',
      noticeType: String(event.notice_type || ''),
      subType: String(event.sub_type || ''),
      groupId: String(event.group_id ?? ''),
      userId: String(event.user_id ?? ''),
      operatorId: String(event.operator_id ?? ''),
      targetId: String(event.target_id ?? ''),
      messageId: String(event.message_id ?? ''),
      duration: Number(event.duration) || 0,
      file: event.file ? { name: String(event.file.name || ''), size: Number(event.file.size) || 0 } : null,
      raw: event,
    };
  }
  if (event.post_type === 'request') {
    return {
      kind: 'request',
      requestType: String(event.request_type || ''),
      subType: String(event.sub_type || ''),
      groupId: String(event.group_id ?? ''),
      userId: String(event.user_id ?? ''),
      comment: String(event.comment ?? ''),
      flag: String(event.flag ?? ''),
      raw: event,
    };
  }
  if (event.post_type === 'meta_event') {
    return {
      kind: 'meta',
      metaType: String(event.meta_event_type || ''),
      subType: String(event.sub_type || ''),
      interval: Number(event.interval) || 0,
      status: event.status || null,
      raw: event,
    };
  }
  if (event.post_type === 'message_sent') return { kind: 'self-message', raw: event };
  return null;
}

/** 统一出站文本 → OneBot 消息段数组 */
export function onebotTextToSegments(text) {
  return [{ type: 'text', data: { text: String(text ?? '') } }];
}

/** 给消息段加 reply/at 前缀（纯函数；不修改入参数组） */
export function onebotComposeSegments(segments, { replyTo = '', mentionId = '' } = {}) {
  const rest = Array.isArray(segments) ? segments.map((s) => (s && typeof s === 'object' ? { ...s, data: s.data ? { ...s.data } : s.data } : s)) : [];
  if (mentionId) {
    if (rest.length > 0 && rest[0] && rest[0].type === 'text') {
      rest[0].data = { ...(rest[0].data || {}), text: ' ' + String(rest[0].data?.text ?? '') };
    } else {
      rest.unshift({ type: 'text', data: { text: ' ' } });
    }
  }
  const out = [];
  if (replyTo !== undefined && replyTo !== null && String(replyTo) !== '') {
    const id = String(replyTo);
    out.push({ type: 'reply', data: { id: /^\d+$/.test(id) ? Number(id) : id } });
  }
  if (mentionId) out.push({ type: 'at', data: { qq: String(mentionId) } });
  out.push(...rest);
  if (out.length === 0) out.push({ type: 'text', data: { text: '' } });
  return out;
}

/** 构造 send_msg 动作载荷（纯函数；兼容旧测试签名） */
export function onebotSendPayload(target, text, echo = '', opts = {}) {
  const isGroup = target?.scope === 'group';
  const parts = Array.isArray(opts.parts) ? opts.parts : [{ type: 'text', text: String(text ?? '') }];
  const message = onebotComposeSegments(onebotPartsToSegments(parts), { replyTo: opts.replyTo, mentionId: opts.mentionId });
  const params = { message_type: isGroup ? 'group' : 'private', message };
  if (isGroup) params.group_id = target.targetId;
  else params.user_id = target.targetId;
  return { action: 'send_msg', params, echo: String(echo ?? '') };
}

/** 正向 WebSocket 地址归一：合并端点才同时提供 API 与事件（/api、/event 是单向端点） */
export function normalizeOneBotWsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.pathname = (u.pathname || '/').replace(/\/?(?:api|event)\/?$/i, '/').replace(/\/{2,}/g, '/');
    if (!u.pathname.startsWith('/')) u.pathname = '/' + u.pathname;
    return u.toString();
  } catch {
    return s;
  }
}

/** 带 access_token 的连接地址（官方通信方式：?access_token=；已有则不重复加） */
export function onebotConnectUrl(raw, token) {
  const base = normalizeOneBotWsUrl(raw);
  const tk = String(token || '').trim();
  if (!base || !tk) return base;
  try {
    const u = new URL(base);
    if (!u.searchParams.has('access_token')) u.searchParams.set('access_token', tk);
    return u.toString();
  } catch {
    return base;
  }
}

/** 脱敏连接地址（诊断/日志绝不出现 token 明文） */
export function redactOneBotUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    if (u.searchParams.has('access_token')) u.searchParams.set('access_token', '***');
    return u.toString();
  } catch {
    return String(raw || '').replace(/access_token=[^&]+/i, 'access_token=***');
  }
}

/**
 * 造 OneBot11 适配器（正向 WebSocket）。
 *
 * @param {{wsImpl?:Function, url:string, token:string, selfId?:string, logger?:object,
 *   reconnectMs?:number, timeoutMs?:number, heartbeatTimeoutMs?:number}} p
 */
export function createOneBot11Adapter({ wsImpl = null, url = '', token = '', selfId = '', logger = null,
  reconnectMs = 3000, timeoutMs = 15000, heartbeatTimeoutMs = 60000 } = {}) {
  let sock = null;
  let running = false;
  let emit = null;
  let lastError = '';
  let lastActionError = '';
  let reconnects = 0;
  let connectedAt = 0;
  let lastActivityAt = 0;
  let lastHeartbeatAt = 0;
  let heartbeatCount = 0;
  let lastLifecycle = '';
  let closeCode = 0;
  let closeReason = '';
  let loginInfo = null;
  let versionInfo = null;
  let apiCalls = 0;
  let apiErrors = 0;
  let reconnectTimer = null;
  let watchdogTimer = null;
  const pending = new Map();
  let seq = 0;
  const WS = wsImpl || (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null);
  const RECONNECT_MS = Math.max(200, Number(reconnectMs) || 3000);
  const ACTION_TIMEOUT_MS = Math.max(1000, Number(timeoutMs) || 15000);
  const HEARTBEAT_TIMEOUT_MS = Math.max(5000, Number(heartbeatTimeoutMs) || 60000);

  function safeEmit(evt) {
    if (typeof emit !== 'function') return;
    try { emit(evt); } catch (e) { logger?.warn?.('onebot emit failed: ' + (e instanceof Error ? e.message : String(e))); }
  }

  function clearReconnect() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }
  function stopWatchdog() {
    if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
  }
  function startWatchdog() {
    stopWatchdog();
    watchdogTimer = setInterval(() => {
      if (!running || !sock) return;
      const last = lastActivityAt || connectedAt || Date.now();
      if (Date.now() - last > HEARTBEAT_TIMEOUT_MS) {
        lastError = '心跳超时：' + Math.round(HEARTBEAT_TIMEOUT_MS / 1000) + 's 未收到 OneBot 事件';
        try { diag('onebot.heartbeat-timeout', { platform: 'onebot11', lastLifecycle }); } catch { /* ignore */ }
        try { sock.close?.(); } catch { /* close 事件里安排重连 */ }
      }
    }, Math.max(1000, Math.min(Math.round(HEARTBEAT_TIMEOUT_MS / 3), 30000)));
    if (typeof watchdogTimer.unref === 'function') watchdogTimer.unref();
  }

  function scheduleReconnect() {
    if (!running || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!running) return;
      connect().then(() => { void refreshLogin(); }).catch((e) => {
        lastError = e instanceof Error ? e.message : String(e);
        scheduleReconnect();
      });
    }, RECONNECT_MS);
    if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
  }

  function connect() {
    if (!WS) return Promise.reject(new Error('当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）'));
    return new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try { ws = new WS(onebotConnectUrl(url, token)); } catch (e) { lastError = String(e?.message || e || 'ws error'); reject(e); return; }
      sock = ws;
      const onOpen = () => {
        if (settled) return;
        settled = true;
        connectedAt = Date.now();
        lastActivityAt = Date.now();
        lastError = '';
        closeCode = 0; closeReason = '';
        resolve();
      };
      const onErr = (e) => {
        lastError = String(e?.message || e || 'ws error');
        if (e && e.code) lastError += '（' + e.code + '）';
        if (!settled) { settled = true; reject(new Error(lastError)); }
      };
      const onMsg = (ev) => onSocketMessage(ev?.data ?? ev);
      const onClose = (ev) => {
        if (sock === ws) sock = null;
        closeCode = Number(ev?.code) || 0;
        closeReason = String(ev?.reason || '');
        if (!settled) {
          settled = true;
          lastError = '连接被关闭' + (closeCode ? '（' + closeCode + (closeReason ? ' ' + closeReason : '') + '）' : '') + '：检查 OneBot WebSocket 是否启用、地址与 access_token';
          reject(new Error(lastError));
          return;
        }
        if (running) {
          // 旧连接上的在途请求已不可能拿到 echo：立刻失败，避免工具/发送等到超时
          for (const [, p] of pending) { try { p.reject(new Error('onebot 连接已断开')); } catch { /* ignore */ } }
          pending.clear();
          reconnects += 1;
          lastActivityAt = 0;
          lastError = '连接断开' + (closeCode ? '（' + closeCode + '）' : '') + '，' + RECONNECT_MS + 'ms 后重连';
          try { logger?.warn?.('[onebot] ' + lastError); } catch { /* ignore */ }
          scheduleReconnect();
        }
      };
      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', onOpen);
        ws.addEventListener('error', onErr);
        ws.addEventListener('message', onMsg);
        ws.addEventListener('close', onClose);
      } else {
        ws.onopen = onOpen;
        ws.onerror = onErr;
        ws.onmessage = onMsg;
        ws.onclose = onClose;
      }
    });
  }

  function onSocketMessage(data) {
    lastActivityAt = Date.now();
    let obj;
    try { obj = typeof data === 'string' ? JSON.parse(data) : JSON.parse(String(data)); } catch { return; }
    if (!obj || typeof obj !== 'object') return;
    if (obj.post_type === 'meta_event') {
      if (obj.meta_event_type === 'heartbeat') {
        lastHeartbeatAt = Date.now();
        heartbeatCount += 1;
      } else if (obj.meta_event_type === 'lifecycle') {
        lastLifecycle = String(obj.sub_type || '');
        if (obj.sub_type === 'connect') { lastError = ''; void refreshLogin(); }
      }
      const evt = onebotNonMessageEvent(obj);
      if (evt) safeEmit({ type: 'meta', event: evt, raw: obj });
      return;
    }
    if (obj.post_type === 'message') {
      const msg = onebotEventToMessage(obj);
      if (msg) safeEmit({ type: 'message', message: msg });
      return;
    }
    if (obj.post_type === 'notice' || obj.post_type === 'request' || obj.post_type === 'message_sent') {
      const evt = onebotNonMessageEvent(obj);
      if (!evt) return;
      safeEmit({ type: evt.kind === 'self-message' ? 'self' : evt.kind, event: evt, raw: obj });
      return;
    }
    if (obj.echo !== undefined && pending.has(String(obj.echo))) {
      const p = pending.get(String(obj.echo));
      pending.delete(String(obj.echo));
      if (obj.status === 'ok' || obj.retcode === 0) p.resolve(obj.data ?? obj);
      else {
        const msg = String(obj.message || obj.wording || obj.msg || 'onebot action failed');
        const err = new Error(msg + (obj.retcode !== undefined ? '（retcode ' + obj.retcode + '）' : ''));
        err.retcode = Number(obj.retcode) || 0;
        p.reject(err);
      }
    }
  }

  /** 调 OneBot API（带 echo 匹配与超时） */
  function action(obj, timeoutMs = ACTION_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (!sock) { reject(new Error('onebot 未连接')); return; }
      const key = obj.echo || ('e' + (++seq));
      const payload = { ...obj, echo: key };
      const timer = setTimeout(() => {
        pending.delete(String(key));
        reject(new Error('onebot action timeout（' + String(obj.action || '') + '）'));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
      pending.set(String(key), {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try { sock.send(JSON.stringify(payload)); } catch (e) {
        clearTimeout(timer);
        pending.delete(String(key));
        reject(e);
      }
    });
  }

  function call(actionName, params = {}, timeoutMs = ACTION_TIMEOUT_MS) {
    apiCalls += 1;
    return action({ action: String(actionName), params: params && typeof params === 'object' ? params : {} }, timeoutMs)
      .then((data) => data)
      .catch((err) => {
        apiErrors += 1;
        lastActionError = String(err && err.message ? err.message : err).slice(0, 200);
        try { diag('onebot.action-fail', { platform: 'onebot11', action: String(actionName), error: lastActionError.slice(0, 160) }); } catch { /* ignore */ }
        throw err;
      });
  }

  async function refreshLogin() {
    try {
      const info = await call('get_login_info', {}, Math.min(ACTION_TIMEOUT_MS, 8000));
      if (info && (info.user_id !== undefined || info.nickname !== undefined)) {
        loginInfo = { userId: String(info.user_id ?? ''), nickname: String(info.nickname ?? '') };
      }
      try {
        const ver = await call('get_version_info', {}, Math.min(ACTION_TIMEOUT_MS, 3000));
        if (ver && typeof ver === 'object') {
          versionInfo = { appName: String(ver.app_name ?? ver.appName ?? ''), appVersion: String(ver.app_version ?? ver.appVersion ?? ''), protocolVersion: String(ver.protocol_version ?? '') };
        }
      } catch { /* 可选能力：实现可以不支持 get_version_info */ }
    } catch { /* 连接刚建立/实现不支持时不算失败 */ }
  }

  const actions = {
    call,
    getLoginInfo: () => call('get_login_info'),
    getStatus: () => call('get_status'),
    getVersionInfo: () => call('get_version_info'),
    getGroupInfo: (groupId, noCache = false) => call('get_group_info', { group_id: String(groupId), ...(noCache ? { no_cache: true } : {}) }),
    getGroupList: () => call('get_group_list'),
    getGroupMemberInfo: (groupId, userId, noCache = false) => call('get_group_member_info', { group_id: String(groupId), user_id: String(userId), ...(noCache ? { no_cache: true } : {}) }),
    getGroupMemberList: (groupId) => call('get_group_member_list', { group_id: String(groupId) }),
    getGroupHonorInfo: (groupId, type = 'all') => call('get_group_honor_info', { group_id: String(groupId), type }),
    getGroupMsgHistory: (groupId, count = 20, messageSeq) => call('get_group_msg_history', { group_id: String(groupId), count, ...(messageSeq ? { message_seq: messageSeq } : {}) }),
    getFriendMsgHistory: (userId, count = 20, messageSeq) => call('get_friend_msg_history', { user_id: String(userId), count, ...(messageSeq ? { message_seq: messageSeq } : {}) }),
    getStrangerInfo: (userId, noCache = false) => call('get_stranger_info', { user_id: String(userId), ...(noCache ? { no_cache: true } : {}) }),
    getFriendList: () => call('get_friend_list'),
    getMsg: (messageId, timeoutMs) => call('get_msg', { message_id: String(messageId) }, timeoutMs || ACTION_TIMEOUT_MS),
    deleteMsg: (messageId) => call('delete_msg', { message_id: messageId }),
    getForwardMsg: (idOrForward) => (idOrForward && typeof idOrForward === 'object'
      ? call('get_forward_msg', { message_id: idOrForward.id ?? idOrForward.message_id, id: idOrForward.id })
      : call('get_forward_msg', { message_id: idOrForward, id: idOrForward })),
    sendLike: (userId, times = 10) => call('send_like', { user_id: String(userId), times: Math.max(1, Math.min(10, Number(times) || 1)) }),
    setGroupKick: (groupId, userId, rejectAddRequest = false) => call('set_group_kick', { group_id: String(groupId), user_id: String(userId), reject_add_request: rejectAddRequest === true }),
    setGroupBan: (groupId, userId, duration = 1800) => call('set_group_ban', { group_id: String(groupId), user_id: String(userId), duration: Math.max(0, Number(duration) || 0) }),
    setGroupWholeBan: (groupId, enable = true) => call('set_group_whole_ban', { group_id: String(groupId), enable: enable === true }),
    setGroupAdmin: (groupId, userId, enable = true) => call('set_group_admin', { group_id: String(groupId), user_id: String(userId), enable: enable === true }),
    setGroupCard: (groupId, userId, card = '') => call('set_group_card', { group_id: String(groupId), user_id: String(userId), card: String(card || '') }),
    setGroupName: (groupId, groupName) => call('set_group_name', { group_id: String(groupId), group_name: String(groupName || '') }),
    setGroupLeave: (groupId, isDismiss = false) => call('set_group_leave', { group_id: String(groupId), is_dismiss: isDismiss === true }),
    setGroupSpecialTitle: (groupId, userId, specialTitle = '', duration = -1) => call('set_group_special_title', { group_id: String(groupId), user_id: String(userId), special_title: String(specialTitle || ''), duration }),
    setFriendAddRequest: (flag, approve = true, remark = '') => call('set_friend_add_request', { flag: String(flag || ''), approve: approve === true, remark: String(remark || '') }),
    setGroupAddRequest: (flag, subType, approve = true, reason = '') => call('set_group_add_request', { flag: String(flag || ''), sub_type: String(subType || ''), approve: approve === true, reason: String(reason || '') }),
    sendGroupForwardMsg: (groupId, messages) => call('send_group_forward_msg', { group_id: String(groupId), messages }),
    sendPrivateForwardMsg: (userId, messages) => call('send_private_forward_msg', { user_id: String(userId), messages }),
    uploadGroupFile: (groupId, file, name, folder) => call('upload_group_file', { group_id: String(groupId), file: String(file), name: String(name || ''), ...(folder ? { folder } : {}) }),
    uploadPrivateFile: (userId, file, name) => call('upload_private_file', { user_id: String(userId), file: String(file), name: String(name || '') }),
    getGroupFileUrl: (groupId, fileId) => call('get_group_file_url', { group_id: String(groupId), file_id: String(fileId) }),
    getImage: (file) => call('get_image', { file: String(file) }),
    getRecord: (file, outFormat = 'mp3') => call('get_record', { file: String(file), out_format: String(outFormat) }),
    canSendImage: () => call('can_send_image'),
    canSendRecord: () => call('can_send_record'),
    markMsgAsRead: (messageId) => call('mark_msg_as_read', { message_id: messageId }),
    cleanCache: () => call('clean_cache'),
    setRestart: () => call('set_restart'),
  };

  return {
    id: 'onebot11',
    label: 'OneBot 11',
    capabilities: ONEBOT_CAPABILITIES,
    /** 回复元信息（引用/at 段）由适配器原生处理（runtime 用此标记决定是否传 replyStyle.mentionId/messageReference） */
    replyMeta: true,
    ...actions,
    async start({ emit: e } = {}) {
      if (!String(token || '').trim()) throw new Error('onebot token 未配置（安全要求：拒绝空 token 启动）');
      if (!String(url || '').trim()) throw new Error('onebot wsUrl 未配置');
      if (!WS) throw new Error('当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）');
      emit = typeof e === 'function' ? e : emit;
      running = true;
      lastError = '';
      try {
        await connect();
      } catch (err) {
        running = false;
        throw err;
      }
      startWatchdog();
      void refreshLogin();
      try { logger?.info?.('[onebot] 已连接 ' + redactOneBotUrl(onebotConnectUrl(url, token))); } catch { /* ignore */ }
    },
    async stop() {
      running = false;
      clearReconnect();
      stopWatchdog();
      for (const [, p] of pending) { try { p.reject(new Error('onebot 已停止')); } catch { /* ignore */ } }
      pending.clear();
      try { sock?.close?.(); } catch { /* ignore */ }
      sock = null;
    },
    health() {
      return {
        state: running ? (sock ? 'online' : 'connecting') : 'offline',
        lastError,
        lastActionError,
        reconnects,
        pending: pending.size,
        connectedAt,
        lastActivityAt,
        lastHeartbeatAt,
        heartbeatCount,
        lastLifecycle,
        selfId: loginInfo && loginInfo.userId ? loginInfo.userId : String(selfId || ''),
        nickname: loginInfo ? loginInfo.nickname : '',
        version: versionInfo,
        apiCalls,
        apiErrors,
        closeCode,
        closeReason,
      };
    },
    async send(target, parts, meta = {}) {
      const isGroup = target?.scope === 'group';
      const params = { message_type: isGroup ? 'group' : 'private' };
      if (isGroup) params.group_id = target.targetId;
      else params.user_id = target.targetId;
      const segments = onebotPartsToSegments(Array.isArray(parts) ? parts : [{ type: 'text', text: String(parts ?? '') }]);
      params.message = onebotComposeSegments(segments, meta && typeof meta === 'object' ? meta : {});
      const data = await call('send_msg', params);
      return { ok: true, data };
    },
    async recall(target, messageId) {
      const data = await call('delete_msg', { message_id: messageId });
      return { ok: true, data };
    },
  };
}

export default {
  createOneBot11Adapter, onebotEventToMessage, onebotNonMessageEvent, onebotSegmentsOfEvent, onebotTextToSegments,
  onebotSendPayload, onebotComposeSegments, parseCQString, cqUnescape, normalizeOneBotWsUrl, onebotConnectUrl,
  redactOneBotUrl, ONEBOT_CAPABILITIES, ONEBOT_PUBLIC_ACTIONS, ONEBOT_EXTRA_ACTIONS, ONEBOT_ACTION_NAMES,
};
