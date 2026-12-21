/**
 * play-rps — 猜拳
 *
 * 玩法：/猜拳 石头|剪刀|布（或 rps rock）
 * 积分：赢 +2 / 平 0 / 输 -1（不会扣成负数）
 * 数据：对局记录落在本模块（content/modules/play-rps/），积分走基础层账本
 *
 * @module play-rps
 */

const HANDS = {
  rock: { key: 'rock', label: '石头', emoji: '✊', alias: ['石头', '石頭', 'rock', 'r', '✊'] },
  scissors: { key: 'scissors', label: '剪刀', emoji: '✌️', alias: ['剪刀', 'scissors', 's', '✌️', '✌'] },
  paper: { key: 'paper', label: '布', emoji: '🖐️', alias: ['布', 'paper', 'p', '🖐️', '🖐', '手'] },
};
const ALL = Object.values(HANDS);

const WIN_POINTS = 2;
const LOSE_POINTS = -1;

/** 把用户输入认成一种手势 */
function parseHand(raw) {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return null;
  for (const hand of ALL) {
    if (hand.alias.some((a) => text === a || text.startsWith(a))) return hand;
  }
  return null;
}

/** 判断胜负 */
function judge(mine, theirs) {
  if (mine.key === theirs.key) return 'tie';
  if (
    (mine.key === 'rock' && theirs.key === 'scissors')
    || (mine.key === 'scissors' && theirs.key === 'paper')
    || (mine.key === 'paper' && theirs.key === 'rock')
  ) return 'win';
  return 'lose';
}

