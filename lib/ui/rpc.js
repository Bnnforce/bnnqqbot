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
  /** 自检：数据与注册表对照 */
  selftest: 'admin.selftest',
  /** 调度器：任务清单 */
  tasksList: 'tasks.list',
  /** 调度器：立刻执行一次 */
  tasksRun: 'tasks.run',
  /** 调度器：改开关 / 改周期 */
  tasksConfigure: 'tasks.configure',
};
