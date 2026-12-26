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
