/**
 * mem-memory — 群记忆（模块）
 *
 * 把基础层已有的「群记忆」能力暴露成聊天命令与模型工具：
 *
 *   /记住 <内容>       往本群综合卡追加一条记忆
 *   /记忆 [关键词]     读本群记忆；带关键词只显示命中的行
 *   read_group_memory  工具：让模型按关键词读群记忆
 *
 * 数据归属：**全部走基础层**（注册表 kind = memory，落 content/memory），
 * 模块自己不落盘：
 *   · 写：ctx.base.kinds.memory.appendMemory —— 只追加、带日期、持锁
 *   · 读：ctx.base.kinds.memory.readMemory
 *
 * 为什么不 import lib：模块装在 {workspace}/Bot/modules/<id>/，
 * 相对路径 ../../lib 会解析到 Bot/lib（不存在）。所有能力一律从 ctx.base 取。
 *
 * 权限：不写死主人名单，按基础层判定（主人名单 + 数据层 writable）。
 *   群记忆声明为 owner_or_self：主人可写；群友只能「添加自己的」一条观察，
 *   这正好是「群友也能 /记住，但动不了整体结构」。
 *
 * @module mem-memory
 */
import { setCaps, readMemory, appendMemory } from './lib/caps.mjs';
import { makeReadMemoryTool } from './lib/read-memory.mjs';
import { makeWriteMemoryTool } from './lib/write-memory.mjs';

/** 读记忆时最多取多少字（基础层上限 6000） */
const READ_MAX_CHARS = 6000;
/** 回复正文上限，超出截断（避免一条消息刷屏） */
const REPLY_MAX_CHARS = 1200;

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
 * 官方 SDK 会在 ctx.command.raw 里给参数部分；扁平 ctx 里 text 可能带
 * 完整一行（"/记住 xxx"），这里统一剥掉开头的命令名，避免把命令名当内容。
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
  for (const n of names) {
    if (body === n) return '';
    if (body.startsWith(n)) {
      const rest = body.slice(n.length);
      // 命令名后面必须跟空白或冒号，避免把「记住这件事」之类的正文前缀误当命令名
      if (rest === '' || /^[\s:：]/.test(rest)) return rest.trim();
    }
  }
  return body.trim();
}

/**
 * 记忆正文 → 有效行。
 * 去掉 markdown 标题，把「- 条目」显示成「· 条目」（更好读，也更像聊天）。
 *
 * @param {string} text
 * @returns {string[]}
 */
function memoryLines(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => l.replace(/^-\s*/, '· '));
}

/** 错误对象 → 可读文案。 */
function errText(e) {
  return ctx?.base?.friendlyError ? ctx.base.friendlyError(e) : (e instanceof Error ? e.message : String(e));
}

