window.__ModuleLoader__.load({
	id: "dsh-bnnqqbot",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		//#region src/client/host.ts
		/** layout 读取出口：仅限 ctx.inject(['layout'], cb) 子 fiber 内调用。 */
		function hostLayout(ctx) {
			return ctx.layout;
		}
		/**
		* 席位注册的防御包装：旧宿主上席位名未知时注册抛错，仅损失该席位。
		*/
		function trySeat(register) {
			try {
				return register();
			} catch {
				return;
			}
		}
		function chain() {
			const disposers = [];
			let done = false;
			return {
				add(dispose) {
					if (dispose !== void 0) disposers.push(dispose);
				},
				run() {
					if (done) return;
					done = true;
					for (const dispose of disposers.reverse()) dispose();
				}
			};
		}
		//#endregion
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
		const BIND_PANEL_CSS = `
/* ═══════════════════════════════════════════════════════════════════════
   Bnn QQBot 面板 —— 视觉层
   
   设计取向：
     · 状态优先 —— 在线/离线一眼看到，不用读字
     · 卡片分层 —— 边界靠阴影和圆角，不靠线
     · 克制动效 —— 只在连接态用呼吸，其余保持静止
     · 主题兼容 —— 全部走 --dsw-alias-* 变量，明暗自动适配
   ═══════════════════════════════════════════════════════════════════════ */
/* ── 动效令牌（唯一来源；CONFIG_PANEL_CSS 里同值再声明一次，保证任一
      样式表单独注入时变量都在。改这里要同步改那边）── */
:root {
  --imqb-ease: cubic-bezier(.22, .61, .36, 1);
  --imqb-ease-out: cubic-bezier(.16, 1, .3, 1);
  --imqb-dur-fast: .16s;
  --imqb-dur: .22s;
  --imqb-dur-slow: .3s;
  --imqb-press: .97;
  --imqb-radius-card: 14px;   /* 卡片块（大面） */
  --imqb-radius-row: 10px;    /* 列表行 / KV 行（中等） */
  --imqb-radius-pill: 999px;  /* 胶囊（标签/按钮） */
  --imqb-radius-ctl: 10px;    /* 控件（输入框/下拉） */
  --imqb-radius-xs: 8px;      /* 小元素（色条/徽标） */
  --imqb-ease-spring: cubic-bezier(.34, 1.3, .64, 1);
}
.imqb-panel {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 14px; padding: 32px 20px; text-align: center; font-size: 13px;
  color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family);
}
.imqb-title { margin: 0; font-size: 17px; font-weight: 600; letter-spacing: -0.01em; }
.imqb-hint { margin: 0; color: var(--dsw-alias-label-secondary); line-height: 1.65; }
.imqb-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
.imqb-link { font-size: 12px; color: var(--dsw-alias-label-secondary); text-decoration: underline; text-underline-offset: 3px; }
.imqb-icon { font-size: 40px; line-height: 1; }
.imqb-qr { box-sizing: content-box; border-radius: var(--imqb-radius-card); padding: 10px; max-width: calc(100% - 20px); height: auto; background: #fff; }
.imqb-row { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }

/* ── 页面容器 ── */
.imqb-pluginPage {
  height: 100%; min-height: 0; overflow: auto; box-sizing: border-box;
  padding: 28px clamp(16px, 4vw, 52px) 40px;
  color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family);
}
.imqb-pluginPageContent { width: 100%; max-width: 1080px; margin: 0 auto; min-width: 0; box-sizing: border-box; }
.imqb-pluginPage { overflow-x: hidden; overflow-y: auto; }
.imqb-pageTitle { margin: 0 0 6px; font-size: 22px; line-height: 1.4; font-weight: 650; letter-spacing: -0.02em; }
.imqb-pageDescription { margin: 0 0 20px; font-size: 13px; line-height: 1.65; color: var(--dsw-alias-label-secondary); }

/* ── 表单 ── */
.imqb-form { display: flex; flex-direction: column; gap: 14px; width: min(340px, 100%); box-sizing: border-box; }
.imqb-credentialsModal { width: min(460px, 100%); max-height: 100%; overflow-y: auto; }
.imqb-form--credentials { width: 100%; gap: 18px; }
.imqb-form--credentials .imqb-field { gap: 7px; line-height: 1.5; }
.imqb-field { display: flex; flex-direction: column; gap: 6px; text-align: left; font-size: 13px; }
.imqb-field > span { width: 100%; }
.imqb-error {
  margin: 0; padding: 10px 12px; border-radius: var(--imqb-radius-ctl); font-size: 12px; line-height: 1.6;
  overflow-wrap: anywhere; color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
}
.imqb-danger { color: var(--dsw-alias-state-error-primary); }

/* ── 状态卡（已绑定 / 过渡态）── */
.imqb-status {
  display: flex; flex-direction: column; text-align: left; font-size: 13px;
  color: var(--dsw-alias-label-primary);
}
.imqb-account {
  display: flex; align-items: center; flex-wrap: wrap; column-gap: 24px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  padding: 0 18px 6px; background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 8px 24px -12px rgba(0, 0, 0, 0.08);
}
.imqb-status-row { display: flex; align-items: center; gap: 14px; padding: 16px 0; }
.imqb-status-icon { font-size: 26px; line-height: 1; flex: none; }
.imqb-qqicon { flex: none; display: block; border-radius: var(--imqb-radius-ctl); }
.imqb-status-meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.imqb-status-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.45; }
.imqb-status-heading { display: flex; align-items: center; gap: 8px; min-width: 0; }

/* ── 连接状态 ── */
.imqb-conn {
  flex: none; display: inline-flex; align-items: center; gap: 6px; min-width: 0;
  padding: 3px 10px; border-radius: var(--imqb-radius-pill);
  font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
  background: var(--dsw-alias-bg-layer-2);
}
.imqb-conn-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.imqb-conn--connected { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
.imqb-conn--connected .imqb-conn-dot { background: var(--dsw-alias-state-success-primary); }
.imqb-conn--connecting { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.imqb-conn--connecting .imqb-conn-dot { background: var(--dsw-alias-state-warn-primary); }
.imqb-conn--disconnected { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.imqb-conn--disconnected .imqb-conn-dot { background: var(--dsw-alias-state-error-primary); }
.imqb-conn-detail { color: var(--dsw-alias-label-tertiary); }
.imqb-conn-reason { color: var(--dsw-alias-state-warn-primary); overflow-wrap: anywhere; }
.imqb-conn-reason--disconnected { color: var(--dsw-alias-state-error-primary); }
@media (prefers-reduced-motion: no-preference) {
  .imqb-conn--connecting .imqb-conn-dot { animation: imqb-conn-pulse 1.2s var(--imqb-ease) infinite; }
}
@keyframes imqb-conn-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: .35; transform: scale(.72); }
}

/* ── 版本行 ── */
.imqb-version-row {
  flex: 1 1 100%; margin: 0; padding-top: 10px; text-align: right;
  font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums; letter-spacing: 0.01em;
}
.imqb-status-sub { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.imqb-status-actions { display: flex; align-items: center; gap: 8px; padding: 4px 0 14px; }
.imqb-account > .imqb-status-row { flex: 1 1 240px; min-width: 0; }
.imqb-account > .imqb-status-actions { padding: 12px 0; flex-wrap: wrap; }

/* ── 扫码过渡 ── */
.imqb-scanned { position: relative; display: inline-block; }
.imqb-scanned-qr { display: block; border-radius: var(--imqb-radius-card); padding: 10px; filter: blur(6px) saturate(0.6); opacity: 0.5; }
.imqb-scanned-veil { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; text-align: center; }
.imqb-scanned-title { margin: 0; font-size: 15px; font-weight: 600; }
.imqb-scanned-sub { margin: 0; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.6; }

/* ── 卡片 ── */
.imqb-cards { display: flex; flex-direction: column; gap: 18px; }
.imqb-card {
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  padding: 6px 20px 20px; background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03), 0 12px 28px -16px rgba(0, 0, 0, 0.1);
}
.imqb-cardTitle { margin: 16px 0 6px; font-size: 15px; font-weight: 600; color: var(--dsw-alias-label-primary); letter-spacing: -0.01em; }
.imqb-cardHint { margin: 0 0 10px; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-tertiary); }

/* ── 覆盖：让官方 BoundView 也走新设计（本文件后注入，优先级更高）── */
.imqb-account {
  display: flex; align-items: center; flex-wrap: wrap; column-gap: 24px;
  padding: 20px; margin: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--imqb-radius-card); background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 12px 32px -20px rgba(0,0,0,.18);
}
.imqb-account > .imqb-status-row { flex: 1 1 240px; min-width: 0; padding: 0; }
.imqb-account > .imqb-status-actions { padding: 14px 0 0; flex-wrap: wrap; }
.imqb-status-row { display: flex; align-items: center; gap: 16px; }
.imqb-status-icon { font-size: 24px; line-height: 1; flex: none; }
.imqb-status-meta { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.imqb-status-title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.015em; line-height: 1.4; }
.imqb-status-heading { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0; }
.imqb-status-sub { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.imqb-status-actions { display: flex; align-items: center; gap: 8px; }
.imqb-version-row {
  flex: 1 1 100%; margin: 0; padding: 0 0 12px; text-align: right;
  font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.imqb-qqicon { flex: none; display: block; border-radius: var(--imqb-radius-ctl); }
.imqb-conn {
  flex: none; display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 10px; border-radius: var(--imqb-radius-pill);
  font-size: 11.5px; font-weight: 600; line-height: 17px; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2);
}
.imqb-conn-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.imqb-conn--connected { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
.imqb-conn--connected .imqb-conn-dot { background: var(--dsw-alias-state-success-primary); }
.imqb-conn--connecting { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
.imqb-conn--connecting .imqb-conn-dot { background: var(--dsw-alias-state-warn-primary); animation: imqb-dotPulse 1.4s var(--imqb-ease) infinite; }
.imqb-conn--disconnected { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent); }
.imqb-conn--disconnected .imqb-conn-dot { background: var(--dsw-alias-state-error-primary); }
.imqb-conn-detail { color: var(--dsw-alias-label-tertiary); font-weight: 400; opacity: .8; }
.imqb-conn-word { font-weight: 600; }
@media (prefers-reduced-motion: reduce) {
  .imqb-conn--connecting .imqb-conn-dot { animation: none; }
}
/* ═══ 模块管理（KernelSU 风格）═══ */
.imqb-pane-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.imqb-row--mod { align-items: flex-start; gap: 12px; }
.imqb-mod-icon {
  flex: 0 0 auto; width: 38px; height: 38px; border-radius: var(--imqb-radius-xs);
  display: grid; place-items: center;
  font-size: 16px; font-weight: 700;
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 14%, transparent);
  border: 1px solid var(--dsw-alias-border-l2);
}
.imqb-mod-foot {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  font-size: 11px; color: var(--dsw-alias-label-tertiary);
}
.imqb-badge--new {
  color: var(--dsw-alias-state-info-primary, var(--dsw-alias-label-secondary));
  background: color-mix(in srgb, var(--dsw-alias-label-secondary) 14%, transparent);
}

/* ═══ 模块分组（内置 / 自装）═══ */
.imqb-mod-groups { display: flex; flex-direction: column; gap: 20px; }
.imqb-mod-group { display: flex; flex-direction: column; gap: 10px; }
.imqb-mod-group-head {
  display: flex; align-items: center; gap: 10px;
  min-height: 30px; padding: 0;
  font-size: 12.5px; font-weight: 650;
  color: var(--dsw-alias-label-secondary);
  letter-spacing: 0.01em;
  cursor: pointer;
  list-style: none;
  user-select: none;
}
.imqb-mod-group-head::-webkit-details-marker { display: none; }
.imqb-mod-group-head::marker { content: ""; }
.imqb-mod-group--fold > .imqb-mod-group-head::before {
  content: "";
  flex: 0 0 auto;
  width: 6px; height: 6px;
  margin-right: 2px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-mod-group--fold[open] > .imqb-mod-group-head::before { transform: rotate(45deg); }
.imqb-mod-group-title { flex: 0 0 auto; }
.imqb-mod-group-head .imqb-count { margin-left: 0; }
.imqb-mod-group--fold > .imqb-list { margin-top: 10px; }
.imqb-mod-cats { display: flex; flex-direction: column; gap: 12px; margin-top: 8px; }
.imqb-mod-cat > .imqb-mod-group-head { font-size: 12px; }
.imqb-mod-cat > .imqb-list { margin-top: 6px; }
.imqb-mod-err { color: var(--dsw-alias-state-error-primary); }
.imqb-mod-actions { flex-wrap: wrap; justify-content: flex-end; align-items: center; }
.imqb-mod-state { margin-right: auto; }

/* 安装 / 详情弹窗 */
/* 弹窗容器：和 pairModal 一样限制宽度，别贴边 */
.imqb-installModal { width: min(460px, calc(100vw - 32px)); max-height: 100%; overflow: auto; box-sizing: border-box; }
.imqb-install-help { display: flex; flex-direction: column; gap: 4px; padding: 10px 12px; border-radius: var(--imqb-radius-card); background: var(--dsw-alias-bg-layer-2); }
.imqb-diag-filter { width: 100%; box-sizing: border-box; padding: 7px 10px; border: .5px solid var(--imqb-line); border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; }
.imqb-diag-filter:focus { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 1px; }
.imqb-filter-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.imqb-filter-row .imqb-diag-filter { flex: 1 1 200px; width: auto; }
.imqb-diag-module, .imqb-diag-select { padding: 7px 10px; border: .5px solid var(--imqb-line); border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; }
.imqb-diag-row--click { cursor: pointer; }
.imqb-diag-json { flex-basis: 100%; margin: 4px 0 0; padding: 8px; border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-2); font-size: 11px; overflow-x: auto; }
.imqb-diag-data { flex-basis: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: var(--dsw-alias-label-tertiary); }
.imqb-install-help .imqb-note { margin: 0; }
.imqb-install-tree { margin: 2px 0; padding: 8px 10px; border-radius: var(--imqb-radius-ctl); background: color-mix(in srgb, #000 4%, var(--dsw-alias-bg-layer-1)); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; line-height: 1.7; color: var(--dsw-alias-label-secondary); white-space: pre; overflow-x: auto; }
/* 进入动画：轻微上浮 + 微缩，退出由宿主 Modal 卸载（不做退出态，避免改业务时序） */
.imqb-installModal, .imqb-pairModal, .imqb-credentialsModal {
  animation: imqb-modalIn var(--imqb-dur-slow) var(--imqb-ease-out);
  will-change: opacity, transform;
}
@keyframes imqb-modalIn {
  from { opacity: 0; transform: translateY(10px) scale(.985); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-installModal, .imqb-pairModal, .imqb-credentialsModal { animation: none; will-change: auto; }
}
/* 弹窗内容里所有元素都按 border-box 算 —— 不设的话 input/label 的 padding 会把宽度撑出容器 */
.imqb-install, .imqb-install * { box-sizing: border-box; }
.imqb-install { display: flex; flex-direction: column; gap: 14px; width: 100%; min-width: 0; }
.imqb-file { display: block; width: 100%; min-width: 0; }
.imqb-file-btn {
  display: flex; align-items: center; justify-content: center;
  box-sizing: border-box; width: 100%; max-width: 100%; padding: 14px;
  border: 1.5px dashed var(--dsw-alias-border-l1); border-radius: var(--imqb-radius-ctl);
  font-size: 13px; font-weight: 550; cursor: pointer;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-file:hover .imqb-file-btn {
  border-color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-3);
}
.imqb-file-meta { display: flex; align-items: center; gap: 10px; justify-content: space-between; }
.imqb-install-preview { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); }
.imqb-install-err { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-state-error-primary); }
.imqb-install-warn { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-state-warn-primary); }
.imqb-install-warns { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.7; color: var(--dsw-alias-state-warn-primary); }
.imqb-detail-files { display: flex; flex-direction: column; gap: 4px; max-height: 240px; overflow-y: auto; }
.imqb-detail-file { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border-radius: var(--imqb-radius-xs); background: var(--dsw-alias-bg-layer-2); font-size: 11.5px; }
.imqb-danger-fill { color: var(--dsw-alias-state-error-primary); }


/* ═══ 三层展开的数据浏览器 ═══
   关键：只靠「写在后面」压不住 —— 三个 CSS 常量各自注入成独立 <style>，
   head 里的先后取决于组件挂载顺序（子组件 effect 先于父组件跑），不可控。
   所以这里全部通过提高选择器特异性来赢，不依赖顺序。
     .imqb-row            (0,1,0)
     .imqb-list > .imqb-row--stack  (0,2,0)  ← 赢 */
.imqb-list > .imqb-row { box-sizing: border-box; max-width: 100%; }
.imqb-list > .imqb-row--stack {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
  flex-wrap: nowrap;
  gap: 0;
  padding: 12px;
}
.imqb-row--stack > .imqb-row-inline + .imqb-list { margin-top: 8px; }
.imqb-row--stack > div { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; }
.imqb-row--stack .imqb-list {
  box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%;
  padding: 0; margin: 0;
  animation: imqb-expandIn var(--imqb-dur) var(--imqb-ease-out);
}
@keyframes imqb-expandIn {
  from { opacity: 0; transform: translateY(-4px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-row--stack .imqb-list, .imqb-edit { animation: none; }
}
.imqb-row--stack .imqb-list > .imqb-row {
  box-sizing: border-box; width: 100%; max-width: 100%; padding: 8px 10px;
}

.imqb-row-inline {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: nowrap;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}
.imqb-row-inline > button {
  flex: 0 0 auto;
  transition: transform var(--imqb-dur-fast) var(--imqb-ease), opacity var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-row-inline > button:active { transform: scale(var(--imqb-press, .97)); }
.imqb-row-inline .imqb-row-name {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.imqb-row-inline .imqb-row-id {
  flex: 0 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.imqb-row-inline .imqb-badge { flex: 0 0 auto; margin-left: auto; }

.imqb-mono-name {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; font-weight: 500;
}

.imqb-edit {
  display: block;
  box-sizing: border-box;
  flex: 0 0 auto;
  width: 100%;
  max-width: 100%;
  min-height: 160px;
  margin: 0;
  padding: 12px 14px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--imqb-radius-ctl);
  background: var(--dsw-alias-bg-layer-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; line-height: 1.6;
  color: var(--dsw-alias-label-primary);
  resize: vertical; outline: none;
  animation: imqb-expandIn var(--imqb-dur) var(--imqb-ease-out);
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-edit:focus { border-color: var(--dsw-alias-label-tertiary); }
.imqb-edit-bar {
  display: flex; align-items: center; gap: 8px; margin-top: 10px;
  flex-wrap: wrap; box-sizing: border-box; width: 100%;
}



/* ── 通用点击行 + 代码块 ── */
.imqb-tap {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  width: 100%; padding: 12px 16px; margin: 0 0 6px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-row);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font-family: inherit; font-size: 12.5px; text-align: left; cursor: pointer;
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease), box-shadow var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-tap:hover {
  border-color: var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  transform: translateY(-1px);
}
/* 与 tabBtn / row-inline button 同一套反馈：按下略缩，松开回弹 */
.imqb-tap:active { transform: translateY(0) scale(var(--imqb-press, .97)); transition-duration: var(--imqb-dur-fast); }
@media (prefers-reduced-motion: reduce) {
  .imqb-tap:active { transform: none; }
}
.imqb-tap--plain { border-color: transparent; background: transparent; margin-bottom: 2px; }
.imqb-tap--plain:hover { border-color: var(--dsw-alias-border-l2); }
.imqb-code {
  margin: 8px 0 0; padding: 14px 16px; max-height: 220px; overflow: auto;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-row);
  background: var(--dsw-alias-bg-layer-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
}

/* 服务范围的 Segmented 行 —— 去掉生硬边框，用柔和底 */
.imqb-cfg-group-title {
  display: flex; align-items: center; gap: 10px;
  margin: 0; padding: 26px 0 8px;
  font-size: 11px; font-weight: 700; line-height: 18px;
  letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.imqb-cfg-group-title:first-child { padding-top: 2px; border-top: 0; }
.imqb-cfg-group-title::before {
  content: ""; flex: none; width: 3px; height: 12px; border-radius: var(--imqb-radius-xs);
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff));
}

/* ── reduced-motion 兜底（本表定义的三组动画：连接点呼吸、弹窗进入、展开进入）── */
@media (prefers-reduced-motion: reduce) {
  .imqb-conn--connecting .imqb-conn-dot,
  .imqb-installModal,
  .imqb-pairModal,
  .imqb-credentialsModal,
  .imqb-row--stack .imqb-list,
  .imqb-edit {
    animation: none !important;
  }
  .imqb-installModal, .imqb-pairModal, .imqb-credentialsModal { will-change: auto; }
  .imqb-tap:active, .imqb-row-inline > button:active { transform: none; }
}

/* ═══════════════════════════════════════════════════════════════════════
   设计系统 v3（现代简约 · 统一节奏 · 丝滑动效）
   · 间距/阴影/描边全部走令牌，避免各页各写一套
   · 动效只做「淡入 + 极小位移」，时长 ≤ 220ms，不抢注意力
   ═══════════════════════════════════════════════════════════════════════ */
:root {
  --imqb-space-1: 4px;
  --imqb-space-2: 6px;
  --imqb-space-3: 10px;
  --imqb-space-4: 14px;
  --imqb-space-5: 18px;
  --imqb-shadow-1: 0 1px 2px rgba(0, 0, 0, .05);
  --imqb-shadow-2: 0 4px 14px rgba(0, 0, 0, .07);
  --imqb-line: color-mix(in srgb, var(--dsw-alias-border-l2) 72%, transparent);
  --imqb-line-strong: color-mix(in srgb, var(--dsw-alias-border-l1, var(--dsw-alias-border-l2)) 88%, transparent);
}

/* 统一纵向节奏 */
.imqb-stack { gap: var(--imqb-space-4); }
.imqb-pane-head { gap: var(--imqb-space-3); }
.imqb-block { border-radius: var(--imqb-radius-card); }
.imqb-hairline {
  height: 1px; border: 0; margin: var(--imqb-space-2) 0;
  background: var(--imqb-line);
}

/* ── 一级区：分段控件（选中块更轻、更薄）── */
.imqb-sectionbar {
  gap: 2px; padding: 3px;
  border-radius: var(--imqb-radius-pill);
  box-shadow: var(--imqb-shadow-1);
}
.imqb-sectionBtn { border-radius: var(--imqb-radius-pill); }
.imqb-sectionBtn--active {
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: inset 0 0 0 .5px var(--imqb-line), var(--imqb-shadow-1);
}

/* ── 二级页签：更紧凑；选中项滑入 ── */
.imqb-subtabbar {
  position: static; overflow: visible;
  flex-wrap: wrap; gap: var(--imqb-space-2);
  padding: 6px; margin: 0 0 var(--imqb-space-4);
  border-radius: var(--imqb-radius-card);
  box-shadow: none;
}
.imqb-subtabbar .imqb-tabBtn { padding: 7px 13px; font-size: 12.5px; }
@keyframes imqb-chipIn {
  from { opacity: .55; transform: translateY(2px); }
  to { opacity: 1; transform: none; }
}
.imqb-subtabbar .imqb-tabBtn--active {
  animation: imqb-chipIn var(--imqb-dur) var(--imqb-ease-out);
  box-shadow: inset 0 0 0 .5px var(--imqb-line), var(--imqb-shadow-1);
}

/* ── 分区进入：子元素轻错峰（比整体位移更有层次，但幅度极小）── */
@keyframes imqb-childIn {
  from { opacity: 0; transform: translateY(5px); }
  to { opacity: 1; transform: none; }
}
.imqb-pane-wrap--active .imqb-stack > * {
  animation: imqb-childIn var(--imqb-dur) var(--imqb-ease-out) backwards;
}
.imqb-pane-wrap--active .imqb-stack > *:nth-child(1) { animation-delay: 16ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(2) { animation-delay: 32ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(3) { animation-delay: 48ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(4) { animation-delay: 64ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(5) { animation-delay: 80ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(6) { animation-delay: 96ms; }
.imqb-pane-wrap--active .imqb-stack > *:nth-child(n+7) { animation-delay: 112ms; }

/* ── 卡片：hover 只加极轻投影，不做位移（避免列表跳动）── */
.imqb-block { transition: box-shadow var(--imqb-dur-fast) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease); }
@media (hover: hover) {
  .imqb-block:hover { box-shadow: var(--imqb-shadow-2); }
}

/* ── 配置分类导航（配置页内部分类；吸顶 + 横向滑动）── */
.imqb-cfg-catbar {
  position: sticky; top: 0; z-index: 4;
  display: flex; gap: var(--imqb-space-1); align-items: center;
  overflow-x: auto; overflow-y: hidden;
  margin: calc(var(--imqb-space-1) * -1) -2px var(--imqb-space-3);
  padding: 8px 2px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 78%, transparent);
  backdrop-filter: saturate(180%) blur(12px);
  -webkit-backdrop-filter: saturate(180%) blur(12px);
  border-bottom: .5px solid var(--imqb-line);
  scrollbar-width: none;
}
.imqb-cfg-catbar::-webkit-scrollbar { display: none; }
.imqb-cfg-catBtn {
  flex: none; padding: 6px 12px;
  border: .5px solid var(--imqb-line);
  border-radius: var(--imqb-radius-pill);
  background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; font-weight: 500; letter-spacing: .01em;
  white-space: nowrap; cursor: pointer;
  transition: color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease);
  -webkit-tap-highlight-color: transparent;
}
.imqb-cfg-catBtn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.imqb-cfg-catBtn:active { transform: scale(var(--imqb-press, .97)); }
.imqb-cfg-catBtn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.imqb-cfg-catBtn--active {
  color: var(--dsw-alias-label-primary); font-weight: 600;
  background: var(--dsw-alias-bg-layer-3);
  border-color: transparent;
  box-shadow: var(--imqb-shadow-1);
}

/* 分类小节：内部字段统一 12px 间距 */
.imqb-cfg-sec { display: flex; flex-direction: column; gap: var(--imqb-space-3); }
.imqb-cfg-sec + .imqb-cfg-sec { margin-top: var(--imqb-space-4); }

/* reduced-motion：v3 新增动画全部关闭 */
@media (prefers-reduced-motion: reduce) {
  .imqb-pane-wrap--active .imqb-stack > *,
  .imqb-subtabbar .imqb-tabBtn--active { animation: none !important; }
  .imqb-block, .imqb-cfg-catBtn { transition: none !important; }
  .imqb-block:hover { box-shadow: none; }
}

`;
		const CONFIG_PANEL_CSS = `
/* ═══════════════════════════════════════════════════════════════════════
   配置面板 —— 视觉层
   
   分组用「左侧色条 + 大写字距」区分，不再是灰字小标题。
   字段之间用间距分隔，不用线（线多了像表格）。
   ═══════════════════════════════════════════════════════════════════════ */
.imqb-cfg-form { display: flex; flex-direction: column; width: 100%; min-width: 0; color: var(--dsw-alias-label-primary); padding-bottom: 66px; }
.imqb-cfg-fields { border: 0; padding: 0; margin: 0; min-width: 0; }

/* ── 分组标题 ──
   组间用一条 0.5px 细线 + 大留白分隔；首组不画线，避免顶边多一道。 */
.imqb-cfg-group-title {
  display: flex; align-items: center; gap: 10px;
  margin: 0; padding: 26px 0 8px;
  font-size: 11px; font-weight: 700; line-height: 18px;
  letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
  border-top: 0.5px solid var(--dsw-alias-border-l2);
}
.imqb-cfg-group-title:first-child { padding-top: 2px; border-top: 0; }
.imqb-cfg-group-title::before {
  content: ""; flex: none; width: 3px; height: 12px; border-radius: var(--imqb-radius-xs);
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff));
}

/* ── 字段 ──
   统一节奏：字段 14px 上下、标题与控件 8px 间距、帮助文案再 2px 内缩。
   控件一律右侧对齐且不参与拉伸，避免长短不一的控件把标题挤歪。 */
.imqb-cfg-actions {
				display: flex;
				gap: 8px;
				margin-top: 8px;
			}
			.imqb-cfg-field { display: flex; flex-direction: column; gap: 8px; padding: 14px 0; }
.imqb-cfg-field + .imqb-cfg-field { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.imqb-cfg-head { display: flex; align-items: center; gap: 10px; min-height: 30px; min-width: 0; }
.imqb-cfg-head > :not(.imqb-cfg-label) { flex: none; margin-left: auto; }
.imqb-cfg-label { flex: 1; min-width: 0; font-size: 13px; font-weight: 550; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.imqb-cfg-help { margin: 0; max-width: 62ch; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-secondary); }
/* 帮助文案：弱化一档（tertiary），但保留 11.5px / 1.65 行高的可读下限 */
.imqb-cfg-hint { margin: 0; max-width: 62ch; font-size: 11.5px; line-height: 1.65; color: var(--dsw-alias-label-tertiary); }
.imqb-cfg-hint + .imqb-cfg-hint { margin-top: -2px; }
.imqb-cfg-hint--error { color: var(--dsw-alias-state-error-primary); }
/* 数字输入行：输入框 + 单位后缀同一基线，单位不参与拉伸 */
.imqb-cfg-numRow { display: flex; align-items: center; gap: 8px; min-width: 0; }
.imqb-cfg-numRow > .imqb-cfg-input { flex: 1; min-width: 0; width: auto; }
.imqb-cfg-unit { flex: none; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
/* 危险字段：左缘一条细色条 + 提示转警示色，不做大红块。
   用 inset box-shadow 画色条：不占布局、不会横向溢出，
   字段内容与其它字段保持同一左对齐基线。 */
.imqb-cfg-field--warn {
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-warn-primary) 55%, transparent);
}
.imqb-cfg-field--warn > .imqb-cfg-label { color: var(--dsw-alias-label-primary); }
.imqb-cfg-field--warn > .imqb-cfg-hint {
  color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 75%, var(--dsw-alias-label-tertiary));
}
.imqb-cfg-field--danger {
  box-shadow: inset 2px 0 0 color-mix(in srgb, var(--dsw-alias-state-error-primary) 60%, transparent);
}
.imqb-cfg-field--danger > .imqb-cfg-hint { color: var(--dsw-alias-state-error-primary); }
.imqb-cfg-textarea {
  box-sizing: border-box; width: 100%; min-height: 72px; padding: 10px 14px; resize: vertical;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-ctl);
  background: var(--dsw-alias-bg-layer-3); font: inherit; color: var(--dsw-alias-label-primary); line-height: 1.6;
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-cfg-textarea:focus-visible { outline: 2px solid var(--dsw-alias-label-secondary); outline-offset: 2px; }
.imqb-cfg-input { width: 100%; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }

.imqb-cfg-footer-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
/* ── 配置页头 + 全局底部固定保存栏（贴视口底部，任何页签都在）── */
.imqb-cfg-panehead { display: flex; align-items: center; gap: 10px; min-height: 30px; }
.imqb-cfg-panehead .imqb-pane-title { margin: 0; }
.imqb-cfg-panesub { margin: 0; font-size: 12.5px; line-height: 1.65; color: var(--dsw-alias-label-tertiary); }
.imqb-cfg-actionbar {
  position: fixed; left: 18px; right: 18px; bottom: 16px;
  max-width: min(1044px, calc(100vw - 36px)); margin: 0 auto;
  box-sizing: border-box;
  z-index: 50;
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: var(--imqb-radius-card);
  border: .5px solid var(--imqb-line, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 94%, transparent);
  box-shadow: var(--imqb-shadow-2);
  backdrop-filter: saturate(180%) blur(12px);
  -webkit-backdrop-filter: saturate(180%) blur(12px);
}
.imqb-cfg-actionbar > * { flex: none; }
.imqb-cfg-actionbar .imqb-cfg-footer-actions { margin-left: auto; }
.imqb-cfg-actionstate {
  display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-tertiary);
}
/* 保存栏中间的提示文案：单行省略，避免把按钮挤出屏幕 */
.imqb-cfg-barmsg {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary);
}
.imqb-cfg-actionstate::before {
  content: ""; width: 6px; height: 6px; border-radius: var(--imqb-radius-pill);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 60%, transparent);
}
.imqb-cfg-actionstate--dirty { color: var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-primary)); }
.imqb-cfg-actionstate--dirty::before { background: var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-primary)); }
.imqb-cfg-feedbackbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 0 2px; }
@media (max-width: 480px) {
  .imqb-cfg-actionbar { left: 10px; right: 10px; bottom: 10px; padding: 9px 12px; }
  .imqb-cfg-feedbackbar .imqb-cfg-note { flex-basis: 100%; }
}

.imqb-cfg-feedback { display: flex; align-items: center; gap: 12px; padding: 12px 0; }
.imqb-cfg-feedback p { flex: 1; min-width: 0; }

/* ── 命令清单（嵌在配置里）── */
.imqb-cfg-form .imqb-cmd-inline { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.imqb-cfg-form .imqb-cmd-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.imqb-cfg-form .imqb-cmd-error { color: var(--dsw-alias-state-error-primary); }
.imqb-cfg-form .imqb-cmd-cmdList { margin: 14px 0; }
.imqb-cfg-form .imqb-cmd-cmdContent { padding: 5px 0 5px 22px; font-size: 13px; line-height: 1.65; color: var(--dsw-alias-label-secondary); }
.imqb-cfg-form .imqb-cmd-cmdGroup + .imqb-cmd-cmdGroup { margin-top: 18px; }
.imqb-cfg-form .imqb-cmd-cmdGroup > strong { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); letter-spacing: 0.02em; }
.imqb-cfg-form .imqb-cmd-cmdRow { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; margin-top: 8px; overflow-wrap: anywhere; }
.imqb-cfg-form .imqb-cmd-cmdRow code {
  padding: 2px 8px; border-radius: var(--imqb-radius-xs);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-size: 12px; border: 0.5px solid var(--dsw-alias-border-l2);
}

/* ── 折叠区 ── */
.imqb-cfg-details { margin-top: 14px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.imqb-cfg-summary { padding: 18px 0; font-size: 13px; font-weight: 550; cursor: pointer; }
.imqb-cfg-summary::marker { color: var(--dsw-alias-label-tertiary); }
.imqb-cfg-summary:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color); outline-offset: 2px; border-radius: var(--imqb-radius-xs); }
.imqb-cfg-directory-feedback { display: flex; align-items: flex-start; gap: 8px; }
.imqb-cfg-directory-feedback p { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.imqb-cfg-note { flex: 1; min-width: 0; margin: 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); }
.imqb-cfg-note--error { color: var(--dsw-alias-state-error-primary); }
.imqb-cfg-note--ok { color: var(--dsw-alias-label-secondary); }

/* ── 窄屏 ──
   520px：主控件与开关/分段控件同行会被挤到换行，改为上下两行、控件左对齐；
   480px：更窄时帮助文案与吸底 footer 按钮铺满整行。 */
@media (max-width: 520px) {
  .imqb-cfg-field { padding: 12px 0; gap: 7px; }
  .imqb-cfg-head { align-items: stretch; flex-direction: column; gap: 8px; }
  .imqb-cfg-head > :not(.imqb-cfg-label) { margin-left: 0; align-self: flex-start; }
  .imqb-cfg-head:has([role=tablist]) { align-items: stretch; flex-direction: column; }
  .imqb-cfg-selector-head { align-items: stretch; flex-direction: column; }
  .imqb-cfg-hint, .imqb-cfg-help { max-width: none; }
  /* 16px 是移动端不触发自动放大的最小字号 */
  .imqb-cfg-input, .imqb-cfg-textarea { font-size: 16px; }
}
@media (max-width: 480px) {
  .imqb-cfg-note { flex-basis: 100%; }
  .imqb-cfg-footer-actions { width: 100%; justify-content: flex-end; margin-left: 0; }
  .imqb-cfg-feedback { flex-wrap: wrap; }
  .imqb-listAdd { flex-wrap: wrap; }
  .imqb-listAdd > :last-child { margin-left: auto; }
}

/* ── 清单（目录/白名单）── */
.imqb-list { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; list-style: none; }
.imqb-listItem {
  display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px 6px 4px 12px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-ctl);
  background: var(--dsw-alias-bg-layer-3);
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-listItem:hover { border-color: var(--dsw-alias-border-l1); }
.imqb-listItem:active { background: var(--dsw-alias-bg-layer-2); }
.imqb-listItemPath { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-primary); }
.imqb-listRemove { flex: none; }
.imqb-listAdd { display: flex; align-items: center; gap: 8px; }
.imqb-listInput { flex: 1; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.imqb-listError { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }
.imqb-cfg-form .imqb-listWarning { color: var(--dsw-alias-state-error-primary); }

/* ── 组合框（模型/预设候选）── */
.imqb-combo { position: relative; }
.imqb-combo-input { width: 100%; }
.imqb-combo-panel {
  position: absolute; top: calc(100% + 6px); left: 0; right: 0; z-index: 20;
  box-sizing: border-box; max-height: 340px; overflow-y: auto; padding: 6px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-row);
  background: var(--dsw-alias-bg-layer-2);
  box-shadow: 0 16px 40px -8px rgba(0, 0, 0, .22);
  transform-origin: top center;
  animation: imqb-popIn var(--imqb-dur-fast) var(--imqb-ease-out);
}
@keyframes imqb-popIn {
  from { opacity: 0; transform: translateY(-3px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-combo-panel { animation: none; }
}
.imqb-combo-option {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-radius: var(--imqb-radius-xs); cursor: pointer; font-size: 13px;
  color: var(--dsw-alias-label-primary);
  transition: background var(--imqb-dur-fast) var(--imqb-ease), color var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-combo-option:hover:not(.imqb-combo-option--disabled) { background: var(--dsw-alias-bg-layer-3); }
.imqb-combo-option--active { background: var(--dsw-alias-bg-layer-3); }
.imqb-combo-group {
  position: sticky; top: -6px; z-index: 1;
  margin: 6px 0 3px; padding: 5px 10px;
  font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;
  color: var(--dsw-alias-label-tertiary);
  background: var(--dsw-alias-bg-layer-2);
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.imqb-combo-notice { padding: 8px 10px; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-state-error-primary); }
.imqb-combo-group:first-child { margin-top: 0; }
.imqb-combo-option--disabled { opacity: .5; cursor: not-allowed; }
.imqb-combo-option-main { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex: 1; }
.imqb-combo-option-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imqb-combo-option-hint {
  flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}
.imqb-combo-option-check { flex: none; color: var(--dsw-alias-label-secondary); }
.imqb-combo-option-badge { flex: none; font-size: 11px; color: var(--dsw-alias-state-error-primary); }
.imqb-combo-empty { padding: 10px; font-size: 12px; color: var(--dsw-alias-label-tertiary); }


/* ═══════════════════════════════════════════════════════════════════════════
   Bnn 控制台 —— 设计系统
   
   原则：
     · 呼吸感 —— 大留白，元素之间靠间距分隔而不是线
     · 层次 —— 阴影和背景层（layer-1/2/3）表达高度，不用重边框
     · 动效 —— 只做「状态变化」的过渡（hover/focus/展开），不做装饰动画
     · 明暗自适应 —— 全部走 --dsw-alias-* 变量 + color-mix，不写死颜色
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── 动效曲线 / 时长（本轮统一：所有 transition、animation 只引用这些）── */
:root {
  --imqb-ease: cubic-bezier(.22, .61, .36, 1);
  --imqb-ease-out: cubic-bezier(.16, 1, .3, 1);
  --imqb-dur-fast: .16s;
  --imqb-dur: .22s;
  --imqb-dur-slow: .3s;
  --imqb-press: .97;
  --imqb-radius-card: 14px;
  --imqb-radius-row: 10px;
  --imqb-radius-pill: 999px;
  --imqb-radius-ctl: 10px;
  --imqb-radius-xs: 8px;
  --imqb-ease-spring: cubic-bezier(.34, 1.3, .64, 1);
  --imqb-space-1: 4px;
  --imqb-space-2: 6px;
  --imqb-space-3: 10px;
  --imqb-space-4: 14px;
  --imqb-space-5: 18px;
  --imqb-shadow-1: 0 1px 2px rgba(0, 0, 0, .05);
  --imqb-shadow-2: 0 4px 14px rgba(0, 0, 0, .07);
  --imqb-line: color-mix(in srgb, var(--dsw-alias-border-l2) 72%, transparent);
  --imqb-line-strong: color-mix(in srgb, var(--dsw-alias-border-l1, var(--dsw-alias-border-l2)) 88%, transparent);
}

/* ═══════════════════════════════════════════════════════════════════════
   统一设计系统（v2.3.3）
   
   目标：8 个 Tab 长得像同一个产品，而不是 8 个页面拼起来。
   
   三套统一：
     1. 容器统一 —— 所有 Tab 用 .imqb-stack 作为唯一纵向节奏容器
        （gap 16px），内部区块用 .imqb-block 卡片化。
     2. 头部统一 —— .imqb-pane-head 作为唯一区头；.imqb-pane-title 唯一标题。
     3. 动效统一 —— 所有进入/切换都走同一套 easing + 时长令牌；
        列表项用 stagger 逐条淡入，切换 Tab 有纵向位移 + 淡入。
   
   为什么之前不统一：Data/Logs 用 .imqb-pane，Persona/Tasks 用 .imqb-mgmt，
   连接页用 .imqb-official-inline —— 三套 gap 值（16/14/20）和三套卡片观感。
   ═══════════════════════════════════════════════════════════════════════ */

/* ── ① 统一纵向节奏容器 ──
   所有 Tab 的根节点都应带这个类，不再各自定义 gap。 */
.imqb-stack {
  display: flex; flex-direction: column; gap: 16px;
  min-width: 0;
}
/* 兼容旧类：让它们别名到统一容器，避免逐个组件改根节点时漏改 */
.imqb-pane, .imqb-mgmt, .imqb-official-inline { gap: 16px; }

/* ── ② 区块卡片 ──
   Tab 内的一「块」内容（一个主题）。用极浅背景 + 细边界分层，
   不用重阴影（深色主题下重阴影会发灰）。 */
.imqb-block {
  display: flex; flex-direction: column; gap: 12px;
  min-width: 0;
  padding: 16px 18px;
  border-radius: var(--imqb-radius-card);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 62%, transparent);
  transition: border-color var(--imqb-dur) var(--imqb-ease),
              background var(--imqb-dur) var(--imqb-ease);
}
.imqb-block:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-border-l2) 60%, var(--dsw-alias-label-tertiary));
}
/* 无内边距变体：整块就是一个列表/表格时用 */
.imqb-block--flush { padding: 0; overflow: hidden; }

/* ── ③ 统一区头 ──
   标题左、计数/操作右。所有 Tab 的头部都长这样。 */
.imqb-pane-head, .imqb-mgmt-head {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px;
  min-height: 28px; min-width: 0;
}
.imqb-pane-title, .imqb-mgmt-title {
  margin: 0; font-size: 15px; font-weight: 650;
  letter-spacing: -0.015em; line-height: 1.4;
  color: var(--dsw-alias-label-primary);
}
.imqb-pane-head > :last-child, .imqb-mgmt-head > :last-child { margin-left: auto; }
/* 区头副标题（一句话说明这块是干嘛的） */
.imqb-pane-sub {
  margin: -6px 0 0; font-size: 11.5px; line-height: 1.6;
  color: var(--dsw-alias-label-tertiary);
}
/* 区头说明（旧 .imqb-mgmt-desc 的统一别名；新代码只用 pane-desc） */
.imqb-pane-desc {
  margin: 0; font-size: 12px; line-height: 1.7;
  color: var(--dsw-alias-label-tertiary);
}

/* ── ④ 列表项统一 ──
   hover 时轻微右移 + 背景提亮，表达"可点"；
   进入时 stagger 逐条淡入（由 --i 变量控制延迟）。 */
.imqb-list { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.imqb-row {
  border-radius: var(--imqb-radius-row);
  transition: background var(--imqb-dur-fast) var(--imqb-ease),
              transform var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-list > .imqb-row {
  animation: imqb-rowIn var(--imqb-dur) var(--imqb-ease-out) backwards;
  animation-delay: calc(var(--i, 0) * 22ms);
}
/* 没有 --i 时按位置前 10 条自动 stagger（纯 CSS，不用改每个 map） */
.imqb-list > .imqb-row:nth-child(1) { animation-delay: 0ms; }
.imqb-list > .imqb-row:nth-child(2) { animation-delay: 22ms; }
.imqb-list > .imqb-row:nth-child(3) { animation-delay: 44ms; }
.imqb-list > .imqb-row:nth-child(4) { animation-delay: 66ms; }
.imqb-list > .imqb-row:nth-child(5) { animation-delay: 88ms; }
.imqb-list > .imqb-row:nth-child(6) { animation-delay: 110ms; }
.imqb-list > .imqb-row:nth-child(7) { animation-delay: 132ms; }
.imqb-list > .imqb-row:nth-child(8) { animation-delay: 154ms; }
.imqb-list > .imqb-row:nth-child(n+9) { animation-delay: 176ms; }
.imqb-row:hover { background: var(--dsw-alias-bg-layer-2); }
.imqb-row:active { transform: scale(.995); }

/* ── ⑤ 进级动效：Tab 切换 ──
   位移比之前略大一点点（6px）+ 更长的 easing，看起来"滑"而不是"跳"。 */
@keyframes imqb-paneIn {
  from { opacity: 0; transform: translateY(6px) scale(.998); }
  to { opacity: 1; transform: none; }
}
/* ── ⑥ 卡片块进入：比 Tab 更轻微，避免嵌套动画过重 ── */
@keyframes imqb-blockIn {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: 1; transform: none; }
}
.imqb-pane-wrap--active .imqb-block {
  animation: imqb-blockIn var(--imqb-dur) var(--imqb-ease-out) backwards;
  animation-delay: calc(var(--bi, 0) * 40ms + 40ms);
}

/* ── ⑦ reduced-motion 兜底 ── */
@media (prefers-reduced-motion: reduce) {
  .imqb-pane-wrap--active .imqb-block,
  .imqb-list > .imqb-row { animation: none !important; }
  .imqb-row:hover, .imqb-row:active { transform: none; }
}



/* ── 根容器 ── */
.imqb-console { display: flex; flex-direction: column; margin-top: 4px; }

/* ── 品牌行 ── */
.imqb-brand {
  display: flex; align-items: baseline; gap: 10px;
  padding: 4px 2px 14px;
}
.imqb-brand-name {
  font-size: 20px; font-weight: 700; letter-spacing: -0.03em;
  color: var(--dsw-alias-label-primary);
}
.imqb-brand-ver {
  font-size: 11.5px; font-weight: 500; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
  padding: 1px 8px; border-radius: var(--imqb-radius-pill);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 11%, transparent);
}

/* ── Tab 栏：横向可滑动 + 毛玻璃底 ── */
.imqb-tabbar {
  position: sticky; top: 0; z-index: 5;
  display: flex; gap: 4px; align-items: center;
  overflow-x: auto; overflow-y: hidden;
  margin: 0 -4px 16px; padding: 6px 4px;
  scrollbar-width: none; -ms-overflow-style: none; -webkit-overflow-scrolling: touch;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 72%, transparent);
  backdrop-filter: saturate(180%) blur(14px);
  -webkit-backdrop-filter: saturate(180%) blur(14px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--imqb-radius-card);
}
.imqb-tabbar::-webkit-scrollbar { display: none; }

.imqb-tabBtn {
  flex: none; position: relative;
  padding: 9px 18px; border: 0; border-radius: var(--imqb-radius-pill);
  background: transparent; color: var(--dsw-alias-label-tertiary);
  font-size: 13px; font-family: inherit; font-weight: 500;
  letter-spacing: 0.01em; white-space: nowrap; cursor: pointer;
  transition: color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease);
  -webkit-tap-highlight-color: transparent;
}
.imqb-tabBtn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.imqb-tabBtn:active { transform: scale(var(--imqb-press, .97)); }
.imqb-tabBtn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.imqb-tabBtn--active {
  color: var(--dsw-alias-label-primary); font-weight: 600;
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2), 0 1px 2px rgba(0,0,0,.04);
}

/* ── 一级区（总览 / 功能 / 管理）：分段控件 ── */
.imqb-sectionbar {
  display: flex; align-items: center; gap: 4px;
  margin: 0 0 10px; padding: 4px;
  border-radius: var(--imqb-radius-card);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 72%, transparent);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.imqb-sectionBtn {
  flex: 1 1 0; min-width: 0;
  padding: 10px 12px; border: 0; border-radius: var(--imqb-radius-ctl);
  background: transparent; color: var(--dsw-alias-label-secondary);
  font-size: 13.5px; font-family: inherit; font-weight: 600; letter-spacing: 0.01em;
  white-space: nowrap; cursor: pointer;
  transition: color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease);
  -webkit-tap-highlight-color: transparent;
}
.imqb-sectionBtn:hover { color: var(--dsw-alias-label-primary); }
.imqb-sectionBtn:active { transform: scale(var(--imqb-press, .97)); }
.imqb-sectionBtn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.imqb-sectionBtn--active {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2), 0 1px 2px rgba(0,0,0,.04);
}
.imqb-subtabbar { margin: 0 -4px 14px; }

/* ── 内容区 ── */
.imqb-panes { padding: 2px 0 64px; } /* 底部固定保存栏高度 + 间距，避免最后一行被压住 */
/* .imqb-pane 保留为兼容别名；纵向节奏统一由 .imqb-stack 提供 */
/* Tab 切换的内容进入动画：各分区常驻（不卸载，保滚动位置与已拉取数据），
   靠包装层上的 --active 类切换来重启一次淡入，动画挂在包装层上避免双份。
   v2：位移加大到 8px + spring 曲线，切换更"滑"而不是"跳"。 */
.imqb-pane-wrap > .imqb-pane,
.imqb-pane-wrap > .imqb-stack { animation: none; }
.imqb-pane-wrap--active {
  animation: imqb-paneIn var(--imqb-dur-slow) var(--imqb-ease-spring, var(--imqb-ease-out));
  /* 不再设 will-change: opacity —— 它会长期建立层叠上下文，
     让面板内的固定保存栏（.bpx-cfgBar）被外层底部 Tab 盖住。
     动画结束后 opacity 动画本身不保留层叠上下文；保存栏改为挂到面板根。 */
}
@media (prefers-reduced-motion: reduce) {
  .imqb-pane, .imqb-pane-wrap--active, .imqb-stack { animation: none; }
}

/* ── 区头 ── */
.imqb-pane-head { display: flex; align-items: center; gap: 10px; min-height: 30px; }
.imqb-pane-title {
  margin: 0; font-size: 15px; font-weight: 650;
  letter-spacing: -0.015em; color: var(--dsw-alias-label-primary);
}
.imqb-pane-head > :last-child { margin-left: auto; }
.imqb-count {
  flex: none; padding: 2px 9px; border-radius: var(--imqb-radius-pill);
  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 12%, transparent);
}
.imqb-note {
  margin: 0; font-size: 12px; line-height: 1.7;
  color: var(--dsw-alias-label-tertiary);
}
.imqb-note--error { color: var(--dsw-alias-state-error-primary); }

/* ── 骨架屏（加载态）─────────────────────────────────────────────
   结构：.imqb-skeleton > .imqb-skeleton-row × n；动效只做低对比扫光，
   reduced-motion 下退化为静止色块，仍能表达「这里在加载」。 */
.imqb-skeleton { display: flex; flex-direction: column; gap: 10px; padding: 6px 0; }
.imqb-skeleton--card {
  gap: 8px; padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  background: var(--dsw-alias-bg-layer-1);
}
.imqb-skeleton-row {
  height: 14px; border-radius: var(--imqb-radius-xs);
  background-color: color-mix(in srgb, var(--dsw-alias-label-tertiary) 15%, transparent);
  background-image: linear-gradient(90deg, transparent 0%, color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent) 45%, transparent 90%);
  background-size: 220% 100%;
  background-repeat: no-repeat;
  animation: imqb-skeletonShimmer 1.4s var(--imqb-ease) infinite;
}
.imqb-skeleton-row:nth-child(2) { width: 86%; }
.imqb-skeleton-row:nth-child(3) { width: 68%; }
.imqb-skeleton-row:nth-child(4) { width: 78%; }
.imqb-skeleton-row--tall { height: 34px; border-radius: var(--imqb-radius-ctl); }
@keyframes imqb-skeletonShimmer {
  from { background-position: 120% 0; }
  to { background-position: -120% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-skeleton-row { animation: none; background-image: none; }
}

/* ── 数值变化脉冲 ──
   ValuePulse 在值变化时挂类，动画跑完自然结束；reduced-motion 直接不显示。 */
.imqb-value-pulse { animation: imqb-valuePulse .6s var(--imqb-ease-out); border-radius: var(--imqb-radius-xs); }
@keyframes imqb-valuePulse {
  0% { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 26%, transparent); }
  100% { background: transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-value-pulse { animation: none; }
}

/* ── 键值列表 ── */
.imqb-kv {
  display: flex; flex-direction: column;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  background: var(--dsw-alias-bg-layer-1); overflow: hidden;
}
.imqb-kv-row {
  display: flex; align-items: baseline; justify-content: space-between; gap: 20px;
  padding: 13px 18px; font-size: 12.5px;
  transition: background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-kv-row:hover { background: var(--dsw-alias-bg-layer-2); }
.imqb-kv-row + .imqb-kv-row { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.imqb-kv-key {
  flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; color: var(--dsw-alias-label-secondary);
  font-weight: 500; letter-spacing: 0.01em;
}
.imqb-kv-value {
  flex: 1; min-width: 0; text-align: right; overflow-wrap: anywhere;
}
.imqb-kv-value--pill { display: flex; justify-content: flex-end; font-family: inherit; }
.imqb-kv-value--pill .imqb-statusPill { font-family: inherit; }
.imqb-kv-value-old {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; color: var(--dsw-alias-label-primary);
}

/* ── 行卡（模块 / 任务 / 结果）── */
.imqb-list { display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; list-style: none; }
.imqb-row {
  display: flex; align-items: center; gap: 14px;
  padding: 14px 16px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  background: var(--dsw-alias-bg-layer-1);
  transition: border-color var(--imqb-dur) var(--imqb-ease), background var(--imqb-dur) var(--imqb-ease), transform var(--imqb-dur) var(--imqb-ease), box-shadow var(--imqb-dur) var(--imqb-ease);
}
.imqb-row:hover {
  border-color: var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2);
  transform: translateY(-1px);
  box-shadow: 0 6px 18px -10px rgba(0,0,0,.18);
}
.imqb-row:active { transform: translateY(0) scale(.997); transition-duration: .1s; }
.imqb-list > .imqb-row { animation: imqb-rowIn var(--imqb-dur) var(--imqb-ease-out); }
@keyframes imqb-rowIn {
  from { opacity: 0; transform: translateY(3px); }
  to { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-row--stack .imqb-list, .imqb-list > .imqb-row { animation: none; }
  .imqb-row:hover, .imqb-row:active, .imqb-row-inline > button:active { transform: none; }
}
.imqb-row-main { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.imqb-row-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.imqb-row-name {
  font-size: 13px; font-weight: 600; letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary);
}
.imqb-row-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--dsw-alias-label-tertiary);
  padding: 1px 6px; border-radius: var(--imqb-radius-xs);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 9%, transparent);
}
.imqb-row-meta { font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.imqb-row-actions { display: flex; align-items: center; gap: 6px; flex: none; }

/* ── 状态徽章 ── */
.imqb-badge {
  flex: none; padding: 2px 9px; border-radius: var(--imqb-radius-pill);
  font-size: 10.5px; font-weight: 650; line-height: 16px; letter-spacing: 0.01em;
}
.imqb-badge--ok {
  color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
}
.imqb-badge--fail {
  color: var(--dsw-alias-state-error-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
}
.imqb-badge--off {
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 12%, transparent);
.imqb-badge--warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
}

/* ── 诊断列表 ── */
.imqb-diag { display: flex; flex-direction: column; gap: 6px; }
.imqb-diag-title {
  margin: 0 0 2px; font-size: 12px; font-weight: 600;
  letter-spacing: 0.02em; color: var(--dsw-alias-label-secondary);
}
.imqb-diag-row {
  display: flex; align-items: center; gap: 12px;
  padding: 8px 14px; border-radius: var(--imqb-radius-row);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid transparent;
  transition: background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-diag-row:hover { background: var(--dsw-alias-bg-layer-2); }
.imqb-diag-row:active { background: var(--dsw-alias-bg-layer-3); }
.imqb-diag-row code {
  flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; color: var(--dsw-alias-label-secondary);
}
.imqb-diag-row span {
  flex: none; font-size: 10.5px; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
}

/* ── 玩法网格 ──
   卡片本身就是按钮：点一下复制命令（手机端不用手打斜杠）。
   统一版式：顶行 = 命令 + 分类标签；第二行 = 说明；底部 = 复制提示。 */
.imqb-play { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
.imqb-play-item {
  display: flex; flex-direction: column; gap: 6px; text-align: left;
  padding: 13px 15px 11px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card);
  background: var(--dsw-alias-bg-layer-1);
  color: inherit; font: inherit; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform var(--imqb-dur) var(--imqb-ease), border-color var(--imqb-dur) var(--imqb-ease), box-shadow var(--imqb-dur) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-play-item:hover { border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.imqb-play-item:active { transform: translateY(0) scale(var(--imqb-press, .97)); transition-duration: var(--imqb-dur-fast); }
.imqb-play-item:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.imqb-play-item--copied { border-color: var(--dsw-alias-state-success-primary); }
.imqb-play-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
.imqb-play-cmd {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px; font-weight: 650; color: var(--dsw-alias-label-primary);
}
.imqb-play-tag {
  flex: none; margin-left: auto; padding: 1px 7px; border-radius: var(--imqb-radius-pill);
  font-size: 10px; font-weight: 600; line-height: 1.6;
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 12%, transparent);
}
.imqb-play-desc { font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); }
.imqb-play-copy { margin-top: 2px; font-size: 10.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); opacity: .75; }
.imqb-play-item--copied .imqb-play-copy { color: var(--dsw-alias-state-success-primary); opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  .imqb-play-item:hover, .imqb-play-item:active { transform: none; }
}

/* ── 消息条 ── */
.imqb-mgmt-msg {
  margin: 0; padding: 11px 15px; border-radius: var(--imqb-radius-row);
  font-size: 12px; line-height: 1.65; overflow-wrap: anywhere;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2);
  border-left: 2.5px solid var(--dsw-alias-label-tertiary);
}

/* ── 连接卡（BoundView 改造用）── */
.imqb-conn-card {
  display: flex; flex-direction: column; gap: 12px;
  padding: 18px; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--imqb-radius-card); background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 12px 32px -20px rgba(0,0,0,.18);
}
.imqb-conn-main { display: flex; align-items: center; gap: 16px; }
.imqb-conn-icon {
  flex: none; display: flex; align-items: center; justify-content: center;
  width: 44px; height: 44px; border-radius: var(--imqb-radius-row);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  color: var(--dsw-alias-label-primary);
}
.imqb-conn-info { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.imqb-conn-titleRow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.imqb-conn-title { font-size: 15px; font-weight: 650; letter-spacing: -0.015em; }
.imqb-conn-meta { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.imqb-conn-meta code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; color: var(--dsw-alias-label-secondary);
  padding: 1px 7px; border-radius: var(--imqb-radius-xs);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 10%, transparent);
}
.imqb-conn-ver { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.imqb-conn-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

/* 状态胶囊 */
.imqb-connPill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 3px 11px; border-radius: var(--imqb-radius-pill);
  font-size: 11.5px; font-weight: 600; line-height: 17px;
}
.imqb-connPill-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.imqb-connPill-detail { font-weight: 400; opacity: .75; font-variant-numeric: tabular-nums; }
.imqb-connPill--connected { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
.imqb-connPill--connected .imqb-connPill-dot { background: var(--dsw-alias-state-success-primary); }
.imqb-connPill--connecting { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
.imqb-connPill--connecting .imqb-connPill-dot { background: var(--dsw-alias-state-warn-primary); animation: imqb-dotPulse 1.4s var(--imqb-ease) infinite; }
.imqb-connPill--disconnected { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent); }
.imqb-connPill--disconnected .imqb-connPill-dot { background: var(--dsw-alias-state-error-primary); }
@keyframes imqb-dotPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: .35; transform: scale(.7); }
}
@media (prefers-reduced-motion: reduce) {
  .imqb-connPill--connecting .imqb-connPill-dot { animation: none; }
}

/* ── 窄屏 ── */
@media (max-width: 520px) {
  .imqb-kv-row { flex-direction: column; gap: 4px; }
  .imqb-kv-value { text-align: left; }
  .imqb-play { grid-template-columns: 1fr; }
  .imqb-row { flex-wrap: wrap; }
  .imqb-row-actions { width: 100%; justify-content: flex-end; }
}

/* ── 兼容：官方 BoundView / UnboundView 用的类 ── */
.imqb-status { display: flex; flex-direction: column; font-size: 13px; color: var(--dsw-alias-label-primary); }
.imqb-account {
  display: flex; align-items: center; flex-wrap: wrap; column-gap: 24px;
  padding: 18px; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--imqb-radius-card); background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 1px 2px rgba(0,0,0,.03), 0 12px 32px -20px rgba(0,0,0,.18);
}
.imqb-account > .imqb-status-row { flex: 1 1 240px; min-width: 0; }
.imqb-account > .imqb-status-actions { padding: 12px 0 0; flex-wrap: wrap; }
.imqb-status-row { display: flex; align-items: center; gap: 14px; padding: 4px 0 12px; }
.imqb-status-icon { font-size: 24px; line-height: 1; flex: none; }
.imqb-status-meta { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1; }
.imqb-status-title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.015em; line-height: 1.4; }
.imqb-status-heading { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; min-width: 0; }
.imqb-status-sub { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.imqb-status-actions { display: flex; align-items: center; gap: 8px; padding: 8px 0 2px; }
.imqb-version-row {
  flex: 1 1 100%; margin: 0; padding-bottom: 10px; text-align: right;
  font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
.imqb-qqicon { flex: none; display: block; border-radius: var(--imqb-radius-ctl); }
.imqb-conn {
  flex: none; display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 10px; border-radius: var(--imqb-radius-pill);
  font-size: 11.5px; font-weight: 600; line-height: 17px; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2);
}
.imqb-conn-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.imqb-conn--connected { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
.imqb-conn--connected .imqb-conn-dot { background: var(--dsw-alias-state-success-primary); }
.imqb-conn--connecting { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
.imqb-conn--connecting .imqb-conn-dot { background: var(--dsw-alias-state-warn-primary); animation: imqb-dotPulse 1.4s var(--imqb-ease) infinite; }
.imqb-conn--disconnected { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent); }
.imqb-conn--disconnected .imqb-conn-dot { background: var(--dsw-alias-state-error-primary); }
.imqb-conn-detail { color: var(--dsw-alias-label-tertiary); font-weight: 400; opacity: .8; }
.imqb-conn-reason { color: var(--dsw-alias-state-warn-primary); overflow-wrap: anywhere; }
.imqb-conn-reason--disconnected { color: var(--dsw-alias-state-error-primary); }
/* .imqb-official-inline 保留为兼容别名；统一走 .imqb-stack */

/* ── 补充：检测抓出来的裸类 ── */
/* .imqb-mgmt 保留为兼容别名；统一走 .imqb-stack */
.imqb-mgmt-head { display: flex; align-items: center; gap: 10px; min-height: 30px; }
.imqb-mgmt-head > :last-child { margin-left: auto; }
.imqb-mgmt-title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.015em; }
.imqb-mgmt-count {
  flex: none; padding: 2px 9px; border-radius: var(--imqb-radius-pill);
  font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-tertiary);
  background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 12%, transparent);
}
.imqb-mgmt-desc { margin: 0; font-size: 12px; line-height: 1.7; color: var(--dsw-alias-label-tertiary); }
.imqb-mgmt-empty { margin: 0; padding: 24px 0; text-align: center; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.imqb-conn-word { font-weight: 600; }

/* ── reduced-motion 总兜底（必须放本表最后：同特异性下后者胜，
      否则前面的局部兜底会被靠后的 animation 声明覆盖）──
   系统开了「减少动态效果」时：循环动画全停、位移/缩放归零，
   只保留颜色过渡（不引起前庭不适）。 */
@media (prefers-reduced-motion: reduce) {
  .imqb-pane,
  .imqb-pane-wrap--active,
  .imqb-list > .imqb-row,
  .imqb-row--stack .imqb-list,
  .imqb-edit,
  .imqb-conn--connecting .imqb-conn-dot,
  .imqb-connPill--connecting .imqb-connPill-dot,
  .imqb-installModal,
  .imqb-pairModal,
  .imqb-credentialsModal,
  .imqb-combo-panel,
  .imqb-skeleton-row,
  .imqb-value-pulse {
    animation: none !important;
  }
  .imqb-skeleton-row { background-image: none; }
  .imqb-installModal, .imqb-pairModal, .imqb-credentialsModal { will-change: auto; }
  .imqb-row:hover, .imqb-row:active,
  .imqb-row-inline > button:active,
  .imqb-tabBtn:active,
  .imqb-tap:active,
  .imqb-play-item:hover, .imqb-play-item:active {
    transform: none;
  }
}

/* ── 新手指引（首次进入自动弹一次；右上角「使用引导」可重看） ── */
.imqb-guideLink {
  margin-left: auto; padding: 4px 10px;
  border: .5px solid var(--imqb-line, var(--dsw-alias-border-l2));
  border-radius: var(--imqb-radius-pill); background: transparent;
  color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11.5px; font-weight: 500;
  cursor: pointer; transition: color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease);
  -webkit-tap-highlight-color: transparent;
}
.imqb-guideLink:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border-color: transparent; }
.imqb-guideLink:active { transform: scale(var(--imqb-press, .97)); }
.imqb-guideLink:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }

.imqb-guideOverlay {
  position: fixed; inset: 0; z-index: 80;
  display: flex; align-items: center; justify-content: center;
  padding: 20px; background: color-mix(in srgb, #000 42%, transparent);
  backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
}
.imqb-guideCard {
  width: min(440px, 100%); max-height: 100%; overflow: auto;
  display: flex; flex-direction: column; gap: 10px;
  padding: 18px 18px 14px;
  border-radius: var(--imqb-radius-card);
  border: .5px solid var(--imqb-line, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--imqb-shadow-2, 0 4px 14px rgba(0,0,0,.07));
  animation: imqb-modalIn var(--imqb-dur-slow) var(--imqb-ease-out);
}
.imqb-guideHead { display: flex; align-items: center; gap: 10px; }
.imqb-guideStepNo { font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); letter-spacing: .02em; }
.imqb-guideSkip { margin-left: auto; padding: 2px 8px; border: 0; border-radius: var(--imqb-radius-xs); background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11.5px; cursor: pointer; }
.imqb-guideSkip:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.imqb-guideTitle { margin: 2px 0 0; font-size: 16px; font-weight: 650; letter-spacing: -.015em; color: var(--dsw-alias-label-primary); }
.imqb-guideBody { margin: 0; font-size: 13px; line-height: 1.7; color: var(--dsw-alias-label-secondary); }
.imqb-guideHint { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); padding-left: 9px; border-left: 2px solid var(--imqb-line, var(--dsw-alias-border-l2)); }
.imqb-guideDots { display: flex; align-items: center; gap: 6px; padding: 2px 0; }
.imqb-guideDot { width: 6px; height: 6px; border-radius: var(--imqb-radius-pill); background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 35%, transparent); transition: width var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease); }
.imqb-guideDot--active { width: 16px; background: var(--dsw-alias-label-secondary); }
.imqb-guideActions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 4px; }

/* ── 面板顶部提示条（未绑定等状态） ── */
.imqb-notice {
  display: flex; align-items: center; gap: 10px;
  padding: 9px 12px; margin: 0 0 10px;
  border-radius: var(--imqb-radius-card);
  border: .5px solid var(--imqb-line, var(--dsw-alias-border-l2));
  background: var(--dsw-alias-bg-layer-2);
}
.imqb-notice--warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-secondary)) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, var(--dsw-alias-label-secondary)) 8%, var(--dsw-alias-bg-layer-1)); }
.imqb-notice-text { flex: 1 1 auto; min-width: 0; font-size: 12.5px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
@media (max-width: 480px) {
  .imqb-guideCard { padding: 16px 14px 12px; }
  .imqb-notice { flex-wrap: wrap; }
  .imqb-notice-text { flex-basis: 100%; }
}

/* ══════════ 多平台 / 公共配置（2026-12 重做） ══════════ */
.imqb-console { width: 100%; max-width: 1120px; margin: 0 auto; }
.imqb-tabbar { flex-wrap: wrap; row-gap: 6px; }
.imqb-platformPage { gap: 14px; }
.imqb-platformHero {
  display: flex; align-items: center; justify-content: space-between; gap: 14px;
  padding: 18px; border: 1px solid color-mix(in srgb, var(--dsw-alias-label-tertiary) 22%, var(--dsw-alias-border-l2));
  border-radius: var(--imqb-radius-card);
  background: var(--dsw-alias-bg-layer-2);
}
.imqb-platformHero-main { display: flex; align-items: center; gap: 12px; min-width: 0; }
.imqb-platformIcon {
  flex: none; width: 46px; height: 46px; border-radius: var(--imqb-radius-card);
  display: grid; place-items: center; font-size: 13px; font-weight: 800; letter-spacing: -.03em;
  color: var(--dsw-alias-label-on-color, #fff); background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)); box-shadow: none;
}
.imqb-platformTitle { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 17px; font-weight: 680; color: var(--dsw-alias-label-primary); letter-spacing: -.015em; }
.imqb-platformSub { margin: 4px 0 0; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); }
.imqb-platformHero-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; flex: none; }
.imqb-statusPill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: var(--imqb-radius-pill); font-size: 11px; font-weight: 600; line-height: 1.5; border: 1px solid transparent; }
.imqb-statusPill::before { content: ""; width: 6px; height: 6px; border-radius: var(--imqb-radius-pill); background: currentColor; }
.imqb-statusPill-- { color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-3); border-color: var(--dsw-alias-border-l2); }
.imqb-statusPill--ok { color: var(--dsw-alias-state-success-primary, #178a53); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 28%, transparent); }
.imqb-statusPill--warn { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #9a6a00)); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e8a500) 13%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e8a500) 30%, transparent); }
.imqb-statusPill--fail { color: var(--dsw-alias-state-error-primary, #b23b3b); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e05252) 12%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e05252) 28%, transparent); }
.imqb-statusPill--off { color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-3); border-color: var(--dsw-alias-border-l2); }
.imqb-platformGrid { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 12px; align-items: start; }
.imqb-platformCard { min-width: 0; padding: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-card); background: var(--dsw-alias-bg-layer-2); }
.imqb-platformCard .imqb-pane-title { margin: 0 0 10px; }
.imqb-capGrid { display: flex; flex-wrap: wrap; gap: 6px; }
.imqb-capTag { padding: 4px 9px; border-radius: var(--imqb-radius-pill); font-size: 11.5px; line-height: 1.4; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2); }
.imqb-cfgChips { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0 4px; max-width: 100%; }
.imqb-cfgChip { padding: 6px 12px; border-radius: var(--imqb-radius-pill); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; transition: background var(--imqb-dur-fast) var(--imqb-ease), color var(--imqb-dur-fast) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease); }
.imqb-cfgChip:hover { background: var(--dsw-alias-bg-layer-3); }
.imqb-cfgChip--active { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-3); font-weight: 600; }
@media (min-width: 1100px) {
  .imqb-platformGrid { grid-template-columns: minmax(0, 1.15fr) minmax(0, .85fr); }
}

/* ══════════ OneBot 一键接入向导 ══════════ */
.imqb-obPresets { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 12px; }
.imqb-obPresetInfo {
  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px;
  border-radius: var(--imqb-radius-row); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-3);
}
.imqb-obPresetInfo strong { font-size: 12.5px; color: var(--dsw-alias-label-primary); }
.imqb-obPresetMeta { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); }
.imqb-obLink { color: var(--dsw-alias-label-primary); text-decoration: underline; text-underline-offset: 2px; word-break: break-all; font-size: 11.5px; }
.imqb-obRemote { gap: 6px; padding-top: 4px; }
.imqb-obActions { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0 4px; }
.imqb-obScan { display: flex; flex-direction: column; gap: 8px; margin: 10px 0 0; }
.imqb-obScanRow {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 12px; border-radius: var(--imqb-radius-row);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
}
.imqb-obToken {
  display: flex; flex-direction: column; gap: 6px; margin: 12px 0 0; padding: 12px;
  border-radius: var(--imqb-radius-row);
  border: 1px dashed color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-border-l2)) 34%, var(--dsw-alias-border-l2));
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-border-l2)) 8%, var(--dsw-alias-bg-layer-2));
}
.imqb-obTokenValue { word-break: break-all; user-select: all; color: var(--dsw-alias-label-primary); }
.imqb-obAdvanced { margin-top: 10px; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.imqb-obAdvanced summary { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.imqb-obAdvanced[open] summary { margin-bottom: 4px; }
@media (max-width: 700px) {
  .imqb-obScanRow { flex-direction: column; align-items: stretch; }
}

/* ══════════ OneBot 接入引导 / 探活 ══════════ */
.imqb-obGuide { padding: 16px; }
.imqb-obSteps { display: flex; flex-direction: column; gap: 10px; margin: 12px 0; padding: 0; list-style: none; }
.imqb-obStep { display: flex; gap: 10px; align-items: flex-start; }
.imqb-obStepNo {
  flex: none; width: 22px; height: 22px; border-radius: var(--imqb-radius-pill);
  display: grid; place-items: center; font-size: 11px; font-weight: 700; color: var(--dsw-alias-label-on-color, #fff);
  background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff));
}
.imqb-obStepBody { display: flex; flex-direction: column; gap: 2px; min-width: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); }
.imqb-obStepBody strong { font-size: 12.5px; color: var(--dsw-alias-label-primary); font-weight: 650; }
.imqb-obSnippet {
  display: flex; flex-direction: column; gap: 4px; margin: 10px 0 0; padding: 12px;
  border-radius: var(--imqb-radius-row); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-3); overflow-x: auto;
}
.imqb-obSnippet--inline { margin: 8px 0 0; }
.imqb-obCodeLine {
  display: block; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px; line-height: 1.7; color: var(--dsw-alias-label-secondary); white-space: pre;
}
.imqb-obTest { padding: 10px 12px; border-radius: var(--imqb-radius-row); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.imqb-obTest--ok { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 34%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 8%, var(--dsw-alias-bg-layer-2)); }
.imqb-obTest--fail { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e05c5c) 34%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e05c5c) 8%, var(--dsw-alias-bg-layer-2)); }
.imqb-obRaw { margin: 10px 0 0; }
.imqb-obRaw summary { cursor: pointer; font-size: 11.5px; color: var(--dsw-alias-label-tertiary); }
.imqb-obEventsTitle { margin-top: 14px; }
@media (max-width: 700px) {
  .imqb-obStepBody { font-size: 11.5px; }
  .imqb-obSnippet { padding: 10px; }
}

/* ══════════ 总览 · 平台接入条 ══════════ */
.imqb-overviewPlatforms { padding: 14px; }
.imqb-ovPlatforms { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 10px; }
.imqb-ovPlatform { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 10px 12px; border-radius: var(--imqb-radius-row); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-3); cursor: pointer; font: inherit; text-align: left; }
.imqb-ovPlatform:hover { border-color: color-mix(in srgb, var(--dsw-alias-label-tertiary) 30%, var(--dsw-alias-border-l2)); }
.imqb-ovPlatformName { font-size: 13px; font-weight: 650; color: var(--dsw-alias-label-primary); }
.imqb-ovPlatformMeta { flex: 1 1 100%; font-size: 11px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 700px) { .imqb-ovPlatforms { grid-template-columns: 1fr; } }

/* ══════════ 大模块首页（一级入口） + 平台工作区（二级/三级 tab） ══════════ */
.imqb-home { display: flex; flex-direction: column; gap: 16px; padding: 4px 0 8px; }
.imqb-homeHead { display: flex; flex-direction: column; gap: 4px; }
.imqb-homeTitle { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: -.02em; color: var(--dsw-alias-label-primary); }
.imqb-homeSub { margin: 0; font-size: 12.5px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); }
.imqb-moduleGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.imqb-moduleCard {
  display: flex; align-items: flex-start; gap: 12px; min-width: 0;
  padding: 16px; text-align: left; font: inherit; cursor: pointer;
  border-radius: var(--imqb-radius-card); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.imqb-moduleCard:hover { background: var(--dsw-alias-bg-layer-3); border-color: var(--dsw-alias-border-l1); }
.imqb-moduleCard:focus-visible { outline: 2px solid var(--dsw-alias-label-secondary); outline-offset: 2px; }
.imqb-moduleCard-- { background: var(--dsw-alias-bg-layer-2); }
.imqb-moduleCard--blue { background: var(--dsw-alias-bg-layer-2); }
.imqb-moduleCard--violet { background: var(--dsw-alias-bg-layer-2); }
.imqb-moduleCard--cyan { background: var(--dsw-alias-bg-layer-2); }
.imqb-moduleCard--amber { background: var(--dsw-alias-bg-layer-2); }
.imqb-moduleIcon {
  flex: none; width: 46px; height: 46px; border-radius: var(--imqb-radius-card); display: grid; place-items: center;
  font-size: 20px; color: var(--dsw-alias-label-on-color, #fff); background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)); box-shadow: none;
}
.imqb-moduleBody { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1 1 auto; }
.imqb-moduleTitle { font-size: 16px; font-weight: 680; letter-spacing: -.01em; color: var(--dsw-alias-label-primary); }
.imqb-moduleDesc { font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); }
.imqb-moduleMeta { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.imqb-modulePill { padding: 2px 8px; border-radius: var(--imqb-radius-pill); font-size: 10.5px; font-weight: 600; background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-tertiary); border: 1px solid var(--dsw-alias-border-l2); }
.imqb-modulePill--on { color: var(--dsw-alias-state-success-primary, #178a53); background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 14%, transparent); border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 30%, transparent); }
.imqb-moduleGo { flex: none; align-self: center; font-size: 22px; line-height: 1; color: var(--dsw-alias-label-tertiary); }
.imqb-homeFoot { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 2px; }
.imqb-homeStat { padding: 4px 10px; border-radius: var(--imqb-radius-pill); font-size: 11.5px; color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l2); }
.imqb-homeBack { flex: none; width: 30px; height: 30px; border-radius: var(--imqb-radius-row); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 18px; line-height: 1; cursor: pointer; display: grid; place-items: center; }
.imqb-homeBack:hover { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.imqb-crumb { padding: 3px 9px; border-radius: var(--imqb-radius-pill); font-size: 11.5px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2); }
.imqb-platformHubGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.imqb-platformCardBtn {
  display: flex; align-items: flex-start; gap: 12px; min-width: 0; padding: 15px; text-align: left; font: inherit; cursor: pointer;
  border-radius: var(--imqb-radius-card); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
}
.imqb-platformCardBtn:hover { background: var(--dsw-alias-bg-layer-3); border-color: var(--dsw-alias-border-l1); }
.imqb-platformCardBtn:active { background: var(--dsw-alias-bg-layer-3); }
.imqb-platformCardBtn:focus-visible { outline: 2px solid var(--dsw-alias-label-secondary); outline-offset: 2px; }
.imqb-platformCardBody { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 auto; }
.imqb-platformCardTop { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.imqb-platformCardName { font-size: 15px; font-weight: 680; color: var(--dsw-alias-label-primary); }
.imqb-platformCardDesc { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.imqb-platformCardMeta { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.imqb-platformCardGo { flex: none; align-self: center; font-size: 22px; color: var(--dsw-alias-label-tertiary); }
.imqb-platformTabs { margin-top: 2px; }
.imqb-platLog { display: flex; flex-direction: column; gap: 6px; }
.imqb-platLogRow { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; padding: 6px 8px; border-radius: var(--imqb-radius-xs); background: var(--dsw-alias-bg-layer-3); font-size: 11.5px; }
.imqb-platLogRow code { color: var(--dsw-alias-label-primary); font-weight: 600; }
.imqb-platLogRow span { color: var(--dsw-alias-label-tertiary); }
.imqb-platLogJson { flex: 1 1 100%; word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
@media (max-width: 700px) {
  .imqb-moduleGrid, .imqb-platformHubGrid { grid-template-columns: 1fr; gap: 10px; }
  .imqb-moduleCard { padding: 13px; }
  .imqb-moduleCard:hover, .imqb-platformCardBtn:hover { transform: none; }
  .imqb-homeTitle { font-size: 18px; }
  .imqb-moduleIcon { width: 40px; height: 40px; font-size: 18px; }
}
@media (min-width: 1100px) {
  .imqb-moduleGrid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .imqb-moduleCard { flex-direction: column; }
}

@media (max-width: 700px) {
  .imqb-platformHero { flex-direction: column; align-items: stretch; padding: 14px; }
  .imqb-platformHero-actions { width: 100%; }
  .imqb-platformHero-actions > * { flex: 1; }
  .imqb-platformGrid { grid-template-columns: 1fr; }
  .imqb-platformCard { padding: 13px; }
  .imqb-platformTitle { font-size: 16px; }
  .imqb-cfgChips { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 6px; -webkit-overflow-scrolling: touch; }
  .imqb-cfgChip { flex: none; }
}
`;
		const PAIRING_CSS = `
.imqb-pair { min-width: 0; container-type: inline-size; display: grid; gap: 10px; margin: 4px 0 16px; padding: 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-ctl); color: var(--dsw-alias-label-primary); }
.imqb-pairHeader, .imqb-pairToolbar, .imqb-pairMemberActions, .imqb-pairMemberEdit { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.imqb-pairHeader { gap: 12px; }
.imqb-pairTitle { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-size: 13px; }
.imqb-pairCount, .imqb-pairHint, .imqb-pairMemberMeta { font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.imqb-pairToolbar { margin-left: auto; }
.imqb-pairHint { margin: 0; overflow-wrap: anywhere; }
.imqb-pairHint[role="status"] { white-space: pre-line; }
.imqb-pairError { margin: 0; color: var(--dsw-alias-state-error-primary); }
.imqb-pairMembers { list-style: none; padding: 0; margin: 0; }
.imqb-pairMember { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 12px 0 2px; border-top: 1px solid var(--dsw-alias-border-l2); }
.imqb-pairMember + .imqb-pairMember { margin-top: 10px; }
.imqb-pairMemberMain { min-width: 0; display: grid; gap: 4px; }
.imqb-pairMemberName { font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
.imqb-pairIdentity { display: flex; align-items: center; gap: 6px; min-width: 0; }
.imqb-pairMemberOpenId { min-width: 0; font-family: var(--dsw-font-mono, ui-monospace, monospace); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; user-select: text; }
.imqb-pairCopy { flex: none; }
.imqb-pairMemberEdit { justify-content: flex-end; max-width: 280px; }
.imqb-pairMemberEdit > :first-child { flex: 1 1 120px; min-width: 0; }
.imqb-pairDialog { display: grid; gap: 12px; color: var(--dsw-alias-label-primary); }
.imqb-pairSectionTitle { margin: 0; font-size: 13px; font-weight: 600; }
.imqb-pairSteps { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.8; color: var(--dsw-alias-label-secondary); }
.imqb-pairExample { margin: 0; padding: 8px 10px; border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-2); white-space: pre-wrap; font-size: 12px; }
.imqb-pairTextarea { box-sizing: border-box; width: 100%; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-3); font: inherit; color: var(--dsw-alias-label-primary); line-height: 1.5; resize: vertical; }
.imqb-pairTextarea:focus-visible { outline: 2px solid var(--dsw-focus-ring-color); outline-offset: 2px; }
.imqb-pairModal { width: min(560px, calc(100vw - 32px)); max-height: 100%; overflow: auto; }
.imqb-pairManual { display: grid; gap: 10px; padding: 8px 0; }
.imqb-pairResults { display: grid; gap: 10px; padding-top: 12px; border-top: 1px solid var(--dsw-alias-border-l2); }
.imqb-pairResultList { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow-y: auto; }
.imqb-pairResult { display: grid; gap: 4px; padding: 10px 0; }
.imqb-pairResult + .imqb-pairResult { border-top: 1px solid var(--dsw-alias-border-l2); }
.imqb-pairResultTitle, .imqb-pairFooter { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.imqb-pairResultState { display: inline-flex; flex: none; align-items: center; gap: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.imqb-pairFooter { flex-wrap: wrap; }
.imqb-pairCodeCard { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 12px; border-radius: var(--imqb-radius-ctl); background: var(--dsw-alias-bg-layer-2); }
.imqb-pairCodeMain, .imqb-pairCodeActions { display: flex; align-items: center; gap: 8px; }
.imqb-pairCodeValue { font-size: 24px; letter-spacing: 4px; font-weight: 600; }
.imqb-pairCodeMeta { font-size: 12px; color: var(--dsw-alias-label-secondary); }
@container (max-width: 480px) {
  .imqb-pairHeader { flex-direction: column; align-items: stretch; gap: 8px; }
  .imqb-pairToolbar { margin-left: 0; }
  .imqb-pairMember { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .imqb-pairMemberActions, .imqb-pairMemberEdit { justify-content: flex-end; margin-left: auto; }
}
/* ── 面板视觉：区块卡片化 ── */
.imqb-section {
  display: block; width: 100%; box-sizing: border-box;
  padding: 12px 14px; margin-bottom: 10px; text-align: left;
  border-radius: var(--imqb-radius-ctl);
  background: var(--dsw-alias-bg-secondary, rgba(255,255,255,.03));
  border: 1px solid var(--dsw-alias-line-secondary, rgba(255,255,255,.08));
}
.imqb-section > h4 {
  margin: 0 0 8px; font-size: 13px; font-weight: 600;
  color: var(--dsw-alias-label-primary);
  letter-spacing: .01em;
}
.imqb-section .imqb-status-row { padding: 3px 0; }
/* 可点条目：悬停反馈，明确"这里能点" */
.imqb-section button:hover:not(:disabled) {
  background: rgba(127, 168, 255, .12) !important;
  border-color: rgba(127, 168, 255, .45) !important;
}
.imqb-section button:disabled { opacity: .5; cursor: default; }
/* 空状态：不占高度但明确告知 */
.imqb-empty {
  padding: 18px 8px; text-align: center;
  font-size: 12px; line-height: 1.6;
  color: var(--dsw-alias-label-tertiary);
}
/* 数据条目计数：右对齐的次要信息 */
.imqb-count { font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
/* 记忆面板的类别网格：安卓窄屏单列，宽屏两列 */
.imqb-kindGrid {
  display: grid; gap: 6px;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
}
@media (max-width: 520px) {
  .imqb-kindGrid { grid-template-columns: minmax(0, 1fr); }
}
`;
		/**
		* 面板样式全局安装（apply 时调用一次）：插件详情按钮等面板外渲染的元素
		* 也需要可见；引用计数，插件卸载时随 effect 清理。
		*/
		function installBindPanelStyles() {
			return installStyles("im-qqbot-bind-panel-styles", BIND_PANEL_CSS);
		}
		function useBindPanelStyles() {
			(0, react.useEffect)(() => installBindPanelStyles(), []);
		}
		function useConfigPanelStyles() {
			(0, react.useEffect)(() => installStyles("im-qqbot-config-panel-styles", CONFIG_PANEL_CSS), []);
		}
		function usePairingStyles() {
			(0, react.useEffect)(() => installStyles("im-qqbot-pairing-styles", PAIRING_CSS), []);
		}
		/**
		* 新外壳（方案 B）样式：bpx- 命名空间，只服务 5 域导航与新组件。
		* 旧页面仍用 imqb-，迁移完一页删一页，避免大爆炸式替换。
		*/
		const BNN_SHELL_CSS = `
.bpx-console {
  overflow-x: clip; box-sizing: border-box;
  --bpx-r-sm: var(--imqb-radius-xs); --bpx-r-md: var(--imqb-radius-card); --bpx-r-pill: var(--imqb-radius-pill);
  --bpx-sp-1: 4px; --bpx-sp-2: 8px; --bpx-sp-3: 12px; --bpx-sp-4: 16px; --bpx-sp-5: 24px;
  display: flex; flex-direction: column; width: 100%; max-width: 1080px; margin: 0 auto;
  padding: 0 2px;
}
.bpx-topbar {
  position: static; border-radius: var(--imqb-radius-card);
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; min-width: 0;
  padding: 8px 10px; margin-bottom: 8px;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 86%, transparent);
  backdrop-filter: saturate(180%) blur(14px);
  -webkit-backdrop-filter: saturate(180%) blur(14px);
}
.bpx-brandMark {
  flex: none; width: 30px; height: 30px; border-radius: var(--bpx-r-sm);
  display: grid; place-items: center;
  font-size: 15px; font-weight: 750; letter-spacing: -.04em;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-3);
  box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2);
}
.bpx-brandText { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.bpx-brandName { font-size: 14.5px; font-weight: 680; letter-spacing: -.02em; color: var(--dsw-alias-label-primary); line-height: 1.2; }
.bpx-brandPath { font-size: 11px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bpx-topSpacer { flex: 1 1 0; min-width: 4px; }
.bpx-statusPill {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 5px 10px; border-radius: var(--bpx-r-pill);
  font-size: 11.5px; font-weight: 580; white-space: nowrap;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-2);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.bpx-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); flex: none; }
.bpx-dot--on { background: var(--dsw-alias-state-success-primary, #3ba55d); }
.bpx-dot--wait { background: var(--dsw-alias-state-warn-primary, #d9a441); }
.bpx-topBtn {
  flex: none; min-height: 30px; padding: 5px 10px; border: 0; border-radius: var(--bpx-r-sm);
  background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; cursor: pointer;
}
.bpx-topBtn:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.bpx-topBtn:active { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.bpx-topBtn:focus-visible, .bpx-railDomain:focus-visible, .bpx-railPage:focus-visible, .bpx-pageChip:focus-visible, .bpx-bottomBtn:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.bpx-shell { display: grid; grid-template-columns: 208px minmax(0, 1fr); gap: 20px; align-items: start; }
.bpx-rail {
  position: sticky; top: 58px; align-self: start;
  display: flex; flex-direction: column; gap: 2px;
  max-height: calc(100vh - 84px); overflow-y: auto; padding: 2px 0 16px;
}
.bpx-railDomain {
  display: flex; align-items: baseline; gap: 6px;
  padding: 9px 10px; border: 0; border-radius: var(--bpx-r-sm);
  background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 13px; font-weight: 600; text-align: left; cursor: pointer;
}
.bpx-railDomain:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.bpx-railDomain:active { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.bpx-railDomain--active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); }
.bpx-railDesc { font-size: 11px; font-weight: 400; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bpx-railPages { display: flex; flex-direction: column; gap: 1px; padding: 2px 0 8px 10px; border-left: 1px solid var(--dsw-alias-border-l2); margin-left: 14px; }
.bpx-railPage {
  padding: 6px 9px; border: 0; border-radius: var(--bpx-r-sm); text-align: left;
  background: transparent; color: var(--dsw-alias-label-tertiary);
  font: inherit; font-size: 12px; cursor: pointer; line-height: 1.4; overflow-wrap: anywhere;
}
.bpx-railPage:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.bpx-railPage:active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); }
.bpx-railPage--active { color: var(--dsw-alias-label-primary); font-weight: 600; background: var(--dsw-alias-bg-layer-2); }
.bpx-main { min-width: 0; padding-bottom: 92px; }
.bpx-main .imqb-panes { padding-bottom: 96px; }
.bpx-main .imqb-tabbar { position: static; }
.bpx-main .imqb-pane-title { font-size: 16px; letter-spacing: -.02em; }
.bpx-main .imqb-stack { gap: 14px; }
.bpx-main .imqb-pane-desc { max-width: 72ch; }
@media (max-width: 880px) {
  .bpx-console .imqb-cfg-actionbar { bottom: calc(74px + env(safe-area-inset-bottom)); z-index: 50; }
}
.bpx-pageChips { display: none; flex-wrap: wrap; gap: 6px; overflow: visible; padding: 2px 0 10px; }
.bpx-pageChips::-webkit-scrollbar { display: none; }
.bpx-pageChip {
  flex: none; padding: 7px 12px; border: 0; border-radius: var(--bpx-r-pill);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; white-space: nowrap; cursor: pointer;
}
.bpx-pageChip--active { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font-weight: 600; box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2); }
.bpx-pageChip:active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); }
.bpx-bottom { display: none; }
.bpx-banner {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px; margin: 0 0 12px;
  border-radius: var(--bpx-r-md);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a441) 9%, var(--dsw-alias-bg-layer-2));
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a441) 28%, transparent);
  font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary);
}
.bpx-bannerText { flex: 1 1 auto; min-width: 0; }
.bpx-cfgRow { display: flex; flex-direction: column; gap: 6px; padding: 10px 2px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.bpx-cfgRow--dirty { padding-left: 8px; border-left: 2px solid var(--dsw-alias-label-secondary); background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 62%, transparent); }
.bpx-cfgControl { display: flex; align-items: center; gap: 8px; min-width: 0; }
.bpx-cfgControl > * { max-width: 100%; }
.bpx-cfgPick { display: flex; flex-direction: column; gap: 4px; width: 100%; }
.bpx-cfgSelect { width: 100%; min-height: 40px; padding: 8px 34px 8px 10px; border-radius: var(--imqb-radius-ctl); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.4; appearance: auto; -webkit-appearance: menulist; box-sizing: border-box; }
.bpx-cfgSelect:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-label-tertiary)); outline-offset: 2px; }
.bpx-cfgPickHint { font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.bpx-cfgPickHint--error { color: var(--dsw-alias-state-error-primary, #e5484d); }
.bpx-cfgTextarea { width: 100%; min-height: 54px; resize: vertical; box-sizing: border-box; padding: 7px 9px; border-radius: var(--bpx-r-sm); border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 1.5; }
.bpx-cfgToggles { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 4px; min-width: 0; max-width: 100%; }
.bpx-cfgBar { position: fixed; left: 50%; transform: translateX(-50%); bottom: 18px; z-index: 50; width: min(1040px, calc(100vw - 36px)); box-sizing: border-box; display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: var(--imqb-radius-card); background: color-mix(in srgb, var(--dsw-alias-bg-layer-2) 94%, transparent); border: 0.5px solid var(--dsw-alias-border-l2); box-shadow: var(--imqb-shadow-2); backdrop-filter: saturate(180%) blur(12px); -webkit-backdrop-filter: saturate(180%) blur(12px); }
.bpx-cfgBarText { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--dsw-alias-label-secondary); }
/* 手机：保存栏抬到底部 Tab 之上（这一条必须在 .bpx-cfgBar 基础规则之后，否则被 bottom:18px 覆盖） */
@media (max-width: 880px) {
  .bpx-cfgBar { bottom: calc(74px + env(safe-area-inset-bottom)); }
}
@media (max-width: 420px) {
  .bpx-cfgBar { left: 10px; right: 10px; transform: none; width: auto; padding: 8px 10px; gap: 6px; }
}
.bpx-cfgJump { border: 0; background: transparent; padding: 2px 6px; border-radius: var(--imqb-radius-xs); color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 11px; text-decoration: underline; cursor: pointer; }
.bpx-cfgJump:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.bpx-cfgToggle { display: inline-flex; align-items: center; gap: 5px; flex: none; font-size: 12px; color: var(--dsw-alias-label-secondary); cursor: pointer; user-select: none; }
.bpx-cfgToggle input { accent-color: var(--dsw-alias-label-secondary); }
.bpx-cfgToggle--advanced { color: var(--dsw-alias-state-warn-label, var(--dsw-alias-state-warn-primary, #b7791f)); }
.bpx-cfgToggle--advanced input { accent-color: var(--dsw-alias-state-warn-primary, #d9a441); }
.bpx-cfgToggle--danger { color: var(--dsw-alias-state-error-primary, #e5484d); }
.bpx-cfgToggle--danger input { accent-color: var(--dsw-alias-state-error-primary, #e5484d); }
.bpx-cfgTier { padding: 1px 7px; border-radius: var(--bpx-r-pill); font-size: 10.5px; font-weight: 600; color: var(--dsw-alias-label-tertiary); background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 12%, transparent); }
.bpx-cfgTier--advanced { color: var(--dsw-alias-state-warn-label, #b7791f); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a441) 16%, transparent); }
.bpx-cfgTier--danger { color: var(--dsw-alias-state-error-primary, #e5484d); background: color-mix(in srgb, var(--dsw-alias-state-error-primary, #e5484d) 16%, transparent); }
.bpx-cfgMain { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.bpx-cfgTitle { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; font-size: 13px; font-weight: 620; min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.bpx-cfgDesc { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.bpx-cfgMeta { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; max-width: 42%; }
.bpx-cfgValue { font-size: 11.5px; line-height: 1.4; color: var(--dsw-alias-label-secondary); text-align: right; overflow-wrap: anywhere; }
@media (max-width: 880px) {
  .bpx-shell { display: block; }
  .bpx-rail { display: none; }
  .bpx-pageChips { display: flex; flex-wrap: wrap; overflow: visible; }
  .bpx-main { padding-bottom: 150px; }
  .imqb-pluginPage { padding-bottom: 150px; }
  .bpx-topbar { gap: 8px; padding: 8px 2px; }
  .bpx-brandPath { font-size: 10.5px; }
  .bpx-bottom {
    position: fixed; left: 0; right: 0; bottom: 0; z-index: 35;
    display: grid; grid-template-columns: repeat(5, 1fr);
    gap: 2px; padding: 6px 8px max(6px, env(safe-area-inset-bottom));
    margin: 0; border-radius: 0;
    background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 88%, transparent);
    backdrop-filter: saturate(180%) blur(14px);
    -webkit-backdrop-filter: saturate(180%) blur(14px);
    border-top: 0.5px solid var(--dsw-alias-border-l2);
  }
  .bpx-bottomBtn {
    min-height: 46px; border: 0; border-radius: var(--bpx-r-sm);
    background: transparent; color: var(--dsw-alias-label-tertiary);
    font: inherit; font-size: 12.5px; font-weight: 550; cursor: pointer;
  }
  .bpx-bottomBtn--active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l2); font-weight: 680; }
  .bpx-bottomBtn:active { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); }
  .bpx-statusPill { padding: 4px 8px; font-size: 11px; }
  .bpx-topBtn { padding: 5px 7px; font-size: 11.5px; }
}
@media (max-width: 420px) {
  .bpx-brandPath { display: none; }
  .bpx-topBtn { padding: 5px 5px; font-size: 11px; }
}
@media (prefers-reduced-motion: reduce) {
  .bpx-topbar, .bpx-bottom { backdrop-filter: none; -webkit-backdrop-filter: none; }
}

/* ═══════════════════════════════════════════════════════════
   v4.1 视觉增强：层次 / 动效 / 触感（全部基于 DSH 主题令牌，深浅色自适应）
   ═══════════════════════════════════════════════════════════ */
.imqb-pluginPage {
  overscroll-behavior-y: contain; -webkit-overflow-scrolling: touch;
  background:
    radial-gradient(1100px 420px at 8% -8%, color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 9%, transparent), transparent 62%),
    radial-gradient(900px 380px at 100% 0%, color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 6%, transparent), transparent 60%);
}
.bpx-console { gap: 2px; padding-bottom: 8px; }
.bpx-topbar {
  position: sticky; top: 0; z-index: 32;
  border: .5px solid var(--imqb-line);
  box-shadow: 0 6px 20px -14px color-mix(in srgb, var(--dsw-alias-label-primary) 45%, transparent);
  transition: box-shadow var(--imqb-dur) var(--imqb-ease), background var(--imqb-dur) var(--imqb-ease);
}
.bpx-brandMark {
  background: linear-gradient(145deg, color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 88%, var(--dsw-alias-bg-layer-1)), color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 62%, var(--dsw-alias-bg-layer-3)));
  color: var(--dsw-alias-label-on-color, #fff);
  box-shadow: 0 4px 14px -6px color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 60%, transparent), inset 0 0.5px 0 rgba(255,255,255,.35);
}
.bpx-statusPill { transition: background var(--imqb-dur-fast) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease); }
.bpx-dot--on { box-shadow: 0 0 0 0 color-mix(in srgb, var(--dsw-alias-state-success-primary, #3ba55d) 55%, transparent); animation: bnn-dotPulse 2.2s ease-out infinite; }
@keyframes bnn-dotPulse { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--dsw-alias-state-success-primary, #3ba55d) 55%, transparent); } 70% { box-shadow: 0 0 0 6px transparent; } 100% { box-shadow: 0 0 0 0 transparent; } }
.bpx-topBtn { border-radius: 999px; transition: background var(--imqb-dur-fast) var(--imqb-ease), color var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease); }
.bpx-topBtn:active { transform: scale(.96); }
.bpx-railDomain, .bpx-railPage, .bpx-pageChip, .bpx-bottomBtn, .imqb-tabBtn, .imqb-sectionBtn {
  transition: background var(--imqb-dur-fast) var(--imqb-ease), color var(--imqb-dur-fast) var(--imqb-ease), box-shadow var(--imqb-dur-fast) var(--imqb-ease), transform var(--imqb-dur-fast) var(--imqb-ease);
}
.bpx-railDomain:active, .bpx-railPage:active, .bpx-pageChip:active, .imqb-tabBtn:active, .imqb-sectionBtn:active { transform: scale(.97); }
.bpx-railDomain--active { box-shadow: inset 2px 0 0 var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)), inset 0 0 0 .5px var(--imqb-line); }
.bpx-railPage--active { box-shadow: inset 0 0 0 .5px var(--imqb-line); }
.bpx-pageChip--active, .imqb-tabBtn--active { box-shadow: inset 0 0 0 .5px var(--imqb-line), 0 2px 8px -6px color-mix(in srgb, var(--dsw-alias-label-primary) 50%, transparent); }
.imqb-subtabbar { border: .5px solid var(--imqb-line); }

/* 卡片：层次 + 悬浮抬升 + 按压回弹 */
.imqb-block, .bpx-cfgRow, .imqb-mod-card, .imqb-kv-row, .imqb-list > li, .imqb-play-item {
  border: .5px solid var(--imqb-line);
  border-radius: 14px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-bg-layer-1) 94%, transparent), color-mix(in srgb, var(--dsw-alias-bg-layer-2) 72%, transparent));
  box-shadow: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
  transition: transform var(--imqb-dur-fast) var(--imqb-ease), box-shadow var(--imqb-dur) var(--imqb-ease), border-color var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
@media (hover: hover) {
  .imqb-block:hover, .bpx-cfgRow:hover, .imqb-mod-card:hover, .imqb-play-item:hover {
    transform: translateY(-1.5px);
    border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 35%, var(--imqb-line));
    box-shadow: 0 12px 28px -18px color-mix(in srgb, var(--dsw-alias-label-primary) 55%, transparent);
  }
}
.bpx-cfgRow:active, .imqb-play-item:active, .imqb-kv-row:active { transform: scale(.994); }
.bpx-cfgRow--dirty { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #d9a441) 45%, var(--imqb-line)); box-shadow: inset 3px 0 0 var(--dsw-alias-state-warn-primary, #d9a441), 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); }

/* 分区标题：加一根渐变竖条 */
.imqb-pane-title { position: relative; padding-left: 11px; }
.imqb-pane-title::before {
  content: ""; position: absolute; left: 0; top: 50%; transform: translateY(-50%);
  width: 3px; height: 1.05em; border-radius: 3px;
  background: linear-gradient(180deg, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)), color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 45%, var(--dsw-alias-state-success-primary, #22b573)));
  opacity: .9;
}
.imqb-pane-head { align-items: center; }
.imqb-count { padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-label-tertiary) 10%, transparent); font-variant-numeric: tabular-nums; }

/* 控件：聚焦光圈 + 触感 */
.imqb-cfg-input, .imqb-diag-filter, .imqb-diag-module, .imqb-diag-select, .bpx-cfgSelect, .bpx-cfgTextarea, .bpx-cfgInput, input:not([type="checkbox"]):not([type="radio"]), textarea, select {
  transition: border-color var(--imqb-dur-fast) var(--imqb-ease), box-shadow var(--imqb-dur-fast) var(--imqb-ease), background var(--imqb-dur-fast) var(--imqb-ease);
}
.imqb-cfg-input:focus, .imqb-diag-filter:focus, .imqb-diag-module:focus, .imqb-diag-select:focus, .bpx-cfgSelect:focus, .bpx-cfgTextarea:focus, .bpx-cfgInput:focus, input:focus-visible, textarea:focus-visible, select:focus-visible {
  outline: none;
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 60%, var(--imqb-line));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 16%, transparent);
}

/* 骨架屏微光 */
@keyframes bnn-shimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
.imqb-skeleton, .bnn-skeleton, .imqb-skelRow { background: linear-gradient(90deg, color-mix(in srgb, var(--dsw-alias-label-tertiary) 8%, transparent) 0%, color-mix(in srgb, var(--dsw-alias-label-tertiary) 16%, transparent) 40%, color-mix(in srgb, var(--dsw-alias-label-tertiary) 8%, transparent) 80%); background-size: 800px 100%; animation: bnn-shimmer 1.4s linear infinite; }

/* 轻提示 Toast */
.bnn-toast-host { position: fixed; top: max(14px, env(safe-area-inset-top)); left: 0; right: 0; z-index: 90; display: flex; flex-direction: column; align-items: center; gap: 8px; pointer-events: none; padding: 0 14px; }
.bnn-toast {
  max-width: min(92vw, 460px); padding: 10px 16px; border-radius: 999px;
  font-size: 12.5px; font-weight: 580; line-height: 1.45; text-align: center;
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 92%, transparent);
  border: .5px solid var(--imqb-line-strong, var(--imqb-line));
  box-shadow: 0 14px 34px -16px color-mix(in srgb, var(--dsw-alias-label-primary) 60%, transparent), 0 2px 6px -2px rgba(0,0,0,.18);
  backdrop-filter: saturate(180%) blur(16px); -webkit-backdrop-filter: saturate(180%) blur(16px);
  animation: bnn-toastIn .34s cubic-bezier(.22,1.25,.36,1);
}
.bnn-toast--ok { border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary, #22b573) 40%, transparent); }
.bnn-toast--warn { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary, #e8a500) 46%, transparent); }
.bnn-toast--leaving { animation: bnn-toastOut .26s ease-in forwards; }
@keyframes bnn-toastIn { from { opacity: 0; transform: translateY(-14px) scale(.94); } to { opacity: 1; transform: none; } }
@keyframes bnn-toastOut { to { opacity: 0; transform: translateY(-10px) scale(.96); } }

/* 底部导航：悬浮胶囊 Dock */
@media (max-width: 880px) {
  .bpx-bottom {
    left: 12px; right: 12px; bottom: calc(8px + env(safe-area-inset-bottom));
    border-radius: 22px; border: .5px solid var(--imqb-line);
    padding: 5px 6px;
    box-shadow: 0 16px 38px -18px color-mix(in srgb, var(--dsw-alias-label-primary) 62%, transparent), 0 2px 8px -3px rgba(0,0,0,.25);
  }
  .bpx-bottomBtn { min-height: 44px; border-radius: 17px; position: relative; font-weight: 560; letter-spacing: .01em; }
  .bpx-bottomBtn--active {
    background: linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 16%, var(--dsw-alias-bg-layer-2)), color-mix(in srgb, var(--dsw-alias-bg-layer-2) 86%, transparent));
    color: var(--dsw-alias-label-primary);
    box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff)) 35%, transparent), 0 4px 12px -8px color-mix(in srgb, var(--dsw-alias-label-primary) 60%, transparent);
  }
  .bpx-bottomBtn--active::after {
    content: ""; position: absolute; left: 50%; bottom: 5px; width: 4px; height: 4px; margin-left: -2px; border-radius: 50%;
    background: var(--dsw-alias-state-business-primary, var(--dsw-alias-button-primary-fill, #4c7dff));
    animation: bnn-pop .32s cubic-bezier(.22,1.4,.36,1);
  }
  .bpx-console .imqb-cfg-actionbar, .bpx-cfgBar { bottom: calc(80px + env(safe-area-inset-bottom)); }
  .bpx-main, .imqb-pluginPage { padding-bottom: 168px; }
}
@keyframes bnn-pop { from { transform: scale(0); opacity: 0; } to { transform: scale(1); opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .imqb-pluginPage *, .bpx-console * { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; }
}
`;
		function useBnnShellStyles() {
			(0, react.useEffect)(() => installStyles("im-qqbot-bnn-shell-styles", BNN_SHELL_CSS), []);
		}
		//#endregion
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
		//#region src/shared/rpc-protocol.ts
		/**
		* 端内 RPC 协议 —— 宿主 Connection 通道上的共享契约。
		*
		* 浏览器可写面不再注册裸 webServer 路由，而是挂宿主 `/api` 共享通道
		* （ctx.connection.fetch）：来源围栏（Host/Origin trust）与浏览器认证由
		* 宿主在 handler 之前施加，插件只做授权后的业务校验。
		*
		* 通道模型：一个端点 = 一条 connection fetch 路由（POST + 信封协议），
		* 端点内以 method 字段分发。本模块必须保持纯常量（零 node 依赖）：
		* 客户端 bundle 会内联。
		*/
		/** 共享 Fetch 通道（宿主 connection 固定值） */
		const RPC_CHANNEL = "/api";
		/** 远程/中转宿主只转发逻辑 channel：精确 Fetch 路由 404 时切到这条。 */
		const RPC_CHANNEL_FALLBACK = "/bnnqqbot-rpc";
		/** 凭证生命周期端点（fetch 路由 path = `/api/dsh-qqbot/bind`） */
		const BIND_RPC_ENDPOINT = "dsh-qqbot/bind";
		/** 配置页数据端点（fetch 路由 path = `/api/dsh-qqbot/config`） */
		const CONFIG_RPC_ENDPOINT = "dsh-qqbot/config";
		/** 访问控制端点（fetch 路由 path = `/api/dsh-qqbot/account`） */
		const ACCOUNT_RPC_ENDPOINT = "dsh-qqbot/account";
		/** 绑定端点的方法名（仅凭证生命周期） */
		const BIND_METHODS = {
			state: "bind.state",
			refresh: "bind.refresh",
			manual: "bind.manual",
			unbind: "bind.unbind"
		};
		/** 配置端点的方法名（配置读写 + 配置页候选数据） */
		const CONFIG_METHODS = {
			configGet: "config.get",
			configSet: "config.set",
			configDescribe: "config.describe",
			commands: "commands.list",
			modelOptions: "model.options",
			modelCatalog: "model.catalog"
		};
		/** 账号端点的方法名（仅访问控制：配对码与名单） */
		const ACCOUNT_METHODS = {
			pairStatus: "pair.status",
			pairIssue: "pair.issue",
			pairEnd: "pair.end",
			pairManual: "pair.manual",
			pairRename: "pair.rename",
			pairRevoke: "pair.revoke"
		};
		/** 错误码（客户端按 code 区分冲突/重载/传输失败等语义） */
		const RPC_ERROR_CODES = {
			/** 配置保存与他人写入冲突（旧 HTTP 409） */
			configConflict: "config/conflict",
			/** 配置草稿所属账号已变化，禁止跨账号写入。 */
			accountChanged: "config/account-changed",
			/** 插件正在重载，动作未生效（旧 HTTP 503） */
			pluginReloading: "plugin/reloading",
			/** 传输层 404：端点未注册（插件未启用/已卸载） */
			routeMissing: "transport/404",
			/** 未知方法名（客户端 bug，非用户可见状态） */
			unknownMethod: "qqbot/unknown-method"
		};
		//#endregion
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
		//#region src/client/plugin-version.ts
		const PLUGIN_VERSION = "4.0.1";
		//#endregion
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
		//#region src/client/bind-page.ts
		/**
		* 端内绑定面板 — 扫码 / 手动填写 / 已绑定编辑
		*
		* 宿主插件注册 /qqbot/im-qqbot/bind 路由（待绑定与已绑定 fiber 均常驻）：
		* - 未绑定：waiting（二维码）/ starting / saving / failed 相位 + manual 提交
		* - 已绑定：bound 相位（回显脱敏 appId，secret 不回传）+ manual 更换 + 解绑
		* 扫码成功或手动保存均写入 profile patch 并经 HMR 重载生效。
		*
		* 状态来自共享 store（store.ts，全插件单一轮询器）；样式为引用计数注入的
		* imqb-* 类（styles.ts）。同一组件复用于全部展示位（侧栏绑定页 / 设置页 /
		* 主面板）。运行时仅依赖 react（dsh 客户端平台种子表提供）；宿主通信走
		* 同源 fetch，Desktop 下由壳的 IPC 桥自动附加 Host 认证转发。
		*/
		/**
		* 绑定状态订阅：全部展示位共享 store 的单一轮询器（引用计数，首个订阅
		* 启动、最后一个退订停止）。404 双语义 / recheck 快速收敛窗口等行为契约
		* 见 store.ts 与 store.test.ts。
		*/
		function useBindState() {
			return (0, react.useSyncExternalStore)(subscribeBindStore, getBindSnapshot);
		}
		/** 手动提交凭据（填写 / 更换共用） */
		async function submitManualCredentials(appId, appSecret) {
			try {
				const body = await rpcCall(BIND_RPC_ENDPOINT, BIND_METHODS.manual, {
					appId,
					appSecret
				});
				return body.ok ? {
					ok: true,
					message: body.message
				} : {
					ok: false,
					error: body.error ?? "保存失败，请重试"
				};
			} catch (err) {
				return {
					ok: false,
					error: err instanceof Error ? err.message : String(err)
				};
			}
		}
		/**
		* 读取当前私聊访问模式（经配置端点回显，未绑定与已绑定 fiber 均提供该端点）。
		* 手动填写不改动访问配置，所以当前模式就是保存后生效的模式。
		*/
		async function fetchPrivateChatMode() {
			try {
				const mode = (await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configGet, {})).config?.access?.c2cMode;
				return mode === "open" || mode === "allowlist" || mode === "disabled" ? mode : "unknown";
			} catch {
				return "unknown";
			}
		}
		/**
		* 手动凭据表单（填写 / 更换共用）。
		*
		* appSecret 永不回显（占位符提示），提交成功后展示保存结果；
		* 宿主写入 profile patch 并经 HMR 重载，状态轮询随后收敛为 bound。
		*/
		function ManualForm({ initialAppId, recheck, onCancel }) {
			const formId = (0, react.useId)();
			const [appId, setAppId] = (0, react.useState)(initialAppId ?? "");
			const [appSecret, setAppSecret] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [result, setResult] = (0, react.useState)(null);
			const [confirmOpenPrivateChat, setConfirmOpenPrivateChat] = (0, react.useState)(false);
			const save = (0, react.useCallback)(() => {
				const trimmedId = appId.trim();
				const trimmedSecret = appSecret.trim();
				if (trimmedId.length === 0 || trimmedSecret.length === 0) {
					setResult({
						ok: false,
						error: "请填写 AppID 和 AppSecret。"
					});
					return;
				}
				setBusy(true);
				setResult(null);
				submitManualCredentials(trimmedId, trimmedSecret).then((outcome) => {
					setResult(outcome);
					if (outcome.ok) {
						setAppSecret("");
						recheck();
					}
					setBusy(false);
				});
			}, [
				appId,
				appSecret,
				recheck
			]);
			const submit = (0, react.useCallback)((event) => {
				event.preventDefault();
				if (busy || confirmOpenPrivateChat) return;
				if (appId.trim().length === 0 || appSecret.trim().length === 0) {
					setResult({
						ok: false,
						error: "请填写 AppID 和 AppSecret。"
					});
					return;
				}
				setBusy(true);
				setResult(null);
				fetchPrivateChatMode().then((mode) => {
					if (mode === "open" || mode === "unknown") {
						setConfirmOpenPrivateChat(true);
						setBusy(false);
						return;
					}
					save();
				});
			}, [
				appId,
				appSecret,
				busy,
				confirmOpenPrivateChat,
				save
			]);
			const saveButton = (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				key: "save",
				variant: "primary",
				size: "sm",
				type: "submit",
				form: formId,
				disabled: busy || !appId.trim() || !appSecret.trim()
			}, busy ? "正在保存…" : onCancel ? "保存凭据" : "保存");
			const content = result !== null && result.ok ? (0, react.createElement)("div", {
				className: "imqb-status",
				role: "status"
			}, (0, react.createElement)("div", { className: "imqb-status-row" }, (0, react.createElement)("div", { className: "imqb-status-icon" }, "✅"), (0, react.createElement)("div", { className: "imqb-status-meta" }, (0, react.createElement)("p", { className: "imqb-status-title" }, result.message ?? "凭据已保存"), (0, react.createElement)("p", { className: "imqb-status-sub" }, "插件将自动重载，连接结果可在左侧 QQ 导航底部查看")), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "ghost",
				size: "sm",
				onClick: recheck
			}, "刷新状态"))) : (0, react.createElement)("form", {
				id: formId,
				className: `imqb-form${onCancel ? " imqb-form--credentials" : ""}`,
				onSubmit: submit,
				"aria-busy": busy
			}, (0, react.createElement)("label", { className: "imqb-field" }, "AppID", (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				value: appId,
				placeholder: "QQ 机器人 AppID",
				disabled: busy,
				onChange: (event) => {
					setAppId(event.currentTarget.value);
				},
				autoComplete: "off",
				spellCheck: false,
				required: true
			})), (0, react.createElement)("label", { className: "imqb-field" }, "AppSecret", (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				type: "password",
				value: appSecret,
				disabled: busy,
				placeholder: initialAppId === void 0 ? "QQ 机器人 AppSecret" : "输入新的 AppSecret",
				onChange: (event) => {
					setAppSecret(event.currentTarget.value);
				},
				autoComplete: "new-password",
				required: true,
				...onCancel ? { "data-modal-autofocus": true } : {}
			})), result !== null && !result.ok ? (0, react.createElement)("p", {
				className: "imqb-error",
				role: "alert"
			}, result.error) : null, onCancel ? null : saveButton);
			const openPrivateChatModal = confirmOpenPrivateChat ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				title: "私聊将对所有人开放",
				closeLabel: "关闭",
				description: "保存后，任何 QQ 用户都可以直接私聊这台机器人并使用 Agent。如果只想让自己或指定的人使用，建议改用扫码绑定（会自动将扫码者加入私聊白名单），或在保存后前往设置页，将「私聊」切换为「白名单」。",
				onClose: () => {
					if (!busy) setConfirmOpenPrivateChat(false);
				},
				footer: (0, react.createElement)("div", { className: "imqb-row" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					disabled: busy,
					onClick: () => {
						setConfirmOpenPrivateChat(false);
					}
				}, "取消"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					size: "sm",
					disabled: busy,
					onClick: () => {
						setConfirmOpenPrivateChat(false);
						save();
					}
				}, "继续保存"))
			}) : null;
			if (!onCancel) return (0, react.createElement)(react.Fragment, null, content, openPrivateChatModal);
			return (0, react.createElement)(react.Fragment, null, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				title: "更换凭据",
				closeLabel: "关闭更换凭据",
				className: "imqb-credentialsModal",
				description: "填写 QQ 机器人凭据，保存后将重新连接。已有 AppSecret 不会回显。",
				onClose: () => {
					if (!busy) onCancel();
				},
				children: content,
				footer: result?.ok ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					type: "button",
					variant: "primary",
					size: "sm",
					onClick: onCancel
				}, "完成") : [(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					key: "cancel",
					type: "button",
					variant: "outline",
					size: "sm",
					disabled: busy,
					onClick: onCancel
				}, "取消"), saveButton]
			}), openPrivateChatModal);
		}
		/** QQ 机器人 logo 路径（assets/icons/qqbot_logo.svg，内嵌以保持 bundle 自包含） */
		const QQ_BOT_LOGO_PATH = "M19.3862 15.5001C19.3861 11.4203 16.0789 8.11296 11.999 8.11292C7.91915 8.11292 4.61203 11.4203 4.61182 15.5001V17.0001C4.61182 18.5949 5.90429 19.8873 7.49902 19.8873H16.499C18.0937 19.8873 19.3862 18.5949 19.3862 17.0001V15.5001ZM10.6118 14.0001C10.6118 14.6145 10.1129 15.1134 9.49853 15.1134C8.8843 15.1132 8.38672 14.6144 8.38672 14.0001V12.0006C8.38672 11.3863 8.8843 10.8875 9.49853 10.8873C10.1129 10.8873 10.6118 11.3862 10.6118 12.0006V14.0001ZM15.6113 14.0001C15.6113 14.6143 15.1136 15.1131 14.4995 15.1134C13.8851 15.1134 13.3862 14.6145 13.3862 14.0001V12.0006C13.3862 11.3862 13.8851 10.8873 14.4995 10.8873C15.1136 10.8876 15.6113 11.3864 15.6113 12.0006V14.0001ZM14.2607 3.04895C14.2607 3.89351 13.7957 4.62474 13.1108 5.0133V5.95374C17.8958 6.50514 21.6112 10.5676 21.6113 15.5001V17.0001C21.6113 19.8237 19.3225 22.1124 16.499 22.1124H7.49902C4.67546 22.1124 2.38672 19.8237 2.38672 17.0001V15.5001C2.38691 10.568 6.10139 6.50571 10.8857 5.95374V5.01185C10.2017 4.62305 9.73583 3.89286 9.73583 3.04895C9.73609 1.79961 10.7496 0.787231 11.999 0.787231C13.2484 0.787297 14.2605 1.79966 14.2607 3.04895Z";
		/** QQ 机器人图标（logo 矢量渲染，透明底，随 size 缩放） */
		function QqBotIcon({ size = 28 }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				"aria-hidden": true,
				className: "imqb-qqicon"
			}, (0, react.createElement)("path", {
				d: QQ_BOT_LOGO_PATH,
				fill: "currentColor"
			}));
		}
		/** 已绑定视图：回显 appId 与网关连接状态 + 更换凭据 / 解绑入口 */
		function BoundView({ appId, connection, offline, recheck }) {
			const conn = connectionDisplay(connection, offline);
			const [editing, setEditing] = (0, react.useState)(false);
			const [confirmUnbind, setConfirmUnbind] = (0, react.useState)(false);
			const [unbindResult, setUnbindResult] = (0, react.useState)(null);
			const [busy, setBusy] = (0, react.useState)(false);
			const unbind = (0, react.useCallback)(() => {
				if (busy) return;
				setConfirmUnbind(false);
				setBusy(true);
				setUnbindResult(null);
				rpcCall(BIND_RPC_ENDPOINT, BIND_METHODS.unbind).then((body) => {
					if (body.ok === true) {
						setUnbindResult({
							ok: true,
							message: body.message ?? "已解绑，插件将重载并重新进入绑定流程"
						});
						recheck();
						return;
					}
					setUnbindResult({
						ok: false,
						message: body.error ?? "解绑失败，请重试"
					});
				}).catch((err) => {
					setUnbindResult({
						ok: false,
						message: err instanceof Error ? err.message : String(err)
					});
				}).finally(() => {
					setBusy(false);
				});
			}, [recheck, busy]);
			if (unbindResult?.ok === true) return (0, react.createElement)("div", { className: "imqb-status" }, (0, react.createElement)("div", { className: "imqb-status-row" }, (0, react.createElement)("div", { className: "imqb-status-icon" }, "👋"), (0, react.createElement)("div", { className: "imqb-status-meta" }, (0, react.createElement)("p", { className: "imqb-status-title" }, unbindResult.message)), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "ghost",
				size: "sm",
				onClick: recheck
			}, "刷新状态")));
			return (0, react.createElement)("div", { className: "imqb-status" }, (0, react.createElement)("div", { className: "imqb-account" }, (0, react.createElement)("p", {
				className: "imqb-version-row",
				title: `dsh-bnnqqbot ${PLUGIN_VERSION}`,
				"aria-label": `dsh-bnnqqbot ${PLUGIN_VERSION}`
			}, `dsh-bnnqqbot ${PLUGIN_VERSION}`), (0, react.createElement)("div", { className: "imqb-status-row" }, (0, react.createElement)(QqBotIcon, { size: 28 }), (0, react.createElement)("div", { className: "imqb-status-meta" }, (0, react.createElement)("div", { className: "imqb-status-heading" }, (0, react.createElement)("p", { className: "imqb-status-title" }, "已绑定"), conn === void 0 ? null : (0, react.createElement)("span", {
				className: `imqb-conn imqb-conn--${conn.tone}`,
				title: conn.label
			}, (0, react.createElement)("span", {
				className: "imqb-conn-dot",
				"aria-hidden": "true"
			}), (0, react.createElement)("span", {
				className: "imqb-conn-word",
				role: "status"
			}, conn.word), conn.tone === "connected" && conn.detail !== "" ? (0, react.createElement)("span", { className: "imqb-conn-detail" }, conn.detail) : null)), (0, react.createElement)("p", { className: "imqb-status-sub imqb-mono" }, `AppID ${appId}`), conn !== void 0 && conn.tone !== "connected" && conn.detail !== "" ? (0, react.createElement)("p", {
				className: `imqb-status-sub imqb-conn-reason imqb-conn-reason--${conn.tone}`,
				title: conn.label
			}, conn.detail) : null)), (0, react.createElement)("div", { className: "imqb-status-actions" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "outline",
				size: "sm",
				disabled: busy,
				onClick: () => {
					setEditing(true);
				}
			}, "更换凭据"), conn?.rebind ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "primary",
				size: "sm",
				disabled: busy,
				onClick: unbind
			}, busy ? "正在解绑…" : "解绑并重新扫码") : (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "outline",
				size: "sm",
				className: "imqb-danger",
				disabled: busy,
				onClick: () => setConfirmUnbind(true)
			}, busy ? "正在解绑…" : "解绑"))), unbindResult !== null && !unbindResult.ok ? (0, react.createElement)("p", {
				className: "imqb-error",
				role: "alert"
			}, unbindResult.message) : null, editing ? (0, react.createElement)(ManualForm, {
				initialAppId: appId,
				recheck,
				onCancel: () => setEditing(false)
			}) : null, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: confirmUnbind,
				onClose: () => setConfirmUnbind(false),
				title: "解绑 QQ 机器人",
				closeLabel: "关闭",
				description: "清除本机保存的 QQ 凭据并重载连接，随后进入扫码绑定。会话历史保留；此操作不会移出 QQ 群或删除平台侧关系。",
				footer: (0, react.createElement)("div", { className: "imqb-row" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					onClick: () => setConfirmUnbind(false)
				}, "取消"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					size: "sm",
					disabled: busy,
					onClick: unbind
				}, "确认解绑"))
			}));
		}
		/** 未绑定视图：扫码 / 手动填写切换 */
		function UnboundView({ state, recheck }) {
			const [mode, setMode] = (0, react.useState)("qr");
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const refresh = (0, react.useCallback)(() => {
				if (busy) return;
				setBusy(true);
				setError(null);
				rpcCall(BIND_RPC_ENDPOINT, BIND_METHODS.refresh).then(() => {
					recheck();
				}).catch((cause) => {
					setError(cause instanceof Error ? cause.message : "刷新失败，请重试");
				}).finally(() => {
					setBusy(false);
				});
			}, [busy, recheck]);
			if (mode === "manual") return (0, react.createElement)("div", { className: "imqb-panel" }, (0, react.createElement)("p", { className: "imqb-title" }, "手动填写凭据"), (0, react.createElement)(ManualForm, { recheck }), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				onClick: () => {
					setMode("qr");
				}
			}, "改用扫码绑定"));
			return (0, react.createElement)("div", { className: "imqb-panel" }, state.qrSvg === void 0 ? null : (0, react.createElement)("img", {
				src: state.qrSvg,
				alt: "QQ 扫码二维码",
				width: 220,
				height: 220,
				className: "imqb-qr"
			}), (0, react.createElement)("p", { className: "imqb-title" }, "扫码绑定 QQ 机器人"), (0, react.createElement)("p", { className: "imqb-hint" }, "使用手机 QQ 扫描二维码完成绑定"), (0, react.createElement)("a", {
				href: state.url,
				target: "_blank",
				rel: "noreferrer noopener",
				className: "imqb-link"
			}, "二维码显示异常？在浏览器中打开"), (0, react.createElement)("div", { className: "imqb-row" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				disabled: busy,
				onClick: refresh
			}, busy ? "正在刷新…" : "刷新二维码"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				onClick: () => {
					setMode("manual");
				}
			}, "手动填写")), error ? (0, react.createElement)("p", {
				className: "imqb-error",
				role: "alert"
			}, error) : null);
		}
		function FailedView({ reason, recheck }) {
			const [busy, setBusy] = (0, react.useState)(false);
			const [error, setError] = (0, react.useState)(null);
			const retry = () => {
				if (busy) return;
				setBusy(true);
				setError(null);
				rpcCall(BIND_RPC_ENDPOINT, BIND_METHODS.refresh).then(() => {
					recheck();
				}).catch((cause) => {
					setError(cause instanceof Error ? cause.message : "刷新失败，请重试");
				}).finally(() => {
					setBusy(false);
				});
			};
			return (0, react.createElement)("div", { className: "imqb-panel" }, (0, react.createElement)("p", { className: "imqb-title" }, "绑定失败"), (0, react.createElement)("p", { className: "imqb-hint" }, reason), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				type: "button",
				variant: "primary",
				size: "sm",
				disabled: busy,
				onClick: retry
			}, busy ? "正在刷新…" : "重新获取二维码"), error ? (0, react.createElement)("p", {
				className: "imqb-error",
				role: "alert"
			}, error) : null);
		}
		/** 依据宿主相位渲染面板主体（状态来自共享 store，全插件单一轮询器） */
		function BindPanelBody() {
			useBindPanelStyles();
			const { state, gone, error, offline } = useBindState();
			const recheck = recheckBindState;
			const [lastQr, setLastQr] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				if (state === null) return;
				if (state.phase === "waiting") {
					if (state.qrSvg !== void 0) setLastQr(state.qrSvg);
				} else if (state.phase === "bound") setLastQr(null);
			}, [state]);
			if (gone) return (0, react.createElement)("div", { className: "imqb-panel" }, (0, react.createElement)("div", { className: "imqb-icon" }, "❔"), (0, react.createElement)("p", { className: "imqb-hint" }, "插件未启用，或当前版本不支持端内配置"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				onClick: recheck
			}, "重新读取绑定状态"));
			if (state === null || state.phase === "starting") return (0, react.createElement)("div", { className: "imqb-panel" }, (0, react.createElement)("p", {
				className: error ? "imqb-error" : "imqb-hint",
				role: "status"
			}, error ?? "正在获取绑定状态…"), error ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				onClick: recheck
			}, "重试读取绑定状态") : null);
			if (state.phase === "saving") {
				if (lastQr !== null) return (0, react.createElement)("div", { className: "imqb-panel" }, (0, react.createElement)("div", { className: "imqb-scanned" }, (0, react.createElement)("img", {
					src: lastQr,
					alt: "QQ 扫码二维码",
					width: 220,
					height: 220,
					className: "imqb-scanned-qr"
				}), (0, react.createElement)("div", { className: "imqb-scanned-veil" }, (0, react.createElement)("p", { className: "imqb-scanned-title" }, "✅ 扫码成功"), (0, react.createElement)("p", { className: "imqb-scanned-sub" }, "正在保存凭据…"))));
				return (0, react.createElement)("div", { className: "imqb-status" }, (0, react.createElement)("div", { className: "imqb-status-row" }, (0, react.createElement)("div", { className: "imqb-status-icon" }, "🎉"), (0, react.createElement)("div", { className: "imqb-status-meta" }, (0, react.createElement)("p", { className: "imqb-status-title" }, "扫码成功"), (0, react.createElement)("p", { className: "imqb-status-sub" }, "凭据已保存，正在重新加载连接"))));
			}
			if (state.phase === "failed") return (0, react.createElement)(FailedView, {
				reason: state.reason,
				recheck
			});
			if (state.phase === "bound") return (0, react.createElement)(BoundView, {
				key: state.appId,
				appId: state.appId,
				connection: state.connection,
				offline,
				recheck
			});
			return (0, react.createElement)(UnboundView, {
				state,
				recheck
			});
		}
		//#endregion
		//#region src/shared/message-handling-mode.ts
		/**
		* 枚举值单一来源：config schema、服务端 configSet 校验、client 草稿校验
		* 共用这一份，新增取值时三处同步生效。
		*/
		const MESSAGE_HANDLING_MODES = ["queue", "interrupt"];
		//#endregion
		//#region src/client/config-form-state.ts
		const EDITABLE_KEYS = [
			"access",
			"platform",
			"platformsManaged",
			"platforms",
			"onebotWsUrl",
			"onebotToken",
			"telegramBotToken",
			"satoriWsUrl",
			"satoriToken",
			"ownersByPlatform",
			"requireMention",
			"streaming",
			"showToolResults",
			"debug",
			"provider",
			"model",
			"preset",
			"reasoningEffort",
			"groupPrompt",
			"directPrompt",
			"messageHandlingMode",
			"cwd",
			"vision",
			"sendFile",
			"media",
			"personaCompactAfter",
			"followupEnabled",
			"followupWindowMin",
			"followupMaxTurns",
			"followupClosingHints",
			"replyGate",
			"mentionReply",
			"quoteReply",
			"autoSessionTitle",
			"replyFormat",
			"messageSplit",
			"messageSplitMax",
			"suppressRuntimeContext",
			"sessionIdleTimeout",
			"maxQueue",
			"historyLimit",
			"textChunkBytes",
			"toolsRead",
			"toolsWrite",
			"toolsPlay",
			"atStyle",
			"textChunkLimit",
			"processingTimeoutMs",
			"askTimeoutMs",
			"modulesEnabled",
			"modulesDefaultEnabled",
			"modulesAutoInstall",
			"dataRoot",
			"proactiveDelivery",
			"ownerPolicy",
			"backup",
			"dedup",
			"outbox",
			"send",
			"diag",
			"logging",
			"knowledge",
			"recentMedia",
			"newcomer",
			"pairing",
			"llm",
			"qq",
			"onebot"
		];
		const ACCESS_KEYS = [
			"c2cMode",
			"c2cAllow",
			"groupMode",
			"groupAllow",
			"commandMode"
		];
		const DEFAULT_ACCESS = {
			c2cMode: "open",
			c2cAllow: [],
			groupMode: "open",
			groupAllow: [],
			commandMode: "open"
		};
		/** 与 ConfigSchema 的 vision 默认值一致（未启用、未选模型） */
		const DEFAULT_VISION = {
			enabled: false,
			provider: "",
			model: "",
			defaultPrompt: "Describe this image in detail.",
			maxBytes: 10485760,
			maxTokens: 1024,
			timeoutMs: 120000
		};
		/** 与 ConfigSchema 的 media 默认值一致 */
		const DEFAULT_MEDIA = {
			enabled: true,
			maxMB: 200,
			ttlHours: 24,
			downloadTimeoutMs: 120000,
			downloadConcurrency: 2,
			cleanupIntervalMin: 60
		};
		/** 与 ConfigSchema 的 qq / onebot 默认值一致 */
		const DEFAULT_QQ = { startRetrySecs: [5, 15, 30] };
		const DEFAULT_ONEBOT = { scanPorts: [3001, 6700, 6701, 8080, 8081, 3000, 18080, 2536] };
		/** 与 ConfigSchema 的 llm 默认值一致 */
		const DEFAULT_LLM = { timeoutMs: 20000, maxTokens: 800, retries: 1 };
		/** 与 ConfigSchema 的 pairing 默认值一致 */
		const DEFAULT_PAIRING = { codeTtlMin: 10, maxPending: 20 };
		/** 与 ConfigSchema 的 newcomer 默认值一致 */
		const DEFAULT_NEWCOMER = { gapMin: 10, dailyCap: 5 };
		/** 与 ConfigSchema 的 recentMedia 默认值一致 */
		const DEFAULT_RECENT_MEDIA = { windowSec: 120, maxImages: 3 };
		/** 与 ConfigSchema 的 diag 默认值一致 */
		const DEFAULT_DIAG = { maxKB: 256, keepLines: 200 };
		/** 与 ConfigSchema 的 logging 默认值一致 */
		const DEFAULT_LOGGING = { keepDays: 7 };
		/** 与 ConfigSchema 的 knowledge 默认值一致 */
		const DEFAULT_KNOWLEDGE = { autoScan: true };
		/** 与 ConfigSchema 的 send 默认值一致 */
		const DEFAULT_SEND = { ratePerSec: 5, burst: 10, chunkGapMs: 300, rateLimitRetryDelaysMs: [700, 2000] };
		/** 与 ConfigSchema 的 dedup 默认值一致 */
		const DEFAULT_DEDUP = { ttlMin: 10, maxEntries: 2000 };
		/** 与 ConfigSchema 的 outbox 默认值一致 */
		const DEFAULT_OUTBOX = { maxItems: 200, maxAttempts: 5 };
		/** 与 ConfigSchema 的 backup 默认值一致 */
		const DEFAULT_BACKUP = {
			maxFiles: 5000,
			maxTotalMB: 64,
			maxFileMB: 8
		};
		/** 与 ConfigSchema 的 sendFile 默认值一致 */
		const DEFAULT_SENDFILE = {
			restrictPaths: true,
			extraRoots: [],
			sendPresentedFiles: true,
			maxFiles: 4
		};
		/** 与 ConfigSchema 的 proactiveDelivery 默认值一致 */
		const DEFAULT_PROACTIVE = {
			externalTurns: "c2c"
		};
		/** 与 ConfigSchema 的 ownerPolicy 默认值一致 */
		const DEFAULT_OWNER_POLICY = {
			source: "merge",
			markOwner: true
		};
		const OWNER_SOURCE_OPTIONS = [
			{
				value: "merge",
				label: "配置 + 名单"
			},
			{
				value: "config",
				label: "仅配置"
			},
			{
				value: "members",
				label: "仅面板名单"
			}
		];
		/** 与 shared/owner-policy.js 的枚举一致 */
		const OWNER_SOURCES = [
			"merge",
			"config",
			"members"
		];
		function equal(a, b) {
			return JSON.stringify(a) === JSON.stringify(b);
		}
		/** Preserve raw textarea lines while editing; normalize only the submitted snapshot. */
		function normalizeConfig(form) {
			const normalized = form.cwd === void 0 ? { ...form } : {
				...form,
				cwd: form.cwd.trim()
			};
			if (form.vision !== void 0) normalized.vision = {
				enabled: form.vision.enabled === true,
				provider: String(form.vision.provider ?? "").trim(),
				model: String(form.vision.model ?? "").trim(),
				defaultPrompt: String(form.vision.defaultPrompt ?? DEFAULT_VISION.defaultPrompt),
				maxBytes: Number(form.vision.maxBytes ?? DEFAULT_VISION.maxBytes),
				maxTokens: Number(form.vision.maxTokens ?? DEFAULT_VISION.maxTokens),
				timeoutMs: Number(form.vision.timeoutMs ?? DEFAULT_VISION.timeoutMs)
			};
			if (form.qq !== void 0) normalized.qq = {
				startRetrySecs: Array.isArray(form.qq.startRetrySecs) ? form.qq.startRetrySecs.map((n) => Number(n)).filter((n) => Number.isFinite(n)) : DEFAULT_QQ.startRetrySecs
			};
			if (form.onebot !== void 0) normalized.onebot = {
				scanPorts: Array.isArray(form.onebot.scanPorts) ? form.onebot.scanPorts.map((n) => Number(n)).filter((n) => Number.isFinite(n)) : DEFAULT_ONEBOT.scanPorts
			};
			if (form.llm !== void 0) normalized.llm = {
				timeoutMs: Number(form.llm.timeoutMs ?? DEFAULT_LLM.timeoutMs),
				maxTokens: Number(form.llm.maxTokens ?? DEFAULT_LLM.maxTokens),
				retries: Number(form.llm.retries ?? DEFAULT_LLM.retries)
			};
			if (form.pairing !== void 0) normalized.pairing = {
				codeTtlMin: Number(form.pairing.codeTtlMin ?? DEFAULT_PAIRING.codeTtlMin),
				maxPending: Number(form.pairing.maxPending ?? DEFAULT_PAIRING.maxPending)
			};
			if (form.newcomer !== void 0) normalized.newcomer = {
				gapMin: Number(form.newcomer.gapMin ?? DEFAULT_NEWCOMER.gapMin),
				dailyCap: Number(form.newcomer.dailyCap ?? DEFAULT_NEWCOMER.dailyCap)
			};
			if (form.recentMedia !== void 0) normalized.recentMedia = {
				windowSec: Number(form.recentMedia.windowSec ?? DEFAULT_RECENT_MEDIA.windowSec),
				maxImages: Number(form.recentMedia.maxImages ?? DEFAULT_RECENT_MEDIA.maxImages)
			};
			if (form.diag !== void 0) normalized.diag = {
				maxKB: Number(form.diag.maxKB ?? DEFAULT_DIAG.maxKB),
				keepLines: Number(form.diag.keepLines ?? DEFAULT_DIAG.keepLines)
			};
			if (form.logging !== void 0) normalized.logging = {
				keepDays: Number(form.logging.keepDays ?? DEFAULT_LOGGING.keepDays)
			};
			if (form.knowledge !== void 0) normalized.knowledge = {
				autoScan: form.knowledge.autoScan !== false
			};
			if (form.send !== void 0) normalized.send = {
				ratePerSec: Number(form.send.ratePerSec ?? DEFAULT_SEND.ratePerSec),
				burst: Number(form.send.burst ?? DEFAULT_SEND.burst),
				chunkGapMs: Number(form.send.chunkGapMs ?? DEFAULT_SEND.chunkGapMs),
				rateLimitRetryDelaysMs: Array.isArray(form.send.rateLimitRetryDelaysMs) ? form.send.rateLimitRetryDelaysMs.map((n) => Number(n)).filter((n) => Number.isFinite(n)) : DEFAULT_SEND.rateLimitRetryDelaysMs
			};
			if (form.dedup !== void 0) normalized.dedup = {
				ttlMin: Number(form.dedup.ttlMin ?? DEFAULT_DEDUP.ttlMin),
				maxEntries: Number(form.dedup.maxEntries ?? DEFAULT_DEDUP.maxEntries)
			};
			if (form.outbox !== void 0) normalized.outbox = {
				maxItems: Number(form.outbox.maxItems ?? DEFAULT_OUTBOX.maxItems),
				maxAttempts: Number(form.outbox.maxAttempts ?? DEFAULT_OUTBOX.maxAttempts)
			};
			if (form.backup !== void 0) normalized.backup = {
				maxFiles: Number(form.backup.maxFiles ?? DEFAULT_BACKUP.maxFiles),
				maxTotalMB: Number(form.backup.maxTotalMB ?? DEFAULT_BACKUP.maxTotalMB),
				maxFileMB: Number(form.backup.maxFileMB ?? DEFAULT_BACKUP.maxFileMB)
			};
			if (form.sendFile !== void 0) normalized.sendFile = {
				restrictPaths: form.sendFile.restrictPaths !== false,
				extraRoots: lines(form.sendFile.extraRoots ?? []),
				sendPresentedFiles: form.sendFile.sendPresentedFiles !== false,
				maxFiles: Number(form.sendFile.maxFiles ?? DEFAULT_SENDFILE.maxFiles)
			};
			if (form.proactiveDelivery !== void 0) normalized.proactiveDelivery = {
				externalTurns: String(form.proactiveDelivery.externalTurns ?? DEFAULT_PROACTIVE.externalTurns)
			};
			if (form.media !== void 0) normalized.media = {
				enabled: form.media.enabled !== false,
				maxMB: Number(form.media.maxMB ?? DEFAULT_MEDIA.maxMB),
				ttlHours: Number(form.media.ttlHours ?? DEFAULT_MEDIA.ttlHours),
				downloadTimeoutMs: Number(form.media.downloadTimeoutMs ?? DEFAULT_MEDIA.downloadTimeoutMs),
				downloadConcurrency: Number(form.media.downloadConcurrency ?? DEFAULT_MEDIA.downloadConcurrency),
				cleanupIntervalMin: Number(form.media.cleanupIntervalMin ?? DEFAULT_MEDIA.cleanupIntervalMin)
			};
			if (form.ownerPolicy !== void 0) normalized.ownerPolicy = {
				source: String(form.ownerPolicy.source ?? "merge"),
				markOwner: form.ownerPolicy.markOwner !== false
			};
			if (form.ownersByPlatform !== void 0) normalized.ownersByPlatform = {
				qq: lines(Array.isArray(form.ownersByPlatform?.qq) ? form.ownersByPlatform.qq : []),
				onebot11: lines(Array.isArray(form.ownersByPlatform?.onebot11) ? form.ownersByPlatform.onebot11 : []),
				telegram: lines(Array.isArray(form.ownersByPlatform?.telegram) ? form.ownersByPlatform.telegram : []),
				satori: lines(Array.isArray(form.ownersByPlatform?.satori) ? form.ownersByPlatform.satori : [])
			};
			if (form.access === void 0) return normalized;
			return {
				...normalized,
				access: {
					...form.access,
					c2cAllow: lines(form.access.c2cAllow),
					groupAllow: lines(form.access.groupAllow)
				}
			};
		}
		function lines(values) {
			return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
		}
		/**
		* 单个目录的前端校验，规则与服务端一致：绝对路径，或以 `~` / `~/` 开头。
		* 返回错误文案；合法返回 null。这里只为输入体验，服务端仍会独立校验。
		*/
		function extraRootError(value) {
			const path = value.trim();
			if (/[\u0000-\u001f\u007f]/.test(path)) return "目录不能包含控制字符";
			if (path.length > 4096) return "目录过长";
			if (path === "~" || path.startsWith("~/")) return null;
			if (path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\")) return null;
			return "请输入绝对路径，或以 ~ 开头（如 ~/projects）";
		}
		/** 追加一条目录：合法且未重复才加入，否则原样返回并给出错误文案 */
		function addExtraRoot(list, value) {
			const error = extraRootError(value);
			if (error !== null) return {
				roots: [...list],
				error
			};
			const path = value.trim();
			if (list.includes(path)) return {
				roots: [...list],
				error: "该目录已在列表中"
			};
			if (list.length >= 32) return {
				roots: [...list],
				error: `最多添加 32 个目录`
			};
			return {
				roots: [...list, path],
				error: null
			};
		}
		/** 覆盖面过大的目录：整个家目录或根目录，其下所有文件都能被机器人读取并发送 */
		function isBroadRoot(path) {
			return path === "~" || path === "/";
		}
		/** Build the writable difference; account and unrecognized response fields are never submitted. */
		function configPatch(baseline, form) {
			const changed = {};
			for (const key of EDITABLE_KEYS) if (!equal(form[key], baseline[key])) Object.assign(changed, { [key]: form[key] });
			return changed;
		}
		function isConfigDirty(baseline, form) {
			return Object.keys(configPatch(baseline, form)).length > 0;
		}
		/**
		* 设置页把「提供方」「模型」合并成一个输入项，值为 `provider/model`。
		* 只有提供方时保留尾部斜杠（`provider/`），便于继续输入模型名。
		*/
		function modelRefOf(form) {
			const provider = form.provider ?? "";
			return provider === "" ? form.model ?? "" : `${provider}/${form.model ?? ""}`;
		}
		/**
		* 拆回宿主配置的两个键。不含斜杠时视为模型 id（提供方继承 DSH 默认），
		* 空值则两者都继承；模型 id 自身可含斜杠（如 openrouter 的 `deepseek/deepseek-chat`）。
		*/
		function parseModelRef(ref) {
			const trimmed = ref.trim();
			const slash = trimmed.indexOf("/");
			return slash > 0 ? {
				provider: trimmed.slice(0, slash),
				model: trimmed.slice(slash + 1)
			} : {
				provider: "",
				model: trimmed
			};
		}
		/** Refresh untouched fields while preserving local edits, including individual access fields. */
		function rebaseConfig(baseline, form, incoming) {
			const rebased = { ...incoming };
			for (const key of EDITABLE_KEYS) if (key !== "access" && !equal(form[key], baseline[key])) Object.assign(rebased, { [key]: form[key] });
			if (form.ownerPolicy !== void 0 && !equal(form.ownerPolicy, baseline.ownerPolicy)) {
				rebased.ownerPolicy = { ...(incoming.ownerPolicy ?? DEFAULT_OWNER_POLICY), ...form.ownerPolicy };
			}
			if (form.access !== void 0 && !equal(form.access, baseline.access)) {
				const access = { ...incoming.access ?? DEFAULT_ACCESS };
				for (const key of ACCESS_KEYS) if (!equal(form.access[key], baseline.access?.[key])) Object.assign(access, { [key]: form.access[key] });
				rebased.access = access;
			}
			return rebased;
		}
		/** Pick the supported fields so stored browser drafts cannot retain a future secret response field. */
		function configDraft(baseline, form) {
			const pick = (source) => {
				const value = {};
				if (source.appId !== void 0) value.appId = source.appId;
				if (source.accessRevision !== void 0) value.accessRevision = source.accessRevision;
				for (const key of EDITABLE_KEYS) if (source[key] !== void 0) Object.assign(value, { [key]: source[key] });
				return value;
			};
			return {
				baseline: pick(baseline),
				form: pick(form)
			};
		}
		/** Ignore malformed tab storage instead of rendering unchecked field values. */
		function parseConfigDraft(value) {
			const validConfig = (candidate) => {
				if (candidate === null || typeof candidate !== "object") return false;
				const fields = candidate;
				for (const key of [
					"appId",
					"accessRevision",
					"provider",
					"model",
					"preset",
					"groupPrompt",
					"directPrompt",
					"cwd",
					"dataRoot"
				]) if (fields[key] !== void 0 && typeof fields[key] !== "string") return false;
				for (const key of [
					"requireMention",
					"streaming",
					"showToolResults",
					"debug"
				]) if (fields[key] !== void 0 && typeof fields[key] !== "boolean") return false;
				if (fields.messageHandlingMode !== void 0 && !MESSAGE_HANDLING_MODES.includes(String(fields.messageHandlingMode))) return false;
				if (fields.personaCompactAfter !== void 0) {
					const n = Number(fields.personaCompactAfter);
					if (!Number.isFinite(n) || n < 0 || n > 1000) return false;
				}
				/** 数值字段范围：必须与服务端 config-routes.js 的 NUMBER_RANGES 一致 */
				for (const [key, min, max] of [
					["messageSplitMax", 1, 4],
					["textChunkBytes", 100, 3500],
					["sessionIdleTimeout", 0, 86400000],
					["maxQueue", 1, 1000],
					["historyLimit", 0, 200],
					["followupWindowMin", 1, 60],
					["followupMaxTurns", 0, 20],
					["textChunkLimit", 100, 8000],
					["processingTimeoutMs", 10000, 86400000],
					["askTimeoutMs", 10000, 3600000]
				]) {
					if (fields[key] === void 0) continue;
					const n = Number(fields[key]);
					if (!Number.isFinite(n) || !Number.isInteger(n) || n < min || n > max) return false;
				}
				if (fields.replyGate !== void 0 && !["all", "mention", "smart"].includes(String(fields.replyGate))) return false;
				if (fields.replyFormat !== void 0 && !["text", "markdown"].includes(String(fields.replyFormat))) return false;
				if (fields.atStyle !== void 0 && !["new", "legacy"].includes(String(fields.atStyle))) return false;
				if (fields.proactiveDelivery !== void 0) {
					if (fields.proactiveDelivery === null || typeof fields.proactiveDelivery !== "object") return false;
					if (!["off", "c2c", "all"].includes(String(fields.proactiveDelivery.externalTurns))) return false;
				}
				for (const key of [
					"mentionReply",
					"quoteReply",
					"autoSessionTitle",
					"messageSplit",
					"suppressRuntimeContext",
					"toolsRead",
					"toolsWrite",
					"toolsPlay",
					"modulesEnabled",
					"modulesDefaultEnabled",
					"modulesAutoInstall"
				]) if (fields[key] !== void 0 && typeof fields[key] !== "boolean") return false;
				const vision = fields.vision;
				if (vision !== void 0) {
					if (vision === null || typeof vision !== "object" || Array.isArray(vision)) return false;
					const { enabled, provider, model, defaultPrompt, maxBytes, maxTokens, timeoutMs } = vision;
					if (typeof enabled !== "boolean" || typeof provider !== "string" || typeof model !== "string") return false;
					if (defaultPrompt !== void 0 && typeof defaultPrompt !== "string") return false;
					for (const [key, value, min, max] of [["maxBytes", maxBytes, 1024, 52428800], ["maxTokens", maxTokens, 64, 32768], ["timeoutMs", timeoutMs, 1000, 1800000]]) {
						if (value === void 0) continue;
						const n = Number(value);
						if (!Number.isFinite(n) || n < min || n > max) return false;
					}
				}
				const mediaConfig = fields.media;
				if (mediaConfig !== void 0) {
					if (mediaConfig === null || typeof mediaConfig !== "object" || Array.isArray(mediaConfig)) return false;
					if (mediaConfig.enabled !== void 0 && typeof mediaConfig.enabled !== "boolean") return false;
					for (const [key, value, min, max] of [["maxMB", mediaConfig.maxMB, 1, 2000], ["ttlHours", mediaConfig.ttlHours, 0, 8760]]) {
						if (value === void 0) continue;
						const n = Number(value);
						if (!Number.isFinite(n) || n < min || n > max) return false;
					}
				}
				const sendFile = fields.sendFile;
				if (sendFile !== void 0) {
					if (sendFile === null || typeof sendFile !== "object" || Array.isArray(sendFile)) return false;
					const { extraRoots, restrictPaths, sendPresentedFiles, maxFiles } = sendFile;
					if (restrictPaths !== void 0 && typeof restrictPaths !== "boolean") return false;
					if (sendPresentedFiles !== void 0 && typeof sendPresentedFiles !== "boolean") return false;
					if (maxFiles !== void 0) {
						const n = Number(maxFiles);
						if (!Number.isFinite(n) || n < 1 || n > 20) return false;
					}
					if (extraRoots !== void 0 && (!Array.isArray(extraRoots) || !extraRoots.every((entry) => typeof entry === "string"))) return false;
				}
				const ownerPolicy = fields.ownerPolicy;
				if (ownerPolicy !== void 0) {
					if (ownerPolicy === null || typeof ownerPolicy !== "object" || Array.isArray(ownerPolicy)) return false;
					if (!OWNER_SOURCES.includes(String(ownerPolicy.source))) return false;
					if (typeof ownerPolicy.markOwner !== "boolean") return false;
				}
				if (fields.platform !== void 0 && !["qq", "onebot11", "telegram", "satori", "none"].includes(String(fields.platform))) return false;
				if (fields.platformsManaged !== void 0 && typeof fields.platformsManaged !== "boolean") return false;
				if (fields.platforms !== void 0) {
					if (fields.platforms === null || typeof fields.platforms !== "object" || Array.isArray(fields.platforms)) return false;
					for (const pid of ["qq", "onebot11", "telegram", "satori"]) {
						const block = fields.platforms[pid];
						if (block === void 0) continue;
						if (block === null || typeof block !== "object" || Array.isArray(block)) return false;
						if (block.enabled !== void 0 && typeof block.enabled !== "boolean") return false;
						if (block.owners !== void 0 && (!Array.isArray(block.owners) || !block.owners.every((x) => typeof x === "string"))) return false;
						for (const k of ["wsUrl", "token", "selfId", "botToken"]) if (block[k] !== void 0 && typeof block[k] !== "string") return false;
					}
				}
				for (const key of ["onebotWsUrl", "onebotToken", "telegramBotToken", "satoriWsUrl", "satoriToken"]) if (fields[key] !== void 0 && typeof fields[key] !== "string") return false;
				const ownersByPlatform = fields.ownersByPlatform;
				if (ownersByPlatform !== void 0) {
					if (ownersByPlatform === null || typeof ownersByPlatform !== "object" || Array.isArray(ownersByPlatform)) return false;
					for (const key of ["qq", "onebot11", "telegram", "satori"]) if (ownersByPlatform[key] !== void 0 && (!Array.isArray(ownersByPlatform[key]) || !ownersByPlatform[key].every((entry) => typeof entry === "string"))) return false;
				}
				if (fields.access !== void 0) {
					if (fields.access === null || typeof fields.access !== "object") return false;
					const access = fields.access;
					for (const key of ["c2cMode", "groupMode"]) if (![
						"open",
						"allowlist",
						"disabled"
					].includes(String(access[key]))) return false;
					if (access.commandMode !== void 0 && (typeof access.commandMode !== "string" || ![
						"open",
						"allowlist",
						"disabled"
					].includes(access.commandMode))) return false;
					for (const key of ["c2cAllow", "groupAllow"]) if (!Array.isArray(access[key]) || !access[key].every((entry) => typeof entry === "string")) return false;
				}
				return true;
			};
			if (value === null || typeof value !== "object") return void 0;
			const stored = value;
			return validConfig(stored.baseline) && validConfig(stored.form) ? configDraft(stored.baseline, stored.form) : void 0;
		}
		//#endregion
		//#region src/client/slash-command-list.ts
		/** 命令访问面板中的命令清单，内容来自服务端注册表。 */
		function SlashCommandList({ commands }) {
			const [open, setOpen] = (0, react.useState)(false);
			const toggle = (0, react.useCallback)(() => setOpen((value) => !value), []);
			const visible = commands.filter((command) => command.hidden !== true);
			return (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
				className: "imqb-cmd-cmdList",
				icon: (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconChevronDownOutlineRegular),
				title: `支持的斜杠命令（${visible.length} 个）`,
				open,
				expandable: true,
				expandOnRowClick: true,
				previewChevron: false,
				onToggle: toggle
			}, (0, react.createElement)("div", { className: "imqb-cmd-cmdContent" }, visible.length === 0 ? (0, react.createElement)("p", { className: "imqb-cmd-hint" }, "暂无可用命令。") : null, ...["agent", "qqbot"].map((category) => {
				const items = visible.filter((command) => command.category === category);
				if (items.length === 0) return null;
				return (0, react.createElement)("div", {
					className: "imqb-cmd-cmdGroup",
					key: category
				}, (0, react.createElement)("strong", null, category === "agent" ? "通用能力" : "QQ 内置"), ...items.map((command) => (0, react.createElement)("div", {
					className: "imqb-cmd-cmdRow",
					key: command.name
				}, (0, react.createElement)("code", null, `/${command.name}`), command.aliases.length ? (0, react.createElement)("span", { className: "imqb-cmd-hint" }, `（别名 /${command.aliases.join("、/")}）`) : null, command.scope === "owner" ? (0, react.createElement)("span", { className: "imqb-cmd-hint" }, "仅命令白名单") : null, command.scope === "disabled" ? (0, react.createElement)("span", { className: "imqb-cmd-hint" }, "已关闭") : null, (0, react.createElement)("span", { className: "imqb-cmd-hint" }, command.description))));
			})));
		}
		//#endregion
		//#region src/client/combobox-logic.ts
		/**
		* 按宿主声明的输入模态判定模型的图片输入能力。
		* `inputModalities` 缺省表示宿主未声明；显式给出但不含 image 表示明确不支持。
		*/
		function visionCapabilityOf(inputModalities) {
			if (inputModalities === void 0) return "unknown";
			return inputModalities.includes("image") ? "image" : "text";
		}
		/**
		* 模型目录 → 下拉候选：值为「提供方/模型」，id 作次展示，按提供方分组、保持目录原序。
		* 对话模型与视觉模型共用这一套，两个选择器的分组与顺序因此始终一致。
		*
		* @param markVisionCapability 在次展示末尾标注图片输入能力（视觉模型用）
		*/
		function buildCatalogOptions(providers, markVisionCapability) {
			return providers.flatMap((provider) => provider.models.map((model) => {
				const ref = `${provider.id}/${model.id}`;
				let hint = ref;
				if (markVisionCapability) {
					const capability = visionCapabilityOf(model.inputModalities);
					if (capability === "image") hint = `${ref} · 支持图片`;
					else if (capability === "text") hint = `${ref} · 不支持图片`;
				}
				return {
					value: ref,
					label: model.name,
					hint,
					group: provider.name,
					...(model.reasoning ? { reasoning: model.reasoning } : {})
				};
			}));
		}
		/** 对话模型的下拉候选 */
		function chatModelOptions(providers) {
			return buildCatalogOptions(providers, false);
		}
		/**
		 * 思考强度候选：优先用模型自己在目录里声明的 efforts；
		 * 目录没声明时按常见 low/medium/high 兜底（不支持的提供方会忽略或报错，提示里说明）。
		 */
		function reasoningEffortChoices(choices, modelRef) {
			const hit = (choices || []).find((option) => option.value === modelRef);
			const declared = hit && hit.reasoning && Array.isArray(hit.reasoning.efforts)
				? hit.reasoning.efforts.filter((e) => e && e.id)
				: [];
			const fallback = [{ id: "low", name: "低" }, { id: "medium", name: "中" }, { id: "high", name: "高" }];
			const list = declared.length > 0 ? declared : fallback;
			const options = [{ value: "", label: "默认" }];
			for (const e of list) options.push({ value: String(e.id), label: String(e.name || e.id) });
			if (!hit) return { options, help: "先选模型；思考强度由模型/提供方决定，留空跟随默认。" };
			if (declared.length === 0) return { options, help: "模型目录未声明思考强度，按常见 low / medium / high 提供；不支持的模型可能被提供方忽略或报错。" };
			return { options, help: "由模型目录声明；留空跟随模型默认（当前模型可选 " + declared.map((e) => String(e.name || e.id)).join(" / ") + "）。" };
		}
		/**
		* 视觉模型的下拉候选：与对话模型同样的分组与顺序，只在次展示里标注图片输入能力。
		*
		* 明确不支持的只标注、不禁用：宿主模型配置界面不暴露 `input` 字段，经界面添加的视觉模型
		* 可能仍声明为纯文本，插件启动时会把 `input` 补成 `[text, image]`。
		*/
		function visionModelOptions(providers) {
			return buildCatalogOptions(providers, true);
		}
		/** 按输入过滤选项：label / value / hint 大小写不敏感包含匹配 */
		function filterComboboxOptions(options, query) {
			const q = query.trim().toLowerCase();
			if (q === "") return [...options];
			return options.filter((option) => `${option.label} ${option.value} ${option.hint ?? ""}`.toLowerCase().includes(q));
		}
		/** 高亮位移（循环、跳过禁用项）；无可选项返回 -1 */
		function moveHighlight(options, current, delta) {
			const enabled = options.flatMap((option, index) => option.disabled === true ? [] : [index]);
			if (enabled.length === 0) return -1;
			if (current < 0) return delta === 1 ? enabled[0] : enabled[enabled.length - 1];
			const position = enabled.indexOf(current);
			return enabled[position < 0 ? 0 : (position + delta + enabled.length) % enabled.length];
		}
		/**
		* 展开时的可见行。
		*
		* `query === null` 表示本次展开用户尚未输入——显示全部选项（含「继承」空项），
		* 高亮定位当前值；只有主动输入后才按输入过滤。避免"选完值再次展开只剩该项"。
		*/
		function comboboxRows(options, inheritLabel, query) {
			const all = inheritLabel === void 0 ? [...options] : [{
				value: "",
				label: inheritLabel
			}, ...options];
			return query === null ? all : filterComboboxOptions(all, query);
		}
		//#endregion
		//#region src/client/combobox-field.ts
		/**
		* 可输入 + 下拉建议的组合框（设置页的模型 / Agent 预设）。
		*
		* 与纯 select 的区别：宿主目录只是建议（catalog membership is advisory），
		* 任意 id 手输合法，因此输入值不受选项限制，下拉只负责快速选择。
		*
		* 交互：点击或输入展开；↑↓ 移动高亮（跳过禁用项、循环）；Enter / Tab 选中
		* 高亮项；Esc 或点击外部关闭；高亮行自动滚入视区。
		*/
		/** 点击面板外部关闭（与宿主浮层一致的指针语义；不依赖宿主内部 hook 的版本） */
		function useDismissOnOutsidePointer(root, open, setOpen) {
			(0, react.useEffect)(() => {
				if (!open) return;
				const onPointerDown = (event) => {
					if (event.target instanceof Node && root.current?.contains(event.target) !== true) setOpen(false);
				};
				document.addEventListener("pointerdown", onPointerDown);
				return () => document.removeEventListener("pointerdown", onPointerDown);
			}, [
				root,
				open,
				setOpen
			]);
		}
		function ComboboxField({ id, label, value, options, placeholder, inheritLabel, loading = false, disabled = false, help, panelNotice, onChange }) {
			const [open, setOpen] = (0, react.useState)(false);
			const [active, setActive] = (0, react.useState)(-1);
			/** 用户主动移动过高亮：Tab 才在本字段内结算，否则保持原生焦点前进 */
			const [moved, setMoved] = (0, react.useState)(false);
			/** 本次展开的过滤词；null = 尚未输入，显示全部选项（不按已填值过滤） */
			const [query, setQuery] = (0, react.useState)(null);
			const rootRef = (0, react.useRef)(null);
			const listRef = (0, react.useRef)(null);
			useDismissOnOutsidePointer(rootRef, open, setOpen);
			const rows = (0, react.useMemo)(() => comboboxRows(options, inheritLabel, query), [
				inheritLabel,
				options,
				query
			]);
			(0, react.useEffect)(() => {
				if (!open) {
					setActive(-1);
					setMoved(false);
					setQuery(null);
					return;
				}
				const current = rows.findIndex((row) => row.value === value && row.disabled !== true);
				setActive(current >= 0 ? current : moveHighlight(rows, -1, 1));
			}, [
				open,
				rows,
				value
			]);
			(0, react.useEffect)(() => {
				if (!open || active < 0) return;
				listRef.current?.querySelector("[data-active=\"true\"]")?.scrollIntoView({ block: "nearest" });
			}, [open, active]);
			const select = (0, react.useCallback)((row) => {
				if (row.disabled === true) return;
				onChange(row.value);
				setQuery(null);
				setOpen(false);
			}, [onChange]);
			const onKeyDown = (0, react.useCallback)((event) => {
				switch (event.key) {
					case "ArrowDown":
						event.preventDefault();
						setOpen(true);
						setMoved(true);
						setActive((current) => moveHighlight(rows, current, 1));
						return;
					case "ArrowUp":
						event.preventDefault();
						setOpen(true);
						setMoved(true);
						setActive((current) => moveHighlight(rows, current, -1));
						return;
					case "Enter": {
						const row = rows[active];
						if (open && row !== void 0 && row.disabled !== true) {
							event.preventDefault();
							select(row);
							return;
						}
						setOpen(false);
						return;
					}
					case "Tab": {
						const row = rows[active];
						if (open && moved && row !== void 0 && row.disabled !== true) {
							event.preventDefault();
							select(row);
						} else if (open) setOpen(false);
						return;
					}
					case "Escape":
						if (open) {
							event.preventDefault();
							setOpen(false);
						}
						return;
				}
			}, [
				active,
				moved,
				open,
				rows,
				select
			]);
			return (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: id
			}, label), (0, react.createElement)("div", {
				className: "imqb-combo",
				ref: rootRef
			}, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				id,
				value,
				placeholder,
				disabled,
				className: "imqb-combo-input",
				autoComplete: "off",
				role: "combobox",
				"aria-expanded": open,
				"aria-controls": `${id}-listbox`,
				"aria-autocomplete": "list",
				"aria-activedescendant": open && active >= 0 ? `${id}-opt-${active}` : void 0,
				onClick: () => setOpen(true),
				onChange: (event) => {
					onChange(event.target.value);
					setQuery(event.target.value);
					setOpen(true);
				},
				onKeyDown
			}), open ? (0, react.createElement)("div", {
				className: "imqb-combo-panel",
				id: `${id}-listbox`,
				role: "listbox",
				ref: listRef
			}, panelNotice === void 0 ? null : (0, react.createElement)("div", {
				className: "imqb-combo-notice",
				role: "status"
			}, panelNotice), loading ? (0, react.createElement)(Skeleton, { rows: 2 }) : rows.length === 0 ? (0, react.createElement)("div", { className: "imqb-combo-empty" }, "无可选项，可直接输入") : rows.map((row, index) => (0, react.createElement)(react.Fragment, { key: row.value === "" ? "\0inherit" : row.value }, row.group !== void 0 && row.group !== "" && row.group !== rows[index - 1]?.group ? (0, react.createElement)("div", {
				className: "imqb-combo-group",
				role: "presentation"
			}, row.group) : null, (0, react.createElement)("div", {
				id: `${id}-opt-${index}`,
				role: "option",
				"aria-selected": index === active,
				"data-active": index === active ? "true" : void 0,
				className: [
					"imqb-combo-option",
					index === active ? "imqb-combo-option--active" : "",
					row.disabled === true ? "imqb-combo-option--disabled" : ""
				].filter(Boolean).join(" "),
				onMouseEnter: () => {
					setMoved(true);
					setActive(index);
				},
				onMouseDown: (event) => event.preventDefault(),
				onClick: () => select(row)
			}, (0, react.createElement)("span", { className: "imqb-combo-option-main" }, (0, react.createElement)("span", { className: "imqb-combo-option-label" }, row.label), row.hint !== void 0 && row.hint !== "" && row.hint !== row.label ? (0, react.createElement)("span", { className: "imqb-combo-option-hint" }, row.hint) : null), row.disabled === true ? (0, react.createElement)("span", { className: "imqb-combo-option-badge" }, row.disabledReason ?? "不可用") : row.value === value ? (0, react.createElement)("span", {
				className: "imqb-combo-option-check",
				"aria-hidden": "true"
			}, "✓") : null)))) : null), help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		//#endregion
		//#region src/client/path-list-field.ts
		/**
		* 目录清单字段 — 已添加的目录逐条展示，底部单行输入追加。
		*
		* 相比多行文本框：一条目录一行、可单独移除，不必在长文本里定位；
		* 格式错误在输入处就地提示，不用等到保存才被服务端拒绝。
		*
		* 交互：输入后回车或点「添加」追加；输入框内的回车只做追加，不会触发表单保存。
		* 校验规则与服务端一致（见 config-form-state.ts 的 extraRootError）。
		*/
		function PathListField({ id, label, values, placeholder = "", disabled = false, help, broadWarning, onChange }) {
			const [draft, setDraft] = (0, react.useState)("");
			const [error, setError] = (0, react.useState)(null);
			const inputRef = (0, react.useRef)(null);
			const errorId = (0, react.useId)();
			const add = () => {
				const value = draft.trim();
				if (value === "") return;
				const next = addExtraRoot(values, value);
				if (next.error !== null) {
					setError(next.error);
					return;
				}
				onChange(next.roots);
				setDraft("");
				setError(null);
				inputRef.current?.focus();
			};
			const onKeyDown = (event) => {
				if (event.key !== "Enter") return;
				event.preventDefault();
				add();
			};
			const hasBroad = values.some(isBroadRoot);
			return (0, react.createElement)("div", { className: "imqb-cfg-field" + (hasBroad ? " imqb-cfg-field--danger" : "") }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: id
			}, label), values.length === 0 ? null : (0, react.createElement)("ul", {
				className: "imqb-list",
				"aria-label": label
			}, values.map((path) => (0, react.createElement)("li", {
				className: "imqb-listItem",
				key: path
			}, (0, react.createElement)("code", {
				className: "imqb-listItemPath",
				title: path
			}, path), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				type: "button",
				disabled,
				className: "imqb-listRemove",
				"aria-label": `移除目录 ${path}`,
				title: "移除",
				onClick: () => {
					onChange(values.filter((entry) => entry !== path));
					setError(null);
				}
			}, "移除")))), (0, react.createElement)("div", { className: "imqb-listAdd" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				ref: inputRef,
				id,
				value: draft,
				placeholder,
				disabled,
				className: "imqb-listInput",
				autoComplete: "off",
				spellCheck: false,
				"aria-invalid": error === null ? void 0 : true,
				"aria-describedby": error === null ? void 0 : errorId,
				onChange: (event) => {
					setDraft(event.target.value);
					if (error !== null) setError(null);
				},
				onKeyDown
			}), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				type: "button",
				disabled: disabled || draft.trim() === "",
				onClick: add
			}, "添加")), error === null ? null : (0, react.createElement)("p", {
				className: "imqb-listError",
				id: errorId,
				role: "alert"
			}, error), hasBroad && broadWarning !== void 0 ? (0, react.createElement)("p", {
				className: "imqb-cfg-hint imqb-listWarning",
				role: "alert"
			}, broadWarning) : help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		//#endregion
		//#region src/shared/pairing-protocol.ts
		const PAIR_PURPOSE_LABEL = {
			owner: "主人名单",
			"allow-c2c": "私聊白名单",
			"allow-group": "群白名单"
		};
		/** 主人来源标签（与 shared/owner-policy.js 的 ownerSourceOf 返回值一致） */
		const OWNER_SOURCE_TAG = {
			config: "配置文件",
			members: "面板名单",
			both: "配置 + 名单"
		};
		function formatWhitelistEntry(openid, nickname) {
			const name = nickname.trim();
			if (!name) return openid;
			return openid + ":" + (/[,，;；"\r\n]/.test(name) ? JSON.stringify(name) : name);
		}
		//#endregion
		//#region src/client/whitelist-export.ts
		function whitelistEntries(members) {
			const entries = /* @__PURE__ */ new Map();
			for (const { openid, nickname } of members) {
				if (entries.has(openid)) continue;
				entries.set(openid, formatWhitelistEntry(openid, nickname));
			}
			return [...entries.values()].join("\n");
		}
		/** Quote CSV fields and neutralize spreadsheet formulas in editable display names. */
		function whitelistCsv(members, purpose) {
			const field = (value) => {
				return `"${(/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value).replace(/"/g, "\"\"")}"`;
			};
			return "﻿" + [[
				"昵称",
				"OpenID",
				"名单类型"
			], ...members.map((member) => [
				member.nickname,
				member.openid,
				PAIR_PURPOSE_LABEL[purpose]
			])].map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
		}
		function downloadWhitelist(members, purpose) {
			const url = URL.createObjectURL(new Blob([whitelistCsv(members, purpose)], { type: "text/csv;charset=utf-8" }));
			const anchor = document.createElement("a");
			anchor.href = url;
			anchor.download = `qq-${purpose}-whitelist.csv`;
			document.body.appendChild(anchor);
			anchor.click();
			anchor.remove();
			setTimeout(() => URL.revokeObjectURL(url), 1e3);
		}
		//#endregion
		//#region src/client/pairing-results.ts
		/** Keep the window's order and avoid counting repeated claims as new additions. */
		function mergePairResults(previous, incoming) {
			const results = new Map(previous.map((result) => [result.openid, result]));
			for (const result of incoming) {
				const key = result.openid;
				const prior = results.get(key);
				results.set(key, {
					...result,
					state: prior?.state === "added" && result.state === "existing" ? "added" : result.state
				});
			}
			return [...results.values()];
		}
		//#endregion
		//#region src/client/qq-pairing.ts
		/**
		* 配对码认领 UI —— 有效期内连续添加，在窗口内展示本次结果。
		*
		* 流程：Web 生成码 → 用户在 QQ 直接发送该码 → 机器人识别并写名单。
		* 本组件只负责 Web 端的码展示与已认领列表；真正的 openid 绑定在服务端完成。
		*/
		/** 配对状态轮询间隔：进行中的配对码需要实时反映「已认领」。 */
		const POLL_MS = 2e3;
		function usePairStatus(active, live) {
			const [status, setStatus] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)(null);
			const [tick, setTick] = (0, react.useState)(0);
			const reload = (0, react.useCallback)(() => setTick((n) => n + 1), []);
			(0, react.useEffect)(() => {
				if (!active) return;
				let stopped = false;
				const load = () => {
					rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairStatus).then((s) => {
						if (!stopped) {
							setStatus(s);
							setError(null);
						}
					}).catch((c) => {
						if (stopped) return;
						const msg = c instanceof Error ? c.message : "";
						setError(msg || "读取认领状态失败");
					});
				};
				load();
				if (!live) return () => {
					stopped = true;
				};
				const timer = setInterval(() => {
					if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
					load();
				}, POLL_MS);
				return () => {
					stopped = true;
					clearInterval(timer);
				};
			}, [
				active,
				live,
				tick
			]);
			return {
				status,
				error,
				reload
			};
		}
		/** 单个用途的认领面板：生成码 / 展示进行中的码 / 已认领成员列表（可撤销）。 */
		function PairClaimPanel({ purpose, title, description, hint, enabled = true, onChange }) {
			usePairingStyles();
			const [code, setCode] = (0, react.useState)(null);
			const [addOpen, setAddOpen] = (0, react.useState)(false);
			const { status, error, reload } = usePairStatus(enabled, addOpen && code !== null);
			const members = status === null ? [] : purpose === "owner" ? status.owners : purpose === "allow-group" ? status.allowGroup : status.allowC2c;
			const [busy, setBusy] = (0, react.useState)(false);
			const [msg, setMsg] = (0, react.useState)(null);
			const [manualOpenid, setManualOpenid] = (0, react.useState)("");
			const [manualOpen, setManualOpen] = (0, react.useState)(false);
			const [results, setResults] = (0, react.useState)([]);
			const [windowCodes, setWindowCodes] = (0, react.useState)([]);
			const [codeEnded, setCodeEnded] = (0, react.useState)(false);
			const [editing, setEditing] = (0, react.useState)(null);
			const [copied, setCopied] = (0, react.useState)(false);
			const [confirmRevoke, setConfirmRevoke] = react.useState("");
			const copyPairCode = (0, react.useCallback)(async (value) => {
				try {
					await (globalThis.navigator?.clipboard?.writeText?.(value) ?? Promise.reject(/* @__PURE__ */ new Error("no clipboard")));
					setCopied(true);
					setTimeout(() => setCopied(false), 1500);
				} catch {}
			}, []);
			const copyOpenIds = async (value, message = "OpenID 已复制。") => {
				try {
					if (!globalThis.navigator?.clipboard?.writeText) throw new Error("剪贴板不可用，请选择 OpenID 手动复制。");
					await globalThis.navigator.clipboard.writeText(value);
					setMsg(message);
				} catch (error) {
					setMsg(error instanceof Error ? error.message : "复制失败，请选择 OpenID 手动复制。");
				}
			};
			const codeSeen = (0, react.useRef)(false);
			(0, react.useEffect)(() => {
				if (code === null || status === null) {
					codeSeen.current = false;
					return;
				}
				const incoming = status.challenges.filter((challenge) => windowCodes.includes(challenge.code)).flatMap((challenge) => challenge.claims);
				if (incoming.length) setResults((previous) => mergePairResults(previous, incoming));
				if (status.challenges.some((c) => c.code === code.code)) {
					codeSeen.current = true;
					return;
				}
				if (codeSeen.current) {
					codeSeen.current = false;
					const expired = Date.now() > code.expiresAt;
					setCodeEnded(true);
					if (expired) setMsg("配对码已过期，请重新生成");
					else {
						setMsg("配对码已结束，请核对名单；未加入时请重新生成。");
						onChange?.();
					}
				}
			}, [
				status,
				code,
				windowCodes,
				onChange
			]);
			if (!enabled) return (0, react.createElement)("div", { className: "imqb-pair" }, (0, react.createElement)("div", { className: "imqb-pairHeader" }, (0, react.createElement)("div", { className: "imqb-pairTitle" }, (0, react.createElement)("strong", null, title))), (0, react.createElement)("p", { className: "imqb-pairHint" }, "先完成 QQ 机器人绑定，才能配置认领。"));
			const issue = () => {
				if (busy) return;
				setBusy(true);
				setMsg(null);
				rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairIssue, {
					purpose,
					previousCode: code?.code
				}).then((r) => {
					setResults((previous) => mergePairResults(previous, r.previousClaims));
					setCode({
						code: r.code,
						expiresAt: r.expiresAt
					});
					setCodeEnded(false);
					codeSeen.current = false;
					setWindowCodes((previous) => [...previous, r.code]);
					reload();
				}).catch((c) => setMsg(c instanceof Error ? c.message : "生成配对码失败")).finally(() => setBusy(false));
			};
			const revoke = (openid) => {
				if (busy) return;
				setBusy(true);
				setMsg(null);
				rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairRevoke, {
					purpose,
					openid
				}).then(() => {
					reload();
					onChange?.();
				}).catch((c) => setMsg(c instanceof Error ? c.message : "移除失败")).finally(() => setBusy(false));
			};
			const saveRename = (openid, nickname) => {
				if (busy) return;
				setBusy(true);
				setMsg(null);
				rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairRename, {
					openid,
					nickname
				}).then(() => {
					setEditing(null);
					reload();
					onChange?.();
				}).catch((c) => setMsg(c instanceof Error ? c.message : "修改失败")).finally(() => setBusy(false));
			};
			const addManual = () => {
				if (busy || !manualOpenid.trim()) return;
				setBusy(true);
				setMsg(null);
				rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairManual, {
					purpose,
					openid: manualOpenid
				}).then((r) => {
					setManualOpenid(r.errors.map((error) => error.input).join("\n"));
					setResults((previous) => mergePairResults(previous, r.results));
					setMsg(r.errors.length ? r.errors.map((error) => `${error.input}：${error.message}`).join("\n") : null);
					reload();
					onChange?.();
				}).catch((c) => setMsg(c instanceof Error ? c.message : "添加失败")).finally(() => setBusy(false));
			};
			const secs = code ? Math.max(0, Math.round((code.expiresAt - Date.now()) / 1e3)) : 0;
			const openAdd = () => {
				setAddOpen(true);
				setMsg(null);
				setResults([]);
				setWindowCodes([]);
				setManualOpenid("");
				setManualOpen(false);
				issue();
			};
			const finish = () => {
				if (busy) return;
				if (code === null) {
					setAddOpen(false);
					return;
				}
				setBusy(true);
				setMsg(null);
				rpcCall(ACCOUNT_RPC_ENDPOINT, ACCOUNT_METHODS.pairEnd, {
					purpose,
					code: code.code
				}).then(() => {
					setAddOpen(false);
					setCode(null);
					codeSeen.current = false;
					reload();
					onChange?.();
				}).catch((error) => setMsg(error instanceof Error ? error.message : "结束配对失败，请重试")).finally(() => setBusy(false));
			};
			return (0, react.createElement)("div", { className: "imqb-pair" }, (0, react.createElement)("div", { className: "imqb-pairHeader" }, (0, react.createElement)("div", { className: "imqb-pairTitle" }, (0, react.createElement)("strong", null, title), status ? (0, react.createElement)("span", { className: "imqb-pairCount" }, `(${members.length})`) : null), (0, react.createElement)("div", { className: "imqb-pairToolbar" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				icon: (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconPlusOutlineRegular, { size: 14 }),
				disabled: busy,
				onClick: openAdd
			}, "添加"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				icon: (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconCopyOutlineRegular, { size: 14 }),
				"aria-label": `复制${title}全部 OpenID 和昵称`,
				title: "每行一个 OpenID:昵称，可直接粘贴到批量添加",
				disabled: members.length === 0 || status === null || error !== null,
				onClick: () => {
					copyOpenIds(whitelistEntries(members), "名单已复制（OpenID:昵称，每行一个）。");
				}
			}, "复制全部"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				icon: (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconDownloadOutlineRegular, { size: 14 }),
				disabled: members.length === 0 || status === null || error !== null,
				onClick: () => {
					try {
						downloadWhitelist(members, purpose);
					} catch (error) {
						setMsg(error instanceof Error ? error.message : "导出失败");
					}
				}
			}, "导出 CSV"))), description ? (0, react.createElement)("p", { className: "imqb-pairHint" }, description) : null, hint ? (0, react.createElement)("p", { className: "imqb-pairHint" }, hint) : null, msg ? (0, react.createElement)("p", {
				className: "imqb-pairHint",
				role: "status"
			}, msg) : null, error ? (0, react.createElement)("p", {
				className: "imqb-pairError",
				role: "alert"
			}, error) : null, members.length === 0 ? (0, react.createElement)("p", { className: "imqb-pairHint" }, "尚未添加任何成员。") : (0, react.createElement)("ul", { className: "imqb-pairMembers" }, ...members.map((m) => {
				const isEditing = editing?.openid === m.openid;
				return (0, react.createElement)("li", {
					className: "imqb-pairMember",
					key: `${m.openid}:${m.scene}`
				}, (0, react.createElement)("div", { className: "imqb-pairMemberMain" }, (0, react.createElement)("span", { className: "imqb-pairMemberName" }, m.nickname || "（未命名）"), purpose === "owner" ? (0, react.createElement)("span", { className: "imqb-pairMemberMeta" }, (m.scene === "group" ? `群成员${m.sceneName ? ` · ${m.sceneName}` : ""}` : "私聊用户") + (m.source ? ` · ${OWNER_SOURCE_TAG[m.source] || m.source}` : "")) : null, (0, react.createElement)("div", { className: "imqb-pairIdentity" }, (0, react.createElement)("code", { className: "imqb-pairMemberOpenId" }, m.openid), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					className: "imqb-pairCopy",
					disabled: busy,
					"aria-label": `复制 ${m.nickname || m.openid} 的 OpenID`,
					title: "复制 OpenID",
					onClick: () => {
						copyOpenIds(m.openid);
					}
				}, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconCopyOutlineRegular, { size: 14 })))), isEditing ? (0, react.createElement)("div", { className: "imqb-pairMemberEdit" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
					value: editing.nickname,
					disabled: busy,
					placeholder: "昵称",
					"aria-label": "修改昵称",
					onChange: (e) => setEditing({
						openid: m.openid,
						nickname: e.currentTarget.value
					})
				}), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					size: "sm",
					disabled: busy,
					onClick: () => saveRename(m.openid, editing.nickname)
				}, "保存"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					disabled: busy,
					onClick: () => setEditing(null)
				}, "取消")) : (0, react.createElement)("div", { className: "imqb-pairMemberActions" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					size: "sm",
					disabled: busy,
					onClick: () => setEditing({
						openid: m.openid,
						nickname: m.nickname
					})
				}, "改名"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					disabled: busy,
					onClick: () => setConfirmRevoke(m.openid)
				}, "移除"), confirmRevoke === m.openid ? (0, react.createElement)(react.Fragment, null,
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm", className: "imqb-danger-fill", disabled: busy,
						onClick: () => { setConfirmRevoke(""); revoke(m.openid); }
					}, "确认移除"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost", size: "sm", disabled: busy,
						onClick: () => setConfirmRevoke("")
					}, "取消")) : null));
			})), addOpen ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				title: `添加${title}`,
				closeLabel: "关闭并停止配对",
				onClose: finish,
				className: "imqb-pairModal",
				footer: (0, react.createElement)("div", { className: "imqb-pairFooter" }, (0, react.createElement)("span", { className: "imqb-pairHint" }, "完成后配对码失效，已添加的成员保留。"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					size: "sm",
					disabled: busy,
					onClick: finish
				}, "完成")),
				children: (0, react.createElement)("div", { className: "imqb-pairDialog" }, (0, react.createElement)("p", { className: "imqb-pairHint" }, purpose === "allow-group" ? "在需要添加的群里 @机器人后发送此码，有效期内可连续添加多个群。" : "让需要添加的用户在私聊里发送此码，有效期内可连续添加多人。"), code ? (0, react.createElement)("div", { className: "imqb-pairCodeCard" }, (0, react.createElement)("div", { className: "imqb-pairCodeMain" }, (0, react.createElement)("code", { className: "imqb-pairCodeValue" }, code.code), (0, react.createElement)("span", { className: "imqb-pairCodeMeta" }, codeEnded || secs === 0 ? "已结束，请重新生成" : `剩余 ${Math.floor(secs / 60).toString().padStart(2, "0")}:${(secs % 60).toString().padStart(2, "0")}`)), (0, react.createElement)("div", { className: "imqb-pairCodeActions" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					size: "sm",
					disabled: busy || codeEnded || secs === 0,
					onClick: () => {
						copyPairCode(code.code);
					}
				}, copied ? "已复制" : "复制配对码"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary",
					size: "sm",
					disabled: busy,
					onClick: issue
				}, busy ? "生成中…" : "重新生成"))) : (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					size: "sm",
					disabled: busy,
					onClick: issue
				}, busy ? "生成中…" : "生成配对码"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					title: `通过 OpenID 批量添加（非${purpose === "allow-group" ? "群号" : " QQ 号"}）`,
					icon: (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconChevronDownOutlineRegular),
					open: manualOpen,
					expandable: true,
					expandOnRowClick: true,
					previewChevron: false,
					onToggle: () => setManualOpen((value) => !value)
				}, (0, react.createElement)("div", { className: "imqb-pairManual" }, (0, react.createElement)("p", { className: "imqb-pairHint" }, "用户 OpenID 不是 QQ 号，群 OpenID 也不是群号，不能直接填写 QQ 号或群号。请使用当前机器人对应的 OpenID；没有 OpenID 时，请使用上方配对码添加。"), (0, react.createElement)("p", { className: "imqb-pairHint" }, "每行一个 OpenID 或 OpenID:昵称。简单条目也可用逗号分隔；昵称含逗号时用双引号包住。"), (0, react.createElement)("pre", { className: "imqb-pairExample" }, "ABCD1234EFGH:小明\nWXYZ5678:Alice Zhang"), (0, react.createElement)("textarea", {
					className: "imqb-pairTextarea",
					rows: 4,
					value: manualOpenid,
					disabled: busy,
					"aria-label": `${title} openID 列表`,
					placeholder: "OpenID 或 OpenID:昵称，每行一个；不能填写 QQ 号或群号",
					onChange: (e) => setManualOpenid(e.currentTarget.value)
				}), (0, react.createElement)("div", { className: "imqb-pairToolbar" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline",
					size: "sm",
					disabled: busy || manualOpenid.trim() === "",
					onClick: () => {
						addManual();
					}
				}, "添加"), (0, react.createElement)("span", { className: "imqb-pairHint" }, "添加后可继续填写，配对码保持有效。")))), (0, react.createElement)("section", {
					className: "imqb-pairResults",
					"aria-label": "本次添加结果"
				}, (0, react.createElement)("h4", { className: "imqb-pairSectionTitle" }, `本次添加结果（${results.filter((result) => result.state === "added").length} 项新增）`), results.length === 0 ? (0, react.createElement)("p", { className: "imqb-pairHint" }, "等待认领，成功结果会显示在这里。") : null, (0, react.createElement)("ul", {
					className: "imqb-pairResultList",
					"aria-live": "polite"
				}, ...results.map((result) => (0, react.createElement)("li", {
					className: "imqb-pairResult",
					key: `${result.scene}:${result.openid}`
				}, (0, react.createElement)("div", { className: "imqb-pairResultTitle" }, (0, react.createElement)("span", { className: "imqb-pairMemberName" }, result.nickname || (result.scene === "group" ? "未命名群聊" : "未命名用户")), (0, react.createElement)("span", { className: "imqb-pairResultState" }, result.state !== "revoked" ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconCheckOutlineRegular, { size: 14 }) : null, result.state === "added" ? "已添加" : result.state === "existing" ? "已在名单中" : "已移除")), (0, react.createElement)("div", { className: "imqb-pairIdentity" }, (0, react.createElement)("code", { className: "imqb-pairMemberOpenId" }, result.openid), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "ghost",
					size: "sm",
					className: "imqb-pairCopy",
					"aria-label": `复制 ${result.nickname || result.openid} 的 OpenID`,
					onClick: () => {
						copyOpenIds(result.openid);
					}
				}, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.IconCopyOutlineRegular, { size: 14 }))))))), msg ? (0, react.createElement)("p", {
					className: "imqb-pairHint",
					role: "status"
				}, msg) : null, error ? (0, react.createElement)("p", {
					className: "imqb-pairError",
					role: "alert"
				}, error) : null)
			}) : null);
		}
		//#endregion
		//#region src/client/config-panel.ts
		/**
		* QQ 机器人配置面板 — 必要配置的 UI 编辑
		*
		* 使用宿主公共 Switch、SegmentedControl、Button 与目录菜单；多行草稿保留普通 textarea。
		*
		* 数据流：GET /qqbot/im-qqbot/config 回显当前生效配置（appSecret
		* 已由宿主剔除）→ 表单编辑 → dirty diff → POST 仅提交变更键 →
		* 宿主白名单 + Schema 校验 → 最小写入 profile patch → HMR 重载生效。
		*
		* 保留上游的回复、模型与提示词设置，并管理账号访问范围。
		*/
		/** 访问模式分段选择行 */
		function SegmentedRow({ label, help, value, options, onChange, disabled = false, warn = false }) {
			return (0, react.createElement)("div", { className: "imqb-cfg-field" + (warn ? " imqb-cfg-field--warn" : "") }, (0, react.createElement)("div", { className: "imqb-cfg-head" }, (0, react.createElement)("span", { className: "imqb-cfg-label" }, label), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
				id: `imqq-access-${label}`,
				value,
				options,
				onChange,
				label,
				disabled
			})), help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		/**
		* 布尔开关行（label + Switch + 帮助文案）。
		*
		* tone="warn" 用于「关掉会让某个能力静默失效」的字段，
		* tone="danger" 用于「关掉会削弱安全边界」的字段（如写工具、运行时上下文抑制）。
		*/
		function BooleanRow({ fieldKey, label, checked, help, tone, disabled = false, onChange }) {
			return (0, react.createElement)("div", {
				className: "imqb-cfg-field" + (tone === void 0 ? "" : " imqb-cfg-field--" + tone)
			}, (0, react.createElement)("div", { className: "imqb-cfg-head" }, (0, react.createElement)("span", { className: "imqb-cfg-label" }, label), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
				label,
				checked,
				disabled,
				onChange
			})), help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		/**
		* 数字输入行。
		*
		* 表单里存的必须是数字（服务端 ConfigSchema 是 number 类型，传字符串会被拒），
		* 但输入过程中会出现 "" / "3." 这类中间态。做法：本地保留输入原文，
		* 只有解析成范围内的整数时才提交到表单；非法时只提示、不提交，
		* 保存按钮按下时表单里仍是上一个合法值，不会被服务端打回。
		*
		* 范围与服务端 config-routes.js 的 NUMBER_RANGES、config.js 的 min/max 三处一致。
		*/
		function NumberRow({ fieldKey, label, value, min, max, step = 1, unit = "", help, tone, disabled = false, onChange }) {
			const [text, setText] = (0, react.useState)(value === void 0 || value === null ? "" : String(value));
			const [invalid, setInvalid] = (0, react.useState)(false);
			(0, react.useEffect)(() => {
				// 外部值变化（刷新配置 / 撤销修改）时同步输入框
				setText(value === void 0 || value === null ? "" : String(value));
				setInvalid(false);
			}, [value]);
			const commit = (raw) => {
				setText(raw);
				const trimmed = raw.trim();
				const n = Number(trimmed);
				const ok = trimmed !== "" && Number.isFinite(n) && Number.isInteger(n) && n >= min && n <= max;
				setInvalid(!ok);
				// 只有合法整数才写回表单：非法中间态留在输入框里，不进草稿
				if (ok) onChange(n);
			};
			return (0, react.createElement)("div", {
				className: "imqb-cfg-field" + (tone === void 0 ? "" : " imqb-cfg-field--" + tone)
			}, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: "imqq-" + fieldKey
			}, label), (0, react.createElement)("div", { className: "imqb-cfg-numRow" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				id: "imqq-" + fieldKey,
				className: "imqb-cfg-input",
				type: "number",
				inputMode: "numeric",
				min,
				max,
				step,
				value: text,
				disabled,
				onChange: (event) => commit(event.target.value)
			}), unit === "" ? null : (0, react.createElement)("span", { className: "imqb-cfg-unit" }, unit)), invalid ? (0, react.createElement)("p", {
				className: "imqb-cfg-hint imqb-cfg-hint--error",
				role: "alert"
			}, `请输入 ${min} 到 ${max} 之间的整数；当前值不会保存`) : help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		const MODE_OPTIONS = [
			{
				value: "open",
				label: "所有人"
			},
			{
				value: "allowlist",
				label: "白名单"
			},
			{
				value: "disabled",
				label: "关闭"
			}
		];
		/** 会话忙时新消息的处理方式（默认由 ConfigSchema 与表单共同兜底为 queue） */
		const MESSAGE_HANDLING_OPTIONS = [{
			value: "queue",
			label: "排队"
		}, {
			value: "interrupt",
			label: "插话"
		}];
		const DRAFT_STORAGE_KEY = "im-qqbot/config-draft/v1";
		function storedDraft() {
			try {
				const text = sessionStorage.getItem(DRAFT_STORAGE_KEY);
				return text === null ? void 0 : parseConfigDraft(JSON.parse(text));
			} catch (_error) {
				return;
			}
		}
		/** Keep an edited form through a client reload without storing credential fields. */
		function storeDraft(draft) {
			try {
				if (isConfigDirty(draft.baseline, draft.form)) sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(configDraft(draft.baseline, draft.form)));
				else sessionStorage.removeItem(DRAFT_STORAGE_KEY);
			} catch (_error) {}
		}
		function matchesSavedConfig(config, expected) {
			return config.appId === expected.appId && !isConfigDirty(config, {
				...config,
				...expected.changed
			});
		}
		function waitForReadback(signal, delay) {
			return new Promise((resolve) => {
				const finish = () => {
					clearTimeout(timer);
					signal.removeEventListener("abort", finish);
					resolve();
				};
				const timer = setTimeout(finish, delay);
				signal.addEventListener("abort", finish, { once: true });
				if (signal.aborted) finish();
			});
		}
		/** HMR can briefly serve the old plugin fiber after its profile patch was written. */
		async function confirmSavedConfig(expected, signal) {
			const deadline = Date.now() + 5e3;
			for (let attempt = 0; attempt < 6 && !signal.aborted; attempt += 1) {
				const remaining = deadline - Date.now();
				if (remaining <= 0) break;
				try {
					const { config } = await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configGet, {}, Math.min(1e3, remaining), signal);
					if (matchesSavedConfig(config, expected)) return config;
				} catch (_error) {}
				if (!signal.aborted) await waitForReadback(signal, Math.min(400, Math.max(0, deadline - Date.now())));
			}
		}
		/** Settings editor with recoverable requests and a draft protected from binding refreshes. */
		/** 新手指引存储键（只存「看过没有」，不放任何业务数据） */
		const GUIDE_STORAGE_KEY = "bnnqqbot.guide.v1";
		/** 指引步骤：只讲「第一次进来该做什么」，不堆功能清单 */
		const GUIDE_STEPS = [
			{
				title: "先绑定机器人",
				body: "接入 → QQ 官方：用手机 QQ 扫码，或手动填 AppID / AppSecret（QQ 开放平台创建机器人后获得）。保存后面板会自动重载。",
				hint: "没绑定之前，面板里的模块、命令、数据都还没开始工作。",
			},
			{
				title: "认路：五个域",
				body: "顶部一级域是 概览 / 接入 / 对话 / 内容 / 系统。概览看状态与日志；接入放平台连接；对话放配置、主人与规则；内容放人格、记忆、玩法、任务；系统放模块、路径与诊断。",
				hint: "手机在底部切换一级域，页面在顶部横向滑动；电脑在左侧栏直达。",
			},
			{
				title: "配置与保存",
				body: "「对话 › 全部设置」集中了 9 组配置（权限与访问 / 对话与回复 / 模型与提示词 / 媒体与文件 / 平台与接入 / 数据与存储 / 知识记忆 / 日志 / 系统与维护）：按中文名称搜索、直接修改，改完点「保存」，插件自动重载。",
				hint: "「显示进阶」与「显示危险」可展开更多项；危险项保存前会二次确认；「撤销修改」可一键回滚。",
			},
			{
				title: "谁能用、谁是主人",
				body: "「访问与权限」决定私聊/群聊/命令的开放范围与白名单；「主人」页维护主人名单（配对码或手动 OpenID），主人可用禁言、撤回、审批等管理能力。",
				hint: "默认仅回 @ / 叫名字 / 引用机器人的消息，之后可在「对话 › 回复与分条」放宽。",
			},
			{
				title: "功能与模块",
				body: "「内容」域里：人格切换角色卡、记忆浏览/编辑数据、玩法速查常用命令、任务手动跑定时任务。模块页内置 4 个整合包（记忆/叙事/玩法/杂项），可整包启停或热挂载。",
				hint: "面板随时可以再看这份指引：右上角「使用引导」。",
			},
		];
		function guideSeen() {
			try { return globalThis.localStorage?.getItem(GUIDE_STORAGE_KEY) === "1"; } catch { return true; }
		}
		function markGuideSeen() {
			try { globalThis.localStorage?.setItem(GUIDE_STORAGE_KEY, "1"); } catch { /* 无 storage 就每次都提示 */ }
		}
		/** 新手指引：首次打开面板自动弹一次，之后可从右上角重新打开。 */
		function OnboardingGuide({ onClose }) {
			const h = react.createElement;
			const [step, setStep] = react.useState(0);
			const current = GUIDE_STEPS[step] || GUIDE_STEPS[0];
			const last = step >= GUIDE_STEPS.length - 1;
			const next = () => { if (last) onClose(); else setStep((v) => Math.min(GUIDE_STEPS.length - 1, v + 1)); };
			const prev = () => setStep((v) => Math.max(0, v - 1));
			return h("div", { className: "imqb-guideOverlay", role: "dialog", "aria-modal": "true", "aria-label": "新手指引", onClick: (e) => { if (e.target === e.currentTarget) onClose(); } },
				h("div", { className: "imqb-guideCard" },
					h("div", { className: "imqb-guideHead" },
						h("span", { className: "imqb-guideStepNo" }, "第 " + (step + 1) + " / " + GUIDE_STEPS.length + " 步"),
						h("button", { type: "button", className: "imqb-guideSkip", onClick: onClose }, "跳过")),
					h("h3", { className: "imqb-guideTitle" }, current.title),
					h("p", { className: "imqb-guideBody" }, current.body),
					current.hint ? h("p", { className: "imqb-guideHint" }, current.hint) : null,
					h("div", { className: "imqb-guideDots" }, GUIDE_STEPS.map((_, i) => h("span", { key: "d" + i, className: "imqb-guideDot" + (i === step ? " imqb-guideDot--active" : "") }))),
					h("div", { className: "imqb-guideActions" },
						step > 0 ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", onClick: prev }, "上一步") : null,
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: next }, last ? "开始使用" : "下一步"))));
		}
		/**
		 * 配置分类：与 config.describe 的 9 个标准分组一一对应。
		 * 对话域只保留「访问与权限」+「全部设置（含 9 组）」；不把各组拆成单独二级页签。
		 */
		const CONFIG_CATEGORIES = [
			["access", "权限与访问", "谁能用：私聊/群聊开放范围、白名单、斜杠命令权限、主人识别、工具权限。"],
			["chat", "对话与回复", "怎么回：回复判定、@ 回复与引用、分条、追问窗口、欢迎与发送节奏。"],
			["model", "模型与提示词", "用哪个脑子：模型路由、Agent 预设、思考强度、补充提示词与生成参数。"],
			["media", "媒体与文件", "看图与发文件：图片视频下载、视觉模型、发送目录白名单。"],
			["platform", "平台与接入", "平台超时、重连与探测端口；凭据在各平台页填写。"],
			["data", "数据与存储", "备份上限、数据目录、入站去重与离线队列。"],
			["knowledge", "知识记忆", "共享知识库与资料自动扫描（QQ 端 /知识 与面板共用）。"],
			["logs", "日志", "结构化日志保留天数、诊断日志轮转。"],
			["system", "系统与维护", "模块系统与调试开关。"],
		];
		const CONFIG_CATEGORY_LABEL = Object.fromEntries(CONFIG_CATEGORIES.map(([id, label]) => [id, label]));
		const CONFIG_CATEGORY_DESC = Object.fromEntries(CONFIG_CATEGORIES.map(([id, , desc]) => [id, desc]));
		const CONFIG_CATEGORY_IDS = CONFIG_CATEGORIES.map(([id]) => id);
		/**
		 * 全局配置保存栏 store。
		 *
		 * 6 个配置页签只是「同一份草稿的不同视图」，保存属于整个面板 ——
		 * 所以保存栏挂在面板根部（不在某个页签里），任何页签都能保存/撤销。
		 * ConfigPanel 只发布状态（脏/忙/提示/能否重试），按钮回调放在 handlers
		 * （不参与快照比较，避免每帧重渲染）。
		 */
		const CONFIG_SAVE_BAR = (() => {
			let snap = { visible: false, dirty: false, busy: false, message: "", canRetry: false };
			const handlers = { save: null, reset: null, retry: null };
			const listeners = new Set();
			const same = (a, b) => a.visible === b.visible && a.dirty === b.dirty && a.busy === b.busy && a.message === b.message && a.canRetry === b.canRetry;
			return {
				handlers,
				get: () => snap,
				subscribe: (fn) => {
					listeners.add(fn);
					return () => listeners.delete(fn);
				},
				set: (next) => {
					const merged = { ...snap, ...next };
					if (same(snap, merged)) return;
					snap = merged;
					for (const fn of listeners) fn();
				},
			};
		})();
		/** 全局保存栏：固定在面板底部，切任何页签都不消失。 */
		function ConfigSaveBar() {
			const snap = react.useSyncExternalStore(CONFIG_SAVE_BAR.subscribe, CONFIG_SAVE_BAR.get, CONFIG_SAVE_BAR.get);
			if (!snap.visible) return null;
			const h = react.createElement;
			return h("div", { className: "imqb-cfg-actionbar", role: "region", "aria-label": "配置保存" },
				h("span", { className: "imqb-cfg-actionstate" + (snap.dirty ? " imqb-cfg-actionstate--dirty" : "") }, snap.dirty ? "有未保存修改" : "配置已同步"),
				h("span", { className: "imqb-cfg-barmsg", title: snap.message }, snap.message || ""),
				h("div", { className: "imqb-cfg-footer-actions" },
					snap.canRetry ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: snap.busy, onClick: () => CONFIG_SAVE_BAR.handlers.retry?.() }, "刷新配置") : null,
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: snap.busy || !snap.dirty, onClick: () => CONFIG_SAVE_BAR.handlers.reset?.() }, "撤销修改"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: snap.busy || !snap.dirty, onClick: () => CONFIG_SAVE_BAR.handlers.save?.() }, snap.busy ? "保存并重载中…" : "保存并重载")));
		}
		function ConfigPanel({ bindPhase, appId, category = "access" } = {}) {
			useConfigPanelStyles();
			const cfgCat = category;
			const [commands, setCommands] = (0, react.useState)([]);
			const [commandsError, setCommandsError] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				if (bindPhase !== "bound") return;
				rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.commands, {}, 1e4, controller.signal).then((result) => {
					if (controller.signal.aborted) return;
					setCommands(result.commands);
					setCommandsError(null);
				}).catch((error) => {
					if (!controller.signal.aborted) setCommandsError(error instanceof Error ? error.message : String(error));
				});
				return () => controller.abort();
			}, [bindPhase, appId]);
			const [draft, setDraft] = (0, react.useState)(null);
			const draftRef = (0, react.useRef)(null);
			const mounted = (0, react.useRef)(true);
			const saveController = (0, react.useRef)(null);
			const pendingConfirmation = (0, react.useRef)(null);
			const [presets, setPresets] = (0, react.useState)([]);
			const [presetsLoading, setPresetsLoading] = (0, react.useState)(false);
			const [presetsError, setPresetsError] = (0, react.useState)(false);
			const [modelChoices, setModelChoices] = (0, react.useState)([]);
			const [modelChoicesLoading, setModelChoicesLoading] = (0, react.useState)(false);
			const [modelChoicesError, setModelChoicesError] = (0, react.useState)(false);
			const [visionChoices, setVisionChoices] = (0, react.useState)([]);
			(0, react.useEffect)(() => {
				if (bindPhase !== "bound") return;
				const controller = new AbortController();
				setPresetsLoading(true);
				setPresetsError(false);
				rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.modelOptions, {}, 1e4, controller.signal).then((result) => {
					if (controller.signal.aborted) return;
					setPresets(result.presets.map((preset) => ({
						value: preset.id,
						label: preset.name,
						...preset.description === void 0 ? {} : { hint: preset.description },
						...preset.broken === void 0 ? {} : {
							disabled: true,
							disabledReason: "不可用"
						}
					})));
				}).catch(() => {
					if (!controller.signal.aborted) setPresetsError(true);
				}).finally(() => {
					if (!controller.signal.aborted) setPresetsLoading(false);
				});
				return () => controller.abort();
			}, [bindPhase, appId]);
			(0, react.useEffect)(() => {
				if (bindPhase !== "bound") {
					setModelChoices([]);
					setVisionChoices([]);
					setModelChoicesLoading(false);
					return;
				}
				const controller = new AbortController();
				setModelChoicesLoading(true);
				setModelChoicesError(false);
				rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.modelCatalog, {}, 2e4, controller.signal).then((result) => {
					if (controller.signal.aborted) return;
					setModelChoices(chatModelOptions(result.providers));
					setVisionChoices(visionModelOptions(result.providers));
				}).catch(() => {
					if (!controller.signal.aborted) setModelChoicesError(true);
				}).finally(() => {
					if (!controller.signal.aborted) setModelChoicesLoading(false);
				});
				return () => controller.abort();
			}, [bindPhase, appId]);
			const [busy, setBusy] = (0, react.useState)(false);
			const [loading, setLoading] = (0, react.useState)(true);
			const [reload, setReload] = (0, react.useState)(0);
			const [result, setResult] = (0, react.useState)(null);
			const [loadError, setLoadError] = (0, react.useState)(null);
			const [draftNotice, setDraftNotice] = (0, react.useState)(null);
			const replaceDraft = (0, react.useCallback)((next) => {
				draftRef.current = next;
				storeDraft(next);
				setDraft(next);
			}, []);
			(0, react.useEffect)(() => {
				mounted.current = true;
				return () => {
					mounted.current = false;
					saveController.current?.abort();
				};
			}, []);
			(0, react.useEffect)(() => {
				const controller = new AbortController();
				let stopped = false;
				let waitingForBinding = false;
				setLoading(true);
				setLoadError(null);
				rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configGet, {}, 1e4, controller.signal).then(({ config }) => {
					if (stopped || saveController.current !== null) return;
					if (appId !== void 0 && appId !== (config.appId || null)) {
						if (appId === null && bindPhase !== "bound") {
							waitingForBinding = true;
							return;
						}
						throw new RpcError(RPC_ERROR_CODES.accountChanged, "QQ 账号已变化，请等待绑定状态更新后刷新配置。");
					}
					const expected = pendingConfirmation.current;
					const confirmed = expected !== null && matchesSavedConfig(config, expected);
					if (confirmed || expected?.appId !== config.appId) pendingConfirmation.current = null;
					const current = draftRef.current ?? storedDraft();
					const sameAccount = current?.baseline.appId === config.appId;
					const hadDraft = current !== void 0 && current !== null && sameAccount && isConfigDirty(current.baseline, current.form);
					const form = hadDraft ? rebaseConfig(current.baseline, current.form, config) : config;
					const dirty = isConfigDirty(config, form);
					replaceDraft({
						baseline: config,
						form
					});
					setDraftNotice(hadDraft && dirty ? "已保留未保存的修改，其余配置已更新。" : null);
					setLoadError(null);
					if (dirty) setResult(null);
					else if (confirmed) setResult({
						kind: "confirmed",
						message: "配置已保存，插件重载完成后生效。"
					});
					else if (pendingConfirmation.current !== null) setResult({
						kind: "unconfirmed",
						message: "已读取当前配置，内容与上次保存的值不同。"
					});
					else setResult(null);
				}).catch((error) => {
					if (!stopped) setLoadError(error instanceof Error ? error.message : String(error));
				}).finally(() => {
					if (!stopped && !waitingForBinding) setLoading(false);
				});
				return () => {
					stopped = true;
					controller.abort();
				};
			}, [
				bindPhase,
				appId,
				reload,
				replaceDraft
			]);
			const patch = (0, react.useCallback)((key, value) => {
				const current = draftRef.current;
				if (current === null) return;
				replaceDraft({
					...current,
					form: {
						...current.form,
						[key]: value
					}
				});
				setResult(null);
			}, [replaceDraft]);
			const applyModelRef = (0, react.useCallback)((value) => {
				const current = draftRef.current;
				if (current === null) return;
				replaceDraft({
					...current,
					form: {
						...current.form,
						...parseModelRef(value)
					}
				});
				setResult(null);
			}, [replaceDraft]);
			const applyVisionRef = (0, react.useCallback)((value) => {
				const current = draftRef.current;
				if (current === null) return;
				const vision = current.form.vision ?? DEFAULT_VISION;
				replaceDraft({
					...current,
					form: {
						...current.form,
						vision: {
							enabled: vision.enabled,
							...parseModelRef(value)
						}
					}
				});
				setResult(null);
			}, [replaceDraft]);
			const submit = (0, react.useCallback)((event) => {
				event.preventDefault();
				const current = draftRef.current;
				if (busy || current === null) return;
				const submitted = normalizeConfig(current.form);
				const changed = configPatch(current.baseline, submitted);
				if (Object.keys(changed).length === 0) {
					replaceDraft({
						baseline: current.baseline,
						form: submitted
					});
					return;
				}
				replaceDraft({
					baseline: current.baseline,
					form: submitted
				});
				const controller = new AbortController();
				saveController.current = controller;
				setBusy(true);
				setResult(null);
				rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configSet, {
					...changed,
					expectedAppId: current.baseline.appId ?? null,
					...changed.access === void 0 ? {} : { accessRevision: current.baseline.accessRevision }
				}, 1e4, controller.signal).then(async (body) => {
					if (!body.ok) throw new Error(body.error ?? "保存失败，请重试。");
					if (!mounted.current || controller.signal.aborted) return;
					const expected = {
						appId: submitted.appId,
						changed
					};
					pendingConfirmation.current = expected;
					replaceDraft({
						baseline: submitted,
						form: submitted
					});
					setDraftNotice(null);
					const config = await confirmSavedConfig(expected, controller.signal);
					if (!mounted.current || controller.signal.aborted) return;
					if (config !== void 0) {
						pendingConfirmation.current = null;
						replaceDraft({
							baseline: config,
							form: config
						});
						setResult({
							kind: "confirmed",
							message: "配置已保存，插件重载完成后生效。"
						});
					} else setResult({
						kind: "unconfirmed",
						message: "配置已保存，刷新配置核对生效结果。"
					});
				}).catch((error) => {
					if (mounted.current && !controller.signal.aborted) setResult({
						kind: "failed",
						message: error instanceof RpcError && (error.code === RPC_ERROR_CODES.configConflict || error.code === RPC_ERROR_CODES.accountChanged) ? `${error.message}草稿已保留，请先刷新配置。` : `保存结果未确认：${error instanceof Error ? error.message : String(error)}。草稿已保留，可重试或刷新配置核对。`
					});
				}).finally(() => {
					if (saveController.current === controller) {
						saveController.current = null;
						if (mounted.current) setBusy(false);
					}
				});
			}, [busy, replaceDraft]);
			const retry = () => {
				setReload((value) => value + 1);
			};
			const loadFeedback = loadError === null ? null : (0, react.createElement)("div", {
				className: "imqb-cfg-feedback",
				role: "alert"
			}, (0, react.createElement)("p", { className: "imqb-cfg-note imqb-cfg-note--error" }, `配置加载失败：${loadError}`), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				onClick: retry,
				disabled: loading || busy
			}, loading ? "重试中…" : "重试"));
			// 全局保存栏的 hooks 必须放在 early return 之前 ——
			// React 要求每次渲染的 hook 顺序一致；放在 `if (draft === null) return` 之后，
			// 首帧不执行、次帧执行 → "Rendered more hooks than during the previous render"，
			// 整个面板白屏（3.1.6 踩过）。
			const formRef = react.useRef(null);
			const barDraftRef = react.useRef(draft);
			barDraftRef.current = draft;
			const barDirty = draft !== null && isConfigDirty(draft.baseline, draft.form);
			const barMessage = busy
				? "正在保存配置…"
				: result?.message ?? (draft === null ? (loading ? "正在读取配置…" : "尚未读取配置") : barDirty ? draftNotice ?? "有未保存修改。保存会重载插件，并中断正在运行的 QQ 任务。" : "没有未保存的修改。");
			react.useEffect(() => {
				CONFIG_SAVE_BAR.handlers.save = () => { try { formRef.current?.requestSubmit?.(); } catch { /* ignore */ } };
				CONFIG_SAVE_BAR.handlers.reset = () => {
					const current = barDraftRef.current;
					if (current === null) return;
					replaceDraft({ baseline: current.baseline, form: current.baseline });
					setResult(null);
					setDraftNotice(null);
				};
				CONFIG_SAVE_BAR.handlers.retry = retry;
				CONFIG_SAVE_BAR.set({ visible: true, dirty: barDirty, busy, message: barMessage, canRetry: pendingConfirmation.current !== null || result?.kind === "failed" });
			}, [barDirty, busy, barMessage, result, replaceDraft, retry, setResult, setDraftNotice]);
			react.useEffect(() => () => {
				CONFIG_SAVE_BAR.handlers.save = null;
				CONFIG_SAVE_BAR.handlers.reset = null;
				CONFIG_SAVE_BAR.handlers.retry = null;
				CONFIG_SAVE_BAR.set({ visible: false });
			}, []);
			if (draft === null) return (0, react.createElement)("div", { "aria-busy": loading }, loadFeedback, loading ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("p", {
				className: "imqb-cfg-hint",
				role: "status",
				style: { padding: "12px 0 4px" }
			}, "正在加载配置…"), (0, react.createElement)(Skeleton, { rows: 5, card: true })) : null);
			const { baseline, form } = draft;
			const dirty = isConfigDirty(baseline, form);
			const modelRef = modelRefOf(form);
			const bareModelWithSlash = (form.provider ?? "") === "" && (form.model ?? "").includes("/");
			const modelRefKnown = modelRef === "" || (form.model ?? "") === "" || modelChoicesLoading || modelChoices.length === 0 || modelChoices.some((option) => option.value === modelRef);
			const modelHelp = modelChoicesError ? "候选加载失败，可直接输入「提供方/模型」，如 deepseek/deepseek-chat" : modelRef === "" ? "留空继承 DSH 默认模型；也可输入「提供方/模型」，如 deepseek/deepseek-chat" : bareModelWithSlash ? "当前值按模型 id 处理（提供方继承 DSH 默认）；如需指定提供方，请输入「提供方/模型」" : modelRefKnown ? "从候选选择，或直接输入「提供方/模型」；目录外的组合也可保存" : `当前值「${modelRef}」不在宿主公开目录中；目录仅供参考，仍可保存`;
			const vision = form.vision ?? DEFAULT_VISION;
			const visionRef = modelRefOf(vision);
			const visionRefComplete = visionRef.includes("/") && !visionRef.endsWith("/");
			const visionHelp = !vision.enabled ? "开启后可为机器人选择一个视觉模型，用于理解 QQ 消息里的图片。" : modelChoicesError ? "候选加载失败，可直接输入「提供方/模型」，如 pi-ai/qwen-vl-max" : visionRef === "" ? "按提供方分组选择视觉模型，次展示里标注了是否支持图片输入；也可直接输入「提供方/模型」，如 pi-ai/qwen-vl-max" : visionRefComplete ? "次展示里标注了模型是否支持图片输入；目录仅供参考，也可直接输入「提供方/模型」。" : "视觉模型需要写成「提供方/模型」，如 pi-ai/qwen-vl-max";
			const access = form.access ?? DEFAULT_ACCESS;
			const ownerPolicy = form.ownerPolicy ?? DEFAULT_OWNER_POLICY;
			const message = busy ? "正在保存配置…" : result?.message ?? (dirty ? draftNotice ?? "有未保存修改。保存会重载插件，并中断正在运行的 QQ 任务。" : "没有未保存的修改。");
			return (0, react.createElement)("form", {
				ref: formRef,
				className: "imqb-cfg-form",
				onSubmit: submit,
				"aria-busy": busy
			}, (0, react.createElement)("div", { className: "imqb-cfg-panehead" },
				(0, react.createElement)("h4", { className: "imqb-pane-title" }, CONFIG_CATEGORY_LABEL[cfgCat] ?? "配置")),
			(0, react.createElement)("p", { className: "imqb-cfg-panesub" }, CONFIG_CATEGORY_DESC[cfgCat] ?? ""),
			(0, react.createElement)("fieldset", {
				className: "imqb-cfg-fields",
				disabled: busy
			}, cfgCat === "access" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "服务范围"), (0, react.createElement)(SegmentedRow, {
				disabled: busy,
				label: "私聊",
				warn: access.c2cMode === "open",
				value: access.c2cMode,
				options: MODE_OPTIONS,
				onChange: (value) => {
					patch("access", {
						...access,
						c2cMode: value
					});
				}
			}), access.c2cMode === "allowlist" ? (0, react.createElement)(PairClaimPanel, {
				purpose: "allow-c2c",
				title: "私聊白名单",
				enabled: bindPhase === "bound",
				onChange: retry,
				hint: "生成配对码，让对方在私聊里直接给机器人发送这个码，即加入私聊白名单。"
			}) : null, (0, react.createElement)(SegmentedRow, {
				disabled: busy,
				label: "群聊",
				warn: access.groupMode === "open",
				value: access.groupMode,
				options: MODE_OPTIONS,
				onChange: (value) => {
					patch("access", {
						...access,
						groupMode: value
					});
				}
			}), access.groupMode === "allowlist" ? (0, react.createElement)(PairClaimPanel, {
				purpose: "allow-group",
				title: "群白名单",
				enabled: bindPhase === "bound",
				onChange: retry,
				hint: "生成配对码，让群成员在群里 @ 机器人后直接发送这个码，即把该群加入白名单。"
			}) : null, (0, react.createElement)(SegmentedRow, {
				disabled: busy,
				label: "斜杠命令",
				warn: (access.commandMode ?? "open") === "open",
				value: access.commandMode ?? "open",
				options: MODE_OPTIONS,
				help: "仅在获准接入的对话中生效。所有人模式允许成员切换模型、开始新会话等，影响该群的共享会话。审批和提问按钮按各自权限处理。",
				onChange: (value) => {
					patch("access", {
						...access,
						commandMode: value
					});
				}
			}), commandsError ? (0, react.createElement)("p", {
				className: "imqb-cmd-error",
				role: "alert"
			}, `命令清单加载失败：${commandsError}`) : null, (0, react.createElement)(SlashCommandList, { commands }), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "主人识别"), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("div", { className: "imqb-cfg-head" }, (0, react.createElement)("span", { className: "imqb-cfg-label" }, "主人来源"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
				id: "imqq-owner-source",
				value: ownerPolicy.source,
				options: OWNER_SOURCE_OPTIONS,
				label: "主人来源",
				disabled: busy,
				onChange: (value) => patch("ownerPolicy", {
					...ownerPolicy,
					source: value
				})
			})), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "主人名单有两个来源：配置文件 ownerIds 与面板「主人」名单（配对码/手动添加）。合并=两边并集（推荐）；仅配置=只认配置文件；仅面板名单=只认面板添加的。面板增删即时生效，改这里要保存重载。")), (0, react.createElement)(BooleanRow, {
				fieldKey: "owner-mark",
				label: "给主人消息打「★主人」标记",
				checked: ownerPolicy.markOwner !== false,
				disabled: busy,
				help: "开启后主人发的消息会在 turn-meta 里带一行「★主人」，模型按对主人的口气说话。标记只影响口气，权限门禁始终按真实发送者判定，不看标记。",
				onChange: (value) => patch("ownerPolicy", {
					...ownerPolicy,
					markOwner: value
				})
			}), (0, react.createElement)("p", { className: "imqb-cfg-hint", style: { marginTop: -6 } }, "增删主人：管理 → 主人（配对码 / 手动添加）。"), ) : null, cfgCat === "reply" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "基础设置"), (0, react.createElement)(BooleanRow, {
				fieldKey: "requireMention",
				label: "群聊仅回复 @机器人的消息",
				checked: form.requireMention ?? true,
				disabled: busy,
				help: "已被下方「回复判定」接管：群聊是否放行全群消息只认 replyGate（选「每条都回」才放开）。本开关现在只影响提问/审批卡片的提示文案。",
				onChange: (value) => patch("requireMention", value)
			}), ...[
				["streaming", "流式输出", "私聊逐字输出；群聊平台不支持流式，始终一次性发送。"],
				["showToolResults", "显示工具调用结果", "工具调用成功时也把结果发到聊天里；失败信息始终会发。"]
			].map(([key, label, help]) => (0, react.createElement)(BooleanRow, {
				key,
				fieldKey: key,
				label,
				checked: form[key] ?? key !== "showToolResults",
				disabled: busy,
				help,
				onChange: (value) => patch(key, value)
			})), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("div", { className: "imqb-cfg-head" }, (0, react.createElement)("span", { className: "imqb-cfg-label" }, "消息处理方式"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
				id: "imqq-message-handling",
				value: form.messageHandlingMode ?? "queue",
				options: MESSAGE_HANDLING_OPTIONS,
				onChange: (value) => patch("messageHandlingMode", value),
				label: "消息处理方式",
				disabled: busy
			})), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "任务进行中新消息的处理方式：排队在当前任务结束后处理，插话立即补充到当前任务。切换需保存并重载插件，会中断进行中的任务。")), (0, react.createElement)("div", { className: "imqb-cfg-field imqb-cfg-field--warn" }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: "imqq-cwd"
			}, "Agent 工作目录"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				id: "imqq-cwd",
				className: "imqb-cfg-input",
				value: form.cwd ?? "",
				placeholder: "留空使用默认目录",
				onChange: (event) => patch("cwd", event.target.value)
			}), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "支持绝对路径或以 ~ 开头；保存重载后对新会话生效。该目录下的文件都可被机器人读取并发送到 QQ，请勿设为 / 或 ~ 这类范围过大的目录。")), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "回复行为"), (0, react.createElement)(SegmentedRow, {
				label: "回复判定",
				value: form.replyGate ?? "smart",
				options: [
					{ value: "all", label: "每条都回" },
					{ value: "mention", label: "只回 @" },
					{ value: "smart", label: "模型判断" }
				],
				disabled: busy,
				help: "all=群聊每条消息都回（会变吵）；mention=只回被 @ 的；smart=模型自己判断该不该开口（默认，也决定群聊是否放行全群消息）。",
				onChange: (value) => patch("replyGate", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "mentionReply",
				label: "被 @ 时回敬 @",
				checked: form.mentionReply ?? true,
				disabled: busy,
				help: "回复开头带上 @对方，群里才看得出是在回谁；关掉后回复不带 @ 标记。",
				onChange: (value) => patch("mentionReply", value)
			}),
			(0, react.createElement)(BooleanRow, {
				fieldKey: "quoteReply",
				label: "引用回敬",
				checked: form.quoteReply !== false,
				disabled: busy,
				help: "用户引用机器人消息、或引用 @ 机器人产生的消息时，回复以引用形式展示（message_reference），对应原来的消息。",
				onChange: (value) => patch("quoteReply", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "autoSessionTitle",
				label: "会话标题自动用群名",
				checked: form.autoSessionTitle ?? true,
				disabled: busy,
				help: "开启后会话标题自动设为群名（取官方接口的群名）；关掉则交给宿主/模型自行命名。",
				onChange: (value) => patch("autoSessionTitle", value)
			}), (0, react.createElement)(SegmentedRow, {
				label: "回复格式",
				value: form.replyFormat ?? "text",
				options: [
					{ value: "text", label: "纯文本" },
					{ value: "markdown", label: "Markdown" }
				],
				disabled: busy,
				help: "纯文本下 @ 与引用最稳定（推荐）；Markdown 是卡片样式，适合排版但部分客户端 @ 显示异常。",
				onChange: (value) => patch("replyFormat", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "messageSplit",
				label: "长回复拆成多条",
				checked: form.messageSplit ?? true,
				disabled: busy,
				help: "按换行把回复切成几条短消息，像真人聊天；关闭则整段一次发出。",
				onChange: (value) => patch("messageSplit", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "messageSplitMax",
				label: "一次最多拆几条",
				value: form.messageSplitMax ?? 4,
				min: 1,
				max: 4,
				unit: "条",
				disabled: busy,
				help: "平台被动回复共 5 次，留 1 次余量给后续主动发送，因此上限为 4。",
				onChange: (value) => patch("messageSplitMax", value)
			}), (0, react.createElement)(SegmentedRow, {
				label: "@ 标记格式",
				value: form.atStyle ?? "new",
				options: [
					{ value: "new", label: "新格式" },
					{ value: "legacy", label: "旧格式" }
				],
				disabled: busy,
				help: "新格式用官方 <qqbot-at-user> 标签（推荐）；老客户端不显示 @ 时可切旧格式 <@openid>。",
				onChange: (value) => patch("atStyle", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "textChunkLimit",
				label: "单条消息字符上限（兜底）",
				value: form.textChunkLimit ?? 4500,
				min: 100,
				max: 8000,
				unit: "字符",
				disabled: busy,
				help: "已废弃字段：仅当「单条消息字节上限」缺失时按字符×3 估字节兜底；一般不用改。",
				onChange: (value) => patch("textChunkLimit", value)
			})) : null, cfgCat === "dialog" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "免@追问与人格"), (0, react.createElement)(BooleanRow, {
				fieldKey: "followupEnabled",
				label: "免 @ 追问窗口",
				checked: form.followupEnabled ?? true,
				disabled: busy,
				help: "被 @ 一次后，同一个群里的同一个人可以接着发几句不用再 @，超出窗口自动失效。",
				onChange: (value) => patch("followupEnabled", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "followupWindowMin",
				label: "窗口有效时长",
				value: form.followupWindowMin ?? 5,
				min: 1,
				max: 60,
				unit: "分钟",
				disabled: busy,
				help: "免 @ 窗口在最后一次互动后保留多久。",
				onChange: (value) => patch("followupWindowMin", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "followupMaxTurns",
				label: "窗口内最多免 @ 几条",
				value: form.followupMaxTurns ?? 2,
				min: 0,
				max: 20,
				unit: "条",
				disabled: busy,
				help: "0 = 关闭免 @ 窗口（等同不允许追问），建议 2-3 条，避免群里变成全程接收。",
				onChange: (value) => patch("followupMaxTurns", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "personaCompactAfter",
				label: "长对话切人格压缩版",
				value: form.personaCompactAfter ?? 0,
				min: 0,
				max: 1000,
				unit: "条后",
				disabled: busy,
				help: "超过这么多条消息后，人格注入改用压缩版（≤1500 字身份提醒），省上下文；0 = 始终用完整角色卡，建议 30。",
				onChange: (value) => patch("personaCompactAfter", value)
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "会话与队列"), (0, react.createElement)(NumberRow, {
				fieldKey: "sessionIdleTimeout",
				label: "会话闲置回收",
				value: form.sessionIdleTimeout ?? 1800000,
				min: 0,
				max: 86400000,
				step: 60000,
				unit: "毫秒",
				disabled: busy,
				help: "闲置超过这个时长就回收会话内存（毫秒，1800000 = 30 分钟）；0 = 永不回收，长跑会一直占内存。",
				onChange: (value) => patch("sessionIdleTimeout", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "maxQueue",
				label: "并发队列上限",
				value: form.maxQueue ?? 20,
				min: 1,
				max: 1000,
				unit: "条",
				disabled: busy,
				help: "同一个会话忙时最多缓冲多少条新消息，超出后旧消息会被合并丢弃。",
				onChange: (value) => patch("maxQueue", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "historyLimit",
				label: "群历史缓冲条数",
				value: form.historyLimit ?? 10,
				min: 0,
				max: 200,
				unit: "条",
				disabled: busy,
				help: "被 @ 时带上多少条群聊背景给模型；条数越多越懂上下文，也更费 token。",
				onChange: (value) => patch("historyLimit", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "textChunkBytes",
				label: "单条消息字节上限",
				value: form.textChunkBytes ?? 3500,
				min: 100,
				max: 3500,
				unit: "字节",
				disabled: busy,
				help: "平台硬上限 3500 字节（中文 1 字≈3 字节），超过会报 40054007 发不出去；调小可让长回复拆得更碎。",
				onChange: (value) => patch("textChunkBytes", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "suppressRuntimeContext",
				label: "关闭 DSH 运行时上下文注入",
				checked: form.suppressRuntimeContext ?? true,
				tone: "warn",
				disabled: busy,
				help: "开启（=不注入）可省 token，但模型会失去宿主提供的运行时背景；关掉后 QQ 会话会收到与客户端一致的运行时上下文，token 消耗明显上升。",
				onChange: (value) => patch("suppressRuntimeContext", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "processingTimeoutMs",
				label: "单次处理超时",
				value: form.processingTimeoutMs ?? 1800000,
				min: 10000,
				max: 86400000,
				step: 60000,
				unit: "毫秒",
				disabled: busy,
				help: "一次处理超过这个时长就中断当前 turn（1800000 = 30 分钟）；别调太小，长任务会被杀。",
				onChange: (value) => patch("processingTimeoutMs", value)
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "askTimeoutMs",
				label: "提问/审批等待上限",
				value: form.askTimeoutMs ?? 300000,
				min: 10000,
				max: 3600000,
				step: 10000,
				unit: "毫秒",
				disabled: busy,
				help: "卡片提问/审批无人应答的等待上限（300000 = 5 分钟），超时按拒绝处理并提示。",
				onChange: (value) => patch("askTimeoutMs", value)
			})) : null, cfgCat === "runtime" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "工具权限"), (0, react.createElement)(BooleanRow, {
				fieldKey: "toolsRead",
				label: "只读工具",
				checked: form.toolsRead ?? true,
				disabled: busy,
				help: "注册 read_* / list_data / qqbot_group_info 等只读工具；关掉后模型查不了数据，但不会改盘。",
				onChange: (value) => patch("toolsRead", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "toolsWrite",
				label: "写工具",
				checked: form.toolsWrite ?? true,
				tone: "warn",
				disabled: busy,
				help: "注册 write_* / data_* / qqbot_recall / qqbot_mute 等会改数据、撤回或禁言的工具；不放心让模型动群数据时可以关掉，管理命令仍可用。",
				onChange: (value) => patch("toolsWrite", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "toolsPlay",
				label: "玩法工具",
				checked: form.toolsPlay ?? true,
				disabled: busy,
				help: "注册 play_* / checkin_status 等玩法工具（签到、抽签、猜拳等）；关掉后斜杠命令仍可用。",
				onChange: (value) => patch("toolsPlay", value)
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "排查"), (0, react.createElement)(BooleanRow, {
				fieldKey: "debug",
				label: "调试日志",
				checked: form.debug ?? false,
				tone: "warn",
				disabled: busy,
				help: "打印收到的消息内容与访问拦截原因。含用户聊天原文，排障完请及时关掉。",
				onChange: (value) => patch("debug", value)
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "模块系统"), (0, react.createElement)(BooleanRow, {
				fieldKey: "modulesEnabled",
				label: "启用模块系统",
				checked: form.modulesEnabled ?? true,
				disabled: busy,
				help: "关闭后所有内置模块（记忆/叙事/玩法等）不再加载，只剩框架与命令；改完需保存重载。",
				onChange: (value) => patch("modulesEnabled", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "modulesDefaultEnabled",
				label: "新装模块默认启用",
				checked: form.modulesDefaultEnabled === true,
				tone: "warn",
				disabled: busy,
				help: "关（推荐）= 新装的第三方模块默认停用，需在「模块」页手动挂载；开 = 装上就跑。",
				onChange: (value) => patch("modulesDefaultEnabled", value)
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "modulesAutoInstall",
				label: "内置模块自动落地",
				checked: form.modulesAutoInstall !== false,
				disabled: busy,
				help: "启动时把插件自带模块复制到 Bot/modules（已存在不覆盖、只升级 lib/）。关闭后内置模块要靠手动安装。",
				onChange: (value) => patch("modulesAutoInstall", value)
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "多平台"), (0, react.createElement)(SegmentedRow, {
				label: "平台适配器",
				value: form.platform ?? "qq",
				options: [
					{ value: "qq", label: "QQ 官方" },
					{ value: "onebot11", label: "OneBot11" },
					{ value: "telegram", label: "Telegram" },
					{ value: "satori", label: "Satori" },
					{ value: "none", label: "不启动" }
				],
				disabled: busy,
				help: "默认走 QQ 官方网关（零行为变化）；切到 OneBot11 / Telegram / Satori 时由平台运行时接管，需填对应地址或凭据。切换需保存重载插件。",
				onChange: (value) => patch("platform", value)
			}), ...[
				["onebotWsUrl", "OneBot11 正向 WebSocket 地址", "如 ws://127.0.0.1:3001（platform=onebot11 时必填）"],
				["onebotToken", "OneBot11 access_token", "必填；空 token 拒绝启动"],
				["telegramBotToken", "Telegram Bot Token", "BotFather 发放；platform=telegram 时必填"],
				["satoriWsUrl", "Satori WebSocket 地址", "如 ws://127.0.0.1:5140（platform=satori 时必填）"],
				["satoriToken", "Satori access_token", "必填；空 token 拒绝启动"]
			].map(([key, label, help]) => (0, react.createElement)("div", { className: "imqb-cfg-field", key }, (0, react.createElement)("label", { className: "imqb-cfg-label", htmlFor: "imqq-" + key }, label), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				id: "imqq-" + key,
				className: "imqb-cfg-input",
				type: /token/i.test(key) ? "password" : "text",
				value: form[key] ?? "",
				placeholder: help,
				onChange: (event) => patch(key, event.target.value)
			}), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help))), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("label", { className: "imqb-cfg-label", htmlFor: "imqq-owners-onebot11" }, "按平台的主人名单（每行一个 ID）"), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "按当前 platform 取对应一栏作为该平台的主人；旧 ownerIds 仍视为 qq。ownerOnly 命令与写工具按对应平台的主人判定。"), ...[
				["qq", "QQ"],
				["onebot11", "OneBot11"],
				["telegram", "Telegram"],
				["satori", "Satori"]
			].map(([pk, plabel]) => (0, react.createElement)("div", { className: "imqb-cfg-field", key: pk }, (0, react.createElement)("label", { className: "imqb-cfg-label", htmlFor: "imqq-owners-" + pk }, plabel + " 主人"), (0, react.createElement)("textarea", {
				id: "imqq-owners-" + pk,
				className: "imqb-cfg-textarea",
				rows: 2,
				value: Array.isArray(form.ownersByPlatform?.[pk]) ? form.ownersByPlatform[pk].join("\n") : "",
				placeholder: "每行一个 ID",
				onChange: (event) => patch("ownersByPlatform", { ...(form.ownersByPlatform ?? {}), [pk]: event.target.value.split(/\r?\n/) })
			})))), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "数据与推送"), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: "imqq-data-root"
			}, "数据根目录覆盖"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				id: "imqq-data-root",
				className: "imqb-cfg-input",
				value: form.dataRoot ?? "",
				placeholder: "留空使用 <Bot 根>/用户数据",
				onChange: (event) => patch("dataRoot", event.target.value)
			}), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "迁移数据到别的盘时用；改完保存会重载插件，旧目录不会自动搬。")), (0, react.createElement)(SegmentedRow, {
				label: "非 QQ 回合推送到 QQ",
				value: form.proactiveDelivery?.externalTurns ?? "c2c",
				options: [
					{ value: "off", label: "不推送" },
					{ value: "c2c", label: "仅私聊" },
					{ value: "all", label: "全部" }
				],
				disabled: busy,
				help: "从桌面端等非 QQ 入口续聊时，该回合要不要同步推送到 QQ（群聊推送会打扰群友）。",
				onChange: (value) => patch("proactiveDelivery", { ...form.proactiveDelivery ?? DEFAULT_PROACTIVE, externalTurns: value })
			})) : null, cfgCat === "model" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "模型与提示词"), (0, react.createElement)(ComboboxField, {
				key: "model",
				id: "imqq-model",
				label: "模型",
				value: modelRef,
				placeholder: "留空继承 DSH 默认",
				options: modelChoices,
				inheritLabel: "继承 DSH 默认",
				loading: modelChoicesLoading,
				disabled: busy,
				help: modelHelp,
				panelNotice: modelChoicesError ? "候选加载失败，可直接输入「提供方/模型」" : void 0,
				onChange: applyModelRef
			}), (0, react.createElement)(SegmentedRow, {
				label: "思考强度",
				value: form.reasoningEffort ?? "",
				options: reasoningEffortChoices(modelChoices, modelRef).options,
				disabled: busy,
				help: reasoningEffortChoices(modelChoices, modelRef).help,
				onChange: (value) => patch("reasoningEffort", value)
			}), (0, react.createElement)(ComboboxField, {
				key: "preset",
				id: "imqq-preset",
				label: "Agent 预设",
				value: form.preset ?? "",
				placeholder: "留空继承 DSH 默认",
				options: presets,
				inheritLabel: "继承 DSH 默认",
				loading: presetsLoading,
				disabled: busy,
				help: presetsError ? "候选加载失败，可直接手动输入" : "新会话使用的 Agent 预设；内置 qqbot 预设（默认，含 QQ 群聊人格与工具）；留空 = 继承 DSH 默认；不可用项无法选择",
				panelNotice: presetsError ? "候选加载失败，可直接手动输入" : void 0,
				onChange: (value) => patch("preset", value)
			}), ...[["groupPrompt", "群聊补充提示词"], ["directPrompt", "私聊补充提示词"]].map(([key, label]) => (0, react.createElement)("div", {
				className: "imqb-cfg-field",
				key
			}, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: `imqq-${key}`
			}, label), (0, react.createElement)("textarea", {
				id: `imqq-${key}`,
				className: "imqb-cfg-textarea",
				value: form[key] ?? "",
				rows: 3,
				onChange: (event) => patch(key, event.target.value)
			}))), ) : null, cfgCat === "media" ? (0, react.createElement)(react.Fragment, null, (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "富媒体理解"), (0, react.createElement)(BooleanRow, {
				fieldKey: "media-enabled",
				label: "下载并理解图片/视频",
				checked: (form.media ?? DEFAULT_MEDIA).enabled !== false,
				disabled: busy,
				help: "开启后收到图片/视频会先下载到本地，模型可读图（需配合视觉理解）或按文件处理。",
				onChange: (value) => patch("media", { ...form.media ?? DEFAULT_MEDIA, enabled: value })
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "media-maxmb",
				label: "单个文件大小上限",
				value: (form.media ?? DEFAULT_MEDIA).maxMB ?? 200,
				min: 1,
				max: 2000,
				unit: "MB",
				disabled: busy,
				help: "超过上限的附件不下载（避免一觉醒来存储被塞满）。",
				onChange: (value) => patch("media", { ...form.media ?? DEFAULT_MEDIA, maxMB: value })
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "media-ttl",
				label: "下载文件保留时长",
				value: (form.media ?? DEFAULT_MEDIA).ttlHours ?? 24,
				min: 0,
				max: 8760,
				unit: "小时",
				disabled: busy,
				help: "0 = 不自动清理；默认 24 小时，定期清理下载缓存。",
				onChange: (value) => patch("media", { ...form.media ?? DEFAULT_MEDIA, ttlHours: value })
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "视觉理解"), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("div", { className: "imqb-cfg-head" }, (0, react.createElement)("span", { className: "imqb-cfg-label" }, "启用视觉理解"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Switch, {
				label: "启用视觉理解",
				checked: vision.enabled,
				onChange: (value) => patch("vision", {
					...vision,
					enabled: value
				})
			})), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "开启后机器人可以理解 QQ 消息里的图片，需配合下方选择的视觉模型。")), (0, react.createElement)(ComboboxField, {
				key: "vision-model",
				id: "imqq-vision-model",
				label: "视觉模型",
				value: visionRef,
				placeholder: "提供方/模型，如 pi-ai/qwen-vl-max",
				options: visionChoices,
				loading: modelChoicesLoading,
				disabled: busy || !vision.enabled,
				help: visionHelp,
				panelNotice: modelChoicesError ? "候选加载失败，可直接输入「提供方/模型」" : void 0,
				onChange: applyVisionRef
			}), (0, react.createElement)("div", { className: "imqb-cfg-field" }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: "imqq-vision-prompt"
			}, "默认描述提示词"), (0, react.createElement)("textarea", {
				id: "imqq-vision-prompt",
				className: "imqb-cfg-textarea",
				value: vision.defaultPrompt ?? "",
				rows: 2,
				disabled: busy || !vision.enabled,
				onChange: (event) => patch("vision", { ...vision, defaultPrompt: event.target.value })
			}), (0, react.createElement)("p", { className: "imqb-cfg-hint" }, "模型没收到具体指令时用这句；明确任务时模型会自己给 prompt。")), (0, react.createElement)(NumberRow, {
				fieldKey: "vision-max-bytes",
				label: "视觉图片大小上限",
				value: vision.maxBytes ?? 10485760,
				min: 1024,
				max: 52428800,
				step: 1024,
				unit: "字节",
				disabled: busy || !vision.enabled,
				help: "超过上限的图片直接拒绝（不下载），默认 10MB。",
				onChange: (value) => patch("vision", { ...vision, maxBytes: value })
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "vision-max-tokens",
				label: "视觉输出 token 上限",
				value: vision.maxTokens ?? 1024,
				min: 64,
				max: 32768,
				step: 64,
				unit: "token",
				disabled: busy || !vision.enabled,
				help: "看图说话的输出上限；调大更细致，也更慢更贵。",
				onChange: (value) => patch("vision", { ...vision, maxTokens: value })
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "vision-timeout",
				label: "视觉调用超时",
				value: vision.timeoutMs ?? 120000,
				min: 1000,
				max: 1800000,
				step: 1000,
				unit: "毫秒",
				disabled: busy || !vision.enabled,
				help: "与宿主回合超时取先到者；超时会明确报错而不是干等。",
				onChange: (value) => patch("vision", { ...vision, timeoutMs: value })
			}), (0, react.createElement)("div", { className: "imqb-cfg-group-title" }, "附件发送"), (0, react.createElement)(BooleanRow, {
				fieldKey: "sendfile-restrict",
				label: "限制可发送目录",
				checked: form.sendFile?.restrictPaths !== false,
				tone: "warn",
				disabled: busy,
				help: "开（推荐）= 只允许媒体目录、工作目录与下方额外目录；关 = 机器人可发送任意可读文件，风险很高。",
				onChange: (value) => patch("sendFile", { ...form.sendFile ?? DEFAULT_SENDFILE, restrictPaths: value })
			}), (0, react.createElement)(BooleanRow, {
				fieldKey: "sendfile-presented",
				label: "自动发送 present 交付文件",
				checked: form.sendFile?.sendPresentedFiles !== false,
				disabled: busy,
				help: "模型用 present 声明的交付文件在轮末自动发到当前会话；关掉后只留文字。",
				onChange: (value) => patch("sendFile", { ...form.sendFile ?? DEFAULT_SENDFILE, sendPresentedFiles: value })
			}), (0, react.createElement)(NumberRow, {
				fieldKey: "sendfile-maxfiles",
				label: "单轮最多发送文件数",
				value: form.sendFile?.maxFiles ?? 4,
				min: 1,
				max: 20,
				unit: "个",
				disabled: busy,
				help: "一轮里最多投递几个文件，防止一次刷屏。",
				onChange: (value) => patch("sendFile", { ...form.sendFile ?? DEFAULT_SENDFILE, maxFiles: value })
			}), (0, react.createElement)(PathListField, {
				id: "imqq-extra-roots",
				label: "额外允许发送的目录",
				values: form.sendFile?.extraRoots ?? [],
				placeholder: "输入目录，如 /srv/share 或 ~/projects",
				disabled: busy,
				help: "机器人默认只能发送媒体目录与 Agent 工作目录下的文件。回车或点「添加」追加目录，支持绝对路径或以 ~ 开头；目录下的文件都可被机器人读取并发送到 QQ。",
				broadWarning: "列表里有 ~ 或 / 这类覆盖面过大的目录，其下所有文件都能被机器人读取并发送，建议移除并改为更具体的目录。",
				onChange: (extraRoots) => patch("sendFile", { ...form.sendFile ?? DEFAULT_SENDFILE, extraRoots })
			})) : null), 			(0, react.createElement)("div", { className: "imqb-cfg-feedbackbar" }, (0, react.createElement)("p", {
				className: `imqb-cfg-note${result === null ? "" : result.kind === "failed" ? " imqb-cfg-note--error" : " imqb-cfg-note--ok"}`,
				role: result?.kind === "failed" ? "alert" : "status",
				"aria-live": "polite"
			}, message), (0, react.createElement)("div", { className: "imqb-cfg-footer-actions" }, pendingConfirmation.current !== null || result?.kind === "failed" ? (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				disabled: busy || loading,
				onClick: retry
			}, loading ? "刷新中…" : "刷新配置") : null, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				disabled: busy || !dirty,
				onClick: () => {
					replaceDraft({
						baseline,
						form: baseline
					});
					setResult(null);
					setDraftNotice(null);
				}
			}, "撤销修改"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "primary",
				size: "sm",
				type: "submit",
				disabled: busy || !dirty
			}, busy ? "保存中…" : "保存"))));
		}
		//#endregion
		//#region src/client/views.ts
		/**
		* 视图层 —— 全部展示位共用的组合视图与图标。
		*
		* 组合根（QQBotView / QQBotPage / BindPanelBody）经 store 订阅状态；
		* 其余组件保持纯 props + 回调（可脱离宿主/网络测试）。席位 adapter
		* （seats.ts）只回答「挂在哪、用哪个视图」，内容演进只改本文件。
		*/
		/**
		* 设置栏目与主面板的完整视图：绑定面板 + 配置面板，共享同一 store 轮询。
		* 配置面板按绑定相位刷新（bound 态才拉取命令清单等 bound-only 数据）。
		*/
		/**
		 * 主视图 —— **整个面板就是我们的控制台**。
		 *
		 * 官方那套（绑定卡 / 服务范围 / 斜杠命令 / 配置）拆分收进
		 * 管理区「连接 / 配置」子页。功能一个没少，但视觉重心是我们的系统。
		 */
		function QQBotView() {
			const { state } = useBindState();
			const appId = state?.phase === "bound" ? state.appId : null;
			// 绑定卡单独成「连接」子页（配置表单在「配置」子页），交给 BnnSection 渲染
			/*
			 * 连接页：绑定态 + 配置态两块。
			 * 与其它 Tab 保持同一套「区头 + 卡片块」结构 —— 之前这里是裸堆两坨组件，
			 * 没有区头也没有卡片边界，看起来像没做完。
			 */
			// 连接页：只放绑定卡（扫码 / 手动 / 已绑定 / 解绑）。
			// 配置表单拆到管理区「配置」子页 —— 官方那套「绑定卡 + 配置面板」不再是一个整体塞在
			// 一个 Tab 里，而是拆成管理区的两个子页，功能一个不少。
			const official = (0, react.createElement)("div", { className: "imqb-stack" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "连接"),
					(0, react.createElement)("span", { className: "imqb-count" }, state?.phase === "bound" ? "已连接" : "未连接")),
				(0, react.createElement)("p", { className: "imqb-pane-sub" }, "绑定 QQ 机器人账号。回复行为与运行参数在「对话 / 系统」域的配置页。"),
				(0, react.createElement)("div", { className: "imqb-block", style: { "--bi": 0 } },
					(0, react.createElement)(BindPanelBody)));
			return (0, react.createElement)(BnnSection, { official });
		}
		/** 主面板页面：完整视图包一层滚动留白容器（plugins.detail.actions 的跳转目标） */
		function QQBotPage() {
			return (0, react.createElement)(BnnPage, null, (0, react.createElement)(QQBotView));
		}
		/**
		 * 记忆管理面板（独立面板，不是主面板里的 Tab）。
		 *
		 * 为什么拆出来：主面板是"运行状态与配置"，这里是"群里的数据资产"。
		 * 两类东西的更新频率、查看方式完全不同 —— 记忆是长期积累、偶尔翻；
		 * 状态是随时看。塞一起会让两个动作互相打断。
		 */
		function BnnMemoryPage() {
			const snapshot = useBnnSnapshot(true);
			return (0, react.createElement)(BnnPage, null, (0, react.createElement)("h2", {
				className: "imqb-pageTitle"
			}, "记忆管理"), (0, react.createElement)("p", {
				className: "imqb-pageDescription"
			}, "群记忆、群友小传、黑话、生日、关系、存档与日志。点类别展开，点条目看内容。"), (0, react.createElement)(BnnDataSection, {
				snapshot: snapshot
			}));
		}
		/** 记忆管理侧栏图标（层叠数据盘，与机器人图标区分） */
		function MemorySidebarIcon({ size = 16 }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				"aria-hidden": true
			}, (0, react.createElement)("path", {
				d: "M12 3C7 3 3 4.6 3 6.6v10.8C3 19.4 7 21 12 21s9-1.6 9-3.6V6.6C21 4.6 17 3 12 3Zm0 2c4.2 0 7 1.3 7 1.6S16.2 8.2 12 8.2 5 6.9 5 6.6 7.8 5 12 5Zm7 12.4c0 .3-2.8 1.6-7 1.6s-7-1.3-7-1.6v-2.1c1.5.9 4 1.4 7 1.4s5.5-.5 7-1.4v2.1Zm0-5c0 .3-2.8 1.6-7 1.6s-7-1.3-7-1.6V9.3c1.5.9 4 1.4 7 1.4s5.5-.5 7-1.4v3.1Z",
				fill: "currentColor"
			}));
		}
		/** 左侧栏入口图标（宿主传入 size：展开 18 / 收起 16；currentColor 跟随侧栏配色与选中态） */
		function QqBotSidebarIcon({ size = 16 }) {
			return (0, react.createElement)("svg", {
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				"aria-hidden": true
			}, (0, react.createElement)("path", {
				d: QQ_BOT_LOGO_PATH,
				fill: "currentColor"
			}));
		}
		/** 侧栏 Start 页引导图标（currentColor 跟随宿主容器配色，明暗主题自适应） */
		function BindGuideIcon() {
			return (0, react.createElement)("svg", {
				width: 24,
				height: 24,
				viewBox: "0 0 24 24",
				fill: "none",
				"aria-hidden": true
			}, (0, react.createElement)("path", {
				d: "M9.50039 11.1504C9.96983 11.1504 10.3504 11.5309 10.3504 12.0004V14.0004C10.3504 14.4698 9.96983 14.8504 9.50039 14.8504C9.03095 14.8504 8.65039 14.4698 8.65039 14.0004V12.0004C8.65039 11.5309 9.03095 11.1504 9.50039 11.1504Z",
				fill: "currentColor"
			}), (0, react.createElement)("path", {
				d: "M14.5004 11.1504C14.9698 11.1504 15.3504 11.5309 15.3504 12.0004V14.0004C15.3504 14.4698 14.9698 14.8504 14.5004 14.8504C14.0309 14.8504 13.6504 14.4698 13.6504 14.0004V12.0004C13.6504 11.5309 14.0309 11.1504 14.5004 11.1504Z",
				fill: "currentColor"
			}), (0, react.createElement)("path", {
				fillRule: "evenodd",
				clipRule: "evenodd",
				d: "M12.8504 5.3109C13.5299 4.99138 14.0004 4.30063 14.0004 3.5C14.0004 2.39543 13.1049 1.5 12.0004 1.5C10.8958 1.5 10.0004 2.39543 10.0004 3.5C10.0004 4.30065 10.4708 4.99141 11.1504 5.31092V6.18851C6.38487 6.61795 2.65039 10.6231 2.65039 15.5004V17.0004C2.65039 19.679 4.82181 21.8504 7.50039 21.8504H16.5004C19.179 21.8504 21.3504 19.679 21.3504 17.0004V15.5004C21.3504 10.6231 17.6159 6.61795 12.8504 6.18851V5.3109ZM12.0004 7.85039C7.77541 7.85039 4.35039 11.2754 4.35039 15.5004V17.0004C4.35039 18.7401 5.76069 20.1504 7.50039 20.1504H16.5004C18.2401 20.1504 19.6504 18.7401 19.6504 17.0004V15.5004C19.6504 11.2754 16.2254 7.85039 12.0004 7.85039Z",
				fill: "currentColor"
			}));
		}
		/** 插件详情「设置」按钮：仅在本包的 bundle / 组件行详情页渲染，其他插件不显示。
		*  样式走宿主统一 Button 原语（与详情页自身的更新/卸载按钮同规格）。 */
		function OpenQqBotAction({ subject, packageName, onOpen }) {
			if (subject?.kind !== "bundle" && subject?.kind !== "row") return null;
			if (subject.pkg?.name !== packageName) return null;
			if (subject.kind === "row" && subject.row?.moduleName !== packageName) return null;
			return (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				onClick: onOpen
			}, "设置");
		}
		//#endregion
		//#region src/client/bnn-panel.ts
		/**
		* BnnBot面板（概览 + 数据 + 模块）
		*
		* 规范：客户端不自己拉 HTTP，统一走宿主 connection 通道 ——
		* 与官方绑定页同款 rpcCall(endpoint, method, payload)。
		*/
		const BNN_ENDPOINT = "dsh-bnnqqbot/admin";
		const BNN_METHODS = {
			status: "admin.status",
			logsQuery: "logs.query",
			featuresList: "features.list",
			featuresSet: "features.set",
			toolsList: "tools.list",
			toolsSet: "tools.set",
			knowledgeStatus: "knowledge.status",
			knowledgeAdd: "knowledge.add",
			knowledgeDelete: "knowledge.delete",
			knowledgeScan: "knowledge.scan",
			dataSummary: "data.summary",
			dataBackup: "data.backup",
			modulesList: "modules.list",
			modulesToggle: "modules.toggle",
			pathsCheck: "paths.check",
			selftest: "admin.selftest",
			pathsList: "paths.list",
			pathsOverview: "paths.overview",
			pathsEnsure: "paths.ensure",
			pathsDerive: "paths.derive",
			logsList: "logs.list",
			logsRead: "logs.read",
			contentList: "content.list",
			contentRead: "content.read",
			tasksList: "tasks.list",
			tasksRun: "tasks.run",
			tasksConfigure: "tasks.configure",
			modulesMount: "modules.mount",
			modulesUnmount: "modules.unmount",
			modulesReload: "modules.reload",
			modulesInspect: "modules.inspect",
			modulesCommit: "modules.commit",
			modulesDiscard: "modules.discard",
			modulesRemove: "modules.remove",
			modulesDetail: "modules.detail",
			modulesConfig: "modules.config",
			modulesConfigSet: "modules.config.set",
			personaList: "persona.list",
			personaRead: "persona.read",
			personaWrite: "persona.write",
			personaImport: "persona.import",
			personaSelect: "persona.select",
			personaRemove: "persona.remove",
			rulesList: "rules.list",
			devReload: "dev.reload",
			platformSwap: "platform.swap",
			platformProbe: "platform.probe",
			platformScan: "platform.scan",
			rulesSet: "rules.set"
		};
		/** 概览页签数据拉取（三路并发，单路失败不拖垮整页） */
		function useBnnSnapshot(active) {
			const [state, setState] = react.useState({
				loading: false,
				error: "",
				status: null,
				data: [],
				modules: [],
				pathsCheck: null,
				selfTest: null,
				pathsInfo: null,
				logs: []
			});
			const load = react.useCallback(async () => {
				setState((prev) => ({
					...prev,
					loading: true,
					error: ""
				}));
				try {
					const [status, data, modules] = await Promise.all([
						rpcCall(BNN_ENDPOINT, BNN_METHODS.status),
						rpcCall(BNN_ENDPOINT, BNN_METHODS.dataSummary),
						rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesList)
					]);
					const optional = async (method, fallback) => {
						try {
							return await rpcCall(BNN_ENDPOINT, method);
						} catch {
							return fallback;
						}
					};
					const [pathsCheck, selfTest, logs, pathsInfo] = await Promise.all([
						optional(BNN_METHODS.pathsCheck, null),
						optional(BNN_METHODS.selftest, null),
						optional(BNN_METHODS.logsList, null),
						optional(BNN_METHODS.pathsList, null)
					]);
					setState({
						loading: false,
						error: "",
						status,
						data: data?.items ?? [],
						modules: modules?.items ?? [],
						pathsCheck,
						selfTest,
						pathsInfo,
						logs: logs?.items ?? []
					});
				} catch (error) {
					setState((prev) => ({
						...prev,
						loading: false,
						error: error instanceof RpcError ? error.message : String(error)
					}));
				}
			}, []);
			react.useEffect(() => {
				if (active) void load();
			}, [active, load]);
			return {
				...state,
				reload: load
			};
		}
		/** 键值行 */
		function BnnStat({ label, value }) {
			return (0, react.createElement)("div", {
				className: "imqb-status-row"
			}, (0, react.createElement)("p", {
				className: "imqb-status-title"
			}, label), (0, react.createElement)("p", {
				className: "imqb-status-sub"
			}, String(value ?? "—")));
		}
		/**
		 * 数据浏览区块（独立组件：主面板只放一行调用，避免深层嵌套数错括号）。
		 *
		 * @param {{snapshot:object}} p
		 */
		/**
		 * createElement 的短别名。
		 *
		 * 这个文件里的 UI 全是 `(0, react.createElement)(tag, props, ...children)`，
		 * 三层以上嵌套时括号能对到心态爆炸（改崩过两次）。
		 * 用 `h(...)` 写同样的结构，嵌套深度和字符数都少一半。
		 */
		const h = react.createElement;

		/**
		 * 骨架屏 —— 取代纯文字「读取中…」。
		 *
		 * rows 给几行占位；card 为 true 时套一层卡片边框，贴合列表/键值区的观感。
		 * 纯装饰：aria-hidden，读屏仍由外层 aria-busy / role=status 文本负责。
		 */
		function Skeleton({ rows = 3, card = false }) {
			const list = [];
			for (let i = 0; i < rows; i += 1) list.push(h("div", { key: i, className: "imqb-skeleton-row" }));
			return h("div", {
				className: "imqb-skeleton" + (card ? " imqb-skeleton--card" : ""),
				"aria-hidden": "true",
			}, list);
		}

		/**
		 * 数值变化脉冲 —— 值变了闪一下，不改变布局与文案。
		 *
		 * 不用 key 换挂载（会丢焦点）：比较上一次的值，变了就挂 .imqb-value-pulse，
		 * 动画结束由 onAnimationEnd 摘掉类，回归干净 DOM。
		 */
		function ValuePulse({ value, className, children }) {
			const prev = react.useRef(value);
			const [pulse, setPulse] = react.useState(false);
			react.useEffect(() => {
				if (prev.current === value) return;
				prev.current = value;
				setPulse(true);
			}, [value]);
			return h("span", {
				className: [className, pulse ? "imqb-value-pulse" : ""].filter(Boolean).join(" "),
				onAnimationEnd: () => setPulse(false),
			}, children);
		}

		/**
		 * 数据浏览器 —— 三层展开。
		 *
		 *   ① 类别
		 *   ② 该类别的文件列表
		 *   ③ 文件内容（可编辑 / 保存 / 删除）
		 *
		 * 删除是移到 archive/，不是真删 —— 改坏了能找回。
		 */
		function BnnDataSection({ snapshot }) {
			const [kind, setKind] = react.useState("");
			const [entries, setEntries] = react.useState([]);
			const [file, setFile] = react.useState("");
			const [text, setText] = react.useState("");
			const [dirty, setDirty] = react.useState(false);
			const [busy, setBusy] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [filter, setFilter] = react.useState("");
			const [confirmDel, setConfirmDel] = react.useState(false);
			const list = Array.isArray(snapshot.data) ? snapshot.data : [];

			const loadEntries = async (id) => {
				const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.contentList, { kind: id });
				setEntries(Array.isArray(r?.entries) ? r.entries : []);
			};

			const pickKind = async (id) => {
				setMsg("");
				if (kind === id) { setKind(""); setFile(""); setEntries([]); return; }
				setKind(id); setFile(""); setText(""); setDirty(false); setFilter("");
				try { await loadEntries(id); }
				catch (e) { setMsg("读取失败：" + String((e && e.message) || e)); }
			};

			const pickFile = async (name) => {
				setMsg("");
				if (file === name) { setFile(""); setText(""); return; }
				setBusy(name);
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.contentRead, { kind, name });
					setFile(name);
					setText(String(r?.text ?? ""));
					setDirty(false);
				} catch (e) { setMsg("读取失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};

			const save = async () => {
				if (!file) return;
				setBusy("save"); setMsg("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.contentWrite, { kind, name: file, text });
					setDirty(false);
					setMsg("✅ 已保存 " + file);
				} catch (e) { setMsg("❌ 保存失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};

			const remove = async () => {
				if (!file) return;
				setBusy("del"); setMsg("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.contentDelete, { kind, name: file });
					setMsg("✅ 已删除 " + file + "（移到 archive，可恢复）"); setConfirmDel(false);
					setFile(""); setText(""); setDirty(false);
					await loadEntries(kind);
				} catch (e) { setMsg("❌ 删除失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};

			// ③ 文件内容区
			const fileEditor = h("div", { style: { marginTop: 8 } },
				h("textarea", {
					className: "imqb-edit",
					value: text,
					spellCheck: false,
					onChange: (ev) => { setText(ev.target.value); setDirty(true); },
				}),
				h("div", { className: "imqb-edit-bar" },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm", disabled: busy === "save" || !dirty,
						onClick: () => { void save(); },
					}, busy === "save" ? "保存中…" : dirty ? "保存" : "未修改"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm",
						onClick: () => { setText(""); setDirty(true); },
					}, "清空"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", className: "imqb-danger", disabled: busy === "del",
						onClick: () => { setConfirmDel(true); },
					}, busy === "del" ? "删除中…" : "删除"),
					confirmDel ? (0, react.createElement)(react.Fragment, null,
						(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "primary", size: "sm", className: "imqb-danger-fill", disabled: busy === "del",
							onClick: () => { setConfirmDel(false); void remove(); },
						}, "确认删除"),
						(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "ghost", size: "sm", disabled: busy === "del",
							onClick: () => { setConfirmDel(false); },
						}, "取消")) : null));

			// ② 文件列表
			const fileList = openKindEntries(entries, file, busy, pickFile, fileEditor, filter, setFilter);

			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "数据浏览"),
					h(ValuePulse, { className: "imqb-count", value: list.length }, list.length + " 类")),
				h("p", { className: "imqb-note" }, "点类别展开文件，点文件看内容。内容可直接改，保存后立即生效；删除会移到 archive，可恢复。"),
				msg ? h("p", { className: "imqb-mgmt-msg" }, msg) : null,
				list.length === 0 ? h("p", { className: "imqb-mgmt-empty" }, "暂无数据类别") : null,
				h("ul", { className: "imqb-list" },
					list.map((item) => {
						const id = String(item.id ?? "");
						const opened = kind === id;
						return h("li", { key: id, className: "imqb-row imqb-row--stack" },
							h("div", { className: "imqb-row-inline" },
								h(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "outline", size: "sm",
									onClick: () => { void pickKind(id); },
								}, opened ? "−" : "+"),
								h("span", { className: "imqb-row-name" }, String(item.label ?? id)),
								h("span", { className: "imqb-row-id" }, id),
								h("span", {
									className: "imqb-badge " + (item.exists === false ? "imqb-badge--off" : "imqb-badge--ok"),
									style: { marginLeft: "auto" },
								}, String(item.count ?? 0))),
							opened ? fileList : null);
					})));
		}

		/** 第二层：文件列表（抽出来避免嵌套过深） */
		function openKindEntries(entries, file, busy, pickFile, fileEditor, filter = "", setFilter = null) {
			if (entries.length === 0) return h("p", { className: "imqb-note", style: { paddingLeft: 50 } }, "这个类别下没有文件");
			const kw = String(filter || "").trim().toLowerCase();
			const matched = kw === "" ? entries : entries.filter((e) => String(e.name ?? "").toLowerCase().includes(kw));
			const shown = matched.slice(0, 50);
			const search = h("div", { key: "search", style: { paddingLeft: 50, marginTop: 6 } },
				h("input", {
					className: "imqb-diag-filter",
					type: "search",
					placeholder: "筛选文件名（如 2026-12 / 猫 / points）",
					value: String(filter || ""),
					onChange: setFilter ? (ev) => setFilter(ev.target.value) : undefined,
				}),
				kw !== "" ? h("span", { className: "imqb-row-id" }, "匹配 " + matched.length + " / " + entries.length) : null);
			if (shown.length === 0) return h("div", { key: "empty" }, search, h("p", { className: "imqb-note", style: { paddingLeft: 50 } }, "没有匹配的文件"));
			return h("div", { key: "list-wrap" }, search, h("ul", { className: "imqb-list", style: { marginTop: 8 } },
				shown.map((e) => {
					const nm = String(e.name ?? "");
					const opened = file === nm;
					return h("li", { key: nm, className: "imqb-row imqb-row--stack" },
						h("div", { className: "imqb-row-inline" },
							h(_deepseek_ai_dsh_client_ui_primitives.Button, {
								variant: "ghost", size: "sm", disabled: busy === nm,
								onClick: () => { void pickFile(nm); },
							}, busy === nm ? "…" : opened ? "收起" : "打开"),
							h("span", { className: "imqb-row-name imqb-mono-name" }, nm),
							h("span", { className: "imqb-row-id", style: { marginLeft: "auto" } }, Math.round(Number(e.size ?? 0) / 1024) + " KB")),
						opened ? fileEditor : null);
				}),
				matched.length > 50 ? h("p", { key: "more", className: "imqb-note", style: { paddingLeft: 50 } }, "只显示前 50 条，用筛选缩小范围。") : null));
		}

		/** 面板主体 */
		/**
		 * 任务管理区：调度器的全部任务。
		 *
		 * 这是「统一管理系统」的一块 —— 和模块、记忆、日志同一层的管理对象。
		 * 每个任务能看周期/上次结果/详情，也能立刻跑一次、暂停。
		 */
		/** 诊断日志区：运行时事件列表（可筛选、可刷新、可展开看数据） */
		/**
		 * 路径管理：目录推导 / 缺失补全 / 创建。
		 *
		 * 为什么单独一页：cwd / dataRoot 填错时表现是「数据跑别处去了、模块装不上、备份找不到」，
		 * 之前只能靠猜路径。这里把每个目录的**推导来源**和**是否存在**摆出来，缺失可一键补齐；
		 * 补全只允许创建推导表里的目录，不接受任意路径（防越权写盘）。
		 */
		function BnnPathsSection() {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [loading, setLoading] = react.useState(false);
			const [err, setErr] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [busy, setBusy] = react.useState("");
			const [deriveInput, setDeriveInput] = react.useState("");
			const [deriveResult, setDeriveResult] = react.useState(null);
			const load = react.useCallback(() => {
				setLoading(true); setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.pathsOverview)
					.then((r) => { setData(r); })
					.catch((e) => { setErr("读取失败：" + String((e && e.message) || e)); setData(null); })
					.finally(() => { setLoading(false); });
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const rows = data && Array.isArray(data.rows) ? data.rows : [];
			const missing = rows.filter((row) => !row.isDir);
			const ensure = async (ids) => {
				if (!Array.isArray(ids) || ids.length === 0) { setMsg("没有缺失目录"); return; }
				setBusy(ids.length === 1 ? ids[0] : "all"); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.pathsEnsure, { ids: ids });
					const failed = Array.isArray(r.failed) ? r.failed : [];
					setMsg((failed.length === 0 ? "✅ " : "⚠️ ") + "创建 " + (r.created || []).length + " 个，已存在 " + (r.existed || []).length + " 个" + (failed.length ? "，失败 " + failed.length + "：" + failed.map((f) => f.id + " " + f.error).slice(0, 2).join(" / ") : ""));
					load();
				}
				catch (e) { setMsg("❌ 创建失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const derive = async () => {
				if (deriveInput.trim() === "") { setDeriveResult({ error: "先输入一个路径" }); return; }
				try { setDeriveResult(await rpcCall(BNN_ENDPOINT, BNN_METHODS.pathsDerive, { input: deriveInput })); }
				catch (e) { setDeriveResult({ error: String((e && e.message) || e) }); }
			};
			const groups = [];
			for (const row of rows) {
				const name = row.group || "其他";
				let hit = groups.find((x) => x.name === name);
				if (!hit) { hit = { name: name, rows: [] }; groups.push(hit); }
				hit.rows.push(row);
			}
			const rowEl = (row) => h("li", { key: row.id, className: "imqb-row" },
				h("div", { className: "imqb-row-main" },
					h("div", { className: "imqb-row-head" },
						h("span", { className: "imqb-row-name" }, row.label || row.id),
						h("span", { className: row.isDir ? "imqb-badge imqb-badge--ok" : "imqb-badge imqb-badge--fail" }, row.isDir ? "存在" : "缺失")),
					h("div", { className: "imqb-row-id", title: row.path }, row.path),
					row.derived ? h("div", { className: "imqb-row-meta" }, "推导：" + row.derived) : null),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy !== "" || row.isDir, onClick: () => { void ensure([row.id]); } }, busy === row.id ? "创建中…" : row.isDir ? "已存在" : "创建"));
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "路径管理"),
					h(ValuePulse, { className: "imqb-count", value: missing.length }, missing.length + " 个缺失"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: loading || busy !== "" || missing.length === 0, onClick: () => { void ensure(missing.map((r) => r.id)); } }, busy === "all" ? "创建中…" : "一键补全缺失目录"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: loading, onClick: load }, loading ? "读取中…" : "刷新")),
				h("p", { className: "imqb-note" }, "关键目录的真实路径与推导来源：工作区 → Bot 根 → 数据根 → 数据类别。缺失的可直接创建；只允许创建下表列出的目录，不会写到别处。"),
				data && Array.isArray(data.inputs) && data.inputs.length > 0 ? h("div", { className: "imqb-stack" },
					h("h4", { className: "imqb-pane-title" }, "配置输入（推导核对）"),
					data.inputs.map((it) => h("div", { key: it.key, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, it.label),
						h("span", { className: "imqb-kv-value" }, it.raw === "" ? it.fallback : (it.error ? "⚠️ " + it.error : it.resolved + (it.exists ? "（存在）" : "（" + String(it.hint || "") + "）")))))) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				msg ? h("p", { className: msg.startsWith("✅") ? "imqb-note" : "imqb-note imqb-note--error" }, msg) : null,
				loading && rows.length === 0 ? h(Skeleton, { rows: 4, card: true }) : null,
				data ? h("div", null, groups.map((g) => h("div", { key: g.name, className: "imqb-stack" }, h("h4", { className: "imqb-pane-title" }, g.name), h("ul", { className: "imqb-list" }, g.rows.map(rowEl))))) : null,
				h("h4", { className: "imqb-pane-title" }, "路径推导"),
				h("p", { className: "imqb-note" }, "输入任意路径（支持 ~ 与相对路径），推导出规范化绝对路径、Bot 根与存在性；用来核对 cwd / dataRoot 填得对不对。"),
				h("div", { className: "imqb-cfg-field" },
					h("input", { className: "imqb-cfg-input", type: "text", placeholder: "如 ~/DSH/Bot/用户数据 或 ./Bot", value: deriveInput, onChange: (e) => setDeriveInput(e.target.value) }),
					h("div", { className: "imqb-cfg-actions" },
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => { void derive(); } }, "推导"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { setDeriveInput(data && data.dataRoot ? data.dataRoot : ""); setDeriveResult(null); } }, "用当前数据根"))),
				deriveResult && deriveResult.error ? h("p", { className: "imqb-note imqb-note--error" }, deriveResult.error) : null,
				deriveResult && !deriveResult.error ? h("div", null,
					h("div", { className: "imqb-kv" },
						h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "结果"), h("span", { className: "imqb-kv-value" }, deriveResult.resolved)),
						h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "Bot 根"), h("span", { className: "imqb-kv-value" }, deriveResult.botRoot ? deriveResult.botRoot : "不在工作区（不套用 Bot 根）")),
						h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "客户端数据根"), h("span", { className: "imqb-kv-value" }, deriveResult.inClientRoot ? (deriveResult.clientRoot + "（App/引擎 HOME，不是 Bot 数据）") : "不在客户端数据根内")),
						h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "存在"), h("span", { className: "imqb-kv-value" }, (deriveResult.exists ? (deriveResult.isDir ? "是（目录）" : "是（文件）") : "否") + " · " + String(deriveResult.hint || "")))),
					h("ol", { className: "imqb-note" }, (deriveResult.steps || []).map((step, i) => h("li", { key: i }, step.label + " → " + step.path + (step.note ? "（" + step.note + "）" : ""))))) : null);
		}
		/** 内置功能开关（4.0）：内置模块固化不可卸载，只能按引擎/功能逐个开关。 */
		function BnnFeaturesSection() {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [busy, setBusy] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const load = react.useCallback(() => {
				setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.featuresList)
					.then((r) => setData(r || null))
					.catch((e) => setErr("读取失败：" + String((e && e.message) || e)));
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const toggle = async (id, enabled) => {
				setBusy(id);
				setMsg("");
				setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.featuresSet, { id, enabled });
					const canReload = !(r && r.reload && r.reload.scheduled === false);
					const reloaded = canReload ? await afterPluginReload("✅ 已" + (enabled ? "开启" : "关闭") + " " + id + "，插件已重载", "⚠️ 已" + (enabled ? "开启" : "关闭") + " " + id + "；自动重载超时，请重启 DSH") : false;
					if (!canReload) notify("⚠️ 已" + (enabled ? "开启" : "关闭") + " " + id + "；自动重载不可用，请重启 DSH", "warn", 6000);
					setMsg(reloaded ? "已" + (enabled ? "开启" : "关闭") + " " + id + "（已重载生效）" : "已" + (enabled ? "开启" : "关闭") + " " + id + "（请重启 DSH）");
					await load();
				} catch (e) {
					setErr("操作失败：" + String((e && e.message) || e));
				} finally {
					setBusy("");
				}
			};
			const items = Array.isArray(data?.items) ? data.items : [];
			const onCount = items.filter((x) => x.enabled).length;
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "内置功能"),
					h(ValuePulse, { className: "imqb-count", value: onCount }, onCount + " / " + items.length + " 开启"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: load }, "刷新")),
				h("p", { className: "imqb-note" }, "内置模块已固化在插件里，不能卸载；这里按功能逐个开关（保存后自动重载生效；关闭后对应命令、工具与事件都不再注册）。"),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				items.length === 0 ? h("p", { className: "imqb-note" }, "暂无可开关的功能（或基础层未就绪）。") : null,
				h("div", { className: "imqb-kv" }, items.map((it) => h("div", { key: it.id, className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, it.id),
					h("span", { className: "imqb-kv-value" }, it.enabled ? "已开启" : "已关闭"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: it.enabled ? "outline" : "primary", size: "sm", disabled: busy === it.id,
						onClick: () => void toggle(it.id, !it.enabled),
					}, busy === it.id ? "处理中…" : (it.enabled ? "关闭" : "开启"))))));
		}
		/** 工具开关（4.0）：列出所有已注册工具，单独关闭后重启不注册。 */
		function BnnToolsSection() {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [busy, setBusy] = react.useState("");
			const [filter, setFilter] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const load = react.useCallback(() => {
				setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.toolsList)
					.then((r) => setData(r || null))
					.catch((e) => setErr("读取失败：" + String((e && e.message) || e)));
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const toggle = async (name, enabled) => {
				setBusy(name);
				setMsg("");
				setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.toolsSet, { name, enabled });
					const canReload = !(r && r.reload && r.reload.scheduled === false);
					const reloaded = canReload ? await afterPluginReload("✅ 已" + (enabled ? "开启" : "关闭") + " " + name + "，插件已重载", "⚠️ 已" + (enabled ? "开启" : "关闭") + " " + name + "；自动重载超时，请重启 DSH") : false;
					if (!canReload) notify("⚠️ 已" + (enabled ? "开启" : "关闭") + " " + name + "；自动重载不可用，请重启 DSH", "warn", 6000);
					setMsg(reloaded ? "已" + (enabled ? "开启" : "关闭") + " " + name + "（已重载生效）" : "已" + (enabled ? "开启" : "关闭") + " " + name + "（请重启 DSH）");
					await load();
				} catch (e) { setErr("操作失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const all = data && Array.isArray(data.items) ? data.items : [];
			const kw = filter.trim().toLowerCase();
			const items = kw === "" ? all : all.filter((x) => (String(x.name) + " " + String(x.family) + " " + String(x.module) + " " + String(x.description)).toLowerCase().includes(kw));
			const onCount = all.filter((x) => x.enabled).length;
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "工具开关"),
					h(ValuePulse, { className: "imqb-count", value: onCount }, onCount + " / " + all.length + " 开启"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: load }, "刷新")),
				h("p", { className: "imqb-note" }, "全部已注册工具（内置 + 模块）。开关保存后自动重载生效，关闭后模型看不到该工具；功能级开关在「功能」页。完整清单见 docs/工具清单.md。"),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("input", { className: "imqb-diag-filter", type: "search", placeholder: "筛选：工具名 / 分类 / 模块 / 说明", value: filter, onChange: (e) => setFilter(e.target.value) }),
				items.length === 0 ? h("p", { className: "imqb-note" }, kw ? "没有匹配的工具。" : "没有已注册的工具（基础层未就绪）。") : null,
				h("div", { className: "imqb-kv" }, items.map((it) => h("div", { key: it.name, className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, it.name),
					h("span", { className: "imqb-kv-value" }, "[" + it.family + "] " + (it.description || it.module)),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: it.enabled ? "outline" : "primary", size: "sm", disabled: busy === it.name, onClick: () => { void toggle(it.name, !it.enabled); } }, busy === it.name ? "处理中…" : (it.enabled ? "关闭" : "开启"))))));
		}
		/** 共享知识库（4.0）：QQ 端与 DSH 面板共用；统计 / 添加 / 删除 / 扫描资料。 */
		function BnnKnowledgeSection() {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [scope, setScope] = react.useState("global");
			const [title, setTitle] = react.useState("");
			const [text, setText] = react.useState("");
			const [filter, setFilter] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const [busy, setBusy] = react.useState("");
			const load = react.useCallback(() => {
				setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeStatus)
					.then((r) => setData(r || null))
					.catch((e) => setErr("读取失败：" + String((e && e.message) || e)));
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const add = async () => {
				if (!title.trim() || !text.trim()) { setErr("标题与正文都不能为空"); return; }
				setBusy("add");
				setMsg("");
				setErr("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeAdd, { title: title.trim(), text, scope });
					setTitle("");
					setText("");
					setMsg("已保存到" + (scope === "global" ? "共享库" : "群 " + scope));
					await load();
				} catch (e) { setErr("保存失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const del = async (it) => {
				setBusy("del:" + it.id);
				setMsg("");
				setErr("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeDelete, { id: it.id, scope: it.group });
					setMsg("已删除《" + it.title + "》");
					await load();
				} catch (e) { setErr("删除失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const scan = async (force) => {
				setBusy("scan");
				setMsg("");
				setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeScan, { force: force === true });
					setMsg("扫描完成：新增 " + (r.added || 0) + " / 更新 " + (r.updated || 0) + " / 跳过 " + (r.skipped || 0) + " / 清理 " + (r.removed || 0));
					await load();
				} catch (e) { setErr("扫描失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const stats = data && data.stats ? data.stats : { total: 0, chars: 0, groups: [], bySource: {}, lastScanAt: "" };
			const all = data && Array.isArray(data.items) ? data.items : [];
			const kw = filter.trim().toLowerCase();
			const items = kw === "" ? all : all.filter((x) => (String(x.title || "") + " " + String(x.source || "") + " " + String(x.group || "")).toLowerCase().includes(kw));
			const bySource = Object.entries(stats.bySource || {}).map(([k, v]) => k + " " + v).join(" / ");
			const groupList = Array.isArray(stats.groups) ? stats.groups : [];
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "共享知识库"),
					h(ValuePulse, { className: "imqb-count", value: stats.total }, stats.total + " 篇 / " + stats.chars + " 字"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "scan", onClick: () => { void scan(false); } }, busy === "scan" ? "扫描中…" : "扫描资料"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "scan", onClick: () => { void scan(true); } }, "强制重扫")),
				h("p", { className: "imqb-note" }, "QQ 端与 DSH 面板共用的知识库：共享库（global）所有群可见，自动扫描 场景/事件库/人格/旧事实库/项目资料/图库索引；QQ 端用 /知识 添加/导入/搜索 或 /知识库 记本群；这里可以直接增删。"),
				h("div", { className: "imqb-kv" },
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "分组"), h("span", { className: "imqb-kv-value" }, groupList.length ? groupList.map((g) => (g.shared ? "共享 " : g.group + " ") + g.count).join(" / ") : "空")),
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "来源"), h("span", { className: "imqb-kv-value" }, bySource || "空")),
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "上次扫描"), h("span", { className: "imqb-kv-value" }, stats.lastScanAt || "从未"))),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("div", { className: "imqb-stack" },
					h("h4", { className: "imqb-pane-title" }, "添加一篇"),
					h("div", { className: "imqb-cfg-field" },
						h("input", { className: "imqb-cfg-input", type: "text", placeholder: "标题（如 报销流程 / 办公资料）", value: title, onChange: (e) => setTitle(e.target.value) })),
					h("div", { className: "imqb-cfg-field" },
						h("textarea", { className: "imqb-cfg-input", rows: 4, placeholder: "正文（Markdown；QQ 端 /知识 搜索 与模型 memory_search 都能检索到）", value: text, onChange: (e) => setText(e.target.value) })),
					h("div", { className: "imqb-cfg-actions" },
						h("select", { className: "imqb-diag-select", value: scope, onChange: (e) => setScope(e.target.value) },
							h("option", { value: "global" }, "共享库（所有群可见）"),
							groupList.filter((g) => !g.shared).map((g) => h("option", { key: g.group, value: g.group }, "群 " + g.group))),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "add", onClick: () => { void add(); } }, busy === "add" ? "保存中…" : "保存"))),
				h("div", { className: "imqb-stack" },
					h("h4", { className: "imqb-pane-title" }, "已有条目（" + items.length + "）"),
					h("input", { className: "imqb-diag-filter", type: "search", placeholder: "筛选：标题 / 来源 / 群 id", value: filter, onChange: (e) => setFilter(e.target.value) }),
					items.length === 0 ? h("p", { className: "imqb-note" }, kw ? "没有匹配的条目。" : "还没有条目，点「扫描资料」或手动添加。") : null,
					h("div", { className: "imqb-kv" }, items.slice(0, 200).map((it) => h("div", { key: it.group + ":" + it.id, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, (it.shared ? "共享" : "群") + " · " + (it.source || "manual")),
						h("span", { className: "imqb-kv-value" }, it.title + "（" + (it.chars || 0) + " 字）"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "del:" + it.id, onClick: () => { void del(it); } }, "删除"))))));
		}
		function BnnLogsSection() {
			const [items, setItems] = react.useState([]);
			const [loading, setLoading] = react.useState(false);
			const [filter, setFilter] = react.useState("");
			const [level, setLevel] = react.useState("");
			const [moduleName, setModuleName] = react.useState("");
			const [err, setErr] = react.useState("");
			const [expanded, setExpanded] = react.useState(-1);
			const load = react.useCallback(() => {
				setLoading(true);
				setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.logsQuery, { level, module: moduleName.trim(), keyword: filter.trim(), limit: 300 })
					.then((r) => { setItems(Array.isArray(r?.entries) ? r.entries : []); })
					.catch((e) => { setErr("读取失败：" + String((e && e.message) || e)); setItems([]); })
					.finally(() => { setLoading(false); });
			}, [level, moduleName, filter]);
			react.useEffect(() => { void load(); }, [load]);
			const shown = items;
			const exportLogs = () => {
				try {
					const data = shown.map((x) => JSON.stringify(x)).join("\n");
					const blob = new Blob([data], { type: "application/jsonl" });
					const a = document.createElement("a");
					a.href = URL.createObjectURL(blob);
					a.download = "bnn-logs-" + Date.now() + ".jsonl";
					a.click();
					URL.revokeObjectURL(a.href);
				} catch (e) { setErr("导出失败：" + String((e && e.message) || e)); }
			};
			return (0, react.createElement)("div", { className: "imqb-stack" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "运行日志"),
					(0, react.createElement)(ValuePulse, { className: "imqb-count", value: shown.length }, shown.length + " 条"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm", disabled: shown.length === 0, onClick: exportLogs,
					}, "导出"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", disabled: loading,
						onClick: load,
					}, loading ? "读取中…" : "刷新")),
				(0, react.createElement)("p", { className: "imqb-note" }, "结构化运行日志（级别 / 模块 / traceId；落盘 logs/bnn-日期.log 与 error-日期.log）。排查「发了没收到 / 为什么没回我 / 引用失效 / 频控」时按级别、模块或关键词筛；点行展开结构化字段。"),
				(0, react.createElement)("div", { className: "imqb-filter-row" },
					(0, react.createElement)("select", {
						className: "imqb-diag-select", value: level,
						onChange: (e) => setLevel(e.target.value),
					},
						(0, react.createElement)("option", { value: "" }, "全部级别"),
						["debug", "info", "warn", "error"].map((lv) => (0, react.createElement)("option", { key: lv, value: lv }, lv))),
					(0, react.createElement)("input", {
						className: "imqb-diag-module", type: "search",
						placeholder: "模块（如 gateway / misc-kb）",
						value: moduleName,
						onChange: (e) => setModuleName(e.target.value),
					}),
					(0, react.createElement)("input", {
						className: "imqb-diag-filter",
						type: "search",
						placeholder: "筛选：关键词或字段（如 40034100 / send-out）",
						value: filter,
						onChange: (e) => setFilter(e.target.value),
					})),
				err ? (0, react.createElement)("p", { className: "imqb-note imqb-note--error" }, err) : null,
				loading ? (0, react.createElement)(Skeleton, { rows: 3, card: true }) : null,
				!loading && shown.length === 0 ? (0, react.createElement)("p", { className: "imqb-note" }, (filter || level || moduleName) ? "没有匹配的事件。" : "暂无记录") : null,
				(0, react.createElement)("div", { className: "imqb-diag" },
					shown.slice(0, 200).map((d, i) => (0, react.createElement)("div", { key: i, className: "imqb-diag-row imqb-diag-row--click", onClick: () => setExpanded(expanded === i ? -1 : i) },
						(0, react.createElement)("code", null, String(d.level || "info")),
						(0, react.createElement)("span", null, String(d.at || "").slice(11, 19)),
						(0, react.createElement)("span", { className: "imqb-diag-data" }, "[" + String(d.module || "") + "] " + String(d.message || "")),
						expanded === i && d.data ? (0, react.createElement)("pre", { className: "imqb-diag-json" }, JSON.stringify(d.data, null, 2)) : null))));
		}
		/**
		 * 人格管理：看路径、读改角色卡、导入人格包、切换默认/群级人格（规则层已代码化，手写规则 md 不再需要）。
		 *
		 * 为什么单开一个 Tab：人格是「她是谁」，和运行状态/数据资产不是一类东西；
		 * 而且这里改的是**文件**（角色卡 .md / 规则 .md），要能看见真实路径 ——
		 * 之前只能靠聊天里问，改错了也看不出改到哪。
		 */
		function BnnPersonaSection() {
			const h = react.createElement;
			const [info, setInfo] = react.useState(null);
			const [loading, setLoading] = react.useState(false);
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const [dir, setDir] = react.useState("角色卡");
			const [file, setFile] = react.useState("");
			const [text, setText] = react.useState("");
			const [dirty, setDirty] = react.useState(false);
			const [busy, setBusy] = react.useState(false);
			const [importPrev, setImportPrev] = react.useState(null);
			const [removePending, setRemovePending] = react.useState("");
			const fileRef = react.useRef ? react.useRef(null) : { current: null };

			const load = react.useCallback(async () => {
				setLoading(true); setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaList);
					setInfo(r);
				} catch (e) {
					setErr("读取失败：" + String((e && e.message) || e));
				} finally { setLoading(false); }
			}, []);
			react.useEffect(() => { void load(); }, [load]);

			const openFile = async (d, name) => {
				setBusy(true); setErr(""); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaRead, { dir: d, name });
					setDir(d); setFile(name); setText(String((r && r.text) || "")); setDirty(false);
				} catch (e) { setErr("打开失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};

			const save = async () => {
				if (!file) return;
				setBusy(true); setErr(""); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaWrite, { dir, name: file, text });
					setDirty(false);
					setMsg("已保存（" + String((r && r.bytes) || 0) + " 字节）" + (r && r.backup ? "，原文件已备份" : ""));
					await load();
				} catch (e) { setErr("保存失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};

			const remove = async (d, name) => {
				setBusy(true); setErr(""); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaRemove, { dir: d, name });
					setMsg("已移到归档：" + String((r && r.archivedTo) || "")); setRemovePending("");
					if (file === name && dir === d) { setFile(""); setText(""); setDirty(false); }
					await load();
				} catch (e) { setErr("删除失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};

			const select = async (name) => {
				setBusy(true); setErr(""); setMsg("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaSelect, { name, groupId: "" });
					setMsg("已设为默认人格：" + name);
					await load();
				} catch (e) { setErr("切换失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};

			const pickImport = async (ev) => {
				const f = ev && ev.target && ev.target.files ? ev.target.files[0] : null;
				if (!f) return;
				setErr(""); setMsg("");
				try {
					if (/\.zip$/i.test(f.name)) {
						const b64 = await new Promise((resolve, reject) => {
							const fr = new FileReader();
							fr.onload = () => {
								const s = String(fr.result || "");
								const i = s.indexOf(",");
								resolve(i >= 0 ? s.slice(i + 1) : s);
							};
							fr.onerror = () => reject(new Error("读取文件失败"));
							fr.readAsDataURL(f);
						});
						setImportPrev({ kind: "zip", name: f.name, zipBase64: b64 });
					} else if (/\.md$/i.test(f.name)) {
						const txt = await f.text();
						setImportPrev({ kind: "md", name: f.name, files: [{ dir: "角色卡", name: f.name, text: txt }] });
					} else {
						setErr("只支持 .md 或 .zip");
					}
				} catch (e) { setErr("读取失败：" + String((e && e.message) || e)); }
			};

			const doImport = async (overwrite) => {
				if (!importPrev) return;
				setBusy(true); setErr(""); setMsg("");
				try {
					const payload = importPrev.kind === "zip"
						? { zipBase64: importPrev.zipBase64, overwrite: overwrite === true }
						: { files: importPrev.files, overwrite: overwrite === true };
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.personaImport, payload);
					setMsg("已导入 " + ((r && r.written) || []).length + " 个文件：" + ((r && r.written) || []).join("、"));
					setImportPrev(null);
					if (fileRef.current) fileRef.current.value = "";
					await load();
				} catch (e) { setErr("导入失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};

			const btn = (label, onClick, opts) => h(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: (opts && opts.variant) || "outline",
				size: "sm",
				disabled: busy || (opts && opts.disabled === true),
				onClick,
			}, label);

			const listKey = dir === "角色卡" ? "personas" : "rules";
			const listOf = info && Array.isArray(info[listKey]) ? info[listKey] : [];
			const bare = (n) => String(n).replace(/\.md$/, "");

			const children = [];

			// 标题行
			children.push(h("div", { className: "imqb-pane-head", key: "head" },
				h("h4", { className: "imqb-pane-title" }, "人格"),
				h("span", { className: "imqb-count" },
					info ? (info.personas || []).length + " 张卡 · " + ((info.rules || []).filter((n) => !/^40-门禁规则\.md$/.test(String(n && n.name || n))).length) + " 条自定义规则" : ""),
				btn(loading ? "读取中…" : "刷新", () => { void load(); }, { disabled: loading })));

			children.push(h("p", { className: "imqb-pane-desc", key: "desc" },
				"她是谁、怎么说话，全在角色卡里。改完下一条消息就生效（有 mtime 缓存，不用重启）。规则层已代码化：门禁在「管理 › 规则」，规则目录只放自动生成的 40-门禁规则.md。"));

			// 路径信息
			if (info) {
				const rows = [
					["人格根", info.root],
					["当前默认", info.defaultPersona || "（未设置）"],
					["生效字数", String(info.activeChars || 0) + " 字"],
					["角色卡目录", info.personasDir],
					["规则目录", info.rulesDir],
				];
				children.push(h("div", { className: "imqb-kv", key: "paths" },
					rows.map(([k, v]) => h("div", { key: k, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, k),
						h("span", { className: "imqb-kv-value" }, String(v || ""))))));
			}

			if (msg) children.push(h("p", { className: "imqb-mgmt-msg", key: "msg" }, msg));
			if (err) children.push(h("p", { className: "imqb-note imqb-note--error", key: "err" }, err));

			// 目录切换
			children.push(h("div", { className: "imqb-tabbar", key: "dirtabs", style: { marginBottom: 8 } },
				["角色卡", "规则"].map((d) => h("button", {
					key: d, type: "button",
					className: "imqb-tabBtn" + (dir === d ? " imqb-tabBtn--active" : ""),
					onClick: () => { setDir(d); setFile(""); setText(""); setDirty(false); },
				}, d))));

			// 文件列表
			if (listOf.length === 0) {
				children.push(h("p", { className: "imqb-note", key: "empty" }, "这个目录下还没有 .md 文件。"));
			} else {
				children.push(h("div", { className: "imqb-kv", key: "files" },
					listOf.map((f) => h("div", { key: f.name, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, bare(f.name)),
						h("span", { className: "imqb-kv-value", style: { display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" } },
							h("span", { style: { opacity: .7, fontSize: 11 } }, (f.size / 1024).toFixed(1) + " KB"),
							btn("打开", () => { void openFile(dir, f.name); }),
							dir === "角色卡" ? btn("设为默认", () => { void select(bare(f.name)); }) : null,
							removePending === f.name ? (0, react.createElement)(react.Fragment, null,
							btn("确认移除", () => { setRemovePending(""); void remove(dir, f.name); }, { variant: "primary" }),
							btn("取消", () => setRemovePending(""), { variant: "ghost" })) : btn("移除", () => setRemovePending(f.name)))))));
			}

			// 编辑器
			if (file) {
				children.push(h("div", { key: "editor", style: { display: "grid", gap: 8, marginTop: 12 } },
					h("div", { className: "imqb-pane-head" },
						h("h4", { className: "imqb-pane-title", style: { fontSize: 13 } }, dir + " / " + file),
						btn(dirty ? "保存*" : "保存", () => { void save(); }, { disabled: !dirty }),
						btn("关闭", () => { setFile(""); setText(""); setDirty(false); })),
					h("textarea", {
						value: text,
						onChange: (ev) => { setText(ev.target.value); setDirty(true); },
						spellCheck: false,
						style: {
							width: "100%", minHeight: 260, boxSizing: "border-box",
							padding: "10px 12px", borderRadius: 10, font: "inherit",
							fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
							fontSize: 12.5, lineHeight: 1.6, resize: "vertical",
							color: "var(--dsw-alias-label-primary)",
							background: "var(--dsw-alias-bg-layer-2)",
							border: "1px solid var(--dsw-alias-border-l2)",
						},
					})));
			}

			// 导入
			children.push(h("div", { className: "imqb-pane-head", key: "imphead", style: { marginTop: 12 } },
				h("h4", { className: "imqb-pane-title", style: { fontSize: 13 } }, "导入人格"),
				h("input", {
					ref: fileRef, type: "file", accept: ".md,.zip",
					onChange: (ev) => { void pickImport(ev); },
					style: { fontSize: 12 },
				})));
			children.push(h("p", { className: "imqb-note", key: "impnote" },
				"支持单个 .md（进角色卡），或整包 .zip（里面放 角色卡/ 与 规则/ 两个目录）。同名文件默认不覆盖。规则 md 已不再需要：门禁由插件代码执行（管理 › 规则）。"));
			if (importPrev) {
				children.push(h("div", { key: "impactions", style: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" } },
					h("span", { className: "imqb-note" }, "待导入：" + importPrev.name),
					btn("导入", () => { void doImport(false); }),
					btn("覆盖同名并导入", () => { void doImport(true); }),
					btn("取消", () => { setImportPrev(null); if (fileRef.current) fileRef.current.value = ""; })));
			}

			return h("section", { className: "imqb-stack", "data-bnn-section": true }, children);
		}

		function BnnTasksSection() {
			const [items, setItems] = react.useState([]);
			const [loading, setLoading] = react.useState(false);
			const [busy, setBusy] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const load = react.useCallback(async () => {
				setLoading(true);
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.tasksList);
					setItems(Array.isArray(r?.items) ? r.items : []);
				} catch (e) {
					setMsg("读取失败：" + String((e && e.message) || e));
				} finally {
					setLoading(false);
				}
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const run = async (id) => {
				setBusy(id);
				setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.tasksRun, { id });
					const ok = r && r.ok !== false;
					setMsg((ok ? "✅ " : "❌ ") + id + "：" + String(r?.detail || r?.error || "（无输出）"));
					await load();
				} catch (e) {
					setMsg("执行失败：" + String((e && e.message) || e));
				} finally {
					setBusy("");
				}
			};
			const toggle = async (id, enabled) => {
				setBusy(id);
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.tasksConfigure, { id, enabled });
					await load();
				} catch (e) {
					setMsg("切换失败：" + String((e && e.message) || e));
				} finally {
					setBusy("");
				}
			};
			const fmt = (ms) => {
				const h = Number(ms) / 3600000;
				if (!Number.isFinite(h)) return "?";
				return h >= 24 ? (h / 24).toFixed(1) + " 天" : h.toFixed(1) + " 小时";
			};
			const when = (t) => {
				if (!t) return "未跑过";
				try { return new Date(t).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }); }
				catch { return "?"; }
			};
			return (0, react.createElement)("section", { className: "imqb-stack" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "定时任务"),
					(0, react.createElement)(ValuePulse, { className: "imqb-count", value: items.length }, items.length + " 个"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", disabled: loading,
						onClick: () => { void load(); }
					}, loading ? "读取中…" : "刷新")
				),
				(0, react.createElement)("p", { className: "imqb-pane-desc" },
					"后台自动执行的任务。可以手动跑一次、暂停、或调整周期。"),
				msg ? (0, react.createElement)("p", { className: "imqb-mgmt-msg" }, msg) : null,
				items.length === 0 ? (loading ? (0, react.createElement)(Skeleton, { rows: 3, card: true }) : (0, react.createElement)("p", { className: "imqb-mgmt-empty" }, "没有已注册的任务")) :
					(0, react.createElement)("ul", { className: "imqb-list" },
						items.map((t) => (0, react.createElement)("li", { key: t.id, className: "imqb-row" },
							(0, react.createElement)("div", { className: "imqb-row-main" },
								(0, react.createElement)("div", { className: "imqb-row-head" },
									(0, react.createElement)("span", { className: "imqb-row-name" }, t.label || t.id),
									(0, react.createElement)("span", { className: "imqb-row-id" }, t.id),
									(0, react.createElement)("span", {
										className: "imqb-badge " + (t.enabled === false ? "imqb-badge--off" : t.lastResult === "fail" ? "imqb-badge--fail" : "imqb-badge--ok")
									}, t.enabled === false ? "已暂停" : t.lastResult === "fail" ? "上次失败" : t.lastResult === "ok" ? "正常" : "待运行")
								),
								(0, react.createElement)("div", { className: "imqb-row-meta" },
									"周期 " + fmt(t.everyMs) + "　·　上次 " + when(t.lastRunAt) +
									(t.lastDetail ? "　·　" + String(t.lastDetail).slice(0, 40) : "")
								)
							),
							(0, react.createElement)("div", { className: "imqb-row-actions" },
								(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "outline", size: "sm", disabled: busy === t.id,
									onClick: () => { void run(t.id); }
								}, busy === t.id ? "…" : "运行"),
								(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
									variant: "outline", size: "sm", disabled: busy === t.id,
									onClick: () => { void toggle(t.id, t.enabled === false); }
								}, t.enabled === false ? "启用" : "暂停")
							)
						))
					)
			);
		}
		/**
		 * 统一控制台 —— 一个入口，内部分区。
		 *
		 * 左侧导航 / 右侧内容。所有管理对象（状态、模块、记忆、任务）
		 * 都在这一个面板里，不用来回跳页。
		 *
		 * 用 display 切换而不是条件渲染：各分区保持挂载，切走再切回
		 * 不丢滚动位置，也不用重新拉数据。
		 */
		/**
		 * 单页式控制台。
		 *
		 * 布局：顶部一圈横向可滑动 Tab，下面显示当前 Tab 的内容。
		 *   [总览] [模块] [记忆] [任务] [玩法]
		 *
		 * 所有管理对象都在这一页里，不再有独立面板。
		 */
		/**
		 * 规则（代码门禁）：读当前门禁/参数、改开关、保存并同步文档。
		 *
		 * 数据来自 admin 端点 rules.list / rules.set；保存后写 {dataRoot}/config/rules.json，
		 * 同时把门禁规则文档同步到 Bot/人格/规则/40-门禁规则.md 与仓库 docs/门禁规则.md。
		 * 门禁判定与提示词摘要同源（lib/rules/engine.js），改完立即生效。
		 */
		function BnnRulesSection() {
			const h = react.createElement;
			const [info, setInfo] = react.useState(null);
			const [draft, setDraft] = react.useState({});
			const [loading, setLoading] = react.useState(false);
			const [busy, setBusy] = react.useState(false);
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");

			const load = react.useCallback(async () => {
				setLoading(true); setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.rulesList);
					setInfo(r);
					setDraft({ ...(r && r.rules ? r.rules : {}) });
				} catch (e) {
					setErr("读取规则失败：" + String((e && e.message) || e));
				} finally { setLoading(false); }
			}, []);
			react.useEffect(() => { void load(); }, [load]);

			const specs = info && Array.isArray(info.specs) ? info.specs : [];
			const groups = info && Array.isArray(info.groups) ? info.groups : [];
			const current = info && info.rules ? info.rules : {};
			const dirty = specs.some((s) => JSON.stringify(draft[s.id]) !== JSON.stringify(current[s.id]));

			const setValue = (id, value) => {
				setDraft((prev) => ({ ...prev, [id]: value }));
				setMsg(""); setErr("");
			};

			const save = async () => {
				if (busy || !dirty) return;
				const patch = {};
				for (const s of specs) {
					if (JSON.stringify(draft[s.id]) !== JSON.stringify(current[s.id])) patch[s.id] = draft[s.id];
				}
				if (Object.keys(patch).length === 0) return;
				setBusy(true); setMsg(""); setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.rulesSet, { patch });
					setMsg((r && r.message) || "规则已保存");
					setDraft({ ...(r && r.rules ? r.rules : draft) });
					if (r && r.rules) setInfo({ ...info, rules: r.rules });
				} catch (e) {
					setErr("保存失败：" + String((e && e.message) || e));
				} finally { setBusy(false); }
			};

			const children = [];
			children.push(h("div", { className: "imqb-pane-head", key: "head" },
				h("h4", { className: "imqb-pane-title" }, "规则"),
				h("span", { className: "imqb-count" }, specs.length ? specs.length + " 条" : ""),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline", size: "sm", disabled: loading || busy,
					onClick: () => { void load(); },
				}, loading ? "读取中…" : "刷新"),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "primary", size: "sm", disabled: busy || !dirty,
					onClick: () => { void save(); },
				}, busy ? "保存中…" : (dirty ? "保存*" : "保存"))));
			children.push(h("p", { className: "imqb-pane-desc", key: "desc" },
				"这里是代码真正执行的边界：关掉或改值会改变工具的实际拦截行为，不只是提示词。提示词摘要与门禁同源，保存后下一条消息/下一次工具调用立即生效。"));
			if (msg) children.push(h("p", { className: "imqb-mgmt-msg", key: "msg" }, msg));
			if (err) children.push(h("p", { className: "imqb-note imqb-note--error", key: "err" }, err));
			if (info && info.file) {
				children.push(h("div", { className: "imqb-kv", key: "paths" },
					h("div", { className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, "规则文件"),
						h("span", { className: "imqb-kv-value imqb-mono" }, info.file)),
					h("div", { className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, "同步文档"),
						h("span", { className: "imqb-kv-value" }, (info.docs || []).join(" · ")))));
			}

			for (const g of groups) {
				const list = specs.filter((s) => s.group === g.id);
				if (list.length === 0) continue;
				children.push(h("div", { className: "imqb-cfg-group-title", key: "g-" + g.id }, g.label));
				children.push(h("p", { className: "imqb-note", key: "gh-" + g.id }, g.hint));
				for (const s of list) {
					const value = draft[s.id] !== undefined ? draft[s.id] : s.default;
					let control = null;
					if (s.type === "enum") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
							id: "imqq-rule-" + s.id.replace(/\./g, "-"),
							value,
							options: s.options || [],
							label: s.label,
							disabled: busy,
							onChange: (v) => setValue(s.id, v),
						});
					} else if (s.type === "boolean") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							label: s.label,
							checked: value === true,
							disabled: busy,
							onChange: (v) => setValue(s.id, v === true),
						});
					} else if (s.type === "number") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.Input, {
							id: "imqq-rule-" + s.id.replace(/\./g, "-"),
							className: "imqb-cfg-input",
							value: String(value),
							disabled: busy,
							onChange: (e) => {
								const n = Number(String(e.currentTarget.value).trim());
								if (Number.isInteger(n) && n >= s.min && n <= s.max) setValue(s.id, n);
							},
						});
					}
					children.push(h("div", { className: "imqb-cfg-field", key: s.id },
						h("div", { className: "imqb-cfg-head" },
							h("span", { className: "imqb-cfg-label" }, s.label),
							control),
						h("p", { className: "imqb-cfg-hint" }, s.desc || "")));
				}
			}

			if (loading && !info) children.push(h("p", { className: "imqb-note", key: "loading" }, "正在读取规则…"));
			if (!loading && info && specs.length === 0) children.push(h("p", { className: "imqb-note", key: "empty" }, "规则引擎还没就绪（基础层未提供规则表）。"));
			return h("section", { className: "imqb-stack", "data-bnn-section": "rules" }, children);
		}

		/**
		 * 主人管理：当前名单（配置 + 面板按策略合并）+ 配对码/手动添加/改名/移除 + 识别策略。
		 *
		 * 数据来自账号端点 pair.status（含 ownerPolicy / configOwnerIds / memberOwnerIds）。
		 * 增删/配对码走 PairClaimPanel（pair.issue / pair.manual / pair.revoke / pair.rename，purpose=owner），
		 * 与配置表单里的策略共用同一份存储。
		 * 识别策略（source / markOwner）在「管理 → 访问与权限」改，保存后热重载生效。
		 */
		function BnnOwnerSection() {
			const h = react.createElement;
			usePairingStyles();
			const { status, error, reload } = usePairStatus(true, false);
			const bind = useBindState();
			const owners = status === null ? [] : (status.owners || []);
			const policy = status && status.ownerPolicy ? status.ownerPolicy : DEFAULT_OWNER_POLICY;
			const sourceLabel = status && status.ownerSourceLabel ? status.ownerSourceLabel : (OWNER_SOURCE_OPTIONS.find((o) => o.value === policy.source) || {}).label || policy.source;
			const cfgCount = status && Array.isArray(status.configOwnerIds) ? status.configOwnerIds.length : 0;
			const memCount = status && Array.isArray(status.memberOwnerIds) ? status.memberOwnerIds.length : 0;

			const children = [];
			children.push(h("div", { className: "imqb-pane-head", key: "head" },
				h("h4", { className: "imqb-pane-title" }, "主人"),
				h("span", { className: "imqb-count" }, owners.length + " 位"),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, {
					variant: "outline", size: "sm",
					onClick: () => { reload(); },
				}, "刷新")));
			children.push(h("p", { className: "imqb-pane-desc", key: "desc" },
				"主人可以使用管理类能力（禁言/撤回/踢人/审批/改菜单/改数据），消息会带「★主人」标记。名单由配置文件和面板名单按下方策略合并。"));
			if (error) children.push(h("p", { className: "imqb-note imqb-note--error", key: "loaderr" }, "读取失败：" + error));

			children.push(h("div", { className: "imqb-kv", key: "policy" },
				h("div", { className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, "识别来源"),
					h("span", { className: "imqb-kv-value" }, sourceLabel)),
				h("div", { className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, "名单构成"),
					h("span", { className: "imqb-kv-value" }, "配置文件 " + cfgCount + " 位 · 面板名单 " + memCount + " 位")),
				h("div", { className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, "★主人 标记"),
					h("span", { className: "imqb-kv-value" }, policy.markOwner === false ? "已关闭" : "已开启"))));

			children.push(h("p", { className: "imqb-note", key: "policynote" },
				"改识别来源 / 标记开关：到「管理 → 访问与权限」改，保存后插件自动重载。"
				+ (policy.source === "config" ? "当前仅认配置文件 ownerIds，面板增删不会生效。" : "")));

			// 配对码认领 / 手动添加 / 改名 / 移除：官方那套主人名单管理，统一收进这一页。
			children.push(h("div", { key: "claim", style: { marginTop: 10 } }, h(PairClaimPanel, {
				purpose: "owner",
				title: "主人名单",
				enabled: bind.state?.phase === "bound",
				onChange: reload,
				description: "生成配对码让主人在 QQ 里认领；或通过 OpenID 批量添加、改名、移除。",
				hint: "按发送者 OpenID 校验；未绑定机器人时只能看名单，不能生成配对码。",
			})));
			return h("section", { className: "imqb-stack", "data-bnn-section": "owners" }, children);
		}

				/**
		 * 平台总览（平台大模块首页）：四平台接入状态卡片，点卡片进入平台工作区。
		 */
		function BnnPlatformHub({ onOpen, status, onRefresh }) {
			const h = react.createElement;
			const items = status && status.platform && Array.isArray(status.platform.items) ? status.platform.items : [];
			const cardOf = (it) => {
				const s = String(it && it.state || '');
				const text = s === 'connected' || s === 'online' ? '在线' : s === 'connecting' || s === 'starting' ? '连接中' : s === 'unconfigured' ? '未配置' : s === 'disabled' ? '已停用' : s === 'offline' || s === 'disconnected' ? '离线' : (it && it.enabled ? '未启动' : '已停用');
				const tone = /在线/.test(text) ? 'ok' : /连接中|未启动/.test(text) ? 'warn' : /未配置|离线/.test(text) ? 'fail' : 'off';
				return { text, tone, pill: 'imqb-statusPill imqb-statusPill--' + tone };
			};
			const labelOf = { qq: 'QQ 官方', onebot11: 'OneBot11', telegram: 'Telegram', satori: 'Satori' };
			const descOf = { qq: '官方网关：扫码/凭据绑定，卡片与按钮能力最完整。', onebot11: 'OneBot11 正向 WebSocket：对接 NapCat / go-cqhttp 等。', telegram: 'Telegram Bot API：长轮询，支持群与私聊。', satori: 'Satori 协议：WS + HTTP RPC，可接多种 Chat 平台。' };
			const iconOf = { qq: 'QQ', onebot11: 'OB', telegram: 'TG', satori: 'SA' };
			return h('section', { className: 'imqb-stack', 'data-bnn-section': 'platform-hub' },
				h('div', { className: 'imqb-pane-head' },
					h('h4', { className: 'imqb-pane-title' }, '平台'),
					h('span', { className: 'imqb-count' }, items.filter((x) => x && x.enabled).length + ' / 4 启用'),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: () => { if (onRefresh) onRefresh(); } }, '刷新')),
				h('p', { className: 'imqb-pane-desc' }, '每个平台一套独立配置、状态与日志；模块与命令全平台共用同一套。点卡片进入平台工作区。'),
				h('div', { className: 'imqb-platformHubGrid' },
					items.map((it) => {
						const c = cardOf(it);
						return h('button', {
							key: it.id, type: 'button', className: 'imqb-platformCardBtn',
							onClick: () => { if (onOpen) onOpen(it.id); },
						},
							h('span', { className: 'imqb-platformIcon' }, iconOf[it.id] || String(it.id || '?').slice(0, 2).toUpperCase()),
							h('span', { className: 'imqb-platformCardBody' },
								h('span', { className: 'imqb-platformCardTop' },
									h('strong', { className: 'imqb-platformCardName' }, labelOf[it.id] || it.label || it.id),
									h('span', { className: c.pill }, c.text)),
								h('span', { className: 'imqb-platformCardDesc' }, descOf[it.id] || ''),
								h('span', { className: 'imqb-platformCardMeta' }, '账号 ' + (it.account || '—') + ' · 重连 ' + String(it.reconnects || 0) + ' · 主人 ' + String((it.owners || []).length))),
							h('span', { className: 'imqb-platformCardGo', 'aria-hidden': true }, '›'));
					})));
		}

		/**
		 * 平台工作区（二级 tab 的平台页）：概览 / 配置 / 日志 / 诊断。
		 */
		/**
		 * OneBot 一键接入预设：常见实现的默认端口与「到哪里开」。
		 * 端口只是常见默认值，探测/手动都能改；文案以"少术语"为准。
		 */
		const OB_PRESETS = [
			{ id: 'napcat', label: 'NapCat（推荐）', url: 'ws://127.0.0.1:3001', systems: 'Windows / Linux / macOS（官方没有 Android 版）', download: 'https://github.com/NapNeko/NapCatQQ/releases', where: 'NapCat 管理面板 → 网络配置 → 新建「WebSocket 服务器」（正向 WS）', how: '端口填 3001，路径留 /，消息格式选 array；把下面这串 token 填进 access_token，保存并启用。' },
			{ id: 'llonebot', label: 'LLOneBot', url: 'ws://127.0.0.1:3001', systems: 'Windows / Linux（QQNT + LiteLoaderQQNT 插件）', download: '', where: 'LLOneBot 设置 → OneBot11 → 启用 WS 服务', how: '监听端口 3001；token 与下面一致；保存。下载地址请以你安装来源或项目发布页为准（原仓库地址已变动）。' },
			{ id: 'gocqhttp', label: 'go-cqhttp', url: 'ws://127.0.0.1:6700', systems: 'Windows / Linux / macOS（旧协议，项目维护已停滞）', download: 'https://github.com/Mrs4s/go-cqhttp/releases', where: 'go-cqhttp 的 config.yml → servers → ws universal', how: '地址写 ws://0.0.0.0:6700；access-token 改成下面这串；重启 go-cqhttp。' },
			{ id: 'lagrange', label: 'Lagrange', url: 'ws://127.0.0.1:8080', systems: 'Windows / Linux / macOS（需要 .NET 运行时）', download: 'https://github.com/LagrangeDev/Lagrange.Core/releases', where: 'Lagrange 的 appsettings.json → Implementations（OneBot）', how: '监听 8080；AccessToken 与下面一致；重启 Lagrange。' },
			{ id: 'other', label: '其它 / 手动', url: 'ws://127.0.0.1:3001', systems: '任何符合 OneBot v11 的实现', download: 'https://github.com/botuniverse/onebot-11', where: '你所用 OneBot v11 实现的「正向 WebSocket / 反向 WS 的服务器端」设置', how: '开启正向 WebSocket（合并端点 /），把端口与 token 对上即可。' },
		];

		function BnnPlatformSection({ id = 'qq', label = '', subtab = 'overview', official = null }) {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [draft, setDraft] = react.useState(null);
			const [busy, setBusy] = react.useState(false);
			const [msg, setMsg] = react.useState('');
			const [probing, setProbing] = react.useState(false);
			const [probe, setProbe] = react.useState(null);
			const [preset, setPreset] = react.useState('napcat');
			const [scanning, setScanning] = react.useState(false);
			const [scan, setScan] = react.useState(null);
			/** 刚生成/刚写入配置的 token：保存后服务端不再回显明文，这里留一份让用户复制到 OneBot 侧 */
			const [issuedToken, setIssuedToken] = react.useState('');
			const reload = react.useCallback(async () => {
				try {
					const [st, cfg] = await Promise.all([
						rpcCall(BNN_ENDPOINT, BNN_METHODS.status),
						rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configGet, {}),
					]);
					setData({ status: st, config: cfg.config });
				} catch (error) {
					setData({ error: error instanceof Error ? error.message : String(error) });
				}
			}, []);
			react.useEffect(() => { void reload(); }, [reload]);
			react.useEffect(() => {
				if (!data || !data.config) return;
				const p = (data.config.platforms || {})[id] || {};
				setDraft({
					enabled: p.enabled === true,
					wsUrl: String(p.wsUrl || ''),
					selfId: String(p.selfId || ''),
					token: '',
					botToken: '',
					owners: Array.isArray(p.owners) ? p.owners.join('\n') : '',
					// OneBot 运行参数：面板可调，保存后重载生效
					reconnectMs: String(p.reconnectMs ?? 3000),
					timeoutMs: String(p.timeoutMs ?? 15000),
					heartbeatTimeoutMs: String(p.heartbeatTimeoutMs ?? 60000),
				});
			}, [data, id]);
			const item = (() => {
				const list = data && data.status && data.status.platform && Array.isArray(data.status.platform.items) ? data.status.platform.items : [];
				return list.find((x) => x && x.id === id) || null;
			})();
			const pcfg = data && data.config && data.config.platforms ? (data.config.platforms[id] || {}) : {};
			const secretFlags = data && data.config && data.config.platformSecrets ? data.config.platformSecrets : {};
			const stateText = (() => {
				const s = item ? String(item.state || '') : '';
				if (s === 'connected' || s === 'online') return '在线';
				if (s === 'connecting' || s === 'starting') return '连接中';
				if (s === 'unconfigured') return '未配置';
				if (s === 'disabled') return '已停用';
				if (s === 'offline' || s === 'disconnected') return '离线';
				if (s) return s;
				return item && item.enabled ? '未启动' : '已停用';
			})();
			const stateTone = /在线/.test(stateText) ? 'ok' : /连接中|未启动/.test(stateText) ? 'warn' : /未配置|离线|异常/.test(stateText) ? 'fail' : 'off';
			const pillClass = 'imqb-statusPill imqb-statusPill--' + stateTone;
			const caps = (item && item.capabilities) || pcfg.capabilities || {};
			const capLabel = { markdown: 'Markdown', card: '卡片', keyboard: '按钮', quote: '引用', mention: '@', recall: '撤回', mute: '禁言', voice: '语音', file: '文件', video: '视频', passiveReply: '被动回复' };
			const capList = Object.keys(capLabel).filter((k) => caps[k] === true);
			const dirty = draft !== null;
			const presetInfo = OB_PRESETS.find((p) => p.id === preset) || OB_PRESETS[0];
			/** 探活：实时连一次 OneBot（不写配置、不落 token），返回登录号/版本/状态 */
			const runProbe = async () => {
				if (probing) return;
				setProbing(true);
				setProbe({ pending: true });
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.platformProbe, {
						id,
						wsUrl: String(draft?.wsUrl || ''),
						token: String(draft?.token || ''),
						selfId: String(draft?.selfId || ''),
					});
					setProbe({ ok: true, result: r });
				} catch (error) {
					setProbe({ ok: false, error: String((error && error.message) || error) });
				} finally { setProbing(false); }
			};
			/** 生成安全随机 token（crypto；拿不到就返回空，不用弱随机兜底） */
			const genToken = () => {
				try {
					const c = globalThis.crypto;
					if (!c || typeof c.randomUUID !== 'function') throw new Error('no crypto');
					// randomUUID 是 CSPRNG；两段 UUID 去横线再截 48 位，足够 16 位以上强度要求
					return (c.randomUUID() + c.randomUUID()).replace(/-/g, '').slice(0, 48);
				} catch {
					return '';
				}
			};
			const makeToken = () => {
				const hex = genToken();
				if (!hex) { setMsg('当前浏览器不支持安全随机数，请用 OneBot 侧生成的 token'); return; }
				setIssuedToken(hex);
				setDraft((cur) => (cur ? { ...cur, token: hex } : cur));
				setMsg('已生成 48 位 token：把它填到 OneBot 侧的 access_token，保存后才生效');
			};
			/** 保存：override 给一键接入用（React 状态更新异步，不能 setDraft 后立刻读 draft） */
			const save = async (override, doneMsg) => {
				const d = override || draft;
				if (!d || busy) return;
				setBusy(true); setMsg('');
				try {
					const block = { enabled: d.enabled === true, owners: lines(String(d.owners || '').split(/\r?\n/)) };
					if (id === 'onebot11') {
						block.wsUrl = String(d.wsUrl || '').trim();
						block.selfId = String(d.selfId || '').trim();
						if (String(d.token || '').trim()) block.token = String(d.token).trim();
						// 三个运行参数：非法/空值按默认值提交（服务端仍会范围校验）
						block.reconnectMs = Number(d.reconnectMs) || 3000;
						block.timeoutMs = Number(d.timeoutMs) || 15000;
						block.heartbeatTimeoutMs = Number(d.heartbeatTimeoutMs) || 60000;
					} else if (id === 'telegram') {
						if (String(d.botToken || '').trim()) block.botToken = String(d.botToken).trim();
					} else if (id === 'satori') {
						block.wsUrl = String(d.wsUrl || '').trim();
						if (String(d.token || '').trim()) block.token = String(d.token).trim();
					}
					const body = await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configSet, {
						platforms: { [id]: block },
						platformsManaged: true,
						expectedAppId: data && data.config ? (data.config.appId || null) : null,
					});
					const canReload = !(body && body.reload && body.reload.scheduled === false);
					let reloaded = false;
					setMsg(doneMsg || '已保存，正在重载插件…');
					if (canReload) reloaded = await afterPluginReload('✅ 平台配置已保存并重载插件', '⚠️ 平台配置已保存；自动重载超时，请重启 DSH');
					else notify('⚠️ 平台配置已保存；自动重载不可用，请重启 DSH', 'warn', 6000);
					if (reloaded) setMsg(doneMsg || '✅ 已保存并重载插件');
					else if (!doneMsg) setMsg('⚠️ 已保存；' + (canReload ? '自动重载超时，' : '') + '请重启 DSH');
					await reload();
				} catch (error) {
					setMsg('保存失败：' + String((error && error.message) || error));
				} finally { setBusy(false); }
			};
			/** 一键接入：按所选实现的默认地址 + 自动生成 token，填好并保存 */
			const oneClick = async () => {
				if (!draft || busy) return;
				const token = String(draft.token || '').trim() || issuedToken || genToken();
				if (!token) { setMsg('浏览器不能生成安全随机串：请手动填一个 token'); return; }
				setIssuedToken(token);
				const next = { ...draft, enabled: true, wsUrl: presetInfo.url, token };
				setDraft(next);
				await save(next, '已一键保存并启用 · ' + presetInfo.label + '：① 把下面这串 token 填到它的 access_token 并保存；② 回来点「测试连接」。');
			};
			/** 自动探测本机常见端口（NapCat/LLOneBot 3001、go-cqhttp 6700、Lagrange 8080…） */
			const runScan = async () => {
				if (scanning) return;
				setScanning(true); setScan({ pending: true });
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.platformScan, { token: String(draft?.token || '') || issuedToken });
					setScan({ ok: true, results: Array.isArray(r && r.results) ? r.results : [], found: Number(r && r.found) || 0 });
				} catch (error) {
					setScan({ ok: false, error: String((error && error.message) || error) });
				} finally { setScanning(false); }
			};
			/** 用探测到的地址（去掉可能带上的 token 查询参数，避免明文进配置） */
			const useScanUrl = (url) => {
				const clean = String(url || '').replace(/([?&])access_token=[^&]*/i, '').replace(/\?$/, '');
				setDraft((cur) => (cur ? { ...cur, wsUrl: clean, enabled: true } : cur));
				setMsg('已填入探测地址：保存后点「测试连接」');
			};
			const field = (key, labelText, placeholder, secret, hint) => h('div', { className: 'imqb-cfg-field', key },
				h('label', { className: 'imqb-cfg-label', htmlFor: 'imqq-plat-' + id + '-' + key }, labelText),
				h(_deepseek_ai_dsh_client_ui_primitives.Input, {
					id: 'imqq-plat-' + id + '-' + key,
					className: 'imqb-cfg-input',
					type: secret ? 'password' : 'text',
					value: draft ? String(draft[key] ?? '') : '',
					placeholder,
					onChange: (event) => { const v = event.target.value; setDraft((cur) => cur ? { ...cur, [key]: v } : cur); },
				}),
				hint ? h('p', { className: 'imqb-cfg-hint' }, hint) : null);
			const numField = (key, labelText, hint, placeholder) => h('div', { className: 'imqb-cfg-field', key },
				h('label', { className: 'imqb-cfg-label', htmlFor: 'imqq-plat-' + id + '-' + key }, labelText),
				h(_deepseek_ai_dsh_client_ui_primitives.Input, {
					id: 'imqq-plat-' + id + '-' + key,
					className: 'imqb-cfg-input',
					type: 'text',
					inputMode: 'numeric',
					value: draft ? String(draft[key] ?? '') : '',
					placeholder,
					onChange: (event) => { const v = event.target.value; setDraft((cur) => cur ? { ...cur, [key]: v } : cur); },
				}),
				h('p', { className: 'imqb-cfg-hint' }, hint));
			const logs = data && data.status && data.status.platformDiag && Array.isArray(data.status.platformDiag[id]) ? data.status.platformDiag[id] : [];
			const logLine = (d, i) => h('div', { className: 'imqb-platLogRow', key: i }, h('code', null, String(d.event || d.tag || 'event')), h('span', null, String(d.at || '').replace('T', ' ').slice(11, 19)), h('span', { className: 'imqb-platLogJson' }, JSON.stringify((() => { const c = { ...d }; delete c.event; delete c.tag; delete c.at; delete c.traceId; return c; })()).slice(0, 200)));
			// OneBot 接入引导用的展示值：地址归一成合并端点（/api、/event 是单向端点）
			const wsShow = String((draft && draft.wsUrl) || pcfg.wsUrl || 'ws://127.0.0.1:3001').trim();
			const endpointShow = wsShow.replace(/\/?(?:api|event)\/?$/i, '/');
			const tokenShow = (draft && String(draft.token || '').trim())
				? String(draft.token).trim()
				: (pcfg.hasToken || secretFlags.onebot11 ? '（已保存；留空不改）' : '（必填，建议 16 位以上随机串）');
			const reconnectShow = (draft && draft.reconnectMs) || '3000';
			const timeoutShow = (draft && draft.timeoutMs) || '15000';
			const heartbeatShow = (draft && draft.heartbeatTimeoutMs) || '60000';
			const snippetLines = [
				'OneBot 侧（NapCat / LLOneBot / go-cqhttp / Lagrange 通用）：',
				'  正向 WebSocket（合并端点）：' + endpointShow,
				'  access_token：' + tokenShow,
				'  路径：/（不要只填 /api 或 /event，单向端点收不到另一半）',
				'  消息格式：array 或 string（适配器两种都解析）',
				'  上报事件：message / notice / request / meta_event（全部开启）',
				'  本插件：重连 ' + reconnectShow + 'ms · API 超时 ' + timeoutShow + 'ms · 心跳超时 ' + heartbeatShow + 'ms',
			];
			if (!data) return h('section', { className: 'imqb-stack' }, h('p', { className: 'imqb-note' }, '读取平台状态…'));
			const header = h('div', { className: 'imqb-platformHero' },
				h('div', { className: 'imqb-platformHero-main' },
					h('span', { className: 'imqb-platformIcon' }, id === 'qq' ? 'QQ' : id === 'onebot11' ? 'OB' : id === 'telegram' ? 'TG' : 'SA'),
					h('div', null,
						h('div', { className: 'imqb-platformTitle' }, label || id, h('span', { className: pillClass }, stateText)),
						h('p', { className: 'imqb-platformSub' }, id === 'qq' ? 'QQ 官方网关：扫码/凭据绑定，被动回复与按钮能力最完整。' : '独立适配器，可与其它平台同时在线；会话与群数据按平台隔离。'))),
				h('div', { className: 'imqb-platformHero-actions' },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: () => { void reload(); } }, '刷新状态'),
					id === 'onebot11' ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', disabled: probing, onClick: () => { void runProbe(); } }, probing ? '测试中…' : '测试连接') : null,
					id === 'onebot11' ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: makeToken }, '生成 Token') : null,
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'primary', size: 'sm', disabled: busy || !dirty || (id === 'qq'), onClick: () => { void save(); } }, busy ? '保存并重载中…' : '保存并重载')));
			const healthOf = (item && item.health) || {};
		 const probeView = probe ? h('div', { className: 'imqb-obTest' + (probe.ok ? ' imqb-obTest--ok' : probe.pending ? '' : ' imqb-obTest--fail') },
				probe.pending ? h('p', { className: 'imqb-note' }, '正在连接 OneBot…')
				: probe.ok ? h('div', null,
					h('p', { className: 'imqb-note' }, '连接成功 · ' + String(probe.result?.latencyMs || 0) + 'ms · QQ ' + (probe.result?.login?.userId || '—') + '（' + (probe.result?.login?.nickname || '无昵称') + '）'),
					h('p', { className: 'imqb-cfg-hint' }, 'OneBot 实现：' + [probe.result?.version?.app_name, probe.result?.version?.app_version].filter(Boolean).join(' ') + (probe.result?.status ? ' · 在线状态 ' + String(probe.result.status.online === true ? '在线' : '离线') : '')))
				: h('p', { className: 'imqb-note imqb-note--error' }, '连接失败：' + String(probe.error || '未知原因'))) : null;
			const scanResults = scan && scan.ok && Array.isArray(scan.results) ? scan.results : [];
			const obGuide = id === 'onebot11' ? h('div', { className: 'imqb-platformCard imqb-obGuide' },
				h('h4', { className: 'imqb-pane-title' }, '一键接入向导（不用记参数）'),
				h('p', { className: 'imqb-note' }, '选你用的 OneBot 实现，点「一键接入并保存」；然后把下面这串 token 粘到它那侧的 access_token，重启 DSH 后点右上「测试连接」。'),
				h('p', { className: 'imqb-cfg-hint' }, '说明：插件本身不带 OneBot 实现（它只做客户端连接）。你需要先在本机或局域网运行一个 OneBot v11 实现（推荐 NapCat，另有 LLOneBot / go-cqhttp / Lagrange 等），插件再去连它。'),
				h('div', { className: 'imqb-obPresets' },
					OB_PRESETS.map((p) => h('button', {
						key: p.id, type: 'button', 'aria-pressed': preset === p.id,
						className: 'imqb-cfgChip' + (preset === p.id ? ' imqb-cfgChip--active' : ''),
						onClick: () => setPreset(p.id),
					}, p.label))),
				h('div', { className: 'imqb-obPresetInfo' },
					h('strong', null, presetInfo.label + ' · 建议地址 ' + presetInfo.url),
					h('div', { className: 'imqb-obPresetMeta' },
						h('span', null, '适用：' + presetInfo.systems),
						presetInfo.download
							? h('a', { className: 'imqb-obLink', href: presetInfo.download, target: '_blank', rel: 'noopener noreferrer' }, '下载 / 发布页 ↗ ' + presetInfo.download)
							: h('span', null, '下载：以你安装来源或项目发布页为准')),
					h('p', { className: 'imqb-cfg-hint' }, presetInfo.where),
					h('p', { className: 'imqb-cfg-hint' }, presetInfo.how)),
				h('div', { className: 'imqb-obActions' },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', disabled: scanning, onClick: () => { void runScan(); } }, scanning ? '探测中…' : '自动探测本机 OneBot'),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'primary', size: 'sm', disabled: busy || !draft, onClick: () => { void oneClick(); } }, busy ? '保存中…' : '一键接入并保存'),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: makeToken }, '只要 Token')),
				h('details', { className: 'imqb-obAdvanced' },
					h('summary', null, '手机 / 另一台电脑上的 OneBot 怎么连？'),
					h('div', { className: 'imqb-obStepBody imqb-obRemote' },
						h('span', null, '① 电脑或服务器上跑 NapCat，手机与它同一 Wi-Fi：点「只要 Token」，到「配置」页把地址改成 ws://电脑IP:3001（如 ws://192.168.1.100:3001）保存。自动探测只扫本机 127.0.0.1，跨设备需手动填。'),
						h('span', null, '② 只用手机：Android 没有成熟的官方 OneBot 实现，通常需要 Xposed/LSPosed 等特殊环境，兼容性与风控风险需自行评估，不建议为此装来源不明的 APK。'),
						h('span', null, '③ 不想折腾 OneBot：直接用「平台 → QQ 官方」通道（扫码/凭据绑定），能力最完整，无需任何 OneBot 实现。'))),
				scan ? h('div', { className: 'imqb-obScan' },
					scan.pending ? h('p', { className: 'imqb-note' }, '正在扫描本机常见端口（3001 / 6700 / 8080 …）…')
					: scan.ok ? (scanResults.length > 0
						? h('div', null, scanResults.map((r) => h('div', { className: 'imqb-obScanRow', key: r.url },
							h('div', { className: 'imqb-obStepBody' },
								h('strong', null, r.url),
								h('span', null, r.ok ? '检测到 OneBot · QQ ' + ((r.login && r.login.userId) || '—') + '（' + ((r.login && r.login.nickname) || '无昵称') + '）' : String(r.reason || '不可用'))),
							r.ok ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: () => useScanUrl(r.url) }, '用这个地址') : null)))
						: h('p', { className: 'imqb-note' }, '常见端口没找到 OneBot：确认实现已开启「正向 WebSocket」，或手动填地址。'))
					: h('p', { className: 'imqb-note imqb-note--error' }, '探测失败：' + String(scan.error || '未知原因'))) : null,
				h('div', { className: 'imqb-obToken' },
					h('p', { className: 'imqb-cfg-label' }, '① 这串 token 填到 OneBot 侧（access_token）'),
					h('code', { className: 'imqb-obCodeLine imqb-obTokenValue' }, issuedToken || (draft && String(draft.token || '').trim()) || '（点上面「一键接入并保存」或「只要 Token」生成）'),
					h('p', { className: 'imqb-cfg-hint' }, '② 在 OneBot 侧保存后回这里点「测试连接」；显示 QQ 号即接通。')),
				h('div', { className: 'imqb-obSnippet' },
					h('p', { className: 'imqb-cfg-label' }, 'OneBot 侧配置（可整段对照）'),
					snippetLines.map((line, i) => h('code', { key: i, className: 'imqb-obCodeLine' }, line))),
				h('p', { className: 'imqb-cfg-hint' }, '常见问题：填成 /api 或 /event 会只通一半（自动纠正为 /）；容器/局域网不要写 127.0.0.1；token 不一致会连上后立刻断开。')) : null;
			const overview = h(react.Fragment, null,
				obGuide,
				probeView,
				h('div', { className: 'imqb-platformGrid' },
					h('div', { className: 'imqb-platformCard' },
						h('h4', { className: 'imqb-pane-title' }, '运行详情'),
						h('div', { className: 'imqb-kv' },
							[['启用', item && item.enabled ? '是' : '否'], ['就绪', item ? (item.ready ? '是' : (item.readyError || '否')) : '—'], ['运行', item && item.running ? '是' : '否'], ['账号', item && item.account ? item.account : '—'], ['昵称', healthOf.nickname || '—'], ['心跳', healthOf.heartbeatCount ? String(healthOf.heartbeatCount) + ' 次' : '—'], ['重连', item ? String(item.reconnects || 0) : '—'], ['最近错误', item && item.lastError ? item.lastError : '无']].map(([k, v]) => h('div', { className: 'imqb-kv-row', key: k }, h('span', { className: 'imqb-kv-key' }, k), h('span', { className: 'imqb-kv-value' }, String(v ?? '—')))))),
					h('div', { className: 'imqb-platformCard' },
						h('h4', { className: 'imqb-pane-title' }, '能力'),
						capList.length ? h('div', { className: 'imqb-capGrid' }, capList.map((k) => h('span', { className: 'imqb-capTag', key: k }, capLabel[k]))) : h('p', { className: 'imqb-note' }, '暂无能力声明'))));
			const configPane = h('div', { className: 'imqb-platformCard' },
				h('h4', { className: 'imqb-pane-title' }, id === 'qq' ? '平台设置' : '连接配置'),
				h('div', { className: 'imqb-cfg-field' },
					h('label', { className: 'imqb-cfg-label' }, '启用此平台'),
					h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
						checked: draft ? draft.enabled === true : false,
						disabled: busy,
						onChange: (v) => { const checked = typeof v === 'boolean' ? v : Boolean(v && v.target && v.target.checked); setDraft((cur) => cur ? { ...cur, enabled: checked } : cur); },
					})),
				id === 'onebot11' ? h(react.Fragment, null,
					field('wsUrl', '地址（一般不用改）', 'ws://127.0.0.1:3001', false, '一键接入向导会自动填；也可用「自动探测」或「用这个地址」。误填 /api 或 /event 会自动纠正为 /。'),
					field('token', 'access_token（一般不用改）', pcfg.hasToken || secretFlags.onebot11 ? '已保存（留空不变）' : '向导会自动生成并显示在概览页', true, '与 OneBot 侧完全一致；留空表示沿用已保存值。向导生成的 token 在「一键接入向导」里可复制。'),
					h('details', { className: 'imqb-obAdvanced' },
						h('summary', null, '高级参数（多数人不用动）'),
						field('selfId', '自身账号（可选）', '留空自动取 get_login_info', false, '用于会话命名空间；留空时自动用 OneBot 登录的 QQ 号。多账号部署才需要显式填。'),
						numField('reconnectMs', '断线重连间隔（ms）', '500-60000，默认 3000。断线后按这个间隔重试。', '3000'),
						numField('timeoutMs', 'OneBot API 超时（ms）', '1000-60000，默认 15000。发送/群管理等动作的等待上限。', '15000'),
						numField('heartbeatTimeoutMs', '心跳/静默超时（ms）', '5000-600000，默认 60000。超过此时长没有任何事件就判定掉线并重连。', '60000'),
						h('div', { className: 'imqb-obSnippet imqb-obSnippet--inline', key: 'snippet' },
							h('p', { className: 'imqb-cfg-label' }, 'OneBot 侧同步配置'),
							snippetLines.map((line, i) => h('code', { key: i, className: 'imqb-obCodeLine' }, line))))) : null,
				id === 'telegram' ? field('botToken', 'Bot Token', pcfg.hasToken || secretFlags.telegram ? '已保存（留空不变）' : 'BotFather 发放', true) : null,
				id === 'satori' ? h(react.Fragment, null,
					field('wsUrl', 'WebSocket 地址', 'ws://127.0.0.1:5140'),
					field('token', 'access_token', pcfg.hasToken || secretFlags.satori ? '已保存（留空不变）' : '必填；空 token 拒绝启动', true)) : null,
				id === 'qq' ? h('p', { className: 'imqb-cfg-hint' }, 'QQ 账号凭据请在下方绑定卡里扫码/手动绑定；这里只控制启用与主人名单。') : null,
				h('div', { className: 'imqb-cfg-field' },
					h('label', { className: 'imqb-cfg-label' }, '按平台主人（每行一个 ID）'),
					h('textarea', { className: 'imqb-cfg-textarea', rows: 3, value: draft ? draft.owners : '', onChange: (event) => { const v = event.target.value; setDraft((cur) => cur ? { ...cur, owners: v } : cur); } })),
				id === 'qq' ? null : h('p', { className: 'imqb-cfg-hint' }, '保存会写回 profile 配置并重载插件；可同时启用多个平台。'));
			const logsPane = h('div', { className: 'imqb-platformCard' },
				h('h4', { className: 'imqb-pane-title' }, '最近事件（仅本平台）'),
				logs.length ? h('div', { className: 'imqb-platLog' }, logs.slice(-20).map(logLine)) : h('p', { className: 'imqb-note' }, '暂无本平台诊断事件。'));
			const events = item && Array.isArray(item.events) ? item.events : [];
			const eventLine = (ev, i) => h('div', { className: 'imqb-platLogRow', key: i },
				h('code', null, String(ev.type || 'event')),
				h('span', null, [ev.noticeType, ev.requestType, ev.metaType].filter(Boolean).join('') + (ev.subType ? '/' + ev.subType : '')),
				h('span', { className: 'imqb-platLogJson' }, ['groupId:' + (ev.groupId || '—'), 'userId:' + (ev.userId || '—'), ev.messageId ? 'msgId:' + String(ev.messageId).slice(-8) : ''].filter(Boolean).join(' ')));
			const hbText = healthOf.lastHeartbeatAt ? new Date(Number(healthOf.lastHeartbeatAt)).toISOString().replace('T', ' ').slice(0, 19) : '—';
			const diagPane = h('div', { className: 'imqb-platformCard' },
				h('h4', { className: 'imqb-pane-title' }, '诊断'),
				h('div', { className: 'imqb-kv' },
					[['启用', item && item.enabled ? '是' : '否'], ['就绪', item ? (item.ready ? '是' : (item.readyError || '否')) : '—'], ['已配置', item && item.configured ? '是' : '否'], ['运行', item && item.running ? '是' : '否'],
					 ['登录号', healthOf.selfId || '—'], ['昵称', healthOf.nickname || '—'], ['心跳次数', String(healthOf.heartbeatCount || 0)], ['最近心跳', hbText],
					 ['API 调用', String(healthOf.apiCalls || 0) + ' 次'], ['API 失败', String(healthOf.apiErrors || 0) + ' 次'],
					 ['最近动作错误', healthOf.lastActionError || '无'], ['最近断开', healthOf.closeCode ? 'code ' + healthOf.closeCode + (healthOf.closeReason ? ' · ' + healthOf.closeReason : '') : '无']]
						.map(([k, v]) => h('div', { className: 'imqb-kv-row', key: k }, h('span', { className: 'imqb-kv-key' }, k), h('span', { className: 'imqb-kv-value' }, String(v ?? '—'))))),
				h('h4', { className: 'imqb-pane-title imqb-obEventsTitle' }, '最近平台事件（notice / request / meta）'),
				events.length ? h('div', { className: 'imqb-platLog' }, events.slice(-10).map(eventLine)) : h('p', { className: 'imqb-note' }, '暂无平台事件：群成员变动、撤回、戳一戳、加好友/加群请求、心跳与生命周期会出现在这里。'),
				h('details', { className: 'imqb-obRaw' },
					h('summary', null, '原始健康数据'),
					h('code', { className: 'imqb-obCodeLine' }, JSON.stringify(healthOf || {}) || '{}')),
				h('p', { className: 'imqb-cfg-hint' }, '若未就绪：检查凭据是否填写、地址是否可达（合并端点 /）、空 token 会被拒绝启动；保存后需等插件重载完成。'));
			return h('section', { className: 'imqb-stack imqb-platformPage', 'data-bnn-section': 'platform-' + id },
				header,
				data.error ? h('p', { className: 'imqb-note imqb-note--error' }, '读取失败：' + data.error) : null,
				msg ? h('p', { className: /失败/.test(msg) ? 'imqb-note imqb-note--error' : 'imqb-note' }, msg) : null,
				subtab === 'overview' ? overview : null,
				subtab === 'config' ? h(react.Fragment, null, id === 'qq' ? h('div', { key: 'official' }, official) : null, configPane) : null,
				subtab === 'logs' ? logsPane : null,
				subtab === 'diag' ? diagPane : null);
		}

		/** 公共配置页：一页承载原 6 组公共配置（分组切换 + 统一保存栏）。 */
		function BnnCommonConfig({ bind }) {
			const h = react.createElement;
			const [cat, setCat] = react.useState('access');
			return h('section', { className: 'imqb-stack', 'data-bnn-section': 'common' },
				h('div', { className: 'imqb-pane-head' },
					h('h4', { className: 'imqb-pane-title' }, '公共配置'),
					h('span', { className: 'imqb-count' }, '6 组')),
				h('p', { className: 'imqb-pane-desc' }, '各平台共用的行为、模型、媒体与运行配置；保存后统一重载。平台凭据请在「平台」区对应页面配置。'),
				h('div', { className: 'imqb-cfgChips', role: 'tablist' },
					CONFIG_CATEGORIES.map(([id, label]) => h('button', {
						key: id, type: 'button', role: 'tab', 'aria-selected': cat === id,
						className: 'imqb-cfgChip' + (cat === id ? ' imqb-cfgChip--active' : ''),
						onClick: () => setCat(id),
					}, label))),
				h(ConfigPanel, {
					key: bind.state?.phase === 'bound' ? 'common:' + String(bind.state.appId) : 'common:unbound',
					appId: bind.state?.phase === 'bound' ? bind.state.appId : null,
					bindPhase: bind.state?.phase,
					category: cat,
				}));
		}
		/** 把 describe 的字段树拍平成叶子（对象递归；平台凭据由平台页负责，不进索引）。 */
		function flattenConfigFields(fields, out = []) {
			for (const f of fields || []) {
				if (!f || f.surface !== "config") continue;
				if (f.type === "object") { flattenConfigFields(f.fields, out); continue; }
				if (f.type === "const") continue;
				out.push(f);
			}
			return out;
		}
		function readConfigPath(values, path) {
			let cur = values;
			for (const key of String(path).split(".")) {
				if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
				cur = cur[key];
			}
			return cur;
		}
		function configValueText(field, value) {
			if (/Token|Secret|appSecret/i.test(field.path)) return "已隐藏（凭据只在平台页填写）";
			if (value === undefined) return "-";
			if (Array.isArray(value)) return value.length ? value.length + " 项" : "空";
			if (typeof value === "boolean") return value ? "开" : "关";
			if (field.type === "enum") return String(value);
			const s = String(value);
			return s.length > 42 ? s.slice(0, 42) + "…" : s;
		}
		/** 深路径写值（复制整条链，React 才能感知变化） */
		function setConfigPath(root, path, value) {
			const keys = String(path).split(".");
			const clone = (obj, i) => {
				const key = keys[i];
				const next = { ...(obj && typeof obj === "object" ? obj : {}) };
				next[key] = i === keys.length - 1 ? value : clone(next[key], i + 1);
				return next;
			};
			return clone(root || {}, 0);
		}
		/** 全部设置：schema 驱动、可搜索、可编辑的配置中心（凭据仍在平台页）。 */
		function BnnSettingsIndex({ onOpenGroup, fixedGroup = "", pageTitle = "全部设置", pageDesc = "" }) {
			const h = react.createElement;
			const [describe, setDescribe] = (0, react.useState)(null);
			const [base, setBase] = (0, react.useState)(null);
			const [draft, setDraft] = (0, react.useState)(null);
			const [revision, setRevision] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)("");
			const [msg, setMsg] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [loading, setLoading] = (0, react.useState)(true);
			const [query, setQuery] = (0, react.useState)("");
			const [group, setGroup] = (0, react.useState)(fixedGroup);
			const [reloadKey, setReloadKey] = (0, react.useState)(0);
			const [showAdvanced, setShowAdvanced] = (0, react.useState)(false);
			const [showDanger, setShowDanger] = (0, react.useState)(false);
			const [catalog, setCatalog] = (0, react.useState)({ loading: true, error: "", providers: [], presets: [] });
			(0, react.useEffect)(() => { setGroup(fixedGroup); }, [fixedGroup]);
			(0, react.useEffect)(() => {
				let cancelled = false;
				setCatalog((prev) => ({ ...prev, loading: true, error: "" }));
				Promise.all([
					rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.modelOptions, {}, 1e4),
					rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.modelCatalog, {}, 2e4),
				]).then(([opts, cat]) => {
					if (cancelled) return;
				setCatalog({
						loading: false,
					error: "",
						providers: Array.isArray(cat && cat.providers) ? cat.providers : [],
						presets: Array.isArray(opts && opts.presets) ? opts.presets : [],
					});
				}).catch((e) => { if (!cancelled) setCatalog((prev) => ({ ...prev, loading: false, error: String((e && e.message) || e) })); });
				return () => { cancelled = true; };
			}, []);
			(0, react.useEffect)(() => {
				let cancelled = false;
				setLoading(true);
				Promise.all([
					rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configDescribe, {}),
					rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configGet, {}),
				]).then(([desc, cfg]) => {
					if (cancelled) return;
					const norm = normalizeConfig((cfg && cfg.config) || {});
					setDescribe(desc);
					setBase(norm); setDraft(norm);
					setRevision(Number.isFinite(cfg && cfg.accessRevision) ? cfg.accessRevision : null);
					setError("");
				}).catch((e) => { if (!cancelled) setError(String((e && e.message) || e)); })
				.finally(() => { if (!cancelled) setLoading(false); });
				return () => { cancelled = true; };
			}, [reloadKey]);
			const groups = describe && Array.isArray(describe.groups) ? describe.groups : [];
			const leaves = describe ? flattenConfigFields(describe.fields) : [];
			const q = query.trim().toLowerCase();
			const tierOf = (f) => (f.tier === "danger" ? "danger" : f.tier === "advanced" ? "advanced" : "basic");
			const tierCounts = { basic: 0, advanced: 0, danger: 0 };
			for (const f of leaves) tierCounts[tierOf(f)] += 1;
			const MODEL_ORDER = ["provider", "model", "preset", "reasoningEffort"];
			const orderIndex = (path) => { const i = MODEL_ORDER.indexOf(path); return i < 0 ? 99 : i; };
			const shown = leaves.filter((f) => {
				if (group && f.group !== group) return false;
				if (q) return (String(f.path) + " " + String(f.label) + " " + String(f.description)).toLowerCase().includes(q);
				const t = tierOf(f);
				if (t === "advanced" && !showAdvanced) return false;
				if (t === "danger" && !showDanger) return false;
				return true;
			}).sort((a, b) => { if (a.group === b.group) return orderIndex(a.path) - orderIndex(b.path); return 0; });
			const groupLabel = (id) => (groups.find((g) => g.id === id) || {}).label || id;
			const dirty = base && draft ? leaves.filter((f) => JSON.stringify(readConfigPath(draft, f.path)) !== JSON.stringify(readConfigPath(base, f.path))).length : 0;
			const update = (path, value) => { setDraft((prev) => setConfigPath(prev || {}, path, value)); setMsg(""); };
			const catalogProviders = catalog.providers || [];
				const catalogPresets = catalog.presets || [];
			const modelRefOfDraft = () => {
				const prov = String(readConfigPath(draft || {}, "provider") || "");
				const mod = String(readConfigPath(draft || {}, "model") || "");
				return prov ? prov + "/" + mod : mod;
			};
			const setModelRef = (ref) => {
				const trimmed = String(ref || "").trim();
				const slash = trimmed.indexOf("/");
				const next = slash > 0 ? { provider: trimmed.slice(0, slash), model: trimmed.slice(slash + 1) } : { provider: "", model: trimmed };
				setDraft((prev) => {
					let d = setConfigPath(prev || {}, "provider", next.provider);
					d = setConfigPath(d, "model", next.model);
					return d;
				});
				setMsg("");
			};
			const presetLabel = (p) => (p && (p.name || p.id) ? String(p.name || p.id) : "");
			const modelOptionsForDraft = () => {
				const cur = modelRefOfDraft();
				const out = [{ value: "", label: "跟随 DSH 默认" }];
				const seen = new Set();
				for (const prov of catalogProviders) {
					const pname = String(prov.name || prov.id || "");
					for (const m of (Array.isArray(prov.models) ? prov.models : [])) {
						const ref = String(prov.id) + "/" + String(m.id);
						if (seen.has(ref)) continue; seen.add(ref);
						out.push({ value: ref, label: (m.name || m.id) + " · " + pname });
					}
				}
				if (cur && !seen.has(cur) && cur !== "" ) out.push({ value: cur, label: cur + "（当前）" });
				return out;
			};
			const presetOptionsForDraft = () => {
				const cur = String(readConfigPath(draft || {}, "preset") || "");
				const out = [{ value: "", label: "跟随 DSH 默认" }];
				const seen = new Set();
				for (const p of catalogPresets) {
					const id = String(p.id || ""); if (!id) continue; seen.add(id);
					out.push({ value: id, label: String(p.name || id) + (p.broken ? "（不可用）" : p.description ? " · " + String(p.description).slice(0, 24) : ""), disabled: Boolean(p.broken) });
				}
				if (cur && !seen.has(cur)) out.push({ value: cur, label: cur + "（当前）" });
				return out;
			};
			const simpleSelect = (id, value, options, onChange, placeholder) => h("select", {
				id, className: "bpx-cfgSelect", value: String(value ?? ""),
				onChange: (ev) => onChange(String(ev.currentTarget.value)),
			}, placeholder ? h("option", { value: "" }, placeholder) : null, ...options.map((o) => h("option", { key: String(o.value), value: String(o.value), disabled: o.disabled === true }, String(o.label))));
			const controlOf = (f) => {
				const value = readConfigPath(draft || {}, f.path);
				if (f.path === "model") {
					const opts = modelOptionsForDraft();
					return h("div", { className: "bpx-cfgPick" },
						simpleSelect("bnn-set-model", modelRefOfDraft(), opts, setModelRef),
						catalog.loading ? h("span", { className: "bpx-cfgPickHint" }, "读取可用模型中…") : catalog.error ? h("span", { className: "bpx-cfgPickHint bpx-cfgPickHint--error" }, "模型目录读取失败：" + catalog.error) : opts.length <= 1 ? h("span", { className: "bpx-cfgPickHint" }, "宿主没有返回可用模型") : h("span", { className: "bpx-cfgPickHint" }, "当前：" + (modelRefOfDraft() || "跟随 DSH 默认") + "；共 " + (opts.length - 1) + " 个可用模型"));
				}
				if (f.path === "preset") {
					const opts = presetOptionsForDraft();
					return h("div", { className: "bpx-cfgPick" },
						simpleSelect("bnn-set-preset", String(value ?? ""), opts, (v) => update("preset", v)),
						catalog.loading ? h("span", { className: "bpx-cfgPickHint" }, "读取可用预设中…") : catalog.error ? h("span", { className: "bpx-cfgPickHint bpx-cfgPickHint--error" }, "预设读取失败：" + catalog.error) : opts.length <= 1 ? h("span", { className: "bpx-cfgPickHint" }, "宿主没有返回预设，留空使用默认") : h("span", { className: "bpx-cfgPickHint" }, "当前：" + (String(value ?? "") || "跟随 DSH 默认") + "；共 " + (opts.length - 1) + " 个预设"));
				}
				if (f.path === "provider") {
					const provs = catalogProviders.map((p) => String(p.id || "")).filter(Boolean);
					const cur = String(value || "");
					const opts = [{ value: "", label: "跟随 DSH 默认" }, ...provs.map((id) => ({ value: id, label: id }))];
					if (cur && !provs.includes(cur)) opts.push({ value: cur, label: cur + "（当前）" });
					return h("div", { className: "bpx-cfgPick" }, simpleSelect("bnn-set-provider", cur, opts, (v) => update("provider", v)));
				}
				if (f.type === "boolean") return h(_deepseek_ai_dsh_client_ui_primitives.Switch, { label: "", checked: value === true, onChange: (v) => update(f.path, v === true) });
				if (f.type === "enum") {
					const opts = Array.isArray(f.valueLabels) && f.valueLabels.length
						? f.valueLabels.map((x) => ({ label: String(x.label), value: String(x.value) }))
						: (f.values || []).map((v) => ({ label: String(v), value: String(v) }));
					return h(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
						id: "bnn-set-" + f.path, label: "", value: String(value ?? ""),
						options: opts,
						onChange: (v) => update(f.path, String(v)),
					});
				}
				if (f.type === "array") return h("textarea", {
					className: "bpx-cfgTextarea", rows: 2, value: Array.isArray(value) ? value.join("\n") : "",
					placeholder: "每行一个",
					onChange: (ev) => update(f.path, lines(ev.currentTarget.value)),
				});
				if (f.type === "number") return h(_deepseek_ai_dsh_client_ui_primitives.Input, {
					id: "bnn-set-" + f.path, value: String(value ?? ""), style: { width: "100%" },
					onChange: (ev) => {
						const n = Number(String(ev.currentTarget.value).trim());
						if (!Number.isFinite(n)) return;
						if (f.min !== undefined && n < f.min) return;
						if (f.max !== undefined && n > f.max) return;
						update(f.path, n);
					},
				});
				if (f.multiline || /Prompt/i.test(String(f.path))) return h("textarea", {
					className: "bpx-cfgTextarea", rows: 3, value: String(value ?? ""),
					onChange: (ev) => update(f.path, String(ev.currentTarget.value)),
				});
				return h(_deepseek_ai_dsh_client_ui_primitives.Input, {
					id: "bnn-set-" + f.path, value: String(value ?? ""), style: { width: "100%" },
					onChange: (ev) => update(f.path, String(ev.currentTarget.value)),
				});
			};
			const save = async () => {
				if (!base || !draft || busy) return;
				const submitted = normalizeConfig(draft);
				const changed = configPatch(base, submitted);
				if (Object.keys(changed).length === 0) { setBase(submitted); setDraft(submitted); return; }
				const dangerChanged = leaves.filter((f) => tierOf(f) === "danger" && JSON.stringify(readConfigPath(draft, f.path)) !== JSON.stringify(readConfigPath(base, f.path)));
				if (dangerChanged.length > 0) {
					const ok = typeof globalThis.confirm === "function" ? globalThis.confirm("即将修改危险项：" + dangerChanged.map((f) => f.label).join("、") + "。保存后插件将重载，进行中的会话会重置。继续？") : true;
					if (!ok) return;
				}
				setBusy(true); setMsg("⏳ 已提交，正在保存并重载插件…");
				try {
					const body = await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configSet, {
						...changed,
						expectedAppId: base.appId ?? null,
						...changed.access === void 0 ? {} : { accessRevision: revision },
					}, 2e4);
					if (!body.ok) throw new Error(body.error ?? "保存失败");
					const canReload = !(body.reload && body.reload.scheduled === false);
					let reloaded = false;
					if (canReload) reloaded = await afterPluginReload("✅ 配置已保存并重载插件，新配置已生效", "⚠️ 配置已保存；自动重载超时，请重启 DSH");
					else notify("⚠️ 配置已保存；自动重载不可用，请重启 DSH", "warn", 6000);
					setMsg(reloaded ? "✅ 已保存并重载插件（新配置已生效）" : "⚠️ 已保存；" + (canReload ? "自动重载超时，" : "") + "请重启 DSH");
					setReloadKey((k) => k + 1);
				} catch (e) { setMsg("❌ " + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};
			return h("section", { className: "imqb-stack", "data-bnn-section": "settings-index" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, fixedGroup ? ((groups.find((g) => g.id === fixedGroup) || {}).label || pageTitle) : pageTitle),
					h("span", { className: "imqb-count" }, shown.length + " / " + leaves.length + " 项")),
				h("p", { className: "imqb-pane-desc" }, fixedGroup ? ((groups.find((g) => g.id === fixedGroup) || {}).desc || pageDesc) : (pageDesc || "搜索或按分组调整；保存后插件自动重载。凭据在各平台页填写。")),
				h("div", { className: "bpx-cfgToggles", style: { gap: "6px" } },
					h(_deepseek_ai_dsh_client_ui_primitives.Input, {
						id: "bnn-settings-search", placeholder: "搜索配置（中文名或说明）", value: query,
						style: { width: "100%", boxSizing: "border-box" },
						onChange: (ev) => setQuery(String(ev.currentTarget.value)),
					}),
					fixedGroup ? null : h("button", { type: "button", className: "imqb-cfgChip" + (group === "" ? " imqb-cfgChip--active" : ""), onClick: () => setGroup("") }, "全部"),
					fixedGroup ? null : groups.map((g) => h("button", {
						key: g.id, type: "button",
						className: "imqb-cfgChip" + (group === g.id ? " imqb-cfgChip--active" : ""),
						onClick: () => setGroup(g.id),
					}, g.label)),
					h("label", { className: "bpx-cfgToggle bpx-cfgToggle--advanced" },
						h("input", { type: "checkbox", checked: showAdvanced, onChange: () => setShowAdvanced((v) => !v) }),
						h("span", null, "显示进阶（" + tierCounts.advanced + "）")),
					h("label", { className: "bpx-cfgToggle bpx-cfgToggle--danger" },
						h("input", { type: "checkbox", checked: showDanger, onChange: () => setShowDanger((v) => !v) }),
						h("span", null, "显示危险（" + tierCounts.danger + "）"))),
				(catalog.loading || catalog.error) ? h("p", { className: "bpx-cfgPickHint" + (catalog.error ? " bpx-cfgPickHint--error" : "") }, catalog.loading ? "正在读取宿主可用的模型与预设…" : "模型/预设目录读取失败：" + catalog.error) : null,
				dirty > 0 ? h("div", { className: "bpx-cfgBar" },
					h("span", { className: "bpx-cfgBarText" }, dirty + " 项未保存"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy, onClick: () => { setDraft(base); setMsg(""); } }, "撤销"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy, onClick: () => { void save(); } }, busy ? "保存并重载中…" : "保存并重载")) : null,
				msg ? h("p", { className: /❌/.test(msg) ? "imqb-note imqb-note--error" : "imqb-note" }, msg) : null,
				error ? h("p", { className: "imqb-note imqb-note--error" }, "读取配置结构失败：" + error) : null,
				loading && leaves.length === 0 ? h(Skeleton, { rows: 5, card: true }) : null,
				!loading && !error && shown.length === 0 ? h("p", { className: "imqb-mgmt-empty" }, "没有匹配的配置项。") : null,
				shown.length > 0 ? h("div", { className: "imqb-list" }, shown.map((f) => {
					const isDirty = base && draft && JSON.stringify(readConfigPath(draft, f.path)) !== JSON.stringify(readConfigPath(base, f.path));
					return h("div", { key: f.path, className: "bpx-cfgRow" + (isDirty ? " bpx-cfgRow--dirty" : "") },
						h("div", { className: "bpx-cfgMain" },
							h("div", { className: "bpx-cfgTitle", title: f.path }, f.label,
								tierOf(f) === "danger" ? h("span", { className: "bpx-cfgTier bpx-cfgTier--danger" }, "危险") : tierOf(f) === "advanced" ? h("span", { className: "bpx-cfgTier bpx-cfgTier--advanced" }, "进阶") : null),
							h("p", { className: "bpx-cfgDesc" }, f.description || f.path),
							h("div", { className: "bpx-cfgControl" }, controlOf(f))));
				})) : null);
		}
		/** 面板内轻提示（Toast）：保存/重载/开关的结果反馈，自动消失。 */
		const BNN_TOAST = (() => {
			let items = [];
			let seq = 0;
			const listeners = new Set();
			const emit = () => { for (const fn of listeners) fn(items); };
			return {
				get: () => items,
				subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
				push: (text, tone = "ok", ms = 3600) => {
					const id = ++seq;
					items = [...items, { id, text: String(text), tone, leaving: false }];
					emit();
					setTimeout(() => {
						items = items.map((x) => x.id === id ? { ...x, leaving: true } : x);
						emit();
						setTimeout(() => { items = items.filter((x) => x.id !== id); emit(); }, 280);
					}, ms);
				},
			};
		})();
		function notify(text, tone = "ok", ms = 3600) { BNN_TOAST.push(text, tone, ms); }
		function BnnToastHost() {
			const h = react.createElement;
			const items = (0, react.useSyncExternalStore)(BNN_TOAST.subscribe, BNN_TOAST.get, BNN_TOAST.get);
			if (!items.length) return null;
			return h("div", { className: "bnn-toast-host", role: "status", "aria-live": "polite" },
				items.map((t) => h("div", { key: t.id, className: "bnn-toast bnn-toast--" + t.tone + (t.leaving ? " bnn-toast--leaving" : "") }, t.text)));
		}
		const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
		/** 等插件自动重载回来：旧实例销毁期间 RPC 失败，直到新实例注册成功。 */
		async function waitForPluginReload(timeoutMs = 12000) {
			await sleepMs(650);
			const started = Date.now();
			while (Date.now() - started < timeoutMs) {
				try {
					const st = await rpcCall(BNN_ENDPOINT, BNN_METHODS.status, {}, 5000);
					if (st && typeof st === "object") return true;
				} catch { /* 重载中：RPC 还不可用 */ }
				await sleepMs(450);
			}
			return false;
		}
		/** 配置/开关保存后的统一反馈：等重载 → 轻提示 → 返回是否成功。 */
		async function afterPluginReload(okText, failText) {
			const reloaded = await waitForPluginReload();
			notify(reloaded ? (okText || "✅ 已保存并重载插件") : (failText || "⚠️ 已保存；自动重载超时，请重启 DSH"), reloaded ? "ok" : "warn", reloaded ? 3200 : 6000);
			return reloaded;
		}
		/**
		 * 越界回弹（自研）：页面滚到顶/底后继续拖拽，内容跟手位移，松手弹回。
		 * 手机上宿主 WebView 原生 overscroll 被关掉，靠 CSS 不会回弹 —— 用 touch 事件补上。
		 */
		function usePageBounce(ref) {
			(0, react.useEffect)(() => {
				const el = ref.current;
				if (!el || typeof el.addEventListener !== "function") return;
				const scrollable = (node) => {
					try {
						const cs = globalThis.getComputedStyle(node);
						return /(auto|scroll)/.test(cs.overflowY) && node.scrollHeight > node.clientHeight + 2;
					} catch { return false; }
				};
				const scrollerOf = (target) => {
					let node = target;
					while (node && node !== document.body && node !== document.documentElement) {
						if (scrollable(node)) return node;
						node = node.parentElement;
					}
					return el;
				};
				let startY = 0, startX = 0, dy = 0, mode = "", active = false, scroller = null, raf = 0;
				const apply = (v) => {
					if (raf) return;
					raf = requestAnimationFrame(() => {
						raf = 0;
						if (!scroller) return;
						scroller.style.transform = v ? "translate3d(0, " + v + "px, 0)" : "";
					});
				};
				const onStart = (ev) => {
					if (ev.touches.length !== 1) { active = false; return; }
					active = true;
					startY = ev.touches[0].clientY;
					startX = ev.touches[0].clientX;
					dy = 0;
					mode = "";
					scroller = scrollerOf(ev.target) || el;
					const max = scroller.scrollHeight - scroller.clientHeight;
					if (max <= 1) mode = "both";
					else if (scroller.scrollTop <= 0) mode = "top";
					else if (scroller.scrollTop >= max - 1) mode = "bottom";
				};
				const onMove = (ev) => {
					if (!active || ev.touches.length !== 1 || !scroller) return;
					const cur = ev.touches[0];
					const deltaY = cur.clientY - startY;
					const deltaX = cur.clientX - startX;
					if (!mode) {
						const max = scroller.scrollHeight - scroller.clientHeight;
						if (max <= 1) mode = "both";
						else if (scroller.scrollTop <= 0 && deltaY > 0) mode = "top";
						else if (scroller.scrollTop >= max - 1 && deltaY < 0) mode = "bottom";
						else return;
						startY = cur.clientY;
						return;
					}
					if (Math.abs(deltaY) < Math.abs(deltaX)) return;
					if (mode === "top" && deltaY <= 0) { if (dy !== 0) { dy = 0; scroller.style.transition = "transform .32s cubic-bezier(.22,1.25,.36,1)"; apply(0); } return; }
					if (mode === "bottom" && deltaY >= 0) { if (dy !== 0) { dy = 0; scroller.style.transition = "transform .32s cubic-bezier(.22,1.25,.36,1)"; apply(0); } return; }
					const maxPull = mode === "both" ? 54 : 46;
					dy = Math.max(-maxPull, Math.min(maxPull, deltaY * 0.42));
					scroller.style.transition = "none";
					apply(dy);
					if (ev.cancelable && Math.abs(dy) > 3) ev.preventDefault();
				};
				const finish = () => {
					if (!active) return;
					active = false;
					if (scroller && dy !== 0) {
						scroller.style.transition = "transform .52s cubic-bezier(.22,1.35,.36,1)";
						apply(0);
						setTimeout(() => { if (scroller) scroller.style.transition = ""; }, 560);
					}
					dy = 0;
					mode = "";
				};
				el.addEventListener("touchstart", onStart, { passive: true });
				el.addEventListener("touchmove", onMove, { passive: false });
				el.addEventListener("touchend", finish, { passive: true });
				el.addEventListener("touchcancel", finish, { passive: true });
				return () => {
					el.removeEventListener("touchstart", onStart);
					el.removeEventListener("touchmove", onMove);
					el.removeEventListener("touchend", finish);
					el.removeEventListener("touchcancel", finish);
					if (raf) cancelAnimationFrame(raf);
				};
			}, [ref]);
		}
		function BnnPage({ children }) {
			const pageRef = (0, react.useRef)(null);
			usePageBounce(pageRef);
			return (0, react.createElement)("div", { className: "imqb-pluginPage", ref: pageRef },
				(0, react.createElement)("div", { className: "imqb-pluginPageContent" }, children));
		}
		function BnnSection({ official }) {
			const bind = useBindState();
			// 控制台的样式都在 CONFIG_PANEL_CSS 里。之前只有 ConfigPanel 挂载时才注入，
			// 而 ConfigPanel 现在藏在「管理」区的配置子页里 —— 首屏根本没样式（用户看到的灰色方块就是）。
			// installStyles 是引用计数，这里再装一次不会重复。
			(0, react.useEffect)(() => installStyles("im-qqbot-config-panel-styles", CONFIG_PANEL_CSS), []);
			useBnnShellStyles();
			const [section, setSection] = react.useState("overview");
			const [tab, setTab] = react.useState("status");
			/** 三级页签：进入某个平台工作区后，平台内的「概览/配置/日志/诊断」 */
			const [platformTab, setPlatformTab] = react.useState("overview");
			// 新手指引：首次进入自动弹一次（localStorage 只记「看过没有」）
			const [guideOpen, setGuideOpen] = react.useState(() => !guideSeen());
			const closeGuide = () => { markGuideSeen(); setGuideOpen(false); };
			// 数据备份导出（用户数据 + 人格 → 工作区 Bot/备份/*.zip）
			const [backupBusy, setBackupBusy] = react.useState(false);
			const [backupMsg, setBackupMsg] = react.useState("");
			// 玩法页：点卡片复制命令（手机端不用手打斜杠）
			const [playCopied, setPlayCopied] = react.useState("");
			const [playMsg, setPlayMsg] = react.useState("");
			const copyPlayCmd = async (text) => {
				const value = String(text || "").trim();
				if (!value) return;
				try {
					if (!globalThis.navigator?.clipboard?.writeText) throw new Error("剪贴板不可用，请手动长按复制命令。");
					await globalThis.navigator.clipboard.writeText(value);
					setPlayCopied(value);
					setPlayMsg("✅ 已复制：" + value);
					setTimeout(() => { setPlayCopied((cur) => (cur === value ? "" : cur)); }, 1600);
				} catch (e) {
					setPlayMsg("复制失败：" + (e && e.message ? e.message : "请手动长按复制命令"));
				}
			};
			const doBackup = async () => {
				if (backupBusy) return;
				setBackupBusy(true);
				setBackupMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.dataBackup, {}, 120000);
					const skipped = Number(r && r.skippedCount) || 0;
					setBackupMsg("✅ 已导出：" + String(r.path) + "（" + Math.max(1, Math.round((r.bytes || 0) / 1024)) + "KB / " + String(r.files || 0) + " 个文件）"
						+ (skipped > 0 ? "；另有 " + skipped + " 个文件因上限跳过" : ""));
				} catch (e) {
					setBackupMsg("❌ 导出失败：" + String((e && e.message) || e));
				} finally {
					setBackupBusy(false);
				}
			};
			/** 跳到某个管理子页（引导/空状态里的「去绑定」用） */
			const goTo = (nextSection, nextTab) => {
				const domain = DOMAIN_ALIAS[nextSection] ?? nextSection;
				setSection(domain); setTab(nextTab);
				if (domain === "connect" && PLATFORM_PAGES.includes(nextTab)) setPlatformTab("overview");
			};
			// 快照（状态/数据摘要/模块清单）只在真正用到它的页签激活时拉取。
			// ⚠ 必须放在 section/tab 声明之后：放在前面会踩 const 的 TDZ，
			//   整个面板渲染直接抛错 —— 表现是设置页一片空白（3.1.4–3.1.6 踩过）。
			const snapshot = useBnnSnapshot(section === "overview" || tab === "modules" || tab === "memory");
			const [toggling, setToggling] = react.useState("");
			const [moduleMsg, setModuleMsg] = react.useState("");
			const [reloadBusy, setReloadBusy] = react.useState(false);
			/* ── 模块安装 / 移除 / 详情 状态 ── */
			const [installOpen, setInstallOpen] = react.useState(false);
			const [installFile, setInstallFile] = react.useState(null);   // {name, size}
			const [installZip, setInstallZip] = react.useState("");        // base64
			const [installPrev, setInstallPrev] = react.useState(null);    // inspect 结果
			const [installErr, setInstallErr] = react.useState("");
			const [installBusy, setInstallBusy] = react.useState(false);
			const [detailOf, setDetailOf] = react.useState(null);          // detail 结果
			const [modCfg, setModCfg] = react.useState(null);              // 模块配置弹窗 {id,title,fields,values,draft}
			const [modCfgSaving, setModCfgSaving] = react.useState(false);
			const [modCfgMsg, setModCfgMsg] = react.useState("");
			const [modCfgErr, setModCfgErr] = react.useState("");
			const [confirmRemove, setConfirmRemove] = react.useState("");   // 待移除的 id
			const [builtinOpen, setBuiltinOpen] = react.useState(false);    // 内置模块分组是否展开
			// 懒挂载：只有「访问过的页签」才真正挂载内容与拉数据。
			// 之前所有页签同时挂载 —— 一开面板就并发 6+ 个 RPC、几十个组件渲染。
			// 访问过之后保持挂载（滚动位置、已拉数据都保留）。
			const [seenTabs, setSeenTabs] = react.useState({});
			react.useEffect(() => {
				setSeenTabs((prev) => (prev[tab] === true ? prev : { ...prev, [tab]: true }));
			}, [tab]);
			const seen = (id) => seenTabs[id] === true || tab === id;
			// 配置页：进过任一配置分类才拉取配置（共用同一个实例）
			const configWanted = seenTabs.access || seenTabs.reply || seenTabs.dialog || seenTabs.model || seenTabs.media || seenTabs.runtime || CONFIG_CATEGORY_IDS.includes(tab);

			/** 重置安装弹窗 */
			const resetInstall = () => {
				setInstallFile(null); setInstallZip(""); setInstallPrev(null);
				setInstallErr(""); setInstallBusy(false);
			};

			/** 选文件 → 读成 base64 → inspect（只看不装） */
			const pickZip = async (ev) => {
				const f = ev?.target?.files?.[0];
				if (!f) return;
				setInstallErr("");
				setInstallBusy(true);
				setInstallFile({ name: f.name, size: f.size });
				try {
					const b64 = await new Promise((resolve, reject) => {
						const fr = new FileReader();
						fr.onload = () => {
							const s = String(fr.result || "");
							// dataURL = "data:application/zip;base64,xxxx"
							const i = s.indexOf(",");
							resolve(i >= 0 ? s.slice(i + 1) : s);
						};
						fr.onerror = () => reject(new Error("读取文件失败"));
						fr.readAsDataURL(f);
					});
					setInstallZip(b64);
					const insp = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesInspect, { zipBase64: b64 });
					setInstallPrev(insp);
				} catch (error) {
					setInstallPrev(null);
					setInstallErr(String((error && error.message) || error));
				} finally {
					setInstallBusy(false);
				}
			};

			/** 确认安装 */
			const doInstall = async () => {
				if (!installPrev || !installPrev.token) return;
				setInstallBusy(true); setInstallErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesCommit, {
						token: installPrev.token,
						force: installPrev.existing === true,
					});
					const label = r.action === "update" ? "已更新" : "已安装";
					setModuleMsg("✅ " + label + " " + r.id + (r.mounted ? "（已自动挂载，立即生效）" : "（挂载失败，请手动挂载）"));
					setInstallOpen(false);
					resetInstall();
					void snapshot.reload();
				} catch (error) {
					setInstallErr(String((error && error.message) || error));
				} finally {
					setInstallBusy(false);
				}
			};

			/** 取消安装 → 丢弃 staging */
			const cancelInstall = () => {
				if (installPrev && installPrev.token) {
					void rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesDiscard, { token: installPrev.token }).catch(() => {});
				}
				setInstallOpen(false);
				resetInstall();
			};

			/** 看详情 */
			const openDetail = async (id) => {
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesDetail, { id });
					setDetailOf(r);
				} catch (error) {
					setModuleMsg("❌ 读取详情失败：" + String((error && error.message) || error));
				}
			};

			/** 打开模块配置（声明式字段；改完立即生效） */
			const openModuleConfig = async (m) => {
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesConfig, { id: m.id });
					setModCfg({ id: m.id, title: r.title || m.name || m.id, fields: r.fields || [], values: { ...(r.values || {}) }, draft: { ...(r.values || {}) } });
					setModCfgMsg(""); setModCfgErr("");
				} catch (error) {
					setModuleMsg("❌ 读取模块配置失败：" + String((error && error.message) || error));
				}
			};
			const setModCfgValue = (key, value) => {
				setModCfg((prev) => (prev ? { ...prev, draft: { ...prev.draft, [key]: value } } : prev));
				setModCfgMsg(""); setModCfgErr("");
			};
			const saveModuleConfig = async () => {
				if (!modCfg || modCfgSaving) return;
				const patch = {};
				for (const f of modCfg.fields) {
					if (JSON.stringify(modCfg.draft[f.key]) !== JSON.stringify(modCfg.values[f.key])) patch[f.key] = modCfg.draft[f.key];
				}
				if (Object.keys(patch).length === 0) return;
				setModCfgSaving(true); setModCfgErr(""); setModCfgMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesConfigSet, { id: modCfg.id, patch });
					setModCfg((prev) => (prev ? { ...prev, values: { ...(r.values || prev.draft) }, draft: { ...(r.values || prev.draft) } } : prev));
					setModCfgMsg("✅ " + (r.message || "配置已保存，立即生效"));
					void snapshot.reload();
				} catch (error) {
					setModCfgErr("❌ " + String((error && error.message) || error));
				} finally { setModCfgSaving(false); }
			};

			/** 确认移除 */
			const doRemove = async (id) => {
				setConfirmRemove("");
				setModuleMsg("移除中… " + id);
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesRemove, { id });
					setModuleMsg("✅ 已移除 " + id + "（移到归档，可恢复）");
					void snapshot.reload();
				} catch (error) {
					setModuleMsg("❌ 移除失败：" + String((error && error.message) || error));
				}
			};

			/**
			 * 模块热操作：mount / unmount / reload。
			 *
			 * 和 toggle 的区别：toggle 只改 _state.json（重启生效），
			 * 这里是**运行时**真的挂载/卸载，立即生效。
			 */
			const devSoftReload = async () => {
				if (reloadBusy) return;
				setReloadBusy(true); setModuleMsg("软重载中…");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.devReload, {}, 60000);
					setModuleMsg("✅ 已软重载（generation " + String(r && r.generation != null ? r.generation : "?") + " / 模块 " + String(r && r.loaded != null ? r.loaded : "?") + " / 命令 " + String(r && r.commands != null ? r.commands : "?") + "）");
					void snapshot.reload();
				} catch (error) {
					setModuleMsg("❌ 软重载失败：" + String((error && error.message) || error));
				} finally { setReloadBusy(false); }
			};
			const hotAction = async (op, id) => {
				setToggling(id);
				// 点击瞬间就给反馈，RPC 的往返不占用户的等待感
				setModuleMsg((op === "mount" ? "挂载中… " : op === "unmount" ? "卸载中… " : "重载中… ") + id);
				try {
					const method = op === "mount" ? BNN_METHODS.modulesMount
						: op === "unmount" ? BNN_METHODS.modulesUnmount
						: BNN_METHODS.modulesReload;
					const r = await rpcCall(BNN_ENDPOINT, method, { id });
					const label = op === "mount" ? "已挂载" : op === "unmount" ? "已卸载" : "已重载";
					// bot 没连上时命令注册不了，模块「看起来挂上了」但群里发命令没反应 ——
					// 不能显示假成功。
					if (r && r.botReady === false) {
						setModuleMsg("⚠️ " + label + " " + id + "，但 bot 未连接，命令没注册到群里。先扫码登录。");
					} else {
						const extra = r && typeof r.commands === "number"
							? "（命令 " + r.commands + " / 工具 " + (r.tools ?? 0) + " / 任务 " + (r.tasks ?? 0) + "）"
							: "（立即生效）";
						setModuleMsg("✅ " + label + " " + id + extra);
					}
					// 立刻开始刷新，不等它 —— 用户点完就要看到列表变。
					// snapshot.reload 会拉 7 个端点，等它 await 完再读，界面会「卡住」几百毫秒。
					void snapshot.reload();
				} catch (error) {
					setModuleMsg("❌ " + op + " 失败：" + String((error && error.message) || error));
				} finally {
					setToggling("");
				}
			};

			const toggleModule = async (id, enabled) => {
				setToggling(id);
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.modulesToggle, { id: id, enabled: enabled });
					setModuleMsg("✅ " + (enabled ? "已启用 " : "已停用 ") + id + "（重启 DSH 后生效）");
					void snapshot.reload();
				} catch (error) {
					setModuleMsg("❌ 操作失败：" + String((error && error.message) || error));
				} finally {
					setToggling("");
				}
			};
			const st = snapshot.status === null ? {} : snapshot.status;
			const status = st;

			/** 一级域（方案 B）：概览 / 接入 / 对话 / 内容 / 系统 */
			const DOMAINS = [
				["overview", "概览", "状态与日志"],
				["connect", "接入", "平台与连接"],
				["dialog", "对话", "权限、回复、会话、模型、媒体"],
				["content", "内容", "人格、记忆、玩法、任务"],
				["system", "系统", "模块、规则、主人、路径、运行"],
			];
			/** 兼容旧代码的 section 列表（id + label） */
			const SECTIONS = DOMAINS.map(([id, label]) => [id, label]);
			/** 旧 section id → 新域（内部 goTo 兼容，不丢旧调用） */
			const DOMAIN_ALIAS = { platform: "connect", feature: "content", manage: "system", overview: "overview" };
			const PLATFORM_TAB_LABEL = { qq: "QQ 官方", onebot11: "OneBot11", telegram: "Telegram", satori: "Satori" };
			const PLATFORM_PAGES = ["qq", "onebot11", "telegram", "satori"];
			const PLATFORM_SUBTABS = [
				["overview", "概览"],
				["config", "配置"],
				["logs", "日志"],
				["diag", "诊断"],
			];
			/** 二级页签：5 域下的页面（config 分类直接作为对话/系统页） */
			const SUBTABS = {
				overview: [
					["status", "概览"],
					["logs", "日志"],
				],
				connect: [
					["platform-hub", "平台总览"],
					["qq", "QQ 官方"],
					["onebot11", "OneBot11"],
					["telegram", "Telegram"],
					["satori", "Satori"],
				],
				dialog: [
				["access", "访问与权限"],
				["settings-center", "全部设置"],
			],
				content: [
					["persona", "人格"],
					["knowledge", "共享库"],
					["memory", "记忆"],
					["play", "玩法"],
					["tasks", "任务"],
				],
				system: [
					["modules", "模块"],
					["features", "功能"],
					["tools", "工具"],
					["rules", "规则"],
					["owners", "主人"],
					["paths", "路径"],
					["runtime", "运行与排查"],
				],
			};

			/**
			 * Tab 内容包装层类名：常驻挂载（保留滚动位置与已拉取数据），
			 * 只有当前 Tab 带 --active，切换瞬间触发一次进入动画。
			 */
			/**
			 * Tab 内容包装层类名：常驻挂载（保留滚动位置与已拉取数据），
			 * 只有当前 Tab 带 --active，切换瞬间触发一次进入动画。
			 * 配置的 6 个分类共用同一个常驻面板（一份草稿、一个保存栏）。
			 */
			const paneWrapClass = (id) => {
				const active = id === "config" ? CONFIG_CATEGORY_IDS.includes(tab) : tab === id;
				return "imqb-pane-wrap" + (active ? " imqb-pane-wrap--active" : "");
			};
			/** 平台内三级页签的激活态：只在当前平台工作区生效 */
			const activePlatform = section === "connect" && PLATFORM_PAGES.includes(tab) ? tab : "";

			const tabBtn = (id, label) => (0, react.createElement)("button", {
				key: id,
				type: "button",
				className: "imqb-tabBtn" + (tab === id ? " imqb-tabBtn--active" : ""),
				onClick: () => setTab(id),
			}, label);
			/** 一级域切换：进入该域并把 tab 指到第一个子页 */
			const switchSection = (id) => {
				setSection(id);
				const first = (SUBTABS[id] || [])[0];
				if (first) setTab(first[0]);
			};
			/** 平台工作区内的三级页签（概览/配置/日志/诊断）；域内页面由侧栏/手机 chips 负责 */
			const inPlatformWork = section === "connect" && PLATFORM_PAGES.includes(tab);
			const subTabBar = inPlatformWork
				? (0, react.createElement)("div", { className: "imqb-tabbar imqb-subtabbar imqb-platformTabs" },
					PLATFORM_SUBTABS.map(([id, label]) => (0, react.createElement)("button", {
						key: id, type: "button",
						className: "imqb-tabBtn" + (platformTab === id ? " imqb-tabBtn--active" : ""),
						onClick: () => setPlatformTab(id),
					}, label)))
				: null;

			/* ── hash 深链：只接管 #bnn/ 前缀，不碰宿主路由 ── */
			(0, react.useEffect)(() => {
				const raw = String(globalThis.location?.hash ?? "");
				if (!raw.startsWith("#bnn/")) return;
				const [d, p, pt] = raw.slice(5).split("/");
				if (!(d in SUBTABS)) return;
				const pages = SUBTABS[d] || [];
				if (!pages.some(([id]) => id === p)) return;
				setSection(d); setTab(p);
				if (PLATFORM_PAGES.includes(p) && PLATFORM_SUBTABS.some(([id]) => id === pt)) setPlatformTab(pt);
			}, []);
			(0, react.useEffect)(() => {
				const target = "#bnn/" + section + "/" + tab + (PLATFORM_PAGES.includes(tab) ? "/" + platformTab : "");
				try {
					if (String(globalThis.location?.hash ?? "") === target) return;
					globalThis.history?.replaceState?.(null, "", target);
				} catch { /* 宿主禁用 history 时不影响面板 */ }
			}, [section, tab, platformTab]);

			// ── 总览 ──
			// ── 配置（管理区子页）：官方 ConfigPanel 的表单，从连接页拆出来 ──

			// ── 总览：机器人详情 + 自检 ──
			// 之前「运行状态」和「机器人状态」两块 KV 完全重复，而且 snapshot 已经拉了
			// selfTest / pathsCheck / pathsInfo 却从没渲染。这里合成一页：
			//   · 机器人：账号 / 连接 / 版本 / 工作区 / 数据根 / 模块 / 任务 / 人格 / 数据类别
			//   · 自检：数据根 / 缺失目录 / 路径一致性 / 双重 Bot 目录 / 会话标题服务
			const kvRows = (rows) => h("div", { className: "imqb-kv" },
				rows.map(([k, v, tone]) => h("div", { key: String(k), className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, k),
					tone ? h("span", { className: "imqb-kv-value imqb-kv-value--pill" }, h("span", { className: "imqb-statusPill imqb-statusPill--" + tone }, String(v ?? "—"))) : h(ValuePulse, { className: "imqb-kv-value", value: String(v ?? "—") }, String(v ?? "—")))));
			const connState = bind.state?.phase === "bound"
				? (bind.state.connection?.state === "connected" ? "在线" : bind.state.connection?.state ? "连接中（" + String(bind.state.connection.state) + "）" : "已绑定")
				: bind.state?.phase === "waiting" ? "等待扫码" : bind.state?.phase === "saving" ? "保存凭据中" : "未绑定";
			const selfTest = snapshot.selfTest;
			const pathCheck = snapshot.pathsCheck;
			/** 面板打不开时做一次只读探针：把「页面地址 + 三条候选路径的真实 HTTP 状态」显示给用户。
			 *  这样远程/中转宿主不需要引擎日志也能定位是哪一层没转发。 */
			const TransportProbe = () => {
				const [rows, setRows] = (0, react.useState)([]);
				(0, react.useEffect)(() => {
					let cancelled = false;
					const probe = async () => {
						const out = [["页面地址", String(location.href).slice(0, 160)]];
						const envelope = JSON.stringify({ type: "client-request", rpcId: "probe", method: "dsh-bnnqqbot/admin", payload: { method: "admin.status", payload: {} } });
						const candidates = [
							["POST /api/dsh-bnnqqbot/admin", "/api/dsh-bnnqqbot/admin", { method: "POST", headers: { "content-type": "application/json" }, body: envelope }],
							["POST /bnnqqbot-rpc/admin.status", "/bnnqqbot-rpc/admin.status", { method: "POST", headers: { "content-type": "application/json" }, body: envelope }],
							["GET /", "/", { method: "GET" }]
						];
						for (const [label, path, init] of candidates) {
							try { const res = await fetch(path, init); out.push([label, String(res.status)]); }
							catch (error) { out.push([label, "ERR " + String((error && error.message) || error).slice(0, 40)]); }
						}
						if (!cancelled) setRows(out);
					};
					void probe();
					return () => { cancelled = true; };
				}, []);
				if (rows.length === 0) return null;
				return (0, react.createElement)("div", { className: "imqb-note" },
					(0, react.createElement)("div", null, "传输探针（只读）："),
					kvRows(rows));
			};
			const platformItems = status && status.platform && Array.isArray(status.platform.items) ? status.platform.items : [];
			const platformAccess = (0, react.createElement)("div", { className: "imqb-platformCard imqb-overviewPlatforms" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "平台接入"),
					(0, react.createElement)("span", { className: "imqb-count" }, platformItems.filter((x) => x && x.enabled).length + " / 4 启用")),
				platformItems.length ? (0, react.createElement)("div", { className: "imqb-ovPlatforms" },
					platformItems.map((x) => {
						const s = String(x.state || "");
						const txt = s === "connected" || s === "online" ? "在线" : s === "connecting" || s === "starting" ? "连接中" : s === "unconfigured" ? "未配置" : s === "disabled" ? "已停用" : x.enabled ? "离线" : "已停用";
						const tone = /在线/.test(txt) ? "ok" : /连接中/.test(txt) ? "warn" : /未配置|离线/.test(txt) ? "fail" : "off";
						return (0, react.createElement)("button", { key: x.id, type: "button", className: "imqb-ovPlatform", onClick: () => goTo("platform", x.id) },
							(0, react.createElement)("span", { className: "imqb-ovPlatformName" }, PLATFORM_TAB_LABEL[x.id] || x.label || x.id),
							(0, react.createElement)("span", { className: "imqb-statusPill imqb-statusPill--" + tone }, txt),
							(0, react.createElement)("span", { className: "imqb-ovPlatformMeta" }, "重连 " + String(x.reconnects || 0) + (x.lastError ? " · " + String(x.lastError).slice(0, 24) : "")));
					})) : (0, react.createElement)("p", { className: "imqb-note" }, "暂无平台状态数据"));
			const overviewPane = (0, react.createElement)("div", { className: "imqb-stack" },
				platformAccess,
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "机器人详情"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", disabled: snapshot.loading,
						onClick: () => { void snapshot.reload(); },
					}, snapshot.loading ? "读取中…" : "刷新"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", disabled: backupBusy || bind.state?.phase !== "bound",
						onClick: () => { void doBackup(); },
					}, backupBusy ? "导出中…" : "导出备份")),
				snapshot.error.length > 0 ? (0, react.createElement)("div", { className: "imqb-note imqb-note--error" },
					(0, react.createElement)("span", null, "端点不可用：" + snapshot.error + " "),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm", disabled: snapshot.loading,
						onClick: () => { void snapshot.reload(); },
					}, snapshot.loading ? "重试中…" : "重试")) : null,
				(0, react.createElement)(TransportProbe, null),
				snapshot.status && snapshot.status.version && snapshot.status.version.needsRestart ? (0, react.createElement)("div", { className: "imqb-notice imqb-notice--warn" },
					(0, react.createElement)("span", { className: "imqb-notice-text" }, "插件包已更新到 v" + snapshot.status.version.disk + "，但当前进程仍运行 v" + snapshot.status.version.running + " —— 重启 DSH 后新代码才生效（当前运行时长 " + Math.round((snapshot.status.uptimeMs || 0) / 60000) + " 分钟）。")) : null,
				backupMsg ? (0, react.createElement)("p", { className: backupMsg.startsWith("✅") ? "imqb-note" : "imqb-note imqb-note--error" }, backupMsg) : null,
				backupMsg.startsWith("✅") ? (0, react.createElement)("p", { className: "imqb-note" }, "备份在 Bot/备份/ 下（可直接拷走）。恢复：停插件后把 zip 里的 用户数据/ 与 人格/ 覆盖回 Bot 对应目录，再重启。") : null,
				snapshot.status === null ? (0, react.createElement)("p", { className: "imqb-note" }, snapshot.loading ? "读取中…" : "尚未读取") : (0, react.createElement)(react.Fragment, null,
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "机器人"),
					kvRows([
						["账号", bind.state?.phase === "bound" ? (bind.state.appId ? "已绑定 · " + bind.state.appId : "已绑定") : "未绑定", bind.state?.phase === "bound" ? "ok" : "off"],
						["连接", connState, connState === "在线" ? "ok" : connState === "未绑定" ? "off" : "warn"],
						["版本", status.version ? ("运行 v" + status.version.running + (status.version.disk && status.version.disk !== status.version.running ? "（插件包 v" + status.version.disk + "，重启 DSH 生效）" : "")) : "v" + PLUGIN_VERSION, status.version && status.version.needsRestart ? "warn" : "ok"],
						["工作区", status.workspace || "—"],
						["数据根", status.dataRoot || "—"],
						["数据类别", String(status.kinds ?? 0) + " 类"],
						["模块", String(status.modules ?? 0) + " 个" + (status.moduleErrors ? "（" + status.moduleErrors + " 失败）" : ""), status.moduleErrors ? "fail" : "ok"],
						["定时任务", String(status.tasks ?? 0) + " 个"],
						["模型", (status.currentModel && (status.currentModel.provider || status.currentModel.model)) ? ((status.currentModel.provider ? status.currentModel.provider + " / " : "") + (status.currentModel.model || "未指定")) : "跟随 DSH 默认"],
						["预设", (status.currentModel && status.currentModel.preset) ? status.currentModel.preset : "跟随 DSH 默认"],
						["人格", status.persona?.ok ? ((status.persona.name ? status.persona.name + " · " : "") + "已加载 " + status.persona.chars + " 字" + (status.persona.cards ? "（" + status.persona.cards + " 张卡）" : "")) : (status.persona?.error ? "读取失败：" + status.persona.error : "未加载"), status.persona?.ok ? "ok" : "fail"]
					]),
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "自检"),
					kvRows([
						["数据根", selfTest ? (selfTest.dataRootExists ? "存在" : "缺失") : "未检查", selfTest ? (selfTest.dataRootExists ? "ok" : "fail") : "off"],
						["数据目录", selfTest ? (Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0 ? "缺 " + selfTest.kindsMissing.join(" / ") : "齐全（" + String(selfTest.kinds ?? 0) + " 类）") : "未检查", selfTest ? ((Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0) ? "fail" : "ok") : "off"],
						["路径一致性", pathCheck ? (pathCheck.ok ? "一致" : "不一致：" + [...(pathCheck.missing || []), ...(pathCheck.doubleBot ? ["出现 Bot/Bot 目录"] : [])].join(" / ")) : "未检查", pathCheck ? (pathCheck.ok ? "ok" : "fail") : "off"],
						["双重 Bot 目录", selfTest ? (selfTest.doubleBotDir ? "存在（异常）" : "不存在") : "未检查", selfTest ? (selfTest.doubleBotDir ? "fail" : "ok") : "off"],
						["会话标题服务", selfTest?.titleService ? (selfTest.titleService.ok ? "可用" : "不可用（" + String(selfTest.titleService.reason || "未知") + "）") : "未检查", selfTest?.titleService ? (selfTest.titleService.ok ? "ok" : "warn") : "off"]
					]),
					selfTest && ((Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0) || (pathCheck && pathCheck.ok === false)) ? (0, react.createElement)("div", { className: "imqb-note" },
						(0, react.createElement)("span", null, "有缺失目录，可直接补全："),
						(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => goTo("manage", "paths") }, "去路径页补全")) : null));

			// ── 模块 ──
			const modList = Array.isArray(snapshot.modules) ? snapshot.modules : [];
			const stateBadge = (m) => {
				if (m.status === "error") return { cls: "imqb-badge--fail", text: "加载失败" };
				if (m.pending) return { cls: "imqb-badge--warn", text: "待重启" };
				if (m.enabled) return { cls: "imqb-badge--ok", text: "运行中" };
				return { cls: "imqb-badge--off", text: "已停用" };
			};

			/** 单个模块卡（内置分组和自装分组共用） */
			const renderModuleCard = (m) => {
				const b = stateBadge(m);
				const busy = toggling === m.id;
				return h("li", { key: m.id, className: "imqb-row imqb-row--mod" },
					h("div", { className: "imqb-mod-icon" }, String(m.name || m.id || "?").slice(0, 1)),
					h("div", { className: "imqb-row-main" },
						h("div", { className: "imqb-row-head" },
							h("span", { className: "imqb-row-name" }, m.name || m.id),
							h("span", { className: "imqb-row-id" }, m.id),
							m.version ? h("span", { className: "imqb-row-id" }, "v" + m.version) : null),
						m.description ? h("div", { className: "imqb-row-meta" }, m.description) : null,
						h("div", { className: "imqb-mod-foot" },
							m.author ? h("span", null, "by " + m.author) : null,
							m.apiVersion ? h("span", null, "API " + m.apiVersion) : null,
							m.error ? h("span", { className: "imqb-mod-err" }, m.error) : null)),
					h("div", { className: "imqb-row-actions imqb-mod-actions" },
						h("span", { className: "imqb-badge " + b.cls + " imqb-mod-state" }, b.text),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline", size: "sm", disabled: busy,
							onClick: () => { void hotAction("mount", m.id); },
						}, busy ? "…" : "挂载"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline", size: "sm", disabled: busy,
							onClick: () => { void hotAction("unmount", m.id); },
						}, "卸载"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline", size: "sm", disabled: busy,
							onClick: () => { void hotAction("reload", m.id); },
						}, "重载"),
						m.config && Array.isArray(m.config.fields) && m.config.fields.length > 0
							? h(_deepseek_ai_dsh_client_ui_primitives.Button, {
								variant: "outline", size: "sm",
								onClick: () => { void openModuleConfig(m); },
							}, "配置")
							: null,
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "ghost", size: "sm",
							onClick: () => { void openDetail(m.id); },
						}, "详情"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "ghost", size: "sm", className: "imqb-danger",
							onClick: () => { setConfirmRemove(m.id); },
						}, "移除")));
			};

			/* 内置 / 自装 分成两组；内置再按功能归类（记忆/叙事/玩法/其他），
			   36 个平铺太长，按类别折叠更易找。 */
			const builtinMods = modList.filter((m) => m.builtin !== false);
			const customMods = modList.filter((m) => m.builtin === false);
			const builtinErrors = builtinMods.filter((m) => m.status === "error").length;
			const builtinOff = builtinMods.filter((m) => !m.enabled).length;
			const catOf = (m) => {
				const id = String(m.id || "");
				if (id.startsWith("mem-")) return "记忆";
				if (id.startsWith("nar-")) return "叙事与状态";
				if (id.startsWith("play-")) return "玩法";
				if (id.startsWith("misc-")) return "杂项";
				return "其他";
			};
			const builtinCats = ["记忆", "叙事与状态", "玩法", "杂项", "其他"]
				.map((name) => ({ name, list: builtinMods.filter((m) => catOf(m) === name) }))
				.filter((g) => g.list.length > 0);

			const customSection = h("div", { className: "imqb-mod-group", key: "custom" },
				h("div", { className: "imqb-mod-group-head" },
					h("span", { className: "imqb-mod-group-title" }, "自装模块"),
					h("span", { className: "imqb-count" }, String(customMods.length))),
				customMods.length === 0
					? h("p", { className: "imqb-mgmt-empty" }, "还没有自装模块。点右上角「＋ 从本地安装」选一个 .zip。")
					: h("ul", { className: "imqb-list" }, customMods.map(renderModuleCard)));

			const builtinSection = h("details", {
				key: "builtin",
				className: "imqb-mod-group imqb-mod-group--fold",
				open: builtinOpen || undefined,
				onToggle: (ev) => { setBuiltinOpen(!!ev.currentTarget.open); },
			},
				h("summary", { className: "imqb-mod-group-head" },
					h("span", { className: "imqb-mod-group-title" }, "内置模块"),
					h("span", { className: "imqb-count" }, String(builtinMods.length)),
					builtinErrors > 0 ? h("span", { className: "imqb-badge imqb-badge--fail" }, builtinErrors + " 失败") : null,
					builtinOff > 0 ? h("span", { className: "imqb-badge imqb-badge--off" }, builtinOff + " 停用") : null),
				h("div", { className: "imqb-mod-cats" },
					builtinCats.map((g) => h("details", {
						key: g.name,
						className: "imqb-mod-group imqb-mod-group--fold imqb-mod-cat",
						open: g.name === "记忆" || g.name === "叙事与状态" ? undefined : undefined,
					},
						h("summary", { className: "imqb-mod-group-head" },
							h("span", { className: "imqb-mod-group-title" }, g.name),
							h("span", { className: "imqb-count" }, String(g.list.length))),
						h("ul", { className: "imqb-list" }, g.list.map(renderModuleCard))))));

			const modulesPane = h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "模块"),
					h("span", { className: "imqb-count" }, modList.filter((m) => m.enabled).length + " / " + modList.length + " 运行中"),
					h("div", { className: "imqb-pane-actions" },
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "primary", size: "sm",
							onClick: () => { resetInstall(); setInstallOpen(true); },
						}, "＋ 从本地安装"),
						status.reload && status.reload.enabled ? h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline", size: "sm", disabled: reloadBusy,
							title: "dev-only：重建模块注册表（generation 当前 " + String(status.reload.generation || 0) + "）",
							onClick: () => { void devSoftReload(); },
						}, reloadBusy ? "重载中…" : "软重载") : null,
						h(_deepseek_ai_dsh_client_ui_primitives.Button, {
							variant: "outline", size: "sm", disabled: snapshot.loading,
							onClick: () => { void snapshot.reload(); },
						}, snapshot.loading ? "刷新中…" : "刷新"))),
				h("p", { className: "imqb-note" }, "目录：" + (status.moduleRoot || "Bot/modules") + "　·　挂载/卸载/重载立即生效；移除会移到归档，可恢复"),
				moduleMsg ? h("p", { className: "imqb-mgmt-msg" }, moduleMsg) : null,
				modList.length === 0
					? h("p", { className: "imqb-mgmt-empty" }, "还没有模块。点右上角「从本地安装」选一个 .zip。")
					: h("div", { className: "imqb-mod-groups" }, customSection, builtinSection));

			/* ── 安装弹窗 ── */
			const installPreviewRows = [];
			if (installPrev && installPrev.ok !== false) {
				const kv = (k, v) => h("div", { className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, k),
					h("span", { className: "imqb-kv-value" }, v));
				installPreviewRows.push(kv("模块 id", installPrev.id || "—"));
				installPreviewRows.push(kv("名称", installPrev.prop?.name || "—"));
				installPreviewRows.push(kv("版本", installPrev.prop?.version || "—"));
				installPreviewRows.push(kv("作者", installPrev.prop?.author || "—"));
				installPreviewRows.push(kv("大小", Math.round((installPrev.bytes || 0) / 1024) + " KB / " + (installPrev.files || 0) + " 个文件"));
			}
			/** 安装失败原因 → 用户能照做的提示（原样保留技术原因在括号里） */
			const installErrHint = (raw) => {
				const t = String(raw || "");
				if (/zip 条目含 \.\. 或 \. 段|不许用绝对路径|zip 条目不许用绝对路径/.test(t)) {
					return "这个 zip 里有非法路径（../ 或绝对路径），已拒绝安装。请用系统压缩工具正常打包，不要把文件塞到父目录。\n技术原因：" + t;
				}
				if (/找不到 module.prop/.test(t)) {
					return "zip 根目录（或唯一一层文件夹）里没有 module.prop。请把 module.prop 和 index.mjs 放在 zip 顶层，或包一层文件夹。\n技术原因：" + t;
				}
				if (/缺少 index\.mjs/.test(t)) {
					return "zip 里有 module.prop 但缺 index.mjs（模块入口）。\n技术原因：" + t;
				}
				if (/zip 太大/.test(t)) {
					return "zip 超过 8MB 上限。模块代码通常只有几十 KB —— 检查是不是把 node_modules 或素材打进去了。\n技术原因：" + t;
				}
				if (/不支持加密 zip/.test(t)) {
					return "不支持加密/带密码的 zip，请重新打包为普通 zip。\n技术原因：" + t;
				}
				if (/解压失败|不是合法的 zip|CRC/.test(t)) {
					return "zip 解包失败（文件可能损坏或不是标准 zip）。\n技术原因：" + t;
				}
				if (/是内置模块，不能用 zip 覆盖/.test(t)) {
					return "内置模块随插件版本更新，不能用 zip 覆盖。\n技术原因：" + t;
				}
				return t;
			};
			const installBody = [];
			installBody.push(h("label", { key: "pick", className: "imqb-file" },
				h("input", {
					type: "file", accept: ".zip,application/zip",
					style: { display: "none" },
					onChange: (ev) => { void pickZip(ev); },
				}),
				h("span", { className: "imqb-file-btn" }, installFile ? "重新选择" : "选择 .zip 文件")));
			if (installFile) {
				installBody.push(h("div", { key: "meta", className: "imqb-file-meta" },
					h("span", { className: "imqb-mono-name" }, installFile.name),
					h("span", { className: "imqb-row-id" }, (installFile.size / 1024).toFixed(1) + " KB")));
			}
			// 常驻格式说明：安装失败最常见的原因是 zip 结构不对，先把要求写清楚。
			if (!installPrev || !installPrev.token) {
				installBody.push(h("div", { key: "fmt", className: "imqb-install-help" },
					h("p", { className: "imqb-note" }, "zip 结构（二选一）："),
					h("pre", { className: "imqb-install-tree" }, "模块.zip\n├─ module.prop\n├─ index.mjs\n└─ lib/…（可选）"),
					h("p", { className: "imqb-note" }, "或整包多包一层文件夹（module.prop 在唯一子目录里）。"),
					h("p", { className: "imqb-note" }, "整包上限 8MB；不支持加密 zip；解包在插件内完成，不依赖系统 unzip。")));
			}
			if (installErr) {
				installBody.push(h("p", { key: "err", className: "imqb-install-err" }, "❌ " + installErrHint(installErr)));
			}
			if (installPreviewRows.length > 0) {
				installBody.push(h("div", { key: "prev", className: "imqb-install-preview" },
					h("div", { className: "imqb-kv" }, installPreviewRows),
					installPrev.prop?.description ? h("p", { className: "imqb-note" }, installPrev.prop.description) : null,
					installPrev.existingBuiltin
						? h("p", { className: "imqb-install-warn" }, "⛔ 这个 id 是内置模块（随插件版本更新），不能用 zip 覆盖 —— 安装按钮已禁用。")
						: installPrev.existing ? h("p", { className: "imqb-install-warn" }, "⚠️ 同名模块已存在，安装会先备份旧版再覆盖") : null));
			}
			const warned = (installPrev && installPrev.warnings) || [];
			if (warned.length > 0) {
				installBody.push(h("ul", { key: "warn", className: "imqb-install-warns" },
					warned.map((w, i) => h("li", { key: String(i) }, "⚠️ " + w))));
			}
			const installModal = installOpen ? h(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				className: "imqb-installModal",
				title: "安装模块",
				closeLabel: "关闭",
				description: "选一个 .zip。zip 根目录要有 module.prop 和 index.mjs（也兼容被一层文件夹包裹）。安装前会先校验，不合格不会落盘。",
				onClose: () => { if (!installBusy) cancelInstall(); },
				footer: h("div", { className: "imqb-row" },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost", size: "sm", disabled: installBusy,
						onClick: cancelInstall,
					}, "取消"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm",
						disabled: installBusy || !installPrev || !installPrev.token || installPrev.existingBuiltin === true,
						onClick: () => { void doInstall(); },
					}, installBusy ? "处理中…" : installPrev && installPrev.existingBuiltin ? "内置模块不可覆盖" : installPrev && installPrev.existing ? "覆盖安装" : "安装")),
			}, h("div", { className: "imqb-install" }, installBody)) : null;

			/* ── 详情弹窗 ── */
			const detailRows = [];
			const detailFiles = [];
			if (detailOf) {
				const kv = (k, v) => h("div", { className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, k),
					h("span", { className: "imqb-kv-value" }, v));
				detailRows.push(kv("id", detailOf.id || "—"));
				detailRows.push(kv("版本", detailOf.prop?.version || "—"));
				detailRows.push(kv("作者", detailOf.prop?.author || "—"));
				detailRows.push(kv("体积", Math.round((detailOf.bytes || 0) / 1024) + " KB / " + (detailOf.files || []).length + " 个文件"));
				detailRows.push(kv("目录", detailOf.dir || "—"));
				for (const f of (detailOf.files || [])) {
					detailFiles.push(h("div", { key: f.path, className: "imqb-detail-file" },
						h("span", { className: "imqb-mono-name" }, f.path),
						h("span", { className: "imqb-row-id" }, Math.round((f.size || 0) / 1024) + " KB")));
				}
			}
			const detailModal = detailOf ? h(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				className: "imqb-installModal",
				title: "模块详情 · " + (detailOf.prop?.name || detailOf.id || ""),
				closeLabel: "关闭",
				onClose: () => setDetailOf(null),
			}, h("div", { className: "imqb-install" },
				h("div", { className: "imqb-kv" }, detailRows),
				detailOf.prop?.description ? h("p", { className: "imqb-note" }, detailOf.prop.description) : null,
				h("div", { className: "imqb-detail-files" }, detailFiles))) : null;

			/* ── 模块配置弹窗（声明式字段自动渲染）── */
			const modCfgBody = [];
			if (modCfg) {
				for (const f of (modCfg.fields || [])) {
					const value = modCfg.draft[f.key] !== undefined ? modCfg.draft[f.key] : f.default;
					let control = null;
					if (f.type === "boolean") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
							label: f.label,
							checked: value === true,
							disabled: modCfgSaving,
							onChange: (v) => setModCfgValue(f.key, v === true),
						});
					} else if (f.type === "enum") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, {
							id: "imqb-modcfg-" + modCfg.id + "-" + f.key,
							value,
							options: (f.options || []).map((o) => ({ label: o.label, value: o.value })),
							label: f.label,
							disabled: modCfgSaving,
							onChange: (v) => setModCfgValue(f.key, v),
						});
					} else if (f.type === "number") {
						control = h(_deepseek_ai_dsh_client_ui_primitives.Input, {
							id: "imqb-modcfg-" + modCfg.id + "-" + f.key,
							className: "imqb-cfg-input",
							value: String(value),
							disabled: modCfgSaving,
							onChange: (ev) => {
								const n = Number(String(ev.currentTarget.value).trim());
								if (Number.isInteger(n) && (f.min === undefined || n >= f.min) && (f.max === undefined || n <= f.max)) setModCfgValue(f.key, n);
							},
						});
					} else {
						control = h(_deepseek_ai_dsh_client_ui_primitives.Input, {
							id: "imqb-modcfg-" + modCfg.id + "-" + f.key,
							className: "imqb-cfg-input",
							value: String(value ?? ""),
							disabled: modCfgSaving,
							onChange: (ev) => setModCfgValue(f.key, String(ev.currentTarget.value)),
						});
					}
					modCfgBody.push(h("div", { className: "imqb-cfg-field", key: f.key },
						h("div", { className: "imqb-cfg-head" },
							h("span", { className: "imqb-cfg-label" }, f.label + (f.unit ? "（" + f.unit + "）" : "")),
							control),
						f.help ? h("p", { className: "imqb-cfg-hint" }, f.help) : null));
				}
			}
			const modCfgDirty = !!modCfg && (modCfg.fields || []).some((f) => JSON.stringify(modCfg.draft[f.key]) !== JSON.stringify(modCfg.values[f.key]));
			const modCfgModal = modCfg ? h(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				className: "imqb-installModal",
				title: "模块配置 · " + (modCfg.title || modCfg.id || ""),
				closeLabel: "关闭",
				description: "配置存在 用户数据/config/modules/" + modCfg.id + ".json，改完下一条命令/工具立即生效（不用重启）。",
				onClose: () => { if (!modCfgSaving) setModCfg(null); },
				footer: h("div", { className: "imqb-row" },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost", size: "sm", disabled: modCfgSaving,
						onClick: () => setModCfg(null),
					}, "取消"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm", disabled: modCfgSaving || !modCfgDirty,
						onClick: () => { void saveModuleConfig(); },
					}, modCfgSaving ? "保存中…" : (modCfgDirty ? "保存*" : "保存"))),
			}, h("div", { className: "imqb-install" },
				modCfgMsg ? h("p", { className: "imqb-mgmt-msg" }, modCfgMsg) : null,
				modCfgErr ? h("p", { className: "imqb-note imqb-note--error" }, modCfgErr) : null,
				modCfgBody)) : null;

			/* ── 移除确认弹窗 ── */
			const removeModal = confirmRemove ? h(_deepseek_ai_dsh_client_ui_primitives.Modal, {
				open: true,
				className: "imqb-installModal",
				title: "移除模块",
				closeLabel: "取消",
				description: "移除「" + confirmRemove + "」？模块目录会移到 Bot/用户数据/archive/modules/，可以恢复。此操作会先卸载模块，命令和工具立即失效。",
				onClose: () => setConfirmRemove(""),
				footer: h("div", { className: "imqb-row" },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "ghost", size: "sm",
						onClick: () => setConfirmRemove(""),
					}, "取消"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "primary", size: "sm", className: "imqb-danger-fill",
						onClick: () => { void doRemove(confirmRemove); },
					}, "确认移除")),
			}, h("p", { className: "imqb-note" }, "内置模块（module.prop 里 builtin=true）会被后端拒绝移除。")) : null;

			// ── 玩法 ──
			// 每一项点一下就复制命令（手机端不用手打斜杠）；分组标签让「每天能玩什么」一眼看清。
			const PLAY_ITEMS = [
				["/签到", "每日领积分，连签有加成", "每日"],
				["/抽签", "每日一签，看吉凶", "每日"],
				["/猜拳", "石头剪刀布，赢 +2", "对战"],
				["/掷骰", "2d6 / d20 / 3d10+2", "对战"],
				["/结缘", "群内抽一位，看缘分", "每日"],
				["/抽卡", "花 30 积分抽一次", "随机"],
				["/红包", "发拼手气红包，/抢 抢红包", "随机"],
				["/宝箱", "每天开一次，随机领积分", "每日"],
				["/赠送", "把积分送给群友（/赠送 昵称 分数）", "账户"],
				["/猜数字", "猜 1-100，7 次机会，猜中发积分", "互动"],
				["/积分", "看余额和今日收益", "账户"],
				["/排行榜", "本群积分排行", "账户"],
				["/日历", "农历 / 干支 / 节气", "工具"],
				["/玩法", "一张卡片列出全部玩法", "工具"],
			];
			const playPane = (0, react.createElement)("div", { className: "imqb-stack" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "玩法"),
					(0, react.createElement)("span", { className: "imqb-count" }, PLAY_ITEMS.length + " 个"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm",
						onClick: () => { void copyPlayCmd(PLAY_ITEMS.map((x) => x[0]).join(" ")); },
					}, "复制全部")),
				(0, react.createElement)("p", { className: "imqb-pane-desc" },
					"在群里发这些命令就能玩。点任意一项复制命令，回群粘贴即可；积分全玩法共用同一本账。"),
				playMsg ? (0, react.createElement)("p", { className: "imqb-mgmt-msg" }, playMsg) : null,
				(0, react.createElement)("div", { className: "imqb-play" },
					PLAY_ITEMS.map(([cmd, desc, tag]) => (0, react.createElement)("button", {
						key: cmd, type: "button",
						className: "imqb-play-item" + (playCopied === cmd ? " imqb-play-item--copied" : ""),
						title: "点击复制 " + cmd,
						onClick: () => { void copyPlayCmd(cmd); },
					},
						(0, react.createElement)("span", { className: "imqb-play-top" },
							(0, react.createElement)("code", { className: "imqb-play-cmd" }, cmd),
							(0, react.createElement)("span", { className: "imqb-play-tag" }, tag)),
						(0, react.createElement)("span", { className: "imqb-play-desc" }, desc),
						(0, react.createElement)("span", { className: "imqb-play-copy" }, playCopied === cmd ? "已复制 ✓" : "点击复制")))));

			/* ── 方案 B：5 域外壳 ── */
			const currentDomain = SECTIONS.find((x) => x[0] === section) || ["", section];
			const currentPages = SUBTABS[section] || [];
			const currentPageLabel = (currentPages.find(([id]) => id === tab) || ["", tab])[1];
			const enabledPlatforms = platformItems.filter((x) => x && x.enabled);
			const isOnline = bind.state?.phase === "bound" && bind.state.connection?.state === "connected";
			const connLabel = bind.state?.phase !== "bound"
				? "未绑定"
				: isOnline ? ("在线" + (enabledPlatforms.length ? " · " + enabledPlatforms.length + " 平台" : "")) : "已绑定 · 连接中";
			const dotClass = isOnline ? " bpx-dot--on" : bind.state?.phase === "bound" ? " bpx-dot--wait" : "";
			const rail = h("aside", { className: "bpx-rail", "aria-label": "面板导航" },
				DOMAINS.map(([id, label, desc]) => h("div", { key: id, className: "bpx-railGroup" },
					h("button", {
						type: "button", className: "bpx-railDomain" + (section === id ? " bpx-railDomain--active" : ""),
						"aria-current": section === id ? "page" : undefined,
						onClick: () => switchSection(id),
					}, h("span", null, label), h("span", { className: "bpx-railDesc" }, desc)),
					section === id ? h("div", { className: "bpx-railPages" }, currentPages.map(([pid, plabel]) => h("button", {
						key: pid, type: "button",
						className: "bpx-railPage" + (tab === pid ? " bpx-railPage--active" : ""),
						"aria-current": tab === pid ? "page" : undefined,
						onClick: () => setTab(pid),
					}, plabel))) : null)));
			const pageChips = h("div", { className: "bpx-pageChips", "aria-label": "页签" },
				currentPages.map(([pid, plabel]) => h("button", {
					key: pid, type: "button",
					className: "bpx-pageChip" + (tab === pid ? " bpx-pageChip--active" : ""),
					"aria-current": tab === pid ? "page" : undefined,
					onClick: () => setTab(pid),
				}, plabel)));
			/** 设置索引「所在页」：统一回到设置中心（不再跳到过时的分组页） */
			const openConfigGroup = () => { setSection("dialog"); setTab("settings-center"); };
			const bottomBar = h("nav", { className: "bpx-bottom", "aria-label": "一级导航" },
				DOMAINS.map(([id, label]) => h("button", {
					key: id, type: "button",
					className: "bpx-bottomBtn" + (section === id ? " bpx-bottomBtn--active" : ""),
					"aria-current": section === id ? "page" : undefined,
					onClick: () => switchSection(id),
				}, label)));
			const topbar = h("header", { className: "bpx-topbar" },
				h("div", { className: "bpx-brandMark", "aria-hidden": true }, "B"),
				h("div", { className: "bpx-brandText" },
					h("span", { className: "bpx-brandName" }, "BnnBot"),
					h("span", { className: "bpx-brandPath" }, currentDomain[1] + " / " + currentPageLabel)),
				h("div", { className: "bpx-topSpacer" }),
				h("span", { className: "bpx-statusPill" }, h("span", { className: "bpx-dot" + dotClass }), connLabel),
				h("button", { type: "button", className: "bpx-topBtn", onClick: () => { setSection("dialog"); setTab("settings-center"); } }, "搜索设置"),
				h("button", { type: "button", className: "imqb-guideLink bpx-topBtn", onClick: () => setGuideOpen(true) }, "使用引导"));
			const unboundBanner = bind.state?.phase === "bound" ? null : h("div", { className: "bpx-banner imqb-notice imqb-notice--warn" },
				h("span", { className: "bpx-bannerText" }, "还没绑定 QQ 机器人。先到「接入 / QQ 官方」扫码或填凭据，模块与命令才会开始工作。"),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => goTo("platform", "qq") }, "去绑定"));
			return (0, react.createElement)("div", { className: "imqb-console bpx-console", "data-bnn-panel": true },
				topbar,
				h("div", { className: "bpx-shell" }, rail,
					h("main", { className: "bpx-main" },
						pageChips, unboundBanner, subTabBar,
						h("div", { className: "imqb-panes" },
							h("div", { className: paneWrapClass("platform-hub"), style: { display: tab === "platform-hub" ? "" : "none" } },
								tab === "platform-hub" ? h(BnnPlatformHub, { status: snapshot.status, onRefresh: () => { void snapshot.reload(); }, onOpen: (pid) => goTo("connect", pid) }) : null),
							h("div", { className: paneWrapClass("status"), style: { display: tab === "status" ? "" : "none" } }, tab === "status" ? overviewPane : null),
							...["qq", "onebot11", "telegram", "satori"].map((pid) => h("div", {
								key: "platform-" + pid, className: paneWrapClass(pid), style: { display: tab === pid ? "" : "none" },
							}, seen(pid) ? h(BnnPlatformSection, { id: pid, label: PLATFORM_TAB_LABEL[pid] || pid, subtab: platformTab, official: pid === "qq" ? official : null }) : null)),
							h("div", { className: paneWrapClass("config"), style: { display: CONFIG_CATEGORY_IDS.includes(tab) ? "" : "none" } },
								CONFIG_CATEGORY_IDS.includes(tab) ? h(BnnSettingsIndex, {
									key: "cfg-" + tab,
									fixedGroup: tab,
									pageTitle: CONFIG_CATEGORY_LABEL[tab] || "配置",
									pageDesc: CONFIG_CATEGORY_DESC[tab] || "",
								}) : null),
							h("div", { className: paneWrapClass("owners"), style: { display: tab === "owners" ? "" : "none" } },
								seen("owners") ? h(BnnOwnerSection) : null),
							h("div", { className: paneWrapClass("rules"), style: { display: tab === "rules" ? "" : "none" } },
								seen("rules") ? h(BnnRulesSection) : null),
							h("div", { className: paneWrapClass("modules"), style: { display: tab === "modules" ? "" : "none" } }, seen("modules") ? modulesPane : null),
							h("div", { className: paneWrapClass("features"), style: { display: tab === "features" ? "" : "none" } }, seen("features") ? h(BnnFeaturesSection) : null),
							h("div", { className: paneWrapClass("tools"), style: { display: tab === "tools" ? "" : "none" } }, seen("tools") ? h(BnnToolsSection) : null),
							h("div", { className: paneWrapClass("paths"), style: { display: tab === "paths" ? "" : "none" } }, seen("paths") ? h(BnnPathsSection) : null),
							h("div", { className: paneWrapClass("persona"), style: { display: tab === "persona" ? "" : "none" } },
								seen("persona") ? h(BnnPersonaSection) : null),
							h("div", { className: paneWrapClass("play"), style: { display: tab === "play" ? "" : "none" } }, seen("play") ? playPane : null),
							h("div", { className: paneWrapClass("tasks"), style: { display: tab === "tasks" ? "" : "none" } },
								seen("tasks") ? h(BnnTasksSection) : null),
							h("div", { className: paneWrapClass("knowledge"), style: { display: tab === "knowledge" ? "" : "none" } },
								seen("knowledge") ? h(BnnKnowledgeSection) : null),
							h("div", { className: paneWrapClass("memory"), style: { display: tab === "memory" ? "" : "none" } },
								seen("memory") ? h(BnnDataSection, { snapshot }) : null),
							h("div", { className: paneWrapClass("logs"), style: { display: tab === "logs" || tab === "runtime" ? "" : "none" } },
								seen("logs") || seen("runtime") ? h(BnnLogsSection) : null),
							h("div", { className: paneWrapClass("settings-center"), style: { display: tab === "settings-center" ? "" : "none" } },
								seen("settings-center") ? h(BnnSettingsIndex, { onOpenGroup: openConfigGroup }) : null)),
						ConfigSaveBar, guideOpen ? h(OnboardingGuide, { onClose: closeGuide }) : null,
						installModal, detailModal, modCfgModal, removeModal, h(BnnToastHost))),
				bottomBar);
		}
		//#endregion
		//#region src/client/seats.ts
		/** 侧栏 Tab 类型（ui-sidebar-right 契约的局部投影） */
		const TAB_KIND = "qqbot-bind";
		/** 席位注册 key（Tab 类型 id，席位按其分发；只需全局唯一，与包名解耦） */
		const TAB_ID = "im-qqbot/bind";
		/** 本插件包名（插件详情页按其匹配来源包，只在对应详情页渲染操作按钮） */
		const PACKAGE_NAME = "dsh-bnnqqbot";
		/** 主面板 id（layout.selectPanel 导航目标；keyed main 席位按其分发） */
		const IM_MAIN_PANEL_ID = "bnnqqbot";
		/** 记忆管理面板 id（独立面板，不占用主面板） */
		const IM_MEMORY_PANEL_ID = "bnnqqbot-memory";
		/**
		* 装配全部席位。幂等性由调用方保证（apply 每次调用恰好一次）。
		*
		* @param ctx - 插件上下文（slots / sidebarRightTabs 已由 inject 声明在场）
		* @param dispose - 席位清理链（layout 子 fiber 自清理，不入链）
		*/
		function wireSeats(ctx, dispose) {
			const { slots } = ctx;
			const { sidebarRightTabs: tabs } = ctx;
			dispose.add(slots.inject("settings.section", () => slots.register({
				name: "settings.section",
				id: "qqbot",
				order: 7,
				label: "BnnBot"
			}, QQBotView)));
			dispose.add(trySeat(() => slots.inject("settings.section.icon", () => slots.register({
				name: "settings.section.icon",
				id: "qqbot"
			}, QqBotSidebarIcon))));
			dispose.add(tabs.register({
				id: TAB_ID,
				kind: TAB_KIND,
				title: () => "BnnBot",
				guide: [{
					id: "bind",
					order: 90,
					title: () => "BnnBot",
					description: () => "扫码或手动填写，绑定 QQ 机器人",
					icon: BindGuideIcon
				}]
			}));
			dispose.add(slots.inject("sidebar.right.pane.tab", () => slots.register({
				name: "sidebar.right.pane.tab",
				key: TAB_ID
			}, BindPanelBody)));
			ctx.inject(["layout"], (pageCtx) => {
				const pageSlots = pageCtx.slots;
				const layout = hostLayout(pageCtx);
				const stopMain = pageSlots.inject("main", () => pageSlots.register({
					name: "main",
					key: IM_MAIN_PANEL_ID
				}, QQBotPage));
				const stopActions = pageSlots.inject("plugins.detail.actions", () => pageSlots.register({
					name: "plugins.detail.actions",
					id: "im-qqbot-open",
					order: 20,
					inject: () => ({
						packageName: PACKAGE_NAME,
						onOpen: () => layout.selectPanel(IM_MAIN_PANEL_ID)
					})
				}, OpenQqBotAction));
				const stopSidebar = pageSlots.inject("sidebar.panellist", () => pageSlots.register({
					name: "sidebar.panellist",
					id: IM_MAIN_PANEL_ID,
					order: 10,
					label: "BnnBot"
				}, QqBotSidebarIcon));
				// 记忆已并入主面板的「记忆」分区 —— 不再单独注册面板，
				// 保证「一个入口」：侧栏只有「QQ 机器人」一项。
				return () => {
					stopActions();
					stopSidebar();
					stopMain();
				};
			});
		}
		//#endregion
		//#region src/client/index.ts
		const name = "im-qqbot-client";
		const inject = [
			"slots",
			"sidebarRightTabs",
			"connection"
		];
		function apply(ctx) {
			setClientConnection(ctx.connection);
			const dispose = chain();
			ctx.effect(() => {
				const retainStyles = installBindPanelStyles();
				wireSeats(ctx, dispose);
				return () => {
					retainStyles();
					dispose.run();
				};
			}, "im-qqbot-client.seats");
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map
