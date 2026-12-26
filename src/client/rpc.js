		//#region src/client/rpc.ts
		/**
		* 客户端 RPC 层 —— 经宿主浏览器 Connection 服务调用插件端点。
		*
		* 所有端内数据/动作走宿主 `/api` 共享通道（来源围栏与认证由宿主施加，
		* Desktop 下由壳的 IPC 桥透明转发）：connection.rpc.call 组装
		* client-request 信封 POST 到 `/api/<endpoint>`，本模块负责结果解包、
		* 错误归类（RpcError.code）与传输 404 的 gone 语义（插件未启用）。
		* 超时/取消语义沿用旧 fetchJson：默认 10s，调用方 signal 传播。
		*/
		/** RPC 调用错误：code 区分语义（冲突/重载/传输失败），gone 表示端点未注册 */
		var RpcError = class extends Error {
			code;
			gone;
			constructor(code, message, gone = false) {
				super(message);
				this.code = code;
				this.gone = gone;
			}
		};
		let connection;
		/** 已确认精确 Fetch 路由不可用、改走 channel（远程/中转宿主）。 */
		let rpcChannelMode = false;
		/** apply 时注入宿主连接服务（HMR 重载会以新 handle 重设） */
		function setClientConnection(handle) {
			connection = handle;
		}
		/**
		* 调用一个插件 RPC 方法。
		*
		* @param endpoint - 端点 id（shared/rpc-protocol.ts）
		* @param method - 方法名
		* @param payload - 调用参数
		* @param timeoutMs - 超时（默认 10s）
		* @param signal - 调用方取消信号
		* @throws RpcError code = 结果错误码 / 'transport/404'（端点未注册，gone）/
		*         'transport/timeout' / 'transport/network' / 'client/no-connection'
		*/
		async function rpcCall(endpoint, method, payload = {}, timeoutMs = 1e4, signal) {
			// 参数校验：漏传 endpoint（把 method 当第一个参数）时，宿主会抛
			// "endpoint.split is not a function" 这种看不懂的错误；这里直接说清楚。
			if (typeof endpoint !== "string" || typeof method !== "string") {
				throw new RpcError("client/bad-argument", "内部调用参数错误：rpcCall(endpoint, method, payload) 的 endpoint/method 必须是字符串");
			}
			// client 必须在 attempt 之外取：callChannel 也要用它；放在 attempt 里会 ReferenceError。
			const client = connection;
			if (client === void 0) throw new RpcError("client/no-connection", "宿主连接服务不可用，请刷新页面。");
			const attempt = async () => {
			const controller = new AbortController();
			let timedOut = false;
			const onCancel = () => {
				controller.abort(signal?.reason);
			};
			if (signal?.aborted) onCancel();
			else signal?.addEventListener("abort", onCancel, { once: true });
			const timer = setTimeout(() => {
				if (controller.signal.aborted) return;
				timedOut = true;
				controller.abort();
			}, timeoutMs);
			try {
				if (controller.signal.aborted) throw new DOMException("请求已取消", "AbortError");
				const result = await client.rpc.call(RPC_CHANNEL, endpoint, {
					method,
					payload
				}, controller.signal);
				if (!result.ok) throw new RpcError(result.error?.code ?? "qqbot/internal", result.error?.message ?? "请求失败");
				return result.value;
			} catch (cause) {
				if (cause instanceof RpcError) throw cause;
				if (controller.signal.aborted) {
					if (timedOut) throw new RpcError("transport/timeout", "请求超时，请重试");
					throw new DOMException("请求已取消", "AbortError");
				}
				const message = cause instanceof Error ? cause.message : String(cause);
				if (message.includes("HTTP 404")) throw new RpcError(RPC_ERROR_CODES.routeMissing, "服务端 RPC 未注册：请到插件详情确认插件已在当前引擎启用、没有加载错误；仍不行就重启引擎（远程主机重启那台）。插件版本 v" + PLUGIN_VERSION, true);
				// 401/403 与 404 是不同问题：前者是权限/登录/远程授权，后者是路由没注册。
				// 之前统一折成「网络不可用」，排查时误导。
				const statusMatch = /HTTP (\d{3})/.exec(message);
				if (statusMatch && (statusMatch[1] === "401" || statusMatch[1] === "403")) {
					throw new RpcError("transport/unauthorized", "服务端拒绝（HTTP " + statusMatch[1] + "）：浏览器未登录 DSH 或当前不是 owner，远程连接也可能需要重新授权。");
				}
				throw new RpcError("transport/network", message || "网络不可用");
			} finally {
				clearTimeout(timer);
				signal?.removeEventListener("abort", onCancel);
			}
			};
			const callChannel = async () => {
				const result = await client.rpc.call(RPC_CHANNEL_FALLBACK, method, payload, signal);
				if (!result.ok) throw new RpcError(result.error?.code ?? "qqbot/internal", result.error?.message ?? "请求失败");
				return result.value;
			};
			if (rpcChannelMode) return callChannel();
			try { return await attempt(); }
			catch (cause) {
				// 插件重载/HMR 窗口内端点会短暂 404：等 700ms 重试一次，
				// 避免把「正在重载」误判成「插件未启用」。
				if (cause instanceof RpcError && cause.code === RPC_ERROR_CODES.routeMissing && !signal?.aborted) {
					await new Promise((resolve) => setTimeout(resolve, 700));
					try { return await attempt(); }
					catch (again) {
						// 远程/中转宿主的精确 Fetch 路由不可达时，切到 RPC channel 并记忆，
						// 后续调用不再先撞一次 404。
						if (again instanceof RpcError && again.code === RPC_ERROR_CODES.routeMissing) {
							// 只有 channel 真的成功才记住该模式；channel 也失败时下次仍先走精确路由，
							// 避免插件还在启动/重载时把客户端永久锁到一条暂时不可用的通道上。
							const value = await callChannel();
							rpcChannelMode = true;
							return value;
						}
						throw again;
					}
				}
				throw cause;
			}
		}
		//#endregion
