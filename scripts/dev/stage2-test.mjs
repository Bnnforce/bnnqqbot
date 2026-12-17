// 阶段回归测试（dev 资产；发布包 files 不含 scripts/，不进 tgz）
import { fileURLToPath as __f2u } from 'node:url';
import { dirname as __dn, resolve as __rs } from 'node:path';
const __REPO__ = __rs(__dn(__f2u(import.meta.url)), '..', '..');

import { makeRecallTool, makeMuteTool, makeGroupInfoTool } from '../../lib/base/tools/official-api.js';
import { makeQqJoinTool } from '../../lib/base/tools/qqbot-join.js';
import { makeQqMenuTool, checkItem, charLen } from '../../lib/base/tools/qqbot-menu.js';
import { makeQqBotStateTool } from '../../lib/base/tools/qqbot-bot-state.js';
import { makeQqUserInfoTool } from '../../lib/base/tools/qqbot-user-info.js';

let pass = 0, fail = 0;
const ok = (n, c, d='') => { if (c) { pass++; console.log('  ✓', n, d); } else { fail++; console.log('  ✗', n, d); } };
const OWNER = 'OWNER1', OTHER = 'OTHER1', GID = 'GROUP1', TID = 'TARGET1';

const makeDeps = (over = {}) => {
  const state = { owners: new Set([OWNER]), calls: [], api: null };
  const deps = {
    getApi: () => state.api,
    isOwner: (id) => state.owners.has(String(id)),
    getCaller: (agent) => state.callers ? state.callers[agent] : null,
    getLastMsgId: (agent) => state.lastMsgId || '',
    ...over,
  };
  return { deps, state };
};
const execAs = (state, caller) => { state.callers = state.callers || {}; const a = { id: Math.random() }; state.callers[a] = caller; return { agent: a }; };
const ownerExec = (state) => execAs(state, { senderId: OWNER, scope: 'group', targetId: GID, displayName: 'Bnn', msgId: 'MSG_OWNER' });
const otherExec = (state) => execAs(state, { senderId: OTHER, scope: 'group', targetId: GID, displayName: '路人' });

// fake api
const mkApi = (over = {}) => ({
  async adminCheck(gid) { return { known: true, isAdmin: true, role: 'admin', canRemoveMember: true, canRecallOthers: true, canAtAll: true, permissions: {} }; },
  async muteMembers(p) { return { ok: true, data: {} }; },
  async recall(p) { return { ok: true, data: { via: 'sdk' } }; },
  async groupInfo(gid) { return { ok: true, data: { group_name: '测试群', group_member_num: 5, group_class_text: '游戏', group_tags: ['a'] } }; },
  async joinRequests(p) { return { ok: true, data: { list: [{ member_openid: 'M1', username: '小明', apply_at: '2026-12-17T10:00:00+08:00' }], next_cursor: 'CUR' } }; },
  async approveJoin(p) { return { ok: true, data: {} }; },
  async batchRemoveMembers(p) { return { ok: true, data: { remove_members_result: 'success' } }; },
  async menuGet() { return { ok: true, data: { menu: { items: [{ type: 'send_message', name: '帮助', send_message: '/help' }] } } }; },
  async menuSet(m) { return { ok: true, data: { version: 2 } }; },
  async botState(gid) { return { ok: true, data: { member_role: 'admin', admin_permissions: [{ permission: 'remove_member', group_authorized: true }, { permission: 'recall_others_message', group_authorized: false }], allow_proactive_msg: true, recv_msg_setting: 'all' } }; },
  async userInfo(uid) { return { ok: true, data: { nickname: '阿猫', avatar: 'http://x' } }; },
  ...over,
});

