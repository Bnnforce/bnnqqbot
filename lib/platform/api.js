/**
 * platform/api — 平台 API 门面（把 QQ 官方工具的能力映射到各平台适配器）
 *
 * 为什么需要：基础工具（qqbot_group_info / qqbot_recall / qqbot_mute / qqbot_user_info /
 * qqbot_bot_state）当年只认 base.qqApi（QQ 官方 OpenAPI）。多平台并存后，OneBot 会话里
 * 调这些工具会打到 QQ 官方接口（平台不对、必然失败）。这里按「当前平台」给统一门面：
 *   · 返回值形状与 lib/base/qq-api.js 一致（{ok:true,data} / {ok:false,error}），
 *     工具层不用改分支；
 *   · 不支持的能力返回可读原因（kind='unsupported'），不假装成功；
 *   · 平台原始错误带 retcode/kind/hint，排查时能看出是 OneBot 返回的还是网络问题。
 *
 * @module dsh-bnnqqbot/platform/api
 */

/** 结构化失败（与 qq-api 的 error 形状一致：hint/kind/code） */
function fail(hint, kind = 'unsupported', extra = {}) {
  return { ok: false, error: { hint: String(hint), kind, ...extra } };
}

function errOf(e) {
  const message = String(e && e.message ? e.message : e).slice(0, 220);
  const code = Number(e && e.retcode) || 0;
  return { hint: message, kind: 'platform', ...(code ? { code } : {}) };
}

/** 与 lib/base/qq-api.js adminCapabilities 同形（避免跨层 import 官方 SDK 门面） */
function adminCaps(state = {}) {
  const role = String(state.member_role || 'member');
  const perms = Array.isArray(state.admin_permissions) ? state.admin_permissions : [];
  const map = {};
  for (const p of perms) if (p && p.permission) map[String(p.permission)] = p.group_authorized === true;
  const isOwner = role === 'owner';
  const isAdmin = role === 'admin' || isOwner;
  return {
    role,
    isAdmin,
    isOwner,
    canRemoveMember: isOwner || (isAdmin && map.remove_member === true),
    canRecallOthers: isOwner || (isAdmin && map.recall_others_message === true),
    canAtAll: isOwner || (isAdmin && map.at_all_members === true),
    permissions: map,
  };
}

/**
 * 造某个平台的 API 门面。
 *
 * @param {{adapter?:object, platform?:string, config?:object, logger?:object}} p
 */
