/**
 * play-fortune — 每日抽签
 *
 * 规则：每人每天一次，签由「日期键 + openid」做种子固定 —— 重刷也是同一支签。
 * 积分按签的分档给（points.js 的 fortunePoints 表，期望值 2.625）。
 *
 * 抽签纯逻辑在本模块 lib/fortune.mjs（原 lib/base/games.js 抽签段）；
 * 积分/每日一次由 ctx.base.points（fromFortune）管。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drawFortune, fortuneDateKey, loadFortuneLines } from './lib/fortune.mjs';

export default {
  id: 'play-fortune',
  name: '每日抽签',
  version: '1.0.0',

  register(ctx) {
    const p = ctx.base.points;
    // 积分目录必须用注册表解析出的 content/points ——
    // points.js 的 dataRoot 是「账户文件所在目录」，不是数据根；
    // 传数据根会写到 用户数据/<openid>.json，与 ledger 的 content/points 分家。
    const pointsDir = () => ctx.base.kindDirOf('points') || ctx.base.dataRoot + '/content/points';
    const store = () => p.createPointsStore({ dataRoot: pointsDir(), logger: ctx.logger });
    // 签文库：优先读 {Bot}/人格/每日金句.txt（300+ 条，主人可改），读不到才回退内置 22 条。
    // 2026-12-22 前 loadFortuneLines 是死代码（没人调用）→ 线上一直只用内置 22 条。
    const botRoot = () => String(ctx.base?.deps?.paths?.bot || '');
    const lines = () => {
      const root = botRoot();
      if (!root) return undefined;
      const list = loadFortuneLines({ root, join, readFile: readFileSync });
      return list.length > 0 ? list : undefined;
    };

    /** 抽一次，返回可读文案 */
    async function drawOnce({ userId, userName, groupId }) {
      const dateKey = fortuneDateKey(Date.now());
      const drawn = drawFortune({ seed: dateKey + '|' + userId, lines: lines() });
      let r;
      try {
        r = await p.fromFortune(store(), { openid: userId, score: drawn.score, dateKey, name: userName });
      } catch (error) {
        return '抽签失败：' + (error instanceof Error ? error.message : String(error));
      }
      if (!r.ok && r.reason === 'ALREADY') {
        return '**' + drawn.tier.emoji + ' ' + drawn.tier.label + '**（' + drawn.score + '/10）\n'
          + drawn.line + '\n\n今天已经抽过了，明天再来。';
      }
      if (!r.ok) return '抽签失败：' + (r.reason || '未知原因');
      // 统一版式：首行加粗签等（主结果），签文一行，积分一行（和签到/猜拳一致）
      return '**' + drawn.tier.emoji + ' ' + drawn.tier.label + '**（' + drawn.score + '/10）\n'
        + drawn.line + '\n\n积分 +' + r.points + '　·　余额 ' + r.balance;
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
          footer: '每天一支签，签由日期和你的 OpenID 固定；同一天重抽是同一支。',
          buttons: [
            { text: '看积分', action: 'cmd:/积分', style: 1 },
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
      // gate: 'play' 由模块工具包装器统一按真实调用者判定（只能给自己玩）
      gate: 'play',
      async run({ user_id, name }) {
        if (!user_id) return { ok: false, error: '缺少 user_id' };
        const text = await drawOnce({ userId: String(user_id), userName: String(name || ''), groupId: '' });
        return { ok: true, text };
      },
    });

    ctx.prompt({ name: '$m-rules', text: '群里有 /抽签：每人每天一支签，签由日期和 OpenID 固定，同一天重抽是同一支。' });
  },
};
