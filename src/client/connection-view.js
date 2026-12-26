		//#region src/client/connection-view.ts
		const KNOWN_STATES = /* @__PURE__ */ new Set([
			"connecting",
			"resuming",
			"connected",
			"disconnected"
		]);
		/**
		* 把连接详情转成展示文案。没有详情、形态不符（热重载窗口里的旧协议 / 未知状态）时不展示。
		*
		* @param networkOffline 浏览器报告本机断网。SDK 要等心跳超时才会离开「在线」，这段时间
		*   直接按断网展示；终态（离线）有更具体的原因，不被覆盖。
		*/
		function connectionDisplay(info, networkOffline = false) {
			if (info === void 0 || info === null || typeof info !== "object" || !KNOWN_STATES.has(info.state)) return void 0;
			if (networkOffline && info.state !== "disconnected") return {
				word: "网络已断开",
				detail: "",
				tone: "connecting",
				label: "网络已断开，恢复后自动重连",
				rebind: false
			};
			const attempts = Number.isInteger(info.attempts) && info.attempts > 0 ? info.attempts : 0;
			const ping = Number.isFinite(info.ping) ? info.ping : void 0;
			const reason = typeof info.reason === "string" && info.reason !== "" ? info.reason : void 0;
			let word;
			let tone;
			let parts;
			switch (info.state) {
				case "connected":
					word = "在线";
					tone = "connected";
					parts = [ping === void 0 ? void 0 : `${ping}ms`];
					break;
				case "connecting":
				case "resuming": {
					const reconnecting = info.state === "resuming" || attempts > 0;
					word = reconnecting ? "重连中" : "连接中";
					tone = "connecting";
					parts = reconnecting ? [`第 ${Math.max(1, attempts)} 次重连`, reason] : [reason];
					break;
				}
				default:
					word = "离线";
					tone = "disconnected";
					parts = [attempts > 0 ? `重连 ${attempts} 次未成功` : void 0, reason];
			}
			const detail = parts.filter((part) => part !== void 0 && part !== "").join("，");
			return {
				word,
				detail,
				tone,
				label: detail === "" ? word : `${word}（${detail}）`,
				rebind: info.action === "rebind"
			};
		}
		//#endregion
