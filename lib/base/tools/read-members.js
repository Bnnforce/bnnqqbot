/**
 * read-members.js — 群成员台账（只读）
 *
 * @module dsh-bnnbot/tools/read-members
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { readMembers } from '../kinds/members.js';
import { assertId } from '../valid.js';
import { currentGroupId } from './actor.js';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object, config?:object}} deps
 */
export function makeReadMembersTool(deps) {
  return defineTool({
    name: 'read_members',
    description: '读取某个群的成员台账：谁在群里、消息数多少、最后活跃时间。只读。group_id 不填则用当前会话所在的群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      limit: { type: 'integer', description: '最多返回几条，默认 30，上限 100。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          total: { type: 'integer', description: '台账里的人数' },
          items: {
            type: 'array',
            items: { type: 'object', additionalProperties: true, properties: {} },
            description: '每条：openid / name / messageCount / lastSeenAt',
          },
          note: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.found) return [{ type: 'text', text: '成员台账：' + (value.note || '空') }];
        const lines = value.items.map((x) => '· ' + (x.name || x.openid.slice(0, 8)) + '（' + x.messageCount + ' 条）');
        return [{ type: 'text', text: '群成员（' + value.total + '）\n' + lines.join('\n') }];
      },
    },
    execute(args, exec) {
      const gid = assertId(String(args.group_id ?? '').trim() || currentGroupId(deps, exec), 'group_id');
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 30));
      const data = readMembers(deps, gid);
      const all = Object.entries(data.members || {}).map(([openid, m]) => ({
        openid,
        name: String((m && m.name) || ''),
        messageCount: Number((m && m.messageCount) || 0),
        lastSeenAt: Number((m && m.lastSeenAt) || 0),
        left: m && m.left === true,
      }));
      const inGroup = all.filter((x) => !x.left).sort((a, b) => b.messageCount - a.messageCount);
      // 返回值必须是**无损 JSON**：不能带 undefined（工具调用会直接失败）。
      // 可选字段用条件展开，不要写 note: ... : undefined。
      return {
        found: all.length > 0,
        total: inGroup.length,
        items: inGroup.slice(0, limit),
        ...(all.length === 0 ? { note: '这个群还没有成员台账（发消息后才会积累）' } : {}),
      };
    },
  });
}
