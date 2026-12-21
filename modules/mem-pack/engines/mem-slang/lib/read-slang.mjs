/**
 * read-slang.js — 读某群黑话本（只读）
 *
 * @module dsh-bnnbot/tools/read-slang
 */

import { readSlang, readCandidates } from './slang.mjs';
import { assertId, currentGroupIdOf } from './caps.mjs';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object, config?:object}} deps
 */
export function makeReadSlangTool(deps) {
  return {
    name: 'read_slang',
    description: '读取某个群的群内黑话本：已确认的词与释义（会注入上下文的那份），以及待确认候选数。只读。group_id 不填则用当前会话所在的群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（32 位十六进制）；不填用当前会话所在的群。' },
      limit: { type: 'integer', description: '最多几条，默认 20，上限 40。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          total: { type: 'integer', description: '确认态总条数' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {},
            },
            description: '每条：word / definition / usage / source',
          },
          inline: { type: 'string', description: '可直接注入的单行文本' },
          candidates: { type: 'integer', description: '待确认候选数' },
          note: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.found) return [{ type: 'text', text: '黑话本：' + (value.note || '空') }];
        const lines = value.items.map((x) => '· ' + x.word + (x.definition ? ' = ' + x.definition : ''));
        return [{ type: 'text', text: '黑话（' + value.total + '，候选 ' + value.candidates + '）\n' + lines.join('\n') }];
      },
    },
    execute(args, exec) {
      const gid = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      const limit = Math.min(40, Math.max(1, Number(args.limit) || 20));
      const r = readSlang(deps, gid);
      const c = readCandidates(deps, gid);
      return {
        found: r.found,
        total: r.words.length,
        items: r.words.slice(0, limit).map((w) => ({
          word: w.word, definition: w.definition, usage: w.usage, source: w.source,
        })),
        inline: r.inline,
        candidates: c.count,
        note: r.note,
      };
    },
  };
}
