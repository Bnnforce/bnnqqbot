import { sendMarkdownChunked, PLUGIN_VERSION } from "../shared/index.js";
import { authorId } from '../shared/author.js';
/** /bot-help — 分组查看所有指令（内置 + 当前已加载模块） */
export function helpCommand({ config, moduleCommands, isOwner }, allCommands) {
    return {
        name: 'bot-help',
        category: 'qqbot',
        scope: 'all',
        description: '查看所有指令',
        handler: async (cmdCtx) => {
            const agentCmds = [];
            const qqbotCmds = [];
            for (const cmd of allCommands()) {
                if (cmd.hidden)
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
            const lines = ['### 🤖 QQ 机器人指令', ''];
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
            const visibleMods = mods.filter((cmd) => cmd && cmd.hidden !== true && (cmd.ownerOnly !== true || allOwner));
            if (visibleMods.length > 0) {
                lines.push('**模块指令**', '');
                for (const cmd of visibleMods) {
                    const name = Array.isArray(cmd.name) ? cmd.name[0] : cmd.name;
                    if (!name) continue;
                    lines.push(`<qqbot-cmd-input text="/${name}" show="/${name}"/> ${cmd.description ?? ''}`);
                }
                lines.push('');
            }
            lines.push('', `> dsh-bnnqqbot v${PLUGIN_VERSION}`);
            await sendMarkdownChunked(cmdCtx, lines.join('\n'), (config.textChunkBytes || 3500));
            return { kind: 'noop' };
        },
    };
}
//# sourceMappingURL=help.js.map