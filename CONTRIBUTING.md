# 贡献指南

## 项目定位

bnnqqbot 是**以官方 `@tencent-connect/dsh-qqbot` 为地基的重建项目**，不是从零写的新东西。

改动前请先理解这条原则：

> **官方有的走官方，官方没有才自创。**

具体表现：
- 官方 94 个 js 文件全部保留
- 22 个文件有改动，每个都在 [THIRD_PARTY.md](THIRD_PARTY.md) 里说明改了什么、为什么
- 官方提供的 RPC 端点（`dsh-qqbot/bind` 等）不改名
- 消息发送、媒体上传、回调、审批、问答一律走官方实现

## 开发流程

### 1. 环境

无包管理器、无编译器（Android/Termux 环境）：

```bash
# 依赖已随仓库或宿主提供
node --version    # >= 20
```

### 2. 改代码

```bash
# 改完立刻同步到安装目录（1 秒）
node scripts/dev-sync.mjs

# 看同步状态
node scripts/dev-sync.mjs --status

# 边改边同步
node scripts/dev-sync.mjs --watch
```

**注意**：插件 JS 模块不会热重载，必须**完全重启 DSH 进程**才生效。

### 3. 跑自检（必做）

```bash
node scripts/check.mjs
```

**58 项全部通过才算完**。自检覆盖：

| 类别 | 说明 |
|---|---|
| 语法与清单 | 所有 js 语法、版本一致、package.json 字段 |
| 安全 | 无密钥、无设备路径、模块隔离、RPC 方法白名单 |
| 官方兼容 | 官方文件齐全、导出符号完整、配置默认值、中间件顺序 |
| 接线完整性 | 出站统一出口、工具注册、命令上下文、base 路径、配置消费 |
| 行为断言 | 烟雾测试、模块加载、面板渲染、标题、按钮、回复判定 |
| 并发与时序 | 分条压力、定时任务单飞、模块并发写 |
| 数据契约 | Bot 路径、任务路径、台账形状、缓冲区配置、账本文件依赖、时间解析 |
| 事件与判定 | rawEvent 分流、回复判定哨兵、交互锚点 |
| 性能 | 热路径无同步重活 |
| 打包 | 只带运行所需 |

**加功能就要加检测** —— 这是硬要求。

### 4. 官方文档

`docs/wiki-live/` 是从官网抓的 **423 篇官方文档**（2026-12 版）。
查接口、字段、错误码以它为准，**不要凭记忆写 QQ 机器人接口**。

常用入口（文档里的路径）：

```
develop/api-v2/server-inter/message/overview.md      消息收发总则
develop/api-v2/server-inter/message/trans/msg-btn.md 按钮 keyboard
develop/api-v2/openapi/error/error.md                错误码全表
develop/api-v2/autogen/api/*.md                      每个接口一页
```

## 加一个模块

```bash
mkdir modules/my-thing
```

需要两个文件：

**module.prop**（元信息）
```
id=my-thing
name=我的功能
version=1.0.0
description=一句话说明
author=你
```

**index.mjs**（实现）
```js
export default {
  id: 'my-thing',
  name: '我的功能',
  version: '1.0.0',

  register(ctx) {
    // ctx.base  —— 基础层（账本、数据、事件总线、调度器、人格、唤醒）
    // ctx.data  —— 本模块专属数据目录
    // ctx.command(spec) —— 注册斜杠命令
    // ctx.tool(spec)    —— 注册工具（模型可调）
    // ctx.prompt(spec)  —— 注入提示词
    // ctx.task(spec)    —— 注册定时任务
  },
};
```

### 硬性要求

1. **不 import 宿主路径**：模块在 `Bot/modules/`，跟插件不在同一棵树。
   所有能力从 `ctx.base` 拿。
2. **读改写必须用 `ctx.data.update`**：`json()` + `writeJson()` 不是原子事务，
   并发会丢更新（实测 10 并发只剩 1 条）。
3. **数据集隔离**：用 `ctx.data` 或 `ctx.base.kinds`，不要手拼 `Bot/用户数据` 路径。
4. **自检要过**：`node scripts/check.mjs`。
5. **别做空壳**：模块要么真能用，要么不加。

详细说明见 [modules/DEVELOPING.md](modules/DEVELOPING.md)。

## 改官方代码

可以改，但必须：

1. 在 [THIRD_PARTY.md](THIRD_PARTY.md) 里登记：文件、改动内容、原因
2. 保留原有导出符号（`official-exports` 检测会检查）
3. 保留官方默认值（`config-defaults` 检测会检查）
4. 不破坏中间件顺序（`mw-order` 检测会检查）

## 提交

```bash
node scripts/check.mjs        # 必须全过
node scripts/pack.mjs         # 验证能打包

git add -A
git commit -m "简短说明改了什么"
```

CHANGELOG 要记：改了什么、为什么、有什么坑。**只写结论不写流水账。**

## 风格

- 中文注释，说明**为什么**而不是**做了什么**
- 遇到坑把坑写进注释（下一个改这里的人会感谢你）
- 不写"优化""完善"这类空话，写具体动作
- 检测脚本里每条断言都要能解释"为什么检查这个"

## 许可

提交即表示同意以 MIT 许可发布，并保留原作者的版权声明。
