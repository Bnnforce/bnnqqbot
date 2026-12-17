/**
 * tools/official-api — 官方 OpenAPI 能力工具（群信息 / 撤回 / 禁言）
 *
 * 协议细节全在 base/qq-api.js（结构化错误 + 缓存 + RFC3339 禁言时间），
 * 这里只做参数校验、调用者门禁、管理员能力预检与结果投影。
 *
 * 权限事实：
 *   · 群信息需白名单（11253）
 *   · 禁言 / 撤回需机器人是群管理员（11703），且对应权限开关打开（40103011/40103012）
 *   · 禁言只能操作普通成员（40103004），到期时间必须 RFC3339（40103009）
 *
 * 门禁（v2.5.0 起）：
 *   禁言、撤回是管理类操作 —— 只有主人能发起（规则 00-安全规则 P0C）。
 *   调用者身份来自真实会话记录（exec.agent → turnCaller），不信任模型传参。
 *   机器人自身权限由 adminPreflight 提前检查，给出准确原因而不是笼统"失败"。
 *
 * @module dsh-bnnqqbot/base/tools/official-api
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertId } from '../valid.js';
import {
  resolveActor,
  ownerGuard,
  resolveGroupId,
  adminPreflight,
  apiErrorResult,
  gateErrorResult,
  gateOfDeps,
} from './actor.js';

/**
 * 群信息。
 *
 * @param {{getApi:Function, getCaller:Function, isOwner:Function}} deps
 */
export function makeGroupInfoTool(deps) {
  return defineTool({
    name: 'qqbot_group_info',
    description: '查询 QQ 群基本信息（群名、简介、人数、标签）。group_id 不填则查当前群。需要机器人有白名单权限，无权限时返回准确原因。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（不填则用当前会话所在的群）' },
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
          kind: { type: 'string', description: '失败分类（whitelist / not_ready / ...）' },
          code: { type: 'integer', description: '平台业务错误码' },
        },
      },
      render(_args, v) {
        if (!v.ok) return [{ type: 'text', text: '群信息拿不到：' + (v.error || '未知原因') }];
        const bits = [v.name || '（无名）', v.memberCount ? v.memberCount + ' 人' : '', v.category || '', (v.tags || []).join(' / ')].filter(Boolean);
        return [{ type: 'text', text: bits.join(' · ') }];
      },
    },
    async execute(args, exec) {
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪（机器人尚未连接）', kind: 'not_ready' };
      let gid;
      try {
        gid = resolveGroupId(deps, exec, args?.group_id);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param' };
      }
      const r = await api.groupInfo(gid);
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '官方群信息接口不可用' }, { name: '', memberCount: 0 });
      }
      const info = r.data || {};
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
 * 默认锚点（不填 message_id 时）：
 *   1. 触发本轮的那条用户消息（turnCaller.msgId）
 *   2. 该会话最近缓存的一条入站消息 id
 * 机器人自己发的消息 id 目前不落缓存，要撤回自己刚发的消息请显式传 message_id。
 *
 * @param {{getApi:Function, getCaller:Function, getLastMsgId:Function, isOwner:Function}} deps
 */
