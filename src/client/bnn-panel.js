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
			pluginReload: "plugin.reload",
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
			contentWrite: "content.write",
			contentDelete: "content.delete",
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
			rulesSet: "rules.set",
			costSummary: "cost.summary",
			costReset: "cost.reset",
			mcpList: "mcp.list",
			mcpSet: "mcp.set",
			mcpRemove: "mcp.remove",
			mcpProbe: "mcp.probe",
			mcpRestart: "mcp.restart",
			marketStatus: "market.status",
			marketRefresh: "market.refresh",
			marketInstall: "market.install",
			marketUninstall: "market.uninstall",
			knowledgeImport: "knowledge.import",
			knowledgeReindex: "knowledge.reindex",
			backupList: "backup.list",
			backupRestore: "backup.restore",
			integrationsStatus: "integrations.status",
			qqMenuGet: "qqmenu.get",
			qqMenuSet: "qqmenu.set",
			qqMenuPreset: "qqmenu.preset"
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
		/** 时间/体积等展示：面向人的单位与相对时间（避免把毫秒/原始时间戳糊在界面上）。 */
		function fmtRelativeTime(input, now = Date.now()) {
			if (input === 0) return "刚刚";
			if (!input) return "—";
			const raw = typeof input === "string" && /^\d+$/.test(input.trim()) ? Number(input.trim()) : input;
			const t = typeof raw === "number" ? raw : Date.parse(String(raw));
			if (!Number.isFinite(t)) return String(input);
			const fast = t < 1e11;
			const ms = (fast ? t * 1000 : t) - now;
			const abs = Math.abs(ms);
			const suffix = ms <= 0 ? "前" : "后";
			if (abs < 45e3) return ms <= 0 ? "刚刚" : "马上";
			if (abs < 3600e3) return Math.round(abs / 60e3) + " 分钟" + suffix;
			if (abs < 86400e3) return Math.round(abs / 3600e3) + " 小时" + suffix;
			if (abs < 30 * 86400e3) return Math.round(abs / 86400e3) + " 天" + suffix;
			return new Date(t).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" });
		}
		function fmtDuration(ms) {
			const n = Number(ms);
			if (!Number.isFinite(n) || n < 0) return "—";
			if (n < 1000) return Math.round(n) + " 毫秒";
			if (n < 60e3) return (n / 1000).toFixed(n < 10e3 ? 1 : 0) + " 秒";
			if (n < 3600e3) return Math.round(n / 60e3) + " 分钟";
			if (n < 86400e3) { const h = Math.floor(n / 3600e3); const m = Math.round((n % 3600e3) / 60e3); return m ? h + " 小时 " + m + " 分钟" : h + " 小时"; }
			const d = Math.floor(n / 86400e3); const h = Math.round((n % 86400e3) / 3600e3); return h ? d + " 天 " + h + " 小时" : d + " 天";
		}
		function fmtBytes(bytes) {
			const n = Number(bytes);
			if (!Number.isFinite(n) || n < 0) return "—";
			if (n < 1024) return Math.round(n) + " B";
			if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
			if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 2) + " MB";
			return (n / 1024 ** 3).toFixed(2) + " GB";
		}
		function fmtClock(input) {
			if (!input) return "—";
			const raw = typeof input === "string" && /^\d+$/.test(input.trim()) ? Number(input.trim()) : input;
			const d = typeof raw === "number" ? new Date(raw) : new Date(String(raw));
			if (Number.isNaN(d.getTime())) return String(input);
			return d.toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
		}
		/** 设置项左侧彩色图标（HyperOS/Miuix 分组列表的视觉锚点）。 */
		/** 数组配置（端口 / 退避秒数 / 白名单等）：胶囊标签 + 行内添加，不再用会内滚的 textarea。 */
		function BnnArrayEditor({ field, value, disabled = false, onChange }) {
			const h = react.createElement;
			const list = Array.isArray(value) ? value : [];
			const itemType = field && field.item && field.item.type ? field.item.type : "string";
			const [draft, setDraft] = react.useState("");
			const min = field && field.item && field.item.min;
			const max = field && field.item && field.item.max;
			const parse = (raw) => {
				const text = String(raw ?? "").trim();
				if (!text) return undefined;
				if (itemType === "number") {
					const n = Number(text);
					if (!Number.isFinite(n)) return undefined;
					if (min !== undefined && n < min) return undefined;
					if (max !== undefined && n > max) return undefined;
					return n;
				}
				return text;
			};
			const commit = () => {
				const v = parse(draft);
				if (v === undefined) return;
				const key = String(v);
				if (list.some((x) => String(x) === key)) { setDraft(""); return; }
				onChange([...list, v]);
				setDraft("");
			};
			const removeAt = (i) => onChange(list.filter((_, j) => j !== i));
			return h("div", { className: "miuix-arrayEditor" + (disabled ? " miuix-arrayEditor--disabled" : "") },
				list.length === 0 ? h("span", { className: "miuix-arrayEmpty" }, "暂无") : null,
				list.map((v, i) => h("span", { key: String(v) + "-" + i, className: "miuix-arrayChip" },
					h("span", { className: "miuix-arrayChipText" }, String(v)),
					h("button", {
						type: "button", className: "miuix-arrayRemove", "aria-label": "移除 " + String(v), disabled,
						onClick: () => removeAt(i),
					}, "×"))),
				h("span", { className: "miuix-arrayAdd" },
					h("input", {
						type: itemType === "number" ? "number" : "text",
						inputMode: itemType === "number" ? "numeric" : undefined,
						className: "miuix-arrayInput", value: draft, disabled,
						placeholder: itemType === "number" ? "添加数值" : "添加一项",
						onChange: (ev) => setDraft(ev.currentTarget.value),
						onKeyDown: (ev) => { if (ev.key === "Enter") { ev.preventDefault(); commit(); } },
					}),
					h("button", { type: "button", className: "miuix-arrayAddBtn", disabled: disabled || draft.trim() === "", onClick: commit }, "＋")));
		}
		function BnnTile({ icon = "gear", tone = "blue", size = 19 }) {
			return (0, react.createElement)("span", { className: "miuix-tile miuix-tile--" + tone, "aria-hidden": true },
				(0, react.createElement)(BnnIcon, { name: icon, size }));
		}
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
								h("button", { type: "button", className: "imqb-row-name imqb-fileName", title: opened ? "收起" : "展开", onClick: () => { void pickKind(id); } }, String(item.label ?? id)),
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
							h("button", { type: "button", className: "imqb-row-name imqb-mono-name imqb-fileName", title: "打开预览 / 编辑", disabled: busy === nm, onClick: () => { void pickFile(nm); } }, nm),
							h("span", { className: "imqb-row-id", style: { marginLeft: "auto" } }, fmtBytes(e.size))),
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
		/** 模型 / 成本看板：/model 与后台生成共用 LLM 的调用量、耗时与 token（来自 state/cost-ledger.json）。 */
		function BnnCostSection() {
			const h = react.createElement;
			const [days, setDays] = react.useState(7);
			const [data, setData] = react.useState(null);
			const [err, setErr] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [busy, setBusy] = react.useState(false);
			const load = react.useCallback(async () => {
				setErr("");
				try { setData(await rpcCall(BNN_ENDPOINT, BNN_METHODS.costSummary, { days })); }
				catch (e) { setErr("读取失败：" + String((e && e.message) || e)); }
			}, [days]);
			react.useEffect(() => { void load(); }, [load]);
			const reset = async () => {
				if (busy) return;
				setBusy(true); setMsg("");
				try { await rpcCall(BNN_ENDPOINT, BNN_METHODS.costReset, {}); setMsg("已清空用量统计"); await load(); }
				catch (e) { setErr("清空失败：" + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};
			const t = (data && data.totals) || { calls: 0, errors: 0, ms: 0, inTokens: 0, outTokens: 0 };
			const byModel = data && data.byModel ? Object.entries(data.byModel) : [];
			const byDay = data && Array.isArray(data.byDay) ? data.byDay : [];
			const maxCalls = byDay.reduce((m, d) => Math.max(m, Number(d.calls) || 0), 0) || 1;
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "模型与成本"),
					h("div", { className: "imqb-tabbar" }, [7, 14, 30].map((d) => h("button", { key: d, type: "button", className: "imqb-tabBtn" + (days === d ? " imqb-tabBtn--active" : ""), onClick: () => setDays(d) }, d + " 天"))),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { void load(); } }, "刷新")),
				h("p", { className: "imqb-note" }, "统计来自插件后端 llm.callText（/model、后台生成、生命模拟、回忆录等）。适配器没返回 usage 时只记调用次数/耗时，不猜 token。"),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("div", { className: "imqb-kv" },
					[["调用次数", t.calls], ["失败", t.errors], ["平均耗时", t.calls ? Math.round(t.ms / t.calls) + " ms" : "—"], ["输入 token", t.inTokens || "—"], ["输出 token", t.outTokens || "—"]].map(([k, v]) => h("div", { key: k, className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, k), h("span", { className: "imqb-kv-value" }, String(v))))),
				byDay.length ? h("div", { className: "miuix-card" }, byDay.map((d) => h("div", { key: d.day, className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, d.day),
					h("span", { className: "imqb-kv-value" }, String(d.calls || 0) + " 次 / " + String(d.errors || 0) + " 失败 / " + String(d.ms || 0) + " ms" + (d.isToday ? " · 今天" : ""))))) : h("p", { className: "imqb-note" }, "还没有调用记录。"),
				byModel.length ? h("div", { className: "miuix-card" }, byModel.map(([m, v]) => h("div", { key: m, className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, m),
					h("span", { className: "imqb-kv-value" }, String(v.calls) + " 次 / " + String(v.errors) + " 失败 / " + (v.inTokens || 0) + "+" + (v.outTokens || 0) + " tok")))) : null,
				h("div", { className: "imqb-tabbar" }, h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy, onClick: () => { void reset(); } }, "清空统计")));
		}
		/** 扩展：MCP 服务器 + 插件市场（本地索引）。 */
		function BnnExtensionsSection() {
			const h = react.createElement;
			const [mcp, setMcp] = react.useState(null);
			const [market, setMarket] = react.useState(null);
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const [busy, setBusy] = react.useState("");
			const [name, setName] = react.useState("");
			const [transport, setTransport] = react.useState("stdio");
			const [command, setCommand] = react.useState("");
			const [args, setArgs] = react.useState("");
			const [url, setUrl] = react.useState("");
			const [indexUrl, setIndexUrl] = react.useState("");
			const load = react.useCallback(async () => {
				setErr("");
				try {
					const [m, mk] = await Promise.all([
						rpcCall(BNN_ENDPOINT, BNN_METHODS.mcpList),
						rpcCall(BNN_ENDPOINT, BNN_METHODS.marketStatus),
					]);
					setMcp(m || null); setMarket(mk || null);
				} catch (e) { setErr("读取失败：" + String((e && e.message) || e)); }
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const addMcp = async () => {
				if (busy) return;
				const nm = name.trim().toLowerCase();
				if (!nm) { setErr("先填一个名字（a-z0-9_-，最多 24 字）"); return; }
				setBusy("add"); setErr(""); setMsg("");
				try {
					const server = transport === "stdio"
						? { name: nm, transport, command: command.trim(), args: args.trim().split(/\s+/).filter(Boolean) }
						: { name: nm, transport, url: url.trim() };
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.mcpSet, { server });
					setMsg("已保存 MCP " + nm + "（重启 DSH 或重载插件后生效）");
					setName(""); setCommand(""); setArgs(""); setUrl("");
					await load();
				} catch (e) { setErr("保存失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const removeMcp = async (n) => {
				if (busy) return;
				setBusy("rm:" + n); setMsg("");
				try { await rpcCall(BNN_ENDPOINT, BNN_METHODS.mcpRemove, { name: n }); setMsg("已删除 MCP " + n); await load(); }
				catch (e) { setErr("删除失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const probeMcp = async (n, restart) => {
				setBusy("p:" + n); setMsg(""); setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, restart ? BNN_METHODS.mcpRestart : BNN_METHODS.mcpProbe, { name: n });
					setMsg(r && r.ok === false ? String(r.error || "宿主不支持") : (restart ? "已重启 " + n : "探活完成：" + n));
					await load();
				} catch (e) { setErr("操作失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const refreshMarket = async () => {
				if (busy) return;
				setBusy("mk"); setErr(""); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.marketRefresh, indexUrl.trim() ? { url: indexUrl.trim() } : {});
					setMsg("索引已更新：" + (r && r.total ? r.total + " 个插件" : "本地索引"));
					await load();
				} catch (e) { setErr("拉取失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const installMarket = async (id) => {
				if (busy) return;
				setBusy("i:" + id); setErr(""); setMsg("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.marketInstall, { id }, 60000);
					setMsg("已安装 " + id + " v" + (r && r.version ? r.version : "") + (r && r.mounted ? "（已热挂载）" : "（重启后生效）"));
					await load();
				} catch (e) { setErr("安装失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const uninstallMarket = async (id) => {
				if (busy) return;
				setBusy("u:" + id); setErr(""); setMsg("");
				try { await rpcCall(BNN_ENDPOINT, BNN_METHODS.marketUninstall, { id }); setMsg("已卸载 " + id); await load(); }
				catch (e) { setErr("卸载失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const mcpCfg = mcp && mcp.config && Array.isArray(mcp.config.servers) ? mcp.config.servers : [];
			const mcpServers = mcp && Array.isArray(mcp.servers) ? mcp.servers : [];
			const plugins = market && market.index && Array.isArray(market.index.plugins) ? market.index.plugins : [];
			const installed = market && Array.isArray(market.installed) ? market.installed : [];
			const installedIds = new Set(installed.map((x) => x.id));
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "扩展：MCP 与插件市场"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { void load(); } }, "刷新")),
				h("p", { className: "imqb-note" }, "MCP 服务器由宿主 dsh-mcp-manager 管理：这里的条目会以 bn- 前缀注册为宿主工具。插件市场使用本地索引（可粘贴索引 URL 拉取）。"),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("div", { className: "miuix-card" },
					h("div", { className: "miuix-sectionLabel" }, "MCP 服务器"),
					mcp && mcp.supported === false ? h("p", { className: "imqb-note" }, "宿主没有 mcpManager 服务，MCP 不可用（需要 web profile 的 dsh-mcp-manager 行）。") : null,
					mcpServers.length ? h("div", { className: "imqb-kv" }, mcpServers.map((sv) => h("div", { key: sv.name, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, sv.name),
						h("span", { className: "imqb-kv-value" }, sv.status && sv.status.state ? String(sv.status.state) : "已注册")))) : null,
					mcpCfg.map((c) => h("div", { key: c.name, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, c.name + " · " + (c.transport === "stdio" ? "stdio" : "HTTP") + (c.enabled ? "" : " · 已停用")),
						h("span", { className: "imqb-kv-value" }, h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy === "p:" + c.name, onClick: () => { void probeMcp(c.name, false); } }, "探活"), h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy === "p:" + c.name, onClick: () => { void probeMcp(c.name, true); } }, "重启"), h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy === "rm:" + c.name, onClick: () => { void removeMcp(c.name); } }, "删除")))),
					h("div", { className: "imqb-tabbar" }, h("button", { type: "button", className: "imqb-tabBtn" + (transport === "stdio" ? " imqb-tabBtn--active" : ""), onClick: () => setTransport("stdio") }, "stdio"), h("button", { type: "button", className: "imqb-tabBtn" + (transport === "streamable-http" ? " imqb-tabBtn--active" : ""), onClick: () => setTransport("streamable-http") }, "HTTP")),
					h("div", { className: "imqb-cfg-field" }, h("input", { className: "imqb-cfg-input", placeholder: "名字（a-z0-9_-，最多 24）", value: name, onChange: (e) => setName(e.target.value) })),
					transport === "stdio"
						? h("div", { className: "imqb-cfg-field" }, h("input", { className: "imqb-cfg-input", placeholder: "命令（如 npx / uvx / node）", value: command, onChange: (e) => setCommand(e.target.value) }), h("input", { className: "imqb-cfg-input", placeholder: "参数（空格分隔，如 -y @modelcontextprotocol/server-filesystem /path）", value: args, onChange: (e) => setArgs(e.target.value) }))
						: h("div", { className: "imqb-cfg-field" }, h("input", { className: "imqb-cfg-input", placeholder: "https://... MCP HTTP URL", value: url, onChange: (e) => setUrl(e.target.value) })),
					h("div", { className: "imqb-tabbar" }, h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "add", onClick: () => { void addMcp(); } }, "保存 MCP 服务器"))),
				h("div", { className: "miuix-card" },
					h("div", { className: "miuix-sectionLabel" }, "插件市场（本地索引）"),
					h("div", { className: "imqb-tabbar" }, h("input", { className: "imqb-cfg-input", placeholder: "索引 JSON URL（可留空只读本地索引）", value: indexUrl, onChange: (e) => setIndexUrl(e.target.value) }), h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "mk", onClick: () => { void refreshMarket(); } }, "拉取索引")),
					plugins.length === 0 ? h("p", { className: "imqb-note" }, "没有市场条目。可在上方粘贴索引 URL 或手动放置数据根 market/index.json。") : h("div", { className: "imqb-kv" }, plugins.map((p) => h("div", { key: p.id, className: "imqb-kv-row" },
						h("div", { className: "imqb-kv-main" }, h("span", { className: "imqb-kv-key" }, p.name + " v" + p.version), h("span", { className: "imqb-kv-value" }, p.description || p.id)),
						h("span", { className: "imqb-kv-value" }, installedIds.has(p.id) ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: busy === "u:" + p.id, onClick: () => { void uninstallMarket(p.id); } }, "卸载") : h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "i:" + p.id || !p.zipUrl, onClick: () => { void installMarket(p.id); } }, p.zipUrl ? "安装" : "无下载地址")))))));
		}
		/** 能力接入层总览：宿主服务 / 插件配置 / 扩展 / 内置能力状态（只读）。 */
		function BnnIntegrationsSection() {
			const h = react.createElement;
			const [data, setData] = react.useState(null);
			const [err, setErr] = react.useState("");
			const load = react.useCallback(async () => {
				setErr("");
				try { setData(await rpcCall(BNN_ENDPOINT, BNN_METHODS.integrationsStatus)); }
				catch (e) { setErr("读取失败：" + String((e && e.message) || e)); }
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const stateLabel = { ready: "已接入", partial: "部分可用", off: "未启用", missing: "宿主缺失" };
			const stateClass = { ready: "imqb-statusPill imqb-statusPill--ok", partial: "imqb-statusPill imqb-statusPill--warn", off: "imqb-statusPill imqb-statusPill--off", missing: "imqb-statusPill imqb-statusPill--fail" };
			const items = data && Array.isArray(data.items) ? data.items : [];
			const groups = [{ id: "host", label: "宿主服务" }, { id: "config", label: "插件配置" }, { id: "extension", label: "外部扩展" }, { id: "builtin", label: "内置能力" }];
			const sum = data && data.summary ? data.summary : { ready: 0, partial: 0, off: 0, missing: 0 };
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "能力接入"),
					h("span", { className: "imqb-count" }, String(sum.ready || 0) + " 已接入 · " + String(sum.partial || 0) + " 部分 · " + String(sum.off || 0) + " 未启用 · " + String(sum.missing || 0) + " 缺失"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { void load(); } }, "刷新")),
				h("p", { className: "imqb-note" }, "看清哪些能力已经接上、哪些还差配置或宿主服务。宿主缺失项需要先在 DSH 里配置对应服务（LLM / 附件 / 语音 / MCP）。"),
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				!data && !err ? h("p", { className: "imqb-note" }, "读取中…") : null,
				groups.map((g) => {
					const list = items.filter((x) => x.group === g.id);
					if (list.length === 0) return null;
					return h("div", { key: g.id, className: "miuix-card" },
						h("div", { className: "miuix-sectionLabel" }, g.label),
						list.map((it) => h("div", { key: it.id, className: "imqb-kv-row" },
							h("span", { className: "imqb-kv-key" }, it.label),
							h("span", { className: "imqb-kv-value" }, h("span", { className: stateClass[it.state] || "imqb-statusPill" }, stateLabel[it.state] || it.state)),
							h("div", { className: "imqb-cfg-hint" }, it.detail + (it.fix ? " · 入口：" + it.fix : "")))));
				}));
		}
		/** QQ 官方全局自定义菜单：读当前菜单 / 一键写入推荐 10 项 / 按推荐模板编辑后保存。 */
		function BnnQqMenuSection() {
			const h = react.createElement;
			const [state, setState] = react.useState({ loading: true, error: "", items: [], count: 0, limit: 10 });
			const [preset, setPreset] = react.useState([]);
			const [draft, setDraft] = react.useState([]);
			const [busy, setBusy] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [err, setErr] = react.useState("");
			const load = react.useCallback(async () => {
				setState((p) => ({ ...p, loading: true, error: "" }));
				try {
					const [cur, pre] = await Promise.all([
						rpcCall(BNN_ENDPOINT, BNN_METHODS.qqMenuGet).catch((e) => ({ __err: String((e && e.message) || e) })),
						rpcCall(BNN_ENDPOINT, BNN_METHODS.qqMenuPreset),
					]);
					const curItems = cur && Array.isArray(cur.items) ? cur.items : [];
					setState({ loading: false, error: cur && cur.__err ? cur.__err : "", items: curItems, count: curItems.length, limit: (cur && cur.limit) || 10 });
					setPreset(pre && Array.isArray(pre.items) ? pre.items : []);
				} catch (e) {
					setState({ loading: false, error: String((e && e.message) || e), items: [], count: 0, limit: 10 });
				}
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const itemCmd = (it) => String((it && (it.send_message ?? it.sendMessage ?? '')) || '');
			const editFromCurrent = () => {
				setDraft(state.items.map((it) => ({ name: String(it.name || ''), cmd: itemCmd(it) })));
				setMsg("");
				setErr("");
			};
			const applyPreset = () => {
				setDraft(preset.map((it) => ({ name: String(it.name || ''), cmd: String(it.sendMessage || it.cmd || '') })));
				setMsg("已载入推荐 10 项，可改完再点「保存菜单」");
				setErr("");
			};
			const setDraftAt = (i, key, value) => setDraft((list) => list.map((x, idx) => (idx === i ? { ...x, [key]: value } : x)));
			const removeAt = (i) => setDraft((list) => list.filter((_, idx) => idx !== i));
			const addRow = () => setDraft((list) => (list.length >= 10 ? list : [...list, { name: "", cmd: "/" }]));
			const save = async () => {
				if (busy) return;
				const items = draft.filter((x) => String(x.name || '').trim() && String(x.cmd || '').trim());
				if (items.length === 0) { setErr("至少需要 1 项（名称与指令都不能为空）"); return; }
				if (items.length > 10) { setErr("最多 10 项"); return; }
				setBusy("save"); setErr(""); setMsg("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.qqMenuSet, { items: items.map((x) => ({ type: "send_message", name: String(x.name).trim(), sendMessage: String(x.cmd).trim() })) });
					setMsg("已保存 " + items.length + " 项菜单（单聊生效）");
					await load();
				} catch (e) { setErr("保存失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const writePreset = async () => {
				if (busy) return;
				setBusy("preset"); setErr(""); setMsg("");
				try {
					await rpcCall(BNN_ENDPOINT, BNN_METHODS.qqMenuSet, { items: preset });
					setMsg("已写入推荐 10 项菜单（单聊生效）");
					await load();
				} catch (e) { setErr("写入失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			const currentRows = state.items.map((it, i) => h("div", { key: "cur-" + i, className: "imqb-kv-row" },
				h("span", { className: "imqb-kv-key" }, String(i + 1) + ". " + String(it.name || '')),
				h("span", { className: "imqb-kv-value" }, itemCmd(it) || String(it.type || ''))));
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "QQ 菜单（单聊 10 项）"),
					h("span", { className: "imqb-count" }, "当前 " + String(state.count || 0) + " / " + String(state.limit || 10)),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: state.loading, onClick: () => { void load(); } }, state.loading ? "读取中…" : "刷新")),
				h("p", { className: "imqb-note" }, "QQ 官方自定义菜单只对单聊生效，最多 10 项（名字≤5 个汉字）。写入后用户需重新打开单聊才会刷新菜单。"),
				state.error ? h("p", { className: "imqb-note imqb-note--error" }, "读取当前菜单失败：" + state.error + "（需要 QQ 官方机器人已连接）") : null,
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("div", { className: "miuix-card" },
					h("div", { className: "miuix-sectionLabel" }, "当前 QQ 菜单（" + String(state.count || 0) + " 项）"),
					state.count > 0 ? h("div", { className: "imqb-kv" }, currentRows) : h("p", { className: "imqb-note" }, "QQ 菜单还没有配置。点「一键写入推荐 10 项」即可。")),
				h("div", { className: "miuix-card" },
					h("div", { className: "miuix-sectionLabel" }, "推荐 10 项（常用优先）"),
					h("div", { className: "imqb-kv" }, preset.map((it, i) => h("div", { key: "pre-" + i, className: "imqb-kv-row" },
						h("span", { className: "imqb-kv-key" }, String(i + 1) + ". " + String(it.name || '')),
						h("span", { className: "imqb-kv-value" }, String(it.sendMessage || ''))))),
					h("div", { className: "imqb-tabbar" },
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "preset" || preset.length === 0, onClick: () => { void writePreset(); } }, busy === "preset" ? "写入中…" : "一键写入推荐 10 项"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: applyPreset }, "按推荐模板编辑"))),
				draft.length > 0 ? h("div", { className: "miuix-card" },
					h("div", { className: "miuix-sectionLabel" }, "编辑菜单（" + String(draft.length) + " / 10）"),
					draft.map((it, i) => h("div", { key: "dr-" + i, className: "imqb-cfg-field" },
						h("div", { className: "imqb-row-inline" },
							h("input", { className: "imqb-cfg-input", placeholder: "名字（≤5 汉字）", value: it.name, onChange: (e) => setDraftAt(i, "name", e.target.value) }),
							h("input", { className: "imqb-cfg-input", placeholder: "点击后发送的指令（如 /签到）", value: it.cmd, onChange: (e) => setDraftAt(i, "cmd", e.target.value) }),
							h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", onClick: () => removeAt(i) }, "移除")))),
					h("div", { className: "imqb-tabbar" },
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: draft.length >= 10, onClick: addRow }, "加一项"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "save", onClick: () => { void save(); } }, busy === "save" ? "保存中…" : "保存菜单"))) : null,
				h("div", { className: "imqb-tabbar" }, h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: editFromCurrent }, "编辑当前菜单")));
		}
		/** 备份列表与恢复（Bot/备份/*.zip；恢复走 zip-slip 防护解压到数据根；需重启引擎让缓存失效）。 */
		function BnnBackupRestoreSection() {
			const h = react.createElement;
			const [items, setItems] = react.useState([]);
			const [dir, setDir] = react.useState("");
			const [err, setErr] = react.useState("");
			const [msg, setMsg] = react.useState("");
			const [busy, setBusy] = react.useState("");
			const load = react.useCallback(async () => {
				setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.backupList);
					setItems(r && Array.isArray(r.items) ? r.items : []);
					setDir(r && r.dir ? String(r.dir) : "");
				} catch (e) { setErr("读取失败：" + String((e && e.message) || e)); }
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const restore = async (name) => {
				if (busy) return;
				const ok = globalThis.confirm ? globalThis.confirm("把备份 " + name + " 恢复到当前数据根？\n会覆盖同名文件（原文件请先导出备份）。恢复后需重启引擎。") : true;
				if (!ok) return;
				setBusy(name); setMsg(""); setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.backupRestore, { name }, 60000);
					setMsg("已恢复 " + name + "（" + String(r && r.files || 0) + " 个文件）" + (r && r.note ? "；" + r.note : ""));
				} catch (e) { setErr("恢复失败：" + String((e && e.message) || e)); }
				finally { setBusy(""); }
			};
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "从备份恢复"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => { void load(); } }, "刷新备份列表")),
				h("p", { className: "imqb-note" }, "备份位于 " + (dir || "Bot/备份/") + "。恢复会把 zip 里的文件解压回数据根（zip-slip 防护），同名文件会被覆盖；恢复前建议先导出一份当前备份，恢复后重启 DSH。"),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				items.length === 0 ? h("p", { className: "imqb-note" }, "还没有备份（首页「导出备份」会生成 Bot/备份/*.zip）。") : h("div", { className: "imqb-kv" }, items.map((it) => h("div", { key: it.name, className: "imqb-kv-row" },
					h("span", { className: "imqb-kv-key" }, it.name),
					h("span", { className: "imqb-kv-value" }, String(Math.max(1, Math.round(Number(it.bytes || 0) / 1024))) + " KB" + (it.mtimeMs ? " · " + new Date(it.mtimeMs).toLocaleString() : "")),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === it.name, onClick: () => { void restore(it.name); } }, busy === it.name ? "恢复中…" : "恢复")))));
		}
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
			// 「客户端数据根」等只展示的行不参与补全（服务端会拒绝），否则一键补全会整体失败
			const missing = rows.filter((row) => !row.isDir && row.displayOnly !== true);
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
				h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy !== "" || row.isDir || row.displayOnly === true, onClick: () => { if (row.displayOnly !== true) void ensure([row.id]); } }, busy === row.id ? "创建中…" : row.isDir ? "已存在" : row.displayOnly === true ? "仅展示" : "创建"));
			return h("div", { className: "imqb-stack" },
				h("div", { className: "imqb-pane-head" },
					h("h4", { className: "imqb-pane-title" }, "路径管理"),
					h(ValuePulse, { className: "imqb-count", value: missing.length }, missing.length + " 个缺失"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: loading || busy !== "" || missing.length === 0, onClick: () => { void ensure(missing.map((r) => r.id)); } }, busy === "all" ? "创建中…" : "一键补全缺失目录"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: loading, onClick: load }, loading ? "读取中…" : "刷新")),
				h("p", { className: "imqb-note" }, "关键目录的真实路径与推导来源：工作区 → Bot 根 → 数据根 → 数据类别。缺失的可直接创建；只允许创建下表列出的目录，不会写到别处。"),
				h(BnnBackupRestoreSection, null),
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
					const beforeGen = await captureReloadGeneration();
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.featuresSet, { id, enabled });
					const canReload = !(r && r.reload && r.reload.scheduled === false);
					const reloaded = canReload ? await afterPluginReload("✅ 已" + (enabled ? "开启" : "关闭") + " " + id + "，插件已重载", "⚠️ 已" + (enabled ? "开启" : "关闭") + " " + id + "；自动重载超时，请重启 DSH", beforeGen) : false;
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
				h("div", { className: "imqb-kv" }, items.map((it) => h("div", { key: it.id, className: "imqb-kv-row imqb-kv-row--switch" },
					h("div", { className: "imqb-kv-main" },
						h("span", { className: "imqb-kv-key" }, it.id),
						h("span", { className: "imqb-kv-value" }, busy === it.id ? "处理中…" : (it.enabled ? "已开启" : "已关闭"))),
					h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
						label: "", checked: it.enabled === true,
						onChange: (v) => { if (busy === it.id) return; void toggle(it.id, v === true); },
					})))));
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
					const beforeGen = await captureReloadGeneration();
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.toolsSet, { name, enabled });
					const canReload = !(r && r.reload && r.reload.scheduled === false);
					const reloaded = canReload ? await afterPluginReload("✅ 已" + (enabled ? "开启" : "关闭") + " " + name + "，插件已重载", "⚠️ 已" + (enabled ? "开启" : "关闭") + " " + name + "；自动重载超时，请重启 DSH", beforeGen) : false;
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
				h("div", { className: "imqb-kv" }, items.map((it) => h("div", { key: it.name, className: "imqb-kv-row imqb-kv-row--switch" },
					h("div", { className: "imqb-kv-main" },
						h("span", { className: "imqb-kv-key" }, it.name),
						h("span", { className: "imqb-kv-value" }, busy === it.name ? "处理中…" : "[" + it.family + "] " + (it.description || it.module))),
					h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
						label: "", checked: it.enabled === true,
						onChange: (v) => { if (busy === it.name) return; void toggle(it.name, v === true); },
					})))));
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
			const [importing, setImporting] = react.useState(false);
			const load = react.useCallback(() => {
				setErr("");
				rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeStatus)
					.then((r) => setData(r || null))
					.catch((e) => setErr("读取失败：" + String((e && e.message) || e)));
			}, []);
			react.useEffect(() => { void load(); }, [load]);
			const importFile = async (event) => {
				const f = event && event.target && event.target.files ? event.target.files[0] : null;
				try { if (event && event.target) event.target.value = ""; } catch { /* ignore */ }
				if (!f || importing) return;
				setImporting(true); setErr(""); setMsg("");
				try {
					const b64 = await new Promise((resolve, reject) => {
						const rd = new FileReader();
						rd.onload = () => { const t = String(rd.result || ""); const i = t.indexOf(","); resolve(i >= 0 ? t.slice(i + 1) : t); };
						rd.onerror = () => reject(new Error("读取文件失败"));
						rd.readAsDataURL(f);
					});
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeImport, { title: f.name.replace(/\.[a-zA-Z0-9]+$/, "").slice(0, 80), base64: b64, filename: f.name, scope }, 60000);
					setMsg("已导入 " + f.name + "（" + String(r && r.chars || 0) + " 字" + (r && r.format ? "，" + r.format : "") + "）");
					await load();
				} catch (e) { setErr("导入失败：" + String((e && e.message) || e)); }
				finally { setImporting(false); }
			};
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
			const reindex = async () => {
				setBusy("reindex");
				setMsg("");
				setErr("");
				try {
					const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.knowledgeReindex, { scope: "all" }, 120000);
					setMsg("向量索引：" + String((r && r.note) || "完成"));
					await load();
				} catch (e) { setErr("重建向量索引失败：" + String((e && e.message) || e)); } finally { setBusy(""); }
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
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "scan", onClick: () => { void scan(true); } }, "强制重扫"),
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: busy === "reindex", onClick: () => { void reindex(); } }, busy === "reindex" ? "构建中…" : "重建向量索引")),
				h("p", { className: "imqb-note" }, "QQ 端与 DSH 面板共用的知识库：共享库（global）所有群可见，自动扫描 场景/事件库/人格/旧事实库/项目资料/图库索引；QQ 端用 /知识 添加/导入/搜索 或 /知识库 记本群；这里可以直接增删。"),
				h("div", { className: "imqb-kv" },
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "分组"), h("span", { className: "imqb-kv-value" }, groupList.length ? groupList.map((g) => (g.shared ? "共享" : (String(g.group).length > 10 ? String(g.group).slice(0, 8) + "…" : String(g.group))) + " " + g.count).join(" / ") : "空")),
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "来源"), h("span", { className: "imqb-kv-value" }, bySource || "空")),
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "上次扫描"), h("span", { className: "imqb-kv-value" }, stats.lastScanAt ? fmtRelativeTime(stats.lastScanAt) : "从未")),
					h("div", { className: "imqb-kv-row" }, h("span", { className: "imqb-kv-key" }, "语义检索"), h("span", { className: "imqb-kv-value" }, (data && data.embedding) ? (data.embedding.enabled ? (data.embedding.ready ? "已启用（模型 " + (data.embedding.model || "-") + "，缓存 " + (data.embedding.cached || 0) + " 条）" : "已开启但缺 baseUrl / 模型") : "未启用（BM25 + 哈希向量；在 设置›知识记忆 配置 embedding 开启）") : "—"))),
				msg ? h("p", { className: "imqb-note" }, msg) : null,
				err ? h("p", { className: "imqb-note imqb-note--error" }, err) : null,
				h("div", { className: "imqb-stack" },
					h("h4", { className: "imqb-pane-title" }, "添加一篇"),
					h("div", { className: "imqb-cfg-field" },
						h("span", { className: "imqb-cfg-label" }, "标题"),
						h("input", { className: "imqb-cfg-input", type: "text", placeholder: "如 报销流程 / 办公资料", value: title, onChange: (e) => setTitle(e.target.value) })),
					h("div", { className: "imqb-cfg-field" },
						h("span", { className: "imqb-cfg-label" }, "正文"),
						h("textarea", { className: "imqb-cfg-input", rows: 4, placeholder: "Markdown；QQ 端 /知识 搜索 与模型 memory_search 都能检索到", value: text, onChange: (e) => setText(e.target.value) })),
					h("div", { className: "imqb-cfg-actions imqb-kbActions" },
						h("select", { className: "imqb-diag-select", value: scope, onChange: (e) => setScope(e.target.value) },
							h("option", { value: "global" }, "共享库（所有群可见）"),
							groupList.filter((g) => !g.shared).map((g) => h("option", { key: g.group, value: g.group }, "群 " + g.group))),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", disabled: busy === "add", onClick: () => { void add(); } }, busy === "add" ? "保存中…" : "保存")),
					h("div", { className: "imqb-cfg-field imqb-kbImport" },
						h("span", { className: "imqb-cfg-label" }, "或导入文件（txt / md / csv / json / html / docx / xlsx / pdf，≤20MB）"),
						h("input", { className: "imqb-cfg-input imqb-fileInput", type: "file", accept: ".txt,.md,.markdown,.csv,.json,.html,.htm,.docx,.xlsx,.pdf", disabled: importing, onChange: (e) => { void importFile(e); } }))),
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
						(0, react.createElement)("span", { title: fmtClock(d.at) }, fmtRelativeTime(d.at || "")),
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
							h("span", { className: "imqb-row-id", style: { opacity: .7 } }, fmtBytes(f.size)),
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
						h("h4", { className: "imqb-pane-title" }, dir + " / " + file),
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
							fontSize: 13, lineHeight: 1.6, resize: "vertical",
							color: "var(--dsw-alias-label-primary)",
							background: "var(--dsw-alias-bg-layer-2)",
							border: "1px solid var(--dsw-alias-border-l2)",
						},
					})));
			}

			// 导入
			children.push(h("div", { className: "imqb-pane-head", key: "imphead", style: { marginTop: 12 } },
				h("h4", { className: "imqb-pane-title" }, "导入人格"),
				h("input", {
					ref: fileRef, type: "file", accept: ".md,.zip",
					onChange: (ev) => { void pickImport(ev); },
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
			const fmt = (ms) => fmtDuration(ms);
			const when = (t) => !t ? "未跑过" : fmtRelativeTime(t);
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
				return { text, pill: 'imqb-statusPill imqb-statusPill--' + tone };
			};
			const labelOf = { qq: 'QQ 官方', onebot11: 'OneBot11', telegram: 'Telegram', satori: 'Satori', discord: 'Discord', matrix: 'Matrix' };
			const descOf = { qq: '官方网关：扫码或填凭据，卡片与按钮能力最完整。', onebot11: 'OneBot11 正向 WebSocket：对接 NapCat / go-cqhttp 等。', telegram: 'Telegram Bot API：长轮询，支持群与私聊。', satori: 'Satori 协议：WS + HTTP RPC，可接多种聊天平台。', discord: 'Discord Bot：Gateway WebSocket + REST，频道与私信。', matrix: 'Matrix 协议：/_matrix/client/v3 sync 长轮询，房间与私信。' };
			const platformAccess = items.length === 0
				? h('p', { className: 'miuix-empty' }, '暂无平台状态数据')
				: items.map((it) => {
							const c = cardOf(it);
							return h('button', {
								key: it.id, type: 'button', className: 'miuix-navRow imqb-platformCardBtn',
								onClick: () => { if (onOpen) onOpen(it.id); },
							},
								h('span', { className: 'miuix-navMain' },
									h('span', { className: 'miuix-navTitle' }, labelOf[it.id] || it.label || it.id),
									h('span', { className: 'miuix-navDesc' }, descOf[it.id] || '')),
								h('span', { className: c.pill }, c.text),
								h('span', { className: 'miuix-chev', 'aria-hidden': true }, '›'));
						});
			return h('div', { className: 'imqb-stack', 'data-bnn-section': 'platform-hub' },
				h('div', { className: 'miuix-card miuix-platformHub' }, platformAccess));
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
					homeserver: String(p.homeserver || ''),
					userId: String(p.userId || ''),
					selfId: String(p.selfId || ''),
					token: '',
					botToken: '',
					owners: Array.isArray(p.owners) ? p.owners.join('\n') : '',
					// OneBot 运行参数：面板可调，保存后重载生效
					reconnectMs: String(p.reconnectMs ?? 3000),
					timeoutMs: String(p.timeoutMs ?? 15000),
					heartbeatTimeoutMs: String(p.heartbeatTimeoutMs ?? 60000),
					reconnectMs: String(p.reconnectMs ?? 3000),
					apiTimeoutMs: String(p.apiTimeoutMs ?? 15000),
					syncTimeoutMs: String(p.syncTimeoutMs ?? 30000),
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
					const beforeGen = await captureReloadGeneration();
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
					} else if (id === 'discord') {
						if (String(d.botToken || '').trim()) block.botToken = String(d.botToken).trim();
						block.reconnectMs = Number(d.reconnectMs) || 3000;
						block.apiTimeoutMs = Number(d.apiTimeoutMs) || 15000;
					} else if (id === 'matrix') {
						block.homeserver = String(d.homeserver || '').trim();
						block.userId = String(d.userId || '').trim();
						if (String(d.accessToken || '').trim()) block.accessToken = String(d.accessToken).trim();
						block.syncTimeoutMs = Number(d.syncTimeoutMs) || 0;
					}
					const body = await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configSet, {
						platforms: { [id]: block },
						platformsManaged: true,
						expectedAppId: data && data.config ? (data.config.appId || null) : null,
					});
					const canReload = !(body && body.reload && body.reload.scheduled === false);
					let reloaded = false;
					setMsg(doneMsg || '已保存，正在重载插件…');
					if (canReload) reloaded = await afterPluginReload('✅ 平台配置已保存并重载插件', '⚠️ 平台配置已保存；自动重载超时，请重启 DSH', beforeGen);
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
			const logLine = (d, i) => h('div', { className: 'imqb-platLogRow', key: i }, h('code', null, String(d.event || d.tag || 'event')), h('span', null, fmtRelativeTime(d.at || '')), h('span', { className: 'imqb-platLogJson' }, JSON.stringify((() => { const c = { ...d }; delete c.event; delete c.tag; delete c.at; delete c.traceId; return c; })()).slice(0, 200)));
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
					h('span', { className: 'imqb-platformIcon' }, h(BnnIcon, { name: id === 'qq' ? 'qq' : id === 'onebot11' ? 'onebot' : id === 'telegram' ? 'telegram' : id === 'discord' ? 'discord' : id === 'matrix' ? 'matrix' : 'satori', size: 20 })),
					h('div', null,
						h('div', { className: 'imqb-platformTitle' }, '连接状态', h('span', { className: pillClass }, stateText)),
						h('p', { className: 'imqb-platformSub' }, id === 'qq' ? 'QQ 官方网关：扫码/凭据绑定，被动回复与按钮能力最完整。' : '独立适配器，可与其它平台同时在线；会话与群数据按平台隔离。'))),
				h('div', { className: 'imqb-platformHero-actions' },
					h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: () => { void reload(); } }, '刷新状态'),
					id === 'onebot11' ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', disabled: probing, onClick: () => { void runProbe(); } }, probing ? '测试中…' : '测试连接') : null,
					id === 'onebot11' ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'outline', size: 'sm', onClick: makeToken }, '生成 Token') : null,
					id !== 'qq' && dirty ? h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: 'primary', size: 'sm', disabled: busy, onClick: () => { void save(); } }, busy ? '保存并重载中…' : '保存并重载') : null));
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
				id === 'discord' ? h(react.Fragment, null,
					field('botToken', 'Bot Token', pcfg.hasToken || secretFlags.discord ? '已保存（留空不变）' : 'Discord Developer Portal 发放', true),
					h('details', { className: 'imqb-obAdvanced' },
						h('summary', null, '高级参数（多数人不用动）'),
						numField('reconnectMs', '断线重连间隔（ms）', '500-60000，默认 3000。', '3000'),
						numField('apiTimeoutMs', 'Discord REST 超时（ms）', '1000-120000，默认 15000。', '15000'))) : null,
				id === 'matrix' ? h(react.Fragment, null,
					field('homeserver', 'Homeserver 地址', 'https://matrix.org'),
					field('userId', 'Bot 用户 ID', '@bot:example.org（必填）'),
					field('accessToken', 'access_token', pcfg.hasToken || secretFlags.matrix ? '已保存（留空不变）' : '必填；空 token 拒绝启动', true),
					h('details', { className: 'imqb-obAdvanced' },
						h('summary', null, '高级参数（多数人不用动）'),
						numField('syncTimeoutMs', 'sync 长轮询超时（ms）', '0-60000，默认 30000；0 表示立即返回。', '30000'))) : null,
				id === 'qq' ? h('p', { className: 'imqb-cfg-hint' }, 'QQ 账号凭据请在下方绑定卡里扫码/手动绑定；这里只控制启用与主人名单。') : null,
				id === 'qq' ? h(BnnQqMenuSection) : null,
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
		function BnnSettingsIndex({ onOpenGroup, fixedGroup = "", pageTitle = "全部设置", pageDesc = "", query: sharedQuery = "" }) {
			const h = react.createElement;
			const [describe, setDescribe] = (0, react.useState)(null);
			const [base, setBase] = (0, react.useState)(null);
			const [draft, setDraft] = (0, react.useState)(null);
			const [revision, setRevision] = (0, react.useState)(null);
			const [error, setError] = (0, react.useState)("");
			const [msg, setMsg] = (0, react.useState)("");
			const [busy, setBusy] = (0, react.useState)(false);
			const [loading, setLoading] = (0, react.useState)(true);
			const [group, setGroup] = (0, react.useState)(fixedGroup);
			const [reloadKey, setReloadKey] = (0, react.useState)(0);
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
			const query = fixedGroup ? "" : String(sharedQuery || "");
			const q = query.trim().toLowerCase();
			const tierOf = (f) => (f.tier === "danger" ? "danger" : f.tier === "advanced" ? "advanced" : "basic");
			const MODEL_ORDER = ["provider", "model", "preset", "reasoningEffort"];
			const orderIndex = (path) => { const i = MODEL_ORDER.indexOf(path); return i < 0 ? 99 : i; };
			const shown = leaves.filter((f) => {
				if (!q && group && f.group !== group) return false;
				if (q) return (String(f.path) + " " + String(f.label) + " " + String(f.description)).toLowerCase().includes(q);
				return true;
			}).sort((a, b) => { if (a.group === b.group) return orderIndex(a.path) - orderIndex(b.path); return 0; });
			const dirty = base && draft ? leaves.filter((f) => JSON.stringify(readConfigPath(draft, f.path)) !== JSON.stringify(readConfigPath(base, f.path))).length : 0;
			const update = (path, value) => { setDraft((prev) => setConfigPath(prev || {}, path, value)); setMsg(""); };
			// 把当前设置的草稿状态挂到全局保存栏（底部固定：状态 / 撤销修改 / 保存并重载）
			(0, react.useEffect)(() => {
				CONFIG_SAVE_BAR.handlers.save = () => { void save(); };
				CONFIG_SAVE_BAR.handlers.reset = () => { setDraft(base); setMsg(""); };
				CONFIG_SAVE_BAR.handlers.retry = null;
				CONFIG_SAVE_BAR.set({ visible: true, dirty: dirty > 0, busy, message: msg || (dirty > 0 ? dirty + " 项未保存" : ""), canRetry: false });
			}, [dirty, busy, msg, base, draft]);
			(0, react.useEffect)(() => () => {
				CONFIG_SAVE_BAR.handlers.save = null;
				CONFIG_SAVE_BAR.handlers.reset = null;
				CONFIG_SAVE_BAR.handlers.retry = null;
				CONFIG_SAVE_BAR.set({ visible: true, dirty: false, busy: false, message: "", canRetry: false });
			}, []);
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
			/** 当前草稿选中的模型在模型目录里的完整信息（含 reasoning.efforts） */
			const selectedModelInfo = () => {
				const prov = String(readConfigPath(draft || {}, "provider") || "");
				const mod = String(readConfigPath(draft || {}, "model") || "");
				if (!mod) return null;
				for (const p of catalogProviders) {
					const pid = String(p.id || "");
					if (prov && pid !== prov) continue;
					for (const m of (Array.isArray(p.models) ? p.models : [])) {
						if (m && String(m.id) === mod) return m;
					}
				}
				return null;
			};
			/** 思考强度：跟随当前模型声明的 reasoning.efforts，可切换；没声明时给 low/medium/high 备选 */
			const reasoningControl = () => {
				const value = String(readConfigPath(draft || {}, "reasoningEffort") ?? "");
				const info = selectedModelInfo();
				const reasoning = info && info.reasoning && Array.isArray(info.reasoning.efforts) ? info.reasoning : null;
				const efforts = reasoning ? reasoning.efforts.filter((x) => x && x.id !== undefined).map((x) => ({ value: String(x.id), label: String(x.name || x.id) })) : [];
				const declared = efforts.length > 0;
				const defaultEffort = reasoning && reasoning.defaultEffort ? String(reasoning.defaultEffort) : "";
				const fallback = [{ value: "low", label: "low" }, { value: "medium", label: "medium" }, { value: "high", label: "high" }];
				const opts = [{ value: "", label: "模型默认" }];
				const seen = new Set([""]);
				for (const x of (declared ? efforts : fallback)) { if (!seen.has(x.value)) { seen.add(x.value); opts.push(x); } }
				if (value && !seen.has(value)) { opts.push({ value, label: value + "（当前）" }); seen.add(value); }
				const hint = catalog.loading ? "读取当前模型可用的思考强度…" : catalog.error ? "模型目录读取失败：" + catalog.error : !info ? "先选择模型；选好后这里会列出它支持的思考强度" : declared ? "当前模型支持：" + efforts.map((x) => x.label).join(" / ") + (defaultEffort ? "；默认 " + defaultEffort : "") : "该模型未声明思考强度，可选 low / medium / high（需模型与提供方支持）";
				const pick = opts.length <= 5
					? h(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, { id: "bnn-set-reasoningEffort", label: "", value, options: opts.map((x) => ({ label: x.label, value: x.value })), onChange: (v) => update("reasoningEffort", String(v)) })
					: simpleSelect("bnn-set-reasoningEffort", value, opts, (v) => update("reasoningEffort", v));
				return h("div", { className: "bpx-cfgPick" }, pick, h("span", { className: "bpx-cfgPickHint" }, hint));
			};
			const controlOf = (f) => {
				const value = readConfigPath(draft || {}, f.path);
				if (f.path === "reasoningEffort") return reasoningControl();
				if (f.path === "replyGate") {
					const cur = String(value ?? "smart");
					const opts = [{ value: "all", label: "每条都回" }, { value: "mention", label: "只回被@" }, { value: "smart", label: "模型判断" }];
					if (!opts.some((o) => o.value === cur)) opts.push({ value: cur, label: cur + "（当前）" });
					return h("div", { className: "bpx-cfgPick" },
						h(_deepseek_ai_dsh_client_ui_primitives.SegmentedControl, { id: "bnn-set-replyGate", label: "", value: cur, options: opts, onChange: (v) => update("replyGate", String(v)) }),
						h("span", { className: "bpx-cfgPickHint" }, "每条都回 = 不筛选；只回被@ = 只处理 @ / 叫名字；模型判断 = 让模型决定要不要回。"));
				}
				if (f.path === "vision.provider") {
					const provs = catalogProviders.map((p) => String(p.id || "")).filter(Boolean);
					const cur = String(value || "");
					const opts = [{ value: "", label: "跟随 DSH 默认" }, ...provs.map((id) => ({ value: id, label: id }))];
					if (cur && !provs.includes(cur)) opts.push({ value: cur, label: cur + "（当前）" });
					return h("div", { className: "bpx-cfgPick" }, simpleSelect("bnn-set-vision-provider", cur, opts, (v) => update("vision.provider", v)), catalog.loading ? h("span", { className: "bpx-cfgPickHint" }, "读取可用提供方中…") : null);
				}
				if (f.path === "vision.model") {
					const vprov = String(readConfigPath(draft || {}, "vision.provider") || "");
					const cur = String(value || "");
					const opts = [{ value: "", label: "跟随 DSH 默认" }];
					const seen = new Set([""]);
					for (const p of catalogProviders) {
						const pid = String(p.id || "");
						if (vprov && pid !== vprov) continue;
						for (const m of (Array.isArray(p.models) ? p.models : [])) {
							const id = m && m.id !== undefined ? String(m.id) : "";
							if (!id || seen.has(id)) continue;
							seen.add(id); opts.push({ value: id, label: String(m.name || id) + (vprov ? "" : " · " + pid) });
						}
					}
					if (cur && !seen.has(cur)) opts.push({ value: cur, label: cur + "（当前）" });
					return h("div", { className: "bpx-cfgPick" }, simpleSelect("bnn-set-vision-model", cur, opts, (v) => update("vision.model", v)), catalog.loading ? h("span", { className: "bpx-cfgPickHint" }, "读取可用视觉模型中…") : catalog.error ? h("span", { className: "bpx-cfgPickHint bpx-cfgPickHint--error" }, "模型目录读取失败：" + catalog.error) : opts.length <= 1 ? h("span", { className: "bpx-cfgPickHint" }, "宿主没有返回可用模型") : h("span", { className: "bpx-cfgPickHint" }, "共 " + (opts.length - 1) + " 个可选模型"));
				}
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
				if (f.type === "array") return h(BnnArrayEditor, {
					field: f, value: Array.isArray(value) ? value : [], disabled: busy,
					onChange: (next) => update(f.path, next),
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
					const beforeGen = await captureReloadGeneration();
					const body = await rpcCall(CONFIG_RPC_ENDPOINT, CONFIG_METHODS.configSet, {
						...changed,
						expectedAppId: base.appId ?? null,
						...changed.access === void 0 ? {} : { accessRevision: revision },
					}, 2e4);
					if (!body.ok) throw new Error(body.error ?? "保存失败");
					const canReload = !(body.reload && body.reload.scheduled === false);
					let reloaded = false;
					if (canReload) reloaded = await afterPluginReload("✅ 配置已保存并重载插件，新配置已生效", "⚠️ 配置已保存；自动重载超时，请重启 DSH", beforeGen);
					else notify("⚠️ 配置已保存；自动重载不可用，请重启 DSH", "warn", 6000);
					setMsg(reloaded ? "✅ 已保存并重载插件（新配置已生效）" : "⚠️ 已保存；" + (canReload ? "自动重载超时，" : "") + "请重启 DSH");
					setReloadKey((k) => k + 1);
				} catch (e) { setMsg("❌ " + String((e && e.message) || e)); }
				finally { setBusy(false); }
			};
			const inlineField = (f) => {
				if (f.path === "reasoningEffort" || f.path === "replyGate" || f.path === "model" || f.path === "provider" || f.path === "preset" || f.path === "vision.provider" || f.path === "vision.model") return false;
				if (f.type === "boolean" || f.type === "number") return true;
				if (f.type === "enum") {
					const n = Array.isArray(f.valueLabels) && f.valueLabels.length ? f.valueLabels.length : (f.values || []).length;
					return n > 0 && n <= 4;
				}
				return false;
			};
			const unitOf = (f) => {
				const text = String(f.description || "") + " " + String(f.label || "");
				const m = text.match(/(毫秒|分钟|小时|天|秒)/);
				return m ? m[1] : "";
			};
			const inlineControl = (f) => {
				const value = readConfigPath(draft || {}, f.path);
				if (f.type === "boolean") return h(_deepseek_ai_dsh_client_ui_primitives.Switch, { label: f.label, checked: value === true, disabled: busy, onChange: (v) => update(f.path, v === true) });
				if (f.type === "number") {
					const unit = unitOf(f);
					return h("span", { className: "miuix-numberWrap" },
						h("input", {
							id: "bnn-set-" + f.path, className: "miuix-inputInline", type: "number", inputMode: "numeric", disabled: busy,
							value: String(value ?? ""),
							onChange: (ev) => {
								const n = Number(String(ev.currentTarget.value).trim());
								if (!Number.isFinite(n)) return;
								if (f.min !== undefined && n < f.min) return;
								if (f.max !== undefined && n > f.max) return;
								update(f.path, n);
							},
						}),
						unit ? h("span", { className: "miuix-numberUnit" }, unit) : null);
				}
				const opts = Array.isArray(f.valueLabels) && f.valueLabels.length
					? f.valueLabels.map((x) => ({ label: String(x.label), value: String(x.value) }))
					: (f.values || []).map((v) => ({ label: String(v), value: String(v) }));
				return h("span", { className: "miuix-selectWrap" },
					h("select", {
						id: "bnn-set-" + f.path, className: "miuix-select", value: String(value ?? ""), disabled: busy,
						onChange: (ev) => update(f.path, String(ev.currentTarget.value)),
					}, opts.map((o) => h("option", { key: o.value, value: o.value }, o.label))),
					h("span", { className: "miuix-selectChev", "aria-hidden": true }, h(BnnIcon, { name: "chevronDown", size: 14 })));
			};
			const renderFieldRow = (f) => {
				const isDirty = base && draft && JSON.stringify(readConfigPath(draft, f.path)) !== JSON.stringify(readConfigPath(base, f.path));
				const tier = tierOf(f);
				const inline = inlineField(f);
				const ctl = inline ? inlineControl(f) : controlOf(f);
				return h("div", { key: f.path, className: "miuix-fieldRow bpx-cfgRow" + (inline ? " bpx-cfgRow--inline" : "") + (isDirty ? " bpx-cfgRow--dirty" : "") },
					h("div", { className: "miuix-fieldMain bpx-cfgMain" },
						h("span", { className: "miuix-fieldTitle bpx-cfgTitle", title: f.path }, f.label,
							tier === "danger" ? h("span", { className: "bpx-cfgTier bpx-cfgTier--danger" }, "危险") : tier === "advanced" ? h("span", { className: "bpx-cfgTier bpx-cfgTier--advanced" }, "进阶") : null),
						h("span", { className: "miuix-fieldDesc bpx-cfgDesc" }, f.description || f.path)),
					inline ? h("div", { className: "miuix-fieldSide bpx-cfgSide" }, ctl) : null,
					inline ? null : h("div", { className: "miuix-fieldControl bpx-cfgControl" }, ctl));
			};

			const groupOrder = new Map((groups.length ? groups : CONFIG_CATEGORIES.map(([id, label, desc]) => ({ id, label, desc }))).map((g, i) => [g.id, i]));
			const buckets = [];
			for (const f of shown) {
				const gid = f.group || "other";
				let b = buckets.find((x) => x.id === gid);
				if (!b) { b = { id: gid, fields: [] }; buckets.push(b); }
				b.fields.push(f);
			}
			buckets.sort((a, b) => (groupOrder.get(a.id) ?? 999) - (groupOrder.get(b.id) ?? 999));
			return h("section", { className: "imqb-stack", "data-bnn-section": "settings-index" },
				catalog.error ? h("p", { className: "bpx-cfgPickHint bpx-cfgPickHint--error" }, "模型/预设目录读取失败：" + catalog.error) : null,
				msg ? h("p", { className: /❌/.test(msg) ? "imqb-note imqb-note--error" : "imqb-note" }, msg) : null,
				error ? h("p", { className: "imqb-note imqb-note--error" }, "读取配置结构失败：" + error) : null,
				loading && leaves.length === 0 ? h(Skeleton, { rows: 5, card: true }) : null,
				!loading && !error && shown.length === 0 ? h("p", { className: "miuix-empty" }, "没有匹配的配置项。") : null,
				buckets.map((b) => h("div", { key: b.id, className: "miuix-card" }, b.fields.map(renderFieldRow))));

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
		/** 记录插件重载前的 generation：只有它增加，才说明新实例真的回来了。 */
		async function captureReloadGeneration() {
			try {
				const st = await rpcCall(BNN_ENDPOINT, BNN_METHODS.status, {}, 5000);
				return st && st.reload ? st.reload.generation : null;
			} catch { return null; }
		}
		/** 等插件真正重载完成：旧实例销毁期间 RPC 失败；generation 增加才算重启完成。 */
		async function waitForPluginReload(beforeGen = null, timeoutMs = 12000) {
			await sleepMs(650);
			const started = Date.now();
			while (Date.now() - started < timeoutMs) {
				try {
					const st = await rpcCall(BNN_ENDPOINT, BNN_METHODS.status, {}, 5000);
					if (st && typeof st === "object") {
						const gen = st.reload ? st.reload.generation : null;
						if (beforeGen == null || gen == null || gen > beforeGen) return true;
					}
				} catch { /* 重载中：旧实例还没回来 */ }
				await sleepMs(450);
			}
			return false;
		}
		/** 统一刷新通道：重载完成后走软刷新（重挂子页 + 重新拉数据 + 恢复域/页签/滚动）。 */
		function refreshPanelAfterReload(okText) {
			try {
				const sc = findPluginScroller();
				const topNow = sc ? sc.scrollTop : 0;
				const lNow = readUiLoc();
				rememberUiScroll(uiScrollKey(lNow.section || "home", lNow.tab || "status", lNow.platformTab || ""), topNow);
				writeUiLoc({ scrollTop: sc ? sc.scrollTop : 0 });
			} catch { /* ignore */ }
			notify(okText || "✅ 插件已重载，界面已刷新", "ok", 2200);
			refreshPanelKeepingScroll();
		}
		/** 保存/开关后的统一反馈：等重载 → 软刷新 UI。 */
		async function afterPluginReload(okText, failText, beforeGen = null) {
			const reloaded = await waitForPluginReload(beforeGen);
			if (!reloaded) {
				notify(failText || "⚠️ 已保存；自动重载超时，请重启 DSH", "warn", 6000);
				refreshPanelKeepingScroll();
				return false;
			}
			refreshPanelAfterReload(okText || "✅ 已保存并重载插件，界面已刷新");
			return true;
		}
		/** 手动「重载 UI 及插件」：与保存共用同一通道（plugin.reload → 等 generation → 软刷新）。 */
		async function reloadPluginAndRefresh(okText, failText) {
			const beforeGen = await captureReloadGeneration();
			let directOk = false;
			let thrown = null;
			let rpcErr = "";
			try {
				const r = await rpcCall(BNN_ENDPOINT, BNN_METHODS.pluginReload, {}, 20000);
				if (r && r.reload && r.reload.ok === false) rpcErr = String(r.reload.error || "插件重载失败");
				else directOk = true;
			} catch (e) {
				thrown = e;
				rpcErr = String((e && e.message) || e);
			}
			if (!directOk) {
				const code = String((thrown && thrown.code) || "");
				const transport = code.startsWith("transport/") || /network|timeout|abort|中断|断开/i.test(rpcErr);
				if (!transport) {
					notify("❌ 重载失败：" + rpcErr, "warn", 6000);
					return false;
				}
				// 重载先断开了旧连接：等新实例注册回来
			}
			return afterPluginReload(okText || "✅ 插件已重载，界面已刷新", failText || ("❌ 重载失败：" + (rpcErr || "插件未返回")), beforeGen);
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
				let startY = 0, startX = 0, mode = "", active = false, scroller = null, baseTop = 0, baseBottom = 0, settleTimer = 0;
				// ⚠ 用 padding 模拟回弹，不用 transform：transform 会让 position:fixed（底部导航/保存栏）
				// 和 sticky 顶栏的包含块变成被滚动的元素，页面会错位（4.0.1 真机踩过）。
				const settle = (animate) => {
					if (!scroller) return;
					if (settleTimer) { clearTimeout(settleTimer); settleTimer = 0; }
					scroller.style.transition = animate ? "padding .52s cubic-bezier(.22,1.35,.36,1)" : "none";
					scroller.style.paddingTop = baseTop ? baseTop + "px" : "";
					scroller.style.paddingBottom = baseBottom ? baseBottom + "px" : "";
					if (animate) settleTimer = setTimeout(() => { if (scroller) scroller.style.transition = ""; }, 560);
				};
				const onStart = (ev) => {
					if (ev.touches.length !== 1) { active = false; return; }
					active = true;
					startY = ev.touches[0].clientY;
					startX = ev.touches[0].clientX;
					mode = "";
					if (settleTimer) { clearTimeout(settleTimer); settleTimer = 0; }
					scroller = scrollerOf(ev.target) || el;
					const cs = globalThis.getComputedStyle(scroller);
					baseTop = parseFloat(cs.paddingTop) || 0;
					baseBottom = parseFloat(cs.paddingBottom) || 0;
					scroller.style.transition = "none";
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
					const pull = Math.max(-54, Math.min(54, deltaY * 0.42));
					scroller.style.transition = "none";
					if (mode === "top") {
						if (pull <= 0) { if (scroller.style.paddingTop) settle(true); return; }
						scroller.style.paddingTop = (baseTop + pull) + "px";
					} else if (mode === "bottom") {
						if (pull >= 0) { if (scroller.style.paddingBottom) settle(true); return; }
						scroller.style.paddingBottom = (baseBottom - pull) + "px";
					} else {
						if (pull > 0) scroller.style.paddingTop = (baseTop + pull) + "px";
						else if (pull < 0) scroller.style.paddingBottom = (baseBottom - pull) + "px";
					}
					if (ev.cancelable && Math.abs(pull) > 3) ev.preventDefault();
				};
				const finish = () => {
					if (!active) return;
					active = false;
					if (scroller && (scroller.style.paddingTop || scroller.style.paddingBottom)) settle(true);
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
					if (settleTimer) clearTimeout(settleTimer);
					if (scroller) {
						scroller.style.transition = "";
						scroller.style.paddingTop = baseTop ? baseTop + "px" : "";
						scroller.style.paddingBottom = baseBottom ? baseBottom + "px" : "";
					}
				};
			}, [ref]);
		}
		function BnnPage({ children }) {
			const pageRef = (0, react.useRef)(null);
			usePageBounce(pageRef);
			return (0, react.createElement)("div", { className: "imqb-pluginPage", ref: pageRef },
				(0, react.createElement)("div", { className: "imqb-pluginPageContent" }, children));
		}
		/** 面板内「软刷新」信号：保存并重载后 remount 各子页，重新拉数据，但不丢失所在域/页签/滚动位置。 */
		const BNN_UI = (() => {
			let version = 0;
			const listeners = new Set();
			return {
				get: () => version,
				subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
				bump: () => { version += 1; for (const fn of listeners) fn(version); },
			};
		})();
		const BNN_UI_LOC_KEY = "bnn.panel.location.v1";
		function readUiLoc() {
			try {
				const raw = globalThis.sessionStorage?.getItem(BNN_UI_LOC_KEY);
				const v = raw ? JSON.parse(raw) : null;
				return v && typeof v === "object" ? v : {};
			} catch { return {}; }
		}
		function writeUiLoc(patch) {
			try {
				const cur = readUiLoc();
				globalThis.sessionStorage?.setItem(BNN_UI_LOC_KEY, JSON.stringify({ ...cur, ...patch }));
			} catch { /* 隐私模式/无 storage：不影响功能 */ }
		}
		/** 每个页面（域/页签）各自记忆滚动位置：返回上级/重载插件都回到原处，而不是回顶部。 */
		const UI_SCROLL = (() => {
			try {
				const sc = readUiLoc().scroll;
				return sc && typeof sc === "object" ? { ...sc } : {};
			} catch { return {}; }
		})();
		function uiScrollKey(sectionId, tabId, platformTabId = "") {
			// 一级页与二级页各用各的键：只有平台工作区（有内部三级页签）才追加 platformTab
			const base = String(sectionId || "home") + "/" + String(tabId || "status");
			const isPlatformPage = ["qq", "onebot11", "telegram", "satori", "discord", "matrix"].includes(String(tabId || ""));
			return isPlatformPage && platformTabId ? base + "/" + platformTabId : base;
		}
		let uiScrollPersistTimer = 0;
		let uiScrollLastKey = "";
		let uiScrollRestoring = false;
		function persistUiScrollSoon() {
			if (uiScrollPersistTimer) return;
			uiScrollPersistTimer = setTimeout(() => {
				uiScrollPersistTimer = 0;
				try {
					writeUiLoc({ scroll: { ...UI_SCROLL }, scrollTop: UI_SCROLL[uiScrollLastKey] ?? 0 });
				} catch { /* ignore */ }
			}, 200);
		}
		function rememberUiScroll(key, top) {
			if (!key) return;
			uiScrollLastKey = key;
			UI_SCROLL[key] = Math.max(0, Number(top) || 0);
			persistUiScrollSoon();
		}
		/** 事件目标 / 当前真正在滚动的元素（宿主可能把面板包在自己的滚动层里，且滚动不一定在 .imqb-pluginPage 上）。 */
		function activeScrollElement(ev) {
			try {
				const t = ev && ev.target && ev.target !== document && ev.target !== window ? ev.target : null;
				if (t && typeof t.scrollTop === "number" && t.scrollHeight > t.clientHeight + 2) return t;
				const se = document.scrollingElement || document.documentElement;
				if (se && typeof se.scrollTop === "number") return se;
			} catch { /* ignore */ }
			return null;
		}
		function readActiveScrollTop() {
			try {
				const sc = findPluginScroller();
				if (sc && typeof sc.scrollTop === "number") return sc.scrollTop;
			} catch { /* ignore */ }
			try {
				const se = document.scrollingElement || document.documentElement;
				return (se && typeof se.scrollTop === "number" ? se.scrollTop : 0) || 0;
			} catch { return 0; }
		}
		/** 把一页的滚动位置恢复出来（0 也要显式归零）：等内容高度够了再设，用户一动就停。 */
		function restoreUiScroll(saved) {
			const target = Math.max(0, Number(saved) || 0);
			let cancelled = false;
			let stopped = false;
			let lastApplied = -1;
			uiScrollRestoring = true;
			const stop = () => { stopped = true; uiScrollRestoring = false; };
			const doc = globalThis.document;
			try {
				doc?.addEventListener("touchstart", stop, { passive: true });
				doc?.addEventListener("wheel", stop, { passive: true });
				doc?.addEventListener("keydown", stop, { passive: true });
			} catch { /* ignore */ }
			const watchScroll = (ev) => {
				if (lastApplied < 0) return;
				const el = activeScrollElement(ev);
				if (!el || typeof el.scrollTop !== "number") return;
				// 用户手动滚走（与脚本上次设置值明显不同）就不再回拉
				if (Math.abs(el.scrollTop - lastApplied) > 3) stop();
			};
			try { doc?.addEventListener("scroll", watchScroll, true); } catch { /* ignore */ }
			const apply = () => {
				if (cancelled || stopped) return;
				try {
					const sc = findPluginScroller();
					if (!sc || typeof sc.scrollTop !== "number") return;
					const max = Math.max(0, (Number(sc.scrollHeight) || 0) - (Number(sc.clientHeight) || 0));
					if (target > 0 && max + 2 < target) return; // 内容还没渲染够，等下一拍
					const want = Math.min(target, max);
					sc.scrollTop = want;
					lastApplied = sc.scrollTop;
					if (target <= 0 && lastApplied <= 0) { stopped = true; uiScrollRestoring = false; }
				} catch { /* ignore */ }
			};
			apply();
			const timers = [0, 50, 140, 300, 520, 800, 1150, 1600].map((ms) => setTimeout(apply, ms));
			const release = setTimeout(() => { uiScrollRestoring = false; }, 1700);
			return () => {
				cancelled = true;
				uiScrollRestoring = false;
				try {
					doc?.removeEventListener("touchstart", stop);
					doc?.removeEventListener("wheel", stop);
					doc?.removeEventListener("keydown", stop);
					doc?.removeEventListener("scroll", watchScroll, true);
				} catch { /* ignore */ }
				for (const t of timers) clearTimeout(t);
				clearTimeout(release);
			};
		}
		/** 找到当前面板真正在滚动的元素（自身或宿主祖先） */
		function findPluginScroller() {
			let pages = [];
			try { pages = Array.from(document.querySelectorAll(".imqb-pluginPage")); } catch { pages = []; }
			for (let i = pages.length - 1; i >= 0; i -= 1) {
				const p = pages[i];
				if (p.scrollHeight > p.clientHeight + 2) return p;
				let n = p.parentElement;
				while (n && n !== document.body && n !== document.documentElement) {
					try {
						const cs = globalThis.getComputedStyle(n);
						if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 2) return n;
					} catch { /* ignore */ }
					n = n.parentElement;
				}
				return p;
			}
			return document.scrollingElement || document.documentElement;
		}
		/**
		 * 软刷新面板：重挂载所有子页（重新拉数据 + 清掉「已保存」的旧状态），
		 * 保持当前域/页签，并把滚动位置原样恢复。
		 */
		function refreshPanelKeepingScroll() {
			let top = 0;
			try { top = readActiveScrollTop(); } catch { /* ignore */ }
			try {
				const l = readUiLoc();
				rememberUiScroll(uiScrollKey(l.section || "home", l.tab || "status", l.platformTab || ""), top);
				writeUiLoc({ scrollTop: top });
			} catch { /* ignore */ }
			BNN_UI.bump();
			const restore = () => {
				try {
					const sc = findPluginScroller();
					if (sc && top > 0) sc.scrollTop = top;
				} catch { /* ignore */ }
			};
			try { requestAnimationFrame(restore); } catch { /* ignore */ }
			for (const ms of [80, 220, 480, 900, 1400]) setTimeout(restore, ms);
		}
		function BnnSection({ official }) {
			const bind = useBindState();
			// 控制台的样式都在 CONFIG_PANEL_CSS 里。之前只有 ConfigPanel 挂载时才注入，
			// 而 ConfigPanel 现在藏在「管理」区的配置子页里 —— 首屏根本没样式（用户看到的灰色方块就是）。
			// installStyles 是引用计数，这里再装一次不会重复。
			(0, react.useEffect)(() => installStyles("im-qqbot-config-panel-styles", CONFIG_PANEL_CSS), []);
			useBnnShellStyles();
			const uiVersion = (0, react.useSyncExternalStore)(BNN_UI.subscribe, BNN_UI.get, BNN_UI.get);
			const [bottomCollapsed, setBottomCollapsed] = useBottomCollapsed();
			const bottomCollapsedRef = (0, react.useRef)(bottomCollapsed);
			bottomCollapsedRef.current = bottomCollapsed;
			const [section, setSection] = react.useState("home");
			const [tab, setTab] = react.useState("status");
			/** 三级页签：进入某个平台工作区后，平台内的「概览/配置/日志/诊断」 */
			const [platformTab, setPlatformTab] = react.useState("overview");
			/** 顶部搜索：真实输入，筛选「全部设置」的配置项（设置中心不再单独放搜索框） */
			const [searchQuery, setSearchQuery] = react.useState("");
			const [moduleQuery, setModuleQuery] = react.useState("");
			const [moduleSearchOpen, setModuleSearchOpen] = react.useState(false);
			const [moduleSortMode, setModuleSortMode] = react.useState(0);
			/** 滚动时自动收起底部 Dock 与保存栏（向上滚/到顶恢复） */
			const [chromeHidden, setChromeHidden] = react.useState(false);
			(0, react.useEffect)(() => {
				if (bottomCollapsed) setChromeHidden(false);
			}, [bottomCollapsed]);
			// 新手指引：首次进入自动弹一次（localStorage 只记「看过没有」）
			const [guideOpen, setGuideOpen] = react.useState(false);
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
					setBackupMsg("✅ 已导出：" + String(r.path) + "（" + fmtBytes(r.bytes) + " / " + String(r.files || 0) + " 个文件）"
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
			const snapshot = useBnnSnapshot(section === "home" || section === "modules" || tab === "memory");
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
			// 懒挂载：只有「访问过的页签」才真正挂载内容与拉数据。
			// 之前所有页签同时挂载 —— 一开面板就并发 6+ 个 RPC、几十个组件渲染。
			// 访问过之后保持挂载（滚动位置、已拉数据都保留）。
			const [seenTabs, setSeenTabs] = react.useState({});
			react.useEffect(() => {
				setSeenTabs((prev) => (prev[tab] === true ? prev : { ...prev, [tab]: true }));
			}, [tab]);
			const seen = (id) => seenTabs[id] === true || tab === id;
			// 配置页：进过任一配置分类才拉取配置（共用同一个实例）
			const configWanted = seenTabs.access || seenTabs.reply || seenTabs.dialog || seenTabs.model || seenTabs.media || seenTabs.runtime || seenTabs.settings || tab.startsWith("cfg-");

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
				["home", "主页", "状态总览"],
				["connect", "连接", "平台连接"],
				["modules", "模块", "自装模块"],
				["settings", "设置", "配置与功能"],
			];
			/** 兼容旧代码的 section 列表（id + label） */
			const SECTIONS = DOMAINS.map(([id, label]) => [id, label]);
			/** 旧 section id → 新域（内部 goTo 兼容，不丢旧调用） */
			const DOMAIN_ALIAS = { platform: "connect", feature: "settings", manage: "settings", overview: "home", dialog: "settings", content: "settings", system: "settings", home: "home" };
			const PLATFORM_TAB_LABEL = { qq: "QQ 官方", onebot11: "OneBot11", telegram: "Telegram", satori: "Satori", discord: "Discord", matrix: "Matrix" };
			const PLATFORM_PAGES = ["qq", "onebot11", "telegram", "satori", "discord", "matrix"];
			const PLATFORM_SUBTABS = [
				["overview", "概览"],
				["config", "配置"],
				["logs", "日志"],
				["diag", "诊断"],
			];
			/** 二级页签：5 域下的页面（config 分类直接作为对话/系统页） */
			const SUBTABS = {
				home: [
					["status", "主页"],
				],
				connect: [
					["platform-hub", "平台总览"],
					["qq", "QQ 官方"],
					["onebot11", "OneBot11"],
					["telegram", "Telegram"],
					["satori", "Satori"],
					["discord", "Discord"],
					["matrix", "Matrix"],
				],
				modules: [
					["modules", "模块"],
				],
				settings: [
					["settings", "设置"],
					["persona", "人格"],
					["knowledge", "共享库"],
					["memory", "记忆"],
					["cost", "模型与成本"],
					["extensions", "扩展"],
					["integrations", "能力接入"],
					["play", "玩法"],
					["tasks", "任务"],
					["features", "功能"],
					["tools", "工具"],
					["rules", "规则"],
					["owners", "主人"],
					["paths", "路径"],
					["runtime", "运行与排查"],
				],
			};
			// 记住上次位置（域/页签/滚动）：刷新页面或软刷新后回到原处
			(0, react.useEffect)(() => {
				const l = readUiLoc();
				const sec = DOMAINS.some(([id]) => id === l.section) ? l.section : "home";
				const tabs = SUBTABS[sec] || [];
				const t = tabs.some(([id]) => id === l.tab) ? l.tab : (tabs[0] ? tabs[0][0] : "status");
				setSection(sec);
				setTab(t);
				if (l.platformTab && PLATFORM_PAGES.includes(l.platformTab)) setPlatformTab(l.platformTab);
			}, []);
			const pageKeyRef = (0, react.useRef)("");
			(0, react.useEffect)(() => {
				const key = uiScrollKey(section, tab, platformTab);
				pageKeyRef.current = key;
				setChromeHidden(false);
				// 新页面没有记忆时归零：不能继承上一页的滚动位置（一级/二级各独立）；
				// 只有旧版单值 scrollTop 且当前页就是保存页时才回退用它。
				const legacy = key === uiScrollKey(readUiLoc().section || "home", readUiLoc().tab || "status") ? readUiLoc().scrollTop : 0;
				return restoreUiScroll(UI_SCROLL[key] ?? legacy ?? 0);
			}, [section, tab, platformTab]);
			(0, react.useEffect)(() => {
				writeUiLoc({ section, tab, platformTab });
			}, [section, tab, platformTab]);
			// 滚动用 document 捕获阶段监听（scroll 不冒泡）：不论滚的是 .imqb-pluginPage、宿主滚动层还是 window 都能捕获；
			// 事件里立刻写内存缓存（持久化 200ms 防抖），切页时用缓存恢复，不再依赖切换后 DOM 被钳制的 scrollTop。
			(0, react.useEffect)(() => {
				let lastTop = -1;
				const onDocScroll = (ev) => {
					const el = activeScrollElement(ev);
					const top = el && typeof el.scrollTop === "number" ? el.scrollTop : 0;
					// 滚动时自动收起底部 Dock/保存栏：向下滚超过阈值收起，向上滚或回到顶部恢复；
					// 已经手动收起（只剩小胶囊）时不再参与滚动隐藏，否则胶囊会被打成不可点。
					if (!uiScrollRestoring && !bottomCollapsedRef.current) {
						if (lastTop < 0) lastTop = top;
						const delta = top - lastTop;
						if (top <= 4) { lastTop = top; setChromeHidden((cur) => (cur ? false : cur)); }
						else if (Math.abs(delta) > 6) {
							lastTop = top;
							setChromeHidden((cur) => (cur === (delta > 0) ? cur : delta > 0));
						}
					}
					if (uiScrollRestoring) return; // 正在恢复/归零的那次滚动不计入任何页
					const key = pageKeyRef.current;
					if (!key) return;
					if (el && typeof el.scrollTop === "number") rememberUiScroll(key, el.scrollTop);
				};
				document.addEventListener("scroll", onDocScroll, true);
				return () => document.removeEventListener("scroll", onDocScroll, true);
			}, []);
			(0, react.useEffect)(() => {
				if (uiVersion > 0) void snapshot.reload();
			}, [uiVersion]);
			/** 顶部搜索条 / ⌘K：跳到全部设置并聚焦搜索框（搜索状态在设置中心内部） */
			const openPanelSearch = () => {
				setSection("settings");
				setTab("settings");
				setTimeout(() => {
					try {
						const el = document.getElementById("bnn-global-search");
						if (el && typeof el.focus === "function") el.focus();
					} catch { /* ignore */ }
				}, 160);
			};
			(0, react.useEffect)(() => {
				// 离开「全部设置」后清掉搜索词，避免下一次进来残留筛选
				if (searchQuery && !(section === "settings" && tab === "settings")) setSearchQuery("");
			}, [section, tab, searchQuery]);
			(0, react.useEffect)(() => {
				const onKey = (ev) => {
					if ((ev.metaKey || ev.ctrlKey) && String(ev.key || "").toLowerCase() === "k") {
						ev.preventDefault();
						openPanelSearch();
					}
				};
				window.addEventListener("keydown", onKey);
				return () => window.removeEventListener("keydown", onKey);
			}, []);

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
				const active = id === "config" ? tab.startsWith("cfg-") : tab === id;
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
						onClick: () => { try { rememberUiScroll(uiScrollKey(section, tab, platformTab), readActiveScrollTop()); } catch { /* ignore */ } setPlatformTab(id); },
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
			const homePlatformText = (x) => {
				const st = String(x.state || "");
				if (st === "connected" || st === "online") return "在线";
				if (st === "connecting" || st === "starting") return "连接中";
				if (st === "unconfigured") return "未配置";
				if (st === "disabled") return "已停用";
				return x.enabled ? "离线" : "已停用";
			};
			const homeOnline = platformItems.filter((x) => x && ["connected", "online"].includes(String(x.state || ""))).length;
			const homeBound = bind.state?.phase === "bound";
			const homeInfo = (icon, title, sub, tone = "blue") => h("div", { className: "miuix-infoRow" },
				h(BnnTile, { icon, tone, size: 20 }),
				h("span", { className: "miuix-infoMain" },
					h("span", { className: "miuix-infoTitle" }, title),
					h("span", { className: "miuix-infoSub" }, sub)));

			const selfTestLine = selfTest
				? ((Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0 ? "缺 " + selfTest.kindsMissing.length + " 类数据" : "数据目录齐全") + (pathCheck && pathCheck.ok === false ? " · 路径不一致" : " · 路径一致"))
				: "未检查";
			const homeBoundText = homeBound
				? ("已连接 · QQ 官方" + (homeOnline ? " · " + homeOnline + " 个平台在线" : ""))
				: "未绑定 · 去「接入」绑定 QQ 机器人";
			const homeVersion = "v" + String((status.version && status.version.running) || PLUGIN_VERSION);
			const overviewPane = h("div", { className: "miuix-home" },
				h("div", { className: "miuix-statusCard" },
					h("div", { className: "miuix-statusMain" },
						h("h3", null, homeBound ? "工作中" : "待绑定"),
						h("p", null, "版本：" + homeVersion + " · " + String(status.modules ?? "—") + " 个内置模块"),
						h("p", null, "QQ 官方 · " + (homeBound ? connState : "未绑定")),
						h("div", { className: "miuix-statusBottom" }, "DSH Web 插件 · " + (selfTest && ((Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0) || (pathCheck && pathCheck.ok === false)) ? "数据待补全" : "数据正常") + " · 已运行 " + fmtDuration(status.uptimeMs || 0))),
					h("span", { className: "miuix-statusMark", "aria-hidden": true }, h(BnnIcon, { name: "check", size: 16 }))),
				snapshot.status && status.version && status.version.needsRestart ? h("div", { className: "imqb-notice imqb-notice--warn" },
					h("span", { className: "imqb-notice-text" }, "插件包已更新到 v" + status.version.disk + "，当前进程仍运行 v" + status.version.running + " —— 重启 DSH 后新代码才生效。")) : null,
				h("div", { className: "miuix-card" },
					homeInfo("robot", "机器人状态", homeBoundText, "blue"),
					homeInfo("chart", "运行数据", String(status.modules ?? "—") + " 个模块 · " + String(status.tasks ?? "—") + " 个任务 · " + String(status.kinds ?? "—") + " 类数据 · 已运行 " + fmtDuration(status.uptimeMs || 0), "green"),
					homeInfo("sliders", "配置与模块", String(status.configs ?? "—") + " 个配置域 · " + String(status.modules ?? "—") + " 个内置模块", "purple"),
					homeInfo("folder", "数据根", String(status.dataRoot || status.workspace || "—") + " · 自动备份可用", "amber"),
					homeInfo("tag", "版本", homeVersion + " · 构建产物已校验", "gray")),
				h("details", { className: "miuix-details" },
					h("summary", null, "更多与诊断"),
					selfTest && ((Array.isArray(selfTest.kindsMissing) && selfTest.kindsMissing.length > 0) || (pathCheck && pathCheck.ok === false)) ? h("div", { className: "imqb-note" }, h("span", null, "有缺失目录（" + selfTestLine + "），可直接补全："), h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => goTo("manage", "paths") }, "去路径页补全")) : null,
					h("div", { className: "miuix-inlineActions" },
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: snapshot.loading, onClick: () => { void snapshot.reload(); } }, snapshot.loading ? "读取中…" : "刷新状态"),
						h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "ghost", size: "sm", disabled: backupBusy || bind.state?.phase !== "bound", onClick: () => { void doBackup(); } }, backupBusy ? "导出中…" : "导出备份")),
					snapshot.error.length > 0 ? h("div", { className: "imqb-note imqb-note--error" }, h("span", null, "端点不可用：" + snapshot.error + " "), h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", disabled: snapshot.loading, onClick: () => { void snapshot.reload(); } }, snapshot.loading ? "重试中…" : "重试")) : null,
					backupMsg ? h("p", { className: backupMsg.startsWith("✅") ? "imqb-note" : "imqb-note imqb-note--error" }, backupMsg) : null,
					backupMsg.startsWith("✅") ? h("p", { className: "imqb-note" }, "备份在 Bot/备份/ 下（可直接拷走）。恢复：停插件后把 zip 里的 用户数据/ 与 人格/ 覆盖回 Bot 对应目录，再重启。") : null,
					h(TransportProbe, null)));


			// ── 模块 ──
			const modList = Array.isArray(snapshot.modules) ? snapshot.modules : [];

			/** 单个模块卡（Miuix 模块卡片） */
			const renderModuleCard = (m) => {
				const busy = toggling === m.id;
				const open = () => { if (m.config && Array.isArray(m.config.fields) && m.config.fields.length > 0) { void openModuleConfig(m); } else { void openDetail(m.id); } };
				return h("div", { key: m.id, className: "miuix-moduleCard" },
					h("div", { className: "miuix-moduleHead" },
						h("div", { className: "miuix-moduleHeadMain" },
							h("div", null,
								h("h3", null, m.name || m.id),
								h("p", { className: "miuix-moduleMeta" }, "版本：", m.version ? "v" + m.version : "—"),
								h("p", { className: "miuix-moduleMeta" }, "作者：", m.author || "—"))),
						h("div", { className: "miuix-moduleSwitch" },
							h(_deepseek_ai_dsh_client_ui_primitives.Switch, {
								label: "启用 " + (m.name || m.id), checked: m.enabled === true, disabled: busy,
								onChange: (v) => { if (busy) return; void hotAction(v === true ? "mount" : "unmount", m.id); },
							}))),
					m.description ? h("p", { className: "miuix-moduleDesc" }, m.description) : null,
					m.error ? h("p", { className: "imqb-mod-err" }, m.error) : null,
					h("div", { className: "miuix-moduleActions" },
						h("button", { type: "button", className: "miuix-pillBtn", onClick: open }, h(BnnIcon, { name: "code", size: 15 }), "打开"),
						h("button", { type: "button", className: "miuix-pillBtn miuix-pillBtn--danger", onClick: () => { setConfirmRemove(m.id); } }, h(BnnIcon, { name: "trash", size: 15 }), "卸载")));
			};

			/* 内置模块已固化在插件里，由「功能」页逐个开关；模块页只管理用户自装模块。 */
			const customMods = modList.filter((m) => m.builtin === false);
			const filteredMods = customMods.filter((m) => {
				const q = moduleQuery.trim().toLowerCase();
				return !q || (String(m.name || "") + " " + String(m.id || "") + " " + String(m.author || "") + " " + String(m.description || "")).toLowerCase().includes(q);
			}).sort((a, b) => {
				if (moduleSortMode === 1) return String(a.name || a.id).localeCompare(String(b.name || b.id), "zh-CN");
				if (moduleSortMode === 2) return Number(b.enabled === true) - Number(a.enabled === true) || String(a.name || "").localeCompare(String(b.name || ""), "zh-CN");
				return 0;
			});
			const customSection = h("div", { className: "miuix-modList", key: "custom" }, filteredMods.map(renderModuleCard));

			const modulesPane = h("div", { className: "imqb-stack" },
				moduleSearchOpen ? h("div", { className: "miuix-moduleSearch" }, h(BnnIcon, { name: "search", size: 18 }), h("input", { type: "search", placeholder: "搜索模块", value: moduleQuery, onChange: (ev) => setModuleQuery(String(ev.currentTarget.value)), "aria-label": "搜索模块" }), moduleQuery ? h("button", { type: "button", className: "bpx-cmdBarClear", onClick: () => setModuleQuery("") }, "清除") : null) : null,
				moduleMsg ? h("p", { className: "imqb-mgmt-msg" }, moduleMsg) : null,
				filteredMods.length === 0
					? h("div", { className: "miuix-emptyCard miuix-moduleEmpty" },
						h("span", { className: "miuix-emptyIcon" }, h(BnnIcon, { name: "module", size: 30 })),
						h("h3", null, moduleQuery ? "没有匹配的模块" : "还没有自装模块"),
						h("p", null, moduleQuery ? "换个关键词试试，或清除搜索。" : "模块是可选的 .zip 扩展；安装后在这里启停、配置和打开。"),
						!moduleQuery ? h("button", { type: "button", className: "miuix-pillBtn miuix-pillBtn--primary miuix-pillBtn--compact", onClick: () => { resetInstall(); setInstallOpen(true); } }, h(BnnIcon, { name: "plus", size: 15 }), "安装模块") : null)
					: customSection,
				);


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
				installPreviewRows.push(kv("大小", fmtBytes(installPrev.bytes) + " / " + (installPrev.files || 0) + " 个文件"));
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
					return "zip 超过 8 MB 上限。模块代码通常只有几十 KB —— 检查是不是把 node_modules 或素材打进去了。\n技术原因：" + t;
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
					h("span", { className: "imqb-row-id" }, fmtBytes(installFile.size))));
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
				detailRows.push(kv("体积", fmtBytes(detailOf.bytes) + " / " + (detailOf.files || []).length + " 个文件"));
				detailRows.push(kv("目录", detailOf.dir || "—"));
				for (const f of (detailOf.files || [])) {
					detailFiles.push(h("div", { key: f.path, className: "imqb-detail-file" },
						h("span", { className: "imqb-mono-name" }, f.path),
						h("span", { className: "imqb-row-id" }, fmtBytes(f.size))));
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
			/* 设置首页：像手机系统设置一样的两级页面入口（列表 → 详情）。 */
			const settingsHomePane = (() => {
				const q = searchQuery.trim().toLowerCase();
				const match = (...parts) => !q || parts.join(" ").toLowerCase().includes(q);
				const navRow = (key, title, desc, onClick, value) => h("button", {
					key, type: "button", className: "miuix-navRow", onClick,
				},
					h("span", { className: "miuix-navMain" },
						h("span", { className: "miuix-navTitle" }, title),
						desc ? h("span", { className: "miuix-navDesc" }, desc) : null),
					value ? h("span", { className: "miuix-navValue" }, value) : null,
					h("span", { className: "miuix-chev", "aria-hidden": true }, "›"));
				const configRowsOf = (ids) => ids.filter((id) => CONFIG_CATEGORIES.some(([gid]) => gid === id))
					.map((id) => CONFIG_CATEGORIES.find(([gid]) => gid === id))
					.filter(([, label, desc]) => match(label, desc))
					.map(([gid, label, desc]) => navRow("cfg-" + gid, label, desc, () => setTab("cfg-" + gid)));
				// 配置分组重排：常用（对话/模型/媒体/知识）在前，权限/平台/数据/日志/系统在后
				const CONFIG_GROUPS = [
					["对话与模型", ["chat", "session", "model", "media"]],
					["连接与权限", ["access", "platform"]],
					["数据与日志", ["data", "knowledge", "logs", "system"]],
				];
				// 常用功能往上提：玩法 / 人格 / 共享库 / 记忆 / 模型与成本 放最前；
				// 进阶与危险项（功能/工具/规则/主人/路径/扩展/运行排查）往下放。
				const contentRows = [
					["play", "玩法", "签到、抽签、猜拳、抽卡等群玩法"],
					["persona", "人格", "角色卡、默认人格与群级人格"],
					["knowledge", "共享库", "共享知识库与资料扫描"],
					["memory", "记忆", "群记忆、人物小传与数据浏览"],
					["cost", "模型与成本", "调用次数、耗时、token 统计"],
					["tasks", "任务", "定时任务与后台周期任务"],
				].filter(([id, label, desc]) => match(label, desc)).map(([id, label, desc]) => navRow("page-" + id, label, desc, () => setTab(id)));
				const systemRows = [
					["features", "功能", "内置功能开关（命令、关键词、媒体等）"],
					["tools", "工具", "Agent 可调用的工具与权限"],
					["rules", "规则", "群规则与自动管理规则"],
					["owners", "主人", "主人名单与识别策略"],
					["paths", "路径", "数据目录、备份与自检补全"],
					["extensions", "扩展", "MCP 服务器与插件市场"],
					["integrations", "能力接入", "宿主服务与能力接入状态"],
					["runtime", "运行与排查", "结构化日志、诊断与传输探针"],
				].filter(([id, label, desc]) => match(label, desc)).map(([id, label, desc]) => navRow("page-" + id, label, desc, () => setTab(id)));
				const moreRows = [
					{ key: "guide", title: "使用引导", desc: "重看绑定与使用步骤", onClick: () => setGuideOpen(true) },
					{ key: "backup", title: "导出备份", desc: bind.state?.phase === "bound" ? "把用户数据与人格打包成 zip" : "绑定后可导出备份", onClick: () => { if (!backupBusy && bind.state?.phase === "bound") void doBackup(); } },
				].filter((x) => match(x.title, x.desc)).map((x) => navRow(x.key, x.title, x.desc, x.onClick));
				const card = (title, rows) => rows.length ? h("div", { className: "miuix-settingsGroup", key: title },
					h("div", { className: "miuix-sectionLabel" }, title),
					h("div", { className: "miuix-card" }, rows)) : null;
				const configCards = CONFIG_GROUPS.map(([title, ids]) => card(title, configRowsOf(ids)));
				const any = configCards.some(Boolean) || contentRows.length + systemRows.length + moreRows.length > 0;
				return h("div", { className: "imqb-stack miuix-settingsHome" },
					any ? null : h("p", { className: "miuix-empty" }, "没有匹配的设置项。"),
					...configCards,
					card("内容与玩法", contentRows),
					card("系统与维护", systemRows),
					card("其他", moreRows),
					backupMsg ? h("p", { className: backupMsg.startsWith("✅") ? "imqb-note" : "imqb-note imqb-note--error" }, backupMsg) : null);
			})();

			const PLAY_TAG_ORDER = ["每日", "对战", "随机", "互动", "账户", "工具"];
			const playPane = (0, react.createElement)("div", { className: "imqb-stack" },
				(0, react.createElement)("div", { className: "imqb-pane-head" },
					(0, react.createElement)("h4", { className: "imqb-pane-title" }, "玩法面板"),
					(0, react.createElement)("span", { className: "imqb-count" }, PLAY_ITEMS.length + " 个"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm",
						onClick: () => { void copyPlayCmd("/玩法"); },
					}, "复制 /玩法"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
						variant: "outline", size: "sm",
						onClick: () => { void copyPlayCmd(PLAY_ITEMS.map((x) => x[0]).join(" ")); },
					}, "复制全部")),
				(0, react.createElement)("p", { className: "imqb-pane-desc" },
					"在群里发这些命令就能玩。点任意一项复制命令，回群粘贴即可；积分全玩法共用同一本账。常用玩法已按「每日 → 对战 → 随机 → 互动 → 账户 → 工具」排好。"),
				playMsg ? (0, react.createElement)("p", { className: "imqb-mgmt-msg" }, playMsg) : null,
				...PLAY_TAG_ORDER.map((tag) => {
					const list = PLAY_ITEMS.filter((x) => x[2] === tag);
					if (list.length === 0) return null;
					return (0, react.createElement)("div", { key: tag, className: "imqb-playGroup" },
						(0, react.createElement)("div", { className: "imqb-playGroupTitle" }, tag + "（" + list.length + "）"),
						(0, react.createElement)("div", { className: "imqb-play" },
							list.map(([cmd, desc, tg]) => (0, react.createElement)("button", {
								key: cmd, type: "button",
								className: "imqb-play-item" + (playCopied === cmd ? " imqb-play-item--copied" : ""),
								title: "点击复制 " + cmd,
								onClick: () => { void copyPlayCmd(cmd); },
							},
								(0, react.createElement)("span", { className: "imqb-play-top" },
									(0, react.createElement)("code", { className: "imqb-play-cmd" }, cmd),
									(0, react.createElement)("span", { className: "imqb-play-tag" }, tg)),
								(0, react.createElement)("span", { className: "imqb-play-desc" }, desc),
								(0, react.createElement)("span", { className: "imqb-play-copy" }, playCopied === cmd ? "已复制 ✓" : "点击复制")))));
				}),
				(0, react.createElement)("div", { className: "miuix-card" },
					(0, react.createElement)("div", { className: "miuix-sectionLabel" }, "把常用玩法放到 QQ 单聊菜单"),
					(0, react.createElement)("p", { className: "imqb-note" }, "QQ 官方单聊菜单最多 10 项，可在「连接 › QQ 官方 › 配置」里一键写入推荐菜单（玩法/签到/抽签/猜拳/掷骰/抽卡/宝箱/红包/积分/排行榜）。"),
					(0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", onClick: () => goTo("connect", "qq") }, "去 QQ 菜单设置")));

			/* ── 方案 B：5 域外壳 ── */
			const currentDomain = SECTIONS.find((x) => x[0] === section) || ["", section];
			const currentPages = SUBTABS[section] || [];
			const currentPageLabel = (currentPages.find(([id]) => id === tab) || ["", tab.startsWith("cfg-") ? (CONFIG_CATEGORY_LABEL[tab.slice(4)] || "配置") : (PLATFORM_TAB_LABEL[tab] || tab)])[1];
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
			/** 底部 Tab 图标：只有导航栏用图标，页面内容不放装饰图标 */
			const DOMAIN_DOCK_ICON_NAMES = { home: "home", connect: "connect", modules: "module", settings: "gear" };
			const dockIcon = (id) => h("span", { className: "bpx-bottomIcon", "aria-hidden": true }, h(BnnIcon, { name: DOMAIN_DOCK_ICON_NAMES[id] || "home", size: 20 }));
			const DOCK_LABEL = { home: "主页", connect: "连接", modules: "模块", settings: "设置" };
			const showSaveBar = tab.startsWith("cfg-") || (section === "settings" && tab === "settings" && searchQuery.trim().length > 0);
			const bottomBar = bottomCollapsed ? null : h("nav", { className: "bpx-bottom", "aria-label": "一级导航" },
				DOMAINS.map(([id]) => h("button", {
					key: id, type: "button",
					className: "bpx-bottomBtn" + (section === id ? " bpx-bottomBtn--active" : ""),
					"aria-current": section === id ? "page" : undefined,
					onClick: () => switchSection(id),
				}, dockIcon(id), h("span", { className: "bpx-bottomLabel" }, DOCK_LABEL[id] || id))));
			const bottomCollapseBtn = !bottomCollapsed && !showSaveBar ? h("button", {
				type: "button", className: "bpx-bottomCollapse", title: "收起底部导航", "aria-label": "收起底部导航",
				onClick: () => { setChromeHidden(false); setBottomCollapsed(true); },
			}, h(BnnIcon, { name: "chevronDown", size: 16 })) : null;
			const showSearch = section === "settings" && tab === "settings";
			const cmdBar = h("div", { className: "bpx-cmdBar", role: "search" },
				h("span", { className: "miuix-searchIcon", "aria-hidden": true }, h(BnnIcon, { name: "search", size: 18 })),
				h("input", {
					id: "bnn-global-search", className: "bpx-cmdBarInput", type: "search",
					placeholder: "搜索设置项", "aria-label": "搜索配置项",
					value: searchQuery,
					onChange: (ev) => { setSearchQuery(String(ev.currentTarget.value)); },
				}),
				searchQuery
					? h("button", { type: "button", className: "bpx-cmdBarClear", onClick: () => setSearchQuery("") }, "清除")
					: h("span", { className: "bpx-cmdBarKey" }, "⌘ K"));
			const heroTitle = section === "home" && tab === "status" ? "BnnBot" : currentPageLabel;
			const heroActions = section === "modules"
				? [
					h("button", { key: "install", type: "button", className: "miuix-topIcon", "aria-label": "安装模块", title: "安装模块", onClick: () => { resetInstall(); setInstallOpen(true); } }, h(BnnIcon, { name: "download", size: 22 })),
					h("button", { key: "search", type: "button", className: "miuix-topIcon" + (moduleSearchOpen ? " miuix-topIcon--active" : ""), "aria-label": "搜索模块", title: "搜索模块", onClick: () => setModuleSearchOpen((v) => !v) }, h(BnnIcon, { name: "search", size: 22 })),
					h("button", { key: "sort", type: "button", className: "miuix-topIcon", "aria-label": "切换排序", title: moduleSortMode === 0 ? "按默认排序" : moduleSortMode === 1 ? "按名称排序" : "按启用状态排序", onClick: () => setModuleSortMode((v) => (v + 1) % 3) }, h(BnnIcon, { name: "sort", size: 22 })),
					status.reload && status.reload.enabled ? h("button", { key: "dev-reload", type: "button", className: "miuix-topIcon", "aria-label": "软重载模块", title: "dev-only：重建模块注册表", disabled: reloadBusy, onClick: () => { void devSoftReload(); } }, h(BnnIcon, { name: "refresh", size: 22 })) : null,
				]
				: [
					h("button", { key: "reload", type: "button", className: "miuix-topIcon", "aria-label": "重载插件", title: "重载 UI 及插件", onClick: () => { void reloadPluginAndRefresh("✅ 插件已重载，界面已刷新", "❌ 重载失败：插件未返回"); } }, h(BnnIcon, { name: "refresh", size: 22 })),
					h("button", { key: "help", type: "button", className: "imqb-guideLink miuix-topIcon", "aria-label": "使用引导", title: "使用引导", onClick: () => setGuideOpen(true) }, h(BnnIcon, { name: "help", size: 22 })),
				];
			const inPlatformDetail = section === "connect" && PLATFORM_PAGES.includes(tab);
			const inConfigDetail = tab.startsWith("cfg-");
			const showBack = inPlatformDetail || inConfigDetail || (section === "settings" && tab !== "settings");
			const goBack = () => {
				if (inPlatformDetail) { setSection("connect"); setTab("platform-hub"); return; }
				setSection("settings"); setTab("settings");
			};
			const topbar = h("header", { className: "bpx-topbar" },
				h("div", { className: "miuix-heroHead" },
					showBack ? h("button", { type: "button", className: "miuix-heroBack", "aria-label": "返回", title: "返回", onClick: goBack },
						h(BnnIcon, { name: "back", size: 26 })) : null,
					h("h1", { className: "miuix-heroTitle bpx-brandName" }, heroTitle)),
				h("div", { className: "miuix-heroActions" }, heroActions));
			const unboundBanner = bind.state?.phase === "bound" ? null : h("div", { className: "bpx-banner imqb-notice imqb-notice--warn" },
				h("span", { className: "bpx-bannerText" }, "还没绑定 QQ 机器人。先到「连接 / QQ 官方」扫码或填凭据，模块与命令才会开始工作。"),
				h(_deepseek_ai_dsh_client_ui_primitives.Button, { variant: "primary", size: "sm", onClick: () => goTo("platform", "qq") }, "去绑定"));
			return (0, react.createElement)("div", { className: "imqb-console bpx-console" + (chromeHidden ? " bpx-chrome-hidden" : ""), "data-bnn-panel": true },
				topbar,
				h("div", { className: "bpx-shell" }, rail,
					h("main", { className: "bpx-main" },
						(showSearch ? cmdBar : null), unboundBanner, subTabBar,
						h("div", { className: "imqb-panes", key: "panes-" + uiVersion },
							h("div", { className: paneWrapClass("platform-hub"), style: { display: tab === "platform-hub" ? "" : "none" } },
								tab === "platform-hub" ? h(BnnPlatformHub, { status: snapshot.status, onRefresh: () => { void snapshot.reload(); }, onOpen: (pid) => goTo("connect", pid) }) : null),
							h("div", { className: paneWrapClass("status"), style: { display: tab === "status" ? "" : "none" } }, tab === "status" ? overviewPane : null),
							...["qq", "onebot11", "telegram", "satori", "discord", "matrix"].map((pid) => h("div", {
								key: "platform-" + pid, className: paneWrapClass(pid), style: { display: tab === pid ? "" : "none" },
							}, seen(pid) ? h(BnnPlatformSection, { id: pid, label: PLATFORM_TAB_LABEL[pid] || pid, subtab: platformTab, official: pid === "qq" ? official : null }) : null)),
							h("div", { className: paneWrapClass("config"), style: { display: tab.startsWith("cfg-") ? "" : "none" } },
								tab.startsWith("cfg-") ? h(BnnSettingsIndex, {
									key: "cfg-" + tab,
									fixedGroup: tab.slice(4),
									pageTitle: CONFIG_CATEGORY_LABEL[tab.slice(4)] || "配置",
									pageDesc: CONFIG_CATEGORY_DESC[tab.slice(4)] || "",
								}) : null),
							h("div", { className: paneWrapClass("settings"), style: { display: tab === "settings" ? "" : "none" } },
								seen("settings") ? (searchQuery.trim() ? h(BnnSettingsIndex, { pageTitle: "设置", pageDesc: "搜索结果", query: searchQuery }) : settingsHomePane) : null),
							h("div", { className: paneWrapClass("modules"), style: { display: tab === "modules" ? "" : "none" } }, seen("modules") ? modulesPane : null),
							h("div", { className: paneWrapClass("persona"), style: { display: tab === "persona" ? "" : "none" } },
								seen("persona") ? h(BnnPersonaSection) : null),
							h("div", { className: paneWrapClass("knowledge"), style: { display: tab === "knowledge" ? "" : "none" } },
								seen("knowledge") ? h(BnnKnowledgeSection) : null),
							h("div", { className: paneWrapClass("memory"), style: { display: tab === "memory" ? "" : "none" } },
								seen("memory") ? h(BnnDataSection, { snapshot }) : null),
							h("div", { className: paneWrapClass("cost"), style: { display: tab === "cost" ? "" : "none" } },
								seen("cost") ? h(BnnCostSection) : null),
							h("div", { className: paneWrapClass("extensions"), style: { display: tab === "extensions" ? "" : "none" } },
								seen("extensions") ? h(BnnExtensionsSection) : null),
							h("div", { className: paneWrapClass("integrations"), style: { display: tab === "integrations" ? "" : "none" } },
								seen("integrations") ? h(BnnIntegrationsSection) : null),
							h("div", { className: paneWrapClass("play"), style: { display: tab === "play" ? "" : "none" } },
								seen("play") ? playPane : null),
							h("div", { className: paneWrapClass("tasks"), style: { display: tab === "tasks" ? "" : "none" } },
								seen("tasks") ? h(BnnTasksSection) : null),
							h("div", { className: paneWrapClass("features"), style: { display: tab === "features" ? "" : "none" } },
								seen("features") ? h(BnnFeaturesSection) : null),
							h("div", { className: paneWrapClass("tools"), style: { display: tab === "tools" ? "" : "none" } },
								seen("tools") ? h(BnnToolsSection) : null),
							h("div", { className: paneWrapClass("rules"), style: { display: tab === "rules" ? "" : "none" } },
								seen("rules") ? h(BnnRulesSection) : null),
							h("div", { className: paneWrapClass("owners"), style: { display: tab === "owners" ? "" : "none" } },
								seen("owners") ? h(BnnOwnerSection) : null),
							h("div", { className: paneWrapClass("paths"), style: { display: tab === "paths" ? "" : "none" } },
								seen("paths") ? h(BnnPathsSection) : null),
							h("div", { className: paneWrapClass("runtime"), style: { display: tab === "runtime" ? "" : "none" } },
								seen("runtime") ? h(BnnLogsSection) : null),
						),
						h(ConfigSaveBar, { currentLabel: currentDomain[1], showBar: showSaveBar }), guideOpen ? h(OnboardingGuide, { onClose: closeGuide, goTo, bindState: bind, notify }) : null,
						installModal, detailModal, modCfgModal, removeModal, h(BnnToastHost))),
				bottomBar, bottomCollapseBtn);
		}
		//#endregion
