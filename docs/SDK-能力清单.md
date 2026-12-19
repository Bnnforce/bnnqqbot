# SDK 能力清单（@tencent-connect/qqbot-nodejs 1.1.0）

> 目的：把官方 SDK 的每个公开能力都「有主」——要么用了（写清在哪用），要么明确为什么不用。
> 升级 SDK 时这份清单会被自检 `sdk-coverage` 对着 d.ts 重新核对：新方法没登记会直接红。

## 已使用

| 方法 | 用途 | 位置 |
|---|---|---|
| `start` | 启动网关（WebSocket 长连接） | `lib/gateway/bootstrap.js` |
| `emit` | 插件内部事件（数据层/模块总线） | `lib/base/bus.js` 等 |
| `send` | 统一出站（文本/markdown + keyboard + 引用 + 图片校验） | `lib/transport/send-out.js` |
| `sendMarkdown` | 带键盘卡片的兼容路径（SDK 封装） | `lib/transport/send-out.js` |
| `sendImage` / `sendVideo` / `sendVoice` / `sendFile` | 富媒体发送（扩展名分类） | `lib/media/send-media.js` |
| `uploadMedia` | 媒体上传（经上述发送器间接调用） | SDK 内部 |
| `recallMessage` | 撤回（`qqbot_recall` 工具/命令） | `lib/base/qq-api.js` |
| `apiRequest` | OpenAPI 逃生舱（群信息/成员/禁言/菜单等） | `lib/base/qq-api.js` |
| `acknowledgeInteraction` | 按钮点击回执（0=已处理/3=未匹配） | `lib/gateway/bootstrap.js` |
| `openStream` | 单聊流式输出（群聊平台不支持，自动降级） | `lib/transport/streaming-writer.js` |
| `sendTyping` | 输入中状态（经 SDK `typingIndicator` 中间件） | `lib/gateway/middleware-setup.js` |
| `use` | 装配中间件链 | `lib/gateway/middleware-setup.js` |
| `stop` | 插件卸载/重载时关闭网关 | `lib/gateway/bootstrap.js` |

## 未使用（明确决策）

| 方法 | 不用的原因 |
|---|---|
| `startWebhook` | 需要公网可达的回调地址；本插件面向手机/本机部署，用 WebSocket 长连接 |
| `startCustomTransport` | 自定义传输通道，当前没有接入方 |
| `sendChannelMessage` / `sendDmMessage` | QQ 频道（guild）场景，本插件只做 QQ 群与单聊 |
| `sendWakeup` | c2c 主动唤醒有 30 天窗口与频控约束，滥用会被平台判骚扰；主动能力已走群内主动/面板入口，评估后不接入 |
| `sendText` / `sendTextWithKeyboard` / `sendMedia` | 走统一 `send` 组合参数（msgType + markdown/keyboard + messageReference），避免两套发送口径漂移 |
| `computeSourceSize` | SDK 内部计算源大小，插件不直接调用 |
| `constructor` | 由插件 new QQBot 创建实例（不是能力调用） |
| `getToken` / `getCredentials` | SDK 内部鉴权与凭据读取，插件不直接调用（凭据由 profile 配置注入） |
| `getMiddlewares` | SDK 内部中间件清单，插件不直接调用 |

## 维护规则

- 新增 SDK 能力：先更新本表（用/不用 + 原因），再写代码；
- SDK 升级：跑 `node scripts/check.mjs`，`sdk-coverage` 会核对 d.ts 与本文档是否一致；
- 未使用项如果想启用，先在 `docs/失败路径.md` / 安全审计里补齐对应失败路径与门禁。
