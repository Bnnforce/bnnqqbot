/**
 * misc-admin — 群管理指令（禁言/解禁）
 *
 * 命令：/禁言 <@ | 昵称 | openid> [分钟]（默认 10，最长 30 天）；/解禁 <@ | 昵称 | openid>；/踢 <@ | 昵称 | openid> [原因]；/撤回 [消息id]（引用消息后发命令）。
 * 仅主人（ctx.base.canManage）；机器人必须是群管理员（预检拿不到时不阻断，以平台真实返回为准）。
 * 能力走 base.apiForPlatform：QQ 官方 → muteMembers；OneBot → set_group_ban。
 */
import { parseAdminArgs, parseKickArgs, resolveMemberByName, looksLikeId, clampMinutes, MUTE_MAX_MIN } from './lib/parse.mjs';

function errHint(r, fallback) {
  const e = r && r.error;
  if (e && typeof e === 'object') return String(e.hint || e.message || e.code || fallback);
  return String(e || fallback);
}

export default {
  id: 'misc-admin',
  name: '群管理',
  version: '1.0.0',

  register(ctx) {
    const quiet = () => '当前平台接口未就绪，稍后再试。';

    function canManage(p) {
      try { return ctx.base.canManage(String(p?.senderId || ''), String(p?.platform || '')) === true; } catch { return false; }
    }

    async function resolveTarget(p, targetRaw) {
      const gid = String(p?.groupId || '');
      let members = {};
      try {
        const t = ctx.base.kinds.members.readMembers(ctx.base.deps, gid);
        members = t && t.members && typeof t.members === 'object' ? t.members : {};
      } catch { members = {}; }
      const raw = String(targetRaw || '').trim().replace(/^@/, '');
      if (members[raw] && members[raw].left !== true) return { ok: true, openid: raw, name: String(members[raw].name || '') };
      if (looksLikeId(raw)) return { ok: true, openid: raw, name: (members[raw] && members[raw].name) || raw };
      return resolveMemberByName(members, raw);
    }

    async function runMute(p, unmute) {
      const gid = String(p?.groupId || '').trim();
      if (!gid) return '这个命令只能在群里用。';
      if (!canManage(p)) return '这个命令只有主人能让我做。';
      const parsed = parseAdminArgs(p?.args, p?.message);
      if (!parsed.ok) return parsed.error;
      const target = await resolveTarget(p, parsed.targetRaw);
      if (!target.ok) return target.error;
      const platform = String(p?.platform || '');
      let api = null;
      try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(platform) : null; } catch { api = null; }
      if (!api || typeof api.muteMembers !== 'function') return quiet();
      // 机器人权限预检：明确不是管理员时直接说明；预检失败不阻断（以真实调用为准）
      try {
        if (typeof api.botState === 'function') {
          const st = await api.botState(gid);
          if (st && st.ok === true) {
            const role = String(st.data && st.data.member_role || 'member');
            if (role !== 'admin' && role !== 'owner') return '我现在不是群管理员，不能' + (unmute ? '解禁' : '禁言') + '人。';
          }
        }
      } catch { /* 预检失败按真实调用 */ }
      const minutes = unmute ? 0 : clampMinutes(parsed.minutes);
      const item = { openid: target.openid, op: unmute ? 'del' : 'add' };
      if (!unmute) item.expireAt = Date.now() + minutes * 60 * 1000;
      let r = null;
      try { r = await api.muteMembers({ groupOpenid: gid, members: [item] }); }
      catch (e) { return (unmute ? '解禁' : '禁言') + '失败：' + (e instanceof Error ? e.message : String(e)); }
      if (!r || r.ok !== true) return (unmute ? '解禁' : '禁言') + '失败：' + errHint(r, '平台没有返回成功');
      const who = target.name && target.name !== target.openid ? target.name : String(target.openid).slice(-8);
      return unmute ? ('🔓 已解禁：' + who) : ('🔇 已禁言：' + who + '（' + minutes + ' 分钟，最长 ' + MUTE_MAX_MIN + ' 分钟）');
    }

    ctx.command({
      name: ['禁言', 'mute'],
      ownerOnly: true,
      description: '禁言群成员（仅主人；机器人需是管理员）：/禁言 @某人 10  或  /禁言 昵称 10（默认 10 分钟，最长 30 天）',
      async run(p) { return runMute(p, false); },
    });
    ctx.command({
      name: ['解禁', 'unmute'],
      ownerOnly: true,
      description: '解除群成员禁言（仅主人；机器人需是管理员）：/解禁 @某人  或  /解禁 昵称',
      async run(p) { return runMute(p, true); },
    });

    async function runKick(p) {
      const gid = String(p?.groupId || '').trim();
      if (!gid) return '这个命令只能在群里用。';
      if (!canManage(p)) return '这个命令只有主人能让我做。';
      const parsed = parseKickArgs(p?.args, p?.message);
      if (!parsed.ok) return parsed.error;
      const target = await resolveTarget(p, parsed.targetRaw);
      if (!target.ok) return target.error;
      const platform = String(p?.platform || '');
      let api = null;
      try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(platform) : null; } catch { api = null; }
      if (!api || typeof api.batchRemoveMembers !== 'function') return quiet();
      // 管理员/权限预检：明确没有移除成员权限时直接说明；预检失败不阻断
      try {
        if (typeof api.adminCheck === 'function') {
          const pre = await api.adminCheck(gid);
          if (pre && pre.known === true && pre.canRemoveMember !== true) return '我现在不能踢人（需要群管理员且开启「移除群成员」权限）。';
        } else if (typeof api.botState === 'function') {
          const st = await api.botState(gid);
          if (st && st.ok === true) {
            const role = String(st.data && st.data.member_role || 'member');
            if (role !== 'admin' && role !== 'owner') return '我现在不是群管理员，不能踢人。';
          }
        }
      } catch { /* 预检失败按真实调用 */ }
      let r = null;
      try { r = await api.batchRemoveMembers({ groupOpenid: gid, memberOpenids: [target.openid], reason: parsed.reason }); }
      catch (e2) { return '踢人失败：' + (e2 instanceof Error ? e2.message : String(e2)); }
      if (!r || r.ok !== true) return '踢人失败：' + errHint(r, '平台没有返回成功');
      const who = target.name && target.name !== target.openid ? target.name : String(target.openid).slice(-8);
      return '👢 已移出群聊：' + who + (parsed.reason ? '（原因：' + parsed.reason + '）' : '');
    }

    ctx.command({
      name: ['踢', 'kick', '踢人'],
      ownerOnly: true,
      description: '踢出群成员（仅主人；机器人需是管理员且有移除成员权限）：/踢 @某人 [原因]  或  /踢 昵称 [原因]',
      async run(p) { return runKick(p); },
    });

    ctx.command({
      name: ['撤回', 'recall'],
      ownerOnly: true,
      description: '撤回一条消息（仅主人；引用要撤回的消息后发 /撤回，或 /撤回 <消息id>；超过 2 分钟撤回会失败）',
      async run(p) {
        if (!canManage(p)) return '这个命令只有主人能让我做。';
        const scope = p?.scope === 'c2c' ? 'c2c' : 'group';
        const targetId = String(scope === 'group' ? (p?.groupId || '') : (p?.peerId || '')).trim();
        if (!targetId) return '当前拿不到会话目标，无法撤回。';
        let messageId = String(p?.args || '').trim().split(/\s+/)[0] || '';
        // 引用消息后 /撤回：QQ 官方的 quote.entry 里带被引用消息的 messageId（store 命中时才有）
        if (!messageId) {
          const q = p?.state && p.state.quote;
          const entry = q && typeof q === 'object' ? q.entry : null;
          if (entry && typeof entry === 'object' && entry.messageId) messageId = String(entry.messageId);
        }
        if (!messageId) return '要撤回哪条？引用那条消息再发 /撤回，或 /撤回 <消息id>。';
        let api = null;
        try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(String(p?.platform || '')) : null; } catch { api = null; }
        if (!api || typeof api.recall !== 'function') return quiet();
        let r = null;
        try { r = await api.recall({ scope, targetId, messageId }); }
        catch (e2) { return '撤回失败：' + (e2 instanceof Error ? e2.message : String(e2)); }
        if (!r || r.ok !== true) return '撤回失败：' + errHint(r, '平台没有返回成功');
        return '🧹 已撤回消息' + (scope === 'group' ? '（群 ' + targetId.slice(-8) + '）' : '');
      },
    });
  },
};
