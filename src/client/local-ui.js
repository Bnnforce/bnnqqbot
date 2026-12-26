		//#region src/client/local-ui.ts
		/**
		 * 本地基础控件：不 require Harness Client 包，按 UI 规范用宿主主题令牌实现。
		 * 仅覆盖本插件用到的 Button / Input / Switch / SegmentedControl / Modal / DisclosureRow。
		 */
		const BnnButton = ({ variant = "outline", size = "sm", disabled = false, onClick, className = "", children, type = "button", ...rest }) =>
			h("button", { ...rest, type, disabled, onClick, className: "bnn-uiBtn bnn-uiBtn--" + variant + " bnn-uiBtn--" + size + (className ? " " + className : "") }, children);
		const BnnInput = ({ className = "", ...rest }) => h("input", { ...rest, className: "bnn-uiInput" + (className ? " " + className : "") });
		const BnnSwitch = ({ label = "", checked = false, disabled = false, onChange, id, className = "" }) =>
			h("button", {
				type: "button", role: "switch", "aria-checked": checked === true, "aria-label": label || undefined, id, disabled,
				className: "bnn-uiSwitch" + (checked === true ? " bnn-uiSwitch--on" : "") + (className ? " " + className : ""),
				onClick: () => { if (!disabled) onChange?.(checked !== true); },
			}, h("span", { className: "bnn-uiSwitchThumb" }));
		const BnnSegmented = ({ value, options = [], onChange, label, id, disabled = false, className = "" }) => {
			const items = options.map((o) => (typeof o === "string" ? { label: o, value: o } : o));
			return h("div", { className: "bnn-uiSegmented" + (className ? " " + className : ""), role: "group", "aria-label": label || undefined, id },
				items.map((it) => {
					const active = String(it.value) === String(value);
					return h("button", {
						key: String(it.value), type: "button", role: "radio", "aria-checked": active, disabled,
						className: "bnn-uiSegBtn" + (active ? " bnn-uiSegBtn--active" : ""),
						onClick: () => { if (!disabled && !active) onChange?.(it.value); },
					}, it.label ?? it.value);
				}));
		};
		const BnnModal = ({ open, onClose, title, description, closeLabel = "关闭", footer, className = "", children }) => {
			(0, react.useEffect)(() => {
				if (!open) return;
				const onKey = (event) => { if (event.key === "Escape") onClose?.(); };
				document.addEventListener("keydown", onKey);
				return () => document.removeEventListener("keydown", onKey);
			}, [open, onClose]);
			if (!open) return null;
			return h("div", { className: "bnn-uiModalBackdrop", onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.(); } },
				h("div", { className: "bnn-uiModal " + className, role: "dialog", "aria-modal": "true", "aria-label": title || undefined },
					h("div", { className: "bnn-uiModalHead" },
						h("h3", { className: "bnn-uiModalTitle" }, title),
						h("button", { type: "button", className: "bnn-uiModalClose", "aria-label": closeLabel, onClick: onClose }, "×")),
					description ? h("p", { className: "bnn-uiModalDesc" }, description) : null,
					h("div", { className: "bnn-uiModalBody" }, children),
					footer ? h("div", { className: "bnn-uiModalFoot" }, footer) : null));
		};
		const BnnDisclosureRow = ({ title, icon, open = false, onToggle, children, className = "" }) =>
			h("div", { className: "bnn-uiDisclosure " + className },
				h("button", { type: "button", className: "bnn-uiDisclosureHead", "aria-expanded": open === true, onClick: onToggle },
					icon ? h("span", { className: "bnn-uiDisclosureIcon", "aria-hidden": true }, icon) : null,
					h("span", { className: "bnn-uiDisclosureTitle" }, title),
					h("span", { className: "bnn-uiChevron" + (open === true ? " bnn-uiChevron--open" : ""), "aria-hidden": true }, "›")),
				open === true ? h("div", { className: "bnn-uiDisclosureBody" }, children) : null);
		const _deepseek_ai_dsh_client_ui_primitives = {
			Button: BnnButton, Input: BnnInput, Switch: BnnSwitch,
			SegmentedControl: BnnSegmented, Modal: BnnModal, DisclosureRow: BnnDisclosureRow,
		};
		//#endregion
