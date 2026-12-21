/**
 * read-diary.js — 读取日记（只读工具）
 *
 * @module dsh-bnnbot/tools/read-diary
 */

import { readDiary } from './caps.mjs';
import { assertId, currentGroupIdOf } from './caps.mjs';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object}} deps
 */
export function makeReadDiaryTool(deps) {
  return {
    name: 'read_diary',
    description: '读取某个群的日记。不给日期就返回最近一篇。只读。group_id 不填则用当前会话所在的群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      date: { type: 'string', description: 'YYYY-MM-DD；不填=最近一篇。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          groupId: { type: 'string', required: true },
          date: { type: 'string', description: '实际读到哪一天' },
          text: { type: 'string' },
          availableDays: { type: 'integer', description: '这个群一共写了几天' },
          truncated: { type: 'boolean' },
          note: { type: 'string' },
        },
      },
      render: (_args, v) => {
        if (!v.found) return [{ type: 'text', text: '这个群还没有日记。' }];
        return [{ type: 'text', text: v.date + ' 的日记：\n' + v.text + (v.truncated ? '\n（已截断）' : '') }];
      },
    },
    execute(args, exec) {
      // 跨群隔离：不填 group_id 时用当前会话所在群（模型没有群号）
      const groupId = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      const r = readDiary(deps, groupId, args.date);
      return Promise.resolve({
        found: r.found,
        groupId: r.groupId,
        date: r.date,
        text: r.text,
        availableDays: r.availableDays,
        truncated: r.truncated,
        ...(r.note ? { note: r.note } : {}),
      });
    },
  };
}