export default {
  id: 'mem-memory',
  name: '群记忆',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块上下文
   */
  register(ctx) {
    /** 基础层（数据 / 权限都在这里） */
    const base = ctx.base;
    // 阶段 5：群记忆读写工具从基础层迁入模块，能力由 ctx.base 注入
    setCaps({
      kinds: base && base.kinds, valid: base && base.valid, dataPolicy: base && base.dataPolicy,
      actor: base && base.actor, registry: base && base.registry,
    });
    const toolDeps = { ...base.deps, logger: ctx.logger };
    const memoryTools = [makeReadMemoryTool(toolDeps), makeWriteMemoryTool(toolDeps)];
    /** 群记忆数据接口：统一知识记忆库优先（2026-12 合并），旧 kinds.memory 兜底 */
    const memoryKinds = base && base.kinds ? (base.kinds.knowledge || base.kinds.memory) : null;
    /** 基础层 deps（{paths, registry, config}），kinds 读写都要它 */
    const deps = base && base.deps ? base.deps : null;

    /** 基础层没接上时的统一文案。 */
    const NO_BASE = '基础层没接上（ctx.base 缺失），群记忆功能不可用。';

    /**
     * 判定发起人能不能往群记忆里加一条（规则来自基础层，不写死名单）。
     *
     *   1) 主人（base.policy.owners）直接可写；
     *   2) 其他人走数据层 canWrite（action=add，ownerId=自己）——
     *      memory 声明为 owner_or_self，等价于「群友只能添加自己的」；
     *   3) 认不出身份 / 数据层缺失 → 拒绝（fail-closed）。
     *
     * @param {string} senderId
     * @returns {{allowed:boolean, reason?:string}}
     */
    function checkWrite(senderId) {
      if (!senderId) return { allowed: false, reason: '认不出你是谁（拿不到 openid）' };
      const owners = ((base && base.policy && base.policy.owners) || []).map(String);
      if (owners.includes(senderId)) return { allowed: true };
      if (!deps) return { allowed: false, reason: '基础层没接上（ctx.base 缺失）' };
      if (base.dataPolicy && base.registry) {
        const entry = base.registry.getEntry(deps.registry, 'kinds', 'memory') || { writable: 'none' };
        const verdict = base.dataPolicy.canWrite({
          entry,
          requestedBy: senderId,
          ownerId: senderId,
          ownerIds: owners,
          action: 'add',
        });
        return verdict.allowed
          ? { allowed: true }
          : { allowed: false, reason: base.dataPolicy.denyMessage(verdict) };
      }
      return { allowed: false, reason: '权限判定不可用，暂时只允许主人写入' };
    }

    /**
     * 读群记忆并按关键词过滤（命令与工具共用）。
     *
     * @param {string} groupId
     * @param {string} [keyword]
     * @returns {{read:object, lines:string[], keyword:string}}
     */
    function pickMemoryLines(groupId, keyword) {
      const read = memoryKinds.readMemory(deps, groupId, READ_MAX_CHARS);
      const all = memoryLines(read.text);
      const k = String(keyword || '').trim();
      const lines = k ? all.filter((l) => l.toLowerCase().includes(k.toLowerCase())) : all;
      return { read, lines, keyword: k };
    }

    /**
     * 渲染群记忆给聊天看。
     *
     * @param {string} groupId
     * @param {string} [keyword]
     * @returns {string}
     */
    function renderChat(groupId, keyword) {
      if (!base || !memoryKinds || !deps) return '群记忆读取失败：' + NO_BASE;
      let picked;
      try {
        picked = pickMemoryLines(groupId, keyword);
      } catch (e) {
        return '群记忆读取失败：' + errText(e);
      }
      const { read, lines, keyword: k } = picked;
      if (!read.found) return '这个群还没有群记忆。用 /记住 <内容> 加一条。';
      if (!lines.length) return '群记忆里没有含「' + k + '」的内容。';
      let body = lines.join('\n');
      if (body.length > REPLY_MAX_CHARS) {
        body = '…（更早的已省略）\n' + body.slice(-REPLY_MAX_CHARS);
      }
      const head = k ? '群记忆（含「' + k + '」）' : '群记忆';
      const tail = read.peopleCount > 0
        ? '\n（另有 ' + read.peopleCount + ' 位成员的小传，用 /小传 查）'
        : '';
      return head + '：\n' + body + tail;
    }

    /* ── 命令：/记住 <内容> ── */
    ctx.command({
      name: ['记住', 'remember'],
      description: '把一条信息记进本群记忆（主人与群友都能记）',
      usage: '/记住 <内容>',
      run: async (p) => {
        const { groupId, senderId } = readCommandContext(p);
        if (!groupId) return '群记忆只能在群里用。';
        const body = commandBody(p, ['记住', 'remember']);
        if (!body) return '用法：/记住 <内容>（一句话，最多 500 字）';

        const perm = checkWrite(senderId);
        if (!perm.allowed) return '记忆写入被拒绝：' + perm.reason;
        if (!base || !memoryKinds || !deps) return '记忆写入失败：' + NO_BASE;

        const line = memoryKinds.toMemoryLine(body);
        if (!line) return '这条记忆是空的。';

        let r;
        try {
          r = await memoryKinds.appendMemory(deps, groupId, line);
        } catch (e) {
          return '记忆写入失败：' + errText(e);
        }
        if (!r || r.ok !== true) return '记忆写入失败：' + ((r && r.error) || '未知原因');
        return '已记入群记忆：' + line;
      },
    });

    /* ── 命令：/记忆 [关键词] ── */
    ctx.command({
      name: ['记忆', 'memory'],
      description: '看本群记忆，可带关键词过滤',
      usage: '/记忆 [关键词]',
      run: async (p) => {
        const { groupId } = readCommandContext(p);
        if (!groupId) return '群记忆只能在群里看。';
        const keyword = commandBody(p, ['记忆', 'memory']);
        return renderChat(groupId, keyword);
      },
    });

    /* ── 工具：让模型按关键词读群记忆 ── */
    ctx.tool({
      name: 'read_group_memory',
      description: '读取某个群的群记忆（群综合卡）。可带 keyword 只看命中的记忆行。只读，不写。group_id 不填则用当前会话所在的群。',
      parameters: {
        type: 'object',
        properties: {
          group_id: { type: 'string', description: '群 openid；不填则用当前会话所在的群' },
          keyword: { type: 'string', description: '只看含这个词的记忆行，可省略' },
        },
      },
      run: async (args, callCtx) => {
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const groupId = String((args && (args.group_id ?? args.groupId)) ?? '').trim() || fromCaller;
        const keyword = String((args && args.keyword) ?? '').trim();
        if (!groupId) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里，请显式给出群 openid）' };
        if (!base || !memoryKinds || !deps) return { ok: false, error: NO_BASE };
        try {
          const picked = pickMemoryLines(groupId, keyword);
          return {
            ok: true,
            found: picked.read.found,
            groupId,
            keyword: picked.keyword,
            count: picked.lines.length,
            text: picked.lines.join('\n'),
            peopleCount: picked.read.peopleCount,
            ...(picked.read.truncated ? { truncated: true } : {}),
            ...(picked.read.note ? { note: picked.read.note } : {}),
          };
        } catch (e) {
          return { ok: false, error: errText(e) };
        }
      },
    });

    /* ── 迁移工具：read_memory / write_memory（旧工具名保持不变） ── */
    for (const t of memoryTools) ctx.tool(t);

    /* ── 提示段：告诉模型有群记忆这回事 ── */
    ctx.prompt({
      name: 'mem-memory:hint',
      text: '群里有「群记忆」：成员发 /记住 <内容> 可往本群记忆加一条，/记忆 [关键词] 查看。'
        + '需要引用群记忆时用 read_group_memory 工具真读，不要凭空编造。',
    });
  },
};
