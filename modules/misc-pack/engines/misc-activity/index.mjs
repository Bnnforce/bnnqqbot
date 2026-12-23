/**
 * misc-activity — 群活跃统计
 *
 * 命令：/活跃榜 [N]（本群最活跃前 N）、/潜水榜 [N]（本群最少说话的人）
 * 工具：read_activity（模型查本群活跃度，不编造）
 * 数据：只读成员台账（基础层 kinds.members），不落新文件。
 */
import { rankMembers, relativeTime } from './lib/activity.mjs';

export default {
  id: 'misc-activity',
  name: '群活跃',
  version: '1.0.0',

  register(ctx) {
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');
    const membersOf = (gk) => {
      try { return ctx.base.kinds.members.readMembers(ctx.base.deps, gk); } catch { return { members: {} }; }
    };
    const needGroup = (p) => (p?.scope !== 'group' || !gkOf(p) || gkOf(p) === 'global') ? '这个命令只能在群里用。' : '';

    function lineOf(row, index) {
      const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : (index + 1) + '.';
      const when = relativeTime(row.lastSeenAt);
      return medal + ' ' + (row.name || row.openid.slice(0, 8)) + '　' + row.messageCount + ' 条' + (when ? '　·　' + when : '');
    }

    async function sendRank(p, { mode, limit }) {
      const gk = gkOf(p);
      const rank = rankMembers(membersOf(gk).members, { mode, limit });
      const isLurk = mode === 'lurk';
      if (rank.total === 0) return '本群还没有成员台账（有人发言后才会积累）。';
      if (isLurk) {
        const mine = rank.items.find((x) => String(x.openid) === String(p.senderId || ''));
        const body = [
          '**🐟 本群潜水榜（最少发言 ' + rank.items.length + ' 人）**',
          '',
          ...rank.items.map((row, i) => lineOf(row, i)),
          '',
          '共 ' + rank.total + ' 人 · 累计 ' + rank.totalMessages + ' 条' + (mine ? '　·　你排第 ' + (rank.items.indexOf(mine) + 1) + ' 名（' + mine.messageCount + ' 条）' : ''),
        ].join('\n');
        const sent = await ctx.base.play.sendCard(p, {
          title: '🐟 潜水榜',
          body,
          footer: '按成员台账的发言条数从少到多；没发过言的人也在里面。',
          buttons: [
            { text: '🔥 活跃榜', action: 'cmd:/活跃榜', style: 1 },
            { text: '💠 看积分', action: 'cmd:/积分', style: 0 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : body;
      }
      const mine = rank.items.find((x) => String(x.openid) === String(p.senderId || ''));
      const body = [
        '**🔥 本群活跃榜（前 ' + rank.items.length + ' 名）**',
        '',
        ...rank.items.map((row, i) => lineOf(row, i)),
        '',
        '共 ' + rank.total + ' 人 · 累计 ' + rank.totalMessages + ' 条' + (mine ? '　·　你排第 ' + (rank.items.indexOf(mine) + 1) + ' 名（' + mine.messageCount + ' 条）' : ''),
      ].join('\n');
      const sent = await ctx.base.play.sendCard(p, {
        title: '🔥 群活跃榜',
        body,
        footer: '按成员台账的发言条数排序（不含已退群）；多聊几句就能上榜。',
        buttons: [
          { text: '🐟 潜水榜', action: 'cmd:/潜水榜', style: 0 },
          { text: '🏆 积分榜', action: 'cmd:/排行榜', style: 0 },
        ],
        perRow: 2,
      });
      return sent.ok ? { kind: 'noop' } : body;
    }

    function parseLimit(raw) {
      const n = Number(String(raw || '').trim());
      return Number.isFinite(n) && n > 0 ? Math.min(20, Math.max(1, Math.floor(n))) : 10;
    }

    ctx.command({
      name: ['活跃榜', '活跃排行', 'active'],
      description: '本群活跃榜（按发言条数）；可带条数：/活跃榜 15（默认 10，最多 20）',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        return sendRank(p, { mode: 'top', limit: parseLimit(p?.args) });
      },
    });

    ctx.command({
      name: ['潜水榜', 'lurk'],
      description: '本群潜水榜（最少发言的人）；可带条数：/潜水榜 15（默认 10，最多 20）',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        return sendRank(p, { mode: 'lurk', limit: parseLimit(p?.args) });
      },
    });

    ctx.tool({
      name: 'read_activity',
      description: '读取本群活跃统计：最活跃或最少发言的成员（来自成员台账，不编造）。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填用当前会话所在群' },
          mode: { type: 'string', enum: ['top', 'lurk'], description: 'top=最活跃（默认），lurk=最少发言' },
          limit: { type: 'integer', description: '条数，默认 10，最多 20' },
        },
      },
      run: async (args, callCtx) => {
        const fromCaller = callCtx?.caller?.scope === 'group' ? String(callCtx.caller.targetId || '') : '';
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const mode = args?.mode === 'lurk' ? 'lurk' : 'top';
        const rank = rankMembers(membersOf(gk).members, { mode, limit: parseLimit(args?.limit) });
        return { ok: true, groupId: gk, mode, total: rank.total, active: rank.active, totalMessages: rank.totalMessages, items: rank.items };
      },
    });

    ctx.prompt({
      name: 'misc-activity:hint',
      text: '群里有活跃统计：/活跃榜、/潜水榜。被问到谁最活跃/谁在潜水时先用 read_activity 查真实台账，不要编造数字。',
    });
  },
};
