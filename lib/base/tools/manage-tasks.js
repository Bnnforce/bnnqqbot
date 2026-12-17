/**
 * manage-tasks.js — 任务中心管理（查 / 跑 / 配）
 *
 * list 人人可用（面板和模型都能看）；run / configure 只有主人能调。
 *
 * @module dsh-bnnbot/tools/manage-tasks
 */

import { defineTool } from '@deepseek-ai/dsh-tools';
import { canManageId, resolveRequestedBy } from './actor.js';

/**
 * 造工具。
 *
 * @param {{paths:object, registry:object, config?:object, scheduler:object}} deps
 */
export function makeManageTasksTool(deps) {
  // 管理准入：默认主人（配置 + 面板名单合并）；规则 gates.owner=anyone 时放开；空名单 fail-closed
  const isOwner = (id) => canManageId(deps, id);

  return defineTool({
    name: 'data_tasks',
    description: '任务中心：查看定时任务（周期/上次结果/下次时间）、立即执行、改开关或周期。run 与 configure 仅主人可用。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        description: 'list=查看；run=立即执行；configure=改开关/周期。',
      },
      requested_by: { type: 'string', required: true, description: '发起人 openid。' },
      id: { type: 'string', description: '任务 id（run / configure 时必填）。' },
      enabled: { type: 'boolean', description: 'configure 用：true 启用 / false 停用。' },
      every_ms: { type: 'integer', description: 'configure 用：周期（毫秒），不能小于任务下限。' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          tasks: {
            type: 'array',
            description: '任务列表（list 时返回）',
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {},
            },
          },
          result: { type: 'object', description: 'run 的结果', additionalProperties: true, properties: {} },
          error: { type: 'string' },
        },
      },
      render(_args, value) {
        if (!value.ok) return [{ type: 'text', text: '任务中心：' + (value.error || '失败') }];
        if (value.tasks) {
          const lines = value.tasks.map((t) => '· ' + t.id + '（' + t.label + '）' + (t.enabled ? ' 每 ' + Math.round(t.everyMs / 60000) + ' 分' : ' 已停') + (t.lastResult ? ' · 上次 ' + t.lastResult : ''));
          return [{ type: 'text', text: '任务（' + value.tasks.length + '）\n' + lines.join('\n') }];
        }
        return [{ type: 'text', text: '任务 ' + (value.value?.id || '') + '：' + (value.value?.ok ? 'ok' : '失败') + (value.value?.detail ? ' · ' + value.value.detail : '') }];
      },
    },
    async execute(args, exec) {
      const action = String(args.action || 'list');
      // 真实发起人：会话记录里的发送者优先（模型传的 requested_by 不可信）
      const actor = resolveRequestedBy(deps, exec, args);
      if (!isOwner(actor) && action !== 'list') {
        return { ok: false, error: '只有主人能操作任务中心' };
      }
      if (action === 'list') {
        return { ok: true, tasks: deps.scheduler.list() };
      }
      if (action === 'run') {
        const id = String(args.id || '');
        if (!id) return { ok: false, error: '需要 id' };
        const r = await deps.scheduler.runNow(id);
        return { ok: r.ok === true, result: r, error: r.ok ? undefined : (r.error || '执行失败') };
      }
      if (action === 'configure') {
        const id = String(args.id || '');
        if (!id) return { ok: false, error: '需要 id' };
        const patch = {};
        if (args.enabled !== undefined) patch.enabled = args.enabled === true;
        if (args.every_ms !== undefined) patch.everyMs = Number(args.every_ms);
        const r = deps.scheduler.configure(id, patch);
        return r.ok ? { ok: true, tasks: deps.scheduler.list() } : { ok: false, error: r.error };
      }
      return { ok: false, error: '未知 action：' + action };
    },
  });
}
