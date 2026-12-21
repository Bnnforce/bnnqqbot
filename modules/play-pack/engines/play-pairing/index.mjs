/**
 * play-pairing — 群内结缘
 *
 * 规则：每天可结缘一次，从群成员里抽一个人，按档位给缘分分与判词。
 * 候选人来自成员台账（基础层管道自动维护），不含自己和机器人。
 */
import { setCaps } from './lib/caps.mjs';
import { drawPairing, TIERS } from './lib/pairing.mjs';
import { makeReadPairingTool } from './lib/read-pairing.mjs';

export default {
  id: 'play-pairing',
  name: '群内结缘',
  version: '1.0.0',

  register(ctx) {
    // 阶段 5：结缘引擎与 read_pairing 工具从基础层迁入模块
    setCaps({
      kinds: ctx.base.kinds,
      points: ctx.base.points,
      personaMath: ctx.base.personaMath,
      valid: ctx.base.valid,
    });
    const pairingTools = [makeReadPairingTool({ ...ctx.base.deps, logger: ctx.logger })];

    /** 从成员台账取候选（排除自己和最近重复的人由 base 处理） */
    function candidatesOf(groupId, selfId) {
      try {
        // 台账形状：{版本, gid, members: {uid: {name, ...}}}
        const ledger = ctx.base.kinds.members.readMembers(ctx.base.deps, groupId);
        const table = ledger && ledger.members && typeof ledger.members === 'object' ? ledger.members : {};
        return Object.entries(table)
          .map(([openid, v]) => ({ openid, name: String(v && v.name ? v.name : '') }))
          .filter((m) => m.openid && m.openid !== selfId);
      } catch {
        return [];
      }
    }

    async function once({ userId, userName, groupId }) {
      if (!groupId) return '结缘只能在群里用。';
      const pool = candidatesOf(groupId, userId);
      const r = await drawPairing(ctx.base.deps, {
        groupId,
        fromUser: userId,
        candidates: pool,
        botId: '',
      });
      if (!r.ok) {
        if (r.reason === 'EMPTY') return '**本群还没有可以结缘的人**\n成员台账还没有数据，聊几句再来试试。';
        return '结缘失败：' + (r.error || r.reason || '未知原因');
      }
      const rec = r.record;
      // 统一版式：首行加粗「和谁 · 什么缘分」，判词一行，积分一行
      const lines = [
        '**今天和「' + (rec.targetName || '一位群友') + '」的缘分：' + rec.tierLabel + '**（' + rec.score + ' 分）',
        rec.verdict || '',
      ];
      if (r.awarded > 0) lines.push('', '缘分积分 +' + r.awarded + '　·　余额 ' + (r.balance ?? '?'));
      else lines.push('', '今天前 3 次结缘的积分已经领完啦');
      return lines.filter(Boolean).join('\n');
    }

    ctx.command({
      name: ['结缘', 'pairing'],
      description: '看看今天和群里的谁最有缘',
      async run(c) {
        if (!c.senderId) return '拿不到你的 OpenID，稍后再试。';
        const text = await once({ userId: c.senderId, userName: c.senderName || '', groupId: c.groupId || '' });
        const sent = await ctx.base.play.sendCard(c, {
          title: '💞 今日结缘',
          body: String(text),
          footer: '每天前 3 次结缘有积分；可以反复结缘，不锁次数。',
          buttons: [
            { text: '关系榜', action: 'cmd:/关系榜', style: 1 },
            { text: '看积分', action: 'cmd:/积分', style: 0 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : String(text);
      },
    });

    ctx.tool({
      name: 'play_pairing',
      description: '帮群友算今日结缘（群内抽一位群友，给缘分档位与判词）。只能在群里用。',
      parameters: {
        user_id: { type: 'string', required: true, description: '发起结缘的群友 OpenID' },
        group_id: { type: 'string', description: '群 OpenID；不填用当前会话所在的群' },
      },
      // gate: 'play' 由模块工具包装器统一按真实调用者判定（只能给自己玩）
      gate: 'play',
      async run({ user_id, group_id }, callCtx) {
        // 跨群隔离：不填 group_id 时用当前会话所在群（模型不持有群号）
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gid = String(group_id ?? '').trim() || fromCaller;
        if (!user_id || !gid) return { ok: false, error: '缺少 user_id 或 group_id（当前不在群聊上下文里，请显式给出群 openid）' };
        const text = await once({ userId: String(user_id), groupId: String(gid) });
        return { ok: true, text };
      },
    });

    /* ── 迁移工具：read_pairing ── */
    for (const t of pairingTools) ctx.tool(t);

    ctx.prompt({ name: 'play-pairing-rules', text: '群里有 /结缘：每天一次，从群成员里抽一位算缘分，档位共 ' + TIERS.length + ' 种。' });
  },
};
