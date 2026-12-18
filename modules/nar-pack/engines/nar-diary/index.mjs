/**
 * nar-diary — 日记（叙事模块）
 *
 * 把基础层写好的群日记读出来，**只读不写**：
 *   /日记 [YYYY-MM-DD]               不给日期 = 读最近一篇
 *   read_group_diary({date?})        给模型的只读工具
 *
 * 数据归属：基础层 kind「diary」→ content/diary/<角色>/<gid 前 8 位>/<日期>.md
 *
 * 能力全部走 ctx.base（kinds.diary / deps），
 * **不 import 任何宿主内部路径** —— 模块装在 Bot/modules 下，相对路径解析不到插件包。
 *
 * @module nar-diary
 */
import { join } from 'node:path';
import { setCaps } from './lib/caps.mjs';
import { generateDiary } from './lib/generate.mjs';
import { makeReadDiaryTool } from './lib/read-diary.mjs';

/** kind 名（数据按 content/diary/<角色>/<gid8>/ 分群）。 */
const KIND = 'diary';
/** 日期格式：基础层只认 YYYY-MM-DD。 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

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
 * 读日记（基础层没就绪 / 读失败都不抛）。
 *
 * @param {object} ctx
 * @param {string} groupId
 * @param {string} [date]
 * @returns {{ok:boolean, reason?:string, data?:object}}
 */
function loadDiary(ctx, groupId, date) {
  const deps = depsOf(ctx);
  const K = kindApiOf(ctx, KIND);
  if (!deps || !K || typeof K.readDiary !== 'function') return { ok: false, reason: 'no-base' };
  try {
    return { ok: true, data: K.readDiary(deps, groupId, date) };
  } catch (error) {
    ctx.logger?.warn?.('日记读取失败：' + (error instanceof Error ? error.message : String(error)));
    return { ok: false, reason: 'error' };
  }
}

/**
 * 读到的日记排成一段回复文案（只处理 found=true）。
 *
 * @param {object} data
 * @returns {string}
 */
function renderFound(data) {
  const lines = ['「' + data.date + '」的日记', '', data.text];
  if (data.truncated) lines.push('', '（正文较长，已截断）');
  return lines.join('\n');
}

/**
 * 没读到时的人话（命令与工具共用）。
 *
 * @param {object} data readDiary 的返回
 * @returns {string}
 */
function noDiaryText(data) {
  return data && data.note === '没有这个群的日记目录'
    ? '这个群还没写过日记。'
    : '这一天还没写日记。';
}

