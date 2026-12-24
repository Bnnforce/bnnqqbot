/**
 * misc-social — 群社交能力：投票 / 报名 / 提醒 / 公告 / 群规 / 警告 / 抽奖
 *
 * 数据全在模块隔离目录（content/modules/misc-social/），按群分桶，不污染其它 kind。
 * 提醒的定时触发用一个 30s 的 ctx.task 扫描；只在群里生效，跨群隔离。
 * 投票/报名/抽奖用 type1 按钮（play 动作通配符），不支持按钮的平台退回编号/文字命令。
 */

const DAY = 86400_000;

function dayKey(ms = Date.now()) {
  const shifted = new Date(ms + 8 * 3600 * 1000);
  return shifted.toISOString().slice(0, 10);
}

/** 解析提醒时间 → 绝对毫秒；支持 N分钟后 / N小时后 / HH:MM / 明天 HH:MM；失败返回 0 */
export function parseRemindTime(text, now = Date.now()) {
  const s = String(text || '').trim();
  if (!s) return 0;
  let m = /^(\d+)\s*(分钟|分|min)\s*后/.exec(s);
  if (m) return now + Number(m[1]) * 60_000;
  m = /^(\d+)\s*(小时|时|h)\s*后/.exec(s);
  if (m) return now + Number(m[1]) * 3600_000;
  m = /^(\d+)\s*(天|d)\s*后/.exec(s);
  if (m) return now + Number(m[1]) * DAY;
  m = /^(明天|明日)?\s*(\d{1,2})[:：](\d{2})$/.exec(s);
  if (m) {
    const h = Number(m[2]); const mi = Number(m[3]);
    if (h > 23 || mi > 59) return 0;
    const d = new Date(now + 8 * 3600 * 1000);
    d.setUTCHours(h, mi, 0, 0);
    let ts = d.getTime() - 8 * 3600 * 1000;
    if (ts <= now) ts += DAY;
    if (m[1]) { d.setUTCDate(d.getUTCDate() + 1); ts = d.getTime() - 8 * 3600 * 1000; }
    return ts;
  }
  return 0;
}

