/**
 * misc-work — 工作协同：待办 / 日程（数据走模块隔离目录 content/modules/misc-work/）
 *
 * 命令：/待办（列表 / 添加 / 完成 / 删除）、/日程（列表 / 添加）
 * 工具：read_work（模型查群内待办与日程，不编造）
 * 任务：misc-work.due 每 60s 扫到期日程并提醒（走 promptAgent 让 agent 生成一句话）
 */

const MAX_TODOS = 100;
const MAX_SCHEDULES = 100;
const DAY = 86400_000;

/** 时间解析：HH:MM / 明天 HH:MM / N分钟后 / N小时后 / YYYY-MM-DD HH:MM；失败返回 0 */
export function parseWhen(text, now = Date.now()) {
  const s = String(text || '').trim();
  if (!s) return 0;
  let m = /^(\d+)\s*(分钟|分|min)\s*后/.exec(s);
  if (m) return now + Number(m[1]) * 60_000;
  m = /^(\d+)\s*(小时|时|h)\s*后/.exec(s);
  if (m) return now + Number(m[1]) * 3600_000;
  m = /^(\d{4}-\d{2}-\d{2})\s+(\d{1,2})[:：](\d{2})$/.exec(s);
  if (m) {
    const t = Date.parse(m[1] + 'T' + String(m[2]).padStart(2, '0') + ':' + m[3] + ':00+08:00');
    return Number.isFinite(t) ? t : 0;
  }
  m = /^(明天|明日)?\s*(\d{1,2})[:：](\d{2})$/.exec(s);
  if (m) {
    const h = Number(m[2]); const mi = Number(m[3]);
    if (h > 23 || mi > 59) return 0;
    const d = new Date(now + 8 * 3600 * 1000);
    d.setUTCHours(h, mi, 0, 0);
    if (m[1]) d.setUTCDate(d.getUTCDate() + 1);
    let ts = d.getTime() - 8 * 3600 * 1000;
    if (!m[1] && ts <= now) ts += DAY;
    return ts;
  }
  return 0;
}

/**
 * 解析「时间 + 内容」整段文本（/日程 与 /日程 添加 共用）。
 *
 * 时间可能带空格（明天 09:00 / 2026-12-25 14:30），所以按前缀逐段试：
 *   · 先试最长前缀（整串到第 3 个空白 / 第 2 段），再退化到第 1 段；
 *   · 解析出时间后，剩余部分就是内容（内容允许含空格）；
 *   · 都解析不出 → 看第一段是否"像时间"：像（含数字+冒号/「后」/日期）就给时间错误提示，
 *     不像就当作裸写法但缺时间。
 * 返回 { at, text } / { kind:'time', error } / { kind:'parse', error }。
 */
export function parseScheduleText(input, now = Date.now()) {
  const s = String(input ?? '').trim();
  if (!s) return { kind: 'parse', error: '日程内容不能为空。' };
  const parts = s.split(/\s+/);
  // 先试带空格的整段时间（明天 09:00 / 2026-12-25 14:30），再试不带空格的单段（10分钟后 / 18:30），
  // 最后才试两段组合；避免「10分钟后 喝水」被切成「10分钟后 喝水」整段解析失败。
  const tries = [parts[0], parts.length >= 2 ? parts.slice(0, 2).join(' ') : '', parts.length >= 3 ? parts.slice(0, 3).join(' ') : ''];
  for (const cand of tries) {
    if (!cand) continue;
    const at = parseWhen(cand, now);
    if (!at) continue;
    const text = s.slice(cand.length).trim().slice(0, 120);
    if (!text) return { kind: 'parse', error: '日程内容不能为空。' };
    return { at, text };
  }
  const first = parts[0];
  const looksTime = /[:：]|后|明天|今日|\d{1,2}[-/]\d{1,2}/.test(first);
  if (looksTime && parts.length >= 2) {
    // 时间像但解析失败（比如 25:00 或 明天没写几点）
    const two = parts.length >= 2 ? parts.slice(0, 2).join(' ') : '';
    const at = parseWhen(two, now);
    if (!at) return { kind: 'time', error: '时间格式不认识：支持 HH:MM、明天 HH:MM、YYYY-MM-DD HH:MM、N分钟后、N小时后。' };
  }
  return { kind: 'parse', error: '格式：/日程 [添加] <时间> <内容>（如 明天 09:00 开会）' };
}

function fmt(ms) {
  try { return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }); } catch { return String(ms); }
}

