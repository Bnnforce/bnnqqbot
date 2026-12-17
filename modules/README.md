# 模块开发

模块放在 `Bot/modules/`，两种形态都支持：

```
Bot/modules/
  play-checkin/            目录模块
    module.prop            id / name / version / apiVersion=1 / builtin=true
    index.mjs              export default { id, name, version, register(ctx) }
    lib/                   可选：模块内引擎/工具实现（不 import 插件 lib/）
    assets/                可选
  simple.mjs               单文件模块
```

`apiVersion` 目前为 `1`。改了不兼容的约定就抬版本，旧模块会被跳过并给出原因。

> **模块边界**：模块运行在 `Bot/modules/<id>/`，与插件本体不是同一棵树 ——
> **不能 import 插件 `lib/**`**。所有基础能力从 `ctx.base` / `ctx.*` 取；
> 需要宿主能力（LLM / 卡片 / 文件路径 / 权限）时由 `ctx` 提供，不直连 SDK。

## 数据归属

**所有数据都由数据层统一管理**，模块不要自己找目录：

| 数据 | 位置 | 模块怎么用 |
|---|---|---|
| 积分余额 | `Bot/用户数据/content/points/` | `ctx.base.ledger` / `ctx.base.points` |
| 群记忆 / 小传 / 关系 / 生日 / 存档 | `Bot/用户数据/content/*` | `ctx.base.kinds.*` |
| **模块自己的数据** | `Bot/用户数据/content/modules/<id>/` | `ctx.data` |
| 模块配置 | `Bot/用户数据/config/modules/<id>.json` | `ctx.defineConfig` + `ctx.config` |

`ctx.data` 已做隔离：只能读写本模块目录，绝对路径与 `..` 越界一律拒绝。

```js
ctx.data.json('state.json', {})        // 读
ctx.data.writeJson('state.json', obj)  // 原子写（但读改写要用 update）
ctx.data.update('state.json', (cur) => next)  // ✅ 带锁读改写，并发必用
ctx.data.append('log.jsonl', line)     // 追加一行
ctx.data.list('')                      // 列条目
```

装卸模块不影响数据留存。

## ctx 能力

| 方法 | 作用 |
|---|---|
| `ctx.command({name, description, run})` | 注册聊天命令（`name` 可传数组，含别名） |
| `ctx.tool({name, description, parameters, run, gate?, output?})` | 注册模型工具；`gate: 'owner'|'self'|'play'` 由宿主按真实调用者判定；`output.render` 自定义展示；也可传 `execute(args, exec)` 自带完整定义 |
| `ctx.task({id, label, everyMs, run})` | 注册定时任务 |
| `ctx.on(type, fn)` | 订阅事件：`message` / `member_join` / `member_leave` / `tick` / `bot_join` / `bot_leave` / `join_request` |
| `ctx.cap(name, value)` / `ctx.provide(name, api)` / `ctx.require(name)` | 暴露/取用跨模块能力（同一张表，也挂 `base.capability`） |
| `ctx.prompt({name, text})` | 注入提示段 |
| `ctx.defineConfig({title, fields})` | 声明模块配置（字段：string/number/boolean/enum；面板「模块」Tab 自动渲染表单，改动即时生效） |
| `ctx.config` / `ctx.saveConfig(patch)` | 读当前配置 / 校验后落盘 |
| `ctx.turnContext({name, order, text(scope, peerId, now)})` | 每轮动态上下文（生活/情绪状态；每次组 prompt 现算，空串不注入） |
| `ctx.onTurnEnd(async (payload) => {})` | 轮末钩子（payload：scope/targetId/sessionId/herText/userText/latencyMs/proactive/now） |
| `ctx.llm.available()` / `ctx.llm.generate({system, user, maxTokens?, source?})` | 文本生成（走宿主 LLM，不直连 SDK） |
| `ctx.card.send(cmdCtx, card)` / `image` / `imageCard` / `keyboard` / `markdown` / `button` / `navButton` | 卡片、图片、按钮 |
| `ctx.rules()` / `ctx.canManage(userId)` / `ctx.isOwner(userId)` | 规则表（门禁与提示词同源）/ 管理准入 / 主人身份事实 |
| `ctx.data` | 模块数据（隔离，见上） |
| `ctx.base` | 基础层能力门面（见下） |
| `ctx.logger` / `ctx.rng` / `ctx.asset` / `ctx.dataRoot` / `ctx.workspace` | 日志 / 随机 / 模块资源 / 数据根 / 工作区 |
| `ctx.owned` | 本模块注册的资源与 disposer（热卸载用） |

