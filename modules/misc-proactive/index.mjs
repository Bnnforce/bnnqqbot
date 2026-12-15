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
import { existsSync, readFileSync } from 'node:fs';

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

/** 取今天群聊的片段（用于生成话题） */
function todaySample(ctx, gid, maxLines = 30) {
  try {
    const today = dayKey();
    const dir = ctx.base.deps.paths.content + '/history/group_' + gid;
    const f = dir + '/' + today + '.jsonl';
    if (!existsSync(f)) return '';
    const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-maxLines);
    const out = [];
    for (const line of lines) {
      try {
        const o = JSON.parse(line);
        const n = String(o.n || o.s || '某人');
        const x = String(o.x || '').slice(0, 50);
        if (x) out.push(n + '：' + x);
      } catch { /* 单行坏了跳过 */ }
    }
    return out.join('\n');
  } catch { return ''; }
}

export default {
  id: 'misc-proactive',
  name: '主动性',
  version: '1.0.1',

  register(ctx) {
    /** 用模型生成一句主动发言；不可用时返回空串 */
    async function generateLine(gid) {
      if (typeof ctx.base.generateText !== 'function') {
        ctx.base.diag?.('proactive.no-generateText', { gid });
        return '';
      }
      const sample = todaySample({ base: ctx.base }, gid);
      if (!sample) {
        ctx.base.diag?.('proactive.no-sample', { gid });
        return '';
      }
      const hour = shanghaiHour();
      const period = hour < 11 ? '上午' : hour < 14 ? '中午' : hour < 18 ? '下午' : hour < 22 ? '晚上' : '深夜';

      // 场景：她在哪、身边有谁（有数据才用，没有就不提 —— 不编造地点）
      let sceneText = '';
      try {
        const scenarioName = ctx.base.scenario?.list?.()[0];
        if (scenarioName) {
          const picked = ctx.base.scenario.pick({
            name: scenarioName,
            seed: gid + '|' + hour,
            hour,
          });
          const bits = [];
          if (picked?.place) bits.push('在' + picked.place);
          if (picked?.personLine) bits.push(picked.personLine);
          if (bits.length) sceneText = '你现在' + bits.join('，') + '。';
        }
      } catch { /* 场景不可用就不带 */ }

      // ⚠️ maxTokens 不能太小。
      //
      // deepseek-flash 是**推理模型**：它先输出一段 reasoning 块再输出正文。
      // 原来给 80 token，推理块就吃光了预算，正文一个 token 都没轮到 →
      // callText 拿不到 text 块 → 返回 { ok:false, error:'EMPTY' } →
      // 主动说话永远失败（日志里 proactive.gen-fail error:EMPTY 就是这个）。
      //
      // 给 800 足够：推理通常几十到一两百 token，正文 30 字只要 40 左右。
      const REQ = {
        system: [
          '你就是这个群里的一个人，正在群里说话。',
          '要求：',
          '- 一句话，不超过 30 字，口语化，像真人',
          '- 结合下面群聊的内容自然接话，不要复述原文，不要总结',
          '- 不要用"我注意到""大家"这种机器人腔',
          '- 不要带表情符号以外的前缀，不要加引号',
          '- 直接给出你要说的话，不要解释、不要思考过程',
        ].join('\n'),
        user: '现在是' + period + '。' + (sceneText ? sceneText + '\n' : '') + '群里刚才在聊：\n' + sample + '\n\n说一句自然的话。',
        maxTokens: 800,
        source: 'qqbot-bnn:proactive',
      };

      // 空结果重试一次：推理模型偶尔整轮只出 reasoning 不出正文，
      // 重试一次通常就好（换一轮采样）。
      let r = await ctx.base.generateText(REQ);
      if (!r || r.ok !== true) {
        ctx.base.diag?.('proactive.retry', { gid, first: r?.error ?? 'unknown' });
        await new Promise((res) => setTimeout(res, 400));
        r = await ctx.base.generateText(REQ);
      }
      if (!r || r.ok !== true) {
        ctx.base.diag?.('proactive.gen-fail', { gid, error: r?.error ?? 'unknown' });
        return '';
      }
      // 推理块降级输出不能当群消息发出去 ——
      // 那内容通常是「让我想想该说什么」这类元话术，发出去很怪。
      if (r.degraded === 'reasoning-only') {
        ctx.base.diag?.('proactive.skip', { gid, why: '模型只输出了思考过程' });
        return '';
      }
      const text = String(r.text || '').trim().replace(/^["'「『]|["'」』]$/g, '').slice(0, 60);
      if (!text) {
        ctx.base.diag?.('proactive.gen-empty', { gid });
        return '';
      }
      ctx.base.diag?.('proactive.gen-ok', { gid, text });
      return text;
    }

    /**
     * 主动说话自己的配额账（按 gid + 日期）。
     *
     * 和 roam.dailyProactive 分开：那个是「主动逛 B站」的额度，
     * 共用一个计数器会互相吃额度。
     *
     * @param {string} gid
     * @param {string} today YYYY-MM-DD
     * @returns {boolean} 今天是否已经主动说过
     */
    function proactiveUsedToday(gid, today) {
      try {
        const f = ctx.base.deps.paths.state + '/proactive.json';
        const j = JSON.parse(readFileSync(f, 'utf8'));
        const rec = j && j[gid];
        return Boolean(rec && String(rec.date || '') === today);
      } catch { return false; }
    }

    /** 记一次主动说话（原子写，失败不影响发送结果）。 */
    function markProactiveUsed(gid, today) {
      try {
        const f = ctx.base.deps.paths.state + '/proactive.json';
        let j = {};
        try { j = JSON.parse(readFileSync(f, 'utf8')) || {}; } catch { j = {}; }
        j[gid] = { date: today, at: Date.now() };
        ctx.base.io.write.writeJsonAtomic(f, j);
      } catch { /* 记账失败不影响已发消息 */ }
    }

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
      async run(opts = {}) {
        if (typeof ctx.base.sendProactive !== 'function') return { detail: '缺少发送接口' };

        // 手动触发（/主动）绕过时段和配额 —— 主人明确要求的，不该被定时器规则挡
        const manual = opts && opts.manual === true;

        // ① 深夜不打扰（手动触发也不拦，主人自己知道几点）
        const hour = shanghaiHour();
        if (!manual && (hour < 9 || hour >= 23)) return { detail: '非活跃时段，跳过' };

        const groups = manual && opts.groupId ? [String(opts.groupId)] : activeGroups();
        if (groups.length === 0) return { detail: '没有活跃群' };

        const today = dayKey();
        let sent = 0;
        for (const gid of groups) {
          try {
            // ② 每个群每天最多 1 次（手动触发跳过）
            //
            // ⚠️ 不能读 roam.dailyProactive：那是「主动逛 B 站」的配额字段，
            //    roam-scheduler 每逛一次就 +1。两个功能共用一个计数器时，
            //    早上逛过一次 B 站就把「主动说话」当天的额度吃光 ——
            //    实测 proactive 一直「主动说了 0 个群」就是这么来的。
            //    这里改成自己记账（state/proactive.json，按 gid+日期）。
            if (!manual && proactiveUsedToday(gid, today)) continue;

            // ③ 说一句：必须由模型基于今天的群聊生成。
            //    生成失败就不发 —— 不发比发一句没用的话好。
            const text = await generateLine(gid);
            if (!text) {
              ctx.base.diag?.('proactive.skip', { gid, why: '生成失败，本次不发' });
              continue;
            }
            const r = await ctx.base.sendProactive({ scope: 'group', targetId: gid, text, tag: 'proactive' });
            if (!r || r.ok !== true) continue;

            // ④ 记账（自己的账，不碰 roam 的额度）
            markProactiveUsed(gid, today);
            if (ctx.base.updateRoam) {
              // 只更新「最后一次主动说话时间」这个跨模块可读的事实，不动 dailyProactive
              await ctx.base.updateRoam(gid, (cur) => ({ ...cur, lastProactiveAt: Date.now() }));
            }
            sent += 1;
          } catch { /* 单个群失败不影响其它 */ }
        }
        return { detail: '主动说了 ' + sent + ' 个群' };
      },
    });

    /**
     * 主动能力清单。
     *
     * 「一键触发所有主动」按这张表跑：每项有 id（调度器里的任务名）、
     * 中文标签、以及**是否支持强制**（force 能绕过哪些软门）。
     *
     * 只列「会主动对外说话/做事」的任务；纯维护类（存储巡检、记忆清理、
     * 关系补算、签到清理）不在这里 —— 那些跑一次没有可感知的产出，
     * 主人说「一键触发所有主动」时不该看到一堆"扫描了 N 个文件"。
     */
    const PROACTIVE_JOBS = [
      { id: 'proactive', label: '主动说话', force: true },
      { id: 'roam-scheduler', label: '主动逛B站', force: true },
      { id: 'birthday-auto', label: '生日祝福', force: true },
      { id: 'life-stream', label: '生活流（她此刻在做什么）', force: true },
      { id: 'diary', label: '群日记', force: false },
      { id: 'chronicle', label: '群史', force: false },
      { id: 'weekly-report', label: '周报', force: false },
    ];

    /** 维护类任务：跑一次没有对外产出，但主人说「全部」时也要能一键跑。 */
    const MAINTENANCE_JOBS = [
      { id: 'relation-dims', label: '关系三维补算', force: false },
      { id: 'mood_refresh', label: '情绪回归', force: false },
      { id: 'life', label: '生活流（群聊统计）', force: false },
      { id: 'memory_gc', label: '记忆清理', force: false },
      { id: 'storage_scan', label: '存储巡检', force: false },
      { id: 'play-checkin.gc', label: '签到清理', force: false },
    ];

    /**
     * 一键触发所有主动任务。
     *
     * @param {{force?:boolean, ignoreSleepWindow?:boolean, groupId?:string}} opts
     * @returns {Promise<{ok:boolean, lines:string[], error?:string}>}
     */
    async function fireAll(opts) {
      const jobs = opts.includeMaintenance ? PROACTIVE_JOBS.concat(MAINTENANCE_JOBS) : PROACTIVE_JOBS;
      const sched = ctx.base.scheduler;
      if (!sched || typeof sched.runWith !== 'function') {
        return { ok: false, error: '调度器不支持 runWith', lines: [] };
      }
      const lines = [];
      let anyOk = false;
      for (const job of jobs) {
        const extra = {
          manual: true,
          ...(opts.force && job.force ? { force: true } : {}),
          ...(opts.ignoreSleepWindow ? { ignoreSleepWindow: true } : {}),
          ...(opts.groupId ? { groupId: opts.groupId } : {}),
        };
        try {
          const r = await sched.runWith(job.id, extra);
          const failed = !r || r.ok === false;
          if (!failed) anyOk = true;
          const detail = failed
            ? ('✗ ' + (r?.error || r?.reason || '未知原因'))
            : ('✓ ' + String(r?.detail || '已执行').slice(0, 60));
          lines.push(job.label + '：' + detail);
        } catch (e) {
          lines.push(job.label + '：✗ ' + (e instanceof Error ? e.message : String(e)).slice(0, 60));
        }
      }
      return { ok: anyOk, lines };
    }

    /** /主动 —— 一键触发所有主动（仅主人） */
    ctx.command({
      name: ['主动', '一键主动', '主动起来'],
      description: '一键触发所有主动能力：说话、逛B站、生日祝福、生活流、日记、群史、周报（仅主人）',
      async run(args) {
        const c = args || {};
        const who = String(c.senderId ?? '');
        if (!ctx.base.policy?.isOwner?.(who)) return '这个只有主人能用哦。';

        const text = String(c.args ?? '');
        // 参数：
        //   强制 / force  → 跳过每日配额、最小间隔、群活跃门
        //   连睡 / sleep  → 连睡眠窗口也跳过（凌晨真发消息）
        //   这里 / 本群   → 只对当前群
        const force = /强制|force/i.test(text);
        const includeMaintenance = /全部|所有|all/i.test(text);
        const ignoreSleepWindow = /连睡|无视时段|sleep/i.test(text);
        const onlyGroup = /这里|本群|当前群/.test(text) ? String(c.groupId ?? '') : '';

        const hint = [
          '正在触发' + (force ? '（强制：跳过配额与间隔）' : '') + '…',
        ];
        const r = await fireAll({ force, ignoreSleepWindow, groupId: onlyGroup, includeMaintenance });
        if (r.error) return '触发失败：' + r.error;
        return hint.concat(r.lines).join(String.fromCharCode(10));
      },
    });

    /** 工具版：让模型也能一键触发（仅主人） */
    ctx.tool({
      name: 'fire_proactive',
      description: '一键触发所有主动能力（主动说话 / 逛B站 / 生日祝福 / 生活流 / 日记 / 群史 / 周报）。仅主人可用。',
      parameters: {
        force: { type: 'boolean', description: '强制模式：跳过每日配额、最小间隔、群活跃门' },
        ignore_sleep_window: { type: 'boolean', description: '连睡眠窗口也跳过（凌晨强制发消息时才用）' },
        group_id: { type: 'string', description: '只对这个群触发' },
        include_maintenance: { type: 'boolean', description: '连维护类任务（记忆清理/存储巡检等）也一起跑' },
        requested_by: { type: 'string', required: true, description: '发起人 openid（必须是主人）' },
      },
      async run(a) {
        const who = String(a?.requested_by ?? '');
        if (!ctx.base.policy?.isOwner?.(who)) return { ok: false, error: '只有主人能触发主动' };
        const r = await fireAll({
          force: a?.force === true,
          ignoreSleepWindow: a?.ignore_sleep_window === true,
          groupId: String(a?.group_id ?? ''),
          includeMaintenance: a?.include_maintenance === true,
        });
        if (r.error) return { ok: false, error: r.error };
        return { ok: r.ok, lines: r.lines };
      },
    });

    ctx.prompt({
      name: 'misc-proactive:hint',
      text: '她会在活跃时段偶尔主动开口（每群每天最多一次）。',
    });
  },
};
