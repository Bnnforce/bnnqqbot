# dsh-Go 适配说明

> 目标：在 [dsh-Go](https://github.com/ccch1mneyyy/dsh-Go)（把 DSH 装进口袋的客户端）里，让本插件按它**原生**的方式出现——
> 原生设置表单、原生入口/面板，而不是只能开网页版。

## 两种客户端形态

| 形态 | 说明 | 本插件支持 |
|---|---|---|
| **本机引擎** | dsh-Go 在手机上跑 DSH 引擎（自带桥 `/dsh-go/v1/plugin-config`） | ✅ 原生配置表单 + 原生面板 |
| **远程主机** | App 连电脑/服务器上的 DSH（SSH/Relay） | 原生配置取决于该主机是否装了兼容桥；Relay 无 HTTP 通道时只显示 `.volatile()` 字段 |
| **网页版** | 浏览器里打开 DSH Web | ✅ 原有完整面板（本插件的 `lib/client.js`） |

## 已适配内容

### 1. 原生设置表单（零 App 代码）

本插件导出 `Config`（schemastery schema），dsh-Go 会把它画成原生设置页：
- `boolean → 开关`、`enum/union 常量 → 分段/选择`、`number → 步进`、`string → 文本`、
  `array<string> → 列表`、嵌套 `object → 分组`；
- 字段 `description` 已全部改为 **`{ zh, en }`** 双语对象（dsh-Go 按 App 语言取，英文界面不再回退中文）；
- **非 `.volatile()` 字段**（本项目绝大多数配置都需要重载插件才生效）**只在主机有 dsh-go 桥时出现**；
  这是 dsh-Go 的设计（桥直写 `cordis.patch.yml` 并由 Loader 协调生效），不是插件能绕过的。
- 密钥（AppSecret）在本插件里不通过设置表单编辑：走面板「管理 › 连接」扫码/填写，避免裸 secret 落 profile。

### 2. 原生入口与面板（`dshGo` 清单）

`package.json` 声明：
```jsonc
"dshGo": { "v": 1, "title": { "zh": "BnnBot", "en": "BnnBot" }, "icon": "bot",
  "contributes": {
    "composer.actions": [
      { "id": "help", "label": { "zh": "帮助", "en": "Help" }, "effect": { "type": "command", "name": "bot-help" } },
      { "id": "checkin", "label": { "zh": "签到", "en": "Check-in" }, "effect": { "type": "command", "name": "签到" } }
    ],
    "panels": [{ "id": "status", "title": { "zh": "BnnBot 状态", "en": "BnnBot Status" }, "placement": ["session.tab", "features", "plugin"] }]
  } }
```
- 输入框上方胶囊：**帮助**、**签到**（点了直接在当前对话执行对应斜杠命令）；
- 原生面板 **配置说明**（插件详情页）：告诉你在哪里开完整配置（网页版面板入口 / 总览 / 连接 / 配置 / 路径），原生设置页异常时也能照这个走；
- 原生面板 **BnnBot 状态**：模块/命令/工具/任务数量（**实时数据**：注册时推一次，之后每 5 秒推完整对象）+ 「查看全部指令 / 运行自检 / 签到 / 抽签」快捷项（点按执行命令，不直接发消息）；\n- 输入框上方**状态条**：动态文字「BnnBot · N 模块」（30 秒刷新；静态「BnnBot」为兜底），点按打开状态面板；\n- 输入框**加号面板工具**：「状态」（打开状态面板）、「帮助」（执行 `/bot-help`）；
- 宿主半侧在 `lib/index.js` 用 `ctx.inject(['dshGo'], …)` 注册（没有桥接的主机会跳过回调，不影响插件启动）。

### 2.5 原生设置页策略（8.3 修复）

本插件有**自带网页设置页**（面板里的配置/数据/日志）。按 DSH 官方写法，在 `apply` 里：
```js
ctx.inject(['settings'], (child) => {
  child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
});
```
`auto: false` 让宿主把「自动生成设置页」关掉，dsh-Go 在插件详情里给出「**在网页版设置**」入口；
否则 App 会尝试渲染整页原生表单（本插件 52 个字段 + 嵌套分组），表现为长时间停在骨架屏。

### 2.9 命令的 QQ 上下文门禁（3.7.17）

dsh-Go 的原生胶囊/面板动作会在**它的 DSH 会话**里执行斜杠命令；而本插件的模块命令（签到/抽签/记忆等）按 QQ 会话语义写数据。
为避免在非 QQ 会话里写出错误的 QQ 数据，模块命令统一加了门禁：没有 QQ 对端时返回
「这是 QQ 机器人命令，只在 QQ 会话里生效；当前会话请用 BnnBot 面板（dsh-Go 里是「状态」入口）」——不会执行、不会写数据。

### 3. 斜杠命令 / 工具 / 技能

- 斜杠命令（内置 + 模块命令）在 App 的 `/` 菜单原生出现（零适配）；
- 工具行由 App 通用渲染（图标+名字+摘要）；
- `SKILL.md` 暂无（后续可补：让 App 的「技能」页出现用法说明）。

## 真机反馈修复（2026-12-19）

App「原生界面」页曾报：
1. `/dshGo/contributes/composer.actions/1/effect` **格式不对，已略过** —— 原因：`effect.command.name` 必须是 ASCII（App 的 invoke schema 正则 `^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}# dsh-Go 适配说明

> 目标：在 [dsh-Go](https://github.com/ccch1mneyyy/dsh-Go)（把 DSH 装进口袋的客户端）里，让本插件按它**原生**的方式出现——
> 原生设置表单、原生入口/面板，而不是只能开网页版。

## 两种客户端形态

| 形态 | 说明 | 本插件支持 |
|---|---|---|
| **本机引擎** | dsh-Go 在手机上跑 DSH 引擎（自带桥 `/dsh-go/v1/plugin-config`） | ✅ 原生配置表单 + 原生面板 |
| **远程主机** | App 连电脑/服务器上的 DSH（SSH/Relay） | 原生配置取决于该主机是否装了兼容桥；Relay 无 HTTP 通道时只显示 `.volatile()` 字段 |
| **网页版** | 浏览器里打开 DSH Web | ✅ 原有完整面板（本插件的 `lib/client.js`） |

## 已适配内容

### 1. 原生设置表单（零 App 代码）

本插件导出 `Config`（schemastery schema），dsh-Go 会把它画成原生设置页：
- `boolean → 开关`、`enum/union 常量 → 分段/选择`、`number → 步进`、`string → 文本`、
  `array<string> → 列表`、嵌套 `object → 分组`；
- 字段 `description` 已全部改为 **`{ zh, en }`** 双语对象（dsh-Go 按 App 语言取，英文界面不再回退中文）；
- **非 `.volatile()` 字段**（本项目绝大多数配置都需要重载插件才生效）**只在主机有 dsh-go 桥时出现**；
  这是 dsh-Go 的设计（桥直写 `cordis.patch.yml` 并由 Loader 协调生效），不是插件能绕过的。
- 密钥（AppSecret）在本插件里不通过设置表单编辑：走面板「管理 › 连接」扫码/填写，避免裸 secret 落 profile。

### 2. 原生入口与面板（`dshGo` 清单）

`package.json` 声明：
```jsonc
"dshGo": { "v": 1, "title": { "zh": "BnnBot", "en": "BnnBot" }, "icon": "bot",
  "contributes": {
    "composer.actions": [
      { "id": "help", "label": { "zh": "帮助", "en": "Help" }, "effect": { "type": "command", "name": "bot-help" } },
      { "id": "checkin", "label": { "zh": "签到", "en": "Check-in" }, "effect": { "type": "command", "name": "签到" } }
    ],
    "panels": [{ "id": "status", "title": { "zh": "BnnBot 状态", "en": "BnnBot Status" }, "placement": ["session.tab", "features", "plugin"] }]
  } }
```
- 输入框上方胶囊：**帮助**、**签到**（点了直接在当前对话执行对应斜杠命令）；
- 原生面板 **BnnBot 状态**：模块/命令/工具/任务数量 + 「查看全部指令 / 运行自检 / 签到 / 抽签」快捷项（点按执行命令，不直接发消息）；
- 宿主半侧在 `lib/index.js` 用 `ctx.inject(['dshGo'], …)` 注册（没有桥接的主机会跳过回调，不影响插件启动）。

### 3. 斜杠命令 / 工具 / 技能

- 斜杠命令（内置 + 模块命令）在 App 的 `/` 菜单原生出现（零适配）；
- 工具行由 App 通用渲染（图标+名字+摘要）；
- `SKILL.md` 暂无（后续可补：让 App 的「技能」页出现用法说明）。

），中文命令名「签到」被拒。已改用命令别名 **`checkin`**。
2. `/dshGo/contributes/panels/0` **插件还没处理这一项，暂不显示** —— 查 dsh-Go 规范（`lib/native/manifest.js` 的 `renderPlugin`）确认判据是：
   `ready = 宿主注册过 panel(id) || manifest 里声明了静态 view 文件`。当时引擎跑的还是 3.5.8（没有 `ctx.dshGo.panel` 调用）→ ready=false。
   **已按规范补静态兜底**：`panels[0]` 声明 `"view": "views/status.json"`（只读说明/入口列表，≤32KiB），
   这样即使宿主侧还没注册（未重启引擎）App 也能显示面板；重启后运行时会用动态视图（模块/命令/工具/任务数）覆盖兜底。

## 会话删除（3.7.3 修复）

在 dsh-Go 里删除会话后，插件不会每轮复用已删除的旧 agent：
复用前先查 `sessionPersistence.stat`，确认不存在就取消旧 agent、清掉 prefs 指向、铸新 `session-<uuid>` 并立即落盘；
归档会话同样换新 id 重建。日志事件 `session.recreate`（why=deleted/archived）可直接看到重建。

## 面板显示「端点不可用 / 服务端 RPC 未注册」怎么查（3.7.39）\n\n这句表示**网页客户端 bundle 加载了，但服务端 RPC 路由没注册**（客户端是后装的 Vite/静态包，服务端是插件进程）。按顺序查：\n\n1. 插件详情：是否启用、是否显示加载错误（有错误时服务端起不来，面板只剩静态壳）；\n2. 引擎日志（设置 › 本机引擎 › 日志）：搜 `dsh-bnnqqbot` / `[面板]` / `rpc.no-host-registry`；\n3. 引擎是否刚更新过插件但**没重启**：重启引擎；\n4. 远程主机：确认插件装在那台主机上，并且那台的 DSH 版本满足 `engines.dsh >= 0.2.2-rc.1`；\n5. 仍不行把「插件详情页 + 引擎日志最近 50 行 + 面板版本号」一起发作者。\n\n**已修（3.7.40/3.7.54）**：插件同时注册三条通道——精确 Fetch 路由、共享 `/api` channel 拦截（远程 relay 只转发 `/api`）、私有 channel `/bnnqqbot-rpc`；客户端 404 时自动切换并记忆 —— 远程/中转宿主只转发 channel、不转发插件精确 Fetch 路由，这是「端点不可用」的一个根因。

**其它根因**：宿主缺少连接层 fetch 路由注册器（例如引擎组合里没有 `dsh-client-connection`，或版本 API 变了）时，\n插件会写诊断 `rpc.no-host-registry` 而不是静默失败；面板 404 文案现在会直接给出上述排查路径。\n\n## 已知限制 / 待办

- **英文界面**：已补 `{zh,en}`；大分组（access/ownerPolicy/media/vision/sendFile/proactiveDelivery）已标 `.collapse()` 默认折叠，原生表单不会一屏几十个字段。
- **网页版专属能力**：完整面板（总览/功能/管理、数据浏览、日志筛选、备份导出）是 DSH Web 客户端实现，
  dsh-Go 里通过「在网页版打开」进入；原生面板只放高频状态与快捷操作，不复制整套面板；
- **Relay 远程主机**：无 HTTP 桥通道时原生配置只显示 volatile 字段；
- 原生面板视图使用 dsh-Go 视图协议 v1（`stack/row/metric/text/options`），属性严格按协议书写。

## 排查

- App 里没有原生设置页：先确认插件装在**本机引擎**（或远端有桥），再确认插件详情里「原生界面」一行是否报错；
- 原生面板不出现：看 App 插件详情「原生界面」是否列出面板；本项目有自检 `dshgo-adapter` 校验清单格式；
- 网页版面板问题：走原有诊断日志（面板 › 总览 › 诊断日志）。
