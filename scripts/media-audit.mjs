#!/usr/bin/env node
/**
 * media-audit — 媒体/附件全链路验证（可复跑）
 *
 * 覆盖：扩展名分类 → 对应发送器、路径白名单（媒体目录/工作区/extraRoots/拒绝越界）、
 * 文件不存在降级、交付物单轮上限与失败聚合提示、媒体缓存 TTL 清理、附件下载拒绝非图/语音策略。
 *
 *   node scripts/media-audit.mjs
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const { mkdtempSync, mkdirSync, writeFileSync, existsSync, utimesSync, rmSync } = await import('node:fs');
const os = await import('node:os');
const { join } = await import('node:path');
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(34) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(34) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };

console.log('== 媒体/附件链路验证（' + new Date().toISOString() + '）==');
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const tmp = mkdtempSync(join(os.tmpdir(), 'bnn-media-'));

// ── ① 扩展名分类 → 发送器 ──
{
  const { sendMediaFile } = await import(R + 'lib/media/send-media.js');
  const calls = [];
  const bot = {
    sendImage: async () => { calls.push('image'); return { upload: { file_uuid: 'u1' } }; },
    sendVideo: async () => { calls.push('video'); return { upload: {} }; },
    sendVoice: async () => { calls.push('voice'); return { upload: {} }; },
    sendFile: async () => { calls.push('file'); return { upload: {} }; },
  };
  const target = { scope: 'c2c', targetId: 'U1' };
  const cases = [
    ['a.png', 'image'], ['b.gif', 'image'], ['c.mp4', 'video'],
    ['d.mov', 'file'], ['e.mkv', 'file'],
    ['f.mp3', 'voice'], ['g.silk', 'voice'], ['h.aac', 'file'], ['i.zip', 'file'],
  ];
  const wrong = [];
  for (const [name, want] of cases) {
    const p = join(tmp, name);
    writeFileSync(p, 'x');
    calls.length = 0;
    const r = await sendMediaFile(bot, target, p);
    if (r.outcome !== 'sent' || calls[0] !== want) wrong.push(name + '→' + (calls[0] || r.outcome) + '(期望 ' + want + ')');
  }
  check('扩展名分类正确', wrong.length === 0, wrong.length ? wrong.slice(0, 3).join('，') : cases.length + ' 个样本全对（视频仅 mp4）');
  // 不存在 → missing（不抛错）
  const miss = await sendMediaFile(bot, target, join(tmp, 'nope.png'));
  check('文件不存在降级', miss.outcome === 'missing', JSON.stringify(miss));
}

// ── ② 路径白名单 ──
{
  const { isPathAllowed } = await import(R + 'lib/media/send-media.js');
  const { MEDIA_ROOT } = await import(R + 'lib/media/media-cleaner.js');
  const cwd = join(tmp, 'ws');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(cwd, 'f.txt'), 'x');
  const extra = join(tmp, 'shared');
  mkdirSync(extra, { recursive: true });
  writeFileSync(join(extra, 'g.txt'), 'x');
  const cfg = { restrictPaths: true, extraRoots: [extra] };
  const insideWs = isPathAllowed(join(cwd, 'f.txt'), cfg, cwd);
  const insideMedia = isPathAllowed(join(MEDIA_ROOT, 'x.png'), cfg, cwd);
  const insideExtra = isPathAllowed(join(extra, 'g.txt'), cfg, cwd);
  const outside = isPathAllowed('/etc/passwd', cfg, cwd);
  const loose = isPathAllowed('/etc/passwd', { restrictPaths: false, extraRoots: [] }, cwd);
  check('白名单：工作区/媒体/extraRoots 放行', insideWs && insideMedia && insideExtra, [insideWs, insideMedia, insideExtra].join(','));
  check('白名单：越界拒绝', outside === false, '/etc/passwd → ' + outside);
  check('restrictPaths=false 放行', loose === true, '/etc/passwd → ' + loose);
}

// ── ③ 交付物：单轮上限 + 失败聚合为一条文字提示 ──
{
  const { DeliverablesDeliverer } = await import(R + 'lib/transport/deliverables.js');
  const sent = [];
  const sender = { send: async (p) => { sent.push(p); return {}; }, sendMarkdown: async () => ({}) };
  const mediaCalls = [];
  const mediaBot = {
    sendImage: async () => ({ upload: {} }), sendVideo: async () => ({ upload: {} }),
    sendVoice: async () => ({ upload: {} }), sendFile: async () => ({ upload: {} }),
  };
  for (const m of ['sendImage', 'sendVideo', 'sendVoice', 'sendFile']) {
    const original = mediaBot[m];
    mediaBot[m] = async (...a) => { mediaCalls.push(m); return original(...a); };
  }
  // 交付用例需要的文件必须真实存在（a/b/c 都建出来）
  for (const n of ['a.png', 'b.png', 'c.png']) writeFileSync(join(tmp, n), 'x');
  const cfg = { cwd: tmp, sendFile: { restrictPaths: true, extraRoots: [], maxFiles: 2 } };
  const d = new DeliverablesDeliverer(sender, mediaBot, cfg, quiet);
  const files = [
    { path: join(tmp, 'a.png') },
    { path: join(tmp, 'b.png') },
    { path: join(tmp, 'c.png') },              // 超出上限
    { path: '/etc/passwd' },                    // 越界
    { path: join(tmp, 'missing.png') },         // 不存在
  ];
  await d.deliver({ scope: 'group', targetId: 'G1', msgId: 'M1' }, files);
  const text = sent.map((p) => String(p.content ?? '')).join('\n');
  check('交付物单轮上限', mediaCalls.length === 2, '单轮上限 2，实际调用 ' + mediaCalls.length);
  check('交付物失败聚合提示', /未能直接发送/.test(text), text.slice(0, 40) || '没有聚合提示');
  check('聚合提示含真实原因', /超出单轮投递上限/.test(text) && /路径不在允许范围/.test(text) && /文件不存在/.test(text), [ /超出单轮投递上限/.test(text), /路径不在允许范围/.test(text), /文件不存在/.test(text) ].join(','));
}

// ── ④ 媒体缓存 TTL 清理 ──
{
  const { cleanupExpiredMedia, MEDIA_ROOT } = await import(R + 'lib/media/media-cleaner.js');
  mkdirSync(MEDIA_ROOT, { recursive: true });
  const oldFile = join(MEDIA_ROOT, '__audit_old_' + process.pid + '.png');
  const freshFile = join(MEDIA_ROOT, '__audit_fresh_' + process.pid + '.png');
  writeFileSync(oldFile, 'x');
  writeFileSync(freshFile, 'x');
  const old = new Date(Date.now() - 48 * 3600 * 1000);
  try { utimesSync(oldFile, old, old); } catch { /* ignore */ }
  try {
    await cleanupExpiredMedia(1, quiet);
    check('媒体缓存 TTL 清理', !existsSync(oldFile) && existsSync(freshFile), '48h 前删除=' + !existsSync(oldFile) + ' / 新文件保留=' + existsSync(freshFile));
  } catch (e) {
    bad('媒体缓存 TTL 清理', String(e && e.message));
  } finally {
    try { rmSync(oldFile, { force: true }); rmSync(freshFile, { force: true }); } catch { /* ignore */ }
  }
}

// ── ⑤ 附件下载：非 HTTPS / 私网地址拒绝（与安全审计一致，这里覆盖「媒体链路」视角）──
{
  const { downloadMediaAttachments } = await import(R + 'lib/transport/attachment.js');
  const out = await downloadMediaAttachments([
    { url: 'http://example.com/x.png', content_type: 'image/png', filename: 'x.png', size: 10 },
    { url: 'https://127.0.0.1/x.png', content_type: 'image/png', filename: 'y.png', size: 10 },
  ], { enabled: true, maxMB: 1 }, quiet);
  check('附件下载拒绝不安全 URL', Array.isArray(out) && out.length === 0, '2 个不安全 URL 未落盘');
}

rmSync(tmp, { recursive: true, force: true });
console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 媒体链路验证通过：分类/白名单/降级/交付上限/缓存清理/附件下载策略');
  process.exit(0);
}
for (const p of problems) console.log('  - ' + p);
process.exit(1);
