/**
 * play-fortune — 每日抽签
 *
 * 规则：每人每天一次，签由「日期键 + openid」做种子固定 —— 重刷也是同一支签。
 * 积分按签的分档给（points.js 的 fortunePoints 表，期望值 2.625）。
 *
 * 用既有实现：
 *   drawFortune / fortuneDateKey  → ../../lib/base/games.js
 *   createPointsStore / fromFortune → ../../lib/base/points.js（管每日一次与积分）
 */
// 能力全部由 ctx.base 提供：模块装在 Bot/modules 下，不能 import 插件包里的路径

export default {
  id: 'play-fortune',
  name: '每日抽签',
  version: '1.0.0',

  register(ctx) {
    const g = ctx.base.games;
    const p = ctx.base.points;
    // 积分目录必须用注册表解析出的 content/points ——
    // points.js 的 dataRoot 是「账户文件所在目录」，不是数据根；
    // 传数据根会写到 用户数据/<openid>.json，与 ledger 的 content/points 分家。
    const pointsDir = () => ctx.base.kindDirOf('points') || ctx.base.dataRoot + '/content/points';
    const store = () => p.createPointsStore({ dataRoot: pointsDir(), logger: ctx.logger });

    /** 抽一次，返回可读文案 */
    async function drawOnce({ userId, userName, groupId }) {
      const dateKey = g.fortuneDateKey(Date.now());
      const drawn = g.drawFortune({ seed: dateKey + '|' + userId });
      let r;
      try {
        r = await p.fromFortune(store(), { openid: userId, score: drawn.score, dateKey, name: userName });
      } catch (error) {
        return '抽签失败：' + (error instanceof Error ? error.message : String(error));
      }
      if (!r.ok && r.reason === 'ALREADY') {
        return '今天已经抽过了（' + drawn.tier.label + ' ' + drawn.score + '/10）：' + drawn.line + '，明天再来。';
      }
      if (!r.ok) return '抽签失败：' + (r.reason || '未知原因');
      return '今日签：' + drawn.tier.label + '（' + drawn.score + '/10）\n' + drawn.line
        + '\n积分 +' + r.points + '，余额 ' + r.balance + '。';
    }

    ctx.command({
      name: ['抽签', 'fortune'],
      description: '每日抽签（每人每天一次）',
      async run(c) {
        if (!c.senderId) return '拿不到你的 OpenID，稍后再试。';
        const text = await drawOnce({ userId: c.senderId, userName: c.senderName || '', groupId: c.groupId || '' });
        const sent = await ctx.base.play.sendCard(c, {
          title: '🔮 今日签',
          body: String(text),
          buttons: [
            { text: '看积分', action: 'cmd:/签到', style: 1 },
            { text: '猜拳', action: 'cmd:/猜拳', style: 0 },
            { text: '掷骰', action: 'cmd:/掷骰', style: 0 },
          ],
          perRow: 3,
        });
        return sent.ok ? { kind: 'noop' } : String(text);
      },
    });

    ctx.tool({
      name: 'play_fortune',
      description: '帮群友每日抽签。结果由日期+openid 固定，同一天重复调用返回同一支签，不重复给分。',
      parameters: {
        user_id: { type: 'string', required: true, description: '要抽签的群友 OpenID' },
        name: { type: 'string', description: '群友昵称，可选' },
      },
      async run({ user_id, name }) {
        if (!user_id) return { ok: false, error: '缺少 user_id' };
        const text = await drawOnce({ userId: String(user_id), userName: String(name || ''), groupId: '' });
        return { ok: true, text };
      },
    });

    ctx.prompt({ name: '$m-rules', text: '群里有 /抽签：每人每天一支签，签由日期和 OpenID 固定，同一天重抽是同一支。' });
  },
};
