# 交付前审查记录

## 4.4.0（2026-12-26）— 全能二期

- [x] Discord / Matrix 适配器 + 六平台配置/面板页。
- [x] 多格式文档解析（DOCX/XLSX/PDF/HTML）进知识库（面板与 /知识 导入）。
- [x] 语音转写入站（宿主 speechToText，WAV）。
- [x] 图像生成配置/命令/工具（默认关闭，apiKey 不回显）。
- [x] 模块脚手架 + 模板文档 + 英文 README；备份恢复 UI。

## 4.3.0（2026-12-26）— 全能扩展

- [x] MCP 扩展（lib/mcp + 面板扩展页 + RPC）。
- [x] 成本看板（cost.js + llm 记账 + 面板模型与成本页）。
- [x] 轻量插件市场（本地索引 + 拉取 + sha256 校验安装/卸载）。
- [x] 知识库混合检索（BM25 + 向量余弦）与 HTML 导入。
- [x] 备份列表与恢复；面板 20 子页。

## 4.2.0（2026-12-26）— 引导向导 / 视觉读图 / 流式分段 / PC 保存栏

- [x] 手把手引导向导（平台/功能/人格/路径一键补全）。
- [x] 移除 qqbot_describe_image，入站直接带 image block，vision 默认开启。
- [x] 流式长回复按段 complete + 续发；PC 收起胶囊不再被隐藏。

## 4.1.1（2026-12-26）— 全量扫描

- [x] RPC 重复注册修复（共享 /api 拦截器 + channel 表 + method 分派）+ rpc-shared-host 断言。
- [x] 历史读 mtime 缓存 / addressee 缓存 TTL / generateText 空 prompt 守卫。
- [x] 死代码归档、缓存与临时文件清理。

## 4.1.0（2026-12-26）— 主动能力生活流基础设施与素材扩写

- [x] 生活流门面新增 interests / nowContext / recordActivity。
- [x] B站漫游人格话题池 + 擦边/低质硬过滤 + 提示词约束 + 记回生活流。
- [x] 心跳提示词注入当下状态/兴趣/人格语气。
- [x] 事件库/场景/场所/兴趣素材扩写。
- [x] 新增 proactive-life 断言，check 229/0。

## 4.0.20（2026-12-25）— 保存栏重新设计

- [x] 单行三段式保存栏（状态胶囊 / 重载 / 撤销 + 保存）。
- [x] 移除被压扁的旧样式，窄屏隐藏重载文字。

## 4.0.19（2026-12-25）— 数组字段 / 自动收起底栏 / 保存栏精简

- [x] 数组配置改胶囊编辑，去掉内滚 textarea。
- [x] 滚动自动收起 Dock 与保存栏，向上滚/到顶恢复。
- [x] 保存栏单行精简、与 Dock 间距缩短。

## 4.0.18（2026-12-25）— 滚动记忆隔离

- [x] 二级页不再继承一级页滚动；恢复/归零统一、恢复期间不自记。

## 4.0.17（2026-12-25）— 滚动记忆重做

- [x] document 捕获监听 + 内存缓存 + 内容就绪后延迟恢复 + 用户滚动守卫。
- [x] check 228/0、quality、client-render 通过。

## 4.0.16（2026-12-25）— 紧凑密度 / 多字体 / 滚动记忆 / 返回描框

- [x] 字号整体降一档，标题/正文/数字分字族。
- [x] 行高与间距收紧，设置首页分类重排。
- [x] 滚动按页面独立记忆（返回/切换/重载恢复原位）。
- [x] 返回按钮加描边与底框。
- [x] check 228/0、quality、client-render 通过。

## 4.0.14（2026-12-25）— 开关修复

- [x] 开关轨道/滑块圆角与开/关颜色修复。

## 4.0.13（2026-12-25）— 背景与动效补全

- [x] 面板透明透出官方背景；开关、选中、折叠动效补齐。
- [x] check 228/0、quality、client-render 通过。

## 4.0.12（2026-12-25）— 统一设计规范

- [x] 圆角令牌整体加大并统一到卡片/搜索条/Dock/保存栏/控件。
- [x] 字号收敛为六档；按钮高度、圆角、字重统一。
- [x] check 228/0、quality、client-render 通过。

## 4.0.11（2026-12-25）— 安装按钮与字号统一

- [x] 移除重复的悬浮安装按钮，安装入口只保留顶部图标与空态按钮；按钮恢复圆形/胶囊。
- [x] 全局面板字号统一五档（32/17/15/13/12）。
- [x] check 228/0、quality、client-render 通过。

## 4.0.10（2026-12-25）— 折叠与全局统一

- [x] 底部栏可收起为胶囊；保存栏按钮收敛。
- [x] 指引不再自动弹遮罩；平台页统一 Miuix 样式与二级页签。
- [x] 数值项补时间单位，主按钮对比度修复。

## 4.0.9（2026-12-25）— UI 清理与模块页重排

- [x] 去掉毛玻璃/遮罩/旧版残留样式，统一实色卡片与干净排版。
- [x] 模块页空态与卡片重排；设置/连接首页化简。
- [x] check 228/0、quality、client-render 通过。

## 4.0.8（2026-12-25）— 四栏导航 + 两级页面

- [x] 4 个一级域（主页/连接/模块/设置），Dock 4 项。
- [x] 设置/连接改为列表 → 详情的两级页面；设置项无图标。
- [x] 模块页按截图卡片重做；末尾时间/单位格式保持。
- [x] check 228/0、quality、client-render 通过。

## 4.0.7（2026-12-25）— HyperOS 卡片分组设置页 + 时间格式化

- [x] 设置页按 HyperOS/Miuix 卡片分组列表重做（彩色图标、无分割线、胶囊搜索）。
- [x] 时间/体积/时长统一人话单位；日志、任务、备份、模块列表接入。
- [x] check 228/0、quality、client-render（可读+min）通过。

## 4.0.6（2026-12-25）— 按预览稿对齐 Miuix 布局

- [x] 主页/设置/模块三页按 `UI预览/miuix-pages-preview.html` 布局实现。
- [x] 一级域与子页调整（主页单页、设置入系统域）；保存栏仅在配置页显示。
- [x] check 228/0、quality、client-render（可读+min）通过。

## 4.0.5（2026-12-25）— 移除 Harness Client 依赖，改用宿主主题令牌

- [x] 移除 `@deepseek-ai/dsh-client-ui-primitives` require；本地控件保留 role/aria/disabled/Escape 行为。
- [x] Miuix 主题令牌改为 `--dsw-alias-*` 映射，移除写死色值与暗色覆盖、硬编码字体。
- [x] check 228/0、client-render 通过。

## 4.0.4（2026-12-25）— 真·Miuix 主页与设置页

- [x] 主页替换为 Miuix 状态卡 + 信息行 + 平台分组列表；功能入口（刷新/备份/自检/诊断）保留。
- [x] 系统域新增「设置」子页，复用全部配置开关；子页数更新为 20。
- [x] check 228/0、client-render（可读+min）、quality 通过。

## 4.0.3（2026-12-25）— 客户端新鲜度守卫 + 布局修复

- [x] 客户端新鲜度守卫：页面启动 rev 与当前首页 graph 比对，变化整页刷新，解决 WebView 落后一版。
- [x] 真机修复：保存栏/Dock 不再重叠；平台入口改为 Miuix 分组行；品牌字标恢复。
- [x] check 228/0、build:check、client-render 通过。

## 4.0.2（2026-12-25）— HyperOS / Miuix 界面统一

- [x] 设计参考：compose-miuix-ui/miuix（Apache-2.0）；仅移植色彩令牌/排版/图标风格，无 Kotlin 运行时或源码复制；THIRD_PARTY 已署名。
- [x] 全局主题：`src/client/styles/miuix.css`；浅色 primary #3482FF / 深色 #277AF7，页面/卡片/分割线/文本令牌统一。
- [x] 图标：`BnnIcon` 图标集覆盖底部导航/平台/模块/状态/侧栏；BnnBot 品牌图标保留；DSH 原语图标替换。
- [x] 收起：Dock + 保存栏可收起为小胶囊，localStorage 记忆；保存栏仍可重载/撤销/保存并重载。
- [x] 动效：页面/卡片/行/胶囊/弹窗动画；`prefers-reduced-motion` 降级。
- [x] 验证：check 228 通过 / 0 失败；client-render（可读与压缩入口）通过；client-scope/client-logic/rpc-retry/package-audit 通过；构建产物与源码一致。
- [ ] 待重启 DSH 后真机确认：HyperOS 配色、图标、收起胶囊与动画。

