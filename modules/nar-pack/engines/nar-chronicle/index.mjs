/**
 * nar-chronicle — 群史（叙事模块）
 *
 * 把基础层写好的群史读出来给群友看，**只读不写**：
 *   /群史 [条数]                          读最近一段群史叙述 + 最近几场热聊
 *   read_group_chronicle({recentEvents})  给模型的只读工具
 *
 * 数据归属：基础层 kind「chronicle」→ content/chronicle/group_<gid>/
 *   · chronicle.md  人读的叙述
 *   · events.jsonl  热聊场次
 *
 * 能力全部走 ctx.base（kinds.chronicle / kinds.history / deps），
 * **不 import 任何宿主内部路径** —— 模块装在 Bot/modules 下，相对路径解析不到插件包。
 *
 * @module nar-chronicle
 */
import { setCaps, readChronicle } from './lib/caps.mjs';
import { refreshGroup } from './lib/generate.mjs';
import { makeReadChronicleTool } from './lib/read-chronicle.mjs';

/** 最近场次：命令默认看几场。 */
const DEFAULT_RECENT = 5;
/** 最近场次：基础层 readChronicle 的取值上限。 */
const MAX_RECENT = 20;
/** kind 名（数据按 content/chronicle/group_<gid>/ 分群）。 */
const KIND = 'chronicle';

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
 * 取命令参数文本：兼容两种命令上下文。
 *   · 模块契约（扁平）：{ scope, groupId, senderId, text }，text 里带「/命令名」
 *   · 官方 SDK：{ message, state.command.raw }（slash-command 中间件填的）
 *
 * @param {object} ctx
 * @param {string[]} names 本命令的名字（无斜杠时用来剥掉命令名）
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

/**
 * 读群史（基础层没就绪 / 读失败都不抛，交给调用方给友好文案）。
 *
 * @param {object} ctx
 * @param {string} groupId
 * @param {number} recent
 * @returns {{ok:boolean, reason?:string, data?:object}}
 */
function loadChronicle(ctx, groupId, recent) {
  const deps = depsOf(ctx);
  const K = kindApiOf(ctx, KIND);
  if (!deps || !K || typeof K.readChronicle !== 'function') return { ok: false, reason: 'no-base' };
  try {
    return { ok: true, data: K.readChronicle(deps, groupId, recent) };
  } catch (error) {
    ctx.logger?.warn?.('群史读取失败：' + (error instanceof Error ? error.message : String(error)));
    return { ok: false, reason: 'error' };
  }
}

/**
 * 把读到的群史排成一段回复文案。
 *
 * @param {object} data readChronicle 的返回
 * @returns {string}
 */
function render(data) {
  const lines = [];
  if (data && data.text) lines.push(data.text);
  else lines.push('群史还没写成叙述，先记下了 ' + (Number(data && data.eventCount) || 0) + ' 个热聊场次。');
  const events = Array.isArray(data && data.recentEvents) ? data.recentEvents : [];
  if (events.length) {
    lines.push('', '最近 ' + events.length + ' 场：');
    for (const e of events) {
      const bits = [String(e.date || '')];
      if (e.msgCount) bits.push(e.msgCount + ' 条');
      if (e.participants) bits.push(e.participants + ' 人');
      if (e.score) bits.push('热度 ' + e.score);
      lines.push('· ' + bits.join(' · '));
    }
  }
  if (data && data.truncated) lines.push('', '（正文较长，已截断）');
  return lines.join('\n');
}

