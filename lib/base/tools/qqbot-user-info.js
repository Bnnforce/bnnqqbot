/**
 * qqbot-user-info — 用户信息（昵称/头像，只读）
 *
 * 官方接口：GET /v2/users/{openid}/info
 *
 * @module dsh-bnnqqbot/tools/qqbot-user-info
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';

export function makeQqUserInfoTool(deps) {
  return defineTool({
    name: 'qqbot_user_info',
    description: '查 QQ 用户的昵称与头像。只读。',
    parameters: {
      user_id: { type: 'string', required: true, description: '用户 openid（32 位十六进制）。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          nickname: { type: 'string' },
          avatar: { type: 'string' },
          raw: { type: 'object', additionalProperties: true, properties: {} },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '用户信息：' + (value.error || '未知') }];
        return [{ type: 'text', text: (value.nickname || '(无昵称)') + (value.avatar ? '\n' + value.avatar : '') }];
      },
    },
    async execute(args) {
      const uid = assertId(args.user_id, 'user_id');
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）' };
      const info = await api.userInfo(uid);
      if (!info) {
        return { ok: false, error: '拿不到用户信息：接口需要白名单权限，或该用户未与机器人互动过' };
      }
      return {
        ok: true,
        nickname: String(info.nickname || info.username || ''),
        avatar: String(info.avatar || ''),
        raw: info,
      };
    },
  });
}
