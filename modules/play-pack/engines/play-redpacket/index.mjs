/**
 * play-redpacket — 群红包
 *
 * 命令：/红包 [总积分] [个数] 发一个群红包（默认 5 个包）；
 *       /抢 或 /领红包 抢当前群红包；/红包 列表 / /红包 记录。
 * 数据：红包记录落本模块数据（content/modules/play-redpacket/）、积分走基础层账本。
 * 安全：发红包时先扣分，抢到再由账本退款入账；同一人同一红包只能抢一次；过期自动退回。
 */
import { parsePacketArgs, splitPacket, REDPACKET_TTL_MS } from './lib/redpacket.mjs';

export default {
  id: 'play-redpacket',
  name: '群红包',
  version: '1.0.0',

  register(ctx) {
    const L = ctx.base.ledger;
    const load = () => ctx.data.json('packets.json', {});
    const mutate = (fn) => ctx.data.update('packets.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));
    const gkOf = (p) => String(p?.groupId || p?.peerId || 'global');

    /** 清理过期红包：未抢完的金额退回发起人，标记 expired。 */
    async function sweepExpired(gk, now = Date.now()) {
      const all = load();
      const bucket = all[gk];
      if (!bucket || typeof bucket !== 'object') return;
      for (const [id, pk] of Object.entries(bucket)) {
        if (!pk || pk.done || pk.cancelled || pk.expired || Number(pk.expiresAt) > now) continue;
        const refundAmount = Math.max(0, Number(pk.left) || 0);
        // 先在锁内标记过期并取走应退金额，避免并发清理重复退款
        let claimed = false;
        await mutate((next) => {
          const cur = next[gk]?.[id];
          if (!cur || cur.done || cur.cancelled || cur.expired || Number(cur.expiresAt) > now) return undefined;
          cur.expired = true; cur.done = true; cur.left = 0;
          claimed = true;
          return next;
        });
        if (claimed && refundAmount > 0) {
          try { await L.refund(String(pk.ownerId || ''), refundAmount, '红包过期退回'); } catch { /* 退回失败不阻塞清理 */ }
        }
      }
    }

    async function createPacket({ groupKey, ownerId, ownerName, total, count }) {
      const uid = String(ownerId || '');
      if (!uid) return { ok: false, error: '拿不到你的 OpenID。' };
      if (!groupKey || groupKey === 'global') return { ok: false, error: '红包只能在群里发。' };
      const paid = await L.pay(uid, total, '发红包');
      if (!paid.ok) {
        const balance = Number(paid.balance) || L.balance(uid);
        if (paid.reason === 'INSUFFICIENT') return { ok: false, error: '积分不够：这个红包要 ' + total + ' 分，你只有 ' + balance + ' 分。' };
        return { ok: false, error: '扣分失败' + (paid.reason ? '：' + paid.reason : '') };
      }
      await sweepExpired(groupKey);
      const parts = splitPacket(total, count);
      const id = 'rp' + Date.now().toString(36) + Math.floor(Math.random() * 1000);
      const packet = { id, ownerId: uid, ownerName: String(ownerName || ''), total, count, parts, left: total, leftCount: count, claims: [], done: false, cancelled: false, expired: false, createdAt: Date.now(), expiresAt: Date.now() + REDPACKET_TTL_MS };
      await mutate((next) => { const g = next[groupKey] && typeof next[groupKey] === 'object' ? { ...next[groupKey] } : {}; g[id] = packet; const ids = Object.keys(g).sort((a, b) => Number(g[b]?.createdAt || 0) - Number(g[a]?.createdAt || 0)).slice(0, 30); next[groupKey] = Object.fromEntries(ids.map((x) => [x, g[x]])); return next; });
      return { ok: true, packet, balance: paid.balance };
    }

    async function claimPacket({ groupKey, claimerId, claimerName, packetId = '' }) {
      const uid = String(claimerId || '');
      if (!uid) return { ok: false, error: '拿不到你的 OpenID。' };
      if (!groupKey || groupKey === 'global') return { ok: false, error: '这是一个群红包。' };
      await sweepExpired(groupKey);
      const all = load();
      const bucket = all[groupKey] || {};
      const wanted = String(packetId || '').trim();
      const candidates = Object.values(bucket)
        .filter((p) => p && !p.done && !p.cancelled && !p.expired && (!wanted || p.id === wanted))
        .sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
      if (candidates.length === 0) return { ok: false, error: wanted ? '这个红包已经抢完或过期了。' : '当前没有可抢的红包。' };
      // 优先选本人还没抢过的；都抢过则明确提示
      const target = candidates.find((p) => !(p.claims || []).some((c) => c.openid === uid));
      if (!target) return { ok: false, error: '这些红包你都抢过了，等下一个吧。' };
      let amount = 0;
      let accepted = false;
      let leftCount = 0;
      await mutate((next) => {
        const cur = next[groupKey]?.[target.id];
        if (!cur || cur.done || cur.cancelled || cur.expired) return undefined;
        if ((cur.claims || []).some((c) => c.openid === uid)) return undefined;
        const idx = (cur.claims || []).length;
        amount = Math.max(1, Number(cur.parts?.[idx]) || 1);
        cur.claims = Array.isArray(cur.claims) ? cur.claims : [];
        cur.claims.push({ openid: uid, name: String(claimerName || ''), amount, at: Date.now() });
        cur.leftCount = Math.max(0, (Number(cur.leftCount) || 1) - 1);
        cur.left = Math.max(0, (Number(cur.left) || 0) - amount);
        if (cur.leftCount === 0 || cur.left <= 0) cur.done = true;
        leftCount = cur.leftCount;
        accepted = true;
        return next;
      });
      if (!accepted || amount <= 0) return { ok: false, error: '红包已经被抢完或抢过了。' };
      const refunded = await L.refund(uid, amount, '抢红包');
      return { ok: true, packet: { ...target, leftCount }, amount, balance: refunded.ok ? refunded.balance : L.balance(uid), done: leftCount <= 0 };
    }

    ctx.command({
      name: ['红包', 'redpacket'],
      description: '群红包：/红包 总积分 [个数] 发红包；/抢 抢红包；/红包 记录 看本群红包',
      async run(p) {
        const gk = gkOf(p);
        const raw = String(p.args || '').trim();
        if (raw === '记录' || raw === '列表' || raw === 'list') {
          const bucket = load()[gk] || {};
          const list = Object.values(bucket).sort((a, b) => Number(b.createdAt) - Number(a.createdAt)).slice(0, 5);
          if (!list.length) return '本群还没有红包记录。发一个：/红包 20 5';
          const text = list.map((x) => '🎁 ' + (x.ownerName || '群友') + ' 的 ' + x.total + ' 分红包（' + (x.claims || []).length + '/' + x.count + ' 已抢' + (x.expired ? '，已过期' : x.done ? '，已抢完' : '') + '）').join('\n');
          return '**本群红包记录**\n' + text;
        }
        const parsed = parsePacketArgs(raw);
        if (!parsed.ok) return parsed.error;
        const r = await createPacket({ groupKey: gk, ownerId: p.senderId, ownerName: p.senderName, total: parsed.total, count: parsed.count });
        if (!r.ok) return '发红包失败：' + r.error;
        const body = ['**🧧 ' + (p.senderName || '群友') + ' 发了 ' + parsed.total + ' 分红包（' + parsed.count + ' 个）**', '', '有效期 24 小时，点「抢红包」或发 /抢。', '当前余额 ' + (r.balance ?? L.balance(String(p.senderId || ''))) + ' 分'].join('\n');
        const sent = await ctx.base.play.sendCard(p, { title: '🧧 拼手气红包', body, footer: '每包至少 1 分，先到先得；过期未抢完退回发红包的人。', buttons: [{ text: '🧧 抢红包', action: 'redpacket:claim:' + r.packet.id, style: 1 }, { text: '看积分', action: 'cmd:/积分', style: 0 }], perRow: 2 });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.command({
      name: ['抢', '抢红包', 'grab'],
      description: '抢本群当前最新的红包',
      async run(p) {
        const gk = gkOf(p);
        const r = await claimPacket({ groupKey: gk, claimerId: p.senderId, claimerName: p.senderName });
        if (!r.ok) return '抢红包失败：' + r.error;
        const body = ['**🎉 抢到 ' + r.amount + ' 分**', '', '来自 ' + (r.packet.ownerName || '群友') + ' 的 ' + r.packet.total + ' 分红包', '余额 ' + (r.balance ?? '?') + ' 分' + (r.done ? '' : '　·　还有 ' + (r.packet.leftCount || 0) + ' 个')].join('\n');
        const sent = await ctx.base.play.sendCard(p, { title: '🧧 抢红包', body, footer: '每个红包每人只能抢一次。', buttons: [{ text: '再来一个', action: 'redpacket:claim:' + r.packet.id, style: 0 }, { text: '看积分', action: 'cmd:/积分', style: 0 }], perRow: 2 });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.base.play.onAction('redpacket:claim:*', async (c, _button, packetId) => {
      const gk = gkOf(c);
      const r = await claimPacket({ groupKey: gk, claimerId: c.senderId, claimerName: c.senderName, packetId });
      if (!r.ok) return '抢红包失败：' + r.error;
      return '🎉 ' + (c.senderName || '群友') + ' 抢到 ' + r.amount + ' 分（余额 ' + (r.balance ?? '?') + '）';
    });

    ctx.tool({
      name: 'play_redpacket',
      description: '群红包工具：mode=create 发红包（需要 total 与 count），mode=claim 抢当前群最新红包。',
      parameters: { type: 'object', properties: { user_id: { type: 'string', description: '发/抢红包的人 openid' }, name: { type: 'string', description: '昵称，可选' }, group_id: { type: 'string', description: '群 openid（不填用当前群）' }, mode: { type: 'string', enum: ['create', 'claim'], description: '操作类型' }, total: { type: 'number', description: '总积分（发红包时）' }, count: { type: 'number', description: '个数（发红包时，默认 5）' } }, required: ['user_id'] },
      gate: 'play',
      async run(args, callCtx) {
        const uid = String(args?.user_id ?? '');
        const fromCaller = callCtx?.caller?.scope === 'group' ? String(callCtx.caller.targetId || '') : '';
        const gk = String(args?.group_id ?? '').trim() || fromCaller;
        if (!uid) return { ok: false, error: '缺 user_id' };
        if (!gk) return { ok: false, error: '缺 group_id（当前不在群聊上下文里）' };
        const mode = String(args?.mode || 'create');
        if (mode === 'claim') {
          const r = await claimPacket({ groupKey: gk, claimerId: uid, claimerName: String(args?.name || '') });
          return r.ok ? { ok: true, amount: r.amount, balance: r.balance, packetId: r.packet.id } : { ok: false, error: r.error };
        }
        const total = Number(args?.total);
        const count = args?.count === undefined ? 5 : Number(args.count);
        if (!Number.isFinite(total) || !Number.isFinite(count)) return { ok: false, error: 'total/count 必须是数字' };
        const r = await createPacket({ groupKey: gk, ownerId: uid, ownerName: String(args?.name || ''), total: Math.floor(total), count: Math.floor(count) });
        return r.ok ? { ok: true, packetId: r.packet.id, total: r.packet.total, count: r.packet.count, balance: r.balance } : { ok: false, error: r.error };
      },
    });

    ctx.prompt({ name: 'play-redpacket:rules', text: '群里有 /红包 玩法：/红包 总积分 [个数] 发红包（默认 5 个），/抢 抢当前群红包。需要发/抢红包时用 play_redpacket 工具真实执行，不要编造金额。' });
  },
};
