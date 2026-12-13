/**
 * play-dice — 掷骰子
 *
 * 玩法：/掷骰 [表达式]，支持 2d6 / d20 / 3d10+2，不填默认 1d6
 * 数据：次数记在本模块（content/modules/play-dice/），积分走基础层账本
 * 限制：每人每天 10 次，每次掷出点数给少量积分（防止刷分用每日上限）
 *
 * @module play-dice
 */

const DAILY_LIMIT = 10;
const POINTS_CAP = 20;
/** 表达式上限：防止 9999d9999 拖死 */
const MAX_DICE = 20;
const MAX_FACE = 1000;

function dayKey(ms = Date.now()) {
  return new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 解析骰子表达式。
 *
 * @param {string} expr
 * @returns {{count:number, face:number, bonus:number, label:string}|null}
 */
function parseExpr(expr) {
  const text = String(expr ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (text === '') return { count: 1, face: 6, bonus: 0, label: '1d6' };
  // NdM+K / d20 / 3d10-1
  const m = /^(\d*)d(\d+)([+-]\d+)?$/.exec(text);
  if (m !== null) {
    const count = Math.min(Math.max(Number(m[1] || 1), 1), MAX_DICE);
    const face = Math.min(Math.max(Number(m[2]), 2), MAX_FACE);
    const bonus = Number(m[3] || 0);
    return { count, face, bonus, label: count + 'd' + face + (bonus === 0 ? '' : (bonus > 0 ? '+' + bonus : String(bonus))) };
  }
  // 纯数字：按骰面处理，如 "20" → 1d20
  const n = Number(text);
  if (Number.isFinite(n) && n >= 2 && n <= MAX_FACE) {
    return { count: 1, face: Math.floor(n), bonus: 0, label: '1d' + Math.floor(n) };
  }
  return null;
}

function rollDice({ count, face }) {
  const rolls = [];
  for (let i = 0; i < count; i += 1) rolls.push(1 + Math.floor(Math.random() * face));
  return rolls;
}

export default {
  id: 'play-dice',
  name: '掷骰子',
  version: '1.0.0',

  register(ctx) {
    /**
     * 掷一次。
     *
     * @param {string} userKey
     * @param {string} userGroupKey
     * @param {string} expr
     */
    async function roll(userKey, userGroupKey, expr) {
      const parsed = parseExpr(expr);
      if (parsed === null) return { ok: false, error: '表达式不对，试试 2d6 / d20 / 3d10+2' };

      // 每日次数（按用户）—— 用 update 做原子的"检查+自增"，
      // 否则同一人连点或多人并发时会超限（实测裸读改写会丢更新）
      const today = dayKey();
      let overLimit = false;
      let usedCount = 0;
      const upd = await ctx.data.update('uses.json', (all) => {
        const next = all && typeof all === 'object' ? { ...all } : {};
        const rec = next[userKey] && next[userKey].date === today ? { ...next[userKey] } : { date: today, count: 0 };
        if (rec.count >= DAILY_LIMIT) { overLimit = true; return undefined; }
        rec.count += 1;
        usedCount = rec.count;
        next[userKey] = rec;
        return next;
      });
      if (overLimit) {
        return { ok: false, error: '今天已经掷了 ' + DAILY_LIMIT + ' 次，明天再来' };
      }
      if (upd && upd.ok === false) return { ok: false, error: '记账失败：' + (upd.error || '未知') };

      const rolls = rollDice(parsed);
      const total = rolls.reduce((a, b) => a + b, 0) + parsed.bonus;

      // 积分：点数越高给一点，带每日上限防刷
      const grant = Math.min(Math.max(Math.floor(total / parsed.face), 0), 3);
      let balance = ctx.base.ledger.balance(userKey);
      let points = 0;
      if (grant > 0) {
        const r = await ctx.base.ledger.award({
          openid: userKey,
          amount: grant,
          reason: '掷骰 · ' + parsed.label,
          dailyCap: POINTS_CAP,
          bucket: 'dice',
        });
        if (r.ok === true) { points = r.delta; balance = r.balance; }
      }
      return {
        ok: true,
        label: parsed.label,
        rolls,
        total,
        points,
        balance,
        remain: DAILY_LIMIT - usedCount,
      };
    }

    /* ── 命令 ── */
    /* ── 卡片与动作 ── */

    /** 发快捷骰子卡片 */
    async function sendPick(c) {
      const sent = await ctx.base.play.sendCard(c, {
        title: '🎲 掷骰',
        body: '点一个直接投。',
        buttons: [
          { text: '🎲 一个骰子', action: 'dice:1d6', style: 1 },
          { text: '🎲🎲 两个骰子', action: 'dice:2d6', style: 1 },
          { text: '🎲 二十面骰', action: 'dice:d20', style: 1 },
        ],
        perRow: 3,
      });
      return sent.ok ? { kind: 'noop' } : '卡片发不出去：' + (sent.error || '未知');
    }

    /** 掷一次并回结果卡片 */
    async function doRoll(c, expr) {
      const userKey = String(c?.senderId ?? '');
      if (!userKey) return '拿不到你的身份。';
      const r = await roll(userKey, String(c?.groupId ?? c?.peerId ?? ''), expr);
      if (r.ok !== true) {
        const sent = await ctx.base.play.sendCard(c, {
          title: '🎲 掷骰',
          body: '表达式不对：' + r.error + '\n试试 `2d6` / `d20` / `3d10+2`',
          buttons: [
            { text: '1d6', action: 'dice:1d6', style: 1 },
            { text: '2d6', action: 'dice:2d6', style: 1 },
            { text: 'd20', action: 'dice:d20', style: 1 },
          ],
          perRow: 3,
        });
        return sent.ok ? { kind: 'noop' } : '掷骰失败：' + r.error;
      }
      // 显示逻辑：**只给骰子面值，不暴露 '3d6' 这种表达式**。
      // 用户要的是「掷了多大」，不是「掷了几个几面骰」。
      const faces = (r.rolls || []).map((n) => '**' + n + '**').join('  ');
      const multi = (r.rolls || []).length > 1;
      const bonusText = r.bonus ? (r.bonus > 0 ? ' + ' + r.bonus : ' − ' + Math.abs(r.bonus)) : '';
      const body = [
        '**🎲 ' + r.total + ' 点**',
        '',
        multi ? faces + bonusText : '单骰 ' + faces + bonusText,
        '',
        (r.points > 0 ? '✨ 积分 +' + r.points + '　' : '') + '💠 余额 ' + r.balance,
        '🎯 今天还能掷 ' + r.remain + ' 次',
      ].join('\n');
      const sent = await ctx.base.play.sendCard(c, {
        title: '🎲 掷骰',
        body,
        buttons: [
          { text: '🎲 再来一次', action: 'dice:' + expr, style: 1 },
          { text: '🎯 掷三个', action: 'cmd:/掷骰 3d6', style: 0 },
          { text: '💠 看积分', action: 'cmd:/积分', style: 0 },
        ],
        perRow: 3,
      });
      return sent.ok ? { kind: 'noop' } : body;
    }

    /* ── 命令 ── */
    ctx.command({
      name: ['掷骰', '骰子', 'dice', 'roll'],
      description: '掷骰子；不带参数默认投 1d6，也可以写 2d6 / d20 / 3d10+2',
      run: async (msg) => {
        // 不带参数就直接投一个 —— 之前会弹「1d6 / 2d6 / d20」选择卡片，
        // 多一步没意义：想指定式子时带参数就行。
        const raw = String(msg?.args ?? '').trim();
        return doRoll(msg, raw || '1d6');
      },
    });

    /* ── 按钮动作注册（type 1 回调） ── */
    // 通配兜底：'再来一次' 这类按钮会把当前表达式编码进 data（`dice:3d6`），
    // 不可能为每个式子单独注册。前缀通配 + 第三参数拿到具体式子。
    ctx.base.play.onAction('dice:*', (c, _button, expr) => {
      const e = String(expr || '').trim();
      return e ? doRoll(c, e) : doRoll(c, '1d6');
    });
    ctx.base.play.onAction('dice:pick', (c) => sendPick(c));

    /* ── 工具 ── */
    ctx.tool({
      name: 'play_dice',
      description: '掷骰子。支持 2d6 / d20 / 3d10+2，不填默认 1d6。每人每天限 10 次。',
      parameters: {
        type: 'object',
        properties: {
          user_id: { type: 'string', description: '掷骰的人 openid' },
          expr: { type: 'string', description: '骰子表达式，如 2d6 / d20 / 3d10+2' },
        },
        required: ['user_id'],
      },
      run: async (args) => {
        const userKey = String(args?.user_id ?? '');
        if (!userKey) return { ok: false, error: '缺 user_id' };
        return roll(userKey, '', String(args?.expr ?? ''));
      },
    });

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'play-dice:hint',
      text: '群里有掷骰玩法：/掷骰 2d6 或 /掷骰 d20。需要报点数时用 play_dice 工具真掷，不要编造数字。',
    });
  },
};
