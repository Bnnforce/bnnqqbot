		//#region src/client/ui-collapse.ts
		/** 底部导航（Dock）与保存栏共用收起状态；偏好持久化在 localStorage。 */
		const BNN_BOTTOM_COLLAPSE_KEY = "bnnqqbot.ui.bottom-collapsed.v1";
		const BNN_BOTTOM_COLLAPSE = (() => {
			let collapsed = false;
			try { collapsed = globalThis.localStorage?.getItem(BNN_BOTTOM_COLLAPSE_KEY) === "1"; } catch { /* 无痕/测试环境 */ }
			const listeners = new Set();
			return {
				get: () => collapsed,
				subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
				set(value) {
					const next = value === true;
					if (next === collapsed) return;
					collapsed = next;
					try { globalThis.localStorage?.setItem(BNN_BOTTOM_COLLAPSE_KEY, next ? "1" : "0"); } catch { /* ignore */ }
					for (const listener of listeners) { try { listener(); } catch { /* ignore */ } }
				},
			};
		})();
		function useBottomCollapsed() {
			const collapsed = (0, react.useSyncExternalStore)(BNN_BOTTOM_COLLAPSE.subscribe, BNN_BOTTOM_COLLAPSE.get, BNN_BOTTOM_COLLAPSE.get);
			return [collapsed, BNN_BOTTOM_COLLAPSE.set];
		}
		//#endregion
