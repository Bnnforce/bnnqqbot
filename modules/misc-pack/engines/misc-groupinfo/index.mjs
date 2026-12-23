/**
 * misc-groupinfo — 本群信息（只读）
 *
 * 命令：/群信息（别名 群资料 / groupinfo）；/成员 <昵称或 openid> 查本群成员台账。
 * 能力来自 base.apiForPlatform：QQ 官方走 groupInfo/botState；OneBot 适配到 get_group_info/get_group_member_info。
 * 平台不支持或未就绪时给出可读原因，不假装成功。
 */

function roleLabel(role) {
  const r = String(role || 'member');
  if (r === 'owner') return '群主';
  if (r === 'admin') return '管理员';
  return '普通成员';
}

export default {
  id: 'misc-groupinfo',
  name: '群信息',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['群信息', '群资料', 'groupinfo'],
      description: '查看本群信息：群名、成员数、机器人在群里的身份（只读）',
      async run(p) {
        const gid = String(p?.groupId || '').trim();
        if (!gid) return '群信息只能在群里看。';
        const platform = String(p?.platform || '');
        let api = null;
        try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(platform) : null; } catch { api = null; }
        if (!api || typeof api.groupInfo !== 'function') return '当前平台接口未就绪，稍后再试。';
        let info = null;
        try { info = await api.groupInfo(gid); } catch (e) { return '获取群信息失败：' + (e instanceof Error ? e.message : String(e)); }
        if (!info || info.ok !== true) {
          const hint = info && info.error && (info.error.hint || info.error.message) ? String(info.error.hint || info.error.message) : '未知原因';
          return '获取群信息失败：' + hint;
        }
        const d = info.data && typeof info.data === 'object' ? info.data : {};
        const lines = ['**👥 群信息**', ''];
        lines.push('群名称：' + (String(d.group_name || '').trim() || '（未知）'));
        const count = Number(d.group_member_num) || 0;
        const max = Number(d.max_member_count) || 0;
        lines.push('成员数：' + count + (max > 0 ? ' / ' + max : ''));
        lines.push('群 ID：' + gid);
        try {
          if (typeof api.botState === 'function') {
            const st = await api.botState(gid);
            if (st && st.ok === true) lines.push('机器人身份：' + roleLabel(st.data && st.data.member_role));
          }
        } catch { /* 身份拿不到不影响群信息展示 */ }
        return lines.join('\n');
      },
    });

    ctx.command({
      name: ['成员', 'member', '查成员'],
      description: '查本群成员资料：/成员 昵称或openid（返回昵称、openid、发言数与最近活跃）',
      async run(p) {
        const gid = String(p?.groupId || '').trim();
        if (!gid) return '成员资料只能在群里看。';
        const raw = String(p?.args || '').trim().replace(/^@/, '');
        if (!raw) return '用法：/成员 昵称或openid（例如 /成员 小明）';
        let members = {};
        try {
          const t = ctx.base.kinds.members.readMembers(ctx.base.deps, gid);
          members = t && t.members && typeof t.members === 'object' ? t.members : {};
        } catch { members = {}; }
        const entries = Object.entries(members);
        const hitOpenid = members[raw] && members[raw].left !== true ? [[raw, members[raw]]] : [];
        const wanted = raw.toLowerCase();
        const byName = entries.filter(([, v]) => v && String(v.name ?? '').trim().toLowerCase() === wanted);
        const hits = hitOpenid.length > 0 ? hitOpenid : byName;
        if (hits.length === 0) return '本群没有找到「' + raw + '」（按群昵称或 openid 查）。';
        if (hits.length > 1) {
          const list = hits.slice(0, 5).map(([id, v]) => '· ' + (String(v.name || '').trim() || '（无名）') + ' — ' + id);
          return ['本群有多位匹配「' + raw + '」，请用 openid 指定：', ''].concat(list).join('\n');
        }
        const [id, v] = hits[0];
        const left = v && v.left === true;
        const lines = ['**👤 成员资料**', ''];
        lines.push('昵称：' + (String(v.name || '').trim() || '（未知）'));
        lines.push('OpenID：' + id);
        lines.push('发言：' + (Number(v.messageCount) || 0) + ' 条');
        const seen = Number(v.lastSeenAt) || 0;
        if (seen > 0) {
          const d = new Date(seen);
          lines.push('最近活跃：' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
        }
        lines.push('状态：' + (left ? '已退群' : '在群'));
        return lines.join('\n');
      },
    });
  },
};