## 未发布（2026-12-25）— 架构清债与工业化构建

- [x] 客户端拆分：`src/client/*` + `src/shared/*` + `src/client/styles/*.css`；构建脚本生成可读 `lib/client.js` 与压缩运行时 `lib/client.min.js`；`build:check` 可重复校验。
- [x] 死代码：删除 `ConfigPanel` / `BnnCommonConfig`；客户端/服务端 RPC 方法表 52 项双向一致；`modules.list` 只返回自装模块。
- [x] 热重载：主动释放旧 RPC 路由/拦截器，重试日志限流；`reloadSelf` generation 确认 + 软刷新统一通道（上一轮已落）。
- [x] 文档：`docs/架构数据.md` 自动生成；ARCHITECTURE / 项目状态 / README / 开发指南 / CONTRIBUTING 数字与构建流程同步。
- [x] 验证：check 228 通过 / 0 失败；config-matrix 75 键 / 0 死配置；prompt-audit 通过；client-scope / client-logic / client-render（可读与压缩入口）通过；rpc-retry 通过；panel-e2e 只读端点 13/13（运行中引擎的 qqbot 预设仍是旧版本，重启后验证）。
- [x] 发布物：`files` 仍只含 lib/modules/views/配置/README/LICENSE；`src/` 不发布；无真实凭据/用户数据。
- [ ] 待重启 DSH 后真机确认：面板加载压缩入口、保存栏软刷新、大屏/小屏像素效果。

## 3.7.97（2026-12-22）

- 运行时垃圾根因修复：`scripts/lib/tmp-lifecycle.mjs`（隔离 TMPDIR + exit/SIGINT/SIGTERM/SIGHUP/uncaughtException 清理）；18 个 mkdtemp 脚本接入 `markTestProcess()`；`scripts/tmp-clean.mjs` 清理历史残留（本次 25,468 项 / 1.78GB）。
- 数据层：`DEFAULT_REGISTRY` 补全 20 kind / 8 config / 19 state / 14 log / 4 cache / 3 archive；`ensureRegistry` 按需物化 + 启动自愈（新装不落用户数据目录）；真实 `_registry.json` 自愈到 68 条，check-paths 3 错误 → 0 错误 0 警告。
- 抽签：`loadFortuneLines` 接线（原先死代码）；外部 `每日金句.txt` 310 条生效。
- 文档：新增 `docs/开发指南.md`；重写 CONTRIBUTING；修 README/ARCHITECTURE/隐私与数据/安装-新用户/项目状态/官方能力对照/QQ-官方API-速查/全链路验证；docs/README 收录开发指南。
- 工作区：`bot开发/` → `开发/`、`资料/开发文档/` → `开发/参考资料/`、`开发/归档/` → `archive/dev-20261222/`；新增根 README / 开发/README / Bot/README / Bot/scripts/README；旧 HANDOVER-20261215 与 4 份 Bot 旧文档归档。
- 清理：`~/.dsh` 旧日志/插件/profile/repos-dev/install-test/workspaces → `archive/dsh-runtime-20261222/`（72M）；pnpm store 1.6G → 2.3M；`Bot/dshqqbot` 等 → `archive/bot-legacy-20261222/`（31M）；根 90+ ship 日志、59M sessions 包、24M tmp-dsh03、含真实 AppSecret 的 dumpcfg*.txt 已清；jet-hub 导出 → `~/.dsh/private/exports-20261222/`。
- check **186 块 / 186 通过**；quality 18 套件全绿；e2e 38/38；发布核对自动项全绿。
- 发布：3.7.97（ship 脚本）。


## 3.7.96（2026-12-21）

- 面板组件最小渲染自检 client-render（check 183，含注入行为验证）；文档自检数 183。
- check 183/183、e2e 38/38。
- 发布：3.7.96（ship 脚本）。

## 3.7.95（2026-12-21）

- 修 3.7.94 面板白屏：补 `playCopied`/`playMsg`/`copyPlayCmd` 声明；新增 client-scope 静态扫描（acorn 作用域分析）+ check 182；文档自检数 182。
- check 182/182、e2e 38/38。
- 发布：3.7.95（ship 脚本）。

## 3.7.94（2026-12-21）

- 玩法卡片统一版式（playMarkdown 唯一版式；14 处 sendCard 带 footer；按钮修正；日历星期 bug 修复）；check 180 play-cards。
- 面板 UI：BIND/CONFIG 令牌同值 + 补齐 CONFIG 缺失变量；区头统一 pane-*；玩法页点卡片复制命令 + 分类标签 + 复制全部；check 181 ui-polish。
- check 181/181、e2e 38/38。
- 发布：3.7.94（ship 脚本）。

## 3.7.93（2026-12-21）

- 清理仓库工作树里的 Bot/ 测试产物（check 用 ROOT 当 workspace 导致）；check 179 repo-no-testdata 防再犯；人格 Tab 文案对齐代码化规则；docs 数字收口。
- check 179/179、e2e 38/38。
- 发布：3.7.93（ship 脚本）。

## 3.7.92（2026-12-21）

- 低优先级性能 L7/L9/L10 收口：群历史有界淘汰、qq-api 缓存 TTL+上限、附件 2 路并发；check 178 追加断言。
- check 178/178、e2e 38/38。
- 发布：3.7.92（ship 脚本）。

## 3.7.91（2026-12-21）

- 同 3.7.90（首次发版被「发布核对占位文档缺手动项」死锁拦下；修 release-checklist 占位文档后顺延版本号）；npm/GitHub/本机三处 3.7.91 对齐。

## 3.7.90（2026-12-21）

- 性能热路径 M1–M8 收口：accessPolicy 复用、配对码前置、入站按需 prune、session 索引、toolCalls 按会话清、流式增量阈值+节流、附件一次归类、出站字节数只算一次；check 178 perf-hotpath。
- check 178/178、e2e 38/38。
- 发布：3.7.90（ship 脚本）。

## 3.7.89（2026-12-21）

- 配置矩阵脚本化（scripts/config-matrix.mjs + check 177）；工具指引消除未分类（fire_proactive/module_ping）；docs 数字对齐（84→52、42→176、2376→2422）+ check 142 断言。
- check 177/177、e2e 38/38。
- 发布：3.7.89（ship 脚本）。

## 3.7.88（2026-12-21）

- 群域工具群号兜底全覆盖（base.deps 补 currentGroupId/getCaller；20+ 个基础/模块工具 group_id 可省略 = 当前群）；check 176 新增「无强制 group_id」断言。
- 门禁文档补全代码强制点（回复判定/出站清洗/跨群隔离/防注入）；重新生成 Bot 与 docs 门禁文档。
- check 176/176、e2e 38/38、quality 全绿。
- 发布：3.7.88（ship 脚本）。

## 3.7.87（2026-12-21）

- 同 3.7.86（首次发版被旧质量报告拦下，重跑后顺延版本号）；npm/GitHub/本机三处 3.7.87 对齐。

## 3.7.86（2026-12-21）

- compact 身份提醒适配 v13 人格卡（八节锚点 + 去表头噪声），1059 字；check 176 加 6 项断言；规范同步。
- check 176/176、quality 全绿。
- 发布：3.7.86（ship 脚本）。

## 3.7.85（2026-12-21）

- turn-meta 群聊带群号（模型可直接填 group_id；工具仍兜底当前群）；e2e 38/38。
- 出站脱敏阈值 16→18 位；文档与面板文案对齐零配置人格。
- check 176/176、quality 全绿。
- 发布：3.7.85（ship 脚本）。

## 3.7.84（2026-12-21）

