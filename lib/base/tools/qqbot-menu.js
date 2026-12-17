/**
 * qqbot-menu — 全局自定义菜单（仅单聊生效）
 *
 * 官方：GET/PUT /v2/menu（PUT 5 QPM）。
 * 约束（来自官方文档，提交前全部校验，避免把明显错的配置推上去）：
 *   · items 最多 10 项
 *   · 每项 name 最多 10 个字符（一个中文汉字算 2 个字符）
 *   · type 只能是 switch / send_message / link / menu
 *   · sub_menu_items 仅 type=menu 有效，最多 5 项，子项 type 只能是 send_message / link
 *   · 子项 name 最多 14 个字符（约 7 个中文汉字）
 *   · link 必须以 https:// 开头；switch 必须带 switch_id
 *
 * 门禁：get 任何人可查；set 只有主人能改（管理类操作）。
 *
 * @module dsh-bnnqqbot/tools/qqbot-menu
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { ownerGuard, apiErrorResult, gateErrorResult } from './actor.js';

const VALID_TYPES = new Set(['switch', 'send_message', 'link', 'menu']);
const SUB_TYPES = new Set(['send_message', 'link']);
const MAX_ITEMS = 10;
const MAX_SUB_ITEMS = 5;

/** 官方口径的字符数：一个中文汉字算 2 个字符，其余算 1。 */
export function charLen(text) {
  let n = 0;
  for (const ch of String(text ?? '')) {
    n += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch) ? 2 : 1;
  }
  return n;
}

