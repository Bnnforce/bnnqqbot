import { currentBase } from '../modules/index.js';
import { authorId } from '../shared/author.js';
import { exportBackup } from '../backup/export.js';

/**
 * /备份 — 主人远程导出数据备份（与面板「导出备份」同一实现）。
 *
 * 只读之外的唯一动作：生成 zip 到 {工作区}/Bot/备份/，不改业务数据；
 * 非主人直接拒绝（备份包含群记忆/小传/人格等）。
 */
export function backupCommand() {
    return {
        name: ['备份', 'bot-backup'],
        category: 'qqbot',
        scope: 'all',
        description: '导出数据备份 zip（仅主人）',
        handler: (cmdCtx) => {
            let base = null;
            try { base = currentBase(); } catch { base = null; }
            if (!base) return '基础层未就绪（插件可能还在启动）';
            const who = (() => { try { return authorId(cmdCtx.message); } catch { return ''; } })();
            let allowed = false;
            try { allowed = typeof base.canManage === 'function' && base.canManage(who) === true; } catch { allowed = false; }
            if (!allowed) return '这个只有主人能用。';
            const r = exportBackup(base);
            if (r.ok !== true) {
                if (r.code === 'bnn/backup-empty') return '还没有可备份的数据（用户数据/人格都是空的）。';
                return '备份失败：' + String(r.message || '未知原因');
            }
            const ws = String(base.workspace || '');
            const rel = ws && r.path.startsWith(ws + '/') ? r.path.slice(ws.length + 1) : r.path;
            const kb = Math.max(1, Math.round(r.bytes / 1024));
            const lines = [
                '✅ 备份完成',
                '文件：' + rel,
                '大小：' + kb + ' KB（' + r.files + ' 个文件）',
            ];
            if (r.skippedCount > 0) lines.push('跳过：' + r.skippedCount + ' 个（超大/超限，见页面对应说明）');
            lines.push('', '恢复：停插件后把 zip 里的 用户数据/ 与 人格/ 覆盖回 Bot 对应目录，再重启 DSH。');
            return lines.join('\n');
        },
    };
}
