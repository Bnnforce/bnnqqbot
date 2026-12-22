import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN_VERSION } from '../shared/index.js';
import { currentBase } from '../modules/index.js';
import { buildPersonaCached } from '../persona/source.js';
import { rpcTransportInfo } from '../rpc-carrier.js';
import { buildHealth, healthLine } from '../base/health.js';
import { diagPath } from '../transport/diag.js';

/**
 * /自检 — 插件自检（在 QQ 里也能跑，不依赖网页面板）。
 *
 * 为什么要有：dsh-Go / 远程场景下面板不一定好开，出问题时用户能直接在群里发 /自检
 * 看到版本、模块、命令、数据目录缺失、人格、任务、会话与缓存规模。
 * 只读，不写任何数据。
 */
export function selfcheckCommand({ manager, moduleCommands }) {
    return {
        name: ['自检', 'bot-selfcheck'],
        category: 'qqbot',
        scope: 'all',
        description: '插件自检：版本/模块/数据/人格/会话（只读）',
        handler: () => {
            const lines = ['### 🩺 插件自检', ''];
            lines.push('版本: v' + PLUGIN_VERSION + '（**这是当前进程里运行的服务端代码版本**）');
            lines.push('提示: 若这里比面板标题的版本旧，说明更新插件后引擎没重启 —— 重启后新代码才生效。');
            let base = null;
            try { base = currentBase(); } catch { base = null; }
            const mods = (() => { try { return (typeof moduleCommands === 'function' ? moduleCommands() : moduleCommands) || []; } catch { return []; } })();
            let baseCmds = 0;
            try { baseCmds = base && typeof base.commands === 'function' ? base.commands().length : 0; } catch { baseCmds = 0; }
            lines.push('命令: 内置 ' + baseCmds + ' / 模块 ' + (Array.isArray(mods) ? mods.length : 0));
            const rpc = (() => { try { return rpcTransportInfo(); } catch { return null; } })();
            if (rpc) lines.push('面板通道: ' + [rpc.fetchRoute ? '精确路由✓' : '精确路由✗', rpc.intercept ? '/api拦截✓' : '/api拦截✗', rpc.channel ? 'channel✓' : ('channel✗' + (rpc.channelError ? '(' + rpc.channelError + ')' : ''))].join(' / ') + (rpc.ready ? ' · ready' : ' · not-ready'));
            if (!base) {
                lines.push('基础层: 未就绪（插件可能还在启动或已停用）');
                return lines.join('\n');
            }
            const reg = (() => { try { return base.registryOf(); } catch { return null; } })();
            const kinds = (reg && reg.kinds) || {};
            const missing = [];
            for (const [id, k] of Object.entries(kinds)) {
                try { if (!existsSync(join(base.dataRoot, k.path ?? ''))) missing.push(id); } catch { missing.push(id); }
            }
            lines.push('数据: ' + Object.keys(kinds).length + ' 类 / 数据根' + (existsSync(base.dataRoot) ? '存在' : '**缺失**'));
            if (missing.length > 0) lines.push('缺失目录: ' + missing.slice(0, 8).join(' / '));
            try {
                const doubleBot = existsSync(join(base.workspace || '', 'Bot', 'Bot'));
                lines.push('路径: ' + (doubleBot ? '⚠️ 出现 Bot/Bot（cwd 多带了一层）' : '正常'));
            } catch { /* ignore */ }
            try {
                const chars = buildPersonaCached({ workspace: base.workspace, scope: 'group' }).length;
                lines.push('人格: ' + (chars > 0 ? '已加载 ' + chars + ' 字' : '未加载'));
            } catch { lines.push('人格: 读取失败'); }
            let tasks = 0;
            try { tasks = base.scheduler && typeof base.scheduler.list === 'function' ? base.scheduler.list().length : 0; } catch { tasks = 0; }
            lines.push('任务: ' + tasks + ' 个');
            let sessions = 0;
            let cache = 0;
            try {
                sessions = manager && manager.sessions instanceof Map ? manager.sessions.size : 0;
                cache = manager && manager.existsCache instanceof Map ? manager.existsCache.size : 0;
            } catch { /* ignore */ }
            lines.push('会话: ' + sessions + ' 个（存在性缓存 ' + cache + '）');
            try {
                const h = buildHealth({ outbox: base.outbox ?? base.infra?.outbox, dedup: base.dedup ?? base.infra?.dedup, metrics: base.metrics ?? base.infra?.metrics, diagFile: diagPath() });
                lines.push('健康: ' + healthLine(h));
            } catch { lines.push('健康: 读取失败'); }
            lines.push('', '完整检查在面板 › 总览 › 自检；发版核对见 docs/发布核对.md。');
            return lines.join('\n');
        },
    };
}
