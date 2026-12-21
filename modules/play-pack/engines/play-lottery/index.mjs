/**
 * play-lottery — 抽卡
 *
 * 规则：花固定积分抽一次，奖池里可能是积分、可能是图片、可能是空。
 * 扣分与返分都走 points.js 的既有实现（pay / refund），不自己管余额。
 */
import { setCaps } from './lib/caps.mjs';
import { draw, LOTTERY_PRICE, PRIZES } from './lib/lottery.mjs';

// 抽卡引擎在本模块 lib/lottery.mjs；积分/图库能力由 ctx.base 注入。

export default {
  id: 'play-lottery',
  name: '抽卡',
  version: '1.0.0',

  register(ctx) {
    setCaps({ points: ctx.base.points, media: ctx.base.media });
    const L = { draw, LOTTERY_PRICE, PRIZES };
    const deps = () => ({ ...ctx.base.deps, logger: ctx.logger });

    async function once({ userId, userName }) {
      const r = await L.draw(deps(), { userId, name: userName });
      if (!r.ok) {
        if (r.reason === 'NO_MONEY' || r.reason === 'INSUFFICIENT') {
          return '**积分不够**\n抽一次要 ' + L.LOTTERY_PRICE + ' 分，你现在 ' + (r.balance ?? 0) + ' 分。\n先去 /签到 或 /猜拳 攒一点？';
        }
        return '**抽卡失败**\n' + (r.text || r.reason || '未知原因');
      }
      const lines = ['**🎴 ' + (r.prize && r.prize.label ? r.prize.label : '抽卡') + '**', '', String(r.text || '')];
      if (r.refunded > 0) lines.push('', '积分 +' + r.refunded + '　·　余额 ' + (r.balance ?? '?'));
      else lines.push('', '花费 ' + r.spent + ' 分　·　余额 ' + (r.balance ?? '?'));
      if (r.imagePath) lines.push('（图片已单独发出）');
      return lines.join('\n');
    }

    /* ── 卡片与动作 ── */

    /** 抽一次并回结果卡片 */
    async function doLottery(c) {
      if (!c?.senderId) return '拿不到你的 OpenID，稍后再试。';
      const text = await once({ userId: c.senderId, userName: c.senderName || '' });
      const sent = await ctx.base.play.sendCard(c, {
        title: '🎴 抽卡',
        body: String(text),
        footer: '每次 ' + LOTTERY_PRICE + ' 分；奖池有积分、图片和「谢谢参与」。',
        buttons: [
          { text: '再抽一次', action: 'lottery:once', style: 1 },
          { text: '看积分', action: 'cmd:/积分', style: 0 },
        ],
        perRow: 2,
      });
      return sent.ok ? { kind: 'noop' } : String(text);
    }

    /* ── 命令 ── */
    ctx.command({
      name: ['抽卡', 'lottery'],
      description: '花 ' + LOTTERY_PRICE + ' 积分抽一次奖',
      run: async (c) => doLottery(c),
    });

    /* ── 按钮动作（type 1 回调） ── */
    ctx.base.play.onAction('lottery:once', (c) => doLottery(c));

    ctx.tool({
      name: 'play_lottery',
      description: '帮群友抽卡（花 ' + LOTTERY_PRICE + ' 积分）。积分不足会明确告知。',
      parameters: {
        user_id: { type: 'string', required: true, description: '抽卡的群友 OpenID' },
        name: { type: 'string', description: '群友昵称，可选' },
      },
      // gate: 'play' 由模块工具包装器统一按真实调用者判定（只能给自己玩）
      gate: 'play',
      async run({ user_id, name }) {
        if (!user_id) return { ok: false, error: '缺少 user_id' };
        const text = await once({ userId: String(user_id), userName: String(name || '') });
        return { ok: true, text };
      },
    });

    ctx.prompt({ name: 'play-lottery-rules', text: '群里有 /抽卡：花 ' + LOTTERY_PRICE + ' 积分抽一次，奖池有 ' + PRIZES.length + ' 档。' });
  },
};