export function createPlatformApi({ adapter = null, platform = '', config = {}, logger = null } = {}) {
  const platformId = String(platform || '');
  const isOneBot = platformId === 'onebot11';
  const health = () => {
    try { return (adapter && typeof adapter.health === 'function' ? adapter.health() : {}) || {}; } catch { return {}; }
  };
  const selfId = () => String(health().selfId || config?.selfId || config?.appId || '').trim();
  const call = async (action, params) => {
    if (!adapter || typeof adapter.call !== 'function') throw new Error('当前平台适配器不支持主动 API');
    return adapter.call(action, params);
  };
  const onebotOnly = () => (isOneBot ? null : fail('当前平台没有这个管理接口（仅 QQ 官方 / OneBot 实现）', 'unsupported'));

  const api = {
    platform: platformId,
    adapter,
    selfId,
    health,

    /** 群信息：OneBot get_group_info → 官方 groupInfo 数据形状 */
    async groupInfo(groupId) {
      if (isOneBot) {
        const id = String(groupId || '');
        if (!id) return fail('缺 group_id', 'bad_param');
        try {
          const info = (await adapter.getGroupInfo(id)) || {};
          return {
            ok: true,
            data: {
              group_name: String(info.group_name ?? info.groupName ?? ''),
              group_member_num: Number(info.member_count ?? info.memberCount) || 0,
              max_member_count: Number(info.max_member_count) || 0,
              group_class_text: '',
              group_tags: [],
              raw: info,
            },
          };
        } catch (e) { return { ok: false, error: errOf(e) }; }
      }
      return onebotOnly();
    },

    /** 群名（标题服务用；拿不到返回空串，与其他门面一致） */
    async groupName(groupId) {
      const r = await api.groupInfo(groupId);
      return r.ok ? String(r.data?.group_name ?? '').trim() : '';
    },

    /** 机器人在群内状态：OneBot 用 get_group_member_info(self) 的 role 映射 */
    async botState(groupId) {
      if (isOneBot) {
        const id = String(groupId || '');
        if (!id) return fail('缺 group_id', 'bad_param');
        try {
          const info = (await adapter.getGroupInfo(id)) || {};
          const me = selfId();
          let role = 'member';
          if (me) {
            try {
              const member = (await adapter.getGroupMemberInfo(id, me, true)) || {};
              role = String(member.role || 'member');
            } catch { /* 拿不到成员信息按普通成员处理（预检不阻断，以真实操作结果为准） */ }
          }
          const admin = role === 'admin' || role === 'owner';
          return {
            ok: true,
            data: {
              group_id: id,
              group_name: String(info.group_name ?? ''),
              member_role: role,
              admin_permissions: [
                { permission: 'remove_member', group_authorized: admin },
                { permission: 'recall_others_message', group_authorized: admin },
                { permission: 'at_all_members', group_authorized: admin },
              ],
              allow_proactive_msg: true,
            },
          };
        } catch (e) { return { ok: false, error: errOf(e) }; }
      }
      return onebotOnly();
    },

    /** 管理员预检：与 qq-api adminCheck 同形（known=false 时上层不阻断） */
    async adminCheck(groupId) {
      const s = await api.botState(groupId);
      if (!s.ok) return { known: false, error: s.error };
      const caps = adminCaps(s.data);
      return { known: true, state: s.data, ...caps };
    },

    /** 用户信息：OneBot get_stranger_info */
    async userInfo(userId) {
      if (!isOneBot) return onebotOnly();
      const id = String(userId || '');
      if (!id) return fail('缺 user_id', 'bad_param');
      try {
        const info = (await adapter.getStrangerInfo(id)) || {};
        const nickname = String(info.nickname ?? info.card ?? '');
        return { ok: true, data: { nickname, username: nickname, avatar: String(info.avatar || info.avatar_url || ''), raw: info } };
      } catch (e) { return { ok: false, error: errOf(e) }; }
    },

    /** 撤回：delete_msg */
    async recall({ scope, targetId, messageId } = {}) {
      if (!adapter) return fail('平台适配器未就绪', 'not_ready');
      const mid = String(messageId || '');
      if (!mid) return fail('缺 message_id', 'bad_param');
      try {
        await adapter.recall({ scope: scope === 'c2c' ? 'private' : scope, targetId: String(targetId || '') }, mid);
        return { ok: true, data: { via: 'adapter' } };
      } catch (e) { return { ok: false, error: errOf(e) }; }
    },

    /** 禁言/解禁：set_group_ban（duration 秒；0 = 解禁） */
    async muteMembers({ groupOpenid, members } = {}) {
      if (!isOneBot) return onebotOnly();
      const gid = String(groupOpenid || '');
      const list = Array.isArray(members) ? members.slice(0, 20) : [];
      if (!gid || list.length === 0) return fail('缺 group_id 或 members', 'bad_param');
      const results = [];
      for (const m of list) {
        const openid = String(m?.openid || m?.openId || '').trim();
        if (!openid) { results.push({ openid: '', ok: false, error: { hint: '缺 openid', kind: 'bad_param' } }); continue; }
        const op = m?.op === 'del' ? 'del' : 'add';
        const duration = op === 'del' ? 0 : Math.max(1, Math.round(((Number(m?.expireAt) || (Date.now() + 600000)) - Date.now()) / 1000));
        try {
          await adapter.setGroupBan(gid, openid, duration);
          results.push({ openid, ok: true, duration });
        } catch (e) { results.push({ openid, ok: false, error: errOf(e) }); }
      }
      const failed = results.filter((r) => r.ok !== true);
      if (failed.length > 0) {
        return {
          ok: false,
          error: {
            hint: '部分成员操作失败：' + failed.slice(0, 3).map((f) => String(f.openid).slice(-8) + ' ' + f.error.hint).join('；'),
            kind: 'partial',
            code: Number(failed[0].error.code) || 0,
          },
          data: { results },
        };
      }
      return { ok: true, data: { results } };
    },

    /** 群成员列表：get_group_member_list */
    async groupMembers({ groupOpenid } = {}) {
      if (!isOneBot) return onebotOnly();
      const gid = String(groupOpenid || '');
      if (!gid) return fail('缺 group_id', 'bad_param');
      try {
        const list = await adapter.getGroupMemberList(gid);
        return { ok: true, data: { members: Array.isArray(list) ? list : [] } };
      } catch (e) { return { ok: false, error: errOf(e) }; }
    },

    /** 禁言状态：OneBot 标准没有该查询接口 */
    async muteStatus() { return onebotOnly() || fail('OneBot v11 没有群禁言状态查询接口', 'unsupported'); },

    /** 入群申请列表：OneBot 走 request 事件推送，没有列表接口 */
    async joinRequests() {
      return onebotOnly() || fail('OneBot v11 没有入群申请列表接口：申请会以 request 事件推送，可在「平台 → 日志」查看', 'unsupported');
    },

    /** 审批入群：set_group_add_request（flag 来自 request 事件） */
    async approveJoin({ groupOpenid, op, joinRequestId, rejectReason } = {}) {
      if (!isOneBot) return onebotOnly();
      const flag = String(joinRequestId || '').trim();
      if (!flag) return fail('缺 request flag：OneBot 审批需要事件里的 flag，不能在列表里点选', 'bad_param');
      try {
        await adapter.setGroupAddRequest(flag, 'add', op !== 'decline', String(rejectReason || ''));
        return { ok: true, data: {} };
      } catch (e) { return { ok: false, error: errOf(e) }; }
    },

    /** 批量踢人：set_group_kick */
    async batchRemoveMembers({ groupOpenid, memberOpenids } = {}) {
      if (!isOneBot) return onebotOnly();
      const gid = String(groupOpenid || '');
      const ids = Array.isArray(memberOpenids) ? memberOpenids.slice(0, 20) : [];
      if (!gid || ids.length === 0) return fail('缺 group_id 或 member_openids', 'bad_param');
      const results = [];
      for (const id of ids) {
        try { await adapter.setGroupKick(gid, String(id), false); results.push({ openid: String(id), ok: true }); }
        catch (e) { results.push({ openid: String(id), ok: false, error: errOf(e) }); }
      }
      const failed = results.filter((r) => r.ok !== true);
      if (failed.length > 0) {
        return { ok: false, error: { hint: '部分成员移除失败：' + failed.map((f) => f.error.hint).slice(0, 2).join('；'), kind: 'partial' }, data: { results } };
      }
      return { ok: true, data: { results } };
    },

    /** 全局菜单：OneBot 没有对应接口 */
    async menuGet() { return onebotOnly() || fail('OneBot v11 没有全局自定义菜单接口', 'unsupported'); },
    async menuSet() { return onebotOnly() || fail('OneBot v11 没有全局自定义菜单接口', 'unsupported'); },

    /** 诊断 */
    async diagnostics() { return { platform: platformId, health: health() }; },
    clear() { /* 平台门面不做缓存 */ },
  };
  return api;
}

export default { createPlatformApi };
