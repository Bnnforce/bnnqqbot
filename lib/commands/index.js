import { newCommand, compactCommand, unarchiveCommand } from "./session.js";
import { authorId } from '../shared/author.js';
import { modelCommand } from "./model.js";
import { presetCommand } from "./preset.js";
import { statusCommand } from "./status.js";
import { helpCommand } from "./help.js";
import { pingCommand, versionCommand, stopCommand, meCommand } from "./misc.js";
import { selfcheckCommand } from "./selfcheck.js";
import { pathsCommand } from "./paths.js";
import { backupCommand } from "./backup.js";
/**
 * 构建标准命令列表
 */
export function buildCommandList(deps) {
    const commands = [
        // 通用能力（底层 agent）
        newCommand(deps),
        unarchiveCommand(deps),
        compactCommand(deps),
        modelCommand(deps),
        presetCommand(deps),
        stopCommand(deps),
        // QQBot 特有
        pingCommand(),
        versionCommand(deps),
        meCommand(deps),
        statusCommand(deps),
        selfcheckCommand({ manager: deps.manager, moduleCommands: deps.moduleCommands }),
        pathsCommand(),
        backupCommand(),
    ];
    // help 需要访问完整列表（含自身），通过闭包惰性引用
    commands.push(helpCommand({ config: deps.config, moduleCommands: deps.moduleCommands, isOwner: deps.isOwner }, () => commands));
    for (const command of commands) {
        const original = command.handler;
        command.handler = ctx => {
            const service = deps.manager.accountAccess;
            const error = service ? service.commandAccessError(authorId(ctx.message)) : '斜杠命令服务尚未就绪。';
            return error ? Promise.resolve(error) : original(ctx);
        };
    }
    return commands;
}
export function describeCommands(deps) {
    const mode = deps.manager.accountAccess?.currentAccess().commandMode ?? deps.config.access.commandMode ?? 'open';
    // 规则门禁 gates.command 优先：owner=仅主人 / anyone=所有人 / config=跟随 access.commandMode
    const gate = (() => {
        try { return deps.manager.accountAccess?.commandGate?.() ?? 'config'; } catch { return 'config'; }
    })();
    const scopeOf = gate === 'owner' ? 'owner' : gate === 'anyone' ? 'all' : (mode === 'open' ? 'all' : mode === 'disabled' ? 'disabled' : 'owner');
    return buildCommandList(deps).map((command) => {
        const names = Array.isArray(command.name) ? command.name : [command.name];
        return {
            name: names[0] ?? '',
            aliases: names.slice(1),
            description: command.description ?? '',
            category: command.category,
            scope: scopeOf,
            ...(command.hidden === true ? { hidden: true } : {}),
        };
    }).filter((descriptor) => descriptor.name !== '');
}
//# sourceMappingURL=index.js.map