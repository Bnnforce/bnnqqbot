/**
 * mem-birthday — 生日档
 *
 * 数据是 `content/birthday/<gid>/MM-DD-名字.md`（人手可读的 markdown），
 * 由基础层 kinds 层负责读写，模块只做命令与展示。
 *
 * 命令：
 *   /生日            本群生日档（按日期排，最近要过生日的在前）
 *   /生日 <名字> <MM-DD>   加一条
 *   /生日删 <名字> <MM-DD> 删一条（移到归档，不真删）
 */
import { setCaps } from './lib/caps.mjs';
import { makeReadBirthdayTool } from './lib/read-birthday.mjs';
import { makeWriteBirthdayAddTool } from './lib/write-birthday-add.mjs';
import { makeWriteBirthdayRemoveTool } from './lib/write-birthday-remove.mjs';

/** 距离生日还有几天（0 = 今天） */
function daysUntil(month, day, now = Date.now()) {
  const t = new Date(now + 8 * 3600_000);
  const year = t.getUTCFullYear();
  const make = (y) => Date.UTC(y, month - 1, day);
  const today = Date.UTC(year, t.getUTCMonth(), t.getUTCDate());
  let d = Math.round((make(year) - today) / 86400000);
  if (d < 0) d = Math.round((make(year + 1) - today) / 86400000);
  return d;
}

function describeDays(d) {
  if (d === 0) return '就是今天';
  if (d === 1) return '明天';
  if (d <= 30) return d + ' 天后';
  return '';
}


/** 自动提醒的小时（上海时区），默认 9 点。 */
const ANNOUNCE_HOUR = 9;
/** 每天检查一次就够：按 dateKey 去重，多检查也不会重复发。 */
const CHECK_MS = 3600_000;

