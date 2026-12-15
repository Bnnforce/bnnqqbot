/**
 * pipeline/alias-command — 群别名命令（会话标题的数据来源）
 *
 * QQ 开放平台不提供群名，所以「会话标题 = 群名」改成「会话标题 = 别名」，
 * 别名由这里维护：
 *
 *   /改群名 <名字>    主人或群内任何人设置（写入数据层别名表）
 *   /群名              查看当前群在 DSH 里显示为什么
 *
 * 设置后，该群新消息到来时会话标题自动跟着改。
 *
 * @module dsh-bnnqqbot/base/pipeline/alias-command
 */
import { resolveGroupTitle, resolveGroupTitleAsync, setAlias, readAliases } from '../group-alias.js';

/**
 * 造别名命令（返回命令定义数组，由 apply 合并进命令表）。
 *
 * @param {{dataRoot:string, logger?:object}} p
 */
export function createAliasCommands({ dataRoot, logger, getQqApi }) {
  return [
    {
      name: ['改群名', 'rename'],
      description: '给当前群设置显示名（用于 DSH 会话标题）',
      run: async (msg) => {
        const groupId = String(msg?.groupId || msg?.peerId || '');
        if (!groupId) return '只能在群里用。';
        const text = String(msg?.text ?? '').replace(/^[/／]?\S*\s*/, '').trim();
        if (!text) {
          const cur = resolveGroupTitle({ dataRoot, groupId, scope: 'group' });
          return '当前名字：' + cur.title + '\n改法：/改群名 新名字';
        }
        const r = setAlias(dataRoot, groupId, text);
        if (r.ok !== true) return '改名失败：' + (r.error || '未知原因');
        logger?.info?.('[别名] ' + groupId.slice(-6) + ' → ' + text);
        return '已改名为「' + text + '」。\n新会话标题会在下条消息时生效。';
      },
    },
    {
      name: ['群名'],
      description: '查看当前群在 DSH 里的显示名',
      run: async (msg) => {
        const groupId = String(msg?.groupId || msg?.peerId || '');
        if (!groupId) return '只能在群里用。';
        // 缓存里没有就问一次官方接口（需要群信息白名单权限；失败静默降级）
        let cur = resolveGroupTitle({ dataRoot, groupId, scope: 'group' });
        if (cur.source !== 'official' && cur.source !== 'alias') {
          try {
            const api = getQqApi ? getQqApi() : null;
            if (api && typeof api.groupName === 'function') {
              const r2 = await resolveGroupTitleAsync({ dataRoot, groupId, scope: 'group', api });
              if (r2?.title) cur = r2;
            }
          } catch { /* 官方查不到就用本地的 */ }
        }
        const sourceText = {
          official: '官方群名',
          alias: '手动设置',
          member: '按活跃成员推断',
          fallback: '按 openid 后 6 位（还没拿到官方群名）',
        }[cur.source] ?? cur.source;
        return '当前群名：' + cur.title + '（' + sourceText + '）\n改法：/改群名 新名字';
      },
    },
  ];
}
