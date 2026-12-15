/**
 * read-roam — 漫游记录（她刷视频的足迹，只读）
 *
 * @module dsh-bnnqqbot/tools/read-roam
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { readRoam } from '../kinds/roam.js';
import { assertId } from '../valid.js';

export function makeReadRoamTool(deps) {
  return defineTool({
    name: 'read_roam',
    description: '读机器人的漫游记录：她看过哪些视频、最后看的是哪个、今天主动说过几次话。只读。',
    parameters: {
      group_id: { type: 'string', required: true, description: '群 openid（32 位十六进制）。' },
      limit: { type: 'integer', description: '最多返回几个看过的视频，默认 20，上限 100。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          found: { type: 'boolean', required: true },
          lastWatched: { type: 'string' },
          lastWatchedAt: { type: 'integer' },
          dailyProactive: { type: 'integer' },
          seen: { type: 'array', items: { type: 'string' } },
          total: { type: 'integer' },
          note: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.found) return [{ type: 'text', text: '漫游记录：' + (value.note || '空') }];
        const lines = ['漫游记录（共 ' + value.total + ' 个，今天主动 ' + value.dailyProactive + ' 次）'];
        if (value.lastWatched) lines.push('最后看：' + value.lastWatched);
        for (const b of value.seen.slice(0, 10)) lines.push('· ' + b);
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    execute(args) {
      const gid = assertId(args.group_id, 'group_id');
      const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
      const roam = readRoam(deps, gid);
      const seen = Array.isArray(roam.seen) ? roam.seen : [];
      const out = {
        found: seen.length > 0 || Boolean(roam.lastWatched),
        lastWatched: String(roam.lastWatched || ''),
        lastWatchedAt: Number(roam.lastWatchedAt) || 0,
        dailyProactive: Number(roam.dailyProactive) || 0,
        seen: seen.slice(-limit).reverse(),
        total: seen.length,
        ...(seen.length === 0 ? { note: '还没有漫游记录' } : {}),
      };
      return out;
    },
  });
}
