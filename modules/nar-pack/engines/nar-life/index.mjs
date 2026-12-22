/**
 * nar-life — 生活模拟（2.0.0，合并原 nar-life + misc-proactive）
 *
 * 一个生活环境给人格跑：场景/事件库/人物/人格 → 生活设定 → 每日计划 →
 * 按真实时钟推进生活流 → 每轮 1–2 行被动注入 → 生活事件驱动冒泡 → 情绪/八维。
 *
 * 命令：/生活流、/生活计划 [重生成]、/主动 [强制|连睡|全部|这里]
 * 工具：read_her_life、read_life_detail、fire_proactive
 * 任务：life-stream（每小时推进生活）、life-heartbeat（每 10 分钟检查冒泡窗）
 *
 * 引擎在 ./lib/（原插件内嵌的 lib/life-sim/，阶段 5 迁入模块）：
 * 所有对基础层的依赖经 ./lib/caps.mjs 由 ctx.base 注入；
 * 模块通过 ctx.provide('life.sim', ...) 暴露门面，插件侧 base.lifeSim 按能力名取。
 *
 * @module nar-life
 */
import { createLifeSim } from './lib/index.mjs';
import { setCaps } from './lib/caps.mjs';
import { makeReadLifeTool } from './lib/read-life.mjs';

/** 默认看几条。 */
const DEFAULT_LIMIT = 15;
/** 工具允许上限。 */
const MAX_LIMIT = 40;

/** 去掉开头的「/命令名」。 */
function stripSlash(text) {
  return String(text || '').replace(/^[/／]\S*\s*/, '');
}

/** 命令参数（兼容扁平 ctx 与官方 ctx）。 */
function argsOf(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  const msg = ctx.message && typeof ctx.message === 'object' ? ctx.message : null;
  if (msg) {
    const raw = ctx.state && ctx.state.command ? ctx.state.command.raw : undefined;
    if (typeof raw === 'string') return raw.trim();
    return stripSlash(String(msg.content || '')).trim();
  }
  const text = String(ctx.text ?? ctx.content ?? '');
  const cut = stripSlash(text);
  if (cut !== text) return cut.trim();
  return text.trim();
}

/** 群号（兼容扁平与官方 ctx）。 */
function groupOf(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  const msg = ctx.message && typeof ctx.message === 'object' ? ctx.message : null;
  const fromMsg = msg ? String(msg.groupOpenid ?? msg.groupId ?? '') : '';
  return fromMsg || String(ctx.groupId ?? ctx.peerId ?? '');
}

