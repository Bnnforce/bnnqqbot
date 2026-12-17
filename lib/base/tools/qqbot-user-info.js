/**
 * qqbot-user-info — 用户信息（昵称/头像，只读）
 *
 * 官方接口：GET /v2/users/{openid}/info
 * 错误码：11255 用户不存在；40184001 未与机器人建立好友关系。
 *
 * @module dsh-bnnqqbot/tools/qqbot-user-info
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';
import { apiErrorResult } from './actor.js';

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
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '用户信息：' + (value.error || '未知') }];
        return [{ type: 'text', text: (value.nickname || '(无昵称)') + (value.avatar ? '\n' + value.avatar : '') }];
      },
    },
    async execute(args) {
      let uid;
      try {
        uid = assertId(args.user_id, 'user_id');
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param' };
      }
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）', kind: 'not_ready' };
      const r = await api.userInfo(uid);
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '拿不到用户信息' });
      }
      const info = r.data || {};
      return {
        ok: true,
        nickname: String(info.nickname || info.username || ''),
        avatar: String(info.avatar || ''),
        raw: info,
      };
    },
  });
}
