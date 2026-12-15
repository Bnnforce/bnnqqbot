/**
 * qqbot-join — 入群申请与成员管理（机器人需是群管理员）
 *
 * 官方接口：
 *   · GET  /v2/groups/{gid}/join_request_list               查看申请（30 QPM）
 *   · POST /v2/groups/{gid}/approval_join_request/{mid}     审批（60 QPM）
 *   · POST /v2/groups/{gid}/batch_remove_members            批量踢人
 *
 * @module dsh-bnnqqbot/tools/qqbot-join
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';

export function makeQqJoinTool(deps) {
  return defineTool({
    name: 'qqbot_join',
    description: '入群申请与成员管理：list 查看申请列表、approve 通过、decline 拒绝、kick 批量踢人。机器人需是群管理员。',
    parameters: {
      action: { type: 'string', required: true, description: 'list / approve / decline / kick' },
      group_id: { type: 'string', required: true, description: '群 openid' },
      member_id: { type: 'string', description: 'approve/decline 时的申请人 openid' },
      member_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'kick 时必填，要移出的成员 openid 列表',
      },
      join_request_id: { type: 'string', description: '申请 id（list 结果里带，approve/decline 可传）' },
      reason: { type: 'string', description: 'decline 的拒绝理由 / kick 的理由' },
      blacklist: { type: 'boolean', description: 'decline 时是否同时拉黑，默认 false' },
      cursor: { type: 'string', description: 'list 翻页游标' },
      limit: { type: 'integer', description: 'list 每页数量，默认 20，最大 50' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          action: { type: 'string' },
          count: { type: 'integer' },
          list: { type: 'array', items: { type: 'object', additionalProperties: true, properties: {} } },
          nextCursor: { type: 'string' },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '入群管理：' + (value.error || '失败') }];
        if (value.action === 'list') {
          const lines = ['入群申请 ' + value.count + ' 条'];
          for (const it of value.list.slice(0, 10)) {
            lines.push('· ' + String(it.member_openid || it.openid || '').slice(0, 10) + '：' + String(it.apply_nickname || it.nickname || ''));
          }
          return [{ type: 'text', text: lines.join('\n') }];
        }
        return [{ type: 'text', text: value.action + ' 完成（' + value.count + ' 人）' }];
      },
    },
    async execute(args) {
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）' };
      const gid = assertId(args.group_id, 'group_id');
      const action = String(args.action || 'list');

      if (action === 'list') {
        const r = await api.joinRequests({
          groupOpenid: gid,
          cursor: String(args.cursor || ''),
          limit: Number(args.limit) || 20,
        });
        if (!r) return { ok: false, error: '拿不到申请列表（机器人不是管理员，或接口需白名单）' };
        const list = Array.isArray(r.join_requests) ? r.join_requests : (Array.isArray(r.list) ? r.list : []);
        return { ok: true, action: 'list', count: list.length, list, nextCursor: String(r.next_cursor || '') };
      }

      if (action === 'approve' || action === 'decline') {
        const mid = assertId(args.member_id, 'member_id');
        const r = await api.approveJoin({
          groupOpenid: gid,
          memberOpenid: mid,
          op: action === 'decline' ? 'decline' : 'approve',
          joinRequestId: String(args.join_request_id || ''),
          rejectReason: String(args.reason || ''),
          blacklist: args.blacklist === true,
        });
        if (r === null) return { ok: false, error: '审批失败（无权限或参数被拒）' };
        return { ok: true, action, count: 1 };
      }

      if (action === 'kick') {
        const ids = Array.isArray(args.member_ids) ? args.member_ids.map(String).filter(Boolean) : [];
        if (ids.length === 0) return { ok: false, error: 'kick 需要 member_ids' };
        const r = await api.batchRemoveMembers({
          groupOpenid: gid,
          memberOpenids: ids,
          reason: String(args.reason || ''),
        });
        if (r === null) return { ok: false, error: '踢人失败（无权限或参数被拒）' };
        return { ok: true, action: 'kick', count: ids.length };
      }

      return { ok: false, error: 'action 只能是 list / approve / decline / kick' };
    },
  });
}
