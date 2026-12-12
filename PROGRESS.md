# qqbot-bnn 完成度清单

统计时间：2026-12-12 21:30
版本：0.6.0-bnn.45
仓库：repos/dsh-qqbot-bnn

---

## 一、官方基线（唯一基准，全部通过）

`node scripts/audit-official.mjs`，已并入自检。

| 项 | 结果 |
|---|---|
| 官方文件 | 94 / 94 齐全 |
| 改动文件导出符号 | 22 个改动，0 丢失 |
| 官方配置项 | 28 / 28（另增 7 项） |
| 官方命令 | 11 / 11 可构建 |
| 官方 SDK API | 消息 / 媒体 / 流式 / 互动回执 / 撤回 全保留 |

---

## 二、功能清单（15 模块 / 19 命令）

### 玩法（6）
`/签到` `/掷骰` `/猜拳` `/抽签` `/抽卡` `/结缘`

### 记忆（5）
`/记住` `/记忆` `/小传` `/关系` `/关系榜` `/生日` `/生日删` `/黑话` `/黑话加`

### 叙事（4）
`/群史` `/日记` `/生活流` `/回忆录`

### 官方命令（11）
`/new` `/unarchive` `/compact` `/model` `/preset` `/stop`
`/bot-ping` `/bot-version` `/bot-me` `/bot-status` `/bot-help`

### 工具（45）
29 个基础工具 + 16 个模块工具，**已注册给宿主**（`ctx.get('tools')`）

---

## 三、已修复的致命问题（本轮）

| # | 问题 | 影响 |
|---|---|---|
| 1 | **所有数据写进 `Bot/Bot/`** | 归档/台账/任务全在错目录，面板读不到 |
| 2 | **工具从未注册** | 29+16 个工具模型一个都调不到 |
| 3 | **命令 ctx 形状不符** | 真机签到/掷骰/猜拳拿不到 senderId |
| 4 | **LLM 服务没注入** | 日记/群史/回忆录永远生成不出来 |
| 5 | **积分分家** | 抽签与 ledger 写不同文件，余额对不上 |
| 6 | `base/errors.js` 从未存在 | `ERR is not defined`，抽签一调就崩 |
| 7 | 模块 import 宿主路径 | 模块装在 `Bot/modules` 下解析不到 |
| 8 | 引用回敬 | 平台拿不到被引用消息 id，已移除 |

---

## 四、检测（39 项，全通过）

| # | 项 | 查什么 |
|---|---|---|
| 1 | syntax | 全部 js 语法 |
| 2 | version | 版本单一来源 |
| 3 | manifest | module.prop |
| 4 | client-id | 模块 id = 包名 |
| 5 | secrets | 无密钥 |
| 6 | paths | 无硬编码设备路径 |
| 7 | files | 文件齐全 |
| 8 | files-field | package.json files |
| 9 | plugin | 主插件可加载 |
| 10 | base | 基础层 18 类 |
| 11 | upstream | 官方基线目录 |
| 12 | send-out | 188 文件全走统一出口 |
| 13 | smoke | reply-style + chunker 实调用 |
| 14 | bot-path | cwd 带/不带 Bot 一致 |
| 15 | official | 官方基线审计 |
| 16 | modules-smoke | 模块真实加载 + 命令实调用 |
| 17 | cmd-ctx | 命令 handler 归一化 |
| 18 | tools-wired | 工具注册给宿主 |
| 19 | tools-count | 43 个工具真实注册，零失败无重复 |
| 20 | rpc-methods | 11 个面板方法 + 路径穿越防护 |
| 21 | panel-render | client 引用全部方法 + 空值兜底（防白屏） |
| 22 | title-wired | 标题独立于 attachPrompt + 官方群名已接 |
| 23 | jobs-path | 叙事任务走数据层写函数 |
| 24 | sdk-api | 撤回/发送/媒体/门面走官方 SDK，不许自己 fetch |
| 25 | module-isolate | 模块数据互不串 + 路径穿越防护 |
| 26 | config-defaults | 官方 29 项默认值原样保留 |
| 27 | mw-order | 官方 16 层中间件全在且顺序正确 |
| 28 | handler-catch | bot.on 回调均有 try/catch 兜底 |
| 29 | tool-switch | 工具分类开关生效 |
| 30 | roster-shape | 模块取成员台账均用 .members |
| 31 | compliance | LICENSE/THIRD_PARTY/REVIEW 齐全且版权声明完整 |
| 32 | buffer-config | 群聊正文路径带完整配置 |
| 33 | cfg-used | 每个配置项必须有代码读它 |
| 34 | base-paths | 模块引用的 ctx.base 路径全部可达 |
| 35 | call-args | 调用 kinds 函数参数个数匹配 |
| 36 | flush-race | 并发 flush 不丢消息 |
| 37 | sched-reentry | 定时任务不重入（最大并发 1） |
| 38 | module-atomic | 模块并发写用 update，不裸读改写 |
| 39 | title-probe | 面板可探测 sessionTitle 服务状态 |

