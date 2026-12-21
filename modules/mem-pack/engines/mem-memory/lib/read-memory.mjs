/**
 * read-memory.js — 读取群记忆（只读工具）
 *
 * @module dsh-bnnbot/tools/read-memory
 */

import { readMemory, assertId, currentGroupIdOf } from './caps.mjs';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object}} deps
 */
export function makeReadMemoryTool(deps) {
  return {
    name: 'read_memory',
    description: '读取某个群的群记忆（群综合卡 + 成员数）。只读，不写。要记东西用 write_memory。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      max_chars: { type: 'integer', description: '最多返回多少字，默认 3000，上限 6000。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          groupId: { type: 'string', required: true },
          text: { type: 'string', description: '群综合记忆正文' },
          peopleCount: { type: 'integer', description: '有记忆的成员数' },
          truncated: { type: 'boolean' },
          note: { type: 'string' },
        },
      },
      render: (_args, v) => {
        if (!v.found) return [{ type: 'text', text: '这个群还没有群记忆。' }];
        const tail = v.peopleCount ? '\n（另有 ' + v.peopleCount + ' 位成员的单独记忆）' : '';
        return [{ type: 'text', text: v.text + tail + (v.truncated ? '\n（已截断）' : '') }];
      },
    },
    execute(args, exec) {
      // 跨群隔离：不填 group_id 时用当前会话所在群（模型不持有群号）
      const groupId = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      const r = readMemory(deps, groupId, args.max_chars);
      return Promise.resolve({
        found: r.found,
        groupId: r.groupId,
        text: r.text,
        peopleCount: r.peopleCount,
        truncated: r.truncated,
        ...(r.note ? { note: r.note } : {}),
      });
    },
  };
}
