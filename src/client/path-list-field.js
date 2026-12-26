		//#region src/client/path-list-field.ts
		/**
		* 目录清单字段 — 已添加的目录逐条展示，底部单行输入追加。
		*
		* 相比多行文本框：一条目录一行、可单独移除，不必在长文本里定位；
		* 格式错误在输入处就地提示，不用等到保存才被服务端拒绝。
		*
		* 交互：输入后回车或点「添加」追加；输入框内的回车只做追加，不会触发表单保存。
		* 校验规则与服务端一致（见 config-form-state.ts 的 extraRootError）。
		*/
		function PathListField({ id, label, values, placeholder = "", disabled = false, help, broadWarning, onChange }) {
			const [draft, setDraft] = (0, react.useState)("");
			const [error, setError] = (0, react.useState)(null);
			const inputRef = (0, react.useRef)(null);
			const errorId = (0, react.useId)();
			const add = () => {
				const value = draft.trim();
				if (value === "") return;
				const next = addExtraRoot(values, value);
				if (next.error !== null) {
					setError(next.error);
					return;
				}
				onChange(next.roots);
				setDraft("");
				setError(null);
				inputRef.current?.focus();
			};
			const onKeyDown = (event) => {
				if (event.key !== "Enter") return;
				event.preventDefault();
				add();
			};
			const hasBroad = values.some(isBroadRoot);
			return (0, react.createElement)("div", { className: "imqb-cfg-field" + (hasBroad ? " imqb-cfg-field--danger" : "") }, (0, react.createElement)("label", {
				className: "imqb-cfg-label",
				htmlFor: id
			}, label), values.length === 0 ? null : (0, react.createElement)("ul", {
				className: "imqb-list",
				"aria-label": label
			}, values.map((path) => (0, react.createElement)("li", {
				className: "imqb-listItem",
				key: path
			}, (0, react.createElement)("code", {
				className: "imqb-listItemPath",
				title: path
			}, path), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "ghost",
				size: "sm",
				type: "button",
				disabled,
				className: "imqb-listRemove",
				"aria-label": `移除目录 ${path}`,
				title: "移除",
				onClick: () => {
					onChange(values.filter((entry) => entry !== path));
					setError(null);
				}
			}, "移除")))), (0, react.createElement)("div", { className: "imqb-listAdd" }, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Input, {
				ref: inputRef,
				id,
				value: draft,
				placeholder,
				disabled,
				className: "imqb-listInput",
				autoComplete: "off",
				spellCheck: false,
				"aria-invalid": error === null ? void 0 : true,
				"aria-describedby": error === null ? void 0 : errorId,
				onChange: (event) => {
					setDraft(event.target.value);
					if (error !== null) setError(null);
				},
				onKeyDown
			}), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.Button, {
				variant: "outline",
				size: "sm",
				type: "button",
				disabled: disabled || draft.trim() === "",
				onClick: add
			}, "添加")), error === null ? null : (0, react.createElement)("p", {
				className: "imqb-listError",
				id: errorId,
				role: "alert"
			}, error), hasBroad && broadWarning !== void 0 ? (0, react.createElement)("p", {
				className: "imqb-cfg-hint imqb-listWarning",
				role: "alert"
			}, broadWarning) : help === void 0 ? null : (0, react.createElement)("p", { className: "imqb-cfg-hint" }, help));
		}
		//#endregion
