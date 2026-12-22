// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { markTestProcess } from '../lib/tmp-lifecycle.mjs';
markTestProcess();
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const TEST_HOME = mkdtempSync(join(tmpdir(), 'bnn-rules-home-'));
process.env.QQBOT_DATA_DIR = TEST_HOME;
const NEW = __REPO__;
let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };

const eng = await import(NEW + '/lib/rules/engine.js');
const st = await import(NEW + '/lib/rules/store.js');

// 1. 默认值 + 归一化 + 严格校验
{
  const def = eng.normalizeRules(undefined);
  ok('默认门禁 owner', def['gates.owner'] === 'owner');
  ok('默认 data registry', def['gates.data'] === 'registry');
  ok('默认 play self', def['gates.play'] === 'self');
  ok('默认 command config', def['gates.command'] === 'config');
  ok('默认 mute 10/43200', def['params.muteDefaultMinutes'] === 10 && def['params.muteMaxMinutes'] === 43200);
  ok('默认 recallAnchor true', def['params.recallAnchor'] === true);
  ok('默认 gateNotice true', def['prompt.gateNotice'] === true);
  const norm = eng.normalizeRules({ 'gates.owner': 'bad', 'gates.admin': 'yes', 'gates.play': 'anyone', unknown: 1 });
  ok('非法值回默认', norm['gates.owner'] === 'owner' && norm['gates.admin'] === true && norm['gates.play'] === 'anyone');
  ok('未知键丢弃', norm.unknown === undefined);
  let threw = 0;
  for (const [patch, label] of [
    [{ 'gates.owner': 'bad' }, '非法枚举'],
    [{ 'gates.owner': 'owner', nope: 1 }, '未知键'],
    [{ 'params.muteDefaultMinutes': 0 }, '低于下限'],
    [{ 'params.muteDefaultMinutes': 43201 }, '高于上限'],
    [{ 'params.muteDefaultMinutes': 1.5 }, '非整数'],
    [{ 'gates.admin': 'true' }, '非布尔'],
  ]) { try { eng.validateRulePatch(patch); } catch { threw++; } }
  ok('严格校验拒绝 6 种非法', threw === 6, String(threw));
  const merged = eng.mergeRules({ 'gates.owner': 'anyone' }, { 'gates.play': 'owner_proxy' });
  ok('合并保留未提交项', merged['gates.owner'] === 'anyone' && merged['gates.play'] === 'owner_proxy' && merged['gates.data'] === 'registry');
}

// 2. 门禁摘要 + 文档生成（与规则同源）
{
  const prompt = eng.buildGatePrompt(eng.normalizeRules(undefined));
  ok('摘要含管理门禁', /仅主人/.test(prompt) && /管理操作/.test(prompt));
  ok('摘要含玩法/数据/命令', /只能给自己玩/.test(prompt) && /按注册表/.test(prompt) && /斜杠命令/.test(prompt));
  const off = eng.buildGatePrompt(eng.normalizeRules({ 'prompt.gateNotice': false }));
  ok('关闭提示段后为空', off === '');
  const anyone = eng.buildGatePrompt(eng.normalizeRules({ 'gates.owner': 'anyone', 'gates.play': 'anyone' }));
  ok('门禁关闭反映到摘要', /任何人/.test(anyone) && /不限制/.test(anyone));
  const doc = eng.buildGateDoc(eng.normalizeRules(undefined));
  ok('文档含自动生成声明', /自动生成/.test(doc) && /当前生效值/.test(doc) && /代码强制点/.test(doc));
}

// 3. store：读写/校验/同步文档
{
  const dataRoot = mkdtempSync(join(tmpdir(), 'bnn-rules-data-'));
  const botRoot = mkdtempSync(join(tmpdir(), 'bnn-rules-bot-'));
  const repoRoot = mkdtempSync(join(tmpdir(), 'bnn-rules-repo-'));
  (await import('node:fs')).mkdirSync(join(repoRoot, 'docs'), { recursive: true });
  ok('缺失文件回默认', st.readRules(dataRoot)['gates.owner'] === 'owner');
  const save = st.saveRules({ dataRoot, botRoot, repoRoot, patch: { 'gates.play': 'owner_proxy', 'params.muteDefaultMinutes': 20 } });
  ok('保存成功', save.ok === true, JSON.stringify(save.error || ''));
  ok('同步两份文档', Array.isArray(save.synced) && save.synced.length === 2, JSON.stringify(save.synced));
  const botDoc = join(botRoot, '人格', '规则', '40-门禁规则.md');
  const repoDoc = join(repoRoot, 'docs', '门禁规则.md');
  ok('模型可见文档落盘', existsSync(botDoc) && /仅主人可代玩|主人可代玩/.test(readFileSync(botDoc, 'utf8')));
  ok('仓库文档落盘', existsSync(repoDoc));
  const re = st.readRules(dataRoot);
  ok('重读生效', re['gates.play'] === 'owner_proxy' && re['params.muteDefaultMinutes'] === 20);
  const bad = st.saveRules({ dataRoot, botRoot, repoRoot, patch: { 'gates.play': 'nope' } });
  ok('非法补丁不落盘', bad.ok === false && /gates\.play/.test(bad.error || ''), bad.error);
  ok('非法补丁后值不变', st.readRules(dataRoot)['gates.play'] === 'owner_proxy');
  // 损坏文件 → 默认
  const fs = await import('node:fs');
  fs.writeFileSync(join(dataRoot, 'config', 'rules.json'), '{bad json');
  st.clearRulesCache();
  ok('损坏文件回默认', st.readRules(dataRoot)['gates.owner'] === 'owner');
  rmSync(dataRoot, { recursive: true, force: true });
  rmSync(botRoot, { recursive: true, force: true });
  rmSync(repoRoot, { recursive: true, force: true });
}

