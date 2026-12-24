/**
 * mem-slang — 群内黑话本（模块）
 *
 * 把基础层已有的「黑话本」能力暴露成聊天命令与模型工具：
 *
 *   /黑话              列出本群已确认的黑话与释义（含候选数）
 *   /黑话加 <词> <释义> 主人才能加（已存在的词只更新释义）
 *   read_group_slang   工具：读已确认黑话 + 候选数
 *
 * 数据归属：**全部走基础层**（注册表 kind = slang，落 content/slang）：
 *   · 读：本模块 lib/slang.mjs 的 readSlang、readCandidates
 *   · 写：本模块 lib/slang.mjs 的 approveSlang（内部走 renderSlangMd + kinds/slang 原子写）
 *
 * 为什么不 import lib：模块装在 {workspace}/Bot/modules/<id>/，
 * 相对路径 ../../lib 会解析到 Bot/lib（不存在）。所有能力一律从 ctx.base 取。
 *
 * 纪律：只挖候选、不自动确认；确认是人的动作。所以这里只有主人能「加」。
 *
 * @module mem-slang
 */
import { setCaps } from './lib/caps.mjs';
import { readSlang, readCandidates, approveSlang, removeSlangWord } from './lib/slang.mjs';
import { makeReadSlangTool } from './lib/read-slang.mjs';

/** 回复正文上限，超出截断（黑话本可能很长） */
const REPLY_MAX_CHARS = 1500;
/** 一个词最长多少字符（approveSlang 内部还会再截一次释义） */
const MAX_WORD_CHARS = 40;

/**
 * 把命令上下文归一成统一字段。
 *
 * 兼容两种来源：
 *   · 模块文档约定的扁平 ctx：{ scope, groupId, senderId, senderName, text }
 *   · 官方 SDK 的中间件 ctx：{ message, replyTarget, command }
 *
 * @param {object} p
 * @returns {{scope:string, groupId:string, senderId:string, senderName:string, text:string}}
 */
function readCommandContext(p) {
  const msg = (p && p.message) || {};
  const target = (p && p.replyTarget) || {};
  const kind = String((msg.kind ?? (p && p.kind)) ?? '');
  const scope = String(
    (p && p.scope)
      ?? target.scope
      ?? (kind === 'group' ? 'group' : kind ? 'c2c' : ''),
  );
  const groupId = String(
    (p && p.groupId)
      ?? msg.groupOpenid
      ?? (scope === 'group' ? target.targetId : '')
      ?? '',
  ).trim();
  const senderId = String((p && p.senderId) ?? msg.senderId ?? (msg.author && msg.author.id) ?? '').trim();
  const senderName = String((p && p.senderName) ?? msg.senderName ?? (msg.author && msg.author.name) ?? '');
  const text = String((p && p.text) ?? msg.content ?? '');
  return { scope, groupId, senderId, senderName, text };
}

/**
 * 取命令参数正文（去掉命令名本身）。
 *
 * 注意：/黑话加 要在 /黑话 之前匹配，否则会被当成 /黑话 的前缀。
 *
 * @param {object} p
 * @param {string[]} names 命令主名与别名
 * @returns {string}
 */
function commandBody(p, names) {
  const cmd = p && p.command;
  if (cmd && typeof cmd.raw === 'string') return cmd.raw.trim();
  let body = readCommandContext(p).text.trim();
  body = body.replace(/^[/／]\s*/, '');
  // 长名优先，避免「黑话加」被「黑话」截走
  const sorted = [...names].sort((a, b) => b.length - a.length);
  for (const n of sorted) {
    if (body === n) return '';
    if (body.startsWith(n)) {
      const rest = body.slice(n.length);
      if (rest === '' || /^[\s:：]/.test(rest)) return rest.trim();
    }
  }
  return body.trim();
}

/** 错误对象 → 可读文案（base 由调用方传入；不要引用不存在的顶层 ctx）。 */
function errText(e, base) {
  return base && typeof base.friendlyError === 'function' ? base.friendlyError(e) : (e instanceof Error ? e.message : String(e));
}

