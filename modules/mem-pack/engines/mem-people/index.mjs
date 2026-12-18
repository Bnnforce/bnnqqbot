/**
 * mem-people — 群友小传（模块）
 *
 * 把基础层已有的「群友小传」能力暴露成聊天命令与模型工具：
 *
 *   /小传 [@某人 或 名字]   看某人的小传；不带参数看自己的
 *   read_people_memo        工具：按 user_id 或 name 读小传
 *
 * 数据归属：**全部走基础层**：
 *   · 读：ctx.base.kinds.people.readPeople（content/people/<uid>.md）
 *   · 清洗：本模块 lib/people.mjs 的 stripDatedItems（兼容旧格式的「- 2026-12-01：…」条目）
 *   · 名字反查：ctx.base.kinds.members 的群成员台账（小传文件名只有 openid，没有名字）
 *
 * 为什么不 import lib：模块装在 {workspace}/Bot/modules/<id>/，
 * 相对路径 ../../lib 会解析到 Bot/lib（不存在）。所有能力一律从 ctx.base 取。
 *
 * 本模块只读，不写小传；写入仍走基础层 write_people_memo 工具（仅主人）。
 *
 * @module mem-people
 */
import { setCaps, readPeople, writePeople } from './lib/caps.mjs';
import { appendProfile, summarizeFromHistory, stripDatedItems } from './lib/people.mjs';
import { makeReadPeopleTool } from './lib/read-people.mjs';
import { makeWritePeopleMemoTool } from './lib/write-people-memo.mjs';

/** 命令回复正文上限（小传本身有长度上限，这里再加一道保险） */
const REPLY_MAX_CHARS = 1500;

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
 * @param {object} p
 * @param {string[]} names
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
      if (rest === '' || /^[\s:：]/.test(rest)) return rest.trim();
    }
  }
  return body.trim();
}

/**
 * 去掉正文里残留的 @ 标记（官方清洗后一般没有，兼容未清洗的 ctx）。
 *
 * @param {string} text
 * @returns {string}
 */
function stripMentionMarkers(text) {
  return String(text || '')
    .replace(/<@!?[A-Za-z0-9_-]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 从命令上下文里取被 @ 的人。
 *
 * 两条来源：
 *   · 正文里的 <@openid> 标记（未清洗的 ctx）
 *   · 官方归一化的 message.mentions（清洗后的正文只剩这个）
 *
 * @param {object} p
 * @param {string} senderId
 * @returns {string[]}
 */
function mentionedUserIds(p, senderId) {
  const msg = (p && p.message) || {};
  const out = [];
  const text = String((p && p.text) ?? msg.content ?? '');
  const re = /<@!?([A-Za-z0-9_-]+)>/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1]);
  for (const item of Array.isArray(msg.mentions) ? msg.mentions : []) {
    if (!item || item.is_you === true || item.bot === true) continue;
    const id = String(item.user_openid ?? item.member_openid ?? item.id ?? '').trim();
    if (id) out.push(id);
  }
  return [...new Set(out)].filter((id) => id && id !== senderId);
}

/** 错误对象 → 可读文案。 */
function errText(e) {
  return ctx?.base?.friendlyError ? ctx.base.friendlyError(e) : (e instanceof Error ? e.message : String(e));
}