/** 上海时区的 { y, m, d, h, dateKey }。 */
function shanghaiNow(now = Date.now()) {
  const t = new Date(now + 8 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth() + 1;
  const d = t.getUTCDate();
  return { y, m, d, h: t.getUTCHours(), dateKey: y + '-' + p(m) + '-' + p(d) };
}

/**
 * 组装生日提醒 prompt。
 *
 * 三种形态（旧插件验证过的设计）：
 *   ① 只有别人     → 常规第三人称祝福
 *   ② 只有她自己   → 第一人称自祝 + 许愿（不能用「祝XX生日快乐」这种第三人称傻话）
 *   ③ 她和别人同天 → 先祝别人，再顺带提自己并许愿
 *
 * @param {{m:number,d:number}} ymd
 * @param {string[]} others 除她以外的寿星
 * @param {boolean} selfToday 她自己今天生日
 * @param {string} selfName 当前人格名
 * @returns {string}
 */
function birthdayPrompt(ymd, others, selfToday, selfName) {
  const who = selfName || '当前人格';
  const head = '【生日提醒】今天是 ' + ymd.m + ' 月 ' + ymd.d + ' 日，';
  const tail = '不要 @ 任何人，不要提系统、记忆、规则，也不要解释为什么发。只发祝福本身。';
  const othersText = others.join('、');

  if (selfToday && others.length > 0) {
    return head + '本群今天生日：' + othersText + '；今天也是你自己（' + who + '）的生日。'
      + '请用' + who + '的口吻发一条简短祝福：先祝' + othersText + '生日快乐，'
      + '再顺带提一句今天也是你自己的生日，并**以第一人称（我）许一个生日愿望**；'
      + '说自己的部分只能用第一人称，绝对不要用第三人称说「祝' + who + '生日快乐」。' + tail;
  }
  if (selfToday) {
    return head + '**今天是你自己的生日**。'
      + '请用' + who + '的口吻发一条简短的生日自祝：像真的在给自己过生日那样，'
      + '**以第一人称（我）许一个生日愿望**，可以带一点傲娇或俏皮；'
      + '绝对不要用第三人称说「祝' + who + '生日快乐」这种话。' + tail;
  }
  return head + '本群今天生日：' + othersText + '。'
    + '请用' + who + '的语气发一句简短的生日祝福；只发祝福，' + tail;
}

/** 取当前群的人格名（用于判断「是不是她自己过生日」）。 */
function personaNameOf(ctx) {
  try {
    const base = ctx && ctx.base;
    if (base && typeof base.personaCompact === 'function') {
      const txt = String(base.personaCompact() || '');
      const m = /^#\s*(.+)$/m.exec(txt) || /名字[:：]\s*(\S+)/.exec(txt);
      if (m) return m[1].trim();
    }
  } catch { /* 取不到就用默认 */ }
  return '';
}

/** 所有有生日档的群。 */
function birthdayGroupsOf(ctx) {
  try {
    const base = ctx && ctx.base;
    if (base && typeof base.listGroups === 'function') {
      const all = base.listGroups();
      if (Array.isArray(all)) return all.map(String).filter(Boolean);
    }
  } catch { /* ignore */ }
  return [];
}

export default {
  id: 'mem-birthday',
  name: '生日档',
  version: '1.0.0',

  register(ctx) {
    const B = ctx.base.kinds.birthday;
    // 阶段 5：生日读写工具从基础层迁入模块
    setCaps({
      kinds: ctx.base.kinds, valid: ctx.base.valid, dataPolicy: ctx.base.dataPolicy,
      actor: ctx.base.actor, registry: ctx.base.registry,
    });
    const toolDeps = { ...ctx.base.deps, logger: ctx.logger };
    const birthdayTools = [
      makeReadBirthdayTool(toolDeps), makeWriteBirthdayAddTool(toolDeps), makeWriteBirthdayRemoveTool(toolDeps),
    ];

    const parseDate = (raw) => {
      // 支持 1-19 / 01-19 / 01/19 / 0119
      const m = String(raw || '').trim().match(/^(\d{1,2})[-\/.月]?(\d{1,2})日?$/);
      if (!m) return null;
      const month = Number(m[1]);
      const day = Number(m[2]);
      if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) return null;
      return { month, day };
    };

    ctx.command({
      name: ['生日'],
      description: '看本群生日档；加一条：/生日 名字 03-15',
      async run(c) {
        const groupId = String(c?.groupId ?? '');
        if (!groupId) return '生日档只能在群里用。';
        const rest = String(c?.text ?? '').replace(/^\/生日\s*/, '').trim();

        // 无参数 → 列表
        if (!rest) {
          const list = B.listBirthdays(ctx.base.deps, groupId) ?? [];
          if (list.length === 0) return '本群还没有生日记录。加一条：/生日 名字 03-15';
          const now = Date.now();
          const rows = list
            .map((x) => ({ ...x, left: daysUntil(x.month, x.day, now) }))
            .sort((a, b) => a.left - b.left);
          const upcoming = rows.slice(0, 5).map((x) => {
            const mmdd = String(x.month).padStart(2, '0') + '-' + String(x.day).padStart(2, '0');
            const near = describeDays(x.left);
            return '· ' + mmdd + ' ' + (x.name || '?') + (near ? '（' + near + '）' : '');
          });
          return '本群生日档（共 ' + rows.length + ' 条）：\n' + upcoming.join('\n');
        }

        // 带参数 → 添加：/生日 名字 03-15
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) return '格式：/生日 名字 03-15';
        const date = parseDate(parts[parts.length - 1]);
        if (!date) return '日期看不懂，用 03-15 这种格式。';
        const name = parts.slice(0, -1).join(' ');
        const r = await B.addBirthday(ctx.base.deps, {
          groupId,
          name,
          month: date.month,
          day: date.day,
          by: String(c?.senderId ?? ''),
        });
        if (!r.ok) return '没加成：' + (r.error || '未知原因');
        return '已记下：' + r.line;
      },
    });

    ctx.command({
      name: ['生日删'],
      ownerOnly: true,
      description: '删一条生日记录：/生日删 名字 03-15',
      async run(c) {
        const groupId = String(c?.groupId ?? '');
        if (!groupId) return '生日档只能在群里用。';
        // 删除要主人权限 —— 走基础层管理门禁（ctx.canManage：规则 gates.owner 可调）。
        // 之前读的是 "deps 上的 owners 字段"，而它根本不存在 → 恒为空数组 →
        // 任何人都能删。改成问基础层。
        const sender = String(c?.senderId ?? '');
        let allowed = false;
        try {
          allowed = ctx.canManage(sender) === true;
        } catch { allowed = false; }
        if (!allowed) return '删生日记录需要主人权限。';

        const rest = String(c?.text ?? '').replace(/^\/生日删\s*/, '').trim();
        const parts = rest.split(/\s+/).filter(Boolean);
        if (parts.length < 2) return '格式：/生日删 名字 03-15';
        const date = parseDate(parts[parts.length - 1]);
        if (!date) return '日期看不懂，用 03-15 这种格式。';
        const name = parts.slice(0, -1).join(' ');
        const fileName = B.birthdayFileName(date.month, date.day, name);
        const r = await B.removeBirthday(ctx.base.deps, { groupId, fileName });
        if (!r.ok) return '没删成：' + (r.error || '没找到这条记录');
        return '已删除 ' + fileName + '（移到归档，可恢复）。';
      },
    });

    /* ── 定时任务：生日自动提醒 ──
     *
     * 每小时查一次（不降频）：这是**日界任务**，轮询精度直接决定祝福的延迟。
     * 靠 dateKey 去重，多扫几次不会重复发。
     */
    ctx.task({
      id: 'birthday-auto',
      label: '生日自动提醒',
      everyMs: CHECK_MS,
      async run() {
        const base = ctx.base;
        if (!base || typeof base.promptAgent !== 'function') {
          return { detail: '缺少提示注入接口' };
        }
        const ymd = shanghaiNow();
        if (ymd.h < ANNOUNCE_HOUR) return { detail: '未到提醒时段（' + ANNOUNCE_HOUR + ' 点后）' };

        const deps = base.deps;
        const selfName = personaNameOf(ctx);
        const groups = birthdayGroupsOf(ctx);
        if (groups.length === 0) return { detail: '没有群' };

        let sent = 0;
        let skipped = 0;
        for (const gid of groups) {
          try {
            const all = B.listBirthdaysDetailed(deps, gid) || [];
            const todays = all.filter((x) => Number(x.month) === ymd.m && Number(x.day) === ymd.d);
            if (todays.length === 0) continue;

            // 按日去重：ctx.data 是模块隔离数据层，json() 读 / writeJson() 写
            const state = (() => {
              try { return ctx.data?.json?.('auto-state.json', {}) ?? {}; } catch { return {}; }
            })();
            if (String(state[gid] ?? '') === ymd.dateKey) { skipped += 1; continue; }

            const names = todays.map((x) => String(x.name || ''));
            const others = names.filter((n) => n !== selfName);
            const selfToday = names.length > others.length;
            const prompt = birthdayPrompt(ymd, others, selfToday, selfName);

            // 提示词交给 agent 生成祝福，不能把提示原样发到 QQ
            const r = await base.promptAgent({ scope: 'group', targetId: gid, text: prompt, tag: 'birthday' });
            if (r && r.ok) {
              try {
                state[gid] = ymd.dateKey;
                ctx.data?.writeJson?.('auto-state.json', state);
              } catch { /* 记不上就靠下次再判 */ }
              sent += 1;
            } else {
              skipped += 1;
            }
          } catch { skipped += 1; }
        }
        return { detail: '祝福 ' + sent + ' 群，跳过 ' + skipped };
      },
    });

    /* ── 迁移工具：read_birthday / write_birthday_add / write_birthday_remove ── */
    for (const t of birthdayTools) ctx.tool(t);

    ctx.prompt({
      name: 'mem-birthday-hint',
      text: '群里有 /生日：记录与查看群友生日（/生日 名字 03-15 添加，/生日删 名字 03-15 删除）。',
    });
  },
};
