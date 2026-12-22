/**
 * 端到端模拟：用真实的 inbound/prompt/mood 链路跑一条消息，验证新功能真的生效。
 * 不碰生产日志（BNN_DIAG_TEST=1）。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const NEW = '/storage/emulated/0/DSH/repos/dsh-qqbot-bnn';
const dataRoot = '/storage/emulated/0/DSH/Bot/用户数据';

(async () => {
  let pass = 0, fail = 0;
  const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓', n, d || ''); } else { fail++; console.log('  ✗', n, d || ''); } };

  console.log('════ 端到端链路测试 ════\n');

  // ── ① turn-meta 生成 ──
  console.log('① turn-meta（本轮元信息）');
  const { turnMetaText } = await import(NEW + '/lib/prompt/turn-meta.js');
  const tm = turnMetaText({
    scope: 'group', senderName: 'Bnnforce', senderId: 'OWNER001',
    mentioned: true, at: Date.now() - 120000, now: Date.now(),
  });
  ok('包含来源', tm.includes('QQ 群聊'));
  // 群号：群聊上下文给模型本群 openid（read_history 等可显式填；不填也有兜底）
  const tmGroup = turnMetaText({ scope: 'group', groupId: 'G_GROUP_1', senderName: 'A', senderId: 'U1', at: Date.now(), now: Date.now() });
  ok('群聊带群号', tmGroup.includes('群：G_GROUP_1'));
  const tmC2c = turnMetaText({ scope: 'c2c', groupId: 'G_GROUP_1', senderName: 'A', senderId: 'U1', at: Date.now(), now: Date.now() });
  ok('私聊不带群号', !tmC2c.includes('群：'));
  ok('包含发送者', tm.includes('Bnnforce'));
  ok('包含@标记', tm.includes('@ 了你'));
  ok('包含时间', /时间：\d{2}:\d{2}/.test(tm));
  // 主人标记：只有 isOwner=true 才出现，且在第一行
  const tmOwner = turnMetaText({
    scope: 'group', senderName: 'Bnnforce', senderId: 'OWNER001',
    mentioned: true, at: Date.now() - 120000, now: Date.now(), isOwner: true,
  });
  ok('主人消息带★主人', tmOwner.split('\n')[0] === '★主人');
  ok('非主人不带标记', !tm.includes('★主人'));
  // 门禁摘要：与代码门禁同源；规则关闭时消失
  const { buildRulesText } = await import(NEW + '/lib/prompt/rules.js');
  const gateOn = buildRulesText('smart', true, undefined);
  ok('提示词带门禁摘要', /当前门禁/.test(gateOn) && /仅主人/.test(gateOn));
  const gateOff = buildRulesText('smart', true, { 'prompt.gateNotice': false });
  ok('关闭注入后无门禁摘要', !/当前门禁/.test(gateOff) && /沉默怎么说/.test(gateOff));

  // ── ② 情感链路：读→漂移→写→读回 ──
  console.log('\n② 情感链路（读→漂移→写→读回）');
  const reg = await import(NEW + '/lib/base/registry.js');
  const registry = reg.loadRegistry({ registry: dataRoot + '/_registry.json' }).registry;
  const deps = { dataRoot, registry, paths: { userData: dataRoot } };
  // 情绪引擎已迁到 nar-mood 模块：用真实基础层能力注入后再跑行为断言
  const en = await import(NEW + '/modules/nar-mood/lib/engine.mjs');
  const { setCaps: setMoodCaps } = await import(NEW + '/modules/nar-mood/lib/caps.mjs');
  const moodKinds = await import(NEW + '/lib/base/kinds/mood.js');
  const personaMath = await import(NEW + '/lib/base/persona.js');
  const ioRead = await import(NEW + '/lib/base/io/read.js');
  const ioWrite = await import(NEW + '/lib/base/io/write.js');
  setMoodCaps({ kinds: { mood: moodKinds }, personaMath, io: { read: ioRead, write: ioWrite }, diag: () => {} });
  const { readMoodAxes, writeMoodAxes } = await import(NEW + '/lib/base/kinds/mood.js');

  const snapshot = readMoodAxes(deps);
  const beforeArousal = Number(snapshot.axes.arousal);
  const r1 = en.recordTurnMood(deps, {
    peerId: 'test-peer', herText: '好累啊，跑了一天，整个人都软了', userText: '你看起来好疲惫', now: Date.now() + 600000,
  });
  ok('drift 执行成功', r1.ok === true, r1.error || '');
  const after = en.effectiveAxes(deps, Date.now() + 600000);
  ok('arousal 真的下降（累信号生效）', Number(after.axes.arousal) < beforeArousal,
     beforeArousal.toFixed(3) + ' → ' + Number(after.axes.arousal).toFixed(3));
  ok('samples 增长', after.samples > snapshot.samples, snapshot.samples + ' → ' + after.samples);

  // ── ③ 情绪提示注入 ──
  console.log('\n③ 情绪提示注入');
  const mp = en.moodPromptText(deps, Date.now() + 600000);
  ok('能生成提示文本', typeof mp.text === 'string');
  ok('提示里有"别说出来"约束', mp.text === '' || mp.text.includes('不要把它说出来'));

  // 还原真实数据
  writeMoodAxes(deps, { ...snapshot.axes, samples: snapshot.samples, updatedAt: snapshot.updatedAt });
  const restored = readMoodAxes(deps);
  ok('测试后数据已还原', Math.abs(Number(restored.axes.arousal) - beforeArousal) < 0.01);

  // ── ③.5 真实出站路径：流式 buffer → turn/end 必须触发漂移 ──
  //
  // ⚠️ 这一段是回归防护：曾经 noteHerText 只加在非流式分支，
  //    而真实群聊走的是流式（buffer → flush → 提前 return），
  //    结果线上 diag 有 inbound.turnctx 但永远没有 mood.drift，
  //    情绪轴 samples 一直停在 133 不动。
  console.log('\n③.5 真实出站路径（流式 buffer → turn/end）');
  {
    const mod = await import(NEW + '/lib/transport/outbound.js');
    const { readMoodAxes, writeMoodAxes } = await import(NEW + '/lib/base/kinds/mood.js');
    const snap2 = readMoodAxes(deps);
    en.resetMoodState();
    const logger2 = { debug() {}, info() {}, warn() {}, error() {} };
    const sender2 = { sendMarkdown: async () => ({ ok: true }), openStream: () => ({ update() {}, close() {} }) };
    const sid = 'e2e-stream';
    const peer = '0123456789ABCDEF0123456789ABCDEF';
    const mgr = {
      findBySessionId: (id) => (id === sid ? { sessionId: sid, replyTarget: { scope: 'group', targetId: peer, msgId: 'm1' } } : undefined),
    };
    const h = mod.createOutboundHandler(mgr, sender2, { showToolResults: false, proactiveDelivery: { externalTurns: 'c2c' } }, logger2, undefined, undefined, undefined);
    // 轮末钩子：与 nar-mood 的 ctx.onTurnEnd 同语义（调引擎做情绪漂移）
    h.setTurnEndSource(() => [{
      fn: async (p) => { en.recordTurnMood(deps, { peerId: String(p.targetId || ''), sessionId: String(p.sessionId || ''), herText: String(p.herText || ''), userText: String(p.userText || ''), latencyMs: p.latencyMs, now: p.now }); },
    }]);
    h.routeSessionEvent({ header: { id: sid } }, { type: 'turn/start', data: { turn: 1 } });
    h.routeStreamFrame(sid, { attemptId: 'a1', kind: 'text-delta', text: '好累啊，跑了一整天，整个人都软了' });
    h.routeSessionEvent({ header: { id: sid } }, { type: 'turn/end', data: { turn: 1 } });
    await new Promise((r) => setTimeout(r, 800));
    const after2 = readMoodAxes(deps);
    ok('流式路径真的漂移了', after2.samples > snap2.samples, snap2.samples + ' -> ' + after2.samples);
    writeMoodAxes(deps, { ...snap2.axes, samples: snap2.samples, updatedAt: snap2.updatedAt });
    en.resetMoodState();
  }

  // ── ④ 配置往返 ──
  console.log('\n④ 配置校验与默认值');
  const idx = await import(NEW + '/lib/index.js');
  const cfg = idx.Config({ appId: 'x', appSecret: 'y' });
  ok('replyGate 默认 smart', cfg.replyGate === 'smart');
  ok('atStyle 默认 new', cfg.atStyle === 'new');
  ok('textChunkBytes 上限 3500', cfg.textChunkBytes === 3500);
  let rejected = 0;
  for (const bad of [{ maxQueue: 0 }, { historyLimit: -1 }, { textChunkBytes: 99999 }]) {
    try { idx.Config(bad); } catch { rejected++; }
  }
  ok('非法配置被拒绝', rejected === 3, rejected + '/3');

  // ── ⑤ 工具链路 ──
  console.log('\n⑤ 工具链路（基础工具 execute+render）');
  const tools = await import(NEW + '/lib/base/tools/index.js');
  const regMod = await import(NEW + '/lib/base/tools/register.js');
  const fd = new Proxy({}, { get: () => (() => ({})) });
  let toolOk = 0;
  for (const mk of tools.TOOL_MAKERS) {
    let t; try { t = mk.make(fd); } catch { continue; }
    if (!t) continue;
    if (typeof t.execute !== 'function') continue;
    if (typeof t.output?.render !== 'function') continue;
    try { t.output.render({}, { ok: true, found: false, items: [], sections: [], missing: [], present: 0 }); } catch { continue; }
    const w = regMod.withLosslessOutput(t);
    try { regMod.toLosslessJson(await w.execute({}, {})); } catch { /* 参数校验失败也算通过 */ }
    toolOk++;
  }
  ok('全部工具可用', toolOk === tools.TOOL_MAKERS.length, toolOk + '/' + tools.TOOL_MAKERS.length);

  // ── ⑥ 新人欢迎闸 ──
  console.log('\n⑥ 新人欢迎防刷屏');
  const nc = await import(NEW + '/lib/newcomer/welcome.js');
  nc.resetNewcomerState();
  const now = Date.now();
  const g1 = nc.shouldWelcome('e2e-group', now);
  await nc.handleMemberJoin({ groupId: 'e2e-group', memberId: 'u1', promptAgent: async () => ({ ok: true }), now });
  const g2 = nc.shouldWelcome('e2e-group', now + 1000);
  ok('首次允许', g1.yes === true);
  ok('1秒内拦截', g2.yes === false && g2.reason === 'batch', g2.reason);
  nc.resetNewcomerState();

  // ── ⑥b 出站防幻觉 / NOREPLY / 伪造 @ 清理 ──
  console.log('\n⑥b 出站防幻觉与 NOREPLY');
  {
    const so2 = await import(NEW + '/lib/transport/send-out.js');
    const mk2 = () => ({ sent: [], async send(p) { this.sent.push(p); return { id: 'r' }; } });
    const tgt = { scope: 'group', targetId: 'G_E2E' };
    // 模型只输出 NOREPLY 标记 → 一条都不发
    const nb = mk2();
    const nr = await so2.sendOutgoing({ bot: nb, target: tgt, text: '  [[NOREPLY]]  ', config: {} });
    ok('NOREPLY 整条丢弃', nb.sent.length === 0 && nr.skipped === true, JSON.stringify(nr));
    // 正文里提到 NOREPLY 不算（不能被误杀）
    const nb2 = mk2();
    await so2.sendOutgoing({ bot: nb2, target: tgt, text: '说明：NOREPLY 是标记', config: {} });
    ok('正文含 NOREPLY 不误杀', nb2.sent.length === 1);
    // 模型伪造的 @ 标签必须被清掉（线上事故：<qqbot-at-user id="..." /> 原样显示）
    const nb3 = mk2();
    await so2.sendOutgoing({ bot: nb3, target: tgt, text: '<qqbot-at-user id="U_FAKE" /> 你好', config: {} });
    const c3 = String(nb3.sent[0]?.content || '');
    ok('伪造 @ 被清理', /你好/.test(c3) && !/qqbot-at-user/.test(c3), JSON.stringify(c3.slice(0, 40)));
    // 空文本不发送
    const nb4 = mk2();
    const r4 = await so2.sendOutgoing({ bot: nb4, target: tgt, text: '   ', config: {} });
    ok('空文本不发', nb4.sent.length === 0 && r4.sent === 0);
    // 分条：短文本一条；超长按 bytes 切但单条不超上限
    const nb5 = mk2();
    await so2.sendOutgoing({ bot: nb5, target: tgt, text: 'a'.repeat(9000), config: { textChunkBytes: 1000, messageSplitMax: 4 } });
    ok('超长分条且不超平台上限', nb5.sent.length >= 2 && nb5.sent.every((m) => Buffer.byteLength(String(m.content || '')) <= 3500), 'chunks=' + nb5.sent.length);
    // 引用只在第一条带上
    const nb6 = mk2();
    const ref = { message_id: 'REF_MSG' };
    await so2.sendOutgoing({ bot: nb6, target: { ...tgt, replyStyle: { messageReference: ref } }, text: 'b'.repeat(9000), config: { textChunkBytes: 1000, messageSplitMax: 4 } });
    ok('引用只带第一条', nb6.sent.length >= 2 && nb6.sent[0].messageReference !== undefined && nb6.sent[1].messageReference === undefined, 'n=' + nb6.sent.length);
  }

  // ── ⑦ 出站发送链路（真实 send-out + OutboundBuffer + 按钮回调）──
  console.log('\n⑦ 出站发送与按钮链路');
  const so = await import(NEW + '/lib/transport/send-out.js');
  const ob = await import(NEW + '/lib/transport/outbound-buffer.js');
  const pc = await import(NEW + '/lib/features/play-channel.js');
  const bu = await import(NEW + '/lib/features/button-utils.js');
  const mkBot = () => ({ sent: [], async send(p) { this.sent.push(p); return { id: 'r1', ext_info: { ref_idx: 'REF1' } }; } });
  const target = { scope: 'group', targetId: 'G_E2E', displayName: '' };
  const bot = mkBot();
  await so.sendOutgoing({ bot, target, text: '第一行\n第二行', config: { replyFormat: 'text' }, tag: 'e2e' });
  ok('发出一条文本', bot.sent.length === 1 && bot.sent[0].msgType === 0 && String(bot.sent[0].content).includes('第一行'), 'msgType=' + JSON.stringify(bot.sent[0]?.msgType));
  const botMd = mkBot();
  await so.sendOutgoing({ bot: botMd, target, text: '## 标题', config: { replyFormat: 'markdown' }, tag: 'e2e' });
  ok('markdown 格式透传', botMd.sent.length === 1 && botMd.sent[0].msgType === 2 && String(botMd.sent[0].markdown?.content).includes('标题'), 'msgType=' + JSON.stringify(botMd.sent[0]?.msgType));
  const botCard = mkBot();
  await so.sendOutgoing({ bot: botCard, target, text: '卡片\n正文', config: { replyFormat: 'text' }, keyboard: { content: { rows: [] } }, tag: 'e2e' });
  ok('带按钮强制 markdown', botCard.sent.length === 1 && botCard.sent[0].msgType === 2 && botCard.sent[0].keyboard !== undefined, 'kb=' + Boolean(botCard.sent[0]?.keyboard));
  // 流式关闭时 OutboundBuffer.flush 仍能发出累积文本
  const b2 = mkBot();
  const buf = new ob.OutboundBuffer(target, b2, 4096, console, false, { replyFormat: 'text' });
  buf.append('缓冲文本');
  await buf.flush({ keyboard: undefined });
  ok('OutboundBuffer 非流式可发出', b2.sent.length >= 1 && b2.sent.some((m) => String(m.content || m.markdown?.content || '').includes('缓冲文本')), 'sent=' + b2.sent.length);
  // 按钮回调：t:cmd 走 base.findCommand；带参数按钮拆出 args
  let ranArgs = null;
  const baseStub = { config: {}, findCommand: (name) => (name === '掷骰' ? { run: async (c) => { ranArgs = c.args; return '🎲 结果'; } } : null), play: { actionOf: () => null } };
  const bot3 = mkBot();
  const ch = new pc.PlayChannel({ getBase: () => baseStub, getBot: () => bot3, logger: {} });
  const handled = ch.handleInteraction({ group_openid: 'G_E2E', group_member_openid: 'U1', id: 'evt1', data: { resolved: { button_data: bu.encodeButtonData({ t: 'cmd', c: '/掷骰 3d6' }) } } });
  await new Promise((r) => setTimeout(r, 150));
  ok('按钮触发命令并带参数', handled === true && ranArgs === '3d6', 'args=' + ranArgs);
  ok('按钮命令返回文本被发出', bot3.sent.length === 1 && String(bot3.sent[0].content || bot3.sent[0].markdown?.content || '').includes('结果'), 'sent=' + bot3.sent.length);
  ok('按钮回复带 @触发者', /qqbot-at-user/.test(String(bot3.sent[0]?.content || bot3.sent[0]?.markdown?.content || '')), 'mention');
  ok('按钮指向不存在的命令返回 false', new pc.PlayChannel({ getBase: () => baseStub, getBot: () => bot3, logger: {} }).handleInteraction({ group_openid: 'G_E2E', group_member_openid: 'U1', id: 'evt2', data: { resolved: { button_data: bu.encodeButtonData({ t: 'cmd', c: '/不存在' }) } } }) === false);

  console.log('\n════ 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ════');
  process.exit(fail === 0 ? 0 : 1);
})();