- 规则 md 代码化：手写规则归档；出站清洗（控制标记/思考块/工具报错/规则外冒/隐私脱敏）；跨群 group_id 兜底（currentGroupId）；smart 回复判定统一（不再依赖人格规则）。
- 新用户零配置人格：`lib/persona/scaffold.js` 全新工作区自动落 persona-config + 默认角色卡 + README。
- 人格规范统一（Character Card V2 分工 + 两副声音）；爱莉希雅 v13.0（5108 字/40 示例）；Bot 人格 README 重写；docs/人格卡-写作规范.md。
- check 176/176（新增 rule-codegate）、quality 18 套件全绿、e2e 36/36、card 21/21。
- 发布：3.7.84（ship 脚本）。

## 3.7.83（2026-12-21）

- 面板 Agent 预设字段帮助补内置 qqbot 预设说明；自检断言。
- check 175/175、quality 全绿。
- 发布：3.7.83（ship 脚本）。

## 3.7.82（2026-12-21）

- dropStaleRecord 补清 pendingTurnContext/existsCache + 自检断言。
- check 175/175、quality 全绿。
- 发布：3.7.82（ship 脚本）。

## 3.7.81（2026-12-21）

- callText 空 prompt 守卫（EMPTY_PROMPT + llm.empty-prompt 诊断）；config-behavior 42 项。
- check 175/175、quality 全绿。
- 发布：3.7.81（ship 脚本）。

## 3.7.80（2026-12-21）

- callText 瞬时传输失败重试一次（TIMEOUT/EMPTY 不重试）+ llm.retry 诊断；config-behavior 补 2 项（41）。
- check 175/175、quality 全绿。
- 发布：3.7.80（ship 脚本）。

## 3.7.79（2026-12-21）

- config-behavior 补工具开关/replyGate/追问窗口三组（28→39 项）。
- check 175/175、quality 全绿。
- 发布：3.7.79（ship 脚本）。

## 3.7.78（2026-12-21）

- README 配置表补齐 14 项缺失；requireMention/suppressRuntimeContext 文案改实；config-consumers 断言 README 齐全；config-defaults 数值等价。
- check 175/175、quality 全绿。
- 发布：3.7.78（ship 脚本）。

## 3.7.77（2026-12-21）

- 修 RPC 轮询路径：改用 inject 子 fiber（拿得到 webServer 注入）；transport/ready 只在注册成功时置位；rpc-retry 加「失败不假装 ready」用例。
- check 175/175、quality 全绿。
- 发布：3.7.77（ship 脚本）。

## 3.7.76（2026-12-20）

- 预设不可用落回宿主组合写 session.preset-fallback 诊断；/preset 帮助补默认 preset 指引；check 175。
- check 175/175、quality 全绿。
- 发布：3.7.76（ship 脚本）。

## 3.7.75（2026-12-20）

- QQ 预设约定段补工具调用纪律；prompt-audit 纳入 QQ 会话提示预算（943B / 5891B）；check 175。
- check 175/175、quality 全绿。
- 发布：3.7.75（ship 脚本）。

## 3.7.74（2026-12-20）

- panel-e2e 真机断言内置 qqbot 预设已列出且未 broken（5/5）；config.preset 回显 qqbot。
- check 175/175、quality 全绿。
- 发布：3.7.74（ship 脚本）。

## 3.7.73（2026-12-20）

- 内置 qqbot Agent 预设（默认启用）：cordis.preset-qqbot.yml + lib/preset.js（restrict 兜底 + QQ 约定段）+ config.preset 默认 qqbot；qqbot-preset 自检；check 175。
- check 175/175、quality 全绿。
- 发布：3.7.73（ship 脚本）。

## 3.7.72（2026-12-20）

- 新增 rule-consumers 自检（9 条规则消费点登记+读取校验，无死配置）；check 173。
- check 173/173、quality 全绿。
- 发布：3.7.72（ship 脚本）。

## 3.7.71（2026-12-20）

- 门禁文案与实现对齐：玩法门禁只作用于 play_* 工具，命令永远给自己；三处文案改实 + 同步门禁文档 + gate-doc-accuracy 自检；check 172。
- check 172/172、quality 全绿。
- 发布：3.7.71（ship 脚本）。

## 3.7.70（2026-12-20）

- e2e 补出站防幻觉与 NOREPLY（30→36 项）：NOREPLY/伪造@清理/空文本/超长分条/引用只第一条。
- check 171/171、quality 全绿。
- 发布：3.7.70（ship 脚本）。

## 3.7.69（2026-12-20）

- e2e 补出站发送与按钮链路（22→30 项，含 msgType 数值断言）。
- check 171/171、quality 全绿。
- 发布：3.7.69（ship 脚本）。

## 3.7.68（2026-12-20）

- panel-e2e 覆盖官方兼容端点（bind/config/account 共 5 方法），真机 5/5。
- check 171/171、quality 全绿。
- 发布：3.7.68（ship 脚本）。

## 3.7.67（2026-12-20）

- 自检每段耗时可见；语法检查 8 并发（16.5s→3.2s）；修 17→18 套件文案。
- check 171/171、quality 全绿。
- 发布：3.7.67（ship 脚本）。

## 3.7.66（2026-12-20）

- 质量报告套件标签去硬编码（152→脚本全部断言），自检禁止回潮。
- check 171/171、quality 全绿。
- 发布：3.7.66（ship 脚本）。

## 3.7.65（2026-12-20）

- panel-e2e 加 opt-in 写路径冒烟（ensure/toggle/config/content/persona，finally 清理），真机 5/5。
- check 171/171、quality 全绿。
- 发布：3.7.65（ship 脚本）。

## 3.7.64（2026-12-20）

- panel-e2e 扩到面板全部 13 个只读端点，真机 13/13 通过；check 171。
- check 171/171、quality 全绿。
- 发布：3.7.64（ship 脚本）。

## 3.7.63（2026-12-20）

- panel-e2e 进入质量报告（18 套件）：每次发版在真实引擎验证面板 RPC；实跑通过。
- check 171/171、quality 全绿。
- 发布：3.7.63（ship 脚本）。

## 3.7.62（2026-12-20）

- 新增 panel-e2e：真实引擎认证 RPC 端到端（status/paths），无引擎跳过，不进发布包；check 171。
- check 171/171、quality 全绿。
- 发布：3.7.62（ship 脚本）。

## 3.7.61（2026-12-20）

- 面板恢复正常；修路径页 pathsEnsure/pathsDerive 漏传 endpoint 的 endpoint.split 崩溃，rpcCall 加参数校验；check 170。
- check 170/170、quality 全绿。
- 发布：3.7.61（ship 脚本）。

## 3.7.60（2026-12-20）

- 修面板 404 最后一层：apply.rpc-begin 诊断引用不存在的 PLUGIN_VERSION 抛错导致路由不注册；自检禁止该标识符；check 170。
- check 170/170、quality 全绿。
- 发布：3.7.60（ship 脚本）。

## 3.7.59（2026-12-20）

- 面板 RPC 注册移出模块初始化 try（初始化失败也能开面板），apply.failed/rpc-failed 诊断，panel-always-registered 自检；check 170。
- check 170/170、quality 全绿。
- 发布：3.7.59（ship 脚本）。

## 3.7.58（2026-12-20）

- 插件已激活（3.7.57）；修拦截器唯一冲突/channel 需 webServer 两条通道边角；/自检 加 ready 状态。
- check 169/169、quality 全绿。
- 发布：3.7.58（ship 脚本）。

## 3.7.57（2026-12-20）

- 真根因修复：内置 /自检 与模块 /自检 重名导致插件激活失败（面板 404/405）；模块命令改名 /运行体检，middleware 合并去重 + command.duplicate 诊断；command-duplicate 自检；check 169。
- check 169/169、quality 全绿。
- 发布：3.7.57（ship 脚本）。

## 3.7.56（2026-12-20）

- 修热重载后 RPC 路由丢失（inject + 轮询双路注册，rpc.ready 诊断）。
- check 168/168、quality 全绿。
- 发布：3.7.56（ship 脚本）。

## 3.7.55（2026-12-20）

- 面板加传输探针（页面地址 + 三条路径真实 HTTP 状态）；rpc-diagnosable 断言。
- check 168/168、quality 全绿。
- 发布：3.7.55（ship 脚本）。

## 3.7.54（2026-12-20）

