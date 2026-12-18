# 模块开发规范

模块 = 玩法/记忆/叙事的**内容和策略**。基础层给形状和保证（账本、事件、数据 IO、调度、LLM、权限、媒体），
模块只管规则；模块的引擎实现放自己的 `lib/`，不 import 插件 `lib/**`。

## 目录结构

```
modules/<id>/
  module.prop        清单（必须）
  index.mjs          入口，默认导出 { id, name, version, register(ctx) }
  lib/               可选：模块内引擎/工具实现（只依赖 node 内置 + ./caps.mjs）
  assets/            可选，图片等（ctx.asset('x.png') 取路径）
```

`module.prop` 格式（key=value）：

```
id=play-fortune
name=每日抽签
version=1.0.0
apiVersion=1
description=一句话说明
author=Bnnforce
builtin=true
```

## 模块入口

```js
export default {
  id: 'play-fortune',
  name: '每日抽签',
  version: '1.0.0',
  register(ctx) {
    // 命令 / 工具 / 提示 / 任务 / 配置 / 上下文 都在 register 里注册
  },
};
```

## ctx API

| 方法 | 用途 |
|---|---|
| `ctx.command({ name, description, run(ctx), usage?, hidden? })` | 斜杠命令。`name` 字符串或数组（第一个是主名，其余是别名） |
| `ctx.tool({ name, description, parameters, run(args, callCtx), gate?, output? })` | 给模型的工具。`gate: 'owner'|'self'|'play'` 由宿主按**真实调用者**判定（不信任模型传参）；`output.render` 自定义展示；`parameters` 支持 JSON Schema 或简化属性表；也可用 `execute(args, exec)` 自带完整定义 |
| `ctx.prompt({ name, text })` | 注入提示，告诉模型这个模块存在 |
| `ctx.task({ id, label, everyMs, run })` | 定时任务 |
| `ctx.on(type, fn)` | 事件订阅：`message` / `member_join` / `member_leave` / `tick` / `bot_join` / `bot_leave` / `join_request` |
| `ctx.emit(type, payload)` | 发事件到基础层总线 |
| `ctx.cap(name, value)` / `ctx.provide(name, api)` / `ctx.require(name)` | 跨模块能力（同一张表，也挂 `base.capability`） |
| `ctx.defineConfig({ title, fields })` | 声明式配置（字段 `key/type/label/description/default/min/max/options`；面板「模块」Tab 自动渲染表单） |
| `ctx.config` / `ctx.saveConfig(patch)` | 读当前配置 / 严格校验后落盘 `{dataRoot}/config/modules/<id>.json` |
| `ctx.turnContext({ name, order, text(scope, peerId, now) })` | 每轮动态上下文（生活/情绪状态）；每次组 prompt 现算，空串不注入 |
| `ctx.onTurnEnd(async (payload) => {})` | 轮末钩子；payload = `{ scope, targetId, sessionId, herText, userText, latencyMs, proactive, now }` |
| `ctx.llm.available()` / `ctx.llm.generate({ system, user, maxTokens?, source? })` | 文本生成（走宿主 LLM，不直连 SDK） |
| `ctx.card.send(cmdCtx, card)` / `image` / `imageCard` / `keyboard` / `markdown` / `button` / `navButton` | 卡片与图片发送（模块不直接碰 bot） |
| `ctx.rules()` / `ctx.canManage(userId)` / `ctx.isOwner(userId)` | 规则表（门禁与提示词同源）/ 管理准入 / 主人身份事实 |
| `ctx.data` | 本模块数据命名空间（隔离在 `content/modules/<id>/`） |
| `ctx.base` | 基础层能力门面（`kinds` / `ledger` / `points` / `play` / `media` / `personaMath` / `speakBudget` / `groupActivity` / `scenario` / `valid` / `dataPolicy` / `actor` / `registry` / `llm` / `rules` / `promptAgent` / `wake` / `listGroups` / `kindDirOf` / `diag` 等） |
| `ctx.scope(subId)` | **合并包子作用域**：同一套 sink（命令/工具/任务/能力都归父模块），但 `data` / `config` / 日志前缀按 `subId` 解析。整合包用它把原模块收进一个模块目录，旧数据目录（`content/modules/<subId>/`）无需迁移 |
| `ctx.rng` | `ctx.rng.int(a,b)` / `ctx.rng.pick(list)` / `ctx.rng.weighted(...)` |
| `ctx.logger` | 日志 |
| `ctx.asset(name)` | assets 目录里的文件内容 |
| `ctx.owned` | 本模块注册的资源与 disposer（热卸载用） |

### 模块内引擎与 caps

模块有较重的纯逻辑时（生活模拟、漫游、情绪、结缘、抽签…），把它放 `modules/<id>/lib/`，
通过 `caps.mjs` 把对基础层的依赖收口，由 `index.mjs` 在 `register` 时注入：

```js
// lib/caps.mjs
let CAPS = null;
export function setCaps(caps) { CAPS = caps || null; }
const need = (n) => { if (!CAPS) throw new Error('能力未初始化'); return CAPS[n]; };
export const readX = (deps) => need('kinds').x.readX(deps);

// lib/engine.mjs
import { readX } from './caps.mjs';
export function doWork(deps) { return readX(deps); }

// index.mjs
import { setCaps } from './lib/caps.mjs';
import { doWork } from './lib/engine.mjs';
register(ctx) {
  setCaps({ kinds: ctx.base.kinds, personaMath: ctx.base.personaMath, diag: ctx.base.diag });
  ...
}
```

