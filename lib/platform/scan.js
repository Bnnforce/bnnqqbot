/**
 * platform/scan — OneBot 本机端口探测（一键接入向导用）
 *
 * 只连 127.0.0.1 的固定常见端口（不接用户输入的 host，避免 SSRF），
 * 连上后发 get_login_info：能按 OneBot v11 信封回应才判定为 OneBot 服务。
 * 探测结果只含地址 / 登录号 / 昵称 / 原因，绝不带 access_token。
 *
 * @module dsh-bnnqqbot/platform/scan
 */
import { onebotConnectUrl } from './adapters/onebot11.js';

/** 常见 OneBot v11 正向 WS 端口：NapCat/LLOneBot 3001、go-cqhttp 6700、Lagrange 8080、通用 3000/18080 等 */
export const ONEBOT_SCAN_PORTS = Object.freeze([3001, 6700, 6701, 8080, 8081, 3000, 18080, 2536]);

/**
 * 探一个地址：WebSocket 打开后发 get_login_info，等 OneBot 信封回应。
 * @returns {Promise<{url:string, ok:boolean, login?:{userId:string,nickname:string}, reason?:string}>}
 */
export function probeOneBotUrl(url, { token = '', timeoutMs = 2200, wsImpl = null } = {}) {
  const WS = wsImpl || (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : null);
  if (!WS) return Promise.resolve({ url: String(url), ok: false, reason: '当前 Node 没有内置 WebSocket（需 Node ≥ 22.4）' });
  return new Promise((resolve) => {
    let settled = false;
    let ws = null;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (ws && typeof ws.close === 'function') ws.close(); } catch { /* ignore */ }
      resolve({ url: String(url), ...result });
    };
    const timer = setTimeout(() => done({ ok: false, reason: '超时 ' + timeoutMs + 'ms' }), timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      ws = new WS(onebotConnectUrl(url, token));
    } catch {
      done({ ok: false, reason: '连接失败（地址无效）' });
      return;
    }
    const onOpen = () => {
      try { ws.send(JSON.stringify({ action: 'get_login_info', params: {}, echo: 'bnn-scan' })); }
      catch { done({ ok: false, reason: '发送探测请求失败' }); }
    };
    const onMessage = (ev) => {
      let obj;
      try { obj = JSON.parse(typeof ev?.data === 'string' ? ev.data : String(ev?.data ?? ev)); } catch { return; }
      if (!obj || String(obj.echo || '') !== 'bnn-scan') return;
      if (obj.status === 'ok' || obj.retcode === 0) {
        const d = obj.data && typeof obj.data === 'object' ? obj.data : {};
        done({
          ok: true,
          login: { userId: String(d.user_id ?? ''), nickname: String(d.nickname ?? '') },
          retcode: Number(obj.retcode) || 0,
        });
        return;
      }
      done({
        ok: false,
        reason: 'OneBot 拒绝：' + String(obj.message || obj.wording || ('retcode ' + (obj.retcode ?? '?'))) + '（多半是 access_token 不匹配）',
      });
    };
    const onClose = (ev) => {
      done({ ok: false, reason: '连接被关闭' + (ev && ev.code ? '（' + ev.code + '）' : '') + '：可能 token 不匹配或不是 OneBot' });
    };
    const onError = () => done({ ok: false, reason: '连接失败（端口未开放或不是 OneBot）' });
    if (typeof ws.addEventListener === 'function') {
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('close', onClose);
      ws.addEventListener('error', onError);
    } else {
      ws.onopen = onOpen;
      ws.onmessage = onMessage;
      ws.onclose = onClose;
      ws.onerror = onError;
    }
  });
}

/**
 * 扫本机常见端口（固定 127.0.0.1）。
 * @param {{token?:string, timeoutMs?:number, wsImpl?:Function, host?:string, ports?:number[]}} p
 */
export async function scanOneBotLocal({ token = '', timeoutMs = 2200, wsImpl = null, host = '127.0.0.1', ports = ONEBOT_SCAN_PORTS } = {}) {
  const list = Array.isArray(ports) && ports.length > 0 ? ports.slice(0, 12) : ONEBOT_SCAN_PORTS;
  const urls = list.map((p) => 'ws://' + host + ':' + Number(p) + '/');
  const results = await Promise.all(urls.map((url) => probeOneBotUrl(url, { token, timeoutMs, wsImpl })));
  return results.map((r) => ({
    url: r.url,
    ok: r.ok === true,
    login: r.ok === true ? r.login || { userId: '', nickname: '' } : null,
    reason: r.ok === true ? '' : String(r.reason || '不可用'),
  }));
}

export default { ONEBOT_SCAN_PORTS, probeOneBotUrl, scanOneBotLocal };
