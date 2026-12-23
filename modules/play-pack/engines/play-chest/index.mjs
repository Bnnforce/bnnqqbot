/**
 * play-chest — 每日宝箱
 *
 * 命令：/宝箱（或 /开宝箱）每天开一次，随机 5-20 分；
 * 数据：开箱记录落本模块数据（content/modules/play-chest/），积分走基础层账本。
 */
import { chestReward, dayKeyOf, CHEST_MIN, CHEST_MAX } from './lib/chest.mjs';

export default {
  id: 'play-chest',
  name: '每日宝箱',
  version: '1.0.0',

  register(ctx) {
    const L = ctx.base.ledger;
    const load = () => ctx.data.json('state.json', {});
    const mutate = (fn) => ctx.data.update('state.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));

    async function openChest({ userId }) {
      const uid = String(userId || '');
      if (!uid) return { ok: false, error: '拿不到你的 OpenID。' };
      const today = dayKeyOf();
      // 先在锁内占坑（同一天并发只会有一次拿到 claimed），再记账；记账失败回滚占坑
      let claimed = false;
      let totalDays = 0;
      let previous = null;
      await mutate((next) => {
        const cur = next[uid] && typeof next[uid] === 'object' ? { ...next[uid] } : {};
        if (cur.lastDay === today) return undefined;
        previous = cur;
        totalDays = (Number(cur.totalDays) || 0) + 1;
        next[uid] = { ...cur, lastDay: today, lastReward: 0, totalDays, lastAt: Date.now() };
        claimed = true;
        return next;
      });
      if (!claimed) {
        const cur = load()[uid] || {};
        return { ok: true, already: true, reward: Number(cur.lastReward) || 0, balance: L.balance(uid), totalDays: Number(cur.totalDays) || 0 };
      }
      const reward = chestReward(today, uid);
      const credited = await L.award({ openid: uid, amount: reward, reason: '每日宝箱', dailyCap: 30, bucket: 'chest' });
      if (credited.ok !== true) {
        // 回滚占坑，允许稍后重试
        await mutate((next) => { if (previous && previous.lastDay !== today) next[uid] = previous; else delete next[uid]; return next; });
        if (credited.reason === 'DAILY_CAP') return { ok: false, error: '今天的宝箱积分已到上限（30 分），明天再来。' };
        return { ok: false, error: '记账失败' + (credited.reason ? '：' + credited.reason : '') };
      }
      const delta = Number(credited.delta) || 0;
      await mutate((next) => { const cur = next[uid] && typeof next[uid] === 'object' ? { ...next[uid] } : {}; cur.lastDay = today; cur.lastReward = delta; cur.totalDays = totalDays; next[uid] = cur; return next; });
      return { ok: true, already: false, reward: delta, balance: credited.balance, totalDays, want: reward };
    }

    function bodyOf(r) {
      if (r.already) {
        return ['**🎁 今天已经开过了**', '', '今天的奖励是 **' + r.reward + ' 分**，明天 0 点刷新。', '💠 当前积分 **' + r.balance + '**'].join('\n');
      }
      return ['**✨ 开宝箱 +' + r.reward + ' 积分**', '', '💠 当前积分 **' + r.balance + '**' + (r.totalDays ? '　·　累计开箱 ' + r.totalDays + ' 天' : '')].join('\n');
    }

    ctx.command({
      name: ['宝箱', '开宝箱', 'chest'],
      description: '每天开一次宝箱，随机领 ' + CHEST_MIN + '-' + CHEST_MAX + ' 积分',
      async run(p) {
        const r = await openChest({ userId: p.senderId });
        if (!r.ok) return '开宝箱失败：' + r.error;
        const body = bodyOf(r);
        const sent = await ctx.base.play.sendCard(p, {
          title: r.already ? '🎁 今天已经开过宝箱' : '🎁 每日宝箱',
          body,
          footer: '每天 0 点刷新，每天一次；奖励 ' + CHEST_MIN + '-' + CHEST_MAX + ' 分。',
          buttons: [
            { text: '🎲 掷骰', action: 'cmd:/掷骰', style: 0 },
            { text: '💠 看积分', action: 'cmd:/积分', style: 0 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.tool({
      name: 'play_chest',
      description: '帮群友开每日宝箱（每天一次，随机 ' + CHEST_MIN + '-' + CHEST_MAX + ' 积分）。今天开过会返回 already 与已领积分。',
      parameters: { type: 'object', properties: { user_id: { type: 'string', description: '开宝箱的群友 openid' } }, required: ['user_id'] },
      gate: 'play',
      async run(args) {
        const uid = String(args?.user_id ?? '');
        if (!uid) return { ok: false, error: '缺 user_id' };
        const r = await openChest({ userId: uid });
        return r.ok ? { ok: true, already: r.already, reward: r.reward, balance: r.balance, totalDays: r.totalDays } : { ok: false, error: r.error };
      },
    });

    ctx.prompt({ name: 'play-chest:hint', text: '群里有 /宝箱：每天开一次，随机 ' + CHEST_MIN + '-' + CHEST_MAX + ' 分。需要帮群友开宝箱时用 play_chest 工具真实执行，不要编造奖励。' });
  },
};
