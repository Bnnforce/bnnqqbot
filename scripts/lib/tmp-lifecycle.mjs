/**
 * scripts/lib/tmp-lifecycle.mjs — 测试/脚本临时目录的生命周期治理（唯一实现）
 *
 * 为什么有它（2026-12-21 实测）：
 *   scripts/check.mjs 里 65 处 mkdtempSync，只有 21 处配了 rmSync；跑一次 check 就在
 *   os.tmpdir() 留下 13 个 bnn-* 目录。在生产设备上 os.tmpdir() 是应用私有目录，
 *   长期累积成 2.8GB 垃圾；而测试脚本各自写清理分支，漏一个就永久泄漏。
 *
 * 这一层给出统一的「创建即登记、退出即清理」：任何脚本（包括被 check 以子进程拉起的
 * e2e / quality / release-checklist / dev 脚本）只要在顶部 markTestProcess()，
 * 临时目录就自动托管，不需要每个 block 手写 rmSync。
 *
 * 做法（改根而不是打补丁）：
 *   · 模块加载时把 process.env.TMPDIR 指向本进程专属的隔离根
 *     <真实 tmpdir>/bnn-testproc-<pid>-<随机>/，并把它登记为「退出即删」；
 *   · 后续所有 os.tmpdir() / mkdtempSync(join(os.tmpdir(), ...)) / 业务代码里的
 *     diag 临时日志，全部落进这个隔离根 —— 不用改 65 处调用点，也不会漏；
 *   · 子进程继承 TMPDIR，同样落进父进程的隔离根（父子共用一次清理）；
 *   · 进程正常退出 / SIGINT / SIGTERM / SIGHUP / uncaughtException 时整体删除隔离根；
 *     哪怕调用方 mkdtemp 后忘了 rmSync、或者 block 中途抛错，都不会留垃圾。
 *
 * 注意事项：
 *   · TMPDIR 只在 POSIX 上被 os.tmpdir() 读取；Windows 用 TEMP/TMP，这里一并设置。
 *   · 必须在任何业务模块 import 之前调用 markTestProcess()（diag.js 在模块加载时
 *     就确定了日志路径；晚调用会写进真实 tmpdir）。
 *   · 子进程若自己再调用 markTestProcess()，会再套一层自己的隔离根（父目录退出时
 *     一并删掉），幂等安全。
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 本进程创建的临时目录（含隔离根与 mkdtemp 登记；顺序即创建顺序）。 */
const created = [];
let installed = false;
let cleaning = false;
let ownRoot = '';
let realTmpRoot = '';

function realTmp() {
  try { return realTmpRoot || tmpdir(); } catch { return realTmpRoot || ''; }
}

/**
 * 清掉本进程创建的临时目录（倒序）。
 * @returns {{removed:number, failed:number}}
 */
export function cleanupTmp() {
  let removed = 0;
  let failed = 0;
  const dirs = [...created].reverse();
  if (ownRoot && !dirs.includes(ownRoot)) dirs.unshift(ownRoot);
  for (const dir of dirs) {
    try { statSync(dir); } catch { continue; }
    try {
      rmSync(dir, { recursive: true, force: true });
      removed += 1;
    } catch { failed += 1; }
  }
  created.length = 0;
  // 兜底：只删本进程 pid 命名的 diag 测试日志（防止 TMPDIR 被业务改写后残留）。
  const t = realTmp();
  if (t) {
    try {
      const own = 'bnn-diag-test-' + String(process.pid) + '.log';
      if (readdirSync(t).includes(own)) { rmSync(join(t, own), { force: true }); removed += 1; }
    } catch { /* ignore */ }
  }
  return { removed, failed };
}

/**
 * 标记本进程为测试/工具进程：安装退出清理 + 隔离 tmpdir。
 *
 * 必须在任何业务模块 import 之前调用（diag.js 的日志路径在模块加载时就确定）。
 * 重复调用安全（幂等）。
 */
export function markTestProcess() {
  if (installed) return;
  installed = true;
  process.env.BNN_DIAG_TEST = '1';

  realTmpRoot = tmpdir();

  // 隔离根：本进程独占；退出时整棵删除 —— check 的 65 处 mkdtemp、业务代码的 diag
  // 临时日志、子进程（e2e/smoke/quality 等）都在这棵树下面。
  const rand = Math.random().toString(36).slice(2, 8);
  ownRoot = join(realTmpRoot, 'bnn-testproc-' + String(process.pid) + '-' + rand);
  try { mkdirSync(ownRoot, { recursive: true }); } catch { ownRoot = ''; }
  if (ownRoot) {
    for (const key of ['TMPDIR', 'TMP', 'TEMP']) {
      // 保留原值（如果是父进程的隔离根，退出时会被父进程一起带走）。
      process.env[key] = ownRoot;
    }
    created.push(ownRoot);
  }

  const onExit = () => {
    if (cleaning) return;
    cleaning = true;
    cleanupTmp();
  };
  process.once('exit', onExit);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(sig, () => {
      onExit();
      process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }[sig] || 0));
    });
  }
  process.once('uncaughtException', (err) => {
    onExit();
    // 不吞异常：打印后按 Node 默认语义以 1 退出
    try { console.error(err && err.stack ? err.stack : String(err)); } catch { /* ignore */ }
    process.exit(1);
  });
}

/** 是否已经标记过（诊断/自检用）。 */
export function isTestProcessMarked() {
  return installed;
}

/** 本进程创建并仍待清理的临时目录列表（只读副本，测试用）。 */
export function createdTmpDirs() {
  return created.slice();
}

/** 当前生效的 tmpdir（子进程覆盖 TMPDIR 后重读）。 */
export function tmpRoot() {
  return realTmp();
}

/** 本进程的隔离根（未标记时为空串）。 */
export function isolatedTmpRoot() {
  return ownRoot;
}
