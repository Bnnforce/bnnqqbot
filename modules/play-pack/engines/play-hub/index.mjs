/**
 * play-hub — 玩法中心
 *
 * 把散在各模块的玩法入口、积分、排行、图库收成几个聚合命令：
 *   /玩法      一张卡片列出所有玩法（每个都是可点的指令按钮）
 *   /积分      看自己的余额与今日已玩
 *   /排行榜    本群积分排行
 *   /来张图    随机发一张图库里的图
 *
 * 不重复造数据：
 *   · 余额/排行 → 基础层 points（与签到/抽签/猜拳同一份账户）
 *   · 图库      → 数据根下 images/（用户自己放图）
 *
 * @module play-hub
 */

/** 玩法清单（与各模块的命令保持一致） */
const GAMES = [
  { text: '/签到', desc: '每日领积分，连签有加成' },
  { text: '/抽签', desc: '每日一签，看吉凶' },
  { text: '/猜拳', desc: '石头剪刀布，赢 +2' },
  { text: '/掷骰', desc: '2d6 / d20，一次 +1' },
  { text: '/结缘', desc: '抽一个群友，看有没有缘分' },
  { text: '/抽卡', desc: '花 30 分抽一次' },
  { text: '/红包', desc: '发拼手气红包，/抢 抢红包' },
  { text: '/宝箱', desc: '每天开一次，随机领积分' },
  { text: '/赠送', desc: '把积分送给群友（/赠送 昵称 分数）' },
  { text: '/猜数字', desc: '猜 1-100，7 次机会，猜中发积分' },
  { text: '/排行榜', desc: '本群积分排名' },
  { text: '/积分', desc: '看自己的余额' },
  { text: '/来张图', desc: '随机一张图' },
];

