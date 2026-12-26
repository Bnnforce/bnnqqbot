# 贡献指南

## 项目定位

bnnqqbot 是**以官方 `dsh-qqbot` 为地基的重建项目**，不是从零写的新东西。

> **官方有的走官方，官方没有才自创。**

- 官方基础设施（transport / session / gateway / media / prompt / commands / middleware / model / host / runtime / setup）保留并逐项对齐，
  差异见 [docs/官方能力对照.md](docs/官方能力对照.md) 与 [THIRD_PARTY.md](THIRD_PARTY.md)；
- 面板、模块系统、数据层、人格、规则是原创层；
- 官方 RPC 端点（`dsh-qqbot/bind` 等）不改名；消息发送/媒体上传/回调/审批/问答一律走官方实现或统一出口。

## 环境

Node ≥ 20；Android / Termux 无包管理器、无编译器，只用 JS 与 Node 内置模块。

```bash
node --version
cd <工作区>/repos/dsh-qqbot-bnn
```

完整环境、开发循环、调试与数据层约定见 [docs/开发指南.md](docs/开发指南.md)。

## 开发流程

1. **改代码**：服务端源码在 `lib/`、`modules/`；面板源码在 `src/client/`（含 `styles/*.css`），改完跑 `npm run build` 生成 `lib/client.js` 与运行时入口 `lib/client.min.js`（不要直接改构建产物）。
2. **同步到本机安装目录**：`node scripts/dev-sync.mjs`（`--watch` 持续同步，`--status` 看状态）。
   宿主不热重载插件，同步后**重启 DSH** 才生效；模块改动同时会同步到 `Bot/modules`。
3. **跑自检**（提交前必须全绿）：

```bash
node scripts/check.mjs          # 228 项：皮肤/链路/门禁/文档/安全/性能/发布物
node scripts/e2e-check.mjs      # 端到端链路
node scripts/card-check.mjs     # 卡片链路
node scripts/quality-report.mjs # 全部质量套件一次跑完（18 套件）
node scripts/release-checklist.mjs # 发版前自动取证
```

也可以按需单跑：`npm run stress` / `npm run longrun-audit` / `npm run security` / `npm run media-audit` / `npm run config-behavior` / `npm run prompt-audit` / `npm run package-audit` / `npm run migration-audit` / `npm run deadcode`。

4. **临时目录**：用 `mkdtempSync(join(tmpdir(), 'bnn-...'))` 建测试目录，并在脚本顶部调用
   `markTestProcess()`（`scripts/lib/tmp-lifecycle.mjs`，自动隔离 TMPDIR + 退出清理；不要手写 rmSync 分支）。
   历史残留用 `node scripts/tmp-clean.mjs` 查，`--apply` 才删。
5. **发版**（维护者）：

```bash
node scripts/ship.mjs patch --msg "修复 xxx"   # 版本→质量报告→发布核对→打包→npm→提交→Release→快照
```

## 新增模块

- 内置模块按大类放整合包：`modules/<pack>/engines/<id>/`，在 `modules/<pack>/index.mjs` 的 engines 数组里加一行；
- 模块内用 `ctx.scope(原 id)` 拿子作用域可保留独立数据目录（只对整合包作者需要）；
- 模块 API 见 [modules/DEVELOPING.md](modules/DEVELOPING.md)；
- 模块必须 `builtin=true` 之外还要通过 `module-quality` 自检（清单规范、不得 import 宿主路径、必须用 ctx.base 或 ctx.scope）。

## 数据层改动

- 新增一类数据 → 加在 `lib/base/store.js` 的 `DEFAULT_REGISTRY`，重跑启动（`ensureRegistry()` 会写回 `Bot/用户数据/_registry.json`），
  再到面板「管理 › 路径」确认出现；`node <工作区>/Bot/scripts/check-paths.mjs` 必须 0 错误。
- 不手拼 `content/xxx` 路径；用 `ctx.base.kinds` / `ctx.data` / 注册表。

## 提交要求

- 改行为必须同时改文档/自检，且 `scripts/check.mjs` 全绿；
- 不提交测试数据、真实 AppID/openid、密钥（`repo-hygiene` 与 `package-audit` 会拦）；
- 发布物只含 `lib/modules/配置/README/LICENSE`，开发脚本与文档不进包（`package-clean` 会拦）；
- 提交信息说「改了什么、为什么」，不写「优化」这类空话。