export default {
  id: 'misc-social',
  name: '群社交',
  version: '1.0.0',

  register(ctx) {
    const cfg = ctx.base.config || {};
    const nowMs = () => Date.now();
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');
    const load = () => ctx.data.json('social.json', {});
    const mutate = (mutator) => ctx.data.update('social.json', (cur) => {
      const next = cur && typeof cur === 'object' ? { ...cur } : {};
      return mutator(next);
    });
    const needGroup = (p) => (p?.scope !== 'group' || !gkOf(p) || gkOf(p) === 'global') ? '这个命令只能在群里用。' : '';

    /** 发送（走统一卡片/消息出口；失败返回文本由命令兜底） */
    async function say(p, text) {
      if (p?.bot && p?.replyTarget) {
        try {
          const r = await ctx.base.play.sendCard(p, { body: text });
          if (r && r.ok) return { kind: 'noop' };
        } catch { /* 退回文本 */ }
      }
      return text;
    }

    /* ── 投票 ── */
    ctx.command({
      name: ['投票', 'poll'],
      description: '发起投票：/投票 问题 | 选项1 | 选项2 …（再来 /投票结果 看结果，/投票结束 关闭）',
      async run(p) {
        if (p.args === '结果' || p.args === '结果?') return pollResult(p);
        if (p.args === '结束') return pollClose(p);
        const err = needGroup(p); if (err) return err;
        const parts = String(p.args || '').split(/[|｜]/).map((x) => x.trim()).filter(Boolean);
        if (parts.length < 3) return '格式：/投票 问题 | 选项1 | 选项2 …（至少 2 个选项）';
        const q = parts[0]; const options = parts.slice(1, 8);
        const gk = gkOf(p);
        // 进行中的投票不能被别人另起一个覆盖（发起人或主人可覆盖；结束后任何人都能开新投票）
        const curPoll = load()[gk]?.poll;
        if (curPoll && !curPoll.closed) {
          const sid = String(p.senderId || '');
          const allowed = (() => { try { return sid === String(curPoll.owner || '') || ctx.isOwner(sid) || ctx.canManage(sid); } catch { return sid === String(curPoll.owner || ''); } })();
          if (!allowed) return '本群已有投票进行中（' + curPoll.q + '，' + String(curPoll.ownerName || '群友') + ' 发起）；/投票结束 后再发起新的。';
        }
        const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        const poll = { id, q, options, votes: {}, at: nowMs(), closed: false, owner: String(p.senderId || ''), ownerName: String(p.senderName || '').slice(0, 20) };
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.poll = poll; return next; });
        const body = ['**投票**：' + q, ''].concat(options.map((o, i) => (i + 1) + '. ' + o)).join('\n');
        const sent = await ctx.base.play.sendCard(p, {
          title: '🗳️ 投票 · ' + id,
          body,
          footer: '点按钮投票（每人一票，可改票）；/投票结果 看票数 · /投票结束 关闭',
          buttons: options.map((o, i) => ({ text: (i + 1) + '. ' + o.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 8), action: 'poll:' + id + ':' + i, style: 1 })),
          perRow: 3,
        }).catch(() => ({ ok: false }));
        if (!sent || !sent.ok) return say(p, body);
        return { kind: 'noop' };
      },
    });
    ctx.base.play.onAction('poll:*', async (c, _b, arg) => {
      const [id, idxRaw] = String(arg || '').split(':');
      const idx = Number(idxRaw);
      if (!id || !Number.isFinite(idx)) return '投票参数无效';
      const gk = String(c.groupId || c.peerId || '');
      const all = load(); const poll = all[gk]?.poll;
      if (!poll || poll.id !== id) return '这个投票已经失效。';
      if (poll.closed) return '这个投票已经结束了。';
      if (idx < 0 || idx >= poll.options.length) return '选项不存在。';
      const uid = String(c.senderId || '');
      if (!uid) return '认不出你是谁。';
      let changed = false;
      await mutate((next) => { const p2 = next[gk]?.poll; if (!p2 || p2.id !== id || p2.closed) return undefined; p2.votes[uid] = idx; changed = true; return next; });
      if (!changed) return '这个投票已经结束了。';
      return '已投票：**' + poll.options[idx] + '**（可再点改票）';
    });
    function tally(poll) {
      const counts = poll.options.map(() => 0);
      for (const v of Object.values(poll.votes || {})) if (Number.isInteger(v) && counts[v] !== undefined) counts[v] += 1;
      return counts;
    }
    function pollResult(p) {
      const gk = gkOf(p); const poll = load()[gk]?.poll;
      if (!poll) return '本群还没有投票。';
      const counts = tally(poll);
      return ['🗳️ **投票结果**：' + poll.q, ''].concat(poll.options.map((o, i) => (i + 1) + '. ' + o + ' — **' + counts[i] + '** 票')).concat(['', poll.closed ? '已结束' : '进行中（/投票结束 关闭）']).join('\n');
    }
    async function pollClose(p) {
      const gk = gkOf(p); const poll = load()[gk]?.poll;
      if (!poll) return '本群还没有投票。';
      if (poll.closed) return pollResult(p);
      const isOwner = ctx.isOwner(String(p.senderId || '')) || ctx.canManage(String(p.senderId || ''));
      if (!isOwner && String(p.senderId || '') !== String(poll.owner || '')) return '只有发起的投票人或主人能结束投票。';
      const counts = tally(poll);
      const best = counts.indexOf(Math.max(...counts));
      await mutate((next) => { const p2 = next[gk]?.poll; if (p2) { p2.closed = true; p2.closedAt = nowMs(); } return next; });
      return ['🗳️ **投票结束**：' + poll.q, ''].concat(poll.options.map((o, i) => (i + 1) + '. ' + o + ' — **' + counts[i] + '** 票')).concat(['', '最高票：**' + poll.options[best] + '**']).join('\n');
    }

    /* ── 报名 ── */
    ctx.command({
      name: ['报名', 'signup'],
      description: '活动报名：/报名 活动名 [名额]；/报名名单 看名单；/报名取消 退出',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p); const uid = String(p.senderId || ''); const name = String(p.senderName || uid).slice(0, 20);
        const raw = String(p.args || '').trim();
        if (raw === '名单' || raw === 'list' || raw === '') {
          const s = load()[gk]?.signup;
          if (!s) return '本群当前没有报名活动。';
          const names = Object.keys(s.members || {}).map((k) => s.members[k]);
          const cap = s.cap > 0 ? '（' + names.length + '/' + s.cap + '）' : '（' + names.length + ' 人）';
          return ['📝 **报名**：' + s.title + cap, ''].concat(names.length ? names.map((n, i) => (i + 1) + '. ' + n) : ['（还没有人报名）']).concat(['', '/报名 加入 · /报名取消 退出']).join('\n');
        }
        if (raw === '取消' || raw === 'cancel') {
          let removed = false;
          await mutate((next) => { const s = next[gk]?.signup; if (!s || !s.members || !(uid in s.members)) return undefined; delete s.members[uid]; removed = true; return next; });
          return removed ? '已取消报名。' : '你还没有报名。';
        }
        if (raw === '结束' || raw === '关闭' || raw === 'close') {
          const s = load()[gk]?.signup; if (!s) return '本群当前没有报名活动。';
          const allowed = (() => { try { return uid === String(s.owner || '') || ctx.isOwner(uid) || ctx.canManage(uid); } catch { return uid === String(s.owner || ''); } })();
          if (!allowed) return '只有发起人或主人能结束报名。';
          await mutate((next) => { if (next[gk] && next[gk].signup) delete next[gk].signup; return next; });
          return '已结束报名：' + s.title;
        }
        if (raw === '加入' || raw === 'join' || raw === 'yes') {
          const s = load()[gk]?.signup; if (!s) return '本群当前没有报名活动。';
          return joinSignup(p, s, uid, name);
        }
        // 发起新活动：进行中的报名不能被别人另起一个覆盖（结束或发起人/主人覆盖）
        const curSignup = load()[gk]?.signup;
        if (curSignup) {
          const allowed = (() => { try { return uid === String(curSignup.owner || '') || ctx.isOwner(uid) || ctx.canManage(uid); } catch { return uid === String(curSignup.owner || ''); } })();
          if (!allowed) return '本群已有报名活动（' + curSignup.title + '，' + String(curSignup.ownerName || '群友') + ' 发起）；发起人或主人用 /报名 结束 后再发起新的。';
        }
        const m = /^(.+?)(?:\s+(\d+))?$/.exec(raw);
        const title = m ? m[1].trim().slice(0, 40) : raw.slice(0, 40);
        if (!title) return '格式：/报名 活动名 [名额]';
        const cap = Math.max(0, Math.min(500, Number(m && m[2]) || 0));
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.signup = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, cap, members: {}, owner: uid, ownerName: name, at: nowMs() }; return next; });
        const s = load()[gk].signup;
        return joinSignup(p, s, uid, name);
      },
    });
    async function joinSignup(p, s, uid, name) {
      const gk = gkOf(p); let msg = '';
      await mutate((next) => {
        const cur = next[gk]?.signup; if (!cur || cur.id !== s.id) { msg = '活动已变更。'; return undefined; }
        if (uid in cur.members) { msg = '你已经在名单里了。'; return undefined; }
        if (cur.cap > 0 && Object.keys(cur.members).length >= cur.cap) { msg = '名额已满。'; return undefined; }
        cur.members[uid] = name; msg = '✅ 已报名：' + cur.title + '（第 ' + Object.keys(cur.members).length + ' 位' + (cur.cap > 0 ? '/' + cur.cap : '') + '）';
        return next;
      });
      return msg || '报名失败';
    }
    ctx.base.play.onAction('signup:*', async (c, _b, arg) => {
      const gk = String(c.groupId || c.peerId || ''); const uid = String(c.senderId || ''); const name = String(c.senderName || uid).slice(0, 20);
      const s = load()[gk]?.signup; if (!s) return '当前没有报名活动。';
      if (arg === 'leave') { let removed = false; await mutate((next) => { const cur = next[gk]?.signup; if (!cur || !(uid in cur.members)) return undefined; delete cur.members[uid]; removed = true; return next; }); return removed ? '已取消报名。' : '你还没有报名。'; }
      return joinSignup({ scope: 'group', groupId: gk, peerId: gk, senderId: uid, senderName: name }, s, uid, name);
    });

    /* ── 提醒 ── */
    ctx.command({
      name: ['提醒', 'remind'],
      description: '定时提醒：/提醒 10分钟后 喝水；/提醒 18:30 开会；/提醒 每天 08:00 早安；/提醒 列表；/提醒 删除 序号（自己的提醒）；/提醒 清空',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p); const raw = String(p.args || '').trim();
        if (raw === '列表' || raw === 'list' || raw === '') {
          const list = (load()[gk]?.reminders || []).filter((r) => !r.done);
          if (!list.length) return '本群没有待触发的提醒。';
          const lines = list.map((r, i) => (i + 1) + '. ' + (r.repeat === 'daily' ? '每天 ' : '') + new Date(r.at).toLocaleString('zh-CN', { hour12: false }) + ' — ' + r.text);
          return ['⏰ **群提醒**', ''].concat(lines).concat(['', '/提醒 删除 序号（删自己设的） · /提醒 清空 可删除全部']).join('\n');
        }
        if (raw === '清空' || raw === 'clear') {
          const sid = String(p.senderId || '');
          // 清空全部仅主人；普通成员只能清自己设的（避免任何人一键抹掉全群提醒）
          const isOwner = (() => { try { return ctx.base.isOwner(sid, String(p.platform || '')) === true; } catch { return false; } })();
          let n = 0;
          await mutate((next) => {
            const g = next[gk];
            if (!g || !Array.isArray(g.reminders)) return undefined;
            if (isOwner) { n = g.reminders.length; g.reminders = []; }
            else { const keep = g.reminders.filter((r) => String(r.by || '') !== sid); n = g.reminders.length - keep.length; g.reminders = keep; }
            return next;
          });
          if (isOwner) return '已清空 ' + n + ' 条提醒。';
          return n > 0 ? ('已清空你设的 ' + n + ' 条提醒（全部清空需主人）。') : '你没有设过提醒。';
        }
        // /提醒 删除 <列表序号>：只能删自己设的（主人可删任何人的）
        const delM = /^(?:删除|删|取消|del)\s+(\d+)$/i.exec(raw);
        if (delM) {
          const idx = Number(delM[1]);
          const all = load()[gk]?.reminders || [];
          const alive = all.filter((r) => !r.done);
          const target = alive[idx - 1];
          if (!target) return '没有第 ' + idx + ' 条提醒，先用 /提醒 列表 看看（序号以未触发列表为准）。';
          const sid = String(p.senderId || '');
          const can = (() => { try { return target.by === sid || ctx.base.canManage(sid, String(p.platform || '')) === true; } catch { return false; } })();
          if (!can) return '只能删自己设的提醒（主人可删任何人的）。';
          await mutate((next) => {
            const g = next[gk];
            if (!g || !Array.isArray(g.reminders)) return undefined;
            g.reminders = g.reminders.filter((r) => r.id !== target.id);
            return next;
          });
          return '🗑️ 已删除提醒：' + target.text;
        }
        // /提醒 每天 08:00 早安：每日重复（触发后自动排到下一天，不标记完成）
        const dailyM = /^(?:每天|每日|daily)\s+(\S+)\s+([\s\S]+)$/.exec(raw);
        if (dailyM) {
          const at = parseRemindTime(dailyM[1], nowMs());
          const text = dailyM[2].trim().slice(0, 100);
          if (!at) return '每日提醒的时间格式不认识，例如：/提醒 每天 08:00 早安';
          if (!text) return '提醒内容不能为空。';
          const item = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at, text, by: String(p.senderId || ''), platform: String(p.platform || p.replyTarget?.platform || ''), repeat: 'daily', done: false, atCreated: nowMs() };
          await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.reminders = (Array.isArray(g.reminders) ? g.reminders : []).concat([item]).slice(-100); return next; });
          return '⏰ 已设每日提醒：每天 ' + dailyM[1].replace('：', ':') + ' — ' + text;
        }
        const sp = raw.indexOf(' ');
        if (sp <= 0) return '格式：/提醒 10分钟后 喝水  或  /提醒 18:30 开会  或  /提醒 每天 08:00 早安';
        const whenText = raw.slice(0, sp); const text = raw.slice(sp + 1).trim().slice(0, 100);
        const at = parseRemindTime(whenText, nowMs());
        if (!at) return '时间格式不认识：支持「10分钟后」「2小时后」「18:30」「明天 09:00」「每天 08:00」。';
        if (!text) return '提醒内容不能为空。';
        const item = { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at, text, by: String(p.senderId || ''), platform: String(p.platform || p.replyTarget?.platform || ''), done: false, atCreated: nowMs() };
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.reminders = (Array.isArray(g.reminders) ? g.reminders : []).concat([item]).slice(-100); return next; });
        return '⏰ 已设提醒：' + new Date(at).toLocaleString('zh-CN', { hour12: false }) + ' — ' + text;
      },
    });
    ctx.task({
      id: 'misc-social.reminders',
      label: '群提醒触发',
      everyMs: 30_000,
      async run() {
        const now = nowMs(); const all = load(); let fired = 0;
        for (const [gk, g] of Object.entries(all)) {
          const list = Array.isArray(g?.reminders) ? g.reminders : [];
          const due = list.filter((r) => !r.done && r.at <= now);
          if (!due.length) continue;
          for (const r of due) {
            let sent = false;
            try {
              const res = await ctx.base.sendProactive({ scope: 'group', targetId: gk, text: '⏰ 提醒：' + r.text, tag: 'social-reminder', platform: String(r.platform || '') });
              sent = Boolean(res && res.ok);
            } catch { sent = false; }
            if (!sent) {
              try {
                const adapter = ctx.base.platform && ctx.base.platform.adapter;
                if (adapter && typeof adapter.send === 'function') { await adapter.send({ scope: 'group', targetId: gk }, [{ type: 'text', text: '⏰ 提醒：' + r.text }]); sent = true; }
              } catch { sent = false; }
            }
            await mutate((next) => {
              const cur = next[gk]?.reminders; if (!Array.isArray(cur)) return undefined;
              const hit = cur.find((x) => x.id === r.id);
              if (hit) {
                hit.sent = sent; hit.lastFiredAt = nowMs();
                if (hit.repeat === 'daily') {
                  // 每日提醒：触发后排到下一天（跳过停机期间错过的多次），保持未完成
                  let nextAt = Number(hit.at) || now;
                  do { nextAt += DAY; } while (nextAt <= now);
                  hit.at = nextAt; hit.done = false;
                } else {
                  hit.done = true; hit.doneAt = nowMs();
                }
              }
              return next;
            });
            fired += 1;
          }
        }
        return { detail: fired ? ('触发 ' + fired + ' 条提醒') : '无到期提醒' };
      },
    });

    /* ── 公告 ── */
    ctx.command({
      name: ['公告', 'announce'],
      description: '发布群公告（仅主人）：/公告 内容',
      ownerOnly: true,
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const text = String(p.args || '').trim().slice(0, 300);
        if (!text) return '格式：/公告 内容';
        const gk = gkOf(p); const at = nowMs();
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.notice = { text, at, by: String(p.senderId || '') }; g.notices = (Array.isArray(g.notices) ? g.notices : []).concat([{ text, at }]).slice(-10); return next; });
        return say(p, ['📢 **群公告**', '', text, '', '> ' + new Date(at).toLocaleString('zh-CN', { hour12: false }), '', '/公告! 可查看最近公告（/群规 看群规）'].join('\n'));
      },
    });

    /* ── 群规 ── */
    ctx.command({
      name: ['群规', 'rules'],
      description: '查看群规或添加：/群规 查看；/群规 添加 内容（添加需管理权限）',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p); const raw = String(p.args || '').trim();
        const g = load()[gk] || {};
        if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
          if (!ctx.isOwner(String(p.senderId || '')) && !ctx.canManage(String(p.senderId || ''))) return '只有主人能改群规。';
          const item = raw.slice(raw.indexOf(' ') + 1).trim().slice(0, 120);
          if (!item) return '格式：/群规 添加 内容';
          await mutate((next) => { const x = next[gk] || (next[gk] = {}); x.rules = (Array.isArray(x.rules) ? x.rules : []).concat([item]).slice(-30); return next; });
          return '✅ 已添加群规第 ' + ((g.rules || []).length + 1) + ' 条。';
        }
        const rules = Array.isArray(g.rules) ? g.rules : [];
        const notice = g.notice?.text ? ['📢 群公告：' + g.notice.text, ''] : [];
        const lines = notice.concat(['📜 **群规**', ''], rules.length ? rules.map((r, i) => (i + 1) + '. ' + r) : ['（还没有群规；主人可用 /群规 添加 内容）']).concat(['', '违规会被警告，累计 3 次自动禁言 10 分钟。']);
        return lines.join('\n');
      },
    });

    /* ── 警告 ── */
    ctx.command({
      name: ['警告', 'warn'],
      description: '警告成员（仅主人）：/警告 @成员 [原因] 或 /警告 昵称/openid [原因]；累计 3 次自动禁言 10 分钟',
      ownerOnly: true,
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p);
        const raw = String(p.args || '').trim();
        let members = {};
        try {
          const t = ctx.base.kinds?.members?.readMembers ? ctx.base.kinds.members.readMembers(ctx.base.deps, gk) : null;
          members = t && t.members && typeof t.members === 'object' ? t.members : {};
        } catch { members = {}; }
        let target = '';
        let reason = '';
        // ① @成员：参数里剩下的是原因（命令参数里的 @ 标记已被中间件去掉）
        const mentions = Array.isArray(p.message?.mentions) ? p.message.mentions : [];
        for (const m of mentions) {
          if (!m || m.is_you === true) continue;
          const id = String(m.member_openid ?? m.openid ?? m.id ?? m.user_id ?? '').trim();
          if (id) { target = id; break; }
        }
        if (target) {
          reason = raw.slice(0, 80);
        } else {
          const sp = raw.indexOf(' ');
          const t0 = (sp > 0 ? raw.slice(0, sp) : raw).replace(/^<@!?|>$/g, '').trim().slice(0, 64);
          reason = sp > 0 ? raw.slice(sp + 1).trim().slice(0, 80) : '';
          if (!t0) return '格式：/警告 @成员 [原因] 或 /警告 昵称/openid [原因]';
          const isId = /^\d{5,}$/.test(t0) || /^[0-9A-Fa-f]{16,}$/.test(t0);
          if (members[t0] && members[t0].left !== true) target = t0;
          else if (isId) target = t0;
          else {
            const wanted = t0.toLowerCase();
            const hits = Object.entries(members).filter(([, v]) => v && v.left !== true && String(v.name ?? '').trim().toLowerCase() === wanted);
            if (hits.length === 1) target = hits[0][0];
            else if (hits.length > 1) return '群里有多位叫「' + t0 + '」的，请改用 @TA 或 openid。';
            else return '本群找不到「' + t0 + '」（可用 @、昵称或 openid）。';
          }
        }
        if (!target) return '格式：/警告 @成员 [原因] 或 /警告 昵称/openid [原因]';
        const label = String(members[target]?.name || '').trim() || String(target).slice(-8);
        let count = 0; let muted = false;
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); const w = g.warnings || (g.warnings = {}); count = (Number(w[target]?.count) || 0) + 1; w[target] = { count, at: nowMs(), reason, name: label }; return next; });
        if (count >= 3) {
          try {
            // 平台门面：QQ 官方 → muteMembers；OneBot → set_group_ban
            let api = null;
            const pfWarn = String(p.platform || p.replyTarget?.platform || 'qq');
            try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(pfWarn) : null; } catch { api = null; }
            // 只有 QQ 上下文才允许退回官方 qqApi：否则在 OneBot 群里警告会把「同名群 id」禁言到 QQ
            if ((!api || typeof api.muteMembers !== 'function') && pfWarn === 'qq') api = ctx.base.qqApi;
            if (api && typeof api.muteMembers === 'function') {
              const r = await api.muteMembers({ groupOpenid: gk, members: [{ openid: target, op: 'add', expireAt: nowMs() + 10 * 60_000 }] });
              muted = Boolean(r && r.ok !== false && !r.error);
            }
          } catch { muted = false; }
        }
        return '⚠️ 已警告 ' + label + '（第 ' + count + ' 次' + (reason ? '：' + reason : '') + '）' + (count >= 3 ? (muted ? '，已禁言 10 分钟。' : '，已达 3 次；禁言请管理员手动执行。') : '；累计 3 次自动禁言。');
      },
    });

    /* ── 警告记录 ── */
    ctx.command({
      name: ['警告记录', 'warnings', '警告列表'],
      ownerOnly: true,
      description: '查看本群警告记录（仅主人）：/警告记录；/警告记录 清空',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p);
        const raw = String(p.args || '').trim();
        if (raw === '清空' || raw === 'clear') {
          await mutate((next) => { if (next[gk] && next[gk].warnings) delete next[gk].warnings; return next; });
          return '🧹 已清空本群警告记录。';
        }
        const w = load()[gk]?.warnings || {};
        const entries = Object.entries(w)
          .filter(([, v]) => v && (Number(v.count) || 0) > 0)
          .sort((a, b) => (Number(b[1].count) || 0) - (Number(a[1].count) || 0))
          .slice(0, 20);
        if (entries.length === 0) return '本群还没有警告记录。';
        const lines = entries.map(([id, v], i) => {
          const name = String(v.name || '').trim() || String(id).slice(-8);
          const reason = String(v.reason || '').slice(0, 40);
          const when = Number(v.at) > 0 ? new Date(Number(v.at)).toLocaleString('zh-CN', { hour12: false }) : '';
          return (i + 1) + '. ' + name + ' — ' + (Number(v.count) || 0) + ' 次' + (reason ? '，最近：' + reason : '') + (when ? '（' + when + '）' : '');
        });
        return ['**⚠️ 警告记录**（共 ' + Object.keys(w).length + ' 人，最多显示 20）', ''].concat(lines).join('\n');
      },
    });

    /* ── 抽奖 ── */
    ctx.command({
      name: ['抽奖', 'raffle'],
      description: '群抽奖：/抽奖 奖品 [人数]；/抽奖 参与；/抽奖 开奖；/抽奖 结果',
      async run(p) {
        const err = needGroup(p); if (err) return err;
        const gk = gkOf(p); const raw = String(p.args || '').trim();
        if (raw === '参与' || raw === 'join') {
          const r = load()[gk]?.raffle; if (!r) return '本群当前没有抽奖。';
          if (r.drawn) return '抽奖已经开过了。';
          const uid = String(p.senderId || '');
          await mutate((next) => { const cur = next[gk]?.raffle; if (!cur || cur.drawn) return undefined; cur.entries = Array.isArray(cur.entries) ? cur.entries : []; if (!cur.entries.includes(uid)) cur.entries.push(uid); return next; });
          return '✅ 已参与抽奖：' + r.prize + '（当前 ' + ((r.entries || []).length + (r.entries && r.entries.includes(uid) ? 0 : 1)) + ' 人）';
        }
        if (raw === '结果' || raw === 'result') {
          const r = load()[gk]?.raffle; if (!r) return '本群当前没有抽奖。';
          return r.drawn ? ('🎁 **抽奖结果**：' + r.prize + ' 中奖：' + (r.winners && r.winners.length ? r.winners.join('、') : '（无人参与）')) : ('🎁 抽奖进行中：' + r.prize + '，已参与 ' + (r.entries || []).length + ' 人；/抽奖 参与 · /抽奖 开奖');
        }
        if (raw === '开奖' || raw === 'draw') {
          const r = load()[gk]?.raffle; if (!r) return '本群当前没有抽奖。';
          if (r.drawn) return '已经开过奖了。';
          const sid = String(p.senderId || '');
          const allowed = (() => { try { return sid === String(r.owner || '') || ctx.isOwner(sid) || ctx.canManage(sid); } catch { return sid === String(r.owner || ''); } })();
          if (!allowed) return '只有发起人或主人能开奖。';
          const entries = Array.isArray(r.entries) ? r.entries : [];
          const n = Math.max(1, Math.min(Number(r.count) || 1, entries.length || 1));
          const pool = entries.slice();
          const winners = [];
          while (winners.length < n && pool.length > 0) winners.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
          await mutate((next) => { const cur = next[gk]?.raffle; if (cur && !cur.drawn) { cur.drawn = true; cur.winners = winners; cur.drawnAt = nowMs(); } return next; });
          return '🎁 **开奖**：' + r.prize + ' → 中奖：' + (winners.length ? winners.join('、') : '（无人参与）');
        }
        const parts = raw.split(/\s+/).filter(Boolean);
        const prize = String(parts[0] || '').slice(0, 60);
        const count = Math.max(1, Math.min(20, Number(parts[1]) || 1));
        if (!prize) return '格式：/抽奖 奖品 [人数]；或者 /抽奖 参与 /开奖 /结果';
        const curRaffle = load()[gk]?.raffle;
        if (curRaffle && !curRaffle.drawn) {
          const sid = String(p.senderId || '');
          const allowed = (() => { try { return sid === String(curRaffle.owner || '') || ctx.isOwner(sid) || ctx.canManage(sid); } catch { return sid === String(curRaffle.owner || ''); } })();
          if (!allowed) return '本群已有抽奖进行中（' + String(curRaffle.prize || '') + '，' + String(curRaffle.ownerName || '群友') + ' 发起）；等开奖后再发起新的。';
        }
        await mutate((next) => { const g = next[gk] || (next[gk] = {}); g.raffle = { prize, count, entries: [], drawn: false, at: nowMs(), owner: String(p.senderId || ''), ownerName: String(p.senderName || '').slice(0, 20) }; return next; });
        return '🎁 已发起抽奖：**' + prize + '**（' + count + ' 份）\n/抽奖 参与 加入 · /抽奖 开奖 · /抽奖 结果';
      },
    });
    ctx.base.play.onAction('raffle:*', async (c, _b, arg) => {
      const gk = String(c.groupId || c.peerId || ''); const r = load()[gk]?.raffle; if (!r) return '当前没有抽奖。';
      if (arg === 'join') { const uid = String(c.senderId || ''); await mutate((next) => { const cur = next[gk]?.raffle; if (!cur || cur.drawn) return undefined; cur.entries = Array.isArray(cur.entries) ? cur.entries : []; if (!cur.entries.includes(uid)) cur.entries.push(uid); return next; }); return '✅ 已参与抽奖：' + r.prize; }
      return '未知操作';
    });

    /* ── 只读工具：让模型知道群里的社交状态（不编造） ── */
    ctx.tool({
      name: 'read_social',
      description: '读取本群当前社交状态：投票、报名、提醒、公告、群规、抽奖',
      parameters: { type: 'object', properties: { group_id: { type: 'string', description: '群 id；不填用当前会话所在群' } } },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!gk) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里）' };
        const g = load()[gk] || {};
        return {
          ok: true,
          poll: g.poll ? { id: g.poll.id, question: g.poll.q, options: g.poll.options, closed: g.poll.closed, votes: tally(g.poll) } : null,
          signup: g.signup ? { title: g.signup.title, cap: g.signup.cap, count: Object.keys(g.signup.members || {}).length } : null,
          reminders: (g.reminders || []).filter((r) => !r.done).map((r) => ({ at: r.at, text: r.text })),
          notice: g.notice?.text || '',
          rules: g.rules || [],
          raffle: g.raffle ? { prize: g.raffle.prize, count: g.raffle.count, entries: (g.raffle.entries || []).length, drawn: g.raffle.drawn, winners: g.raffle.winners || [] } : null,
        };
      },
    });

    ctx.prompt({
      name: 'misc-social:hint',
      text: '群里有社交功能：投票（/投票）、报名（/报名）、提醒（/提醒）、公告（/公告，仅主人）、群规（/群规）、警告（/警告，仅主人）、抽奖（/抽奖）。'
        + '被问到群里投票/报名/提醒/群规/抽奖情况时先用 read_social 查真实数据，不要凭空编造；没有的活动照实说没有。',
    });
  },
};