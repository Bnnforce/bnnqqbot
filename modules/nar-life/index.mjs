/**
 * nar-life — 生活流（叙事模块）
 *
 * 把基础层记下的「她今天做了什么」读出来，**只读不写**：
 *   /生活流                    读今天的生活流（时间 + 活动 + 细节）
 *   read_her_life({limit?})    给模型的只读工具
 *
 * 数据归属：基础层 kind「life」→ content/life/group_<gid>/today.jsonl
 *   每行 {"at","hour","activity","detail","mood"}；跨天会归档到 archive/。
 *
 * 能力全部走 ctx.base（kinds.life / life / deps），
 * **不 import 任何宿主内部路径** —— 模块装在 Bot/modules 下，相对路径解析不到插件包。
 *
 * @module nar-life
 */

import { pickActivity, renderActivity } from './gen.mjs';

/** 活动类型 → 中文标签（对应基础层 life.KINDS 的五种）。 */
const LABELS = Object.freeze({
  rest: '歇着',
  check_time: '看时间',
  recall: '回忆',
  organize: '收拾',
  idle_think: '发呆',
});

/** 命令默认看几条（基础层 readLife 默认 15、上限 40）。 */
const DEFAULT_LIMIT = 15;
/** 工具允许的上限。 */
const MAX_LIMIT = 40;
/** kind 名（数据按 content/life/group_<gid>/ 分群）。 */
const KIND = 'life';

/**
 * 取基础层数据 deps（paths / registry / config）。
 *
 * @param {object} ctx 模块 ctx
 * @returns {object|null} 基础层没注入时返回 null
 */
function depsOf(ctx) {
  const base = ctx && ctx.base;
  const deps = base && base.deps;
  return deps && deps.paths ? deps : null;
}

/**
 * 取某类 kind 的读接口。
 * 优先 ctx.base.kinds.<name>（基础层直接暴露），兜底 ctx.base.data.kinds（数据层扁平导出）。
 *
 * @param {object} ctx
 * @param {string} name
 * @returns {object|null}
 */
function kindApiOf(ctx, name) {
  const base = ctx && ctx.base;
  if (!base) return null;
  const direct = base.kinds && base.kinds[name];
  if (direct) return direct;
  return base.data && base.data.kinds ? base.data.kinds : null;
}

/** 去掉开头的「/命令名」，返回其余文本（没斜杠就原样返回）。 */
function stripSlash(text) {
  return String(text || '').replace(/^[/／]\S*\s*/, '');
}

/**
 * 取命令参数文本：兼容扁平 ctx（text 带 /命令名）与官方 ctx（state.command.raw）。
 *
 * @param {object} ctx
 * @param {string[]} names
 * @returns {string}
 */
function argsOf(ctx, names) {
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
  const first = (/^\S+/.exec(text) || [''])[0];
  return first && names.includes(first) ? text.slice(first.length).trim() : text.trim();
}

/**
 * 取群号：兼容扁平 ctx 与官方 ctx。
 *
 * @param {object} ctx
 * @returns {string}
 */
function groupOf(ctx) {
  if (!ctx || typeof ctx !== 'object') return '';
  // 先从平台原始消息取；取不到要**回退到拍平后的 ctx.groupId**。
  // 原来是 `if (msg) return ...` —— 只要 message 是对象就直接返回，
  // 里面没 groupOpenid 就返回空串，拍平后的 groupId 永远走不到
  // （测试环境 message={} 时就误报「只能在群里」）。
  const msg = ctx.message && typeof ctx.message === 'object' ? ctx.message : null;
  const fromMsg = msg ? String(msg.groupOpenid ?? msg.groupId ?? '') : '';
  return fromMsg || String(ctx.groupId ?? ctx.peerId ?? '');
}

/**
 * 把输入夹成整数；坏输入回落到默认值。
 *
 * @param {unknown} raw
 * @param {number} fallback
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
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

/** 心情数值 → 人话（基础层给 0-1）。 */
function moodWord(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '说不清';
  if (n < 0.35) return '有点低落';
  if (n < 0.45) return '有点沉';
  if (n < 0.6) return '平静';
  if (n < 0.75) return '轻快';
  return '很好';
}

/** 精力数值 → 人话（基础层给 0-1）。 */
function energyWord(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '说不清';
  if (n < 0.35) return '没什么力气';
  if (n < 0.5) return '有点累';
  if (n < 0.7) return '还好';
  return '精神足';
}

