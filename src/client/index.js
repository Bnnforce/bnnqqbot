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
				const stopFreshness = watchClientFreshness();
				const retainStyles = installBindPanelStyles();
				wireSeats(ctx, dispose);
				return () => {
					stopFreshness();
					retainStyles();
					dispose.run();
				};
			}, "im-qqbot-client.seats");
		}
		//#endregion