export function makeRecallTool(deps) {
  return defineTool({
    name: 'qqbot_recall',
    description: '撤回一条消息。只有主人能发起；发出超过 2 分钟不可撤回；撤回他人消息需机器人是群管理员且对应权限已打开。message_id 不填则撤回触发本轮的那条消息。',
    parameters: {
      scope: { type: 'string', enum: ['group', 'c2c'], description: '群聊还是单聊（不填则用当前会话）' },
      target_id: { type: 'string', description: '群 openid 或用户 openid（不填则用当前会话）' },
      message_id: { type: 'string', description: '要撤回的消息 id；不填则撤回触发本轮的那条消息' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          messageId: { type: 'string', description: '实际撤回的消息 id' },
          error: { type: 'string' },
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, v) {
        if (v.ok) return [{ type: 'text', text: '已撤回一条消息。' }];
        return [{ type: 'text', text: '撤回失败：' + (v.error || '未知原因') }];
      },
    },
    async execute(args, exec) {
      const gate = ownerGuard(deps, exec, '撤回');
      if (!gate.ok) return gateErrorResult(gate);
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪（机器人尚未连接）', kind: 'not_ready' };

      const caller = gate.caller || resolveActor(deps, exec);
      const scope = args?.scope === 'c2c' || args?.scope === 'group'
        ? args.scope
        : (caller && caller.scope === 'c2c' ? 'c2c' : 'group');
      const targetRaw = String(args?.target_id ?? '').trim();
      const targetId = targetRaw
        ? assertId(targetRaw, 'target_id')
        : String(caller && caller.targetId ? caller.targetId : '');
      if (!targetId) {
        return { ok: false, error: '缺 target_id（当前会话拿不到目标，请显式给出群/用户 openid）', kind: 'bad_param' };
      }

      let messageId = String(args?.message_id ?? '').trim();
      // 规则参数：撤回默认锚点（默认开启；关闭后必须显式给 message_id）
      if (!messageId && gateOfDeps(deps, 'params.recallAnchor') !== false) {
        try { messageId = String(deps.getLastMsgId?.(exec?.agent) ?? '').trim(); } catch { messageId = ''; }
      }
      if (!messageId) {
        const anchorOff = gateOfDeps(deps, 'params.recallAnchor') === false;
        return {
          ok: false,
          error: anchorOff
            ? '默认撤回锚点已在规则里关闭，请显式传 message_id'
            : '没有可撤回的消息 id（本轮消息没有缓存锚点，请显式传 message_id）',
          kind: 'no_anchor',
        };
      }

      const r = await api.recall({ scope, targetId, messageId });
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '撤回失败' }, { messageId });
      }
      return { ok: true, messageId };
    },
  });
}

/**
 * 禁言 / 解禁。
 *
 * @param {{getApi:Function, getCaller:Function, isOwner:Function}} deps
 */
export function makeMuteTool(deps) {
  return defineTool({
    name: 'qqbot_mute',
    description: '禁言或解禁群成员。只有主人能发起；机器人需是群管理员；单次最多 20 人，最长 30 天。group_id 不填则用当前群。',
    parameters: {
      group_id: { type: 'string', description: '群 openid（不填则用当前会话所在的群）' },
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
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, v) {
        if (!v.ok) return [{ type: 'text', text: '操作失败：' + (v.error || '未知原因') }];
        return [{ type: 'text', text: '已处理 ' + (v.count || 0) + ' 人。' }];
      },
    },
    async execute(args, exec) {
      const gate = ownerGuard(deps, exec, '禁言/解禁');
      if (!gate.ok) return gateErrorResult(gate);
      const api = deps.getApi?.();
      if (!api) return { ok: false, error: '官方接口门面未就绪（机器人尚未连接）', kind: 'not_ready' };

      let gid;
      try {
        gid = resolveGroupId(deps, exec, args?.group_id);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e), kind: 'bad_param' };
      }
      const ids = Array.isArray(args?.member_ids) ? args.member_ids.map(String).filter(Boolean).slice(0, 20) : [];
      if (ids.length === 0) return { ok: false, error: '缺 member_ids', kind: 'bad_param' };
      const mute = args?.op !== 'unmute';
      // 规则参数：默认/最长禁言分钟数（面板「规则」Tab 可调，默认 10 / 43200）
      const defaultMin = Number(gateOfDeps(deps, 'params.muteDefaultMinutes')) || 10;
      const maxMin = Number(gateOfDeps(deps, 'params.muteMaxMinutes')) || 30 * 24 * 60;
      const minutes = Math.min(Math.max(Number(args?.minutes) || defaultMin, 1), maxMin);
      const expireAt = mute ? Date.now() + minutes * 60 * 1000 : 0;

      // 管理员能力预检：能提前给出 11703 / 40103011 / 40103012 的准确原因；
      // 预检拿不到（网络/白名单）不阻断，以平台真实返回为准。
      const pre = await adminPreflight(api, gid, 'admin', deps);
      if (!pre.ok) return apiErrorResult(pre.error, { count: 0 });

      const r = await api.muteMembers({
        groupOpenid: gid,
        members: ids.map((openid) => ({
          openid,
          op: mute ? 'add' : 'del',
          ...(mute ? { expireAt } : {}),
        })),
      });
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '禁言失败' }, { count: 0 });
      }
      return { ok: true, count: ids.length };
    },
  });
}
