/**
 * data — 数据层（独立成层）
 *
 * 职责边界：
 *   · 原子 IO、并发锁、路径解析、注册表 —— 全在这一层
 *   · 基础数据（存档/成员/记忆/关系/积分/生日/情绪/日记/群史/生活流…）
 *   · **模块数据也在这里**：`content/modules/<id>/`，由命名空间隔离
 *
 * 上层（base 的其他能力、模块）只通过本层读写数据，不直接碰文件系统。
 *
 * @module dsh-bnnqqbot/data
 */
import { join } from 'node:path';
import { resolveBotRoot } from '../shared/utils.js';
import { createStore, loadRegistry, DEFAULT_REGISTRY } from '../base/store.js';
import { createModuleData, assertModuleId } from './module-data.js';
import * as kinds from './kinds.js';
import * as registry from '../base/registry.js';
import * as ioRead from '../base/io/read.js';
import * as ioWrite from '../base/io/write.js';

export { DEFAULT_REGISTRY, assertModuleId };
export * as kinds from './kinds.js';
export * as registry from '../base/registry.js';

/**
 * 初始化数据层。
 *
 * @param {{workspace:string}} p
 */
export function createDataLayer({ workspace }) {
  const dataRoot = join(resolveBotRoot(workspace), '用户数据');
  const store = createStore({ dataRoot });
  const registryOf = () => loadRegistry(dataRoot).registry;

  return {
    dataRoot,
    store,
    kinds,
    registry,
    io: { read: ioRead, write: ioWrite },

    /** 当前注册表 */
    registry: undefined,
    registryOf,

    /** 基础数据的绝对目录（kind id） */
    kindDir: (kindId) => store.kindDir(kindId),
    /** 列某类基础数据 */
    listKind: (kindId) => store.list(kindId),

    /**
     * 取某个模块的数据入口（同名多次调用返回等价对象）。
     *
     * @param {string} moduleId
     */
    module: (moduleId) => createModuleData({ dataRoot, moduleId }),

    /** 所有模块数据目录一览（面板用） */
    listModules: () => store.list('modules'),
  };
}
