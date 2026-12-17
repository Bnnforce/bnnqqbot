/**
 * qqbot-bot-state — 机器人在群内的状态与管理员能力（只读）
 *
 * 官方接口：GET /v2/groups/{group_openid}/bot_state（30 QPM）
 *
 * 线上响应除文档列的 member_role 外还带 admin_permissions：
 *   [{ permission:'remove_member'|'recall_others_message'|'at_all_members', group_authorized:boolean }]
 * 管理类工具在动手前会先查这里，提前给出 11703 / 40103011 / 40103012 的准确原因。
 *
 * @module dsh-bnnqqbot/tools/qqbot-bot-state
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { resolveGroupId, apiErrorResult } from './actor.js';
import { adminCapabilities } from '../qq-api.js';

export function makeQqBotStateTool(deps) {
  return defineTool({
    name: 'qqbot_bot_state',
    description: '查机器人在某个群里的状态（是否被禁言、能否发言）与管理员能力（能否踢人/撤回他人/全员@）。只读。group_id 不填则查当前群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（不填则用当前会话所在的群）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          state: { type: 'object', additionalProperties: true, properties: {}, description: '平台返回的状态对象' },
          role: { type: 'string', description: '机器人在群里的角色：member / admin / owner' },
          isAdmin: { type: 'boolean', description: '是否是管理员或群主' },
          canRemoveMember: { type: 'boolean', description: '能否移除群成员（踢人）' },
          canRecallOthers: { type: 'boolean', description: '能否撤回他人消息' },
          canAtAll: { type: 'boolean', description: '能否 @ 全体成员' },
          permissions: { type: 'object', additionalProperties: true, properties: {}, description: '原始权限开关表' },
          error: { type: 'string' },
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '机器人状态：' + (value.error || '未知') }];
        const cap = [];
        cap.push(value.isAdmin ? (value.role === 'owner' ? '群主' : '管理员') : '普通成员');
        if (value.canRemoveMember) cap.push('可踢人');
        if (value.canRecallOthers) cap.push('可撤回他人消息');
        if (value.canAtAll) cap.push('可@全体');
        const st = value.state || {};
        const extra = [];
        if (st.allow_proactive_msg !== undefined) extra.push('主动推送：' + (st.allow_proactive_msg ? '开' : '关'));
        if (st.recv_msg_setting) extra.push('收信设置：' + st.recv_msg_setting);
        return [{ type: 'text', text: '机器人状态：' + cap.join(' · ') + (extra.length ? '\n' + extra.join(' · ') : '') }];
      },
    },
    async execute(args, exec) {
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）', kind: 'not_ready' };
      let gid;
      try {
        gid = resolveGroupId(deps, exec, args?.group_id);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param' };
      }
      const r = await api.botState(gid);
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '拿不到群内状态' });
      }
      const state = r.data || {};
      // 与管理员预检同源（adminCapabilities），避免两套权限判断各说各话
      const caps = adminCapabilities(state);
      return {
        ok: true,
        state,
        role: caps.role,
        isAdmin: caps.isAdmin === true,
        canRemoveMember: caps.canRemoveMember === true,
        canRecallOthers: caps.canRecallOthers === true,
        canAtAll: caps.canAtAll === true,
        permissions: caps.permissions || {},
      };
    },
  });
}
