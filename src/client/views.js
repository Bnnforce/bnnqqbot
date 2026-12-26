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
			// 无论从主面板还是「设置 → BnnBot」进入，都套同一层滚动容器：
			// 否则设置页入口没有 .imqb-pluginPage，底部 Dock/保存栏会被宿主容器截断。
			return (0, react.createElement)(BnnPage, null, (0, react.createElement)(BnnSection, { official }));
		}
		/** 主面板页面：完整视图（plugins.detail.actions 的跳转目标） */
		function QQBotPage() {
			return (0, react.createElement)(QQBotView);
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
		/** 记忆管理侧栏图标：Miuix 数据库线性图标 */
		function MemorySidebarIcon({ size = 16 }) {
			return (0, react.createElement)(BnnIcon, { name: "database", size });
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
			return (0, react.createElement)(BnnIcon, { name: "robot", size: 24 });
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