export default {
  id: 'play-rps',
  name: '猜拳',
  version: '1.0.0',

  register(ctx) {
    /**
     * 打一局。
     *
     * @param {string} userKey
     * @param {string} handRaw
     */
    async function play(userKey, handRaw) {
      const mine = parseHand(handRaw);
      if (mine === null) return { ok: false, error: '出什么？石头 / 剪刀 / 布' };

      const theirs = ALL[Math.floor(Math.random() * ALL.length)];
      const result = judge(mine, theirs);

      // 记对局 —— 走 update（带锁读改写），否则并发时会丢战绩
      let statOut = { win: 0, tie: 0, lose: 0 };
      await ctx.data.update('games.json', (cur) => {
        const log = cur && typeof cur === 'object' ? { ...cur } : { version: 1, rounds: [] };
        const rounds = Array.isArray(log.rounds) ? log.rounds.slice(-499) : [];
        rounds.push({ at: Date.now(), user: userKey, mine: mine.key, theirs: theirs.key, result });
        log.rounds = rounds;
        log.stats = log.stats && typeof log.stats === 'object' ? { ...log.stats } : {};
        const stat = { win: 0, tie: 0, lose: 0, ...(log.stats[userKey] || {}) };
        stat[result] = (Number(stat[result]) || 0) + 1;
        log.stats[userKey] = stat;
        statOut = stat;   // 带出回调给下面用
        return log;
      }, { version: 1, rounds: [] });

      // 结算积分
      let delta = 0;
      let balance = ctx.base.ledger.balance(userKey);
      if (result === 'win') {
        const r = await ctx.base.ledger.award({
          openid: userKey, amount: WIN_POINTS, reason: '猜拳赢', dailyCap: 30, bucket: 'rps',
        });
        if (r.ok === true) { delta = r.delta; balance = r.balance; }
      } else if (result === 'lose' && balance > 0) {
        const r = await ctx.base.ledger.pay(userKey, Math.min(1, balance), '猜拳输');
        if (r.ok === true) { delta = r.delta; balance = r.balance; }
      }

      return {
        ok: true,
        mine,
        theirs,
        result,
        points: delta,
        balance,
        stats: statOut,
      };
    }

    /* ── 卡片与动作 ── */

    /** 发选拳卡片（按钮是**回调**按钮，点了直接出结果） */
    async function sendPick(c) {
      const sent = await ctx.base.play.sendCard(c, {
        title: '✊ 猜拳',
        body: '**出什么？**\n点一下下面的按钮，直接出结果。',
        footer: '赢 +2 / 平 0 / 输 -1（不会扣成负数）。',
        buttons: [
          { text: '✊ 石头', action: 'rps:rock', style: 1 },
          { text: '✌️ 剪刀', action: 'rps:scissors', style: 1 },
          { text: '🖐️ 布', action: 'rps:paper', style: 1 },
        ],
        perRow: 3,
      });
      return sent.ok ? { kind: 'noop' } : '卡片发不出去：' + (sent.error || '未知');
    }

    /** 出拳并回结果卡片 */
    async function doPlay(c, handRaw) {
      const userKey = String(c?.senderId ?? '');
      if (!userKey) return '拿不到你的身份。';
      const r = await play(userKey, handRaw);
      if (r.ok !== true) {
        // 手势认不出来 → 重新给选拳卡片
        return sendPick(c);
      }
      const verdict = r.result === 'win' ? '你赢了！' : (r.result === 'tie' ? '平局' : '你输了');
      const verdictEmoji = r.result === 'win' ? '🎉' : (r.result === 'tie' ? '🤝' : '💧');
      const pointText = r.points === 0 ? '积分不变' : (r.points > 0 ? '积分 +' + r.points : '积分 ' + r.points);
      const body = [
        '**' + verdictEmoji + ' ' + verdict + '**　' + pointText,
        '',
        '你 ' + r.mine.label + ' ' + r.mine.emoji + '　vs　我 ' + r.theirs.label + ' ' + r.theirs.emoji,
        '',
        '战绩：赢 ' + (r.stats.win || 0) + '　·　平 ' + (r.stats.tie || 0) + '　·　输 ' + (r.stats.lose || 0) + '　·　💠 ' + r.balance,
      ].join('\n');
      const sent = await ctx.base.play.sendCard(c, {
        title: '✊ 猜拳',
        body,
        footer: '赢 +2 / 平 0 / 输 -1（不会扣成负数）。',
        buttons: [
          { text: '再来一局', action: 'rps:pick', style: 1 },
          { text: '看积分', action: 'cmd:/积分', style: 0 },
        ],
        perRow: 2,
      });
      return sent.ok ? { kind: 'noop' } : body;
    }

    /* ── 命令 ── */
    ctx.command({
      name: ['猜拳', 'rps'],
      description: '和机器人猜拳（石头 / 剪刀 / 布）',
      run: async (msg) => {
        const raw = String(msg?.args ?? '').trim();
        // 不带参数 → 选拳卡片；带参数 → 直接出拳
        return raw ? doPlay(msg, raw) : sendPick(msg);
      },
    });

    /* ── 按钮动作注册（type 1 回调） ── */
    ctx.base.play.onAction('rps:rock', (c) => doPlay(c, '石头'));
    ctx.base.play.onAction('rps:scissors', (c) => doPlay(c, '剪刀'));
    ctx.base.play.onAction('rps:paper', (c) => doPlay(c, '布'));
    ctx.base.play.onAction('rps:pick', (c) => sendPick(c));

    /* ── 工具 ── */
    ctx.tool({
      name: 'play_rps',
      description: '和机器人猜拳。赢 +2 / 平 0 / 输 -1（不会扣成负数）。',
      parameters: {
        type: 'object',
        properties: {
          user_id: { type: 'string', description: '出拳的人 openid' },
          hand: { type: 'string', enum: ['石头', '剪刀', '布'], description: '出什么' },
        },
        required: ['user_id', 'hand'],
      },
      // gate: 'play' 由模块工具包装器统一按真实调用者判定（只能给自己玩）
      gate: 'play',
      run: async (args) => {
        const userKey = String(args?.user_id ?? '');
        if (!userKey) return { ok: false, error: '缺 user_id' };
        const r = await play(userKey, args?.hand);
        if (r.ok !== true) return { ok: false, error: r.error };
        return {
          ok: true, mine: r.mine.label, theirs: r.theirs.label,
          result: r.result, points: r.points, balance: r.balance,
        };
      },
    });

    ctx.prompt({
      name: 'play-rps:hint',
      text: '群里有猜拳玩法：/猜拳 石头（或剪刀、布）。赢 +2 分、平 0、输 -1。'
        + '被邀请猜拳时用 play_rps 工具真的开一局，不要假装出了结果。',
    });
  },
};
