import { existsSync, readdirSync, statSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createZip } from '../modules/zip-write.js';
import { resolvePersona } from '../persona/source.js';
import { diag } from '../transport/diag.js';

/**
 * 导出数据备份（用户数据 + 人格 + 恢复说明 → zip，落在 {工作区}/Bot/备份/）。
 *
 * 面板 `data.backup` 与 QQ 命令 `/备份` 共用这一份实现，避免两处逻辑漂移。
 *
 * @param {object} base 基础层对象（需要 workspace / dataRoot）
 * @returns {{ok:true,path:string,bytes:number,files:number,skipped:string[],skippedCount:number}|{ok:false,code:string,message:string}}
 */
export function exportBackup(base) {
  try {
    const ws = String(base.workspace || '');
    if (!ws) return { ok: false, code: 'bnn/not-ready', message: '工作区未就绪，无法确定备份位置' };
    // 上限：文件数与总量（备份是给人拷走的，别把媒体缓存/超大日志打进去）；可被 backup.* 覆盖
    const limits = (base.config && base.config.backup) || {};
    const MAX_FILES = Math.min(100000, Math.max(500, Number(limits.maxFiles) || 5000));
    const MAX_TOTAL_MB = Math.min(2048, Math.max(8, Number(limits.maxTotalMB) || 64));
    const MAX_FILE_MB = Math.min(512, Math.max(1, Number(limits.maxFileMB) || 8));
    const MAX_BYTES = MAX_TOTAL_MB * 1024 * 1024;
    const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
    const entries = [];
    const skipped = [];
    let bytes = 0;
    const addTree = (rootDir, prefix, skipNames = new Set()) => {
      if (!rootDir || !existsSync(rootDir)) return;
      const walk = (dir, rel) => {
        let names = [];
        try { names = readdirSync(dir); } catch { return; }
        for (const n of names.sort()) {
          if (skipNames.has(n) || n.startsWith('.') && n !== '.gitignore') continue;
          const full = join(dir, n);
          const nextRel = rel ? rel + '/' + n : n;
          let st;
          try { st = statSync(full); } catch { continue; }
          if (st.isDirectory()) { walk(full, nextRel); continue; }
          if (entries.length >= MAX_FILES || bytes >= MAX_BYTES) { skipped.push(nextRel + '（超出备份上限）'); continue; }
          if (st.size > MAX_FILE_BYTES) { skipped.push(nextRel + '（单文件超过 ' + MAX_FILE_MB + 'MB）'); continue; }
          try {
            const data = readFileSync(full);
            entries.push({ path: prefix + '/' + nextRel, data });
            bytes += data.length;
          } catch { skipped.push(nextRel + '（读取失败）'); }
        }
      };
      walk(rootDir, '');
    };
    addTree(base.dataRoot, '用户数据', new Set(['media']));
    // 人格（角色卡/规则/选择配置）
    try {
      const p = resolvePersona(ws);
      addTree(p.personasDir, '人格/角色卡');
      addTree(p.rulesDir, '人格/规则');
      const cfgFile = join(p.root, 'persona-config.json');
      if (existsSync(cfgFile) && statSync(cfgFile).size <= MAX_FILE_BYTES) {
        entries.push({ path: '人格/persona-config.json', data: readFileSync(cfgFile) });
      }
    } catch { /* 人格目录缺失不影响备份 */ }

    if (entries.length === 0) return { ok: false, code: 'bnn/backup-empty', message: '还没有可备份的数据（用户数据/人格都是空的）' };
    entries.push({
      path: 'README-恢复说明.txt',
      data: [
        'BnnBot 数据备份',
        '生成时间：' + new Date().toISOString(),
        '包含：用户数据/（群记忆、小传、生日、积分…）+ 人格/（角色卡、规则、选择配置）',
        '',
        '恢复办法（停掉插件后操作）：',
        '1. 解压本 zip；',
        '2. 把 用户数据/ 里的内容覆盖到 {工作区}/Bot/用户数据/；',
        '3. 把 人格/ 里的内容覆盖到 {工作区}/Bot/人格/；',
        '4. 重启 DSH。',
        '',
        '注意：备份不含 QQ 凭据（AppID/AppSecret 在 DSH profile 配置里），也不含 Bot/modules 代码。',
        '',
      ].join('\n'),
    });
    const zip = createZip(entries);
    const dir = join(ws, 'Bot', '备份');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const file = join(dir, 'bnn-backup-' + stamp + '.zip');
    writeFileSync(file, zip);
    diag('data.backup', { files: entries.length, bytes: zip.length, skipped: skipped.length });
    return { ok: true, path: file, bytes: zip.length, files: entries.length, skipped: skipped.slice(0, 20), skippedCount: skipped.length };
  } catch (e) {
    return { ok: false, code: 'bnn/backup-failed', message: e instanceof Error ? e.message : String(e) };
  }

}
