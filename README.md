<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./logo-light.png">
    <img alt="BnnBot" src="./logo-dark.png" width="360">
  </picture>
</p>

# bnnqqbot

> 以官方 `@tencent-connect/dsh-qqbot` 为地基重建的 QQ 机器人插件。
> 官方有的走官方实现，官方没有的才自创；架构统一、模块化、带完整检测。
>
> 与官方的关系：以官方 `dsh-qqbot` 0.5.6 为地基，官方基础设施逐项对齐（对照见 [docs/官方能力对照.md](./docs/官方能力对照.md)）；
> 在此之上加了模块系统、记忆/叙事/玩法/面板/检测体系。
>
> **v3.0 架构**：插件只保留官方 SDK 接入与收发门禁、通用基础层（数据/事件/调度/LLM/权限/规则/面板骨架）和模块系统；
> 生活模拟、情绪、漫游、叙事、记忆、玩法等特色能力全部由内置模块实现（引擎在 `modules/<id>/lib/`），
> 模块通过 `ctx.*` 与 `ctx.base` 能力门面使用基础层。

> 基于 [腾讯官方 dsh-qqbot](https://github.com/tencent-connect/dsh-qqbot)（MIT）的**模块化分支**：
> QQ 通道 + 模块系统。核心只提供基础设施，玩法与功能以模块扩展。

English summary: [README.en.md](./README.en.md)

## 目录

- [面板](#面板) · [安装](#安装) · [使用](#使用) · [配置项](#配置项面板可改) · [数据在哪](#数据在哪) · [隐私与数据](#隐私与数据)
- [备份与恢复](#备份与恢复) · [已知限制](#已知限制) · [卸载与清除数据](#卸载与清除数据)
- [开发](#开发) · [架构](#架构) · [模块](#模块能做什么) · [装模块](#装模块) · [与官方版的差异](#与官方版的差异)
- [文档索引](./docs/README.md) · [历史文档](./docs/历史/README.md)（早期记录，不代表当前） · [安全披露](./SECURITY.md) · [贡献指南](./CONTRIBUTING.md) · [发版](#发版--release) · [许可](#许可)

> 也适配 **dsh-Go** 客户端（原生设置表单/胶囊/面板），见 [docs/dsh-Go-适配.md](./docs/dsh-Go-适配.md)。

界面采用 **HyperOS / Miuix 风格**：大标题 + 搜索条、24px 圆角分组卡片、Miuix 线性图标（BnnBot 品牌图标保留）、蓝色强调与深浅色令牌；底部导航与保存栏可收起成小胶囊并记住状态；页面/卡片/行/浮层均带动效，尊重 `prefers-reduced-motion`。

## 面板

DSH 设置 → **Bnn 机器人** 是一个单页控制台，按任务分 **4 个域**（主页 / 连接 / 模块 / 设置）：桌面左侧栏、手机底部 4 项；每个域下是页面（共 23 个子页），页面采用手机系统设置式的两级导航：

| 一级域 | 子页 | 内容 |
|---|---|---|
| **主页** | 主页 | 机器人总体状态（连接平台 / 版本 / 运行时长 / 数据根 / 模块 / 自检），备份与诊断收进「更多与诊断」 |
| **连接** | 平台总览 + QQ 官方 / OneBot11 / Telegram / Satori / Discord / Matrix | 平台接入列表；进入某平台后二级页：概览 / 配置 / 日志 / 诊断（连接状态、凭据、能力矩阵、按平台主人、仅本平台日志）；OneBot11 内置接入引导、生成 Token、测试连接 |
| **模块** | 模块 | 自装模块卡片：版本 / 作者 / 描述 / 启停开关 / 打开 / 卸载；右下角安装 zip；支持搜索、排序 |
| **设置** | 设置 / 玩法 / 人格 / 共享库 / 记忆 / 模型与成本 / 扩展 / 能力接入 / 任务 / 功能 / 工具 / 规则 / 主人 / 路径 / 运行与排查 | 设置首页按手机系统设置分卡片：机器人设置（10 组配置分类，80 项配置全部可调）/ 内容与玩法 / 系统与维护 / 其他（常用玩法/人格/共享库在前，进阶与危险项在下）；点任意项进入二级详情。支持搜索、基础/进阶/危险三层标注、差异保存与撤销；「规则」页含 9 条代码门禁 |

> 平台页是按平台独立的一等功能：QQ 官方保留扫码/手动绑定；OneBot11 / Telegram / Satori 各自有地址、token、启停、健康状态与能力矩阵，可同时在线。公共配置与平台配置共用配置存储，但平台凭据不回显明文。

### OneBot11 接入（官方 v11 正向 WebSocket）

> 插件本身**不内置 OneBot 实现**：它只作为客户端去连一个已经运行的 OneBot v11 实现（推荐 NapCat；也可 LLOneBot / go-cqhttp / Lagrange，或任何符合官方 v11 的实现）。你需要先在本机或局域网把那个实现跑起来并登录 QQ。

**下载 OneBot 实现**（任选其一；向导的预设卡片里也有对应链接）：

- NapCat（推荐，Windows / Linux / macOS，官方无 Android 版）：https://github.com/NapNeko/NapCatQQ/releases
- Lagrange（需要 .NET 运行时）：https://github.com/LagrangeDev/Lagrange.Core/releases
- go-cqhttp（旧协议，维护已停滞）：https://github.com/Mrs4s/go-cqhttp/releases
- LLOneBot（QQNT + LiteLoaderQQNT 插件）：原仓库地址已变动，以你安装来源或项目发布页为准
- 其它符合 OneBot v11 的实现：https://github.com/botuniverse/onebot-11

**手机 / 跨设备**：Android 没有成熟的官方 OneBot 实现。常见做法是在电脑或服务器上跑 NapCat，手机与它同一 Wi-Fi，点「只要 Token」后到「配置」页把地址改成 `ws://电脑IP:3001`（如 `ws://192.168.1.100:3001`）保存；自动探测只扫本机 `127.0.0.1`，跨设备要手动填。只用手机通常需要 Xposed / LSPosed 等特殊环境，兼容与风控风险需自行评估。不想折腾 OneBot 就直接用 QQ 官方通道。

面板「接入 → OneBot11」自带**一键接入向导**，不用记端口和参数：

1. 选你用的实现（NapCat / LLOneBot / go-cqhttp / Lagrange / 其它）——向导给出该实现的默认地址与「到哪里开启」。
2. 点 **「一键接入并保存」**：自动填默认地址、生成 48 位随机 token 并启用。
3. 向导会把 token 单独显示出来：把它粘到 OneBot 侧同一项 `access_token` 并保存；空 token 会拒绝启动。
4. 回到面板点 **「测试连接」**：实时连一次，显示 QQ 号 / 昵称 / 实现版本 / 在线状态即接通（只读探活，不写配置、不回显 token）。

也可以点 **「自动探测本机 OneBot」**：只扫 `127.0.0.1` 的常见端口（3001 / 6700 / 8080 等），对每个端口发 `get_login_info` 识别是否 OneBot，找到后点「用这个地址」即可。高级参数（selfId、重连/超时/心跳）收在「高级参数（多数人不用动）」折叠里。

地址用**合并端点**（根路径 `/`）：`/api`、`/event` 是单向端点，误填会自动归一为 `/`。

| 配置（`platforms.onebot11.*`） | 默认 | 说明 |
|---|---|---|
| `enabled` | false | 启用适配器（可与其他平台同时在线） |
| `wsUrl` | 空 | 正向 WebSocket 地址（合并端点） |
| `token` | 空 | access_token；必填，空值拒绝启动 |
| `selfId` | 空 | 自身 QQ 号；留空自动取 `get_login_info` 结果，用于会话命名空间 |
| `reconnectMs` | 3000 | 断线重连间隔（500–60000 ms） |
| `timeoutMs` | 15000 | OneBot API 调用超时（1000–60000 ms） |
| `heartbeatTimeoutMs` | 60000 | 心跳/静默超时（5000–600000 ms）；超时判定掉线并重连 |
| `owners` | [] | 按平台主人名单（各平台独立） |

**能力（已真实接线）**：文本 + 图片/语音/视频/文件收发；@ 与引用（入站解析 reply/at，出站发 reply/at 段）；撤回；禁言/解禁；群信息、群成员、陌生人信息；群管理动作（踢人、群名片/群名/管理员/全员禁言/退群/专属头衔）；加好友/加群审批；notice（群成员增减、群管理变动、撤回、戳一戳、红包运气王、荣誉变更、群文件上传）、request（加好友/加群申请）、meta_event（心跳/生命周期）；数组消息段与 CQ 码字符串两种格式都解析。管理工具（`qqbot_group_info` / `qqbot_recall` / `qqbot_mute` 等）在 OneBot 会话里按当前平台自动走 OneBot API，不再误打 QQ 官方接口。

**限制**：OneBot v11 标准无 Markdown / 卡片 / 键盘消息（自动按纯文本、编号降级）；纯语音消息在无 ASR 时只给附件提示；反向 WebSocket / HTTP 上报不在本适配器范围（让 OneBot 实现提供正向 WS 即可）。

## 为什么有这个仓库

官方版是干净、活跃、MIT 的 QQ 通道，但没有扩展机制；
zaofan 版有扩展包但 24 MB、AFL-3.0、改 dist 无版本控制。

这个分支取两者之长：

| | 官方 | zaofan | **本仓库** |
|---|---|---|---|
| 代码量 | 437 KB | 24 MB | **约 4.9 MB 源码（lib 3.8 + modules 1.1，39 个引擎）+ 6 个内置模块** |
| 许可 | MIT | AFL-3.0 | **MIT** |
| 会话/队列/媒体 | ✅ | ✅ | ✅（继承官方） |
| 扩展机制 | ❌ | ✅ | **✅ 模块系统** |
| 加功能要改核心 | 要 | 不要 | **不要** |

## 安装

```bash
# 从 npm（已发布，推荐）
dsh plugin --profile web add dsh-bnnqqbot

# 或从 GitHub Release 里的 tgz（离线/内网）
dsh plugin --profile web add ./dsh-bnnqqbot-*.tgz
```

装完**重启 DSH**（模块和面板在启动时加载）。

配置（`cordis.patch.yml`）：

```yaml
- id: bnnqqbot
  name: 'dsh-bnnqqbot'
  config:
    appId: '你的 AppID'
    appSecret: '你的 AppSecret'
    modulesEnabled: true
    modulesDefaultEnabled: false
    replyGate: smart        # all / mention / smart
```

不填 `appId` / `appSecret` 也行 —— 打开面板扫码绑定。

### 面板入口

左侧栏只有一个 **BnnBot** 入口；首次打开会自动弹一份 5 步新手指引（右上角「使用引导」可重看）。面板分 4 个域（**主页 / 连接 / 模块 / 设置**），
每区下面一排二级页签（见上表）；切换一级区时自动落到该区第一个子页。

## 独立部署（headless）

不想要网页面板、只想让机器人在服务器/容器/termux 常驻：用 headless profile。同一份插件代码，管理靠命令与 `cordis.patch.yml`（面板 RPC 在无宿主 Connection 时自动跳过，不报错）。

```bash
dsh plugin --profile headless add dsh-bnnqqbot
dsh --profile headless
```

多平台在配置里切：`platform: qq | onebot11 | telegram | satori | none`（`onebotWsUrl`/`onebotToken`、`telegramBotToken` 必填才能启动对应适配器）。详见 [docs/部署形态.md](docs/部署形态.md)。

## 使用

### 对话

群里 @ 机器人，或私聊（需在面板开白名单）。被 @ 时回复会引用你那条消息（引用回敬）。
长回复按句子自动分成多条，像人一样一条条发。

### 规则层已代码化（新用户只需配置人格）

从 3.7.84 起，**不再需要手写规则 md**。原先写在 `人格/规则/*.md` 里的规则各有归属：

| 原来在规则 md 里 | 现在由谁负责 |
|---|---|
| 什么时候该回 / 怎么沉默 | 确定性预筛（@ / 名字 / 追问窗口 / 引用）+ 回复判定段（`[[NOREPLY]]` 哨兵） |
| 谁能做什么（主人 / 数据写入 / 玩法 / 命令） | 代码门禁：面板「系统 › 规则」可调；判定与提示摘要同源（`lib/rules/engine.js`） |
| 跨群隔离 / 群号从哪来 | 工具按**调用者所在群**解析 `group_id`（模型不持有群号） |
| 防注入 / 输出不泄漏 | 入站框架标签转义（`lib/middleware/anti-spoof.js`）+ 出站清洗（`lib/transport/send-out-sanitize.js`） |
| 工具名与用法 | 工具描述 + `tool-guide`（从真实工具清单生成） |
| 她是谁、怎么说话 | 角色卡（`人格/角色卡/<名字>.md`） |

**全新工作区首次启动**会自动落下 `Bot/人格/persona-config.json`、一张默认角色卡（`角色卡/爱莉希雅.md`）与 `规则/40-门禁规则.md`（自动生成）。
换人格：把角色卡放进 `Bot/人格/角色卡/`，面板「内容 › 人格」或 QQ `/人格切换 <名字>`（仅主人）。
人格卡写作规范见 `docs/人格卡-写作规范.md`（Character Card V2 字段分工 + 两副声音约定 + 篇幅/反模式清单）。

### 内置 Agent 预设（qqbot）

插件包自带 `cordis.preset-qqbot.yml`：声明一个 **`qqbot`** Agent 预设（`dsh-agent-preset` 行，id `qqbot`）。
QQ 会话默认挂载它（`config.preset` 默认就是 `qqbot`，面板「对话 › 模型与提示词」可改）。
预设内容：QQ 群聊人格（persona）+ agent-instructions（32KB 上限）+ 时间上下文 + 联网（web_search/web_fetch，搜索超时 20s）+ 压缩套件；按「省钱 / 高性能 / 高质量」取舍，不挂技能框架与 Office，减少每轮固定 token 与等待；
**不挂** 终端/文件读写/计划模式/子智能体/插件管理/目标/日程 —— 这些不属于群聊助手。
QQ 机器人自己的工具（记忆/玩法/群管/B站等）由主插件在 host 级注册，预设自动继承。
门禁仍由插件代码强制（owner/数据/玩法/命令），预设 persona 只陈述边界。

### 内置命令

| 命令 | 说明 | 谁可用 |
|---|---|---|
| `/bot-help [关键词/分类]` | 查看命令，可搜索（如 `/bot-help 玩法`） | 按面板的命令权限 |
| `/自检` | 插件自检：版本/模块/数据缺失/路径/人格/会话（只读） | 所有人 |
| `/bot-ping` | 网络延迟 | 同上 |
| `/bot-version` | 版本信息 | 同上 |
| `/bot-me` | 你的 OpenID | 同上 |
| `/bot-status` | 会话状态 | 同上 |
| `/new` `/reset` `/clear` | 开新会话 | 同上 |
| `/compact` | 压缩历史 | 同上 |
| `/stop` | 中止生成 | 同上 |
| `/model` | 查看/切换模型 | 同上 |
| `/preset` | 查看/切换 preset | 同上 |
| `/unarchive` `/restore` | 取消归档 | 同上 |
| `/改群名 <名字>` | 给群起别名（也是会话标题来源） | 主人 |
| `/群名` | 看当前群名 | 所有人 |

### 玩法模块

| 命令 | 说明 |
|---|---|
| `/签到` | 每日签到，连签有加成（每日上限 30 分） |
| `/掷骰 2d6` | 掷骰，支持 `d20` `3d10+2` 等表达式 |
| `/猜拳 石头` | 猜拳，赢 +2 / 平 0 / 输 -1 |
| `/抽签` | 每日抽签，签由日期+openid 固定，重抽同一支 |
| `/抽卡` | 花 30 积分抽奖，奖池含积分与图片 |
| `/结缘` | 从群成员里抽一位算今日缘分 |
| `/红包 20 5` | 发拼手气红包（2-20 个、总积分 2-1000）；`/抢` 抢当前群红包，`/红包 记录` 看记录 |
| `/宝箱` | 每日宝箱：每天开一次，随机 5-20 积分 |
| `/赠送 昵称 10` | 群内送积分给群友（单次 1-100，每天最多赠出 500；对象按昵称或 openid，重名需 openid） |
| `/流水 [N]` | 看自己的积分流水（最近 N 条，默认 8、最多 20；含时间、增减、原因、余额） |
| `/猜数字` | 猜 1-100 小游戏：7 次机会，10 分钟有效；`/猜 50` 猜一次；猜中按剩余次数发积分（每日奖励上限 30）；`/猜数字 取消` 结束 |
| `/活跃榜 [N]` | 本群发言最多的前 N 名（默认 10，最多 20）；来源成员台账 |
| `/潜水榜 [N]` | 本群最少发言的 N 人 |
| `/关键词 [添加 词 | 回复 / 删除 词 / 清空]` | 群关键词自动回复（增删仅主人；精确匹配，同词 15 秒冷却；跳过命令、机器人回声，@机器人时交给 agent 不抢答） |
| `/群统计` | 本群数据概览：成员数、近 7 天消息/发言人数、发言榜与积分榜前三（只读，本地计算） |
| `/群信息` | 本群群名、成员数与机器人在群里的身份（只读，走平台接口） |
| `/成员 昵称` | 查本群成员资料：昵称、openid、发言数、最近活跃、状态；重名时列出候选（只读） |
| `/禁言 @某人 10` | 禁言群成员（仅主人；机器人需是管理员；默认 10 分钟，最长 30 天） |
| `/解禁 @某人` | 解除群成员禁言（仅主人；机器人需是管理员） |
| `/踢 @某人 [原因]` | 踢出群成员（仅主人；机器人需是管理员且有移除成员权限） |
| `/撤回 [消息id]` | 撤回消息（仅主人；引用要撤回的消息后发 `/撤回`，或 `/撤回 <消息id>`；需机器人有撤回他人消息权限，超过 2 分钟会失败） |
| `/违禁词 [查看 \| 添加 词 \| 删除 词 \| 清空]` | 群违禁词（增删仅主人）；群消息包含违禁词自动撤回（跳过命令/主人/机器人本身；每群最多 50 条、每分钟最多撤回 10 条） |
| `/历史 [关键词]` | 搜索本群最近 7 天历史消息：不带关键词看最近 10 条，带关键词按包含匹配（不区分大小写）从新到旧最多 10 条（只读） |

**积分**：所有玩法共用同一本账（`Bot/用户数据/content/points/<openid>.json`），
换模块积分不丢。

### 群社交与辅助工具

| 命令 | 说明 |
|---|---|
| `/投票 问题 \| 选项1 \| 选项2` | 发起投票（按钮投票）；`/投票结果`、`/投票结束`（仅发起人或主人）；进行中的投票不能被别人覆盖 |
| `/报名 活动 [名额]` | 活动报名；`/报名名单`、`/报名取消`；`/报名 结束` 结束报名（仅发起人或主人）；进行中的报名不能被别人覆盖 |
| `/抽奖 奖品 [人数]` | 群抽奖；`/抽奖 参与`、`/抽奖 开奖`（仅发起人或主人）、`/抽奖 结果`；进行中的抽奖不能被别人覆盖 |
| `/提醒 10分钟后 喝水` | 群定时提醒；`/提醒 每天 08:00 早安` 每日重复；`/提醒 列表`、`/提醒 删除 序号`（只能删自己的）、`/提醒 清空`（普通成员只清自己的，主人清全部） |
| `/公告 内容` | 发布群公告（仅主人） |
| `/群规 [查看 \| 添加 内容]` | 查看/添加群规（添加需管理权限） |
| `/警告 @成员 [原因]` | 警告成员（仅主人；也支持昵称/openid；累计 3 次自动禁言 10 分钟） |
| `/警告记录` | 查看本群警告记录（仅主人；昵称/次数/最近原因/时间，最多 20 人）；`/警告记录 清空` 清空 |
| `/待办 [查看 \| 添加 内容 \| 完成 序号 \| 删除 序号]` | 群待办；删除只能删自己加的（主人/管理员可删任何人的） |
| `/日程 [查看 \| 添加 时间 内容 \| 取消 序号]` | 群日程；取消只能取消自己加的（主人/管理员可取消任何人的） |
| `/知识 [添加 标题 内容 \| 导入 路径 \| 列表 \| 搜索 词 \| 删除 序号 \| 扫描 \| 统计]` | **共享知识库**（所有群与 DSH 面板共用；启动自动扫描 场景/事件库/人格/旧事实库/项目资料/图库索引；扫描仅主人/管理员）；导入本机文件仅主人/管理员；删除只能删自己加的（主人/管理员可删任何人的） |
| `/知识库 [添加 标题 内容 \| 导入 路径 \| 列表 \| 搜索 词 \| 删除 序号]` | 本群知识记忆库（与群记忆合并；`kb` 为别名）；与共享库一起被 `/问` 和 `memory_search` 检索 |
| `/问 问题` | 检索知识记忆库（BM25，返回最相关 3 段） |
| `/朗读 文本` | TTS 合成语音（空则朗读引用消息） |
| `/识屏 [提示]` | 识别图片/引用图片文字 |
| `/表情包 添加 关键词 \| <关键词> \| 列表 \| 删除 关键词` | 群表情包；新关键词谁都能加，覆盖已有表情包限主人/管理员/原添加者；删除限主人/管理员/原添加者 |

### B站看视频（bili_watch）

模型工具 `bili_watch`（参数 `bvid` / `mode` / `share`）与 `/看` 命令共用同一套看视频能力：元数据、字幕、画面雪碧图。`share:true` 会发官方图文卡片（msg_type=8），失败自动降级为 markdown。

**回复判定**：群聊消息先经过确定性预筛（@ / 当前人格名与别名 / 机器人昵称 / 引用机器人 / 追问窗口），未命中的群聊不会触发 agent；`replyGate: smart` 时再由模型判断是否沉默（`[[NOREPLY]]`）。

## 配置项（面板可改）

| 项 | 默认 | 说明 |
|---|---|---|
| `requireMention` | true | **已被 `replyGate` 接管**：群聊放行只认 `replyGate`（全量放开用 `replyGate: all`），本开关现在只影响提问/审批卡片的提示文案 |
| `replyFormat` | text | 对话格式：text 纯文本 / markdown 卡片 |
| `mentionReply` | true | 被 @ 时是否 @ 回去 |
| `quoteReply` | true | 引用回敬：回复谁就引用谁（用本条事件的 `msg_idx`），群聊/单聊一致；带引用时不拼 @（带引用消息里平台不解析 @ 标签） |
| `messageSplit` | true | 长回复是否自动分条 |
| `messageSplitMax` | 4 | 最多分几条 |
| `textChunkBytes` | 3500 | 单条上限（UTF-8 字节） |
| `streaming` | true | 流式输出（仅单聊有效；群聊平台不支持流式） |
| `followupEnabled` | true | 免 @ 追问窗口（@ 一次后同群同人可接着聊） |
| `followupWindowMin` / `followupMaxTurns` | 5 / 2 | 追问窗口时长（分钟）/ 最多续聊轮数 |
| `followupClosingHints` | — | 收尾话术（命中即关窗，最多 20 条） |
| `autoSessionTitle` | true | 会话标题自动用群名 |
| `personaCompactAfter` | 0 | 聊满 N 轮后人格卡切压缩版（0 = 不切） |
| `showToolResults` | false | 是否显示工具调用结果（默认只显示失败信息） |
| `messageHandlingMode` | queue | queue 排队 / interrupt 插话 |
| `access` | — | 私聊/群/命令的开放、白名单、禁用 |
| `cwd` | — | 工作目录（Bot 根由其推导） |
| `provider` / `model` / `preset` | `qqbot` | 模型路由；`preset` 默认 `qqbot`（内置 QQ 机器人预设，见 [预设-qqbot](./docs/预设-qqbot.md)） |
| `reasoningEffort` | （空） | 思考强度（reasoningEffort）：留空跟随模型默认；模型目录声明了可选值（如 low/medium/high）时面板直接列出 |
| `imageGen` | — | 图像生成（OpenAI 兼容 images API，默认关闭；见下） |
| `vision` / `sendFile` | — | 视觉理解（默认开启：支持图片输入的模型直接读图；`vision.provider/model` 用于 /识屏）/ 图像生成（默认关闭，OpenAI 兼容 images API） / 文件发送开关 |
| `media` / `backup` / `dedup` / `outbox` / `send` / `diag` / `logging` / `knowledge` / `recentMedia` / `newcomer` / `pairing` / `llm` / `qq` / `onebot` | — | 富媒体下载与清理、备份上限、入站去重、出站队列、发送节奏（速率 / 突发 / 分条间隔 / 频控重试）、结构化日志保留天数、启动时自动扫描资料进共享库；`knowledge.embedding*` 可启用 embedding 语义检索（默认关闭，失败自动降级关键词检索） |
| `toolsRead` | true | 注册只读工具（数据查询与官方 OpenAPI 只读能力） |
| `toolsWrite` | true | 注册写工具（会改数据；含管理类官方接口） |
| `toolsPlay` | true | 注册玩法工具（积分/抽签/骰子等） |
| `modulesEnabled` | true | 是否启用模块系统 |
| `modulesAutoInstall` | true | 首次启动把插件自带模块装到 Bot/modules |
| `ownerIds` | — | 主人 OpenID（权限判定依据） |
| `platform` | qq | 旧版单平台选择（兼容保留）：qq / onebot11 / telegram / satori / none |
| `platformsManaged` | false | 多平台对象已接管（面板保存平台设置后为 true；为 true 时允许同时在线） |
| `platforms` | — | 多平台配置：qq / onebot11 / telegram / satori / discord / matrix 各自 enabled、地址/token、owners |
| `onebotWsUrl` | — | OneBot11 正向 WebSocket 地址（启用 onebot11 时必填） |
| `onebotToken` | — | OneBot11 access_token（必填，空 token 拒绝启动） |
| `telegramBotToken` | — | Telegram Bot Token（启用 telegram 时必填） |
| `satoriWsUrl` | — | Satori 协议 WebSocket 地址（启用 satori 时必填） |
| `satoriToken` | — | Satori access token（必填，空 token 拒绝启动） |
| `discordBotToken` | — | Discord Bot Token（旧扁平键，兼容保留；推荐在 Discord 平台页填写） |
| `matrixHomeserver` | — | Matrix homeserver 地址（旧扁平键，兼容保留） |
| `matrixAccessToken` | — | Matrix access token（旧扁平键，兼容保留） |
| `matrixUserId` | — | Matrix bot 用户 ID（旧扁平键，兼容保留） |
| `ownersByPlatform` | [] | 按平台的主人名单（旧 ownerIds 视为 qq） |
| `dataRoot` | — | 数据根目录覆盖（留空用 <Bot根>/用户数据） |
| `modulesDefaultEnabled` | false | 新模块默认是否启用（安全默认关） |
| `replyGate` | smart | 回复判定：all 每条都回 / mention 仅被 @ 或叫名字 / smart 预筛后再由模型判断沉默（`[[NOREPLY]]`） |
| `ownerPolicy` | merge | 主人来源：merge=配置 ownerIds + 面板名单并集 / config=仅配置 / members=仅面板名单 |
| `groupPrompt` / `directPrompt` | — | 群聊 / 私聊额外 system prompt（追加到人格段之后） |
| `atStyle` | new | @ 标记格式：new=`<qqbot-at-user>` / legacy=`<@openid>`（老客户端不显示 @ 时切） |
| `textChunkLimit` | 4500 | （已废弃，用 `textChunkBytes`）单条最大字符数，仅 bytes 缺失时兜底 |
| `sessionIdleTimeout` | 1800000 | 会话闲置超时（ms），≤0 不回收 |
| `maxQueue` | 20 | 并发队列最大长度 |
| `processingTimeoutMs` | 1800000 | 处理超时（ms），超时中断当前 turn（最小 10 秒）；要完全不超时把 `messageHandlingMode` 设为 `interrupt` |
| `askTimeoutMs` | 300000 | 待答问题超时（ms），超时自动拒绝并提示 |
| `historyLimit` | 10 | 群历史缓冲条数 |
| `suppressRuntimeContext` | true | 关闭 DSH 运行时上下文注入（省 token） |
| `proactiveDelivery` | — | 主动消息投递（c2c / group / none；含冷却） |
| `debug` | false | 调试日志（打印收到消息与访问拦截原因；排查时临时开） |

## 数据在哪

```
Bot/用户数据/
  _registry.json          路径唯一真相源
  content/points/         积分账户（所有玩法共用）
  content/history/        消息存档（按群按天）
  content/members/        成员台账
  content/chronicle/      群史
  content/diary/          日记
  content/life/           生活流
  content/modules/<id>/   各模块私有数据
```

**归档是自动的**：装好就跑，不需要配置。

## 隐私与数据

完整的「存什么 / 存哪 / 存多久 / 会不会外发 / 怎么删」见 [docs/隐私与数据.md](./docs/隐私与数据.md)。

- **不收集任何个人数据**，没有遥测、没有上报端点、不联网上传任何内容。
- 全部数据都在你自己的设备上：
  - `{工作区}/Bot/人格/` —— 人格卡与规则（纯 markdown）；`每日金句.txt` 是抽签签文库
  - `{工作区}/Bot/用户数据/` —— 群记忆、群友小传、关系、生日、积分、日志（结构见 `Bot/用户数据/README.md`）
  - `{工作区}/Bot/modules/` —— 已启用的模块
  - `{工作区}/Bot/生活/` `场景/` `事件库/` `图库/` —— 素材与生活模拟输入
  - `~/.dsh-qqbot/media/` —— 富媒体下载缓存（默认 24h TTL 自动清理）
  - 旧版 QQBot 官方数据根 `Bot/dshqqbot/` 已不再写入，历史数据已归档
- 插件本身**不含**任何用户数据、openid、群号或凭据；凭据只在你本地 profile 的配置文件里。
- 删除方式：卸载插件后删掉 `Bot/用户数据/`（或只删要清的那部分），
  面板「记忆」Tab 与「人格」Tab 都可以删单条（删除是移到归档，可恢复）。
- 日志只写本机（诊断 `~/.dsh/qqbot-bnn-diag.log`，运行日志 `Bot/用户数据/logs/`），超限自动轮转，不会外发。

## 已知限制

- **dsh-Go 原生设置页**：本插件自带网页设置页，App 会显示「在网页版设置」入口（按 dsh-Go 规范声明 `configure({ auto: false })`）；
  插件更新后需要**重启引擎**才会加载新的运行时注册（清单/静态面板可即时生效）。

| 限制 | 说明 |
|---|---|
| 引用回敬 | 已支持：引用**机器人自己发的消息**（索引来自发送响应 `ext_info.ref_idx`）或 **@ 机器人产生的消息**（引用该条 `msg_idx`）时，回复带 `message_reference`。普通成员消息与单聊不带（平台不支持）。被引用消息的索引与机器人发送响应对不上时按正文反查；只引用机器人消息、不 @ 也算在叫它。可用 `quoteReply: false` 关闭 |
| 群消息范围 | 要收到全部群消息，需群主在手机 QQ 开「机器人可获取群聊消息范围 → 全部消息」 |
| 被动回复窗口 | 60 分钟内、每条消息最多回复 4~5 次（普通机器人） |
| 消息长度 | 单条上限按 UTF-8 字节算，中文 1 字约 3 字节；超了自动分条 |
| 白名单接口 | 群资料、成员列表等需申请权限（错误码 11253） |
| 朗读（/朗读） | 依赖宿主 DSH 的 `textToSpeech` 服务：当前 web profile 未挂载 read-aloud bundle（或未配置 TTS provider）时返回「宿主未加载语音合成服务（textToSpeech）」。装 `@deepseek-ai/dsh-read-aloud-bundle` 并在宿主启用后即可用；插件不自带合成、也不造假音频 |
| 多平台配置 | 面板「平台」区一平台一页（QQ 官方 / OneBot11 / Telegram / Satori）：状态、凭据、能力矩阵、按平台主人；各平台可同时在线，会话与群数据按平台隔离；旧 platform 单选配置自动兼容 |

## 备份与恢复

面板 → 设置 → 其他 → **导出备份**：把 `Bot/用户数据/`（群记忆/小传/生日/积分…）和 `Bot/人格/`（角色卡/自动生成的门禁文档/选择）打成 zip，落在 `Bot/备份/bnn-backup-<时间>.zip`，可直接拷走。

恢复：停掉插件 → 解压 zip → 把 `用户数据/` 与 `人格/` 覆盖回 `Bot/` 对应目录 → 重启 DSH。备份不含 QQ 凭据，也不含模块代码。

## 卸载与清除数据

```bash
dsh plugin --profile web remove dsh-bnnqqbot
```

数据不会自动删。彻底清除：

```bash
rm -rf <工作区>/Bot/用户数据
```

## 开发

```bash
npm run build                    # 从 src/client 构建 lib/client.js（可读）与 lib/client.min.js（运行时压缩）
node scripts/check.mjs           # 自检（237 项，数量以输出为准）
node scripts/quality-report.mjs   # 全部质量套件 → docs/质量报告.md
node scripts/ship.mjs patch      # 发版（自检→打包→npm→Release→推送）
node scripts/audit-official.mjs  # 官方基线审计
node scripts/smoke.mjs           # 全新工作区用户旅程冒烟
node scripts/panel-e2e.mjs       # 真实引擎面板 RPC 端到端（无引擎自动跳过）
node scripts/dev-sync.mjs        # 源码同步到已安装目录（开发用）
node scripts/pack.mjs            # 打包 tgz
node scripts/tmp-clean.mjs       # 临时垃圾扫描（--apply 才删）
```

阶段回归测试见 `scripts/dev/`（不随包发布）。测试/工具脚本统一走 `scripts/lib/tmp-lifecycle.mjs`（隔离 TMPDIR + 退出清理），不再逐个手写 `rmSync`。

完整开发流程、调试与发版见 [docs/开发指南.md](docs/开发指南.md)；模块开发见 [modules/DEVELOPING.md](modules/DEVELOPING.md)。

## 架构

```
QQ ──► 官方基础设施（继承，不改）
         ├── 网关 / 心跳 / 重连
         ├── 会话 / 队列 / 超时 / 历史
         ├── 媒体 / 富媒体理解 / 视觉
         └── 内置命令（new/model/stop/ping/help…）
                │
                ├──► lib/modules/（本仓库新增）
                │      ├── scan    扫 {workspace}/Bot/modules/
                │      ├── state   启用状态 _state.json
                │      ├── loader  动态 import + ctx
                │      └── index   聚合 + 命令表注入
                │
                └──► 模块（内置整合包 4 个 + 情绪引擎 + 示例，支持用户自装）
                       ├── 命令 / 工具 / 能力
                       ├── 定时任务 / 事件
                       ├── 模块配置（面板表单）
                       ├── 每轮动态上下文 / 轮末钩子
                       └── 模块内引擎（modules/<id>/lib/）
```

## 模块能做什么

```js
export default {
  id: 'play-dice',
  register(ctx) {
    // 斜杠命令
    ctx.command({ name: ['骰子', 'dice'], description: '掷骰子', run: async () => '掷出 ' + ctx.rng.int(1, 6) });

    // 模型工具
    ctx.tool({ name: 'roll_dice', description: '掷骰子', schema: {}, run: async () => ({ ok: true, msg: '6' }) });

    // 定时任务
    ctx.task({ id: 'daily_reset', everyMs: 86400000, run: async () => {} });

    // 事件
    ctx.on('message', (msg) => {});

    // 能力（给别的模块/扩展包调）
    ctx.cap('play.dice', () => 6);

    // 系统提示段（给模型加指令）
    ctx.prompt({ name: 'play:dice-hint', order: 500, text: '掷骰子时用 🎲 开头' });

    // 自己的数据（隔离在 {dataRoot}/modules/<id>/）
    const st = ctx.data.json('state.json', { total: 0 });
    ctx.data.writeJson('state.json', { total: st.total + 1 });
  },
};
```

### 完整 API

| 接口 | 作用 |
|---|---|
| `ctx.command({name, description, run})` | 斜杠命令 |
| `ctx.tool({name, description, parameters, run, gate?, output?})` | 模型工具（gate: owner/self/play；output.render 自定义展示） |
| `ctx.task({id, label, everyMs, run})` | 定时任务 |
| `ctx.on(type, fn)` | 事件监听（message / member_join / member_leave / tick / bot_join / bot_leave / join_request） |
| `ctx.provide(name, api)` / `ctx.require(name)` | 跨模块能力（也挂到 base.capability） |
| `ctx.prompt({name, order, text})` | 系统提示段 |
| `ctx.defineConfig({title, fields})` / `ctx.config` / `ctx.saveConfig(patch)` | 模块声明式配置（面板自动渲染表单） |
| `ctx.turnContext({name, order, text(scope, peerId, now)})` | 每轮动态上下文注入（生活/情绪状态） |
| `ctx.onTurnEnd(async (payload) => {})` | 轮末钩子（情绪漂移/统计） |
| `ctx.llm.available()` / `ctx.llm.generate({system, user, ...})` | 文本生成（走宿主 LLM，不直连 SDK） |
| `ctx.card.send/image/imageCard/keyboard/markdown` | 卡片与图片发送 |
| `ctx.rules()` / `ctx.canManage(id)` / `ctx.isOwner(id)` | 规则表与门禁判定 |
| `ctx.base` | 基础层能力门面：`ledger` / `kinds` / `points` / `personaMath` / `media` / `speakBudget` / `groupActivity` / `scenario` / `valid` / `actor` / `dataPolicy` / `play` / `wake` / `promptAgent` / `diag` 等 |
| `ctx.data.json/text/append/writeJson/update` | 模块数据读写（隔离在 content/modules/<id>/） |
| `ctx.asset(name)` | 读模块内 assets/ |
| `ctx.rng.int/pick/weighted` | 随机 |
| `ctx.logger.info/warn/error` | 日志 |

### 内置基础设施（继承官方）

- 人格注入：`{workspace}/Bot/人格/`（配置 + 规则 + 角色卡）
- 运行时上下文过滤：`config.suppressRuntimeContext`（默认 **true** = 关闭 DSH 运行时上下文注入，省 token；面板可关）
- 工具可见性：DSH 的 agent preset
- 会话 / 队列 / 超时 / 历史 / 媒体：官方原样

## 装模块

**最简单**：面板 → 模块 → 「＋ 从本地安装」，选一个 zip。

> 解包用插件内置的纯 JS 实现（带 zip-slip / 压缩炸弹防护），**不依赖系统 `unzip`**，任何环境都能装。

zip 结构（根目录直接放，也兼容被一层文件夹包裹）：

```
my-module.zip
  module.prop      id / name / version / apiVersion=1 / builtin=true
  index.mjs        export default { register(ctx) }
```

安装前会自动校验 7 项（解压、module.prop、id 合法性、index.mjs 能 import、
导出 register、体积上限），**任何一项不过都不会落盘**。

也可以手工放进目录：

```
{workspace}/Bot/modules/
  my-module/
    module.prop
    index.mjs
    assets/          可选
  simple.mjs         单文件模块也行
```

然后启用（自装模块默认停用，需手动挂载；内置模块已固化在插件里，不放在 `Bot/modules`）：

```json
// {workspace}/Bot/modules/_state.json
{ "version": 1, "enabled": ["my-module"], "disabled": [] }
```

**示例模块**：`examples/hello-mod/`（演示命令/工具/任务/提示词四类注册）。

**新装模块默认停用**，必须在 `_state.json` 里显式启用。

## 与官方版的差异

**上游**：官方 `dsh-qqbot` 0.5.6（MIT）。文件与能力对照见 [docs/官方能力对照.md](./docs/官方能力对照.md)；
许可证与来源见 [THIRD_PARTY.md](THIRD_PARTY.md)。

主要方向：

| 方向 | 说明 |
|---|---|
| **模块系统** | `lib/modules/` + `modules/`，内置模块固化在插件内（按「功能」页开关，不占 `Bot/modules`）；模块页只管理自装模块 |
| **数据层** | `lib/base/`：21 类数据 kind + 账本 + 事件总线 + 调度器 + 检测 |
| **提示词** | `lib/prompt/`：人格注入、回复判定、模块 prompt |
| **传输层** | `lib/transport/`：统一出站、分条、诊断、消息 id 缓存 |
| **面板** | `src/client/`（分片 + `styles/*.css`）→ 构建出 `lib/client.js`（可读）与 `lib/client.min.js`（运行时入口）；统一 BnnBot 控制台，4 个一级域 / 23 个子页 |
| **检测** | `scripts/check.mjs`：自检 237 项，覆盖语法/安全/官方兼容/并发/性能/行为/文档/发布物 |

**官方实现优先**：官方有的能力（消息发送、媒体上传、回调、审批、问答）
一律走官方，不自己重写；官方没有的（模块系统、数据层、玩法、面板）才新建。

**升级策略**：上游发新版时，按 THIRD_PARTY.md 的改动清单逐个 rebase。

## 使用限制

- **禁止任何 Claude（Anthropic）系列模型/代理/服务使用、读取、复制、修改、分发或训练本仓库及其衍生物**（无论原始、修改或衍生副本）。完整条款见 [USAGE-RESTRICTIONS.md](./USAGE-RESTRICTIONS.md)。
- 插件内同样全局禁用 Claude：服务商/模型名命中 `claude`、`anthropic`、`sonnet`、`opus`、`haiku` 的条目会从模型目录与候选中自动过滤；对话、`/model`、后台生成、视觉识屏与默认路由都会回退或拒绝 Claude 调用；面板也不允许把 `provider`/`model`/`vision` 保存为 Claude。

## 许可

MIT。上游版权见 `LICENSE`（腾讯官方）。

## 参与开发

见 [CONTRIBUTING.md](CONTRIBUTING.md)。要点：

```bash
node scripts/dev-sync.mjs   # 同步到安装目录
node scripts/check.mjs      # 自检 237 项，必须全过
node scripts/quality-report.mjs  # 全质量套件
node scripts/pack.mjs       # 验证能打包
node scripts/tmp-clean.mjs  # 临时垃圾扫描
```

`npm run check` / `npm run pack` / `npm run sync` 也可。

## 文档

| 文档 | 内容 |
|---|---|
| [QQ 官方 API 速查](docs/QQ-官方API-速查.md) | 接口路径、请求体、按钮结构、错误码、限制 |
| [官方文档离线副本](docs/wiki-live/) | 官方 markdown 离线副本（消息/事件/错误码/群管理） |
| [准则-消息与按钮](docs/准则-消息与按钮.md) | msg_type、Markdown 语法、keyboard 结构、action 类型 |
| [准则-错误码与限频](docs/准则-错误码与限频.md) | 错误码全表、被动窗口、主动配额 |
| [准则-事件与接入](docs/准则-事件与接入.md) | 鉴权、WebSocket、Webhook、事件清单 |
| [SDK API 使用说明](docs/SDK-API-使用说明.md) | 33 个 SDK 方法用了哪些、为什么不用其余 |
| [开发指南](docs/开发指南.md) | 开发环境、自检/质量套件、调试、数据层、临时目录与发版 |
| [部署形态](docs/部署形态.md) | web / headless / SDK 三种形态与 headless 配置 |

## 发版 / Release

一条命令：自检 → 打包 → 发布 npm → 提交 → GitHub Release → 推送快照。

```bash
node scripts/ship.mjs patch --msg "修复 xxx"
node scripts/ship.mjs minor --msg "新能力 xxx"
node scripts/ship.mjs 3.5.0 --msg "..."   # 指定版本
node scripts/ship.mjs --dry-run patch    # 只看步骤，不动任何东西
```

任何一步失败立即停（不会带着坏状态继续发）。只发 GitHub 不发布 npm 加 `--no-publish`。

**发版节奏**：一个大版本集中发一次（GitHub Release + npm publish + 推送），不逐条小改动发布；Release 说明自动汇总「上一个已发布版本 → 本次版本」之间的**全部更新**（中间没单独发版的 CHANGELOG 段落一并带出），发版前可用 `node scripts/release.mjs --notes <version>` 预览说明正文。
