import { sendMarkdownChunked, PLUGIN_VERSION } from "../shared/index.js";
import { authorId } from '../shared/author.js';
/** /bot-help — 分组查看所有指令（内置 + 当前已加载模块） */
export function helpCommand({ config, moduleCommands, isOwner }, allCommands) {
    return {
        name: 'bot-help',
        category: 'qqbot',
        scope: 'all',
        description: '查看所有指令（可带关键词/分类筛选）',
        handler: async (cmdCtx) => {
            // 可选关键词/分类：/bot-help 玩法、/bot-help 红包；不填展示全部
            const rawArg = String(cmdCtx.command?.raw ?? cmdCtx.args ?? '').trim();
            const query = rawArg.replace(/^[/／]?bot-help(?:\s+|$)/i, '').trim();
            const q = query.toLowerCase();
            const matchCmd = (cmd) => {
                if (!q) return true;
                const names = Array.isArray(cmd.name) ? cmd.name : [cmd.name];
                const text = names.concat([cmd.description ?? '', cmd.category ?? '']).join(' ').toLowerCase();
                return text.includes(q);
            };
            const agentCmds = [];
            const qqbotCmds = [];
            for (const cmd of allCommands()) {
                if (cmd.hidden)
                    continue;
                if (!matchCmd(cmd))
                    continue;
                (cmd.category === 'agent' ? agentCmds : qqbotCmds).push(cmd);
            }
            const render = (cmds) => {
                const out = [];
                for (const cmd of cmds) {
                    const name = Array.isArray(cmd.name) ? cmd.name[0] : cmd.name;
                    const scopeTag = cmd.scope === 'c2c' ? ' 💬私聊' : cmd.scope === 'group' ? ' 👥群聊' : '';
                    out.push(`<qqbot-cmd-input text="/${name}" show="/${name}"/>${scopeTag} ${cmd.description ?? ''}`);
                }
                return out;
            };
            const lines = [query ? ('### 🤖 指令搜索：' + query) : '### 🤖 QQ 机器人指令', ''];
            if (agentCmds.length > 0) {
                lines.push('**通用能力**', '', ...render(agentCmds), '');
            }
            if (qqbotCmds.length > 0) {
                lines.push('**插件内置指令**', '', ...render(qqbotCmds), '');
            }
            // 模块指令：37 个命令不能只存在于代码里，/bot-help 必须能看到。
            // 仅主人命令对非主人隐藏（执行层另有 ownerOnly 门禁，这里是列表过滤）。
            let mods = [];
            try { mods = typeof moduleCommands === 'function' ? (moduleCommands() || []) : (moduleCommands || []); } catch { mods = []; }
            const who = (() => { try { return authorId(cmdCtx.message); } catch { return ''; } })();
            const allOwner = (() => { try { return typeof isOwner === 'function' ? isOwner(who) === true : false; } catch { return false; } })();
            const visibleMods = mods.filter((cmd) => cmd && cmd.hidden !== true && (cmd.ownerOnly !== true || allOwner) && matchCmd(cmd));
            if (q && agentCmds.length === 0 && qqbotCmds.length === 0 && visibleMods.length === 0) {
                await sendMarkdownChunked(cmdCtx, '没有找到与「' + query + '」相关的指令。\n用法：/bot-help [关键词或分类]，例如 /bot-help 玩法', (config.textChunkBytes || 3500));
                return { kind: 'noop' };
            }
            if (visibleMods.length > 0) {
                lines.push('**模块指令**', '');
                for (const cmd of visibleMods) {
                    const name = Array.isArray(cmd.name) ? cmd.name[0] : cmd.name;
                    if (!name) continue;
                    lines.push(`<qqbot-cmd-input text="/${name}" show="/${name}"/> ${cmd.description ?? ''}`);
                }
                lines.push('');
            }
            lines.push('', '> 用法：`/bot-help [关键词/分类]`，例如 `/bot-help 玩法`', '', `> dsh-bnnqqbot v${PLUGIN_VERSION}`);
            await sendMarkdownChunked(cmdCtx, lines.join('\n'), (config.textChunkBytes || 3500));
            return { kind: 'noop' };
        },
    };
}
//# sourceMappingURL=help.js.map