// 1. mute
{
  const { deps, state } = makeDeps();
  state.api = mkApi();
  const t = makeMuteTool(deps);
  const g = await t.execute({ member_ids: ['TARGET1'], op: 'mute', minutes: 5 }, otherExec(state));
  ok('非主人禁言被拒', g.ok === false && /只有主人/.test(g.error), g.error);
  const g2 = await t.execute({ member_ids: ['TARGET1'], op: 'mute', minutes: 5 }, {});
  ok('无调用者禁言被拒', g2.ok === false && /认不出/.test(g2.error), g2.error);
  const sys = execAs(state, { senderId: '', system: true, scope: 'group', targetId: GID });
  const g3 = await t.execute({ member_ids: ['TARGET1'], op: 'mute' }, sys);
  ok('系统回合禁言被拒', g3.ok === false && /不是主人的消息回合/.test(g3.error), g3.error);
  let sent = null;
  state.api = mkApi({ async muteMembers(p) { sent = p; return { ok: true, data: {} }; } });
  const r = await t.execute({ member_ids: ['TARGET1', 'TARGET2'], op: 'mute', minutes: 5 }, ownerExec(state));
  ok('主人禁言成功', r.ok === true && r.count === 2, JSON.stringify(r));
  ok('群号缺省取当前会话', sent && sent.groupOpenid === GID, JSON.stringify(sent && sent.groupOpenid));
  ok('禁言传 add + expireAt', sent && sent.members.length === 2 && sent.members[0].op === 'add' && Number.isFinite(sent.members[0].expireAt));
  const u = await t.execute({ member_ids: ['TARGET1'], op: 'unmute' }, ownerExec(state));
  ok('解禁成功', u.ok === true, JSON.stringify(u));
  state.api = mkApi({ async adminCheck() { return { known: true, isAdmin: false, role: 'member' }; } });
  const na = await t.execute({ member_ids: ['TARGET1'], op: 'mute' }, ownerExec(state));
  ok('预检非管理员→11703', na.ok === false && na.code === 11703 && /不是群管理员/.test(na.error), JSON.stringify(na));
  state.api = mkApi({ async muteMembers() { return { ok: false, error: { kind: 'target_protected', code: 40103004, bizCode: 40103004, hint: '目标成员是机器人/群主/管理员（40103004）' } }; } });
  const tp = await t.execute({ member_ids: ['OWNER1'], op: 'mute' }, ownerExec(state));
  ok('40103004 原样透传', tp.ok === false && tp.code === 40103004 && /40103004/.test(tp.error), JSON.stringify(tp));
}

// 2. recall
{
  const { deps, state } = makeDeps();
  let recalled = null;
  state.api = mkApi({ async recall(p) { recalled = p; return { ok: true, data: {} }; } });
  const t = makeRecallTool(deps);
  const g = await t.execute({}, otherExec(state));
  ok('非主人撤回被拒', g.ok === false && /只有主人/.test(g.error), g.error);
  state.lastMsgId = 'LAST_MSG';
  const r = await t.execute({}, ownerExec(state));
  ok('默认锚点撤回成功', r.ok === true && r.messageId === 'LAST_MSG' && recalled.messageId === 'LAST_MSG', JSON.stringify(r));
  ok('scope/target 缺省取当前会话', recalled.scope === 'group' && recalled.targetId === GID);
  state.lastMsgId = '';
  const r2 = await t.execute({}, ownerExec(state));
  ok('无锚点明确报错', r2.ok === false && /没有可撤回/.test(r2.error), r2.error);
  state.api = mkApi({ async recall() { return { ok: false, error: { kind: 'recall_expired', code: 40064004, bizCode: 40064004, hint: '已超出消息撤回时限（40064004）' } }; } });
  const r3 = await t.execute({ message_id: 'X' }, ownerExec(state));
  ok('40064004 透传', r3.ok === false && r3.code === 40064004 && /40064004/.test(r3.error), JSON.stringify(r3));
}

// 3. join
{
  const { deps, state } = makeDeps();
  state.api = mkApi();
  const t = makeQqJoinTool(deps);
  const l = await t.execute({ action: 'list' }, otherExec(state));
  ok('list 任何人可查', l.ok === true && l.count === 1 && l.list[0].username === '小明' && l.nextCursor === 'CUR', JSON.stringify(l));
  const a = await t.execute({ action: 'approve', member_id: 'M1' }, otherExec(state));
  ok('非主人审批被拒', a.ok === false && /只有主人/.test(a.error), a.error);
  let approved = null;
  state.api = mkApi({ async approveJoin(p) { approved = p; return { ok: true, data: {} }; } });
  const a2 = await t.execute({ action: 'approve', member_id: 'M1', join_request_id: 'JR' }, ownerExec(state));
  ok('主人审批成功', a2.ok === true && approved.op === 'approve' && approved.memberOpenid === 'M1', JSON.stringify(approved));
  const d = await t.execute({ action: 'decline', member_id: 'M1', reason: '不认识', blacklist: true }, ownerExec(state));
  ok('拒绝+拉黑透传', d.ok === true && approved.op === 'decline' && approved.rejectReason === '不认识' && approved.blacklist === true);
  const k = await t.execute({ action: 'kick', member_ids: ['U1', 'U2'] }, otherExec(state));
  ok('非主人踢人被拒', k.ok === false && /只有主人/.test(k.error));
  state.api = mkApi({ async adminCheck() { return { known: true, isAdmin: true, role: 'admin', canRemoveMember: false }; } });
  const k2 = await t.execute({ action: 'kick', member_ids: ['U1'] }, ownerExec(state));
  ok('缺移除权限预检拦截', k2.ok === false && k2.kind === 'admin_switch_off' && /移除群成员/.test(k2.error), JSON.stringify(k2));
  state.api = mkApi({ async joinRequests() { return { ok: false, error: { kind: 'not_admin', code: 11703, bizCode: 11703, hint: '机器人不是群管理员（11703）' } }; } });
  const l2 = await t.execute({ action: 'list' }, ownerExec(state));
  ok('11703 透传', l2.ok === false && l2.code === 11703 && /11703/.test(l2.error), JSON.stringify(l2));
}