export default {
  id: 'nar-chronicle',
  name: '群史',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块系统提供的 ctx
   */
  register(ctx) {
    // 阶段 5：群史生成引擎与 read_chronicle 工具从基础层迁入模块
    setCaps({
      kinds: ctx.base.kinds,
      personaMath: ctx.base.personaMath,
      callText: (p) => ctx.llm.generate(p),
      diag: (e, d) => ctx.base.diag?.(e, d),
    });
    const chronicleTools = [makeReadChronicleTool({ ...ctx.base.deps, logger: ctx.logger })];

    /**
     * 扫「有群史的群」：只有一个群时直接用它。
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
        const pf = String(core.deps?.currentPlatform?.() || core.deps?.config?.platform || 'qq');
        const dirs = core.io.read.listDirs(root).filter((n) => n.startsWith('group_')).filter((n) => pf === 'qq' ? !/^group_(onebot11|telegram)_/.test(n) : n.startsWith('group_' + pf + '_'));
        const strip = (n) => pf === 'qq' ? n.slice('group_'.length) : n.slice(('group_' + pf + '_').length);
        return { groupId: dirs.length === 1 ? strip(dirs[0]) : '', count: dirs.length };
      } catch {
        return { groupId: '', count: 0 };
      }
    }

    /* ── 命令：/群史 [条数] ── */
    ctx.command({
      name: ['群史'],
      description: '读最近的群史叙述',
      run: async (p) => {
        const groupId = groupOf(p);
        if (!groupId) return '只能在群里看群史。';

        const recent = clampInt(argsOf(p, ['群史']), DEFAULT_RECENT, 1, MAX_RECENT);
        const got = loadChronicle(ctx, groupId, recent);
        if (!got.ok) {
          return got.reason === 'no-base'
            ? '基础层还没就绪，暂时读不到群史。'
            : '群史暂时读不出来，等一下再试。';
        }
        if (got.data.found !== true) {
          return '这个群还没有群史。等群里热闹几阵、群史任务跑过之后再来看看。';
        }
        return render(got.data);
      },
    });

    /* ── 工具：让模型也能读群史 ── */
    ctx.tool({
      name: 'read_group_chronicle',
      description: '读取某个群的群史：一段叙述 + 最近几场热聊。只读，不写盘。不填 group_id 时用唯一有群史的群。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用唯一有群史的群' },
          recentEvents: { type: 'integer', description: '最近几场，默认 5，范围 1-20' },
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
              ? '还没有群史数据。'
              : '要指定 group_id：当前有多个群有群史，不知道读哪个。',
          };
        }
        const groupId = pick.groupId;
        const recent = clampInt(args?.recentEvents, DEFAULT_RECENT, 1, MAX_RECENT);
        const got = loadChronicle(ctx, groupId, recent);
        if (!got.ok) {
          return {
            ok: false,
            found: false,
            summary: got.reason === 'no-base' ? '基础层还没就绪，暂时读不到群史。' : '群史暂时读不出来。',
          };
        }
        const data = got.data;
        return {
          ok: true,
          found: data.found === true,
          groupId: data.groupId,
          text: data.text || '',
          eventCount: Number(data.eventCount) || 0,
          recentEvents: Array.isArray(data.recentEvents) ? data.recentEvents : [],
          ...(data.note ? { note: data.note } : {}),
          summary: data.found === true ? render(data) : '这个群还没有群史。',
        };
      },
    });

    /* ── 迁移工具：read_chronicle（旧工具名保持不变） ── */
    for (const t of chronicleTools) ctx.tool(t);

    /* ── 任务：chronicle（每天给活跃群补场次 + 写叙述） ── */
    ctx.task({
      id: 'chronicle',
      label: '群史生成',
      everyMs: 86_400_000,
      async run() {
        const deps = ctx.base.deps;
        let done = 0;
        let wrote = 0;
        for (const gid of (ctx.base.listGroups?.() ?? [])) {
          const r = await refreshGroup(deps, { groupId: gid });
          if (r.ok) {
            done += 1;
            if (r.narrative) wrote += 1;
          }
        }
        return { detail: '群史补 ' + done + ' 个群，重写叙述 ' + wrote + ' 篇' };
      },
    });

    /* ── 提示段：告诉模型去哪里读，不要编 ── */
    ctx.prompt({
      name: 'nar-chronicle:hint',
      text: '群里有「群史」：成员发 /群史 可以读最近一段群史叙述。'
        + '被问到群里以前发生过什么时，用 read_group_chronicle 工具查真实数据，不要凭空编造群史。',
    });
  },
};