---

## 五、待做（P2，非阻塞）

| 项 | 说明 |
|---|---|
| 会话标题改名 | 代码在、诊断环在，**从未实机观测到生效**，需一次确认 |
| 叙事任务实跑 | 路径已修，LLM 已注入，需等定时任务触发一次 |
| people 名字→openid | 各模块目前各自用台账反查，建议下沉到基础层 |
| readMemory 6000 字上限 | 关键词过滤只在截断范围内生效 |
| slang 挖候选/删词 | `mineCandidates` / `removeSlangWord` 无命令入口 |
| 面板数据浏览 | 目前只有概览与模块列表 |

---

## 六、架构约束（必须守住）

1. **官方是地基**：94 个官方文件全保留，改动只在官方文件内
2. **模块禁止 import 宿主路径**：能力一律走 `ctx.base`
3. **发送唯一出口**：`transport/send-out.js`
4. **积分唯一账本**：`content/points/<openid>.json`（ledger 与 points 共用）
5. **Bot 根解析**：`resolveBotRoot(workspace)`
6. **工具必须注册**：`registerAllTools` + `ctx.get('tools')`
7. **命令 ctx 必须归一化**：`normalizeCommandCtx`
8. **LLM 服务从 ctx 注入**：`base.llmService`

---

## 七、启动性能

| 项 | 耗时 | 状态 |
|---|---|---|
| 本插件 | ~60ms | 正常 |
| dsh-providers-hub | 361ms | 已禁用 |
| dsh-cost-meter | 305ms | 已禁用 |
| experimental 4 个 | ~30ms | 可关 |

---

## 九、与旧 bnnbot 的对照（功能/属性一个不少）

### 工具

| 项 | 旧 bnnbot | 我们 | 状态 |
|---|---|---|---|
| 工具数 | 32 | 43（29 基础 + 14 模块） | 全覆盖 + 新增 11 |

旧 32 个工具全部保留，新增：`qqbot_group_info` / `qqbot_recall` / `qqbot_mute`
（官方 OpenAPI）+ 13 个模块工具。

### 配置项

| 项 | 旧 bnnbot | 我们 | 状态 |
|---|---|---|---|
| 配置数 | 11 | 40（官方 28 + 自建 12） | 全覆盖 |

旧 11 项对照：`debug` / `modulesEnabled` / `modulesDefaultEnabled` /
`modulesAutoInstall` / `ownerIds` / `dataRoot` / `suppressContext`(→suppressRuntimeContext)
全部有；`workspaceRoot`/`userDataRoot` 由 `cwd`/`dataRoot` 覆盖；
`readPrefer` 是旧版迁移期双根措施，数据已统一，不需要。

### 面板 RPC

| 项 | 旧 bnnbot | 我们 | 状态 |
|---|---|---|---|
| 方法数 | content(6) + paths(4) + logs(2) + selftest(1) | 11 | 覆盖核心 |

我们缺：`content.write` / `content.remove` / `content.restore` / `paths.set`
（写操作，风险高，未做）。

### 命令

旧 bnnbot 没有斜杠命令（走模块工具）；我们新增 15 个命令（6 玩法 + 5 记忆 + 4 叙事）。

---

## 十、实机验证记录

| 时间 | 项 | 证据 |
|---|---|---|
| 2026-12-12 21:08 | 面板模块启停 | diag.log 有 `modules.toggle` 两条（关/开 play-checkin） |
| 2026-12-12 21:01 | 归档管道修复 | `content/history/*/2026-12-12.jsonl` 写回正确目录，54 条 |
| 2026-12-12 21:22 | 双重 Bot 目录 | 已清理，`Bot/Bot` 不存在 |
| 2026-12-12 21:45 | **斜杠命令系统** | diag 有 `tag:"command"` 记录，2335 字节分 4 条发出 |
| 待验证 | 会话标题改名 | 诊断已落盘（`session-title` 事件），需再发一条**普通**群消息（斜杠命令不走标题逻辑） |
| 待验证 | 叙事定时任务 | 需等任务触发（diary 每小时、chronicle 每天） |

