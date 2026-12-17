/**
 * pipeline/jobs — 内置自动任务（框架级维护）
 *
 * 特色业务任务已迁到模块（各自 ctx.task 注册）：
 *   · chronicle     → nar-chronicle
 *   · diary         → nar-diary
 *   · life（群聊统计）→ nar-life
 *   · mood_refresh  → nar-mood
 *   · 周报 / 生日 / 关系 / 漫游 / 主动 … → 对应模块
 *
 * 这里只留「框架维护」：记忆清理与存储巡检。
 * 全部 fail-soft：单任务失败只记日志，不中断调度。
 *
 * @module dsh-bnnbot/base/pipeline/jobs
 */
import { join } from 'node:path';
import { readdirSync, existsSync, statSync } from 'node:fs';

const DAY_MS = 86_400_000;

/**
 * 造内置任务清单。
 *
 * @param {{dataRoot:string, logger?:object}} p
 * @returns {Array<{id,label,everyMs,run}>}
 */
export function createBuiltinJobs({ dataRoot } = {}) {
  return [
    {
      id: 'memory_gc',
      label: '记忆清理',
      everyMs: 7 * DAY_MS,
      run: async () => {
        const dir = join(dataRoot, 'content', 'memory');
        if (!existsSync(dir)) return { detail: '无记忆目录' };
        let scanned = 0;
        for (const name of readdirSync(dir)) {
          if (name.endsWith('.md')) scanned += 1;
        }
        return { detail: '记忆 ' + scanned + ' 份（保留策略见注册表）' };
      },
    },
    {
      id: 'storage_scan',
      label: '存储巡检',
      everyMs: 7 * DAY_MS,
      run: async () => {
        let bytes = 0;
        let files = 0;
        const walk = (d) => {
          let names = [];
          try { names = readdirSync(d); } catch { return; }
          for (const n of names) {
            const full = join(d, n);
            try {
              const st = statSync(full);
              if (st.isDirectory()) walk(full);
              else { files += 1; bytes += st.size; }
            } catch { /* 跳过 */ }
          }
        };
        walk(join(dataRoot, 'content'));
        return { detail: files + ' 文件 / ' + (bytes / 1048576).toFixed(1) + ' MB' };
      },
    },
  ];
}
