/**
 * nar-mood — 情绪引擎（模块）
 *
 * 六轴情绪：对话后按她的话 + 对方的话做语义漂移（ctx.onTurnEnd），
 * 每轮把当前状态翻成一句语气提示注入模型（ctx.turnContext, order 150）。
 * 可选「小脾气」：她主动说话后很久没人接，下一次回复带一点被冷落的语气
 * （sulkEnabled 默认关闭；有争议的行为，主人可在面板模块配置里开）。
 *
 * 数据归属：基础层 kind「mood」→ state/mood-axes.json + content/mood/<date>.json
 * 读情绪数据用 ctx.base.kinds.mood；算法用 ctx.base.personaMath（不复制人格函数）。
 *
 * 能力：ctx.provide('mood.engine', ...) —— 其它模块/插件门面需要时按名取用。
 * 命令/工具：read_mood 工具（只读）；无命令。
 *
 * @module nar-mood
 */
import * as engine from './lib/engine.mjs';
import * as sulk from './lib/sulk.mjs';
import { setCaps } from './lib/caps.mjs';

/** 把引擎里需要 deps 的函数绑定成「当前基础层 deps」版本，供能力调用方使用。 */
function boundEngine(deps) {
  return {
    effectiveAxes: (now) => engine.effectiveAxes(deps, now),
    moodPromptText: (now) => engine.moodPromptText(deps, now),
    recordTurnMood: (input) => engine.recordTurnMood(deps, input),
    recordInteraction: (input) => engine.recordInteraction(deps, input),
    resetMoodState: () => engine.resetMoodState(),
    raw: engine,
  };
}

