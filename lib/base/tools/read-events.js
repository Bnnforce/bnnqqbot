/**
 * read-events — 群内人生事件（只读）
 *
 * @module dsh-bnnqqbot/tools/read-events
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { listGroupEvents } from '../kinds/events.js';
import { assertId } from '../valid.js';

export function makeReadEventsTool(deps) {
  return defineTool({
    name: 'read_events',
    description: '读群里发生过的人生事件（考试、生病、换工作、旅行等）。可按状态筛。只读。',
    parameters: {
      group_id: { type: 'string', required: true, description: '群 openid（32 位十六进制）。' },
      status: { type: 'string', description: '只看某种状态：open（未结）、done（已结）、expired（过期）。不填看全部。' },
      limit: { type: 'integer', description: '最多返回几条，默认 20，上限 100。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          total: { type: 'integer' },
          items: {
            type: 'array',
            items: { type: 'object', additionalProperties: true, properties: {} },
            description: '每条：userId / type / summary / keywords / status / createdAt',
          },
          note: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.found) return [{ type: 'text', text: '人生事件：' + (value.note || '空') }];
        const lines = ['人生事件（' + value.total + ' 条）'];
        for (const e of value.items.slice(0, 10)) {
          const when = e.createdAt ? new Date(e.createdAt).toISOString().slice(0, 10) : '';
          lines.push('· ' + when + ' [' + e.type + '] ' + e.summary);
        }
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    execute(args) {
      const gid = assertId(args.group_id, 'group_id');
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
      const list = listGroupEvents(deps, gid, { status: args.status ? String(args.status) : '', limit });
      return {
        found: list.length > 0,
        total: list.length,
        items: list.map((e) => ({
          userId: String(e.userId || ''),
          type: String(e.type || ''),
          summary: String(e.summary || ''),
          keywords: Array.isArray(e.keywords) ? e.keywords : [],
          status: String(e.status || ''),
          createdAt: Number(e.createdAt) || 0,
        })),
        ...(list.length === 0 ? { note: '这个群还没有记录过人生事件' } : {}),
      };
    },
  });
}
