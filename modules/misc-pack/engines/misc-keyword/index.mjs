/**
 * misc-keyword — 群关键词自动回复
 *
 * 命令：/关键词 [添加 关键词 | 回复 | 删除 关键词 | 清空]（增删仅主人/管理）
 * 事件：订阅 message，非命令消息精确命中本群关键词时自动回一句（同一关键词 15 秒冷却，跳过机器人回声/自身回复）。
 * 数据：关键词落本模块数据（content/modules/misc-keyword/），按群隔离。
 */
import { parseKeywordAdd, parseKeywordDel, normalizeKeyword, normalizeKeywordTable, matchKeywordFast } from './lib/keyword.mjs';

const MAX_KEYWORDS = 100;
const COOLDOWN_MS = 15_000;

export default {
  id: 'misc-keyword',
  name: '关键词回复',
  version: '1.0.0',

  register(ctx) {
    // 热路径（每条群消息）：用内存缓存，避免每次消息都读盘解析 keywords.json；
    // 只有本模块增删/清空后才重新读（写路径走 mutate 会清缓存）。
    let cache = null;
    const load = () => {
      if (cache === null) {
        const raw = ctx.data.json('keywords.json', {});
        const normalized = {};
        if (raw && typeof raw === 'object') {
          for (const [gk, table] of Object.entries(raw)) normalized[gk] = normalizeKeywordTable(table);
        }
        cache = normalized;
      }
      return cache;
    };
    const mutate = async (fn) => {
      const r = await ctx.data.update('keywords.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
      cache = null;
      return r;
    };
    const gkOf = (p) => String(p?.groupId || p?.peerId || '').trim();
    const lastHitAt = new Map();
    const lastReplies = new Map();

    async function addKeyword(gk, raw) {
      const parsed = parseKeywordAdd(raw);
      if (parsed.error) return { ok: false, error: parsed.error };
      let added = false;
      let replaced = false;
      await mutate((next) => {
        const g = next[gk] && typeof next[gk] === 'object' ? { ...next[gk] } : {};
        // 兼容旧数据里未归一化的键：同义键算已存在，统一迁到小写键
        let existed = false;
        for (const k of Object.keys(g)) {
          if (normalizeKeyword(k) !== parsed.key) continue;
          existed = true;
          if (k !== parsed.key) delete g[k];
        }
        if (!existed && Object.keys(g).length >= MAX_KEYWORDS) return undefined;
        g[parsed.key] = parsed.reply;
        next[gk] = g;
        added = true;
        replaced = existed;
        return next;
      });
      if (!added) return { ok: false, error: '本群关键词已达上限（' + MAX_KEYWORDS + ' 个），先删掉一些。' };
      return { ok: true, keyword: parsed.keyword, reply: parsed.reply, replaced };
    }

    async function delKeyword(gk, raw) {
      const parsed = parseKeywordDel(raw);
      if (parsed.error) return { ok: false, error: parsed.error };
      let removed = false;
      await mutate((next) => {
        const g = next[gk] && typeof next[gk] === 'object' ? { ...next[gk] } : {};
        let hit = false;
        for (const k of Object.keys(g)) {
          if (normalizeKeyword(k) !== parsed.key) continue;
          delete g[k];
          hit = true;
        }
        if (!hit) return undefined;
        next[gk] = g;
        removed = true;
        return next;
      });
      return removed ? { ok: true, keyword: parsed.keyword } : { ok: false, error: '本群没有这个关键词：' + parsed.keyword };
    }

    ctx.command({
      name: ['关键词', 'keyword'],
      description: '群关键词自动回复：/关键词 查看 | /关键词 添加 关键词 | 回复 | /关键词 删除 关键词 | /关键词 清空',
      async run(p) {
        const gk = gkOf(p);
        if (!gk) return '这个命令只能在群里用。';
        const raw = String(p?.args || '').trim();
        if (!raw || raw === '查看' || raw === '列表' || raw === 'list') {
          const table = load()[gk] || {};
          const keys = Object.keys(table);
          if (keys.length === 0) return '本群还没有关键词回复。加一个：/关键词 添加 你好 | 你好呀';
          const lines = keys.slice(0, 40).map((k, i) => (i + 1) + '. ' + k + ' → ' + String(table[k]).slice(0, 60).replace(/\n/g, ' '));
          return ['**🔑 本群关键词回复**（' + keys.length + ' 个）', ''].concat(lines).join('\n');
        }
        if (/^(?:添加|add)\b/i.test(raw) || /^(?:添加|add)\s/.test(raw)) {
          const can = (() => { try { return ctx.base.canManage(String(p?.senderId || ''), String(p?.platform || p?.replyTarget?.platform || '')) === true; } catch { return false; } })();
          if (!can) return '只有主人能添加关键词。';
          const r = await addKeyword(gk, raw);
          if (!r.ok) return '添加失败：' + r.error;
          return (r.replaced ? '✅ 已更新关键词：' : '✅ 已添加关键词：') + r.keyword + ' → ' + r.reply.slice(0, 80);
        }
        if (/^(?:删除|del|remove)\b/i.test(raw) || /^(?:删除|del|remove)\s/.test(raw)) {
          const can = (() => { try { return ctx.base.canManage(String(p?.senderId || ''), String(p?.platform || p?.replyTarget?.platform || '')) === true; } catch { return false; } })();
          if (!can) return '只有主人能删除关键词。';
          const r = await delKeyword(gk, raw);
          return r.ok ? '🗑️ 已删除关键词：' + r.keyword : '删除失败：' + r.error;
        }
        if (raw === '清空' || raw === 'clear') {
          const can = (() => { try { return ctx.base.canManage(String(p?.senderId || ''), String(p?.platform || p?.replyTarget?.platform || '')) === true; } catch { return false; } })();
          if (!can) return '只有主人能清空关键词。';
          await mutate((next) => { delete next[gk]; return next; });
          return '🧹 已清空本群关键词。';
        }
        return '未知操作。用法：/关键词 [查看 | 添加 关键词 | 回复 | 删除 关键词 | 清空]';
      },
    });

    // 入站消息事件：只处理群聊、非命令、非空、非机器人回声；精确命中才回
    ctx.on('message', async (payload) => {
      try {
        if (!payload || payload.scope !== 'group') return;
        if (payload.fromBot === true || payload.bot === true) return;
        const gk = String(payload.groupId || payload.peerId || '').trim();
        const text = String(payload.text || '').trim();
        if (!gk || !text) return;
        if (/^[/／]/.test(text)) return;
        // @ 机器人时交给 agent 回复，关键词不再抢答（避免一条消息双回复）
        if (payload.wasMentioned === true) return;
        const table = load()[gk] || {};
        const hit = matchKeywordFast(table, text);
        if (!hit) return;
        // 机器人自己刚发的回复不再触发（避免自回声循环）
        const recent = lastReplies.get(gk) || [];
        if (recent.some((r) => normalizeKeyword(r.text) === normalizeKeyword(text))) return;
        const now = Date.now();
        const ck = gk + '|' + hit.key;
        if (now - (lastHitAt.get(ck) || 0) < COOLDOWN_MS) return;
        lastHitAt.set(ck, now);
        if (lastHitAt.size > 500) { for (const [k, at] of lastHitAt) { if (now - at > 600_000) lastHitAt.delete(k); } }
        let sentOk = false;
        try {
          const r = await ctx.base.sendProactive({ scope: 'group', targetId: gk, text: hit.reply, tag: 'keyword', platform: String(payload.platform || '') });
          sentOk = !!(r && r.ok !== false);
        } catch { sentOk = false; }
        if (sentOk) {
          const list = (lastReplies.get(gk) || []).concat([{ text: hit.reply, at: now }]).slice(-10);
          lastReplies.set(gk, list);
          if (lastReplies.size > 200) { const first = lastReplies.keys().next().value; if (first !== undefined) lastReplies.delete(first); }
        }
      } catch (e) { ctx.logger?.debug?.('[关键词] 处理失败：' + (e instanceof Error ? e.message : String(e))); }
    });

    ctx.prompt({
      name: 'misc-keyword:hint',
      text: '群里有 /关键词 自动回复（主人可增删，如 /关键词 添加 规则 | 看群公告）；被问到关键词回复怎么用按实际配置回答，不要编造。',
    });
  },
};