/** 校验一项菜单（结构 + 官方长度约束）。 */
export function checkItem(item, index) {
  const at = '第 ' + (index + 1) + ' 项';
  if (!item || typeof item !== 'object' || Array.isArray(item)) return at + '不是对象';
  const type = String(item.type || '');
  if (!VALID_TYPES.has(type)) return at + ' type 非法：' + (type || '（空）') + '（只能是 switch/send_message/link/menu）';
  const name = String(item.name || '');
  if (!name.trim()) return at + '缺 name';
  if (charLen(name) > 10) return at + ' name 太长（最多 10 个字符，一个汉字算 2 个）：' + name;

  if (type === 'send_message') {
    if (!String(item.sendMessage ?? item.send_message ?? '').trim()) return at + '是 send_message 但没给内容';
  }
  if (type === 'link') {
    if (!/^https:\/\//.test(String(item.link || ''))) return at + '是 link 但链接不是 https:// 开头';
  }
  if (type === 'switch') {
    const sw = item.switch;
    const id = sw && typeof sw === 'object' ? String(sw.switchId ?? sw.switch_id ?? '') : '';
    if (!id.trim()) return at + '是 switch 但缺 switch.switchId';
  }
  if (type === 'menu') {
    const sub = item.subMenuItems ?? item.sub_menu_items;
    if (!Array.isArray(sub) || sub.length === 0) return at + '是 menu 但没有 subMenuItems';
    if (sub.length > MAX_SUB_ITEMS) return at + '子菜单最多 ' + MAX_SUB_ITEMS + ' 项，当前 ' + sub.length + ' 项';
    for (let i = 0; i < sub.length; i += 1) {
      const s = sub[i];
      const sat = at + '的子项 ' + (i + 1);
      if (!s || typeof s !== 'object') return sat + '不是对象';
      const st = String(s.type || '');
      if (!SUB_TYPES.has(st)) return sat + ' type 非法：' + (st || '（空）') + '（子菜单只能是 send_message/link）';
      const sn = String(s.name || '');
      if (!sn.trim()) return sat + '缺 name';
      if (charLen(sn) > 14) return sat + ' name 太长（最多 14 个字符）：' + sn;
      if (st === 'send_message' && !String(s.sendMessage ?? s.send_message ?? '').trim()) return sat + '没给内容';
      if (st === 'link' && !/^https:\/\//.test(String(s.link || ''))) return sat + '链接不是 https:// 开头';
    }
  }
  return '';
}

/** 把工具入参（驼峰）转成官方字段（下划线），只保留该类型合法字段。 */
export function toOfficial(item) {
  const type = String(item.type);
  const out = { type, name: String(item.name) };
  if (type === 'send_message') {
    out.send_message = String(item.sendMessage ?? item.send_message ?? '');
  }
  else if (type === 'link') {
    out.link = String(item.link);
  }
  else if (type === 'switch') {
    const sw = item.switch || {};
    out.switch = {
      switch_id: String(sw.switchId ?? sw.switch_id ?? ''),
      default: sw.default !== false,
    };
  }
  else if (type === 'menu') {
    const sub = item.subMenuItems ?? item.sub_menu_items ?? [];
    out.sub_menu_items = sub.map((s) => {
      const st = String(s.type || 'send_message');
      const o = { type: st, name: String(s.name || '') };
      if (st === 'send_message') o.send_message = String(s.sendMessage ?? s.send_message ?? '');
      if (st === 'link') o.link = String(s.link || '');
      return o;
    });
  }
  return out;
}

export function makeQqMenuTool(deps) {
  return defineTool({
    name: 'qqbot_menu',
    description: '查看或设置机器人的全局自定义菜单（仅单聊生效）。action=get 查看；action=set 用 items 覆盖设置（只有主人能改）。',
    parameters: {
      action: { type: 'string', required: true, description: 'get 查看 / set 设置' },
      items: {
        type: 'array',
        items: { type: 'object', additionalProperties: true, properties: {} },
        description: '仅 set 用。最多 10 项，每项 { type, name, sendMessage?, link?, subMenuItems?, switch? }。type 取值 switch/send_message/link/menu',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          action: { type: 'string' },
          menu: { type: 'object', additionalProperties: true, properties: {} },
          count: { type: 'integer' },
          error: { type: 'string' },
          kind: { type: 'string' },
          code: { type: 'integer' },
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '菜单：' + (value.error || '失败') }];
        if (value.action === 'set') return [{ type: 'text', text: '已设置 ' + (value.count || 0) + ' 项菜单' }];
        const items = Array.isArray(value.menu?.items) ? value.menu.items : [];
        if (items.length === 0) return [{ type: 'text', text: '菜单为空（尚未设置）' }];
        return [{ type: 'text', text: '菜单 ' + items.length + ' 项：\n' + items.map((it) => '· ' + (it.name || '?') + '（' + (it.type || '?') + '）').join('\n') }];
      },
    },
    async execute(args, exec) {
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）', kind: 'not_ready' };
      const action = String(args.action || 'get');

      if (action === 'get') {
        const r = await api.menuGet();
        if (!r || r.ok !== true) return apiErrorResult(r && r.error ? r.error : { hint: '拿不到菜单配置' });
        const data = r.data || {};
        const menu = data.menu && typeof data.menu === 'object' ? data.menu : {};
        const items = Array.isArray(menu.items) ? menu.items : [];
        return { ok: true, action: 'get', menu, count: items.length };
      }

      if (action !== 'set') return { ok: false, error: 'action 只能是 get 或 set', kind: 'bad_param' };

      // 管理类操作：只有主人能改全局菜单
      const gate = ownerGuard(deps, exec, '设置菜单');
      if (!gate.ok) return gateErrorResult(gate, { action: 'set', count: 0 });

      const items = Array.isArray(args.items) ? args.items : [];
      if (items.length === 0) return { ok: false, error: 'set 需要至少一项 items（官方没有删除接口，无法用空菜单覆盖）', kind: 'bad_param' };
      if (items.length > MAX_ITEMS) return { ok: false, error: '菜单最多 ' + MAX_ITEMS + ' 项，当前 ' + items.length + ' 项', kind: 'bad_param' };
      for (let i = 0; i < items.length; i += 1) {
        const bad = checkItem(items[i], i);
        if (bad) return { ok: false, error: bad, kind: 'bad_param' };
      }

      const menu = { items: items.map(toOfficial) };
      const r = await api.menuSet(menu);
      if (!r || r.ok !== true) {
        return apiErrorResult(r && r.error ? r.error : { hint: '设置菜单失败' }, { action: 'set', count: 0 });
      }
      return { ok: true, action: 'set', count: items.length };
    },
  });
}