/**
 * 读生活流（基础层没就绪 / 读失败都不抛）。
 *
 * @param {object} ctx
 * @param {string} groupId
 * @param {number} limit
 * @returns {{ok:boolean, reason?:string, data?:object}}
 */
function loadLife(ctx, groupId, limit) {
  const deps = depsOf(ctx);
  const K = kindApiOf(ctx, KIND);
  if (!deps || !K || typeof K.readLife !== 'function') return { ok: false, reason: 'no-base' };
  try {
    return { ok: true, data: K.readLife(deps, groupId, limit) };
  } catch (error) {
    ctx.logger?.warn?.('生活流读取失败：' + (error instanceof Error ? error.message : String(error)));
    return { ok: false, reason: 'error' };
  }
}

/**
 * 把生活流条目排成多行文案。
 *
 * @param {Array<object>} items readLife 的 items
 * @param {(activity:string)=>string} labelOf
 * @returns {string}
 */
function renderItems(items, labelOf) {
  return items
    .map((it) => fmtHour(it.hour) + ' · ' + labelOf(it.activity) + ' · ' + (it.detail || '没写细节'))
    .join('\n');
}


/** 每群每天最多写几条。旧插件实测不限的话一天 16 条，8 个群就是 128 条噪音。 */
const DAILY_MAX = 3;
/** 两次写入的最小间隔（跨重启有效，不依赖内存状态）。 */
const MIN_GAP_MS = 50 * 60 * 1000;

/** 上海时区的 YYYY-MM-DD。 */
function ymdOf(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/**
 * 取活跃群（近 6 小时有消息的）。
 *
 * @param {object} ctx
 * @returns {string[]}
 */
function activeGroupsOf(ctx) {
  try {
    const base = ctx && ctx.base;
    if (base && typeof base.listActiveGroups === 'function') {
      const list = base.listActiveGroups(6);
      return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
    }
    if (base && typeof base.listGroups === 'function') {
      const list = base.listGroups();
      return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
    }
  } catch { /* 没基础层就空 */ }
  return [];
}

/**
 * 读今天已写的生活流条目（用于间隔/条数/防复读判定）。
 *
 * 直接读 today.jsonl 而不复用 readLife：readLife 会 cap 条数并丢掉 at 字段，
 * 判断间隔需要原始 at。
 *
 * @param {object} ctx
 * @param {string} gid
 * @returns {Array<{at:number, activity:string}>}
 */
function readTodayRows(ctx, gid) {
  try {
    const K = kindApiOf(ctx, KIND);
    const deps = depsOf(ctx);
    if (!K || !deps) return [];
    // ⚠️ 必须读**原始 today.jsonl**，不能走 readLife：
    //   readLife 只返回 hour/activity/detail（丢掉 at），也没有任何日期过滤。
    //   而 today.jsonl 在跨天之前一直留着**昨天**的行 —— 用 readLife 判定时
    //   会把这些昨天行当成今天已写的 3 条，撞上 DAILY_MAX 直接跳过；
    //   轮转只发生在 appendLifeRow 里，永远到不了 ⇒ 生活流从那天起彻底停写。
    //   这里直接按 at 过滤出「今天」的行，跨天后自然为 0，写入时再由
    //   appendLifeRow 完成归档轮转。
    const todayKey = ymdOf(new Date());
    const dir = typeof K.lifeDir === 'function' ? K.lifeDir(deps, gid) : '';
    if (!dir) return [];
    const core = ctx && ctx.base;
    if (!core || !core.io || !core.io.read || typeof core.io.read.readJsonl !== 'function') return [];
    const parsed = core.io.read.readJsonl(dir + '/today.jsonl');
    const rows = Array.isArray(parsed?.items) ? parsed.items : [];
    return rows
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({ at: Number(x.at) || 0, activity: String(x.activity || '') }))
      .filter((x) => x.at > 0 && ymdOf(new Date(x.at)) === todayKey)
      // ⚠️ 'chat' 是内置 life 任务写的「群聊条数统计」，不是她自己做的事。
      //    不计入本模块的「每天 3 条她自己的生活」配额，否则群里聊得多时
      //    光统计行就把额度占满，她一天一条自己的活动都写不进去。
      .filter((x) => x.activity !== 'chat');
  } catch { return []; }
}