/** 夹整数。 */
function clampInt(raw, fallback, min, max) {
  const s = String(raw ?? '').trim();
  if (s === '') return fallback;
  const n = Math.trunc(Number(s));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

/** 小时 → 「08 点」。 */
function fmtHour(hour) {
  const n = Number(hour);
  if (!Number.isFinite(n)) return '--';
  return String(Math.min(Math.max(Math.trunc(n), 0), 23)).padStart(2, '0') + ' 点';
}

/** 活动中文标签。 */
const LABELS = {
  rest: '歇着', check_time: '看时间', recall: '回忆', organize: '收拾', idle_think: '发呆',
  work: '忙正事', meal: '吃饭', walk: '走走', create: '做点东西', social: '见人',
  play: '玩', study: '看书', chat: '群里聊天',
};
const labelOf = (a) => LABELS[String(a || '')] || String(a || '（未知活动）');

/** 把生活流条目排成多行。 */
function renderItems(items) {
  return items.map((it) => fmtHour(it.hour) + ' · ' + labelOf(it.activity) + ' · ' + (it.detail || '没写细节')).join('\n');
}

/** 标签中文。 */
const TAG_CN = {
  warm: '心情偏暖', cold: '心情偏冷', energetic: '精力足', tired: '精力乏',
  talkative: '想说话', quiet: '想安静', calm: '从容放松', tense: '紧张不安',
};

export default {
  id: 'nar-life',
  name: '生活模拟',
  version: '2.0.1',

  register(ctx) {
    const base = ctx.base || {};
    // 能力注入：引擎文件只依赖 node 内置模块与 ./lib/caps.mjs
    setCaps({
      scenario: {
        list: () => base.scenario?.list?.() ?? [],
        readMeta: (name) => base.scenario?.readMeta?.(name) ?? null,
        dir: (name) => base.scenario?.dir?.(name) ?? '',
        readPlaces: (name) => base.scenario?.readPlaces?.(name) ?? [],
        readAllPeople: (name) => base.scenario?.readAllPeople?.(name) ?? [],
      },
      kinds: base.kinds,
      personaMath: base.personaMath,
      io: base.io,
      speakBudget: base.speakBudget,
      diag: base.diag,
    });
    const lifeSim = createLifeSim({ deps: base.deps, base });
    // 暴露能力：插件侧 base.lifeSim / 其它模块 ctx.require('life.sim') 都从这里取
    ctx.provide('life.sim', lifeSim);

    /* ── 每轮动态上下文：她现在在做什么（1–2 行，顺序 160 与旧版一致） ── */
    ctx.turnContext({
      name: 'qqbot:life',
      order: 160,
      text: (scope, peerId, now) => {
        try { return String(lifeSim.turnText(scope, peerId, Number(now) || Date.now()) || ''); }
        catch { return ''; }
      },
    });

    /** 主动能力清单：会主动对外说话/做事的任务。 */
    const PROACTIVE_JOBS = [
      { id: 'life-heartbeat', label: '生活心跳（冒泡）', force: true },
      { id: 'life-stream', label: '生活流推进', force: true },
      { id: 'roam-scheduler', label: '主动逛B站', force: true },
      { id: 'birthday-auto', label: '生日祝福', force: true },
      { id: 'diary', label: '群日记', force: false },
      { id: 'chronicle', label: '群史', force: false },
      { id: 'weekly-report', label: '周报', force: false },
    ];

    /** 维护类任务。 */
    const MAINTENANCE_JOBS = [
      { id: 'relation-dims', label: '关系三维补算', force: false },
      { id: 'mood_refresh', label: '情绪回归', force: false },
      { id: 'life', label: '生活流（群聊统计）', force: false },
      { id: 'memory_gc', label: '记忆清理', force: false },
      { id: 'storage_scan', label: '存储巡检', force: false },
      { id: 'play-checkin.gc', label: '签到清理', force: false },
    ];

    /** 一键触发所有主动任务。 */
    async function fireAll(opts) {
      const jobs = opts.includeMaintenance ? PROACTIVE_JOBS.concat(MAINTENANCE_JOBS) : PROACTIVE_JOBS;
      const sched = base.scheduler;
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
            : ('✓ ' + String(r?.detail || '已执行').slice(0, 80));
          lines.push(job.label + '：' + detail);
        } catch (e) {
          lines.push(job.label + '：✗ ' + (e instanceof Error ? e.message : String(e)).slice(0, 60));
        }
      }
      return { ok: anyOk, lines };
    }

    /** 扫有生活流的群（读工具未指定 group_id 时用）。 */
    function scanGroups() {
      try {
        const dirs = base.deps && base.io && base.io.read && base.registry
          ? base.io.read.listDirs(base.registry.readDir(base.deps, 'life'))
          : [];
        const pf = String(base.deps?.currentPlatform?.() || base.deps?.config?.platform || 'qq');
        const gs = (dirs || []).filter((n) => n.startsWith('group_')).filter((n) => pf === 'qq' ? !/^group_(onebot11|telegram)_/.test(n) : n.startsWith('group_' + pf + '_')).map((n) => pf === 'qq' ? n.slice('group_'.length) : n.slice(('group_' + pf + '_').length));
        return { groupId: gs.length === 1 ? gs[0] : '', count: gs.length };
      } catch { return { groupId: '', count: 0 }; }
    }

    /* ── 命令：/生活流 ── */
    ctx.command({
      name: ['生活流'],
      description: '看她今天做了什么（生活模拟）',
      run: async (p) => {
        const groupId = groupOf(p);
        if (!lifeSim) return '生活模拟还没就绪，等一下再试。';
        const r = lifeSim.todayLife({ groupId, limit: DEFAULT_LIMIT });
        if (!r || r.found !== true || !r.items || !r.items.length) {
          return '今天还没记下她做了什么。生活流任务每小时推进一次，等它跑过再看。';
        }
        const lines = ['今天她记了 ' + r.count + ' 条：', '', renderItems(r.items)];
        if (r.count > r.items.length) lines.push('', '（共 ' + r.count + ' 条，这里只显示最近 ' + r.items.length + ' 条）');
        return lines.join('\n');
      },
    });

    /* ── 命令：/生活计划 ── */
    ctx.command({
      name: ['生活计划'],
      description: '看她今天的安排（/生活计划 重生成 会重新生成计划）',
      run: async (p) => {
        if (!lifeSim) return '生活模拟还没就绪，等一下再试。';
        const args = argsOf(p);
        const wantRegen = /重生成|重新生成|重新|regen/i.test(args);
        const who = String(p.senderId ?? '');
        if (wantRegen) {
          if (!ctx.canManage(who)) return '重新生成只有主人能做哦。';
          const r = await lifeSim.regenerate({ settings: false });
          if (!r || !r.ok) return '重新生成失败：' + (r?.error || r?.plan?.reason || '未知原因');
          return '已重新生成今天的计划（' + (r.plan?.source === 'llm' ? 'LLM' : '素材') + '）。';
        }
        const now = lifeSim.plan();
        if (!now || !now.found || !now.plan) {
          return '今天还没有计划。等生活流任务跑过，或让主人发 /生活计划 重生成。';
        }
        const plan = now.plan;
        const snap = now.snapshot || {};
        const lines = [];
        lines.push('【' + now.date + ' 的安排】' + (plan.summary ? '（' + plan.summary + '）' : '') + ' [' + (plan.source === 'llm' ? 'LLM 计划' : '素材计划') + ']');
        lines.push('');
        for (const b of plan.blocks) {
          const cur = snap.now && snap.now.blockId === b.id;
          const tags = b.tags && b.tags.length ? '（' + b.tags.map((t) => TAG_CN[t] || t).join('、') + '）' : '';
          const place = b.place ? ' @' + b.place : '';
          const ppl = b.people && b.people.length ? ' 与 ' + b.people.join('、') : '';
          lines.push((cur ? '▶ ' : '　') + b.start + '-' + b.end + ' ' + labelOf(b.activity) + place + ppl + '：' + b.detail + tags + (b.bubble ? ' [冒泡窗]' : ''));
        }
        return lines.join('\n');
      },
    });

    /* ── 命令：/主动（一键触发所有主动，仅主人） ── */
    ctx.command({
      name: ['主动', '一键主动', '主动起来'],
      ownerOnly: true,
      description: '一键触发所有主动能力：生活心跳、逛B站、生日祝福、生活流、日记、群史、周报（仅主人）',
      async run(p) {
        const c = p || {};
        const who = String(c.senderId ?? '');
        if (!ctx.canManage(who)) return '这个只有主人能用哦。';
        const text = argsOf(c);
        const force = /强制|force/i.test(text);
        const includeMaintenance = /全部|所有|all/i.test(text);
        const ignoreSleepWindow = /连睡|无视时段|sleep/i.test(text);
        const onlyGroup = /这里|本群|当前群/.test(text) ? String(c.groupId ?? '') : '';
        const hint = ['正在触发' + (force ? '（强制：跳过配额与间隔）' : '') + '…'];
        const r = await fireAll({ force, ignoreSleepWindow, groupId: onlyGroup, includeMaintenance });
        if (r.error) return '触发失败：' + r.error;
        return hint.concat(r.lines).join('\n');
      },
    });

    /* ── 工具：read_her_life ── */
    ctx.tool({
      name: 'read_her_life',
      description: '读取某群今天的生活流（她做了什么）。只读，不写盘。不填 group_id 时用唯一有生活流的群。详细安排/最近事件用 read_life_detail。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用唯一有生活流的群' },
          limit: { type: 'integer', description: '最多几条，默认 15，范围 1-40' },
        },
      },
      run: async (args) => {
        if (!lifeSim) return { ok: false, found: false, summary: '生活模拟还没就绪。' };
        const want = String(args?.group_id ?? '').trim();
        const pick = want ? { groupId: want, count: 1 } : scanGroups();
        if (!pick.groupId) {
          return {
            ok: false, found: false,
            summary: pick.count === 0 ? '还没有生活流数据。' : '要指定 group_id：当前有多个群有生活流，不知道读哪个。',
          };
        }
        const limit = clampInt(args?.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
        const r = lifeSim.todayLife({ groupId: pick.groupId, limit });
        const items = Array.isArray(r?.items) ? r.items : [];
        const count = Number(r?.count) || items.length;
        let summary;
        if (!r || r.found !== true) summary = '今天还没有她的生活流记录。';
        else if (!items.length) summary = '今天的生活流还空着。';
        else summary = '今天 ' + count + ' 条：\n' + renderItems(items);
        return { ok: true, found: r?.found === true, groupId: pick.groupId, count, items, summary };
      },
    });

    /* ── 工具：read_life_detail ── */
    ctx.tool({
      name: 'read_life_detail',
      description: '读她的详细生活：今天的完整安排（每个时段在做什么、在哪、和谁）、已经做过的事、当前状态。只读。被问到"今天在忙什么/待会儿干嘛/最近在做什么"时用。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid（可选，仅用于说明）' },
          date: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
        },
      },
      run: async (args) => {
        if (!lifeSim) return { ok: false, summary: '生活模拟还没就绪。' };
        const date = String(args?.date ?? '').trim();
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'date 必须是 YYYY-MM-DD' };
        const text = lifeSim.detailText({ groupId: String(args?.group_id ?? ''), date });
        return { ok: true, date: date || '今天', text: String(text || '') };
      },
    });

    /* ── 工具：fire_proactive ── */
    ctx.tool({
      name: 'fire_proactive',
      description: '一键触发所有主动能力（生活心跳 / 逛B站 / 生日祝福 / 生活流 / 日记 / 群史 / 周报）。仅主人可用。',
      parameters: {
        force: { type: 'boolean', description: '强制模式：跳过每日配额、最小间隔、群活跃门' },
        ignore_sleep_window: { type: 'boolean', description: '连睡眠窗口也跳过（凌晨强制发消息时才用）' },
        group_id: { type: 'string', description: '只对这个群触发' },
        include_maintenance: { type: 'boolean', description: '连维护类任务（记忆清理/存储巡检等）也一起跑' },
        requested_by: { type: 'string', required: true, description: '发起人 openid（必须是主人）' },
      },
      // gate: 'owner' 由模块工具包装器统一按真实调用者判定（不信任 requested_by）
      gate: 'owner',
      async run(a, callCtx) {
        const who = String(callCtx?.caller?.senderId ?? a?.requested_by ?? '');
        if (!ctx.canManage(who)) return { ok: false, error: '只有主人能触发主动' };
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

    /* ── 任务：life-stream（推进生活流，每小时） ── */
    ctx.task({
      id: 'life-stream',
      label: '生活流推进',
      everyMs: 3600_000,
      async run(opts = {}) {
        if (!lifeSim) return { ok: false, error: '生活模拟未就绪' };
        const r = await lifeSim.runTick({ forcePlan: opts?.force === true });
        return { ok: r.ok !== false, detail: String(r.detail || ''), ...(r.ok === false ? { error: r.detail } : {}) };
      },
    });

    /* ── 任务：life-heartbeat（每 10 分钟：先推进生活，再检查冒泡窗） ──
     *
     * 为什么这里也推进生活：生活流计划里允许 30 分钟的短活动块，
     * 只靠每小时一次的 life-stream 会整段漏掉 —— 注入会停在上一件事，
     * 生活流也少一条。10 分钟一次的推进能把短块也接住（纯读写，无 LLM）。
     * 同事件由 state.lastTick 去重，life-stream 仍保留（每小时兜底 + 首次建计划）。
     */
    ctx.task({
      id: 'life-heartbeat',
      label: '生活心跳',
      everyMs: 10 * 60_000,
      async run(opts = {}) {
        if (!lifeSim) return { ok: false, error: '生活模拟未就绪' };
        let tickDetail = '';
        try {
          const t = await lifeSim.runTick({});
          tickDetail = String(t?.detail || '');
        } catch { tickDetail = ''; }
        const r = await lifeSim.heartbeat({
          manual: opts?.manual === true,
          force: opts?.force === true,
          ignoreSleepWindow: opts?.ignoreSleepWindow === true,
          groupId: String(opts?.groupId ?? ''),
        });
        const detail = [String(r.detail || ''), tickDetail].filter(Boolean).join('｜');
        return { ok: r.ok !== false, detail, ...(r.sent ? { sent: r.sent } : {}) };
      },
    });

    /* ── 任务：life（群聊时间分布统计，6 小时一次；原内置管道迁入模块） ── */
    ctx.task({
      id: 'life',
      label: '生活流（群聊统计）',
      everyMs: 6 * 3600_000,
      async run() {
        const deps = base.deps;
        if (!deps) return { detail: '数据层没就绪' };
        const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
        let done = 0;
        let rows = 0;
        for (const gid of (base.listGroups?.() ?? [])) {
          let lines = [];
          try {
            const r = base.kinds.history.readHistoryRows(deps, gid, day);
            lines = Array.isArray(r?.rows) ? r.rows : [];
          } catch { lines = []; }
          if (lines.length === 0) continue;
          const byHour = new Map();
          for (const l of lines) {
            const h = new Date(Number(l.t) + 8 * 3600_000).getUTCHours();
            byHour.set(h, (byHour.get(h) ?? 0) + 1);
          }
          // 同一小时只记一次：读今天的已有行去重（chat 统计行不算她的生活，但这里就是统计本身）
          const seenHours = new Set();
          try {
            const today = base.kinds.life.readLife(deps, gid, 40);
            for (const x of (today?.items || [])) {
              if (x && x.hour !== undefined) seenHours.add(Number(x.hour));
            }
          } catch { /* 读不到就按空处理 */ }
          let wrote = 0;
          for (const [hour, count] of byHour) {
            if (seenHours.has(hour)) continue;
            try {
              const w = base.kinds.life.appendLifeRow(deps, gid, {
                hour,
                activity: 'chat',
                detail: '群里聊了 ' + count + ' 条',
                dayKey: day,
                at: Date.now(),
              });
              if (w && w.ok) { wrote += 1; rows += 1; }
            } catch { /* 单条失败跳过 */ }
          }
          if (wrote > 0) done += 1;
        }
        return { detail: '群聊统计 ' + rows + ' 行 / ' + done + ' 个群' };
      },
    });

    /* ── 迁移工具：read_life（旧工具名保持不变；生活流读取走模块能力） ── */
    if (lifeSim) ctx.tool(makeReadLifeTool({ ...base.deps, logger: ctx.logger }));

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'nar-life:hint',
      text: '你正在过自己的生活：有作息、有工作、有日常安排。聊天时如果自然，可以带一句你刚做完/正在做的事，但不要每句都提，也不要提「生活计划/生活流」这些词。'
        + '被问到你今天在忙什么、待会儿干嘛时，用 read_life_detail 看真实安排，用 read_her_life 看今天已经做过的事，不要凭空编。',
    });
  },
};