export default {
  id: 'mem-slang',
  name: '群内黑话本',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块上下文
   */
  register(ctx) {
    /** 基础层（数据 / 权限都在这里） */
    const base = ctx.base;
    // 阶段 5：黑话引擎从基础层迁入模块 lib/；能力由 ctx.base 注入
    setCaps({
      kinds: base && base.kinds, personaMath: base && base.personaMath, valid: base && base.valid,
    });
    /** 黑话业务函数（本地引擎：readSlang / readCandidates / approveSlang） */
    const slangDomain = base ? { readSlang, readCandidates, approveSlang, removeSlangWord } : null;
    const slangTools = [makeReadSlangTool({ ...base.deps, logger: ctx.logger })];
    /** 基础层 deps（{paths, registry, config}），slang 函数都要它 */
    const deps = base && base.deps ? base.deps : null;

    /** 基础层没接上时的统一文案。 */
    const NO_BASE = '基础层没接上（ctx.base 缺失），黑话本不可用。';

    /**
     * 判定是不是主人（黑话确认只给主人，按基础层主人名单）。
     *
     * @param {string} senderId
     * @returns {{allowed:boolean, reason?:string, isOwner:boolean}}
     */
    function checkOwner(senderId) {
      if (!senderId) return { allowed: false, reason: '认不出你是谁（拿不到 openid）', isOwner: false };
      // 统一走基础层管理门禁（规则 gates.owner 可调；默认仅主人）
      const isOwner = !!(typeof ctx.canManage === 'function' && ctx.canManage(String(senderId)));
      if (isOwner) return { allowed: true, isOwner: true };
      return { allowed: false, reason: '这个操作只有主人能做（黑话确认是人的动作）。', isOwner: false };
    }

    /**
     * 渲染黑话本给聊天看。
     *
     * @param {string} groupId
     * @param {boolean} canAdd 发起人是不是主人（决定要不要提示怎么加）
     * @returns {string}
     */
    function renderChat(groupId, canAdd) {
      if (!base || !slangDomain || !deps) return '黑话本读取失败：' + NO_BASE;
      try {
        const r = slangDomain.readSlang(deps, groupId);
        const cand = slangDomain.readCandidates(deps, groupId);
        const candTail = cand.count > 0 ? '\n（另有 ' + cand.count + ' 个候选待确认）' : '';
        if (!r.found) {
          const hint = canAdd ? '\n主人可以：/黑话加 <词> <释义>' : '';
          return '这个群还没有确认过的黑话。' + hint + candTail;
        }
        const lines = r.words.map((w) => '· ' + w.word + (w.definition ? ' = ' + w.definition : ''));
        let body = lines.join('\n');
        if (body.length > REPLY_MAX_CHARS) {
          body = body.slice(0, REPLY_MAX_CHARS) + '\n…（共 ' + r.words.length + ' 个，只显示了前面一部分）';
        }
        return '群内黑话（' + r.words.length + ' 个）：\n' + body + candTail;
      } catch (e) {
        return '黑话本读取失败：' + errText(e, base);
      }
    }

    /* ── 命令：/黑话删 <词>（仅主人） ── */
    ctx.command({
      name: ['黑话删', 'slang-del'],
      ownerOnly: true,
      description: '从本群黑话本删除一个词（仅主人）：/黑话删 <词>',
      usage: '/黑话删 <词>',
      run: async (p) => {
        const { groupId, senderId } = readCommandContext(p);
        if (!groupId) return '黑话本只能在群里删。';
        const perm = checkOwner(senderId);
        if (!perm.allowed) return perm.reason;
        const body = commandBody(p, ['黑话删', 'slang-del']);
        const word = String(body || '').trim().split(/\s+/)[0] || '';
        if (!word) return '用法：/黑话删 <词>';
        if (!base || !slangDomain || !deps) return '黑话本写入失败：' + NO_BASE;
        try {
          const r = slangDomain.removeSlangWord(deps, groupId, word);
          if (!r.ok) return '删除黑话失败：' + (r.error || '未知原因');
          return '已从本群黑话本删除：' + r.word + '（剩余 ' + r.total + ' 个）';
        } catch (e) {
          return '删除黑话失败：' + errText(e, base);
        }
      },
    });

    /* ── 命令：/黑话 ── */
    ctx.command({
      name: ['黑话', 'slang'],
      description: '列出本群已确认的黑话与释义',
      usage: '/黑话',
      run: async (p) => {
        const { groupId, senderId } = readCommandContext(p);
        if (!groupId) return '黑话本只能在群里看。';
        const perm = checkOwner(senderId);
        return renderChat(groupId, perm.isOwner);
      },
    });

    /* ── 命令：/黑话加 <词> <释义>（仅主人） ── */
    ctx.command({
      name: ['黑话加', 'slang-add'],
      ownerOnly: true,
      description: '往本群黑话本加一个词（仅主人）：/黑话加 <词> <释义>',
      usage: '/黑话加 <词> <释义>',
      run: async (p) => {
        const { groupId, senderId } = readCommandContext(p);
        if (!groupId) return '黑话本只能在群里加。';

        // 先判权限，再解析参数：没权限的人拿不到「参数不对」这种探测反馈
        const perm = checkOwner(senderId);
        if (!perm.allowed) return perm.reason;

        const body = commandBody(p, ['黑话加', 'slang-add']);
        if (!body) return '用法：/黑话加 <词> <释义>';
        const m = body.match(/^(\S+)\s+([\s\S]+)$/);
        if (!m) return '用法：/黑话加 <词> <释义>（词和释义之间要有空格）';

        const word = m[1].trim();
        const definition = m[2].trim();
        if (!word) return '词不能为空。';
        if (word.length > MAX_WORD_CHARS) return '词太长了（最多 ' + MAX_WORD_CHARS + ' 个字符）。';
        if (!definition) return '释义不能为空。';

        if (!base || !slangDomain || !deps) return '黑话本写入失败：' + NO_BASE;
        try {
          const r = slangDomain.approveSlang(deps, groupId, word, definition);
          if (!r.ok) return '加入黑话失败：' + (r.error || '未知原因');
          return '已加入黑话：' + r.word + ' = ' + definition + '（本群共 ' + r.total + ' 个）';
        } catch (e) {
          return '加入黑话失败：' + errText(e, base);
        }
      },
    });

    /* ── 工具：让模型读黑话本 ── */
    ctx.tool({
      name: 'read_group_slang',
      description: '读取某个群的群内黑话本：已确认的词（word / definition / usage / source）、可直接注入的单行文本、待确认候选数。只读。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填用当前会话所在的群' },
        },
      },
      run: async (args, callCtx) => {
        // 跨群隔离：不填 group_id 时用当前会话所在群（模型不持有群号）
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const groupId = String((args && (args.group_id ?? args.groupId)) ?? '').trim() || fromCaller;
        if (!groupId) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里，请显式给出群 openid）' };
        if (!base || !slangDomain || !deps) return { ok: false, error: NO_BASE };
        try {
          const r = slangDomain.readSlang(deps, groupId);
          const cand = slangDomain.readCandidates(deps, groupId);
          return {
            ok: true,
            found: r.found,
            groupId,
            total: r.words.length,
            items: r.words.map((w) => ({
              word: w.word,
              definition: w.definition || '',
              usage: w.usage || '',
              source: w.source || '',
            })),
            inline: r.inline,
            candidates: cand.count,
            ...(r.note ? { note: r.note } : {}),
          };
        } catch (e) {
          return { ok: false, error: errText(e, base) };
        }
      },
    });

    /* ── 迁移工具：read_slang（旧工具名保持不变） ── */
    for (const t of slangTools) ctx.tool(t);

    /* ── 提示段：告诉模型有黑话本这回事 ── */
    ctx.prompt({
      name: 'mem-slang:hint',
      text: '群里有「群内黑话本」：/黑话 列出已确认的黑话与释义，只有主人能用 /黑话加 <词> <释义> 添加。'
        + '判断群友在说什么黑话时用 read_group_slang 工具真读；候选未经确认，不要当事实。',
    });
  },
};
