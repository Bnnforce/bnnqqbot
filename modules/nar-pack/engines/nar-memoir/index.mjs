/**
 * nar-memoir — 回忆录（叙事模块）
 *
 * 按最近 N 天的群消息，让她写一段回忆：
 *   /回忆录 [天数]                 默认 7 天，范围 1-60
 *   read_group_memoir({days?})     给模型的只读工具（生成一段文本，不写盘）
 *
 * 数据归属：基础层 kind「history」（消息存档）+ 本模块 lib/memoir.mjs 的清洗/统计函数。
 * 模型：走 ctx.base.llm（不直连模型 SDK，也不 import 宿主内部路径）。
 * 兜底：没有模型 / 调模型失败时返回人话，绝不抛裸异常。
 *
 * @module nar-memoir
 */
import { setCaps } from './lib/caps.mjs';
import { cleanRow, computeStats, MAX_SAMPLES, DEFAULT_DAYS } from './lib/memoir.mjs';
import { makeReadMemoirTool } from './lib/read-memoir.mjs';

/** 默认回看天数（基础层 memoir.DEFAULT_DAYS 缺失时的兜底）。 */
const DEFAULT_DAYS_FALLBACK = 7;
/** 最多回看天数（防止一口气读几百天）。 */
const MAX_DAYS = 60;
/** 一天的毫秒数。 */
const DAY_MS = 86_400_000;
/** 提示词预算：一次最多写多少 token。 */
const MAX_TOKENS = 500;
/** 调模型超时（毫秒）。 */
const TIMEOUT_MS = 30_000;
/** 没有模型时的标准回答（命令与工具共用）。 */
const NO_MODEL_TEXT = '未配置模型，暂时无法生成。';
/** 生成时用的提示词标识（写进调用来源，方便排查）。 */
const SOURCE = 'qqbot-bnn:memoir';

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

