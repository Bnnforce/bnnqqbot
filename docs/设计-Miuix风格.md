# 设计：HyperOS / Miuix 界面

> 参考 [compose-miuix-ui/miuix](https://github.com/compose-miuix-ui/miuix)（Apache-2.0）。  
> 只移植 **色彩令牌、排版、组件形态与图标风格**；本插件不引入 Kotlin/Compose 运行时，也没有复制其源码。

## 色彩令牌

| 语义 | 浅色 | 深色 |
|---|---|---|
| primary | `#3482FF` | `#277AF7` |
| page / surface | `#F7F7F7` | `#000000` |
| card / surfaceContainer | `#FFFFFF` | `#242424` |
| card-2 | `#F0F0F0` | `#292929` |
| 主文本 | `#000000` | `#F2F2F2` |
| 次文本 | `rgba(0,0,0,.80)` | `rgba(255,255,255,.80)` |
| 辅助文本 | `rgba(0,0,0,.58)` | `rgba(255,255,255,.50)` |
| 分割线 | `#E0E0E0` | `#393939` |
| 描边 | `#D9D9D9` | `#404040` |
| error | `#E94634` | `#F12522` |

深色由 `body[data-ds-dark-theme]` 触发；令牌定义在 `src/client/styles/miuix.css`。

## 组件形态

- 设置页采用 HyperOS「卡片分组列表」：大标题 → 胶囊搜索 → 无标题圆角卡片分组；每行 17px 标题 + 13px 副标题 + 右侧控件/状态，不配图标、卡片内无分割线。
- 导航为手机系统设置式两级页面：4 个一级域（主页 / 连接 / 模块 / 设置）→ 列表 → 详情；详情页顶栏带返回箭头。
- 模块页：24px 圆角卡片，标题 / 版本 / 作者 / 描述 / 右侧开关，分隔线下「打开 / 卸载」胶囊按钮；顶部安装、搜索、排序图标，右下悬浮安装按钮。
- 时间统一走 `fmtRelativeTime` / `fmtDuration` / `fmtBytes`（刚刚、N 分钟前、N 小时、B/KB/MB/GB），不在界面直接暴露毫秒或原始时间戳。

- 页面大标题 30–32px / 500；分组标题 15px；行标题 16–17px；副标题 12.5–13px。
- 搜索条 54px 高、28px 圆角；卡片 24px 圆角、无描边无阴影；卡片间距 16px。
- 开关：开启 `#277AF7` 蓝轨、关闭灰轨，白色滑块；蓝色只用于选中/强调。
- 保存栏 22px 圆角，按钮 14px 圆角矩形；底部导航 30px 圆角，选中项为浅灰胶囊。
- 浮层/弹窗 24px 圆角、遮罩压暗；主题卡片方形预览，选中 3px 蓝边 + 外环。
- 底部 Dock 与保存栏可收起为一个小胶囊（`src/client/ui-collapse.js`，localStorage 记忆）。

## 图标

- **BnnBot 品牌图标保留**：`QQ_BOT_LOGO_PATH` / `QqBotIcon` / `QqBotSidebarIcon`。
- 其他图标统一走 `src/client/icons.js` 的 `BnnIcon`（24×24、stroke 1.75、圆角端点、无填充）。
- 覆盖底部导航、平台（QQ / OneBot / Telegram / Satori）、模块、绑定页状态、侧栏记忆/引导、配对与命令列表的 DSH 原语图标。
- 文本消息里的 emoji 属于文案，不是界面图标，保留原样。

## 动效

- `miuixPageIn`：切页淡入上移；`miuixCardIn` / `miuixRowIn`：卡片与行错峰进入；`miuixPillIn`：收起胶囊；`miuixPopIn`：弹窗/浮层。
- 按钮按压回弹；`prefers-reduced-motion` 下关闭动画。
- 既有 Toast / Dock / 标题动画保留，和主题层不冲突。

## 实现位置

- `src/client/styles/miuix.css` — 全局主题覆盖与动效
- `src/client/icons.js` — 图标集与 `BnnIcon`
- `src/client/ui-collapse.js` — 底部栏收起状态
- `src/client/config-panel.js` — 保存栏收起/展开
- `src/client/bnn-panel.js` — 顶栏标题、Dock 条件渲染、品牌图标
- `src/client/views.js` / `bind-page.js` / `qq-pairing.js` / `slash-command-list.js` — 图标替换
- 构建：`npm run build`（可读 `lib/client.js` + 压缩 `lib/client.min.js`）；`npm run build:check`。
