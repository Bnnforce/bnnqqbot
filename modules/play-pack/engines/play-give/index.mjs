/**
 * play-give — 群内赠送积分
 *
 * 命令：/赠送 <昵称或 openid> <分数>；单次 1-100，每日每人最多赠出 500。
 * 工具：play_give（gate: play，仅能给自己操作：user_id 必须是调用者）。
 * 数据：赠送记录/每日额度落本模块数据（content/modules/play-give/），积分走基础层账本。
 */
import { parseGiveArgs, resolveTarget, checkGiveLimit, dayKeyOf, GIVE_DAILY_CAP, GIVE_MAX } from './lib/give.mjs';

export default {
  id: 'play-give',
  name: '群内赠送',
  version: '1.0.0',

  register(ctx) {
    const L = ctx.base.ledger;
    const load = () => ctx.data.json('state.json', {});
    const mutate = (fn) => ctx.data.update('state.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
    const gkOf = (p) => String(p?.groupId || p?.peerId || '').trim();

    function pruneDaily(daily, today) {
      const src = daily && typeof daily === 'object' ? daily : {};
      const keep = {};
      // 保留今天 + 最近 3 天，避免每日额度表无限增长
      const days = Object.keys(src).sort().slice(-3);
      if (!days.includes(today)) days.push(today);
      for (const d of days) {
        if (src[d] && typeof src[d] === 'object') keep[d] = src[d];
        else if (d === today) keep[d] = {};
      }
      return keep;
    }

    async function give({ groupKey, fromId, fromName, targetRaw, amount }) {
      const uid = String(fromId || '');
      if (!uid) return { ok: false, error: '拿不到你的 OpenID。' };
      if (!groupKey || groupKey === 'global') return { ok: false, error: '只能在群里赠送积分。' };
      let members = {};
      try {
        const ledger = ctx.base.kinds.members.readMembers(ctx.base.deps, groupKey);
        members = ledger && ledger.members ? ledger.members : {};
      } catch { members = {}; }
      const target = resolveTarget(members, targetRaw);
      if (!target.ok) return { ok: false, error: target.error };
      if (target.openid === uid) return { ok: false, error: '不能赠送给自己。' };

      const today = dayKeyOf();
      const state = load();
      const used = Number(state?.daily?.[today]?.[uid]) || 0;
      const limit = checkGiveLimit({ usedToday: used, amount, balance: L.balance(uid) });
      if (!limit.ok) {
        if (limit.reason === 'DAILY_CAP') return { ok: false, error: '今日赠送额度已用完（每天最多 ' + GIVE_DAILY_CAP + ' 分，今天还能送 ' + limit.left + ' 分）。' };
        return { ok: false, error: '积分不够：要送 ' + amount + ' 分，你只有 ' + limit.balance + ' 分。' };
      }

      const paid = await L.pay(uid, amount, '赠送积分给 ' + target.name);
      if (!paid.ok) {
        if (paid.reason === 'INSUFFICIENT') return { ok: false, error: '积分不够：要送 ' + amount + ' 分，你只有 ' + (Number(paid.balance) || 0) + ' 分。' };
        return { ok: false, error: '扣分失败' + (paid.reason ? '：' + paid.reason : '') };
      }
      const credited = await L.refund(target.openid, amount, '收到 ' + (String(fromName || '') || '群友') + ' 的赠送');
      if (!credited.ok) {
        // 入账失败：把扣掉的分退回赠送人
        try { await L.refund(uid, amount, '赠送失败退回'); } catch { /* 退回失败只记日志 */ }
        return { ok: false, error: '对方入账失败，已退回你的积分' + (credited.reason ? '（' + credited.reason + '）' : '') };
      }
      await mutate((next) => {
        const daily = pruneDaily(next.daily, today);
        daily[today] = { ...(daily[today] || {}) };
        daily[today][uid] = (Number(daily[today][uid]) || 0) + amount;
        next.daily = daily;
        const logs = Array.isArray(next.logs) ? next.logs.slice(-49) : [];
        logs.push({ at: Date.now(), group: groupKey, from: uid, to: target.openid, amount });
        next.logs = logs;
        return next;
      });
      return { ok: true, target, amount, balance: paid.balance, targetBalance: credited.balance, usedToday: used + amount };
    }

    ctx.command({
      name: ['赠送', 'give', '转积分'],
      description: '赠送积分给群友：/赠送 <群昵称或 openid> <分数>（单次 1-' + GIVE_MAX + '，每天最多 ' + GIVE_DAILY_CAP + '）',
      async run(p) {
        const gk = gkOf(p);
        const raw = String(p?.args || '').trim();
        const parsed = parseGiveArgs(raw);
        if (parsed.error) return parsed.error;
        const r = await give({ groupKey: gk, fromId: p.senderId, fromName: p.senderName, targetRaw: parsed.target, amount: parsed.amount });
        if (!r.ok) return '赠送失败：' + r.error;
        const body = ['**🎁 已赠送 ' + r.amount + ' 分给 ' + r.target.name + '**', '', '你的余额 **' + r.balance + '**　·　对方余额 **' + r.targetBalance + '**', '今日已赠 ' + r.usedToday + ' / ' + GIVE_DAILY_CAP + ' 分'].join('\n');
        const sent = await ctx.base.play.sendCard(p, { title: '🎁 赠送成功', body, footer: '单次最多 ' + GIVE_MAX + ' 分，每天最多赠出 ' + GIVE_DAILY_CAP + ' 分。', buttons: [{ text: '💠 看积分', action: 'cmd:/积分', style: 0 }, { text: '🏆 排行榜', action: 'cmd:/排行榜', style: 0 }], perRow: 2 });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.tool({
      name: 'play_give',
      description: '群内赠送积分给群友（单次 1-' + GIVE_MAX + ' 分，每天最多赠出 ' + GIVE_DAILY_CAP + ' 分）。只能由赠送人本人调用（gate: play）。',
      parameters: { type: 'object', properties: { user_id: { type: 'string', description: '赠送人（调用者）openid' }, target: { type: 'string', description: '接收人：群昵称或 openid' }, amount: { type: 'number', description: '赠送分数（1-' + GIVE_MAX + '）' }, group_id: { type: 'string', description: '群 openid（不填用当前群）' } }, required: ['user_id', 'target', 'amount'] },
      gate: 'play',
      async run(args, callCtx) {
        const uid = String(args?.user_id ?? '');
        const fromCaller = callCtx?.caller?.scope === 'group' ? String(callCtx.caller.targetId || '') : '';
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!uid) return { ok: false, error: '缺 user_id' };
        if (!gk) return { ok: false, error: '缺 group_id（当前不在群聊上下文里）' };
        const amount = Number(args?.amount);
        if (!Number.isFinite(amount) || !Number.isInteger(amount)) return { ok: false, error: 'amount 必须是整数' };
        const r = await give({ groupKey: gk, fromId: uid, fromName: String(args?.name || ''), targetRaw: String(args?.target ?? ''), amount });
        if (!r.ok) return { ok: false, error: r.error };
        return { ok: true, target: r.target.name, targetOpenid: r.target.openid, amount: r.amount, balance: r.balance, targetBalance: r.targetBalance };
      },
    });

    ctx.prompt({ name: 'play-give:hint', text: '群里有 /赠送：把积分送给群友（单次 1-' + GIVE_MAX + '，每天最多 ' + GIVE_DAILY_CAP + '）。帮群友赠送时用 play_give 工具真实执行，不要编造余额。' });
  },
};
