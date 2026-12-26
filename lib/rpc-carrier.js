import { diag } from './transport/diag.js';

/** 本进程 RPC 物理通道可用性（面板/自检展示用）。 */
const transport = { fetchRoute: false, channel: false, intercept: false, channelError: '', ready: false };
/** @returns {{fetchRoute:boolean, channel:boolean, intercept:boolean, channelError:string, ready:boolean}} */
export function rpcTransportInfo() {
    return { ...transport };
}

/**
 * 全局「当前处理器」表：endpoint → 最新 handler。
 *
 * 为什么需要：热重载时宿主有时没释放旧 fiber 的 fetch 路由（实测 duplicate prefix route /
 * already has an interceptor），新实例的注册失败，但旧路由仍在接请求 —— 于是面板一直
 * 打旧代码（模型目录/配置都是旧的），只有完整重启才恢复。这里让**旧路由**在每次请求时
 * 动态查表转发到最新 handler：只要旧路由来自带本修复的版本，之后每次配置重载都能立刻
 * 用到新代码，即使新注册撞「已注册」也没关系。
 */
const RPC_HANDLER_KEY = Symbol.for('dsh-bnnqqbot.rpc.current.v1');
const RPC_DISPOSE_KEY = Symbol.for('dsh-bnnqqbot.rpc.disposers.v1');
function rpcDisposerMap() {
    try {
        let map = globalThis[RPC_DISPOSE_KEY];
        if (!map || typeof map.get !== 'function') {
            map = new Map();
            globalThis[RPC_DISPOSE_KEY] = map;
        }
        return map;
    } catch {
        return new Map();
    }
}
function rpcRegistryMap() {
    try {
        let map = globalThis[RPC_HANDLER_KEY];
        if (!map || typeof map.get !== 'function') {
            map = new Map();
            globalThis[RPC_HANDLER_KEY] = map;
        }
        return map;
    } catch {
        return new Map();
    }
}
/** 取 endpoint 的最新处理器；没有则回退到本实例的 handler */
function latestHandler(endpoint, fallback) {
    try {
        const map = globalThis[RPC_HANDLER_KEY];
        const cur = map && typeof map.get === 'function' ? map.get(endpoint) : undefined;
        if (typeof cur === 'function')
            return cur;
    } catch { /* ignore */ }
    return fallback;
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
 * 注册一个插件 RPC 端点（三条通道：精确 Fetch 路由 / 共享 /api 拦截 / 私有 channel）。
 *
 * 为什么不用纯 ctx.inject(['connection'])：
 * 真机诊断发现热重载（HMR / dev-sync）后 apply 会再跑，但 inject 回调有时不再触发，
 * 于是路由在旧 fiber 释放后**没有重新注册**，面板一直 404。这里改成
 * 「inject 回调 + 轮询 ctx.get('connection')」双路，谁先拿到 connection 谁注册，
 * 用 settled 防重复；fiber 卸载时统一释放路由并清零 transport 状态。
 *
 * @returns 注入子 fiber（thenable + dispose）：dispose 即注销全部路由。
 */
export function registerPluginRpc(ctx, endpoint, handler) {
    // 一进来就登记为最新处理器：旧路由（如果还在）下一次请求就会转发到本实例
    try { rpcRegistryMap().set(endpoint, handler); } catch { /* ignore */ }
    let settled = false;
    let disposed = false;
    const stops = [];
    const addStop = (stop) => {
        if (stop === undefined || stop === null)
            return;
        stops.push(stop);
    };
    const disposeAll = () => {
        disposed = true;
        // 只移除自己注册的处理器：旧实例销毁时不能把新实例的处理器删掉
        try {
            const map = globalThis[RPC_HANDLER_KEY];
            if (map && typeof map.get === 'function' && map.get(endpoint) === handler)
                map.delete(endpoint);
        } catch { /* ignore */ }
        transport.ready = false;
        transport.fetchRoute = false;
        transport.intercept = false;
        transport.channel = false;
        try {
            const disposers = globalThis[RPC_DISPOSE_KEY];
            if (disposers && typeof disposers.get === 'function' && disposers.get(endpoint) === disposeAll)
                disposers.delete(endpoint);
        } catch { /* ignore */ }
        for (const stop of stops.splice(0)) {
            void Promise.resolve(stop).then((d) => { void d(); }).catch(() => undefined);
        }
    };
    /** 幂等注册（三条通道）；connection 不可用返回 false，下次再试。 */
    const setup = (connection, webServer) => {
        if (settled || disposed)
            return true;
        if (!connection)
            return false;
        const fetchRegistry = connection.fetch;
        const rpcRegistry = connection.rpc;
        const hasFetch = typeof fetchRegistry?.register === 'function';
        // channel 注册在宿主内部要读 owner ctx 的 webServer：没有 webServer 时必失败
        // （报 cannot get property "webServer" without inject），直接跳过而不是白重试。
        const hasRpc = typeof rpcRegistry?.handle === 'function' && Boolean(webServer);
        const hasIntercept = typeof rpcRegistry?.intercept === 'function';
        if (!hasFetch && !hasRpc && !hasIntercept)
            return false;
        settled = true;
        // 热重载：新旧 fiber 可能短暂并存。先主动释放同一端点的旧路由/拦截器，
        // 避免撞「duplicate prefix route / already has an interceptor」后长时间重试刷日志；
        // 旧实例的 handler 已被 latestHandler 指向新实例，释放旧路由不会丢请求。
        try {
            const disposers = rpcDisposerMap();
            const previous = disposers.get(endpoint);
            if (typeof previous === 'function' && previous !== disposeAll)
                previous();
            disposers.set(endpoint, disposeAll);
        } catch { /* ignore */ }
        /**
         * 重试注册：HMR/热重载时新旧 fiber 可能短暂并存，路由会撞「already registered」——
         * 旧 fiber 释放后才可注册。短退避重试，别让一次重载把面板永久打成 404。
         */
        const withRetry = (label, fn, onSuccess) => {
            let tries = 0;
            const run = () => {
                if (disposed)
                    return;
                try {
                    addStop(fn());
                    if (typeof onSuccess === 'function')
                        onSuccess();
                    if (tries > 0) {
                        try { diag('rpc.registered', { label, tries }); } catch { /* ignore */ }
                    }
                }
                catch (error) {
                    const msg = error instanceof Error ? error.message : String(error);
                    // 不可重试：宿主已有 /api 拦截器（每 channel 只允许一个）或缺少 inject。
                    if (/already has an interceptor|without inject/.test(msg)) {
                        try { diag('rpc.register-failed', { label, error: msg.slice(0, 160), fatal: true }); } catch { /* ignore */ }
                        return;
                    }
                    tries += 1;
                    // 重试日志只在首次/最后一次留痕，避免热重载瞬间刷屏
                    if (tries === 1 || tries >= 8) {
                        try { diag('rpc.register-retry', { label, tries, error: msg.slice(0, 120) }); } catch { /* ignore */ }
                    }
                    if (tries >= 8) {
                        try { diag('rpc.register-failed', { label, error: msg.slice(0, 160) }); } catch { /* ignore */ }
                        return;
                    }
                    const timer = setTimeout(run, Math.min(250 * tries, 1500));
                    try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
                }
            };
            run();
        };
        if (hasFetch) {
            withRetry('fetch', () => fetchRegistry.register({
                path: `/api/${endpoint}`,
                methods: ['POST'],
                requestBody: 'buffered',
                fetch: async (request) => {
                    if (request.method !== 'POST')
                        return new Response('method not allowed', { status: 405 });
                    const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
                    if (contentType !== 'application/json')
                        return new Response('content type must be application/json', { status: 415 });
                    let message;
                    try { message = await request.json(); }
                    catch { return new Response('body is not JSON', { status: 400 }); }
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
                    try { result = await latestHandler(endpoint, handler)(call.method, call.payload); }
                    catch (error) { result = failure('qqbot/internal', error instanceof Error ? error.message : String(error)); }
                    return Response.json({ type: 'server-response', rpcId: call.rpcId, result });
                },
            }), () => { transport.fetchRoute = true; transport.ready = true; });
        }
        if (hasIntercept) {
            try { diag('rpc.intercept', { endpoint }); } catch { /* ignore */ }
            withRetry('intercept', () => rpcRegistry.intercept('/api', (ep) => ep === endpoint, async (_ep, payload) => {
                const call = isRecord(payload) && typeof payload.method === 'string'
                    ? { method: payload.method, payload: payload.payload ?? {} }
                    : { method: 'admin.status', payload: payload ?? {} };
                try { return await latestHandler(endpoint, handler)(call.method, call.payload); }
                catch (error) { return failure('qqbot/internal', error instanceof Error ? error.message : String(error)); }
            }), () => { transport.intercept = true; transport.ready = true; });
        }
        if (hasRpc) {
            const CHANNEL = '/bnnqqbot-rpc';
            try { diag('rpc.channel', { channel: CHANNEL }); } catch { /* ignore */ }
            withRetry('channel', () => rpcRegistry.handle(CHANNEL, async (method, payload) => {
                try { return await latestHandler(endpoint, handler)(String(method), payload ?? {}); }
                catch (error) { return failure('qqbot/internal', error instanceof Error ? error.message : String(error)); }
            }), () => { transport.channel = true; transport.ready = true; });
        }
        // ready 由各通道「注册成功」回调置位（不是按可用性猜）——fetch 若已成功，这里立即为 true；
        // 其余通道成功时也会把 ready 置 true。
        if (transport.fetchRoute || transport.intercept || transport.channel) transport.ready = true;
        try { diag('rpc.ready', { endpoint, fetch: hasFetch, intercept: hasIntercept, channel: hasRpc }); } catch { /* ignore */ }
        return true;
    };
    /**
     * 通过注入子 fiber 取 connection + webServer。
     *
     * 必须走 inject 拿 connection：connection.rpc 内部会读 owner ctx 的 webServer
     * （cordis 的 traceable 会把 owner 绑定到访问者 ctx）；用 ctx.get('connection')
     * 取到的 proxy 绑定的是主插件 ctx（只 inject 了 agents/sessions），一访问
     * rpc.handle 就报 "cannot get property webServer without inject"。
     */
    const fibers = [];
    const injectOnce = () => {
        const fiber = ctx.inject(['connection', 'webServer'], (scoped) => {
            try {
                const started = setup(scoped.connection, scoped.webServer);
                if (started !== true) {
                    try { diag('rpc.no-host-registry', { endpoint, connection: Boolean(scoped.connection), fetch: Boolean(scoped.connection?.fetch), rpc: Boolean(scoped.connection?.rpc), webServer: Boolean(scoped.webServer) }); } catch { /* ignore */ }
                }
            }
            catch (error) { try { diag('rpc.inject-failed', { endpoint, error: (error instanceof Error ? error.message : String(error)).slice(0, 160) }); } catch { /* ignore */ } }
        });
        fibers.push(fiber);
    };
    injectOnce();
    // 轮询兜底：热重载后 inject 回调可能不再触发；每次重试都用新的注入子 fiber
    // （不能用 ctx.get：那条路径拿不到 webServer 注入，channel 注册必失败）。
    ctx.effect(() => {
        let tries = 0;
        const timer = setInterval(() => {
            if (settled || disposed || tries >= 40) {
                clearInterval(timer);
                return;
            }
            tries += 1;
            try { injectOnce(); }
            catch { /* 服务未就绪 */ }
        }, 250);
        try { if (timer && typeof timer.unref === 'function') timer.unref(); } catch { /* ignore */ }
        return () => {
            clearInterval(timer);
            disposeAll();
            for (const f of fibers.splice(0)) {
                try { void Promise.resolve(f).then((d) => { if (d && typeof d.dispose === 'function') d.dispose(); }).catch(() => undefined); } catch { /* ignore */ }
            }
        };
    }, `im-qqbot.rpc.${endpoint}`);
    const handle = { dispose: () => { disposeAll(); } };
    return Object.assign(Promise.resolve(handle), handle);
}

export { ok as rpcOk, failure as rpcFailure };
