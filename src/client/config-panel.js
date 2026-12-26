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
		/** 引导存储键（只存「看过没有」，不放任何业务数据） */
		const GUIDE_STORAGE_KEY = "bnnqqbot.guide.v1";
		/**
		 * 手把手引导步骤（可操作）：
		 *   kind: "bind"    → 检查/跳转平台接入，显示当前绑定人设
		 *   kind: "features"→ 常用功能开关（直接调 features.list / features.set）
		 *   kind: "persona" → 人格卡选择（直接调 persona.list / persona.select）
		 *   kind: "paths"   → 路径自检 + 一键补全（paths.overview / paths.ensure）
		 *   kind: "done"    → 收尾检查清单
		 */
		const GUIDE_STEPS = [
			{
				title: "第一步：接入平台",
				body: "先确认机器人已经接上。QQ 官方用手机扫码或填 AppID / AppSecret；也可以接 OneBot11 / Telegram / Satori。保存后插件会自动重载。",
				hint: "没绑定之前，模块、命令、数据都还没开始工作。",
				kind: "bind",
			},
			{
				title: "第二步：打开常用功能",
				body: "内置功能都固化在插件里，按需开或关。常用的有：生活模拟（心跳/生活流）、上网逛逛（B站漫游）、群记忆与人物小传、群玩法。关掉某个功能后对应命令和工具都不再注册。",
				hint: "开关保存后会自动重载插件，等几秒即可生效。",
				kind: "features",
			},
			{
				title: "第三步：选人格",
				body: "她是谁、怎么说话，全在角色卡里。这里可以直接选默认人格；想改内容或导入新卡，可到「设置 › 人格」里编辑或导入（.md / .zip）。",
				hint: "改完下一条消息就生效（有 mtime 缓存，不用重启）。",
				kind: "persona",
			},
			{
				title: "第四步：补齐缺失目录",
				body: "如果工作区 / 数据目录 / 数据类别有缺失，下面会列出来，一键补全（不会覆盖已有文件）。补全后重启无需操作，面板刷新即可。",
				hint: "只创建缺失的目录，已有数据原样保留。",
				kind: "paths",
			},
			{
				title: "完成",
				body: "到这里就能用了：去「主页」看状态，或到「设置」里继续调细节。之后想重看这份引导，右上角「使用引导」随时打开。",
				hint: "有问题先看「运行与排查」里的日志和自检。",
				kind: "done",
			},
		];
		function guideSeen() {
			try { return globalThis.localStorage?.getItem(GUIDE_STORAGE_KEY) === "1"; } catch { return true; }
		}
		function markGuideSeen() {
			try { globalThis.localStorage?.setItem(GUIDE_STORAGE_KEY, "1"); } catch { /* 无 storage 就每次都提示 */ }
		}
		/**
		 * 手把手引导向导（可操作）。
		 *
		 * 依赖（由 BnnSection 传入，缺省时自动用全局 rpcCall / 常量）：
		 *   goTo(section, tab), bindState, notify(), onClose()
		 * 所有动作复用现有 RPC（features/persona/paths），不新增服务端接口。
		 */
		function OnboardingGuide({ onClose, goTo, bindState, notify } = {}) {
			const h = react.createElement;
			const [step, setStep] = react.useState(0);
			const current = GUIDE_STEPS[step] || GUIDE_STEPS[0];
			const last = step >= GUIDE_STEPS.length - 1;
			const [busy, setBusy] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const [features, setFeatures] = react.useState(null);
			const [personas, setPersonas] = react.useState(null);
			const [paths, setPaths] = react.useState(null);
			const say = (t, tone) => { setMsg(t); if (typeof notify === "function" && tone) { try { notify(t, tone, 3000); } catch { /* ignore */ } } };

			const loadFeatures = react.useCallback(async () => {
				try { const r = await rpcCall("dsh-bnnqqbot/admin", "features.list"); setFeatures(r || null); } catch (e) { setErr("读取功能失败：" + String((e && e.message) || e)); }
			}, []);
			const loadPersonas = react.useCallback(async () => {
				try { const r = await rpcCall("dsh-bnnqqbot/admin", "persona.list"); setPersonas(r || null); } catch (e) { setErr("读取人格失败：" + String((e && e.message) || e)); }
			}, []);
			const loadPaths = react.useCallback(async () => {
				try { const r = await rpcCall("dsh-bnnqqbot/admin", "paths.overview"); setPaths(r || null); } catch (e) { setErr("读取路径失败：" + String((e && e.message) || e)); }
			}, []);

			(0, react.useEffect)(() => {
				if (current.kind === "features") void loadFeatures();
				else if (current.kind === "persona") void loadPersonas();
				else if (current.kind === "paths") void loadPaths();
				setMsg(""); setErr("");
			}, [step, current.kind, loadFeatures, loadPersonas, loadPaths]);

			const toggleFeature = async (id, enabled) => {
				if (busy) return;
				setBusy("f:" + id); setErr("");
				try {
					const r = await rpcCall("dsh-bnnqqbot/admin", "features.set", { id, enabled });
					const needReload = !(r && r.reload && r.reload.scheduled === false);
					say((enabled ? "已开启 " : "已关闭 ") + id + (needReload ? "（保存后会自动重载）" : "（请重启 DSH 生效）"));
					// 等重载完成后再刷新列表（与功能页一致的做法）
					if (needReload) await new Promise((res) => setTimeout(res, 1200));
					await loadFeatures();
				} catch (e) { setErr("切换失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const selectPersona = async (name) => {
				if (busy) return;
				setBusy("p:" + name); setErr("");
				try {
					await rpcCall("dsh-bnnqqbot/admin", "persona.select", { name, groupId: "" });
					say("默认人格已切换为「" + name + "」，下一条消息生效");
					await loadPersonas();
				} catch (e) { setErr("切换失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};
			const ensurePaths = async () => {
				if (busy) return;
				const rows = paths && Array.isArray(paths.rows) ? paths.rows : [];
				const missing = rows.filter((row) => !row.isDir && row.displayOnly !== true).map((row) => row.id);
				if (missing.length === 0) { say("没有缺失的目录"); return; }
				setBusy("paths"); setErr("");
				try {
					const r = await rpcCall("dsh-bnnqqbot/admin", "paths.ensure", { ids: missing });
					const failed = Array.isArray(r && r.failed) ? r.failed : [];
					say((failed.length === 0 ? "✅ 已补全：" : "⚠️ 部分补全：") + "创建 " + ((r && r.created) || []).length + " 个，已存在 " + ((r && r.existed) || []).length + " 个" + (failed.length ? "，失败 " + failed.length : ""));
					await loadPaths();
				} catch (e) { setErr("补全失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
			};

			const bound = Boolean(bindState && bindState.state && bindState.state.phase === "bound");
			const conn = bindState && bindState.state && bindState.state.connection ? bindState.state.connection.state : "";
			const featureItems = features && Array.isArray(features.items) ? features.items : [];
			// 只展示常用功能（保留顺序），其余在设置 › 功能里
			const COMMON = ["nar-life", "misc-roam", "mem-memory", "mem-people", "nar-diary", "nar-chronicle", "play-checkin", "play-lottery", "misc-social", "misc-work"];
			const commonFeatures = COMMON.map((id) => featureItems.find((x) => x.id === id)).filter(Boolean);
			const personaList = personas && Array.isArray(personas.personas) ? personas.personas : [];
			const personaNames = personaList.map((x) => String(x && typeof x === "object" ? (x.name || x) : x).replace(/\.md$/, ""));
			const defaultPersona = personas ? String(personas.defaultPersona || "") : "";
			const pathRows = paths && Array.isArray(paths.rows) ? paths.rows : [];
			const missingPaths = pathRows.filter((row) => !row.isDir && row.displayOnly !== true);

			const panel = (() => {
				if (current.kind === "bind") {
					return h("div", { className: "imqb-guidePanel" },
						h("div", { className: "imqb-guideStatus " + (bound ? "imqb-guideStatus--ok" : "imqb-guideStatus--warn") },
							bound ? "✅ 已绑定 QQ 机器人" + (conn === "connected" ? " · 在线" : conn ? " · " + conn : "") : "⚠️ 还没绑定 QQ 机器人"),
						h("div", { className: "imqb-guideActionsRow" },
							h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => { if (typeof goTo === "function") goTo("platform", "qq"); if (typeof onClose === "function") onClose(); else markGuideSeen(); } }, bound ? "查看/修改 QQ 连接" : "去绑定 QQ 官方"),
							h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { if (typeof goTo === "function") goTo("platform", "onebot11"); if (typeof onClose === "function") onClose(); else markGuideSeen(); } }, "接入 OneBot11"),
						));
				}
				if (current.kind === "features") {
					return h("div", { className: "imqb-guidePanel" },
						features === null ? h("p", { className: "imqb-guideMini" }, "读取功能列表…") : commonFeatures.length === 0 ? h("p", { className: "imqb-guideMini" }, "暂无可开关的常用功能（基础层未就绪）") : null,
						h("div", { className: "imqb-guideList" }, commonFeatures.map((it) => h("div", { key: it.id, className: "imqb-guideListItem" },
							h("div", { className: "imqb-guideListMain" },
								h("span", { className: "imqb-guideListTitle" }, FEATURE_LABEL_CN[it.id] || it.id),
								h("span", { className: "imqb-guideListDesc" }, it.enabled ? "已开启" : "已关闭")),
							h(_deepseek_ai_dsh_client_ui_primitives.Switch, { label: "", checked: it.enabled === true, onChange: (v) => { if (!busy) void toggleFeature(it.id, v === true); } })))));
				}
				if (current.kind === "persona") {
					return h("div", { className: "imqb-guidePanel" },
						personas === null ? h("p", { className: "imqb-guideMini" }, "读取人格清单…") : personaNames.length === 0 ? h("p", { className: "imqb-guideMini" }, "还没有角色卡（可到「设置 › 人格」导入）") : null,
						personaNames.length ? h("div", { className: "imqb-guideList" }, personaNames.map((name) => h("button", {
							key: name, type: "button", className: "imqb-guidePick" + (defaultPersona === name ? " imqb-guidePick--on" : ""),
							disabled: Boolean(busy), onClick: () => { void selectPersona(name); },
						}, name, defaultPersona === name ? " ✓" : ""))) : null,
						h("p", { className: "imqb-guideMini" }, defaultPersona ? "当前默认：" + defaultPersona : "当前未设置默认人格"),
						h("div", { className: "imqb-guideActionsRow" },
							h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { if (typeof goTo === "function") goTo("settings", "persona"); if (typeof onClose === "function") onClose(); else markGuideSeen(); } }, "编辑 / 导入角色卡")));
				}
				if (current.kind === "paths") {
					return h("div", { className: "imqb-guidePanel" },
						paths === null ? h("p", { className: "imqb-guideMini" }, "检查目录中…") : missingPaths.length === 0 ? h("p", { className: "imqb-guideMini" }, "✅ 目录完整，没有缺失") : h("div", { className: "imqb-guideList" }, missingPaths.slice(0, 8).map((row) => h("div", { key: row.id, className: "imqb-guideListItem" },
							h("div", { className: "imqb-guideListMain" },
								h("span", { className: "imqb-guideListTitle" }, row.label || row.id),
								h("span", { className: "imqb-guideListDesc" }, row.path || ""))))),
						missingPaths.length > 0 ? h("div", { className: "imqb-guideActionsRow" },
							h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: Boolean(busy), onClick: () => { void ensurePaths(); } }, busy === "paths" ? "补全中…" : "一键补全 " + missingPaths.length + " 个目录")) : null);
				}
				return h("div", { className: "imqb-guidePanel" },
					h("div", { className: "imqb-guideChecklist" },
						h("div", null, (bound ? "✅" : "⚠️") + " 平台接入：" + (bound ? "已绑定" : "还没绑定")),
						h("div", null, "✅ 常用功能与人格可在前面几步调整"),
						h("div", null, "✅ 目录补全可在上一步处理")));
			})();

			const next = () => { if (last) { if (typeof onClose === "function") onClose(); else markGuideSeen(); } else setStep((v) => Math.min(GUIDE_STEPS.length - 1, v + 1)); };
			const prev = () => setStep((v) => Math.max(0, v - 1));
			return h("div", { className: "imqb-guideOverlay", role: "dialog", "aria-modal": "true", "aria-label": "使用引导", onClick: (e) => { if (e.target === e.currentTarget) { if (typeof onClose === "function") onClose(); else markGuideSeen(); } } },
				h("div", { className: "imqb-guideCard" },
					h("div", { className: "imqb-guideHead" },
						h("span", { className: "imqb-guideStepNo" }, "第 " + (step + 1) + " / " + GUIDE_STEPS.length + " 步"),
						h("button", { type: "button", className: "imqb-guideSkip", onClick: () => { if (typeof onClose === "function") onClose(); else markGuideSeen(); } }, "跳过")),
					h("h3", { className: "imqb-guideTitle" }, current.title),
					h("p", { className: "imqb-guideBody" }, current.body),
					current.hint ? h("p", { className: "imqb-guideHint" }, current.hint) : null,
					panel,
					msg ? h("p", { className: "imqb-guideMsg" }, msg) : null,
					err ? h("p", { className: "imqb-guideMsg imqb-guideMsg--error" }, err) : null,
					h("div", { className: "imqb-guideDots" }, GUIDE_STEPS.map((_, i) => h("span", { key: "d" + i, className: "imqb-guideDot" + (i === step ? " imqb-guideDot--active" : "") }))),
					h("div", { className: "imqb-guideActions" },
						step > 0 ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", onClick: prev }, "上一步") : null,
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: next }, last ? "开始使用" : "下一步"))));
		}
		/** 常用功能中文名（引导里显示） */
		const FEATURE_LABEL_CN = { "nar-life": "生活模拟（心跳 / 生活流）", "misc-roam": "上网逛逛（B站漫游）", "mem-memory": "群记忆", "mem-people": "人物小传", "nar-diary": "群日记", "nar-chronicle": "群史", "play-checkin": "每日签到", "play-lottery": "积分抽卡", "misc-social": "群社交（投票/报名）", "misc-work": "群待办与日程" };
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
