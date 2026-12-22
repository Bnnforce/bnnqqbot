#!/usr/bin/env node
/**
 * config-behavior — 配置项端到端生效验证（可复跑）
 *
 * 每个断言都是「改配置 → 运行时函数的行为真的变了」，不是「配置文件里有这个键」。
 * 覆盖：分条、字节/字符上限、@ 样式、引用开关、回复判定、免@窗口、数据门禁、
 * 玩法门禁、模块总开关、回复格式。
 *
 *   node scripts/config-behavior.mjs
 *
 * 退出码：0 全部生效 / 1 有配置改了不生效。
 */
import { markTestProcess } from './lib/tmp-lifecycle.mjs';
markTestProcess();
const R = new URL('..', import.meta.url).pathname;
const problems = [];
const ok = (name, detail) => console.log('✓ ' + name.padEnd(30) + detail);
const bad = (name, detail) => { problems.push(name + '：' + detail); console.log('✗ ' + name.padEnd(30) + detail); };
const check = (name, cond, detail) => { if (cond) ok(name, detail); else bad(name, detail); };

console.log('== 配置项端到端生效验证（' + new Date().toISOString() + '）==');

// ── ① 分条与上限：send-out.splitOf ──
{
  const { splitOf } = await import(R + 'lib/transport/send-out.js');
  const off = splitOf({ messageSplit: false, messageSplitMax: 4, textChunkBytes: 1200 });
  check('messageSplit=false', off.maxMessages === 1 && off.maxBytes === 1200, 'maxMessages=' + off.maxMessages);
  const on = splitOf({ messageSplit: true, messageSplitMax: 2, textChunkBytes: 1200 });
  check('messageSplitMax=2', on.maxMessages === 2, 'maxMessages=' + on.maxMessages);
  const cap = splitOf({ messageSplitMax: 99, textChunkBytes: 99999 });
  check('textChunkBytes 上限', cap.maxBytes === 3500, 'maxBytes=' + cap.maxBytes);
  // textChunkLimit 是字符口径（×3 换算成字节），但有 512 字节下限（防切得过碎）
  const chars = splitOf({ textChunkLimit: 100 });
  check('textChunkLimit→字节换算', chars.maxBytes === 512, 'maxBytes=' + chars.maxBytes + '（300 字节被 512 下限托底）');
}

// ── ② @ 样式与引用开关：reply-style.replyStyleOf ──
{
  const { replyStyleOf, atTag } = await import(R + 'lib/base/reply-style.js');
  const atMsg = { kind: 'group', rawEventType: 'GROUP_AT_MESSAGE_CREATE', msgIdx: 'REF_IN' };
  const plainMsg = { kind: 'group', rawEventType: 'GROUP_MESSAGE_CREATE', msgIdx: 'REF_IN' };
  // 关掉引用（引用时不拼 @），单测 @ 样式本身
  const neu = replyStyleOf({ message: atMsg, senderId: 'USER1', config: { atStyle: 'new', quoteReply: false } });
  const legacy = replyStyleOf({ message: atMsg, senderId: 'USER1', config: { atStyle: 'legacy', quoteReply: false } });
  check('atStyle=new', neu.mentionPrefix.includes('<qqbot-at-user id="USER1"'), 'prefix=' + neu.mentionPrefix);
  check('atStyle=legacy', legacy.mentionPrefix === '<@USER1>', 'prefix=' + legacy.mentionPrefix);
  const noMention = replyStyleOf({ message: atMsg, senderId: 'USER1', config: { mentionReply: false, quoteReply: false } });
  check('mentionReply=false', noMention.mentionPrefix === '' && noMention.shouldMention === false, 'prefix=' + JSON.stringify(noMention.mentionPrefix));
  const quoted = replyStyleOf({ message: plainMsg, senderId: 'USER1', config: { quoteReply: true } });
  const notQuoted = replyStyleOf({ message: plainMsg, senderId: 'USER1', config: { quoteReply: false } });
  check('quoteReply=true → 引用本条', quoted.messageReference?.message_id === 'REF_IN', 'ref=' + JSON.stringify(quoted.messageReference));
  check('quoteReply=false → 不引用', notQuoted.messageReference === undefined, 'ref=' + JSON.stringify(notQuoted.messageReference));
  // 带引用时不拼 @（平台不解析引用消息里的 @ 标签，会显示成文本）
  const both = replyStyleOf({ message: atMsg, senderId: 'USER1', config: { quoteReply: true } });
  check('引用时不拼 @', both.messageReference?.message_id === 'REF_IN' && both.mentionPrefix === '', 'mention=' + JSON.stringify(both.mentionPrefix));
}