export default {
  id: 'nar-diary',
  name: '日记',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块系统提供的 ctx
   */
  register(ctx) {
    // 阶段 5：日记生成引擎与 read_diary 工具从基础层迁入模块
    setCaps({
      kinds: ctx.base.kinds,
      personaMath: ctx.base.personaMath,
      callText: (p) => ctx.llm.generate(p),
    });
    const diaryTools = [makeReadDiaryTool({ ...ctx.base.deps, logger: ctx.logger })];

    /**
     * 扫「有日记的群」：日记目录按 gid 前 8 位分桶，只认唯一的短码。
     * 返回 { groupId, count }：count=0 表示没数据，count>1 表示要让用户指定。
     *
     * @returns {{groupId:string, count:number}} groupId 是 8 位短码（readDiary 会自己按前 8 位找目录）
     */
    function scanGroups() {
      const deps = depsOf(ctx);
      const core = ctx && ctx.base;
      if (!deps || !core || !core.registry || !core.io || !core.io.read) return { groupId: '', count: 0 };
      const io = core.io.read;
      try {
        const root = core.registry.readDir(deps, KIND);
        const codes = new Set();
        for (const persona of io.listDirs(root)) {
          for (const sub of io.listDirs(join(root, persona))) {
            if (io.listFiles(sub).length > 0) codes.add(sub);
          }
        }
        return { groupId: codes.size === 1 ? [...codes][0] : '', count: codes.size };
      } catch {
        return { groupId: '', count: 0 };
      }
    }

    /* ── 命令：/日记 [YYYY-MM-DD] ── */
    ctx.command({
      name: ['日记'],
      description: '读某天的日记，不填日期读最近一篇，如 /日记 2026-12-10',
      run: async (p) => {
        const groupId = groupOf(p);
        if (!groupId) return '只能在群里看日记。';

        const asked = (argsOf(p, ['日记']).split(/\s+/)[0] || '').trim();
        if (asked && !DATE_RE.test(asked)) {
          return '日期要写成 YYYY-MM-DD，比如 /日记 2026-12-10。';
        }

        const got = loadDiary(ctx, groupId, asked);
        if (!got.ok) {
          return got.reason === 'no-base'
            ? '基础层还没就绪，暂时读不到日记。'
            : '日记暂时读不出来，等一下再试。';
        }
        const data = got.data;
        if (data.found === true) return renderFound(data);

        // 指定日期没有时，顺手告诉她最近一篇是哪天（多读一次，成本很低）
        if (asked) {
          const latest = loadDiary(ctx, groupId, '');
          if (latest.ok && latest.data.found === true) {
            return '这一天还没写日记。最近一篇是 ' + latest.data.date + '，可以发 /日记 ' + latest.data.date + '。';
          }
        }
        return noDiaryText(data);
      },
    });

    /* ── 工具：read_group_diary ── */
    ctx.tool({
      name: 'read_group_diary',
      description: '读取某个群的日记；不给 date 返回最近一篇。只读，不写盘。不填 group_id 时用唯一有日记的群。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用唯一有日记的群' },
          date: { type: 'string', description: 'YYYY-MM-DD；不填=最近一篇' },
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
              ? '还没有日记数据。'
              : '要指定 group_id：当前有多个群有日记，不知道读哪个。',
          };
        }
        const groupId = pick.groupId;
        const asked = String(args?.date ?? '').trim();
        if (asked && !DATE_RE.test(asked)) {
          return { ok: false, found: false, summary: '日期格式应为 YYYY-MM-DD。' };
        }
        const got = loadDiary(ctx, groupId, asked);
        if (!got.ok) {
          return {
            ok: false,
            found: false,
            summary: got.reason === 'no-base' ? '基础层还没就绪，暂时读不到日记。' : '日记暂时读不出来。',
          };
        }
        const data = got.data;
        return {
          ok: true,
          found: data.found === true,
          groupId: data.groupId,
          date: data.date || '',
          text: data.text || '',
          availableDays: Number(data.availableDays) || 0,
          ...(data.note ? { note: data.note } : {}),
          summary: data.found === true ? renderFound(data) : noDiaryText(data),
        };
      },
    });

    /* ── 迁移工具：read_diary（旧工具名保持不变） ── */
    for (const t of diaryTools) ctx.tool(t);

    /* ── 任务：diary（每天给活跃群写一篇） ── */
    ctx.task({
      id: 'diary',
      label: '群日记',
      everyMs: 86_400_000,
      async run() {
        const deps = ctx.base.deps;
        const y = new Date(Date.now() + 8 * 3600_000 - 86_400_000).toISOString().slice(0, 10);
        let wrote = 0;
        let skipped = 0;
        for (const gid of (ctx.base.listGroups?.() ?? [])) {
          const r = await generateDiary(deps, { groupId: gid, date: y });
          if (r.ok) wrote += 1;
          else skipped += 1;
        }
        return { detail: '日记写 ' + wrote + ' 篇（跳过 ' + skipped + ' 个群）' };
      },
    });

    /* ── 提示段 ── */
    ctx.prompt({
      name: 'nar-diary:hint',
      text: '群里有「日记」：成员发 /日记 或 /日记 2026-12-10 可以读某天的日记。'
        + '被问到日记内容时，用 read_group_diary 工具读真实数据，不要凭空编造。',
    });
  },
};
