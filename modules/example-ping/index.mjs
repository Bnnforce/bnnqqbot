/**
 * 示例模块：验证模块系统链路
 *
 * 装到 {workspace}/Bot/modules/ 下，在 _state.json 里启用：
 *   { "enabled": ["example-ping"] }
 */

export const meta = { id: 'example-ping', name: '示例：ping', version: '1.0.0', apiVersion: 1 };

export default {
  id: 'example-ping',
  register(ctx) {
    // ① 斜杠命令
    ctx.command({
      name: ['ping', '在吗'],
      description: '看看她在不在（模块示例）',
      async run(msg) {
        return 'pong（模块 ' + ctx.id + '）';
      },
    });

    // ② 模型工具
    ctx.tool({
      name: 'module_ping',
      description: '模块示例工具：返回 pong',
      schema: {},
      async run() {
        return { ok: true, msg: 'pong from ' + ctx.id };
      },
    });

    // ③ 能力（loader 支持 cap(name, fn)，别的模块可以通过 sink.caps 拿到）
    ctx.cap('module.ping', () => 'pong');

    ctx.logger.info('已注册：命令 /ping、工具 module_ping、能力 module.ping');
  },
};