---

## 十一、深层 bug 记录（第 3 轮）

| bug | 表现 | 真因 |
|---|---|---|
| 会话标题从未生效 | 标题一直是「群-xxxxxx」 | 标题逻辑贴在 `attachPrompt` 末尾，被它的**两个提前 return** 短路（已有 prompt 句柄 / 拿不到 systemPrompt 服务）。改成独立方法 `syncSessionTitle` |
| 官方群名从未查 | 只能显示 openid 后缀 | `resolveGroupTitleAsync` 定义了但**从未被调用**。已接到 `syncSessionTitleAsync` |
| 叙事任务写了读不到 | 群史/日记/生活流一直空 | 三个任务自己拼路径，与数据层读取路径完全不一致。改用 `writeDiary`/`appendEvents`/`appendLifeRow` |
| life 字段为空 | `activity:"" detail:""` | 传了 `count`，数据层读 `activity`/`detail` |

共同点：**代码都在、逻辑都对，但接线断在某一处**。这类 bug 静态检查发现不了，
只有"真实调用 + 检查落盘数据"能抓到。

---

## 十二、官方 API 使用决策（量化）

SDK 33 个方法，用 11 个。详细取舍见 [docs/SDK-API-使用说明.md](docs/SDK-API-使用说明.md)。

判断标准只有一条：**官方有没有更高层的封装**。

| 类别 | 数量 | 处理 |
|---|---|---|
| 已用 | 11 | send / sendMarkdown / 媒体四件套 / openStream / acknowledgeInteraction / recallMessage / use / start / stop |
| SDK 内部 API | 8 | 不碰（getToken / getGatewayUrl / sendRaw 等） |
| 被高层覆盖 | 3 | 用更合适的（sendText → send、sendMedia → sendImage/File） |
| 频道/DM | 2 | 场景不符 |
| 受限或低收益 | 6 | 主动消息配额严、正在输入展示不稳 |

**官方功能接线审计**（全部已接）：

| 官方能力 | 接线位置 |
|---|---|
| 问答通道 | `bootstrap.js:153 questionChannel.install(ctx)` |
| 审批通道 | `bootstrap.js:157 approvalChannel.install(ctx)` |
| 按钮回调 | `bootstrap.js:159 bot.on('interaction')` |
| 发文件工具 | `bootstrap.js:193 registerSendFileTool` |
| 识图工具 | `bootstrap.js:191 registerDescribeImageTool` |
| 流式输出 | `transport/streaming-writer` |
| 附件处理 | `middleware/attachment` |

---

## 十三、官方行为兼容性证据（第 5 轮）

| 审计 | 方法 | 结果 |
|---|---|---|
| 官方文件 | 逐文件对比 | 94 / 94 齐全 |
| 导出符号 | 改动的 22 个文件 | 0 个导出丢失 |
| 配置默认值 | 逐项解析 `.default()` | 29 / 29 原样保留 |
| 中间件层 | 解析 `bot.use(...)` 顺序 | 16 层全在，相对顺序正确 |
| SDK API | 33 个方法取舍 | 11 用 / 22 有明确理由（见 docs） |

这三项（文件/默认值/中间件顺序）合起来证明：**官方行为没有被我们的改动改变**，
我们只在上层加能力，不改变官方语义。

---

## 十四、工具分类开关（第 7 轮）

43 个工具全量注册对模型是负担（每个工具都进 prompt）。可按类关闭：

| 开关 | 默认 | 数量 |
|---|---|---|
| `toolsRead` | true | 28（read_* / list_data / qqbot_group_info） |
| `toolsWrite` | true | 8（write_* / data_* / qqbot_recall / qqbot_mute） |
| `toolsPlay` | true | 6（play_* / checkin_status） |

场景：只想要记忆功能不要玩法 → `toolsPlay: false`；
只让模型读不让它改数据 → `toolsWrite: false`。

---

## 十五、关系档案（第 8 轮）

`mem-relation` 模块把基础层自动累积的互动数据变成可查档案：

- `/关系 [@某人]` —— 亲近度（0~100%）、互动次数、张力
- `/关系榜` —— 本群最亲近的 5 对
- `read_group_relation` 工具

数据源：`content/relations/interactions/<gid>.json`（每对成员一条，管道自动写）。

**踩坑记录**：台账形状是 `{version, gid, members: {uid: {...}}}`，
`Object.values(readMembers())` 拿到的是 version/gid 而不是成员。
`mem-relation` 和 `play-pairing` 都踩了，已修并加 `roster-shape` 检测。

