# 第三方来源与许可证

## 上游基线

| 项目 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| [@tencent-connect/dsh-qqbot](https://www.npmjs.com/package/@tencent-connect/dsh-qqbot) | 0.5.6 | MIT | QQ 通道基础设施（transport / session / gateway / media / prompt / commands / features / middleware / model / host / runtime / setup） |

本仓库是该项目的**二改分支**：官方 94 个 js 文件全部保留，改动只发生在下列 22 个文件内，其余原样未动。

## 改动的官方文件（22 个）

| 文件 | 改动内容 |
|---|---|
| `index.js` | 接入模块系统、工具注册、面板端点、内置管道启动 |
| `client.js` | 本地化 + 追加 Bnn 扩展区（数据浏览 / 模块启停 / 诊断） |
| `config.js` | 新增配置项（文本分条、回复格式、模块/工具开关、ownerIds、dataRoot 等） |
| `gateway/bootstrap.js` | 启动重试 + 交互回调兜底 + ready 日志 |
| `gateway/middleware-setup.js` | 合并模块命令 + 命令 ctx 归一化 + 收信诊断 + 事件投递 |
| `session/session-manager.js` | 人格注入、会话标题同步、官方群名异步查询 |
| `prompt/install.js` | 注册模块提示段 |
| `transport/inbound.js` | 组装失败 fail-soft、全链路诊断 |
| `transport/outbound.js` | 走统一发送出口 |
| `transport/outbound-buffer.js` | 同上（群聊正文实际走这条） |
| `transport/chunker.js` | 重写分条策略（按句切、字节口径） |
| `transport/deliverables.js` | 走统一发送出口 |
| `transport/reply-target.js` | 保留 @ 回敬参数 |
| `shared/send-helper.js` | 命令回复走统一出口 |
| `shared/utils.js` | 修复 profile 探测的包名硬编码、Bot 根解析 |
| `setup/persist.js` | 修复 ENTRY_ID 硬编码 + profile 写入守卫 |
| `runtime/config-routes.js` | 配置写入诊断 |
| `host/adapter.js` | 宿主能力探测的 null 保护 |
| `commands/help.js` `misc.js` `model.js` `preset.js` | 分条口径改为字节 |

## 运行时依赖

| 包 | 许可证 | 用途 |
|---|---|---|
| `@tencent-connect/qqbot-nodejs` | MIT | QQ 开放平台 SDK（上游的依赖） |
| `@deepseek-ai/dsh-tools` `@deepseek-ai/dsh-client-ui-primitives` 等 | MIT | DSH 宿主契约 |
| `js-yaml` | MIT | 配置读写 |
| `qrcode` / `qrcode-terminal` | MIT | 扫码绑定 |

## 原创部分（MIT）

| 目录 | 内容 |
|---|---|
| `lib/base/` | 数据层、事件总线、调度器、账本、工具（29 个）、人格源、官方 API 门面、管道 |
| `lib/data/` | 数据层门面与模块数据隔离 |
| `lib/modules/` | 模块系统（扫描 / 状态 / 加载 / 权限） |
| `lib/persona/` | 人格数据源 |
| `lib/ui/` | 面板 RPC 与业务实现 |
| `lib/transport/send-out.js` `diag.js` | 统一发送出口、诊断落盘 |
| `modules/` | 15 个功能模块（玩法 / 记忆 / 叙事） |
| `scripts/` | 自检（30 项）、官方基线审计、打包、开发同步 |

## 许可证全文

见 [LICENSE](./LICENSE)。原版权声明（Tencent Connect）保留，本仓库改动部分同样以 MIT 发布。

## 文档副本

`docs/wiki/` 是从官方文档仓库复制的内容：

- 来源：https://github.com/tencent-connect/bot-docs
- 内容：376 篇 markdown（消息收发、事件、错误码、群管理、各语言 SDK）
- 只复制 `.md`，未包含图片
- 仅作文档参考，不参与打包（`package.json` 的 `files` 不含 `docs/`）

## 内嵌第三方库

### lunar-javascript（农历历表）

- 版本：1.7.7
- 来源：https://github.com/6tail/lunar-javascript
- 许可：MIT（Copyright (c) 2018 6tail）
- 位置：`lib/vendor/lunar/lunar.cjs`（426KB）+ `LICENSE`
- 用途：`play-calendar` 模块计算农历、干支、节气、宜忌、冲煞
- 为什么内嵌而不是装依赖：本机无包管理器；日历是纯离线计算，一个文件换零网络依赖
- 注意：源文件是 UMD 格式，因 `package.json` 是 `type: module`，
  `.js` 会被当 ESM 而无法 `require`，故改名为 `.cjs`
