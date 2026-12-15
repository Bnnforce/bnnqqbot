/**
 * tools/official-api — 官方 OpenAPI 能力工具
 *
 * 这些能力官方都有接口，插件只做「工具壳」把它交给模型，
 * 协议细节全在 base/qq-api.js（薄封装），不重复实现。
 *
 *   qqbot_group_info    群信息（群名/人数/简介）
 *   qqbot_recall        撤回消息
 *   qqbot_mute          禁言 / 解禁
 *
 * 权限事实：群信息需白名单（11253），禁言需机器人是群管理员。
 * 无权限时工具返回可读原因，不抛错。
 *
 * @module dsh-bnnqqbot/base/tools/official-api
 */
import { defineTool } from '@deepseek-ai/dsh-tools';

/**
 * 群信息。
 *
 * @param {{getApi:Function}} deps
 */
export function makeGroupInfoTool(deps) {
  return defineTool({
    name: 'qqbot_group_info',
    description: '查询 QQ 群基本信息（群名、简介、人数、标签）。需要机器人有白名单权限，无权限时返回原因。',
    parameters: {
      group_id: { type: 'string', required: true, description: '群 openid' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          name: { type: 'string', description: '群名' },
          memberCount: { type: 'integer', description: '群成员数' },
          category: { type: 'string', description: '群分类' },
          tags: { type: 'array', items: { type: 'string' }, description: '群标签' },
          error: { type: 'string', description: '拿不到时的原因' },
        },
      },
      render(_args, v) {
        if (!v.ok) return [{ type: 'text', text: '群信息拿不到：' + (v.error || '未知原因') }];
        const bits = [v.name || '（无名）', v.memberCount ? v.memberCount + ' 人' : '', v.category || '', (v.tags || []).join(' / ')].filter(Boolean);
        return [{ type: 'text', text: bits.join(' · ') }];
      },
    },
    async execute(args) {
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪（机器人尚未连接）' };
      const info = await api.groupInfo(String(args?.group_id ?? ''));
      if (!info) {
        return {
          ok: false,
          error: '官方群信息接口不可用：可能未获白名单权限（错误码 11253），或机器人未连接。'
            + '可改用 read_status / read_members 从本地台账推断。',
        };
      }
      return {
        ok: true,
        name: String(info.group_name ?? ''),
        memberCount: Number(info.group_member_num) || 0,
        category: String(info.group_class_text ?? ''),
        tags: Array.isArray(info.group_tags) ? info.group_tags.map(String) : [],
      };
    },
  });
}

/**
 * 撤回消息。
 *
 * @param {{getApi:Function, getLastMsgId:Function}} deps
 */
export function makeRecallTool(deps) {
  return defineTool({
    name: 'qqbot_recall',
    description: '撤回一条机器人或群成员的消息。发出超过 2 分钟不可撤回；撤回他人消息需机器人是群管理员。',
    parameters: {
      scope: { type: 'string', enum: ['group', 'c2c'], required: true, description: '群聊还是单聊' },
      target_id: { type: 'string', required: true, description: '群 openid 或用户 openid' },
      message_id: { type: 'string', description: '要撤回的消息 id；不填则撤回本条回复对应的原消息' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          error: { type: 'string' },
        },
      },
      render(_args, v) {
        return [{ type: 'text', text: v.ok ? '已撤回一条消息。' : '撤回失败：' + (v.error || '未知原因') }];
      },
    },
    async execute(args) {
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪' };
      const messageId = String(args?.message_id ?? '') || String(deps.getLastMsgId?.() ?? '');
      if (!messageId) return { ok: false, error: '没有可撤回的消息 id' };
      const r = await api.recall({
        scope: args?.scope === 'c2c' ? 'c2c' : 'group',
        targetId: String(args?.target_id ?? ''),
        messageId,
      });
      if (r === null) return { ok: false, error: '撤回失败：超 2 分钟消息不可撤回，或机器人无管理员权限' };
      return { ok: true };
    },
  });
}

/**
 * 禁言 / 解禁。
 *
 * @param {{getApi:Function}} deps
 */
export function makeMuteTool(deps) {
  return defineTool({
    name: 'qqbot_mute',
    description: '禁言或解禁群成员。机器人需是群管理员；单次最多 20 人，最长 30 天。',
    parameters: {
      group_id: { type: 'string', required: true, description: '群 openid' },
      member_ids: { type: 'array', items: { type: 'string' }, required: true, description: '要操作的成员 openid 列表（最多 20 个）' },
      op: { type: 'string', enum: ['mute', 'unmute'], required: true, description: 'mute=禁言，unmute=解禁' },
      minutes: { type: 'integer', description: '禁言分钟数，不填默认 10 分钟，上限 30 天' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          count: { type: 'integer', description: '操作人数' },
          error: { type: 'string' },
        },
      },
      render(_args, v) {
        if (!v.ok) return [{ type: 'text', text: '操作失败：' + (v.error || '未知原因') }];
        return [{ type: 'text', text: '已处理 ' + (v.count || 0) + ' 人。' }];
      },
    },
    async execute(args) {
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪' };
      const ids = Array.isArray(args?.member_ids) ? args.member_ids.map(String).slice(0, 20) : [];
      if (ids.length === 0) return { ok: false, error: '缺 member_ids' };
      const mute = args?.op !== 'unmute';
      const minutes = Math.min(Math.max(Number(args?.minutes) || 10, 1), 30 * 24 * 60);
      const expireAt = mute ? Date.now() + minutes * 60 * 1000 : 0;
      const r = await api.muteMembers({
        groupOpenid: String(args?.group_id ?? ''),
        members: ids.map((openid) => ({
          openid,
          op: mute ? 'add' : 'del',
          ...(mute ? { expireAt } : {}),
        })),
      });
      if (r === null) return { ok: false, error: '操作失败：机器人需是群管理员，且只能操作普通成员' };
      return { ok: true, count: ids.length };
    },
  });
}