// ── ③ 免@窗口：followupEnabled ──
{
  const { createFollowupWindow } = await import(R + 'lib/middleware/followup-window.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const off = createFollowupWindow({ logger: quiet, config: { enabled: false } });
  const ctx = { message: { groupOpenid: 'G1', author: { id: 'U1' }, content: '<qqbot-at-user id="x" />' }, state: { mention: { wasMentioned: true } } };
  await off.middleware(ctx, async () => {});
  check('followupEnabled=false', off.isImplicitMention(ctx) === false, 'isImplicitMention=false');
  const on = createFollowupWindow({ logger: quiet, config: { enabled: true, maxTurns: 2 } });
  await on.middleware(ctx, async () => {});
  check('followupEnabled=true', on.isImplicitMention(ctx) === true, 'isImplicitMention=true');
}

// ── ④ 数据写入 / 玩法门禁 ──
{
  const { canWrite } = await import(R + 'lib/base/policy.js');
  const { canPlaySelf } = await import(R + 'lib/base/points.js');
  const entry = { writable: 'owner' };
  const reg = canWrite({ entry, requestedBy: 'U1', ownerIds: ['U1'], rules: { 'gates.data': 'registry' } });
  const denied = canWrite({ entry, requestedBy: 'U2', ownerIds: ['U1'], rules: { 'gates.data': 'registry' } });
  const ownerOnly = canWrite({ entry, requestedBy: 'U2', ownerIds: ['U1'], rules: { 'gates.data': 'owner' } });
  const off = canWrite({ entry, requestedBy: 'U2', ownerIds: ['U1'], rules: { 'gates.data': 'off' } });
  check('gates.data=registry', reg.allowed === true && denied.allowed === false, '自写=' + reg.allowed + ' 他人=' + denied.allowed);
  check('gates.data=owner', ownerOnly.allowed === false, '非主人=' + ownerOnly.allowed);
  check('gates.data=off', off.allowed === true, '任何人=' + off.allowed);

  const deps = (rules) => ({ rules: () => rules, ownerIds: () => ['OWNER'], registry: { kinds: { points: { writable: 'self' } } }, config: {} });
  const self = canPlaySelf(deps({ 'gates.play': 'self' }), 'U1', 'U1');
  const selfOther = canPlaySelf(deps({ 'gates.play': 'self' }), 'U1', 'U2');
  const proxy = canPlaySelf(deps({ 'gates.play': 'owner_proxy' }), 'U1', 'OWNER');
  const anyone = canPlaySelf(deps({ 'gates.play': 'anyone' }), 'U1', 'U2');
  check('gates.play=self', self.allowed === true && selfOther.allowed === false, '自己=' + self.allowed + ' 他人=' + selfOther.allowed);
  check('gates.play=owner_proxy', proxy.allowed === true, '主人代玩=' + proxy.allowed);
  check('gates.play=anyone', anyone.allowed === true, '任何人=' + anyone.allowed);
}

// ── ⑤ @ 回敬开关 & 回复格式 ──
{
  const { sendOutgoing } = await import(R + 'lib/transport/send-out.js');
  const calls = [];
  const bot = { send: async (p) => { calls.push(p); return {}; } };
  const target = { scope: 'group', targetId: 'G', msgId: 'M' };
  await sendOutgoing({ bot, target, text: '你好', config: { replyFormat: 'text', messageSplit: false } });
  await sendOutgoing({ bot, target, text: '你好', config: { replyFormat: 'markdown', messageSplit: false } });
  const textCall = calls[0] || {};
  const mdCall = calls[1] || {};
  check('replyFormat=text', textCall.msgType === 0 && typeof textCall.content === 'string', 'msgType=' + textCall.msgType);
  check('replyFormat=markdown', mdCall.msgType === 2 && Boolean(mdCall.markdown), 'msgType=' + mdCall.msgType);
}

// ── ⑥ 模块总开关：modulesEnabled=false ──
{
  const { mkdtempSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const { join } = await import('node:path');
  const { initModules } = await import(R + 'lib/modules/index.js');
  const ws = mkdtempSync(join(os.tmpdir(), 'bnn-cfgb-'));
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const off = await initModules({ workspace: ws, logger: quiet, config: { modulesEnabled: false } });
  check('modulesEnabled=false', off.loaded.length === 0, 'loaded=' + off.loaded.length);
  rmSync(ws, { recursive: true, force: true });
}


// ── ⑦ 思考强度（reasoningEffort）端到端 ──
{
  const { callText } = await import(R + 'lib/base/llm.js');
  const { ModelResolver } = await import(R + 'lib/model/model-resolver.js');
  const { createModelOptionsProvider } = await import(R + 'lib/runtime/model-options.js');

  // ① callText 把 effort 透传给宿主 GenerateOptions
  let captured = null;
  const fakeLlm = {
    listProviders: () => [],
    stream: async function* (options) { captured = options; },
  };
  await callText({ llm: fakeLlm, provider: 'pi-ai', model: 'demo', user: 'hi', reasoningEffort: 'high' });
  check('callText 透传思考强度', captured && captured.reasoningEffort === 'high', captured ? JSON.stringify(captured.reasoningEffort) : 'no options');

  // ② 不配 effort 时不塞默认值（跟随模型默认）
  captured = null;
  await callText({ llm: fakeLlm, provider: 'pi-ai', model: 'demo', user: 'hi' });
  check('未配置时不强塞 effort', captured && captured.reasoningEffort === undefined, String(captured && captured.reasoningEffort));

  // ③ ModelResolver：默认路由合并配置 effort；/model 切换保留 effort
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const fakeCtx = { get: () => undefined };
  const resolver = new ModelResolver(fakeCtx, { provider: 'pi-ai', model: 'demo', reasoningEffort: 'medium', debug: false }, quiet);
  const route = resolver.getEffectiveRoute('group:G1');
  check('默认路由带思考强度', route && route.reasoningEffort === 'medium', JSON.stringify(route));
  resolver.setOverride('group:G1', { provider: 'other', model: 'm2' });
  const switched = resolver.getEffectiveRoute('group:G1');
  check('/model 切换保留强度', switched && switched.provider === 'other' && switched.reasoningEffort === 'medium', JSON.stringify(switched));
  check('无配置时不带 effort', (() => { const r2 = new ModelResolver(fakeCtx, { provider: 'p', model: 'm', debug: false }, quiet).getEffectiveRoute('k'); return r2 && r2.reasoningEffort === undefined; })(), 'undefined');

  // ④ 模型目录里的思考强度透出到面板候选
  const fakeOptionsCtx = {
    get: (name) => (name === 'llm'
      ? {
          listProviders: () => ['pi-ai'],
          listModels: async () => [{ id: 'demo', name: 'Demo', reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }] } }],
        }
      : undefined),
  };
  const provider = createModelOptionsProvider(fakeOptionsCtx, quiet);
  const models = await provider.models('pi-ai');
  const m = models.find((x) => x.id === 'demo');
  check('目录透出思考强度', Boolean(m && m.reasoning && m.reasoning.efforts.length === 2 && m.reasoning.defaultEffort === 'low'), JSON.stringify(m && m.reasoning).slice(0, 80));
}


