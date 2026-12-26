# 第三方来源与许可证

本插件 MIT 开源。运行时依赖全部为 MIT（或与 MIT 兼容）许可。

本仓库是 `@tencent-connect/dsh-qqbot` 的 **二改分支**（modifications to the upstream project）：官方 MIT 版权声明保留，改动部分同样以 MIT 发布。

## 血统与上游

| 项目 | 版本 | 许可证 | 用途 |
|---|---|---|---|
| [@tencent-connect/dsh-qqbot](https://www.npmjs.com/package/@tencent-connect/dsh-qqbot) | 0.5.6 | MIT | **二改基线**：QQ 通道基础设施（transport / session / gateway / media / prompt / commands / features / middleware / model / host / runtime / setup）。本插件在其之上重写了面板与模块系统，并保留其 MIT 版权声明 |
| [@tencent-connect/qqbot-nodejs](https://www.npmjs.com/package/@tencent-connect/qqbot-nodejs) | ^1.1.0 | MIT | QQ 开放平台官方 SDK（网关、消息、OpenAPI、流式、媒体上传） |
| [@tencent-connect/qqbot-connector](https://www.npmjs.com/package/@tencent-connect/qqbot-connector) | ^1.2.0 | MIT | 扫码绑定（二维码连接流程） |
| [js-yaml](https://www.npmjs.com/package/js-yaml) | ^4.1.0 | MIT | 配置读写 |
| [yaml](https://www.npmjs.com/package/yaml) | 2.8.1 | ISC | 配置读写（宿主兼容） |
| lunar-javascript（`lib/vendor/lunar/`，6tail） | vendored | MIT | 农历 / 干支 / 节气（`/日历`）。完整许可证见 `lib/vendor/lunar/LICENSE` |

| [compose-miuix-ui/miuix](https://github.com/compose-miuix-ui/miuix) | 设计参考 | Apache-2.0 | **仅参考 HyperOS 色彩令牌与设置项排版**；本插件没有引入 Kotlin/Compose 运行时，也没有复制其源码；图标为按 Miuix 线性风格重绘 |

宿主契约（DSH 提供的包，运行时由宿主注入，不随本包发布）：`@deepseek-ai/dsh-tools`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-session`、`@deepseek-ai/schemastery`、`@deepseek-ai/dsh-agent-presets` —— 均为 MIT。

## 原创部分（MIT）

| 目录 | 内容 |
|---|---|
| `lib/base/` | 数据层、事件总线、调度器、账本、工具、人格源、官方 API 门面、管道 |
| `lib/data/` | 数据层门面与模块数据隔离 |
| `lib/modules/` | 模块系统（扫描 / 状态 / 加载 / 子作用域 / 权限） |
| `lib/persona/` | 人格数据源与缓存 |
| `lib/rules/` | 门禁表与提示词摘要（单一事实源） |
| `lib/ui/` | 面板 RPC 与业务实现 |
| `lib/transport/send-out.js`、`diag.js` | 统一发送出口、诊断落盘 |
| `modules/` | 内置模块：**记忆合成包 / 叙事整合包 / 玩法整合包 / 杂项整合包**（共 24 个引擎）+ 情绪引擎 `nar-mood` + 示例 `example-ping` |
| `modules/*/engines/*/lib/` | 各引擎实现（群记忆、小传、黑话、生日、关系、事件、唤醒、往日、群史、日记、回忆录、生活模拟、签到/骰子/抽签/抽卡/猜拳/结缘/玩法总览/日历、B站漫游、自检、周报、情绪） |
| `scripts/` | 自检（120+ 项）、官方基线审计、基准、打包、开发同步（不随发布物） |

## 发布物范围（`package.json` files）

`lib`、`modules`、`cordis.patch.yml`、`cordis.yml`、`README.md`、`LICENSE`。
`scripts/`、`docs/`、`tests/`、`dist/`、`archive/` 一律不发布。

## 许可证全文

见 [LICENSE](./LICENSE)。Tencent Connect 的原版权声明保留，本仓库改动部分同样以 MIT 发布。
