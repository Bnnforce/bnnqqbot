/**
 * mem-wake — 手动唤醒
 *
 * 为什么需要：私聊里没法 @ 机器人，如果她说"没听清"或者上一轮断了，
 * 用户只能干等。`/唤醒` 能显式开一个新回合。
 *
 * 实现：调 base.wake(scope, peerId, text)，底层是 agent.followup()
 * 塞一条用户消息 —— 跟真人发消息走同一条路，不伪造任何东西。
 *
 * @module mem-wake
 */
export default {
  id: 'mem-wake',
  name: '唤醒',
  version: '1.0.0',

  register(ctx) {
    ctx.command({
      name: ['唤醒', 'wake'],
      description: '手动叫醒机器人（私聊里没法 @ 时用）',
      async run(c) {
        const scope = c?.scope === 'group' ? 'group' : 'c2c';
        const peerId = String(c?.peerId ?? '');
        if (!peerId) return { kind: 'text', content: '拿不到会话身份。' };

        const extra = String(c?.args ?? '').trim();
        // 带上发起人：被唤醒的回合里工具权限门禁按这个发送者判定（不能丢身份）
        const r = ctx.base.wake(scope, peerId, extra, String(c?.senderId ?? ''));
        if (!r.ok) {
          return { kind: 'text', content: '唤醒失败：' + (r.error || '未知原因') };
        }
        // 不用再回一条 —— followup 已经开新回合，她那边会正常回
        return { kind: 'noop' };
      },
    });

    ctx.prompt({
      name: 'mem-wake:hint',
      text: '用户可以用 /唤醒 手动叫你（私聊尤其有用，那边没法 @）。',
    });
  },
};
