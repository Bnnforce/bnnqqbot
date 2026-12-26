# QQ 官方 API 速查

> **用途**：开发时查接口、参数、限制。不用翻官方 wiki（那是 SPA，抓不到正文）。
>
> **基准**：官方原文见 [docs/wiki-live/](wiki-live/)（376 篇离线副本）；
> 本文档是它的摘要 + 本机实测补充。两者冲突时以官方原文为准。
>
> **技术依据**：`@tencent-connect/qqbot-nodejs` 自带源码 + 本机实测。
> 所有路径、字段都从 SDK 的 `dist/protocol/api/` 里核对过，不是凭记忆写的。
>
> **最后核对**：2026-12-12，SDK 版本见 `package.json` 的 `@tencent-connect/qqbot-nodejs`。

---

## 一、怎么调用

### 1. 优先用 SDK 高层方法

```js
await bot.send({ target, msgType, content, ... })     // 万能：所有 msg_type
await bot.sendText(target, '文字')                     // 纯文本
await bot.sendMarkdown(target, '## md', { keyboard })  // 卡片（唯一能带按钮的）
await bot.sendImage(target, filePath)                  // 图片
await bot.sendFile(target, filePath, opts)             // 文件
```

### 2. 兜底用 `apiRequest`

SDK 没封装的能力走这个（会自己带 token、重试、错误包装）：

```js
await bot.apiRequest({ method: 'GET', path: '/v2/groups/' + gid + '/info' })
```

**不要自己 fetch**：token 管理、重试、msg_seq 都在 SDK 里。

---

## 二、API 路由表

来源：`dist/protocol/api/routes.js`（全部路径都在这里）

### 消息

| 用途 | 方法 | 路径 |
|---|---|---|
| 群消息 | POST | `/v2/groups/{group_openid}/messages` |
| 私聊消息 | POST | `/v2/users/{openid}/messages` |
| C2C 流式分片 | POST | `/v2/users/{openid}/stream_messages` |
| 频道消息 | POST | `/channels/{channel_id}/messages` |
| 频道私信 | POST | `/dms/{guild_id}/messages` |

### 媒体

| 用途 | 方法 | 路径 |
|---|---|---|
| 上传（小文件直传） | POST | `/v2/groups/{gid}/files`、`/v2/users/{openid}/files` |
| 分片上传准备 | POST | `/v2/groups/{gid}/upload_prepare` |
| 分片上传完成 | POST | `/v2/groups/{gid}/upload_part_finish` |

### 其它

| 用途 | 方法 | 路径 |
|---|---|---|
| 获取 WebSocket 网关 | GET | `/gateway` |
| 交互回执 | PUT | `/interactions/{interaction_id}` |

---

## 三、发消息的请求体

来源：`dist/protocol/api/messages.js` 的 `sendRaw`

```jsonc
{
  "msg_type": 0,              // 见下表，不填会自动推断
  "content": "文字内容",       // msg_type=0 时用
  "markdown": { "content": "## md" },   // msg_type=2
  "keyboard": { "content": { "rows": [] } },  // 按钮，配合 markdown
  "ark": { },                 // msg_type=3
  "embed": { },               // msg_type=4
  "media": { "file_info": "" },  // msg_type=7
  "message_reference": { "message_id": "" },  // 引用回复
  "msg_id": "",               // 被动回复锚点（消息 id）
  "event_id": "",             // 被动回复锚点（事件 id）
  "msg_seq": 12345,           // 同一条消息的多次回复要不同 seq，SDK 自动注入
  "is_wakeup": false          // 是否唤醒（主动消息相关）
}
```

### msg_type 对照

| 值 | 类型 | 说明 |
|---|---|---|
| 0 | 文本 | `content` |
| 2 | markdown | `markdown.content` + 可选 `keyboard` |
| 3 | ark | 模板卡片 |
| 4 | embed | 富文本 |
| 7 | 媒体 | `media.file_info` |

### 被动回复的锚点规则（重要）

