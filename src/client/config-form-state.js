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
			"discordBotToken",
			"matrixHomeserver",
			"matrixAccessToken",
			"matrixUserId",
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
			"imageGen",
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
		/** 与 ConfigSchema 的 imageGen 默认值一致（默认关闭） */
		const DEFAULT_IMAGEGEN = {
			enabled: false,
			baseUrl: "",
			apiKey: "",
			model: "",
			size: "1024x1024",
			timeoutMs: 60000,
			maxPerDay: 10
		};
		/** 与 ConfigSchema 的 vision 默认值一致（默认开启、未选模型） */
		const DEFAULT_VISION = {
			enabled: true,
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
		const DEFAULT_KNOWLEDGE = { autoScan: true, embeddingEnabled: false, embeddingBaseUrl: "", embeddingApiKey: "", embeddingModel: "", embeddingTimeoutMs: 20000 };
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
			if (form.imageGen !== void 0) normalized.imageGen = {
				enabled: form.imageGen.enabled === true,
				baseUrl: String(form.imageGen.baseUrl ?? "").trim(),
				apiKey: String(form.imageGen.apiKey ?? "").trim(),
				model: String(form.imageGen.model ?? "").trim(),
				size: String(form.imageGen.size ?? DEFAULT_IMAGEGEN.size).trim() || DEFAULT_IMAGEGEN.size,
				timeoutMs: Number(form.imageGen.timeoutMs ?? DEFAULT_IMAGEGEN.timeoutMs),
				maxPerDay: Number(form.imageGen.maxPerDay ?? DEFAULT_IMAGEGEN.maxPerDay)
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
				autoScan: form.knowledge.autoScan !== false,
				embeddingEnabled: form.knowledge.embeddingEnabled === true,
				embeddingBaseUrl: String(form.knowledge.embeddingBaseUrl ?? "").trim(),
				embeddingApiKey: String(form.knowledge.embeddingApiKey ?? "").trim(),
				embeddingModel: String(form.knowledge.embeddingModel ?? "").trim(),
				embeddingTimeoutMs: Number(form.knowledge.embeddingTimeoutMs ?? DEFAULT_KNOWLEDGE.embeddingTimeoutMs)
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
				satori: lines(Array.isArray(form.ownersByPlatform?.satori) ? form.ownersByPlatform.satori : []),
				discord: lines(Array.isArray(form.ownersByPlatform?.discord) ? form.ownersByPlatform.discord : []),
				matrix: lines(Array.isArray(form.ownersByPlatform?.matrix) ? form.ownersByPlatform.matrix : [])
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
				if (fields.platform !== void 0 && !["qq", "onebot11", "telegram", "satori", "discord", "matrix", "none"].includes(String(fields.platform))) return false;
				if (fields.platformsManaged !== void 0 && typeof fields.platformsManaged !== "boolean") return false;
				if (fields.platforms !== void 0) {
					if (fields.platforms === null || typeof fields.platforms !== "object" || Array.isArray(fields.platforms)) return false;
					for (const pid of ["qq", "onebot11", "telegram", "satori", "discord", "matrix"]) {
						const block = fields.platforms[pid];
						if (block === void 0) continue;
						if (block === null || typeof block !== "object" || Array.isArray(block)) return false;
						if (block.enabled !== void 0 && typeof block.enabled !== "boolean") return false;
						if (block.owners !== void 0 && (!Array.isArray(block.owners) || !block.owners.every((x) => typeof x === "string"))) return false;
						for (const k of ["wsUrl", "token", "selfId", "botToken"]) if (block[k] !== void 0 && typeof block[k] !== "string") return false;
					}
				}
				for (const key of ["onebotWsUrl", "onebotToken", "telegramBotToken", "satoriWsUrl", "satoriToken", "discordBotToken", "matrixHomeserver", "matrixAccessToken", "matrixUserId"]) if (fields[key] !== void 0 && typeof fields[key] !== "string") return false;
				const ownersByPlatform = fields.ownersByPlatform;
				if (ownersByPlatform !== void 0) {
					if (ownersByPlatform === null || typeof ownersByPlatform !== "object" || Array.isArray(ownersByPlatform)) return false;
					for (const key of ["qq", "onebot11", "telegram", "satori", "discord", "matrix"]) if (ownersByPlatform[key] !== void 0 && (!Array.isArray(ownersByPlatform[key]) || !ownersByPlatform[key].every((entry) => typeof entry === "string"))) return false;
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
