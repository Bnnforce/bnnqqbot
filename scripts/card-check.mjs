/**
 * 卡片发送链路回归测试。
 *
 * 背景：2026-12-16 群里实测「B 站卡片一次都发不出来，只有文字」。
 * 根因是提示词写了「不要加 share，卡片由系统统一发」，但模块层根本发不了
 * （逛的时候还没看视频，拿不到卡片需要的元数据）——两条路都断了。
 *
 * 这个脚本用 mock bot 验证真实发送链路：buildCard → sendCard → bot.send，
 * 断言 msg_type=8、字段长度合规、去重生效。
 */
process.env.BNN_DIAG_TEST = '1';

const NEW = new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓', n, d || ''); } else { fail++; console.log('  ✗', n, d || ''); } };

(async () => {
  console.log('════ 卡片发送链路 ════\n');
  const { buildCard, sendCard } = await import(NEW + 'lib/roam/card.mjs');

  // ── ① buildCard 产物合规 ──
  console.log('① buildCard');
  const meta = {
    bvid: 'BV1gfxpzaE9V', title: '萌猫大集合 😻', author: '喵星cat人',
    duration: 738, cover: 'https://i0.hdslb.com/bfs/archive/abc.jpg', desc: '猫咪日常合集',
  };
  const built = buildCard(meta, { text: '这个真的太好笑了' });
  ok('buildCard 成功', built.ok === true, built.reason || '');
  ok('有 title', Boolean(built.card?.title));
  ok('有 url 且是 B 站链接', /bilibili\.com\/video\/BV/.test(built.card?.url || ''));
  ok('有封面 pic_url', Boolean(built.card?.pic_url));
  ok('封面已压缩（@480w_270h）', /@\d+w_\d+h/.test(built.card?.pic_url || ''));
  ok('封面是 https', /^https:\/\//.test(built.card?.pic_url || ''));
  ok('title ≤ 50', String(built.card?.title || '').length <= 50);
  ok('description ≤ 200', String(built.card?.description || '').length <= 200);

  // ── ② sendCard 真的调用 bot.send 且格式正确 ──
  console.log('\n② sendCard（mock bot）');
  const sent = [];
  const fakeBot = { send: async (o) => { sent.push(o); return { ok: true }; } };
  const target = { scope: 'group', targetId: 'D227D378030BB321215B8526BE90F513', msgId: 'msg-1' };
  const r1 = await sendCard(null, { bot: fakeBot, target, gid: target.targetId }, built.card);
  ok('发送成功', r1.ok === true, r1.reason || '');
  ok('bot.send 被调用', sent.length === 1, '调了 ' + sent.length + ' 次');
  const p = sent[0] || {};
  // 官方文档（bot.qq.com message/type/overview）：发送侧只有 0/2/3/7；
  // ark(3) 群聊发❌、embed(4) 群聊❌、tuwen(8) 不在列表里。
  // 实测印证：embed 返回成功但群里静默不显示。所以群聊唯一可用 = Markdown(2)。
  ok('msgType = 2（Markdown，群聊唯一可用）', p.msgType === 2, String(p.msgType));
  ok('带 markdown.content', Boolean(p.markdown?.content));
  const mdText = String(p.markdown?.content || '');
  ok('含封面图语法 ![...](...)', /!\[[^\]]*\]\(https?:\/\//.test(mdText));
  ok('封面尺寸语法 #480px #270px', /#\d+px #\d+px/.test(mdText));
  ok('含可点标题 [title](url)', /\*\*\[[^\]]+\]\(https?:\/\//.test(mdText));
  ok('带被动回复锚点 msgId', p.target?.msgId === 'msg-1');

  // ── ③ 去重：同群同视频 30 分钟内只发一张 ──
  console.log('\n③ 去重');
  const r2 = await sendCard(null, { bot: fakeBot, target, gid: target.targetId }, built.card);
  ok('第二次被去重拦下', r2.ok === false && r2.reason === 'duplicate', r2.reason || '');
  ok('去重时没有再调 bot.send', sent.length === 1, '仍是 ' + sent.length + ' 次');

  // ── ④ 不同群不互相影响 ──
  console.log('\n④ 不同群互不影响');
  const otherTarget = { scope: 'group', targetId: '688E3805510AD91D9276932A301A9747', msgId: 'msg-2' };
  const r3 = await sendCard(null, { bot: fakeBot, target: otherTarget, gid: otherTarget.targetId }, built.card);
  ok('另一个群能正常发', r3.ok === true && sent.length === 2, r3.reason || '');

  // ── ⑤ 缺 bot / 缺卡片时必须 fail-soft，不抛 ──
  console.log('\n⑤ 降级安全');
  const r4 = await sendCard(null, { bot: null, target, gid: target.targetId }, built.card);
  ok('bot 缺失时返回失败而非抛错', r4.ok === false);
  const r5 = await sendCard(null, { bot: fakeBot, target, gid: target.targetId }, null);
  ok('卡片缺失时返回失败而非抛错', r5.ok === false);

  console.log('\n════ 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ════');
  process.exit(fail === 0 ? 0 : 1);
})();
