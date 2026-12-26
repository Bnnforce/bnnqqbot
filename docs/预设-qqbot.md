# qqbot Agent 预设（内置）

> 随 `dsh-bnnqqbot` 包分发：`cordis.preset-qqbot.yml` 声明预设 `qqbot`，`lib/preset.js` 是预设侧的 QQ 特化入口。

## 为什么有它

DSH 0.2.2 起，Web 会话的 agent 由 **preset** 组合（工具集、提示词段、人格），宿主默认有 `standard` / `ptc` / `minimal` / `cordis` 四个预设。
QQ 群聊助手和编码会话不是一类东西：它不需要终端、文件读写、计划模式、子智能体和插件管理，
但需要 QQ 机器人自己的工具（记忆/玩法/群管/B站）和群聊风格的人格与约定。
所以本插件自带一个 **`qqbot`** 预设，并把它设为默认（`config.preset` 默认值 `qqbot`）。

## 预设内容

| 行 | 作用 |
|---|---|
| `persona`（dsh-persona） | QQ 群聊助手人格前缀：短句、自然、不编造群内事实、遵守代码门禁 |
| `agent-instructions` | 工作区 AGENTS.md 指令（如有；上限 32KB，控制每轮固定 token） |
| `time-context` | 时间上下文 |
| `tool-web` | `web_search` / `web_fetch`（QQ 助手需要联网查事实；搜索超时 20s，降低等待） |
| **`bnnqqbot-preset`**（`dsh-bnnqqbot/preset`） | QQ 特化：`tools.restrict` 兜底收窄（当终端/文件/计划/子代理/插件管理来自**宿主全局**时 deny 掉；预设本身已不挂它们）；追加「QQ 会话约定」提示段（order 480） |
| `compaction` 组 | 上下文压缩 + 工具结果裁剪（长对话省钱） |

> 取舍：技能框架（skill-filesystem/tool-skill）与 Office（tool-document）不挂——群聊用不到，但它们的工具 schema/技能目录每轮都占 token、增加延迟。需要时可在独立预设里加回；默认 `qqbot` 保持更轻、更快、更省。

**不挂**：`tool-bash` / `tool-pwsh` / `tool-fs` / `tool-fs-search` / `tool-jobs` / `tool-schedule` / `tool-goal` / `plan-mode` / `tool-subagent` / `plugin-manager`。

QQ 机器人自己的工具（`read_memory`、`play_checkin`、`qqbot_mute`、`bili_watch`…）由主插件在 host 级注册，预设会话自动继承。

## 怎么用

- **默认**：新 QQ 会话直接挂 `qqbot`（`config.preset` 默认值）；面板「管理 › 模型与提示词」里可改。
- **按群/私聊切换**：QQ 里发 `/preset` 查看可用预设，`/preset qqbot` 指定，`/preset reset` 回默认；旧会话保持原预设，发 `/new` 后生效。
- **关掉**：面板把 `preset` 清空 → 用宿主默认 preset；或改成 `standard` 等。

## 与门禁的关系

预设的 persona / QQ 约定段只**陈述**边界；真正的拦截仍由插件代码强制（`gates.owner` / `gates.data` / `gates.play` / `gates.command`，见 [门禁规则](./门禁规则.md)）。
预设里的 `tools.restrict` 只收窄模型可见工具目录，不替代门禁。`tools.restrict` 只能 deny 从宿主继承的全局工具（预设作用域自身的注册不受影响），所以真正的「瘦身」靠预设不挂那些插件；restrict 是给「宿主全局里也挂了这些工具」的部署兜底。

人格身份由插件的人格卡（`qqbot:persona`）注入；预设 persona 前缀保持中立，不写死角色名，换人格时仍然成立。

## 验证

- `node scripts/check.mjs` 的 `qqbot-preset` 断言：预设文件结构、bundle patch、files、默认值、mock 行为（restrict 只 deny 已知名、注册 QQ 段）；
- `dsh --profile web --dump-config` 可见 `preset-qqbot` 行（已实测）；
- 真机：重启引擎后 `/preset` 列表应出现 `QQ 机器人 (qqbot)`。