/** 本地日期键 */
function dayKey(ms = Date.now()) {
  return new Date(Number(ms) + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export default {
  id: 'play-hub',
  name: '玩法中心',
  version: '1.0.0',

  register(ctx) {
    const P = ctx.base.points;
    const L = ctx.base.ledger;
    const pointsDir = () => ctx.base.dataRoot + '/content/points';

    ctx.command({
      name: ['玩法', 'games'],
      description: '一张卡片列出所有玩法',
      async run(c) {
        const lines = GAMES.map((g) => '- ' + g.text + '　' + g.desc).join('\n');
        const sent = await ctx.base.play.sendCard(c, {
          title: '🎮 玩法',
          body: lines,
          footer: '点下面的按钮直接玩；积分全玩法共用同一本账。',
          buttons: [
            { text: '签到', action: 'cmd:/签到', style: 1 },
            { text: '抽签', action: 'cmd:/抽签', style: 1 },
            { text: '猜拳', action: 'cmd:/猜拳', style: 1 },
            { text: '掷骰', action: 'cmd:/掷骰', style: 1 },
            { text: '结缘', action: 'cmd:/结缘', style: 1 },
            { text: '抽卡', action: 'cmd:/抽卡', style: 1 },
            { text: '排行榜', action: 'cmd:/排行榜', style: 1 },
            { text: '看积分', action: 'cmd:/积分', style: 1 },
          ],
          perRow: 4,
        });
        return sent.ok ? { kind: 'noop' } : lines;
      },
    });

    ctx.command({
      name: ['积分', 'points', '余额'],
      description: '看自己的积分余额和今日玩法状态',
      async run(c) {
        const uid = String(c?.senderId ?? '');
        if (!uid) return '拿不到你的身份。';
        const balance = L.balance(uid);
        const today = dayKey();
        let used = 0;
        let byGame = {};
        try {
          const store = P.createPointsStore({ dataRoot: pointsDir() });
          const data = store.readOrCreate(uid, String(c?.senderName ?? ''), new Date().toISOString());
          if (data && data.dailyPlay && String(data.dailyPlay.date || '') === today) {
            used = Number(data.dailyPlay.used) || 0;
            byGame = data.dailyPlay.byGame || {};
          }
        } catch { /* 读不到就只显示余额 */ }

        // dailyPlay.byGame 存的是**今日各项收益（积分数）**，不是次数 ——
        // 之前写成「X 次」，一次签到（+10）会被显示成「十次」，严重误导。
        const NAMES = { checkin: '签到', dice: '掷骰', rps: '猜拳', fortune: '抽签', pairing: '结缘' };
        const gameText = Object.entries(byGame)
          .filter(([, n]) => Number(n) > 0)
          .map(([k, n]) => (NAMES[k] || k) + ' +' + n)
          .join('、');

        const bodyText = [
          '**💠 ' + balance + ' 分**',
          '',
          Number(used) > 0
            ? '今日收益 **+' + used + '**' + (gameText ? '（' + gameText + '）' : '')
            : '今天还没有收益，去玩一把？',
        ].join('\n');
        const sent = await ctx.base.play.sendCard(c, {
          title: '💠 我的积分',
          body: bodyText,
          footer: '签到 / 抽签 / 猜拳 / 掷骰 / 结缘 / 抽卡 都记在这一本账里。',
          buttons: [
            { text: '签到', action: 'cmd:/签到', style: 1 },
            { text: '排行榜', action: 'cmd:/排行榜', style: 1 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : bodyText;
      },
    });

    ctx.command({
      name: ['流水', 'points-log', 'pointslog'],
      description: '看自己的积分流水（最近 N 条，默认 8，最多 20）',
      async run(c) {
        const uid = String(c?.senderId ?? '');
        if (!uid) return '拿不到你的身份。';
        const raw = Number(String(c?.args || '').trim());
        const n = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 20) : 8;
        const acct = L.read(uid);
        const balance = Number(acct.balance) || 0;
        const list = Array.isArray(acct.ledger) ? acct.ledger.slice(-n).reverse() : [];
        if (list.length === 0) return '还没有积分流水（余额 ' + balance + ' 分）。';
        const lines = list.map((item, i) => {
          const e = item && typeof item === 'object' ? item : {};
          const delta = Number(e.delta) || 0;
          const d = new Date(String(e.at || ''));
          const time = Number.isFinite(d.getTime()) ? String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '';
          const reason = String(e.reason || e.type || '').slice(0, 40);
          return (i + 1) + '. ' + (time ? time + ' ' : '') + (delta > 0 ? '+' : '') + delta + ' 分' + (reason ? ' · ' + reason : '');
        });
        return ['**🧾 积分流水**（最近 ' + list.length + ' 条 · 余额 ' + balance + ' 分）', ''].concat(lines).join('\n');
      },
    });

    ctx.command({
      name: ['排行榜', 'rank'],
      description: '本群积分排行',
      async run(c) {
        const uid = String(c?.senderId ?? '');
        const gk = String(c?.groupId || '').trim();
        const inGroup = c?.scope === 'group' && gk && gk !== 'global';
        // 本群排行榜：只统计本群成员（来自成员台账），不再把别的群/私聊的人混进来
        let members = null;
        if (inGroup) {
          try {
            const ledger = ctx.base.kinds.members.readMembers(ctx.base.deps, gk);
            const keys = Object.keys(ledger && ledger.members && typeof ledger.members === 'object' ? ledger.members : {});
            if (keys.length > 0) members = keys;
          } catch { /* 台账读不到就退回全部 */ }
        }
        if (inGroup && !members) return '本群还没有人上榜，发 /签到 开个头。';
        let list = [];
        try {
          const store = P.createPointsStore({ dataRoot: pointsDir() });
          list = P.top(store, { limit: 10, ...(members ? { members } : {}) }) || [];
        } catch (error) {
          return '读排行榜失败：' + (error instanceof Error ? error.message : String(error));
        }
        if (list.length === 0) return inGroup ? '本群还没有人上榜，发 /签到 开个头。' : '还没有人玩过，发 /签到 开个头。';
        const lines = list.map((x, i) => {
          const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : (i + 1) + '.';
          const name = String(x.name || String(x.openid || '').slice(0, 8));
          const self = String(x.openid || '') === uid ? ' ←你' : '';
          return medal + ' ' + name + '　' + (Number(x.balance) || 0) + ' 分' + self;
        });
        const sent = await ctx.base.play.sendCard(c, {
          title: '🏆 积分排行榜',
          body: lines.join('\n'),
          footer: inGroup ? '本群前 10 名（来自成员台账）；发 /签到 就能上榜。' : '前 10 名；发 /签到 就能上榜。',
          buttons: [
            { text: '看我的', action: 'cmd:/积分', style: 1 },
            { text: '去签到', action: 'cmd:/签到', style: 1 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : lines.join('\n');
      },
    });

    ctx.command({
      name: ['来张图', '图', 'image'],
      description: '随机发一张图库里的图',
      async run(c) {
        // 图库：数据根/images/。插件不内置图片（版权与体积考虑），用户自己放。
        const path = ctx.base.media?.pickImage ? ctx.base.media.pickImage(ctx.base.deps) : null;
        if (!path) {
          const dir = ctx.base.deps?.paths?.imageRoot || (ctx.base.dataRoot + '/images');
          return '图库还是空的。把图片放到 ' + dir + ' 下就能用了（jpg/png/webp/gif）。';
        }

        // 走官方素材接口上传，拿到 qqbot-media:// 引用后**内嵌进 markdown 卡片**，
        // 卡片底部再挂「再来一张」按钮 —— 比单独发一条图片消息更连贯。
        // （官方 server-inter/message/material-management.md）
        // QQ 官方素材接口只对 QQ 有意义；其他平台（OneBot/Telegram/Satori）走自己的 api，
        // 否则会把图上传到 QQ 素材库再在别的平台发，白花配额（QQ 没连上还会误判失败）。
        const pf = String(c?.platform || c?.replyTarget?.platform || 'qq');
        let api = null;
        try { api = typeof ctx.base.apiForPlatform === 'function' ? ctx.base.apiForPlatform(pf) : null; } catch { api = null; }
        if (api && typeof api.uploadMarkdownImage !== 'function') api = null;
        if (!api) {
          // 没有素材接口就退回原来的独立图片消息
          const fallback = await ctx.base.play.sendImage(c, path);
          return fallback && fallback.ok ? { kind: 'noop' } : '图片发送失败：' + ((fallback && fallback.error) || '未知原因');
        }

        let up;
        try {
          up = await api.uploadMarkdownImage(path);
        } catch (error) {
          return '图片上传失败：' + (error instanceof Error ? error.message : String(error));
        }
        if (!up || up.ok !== true) {
          ctx.logger?.warn?.('[来张图] 上传失败：' + ((up && up.error) || '未知'));
          const fallback = await ctx.base.play.sendImage(c, path);
          if (fallback && fallback.ok) return { kind: 'noop' };
          return '图片上传失败：' + ((up && up.error) || '未知原因');
        }

        // 记录拿到的引用，排查"卡片没图"时看这条
        ctx.base.diag?.('image.upload-ok', {
          url: String(up.url).slice(0, 100),
          imageId: String(up.imageId || ''),
          bytes: String(up.url).length,
        });

        // 图片 + 按钮**分成两条**发。
        //
        // 试过的三种「一条消息搞定」方案都不成立：
        //   1. markdown 内嵌 ![](qqbot-media://...)  → 渲染成链接文本
        //   2. `![说明 #宽px](...)`                   → # 被当标题，整段变文本
        //   3. msg_type=7 + keyboard                  → 平台接受 media 但**丢掉 button**
        //
        // 所以退回两条：先发图，再发一张带按钮的卡片。
        const img = await ctx.base.play.sendImage(c, path);
        if (!img || img.ok !== true) {
          return '图片发送失败：' + ((img && img.error) || '未知原因');
        }
        await ctx.base.play.sendCard(c, {
          title: '🖼️ 来张图',
          body: '**随机一张**\n图片已在上一条发出。',
          footer: '图库在 Bot/图库/，用户自己放图。',
          buttons: [
            { text: '🖼️ 再来一张', action: 'cmd:/来张图', style: 1 },
            { text: '🎲 掷骰', action: 'cmd:/掷骰', style: 0 },
          ],
          perRow: 2,
        });
        return { kind: 'noop' };
      },
    });

    ctx.prompt({
      name: 'play-hub:hint',
      text: '群里有 /玩法（总览卡片）、/积分（看余额）、/排行榜（群内排名）、/来张图（随机图库图片）。',
    });
  },
};