/**
 * mem-events — 人生事件（模块）
 *
 * 群里发生过的人生事件（考试 / 生病 / 换工作 / 旅行等）：
 *   read_events   工具：按状态读事件（只读）
 *   write_event   工具：记录一条事件（仅主人；规则 gates.data 可调）
 *
 * 数据归属：基础层 kind「events」→ content/events/。
 * 工具定义在 ./lib/（原 lib/base/tools/read-events.js、write-event.js，阶段 5 迁入模块）。
 *
 * @module mem-events
 */
import { setCaps } from './lib/caps.mjs';
import { makeReadEventsTool } from './lib/read-events.mjs';
import { makeWriteEventTool } from './lib/write-event.mjs';

export default {
  id: 'mem-events',
  name: '人生事件',
  version: '1.0.0',

  register(ctx) {
    const base = ctx.base;
    setCaps({
      kinds: base.kinds, valid: base.valid, actor: base.actor, dataPolicy: base.dataPolicy, registry: base.registry,
    });
    const deps = { ...base.deps, logger: ctx.logger };
    for (const t of [makeReadEventsTool(deps), makeWriteEventTool(deps)]) ctx.tool(t);

    ctx.prompt({
      name: 'mem-events:hint',
      text: '群里的人生事件用 read_events 查（考试/生病/换工作/旅行等）；只有主人能用 write_event 记录确有其事的事件，不要编。',
    });
  },
};
