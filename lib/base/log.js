/**
 * base/log — 统一结构化日志（4.0）
 *
 * 与 diag() 的分工：
 *   · diag()：现有的「诊断事件」薄封装，事件名/落盘位置（~/.dsh/qqbot-bnn-diag.log）保持不变；
 *     4.0 起同时镜像一份到这里的结构化日志（带级别/模块）。
 *   · log()：级别 + 模块 + traceId 的结构化日志，落 {dataRoot}/logs/bnn-YYYY-MM-DD.log，
 *     warn/error 另落 logs/error-YYYY-MM-DD.log；内存环形缓冲最近 500 条供面板查询。
 *
 * 保留天数由 config.logging.keepDays 控制（默认 7，1..90），configureLog 时清理过期文件。
 * 测试隔离：BNN_DIAG_TEST=1 时默认不写盘（只留内存），避免污染生产 logs/。
 *
 * @module dsh-bnnbot/base/log
 */
import { appendFileSync, readdirSync, unlinkSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { currentTrace, currentTraceId } from './trace.js';

export const LEVELS = Object.freeze(['debug', 'info', 'warn', 'error']);
const RING_MAX = 500;
const DAY_RE = /^(?:bnn|error)-(\d{4}-\d{2}-\d{2})\.log$/;

let ring = [];
let logsDir = '';
let keepDays = 7;
let fileWrite = true;
let seq = 0;

/** 是否在测试进程里（不写盘） */
function testMode() {
  return String(process.env.BNN_DIAG_TEST || '') === '1';
}

/**
 * 配置日志落盘。
 * @param {{dataRoot?:string, keepDays?:number, persist?:boolean}} p
 */
export function configureLog({ dataRoot = '', keepDays: kd = 7, persist = true } = {}) {
  logsDir = dataRoot ? join(String(dataRoot), 'logs') : '';
  const n = Number(kd);
  keepDays = Number.isFinite(n) && n >= 1 && n <= 90 ? Math.floor(n) : 7;
  fileWrite = persist !== false && !testMode();
  if (fileWrite && logsDir) {
    try { mkdirSync(logsDir, { recursive: true }); } catch { /* ignore */ }
    pruneOld();
  }
}

/** 清理超过保留天数的日志文件（按文件名日期，不依赖 mtime） */
export function pruneOld(now = Date.now()) {
  if (!logsDir) return 0;
  let removed = 0;
  const cutoff = now - keepDays * 86400_000;
  try {
    for (const name of readdirSync(logsDir)) {
      const m = DAY_RE.exec(name);
      if (!m) continue;
      const t = Date.parse(m[1] + 'T23:59:59');
      if (Number.isFinite(t) && t < cutoff) {
        try { unlinkSync(join(logsDir, name)); removed += 1; } catch { /* ignore */ }
      }
    }
  } catch { /* 目录不存在 */ }
  return removed;
}

function dayOf(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function appendLine(file, line) {
  if (!fileWrite || !logsDir) return;
  try { appendFileSync(join(logsDir, file), line + '\n', 'utf8'); } catch { /* 日志失败绝不影响主流程 */ }
}

/**
 * 写一条结构化日志。
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {string} module 模块/子系统名（如 'gateway' / 'misc-kb'）
 * @param {string} message 可读消息
 * @param {object} [data] 附加结构化字段
 */
export function log(level, module, message, data = {}) {
  try {
    const lv = LEVELS.includes(String(level)) ? String(level) : 'info';
    const now = new Date();
    let tid = '';
    try { tid = currentTraceId() || ''; } catch { /* ignore */ }
    let pf = '';
    try { const t = currentTrace(); pf = t && t.platform ? String(t.platform) : ''; } catch { /* ignore */ }
    const entry = {
      i: (seq += 1),
      at: now.toISOString(),
      level: lv,
      module: String(module || 'app'),
      ...(tid ? { traceId: tid } : {}),
      ...(pf ? { platform: pf } : {}),
      message: String(message ?? '').slice(0, 2000),
      ...(data && typeof data === 'object' && Object.keys(data).length > 0 ? { data } : {}),
    };
    ring.push(entry);
    if (ring.length > RING_MAX) ring.splice(0, ring.length - RING_MAX);
    const line = JSON.stringify(entry);
    const day = dayOf(now);
    appendLine('bnn-' + day + '.log', line);
    if (lv === 'warn' || lv === 'error') appendLine('error-' + day + '.log', line);
    return entry;
  } catch { return null; }
}

export const debug = (m, msg, d) => log('debug', m, msg, d);
export const info = (m, msg, d) => log('info', m, msg, d);
export const warn = (m, msg, d) => log('warn', m, msg, d);
export const error = (m, msg, d) => log('error', m, msg, d);

/**
 * 查内存里的最近日志（面板用）。
 * @param {{level?:string, module?:string, keyword?:string, limit?:number}} q
 */
export function queryLogs({ level = '', module = '', keyword = '', limit = 200 } = {}) {
  const min = level ? LEVELS.indexOf(String(level)) : -1;
  const kw = String(keyword || '').toLowerCase();
  const mod = String(module || '');
  let out = ring.filter((e) => {
    if (min >= 0 && LEVELS.indexOf(e.level) < min) return false;
    if (mod && !String(e.module).includes(mod)) return false;
    if (kw && !(e.message + ' ' + JSON.stringify(e.data || {})).toLowerCase().includes(kw)) return false;
    return true;
  });
  const n = Math.max(1, Math.min(Number(limit) || 200, RING_MAX));
  out = out.slice(-n);
  return { total: ring.length, matched: out.length, entries: out };
}

/** 日志落盘目录与保留策略（面板/自检用） */
export function logInfo() {
  return { dir: logsDir, keepDays, persist: fileWrite, ring: ring.length };
}

/** 清空内存缓冲（测试用） */
export function clearLogs() {
  ring = [];
}

export default { LEVELS, configureLog, pruneOld, log, debug, info, warn, error, queryLogs, logInfo, clearLogs };
