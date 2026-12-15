/**
 * qqbot-menu — 全局自定义菜单（仅单聊生效）
 *
 * 官方：GET/PUT /v2/menu。
 * 菜单项最多 10 个，类型：switch / send_message / link / menu。
 * 注意：`send_message` 只是把文本填进输入框，不会自动发送。
 *
 * @module dsh-bnnqqbot/tools/qqbot-menu
 */
import { defineTool } from '@deepseek-ai/dsh-tools';

const VALID_TYPES = new Set(['switch', 'send_message', 'link', 'menu']);

/** 校验一项菜单（结构层面，避免把明显错的配置推上去） */
function checkItem(item, index) {
  if (!item || typeof item !== 'object') return '第 ' + (index + 1) + ' 项不是对象';
  const type = String(item.type || '');
  if (!VALID_TYPES.has(type)) return '第 ' + (index + 1) + ' 项 type 非法：' + type;
  const name = String(item.name || '');
  if (!name) return '第 ' + (index + 1) + ' 项缺 name';
  if (type === 'send_message' && !String(item.sendMessage || item.send_message || '')) {
    return '第 ' + (index + 1) + ' 项是 send_message 但没给内容';
  }
  if (type === 'link' && !/^https:\/\//.test(String(item.link || ''))) {
    return '第 ' + (index + 1) + ' 项是 link 但链接不是 https:// 开头';
  }
  return '';
}

/** 把工具入参（驼峰）转成官方字段（下划线） */
function toOfficial(item) {
  const out = { type: String(item.type), name: String(item.name) };
  const sm = item.sendMessage ?? item.send_message;
  const sub = item.subMenuItems ?? item.sub_menu_items;
  if (sm) out.send_message = String(sm);
  if (item.link) out.link = String(item.link);
  if (sub && Array.isArray(sub)) {
    out.sub_menu_items = sub.map((s) => {
      const o = { type: String(s.type || 'send_message'), name: String(s.name || '') };
      const ssm = s.sendMessage ?? s.send_message;
      if (ssm) o.send_message = String(ssm);
      if (s.link) o.link = String(s.link);
      return o;
    });
  }
  if (item.switch) {
    out.switch = {
      switch_id: String(item.switch.switchId ?? item.switch.switch_id ?? ''),
      default: item.switch.default !== false,
    };
  }
  return out;
}

export function makeQqMenuTool(deps) {
  return defineTool({
    name: 'qqbot_menu',
    description: '查看或设置机器人的全局自定义菜单（仅单聊生效）。action=get 查看；action=set 用 items 覆盖设置。',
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
        },
      },
      render(_args, value) {
        if (value.ok !== true) return [{ type: 'text', text: '菜单：' + (value.error || '失败') }];
        if (value.action === 'set') return [{ type: 'text', text: '已设置 ' + value.count + ' 项菜单' }];
        return [{ type: 'text', text: '菜单 ' + value.count + ' 项：\n' + JSON.stringify(value.menu, null, 2) }];
      },
    },
    async execute(args) {
      const api = deps.getApi ? deps.getApi() : null;
      if (!api) return { ok: false, error: 'QQ 接口未就绪（机器人未连接）' };
      const action = String(args.action || 'get');

      if (action === 'get') {
        const menu = await api.menuGet();
        if (!menu) return { ok: false, error: '拿不到菜单配置（接口可能需要白名单）' };
        const items = Array.isArray(menu.items) ? menu.items : [];
        return { ok: true, action: 'get', menu, count: items.length };
      }

      if (action !== 'set') return { ok: false, error: 'action 只能是 get 或 set' };

      const items = Array.isArray(args.items) ? args.items : [];
      if (items.length === 0) return { ok: false, error: 'set 需要至少一项 items' };
      if (items.length > 10) return { ok: false, error: '菜单最多 10 项，当前 ' + items.length + ' 项' };
      for (let i = 0; i < items.length; i += 1) {
        const bad = checkItem(items[i], i);
        if (bad) return { ok: false, error: bad };
      }

      const menu = { items: items.map(toOfficial) };
      const r = await api.menuSet(menu);
      // 接口成功时通常返回空对象或 null；失败会抛（call 内部已记 denied）
      if (r === null) return { ok: false, error: '设置菜单失败（无权限或参数被拒）' };
      return { ok: true, action: 'set', count: items.length };
    },
  });
}