// ── ⑧ 工具开关（toolsRead/toolsWrite/toolsPlay）真的按类跳过注册 ──
{
  const { registerAllTools } = await import(R + 'lib/base/tools/register.js');
  const mkReg = () => { const names = []; return { names, register: (d) => { names.push(d.name); return () => {}; } }; };
  const tools = [
    { name: 'read_memory', description: '', run: () => ({ ok: true }) },
    { name: 'write_memory', description: '', run: () => ({ ok: true }) },
    { name: 'play_dice', description: '', run: () => ({ ok: true }) },
  ];
  const all = mkReg();
  registerAllTools({ toolsRegistry: all, deps: {}, moduleTools: tools, logger: { warn() {}, info() {} } });
  check('工具全开', all.names.length === 3, all.names.join(','));
  const noRead = mkReg();
  registerAllTools({ toolsRegistry: noRead, deps: {}, moduleTools: tools, logger: { warn() {}, info() {} }, allow: { read: false } });
  check('toolsRead=false', !noRead.names.includes('read_memory') && noRead.names.length === 2, noRead.names.join(','));
  const noWrite = mkReg();
  registerAllTools({ toolsRegistry: noWrite, deps: {}, moduleTools: tools, logger: { warn() {}, info() {} }, allow: { write: false } });
  check('toolsWrite=false', !noWrite.names.includes('write_memory') && noWrite.names.length === 2, noWrite.names.join(','));
  const noPlay = mkReg();
  registerAllTools({ toolsRegistry: noPlay, deps: {}, moduleTools: tools, logger: { warn() {}, info() {} }, allow: { play: false } });
  check('toolsPlay=false', !noPlay.names.includes('play_dice') && noPlay.names.length === 2, noPlay.names.join(','));
}

