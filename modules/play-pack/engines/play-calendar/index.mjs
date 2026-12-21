/**
 * play-calendar — 今日日历
 *
 * 公历 + 农历 + 干支 + 节气 + 宜忌 + 冲煞 + 星座，全部离线计算。
 * 农历历表用内嵌的 lunar-javascript（MIT，见 lib/vendor/lunar/LICENSE）。
 *
 * 为什么内嵌而不是装依赖：这台机器没有包管理器，且日历是纯计算，
 * 一个 426KB 的文件换来零网络依赖。
 *
 * @module play-calendar
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
let Solar = null;

/**
 * 加载农历历表。
 *
 * 模块跑在 {Bot}/modules/<id>/ 下，插件本体在 profile/node_modules/ 里，
 * 两者不同树 —— 所以路径由基础层提供（ctx.base.pluginRoot），
 * 再退回到"仓库布局"（模块与 lib 同级）作为开发期兜底。
 *
 * @param {string} [pluginRoot]
 */
export function loadLunar(pluginRoot) {
  if (Solar) return Solar;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    pluginRoot ? join(pluginRoot, 'lib', 'vendor', 'lunar', 'lunar.cjs') : '',
    join(here, '..', '..', 'lib', 'vendor', 'lunar', 'lunar.cjs'),
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      const mod = require(p);
      if (mod && mod.Solar) { Solar = mod.Solar; return Solar; }
    } catch { /* 试下一个 */ }
  }
  return null;
}

const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];

/** Asia/Shanghai 的今天（不依赖宿主机时区） */
function shanghaiToday(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(now));
  const get = (t) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

/**
 * 组装今日日历数据。
 *
 * @param {number} [nowMs]
 * @returns {{ok:boolean, solar?:object, lunar?:object, error?:string}}
 */
export function buildCalendar(nowMs, pluginRoot) {
  const S = loadLunar(pluginRoot);
  if (!S) return { ok: false, error: '农历历表未加载' };
  const { y, m, d } = shanghaiToday(nowMs);
  try {
    const s = S.fromYmd(y, m, d);
    const l = s.getLunar();
    const safe = (fn, fallback = '') => {
      try { const v = fn(); return v === undefined || v === null ? fallback : v; }
      catch { return fallback; }
    };
    return {
      ok: true,
      solar: {
        date: s.toYmd(),
        // lunar-javascript 的 Solar.getDay() 是「日」（几号），不是星期；星期用 getWeek()/getWeekInChinese()
        week: '星期' + (safe(() => s.getWeekInChinese()) || WEEK_CN[s.getWeek()] || ''),
        zodiac: safe(() => s.getXingZuo()),
      },
      lunar: {
        text: l.toString(),
        year: safe(() => l.getYearInGanZhi()) + '年',
        month: safe(() => l.getMonthInGanZhi()) + '月',
        day: safe(() => l.getDayInGanZhi()) + '日',
        shengxiao: safe(() => l.getYearShengXiao()),
        jieqi: safe(() => l.getJieQi()),
        festivals: [...(l.getFestivals() || []), ...(l.getOtherFestivals() || [])],
        yi: (l.getDayYi() || []).slice(0, 6),
        ji: (l.getDayJi() || []).slice(0, 6),
        chong: safe(() => l.getDayChongDesc()),
        sha: safe(() => l.getDaySha()),
        zhixing: safe(() => l.getZhiXing()),
        xi: safe(() => l.getDayPositionXiDesc()),
      },
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** 渲染成卡片正文 */
export function renderCalendar(data) {
  if (!data.ok) return '农历历表未加载，只能看公历了。';
  const s = data.solar;
  const l = data.lunar;
  // 统一版式：首行加粗公历日期 + 星期（卡片标题已是 ###，这里不再用 ## 二级标题）
  const lines = [
    '**' + s.date + '　' + s.week + '**',
    '',
    '**农历**　' + l.text,
    '**干支**　' + l.year + '　' + l.month + '　' + l.day,
    '**生肖**　' + l.shengxiao + '　·　**星座**　' + s.zodiac,
  ];
  if (l.jieqi) lines.push('**节气**　' + l.jieqi);
  if (l.festivals.length > 0) lines.push('**节日**　' + l.festivals.join('、'));
  lines.push('');
  if (l.yi.length > 0) lines.push('**宜**　' + l.yi.join('、'));
  if (l.ji.length > 0) lines.push('**忌**　' + l.ji.join('、'));
  lines.push('');
  lines.push('**冲** ' + l.chong + '　**煞** ' + l.sha + '　**值星** ' + l.zhixing + '　**喜神** ' + l.xi);
  return lines.join('\n');
}

export default {
  id: 'play-calendar',
  name: '日历',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['日历', 'rili', 'calendar'],
      description: '查今天是什么日子（公历/农历/干支/节气/宜忌）',
      async run(c) {
        const data = buildCalendar(Date.now(), ctx.base.pluginRoot);
        const body = renderCalendar(data);
        const sent = await ctx.base.play.sendCard(c, {
          title: '📅 今日',
          body,
          footer: '农历 / 干支 / 节气 / 宜忌 全部离线计算。',
          buttons: [
            { text: '抽签', action: 'cmd:/抽签', style: 1 },
            { text: '签到', action: 'cmd:/签到', style: 0 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.tool({
      name: 'get_calendar',
      description: '查今天（或指定日期）的日历：公历、农历、干支、节气、宜忌、节日、星座。',
      parameters: {
        date: { type: 'string', description: 'YYYY-MM-DD，不填默认今天' },
      },
      async run(args) {
        const raw = String(args?.date ?? '').trim();
        let nowMs = Date.now();
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
          nowMs = Date.parse(raw + 'T04:00:00Z');
          if (!Number.isFinite(nowMs)) return { ok: false, error: '日期解析失败' };
        }
        const data = buildCalendar(nowMs, ctx.base.pluginRoot);
        if (!data.ok) return { ok: false, error: data.error || '农历历表未加载' };
        return {
          ok: true,
          solar: data.solar,
          lunar: data.lunar,
        };
      },
    });

    ctx.prompt({
      name: 'play-calendar:hint',
      text: '可以用 get_calendar 查今天的农历、干支、节气、宜忌。用户问"今天几号""什么日子""宜不宜"时用它。',
    });
  },
};
