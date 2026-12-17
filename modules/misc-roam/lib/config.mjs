/**
 * roam/config — 上网逛逛的参数
 *
 * 与旧插件版差异：**不 import pack-paths**。
 * 路径由调用方传 deps（基础层统一给），这样模块装在 Bot/modules 下也能用。
 *
 * 优先级：deps 覆盖 > 配置文件 > DEFAULT_CONFIG
 *
 * @module dsh-bnnqqbot/roam/config
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 配置文件名（扁平，跟随其它 kind 惯例）。 */
export const CONFIG_FILE_NAME = 'roam-config.json';
/** 状态目录名。 */
export const STATE_DIR_NAME = 'roam';
/** 诊断日志文件名。 */
export const DIAG_FILE_NAME = 'roam-diag.log';

/**
 * 默认配置。
 *
 * ⚠️ 用户要求「一天 2 条」，所以 dailyCap 默认 2。
 */
export const DEFAULT_CONFIG = Object.freeze({
  /** 总开关。默认开——主人明确要这个功能。 */
  enabled: true,
  /** 最长时长（秒）。超了不看——长视频字幕太长、抽帧太多。 */
  maxDurationSec: 1800,
  /** 最短时长（秒）。太短没内容可聊。 */
  minDurationSec: 30,
  /** 字幕截断上限（字符）。 */
  subtitleMaxChars: 3000,
  /** 是否走画面通道。 */
  videoshotEnabled: true,
  /** 下几张雪碧图。 */
  videoshotMaxPages: 1,
  /** 说出来的字数上限。硬约束，防她念稿。 */
  promptMaxChars: 70,
  /** 每群每小时最多响应几个链接。 */
  perGroupHourlyCap: 2,
  /** 剪贴板/分享模式。 */
  proactiveShareMode: 'always',
  /** 每人每小时最多 /看 几次。 */
  perUserHourlyCap: 3,
  /** ★ 每群每天最多主动逛几次 —— 主人定的是 2。
   *  字段名必须叫 dailyProactiveCap（core.shouldRoam 按这个名字读）。 */
  dailyProactiveCap: 2,
  /** 主动逛的最小间隔（毫秒）。6 小时配合 cap=2 = 早晚各一次。
   *  字段名必须叫 roamIntervalMs（core.shouldRoam 按这个名字读）。 */
  roamIntervalMs: 6 * 3600_000,
  /** 要求群最近活跃才逛（防对着空气说话）。 */
  requireActiveGroup: true,
  /** 群活跃回看窗口（毫秒）。30 分钟内没人说话就不逛。 */
  activeLookbackMs: 30 * 60 * 1000,
  /** 时区（用于判定「一天」和作息窗口）。 */
  timezone: 'Asia/Shanghai',
  /** 睡眠窗口 {start, end} 小时，这期间不主动逛。
   *  ⚠️ 必须是对象 {start,end}，不是数组 —— inSleepWindow() 按对象读。 */
  sleepWindow: { start: 0, end: 8 },
  /** 被 @ 后的响应窗口（分钟）。 */
  responseWindowMin: 5,
  /** 每群每小时最多响应几次。 */
  perGroupPerHour: 2,
  /** 抓字幕的超时（毫秒）。 */
  fetchTimeoutMs: 12000,
  /** 请求间隔（毫秒），防限流。 */
  requestGapMs: 800,
  /** 连续失败多少次开熔断。 */
  circuitFailThreshold: 3,
  /** 熔断时长（毫秒）。 */
  circuitCooldownMs: 30 * 60 * 1000,
  /** 说出去的话的预算——防她一天发太多。 */
  speakBudget: { roam: 2, link: 3, watch: 3 },
});

/**
 * 解析配置：默认值 ← 配置文件 ← 调用方覆盖。
 *
 * @param {object} [deps] 基础层 deps（取 paths）
 * @param {object} [over] 调用方覆盖
 * @returns {object}
 */
export function resolveConfig(deps, over = {}) {
  let fromFile = {};
  try {
    const f = configFile(deps);
    if (f && existsSync(f)) {
      const raw = JSON.parse(readFileSync(f, 'utf8'));
      if (raw && typeof raw === 'object') fromFile = raw;
    }
  } catch { /* 配置坏了用默认，不抛 */ }

  const merged = { ...DEFAULT_CONFIG, ...fromFile, ...(over && typeof over === 'object' ? over : {}) };

  // sleepWindow 归一化：数组 [a,b] 也接受（旧配置兼容）
  if (Array.isArray(merged.sleepWindow) && merged.sleepWindow.length >= 2) {
    merged.sleepWindow = { start: Number(merged.sleepWindow[0]), end: Number(merged.sleepWindow[1]) };
  }
  if (!merged.sleepWindow || typeof merged.sleepWindow !== 'object') {
    merged.sleepWindow = DEFAULT_CONFIG.sleepWindow;
  }

  // 数值字段兜底
  for (const k of Object.keys(DEFAULT_CONFIG)) {
    if (typeof DEFAULT_CONFIG[k] === 'number' && !Number.isFinite(Number(merged[k]))) {
      merged[k] = DEFAULT_CONFIG[k];
    }
  }
  return merged;
}

/** 取数据根（优先 deps.paths.userData）。 */
function dataRootOf(deps) {
  try {
    if (deps && deps.paths && deps.paths.userData) return String(deps.paths.userData);
  } catch { /* ignore */ }
  return '';
}

/** 配置文件路径。 */
export function configFile(deps) {
  const root = dataRootOf(deps);
  return root ? join(root, CONFIG_FILE_NAME) : '';
}

/** 状态目录。 */
export function stateDir(deps) {
  const root = dataRootOf(deps);
  return root ? join(root, 'content', STATE_DIR_NAME) : '';
}

/** 诊断文件路径。 */
export function diagFile(deps) {
  const root = dataRootOf(deps);
  return root ? join(root, 'logs', DIAG_FILE_NAME) : '';
}

/** 当前毫秒（做成函数便于测试注入）。 */
export function nowMs() {
  return Date.now();
}

export default { DEFAULT_CONFIG, resolveConfig, configFile, stateDir, diagFile, nowMs, CONFIG_FILE_NAME, STATE_DIR_NAME, DIAG_FILE_NAME };