- 面板 RPC 第三条通道：共享 /api channel 拦截（远程 relay 覆盖）；/自检 显示 /api拦截；rpc-retry 加用例。
- check 168/168、quality 全绿。
- 发布：3.7.54（ship 脚本）。

## 3.7.53（2026-12-20）

- /自检 标注「服务端运行版本」与「比面板旧=没重启」提示；测试进程统一 diag 隔离。
- check 168/168、quality 全绿。
- 发布：3.7.53（ship 脚本）。

## 3.7.52（2026-12-20）

- 修 channel 名非法（宿主只允许单段）：/rpc/dsh-bnnqqbot → /bnnqqbot-rpc，补合法性断言。
- check 168/168、quality 全绿。
- 发布：3.7.52（ship 脚本）。

## 3.7.51（2026-12-20）

- 新增 rpc-retry 行为测试（含 diag 隔离），质量报告 17 套件；清理被手工仿真污染的诊断行。
- check 168/168、quality 全绿。
- 发布：3.7.51（ship 脚本）。

## 3.7.50（2026-12-20）

- RPC 注册重试扩到 8 次/约 9 秒并写 rpc.registered 成功留痕（真机 HMR 叠加诊断驱动）。
- check 167/167、quality 全绿。
- 发布：3.7.50（ship 脚本）。

## 3.7.49（2026-12-20）

- 面板 RPC 区分 401/403（unauthorized）与 404（routeMissing），client-logic 加用例。
- check 167/167、quality 全绿。
- 发布：3.7.49（ship 脚本）。

## 3.7.48（2026-12-20）

- RPC 注册撞「已注册」时退避重试（抗 HMR 重载 404）；修 disposed 声明顺序；自检断言。
- check 167/167、quality 全绿。
- 发布：3.7.48（ship 脚本）。

## 3.7.47（2026-12-20）

- 新增 client-logic：真实执行客户端 rpcCall（通道选择/记忆/失败语义），接入质量报告 16 套件；check 167。
- check 167/167、quality 全绿。
- 发布：3.7.47（ship 脚本）。

## 3.7.46（2026-12-20）

- 修 3.7.45 面板 ReferenceError（client 作用域），加回归断言；7 份过期文档归档 docs/历史/；legacy-docs-archived 自检；check 166。
- check 166/166、quality 全绿。
- 发布：3.7.46（ship 脚本）。

## 3.7.45（2026-12-20）

- npm 包元数据：peer 依赖由 * 改为具体范围、直接 import 的宿主包非 optional；package-metadata 自检；check 165。
- check 165/165、quality 全绿。
- 发布：3.7.45（ship 脚本）。

## 3.7.44（2026-12-20）

- 新增 docs/同类插件对照.md（官方/zaofan/dsh-Go/通用框架 + 取舍 + 维护约定）；plugin-comparison 自检；check 164。
- check 164/164、quality 全绿。
- 发布：3.7.44（ship 脚本）。

## 3.7.43（2026-12-20）

- RPC 双通道行为级自检（精确路由信封/非法信封/channel 映射/transport 状态）；check 163。
- check 163/163、quality 全绿。
- 发布：3.7.43（ship 脚本）。

## 3.7.42（2026-12-20）

- channel 模式只在成功后记忆；端点错误加重试按钮；自检断言。
- check 162/162、quality 全绿。
- 发布：3.7.42（ship 脚本）。

## 3.7.41（2026-12-20）

- RPC 通道可观测：rpcTransportInfo + /自检「面板通道」行 + rpc.channel 诊断。
- check 162/162、quality 全绿。
- 发布：3.7.41（ship 脚本）。

## 3.7.40（2026-12-19）

- 面板 RPC 双通道（精确 Fetch 路由 + /bnnqqbot-rpc channel），客户端 404 自动切 channel；修远程/中转宿主「端点不可用」。
- check 162/162、quality 全绿。
- 发布：3.7.40（ship 脚本）。

## 3.7.39（2026-12-19）

- 面板「端点不可用」可诊断化：rpc.no-host-registry 诊断 + 可操作 404 文案 + 适配文档排查步骤。
- check 162/162、quality 全绿。
- 发布：3.7.39（ship 脚本）。

## 3.7.38（2026-12-19）

- 备份抽公共模块 exportBackup；新增仅主人 /备份 命令；README/自检同步。
- check 161/161、quality 全绿。
- 发布：3.7.38（ship 脚本）。

## 3.7.37（2026-12-19）

- 新增 /路径 只读命令（概览 + 推导）；README/路径文档同步；paths-command 自检。
- check 160/160、quality 全绿。
- 发布：3.7.37（ship 脚本）。

## 3.7.36（2026-12-19）

- 新增 docs/面板错误码.md（32 个错误码自动生成）+ npm run error-docs + error-docs 自检。
- check 159/159、quality 全绿。
- 发布：3.7.36（ship 脚本）。

## 3.7.35（2026-12-19）

- 安全审计加二进制模糊（zip 预览/人格导入 120 轮 + 按钮数据随机解码），35→37 项。
- check 158/158、quality 全绿。
- 发布：3.7.35（ship 脚本）。

## 3.7.34（2026-12-19）

- 新增 panel-fuzz 模糊测试（config.set 300 次 + 4 端点极端载荷，无抛错/无原型污染）。
- check 158/158、quality 全绿。
- 发布：3.7.34（ship 脚本）。

## 3.7.33（2026-12-19）

- 文档数字去硬编码（README 150+、项目状态以脚本为准/15 套件），自检禁止回潮。
- check 157/157、quality 全绿。
- 发布：3.7.33（ship 脚本）。

## 3.7.32（2026-12-19）

- dsh-Go 清单/运行时一致性检查（placement 枚举、面板注册、状态条 id 对齐）。
- check 157/157、quality 全绿。
- 发布：3.7.32（ship 脚本）。

## 3.7.31（2026-12-19）

- dsh-Go 交互覆盖自检（面板 options→actions 分支、胶囊 on 兜底）。
- check 157/157、quality 全绿。
- 发布：3.7.31（ship 脚本）。

## 3.7.30（2026-12-19）

- 新增 command-refs 自检：卡片按钮 cmd:/ 与 dshGo 动作必须指向真实命令（87 个名字）。
- check 157/157、quality 全绿。
- 发布：3.7.30（ship 脚本）。

## 3.7.29（2026-12-19）

- 新增 /自检 只读命令（修 dshGo 面板「自检」动作指向不存在的命令）；README/适配文档同步；selfcheck-command 自检。
- check 156/156、quality 全绿。
- 发布：3.7.29（ship 脚本）。

## 3.7.28（2026-12-19）

- 质量报告扩到 15 套件（并发行为 + 提示词预算）。
- check 155/155、quality 全绿。
- 发布：3.7.28（ship 脚本）。

## 3.7.27（2026-12-19）

- 冒烟加模块详情（45 文件）与启停（21 项断言）。
- check 155/155、quality 全绿。
- 发布：3.7.27（ship 脚本）。

## 3.7.26（2026-12-19）

- 冒烟扩到人格写读删 + 模块配置读写（19 项）；备份空断言前移修误报。
- check 155/155、quality 全绿。
- 发布：3.7.26（ship 脚本）。

## 3.7.25（2026-12-19）

- 冒烟扩到首次使用全流程（配置校验/备份/内容读写删）；修 contentWrite 子路径父目录 ENOENT。
- check 155/155、quality 全绿。
- 发布：3.7.25（ship 脚本）。

## 3.7.24（2026-12-19）

- 新增 npm run smoke：全新工作区初始化 + 11 个面板端点冒烟；接入质量报告 13 套件；smoke-suite 自检。
- check 155/155、quality 全绿。
- 发布：3.7.24（ship 脚本）。

## 3.7.23（2026-12-19）

- pendingTurnContext 随会话回收一起清理；自检加断言。
- check 154/154、quality 全绿。
- 发布：3.7.23（ship 脚本）。

## 3.7.22（2026-12-19）

- prefs 删除墓碑写入成功后清空（修长跑内存累积）；自检 200 次增删断言 size=0。
- check 154/154、quality 全绿。
- 发布：3.7.22（ship 脚本）。