export default {
  id: 'mem-people',
  name: '群友小传',
  version: '1.0.0',

  /**
   * 注册入口。
   *
   * @param {object} ctx 模块上下文
   */
  register(ctx) {
    /** 基础层（数据 / 权限都在这里） */
    const base = ctx.base;
    /** 小传数据接口（基础层 kinds.people） */
    const peopleKinds = base && base.kinds ? base.kinds.people : null;
    // 阶段 5：小传引擎与读写工具从基础层迁入模块
    setCaps({
      kinds: base && base.kinds, personaMath: base && base.personaMath, callText: (p) => ctx.llm.generate(p),
      valid: base && base.valid, dataPolicy: base && base.dataPolicy, actor: base && base.actor,
      registry: base && base.registry,
      engine: { appendProfile, summarizeFromHistory, stripDatedItems },
    });
    /** 小传业务函数（本地引擎：stripDatedItems 等；写工具已迁入模块） */
    const peopleDomain = base ? { stripDatedItems } : null;
    const peopleTools = base ? [
      makeReadPeopleTool({ ...base.deps, logger: ctx.logger }),
      makeWritePeopleMemoTool({ ...base.deps, logger: ctx.logger }),
    ] : [];
    /** 成员台账（基础层 kinds.members）：名字 → openid 反查 */
    const memberKinds = base && base.kinds ? base.kinds.members : null;
    /** 基础层 deps（{paths, registry, config}），kinds 读写都要它 */
    const deps = base && base.deps ? base.deps : null;

    /** 基础层没接上时的统一文案。 */
    const NO_BASE = '基础层没接上（ctx.base 缺失），小传功能不可用。';

    /**
     * 某群成员台账里的「openid → 名字」表。
     *
     * @param {string} groupId
     * @returns {Array<{openid:string, name:string}>}
     */
    function namesInGroup(groupId) {
      if (!memberKinds || !deps) return [];
      try {
        const { members } = memberKinds.readMembers(deps, groupId);
        return Object.entries(members || {})
          .map(([openid, m]) => ({ openid: String(openid), name: String((m && m.name) || '').trim() }))
          .filter((x) => x.openid && x.name);
      } catch {
        return [];
      }
    }

    /**
     * 名字 → openid（精确 → 忽略大小写 → 唯一包含匹配）。
     *
     * 给了 groupId 只查这个群；没给就查所有已知群的台账。
     *
     * @param {string} name
     * @param {string} [groupId]
     * @returns {{userId?:string, name?:string, ambiguous?:Array<{openid:string, name:string}>, error?:string}}
     */
    function resolveByName(name, groupId) {
      const q = String(name || '').trim();
      if (!q) return { error: '名字是空的。' };
      if (!memberKinds || !deps) return { error: NO_BASE };

      let groups = [];
      try {
        groups = groupId ? [groupId] : memberKinds.listKnownGroups(deps);
      } catch {
        groups = groupId ? [groupId] : [];
      }
      const pool = [];
      const seen = new Set();
      for (const gid of groups) {
        for (const m of namesInGroup(gid)) {
          const key = m.openid + '|' + m.name;
          if (seen.has(key)) continue;
          seen.add(key);
          pool.push(m);
        }
      }

      const rounds = [
        (m) => m.name === q,
        (m) => m.name.toLowerCase() === q.toLowerCase(),
        (m) => m.name.includes(q) || q.includes(m.name),
      ];
      for (const hit of rounds) {
        const matched = pool.filter(hit);
        if (matched.length === 1) return { userId: matched[0].openid, name: matched[0].name };
        if (matched.length > 1) return { ambiguous: matched };
      }
      return { error: '没找到叫「' + q + '」的群友（群成员台账里没有记录）。' };
    }

    /**
     * 读一份小传（兼容旧格式，剥掉日期前缀）。
     *
     * @param {string} userId
     * @returns {{found:boolean, userId:string, text:string, truncated?:boolean}}
     */
    function loadProfile(userId) {
      const r = peopleKinds.readPeople(deps, userId);
      if (!r.found) return { found: false, userId: r.userId, text: '' };
      const text = peopleDomain.stripDatedItems(r.text).trim();
      return {
        found: Boolean(text),
        userId: r.userId,
        text,
        ...(r.truncated ? { truncated: true } : {}),
      };
    }

    /** 显示名：优先台账里的名字，其次 openid 后 6 位。 */
    function displayNameOf(groupId, userId, fallback) {
      if (groupId && memberKinds && deps) {
        for (const m of namesInGroup(groupId)) {
          if (m.openid === userId && m.name) return m.name;
        }
      }
      if (fallback) return fallback;
      return '…' + String(userId || '').slice(-6);
    }

    /* ── 命令：/小传 [@某人 或 名字] ── */
    ctx.command({
      name: ['小传', 'people'],
      description: '看群友小传：/小传 @某人 或 /小传 名字；不带参数看自己的',
      usage: '/小传 [@某人 或 名字]',
      run: async (p) => {
        const { groupId, senderId, senderName } = readCommandContext(p);
        if (!base || !peopleKinds || !peopleDomain || !deps) return '小传读取失败：' + NO_BASE;

        // ① @ 优先（正文标记或 SDK 的 mentions）
        const ids = mentionedUserIds(p, senderId);
        let userId = '';
        let label = '';
        if (ids.length) {
          userId = ids[0];
          label = displayNameOf(groupId, userId);
        } else {
          // ② 名字：从群成员台账反查 openid
          const rest = stripMentionMarkers(commandBody(p, ['小传', 'people']));
          if (rest) {
            const hit = resolveByName(rest, groupId);
            if (hit.ambiguous) {
              const list = hit.ambiguous
                .map((m) => '· ' + m.name + '（' + String(m.openid).slice(-6) + '）')
                .join('\n');
              return '匹配到多位群友，请用 @ 指定：\n' + list;
            }
            if (hit.error) return hit.error;
            userId = hit.userId;
            label = hit.name;
          } else {
            // ③ 不带参数：看自己的
            userId = senderId;
            label = senderName;
            if (!userId) return '用法：/小传 [@某人 或 名字]';
          }
        }
        if (!userId) return '拿不到这个人的身份。';

        let prof;
        try {
          prof = loadProfile(userId);
        } catch (e) {
          return '小传读取失败：' + errText(e);
        }
        if (!prof.found) {
          const who = label || displayNameOf(groupId, userId);
          const owners = ((base && base.policy && base.policy.owners) || []).map(String);
          const hint = owners.includes(senderId) ? '\n主人可用 write_people_memo 工具补写。' : '';
          return '还没有「' + who + '」的小传。' + hint;
        }

        const who = label || displayNameOf(groupId, userId);
        let text = prof.text;
        let tail = '';
        if (text.length > REPLY_MAX_CHARS) {
          text = text.slice(0, REPLY_MAX_CHARS);
          tail = '\n…（小传太长，已截断）';
        }
        return '「' + who + '」的小传：\n' + text + tail;
      },
    });

    /* ── 工具：让模型按 user_id / name 读小传 ── */
    ctx.tool({
      name: 'read_people_memo',
      description: '读取某位群友的小传（我们是怎么看这个人的）。参数给 user_id，或给 name + group_id 按名字反查。只读。',
      parameters: {
        type: 'object',
        properties: {
          user_id: { type: 'string', description: '群友 openid（与 name 二选一）' },
          name: { type: 'string', description: '群友名字（需要 group_id 才能反查 openid）' },
          group_id: { type: 'string', description: '群 openid；按名字查时必填' },
        },
        required: [],
      },
      run: async (args) => {
        if (!base || !peopleKinds || !peopleDomain || !deps) return { ok: false, error: NO_BASE };

        const userIdArg = String((args && (args.user_id ?? args.userId)) ?? '').trim();
        const name = String((args && args.name) ?? '').trim();
        const groupId = String((args && (args.group_id ?? args.groupId)) ?? '').trim();

        let userId = userIdArg;
        let resolvedName = '';
        if (!userId && name) {
          if (!groupId) {
            return { ok: false, error: '按名字查需要 group_id：小传文件名只有 openid，名字要从群成员台账反查' };
          }
          const hit = resolveByName(name, groupId);
          if (hit.ambiguous) {
            return {
              ok: false,
              error: '匹配到多位群友，请改用 user_id',
              candidates: hit.ambiguous.map((m) => ({ userId: m.openid, name: m.name })),
            };
          }
          if (hit.error) return { ok: false, error: hit.error };
          userId = hit.userId;
          resolvedName = hit.name;
        }
        if (!userId) return { ok: false, error: '需要 user_id 或 name 之一' };

        let prof;
        try {
          prof = loadProfile(userId);
        } catch (e) {
          return { ok: false, error: errText(e) };
        }
        return {
          ok: true,
          found: prof.found,
          userId,
          ...(resolvedName ? { name: resolvedName } : {}),
          text: prof.text,
          ...(prof.truncated ? { truncated: true } : {}),
          ...(prof.found ? {} : { note: '这个人还没有小传' }),
        };
      },
    });

    /* ── 迁移工具：read_people / write_people_memo（旧工具名保持不变） ── */
    for (const t of peopleTools) ctx.tool(t);

    /* ── 提示段：告诉模型有小传这回事 ── */
    ctx.prompt({
      name: 'mem-people:hint',
      text: '群里有「群友小传」：/小传 [@某人 或 名字] 查看；需要了解某个人时用 read_people_memo 工具真读，'
        + '不要凭空编造人物特征。',
    });
  },
};