export default {
  id: 'misc-work',
  name: '待办与日程',
  version: '1.0.0',

  register(ctx) {
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');
    const load = () => ctx.data.json('work.json', {});
    const mutate = (fn) => ctx.data.update('work.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
    const groupOf = (p) => (p?.scope === 'group' && gkOf(p) && gkOf(p) !== 'global') ? gkOf(p) : '';
    /**
     * 能不能改/删这一条（待办、日程）。
     *
     * 规则：自己加的可以；主人/管理员可以改任何人的。
     * 旧数据没有 `byId`（只有昵称），按保守处理——只给主人/管理员，
     * 否则任何人都能凭一条过期昵称删别人的条目。
     */
    const canEditItem = (item, p) => {
      const uid = String(p?.senderId || '');
      if (!uid) return false;
      const pf = String(p?.platform || p?.replyTarget?.platform || '');
      try { if (ctx.isOwner(uid, pf) || ctx.canManage(uid, pf)) return true; } catch { /* 门禁读不到就按非主人 */ }
      return Boolean(item && String(item.byId || '') && String(item.byId) === uid);
    };

    /* ── /待办 ── */
    ctx.command({
      name: ['待办', 'todo'],
      description: '群待办：/待办 查看 | /待办 添加 内容 | /待办 完成 <序号> | /待办 删除 <序号>',
      async run(p) {
        const gk = groupOf(p); if (!gk) return '这个命令只能在群里用。';
        const raw = String(p.args || '').trim();
        const uid = String(p.senderId || ''); const name = String(p.senderName || uid).slice(0, 20);
        const g = load()[gk] || {};
        const todos = Array.isArray(g.todos) ? g.todos : [];
        if (!raw || raw === '查看' || raw === 'list') {
          if (!todos.length) return '本群还没有待办（/待办 添加 内容）。';
          const lines = todos.map((t, i) => (i + 1) + '. ' + (t.done ? '[x] ' : '[ ] ') + t.text + (t.by ? ' — ' + t.by : ''));
          return ['✅ **待办清单**（' + todos.filter((t) => !t.done).length + ' 未完成 / ' + todos.length + ' 总）', ''].concat(lines).concat(['', '/待办 完成 <序号> · /待办 删除 <序号>']).join('\n');
        }
        if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
          const text = raw.slice(raw.indexOf(' ') + 1).trim().slice(0, 120);
          if (!text) return '格式：/待办 添加 内容';
          await mutate((next) => { const x = next[gk] || (next[gk] = {}); x.todos = (Array.isArray(x.todos) ? x.todos : []).concat([{ id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, by: name, byId: uid, at: Date.now(), done: false }]).slice(-MAX_TODOS); return next; });
          return '✅ 已添加待办：' + text;
        }
        if (raw.startsWith('完成 ') || raw.startsWith('done ')) {
          const n = Number(raw.split(/\s+/)[1]);
          if (!Number.isFinite(n) || n < 1) return '格式：/待办 完成 <序号>';
          let hit = null;
          await mutate((next) => { const cur = next[gk]?.todos; if (!Array.isArray(cur) || !cur[n - 1]) return undefined; cur[n - 1].done = true; cur[n - 1].doneAt = Date.now(); hit = cur[n - 1]; return next; });
          return hit ? ('☑️ 已完成：' + hit.text) : '没有第 ' + n + ' 条待办。';
        }
        if (raw.startsWith('删除 ') || raw.startsWith('del ')) {
          const n = Number(raw.split(/\s+/)[1]);
          if (!Number.isFinite(n) || n < 1) return '格式：/待办 删除 <序号>';
          const target = Array.isArray(todos) ? todos[n - 1] : null;
          if (!target) return '没有第 ' + n + ' 条待办。';
          if (!canEditItem(target, p)) return '只能删自己加的待办（主人/管理员可删任何人的）。';
          let hit = null;
          await mutate((next) => { const cur = next[gk]?.todos; if (!Array.isArray(cur) || !cur[n - 1] || String(cur[n - 1].id) !== String(target.id)) return undefined; cur.splice(n - 1, 1); hit = true; return next; });
          return hit ? '🗑️ 已删除第 ' + n + ' 条待办。' : '待办已变化，重试一次。';
        }
        return '格式：/待办 查看 | /待办 添加 内容 | /待办 完成 <序号> | /待办 删除 <序号>';
      },
    });

    /* ── /日程 ── */
    ctx.command({
      name: ['日程', 'schedule'],
      description: '群日程：/日程 查看 | /日程 [添加] <时间> <内容>（如 明天 09:00 开会）| /日程 取消 <序号>',
      async run(p) {
        const gk = groupOf(p); if (!gk) return '这个命令只能在群里用。';
        const raw = String(p.args || '').trim();
        const g = load()[gk] || {};
        const items = (Array.isArray(g.schedules) ? g.schedules : []).filter((s) => !s.cancelled);
        if (!raw || raw === '查看' || raw === 'list') {
          if (!items.length) return '本群还没有日程（/日程 添加 明天 09:00 开会）。';
          const sorted = items.slice().sort((a, b) => a.at - b.at);
          return ['📅 **群日程**', ''].concat(sorted.map((s, i) => (i + 1) + '. ' + fmt(s.at) + ' — ' + s.text + (s.by ? '（' + s.by + '）' : ''))).join('\n');
        }
        if (raw.startsWith('取消 ') || raw.startsWith('del ') || raw.startsWith('cancel ')) {
          const n = Number(raw.split(/\s+/)[1]);
          if (!Number.isFinite(n) || n < 1) return '格式：/日程 取消 <序号>';
          const target = items[n - 1];
          if (!target) return '没有第 ' + n + ' 条日程。';
          if (!canEditItem(target, p)) return '只能取消自己加的日程（主人/管理员可取消任何人的）。';
          let hit = null;
          await mutate((next) => { const cur = (next[gk]?.schedules || []).filter((s) => !s.cancelled); const one = cur.find((s) => String(s.id) === String(target.id)); if (!one) return undefined; one.cancelled = true; hit = one; return next; });
          return hit ? ('🗑️ 已取消：' + hit.text) : '日程已变化，重试一次。';
        }
        // 添加：支持「/日程 添加 明天 09:00 开会」与裸写法「/日程 明天 09:00 开会」
        if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
          const rest = raw.slice(raw.indexOf(' ') + 1).trim();
          const r = parseScheduleText(rest);
          if (r.error) return r.error;
          const name = String(p.senderName || p.senderId || '').slice(0, 20);
          await mutate((next) => { const x = next[gk] || (next[gk] = {}); x.schedules = (Array.isArray(x.schedules) ? x.schedules : []).concat([{ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: r.at, text: r.text, by: name, byId: String(p.senderId || ''), created: Date.now(), cancelled: false, notified: false }]).slice(-MAX_SCHEDULES); return next; });
          return '📅 已添加日程：' + fmt(r.at) + ' — ' + r.text;
        }
        const bare = parseScheduleText(raw);
        if (!bare.error) {
          const name = String(p.senderName || p.senderId || '').slice(0, 20);
          await mutate((next) => { const x = next[gk] || (next[gk] = {}); x.schedules = (Array.isArray(x.schedules) ? x.schedules : []).concat([{ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: bare.at, text: bare.text, by: name, byId: String(p.senderId || ''), created: Date.now(), cancelled: false, notified: false }]).slice(-MAX_SCHEDULES); return next; });
          return '📅 已添加日程：' + fmt(bare.at) + ' — ' + bare.text;
        }
        if (bare.kind === 'time') return bare.error;
        return '格式：/日程 查看 | /日程 [添加] <时间> <内容>（如 明天 09:00 开会）| /日程 取消 <序号>';
      },
    });

    /* ── 到期提醒：每 60s 扫一次，交给 agent 生成一句提醒 ── */
    ctx.task({
      id: 'misc-work.due',
      label: '日程到期提醒',
      everyMs: 60_000,
      async run() {
        const now = Date.now(); const all = load(); let fired = 0;
        for (const [gk, g] of Object.entries(all)) {
          const list = Array.isArray(g?.schedules) ? g.schedules : [];
          for (const s of list) {
            if (s.notified || s.cancelled || s.at > now || s.at < now - 30 * 60_000) continue;
            let ok = false;
            try {
              if (typeof ctx.base.promptAgent === 'function') {
                const r = await ctx.base.promptAgent({ scope: 'group', targetId: gk, text: '（日程提醒）现在是 ' + fmt(s.at) + '，日程：' + s.text + '。请用一句话提醒群友。', tag: 'work-schedule' });
                ok = Boolean(r && r.ok);
              }
            } catch { ok = false; }
            await mutate((next) => { const cur = next[gk]?.schedules; if (!Array.isArray(cur)) return undefined; const hit = cur.find((x) => x.id === s.id); if (hit) { hit.notified = true; hit.notifiedAt = now; hit.notifiedOk = ok; } return next; });
            fired += 1;
          }
        }
        return { detail: fired ? ('触发 ' + fired + ' 条日程提醒') : '无到期日程' };
      },
    });

    /* ── 只读工具 ── */
    ctx.tool({
      name: 'read_work',
      description: '读取本群待办与日程（未完成优先）。',
      parameters: { type: 'object', properties: { group_id: { type: 'string', description: '群 id；不填用当前会话所在群' } }, required: [] },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const g = load()[gk] || {};
        return {
          ok: true,
          todos: (g.todos || []).slice(-50).map((t) => ({ text: t.text, done: t.done === true, by: t.by || '' })),
          schedules: (g.schedules || []).filter((s) => !s.cancelled).slice(-50).map((s) => ({ at: s.at, text: s.text, by: s.by || '' })),
        };
      },
    });

    ctx.prompt({
      name: 'misc-work:hint',
      text: '群里有待办与日程：/待办 查看/添加/完成/删除、/日程 查看/添加/取消。被问到待办或日程时先 read_work 查真实数据，不要编造；没有就照实说。',
    });
  },
};