/**
 * read-leaderboard.js — 积分排行榜（只读工具）
 *
 * 只返回结构化数据（不渲染卡片）。读走「旧路径优先」，所以迁移期看到的是真数据。
 *
 * @module dsh-bnnbot/tools/read-leaderboard
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { createStore, loadGameConfig } from '../points.js';
import { top } from '../points.js';
import { readMembers } from '../kinds/members.js';
import { currentGroupId } from './actor.js';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object}} deps
 */
export function makeReadLeaderboardTool(deps) {
  return defineTool({
    name: 'read_leaderboard',
    description: '读取积分排行榜（默认前 10）；群聊里自动只看本群成员。只读。',
    parameters: {
      limit: { type: 'integer', description: '取前几名，默认 10，上限 50。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          total: { type: 'integer', required: true, description: '有积分记录的人数' },
          items: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                rank: { type: 'integer', required: true },
                name: { type: 'string', required: true },
                balance: { type: 'integer', required: true },
              },
            },
          },
        },
      },
      render: (_a, v) => {
        if (!v.items.length) return [{ type: 'text', text: '还没有人有积分。' }];
        const body = v.items.map((x) => x.rank + '. ' + x.name + ' ' + x.balance).join('｜');
        return [{ type: 'text', text: '积分榜（共 ' + v.total + ' 人）：' + body }];
      },
    },
    execute(args, exec) {
      const store = createStore(deps, loadGameConfig(deps));
      // 群聊里按成员台账过滤，只统计本群成员（与 /排行榜 口径一致）；私聊/系统回合看全局
      let members = null;
      try {
        const gid = currentGroupId(deps, exec);
        if (gid) {
          const table = readMembers(deps, gid).members || {};
          const keys = Object.keys(table);
          if (keys.length > 0) members = keys;
        }
      } catch { members = null; }
      const rows = top(store, { limit: args.limit, ...(members ? { members } : {}) });
      const allIds = new Set(store.listOpenids());
      const total = members ? members.filter((id) => allIds.has(id)).length : allIds.size;
      return Promise.resolve({
        total,
        items: rows.map((x, i) => ({ rank: i + 1, name: x.name || x.openid.slice(0, 8), balance: x.balance })),
      });
    },
  });
}
