# 模块开发规范

模块 = 玩法/记忆/叙事的**内容和策略**。基础层给形状和保证（账本、事件、数据 IO、调度），
模块只管规则。

## 目录结构

```
modules/<id>/
  module.prop        清单（必须）
  index.mjs          入口，默认导出 { id, name, version, register(ctx) }
  assets/            可选，图片等（ctx.asset('x.png') 取路径）
```

`module.prop` 格式（key=value）：

```
id=play-fortune
name=每日抽签
version=1.0.0
description=一句话说明
author=bnn
```

## 模块入口

```js
export default {
  id: 'play-fortune',
  name: '每日抽签',
  version: '1.0.0',
  register(ctx) {
    // 命令 / 工具 / 提示 / 任务 都注册在 register 里
  },
};
```

## ctx API

| 方法 | 用途 |
|---|---|
| `ctx.command({ name, description, run(ctx), hidden? })` | 斜杠命令。`name` 字符串或数组（第一个是主名，其余是别名） |
| `ctx.tool({ name, description, parameters, execute })` | 给模型的工具 |
| `ctx.prompt('一段话')` | 注入提示，告诉模型这个模块存在 |
| `ctx.task({ id, everyMs, run })` | 定时任务 |
| `ctx.data` | 本模块数据命名空间（隔离在 `content/modules/<id>/`） |
| `ctx.base` | 基础层：`base.ledger` 记账、`base.policy` 权限、`base.bus` 事件 |
| `ctx.random` | `ctx.random.int(a,b)` / `ctx.random.pick(list)` |
| `ctx.logger` | 日志 |
| `ctx.asset(name)` | assets 目录里的文件路径 |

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
run(ctx)  // ctx: { scope, groupId, senderId, senderName, text, ... }
// 返回字符串 = 直接作为回复发出
// 返回 undefined/null = 不回复
```

## 积分

**必须走基础层账本**，不要自己存余额：

```js
const r = ctx.base.ledger.pay(userId, amount, 'bucket', reason);
// r: { ok, balance?, error? }
ctx.base.ledger.balance(userId);
```

`bucket` 是每日上限的桶名（如 `checkin` / `dice` / `fortune`）。

## 权限

```js
ctx.base.policy.isOwner(userId)   // 是否主人
ctx.base.policy.canSelf(userId)   // 能否对自己用
```

## 硬性要求

1. **不硬编码路径**：一切走 `ctx.data` / `ctx.base`。
2. **不自己存积分**：走账本。
3. **按群分桶**：状态文件按 `groupId` 分，避免跨群串数据。
4. **失败要有提示**：返回可读的错误文案，不抛裸异常。
5. **自检要过**：`node scripts/check.mjs`（含模块语法与清单检查）。
6. **读改写必须用 `ctx.data.update`**：`json()` + `writeJson()` 不是原子事务，
   两个群同时操作会丢更新（实测 10 并发只剩 1 条）。
6. **参考样板**：`modules/play-checkin/index.mjs` 演示了全部能力。

## 数据归属原则

| 数据 | 放哪 |
|---|---|
| 积分余额 | 基础层账本 `content/points` |
| 玩法记录（次数、抽到什么） | 本模块 `content/modules/<id>/` |
| 群记忆 / 小传 | 基础层 kinds（工具已有，模块调用工具层函数） |
| 消息存档 | 基础层管道（自动） |

---

## 附：官方 API 参考

写模块要用到平台能力（发卡片、按钮、媒体、错误码）时先查：

**[docs/QQ-官方API-速查.md](../docs/QQ-官方API-速查.md)**

里面有接口路径、请求体字段、按钮三种 action 的区别、错误码、平台限制，
都是从 SDK 源码核对过的，不用翻官方 wiki（那个是 SPA，抓不到正文）。
