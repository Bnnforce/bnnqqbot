# 模块开发

模块放在 `Bot/modules/`，两种形态都支持：

```
Bot/modules/
  play-checkin/            目录模块
    module.prop            id / name / version / apiVersion=1
    index.mjs              export default { id, name, version, register(ctx) }
    assets/                可选
  simple.mjs               单文件模块
```

`apiVersion` 目前为 `1`。改了不兼容的约定就抬版本，旧模块会被跳过并给出原因。

## 数据归属

**所有数据都由数据层统一管理**，模块不要自己找目录：

| 数据 | 位置 | 模块怎么用 |
|---|---|---|
| 积分余额 | `Bot/用户数据/content/points/` | `ctx.base.ledger` |
| 群记忆 / 小传 / 关系 | `Bot/用户数据/content/*` | `ctx.base.data.kinds.*` |
| **模块自己的数据** | `Bot/用户数据/content/modules/<id>/` | `ctx.data` |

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
| `ctx.tool({name, description, parameters, run})` | 注册模型工具 |
| `ctx.task({id, label, everyMs, run})` | 注册定时任务 |
| `ctx.on(type, fn)` | 订阅事件：`message` / `member_join` / `member_leave` / `tick` |
| `ctx.cap(name, value)` | 暴露一个能力给其他模块 |
| `ctx.prompt({name, text})` | 注入提示段 |
| `ctx.data` | 模块数据（见上） |
| `ctx.base` | 基础层：`ledger` / `bus` / `scheduler` / `llm` / `policy` / `data` / `replyStyle` / `sessionTitle` |

## 样板

[`play-checkin/`](./play-checkin) 演示了命令 + 工具 + 提示段 + 任务 + 数据 + 账本，可直接复制改名。

## 安全边界

模块是**普通 JS**，没有沙箱。防护靠三条：

1. 只有手工放进 `Bot/modules/` 的模块才会被扫描
2. 模块默认不启用，要在面板或 `_state.json` 里显式开启
3. 单个模块加载失败只跳过它自己，不影响其他模块和主插件

**不要装来路不明的模块。**
