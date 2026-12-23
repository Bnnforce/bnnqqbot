/**
 * misc-stats — 本群数据概览
 *
 * 命令：/群统计（别名 群况 / stats）。只读，本地计算：成员台账 + 近 7 天消息存档 + 本群积分榜。
 * 不调用 LLM，不发额外消息。
 */
import { dayKeysBack, summarizeGroup, formatGroupStats } from './lib/stats.mjs';

const DAYS = 7;

export default {
  id: 'misc-stats',
  name: '群统计',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['群统计', '群况', 'stats'],
      description: '本群数据概览：成员数、近 7 天消息/发言人数、发言榜与积分榜前三（只读）',
      async run(p) {
        const gid = String(p?.groupId || '').trim();
        if (!gid) return '群统计只能在群里用。';
        let members = {};
        try {
          const table = ctx.base.kinds.members.readMembers(ctx.base.deps, gid);
          members = table && table.members && typeof table.members === 'object' ? table.members : {};
        } catch { members = {}; }

        const rowsByDay = {};
        let historyOk = true;
        try {
          for (const day of dayKeysBack(DAYS)) {
            const r = ctx.base.kinds.history.readHistoryRows(ctx.base.deps, gid, day);
            rowsByDay[day] = Array.isArray(r?.rows) ? r.rows : [];
          }
        } catch { historyOk = false; }

        let topPoints = [];
        try {
          const store = ctx.base.points.createStore(ctx.base.deps, ctx.base.points.loadGameConfig(ctx.base.deps));
          const ids = Object.keys(members);
          // 空台账的群不退回全局榜；名字优先取积分记录，其次群成员台账
          topPoints = ids.length > 0
            ? ctx.base.points.top(store, { limit: 3, members: ids }).map((x) => ({
              name: String(x.name || (members[x.openid] && members[x.openid].name) || String(x.openid || '').slice(0, 8)),
              balance: Number(x.balance) || 0,
            }))
            : [];
        } catch { topPoints = []; }

        const summary = summarizeGroup({ rowsByDay, members, points: topPoints });
        const body = formatGroupStats(summary, DAYS);
        return historyOk ? body : body + '\n\n（消息存档读取失败，统计里消息数可能为 0）';
      },
    });
  },
};
