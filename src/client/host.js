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