// 4. 代码门禁：base / actor / policy / points / register
{
  const ws = mkdtempSync(join(tmpdir(), 'bnn-rules-ws-'));
  const { initBase } = await import(NEW + '/lib/base/index.js');
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['OWNER1'] } });
  ok('base.canManage 主人', b.canManage('OWNER1') === true);
  ok('base.canManage 非主人', b.canManage('OTHER') === false);
  ok('base.rules 默认值', b.rules()['gates.owner'] === 'owner');
  // 保存规则：gates.owner=anyone → canManage 放开
  const saved = b.saveRules({ 'gates.owner': 'anyone' });
  ok('base.saveRules 成功', saved.ok === true);
  ok('gates.owner=anyone 后 canManage 放开', b.canManage('OTHER') === true);
  ok('isOwner 身份事实不变', b.isOwner('OWNER1') === true && b.isOwner('OTHER') === false);
  // 改回
  b.saveRules({ 'gates.owner': 'owner' });
  ok('改回后 canManage 恢复', b.canManage('OTHER') === false);
  // 数据门禁
  const { canWrite } = await import(NEW + '/lib/base/policy.js');
  const entry = { writable: 'owner' };
  ok('数据门禁 registry：非主人拒', canWrite({ entry, requestedBy: 'OTHER', ownerIds: ['OWNER1'], rules: b.rules() }).allowed === false);
  ok('数据门禁 registry：主人放行', canWrite({ entry, requestedBy: 'OWNER1', ownerIds: ['OWNER1'], rules: b.rules() }).allowed === true);
  b.saveRules({ 'gates.data': 'owner' });
  ok('数据门禁 owner：群友加自己生日也拒', canWrite({ entry: { writable: 'owner_or_self' }, requestedBy: 'OTHER', ownerId: 'OTHER', ownerIds: ['OWNER1'], action: 'add', rules: b.rules() }).allowed === false);
  b.saveRules({ 'gates.data': 'off' });
  ok('数据门禁 off：群友可写', canWrite({ entry: { writable: 'owner' }, requestedBy: 'OTHER', ownerIds: ['OWNER1'], rules: b.rules() }).allowed === true);
  b.saveRules({ 'gates.data': 'registry' });
  // 玩法门禁
  const { canPlaySelf } = await import(NEW + '/lib/base/points.js');
  // 临时工作区没有 _registry.json：给 points 一个 self 条目（真实运行由注册表提供）
  const deps = { ...b.deps, registry: { kinds: { points: { writable: 'self' } } }, ownerIds: () => ['OWNER1'], rules: () => b.rules() };
  ok('玩法 self：只能给自己', canPlaySelf(deps, 'A', 'A').allowed === true && canPlaySelf(deps, 'A', 'B').allowed === false);
  b.saveRules({ 'gates.play': 'owner_proxy' });
  ok('玩法 owner_proxy：主人可代玩', canPlaySelf(deps, 'A', 'OWNER1').allowed === true && canPlaySelf(deps, 'A', 'B').allowed === false);
  b.saveRules({ 'gates.play': 'anyone' });
  ok('玩法 anyone：不限制', canPlaySelf(deps, 'A', 'B').allowed === true);
  b.saveRules({ 'gates.play': 'self' });
  // 提示词注入
  const { buildRulesText } = await import(NEW + '/lib/prompt/rules.js');
  const withGate = buildRulesText('smart', true, b.rules());
  ok('提示词带门禁摘要', /当前门禁/.test(withGate) && /仅主人/.test(withGate));
  const withoutGate = buildRulesText('smart', true, { ...b.rules(), 'prompt.gateNotice': false });
  ok('关闭后提示词无门禁摘要', !/当前门禁/.test(withoutGate) && /沉默怎么说/.test(withoutGate));
  rmSync(ws, { recursive: true, force: true });
}

