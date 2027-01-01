/**
 * ui/rpc — 面板端点常量（纯常量，客户端 bundle 会内联）
 *
 * 规范：一个插件 RPC 端点 = 一条 connection fetch 路由。
 * 实际 path = `/api/${BNN_RPC_ENDPOINT}`。
 *
 * @module dsh-bnnqqbot/ui/rpc
 */

/** 面板端点（fetch 路由 path = /api/dsh-bnnqqbot/admin） */
export const BNN_RPC_ENDPOINT = 'dsh-bnnqqbot/admin';

/** 面板方法名 */
export const BNN_METHODS = {
  /** 概览：工作区 / 数据根 / 计数 */
  status: 'admin.status',
  /** 数据各类条数 */
  dataSummary: 'data.summary',
  /** 结构化日志查询（4.0：级别/模块/关键词） */
  logsQuery: 'logs.query',
  /** 内置功能开关（4.0） */
  featuresList: 'features.list',
  featuresSet: 'features.set',
  /** 手动重载插件（面板「重载 UI 及插件」按钮；不等配置变更） */
  pluginReload: 'plugin.reload',
  /** 工具开关（4.0） */
  toolsList: 'tools.list',
  toolsSet: 'tools.set',
  /** 共享知识库（4.0：QQ 与面板共用；统计 / 列表 / 添加 / 删除 / 扫描） */
  knowledgeStatus: 'knowledge.status',
  knowledgeAdd: 'knowledge.add',
  knowledgeDelete: 'knowledge.delete',
  knowledgeScan: 'knowledge.scan',
  dataBackup: 'data.backup',
  /** 模块清单 */
  modulesList: 'modules.list',
  /** 模块启停 */
  modulesToggle: 'modules.toggle',
  /** 模块热挂载 */
  modulesMount: 'modules.mount',
  /** 模块热卸载 */
  modulesUnmount: 'modules.unmount',
  /** 模块热重载 */
  modulesReload: 'modules.reload',
  /** 模块安装：解压校验（不落盘，返回预览） */
  modulesInspect: 'modules.inspect',
  /** 模块安装：确认提交 */
  modulesCommit: 'modules.commit',
  /** 模块安装：丢弃会话 */
  modulesDiscard: 'modules.discard',
  /** 模块移除（移到归档） */
  modulesRemove: 'modules.remove',
  /** 模块详情（文件列表 / 体积） */
  modulesDetail: 'modules.detail',
  /** 模块配置：读（字段定义 + 当前值） */
  modulesConfig: 'modules.config',
  /** 模块配置：写（严格校验，落 {dataRoot}/config/modules/<id>.json） */
  modulesConfigSet: 'modules.config.set',
  /** 内容浏览：列某个 kind 下的条目 */
  contentList: 'content.list',
  /** 内容浏览：读某一条 */
  contentRead: 'content.read',
  /** 内容浏览：写一条（保存） */
  contentWrite: 'content.write',
  /** 内容浏览：删一条（移到归档） */
  contentDelete: 'content.delete',
  /** 日志：列文件 */
  logsList: 'logs.list',
  /** 日志：读尾部 */
  logsRead: 'logs.read',
  /** 路径：当前注册表解析结果 */
  pathsList: 'paths.list',
  /** 路径：一致性检查 */
  pathsCheck: 'paths.check',
  /** 路径管理：推导后的目录清单（核心/数据子目录/数据类别 + 存在性） */
  pathsOverview: 'paths.overview',
  /** 路径管理：补全/创建缺失目录（白名单 id） */
  pathsEnsure: 'paths.ensure',
  /** 路径管理：输入路径推导（~ / 相对 / 规范化 / Bot 根 / 存在性） */
  pathsDerive: 'paths.derive',
  /** 自检：数据与注册表对照 */
  selftest: 'admin.selftest',
  /** 调度器：任务清单 */
  tasksList: 'tasks.list',
  /** 调度器：立刻执行一次 */
  tasksRun: 'tasks.run',
  /** 调度器：改开关 / 改周期 */
  tasksConfigure: 'tasks.configure',

  // ── 人格 ──
  // 面板的人格 Tab 全部走这几个方法：列目录 / 读一个文件 / 保存 / 导入 / 切换。
  // 路径一律由后端从 persona-config.json 推导，前端只传「规则/角色卡」+ 文件名，
  // 不允许传绝对路径（防越权读写）。
  /** 人格清单：根目录、配置文件、规则列表、角色卡列表、当前选择 */
  personaList: 'persona.list',
  /** 读一个规则/角色卡文件的正文 */
  personaRead: 'persona.read',
  /** 保存一个规则/角色卡文件（自动备份） */
  personaWrite: 'persona.write',
  /** 导入新人格（单文件 md，或整包 zip：角色卡 + 规则 + 配置） */
  personaImport: 'persona.import',
  /** 切换人格（全局默认 或 指定群） */
  personaSelect: 'persona.select',
  /** 删除人格文件（移到归档，可恢复） */
  personaRemove: 'persona.remove',

  // ── 规则（代码门禁）──
  // 面板「规则」Tab：读当前门禁/参数、保存补丁、同步门禁文档。
  /** 读规则表 + 定义表 + 文档位置 */
  rulesList: 'rules.list',
  /** 保存规则补丁（严格校验；写 config/rules.json + 同步门禁文档） */
  rulesSet: 'rules.set',

  // ── 热重载（dev-only；BNN_DEV_RELOAD=1 才启用）──
  /** L1 业务软重载（模块注册表事务式重建） */
  devReload: 'dev.reload',
  /** L2 适配器热插拔（仅非 QQ 平台） */
  platformSwap: 'platform.swap',
  /** 平台探活：用面板草稿或已存配置试连 OneBot，返回登录信息/版本/状态（只读，不改配置） */
  platformProbe: 'platform.probe',
  /** 本机 OneBot 端口探测（一键接入向导；只扫 127.0.0.1 固定常见端口） */
  platformScan: 'platform.scan',
  /** 模型/成本看板：用量汇总 / 重置 */
  costSummary: 'cost.summary',
  costReset: 'cost.reset',
  /** MCP 扩展：配置读写 / 宿主状态 / 探活 / 重启 */
  mcpList: 'mcp.list',
  mcpSet: 'mcp.set',
  mcpRemove: 'mcp.remove',
  mcpProbe: 'mcp.probe',
  mcpRestart: 'mcp.restart',
  /** 插件市场（本地索引 + 安装/卸载） */
  marketStatus: 'market.status',
  marketRefresh: 'market.refresh',
  marketInstall: 'market.install',
  marketUninstall: 'market.uninstall',
  /** 知识库导入（多格式正文）与重建 */
  knowledgeImport: 'knowledge.import',
  knowledgeReindex: 'knowledge.reindex',
  /** 备份：列出可恢复备份 / 恢复 */
  backupList: 'backup.list',
  backupRestore: 'backup.restore',
  /** 能力接入层总览（宿主服务/配置/扩展/内置能力状态） */
  integrationsStatus: 'integrations.status',
  /** QQ 官方全局自定义菜单：读 / 写 / 推荐 10 项 */
  qqMenuGet: 'qqmenu.get',
  qqMenuSet: 'qqmenu.set',
  qqMenuPreset: 'qqmenu.preset',
};
