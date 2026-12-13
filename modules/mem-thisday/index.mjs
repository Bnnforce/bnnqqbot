/**
 * mem-thisday — 去年今天
 *
 * 从长期存档里找出「同一个 月-日」的消息，看一年前这时候群里在聊什么。
 * 旧插件有 /去年今天，新版一直只有工具没有命令，这里补上。
 *
 * 数据来源：base.onThisDay() → lib/base/misc.js 的 onThisDay()
 *
 * @module mem-thisday
 */
export default {
  id: 'mem-thisday',
  name: '去年今天',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['去年今天', 'thisday', 'onthisday'],
      description: '看去年今天群里在聊什么',
      async run(c) {
        const groupId = String(c?.groupId ?? c?.peerId ?? '');
        if (!groupId) return '去年今天只能在群里看。';
        if (typeof ctx.base.onThisDay !== 'function') {
          return '这个版本还不支持查历史（缺少存档接口）。';
        }

        let r;
        try {
          r = ctx.base.onThisDay(groupId, 10);
        } catch (error) {
          return '查历史失败：' + (error instanceof Error ? error.message : String(error));
        }
        if (!r || r.found !== true) {
          return '去年今天还没有记录 —— 存档是从开始运行那天起攒的，再等等就有了。';
        }

        // 只给内容与昵称，不给 openid（存档里的原文就不带 id）
        const items = (r.items || []).slice(0, 8);
        const lines = items.map((x) => '• **' + String(x.name || '某人') + '**：' + String(x.text || '').slice(0, 60));
        const body = [
          '那几天有 ' + r.dates.length + ' 天的记录：',
          '',
          ...lines,
        ].join('\n');

        const sent = await ctx.base.play.sendCard(c, {
          title: '📜 去年今天',
          body,
          buttons: [
            { text: '📖 群史', action: 'cmd:/群史', style: 1 },
            { text: '📔 日记', action: 'cmd:/日记', style: 0 },
          ],
          perRow: 2,
        });
        return sent.ok ? { kind: 'noop' } : body;
      },
    });

    ctx.tool({
      name: 'read_on_this_day',
      description: '去年今天：从长期存档里翻出同月同日的历史消息（只给内容与昵称）。',
      parameters: {
        group_id: { type: 'string', required: true, description: '群 openid' },
        limit: { type: 'integer', description: '最多几条，默认 10，上限 50' },
      },
      async run(args) {
        const gid = String(args?.group_id ?? '');
        if (!gid) return { ok: false, error: '缺 group_id' };
        if (typeof ctx.base.onThisDay !== 'function') return { ok: false, error: '缺少存档接口' };
        const r = ctx.base.onThisDay(gid, args?.limit ?? 10);
        return { ok: true, ...r };
      },
    });

    ctx.prompt({
      name: 'mem-thisday:hint',
      text: '/去年今天 能翻出同月同日的历史消息。用户问"去年这时候""以前聊过什么"时可以用。',
    });
  },
};
