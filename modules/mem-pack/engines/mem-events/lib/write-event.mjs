/**
 * write-event — 记录一条人生事件（会写盘）
 *
 * @module dsh-bnnqqbot/tools/write-event
 */
import { appendEvent, assertId, gateOfDeps, isOwnerId, resolveRequestedBy, currentGroupIdOf } from './caps.mjs';

export function makeWriteEventTool(deps) {
  return {
    name: 'write_event',
    description: '记录一条群里的人生事件（如「某人要去考试」）。只记确有其事的事，不要编。仅主人可用。',
    parameters: {
      user_id: { type: 'string', required: true, description: '当事人 openid。' },
      group_id: { type: 'string', description: '群 openid；不填用当前会话所在的群。' },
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
    async execute(args, exec) {
      const uid = assertId(args.user_id, 'user_id');
      const gid = assertId(String(args.group_id ?? '').trim() || currentGroupIdOf(deps, exec), 'group_id');
      const summary = String(args.summary || '').trim();
      if (!summary) return { ok: false, error: '摘要不能为空' };
      // 门禁：events 是 system 类数据（程序维护）；模型要写必须主人发起。
      // 规则 gates.data=off 时放开；gates.data=registry/owner 都要求主人。
      // 真实发起人从会话记录取（模型传的 requested_by 不可信）。
      const dataGate = gateOfDeps(deps, 'gates.data');
      if (dataGate !== 'off') {
        const actor = resolveRequestedBy(deps, exec, args);
        if (!actor || !isOwnerId(deps, actor)) {
          return { ok: false, error: '事件记录只有主人能写' };
        }
      }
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
  };
}
