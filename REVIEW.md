# 交付审查记录 — bnnqqbot

审查时间：2026-12-13
版本：1.0.2
检查方式：`node scripts/check.mjs`（50 项）+ 人工逐项核对
上游基线：`@tencent-connect/dsh-qqbot@0.5.6`（94 个 js 文件）

## 一、许可证与来源

- [x] LICENSE 存在，MIT
- [x] 原版权保留（`Copyright (c) 2026 Tencent Connect`）
- [x] 二改声明（`Portions Copyright (c) 2026 bnnqqbot contributors`）
- [x] THIRD_PARTY.md 记录上游版本、22 个改动文件逐个说明、依赖许可
- [x] 官方 npm 最新即 0.5.6（已核对）

## 二、隐私与个人数据

- [x] 不收集设备标识、通讯录、位置、相册
- [x] 源码无密钥（`appSecret` 硬编码扫描 0 命中）
- [x] 源码无真实 openid（32 位 hex 扫描 0 命中）
- [x] 日志脱敏：openid 截断到 8-12 位
- [x] 测试数据全部伪造

## 三、路径与文件

- [x] 源码无设备绝对路径（共享存储路径、应用私有目录路径，扫描 0 命中）
- [x] 路径穿越有防护（`module-isolate` + `data-isolate` 两项检测）
- [x] 写入限应用自身目录（`{workspace}/Bot/`）
- [x] 临时文件落 `tmp/`，用完即删

## 四、测试与环境隔离

- [x] 测试数据用 `mkdtemp` 临时目录，不碰生产数据
- [x] 无调试开关残留（`console.log` 仅在官方 CLI 绑定流程内，属正常输出）
- [x] 无 mock 数据混入产物
- [x] `package.json` 的 `files` 不含 `docs/`、`scripts/`、`archive/`

## 五、检测覆盖（50 项）

| 类别 | 项数 | 检测项 |
|---|---|---|
| 语法与清单 | 6 | syntax / version / manifest / files / files-field / client-id |
| 安全 | 4 | secrets / paths / module-isolate / rpc-methods |
| 官方兼容 | 5 | upstream / official / official-exports / config-defaults / mw-order |
| 接线完整性 | 7 | send-out / tools-wired / cmd-ctx / base-paths / cfg-used / call-args / author-shape |
| 行为断言 | 6 | smoke / modules-smoke / panel-render / panel-tabs / panel-memory / title-wired |
| 并发与时序 | 3 | flush-race / sched-reentry / module-atomic |
| 数据契约 | 6 | bot-path / jobs-path / roster-shape / buffer-config / points-fs / event-ts |
| 事件与判定 | 3 | event-coverage / reply-gate / interaction-anchor |
| 性能 | 1 | hot-path |
| 探测 | 2 | title-probe / play-button |
| 合规 | 1 | compliance |
| 其他 | 6 | sdk-api / cmd-args / config-used / module-clean / examples / storage |

## 六、架构审查成果（三份报告）

| 报告 | 关键发现 | 严重度 |
|---|---|---|
| [审查-消息发送](docs/审查-消息发送.md) | `unsupport_tips` 必填缺失；type 2 上的 `group_id` 无效 | 低 |
| [审查-事件字段](docs/审查-事件字段.md) | **timestamp 恒为 NaN**（RFC3339 字符串被 Number 化）；**群内审批 100% 失败**（跨 id 空间比对） | **高** |
| [审查-富媒体](docs/审查-富媒体.md) | **`/来张图` 静默失效**（sendImage 传裸字符串）；视频/语音格式越界 | **高** |
| [审查-性能](docs/审查-性能.md) | 热路径 18.8ms/条（配置重复解析 8.4ms + 台账全量写 9.7ms） | **高** |

## 七、性能

| 项 | 之前 | 现在 | 倍数 |
|---|---|---|---|
| 访问控制（每条消息） | 10.88 ms | 0.041 ms | 265× |
| 成员台账（每条消息） | 28.09 ms | 0.54 ms | 52× |

台账去抖写盘的安全网：累积 30 条强制刷、进程退出/SIGTERM/SIGINT 兜底刷、
写失败标记回脏重试。

## 八、已知限制

见 README「已知限制」章节：

1. 不回引用（QQ 平台拿不到被引用消息 id）
2. 群消息范围需群主在手机 QQ 开权限
3. 群聊被动窗口 60 分钟 / 每条最多 5 次（群主或管理员 50 次）
4. 单条消息按 UTF-8 字节计
5. 群成员列表接口内邀接入中，改用消息台账
6. 白名单接口（群资料等）需申请

## 九、待真机验证

| 项 | 怎么验 |
|---|---|
| 按钮点击出结果 | 群里发 `/猜拳`，点「石头」 |
| 回复判定 | 群里闲聊几句，机器人应该不说话 |
| 记忆面板 | 左侧栏「记忆管理」能打开、能点开类别 |
| `/来张图` | 图库放图后发命令，应该真发出图 |
| 5.5MB+ 分片上传 | SDK 上游 `UploadPart.index` 疑与文档冲突，需实测 |

## 十、结论

- **代码**：50 项检测全过，三份架构审查的问题全部修复
- **官方兼容**：文件 / 默认值 / 中间件顺序 / SDK API 四个维度对齐
- **性能**：热路径 18.8ms → <1ms
- **文档**：9 份（README / CHANGELOG / ROADMAP / TASKS / PROGRESS / REVIEW / THIRD_PARTY / PLAN / SDK-API 说明）
- **合规**：MIT + 二改声明 + 第三方清单 + 无密钥无个人信息

**可交付。**

唯一未闭环的是真机验证 —— 需要主人在群里实际操作。
