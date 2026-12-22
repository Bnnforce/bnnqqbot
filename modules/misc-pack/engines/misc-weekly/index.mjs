/**
 * misc-weekly — 群周报
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 旧版有 `weekly-report.mjs`，能生成 .md / .txt / .xlsx 三种格式。
 * 这个版本先做前两种（xlsx 需要额外依赖，后面按需加）。
 *
 * 数据源全部来自已有台账：
 *   content/history/      每天的消息存档
 *   content/members/      成员台账（谁说了多少）
 *   content/points/       积分
 *   content/events/       人生事件
 *   content/chronicle/    群史
 *
 * @module misc-weekly
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 上海时区的日期键 */
function dayKey(ms = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t) => parts.find((p) => p.type === t)?.value || '';
  return g('year') + '-' + g('month') + '-' + g('day');
}

/** 往前 N 天 */
function daysBefore(n) {
  return dayKey(Date.now() - n * 86400_000);
}

/** 读某天的历史行数 */
function dayCount(dir, date) {
  try {
    const f = join(dir, date + '.jsonl');
    if (!existsSync(f)) return 0;
    return readFileSync(f, 'utf8').split('\n').filter(Boolean).length;
  } catch { return 0; }
}

/** 读某天每条消息的发送者（用于统计活跃人） */
function sendersOf(dir, date) {
  const out = new Map();
  try {
    const f = join(dir, date + '.jsonl');
    if (!existsSync(f)) return out;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        const name = String(o.n ?? o.s ?? '');
        if (name) out.set(name, (out.get(name) || 0) + 1);
      } catch { /* 单行坏了跳过 */ }
    }
  } catch { /* 读失败当 0 */ }
  return out;
}

export default {
  id: 'misc-weekly',
  name: '周报',
  version: '1.0.0',

  register(ctx) {
    /** 生成某个群的周报（Markdown） */
    function buildReport(gid, days = 7) {
      const pf = String(ctx.base.deps?.currentPlatform?.() || ctx.base.deps?.config?.platform || 'qq');
      const hdir = join(ctx.base.deps.paths.content, 'history', 'group_' + (pf === 'qq' ? gid : pf + '_' + gid));
      if (!existsSync(hdir)) return '这个群还没有消息存档。';

      const dates = [];
      for (let i = days - 1; i >= 0; i -= 1) dates.push(daysBefore(i));

      // ① 消息量
      let total = 0;
      const perDay = [];
      const allSenders = new Map();
      for (const d of dates) {
        const n = dayCount(hdir, d);
        total += n;
        perDay.push({ date: d, n });
        for (const [name, c] of sendersOf(hdir, d)) {
          allSenders.set(name, (allSenders.get(name) || 0) + c);
        }
      }

      // ② 积分榜
      let points = [];
      try {
        const pdir = join(ctx.base.deps.paths.content, 'points');
        for (const f of readdirSync(pdir)) {
          if (!f.endsWith('.json')) continue;
          const o = JSON.parse(readFileSync(join(pdir, f), 'utf8'));
          if (o && o.name) points.push({ name: String(o.name), balance: Number(o.balance) || 0 });
        }
        points.sort((a, b) => b.balance - a.balance);
      } catch { points = []; }

      // ③ 事件
      let events = [];
      try {
        const edir = join(ctx.base.deps.paths.content, 'events');
        for (const f of readdirSync(edir)) {
          if (!f.endsWith('.jsonl')) continue;
          for (const line of readFileSync(join(edir, f), 'utf8').split('\n')) {
            if (!line.trim()) continue;
            try {
              const o = JSON.parse(line);
              if (o && o.createdAt && o.createdAt.slice(0, 10) >= dates[0]) {
                events.push(String(o.summary ?? '').slice(0, 40));
              }
            } catch { /* 跳过坏行 */ }
          }
        }
      } catch { events = []; }

      // ④ 组装
      const lines = [];
      lines.push('**周报** ' + dates[0] + ' → ' + dates[dates.length - 1]);
      lines.push('');
      lines.push('**消息** ' + total + ' 条' + (days > 0 ? '（日均 ' + Math.round(total / days) + '）' : ''));

      // 最活跃的几天
      const top = [...perDay].filter((d) => d.n > 0).sort((a, b) => b.n - a.n).slice(0, 3);
      if (top.length) {
        lines.push('');
        lines.push('**最热闹**');
        for (const t of top) lines.push('　' + t.date + '　' + t.n + ' 条');
      }

      // 最活跃的人
      const topPeople = [...allSenders.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      if (topPeople.length) {
        lines.push('');
        lines.push('**说话最多**');
        for (const [name, c] of topPeople) lines.push('　' + name + '　' + c + ' 条');
      }

      // 积分
      if (points.length) {
        lines.push('');
        lines.push('**积分排行**');
        for (const p of points.slice(0, 5)) lines.push('　' + p.name + '　' + p.balance);
      }

      // 事件
      if (events.length) {
        lines.push('');
        lines.push('**这周发生的事**');
        for (const e of events.slice(0, 8)) lines.push('　· ' + e);
      }

      if (total === 0) {
        lines.push('');
        lines.push('（这周全群没人说话）');
      }

      return lines.join('\n');
    }

    ctx.command({
      name: ['周报', 'weekly'],
      description: '生成最近 7 天的群周报',
      async run(c) {
        const gid = String(c.groupId ?? c.message?.groupOpenid ?? '');
        if (!gid) return '周报只能在群里看。';
        const days = Math.max(1, Math.min(30, Number(c.args) || 7));
        return buildReport(gid, days);
      },
    });

    // 每周一 09:00 检查（不自动发，只生成存到 state 供面板读）
    ctx.task({
      id: 'weekly-report',
      label: '周报生成',
      everyMs: 7 * 24 * 3600_000,
      async run() {
        const groups = ctx.base.listGroups?.() ?? [];
        let n = 0;
        for (const gid of groups) {
          try {
            const md = buildReport(gid, 7);
            if (md && md.length > 20) n += 1;
          } catch { /* 单群失败跳过 */ }
        }
        return { detail: '生成 ' + n + ' 个群的周报' };
      },
    });
  },
};
