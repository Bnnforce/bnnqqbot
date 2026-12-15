/**
 * qqbot-bot-state — 机器人在群内的状态（只读）
 *
 * 官方接口：GET /v2/groups/{group_openid}/bot_state（30 QPM）
 *
 * @module dsh-bnnqqbot/tools/qqbot-bot-state
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';

export function makeQqBotStateTool(deps) {
  return defineTool({
    name: 'qqbot_bot_state',
    description: '查机器人在某个群里的状态（是否被禁言、能否发言）。只读。',
    parameters: {
      group_id: { type: 'string', required: true, description: '群 openid（32 位十六进制）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          state: { type: 'object', additionalProperties: true, properties: {}, description: '平台返回的状态对象' },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '机器人状态：' + (value.error || '未知') }];
        return [{ type: 'text', text: '机器人状态：\n' + JSON.stringify(value.state, null, 2) }];
      },
    },
    async execute(args) {
      const gid = assertId(args.group_id, 'group_id');
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）' };
      const state = await api.botState(gid);
      if (!state) {
        return { ok: false, error: '拿不到群内状态：接口需要白名单权限，或机器人不在该群' };
      }
      return { ok: true, state };
    },
  });
}
