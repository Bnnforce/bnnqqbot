/**
 * misc-badword — 群违禁词自动撤回
 *
 * 命令：/违禁词 查看|添加 词|删除 词|清空（增删清仅主人/管理）。
 * 事件：message；群消息正文包含违禁词时调用平台 API 撤回该条消息；跳过命令消息、机器人自己、主人消息；
 * 每分钟每群最多撤回 10 条（防误配/刷屏）；数据按群隔离；撤回失败静默（不刷屏、不崩）。
 */
import { normalizeWordList, parseBadwordCommand, matchBadword, MAX_WORDS, MAX_RECALL_PER_MIN } from './lib/badword.mjs';

export default {
  id: 'misc-badword',
  name: '违禁词',
  version: '1.0.0',

  register(ctx) {
    let cache = null;
    const load = () => {
      if (cache === null) {
        const raw = ctx.data.json('badwords.json', {});
        const out = {};
        if (raw && typeof raw === 'object') {
          for (const [gk, list] of Object.entries(raw)) out[gk] = normalizeWordList(list);
        }
        cache = out;
      }
      return cache;
    };
    const mutate = async (fn) => {
      const r = await ctx.data.update('badwords.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
      cache = null;
      return r;
    };
    const gkOf = (p) => String(p?.groupId || p?.peerId || '').trim();
    const canManage = (p) => {
      try { return ctx.base.canManage(String(p?.senderId || ''), String(p?.platform || '')) === true; } catch { return false; }
    };
    const isOwner = (senderId, platform) => {
      try { return typeof ctx.base.isOwner === 'function' && ctx.base.isOwner(String(senderId || ''), String(platform || '')) === true; } catch { return false; }
    };
    const recentRecalls = new Map();

    ctx.command({
      name: ['违禁词', 'badword', '过滤词'],
      ownerOnly: true,
      description: '群违禁词（仅主人可增删；命中自动撤回）：/违禁词 查看 | /违禁词 添加 词 | /违禁词 删除 词 | /违禁词 清空',
      async run(p) {
        const gk = gkOf(p);
        if (!gk) return '违禁词只能在群里设置/查看。';
        const parsed = parseBadwordCommand(p?.args);
        if (parsed.error) return parsed.error;
        if (parsed.op === 'list') {
          const list = load()[gk] || [];
          if (list.length === 0) return '本群还没有违禁词。添加：/违禁词 添加 广告';
          return ['**🚫 本群违禁词**（' + list.length + ' 个，命中自动撤回）', ''].concat(list.map((w, i) => (i + 1) + '. ' + w)).join('\n');
        }
        if (!canManage(p)) return '只有主人能修改违禁词。';
        if (parsed.op === 'clear') {
          await mutate((next) => { delete next[gk]; return next; });
          return '🧹 已清空本群违禁词。';
        }
        if (parsed.op === 'add') {
          let result = '';
          await mutate((next) => {
            const list = normalizeWordList(next[gk]);
            if (list.includes(parsed.word)) { result = 'exists'; return undefined; }
            if (list.length >= MAX_WORDS) { result = 'full'; return undefined; }
            list.push(parsed.word);
            next[gk] = list;
            result = 'added';
            return next;
          });
          if (result === 'exists') return '这个词已经在违禁词列表里：' + parsed.word;
          if (result === 'full') return '违禁词已达上限（每群最多 ' + MAX_WORDS + ' 个），先删掉一些。';
          return '✅ 已添加违禁词：' + parsed.word;
        }
        let removed = false;
        await mutate((next) => {
          const list = normalizeWordList(next[gk]);
          const kept = list.filter((w) => w !== parsed.word);
          if (kept.length === list.length) return undefined;
          next[gk] = kept;
          removed = true;
          return next;
        });
        return removed ? '🗑️ 已删除违禁词：' + parsed.word : '本群没有这个违禁词：' + parsed.word;
      },
    });

    ctx.on('message', async (payload) => {
      try {
        if (!payload || payload.scope !== 'group' || payload.fromBot === true || payload.bot === true) return;
        const gk = String(payload.groupId || payload.peerId || '').trim();
        const text = String(payload.text || '').trim();
        if (!gk || !text) return;
        if (/^[/／]/.test(text)) return; // 命令消息不进入自动撤回（避免误删主人命令）
        const list = load()[gk] || [];
        if (list.length === 0) return;
        const platform = String(payload.platform || '');
        if (isOwner(payload.senderId, platform)) return;
        const msgId = String(payload.msgId || '').trim();
        if (!msgId) return;
        if (!matchBadword(list, text)) return;
        let api = null;
        try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(platform) : null; } catch { api = null; }
        if (!api || typeof api.recall !== 'function') return;
        // 机器人自己的消息不撤回（避免和自动回复互相打架）
        try {
          const self = typeof api.selfId === 'function' ? String(api.selfId() || '') : '';
          if (self && String(payload.senderId || '') === self) return;
        } catch { /* 拿不到 selfId 继续 */ }
        const now = Date.now();
        const recent = (recentRecalls.get(gk) || []).filter((t) => now - t < 60_000);
        if (recent.length >= MAX_RECALL_PER_MIN) return;
        try {
          const r = await api.recall({ scope: 'group', targetId: gk, messageId: msgId });
          if (r && r.ok === true) {
            recent.push(now);
            recentRecalls.set(gk, recent);
            if (recentRecalls.size > 200) {
              const oldest = recentRecalls.keys().next().value;
              if (oldest !== undefined) recentRecalls.delete(oldest);
            }
          }
        } catch { /* 撤回失败不刷屏 */ }
      } catch { /* 事件处理失败不影响消息 */ }
    });
  },
};
