/**
 * misc-pack — 杂项整合包
 *
 * 合并包：原模块整体收进 engines/<原 id>/，注册时用 ctx.scope(原 id) 拿到子作用域。
 * ctx.scope 保证子引擎的数据目录（content/modules/<原 id>）与配置（config/modules/<原 id>.json）
 * 仍按原 id 解析 —— 合并升级不丢已有数据；命令/工具/任务/能力仍进同一个模块 sink。
 *
 * 新增同类能力：把模块目录放进 engines/，在下面 engines 数组里加一行即可。
 *
 * @module misc-pack
 */
import engine0 from './engines/misc-roam/index.mjs';
import engine1 from './engines/misc-selfcheck/index.mjs';
import engine2 from './engines/misc-weekly/index.mjs';
import engine3 from './engines/misc-social/index.mjs';
import engine4 from './engines/misc-work/index.mjs';
import engine5 from './engines/misc-kb/index.mjs';
import engine6 from './engines/misc-media/index.mjs';
import engine7 from './engines/misc-activity/index.mjs';
import engine8 from './engines/misc-keyword/index.mjs';
import engine9 from './engines/misc-stats/index.mjs';
import engine10 from './engines/misc-groupinfo/index.mjs';
import engine11 from './engines/misc-admin/index.mjs';
import engine12 from './engines/misc-badword/index.mjs';
import engine13 from './engines/misc-history/index.mjs';

export const meta = {
  id: 'misc-pack',
  name: '杂项整合包',
  version: '1.0.0',
  apiVersion: 1,
};

export default {
  id: 'misc-pack',
  name: '杂项整合包',
  version: '1.0.0',

  async register(ctx) {
    const engines = [
      ['misc-roam', engine0],
      ['misc-selfcheck', engine1],
      ['misc-weekly', engine2],
      ['misc-social', engine3],
      ['misc-work', engine4],
      ['misc-kb', engine5],
      ['misc-media', engine6],
      ['misc-activity', engine7],
      ['misc-keyword', engine8],
      ['misc-stats', engine9],
      ['misc-groupinfo', engine10],
      ['misc-admin', engine11],
      ['misc-badword', engine12],
      ['misc-history', engine13],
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