## 3.7.21（2026-12-19）

- 会话存在性缓存有界（上限 512，插入顺序淘汰；回收/删除时清条目）；自检 600 id 断言。
- check 154/154、quality 全绿。
- 发布：3.7.21（ship 脚本）。

## 3.7.20（2026-12-19）

- 新增 docs/项目状态.md：目标→证据映射 + 复跑入口 + 剩余缺口如实列出；project-status 自检。
- check 154/154、quality 全绿。
- 发布：3.7.20（ship 脚本）。

## 3.7.19（2026-12-19）

- dsh-Go 新增「配置说明」原生面板（网页版配置入口指引）；自检扩展到全部面板静态视图校验。
- check 153/153、quality 全绿。
- 发布：3.7.19（ship 脚本）。

## 3.7.18（2026-12-19）

- 删会话与回合并发：invalidatePeer + 自动重试一次 handleInbound；自检加断言。
- check 153/153、quality 全绿。
- 发布：3.7.18（ship 脚本）。

## 3.7.17（2026-12-19）

- 模块命令加 QQ 上下文门禁：非 QQ 会话拒绝执行并提示用面板，避免误写 QQ 数据。
- check 153/153、quality 全绿。
- 发布：3.7.17（ship 脚本）。

## 3.7.16（2026-12-19）

- dsh-Go 状态条动态数据（BnnBot · N 模块，30 秒刷新，静态兜底）；buildStripData 纯函数与自检。
- check 153/153、quality 全绿。
- 发布：3.7.16（ship 脚本）。

## 3.7.15（2026-12-19）

- dsh-Go 状态面板实时数据（注册一次 + 每 5 秒推全量，视图绑定 data.*）；buildStatusData 纯函数与自检。
- check 153/153、quality 全绿。
- 发布：3.7.15（ship 脚本）。

## 3.7.14（2026-12-19）

- 性能基线刷新（v3.7.13 实测）：热路径 0.02ms/条、大数据读取与 RPC 数据更新、stress 耗时/堆更新。
- check 153/153、quality 全绿。
- 发布：3.7.14（ship 脚本）。

## 3.7.13（2026-12-19）

- 质量报告纳入 ship：版本同步后先跑 quality；quality-report 自检断言报告版本与 package.json 一致。
- check 153/153、quality 全绿。
- 发布：3.7.13（ship 脚本）。

## 3.7.12（2026-12-19）

- 新增 npm run quality：12 套件一次跑完并生成 docs/质量报告.md（含耗时/结论）；quality-report 自检与占位防死锁。
- check 152/152；quality 全绿。
- 发布：3.7.12（ship 脚本）。

## 3.7.11（2026-12-19）

- dsh-Go 原生入口补全：加号面板工具「状态」（打开面板）/「帮助」（/bot-help）；自检校验 tools 约束。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.11（ship 脚本）。

## 3.7.10（2026-12-19）

- 新增 SECURITY.md（私密报告入口/安全边界/披露节奏），README 链接，自检与 docs-links 覆盖。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.10（ship 脚本）。

## 3.7.9（2026-12-19）

- 会话存在性 5 秒正向缓存，高频消息不再每条 stat；负向不缓存；自检断言缓存生效。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.9（ship 脚本）。

## 3.7.8（2026-12-19）

- 删会话修复二期：getOrCreate 活体记录异步求证持久化，缺失则丢记录/清 prefs/重建；自检加活体记录用例。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.8（ship 脚本）。

## 3.7.7（2026-12-19）

- 删会话后不能新建根因：宿主 stat 抛 SessionPersistenceNotFoundError 被误判为「求证失败」；现映射为不存在可重建。
- session-delete-recovery 用真实 throw 语义验证；check 152/152。
- 发布：3.7.7（ship 脚本）。

## 3.7.6（2026-12-19）

- 路径推导支持客户端数据根（DSH_HOME/~/.dsh），工作区外不硬套 Bot 根；客户端数据根只展示不可创建。
- 面板 RPC 对重载窗口 404 自动重试一次。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.6（ship 脚本）。

## 3.7.5（2026-12-19）

- 总览自检缺目录时给「去路径页补全」入口；paths-manage 自检加断言。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.5（ship 脚本）。

## 3.7.4（2026-12-19）

- 会话重建写 session.recreate 诊断；README/适配文档补 dsh-Go 设置页需重启引擎、删会话恢复说明。
- check 152/152、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.4（ship 脚本）。

## 3.7.3（2026-12-19）

- 修 dsh-Go 删除会话后无法新建：复用前查持久化、旧 agent 取消、prefs 清理、铸新 id 并落盘；归档会话允许重建。
- 新增 session-delete-recovery 自检；check 152/152。
- 发布：3.7.3（ship 脚本）。

## 3.7.2（2026-12-19）

- dsh-Go 设置页骨架屏：按官方写法 configure({auto:false}, ctx.fiber) 声明自带网页设置页；自检校验写法。
- 发版链路加固：push-snapshot 独立脚本、release 缺附件补传、ship 清理无用 import。
- check 151/151、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.2（ship 脚本）。

## 3.7.1（2026-12-19）

- 路径页新增配置输入核对（cwd/dataRoot 推导结果）；derivePath 抽纯函数共用；paths-manage 增加配置覆盖断言。
- check 151/151、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.1（ship 脚本）。

## 3.7.0（2026-12-19）

- 新增路径管理页：目录推导清单 / 一键补全缺失 / 单个创建 / 路径推导器（白名单、幂等）。
- 服务端 paths.overview / paths.ensure / paths.derive；面板 17 子页；paths-manage 自检。
- check 151/151、e2e 22/22、card 21/21、stage 218。
- 发布：3.7.0（ship 脚本）。

## 3.6.5（2026-12-19）

- 按 dsh-Go 规范给 panels 补静态 view 兜底（views/status.json），未重启引擎时也能显示面板；发布包纳入 views/。
- 自检覆盖静态视图存在/JSON/上限/组件白名单；check 150/150。
- 发布：3.6.5（ship 脚本）。

## 3.6.4（2026-12-19）

- dsh-Go 原生面板视图抽纯函数 + dshgo-view-valid 自检（协议 v1 校验）。
- 截图剩余「面板未处理」经诊断确认是引擎未重启（bot.ready 仍是 3.5.8），重启后生效。
- check 150/150、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.4（ship 脚本）。

## 3.6.3（2026-12-19）

- dsh-Go 原生表单：6 个大配置组默认折叠（.collapse()），dshgo-adapter 加行为断言。
- check 149/149、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.3（ship 脚本）。

## 3.6.3（2026-12-19）

- dsh-Go 反馈修复：签到胶囊命令名改 checkin（App 要求 ASCII）；面板注册加诊断事件；on 兜底。
- dsh-Go 原生表单：6 个大配置组默认折叠（.collapse()），自检加行为断言。
- check 149/149、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.3（ship 脚本）。

## 3.6.2（2026-12-19）

- dsh-Go 原生表单 i18n：Config schema 70 处 description 全部 {zh,en}；dshgo-adapter 增加守门。
- check 149/149、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.2（ship 脚本）。

## 3.6.1（2026-12-19）

- dsh-Go 适配 v1：dshGo 清单（胶囊帮助/签到 + 原生状态面板）、宿主 ctx.inject(['dshGo']) 面板注册、适配文档与限制说明；dshgo-adapter 自检。
- check 149/149、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.1（ship 脚本）。

## 3.6.0（2026-12-19）

- 新增模型思考强度 reasoningEffort：模型页「思考强度」选择（宿主目录动态选项 + 兜底），配置键/校验/路由/会话/生成调用全链路透传。
- config-behavior 28 项、config-complete 52 键；check 148/148、e2e 22/22、card 21/21、stage 218。
- 发布：3.6.0（ship 脚本）。

## 3.5.8（2026-12-19）

- 面板 RPC 穿越/边界补测（安全审计 35 项）；修内容删除对子路径文件归档失败（历史存档删不掉）。
- check 148/148、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.8（ship 脚本）。

## 3.5.7（2026-12-19）

- 群消息被门控拦掉时记 gate.skip（解释「为什么不回」）；日志筛选提示更新；followup 新增 isOpen 只查不消耗。
- check 148/148、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.7（ship 脚本）。

