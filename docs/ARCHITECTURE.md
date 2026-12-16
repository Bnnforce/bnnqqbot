# 系统架构总览

> 面向开源 / 上架 / 合作开发。回答"这个系统由什么组成、能力归谁、怎么扩展、哪里有坑"。

## 一、一句话

`dsh-bnnqqbot` 是 DSH 的 QQ 机器人插件。**一个进程、一套数据、三块代码**：

```
gateway（收消息）→ base（基础设施）→ modules（能力）
                                   ↓
                              transport（发消息）
```

## 二、三层职责

### gateway —— 收

| 文件 | 职责 |
|---|---|
`lib/gateway/bootstrap.js` | 建 bot、接管事件、分发到命令/LLM |
`lib/gateway/middleware-setup.js` | `normalizeCommandCtx`：把平台消息拍平成命令上下文 |
`lib/transport/inbound.js` | 入站归一化（@ 判定、replyStyle） |

**关键契约**：命令上下文是**平铺对象**，字段为

```js
{ scope, groupId, peerId, senderId, senderName, text, args, message, replyTarget, state }
```

> 没有 `userId`，没有 `base`。这是踩过坑的（见第七节）。

### base —— 基础设施（这才是"系统内置"）

| 目录 | 能力 |
|---|---|
`base/kinds/` | 数据种类：memory / people / slang / birthday / relations / life / diary / chronicle / memoir / roam |
`base/scenario/` | 场景系统（她在哪、身边有谁），纯函数可复现 |
`base/overlay/` | 人格卡压缩（22KB → 1.2KB 身份提醒） |
`base/llm.js` | **统一 LLM 入口**（`callText` / `resolveRoute`） |
`base/policy.js` | **权限判定**（`isOwner` / `self` / `system`） |
`base/scheduler.js` | 定时任务（`add` / `runNow` / `list`） |
`base/tools/` | 37 个模型可调工具 |
`base/life-sim/` | **生活模拟引擎**：素材→生活设定→每日计划→生活流→注入→心跳→情绪/八维 |
`base/pipeline/` | 内置管道：存档、台账、群史、日记、生活流 |
`prompt/` | 系统提示词装配（规则 / 人格 / 工具指引 / 背景） |

`base/index.js` 暴露的 `api` 是模块的唯一入口 —— **模块不直接读文件、不直接调 LLM、不自己判权限**。

### modules —— 能力（24 个）

| 前缀 | 含义 | 数量 |
|---|---|---|
`mem-` | 记忆：群/人/黑话/生日/关系/唤醒/去年今天/人格 | 8 |
`nar-` | 叙事：群史/日记/生活模拟/回忆录 | 4 |
`play-` | 玩法：签到/抽签/猜拳/掷骰/抽卡/结缘/积分榜/日历 | 8 |
`misc-` | 杂项：主动逛 B 站 / 周报 / 自检 | 3 |
`example-` | 模板 | 1 |

每个模块导出 `default.register(ctx)`，用 `ctx.command/tool/task/prompt/data/on` 注册能力。

## 三、数据流

### 收消息

```
QQ 平台
  → bot 事件
  → middleware-setup：归一化成 commandCtx
  → ① 命令表匹配（27 个命令）
      命中 → 模块 run(ctx)
  → ② 没命中 → 进 agent（LLM）
      人格层 + 规则层 + 工具指引 + 群聊背景
      → 模型决定回 / 不回（[[NOREPLY]]）
  → send-out（分条 + @ 前缀 + 卡片）
```

### 存数据

```
消息 → bus 事件
  → createArchiveOnMessage（存 content/history/）
  → createMemberTouchOnMessage（更新成员台账）

定时任务 →
  chronicle  每天   汇总昨天 → content/chronicle/
  diary      每天   模型写日记 → content/diary/
  life       每6h   按小时统计 → content/life/
  life-stream 每小时 推进生活流 → content/life/ + 计划/情绪
  life-heartbeat 每10分钟 生活事件驱动冒泡 → promptAgent
```

## 四、能力归属速查

