		//#region src/client/icons.ts
		/**
		 * Miuix 风格图标集：除 BnnBot 品牌图标外，面板内图标统一使用 24x24 线性图标
		 * （stroke 1.75、圆角端点、无填充），视觉对齐 compose-miuix-ui/miuix 的 Symbol 图标。
		 */
		const BNN_ICON_PATHS = {
			home: ["M4 10.5 12 4l8 6.5", "M6 9.6V20h12V9.6", "M10 20v-5h4v5"],
			connect: ["M9 3v4M15 3v4", "M7 7h10v4a5 5 0 0 1-10 0V7Z", "M12 16v5"],
			chat: ["M20 11.5a7.5 7.5 0 0 1-11 6.6L4 19.5l1.4-4.6A7.5 7.5 0 1 1 20 11.5Z", "M8.5 11h7M8.5 14h4"],
			content: ["M5.5 3.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z", "M15.5 3.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z", "M5.5 13.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z", "M15.5 13.5h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z"],
			system: ["M4 7h6M14 7h6M4 17h4M12 17h8", "M12 4.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z", "M10 14.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z"],
			power: ["M12 3v9", "M6.4 6.4a8 8 0 1 0 11.2 0"],
			download: ["M12 3v12", "m7 11 5 5 5-5", "M5 20h14"],
			search: ["M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Z", "m16.5 16.5 4 4"],
			sort: ["M7 5v14M7 19l-3-3M7 5l3 3M17 19V5M17 5l-3 3M17 19l3-3"],
			check: ["m5 12 4.5 4.5L19 7"],
			checkCircle: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "m8 12 2.5 2.5L16 9"],
			plus: ["M12 5v14M5 12h14"],
			gear: ["M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z", "M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"],
			robot: ["M6 7h12a2 2 0 0 1 2 2v7a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a2 2 0 0 1 2-2Z", "M12 7V4", "M12 2.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z", "M9 11h.01M15 11h.01", "M9.5 14.5h5"],
			chart: ["M4 19V5M4 19h16", "m7 15 4-4 3 2 5-6"],
			sliders: ["M4 7h16M4 17h16", "M9 4.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z", "M15 14.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4Z"],
			folder: ["M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"],
			tag: ["M20 13 13 20l-9-9V4h7l9 9Z", "M7.5 7.5h.01"],
			code: ["m8 8-4 4 4 4M16 8l4 4-4 4M13 5l-2 14"],
			trash: ["M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6"],
			help: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "M9.5 9a2.5 2.5 0 1 1 4.2 1.8c-.9.7-1.7 1.1-1.7 2.2", "M12 17h.01"],
			back: ["m15 5-7 7 7 7"],
			shield: ["M12 3 4 6v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V6l-8-3Z", "m9 12 2 2 4-4"],
			users: ["M12 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z", "M5 21a7 7 0 0 1 14 0"],
			user: ["M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z", "M4 21a8 8 0 0 1 16 0"],
			clock: ["M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z", "M12 7v5l3 2"],
			spark: ["m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3Z"],
			sparkles: ["m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"],
			phone: ["M8 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z", "M11 18h2"],
			copy: ["M9 9h10v10H9z", "M5 15V5h10"],
			chevronDown: ["m6 9 6 6 6-6"],
			chevronRight: ["m9 6 6 6-6 6"],
			qq: ["M8 4h8a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4Z", "M9 10h.01M15 10h.01", "M9.5 14h5"],
			onebot: ["M9 3v4M15 3v4", "M7 7h10v4a5 5 0 0 1-10 0V7Z", "M12 16v5"],
			telegram: ["m21 4-3 16-7-5-4 3 1-5L21 4Z", "m8 13 9-6"],
			satori: ["M12 3v3M12 18v3M3 12h3M18 12h3", "M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
			discord: ["M8 5c3-1 5-1 8 0l2 5c1 4-1 7-3 8l-1-2c-1 .5-2 .5-4 0l-1 2c-2-1-4-4-3-8l2-5Z", "M9.5 11h.01M14.5 11h.01"],
			matrix: ["M5 5v14M19 5v14", "M5 5h4M15 5h4M5 19h4M15 19h4", "M9 9h6v6H9z"],
			module: ["M5.5 3.5h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z", "M14.5 3.5h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z", "M5.5 12.5h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z", "M14.5 12.5h4a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Z"],
			database: ["M12 3C7 3 3 4.6 3 6.6v10.8C3 19.4 7 21 12 21s9-1.6 9-3.6V6.6C21 4.6 17 3 12 3Z", "M3 6.6C3 8.6 7 10 12 10s9-1.4 9-3.4", "M3 12c0 2 4 3.4 9 3.4s9-1.4 9-3.4"],
			wave: ["M4 12c2-4 4-4 6 0s4 4 6 0 4-4 4 0", "M4 17c2-4 4-4 6 0s4 4 6 0 4-4 4 0"],
			alert: ["M12 4 2.8 20h18.4L12 4Z", "M12 9v5M12 17h.01"],
			close: ["M6 6l12 12M18 6 6 18"],
			refresh: ["M20 11a8 8 0 0 0-14.5-4.5L4 8", "M4 4v4h4", "M4 13a8 8 0 0 0 14.5 4.5L20 16", "M20 20v-4h-4"],
			lock: ["M7 10V7a5 5 0 0 1 10 0v3", "M5 10h14v10H5z"],
			eye: ["M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z", "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"],
			file: ["M6 3h8l4 4v14H6z", "M14 3v4h4"],
			link: ["M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1", "M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"],
			info: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z", "M12 11v5M12 8h.01"],
			grid: ["M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"],
			pulse: ["M3 12h4l2-5 4 10 2-5h6"],
		};
		/** 统一 Miuix 图标渲染：除 BnnBot 品牌图标外，所有图标都走这里。 */
		function BnnIcon({ name, size = 20, className = "", title = "", ...rest }) {
			const paths = BNN_ICON_PATHS[name] || BNN_ICON_PATHS.module;
			const props = { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round", className: "bnn-icon" + (className ? " " + className : ""), ...rest };
			if (title) { props.role = "img"; props["aria-label"] = title; } else { props["aria-hidden"] = true; }
			return (0, react.createElement)("svg", props,
				title ? (0, react.createElement)("title", null, title) : null,
				...paths.map((d, i) => (0, react.createElement)("path", { key: i, d })));
		}
		//#endregion
