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
				body: "「对话 › 全部设置」集中了 10 组配置（权限与访问 / 对话与回复 / 会话与运行 / 模型与提示词 / 媒体与文件 / 平台与接入 / 数据与存储 / 知识记忆 / 日志与诊断 / 系统与维护）：按中文名称搜索、直接修改，改完点「保存」，插件自动重载。",
				hint: "进阶项与危险项直接显示并标注（危险项保存前会二次确认）；「撤销修改」可一键回滚。",
			},
			{
				title: "谁能用、谁是主人",
				body: "「访问与权限」决定私聊/群聊/命令的开放范围与白名单；「主人」页维护主人名单（配对码或手动 OpenID），主人可用禁言、撤回、审批等管理能力。",
				hint: "默认仅回 @ / 叫名字 / 引用机器人的消息，之后可在「对话 › 回复与分条」放宽。",
			},
			{
				title: "功能与模块",
				body: "「内容」域里：人格切换角色卡、记忆浏览/编辑数据、玩法速查常用命令、任务手动跑定时任务。内置模块已固化在插件里，按「功能」页逐个开关；模块页只管理自装模块。",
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
		 * 对话域只保留「访问与权限」+「全部设置（含 10 组）」；不把各组拆成单独二级页签。
		 */
		const CONFIG_CATEGORIES = [
			["access", "权限与访问", "谁能用：私聊/群聊开放范围、白名单、斜杠命令权限、主人识别、工具权限。"],
			["chat", "对话与回复", "怎么回：回复判定、@ 与引用、分条与发送节奏、追问窗口、新人欢迎。"],
			["session", "会话与运行", "会话生命周期：消息处理方式、超时、队列、历史缓存、上下文注入与主动推送。"],
			["model", "模型与提示词", "用哪个脑子：模型提供方、模型、Agent 预设、思考强度与补充提示词。"],
			["media", "媒体与文件", "看图与发文件：图片视频下载、视觉模型、发送目录白名单与最近媒体回看。"],
			["platform", "平台与接入", "平台超时、重连与探测端口；凭据在各平台页填写。"],
			["data", "数据与存储", "备份上限、数据目录、工作目录、入站去重与离线队列。"],
			["knowledge", "知识记忆", "共享知识库与资料自动扫描（QQ 端 /知识 与面板共用）。"],
			["logs", "日志与诊断", "结构化日志、诊断日志轮转与调试开关。"],
			["system", "系统与维护", "模块系统：启用、默认启用与自动安装。"],
		];;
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
			let snap = { visible: true, dirty: false, busy: false, message: "", canRetry: false };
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
		/** 全局保存栏：固定在面板底部，切任何页签都不消失；上方带「重载 UI 及插件」。 */
		function ConfigSaveBar({ currentLabel = "", showBar = true } = {}) {
			const snap = react.useSyncExternalStore(CONFIG_SAVE_BAR.subscribe, CONFIG_SAVE_BAR.get, CONFIG_SAVE_BAR.get);
			const h = react.createElement;
			const [bottomCollapsed, setBottomCollapsed] = useBottomCollapsed();
			const [reloadBusy, setReloadBusy] = react.useState(false);
			const reloadPluginUi = async () => {
				if (reloadBusy) return;
				setReloadBusy(true);
				try { await reloadPluginAndRefresh("✅ 插件已重载，界面已刷新", "❌ 重载失败：插件未返回"); }
				finally { setReloadBusy(false); }
			};
			if (bottomCollapsed) {
				return h("button", {
					type: "button", className: "bpx-collapsedPill", title: "展开底部导航与保存栏",
					"aria-label": "展开底部导航与保存栏", "aria-expanded": false,
					onClick: () => setBottomCollapsed(false),
				},
					h("span", { className: "bpx-collapsedCaret", "aria-hidden": true }, "⌃"),
					h("span", { className: "bpx-collapsedLabel" }, currentLabel || "底部栏"),
					h("span", { className: "imqb-cfg-actionstate" + (snap.dirty ? " imqb-cfg-actionstate--dirty" : "") }, snap.dirty ? "有修改" : "已同步"));
			}
			if (!showBar) return null;
			const dirty = snap.dirty === true;
			return h("div", { className: "imqb-cfg-actionbar" + (dirty ? " imqb-cfg-actionbar--dirty" : ""), role: "region", "aria-label": "配置保存" },
				h("button", {
					type: "button", className: "bpx-collapseBtn", title: "收起底部导航与保存栏",
					"aria-label": "收起底部导航与保存栏", "aria-expanded": true,
					onClick: () => setBottomCollapsed(true),
				}, h(BnnIcon, { name: "chevronDown", size: 15 })),
				h("span", { className: "imqb-cfg-sync" + (dirty ? " imqb-cfg-sync--dirty" : ""), role: "status", "aria-live": "polite" },
					h("span", { className: "imqb-cfg-syncDot", "aria-hidden": true }),
					h("span", { className: "imqb-cfg-actionstate" + (dirty ? " imqb-cfg-actionstate--dirty" : "") }, dirty ? "有修改" : "已同步")),
				h("button", {
					type: "button", className: "bpx-reloadBtn", title: "重载 UI 及插件",
					"aria-label": "重载 UI 及插件", disabled: reloadBusy,
					onClick: () => { void reloadPluginUi(); },
				}, h(BnnIcon, { name: "refresh", size: 14 }), h("span", { className: "bpx-reloadBtnText" }, reloadBusy ? "重载中…" : "重载")),
				h("div", { className: "imqb-cfg-footer-actions" },
					snap.canRetry ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", className: "imqb-cfg-retry", disabled: snap.busy, onClick: () => CONFIG_SAVE_BAR.handlers.retry?.() }, "刷新配置") : null,
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", className: "imqb-cfg-undo", "aria-label": "撤销修改", disabled: snap.busy || !dirty, onClick: () => CONFIG_SAVE_BAR.handlers.reset?.() }, "撤销"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", className: "imqb-cfg-save", "aria-label": "保存并重载", disabled: snap.busy || !dirty, onClick: () => CONFIG_SAVE_BAR.handlers.save?.() }, snap.busy ? "保存中…" : "保存并重载")));

		}
		//#endregion
