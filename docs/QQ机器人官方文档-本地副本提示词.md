【QQ 机器人官方文档 · 本地副本】

路径：/storage/emulated/0/DSH/repos/dsh-qqbot-bnn/docs/wiki-live/
规模：423 个 .md，合计约 73.7 万字符（2.6 MB），2026-12-12 从 https://bot.q.qq.com/wiki/ 全量抓取，对应官网 2026-12 版（比 tencent-connect/bot-docs 旧仓库新约 20 个月，别用旧仓库）。

读法：
- 每页开头 frontmatter：url / title / chars / grabbedAt。
- URL 映射：https://bot.q.qq.com/wiki/<path>/x.html → wiki-live/<path>/x.md；目录页 /a/b/ → wiki-live/a/b.md；首页 → index.md。
- 索引：wiki-live/_manifest.json（url、title、chars、file 全量清单，failed=[]，emptyBody 列出 11 个官网无正文的栏目索引页）。
- 需要细节时直接 read 对应 .md，或按关键词 grep；不要凭记忆答 QQ 机器人接口。

抓到的内容：
- 根目录 6 页：index.md（QQ Bot 介绍、核心能力、接入流程）、agent-qqbot.md（Agent 接入：DeepSeek Harness / Workbuddy / OpenClaw / Hermes 等）、business.md（运营规范全文）、bot_FAQ.md（常见问题）、changelog.md（文档更新日志）、newfeature.md。
- develop/api-v2/ 192 页（核心开发文档）：
  · dev-prepare/（启动接入、获取访问凭证、API 调用方式、签名与鉴权、错误与调试、事件订阅）
  · gateway/（WebSocket 网关、错误码）
  · server-inter/（服务端接口 91 页：channel 频道/子频道/成员/身份组/权限/公告/语音/小程序等 71 页；message 消息收发 12 页：群聊、单聊、流式、撤回、富媒体；user、group 等）
  · autogen/api 48 页（每个 HTTP 开放接口一页：HTTP Method/URL/频率限制/路径参数/请求体/响应体/示例代码）
  · autogen/event 22 页（事件：群@机器人、群全量消息、单聊消息、互动事件、加群申请、消息接收开关等）
  · openapi/（用户、成员、错误码表、表情、表态等）
- develop/nodesdk/ 76 页、develop/pythonsdk/ 72 页、develop/gosdk/ 67 页：三套 SDK 的接入指南 + 模块 API 参考 + model 定义。
- newfeature/ 6 页：v.0–v.5 各版本更新说明。
- 11 个栏目索引页官网本身没有正文，只存了标题占位（见 _manifest.json 的 emptyBody）。

用途：写/改 QQ 机器人相关代码、查接口参数与事件字段、查错误码与频率限制时，以此本地副本为唯一事实源。