// 5. 模块工具包装门禁（owner / play / self）
{
  const { wrapModuleTool } = await import(NEW + '/lib/base/tools/register.js');
  const rulesState = { rules: { 'gates.owner': 'owner', 'gates.play': 'self' } };
  const callers = { agent: null };
  const deps = {
    getCaller: () => callers.agent,
    isOwner: (id) => id === 'OWNER1',
    rules: () => rulesState.rules,
  };
  const ownerTool = wrapModuleTool({ name: 't_owner', description: '', run: () => ({ ok: true }), gate: 'owner', deps });
  const playTool = wrapModuleTool({ name: 't_play', description: '', run: () => ({ ok: true }), gate: 'play', deps });
  const selfTool = wrapModuleTool({ name: 't_self', description: '', run: () => ({ ok: true }), gate: 'self', deps });
  callers.agent = { senderId: 'OTHER' };
  ok('owner 门禁拒群友', (await ownerTool.execute({}, {})).kind === 'not_owner');
  callers.agent = { senderId: 'OWNER1' };
  ok('owner 门禁放主人', (await ownerTool.execute({}, {})).ok === true);
  callers.agent = { senderId: 'OTHER' };
  ok('play 门禁拒替别人', (await playTool.execute({ user_id: 'VICTIM' }, {})).kind === 'not_self');
  ok('play 门禁放自己', (await playTool.execute({ user_id: 'OTHER' }, {})).ok === true);
  rulesState.rules = { 'gates.owner': 'anyone', 'gates.play': 'owner_proxy' };
  ok('gates.owner=anyone 后 owner 门禁放开', (await ownerTool.execute({}, {})).ok === true);
  callers.agent = { senderId: 'OWNER1' };
  ok('owner_proxy 下主人可代玩', (await playTool.execute({ user_id: 'VICTIM' }, {})).ok === true);
  rulesState.rules = { 'gates.owner': 'owner', 'gates.play': 'anyone' };
  callers.agent = { senderId: 'OTHER' };
  ok('gates.play=anyone 后任何人可代玩', (await playTool.execute({ user_id: 'VICTIM' }, {})).ok === true);
  callers.agent = { system: true, senderId: '' };
  ok('系统回合拒', (await selfTool.execute({ user_id: 'X' }, {})).kind === 'no_caller');
  ok('无调用者拒', (await (() => { callers.agent = null; return selfTool.execute({ user_id: 'X' }, {}); })()).kind === 'no_caller');
}

// 6. 真实调用者优先（write 工具）：模型传 requested_by=主人 无效
{
  const { initBase } = await import(NEW + '/lib/base/index.js');
  const { setCaps: setMemCaps } = await import(NEW + '/modules/mem-pack/engines/mem-memory/lib/caps.mjs');
  const memKinds = await import(NEW + '/lib/base/kinds/memory.js');
  const memValid = await import(NEW + '/lib/base/valid.js');
  const memPolicy = await import(NEW + '/lib/base/policy.js');
  const memActor = await import(NEW + '/lib/base/tools/actor.js');
  const memRegistry = await import(NEW + '/lib/base/registry.js');
  setMemCaps({ kinds: { memory: memKinds }, valid: memValid, dataPolicy: memPolicy, actor: memActor, registry: memRegistry });
  const { makeWriteMemoryTool } = await import(NEW + '/modules/mem-pack/engines/mem-memory/lib/write-memory.mjs');
  const ws = mkdtempSync(join(tmpdir(), 'bnn-rules-ws2-'));
  const quiet = { info() {}, warn() {}, error() {}, debug() {} };
  const b = initBase({ workspace: ws, logger: quiet, config: { ownerIds: ['OWNER1'] } });
  const tool = makeWriteMemoryTool({ ...b.deps, getCaller: (a) => a?.caller ?? null, isOwner: (id) => b.isOwner(id), ownerIds: () => b.ownerIds(), rules: () => b.rules() });
  // 群友冒充主人：真实 caller=OTHER，requested_by=OWNER1 → 拒
  const spoof = await tool.execute({ group_id: '0123456789ABCDEF0123456789ABCDEF', text: '测试', requested_by: 'OWNER1' }, { agent: { caller: { senderId: 'OTHER', scope: 'group', targetId: '0123456789ABCDEF0123456789ABCDEF' } } });
  ok('冒充主人被拒', spoof.ok === false && /主人/.test(spoof.error || ''), JSON.stringify(spoof));
  // 系统回合：模型填 requested_by=主人 也无效
  let sysRes = null;
  try {
    sysRes = await tool.execute({ group_id: '0123456789ABCDEF0123456789ABCDEF', text: '测试', requested_by: 'OWNER1' }, { agent: { caller: { system: true, senderId: '' } } });
  } catch (e) { sysRes = { ok: false, error: String(e && e.message) }; }
  ok('系统回合不能写数据（即使 requested_by 填主人）', sysRes.ok === false, JSON.stringify(sysRes));
  // 真主人
  const real = await tool.execute({ group_id: '0123456789ABCDEF0123456789ABCDEF', text: '测试', requested_by: 'OTHER' }, { agent: { caller: { senderId: 'OWNER1', scope: 'group', targetId: '0123456789ABCDEF0123456789ABCDEF' } } });
  ok('真主人（即使 requested_by 写别人）放行', real.ok === true, JSON.stringify(real));
  rmSync(ws, { recursive: true, force: true });
}

