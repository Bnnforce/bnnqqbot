		//#region src/shared/message-handling-mode.ts
		/**
		* 枚举值单一来源：config schema、服务端 configSet 校验、client 草稿校验
		* 共用这一份，新增取值时三处同步生效。
		*/
		const MESSAGE_HANDLING_MODES = ["queue", "interrupt"];
		//#endregion
