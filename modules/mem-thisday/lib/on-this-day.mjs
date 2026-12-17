/**
 * on-this-day — 去年今天（原 lib/base/misc.js 的 onThisDay，阶段 5 迁入模块）
 *
 * 从长期存档里找同一个「月-日」的历史消息（只给内容与昵称，不给 openid）。
 *
 * @module mem-thisday/lib/on-this-day
 */
import { listHistoryDays, readHistory, dayKeyOf } from './caps.mjs';

/**
 * 去年今天：同一个「月-日」的历史消息。
 *
 * @param {{paths:object, registry:object}} deps
 * @param {{groupId:string, now?:number, limit?:number}} input
 * @returns {{found:boolean, dates:string[], items:Array<{date:string,name:string,text:string}>}}
 */
export function onThisDay(deps, input) {
  const now = Number(input.now) || Date.now();
  const md = dayKeyOf(now).slice(5);
  const year = dayKeyOf(now).slice(0, 4);
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 50);
  const days = listHistoryDays(deps, input.groupId)
    .filter((d) => d.slice(5) === md && d.slice(0, 4) !== year);
  const items = [];
  for (const d of days) {
    const r = readHistory(deps, input.groupId, d, { limit: 20 });
    for (const it of r.items || []) {
      if (!it.text) continue;
      items.push({ date: d, name: it.name, text: it.text });
      if (items.length >= limit) break;
    }
    if (items.length >= limit) break;
  }
  return { found: items.length > 0, dates: days, items };
}
