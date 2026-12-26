		//#region src/client/store.ts
		/**
		* 绑定状态存储 —— 全插件唯一的绑定轮询器（引用计数）。
		*
		* 旧行为：useBindState 以 hook 形态被复制到每个展示位（设置栏目 / 主面板 /
		* 侧栏），最坏同时跑 2-3 份轮询器，且 HMR 窗口期各表面相位可能互相矛盾。
		* 现在：轮询器是模块级单例，首个订阅者启动、最后一个退订停止并清空缓存；
		* 全部表面经同一快照渲染，重挂载从加载态重新读取，不复用旧账号或二维码。
		*
		* 状态机语义自 useBindState 原样平移（404 双语义 / sawRoute / recheck
		* 快速收敛窗口 / 相位节拍），修改须对照 store.test.ts 的行为锚点。
		* 本模块不依赖 react：组件经 useSyncExternalStore 订阅（见 bind-page.ts）。
		*/
		/** 活跃轮询间隔（毫秒） / 失败退避 / saving 快轮询 / bound 稳定态降频 */
		const ACTIVE_POLL_MS = 2e3;
		const RETRY_POLL_MS = 3e3;
		const SAVING_POLL_MS = 500;
		/**
		* bound 且网关在线时的降频间隔。状态点是否可信取决于它能多快反映掉线：
		* SDK 的僵尸检测本身要等心跳无应答，这里再叠一个轮询间隔；这是个本地 RPC，
		* 取 10 秒既比原来的 30 秒及时，又比 2 秒节拍省得多。
		*/
		const BOUND_POLL_MS = 1e4;
		/** 网关连接中 / 重连中 / 离线时的节拍：尽快反映恢复 */
		const CONNECTION_POLL_MS = 2e3;
		/** recheck 后的快速收敛窗口：解绑等动作改变的是服务端状态（经 HMR
		* 异步生效），窗口期内强制快轮询直到相位真正变化 */
		const URGENT_WINDOW_MS = 15e3;
		const listeners = /* @__PURE__ */ new Set();
		/** 浏览器是否报告本机断网；没有 navigator（测试 / 非浏览器环境）时视为在线 */
		function browserOffline() {
			return typeof navigator !== "undefined" && navigator.onLine === false;
		}
		let offline = browserOffline();
		let snapshot = {
			state: null,
			gone: false,
			error: null,
			offline
		};
		let running = false;
		let restartAfterFlight = false;
		let sawRoute = false;
		let urgentUntil = 0;
		let generation = 0;
		let timer;
		/** 在途请求的取消器：最后退订 / recheck 废弃请求时 abort，请求落地后清空 */
		let controller;
		/** 语义相等（wire 各相位字段少，直接逐字段；相等时保留旧引用以稳定快照） */
		function sameWire(a, b) {
			if (a === b) return true;
			if (a === null || b === null) return false;
			if (a.phase !== b.phase) return false;
			switch (a.phase) {
				case "waiting": {
					const other = b;
					return a.url === other.url && a.qrSvg === other.qrSvg && a.issuedAt === other.issuedAt;
				}
				case "failed": {
					const other = b;
					return a.reason === other.reason;
				}
				case "bound": {
					const other = b;
					return a.appId === other.appId && JSON.stringify(a.connection) === JSON.stringify(other.connection);
				}
				default: return true;
			}
		}
		function publish(next, gone, error) {
			const state = sameWire(snapshot.state, next) ? snapshot.state : next;
			if (state === snapshot.state && gone === snapshot.gone && error === snapshot.error && offline === snapshot.offline) return;
			snapshot = {
				state,
				gone,
				error,
				offline
			};
			for (const listener of listeners) listener();
		}
		function intervalFor(state) {
			const connection = state?.phase === "bound" ? state.connection?.state : void 0;
			const base = state?.phase === "saving" ? SAVING_POLL_MS : state?.phase === "bound" ? connection === void 0 || connection === "connected" ? BOUND_POLL_MS : CONNECTION_POLL_MS : ACTIVE_POLL_MS;
			return Date.now() < urgentUntil ? Math.min(base, ACTIVE_POLL_MS) : base;
		}
		function schedule(ms) {
			if (timer !== void 0) clearTimeout(timer);
			timer = setTimeout(() => {
				tick();
			}, ms);
		}
		function pageVisible() {
			return typeof document === "undefined" || !document.hidden;
		}
		/** 页面重新可见时立即拉一次：隐藏期间不请求，快照可能已落后一个节拍 */
		function onVisibilityChange() {
			if (!pageVisible() || listeners.size === 0 || running) return;
			if (timer !== void 0) {
				clearTimeout(timer);
				timer = void 0;
			}
			tick();
		}
		let visibilityWatched = false;
		function watchVisibility() {
			if (visibilityWatched || typeof document === "undefined") return;
			visibilityWatched = true;
			document.addEventListener("visibilitychange", onVisibilityChange);
		}
		let networkWatched = false;
		/** 断网立即发布；恢复则重置节拍并立即拉一次 */
		function onNetworkChange() {
			const next = browserOffline();
			if (next === offline) return;
			offline = next;
			if (!next) {
				recheckBindState();
				return;
			}
			publish(snapshot.state, snapshot.gone, snapshot.error);
		}
		/** 与轮询器同生命周期：首个订阅者挂监听，最后一个退订摘掉 */
		function watchNetwork() {
			if (networkWatched || typeof globalThis.addEventListener !== "function") return;
			networkWatched = true;
			globalThis.addEventListener("online", onNetworkChange);
			globalThis.addEventListener("offline", onNetworkChange);
		}
		function unwatchNetwork() {
			if (!networkWatched || typeof globalThis.removeEventListener !== "function") return;
			networkWatched = false;
			globalThis.removeEventListener("online", onNetworkChange);
			globalThis.removeEventListener("offline", onNetworkChange);
		}
		async function tick() {
			if (running || listeners.size === 0) return;
			running = true;
			offline = browserOffline();
			const myGeneration = generation;
			const alive = () => myGeneration === generation && listeners.size > 0;
			try {
				if (!pageVisible()) {
					schedule(Math.max(intervalFor(snapshot.state), ACTIVE_POLL_MS));
					return;
				}
				const request = new AbortController();
				controller = request;
				const body = await rpcCall(BIND_RPC_ENDPOINT, BIND_METHODS.state, {}, 1e4, request.signal);
				if (!alive()) return;
				sawRoute = true;
				publish(body, false, null);
				schedule(intervalFor(body));
				return;
			} catch (cause) {
				if (alive()) {
					const message = cause instanceof Error ? cause.message : "无法获取绑定状态";
					const routeMissing = cause instanceof RpcError && cause.gone;
					publish(snapshot.state, snapshot.gone || !sawRoute && routeMissing, message);
				}
			} finally {
				controller = void 0;
				running = false;
				if (restartAfterFlight && listeners.size > 0) {
					restartAfterFlight = false;
					tick();
					return;
				}
			}
			if (alive()) schedule(RETRY_POLL_MS);
		}
		function startPoller() {
			sawRoute = false;
			urgentUntil = 0;
			restartAfterFlight = false;
			if (running) {
				restartAfterFlight = true;
				return;
			}
			tick();
		}
		function stopPoller() {
			generation += 1;
			if (timer !== void 0) {
				clearTimeout(timer);
				timer = void 0;
			}
			controller?.abort();
			restartAfterFlight = false;
			sawRoute = false;
			urgentUntil = 0;
			unwatchNetwork();
			publish(null, false, null);
		}
		/** 订阅绑定状态：首个订阅启动轮询器，最后一个退订停止。 */
		function subscribeBindStore(listener) {
			listeners.add(listener);
			if (listeners.size === 1) {
				watchVisibility();
				watchNetwork();
				startPoller();
			}
			return () => {
				listeners.delete(listener);
				if (listeners.size === 0) stopPoller();
			};
		}
		/** 当前快照（引用稳定，直到下一次 publish）。 */
		function getBindSnapshot() {
			return snapshot;
		}
		/**
		* 立即重置轮询节拍：废弃当前计时器，在飞请求作废，进入快速收敛窗口。
		* 解绑/保存凭据等动作后调用，让新相位尽快可见（bound 在线降频下尤其关键）。
		*/
		function recheckBindState() {
			if (listeners.size === 0) return;
			generation += 1;
			urgentUntil = Date.now() + URGENT_WINDOW_MS;
			publish(snapshot.state, false, null);
			if (running) {
				controller?.abort();
				restartAfterFlight = true;
				return;
			}
			if (timer !== void 0) {
				clearTimeout(timer);
				timer = void 0;
			}
			tick();
		}
		//#endregion
