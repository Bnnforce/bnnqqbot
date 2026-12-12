# TASKS — bnnqqbot

状态：`todo` / `doing` / `blocked` / `done`
更新时间：2026-12-13 00:20

## 阶段 A：架构对齐

- [x] A1 消息发送字段逐项核对（`docs/审查-消息发送.md`）
      修：`unsupport_tips` 必填缺失、type 2 上的 `group_id` 无效、`anchored` 诊断丢失
- [x] A2 事件字段核对（`docs/审查-事件字段.md`）
      修：**timestamp 恒为 NaN**（RFC3339 字符串被 Number 化）、
          **群内审批误用单聊白名单**（c2cMode=allowlist 时 100% 失败）
- [x] A3 富媒体上传审查（`docs/审查-富媒体.md`）
      修：**`/来张图` 静默失效**（sendImage 传裸字符串给 SDK）、
          视频/语音扩展名白名单超出官方支持范围
- [x] A4 差异已修 + 检测（第 45 项 `event-ts`）

## 阶段 B：能力补全

- [x] B1 盘点工具与官方 48 接口的差距
- [x] B2 补群信息工具（`qqbot_group_info` 已有）+ 群内状态 `qqbot_bot_state`
- [x] B3 补用户信息 `qqbot_user_info`
- [x] B4 补 `play_checkin`（旧插件有、我们缺）
- [x] B5 补 `roam`（漫游记录）+ `read_roam`
      —— 磁盘有数据但代码零实现，属"空壳"类
- [x] B6 补 `events`（人生事件）+ `read_events` / `write_event`
      —— 同上
- [x] B7 回复判定 `replyGate`（all/mention/smart + `[[NOREPLY]]` 哨兵）
- [x] B8 事件触发逻辑（`rawEvent` 分流，覆盖 9 类生命周期事件）
- [x] B9 剩余工具缺口（菜单 `qqbot_menu`、加群审批+批量踢人 `qqbot_join`）

## 阶段 C：模块系统 UI

- [x] C1 拆出记忆管理独立面板（main key: bnnqqbot-memory）
- [x] C2 主管理面板（概览/诊断/模块）
- [x] C3 记忆管理面板（数据浏览/健康/日志）

## 阶段 D：收尾

- [x] D1 性能审计与修复（热路径 18.8ms → <1ms）
- [x] D2 更名 bnnqqbot（包名 dsh-bnnqqbot / 插件 id bnnqqbot / 版本 1.0.0）
- [x] D3 整体 UI 设计（卡片化 + 空状态 + 响应式网格）
- [x] D4 上架开源合规检查（REVIEW 重写 + 打包修好 + 51 项检测）

## 已知待验证

- 按钮点击（`iCtx.eventId` 修复后需真机验证）
- 回复判定（`replyGate: smart` 需真机看效果）
- 5.5MB 以上文件分片上传（SDK 上游 UploadPart.index 疑与文档冲突）
- 图片分片上传的 `file_name`（官方写必填，SDK 只在 file_type=4 带）

## 已完成（本轮追加）

- [x] `lib/shared/author.js`：发送者信息统一走 `author`（SDK 已废弃扁平字段）
- [x] `qqbot_menu`：全局自定义菜单（单聊，4 种按钮类型）
- [x] `qqbot_join`：入群申请 / 审批 / 批量踢人
- [x] 更名：`dsh-bnnqqbot` / id `bnnqqbot` / v1.0.0

---

## 收尾（第 16 轮）

- [x] 交付清单（DELIVERY.md）
- [x] 62 项检测全过
- [x] 包可安装验证
- [x] 发布材料就绪

**剩余全部是账号操作**：真机验证 3 项、推 GitHub、发 npm。
技术侧已完成。