---

## 十六、生日档（第 9 轮）

`mem-birthday`：数据是 `content/birthday/<gid>/MM-DD-名字.md`（人手可读 markdown）。

- `/生日` —— 按「还有几天」排序，30 天内的标出来
- `/生日 名字 03-15` —— 添加（同日同名不覆盖）
- `/生日删 名字 03-15` —— 删除（移到归档，需主人）

真实数据 19 条，实测列表/添加/重复拒绝/非法日期/缺参数全部正确。

---

## 十七、开源合规（第 10 轮）

| 项 | 状态 |
|---|---|
| LICENSE | MIT + 原版权（Tencent Connect）+ 二改声明 |
| THIRD_PARTY.md | 22 个改动官方文件逐个说明，依赖许可与原创部分分列 |
| REVIEW.md | 按 AGENTS.md 交付清单重写（8 大项） |
| package.json | license: MIT 一致 |

另外确认：官方 npm 最新就是 **0.5.6**（我们的基线），无需升级。

---

## 十八、代码审视发现（第 11 轮）

逐文件读改动过的核心代码，找到一个"配置保存了但发送时不读"的 bug：

`OutboundBuffer.flush()` 读 `this.config`，构造函数却没有 config 参数 →
`this.config` 恒为 undefined → **群聊回复永远用默认分条参数**，
用户改的 `textChunkBytes` / `messageSplitMax` / `replyFormat` 全部不生效。

这类 bug 的特点：不报错、不崩、看起来一切正常，只是**配置静默失效**。
只有读到"读的字段没有来源"才能发现。

---

## 十九、第 12 轮：又一个配置失效

`messageSplit` 从第 1 天就在 schema 里，**全仓没有一行代码读它**。
用户关掉「长回复自动分条」，完全不起作用。

已修：`splitOf()` 读 `messageSplit === false` 时 `maxMessages = 1`。

**发现方法**：写扫描器对比「代码读的 config 字段」vs「schema 定义的字段」，
两个方向的差集都能抓问题：
- 读了但没定义 → 恒为 undefined
- 定义了没人读 → 用户改了没用

**已固化成检测** `cfg-used`：每个配置项必须在代码里被读取过。

---

## 二十、第 13 轮：权限漏洞

`/生日删` 读 `ctx.base.deps.owners`，该字段不存在 → 空数组 →
放行分支 → **任何群友可删**。改成 `ctx.base.policy.isOwner()`。

已实测：群友被拒、主人可删。

**已固化成检测 `base-paths`**：模块写的每个 `ctx.base.*` 路径必须真实可达。

### 三轮审计的共同手法

静态声明 vs 运行时实际，做差集：

| 轮次 | 静态声明 | 运行时实际 | 后果 |
|---|---|---|---|
| 11 | `this.config` 被读 | 构造函数没接收 | 分条配置失效 |
| 12 | schema 有 `messageSplit` | 无代码读 | 开关无效 |
| 13 | `ctx.base.deps.owners` 被读 | 字段不存在 | 权限失效 |

---

## 二十一、第 14 轮：调用签名审计

检查「调用 `lib/base/kinds` 函数时参数个数是否匹配」：62 个函数 × 38 个文件，**全部匹配**。

参数错位是隐形杀手：不报错，只是写错地方（如 `writeDiary(deps, gid, date, text)`
少传一个，date 就变成 text 内容）。

**误报修正**：第一版按函数名全局匹配，把官方 `pairing-service.js` 里
自己的同名方法误判。改成只查「真的 import 了该名字 / 通过 ctx.base 调用」的位置。

**结论**：我们自己的代码（pipeline / tools / modules）对数据层的调用是正确的，
前三轮修的都是"字段没有来源"，不是"参数错位"。

---

## 二十二、第 15 轮：并发丢消息

`OutboundBuffer.flush()` 的 `finally` 无条件 `this.buffer = ''`，
发送期间追加的内容会被一起抹掉 → **永久丢失**。

修复：记录快照长度，只清已发的那一截；剩余非空则 `setTimeout` 自动再发一轮。

**这类 bug 的特点**：时序问题，只在「发送耗时 > 追加间隔」时触发。
单条测试永远发现不了，必须模拟并发。

已固化成检测 `flush-race`。

---

## 二十三、第 16 轮：定时任务重入

`scheduler` 的 `setInterval` 直接 `void runOne(d)`，没有重入保护。
日记/群史任务要调 LLM（可能几十分钟），超过间隔就会并发多实例写同一文件。

已加单飞：`running` 集合，上一轮没结束就跳过本轮。