export default {
  id: 'nar-mood',
  name: '情绪与人格状态',
  version: '1.0.0',

  register(ctx) {
    // 内置功能开关（features.nar-mood）：关掉后整个情绪引擎不注册
    if (typeof ctx.featureEnabled === 'function' && !ctx.featureEnabled('nar-mood')) {
      ctx.logger?.info?.('功能已关闭，跳过 nar-mood');
      return;
    }
    const base = ctx.base || {};
    const deps = base.deps || null;
    // 基础层能力注入（引擎文件只依赖 node 内置模块与 ./caps.mjs）
    setCaps({
      kinds: base.kinds,
      personaMath: base.personaMath,
      io: base.io,
      diag: base.diag,
    });

    // 模块配置（面板「模块」Tab 自动渲染表单）
    ctx.defineConfig({
      title: '情绪与人格状态',
      fields: [
        { key: 'driftEnabled', type: 'boolean', label: '情绪漂移', default: true, help: '每轮对话后按语义微调六轴情绪（关闭后仍可手动/生活流写入）' },
        { key: 'sulkEnabled', type: 'boolean', label: '被冷落后的小脾气', default: false, help: '她主动说话后长时间没人接，下次回复带一点被冷落的语气（默认关，较有争议）' },
      ],
    });
    const cfg = () => {
      try { return ctx.config || {}; } catch { return {}; }
    };

    ctx.provide('mood.engine', boundEngine(deps));

    /* ── 每轮语气提示：情绪状态 + 可选小脾气 ── */
    ctx.turnContext({
      name: 'qqbot:mood',
      order: 150,
      text: (scope, peerId, now) => {
        const out = [];
        try {
          const t = engine.moodPromptText(deps, Number(now) || Date.now())?.text;
          if (t) out.push(String(t));
        } catch { /* 单段失败不影响其它 */ }
        try {
          const c = cfg();
          if (c.sulkEnabled === true && scope === 'group') {
            const s = sulk.consumeSulk(deps, { groupId: String(peerId || ''), now: Number(now) || Date.now(), config: { sulkEnabled: true } });
            if (s && s.text) out.push(String(s.text));
          }
        } catch { /* 小脾气失败不影响主注入 */ }
        return out.join('\n');
      },
    });

    /* ── 轮末：主动开口记账 / 对话情绪漂移 ── */
    ctx.onTurnEnd(async (payload) => {
      const p = payload && typeof payload === 'object' ? payload : {};
      const now = Number(p.now) || Date.now();
      try {
        if (p.proactive === true) {
          // 她自己主动发了一轮：记下时间点，等看有没有人接（小脾气判定用）。
          // 情绪漂移照旧执行 —— 主动说的话也是她说的话。
          sulk.noteProactiveSpoken(deps, { groupId: String(p.targetId || ''), now });
        }
        if (cfg().driftEnabled === false) return;
        engine.recordTurnMood(deps, {
          peerId: String(p.targetId || ''),
          sessionId: String(p.sessionId || ''),
          herText: String(p.herText || ''),
          userText: String(p.userText || ''),
          latencyMs: Number.isFinite(Number(p.latencyMs)) ? Number(p.latencyMs) : undefined,
          now,
        });
      } catch (e) {
        ctx.logger?.debug?.('情绪轮末处理失败：' + (e instanceof Error ? e.message : String(e)));
      }
    });

    /* ── 工具：read_mood（只读；旧工具名保持不变） ── */
    ctx.tool({
      name: 'read_mood',
      description: '读取她当前的情绪状态：六个情感轴、推断出的状态（如低落/累/紧绷）与提示语、最近一天的四维快照。只读。',
      parameters: {
        date: { type: 'string', description: '要哪天的快照（YYYY-MM-DD）；不填=最近一天。' },
      },
      // 自定义展示（与原基础工具一致：一行轴值 + 状态 + 八维）
      output: {
        render: (_a, v) => {
          if (!v || v.ok === false) return [{ type: 'text', text: '读不到情绪数据：' + String(v?.error || '未知') }];
          const ax = v.axes || {};
          const parts = Object.keys(ax).map((k) => k + ' ' + ax[k]);
          const day = v.dayDate ? '｜' + v.dayDate + ' ' + Object.keys(v.dayDims || {}).map((k) => k + ' ' + v.dayDims[k]).join(' ') : '';
          const st = v.stateLabel ? '｜状态：' + v.stateLabel : '';
          return [{ type: 'text', text: (parts.length ? '当前：' + parts.join(' ') : '没有情感轴') + st + day }];
        },
      },
      run: async (args) => {
        try {
          const cur = base.kinds.mood.readMoodAxes(deps);
          const day = base.kinds.mood.readMoodDay(deps, String(args?.date ?? ''));
          const pick = (src, keys) => {
            const o = {};
            for (const k of keys) if (typeof src?.[k] === 'number') o[k] = src[k];
            return o;
          };
          const math = base.personaMath;
          const baseAxes = math.normalizeAxes({ ...cur.axes, samples: cur.samples });
          const enriched = math.refreshDerived(baseAxes);
          const st = math.detectState(enriched, { rapport: Number(cur.axes.rapport) || 0.5 });
          const text = math.buildText(enriched, { rapport: Number(cur.axes.rapport) || 0.5 });
          return {
            axes: pick(cur.axes, ['valence', 'arousal', 'calm', 'expressiveness', 'playfulness', 'rapport']),
            samples: cur.samples,
            state: st.state ? String(st.state.id) : '',
            stateLabel: st.state ? String(st.state.label) : '',
            hint: String(st.hint || ''),
            text,
            dayDate: day.date || '',
            dayDims: pick(day.dims, ['mood', 'energy', 'connection', 'composure', 'closeness', 'patience', 'confidence', 'focus']),
            ...(cur.found || day.found ? {} : { note: '还没有情感数据' }),
          };
        } catch (e) {
          return { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      },
    });

    /* ── 任务：mood_refresh（情绪轴时间回归，每小时；原内置管道迁入模块） ── */
    ctx.task({
      id: 'mood_refresh',
      label: '情绪回归',
      everyMs: 3600_000,
      async run() {
        const deps = base.deps;
        try {
          const cur = base.kinds.mood.readMoodAxes(deps);
          if (!cur || cur.found !== true) return { detail: '还没有情感轴快照，跳过' };
          const now = Date.now();
          let axes = base.personaMath.applyTimeRevert({ ...cur.axes, updatedAt: cur.updatedAt }, now);
          const daily = base.personaMath.applyDailyRecover(axes, now);
          if (daily && daily.axes) axes = daily.axes;
          const w = base.kinds.mood.writeMoodAxes(deps, { ...axes, samples: cur.samples, updatedAt: now });
          if (!w || w.ok === false) return { detail: '写入失败：' + (w?.error || 'unknown') };
          return { detail: '情绪回归（日级恢复 ' + ((daily && daily.recovered) || []).length + ' 维）' };
        } catch (e) {
          return { detail: '情绪回归失败：' + (e instanceof Error ? e.message : String(e)) };
        }
      },
    });

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'nar-mood:hint',
      text: '你会有自己的情绪起伏：这些状态只影响你的语气，不要主动说"我现在很累/心情不好"这类话，也不要把情绪提示原文说出来。',
    });
  },
};
