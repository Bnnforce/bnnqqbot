/**
 * hello-mod — 模块系统示例
 *
 * 演示一个模块能注册的四类东西：
 *   ctx.command  斜杠命令
 *   ctx.tool     给模型用的工具
 *   ctx.task     定时任务
 *   ctx.prompt   提示词段
 *
 * 装好后在群里发 /你好、/时间 就能看到效果。
 */

export default {
  id: 'hello-mod',
  name: 'Hello 模块',
  version: '1.0.0',

  register(ctx) {
    // ① 命令
    ctx.command({
      name: ['你好', 'hello'],
      description: '打个招呼',
      async run(c) {
        const who = String(c?.senderName ?? c?.senderId ?? '').trim() || '你';
        return '你好，' + who + '！这个模块是自己装的，说明模块系统能用。';
      },
    });

    // ② 命令：显示时间
    ctx.command({
      name: ['时间', 'now'],
      description: '看当前时间',
      async run() {
        const d = new Date(Date.now() + 8 * 3600_000);
        const p = (n) => String(n).padStart(2, '0');
        return '现在是 ' + d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate())
          + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + '（UTC+8）';
      },
    });

    // ③ 工具（模型可以调）
    ctx.tool({
      name: 'hello_mod_ping',
      description: '示例工具：返回 pong 和当前时间戳。用于验证模块工具注册是否生效。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async run() {
        return { ok: true, pong: true, at: Date.now() };
      },
    });

    // ④ 定时任务（每小时记一条心跳，写到模块自己的数据目录）
    ctx.task({
      id: 'hello-mod-heartbeat',
      label: 'Hello 模块心跳',
      everyMs: 3600_000,
      async run() {
        try {
          const state = ctx.data?.json?.('state.json', {}) ?? {};
          state.beats = (Number(state.beats) || 0) + 1;
          state.lastAt = new Date().toISOString();
          ctx.data?.writeJson?.('state.json', state);
          return { detail: '第 ' + state.beats + ' 次心跳' };
        } catch (e) {
          return { detail: '心跳失败：' + (e instanceof Error ? e.message : String(e)) };
        }
      },
    });

    // ⑤ 提示词段（告诉模型有这些命令）
    ctx.prompt({
      name: 'hello-mod:hint',
      text: '群里有 /你好 和 /时间 两个示例命令（来自 hello-mod 模块）。',
    });
  },
};
