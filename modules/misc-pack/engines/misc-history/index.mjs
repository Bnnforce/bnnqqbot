/**
 * misc-history — 搜索本群历史消息
 *
 * 命令：/历史 [关键词]（别名 搜历史 / history）。只读，扫描最近 7 天存档；
 * 无关键词展示最近 10 条，有关键词按包含匹配（不区分大小写）从新到旧最多 10 条。
 */
import { filterHistoryRows, formatHistoryRow } from './lib/search.mjs';

const DAYS = 7;
const LIMIT = 10;

export default {
  id: 'misc-history',
  name: '历史搜索',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['历史', '搜历史', 'history'],
      description: '搜索本群最近 7 天的历史消息：/历史 [关键词]（不带关键词看最近 10 条；只读）',
      async run(p) {
        const gid = String(p?.groupId || '').trim();
        if (!gid) return '历史消息只能在群里搜。';
        const kw = String(p?.args || '').trim();
        const kinds = ctx.base.kinds && ctx.base.kinds.history ? ctx.base.kinds.history : null;
        if (!kinds || typeof kinds.listHistoryDays !== 'function' || typeof kinds.readHistoryRows !== 'function') return '消息存档读取不可用。';
        let days = [];
        try { days = kinds.listHistoryDays(ctx.base.deps, gid); } catch { days = []; }
        const recent = (Array.isArray(days) ? days : []).slice(-DAYS).reverse();
        if (recent.length === 0) return '本群还没有消息存档。';
        const out = [];
        for (const day of recent) {
          let rows = [];
          try { const r = kinds.readHistoryRows(ctx.base.deps, gid, day); rows = Array.isArray(r?.rows) ? r.rows : []; } catch { rows = []; }
          const hits = filterHistoryRows(rows, kw);
          for (let i = hits.length - 1; i >= 0 && out.length < LIMIT; i -= 1) out.push(formatHistoryRow(hits[i], day));
          if (out.length >= LIMIT) break;
        }
        if (out.length === 0) return kw ? ('最近 ' + recent.length + ' 天没有找到包含「' + kw + '」的消息。') : '本群最近没有可显示的消息。';
        const title = '**📜 历史消息**' + (kw ? '（关键词：' + kw + '）' : '') + ' · 最近 ' + recent.length + ' 天';
        return [title, ''].concat(out).join('\n');
      },
    });
  },
};
