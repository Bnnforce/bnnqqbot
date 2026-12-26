		//#region src/client/styles.ts
		/**
		* 插件全部注入样式的唯一出口 —— 单一 imqb- 根命名空间 + 单一引用计数策略。
		*
		* 子命名空间按视图域划分（避免类名冲突，如 bind 的 .imqb-form 与配置表单
		* 的 .imqb-cfg-form 样式语义不同）：
		* - imqb-       绑定面板与页面容器
		* - imqb-cfg-   设置表单
		* - imqb-pair-  配对码面板
		* - imqb-cmd-   斜杠命令清单（设置表单的后代类）
		*
		* 安装策略统一为引用计数 <style> 节点：多个展示位共享同一节点，最后一个
		* 使用者移除；installBindPanelStyles 供 apply() 在面板外（插件详情按钮）
		* 渲染前安装。交互态（hover/active/focus）无法用 inline style 表达，统一
		* 收敛到类；颜色取 DSW 主题变量（--dsw-alias-*），缺省值兜底。
		*/
		/** 安装（或复用）一个引用计数的 <style> 节点；Node 测试环境为 no-op。 */
		function installStyles(id, css) {
			if (typeof document === "undefined") return () => void 0;
			const existing = document.getElementById(id);
			const style = existing ?? document.createElement("style");
			if (existing === null) {
				style.id = id;
				style.textContent = css;
				document.head.appendChild(style);
			}
			style.dataset.users = String(Number(style.dataset.users ?? 0) + 1);
			return () => {
				const remaining = Number(style.dataset.users ?? 1) - 1;
				if (remaining <= 0) style.remove();
				else style.dataset.users = String(remaining);
			};
		}
		const BIND_PANEL_CSS = __BNN_CSS_BIND_PANEL__;
		const CONFIG_PANEL_CSS = __BNN_CSS_CONFIG_PANEL__;
		const PAIRING_CSS = __BNN_CSS_PAIRING__;
		/**
		* 面板样式全局安装（apply 时调用一次）：插件详情按钮等面板外渲染的元素
		* 也需要可见；引用计数，插件卸载时随 effect 清理。
		*/
		function installBindPanelStyles() {
			const offBind = installStyles("im-qqbot-bind-panel-styles", BIND_PANEL_CSS);
			const offMiuix = installMiuixStyles();
			return () => { offMiuix(); offBind(); };
		}
		function useBindPanelStyles() {
			(0, react.useEffect)(() => installBindPanelStyles(), []);
		}
		function useConfigPanelStyles() {
			(0, react.useEffect)(() => installStyles("im-qqbot-config-panel-styles", CONFIG_PANEL_CSS), []);
		}
		function usePairingStyles() {
			(0, react.useEffect)(() => {
				const offPairing = installStyles("im-qqbot-pairing-styles", PAIRING_CSS);
				const offMiuix = installMiuixStyles();
				return () => { offMiuix(); offPairing(); };
			}, []);
		}
		/**
		* 新外壳（方案 B）样式：bpx- 命名空间，只服务 5 域导航与新组件。
		* 旧页面仍用 imqb-，迁移完一页删一页，避免大爆炸式替换。
		*/
		const BNN_SHELL_CSS = __BNN_CSS_SHELL__;
		const BNN_MIUIX_CSS = __BNN_CSS_MIUIX__;
		/** 主题覆盖层必须始终排在 shell/config 之后；复用已有节点时把它移到 <head> 末尾。 */
		function installMiuixStyles() {
			const off = installStyles("im-qqbot-bnn-miuix-styles", BNN_MIUIX_CSS);
			if (typeof document !== "undefined") {
				const style = document.getElementById("im-qqbot-bnn-miuix-styles");
				if (style && style.parentNode === document.head) document.head.appendChild(style);
			}
			return off;
		}
		function useBnnShellStyles() {
			(0, react.useEffect)(() => {
				const offShell = installStyles("im-qqbot-bnn-shell-styles", BNN_SHELL_CSS);
				const offMiuix = installMiuixStyles();
				return () => { offMiuix(); offShell(); };
			}, []);
		}
		//#endregion
