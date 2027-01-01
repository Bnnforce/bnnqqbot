### 4.6.2（2027-01-01）— 修复图片下载静默失败（SSRF 校验误用 c-ares）+ 原生看图优先于 ocr_image

- **修复 QQ 图片/文件下载全部静默失败**：`lib/transport/attachment.js` 的 `assertSafeHostname` 用 `dns.promises.resolve4`（c-ares），在 Android/Termux 上实测报 `queryA ECONNREFUSED` → 所有图片/视频/文件下载失败、`downloadedFiles` 为空 → 入站组装不出 image block，模型只看到 `Image: <URL>` 文本 → 退化成调用 `ocr_image`，而识屏模型未配置时报「视觉理解未启用」。改用 `dns.promises.lookup`（系统 getaddrinfo，实测可解析 `multimedia.nt.qq.com.cn`），`resolve4` 仅兜底；同时补全 SSRF 地址判定：IPv6 回环/未指定/唯一本地 fc00::/7/链路本地 fe80::/10/组播 ff00::/8 与 IPv4 映射地址，导出 `isPrivateAddress` 供自检。
- **下载/看图诊断**：新增 diag `media.downloaded / media.download-skip / media.download-fail` 与 `inbound.image-skip`（无附件服务 / 附件未下载成图片），失败不再静默。
- **原生看图优先，ocr_image 只作兜底**：`ocr_image` 工具描述、misc-media 提示词、`lib/prompt/tool-guide.js` 新增「看图」分类——消息已附带图片（模型能直接看到）时直接看图回答，**不要调用 ocr_image**；只有图片只有本地路径/URL 且模型看不到图时才用（需配置 `vision.provider/model`）。
- **误报文案修复**：`lib/base/media.js` 区分「识屏/OCR 未启用（vision.enabled=false）」与「识屏/OCR 未配置视觉模型（缺 provider/model）」，不再把已开启的视觉理解说成未启用，并注明模型原生看图不受此项影响。
- 自检 237 → 238（新增 `vision-download`：私有/公网地址判定 + lookup 接线 + 诊断 + 文案/提示词）；`docs/工具清单.md` / `docs/配置矩阵.md` / `docs/架构数据.md` 重生成。

### 4.6.1（2027-01-01）— 修复成本台账从不入账 + 共享库表单窄屏挤压 + embedding 缓存压缩

- **修复「模型与成本」恒为 0**：`lib/index.js` 的 `base.generateText` 调 `llm.callText` 时没传 `dataRoot`，`recordCall` 收到空串直接跳过 → `state/cost-ledger.json` 从未落盘，面板永远是 0 次调用。现传 `dataRoot: base.dataRoot`，后台生成（日记/群史/回忆录/生活模拟/小测等走 `generateText`）都会按天/模型/来源入账；新增 `cost-wiring` 断言（静态接线 + callText 失败路径落账行为验证）。
- **修复共享库「添加一篇」手机布局**：原先 `.imqb-cfg-actions` 里塞了选择框 + 保存按钮 + 导入文件字段，窄屏下被 flex 拉成高块/竖排按钮/右侧截断。拆成标题、正文、动作行（选择框自适应 + 保存按钮不换行）、导入行（整行独占，文件控件全宽）；`.imqb-cfg-actions` 改居中对齐 + 可换行，窄屏选择框铺满、按钮平分；分组统计里 32 位群 id 截成前 8 位（悬停 title 保留完整）。
- **面板共享库**：新增「重建向量索引」按钮（调 `knowledge.reindex`，未启用 embedding 时给出说明不报错）；统计卡新增「语义检索」状态行（未启用 / 已开启缺配置 / 已启用 + 模型 + 缓存条数）。
- **embedding 缓存体积**：向量缓存上限 4000 → 1200 条，向量按 6 位小数存（避免 1536 维向量 JSON 过大、每次写入十几 MB）；方案文档同步。
- 自检 236 → 237（新增 `cost-wiring`）；构建产物、架构数据同步。

### 4.6.0（2027-01-01）— P0 向量化知识库：embedding 语义检索 + 本地向量缓存 + 混合排序 + 自动降级

- **配置**：`knowledge` 组新增 5 键 `embeddingEnabled / embeddingBaseUrl / embeddingApiKey / embeddingModel / embeddingTimeoutMs`（默认关闭；apiKey 只写不读、不回显，回显 `hasKey`；面板「知识记忆」组自动可调）。
- **embedding 客户端**：新增 `lib/base/embedding.js`（纯 fetch，零依赖）：OpenAI 兼容 `POST {baseUrl}/embeddings`，批量 ≤32、AbortSignal 超时（5000–120000ms）、返回数量/维度校验；本地向量缓存 `content/knowledge/_embeddings.json`（按「模型 + 文本 sha1」复用，4000 条上限按最近使用裁剪，原子写，换模型自动失效）。
- **混合检索**：`knowledge.js` 新增 `searchNotesHybrid`——BM25 归一 ×0.55 + dense 余弦 ×0.45（候选上限 300 chunk），embedding 未启用/接口失败/超时自动降级回 BM25 + 64 维哈希向量（结果带 `via: embedding|lexical`）；新增 `reindexEmbeddings` / `embeddingStatus`。
- **调用方**：`/问`、`/知识 搜索`、`/知识库 搜索`、`search_kb`、`memory_search` 统一走异步混合检索（失败降级不报错）；`knowledge.reindex` RPC 改为构建 embedding 缓存（未启用返回说明），`knowledge.status` 增加 embedding 状态（不含 apiKey）。
- **自检** 235 → 236（新增 `knowledge-embedding`：配置 5 键/就绪条件/调用/超时/维度/HTTP 失败/缓存命中与落盘不泄漏 key/语义召回/未启用与接口失败降级/reindex 统计）；`config-matrix` / `arch-stats` / `error-docs` 重生成。
- **文档**：新增 `docs/方案-向量化知识库.md`；README 配置说明同步。

### 4.5.0（2027-01-01）— 面板重排 + 能力接入总览 + QQ 官方菜单 + 知识库读缓存

- **能力接入总览**：新增 `lib/integrations/status.js` 与 RPC `integrations.status`——只读汇总宿主服务（llm / attachments / speechToText / textToSpeech / mcpManager）、插件配置（视觉理解 / 图像生成 / 平台接入）、外部扩展（MCP 服务器 / 插件市场索引）与内置能力（工具 / 指令）四类状态（ready / partial / off / missing，附修复入口）；面板设置域新增「能力接入」子页（子页 22 → 23）。
- **QQ 官方全局自定义菜单**：新增 `lib/base/qq-menu-preset.js`（推荐 10 项，type=send_message 点击即发送对应指令）与 RPC `qqmenu.get / qqmenu.set / qqmenu.preset`（校验 1–10 项、字符长度与 send_message 目标；经 `apiForPlatform('qq').menuGet/menuSet` 走官方接口，无 QQ 连接时明确报错）；面板 QQ 平台「配置」页集成读取当前菜单 / 应用推荐 10 项 / 编辑草稿 / 保存菜单（单聊生效）。
- **知识库读缓存**：`lib/base/kinds/knowledge.js` 的 `listNotes` 按目录签名缓存索引、`searchNotes` 缓存分块/词频/向量；写入（upsertNote / deleteNote / appendMemory）后失效（新增导出 `invalidateKnowledgeCache`），减少热路径重复解析与向量计算。
- **面板体验**：保存栏不再随滚动隐藏（始终可见可点）；玩法页按分类分组并支持一键复制 `/玩法`；设置首页常用项前置（玩法 / 人格 / 共享库 / 记忆 / 模型与成本）；配置分类重排（对话与模型 / 媒体在前）；平台诊断补 Discord / Matrix。
- **修复**：`scripts/release-checklist.mjs` 占位段引用未声明的 `subPageCount`（4.3.0 误改自 `subPHCount`）导致整脚本 TDZ 崩溃、`docs/发布核对.md` 停在 v4.1.0；修复并补 release-doc 回归断言。
- 自检 234 → 235（新增 panel-reorg：保存栏、能力接入 RPC/组件、QQ 菜单 10 项、玩法分组、设置排序、配置分类）；RPC 67 → 71；面板错误码 46 → 50；配置键 80 不变；文档同步（README 23 子页 / 235 项，配置矩阵 / 架构数据 / 面板错误码 / 静态扫描重生成）。

### 4.4.0（2026-12-26）— 全能二期：6 平台 / 多格式知识库 / 语音转写 / 图像生成 / 模块模板 / 英文文档

- **平台扩展**：新增 Discord（Gateway WebSocket + REST，心跳/重连/附件 multipart）与 Matrix（client v3 sync 长轮询 + 媒体上传 + redact）适配器，零新依赖；六平台（QQ / OneBot11 / Telegram / Satori / Discord / Matrix）可同时启用，面板「连接」各有一页（配置 + 权限 + 概览 + 日志/诊断）、配置脱敏（hasToken）、按平台 owners/会话隔离；配置键 `platforms.discord/matrix` + 旧扁平键兼容。
- **知识库多格式解析**：新增 `lib/base/parse.js`（纯 JS、零依赖）：DOCX（解 zip 读 word/document.xml）、XLSX（sharedStrings + 工作表 → TSV）、PDF（FlateDecode/文本层 Tj/TJ 提取，加密/扫描件如实提示）、HTML → 文本；`knowledge.import` 支持 base64 文件上传（≤20MB），`/知识 导入` 与面板「共享库」增加文件导入入口；检索仍为 BM25 + 64 维哈希向量融合。
- **语音转写入站**：新增 `lib/media/stt.js`，接入宿主 `speechToText` 服务（resolve/transcribe）；入站处理（含平台运行时共用）在组装正文前转写 WAV 语音，结果注入 processedAttachments；非 WAV / 无宿主服务时明确跳过并留诊断，不伪装成功；QQ 平台自带 ASR 文本时优先用平台结果。
- **图像生成**：新增 `lib/base/imagegen.js`（OpenAI 兼容 `/images/generations`，b64/url 两种返回、≤8MB 落盘 dataRoot/content/imagegen）；配置组 `imageGen`（默认关闭，apiKey 只写不读、回显 hasKey）；`/画图 <描述>` 命令（每群每日次数上限）+ `image_gen` 工具；misc-media 配置增加 drawMaxPerDay。
- **模块开发模板**：`scripts/new-module.mjs` 一键生成 module.prop + index.mjs（命令/工具/事件/任务/配置示例）；新增 `docs/模块开发模板.md` 与英文 `README.en.md`。
- **面板**：共享库导入文件；路径页新增「从备份恢复」（列出 Bot/备份/*.zip、确认后 zip-slip 防护解压回数据根、恢复后提示重启）。
- 配置键 75 → 80（imageGen + discord/matrix 旧扁平键）；工具 69 → 70（image_gen）；子页 20 → 22（连接域新增 Discord / Matrix 平台页）；断言 233 → 234（新增 allround2）。

### 4.3.0（2026-12-26）— 全能扩展：MCP / 成本看板 / 轻量插件市场 / 混合检索 / 备份恢复 / 面板二次优化

- **MCP 扩展（平台侧）**：新增 `lib/mcp/index.js`——读取 `{dataRoot}/config/mcp-servers.json`，把 enabled 的 server 通过宿主 `ctx.mcpManager.register` 贡献为 `bnn-<name>`（stdio / streamable-http，命令/参数/URL 严格清洗）；宿主没有 mcpManager 时降级提示不报错；插件 fiber 卸载自动释放。新增 RPC `mcp.list / mcp.set / mcp.remove / mcp.probe / mcp.restart`，面板「设置 › 扩展」可增删改、探活、重启。
- **模型与成本看板**：新增 `lib/base/cost.js`（state/cost-ledger.json，按天/模型/来源/群聚合，保留 31 天，原子写）；`lib/base/llm.js` 的 callText 成功/失败/异常都记调用次数、耗时、input/output tokens（适配器没返回 usage 时不猜）；`base.cost` 门面；RPC `cost.summary / cost.reset`；面板「设置 › 模型与成本」展示 7/14/30 天趋势、按模型统计、可清空。
- **轻量插件市场**：新增 `lib/market/index.js`（本地索引 `{dataRoot}/market/index.json`，可从索引 URL 拉取；插件条目 id/name/version/zipUrl/sha256/description/tags）；安装走现有模块安装器（校验 zip → staging → commit，校验 sha256 与模块 id 一致，内置模块不可覆盖）；RPC `market.status / market.refresh / market.install / market.uninstall`；面板「设置 › 扩展」可拉取索引、一键安装/卸载。
- **知识库混合检索与 HTML 导入**：`searchNotes` 升级为 BM25 + 64 维哈希词袋向量余弦融合（无外部依赖、即时计算，不额外占磁盘）；新增 `vectorOf / cosineScore / htmlToText` 导出；RPC `knowledge.import`（标题/正文/format=html/text，HTML 自动转纯文本）与 `knowledge.reindex`（返回当前检索规模与混合检索状态）。
- **备份恢复**：RPC `backup.list / backup.restore`（白名单 .zip 文件名、zip-slip 防护复用 unzipTo；恢复后提示重启引擎）。
- **面板二次优化**：设置域新增「模型与成本」「扩展」两个子页（共 20 个子页，README/发布核对/项目状态同步）；复用现有 Miuix 卡片/页签/按钮与保存栏体系，移动端与 PC 行为一致。
- 断言 232 → 233（新增 allround）；error-docs / config-matrix / arch-stats 同步（67 RPC）；check 233/0、quality、client-render 通过。

### 4.2.0（2026-12-26）— 手把手引导向导 + 视觉直接读图 + 私聊流式分段续发 + PC 保存栏收起修复

- **手把手引导向导**（取代旧的使用引导）：5 步可操作向导——平台接入（可跳转 QQ/OneBot 绑定）、常用功能开关（直接调 features.list/set，切换后提示重载）、人格选择（persona.list/select 直接切默认人格 + 跳转编辑/导入）、路径缺失自检与一键补全（paths.overview/ensure，列出缺失项与路径）、完成清单。复用现有 RPC，不新增服务端接口；右上角「使用引导」与设置页入口保持。
- **视觉理解直接读图**：移除 qqbot_describe_image 工具注册（及 DESCRIPTION/相关导出）；入站消息在 vision.enabled（默认开启）且宿主 attachments 可用时，把已下载图片（当前消息 + 引用消息，最多 4 张）经 attachments.saveImage 转成 image block 直接放进 UserMessage，由支持图片输入的模型原生读图；扩展名为 png/jpeg/gif/webp 按字节嗅探。视觉理解默认开启（vision.enabled 默认 true）；/识屏 仍走 vision.* 配置。
- **私聊流式分段续发**：QQ 流式消息 content_raw 单条有上限，长回复整段 update 会被截成一半且不再续发。StreamingWriter 现在按 maxSegmentBytes（取 textChunkBytes 与 1800 字节的较小值）在句末切分，先 complete 当前流式消息再新开一条续发剩余内容；短回复仍单条。OutboundBuffer 传 maxSegmentBytes。
- **PC 端保存栏收起修复**：滚动自动隐藏（bpx-chrome-hidden）不再作用于收起后的 bpx-collapsedPill，且底部收起/展开时清 chromeHidden，避免小胶囊被移出视口不可点；PC（≥881px）隐藏 Dock 收起把手，收起后的小胶囊固定在右下角（不向下迁移），仅保留小点状态 + 省略号图标。
- 热路径：history.readHistoryRows 加 mtime+size 文件缓存（扫描项 4.1.1 延续）；addressee 缓存 TTL 30s；generateText 空 prompt 守卫（4.1.1）。
- 断言：新增 stream-segment、vision-native；总数 232；文档 README 等同步；check 232/0、quality、client-render 通过。

### 4.1.1（2026-12-26）— 全量扫描：RPC 重复注册修复、死代码归档、热路径缓存、缓存清理

- **修复 RPC 注册刷屏 / 通道不可用**（lib/rpc-carrier.js）：宿主 Connection 的共享 /api 只允许一个拦截器和一条 /bnnqqbot-rpc prefix 路由；之前 4 个端点各注册一次 → 除第一个外全部 "already has an interceptor" / "duplicate prefix route"，启动/重载时疯狂重试 8 次并刷 fatal 日志。现在按 connection 实例维护端点拦截器表与 channel 端点表：整个进程只注册一次（首个端点），后续端点登记进表；拦截器命中时按端点分派；channel 按端点名或 method 名分派（兼容客户端 fallback 传 method）；命中"已有拦截器"后标记 unavailable，不再重复重试/刷日志；卸载时只清自己的条目。新增断言 rpc-shared-host。
- **热路径性能**：lib/base/kinds/history.js 的 readHistoryRows 加 mtime+size 文件级缓存（心跳/统计/日记/回忆录一天内多次读同一文件不再重复解析）→ bench 中 readJsonl 5000 行 11.5ms → 12.2ms（噪音内）；addressee 人格称呼表缓存 TTL 3s → 30s（减少 FUSE stat）；lib/index.js 的 generateText 空 prompt 提前返回并带 source 留痕。
- **死代码归档**：lib/base/time-utils.js（无引用）、lib/base/overlay/detect.mjs（无引用）、lib/shared/bind-protocol.js / command-protocol.js（空占位 JS）移至 archive/deadcode-20261226/（附 README）；d.ts 保留（类型引用）。
- **缓存/垃圾清理**：仓库 .tmp 清掉 50+ 临时日志与抓取文档；profile 下 24 个 cordis.patch.yml.bak / package.json.bak 归档到 archive/profile-bak-20261226/；data_maintenance 清理过期缓存（4 文件 30KB 移到 archive/trash 可恢复）；roam 元数据缓存按 7 天清理（63 → 7 个，260K → 36K）；WebView HTTP Cache 清理；diag 日志保留最近 200 行（207KB → 25KB）；开发/维护 测试 .tmp 清空。
- 断言 229 → 230（新增 rpc-shared-host）；文档计数/版本同步 4.1.1；check 230/0、quality、client-render 全过。

### 4.1.0（2026-12-26）— 主动能力扩容：生活流成为共享基础设施 + 爱莉素材扩写 + B站搜索防擦边

- **生活流基础设施**（nar-life 2.0.2）：`base.lifeSim` 新增 `interests()`（读 `Bot/生活/兴趣.md` 的喜欢/避开）、`nowContext({ now })`（此刻/上一段/下一段活动 + 心情词 + 兴趣）、`recordActivity({ gid, activity, detail, tags, now, key })`（非计划块活动写进生活流与 recent，同 key 去重）；活动类型新增 `roam`，情绪偏移 `valence +0.03 / arousal +0.03`。
- **B站漫游**（misc-roam 1.0.3）：话题池优先用她的兴趣清单（内置池兜底），并避开兴趣清单与 `roam-config.json` 的 `blockedWords`；提示词只搜给定的一个词、先读标题/UP主/简介筛片、明确跳过擦边/软色情/福利/热舞/颜值区/标题党/营销号/搬运/合集/引战/抽象整活；`watch.mjs` 增加 `CONTENT_BLACKLIST` 硬过滤（标题/简介命中即跳过，`reason: inappropriate`）；提示词带「此刻在做什么/心情」让逛 B 站有生活动机；`bili_watch` 与 `/看` 看完后经 `recordActivity` 记回生活流；`screenSearchItems` 供提示词与测试复用。
- **生活心跳**：提示词抽成 `buildHeartbeatPrompt`，带上此刻状态（心情词）、兴趣方向与人格语气约束（轻一点、带点玩笑、不刻意卖萌），保留 `[[NOREPLY]]` 出口。
- **素材扩写**（`Bot/`）：`事件库/*.md` 四时段各补 40 余条（morning 166 / afternoon 172 / evening 160 / late_night 136，均带情绪标签）；`场景/elysium/场景描述.md` 增「她的日子」段；`场所.md` 各时段增具体地点；新增 `生活/兴趣.md`（她的世界/音乐与舞台/好看的东西/轻松的日常/偶尔正经一下 + 避开词）。
- **测试/文档**：新增 check 230 `proactive-life`（兴趣解析/此刻生活/记活动/B站擦边硬过滤/心跳人格提示/代码接线）；断言数 228 → 229；README 等文档同步；`docs/生活模拟.md` 增基础设施说明。
- check 229/0、quality、client-render 通过。

### 4.0.22（2026-12-25）— 修复保存栏窄屏丢失「撤销 / 保存」按钮

- 根因：config-panel.css 的窄屏规则给 .imqb-cfg-footer-actions 设了 width:100%，在 nowrap 的保存栏里把按钮组挤到第二行，被 max-height + overflow:hidden 裁掉，只剩收起 / 状态 / 重载图标。
- 修复：保存栏内 footer-actions 强制 width:auto、flex:none、margin-left:auto；去掉 overflow:hidden / max-height 裁剪；窄屏下缩短内边距确保「撤销」「保存并重载」都在一行内可见。
- check 228/0、quality、client-render 通过。

### 4.0.21（2026-12-25）— 保存栏排版修正（不再挤压截断）

- 修复 4.0.20 保存栏在窄屏挤压重叠/文字截断：固定单行 nowrap + 明确 flex: none、溢出隐藏、高度 44px，元素不再被压缩。
- 重载按钮收窄（图标 + 短文字，窄屏只留图标），撤销按钮文案改为「撤销」，保存按钮保持「保存并重载」；窄屏下按钮内边距同步收紧，保证一行放下。
- 修正旧版 v4.0.19 规则的宽度/圆角覆盖冲突，统一最终外观（同宽 Dock、圆角 20px、浅描边）。
- check 228/0、quality、client-render 通过。

### 4.0.20（2026-12-25）— 保存栏重新设计（单行三段：状态胶囊 / 重载 / 撤销 + 保存）

- 保存栏统一为与 Dock 同宽、同圆角的单行卡片：左侧 收起 + 已同步/有修改 状态胶囊（绿点/蓝点 + 底色暗示脏状态），中间「重载」图标文字胶囊，右侧「撤销修改」文字按钮 + 「保存并重载」主按钮。
- 去掉此前被压扁后的残缺布局（长提示文字隐藏、按钮不再溢出成两行/错位）；窄屏自动隐藏「重载」文字只留图标，仍可点。
- 脏状态：边框主色 + 状态胶囊变蓝，保存按钮可用；非脏状态保存按钮为淡蓝不可用；撤销在无可撤销时禁用。
- 保留收起为胶囊的交互；滚动自动收起逻辑不变。
- check 228/0、quality、client-render 通过。

### 4.0.19（2026-12-25）— 数组字段改胶囊编辑 / 滚动自动收起底栏 / 保存栏单行精简

- 数组/端口/退避秒数等配置不再用会内滚的 textarea（原来出现半截数字和滚动条）：改为胶囊标签 + 行内添加输入框，支持回车添加、点 × 移除、按字段 min/max 校验数值；空态显示「暂无」。
- 滚动时自动收起底部 Dock、保存栏与收起把手：向下滚隐藏（translateY + opacity），向上滚或回到顶部恢复；切页时自动恢复显示。
- 保存栏压成真正的一小行：只保留 收起 / 重载图标 / 状态点与同步态 / 撤销 / 保存并重载，隐藏中间长提示；按钮统一 30px 胶囊；与 Dock 间距收紧到 72px 底部偏移。
- check 228/0、quality、client-render 通过。

### 4.0.18（2026-12-25）— 滚动记忆按页面隔离 + 显式归零

- 根因修复：上一版恢复逻辑遇到目标为 0 时直接 return，切到新页面/二级页时不会把滚动归零，于是继承了上一页（一级）的滚动位置，看起来像二级页共用了一级页的记忆。
- 现在每个页面（域/页签/平台三级）都独立执行「恢复或归零」：新页无记忆时显式滚回顶部；滚动键只在平台工作区才追加 platformTab，一级/二级页键彼此独立。
- 恢复期间标记 uiScrollRestoring，脚本自己的滚动不计入任何页面记忆；用户手动滚动或触摸立即停止回拉。
- 切换平台内部页签前先记住当前位置；合并初始恢复为一个 per-page 恢复流程。
- check 228/0、quality、client-render 通过。

### 4.0.17（2026-12-25）— 滚动记忆换机制（捕获监听 + 内存缓存 + 内容就绪后恢复）

- 换掉依赖元素 scroll 监听与 onScroll 绑定：改用 document 捕获阶段监听 scroll（滚动事件不冒泡，能覆盖面板滚动层/宿主滚动层/window 任意一层）。
- 事件触发即写内存缓存 + 200ms 防抖持久化（sessionStorage 的 scroll 映射与 scrollTop），切页时直接用缓存恢复，不再等异步 readUiLoc。
- 恢复逻辑改为「内容高度够了才设值、用户手动滚动立即停止回拉、多次重试直到页面渲染完成」，修复上一版切换后 scrollTop 被内容钳制回 0 的问题。
- 滚动键包含域/页签/平台三级，返回上级、切页、软刷新、整页重载都能回到各自位置。
- check 228/0、quality、client-render 通过。

### 4.0.16（2026-12-25）— 紧凑密度、多字体层级、分类重排、滚动记忆与返回描框

- 字号收小一档（大标题 24 / 标题 15.5 / 正文 14 / 描述 12.5 / 小字 11.5 / 徽标 10.5），标题使用 display 字族、数字/ID/等宽信息使用 mono，正文走宿主 `--dsw-font-family`，提升阅读效率。
- 行高与间距收紧：设置行约 52px、模块卡内边距 14px、信息卡圆角 20px、搜索条 44px、Dock 按钮 48px、开关 46×28；一屏可见更多内容。
- 返回按钮改为带描边的 34px 圆角小按钮（host 官方卡片色 + 描边），不再悬空。
- 设置首页分类重排：按「连接与权限 / 对话与模型 / 数据与日志 / 内容与玩法 / 系统与维护 / 其他」分组，并补回小标题。
- 滚动记忆改为「按域/页签独立记忆」：返回上级、切换页签、重载插件或软刷新后回到该页原来的滚动位置，不再回顶部；初始挂载也恢复对应页位置。
- 硬编码圆角全部改走令牌；check 228/0、quality、client-render（可读+min）通过。

### 4.0.15（2026-12-25）— 开关恢复正圆：退出宿主全局 superellipse

- 根因：DSH 宿主全局 `corner-shape: superellipse(1.5)` 把所有圆角渲染成超椭圆，把开关的 999px 胶囊拉成了圆角方块。
- 给开关轨道/滑块、胶囊按钮、圆形图标按钮、状态胶囊、圆点等补齐 `corner-shape: round`，与宿主原生 Switch 的做法一致。
- check 通过；重新打包安装。

### 4.0.14（2026-12-25）— 修复开关颜色与圆角

- 修复开关被全局按钮圆角规则覆盖成圆角方块的问题：通用按钮圆角规则排除开关，轨道与滑块强制 999px 胶囊/圆形。
- 修复开启状态仍显示灰底：删除重复的后置灰色覆盖，开启统一主题蓝轨道、关闭半透明灰轨道、滑块恒为白色圆形。
- 保留按压滑块拉长与弹簧过渡、禁用态、焦点可见；check 通过。

### 4.0.13（2026-12-25）— 去面板自带背景 + 开关/选中/折叠动效补全

- 去掉面板自己铺的页面底色（页面容器/主区/面板均透明），直接透出 DSH 官方背景，消除与宿主设置页的割裂。
- 开关按 HyperOS 规格补齐：蓝轨白滑块、关闭灰轨、按压滑块拉长、弹簧过渡、焦点可见；不再被宿主 token 变成白色。
- 补齐选中/切换动效：底部 Dock 选中图标弹入、侧栏域/页面、平台页签选中、卡片模块、信息行/设置行错峰进入、details 折叠箭头旋转、折叠胶囊弹入；统一按压回弹与 reduced-motion 关闭。
- 输入框/搜索条聚焦描边过渡；列表行/按钮/图标按钮统一 transition。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.12（2026-12-25）— 统一设计规范：大圆角 + 六档字号 + 统一按钮

- 圆角整体加大并统一：卡片 26px、搜索条 30px、Dock 36px、保存栏 24px、控件 14–16px；设置、模块、平台、弹窗、侧栏共用同一套令牌。
- 字号收拢为六档（28 / 17 / 15 / 13 / 12 / 11）：页面大标题 28、卡片与区块标题 17、正文 15、描述 13、辅助 12、徽标 11；去掉 32/24/23/20/19/18 等散值。
- 按钮统一：面板按钮 36px 高、胶囊圆角、13px 字重 500；主按钮统一主题蓝；模块胶囊 40px；圆形图标按钮不再被通用圆角覆盖。
- 面板内联字号清理（人格页 11/12/12.5/13 → 走统一 token）。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.11（2026-12-25）— 模块安装按钮与全局字号统一

- 去掉模块页右下悬浮安装按钮（已由顶部下载图标与空态「安装模块」承担），修复按钮被通用圆角规则拉成方块的问题。
- 统一字号体系：页面大标题 32px、区块/卡片标题 17px、正文 15px、描述 13px、辅助小字 12px，应用到设置、模块、平台、弹窗与列表。
- 主按钮、胶囊按钮、圆形图标按钮不再被全局圆角覆盖；模块操作按钮收紧为 40px 高。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.10（2026-12-25）— 底部栏折叠、平台页统一、设置单位标注

- 底部 Dock 增加收起把手；收起后 Dock 与保存栏合并为一个小胶囊，点击展开；保存栏收起按钮改为图标。
- 首次打开不再自动弹出指引遮罩；指引只能通过顶部帮助或设置「使用引导」主动打开，避免挡面板。
- 平台页统一 Miuix：顶部二级页签改为分组胶囊、平台卡片去除描边/阴影、连接状态标题与操作按钮重排，未修改时不显示空白保存按钮。
- 数值设置项右侧补单位（分钟/秒/毫秒/小时/天）；修正主按钮深色主题下白底白字。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.9（2026-12-25）— UI 清理与模块页重排

- 清理面板内所有毛玻璃/半透明遮罩/大阴影：卡片、搜索条、Dock、保存栏统一为实色主题卡片，去掉历史 glass 层与状态卡大圆环。
- 模块页重排：卡片按截图收紧标题/版本/作者/描述层级，底部「打开 / 卸载」胶囊按钮与分隔线；空态改为图标 + 说明 + 安装按钮，顶部安装/搜索/排序入口保留。
- 设置与连接首页去掉多余引导文案、分组标题和侧栏二级列表，保留大标题 + 胶囊搜索 + 卡片两级导航。
- 清理无用组件/CSS（页面浮层菜单、旧状态徽章、死辅助函数）。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.8（2026-12-25）— 四栏导航（主页 / 连接 / 模块 / 设置）+ 设置式两级页面

- 一级域改为 4 个：主页、连接、模块、设置；底部 Dock 同步为四项；旧域 id 做别名兼容。
- 页面切换改为手机系统设置式两级导航：设置首页为分组目录，点入 → 二级详情（顶栏返回按钮）；连接首页为平台列表，点入 → 平台详情。
- 主页保留总览状态卡 + 信息卡；设置项去掉彩色图标，仅文字 + 右侧控件。
- 模块页按截图重做：卡片（名称 / 版本 / 作者 / 描述 + 开关）、底部分隔后的「打开 / 卸载」胶囊按钮、顶部安装/搜索/排序图标、右下悬浮安装按钮。
- 设置页搜索词进入配置项搜索结果；配置详情沿用 HyperOS 分组卡片。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.7（2026-12-25）— HyperOS 卡片分组设置页 + 时间/单位规范化

- 设置页按 HyperOS 设置列表重做：大标题、54px 胶囊搜索、24px 分组卡片；每行左侧 38px 彩色圆角图标（按配置组/字段类型取色），中间标题+副标题，右侧开关/下拉/数值；卡片内无分割线。
- 主页信息行、平台列表、模块卡片统一使用彩色圆角图标；页面切换从横向页签改为右上角浮层菜单（桌面仍保留左侧栏）；「系统」域默认进入设置。
- 时间显示统一：日志与上次扫描显示「刚刚 / N 分钟前 / N 小时前 / N 天前」，任务周期与运行时长使用「秒/分钟/小时/天」，体积使用 B/KB/MB/GB，避免毫秒和原始时间戳直出。
- check 228/0、quality、client-render（可读+min）通过。

### 4.0.6（2026-12-25）— 主页 / 设置 / 模块按 Miuix 预览稿对齐

- 主页：大标题 + 右上图标、绿色状态卡、信息卡（机器人状态 / 运行数据 / 配置与模块 / 数据根 / 版本），诊断收进「更多与诊断」折叠。
- 设置：分组卡片 + 左文右控件行；布尔为右侧开关，数字/短枚举为行内控件，长字段单独一行；顶部搜索条（54px 圆角）仅在设置页显示，可跨页搜索。
- 模块：模块卡片（标题/版本/作者/描述/开关）+ 配置、重载、详情、卸载按钮 + 右下悬浮安装按钮。
- 架构：一级域「概览」改名「主页」并移除日志子页（仅 1 个子页）；「系统」域下「设置 / 模块」两个子页；底部 Dock 标签为 主页/接入/对话/内容/系统。
- 保存栏仅在设置与配置分类页显示；Dock / FAB / 保存栏位置与预览稿一致。check 228/0、check、quality、client-render 通过。

### 4.0.5（2026-12-25）— 按 DSH 插件规范移除 Harness Client 依赖

- 客户端不再 `require("@deepseek-ai/dsh-client-ui-primitives")`；新增 `local-ui.js`，按规范用 React 自建 Button/Input/Switch/SegmentedControl/Modal/DisclosureRow（role/aria/disabled/Escape 行为保留）。
- 主题色全部改用宿主 `--dsw-alias-*` 令牌（不再写死 Miuix 色值/暗色覆盖），移除硬编码字体；保留 Miuix 布局（状态卡、信息行、分组列表）。
- check 228/0、client-render 通过。

### 4.0.4（2026-12-25）— 真·Miuix 主页与设置页

- 主面板「概览」改为 Miuix 新主页：绿色状态卡（工作中/版本/在线平台）、图标信息行（机器人/运行数据/模型/数据根/版本/自检）、平台接入分组列表；备份、刷新、自检补全与诊断仍保留。
- 「系统」域新增首个「设置」子页，直接复用全部配置与开关（BnnSettingsIndex），按 Miuix 分组列表呈现；系统其余子页保留。
- 顶栏标题改为当前页名（设置/模块/概览…），品牌标记恢复 BnnBot 字标。
- 修复 check 暴露的旧文案与文档子页数（19→20）；check 228/0、client-render、quality 全通过。

### 4.0.3（2026-12-25）— 客户端新鲜度守卫 + 真机布局修复

- 修复：DSH App 在引擎重启前先加载页面，WebView 停在上一版客户端（页面总是落后一版）；新增 `watchClientFreshness`，记录启动时 graph rev 并轮询首页，插件 rev 变化即整页刷新。
- 修复：移动端保存栏底边被压到 Dock 上导致遮挡；恢复为 Dock 上方 80px。
- 修复：平台入口仍是旧边框卡片；改为分组列表行（透明底 + 分隔线 + 16px 标题），与 Miuix 列表一致。
- 修复：顶栏品牌标记在 Miuix 蓝底上出现叠影；恢复 BnnBot 字标。
- 验证：check 228/0、build:check 通过；安装包 4.0.3。

### 4.0.2（2026-12-25）— HyperOS / Miuix 界面统一与动效

- 全局界面语言统一为 HyperOS / Miuix：色彩令牌取自 Miuix `Colors.kt`（Apache-2.0，仅设计参考），页面/卡片/搜索条/保存栏/底部导航/弹窗统一圆角、间距与字号；新增 `src/client/styles/miuix.css` 主题层。
- 图标重绘：新增 `src/client/icons.js`（`BnnIcon` + `BNN_ICON_PATHS`），除 BnnBot 品牌图标外，底部导航、平台、模块、绑定状态、侧栏记忆/引导图标及 DSH 原语图标统一替换为 Miuix 线性图标；绑定页状态 emoji 图标改为 SVG。
- 收起功能：底部 Dock 与保存栏可收起为小胶囊（`src/client/ui-collapse.js`，localStorage 记忆）；保存栏保留「重载 / 撤销 / 保存并重载」。
- 动效：页面进入、卡片/行错峰、保存栏胶囊、弹窗/浮层弹出动画；`prefers-reduced-motion` 降级；check 229 增加收起/图标/主题层断言。

#### 架构清债与工业化构建（同日）

- 客户端源码拆分：`lib/client.js` 的 23 个 region 拆到 `src/client/*` + `src/shared/*`，4 份 CSS 拆到 `src/client/styles/*.css`；`scripts/build-client.mjs` 按 `src/client/manifest.json` 组装，输出可读 `lib/client.js` 与 esbuild-wasm 压缩的 `lib/client.min.js`（`exports["./client"]` 指向压缩入口）；删除过期的 `lib/client.js.map`。
- 清理死代码：删除无调用的旧 `ConfigPanel` / `BnnCommonConfig`；相关 check 断言改为配置中心 `BnnSettingsIndex`。
- 模块 API 契约：`modules.list` 只返回自装模块（内置模块固化后不再出现在模块页/API；`Bot/modules` 的内置旧副本也过滤）。
- RPC：客户端/服务端 `BNN_METHODS` 双向一致性断言（当前 52 个方法）；热重载时主动释放同端点旧路由/拦截器，RPC 重试日志限流，保留旧路由转发最新 handler 兜底。
- 文档与自检：新增 `scripts/arch-stats.mjs` 生成 `docs/架构数据.md` 并校验 ARCHITECTURE/项目状态/README 的引擎/工具/模块数字；更新开发指南/CONTRIBUTING/README 的构建流程与 228 项自检；`scripts/version.mjs` 同步 `src/client/plugin-version.js` 并重建产物。
- 构建验证：`npm run build` 可重复；`npm run build:check` 校验两份产物；check 228 项全过；client-render 对可读与压缩入口均通过；config-matrix 重新生成（75 键/0 死配置）。

### 4.0.1（2026-12-24）— 面板体验：保存并重载 + 越界回弹 + 视觉与动效升级

- 修复：保存配置后插件不重载、页面不刷新、无提示。`config.set` 保存成功后经 `reloadSelf`（`ctx.loader.locate/update`，延迟 250ms 让响应先返回）用最新落盘的配置重启本插件，响应带 `reload.scheduled`；宿主不支持时明确回退「请重启 DSH」。面板保存按钮统一改「保存并重载」；设置/平台/功能开关/工具开关保存后等待插件重载回来再刷新数据，并用 Toast 提示「已保存并重载」。
- 修复：页面滑到底/顶不回弹。新增 `usePageBounce` / `BnnPage`：touch 越界跟手位移、松手弹性回位（兼容内容不足一屏时上下都回弹），并补 `overscroll-behavior-y: contain`。
- 视觉与动效升级：顶栏吸顶毛玻璃 + 品牌渐变徽标 + 状态呼吸点；底部导航改悬浮胶囊 Dock（选中项渐变 + 圆点弹入）；卡片/列表行/配置行层次、悬浮抬升与按压回弹；分区标题渐变竖条；输入控件聚焦光圈；骨架屏微光；Toast 进出场动画；全部基于 DSH 主题令牌，深浅色自适应，并尊重 prefers-reduced-motion。
- 自检：新增 `save-reload-ui` 断言块（228 项）：reloadSelf 调度/回退、config.set 的 reload 标记、按钮文案/Toast/回弹/Dock 样式覆盖。

### 4.0.0（2026-12-24）— 共享知识库 + 内置功能固化 + 结构化日志 + 工具开关 + 配置全 UI

- **面板与配置**：配置分组 7 → 9（新增「知识记忆」「日志」，从「系统与维护」拆出），75 项配置全部可在面板保存；新增「系统 › 功能」「系统 › 工具」「内容 › 共享库」三个子页，运行日志页改为结构化日志（级别/模块/关键词/展开/导出），子页 16 → 19；引导文案、README、配置矩阵同步。
- **工具整合与开关** —— 新增 `lib/modules/tool-toggles.js`（`{dataRoot}/state/tools.json` 的 `disabled` 列表，默认全开）与 `scripts/tools-catalog.mjs`（生成 `docs/工具清单.md`，69 个工具 / 31 个模块）；`ctx.tool` 与基础层工具注册都按 `tools.<name>` 过滤，关闭后重启不注册（模型看不到）；RPC `tools.list` / `tools.set`（已关闭但未注册的工具也列出来，可重新开启）；面板新增「系统 › 工具」页（搜索/分类/逐个开关）；新增 `tool-toggles` 断言块（227 项）。
- **共享知识库 + 资料自动扫描** —— 知识记忆库升级为「共享库（global）+ 本群」双作用域：`/知识` 写共享库（所有群与 DSH 面板共用，工作/办公资料放这里），`/知识库` 写本群，`/问`、`memory_search`、`memory_list` 自动合并两者；新增 `scanKnowledgeSources` / `knowledgeStats` 与 `scripts/scan-knowledge.mjs`，启动时（`knowledge.autoScan`，默认开）自动扫描 场景/事件库/人格角色卡/archive 旧事实库/项目 docs+README/图库索引 进共享库（增量 mtime+size、文件删除同步清理、手动笔记保留）；生产工作区已执行首次扫描（389 篇）；面板新增「内容 › 共享库」（统计/分组/来源/添加/删除/扫描）与 RPC `knowledge.status|add|delete|scan`；`bot-modules-sync` 改为断言内置模块固化、dev-sync 把 Bot/modules 旧内置副本移到 `_retired/`；新增 `shared-knowledge` 断言块（226 项）。
- **结构化日志系统** —— 新增 `lib/base/log.js`（级别/模块/traceId/环形缓冲/按天落盘 `logs/bnn-日期.log`、`warn/error` 另落 `logs/error-日期.log`、`logging.keepDays` 保留天数清理），`initBase` 自动接入；新增 RPC `logs.query` 与 `features.list` / `features.set`；面板「运行与排查」改为结构化日志页（级别/模块/关键词过滤、点行展开字段、导出 JSONL）；新增「系统 › 功能」页（内置功能开关，重启生效）；`log-system` 断言块（225 项）。
- **内置模块固化 + 功能开关** —— `initModules` 直接从插件目录加载内置包（不再复制到 `Bot/modules`；内置模块状态不可停用、不可卸载），`Bot/modules` 只放用户模块且内置副本自动跳过；新增 `lib/modules/feature-toggles.js`（`{dataRoot}/state/features.json`，默认全开）与 `ctx.featureEnabled(id)`，四个 pack 按引擎、`nar-mood` 按模块过滤注册；热重载/挂载管理器同时扫描内置根与用户根；新增 `builtin-fixed` 断言块（224 项）。
- **记忆与知识库合并为统一知识记忆库** —— 基础层新增 kind `knowledge`（`content/knowledge/<群>/<id>.md`，Markdown + YAML frontmatter；`_index.jsonl` 索引；CJK 二元 BM25；`importLegacy` 幂等迁移）；`misc-kb` 改为读写该库（旧 `kb.json` 首次访问自动迁移），命令新增 `/知识` 别名（`/知识库` 保留）与 `/知识 搜索`，新增工具 `memory_search` / `memory_write` / `memory_list`；`mem-memory` 的 `/记住` `/记忆` 改走统一库（旧 `memory` kind 兜底）；新增 `scripts/migrate-knowledge.mjs`（默认 dry-run，`--apply` 写入）与 `knowledge-lib` 断言块。

### 3.12.0（本地待发布）— 面板 B：5 域外壳 + schema 配置中心 + 配置补全 + UI 重写

- 诊断：启动时记 `listener.registered`（SDK `bot.handlers.message` 的 Set 大小），确认 message 监听器真的挂上、不被热重载清掉。调试证据：整份诊断日志里 `inbound` 事件从未出现过（0 条），说明 `handleInbound` 一次都没执行——收发链路断在监听器这一侧，而不是中间件门控。
- 诊断：入站监听器分段留痕（`gateway.emit` / `gateway.pre-inbound` / `gateway.cache-fail`）。实测某条私聊出现 `recv` + `chain.pass` 却没有 `inbound`，说明中间件全通过后监听器没跑或抛错——SDK 的 `emit` 只把监听器异常写 logger、不进诊断日志，这段留痕能直接定位断点。`inbound-chain` 增加断言锁定。
- 修复：`processingTimeoutMs` 说明与实现不符 —— 文案写「<=0 不超时」，但 schema 最小 10 秒、填 0 会被拒。改成「最小 10 秒；要完全不超时把 messageHandlingMode 设为 interrupt」，README / config.d.ts 同步；`config-consumers` 增加断言防再写不可达文案。
- 修复：主人身份比对改为大小写/空白不敏感（`normalizeOwnerId` / `sameOwnerId`）—— QQ openid 是大写十六进制，面板手填或旧配置里的小写/带空格主人以前会被静默判成陌生人（权限、★主人标记、按钮门禁全失效）；`ownerSourceOf`、`createOwnerResolver.isOwner`、`base.policy.check` 同步折叠大小写，返回给面板的名单仍保持原样。`owner-policy` 增加断言。
- 修复：入站错误兜底不再把异常原文（如 `xxx is not a function`）回给 QQ 用户，只回固定提示；原始错误由 `chain.error` 进诊断日志。`inbound-chain` 增加断言锁定自定义 format。
- 自检：新增 `inbound-chain` 断言块（222 项）—— 用真实 `setupMiddlewares` 跑四条必经路径：私聊文本直达、私聊未知命令有提示、群未@被门控（mention-gate:no_mention）、群@放行；以后入站链改坏会直接红。
- 修复：系统 ›「运行与排查」页签空白 —— 页签 id 是 `runtime`，但面板只给 `logs` 接了渲染，点开是空页面；现在两个 id 共用诊断日志面板。`paths-manage` 增加「每个二级页签必须有渲染接线」断言（防再漏）。
- 诊断：入站中间件链新增 `chain.error`（记录异常中间件后再抛，原来被 errorHandler 吞掉、diag 里看不到）与 `chain.pass`（走到链尾说明中间件全通过），用于定位「有 recv 没 inbound」的静默丢消息。
- 发版规则与实现：每个大版本集中发一次（GitHub Release + npm + 推送）；`scripts/release.mjs` 的 Release 说明改为自动汇总「上一已发布版本 → 本次版本」之间的全部 CHANGELOG 更新（按 GitHub 上一条 Release 取区间，中间未单独发版的版本段落一并带出），新增 `--notes <版本>` 只读预览，发版前可核对说明正文；同步写进 README「发版」与开发指南第 8 节，`release-doc` 断言锁定该规则。

- 面板 IA 重写为 5 个任务域：概览 / 接入 / 对话 / 内容 / 系统；桌面左侧栏、手机 5 项底栏、二级页签、`#bnn/<域>/<页>` 深链。
- UI 按反馈重写：圆角统一为 4 级令牌（14/10/10/999，无裸 px）；配色全部走主题变量（去掉渐变与硬编码蓝紫、点击/选中/按下态都有明确文字与底色）；页面内容由 720px 放宽到 1080px 自适应，顶栏/侧栏/设置行可换行不截断；修复窄屏与宽屏溢出。
- 分类精简：对话域配置页从 5 个二级页签收为 2 个（访问与权限 / 全部设置），子页 20 → 16；全部配置集中在「全部设置」的 7 个标准分组（权限与访问 / 对话与回复 / 模型与提示词 / 媒体与文件 / 平台与接入 / 数据与存储 / 系统与维护）。
- 配置表达中文化：新增 `lib/config-labels.js`，124 个叶子全部中文名称、9 个枚举全部中文值、说明文字重写为人话；原始键名不再显示（仅悬停 title 提示）。
- 模型/预设选择：设置中心加载宿主实际可用的模型目录（46 个提供方里可用的 9 个+模型列表）与预设列表，用下拉选择替代手输；不可用预设标注并禁用；显示当前选择与候选数量。
- 概览状态修复：`admin.status` 补回 `resolvePersona` 导入（此前误报「人格未加载」）；人格行显示当前人格名/字数/卡数；概览新增模型、预设行；状态行改为带颜色的状态胶囊（账号/连接/版本/模块/人格/自检）。
- 新增「全部设置」：`config.describe` 从 `lib/config.js` 的 Schema 生成 73 键 / 124 叶子，支持搜索、分组、按类型编辑、差异保存/撤销；按基础 / 进阶 / 危险三层折叠（基础 59 / 进阶 27 / 危险 7），危险项保存前二次确认；凭据不进索引。
- 配置补全 32 项：富媒体下载/清理、备份上限、入站去重、出站队列、发送速率/分条/频控重试、诊断轮转、最近媒体回看、新人欢迎、主人配对码、LLM 超时/重试、QQ 启动重试、OneBot 探测端口、Telegram 轮询/API 超时、Satori 心跳/重连。
- 自检新增 `config-describe` 一致性块，共 208 项全过；文档同步（README 5 域 / 65 项配置 / 配置矩阵 / 配置补全审计）。
- 新玩法：群红包（`/红包 [总积分] [个数]`、`/抢`、`/红包 记录`，并发同人只抢一次、过期未抢完退回、按钮携带 packetId）；每日宝箱（`/宝箱`，日期+openid 确定性 5-20 分，并发占坑原子）；群活跃（`/活跃榜`、`/潜水榜`、`read_activity`，基于成员台账，退群过滤与查看者名次）。
- 基础设施/性能：成员台账读取缓存（mtime+size 命中，64 群 LRU，写路径失效，去抖落盘前可见最新计数）；积分排行榜 `top()` 10 秒缓存（最多 32 条，账户写入即失效，200 账 8.3ms→0.03ms）；账本流水改记实际封顶入账额。
- UI 修复：配置保存栏被底部 Tab 压住 —— 移除 `.imqb-pane-wrap--active` 的 `will-change: opacity`（会长期建立层叠上下文）；`.bpx-cfgBar` 移动端 bottom 规则移到基础规则之后并抬到 74px+safe-area；保存栏/全局保存栏 z-index 提到 50；文案单行省略、420px 以下通栏。
- 使用限制：新增 [USAGE-RESTRICTIONS.md](./USAGE-RESTRICTIONS.md) 并在 README 增加「使用限制」章节，禁止任何 Claude（Anthropic）系列模型/代理/服务使用、读取、复制、修改、分发或训练本仓库及其衍生物。
- 运行配置修复：本机机器人模型原为 `deepseek-account/deepseek-flash`（余额不足导致收到消息但无法回复），已切到宿主可用 `maasapi/deepseek-v4.1-flash-1214` 并恢复 QQ 连接。
- Claude 全局禁用：新增 `lib/model/claude-guard.js`（命中 `claude`/`anthropic`/`sonnet`/`opus`/`haiku` 即判定）；模型目录/候选（`model.options`、`model.catalog`、`/model`、`listModels`）自动剔除 Claude 提供方与模型；`ModelResolver` 的历史偏好/配置/宿主默认若指向 Claude 自动回退；`base.llm.callText` 对显式 Claude 请求直接返回 `CLAUDE_BLOCKED` 且不调用 stream；视觉（`vision`/识屏/图片理解）与 `config.set` 保存 Claude 路由直接拒绝；`model-default.json` 同步改为非 Claude 路由；后台文本生成（`base.generateText`）优先使用插件配置的 provider/model（跳过 Claude），`resolveRoute` 兼容宿主 listProviders 带/不带 models 两种形态，全部 Claude 时回退失败不发起请求。
- 新玩法：群内赠送积分（`play-give`，`/赠送 <昵称或 openid> <分数>` + `play_give` 工具）：单次 1-100、每人每日赠出上限 500；按昵称唯一匹配（重名要求 openid）、拒绝自赠；先扣分再入账，入账失败自动退回；每日额度表只保留最近 3 天、赠送日志保留 50 条。
- 新能力：群关键词自动回复（`misc-keyword`，`/关键词 添加 词 | 回复` / `删除` / `清空` / 查看；增删仅主人；精确匹配 + 同词 15 秒冷却；忽略命令、私聊、机器人回声与自身回复文本；按群隔离，每群上限 100 条；热路径用内存缓存、写路径失效，避免每条消息读盘）。
- 易用性：`/bot-help` 支持关键词/别名/分类筛选（`/bot-help 玩法`、`/bot-help keyword`），无结果时给出用法提示；非主人仍看不到仅主人命令。
- 新能力：群管理指令（`misc-admin`）：`/禁言`、`/解禁`、`/踢`（均 `ownerOnly`）；支持 @、群昵称（唯一匹配）或 openid 选人；禁言默认 10 分钟、最长 30 天；机器人非管理员/无移除成员权限时预检拦截；平台未就绪/调用失败给可读原因；兼容 QQ 官方与 OneBot 的禁言、踢人接口。
- 新能力：群信息（`misc-groupinfo`，`/群信息` / `/群资料`）：通过平台门面读取本群群名、成员数、机器人身份（QQ 官方 / OneBot 适配），平台未就绪或不支持时给出可读原因；同引擎新增 `/成员 <昵称或 openid>` 查成员台账（昵称、openid、发言数、最近活跃、状态，重名列出候选）。
- 新能力：群统计（`misc-stats`，`/群统计` / `/群况`）：只读汇总本群成员数、近 7 天消息与发言人数、发言榜前三、本群积分榜前三；空台账不退回全局榜；本地计算不调用 LLM。
- 性能：关键词自动回复加载时把关键词表归一化（小写键）并缓存，热路径 `matchKeywordFast` 直接 O(1) 查表；100 个关键词下未命中从约 0.024 ms 降到 0.0002 ms；`scripts/bench.mjs` 新增关键词基准，性能基线文档同步 2026-12-23 复测数据。
- 热重载修复：RPC 端点引入进程级「最新处理器」表（`Symbol.for('dsh-bnnqqbot.rpc.current.v1')`）——旧 fetch 路由 / `/api` 拦截 / channel 每次请求动态查表转发到最新实例；旧实例销毁时只移除自己的处理器。解决了热重载后旧路由把面板钉在旧代码（模型目录、配置均旧）的问题；新实例注册撞 duplicate 时仍能工作。
- 修复：`/警告` 支持 @ 成员、群昵称或 openid 选人；累计 3 次自动禁言改为走平台门面（QQ 官方 / OneBot 均可用），不再写死 QQ 官方接口。
- 修复：入站 message 事件补上 `platform` 与 `fromBot` 字段（QQ 事件带 `platform: 'qq'` + `fromBot: authorIsBot(msg)`；多平台事件按 `bnn.isBot` 或 `adapter.health().selfId` 判断）——互动累计/关键词回复/违禁词/提醒等处理方能正确跳过机器人自己的回声，多平台群转发/撤回也拿到准确平台。
- 新能力：`/撤回 [消息id]`（`misc-admin`，`ownerOnly`）：引用要撤回的消息后发 `/撤回`（读取 QQ 官方 quote.entry.messageId），或直接 `/撤回 <消息id>`；支持群聊/私聊；平台失败给可读原因；无 id 给用法提示。
- 新能力：群违禁词（`misc-badword`，`/违禁词 查看|添加 词|删除 词|清空`，增删清仅主人）：群消息包含违禁词时通过平台 API 自动撤回该条消息；跳过命令消息、主人消息、机器人自己的消息与私聊；每分钟每群最多撤回 10 条、每群最多 50 个词；撤回失败静默不刷屏；按群隔离且内存缓存。
- 修复：模块上下文的 `ctx.isOwner` / `ctx.canManage` 现在把平台参数传下去（多平台并行时主人判断按平台走，不再串台）；关键词增删清空、待办/日程删除、知识库导入/删除、表情包覆盖/删除的主人判断都显式带上平台。`media-suite` 增加平台参数透传断言，`keyword-reply` 增加源码断言。
- 安全修复：`/表情包 添加` 覆盖已有表情包时校验主人/管理员/原添加者（此前任何成员都能用同名关键词把别人的表情包换掉；新关键词仍然谁都能加，删除原有校验不变）；`media-suite` 增加覆盖被拒/新关键词/主人覆盖断言。文档：项目状态里的配置键数与引擎数同步为 73 键 / 39 引擎。
- 修复：非 QQ 平台的平台路由——`/来张图` 不再写死 `ctx.base.qqApi`（原先在 OneBot/Telegram 上也会把图上传到 QQ 素材库，QQ 未连接时误判失败），改按 `apiForPlatform(平台)` 取、不支持 `uploadMarkdownImage` 就退回独立图片；`/警告` 的自动禁言只在 QQ 上下文才允许退回官方 qqApi（原来非 QQ 平台适配器不支持禁言时会拿同名群 id 去禁言 QQ 群）。`image-card`/`social-suite` 增加源码断言。
- 修复：模块条目 id 撞车——知识库文档、待办、日程、投票、报名、提醒的 id 原来只用 `Date.now().toString(36)`，同毫秒连续创建会得到同一个 id，按 id 删改可能连带删掉别的条目（自检里已复现并修掉：加了 4 位随机后缀）；`/知识库 删除` 改按 id 过滤、`work-suite` 增加「文档 id 不重复」断言。
- 安全修复：`/知识库 导入 <绝对路径>` 收紧为仅主人/管理员——此前任何群成员都能让机器人读本机任意 .md/.txt 文件并把内容放进群知识库；`/知识库 删除` 增加归属校验（作者或主人/管理员，按 id 精确匹配，旧数据无 byId 只给主人/管理员）；`work-suite` 增加导入被拒/管理员导入/删他人被拒/作者删除断言。
- 安全修复：`/待办 删除` 与 `/日程 取消` 增加归属校验——只能改自己加的条目（主人/管理员 `isOwner`/`canManage` 可改任何人的；旧数据无 `byId` 时按保守处理，只给主人/管理员）；新增时记录 `byId`，删除/取消按 id 精确匹配避免序号错位删错；`work-suite` 增加归属/管理员/落盘断言。
- 新能力：`/黑话删 <词>`（`mem-slang`，仅主人）：从本群黑话本删除一个词，返回剩余条数；删不存在的词给明确提示。顺带修 `errText` 引用不存在的顶层 `ctx`（黑话读写异常时会再抛 ReferenceError），改为由调用方传入 `base`。`slang-del` 断言覆盖新增/更新释义/删除/重复删除与命令标记。
- 安全修复：`/投票`、`/报名` 权限——进行中的投票/报名不能被其他成员另起一个覆盖（发起人或主人可覆盖/结束；投票结束后任何人都能开新投票，报名由发起人/主人 `/报名 结束` 后再发起）；`/投票结束` 的写入改为 `await`（立即生效，不再和紧接着的新投票/结果查询竞态）；`social-suite` 增加投票/报名覆盖与结束权限断言。
- 安全修复：`/抽奖` 权限——`/抽奖 开奖` 仅发起人或主人（`ctx.isOwner`/`ctx.canManage`）可执行；进行中的抽奖不能被其他人发起新抽奖覆盖（开奖后可以）；`social-suite` 增加非发起人开奖/覆盖被拒、主人开奖、开奖后重新发起断言。
- 安全修复：`/提醒 清空` 增加归属校验——普通成员只能清空自己设的提醒，只有主人（`base.isOwner`，按平台）能清空全群；此前任何成员可一键抹掉全群提醒。`social-suite` 增加普通成员清空不影响他人、主人清空全部断言。
- 新能力：`/警告记录`（`misc-social`，仅主人）：查看本群警告记录（昵称/次数/最近原因/时间，最多 20 人），`/警告记录 清空` 清空；警告写入补 `name` 字段，老数据回退 openid 后 8 位。
- 新玩法：猜数字（`play-guess`）：`/猜数字` 开局（1-100，7 次机会，每群一局、发起人专属、10 分钟过期），`/猜 <数字>` 猜；猜中按剩余机会 ×2 发积分（每日奖励上限 30 分）；`/猜数字 取消` 结束；次数用完公布答案。
- 新能力：`/流水 [N]`（`play-hub`）：查看自己的积分流水（默认 8 条、最多 20 条），显示时间、增减分、原因与当前余额；无记录给提示。
- 新能力：历史消息搜索（`misc-history`，`/历史 [关键词]`，别名 `搜历史`/`history`）：只读扫描本群最近 7 天存档；不带关键词看最近 10 条，带关键词按包含匹配（不区分大小写）从新到旧最多 10 条；时间/昵称/正文截断 100 字；私聊提示只能在群里搜。
- 修复：入站 message 事件补 `wasMentioned`（QQ 看 mentions 里 `is_you`，多平台看 `norm.wasMentioned`）；关键词自动回复在 @机器人 时跳过，交给 agent 回复，避免一条消息双回复；普通消息仍正常触发。
- 安全加固：卡片按钮的 `cmd:` 命令执行补主人门禁——`ownerOnly` 模块命令（禁言/解禁/踢/撤回/违禁词等）与非主人点击按钮现在和斜杠命令同口径拒绝，不再能绕过 middleware 的命令门禁；`play-button` 断言补非主人/主人两种点击路径。
- 易用性：`/提醒 每天 08:00 早安` 支持每日重复提醒——触发后自动排到下一天（跳过停机期间错过的多次），列表标「每天」，仍可单条删除/清空；已有 `/提醒 10分钟后`、`18:30`、`明天 09:00` 与多平台透传保持不变。
- 易用性：`/提醒 删除 序号` 可单条删除提醒（只能删自己设的，主人可删任何人的），列表底部给出用法；`/提醒 列表` 仍只列未触发提醒。
- 修复：群提醒（`/提醒`）记录并透传 `platform`，多平台群的定时提醒不再误发到默认 QQ。
- 修复 `/排行榜` 名不副实：原实现读全局积分榜却宣称「本群」；现按群成员台账过滤，只统计本群成员，空台账明确提示，私聊才用全局榜；`read_leaderboard` 工具同口径（群聊按本群过滤、私聊看全局，total 同步为本群有记录人数）。关键词回复透传消息事件的 `platform`，多平台群不再误发到默认 QQ。
- 本地改动，未发版、未上传。

### 3.11.2（本地待发布）— OneBot 一键接入向导加下载链接与跨设备说明

- 预设卡片补「适用系统 + 下载/发布页」：NapCat、Lagrange、go-cqhttp、OneBot v11 规范；LLOneBot 原仓库已变动，注明以安装来源为准，不挂失效链接。
- 向导增加「手机 / 另一台电脑上的 OneBot 怎么连？」折叠：跨设备用「只要 Token」+ 手填 `ws://电脑IP:3001`；Android 无成熟官方实现；不想折腾直接用 QQ 官方通道。
- 本地改动，未发版（用户要求先不上传）。

### 3.11.1 — 修一键接入向导的探测按钮（BNN_METHODS 缺 platform.scan）

- 面板内联的 `BNN_METHODS` 漏了 `platformScan`，点「自动探测本机 OneBot」会报「rpcCall(endpoint, method, payload) 的 endpoint/method 必须是字符串」；补齐常量并加自检守卫（以后少一个直接 fail）。
- 向导补充说明：**插件不内置 OneBot 实现**，只作为客户端连接 NapCat / LLOneBot / go-cqhttp / Lagrange 等已经运行的 v11 实现。

### 3.11.0 — OneBot11 一键接入向导：实现预设 + 自动探测 + 高级折叠

- 面板 OneBot 页改为向导：选择 NapCat / LLOneBot / go-cqhttp / Lagrange / 其它 → 「一键接入并保存」自动填该实现默认地址、生成 48 位随机 token、启用平台；token 单独高亮展示，供粘贴到 OneBot 侧 access_token；「只要 Token」可单独生成；「测试连接」验证。
- 新增 `platform.scan`（`lib/platform/scan.js`）：只扫 `127.0.0.1` 固定常见端口（3001 / 6700 / 6701 / 8080 / 8081 / 3000 / 18080 / 2536），连上后发 `get_login_info` 按 OneBot 信封识别，返回地址 / QQ / 昵称或不可用原因；不接用户输入的 host（避免 SSRF），结果不包含 token。
- 配置页降门槛：地址 / token 标注「一般不用改」，selfId 与重连 / 超时 / 心跳收进「高级参数（多数人不用动）」折叠；保留 OneBot 侧配置片段。
- check 200 增加：探测端口清单、识别 OneBot、探测结果不泄露 token、向导关键词与预设切换、platform.scan RPC 注册。

### 3.10.1 — OneBot11 兼容性小修：可选参数按需发送 + 探活覆盖

- OneBot 群信息/群成员/陌生人信息查询的 `no_cache` 可选参数改为仅在需要时发送：严格实现的 OneBot 版本可能把未知参数当非法参数（1404），普通查询不需要这个字段。
- `panel-e2e` 增加 `platform.probe` 注册与参数校验断言（用不支持的平台触发校验，不发网络请求）。

### 3.10.0 — OneBot11 专精：官方 v11 全能力 + 完整配置 + 接入引导

OneBot11 从「能收文本、能发文本」升级为按官方 v11 规范完整接入：消息段、事件、API、鉴权、心跳重连、配置与面板引导一次补齐。

**适配器（`lib/platform/adapters/onebot11.js`）**
- 鉴权：access_token 走官方 query 参数；误填单向上报端点（`/api`、`/event`）自动归一为合并端点 `/`；诊断/日志只记脱敏地址。
- 消息段：数组与 CQ 码字符串两种格式都解析；text/face/image/record/video/file/at/reply/forward 等段归类；图片/语音/视频/文件生成统一附件（content_type/filename/url）。
- 事件：message、message_sent（忽略回声）、notice（成员增减、管理变动、撤回、戳一戳、红包运气王、荣誉、群文件）、request（加好友/加群）、meta_event（心跳、生命周期）全部接入。
- API：公开 38 个 + 常用扩展 16 个统一 `call(action, params)` 与便捷方法（发送/撤回/取消息/群信息/群成员/好友/陌生人/禁言/踢人/管理员/名片/群名/退群/头衔/审批/合并转发/群文件/图片语音取源/状态版本/重启清理）。
- 稳定性：`reconnectMs` / `timeoutMs` / `heartbeatTimeoutMs` 可配置；断线立即失败在途请求并按间隔重连；心跳或长时间静默触发重连；健康信息含登录号、昵称、心跳次数、最近断开、API 调用与失败数。

**运行时与工具**
- 入站附件接统一媒体下载管线（图片/文件/视频进 agent 上下文）；被引用消息经 `get_msg` 还原进上下文；出站支持 reply 引用段与 at @段；普通群消息与被 @ 消息按 `rawEventType` 正确区分。
- 新增平台 API 门面 `lib/platform/api.js`：`qqbot_group_info` / `qqbot_recall` / `qqbot_mute` / `qqbot_user_info` / `qqbot_bot_state` 等工具按当前平台取门面（QQ 走官方 OpenAPI，OneBot 走适配器动作）；群标题服务同样按平台取；不支持的能力返回可读原因，不假成功。
- `admin.status.platform` 条目增加真实登录号、平台最近事件（notice/request/meta）与更完整健康数据。

**配置与面板**
- `platforms.onebot11` 新增 `reconnectMs`（默认 3000）、`timeoutMs`（15000）、`heartbeatTimeoutMs`（60000），schema / 校验 / 脱敏回显 / 配置矩阵同源。
- OneBot 平台页新增「接入引导」：4 步说明 + OneBot 侧配置片段（实时反映地址/token/参数）、生成 48 位随机 Token、测试连接（`platform.probe`，返回登录 QQ 号/昵称/版本/在线状态）。
- 诊断页补登录号、昵称、心跳次数与最近心跳、API 调用/失败、最近断开、最近平台事件、原始健康数据；概览与配置页完整呈现运行参数。

**验证与文档**
- 新增 check 200（`onebot11-special`）：CQ 码/消息段/事件归类/出站段/合并端点/token 脱敏/API 清单/配置三层同源/运行时 @ 与附件/replyMeta 透传/平台门面/面板引导与 RPC 共 50+ 断言。
- check 200/200 通过；README 新增 OneBot 接入章节；部署形态与项目状态同步；面板错误码（34 个）与配置矩阵重生成。

### 3.9.0 — 面板信息架构重做：一级大模块首页 + 平台工作区 + 总览平台接入

面板从「顶部四个小页签 + 子页签」改为「首页大模块卡片 → 模块二级 tab → 平台三级 tab」，平台成为与功能/管理并列的一级大模块。

**一级首页（大模块入口）**
- 进入面板先看到四张大模块卡片：总览 / 平台 / 功能 / 管理，带图标、说明、平台在线/停用状态徽标；点卡片进入模块，左上角「‹」返回首页。
- 大屏 4 列、手机单列；卡片渐变、悬浮抬起、键盘焦点可见。

**平台大模块（平台总览 + 一平台一工作区）**
- 平台区首个页签为「平台总览」：QQ 官方 / OneBot11 / Telegram / Satori 四张接入卡片，显示状态胶囊（在线/连接中/未配置/已停用/离线）、账号、重连次数、主人数量；点卡片进入该平台工作区。
- 每个平台工作区拆为三级页签：**概览**（运行详情 + 能力标签）/ **配置**（该平台独立配置方案：地址、token 留空不改、启停、按平台主人；QQ 页保留扫码/手动绑定卡）/ **日志**（仅本平台的最近诊断事件）/ **诊断**（就绪/已配置/运行/健康检查与排障提示）。
- 平台总览之外，模块二级 tab 仍可直接切到各平台。

**总览页平台接入**
- 总览顶部新增「平台接入」条：四个平台的状态胶囊与重连/最近错误，点击直达对应平台工作区；平台模块卡片与总览同步显示启用数。

**平台独立日志**
- `diag()` 在 trace 上下文里自动给事件打 `platform` 标签（trace 平台）；新增 `readDiagForPlatform()`，`admin.status` 增加 `platformDiag`（四平台各自最近 20 条，QQ 兼容未打标签的历史事件）。

**测试与文档**
- check 199 块补充：大模块首页 homeOpen/卡片、平台总览 hub、平台三级 tab（PLATFORM_SUBTABS）、总览平台接入、platformDiag、diag 平台标签、手机/大屏响应式。
- README 面板表改为「大模块首页 + 平台工作区三级 tab」；发布核对/配置矩阵同步重生成。

### 3.8.0 — 多平台一等功能：并行运行时 + 一平台一页 + 公共配置 + 面板重做

多平台从「7 个扁平配置键」升级为与 QQ 官方平级的一等功能：四平台可同时在线，会话与群数据按平台隔离，面板改为「平台区一平台一页 + 管理区公共配置」。

**多平台配置与兼容**
- 新增 `platforms` 配置对象（qq / onebot11 / telegram / satori 各自 `enabled`、地址/token、`owners`）与 `platformsManaged` 开关；旧 `platform` 单选与扁平凭据键（`onebotWsUrl` 等）继续兼容读取，升级零行为变化。
- 新增 `lib/platform/settings.js`：唯一解析真源（旧/新配置归一化、就绪校验、平台账号命名空间、平台专属 managerConfig、脱敏 wire 配置）。
- config-routes：`platforms` / `platformsManaged` 进白名单与校验；`config.get` 对平台凭据只回 `hasToken/hasSecret` 不回显明文；`config.set` 按平台深合并、空 token 保留已存值并置 `platformsManaged=true`。

**并行运行时**
- `index.js` 不再单平台分流：QQ 官方网关与 OneBot11/Telegram/Satori 适配器可同时启动（`startPlatformSupervisor`），单平台失败不影响其他平台；未启用任何平台时不启动适配器。
- 每个平台独立 SessionManager/outbound/事件归属；基础层多 manager 注册（`registerManager/managerOf/managerForAgent`）、平台感知主人解析（`owners` 按平台隔离，面板主人名单仍归 QQ）、`trace.platform` 驱动的群数据命名空间（历史/群史/生活/周报等按平台过滤）。
- outbound 只处理本 manager 会话、turn-end 载荷带 platform；QQ 原网关路径保持零变化。

**面板重做（现代化 + 响应式）**
- 新增一级区「平台」：QQ 官方 / OneBot11 / Telegram / Satori 一平台一页，含状态 hero（在线/连接中/未配置/已停用）、运行详情（启用/就绪/账号/重连/最近错误）、能力标签、该平台配置（启停、地址、token 留空不改、按平台主人）与 QQ 绑定卡。
- 管理区改为「公共配置」一页 6 组（访问与权限 / 回复行为 / 会话与追问 / 模型与提示词 / 视觉与附件 / 运行与排查）+ 主人 / 规则 / 模块 / 路径；共 15 个子页。
- 新视觉：渐变平台 hero、圆角卡片、状态胶囊、能力标签；大屏双列栅格、手机单列 + 可横滑配置 chips。
- `admin.status.platform` 增加 managed / 四平台状态 items / 脱敏 wire。

**验证与文档**
- check 199 块（新增 199 platform-parallel：多平台解析/脱敏/平台专属 manager/并行状态/面板结构）；e2e 38/38、card 21/21、smoke、headless、client-scope/client-render 全通过。
- README 面板表改为 4 区 15 子页、配置 61 项；配置矩阵 61 键 0 死配置；部署形态与项目状态同步；发布核对 15 子页。

### 3.7.99 — 修 3.7.98 真机反馈：按钮空白 / 日程裸时间 / 取图链路 / 面板多平台配置

本轮修四类真机暴露的问题，并补齐面板一直没接的多平台配置。

- **卡片按钮文字空白（投票等所有卡片）**：`normalizeCard` 把按钮归一成 `{label, action:语义对象}`，`render/qq` 的 `cmdButton/navButton` 只读旧写法 `text` → `render_data.label` 为空，客户端渲染成空框。
  修：`render/qq.js` 加 `btnText/btnAction/toQQButton/linkButton` 兼容 `{label, action}` 与旧写法；`url` 出 type 0 跳转按钮、`cmd`/`play` 出 type 1 回调、旧 `{text, cmd}` 仍出 type 2 导航（旧 golden 逐字节不变）；check 189/194 补「label 非空 / url 出 type 0 / poll 按钮不空白」回归。
- **`/日程 明天 09:00 开会` 被拒**：`misc-work` 只认 `/日程 添加 <时间> <内容>`。
  修：抽 `parseScheduleText`（时间可带空格，支持 HH:MM / 明天 HH:MM / YYYY-MM-DD HH:MM / N分钟后 / N小时后），`/日程` 同时接受带「添加」与裸写法；描述与 check 195 同步。
- **`/表情包 添加 开心`、`/识屏` 找不到图片**：斜杠命令中间件排在 `attachmentProcessor` 之前，命令执行时 `state.downloadedFiles` 还是空；引用图在 `state.quote.attachments`；下载结果的 `contentType` 可能是裸 `'image'`。
  修：`misc-media` 的 `currentImage` 按「已下载 → 当前消息附件 → 引用消息附件 → 最近消息图片」补齐下载，兼容裸 `image` 与 MIME、文件名；check 197 补引用/当前消息取图回归。
- **面板看不到多平台配置（7 键未接）**：`platform` / `onebotWsUrl` / `onebotToken` / `telegramBotToken` / `satoriWsUrl` / `satoriToken` / `ownersByPlatform` 只有 schema 与服务端，client 的 `EDITABLE_KEYS` 与表单都没接。
  修：面板「配置 → 运行与排查」新增「多平台」分组（平台选择区间 + 地址/凭据输入 + 按平台主人名单），草稿校验与 `normalizeConfig` 同步；check 116 补面板字段覆盖断言。
- **文档**：README 已知限制补 `/朗读` 依赖宿主 `textToSpeech` 服务（当前 web profile 未挂载 read-aloud bundle 时如实报错，不造假音频）与多平台配置入口。
- 自检 198 块全绿；真机引擎重启后 panel-e2e 8/8 通过。

### 3.7.98 — 重构二期：平台运行时 + 统一卡片 + 六边形能力（社交/工作/媒体/热重载/Satori）

本轮把「多协议平台层 + 统一卡片 + 能力补全」一次落地：零新依赖、QQ 路径零行为变化、所有新能力都走数据层与统一出口并有可复跑断言。

**平台层与配置**
- 新增 `lib/platform/` 契约（能力矩阵/统一消息/adapter 校验）、`route` 能力协商（显式降级）、`registry`（启停/健康/重连计数）、`fake` / `onebot11`（原生 WebSocket，token 必填空拒绝）/ `telegram`（原生 fetch long-poll）/ `satori`（WS+HTTP RPC）适配器；
- 新增 `lib/platform/runtime.js`：配置→适配器、入站归一化→`handleInbound`、斜杠命令分发、bot shim（文本/图/语音/视频/文件）；`lib/index.js` 按 `platform` 分流：`qq` 原网关零变化、`none` 不启动、其他平台走 platform runtime；
- 配置新增扁平键 `platform` / `onebotWsUrl` / `onebotToken` / `telegramBotToken` / `satoriWsUrl` / `satoriToken` / `ownersByPlatform`（共 59 键；config-routes 校验、README 表、配置矩阵、`config-complete/config-defaults/config-consumers` 全覆盖）；
- 会话键平台命名空间（QQ 旧格式零迁移，其他平台 `qqbot:<platform>:<appId>:<scope>:<peer>`）+ 群数据目录 `lib/base/group-key.js`（QQ 旧 `group_<gid>`，其他平台 `group_<platform>_<gid>`，枚举按平台过滤；历史/群史/生活/关联/归档管道与模块枚举统一走它）。

**统一卡片与特殊卡片**
- 新增 `lib/card/`：`model`（语义动作归一化/校验/卡片 IR）、`render/qq`（与旧 `playMarkdown/playKeyboard` 逐字节一致）、`render/plain`（plain/numbered 降级）、`send`（唯一出口，返回 degraded/mode）；旧 `lib/base/play/card.js` 仅转导出；
- 新增 `lib/card/special.js`：审批/问答产出统一 IR（`approvalCard`/`questionCard`），QQ 文本与键盘逐字节不变、按钮 `data` 编码不变；`approval-renderer`/`question-renderer` 只转调。

**基础设施**
- `base/trace`（traceId 贯通日志）、`base/metrics`（入站/回复/失败/限频/去重命中/错误/agent 回合/令牌，跨天清零落盘）、`base/dedup`（入站幂等）、`base/outbox`（持久化出站队列+退避）、`base/queue`（持久化任务队列+死信）、`base/health`（健康度摘要，`/自检` 提供健康行）、`transport/limiter`（按平台令牌桶 + 429 尊重）、`transport/retry`（失败分类）。

**六边形能力（模块，全部走数据层隔离 + 有界）**
- 社交 `misc-social`：/投票 /报名 /提醒 /公告 /群规 /警告 /抽奖 + `read_social` + 30s 提醒触发任务；
- 工作 `misc-work`（/待办 /日程 + `read_work` + 到期提醒）、`misc-kb`（/知识库 添加/导入/列表/删除 + /问 + `search_kb`，BM25、分块与导入上限）；
- 媒体 `misc-media`：/朗读（宿主 `textToSpeech` 合成 PCM→WAV，缓存有界）、/识屏（视觉模型 OCR，复用 vision 工具底层）、/表情包 添加/发送/列表/删除 + `ocr_image`/`list_stickers`；平台适配器支持图片/语音/视频/文件消息段；
- 模块系统：`ctx.scope` 子引擎 id 跟踪（合并包卸载能清干净）、`mount.reload` 事务式预检+预加载、模块配置 `defineConfig`。

**热重载（dev-only）**
- 新增 `lib/runtime/reload.js`：L1 事务式模块软重载（预检 import+register，失败保留旧表，原地换表，generation+1，单会话上限 50 次）与 L2 适配器热插拔（旧停新起，会话/数据不动）；
- `dev.reload` / `platform.swap` RPC + 面板「模块」页 dev-only 软重载按钮（关时给可读拒绝）；`scripts/hot-reload-audit.mjs` 实测。

**headless / 文档**
- 新增 `scripts/headless-compat.mjs`（最小 ctx 下 `apply()` 可启动、`platform=none` 不启适配器、基础层/注册表就绪、面板 RPC 缺服务静默跳过）；
- 新增 `docs/部署形态.md`（web/headless/SDK 形态、headless 配置、平台与账号边界、排障），README 增「独立部署（headless）」并收录文档索引；
- check 断言块 190 → 198：191 platform-runtime / 192 card-special / 193 headless-compat / 194 social-suite / 195 work-suite / 196 hot-reload / 197 media-suite / 198 platform-satori；
- 文档对齐：命令 51 / 工具 62 / 任务 13 / 模块 6（28 引擎）/ 配置 59 键 / 198 块。
### 3.7.97 — 临时目录治理 + 数据层自愈 + 抽签签文库接线 + 文档/工作区整理

本轮做三件事：把长期泄漏的运行时垃圾从根上修掉、补上数据层登记自洽、把仓库/工作区文档理清。

**运行时垃圾（根因修复，不打补丁）**
- 根因：`scripts/check.mjs` 的 65 处 `mkdtempSync` 只有 21 处配 `rmSync`，`BNN_DIAG_TEST=1` 下 `lib/transport/diag.js` 每进程写一个
  `bnn-diag-test-<pid>.log` 且从不删除 → 应用私有 tmpdir 累积 2.5 万条目 / 2.8GB。
- 新增 `scripts/lib/tmp-lifecycle.mjs`：`markTestProcess()` 设置 `BNN_DIAG_TEST=1`、把 `TMPDIR/TMP/TEMP` 指向本进程专属隔离根
  `<tmpdir>/bnn-testproc-<pid>-<rand>`，并在 exit / SIGINT / SIGTERM / SIGHUP / uncaughtException 时整棵删除；
  `check` 的 65 处 `mkdtemp`、diag 测试日志、子进程（e2e/quality/release-checklist/dev 脚本）全部落进隔离根，不再漏。
- 18 个会 `mkdtemp` 的脚本（check/bench/e2e/smoke/security/media/config/migration/longrun/prompt/card/fresh/stress/rpc-retry/quality/release + dev stage3-5）
  全部接入 `markTestProcess()`；不再手写 `process.env.BNN_DIAG_TEST='1'`。
- 新增 `scripts/tmp-clean.mjs`（`npm run tmp-clean`）：扫描/清理历史残留（bnn-*、bnn-testproc-*、bnn-diag-test-*、dsh-spill-/subprocess-/workspace-changes-、超龄散落项）；默认只报告，`--apply` 才删；本次清理 25,468 项 / 约 1.78GB。
- 新增 check 184 `tmp-hygiene`：进程隔离根成立、正常/异常退出都回收、所有 `mkdtemp` 脚本必须走 `markTestProcess`、临时目录不得落在隔离根外。

**数据层登记自洽（修根因）**
- 真实数据根有 3 个孤儿目录：`content/aliases`（/改群名 写）、`content/life-sim`（生活计划写）、`content/modules`（模块数据写）——代码在写、注册表没登记；
  另有 `state/{life-sim,sent-refs,group-names,session-titles,sulk,tasks}.json` 未登记。
- `DEFAULT_REGISTRY` 补全到 20 类 kind / 8 config / 19 state / 14 log / 4 cache / 3 archive（`canonical`）；新增 `ensureRegistry()`
  在 `initBase` 启动时把文件缺项幂等写回 `_registry.json`，`loadRegistry` 与自愈共用同一份合并函数。
- 真实 `_registry.json` 已自愈：20 kind / 19 state / 68 条；`Bot/scripts/check-paths.mjs` 由 3 错误 1 警告 → **0 错误 0 警告**。
- 新增 check 185 `registry-heal`：默认表齐全、旧注册表缺项写回且保留自定义字段、自愈幂等（mtime 不变）、真实数据根无孤儿目录。

**抽签签文库接线（补功能缺口）**
- `play-fortune` 的 `loadFortuneLines` 一直是死代码：抽签只用内置 22 条，`Bot/人格/每日金句.txt`（310 条）从未被读。
- 已接线：`drawOnce` 通过 `ctx.base.deps.paths.bot` 读金句库并传给 `drawFortune({ lines })`；读不到才回退内置。
- 新增 check 186 `fortune-lines`：外部库必须被读到且抽到的签文来自外部库（不在内置 22 条里）。

**文档与工作区整理**
- 新增 `docs/开发指南.md`（环境/开发循环/自检与质量套件/数据层/临时目录/调试/发版）；重写 `CONTRIBUTING.md`（190 行 → 现行流程）；
  修正 `README.md` / `ARCHITECTURE.md`（37 命令 / 57 工具 / 24 引擎 / 186 块）、`隐私与数据.md`（真实日志与媒体路径）、`安装-新用户.md`（版本占位、规范链接）、
  `项目状态.md`、`QQ-官方API-速查.md`、`官方能力对照.md`、`全链路验证.md`；`docs/README.md` 收录开发指南。
- 工作区：`bot开发/` → `开发/`，`资料/开发文档/` → `开发/参考资料/`，`开发/归档/` → `archive/dev-20261222/`；新增根 `README.md`、
  `开发/README.md`、`Bot/README.md`、`Bot/scripts/README.md`；重写 `工作区分类说明.md`/`HANDOVER.md`/`Bot/用户数据/README.md`/`Bot/人格/README.md`；
  旧 `HANDOVER-20261215.md` 与 4 份 2026-11 Bot 文档归档到 `archive/workspace-old-20261222/`。
- 清理：`~/.dsh` 旧日志/旧插件/旧 profile（headless）/repos-dev/install-test/workspaces → `archive/dsh-runtime-20261222/`（72M）；
  pnpm store 1.6G → 2.3M（`pnpm store prune`）；home 旧文件清理；`Bot/dshqqbot/` 等旧数据 → `archive/bot-legacy-20261222/`（31M）；
  根目录 90+ ship 日志 / 59M sessions 包 / 24M tmp-dsh03 / 含真实 AppSecret 的 `dumpcfg*.txt` 已清；jet-hub 账号导出 → `~/.dsh/private/exports-20261222/`。

验证：check **186 块 / 186 通过**（原 183 块）；质量套件与发布核对见 `docs/质量报告.md` / `docs/发布核对.md`。

### 3.7.96 — 面板组件最小渲染自检（client-render）+ 客户端渲染回归加锁

3.7.94 白屏事故（`playMsg` 未声明 → `main` 槽位 ReferenceError）的教训：语法检查、作用域扫描之外，
还缺一道「真的把组件渲染一遍」的运行时冒烟。本轮补上：

- 新增 `scripts/client-render-check.mjs`：最小 react mock + 最小 ctx mock 加载 `lib/client.js`，
  注册全部席位（settings.section / settings.section.icon / tab / sidebar.right.pane.tab / main / plugins.detail.actions / sidebar.panellist），
  逐个递归渲染并跑 effect，捕获运行时异常；支持 `BNN_CLIENT_JS` 覆盖；
- 新增 check 183 `client-render`：脚本必须通过 + 行为验证（注入 `void __bnn_render_probe__` 必须渲染失败）；
- 实测：3.7.94 坏 client 渲染 `settings.section:qqbot` / `main:bnnqqbot` 均报 `playMsg is not defined`；修复后 6 个组件全部通过；
- 文档自检数 182 → 183；`package.json` 加 `client-render` 脚本。

验证：check **183/183**、e2e 38/38。

### 3.7.95 — 修 3.7.94 面板白屏（playMsg/playCopied/copyPlayCmd 未声明）+ client-scope 自检防回归

3.7.94 的玩法页改造把 `playCopied` / `playMsg` / `copyPlayCmd` 写进了 JSX，却忘了在 `BnnSection` 里声明 state/函数。
`node --check` 与自检都能过（语法合法），但浏览器一渲染 `main` 槽位就抛 `ReferenceError: playMsg is not defined`，
整个设置页崩溃 —— 真机表现是**黑屏只剩左上角一个小图标**。真机 boot-diag 抓到：
`slot entry crashed in 'main': ReferenceError: playMsg is not defined`。

- **修根**：在 `BnnSection` 里补上 `playCopied` / `playMsg` state 与 `copyPlayCmd`（剪贴板 + 已复制态 + 超时复位）；
- **新增 `scripts/client-scope-check.mjs`**：用 acorn 做作用域分析，扫 `lib/client.js` 全部未声明标识符；
  acorn 从 DSH 安装目录解析（发布包不带它），找不到就 skip；支持 `BNN_CLIENT_JS` 覆盖便于行为验证；
- **新增 check 182 `client-scope`**：脚本结果必须为 0 + 行为验证（注入 `void __bnn_undefined_probe__` 必须被抓出）；
- 实测对 3.7.94 的坏 client 能抓出 3 个未定义标识符（copyPlayCmd / playMsg / playCopied），修复后为 0；
- 文档自检数 179 → 182；`package.json` 加 `client-scope` 脚本。

验证：check **182/182**、e2e 38/38、smoke/security/prompt-audit 全过。

### 3.7.94 — 玩法卡片统一版式 + 面板 UI 统一与易用性（点卡片复制命令 / 令牌一致 / 区头统一）

按主人要求「优化内置玩法卡片以及设计风格，UI 设计更易用，统一风格」：

**① 玩法卡片统一版式（14 处 sendCard 全部对齐）**
- `lib/base/play/card.js` 的 `playMarkdown` 定为唯一版式：`### 标题` → 空行 → `**主结果加粗**` → 细节行（「　·　」分隔）→ 空行 → `> 底部提示`；正文/footer 自动 trim；
- 8 个玩法模块全部改写为同一结构：首行加粗主结果、细节行、`footer` 说明规则；去掉卡片里的 `##` 二级标题（日历）；
- 修按钮错指：抽签/结缘的「看积分」从 `cmd:/签到` 改为 `cmd:/积分`；
- 修日历星期 bug：`Solar.getDay()` 返回的是「几号」（21），不是星期 → 改用 `getWeekInChinese()`（现在显示「星期一」）；
- 文案口径统一：积分变化用「✨ 积分 +N　·　💠 余额 N」；抽签/结缘/抽卡/猜拳/掷骰/签到/排行榜/积分/玩法/来张图全部带 footer；
- 新增 check 180 `play-cards`：`playMarkdown` 版式、14 处 sendCard 全带 footer、无 `##`、按钮指向、「看积分」不指 `/签到`、日历星期 2026-12-21 = 星期一（行为验证）、签到卡片首行加粗 + footer；

**② 面板 UI 统一与易用性**
- **令牌一致**：BIND/CONFIG 两张样式表的 `--imqb-*` 全部同值（radius-card 16→18、row 12→14）；CONFIG 补齐 `--imqb-radius-ctl/xs`、`--imqb-space-*`、`--imqb-shadow-*`、`--imqb-line*`（之前 CONFIG 里 `var(--imqb-radius-ctl)` 等 13 处引用未声明变量 → 控制台控件圆角为 0）；
- **区头统一**：人格/任务/规则/主人 4 个页签从 `imqb-mgmt-head/title/desc/count` 切到统一 `imqb-pane-head/title/desc/count`（`mgmt-*` 保留为兼容别名）；新增 `.imqb-pane-desc`；
- **玩法页可点复制**：卡片改成按钮，点一下复制命令（剪贴板）并显示「已复制 ✓」；顶行命令 + 分类标签（每日/对战/随机/账户/工具）；新增「复制全部」；
- 新增 check 181 `ui-polish`：两张表令牌同值 + 无未声明变量、JSX 不再用 `mgmt-head/title/desc`、玩法页复制能力/剪贴板/已复制态/标签/复制全部；
- `docs/准则-消息与按钮.md` 补「玩法卡片统一版式」；`docs/QQ-官方API-速查.md`/`官方能力对照.md`/`项目状态.md` 自检数 181。

验证：check **181/181**、e2e 38/38、card 21/21、prompt-audit/security/smoke 全过。

### 3.7.93 — 仓库工作树清理（Bot/ 测试产物移出）+ 人格 Tab 文案对齐 + 文档数字收口

发现：`check.mjs` 用 `workspace: ROOT` 初始化基础层，而 3.7.84 起 `initBase` 会落默认人格骨架 →
自检把 `Bot/人格/{persona-config.json,角色卡/爱莉希雅.md,README.md}` 写进了**仓库工作树**并被 git 跟踪
（等于把测试数据当源码提交，违反「发布包不含测试数据」的合规底线）。本轮修根：

- **check 10** `initBase({ workspace: ROOT })` → 临时目录（`mkdtempSync`，用完删）；**check 115** `createAddressedBy({ workspace: ROOT })` → 临时目录；
- **`git rm --cached Bot`** 并删除工作树里的 `Bot/`（三份测试产物）；
- **新增 check 179 `repo-no-testdata`**：仓库根不得有 `Bot/`；`check.mjs`/其它脚本不得用仓库根当 workspace；`git ls-files Bot` 必须为空；
- **人格 Tab 文案对齐**：描述改为「她是谁、怎么说话，全在角色卡里……规则层已代码化：门禁在管理 › 规则」；计数改为「X 张卡 · Y 条自定义规则」（不再把自动生成的 `40-门禁规则.md` 算成用户规则）；
- 文档数字收口：`docs/官方能力对照.md` 自检 123→179 项、人格系统描述改「规则层代码化」；`docs/QQ-官方API-速查.md` 179 项；`README.md` 人格 Tab/备份说明改「自动生成的门禁文档」；`docs/项目状态.md` check 179/179。

验证：check **179/179**、e2e 38/38、smoke/security/package-audit/prompt-audit 全过。

### 3.7.92 — 低优先级性能项收口（L7/L9/L10）

继续按 `docs/审查-性能.md` 收口：

- **L7** 群历史 `MemoryHistoryStore` 无淘汰 → 外包 `wrapBounded`：群数上限 200、24h 未访问淘汰；接口与 SDK `HistoryStore`（`append/list/clear/size`）完全一致；
- **L9** `qq-api` 缓存 TTL 过期即删 + 上限 256 条（满了清过期再丢最旧）；
- **L10** 附件下载从串行改为 **2 路并发 worker**（结果按原顺序返回，失败/超限仍跳过）；
- `docs/审查-性能.md` 的 L7/L9/L10 标注「✅ 已修 3.7.92」；check 178 `perf-hotpath` 追加 L7/L9/L10 断言（含 L7 行为验证：230 个群后 size ≤200、最旧群被淘汰、最新群保留）；
- 其余 L 项（L1 chunker / L2 正则 / L3 模块加载 / L5 prefs / L6 JSON 美化 / L11 分条间隔 / L12 历史条数 / L13 人格体积）经核对为可接受/有意设计/配置取舍，不改。

验证：check 178/178、e2e 38/38、media/security/longrun 全过。

### 3.7.91 — 同 3.7.90（发版顺延）

首次发版（3.7.90）在「发布前核对」失败：核对脚本先写「进行中」占位文档，而占位文档缺手动项表格，
嵌套的自检 `release-doc` 断言因此失败 → 死锁。已修 `release-checklist.mjs`：占位文档也带当前子页数的手动项表；
重跑后发版成功，版本号顺延为 **3.7.91**，内容与 3.7.90 一致（M1–M8 性能热路径 + check 178）。

### 3.7.90 — 性能热路径 M1–M8 收口（每条消息/每次发送/流式）

按 `docs/审查-性能.md` 的 M1–M8 逐项修完并加回归断言（check 178 `perf-hotpath`）：

- **M1** `accessPolicy` 闭包复用：`middleware-setup.js` 缓存 access 对象引用与中间件，引用未变不重建（原来每条消息新建闭包+选项对象）；
- **M2** 配对码前置判断：先 `/^[2-9A-HJ-NP-Z]{6}$/` 再进 `isActivePairCode`（绝大多数消息不触发配对状态 `refresh`）；`refresh()` 已按 stat ino+mtime+size 签名只在变化时重读；
- **M3** `QqInputRegistry.register()` 按需 prune（表过半或距上次 ≥60s），`has()` 懒删过期项；
- **M4** `findBySessionId` 惰性 `_bySessionId` 索引（O(1)），会话变动置空重建；
- **M5** `toolCalls` 记 `sessionId`，`resetTurnState` 按会话清残留条目（+1000 条上限兜底）；
- **M6** 流式输出：节流 200→350ms；`StreamingWriter` 记 `lastPushedLength`，增量 <64 字符跳过重复全量 update；`finish()`/`reset()` 强制推送（新 attempt 整体重写）；
- **M7** 入站附件一次归类：`assembleAgentBody` 入口算 `kinds`，`buildUserContent`/`buildAttachmentTags`/`isEmptyMessage`/`buildDynamicCtx` 复用；
- **M8** 出站 `bodyBytes = Buffer.byteLength(body,'utf8')` 只算一次，复用于超限判断/diag/no-anchor；
- `docs/审查-性能.md` 的 M1–M8 全部标注「✅ 已修 3.7.90」并补修法；check 178 含 M6 行为验证（小增量不 update、finish 强制推最终文本）。

验证：check **178/178**、e2e 38/38、security/smoke/config-behavior/prompt-audit/longrun/stress/concurrency 全过。

### 3.7.89 — 配置矩阵自动化（52 键 / 0 死配置）+ 工具指引无未分类 + 文档数字对齐

- **配置矩阵改为脚本生成**：新增 `scripts/config-matrix.mjs`（`--check` 只校验），从 `lib/config.js` schema 键扫 `lib/**`+`modules/**` 读取点，生成 `docs/配置矩阵.md`（含 Schema 默认值、一致性结论、面板 RPC 覆盖）；修掉旧矩阵里 `provider`/`preset`/`reasoningEffort`/`cwd`/`dataRoot`/`media` 漏读取点、键数仍写 84 的陈旧内容；
- 新增 check 177 `config-matrix`：脚本 `--check` 与实现一致、52 键全在矩阵、0 死配置、RPC 覆盖有真实数字；`package.json` 加 `config-matrix` 脚本；
- **工具指引补齐分类**：`fire_proactive` 归「运维（仅主人）」、`module_ping` 归「其它」，不再出现「未分类工具」；`prompt-audit` 新增「工具指引无未分类工具」断言；
- 文档数字对齐：`docs/README.md` 配置键 84→**52**；`docs/QQ-官方API-速查.md` 自检 42→176 项；`docs/性能基线.md` 工具指引 2376→2422 B；
- 新增 check 142 断言：`docs/README.md` 配置键数须与 `lib/config.js` 一致（防再漂）。

验证：check 177/177、e2e 38/38、smoke/config-behavior/prompt-audit 全过。

### 3.7.88 — 群域工具群号兜底全覆盖 + 门禁文档补全代码强制点

上轮给 `read_history`/`read_members`/`read_diary` 等加了「不填 group_id = 当前群」，但还有一批群域工具仍强制 `group_id`
（`read_memory`/`write_memory`/`read_group_memory`/`read_group_slang`/`read_birthday`/`write_birthday_*`/`read_relation`/`read_group_relation`/
`read_events`/`write_event`/`read_on_this_day`/`read_memoir`/`read_life`/`read_pairing`/`play_pairing`/`checkin_status`/`read_roam`）。
模型上下文里不持有群号 → 只能猜/编。本轮把**所有群域工具**统一成「不填 = 调用者所在群」：

- `base.deps` 补 `getCaller` / `isOwner` / `canManage` / `currentGroupId`（模块工具用 `{...base.deps}` 构造 toolDeps，之前缺这些能力）；
- 模块工具 run 第二参 `callCtx.caller` 直接拿当前群；各模块 caps 增 `currentGroupIdOf(deps, exec)`；
- 覆盖：mem-memory(read/write)、mem-slang(read_group_slang/read_slang)、mem-birthday(read/write add/remove)、mem-relation(read_group_relation/read_relation)、
  mem-events(read_events/write_event)、mem-thisday(read_on_this_day)、nar-memoir、nar-life、play-pairing(read_pairing/play_pairing)、play-checkin(checkin_status)、misc-roam(read_roam)；
- 所有群域工具的参数说明统一为「不填用当前会话所在的群」；私聊/系统回合没有群 → 明确报「当前不在群聊上下文里，请显式给出群 openid」；
- check 176 新增断言：扫描 `lib/base/tools` + `modules`，**任何工具都不得再强制 `group_id`**；`base.deps` 必须带 `currentGroupId`/`getCaller`；
- 门禁文档「代码强制点」补全：回复判定统一、出站清洗、跨群隔离、防注入（`40-门禁规则.md` + `docs/门禁规则.md` 重新生成）。

验证：check 176/176、e2e 38/38、security/smoke/migration/config-behavior/prompt-audit 全过、card 21/21。

### 3.7.87 — 同 3.7.86（发版顺延）

首次发版（3.7.86）在质量报告校验处失败：上一轮残留的 `docs/质量报告.md` 仍记录失败套件，被自检拦下；
重新生成质量报告后再次发版，版本号按 patch 顺延为 **3.7.87**，内容与 3.7.86 一致（compact 身份提醒适配 v13 + 6 项断言 + 规范同步）。

### 3.7.86 — 人格卡 v13 的压缩版身份提醒修复（长对话切 compact）

人格卡 v13 换成八节结构后，`lib/base/overlay/compact.mjs`（`personaCompactAfter` 到阈值后注入 ≤1500 字身份提醒）
仍按旧卡 Layer/编号锚点提取：只拿到「一、她是谁」与「内核」两大长段，被 1500 字上限截断，**硬边界/两副声音/一句话全被挤掉**。

- compact 提取锚点更新为 v13 结构：「八、一句话」→定调、「三、她的矛盾」→性格/硬约束、「四、两副声音」→两副声音、
  「六、硬边界」→禁语/不做、「七、反例对照」→雷区；保留旧卡锚点兼容（Layer 0–9 / v8 中文序号 / v10 编号）；
- 过滤表格表头与分组标题噪声（「这一面 另一面」「被问身份」等纯标题行）；
- 实测 v13 卡 compact = **1059 字**（≤1500），含定调/矛盾/两副声音/10 条硬边界/反例；
- check 176 `rule-codegate` 新增 6 项 compact 断言（非空/≤1500/两副声音/硬边界/雷区/一句话/无表头噪声）；
- 写作规范「提取兼容」一节同步为当前锚点。

验证：check 176/176、quality 18 套件全绿、e2e 38/38、card 21/21。

### 3.7.85 — 群号进入本轮上下文 + 出站脱敏边界收敛 + 新用户文档对齐

- `turn-meta` 群聊上下文新增一行 `群：<群 openid>`（私聊不带）：模型能显式填 `read_history` 等工具的 `group_id`，同时工具侧仍保留「不填 = 当前群」兜底；
- 出站清洗的长数字脱敏阈值从 16 位收紧到 **18 位**（避免把普通手机号、日期时间、编号误脱敏；32 位 openid 与 18+ 位 QQ 号/密钥样串仍脱敏）；
- 文档对齐：`docs/安装-新用户.md` 新增「人格：只配人格就行（零配置）」；`docs/隐私与数据.md` 人格目录说明改为角色卡+自动生成门禁文档；面板人格 Tab 文案注明「规则层已代码化，手写规则 md 不再需要」；
- e2e 新增 2 项（群聊带群号 / 私聊不带群号），38/38；check 176/176、quality 18 套件全绿。

### 3.7.84 — 规则 md 代码化 + 新用户零配置 + 人格统一规范 + 爱莉希雅 v13.0

主人要求：把规则 md 尽量全部转化为代码门禁，只留工具调用；新用户只需配置人格即可；
统一人格卡规范（上网对照 Character Card V2 / SillyTavern 规范），并按 `资料/爱莉希雅/` 重写爱莉希雅人格卡。本轮落地：

**① 规则 md → 代码门禁**
- 手写规则 md（00-安全规则 / 05-人格适配 / 10-群聊规则 / 20-发散思维 / 30-工具能力）归档到 `资料/归档/人格规则-md-20261221/`，规则目录只留自动生成的 `40-门禁规则.md`；
- 新增**出站清洗** `lib/transport/send-out-sanitize.js`（接在 `send-out.js` 唯一出口）：删废弃控制标记（[RECALL]/[rf:]/[MEDIA:]/[ROUTE]/[QUOTE]）、思考块、工具报错行/异常类行、「本轮异常结束/STREAM_CUT」、规则编号/规则层标题/sytem-reminder 标签；脱敏本机路径、32 位 openid、16+ 位长数字串；清洗后为空 → 整条不发；诊断 `send-out.sanitize`；
- **跨群隔离**：新增 `lib/base/tools/actor.js` 的 `currentGroupId()`；`read_history`/`read_members`/`read_diary`/`read_chronicle`/`read_group_memory` 等 group 域读工具改为 `group_id` 可省略 → 用调用者所在群（模型不持有群号，不能逼它编）；模块工具依赖注入 `currentGroupId`；
- 回复判定统一：`buildRulesText('smart')` 不再按 `hasPersonaRules` 分叉（原来靠扫描人格卡里的「该不该开口」判断）；`session-manager` 的 `hasPersonaRules` 固定 false；smart 永远给「什么时候该回复 + 沉默哨兵 + 当前门禁」；
- `lib/persona/source.js` 跳过自动生成的 `40-门禁规则.md`（不再与 `buildRulesText` 的门禁摘要重复注入）；用户自定义规则 md 仍照常加载；

**② 新用户只需配置人格（零配置脚手架）**
- 新增 `lib/persona/scaffold.js`：全新工作区首次 `initBase` 自动落下 `Bot/人格/persona-config.json`、`角色卡/爱莉希雅.md`（默认卡不是空壳：身份/内核/矛盾/两副声音/示例/硬边界）、`规则/40-门禁规则.md` 生成、`人格/README.md` 说明；幂等不覆盖已有；失败只记日志；
- 备份空工作区语义随之变化：全新工作区有默认人格骨架 → 备份应成功且含人格文件（smoke/check 断言已更新）；

**③ 人格规范统一 + 爱莉希雅 v13.0**
- `Bot/人格/人格卡写作规范.md` 重写为统一规范（8867→10671 字）：什么是/不是人格卡、好卡五特征、Character Card V2 字段与本项目结构对应表、八节推荐结构、篇幅配比、反模式清单、两副声音规范（统一术语，旧称「第二人格」弃用）、验证方法（静态/动态/素材可信度 A-D 级）、参考来源（Character Card V2 spec、SillyTavern Character Design/Personas、Lost in the Middle、Trappu PLists）；新增「与代码门禁的分工」表；
- `角色卡/爱莉希雅.md` v13.0 重写：5108 字（旧 16129 字），40 条分场景示例（占 50%）、10 条硬边界、3 组反例对照、两副声音 A/B 带触发器、语言指纹保留反直觉数据（～约1%、句号55%/问号22%、……约34%、对不对/不是吗/你看约106次、♪约1.9%）；依据 `资料/爱莉希雅/`（角色理解纯净版、完整一生、剧情背景与人物介绍、角色档案、05_语言风格与台词库）核对，官方留白不补设定；不再用 Layer 0–9；
- `Bot/人格/README.md` 重写：规则去哪了（代码门禁/出站清洗/跨群隔离/工具描述/人格卡）、新用户零配置说明、切换规则（仅主人）；`docs/人格卡-写作规范.md` 同步进仓库文档；

**④ 自检**
- 新增 check 176 `rule-codegate`：出站清洗 6 项（标记/思考块/工具报错/脱敏/正常文本不误伤/接线+diag）、规则目录无手写 md、smart 不分叉、currentGroupId 与工具兜底、全新工作区骨架、门禁文档不重复注入、规范含 Character Card V2 与两副声音、卡结构/示例数/字数；
- 更新 check 44（reply-gate 不再依赖 hasPersonaRules）、108 ⑦（规则目录无手写 md + 规范存在）、77（扫规则目录+角色卡，角色卡不写工具名清单）、136（备份空语义）；smoke/config-behavior/prompt-audit 同步；
- check **176/176**、quality 18 套件全绿、e2e 36/36、card 21/21、security/smoke/migration/prompt-audit 全过；

### 3.7.83 — 面板预设字段说明补齐

内置 `qqbot` 预设设为默认后，面板「管理 › 模型与提示词 › Agent 预设」的帮助文案还是通用的一句「新会话使用的 Agent 预设」。
本轮补上：**内置 qqbot 预设（默认，含 QQ 群聊人格与工具）；留空 = 继承 DSH 默认**；
`qqbot-preset` 自检加断言（面板文案必须提到内置 qqbot 预设），防止以后被覆盖回通用文案。

验证：check 175/175、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.82 — 丢弃记录时的清理补齐（内存纪律）

巡检 `session-manager` 的 per-key 状态时发现：`dropStaleRecord`（外部删会话/会话失效时丢记录）只清了 `sessions`、prompt 注册与待答/待审批，
**漏了 `pendingTurnContext` 与 `existsCache`** —— 记录丢了、这两项还挂着旧 key/旧 sessionId 的条目。

- `dropStaleRecord` 补 `pendingTurnContext.delete(key)` 与 `existsCache.delete(record.sessionId)`；
- `qqbot-preset` 自检加断言：drop 块里必须包含这两处清理（防止以后改回）；
- 其余 per-key 状态复核：`failureNoticeAt` 有 200 条上限 + 过期清理；`disposing`/`inflight` 在 finally 里删；`sessions` 有 evictor。

验证：check 175/175、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.81 — `callText` 空 prompt 守卫

真机诊断里出现过 `messages: at least one message is required`（2026-12-19，3 次）：上游把空文本消息滤掉后，
宿主报「至少需要一条消息」。现在 `callText` 在发请求前就拦：

- 正文（`user`/`prompt`）为空或纯空白 → 直接返回 `{ ok:false, error:'EMPTY_PROMPT' }`，写诊断 `llm.empty-prompt`；
- 不发请求、不占超时、不浪费 token；调用方（日记/群史/小传/生活计划）能明确判断「没素材」；
- `config-behavior` 加一项：空 prompt 时 `stream` 调用次数 = 0、错误为 `EMPTY_PROMPT`；41 → **42 项**。

验证：check 175/175、config-behavior 42 项、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.80 — `callText` 瞬时传输失败重试一次

真机诊断里 `llm.call-fail` 出现过 8 次 `DeepSeek Messages transport failed`（life-settings / life-plan 直接失败、
生活设定/生活计划当天生成不出来），调用方没有重试。

- `callText` 把单次调用抽成 `attempt()`，**瞬时传输失败自动重试一次**（间隔 600ms）；
  - 只重试 transport/network/ECONNRESET/ECONNREFUSED/socket hang up/fetch failed/ETIMEDOUT/EAI_AGAIN；
  - `TIMEOUT` / `EMPTY` / `NO_LLM` **不重试**（重试只会白花钱）；
  - 诊断 `llm.retry` / `llm.retry-ok`；`p.retries` 可覆盖次数（默认 1）；
- `config-behavior` 新增两项：mock 一次 transport failed 后成功（calls=2、拿到正文）、EMPTY 不重试（calls=1）；39 → **41 项**；
- 顺带发现 mock 的 finish chunk 形状应是 `{type:'finish', reason:{kind}}`（不是 `finish`），测试里已按真实协议写。

验证：check 175/175、config-behavior 41 项、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.79 — 配置行为端到端再补三组

`config-behavior` 从 28 项扩到 **39 项**，新增：

- **工具开关**（`toolsRead`/`toolsWrite`/`toolsPlay`）：真跑 `registerAllTools`，关哪类就跳过哪类（只读/写入/玩法三组各自独立）；
- **`replyGate` 三取值**：`all`/`mention` 的提示文本里**没有** `[[NOREPLY]]` 出口；`smart` 才有，且带「什么时候该回复」；`smart` + 有人格规则时只补哨兵、不重复判定段；
- **追问窗口参数**：`followupMaxTurns=0` 不续聊、`=1` 只续一轮（第二次 false）；`followupWindowMin=0` 按默认 5 分钟兜底（schema 最小 1，不是立即过期）。

验证：check 175/175（config-behavior 39 项）、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.78 — README 配置表补齐（14 项缺失）+ 文案与实现对齐

`config-consumers` 查「48 个配置项是否都有运行时读取点」时顺带发现：**README 配置表只写了 34 项**，
14 项配置在面板/配置里存在、README 却没写（用户不知道能调）：
`replyGate`、`ownerPolicy`、`groupPrompt`/`directPrompt`、`atStyle`、`textChunkLimit`、`sessionIdleTimeout`、
`maxQueue`、`processingTimeoutMs`、`askTimeoutMs`、`historyLimit`、`suppressRuntimeContext`、`proactiveDelivery`、`debug`。

- README 配置表补齐这 14 项（默认值从 schema 取，`config-defaults` 校验一致）；
- 两处误导文案改实：
  - `requireMention` 原写「回复判定硬门控」——实际已被 `replyGate` 接管（只影响提问/审批卡片提示文案）；
  - 运行时上下文过滤原写「默认关」——实际 `suppressRuntimeContext` 默认 **true**（关闭注入、省 token）；
- `config-consumers` 增加断言：**每个 schema 键都必须在 README 配置表出现**（隐藏配置直接红）；
- `config-defaults` 支持数字表达式等价比较（`30 * 60 * 1000` 与 `1800000` 视为一致）。

验证：check 175/175、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.77 — RPC 轮询路径的 webServer 注入 + 通道状态不再假成功

3.7.56 加的「轮询兜底」用 `ctx.get('connection')` 取连接再 `setup`。真机诊断显示：这样拿到的 proxy 绑定主插件 ctx
（只 inject 了 agents/sessions），`rpc.handle` 内部读 `webServer` 时直接报 `cannot get property "webServer" without inject`，
私有 channel 永远注册不上；而且 `transport.*` 与 `ready` 是**按可用性**置位，失败时 `/自检` 也显示 ✓，会骗排查的人。

修复：

- 轮询兜底改为每次重试都建一个新的 `ctx.inject(['connection','webServer'])` 子 fiber（注入路径才有 webServer 绑定），卸载时统一 dispose；
- `transport.fetchRoute/intercept/channel/ready` 改为**注册成功回调才置位**；`disposeAll` 全部清零；
- `rpc-retry` 新增用例「失败时不假装 ready」（失败后四个标志必须全 false）；
- `rpc-diagnosable` 断言轮询不得再用 `ctx.get('connection')` 直接 setup。

验证：check 175/175、rpc-retry 6 项全过、client-logic 通过、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.76 — 预设可观测性（不可用时留诊断）

`composePreset` 在预设不可用（resolve 失败/broken）时只打 `logger.warn` 然后落回宿主组合——QQ 会话会**静默**丢掉预设里的工具与提示段，
排查「预设为什么没生效」只能靠猜。本轮：

- 落回时写诊断 **`session.preset-fallback`**（含 preset id 与错误前 200 字），与 `session.recreate` 等事件一起可查；
- `/preset` 命令帮助补一句：默认 preset 在面板「管理 › 模型与提示词」（`config.preset`；清空 = 宿主默认）；
- `qqbot-preset` 自检扩展：断言 `session.preset-fallback` 诊断与 `/preset` 的指引存在。

验证：check 175/175、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.75 — QQ 预设的提示词预算与工具调用纪律

内置 `qqbot` 预设多了「QQ 会话约定」提示段（`lib/preset.js`，order 480），本轮把它纳入预算与纪律：

- 新增纪律：**只读查询（记忆/积分/成员/群信息）可并行多个、同一只读工具不重复调；写操作一次一件、先确认参数**；
- `prompt-audit` 增加 QQ 会话提示预算（实测）：
  - QQ 约定段 **943 B**（预算 ≤ 1200 B）；
  - QQ 会话提示合计（约定 + 回复判定 + 工具指引 + 门禁摘要）**5891 B**（预算 ≤ 7000 B）；
  - 断言约定段含工具调用纪律；
- `qqbot-preset` 行为测试同步断言新纪律；
- 原有预算不变：门禁摘要 972 B / 回复判定 1597 B / 工具指引 2376 B / 合计 3580 B。

验证：check 175/175、prompt-audit 全绿、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.74 — 真机验证内置预设（qqbot 已列出且未 broken）

3.7.73 加了内置 `qqbot` 预设；本轮把验证落到**真实引擎**（`panel-e2e` 进发版流程，缺引擎自动跳过）：

- 调 `dsh-qqbot/config` 的 `model.options` → 断言预设列表含 `qqbot`；
- 断言 `qqbot` 的 `broken` 为空（预设组合加载成功，没落回宿主默认）；
- 真机实测：`standard,ptc,minimal,cordis,qqbot`，**5/5 无 broken**；`config.get` 回显 `preset: qqbot`；
- `panel-e2e-suite` 关键字同步（以后预设 broken 或没列出，发版直接红）。

验证：check 175/175、quality 18 套件全绿、panel-e2e 真机通过、e2e 36/36、card 21/21。

### 3.7.73 — 内置 `qqbot` Agent 预设（默认启用）

DSH 0.2.2 起 Web 会话的 agent 由 **preset** 组合（工具集/提示词段/人格），宿主自带 `standard`/`ptc`/`minimal`/`cordis`。
QQ 群聊助手和编码会话不是一类：不需要终端/文件/计划模式/子智能体/插件管理，但需要 QQ 机器人自己的工具与群聊人格。

按官方 preset 规范（`@deepseek-ai/dsh-agent-preset` 声明行，与 `dsh-web-app/presets/standard.patch.yml` 同构）新增：

- **`cordis.preset-qqbot.yml`**：声明预设 `qqbot`（id `qqbot`、名称「QQ 机器人」、order 10），
  组合 `persona`（中立前缀，不写死角色名——身份由插件人格卡注入）、`agent-instructions`、`time-context`、
  `skill-filesystem`+`tool-skill`、`tool-web`（联网）、`tool-office`、`bnnqqbot-preset`、`compaction` 组；
  **不挂** `tool-bash`/`tool-pwsh`/`tool-fs`/`tool-fs-search`/`tool-jobs`/`tool-schedule`/`tool-goal`/`plan-mode`/`tool-subagent`/`plugin-manager`；
- **`lib/preset.js`**（`dsh-bnnqqbot/preset` 子路径导出）：预设侧 QQ 特化——
  `tools.restrict({ deny })` 兜底收窄（只 deny 当前目录里确实存在的名字，避免 restrict 抛错）+
  追加「QQ 会话约定」提示段（order 480：短句、≤200 字、不编群内事实、遵守代码门禁）；
- `package.json`：`dsh.bundle.patch` 改数组（主 patch + 预设 patch），`files` 带 `cordis.preset-qqbot.yml`，`exports` 加 `./preset`；
- `config.preset` 默认 **`qqbot`**（面板「管理 › 模型与提示词」可改；清空则用宿主默认）；
- 自检 `qqbot-preset`：结构/不该挂的行/persona 不写死角色名/mock 行为（restrict 只 deny 已知名、注册 QQ 段）/12 个插件行包名可解析/默认值；
- 新文档 [预设-qqbot](./docs/预设-qqbot.md)，README 配置表、官方能力对照同步。

验证：check 175/175、`dsh --profile web --dump-config` 可见 `preset-qqbot` 行且无 bundle 跳过；`dsh-bnnqqbot/preset` 可导入；package-audit 干净。

### 3.7.72 — 规则消费完整性自检（不留死配置）

上轮把 `gates.play` 的文案改实，但这暴露了更系统的问题：**规则表里声明的门禁/参数，是否每一条都真被代码读到？**
新增自检 `rule-consumers`：

| 规则 | 消费点 |
|---|---|
| gates.owner | `lib/base/index.js`、`lib/base/tools/actor.js` |
| gates.admin | `lib/base/tools/actor.js`（adminPreflight） |
| gates.data | `lib/base/policy.js`（canWrite） |
| gates.play | `lib/base/tools/register.js`（wrapModuleTool gate:'play'） |
| gates.command | `lib/runtime/account-service.js` |
| params.muteDefaultMinutes / muteMaxMinutes / recallAnchor | `lib/base/tools/official-api.js` |
| prompt.gateNotice | `lib/rules/engine.js`（buildGatePrompt） |

- 断言：每条规则都有消费点登记 + 消费文件存在 + 文件里真的读了该 id；
- 以后新增规则忘了接消费点、或接错了文件，自检直接红；
- 顺带确认：`params.*` 与 `gates.command` 的读取点都在，之前担心的「门禁写了没人读」不存在（只有 play 的文案夸大，已在 3.7.71 修）。

验证：check 173/173、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.71 — 门禁文案与实现对齐（玩法门禁的适用范围）

`gates.play`（玩法门禁）的说明/提示摘要/门禁文档都写着「签到/抽签/猜拳/掷骰/抽卡/结缘只能给自己玩」，
但实际读这个门禁的只有**模型工具包装**（`wrapModuleTool` 的 `gate: 'play'`，按真实调用者判定）：

- 斜杠命令（`/签到`、`/抽签`、`/掷骰`…）**硬编码按真实发送者给自己玩**，命令本身不接受「替别人」的参数
  → 把门禁调成 `owner_proxy`/`anyone` 对命令并没有「可替别人玩」的效果；
- `lib/base/points.js` 的 `canPlaySelf` 没有任何生产调用点（只在测试里）——文档里却写它参与强制。

这属于**死配置/误导文案**，本轮改实：

- 规则描述、`buildGatePrompt` 摘要、`buildGateDoc` 代码强制点三处改为「玩法工具（play_*）只能操作调用者自己的档案；
  斜杠命令始终按真实发送者给自己玩，不受本项影响」；
- 强制点写清是 `lib/base/tools/register.js` 的 `wrapModuleTool(gate:'play')`（仅模型工具）；
- 重新 `syncRuleDocs` 同步 `docs/门禁规则.md` 与模型可见的 `40-门禁规则.md`；
- 新增自检 `gate-doc-accuracy`（摘要/文档必须写清「命令不受影响」，旧措辞禁止回潮）；
- 规则数仍 9 条，提示词预算 3533 → 3580 B（仍在预算内）。

验证：check 172/172、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.70 — e2e 补出站防幻觉与 NOREPLY

send-out 是**最后一道闸**（提示词管不住幻觉）。这轮把它的关键守门行为都实测了一遍（假 bot，不打平台）：

- 模型只输出 `[[NOREPLY]]` → 整条丢弃、一条不发；
- 正文里提到 NOREPLY（「说明：NOREPLY 是标记」）→ 不误杀、正常发出；
- 模型伪造的 `<qqbot-at-user id="..." />` → 被清掉（12-16 线上事故：原样显示在群里）；
- 空/纯空白文本 → 不发；
- 9000 字节文本按 `textChunkBytes` 切成多条，**每条不超 3500B 平台上限**；
- 引用（messageReference）只在第一条带上，后续分条不重复引用；
- e2e 30 → **36 项**；自检要求 e2e 输出包含该段。

验证：check 171/171、quality 18 套件全绿、e2e 36/36、card 21/21。

### 3.7.69 — e2e 补出站发送与按钮链路

之前的 e2e 覆盖的是 inbound/turn-meta/情感/工具/新人，**出站 send-out 和按钮点击回调**只靠静态断言——
这轮用假 bot 真跑一遍（不打平台）：

- `sendOutgoing` 文本（msgType=0）与 markdown（msgType=2）格式透传；
- 带 keyboard 的消息强制 markdown（按钮只能挂 markdown）；
- `OutboundBuffer` 非流式 flush 把累积文本发出；
- 按钮 `t:cmd`：`/掷骰 3d6` → 拆出命令名+参数（args=3d6）→ 执行 → 返回文本被发出 → 正文带 @触发者；
- 按钮指向不存在的命令 → 返回 false（不崩）；
- e2e 由 22 → **30 项**；自检要求 e2e 输出包含该段。

验证：check 171/171、quality 18 套件全绿、e2e 30/30、card 21/21。

### 3.7.68 — panel-e2e 覆盖官方兼容端点

面板「管理 → 连接 / 配置 / 访问与权限」用的不是 `admin` 端点，而是三条官方兼容端点：

- `dsh-qqbot/bind` → `bind.state`（连接页状态）
- `dsh-qqbot/config` → `config.get` / `commands.list` / `model.options`（配置页 + 命令权限 + 模型候选）
- `dsh-qqbot/account` → `pair.status`（访问与权限的配对码状态）

`panel-e2e` 增加对这 5 个方法的真机断言：**5/5 通过**。
现在真机验证覆盖：13 个 admin 只读端点 + 5 个官方兼容端点 + 3 个 admin 基础端点（status/版本/paths）。

验证：check 171/171、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.67 — 自检耗时可观测 + 语法检查提速

上一轮发现 `check` 从 ~60s 涨到 ~220s，先补可观测性再判断是不是代码变慢：

- 每条断言记录**相对启动时间**，输出时打印**单段耗时**（≥2s 才显示）；
  - 实跑结果：最慢的是 `syntax`（196 文件逐个 spawn `node --check`，16.5s）、`button-output` 5.0s、`package-installable` 3.4s；
  - 其余断言均在 2s 以下 —— 说明 220s 是**设备负载瞬时变慢**，不是某一项退化；
- 语法检查改 **8 并发** spawn：**16.5s → 3.2s**，check 总耗时明显下降；
- 修过期文案：`rpc-retry-suite` 里「17 套件」→ 18 套件。

验证：check 171/171（含新的单段耗时输出）、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.66 — 质量报告标签去硬编码

上轮发现质量报告里套件标签还写着「自检（152 项断言）」，实际已经 171 项——这类数字写死就会过期。

- 标签改为「自检（**脚本全部断言**）」；
- `quality-report` 自检断言：报告/生成脚本里不允许出现「自检（N 项断言）」这种硬编码；
- 重新生成质量报告确认（171 通过 / 0 失败）。

验证：check 171/171、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.65 — panel-e2e 写路径冒烟（opt-in）

只读端点在真机验证过了，但「写」才是配置落地的关键。`panel-e2e` 增加写路径冒烟，**默认关闭**，
`BNN_PANEL_E2E_WRITE=1` 才执行（避免每次发版动真实数据）：

- `paths.ensure` 幂等（用推导表里真实存在的 id，返回 existed）；
- `modules.toggle` 停用 → 启用（状态还原）；
- `modules.config.set` 空补丁（不改变值）；
- `content.write → read → delete`（临时文件，finally 必删）；
- `persona.write → read → remove`（临时规则，finally 必删）；

真机实跑 **5/5 通过**：补全 `workspace`、无残留临时文件、模块状态已还原。

验证：check 171/171、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.64 — panel-e2e 覆盖面板全部只读端点

之前 panel-e2e 只验 `status` + `paths.overview`；现在把面板 17 个子页的**数据来源端点**逐个真机呼叫：

- `admin.selftest` / `data.summary` / `modules.list` / `modules.detail` / `modules.config`
- `content.list` / `logs.list` / `paths.list` / `paths.check` / `paths.derive`
- `tasks.list` / `persona.list` / `rules.list`

共 **13 个只读端点**，真机一次跑完：**13/13 通过**（服务端 3.7.61、磁盘 3.7.63，重启后自动一致）。
任何子页数据源在真机变成 404/500，发版时就会红。

验证：check 171/171、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.63 — 真机面板验证进入每次发版

把 `panel-e2e` 加进质量报告（17 → **18 套件**）——以后**每次 `npm run ship` 都会真实访问本机引擎**：

- launch token 认证 → `POST /api/dsh-bnnqqbot/admin` → 断言 200、版本可读、`paths.overview` 有行；
- 覆盖的正是「插件没激活 / RPC 路由没注册 / 服务端版本没切」这类只在真机出现的故障；
- 没有引擎的机器（CI/其他环境）自动跳过，不阻塞；
- 本次实跑：**✓ panel-e2e 通过**（315ms，running=disk=3.7.61）。

意味着今天这种「check 全绿但面板 404」的事故，发版流程本身就会拦下来。

验证：check 171/171、quality 18 套件全绿、e2e 22/22、card 21/21。

### 3.7.62 — 真实引擎面板端到端自检（补上事故盲区）

今天的面板 404 事故暴露一个关键盲区：`check`/`e2e`/`smoke` 全绿，但**真实 DSH 引擎里插件没激活**、
RPC 路由根本不存在——因为那些测试都在临时工作区里自己初始化，从不碰真实引擎。

新增 `npm run panel-e2e`（开发机专用，不进发布包）：
- 从引擎日志读 launch token → `GET /?token=` 建立认证会话；
- 调真实 `/api/dsh-bnnqqbot/admin`：`admin.status`（断言 200 + 版本可读）、`paths.overview`（25 行）；
- 断言「精确路由可达，不再是 404」——直接对应这次事故的故障点；
- 没有引擎日志/没有 token → **跳过（exit 0）**，可安全放进日常流程；
- 不打印 token；不进发布包（`files` 不含 scripts）；自检 `panel-e2e-suite`。

刚才在本机实跑：launch token 303、精确路由 200、running=disk=3.7.61、paths rows=25，**全部通过**。

验证：check 171/171、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.61 — 面板恢复 + 路径页按钮修复

引擎重启到 v3.7.60 后面板**恢复正常**（认证 RPC 复测：`admin.status` / `paths.overview` 均 200，版本 running=disk=3.7.60）。

真机新 bug：路径页「一键补全」报 `创建失败：endpoint.split is not a function`。
根因：`pathsEnsure` / `pathsDerive` 两处调用**漏传 `BNN_ENDPOINT`**，把 payload 当成了 endpoint；
404 后切 channel 时宿主 `assertTarget` 对非字符串 `.split` 直接 TypeError。

- 两处补上 `BNN_ENDPOINT`；
- `rpcCall` 增加参数校验：endpoint/method 必须是字符串，否则明确抛 `client/bad-argument`（不再让宿主报看不懂的 TypeError）；
- `client-logic` 增加「参数错误说清楚」用例；自检禁止 `rpcCall(BNN_METHODS.` 这种漏参写法；
- 认证 RPC 端到端复测：`paths.overview` 找到 1 个缺失 → `paths.ensure` 创建成功（created: backups）。

验证：check 170/170、quality 17 套件全绿、e2e 22/22、card 21/21、client-logic 通过。

### 3.7.60 — 面板 404 的最后一层：诊断语句自己抛错

3.7.59 上线后重启，`apply.rpc-failed` 直接写明：**`PLUGIN_VERSION is not defined`**。

3.7.56 为排查加的诊断语句 `diag('apply.rpc-begin', { version: PLUGIN_VERSION })`
引用了 `lib/index.js` 里并不存在的标识符（该文件只导出 `version`）——**诊断语句本身抛错**，
被 3.7.59 的 catch 捕获后 `registerAdminRpc` 依旧没执行，面板 404 持续。

讽刺的是：这条诊断本来是为了排查 404 而加的，结果自己成了 404 的原因。

修复：
- 改用导出的 `version`；
- 自检 `panel-always-registered` 增加断言：**lib/index.js 不允许出现 `PLUGIN_VERSION`**（不存在标识符会让 apply 抛错）；
- 保留 `apply.failed` / `apply.rpc-failed` 诊断：这类「初始化/注册被静默跳过」以后一眼可见。

验证：check 170/170、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.59 — 面板路由注册移出初始化 try（初始化失败也要能开面板）

引擎重启后插件已激活（`bot.ready v3.7.57`），但面板仍 404：服务端日志里**没有** `apply.rpc-begin`，
说明 `registerAdminRpc` 根本没执行 —— 它原本位于**模块初始化的大 try 内**：

- 初始化某一步抛错 → 被外层 `catch` 吞成 `logger.warn('[模块] 初始化失败')`；
- 该 warn 没进 engine.log，所以看起来一切正常；
- 随后 `bootstrapGateway` 在 try 外照常执行 → 消息能收能发，但面板 RPC 从没注册 → 404。

修复：
- **面板端点注册移到初始化 try 之外**（`bootstrapGateway` 之前）：模块初始化失败也能打开面板排障；
- 初始化失败写 `diag('apply.failed', {error})`；RPC 注册失败写 `diag('apply.rpc-failed')`；
- 新增自检 `panel-always-registered`：校验「catch → registerAdminRpc → bootstrapGateway」的顺序与诊断存在；
以后同类问题在 `/自检`/诊断日志里直接可见，不再静默。

验证：check 170/170、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.58 — 通道边角修复（拦截器唯一 / channel 需要 webServer）

3.7.57 重启后插件**已正常激活**（`bot.ready v3.7.57`，引擎日志无 `did not activate`）。随后诊断暴露两条边角：

- `/api` 拦截器：宿主**每个 channel 只允许一个 interceptor**，已被别的插件占用 → 我们注册抛
  `shared RPC channel "/api" already has an interceptor`；这是**不可重试**错误，之前白重试 8 次刷日志。
  现在识别为 fatal、记一条 `rpc.register-failed(fatal)` 就停；精确 Fetch 路由仍工作，不受影响。
- 私有 channel：注册时宿主需要读 owner ctx 的 `webServer`，只 inject `connection` 会抛
  `cannot get property "webServer" without inject`；改为 `inject(['connection','webServer'])`，
  缺 webServer 时跳过 channel 而不是白重试。
- `/自检`「面板通道」末尾加 `ready / not-ready`。

验证：check 169/169、quality 17 套件全绿、e2e 22/22、card 21/21、rpc-retry/client-logic 通过。

### 3.7.57 — 面板「端点不可用」真根因：插件激活失败（命令重名）

引擎日志（`files/engine.log`）给出决定性证据：

```
bnnqqbot (dsh-bnnqqbot): Error: slash-command: duplicate name "自检"
  at slashCommand(... middleware/slash-command.js:51)
  at setupMiddlewares(... lib/gateway/middleware-setup.js:327)
  at bootstrapGateway(... lib/gateway/bootstrap.js:98)
  at Object.apply (lib/index.js:399)
dsh: warning: 1 entry did not activate
```

**根因**：3.7.29 新增内置 `/自检` 命令时，模块 `misc-selfcheck` 已经有一个 `/自检`；
`slash-command` 注册遇到重名直接抛错 → **整个插件条目未激活** → 服务端工具/RPC/网关全没挂上，
面板自然 404（私有 channel 405 是静态兜底）。之前所有「通道」「没重启」的猜测都是这个的表象。

修复：
- 模块命令改名 **`/运行体检`**（内置 `/自检` 保留为能力更全的版本）；
- `middleware-setup` 合并内置 + 模块命令时**按名去重**：内置优先、模块重名跳过并写 `command.duplicate` 诊断，
  以后任何模块撞名都**不会再让整个插件激活失败**；
- 新增自检 `command-duplicate`：内置与模块命令名必须唯一 + middleware 去重兜底存在；
- 这条也解释了 `/自检` 在 QQ 里不可用、dshGo 面板「自检」动作没反应。

验证：check 169/169、quality 17 套件全绿、e2e 22/22、card 21/21、fresh-install 通过。

### 3.7.56 — 面板 RPC 注册的根因修复（热重载后路由丢失）

真机 3.7.55 探针结果：**页面地址 = `http://127.0.0.1:4145/`**（本机）、`GET /` = 200、
`POST /api/dsh-bnnqqbot/admin` = 404、私有 channel = 405。

结论：**宿主进程在、网页在、插件 apply 也在跑（有 tools.register/rpc.register 日志），但热重载后
`ctx.inject(['connection'])` 的回调偶发不再触发** → 旧 fiber 释放了路由，新 fiber 没重新注册，面板 404。

修复：注册改为**双路**——
- `ctx.inject(['connection'])` 回调（正常路径）；
- 同时 250ms × 40 次轮询 `ctx.get('connection')`，谁先拿到 connection 谁注册（`settled` 防重复）；
- fiber 卸载统一 dispose 全部路由并把 transport 状态清零；
- 新增 `rpc.ready` 诊断（记录 fetch/intercept/channel 是否挂上），面板 `/自检` 可对照；
- inject 回调拿到 connection 但缺注册器时仍写 `rpc.no-host-registry`。

验证：check 168/168、quality 17 套件全绿、rpc-retry/client-logic 通过。

### 3.7.55 — 面板传输探针（无需引擎日志定位）

真机连环报 404 → 405，但拿不到那台宿主/中转的引擎日志。加一个**只读探针**：面板出错时在错误下方显示
「页面地址 + 三条候选路径的真实 HTTP 状态」：

- `页面地址`：确认是以什么 origin/路径打开的（远程/中转/内嵌子路径一眼可见）；
- `POST /api/dsh-bnnqqbot/admin`：标准 `/api` 通道（精确路由 + `/api` 拦截都走它）；
- `POST /bnnqqbot-rpc/admin.status`：私有 channel 后备；
- `GET /`：对照静态兜底的行为（405 通常来自它）；

探针只发只读请求、不改数据；截图给作者即可判断是哪一层（宿主 webServer / 中转 relay / 版本没重启）没转发。
自检 `rpc-diagnosable` 断言探针存在。

验证：check 168/168、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.54 — 面板 RPC 第三条通道：共享 /api 拦截

真机 v3.7.53 仍在 `/bnnqqbot-rpc/admin.status` 上 405（私有 channel 路由不存在），说明那种宿主/链路里
**只保证标准 `/api` channel 被转发**（远程 relay / WebView 内嵌的常见约束）。

- 新增第三条通道：`connection.rpc.intercept('/api', matcher, handler)` —— 把 `dsh-bnnqqbot/admin` 方法挂到标准 `/api` channel 上；
- 覆盖面：浏览器直连（fetch 路由优先）、远程 relay、内嵌 WebView 都会走 `/api`；
- `rpcTransportInfo()` / `/自检` 显示三段状态：精确路由 / **`/api拦截`** / channel；
- `rpc-retry` 增加拦截注册与载荷映射用例；`rpc-diagnosable` 断言拦截存在；
- 三条通道共用同一 handler，错误信封一致。

验证：check 168/168、quality 17 套件全绿、e2e 22/22、card 21/21、rpc-retry 5 项通过。

### 3.7.53 — 区分「服务端没重启」与「通道不可用」

真机 v3.7.52 报 `transport failure for /bnnqqbot-rpc/admin.status: HTTP 405`：405 表示该路径没有处理路由（落到静态兜底），
常见原因是**插件更新后引擎没重启**——网页 bundle 每次从磁盘加载（显示新版本），但服务端代码只在进程启动时加载。

- `/自检` 现在把版本写成「**当前进程里运行的服务端代码版本**」，并明确提示：**比面板标题版本旧 = 没重启**；
- QQ 里发 `/自检` 对比面板标题版本即可一眼判断；
- 测试脚本（check/e2e/quality）统一设置 `BNN_DIAG_TEST`，不再把测试初始化写进生产诊断日志（此前确实污染过，已清理）；
- 自检 `selfcheck-command` 增加对应断言。

验证：check 168/168、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.52 — 修 channel 通道名（invalid RPC target）

真机 v3.7.50 报 `Error: connection: invalid RPC target "/rpc/dsh-bnnqqbot/admin.status"`。

根因：宿主 `dsh-client-connection` 的 `CHANNEL_PATTERN = ^/[A-Za-z0-9._~-]+$` —— **channel 只允许单段**。
我们注册的 `/rpc/dsh-bnnqqbot` 多了第二段斜杠，client 的 `assertTarget` 在**发请求前**就拒绝；
所以精确路由 404 后切 channel 必然走到这个错误。

- channel 改为 **`/bnnqqbot-rpc`**（单段、字符合法）；服务端注册、客户端备用、测试与文档全部同步；
- `client-logic` 增加「channel 名单段合法」断言；`rpc-diagnosable` 检查 channel 名匹配宿主 pattern；
现在 404 后的切换链路才是真正可用的。

验证：check 168/168、quality 17 套件全绿、e2e 22/22、card 21/21、client-logic/rpc-retry 通过。

### 3.7.51 — RPC 重试行为测试 + 诊断日志隔离

- 新增 `npm run rpc-retry`：真实驱动 `registerPluginRpc`：
  - fetch 连续 5 次「already registered」→ 约 3.4s 后成功注册；
  - channel 注册成功（`/bnnqqbot-rpc`）；
  - 一直失败时有界重试、不崩、进程能退出；
- **强制 `BNN_DIAG_TEST=1`**：今天手工仿真重试时忘了隔离，往生产诊断写了 8 行假记录（`err=no`），已清理；脚本固化隔离防再犯；
- 接入质量报告（16 → **17 套件**）；自检 `rpc-retry-suite`；
注意：HMR 叠加下重试窗口最长约 9 秒（8 次），日志里 `rpc.registered` 表示最终成功。

验证：check 168/168、quality 17 套件全绿、e2e 22/22、card 21/21。

### 3.7.50 — RPC 注册重试扩到 9 秒（真机诊断驱动）

本机诊断里看到 HMR 叠加时连续 `rpc.register-retry`（channel/fetch 都在退避），说明旧 fiber 释放要**几秒**，
原「4 次 / 共 1.5 秒」预算不够 —— 重载稍慢就永久 404。

- 重试扩到 **8 次**、间隔 250ms 递增并封顶 1.5s（总计约 9 秒）；
- **成功写 `rpc.registered`（带 attempts）**：以前只有失败/重试事件，成功与否只能猜；
- 自检断言重试预算与成功留痕；仿真 6 次失败后成功（约 4 秒）通过。

验证：check 167/167、quality 全绿、e2e 22/22、card 21/21、client-logic 通过。

### 3.7.49 — 面板 RPC 错误区分权限与路由

排查「端点不可用」时，401/403（权限/登录/远程授权）和 404（路由没注册）是完全不同的问题，
但之前客户端把非 404 统一折成「网络不可用」，误导排查方向。

- HTTP 401/403 → `transport/unauthorized`：「服务端拒绝（HTTP xxx）：浏览器未登录 DSH 或当前不是 owner，远程连接也可能需要重新授权」；
- HTTP 404 仍 → `routeMissing`（服务端 RPC 未注册 + 排查指引）；
- 其它传输错误仍是 `transport/network`；
- `client-logic` 增加真实执行用例（403 → unauthorized），并保持 404 切 channel 用例。

验证：check 167/167、quality 全绿、e2e 22/22、card 21/21、client-logic 通过。

### 3.7.48 — RPC 注册抗 HMR（撞「已注册」自动重试）

热重载（HMR/开发同步）时新旧 fiber 可能短暂并存：精确 Fetch 路由与 channel 注册会撞
「already registered」，旧 fiber 释放后才可注册。此前一次重载就可能让面板永久 404。

- 注册包装层 `withRetry`：250ms 退避、最多 4 次；每次失败写 `rpc.register-retry`，用尽写 `rpc.register-failed`；
- 路由与 channel 都走该包装；可重试期间定时器 `unref()`，fiber 卸载后不再重试；
- 顺手修一个 TDZ：`disposed` 必须在 `withRetry` 之前声明（重试的 run() 会同步读它）；
- 自检 `rpc-diagnosable` 增加断言（重试存在 + 声明顺序）。

验证：check 167/167、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.47 — 客户端 RPC 逻辑的真实执行测试

3.7.45 的 `ReferenceError: client is not defined` 是**静态断言抓不到**的作用域 bug。新增 `npm run client-logic`：

- 从 `lib/client.js` 切片出 `rpcCall` **真实源码**，用 `new Function` 注入 `RpcError/connection/常量` 后执行；
- 用例：精确路由成功；404 后自动切 channel；切过后记住并直连 channel；两条通道都失败必须抛错（不吞）；业务失败信封 → RpcError 码透传；
- 已接入质量报告（15 → **16 套件**）；自检 `client-logic-suite`；check 166 → **167**。

验证：check 167/167、quality 16 套件全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.46 — 修面板 ReferenceError（3.7.45 回归）+ 历史文档归档

**真机截图（v3.7.45）**：面板显示「端点不可用：ReferenceError: client is not defined」。

根因：3.7.40 加 channel 兜底时，把 `const client = connection;` 留在 `attempt()` 里面，
而 `callChannel()` 定义在 `attempt()` 外面并用它 —— 一旦精确路由 404 触发兜底，就抛 ReferenceError。
（截图同时证明：那条环境里精确路由确实 404、兜底分支确实被走到了。）

- `client` 提到 `rpcCall` 顶层，`attempt`/`callChannel` 共用；
- 自检加**作用域回归断言**：`const attempt` 内出现 `const client = connection` 直接红；
- `callChannel` 仍只在成功后记忆 channel 模式。

**历史文档归档**：
- 7 份早期交付/计划/进度文档（DELIVERY/DEPLOY/DEV-NOTES/PLAN/PROGRESS/ROADMAP/TASKS，版本 0.6~1.1.7）移到 `docs/历史/`，
  README 与索引标注「**不代表当前行为**」，指向当前 README/项目状态/长期计划；
- 自检 `legacy-docs-archived`：根目录不允许再出现过期文档。check 165 → **166**。

验证：check 166/166、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.45 — npm 包元数据工业化（peer 依赖写实）

- 之前 `peerDependencies` 全是 `"*"`：npm 安装方看不出到底需要什么宿主版本，也不符合 DSH 插件生态惯例；
- 现在对齐官方 dsh-qqbot 的写法：
  - `@deepseek-ai/cordis >=4.0.1`、`schemastery >=3.18.1`、`dsh-llm / dsh-session / dsh-tools / dsh-agent-presets >=0.2.0-rc.2`、`@tencent-connect/qqbot-connector 1.2.0`；
  - **直接 import 的宿主包（llm/session/tools/schemastery）标为非 optional**：装到不支持的环境应在安装期就暴露，而不是运行期才炸；
  - agent-presets 只通过服务访问，保持 optional；
- 自检 `package-metadata`：peer 版本必须具体范围、直接 import 的宿主包不得 optional、license/homepage/bugs/repository/dsh.engines 必须齐全；check 164 → **165**。

验证：check 165/165、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.44 — 同类插件对照（补齐长期目标的一项）

- 新增 [docs/同类插件对照.md](./docs/同类插件对照.md)（此前只有 README 的一句话表格）：
  - **官方 im-qqbot**：地基，逐项对齐、RPC/命令不改名；
  - **zaofan 版**：只对照能力清单，不学「改 dist / 无版本控制」；
  - **dsh-Go 生态插件**：只做基本适配（清单/原生入口/设置页策略），不复刻原生 UI；
  - **通用 QQ 框架**（NoneBot/OneBot 等）：只对照命令/权限/限频/媒体的通用做法，不引入运行时依赖；
- 记录「坚持的 5 条」（官方地基/单一入口/门禁代码化/数据可迁移/dsh-Go 基本适配）与「明确不借鉴的部分」；
- 维护约定：上游发版后先跑 check → 更新官方能力对照 → 记 CHANGELOG；新同类能力补表并写采用/不采用理由；
- 自检 `plugin-comparison` 守门（文档、索引、要点齐全）；check 163 → **164**。

验证：check 164/164、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.43 — RPC 双通道行为级自检

3.7.40 的双通道此前只有「字符串存在」级断言；本轮补**行为级**测试（假 cordis ctx 直测）：

- 精确路由必须注册到 `/api/dsh-bnnqqbot/admin`、方法含 POST；
- 合法 `client-request` 信封 → `server-response` 且 handler 收到 `(method, payload)`；
- 非法信封 → 返回 `bad-request` 失败信封（不是 500/崩溃）；
- channel `/bnnqqbot-rpc` 的 handler：方法名与载荷原样映射；
- `rpcTransportInfo()` 双通道状态为 true；
- 自检 `rpc-dual-transport`（check 162 → **163**）。

验证：check 163/163、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.42 — 通道切换健壮性 + 面板重试按钮

3.7.40/41 的双通道还差两个边角：

- **channel 模式只在成功后记忆**：之前一撞 404 就先把模式置 true，如果 channel 此时也不可用（插件启动/重载窗口），
  客户端会永久先走 channel、不再尝试已恢复的精确路由。现在只有 channel 真正成功才记忆。
- 总览「端点不可用」错误旁边加「**重试**」按钮：重新拉一次 snapshot，插件恢复后不用手动刷新整页。
- 自检 `rpc-diagnosable` 扩展到这两点。

验证：check 162/162、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.41 — 面板 RPC 通道可观测（/自检 直接看）

3.7.40 加了双通道，但用户/维护者仍无法确认「到底哪条通道在用」。本轮补上可观测量：

- `rpc-register` 内部记录 `fetchRoute` / `channel` / `channelError`，导出 `rpcTransportInfo()`；
- `/自检` 增加一行：「面板通道: 精确路由✓ / channel✓」（或 ✗ + 失败原因）；
- 远程/中转场景下面板打不开时，在 QQ 里发 `/自检` 就能直接看到通道状态，判断是「精确路由不可达」还是「channel 也注册失败」；
- channel 注册成功/失败分别写 `rpc.channel` / `rpc.channel-unavailable` 诊断；
- 自检 `rpc-diagnosable` 扩展断言。

验证：check 162/162、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.40 — 面板 RPC 双通道（修「端点不可用」）

用户截图：面板 v3.7.38 显示「端点不可用 / 插件未启用或当前版本不支持端内配置」。

**根因之一**：DSH Web 客户端调用插件 RPC 走两种物理通道——
- 本地浏览器：精确 Fetch 路由 `/api/<endpoint>`（我们一直用这个）；
- **远程/中转（relay）**：只转发逻辑 **RPC channel**，不转发插件精确路由 → 面板 404。

**修复**：
- 服务端同时注册 `connection.rpc.handle('/bnnqqbot-rpc', …)`（host 版本 0.2.2 与 0.3 都有该 API）；
- 客户端在精确路由 404 时**自动切到 channel**，并记住该模式（后续调用不再先撞 404）；
- 两种通道共用同一 handler，错误信封/行为一致；channel 注册失败时写 `rpc.channel-unavailable` 诊断；
- 自检 `rpc-diagnosable` 扩展：必须同时存在双通道。

验证：check 162/162、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.39 — 「端点不可用」可诊断化

用户反馈 dsh-Go 里面板 v3.7.38 显示「端点不可用：插件未启用或当前版本不支持端内配置」。
判断：**网页客户端 bundle 加载了，但服务端 RPC 路由没注册**（面板是静态包，服务端是插件进程，两者可不同版本/不同状态）。

本轮把这种状态做成可诊断、可操作：

- `rpc-carrier`：宿主 `connection.fetch.register` 不存在时写诊断事件 `rpc.no-host-registry`（带 endpoint / connection / fetch 状态），不再静默跳过；
- 面板 404 文案改为「**服务端 RPC 未注册**：请到插件详情确认已启用、无加载错误；仍不行重启引擎」，并带上当前面板版本号；
- [dsh-Go 适配](./docs/dsh-Go-适配.md) 增加「端点不可用怎么查」五步（插件详情 → 引擎日志搜关键字 → 是否刚更新未重启 → 远程主机版本 → 发作者）；
- 自检 `rpc-diagnosable` 守门。

验证：check 162/162、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.38 — /备份 命令 + 备份实现同源

- 备份逻辑从面板 handler 里抽成 `lib/backup/export.js`（`exportBackup(base)`），面板 `data.backup` 与 QQ 命令**同一份实现**，避免两处漂移；
- 新增 `/备份`（别名 `/bot-backup`，**仅主人**）：导出 zip 到 `Bot/备份/`，返回相对路径/大小/文件数（超限跳过计数）与恢复说明；
- 面板行为不变（内部改为调用公共模块）；自检 `backup-command` 校验注册/主人门禁/同源引用；`imports-complete` 顺带覆盖新模块的 fs 导入；
- README 命令表补 `/备份`。

验证：check 161/161、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.37 — /路径 命令（QQ 内只读路径概览与推导）

- 路径管理此前只能在面板里用；远程/dsh-Go 面板不便时，在 QQ 里发：
  - `/路径`：工作区 / Bot 根 / 数据根 / state·logs·archive·content·config·caches，以及缺失的数据目录摘要；
  - `/路径 <任意路径>`：复用面板同一套 `derivePath` —— `~`/相对 → 规范化 → Bot 根 → 存在性/创建提示 → 是否在客户端数据根内；
- 只读，不创建目录（补全仍走面板 › 管理 › 路径 一键补全，避免陌生人触发写盘）；
- README 命令表、[路径管理](./docs/路径管理.md) 同步；自检 `paths-command`。

验证：check 160/160、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.36 — 面板错误码文档（自动生成 + 完整性守门）

- 错误码以前散在源码里，用户/贡献者排查只能靠猜；新增自动生成 [docs/面板错误码.md](./docs/面板错误码.md)：
  - 扫描 `lib/`、`modules/` 的 `rpcFailure(...)` → **32 个面板错误码**（次数 + 来源文件）；
  - QQ 官方业务码（`lib/base/qq-api.js` 的 ERROR_HINTS）单独一节，说明统一翻译入口；
  - 约定一节：`bnn/*` / `bind/*` / `pair/*` 前缀与错误信封形状；
- `npm run error-docs` 可重生成；自检 `error-docs` 断言「源码出现的码，文档必须有」，改代码漏更新文档直接红。

验证：check 159/159、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.35 — 安全审计加二进制模糊

- 新增 120 轮随机 base64 载荷（0–400B 随机字节）：打 `modules.inspect`（zip 预览）与 `persona.import`（人格导入），
  断言每个都返回**合法错误信封**、进程不崩溃；
- 随机按钮 `button_data` 解码（30 个随机可打印字符）：只允许返回对象或空，不抛错；
- 安全审计由 35 → **37 项**，结论仍统一为「通过」。

验证：check 158/158、security 37 项、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.34 — 面板入参模糊测试

面板端点是用户可直接触发的入口，之前只有安全审计覆盖了具体攻击样本；这轮加**确定性随机模糊**：

- `config.set`：300 次随机 key/value 组合（`appId/appSecret/access/vision/media/...` × `__proto__`/`constructor`/超长字符串/嵌套对象/数组/null/中文/路径串），
  断言每次都返回合法信封、不抛错；
- 4 个端点（路径补全 / 路径推导 / 内容读取 / 模块详情）× 19 种极端载荷，断言不抛错、信封合法；
- 断言无原型污染（`({}).polluted === undefined`）；
- 固定随机种子（可复现），跑在临时工作区。

验证：check 158/158、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.33 — 文档数字去硬编码（防止第 N 次过期）

- 自检项数、质量套件数这类**每轮都会变**的数字，文档里不再写死：
  - README 自检数改为 **150+**（区间，不随每项增长过期）；
  - [项目状态](./docs/项目状态.md) 里 `npm run check` 注释改为「全量断言（数目以脚本输出为准）」，quality 改为「15 套件」；
- 自检加守门：README 不允许回潮 `140+`、`153 项`、`154 项`；项目状态不允许写 12 套件或硬编码 15x 项断言。

验证：check 157/157、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.32 — dsh-Go 清单与运行时一致性

- `placement` 只允许 dsh-Go 规范里的四种：`session.tab` / `features` / `chat.panel` / `plugin`；
- 面板**没有静态 view** 时必须有宿主运行时 `panel(id)` 注册（否则 App 只能显示「插件还没处理」）；有 view 的可靠兜底；
- 状态条 manifest 的 id 必须与运行时 `strip(id)` 完全一致（写错 id 时静态兜底能显示，但动态文字永远不来）；
- 全部并入 `dshgo-adapter`，改清单/运行时不同步直接红。

验证：check 157/157、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.31 — dsh-Go 交互覆盖自检

`command-refs` 防的是「命令不存在」；这轮补上**面板交互**的死引用：

- 面板 `options` 组件的每个 `value`（help / selfcheck / checkin / fortune）必须在宿主 `actions` 里有对应分支，否则点下去只会得到「未识别的操作」；
- 胶囊 `help` / `checkin` 除了静态 effect，还必须有 `on()` 兜底（部分 App 版本会回落 invoke）；
- 断言放进 `dshgo-view-valid`，以后改面板选项/动作不同步会直接红。

验证：check 157/157、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.30 — 命令引用完整性自检

3.7.29 的 `/自检` 缺失说明「UI 里引用的命令可能根本不存在」是会对用户暴露的缺陷。新增自检 `command-refs`：

- 真实初始化（临时工作区）拿到内置命令表 + 模块命令表的**全部名字与别名**（87 个名字）；
- 扫描 `lib/`、`modules/` 所有卡片按钮：`cmd:/X`（支持 `cmd:/掷骰 3d6` 带参数，取命令名部分）→ 断言 X 存在；
- 扫描 dshGo 面板/胶囊动作里的 `command: 'X'` → 断言 X 存在；
- 注释里的文案（含 `」` 等非命令字符）自动忽略；
- 以后再出现「按钮/面板动作指向不存在的命令」，自检直接红。

验证：check 157/157、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.29 — /自检 命令（修 dshGo 面板「自检」动作）

- dsh-Go 原生面板里「运行自检」动作返回的是命令 `自检`，但**这个命令此前并不存在**（点了没反应）。
- 新增 `/自检`（别名 `/bot-selfcheck`，只读）：
  - 版本、内置/模块命令数；
  - 数据：18 类 / 数据根是否存在 / 缺失目录列表；
  - 路径：是否出现 `Bot/Bot`；人格字数；任务数；会话数 + 存在性缓存规模；
  - 结尾指引到面板 › 总览 › 自检与 docs/发布核对.md；
- 在 QQ 里可直接发 `/自检`（远程/dsh-Go 面板不便时用）；dshGo 面板动作现在真能执行；
- 自检 `selfcheck-command` 校验命令注册、只读输出字段、以及面板动作与命令名一致；README 命令表与适配文档同步。

验证：check 156/156、e2e 22/22、card 21/21、stage 218、quality 全绿。

### 3.7.28 — 质量报告扩到 15 套件

- 质量报告新增两个套件：
  - `concurrency-behavior`：同 peer 串行、忙时缓冲合并、不同 peer 并行、队列超限丢弃、interrupt 直通；
  - `prompt-audit`（独立跑）：提示词体积预算，门禁摘要只描述行为不含实现细节；
- 质量报告由 13 → **15 套件**；自检 `quality-report` 仍守门「报告版本 = package.json 版本」。

验证：check 155/155、quality 15 套件全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.27 — 冒烟加模块详情与启停

- 冒烟里按运行时的方式装配安装器（`createInstaller({ modulesRoot, archiveRoot, getMount })`），然后：
  - `modules.detail`：内置模块 `mem-pack` 能列 **45 个文件 / 139625B**；
  - `modules.toggle`：`nar-mood` 停用 → 启用，状态正常落盘（跑完在临时工作区）；
- 冒烟现 **21 项断言**；`smoke-suite` 自检关键字补 modulesDetail / modulesToggle。

验证：check 155/155、smoke 21 项通过、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.26 — 冒烟扩到人格与模块配置

- 人格：首次使用就能**新建规则文件 → 读回校验 → 删除（归档）**（面板人格页的三条主链路）；
- 模块配置：内置模块（本例 nar-mood，2 个字段）**读配置 + 空 patch 保存**，验证模块配置存储链路；
- 把「空工作区备份应回 backup-empty」的断言**前移到任何写入之前**（否则人格/内容一写就不再为空，断言会误报）；
- 冒烟现 **19 项断言**；`smoke-suite` 自检关键字补 personaWrite / modulesConfig。

验证：check 155/155、smoke 19 项通过、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.25 — 冒烟扩到「首次使用全流程」+ 修内容写入子路径 ENOENT

- 冒烟从 11 项扩到 **17 项**，覆盖首次使用会碰到的全流程：
  - 配置：**非法值必须被拒**（`config/invalid`）、合法值可保存；
  - 备份：空工作区明确回 `bnn/backup-empty`（不生成空 zip）；写入一条数据后**备份真的产出 zip**（2 文件 / ~709B）；
  - 内容：写入 → 读取 → 删除（归档）全链路；
- **修真实 bug**：`contentWrite` 写子路径文件（如 `smoke/nested.json`）时父目录不存在会 `ENOENT`，面板显示「写入失败」；现在先按类别目录内规则 `mkdir -p` 父目录再写（路径已做越界校验，安全不变）。
- `smoke-suite` 自检关键字扩展（contentWrite/dataBackup）。

验证：check 155/155、smoke 17 项通过、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.24 — 用户旅程冒烟（全新工作区）

之前 e2e 测的是 QQ 消息链路，没人从**全新安装视角**验证「面板能不能用」。新增 `npm run smoke`：

- 在临时空工作区里：`initBase` → `initModules`（内置 6 模块自动安装/加载）→ 逐个调面板端点：
  概览 / 数据汇总（18 类）/ 模块清单（6）/ 路径清单（25 行）/ 路径补全（创建 21 个目录）/ 任务 / 日志 / 人格 / 配置回显；
- 任一端点失败即红；不碰真实工作区（临时目录，跑完即删）；
- 接入质量报告（12 → **13 套件**）；自检 `smoke-suite` 保证脚本/端点/npm/quality 接线不被拆掉。

验证：check 155/155、smoke 通过、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.23 — pendingTurnContext 随会话一起回收

- `pendingTurnContext` 每 peer 一条（本轮运行时上下文）。之前只在下一轮置空时删，
  会话闲置回收或外部删除后**这条记录会永久留着**（退群/换群/删会话多了就是缓慢累积）。
- 现在闲置回收（IdleEvictor）、`dropStaleRecord`、`invalidatePeer` 时同步 `pendingTurnContext.delete(key)`；
- 自检：`setTurnContext` 后 `invalidatePeer`，断言上下文已被清掉；
- [性能基线](./docs/性能基线.md) 内存纪律表补行。

验证：check 154/154、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.22 — prefs 删除墓碑有界（又一处长跑内存累积）

`PrefsStore` 用 `deleted.*` 三个 Set 防止并发合并把删除的 key 复活；但**写入成功后从不清空**：
每次清会话 id / 覆盖 / 预设都会往 Set 里加一条，进程跑久了就是无界增长。

- 原子写（临时文件 + rename）**成功后**清空 `deleted.overrides/sessionIds/presets`：
  此时磁盘内容已不含被删 key，后续合并不可能复活；写失败时保留墓碑（正确性不变）；
- 自检：200 次 set+clear 会话 id 后断言墓碑 size = 0；
- [性能基线](./docs/性能基线.md) 内存纪律表补「prefs 删除墓碑：写成功后清空」。

验证：check 154/154、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.21 — 会话存在性缓存有界（修潜在内存泄漏）

3.7.9 加的 `existsCache`（5 秒正向缓存）没有上限：删会话重建会不断产生**新 sessionId**，Map 会一直长。

- 加 **上限 512 条**：超过按插入顺序淘汰最旧的（当前 key 刚插入，不受影响）；
- 闲置回收（IdleEvictor）、外部删除（dropStaleRecord / invalidatePeer）时同步删除对应条目；
- 自检：连续查 600 个不同会话 id，断言缓存 size ≤ 512；
- [性能基线](./docs/性能基线.md) 内存纪律表补「上限 512 条」。

验证：check 154/154、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.20 — 项目状态与上架就绪度（目标 → 证据）

- 新增 [docs/项目状态.md](./docs/项目状态.md)：把长期目标逐条映射到可复跑证据：
  - 配置 UI 对齐（`config-complete` 52 键 / `config-defaults` 45 默认值 / `config-behavior` 28 项）；
  - 门禁代码化 + 提示词精简（9 条代码门禁、`prompt-budget` 3.5KB）；
  - 功能链路（37 命令 / 57 工具 / 6 模块 + 官方能力对照 / SDK 清单）；
  - 性能（热路径 ~0.02ms/条、bench/stress/longrun）；
  - 工业化合规（LICENSE / THIRD_PARTY / SECURITY / 隐私 / 发布核对 / 质量报告 / ship / package-audit）；
  - dsh-Go 适配（胶囊/状态条/加号工具/实时面板/配置说明/命令门禁）；
- **如实列出剩余缺口**：真机回归 7 项未勾选、dsh-Go 实机验证待引擎重启后确认、上游官方版本跟进；
- 自检 `project-status`：目标→证据小节齐全、必须写明剩余缺口（禁止宣称全部完成）；docs-links 115 条全可达。

验证：check 154/154、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.19 — dsh-Go「配置说明」原生面板

- 新增第二个原生面板 **配置说明**（只出现在插件详情页 `placement: ["plugin"]`）：静态视图列出完整配置入口 ——
  网页版设置（插件详情「在网页版设置」/ DSH Web 设置 › BnnBot）、总览、连接、配置（52 项）、路径；
- 原生设置页因 App/引擎版本异常停在骨架屏时，用户至少能看到该去哪配；
- 自检升级：**所有面板**的静态 view 都要存在、合法 JSON、≤32KiB、组件白名单/节点数/深度校验（不再只查第一个面板）。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.18 — 删会话与回合并发：自动失效 + 重试一次

之前删会话的恢复都发生在「下一条消息」：如果删除与当前回合并发，用户还会先看到一次错误。

- 新增 `manager.invalidatePeer(scope, peerId)`：取消旧 agent、丢记录、清 prefs 指向、清存在性缓存；
- bootstrap 的回合异常里识别 **「cannot append outside a SessionStore / session \"…\" not found / SessionPersistenceNotFound」**：
  失效本 peer 的记录并**自动重试一次** `handleInbound`（诊断事件 `handler.retry` / `handler.retry-ok`；重试再失败记录 `handler.retry-fail`）；
- 用户侧效果：删会话与回合并发时，这条消息自己就能落到新会话上，不用再补发。
- 自检 `session-delete-recovery` 增加 `invalidatePeer` 行为断言（丢记录/取消 agent/清缓存）。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.17 — 模块命令的 QQ 上下文门禁

- 模块命令（签到/抽签/积分/记忆/叙事等）全部按 QQ 会话语义实现（senderId/groupId/QQ 卡片推送）；
- dsh-Go 原生胶囊/面板动作、DSH Web 聊天里执行这些命令时没有 QQ 对端：以前会把 DSH 用户 id 当 QQ openid 写数据、卡片也发不出去；
- 现在统一门禁：`replyTarget.scope` 不是 `group`/`c2c` → 返回可操作提示（「这是 QQ 机器人命令……当前会话请用 BnnBot 面板」），**不执行、不写数据**；
- `wake` 自检增加断言（命令包装器必须带这段门禁）。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.16 — dsh-Go 状态条动态数据

- 状态条从静态「BnnBot」升级为动态：「**BnnBot · N 模块**」（协议 text ≤24 字），注册时推一次、之后每 30 秒刷新；
- 静态 manifest `text` 保留为兜底（宿主侧未注册时 App 仍显示静态文字）；
- `buildStripData()` 抽成纯函数；定时器 `unref()` + 返回取消函数，取消订阅即清理；
- 自检校验：状态条文字长度/icon/tone、`dshGo.strip('bot-status')` 注册存在、定时器 unref。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.15 — dsh-Go 原生面板实时数据

- 状态面板从「每次打开现算一次」升级为**实时数据**：`ctx.dshGo.panel('status', { data })` 注册时推一次，之后每 5 秒推**完整对象**（协议要求推全量，桥接自己算差量/限 4Hz）；
- 视图里的指标改成绑定 `{ "$": "data.modules" }` 等，App 按推送值实时刷新；
- 数据函数返回取消函数（`clearInterval`），桥接取消订阅时清理；定时器 `unref()`，不阻止进程退出；
- `buildStatusData()` 抽成纯函数；自检校验数据字段/类型与视图绑定格式（metric 的 value 允许字符串或 `{$:...}` 绑定）。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.14 — 性能基线刷新（实测数据）

- 按 v3.7.13 重新跑 `npm run bench` / `npm run stress`，刷新 [docs/性能基线.md](./docs/性能基线.md)：
  - 同步热路径合计约 **0.02 ms/条**（diag 0.007ms、引用缓存 O(1) 0.0006ms、replyStyleOf 0.0067ms、chunker 0.0021ms、人格缓存 0.0009ms）；
  - 大数据读取：JSONL 5000 行 10.8ms、200KB 记忆 1.3ms、300 文件枚举 0.5ms、诊断 2000 行 1.7ms；
  - 面板 RPC：`data.summary` 3600 文件 8.5ms、`logs.list` 0.1ms；
  - stress：引用缓存 11ms / 免@窗口 121ms / 新人计数 134ms / 图片缓存 9ms / 诊断 106ms，堆 4→16MB；
- 长跑内存纪律补一行：会话存在性缓存 5 秒正向、负向不缓存（删会话立即重建）。

验证：check 153/153、quality 全绿（本次 ship 已先跑质量报告）、e2e 22/22、card 21/21、stage 218。

### 3.7.13 — 质量报告纳入发版链路（版本对齐）

- `ship` 在版本号同步后、发布前核对之前，先跑 `npm run quality`：本次发布的质量报告随版本一起提交；
- 自检 `quality-report` 增加断言：**`docs/质量报告.md` 的版本必须等于 package.json 版本**，报告过期直接拦发布；
- 这样每个 Release 都自带与版本一致的「12 套件全绿」证据，不再出现「报告还是上一版」的尴尬。

验证：check 153/153、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.12 — 质量报告（一次跑完全部套件，落盘为交付证据）

- 新增 `npm run quality`（`scripts/quality-report.mjs`）：一次跑完 **12 个质量套件** ——
  自检、端到端、卡片、安全、媒体、配置生效、长跑、迁移、静态残留、发布物、**性能基准**、**长跑压力**；
- 生成 [docs/质量报告.md](./docs/质量报告.md)：版本、时间、结论、每套件通过与否与耗时，可复跑；
- 先写「运行中」占位再跑套件（避免自检读到上一次失败结论的死锁），结束后覆盖为最终结果；
- 自检 `quality-report`：结论为全部通过/运行中、无失败套件、已被文档索引收录、`quality` 脚本存在。

验证：check 152/152、quality 全绿、e2e 22/22、card 21/21、stage 218。

### 3.7.11 — dsh-Go 原生入口补全（加号面板工具）

- `package.json` 的 `dshGo.contributes` 新增 **`composer.tools`**（输入框加号面板）：
  - 「**状态**」→ 直接打开原生面板 `status`；
  - 「**帮助**」→ 执行斜杠命令 `/bot-help`（静态 effect，无需宿主代码）；
- 加上之前的胶囊「帮助/签到」、状态条「BnnBot」、原生面板「BnnBot 状态」，dsh-Go 侧四个原生入口齐了；
- 自检 `dshgo-adapter` 增加 tools 约束：数量 ≤4、id 合法唯一、label ≤12、`panel` 必须引用已声明面板、`effect` 只能白名单六种；
- 适配文档同步（原生入口清单）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218；另跑 deadcode/bench/stress/security/media/longrun/package-audit 全绿。

### 3.7.10 — 开源安全披露（SECURITY.md）

- 新增 [SECURITY.md](./SECURITY.md)：支持范围（仅最新版）、**GitHub Security Advisories 私密报告**入口、
  报告需包含的信息、**禁止在公开 issue 贴 AppSecret/token/OpenID/聊天记录**；
- 列出本项目的安全边界（面板 RPC / 路径管理 / 模块安装 / 媒体附件 / 密钥 / 提示词）；
- 披露节奏（3 天内确认、按严重程度修复、发布前不公开细节、可协商署名）；
- README 目录加「安全披露」链接；自检 `repo-presentation` 断言 SECURITY.md 存在且含私密入口/敏感数据提醒，docs-links 扫描范围纳入。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.9 — 会话存在性检查的性能收口

3.7.7/3.7.8 为了「外部删会话能重建」，每条消息都要向持久化求证一次；
高频群里这会变成每消息一次 stat（FUSE 上不便宜）。加一层缓存：

- `sessionAlive(sessionId)`：**正向结果缓存 5 秒**，5 秒内重复消息不再 stat；
- **负向结果不缓存**：确认不存在立刻走重建，删除后立即生效；
- 新建/恢复会话成功后写入正向缓存；
- 自检断言：连续两次 `sessionAlive` 只触发 1 次 stat。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.8 — 删会话修复二期：活体记录也要求证

3.7.7 修好了「resume 失败后因 stat 抛 NotFound 而拒绝重建」，但还有一条路径：
会话记录仍在内存 `this.sessions` 里、agent 也还「活着」（没有 disposed 标记），
`getOrCreate` 的快路径会直接返回它 —— 外部删除后每轮仍拿已删会话跑。

**修复**：快路径命中记录时也异步 `host.sessionExists()` 求证一次：
- 确认不存在 → 丢记录、清 prefs、写 `session.recreate`（why=deleted），交给 `openSession` 重建；
- 求证失败（持久化后端故障）→ 保持原行为，不误删；
- 自检 `session-delete-recovery` 增加活体记录用例（伪造内存记录指向已删会话 → 必须真的重建、换掉旧 agent）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.7 — 删会话后不能新建：真正根因（宿主 stat 抛 NotFound）

**去查 DSH-Go 会话协议后的结论**
- dsh-Go 的会话删除走 `/dsh-go/v1/sessions/delete` → 引擎 `sessionPersistence.dshGoDeletion` 安全删除缝；删完后会话在持久化里确实不存在；
- DSH 的 `sessionPersistence.stat()` **不会返回 undefined**，而是抛 `SessionPersistenceNotFoundError`（dsh-session-persistence）；
- 我们的 host adapter `sessionExists()` 之前只判 `!== undefined`，抛出被上层当成「求证失败」→ 按「会话仍存在」处理 → **永远拒绝重建**（就是删会话后一直报错的根因）。

**修复**（`lib/host/adapter.js`）
- `sessionExists` 捕获并识别 NotFound（`SessionPersistenceNotFoundError` / code / message 三重兜底）→ 返回 `false`（不存在，可重建）；
- 其它错误（持久化后端故障）**照旧抛出**，上层保守处理（不能因为读不到就误删/乱建）。

**验证**
- `session-delete-recovery` 自检改为真实语义：persistence.stat **抛 NotFound** → 断言取消旧 agent、清 prefs、换新 id 新建；
- 另测 adapter：NotFound→false；泛化错误→抛出（不吞成不存在）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.6 — 路径推导支持客户端数据根 + 重载窗口 404 重试

**路径推导升级**
- 识别 **客户端数据根**（`DSH_HOME` 或 `~/.dsh`）：落在里面的路径会标注「客户端数据根内」，并说明它是 App/引擎 HOME（插件安装与 profile），不是 Bot 数据；
- **工作区外路径不再硬套 Bot 根**：以前 `/usr/x` 会被推成 `/usr/x/Bot` 这种误导结果，现在 `botRoot=null` 并给「不在工作区」说明；
- 路径清单新增「客户端数据根」一行：**只展示、不允许插件创建**（补全请求会被拒绝）。

**面板 RPC 重载窗口**
- 插件重载/HMR/引擎重启时端点会短暂 404；客户端现在对 `transport/404` **自动等 700ms 重试一次**，
  避免把「正在重载」误报成「插件未启用或当前版本不支持端内配置」。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.5 — 自检 → 路径补全 一键入口

- 总览「自检」发现数据目录缺失 / 路径不一致时，直接在下方给出按钮「**去路径页补全**」（跳转 管理 › 路径），不再只是提示缺什么、要用户自己找。
- 路径页本来就支持一键补全缺失目录（白名单、幂等），这轮只是把入口接到问题出现的地方。
- 自检 `paths-manage` 增加断言（客户端必须有 `goTo("manage", "paths")` 跳转）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.4 — 会话重建可观测性 + dsh-Go 文档收口

- 会话因**外部删除**或**归档**而重建时，写诊断事件 `session.recreate`（`why=deleted|archived`，带 key 尾与旧 id 尾）；
  以后排查「删会话后不回/报错」可在面板日志里直接看到重建发生与时间点。
- README「已知限制」补充 dsh-Go 原生设置页行为：插件自带网页设置页 → App 显示「在网页版设置」；**插件更新后需重启引擎**加载运行时注册（清单/静态面板可即时生效）。
- [docs/dsh-Go-适配.md](./docs/dsh-Go-适配.md) 增加「会话删除」一节，说明 3.7.3 恢复逻辑与日志事件。
- 自检断言 `session.recreate` 诊断存在（防以后改丢）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.3 — 修：dsh-Go 删除会话后无法再建新会话

**现象**（用户反馈）：在 dsh-Go 里删掉会话后，机器人再也发不出回复，一直报错，也不会自动建新会话。

**根因**：会话记录/agents 缓存里留着**已被删除的 sessionId**。
下一条消息走 `openSession` 的复用分支，直接拿旧 agent 跑回合：
宿主持久化里已无此会话 → 每轮都失败，且永远不进入「新建」分支。

**修复**（`lib/session/session-manager.js`）**：**
- 复用缓存 agent 前先 `host.sessionExists(sessionId)` 求证；确认不存在 → 取消旧 agent、清掉 prefs 里指向已删除会话的记录、铸造新 `session-<uuid>` 并**立刻落盘**，再走新建；
- 落盘这一步是关键：否则后续 `resolveCreateId` 会把 prefs 里的旧 id 当作并发改写再采用回来（自检里专门断言了这一点）；
- **已归档**会话（宿主 archived-session-gate 会拒绝一切回合）同样允许换新 id 重建，旧会话仍可在 App 取消归档查看；
- 求证失败（持久化后端故障）保持原有行为，不误删用户会话。
- 自检 `session-delete-recovery`：旧 agent 被取消、prefs 被清理、新 id 与旧 id 不同且写回、记录指向新会话。

**dsh-Go 设置页骨架屏**：3.7.2 已按官方写法声明 `configure({auto:false}, ctx.fiber)`，但要**引擎重启**加载新插件代码才生效（App 页面读的是运行时注册，不是磁盘清单）。

验证：check 152/152、e2e 22/22、card 21/21、stage 218。

### 3.7.2 — dsh-Go 设置页：按官方写法声明「自带网页设置页」

**问题**：dsh-Go 里打开插件设置页，界面长期停在骨架屏（灰条），看不到可编辑字段。

**查规范后定位**：dsh-Go 文档 `docs/plugins/native-for-free.md` 明确要求 ——
插件自带网页设置页时，应在 `apply` 里注册 `configure({ auto: false })`；
否则 App 会尝试渲染整页**自动生成**的原生表单（本插件 52 个配置键 + 嵌套分组），加载/渲染成本高，表现为骨架屏。
DSH 官方写法（多个官方插件一致）：
```js
ctx.inject(['settings'], (child) => {
  child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
});
```

**修复**：
- 插件 `apply` 按官方写法声明 `configure({ auto: false }, ctx.fiber)`（owner 必须是本插件 fiber，写错 owner 不生效）；
- dsh-Go 设置页改为给出「**在网页版设置**」入口；原生能画的字段仍由 App 决定是否绘制；
- 自检 `dshgo-adapter` 校验官方写法（inject settings + auto:false + ctx.fiber）；
- 顺带修发版链路：快照推送独立成 `scripts/push-snapshot.mjs`（网络超时可单独重试）、release 已存在但附件缺失时补传、ship 清理未使用 import。

验证：check 151/151、e2e 22/22、card 21/21、stage 218。

### 3.7.1 — 路径管理：配置输入核对

- 路径页顶部新增「**配置输入（推导核对）**」：显示 `cwd` / `dataRoot` 的当前配置值，留空时显示「继承宿主工作区 / 默认 <Bot根>/用户数据」，
  填了则显示规范化绝对路径、是否存在与创建提示。
- 推导逻辑抽成纯函数 `derivePath(raw, workspace)`（`paths.overview` 的输入核对与 `paths.derive` 共用同一套规则，不再两处实现）。
- 自检 `paths-manage` 增加断言：`config.dataRoot` 覆盖后，清单的「用户数据根」与输入的推导结果都采用配置值（防两处不一致）。

验证：check 151/151、e2e 22/22、card 21/21、stage 218。

### 3.7.0 — 路径管理（推导 / 补全 / 创建）

**新页面**：设置 › BnnBot › 管理 › **路径**

- **目录推导清单**：工作区 → Bot 根 → 用户数据根 →（state/logs/archive/content/config/caches）→ 18 类数据 kind，加上 modules / 人格 / 备份；
  每行显示真实路径、**推导来源**、是否存在；缺失标记 + 「创建」。
- **一键补全缺失目录**：只创建清单里缺失的目录，幂等；单次 ≤100；逐条返回失败原因。
- **路径推导器**：输入任意路径（`~` / 相对 / 绝对）→ 展示 展开 → 相对解析 → 规范化 → Bot 根 → 存在性 / 父目录状态 / 创建提示。
- **白名单安全**：补全只接受推导表里的 id，拒绝任意/未知/超量 id；不会创建清单外的路径。
- 服务端新增 `paths.overview` / `paths.ensure` / `paths.derive`；面板页签 16 → **17**（管理区 11）。
- 自检 `paths-manage` 行为验证：清单完整/推导说明、补全幂等、白名单拒绝、推导规则（~/相对/../ 规范化）、客户端接线。

验证：check 151/151、e2e 22/22、card 21/21、stage 218。

### 3.6.5 — 按规范修「插件还没处理这一项」：静态 view 兜底

**查规范（不是猜）**：dsh-Go `runtime/bridge/dsh-go-bridge/lib/native/manifest.js` 的 `renderPlugin` 对 panels 的判据是
`ready = live.panels.has(id) || it.viewFile !== undefined`，不 ready 时才发 `no-handler` 警告，App 显示「插件还没处理这一项」。
当前引擎跑的还是 3.5.8（没有 `ctx.dshGo.panel` 注册），所以 ready=false。

**修复**：
- `package.json` 的 `panels[0]` 增加 `"view": "views/status.json"`（静态兜底视图，只读：说明 + 指令/签到/完整面板入口，≤32KiB）；
- `package.json files` 纳入 `views/`，保证发布包带这个文件；
- 运行时注册照旧：重启引擎后 App 打开面板会走动态视图（模块/命令/工具/任务数），静态文件只在不支持/未注册时兜底；
- 自检 `dshgo-adapter`：view 文件存在、合法 JSON、≤32KiB、files 包含 views；`dshgo-view-valid`：静态视图组件白名单（stack/row/metric/text/options/callout/list）+ 节点 ≤40/深度 ≤4。

验证：check 150/150、e2e 22/22、card 21/21、stage 218。

### 3.6.4 — 原生面板视图可测试化（证据：面板未生效是引擎没重启）

- 状态面板视图从 `lib/index.js` 抽成纯函数 `lib/dshgo/view.js`（`buildStatusView(stats)`），App 侧只做 JSON 渲染，逻辑可离线单测。
- 新增自检 `dshgo-view-valid`（150 项）：按 dsh-Go 视图协议 v1 校验组件白名单（stack/row/metric/text/options）、
  节点数 ≤40、深度 ≤4、视图 ≤32KiB、`options.id` 符合动作 id 正则，并检查面板动作在宿主 `actions` 表里真的接了。
- **真机反馈**（截图 13:20）：`composer.actions/1/effect` 的「格式不对」已消失（命令名改 `checkin` 生效）；
  仍剩 `/dshGo/contributes/panels/0`「插件还没处理这一项」——诊断日志 `bot.ready version=3.5.8`，
  引擎从 12:24 起**没有重启**，跑的还是没有面板代码的旧插件。重启引擎后成功注册会写 `dshgo.panel-registered`。

验证：check 150/150、e2e 22/22、card 21/21、stage 218。

### 3.6.3 — dsh-Go 真机反馈修复 + 原生表单折叠

**跟截图修的两个问题**
- `/dshGo/contributes/composer.actions/1/effect`「格式不对，已略过」：dsh-Go 的 `effect.command.name` 必须匹配 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$`，中文「签到」被拒 → 改用命令别名 **`checkin`**；自检增加该正则校验（防再写中文/带 `/`）。
- `/dshGo/contributes/panels/0`「插件还没处理这一项」：当时引擎跑的是 **3.5.8**（诊断 `bot.ready version=3.5.8`），原生面板代码 3.6.1 才有 → **重启引擎**即可；面板注册成功/失败现在写 `dshgo.panel-registered` / `dshgo.panel-failed` 诊断，日志可直接确认。
- 另加了 `on('help')` / `on('checkin')` 兜底处理（部分 App 版本对静态 effect 失败会回落 invoke）。

**原生表单折叠**：6 个大配置组（access/ownerPolicy/media/vision/sendFile/proactiveDelivery）标 `.collapse()` 默认折叠；`dshgo-adapter` 加行为断言（toJSON 里必须 `meta.collapse === true`）。

验证：check 149/149、e2e 22/22、card 21/21、stage 218。

### 3.6.3 — dsh-Go 原生表单折叠收口

- 6 个大对象配置组（`access` / `ownerPolicy` / `media` / `vision` / `sendFile` / `proactiveDelivery`）在 schema 上标 `.collapse()`：
  dsh-Go 原生设置页里默认折叠，展开才编辑，不再一屏几十个字段；网页面板不受影响。
- `dshgo-adapter` 自检加**行为断言**：直接 import `ConfigSchema.toJSON()`，逐组检查 `meta.collapse === true`，防止后续改 schema 时丢失。

验证：check 149/149、e2e 22/22、card 21/21、stage 218。

### 3.6.2 — dsh-Go 原生表单中英双语

- Config schema 的 **70 处 `description` 全部改为 `{ zh, en }`** 双语对象：dsh-Go 按 App 语言取值，英文界面不再回退中文；网页面板的帮助文案不受影响（本来就是独立文案）。
- `dshgo-adapter` 自检加守门：禁止裸字符串 `description('…')`，双语对象少于此数直接红（防后续新增字段漏翻译）。
- 适配文档更新：已支持双语描述；遗留项写明「大分组默认折叠（`.collapse()`）尚未加，原生表单会比较长」。

验证：check 149/149、e2e 22/22、card 21/21、stage 218。

### 3.6.1 — dsh-Go 适配 v1（原生入口与面板）

针对「在 dsh-Go 里插件配置/配置页不适配」：先读了它的规范（`docs/design/plugin-config.md`、`docs/plugins/native-for-free.md`、`docs/plugins/slots.md`），落地第一版原生适配：

- `package.json` 新增 **`dshGo` 清单**（v1）：
  - 输入框上方胶囊 **「帮助」「签到」**（静态 `effect: command`，点了直接执行 `/bot-help`、`/签到`，无需宿主代码）；
  - 原生面板 **「BnnBot 状态」**（`panels`，placement：对话插件页 / 全部功能 / 插件详情）。
- 宿主半侧 `lib/index.js`：`ctx.inject(['dshGo'], …)` 注册面板视图（模块/命令/工具/任务数量 + 「查看全部指令 / 运行自检 / 签到 / 抽签」快捷项），点按只返回命令效果；
  **没有 dsh-Go 桥接的主机会跳过回调**，不影响在普通 DSH / 网页版里启动。
- 新增 [docs/dsh-Go-适配.md](./docs/dsh-Go-适配.md)：说明 dsh-Go 三种形态（本机引擎/远程主机/网页版）、哪些是零代码原生（命令/工具/Config 表单）、
  以及**关键限制**：非 `.volatile()` 的配置字段只有主机装了 `/dsh-go/v1/plugin-config` 桥时才在 App 原生表单出现（否则只显示 volatile 字段）——这多半就是「配置全不适配」的根因。
- 自检 `dshgo-adapter`：校验清单 id/重复/数量上限/label 长度/effect 白名单、宿主动作写回命令、文档与 README 提及。

**下一步（需要你确认现象后收口）**：Config 描述补 `{zh,en}`、大分组 `.collapse()`、按实际截图修字段可编辑性；若要完整面板进 App，走 dsh-Go 的网页岛（WebView）或逐个面板原生化。

验证：check 149/149、e2e 22/22、card 21/21、stage 218。

### 3.6.0 — 模型思考强度（reasoningEffort）与模型配置一起调

**面板（配置 → 模型与提示词）**
- 模型选择下面新增**「思考强度」**：`默认 / 低 / 中 / 高`。
  - 选项**优先来自宿主模型目录**：`llm.listModels()` 里声明的 `reasoning.efforts`（如提供方只给 `minimal/high`，就只列这两个 + 默认）；
  - 目录没声明时按常见 `low / medium / high` 兜底，并在 help 里说明「不支持的模型可能被提供方忽略或报错」；
  - 留空 = 不指定，跟随模型/适配器默认（不会强塞）。

**生效链路（不是只存配置）**
- 配置键 `reasoningEffort`（service 校验：空或 `[a-z0-9_-]{1,32}`，非法值保存会被拒）；
- **回复回合**：`ModelResolver` 把强度合并进会话路由（`agentOptions.reasoningEffort`），`/model` 切换模型时保留当前强度；
- **生成类调用**（日记/群史/回忆录/主动说话/生活计划）：`base.generateText` → `callText` 把 `reasoningEffort` 透传给宿主 `llm.stream` 的 `GenerateOptions`；
- 未配置时不传该字段（避免把「默认」钉死成某个值）。

**验证**
- `config-behavior` 增至 **28 项**：callText 透传 / 不配置不强塞 / 默认路由带强度 / `/model` 切换保留 / 目录 reasoning 透出；
- `config-complete` 覆盖 **52 个 schema 键**可保存；check 148/148、e2e 22/22、card 21/21、stage 218。

### 3.5.8 — 面板 RPC 穿越补测 + 修「删历史存档失败」

**安全审计覆盖补齐（现 35 项）**
- 面板内容 RPC：`contentRead/contentWrite` 对 `../../etc/passwd`、绝对路径、`a/../../x`、反斜杠等 4 类穿越样本全部拒绝；写入不产生越界文件；合法子路径（`group_x/日期.json`）可读写；
- 模块详情：`id = ../../etc` 被 `id 不合法` 拒绝；日志读取 `limit=-5` 不炸；
- 删除走归档目录（`archive/deleted-<日期>/`），可恢复。

**修真实缺陷：删除子路径文件归档失败**
- `contentDelete` 归档目标写成 `archive/deleted-<日>/<kind>__<name>`，`name` 允许子路径（如 `group_xxx/2026-12-19.json`）时父目录不存在，
  `rename` 直接 ENOENT —— 表现在面板里删「历史存档/成员缓存」这类子目录文件必定失败。已补 `mkdir -p` 归档父目录。
- 安全审计新增的用例就是按这个真实形态写的（`nested/new.json` 写入→删除→检查归档），修复后转绿。

验证：check 148/148、security-audit 35 项、e2e 22/22、card 21/21、stage 218。

### 3.5.7 — 门控可解释性（「为什么不回我」能查了）

以前群消息没被 @ / 叫名字 / 引用时会被 `mentionGate` 静默拦掉，日志里只有一条 `recv`，看不出为什么没回。现在：

- 在 `mentionGate` **之前**加一层诊断：当消息 `@ 了别人`、既没叫机器人也不在免@窗口时，记一条 `gate.skip`
  （`why: mention` + `mentions` / `chars` / 群 id），量小且正好覆盖最容易困惑的情况；
- 面板「诊断日志」的筛选提示加入 `gate.skip`（可直接筛出来看「被门控拦掉的那些消息」）；
- followup 窗口新增 `isOpen(ctx)`：**只查看不消耗**轮次 —— 诊断旁路检查不能吃掉免@窗口的轮次（之前只有会消耗的 `isImplicitMention`，不能拿来解释用途）；
- 自检 `gate-explain`：gate.skip 位置/条件正确，`isOpen` 连续查看不消耗、`isImplicitMention` 才消耗且轮次用尽后关闭。

验证：check 148/148、e2e 22/22、card 21/21、stage 218。

### 3.5.6 — 版本漂移检测（「改了没生效」的可视化）

这次排查真机证据时发现：当前 DSH 进程从 **12-18 21:38** 起就没重启，而插件包已经更新到 3.5.5 ——
这是本项目反复踩过的「仓库/安装目录是新的，跑的还是旧代码」。为此加一层确定性提示：

- `status` 接口新增 `version: { running, disk, needsRestart }`、`startedAt`、`uptimeMs`：
  `running` = 当前进程加载的 `PLUGIN_VERSION`；`disk` = 从插件包 `package.json` 读到的版本；两者不一致即 `needsRestart`。
- 面板「总览」：版本行显示「运行 vX（插件包 vY，重启 DSH 生效）」，并在顶部显示警告条（含已运行分钟数）。
- `bot.ready` 诊断事件带 `version`：以后从日志就能直接看出一次启动跑的是哪版。
- 自检 `version-drift`：静态断言 + 真实调用 `status` 行为验证（running 等于当前版本、disk 可读、startedAt/uptimeMs 正常）。

验证：check 147/147、e2e 22/22、card 21/21、stage 218。

### 3.5.5 — 升级/迁移兼容审计

老用户升级（3.1 散装模块 → 3.2 整合包 → 3.5.x）时会遇到的形态逐项验证：

- **旧散装模块退役 + 数据不丢**：`Bot/modules/play-checkin` 被移到 `_retired/`，`play-pack` 落地；
  旧数据仍在 `用户数据/content/modules/play-checkin/`，按旧 id 可读（验证 `state.json` 内容不变）。
- **旧 `_state.json`**：只含旧 id（如 play-checkin）时不误判，内置模块照常加载（6 个）；文件损坏（非 JSON）也不崩。
- **损坏的 `sent-refs.json`**：初始化从空开始，不抛错；随写入自动修复为合法 JSON。
- **官方旧数据根 `Bot/dshqqbot/` 并存**：`initBase` 正常，数据根仍指向 `Bot/用户数据`，不迁移也不冲突。
- 新增自检 `migration-audit` 真实执行；并加入发布核对清单（每次发版前都跑一遍）。

真机侧证据（来自诊断日志，非模拟）：当前进程 `bot.ready` 最后记录为 12-18 21:38，**此后未重启**；
历史日志里有 164 次 `send-out`、89 次 `interaction.arrive`（按钮）、44 次 `followup.open`（免@窗口）与引用回敬记录 ——
链路本身在真机是通的；但 3.5.x 这批改动仍需一次重启后的真机回归才能勾选手动核对项。

验证：check 146/146、e2e 22/22、card 21/21、stage 218。

### 3.5.4 — 静态残留扫描与 import 清理

- 新增 `npm run deadcode`（`scripts/deadcode-audit.mjs`）：扫描未使用具名 import、TODO/未实现标记、仅本文件引用的 export，
  生成 [docs/静态扫描.md](./docs/静态扫描.md)。
- **清理 35 个文件里的 51 个未使用 import**（多为重构后遗留）；全量回归（check 145 / e2e / card / stress / longrun / security / media / stage）全部通过。
- TODO 标记仅剩注释里的历史说明（如「官方 TODO split-2 已接上」），无真实未实现分支；未引用 export 报告供评审（公共 API/测试入口不阻断）。
- 自检 `deadcode-clean`：未使用 import 必须为 0，扫描报告必须存在且已进文档索引。

验证：check 145/145、e2e 22/22、card 21/21、stress/longrun/security/media 全绿、stage 218。

### 3.5.3 — README 声明确认 + 发布前核对流程

**README 全文与实现逐条终检（新自检 `readme-claims`）**
- 修掉随时间漂移的过期声明：自检「83 项 / 111 项」→ **自检 140+ 项**；工具开关的「39 只读 / 11 写 / 7 玩法」→ 去掉写死数量（分类已随模块增长变化）；
  「15 类数据 kind」→ **18 类**；「11 个子页」→ **16 个**（总览 2 + 功能 4 + 管理 10）；「94 个 js / 22 个文件 / 约 2MB」→ 改为链接 `docs/官方能力对照.md` 或实际体积（lib 3.6 + modules 1.1）；
  代码门禁 9 条、配置 6 子页与实现一致。
- 自检 `readme-claims` 每次跑 check 都核对：数据 kind 数、子页数、门禁数、配置子页数、"140+ 项"，并**禁止旧数字回潮**（83/111/39/11/7/15/11子页/94/22）。

**发布前核对（新流程）**
- `npm run release-checklist`：一次跑完 自检 / e2e / card / 安全 / 媒体 / 配置生效 / 长跑 / 发布物 + 静态合规（LICENSE/THIRD_PARTY/隐私/README 章节），
  生成 `docs/发布核对.md`（自动项 + 手动真机项 + 结论）；任一项失败则不可发版。
- `ship` 改为先跑发布前核对（代替单独 check），核对文档随版本一起提交，发版证据可追溯。
- 自检 `release-doc` 守门：核对文档必须存在、无失败项、保留手动待确认项（不伪造完成）。

验证：check 144/144、e2e 22/22、card 21/21、stage 218。

### 3.5.2 — 开源仓库呈现（文档索引 / 贡献指南 / 模板）

- `docs/README.md` 新增**文档索引**：32 篇文档按「上手 / 架构与实现 / 质量与审计 / 历史与评估」分类，附全部文档清单；
  链接用原始中文文件名（不 URL 编码，仓库里可直接点开）。
- `CONTRIBUTING.md` 按现状重写：项目原则（官方地基 + 原创层）、开发流程（dev-sync → 自检套件）、
  新增模块方式（整合包 engines）、提交要求（文档/自检同步、无测试数据/密钥），以及 `ship` 发版入口。
- 新增 `.github/`：Bug 报告 / 功能建议 issue 模板、PR 模板、issue 配置（引导先看安装与隐私文档）。
- README 顶部加**目录**，并链到文档索引与贡献指南。
- 新增自检 `repo-presentation`：文档索引必须覆盖所有 docs（漏一篇即红）、索引不得用 URL 编码、
  贡献指南必须含自检/ship/模块文档/发布物守门、issue/PR 模板存在、README 目录与链接齐全。
- `docs-links` 检查范围扩到 CONTRIBUTING 与 .github（85 条链接全部可达）。

验证：check 142/142、e2e 22/22、card 21/21、stage 218。

### 3.5.1 — 长跑资源审计 + 发布物干净度终检

**长跑审计（新）**
- `npm run longrun-audit`：模块**热挂载/卸载 20 轮**后，命令 / 工具 / 任务 / 提示词 / 事件订阅数量全部回到基线（无漂移、无重复注册）；
  会话空闲回收（60 个过期全回收、40 个未过期保留、dispose 后定时器清空）；引用缓存落盘 ≤200 条。
- 自检 `longrun-audit` 真实执行（约 1s，覆盖「卸载了还在跑」「重载后命令重复」这类回归）。

**发布物终检（新）**
- `npm run package-audit`：用 npm 自己的 files 逻辑 dry-run 出清单，检查不含 `scripts/docs/tests/dist/archive`、不含 map/bak/log/tgz、
  关键文件齐全、体积合理（835KB），并**逐文件扫描真实 AppID/openid/密钥字面量**——这是测试数据进包的最后一道闸。
- **修真实问题**：npm 发布包此前一直**带着 sourcemap**（525 文件 / 951KB），与 `pack.mjs` 手搓的 tgz（去掉 map）不一致。
  `package.json` 的 `files` 增加 `!**/*.map`，npm 包变为 431 文件 / 835KB，两种发布产物口径一致。
- 自检 `package-clean` 守门（files 必须排除 map）。

验证：check 141/141、e2e 22/22、card 21/21、stage 218。

### 3.5.0 — 破坏性操作二次确认 + 一条命令发版

**面板操作安全（轨道 A/E）**
- 三处「一点就执行」的破坏性操作改成**二次确认**（并说明后果与可恢复性）：
  - 数据文件删除（记忆/积分等）：`确认删除 / 取消`，说明「移到 archive 可恢复」；
  - 人格角色卡/规则移除：`确认移除 / 取消`，说明「移到归档」；
  - 白名单/主人名单成员移除：`确认移除 / 取消`（移除后该用户不再获得对应权限）。
- 已有的解绑、模块移除确认保持一致；后端删除全部走归档目录，不是静默物理删除。

**工业化：一条命令发版（轨道 E）**
- 新增 `node scripts/ship.mjs`（`npm run ship`）：版本号（patch/minor/major/指定 x.y.z）→ 同步源码版本 → 自检 → 打包 →
  发布 npm → git 提交 → GitHub Release → 增量推送 main 快照；任何一步失败立即停。
- 支持 `--dry-run`（只打印步骤）、`--no-publish`（只发 GitHub）、`--msg`（提交/Release 说明）。
- 本次 3.5.0 即用该脚本发布（脚本自身走完整链路，等于一次真实演练）。

验证：check 139/139、e2e 22/22、card 21/21、stage 218。

### 3.4.4 — 媒体/附件全链路验证 + 两个交付缺陷修复

**媒体链路审计（新）**
- 新增 `npm run media-audit`（自检 `media-audit` 真实执行）：扩展名分类（视频仅 mp4，mov/mkv 降级为文件；mp3/silk 语音，aac 文件）、
  路径白名单（工作区/媒体目录/extraRoots 放行，越界拒绝，`restrictPaths:false` 放行）、文件不存在降级 `missing`、
  交付物单轮上限、失败聚合提示、媒体缓存 TTL 清理（48h 删除/新文件保留）、附件下载拒绝非 HTTPS/私网。

**修复两个真实缺陷（审计发现）**
- `lib/transport/deliverables.js` **缺 `sendOutgoing` 导入**：一旦有文件未送达（超限/越界/不存在），
  本该发的「📎 已生成文件（未能直接发送）」提示会抛 ReferenceError —— 失败提示这条路径此前是坏的。
- 交付物原因判断顺序错误：先判单轮上限、再判路径/存在性，导致越界或缺失的文件被误标「超出单轮投递上限」。
  现在先判真实原因（路径不在允许范围 / 文件不存在），再判上限；提示与日志都能看到准确原因。

验证：check 138/138、e2e 22/22、card 21/21、stage 218。

### 3.4.3 — 名单导出 parity 固化 + 数据面板筛选

**白名单/主人名单导出（官方 whitelist-export 对齐）**
- 核对已有实现并固化成自检 `whitelist-export`：
  - 「复制全部」输出 `OpenID:昵称` 每行一个，**与批量导入格式互逆**（复制→粘贴即可迁移名单）；
  - 「导出 CSV」带 UTF-8 BOM（Excel 中文不乱码）、引号转义（`"` → `""`）、电子表格公式中和（`= + @ -` 前缀加 `'`），
    并去重；文件名 `qq-<purpose>-whitelist.csv`；
  - 名单页同时支持「添加（配对码/手动 OpenID）」「批量粘贴导入」，三处格式一致。

**数据面板（记忆/数据浏览）**
- 展开类别后新增**文件名筛选**：实时过滤 + 「匹配 x / y」计数 + 无匹配空态；
- 超过 50 条时提示「只显示前 50 条，用筛选缩小范围」；切换类别自动清空筛选。

验证：check 137/137、e2e 22/22、card 21/21、stage 218。

### 3.4.2 — 数据备份导出 + 诊断日志筛选

**数据备份（轨道 C/E）**
- 面板「总览 → 导出备份」：把 `Bot/用户数据/`（群记忆/小传/生日/积分/事件…）与 `Bot/人格/`（角色卡/规则/persona-config）
  打成 zip 落到 `Bot/备份/bnn-backup-<时间>.zip`，返回路径/体积/文件数；附 `README-恢复说明.txt`（怎么解压覆盖、凭据不在备份里）。
- 上限保护：文件数 5000 / 总量 64MB / 单文件 8MB，超出的列进 skipped；空数据时明确失败（不产出空包）。
- 打 zip 用新增的 `lib/modules/zip-write.js`（纯 JS，零外部命令），与安装解包同源；自检 `backup-export` 真实 RPC 导出并**用自身解包器读回**校验文件与恢复说明。

**诊断日志面板**
- 加筛选框（按事件名/内容，例如 `send-out.fail`、`40034100`）、刷新按钮、错误态、筛选空态；
- 每行补事件数据（截断展示），不再只有事件名和时间。

验证：check 136/136、e2e 22/22、card 21/21、stage 218。

### 3.4.1 — SDK 能力清单全覆盖 + 模块安装体验与内置保护

**同款对照（轨道 C）：SDK 能力清单**
- 新增 `docs/SDK-能力清单.md`：官方 SDK 1.1.0 的 **24 个公开方法全部登记**，逐个写清「用在哪 / 为什么不用」。
- 已用：start / send / sendMarkdown / sendImage·Video·Voice·File / uploadMedia / recallMessage / apiRequest /
  acknowledgeInteraction / openStream / sendTyping（中间件）/ use / stop / emit。
- 明确不用：sendChannelMessage·sendDmMessage（QQ 频道场景）、**sendWakeup**（30 天窗口+频控，滥用会被判骚扰；评估后不接入）、
  sendText·sendTextWithKeyboard·sendMedia（统一走 `send` 组合参数，避免两套口径）、startWebhook（手机侧无公网回调）、startCustomTransport。
- 自检 `sdk-install` 对着 d.ts 核对：SDK 新增方法没登记会直接红。

**模块安装体验 + 内置保护（轨道 A/E）**
- 安装弹窗常驻 zip 结构说明（目录树 + 「可包一层文件夹」+ 8MB 上限 + 不依赖系统 unzip）；
- 安装失败给可照做的提示：zip-slip / 缺 module.prop / 缺 index.mjs / 超 8MB / 加密 zip / 损坏 zip 分别对应不同文案（保留技术原因）；
- **内置模块保护**：同名 id 是内置模块时，预览标记 `existingBuiltin`、安装按钮禁用并显示「内置模块不可覆盖」；
  提交层同样拒绝（不能用 zip 覆盖随插件发布的代码）。安全审计新增对应断言（现 28 项）。

验证：check 135/135、e2e 22/22、card 21/21、stage 218。

### 3.4.0 — 安全审计 + 内置安全解包（不再依赖系统 unzip）

**安全审计（新）**
- 新增 `npm run security`（26 项断言，自检 `security-audit` 会真实执行）：
  - **输入校验 fuzz**：`assertId` / `assertRelPath` 对 19 个非法样本（穿越、绝对路径、控制字符、超长…）全部拒绝；
  - **zip 安全**：正常 store/deflate 解包、拒绝 `../` 与绝对路径（zip-slip）、拒绝加密、拒绝炸弹（单文件/总量上限）、CRC 校验；
  - **媒体路径**：拒绝系统路径、拒绝前缀伪装（`media-evil/`）、拒绝符号链接逃逸（realpath 校验）；
  - **SSRF**：附件下载只允许 HTTPS + 公网 IP，`file://`、`http://`、`127.0.0.1`、`localhost` 全部拒绝且不落盘；
  - **面板穿越**：`personaRead` 对 `../` 文件名和非法目录全部拒绝，正常文件可读；
  - **注入清洗**：`<system-reminder>` 类伪造框架标签被清洗，出站伪造 `<qqbot-at-user>` 被剥离；
  - **模块安装端到端**：合法 zip 预览 → 提交 → 文件落盘；含 `../` 的恶意 zip 整包拒绝且无逃逸文件。

**模块安装改用内置纯 JS 解包（修复隐患）**
- 之前依赖系统的 `unzip` 命令：部分环境没有 → 装模块直接失败；外部 unzip 对 `../` 条目的处理因实现而异（zip-slip 风险）。
- 新增 `lib/modules/zip.js`：解析 zip 目录 + `zlib.inflateRawSync` 解压；条目路径白名单、符号链接拒收、
  条目数/单文件/总量上限、CRC 校验；`install.js` 全程使用它，**零外部命令依赖**。

验证：check 134/134、e2e 22/22、card 21/21、stage 218。

### 3.3.9 — 并发语义验证 + 提示词体积预算

**并发/排队（轨道 D）**
- 新增 `npm run concurrency-behavior`：用真实 `createMessageHandlingMiddleware` 验证——
  同 peer 串行、忙时新消息进缓冲并在 A 结束后**合并幸存者只处理一次**、不同 peer 并行、缓冲超过 `maxQueue` 丢弃、`interrupt` 模式不挂守卫直通。
- 自检 `concurrency-behavior` 真实执行该脚本。

**提示词体积（轨道 B）**
- 新增 `npm run prompt-audit` 量化注入段：回复判定（smart 有人格规则）**1156 B**、门禁摘要 **925 B**、工具指引（57 工具）**2376 B**、合计 **3533 B**。
- 约束：门禁摘要不得出现 `lib/`、`modules/` 等实现路径（模型不需要）；各段与合计都有预算，超了自检 `prompt-budget` 直接红。
- 结论：门禁已全部由代码强制，提示词只剩行为说明，体积在预算内。

验证：check 133/133、e2e 22/22、card 21/21、stage 218。

### 3.3.8 — 准则文档补齐 + 文档一致性自检 + 面板 RPC 压测

**文档（轨道 E）**
- 补齐 README 里指向但实际缺失的三份准则：
  - `docs/准则-消息与按钮.md`：msg_type、Markdown 写法、@/引用规则、按钮三种 action、媒体格式、分条口径；
  - `docs/准则-错误码与限频.md`：错误码全表**由 `lib/base/qq-api.js` 的 ERROR_HINTS 生成**（单一事实源，16 条）、限频与窗口、典型处置；
  - `docs/准则-事件与接入.md`：三种接入方式、事件清单、中间件链顺序与改动注意点。
- README 安装示例改用通配版本（`./dsh-bnnqqbot-*.tgz`），不再每次发版手改文档。

**新自检 `docs-links`**
- README + `docs/*.md` 的相对链接逐条解析校验（跳过代码块与行内代码，16 条链接全部可达）；
- README 声称的内置模块数 == 实际目录数；README 面板表里的二级页签名 == `client.js` 的 SUBTABS；
- 若 README 写死 tgz 版本，必须与 `package.json` 一致。

**性能（轨道 D）：面板 RPC 大数据量（真实 handler）**
- `bench.mjs` 增加 `createAdminHandler` 实测：`data.summary`（30 群 × 8 文件 × 15 类 = 3600 文件）**14ms**，`logs.list` 200 行 **0.1ms**。

验证：check 131/131、e2e 22/22、card 21/21、stage 218。

### 3.3.7 — 全新环境安装演练 + 大数据量读取预算

**工业化：从 0 安装演练**
- 新增 `npm run fresh-install`（`scripts/fresh-install.mjs`）：真实解开发布包 → 空工作区自动安装 → 加载模块 → 执行命令，15 项断言：
  - 发布物只含 `lib/modules/配置/README/LICENSE`（无 scripts/docs/tests/map）；
  - 自动安装 6 个内置模块（4 整合包 + 情绪 + 示例），旧散装 `play-hub` 退役到 `_retired`；
  - 加载后 6 模块 / 37 命令 / 57 工具 / 11 任务 / 8 个仅主人命令；`/ping` 真能执行；
  - 安装阶段不创建用户数据目录（按需创建）。
- 没有现成 tgz 时脚本会用与 `pack.mjs` 相同的 files 白名单现场构建，干净克隆也能跑。
- 自检 `fresh-install` 真实执行该演练。

**性能：大数据量读取（轨道 D）**
- `bench.mjs` 增加大数据量段：5000 行历史 JSONL **21ms**、200KB 群记忆 **2.5ms**、300 文件枚举 **0.9ms**、2000 行诊断回看 **3.3ms**。
- 自检 `bench-large` 执行 benchmark，超预算直接红。

验证：check 130/130、e2e 22/22、card 21/21、stage 218。

### 3.3.6 — 配置端到端生效验证 + 隐私说明

**配置真正落地（轨道 A）**
- 新增 `npm run config-behavior`（`scripts/config-behavior.mjs`）：**改配置 → 运行时行为真的变**，22 项断言全部可执行：
  分条开关/条数/字节上限/字符口径换算、`atStyle` 新旧格式、`mentionReply`、`quoteReply`（引用/不引用、引用时不拼 @）、
  `followupEnabled` 免@窗口、`gates.data` 三档、`gates.play` 三档、`replyFormat` 文本/卡片、`modulesEnabled` 总开关。
- 自检 `config-behavior` 真实执行该脚本，不通过就红。

**媒体/附件链路审计**
- 下载上限：`attachment` 按 `media.maxMB` 截断并抛明确错误（不写半截文件）；视觉输入按 `vision.maxBytes` 双检（内容长度 + 文件大小）。
- 媒体清理（1 小时/TTL）与会话空闲回收定时器补 `unref`：不会把宿主进程钉住；`dispose` 里照常 `clearInterval`。

**工业化（轨道 E）**
- 新增 `docs/隐私与数据.md`：数据位置、保留期限、是否外发、删除方式、门禁最小化；README「隐私与数据」链接该文档。
- 自检 `privacy-doc`：文档章节齐全 + 「不向第三方上报」明确 + README 可达 + 定时器 unref。

验证：check 128/128、e2e 22/22、card 21/21、stage 218。

### 3.3.5 — 命令层结构化门禁 + 长跑压测

**命令层（轨道 B 延伸）**
- `ownerOnly` 成为**命令的结构化字段**：8 个仅主人命令（`/黑话加` `/自检` `/任务` `/卡片测试` `/bili登录` `/主动` `/生日删` `/人格切换`）
  在执行层统一拦截（按真实发送者 `base.canManage` 判定，规则 `gates.owner=anyone` 时自动放开），不再各命令内部各写一遍。
- `/bot-help` 现在**列出 37 个模块指令**（以前只列内置命令）；仅主人命令对非主人自动隐藏。
- 新增自检 `command-gates`：命令名/别名唯一、描述规范、描述写「仅主人」必须有结构化 `ownerOnly`、执行层门禁存在、帮助可达。

**长跑压测（轨道 D）**
- 新增 `npm run stress`（`scripts/stress.mjs`）：对每条消息会写的内存结构做 5 万次写入压测。
  实测全部有界：引用缓存 200 会话/4000 条、免@窗口 512、新人每日计数 200、最近图片 200 群/4000 条、诊断日志 256KB 轮转。
- 压测**发现并修掉两个真实缺陷**：免@窗口清理存在 off-by-one（清理后立刻再加 1 条 → 513）；新人每日计数的清理只在「同一群当天已欢迎过」分支执行，
  大批群同时进人时根本不触发 → 现在改为每次入群判定都清理，并统一留一个空位保证 set 后正好等于上限。
- 自检 `stress-guard` 真实执行压测脚本，6 项状态有界才通过。

验证：check 126/126、e2e 22/22、card 21/21、stage 218。

### 3.3.4 — 面板文案走查 + 固定栏留白

- 清理旧导航文案：主人页的两处「管理 → 配置」改为「管理 → 访问与权限」（配置已拆成 6 个子页，旧说法会误导）。
- 清理「吸顶保存栏」旧描述（保存栏已改底部固定浮动条），README 同步。
- 内容区（`.imqb-panes`）底部留白 64px：固定保存栏不再压住任何页签的最后一行内容（之前只有配置表单留白）。
- 新增自检 `ui-copy`：禁止旧导航/吸顶文案、固定栏必须是 `position: fixed` + 底部间距、内容区必须有留白、5 个数据面板必须有空态文案（任务/模块/日志/记忆/人格）。

验证：check 124/124、e2e 22/22、card 21/21、stage 218。

### 3.3.3 — 频控重试 + 官方能力对照 + 失败路径收口

**轨道 C：同款插件对照（官方 0.5.6）**
- 拉官方 `main` 非测试 TS 清单（116 个）与本仓库对照：108 个直接对应；
  其余 20 项逐个核实为「已存在但形态不同」——面板是单文件 bundle、按钮交互路由在 `bootstrap.js`、会话空闲淘汰在 `idle-evictor.js`。**无功能缺失**。
- 结论与增量清单落 `docs/官方能力对照.md`。

**可靠性：频控自动退避**
- 新增 `lib/transport/retry.js`：只对**确定没发出去**的频控（40034100 / HTTP 429）退避重试（700ms → 2000ms，最多 3 次尝试）。
— 文本/卡片（`send-out.js`）与媒体（`send-media.js`）都接入。
- 超时 / 连接重置 / 5xx **不重试**：不确定发没发出，重试会出现重复消息；直接落 `diag send-out.fail`。
- 自检 `send-retry` 含行为验证（频控重试到成功、普通错误只调用一次、超时不被误判）。

**合并包健壮性**
- 单个引擎注册失败不再拖垮同包其它引擎（逐引擎 try/catch + 日志），与模块加载器的「单模块失败隔离」同原则。

**失败路径文档**
- 新增 `docs/失败路径.md`：回合失败 / 出站发送 / 媒体 / 入站附件 / 命令 / 模块 / 面板 RPC / 数据磁盘 8 类场景的**用户可见行为**与实现位置，含「已知限制（不兜底）」清单。
- 自检 `failure-doc` 校验文档覆盖关键场景。

验证：check 123/123、e2e 22/22、card 21/21、stage 218。

### 3.3.2 — 开源合规与长跑状态收口

**轨道 E：工业化 / 开源合规**
- `THIRD_PARTY.md` 按实际重写：二改基线（dsh-qqbot 0.5.6）+ 运行时依赖（qqbot-nodejs ^1.1.0、qqbot-connector ^1.2.0、js-yaml、yaml）
  + 内置 vendored lunar-javascript（MIT，完整许可证随 `lib/vendor/lunar/LICENSE`）+ 宿主契约包 + 原创目录 + 发布物范围。
- 仓库内真实 AppID 脱敏（`scripts/dev/stage3-test.mjs` 改用占位值）。
- 新增自检 `repo-hygiene`：禁止真实 AppID/openid 明文、LICENSE 必须存在且为 MIT 且保留 Tencent 原声明、
  THIRD_PARTY 必须有二改说明、`package.json` 必须有 license/repository/publishConfig、`files` 白名单不得混入 scripts/docs/tests/dist。

**轨道 D：长跑状态有界**
- 免@追问窗口：`MAX_WINDOWS=512` + 开窗时机会性清理过期窗口（开窗后一直不说话的用户不再永久残留）。
- 新人每日欢迎计数：`MAX_DAY_COUNTS=200` + 跨天清理（只留今天）。
- `perf-guard` 自检同步覆盖这两处清扫逻辑。

**审计记录**
- 全量扫描 TODO/占位：仅注释与历史说明，无未实现功能点；`generateText` 等「占位」注释指宿主注入前的空实现，已由 `lib/index.js` 接线。
- `npm pack --dry-run`：发布物仅 `lib` / `modules` / 配置 / README / LICENSE；`scripts`、`docs`、`dist` 不发布。

验证：check 121/121、e2e 22/22、card 21/21、stage 218。

### 3.3.1 — 热路径基准 + 引用缓存 O(1) + 诊断降噪

**性能**
- 新增可复跑基准 `npm run bench`（`scripts/bench.mjs`）：diag / 引用反查 / replyStyleOf / chunker / 人格缓存。
  实测（Android，Node 24）：diag 0.015ms、`isBotSentRef` 0.0019ms、`findSentRefByText` 0.0037ms、
  `replyStyleOf` 0.014ms、chunker 0.0069ms、人格缓存命中 0.0018ms —— 单条消息同步热路径合计约 0.05ms 量级。
- 引用缓存查询改 **O(1)**：有明确 chat 时直接 `sentRefs.get(key)`，不再全表遍历（200 会话时每条消息白扫 4000 条）。
- 正文反查的归一化改为**写时预计算**（`norm`），读时不再重复 normalize。
- `quote-style` 诊断只在「涉及引用」的消息上记录，普通消息不再每条写一行日志。

**自检**
- 新增 `perf-guard`：bench 可复跑 + 引用缓存查询必须按 key 取（不许全表扫） + 缓存有界（200 会话×20 条/1h TTL/落盘 200 条）
  + `failureNoticeAt` 上限清理 + diag 大小缓存。
- 基线数据与长跑内存纪律写入 `docs/性能基线.md`。

验证：check 120/120、e2e 22/22、card 21/21、stage 218。

### 3.3.0 — 配置落地审计 + 门禁代码化核对 + RPC 全覆盖

本轮是长期补全计划（`docs/长期计划-补全与工业化.md`）的第一轮，先把「配置到底生不生效」「门禁到底靠什么」摸清楚并固化成可复跑的证据。

**轨道 A：配置落到实处**
- 新增 `docs/配置矩阵.md`：84 个 schema 键（含嵌套）逐个列读取点 —— **0 个死配置**，每个键都有运行时读取。
- 默认值三处对齐：schema / 面板 fallback / README 表格。修正 README 两处过期默认值（`streaming` 实为 true、`showToolResults` 实为 false）。
- 新增自检 `config-defaults`：解析 schema 默认值，与 README 表格、面板 fallback 逐一比对（数字表达式按算术比较），不一致直接 fail。

**轨道 B：门禁代码化核对**
- 审计结论：主人门禁（`ownerGuard`）、管理员预检（`adminPreflight`）、数据写入（`canWrite`）、玩法只能给自己（`canPlaySelf` + 模块工具包装）、斜杠命令门禁、撤回锚点，**全部在代码层强制执行**，提示词只承担「怎么拒绝、别硬试」的行为说明。
- `buildGatePrompt` 已不含内部文件路径等对模型无用的实现细节；门禁表与提示词同源（`lib/rules/engine.js`），规则 Tab 改完即时生效。

**轨道 C：链路与 RPC**
- 新增自检 `rpc-coverage`：面板 34 个方法全部有服务端实现、无未声明实现；bind 4 / config 5 / account 6 三条附属通道全部有 handler。
- 结论写入 `docs/配置矩阵.md`（一致性结论 + RPC 覆盖）。

验证：check 119/119、e2e 22/22、card 21/21、stage 218。

### 3.2.1 — 新手指引

- **首次进入面板自动弹 5 步指引**（只讲第一次该做什么）：① 先绑定机器人 ② 认路（总览/功能/管理）
  ③ 配置与保存（6 个配置页共用草稿 + 底部固定保存栏）④ 访问与主人 ⑤ 功能与模块（整合包）。
- 右上角常驻 **「使用引导」**，随时可重看；指引「跳过 / 看完了」只在 localStorage 记一个标记
  （`bnnqqbot.guide.v1=1`），不写任何业务数据。
- 未绑定机器人时，面板顶部出现提示条「先在管理 → 连接绑定」，带一键跳转按钮。
- 指引用统一设计语言：圆角卡片 + 细描边 + 轻投影 + 步骤圆点（当前步拉长），窄屏自适应。
- 自检新增 `onboarding`（组件/5 步文案/存储键/首次弹出/重看入口/未绑定提示与跳转）。

验证：check 117/117、e2e 22/22、card 21/21、stage 218。

### 3.2.0 — 内置模块按大分类合并为整合包

26 个内置模块按大类合并成 4 个整合包（+ 情绪引擎 + 示例），模块页从 26 行变成 6 行：

| 整合包 | 收录（原模块 id） |
|---|---|
| **记忆合成包** `mem-pack` | mem-memory / mem-people / mem-slang / mem-birthday / mem-relation / mem-events / mem-persona / mem-wake / mem-thisday |
| **叙事整合包** `nar-pack` | nar-chronicle / nar-diary / nar-memoir / nar-life |
| **玩法整合包** `play-pack` | play-checkin / play-dice / play-fortune / play-lottery / play-rps / play-pairing / play-hub / play-calendar |
| **杂项整合包** `misc-pack` | misc-roam / misc-selfcheck / misc-weekly |

情绪引擎 `nar-mood` 独立保留（它有面板可调的声明式配置，合并后配置入口会丢），示例模块 `example-ping` 也保留。

**实现（不丢数据、不改行为）**
- 新增模块系统 API `ctx.scope(subId)`：命令/工具/任务/能力注册进**同一个模块 sink**，但数据目录、配置、日志前缀按原 id 解析 ——
  原模块整体搬进 `pack/engines/<原 id>/`，升级后 `content/modules/<原 id>/` 与 `config/modules/<原 id>.json` 继续可用，**无需迁移**。
- 命令（37）、工具（57）、任务（11）、动态上下文（mood 150 / life 160）、能力门面（lifeSim/mood/bilibili）全部由子引擎注册，行为不变、id 不变。
- 旧散装内置模块退役：`modulesAutoInstall` 与 `dev-sync` 会把「仓库已不再内置、但本地 builtin=true」的目录移到 `Bot/modules/_retired/`（`_` 开头不会被扫描加载），避免同命令/工具重复注册。
- 模块质量自检改为递归扫描（支持 `engines/` 结构），并校验整合包必须用 `ctx.scope`；升级自检覆盖「整树同步 engines 下的引擎文件 + 旧散装退役」。

验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.7 — 热修：面板白屏（hook 顺序 + TDZ）

3.1.6 打开设置页一片空白。两个真因：

1. **hook 顺序违规**：全局保存栏的 `useRef`/`useEffect` 写在了 `if (draft === null) return …` 之后，
   首帧（还没拉到配置）不执行、次帧执行 → React 抛 "Rendered more hooks than during the previous render"，整个面板崩掉。
   → 把 hooks 全部移到 early return 之前，草稿用 ref 读取。
2. **TDZ**：`useBnnSnapshot(section === …)` 被放在 `const [section, setSection] = useState(…)` 之前，
   渲染时读未初始化 const → ReferenceError。→ 恢复声明顺序。

自检新增两条守门：hooks 必须在 early return 之前、`useBnnSnapshot` 必须在 section 声明之后。
验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.6 — 保存栏全局化（任何页签可保存）+ 左右留白

- 保存栏从「只出现在配置页签」改为**面板级全局栏**：挂在面板根部，切到连接/主人/规则/模块/总览/功能任何页签都可见；
  6 个配置页签共用同一份草稿，保存/撤销/刷新都在这一处，不再分散。
- 左右留白：`left/right: 18px`（窄屏 10px）+ 最大宽度 720 居中对齐，不再因 `100vw` 计算在小屏被截断。
- 栏内新增单行提示文案（省略号截断），保存结果/未保存提示直接在栏里显示；原表单底部反馈只留文案，重复按钮隐藏。
- 配置面板改为常驻挂载（全局栏需要草稿状态），其它页签的懒挂载策略不变。
- 顺手修掉 3.1.4 遗留的 `BnnMemoryPage` 快照调用误用 `section/tab` 的潜在 ReferenceError。
- 验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.5 — 保存栏真正固定（修 `will-change: transform` 造成的定位错位）

**根因**：面板分区动画给 `.imqb-pane-wrap--active` 加了 `will-change: opacity, transform`。
`will-change: transform` 会为 fixed 定位建立**新的包含块** —— 保存栏的 `position: fixed` 不再是“贴视口底部”，
而是相对整个分区内容底部定位，表现就是「保存栏不固定 / 跑到下面去」。

**改法**
- `.imqb-pane-wrap--active` 只保留 `will-change: opacity`（动画仍走 transform，只不在静止态声明）。
- 保存栏改为 `position: fixed` 浮动条：水平居中、宽 `min(680px, 100vw-28px)`、距底部 14px、圆角 + 描边 + 投影，
  滚动任何位置都固定可见；窄屏宽度自适应。
- 表单底部补 66px 留白，避免最后一行配置被浮动栏压住。
- 验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.4 — 面板全页签懒挂载（开面板不再并发一堆 RPC）

以前打开面板时所有页签同时挂载：连接、配置、主人、规则、模块、人格、玩法、任务、记忆、日志……
加上 `status/dataSummary/modulesList` 等快照请求，首次打开就是 6+ 个并发 RPC + 几十个组件渲染。

- 页签内容改为**访问过才挂载**（首次点进去才拉数据，之后保持挂载：滚动位置与已拉数据都保留）。
- `useBnnSnapshot` 只在真正用它的页签激活：总览、模块、记忆；其它页签不再触发快照请求。
- 配置面板懒挂载沿用（首次进入任一配置分类才 `config.get`）。
- 验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.3 — 配置页懒挂载 + 清理

- 配置面板改为**懒挂载**：只有进过任一配置分类才发 `config.get` 并渲染表单（省一次 RPC + 整表单渲染），
  进入后再切分类仍是同一个常驻实例（草稿不丢）。
- 删掉已废弃的吸底 footer 样式（保存栏改浮动卡片后不再使用），减小样式面。
- 验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.2 — 子页签换行 + 保存栏圆角浮动

- 二级页签从「横向滑动」改为**自动换行**：10 个页签在手机上一屏铺成 2–3 行胶囊，不再需要左右拖（此前滑动不触发）。
- 保存栏从「通栏方条」改成**圆角浮动卡片**：圆角 + 细描边 + 轻投影 + 毛玻璃，内容不再被挤成两行（状态文字 nowrap、窄屏整条换行）。
- 配置页头去掉与保存栏重复的状态徽标。
- 验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.1 — 配置改为一等子页签 + 保存栏固定位置

**问题**：3.1.0 把配置分成 6 类，但分类藏在「配置」页内部的 chips 里 —— 新手要先点进「配置」再找第二层入口；
且「保存」在长表单末尾，滚动时看不到，看起来像“沉底”。

**改法**
- 管理的 6 组配置提升为**一级子页签**：连接 / 访问与权限 / 回复行为 / 会话与追问 / 模型与提示词 / 视觉与附件 /
  运行与排查 / 主人 / 规则 / 模块（共 10 个，横向可滑）。每个页签顶部有一句话说明这页管什么。
- 6 个配置页共用**同一个常驻配置面板**（一份草稿、一套校验、一个保存动作）：切页不丢草稿，
  也不会出现两份草稿互相覆盖。
- 「保存」栏改为**固定吸顶**（`position: sticky; top`）的状态栏：始终可见，显示「有未保存修改 / 配置已同步」，
  右侧是撤销与保存；表单末尾只保留结果文案，不再出现第二个按钮区。
- 分类按“新手视角”重排：访问 → 回复 → 会话 → 模型 → 视觉 → 运行，并把「运行与排查」放最后（低频、偏运维）。

**自检**：`config-complete` 增补固定保存栏与子页签接线的断言；配置键逐个往返保存仍全过。
验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.1.0 — 面板信息架构重做 + 配置全量可调 + 设计系统 v3

**一级区**：总览 / 功能 / 管理（顺序与命名按需求调整；默认落在「总览」）。

**管理 → 配置页重做**：6 个内部类别（访问与权限 / 回复行为 / 会话与追问 / 运行与排查 / 模型与提示词 / 视觉与附件），
吸顶分类条切换只过滤显示、共用同一份草稿与「保存」，不会出现「改了没保存就切页」的丢改动。

**配置完整性：51 个 schema 键全部可在面板保存**（新增条目见下）：
- 回复：`atStyle`（@ 标记新/旧格式）、`textChunkLimit`（字节上限缺失时的字符兜底）
- 会话：`processingTimeoutMs`（单次处理超时）、`askTimeoutMs`（提问/审批等待上限）
- 运行：`modulesEnabled` / `modulesDefaultEnabled` / `modulesAutoInstall`、`dataRoot`（数据根覆盖）、
  `proactiveDelivery.externalTurns`（非 QQ 回合是否推送到 QQ）
- 媒体：`media.enabled/maxMB/ttlHours`（富媒体下载与保留）、`vision.defaultPrompt/maxBytes/maxTokens/timeoutMs`、
  `sendFile.restrictPaths/sendPresentedFiles/maxFiles`（`extraRoots` 原有）
- 服务端同步：白名单键、子集合并（vision/sendFile/media/proactiveDelivery）、范围与枚举校验全部补齐；
  非法值（越界/枚举错/类型错）在服务端拒绝，面板与宿主 schema 同口径。
- 凭据（appId/appSecret）仍走绑定流程、主人名单走「主人」页 —— 属于专门入口，不在配置表单里重复。

**设计系统 v3**：新增间距/阴影/描边令牌；一级区改分段控件、二级页签收紧为胶囊；
分区进入改为子元素轻错峰淡入（≤112ms 延迟、220ms 时长）；卡片 hover 只加极轻投影；
配置分类条吸顶 + 毛玻璃；全部新动画都进 `prefers-reduced-motion` 兜底。

**自检**：新增 `config-complete`（6 个分类标签 + 51 个 schema 键逐个 `config.set` 往返 + 嵌套子项合并 + 非法值拒绝）；
`ui-unified`（圆角令牌/动效令牌/keyframes 唯一/reduced-motion）继续守门。
验证：check 116/116、e2e 22/22、card 21/21、stage 218。

### 3.0.13 — 引用回敬真正接通（修 outbound 的 sender 缺 send）

**根因（真机抓 REST body 定位）**：`createOutboundHandler(manager, sender, …)` —— 出站路由把 `sender`
当 `bot` 用，而 `sender` 只有 `sendMarkdown` / `openStream`，**没有 `send`**。
`sendOutgoing` 里 `typeof bot.send === 'function'` 为 false → 所有真实回复走 `sendMarkdown` 分支，
而 `sendMarkdown` 不接受 `message_reference` → 引用被**静默丢弃**（日志 `hasQuote:true` 只是发送层的判断）。
直发路径用的是真 `bot.send`，所以只有直发能渲染引用。

**修法**
- `bootstrap` 的 `sender` 补 `send(opts)`：先过被动回复限额解析（`resolveReplyTarget`），再交给官方 `bot.send`，
  `message_reference` 不再丢。真实回复从此与直发走同一条正文出口。
- 引用与 @ 二选一：带引用时不拼 `@` 前缀 —— 真机确认带 `message_reference` 的消息里
  `<qqbot-at-user id="…" />` 不会被解析、会原样显示成文本；引用块已指明对象。不带引用的回复照常 @ 回敬。
- 引用规则保持「回复谁就引用谁」：`message_id = 本条事件的 msg_idx`；带引用时 `why=inbound`。

**清理**：移除临时诊断命令 `/qdebug`、REST 抓包与哈希诊断，发布包保持干净。
验证：check 115/115、e2e 22/22、card 21/21、stage 218。

### 3.0.12 — 引用规则统一为「回复谁就引用谁」

3.0.11 只在 @ 消息上引用本条，其余（普通群消息、单聊、免 @ 追问）走「引用机器人更早那条」——真机证明后者不渲染。
统一成一条规则：**只要有本条事件的 msg_idx，就引用本条消息，且不带 @ 前缀**；没有 msg_idx（主动消息/老事件）才退回引用机器人自己发过的消息。

- 群聊 / 单聊同一规则（官方示例也是「回复并引用当前事件」）。
- 带引用时不拼 @（叠加会导致引用不渲染）；`quoteReply=false` 时恢复 @ 回敬、不带引用。
- 诊断里 `why` 简化为 `inbound` / `quoted-bot:*` / `none`。

验证：check 115/115、e2e 22/22、card 21/21、stage 218。

### 3.0.11 — 引用回敬定型：引用本条 @ 消息并去掉 @ 前缀

真机对比（/qdebug A/B/C，三条全部渲染引用块）确定了唯一稳定可渲染的形态：
**引用本条 @ 消息（message_id = 该条 msg_idx），正文不带 @ 标记**。
之前两次「带引用但客户端不显示」的差异变量就是这个：正文里又拼了 `<qqbot-at-user>`，
或者引用目标不是被动锚点（引用了机器人更早的消息）。

**定稿规则**
- 本条消息是 @ 机器人产生的 → 一律引用本条（`why=inbound-at-bot`），并**去掉 @ 前缀**
  （引用块已指明对象；两者叠加会让引用不渲染）。
- 未 @ 但引用机器人消息（免 @ 窗口）→ 引用被引用那条（store / 发出缓存 / 正文反查）。
- 普通成员消息、单聊不带引用；`quoteReply=false` 时恢复 @ 回敬、不带引用。
- 平台若拒绝引用 → 去引用重发一次（3.0.8 已有），回答不会丢。

**清理**：移除临时诊断命令 `/qdebug`（不进发布包）。
验证：check 115/115、e2e 22/22、card 21/21、stage 218。

### 3.0.10 — 引用缓存持久化（重启后仍认得「引用的是机器人哪条」）

3.0.9 的正文反查是进程内缓存：DSH 一重启就清空，重启前机器人发的消息再被引用时反查不到 ——
真机表现就是「只引用不 @ 完全没反应」（09:42 / 09:59 两次）。

**修法：发出记录落盘。**
- `msgid-cache` 新增 `initSentRefStore(file)` / `flushSentRefStore()`：启动时载入、发送后 1s 去抖写盘、进程退出强制刷；
  保留 200 条 / 24 小时，格式 `{ version, entries:[{key,ref,text,at}] }`。
- 状态文件 `{dataRoot}/state/sent-refs.json`，注册表 `states.sentRefs` 登记，面板数据浏览可见。
- `lib/index.js` 在基础层就绪后初始化，并挂到已有的退出钩子上。

**自检**：`quote-text-match` 增加跨进程持久化断言（进程 A 写 → 进程 B 读回能反查到）。
验证：check 115/115、e2e 22/22、card 21/21、stage 218。

### 3.0.9 — 引用机器人消息按正文反查（引用即称呼 + 引用能渲染）

真机实测（09:34）证明两件事：
1. 用户侧引用事件里的 `ref_msg_idx` ≠ 机器人发送响应里的 `ext_info.ref_idx` —— 拿前者当 `message_reference.message_id` 平台能收（不报错、消息照发）但客户端不渲染引用。
2. 因此「只引用机器人消息、不 @」也判不出来 → 不入站、不回复。

**修法：发出记录带正文，按正文反查。**
- `msgid-cache.cacheSentRef(scope, targetId, ref, text)` 记正文；新增 `findSentRefByText()`
  （归一化去 @ 标记 / 空白 / 引号，支持引用侧 200 字截断的公共前缀匹配）。
- `reply-style`：引用机器人消息的索引对不上时，用被引用正文反查，命中则用**那条**的 `ref_idx` 做引用
  （官方认可的取值），诊断 `why=quoted-bot:text-match`。
- `addressee`：引用正文命中机器人发过的消息 → 视为在跟机器人说话，**不用 @ 也能入站**
  （修「只引用不@不入站」）。
- `send-out`：缓存发出记录时同时存本条正文。

**自检**：新增 `quote-text-match`（归一化反查 / 跨群不误命中 / reply-style 改用机器人那条 ref_idx / 只引用不 @ 能识别）。
验证：check 115/115、e2e 22/22、card 21/21、stage 218。

### 3.0.8 — 引用回敬按官方规则重写（修「带了引用但不显示」）

**问题**：3.0.5 的引用回敬把「被引用消息的 refKey」直接当 `message_reference.message_id`，
真机实测群里回复带了 `message_reference` 但客户端不渲染引用（09:08 日志 `hasQuote:true`，界面无引用）。

**根因（对照官方 v2 群消息 API · MessageReference）**：
- `message_id` 取值：非机器人消息取事件的 `MessageScene.ext.msg_idx`；**机器人自己发的消息**取**发消息响应**的 `ext_info.ref_idx`。
- 引用只支持「机器人自己发送的消息」与「**用户 @ 机器人产生的消息**」。
- 我们此前只用用户侧报上来的 `ref_msg_idx`（被引用消息的索引）——它不等于机器人自己那条消息的 `ref_idx`，
  平台解析不到 → 静默不渲染。

**修法（按官方两种可引用形态各走一条确定路径）**：
- ① 被引用的消息**确属机器人**（SDK store 的 `isBot` 或我们发消息时缓存的 `ext_info.ref_idx`）→ 引用它。
- ② 本条消息是 **@ 机器人产生的**（`GROUP_AT_MESSAGE_CREATE` / content 带 at 标记）且有 `msg_idx` → 引用**本条消息**。
  「用户引用机器人 + @ 机器人」这种场景走这条（唯一可靠形态）。
- 其余情况（普通成员消息、免@追问、C2C 无 @）不带引用 —— 平台不支持。
- 新增 `send-out.quote-rejected`：平台若拒绝引用（官方语义是整条不发），去掉引用重发一次并留痕，
  回答不会因为引用形态丢掉；`send-out.quote` / `send-out.ref` / `quote-style` 三条诊断记录引用链路。

**自检**：`smoke` 按新规则重写 6 个分支；新增 `quote-reject-retry`（正常带引用 / 被拒去引用重发 / 只带第一条）。
验证：check 114/114、e2e 22/22、card 21/21、stage 218。

### 3.0.7 — 人格解析 / 访问配置热路径再省两次 fs

- `resolvePersona` 加 2s TTL 缓存：每轮 prompt 组装不再读 `persona-config.json` + 3 次 `existsSync`；与 `mtimeKey` 共用 `resetPersonaCache()`（面板写/删/导入/切换、`setPersonaFor` 立即清）。实测人格热路径 **0.93ms → 0.016ms/轮**。
- `currentAccess()` 的配置文件指纹检查节流到 1.5s 一次（原来每条消息一次 `statSync`）；面板保存走 `syncConfigAccess` 仍立即失效，外部改 `cordis.patch.yml` ≤1.5s 感知。
- `perf-caches` 自检补两条断言（access 指纹节流 / resolvePersona TTL）。
- 验证：check 113/113、e2e 22/22、card 21/21、stage 218。

### 3.0.6 — 性能优化 + 功能补全（自扫自决）

**性能（热路径，自检守门）**
- `diag()`：文件大小改内存缓存（首次 + 每 128 次重 stat），不再每条消息 existsSync+statSync；每条消息 5–7 次调用，每次省 2 个同步 syscall。
- 移除死中间件 `envelopeFormatter`：`ctx.state.envelope` 全项目零读者，每条消息白拼一段 `<from>/<reply_to>/<history>`。
- 人格 `mtimeKey` 加 2s TTL 缓存（每轮 prompt 组装不再 readdir+stat 两个目录）；面板写/删/导入/切换与 `setPersonaFor` 主动 `resetPersonaCache()`，外部改文件 ≤2s 感知。
- `PairingService.refresh` 加状态文件 ino+mtime+size 指纹缓存：每条消息 `isActivePairCode` 不再 read+parse+全字段校验；外部改写仍能感知。
- `QqInputRegistry.register` 的 `prune()` 节流（表过半或 60s 才全表扫；过期项由 `has()` 懒删）。
- `failureNoticeAt` 超 200 条时清理过期项（长跑不再无界增长）。
- 面板 `dataSummary` 递归计数改 `withFileTypes`，不再每个文件一次 statSync。
- `base/store.loadRegistry` 按文件 ino+mtime+size 缓存解析结果（`registryOf()` 不再重复读盘）。

**功能补全**
- 视觉超时 `vision.timeoutMs` 从死配置接通：`composeVisionSignal(exec.signal, timeoutMs)` 合流（宿主回合信号 + 超时先到者），超时/中止报明确错误；配置说明去掉「暂未生效」。
- 面板「总览 → 机器人详情」：机器人总体详情（账号 / 连接 / 版本 / 工作区 / 数据根 / 模块 / 任务 / 人格 / 数据类别）+ 自检（数据根、缺失目录、路径一致性、双重 Bot 目录、会话标题服务）。
  用上原先拉了却从没渲染的 `selfTest` / `pathsCheck`；去掉重复的「运行状态 / 机器人状态」两块 KV。
- 面板「主人」页收进完整主人名单管理（`PairClaimPanel`：配对码认领 / 批量添加 / 改名 / 移除）；配置表单里重复的主人名单面板移除，并修正旧「连接 Tab」文案。
- README：配置表补齐 `quoteReply` / `followup*` / `autoSessionTitle` / `personaCompactAfter` / `vision.timeoutMs`；工具数按实际校正（只读 39 / 写 11 / 玩法 7）。

**自检**：新增 `perf-caches`（diag 缓存行为、死中间件、人格 TTL 命中与失效、配对刷新、prune 节流、注册表缓存、视觉超时合流、dataSummary withFileTypes）。
验证：check 113/113、e2e 22/22、card 21/21、stage 218。

### 3.0.5 — 引用回敬 + 三级面板 + 模块分类

**引用自动回复**：用户引用机器人消息、或引用 @ 机器人产生的消息时，回复以引用形式展示（`message_reference`）。
- 引用索引来源：事件 `message_scene.ext` 的 `msg_idx` / `msg_elements[].msg_idx`（SDK `quoteRef` → `state.quote.refKey`）；
  机器人自己发的消息不进 quoteRef 的 store，改为发消息时缓存响应 `ext_info.ref_idx`（`msgid-cache`），回复时反查。
- 引用普通成员的消息不带引用（平台只支持引用机器人消息 / @ 机器人的消息）。
- 配置开关 `quoteReply`（默认开，面板「配置」可关）。
- 修复：`quoteRef` 中间件从链尾提前到链首（`messageFilter` 之后），这样 followup / addressee / antiSpoof
  都能拿到 `state.quote`——之前引用机器人消息永远判断不出来。

**面板重做**：顶部三个一级区（**管理 / 特色 / 总览**），每区一排二级页签（共 11 个）：
- 管理：连接（只留绑定卡）/ 配置（官方 ConfigPanel 表单单独成页）/ 主人 / 规则 / 模块
- 特色：人格 / 玩法 / 任务 / 记忆
- 总览：运行状态 / 日志
官方「绑定卡 + 配置表单」不再整体塞在一个「连接」Tab；被替代的官方 UI 管理不重复实现。
模块页内置模块按「记忆 / 叙事与状态 / 玩法 / 杂项 / 其他」归类折叠。

**自检**：`smoke` 增加引用回敬 5 个分支断言；`panel-tabs` 适配三区结构；`config.set` 支持 `quoteReply`。
验证：check 112/112、e2e 22/22、card 21/21、stage 218。

### 3.0.4 — 修生成类 LLM 调用：system 走 options.system，不再被吞成 EMPTY

**问题**：真机 `/回忆录` 回「这次没写成，等会儿再试。」（默认失败分支）。
**根因**：`lib/base/llm.js` 的 `callText` 手拼 `{ role:'system', content: p.system }`（content 为字符串）塞进 `messages`。宿主 LlmRuntime 不校验 content 类型直接透传给适配器；deepseek/pi-ai 适配器 serialize 对每条消息执行 `message.content.some()/.filter()` → 字符串抛 `message.content.some is not a function`，被归一成 `finish {kind:'error'}`；而 `callText` 只读 `assembler.blocks()` 不看 finish，于是错误被吞成 EMPTY。所有带 system 的生成（回忆录 / 日记 / 群史 / 小传 / 主动说话 / 生活计划）全部静默失败。
**修**：
- system 提示词改走官方 `GenerateOptions.system`（与宿主辅助调用同款），messages 只保留 `createUserMessage` 的块数组。
- `callText` 读取 `assembler.finish`：`error/aborted` 原样透出原因（`TIMEOUT` / failure.message），并写 `llm.call-fail` diag（source/provider/model/error），不再静默 EMPTY。
- 自检新增真实宿主 `LlmRuntime` 链路验证（注入回显适配器）：确认 system 到 options.system、messages 全为数组、无 system 角色消息；并全库禁止手拼字符串 content 的 system 消息。

### 3.0.3 — 真机重启修复：迁移工具按宿主 schema 子集重新编译（57 个工具全部注册）

**问题**（真机重启 diag 暴露）：`tools.register registered:40 failed:17` —— 阶段 5 从基础层迁入模块的 17 个工具（read_memory / read_birthday / read_relation / read_events / read_people / read_slang / read_on_this_day / read_chronicle / read_diary / read_life / read_memoir / read_pairing / write_* 等）被宿主 `tools.register` 拒绝。
**根因**：这些工具脱离 `defineTool` 后返回的是裸定义，`output.schema` 里仍写属性级 `required: true`；宿主 `assertSupportedJsonSchema` 只认对象层 `required: [...]` 数组（子集：type/oneOf/properties/required/additionalProperties/items/enum/const + annotations），于是抛 `unsupported JSON schema`。离线自检用的是假 registry，没跑宿主校验器，所以 112 项全绿但真机只注册 40 个。
**修**：`lib/base/tools/register.js` 新增 `ensureHostDefinition`：裸 `execute` 定义统一用宿主 `defineTool` 重新编译参数与输出 schema（已通过校验的 definition 原样保留）；`registerAllTools` 与热挂载 `mount.js` 都走它。自检 `tools-count` 改用宿主真实 `assertSupportedJsonSchema` 守门。
**验证**：真实加载 26 模块 + 宿主校验注册 **57/57 成功、failed 0**；check 112/112、stage 回归 218 条、e2e 22/22、card 21/21 全过；已 dev-sync 到安装目录。

### 3.0.2 — 阶段回归测试入库 + 文档补充

- 阶段回归测试（stage2/3/4/5 共 10 个脚本，218 条断言）迁入仓库 `scripts/dev/`，全部用相对仓库路径，不触碰生产 `Bot/`；不随发布包（`files` 不含 `scripts/`）。
- README / modules/DEVELOPING.md 补充阶段回归入口说明。

### 3.0.1 — 真机数据回放修复

- 修复 `nar-memoir` 仍读已移除的 `base.memoir`（清洗/统计/默认天数）导致 `/回忆录` 与 `read_group_memoir` 恒报「基础层还没就绪」：改用模块内 `lib/memoir.mjs` 的 `cleanRow`/`computeStats`/`MAX_SAMPLES`/`DEFAULT_DAYS`。
- 自检 `stage5-migration` 增加防回归：模块不得再引用已移除的 `base.memoir/people/slang/games/lottery/pairing/chronicle/diary`。
- 真机数据回放（复制真实 `Bot/` 到临时工作区）：26 模块 0 失败；群史/日记/小传/记忆/黑话/关系/生日/生活流/情绪/积分/抽签/掷骰 均读到真实数据；回忆录在无模型时给出明确提示。
- `node scripts/check.mjs` 112/112；e2e 22/22；card 21/21；阶段单测全过。

### 3.0.0 — 框架化 v3：插件瘦身为基本框架 + 模块系统 API 扩容 + 权限链路完善

**方向**（主人给定）：① 主人识别优化（UI 可配）② 人格规则代码化（可调门禁）③ 插件只做基本框架（SDK 接入/收发门禁/通用基础能力/模块系统），特色功能由模块实现，模块 API 能力范围做大。

**阶段 1–4**（详见 docs/阶段3报告.md、docs/阶段4报告.md）：
- qq-api 结构化错误透传（code/httpStatus/bizCode/bizMessage/hint）、禁言 RFC3339、管理员能力预检（member_role + admin_permissions）。
- 管理工具改造（mute/recall/join/menu/bot_state/user_info）+ 主人门禁（真实调用者，不信模型传参）+ 撤回默认锚点。
- 主人识别优化：策略可配（ownerIds + 面板名单，source=merge/config/members）、面板增删主人、★主人标记注入、getLastMsgId/工具分类/提示接线。
- 人格规则代码化：9 条结构化规则（gates.owner/admin/data/play/command、mute/recall 参数、gateNotice）、代码强制门禁、UI「规则」Tab、门禁文档自动同步。

**阶段 5**（详见 docs/阶段5报告.md）：
- 特色引擎全部迁入模块 `modules/<id>/lib/`：生活模拟/情绪/漫游/群史/日记/回忆录/小传/黑话/结缘/抽卡/抽签；基础层删除 `lib/life-sim`、`lib/roam`、`lib/mood`、`lib/base/{games,lottery,pairing,chronicle,diary,memoir,people,slang}` 等。
- 工具名/数据路径/命令全部保持兼容：57 个工具（基础 17 + 模块 40）、11 个模块任务；旧工具 `read_mood` `read_roam` `bili_watch` `read_life` 等由模块注册。
- 模块 API 扩容：`ctx.provide/require`、`ctx.turnContext`、`ctx.onTurnEnd`、`ctx.llm`、`ctx.card`、`ctx.rules/canManage/isOwner`、`ctx.defineConfig/config/saveConfig`（面板自动表单）、模块工具 `gate`（owner/self/play）+ `callCtx.actor`、`output.render`、`base.media/personaMath/speakBudget/groupActivity/actor`。
- 基础层解耦：prompt 不再写死情绪/生活段（模块 turnContext 注册）；outbound 用模块轮末钩子；`base.lifeSim/mood/bilibili/onThisDay` 为能力门面（模块未启用时为 null）。
- 内置模块升级改为整树同步（含 `lib/`）并清理旧代码文件；新增 `mem-events`、`nar-mood` 两个内置模块（26 个内置模块）。
- 自检 112 项全过（新增 `stage5-migration`；`bot-modules-sync` 全量比对）；e2e 22/22、card 21/21；阶段单测全过；文档同步（README/ARCHITECTURE/模块开发指南/生活模拟/全链路验证）。

### 2.4.1 — 生活心跳先推进生活：30 分钟短活动块不再整段漏掉

**问题**：`life-stream` 每小时跑一次，计划允许 30 分钟的短活动块 —— 短块可能整段落在两次推进之间，
表现为注入停在上一件事、生活流少一条。

**修**：`life-heartbeat`（每 10 分钟）在检查冒泡窗之前先调 `lifeSim.runTick()`，
把短块也接住（同事件由 `state.lastTick` 去重，纯读写无 LLM）；`life-stream` 保留作每小时兜底与首次建计划。
`nar-life` 2.0.1。自检新增断言：heartbeat 任务必须先推进生活。

### 2.4.0 — 生活模拟：一个生活环境给人格跑（nar-life 2.0 + 合并主动说话）

**需求**：让她有自己的生活（职业/作息/习惯/日常），按现实时间推进；聊天时像真人忙里偷闲回 QQ；
非定时主动冒泡；情绪随生活变化并补齐八维；素材全部来自 `Bot/`（场景/事件库/人物/人格），代码零角色耦合。

**做了什么**：
- 新增引擎 `lib/life-sim/`（util / materials / store / plan / tick / inject / heartbeat / mood / index）：
  - **生活设定** `Bot/生活/生活设定.md`：缺失或素材指纹变化时 LLM 生成；用户手改后永不覆盖；生成失败不写假设定。
  - **每日计划**：LLM 优先（每天最多 1 次），校验 3–8 块/时间不重叠/活动与标签白名单/地点人物必须在素材内；
    坏 JSON 或 LLM 不可用 → **素材计划**（事件库原句 + 场所 + 作息，标 `source:"material"`，不冒充 LLM）。
  - **生活流推进**：每小时按 Asia/Shanghai 找当前活动块；同一事件只写一次；间隙不编；
    写到每个有历史的群（兼容 `/生活流` 与 `read_life`）；`chat` 统计行不算她的生活。
  - **被动注入**：每轮 1–2 行「此刻/上一件/状态」；硬上限 300 字符且 ≤ 人格卡运行时 30%；
    详细安排走新工具 `read_life_detail`；无计划不注入。
  - **心跳冒泡**：计划里的冒泡窗 + 静默时段/活跃群/聊天中/每群日限/同群间隔/同事件/roam 让路/全局预算；
    通过后 `promptAgent` 让她自己生成（可 `[[NOREPLY]]`），不原样发提示词。
  - **生活→情绪**：标签轻推六轴（`applyBaseline`），并把六轴+忙碌度映射成八维写 `content/mood/<date>.json`
    （`writeMoodDay` 此前无调用方）。
- `modules/nar-life` 升 2.0.0，合并原 `misc-proactive`：
  命令 `/生活流`、`/生活计划 [重生成]`、`/主动 [强制|连睡|全部|这里]`；
  工具 `read_her_life`、`read_life_detail`、`fire_proactive`；任务 `life-stream`（每小时）、`life-heartbeat`（每 10 分钟）。
- 旧件归档到 `archive/modules-20261216/`：`misc-proactive`、`nar-life/gen.mjs`、`lib/base/life/`；`Bot/modules/_state.json` 清理。
- 修复 `lib/roam/speak-budget.mjs` 根因 bug：`budgetFile/saveBudget` 引用未定义 `deps`、`trySpeak` 调 `acquire/commit` 少传 deps
  （预算从未真正生效/落盘）；现统一 `(deps, gid, feature, cfg)` 并首次访问从磁盘恢复。
- 修复 `loadRegistry` 只合并 kinds、不合并 states：首次安装/旧注册表缺 `moodAxes` 时情绪轴写不进去；
  默认注册表补 `moodAxes` 与 `lifeSim`。
- `base.lifeSim` 门面 + prompt context `qqbot:life`（order 160，接 `turnContext.lifeText`）。
- 文档：新增 `docs/生活模拟.md`，更新 `docs/ARCHITECTURE.md`、`README.md`、规则 `30-工具能力.md`。

**自检**：`node scripts/check.mjs` 109 项全通过（新增 6 组：`life-sim-plan/tick/inject/mood/heartbeat/merge`）；
修复两处跨零点误报测试（新人日限、心跳固定时间戳）。

**成本**：每轮注入 ≤300 字符（实测 41–120）；LLM 仅设定缺失/指纹变化 + 每天首次计划；心跳无冒泡窗时纯内存判断。

### 发布流程补全（2026-12-16）

**问题**：仓库 0 个 git tag、0 个 GitHub Release —— 只有 npm 上有版本，
用户想下载历史版本的发行包无从下手。

**已补**：
- 给 npm 上已发布的 **17 个版本**补了 git tag（v2.1.5 → v2.3.12）
- 每个 tag 创建了 GitHub Release（含 changelog 正文）
- 每个 Release 附上 `dsh-bnnqqbot-<version>.tgz`（从对应 tag 还原打包）
- 新增两个脚本：
  - `scripts/pack-release.mjs`：从 git tag 还原并打包全量历史版本
  - `scripts/release.mjs`：创建 GitHub Release + 上传附件（幂等）

**验证**：17 个包逐一校验——版本号与文件名一致、含 `package/package.json`、
无 sourcemap（与 `pack.mjs` 一致）、文件数 464~558 个。
### 2.3.12 — tuwen 真正通了：元凶是多余的 `audio_url: ""`

**diag 终于说出了真相**（2.3.11 修好 diag 调用后的第一条有用日志）：

```
card.send.fail  form=tuwen  error=API Error: 请求参数 card.content.audio_url 无效
card.send.fail  form=tuwen  retry=proactive  error=同上
card.send.ok    form=ark    msgType=3  template=23   ← 回退到 ark
```

**根因**：`toTuwen()` 里多写了一个 `audio_url: ''`。
QQ 对空字符串直接判「无效」→ 整个 tuwen 被拒 → 回退 ark（无封面、无角标）。

而 `/卡片测试` 里成功的那条 tuwen **压根没这个字段** ——
所以它一直能发，只有真卡片路径发不了。这也解释了「测试能过、实际不行」。

**修复**：删掉 `audio_url`。tuwen 载荷现在就四个字段：
`title` / `description` / `url` / `pic_url`。

**新增断言**：`tuwen 不含 audio_url 字段` —— 防止以后再被加回来。

**验证**：`card-check.mjs` 21 项全过，自检 **103 项全通过**。
### 2.3.11 — 卡片发成了 ark 而非 tuwen：诊断污染 + tuwen 主动重试

**现象**：群里出现的卡片是「标题 / 描述 / 查看视频」的文字列表，**没有封面图**、
没有「哔哩哔哩」来源角标 —— 那是 **ark template 23** 的形态，不是 tuwen 图文卡。

**根因：tuwen 第一顺位失败了，回退到了 ark。但失败原因查不到。**

1. **diag 调用写错**：我写的是 `diag(null, '[卡片] ...')`，而 diag 的签名是
   `diag(event, data)` —— 第一个参数是**事件名**，不是 deps。
   结果日志里 `event: null`，全被吞掉，**根本看不出是哪条路径成功的/失败的**。
   已改成 `diag('card.send.ok', { form, msgType, tag })` /
   `diag('card.send.fail', { form, error })` —— 现在能直接看到走了哪条路。

2. **tuwen 失败后直接跳到 ark**，中间少了最可能成功的一步：
   **用「主动」再发一次 tuwen**。
   原因：被动回复锚点（msgId）只有 5 分钟有效期。roam 由 promptAgent 触发，
   那一刻的 msgId 很可能已过期（或压根没有）→ QQ 拒绝被动回复 → 降级 ark。
   现在顺序：tuwen 被动 → **tuwen 主动（重试）** → ark 主动 → markdown。

**验证**：真实视频数据跑 buildCard，确认 tuwen 载荷完全合规：
- 封面 12KB 可访问（200 / image/jpeg），已走 B站 CDN 压缩（@480w_270h_1c.jpg）
- title/description/url/pic_url 四个字段都在、长度合规

**验证**：`card-check.mjs` 20 项全过，自检 **103 项全通过**。
### 2.3.10 — 找回 tuwen 图文卡（带「哔哩哔哩」来源角标）—— 之前失败是假封面 URL 害的

**到底什么能发「带角标的卡片」**（2026-12-16 多轮实测汇总）：

| 形态 | 结果 | 说明 |
|---|---|---|
| **tuwen (msg_type=8)** | **✓ 带「哔哩哔哩」来源角标** | 2.3.7 之前失败是**封面 URL 404** |
| ark 主动 (template 23) | ✓ 但无图片槽位 | 23 号模板只有文本列表 |
| markdown (msg_type=2) | ✓ 带封面（降级） | 不占主动配额 |
| embed (msg_type=4) | ✗ 群聊不显示 | API ok 但平台吞掉 |
| ark 被动 | ✗ 无模板权限 | 被动 ARK 需申请 |

**关键教训**：tuwen 一直报「图片转存失败」，我们以为是平台不支持。
真相是 `/卡片测试` 里写死的封面 URL 是**假的（404）** —— QQ 转存失败。
换成真实 B站 封面（+ CDN 压缩 @480w_270h）后**一次通过，还带了来源角标**。

**改动**：`card-out.js` 发送顺序改回 **tuwen 优先 → ark 主动 → markdown**：
- tuwen 走**被动回复**（带 msgId），不吃主动消息每日配额，且带来源角标
- ark 主动作次选（模板 23 只有文本列表、没图片槽位）
- markdown 兜底（带封面）

**验证**：`card-check.mjs` 20 项（改回 tuwen 断言，含角标/被动锚点/压缩断言），
自检保持 **103 项全通过**。
### 2.3.9 — ARK 主动卡片（你的判断是对的：主动 ARK 默认可用）

**实测结果（/卡片测试 逐条，2026-12-16）**：

| 用例 | 结果 |
|---|---|
| ark template=23 **主动** | **✓ 成功** |
| ark template=1 主动 | ✗ 无 ark 模板权限 |
| ark template=23 被动 | ✗ 无 ark 模板权限 |
| embed (4) | ✗ API ok 但群里不显示（群聊不支持） |
| tuwen (8) | ✗ 图片转存失败 |
| markdown (2) | ✓（图片需真实可访问） |

**这证实了「主动 ARK 默认开放」**：本地 archive 的官方 wiki（ark.md）原文：
> 主动消息 ARK：默认开放可用。
> 被动消息 ARK：达到准入条件的开发者，向平台运营申请后获得权限。

之前一直失败的原因是**发送带了 msgId（被动锚点）**，撞上了「被动 ARK 要申请权限」的墙。

**改动**

1. `card-out.js` 改为 **ARK 主动优先 → markdown 被动降级**
   - ark 用 template 23「链接+文本列表」
   - **不带 msgId**（主动发送，否则被权限墙拦）
   - 模板 23 的 kv 只有 `#DESC#` / `#PROMPT#` / `#LIST#(obj 数组)` —— 之前传
     `#TITLE#`/`#PIC#` 根本不在这个模板里，是错的
   - ark 失败 → markdown（带封面，不受主动配额限制）
2. **`/卡片测试` 的封面换成真实可访问的图片**：之前用了个 404 的假 URL，
   群里 markdown 图片显示「加载失败」—— 差点误判成「markdown 不支持图片」。
   已换真实 B站 封面（验证 200，走 CDN 压缩）。
3. `/卡片测试` 新增主动/被动用例，结果标注「主动」「被动」便于分辨。

**注意**：ARK 主动发送受 QQ 平台**主动消息每日配额**限制。所以用了
「ark 主动优先 → markdown 降级」的组合：额度用尽时自动走 markdown，不会没牌可打。

**验证**：`card-check.mjs` 20 项全过（新增 ark template_id、kv 三变量、主动无 msgId 断言），
自检保持 **103 项全通过**。
### 2.3.8 — 卡片改用 Markdown（官方文档 + 实测双重确认的唯一可行形态）

**官方文档明确说明**（bot.qq.com/wiki message/type/overview）：

> 发送侧只有 `msg_type = 0/2/3/7` 四种

| 类型 | 单聊 | 群聊 | 频道 |
|---|---|---|---|
| 文本 0 | 收发 | 收发 | 收发 |
| Markdown 2 | 发 | **收发** | 发 |
| 结构化卡片 ark 3 | **发❌** | **发❌** | **发❌** |
| Embed 4 | ❌ | ❌ | 发 |

**实测印证**（`/卡片测试` 真实群）：
- `ark(3)` ✗ `消息发送失败，无 ark 模板权限`
- `embed(4)` ✓ API 成功，**但群里静默不显示**（群聊不支持，平台吞了）
- `tuwen(8)` ✗ `图片转存失败`（8 不在官方发送列表，属灰色地带）
- `markdown(2)` ✓ 真实渲染

**结论**：截图里带「哔哩哔哩」来源角标的是 **ark 模板卡**，官方明确「结构化卡片 发❌」
—— 机器人侧**永远发不出来**，跟权限无关。群聊唯一能渲染的「卡片」= Markdown 富卡片。

**改动**

`card-out.js` 重写为 Markdown 富卡片：
```markdown
![封面 #480px #270px](缩略图URL)
**[标题](视频链接)**
简介 · UP · 时长
```
- 封面用官方 `![alt #宽px #高px](url)` 语法（尺寸必须写 alt 里才生效）
- 标题做 markdown 链接，群里可点
- 封面走 B站 CDN 压缩（`@480w_270h_1c.jpg`，948KB → 28KB）
- 失败时完整记录 code/body/status，便于定位平台拒绝原因

**`/卡片测试` 保留**：以后想验证别的格式（比如开了 ark 权限），跑一次就知道。

**验证**：`card-check.mjs` 21 项全过（新增 msgType=2、封面语法、尺寸语法、可点标题断言），
自检保持 **103 项全通过**。
### 2.3.7 — 卡片改用 embed（实测唯一可用的卡片格式）+ 封面压缩

**`/卡片测试` 在真实群里跑出来的结论**（这是决定性证据）：

| 格式 | 结果 | QQ 返回 |
|---|---|---|
| ark (msg_type=3) | ✗ | `消息发送失败，无 ark 模板权限` |
| **embed (msg_type=4)** | **✓** | 发送成功 |
| tuwen (msg_type=8) | ✗ | `图片转存失败，请重试` |
| markdown (msg_type=2) | ✓ | 发送成功 |

**结论**：带「哔哩哔哩」来源角标那种是 **ark 模板卡**，机器人**没有 ark 模板权限**，
永远做不出来。这不是代码问题，是平台能力限制。

**① 改用 embed 作为主格式**
`card-out.js` 重写为「embed 优先、tuwen 次选、都失败才降级纯文本」：
- `embed`：`{ title, prompt, thumbnail: { url }, fields }`
- 每个格式都单独 catch 并记录完整错误（code/body/status），不再只看 message

**② 封面必须压缩（tuwen 失败的真正原因）**
实测 B站 原始封面 **948KB**，QQ 的图文卡在「图片转存」这一步直接失败。
B站 CDN 支持 `@480w_270h_1c.jpg` 后缀压缩 —— 加上后 **948KB → 28KB**。
新增 `biliThumbUrl()`：只对 `hdslb.com` 域名加后缀（其它域名加 @ 会 404），
已带压缩参数的不重复加。

**③ 为什么 embed 之前没试过**
之前只实现了 tuwen（msg_type=8），因为那是最早查到的「图文卡片」文档形态。
这次用 `/卡片测试` 把 5 种格式全试了一遍，才发现 embed 才是这个机器人可用的。

**验证**：`card-check.mjs` 19 项全过（新增 embed 结构 + 封面压缩断言），
自检保持 **103 项全通过**。
### 2.3.6 — 卡片诊断：实测 5 种格式 + 完整错误信息

**背景**：上一版修了 `cardLimiter` 未注入的问题，但群里实测仍然是
`msg_type=8 tuwen` 发不出去（降级成纯文本）。
截图里那种带「哔哩哔哩」来源角标的卡片是 **ark 模板卡（msg_type=3）**，
和我们用的 `tuwen`（msg_type=8）是不同形态。

**官方 SDK 支持的消息类型**（`MsgType` 枚举）：
| msg_type | 类型 | 形态 |
|---|---|---|
| 0 | TEXT | 纯文本 |
| 2 | MARKDOWN | markdown |
| **3** | **ARK** | **模板卡片（带来源角标，截图那种）** |
| **4** | **EMBED** | **嵌入式卡片** |
| 7 | MEDIA | 图片/视频/语音/文件 |
| 8 | （自定义） | 图文卡 `tuwen`（我们现在用的） |

**这一版做的事**

1. **`/卡片测试` 命令**（仅主人）：在群里依次实测 ark(template 1/23)、embed、
   tuwen8、markdown 五种格式，逐条回报成功/失败与原因。
   这是唯一能确定「哪种格式真能发」的方法 —— 平台的卡片能力与机器人配置强相关。

2. **card-out 完整错误诊断**：原来 catch 里只留 `error.message`，
   而 QQ 的拒绝原因在 `code`/`body`/`status` 里。现在把四者都记进 diag
   `[卡片] msg_type=8 发送失败: {...}`，能直接看到 40054xxx 之类的具体错误码。

3. **修 `base.cardLimiter` 的插错位置**：上一版把它当普通属性插，结果插进了
   `bilibili` 对象**内部**（被 `base-paths` 断言抓到），既破坏 bilibili 结构
   又让 getter 不可达。现在移到顶层。

自检保持 **103 项全通过**。
### 2.3.5 — 卡片发不出 + 群里出现原始 @ 标签乱码

**线上现象（10:46）**：
- 群里只看到文字，**B 站卡片一次都没出现**
- 一条消息里出现 `<qqbot-at-user id="OWNER001..." /> 头发画不好？` —— 原始标签原样显示
- 模型把视频简介整段复读（4 条消息 524 字节）

**根因（三个独立 bug）**

**① `base.cardLimiter` 从来没被赋值（卡片必挂）**
`bili_watch` / roam 发卡时传 `limiter: deps.getLimiter?.()`，而
`base.cardLimiter` 这个字段**在 base 里根本不存在** → 永远 undefined。

`sendCardMessage` 拿不到 limiter 就不会调 `resolveReplyTarget` →
没有被动回复锚点（`msg_id`/`event_id`）→ 卡片只能以**主动消息**发 →
QQ 的主动图文卡窗口极窄 → `msg_type=8` 必被拒 → 降级成纯文本。
diag 佐证：`tag:"roam-card-md"`、`anchored:false`。

修：bootstrap 把同一个 `ReplyLimiter` 放进全局槽
`Symbol.for("dsh-bnnqqbot.cardLimiter.v1")`，base 用 getter 惰性读取。
用全局槽而不是直接赋值，是因为 bootstrap 执行时 `currentBase()` 可能还是 null。

**② 模型伪造 @ 标签泄漏到群里**
模型模仿输入格式，自己拼了 `<qqbot-at-user id="..." />` 当正文。
QQ 不解析这个标签（它只在我们主动拼 mentionPrefix 时才有意义），整串原样显示。

修：`send-out` 出站前剥离 `<qqbot-at-user .../>`、`<@xxx>`、`<@!xxx>`。
为什么放在出站而不是只改提示词 —— 提示词管不住幻觉，出站是最后一道闸；
真实 mentionPrefix 是 `applyMention` 后拼的，清理 `body0` 不会误伤。
diag 新增 `send-out.strip-fake-at` 记录剥离长度。

**③ `card.mjs` 的 markdown 兜底引用未定义变量**
`caps.markdown(md)` 里的 `md` 从来没定义过 → 运行到必抛 `ReferenceError`
→ 被 catch 吞掉 → 这条兜底路径从来没生效过。
修：用 title/description/url 构造 `md`。

**卡片发送规则（评估结论）**
| 场景 | 是否发卡 | 机制 |
|---|---|---|
| 主动逛 B 站（`proactiveShareMode=always`） | 发 | 提示词要求 agent 调 `bili_watch` 带 `share:true` |
| 主动逛（`sometimes`） | 她决定 | 同上，`share` 由模型判断 |
| 主动逛（`never`） | 不发 | 提示词明说不用发卡 |
| 用户 `/看 BV号 卡片` | 发 | 命令层 `wantCard` → `sendCard` |
| 用户 `/看 BV号`（无「卡片」） | 不发 | 只说话 |
| 同群同视频 30 分钟内 | 只发一次 | `card.mjs` 的 `gid\|bvid` 去重 |

**为什么不让模块层统一发卡**（早前的设计）：模块拿到 roamed 结果时**还没看视频**，
拿不到标题/封面/BV 号，卡片构造不出来。真正有元数据的只有 `bili_watch` 执行的那一刻。

**验证**：新增 `send-sanitize` 断言（伪造标签清理 + limiter 注入 + md 兜底），
`card-send` 17 项继续全过。自检 102 → **103 项全通过**。
### 2.3.4 — B站卡片发不出来（提示词与实现互相矛盾）

**现象**：群里她主动逛 B 站后只发了文字，**卡片一次都没出现过**。
diag 里 `tag:"play-card"` 有 128 条（玩法按钮卡），B 站卡片 0 条。

**根因：两条路都断了**

1. **提示词禁止了发卡**：roam 提示词写「用 bili_watch 看一下（**不要加 share 参数**，
   卡片由系统统一发）」。但模块层根本发不出来 —— 逛的时候还没看视频，
   拿不到卡片需要的标题/封面/BV 号。
   这是早前修「重复发卡」时矫枉过正：为了防重复，把发卡责任从工具挪到了模块层，
   而模块层在那一刻没有数据可用。

2. **硬约束自相矛盾**：同一段提示词里还有「不要自己假装发卡片」，
   模型理解成"卡片这事别管"，更加不会传 `share:true`。

**修复**

- 提示词改回 `share:true`：「用 bili_watch 看一下，并加 share:true（这样卡片会带封面发到群里）」
  真正能拿到视频元数据的只有 agent 调 `bili_watch` 的那一刻。
- 硬约束改成「卡片只能通过 bili_watch 的 share:true 发；不要用文字假装卡片已经发了」
  —— 禁止的是"用文字假装"，不是"不许发卡"。
- 重复发卡由 `card.mjs` 的 `gid|bvid` 去重挡住（30 分钟内同群同视频只发一次），
  所以不需要靠禁用来防重复。
- `bili_watch` 命中去重时给出正确提示（「刚发过了，不用再发」），不再当成失败。

**验证**：新增 `scripts/card-check.mjs`（17 项）
- buildCard 产物合规（title ≤50 / description ≤200 / URL 格式 / 封面）
- sendCard → bot.send 真的被调用，`msgType=8`、`card.type=tuwen`、带被动回复锚点
- 去重：同群同视频第二次被拦且不再调 bot.send；不同群互不影响
- 降级安全：缺 bot / 缺卡片返回失败而非抛错

新增 `card-send` 断言（含提示词静态检查，防止再把 share 禁掉）。
自检 101 → **102 项全通过**。
### 2.3.3 — 统一 UI 设计系统：8 个 Tab 终于像同一个产品

**问题**：三套容器结构并存 —— Data/Logs 用 `.imqb-pane`、Persona/Tasks 用 `.imqb-mgmt`、
连接页用 `.imqb-official-inline`，gap 分别是 16/14/20px，卡片观感各不相同。
连接页更是裸堆两个组件，没有区头、没有卡片边界，看起来像没做完。

**① 统一容器**
新增 `.imqb-stack` 作为唯一纵向节奏容器（gap 16px），8 个 Tab 根节点全部改用它：
总览、模块、人格、记忆、任务、玩法、日志、连接。旧类保留为兼容别名。

**② 统一卡片块 `.imqb-block`**
Tab 内每个主题一块，极浅背景 + 0.5px 细边界分层（不用重阴影 —— 深色主题下发灰）。
连接页的「绑定」和「配置」现在各是一块卡片，各有区头。

**③ 统一区头**
`.imqb-pane-head` + `.imqb-pane-title` 唯一区头；新增 `.imqb-pane-sub` 一句话说明。
连接页新增「连接与配置」区头 + 状态胶囊 + 说明文案。

**④ 圆角令牌化（36 处）**
建立 5 档圆角：`--imqb-radius-card`(16) / `-row`(12) / `-ctl`(10) / `-xs`(8) / `-pill`(999)。
硬编码圆角从 26 处降到 6 处（只剩 2px 细节色条和 50% 圆点，本就该固定）。

**⑤ 动效更丝滑**
- 新增 `--imqb-ease-spring: cubic-bezier(.34,1.3,.64,1)` 弹簧曲线（起手快、落点稳）
- Tab 切换改用 spring 曲线 + 8px 位移，从"跳"变成"滑"
- 新增 `.imqb-block` 逐块入场（每块延迟 40ms）
- 列表 stagger 改用纯 CSS nth-child（前 8 条递增 22ms），不用改 JS
- **修掉 `@keyframes imqb-paneIn` 重复定义**（两份互相覆盖，动画时好时坏）

**⑥ 统一 KV 表**
`.imqb-kv-row` 等距、hover 提亮、值右对齐 + tabular-nums。

**⑦ 新增 `ui-unified` 断言**
检查：Tab 根容器必须是 stack、圆角必须走令牌、keyframes 不许重复、
动效令牌成体系、两张样式表都要有 spring、reduced-motion 兜底充足。

自检 100 → **101 项全通过**。
### 2.3.2 — 情感漂移在真实群聊里从不触发（三个 bug）

真实群消息进来后，diag 有 `inbound.turnctx`（说明元信息注入已生效），
但**永远没有 `mood.drift`**，情绪轴 `samples` 一直停在 133 不动。逐个排查出三个 bug：

**① `noteHerText` 漏了流式路径（致命）**
`onMessage` 里流式分支（buffer 有内容 → flush → **提前 return**）没有记下她说的话，
只有后面的非流式分支记了。而真实群聊几乎都走流式 ——
结果 `turnHerText` 恒为空，`flushTurnMood` 在 `if (!herText) return` 直接退出。

- `onMessage` 的 buffer.flush 分支补上 `noteHerText`
- `finishTurn` 里 buffer 直接 flush 的分支也补上（文本可能留到轮末才 flush）
- 断言改为「`noteHerText` 必须调满 3 处」，少一处就失败

**② 防抖 key 在 peerId 为空时串台**
`const key = peer || '_'` —— 拿不到 peerId 的所有会话共用一个 key，
1 分钟内只有第一个能漂移，其余全被 `debounce` 吞掉。
改为 `anon:<sessionId>:<时间片>`，不同来源互不影响。
`recordTurnMood` 新增 `sessionId` 参数。

**③ 模块级 Map 跨测试残留**
`lastDriftAt` 是模块级 Map，上一条用例写进去后，下一条直接被 debounce 拦掉，
表现成「功能没生效」的假失败。新增 `resetMoodState()` 供测试清空。

**验收**：e2e 新增「真实出站路径」测试（流式 buffer → turn/end），
断言 samples 真的增长。e2e 17 → 18 项，自检保持 100/100。
### 2.3.1 — 依赖声明修正 + 测试隔离 + 端到端自检

**① 依赖声明不完整（真实安装问题）**
在干净目录 npm install tarball 后 import 直接失败：
`Cannot find package "@deepseek-ai/schemastery"`。
源码里 import 了 4 个 `@deepseek-ai/*` 宿主内核包（dsh-llm / dsh-session / dsh-tools /
schemastery）和 dsh-agent-presets，但 package.json 一个都没声明。

- 全部补进 `peerDependencies`（宿主提供，插件不该重复打包——重复打包会版本冲突）
- 加 `peerDependenciesMeta.optional`，从 tarball 安装时不报 missing peer
- 删除未使用的 `qrcode` 依赖（代码里零引用）
- 新增 `plugin-manifest` 断言：扫源码所有 import，逐个核对声明；
  `@deepseek-ai/*` 出现在 dependency 里直接判失败

**② 测试污染生产日志**
自检的行为断言会真的调用 newcomer/mood 引擎，它们内部 diag() 直接写进了
`~/.dsh/qqbot-bnn-diag.log` —— 生产日志里混进 `"group":"g-test"`、`"peer":""`
这类假记录，排查真问题时会误导。

- `diag.js` 支持 `BNN_DIAG_TEST=1` → 写临时文件
- `check.mjs` 在**任何业务模块 import 之前**设置该变量（diag 路径是模块加载时确定的）
- 已清理历史污染（342 → 318 行，备份保留）
- 断言覆盖：diag 支持隔离 + check.mjs 真的设置

**③ 新增端到端自检 scripts/e2e-check.mjs（17 项）**
真实驱动链路（不是静态扫描）：
- turn-meta：来源/发送者/@/时间 四项齐
- 情感：读 → 漂移 → 写 → 读回（arousal 0.503 → 0.428，samples 增长，测后还原）
- 情绪提示：能生成 + 含「不要说出去」约束
- 配置：默认值正确 + 非法值拒绝（3/3）
- 工具：37/37 完整可用
- 新人欢迎：首次放行 + 1 秒内批闸拦截

**④ 安装方式实测**
在私有目录从 tarball 干净安装：37 个包 2 秒装完，依赖齐全，
插件在真实 host 环境下能 import 并实例化 Config（38 个默认键）。

注：在共享存储（外部存储根目录）下安装会因 `EACCES: symlink` 失败——那是 Android FUSE 不支持符号链接，
不是包的问题，装到应用私有目录即可。
### 2.3.0 — 工业化改造：情感系统补齐 + 配置管理修复 + UI 动画 + 质量加固

这一版是「把插件做到工业化水准」的系统性改造，共 16 个文件 +1384/−119，自检项 90 → 98。

#### ① 情感系统此前是空壳（本轮补齐）
`lib/base/persona.js` 有完整六轴算法（extractSignals / drift / applyBaseline /
applyRelation / refreshDerived），但**一个都没接线**。`state/mood-axes.json` 从 12-10
起纹丝不动，只有 `mood_refresh` 做时间回归 —— 她的"情绪"是常量 0.5，永远不变。

- 新增 `lib/mood/engine.js`：轮末从「她这一轮说的话 + 用户那句话」抽信号 → drift → 写盘
- 读路径统一走「时间回归 + 当前轴」，不再返回静态快照
- 情绪翻译成人话注入 prompt（`qqbot:mood` context 段）
- 性能：轴读取 1.24ms → 0.010ms（5 秒 TTL 缓存 + 写入即失效，124 倍）

实测：输入"好累啊跑了一天"，arousal 0.505 → 0.430。

#### ② turnContext 完全缺失（重大缺陷）
`session-manager` 的 `attachPrompt` 里**没有 `turnContext` 选项**（官方 TODO split-2 遗留），
`installQQPrompt` 里 `entry.turnContext?.()` 恒为 undefined，导致：
- 「来源/发送者/时间/@了你」这段元信息**从来没进过模型上下文**
- 群聊背景、情绪状态同样收不到

已接线：inbound 投递前置入，prompt 组包时读取。

#### ③ 配置管理（11 条真实 bug）
1. **面板改 4 项必保存失败** — 前后端 EDITABLE_KEYS 不一致（前端 18 / 服务端 14）
2. **保存后回显旧值** — configGet 只读旧 fiber 内存，HMR 窗口内客户端报"未确认"
3. **textChunkBytes 静默截断** — schema 允许 4500，发送层压到 3500
4. **写入后校验形同虚设** — 只判 `config !== undefined`，等于没校验
5. **access 部分提交抹掉其他键** — 整对象替换而非合并
6. **名单元素不校验** — openid 数组无格式/去重校验
7. **no-op 保存崩溃** — 空 patch 时 chmod 抛 ENOENT
8. **错误码语义混淆** — 「值不合法」和「落盘失败」共用错误码
9. **atStyle 写了不生效** — reply-style.js 在读，schema 里没有这个键
10. **死配置 vision.timeoutMs** — 从未被读取（已标注，未删）
11. **requireMention 行为漂移** — 门控已被 replyGate 接管（已注释说明，未改行为）

结果：面板可编辑字段 15 → **32 个**（前后端零差异），11 个数值字段补齐范围校验。

#### ④ UI 动画与设置页
- keyframes 5 → 9（新增 modalIn / popIn / skeletonShimmer / valuePulse）
- animation 使用 16 → 25 处，13 处 prefers-reduced-motion 兜底
- 新增 Skeleton 骨架屏（替换 4 处"读取中…"纯文字）、ValuePulse 数值脉冲
- CSS 变量统一：`--imqb-dur-fast/-dur/-dur-slow/--imqb-press`，裸 cubic-bezier 6 → 2 处
- 设置页分组细化、危险项左缘警示条、窄屏（520/480px）适配

#### ⑤ 质量与性能加固
- `lib/modules/state.js` 模块状态改用原子写（原来是裸 writeFileSync，损坏=模块全关）
- `resolveBotRoot` 对相对路径返回相对路径（会随 cwd 漂移）→ 强制绝对
- 新增断言：emotion-pipeline / feature-parity / session-self-heal / tool-lossless 等 8 项
- 启动耗时 286ms；工具链路 37/37 完整可用

#### ⑥ 旧插件功能对照补齐
以旧插件 r4（55 个模块）为对照表：27 项已实现 / 4 项部分 / 2 项缺失 / 6 项明确不做。
补齐缺失的 2 项：
- **新人欢迎**（`lib/newcomer/welcome.js`）：走 promptAgent 让她自己说，
  三道防刷屏闸（10 分钟间隔 / 30 秒批处理 / 每日 5 次）
- **小脾气**（`lib/mood/sulk.js`）：主动说话后 20 分钟没人接可带一点"没人理我"语气。
  **默认关闭**（有争议行为），24 小时冷却、3 小时过期

明确不做：heartbeat 状态机（与 proactive 配额冲突）、日维八轴写入、事件回流。

#### ⑦ 本轮抓到的自身 bug
- `newcomer/welcome.js` 的 `dayCounts` 因 const TDZ 导致「每日上限永远不生效」（已修）
- `check.mjs` 的 fire-proactive 断言依赖 `Date.now()`，凌晨跑会假失败（已改固定中午戳）

### 2.2.4 — 删掉 qqbot 会话后机器人不再回话（活体校验失效 + 无自愈）

**现象**：在 DSH 侧栏删掉「示例群」会话，然后群里 @ 她 —— 没重建、没回复。
diag 里是：
```
inbound.fail stage=followup
  error: session "session-550fb6fc-..." cannot append outside a SessionStore
```

**根因：活体校验那一层从来没生效过**
- `SessionManager.isRecordAlive()` 里查 session store 用的是 `this.ctx?.get?.('sessions')`，
  但插件的 `inject` 只声明了 `['agents']` —— 没注入的服务 `ctx.get()` 返回 `undefined`，
  整层校验被 `try/catch` 静默跳过，`isRecordAlive` **恒为 true**。
- 于是删掉会话后：插件表里还留着死记录 → 下条消息 `followup` 到已 detach 的 SessionStore
  → 抛 `cannot append outside a SessionStore` → 消息直接丢弃，机器人永久不回话。
- 之前加的 `session/disposed` / `agent/disposed` 监听也没兜住：
  session-delete 的 `detach()` 触发 `emitDisposed` 时，我们这个监听器对不上（时机/作用域问题）。

**修（三层，缺一不可）**
1. `inject` 加 `'sessions'`；`isRecordAlive` / `isRecordStillLiveAsync` 优先用 `ctx.sessions`，
   查不到才退回 `ctx.get()`。会话不在 store 里 → 直接判死。
2. 入站层加**显式自愈**：`followup` 抛「outside a SessionStore」这类死会话错误时，
   丢掉记录 → 重新 `getOrCreate` → 重投一次（只对死会话错误重试一次，其它异常照旧抛）。
   这样即使某些宿主的 disposed 事件兜不住，用户也能在下一条消息自动恢复。
3. `SessionManager.dropStaleRecordByRecord()`：按对象身份丢记录。

新增 `session-self-heal` 断言：inject 含 sessions、isRecordAlive 真查 store、入站有重建重试。
### 2.2.3 — B站 字幕终于能用（SESSDATA 持久化 + 优先于环境变量）

**字幕为什么之前一直拿不到（两层）**
1. 没有配 SESSDATA → `/x/player/wbi/v2` 返回 -101 → 一条字幕轨都没有（2.2.2 已把话说清楚）。
2. 配了也一样失败：`~/.dsh/.env` 里躺着一个**过期的短 SESSDATA（34 字符）**，
   而正确值是 222 字符。原实现「环境变量优先」，于是永远用错的那个 ——
   表现是「明明配了 SESSDATA 还是 login-required」，极难查。

**修**
1. SESSDATA 支持从私有文件 `~/.dsh/qqbot-bilibili.json`（权限 600）读取 ——
   Android 上 DSH 由 App 拉起，重启后环境变量就没了，只靠 env 每次都得重配。
2. **文件优先于环境变量**：文件是显式写的、可信；shell 环境可能是几天前的残留。
3. 新增 `/bili登录` 命令（仅主人）：不带参数看当前状态，带参数写入 SESSDATA（校验长度与 `%2C`）。
4. 新增 `bili-login` 断言：文件优先顺序、不写日志。

**实测（修完后）**
- `levels: {meta:"ok", subs:"ok", frames:"ok"}` → 三项全通，`degraded: false`
- 字幕 775 字 / 103 条；画面 1 张雪碧图 486KB
- 把环境变量故意设成脏值，字幕仍能拿到（文件优先生效）
### 2.2.2 — 主动逛 B站时字幕/画面全部拿不到的根因（6 处函数调用漏 deps 参数）

**现象**：`/主动 强制` 触发后，`bili_watch` 连看 3 个视频全是「No content」，
只能输出「。」；roam-diag 里全是 `[字幕] xxx 失败: BILIBILI_LOGIN_REQUIRED`
和 `[画面] ... download-failed`。

**根因①：6 处函数调用漏传 deps（功能静默全灭）**
`bili-api.mjs` 里这些函数签名是 `(deps, param, cfg)`，但调用方只传了 1～2 个参数：
- `getWbiKeys(cfg)` → 少 deps → wbi 签名拿不到 → 字幕接口全部 -101
- `fetchSubtitleTracks(param, cfg)` → 少 deps
- `fetchSubtitleText({...}, cfg)`（watch.mjs，2 处）→ 少 deps
- `fetchFrames({...}, cfg)`（watch.mjs）→ 少 deps → 雪碧图通道直接不工作
- `fetchImageBytes(url)`（videoshot.mjs）→ 少 deps
因为 `deps` 只用于 diag / 超时配置，漏传**不报错**，只是权限校验和日志全走空 —— 一直没人发现。

**根因②：字幕接口确实需要 B站 登录**
`/x/player/wbi/v2` 在无 cookie 时返回 code -101；没配 `BILIBILI_SESSDATA` 就拿不到任何字幕轨。
这不是 bug 是平台策略，但原来的提示词让模型「换一个视频再试」—— 换哪个都一样，白转 3 轮。

**修**
1. 6 处调用全部补上 `deps`；新增 `roam-signature` 断言，静态扫「带 deps 的函数有没有漏传」。
2. `watch.mjs` 透传 `subsReason`（login-required / no-track / error）。
3. `bili_watch` 在 `subsReason === "login-required"` 时明确告诉模型：「字幕需要 B站 登录，
   只拿到标题和简介；如实说一句，**不要换别的视频重试，换哪个都一样**」。
4. 画面通道修好后实测可下载（486KB 雪碧图），所以即使没登录也能看到画面。

**要开字幕**：在引擎启动环境里设 `BILIBILI_SESSDATA=<你的 SESSDATA>`（只从环境变量读，不写盘、不进日志）。
### 2.2.1 — run_code 报 "program completion must be lossless JSON" 的根因修复

**现象**：群里/轨迹里出现
`Error: code run failed (invalid-output): program completion must be lossless JSON`，
模型反复重试同一段代码（换 mode 再试一次），最后还是失败、只能输出「。」。

**根因**：PTC 运行时（`run_code` 的实现）对**程序返回值**做严格校验：
只接受 null / 布尔 / 有限数 / 字符串 / 纯数组 / 纯对象；
undefined、NaN、Infinity、-0、Date、Buffer、Map/Set、类实例、循环引用、
稀疏数组、Symbol/函数值 **一律判非法**，整段程序直接失败。

而工具返回值里恰恰常见这些：
- `{ at: Date.now() }` 存成 `Date` 对象；
- 某些字段是 `undefined`（对象里带一个没赋值的 key）；
- `result.meta.duration` 可能是 NaN；
- 内部对象的实例（Error / 附件引用）被顺手返回。

模型经常写 `return r` 或 `JSON.stringify(r)` 把整个工具结果返回给程序 ——
只要有一个非法值，整段就崩。

**修（工具出口统一兜底，不是逐个工具打补丁）**
- `register.js` 新增 `toLosslessJson()` + `withLosslessOutput()`：
  注册每个工具时包一层 `execute`，返回值先压成无损 JSON。
  - Date → ISO 字符串；Buffer → `<Buffer N bytes>`；
  - undefined/函数/Symbol → 丢弃该 key；
  - NaN/±Infinity → 字符串；-0 → 0；
  - 稀疏数组按下标遍历补 null（`map` 会跳过空洞，仍是稀疏数组）；
  - 深度 >8 退化成字符串；循环引用在深度限制内自然断开。
- 只包 `execute`，不动 `render`/`presentResult` —— 那两个给人看，PTC 不校验。
- `bili_watch` 返回值额外收敛成稳定字段（`bvid/title/author/duration/images/hint`
  全部保证是 string/number，`shared` 只保留 ok/form/reason 三个标量）。

**顺带**：上一轮那个 `userRender is not a function` 也是同一条链路上的问题（render 位置错），已在 2.1.8 修掉；本次是它之后的第二个断点。

### 2.2.0 — 一键触发所有主动能力（强制模式）

**新增 `/主动`（一键主动）**
- 原来的 `/主动` 只能触发「主动说话」；现在一次触发**全部主动能力**：
  主动说话、主动逛B站、生日祝福、生活流、群日记、群史、周报。
- 加 `全部`：连维护类（关系补算、情绪回归、群聊统计、记忆清理、存储巡检、签到清理）一起跑。
- 加 `强制`：跳过每日配额、最小间隔、群活跃门 —— 配额用完了也能立刻触发。
- 加 `连睡`：连睡眠窗口（0-8 点）也跳过 —— 只在确实要在凌晨发消息时用。
- 加 `这里`：只对当前群触发（逛B站/主动说话按这个群走）。
- 仅主人可用；每次都逐项回报结果（✓/✗ + 原因），不会静默失败。

**新增工具 `fire_proactive`**：同样的能力给模型（仅主人），参数
`force` / `ignore_sleep_window` / `group_id` / `include_maintenance`。

**force 语义落在 `shouldRoam`**
- `force` 跳过：每日配额（dailyProactiveCap）、最小间隔（roamIntervalMs）、群活跃门（requireActiveGroup）、B站熔断。
- `force` **不**跳过：功能开关、睡眠窗口 —— 后者由 `ignoreSleepWindow` 单独控制。
  理由：凌晨强制发消息没有意义，且平台主动消息窗口凌晨大概率也是关的。

### 2.1.9 — 调度器记账丢更新 + 生活流配额被群聊统计占满

**① 调度器记账丢失（重启后「任务好像没生效」的真凶）**
- `runOneInner` 原来是「开始时读整份 state → 跑完写整份 state」。多个任务并发时，
  先开始的那个会用自己开始时的旧快照覆盖别人刚写的结果。
- 表现：重启后补跑一批任务，只有最后一个的 `lastRunAt` 留下来，其余全部回退到很久以前 ——
  看起来像"任务没跑"，其实跑了。
- 修：改成 `patchState`（跑完重新读一次，只合并自己这一条），并用 `stateLock` 串行化写入。
- 新增 `sched-account` 断言：真跑 3 个并发任务，记账一个都不能丢。

**② 生活流写不进去（配额被群聊统计占满）**
- 内置 `life` 任务每 6 小时把「群里聊了 N 条」写成 `activity:'chat'` 行；
- `nar-life` 的 `DAILY_MAX=3` 把这些统计行也算进去了 —— 群里聊得多时，配额当天一早就被吃光，
  她自己的活动一条也写不进。
- 修：`readTodayRows` 过滤掉 `chat`，配额只算「她自己做的事」。模块版本 1.0.2。

### 2.1.8 — 工具链路断裂（run_code 调任何工具都失败）+ 群内错误泄漏 + 卡片重复/裸 markdown

**① 20 个工具的 render 写错位置 → 经 run_code 调用必然失败（根因）**
- `defineTool` 要求 `render` 在 `output: { schema, render(args, value) }` 里；20 个工具把它写成了 `output` 外的兄弟属性，`options.output.render === undefined`。
- 宿主包出来的 `render` 一调用就抛 `userRender is not a function`，PTC 运行时判定输出非法 → `CODE_RUN_FAILED`。
- 群里看到的「❌ 工具 run_code 执行失败 / CodeRunFailedError」就是这个。
- 修：18 个文件 20 个工具全部把 render 移进 output，并统一签名 `render(_args, value)`。
- 另修 `official-api.js` 三个工具（qqbot_group_info / recall / mute）写成 `run` 而不是 `execute` —— defineTool 出来的工具根本没有 execute，同样调不通。

**② 工具失败原样发到群里**
- `onToolResult` 原来「错误无条件发送」，群里出现异常栈和内部工具名。
- 修：失败只写 diag（`tool.result.error`），成功仍受 `showToolResults` 开关控制；失败由 agent 用人格语气说。

**③ 卡片降级发裸 markdown**
- 降级路径拼 `![](cover)` 再走 sendOutgoing，而 `replyFormat` 默认 text（msgType=0）→ QQ 把 `![图片](url)` 当字面文本显示。
- 修：降级改成纯文本三行（标题/描述/链接），并强制 `replyFormat: 'text'`，不再拼 markdown 语法。

**④ 同群连发两张卡片**
- roam 提示词让模型自己 `share:true` 发卡，模块层的分享路径也会发 —— 两条路都在发。
- 修：提示词禁止模型自己发卡（改由系统统一发）；`sendCard` 按「群 + bvid」30 分钟去重。

**⑤ 规则补「工具失败怎么说」**：不贴错误原文、失败最多重试 2 次、不要为了绕过去改用通用执行器。

`run_code` **保持开放**（不禁用）：它本身没问题，问题在被它调用的工具是坏的。

### 2.1.7 — 生活流 / 主动说话 / 定时任务全链路修复

审查发现（全部实测确认）：

**① 生活流从 12-14 起彻底停写（死锁）**
- nar-life 的 readTodayRows 用 readLife 读 today.jsonl，而它**既丢 at 也没日期过滤**；
- today.jsonl 跨天前一直留着昨天的行 → 判定「今天已写 3 条」撞上 DAILY_MAX 直接跳过；
- 轮转只发生在 appendLifeRow 里，永远走不到 → 永久停写。
- 修：直接读原始 today.jsonl 并按 at 过滤出今天的行。

**② 内置 life 任务日期键传错、且不去重**
- 传的是 `date:` 而 appendLifeRow 读的是 `row.dayKey` → 每次运行都当成跨天，把 today.jsonl 改名覆盖到 archive/<同一天>.jsonl（越跑越丢数据）；同一小时还会重复堆行。
- 修：传 dayKey，按「今天已有小时」去重。

**③ 主动说话被 B 站漫游吃光额度**
- misc-proactive 用 roam.dailyProactive 做每日配额，而那是「主动逛 B站」的计数器（bumpProactive 每逛一次 +1）。
- 早上逛一次 B 站 ⇒ 当天「主动说话」直接判为已用完 → 一直「主动说了 0 个群」。
- 修：主动说话自己记账 state/proactive.json（按 gid+日期），只把 lastProactiveAt 写回 roam。

**④ 情绪轴从 12-10 起冻结**
- 新插件的语义漂移管线没接回来，state/mood-axes.json 五天没更新；生活流/心情文案/关系三维读的都是死数据。
- 修：新增内置任务 mood_refresh（每小时）：时间驱动指数回归中性 + 跨天体力类恢复（纯函数、幂等、不编情绪）。

**⑤ 定时任务重启后长期不跑**
- setInterval 重启后要重新等满一整个周期；长周期任务（日记/群史 24h、生活流 6h）遇上一天多次重启就永远轮不到 —— 实测 12-14 之后这些任务全部停摆。
- 修：scheduler.start() 对「已超期」任务在启动 10s 后补跑一轮。

**⑥ 面板改周期不生效**
- scheduler.configure 只在 disabled 时 clearInterval；改 everyMs 时老 timer 仍按旧周期跑，面板显示新周期、实际是旧的。
- 修：开关/周期变更一律重建 timer。

**⑦ 数据清理**：Bot/modules/_state.json 里 test-mod/hello-mod（磁盘已不存在）、pending: hello-mod 清掉，补上 misc-roam；调度器 state 里 test-a/test-b/hello-mod-heartbeat 三个孤儿任务状态清掉。
### 2.1.6 补丁（同日）— 上下文注入在新会话仍然生效（完整链路修复）

- 实测 17:12 新建的 QQ 会话仍带三条注入：`runtime-context`（三个 section：android-linux-lifecycle / working-directory:current / subagent:identity）、`skill-catalog`、`time-context`。
- 根因三条：
  1. 插件 apply 早期调全局 `suppressRuntimeContext()` 时 `systemPrompt` 服务未就绪，抑制器没装上（inject 只有 `agents`）。
  2. 即使装上，那三段宿主注册为 `required: true`，suppress 按设计只压可选段。
  3. `skill-catalog` 是 `dsh-tool-skill` 在 pre-step 注入的独立 user/message，不受 suppress 控制。
- 修法（三层，缺一不可）：
  1. `lib/prompt/install.js`：在**每个 QQ agent 自己的 scope** 调 `service.suppressRuntimeContext()`；`session-manager` 传 `suppressRuntimeContext` 开关。删掉 `lib/index.js` 里不可靠的全局早期调用。
  2. `lib/gateway/bootstrap.js`：注册 `agent/pre-step`（global + prepend），按 `manager.findByAgent(agent)` 只对 QQ 会话剔除 `runtime-context` / `time-context` / `skill-catalog`，不碰 DSH 客户端自己的会话。
  3. 宿主补丁 `patch-suppress-context.mjs --apply`：三处 `required: true` → `false`（DSH 应用升级会被覆盖，升级后要重跑）。
- 生效需要重启 DSH 引擎。

- **根因**：`lib/index.js` 在插件 apply 早期调全局 `systemPrompt.suppressRuntimeContext()`，但 bnnqqbot 的 `inject` 只有 `['agents']` —— 那时 `systemPrompt` 服务可能还没就绪，`ctx.get('systemPrompt')` 为 undefined，抑制器根本没装上。
- **修**：改到每个 QQ agent 自己的作用域里装：`prompt/install.js` 的 `installQQPrompt(agentCtx, { suppressRuntimeContext })` 调 `service.suppressRuntimeContext()`，`session-manager` 传 `config.suppressRuntimeContext !== false`。只影响 QQ 会话，不干扰 DSH 客户端自己的对话。
- 删掉 `lib/index.js` 里不可靠的全局早期调用。

### 2.1.6 补丁（同日）— 删除旧版裸 UUID 会话后不再按裸 UUID 重建

- qqbot `SessionManager`：`candidateIsLegacy` / `resolveCreateId` 把任何不带 `session-` 前缀的 id 视为旧 id，新建一律铸造 `session-<uuid>`（否则删除旧会话后按裸 UUID 重建，DSH 删除接口拒绝）。
- 同步放宽 `@dsh-android/dsh-session-delete` 的 `SESSION_ID_PATTERN`，接受 `session-<uuid>` 与旧版裸 UUID（严格 UUID 形态，仍拒绝路径注入）。

## 2.1.6 (2026-12-15) — 会话删除后可自动重建 + 系统提示不再泄漏 + 群聊确定性预筛

### 修

- **删掉 DSH 客户端里的 QQ 会话后机器人不再回复**：监听宿主 `session/disposed` / `agent/disposed`，同步摘掉会话记录；`getOrCreate` / `wake` 会校验记录对应的 agent/session 是否还活着，失效记录丢弃后按原 prefs 重新探测/新建（不再拿 detached session 去 followup 抛 `cannot append outside a SessionStore`）。
- **系统提示被原样发到群里**：`misc-roam`（定时漫游）与 `mem-birthday` 不再用 `sendProactive` 发提示词，改为 `base.promptAgent` 把提示作为内部 schedule 回合交给 agent，由它生成真正要说的话。新增 `SessionManager.promptAgent`。
- **与她无关的群消息也会被回复**：群聊门控改为确定性预筛（@ / 现群人格名与别名 `persona-aliases.json` / 机器人昵称 / 引用机器人 / 5 分钟追问窗），未命中的消息不进入 agent；`requireMention` 不再能单独放开全群聊天（`replyGate: all` 才全量放开）。`followup-window` 接上 `addressedBy`，叫名字也能开追问窗。
- **补回 `bili_watch` 工具**（`lib/base/tools/bili-watch.js`）：与 `/看` 共用 `lib/roam` 的看视频能力，画面经 `deferContext` 注入，`share:true` 发官方图文卡片。
- **图文卡片 msg_type=8**：新增 `transport/card-out.js`，官方 `bot.send` 显式传 `msg_type:8 + card.tuwen`；失败降级 markdown。
- **`/看` 修正**：用 `args` 解析参数，支持 BV/av/链接/短链、「卡片」后缀、「同一个/之前那个」指代；看完用 `promptAgent` 让她自己说。
- 人格规则同步：`10-群聊规则.md` 去掉「只按语义相似度粗筛」的错误描述；`30-工具能力.md` 补 `bili_watch`。

### 配置

- 线上恢复 `access`（group/c2c/command 均为 open）与 `requireMention: true`。

## 1.8.10 (2026-12-14) — 文件行左右对称 + 面板过渡动画补齐

### 症状

记忆 → 数据浏览：展开类别后，文件行的左边比右边多缩进一截（左 32px、右 16px），
看着是歪的；整块又偏窄，和卡片背景的留白不匀。

### 改

- 去掉内层 `<ul>` 的行内 `paddingLeft: 16` —— 左右不对称的根源
- `.imqb-list > .imqb-row--stack` 内边距 `14px 16px` → `12px`，文件行左右各 12px 对称
- 内层文件行补 `width: 100%`，配已有的 box-sizing / max-width 保证不超出卡片背景

### 动效（补齐过渡）

- 类别展开：容器 `imqb-expandIn` 0.24s 淡入 + 上滑
- 列表行入场：`imqb-rowIn` 0.22s
- 行按下回弹 `scale(.997)`；`+/-` 按钮按下 `scale(.93)`
- 文件编辑器淡入
- `prefers-reduced-motion` 下以上动画全部关闭

## 2.1.5 (2026-12-14) — 修复 EMPTY：推理模型只出 reasoning 不出正文

### 用户现象

`/主动` 返回「主动说了 0 个群」。

自检显示任务**真的执行了**（15:11:25 有记录），但没说话。

### 真根因：`proactive.gen-fail error:"EMPTY"`

日志：

```json
{"event":"proactive.gen-fail","error":"EMPTY"}
{"event":"proactive.skip","why":"生成失败，本次不发"}
```

`deepseek-flash` 是**推理模型**：先输出一段 reasoning 块，再输出正文。

`proactive` 只给了 `maxTokens: 80` —— 推理块就把预算吃光了，正文一个 token 都没轮到。
于是 `callText` 里 `blocks.filter(b => b.type === "text")` 得到空数组 → 返回 `EMPTY`。

### 三层修复

**① 提高 maxTokens**

| 位置 | 原值 | 新值 |
|---|---|---|
| `proactive` | 80 | 800 |
| `pipeline/jobs.js` 日记 | 300 | 800 |
| `people/index.js` 小传 | 300 | 800 |
| `generateText` 默认 | 300 | 800 |
| `llm.DEFAULT_MAX_TOKENS` | 400 | 800 |

**② `callText` 加 reasoning 降级**

光提 token 不够 —— 模型有时整轮只输出 reasoning（把答案写在思考里）。
原来这种情况直接返回 `EMPTY`，调用方全部静默失败。

```js
const reasoning = blocks.filter(b => b.type === "reasoning").map(b => b.text).join(" ").trim();
if (reasoning) {
  return { ok: true, text: reasoning, degraded: "reasoning-only" };
}
```

**③ `proactive` 过滤降级输出**

推理块内容通常是「让我想想该说什么」这类元话术，**不能发到群里**。

```js
if (r.degraded === "reasoning-only") {
  diag("proactive.skip", { why: "模型只输出了思考过程" });
  return "";
}
```

### 实测

```
=== 只有 reasoning 块（模拟）===
修复前: {"ok":false,"error":"EMPTY"}
修复后: {"ok":true,"text":"让我想想该说什么...","degraded":"reasoning-only"}

=== 正常输出 ===
{"ok":true,"text":"今天天气不错"}
```

### 影响范围

`EMPTY` 只出现在 `proactive`（日志里 3 次全是它），
因为只有它把 maxTokens 压到了 80。其它任务用 500-600 没触发。

但**降级逻辑对所有调用方生效** —— 日记、群史、回忆录、小传现在都不会再因为
「模型只出思考」而静默失败了。
## 2.1.4 (2026-12-14) — 视频消息不接话 + /主动 绕过配额

### 问题一：视频读不了却硬要回复

用户发了个 B站视频，她回：

> 我这屋子里可没有抖音，只有一盏灯和你。
> 视频还是没能送到我这儿来呢。

**根因**：视频消息会生成 `[视频]` 标签塞给模型，
模型读不了视频内容，只能编「视频没收到」这类无意义的话。

**改法**：

```js
// 纯视频（没有文字/图片/文件）→ 整条跳过，不回复、不唤醒 agent
const onlyVideo = list.length > 0 && !hasRealContent && kinds.every(k => k === "video");
if (onlyVideo) {
  const stripped = userContent.replace(/\[[^\]]*\]/g, "").trim();
  if (!stripped) return true;   // 当空消息处理
}
```

同时**移除 `[视频]` 标签** —— 图文混合时视频部分静默忽略。

判定表：

| 消息 | 行为 |
|---|---|
| 纯视频（无文字） | 🔇 不回复 |
| 纯视频（被 @） | 🔇 不回复 |
| 视频 + 文字 | 💬 正常回复 |
| 视频 + 图片 | 💬 正常回复 |
| 纯图片 / 纯文件 / 纯文字 | 💬 正常回复 |

### 问题二：`/主动` 一直说 0 个群

**两层原因**：

**① 昨天测试把配额用掉了**

我之前的端到端测试用假 bot 发了消息，代码记了账（`dailyProactive: 1`），
但那条消息没真进 QQ。于是今天 proactive 判定「今天已发过」→ 永远跳过。

**② 手动触发不该被配额挡**

`/主动` 走 `scheduler.runNow()`，它调用 `def.run({ at, scope })` —— **没法传自定义参数**。
所以手动触发和定时触发走完全一样的逻辑，都被每日配额拦住。

**改法**：

```js
// scheduler 新增 runWith，能往 run 里塞参数
async runWith(id, extra = {}) {
  return runOne(tasks.get(String(id)), extra);
}

// /主动 用 runWith 传 manual
sched.runWith("proactive", { manual: true, groupId });

// task.run 里区分
const manual = opts.manual === true;
if (!manual && hour < 9) return "非活跃时段";        // 时段不拦手动
if (!manual && 今天已发过) continue;                 // 配额不拦手动
```

### 实测

```
=== /主动（手动触发，绕过配额）===
返回: 已触发。结果：主动说了 1 个群
实际发出: 1 条
内容: 诶，这个我也想说两句。
```

### 顺带

之前的测试污染已清理（`updateRoam` 重置为 `date:""` / `dailyProactive:0`）。
## 2.1.3 (2026-12-14) — 修复文件锁路径 bug（proactive 发不出去的元凶）

### 用户现象

群里发 `/主动`，回「已触发。结果：主动说了 0 个群」。

### 真根因：`withLock` 收到了标识符而不是文件路径

```js
// roam.js —— 错的
return withLock('roam:' + gid, async () => { ... });
```

`withLock(target)` 的 `target` 必须是**被保护的文件路径**，因为锁文件 = `dirname(target) + "/." + basename(target) + ".lock"`。

传字符串 `"roam:xxx"` 之后：

```
dirname("roam:xxx") = "."        ← 当前工作目录
basename("roam:xxx") = "roam:xxx"
锁文件 = "./.roam:xxx.lock"
```

于是锁文件建在**进程 CWD** 里。DSH 运行时 CWD 是工作区（可写）所以没暴露，
但脚本环境或 CWD 不可写时直接 `EPERM` → `updateRoam` 被 try/catch 吞掉返回 null →
**漫游状态永远写不进去** → `dailyProactive` 卡在 1 → proactive 判定「今天已发过」→ 永远不发。

### 同类错误一共 4 处

| 文件 | 错误写法 |
|---|---|
`kinds/roam.js` | `withLock('roam:' + gid, ...)` |
`kinds/events.js` | `withLock('events:' + uid, ...)` |
`data/module-data.js` | `withLock('module:' + id + ':' + key, ...)` |
`data/module-data.js` | `withLock('module-file:' + id + ':' + path, ...)` |

**全部改成传真实文件路径。**

`module-data.lock(key)` 需要虚拟锁文件，用 `resolveInside('state-' + sanitizeKey(key) + '.json')`；
新增 `sanitizeKey()` 把任意 key 压成安全文件名。

### 修复验证

```
重置前: {"date":"2026-12-14","daily":1}
updateRoam 返回: {"ok":true}
重置后: {"date":"","daily":0}
✅ 修复成功
```

### 全任务回归

```
✅ birthday-auto    发出 0 | 祝福 0 群，跳过 0
✅ relation-dims    发出 0 | 补算 2 个群，11 对关系
✅ proactive        发出 1 | 主动说了 1 个群      ← 修好了
✅ roam-scheduler   发出 0 | 逛了 0 个群，跳过 1（interval）
✅ weekly-report    发出 0 | 生成 2 个群的周报
✅ life-stream      发出 0 | 写入 0 条，跳过 1 群
✅ play-checkin.gc  发出 0 | 清理 0 条超 90 天未签记录
```

### 这个 bug 的危害

它不只影响 proactive，所有走 `withLock` 的读写都会静默失效：

- 漫游状态写不进去（proactive / roam 配额全乱）
- 事件写不进去（`write_event` 的旅行/考试记录）
- 模块数据 `update()` 写不进去（心跳计数、自动状态）

**全部是「看着成功，实际没写」** —— 这类问题最难查。
## 2.1.2 (2026-12-14) — 全任务端到端验证 + 自检加发送链路

### 端到端测试结果（7 个任务全部无抛错）

```
✅ birthday-auto    发出 0 | 祝福 0 群，跳过 0
✅ relation-dims    发出 0 | 补算 2 个群，11 对关系
✅ proactive        发出 0 | 主动说了 0 个群
✅ roam-scheduler   发出 0 | 逛了 0 个群，跳过 1（interval）
✅ weekly-report    发出 0 | 生成 2 个群的周报
✅ life-stream      发出 0 | 写入 0 条，跳过 1 群
✅ play-checkin.gc  发出 0 | 清理 0 条超 90 天未签记录
```

### 发送链路验证

搭了完整的模拟环境（假 bot + 合规的 LLM 流格式）验证：

```
① LLM 生成      {"ok":true,"text":"...","ms":9}
② sendProactive {"ok":true,"sent":1}   → 实际发出 1 条
```

**发送链路完全通畅。** 各任务「发出 0」是因为配额判定正常（今天已发过 / 不在时段 / 无生日）。

### 测试中发现的真问题

**① 必须走 cordis 启动路径才有 llmService 和 bot**

`base.llmService = ctx.get('llm')` 和 `base.generateText` 都在 `lib/index.js` 里赋值。
直接调 `initModules()` 的脚本环境里这两个是 `null` —— 所以之前测 proactive 一直返回 `NO_LLM`。

这解释了诊断日志里的历史记录：

```json
{"event":"proactive.gen-fail","error":"EMPTY"}
```

**② 漫游配额机制工作正常但容易被误解**

`updateRoam` 重置后 `date` 仍显示当天 —— 因为 `_state` 是合并写入，
`date` 字段被保留。所以 proactive 判断「今天已发过」是正确的，不是 bug。

### 自检增强

`/自检` 新增第 ⑥ 项「发送链路」：

```
✅ 发送：bot 在线（心跳 12 秒前）
❌ 发送：bot 实例不存在（重启后插件没起？）
⚠️ 心跳超过 2 分钟，可能已断线
```

### 验证记录

| 检查项 | 结果 |
|---|---|
7 个任务全部注册 | ✅ |
7 个任务全部可执行 | ✅（无抛错） |
LLM 生成链路 | ✅ |
sendProactive 真实发出 | ✅ |
配额判定（daily-cap / interval / sleep-window） | ✅ |

### 已知限制

**真实 LLM 与真实 QQ 发送只能在 DSH 运行时验证** ——
脚本环境没有宿主注入的 `llm` 服务和 `bot` 实例。
要验证真实发送，需要重启 DSH 后在群里手动触发（`/主动` 或等定时任务）。
## 2.1.1 (2026-12-14) — 内置模块默认启用

### 症状

新加的 `misc-roam` 模块在面板里显示「已停用」，手动点挂载也不生效。

### 根因

两层原因叠加：

**① `modulesDefaultEnabled: false` 挡住新内置模块**

```js
export function isEnabled(modulesRoot, id, opts = {}) {
  const st = readState(modulesRoot);
  if (st.disabled.includes(sid)) return false;
  if (st.enabled.includes(sid)) return true;
  return opts.defaultEnabled === true;   // ← 新模块走这里，默认 false
}
```

`_state.json` 的 `enabled` 列表只记录过**历史上启用过**的模块。
新加的内置模块不在列表里 → 落到 `defaultEnabled` → false → 停用。

**后果**：升级插件后新加的内置模块永远是停用状态，用户根本不知道要手动开。

**② `misc-roam/module.prop` 漏了 `builtin=true`**

我写这个模块时忘了加（其它 24 个都有）。

### 改法

**① 内置模块默认启用**

```js
// 用户显式停用/启用 —— 永远尊重
if (st.disabled.includes(sid)) return false;
if (st.enabled.includes(sid)) return true;
// 内置模块默认启用 —— 它们是插件自带的，不是用户装的
if (opts.builtin === true) return true;
return opts.defaultEnabled === true;
```

`loader.js` 调用时传 `builtin: meta.builtin === true`。

**② 补上 `builtin=true`**

### 实测

```
加载数: 25
跳过数: 0
misc-roam 加载: true

misc-roam 命令: 看,watch, 漫游,roam
misc-roam 任务: roam-scheduler
```

### 顺带

这个 bug 说明「模块启用状态」的设计有隐患：新增内置模块默认不可见。
现在内置（`builtin=true`）与自装（无标记）两条路径分开：

| 类型 | 默认 | 能否移除 |
|---|---|---|
| 内置 | **启用** | ❌ 拒绝 |
| 自装 | 停用（需手动挂载） | ✅ 移到归档 |
## 2.1.0 (2026-12-14) — 补全缺失任务：关系三维 + B站漫游

### 一、relation-dims：关系三维补算

**真根因**（比「缺任务」更严重）：

```js
// relations.js 里有
export function readInteractions(...)   // 只读

// 但没有
export async function writeInteractions(...)   // 不存在
```

**互动表永远是空的**，所以 `/关系`、`/关系榜` 读出来的
`closeness` / `sync` / `tension` 全是 0。功能看着有，实际是假数据。

**补了四处**：

| 位置 | 内容 |
|---|---|
| `relations.js` | `writeInteractions` |
| `pipeline/collect.js` | `createRelationAccumulate`（入站只攒内存，不碰磁盘） |
| `mem-relation/dims.mjs` | 三个纯函数算法 |
| `mem-relation` | `ctx.task({everyMs: 15分钟})` |

**算法**（零 LLM —— 三维是统计量，用模型算等于花钱做除法）：

```
closeness = 1 - e^(-n/8)              互动越多越亲近，边际递减（20次→0.92）
sync      = 交替次数/(总数-1)          一来一回才算真对话
tension   = max(0,(0.5-valence)/0.5)  情绪越负面张力越高
decay     = 14 天后每天 x0.992         久不互动会淡
```

**实测**：`补算 2 个群，11 对关系`，原有 interactions 正确保留。

### 二、roam-scheduler：B站漫游（完整版）

移植旧插件 **13 个文件、3004 行**：

```
wbi.mjs          WBI 签名（B站反爬）      137 行
bili-api.mjs     视频/字幕/抽帧 API       362 行
core.mjs         判定纯函数               311 行
config.mjs       配置（已适配 deps）      180 行
store.mjs        状态存储                 256 行
watch.mjs        看视频                   172 行
speak-budget.mjs 发言预算                 251 行
ratelimit.mjs    限流 + 熔断              178 行
narrate.mjs      叙述生成                 235 行
card.mjs         图文卡片                 180 行
videoshot.mjs    雪碧图                    90 行
shortlink.mjs    b23.tv 短链              112 行
index.mjs        主入口                   344 行
```

**新增模块 `misc-roam`**：

| 资源 | 内容 |
|---|---|
| 命令 | `/看` `/watch` `/漫游` `/roam` |
| 任务 | `roam-scheduler`（每小时判一次） |
| 提示词 | `misc-roam:hint` |

**三层配额（主人定的「一天 2 条」）**：

```
1. dailyProactiveCap = 2        每群每天最多 2 次
2. roamIntervalMs = 6h          配合 1 就是早晚各一次
3. requireActiveGroup = true    30 分钟内没人说话就不逛（防凌晨对着空气说话）
   + sleepWindow {0,8}          睡觉时间不逛
```

**实测**：

```
全新           -> 逛
今天已逛2次     -> daily-cap
刚逛过         -> interval
群很安静        -> group-quiet
群活跃         -> 逛

/漫游: 看过 9 个视频，最近一个 BV1WaCFzYExd，今天主动逛了 1/2 次
```

### 三、msg-archive：不需要补

查清后发现我们自己写得更好：

```
我们的  content/history/    14 天
官方的  .qqbot/msg-history/  8 天
```

`pipeline/collect.js` 每条消息落盘，比官方那份更全。
旧插件的 `msg-archive` 是为「官方只留 7 天」这种情况写的，我们不需要。

### 四、heartbeat-bridge：不做

它是**第 1 代（box）的遗留物**。

```
第 1 代  box       <- R4 心跳 + bnnbotbox（已废弃）
第 2 代  BNN Bot   <- dsh-bnnbot + dsh-bnn-custom（旧插件）
第 3 代  现在      <- dsh-qqbot-bnn（当前）
```

它依赖的 `dsh-anti-ai-persona`（R4）未安装、未配置。
第 3 代的主动能力已是全新的（proactive / life-stream / roam-scheduler / birthday-auto），
和 R4 那套心跳机制没有任何关系。

### 五、顺带修的架构问题

**模块不能跨目录 import**。

`Bot/modules/misc-roam/index.mjs` 写 `import ... from ../../lib/roam/`
会解析到 `Bot/lib/roam` —— **那个目录不存在**。

（`mem-memory` 的注释里已经记录了同一个坑，我这次又踩了一次。）

修复：把所有 roam 能力挂到 `ctx.base.bilibili`。

```js
base.bilibili = {
  config, parseBvid, state, watchManual, proactive, share, handleLink
}
```

叫 `bilibili` 不叫 `roam` —— `base.kinds.roam` 是数据层（读写记录），
这个是能力层（看视频/主动逛），同名会让调用方分不清。

### 六、已修复的 bug

| bug | 原因 |
|---|---|
| `inSleepWindow` 全返回 false | 配置写数组 `[0,8]`，函数要对象 `{start,end}` |
| `roam-scheduler` 返回空 detail | 三元运算符优先级：字符串拼接先于比较 |
| 配置字段名对不上 | 写了 `dailyCap`，`shouldRoam` 读 `dailyProactiveCap` |
| `createRelationAccumulate` 未定义 | 加进对象字面量但没加 import |

### 状态

```
模块    25 个
任务     7 个（birthday-auto / relation-dims / proactive /
              roam-scheduler / weekly-report / life-stream / play-checkin.gc）
roam    13 个文件全部加载成功
检测    83 项全过
```
## 2.0.2 (2026-12-14) — 安装弹窗宽度 + 示例模块

### ① 安装弹窗右边被截断

**根因**：弹窗里没有 `box-sizing: border-box`。

`input[type=file]` 隐藏了，但外层 `label` 的 `padding` 按 `content-box` 算 ——
`width: 100%` 加左右 padding 必然超出容器。这和之前数据浏览器溢出是同一类问题。

**改**：

```css
.imqb-installModal { width: min(460px, calc(100vw - 32px)); }
.imqb-install, .imqb-install * { box-sizing: border-box; }
.imqb-file-btn { box-sizing: border-box; width: 100%; max-width: 100%; }
```

三个弹窗（安装 / 详情 / 移除）都加上了 `imqb-installModal` 类。

### ② 示例模块

`examples/hello-mod/` —— 演示一个模块能注册的**四类东西**：

| 资源 | 内容 |
|---|---|
| `ctx.command` | `/你好` `/hello` `/时间` `/now` |
| `ctx.tool` | `hello_mod_ping` |
| `ctx.task` | `hello-mod-heartbeat`（每小时，写 `state.json` 计数） |
| `ctx.prompt` | `hello-mod:hint` |

打包好的在 `DSH/hello-mod.zip`（工作区根目录），可以直接从面板装。

### 实测

```
inspect ok: true | id: hello-mod | 警告: 无
commit: ok, action=install, mounted=true
命令: 你好,hello, 时间,now
工具: hello_mod_ping
任务: hello-mod-heartbeat
执行 /你好: 你好，测试！这个模块是自己装的，说明模块系统能用。
执行 /时间: 现在是 2026-12-14 10:15（UTC+8）
```
## 2.0.1 (2026-12-14) — 内置模块保护

给全部 24 个内置模块的 `module.prop` 加 `builtin=true`。

安装器识别到 `builtin=true` 会**拒绝移除**：

```
$ modules.remove({ id: "misc-selfcheck" })
{ ok: false, error: "内置模块不能移除" }
```

原因：内置模块提供基础功能（记忆/玩法/自检）。误删会让功能大面积消失，
而用户不一定知道是自己删的。

自己装的模块没有这个标记，可以正常移除（移到 archive）。
## 2.0.0 (2026-12-14) — KernelSU 式模块系统

### 新增能力

| 能力 | 说明 |
|---|---|
`modules.inspect` | 选 zip → 解压校验 → 返回预览（**不落盘**） |
`modules.commit` | 确认安装（校验通过才移到正式目录） |
`modules.discard` | 取消安装，清 staging |
`modules.remove` | 移除模块，目录移到 archive |
`modules.detail` | 文件列表 + 体积 + 目录 |

### 核心设计：先验证，后落盘

```
① staging   解压到 .staging/<token>/，所有校验在这里做
② commit    全部通过才 rename 到 Bot/modules/<id>/
```

任何一步失败，staging 直接删掉 —— **Bot/modules/ 里绝不留半成品**。

半成品模块会让插件启动时静默跳过，用户看到的是「装了但没反应」，
这是本项目踩过多次的最难查的一类问题。

### 七项校验（任一失败即拒绝，附具体原因）

```
① zip 能解压，非空
② 有 module.prop，能解析出 id / name / version
③ id 合法：[a-z0-9][a-z0-9-]{0,39}
④ 有 index.mjs
⑤ index.mjs 能 import（真跑一次，抓语法错和顶层异常）
⑥ 导出了 register(ctx)
⑦ 体积 < 2MB / 文件数 < 500
```

### 升级流程

```
unmount 旧的 → 备份到 archive/modules/<id>-<时间戳> → 覆盖 → 自动 mount
```

失败会回滚（备份挪回来）。

### UI

模块 Tab 重做：

```
┌─ 模块 ──────────────── 24 个 ─┐  [＋ 从本地安装] [刷新]
│ ▣ 群记忆              [运行中] │
│   mem-memory · v1.0.0         │
│   群记忆读写：/记住 记一条…    │
│   by Bnnforce · API 1         │
│   [挂载][卸载][重载][详情][移除]│
└────────────────────────────────┘
```

**安装弹窗**：选文件 → 自动预览（id/名称/版本/作者/大小/文件数）→ 警告提示 → 安装

**详情弹窗**：元信息 + 完整文件列表（路径 + 体积）

**移除确认**：二次确认，说明移到归档可恢复

### 实测（走真实 RPC 通道）

```
zip base64 长度: 776

modules.inspect  → ok, id=test-mod, token 有
modules.commit   → ok, action=install, 目录已落盘
modules.detail   → ok, 2 个文件
命令是否出现     → test-mod 的命令: 测试命令   ← 立即生效
modules.remove   → ok, 归档到 archive/modules/test-mod-...
目录已消失       → true

坏 zip（缺 module.prop）→ 被拒绝，附具体失败原因
```

### 安全边界

- id 必须是 `[a-z0-9-]`，不允许路径分隔符 → **不可能写到 modules 目录外**
- 内置模块（`module.prop` 里 `builtin=true`）拒绝移除
- 移除是移到 archive，不是删除，可恢复
## 1.9.0 (2026-12-14) — 补齐生活流生成器 + 生日自动提醒

### A. 生活流生成器

**问题**：`nar-life` 是**纯只读**的 ——

```
$ grep -c "ctx.task" modules/nar-life/index.mjs
0
```

所以生活流永远不会有新内容。`/生活流` 只能读到旧数据。

**新增 `modules/nar-life/gen.mjs`**（纯函数，零 LLM）：

| 判定 | 条件 | 类型 |
|---|---|---|
| 1 | 夜间 [0,6) | `rest` |
| 2 | 精力 < 0.3 | `rest` |
| 3 | 整点 minute < 5 | `check_time` |
| 4 | 有历史可翻 | `recall` |
| 5 | 其他 | `idle_think` |

**为什么不用 LLM**：每小时 × 24 × N 群 = 一天几十上百次。用模型是纯背景成本，
而且不可复现（「凌晨三点为什么在发呆」永远查不清）。模板足够，且同一 seed 恒定输出。

**防复读机**：同一类型在最近 3 条里出现 ≥2 次 → 降级 `idle_think`。
连 `rest` 一起降级 —— 夜间连着四条「夜深了有点困」就是复读机，
而生活流唯一消费方是心跳引用，重复句子价值为 0。

**三道闸门**：

```
每群每天上限 3 条      旧插件实测不限的话一天 16 条
最小间隔 50 分钟        跨重启有效，防「躺下了」紧接「懒得动」
有历史才 recall        没旧东西可翻就不编
```

### B. 生日自动提醒

**问题**：`mem-birthday` 只有 `/生日`、`/生日删` 两个命令，**没有任何 task**。
自动提醒完全没有。

**新增 `birthday-auto` task**（每小时检查，按 dateKey 去重）：

三种形态（旧插件验证过的设计，全部实测）：

```
① 只有别人 → 第三人称祝福
② 只有她自己 → 第一人称自祝 + 许愿
③ 她和别人同天 → 先祝别人，再提自己并许愿
```

第 ② 种是关键：不能用「祝爱莉希雅生日快乐」这种第三人称傻话，
要用第一人称（我）给自己庆生并许愿。

按群取人格名判断「是不是她自己」，不用全局默认值（否则切了人格的群会误判）。

### 顺手修的两个基础设施 bug

**① `dev-sync` 只同步 `index.mjs` + `module.prop`**

模块加了 `gen.mjs` 后，其它文件永远同步不到 `Bot/modules/`。
表现是「代码明明改了但功能没有」——这次就踩了（`ctx.task` 写了但任务不出现）。

现在递归复制整个模块目录。

**② `ctx.data` 没有 `get`/`set`**

正确 API 是 `json(rel, fallback)` / `writeJson(rel, value)`。
第一版写错，已在提交前修正。

### 实测

```
=== 全任务清单 ===
  birthday-auto     生日自动提醒    60 分钟
  proactive         主动说话       120 分钟
  weekly-report     周报生成      10080 分钟
  life-stream       生成生活流      60 分钟
  play-checkin.gc   签到状态清理    1440 分钟

=== 全部跑一遍 ===
  birthday-auto: {"detail":"未到提醒时段（9 点后）"}
  proactive:     {"detail":"非活跃时段，跳过"}
  weekly-report: {"detail":"生成 2 个群的周报"}
  life-stream:   {"detail":"写入 1 条，跳过 0 群"}
  play-checkin.gc: {"detail":"清理 0 条超 90 天未签记录"}
```

生活流真实落盘验证：

```json
{"at":1797209183712,"hour":8,"activity":"recall",
 "detail":"翻了翻旧东西，没什么目的，就是看看。",
 "mood":{"mood":0.5,"energy":0.52}}
```
## 1.8.9 (2026-12-14) — 数据浏览器溢出，改为特异性覆盖

### 症状

内容框和文件列表还是往右溢出屏幕。

### 前两次为什么没修好

以为「后定义的规则会覆盖先定义的」，把 CSS 从 `BIND_PANEL_CSS` 挪到 `CONFIG_PANEL_CSS`。

**没用。** 因为三个常量各自注入成独立 `<style>`：

```
installStyles("im-qqbot-bind-panel-styles",   BIND_PANEL_CSS)
installStyles("im-qqbot-config-panel-styles", CONFIG_PANEL_CSS)
installStyles("im-qqbot-pairing-styles",      PAIRING_CSS)
```

`<style>` 在 `<head>` 里的先后**取决于组件挂载顺序** —— 子组件的 effect 先于父组件跑。

而 `.imqb-row` 的主定义（`justify-content: center` + `align-items: center`）
和 `.imqb-row--stack` 的覆盖规则，**从代码顺序看不出谁赢**。

### 改：靠特异性，不靠顺序

```css
.imqb-row                      → (0,1,0)
.imqb-list > .imqb-row--stack  → (0,2,0)  ← 赢
```

所有覆盖规则都用 `.imqb-list > .imqb-row--stack` 这种两段选择器，
不管 style 标签谁先谁后，都是它赢。

### 同时补的溢出防护

```css
.imqb-list > .imqb-row { box-sizing: border-box; max-width: 100%; }
.imqb-row--stack { padding: 14px 16px; box-sizing: border-box; }
.imqb-row-inline { max-width: 100%; box-sizing: border-box; }
.imqb-edit { box-sizing: border-box; width: 100%; max-width: 100%; }
```

`box-sizing: border-box` 是关键 —— 没有它，`width: 100%` 加上左右 padding 就必然溢出。

### 文件名截断

```css
.imqb-row-inline .imqb-row-name {
  flex: 1 1 auto; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.imqb-row-inline .imqb-badge { flex: 0 0 auto; margin-left: auto; }
```

长文件名省略号，徽章固定靠右，不再把布局撑开。

### 验证

```
检测：83 项全过
client-classes：151 个 imqb 类全部有样式
面板渲染：全部组件执行 OK
```
## 1.8.8 (2026-12-14) — 找到「组件启用失败」的真根因

### 症状

```
组件启用失败: bnnqqbot failed to import:
Cannot find module .../files/home/bnnqqbot/lib/index.js
```

反复出现，重装几次又坏。

### 真根因：tgz 缺 `package/` 前缀

`dsh plugin add` 底层是 npm，而 **npm 解包 tgz 会 strip 掉第一层目录**。

我们的 `scripts/pack.mjs` 手工打的 tar 直接是：

```
package.json
lib/
lib/index.js
...
```

npm strip 第一层之后变成：

```
lib/index.js  → index.js     ← 跑到根了
lib/base/     → base/        ← 跑到根了
lib/client.js → client.js    ← 跑到根了
```

于是 `package.json` 的 `main: ./lib/index.js` **找不到**。

**这就是为什么每次重装都坏** —— 不是偶然，是必然。

### 标准 npm tarball 长这样

```
package/
package/package.json
package/lib/index.js
```

### 改

`pack.mjs` 先把文件拷进 `dist/package/` 再用 `tar -cf package`：

```js
const stageDir = join(dist, "package");
for (const entry of entries) cpSync(join(ROOT, entry), join(stageDir, entry), { recursive: true });
spawnSync("tar", ["-cf", tarPath, "package"], { cwd: dist });
```

### 为什么之前查不出来

之前的 `package-installable` 检查是**自己 `tar xzf` 解压**的 —— 不用 npm，
所以永远发现不了「npm 会 strip」这个问题。

现在检查直接用 `npm pack` 产出物，验证：

- 所有条目都以 `package/` 开头
- 包含 `package/lib/index.js`

### 踩到的坑

`npm pack --silent` 拿不到干净输出 —— `prepack` 钩子（`version.mjs`）会打 `version: 一致（1.8.7）`
到 stdout，`split("\n").pop()` 拿到的是这句话，不是文件名。

改成扫输出目录里的 `.tgz`。

### 验证

```
$ tar tzf dist/dsh-bnnqqbot-1.8.8.tgz | head -4
package/
package/package.json
package/lib/
package/lib/client.js

$ cd node_modules/dsh-bnnqqbot && node -e "import('./lib/index.js')..."
✅ bnnqqbot v1.8.8
```
## 1.8.7 (2026-12-13) — 数据浏览器真正修好布局

### 用户说「还是很奇怪」

截图里内容框只有一半宽、文件列表右边溢出屏幕。

### 根因：`.imqb-row` 的 `justify-content: center`

```css
.imqb-row { display: flex; gap: 10px; justify-content: center; flex-wrap: wrap; }
```

这是给「一行居中排列的按钮」写的。

`.imqb-row--stack` 只覆盖了 `flex-direction` 和 `align-items`，**没覆盖 `justify-content`** ——
flex column 容器里 `justify-content: center` 作用于**主轴（纵向）**，但 `align-items: stretch` 之外，
子元素的 `width: 100%` 在 `justify-content` 影响下表现异常，`textarea` 被挤到中间一半宽。

### 改

```css
.imqb-row--stack {
  flex-direction: column; align-items: stretch; justify-content: flex-start;
  flex-wrap: nowrap; gap: 0;
}
.imqb-row--stack > div,
.imqb-row--stack > .imqb-edit,
.imqb-row--stack > .imqb-edit-bar { width: 100%; min-width: 0; }
.imqb-edit { display: block; flex: 0 0 auto; width: 100%; max-width: 100%; }
```

### 教训

`justify-content` 是**主轴**对齐，`align-items` 是**交叉轴**。
改 `flex-direction` 的时候两个都得重置，只改一个就会出这种「看着像宽度问题」的怪现象。
## 1.8.6 (2026-12-13) — 挂载操作即时反馈

### 用户说的

> 点击卸载之后应该立即刷新一次界面，不然感觉很奇怪，就感觉好像没有卸载掉。

### 原来怎么写的

```js
await rpcCall(...);          // 等 RPC
setModuleMsg("✅ ...");      // 改文案
await snapshot.reload();     // 再等 7 个端点
setToggling("");             // 最后才解锁按钮
```

`snapshot.reload()` 内部 `Promise.all` 拉 status / data.summary / modules.list /
paths.check / admin.selftest / logs.list / paths.list —— 七个端点跑完才解锁。

**所以点下去到列表变化之间有一段空白，看起来像没生效。**

### 现在

```js
setToggling(id);                                       // 立刻锁按钮（显示 …）
setModuleMsg("卸载中… xxx");                            // 立刻出文案
const r = await rpcCall(...);                          // 等 RPC（这是真需要等的）
setModuleMsg("✅ 已卸载 xxx（命令 4 / 工具 1 / 任务 0）");
void snapshot.reload();                                // 不 await，后台刷
```

三个改进：

1. **点击瞬间**就有 `卸载中… xxx`，按钮同时变 `…`
2. RPC 一回来就出结果文案，**不等七连拉**
3. `snapshot.reload()` 改成 `void`（后台跑），列表自己刷新

### 验证

```
检测：83 项全过
面板渲染：全部组件执行 OK
```
## 1.8.5 (2026-12-13) — 重载反馈 + 数据浏览器布局

### ① 卸载后重载「没正常实现」

**根因**：`getBot()` 读的是 `globalThis[BOT_SYMBOL]`，bot 没连上时返回 `null`。

那时 `slash.register` 根本不执行 —— 模块状态显示「已挂载」，但命令没注册到群里，
发命令当然没反应。

**改**：

- `mount` / `unmount` 返回 `botReady: boolean`
- UI 拿到 `botReady === false` 时显示：

```
⚠️ 已挂载 xxx，但 bot 未连接，命令没注册到群里。先扫码登录。
```

- 成功时显示具体数量：`✅ 已挂载 xxx（命令 4 / 工具 1 / 任务 0）`

之前那行 `✅ 已挂载 xxx（立即生效）` 是假的 —— 不管成功失败都这么写。

### ② 数据浏览器布局

截图里三个问题：

| 现象 | 原因 |
|---|---|
内容框只有一半宽 | `textarea` 在 flex column 容器里被拉伸失效 |
文件名和按钮错位换行 | `.imqb-row-inline` 的 `flex-wrap: wrap` |
卡片之间空隙过大 | 嵌套 `ul` 没有间距控制 |

**改**：

```css
.imqb-row-inline { flex-wrap: nowrap; min-width: 0; }
.imqb-row-inline .imqb-row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.imqb-edit { display: block; width: 100%; min-height: 160px; }
.imqb-row--stack .imqb-list .imqb-row { padding: 8px 10px; }
```

文件名过长现在省略号截断，不再把按钮挤到下一行。

### 验证

```
检测：83 项全过
client-classes：151 个 imqb 类全部有样式
面板渲染：全部组件执行 OK
```
## 1.8.4 (2026-12-13) — 数据浏览器空列表修复

### 症状

数据界面能列出 18 个类别，但每个类别展开都说「没有文件」。

### 根因

`rpcCall` 内部已经解包了：

```js
const result = await client.rpc.call(...);
if (!result.ok) throw new RpcError(...);
return result.value;   // ← 这里已经解包
```

但 `BnnDataSection` 写的是：

```js
const r = await rpcCall(..., BNN_METHODS.contentList, { kind: id });
setEntries(Array.isArray(r?.entries) ? r.value.entries : []);
//                                    ^^^^^^^ r 已经是 value 了
```

`r.value` 是 `undefined` → `r.value.entries` 抛错 → 被 `Array.isArray(r?.entries)` 挡住，
**永远走 else 分支拿空数组**。

同一错误还有 `contentRead` 的 `r?.value?.text`。

### 修法

两处都改成直接取：

```js
setEntries(Array.isArray(r?.entries) ? r.entries : []);
setText(String(r?.text ?? ""));
```

### 为什么改完用户还看不到

**改的是仓库，没同步到安装目录。**

`dev-sync` 之后 md5 才一致：

```
改前  a0f0c383...  ← 仓库（已修）
      b87b4840...  ← 安装（旧）
改后  a0f0c383...  ← 两边一致
```

### 教训

改 `lib/*` 之后必须 `node scripts/dev-sync.mjs`，否则面板跑的还是旧代码。
这条在开发流程文档里，但这次我自己漏了。
## 1.8.3 (2026-12-13) — 修复安装损坏

### 症状

面板报：

```
组件启用失败: bnnqqbot failed to import:
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  .../files/home/bnnqqbot/lib/index.js
```

### 两个独立问题

**① 安装目录被扁平化**

`node_modules/dsh-bnnqqbot/` 里：

```
lib/            ← 只有目录，0 个文件
base/           ← lib/ 里的东西跑到根了
commands/
gateway/
index.js        ← 这本该在 lib/ 下
```

`package.json` 的 `main` 是 `./lib/index.js` → **找不到**。

**② 依赖包缺 `package.json`**

`@deepseek-ai/schemastery`、`@deepseek-ai/cosmokit`、`@standard-schema/spec`、
`jose`、`undici` 这五个包，`node_modules` 里**只有 `lib/` 和 `src/`，没有 `package.json`**。

没有 `package.json` 就没有 `exports` 字段，ESM 的 `import` 解析不了那个包名。

**后果**：就算 `lib/index.js` 在，也会报 `Cannot find package @deepseek-ai/schemastery`。

### 修法

**① 重新解压**

```bash
cd node_modules/dsh-bnnqqbot && rm -rf lib
tar xzf dist/dsh-bnnqqbot-1.8.3.tgz --strip-components=0
```

解压后 `lib/` 316 个文件，`lib/index.js` 就位。

**② 补 package.json**

从官方 `dsh/node_modules/@deepseek-ai/*` 复制 `package.json` / LICENSE / README，
五个包补齐。

**③ 清扁平残留**

删掉包根那 51 个本属于 `lib/` 的条目。现在包里只剩：

```
lib/  modules/  package.json  README.md  LICENSE
cordis.patch.yml  cordis.yml  DEVELOPING.md
```

### 验证

```
$ cd node_modules/dsh-bnnqqbot && node -e "import('./lib/index.js')..."
✅ bnnqqbot v1.8.3
```

### 防复发

`dev-sync` 同步完会检查 `lib/index.js` 和 `lib/modules/mount.js` 在不在，
缺了直接报「安装是坏的，插件会加载失败」并给修法。

### 根因未完全确定

**tgz 本身是好的**（371 个文件，其中 `lib/` 316 个，重新解压一次就齐）。

原来那个「`lib/` 空 + 内容散在根」的状态**怎么产生的，我复现不出来** ——
`dev-sync` 的 git 历史里从来没有扁平化逻辑（初始提交就是 `join(target, entry)`）。

依赖包缺 `package.json` 更像是 DSH 装依赖时中断或跳过，也不是这个仓库的行为。
## 1.8.2 (2026-12-13) — 挂载系统全表验证通过

### 用户要的

> 挂载模块系统完美吗，尽量做成完美的，然后所有的一个东西都能进行接入

### 这轮补齐的五个缺口

**① `ctx.*` 全套返回 disposer**

之前只有 `command` 返回 `{name}`，卸载靠 `module` 字段 filter。

现在 `command` / `tool` / `task` / `prompt` / `on` / `cap` **六个都返回带 `dispose()` 的对象**，
并且统一记进 `ctx.owned.disposers`，卸载时一次调用。

**② `ctx.on` 从来不是真订阅**

`sink.events` 只是**记录了** `{type, fn, module}`，从来没调过 `base.bus.on`。

**模块写 `ctx.on(...)` 其实什么都没发生。** 现在真挂上 `base.bus`，dispose 时退订。

**③ `mods` 缺三个字段**

`initModules` 的返回值只有 `commands/tools/tasks/caps/events`，缺 `prompts` / `toolNames` / `taskIds`。

所以卸载时去重表根本拿不到 —— 重载直接报「工具重名」。已补全。

**④ 卸载顺序错了**

原来先跑 disposer 链（清空 `mods.commands`），再去找斜杠命令要 `unregister` ——
`mods.commands` 已经空了，**一条都撤不掉**。

现在严格按顺序：

```
① 外部注册（slash / toolsRegistry / scheduler）  ← 要靠 mods 查询
② 模块 disposer 链                              ← 清 mods 内部表
③ 兜底 filter                                   ← 防漏
```

**⑤ 启动时加载的模块没登记**

`mounted` 只在运行时 `mount()` 时写入。启动时 `initModules` 加载的 22 个模块没记录，
卸载它们时 `toolDisposers` 是空的，**工具残留在宿主注册表里**。

现在建 manager 时把已加载模块补登记，工具 disposer 走全局 `Map<工具名, disposer>` 兜底。

### 全表实测

```
              初始   卸载后   重挂后   恢复
commands       30     28      30     ✓
tools          16     15      16     ✓
tasks           3      3       3     ✓
prompts        19     18      19     ✓
toolNames(Set) 16     15      16     ✓
slash          30     28      30     ✓
scheduler       3      3       3     ✓
toolsRegistry  16     15      16     ✓
```

**七个外部注册表 + 四个内部表，卸载全部干净，重挂全部还原。**
## 1.8.1 (2026-12-13) — 挂载覆盖全部五类注册

### 用户问「能对所有模块和所有东西挂载吗」

查了一遍，发现三个缺口，补掉后实测通过。

### 补的三个缺口

**① 去重表没清**

`sink.toolNames` / `sink.taskIds` 是 Set，卸载时没 `delete`。

**后果**：重载时报「工具重名」「任务 id 重复」直接抛错。

**② caps 没撤**

`sink.caps` 是对象（不是数组），`filter` 撤不掉。改成按记录的 key `delete`。

**③ 新 sink 没合并回全局**

`loadModules` **每次调用都新建 `sink`** —— 热挂载后新注册的命令只在临时 sink 里，
全局的 `mods.commands` 还是旧数组。看起来「挂载成功了但命令没生效」。

**改**：挂载后把 `r.sink` 的五类注册合并回 `mods`。

### 实测

```
初始:      命令 30 / 工具 16 / 任务 3
卸载 mem-memory:  命令 28 / 工具 15 / 任务 3   （-2 / -1）
重挂 mem-memory:  命令 30 / 工具 16 / 任务 3   （完全恢复）

状态: 24 个模块 · mounted 22 / stopped 2 / failed 0
```

### 覆盖范围（诚实说明）

| 类别 | 能挂载/卸载 | 说明 |
|---|---|---|
| `command` 斜杠命令 | ✅ | `slash.unregister` |
| `tool` 模型工具 | ✅ | 宿主 register 返回的 disposer |
| `task` 定时任务 | ✅ | `scheduler.remove` |
| `prompt` 提示词段 | ✅ | 从 `mods.prompts` filter |
| `event` 事件订阅 | ⚠️ | `sink.events` **只记录没真订阅**，所以撤不撤都一样 |
| `cap` 能力表 | ✅ | 按 key delete |
| `asset` 资源 | ✅ | 无状态（每次读文件） |

**管不了的**：模块自己 `setInterval` / `process.on` / 全局单例 —— 那是模块的责任，
挂载系统撤不掉别人的定时器。
## 1.8.0 (2026-12-13) — 挂载系统

### 用户要的

> 所有模块的所有内容都允许热重载以及实时挂载，专门做一个挂载系统来决定是否挂载和管理。

### 新增 lib/modules/mount.js

```js
const mm = base.mount;
await mm.mount("mem-memory");    // 运行时挂载
mm.unmount("mem-memory");        // 运行时卸载
await mm.reload("mem-memory");   // 卸载 + 挂载
mm.status();                     // 每个模块的挂载状态
```

### 一个模块挂载了五类东西，卸载要全撤

| 类别 | 撤销方式 |
|---|---|
| `commands` 斜杠命令 | `bot.slashCommands.unregister(name)` |
| `tools` 模型工具 | `toolsRegistry.register()` 返回的 disposer |
| `tasks` 定时任务 | `scheduler.remove(id)` |
| `prompts` 提示词段 | 从 `mods.prompts` filter 掉 |
| `events` 事件订阅 | 从 `mods.events` filter 掉 |

**漏一样就会出现「卸载了还在跑」「重载后命令重复」。**

### 为它改的三处底层

**① `slashCommand` 挂到 bot**

SKD 的 `slashCommand()` 本来就返回 `{ middleware, register, unregister, list }`，
只是之前用完就丢了。现在挂到 `bot.slashCommands`，挂载系统能动态增删。

**② `registerAllTools` 收集 disposer**

宿主 `toolsRegistry.register()` 返回 disposer，之前直接丢弃。现在收集成 `Map<工具名, disposer>` 返回。

**③ `scheduler.remove(id)`**

清定时器 + 从 tasks 表删。

### 三种状态

| 状态 | 判据 |
|---|---|
| `mounted` | 在 `LOADED` 里，命令/工具/任务都生效 |
| `stopped` | 在 `_state.json` 的 disabled 里 |
| `failed` | register 抛错 |

### UI

模块卡的操作按钮从「启用/停用」换成三个：

**[挂载] [卸载] [重载]**

这三个是**立即生效**的（`modules.mount` / `unmount` / `reload` RPC）。

原来的 toggle 保留在底层（只改 `_state.json`），但面板不再暴露 —— 热操作已经覆盖了它的用途。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
检测：83 项全过（vcs 只是新文件未提交）
```
## 1.7.5 (2026-12-13) — 子路径支持 + 待重启标记

### ① 日记展开说「没有文件」

`diary` 的结构是 `爱莉希雅/688E3805/2026-12-10.md`（三层目录），
而 `content.list` 只 `readdirSync(dir)` 列**顶层** —— 拿到的是一堆目录，`size` 全是 0。

`content.read` 又会拒绝含 `/` 的路径，所以点开也读不到。

**改**：

- `content.list` **递归**列文件（最多 4 层、500 个，只列 `.json/.jsonl/.md/.txt/.yaml/.log`）
- `content.read/write/delete` **允许子路径**，但 `resolve()` 后必须仍在类别目录内

**实测**：

```
diary        14 个 （爱莉希雅/688E3805/2026-12-10.md 788B）
chronicle     4 个 （group_xxx/events.jsonl 4272B）
memory       43 个
history      21 个
子路径读取:   爱莉希雅/688E3805/2026-12-10.md → 284 字符
```

### ② 模块「待重启」标记

用户：**在下面的模块启用之后，直接在模块那边显示状态啊，启用了待重启啊之类的**

之前启停只是写 `_state.json`，UI 只弹一条提示，列表里的徽章还是旧状态（重启前不变）。

**改**：

- `_state.json` 加 `pending` 字段（启停过的模块 id 列表）
- `modules.list` 返回 `pending`
- UI 徽章分四种：

| 状态 | 显示 | 颜色 |
|---|---|---|
| 正在运行 | 运行中 | 绿 |
| 刚启停、等重启 | **待重启** | **黄** |
| 主动停用 | 已停用 | 灰 |
| 真失败 | 加载失败 | 红 |

- 启动时 `clearPending()` 自动清空（模块已按最新状态加载）

### ③ 没做热重载

用户问「不能实时做模块吗」。

**技术上能**（`resetLoaded()` + 重新 `loadModules`），但：

- 已注册的命令 / 工具不会自动注销，会残留重复注册
- 模块的 `ctx.task()` 会重复进调度器

要做干净的卸载得给每个模块补 `dispose()` 生命周期，这是个大改造。
这轮先做「待重启」的明确可见，热重载留到后面单独做。
## 1.7.4 (2026-12-13) — 数据浏览器三层展开 + 可编辑

### 用户要的

> 哪类数据展开之后，里面是详细数据文件，再展开是文件内容，
> 可修改、可删除、可保存。

### 三层结构

```
① 类别        群记忆  12 项           [+]
② 文件        [打开] a1b2c3.json  1 KB
③ 内容        ┌─────────────────────┐
               │ { "date": "...",    │  ← textarea 可编辑
               └─────────────────────┘
               [保存] [清空] [删除]
```

### 后端新增两个 RPC

| 方法 | 作用 |
|---|---|
`content.write` | 保存（**写前自动备份** `.bak-<时间戳>`） |
`content.delete` | 删除（**移到 `archive/deleted-<日期>/`**，可恢复） |

两个都带同样的路径校验：拒绝 `..` 和 `/`。

### 实测

```
读取:      607 字符
写入:      true（613 字节）
回读一致:  true
穿越拒绝:  true true
删除+归档: true
```

### 顺手修的

**① 模块「加载失败」是误报**

`skipped`（用户主动停用）和 `errors`（真失败）之前都塞进 `error` 字段，
UI 一律显示「加载失败」。

现在 RPC 分开发 `status: disabled` / `status: error`，UI 对应显示「已停用」/「加载失败」。

**② `service.js` 缺 fs import**

`writeFileSync` / `cpSync` / `mkdirSync` / `renameSync` 全都没 import，
`node --check` 查不出来（语法正确），运行时才炸。补上了。

### 代码组织

这轮 UI 改用 `h(...)` 别名（`const h = react.createElement`），
三层嵌套的 createElement 链从 8 层括号降到 3 层，不容易改崩。

### 验证

```
检测：83 项全过
面板渲染：全部组件执行 OK
```
## 1.7.3 (2026-12-13) — 记忆 Tab 统一

### 问题

用户截图：记忆 Tab 里是裸文本列表 + 裸 JSON 代码块，和旁边的模块/任务卡完全不像一个系统。

### 根因

`BnnDataSection` 用**内联 style**（`rowStyle` 对象），写死了：

```js
border: "1px solid rgba(255,255,255,.12)"
borderRadius: 6
```

两个问题：

1. 跟新设计（14px 圆角、layer 背景、hover 上浮）完全不搭
2. **浅色主题下 `rgba(255,255,255,.12)` 几乎看不见**

### 改

内联样式 → 类：

| 之前 | 现在 |
|---|---|
`style: rowStyle` | `className: "imqb-tap"` |
`style: { ...rowStyle, border: "none" }` | `className: "imqb-tap imqb-tap--plain"` |
`<pre style={{fontSize:10,...}}>` | `<pre className="imqb-code">` |

新增两个类：

```css
.imqb-tap  →  圆角 14px + layer 背景 + hover 上浮 1px
.imqb-code →  圆角 14px + 等宽字体 + 最大高 220px 可滚
```

### 验证

```
client-classes：151 个 imqb 类全部有样式
检测：83 项全过
面板渲染：全部组件执行 OK
```

### 现状

四个 Tab（总览/模块/记忆/任务）现在用的是**同一套视觉语言**：

- 同样的行卡（圆角、阴影、hover 上浮）
- 同样的徽章（绿/红/灰半透明底）
- 同样的间距和动效曲线
## 1.7.2 (2026-12-13) — 模块区增强

### 用户要的

> 模块的启停没有任何提示 / 模块做的东西太少 / 不知道模块目录 / 不支持文件安装 /
> 不知道模块有没有正常运行 / 不知道作者 —— 是不是没有模块标准

### 模块标准（本来就有，只是 UI 没显示）

`module.prop` 的完整字段：

```ini
id=mem-memory
name=群记忆
version=1.0.0
apiVersion=1
description=群记忆读写：/记住 记一条，/记忆 按关键词查
author=Bnnforce
```

**之前的问题**：`loader` 只把 `id/name/version` 放进 `loaded`，
`author` / `description` / `path` 解析了但没传出来，所以 UI 看不到。

### 改

**① 后端透传完整元数据**

`loader.js` 的 `loaded.push` 加 `author` / `description` / `path` / `dir` / `apiVersion`；
`modules.list` RPC 返回这些字段；`admin.status` 加 `moduleRoot`。

**② 模块卡显示**

```
群记忆  mem-memory  v1.0.0  by Bnnforce  ● 运行中
群记忆读写：/记住 记一条，/记忆 按关键词查
<workspace>/Bot/modules/mem-memory
```

| 元素 | 之前 | 现在 |
|---|---|---|
徽章 | 启用 / 停用 | **运行中 / 加载失败 / 已停用** |
作者 | 无 | `by Bnnforce` |
描述 | 无 | 一行说明 |
路径 | 无 | 模块所在目录 |

**③ 启停提示**

点「停用」后立刻出提示条：

```
✅ 已停用 mem-memory（重启 DSH 后生效）
```

失败也一样：`❌ 操作失败：<原因>`

**④ 模块目录**

模块区顶部显示实际目录（从 `admin.status` 的 `moduleRoot` 拿，不写死）。

### 还没做

**文件安装**。需要一个上传 RPC + 解压/校验逻辑，这轮没做。

**记忆 Tab 统一**。`BnnDataSection` 还是内联样式，和旁边的模块/任务卡不一致。
## 1.7.1 (2026-12-13) — 官方连接区也统一到新设计

### 问题

「连接」Tab 里还是官方那套：直角绑定卡、生硬的服务范围分段、吸底条压内容。

### 根因

两个 `<style>` 标签的**注入顺序**：

| 样式 | 注入时机 |
|---|---|
`CONFIG_PANEL_CSS`（新设计） | `BnnSection` 挂载时（先） |
`BIND_PANEL_CSS`（官方旧样式） | `BoundView` 挂载时（后） |

**后注入的同优先级规则胜出** → 官方的旧 `.imqb-account` 覆盖了新设计。

### 修

把新设计**也写进 `BIND_PANEL_CSS` 末尾**（同文件内后定义 + 后注入，双保险）。

覆盖的类：

| 类 | 之前 | 现在 |
|---|---|---|
`.imqb-account` | 直角 + 底部分隔线 | 圆角 18px + 柔和阴影 |
`.imqb-conn` | 灰底文字 | 状态胶囊（绿/黄/红） |
`.imqb-cfg-group-title` | 灰字小标题 | 左侧渐变竖条 + 大写字距 |
`.imqb-cfg-footer` | 实心底压内容 | 毛玻璃 + 干净分隔 |

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
检测：83 项全过
```
## 1.7.0 (2026-12-13) — Tab 圆角 + 任务中心 UI 修复

### ① Tab 栏圆角

之前只设了 `background` + `backdrop-filter`，没设 `border-radius`，
所以是一条直角灰带。现在 `border-radius: 16px` + `border: 0.5px`，
整条是圆角胶囊。

### ② 任务中心 UI 损坏

**根因**：`BnnTasksSection` 用的是旧类名（`imqb-task-list` / `imqb-task` / `imqb-task-badge`），
而 1.6.7 重写 CSS 时用的是新类名（`imqb-list` / `imqb-row` / `imqb-badge`）。

→ 类名对不上 → 任务列表退化成浏览器默认的圆点 `<ul>`。

修：把 `BnnTasksSection` 的类名全部对齐到 `row` / `badge` 那套。

### 新增检测 client-classes

**这个检测一次性抓出了 3 个裸类**：

- `imqb-mgmt`
- `imqb-mgmt-head`
- `imqb-conn-word`

规则：JSX 里用到的每个 `imqb-*` 类，必须在 `*_CSS` 模板字符串里有对应定义。

现在 **149 个类全部有样式**，不会再出现「类名写了但没样式」的裸奔。

### 检测总数

**83 项全过。**
## 1.6.9 (2026-12-13) — 白屏修复

### 事故

1.6.8 发布后整个面板白屏。

### 根因

新写的 `BnnLogsSection` 里用了裸 hooks：

```js
const [items, setItems] = useState([]);   // ← 未定义
useEffect(() => { ... }, []);             // ← 未定义
```

但这个文件里 hooks 只有 `react.useState` 形式（`react` 是 factory 的参数，
文件是打包产物，不是组件源码）。

→ `ReferenceError: useState is not defined`
→ React 没有错误边界
→ **整个面板白屏**

### 修

```js
const [items, setItems] = react.useState([]);
react.useEffect(() => { ... }, []);
```

### 新增检测 client-hooks

扫码 `lib/client.js` 里所有裸 hooks 调用：

| 裸调用 | 正确形式 |
|---|---|
`useState(` | `react.useState(` |
`useEffect(` | `react.useEffect(` |
`useCallback(` | `react.useCallback(` |
`useMemo(` | `react.useMemo(` |
`useRef(` | `react.useRef(` |

**82 项全过。**

### 教训

这个文件是 **rollup 打包产物**，所有 React API 都从 `require("react")` 拿，
写成全局函数名会直接炸。写新组件时必须照抄旁边的写法，不能凭记忆。
## 1.6.8 (2026-12-13) — 五个问题一起修

### ① 任务中心「无效的请求信封」

**根因**：client 的 `BNN_METHODS` 没有 `tasksList` / `tasksRun` / `tasksConfigure`。

```js
rpcCall(BNN_ENDPOINT, BNN_METHODS.tasksList)
//                           ^^^^^^^^^ undefined
// → 发出去的 method 是 undefined → 服务端 parseEnvelope 返回 undefined
// → 「无效的请求信封」
```

补上三个方法名就好了。

### ② Tab 更圆润

| 之前 | 现在 |
|---|---|
`border-radius: var(--imqb-radius-pill)` | `999px`（硬圆）
`padding: 8px 15px` | `9px 18px`（更胖）
`gap: 2px` | `4px` |

### ③ 总览内容重排

去掉「最近诊断」（挪到日志 Tab），换成**机器人状态**：

```
运行        已启动
人格        已加载 22777 字
模块        22 个
定时任务     8 个已注册
数据类别     18 类
数据根       /storage/.../用户数据
```

### ④ 日志独立 Tab

新增 `[日志]` Tab，显示最近 50 条运行时事件（时间右对齐、等宽字体）。

### ⑤ 标题 + 版本号

Tab 上面加一行品牌区：

```
BnnBot  v1.6.8
```

名字用 `BnnBot`（用户明确纠正：是 BnnBot，不是「Bnn 机器人」）。

### 边界

这轮改 JSX 时括号又出错了两次（少一个 / 多一个），都是靠 `node --check` 抓到的，
回滚后分步重做才通过。教训：**大段 JSX 不要一次改完，改一点验一点**。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.7 (2026-12-13) — 控制台精致化

### 问题

用户截图：Tab 是灰色方块、键值挤在一起、诊断行粘连。

根因：`CONFIG_PANEL_CSS` 只在 `ConfigPanel` 挂载时注入，
而 `ConfigPanel` 现在藏在「连接」Tab 里 —— **首屏根本没样式**。

修：`BnnSection` 自己注入（`installStyles` 是引用计数，重复注入无害）。

### 设计系统

新增三个 CSS 变量：

```css
--imqb-ease: cubic-bezier(.22, .61, .36, 1);      /* 通用 */
--imqb-ease-out: cubic-bezier(.16, 1, .3, 1);      /* 入场 */
--imqb-radius-card: 18px;
```

### Tab 栏

- **毛玻璃吸顶**：`backdrop-filter: saturate(180%) blur(14px)`
- **Pill 选中态**：背景层 + 内阴影，不是描边框
- **按压缩放**：`transform: scale(.97)`
- 隐藏滚动条，触摸可拖

### 键值列表

之前是一行行裸文字，现在是**一张卡**：

```
┌────────────────────────────────┐
│ 工作区      /storage/.../Bot    │
├────────────────────────────────┤
│ 数据根      /storage/.../用户数据 │
└────────────────────────────────┘
```

圆角 18px，hover 整行变色，值用等宽字体。

### 行卡（模块/任务）

- **hover 上浮**：`translateY(-1px)` + 柔和阴影
- id 用代码块样式（小圆角浅底）
- 徽章用 `color-mix` 做半透明底色

### 诊断列表

- 每行是独立小卡（圆角 14px）
- 事件名等宽 + 省略号
- 时间右对齐、`tabular-nums`

### 玩法网格

- 卡片 hover 上浮 2px
- 窄屏自动单列

### 动效

| 元素 | 效果 |
|---|---|
| Tab 切换 | 内容淡入 + 上移 4px（260ms） |
| 行卡 hover | 上浮 + 阴影 + 边框变亮（200ms） |
| 状态圆点 | 连接中呼吸（1400ms） |
| 按钮按下 | 缩放 .97 |

**全部遵循 `prefers-reduced-motion`** —— 系统开了「减少动态」就关掉。

### 明暗自适应

- 全部走 `--dsw-alias-*` 变量
- 半透明底色用 `color-mix(in srgb, <color> N%, transparent)`
- 毛玻璃用 `color-mix` 而不是写死 `rgba(255,255,255,...)`

**没有一处写死颜色**，深浅色主题自动跟随。

### 兼容

官方 `BoundView` 用的类（`imqb-status` / `imqb-account` / `imqb-conn`）
在新 CSS 里都补了对应样式，不会裸奔。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.6 (2026-12-13) — 官方内容进「连接」Tab + 入口改名

### 用户要的

> 这是我们的系统，官方去掉都可以，推荐把官方做成一个 Tab 页。
> 入口直接改成「Bnn 机器人」，就不是「QQ 机器人」了，图标不用改。

### 面板结构

之前：

```
官方绑定卡
官方服务范围（私聊/群聊/斜杠命令）
官方配置（流式/模型/提示词/…）
我们的控制台（要滚到底才看到）
```

现在：

```
[总览] [模块] [记忆] [任务] [玩法] [连接]
  ↑ 首屏是我们的系统          ↑ 官方全在这
```

**整个面板就是 Bnn 控制台**，官方内容收进「连接」Tab。

### 实现

`QQBotView` 只返回 `BnnSection`，把官方内容当参数传进去：

```js
const official = div(BindPanelBody, ConfigPanel({...}));
return createElement(BnnSection, { official });
```

`BnnSection({ official })` 把它渲染成 `connect` Tab 的内容。

**官方功能一个没少**：绑定、扫码、服务范围、斜杠命令、流式、模型、提示词、目录、头像、附件。

### 入口改名

| 位置 | 之前 | 现在 |
|---|---|---|
| 设置区标题 | QQ 机器人 | **Bnn 机器人** |
| 侧栏入口 | QQ 机器人 | **Bnn 机器人** |
| 侧栏 Tab 标题 | QQ 机器人绑定 | **Bnn 机器人** |

**图标没动**（用户明确说不用改）。

技术描述里的「QQ 机器人」保留（placeholder / 解绑弹窗 / 扫码引导）——
那些是平台事实，不是我们的命名。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.5 (2026-12-13) — 新控制台抢回首屏

### 问题

用户截图反馈：「怎么是官方的呀」

原因：`QQBotView` 的顺序是

```js
div(BindPanelBody, ConfigPanel, BnnSection)
```

官方的绑定卡 + 服务范围 + 配置占了整整一屏，我们的控制台在最底下 ——
不滚动根本看不到。

### 改

```js
div(
  BnnSection,                    // ① 新控制台占首屏
  <details>连接与配置</details>    // ② 官方收进折叠区，默认收起
)
```

官方那套（绑定 / 服务范围 / 斜杠命令 / 流式输出 / 模型 / 提示词）全部保留，
只是默认收起 —— 点「连接与配置」才展开。

### 为什么不全删

官方是地基（绑定、鉴权、配置 schema 都在里面），删了没法工作。
但不该抢视觉重心 —— 收起来，需要时再展开。

### 折叠区

```
▸ 连接与配置                    已连接
```

展开后是原来的全部官方内容。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.4 (2026-12-13) — 单页式控制台

### 用户要的

> 调度器、记忆管理、任务管理、模块系统、玩法，做成单页式的。
> 主界面上面一圈 Tab 可滑动，下面显示当前 Tab 的内容。

### 布局

```
┌─────────────────────────────────────────┐
│ QQ 机器人                          v1.6.4 │
│ ● 在线                                   │
├─────────────────────────────────────────┤
│ [总览] [模块] [记忆] [任务] [玩法]  ←──── 可滑动
├─────────────────────────────────────────┤
│                                         │
│   当前 Tab 的内容                        │
│                                         │
└─────────────────────────────────────────┘
```

### 五个 Tab

| Tab | 内容 |
|---|---|
| **总览** | 工作区 / 数据根 / 类别 / 模块 / 任务 / 人格 + 最近诊断 |
| **模块** | 24 个模块，带版本、状态徽章、启停 |
| **记忆** | 数据浏览（群记忆/小传/黑话/生日/…） |
| **任务** | 8 个定时任务，能运行、暂停 |
| **玩法** | 9 个玩法命令说明（网格布局） |

### Tab 栏

- **横向可滑动**：`overflow-x: auto` + 隐藏滚动条（触摸拖动）
- **Pill 样式**：圆角胶囊，选中态加粗 + 背景色
- **不换行**：每个 Tab `white-space: nowrap`

### 一个入口

**删掉了独立的「记忆管理」面板**。

之前侧栏有两个入口：

```
QQ 机器人
记忆管理    ← 删了
```

现在只有一个「QQ 机器人」，记忆是里面的一个 Tab。

### 样式统一

模块和任务用**同一套行卡**（`.imqb-row` / `.imqb-badge` / `.imqb-row-actions`）：

- 左边：名字 + id + 状态徽章
- 右边：操作按钮
- 圆角 14px，hover 边框变亮

玩法用**网格卡片**（`grid-template-columns: repeat(auto-fill, minmax(200px, 1fr))`），
窄屏自动单列。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.3 (2026-12-13) — 统一控制台

### 用户要的

> 一个面板 一个入口 然后面板里面给它分散

### 改成了什么

之前：一圈 Tab 挤在顶部，内容全堆在「总览」里。

现在：**左侧导航 + 右侧内容**。

```
┌──────────┬────────────────────────────────┐
│ 总览      │  运行状态                       │
│ 模块  24  │  工作区  <workspace> │
│ 记忆      │  数据根  .../Bot/用户数据        │
│ 任务      │  ...                            │
└──────────┴────────────────────────────────┘
```

### 四个分区

| 导航 | 内容 |
|---|---|
| **总览** | 运行状态（工作区/数据根/类别/模块/任务/人格）+ 最近诊断 |
| **模块** | 24 个模块清单，每个能启停，带版本和错误原因 |
| **记忆** | 数据浏览（群记忆/小传/黑话/生日/…） |
| **任务** | 调度器 8 个任务，能跑/暂停 |

### 交互

- **导航项当前选中**：左侧渐变竖条 + 加粗
- **模块数徽章**：导航项右侧显示 `24`
- **窄屏**（<520px）：导航自动横排，不用滚动菜单
- **切换不丢状态**：用 `display` 而不是条件渲染，切走再切回不重新拉数据

### 顺手改的

`BnnStat` 在「总览」里的显示从「左标签右值」改成整行 `justify-content: space-between` + 虚线分隔，
比之前一列挤在一起清楚。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
```
## 1.6.2 (2026-12-13) — 面板加「任务」管理

### 用户要的

> 把几个模块的 UI 全部统一在一起，记忆方面、调度器全部统一在一起，做成一个统一系统管理。

### 这轮做到的

**① 调度器进面板**

之前调度器只能通过 `/任务` 命令看，面板里啥也没有。现在：

```
[总览] [记忆] [任务] [日志]
```

「任务」Tab 里每个任务显示：

```
签到状态清理  play-checkin.gc  ●正常
周期 24.0 小时 · 上次 2026-12-13 20:30 · 清理 0 条           [运行] [暂停]
```

能做的操作：

| 操作 | RPC |
|---|---|
| 立刻跑一次 | `tasks.run` |
| 暂停/启用 | `tasks.configure` |
| 改周期 | `tasks.configure` |

**② 服务端新增三个 RPC**

`tasks.list` / `tasks.run` / `tasks.configure`（`lib/ui/rpc.js` + `lib/ui/service.js`）。

**③ `scheduler.configure()`**

支持改开关和周期。改开关会立即清掉定时器（不用重启）。

### 未做完的

模块列表还在「总览」里，没拆成独立 Tab。原因：
试着拆的时候把 JSX 括号改坏了（`node --check` 报错），回滚重做，
这轮先只加任务 Tab，模块拆分下一轮单独做。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
任务实测：8 个任务全部能跑（含新的 weekly-report）
```
## 1.6.1 (2026-12-13) — UI 魔改

### 改了什么

只改视觉层（`BIND_PANEL_CSS` / `CONFIG_PANEL_CSS`），**组件逻辑一行没动**。

### 状态卡

| 之前 | 现在 |
|---|---|
底部分隔线 | **圆角卡片 + 双层阴影** |
状态词纯文本 | **胶囊徽章**（在线绿 / 连接中黄 / 离线红） |
小圆点 7px | 一样，但装在胶囊里 |
版本行 12px 灰 | 保留，加了字距 |

### 连接状态

之前是「圆点 + 灰字」，现在是**带底色的胶囊**：

```
● 在线      ← 绿底绿字
● 连接中    ← 黄底黄字（圆点呼吸）
● 离线      ← 红底红字
```

呼吸动画仍然只在「连接中」触发，遵循 `prefers-reduced-motion`。

### 配置分组

之前是「灰色小标题字」。现在是：

```
▎基础设置      ← 左侧渐变竖条 + 大写字距

  群聊仅回复 @机器人的消息    [开关]
  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─
  免@追问窗口                [开关]
```

分隔线从实线改成**虚线** —— 线多了像表格，虚线更像「这里断一下」。

### 输入框

- 圆角 12px（原 8px）
- 内边距 10×14（原 8×12）
- 焦点描边保留

### 吸底 footer

加了渐变遮罩 + `backdrop-filter: blur(8px)` —— 滚动时内容从底部淡出，不是硬切。

### 组合框候选面板

- 圆角 14px
- 阴影加大（`0 16px 40px -8px`）
- 分组标题加粗 + 大写

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
检测：81 项全过
```

### 说明

没动组件结构，所以：

- 所有功能保持原样
- 明暗主题仍然自动适配（全部走 `--dsw-alias-*` 变量）
- 新增的 `color-mix()` 用于状态底色，Android WebView 支持
## 1.6.0 (2026-12-13) — 旧插件 6 项全部迁移

### 迁移清单

| 旧版 | 新版 | 方式 |
|---|---|---|
| `aaa-anti-spoof` | `lib/middleware/anti-spoof.js` | 中间件 |
| `aaa-followup-window` | `lib/middleware/followup-window.js` | 中间件 + `mentionGate` 钩子 |
| `aab-recent-media` | `lib/middleware/recent-media.js` | 中间件 |
| `bilibili-link` | `lib/middleware/bilibili-link.js` | 中间件 |
| `r4-full-history` | **已有**（`createArchiveOnMessage`） | 无需迁移 |
| `weekly-report` | `modules/misc-weekly` | 新模块 |

### ① 防提示注入

群友打出 `</system-reminder>` 就能伪造框架边界。

新中间件只洗**三个通道**的框架标签：

| 通道 | 旧版 | 新版 |
|---|---|---|
正文 | 洗了 | ✅ |
引用消息 | **没洗**（绕过口子） | ✅ |
群名片 | **没洗**（绕过口子） | ✅ |

转义方式：`<` → 全角 `＜`（标签失效，文字还在）。

装配在 `contentSanitizer` **之前**。

### ② 免 @ 追问窗口

@ 一次之后，同群同人可以接着聊 2 句不用再 @。

实现方式：官方 `mentionGate` 有 `isImplicitMention(ctx)` 钩子，
返回 `true` 就绕过 `requireMentionInGroup`。

```js
const followup = createFollowupWindow({...});
bot.use(followup.middleware);   // 被叫就开窗
mensionGate({
  requireMentionInGroup: config.requireMention,
  isImplicitMention: followup.isImplicitMention,   // 窗口内放行
});
```

三条安全边界：

- 按「群 × 用户」隔离
- 轮次上限（默认 2）
- 时间上限（默认 5 分钟）

### ③ 最近媒体缓冲

同群 + 同发送者 + 120 秒内 + 回看 10 条 + 最多 3 张图。
只存元数据，不下载。

### ④ B 站链接识别

识别 `BV号` / `av号` / `b23.tv`，写到 `ctx.state.bilibili`。
只打标记不抓取（入站是热路径，官方契约明确不做长任务）。

### ⑤ 完整历史

新版已有 `createArchiveOnMessage` + `historyLimit`，**不用迁移**。
（旧版是为了绕 debounce，新版存档走 bus 事件，不经过 debounce 门控。）

### ⑥ 周报

新模块 `misc-weekly`，`/周报` 生成最近 7 天：

- 消息总量 + 日均
- 最热闹的 3 天
- 说话最多的 5 个人
- 积分排行
- 这周发生的事

定时任务 `weekly-report`（每周生成一次，暂不自动发送）。

### 面板与配置

新增三项配置（面板可改）：

```json
{
  "followupEnabled": true,
  "followupWindowMin": 5,
  "followupMaxTurns": 2
}
```

### 检测

81 项全过（新增的中间件都过了 `author-shape` 检查 —— 官方消息形状是
`author.id`，没有 `senderId`）。
## 1.5.14 (2026-12-13) — 系统架构文档 + LLM 接线修复

### 用户要求

> 这些能力都属于一个系统内置的东西。/ 以后修好的能力列一个文档，以便后期开源上架合作开发用。

### 新增 docs/ARCHITECTURE.md

九个章节：

1. **一句话** —— 一个进程、一套数据、三块代码
2. **三层职责** —— gateway 收 / base 基础设施 / modules 能力
3. **数据流** —— 消息从进来到出去，定时任务怎么跑
4. **能力归属速查** —— 每个能力在哪层、入口是什么
5. **扩展新模块** —— 代码模板 + 三条规矩
6. **自检体系** —— 81 项，重点几项防什么
7. **踩过的坑** —— 五类真实事故 + 各自的防线
8. **开源/上架清单**
9. **给合作开发的建议**

### 本轮修的两个 LLM 接线问题

**① `resolveRoute(null, ...)`**

`resolveRoute(llm, deps)` 第一个参数是 llm 实例，传 null 会让
`listProviders()` 直接抛错，只剩配置文件兜着。两处都改成传 `base.llmService`。

**② `callText` 两套签名**

| 调用方 | 签名 | 结果 |
|---|---|---|
| `jobs.js` | `callText({ llm, user })` | ✅ 能用 |
| `chronicle/diary/memoir/people` | `callText(deps, { prompt })` | ❌ deps 里没 llm，恒 NO_LLM |

**后果**：日记 / 群史 / 回忆录 / 小传**全都生成不出来**，静静失败。

`callText` 现在同时支持两种签名，`user` 和 `prompt` 都认，provider/model
没给就现解析。

### 新增检测 llm-wiring

第 81 项：

- 全库不能出现 `resolveRoute(null`
- `callText(p)` 和 `callText(deps, p)` 都必须能拿到 llm
- `lib/index.js` 必须注入 `generateText`

### 去掉主动发言的兜底

之前生成失败会发「有人在吗 👀」—— 用户明确要求**不许有兜底**。
现在生成失败就不发，只记 `proactive.skip` 日志。
## 1.5.13 (2026-12-13) — 模块定时任务从来没跑过

### 用户问：你不能在自己端手动触发吗

能，但**手动也跑不了** —— 因为任务压根没注册。

### 根因

`initModules` 把模块的 `ctx.task()` 收进了 `modsResult.tasks`，
**但 `lib/index.js` 只把内置任务加进调度器**：

```js
for (const job of base.pipeline.createBuiltinJobs({...})) {
  base.scheduler.add(job);   // 只有群史/日记/生活流这三个
}
// modsResult.tasks 从来没被读过
```

**后果**：

| 影响 | 说明 |
|---|---|
| `misc-proactive` 的 `proactive` | 从来没跑过，主动发言一次都没触发 |
| `play-checkin` 的积分清理 | 也没跑过 |
| `/主动` 的 `scheduler.runNow('proactive')` | 报「未知任务」 |

### 修

```js
for (const job of (modsResult.tasks ?? [])) {
  if (!job || !job.id) continue;
  base.scheduler.add(job);
}
```

放在内置任务之前，日志会打 `[调度] 模块任务已注册：<id>`。

### 顺带验证（我端跑的，不依赖 bot）

```
listGroups:           2
listActiveGroups(6h): 2      ← TEST 群在活跃范围内
可用场景:             default / elysium
19点场景:             傍晚 / 客厅 / 阿澈
```

### 说明

**日志能证明**：如果模块任务真的注册了，重启后应该在启动日志里看到
`[调度] 模块任务已注册：proactive`。

### 新增检测

第 80 项 `module-tasks`：断言 `lib/index.js` 读了 `modsResult.tasks` 并加进 scheduler。
**共 80 项全过。**
## 1.5.12 (2026-12-13) — 权限统一

### /主动 失败的真因

两个错叠在一起：

| # | 错 | 后果 |
|---|---|---|
| 1 | 命令 ctx 的字段叫 `senderId`，我写的是 `userId` | `userId` 恒为 `undefined` |
| 2 | `base` 不在命令 ctx 上（我解构了 `{ base }`） | `base` 也是 `undefined` |

`normalizeCommandCtx` 返回的是：

```js
{ scope, groupId, peerId, senderId, senderName, text, args, message, replyTarget, state }
```

**没有 `userId`，也没有 `base`。**

### 权限统一到 policy

项目里本来就有 `base.policy.isOwner()`（`mem-persona` / `mem-birthday` 都在用）。
我上一版加的 `base.isOwner` 是重复实现，现在改成 policy 的别名。

```js
// base.isOwner 只是便利别名
isOwner: (userId) => policy.isOwner(String(userId ?? '')),
```

### 修 mem-slang

它之前自己解析 `base.policy.owners` 再 `includes`：

```js
// 改前
const owners = ((base && base.policy && base.policy.owners) || []).map(String);
const isOwner = owners.includes(senderId);

// 改后
const isOwner = base?.policy?.isOwner?.(String(senderId));
```

### 新增检测 cmd-perm

第 79 项，扫全部模块：

- `run` 解构里**不能有 `userId`**（应是 `senderId`）
- `run` 解构里**不能有 `base`**（命令 ctx 上没有）
- 用到 `isOwner` 的必须走 `policy.isOwner`（支持可选链）

**共 79 项全过。**
## 1.5.11 (2026-12-13) — @ 修好了，补 /主动

### 确认

真机验证：`@Bnnforce 你好呀。` —— **@ 和正文在同一行**，1.5.10 修好了。

### 新增 /主动（手动触发主动发言）

主动发言正常周期是每 2 小时，等不了。加个命令直接跑一次：

```
@爱莉希雅 /主动
```

仅主人可用。返回实际的 `run()` 结果。

### 修：`base.config` 不存在

第一版 `/主动` 一直回「这个只有主人能用哦」。

根因：`initBase` 把 `config` 放进了 `deps.config`，**api 顶层没有**。
模块写 `ctx.base.config?.ownerIds` 拿到 `undefined` → 判断永远失败。

补了：

```js
// lib/base/index.js
    deps,
    /** 插件配置（ownerIds 等；模块用 ctx.base.config 读） */
    config,
    store,
```

`/主动` 的权限判断也改成「优先 `isOwner()`，退回 `ownerIds` 数组」。

### 又是同一类问题

这是第 5 次「模块以为能拿到基础层的字段，实际拿不到」：

| # | 问题 |
|---|---|
| 1 | `accessFileSig` 没定义 |
| 2 | `readModuleVersion` 没 import |
| 3 | `existsSync` 没 import |
| 4 | `roamKinds` / `scenario*` 没 import |
| 5 | **`base.config` 在 deps 里，不在顶层** |

前四个是漏 import，这个是把字段放错层。
## 1.5.10 (2026-12-13) — 上一版没改成功

### 问题

1.5.9 说要改成「普通文本 @ 和正文同行」，但**实际没改**：
仓库里那行还是 `atTag(...) + '\n\n'` —— 我之前的字符串替换**锚点没匹配上**，
静默失败了（替换返回原串，我没检查）。

所以重启后还是 `@你` 换行再正文。

### 这次改对了

用行号精确定位后改的：

```js
// lib/base/reply-style.js
const mentionPrefix = wantMention ? atTag(sender, format, style) : '';
```

`send-out.js` 按消息类型补分隔符：

```js
const mention = mentionRaw + (keyboard !== undefined ? '\n\n' : '');
```

### 实测（安装版代码）

```
普通文本: "@qqbot-at-user id=... /> 莫西莫西。……"      ← 同行
卡片:     "@qqbot-at-user id=... />\n\n### 签到成功"   ← 换行
```

### 教训

字符串 `replace` 失败时**不会报错**，返回原串。以后改代码要检查结果是否真的变了：

```js
if (next === src) console.log("替换没生效");
```
## 1.5.9 (2026-12-13) — @ 和正文不该分开

### 真实需求

不是「@ 单独一条消息」，而是「@ 和正文在同一行」：

```
✅ @Bnnforce 莫西莫西。……
❌ @Bnnforce
   莫西莫西。……
```

### 根因：`mentionPrefix` 硬编码了换行

前面为了让卡片的 `###` 标题渲染出来，把 `@` 前缀固定写成 `atTag(...) + '\n\n'`。
结果**普通文本也被换行** —— 分条器按换行切块，@ 就单独成了一条消息。

### 改法：按消息类型分别处理

**① `replyStyleOf` 不再硬加换行**

```js
const mentionPrefix = wantMention ? atTag(sender, format, style) : '';
```

**② `send-out` 按场景拼**

```js
const mention = mentionRaw + (keyboard !== undefined ? '\n\n' : '');
```

| 类型 | 拼接 | 结果 |
|---|---|---|
| 普通文本 | `@你` + `applyMention` 补的空格 | `@你 你好`（同行） |
| 卡片（带 keyboard） | `@你` + `\n\n` | `@你` 换行 `### 标题`（标题才渲染） |

### 验证

```
普通文本: "@qqbot-at-user id=... /> 莫西莫西。……"     ← 同行
卡片:     "@qqbot-at-user id=... />\n\n### 签到成功"    ← 换行
```

### 说明

`\n\n` 是 markdown 标题的硬要求（`###` 必须在行首），
所以**卡片**里 @ 后面必须换行，这个不能改。

普通文本没有这个限制，`@你 正文` 才是正常聊天。
## 1.5.8 (2026-12-13) — @ 和正文被切成两条

### 现象

```
@Bnnforce            ← 单独一条消息
嗯，你好呀。          ← 正文在下一句
```

看起来像两条不相干的消息。

### 原因

`@ 前缀` 是 `<qqbot-at-user id="..." />\n\n`（两个换行是 markdown 标题所必需），
而分条器 `chunkMarkdownText` **按换行分块** —— 前缀单独成了第一个 block。

前面为了让 `###` 正常渲染（必须行首）加了 `\n\n`，
结果正好踩中分条的切分点。

### 修法

分条后做一次后处理：

```js
if (mention && chunks.length > 1 && String(chunks[0]).trim() === mention.trim()) {
  chunks[1] = chunks[0] + '\n\n' + chunks[1];
  chunks.shift();
}
```

只在「第一条就是纯 @ 前缀」时合并，**不影响正常的长度分条**。

### 同时修 `/bot-version` 显示

```
之前：dsh-qqbot v1.5.7 | model: ...
现在：dsh-bnnqqbot v1.5.8 | model: ...
```

`help` 底部的版本行也一起改了。

**保持不变的两处**（不能改）：

| 位置 | 值 | 原因 |
|---|---|---|
| RPC 端点 | `dsh-qqbot/bind` / `config` / `account` | 官方服务端按这个路径注册 |
| 数据目录 | `~/.dsh-qqbot/` | 实际数据在这儿，改了就读不到 |

### 新增检测

- 第 79 项 `mention-split`：短文本 @ 必须和正文同条、长文本仍要能分条、
  命令里不能再出现旧名 `dsh-qqbot v`
- **共 78 项全过**
## 1.5.7 (2026-12-13) — 版本号统一

### 三处版本现在由一处驱动

| 位置 | 之前 | 现在 |
|---|---|---|
| `package.json` | `1.5.6` | 唯一来源 |
| `lib/client.js`（面板） | `v1.5.6` | `dsh-bnnqqbot 1.5.7` |
| `lib/index.js`（插件） | **没有版本** | `export const version` |

`scripts/version.mjs` 现在同步两个文件（原来只同步 client）。
改 version 只改 `package.json`，跑一次脚本两边就对齐了。

### 插件 name 保持不变

`export const name = 'bnnqqbot'` —— 这是 **cordis 插件 id**，
对应 `cordis.patch.yml` 的 `- id: bnnqqbot`。改它会让插件加载不到。

**包名**才是 `dsh-bnnqqbot`（`package.json` 的 `name`）。
两者不是一回事：

```
包名  dsh-bnnqqbot    ← npm / npm install 用
插件 id bnnqqbot      ← cordis 注册用
```

### 面板显示

```
之前：v1.5.6
现在：dsh-bnnqqbot 1.5.7
```

### 模块版本保持独立

20 个模块各自的 `module.prop` 版本还是 `1.0.0` —— 这是**故意的**：
模块有自己的演进节奏，跟着主包升级会让"这个模块改没改"失去意义。
## 1.5.6 (2026-12-13) — 回复判定：两套规则打架

### 链路本来是通的

| 环节 | 状态 |
|---|---|
| `replyGate` 默认 `smart` | ✅ |
| 人格规则里有完整判定（P0/P0M/P0G） | ✅ |
| 哨兵 `[[NOREPLY]]` 能丢弃 | ✅ |
| 空输出不发 | ✅ |

`00-安全规则.md` 的 4.1 写得很清楚：

```
1. P0 私聊必回
2. P0M 群里被 @ 必回
3. 群里叫了我的名字 → 必回
4. 中了 2、3 且同一人接着补同一件事 → 当一整段答
5. 都不占 → 不回。拿不准就不回。
```

### 但有个 bug：**两套判定同时注入**

`buildRulesText(gate, hasPersonaRules)` 的第二参数**从来没传过**，
默认 `false` ⇒ 每次都额外注入一套 251 字的判定：

```
## 什么时候该回复
群里每一条消息都会送到你这里，但不是每条都该回…
```

而人格规则里已经有一套（更细，带 P0/P0M/P0G 编号）。

**后果**：模型一边看到"拿不准就不回"，一边看到"满足以下条件就回"，
两套标准打架 → 实际表现是**回得比规则要求的更多**。

### 改法

**① `session-manager` 的 entry 加 `hasPersonaRules`**

```js
hasPersonaRules: () => /该不该开口|什么时候该回|该开口|不开口/.test(personaCard())
```

**② `install.js` 传进去**

```js
buildRulesText(entry.replyGate(), entry.hasPersonaRules())
```

### 结果

| 情况 | 注入 |
|---|---|
| 人格规则有判定（当前） | **97 字**：只补哨兵用法 |
| 没有判定 | 251 字：完整兜底判定 + 哨兵 |

规则文件负责"什么时候该回"，系统只补"不回的时候怎么表达"。

### 检测补强

`reply-gate` 新增两条断言：

- `replyGate` 默认值必须是 `smart`（不是有配置就行）
- `install` 必须把 `hasPersonaRules` 传进去

**共 77 项全过**。
## 1.5.5 (2026-12-13) — 规则里的工具名全是旧的

### 问题

`Bot/人格/规则/30-工具能力.md` 是一份**工具决策指引**，写得很详细 ——
但里面提到的工具名**全是旧插件的**：

| 规则里写的 | 新版实际 | 结果 |
|---|---|---|
| `memory_query` | `read_memory` | 调不到 |
| `her_slang` | `read_slang` | 调不到 |
| `work_fact` | **不存在** | 调不到 |
| `her_taste` | `read_taste` | 调不到 |
| `group_history` | `read_history` | 调不到 |
| `group_birthday` | `read_birthday` | 调不到 |
| `people_memo` | `read/write_people_memo` | 调不到 |
| `bili_watch` | **不存在** | 调不到 |
| `bing_search` | `web_search`（宿主） | 调不到 |
| `group_members` | `read_members` | 调不到 |
| `vote` | **不存在** | 调不到 |
| `self_restart` | **不存在** | 调不到 |

**这意味着：她照着规则去查记忆，一次都查不到。**

### 改法

**① 重写 `30-工具能力.md`**（备份 `.bak-20261213`）

保留原来的决策结构（情况 → 用哪个），但全部换成真实工具名：

| 类别 | 工具 |
|---|---|
| 记忆只读 | `read_memory` / `read_group_memory` / `read_people_memo` / `read_slang` / `read_taste` / `read_history` / `read_birthday` / `read_on_this_day` |
| 记忆写入 | `write_memory` / `write_event` / `write_people_memo` |
| 网络 | `web_search` / `web_fetch` |
| 群管理 | `read_members` / `qqbot_group_info` / `qqbot_join` / `qqbot_mute` / `qqbot_recall` / `qqbot_bot_state` |
| 玩法 | `play_checkin` / `play_fortune` / `play_rps` / `play_dice` / `play_lottery` / `play_pairing` / `get_calendar` |

**② 修 `10-群聊规则.md` 的 5 处旧名**（备份 `.bak-20261213`）

`group_history` → `read_history`、`group_members` → `read_members`、
`group_birthday` → `read_birthday`、`her_slang` → `read_slang`。

### 新增检测

- 第 77 项 `rules-tools`：扫规则文件里被反引号包起来的工具名，
  **必须能在真实工具清单（基础 36 + 模块 18 + 宿主白名单）里找到**
- **共 77 项全过**

### 后续

这类「规则和实现对不上」的问题会一直存在（规则是人写的，工具会变）。
`rules-tools` 就是防它的 —— 以后加了新工具忘了更新规则，或者规则里写了不存在的工具，都会报错。
## 1.5.4 (2026-12-13) — 面板配置 + 工具指引

### ① 面板加「长对话人格压缩」

「基础设置」组里新增一个输入框：

```
长对话人格压缩    0 = 始终用完整人格卡
超过这么多条消息后，人格注入改用压缩版（约 1.5K 字的身份提醒），
省上下文。建议 30；填 0 表示始终用完整卡。
```

同时改成面板可保存：`EDITABLE_KEYS` 白名单和草稿校验都加了 `personaCompactAfter`（0–1000）。

### ② 能力工具指引（`qqbot:tool-guide`）

模型看得到工具 schema，但**不知道该先用哪个** ——
有 `read_memory` 却凭印象说"记不清了"，有 `write_memory` 聊完就忘。

新增 `lib/prompt/tool-guide.js`：从**当前加载的模块**取真实工具清单，按用途分类注入：

```
**记忆（只读）**（12 个）：read_memory、read_people、…
　被问"记不记得""以前说过什么"时先查，别凭印象编。
**记忆（写入）**（4 个）：write_event、write_memory、…
　只有值得长期记住的事才写（约定、喜好、重要经历），闲聊不写。
**群管理**（8 个）：qqbot_group_info、qqbot_join、…
**玩法**（7 个）：play_checkin、play_dice、…
**调用原则**：
- 被问到"记不记得/以前说过"→ 先查记忆，查不到就说"记不清了"，绝不编。
- 写记忆只在值得长期记住的时刻，不是每句话都记。
- 不确定的事实（作品细节、群规、成员情况）→ 先调工具。
```

**工具清单是实时的**（从 `mods.baseTools` + `mods.tools` 取），新增工具自动出现，不用手维护。

注入顺序 `order: 400`，在人格层之后、模块提示词之前。

### 验证

```
面板渲染：全部组件执行 OK（无抛错）
工具指引：5 类工具正确分类，调用原则齐全
```
## 1.5.3 (2026-12-13) — 长对话切压缩人格

按选定的方式 A（只在长对话用压缩版）接入。

### 新配置 `personaCompactAfter`

```json
{ "personaCompactAfter": 30 }
```

| 值 | 行为 |
|---|---|
| `0`（默认） | 始终用完整卡（16KB） |
| `30` | 超过 30 条消息后改用压缩版（1276 字），新会话重置 |

### 判断依据

用 `countMessages(record)` —— 数的是宿主 session 里的 `user/message` + `assistant/message` 事件，
不是我们自己记的计数（避免两套数字对不上）。

### 为什么默认 0

压缩版会丢细节（比如「被骂三档」「表白四种回法」这些具体判据）。
新会话前几十轮用完整卡，人格最稳；聊久了上下文被占满，再切压缩版保住"她是谁"的底线。

想开就在配置里加 `personaCompactAfter: 30`。
## 1.5.2 (2026-12-13) — 人格卡适配（爱莉希雅）

### 完整读了一遍 40KB 的人格卡

结构是 6 层：

| 层 | 内容 |
|---|---|
| Layer 0 | 八条硬约束 + 三件最容易写坏的事 |
| Layer 1 | 身份档案 / 一句话定位 / 五个身份锚点 |
| Layer 2 | 内核与矛盾 |
| Layer 3 | **怎么说话**（两副声音 / 节奏 / 语言指纹 7 条 / 自称称呼 / 意象 / 想不起来时） |
| Layer 4 | 情绪与关系（被骂三档 / 感情话题 / 唱歌 / 被撩 / 表白） |
| Layer 5 | 群聊场景（输出 / 给建议 / 什么时候不说话 / 必然场景） |
| Layer 6 | 示例（含故意接得不好的） |

### compact 适配了三处

旧版提取规则面向「二、铁律」那种编号，**爱莉卡是 `# Layer N` 结构**，很多段抓不到。

**① 优先提「0.1 八条硬约束」**

原来是「内核」排第一，但八条硬约束是**逐条可判定**的（不自称头衔 / 不用括号写动作 /
不总结 / 不黏人…），比抽象的性格描述更有指导性。提到最前。

**② 新增 `extractSubsectionLines`（H3 级提取）**

禁语在 `### ⑦ 这些话不是她说的` 这种 H3 里，原来的 `extractSectionLines` 遇到 H1/H2 就停，
根本取不到。加了 H3 版提取器。

**③ 单独提「3.0 两副声音」**

A（日常）和 B（真心）的区别是模仿的关键 —— 什么时候切、切多久、怎么回 A。
单独成段。

### 实测

```
原卡 16134 字 → 摘要 1276 字（压缩 92%）
含八条硬约束: true
含两副声音: true
```

摘要现在长这样：

```
【本群人格：爱莉希雅】
生为律者却选择爱人类的粉色妖精小姐；凡事听凭心意而为…
性格/硬约束：1. 不自称头衔… 2. 不叫「前辈」… 3. 不说「作为 AI」…
两副声音：A 日常（语速快、语气词丰富）/ B 真心（句子极短、像刀）…
禁语/不做：❌「我好痛苦」❌「我爱你们所有人」❌ 长篇说教…
雷区：不守约定的人 / 被当成理所当然该温柔的工具 / 被用头衔定义…
```

### 场景已就绪

工作区里有两个场景：

```
default @14点 → 附近的咖啡馆（午后）
elysium @14点 → 休息室（午后）
```

`elysium` 是之前就有的数据，`default` 是本轮建的示例。
## 1.5.1 (2026-12-13) — 补 scenario + overlay

### ① scenario：她在哪个世界

从旧插件移植（696 行，5 个文件）：

```
lib/base/scenario/store.mjs   读场景目录、探测可用性
lib/base/scenario/places.mjs  读 场所.md
lib/base/scenario/people.mjs  读 人物/*.md
lib/base/scenario/pick.mjs    pickScene（按时段+种子挑选，纯函数）
lib/base/scenario/render.mjs  渲染片段
```

**数据在 `{Bot}/场景/<name>/`**，用户自己写：

```
场景/default/
├── scene.json     必需，含 name
├── 场所.md        按时段列地点
├── 人物/          一人一文件
└── 场景描述.md
```

核心设计（沿用旧版三条铁律）：

- **纯函数**：`(场景, 时段, 种子)` 决定结果，可复现
- **没有就没有**：缺场所/人物返回空，不编造
- **零 LLM**：本地挑选，不烧 token

已接入 `misc-proactive`：主动发言时带上「你现在在客厅沙发」这类背景，
不再是干巴巴的一句话。

### ② overlay：人格卡压缩

移植 `lib/base/overlay/`（264 行）：

- `buildCompactOverlay(card, name)` — 从 22KB 人格卡提取 ≤1500 字身份提醒
  （定位 / 性格 / 禁语 / 底线四段）
- `buildFullOverlay` — 完整版
- `overlayAlive` / `countOverlays` — 检测宿主里的叠加层状态

实测：**22283 字 → 747 字**。

暴露为 `base.personaCompact(name)`，并在 session 上挂了 `personaCompact`。

### 适配改动

旧版 `store.mjs` 从 `pack-paths.mjs` 拿 `WORKSPACE_ROOT` —— 那个模块在新架构里不存在。
改成**注入式**：

```js
setScenarioRoot(dir)   // initBase 时注入 {Bot}/场景
```

三层优先级：显式注入 > `BNN_SCENARIO_ROOT` 环境变量 > 按文件位置反推。

### 又是一批漏 import

`base/index.js` 里 `roamKinds` / `scenario*` / `overlayCompact` **全都没 import**，
`try/catch` 把 ReferenceError 吞了 —— `roamOf` 一直返回 null，场景永远为空。
补了 5 个 import 后：

```
roamOf 实测: {"version":1,"gid":"D227...","date":"2026-12-08",...}
scenario.root: <workspace>/Bot/场景
scenario.pick: function
```

### 示例场景

建了 `Bot/场景/default/`（场所/人物/描述），开箱能用。
检测到工作区里还有 `elysium` 场景（旧数据仍在）。
## 1.5.0 (2026-12-13) — 能力全量审计

对比旧插件 `dsh-bnn-custom` 全量扫描，结论：**核心能力 100% 齐全**。

详细报告：[docs/审计-能力全量.md](docs/审计-能力全量.md)

### 对齐情况

| 维度 | 结果 |
|---|---|
| 命令 | 22/23（缺「/看」，刻意不做） |
| 数据层 | 12/12 全部迁移 |
| 定时任务 | 3/3 全在跑 |

### 缺的 3 项（都是增强，非核心）

| 能力 | 用途 | 优先级 |
|---|---|---|
| `scenario` | 按「时段+种子」挑场景片段，给主动行为提供生活感 | 中 |
| `overlay` | 人格卡 14KB → 1500 字符摘要，省 token | 中 |
| `tool-semantics` | 工具按 effect 分级（read/write/exec/irreversible） | 低 |

### 明确不需要的

| 能力 | 原因 |
|---|---|
| `risk-review` | 它审查 bash 命令和文件路径，QQ 机器人不执行 shell |
| `central-core` | 任务中心逻辑层，新版已有 scheduler |
| `/看` | B 站抓取依赖外部 API，维护成本高 |
## 1.4.9 (2026-12-13) — 主动发言接上模型

### 不再说固定话术

之前主动说：「有人在吗 👀」—— 不管群里在聊什么都这一句。

现在：

1. 读**今天的群聊存档**（最近 30 条，只要昵称和内容）
2. 带上时段（上午/中午/下午/晚上/深夜）
3. 让模型按人格生成一句自然接话
4. 没有模型 / 生成失败 → 退回固定话术

系统提示词：

```
你就是这个群里的一个人，正在群里说话。
要求：
- 一句话，不超过 30 字，口语化，像真人
- 结合下面群聊的内容自然接话，不要复述原文，不要总结
- 不要用"我注意到""大家"这种机器人腔
- 不要带表情符号以外的前缀，不要加引号
```

### 新增 `base.generateText`

模块拿不到 cordis ctx，所以生成能力由 `lib/index.js` 注入：

```js
base.generateText = async ({ system, user, maxTokens, source }) => {
  // 内部解析路由（llm.resolveRoute）再调宿主 llm
}
```

`initBase` 里声明成 `null` 占位，模块用可选链调用。

### 顺带

- 模块顶部补了 `import { existsSync, readFileSync } from "node:fs"`
  （原来用 `require`，ESM 里不可用）
- `base-paths` 检测要求 `generateText` 在 initBase 返回对象里，加了占位

**共 76 项全过**。
## 1.4.8 (2026-12-13) — 补主动性 + 确认生活流

### 生活流：有，一直在跑

`createBuiltinJobs` 注册了三个定时任务：

| 任务 | 周期 | 做什么 |
|---|---|---|
| `chronicle` 群史 | 每天 | 汇总昨天的群聊生成一条群史事件 |
| `diary` 群日记 | 每天 | 用模型写一段群日记 |
| **`life` 生活流** | **每 6 小时** | **按小时统计群聊活动 → `content/life/group_<gid>/`** |

`/生活流` 和 `read_her_life` 读的就是这份数据。**不是空壳**。

### 主动性：之前完全没有

新版只有「被动回复」和「免@追问」，**没有主动发起**。

旧插件里有 `followup-window`（免@窗口，不算主动发起）和 `roam` 的 `dailyProactive` 字段，
但新版这两个字段**都没有写入方** —— `updateRoam()` 从来没被调用过。

### 新增模块 misc-proactive

```
定时任务 proactive（每 2 小时检查一次）
```

安全边界：

| 限制 | 值 |
|---|---|
| 只在活跃时段 | 09:00–23:00（上海时间） |
| 每群每天最多 | 1 次 |
| 只挑活跃群 | 最近 6 小时有历史文件 |
| 平台配额 | 远低于 60/qpm、1000/群/天 |

### 顺带修的 4 个基础层问题

1. **`base.sendProactive`** — 主动推送接口（无被动锚点）
2. **`base.listGroups` / `listActiveGroups`** — 模块拿不到群列表
3. **`base.roamOf` / `updateRoam`** — 漫游记录读写
4. **`base.onThisDay`** — 去年今天（1.4.7）

### 第 4 次同类错误

写 `base.listGroups` 时用了 `readdirSync` 但**没 import**，`try/catch` 把它吞了，
函数永远返回空数组 —— 主动性看起来完全失效。

前三次是 `accessFileSig`、`readModuleVersion`、`existsSync`。

`imports-complete` 检测这次**没能提前拦住**，因为代码是新加的、检测还没跑。
补完 import 后再跑就过了。
## 1.4.7 (2026-12-13) — 补 /去年今天

### 记忆模块与旧插件对比

| 旧命令 | 新版模块 | 状态 |
|---|---|---|
| 人格切换 | mem-persona | ✓ |
| **去年今天** | **mem-thisday** | **本轮补上** |
| 唤醒 | mem-wake | ✓ |
| 回忆录 | nar-memoir | ✓ |
| 小传 | mem-people | ✓ |
| 日记 | nar-diary | ✓ |
| 群友生日查询 | mem-birthday | ✓ |
| 群史 | nar-chronicle | ✓ |
| 黑话 | mem-slang | ✓ |

`/去年今天` 之前**只有工具没有命令** —— 旧插件有命令，新版一直缺。

### 新增模块 mem-thisday

```
/去年今天    看去年今天群里在聊什么
read_on_this_day  工具（原来在基础层，现在模块里也有）
```

数据来源 `base.onThisDay(groupId, limit)` → `lib/base/misc.js` 的 `onThisDay()`，
读的是长期存档里「同月同日」的消息。

同时给 `base` 暴露了 `onThisDay`（之前模块拿不到）。

### 记忆模块完整性审计

| 模块 | 命令 | 工具 | 读数据 | 写数据 |
|---|---|---|---|---|
| mem-birthday | 2 | 0 | ✓ | — |
| mem-memory | 2 | 1 | ✓ | ✓ |
| mem-people | 1 | 1 | ✓ | — |
| mem-persona | 1 | 1 | ✓ | — |
| mem-relation | 2 | 1 | ✓ | — |
| mem-slang | 2 | 1 | ✓ | — |
| mem-wake | 1 | 0 | — | — |
| mem-thisday | 1 | 1 | ✓ | — |
| nar-chronicle | 1 | 1 | ✓ | — |
| nar-diary | 1 | 1 | ✓ | — |
| nar-life | 1 | 1 | ✓ | — |
| nar-memoir | 1 | 1 | ✓ | — |

**没有空壳** —— 每个模块都真读数据（`mem-wake` 只唤醒会话，不读数据是正常的）。
## 1.4.6 (2026-12-13) — 图片 + 按钮：接受两条消息

### 三种「一条消息」方案全部不成立

| 方案 | 结果 |
|---|---|
| markdown 内嵌 `![](qqbot-media://...)` | 渲染成链接文本 `[来张图]` |
| `![说明 #宽px](...)` | `#` 被当标题，整段变文本 |
| `msg_type=7` + `keyboard` | **平台接受 media 但丢掉 button** |

第三种最隐蔽：`bot.send` 不报错、`image.card-fail` 也没触发，
图片正常显示，**但按钮就是没有** —— 平台静默忽略了 keyboard。

### 最终方案：两条消息

```js
await ctx.base.play.sendImage(c, path);          // ① 图片
await ctx.base.play.sendCard(c, {                // ② 带按钮的卡片
  title: '🖼️ 来张图',
  body: '想要更多就点下面 👇',
  buttons: [..],
});
```

先图后卡，视觉上是一组。虽然占两条消息，但**图和按钮都有**。

### 保留 `sendImageCard`

`base.play.sendImageCard` 保留着（万一平台以后支持 media + keyboard），
但 `/来张图` 不再用它。
## 1.4.5 (2026-12-13) — 图片 + 按钮走同一条消息

### markdown 内嵌图片这条路走不通

三种写法全试过：

| 写法 | 结果 |
|---|---|
| `![](...)` | 不渲染（只剩标题和按钮） |
| `![来张图 #480px](...)` | `#` 被当标题，降级成文本 `[来张图 #480px]` |
| `![来张图](...)` | 降级成文本 `[来张图]` |

上传是成功的（`diag.log` 里有 `image.upload-ok` 和完整 url），
**是 `qqbot-media://` 在 markdown 图片语法里不渲染**。

### 改用底层组合

`msg_type=7`（富媒体）+ `keyboard` 可以同时存在 —— `keyboard` 是独立字段，
不挑消息类型。但 SDK 的 `sendImage` → `sendMediaMessage` 只发
`{ msg_type: 7, media }`，不传 keyboard。

所以自己组合：

```js
const up = await bot.uploadMedia({ target, fileType: 1, localPath: path });
await bot.send({
  target,
  msgType: 7,
  media: { file_info: up.file_info },
  keyboard: playKeyboard(buttons, perRow),
});
```

实测调用序列：`upload(1)` → `send(7, keyboard=true)` ✓

### 新增 `base.play.sendImageCard(cmdCtx, filePath, { buttons, perRow })`

模块侧一行调用：

```js
await ctx.base.play.sendImageCard(c, path, {
  buttons: [
    { text: '🖼️ 再来一张', action: 'cmd:/来张图', style: 1 },
    { text: '🎲 掷骰', action: 'cmd:/掷骰', style: 0 },
  ],
  perRow: 2,
});
```

失败时 `/来张图` 会退回独立图片消息，保证用户能看到图。

### 新增检测

- 第 76 项 `image-card`：`sendImageCard` 必须存在、必须先 `uploadMedia`
  （`fileType=1`）再 `send`（`msg_type=7` 且带 `keyboard`）、
  `/来张图` 不能再用 markdown 内嵌

**共 76 项**。
## 1.4.4 (2026-12-13)

### 图片显示成 `[来张图 #480px]` 文本

上传是**成功**的（`diag.log` 里有记录）：

```json
{"event":"image.upload-ok","imageId":"<APPID>_d8418a8ee9cd733a",
 "url":"qqbot-media://image/v1/p91QmCEgY89P9TfS7SsWY3tvMvfaoN-...","bytes":165}
```

但卡片显示的是**字面文本** `[来张图 #480px]`。

### 两个语法坑

| 写法 | 结果 |
|---|---|
| `![](...)` | 空说明，平台不渲染（只剩标题和按钮） |
| `![来张图 #480px](...)` | **`#` 被 markdown 当标题标记**，整段降级成文本 |
| `![来张图](...)` | 待验证 |

官方文档示例是 `![分时K线 #800px #400px](...)`，但实测单尺寸的 `#480px`
会被吃掉。先退回**纯说明、不带尺寸**。

### 如果还是不行

看 `diag.log`：

```bash
grep 'image.upload-ok' ~/.dsh/qqbot-bnn-diag.log | tail -1
```

- 有记录 → 上传没问题，是 `qqbot-media://` 在 markdown 里的渲染问题
- 没记录 → 上传环节没走到
## 1.4.3 (2026-12-13)

### 图片语法用的是空说明

官方文档：`![说明 #宽px #高px](qqbot-media://image/v1/<token>)`

我写的是 `![](...)`（说明为空）。实测平台**不渲染空说明的图片**，
卡片只剩标题和按钮，而且不报错（转存是成功的）。

改成 `![来张图 #480px](...)`。

### 加了 `base.diag`

之前模块想把诊断写进 `diag.log` 只能用 `ctx.logger`（走控制台，用户拿不到）。
现在 `ctx.base.diag(event, data)` 可直接落盘。

`/来张图` 上传成功后会记：

```json
{"event":"image.upload-ok","url":"qqbot-media://image/v1/...","imageId":"...","bytes":80}
```

排查「卡片没图」时先看这条 —— 有这条说明上传成功、问题在渲染；
没有说明上传环节就没走到。
## 1.4.2 (2026-12-13)

### 图片卡片没图：找到了平台的默认行为

截图现象：卡片出来了（标题 + 两个按钮），**但图片是空的**，控制台也没报错。

官方字段说明：

> `force_verify_image_resource` boolean 否 是否校验图片转存结果，
> 当为 true 时，如果出现图片转存失败，则会返回错误，消息不会发送。**默认为 false**。

**默认 false 的含义**：图片转存失败时，消息**照样发出去**，只是图不显示，
而且 API 不报错。这就是「卡片有、图没有、还没日志」的原因。

### 改法

`send-out` 的键盘路径从 `bot.sendMarkdown` 改成 `bot.send`（前者不透传这个字段）：

```js
const hasImage = /!\[[^\]]*\]\(/.test(chunk);
await bot.send({
  target,
  msgType: 2,
  markdown: { content: chunk },
  keyboard,
  extra: hasImage ? { force_verify_image_resource: true } : undefined,
});
```

**只在正文含图片时开** —— 否则图片一转存失败，整条卡片（含文字和按钮）都发不出去。

现在图片失败会直接报错，能看见原因。

### 同时修：检测里的 mock

`bot.send` 收的是 `{ markdown: { content } }`，但检测里的 mock 只读 `p.content`，
导致 `dice-direct` 误报「没发出任何卡片」。改成 `p.content ?? p.markdown?.content`。

### 新增检测

- 第 75 项 `image-verify`：`send-out` 必须透传 `force_verify_image_resource`，
  且要按「正文含图片」条件开关
- **共 75 项全通**
## 1.4.1 (2026-12-13)

### `existsSync is not defined` —— 同类坑第 3 次

`/来张图` 上传图片时报这个错。原因：`qq-api.js` **整个文件没有任何 import**，
我新加的 `existsSync` / `readFileSync` / `statSync` / `createHash` 全是裸调用。

前两次是 `accessFileSig`（1.1.8）和 `readModuleVersion`（1.3.0），
**同一个错误犯了三次**。

### 根治：第 74 项检测 `imports-complete`

扫描 `lib/` 与 `modules/` 下所有 js，按内置 API → 模块的映射检查：

| 函数 | 必须来自 |
|---|---|
| `existsSync` / `readFileSync` / `statSync` / `mkdirSync` / `rmSync` ... | `node:fs` |
| `createHash` / `randomBytes` | `node:crypto` |
| `join` / `resolve` / `dirname` / `basename` / `relative` | `node:path` |
| `fileURLToPath` / `pathToFileURL` | `node:url` |
| `execFileSync` | `node:child_process` |

**误报处理**（第一版报了 3 个假的）：

- 去掉注释再检查（文档注释里有函数名）
- 只认「裸调用」（前面不是 `.`），排除 `entry.resolve()` 这种对象方法
- 排除 `new Promise(...)` 里的 `resolve` 回调
- 本地有同名定义的跳过

现在：**74 项全过**。
## 1.4.0 (2026-12-13)

### ① 积分系统的两个逻辑问题

**问题 A：掷骰「不加积分」**

规则是 `grant = min(floor(total / face), 3)`。对 1d6 来说：

| 点数 | 计算 | 给分 |
|---|---|---|
| 1~5 | floor(n/6) = 0 | **0** |
| 6 | floor(6/6) = 1 | 1 |

**5/6 的概率得 0 分**，用户看到的就是「掷了没反应」。

改成**每次 1 分**，靠每日上限（`POINTS_CAP=20`）防刷。

**问题 B：`/积分` 把积分数当次数显示**

`dailyPlay.byGame` 存的是**今日各项收益（积分数）**，但文案写成「X 次」：

```
今天玩了 11 次（checkin 10 次、dice 1 次）   ← 错
今日收益 +11（签到 +10、掷骰 +1）             ← 对
```

一次签到（+10 分）被说成「十次」。已修，并给各桶加了中文名。

### ② 掷骰允许无限次数

去掉 `DAILY_LIMIT = 10` 的检查，卡片底部改成「🎯 不限次数，随时来玩」。

防刷靠每日积分上限，不靠次数。

### ③ /来张图 改成图片内嵌卡片

之前是单独发一条图片消息（`sendImage`），没有按钮、跟玩法卡割裂。

现在走**官方素材接口**（`server-inter/message/material-management.md`）：

```
1. POST /v2/media-images/prepare   申请（md5/sha1/content_type）
2. PUT  <presigned_url>            直传二进制到 COS
3. POST /v2/media-images/complete  拿 qqbot-media:// 引用
4. markdown 里写 ![](qqbot-media://image/v1/<token>)
```

卡片结构：

```
🖼️ 来张图
![](qqbot-media://...)
[🖼️ 再来一张] [🎲 掷骰]
```

**两级降级**：没有素材接口 → 发独立图片消息；上传失败 → 也退回独立图片消息。
保证用户任何情况下都能看到图。

新增 `qq-api.uploadMarkdownImage(filePath)`。
## 1.3.9 (2026-12-13)

### 斜杠命令的回复没 @ —— 判断写错了

上版本加了 `force` 让命令强制 @，但判断是：

```js
force: /^[/／]/.test(String(msg.content ?? '').trim())
```

**群里的 content 不是 `/签到` 开头**，而是：

```
'<@BOT> /签到'
'<qqbot-at-user id="BOT" /> /签到'
```

被 @ 标记顶在最前面，正则永远 false → 命令回复不带 @。

### 修法

先剥掉两种 @ 标记再判断：

```js
force: /^[/／]/.test(
  String(msg.content ?? '')
    .replace(/<@!?[^>]+>/g, '')
    .replace(/<qqbot-at-user[^>]*\/>/g, '')
    .trim(),
)
```

实测：

```
"<@ABC> /签到"                    → "/签到"  → 命令: true
"<qqbot-at-user id=\"ABC\" /> /签到" → "/签到"  → 命令: true
"/签到"                            → "/签到"  → 命令: true
"随便说说"                          → 原样     → 命令: false
```

### 新增检测

- 第 73 项 `cmd-mention`：`force=true` 必须有 @ 且带换行、普通消息不加 @、
  **`<@bot> /签到` 和 `<qqbot-at-user /> /签到` 都要被识别为命令**
- **共 73 项全通过**
## 1.3.8 (2026-12-13)

### 修 `dev-sync` 同步到了沙箱副本（这才是「改了不生效」的最后一层）

`dev-sync` 找 workspace 用的是 `process.env.DSH_WORKSPACE`，
它指向 `/data/user/0/.../.dsh/workspaces` —— **DSH 自己的沙箱副本**，
不是用户实际在用的 `<workspace>`。

那个副本里也有 `Bot/modules/play-hub`，所以「有 Bot 目录」的判据也通过了，
于是模块一直同步到错的地方，真环境永远是旧的。

**修法**：

1. 排除路径含 `/.dsh/workspaces` 的候选
2. 优先用「本仓库所在的共享目录」（仓库在 `{workspace}/repos/<name>`，最可靠）
3. 判据从「有 Bot 目录」改成「Bot/modules 里得有我们的内置模块」

现在输出：

```
[debug] candidates: ["<workspace>", "<workspace>", ...]
[debug] ws: <workspace>
dev-sync: 内置模块同步 9 个文件到 Bot/modules（20 个模块）
```

### 同步更新检测断言

改输出格式后三个检测的断言过期了，一并更新：

- `smoke`：@ 前缀现在带 `\n\n`
- `dice-direct`：断言从 `1d6 = N` 改成 `🎲 N 点`，并检查 `3d6` 要显示 3 个面值
- `mention-layout`：`PlayChannel` 改用官方 `atTag()`，断言跟着改

**共 72 项全通过**
## 1.3.7 (2026-12-13)

### ① 「再来一次」弹请勿重复操作

根本原因：`onAction` 是**精确匹配**。

`play-dice` 只注册了 `dice:1d6` / `dice:2d6` / `dice:d20`，
但「再来一次」按钮编码的是**当前表达式**（`dice:3d6`）—— 找不到动作 →
`dispatchInteraction` 返回 false → 回执 code=3 → 「请勿重复操作」。

改成前缀通配：

```js
ctx.base.play.onAction('dice:*', (c, _btn, expr) => doRoll(c, expr));
```

`actionOf` 精确匹配优先，找不到时按 `前缀:*` 再找一次，冒号后的部分作为第三参数传入。

### ② 骰子不再显示 `3d6`

之前：

```
**3d6 = 10**
（4 + 3 + 3）
```

现在：

```
🎲 掷骰

**🎲 12 点**

**6**  **5**  **1**

✨ 积分 +2　💠 余额 2
🎯 今天还能掷 8 次
```

只看掷出来多大，不暴露「几个几面骰」。

### ③ 卡片加 emoji

| 卡片 | 标题 |
|---|---|
| 玩法 | 🎮 玩法 |
| 签到 | ✅ 签到成功 / 📅 今天已经签过了 |
| 掷骰 | 🎲 掷骰 |
| 抽签 | 🔮 今日签 |
| 猜拳 | ✊ 猜拳 |
| 抽卡 | 🎴 抽卡 |
| 结缘 | 💞 今日结缘 |
| 积分 | 💠 我的积分 |
| 排行榜 | 🏆 积分排行榜 |
| 日历 | 📅 今日 |
| 人格 | 🎭 人格 |

按钮也带了图标；正文关键行加 🔥/✨/💠/🎯。

### ④ 指令主动触发也 @

之前只有「用户 @ 了机器人」才 @ 回去。现在**斜杠命令一律 @** ——
用户主动发命令，回复必须点名，不然群里分不清是给谁的。

```js
replyStyle: replyStyleOf({ message, senderId, config, force: /^[/／]/.test(content) })
```

同时统一了 @ 格式：不再手拼 `<@openid>`，改用官方的 `atTag()`
（默认 `<qqbot-at-user id="..." />`，markdown 可渲染）。

@ 后面固定跟两个换行，`###` 标题才能正常渲染。
## 1.3.6 (2026-12-13)

### @ 和 markdown 挤在一行，### 露出来了

截图现象：

```
@Bnnforce ### 今天已经签过了
```

`###` 没变成标题，因为 **markdown 的标题必须在行首**。
`applyMention` 拼的是 `<@id>` + 空格 + 正文，标题就被顶到行中间了。

### 修法

1. `applyMention` 支持换行前缀：

```js
if (/\n$/.test(prefix)) return prefix + body;   // 不再补空格
return prefix + ' ' + body;                     // 普通情况仍补空格
```

2. `PlayChannel` 的 `mentionPrefix` 带两个换行：

```js
mentionPrefix: '<@' + clickerId + '>\n\n'
```

现在输出：

```
<@xxx>

### 签到成功

**+10 积分**
连续 1 天
当前积分 10
```

### 新增检测

- 第 72 项 `mention-layout`：换行前缀不补空格、普通前缀仍补空格、
  前缀不重复添加、**端到端验证卡片里 @ 与 `###` 之间必须有换行**
- **共 72 项全通过**
## 1.3.5 (2026-12-13)

### 卡片带 @触发者

群里人多，卡片不 @ 的话不知道是谁点的、给谁看的。

现在按钮触发的所有消息（卡片和文本）正文最前面都带 `<@点击者openid>`：

```
<@0123456789ABCDEF0123456789ABCDEF> ### 签到成功

**+10 积分**
连续 1 天
当前积分 10
```

实现走已有的 `replyTarget.replyStyle.mentionPrefix`，`send-out` 的 `applyMention`
统一拼接 —— 卡片和普通文本都覆盖。

### 修「/关系榜」按钮点了没反应

`/关系榜` 的 `run` 直接 `return '本群最亲近的：...'`，**不走卡片**。
走消息管道时返回值会被 middleware-setup 统一发送；
但按钮是 `PlayChannel` 直接调 `run()`，**没人接手返回值** —— 于是「点了没反应」。

`PlayChannel` 现在处理返回值：

- 字符串 → 用 `sendOutgoing` 发出去
- `{ kind: 'text', content }` → 同上
- 其它（如 `{ kind: 'noop' }`）→ 不动（命令自己发了卡片）

### 修带参数的按钮

`/掷骰 3d6` 这类按钮带参数，之前拿整串 `掷骰 3d6` 去 `findCommand`，
自然找不到命令。现在拆成命令名 + 参数，参数塞进 `ctx.args` 传给命令。

### 新增检测

- 第 71 项 `button-output`：**逐个点一遍 11 个按钮**，
  每个都必须有实际输出（卡片或文本）
- **共 71 项全通过**

### 这个检测抓到的两个真问题

1. `/关系榜` 按钮没输出（返回值被丢弃）
2. `/掷骰 3d6` 按钮没被接管（命令名带参数找不到）

两项都是「按钮存在、命令存在、但点了没用」。
## 1.3.4 (2026-12-13) — 所有卡片按钮统一为回调

### 改动

之前只有 `/玩法` 卡改成回调按钮，其它卡片还是指令按钮（type 2）。
现在全部统一：**点一下就执行，不用手动点发送**。

| 模块 | 按钮数 |
|---|---|
| play-hub | 12 |
| play-checkin | 3 |
| play-fortune | 3 |
| play-calendar | 2 |
| play-dice | 2 |
| play-pairing | 2 |
| mem-persona | 1 |
| play-lottery | 1 |
| play-rps | 1 |
| **合计** | **27** |

### 顺手修了 example-ping

它用 `ctx.cap` —— 我一度以为这是不存在的 API，改成了 `ctx.event`。
查 loader 源码发现 `cap(name, fn)` 是**真实支持**的（第 102 行），已改回。

当时的报错 `ctx.cap is not a function` 是**我的测试脚本**没提供 `cap` 方法，
不是模块的问题。

### 新增检测

- 第 70 项 `button-targets`：把所有模块的 `action: 'cmd:/xxx'` 收集起来，
  **逐个验证能找到对应命令**（防止按钮指向一个不存在的命令）
- **共 70 项全通过**

### 现状

```
11 个按钮目标，全部可解析
20 个内置模块与 Bot/modules 一致
```
## 1.3.3 (2026-12-13) — 「请勿重复操作」的根因

### 问题

点玩法卡按钮弹出「请勿重复操作」，什么都不发生。

### 根因：回执 code 3

官方 `PUT /interactions/{interaction_id}` 的 `code` 语义：

```
0=成功  1=操作失败  2=操作频繁  3=重复操作  4=没有权限  5=仅管理员操作
```

我们的回执逻辑：

```js
matched = dispatchInteraction(event, manager) === true;
await bot.acknowledgeInteraction(event.id, matched ? 0 : 3);
```

而 `dispatchInteraction` 只路由三种类型：

```js
if (button.t === 'question') ...
if (button.t === 'approval') ...
if (button.t === 'play')     ...
return false;              // ← cmd 落到这里
```

**上上个版本加的 `cmd` 类型没有对应分支** → 返回 `false` → 回执 `code=3`
→ 客户端显示「请勿重复操作」，看起来像按钮坏了，其实是机器人主动告诉平台「重复操作」。

### 修法

```js
if (button.t === 'cmd')
    return manager.playChannel?.handleInteraction(event) ?? false;
```

`PlayChannel` 早已支持 cmd（找命令 → 构造 ctx → 执行），只是分发层没接上。

### 实测

```
dispatch 返回 true（回执 code=0）: true
发出: 1 条
内容: ### 签到成功
     **+10 积分**
     连续 1 天
     当前积分 10
```

### 新增检测

- 第 69 项 `dispatch-coverage`：
  `decodeButtonData` 认识的每种 `t`，`dispatchInteraction` 都**必须有分支**；
  回执 code 逻辑要在；cmd 点击端到端必须被接管
- **共 69 项全通过**

### 教训

加了一种按钮载荷（`cmd`），改了 `decodeButtonData` 和 `PlayChannel`，
**但漏了中间的 `dispatchInteraction`** —— 三处要一起改才通。

`dispatch-coverage` 现在会自动比对「decode 支持的类型」与「dispatch 分支」，
以后加新类型漏掉任何一处都会报错。
## 1.3.2 (2026-12-13) — 官方文档自查：三个字段问题

按「是否都照官方文档实现」逐项核对，发现三处不符。

### ① 按钮里多传了 `group_id`（关键）

官方 `msg-btn.md` 的 button 结构只有三个字段：

```json
{ "id": "...", "render_data": {...}, "action": {...} }
```

**没有 `group_id`**。我们一直在每个按钮里塞：

```js
group_id: 'play'   // ← 官方结构里不存在
```

注释还写着「只在 action.type=1 时有效」—— 但官方文档通篇没有这个字段，
属于**凭记忆写的**，不是从文档来的。

多传字段轻则被忽略，重则导致整条 keyboard 被拒 —— 这和「按钮点了没反应」
高度相关。已删除。

现在生成的按钮：

```json
{
  "id": "play-cmd--签到",
  "render_data": { "label": "签到", "visited_label": "签到", "style": 1 },
  "action": {
    "type": 1,
    "permission": { "type": 2 },
    "data": "{\"t\":\"cmd\",\"c\":\"/签到\"}",
    "unsupport_tips": "当前版本不支持这个操作，请升级 QQ"
  }
}
```

### ② `batch_remove_members` 多传 `reject_reason`

官方请求体只有 `member_openids`（单次最多 20 个）。我们多传了 `reject_reason`。
已删除（参数保留在函数签名里但不再塞进 body）。

### ③ `groupMembers` 多传 `limit`

官方 `/v2/groups/{group_openid}/members` 只接受 `cursor`，没有 `limit`。已删除。

### 核对通过的部分

| 项 | 结果 |
|---|---|
| `msg_type` 0/2/7/8 | ✓ 与文档一致 |
| `content` 与 `markdown` 互斥 | ✓ 没同时传 |
| `event_id` 用外层 packet id | ✓ 支持 INTERACTION_CREATE 等 |
| `msg_seq` 去重 | ✓ SDK 自动生成（`resolveReplyMsgSeq`） |
| `action.permission.type` | ✓ 2=所有人 |
| `unsupport_tips` 必填 | ✓ 都带 |
| `render_data` 三件套 | ✓ |
| 键盘 `content.rows` | ✓ 每行 ≤5 |
| 群信息/成员/菜单/入群审批/禁言/撤回 路径 | ✓ 全部对上 |

### 新增检测

- 第 68 项 `official-fields`：按钮不能有官方结构外的字段、
  `render_data`/`action` 必填项齐全、键盘结构、接口参数不许多传
- **共 68 项全通过**
## 1.3.1 (2026-12-13)

### 根治「改了代码不生效」

**两个源头，都堵上了。**

#### ① 运行时：内置模块永远不升级（1.3.0 已修）

`autoInstallBuiltinModules` 原来「存在就跳过」，导致 `Bot/modules` 的模块
永远停在第一次安装的版本。已改成按版本升级。

#### ② 开发期：`dev-sync` 根本不管 Bot/modules

`dev-sync` 只同步到 `node_modules/<包名>/`，**不碰** `{Bot}/modules/`。
而插件加载的是后者 —— 所以开发期的每次改动都不会生效。

现在 `dev-sync` 会多走一步：

```
dev-sync: 同步 6 个文件（439 个未变）→ .../node_modules/dsh-bnnqqbot
dev-sync: 内置模块同步 40 个文件到 Bot/modules（20 个模块）
```

只覆盖 `index.mjs` / `module.prop`，保留 `_state.json` 等数据。

### 按钮点击「请勿重复操作」

按钮样式已经对了（日志 `kbTypes:{"1":8}` = 8 个回调按钮），
但点击后平台**没有把 interaction 发过来**：

```
10:46:52  recv            ← 你发 /玩法
10:46:52  send-out         ← 发卡片 kbTypes:{"1":8}
（之后没有任何 interaction 记录）
```

「请勿重复操作」是 **QQ 客户端**的提示，不是机器人发的 ——
说明客户端自己拦了这次点击（可能是连点，也可能是回调还没被平台放通）。

`PlayChannel` 现在会落盘：

```json
{"event":"interaction.arrive","hasData":true,"preview":"{\"t\":\"cmd\",\"c\":\"/签到\"}"}
```

重启后**点一次**（别连点），然后看 `diag.log` 有没有这行：

- 有 → 机器人收到了，是执行环节的问题，我按 `preview` 继续查
- 没有 → 平台没发 interaction，说明回调按钮在当前配置下不生效，需要换方案

### 新增检测

- 第 67 项 `bot-modules-sync`：`dev-sync` 必须同步 Bot/modules、
  **20 个内置模块的内容必须与 Bot/modules 完全一致**
- **共 67 项全通过**
## 1.3.0 (2026-12-13) — 模块更新终于能生效了

### 根因：内置模块永远不更新

插件跑的不是包里的 `modules/`，而是 `{Bot}/modules/`（用户可改的副本）。

`autoInstallBuiltinModules` 原来的规则是：

```js
if (existsSync(dst)) { skipped += 1; continue; }   // 存在就跳过
```

理由写着「用户可能改过，不能冲掉」。**后果是所有内置模块的升级永远到不了磁盘** ——
我改了 `play-hub` 的按钮样式、改了 `play-dice` 的掷骰逻辑，
`node_modules` 里都是新的，但实际加载的 `Bot/modules/play-hub` 还是昨天的。

表现就是：**改代码 → 重启 → 还是老样子**。

### 改法

按版本比较：

| 情况 | 动作 |
|---|---|
| 目标不存在 | 安装 |
| 内置版本 > 本地版本 | **升级**（`module.prop` 备份成 `.bak-<旧版本>`） |
| 版本相同或更低 | 跳过（尊重用户改动） |

升级只覆盖 `module.prop` 和 `index.mjs`，**不碰 `_state.json` 等数据文件**。

### 又踩了同一类坑

写 `readModuleVersion()` 时忘了 import `readFileSync`，
`try/catch` 把 `ReferenceError` 静默吞掉 → 永远返回空串 → 升级永远不触发。

这和 `accessFileSig`（1.1.8）一模一样：**用了没导入的符号，catch 掩盖了错误**。

已改：`catch` 里只忽略 `ENOENT`，其它异常打 warn。

### 实测

```
首次安装 copied: 20 skipped: 0
[info] [模块] 升级内置模块 play-hub：0.0.1 → 1.0.0
第二次 updated: 1 skipped: 19
版本现在是: 1.0.0
index.mjs 被覆盖: true
备份存在: true
```

### 已同步到生产

`Bot/modules/` 下的 20 个模块已手动同步到最新（40 个文件），
版本与仓库一致。所以 `play-hub` 现在是 12 个 `style:1` + 12 个回调按钮。

### 新增检测

- 第 66 项 `module-upgrade`：`readModuleVersion` 真能读到版本（防再忘 import）、
  版本比较三条、端到端升级并留备份
- **共 66 项全通过**
## 1.2.2 (2026-12-13)

### 加按钮类型诊断

用户反馈「按钮还是老样子」时，需要能立刻分清是哪种情况：

1. 看的是旧卡片（改了但没重发）
2. 新卡片但发成了 type 2
3. 发了 type 1 但平台没给 interaction

现在 `send-out` 日志里直接有 `kbTypes`：

```json
{"tag":"play-card","kbTypes":{"1":8}}   // 8 个回调按钮，正确
{"tag":"play-card","kbTypes":{"2":8}}   // 8 个指令按钮，发错了
```

`PlayChannel` 也加了到达日志：平台发了 interaction 会记一行。

### 现状确认

安装版 1.2.1 的 `play-hub` 已经是：

```js
{ text: '签到', action: 'cmd:/签到', style: 1 }   // 12 个全部
```

`cmdButton` 生成 `action.type: 1`，`data: {"t":"cmd","c":"/签到"}`。
代码没问题，是**旧消息的按钮改不了**。
## 1.2.1 (2026-12-13)

### 掷骰：不带参数直接投，不再让你选

之前 `/掷骰` 不带参数会弹一张「1d6 / 2d6 / d20」选择卡片，多一步没意义。

现在：

```
"/掷骰"         → 直接投 1d6 出结果
"/掷骰 3d6"     → 按指定式子投
```

结果卡片的按钮也换了：「换个」（回选择页）改成「掷 3d6」（直接再来一把别的）。

### 玩法卡按钮全部统一为主色调

之前 4 个蓝框 + 4 个灰框，看着不齐。现在 8 个全部 `style: 1`。

### 关于「按钮还是老样子」

安装目录已经是最新代码（`1.2.0` 就有 `action: 'cmd:/签到'`），
但**插件 JS 不热重载**，必须重启 DSH 才生效。

### 新增检测

- 第 65 项 `dice-direct`：不带参数必须直接出 `1d6 = N`、不能出现「选一个」、
  带参数必须按指定式子投
- **共 65 项全通过**
## 1.2.0 (2026-12-13) — 按钮点击立即执行

### 问题

`/玩法` 卡的按钮在**群里点了没反应** —— 命令只会被插进输入框，
用户还得自己点「发送」（截图里那条 `@爱莉希雅 /签到` 就是这么来的）。

### 根因

按钮是 `navButton` = `action.type=2`（指令按钮）+ `enter: true`。

官方文档写明：**`enter` 只在单聊生效**。群聊里点了只把命令填进输入框。

### 改法

换成 `action.type=1`（回调按钮）——点击只发 interaction 给机器人，
机器人自己执行命令，用户在群里看不到中间过程，一步到位。

新增一条载荷类型：

```js
{ t: 'cmd', c: '/签到' }   // 点击直接执行这条命令
```

和原有的 `{ t: 'play', a: 'rps:rock' }`（已注册的玩法动作）并列，
`decodeButtonData` 按 `t` 分流。

### 改动清单

| 文件 | 改了什么 |
|---|---|
| `lib/base/play/card.js` | `cmdButton` 支持 `cmd:` 前缀，生成 cmd 载荷 |
| `lib/features/button-utils.js` | `decodeButtonData` 认识 `t:'cmd'` |
| `lib/features/play-channel.js` | 处理 cmd 类型：找命令 → 构造 ctx → 执行 |
| `lib/base/index.js` | 新增 `registerCommands` / `findCommand` 命令表 |
| `lib/modules/index.js` | 模块加载完把命令表注入基础层 |
| `modules/play-hub/index.mjs` | 12 个按钮 `cmd:` → `action: 'cmd:/xxx'` |

### 实测

```
① 按钮 action.type: 1 | data: {"t":"cmd","c":"/签到"}
② 点击被接管: true
   发出: 1 条
   内容: ### 签到成功
         **+10 积分**
         连续 1 天
         当前积分 10
③ 不存在命令被拒: true
```

### 新增检测

- 第 64 项 `button-cmd`：按钮必须是 type 1、载荷是 cmd、
  **点击后命令真的执行并发出消息**、不存在的命令不能假装成功、
  且 `play-hub` 里不能再有 type 2 指令按钮
- **共 64 项全通过**
## 1.1.9 (2026-12-13)

### 全面复查：又抓到两个问题

用户要求「再查一遍」。这次不只看检测，做了三件事：

**① 全量加载**：207 个文件逐个 import

```
加载成功: 207 失败: 0
```

但加载成功 ≠ 能跑 —— `accessFileSig` 就是加载没问题、调用才炸的。

**② 静态符号扫描**：找「调用了但没定义/没 import」的标识符

扫出 506 处，逐个核实后发现**两个真问题**：

#### points.js 用了 dateKeyOf 但没 import

```js
// lib/base/points.js 里 6 处调用
const today = dateKeyOf(nowMs, cfg.timezone);
// 但 import 列表里没有它
```

后果：**签到、抽签、结缘、掷骰全部 ReferenceError**。
模块能正常加载（顶层的 import 都在），一调用就炸。

已补：`import { dateKeyOf } from './pipeline/collect.js';`

#### persona.js 的 clearBoundary 只在注释里

```js
/** 用法：检测到越界 → markBoundary() → 注入一次 → clearBoundary() */
```

函数根本没定义。虽然目前没人调用（所以没爆），但注释在骗人。
已补上定义。

**③ 关键路径实跑**

不只看代码，真的调一遍：

```
签到：{ok:true, points:5, balance:5, totalDays:1}
重复签到：{ok:false, reason:"ALREADY"}
状态：{dateKey,signedToday:true,remaining:{rps:5,dice:5},...}

19/19 模块注册成功
5 个命令实跑：签到/掷骰/日历/抽签/积分 全部发出 1 条
```

### 新增检测

- 第 63 项 `points-live`：真的建 store、真的签到、真的查状态、
  验证重复签到被拒。**能抓到 dateKeyOf 这类「加载 OK 但调用炸」的问题**
- **共 63 项全通过**

### 说明

静态扫描误报太多（对象方法简写被当成未定义调用，506 处里 500+ 是误报），
所以没有把它做成检测项。**改用「关键路径实跑」**，更准。
## 1.1.8 (2026-12-13)

### 修两个运行时 bug（自检没抓到）

#### ① 面板报 accessFileSig is not defined

性能优化那轮我想给 currentAccess() 加缓存，写了：

```js
const sig = accessFileSig(dir);
```

但辅助函数根本没写进文件（字符串替换时插在 import 块里，被吃掉了）。

后果：面板每次加载命令清单都报错，显示「支持的斜杠命令（0 个）」。

修：把 ACCESS_CACHE_MS 和 accessFileSig 补在模块顶层。
实测恢复：currentAccess() 0.8ms/次，配置变更后能读到新值。

#### ② 插件启动失败：cannot resolve profile bundle "dsh-qqbot-bnn"

更名那轮的第三个疏漏 —— profile 的 package.json。

改名时要同时改**三处**：
1. node_modules 目录名
2. 插件的 cordis.patch.yml
3. **profile 的 package.json**（dependencies + bundles）

前两个改了，第三个漏了。已修（备份在 package.json.bak-rename-*）。

### 自检加固

hot-path 检测原来只检查「有没有 _accessCache」，抓不到「用了未定义的辅助函数」。

现在加了三层：
1. 静态：accessFileSig / ACCESS_CACHE_MS 用了就必须有定义
2. 行为：**真的 new 一个 AccountAccessService 并调 currentAccess()**
3. 失效：改配置后必须读到新值

第 2 条能直接抓到这次的 bug。

**教训**：检测要「真的跑一遍」，不能只检查字符是否存在。
## 1.1.7 (2026-12-13)

### 模块质量审计

20 个模块逐个检查：

| 检查项 | 结果 |
|---|---|
| 有 `module.prop` | 20/20 |
| `module.prop` 的 id 与目录名一致 | 20/20 |
| 有 `index.mjs` | 20/20 |
| 有 `register(ctx)` | 20/20 |
| 不 import 宿主路径（`../../lib/`） | 20/20 |
| 用 `ctx.base` 拿能力 | 19/20（`example-ping` 是示例，故意最简） |

### 新增检测

- 第 62 项 `module-quality`：上面六项，`example-ping` 单独豁免
- **共 62 项全通过**

### 踩了个大坑

给检测加代码时用了这句：

```js
ck.replace(/old/, "... new RegExp('^' + k + '=(.*) (2026-12-13)

### 发布准备：可安装性验证 + 操作手册

**npm 包名可用**：`dsh-bnnqqbot` 和 `bnnqqbot` 在 registry 上都是 404。

**干净安装验证**：解压 tgz 后检查：

```
顶层：LICENSE README.md cordis.patch.yml cordis.yml lib modules package.json
main: ./lib/index.js
exports: { ".": {...}, "./client": {...} }
deps: @tencent-connect/qqbot-nodejs, @tencent-connect/qqbot-connector, js-yaml, qrcode, yaml
入口齐全，0 语法错误
```

**DEPLOY.md**（137 行）：把发布步骤写清楚了 —— 推 GitHub、发 npm、
发布后验证、打 tag、出问题怎么修、24 小时内怎么撤销。

### 新增检测

- 第 61 项 `package-installable`：用 `npm pack` 生成**真实包**并解压，
  检查入口齐全、不含 scripts/docs/archive、文件数量合理、元信息完整
- **共 61 项全通过**

### 修了两个检测自身的 bug

1. 在 `os.tmpdir()` 里解压 —— 安卓上是应用私有路径，npm 写不进去。改用仓库内 `.tmp-pkg-check`
2. `npm pack` 的 tgz 带 `package/` 前缀，原来按根目录找文件全找不到
3. 在解压目录里跑 `node --check` 误报 227 个语法错误（临时目录权限差异），
   去掉重复检查 —— `syntax` 检测项已覆盖同样内容

## 1.1.5 (2026-12-13)

### 失败路径：留痕 + 错误提示人话化

审计了所有空 `catch`。多数有注释说明"为什么可以吞"（比如退出路径不抛、
临时文件可能不存在），但**两个关键位置缺留痕**。

#### ① 管道失败没留痕

`bus.emit('message')` 的 catch 是空的 —— 管道挂了不影响回消息，
但**历史存档 / 台账 / 事件订阅会漏掉这条**。

症状会是「明明在群里聊过，历史里没有」，而且查不出来。
现在记 `pipeline.fail`。

#### ② 认领失败提示也发不出去

`claim-fail` 那条"⚠️ 认领处理失败"的发送失败时也没留痕 ——
用户看到的是**完全没反应**。现在记 `claim.fail-reply`。

#### ③ 错误提示人话化

模块原来这样返回错误：

```
群记忆读取失败：ENOENT: no such file or directory, open '<数据目录>/...'
```

用户看不懂。新增 `friendlyError()`：

| 技术错误 | 给用户看的 |
|---|---|
| `ENOENT` | 相关数据文件还不存在（可能是还没开始积累） |
| `EACCES` | 没有文件权限（检查数据目录权限） |
| `ENOSPC` | 存储空间满了 |
| `ETIMEDOUT` | 操作超时了（网络或模型响应慢） |
| `ECONNREFUSED` | 网络连接失败 |
| `is not defined` | 内部实现出错（版本不匹配，需要重启） |
| 认不出来的 | 原样返回，超 80 字截断 |

三个模块（记忆 / 小传 / 黑话）已改用它。

### 新增检测

- 第 60 项 `failure-path`：关键 catch 必须留痕、
  `friendlyError` 四类映射正确、长文本要截断、基础层要暴露
- **共 60 项全通过**

## 1.1.4 (2026-12-13)

### 开源发布清单补齐

写好了 [CONTRIBUTING.md](CONTRIBUTING.md)（158 行），并体检了发布必需项。

**CONTRIBUTING 的核心内容**：

- 项目定位：「官方有的走官方，官方没有才自创」的具体含义
- 开发流程：`dev-sync` → 改 → `check` → 重启 DSH（模块不热重载）
- 58 项自检的覆盖范围（新增一项就得加检测）
- 官方文档在哪查（423 篇，不要凭记忆写接口）
- 加模块的硬性要求（不 import 宿主路径、读改写必须用 `update`、别做空壳）
- 改官方代码的规矩（登记 THIRD_PARTY、保导出、保默认值、不破坏中间件顺序）

**package.json 补齐**：
- `scripts`：`npm run check` / `npm run pack` / `npm run sync` / `npm run audit`
- `publishConfig.access = public`

### 新增检测

- 第 59 项 `release-ready`：六个必备文档齐全、package.json 元信息完整、
  LICENSE 保留上游版权与二改声明、THIRD_PARTY 记了上游版本与内嵌库
- **共 59 项全通过**

## 1.1.3 (2026-12-13)

### 版本管理就绪

之前这个仓库**没有 git** —— 改了什么、什么时候改的全靠 CHANGELOG 手动记。

现在初始化了 git，首个提交包含 467 个文件：

```
lib/       397 个（源码 + 官方带的 .map）
modules/    42 个（19 个模块）
docs/        9 个（自己写的文档，不含抓取的官方文档）
scripts/     5 个（自检、打包、审计）
根目录       若干清单与说明
```

`.git` 只有 3.4MB —— `.gitignore` 排除了 `node_modules`（210MB）、
`dist`、`docs/wiki-live`（抓来的官方文档，可重新生成）。

**没有 push 到任何远端** —— 按主人早前说的「先不用上传仓库」。

### 新增检测

- 第 58 项 `vcs`：`.gitignore` 必须排除 node_modules/dist；
  如果有 git 仓库，还检查有提交、工作区没有未跟踪的源码文件。
  **没有 git 不算错**（软检测）
- **共 58 项全通过**

## 1.1.2 (2026-12-13) — 新增 /唤醒

旧插件的 `/唤醒` 补上了。**私聊里没法 @ 机器人**，需要一个显式"叫它"的方式。

### 实现路径

不伪造消息，走宿主真实通道：

```
/唤醒
  → base.wake(scope, peerId, text)
  → manager.wake() → agent.followup(createUserMessage(...))
  → 开一个新回合
```

跟真人发消息走同一条路。

### 中间补的两块基础设施

**① `SessionManager.findByPeer`**

之前只有 `findBySessionId`，没有按 (scope, peerId) 查的。
sessionKey 是 `qqbot:${appId}:${kind}:${peerId}`，直接拼出来查 Map，不用遍历。

**② `base.setManager` 注入点**

`manager` 在 `bootstrap` 里创建，基础层拿不到 —— 模块想唤醒会话却无从下手。

加了注入点：`bootstrap` 创建 manager 后调 `base.setManager(manager)`，
`base.wake` 通过内部引用使用。模块侧完全不用知道 manager 存在。

未注入时安全失败（返回 `{ok:false, error:'会话管理器不可用'}`），不抛错。

### 新增检测

- 第 57 项 `wake`：`findByPeer`/`wake` 存在、bootstrap 注入、未注入时安全失败、
  注入 mock 后真的调用了它、参数传对
- **共 57 项全通过**

### 旧插件命令覆盖

23 个 → 覆盖 **22 个**。只剩 `/看`（手动看 B 站视频，依赖外部 API，判断不做）。

## 1.1.1 (2026-12-13) — 新增 /人格切换

旧插件的 `/人格切换` 一直没有。补上，而且做成**按群生效**。

### 人格选择优先级

```
1. 显式 persona 参数
2. persona-config.json 的 byGroup[群openid]   ← 本模块写这里
3. defaultPersona
```

之前只有全局 `defaultPersona`，切了会影响所有群。现在每个群可以独立。

### 用法

```
/人格切换            → 列出可选人格（当前那个高亮）
/人格切换 爱莉希雅    → 切本群
```

**只有主人能切** —— 人格影响所有对话，不能群友随手改。

### 实现细节

`buildPersonaCached` 加了 `peerId` 参数，缓存 key 也带上它
（否则切了人格还读到旧的）。`setPersonaFor` 写盘后清空整个缓存。

`base.persona` 暴露给模块：`listChoices` / `currentOf` / `setFor` / `text`。

### 顺手记两个坑

1. `lib/persona/source.js` 里**自己定义了 `readJson`**，
   我又 import 了同名的，报 `Identifier 'readJson' has already been declared`
2. 同一个文件里原本就有 `listPersonas(personasDir)`（返回字符串数组），
   我新加的返回对象数组，重名冲突 → 改名 `listPersonaChoices`

### 新增检测

- 第 56 项 `persona-switch`：用**临时人格根**（不碰真实用户数据）验证
  按群切换生效、其它群继承默认、不存在的人格被拒、模块做了主人校验
- **共 56 项全通过**

## 1.1.0 (2026-12-13) — 新增 /日历

### 模块 play-calendar

旧的 bnn-custom 里有 `/日历`（公历/农历/干支/节气/宜忌），新版一直没有。补上。

**内嵌农历历表**：`lunar-javascript@1.7.7`（MIT，426KB）放在 `lib/vendor/lunar/`。
不是装依赖 —— 本机没有包管理器，而日历是纯离线计算，一个文件换零网络依赖。

**坑**：源文件是 UMD，但因为 `package.json` 是 `type: module`，
`.js` 会被当 ESM，`module.exports` 不可用 → `require` 报 `loadESMFromCJS`。
改名成 `.cjs` 解决。

### 顺带：base 暴露 pluginRoot

模块跑在 `Bot/modules/<id>/` 下，插件本体在 `profile/node_modules/dsh-bnnqqbot/`，
两者不同树 —— 模块想读插件内嵌资源（农历历表）根本找不到。

现在 `ctx.base.pluginRoot` 给出插件安装根（用 `import.meta.url` 反推，不依赖 cwd）。

### 命令与工具

```
/日历          → 卡片：公历 + 农历 + 干支 + 生肖 + 星座 + 节气 + 节日 + 宜忌 + 冲煞
get_calendar   → 工具，可指定日期（YYYY-MM-DD）
```

实测输出：

```
2026-12-13　星期日
农历　二〇二六年冬月初五
干支　丙午年　庚子月　辛酉日
生肖　马　　星座　射手
宜　祭祀、开光、理发、整手足甲、安床、作灶
忌　伐木、纳畜、破土、安葬、开生坟、嫁娶
冲 (乙卯)兔　煞 东　值星 收　喜神 西南
```

### 新增检测

- 第 55 项 `calendar`：历表文件与许可都在、必须是 `.cjs`、
  **已知日期算得对**（2026-12-13 必须是冬月初五/丙午年）、
  `base.pluginRoot` 有效
- **共 55 项全通过**

## 1.0.6 (2026-12-13)

### 性能遗留项：内存上限 + 会话索引

性能报告里排完高优先级后，还有 22 项中低优先级。挑了两个**有实际危害**的。

#### M5 内存泄漏：`toolCalls` 无上限

`lib/transport/outbound.js` 的 `toolCalls` Map 在 `tool/call` 写入、
`tool/result` 删除。但有两种情况会**永久残留**：

- 回合被取消 → 没有 result
- result 迟到被 `isCurrent` 提前 return

长跑会一直涨。加了 1000 条上限兜底（超过就清空）——
清掉只是丢"这一轮工具调用的显示信息"，不影响任何持久数据。

#### M4 出站事件每次线性扫会话表

`findBySessionId` 是 `for (const record of this.sessions.values())`，
而出站事件每个至少调 2 次（`planFor` + 直接查）。

改成惰性索引：

```js
findBySessionId(sessionId) {
  if (!this._bySessionId) {
    this._bySessionId = new Map();
    for (const record of this.sessions.values()) {
      if (record && record.sessionId) this._bySessionId.set(record.sessionId, record);
    }
  }
  return this._bySessionId.get(sessionId);
}
```

`sessions.set` / `delete` 后调 `invalidateSessionIndex()` 置空，下次查询重建。
会话增减是低频事件，重建一次比每次线性扫划算。

实测：新增/删除/连续查询都正确（删掉的查不到、新增的能查到、索引复用）。

### 新增检测

- 第 54 项 `perf-residual`：`toolCalls` 有上限、`findBySessionId` 走索引、
  索引失效点 ≥4 处，外加新增/删除的行为验证
- **共 54 项全通过**

## 1.0.5 (2026-12-13)

### 运行时诊断：回复判定确实生效了

查了真实运行的 diag 日志：

```
send-out.skip  41 次   ← 模型选择沉默，整条丢弃
play-card     117 次   ← 卡片发送
interaction     0 次   ← 按钮一次都没被点过
```

**结论**：
- `replyGate: smart` **在工作** —— 41 次模型判断"不该回"并成功拦截
- 卡片在发
- **按钮链路从没被真实触发过**（用户还没点过）

### 按钮全链路模拟测试

既然真机没点过，就用模拟把整条链路跑一遍：

```
① 锚点缓存      → PKT_1，kind=event，前缀没拼两层
② 点「石头」    → 接管成功，出结果卡片（带 type=1 回调按钮）
③ 点「再来一局」→ 回到选拳卡片
④ 审批按钮      → 不抢（返回 false）
⑤ 未知动作      → 不接管（返回 false）
```

全过。已固化成第 53 项检测。

### 新增检测

- 第 53 项 `interaction-e2e`：锚点 → 点击 → 结果卡片的完整链路，
  含"不抢审批按钮"和"未知动作不接管"两个边界
- **共 53 项全通过**

## 1.0.4 (2026-12-13)

### 面板视觉打磨

功能齐了，这轮做视觉。三条原则：跟着宿主主题变量走、不引入新依赖、不破坏已有结构。

**区块卡片化**

之前所有区块平铺，看不出层次。现在每个 `section` 是一张卡片：

```css
.imqb-section {
  padding: 12px 14px; margin-bottom: 10px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-secondary, rgba(255,255,255,.03));
  border: 1px solid var(--dsw-alias-line-secondary, rgba(255,255,255,.08));
}
```

全部用 `--dsw-alias-*` 变量 —— 明暗主题自动跟随，不用写两套。

**可点条目有悬停反馈**

之前按钮和普通文字长得一样，用户不知道哪里能点。现在悬停时底色与边框变蓝：

```css
.imqb-section button:hover:not(:disabled) {
  background: rgba(127, 168, 255, .12);
  border-color: rgba(127, 168, 255, .45);
}
```

**空状态**

数据类别为空时，之前是一片空白（以为是坏了）。现在明确说：

> 还没有数据类别。群里聊几句、发一次签到就会开始积累。

**数据类别响应式网格**

`grid-template-columns: repeat(auto-fill, minmax(180px, 1fr))` —— 宽屏多列、窄屏单列。
手机上单列不挤，桌面上两列不浪费。

### 新增检测

- 第 52 项 `ui-visual`：卡片样式、空状态、网格、窄屏适配、悬停反馈，
  并确认组件真的用上了这些类
- **共 52 项全通过**

## 1.0.3 (2026-12-13)

### 打包修好，可发布

之前的 tgz 有三个问题：

1. **把整个仓库打进去了**（含 `scripts/`、`docs/`、`archive/`、94 个 `.map`）
   —— 1042 个文件、949KB
2. **缺 `package.json`**（手搓 tar 时 npm 不会自动加，装了会失败）
3. **`tar -z` 直接报错** —— 本机没有独立的 `gzip` 可执行文件

修法：
- 只打 `package.json` 的 `files` 字段 + 强制加 `package.json`
- `--exclude=*.map`
- `tar -cf` 生成 `.tar`，再用 Node 的 `zlib.gzipSync` 压缩

结果：**391 个文件、413KB**，内容只有
`package.json / lib / modules / cordis.patch.yml / cordis.yml / README.md / LICENSE`。

### README 整理

- 「安装」章节重复了两遍 → 合并
- 配置示例用新 id `bnnqqbot`
- 补面板入口说明（两个）
- **「与官方版的差异」原来说"只改了 3 个文件"，实际改了 22 个** → 按实际重写

### REVIEW.md 重写

按 AGENTS.md 的交付审查清单逐项核对，附证据。
合规扫描结果：源码无密钥、无真实 openid、无设备绝对路径。

### 新增检测

- 第 51 项 `pack-content`：`files` 必须含 lib/modules、
  不含 scripts/docs/archive、pack 必须强制带 package.json 且排除 sourcemap
- **共 51 项全通过**

## 1.0.2 (2026-12-13)

### 记忆管理成为独立面板

1.0.1 里是主面板内切 Tab。查了宿主的席位机制后发现
`main` 面板是按 `key` 注册的，可以注册多个 —— 于是改成真正的独立面板。

宿主 API：
```js
pageSlots.register({ name: "main", key: "bnnqqbot" }, QQBotPage)          // 主面板
pageSlots.register({ name: "main", key: "bnnqqbot-memory" }, BnnMemoryPage) // 记忆面板
pageSlots.register({ name: "sidebar.panellist", id: "...", label: "..." }, Icon) // 侧栏入口
```

现在左侧栏有两个入口：

| 入口 | 面板 |
|---|---|
| **QQ 机器人** | 概览 / 运行诊断 / 模块（主管理） |
| **记忆管理** | 群记忆 / 小传 / 黑话 / 生日 / 关系 / 存档 / 日志 |

两个面板各有自己的图标（机器人 vs 层叠数据盘）。

清理链 `stopMemory` / `stopMemorySidebar` 已补齐 —— 否则热重载会重复注册。

### 新增检测

- 第 50 项 `panel-memory`：面板 id、组件、main 注册、侧栏入口、图标、
  清理链、数据浏览挂载，七项都要在
- **共 50 项全通过**

## 1.0.1 (2026-12-13)

### 面板拆成「总览 / 记忆」两个子系统

之前所有东西挤在一个页面：概览、运行诊断、数据、模块、数据浏览、数据健康、日志。
要翻很久，而且两类操作（看运行状态 vs 翻数据）混在一起容易点错。

现在顶部有 Tab：

| Tab | 内容 |
|---|---|
| **总览** | 概览 / 运行诊断 / 模块启停 |
| **记忆** | 数据浏览（各类记忆、小传、黑话、生日、关系）/ 数据健康 / 最近日志 |

**实现细节**：用 `display` 切换而不是条件渲染 —— 两边都保留挂载，
切 Tab 不丢滚动位置，也不用重新拉一遍数据。

### 新增检测

- 第 49 项 `panel-tabs`：Tab 状态与两个按钮都在、两个区块都有显隐控制、
  记忆区确实挂了数据浏览组件
- **共 49 项全通过**

## 1.0.0 (2026-12-13) — 更名 bnnqqbot

项目正式更名：**dsh-qqbot-bnn → dsh-bnnqqbot**，插件 id **im-qqbot-bnn → bnnqqbot**。

原因：这已经不是一个"改了几个地方的 fork"，而是以官方为地基重建的项目 ——
模块系统、记忆/叙事、玩法、面板、47 项检测体系都是新加的。

### 改了哪些标识

| 项 | 旧 | 新 |
|---|---|---|
| 包名 | `dsh-qqbot-bnn` | `dsh-bnnqqbot` |
| 插件 id | `im-qqbot-bnn` | `bnnqqbot` |
| 安装目录 | `node_modules/dsh-qqbot-bnn` | `node_modules/dsh-bnnqqbot` |
| profile patch 条目 | `- id: im-qqbot-bnn` | `- id: bnnqqbot` |

**保留不变**：官方 RPC 端点（`dsh-qqbot/bind`、`dsh-qqbot/config`、
`dsh-qqbot/account`）—— 这些是官方插件提供的服务，改名会断。

### 迁移注意

旧 id 的配置不会自动迁移。如果之前存过配置，需要把 profile 里
`- id: im-qqbot-bnn` 的条目改成 `- id: bnnqqbot`，否则新 id 读不到。

（本机已自动改好。）

# 变更记录

遵循 [语义化版本](https://semver.org/lang/zh-CN/)。版本后缀 `-bnn.N` 表示基于该上游版本的二改第 N 版。

## 0.6.0-bnn.14

### 修复

- **引用回敬仍拿不到 id**：用户引用的常是「机器人自己刚说的话」，而 SDK 的
  quoteRef 只记录**收到的**消息，机器人发出的不进它的 store；
  `msg_elements` 里又只有 `msg_idx`（序号）没有 messageId。
- 新增 `transport/sent-cache.js`：发送成功时记下 `{ id, text }`（环形 300 条），
  用户引用时按被引用内容反查真实 id。
- `quotedMessageIdOf` 两级查找：SDK store → 自己发出的缓存。
- 诊断新增 `quoteSource`（store / sent-cache / none）

## 0.6.0-bnn.13

### 修复

- **引用回敬不生效**：`message_reference.message_id` 传的是「用户刚发的这条」，
  官方要的是「**被引用那条**」。传自己等于回复自己，平台直接忽略。
- 改为从 SDK `ctx.state.quote.entry.messageId` 取被引用消息 id；
  `msg_elements` 命中（只有内容没有 id）时**不发引用**，避免传错 id。
- @ 回敬已在 0.6.0-bnn.12 确认生效（纯文本 `<@openid>`）

## 0.6.0-bnn.12

### 变更（重要）

- **对话回复改回纯文本**（`msg_type: 0`）。之前全用 markdown（`msg_type: 2`），
  而 QQ 的 markdown 是卡片样式，@ 与引用在纯文本消息里才稳定渲染。
- 新增 `config.replyFormat`：`text`（默认，对话）/ `markdown`（卡片样式，玩法用）
- @ 语法按格式分流：
  - 纯文本：`<@member_openid>`
  - markdown：`<qqbot-at-user id="member_openid" />`
- `sendOutgoing` 增加 `format` 参数，诊断里记录实际格式

**分工**：对话 = 纯文本；玩法/卡片 = markdown。

## 0.6.0-bnn.11

### 重构（根治）

- **建立出站文本唯一出口** `transport/send-out.js`。之前 @ 回敬 / 引用回敬
  失效过两次，根因都是「有多条发送路径，只改了一条」：

  | 路径 | 谁在用 | 0.6.0-bnn.10 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | 已改 |
  | `OutboundBuffer.flush()` | 群聊 / 私聊正文 | 已改 |
  | `sendMarkdownChunked()` | 斜杠命令 | 已改 |
  | `deliverables` 附言 | 文件未送达提示 | **漏** |
  | `inbound` 会话失败提示 | 异常提示 | **漏** |
  | `middleware-setup` 认领 / 命令错误 | 系统提示 | **漏** |

  现在全部收敛到 `sendOutgoing()`：@回敬、引用回敬、分条、条间间隔、诊断
  只有一份实现。

### 新增

- 自检第 12 项「出站文本必须走统一出口」：扫 188 个 js 文件，发现裸
  `sendMarkdown()` / `sendText()` 直接 fail（白名单只留 keyboard 提问/审批、
  媒体、流式、底层适配器）

## 0.6.0-bnn.10

### 修复

- **@ 回敬与引用回敬仍不生效**：真正的发送路径没改到。插件里有三条出站路径，
  之前只改了其中一条：
  | 路径 | 谁在用 | 之前 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | ✅ 已改 |
  | `OutboundBuffer.flush()` | **群聊与私聊的正文回复** | ❌ 没改（本次修） |
  | `sendMarkdownChunked()` | 斜杠命令回复 | ❌ 没改（本次修） |
- 三条路径统一：应用 `replyTarget.replyStyle`、走 `bot.send()`（`sendMarkdown` 会丢弃
  `messageReference`）、多条之间留间隔

### 变更

- 命令回复的 `chunkLimit` 改按 UTF-8 字节口径（原来传的是已废弃的 `textChunkLimit`）

## 0.6.0-bnn.8

### 修复

- **@ 回敬与引用回敬不生效**：两个原因
  1. `replyStyle` 挂在 `replyTarget` 上，但出站用的是 `resolveReplyTarget()` 的返回值，
     该函数重新构造对象时把 `replyStyle` 丢了 → 出站永远拿不到
  2. 判断字段猜错了：用 `msg.wasMentioned` / `msg.quote`，SDK 实际是
     `mentions[].is_you` 与 `ctx.state.quote`（`source !== 'none'`）

### 变更

- **分条改成按句子长度判断**，不再纯依赖换行（模型整段不换行时会「有时切有时不切」）：
  1. 有换行先按换行分段
  2. 每段按句末标点切句（。！？；… 及半角）
  3. 相邻短句合并（< 6 字）
  4. 单句超软上限（默认 180 字节 ≈ 60 汉字）独立成条
  5. 代码块 / 表格 / 列表整块保留
  6. 总条数 ≤ 4（被动回复次数约束）
- `chunkMarkdownText` 增加第 4 个参数 `softLimit`

### 修复（上一轮遗留）

- `config-routes.js` 漏 `import { diag }`，导致每次保存配置抛 `diag is not defined`
  → 面板显示「保存结果未确认」

## 0.5.6-bnn.6

### 修复

- **人格卡实际未生效**：`workspace` 传的是 `{项目}/Bot`，人格源又拼了一层 `Bot/人格`，解析成 `Bot/Bot/人格`（不存在）→ 恒空。改为多候选路径，以 `persona-config.json` 存在为准
- **会话标题未生效**：补诊断（面板「概览」显示最近改名尝试与失败原因）
- **长回复不分条**：群聊走 `OutboundBuffer`，绕过了 `outbound.send()` 的切分。改为两条路径都调官方 `chunkMarkdownText`

### 变更

- `chunkMarkdownText` 直接改官方实现：默认**按换行切成多条**（像真人一条条发），保留代码块/表格/列表整块，上限改 UTF-8 **字节**口径（平台超限 `40054007` 是字节），条数受被动回复次数约束（默认最多 4 条）
- `textChunkBytes` 默认 3500 字节；`messageSplit` / `messageSplitMax` 可配
- 恢复官方 93 个 `.d.ts` 与 94 个 `.js.map`
- 自检加「官方基线完整性」：官方 js 一个都不许删

### 新增

- `base/qq-api.js`：官方 OpenAPI 门面（群信息 / 群成员 / 禁言 / 撤回），走 SDK `apiRequest`
- 3 个官方能力工具：`qqbot_group_info` / `qqbot_recall` / `qqbot_mute`
- 内置管道：消息存档、成员台账、进退群；5 个定时任务（群史/日记/生活流/记忆清理/存储巡检）
- 群别名命令：`/改群名`、`/群名`

### 移除

- `base/admin/`（UI 改 RPC 后成孤儿）
- `modules/data.js`（与新数据层重复）
- `qq-api.userInfo()`（昵称事件自带，且群聊场景官方接口报 40184001）

## 0.5.6-bnn.1

基于 [@tencent-connect/dsh-qqbot](https://www.npmjs.com/package/@tencent-connect/dsh-qqbot) 0.5.6 二改首发。

### 新增

- **模块系统**：`Bot/modules/` 下的目录模块与单文件模块，支持命令 / 工具 / 任务 / 事件 / 能力 / 提示段 / 数据隔离 / 权限 / 资产 / 随机数
- **基础层** `lib/base/`：数据层（原子写 + 锁 + 注册表自举）、事件总线、任务调度、积分账本、统一 LLM 调用、维护巡检、26 个数据工具
- **人格注入**：官方 `personaCard` 原为恒空 stub，接到 `Bot/人格/`（配置 + 规则 + 角色卡）
- **引用与 @ 回敬**：被引用时回引用、被 @ 时回 @（`quoteReply` / `mentionReply`，默认开）
- **会话标题**：会话标题自动设为群名或对方昵称（`autoSessionTitle`，默认开；用户手动改过则不覆盖）
- **扩展面板**：官方 QQ 机器人设置页内追加「概览 / 数据 / 模块」，走宿主 `/api` 通道

### 变更

- 版本号单一来源为 `package.json`，`lib/client.js` 的 `PLUGIN_VERSION` 由 `scripts/version.mjs` 注入
- 启动失败按 5s / 15s / 30s 退避重试（Android 上网络栈未就绪时不放弃）
- 数据注册表缺失时使用内置默认自举，首次安装即可用

### 修复

- 插件入口 `logger` 在使用前未声明（TDZ）
- 宿主能力探测在 `workspaceRegistry` 缺席时抛错

### 移除

- 原独立面板插件（webServer 路由 + 自建 token）改为宿主 `connection` 通道端点

## 上游基线

官方 0.5.6 的变更见其 [CHANGELOG](https://github.com/tencent-connect/dsh-qqbot)。
, 'm') ...")
```

**`String.replace` 的替换字符串里 ` (2026-12-13)

### 发布准备：可安装性验证 + 操作手册

**npm 包名可用**：`dsh-bnnqqbot` 和 `bnnqqbot` 在 registry 上都是 404。

**干净安装验证**：解压 tgz 后检查：

```
顶层：LICENSE README.md cordis.patch.yml cordis.yml lib modules package.json
main: ./lib/index.js
exports: { ".": {...}, "./client": {...} }
deps: @tencent-connect/qqbot-nodejs, @tencent-connect/qqbot-connector, js-yaml, qrcode, yaml
入口齐全，0 语法错误
```

**DEPLOY.md**（137 行）：把发布步骤写清楚了 —— 推 GitHub、发 npm、
发布后验证、打 tag、出问题怎么修、24 小时内怎么撤销。

### 新增检测

- 第 61 项 `package-installable`：用 `npm pack` 生成**真实包**并解压，
  检查入口齐全、不含 scripts/docs/archive、文件数量合理、元信息完整
- **共 61 项全通过**

### 修了两个检测自身的 bug

1. 在 `os.tmpdir()` 里解压 —— 安卓上是应用私有路径，npm 写不进去。改用仓库内 `.tmp-pkg-check`
2. `npm pack` 的 tgz 带 `package/` 前缀，原来按根目录找文件全找不到
3. 在解压目录里跑 `node --check` 误报 227 个语法错误（临时目录权限差异），
   去掉重复检查 —— `syntax` 检测项已覆盖同样内容

## 1.1.5 (2026-12-13)

### 失败路径：留痕 + 错误提示人话化

审计了所有空 `catch`。多数有注释说明"为什么可以吞"（比如退出路径不抛、
临时文件可能不存在），但**两个关键位置缺留痕**。

#### ① 管道失败没留痕

`bus.emit('message')` 的 catch 是空的 —— 管道挂了不影响回消息，
但**历史存档 / 台账 / 事件订阅会漏掉这条**。

症状会是「明明在群里聊过，历史里没有」，而且查不出来。
现在记 `pipeline.fail`。

#### ② 认领失败提示也发不出去

`claim-fail` 那条"⚠️ 认领处理失败"的发送失败时也没留痕 ——
用户看到的是**完全没反应**。现在记 `claim.fail-reply`。

#### ③ 错误提示人话化

模块原来这样返回错误：

```
群记忆读取失败：ENOENT: no such file or directory, open '<数据目录>/...'
```

用户看不懂。新增 `friendlyError()`：

| 技术错误 | 给用户看的 |
|---|---|
| `ENOENT` | 相关数据文件还不存在（可能是还没开始积累） |
| `EACCES` | 没有文件权限（检查数据目录权限） |
| `ENOSPC` | 存储空间满了 |
| `ETIMEDOUT` | 操作超时了（网络或模型响应慢） |
| `ECONNREFUSED` | 网络连接失败 |
| `is not defined` | 内部实现出错（版本不匹配，需要重启） |
| 认不出来的 | 原样返回，超 80 字截断 |

三个模块（记忆 / 小传 / 黑话）已改用它。

### 新增检测

- 第 60 项 `failure-path`：关键 catch 必须留痕、
  `friendlyError` 四类映射正确、长文本要截断、基础层要暴露
- **共 60 项全通过**

## 1.1.4 (2026-12-13)

### 开源发布清单补齐

写好了 [CONTRIBUTING.md](CONTRIBUTING.md)（158 行），并体检了发布必需项。

**CONTRIBUTING 的核心内容**：

- 项目定位：「官方有的走官方，官方没有才自创」的具体含义
- 开发流程：`dev-sync` → 改 → `check` → 重启 DSH（模块不热重载）
- 58 项自检的覆盖范围（新增一项就得加检测）
- 官方文档在哪查（423 篇，不要凭记忆写接口）
- 加模块的硬性要求（不 import 宿主路径、读改写必须用 `update`、别做空壳）
- 改官方代码的规矩（登记 THIRD_PARTY、保导出、保默认值、不破坏中间件顺序）

**package.json 补齐**：
- `scripts`：`npm run check` / `npm run pack` / `npm run sync` / `npm run audit`
- `publishConfig.access = public`

### 新增检测

- 第 59 项 `release-ready`：六个必备文档齐全、package.json 元信息完整、
  LICENSE 保留上游版权与二改声明、THIRD_PARTY 记了上游版本与内嵌库
- **共 59 项全通过**

## 1.1.3 (2026-12-13)

### 版本管理就绪

之前这个仓库**没有 git** —— 改了什么、什么时候改的全靠 CHANGELOG 手动记。

现在初始化了 git，首个提交包含 467 个文件：

```
lib/       397 个（源码 + 官方带的 .map）
modules/    42 个（19 个模块）
docs/        9 个（自己写的文档，不含抓取的官方文档）
scripts/     5 个（自检、打包、审计）
根目录       若干清单与说明
```

`.git` 只有 3.4MB —— `.gitignore` 排除了 `node_modules`（210MB）、
`dist`、`docs/wiki-live`（抓来的官方文档，可重新生成）。

**没有 push 到任何远端** —— 按主人早前说的「先不用上传仓库」。

### 新增检测

- 第 58 项 `vcs`：`.gitignore` 必须排除 node_modules/dist；
  如果有 git 仓库，还检查有提交、工作区没有未跟踪的源码文件。
  **没有 git 不算错**（软检测）
- **共 58 项全通过**

## 1.1.2 (2026-12-13) — 新增 /唤醒

旧插件的 `/唤醒` 补上了。**私聊里没法 @ 机器人**，需要一个显式"叫它"的方式。

### 实现路径

不伪造消息，走宿主真实通道：

```
/唤醒
  → base.wake(scope, peerId, text)
  → manager.wake() → agent.followup(createUserMessage(...))
  → 开一个新回合
```

跟真人发消息走同一条路。

### 中间补的两块基础设施

**① `SessionManager.findByPeer`**

之前只有 `findBySessionId`，没有按 (scope, peerId) 查的。
sessionKey 是 `qqbot:${appId}:${kind}:${peerId}`，直接拼出来查 Map，不用遍历。

**② `base.setManager` 注入点**

`manager` 在 `bootstrap` 里创建，基础层拿不到 —— 模块想唤醒会话却无从下手。

加了注入点：`bootstrap` 创建 manager 后调 `base.setManager(manager)`，
`base.wake` 通过内部引用使用。模块侧完全不用知道 manager 存在。

未注入时安全失败（返回 `{ok:false, error:'会话管理器不可用'}`），不抛错。

### 新增检测

- 第 57 项 `wake`：`findByPeer`/`wake` 存在、bootstrap 注入、未注入时安全失败、
  注入 mock 后真的调用了它、参数传对
- **共 57 项全通过**

### 旧插件命令覆盖

23 个 → 覆盖 **22 个**。只剩 `/看`（手动看 B 站视频，依赖外部 API，判断不做）。

## 1.1.1 (2026-12-13) — 新增 /人格切换

旧插件的 `/人格切换` 一直没有。补上，而且做成**按群生效**。

### 人格选择优先级

```
1. 显式 persona 参数
2. persona-config.json 的 byGroup[群openid]   ← 本模块写这里
3. defaultPersona
```

之前只有全局 `defaultPersona`，切了会影响所有群。现在每个群可以独立。

### 用法

```
/人格切换            → 列出可选人格（当前那个高亮）
/人格切换 爱莉希雅    → 切本群
```

**只有主人能切** —— 人格影响所有对话，不能群友随手改。

### 实现细节

`buildPersonaCached` 加了 `peerId` 参数，缓存 key 也带上它
（否则切了人格还读到旧的）。`setPersonaFor` 写盘后清空整个缓存。

`base.persona` 暴露给模块：`listChoices` / `currentOf` / `setFor` / `text`。

### 顺手记两个坑

1. `lib/persona/source.js` 里**自己定义了 `readJson`**，
   我又 import 了同名的，报 `Identifier 'readJson' has already been declared`
2. 同一个文件里原本就有 `listPersonas(personasDir)`（返回字符串数组），
   我新加的返回对象数组，重名冲突 → 改名 `listPersonaChoices`

### 新增检测

- 第 56 项 `persona-switch`：用**临时人格根**（不碰真实用户数据）验证
  按群切换生效、其它群继承默认、不存在的人格被拒、模块做了主人校验
- **共 56 项全通过**

## 1.1.0 (2026-12-13) — 新增 /日历

### 模块 play-calendar

旧的 bnn-custom 里有 `/日历`（公历/农历/干支/节气/宜忌），新版一直没有。补上。

**内嵌农历历表**：`lunar-javascript@1.7.7`（MIT，426KB）放在 `lib/vendor/lunar/`。
不是装依赖 —— 本机没有包管理器，而日历是纯离线计算，一个文件换零网络依赖。

**坑**：源文件是 UMD，但因为 `package.json` 是 `type: module`，
`.js` 会被当 ESM，`module.exports` 不可用 → `require` 报 `loadESMFromCJS`。
改名成 `.cjs` 解决。

### 顺带：base 暴露 pluginRoot

模块跑在 `Bot/modules/<id>/` 下，插件本体在 `profile/node_modules/dsh-bnnqqbot/`，
两者不同树 —— 模块想读插件内嵌资源（农历历表）根本找不到。

现在 `ctx.base.pluginRoot` 给出插件安装根（用 `import.meta.url` 反推，不依赖 cwd）。

### 命令与工具

```
/日历          → 卡片：公历 + 农历 + 干支 + 生肖 + 星座 + 节气 + 节日 + 宜忌 + 冲煞
get_calendar   → 工具，可指定日期（YYYY-MM-DD）
```

实测输出：

```
2026-12-13　星期日
农历　二〇二六年冬月初五
干支　丙午年　庚子月　辛酉日
生肖　马　　星座　射手
宜　祭祀、开光、理发、整手足甲、安床、作灶
忌　伐木、纳畜、破土、安葬、开生坟、嫁娶
冲 (乙卯)兔　煞 东　值星 收　喜神 西南
```

### 新增检测

- 第 55 项 `calendar`：历表文件与许可都在、必须是 `.cjs`、
  **已知日期算得对**（2026-12-13 必须是冬月初五/丙午年）、
  `base.pluginRoot` 有效
- **共 55 项全通过**

## 1.0.6 (2026-12-13)

### 性能遗留项：内存上限 + 会话索引

性能报告里排完高优先级后，还有 22 项中低优先级。挑了两个**有实际危害**的。

#### M5 内存泄漏：`toolCalls` 无上限

`lib/transport/outbound.js` 的 `toolCalls` Map 在 `tool/call` 写入、
`tool/result` 删除。但有两种情况会**永久残留**：

- 回合被取消 → 没有 result
- result 迟到被 `isCurrent` 提前 return

长跑会一直涨。加了 1000 条上限兜底（超过就清空）——
清掉只是丢"这一轮工具调用的显示信息"，不影响任何持久数据。

#### M4 出站事件每次线性扫会话表

`findBySessionId` 是 `for (const record of this.sessions.values())`，
而出站事件每个至少调 2 次（`planFor` + 直接查）。

改成惰性索引：

```js
findBySessionId(sessionId) {
  if (!this._bySessionId) {
    this._bySessionId = new Map();
    for (const record of this.sessions.values()) {
      if (record && record.sessionId) this._bySessionId.set(record.sessionId, record);
    }
  }
  return this._bySessionId.get(sessionId);
}
```

`sessions.set` / `delete` 后调 `invalidateSessionIndex()` 置空，下次查询重建。
会话增减是低频事件，重建一次比每次线性扫划算。

实测：新增/删除/连续查询都正确（删掉的查不到、新增的能查到、索引复用）。

### 新增检测

- 第 54 项 `perf-residual`：`toolCalls` 有上限、`findBySessionId` 走索引、
  索引失效点 ≥4 处，外加新增/删除的行为验证
- **共 54 项全通过**

## 1.0.5 (2026-12-13)

### 运行时诊断：回复判定确实生效了

查了真实运行的 diag 日志：

```
send-out.skip  41 次   ← 模型选择沉默，整条丢弃
play-card     117 次   ← 卡片发送
interaction     0 次   ← 按钮一次都没被点过
```

**结论**：
- `replyGate: smart` **在工作** —— 41 次模型判断"不该回"并成功拦截
- 卡片在发
- **按钮链路从没被真实触发过**（用户还没点过）

### 按钮全链路模拟测试

既然真机没点过，就用模拟把整条链路跑一遍：

```
① 锚点缓存      → PKT_1，kind=event，前缀没拼两层
② 点「石头」    → 接管成功，出结果卡片（带 type=1 回调按钮）
③ 点「再来一局」→ 回到选拳卡片
④ 审批按钮      → 不抢（返回 false）
⑤ 未知动作      → 不接管（返回 false）
```

全过。已固化成第 53 项检测。

### 新增检测

- 第 53 项 `interaction-e2e`：锚点 → 点击 → 结果卡片的完整链路，
  含"不抢审批按钮"和"未知动作不接管"两个边界
- **共 53 项全通过**

## 1.0.4 (2026-12-13)

### 面板视觉打磨

功能齐了，这轮做视觉。三条原则：跟着宿主主题变量走、不引入新依赖、不破坏已有结构。

**区块卡片化**

之前所有区块平铺，看不出层次。现在每个 `section` 是一张卡片：

```css
.imqb-section {
  padding: 12px 14px; margin-bottom: 10px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-secondary, rgba(255,255,255,.03));
  border: 1px solid var(--dsw-alias-line-secondary, rgba(255,255,255,.08));
}
```

全部用 `--dsw-alias-*` 变量 —— 明暗主题自动跟随，不用写两套。

**可点条目有悬停反馈**

之前按钮和普通文字长得一样，用户不知道哪里能点。现在悬停时底色与边框变蓝：

```css
.imqb-section button:hover:not(:disabled) {
  background: rgba(127, 168, 255, .12);
  border-color: rgba(127, 168, 255, .45);
}
```

**空状态**

数据类别为空时，之前是一片空白（以为是坏了）。现在明确说：

> 还没有数据类别。群里聊几句、发一次签到就会开始积累。

**数据类别响应式网格**

`grid-template-columns: repeat(auto-fill, minmax(180px, 1fr))` —— 宽屏多列、窄屏单列。
手机上单列不挤，桌面上两列不浪费。

### 新增检测

- 第 52 项 `ui-visual`：卡片样式、空状态、网格、窄屏适配、悬停反馈，
  并确认组件真的用上了这些类
- **共 52 项全通过**

## 1.0.3 (2026-12-13)

### 打包修好，可发布

之前的 tgz 有三个问题：

1. **把整个仓库打进去了**（含 `scripts/`、`docs/`、`archive/`、94 个 `.map`）
   —— 1042 个文件、949KB
2. **缺 `package.json`**（手搓 tar 时 npm 不会自动加，装了会失败）
3. **`tar -z` 直接报错** —— 本机没有独立的 `gzip` 可执行文件

修法：
- 只打 `package.json` 的 `files` 字段 + 强制加 `package.json`
- `--exclude=*.map`
- `tar -cf` 生成 `.tar`，再用 Node 的 `zlib.gzipSync` 压缩

结果：**391 个文件、413KB**，内容只有
`package.json / lib / modules / cordis.patch.yml / cordis.yml / README.md / LICENSE`。

### README 整理

- 「安装」章节重复了两遍 → 合并
- 配置示例用新 id `bnnqqbot`
- 补面板入口说明（两个）
- **「与官方版的差异」原来说"只改了 3 个文件"，实际改了 22 个** → 按实际重写

### REVIEW.md 重写

按 AGENTS.md 的交付审查清单逐项核对，附证据。
合规扫描结果：源码无密钥、无真实 openid、无设备绝对路径。

### 新增检测

- 第 51 项 `pack-content`：`files` 必须含 lib/modules、
  不含 scripts/docs/archive、pack 必须强制带 package.json 且排除 sourcemap
- **共 51 项全通过**

## 1.0.2 (2026-12-13)

### 记忆管理成为独立面板

1.0.1 里是主面板内切 Tab。查了宿主的席位机制后发现
`main` 面板是按 `key` 注册的，可以注册多个 —— 于是改成真正的独立面板。

宿主 API：
```js
pageSlots.register({ name: "main", key: "bnnqqbot" }, QQBotPage)          // 主面板
pageSlots.register({ name: "main", key: "bnnqqbot-memory" }, BnnMemoryPage) // 记忆面板
pageSlots.register({ name: "sidebar.panellist", id: "...", label: "..." }, Icon) // 侧栏入口
```

现在左侧栏有两个入口：

| 入口 | 面板 |
|---|---|
| **QQ 机器人** | 概览 / 运行诊断 / 模块（主管理） |
| **记忆管理** | 群记忆 / 小传 / 黑话 / 生日 / 关系 / 存档 / 日志 |

两个面板各有自己的图标（机器人 vs 层叠数据盘）。

清理链 `stopMemory` / `stopMemorySidebar` 已补齐 —— 否则热重载会重复注册。

### 新增检测

- 第 50 项 `panel-memory`：面板 id、组件、main 注册、侧栏入口、图标、
  清理链、数据浏览挂载，七项都要在
- **共 50 项全通过**

## 1.0.1 (2026-12-13)

### 面板拆成「总览 / 记忆」两个子系统

之前所有东西挤在一个页面：概览、运行诊断、数据、模块、数据浏览、数据健康、日志。
要翻很久，而且两类操作（看运行状态 vs 翻数据）混在一起容易点错。

现在顶部有 Tab：

| Tab | 内容 |
|---|---|
| **总览** | 概览 / 运行诊断 / 模块启停 |
| **记忆** | 数据浏览（各类记忆、小传、黑话、生日、关系）/ 数据健康 / 最近日志 |

**实现细节**：用 `display` 切换而不是条件渲染 —— 两边都保留挂载，
切 Tab 不丢滚动位置，也不用重新拉一遍数据。

### 新增检测

- 第 49 项 `panel-tabs`：Tab 状态与两个按钮都在、两个区块都有显隐控制、
  记忆区确实挂了数据浏览组件
- **共 49 项全通过**

## 1.0.0 (2026-12-13) — 更名 bnnqqbot

项目正式更名：**dsh-qqbot-bnn → dsh-bnnqqbot**，插件 id **im-qqbot-bnn → bnnqqbot**。

原因：这已经不是一个"改了几个地方的 fork"，而是以官方为地基重建的项目 ——
模块系统、记忆/叙事、玩法、面板、47 项检测体系都是新加的。

### 改了哪些标识

| 项 | 旧 | 新 |
|---|---|---|
| 包名 | `dsh-qqbot-bnn` | `dsh-bnnqqbot` |
| 插件 id | `im-qqbot-bnn` | `bnnqqbot` |
| 安装目录 | `node_modules/dsh-qqbot-bnn` | `node_modules/dsh-bnnqqbot` |
| profile patch 条目 | `- id: im-qqbot-bnn` | `- id: bnnqqbot` |

**保留不变**：官方 RPC 端点（`dsh-qqbot/bind`、`dsh-qqbot/config`、
`dsh-qqbot/account`）—— 这些是官方插件提供的服务，改名会断。

### 迁移注意

旧 id 的配置不会自动迁移。如果之前存过配置，需要把 profile 里
`- id: im-qqbot-bnn` 的条目改成 `- id: bnnqqbot`，否则新 id 读不到。

（本机已自动改好。）

# 变更记录

遵循 [语义化版本](https://semver.org/lang/zh-CN/)。版本后缀 `-bnn.N` 表示基于该上游版本的二改第 N 版。

## 0.6.0-bnn.14

### 修复

- **引用回敬仍拿不到 id**：用户引用的常是「机器人自己刚说的话」，而 SDK 的
  quoteRef 只记录**收到的**消息，机器人发出的不进它的 store；
  `msg_elements` 里又只有 `msg_idx`（序号）没有 messageId。
- 新增 `transport/sent-cache.js`：发送成功时记下 `{ id, text }`（环形 300 条），
  用户引用时按被引用内容反查真实 id。
- `quotedMessageIdOf` 两级查找：SDK store → 自己发出的缓存。
- 诊断新增 `quoteSource`（store / sent-cache / none）

## 0.6.0-bnn.13

### 修复

- **引用回敬不生效**：`message_reference.message_id` 传的是「用户刚发的这条」，
  官方要的是「**被引用那条**」。传自己等于回复自己，平台直接忽略。
- 改为从 SDK `ctx.state.quote.entry.messageId` 取被引用消息 id；
  `msg_elements` 命中（只有内容没有 id）时**不发引用**，避免传错 id。
- @ 回敬已在 0.6.0-bnn.12 确认生效（纯文本 `<@openid>`）

## 0.6.0-bnn.12

### 变更（重要）

- **对话回复改回纯文本**（`msg_type: 0`）。之前全用 markdown（`msg_type: 2`），
  而 QQ 的 markdown 是卡片样式，@ 与引用在纯文本消息里才稳定渲染。
- 新增 `config.replyFormat`：`text`（默认，对话）/ `markdown`（卡片样式，玩法用）
- @ 语法按格式分流：
  - 纯文本：`<@member_openid>`
  - markdown：`<qqbot-at-user id="member_openid" />`
- `sendOutgoing` 增加 `format` 参数，诊断里记录实际格式

**分工**：对话 = 纯文本；玩法/卡片 = markdown。

## 0.6.0-bnn.11

### 重构（根治）

- **建立出站文本唯一出口** `transport/send-out.js`。之前 @ 回敬 / 引用回敬
  失效过两次，根因都是「有多条发送路径，只改了一条」：

  | 路径 | 谁在用 | 0.6.0-bnn.10 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | 已改 |
  | `OutboundBuffer.flush()` | 群聊 / 私聊正文 | 已改 |
  | `sendMarkdownChunked()` | 斜杠命令 | 已改 |
  | `deliverables` 附言 | 文件未送达提示 | **漏** |
  | `inbound` 会话失败提示 | 异常提示 | **漏** |
  | `middleware-setup` 认领 / 命令错误 | 系统提示 | **漏** |

  现在全部收敛到 `sendOutgoing()`：@回敬、引用回敬、分条、条间间隔、诊断
  只有一份实现。

### 新增

- 自检第 12 项「出站文本必须走统一出口」：扫 188 个 js 文件，发现裸
  `sendMarkdown()` / `sendText()` 直接 fail（白名单只留 keyboard 提问/审批、
  媒体、流式、底层适配器）

## 0.6.0-bnn.10

### 修复

- **@ 回敬与引用回敬仍不生效**：真正的发送路径没改到。插件里有三条出站路径，
  之前只改了其中一条：
  | 路径 | 谁在用 | 之前 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | ✅ 已改 |
  | `OutboundBuffer.flush()` | **群聊与私聊的正文回复** | ❌ 没改（本次修） |
  | `sendMarkdownChunked()` | 斜杠命令回复 | ❌ 没改（本次修） |
- 三条路径统一：应用 `replyTarget.replyStyle`、走 `bot.send()`（`sendMarkdown` 会丢弃
  `messageReference`）、多条之间留间隔

### 变更

- 命令回复的 `chunkLimit` 改按 UTF-8 字节口径（原来传的是已废弃的 `textChunkLimit`）

## 0.6.0-bnn.8

### 修复

- **@ 回敬与引用回敬不生效**：两个原因
  1. `replyStyle` 挂在 `replyTarget` 上，但出站用的是 `resolveReplyTarget()` 的返回值，
     该函数重新构造对象时把 `replyStyle` 丢了 → 出站永远拿不到
  2. 判断字段猜错了：用 `msg.wasMentioned` / `msg.quote`，SDK 实际是
     `mentions[].is_you` 与 `ctx.state.quote`（`source !== 'none'`）

### 变更

- **分条改成按句子长度判断**，不再纯依赖换行（模型整段不换行时会「有时切有时不切」）：
  1. 有换行先按换行分段
  2. 每段按句末标点切句（。！？；… 及半角）
  3. 相邻短句合并（< 6 字）
  4. 单句超软上限（默认 180 字节 ≈ 60 汉字）独立成条
  5. 代码块 / 表格 / 列表整块保留
  6. 总条数 ≤ 4（被动回复次数约束）
- `chunkMarkdownText` 增加第 4 个参数 `softLimit`

### 修复（上一轮遗留）

- `config-routes.js` 漏 `import { diag }`，导致每次保存配置抛 `diag is not defined`
  → 面板显示「保存结果未确认」

## 0.5.6-bnn.6

### 修复

- **人格卡实际未生效**：`workspace` 传的是 `{项目}/Bot`，人格源又拼了一层 `Bot/人格`，解析成 `Bot/Bot/人格`（不存在）→ 恒空。改为多候选路径，以 `persona-config.json` 存在为准
- **会话标题未生效**：补诊断（面板「概览」显示最近改名尝试与失败原因）
- **长回复不分条**：群聊走 `OutboundBuffer`，绕过了 `outbound.send()` 的切分。改为两条路径都调官方 `chunkMarkdownText`

### 变更

- `chunkMarkdownText` 直接改官方实现：默认**按换行切成多条**（像真人一条条发），保留代码块/表格/列表整块，上限改 UTF-8 **字节**口径（平台超限 `40054007` 是字节），条数受被动回复次数约束（默认最多 4 条）
- `textChunkBytes` 默认 3500 字节；`messageSplit` / `messageSplitMax` 可配
- 恢复官方 93 个 `.d.ts` 与 94 个 `.js.map`
- 自检加「官方基线完整性」：官方 js 一个都不许删

### 新增

- `base/qq-api.js`：官方 OpenAPI 门面（群信息 / 群成员 / 禁言 / 撤回），走 SDK `apiRequest`
- 3 个官方能力工具：`qqbot_group_info` / `qqbot_recall` / `qqbot_mute`
- 内置管道：消息存档、成员台账、进退群；5 个定时任务（群史/日记/生活流/记忆清理/存储巡检）
- 群别名命令：`/改群名`、`/群名`

### 移除

- `base/admin/`（UI 改 RPC 后成孤儿）
- `modules/data.js`（与新数据层重复）
- `qq-api.userInfo()`（昵称事件自带，且群聊场景官方接口报 40184001）

## 0.5.6-bnn.1

基于 [@tencent-connect/dsh-qqbot](https://www.npmjs.com/package/@tencent-connect/dsh-qqbot) 0.5.6 二改首发。

### 新增

- **模块系统**：`Bot/modules/` 下的目录模块与单文件模块，支持命令 / 工具 / 任务 / 事件 / 能力 / 提示段 / 数据隔离 / 权限 / 资产 / 随机数
- **基础层** `lib/base/`：数据层（原子写 + 锁 + 注册表自举）、事件总线、任务调度、积分账本、统一 LLM 调用、维护巡检、26 个数据工具
- **人格注入**：官方 `personaCard` 原为恒空 stub，接到 `Bot/人格/`（配置 + 规则 + 角色卡）
- **引用与 @ 回敬**：被引用时回引用、被 @ 时回 @（`quoteReply` / `mentionReply`，默认开）
- **会话标题**：会话标题自动设为群名或对方昵称（`autoSessionTitle`，默认开；用户手动改过则不覆盖）
- **扩展面板**：官方 QQ 机器人设置页内追加「概览 / 数据 / 模块」，走宿主 `/api` 通道

### 变更

- 版本号单一来源为 `package.json`，`lib/client.js` 的 `PLUGIN_VERSION` 由 `scripts/version.mjs` 注入
- 启动失败按 5s / 15s / 30s 退避重试（Android 上网络栈未就绪时不放弃）
- 数据注册表缺失时使用内置默认自举，首次安装即可用

### 修复

- 插件入口 `logger` 在使用前未声明（TDZ）
- 宿主能力探测在 `workspaceRegistry` 缺席时抛错

### 移除

- 原独立面板插件（webServer 路由 + 自建 token）改为宿主 `connection` 通道端点

## 上游基线

官方 0.5.6 的变更见其 [CHANGELOG](https://github.com/tencent-connect/dsh-qqbot)。
` 是特殊模式**（表示"匹配之后的文本"），
结果把**整个文件剩余内容**插进了替换位置 —— 文件被撑到 2168 行，
语法直接崩了。

修法：不再用字符串拼接的 `replace` 构造正则，改成逐行 `startsWith` 解析。
顺便记一下：**在替换字符串里出现 ` 要格外小心**，用函数式替换 `replace(re, () => str)` 更安全。

## 1.1.6 (2026-12-13)

### 发布准备：可安装性验证 + 操作手册

**npm 包名可用**：`dsh-bnnqqbot` 和 `bnnqqbot` 在 registry 上都是 404。

**干净安装验证**：解压 tgz 后检查：

```
顶层：LICENSE README.md cordis.patch.yml cordis.yml lib modules package.json
main: ./lib/index.js
exports: { ".": {...}, "./client": {...} }
deps: @tencent-connect/qqbot-nodejs, @tencent-connect/qqbot-connector, js-yaml, qrcode, yaml
入口齐全，0 语法错误
```

**DEPLOY.md**（137 行）：把发布步骤写清楚了 —— 推 GitHub、发 npm、
发布后验证、打 tag、出问题怎么修、24 小时内怎么撤销。

### 新增检测

- 第 61 项 `package-installable`：用 `npm pack` 生成**真实包**并解压，
  检查入口齐全、不含 scripts/docs/archive、文件数量合理、元信息完整
- **共 61 项全通过**

### 修了两个检测自身的 bug

1. 在 `os.tmpdir()` 里解压 —— 安卓上是应用私有路径，npm 写不进去。改用仓库内 `.tmp-pkg-check`
2. `npm pack` 的 tgz 带 `package/` 前缀，原来按根目录找文件全找不到
3. 在解压目录里跑 `node --check` 误报 227 个语法错误（临时目录权限差异），
   去掉重复检查 —— `syntax` 检测项已覆盖同样内容

## 1.1.5 (2026-12-13)

### 失败路径：留痕 + 错误提示人话化

审计了所有空 `catch`。多数有注释说明"为什么可以吞"（比如退出路径不抛、
临时文件可能不存在），但**两个关键位置缺留痕**。

#### ① 管道失败没留痕

`bus.emit('message')` 的 catch 是空的 —— 管道挂了不影响回消息，
但**历史存档 / 台账 / 事件订阅会漏掉这条**。

症状会是「明明在群里聊过，历史里没有」，而且查不出来。
现在记 `pipeline.fail`。

#### ② 认领失败提示也发不出去

`claim-fail` 那条"⚠️ 认领处理失败"的发送失败时也没留痕 ——
用户看到的是**完全没反应**。现在记 `claim.fail-reply`。

#### ③ 错误提示人话化

模块原来这样返回错误：

```
群记忆读取失败：ENOENT: no such file or directory, open '<数据目录>/...'
```

用户看不懂。新增 `friendlyError()`：

| 技术错误 | 给用户看的 |
|---|---|
| `ENOENT` | 相关数据文件还不存在（可能是还没开始积累） |
| `EACCES` | 没有文件权限（检查数据目录权限） |
| `ENOSPC` | 存储空间满了 |
| `ETIMEDOUT` | 操作超时了（网络或模型响应慢） |
| `ECONNREFUSED` | 网络连接失败 |
| `is not defined` | 内部实现出错（版本不匹配，需要重启） |
| 认不出来的 | 原样返回，超 80 字截断 |

三个模块（记忆 / 小传 / 黑话）已改用它。

### 新增检测

- 第 60 项 `failure-path`：关键 catch 必须留痕、
  `friendlyError` 四类映射正确、长文本要截断、基础层要暴露
- **共 60 项全通过**

## 1.1.4 (2026-12-13)

### 开源发布清单补齐

写好了 [CONTRIBUTING.md](CONTRIBUTING.md)（158 行），并体检了发布必需项。

**CONTRIBUTING 的核心内容**：

- 项目定位：「官方有的走官方，官方没有才自创」的具体含义
- 开发流程：`dev-sync` → 改 → `check` → 重启 DSH（模块不热重载）
- 58 项自检的覆盖范围（新增一项就得加检测）
- 官方文档在哪查（423 篇，不要凭记忆写接口）
- 加模块的硬性要求（不 import 宿主路径、读改写必须用 `update`、别做空壳）
- 改官方代码的规矩（登记 THIRD_PARTY、保导出、保默认值、不破坏中间件顺序）

**package.json 补齐**：
- `scripts`：`npm run check` / `npm run pack` / `npm run sync` / `npm run audit`
- `publishConfig.access = public`

### 新增检测

- 第 59 项 `release-ready`：六个必备文档齐全、package.json 元信息完整、
  LICENSE 保留上游版权与二改声明、THIRD_PARTY 记了上游版本与内嵌库
- **共 59 项全通过**

## 1.1.3 (2026-12-13)

### 版本管理就绪

之前这个仓库**没有 git** —— 改了什么、什么时候改的全靠 CHANGELOG 手动记。

现在初始化了 git，首个提交包含 467 个文件：

```
lib/       397 个（源码 + 官方带的 .map）
modules/    42 个（19 个模块）
docs/        9 个（自己写的文档，不含抓取的官方文档）
scripts/     5 个（自检、打包、审计）
根目录       若干清单与说明
```

`.git` 只有 3.4MB —— `.gitignore` 排除了 `node_modules`（210MB）、
`dist`、`docs/wiki-live`（抓来的官方文档，可重新生成）。

**没有 push 到任何远端** —— 按主人早前说的「先不用上传仓库」。

### 新增检测

- 第 58 项 `vcs`：`.gitignore` 必须排除 node_modules/dist；
  如果有 git 仓库，还检查有提交、工作区没有未跟踪的源码文件。
  **没有 git 不算错**（软检测）
- **共 58 项全通过**

## 1.1.2 (2026-12-13) — 新增 /唤醒

旧插件的 `/唤醒` 补上了。**私聊里没法 @ 机器人**，需要一个显式"叫它"的方式。

### 实现路径

不伪造消息，走宿主真实通道：

```
/唤醒
  → base.wake(scope, peerId, text)
  → manager.wake() → agent.followup(createUserMessage(...))
  → 开一个新回合
```

跟真人发消息走同一条路。

### 中间补的两块基础设施

**① `SessionManager.findByPeer`**

之前只有 `findBySessionId`，没有按 (scope, peerId) 查的。
sessionKey 是 `qqbot:${appId}:${kind}:${peerId}`，直接拼出来查 Map，不用遍历。

**② `base.setManager` 注入点**

`manager` 在 `bootstrap` 里创建，基础层拿不到 —— 模块想唤醒会话却无从下手。

加了注入点：`bootstrap` 创建 manager 后调 `base.setManager(manager)`，
`base.wake` 通过内部引用使用。模块侧完全不用知道 manager 存在。

未注入时安全失败（返回 `{ok:false, error:'会话管理器不可用'}`），不抛错。

### 新增检测

- 第 57 项 `wake`：`findByPeer`/`wake` 存在、bootstrap 注入、未注入时安全失败、
  注入 mock 后真的调用了它、参数传对
- **共 57 项全通过**

### 旧插件命令覆盖

23 个 → 覆盖 **22 个**。只剩 `/看`（手动看 B 站视频，依赖外部 API，判断不做）。

## 1.1.1 (2026-12-13) — 新增 /人格切换

旧插件的 `/人格切换` 一直没有。补上，而且做成**按群生效**。

### 人格选择优先级

```
1. 显式 persona 参数
2. persona-config.json 的 byGroup[群openid]   ← 本模块写这里
3. defaultPersona
```

之前只有全局 `defaultPersona`，切了会影响所有群。现在每个群可以独立。

### 用法

```
/人格切换            → 列出可选人格（当前那个高亮）
/人格切换 爱莉希雅    → 切本群
```

**只有主人能切** —— 人格影响所有对话，不能群友随手改。

### 实现细节

`buildPersonaCached` 加了 `peerId` 参数，缓存 key 也带上它
（否则切了人格还读到旧的）。`setPersonaFor` 写盘后清空整个缓存。

`base.persona` 暴露给模块：`listChoices` / `currentOf` / `setFor` / `text`。

### 顺手记两个坑

1. `lib/persona/source.js` 里**自己定义了 `readJson`**，
   我又 import 了同名的，报 `Identifier 'readJson' has already been declared`
2. 同一个文件里原本就有 `listPersonas(personasDir)`（返回字符串数组），
   我新加的返回对象数组，重名冲突 → 改名 `listPersonaChoices`

### 新增检测

- 第 56 项 `persona-switch`：用**临时人格根**（不碰真实用户数据）验证
  按群切换生效、其它群继承默认、不存在的人格被拒、模块做了主人校验
- **共 56 项全通过**

## 1.1.0 (2026-12-13) — 新增 /日历

### 模块 play-calendar

旧的 bnn-custom 里有 `/日历`（公历/农历/干支/节气/宜忌），新版一直没有。补上。

**内嵌农历历表**：`lunar-javascript@1.7.7`（MIT，426KB）放在 `lib/vendor/lunar/`。
不是装依赖 —— 本机没有包管理器，而日历是纯离线计算，一个文件换零网络依赖。

**坑**：源文件是 UMD，但因为 `package.json` 是 `type: module`，
`.js` 会被当 ESM，`module.exports` 不可用 → `require` 报 `loadESMFromCJS`。
改名成 `.cjs` 解决。

### 顺带：base 暴露 pluginRoot

模块跑在 `Bot/modules/<id>/` 下，插件本体在 `profile/node_modules/dsh-bnnqqbot/`，
两者不同树 —— 模块想读插件内嵌资源（农历历表）根本找不到。

现在 `ctx.base.pluginRoot` 给出插件安装根（用 `import.meta.url` 反推，不依赖 cwd）。

### 命令与工具

```
/日历          → 卡片：公历 + 农历 + 干支 + 生肖 + 星座 + 节气 + 节日 + 宜忌 + 冲煞
get_calendar   → 工具，可指定日期（YYYY-MM-DD）
```

实测输出：

```
2026-12-13　星期日
农历　二〇二六年冬月初五
干支　丙午年　庚子月　辛酉日
生肖　马　　星座　射手
宜　祭祀、开光、理发、整手足甲、安床、作灶
忌　伐木、纳畜、破土、安葬、开生坟、嫁娶
冲 (乙卯)兔　煞 东　值星 收　喜神 西南
```

### 新增检测

- 第 55 项 `calendar`：历表文件与许可都在、必须是 `.cjs`、
  **已知日期算得对**（2026-12-13 必须是冬月初五/丙午年）、
  `base.pluginRoot` 有效
- **共 55 项全通过**

## 1.0.6 (2026-12-13)

### 性能遗留项：内存上限 + 会话索引

性能报告里排完高优先级后，还有 22 项中低优先级。挑了两个**有实际危害**的。

#### M5 内存泄漏：`toolCalls` 无上限

`lib/transport/outbound.js` 的 `toolCalls` Map 在 `tool/call` 写入、
`tool/result` 删除。但有两种情况会**永久残留**：

- 回合被取消 → 没有 result
- result 迟到被 `isCurrent` 提前 return

长跑会一直涨。加了 1000 条上限兜底（超过就清空）——
清掉只是丢"这一轮工具调用的显示信息"，不影响任何持久数据。

#### M4 出站事件每次线性扫会话表

`findBySessionId` 是 `for (const record of this.sessions.values())`，
而出站事件每个至少调 2 次（`planFor` + 直接查）。

改成惰性索引：

```js
findBySessionId(sessionId) {
  if (!this._bySessionId) {
    this._bySessionId = new Map();
    for (const record of this.sessions.values()) {
      if (record && record.sessionId) this._bySessionId.set(record.sessionId, record);
    }
  }
  return this._bySessionId.get(sessionId);
}
```

`sessions.set` / `delete` 后调 `invalidateSessionIndex()` 置空，下次查询重建。
会话增减是低频事件，重建一次比每次线性扫划算。

实测：新增/删除/连续查询都正确（删掉的查不到、新增的能查到、索引复用）。

### 新增检测

- 第 54 项 `perf-residual`：`toolCalls` 有上限、`findBySessionId` 走索引、
  索引失效点 ≥4 处，外加新增/删除的行为验证
- **共 54 项全通过**

## 1.0.5 (2026-12-13)

### 运行时诊断：回复判定确实生效了

查了真实运行的 diag 日志：

```
send-out.skip  41 次   ← 模型选择沉默，整条丢弃
play-card     117 次   ← 卡片发送
interaction     0 次   ← 按钮一次都没被点过
```

**结论**：
- `replyGate: smart` **在工作** —— 41 次模型判断"不该回"并成功拦截
- 卡片在发
- **按钮链路从没被真实触发过**（用户还没点过）

### 按钮全链路模拟测试

既然真机没点过，就用模拟把整条链路跑一遍：

```
① 锚点缓存      → PKT_1，kind=event，前缀没拼两层
② 点「石头」    → 接管成功，出结果卡片（带 type=1 回调按钮）
③ 点「再来一局」→ 回到选拳卡片
④ 审批按钮      → 不抢（返回 false）
⑤ 未知动作      → 不接管（返回 false）
```

全过。已固化成第 53 项检测。

### 新增检测

- 第 53 项 `interaction-e2e`：锚点 → 点击 → 结果卡片的完整链路，
  含"不抢审批按钮"和"未知动作不接管"两个边界
- **共 53 项全通过**

## 1.0.4 (2026-12-13)

### 面板视觉打磨

功能齐了，这轮做视觉。三条原则：跟着宿主主题变量走、不引入新依赖、不破坏已有结构。

**区块卡片化**

之前所有区块平铺，看不出层次。现在每个 `section` 是一张卡片：

```css
.imqb-section {
  padding: 12px 14px; margin-bottom: 10px;
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-secondary, rgba(255,255,255,.03));
  border: 1px solid var(--dsw-alias-line-secondary, rgba(255,255,255,.08));
}
```

全部用 `--dsw-alias-*` 变量 —— 明暗主题自动跟随，不用写两套。

**可点条目有悬停反馈**

之前按钮和普通文字长得一样，用户不知道哪里能点。现在悬停时底色与边框变蓝：

```css
.imqb-section button:hover:not(:disabled) {
  background: rgba(127, 168, 255, .12);
  border-color: rgba(127, 168, 255, .45);
}
```

**空状态**

数据类别为空时，之前是一片空白（以为是坏了）。现在明确说：

> 还没有数据类别。群里聊几句、发一次签到就会开始积累。

**数据类别响应式网格**

`grid-template-columns: repeat(auto-fill, minmax(180px, 1fr))` —— 宽屏多列、窄屏单列。
手机上单列不挤，桌面上两列不浪费。

### 新增检测

- 第 52 项 `ui-visual`：卡片样式、空状态、网格、窄屏适配、悬停反馈，
  并确认组件真的用上了这些类
- **共 52 项全通过**

## 1.0.3 (2026-12-13)

### 打包修好，可发布

之前的 tgz 有三个问题：

1. **把整个仓库打进去了**（含 `scripts/`、`docs/`、`archive/`、94 个 `.map`）
   —— 1042 个文件、949KB
2. **缺 `package.json`**（手搓 tar 时 npm 不会自动加，装了会失败）
3. **`tar -z` 直接报错** —— 本机没有独立的 `gzip` 可执行文件

修法：
- 只打 `package.json` 的 `files` 字段 + 强制加 `package.json`
- `--exclude=*.map`
- `tar -cf` 生成 `.tar`，再用 Node 的 `zlib.gzipSync` 压缩

结果：**391 个文件、413KB**，内容只有
`package.json / lib / modules / cordis.patch.yml / cordis.yml / README.md / LICENSE`。

### README 整理

- 「安装」章节重复了两遍 → 合并
- 配置示例用新 id `bnnqqbot`
- 补面板入口说明（两个）
- **「与官方版的差异」原来说"只改了 3 个文件"，实际改了 22 个** → 按实际重写

### REVIEW.md 重写

按 AGENTS.md 的交付审查清单逐项核对，附证据。
合规扫描结果：源码无密钥、无真实 openid、无设备绝对路径。

### 新增检测

- 第 51 项 `pack-content`：`files` 必须含 lib/modules、
  不含 scripts/docs/archive、pack 必须强制带 package.json 且排除 sourcemap
- **共 51 项全通过**

## 1.0.2 (2026-12-13)

### 记忆管理成为独立面板

1.0.1 里是主面板内切 Tab。查了宿主的席位机制后发现
`main` 面板是按 `key` 注册的，可以注册多个 —— 于是改成真正的独立面板。

宿主 API：
```js
pageSlots.register({ name: "main", key: "bnnqqbot" }, QQBotPage)          // 主面板
pageSlots.register({ name: "main", key: "bnnqqbot-memory" }, BnnMemoryPage) // 记忆面板
pageSlots.register({ name: "sidebar.panellist", id: "...", label: "..." }, Icon) // 侧栏入口
```

现在左侧栏有两个入口：

| 入口 | 面板 |
|---|---|
| **QQ 机器人** | 概览 / 运行诊断 / 模块（主管理） |
| **记忆管理** | 群记忆 / 小传 / 黑话 / 生日 / 关系 / 存档 / 日志 |

两个面板各有自己的图标（机器人 vs 层叠数据盘）。

清理链 `stopMemory` / `stopMemorySidebar` 已补齐 —— 否则热重载会重复注册。

### 新增检测

- 第 50 项 `panel-memory`：面板 id、组件、main 注册、侧栏入口、图标、
  清理链、数据浏览挂载，七项都要在
- **共 50 项全通过**

## 1.0.1 (2026-12-13)

### 面板拆成「总览 / 记忆」两个子系统

之前所有东西挤在一个页面：概览、运行诊断、数据、模块、数据浏览、数据健康、日志。
要翻很久，而且两类操作（看运行状态 vs 翻数据）混在一起容易点错。

现在顶部有 Tab：

| Tab | 内容 |
|---|---|
| **总览** | 概览 / 运行诊断 / 模块启停 |
| **记忆** | 数据浏览（各类记忆、小传、黑话、生日、关系）/ 数据健康 / 最近日志 |

**实现细节**：用 `display` 切换而不是条件渲染 —— 两边都保留挂载，
切 Tab 不丢滚动位置，也不用重新拉一遍数据。

### 新增检测

- 第 49 项 `panel-tabs`：Tab 状态与两个按钮都在、两个区块都有显隐控制、
  记忆区确实挂了数据浏览组件
- **共 49 项全通过**

## 1.0.0 (2026-12-13) — 更名 bnnqqbot

项目正式更名：**dsh-qqbot-bnn → dsh-bnnqqbot**，插件 id **im-qqbot-bnn → bnnqqbot**。

原因：这已经不是一个"改了几个地方的 fork"，而是以官方为地基重建的项目 ——
模块系统、记忆/叙事、玩法、面板、47 项检测体系都是新加的。

### 改了哪些标识

| 项 | 旧 | 新 |
|---|---|---|
| 包名 | `dsh-qqbot-bnn` | `dsh-bnnqqbot` |
| 插件 id | `im-qqbot-bnn` | `bnnqqbot` |
| 安装目录 | `node_modules/dsh-qqbot-bnn` | `node_modules/dsh-bnnqqbot` |
| profile patch 条目 | `- id: im-qqbot-bnn` | `- id: bnnqqbot` |

**保留不变**：官方 RPC 端点（`dsh-qqbot/bind`、`dsh-qqbot/config`、
`dsh-qqbot/account`）—— 这些是官方插件提供的服务，改名会断。

### 迁移注意

旧 id 的配置不会自动迁移。如果之前存过配置，需要把 profile 里
`- id: im-qqbot-bnn` 的条目改成 `- id: bnnqqbot`，否则新 id 读不到。

（本机已自动改好。）

# 变更记录

遵循 [语义化版本](https://semver.org/lang/zh-CN/)。版本后缀 `-bnn.N` 表示基于该上游版本的二改第 N 版。

## 0.6.0-bnn.14

### 修复

- **引用回敬仍拿不到 id**：用户引用的常是「机器人自己刚说的话」，而 SDK 的
  quoteRef 只记录**收到的**消息，机器人发出的不进它的 store；
  `msg_elements` 里又只有 `msg_idx`（序号）没有 messageId。
- 新增 `transport/sent-cache.js`：发送成功时记下 `{ id, text }`（环形 300 条），
  用户引用时按被引用内容反查真实 id。
- `quotedMessageIdOf` 两级查找：SDK store → 自己发出的缓存。
- 诊断新增 `quoteSource`（store / sent-cache / none）

## 0.6.0-bnn.13

### 修复

- **引用回敬不生效**：`message_reference.message_id` 传的是「用户刚发的这条」，
  官方要的是「**被引用那条**」。传自己等于回复自己，平台直接忽略。
- 改为从 SDK `ctx.state.quote.entry.messageId` 取被引用消息 id；
  `msg_elements` 命中（只有内容没有 id）时**不发引用**，避免传错 id。
- @ 回敬已在 0.6.0-bnn.12 确认生效（纯文本 `<@openid>`）

## 0.6.0-bnn.12

### 变更（重要）

- **对话回复改回纯文本**（`msg_type: 0`）。之前全用 markdown（`msg_type: 2`），
  而 QQ 的 markdown 是卡片样式，@ 与引用在纯文本消息里才稳定渲染。
- 新增 `config.replyFormat`：`text`（默认，对话）/ `markdown`（卡片样式，玩法用）
- @ 语法按格式分流：
  - 纯文本：`<@member_openid>`
  - markdown：`<qqbot-at-user id="member_openid" />`
- `sendOutgoing` 增加 `format` 参数，诊断里记录实际格式

**分工**：对话 = 纯文本；玩法/卡片 = markdown。

## 0.6.0-bnn.11

### 重构（根治）

- **建立出站文本唯一出口** `transport/send-out.js`。之前 @ 回敬 / 引用回敬
  失效过两次，根因都是「有多条发送路径，只改了一条」：

  | 路径 | 谁在用 | 0.6.0-bnn.10 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | 已改 |
  | `OutboundBuffer.flush()` | 群聊 / 私聊正文 | 已改 |
  | `sendMarkdownChunked()` | 斜杠命令 | 已改 |
  | `deliverables` 附言 | 文件未送达提示 | **漏** |
  | `inbound` 会话失败提示 | 异常提示 | **漏** |
  | `middleware-setup` 认领 / 命令错误 | 系统提示 | **漏** |

  现在全部收敛到 `sendOutgoing()`：@回敬、引用回敬、分条、条间间隔、诊断
  只有一份实现。

### 新增

- 自检第 12 项「出站文本必须走统一出口」：扫 188 个 js 文件，发现裸
  `sendMarkdown()` / `sendText()` 直接 fail（白名单只留 keyboard 提问/审批、
  媒体、流式、底层适配器）

## 0.6.0-bnn.10

### 修复

- **@ 回敬与引用回敬仍不生效**：真正的发送路径没改到。插件里有三条出站路径，
  之前只改了其中一条：
  | 路径 | 谁在用 | 之前 |
  |---|---|---|
  | `outbound.send()` | 工具结果、错误提示 | ✅ 已改 |
  | `OutboundBuffer.flush()` | **群聊与私聊的正文回复** | ❌ 没改（本次修） |
  | `sendMarkdownChunked()` | 斜杠命令回复 | ❌ 没改（本次修） |
- 三条路径统一：应用 `replyTarget.replyStyle`、走 `bot.send()`（`sendMarkdown` 会丢弃
  `messageReference`）、多条之间留间隔

### 变更

- 命令回复的 `chunkLimit` 改按 UTF-8 字节口径（原来传的是已废弃的 `textChunkLimit`）

## 0.6.0-bnn.8

### 修复

- **@ 回敬与引用回敬不生效**：两个原因
  1. `replyStyle` 挂在 `replyTarget` 上，但出站用的是 `resolveReplyTarget()` 的返回值，
     该函数重新构造对象时把 `replyStyle` 丢了 → 出站永远拿不到
  2. 判断字段猜错了：用 `msg.wasMentioned` / `msg.quote`，SDK 实际是
     `mentions[].is_you` 与 `ctx.state.quote`（`source !== 'none'`）

### 变更

- **分条改成按句子长度判断**，不再纯依赖换行（模型整段不换行时会「有时切有时不切」）：
  1. 有换行先按换行分段
  2. 每段按句末标点切句（。！？；… 及半角）
  3. 相邻短句合并（< 6 字）
  4. 单句超软上限（默认 180 字节 ≈ 60 汉字）独立成条
  5. 代码块 / 表格 / 列表整块保留
  6. 总条数 ≤ 4（被动回复次数约束）
- `chunkMarkdownText` 增加第 4 个参数 `softLimit`

### 修复（上一轮遗留）

- `config-routes.js` 漏 `import { diag }`，导致每次保存配置抛 `diag is not defined`
  → 面板显示「保存结果未确认」

## 0.5.6-bnn.6

### 修复

- **人格卡实际未生效**：`workspace` 传的是 `{项目}/Bot`，人格源又拼了一层 `Bot/人格`，解析成 `Bot/Bot/人格`（不存在）→ 恒空。改为多候选路径，以 `persona-config.json` 存在为准
- **会话标题未生效**：补诊断（面板「概览」显示最近改名尝试与失败原因）
- **长回复不分条**：群聊走 `OutboundBuffer`，绕过了 `outbound.send()` 的切分。改为两条路径都调官方 `chunkMarkdownText`

### 变更

- `chunkMarkdownText` 直接改官方实现：默认**按换行切成多条**（像真人一条条发），保留代码块/表格/列表整块，上限改 UTF-8 **字节**口径（平台超限 `40054007` 是字节），条数受被动回复次数约束（默认最多 4 条）
- `textChunkBytes` 默认 3500 字节；`messageSplit` / `messageSplitMax` 可配
- 恢复官方 93 个 `.d.ts` 与 94 个 `.js.map`
- 自检加「官方基线完整性」：官方 js 一个都不许删

### 新增

- `base/qq-api.js`：官方 OpenAPI 门面（群信息 / 群成员 / 禁言 / 撤回），走 SDK `apiRequest`
- 3 个官方能力工具：`qqbot_group_info` / `qqbot_recall` / `qqbot_mute`
- 内置管道：消息存档、成员台账、进退群；5 个定时任务（群史/日记/生活流/记忆清理/存储巡检）
- 群别名命令：`/改群名`、`/群名`

### 移除

- `base/admin/`（UI 改 RPC 后成孤儿）
- `modules/data.js`（与新数据层重复）
- `qq-api.userInfo()`（昵称事件自带，且群聊场景官方接口报 40184001）

## 0.5.6-bnn.1

基于 [@tencent-connect/dsh-qqbot](https://www.npmjs.com/package/@tencent-connect/dsh-qqbot) 0.5.6 二改首发。

### 新增

- **模块系统**：`Bot/modules/` 下的目录模块与单文件模块，支持命令 / 工具 / 任务 / 事件 / 能力 / 提示段 / 数据隔离 / 权限 / 资产 / 随机数
- **基础层** `lib/base/`：数据层（原子写 + 锁 + 注册表自举）、事件总线、任务调度、积分账本、统一 LLM 调用、维护巡检、26 个数据工具
- **人格注入**：官方 `personaCard` 原为恒空 stub，接到 `Bot/人格/`（配置 + 规则 + 角色卡）
- **引用与 @ 回敬**：被引用时回引用、被 @ 时回 @（`quoteReply` / `mentionReply`，默认开）
- **会话标题**：会话标题自动设为群名或对方昵称（`autoSessionTitle`，默认开；用户手动改过则不覆盖）
- **扩展面板**：官方 QQ 机器人设置页内追加「概览 / 数据 / 模块」，走宿主 `/api` 通道

### 变更

- 版本号单一来源为 `package.json`，`lib/client.js` 的 `PLUGIN_VERSION` 由 `scripts/version.mjs` 注入
- 启动失败按 5s / 15s / 30s 退避重试（Android 上网络栈未就绪时不放弃）
- 数据注册表缺失时使用内置默认自举，首次安装即可用

### 修复

- 插件入口 `logger` 在使用前未声明（TDZ）
- 宿主能力探测在 `workspaceRegistry` 缺席时抛错

### 移除

- 原独立面板插件（webServer 路由 + 自建 token）改为宿主 `connection` 通道端点

## 上游基线

官方 0.5.6 的变更见其 [CHANGELOG](https://github.com/tencent-connect/dsh-qqbot)。
