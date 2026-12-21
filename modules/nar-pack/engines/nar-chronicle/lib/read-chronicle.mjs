/**
 * read-chronicle.js — 读取群史（只读工具）
 *
 * @module dsh-bnnbot/tools/read-chronicle
 */

import { readChronicle } from './caps.mjs';
import { assertId, currentGroupIdOf } from './caps.mjs';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object}} deps
 */
export function makeReadChronicleTool(deps) {
  return {
    name: 'read_chronicle',
    description: '读取某个群的群史：一段人读的叙述 + 最近的结构化事件。只读。group_id 不填则用当前会话所在的群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      recent_events: { type: 'integer', description: '要几条最近事件，默认 5，最多 20。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          groupId: { type: 'string', required: true },
          text: { type: 'string', description: '群史正文' },
          eventCount: { type: 'integer', description: 'events.jsonl 里的事件数' },
          recentEvents: {
            type: 'array',
            description: '最近几条事件',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                date: { type: 'string', required: true },
                msgCount: { type: 'integer', required: true },
                score: { type: 'integer' },
                participants: { type: 'integer', description: '参与人数' },
              },
            },
          },
          truncated: { type: 'boolean' },
          note: { type: 'string' },
        },
      },
      render: (_args, v) => {
        if (!v.found) return [{ type: 'text', text: '这个群还没有群史。' }];
        const head = v.text + (v.truncated ? '\n（已截断）' : '');
        const tail = v.eventCount
          ? '\n\n共 ' + v.eventCount + ' 个热聊事件，最近：' + v.recentEvents.map((e) => e.date + ' ' + e.msgCount + ' 条').join('；')
          : '';
        return [{ type: 'text', text: head + tail }];
      },
    },
    execute(args, exec) {
      // 跨群隔离：不填 group_id 时用当前会话所在群（模型没有群号）
      const groupId = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      const r = readChronicle(deps, groupId, args.recent_events);
      return Promise.resolve({
        found: r.found,
        groupId: r.groupId,
        text: r.text,
        eventCount: r.eventCount,
        recentEvents: r.recentEvents,
        truncated: r.truncated,
        ...(r.note ? { note: r.note } : {}),
      });
    },
  };
}