## 3.5.6（2026-12-19）

- status 增加运行版本/插件包版本/启动时长；面板在版本漂移时提示重启；bot.ready 诊断带版本号；version-drift 自检。
- check 147/147、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.6（ship 脚本）。

## 3.5.5（2026-12-19）

- 新增 migration-audit（旧散装退役/旧数据可读/状态文件健壮/引用缓存自修复/旧数据根隔离）+ 自检，并入发布核对。
- check 146/146、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.5（ship 脚本）。

## 3.5.4（2026-12-19）

- 新增 deadcode 静态扫描；清理 35 个文件 51 个未使用 import；deadcode-clean 自检。
- check 145/145、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.4（ship 脚本）。

## 3.5.3（2026-12-19）

- README 数字声明与实现逐条对齐（kind 18/子页 16/门禁 9/自检 140+），新增 readme-claims 自检防漂移。
- 新增 release-checklist（8 项审计+合规，生成 docs/发布核对.md）并并入 ship；release-doc 自检。
- check 144/144、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.3（ship 脚本）。

## 3.5.2（2026-12-19）

- 开源仓库呈现：docs 索引 32 篇、CONTRIBUTING 重写、.github issue/PR 模板、README 目录；repo-presentation 自检。
- check 142/142、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.2（ship 脚本）。

## 3.5.1（2026-12-19）

