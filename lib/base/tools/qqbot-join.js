/**
 * qqbot-join — 入群申请与成员管理（机器人需是群管理员）
 *
 * 官方接口：
 *   · GET  /v2/groups/{gid}/join_request_list               查看申请（30 QPM）
 *   · POST /v2/groups/{gid}/approval_join_request/{mid}     审批（60 QPM）
 *   · POST /v2/groups/{gid}/batch_remove_members            批量踢人（30 QPM）
 *
 * 门禁：
 *   · list 只读，任何人可查（方便主人/模型先看再决定）
 *   · approve / decline / kick 是管理类操作，只有主人能发起（规则 P0C）
 *   · 机器人管理员身份与「移除群成员」开关由 adminPreflight 预检
 *   · 平台错误原样透传（11703 / 40103011 / 40103012 / 40103002 / 50105002 …）
 *
 * @module dsh-bnnqqbot/tools/qqbot-join
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';
import {
  ownerGuard,
  resolveGroupId,
  adminPreflight,
  apiErrorResult,
  gateErrorResult,
} from './actor.js';

export function makeQqJoinTool(deps) {
  return defineTool({
    name: 'qqbot_join',
    description: '入群申请与成员管理：list 查看申请列表、approve 通过、decline 拒绝、kick 批量踢人。approve/decline/kick 只有主人能发起；机器人需是群管理员。',
    parameters: {
      action: { type: 'string', required: true, description: 'list / approve / decline / kick' },
      group_id: { type: 'string', description: '群 openid（不填则用当前会话所在的群）' },
      member_id: { type: 'string', description: 'approve/decline 时的申请人 openid' },
      member_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'kick 时必填，要移出的成员 openid 列表（最多 20 个）',
      },
      join_request_id: { type: 'string', description: '申请 id（list 结果里带，approve/decline 可传）' },
      reason: { type: 'string', description: 'decline 的拒绝理由（最多 100 字）' },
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
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '入群管理：' + (value.error || '失败') }];
        if (value.action === 'list') {
          const list = Array.isArray(value.list) ? value.list : [];
          if (list.length === 0) return [{ type: 'text', text: '入群申请：当前没有待处理申请' }];
          const lines = ['入群申请 ' + list.length + ' 条' + (value.nextCursor ? '（还有下一页）' : '')];
          for (const it of list.slice(0, 10)) {
            const nick = String(it.username || it.nickname || it.apply_nickname || '');
            const mid = String(it.member_openid || it.openid || '');
            const at = String(it.apply_at || '');
            lines.push('· ' + (nick || mid.slice(0, 10)) + (mid ? '（' + mid.slice(0, 10) + '）' : '') + (at ? ' · ' + at : ''));
          }
          return [{ type: 'text', text: lines.join('\n') }];
        }
        if (value.action === 'approve') return [{ type: 'text', text: '已通过入群申请。' }];
        if (value.action === 'decline') return [{ type: 'text', text: '已拒绝入群申请。' }];
        if (value.action === 'kick') return [{ type: 'text', text: '已移出 ' + (value.count || 0) + ' 人。' }];
        return [{ type: 'text', text: value.action + ' 完成（' + (value.count || 0) + ' 人）' }];
      },
    },
    async execute(args, exec) {
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）', kind: 'not_ready' };
      const action = String(args.action || 'list');
      let gid;
      try {
        gid = resolveGroupId(deps, exec, args.group_id);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param' };
      }

      if (action === 'list') {
        const r = await api.joinRequests({
          groupOpenid: gid,
          cursor: String(args.cursor || ''),
          limit: Number(args.limit) || 20,
        });
        if (!r || r.ok !== true) {
          return apiErrorResult(r && r.error ? r.error : { hint: '拿不到申请列表' }, { action: 'list', count: 0, list: [] });
        }
        const data = r.data || {};
        const list = Array.isArray(data.list) ? data.list : (Array.isArray(data.join_requests) ? data.join_requests : []);
        return { ok: true, action: 'list', count: list.length, list, nextCursor: String(data.next_cursor || '') };
      }

      if (action === 'approve' || action === 'decline') {
        const gate = ownerGuard(deps, exec, action === 'decline' ? '拒绝入群申请' : '通过入群申请');
        if (!gate.ok) return gateErrorResult(gate, { action, count: 0 });
        let mid;
        try {
          mid = assertId(args.member_id, 'member_id');
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param', action, count: 0 };
        }
        const pre = await adminPreflight(api, gid, 'admin', deps);
        if (!pre.ok) return apiErrorResult(pre.error, { action, count: 0 });
        const r = await api.approveJoin({
          groupOpenid: gid,
          memberOpenid: mid,
          op: action === 'decline' ? 'decline' : 'approve',
          joinRequestId: String(args.join_request_id || ''),
          rejectReason: String(args.reason || ''),
          blacklist: args.blacklist === true,
        });
        if (!r || r.ok !== true) {
          return apiErrorResult(r && r.error ? r.error : { hint: '审批失败' }, { action, count: 0 });
        }
        return { ok: true, action, count: 1 };
      }

      if (action === 'kick') {
        const gate = ownerGuard(deps, exec, '移出群成员');
        if (!gate.ok) return gateErrorResult(gate, { action: 'kick', count: 0 });
        const ids = Array.isArray(args.member_ids) ? args.member_ids.map(String).filter(Boolean).slice(0, 20) : [];
        if (ids.length === 0) return { ok: false, error: 'kick 需要 member_ids', kind: 'bad_param', action: 'kick', count: 0 };
        const pre = await adminPreflight(api, gid, 'remove_member', deps);
        if (!pre.ok) return apiErrorResult(pre.error, { action: 'kick', count: 0 });
        const r = await api.batchRemoveMembers({
          groupOpenid: gid,
          memberOpenids: ids,
          reason: String(args.reason || ''),
        });
        if (!r || r.ok !== true) {
          return apiErrorResult(r && r.error ? r.error : { hint: '踢人失败' }, { action: 'kick', count: 0 });
        }
        return { ok: true, action: 'kick', count: ids.length };
      }

      return { ok: false, error: 'action 只能是 list / approve / decline / kick', kind: 'bad_param' };
    },
  });
}
