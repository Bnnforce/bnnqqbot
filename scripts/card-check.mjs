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
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();

const NEW = new URL('..', import.meta.url).pathname;
let pass = 0, fail = 0;
const ok = (n, c, d) => { if (c) { pass++; console.log('  ✓', n, d || ''); } else { fail++; console.log('  ✗', n, d || ''); } };

(async () => {
  console.log('════ 卡片发送链路 ════\n');
  // 卡片的组装/去重/降级在 misc-roam 模块；发送能力（官方卡片/正文）由基础层注入
  const { buildCard, sendCard } = await import(NEW + 'modules/misc-pack/engines/misc-roam/lib/card.mjs');
  const { setCaps } = await import(NEW + 'modules/misc-pack/engines/misc-roam/lib/caps.mjs');
  const { sendCardMessage } = await import(NEW + 'lib/transport/card-out.js');
  const { sendOutgoing } = await import(NEW + 'lib/transport/send-out.js');
  setCaps({ sendCardMessage, sendOutgoing, groupActivity: {} });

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
  const target = { scope: 'group', targetId: 'FEDCBA9876543210FEDCBA9876543210', msgId: 'msg-1' };
  const r1 = await sendCard(null, { bot: fakeBot, target, gid: target.targetId }, built.card);
  ok('发送成功', r1.ok === true, r1.reason || '');
  ok('bot.send 被调用', sent.length === 1, '调了 ' + sent.length + ' 次');
  const p = sent[0] || {};
  // 实测（2026-12-16 真实群，带真实封面 URL）：
  //   tuwen(8) ✓ 带「哔哩哔哩」来源角标 —— 唯一能出角标的形态
  //   ark(3) 主动 ✓ 但 23 号模板只有文本列表、没有图片槽位
  //   markdown(2) ✓ 带封面（降级）
  //   embed(4) ✗ 群聊不显示、tuwen 用 404 假封面会「图片转存失败」
  ok('msgType = 8（tuwen，带来源角标）', p.msgType === 8, String(p.msgType));
  ok('card.type = tuwen', p.extra?.card?.type === 'tuwen');
  ok('tuwen 走被动回复（带 msgId，不吃主动配额）', p.target?.msgId === 'msg-1');
  ok('tuwen content 含 title/description/url/pic_url',
     ['title', 'description', 'url', 'pic_url'].every((k) => k in (p.extra?.card?.content || {})));
  ok('tuwen 封面走压缩（@480w_270h）', /@\d+w_\d+h/.test(p.extra?.card?.content?.pic_url || ''));
  // ⚠️ 绝不能带 audio_url（哪怕空字符串）—— QQ 会报
  //    "请求参数 card.content.audio_url 无效" 拒掉整个 tuwen，
  //    然后降级 ark（无封面、无角标）。这是 2.3.11 之前的真实事故。
  ok('tuwen 不含 audio_url 字段', !('audio_url' in (p.extra?.card?.content || {})));

  // ── ③ 去重：同群同视频 30 分钟内只发一张 ──
  console.log('\n③ 去重');
  const r2 = await sendCard(null, { bot: fakeBot, target, gid: target.targetId }, built.card);
  ok('第二次被去重拦下', r2.ok === false && r2.reason === 'duplicate', r2.reason || '');
  ok('去重时没有再调 bot.send', sent.length === 1, '仍是 ' + sent.length + ' 次');

  // ── ④ 不同群不互相影响 ──
  console.log('\n④ 不同群互不影响');
  const otherTarget = { scope: 'group', targetId: '0123456789ABCDEF0123456789ABCDEF', msgId: 'msg-2' };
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
