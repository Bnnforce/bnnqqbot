/**
 * misc-proactive — 主动说话
 *
 * 旧插件有「主动发起」但新版一直没有。这里补最小可用版：
 * 定时挑最近有聊天的群，主动说一句。
 *
 * 安全边界（防止在群里自说自话）：
 *   · 只在 09:00–23:00 发
 *   · 每个群**每天最多 1 次**
 *   · 只挑**最近 6 小时有消息**的群（死群不打扰）
 *   · 主动消息有平台配额（60/qpm、1000/群/天），这里频率远低于上限
 *
 * @module misc-proactive
 */
const CHECK_MS = 2 * 3600_000;      // 每 2 小时检查一次
const ACTIVE_WINDOW_MS = 6 * 3600_000;  // 最近 6 小时有消息才算活跃

/** 上海时间的小时 */
function shanghaiHour(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false,
  }).formatToParts(new Date(nowMs));
  return Number(parts.find((p) => p.type === 'hour')?.value) || 0;
}

/** 今天（上海）的日期键 */
function dayKey(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(nowMs));
  const get = (t) => parts.find((p) => p.type === t)?.value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}

export default {
  id: 'misc-proactive',
  name: '主动性',
  version: '1.0.0',

  register(ctx) {
    /** 挑最近活跃的群（按历史文件修改时间判断，比 roam 字段可靠） */
    function activeGroups() {
      if (typeof ctx.base.listActiveGroups === 'function') {
        return ctx.base.listActiveGroups(6);
      }
      return [];
    }

    ctx.task({
      id: 'proactive',
      label: '主动说话',
      everyMs: CHECK_MS,
      async run() {
        if (typeof ctx.base.sendProactive !== 'function') return { detail: '缺少发送接口' };

        // ① 深夜不打扰
        const hour = shanghaiHour();
        if (hour < 9 || hour >= 23) return { detail: '非活跃时段，跳过' };

        const groups = activeGroups();
        if (groups.length === 0) return { detail: '没有活跃群' };

        const today = dayKey();
        let sent = 0;
        for (const gid of groups) {
          try {
            const roam = ctx.base.roamOf ? ctx.base.roamOf(gid) : null;
            // ② 每个群每天最多 1 次
            if (roam && String(roam.date || '') === today && Number(roam.dailyProactive || 0) > 0) continue;

            // ③ 说一句（先固定话术，等模型路由接上再换成生成）
            const text = '有人在吗 👀';
            const r = await ctx.base.sendProactive({ scope: 'group', targetId: gid, text, tag: 'proactive' });
            if (!r || r.ok !== true) continue;

            // ④ 记账
            if (ctx.base.updateRoam) {
              await ctx.base.updateRoam(gid, (cur) => ({
                ...cur,
                date: today,
                dailyProactive: String(cur.date || '') === today ? Number(cur.dailyProactive || 0) + 1 : 1,
                lastProactiveAt: Date.now(),
              }));
            }
            sent += 1;
          } catch { /* 单个群失败不影响其它 */ }
        }
        return { detail: '主动说了 ' + sent + ' 个群' };
      },
    });

    ctx.prompt({
      name: 'misc-proactive:hint',
      text: '她会在活跃时段偶尔主动开口（每群每天最多一次）。',
    });
  },
};
