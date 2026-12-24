/**
 * mem-pack — 记忆合成包
 *
 * 合并包：原模块整体收进 engines/<原 id>/，注册时用 ctx.scope(原 id) 拿到子作用域。
 * ctx.scope 保证子引擎的数据目录（content/modules/<原 id>）与配置（config/modules/<原 id>.json）
 * 仍按原 id 解析 —— 合并升级不丢已有数据；命令/工具/任务/能力仍进同一个模块 sink。
 *
 * 新增同类能力：把模块目录放进 engines/，在下面 engines 数组里加一行即可。
 *
 * @module mem-pack
 */
import engine0 from './engines/mem-memory/index.mjs';
import engine1 from './engines/mem-people/index.mjs';
import engine2 from './engines/mem-slang/index.mjs';
import engine3 from './engines/mem-birthday/index.mjs';
import engine4 from './engines/mem-relation/index.mjs';
import engine5 from './engines/mem-events/index.mjs';
import engine6 from './engines/mem-persona/index.mjs';
import engine7 from './engines/mem-wake/index.mjs';
import engine8 from './engines/mem-thisday/index.mjs';

export const meta = {
  id: 'mem-pack',
  name: '记忆合成包',
  version: '1.0.0',
  apiVersion: 1,
};

export default {
  id: 'mem-pack',
  name: '记忆合成包',
  version: '1.0.0',

  async register(ctx) {
    const engines = [
      ['mem-memory', engine0],
      ['mem-people', engine1],
      ['mem-slang', engine2],
      ['mem-birthday', engine3],
      ['mem-relation', engine4],
      ['mem-events', engine5],
      ['mem-persona', engine6],
      ['mem-wake', engine7],
      ['mem-thisday', engine8],
    ];
    for (const [legacyId, engine] of engines) {
      // 内置功能开关：features.<engineId> 关掉后不注册（命令/工具/事件全不出现）
      if (typeof ctx.featureEnabled === 'function' && !ctx.featureEnabled(legacyId)) {
        if (typeof ctx.logger?.info === 'function') ctx.logger.info('功能已关闭，跳过 ' + legacyId);
        continue;
      }
      // ctx.scope 是模块系统 v1.1 起的子作用域 API；旧宿主/测试桩没有时退回父 ctx，
      // 保证注册不炸（正式运行一定有 scope，数据按原 id 隔离）。
      const sub = typeof ctx.scope === 'function' ? ctx.scope(legacyId) : ctx;
      const register = engine && (typeof engine.register === 'function' ? engine.register : engine.default && engine.default.register);
      if (typeof register !== 'function') {
        sub.logger.warn('缺少 register，跳过 ' + legacyId);
        continue;
      }
      // 单引擎失败隔离：一个引擎注册抛错不能把同包其它引擎一起拖垮
      // （与模块加载器「单模块失败隔离」同一原则）。
      try {
        await register(sub);
        sub.logger.info('已并入 ' + legacyId);
      } catch (error) {
        sub.logger.error('引擎注册失败（已跳过）：' + (error instanceof Error ? error.message : String(error)));
      }
    }
  },
};
