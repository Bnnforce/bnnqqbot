# 阶段回归测试（dev 资产）

按阶段验证 v3.0 的权限链路、规则、模块系统与框架化行为；全部在临时目录运行，不触碰生产 `Bot/`。
**不进发布包**（`package.json` 的 `files` 不含 `scripts/`）。

```bash
cd scripts/dev
node stage2-test.mjs            # 阶段2 管理工具+门禁 40/40
node stage3-test.mjs            # 阶段3 主人识别 36/36
node stage3-config-test.mjs     # 阶段3 配置端点 8/8
node stage3-client-test.mjs     # 面板冒烟 3/3
node stage4-test.mjs            # 阶段4 规则/门禁 62/62
node stage4-ui-test.mjs         # 阶段4 规则 UI/RPC 17/17
node stage4-cmdgate.mjs         # 阶段4 斜杠命令门禁 5/5
node stage4-owner-gate.mjs      # 阶段4 管理门禁 6/6
node stage5-config-test.mjs     # 阶段5 模块配置 22/22
node stage5-api-test.mjs        # 阶段5 模块 API 19/19
```

主自检：`node scripts/check.mjs`（186 个断言块，含 `stage5-migration`）；脚本内使用 `mkdtempSync` 时必须先 `markTestProcess()`（`scripts/lib/tmp-lifecycle.mjs`，隔离 TMPDIR + 退出清理）。

日常改代码以仓库根 `scripts/check.mjs` / `scripts/quality-report.mjs` 为主；本目录是阶段回归，`stage3-client-test.mjs` 已并入 `client-scope`/`client-render` 自检。
