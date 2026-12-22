/**
 * platform/adapters/fake — 内存假适配器（测试/自检用，不连真实平台）
 *
 * 用途：所有 e2e / check 都能脱离真实平台跑；第二个平台接入前先对着 fake 验证抽象。
 *   · start() 标记就绪；send() 记录到 sent；emitMessage() 触发入站回调；
 *   · capabilities 可配置，用来验证能力协商/降级。
 */
export function createFakeAdapter({ id = 'fake', capabilities = {} } = {}) {
  const sent = [];
  let emit = null;
  let running = false;
  return {
    id,
    label: 'Fake Adapter',
    capabilities: { markdown: true, keyboard: true, quote: true, mention: true, ...capabilities },
    async start({ emit: e } = {}) { emit = e; running = true; },
    async stop() { running = false; },
    health() { return { state: running ? 'online' : 'offline' }; },
    async send(target, parts) {
      if (!running) throw new Error('fake adapter 未启动');
      const item = { target, parts };
      sent.push(item);
      return { ok: true, messageId: 'fake-' + sent.length };
    },
    async recall() { return { ok: true }; },
    /** 测试用：注入一条入站消息 */
    emitMessage(msg) { if (typeof emit === 'function') emit({ type: 'message', message: msg }); },
    sentLog: () => sent.slice(),
  };
}

export default { createFakeAdapter };