来源：`routes.js` 的 `resolveReplyIds`

```
msg_id 存在 → 只用 msg_id（event_id 被丢弃）
msg_id 为空 → 用 event_id
都没有     → 主动推送（不占回复额度，但受主动消息配额限制）
```

**`msg_seq`**：同一条被回复消息的多次回复需要不同 `msg_seq`，否则平台去重。SDK 用 `(时间戳 ^ 随机) % 65536` 自动生成。

---

## 四、按钮（keyboard）

### 结构

```jsonc
{
  "content": {
    "rows": [
      {
        "buttons": [
          {
            "id": "唯一标识",
            "render_data": {
              "label": "按钮文字（≤10 字）",
              "visited_label": "点过之后显示的文字",
              "style": 1          // 0=灰(次按钮) 1=蓝(主按钮)
            },
            "action": {
              "type": 1,          // 见下表
              "permission": { "type": 2 },   // 2=所有人可点
              "data": "...",       // 各类型含义不同
              "click_limit": 0     // 0=不限次数，1=只能点一次
            },
            "group_id": "分组标识"
          }
        ]
      }
    ]
  }
}
```

### action.type 三种

| type | 名字 | data 含义 | 点击后发生什么 |
|---|---|---|---|
| 0 | 链接 | URL | 打开网页 |
| 1 | **回调** | 自定义字符串（JSON） | 平台发 `interaction` 给机器人，**客户端不发消息** |
| 2 | 指令 | 命令文本（如 `/签到`） | 客户端**自动发一条这个命令** |

**怎么选**：

- 要"点一下直接出结果" → **type 1**（本次玩法按钮用的就是这个）
- 纯导航（点了等于发命令）→ type 2
- 跳网页 → type 0

### type 1 按钮的完整链路

```
用户点按钮
  → 平台 POST interaction 事件（gateway 推过来）
  → bot.on('interaction', (iCtx, event) => ...)
      event.data.resolved.button_data  ← 就是 action.data
      event.group_openid / event.group_member_openid / event.user_openid
      event.id  ← 交互事件 id
  → 处理业务
  → 必须回执：await bot.acknowledgeInteraction(event.id, 0)   // 0=成功 3=不支持
  → 发结果消息（锚点用**最近一条消息**的 event_id，见下）
```

### ⚠️ 踩过的坑：交互 id 不能当消息锚点

```
实测：用 event.id 作 event_id 发消息
      → API Error: 请求参数event_id无效
```

SDK 会把交互 id 拼成 `INTERACTION_CREATE:xxx`，但**平台不认**这种值。

**正确做法**：按钮点击后用**最近一条普通消息**的 `event_id`（5 分钟内有效），
没有就降级主动推送。

---

## 五、交互回执

```js
await bot.acknowledgeInteraction(interactionId, code)
```

| code | 含义 |
|---|---|
| 0 | 成功 |
| 1 | 失败 |
| 2 | 操作中 |
| 3 | 不支持（按钮失效） |

**必须回执**，否则平台会超时并提示按钮无效。回执有时限（秒级），
业务逻辑要异步跑，别阻塞回执。

---

## 六、平台限制（实测）

### 被动回复窗口

> 来源：官方 **2026-12 版**原文 `autogen/api/v2_groups_group_openid_messages.post.md`
> 与 `v2_users_user_openid_messages.post.md`。

| 场景 | 被动消息有效期 | 每条消息可回复次数 |
|---|---|---|
| 群聊 | **60 分钟** | 5 次（开发者是群主/管理员时 **50 次**） |
| 单聊 | **60 分钟** | 4 次 |

> ⚠ 旧版 GitHub 仓库（bot-docs，停在 2025-04）写的是「群聊 5 分钟」，
> 已被官方改掉，别照抄。

超了 → `40034128`（回复次数上限）。

### 主动消息（仍在，但有配额）

官方 2026-12 版原文（群消息接口页）：

