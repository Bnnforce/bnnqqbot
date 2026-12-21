/**
 * mem-relation — 群内关系档案
 *
 * 数据来自基础层管道自动累积的互动表（`relations/interactions/<gid>.json`）：
 * 每对成员一条记录，含 closeness（亲近度 0~1）、interactions（互动次数）、
 * sync（同步度）、tension（张力）。
 *
 * 命令：
 *   /关系 [@某人]   看自己与某人的关系
 *   /关系榜        本群最亲近的几对
 */

import { recomputeDims } from './dims.mjs';
import { setCaps, readInteractions } from './lib/caps.mjs';
import { makeReadRelationTool } from './lib/read-relation.mjs';

/** 亲密度分档（纯展示用） */
const TIERS = [
  { min: 0.7, label: '很亲近' },
  { min: 0.45, label: '挺熟' },
  { min: 0.2, label: '有过交流' },
  { min: 0, label: '基本没互动' },
];

function tierOf(closeness) {
  const v = Number(closeness) || 0;
  for (const t of TIERS) if (v >= t.min) return t.label;
  return '基本没互动';
}

function pct(v) {
  return Math.round((Number(v) || 0) * 100) + '%';
}

export default {
  id: 'mem-relation',
  name: '群内关系',
  version: '1.0.0',

  register(ctx) {
    const R = ctx.base.kinds.relations;
    // 阶段 5：关系读取工具从基础层迁入模块；模块自己也负责互动累计
    setCaps({ kinds: ctx.base.kinds, valid: ctx.base.valid });
    const relationTools = [makeReadRelationTool({ ...ctx.base.deps, logger: ctx.logger })];

    /**
     * 入站互动累计（原基础层 _relationAcc）：只攒内存，relation-dims 定时落盘。
     * 模块自己维护累计表，基础层不再内嵌关系业务。
     */
    const acc = new Map();
    const lastSpeaker = new Map();
    function onInbound(payload) {
      try {
        const groupId = String(payload?.groupId ?? payload?.peerId ?? '');
        const sender = String(payload?.senderId ?? '');
        if (!groupId || !sender || payload?.fromBot === true) return;
        const ts = Number(payload?.ts) || Date.now();
        const prev = lastSpeaker.get(groupId);
        lastSpeaker.set(groupId, sender);
        if (!prev || prev === sender) return;
        const [a, b] = prev < sender ? [prev, sender] : [sender, prev];
        const key = a + '|' + b;
        const cur = acc.get(groupId)?.get(key) || { n: 0, alt: 0, lastAt: 0 };
        cur.n += 1; cur.alt += 1; cur.lastAt = ts;
        if (!acc.has(groupId)) acc.set(groupId, new Map());
        acc.get(groupId).set(key, cur);
      } catch (e) {
        ctx.logger?.warn?.('[互动] 累计失败：' + (e instanceof Error ? e.message : String(e)));
      }
    }
    const offMsg = ctx.on('message', onInbound);
    const M = ctx.base.kinds.members;

    /**
     * 成员台账转 [{openid, name}]。
     *
     * 台账形状是 `{version, gid, members: {uid: {name, ...}}}` ——
     * 直接 Object.values 会拿到 version/gid 而不是成员（踩过）。
     */
    const rosterOf = (groupId) => {
      try {
        const ledger = M.readMembers(ctx.base.deps, groupId);
        const table = ledger && ledger.members && typeof ledger.members === 'object' ? ledger.members : {};
        return Object.entries(table).map(([openid, v]) => ({
          openid,
          name: String(v && v.name ? v.name : ''),
        }));
      } catch {
        return [];
      }
    };

    /** 从成员台账反查昵称 */
    const nameOf = (groupId, uid) => {
      const hit = rosterOf(groupId).find((x) => x.openid === String(uid));
      return hit ? hit.name : '';
    };

    /** 从 @mention 或纯文本里取目标 uid */
    const targetOf = (c) => {
      // 官方 SDK ctx：mentions 里有被 @ 的人
      const mentions = c?.message?.mentions;
      if (Array.isArray(mentions) && mentions.length > 0) {
        const first = mentions.find((m) => m && m.is_you !== true) ?? mentions[0];
        const id = String(first?.member_openid ?? first?.id ?? '');
        if (id) return id;
      }
      // 扁平 ctx：文本里可能是名字
      const text = String(c?.text ?? '').replace(/^\/关系\s*/, '').replace(/^@\S+\s*/, '').trim();
      if (!text || !c?.groupId) return '';
      const hit = rosterOf(c.groupId).find((x) => x.name === text);
      return hit ? hit.openid : '';
    };

    ctx.command({
      name: ['关系', 'relation'],
      description: '看你和某人的关系；不指定人就看本群最亲近的几对',
      async run(c) {
        const groupId = String(c?.groupId ?? '');
        if (!groupId) return '关系只能在群里看。';
        const selfId = String(c?.senderId ?? '');
        const targetId = targetOf(c);

        // 不带人 → 排行榜
        if (!targetId) {
          const rows = R.relationsOf(ctx.base.deps, groupId, selfId, 5);
          if (!rows || rows.length === 0) return '这个群还没有关系记录，多聊几句就有了。';
          const lines = rows.map((x) => {
            const uid = String(x.peer ?? '');
            const name = nameOf(groupId, uid) || uid.slice(0, 8);
            return '· ' + name + '：' + tierOf(x.closeness) + '（' + pct(x.closeness) + '，' + (x.interactions ?? 0) + ' 次）';
          });
          return '你在本群最亲近的：\n' + lines.join('\n');
        }

        // 带人 → 和这个人的关系
        const rows = R.relationsOf(ctx.base.deps, groupId, selfId, 200);
        const hit = (rows ?? []).find((x) => String(x.peer ?? '') === targetId);
        const name = nameOf(groupId, targetId) || targetId.slice(0, 8);
        if (!hit) return '你和「' + name + '」还没有互动记录。';
        const parts = [tierOf(hit.closeness) + '（' + pct(hit.closeness) + '）'];
        parts.push('聊过 ' + (hit.interactions ?? 0) + ' 次');
        if (Number(hit.tension) > 0) parts.push('有点张力');
        return '你和「' + name + '」：' + parts.join('，') + '。';
      },
    });

    ctx.command({
      name: ['关系榜'],
      description: '本群最亲近的几对',
      async run(c) {
        const groupId = String(c?.groupId ?? '');
        if (!groupId) return '关系榜只能在群里看。';
        const table = R.readInteractions(ctx.base.deps, groupId);
        const items = Object.entries(table ?? {})
          .map(([key, v]) => {
            const [a, b] = String(key).split('|');
            return { a, b, closeness: Number(v?.closeness) || 0, interactions: Number(v?.interactions) || 0 };
          })
          .filter((x) => x.a && x.b)
          .sort((x, y) => y.closeness - x.closeness)
          .slice(0, 5);
        if (items.length === 0) return '本群还没有关系记录。';
        const lines = items.map((x, i) => {
          const na = nameOf(groupId, x.a) || x.a.slice(0, 6);
          const nb = nameOf(groupId, x.b) || x.b.slice(0, 6);
          return (i + 1) + '. ' + na + ' × ' + nb + '：' + tierOf(x.closeness) + '（' + x.interactions + ' 次）';
        });
        return '本群最亲近的：\n' + lines.join('\n');
      },
    });

    ctx.tool({
      name: 'read_group_relation',
      description: '读取群内某人的关系档案（亲密度、互动次数、张力），或列出本群最亲近的几对。',
      parameters: {
        group_id: { type: 'string', description: '群 OpenID；不填用当前会话所在的群' },
        user_id: { type: 'string', description: '要查的人的 OpenID；不填则返回本群最亲近的几对' },
      },
      async run({ group_id, user_id }, callCtx) {
        // 跨群隔离：不填 group_id 时用当前会话所在群（模型不持有群号）
        const fromCaller = String(callCtx?.caller?.scope === 'group' ? (callCtx.caller.targetId ?? '') : '').trim();
        const groupId = String(group_id ?? '').trim() || fromCaller;
        if (!groupId) return { ok: false, error: '缺少 group_id（当前不在群聊上下文里，请显式给出群 openid）' };
        if (user_id) {
          const rows = R.relationsOf(ctx.base.deps, groupId, String(user_id), 5);
          return { ok: true, user_id: String(user_id), items: rows ?? [] };
        }
        const table = R.readInteractions(ctx.base.deps, groupId);
        const items = Object.entries(table ?? {})
          .map(([key, v]) => ({ pair: key, closeness: Number(v?.closeness) || 0, interactions: Number(v?.interactions) || 0 }))
          .sort((a, b) => b.closeness - a.closeness)
          .slice(0, 10);
        return { ok: true, group_id: groupId, items };
      },
    });

    /* ── 定时任务：关系三维补算 ──
     *
     * 为什么不在入站算：入站是热路径，每条消息都跑一遍。三维要遍历全表，
     * 放进去会拖慢每条消息（旧插件实测过）。
     *
     * 节律 15 分钟：够快（用户感知不到延迟），又不至于频繁写盘。
     */
    ctx.task({
      id: 'relation-dims',
      label: '关系三维补算',
      everyMs: 15 * 60 * 1000,
      async run() {
        const base = ctx.base;
        const R = base && base.kinds && base.kinds.relations;
        if (!R || typeof R.writeInteractions !== 'function') {
          return { detail: '基础层没就绪，跳过' };
        }
        const deps = base.deps;

        // ① 取走内存里攒的互动累计（模块自己维护）
        const drained = (() => {
          const out = new Map();
          for (const [gid, m] of acc) out.set(gid, new Map(m));
          acc.clear();
          return out;
        })();

        // ② 全局情绪（用于算张力）
        let valence = 0.5;
        try {
          const M = base.kinds && base.kinds.mood;
          if (M && typeof M.readMoodAxes === 'function') {
            const axes = M.readMoodAxes(deps);
            if (axes && Number.isFinite(Number(axes.valence))) valence = Number(axes.valence);
          }
        } catch { /* 读不到按中性 */ }

        const groups = (() => {
          try {
            const all = base.listGroups ? base.listGroups() : [];
            return Array.isArray(all) ? all.map(String).filter(Boolean) : [];
          } catch { return []; }
        })();

        let wrote = 0;
        let rows = 0;
        for (const gid of groups) {
          try {
            const table = (typeof R.readInteractions === 'function' ? R.readInteractions(deps, gid) : null) || {};

            // ③ 合并新累计（累加，不覆盖）
            const fresh = drained.get(gid);
            if (fresh) {
              for (const [key, cur] of fresh) {
                const e = table[key] || {};
                table[key] = {
                  ...e,
                  interactions: (Number(e.interactions) || 0) + cur.n,
                  alternations: (Number(e.alternations) || 0) + cur.alt,
                  lastAt: Math.max(Number(e.lastAt) || 0, cur.lastAt),
                };
              }
            }
            if (Object.keys(table).length === 0) continue;

            // ④ 补算三维
            const r = recomputeDims(table, { valence, now: Date.now() });
            const w = await R.writeInteractions(deps, gid, r.table);
            if (w && w.ok) { wrote += 1; rows += Object.keys(r.table).length; }
          } catch { /* 单群失败不影响其它 */ }
        }
        return { detail: '补算 ' + wrote + ' 个群，' + rows + ' 对关系' };
      },
    });

    /* ── 迁移工具：read_relation ── */
    for (const t of relationTools) ctx.tool(t);

    ctx.prompt({
      name: 'mem-relation-hint',
      text: '群里有 /关系 与 /关系榜：数据来自成员之间的互动累积（亲密度 0~100%、互动次数）。',
    });
  },
};