/** 该群有没有更早的生活流归档（决定 recall 能不能用）。 */
function hasAnyArchive(ctx, gid) {
  try {
    const K = kindApiOf(ctx, KIND);
    const deps = depsOf(ctx);
    if (!K || !deps || typeof K.lifeDir !== 'function') return false;
    const dir = K.lifeDir(deps, gid);
    const core = ctx && ctx.base;
    if (!core || !core.io || !core.io.read || typeof core.io.read.listFiles !== 'function') return false;
    const files = core.io.read.listFiles(dir + '/archive');
    return Array.isArray(files) && files.length > 0;
  } catch { return false; }
}

export default {
  id: 'nar-life',
  name: '生活流',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块系统提供的 ctx
   */
  register(ctx) {
    /** 基础层生活流命名空间（KINDS / moodOf）。 */
    const lifeNs = (ctx.base && ctx.base.life) || {};
    /** 认识的活动类型：以基础层 KINDS 为准，缺了就按内置标签表兜底。 */
    const known = new Set(Array.isArray(lifeNs.KINDS) ? lifeNs.KINDS : Object.keys(LABELS));

    /**
     * 活动类型 → 中文标签。
     *
     * @param {string} activity
     * @returns {string}
     */
    const labelOf = (activity) => {
      const key = String(activity || '');
      if (!key) return '（未知活动）';
      return known.has(key) ? (LABELS[key] || key) : key;
    };

    /**
     * 当前心情（基础层 moodOf；没有情感轴时它会回中性，不会抛）。
     *
     * @returns {string} 没有基础层时返回空串
     */
    function moodText() {
      const deps = depsOf(ctx);
      if (!deps || typeof lifeNs.moodOf !== 'function') return '';
      try {
        const m = lifeNs.moodOf(deps);
        return '此刻心情：' + moodWord(m.mood) + '，状态：' + energyWord(m.energy);
      } catch {
        return '';
      }
    }

    /**
     * 扫「有生活流的群」：只有一个群时直接用它。
     * 返回 { groupId, count }：count=0 表示没数据，count>1 表示要让用户指定 —— 不替用户猜。
     *
     * @returns {{groupId:string, count:number}}
     */
    function scanGroups() {
      const deps = depsOf(ctx);
      const core = ctx && ctx.base;
      if (!deps || !core || !core.registry || !core.io || !core.io.read) return { groupId: '', count: 0 };
      try {
        const root = core.registry.readDir(deps, KIND);
        const dirs = core.io.read.listDirs(root).filter((n) => n.startsWith('group_'));
        return { groupId: dirs.length === 1 ? dirs[0].slice('group_'.length) : '', count: dirs.length };
      } catch {
        return { groupId: '', count: 0 };
      }
    }

    /* ── 命令：/生活流 ── */
    ctx.command({
      name: ['生活流'],
      description: '看她今天做了什么',
      run: async (p) => {
        const groupId = groupOf(p);
        if (!groupId) return '只能在群里看她的生活流。';

        const got = loadLife(ctx, groupId, DEFAULT_LIMIT);
        if (!got.ok) {
          return got.reason === 'no-base'
            ? '基础层还没就绪，暂时读不到生活流。'
            : '生活流暂时读不出来，等一下再试。';
        }
        const data = got.data;
        if (data.found !== true) return '今天还没记下她做了什么，等生活流任务跑过再看。';
        const items = Array.isArray(data.items) ? data.items : [];
        if (!items.length) return '今天的生活流还空着。';

        const count = Number(data.count) || items.length;
        const lines = ['今天她记了 ' + count + ' 条：', '', renderItems(items, labelOf)];
        if (count > items.length) lines.push('', '（共 ' + count + ' 条，这里只显示最近 ' + items.length + ' 条）');
        const mood = moodText();
        if (mood) lines.push('', mood);
        return lines.join('\n');
      },
    });

    /* ── 工具：read_her_life ── */
    ctx.tool({
      name: 'read_her_life',
      description: '读取某群今天的生活流（她做了什么、状态如何）。只读，不写盘。不填 group_id 时用唯一有生活流的群。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用唯一有生活流的群' },
          limit: { type: 'integer', description: '最多几条，默认 15，范围 1-40' },
        },
      },
      run: async (args) => {
        const want = String(args?.group_id ?? '').trim();
        const pick = want ? { groupId: want, count: 1 } : scanGroups();
        if (!pick.groupId) {
          return {
            ok: false,
            found: false,
            summary: pick.count === 0
              ? '还没有生活流数据。'
              : '要指定 group_id：当前有多个群有生活流，不知道读哪个。',
          };
        }
        const groupId = pick.groupId;
        const limit = clampInt(args?.limit, DEFAULT_LIMIT, 1, MAX_LIMIT);
        const got = loadLife(ctx, groupId, limit);
        if (!got.ok) {
          return {
            ok: false,
            found: false,
            summary: got.reason === 'no-base' ? '基础层还没就绪，暂时读不到生活流。' : '生活流暂时读不出来。',
          };
        }
        const data = got.data;
        const items = Array.isArray(data.items) ? data.items : [];
        const count = Number(data.count) || items.length;
        let summary;
        if (data.found !== true) summary = '今天还没有她的生活流记录。';
        else if (!items.length) summary = '今天的生活流还空着。';
        else summary = '今天 ' + count + ' 条：\n' + renderItems(items, labelOf);
        return {
          ok: true,
          found: data.found === true,
          groupId: data.groupId,
          count,
          items,
          ...(data.note ? { note: data.note } : {}),
          summary,
        };
      },
    });


    /* ── 定时任务：生成生活流 ──
     *
     * 每小时跑一次，给每个活跃群追加一条「她此刻在做什么」。
     *
     * 三道闸门（缺一个就会变成刷屏或假数据）：
     *   ① 每群每天上限 3 条    —— 旧插件实测不限的话一天能写 16 条
     *   ② 最小间隔 50 分钟      —— 跨重启有效，防「躺下了」紧接「懒得动」
     *   ③ 有历史才 recall       —— 没旧东西可翻就不编
     *
     * 纯函数 + 模板，零 LLM：一小时 24 次，用模型是纯成本。
     */
    ctx.task({
      id: 'life-stream',
      label: '生成生活流',
      everyMs: 3600_000,
      async run() {
        const deps = depsOf(ctx);
        const K = kindApiOf(ctx, KIND);
        if (!deps || !K || typeof K.appendLifeRow !== 'function') {
          return { detail: '基础层没就绪，跳过' };
        }

        const now = new Date();
        const hour = now.getHours();
        const minute = now.getMinutes();
        const dayKey = ymdOf(now);

        // 情绪/精力（读不到就按中性，不回落 0）
        let mood = 0.5;
        let energy = 0.6;
        try {
          const m = lifeNs.moodOf ? lifeNs.moodOf(deps) : null;
          if (m) {
            if (Number.isFinite(Number(m.mood))) mood = Number(m.mood);
            if (Number.isFinite(Number(m.energy))) energy = Number(m.energy);
          }
        } catch { /* 用中性值 */ }

        const groups = activeGroupsOf(ctx);
        if (groups.length === 0) return { detail: '没有活跃群' };

        let wrote = 0;
        let skipped = 0;
        for (const gid of groups) {
          try {
            // ①② 读今天已有条目 → 算间隔和条数
            const past = readTodayRows(ctx, gid);
            if (past.length > 0) {
              const lastAt = Number(past[past.length - 1].at) || 0;
              if (now.getTime() - lastAt < MIN_GAP_MS) { skipped += 1; continue; }
              if (past.length >= DAILY_MAX) { skipped += 1; continue; }
            }

            const recentKinds = past.slice(-3).map((x) => String(x.activity || ''));
            const hasHistory = past.length > 0 || hasAnyArchive(ctx, gid);
            const picked = pickActivity({ hour, minute, energy, mood, hasHistory, recentKinds });
            const detail = renderActivity(picked.kind, {
              hour, minute, mood, energy, seed: gid + '|' + hour + '|' + dayKey,
            });
            if (!detail) { skipped += 1; continue; }

            const w = K.appendLifeRow(deps, gid, {
              at: now.getTime(), hour, activity: picked.kind, detail,
              mood: { mood, energy }, dayKey,
            });
            if (w && w.ok) wrote += 1; else skipped += 1;
          } catch { skipped += 1; }
        }
        return { detail: '写入 ' + wrote + ' 条，跳过 ' + skipped + ' 群' };
      },
    });

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'nar-life:hint',
      text: '群里有「生活流」：成员发 /生活流 可以看她今天做了什么。'
        + '被问到她今天在忙什么、状态如何时，用 read_her_life 工具读真实记录，不要凭空编造。',
    });
  },
};
