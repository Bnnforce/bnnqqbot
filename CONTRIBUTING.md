# 贡献指南

## 项目定位

bnnqqbot 是**以官方 `@tencent-connect/dsh-qqbot` 为地基的重建项目**，不是从零写的新东西。

> **官方有的走官方，官方没有才自创。**

- 官方基础设施（transport / session / gateway / media / prompt / commands / middleware / model / host / runtime / setup）保留并逐项对齐，
  差异见 [docs/官方能力对照.md](docs/官方能力对照.md) 与 [THIRD_PARTY.md](THIRD_PARTY.md)；
- 面板、模块系统、数据层、人格、规则是原创层；
- 官方 RPC 端点（`dsh-qqbot/bind` 等）不改名；消息发送/媒体上传/回调/审批/问答一律走官方实现或统一出口。

## 环境

Android / Termux：无包管理器、无编译器，Node >= 20。

```bash
node --version
```

## 开发流程

1. **改代码**：源码在 `lib/`、`modules/`；面板是单文件 bundle `lib/client.js`（直接改，不要引入新构建链）。
2. **同步到本机安装目录**：`node scripts/dev-sync.mjs`（`--watch` 持续同步，`--status` 看状态）。
3. **跑自检**（提交前必须全绿）：

```bash
node scripts/check.mjs          # 141 项：皮肤/链路/门禁/文档/安全/性能/发布物
node scripts/e2e-check.mjs      # 端到端链路
node scripts/card-check.mjs     # 卡片链路
npm run stress                  # 长跑状态有界
npm run longrun-audit           # 热挂载/会话回收/缓存上限
npm run security                # 安全审计（输入/zip/SSRF/注入）
npm run media-audit             # 媒体/附件链路
npm run config-behavior         # 配置端到端生效
npm run prompt-audit            # 提示词体积预算
npm run package-audit           # 发布物干净度
```

4. **发版**（维护者）：

```bash
node scripts/ship.mjs patch --msg "修复 xxx"   # 自检→打包→npm→提交→Release→推送快照
```

## 新增模块

- 内置模块按大类放整合包：`modules/<pack>/engines/<id>/`，在 `modules/<pack>/index.mjs` 的 engines 数组里加一行；
- 模块内用 `ctx.scope(原 id)` 拿子作用域可保留独立数据目录（只对整合包作者需要）；
- 模块 API 见 [modules/DEVELOPING.md](modules/DEVELOPING.md)；
- 模块必须 `builtin=true` 之外还要通过 `module-quality` 自检（清单规范、不得 import 宿主路径、必须用 ctx.base 或 ctx.scope）。

## 提交要求

- 改行为必须同时改文档/自检，且 `scripts/check.mjs` 全绿；
- 不提交测试数据、真实 AppID/openid、密钥（`repo-hygiene` 会拦）；
- 发布物只含 `lib/modules/配置/README/LICENSE`，开发脚本与文档不进包（`package-clean` 会拦）；
- 提交信息说「改了什么、为什么」，不写「优化」这类空话。