// 4. menu
{
  const { deps, state } = makeDeps();
  state.api = mkApi();
  const t = makeQqMenuTool(deps);
  const g = await t.execute({ action: 'get' }, otherExec(state));
  ok('菜单查询任何人可查', g.ok === true && g.count === 1, JSON.stringify(g));
  const s = await t.execute({ action: 'set', items: [{ type: 'send_message', name: '帮助', sendMessage: '/help' }] }, otherExec(state));
  ok('非主人改菜单被拒', s.ok === false && /只有主人/.test(s.error), s.error);
  const s2 = await t.execute({ action: 'set', items: [{ type: 'send_message', name: '帮助', sendMessage: '/help' }] }, ownerExec(state));
  ok('主人改菜单成功', s2.ok === true && s2.count === 1, JSON.stringify(s2));
  ok('汉字算2字符', charLen('帮助') === 4 && charLen('abcd') === 4 && charLen('帮助中心啊啊') === 12);
  ok('name超10字符被拦', /name 太长/.test(checkItem({ type: 'send_message', name: '帮助帮助帮助', sendMessage: 'x' }, 0)));
  ok('link非https被拦', /https/.test(checkItem({ type: 'link', name: '官网', link: 'http://x' }, 0)));
  ok('switch缺id被拦', /switchId/.test(checkItem({ type: 'switch', name: '开关', switch: {} }, 0)));
  ok('menu无子项被拦', /subMenuItems/.test(checkItem({ type: 'menu', name: '更多' }, 0)));
  ok('子菜单最多5个', /最多 5/.test(checkItem({ type: 'menu', name: '更多', subMenuItems: Array.from({ length: 6 }, () => ({ type: 'send_message', name: 'a', sendMessage: 'x' })) }, 0)));
  ok('子菜单不能menu', /子菜单只能/.test(checkItem({ type: 'menu', name: '更多', subMenuItems: [{ type: 'menu', name: 'a' }] }, 0)));
  ok('子项name超14被拦', /name 太长/.test(checkItem({ type: 'menu', name: '更多', subMenuItems: [{ type: 'send_message', name: '一二三四五六七八', sendMessage: 'x' }] }, 0)));
  const s3 = await t.execute({ action: 'set', items: [] }, ownerExec(state));
  ok('空菜单被拦', s3.ok === false && /至少一项/.test(s3.error));
}

// 5. bot_state
{
  const { deps, state } = makeDeps();
  state.api = mkApi();
  const t = makeQqBotStateTool(deps);
  const r = await t.execute({ group_id: GID }, otherExec(state));
  ok('bot_state 返回能力', r.ok === true && r.role === 'admin' && r.isAdmin === true && r.canRemoveMember === true && r.canRecallOthers === false, JSON.stringify({ role: r.role, rm: r.canRemoveMember, rc: r.canRecallOthers }));
  const r2 = await t.execute({}, ownerExec(state));
  ok('bot_state 缺省当前群', r2.ok === true && r2.isAdmin === true);
  const html = t.output.render({}, r);
  ok('render 输出可读', /管理员/.test(html[0].text) && /可踢人/.test(html[0].text), html[0].text);
}

// 6. user_info + group_info
{
  const { deps, state } = makeDeps();
  state.api = mkApi();
  const u = makeQqUserInfoTool(deps);
  const r = await u.execute({ user_id: 'U1' }, {});
  ok('user_info 成功', r.ok === true && r.nickname === '阿猫', JSON.stringify(r));
  state.api = mkApi({ async userInfo() { return { ok: false, error: { kind: 'not_found', code: 11255, bizCode: 11255, hint: '资源不存在（11255）' } }; } });
  const r2 = await u.execute({ user_id: 'U1' }, {});
  ok('11255 透传', r2.ok === false && r2.code === 11255 && /11255/.test(r2.error), JSON.stringify(r2));
  state.api = mkApi();
  const g = makeGroupInfoTool(deps);
  const r3 = await g.execute({}, ownerExec(state));
  ok('group_info 缺省当前群', r3.ok === true && r3.name === '测试群' && r3.memberCount === 5, JSON.stringify(r3));
  state.api = mkApi({ async groupInfo() { return { ok: false, error: { kind: 'whitelist', code: 11253, bizCode: 11253, hint: '应用无接口访问权限（11253）' } }; } });
  const r4 = await g.execute({ group_id: GID }, {});
  ok('11253 透传', r4.ok === false && r4.code === 11253 && /11253/.test(r4.error), JSON.stringify(r4));
}

console.log('\nRESULT ' + pass + ' pass / ' + fail + ' fail');
process.exit(fail ? 1 : 0);