- 新增 longrun-audit（热挂载 20 轮零漂移/会话回收/缓存落盘上限）与 package-audit（发布物 431 文件无 map/无真实标识）。
- 修 npm 包一直包含 sourcemap 的问题（files 加 !**/*.map）。
- check 141/141、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.1（ship 脚本）。

## 3.5.0（2026-12-19）

- 破坏性操作二次确认（数据删除/人格移除/名单移除）+ ops-guard 自检。
- 发版收敛为 node scripts/ship.mjs（自检→打包→npm→提交→release→推送，dry-run/指定版本/--no-publish）。
- check 139/139、e2e 22/22、card 21/21、stage 218。
- 发布：3.5.0（用 ship 脚本发布）。

## 3.4.4（2026-12-19）

- 新增 media-audit（10 项）与自检；修复 deliverables 缺 sendOutgoing 导入、交付原因判断顺序错误。
- check 138/138、e2e 22/22、card 21/21、stage 218。
- 发布：3.4.4。

## 3.4.3（2026-12-19）

- 白名单/主人名单导出 parity 固化为 whitelist-export 自检（复制格式与批量导入互逆、CSV BOM/转义/公式中和）。
- 数据面板文件名筛选（匹配计数/空态/超 50 条提示）。
- check 137/137、e2e 22/22、card 21/21、stage 218。
- 发布：3.4.3。

## 3.4.2（2026-12-19）

- 数据备份导出：面板总览「导出备份」→ Bot/备份/*.zip（用户数据+人格+恢复说明，纯 JS 打包，可读回）+ backup-export 自检。
- 诊断日志面板：筛选/刷新/事件数据展示/空态与错误态。
- check 136/136、e2e 22/22、card 21/21、stage 218。
- 发布：3.4.2。

## 3.4.1（2026-12-19）

- 新增 docs/SDK-能力清单.md（24 方法全部登记用/不用及原因）+ sdk-install 自检。
- 模块安装 UI：zip 格式说明、友好失败提示、内置模块不可覆盖（预览禁用 + 提交拒绝）。
- 安全审计扩到 28 项；check 135/135、e2e 22/22、card 21/21、stage 218。
- 发布：3.4.1。

## 3.4.0（2026-12-19）

- 新增安全审计 npm run security（26 项：输入/zip/路径/SSRF/穿越/注入/安装端到端）+ security-audit 自检。
- 模块安装改用内置纯 JS 解包（zip-slip/炸弹/CRC 防护），去掉系统 unzip 依赖。
- check 134/134、e2e 22/22、card 21/21、stage 218。
- 发布：3.4.0。

## 3.3.9（2026-12-19）

- 并发语义验证 npm run concurrency-behavior + 自检（串行/合并/并行/丢弃/直通）。
- 提示词体积审查 npm run prompt-audit（合计 3533B，无实现路径）+ prompt-budget 自检。
- check 133/133、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.9。

## 3.3.8（2026-12-19）

- 补齐三份准则文档（消息与按钮 / 错误码与限频 / 事件与接入），错误码表由代码生成。
- 新增 docs-links 自检（链接可达 + README 版本/模块数/页签一致）。
- 面板 RPC 大数据量实测：data.summary 3600 文件 14ms。
- check 131/131、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.8。

## 3.3.7（2026-12-19）

- 全新环境安装演练 npm run fresh-install（15 项：发布物内容/自动装模块/旧件退役/加载数量/命令执行/不产生用户数据）+ fresh-install 自检。
- 大数据量读取预算（5000 行历史 21ms / 200KB 记忆 2.5ms / 2000 行日志 3.3ms）+ bench-large 自检。
- check 130/130、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.7。

## 3.3.6（2026-12-19）

- 配置端到端生效验证 npm run config-behavior（22 项）+ config-behavior 自检。
- 媒体链路审计（附件/视觉上限、清理与回收定时器 unref）。
- 新增 docs/隐私与数据.md + README 链接 + privacy-doc 自检。
- check 128/128、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.6。

## 3.3.5（2026-12-19）

- 命令层：ownerOnly 结构化门禁（8 个仅主人命令执行层强制）+ /bot-help 列出 37 个模块指令（非主人隐藏 ownerOnly）。
- 长跑压测 npm run stress + stress-guard；修掉免@窗口/新人计数的 off-by-one 与清理分支遗漏。
- check 126/126、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.5。

## 3.3.4（2026-12-19）

- 面板文案走查：清理旧导航/吸顶文案；内容区为底部固定保存栏留白 64px。
- 新增 ui-copy 自检（旧文案/固定栏/留白/空态）。
- check 124/124、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.4。

## 3.3.3（2026-12-19）

- 频控自动退避重试（文本/卡片/媒体，700/2000ms，最多 3 次；超时不重试防重复消息）+ send-retry 自检。
- 官方 0.5.6 能力对照完成：无功能缺失，增量清单落 docs/官方能力对照.md。
- 合并包引擎失败隔离；新增 docs/失败路径.md 与 failure-doc 自检。
- check 123/123、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.3。

## 3.3.2（2026-12-19）

- THIRD_PARTY 按真实依赖/许可证重写；真实 AppID 脱敏；新增 repo-hygiene 合规自检。
- 免@窗口 512 上限 + 过期清理；新人每日计数跨天清理；perf-guard 覆盖。
- check 121/121、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.2。

## 3.3.1（2026-12-19）

- 基准脚本 npm run bench + docs/性能基线.md；热路径合计约 0.05ms/条。
- 引用缓存查询 O(1)、正文反查预归一、quote-style 诊断降噪。
- 新增 perf-guard 自检；check 120/120、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.1。

## 3.3.0（2026-12-19）

- 新增长期计划文档与配置矩阵（84 键读取点、0 死配置、默认值三处一致、RPC 全覆盖证据）。
- README 默认值修正（streaming=true / showToolResults=false）。
- 新增自检 config-defaults / rpc-coverage；check 119/119、e2e 22/22、card 21/21、stage 218。
- 发布：3.3.0。

## 3.2.1（2026-12-19）

- 新手指引：首次自动弹 5 步 + 右上角「使用引导」重看 + 未绑定提示条（一键去连接）；localStorage 只记看过标记。
- 自检新增 onboarding；check 117/117、e2e 22/22、card 21/21、stage 218。
- 发布：3.2.1。

## 3.2.0（2026-12-19）

- 26 个内置模块合并为 4 个整合包（记忆/叙事/玩法/杂项）+ nar-mood + example-ping；命令 37 / 工具 57 / 任务 11 不变。
- 新增 ctx.scope 子作用域：整合包内引擎的数据（content/modules/<原 id>）与配置（config/modules/<原 id>.json）保持原路径，无迁移。
- 旧散装内置模块自动退役到 Bot/modules/_retired（autoInstall 与 dev-sync 同步实现）。
- 自检改递归扫描模块入口、校验整合包 ctx.scope、升级覆盖 engines 整树与退役；check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.2.0。

## 3.1.7（2026-12-19）

- 热修 3.1.6 面板白屏：保存栏 hooks 移到 early return 之前（hook 顺序违规）；useBnnSnapshot 恢复在 section 声明之后（TDZ）。
- 自检新增两条守门（hooks 顺序 / TDZ）；check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.7。

## 3.1.6（2026-12-19）

- 保存栏全局化：面板根部固定栏，任何页签都能保存/撤销/刷新；左右留白 18px（窄屏 10）避免小屏截断。
- 修 BnnMemoryPage 快照调用误用 section/tab 的潜在 ReferenceError。
- check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.6。

## 3.1.5（2026-12-19）

- 修 will-change:transform 破坏 fixed 包含块导致保存栏不固定；保存栏改 fixed 浮动条（居中/圆角/底部 14px/窄屏自适应），表单底部留白。
- check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.5。

## 3.1.4（2026-12-19）

- 面板页签懒挂载：首次进入才拉数据；快照仅在总览/模块/记忆激活时请求。首次打开面板 RPC 从 6+ 降到 1（绑定状态）。
- check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.4。

## 3.1.3（2026-12-19）

- 配置面板懒挂载（首次进入配置分类才拉取/渲染）；删除废弃 footer 样式。
- check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.3。

## 3.1.2（2026-12-19）

- 二级页签自动换行（不再依赖横向滑动）；保存栏改圆角浮动卡片；页头去重状态徽标。
- check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.2。

## 3.1.1（2026-12-19）

- 配置 6 分类提升为管理一级子页签（共 10 个子页），每页带一句说明；共用同一常驻面板与草稿。
- 保存栏改为固定吸顶状态栏（未保存/已同步 + 撤销 + 保存），表单末尾不再有第二个按钮区。
- 自检：config-complete 增补固定保存栏/子页签接线断言；check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.1。

## 3.1.0（2026-12-19 凌晨/2026-12-18 深夜）

- 信息架构：一级区 总览/功能/管理（默认总览）；功能=人格/玩法/任务/记忆；管理=连接/配置/主人/规则/模块。
- 配置页内部 6 分类 + 吸顶分类条；51 个 schema 键全部可面板保存（新增 atStyle/textChunkLimit/超时/模块开关/dataRoot/proactiveDelivery/media/vision 子项/sendFile 子项）。
- config-routes：白名单、嵌套子集合并（vision/sendFile/media/proactiveDelivery）、范围/枚举校验补齐。
- 设计系统 v3：令牌化间距/阴影/描边，分段控件 + 胶囊页签 + 子元素错峰淡入 + 卡片极轻投影，全部进 reduced-motion。
- 自检：新增 config-complete；check 116/116、e2e 22/22、card 21/21、stage 218。
- 发布：3.1.0。

## 3.0.13（2026-12-18）

- 根因修复：outbound 的 sender 缺 send → 真实回复走 sendMarkdown，message_reference 被静默丢弃；补 sender.send。
- 引用与 @ 二选一：带引用不加 @（平台在带引用消息里不解析 @ 标签）。
- 移除临时 /qdebug、REST 抓包、哈希诊断；check 115/115、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.13。

## 3.0.12（2026-12-18）

- 引用统一「回复谁就引用谁」：有 msg_idx 就引用本条（群/单聊一致），否则退回引用机器人发出消息；带引用不加 @。
- check 115/115、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.12。

## 3.0.11（2026-12-18）

- 引用定型：引用本条 @ 消息（msg_idx）+ 带引用时去掉 @ 前缀（真机三条形态对比得出，唯一会渲染的组合）。
- 未 @ 但引用机器人消息仍引用被引用那条（免 @ 窗口）。
- 移除临时诊断命令 /qdebug；check 115/115、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.11。

## 3.0.10（2026-12-18）

- 引用缓存持久化到 {dataRoot}/state/sent-refs.json（注册表登记 states.sentRefs），重启后正文反查仍可用。
- 自检：quote-text-match 加跨进程持久化断言；check 115/115、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.10。

## 3.0.9（2026-12-18）

- 引用机器人消息：发出记录带正文 + 正文反查（ref_msg_idx 与 ref_idx 对不上导致引用不渲染 / 不 @ 不入站）。
- addressee：引用机器人消息视为称呼（免 @ 入站）。
- 自检：新增 quote-text-match；check 115/115、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.9。

## 3.0.8（2026-12-18）

- 引用回敬按官方 MessageReference 规则重写：机器人消息走 ext_info.ref_idx 缓存；@ 机器人的消息引用本条 msg_idx；
  普通成员消息/C2C/免@追问不带引用。修「有 message_reference 但客户端不渲染」。
- 拒绝兜底：send-out.quote-rejected 去引用重发（回答不丢）+ quote/send-out.ref/quote-style 诊断。
- 自检：smoke 重写 + 新增 quote-reject-retry；check 114/114、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.8。

## 3.0.7（2026-12-18）

- 性能：resolvePersona TTL（0.016ms/轮热路径）、access 指纹检查节流（1.5s）。
- 自检：perf-caches 补 access 节流 / resolvePersona TTL 断言；113/113 全过。
- 发布：3.0.7。

## 3.0.6（2026-12-18）

- 性能：diag 大小缓存、去死 envelopeFormatter、人格 mtime TTL + 写失效、配对状态指纹缓存、入站登记 prune 节流、failureNotice 清理、dataSummary withFileTypes、loadRegistry 指纹缓存。
- 功能：vision.timeoutMs 接通；总览改机器人详情 + 自检（用上 selfTest/pathsCheck）；主人页并入 PairClaimPanel（配对码/批量添加/改名/移除）；README 校正。
- 自检：新增 perf-caches；check 113/113、e2e 22/22、card 21/21、stage 218。
- 发布：3.0.6。

## 3.0.5（2026-12-17）

- 引用回敬：reply-style 带 `message_reference`；send-out 透传（只第一条）；发消息时缓存 `ext_info.ref_idx` 反查机器人消息；
  `quoteRef` 提前到链首修复 followup/addressee 拿不到 `state.quote`；`config.quoteReply` 开关（面板可关，config.set 已放行）。
- 面板：三区（管理/特色/总览）+ 11 子页；连接页只留绑定卡，配置表单独立子页；内置模块按功能归类。
- 验证：check 112/112、e2e 22/22、card 21/21、stage 218；真实 LlmRuntime 契约检查保持通过。
- 发布：3.0.5。

## 3.0.4（2026-12-17，真机 /回忆录 失败）

- 现象：真机 `/回忆录` 回「这次没写成，等会儿再试。」；生成类（回忆录/日记/群史/小传/主动说话/生活计划）都依赖带 system 的 callText。
- 根因：`callText` 手拼 `{ role:'system', content:'字符串' }`；真实 deepseek/pi-ai 适配器 serialize 对 `message.content` 调 .some/.filter 抛错，finish error 被 callText 忽略 → EMPTY。
- 修：system 走 `options.system`；读取 `assembler.finish` 透出错误 + `llm.call-fail` diag；自检用真实 `LlmRuntime` 守门。
- 验证：真实 LlmRuntime 回显适配器测试通过；check 112/112；stage 218、e2e 22、card 21 全过。
- 发布：3.0.4。

## 3.0.3（2026-12-17，重启后真机发现）

- 真机重启 diag：`tools.register registered:40 failed:17`。17 个阶段 5 迁入模块的工具被宿主 `tools.register` 拒掉（`output.schema` 属性级 `required:true` 不在宿主支持子集内）；离线自检用假 registry 没跑宿主校验器。
- 修：`ensureHostDefinition`（裸 execute 定义经宿主 `defineTool` 重编译）+ `registerAllTools`/`mount` 接入；`tools-count` 改用宿主真实 `assertSupportedJsonSchema`。
- 验证：真实 26 模块 + 宿主校验注册 **57/57、failed 0**；check 112/112；stage 回归 218；e2e 22；card 21。
- 发布：npm 3.0.3、GitHub release v3.0.3；已 dev-sync（需再重启一次生效）。

## 3.0.2（2026-12-17）

- 阶段回归测试入库 `scripts/dev/`（不进发布包）；README/DEVELOPING 文档补充。
- 版本 3.0.2：`node scripts/check.mjs` 112/112；阶段回归 218 条全过；`npm publish`；GitHub release + tgz。

## 3.0.1（2026-12-17）

- 修复真机数据回放发现的 `nar-memoir` 残留 `base.memoir` 依赖（回忆录恒报「基础层还没就绪」）；自检加防回归。
- 修复 `dev-sync` 清理旧文件路径拼接错误（`lib/lib`）：升级 3.x 后安装目录会残留已删除的 `lib/life-sim`、`lib/roam`、`lib/mood`、旧基础工具；现在 dev-sync 真正清掉（并已手工清一次当前安装目录，与源码树 diff 为空）。
- 真机数据回放：26 模块 0 失败；57 工具 / 11 任务；群史/日记/小传/记忆/黑话/关系/生日/生活流/情绪/积分/抽签/掷骰 读到真实数据；命令冒烟无异常。
- `check` 112/112、e2e 22/22、card 21/21、阶段单测全过；npm 3.0.1、GitHub release v3.0.1 + tgz。

## 3.0.0（2026-12-17）

### 功能

- **阶段 1–2**：qq-api 结构化错误透传、禁言 RFC3339、管理员能力预检；管理工具改造（mute/recall/join/menu/bot_state/user_info）+ 主人门禁 + 撤回默认锚点。
- **阶段 3**：主人识别可配（ownerIds + 面板名单，source=merge/config/members）+ 面板增删主人 + ★主人标记注入。
- **阶段 4**：人格规则代码化（9 条规则、代码强制门禁、UI「规则」Tab、门禁文档自动同步）。
- **阶段 5**：插件瘦身为基本框架；特色引擎全部迁入模块（`modules/<id>/lib/`）；模块 API 扩容（provide/require、turnContext、onTurnEnd、llm、card、rules/canManage/isOwner、defineConfig/config、工具 gate、output.render、base.media/personaMath/speakBudget/groupActivity/actor）；新增 `nar-mood`、`mem-events` 两个内置模块（26 个内置模块）。

### 合规检查

- [x] LICENSE（MIT）与 README 一致；THIRD_PARTY 未新增第三方代码
- [x] 包体不含测试夹具/用户数据/真实 openid/群号/凭据：发布包只含 `package.json/lib/modules/cordis*.yml/README/LICENSE`；`scripts/`、`docs/`、`examples/`、`cache/` 不进包
- [x] 仓库内脚本里的真实群号/openid/AppID 已替换为占位值（`0123456789ABCDEF0123456789ABCDEF` 等）；开发缓存 `cache/` 已移出仓库并加入 `.gitignore`
- [x] 无新增硬编码设备路径；素材全部读 `Bot/`（由用户提供，不在发布包）
- [x] 无 token/密钥：`cordis.patch.yml` 用 `__FROM_ENV__`；扫描无 `ghp_/sk-/SESSDATA` 泄漏
- [x] 模块不 import 插件 `lib/**`、不直连宿主 SDK（自检 `stage5-migration` 强制）
- [x] `node scripts/check.mjs` 112 项全绿；e2e 22/22；card 21/21；阶段单测全过
- [x] `node scripts/pack.mjs` 产出 `dsh-bnnqqbot-3.0.0.tgz`（785KB，495 条目，无 `.map`/测试/文档）

### 已知限制

- 引擎迁到模块后，停用对应模块会同时停掉其能力（`base.lifeSim/mood/bilibili` 为 null、相关工具/任务不注册）；数据仍留基础层 kinds 不丢。
- 模块配置改后即时生效；面板表单由 `modules.list` 返回字段自动渲染。
- 规则文件为 `{dataRoot}/config/rules.json`；`40-门禁规则.md` 与 `docs/门禁规则.md` 由保存动作自动重写。


## 2.4.1（2026-12-16）

- 修复：`life-heartbeat` 先 `runTick()` 再检查冒泡窗，30 分钟短活动块不再漏；`nar-life` 2.0.1。
- 自检新增断言；`node scripts/check.mjs` 109 项全绿。
- 合规项同 2.4.0（无新增依赖/数据/端点）。

## 2.4.0（2026-12-16）

### 功能

- 生活模拟（`lib/life-sim/` + `modules/nar-life` 2.0.0）：素材→生活设定→每日计划→生活流→被动注入→心跳冒泡→情绪/八维。
- 合并原 `misc-proactive` 到 `nar-life`：`/主动`、`fire_proactive` 保留；新增 `/生活计划`、`read_life_detail`。
- 旧件归档 `archive/modules-20261216/`；`lib/base/life` 移除，`base.lifeSim` 门面替代。

### 修复（根因）

- `speak-budget.mjs`：`deps` 未定义 + `trySpeak` 参数错位 → 全局主动预算从未生效/落盘；现统一签名 + 磁盘恢复。
- `loadRegistry` 只合并 kinds → 缺 `moodAxes` 时情绪轴写不进；默认注册表补 `moodAxes`/`lifeSim`。
- 模块升级不清理旧版本已删文件 → `autoInstallBuiltinModules` 现在会清掉旧 `.js/.mjs`。
- 两处跨零点误报测试（新人日限、心跳固定时间戳）→ 改用固定北京时间。

### 合规检查

- [x] LICENSE（MIT）与 README 一致；THIRD_PARTY 未新增第三方代码
- [x] 包体不含测试夹具/用户数据/真实 openid/群号/凭据（夹具全在 `scripts/check.mjs`，不进 `files`）
- [x] 无新增硬编码设备路径；素材全部读 `Bot/`（由用户提供，不在发布包）
- [x] 只走官方 API：`promptAgent` / 发送统一出口；无裸 HTTP
- [x] 冒泡有静默时段/活跃群/聊天中/日限/同群间隔/同事件/全局预算；`/主动` 仅主人
- [x] 注入硬上限 300 字符且 ≤ 人格卡运行时 30%；无内部词泄漏
- [x] 日志只落本机 diag；不写群友输入原文
- [x] `node scripts/check.mjs` 109 项全绿
- [x] `node scripts/pack.mjs` 可产出 tgz（`files` 白名单未变）

### 已知限制

- 没有 LLM 路由时生活设定不生成（不注入），计划走素材计划（仍可运行）。
- 生活流为全局生活→每群一份，不按群区分。
- 冒泡窗由计划 `bubble` 决定，LLM 可能标在忙时（仅数量提示，不强制）。

## 2.1.7（2026-12-15）

### 功能

- 人格 Tab（新）：人格根/规则目录真实路径、角色卡与规则在线读写、单文件与整包 zip 导入、默认/群级人格切换。
- 工具指引按用途重分类（人格/记忆/群管理/玩法/网上/运维/其它），未分类工具会显式标出。
- 人格规则补「权限与门禁」「人格文件」「表达」三节，与插件真实门禁一一对应。

### 修复（本版本内）

见 CHANGELOG 2.1.7：生活流死锁、主动说话配额串台、情绪轴冻结、调度补跑/改周期、resolveBotRoot 幂等。

### 合规检查

- [x] LICENSE（MIT，保留上游腾讯版权声明）与 README 一致
- [x] THIRD_PARTY.md 记录上游与依赖许可证
- [x] 包体不含任何测试代码、测试数据、用户数据、真实 openid/群号/凭据（已解包 grep 验证）
- [x] 包体不含 sourcemap、node_modules、scripts、docs
- [x] 无硬编码设备路径（扫描 tracked 文件：0 处）
- [x] 无远端上报端点；日志只落本机并自动轮转
- [x] README 含安装、使用、配置、数据位置、隐私、已知限制、卸载与清除
- [x] CHANGELOG 有本版本条目
- [x] `node scripts/check.mjs` 全绿（88 项）
- [x] `node scripts/pack.mjs` 从干净状态可产出 tgz

### 待办（不影响上架）

- 仓库里保留了 94 个 `*.d.ts` / `*.map`（开发期产物）。包体已排除 `.map`；
  若要求仓库也绝对干净，可后续统一删除（不影响运行，只是少了类型声明）。