### ctx.base 常用能力

| 能力 | 说明 |
|---|---|
| `kinds` | 数据层读写：`members` / `memory` / `people` / `history` / `chronicle` / `diary` / `life` / `slang` / `points` / `mood` / `birthday` / `relations` / `taste` / `roam` / `events` |
| `deps` | 数据层 deps（`paths` / `registry` / `config`），kinds 函数都要它 |
| `ledger` | 积分账本：`balance` / `award` / `pay` / `refund`（每日上限桶） |
| `points` | 积分配置与每日玩法：`createStore` / `loadGameConfig` / `fromFortune` / `fromPairing` / `top` 等 |
| `play` | 卡片能力与按钮动作：`sendCard` / `sendImage` / `onAction` / `keyboard` / `markdown` |
| `media` | 发送与上下文注入门面：`sendCardMessage` / `sendOutgoing` / `buildContextMessage` / `pickImage` |
| `personaMath` | 人格纯函数（信号抽取 / 漂移 / 回归 / 关系分） |
| `speakBudget` | 全局主动发言预算（`acquire` / `commit` / `status`） |
| `groupActivity` | 群活跃度（`isGroupActive` / `lastMessageAt`） |
| `scenario` | 场景系统（`list` / `readMeta` / `dir` / `readPlaces` / `readAllPeople`） |
| `valid` / `dataPolicy` / `actor` / `registry` | 参数校验 / 数据写入门禁 / 调用者解析与门禁 / 注册表 |
| `llm` / `llmService` / `generateText` | 统一 LLM 入口（`resolveRoute` / `callText` / `generateText`） |
| `rules` / `isOwner` / `canManage` / `ownerIds` | 规则表与主人判定 |
| `promptAgent` / `wake` / `sendProactive` | 让 agent 生成回复 / 唤醒会话 / 主动发消息 |
| `listGroups` / `roamOf` / `updateRoam` / `kindDirOf` / `onThisDay` | 群列表 / 漫游记录 / kind 目录 / 去年今天（能力门面） |
| `lifeSim` / `mood` / `bilibili` | 模块提供的门面能力（`ctx.provide` 注册；模块未启用时为 null） |
| `diag` / `friendlyError` / `pluginRoot` / `dataRoot` / `workspace` | 诊断 / 可读错误 / 插件根 / 数据根 / 工作区 |

## 事件

```js
ctx.on('message', (payload) => { /* { groupId, peerId, senderId, ts, ... } */ });
ctx.on('member_join', (payload) => {});
```

`ctx.emit('my.event', { ... })` 把自定义事件发到基础层总线（不抛错，返回总线结果）。

## 样板

[`play-checkin/`](./play-checkin) 演示了命令 + 工具 + 提示段 + 任务 + 数据 + 账本；
[`mem-memory/`](./mem-memory) 演示了工具迁移 + 权限门禁；
[`nar-life/`](./nar-life) 演示了模块内引擎（`lib/`）+ caps 注入 + 能力暴露 + turnContext；
[`nar-mood/`](./nar-mood) 演示了轮末钩子 + 声明式配置。

## 安全边界

模块是**普通 JS**，没有沙箱。防护靠三条：

1. 只有手工放进 `Bot/modules/` 的模块才会被扫描
2. 模块默认不启用，要在面板或 `_state.json` 里显式开启
3. 单个模块加载失败只跳过它自己，不影响其他模块和主插件

**不要装来路不明的模块。**
