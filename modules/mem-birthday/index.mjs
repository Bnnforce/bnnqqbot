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

export default {
  id: 'mem-birthday',
  name: '生日档',
  version: '1.0.0',

  register(ctx) {
    const B = ctx.base.kinds.birthday;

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
      description: '删一条生日记录：/生日删 名字 03-15',
      async run(c) {
        const groupId = String(c?.groupId ?? '');
        if (!groupId) return '生日档只能在群里用。';
        // 删除要主人权限 —— 走基础层策略（ctx.base.policy.isOwner）。
        // 之前读的是 "deps 上的 owners 字段"，而它根本不存在 → 恒为空数组 →
        // 任何人都能删。改成问 policy。
        const sender = String(c?.senderId ?? '');
        let isOwner = false;
        try {
          isOwner = ctx.base.policy?.isOwner?.(sender) === true;
        } catch { isOwner = false; }
        if (!isOwner) return '删生日记录需要主人权限。';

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

    ctx.prompt({
      name: 'mem-birthday-hint',
      text: '群里有 /生日：记录与查看群友生日（/生日 名字 03-15 添加，/生日删 名字 03-15 删除）。',
    });
  },
};