| 能力 | 层 | 入口 |
|---|---|---|
| 记忆读取 | base/kinds | 36 个工具 + `mem-*` 命令 |
| 记忆写入 | base/kinds | `write_*` 工具 |
| 人格 | persona/ + overlay/ | `mem-persona` 命令 + `personaCard` |
| 场景 | base/scenario + base/life-sim | 生活模拟（生活设定/计划/生活流） |
| LLM 调用 | base/llm.js | `callText` / `base.generateText` |
| 权限 | base/policy.js | `policy.isOwner` |
| 定时任务 | base/scheduler.js | `ctx.task()` → 自动注册 |
| 生活模拟 | modules/nar-life + base/life-sim | `life-stream` / `life-heartbeat` 任务 + `/生活流` `/生活计划` `/主动` + `read_her_life` `read_life_detail` `fire_proactive` |
| 群管理 | base/tools | `qqbot_*` 工具 |

## 五、扩展一个新模块

```js
// modules/my-thing/index.mjs
export default {
  id: "my-thing",
  name: "某功能",
  version: "1.0.0",
  register(ctx) {
    ctx.command({ name: "某命令", async run(c) {
      const who = String(c.senderId ?? "");        // ← 不是 userId
      if (!ctx.base.policy?.isOwner?.(who)) return "只有主人能用哦。";
      const text = await ctx.base.generateText({ user: "..." });  // ← 统一 LLM 入口
      return text.ok ? text.text : "生成失败：" + text.error;
    }});

    ctx.task({ id: "my-task", everyMs: 3600_000, async run() {
      return { detail: "做了什么" };
    }});
  },
};
```

**三条规矩**：

1. 数据读写走 `ctx.base.kinds` / `ctx.data`，**不自己拼路径造格式**
2. LLM 走 `ctx.base.generateText`，**不自己 require SDK**
3. 权限走 `ctx.base.policy.isOwner`，**不自己解析 ownerIds**

## 六、自检体系

`node scripts/check.mjs` —— **81 项**，全部是行为断言不是字符串存在性检查。

重点几项：

| 项 | 防什么 |
|---|---|
`imports-complete` | 漏 import（踩过 4 次） |
`base-paths` | 模块引用不存在的 base 字段（踩过 1 次） |
`cmd-perm` | 命令上下文字段名错（userId vs senderId） |
`module-tasks` | 模块任务没注册进调度器 |
`llm-wiring` | resolveRoute 传 null / callText 签名不一致 |
`rules-tools` | 人格规则里写了不存在的工具 |
`mention-split` | @ 和正文被分条切开 |

## 七、踩过的坑（新代码必看）

### ① 漏 import（4 次）

`accessFileSig` / `readModuleVersion` / `existsSync` / `readdirSync` 都因为这个。
**`try/catch` 会吞掉 ReferenceError**，函数静默返回空值，看起来"功能不工作"。

**防线**：`imports-complete` 检测。

### ② 字段放错层（1 次）

`config` 放在 `deps.config` 里，模块写 `ctx.base.config` 拿到 `undefined`。

**防线**：`base-paths` 检测。

### ③ 命令上下文用错字段名（1 次）

`userId` 不存在，是 `senderId`；`base` 也不在命令 ctx 上。

**防线**：`cmd-perm` 检测。

### ④ 注册了但没接上（2 次）

模块的 `ctx.task()` 只进了 `sink.tasks`，从来没进 `scheduler` ——
主动发言和积分清理**一次都没跑过**。

**防线**：`module-tasks` 检测。

### ⑤ 函数签名两套（1 次）

`callText(p)` 和 `callText(deps, p)` 并存，后者传的 deps 没有 llm → 恒返回 `NO_LLM` →
**日记/群史/回忆录/小传全部生成不出来**，静静失败很久。

**防线**：`llm-wiring` 检测 + `callText` 统一收口。

## 八、开源 / 上架清单

| 项 | 状态 |
|---|---|
| LICENSE | MIT（已有） |
| THIRD_PARTY.md | 已有 |
| 无真实个人数据 | 待审 |
| 无硬编码 token | 已有 `paths` 检测 |
| 调试开关关闭 | 待审 |
| README 含安装/卸载 | 待补 |

## 九、给合作开发的建议

1. **先读第七节** —— 五类坑都是真实踩过的
2. **改代码后跑 `node scripts/check.mjs`** —— 81 项，几秒出结果
3. **改完 `node scripts/dev-sync.mjs` 再重启** —— 插件 JS 不热重载
4. **新增能力优先做成 module** —— 不要往 base 里塞业务逻辑
5. **base 加字段要同时加 `base-paths` 白名单** —— 否则模块引用会静默失败
