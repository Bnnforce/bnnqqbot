/**
 * play-guess — 群猜数字小游戏
 *
 * 命令：/猜数字（开局；/猜数字 取消 可结束自己开的局）；/猜 <1-100>。
 * 每群一局、发起人专属、7 次机会、10 分钟过期；猜中按剩余机会发积分（每日奖励上限 30）。
 * 数据：当前局存 content/modules/play-guess/guesses.json；积分走基础层账本。
 */
import { pickSecret, judgeGuess, rewardFor, MAX_ATTEMPTS, STALE_MS, REWARD_DAILY_CAP } from './lib/guess.mjs';

export default {
  id: 'play-guess',
  name: '猜数字',
  version: '1.0.0',

  register(ctx) {
    let cache = null;
    const load = () => {
      if (cache === null) {
        const raw = ctx.data.json('guesses.json', {});
        cache = raw && typeof raw === 'object' ? { ...raw } : {};
      }
      return cache;
    };
    const mutate = async (fn) => {
      const r = await ctx.data.update('guesses.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
      cache = null;
      return r;
    };
    const gkOf = (p) => String(p?.groupId || p?.peerId || '').trim();
    const isStale = (g) => !g || (Date.now() - (Number(g.at) || 0)) > STALE_MS;
    const nameOf = (p, g) => String(p?.senderName || g?.name || '群友').slice(0, 20);

    ctx.command({
      name: ['猜数字', 'guess'],
      description: '猜数字小游戏：/猜数字 开局（1-100，7 次机会，10 分钟有效，猜中按剩余次数发积分）；/猜数字 取消 结束自己开的局',
      async run(p) {
        const gk = gkOf(p);
        if (!gk) return '猜数字只能在群里玩。';
        const uid = String(p?.senderId || '');
        const game = load()[gk];
        const raw = String(p?.args || '').trim();
        if (raw === '取消' || raw === '结束' || raw === 'cancel') {
          if (!game || isStale(game) || String(game.by || '') !== uid) return '本群没有你开着的猜数字游戏。';
          await mutate((next) => { delete next[gk]; return next; });
          return '已结束这局猜数字。';
        }
        if (game && !isStale(game) && String(game.by || '') !== uid) {
          return '本群有一局猜数字正在进行（' + String(game.name || '群友') + ' 发起，剩 ' + (Number(game.left) || 0) + ' 次），等它结束或 10 分钟超时后再开。';
        }
        const secret = pickSecret();
        await mutate((next) => {
          next[gk] = { secret, left: MAX_ATTEMPTS, by: uid, name: nameOf(p), at: Date.now() };
          return next;
        });
        return '🎯 猜数字开始：1-100，共 ' + MAX_ATTEMPTS + ' 次机会，发 /猜 <数字> 来猜（由 ' + nameOf(p) + ' 发起，10 分钟未完成自动失效）。';
      },
    });

    ctx.command({
      name: ['猜', 'guess-num'],
      description: '猜数字：/猜 <1-100>（需先 /猜数字 开局；只有发起人能猜）',
      async run(p) {
        const gk = gkOf(p);
        if (!gk) return '猜数字只能在群里玩。';
        const uid = String(p?.senderId || '');
        const game = load()[gk];
        if (!game || isStale(game)) return '本群没有进行中的猜数字，先发 /猜数字 开局。';
        if (String(game.by || '') !== uid) return '这局是 ' + String(game.name || '别人') + ' 发起的，等 TA 猜完再来。';
        const secret = Number(game.secret);
        const res = judgeGuess(secret, String(p?.args || '').trim());
        if (res.kind === 'invalid') return '请输入 1-100 的整数，例如 /猜 50。';
        if (res.kind === 'win') {
          const leftAfter = Math.max(0, (Number(game.left) || 1) - 1);
          let reward = rewardFor(leftAfter);
          let note = '';
          try {
            const r = await ctx.base.ledger.award({ openid: uid, amount: reward, reason: '猜数字', dailyCap: REWARD_DAILY_CAP, bucket: 'guess' });
            if (r && r.ok === true) reward = Number.isFinite(Number(r.delta)) ? Number(r.delta) : reward;
            else if (r && r.reason === 'DAILY_CAP') { reward = 0; note = '（今日猜数字奖励已达上限 ' + REWARD_DAILY_CAP + ' 分）'; }
            else { reward = 0; note = '（奖励发放失败）'; }
          } catch { reward = 0; note = '（奖励发放失败）'; }
          await mutate((next) => { delete next[gk]; return next; });
          return '🎉 猜中了！答案就是 ' + secret + '，用了 ' + (MAX_ATTEMPTS - leftAfter) + ' 次机会。' + (reward > 0 ? '奖励 +' + reward + ' 分。' : note);
        }
        const left = (Number(game.left) || 1) - 1;
        if (left <= 0) {
          await mutate((next) => { delete next[gk]; return next; });
          return '❌ 次数用完了，答案是 ' + secret + '。下次再战。';
        }
        await mutate((next) => { if (next[gk]) next[gk].left = left; return next; });
        return (res.kind === 'tooHigh' ? '太大了' : '太小了') + '，还剩 ' + left + ' 次机会。';
      },
    });
  },
};
