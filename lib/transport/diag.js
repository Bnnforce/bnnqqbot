/**
 * transport/diag — 出站诊断日志
 *
 * 为什么需要：插件里"改了没生效"的排查成本很高（要重启才能看）。
 * 这里把关键决策点写成一行行 JSON，落到固定文件，重启后直接看。
 *
 * 文件：{DSH_HOME}/qqbot-bnn-diag.log（自动轮转，保留最近 400 行）
 *
 * 记录内容：
 *   · 每次发送走哪条路径（send / buffer-flush / stream）
 *   · 切成几条、每条多少字节
 *   · 配置保存的结果与失败原因
 *
 * @module dsh-bnnqqbot/transport/diag
 */
import { appendFileSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { currentTraceId } from '../base/trace.js';

/**
 * 日志文件路径。
 *
 * ⚠️ 测试隔离：`BNN_DIAG_TEST=1` 时写到临时文件，绝不污染生产日志。
 *
 * 为什么需要：check.mjs 里的行为断言会真的调用 newcomer/mood 引擎，
 * 它们内部会 diag()。之前这些测试数据直接写进了
 * `~/.dsh/qqbot-bnn-diag.log`，生产日志里混进 `g-test`、`peer:""`
 * 这类假记录 —— 排查真问题时会被误导，也不好清理。
 */
const LOG_PATH = (() => {
  if (String(process.env.BNN_DIAG_TEST || '') === '1') {
    return join(tmpdir(), 'bnn-diag-test-' + String(process.pid) + '.log');
  }
  return join(homedir(), '.dsh', 'qqbot-bnn-diag.log');
})();
/** 超过这个大小就裁掉前面一半 */
const MAX_BYTES = 256 * 1024;

/**
 * 文件大小缓存（-1 = 未知）。
 *
 * 为什么：diag() 每条消息被调 5–7 次，之前每次 existsSync + statSync + appendFileSync
 * 三个同步 syscall；在外部存储上这是每条消息白花的开销。现在只在首次/每 128 次写入时
 * stat 一次，其余直接用累加的字节数判断轮转。
 */
let cachedBytes = -1;
let writesSinceStat = 0;

/**
 * 写一条诊断。
 *
 * @param {string} event
 * @param {object} data
 */
export function diag(event, data = {}) {
  try {
    const tid = currentTraceId();
        const line = JSON.stringify({ at: new Date().toISOString(), event, ...(tid ? { traceId: tid } : {}), ...data }) + '\n';
    if (cachedBytes < 0 || writesSinceStat >= 128) {
      try { cachedBytes = statSync(LOG_PATH).size; } catch { cachedBytes = 0; }
      writesSinceStat = 0;
    }
    // 简单轮转：超过上限时只留最后 200 行
    if (cachedBytes > MAX_BYTES) {
      try {
        const kept = readFileSync(LOG_PATH, 'utf8').split('\n').slice(-200).join('\n');
        writeFileSync(LOG_PATH, kept + '\n', 'utf8');
        cachedBytes = Buffer.byteLength(kept + '\n', 'utf8');
      } catch { cachedBytes = 0; /* 轮转失败不影响写入 */ }
    }
    appendFileSync(LOG_PATH, line, 'utf8');
    cachedBytes += Buffer.byteLength(line, 'utf8');
    writesSinceStat += 1;
  } catch { cachedBytes = -1; /* 诊断失败绝不影响主流程 */ }
}

/** 日志路径（面板显示用） */
export function diagPath() {
  return LOG_PATH;
}

/** 读最近 N 条（面板显示用） */
export function readDiag(limit = 30) {
  try {
    const text = readFileSync(LOG_PATH, 'utf8');
    return text.split('\n').filter(Boolean).slice(-limit).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}
