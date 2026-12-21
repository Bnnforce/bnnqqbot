/**
 * play-checkin — 每日签到（模块样板）
 *
 * 这个模块演示模块系统的全部能力，可作为新模块的模板：
 *
 *   ctx.command   注册 /签到 命令
 *   ctx.tool      注册 checkin_status 工具（让模型能查）
 *   ctx.prompt    注入一段提示（告诉模型这个模块存在）
 *   ctx.data      模块数据命名空间（落 content/modules/play-checkin/）
 *   ctx.base      基础层：ledger 记账、policy 权限
 *
 * 数据归属：**全部走数据层**。
 *   · 积分余额 → 基础层账本（content/points），模块换掉积分不丢
 *   · 签到记录 → 本模块数据（content/modules/play-checkin/state.json）
 *
 * @module play-checkin
 */

/** 基础奖励 */
const BASE_POINTS = 10;
/** 连续签到加成：每天 +2，封顶 */
const STREAK_BONUS = 2;
const STREAK_CAP = 7;
/** 每日积分上限（防刷） */
const DAILY_CAP = 30;

/** 本地日期键（YYYY-MM-DD，按 Asia/Shanghai） */
function dayKey(ms = Date.now()) {
  const shifted = new Date(ms + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export default {
  id: 'play-checkin',
  name: '每日签到',
  version: '1.0.0',

  /**
   * 注册入口。ctx 由模块系统提供。
   *
   * @param {object} ctx
   */
  register(ctx) {
    /** 读本模块状态（按群分桶，避免跨群串数据） */
    const load = (groupKey) => ctx.data.json('state.json', {})?.[groupKey] ?? {};
    /**
     * 写本模块状态（按群分桶）。
     *
     * 必须用 ctx.data.update（带锁的读-改-写）：
     * 两个群同时签到时，各自读到同一份旧内容再写回，后写的会覆盖先写的 ——
     * 实测 10 个并发只活下来 1 个。
     */
    const save = (groupKey, value) => ctx.data.update('state.json', (all) => {
      const next = all && typeof all === 'object' ? { ...all } : {};
      next[groupKey] = value;
      return next;
    });

    /* ── 签到核心（命令与工具共用） ── */

    /**
     * 执行一次签到（幂等：今天签过就返回 already）。
     *
     * @param {{userKey:string, groupKey:string}} p
     * @returns {Promise<{ok:boolean, already?:boolean, delta?:number, streak?:number, balance?:number, want?:number, error?:string}>}
     */
    async function doCheckin({ userKey, groupKey }) {
      const uid = String(userKey || '');
      const gk = String(groupKey || uid || 'global');
      if (!uid) return { ok: false, error: '拿不到用户身份' };

      const today = dayKey();
      const state = load(gk);
      const mine = state[uid] ?? { lastDay: '', streak: 0, totalDays: 0 };

      if (mine.lastDay === today) {
        return { ok: true, already: true, streak: mine.streak, balance: ctx.base.ledger.balance(uid) };
      }

      const yesterday = dayKey(Date.now() - 86400000);
      const streak = mine.lastDay === yesterday ? mine.streak + 1 : 1;
      const bonus = Math.min((streak - 1) * STREAK_BONUS, (STREAK_CAP - 1) * STREAK_BONUS);
      const want = BASE_POINTS + bonus;

      const credited = await ctx.base.ledger.award({
        openid: uid,
        amount: want,
        reason: '签到 · 连续 ' + streak + ' 天',
        dailyCap: DAILY_CAP,
        bucket: 'checkin',
      });
      if (credited.ok !== true) return { ok: false, error: credited.reason || '记账失败' };

      state[uid] = { lastDay: today, streak, totalDays: mine.totalDays + 1, lastAt: Date.now() };
      save(gk, state);

      return { ok: true, already: false, delta: credited.delta, streak, balance: credited.balance, want };
    }

    /** 签到卡片正文 */
    function checkinBody(result) {
      if (result.already) {
        return [
          '**🔥 连续 ' + result.streak + ' 天**',
          '',
          '今天已经签过啦，明天再来。',
          '💠 当前积分 **' + result.balance + '**',
        ].join('\n');
      }
      return [
        '**✨ +' + result.delta + ' 积分**',
        '',
        '🔥 连续 **' + result.streak + '** 天' + (result.delta < result.want ? '　·　今日已达上限 ' + DAILY_CAP + '，超出部分未发放' : ''),
        '💠 当前积分 **' + result.balance + '**',
      ].filter(Boolean).join('\n');
    }

    /* ── 命令：/签到 ── */
    ctx.command({
      name: ['签到', 'checkin'],
      description: '每日签到领积分',
      async run(p) {
        const result = await doCheckin({
          userKey: String(p.senderId || ''),
          groupKey: String(p.groupId || p.senderId || 'global'),
        });
        if (result.ok !== true) return '签到失败：' + (result.error || '未知原因');
        const body = checkinBody(result);
        const sent = await ctx.base.play.sendCard(p, {
          title: result.already ? '📅 今天已经签过了' : '✅ 签到成功',
          body,
          footer: '每天 0 点刷新；连续签到每天多 +2，封顶 +12。',
          buttons: [
            { text: '🎲 掷骰', action: 'cmd:/掷骰', style: 1 },
            { text: '🔮 抽签', action: 'cmd:/抽签', style: 0 },
            ...(result.already ? [] : [{ text: '💠 看积分', action: 'cmd:/积分', style: 0 }]),
          ],
          perRow: 3,
        });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    /* ── 工具：帮群友签到（与命令同一套逻辑） ── */
    ctx.tool({
      name: 'play_checkin',
      description: '帮群友每日签到领积分。今天签过会返回 already 与连续天数，不重复给分。',
      parameters: {
        user_id: { type: 'string', required: true, description: '签到的群友 openid' },
        group_id: { type: 'string', description: '群 openid（不填按用户维度记）' },
      },
      // gate: 'play' 由模块工具包装器统一按真实调用者判定（只能给自己玩）
      gate: 'play',
      async run(args) {
        const uid = String(args?.user_id ?? '');
        if (!uid) return { ok: false, error: '缺 user_id' };
        const result = await doCheckin({
          userKey: uid,
          groupKey: String(args?.group_id || uid),
        });
        if (result.ok !== true) return { ok: false, error: result.error };
        return {
          ok: true,
          already: result.already,
          delta: result.delta ?? 0,
          streak: result.streak,
          balance: result.balance,
        };
      },
    });

    /* ── 工具：让模型能查签到状态 ── */
    ctx.tool({
      name: 'checkin_status',
      description: '查询某人今日是否已签到、连续天数与当前积分',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填用当前会话所在的群' },
          user_id: { type: 'string', description: '群友 openid' },
        },
        required: ['user_id'],
      },
      run: async (args, callCtx) => {
        // 跨群隔离：不填 group_id 时用当前会话所在群（模型不持有群号）
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const groupKey = String(args?.group_id ?? '').trim() || fromCaller;
        const userKey = String(args?.user_id ?? '');
        if (!groupKey || !userKey) return { ok: false, error: '缺少 group_id 或 user_id（当前不在群聊上下文里，请显式给出群 openid）' };
        const today = dayKey();
        const mine = load(groupKey)[userKey] ?? { lastDay: '', streak: 0, totalDays: 0 };
        return {
          ok: true,
          checkedToday: mine.lastDay === today,
          streak: mine.streak,
          totalDays: mine.totalDays,
          balance: ctx.base.ledger.balance(userKey),
        };
      },
    });

    /* ── 提示段：告诉模型有签到这回事 ── */
    ctx.prompt({
      name: 'play-checkin:hint',
      text: '群里有「签到」玩法：成员发 /签到 可每日领取积分，连续签到有加成。'
        + '被问到自己积分或签到情况时，可用 checkin_status 查询，不要凭空编造数字。',
    });

    /* ── 任务：每天凌晨清理过期状态（示例，可删） ── */
    ctx.task({
      id: 'play-checkin.gc',
      label: '签到状态清理',
      everyMs: 24 * 3600 * 1000,
      run: async () => {
        const cutoff = dayKey(Date.now() - 90 * 86400000);
        let removed = 0;
        // 走 update：清理期间有人在签到时不能互相覆盖
        await ctx.data.update('state.json', (all) => {
          const next = all && typeof all === 'object' ? { ...all } : {};
          for (const [groupKey, users] of Object.entries(next)) {
            if (!users || typeof users !== 'object') continue;
            const kept = {};
            for (const [userKey, rec] of Object.entries(users)) {
              if (rec && rec.lastDay && rec.lastDay < cutoff) { removed += 1; continue; }
              kept[userKey] = rec;
            }
            next[groupKey] = kept;
          }
          return removed > 0 ? next : undefined;
        });
        return { detail: '清理 ' + removed + ' 条超 90 天未签记录' };
      },
    });
  },
};