这样引擎文件只依赖 node 内置模块 + `./caps.mjs`，**不 import 插件 lib/**，模块可以整体拷走独立运行。

### ctx.data

```js
ctx.data.json('state.json', fallback)   // 读 JSON
ctx.data.writeJson('state.json', obj)   // 写 JSON（原子，但**不是**读改写的安全方式）
ctx.data.update('state.json', (cur) => next)  // ✅ 带锁的读-改-写，**并发场景必须用这个**
ctx.data.text('x.md', '')               // 读文本
ctx.data.writeText('x.md', s)           // 写文本
ctx.data.append('log.jsonl', line)      // 追加
ctx.data.list('.')                      // 列目录
```

## 命令 run 的契约

```js
run(ctx)  // ctx: { scope, groupId, peerId, senderId, senderName, text, args, message, replyTarget, state, bot, raw }
// 返回字符串 = 直接作为回复发出
// 返回 undefined/null = 不回复
// 返回 { kind: 'noop' } = 已用卡片发过，不再补文本
```

## 工具 run 的契约

```js
ctx.tool({
  name: 'read_x',
  description: '…',
  parameters: { group_id: { type: 'string', required: true, description: '…' } },
  gate: 'owner',            // 可选：owner / self / play
  output: { render: (_a, v) => [{ type: 'text', text: '…' }] },  // 可选：自定义展示
  async run(args, callCtx) {
    // callCtx.caller = 真实调用者（base.getCaller；系统回合 system:true）
    // callCtx.actor  = 门禁帮手：requestedBy(args) / isOwner(id) / canManage(id) / ownerIds() / rules()
    // callCtx.exec   = 宿主执行上下文（exec.deferContext 注入上下文时用）
    return { ok: true };   // 返回值必须是**无损 JSON**（不要带 undefined/函数/Date）
  },
});
```

**身份永远取真实调用者**：不要只信模型传的 `requested_by`；`ctx.tool` 的 `gate` 与
`callCtx.actor.requestedBy()` 都优先用会话记录里的发送者，系统回合直接 fail-closed。

## 配置（声明式）

```js
ctx.defineConfig({
  title: '情绪',
  fields: [
    { key: 'driftEnabled', type: 'boolean', label: '对话驱动漂移', default: true },
    { key: 'sulkEnabled', type: 'boolean', label: '小脾气', default: false },
  ],
});
const cfg = ctx.config;  // 实时读当前值；面板改完下一条命令/工具立即生效
```

字段支持 `string` / `number` / `boolean` / `enum`；非法补丁会被拒绝并返回错误，
不会写坏已有配置。配置落在 `{dataRoot}/config/modules/<id>.json`，卸载模块不清数据。

## 积分

**必须走基础层账本**，不要自己存余额：

```js
const r = await ctx.base.ledger.award({ openid, amount, reason, dailyCap, bucket });
// r: { ok, balance?, delta?, error? }
const r2 = await ctx.base.ledger.pay(openid, amount, 'bucket', 'reason');
ctx.base.ledger.balance(userId);
```

`bucket` 是每日上限的桶名（如 `checkin` / `dice` / `fortune`）。
玩法次数/奖池/每日上限等参数在 `ctx.base.points.loadGameConfig(deps)` 与 `config/game.json`。

## 权限

```js
ctx.isOwner(userId)       // 身份事实（★主人标记/数据归属）
ctx.canManage(userId)     // 管理准入（gates.owner=owner 时仅主人；=anyone 时所有人）
ctx.rules()               // 当前规则表（gates.* / params.*）
```

工具门禁优先用 `gate` 声明，让宿主按真实调用者判定；命令内需要管理门禁时用 `ctx.canManage`。

## 硬性要求

1. **不硬编码路径**：一切走 `ctx.data` / `ctx.base.kinds` / `ctx.base.deps.paths`。
2. **不自己存积分**：走账本。
3. **按群分桶**：状态文件按 `groupId` 分，避免跨群串数据。
4. **失败要有提示**：返回可读的错误文案，不抛裸异常。
5. **自检要过**：`node scripts/check.mjs`（含模块语法、清单、base 路径、工具数检查）；阶段回归在 `scripts/dev/`。
6. **读改写必须用 `ctx.data.update`**：`json()` + `writeJson()` 不是原子事务，
   两个群同时操作会丢更新（实测 10 并发只剩 1 条）。
7. **模块内不 import 插件路径**：`lib/**` 一律经 `ctx.base` 或 caps。
8. **模块内不直连 SDK / 不碰 bot**：LLM 走 `ctx.llm`，发送走 `ctx.card` / `ctx.base.media`。
9. **参考样板**：`modules/play-pack/engines/play-checkin/`（基础）、`modules/nar-pack/engines/nar-life/`（引擎 + caps + 能力 + 上下文）、
   `modules/nar-mood/`（轮末钩子 + 配置）。

## 数据归属原则

| 数据 | 放哪 |
|---|---|
| 积分余额 | 基础层账本 `content/points` |
| 玩法记录（次数、抽到什么） | 本模块 `content/modules/<id>/` |
| 群记忆 / 小传 / 关系 / 生日 / 存档 / 群史 / 日记 / 生活流 / 情绪轴 | 基础层 kinds（`content/*`） |
| 消息存档 / 成员台账 | 基础层管道（自动） |
| 模块配置 | `config/modules/<id>.json` |

---

## 附：官方 API 参考

写模块要用到平台能力（发卡片、按钮、媒体、错误码）时先查：

**[docs/QQ-官方API-速查.md](../docs/QQ-官方API-速查.md)**

里面有接口路径、请求体字段、按钮三种 action 的区别、错误码、平台限制，
都是从 SDK 源码核对过的，不用翻官方 wiki（那个是 SPA，抓不到正文）。
