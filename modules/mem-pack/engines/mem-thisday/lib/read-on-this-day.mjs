/**
 * read-on-this-day.js — 去年今天（只读）
 *
 * @module dsh-bnnbot/tools/read-on-this-day
 */

import { onThisDay } from './on-this-day.mjs';
import { assertId, currentGroupIdOf } from './caps.mjs';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object, config?:object}} deps
 */
export function makeReadOnThisDayTool(deps) {
  return {
    name: 'read_on_this_day',
    description: '去年今天：从长期存档里翻出同一个「月-日」的历史消息（只给内容与昵称，不给 openid）。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      limit: { type: 'integer', description: '最多几条，默认 20，上限 50。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          dates: { type: 'array', items: { type: 'string' }, description: '命中的日期' },
          items: {
            type: 'array',
            items: { type: 'object', additionalProperties: true, properties: {} },
            description: '每条：date / name / text',
          },
        },
      },
      render(_args, value) {
        if (!value.found) return [{ type: 'text', text: '去年今天：没有找到同月同日的历史消息' }];
        const lines = value.items.slice(0, 10).map((x) => x.date + ' ' + x.name + '：' + x.text);
        return [{ type: 'text', text: '去年今天（' + value.dates.length + ' 天有记录）\n' + lines.join('\n') }];
      },
    },
    execute(args, exec) {
      const gid = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      return onThisDay(deps, { groupId: gid, limit: args.limit });
    },
  };
}