/** 本地日期键（YYYY-MM-DD，Asia/Shanghai，与基础层同一口径）。 */
function dayKey(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * 找 LLM 服务实例。base.llm 通常是命名空间（callText/resolveRoute），
 * 服务实例可能挂在 base.llmService / base.llm.service / base.deps.ctx.get('llm')。
 *
 * @param {object} base
 * @returns {object|null}
 */
function llmServiceOf(base) {
  if (!base) return null;
  const ns = base.llm;
  if (ns && typeof ns.stream === 'function') return ns;
  if (base.llmService && typeof base.llmService.stream === 'function') return base.llmService;
  if (ns && ns.service && typeof ns.service.stream === 'function') return ns.service;
  // 兜底：基础层以后若把宿主 ctx 挂到 base / deps 上，这里自动接上
  const hosts = [base.ctx, base.deps && base.deps.ctx];
  for (const host of hosts) {
    if (!host || typeof host.get !== 'function') continue;
    try {
      const svc = host.get('llm');
      if (svc && typeof svc.stream === 'function') return svc;
    } catch { /* ignore */ }
  }
  return null;
}

/**
 * 调模型拿一段文本。所有失败都收敛成 { ok:false, code }，不抛。
 *
 * @param {object} base 模块 ctx.base
 * @param {{system:string, prompt:string}} spec
 * @returns {Promise<{ok:boolean, text?:string, code?:string, error?:string}>}
 */
async function callModel(base, spec) {
  const ns = base && base.llm;
  if (!ns || typeof ns.callText !== 'function') return { ok: false, code: 'NO_MODEL' };

  // 先定路由：先问服务，再回落配置（与基础层 resolveRoute 同序）
  const service = llmServiceOf(base);
  let route = null;
  try {
    route = typeof ns.resolveRoute === 'function'
      ? await ns.resolveRoute(service, { dataRoot: base.dataRoot })
      : null;
  } catch {
    route = null;
  }
  if (!route || !route.provider || !route.model) return { ok: false, code: 'NO_MODEL' };

  try {
    const r = await ns.callText({
      llm: service,
      provider: route.provider,
      model: route.model,
      system: spec.system,
      user: spec.prompt,
      maxTokens: MAX_TOKENS,
      timeoutMs: TIMEOUT_MS,
      source: SOURCE,
    });
    if (r && r.ok === true && r.text) return { ok: true, text: String(r.text) };
    const err = String((r && r.error) || '');
    if (/NO_LLM/.test(err)) return { ok: false, code: 'NO_MODEL' };
    return { ok: false, code: 'LLM', error: err };
  } catch (error) {
    return { ok: false, code: 'LLM', error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * 组提示词（纯函数；只给材料，不替模型编）。
 *
 * @param {{stats:object, samples:string[]}} material
 * @returns {{system:string, prompt:string}}
 */
function buildPrompt(material) {
  const stats = material.stats || {};
  const speakers = Array.isArray(stats.topSpeakers) && stats.topSpeakers.length
    ? '说得最多的是：' + stats.topSpeakers.map((s) => s.name + '（' + s.count + ' 条）').join('、') + '。'
    : '';
  const lines = [
    '群里最近 ' + (stats.days || 0) + ' 天，共 ' + (stats.messages || 0) + ' 条消息，'
      + (stats.participants || 0) + ' 个人说过话。',
    speakers,
    '',
    '下面是这段时间里的一些原话（已清洗）：',
    ...(material.samples || []).map((t, i) => (i + 1) + '. ' + t),
  ].filter((x) => x !== '');
  return {
    system: '你在写一段群聊回忆录。只写材料里真实出现的事与情绪，不要编造人名、事件或数字；'
      + '不用列表、不用小标题，一段连续的话，150-250 字，语气温柔克制。',
    prompt: lines.join('\n'),
  };
}

/**
 * 收集最近 N 天的素材（读存档 → 清洗 → 统计）。
 *
 * @param {object} ctx
 * @param {string} groupId
 * @param {number} days
 * @param {number} [now]
 * @returns {{ok:boolean, reason?:string, stats?:object, samples?:string[]}}
 */
function collect(ctx, groupId, days, now = Date.now()) {
  const deps = depsOf(ctx);
  // 阶段 5：清洗/统计函数随回忆录引擎一起迁到模块 lib/memoir.mjs，不再依赖 base.memoir
  const M = { cleanRow, computeStats, MAX_SAMPLES };
  const H = kindApiOf(ctx, 'history');
  if (!deps || !H || typeof H.listHistoryDays !== 'function' || typeof H.readHistoryRows !== 'function') {
    return { ok: false, reason: 'no-base' };
  }

  let available = [];
  try {
    // 含今天在内正好 days 个日历日（days=7 → 今天起往前 7 天）
    const cutoff = dayKey(now - (days - 1) * DAY_MS);
    available = H.listHistoryDays(deps, groupId).filter((d) => d >= cutoff);
  } catch (error) {
    ctx.logger?.warn?.('回忆录素材读取失败：' + (error instanceof Error ? error.message : String(error)));
    return { ok: false, reason: 'error' };
  }
  if (!available.length) return { ok: false, reason: 'empty' };

  const rows = [];
  for (const day of available) {
    let parsed = null;
    try {
      parsed = H.readHistoryRows(deps, groupId, day);
    } catch {
      continue; // 某一天读不了就跳过，不让整天失败
    }
    for (const raw of (parsed && parsed.rows) || []) {
      const text = M.cleanRow({ userId: raw.s, name: raw.n, text: raw.x, kind: raw.k });
      if (!text) continue;
      rows.push({ userId: String(raw.s || ''), name: String(raw.n || ''), text });
    }
  }
  if (!rows.length) return { ok: false, reason: 'empty' };

  const cap = Number(M.MAX_SAMPLES) || 120;
  return {
    ok: true,
    stats: M.computeStats(available, rows),
    samples: rows.slice(0, cap).map((r) => r.text),
  };
}

/**
 * 生成一段回忆录（素材 → 提示词 → 模型）。
 *
 * @param {object} ctx
 * @param {string} groupId
 * @param {number} days
 * @returns {Promise<{ok:boolean, reason?:string, text?:string, stats?:object}>}
 */
async function generate(ctx, groupId, days) {
  const material = collect(ctx, groupId, days);
  if (!material.ok) return { ok: false, reason: material.reason };
  const { system, prompt } = buildPrompt(material);
  const out = await callModel(ctx.base, { system, prompt });
  if (!out.ok) {
    const reason = out.code === 'NO_MODEL' ? 'no-model' : 'llm';
    if (out.code !== 'NO_MODEL') ctx.logger?.warn?.('回忆录生成失败：' + (out.error || '未知原因'));
    return { ok: false, reason };
  }
  return { ok: true, text: out.text, stats: material.stats };
}

export default {
  id: 'nar-memoir',
  name: '回忆录',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块系统提供的 ctx
   */
  register(ctx) {
    // 阶段 5：回忆录生成引擎与 read_memoir 工具从基础层迁入模块（清洗/统计/默认天数都在本地引擎）
    setCaps({
      kinds: ctx.base.kinds,
      personaMath: ctx.base.personaMath,
      callText: (p) => ctx.llm.generate(p),
    });
    const memoirTools = [makeReadMemoirTool({ ...ctx.base.deps, logger: ctx.logger })];
    const defaultDays = Number(DEFAULT_DAYS) || DEFAULT_DAYS_FALLBACK;

    /**
     * 扫「有消息存档的群」：只有一个群时直接用它。
     * 返回 { groupId, count }：count=0 表示没数据，count>1 表示要让用户指定 —— 不替用户猜。
     *
     * @returns {{groupId:string, count:number}}
     */
    function scanGroups() {
      const deps = depsOf(ctx);
      const core = ctx && ctx.base;
      if (!deps || !core || !core.registry || !core.io || !core.io.read) return { groupId: '', count: 0 };
      try {
        const root = core.registry.readDir(deps, 'history');
        const pf = String(core.deps?.currentPlatform?.() || core.deps?.config?.platform || 'qq');
        const dirs = core.io.read.listDirs(root).filter((n) => n.startsWith('group_')).filter((n) => pf === 'qq' ? !/^group_(onebot11|telegram)_/.test(n) : n.startsWith('group_' + pf + '_'));
        const strip = (n) => pf === 'qq' ? n.slice('group_'.length) : n.slice(('group_' + pf + '_').length);
        return { groupId: dirs.length === 1 ? strip(dirs[0]) : '', count: dirs.length };
      } catch {
        return { groupId: '', count: 0 };
      }
    }

    /* ── 命令：/回忆录 [天数] ── */
    ctx.command({
      name: ['回忆录'],
      description: '按最近 N 天群消息写一段回忆，默认 7 天，如 /回忆录 14',
      run: async (p) => {
        const groupId = groupOf(p);
        if (!groupId) return '只能在群里写回忆录。';

        const days = clampInt(argsOf(p, ['回忆录']), defaultDays, 1, MAX_DAYS);
        const got = await generate(ctx, groupId, days);
        if (!got.ok) {
          switch (got.reason) {
            case 'no-base':
              return '基础层还没就绪，暂时写不了回忆录。';
            case 'empty':
              return '最近 ' + days + ' 天还没有群聊存档，写不了回忆录。';
            case 'no-model':
              return NO_MODEL_TEXT + '\n（先在 DSH 里选一个模型，再发 /回忆录。）';
            default:
              return '这次没写成，等会儿再试。';
          }
        }
        return got.text + '\n\n（看了最近 ' + got.stats.days + ' 天 · ' + got.stats.messages + ' 条消息）';
      },
    });

    /* ── 工具：read_group_memoir ── */
    ctx.tool({
      name: 'read_group_memoir',
      description: '按最近 N 天群消息生成一段「群回忆录」。只读不写盘；没配置模型时返回提示而不是报错。不填 group_id 时用唯一有存档的群。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用唯一有存档的群' },
          days: { type: 'integer', description: '回看天数，默认 7，范围 1-60' },
        },
      },
      run: async (args) => {
        const want = String(args?.group_id ?? '').trim();
        const days = clampInt(args?.days, defaultDays, 1, MAX_DAYS);
        const pick = want ? { groupId: want, count: 1 } : scanGroups();
        if (!pick.groupId) {
          return {
            ok: false,
            found: false,
            summary: pick.count === 0
              ? '还没有群聊存档，写不了回忆录。'
              : '要指定 group_id：当前有多个群有存档，不知道写哪个。',
          };
        }
        const groupId = pick.groupId;
        const got = await generate(ctx, groupId, days);
        if (!got.ok) {
          let summary;
          switch (got.reason) {
            case 'no-base': summary = '基础层还没就绪，暂时写不了回忆录。'; break;
            case 'empty': summary = '最近 ' + days + ' 天还没有群聊存档，写不了回忆录。'; break;
            case 'no-model': summary = NO_MODEL_TEXT; break;
            default: summary = '这次没写成，等会儿再试。';
          }
          return {
            ok: false,
            found: false,
            ...(got.reason === 'no-model' ? { code: 'NO_MODEL' } : {}),
            summary,
          };
        }
        return {
          ok: true,
          found: true,
          text: got.text,
          days: got.stats.days,
          messages: got.stats.messages,
          participants: got.stats.participants,
          summary: got.text,
        };
      },
    });

    /* ── 迁移工具：read_memoir（旧工具名保持不变） ── */
    for (const t of memoirTools) ctx.tool(t);

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'nar-memoir:hint',
      text: '群里有「回忆录」：成员发 /回忆录 或 /回忆录 14 可以按最近 N 天群消息写一段回忆。'
        + '要用 read_group_memoir 工具生成；模型不可用时它会返回「未配置模型，暂时无法生成」，'
        + '这时如实转告，不要自己编一段冒充。',
    });
  },
};
