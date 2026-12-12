# 官方 SDK API 使用说明

基准：`@tencent-connect/qqbot-nodejs`（官方 SDK）。

原则：**官方有的一律走官方**。本文逐条说明 33 个方法里哪些用了、哪些没用、为什么。

## 已使用（11）

| 方法 | 用途 | 位置 |
|---|---|---|
| `use` | 中间件挂载 | `gateway/middleware-setup.js` |
| `start` / `stop` | 生命周期 | `gateway/bootstrap.js` |
| `send` | **文本/Markdown 统一发送**（可控制 `msgType` 与 `messageReference`） | `transport/send-out.js` |
| `sendMarkdown` | 带按钮的消息（审批/提问） | `features/approval-channel.js` 等 |
| `sendImage` / `sendVideo` / `sendVoice` / `sendFile` | 富媒体 | `media/send-media.js` |
| `openStream` | 流式输出（仅单聊） | `transport/streaming-writer.js` |
| `acknowledgeInteraction` | 按钮点击回执 | `gateway/bootstrap.js` |
| `recallMessage` | 撤回 | `base/qq-api.js` |

## 未使用（22）及理由

### 内部 API —— 由 SDK 自己调，业务层不该碰

| 方法 | 理由 |
|---|---|
| `getToken` / `getCredentials` | Token 生命周期由 SDK 管理 |
| `getGatewayUrl` | 网关连接由 SDK 管理 |
| `getMiddlewares` | 诊断用，业务不用 |
| `sendRaw` / `sendChannelMessageRaw` / `sendDmMessageRaw` | 裸 Body 发送，已被高层方法覆盖 |
| `sendAndNotify` / `onMessageSent` / `notifyMessageSent` | SDK 内部钩子 |

### 简化封装 —— 我们需要更细控制，不用它是**有意的**

| 方法 | 理由 |
|---|---|
| `sendText` | 只发纯文本、不支持 `messageReference`（引用）与 `msgType` 控制。我们用 `send({ msgType: 0, content })` 覆盖同样能力且更灵活 |
| `sendTextWithKeyboard` | 按钮场景我们用 `sendMarkdown`（官方推荐的卡片形态） |
| `sendMessage` | 通用发送，被 `send` 覆盖 |

### 频道 / DM —— QQ 群聊/私聊不用

| 方法 | 理由 |
|---|---|
| `sendChannelMessage` / `sendDmMessage` | QQ 频道（公会）能力，本插件只做群聊与单聊 |

### 平台特有 —— 限制严格或场景不符

| 方法 | 理由 |
|---|---|
| `sendProactiveMessage` | 主动消息。QQ 对主动消息有严格配额（每用户每月 4 条）且需申请；本插件靠被动回复窗口（60 分钟）覆盖日常场景 |
| `sendWakeup` | C2C 唤醒（30 天窗口内重新拉起会话），与主动消息同属受限能力 |
| `sendTyping` | 「正在输入」状态。QQ 客户端展示不稳定，收益低 |
| `sendInputNotify` | 输入通知，面向互动玩法 |
| `sendC2CStreamMessage` | C2C 流式，被 `openStream` 覆盖 |
| `uploadMedia` / `sendMedia` | 分片上传底层，被 `sendImage`/`sendFile` 覆盖 |

## 结论

11/33 不是覆盖率低，是**其余 22 个都不该在业务层直接调**：
- 8 个是 SDK 内部 API
- 3 个被更合适的高层方法覆盖
- 2 个是 QQ 频道能力（场景不符）
- 6 个是受限或收益低的能力

判断标准只有一条：**这个能力官方有没有更高层的封装**。有就用高层，
没有才退到 `apiRequest`（`base/qq-api.js` 里就是这类：群信息、成员、禁言 —— SDK 没有高层封装）。
