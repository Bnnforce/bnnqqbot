import { diag } from './transport/diag.js';

/** 本进程 RPC 物理通道可用性（面板/自检展示用）。 */
const transport = { fetchRoute: false, channel: false, intercept: false, channelError: '' };
/** @returns {{fetchRoute:boolean, channel:boolean, channelError:string}} */
export function rpcTransportInfo() {
    return { ...transport };
}

function ok(value) {
    return { ok: true, value };
}
function failure(code, message) {
    return { ok: false, error: { code, message, details: {} } };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
/** 解析客户端信封 {type:'client-request', rpcId, method, payload:{method,payload}} */
function parseEnvelope(message, endpoint) {
    if (!isRecord(message))
        return undefined;
    if (message.type !== 'client-request')
        return undefined;
    if (message.method !== endpoint)
        return undefined;
    const rpcId = message.rpcId;
    if (typeof rpcId !== 'string')
        return undefined;
    const call = message.payload;
    if (!isRecord(call) || typeof call.method !== 'string' || !Object.hasOwn(call, 'payload'))
        return undefined;
    if (!isRecord(call.payload))
        return undefined;
    return { rpcId, method: call.method, payload: call.payload };
}
/**
 * 注册一个插件 RPC 端点。ctx.inject(['connection']) 子 fiber 内注册：
 * connection 服务缺席（极老宿主）时静默跳过；fiber 卸载时路由随之注销。
 *
 * @returns 注入子 fiber（thenable + dispose）：dispose 即注销该端点全部
 *          路由；HMR 时宿主随插件 fiber 卸载自动调用，调用方通常无需触碰。
 */
export function registerPluginRpc(ctx, endpoint, handler) {
    return ctx.inject(['connection'], (scoped) => {
        const registry = scoped.connection?.fetch;
        if (typeof registry?.register !== 'function') {
            // 宿主版本/组合不支持连接层 fetch 路由（例如没有挂 dsh-client-connection，
            // 或新版本改了注册 API）：面板能加载但所有 RPC 都会 404。留诊断，
            // 客户端会据此给出「服务端未注册」的可操作提示。
            try { diag('rpc.no-host-registry', { endpoint, connection: Boolean(scoped.connection), fetch: Boolean(scoped.connection?.fetch) }); } catch { /* ignore */ }
            return;
        }
        const connection = registry;
        transport.fetchRoute = true;
        // disposed 必须先于 withRetry 定义：重试的 run() 会同步读它（TDZ 会 ReferenceError）
        let disposed = false;
        /**
         * 重试注册：HMR/热重载时新旧 fiber 可能短暂并存，精确路由/channel 会撞
         * 「already registered」——旧 fiber 释放后才可注册。短退避重试，别让一次
         * 重载把面板永久打成 404。
         */
        const withRetry = (label, fn, onDone) => {
            let tries = 0;
            const run = () => {
                if (disposed) return;
                try {
                    onDone(fn());
                    // 成功也留痕：HMR 叠加时只有 retry 事件、不知道最终好没好。
                    if (tries > 0) { try { diag('rpc.registered', { label, tries }); } catch { /* ignore */ } }
                }
                catch (error) {
                    tries += 1;
                    const msg = error instanceof Error ? error.message : String(error);
                    try { diag('rpc.register-retry', { label, tries, error: msg.slice(0, 120) }); } catch { /* ignore */ }
                    // 旧 fiber 释放可能要几秒（HMR 重载叠加）：最多 8 次、间隔封顶 1.5s，
                    // 总计约 9 秒；比「一次重载就让面板永久 404」划算。
                    if (tries >= 8) { try { diag('rpc.register-failed', { label, error: msg.slice(0, 160) }); } catch { /* ignore */ } return; }
                    const timer = setTimeout(run, Math.min(250 * tries, 1500));
                    try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
                }
            };
            run();
        };
        // ── 共享 /api channel 拦截（远程/中转/嵌入式宿主最通用的一条）──
        // 宿主把插件方法挂在标准 /api channel 上：浏览器直连、远程 relay、WebView 内嵌
        // 都会转发 /api；这比插件私有 channel 覆盖面更广。
        let interceptStop;
        try {
            const rpcRegistry = scoped.connection?.rpc;
            if (typeof rpcRegistry?.intercept === 'function') {
                transport.intercept = true;
                try { diag('rpc.intercept', { endpoint }); } catch { /* ignore */ }
                withRetry('intercept', () => rpcRegistry.intercept('/api', (ep) => ep === endpoint, async (_ep, payload) => {
                    // 客户端发到 /api channel 的载荷形如 { method, payload }（与精确路由同信封语义）
                    const call = payload && typeof payload === 'object' && typeof payload.method === 'string'
                        ? { method: payload.method, payload: payload.payload ?? {} }
                        : { method: 'admin.status', payload: payload ?? {} };
                    try { return await handler(call.method, call.payload); }
                    catch (error) { return failure('qqbot/internal', error instanceof Error ? error.message : String(error)); }
                }), (stop) => { interceptStop = stop; });
            }
        }
        catch (error) {
            try { diag('rpc.intercept-unavailable', { endpoint, error: (error instanceof Error ? error.message : String(error)).slice(0, 160) }); } catch { /* ignore */ }
        }
        // ── RPC channel 备用注册 ──
        // 精确 Fetch 路由（/api/<endpoint>）在本地浏览器可用，但远程/中转（relay）宿主
        // 通常只转发逻辑 RPC channel，不会转发插件精确路由 —— 那种环境下面板会 404。
        // 同时注册一条 channel，客户端在 404 时可自动切换过来。
        let channelStop;
        try {
            const rpcRegistry = scoped.connection?.rpc;
            if (typeof rpcRegistry?.handle === 'function') {
                const CHANNEL = '/bnnqqbot-rpc';
                transport.channel = true;
                try { diag('rpc.channel', { channel: CHANNEL }); } catch { /* ignore */ }
                withRetry('channel', () => rpcRegistry.handle(CHANNEL, async (method, payload) => {
                    try { return await handler(String(method), payload ?? {}); }
                    catch (error) { return failure('qqbot/internal', error instanceof Error ? error.message : String(error)); }
                }), (stop) => { channelStop = stop; });
            }
        }
        catch (error) {
            transport.channelError = (error instanceof Error ? error.message : String(error)).slice(0, 160);
            try { diag('rpc.channel-unavailable', { endpoint, error: transport.channelError }); } catch { /* ignore */ }
        }

        let stop;
        withRetry('fetch', () => connection.register({
            path: `/api/${endpoint}`,
            methods: ['POST'],
            requestBody: 'buffered',
            fetch: async (request) => {
                if (request.method !== 'POST')
                    return new Response('method not allowed', { status: 405 });
                const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
                if (contentType !== 'application/json') {
                    return new Response('content type must be application/json', { status: 415 });
                }
                let message;
                try {
                    message = await request.json();
                }
                catch {
                    return new Response('body is not JSON', { status: 400 });
                }
                const call = parseEnvelope(message, endpoint);
                if (call === undefined) {
                    return Response.json({
                        type: 'server-response',
                        rpcId: typeof message?.rpcId === 'string' ? message.rpcId : 'invalid-request',
                        result: failure('qqbot/bad-request', '无效的请求信封'),
                    });
                }
                if (disposed) {
                    return Response.json({ type: 'server-response', rpcId: call.rpcId, result: failure('plugin/reloading', 'QQ 插件已重载，请刷新后重试。') });
                }
                let result;
                try {
                    result = await handler(call.method, call.payload, request.signal);
                }
                catch (error) {
                    result = failure('qqbot/internal', error instanceof Error ? error.message : String(error));
                }
                return Response.json({ type: 'server-response', rpcId: call.rpcId, result });
            },
        }), (registered) => { stop = registered; });
        // 宿主注册表按 fiber 记账自动清理；disposer 兜底（幂等）
        scoped.effect(() => () => {
            disposed = true;
            if (interceptStop !== undefined) { void Promise.resolve(interceptStop).then((dispose) => { void dispose(); }).catch(() => undefined); }
            if (channelStop !== undefined) { void Promise.resolve(channelStop).then((dispose) => { void dispose(); }).catch(() => undefined); }
            void Promise.resolve(stop).then((dispose) => { void dispose(); }).catch(() => undefined);
        }, `im-qqbot.rpc.${endpoint}`);
    });
}
export { ok as rpcOk, failure as rpcFailure };
//# sourceMappingURL=rpc-carrier.js.map