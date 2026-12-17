/**
 * 端到端模拟：用真实的 inbound/prompt/mood 链路跑一条消息，验证新功能真的生效。
 * 不碰生产日志（BNN_DIAG_TEST=1）。
 */
process.env.BNN_DIAG_TEST = '1';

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

  console.log('\n════ 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ════');
  process.exit(fail === 0 ? 0 : 1);
})();