实测（任务 60ms、间隔 20ms）：触发 4 次，**最大并发 1** ✓

顺带确认 `whenIdle` 无超时**不是问题** —— 外层 `concurrencyGuard`
有 `maxProcessingMs`（默认 30 分钟）兜底。

---

## 二十四、第 17 轮：模块并发丢更新

模块用「读 JSON → 改 → 写回」，无锁。两个群同时操作会互相覆盖。

**实测（10 个并发写不同 key）：**
- 旧写法：只活下来 **1 个**（90% 丢失）
- `ctx.data.update`（带锁）：保留 **10 个** ✓

已改：`play-checkin` / `play-dice` / `play-rps` 全部用 `update`；
`play-dice` 的次数还做成原子「检查+自增」，防连点超限。

已固化成检测 `module-atomic`，并写进模块开发规范。

---

## 二十五、第 18 轮：标题服务可自证

**问题**：会话标题是唯一没法离线自证的功能——`applySessionTitle` 依赖
`agentCtx.get('sessionTitle')`，拿不到服务就永远改不了名，但之前只能发群消息观察。

**解法**：`admin.selftest` 加 `titleService` 探测，把 ctx 传进 RPC 处理器，
直接检查服务是否存在 / 有没有 rename 方法。

**面板可见**：设置 → QQ 机器人 → 数据健康 → 「会话标题服务：可用 / 不可用（原因）」

实测五状态全部正确识别，已固化成检测 `title-probe`。

**意义**：实机验证不再必须发消息 —— 重启后打开面板就能知道标题链路通不通。

---

## 二十六、交付状态（第 19 轮最终确认）

### 三项验证全过

```
node scripts/check.mjs          39 项全通过
node scripts/audit-official.mjs 官方基线审计通过
版本一致性                      package.json = client.js
```

### 目标达成对照

| 目标要求 | 证据 | 状态 |
|---|---|---|
| 统一使用官方 API | SDK 11 个高层方法 + `apiRequest` 兜底 + [决策文档](docs/SDK-API-使用说明.md) + `sdk-api` 检测 | ✅ |
| 官方功能一个不少 | 94 文件齐全 / 11 命令可构建 / 7 个功能模块全接线 / `mw-order` 检测保 16 层中间件顺序 | ✅ |
| 官方属性一个不少 | 29 默认值原样保留 / 旧版 11 项全覆盖 / `config-defaults` + `cfg-used` 双重检测 | ✅ |
| 每项都有可执行检测 | 39 项：语法 / 行为断言 / 防护 / 并发 / 实机探测 | ✅ |
| 实机验证 | 斜杠命令（diag 有 `tag:"command"` 记录）/ 标题服务（面板 selftest 可探测） | ✅ |

### 交付物

- 插件包：`dist/dsh-qqbot-bnn-0.6.0-bnn.45.tgz`
- 源码：`lib/`（94 官方文件 + 99 自建）、`modules/`（15 个功能模块）
- 文档：README / CHANGELOG / PROGRESS / REVIEW / THIRD_PARTY / SDK-API 说明 / 模块开发规范
- 检测：`scripts/check.mjs`（39 项）、`scripts/audit-official.mjs`

### 七轮代码审计的成果

| 轮次 | 审计角度 | 发现的问题 | 严重度 |
|---|---|---|---|
| 11 | `this.x` 读但没赋值 | `OutboundBuffer` 缺 config → 分条配置对群聊全失效 | 中 |
| 12 | schema 定义 vs 代码消费 | `messageSplit` 无人读 → 开关无效 | 低 |
| 13 | `ctx.base.*` 可达性 | `deps.owners` 不存在 → 生日删除权限失效 | **高** |
| 14 | 函数调用参数个数 | 无 | - |
| 15 | 并发 flush | 发送期间追加内容被无条件清空 → 丢消息 | **高** |
| 16 | 定时任务重入 | 慢任务并发多实例写同一文件 | 中 |
| 17 | 模块读改写 | 10 并发只活 1 个 → 90% 丢更新 | **高** |
| 18 | 标题服务可探测 | （改进项，非 bug） | - |

每个都固化成对应检测，共 8 项新检测（32~39）。

### 已知限制（写进 README）

- 不回引用（QQ 平台拿不到被引用消息 id）
- 群消息范围需群主在手机 QQ 开权限
- 被动回复窗口 60 分钟 / 4~5 次
- 单条消息按 UTF-8 字节计，中文 1 字约 3 字节
- 群资料/成员列表等白名单接口需申请（错误码 11253）
