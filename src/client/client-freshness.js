		//#region src/client/client-freshness.ts
		/**
		 * 客户端新鲜度守卫：DSH App 可能在引擎重启前先加载页面，导致 WebView 停在上一版客户端；
		 * 这里记录页面启动时的 graph rev，轮询当前首页 graph，发现插件 rev 变了就整页刷新。
		 */
		const BNN_CLIENT_REV = (() => {
			try { return globalThis.__DSH_BOOT__?.entries?.find((entry) => entry.id === "dsh-bnnqqbot")?.rev || ""; } catch { return ""; }
		})();
		function bnnClientRevFromHtml(html) {
			const m = /"id":"dsh-bnnqqbot"[^}]*?"rev":"([0-9a-f]+)"/.exec(String(html || ""));
			return m ? m[1] : "";
		}
		function watchClientFreshness() {
			if (!BNN_CLIENT_REV || typeof fetch !== "function" || typeof document === "undefined") return () => {};
			let stopped = false;
			let reloading = false;
			const check = async () => {
				if (stopped || reloading || document.visibilityState === "hidden") return;
				try {
					const res = await fetch(globalThis.location?.pathname || "/", { cache: "no-store", credentials: "same-origin" });
					if (!res.ok) return;
					const rev = bnnClientRevFromHtml(await res.text());
					if (rev && rev !== BNN_CLIENT_REV) { reloading = true; globalThis.location?.reload?.(); }
				} catch { /* 网络抖动忽略，下一次轮询再试 */ }
			};
			const timer = setInterval(() => { void check(); }, 8000);
			const onVisible = () => { if (document.visibilityState === "visible") void check(); };
			document.addEventListener?.("visibilitychange", onVisible);
			void check();
			return () => { stopped = true; clearInterval(timer); document.removeEventListener?.("visibilitychange", onVisible); };
		}
		//#endregion
