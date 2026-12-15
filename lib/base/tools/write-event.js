/**
 * write-event — 记录一条人生事件（会写盘）
 *
 * @module dsh-bnnqqbot/tools/write-event
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { appendEvent } from '../kinds/events.js';
import { assertId } from '../valid.js';

export function makeWriteEventTool(deps) {
  return defineTool({
    name: 'write_event',
    description: '记录一条群里的人生事件（如「某人要去考试」）。只记确有其事的事，不要编。',
    parameters: {
      user_id: { type: 'string', required: true, description: '当事人 openid。' },
      group_id: { type: 'string', required: true, description: '群 openid。' },
      summary: { type: 'string', required: true, description: '一句话摘要，最多 200 字。' },
      type: { type: 'string', description: '类型标签，如 exam / sick / job / travel / note。不填默认 note。' },
      keywords: { type: 'array', items: { type: 'string' }, description: '关键词，便于以后检索。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          id: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: value.ok ? '已记录事件 ' + value.id : '记录失败：' + (value.error || '') }];
      },
    },
    async execute(args) {
      const uid = assertId(args.user_id, 'user_id');
      const gid = assertId(args.group_id, 'group_id');
      const summary = String(args.summary || '').trim();
      if (!summary) return { ok: false, error: '摘要不能为空' };
      const r = await appendEvent(deps, {
        userId: uid,
        groupId: gid,
        type: String(args.type || 'note'),
        summary,
        keywords: Array.isArray(args.keywords) ? args.keywords : [],
      });
      if (r.ok !== true) return { ok: false, error: r.error || '写入失败' };
      return { ok: true, id: String(r.event.id) };
    },
  });
}