// 7. 规则参数/开关在工具里真实生效（禁言默认/最长、撤回锚点、管理员预检）
{
  const { makeMuteTool, makeRecallTool } = await import(NEW + '/lib/base/tools/official-api.js');
  const { adminPreflight } = await import(NEW + '/lib/base/tools/actor.js');
  const rules = { 'gates.owner': 'owner', 'gates.admin': true, 'params.muteDefaultMinutes': 10, 'params.muteMaxMinutes': 43200, 'params.recallAnchor': true };
  const calls = [];
  const api = {
    adminCheck: async () => ({ known: true, isAdmin: true, canRemoveMember: true }),
    muteMembers: async (p) => { calls.push(p); return { ok: true, data: {} }; },
    recall: async (p) => { calls.push(p); return { ok: true, data: {} }; },
  };
  const deps = {
    getApi: () => api,
    getCaller: () => ({ senderId: 'OWNER1', scope: 'group', targetId: '0123456789ABCDEF0123456789ABCDEF' }),
    getLastMsgId: () => 'MSG-ANCHOR',
    isOwner: (id) => id === 'OWNER1',
    rules: () => rules,
  };
  const exec = { agent: {} };
  const mute = makeMuteTool(deps);
  // 默认 10 分钟
  await mute.execute({ member_ids: ['U1'], op: 'mute' }, exec);
  const c1 = calls[calls.length - 1];
  const mins1 = Math.round((c1.members[0].expireAt - Date.now()) / 60000);
  ok('禁言默认 10 分钟', mins1 === 10, String(mins1));
  // 规则改默认 20、最长 30 → 传 999 被压到 30
  rules['params.muteDefaultMinutes'] = 20; rules['params.muteMaxMinutes'] = 30;
  await mute.execute({ member_ids: ['U1'], op: 'mute' }, exec);
  const mins2 = Math.round((calls[calls.length - 1].members[0].expireAt - Date.now()) / 60000);
  ok('规则改禁言默认 20', mins2 === 20, String(mins2));
  await mute.execute({ member_ids: ['U1'], op: 'mute', minutes: 999 }, exec);
  const mins3 = Math.round((calls[calls.length - 1].members[0].expireAt - Date.now()) / 60000);
  ok('规则改禁言最长 30', mins3 === 30, String(mins3));
  // 撤回默认锚点
  const recall = makeRecallTool(deps);
  const rr1 = await recall.execute({}, exec);
  ok('撤回默认用本轮锚点', rr1.ok === true && rr1.messageId === 'MSG-ANCHOR', JSON.stringify(rr1));
  rules['params.recallAnchor'] = false;
  const rr2 = await recall.execute({}, exec);
  ok('关闭锚点后要求显式 message_id', rr2.ok === false && rr2.kind === 'no_anchor' && /关闭/.test(rr2.error || ''), JSON.stringify(rr2));
  const rr3 = await recall.execute({ message_id: 'EXPLICIT' }, exec);
  ok('显式 message_id 仍可撤回', rr3.ok === true && rr3.messageId === 'EXPLICIT');
  // 管理员预检开关：gates.admin=false 跳过预检（不调 adminCheck）
  let checks = 0;
  const api2 = { adminCheck: async () => { checks += 1; return { known: true, isAdmin: false }; } };
  rules['gates.admin'] = false;
  const pre1 = await adminPreflight(api2, 'G', 'admin', { rules: () => rules });
  ok('gates.admin=false 跳过预检', pre1.ok === true && pre1.skipped === true && checks === 0, JSON.stringify(pre1));
  rules['gates.admin'] = true;
  const pre2 = await adminPreflight(api2, 'G', 'admin', { rules: () => rules });
  ok('gates.admin=true 正常预检', pre2.ok === false && checks === 1 && pre2.error.code === 11703);
  // 管理门禁关闭时 ownerGuard 放行（gates.owner=anyone）
  rules['gates.owner'] = 'anyone';
  const { ownerGuard } = await import(NEW + '/lib/base/tools/actor.js');
  ok('gates.owner=anyone 时 ownerGuard 放行非主人', ownerGuard(deps, { agent: {} }, '测试').ok === true);
}

console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