// ── ⑨ replyGate 三种取值 → 提示文本真的不同 ──
{
  const { buildRulesText } = await import(R + 'lib/prompt/rules.js');
  const all = buildRulesText('all', false, undefined);
  const mention = buildRulesText('mention', false, undefined);
  const smart = buildRulesText('smart', false, undefined);
  check('replyGate=all 无沉默出口', !/\[\[NOREPLY\]\]/.test(all), all.length + ' B');
  check('replyGate=mention 无沉默出口', !/\[\[NOREPLY\]\]/.test(mention), mention.length + ' B');
  check('replyGate=smart 有沉默出口', /\[\[NOREPLY\]\]/.test(smart) && /什么时候该回复/.test(smart), smart.length + ' B');
  // 规则层统一后：smart 不再按人格规则分叉（旧 hasPersonaRules=true 输出与 false 完全相同）
  const smartWithRules = buildRulesText('smart', true, undefined);
  check('smart 输出与人格规则无关', smartWithRules === smart && /\[\[NOREPLY\]\]/.test(smartWithRules) && /什么时候该回复/.test(smartWithRules), smartWithRules.length + ' B');
}

// ── ⑩ 追问窗口参数（followupWindowMin / followupMaxTurns）真生效 ──
{
  const { createFollowupWindow } = await import(R + 'lib/middleware/followup-window.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const ctx = { message: { groupOpenid: 'G2', author: { id: 'U2' }, content: '' }, state: { mention: { wasMentioned: true } } };
  // maxTurns=0：@ 一次后不再续聊（窗口内也不给）
  const zero = createFollowupWindow({ logger: quiet, config: { enabled: true, windowMin: 5, maxTurns: 0 } });
  await zero.middleware(ctx, async () => {});
  check('followupMaxTurns=0 不续聊', zero.isImplicitMention(ctx) === false, 'isImplicitMention=false');
  // maxTurns=1：第一次续聊给，第二次不给
  const one = createFollowupWindow({ logger: quiet, config: { enabled: true, windowMin: 5, maxTurns: 1 } });
  await one.middleware(ctx, async () => {});
  const first = one.isImplicitMention(ctx);
  const second = one.isImplicitMention(ctx);
  check('followupMaxTurns=1 只续一轮', first === true && second === false, 'first=' + first + ' second=' + second);
  // windowMin 是「分钟」，schema 最小 1：0 会被 || 5 兜成 5 分钟（不是立即过期），这里验证下限行为
  const zeroMin = createFollowupWindow({ logger: quiet, config: { enabled: true, windowMin: 0, maxTurns: 5 } });
  await zeroMin.middleware(ctx, async () => {});
  check('followupWindowMin=0 按默认 5 分钟', zeroMin.isImplicitMention(ctx) === true, 'isImplicitMention=' + zeroMin.isImplicitMention(ctx));
}

// ── ⑪ callText 瞬时传输失败重试一次（llm.call-fail 真机出现过 transport failed）──
{
  const { callText } = await import(R + 'lib/base/llm.js');
  let calls = 0;
  const flaky = {
    listProviders: () => [],
    stream: async function* () {
      calls += 1;
      if (calls === 1) {
        // 模拟宿主 finish=error（DeepSeek Messages transport failed）
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'DeepSeek Messages transport failed' } } };
        return;
      }
      yield { type: 'text-delta', index: 0, text: '重试成功' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const rr = await callText({ llm: flaky, provider: 'p', model: 'm', user: 'hi', source: 'cfg-test' });
  check('传输失败重试一次', calls === 2 && rr.ok === true && rr.text === '重试成功', 'calls=' + calls + ' text=' + String(rr.text || '').slice(0, 20));
  // 非瞬时错误不重试（EMPTY 重试只会白花钱）
  let calls2 = 0;
  const emptyLlm = { listProviders: () => [], stream: async function* () { calls2 += 1; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const r2 = await callText({ llm: emptyLlm, provider: 'p', model: 'm', user: 'hi' });
  check('EMPTY 不重试', calls2 === 1 && r2.ok === false && r2.error === 'EMPTY', 'calls=' + calls2 + ' err=' + r2.error);
  // 空 prompt 直接拒（不发请求、不报宿主 messages 错）
  let calls3 = 0;
  const emptyPromptLlm = { listProviders: () => [], stream: async function* () { calls3 += 1; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const r3 = await callText({ llm: emptyPromptLlm, provider: 'p', model: 'm', user: '   ' });
  check('空 prompt 不发请求', calls3 === 0 && r3.ok === false && r3.error === 'EMPTY_PROMPT', 'calls=' + calls3 + ' err=' + r3.error);
}
console.log('== 结论 ==');
if (problems.length === 0) {
  console.log('✓ 全部配置项端到端生效');
  process.exit(0);
}
console.log('✗ 有配置项未生效：');
for (const p of problems) console.log('  - ' + p);
process.exit(1);
