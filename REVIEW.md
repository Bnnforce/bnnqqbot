# 交付前审查记录

## 2.4.1（2026-12-16）

- 修复：`life-heartbeat` 先 `runTick()` 再检查冒泡窗，30 分钟短活动块不再漏；`nar-life` 2.0.1。
- 自检新增断言；`node scripts/check.mjs` 109 项全绿。
- 合规项同 2.4.0（无新增依赖/数据/端点）。

## 2.4.0（2026-12-16）

### 功能

- 生活模拟（`lib/life-sim/` + `modules/nar-life` 2.0.0）：素材→生活设定→每日计划→生活流→被动注入→心跳冒泡→情绪/八维。
- 合并原 `misc-proactive` 到 `nar-life`：`/主动`、`fire_proactive` 保留；新增 `/生活计划`、`read_life_detail`。
- 旧件归档 `archive/modules-20261216/`；`lib/base/life` 移除，`base.lifeSim` 门面替代。

### 修复（根因）

- `speak-budget.mjs`：`deps` 未定义 + `trySpeak` 参数错位 → 全局主动预算从未生效/落盘；现统一签名 + 磁盘恢复。
- `loadRegistry` 只合并 kinds → 缺 `moodAxes` 时情绪轴写不进；默认注册表补 `moodAxes`/`lifeSim`。
- 模块升级不清理旧版本已删文件 → `autoInstallBuiltinModules` 现在会清掉旧 `.js/.mjs`。
- 两处跨零点误报测试（新人日限、心跳固定时间戳）→ 改用固定北京时间。

### 合规检查

- [x] LICENSE（MIT）与 README 一致；THIRD_PARTY 未新增第三方代码
- [x] 包体不含测试夹具/用户数据/真实 openid/群号/凭据（夹具全在 `scripts/check.mjs`，不进 `files`）
- [x] 无新增硬编码设备路径；素材全部读 `Bot/`（由用户提供，不在发布包）
- [x] 只走官方 API：`promptAgent` / 发送统一出口；无裸 HTTP
- [x] 冒泡有静默时段/活跃群/聊天中/日限/同群间隔/同事件/全局预算；`/主动` 仅主人
- [x] 注入硬上限 300 字符且 ≤ 人格卡运行时 30%；无内部词泄漏
- [x] 日志只落本机 diag；不写群友输入原文
- [x] `node scripts/check.mjs` 109 项全绿
- [x] `node scripts/pack.mjs` 可产出 tgz（`files` 白名单未变）

### 已知限制

- 没有 LLM 路由时生活设定不生成（不注入），计划走素材计划（仍可运行）。
- 生活流为全局生活→每群一份，不按群区分。
- 冒泡窗由计划 `bubble` 决定，LLM 可能标在忙时（仅数量提示，不强制）。

## 2.1.7（2026-12-15）

### 功能

- 人格 Tab（新）：人格根/规则目录真实路径、角色卡与规则在线读写、单文件与整包 zip 导入、默认/群级人格切换。
- 工具指引按用途重分类（人格/记忆/群管理/玩法/网上/运维/其它），未分类工具会显式标出。
- 人格规则补「权限与门禁」「人格文件」「表达」三节，与插件真实门禁一一对应。

### 修复（本版本内）

见 CHANGELOG 2.1.7：生活流死锁、主动说话配额串台、情绪轴冻结、调度补跑/改周期、resolveBotRoot 幂等。

### 合规检查

- [x] LICENSE（MIT，保留上游腾讯版权声明）与 README 一致
- [x] THIRD_PARTY.md 记录上游与依赖许可证
- [x] 包体不含任何测试代码、测试数据、用户数据、真实 openid/群号/凭据（已解包 grep 验证）
- [x] 包体不含 sourcemap、node_modules、scripts、docs
- [x] 无硬编码设备路径（扫描 tracked 文件：0 处）
- [x] 无远端上报端点；日志只落本机并自动轮转
- [x] README 含安装、使用、配置、数据位置、隐私、已知限制、卸载与清除
- [x] CHANGELOG 有本版本条目
- [x] `node scripts/check.mjs` 全绿（88 项）
- [x] `node scripts/pack.mjs` 从干净状态可产出 tgz

### 待办（不影响上架）

- 仓库里保留了 94 个 `*.d.ts` / `*.map`（开发期产物）。包体已排除 `.map`；
  若要求仓库也绝对干净，可后续统一删除（不影响运行，只是少了类型声明）。
