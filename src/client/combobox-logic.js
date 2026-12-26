		//#region src/client/combobox-logic.ts
		/**
		* 按宿主声明的输入模态判定模型的图片输入能力。
		* `inputModalities` 缺省表示宿主未声明；显式给出但不含 image 表示明确不支持。
		*/
		function visionCapabilityOf(inputModalities) {
			if (inputModalities === void 0) return "unknown";
			return inputModalities.includes("image") ? "image" : "text";
		}
		/**
		* 模型目录 → 下拉候选：值为「提供方/模型」，id 作次展示，按提供方分组、保持目录原序。
		* 对话模型与视觉模型共用这一套，两个选择器的分组与顺序因此始终一致。
		*
		* @param markVisionCapability 在次展示末尾标注图片输入能力（视觉模型用）
		*/
		function buildCatalogOptions(providers, markVisionCapability) {
			return providers.flatMap((provider) => provider.models.map((model) => {
				const ref = `${provider.id}/${model.id}`;
				let hint = ref;
				if (markVisionCapability) {
					const capability = visionCapabilityOf(model.inputModalities);
					if (capability === "image") hint = `${ref} · 支持图片`;
					else if (capability === "text") hint = `${ref} · 不支持图片`;
				}
				return {
					value: ref,
					label: model.name,
					hint,
					group: provider.name,
					...(model.reasoning ? { reasoning: model.reasoning } : {})
				};
			}));
		}
		/** 对话模型的下拉候选 */
		function chatModelOptions(providers) {
			return buildCatalogOptions(providers, false);
		}
		/**
		 * 思考强度候选：优先用模型自己在目录里声明的 efforts；
		 * 目录没声明时按常见 low/medium/high 兜底（不支持的提供方会忽略或报错，提示里说明）。
		 */
		function reasoningEffortChoices(choices, modelRef) {
			const hit = (choices || []).find((option) => option.value === modelRef);
			const declared = hit && hit.reasoning && Array.isArray(hit.reasoning.efforts)
				? hit.reasoning.efforts.filter((e) => e && e.id)
				: [];
			const fallback = [{ id: "low", name: "低" }, { id: "medium", name: "中" }, { id: "high", name: "高" }];
			const list = declared.length > 0 ? declared : fallback;
			const options = [{ value: "", label: "默认" }];
			for (const e of list) options.push({ value: String(e.id), label: String(e.name || e.id) });
			if (!hit) return { options, help: "先选模型；思考强度由模型/提供方决定，留空跟随默认。" };
			if (declared.length === 0) return { options, help: "模型目录未声明思考强度，按常见 low / medium / high 提供；不支持的模型可能被提供方忽略或报错。" };
			return { options, help: "由模型目录声明；留空跟随模型默认（当前模型可选 " + declared.map((e) => String(e.name || e.id)).join(" / ") + "）。" };
		}
		/**
		* 视觉模型的下拉候选：与对话模型同样的分组与顺序，只在次展示里标注图片输入能力。
		*
		* 明确不支持的只标注、不禁用：宿主模型配置界面不暴露 `input` 字段，经界面添加的视觉模型
		* 可能仍声明为纯文本，插件启动时会把 `input` 补成 `[text, image]`。
		*/
		function visionModelOptions(providers) {
			return buildCatalogOptions(providers, true);
		}
		/** 按输入过滤选项：label / value / hint 大小写不敏感包含匹配 */
		function filterComboboxOptions(options, query) {
			const q = query.trim().toLowerCase();
			if (q === "") return [...options];
			return options.filter((option) => `${option.label} ${option.value} ${option.hint ?? ""}`.toLowerCase().includes(q));
		}
		/** 高亮位移（循环、跳过禁用项）；无可选项返回 -1 */
		function moveHighlight(options, current, delta) {
			const enabled = options.flatMap((option, index) => option.disabled === true ? [] : [index]);
			if (enabled.length === 0) return -1;
			if (current < 0) return delta === 1 ? enabled[0] : enabled[enabled.length - 1];
			const position = enabled.indexOf(current);
			return enabled[position < 0 ? 0 : (position + delta + enabled.length) % enabled.length];
		}
		/**
		* 展开时的可见行。
		*
		* `query === null` 表示本次展开用户尚未输入——显示全部选项（含「继承」空项），
		* 高亮定位当前值；只有主动输入后才按输入过滤。避免"选完值再次展开只剩该项"。
		*/
		function comboboxRows(options, inheritLabel, query) {
			const all = inheritLabel === void 0 ? [...options] : [{
				value: "",
				label: inheritLabel
			}, ...options];
			return query === null ? all : filterComboboxOptions(all, query);
		}
		//#endregion
