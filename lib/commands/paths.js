import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { derivePath } from '../ui/service.js';
import { currentBase } from '../modules/index.js';

/**
 * /路径 — 只读查看路径推导与缺失目录（远程/dsh-Go 面板不便时用）。
 *
 * 用法：
 *   /路径              核心目录 + 缺失数据目录摘要
 *   /路径 <任意路径>    推导：~ / 相对 → 规范化 → Bot 根 → 存在性（含是否在客户端数据根内）
 */
export function pathsCommand() {
    const argOf = (cmdCtx) => {
        const raw = String(cmdCtx?.message?.content ?? '');
        return raw.replace(/<@!?[^>]+>/g, '').trim().replace(/^[/／]\S*\s*/, '').trim();
    };
    return {
        name: ['路径', 'bot-paths'],
        category: 'qqbot',
        scope: 'all',
        description: '路径推导 / 缺失目录（只读）',
        handler: (cmdCtx) => {
            const arg = argOf(cmdCtx);
            if (arg !== '') {
                const out = derivePath(arg, (() => { try { return currentBase()?.workspace; } catch { return undefined; } })());
                if (out.ok !== true) return '推导失败：' + String(out.error || '未知原因');
                return [
                    '🧭 路径推导',
                    '输入: ' + out.input,
                    '结果: ' + out.resolved,
                    'Bot 根: ' + (out.botRoot || '不在工作区（不套 Bot 根）'),
                    '存在: ' + (out.exists ? (out.isDir ? '是（目录）' : '是（文件）') : '否') + (out.exists ? '' : ' · ' + String(out.hint || '')),
                    out.inClientRoot ? '注意: 在客户端数据根内（App/引擎 HOME，不是 Bot 数据）' : '',
                    '工作区内: ' + (out.inWorkspace ? '是' : '否'),
                ].filter(Boolean).join('\n');
            }
            let base = null;
            try { base = currentBase(); } catch { base = null; }
            if (!base) return '基础层未就绪（插件可能还在启动）';
            const lines = ['🧭 路径概览', ''];
            lines.push('工作区: ' + base.workspace);
            lines.push('Bot 根: ' + (base.paths?.bot || join(base.workspace || '', 'Bot')));
            lines.push('数据根: ' + base.dataRoot + (existsSync(base.dataRoot) ? '（存在）' : '（**缺失**）'));
            for (const key of ['bot', 'state', 'logs', 'archive', 'content', 'config', 'caches']) {
                const p = base.paths?.[key];
                if (p) lines.push(key + ': ' + p + (existsSync(p) ? '' : '（缺失）'));
            }
            const reg = (() => { try { return base.registryOf(); } catch { return null; } })();
            const missing = [];
            for (const [id, k] of Object.entries((reg && reg.kinds) || {})) {
                try { if (!existsSync(join(base.dataRoot, k.path ?? ''))) missing.push(id); } catch { missing.push(id); }
            }
            if (missing.length > 0) lines.push('', '缺失数据目录: ' + missing.slice(0, 8).join(' / ') + (missing.length > 8 ? ' …' : ''));
            lines.push('', '补全缺失目录：面板 › 管理 › 路径 › 一键补全；推导：/路径 <路径>。');
            return lines.join('\n');
        },
    };
}
