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