| 维度 | 限制 |
|---|---|
| Bot 维度（发送方） | 企业/个人认证 **60/qpm**；未认证 30/qpm |
| 单关系维度（接收方） | **20/qpm**，每个群 1 天最多接收 **1000 条** |

错误码 `40034100`（主动消息超频控）、`40034105`（无权限）说明这条能力还在。

> 旧文档曾写「2025-04-21 起主动推送不再提供 + 每月 4 条」，新版已更新为上述配额。
> 我们仍应**优先用被动回复**（有 msg_id/event_id 时不占配额），
> 没有锚点才降级主动推送。

### 消息长度

按 **UTF-8 字节**算，不是字符。中文 1 字 ≈ 3 字节。

| 类型 | 上限 |
|---|---|
| 文本 `content` | ~4000 字节（实测 3500 稳） |
| markdown | 同上 |

超了 → `40054007`（消息长度超限）。

**本插件做法**：`lib/transport/send-out.js` 统一按字节分条（默认 3500）。

### 按钮

- `render_data.label` ≤ 10 个字（超了平台截断或报错）
- 每行建议 ≤ 5 个
- 总行数建议 ≤ 5

---

## 七、错误码速查

| 码 | 含义 | 常见原因 |
|---|---|---|
| `40034128` | 回复次数超限 | 同一条消息回太多次；换锚点或等新消息 |
| `40054007` | 消息长度超限 | 按字节算，中文 3 字节/字 |
| `11253` | 无接口权限 | 白名单接口未申请（群资料、成员列表等） |
| `event_id 无效` | 锚点不对 | 用了交互 id 当消息锚点 |
| `40034005` | 被动回复过期 | 超过 5 分钟窗口 |

---

## 八、白名单接口

这些接口**默认没有权限**（错误码 `11253`），要在开放平台申请：

| 接口 | 用途 | 本插件降级方式 |
|---|---|---|
| `/v2/groups/{gid}/info` | 群名、简介、人数 | 拿不到就用「群-xxxxxx」，不影响功能 |
| 群成员列表 | 成员昵称 | 从消息事件里积累台账，不依赖接口 |
| 禁言/撤回 | 管理 | 报错时明确提示需要管理员 |

---

## 九、WebSocket 事件类型

| 事件 | 什么时候来 |
|---|---|
| `GROUP_AT_MESSAGE_CREATE` | 群里 @机器人 |
| `GROUP_MESSAGE_CREATE` | 群里普通消息（需群主开「获取全部消息」） |
| `C2C_MESSAGE_CREATE` | 私聊 |
| `INTERACTION_CREATE` | 按钮点击 |
| `GROUP_ADD_ROBOT` / `GROUP_DEL_ROBOT` | 入群 / 退群 |
| `READY` | 连接就绪 |

群消息范围要在**手机 QQ** 里由群主设置：群设置 → 机器人 → 可获取群聊消息范围 → **全部消息**。

---

## 十、本插件里的对应实现

| 能力 | 文件 |
|---|---|
| 所有出站文本 | `lib/transport/send-out.js`（唯一出口，含分条与字节控制） |
| 卡片与按钮 | `lib/base/play/card.js` |
| 按钮点击处理 | `lib/features/play-channel.js` |
| 消息 id 缓存 | `lib/transport/msgid-cache.js` |
| 回复锚点解析 | `lib/transport/reply-target.js` |
| OpenAPI 封装 | `lib/base/qq-api.js` |
| SDK 方法取舍 | `docs/SDK-API-使用说明.md` |

---

## 附：本机核对方法

文档里的路径都能这样复核：

```bash
SDK=~/.dsh/profiles/web/node_modules/@tencent-connect/qqbot-nodejs
cat $SDK/dist/protocol/api/routes.js        # 所有路径
sed -n '100,160p' $SDK/dist/protocol/api/messages.js   # 请求体与 msg_type
```

改完记得跑 `node scripts/check.mjs`（全量断言，当前 229 项，以输出为准）。
