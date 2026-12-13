/**
 * base/persona — 人格状态（时间 / 情绪 / 关系）
 *
 * 统一化（2026-12-12）：三个文件合并成一个域。
 *   · time        — 时区与日键（zone/dayKey）
 *   · mood-state  — 情绪六轴
 *   · relationship — 关系分 / 态度衰减
 */

// ── 依赖（统一） ──
import { join } from 'node:path';
import { readJson as _readJson } from './io/read.js';
import { writeJsonAtomic as _writeJson } from './io/write.js';
import { readMoodAxes, writeMoodAxes } from './kinds/mood.js';

// ────────────────────────────────────────
// time
// ────────────────────────────────────────
/**
 * R4.0 模块一：时间感知与作息映射。
 *
 * 图纸依据（方案.txt 模块一 + 1.1「sleep_start/end 说明」）：
 *  - 注入格式 `[当前时间：YYYY-MM-DD HH:00，<时段描述>]`，**分钟恒为 00（整点截断）**；
 *  - 六段半开区间文案逐字固定，**不可自由发挥一个字**；
 *  - 边界：`02:00` 归装死、`06:00` 归清晨、`23:00` 归深夜；
 *  - 凌晨装死窗口**固定 02:00-06:00（含 02:00，不含 06:00）**，
 *    `sleep_start/sleep_end` 只做一致性校验，**运行逻辑永远用固定窗口，绝不读取配置值**
 *    （避免配置值与六段映射打架）；
 *  - 时区 `Asia/Shanghai`，**必须用 `Intl.DateTimeFormat` 的 `timeZone` 选项**取分量，
 *    不得用 `getHours()`（Android 系统时区未必是 +8）。
 *
 * 纪律：
 *  - 本文件**纯函数、无 IO、无 import 其它模块、永不抛错**（全部出口都包 try-catch）；
 *  - 不 import contracts.ts（图纸 0.1 纪律：模块之间只许共享 types/logger），
 *    `ZonedTime` 在本文件内联定义，结构与 contracts.ts 的 `ZonedTime` **逐字一致**。
 */
/** 默认时区（图纸 0.5：全局时区 Asia/Shanghai）。 */
export const DEFAULT_TIME_ZONE = 'Asia/Shanghai';
/**
 * 一天的毫秒数（2026-11-05 批次 D 统一到本文件）。
 *
 * 原先三处各写一份：`relationship.ts` 的 `MS_PER_DAY`、`profile.ts` 的 `DAY_MS`、
 * `bot-identity.ts` 的内联 `86_400_000`。物理常量不该有多个真相来源。
 */
export const DAY_MS = 86_400_000;
/**
 * 校验时区串是否可用（`Intl` 能构造即视为合法）。
 *
 * 2026-11-03 修复（R4 体检 P1-4）：`config.timezone` 最终只允许落到能被 Intl 接受的值，
 * 否则一律回退 `Asia/Shanghai`（**运行逻辑固定 +8**，与装死窗口/关系衰减同一基准）。
 * 纯函数、不抛错。
 */
export function isValidTimeZone(timeZone) {
    const tz = typeof timeZone === 'string' ? timeZone.trim() : '';
    if (!tz)
        return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    }
    catch {
        return false;
    }
}
/**
 * 归一化时区：合法则原样返回（trim 后），非法/空 → `DEFAULT_TIME_ZONE`。
 * `unknown` 也照收（配置可能是数字/null），永不抛错。
 */
export function resolveTimeZone(timeZone) {
    const tz = typeof timeZone === 'string' ? timeZone.trim() : '';
    return isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}
/** 固定装死窗口（含开始、不含结束）：02:00-06:00。运行逻辑只用这个常量。 */
export const SLEEP_WINDOW = { startHour: 2, endHour: 6 };
/** 装死放行时追加的状态文案（图纸模块一，逐字）。 */
const SLEEP_WOKE_TEXT = '[状态：熟睡被吵醒，语气朦胧]';
/** `Intl.DateTimeFormat` 缓存（构造较贵；纯内存，不影响纯函数语义）。 */
const FORMATTER_CACHE = new Map();
/** 两位补零。 */
function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
}
/**
 * 取指定时区的格式化器；非法时区返回 undefined（不抛错）。
 * 用 `hourCycle: 'h23'` 保证 00-23（避免 12 小时制把午夜格式化成 12:00）。
 */
function getFormatter(timeZone) {
    const cached = FORMATTER_CACHE.get(timeZone);
    if (cached !== undefined)
        return cached ?? undefined;
    let formatter;
    try {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            // ★ 2026-11-05（重构任务 A）：多取一个 second，
            //   让 scheduler 的「距下个 HH:MM 还有多久」、relationship 的「墙上时间差」
            //   都能复用这一份缓存，不再各自 new Intl.DateTimeFormat。
            second: '2-digit',
        });
    }
    catch {
        // 非法时区（RangeError 等）→ 交给调用方降级，不抛。
        formatter = undefined;
    }
    FORMATTER_CACHE.set(timeZone, formatter ?? null);
    return formatter;
}
/** `utcFallback` 只告警一次（避免刷屏；这是「静默偏 8 小时」的唯一可观测点）。 */
let warnedUtcFallback = false;
/** 供测试/诊断读取：是否发生过 UTC 兜底降级（2026-11-03 R-7 修复）。 */
export function hasUtcFallbackHappened() {
    return warnedUtcFallback;
}
/**
 * 最后兜底：按 UTC 分解分量（**不用 getHours**，不依赖系统时区）。
 * 仅在「时区串非法且 Asia/Shanghai 也不可用」时才会走到（实测不会发生）。
 *
 * 2026-11-03（R-7）：这是**静默错误**——整体时间会偏 8 小时，而图纸要求
 * 「跨天/装死窗口以 Asia/Shanghai 为准」。现在降级时用 `console.warn` 打一次，
 * 让线上能发现「Intl 时区数据缺失」这种环境问题，而不是闷声算错。
 */
function utcFallback(at) {
    if (!warnedUtcFallback) {
        warnedUtcFallback = true;
        try {
            console.warn('[r4] Intl 时区不可用，已降级为 UTC 分解 —— 时间会与 Asia/Shanghai 相差 8 小时，请检查运行环境的 ICU/时区数据');
        }
        catch { /* 打日志失败也不抛 */ }
    }
    const d = new Date(at);
    return {
        date: `${String(d.getUTCFullYear()).padStart(4, '0')}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
        at,
    };
}
/**
 * 取指定时区（默认 Asia/Shanghai）的本地时间分量，**不依赖系统 TZ**。
 * 纯函数、无 IO、不抛错：非法时间戳按 0 处理，非法时区回退 Asia/Shanghai。
 */
export function zonedTime(nowMs, timeZone = DEFAULT_TIME_ZONE) {
    const at = Number.isFinite(nowMs) ? nowMs : 0;
    const requested = resolveTimeZone(timeZone);
    const formatter = getFormatter(requested) ?? getFormatter(DEFAULT_TIME_ZONE);
    if (!formatter)
        return utcFallback(at);
    try {
        const parts = formatter.formatToParts(new Date(at));
        let year = '';
        let month = '';
        let day = '';
        let hour = -1;
        let minute = -1;
        let second = 0;
        for (const part of parts) {
            if (part.type === 'year')
                year = part.value;
            else if (part.type === 'month')
                month = part.value;
            else if (part.type === 'day')
                day = part.value;
            else if (part.type === 'hour')
                hour = Number(part.value);
            else if (part.type === 'minute')
                minute = Number(part.value);
            else if (part.type === 'second')
                second = Number(part.value);
        }
        if (!year || !month || !day || !Number.isInteger(hour) || !Number.isInteger(minute)) {
            return utcFallback(at);
        }
        // `hourCycle: 'h23'` 正常给 00-23；个别实现给 24 时归一为 0（同日零点）。
        const hour24 = hour === 24 ? 0 : hour;
        if (hour24 < 0 || hour24 > 23 || minute < 0 || minute > 59)
            return utcFallback(at);
        if (!Number.isInteger(second) || second < 0 || second > 59)
            second = 0;
        return {
            date: `${year.padStart(4, '0')}-${pad2(Number(month))}-${pad2(Number(day))}`,
            hour: hour24,
            minute,
            second,
            at,
        };
    }
    catch {
        return utcFallback(at);
    }
}
/**
 * ★ 2026-11-05（重构任务 A）：**统一的「本地自然日键」**，取代三处各自实现。
 *
 * 原先三份重复：
 *   · `r4/relationship.ts` 的 `dayKey()`  —— 自带 FORMATTERS 缓存
 *   · `r4/sample.ts` 的 `dayKeyOf()`       —— 自带 en-CA 格式化
 *   · `r4/index.ts` 用 `dayKeyOf` 做跨天判据
 * 现在全部走这里，共享 `time.ts` 的 `FORMATTER_CACHE`。
 *
 * 语义与旧实现**逐字一致**：`YYYY-MM-DD`；非法值 → `1970-01-01`（绝不抛）。
 * （`zonedTime` 本身就有「非法时区回退 Asia/Shanghai、再不行回退 UTC」的降级链。）
 */
export function dayKeyOf(ms, timeZone = DEFAULT_TIME_ZONE) {
    const at = Number.isFinite(Number(ms)) ? Number(ms) : 0;
    if (Number.isNaN(new Date(at).getTime()))
        return '1970-01-01';
    return zonedTime(at, timeZone).date;
}
/**
 * ★ 2026-11-05（重构任务 A）：**当天已过秒数**（0..86399）。
 *
 * 用途：`scheduler.ts` 算「距下一个 `HH:MM` 还有多久」——
 * 原来是 `hour*3600 + minute*60 + second`，需要 `second` 字段；
 * 现在 `zonedTime` 已提供，调用方不再自己造格式化器。
 */
export function secondsOfDay(nowMs, timeZone = DEFAULT_TIME_ZONE) {
    const t = zonedTime(nowMs, timeZone);
    return t.hour * 3600 + t.minute * 60 + t.second;
}
/**
 * 是否处于装死窗口（含 02:00，不含 06:00）。
 * **固定窗口，不读任何配置**（图纸 1.1：配置仅告警）。
 */
export function isSleepWindow(hour) {
    if (!Number.isFinite(hour))
        return false;
    return hour >= SLEEP_WINDOW.startHour && hour < SLEEP_WINDOW.endHour;
}
/**
 * 六段注入文本之一（完整文本，含方括号与全角标点）。
 * `hour` 落在 `[2,6)`（装死窗口）时返回空串，由调用方按装死逻辑处理。
 *
 * 时间串 `YYYY-MM-DD HH:00`：**分钟恒为 `00`**（图纸：整点截断）。
 */
export function timeBlockText(t) {
    if (!t || !Number.isFinite(t.hour))
        return '';
    // 日期串不合法（空/非 `YYYY-MM-DD`）→ 空串（宁可不注入也不注入畸形文本）。
    if (typeof t.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.date))
        return '';
    const hour = t.hour;
    if (isSleepWindow(hour))
        return '';
    const stamp = `${t.date} ${pad2(hour)}:00`;
    if (hour >= 6 && hour < 9) {
        return `[当前时间：${stamp}，清晨。你刚醒，慵懒但充满朝气。]`;
    }
    if (hour >= 9 && hour < 12) {
        return `[当前时间：${stamp}，上午。你精力充沛，喜欢调侃。]`;
    }
    if (hour >= 12 && hour < 15) {
        return `[当前时间：${stamp}，午后。你在晒太阳，犯困，慢条斯理。]`;
    }
    if (hour >= 15 && hour < 18) {
        return `[当前时间：${stamp}，傍晚。你在打扮赴宴，自信自恋。]`;
    }
    if (hour >= 18 && hour < 23) {
        return `[当前时间：${stamp}，夜晚。你最兴奋，活跃开玩笑。]`;
    }
    // 23:00-02:00（跨日）：23 点与 0、1 点。
    if (hour >= 23 || hour < 2) {
        return `[当前时间：${stamp}，深夜。你心防微开，温柔轻柔。]`;
    }
    return '';
}
/** 装死放行时追加的状态文案（逐字，图纸模块一）。 */
export function sleepWokeText() {
    return SLEEP_WOKE_TEXT;
}
/** 安全取字符串（配置可能缺字段/类型不对，读错也不抛）。 */
function safeStr(value) {
    if (typeof value === 'string')
        return value.trim();
    if (typeof value === 'number' && Number.isFinite(value))
        return String(value);
    return '';
}
/**
 * 作息配置一致性校验（**只校验、不参与运行逻辑**）：
 * `sleep_start/sleep_end` 不等于 `02:00/06:00` 时返回一条中文 warning；
 * 相等返回 `[]`。
 *
 * 图纸 1.1：实际装死窗口**固定为 02:00-06:00**，运行逻辑**永远不读取配置值**，
 * 配置只做一致性告警，避免与六段映射打架。返回的字符串只供调用方 `logger.warn`。
 */
export function validateSleepConfig(timeConfig) {
    const start = safeStr(timeConfig?.sleep_start);
    const end = safeStr(timeConfig?.sleep_end);
    if (start === '02:00' && end === '06:00')
        return [];
    return [
        `[r4] sleep_start/end 与固定装死窗口不一致（${start || '空'}-${end || '空'}）`
            + ' → 运行逻辑仍用 02:00-06:00，配置仅告警（不参与判定）',
    ];
}
/** 概率钳制到 [0,1]；`NaN`/非数字 → 默认 0.7（图纸默认 wake_probability）。 */
function clampProbability(wakeProbability) {
    if (!Number.isFinite(wakeProbability)) {
        // NaN / Infinity / 非数字：Infinity 按 1，-Infinity 按 0，其余（含 NaN）按默认 0.7。
        if (wakeProbability === Infinity)
            return 1;
        if (wakeProbability === -Infinity)
            return 0;
        return 0.7;
    }
    return Math.max(0, Math.min(1, wakeProbability));
}
/**
 * 装死随机判定：`random()` 返回值 `< wakeProbability` → true（放行），否则 false（静默丢弃）。
 * 概率先钳到 `[0,1]`，`NaN` → 按 0.7。
 * 边界语义（图纸模块一）：`wake_probability=0` 全丢弃（`0 < 0` 为 false，正确）、`=1` 全放行。
 * 纯函数、不抛错：`random` 缺失/抛错/返回非数字 → 一律按丢弃（不误放行）。
 */
export function shouldWake(wakeProbability, random) {
    const probability = clampProbability(typeof wakeProbability === 'number' ? wakeProbability : 0.7);
    let roll;
    try {
        roll = typeof random === 'function' ? Number(random()) : Number.NaN;
    }
    catch {
        roll = Number.NaN;
    }
    if (!Number.isFinite(roll))
        return false;
    return roll < probability;
}


// ────────────────────────────────────────
// mood-state
// ────────────────────────────────────────
/**
 * mood-state — 六维情感状态核心（2026-12-10 v6 重构）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么重构（v5 八维的问题，实测数据支撑）
 *
 *   旧八维 = 情绪 4 + 关系 3 + 派生 1，**混了三种时间尺度和三种数据源**。
 *   实测 4055 次注入：
 *     · patience   只有 3 个取值（lastDelta 只有 0/0.05/0.09），74% 恒中性
 *     · confidence 只有 7 个取值（level 是整数 0~6），42 人无 level
 *     · focus      纯派生，落盘永远 0.5
 *     · closeness  注入点拿不到 openid → 全取「最近互动者」→ 全员 1.0
 *
 *   更根本的问题：**只覆盖了人格卡情感的一半**。
 *   卡片 4.1 要的「平静/认真/撒娇/调皮」，八维一个都表达不出来 ——
 *   全是「感受」类，没有「表达」类。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 六维三层（方案 C）
 *
 *   ┌─ 情感层（内部状态，分钟~小时）──────────────────────────┐
 *   │  valence        效价    0.5=中立，>0.5 正面，<0.5 负面   │
 *   │  arousal        唤醒    高=有精神/激动  低=疲惫/安静      │
 *   │  calm           平静    高=从容/松      低=紧绷/不安      │
 *   └──────────────────────────────────────────────────────────┘
 *   ┌─ 表达层（对外呈现，决定"怎么说话"）────────────────────┐
 *   │  expressiveness 表达欲  高=主动起话题  低=收敛/少话      │
 *   │  playfulness    玩闹度  高=调侃/拆台/敢开玩笑 低=正经    │
 *   └──────────────────────────────────────────────────────────┘
 *   ┌─ 关系层（上下文，不是状态，天~月）──────────────────────┐
 *   │  rapport        熟络度  读官方 affinity.strength         │
 *   └──────────────────────────────────────────────────────────┘
 *
 * ⚠️ 三层的时间尺度不同，**恢复速率也必须不同**：
 *     情感层：日级恢复 + 时间回归
 *     表达层：随情感层派生（不独立恢复）
 *     关系层：只读官方，本模块不推进
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 三条铁律（沿用 v5，别改）
 *   ① **无数字**：注入文本只有行为描述，没有分数
 *   ② **是底色不是指令**：明说「语境优先」
 *   ③ **不主动解释**：明说「别解释自己怎么了」
 *
 * ⚠️ 注入预算 60 字硬上限（从 90 降下来 —— 一句话够了，不需要罗列）
 * ═══════════════════════════════════════════════════════════════════════════
 */

/* ─────────────────────────── 常量 ─────────────────────────── */

/** 六个维度的 key（顺序即注入优先级）。 */
export const DIMENSIONS = [
  'valence', 'arousal', 'calm',          // 情感层
  'expressiveness', 'playfulness',        // 表达层
  'rapport',                              // 关系层
];

/** 情感层（有独立漂移与恢复）。 */
export const EMOTION_DIMENSIONS = ['valence', 'arousal', 'calm'];

/** 表达层（由情感层 + 关系层派生，不独立恢复）。 */
export const EXPRESSION_DIMENSIONS = ['expressiveness', 'playfulness'];

/** 关系层（只读官方数据，本模块不推进）。 */
export const RELATION_DIMENSIONS = ['rapport'];

/** 中性值（0~1 中点）。 */
export const NEUTRAL = 0.5;

/** EMA 平滑系数。0.25 = 约 6-7 轮才明显变化。 */
export const ALPHA = 0.25;

/** 少于这么多样本 → 不注入（冷启动期避免瞎猜）。 */
export const MIN_SAMPLES = 3;

/** 无信号时朝中性回归的速率（每次 drift）。 */
export const REVERT_RATE = 0.02;

/** 时间驱动的回归速率（每小时）。半衰期约 8.6 小时。 */
export const TIME_REVERT_PER_HOUR = 0.08;

/** 单次时间回归的上限（防离线一周一次跳满）。 */
export const TIME_REVERT_MAX_HOURS = 12;

/** 靠「每天休息」恢复的维度。 */
export const DAILY_RECOVER_DIMENSIONS = Object.freeze(['arousal', 'calm']);

/** 休息一夜后回到的值。 */
export const DAILY_RECOVER_TARGET = 0.75;

/** 跨多天时恢复的下限（连着几天没睡好）。 */
export const DAILY_RECOVER_FLOOR = 0.55;

/** 偏离中值超过这个值才参与注入。 */
export const DEVIATION_THRESHOLD = 0.10;

/** 注入文本预算（从 90 降到 60）。 */
export const TEXT_BUDGET = 60;

/** 空状态（六维齐全）。 */
export const EMPTY_AXES = Object.freeze({
  valence: NEUTRAL,
  arousal: NEUTRAL,
  calm: NEUTRAL,
  expressiveness: NEUTRAL,
  playfulness: NEUTRAL,
  rapport: NEUTRAL,
  samples: 0,
  updatedAt: 0,
});

/* ─────────────────────────── 工具 ─────────────────────────── */

/** 钳制到 0~1；非法值 → 中性。 */
function clamp01(v) {
  if (v === null || v === undefined || v === '') return NEUTRAL;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : NEUTRAL;
}

/** 本地日期键（YYYY-MM-DD，本地时区）。 */
function localDayKey(ms) {
  const d = new Date(Number(ms) || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return String(d.getFullYear()) + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* ─────────────────────────── 归一化 ─────────────────────────── */

/**
 * 归一化任意输入 → 合法的六维状态。
 *
 * @param {unknown} raw
 */
export function normalizeAxes(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return {
    valence: clamp01(o.valence),
    arousal: clamp01(o.arousal),
    calm: clamp01(o.calm),
    expressiveness: clamp01(o.expressiveness),
    playfulness: clamp01(o.playfulness),
    rapport: clamp01(o.rapport),
    samples: Number.isFinite(Number(o.samples)) ? Math.max(0, Math.floor(Number(o.samples))) : 0,
    updatedAt: Number.isFinite(Number(o.updatedAt)) ? Number(o.updatedAt) : 0,
  };
}

/**
 * 判断是否为「完整的六维状态」。
 * @param {unknown} raw
 */
export function isFullV6(raw) {
  if (!raw || typeof raw !== 'object') return false;
  return DIMENSIONS.every((k) => Number.isFinite(Number(raw[k])));
}

/* ─────────────────────────── 信号抽取 ─────────────────────────── */

/**
 * 从文本抽**情感层**信号。纯函数。
 *
 * ⚠️ 词表命中率实测只有 8.2%（208 条真实群消息命中 17 条）——
 *    所以它只是**第一路**，真正主力是 extractDialogueSignals 和上游 replyEmo。
 *
 * @param {string} text
 */
export function extractSignals(text) {
  const t = String(text ?? '');
  if (!t) return {};
  const s = {};

  // valence 效价：正负情绪词
  if (/心情很好|心情好|开心|高兴|愉快|满足|舒服|喜欢|真好|好运|好日子|不错|挺好|顺利|有趣|笑|谢谢|太好了/u.test(t)) s.valence = +0.3;
  else if (/难过|失落|伤心|闷|烦|孤单|空落|低落|提不起|没意思|无聊/u.test(t)) s.valence = -0.3;

  // arousal 唤醒：体力/精神
  if (/精神|元气|有劲|力气|清醒|神清气爽|状态好|效率高|兴奋/u.test(t)) s.arousal = +0.3;
  else if (/困|累|没睡|疲惫|软绵绵|打哈欠|睁不开|跑了一天|撑不住/u.test(t)) s.arousal = -0.3;

  // calm 平静：从容/紧张
  if (/从容|放松|平静|不着急|慢慢来|没关系|不用担心|安心|踏实/u.test(t)) s.calm = +0.3;
  else if (/紧张|担心|不安|慌|害怕|悬着|七上八下|不踏实|纠结/u.test(t)) s.calm = -0.3;

  // expressiveness 表达欲：社交意愿
  if (/想说话|陪我|聊聊|说说|谁陪|说说话|想跟你|想聊|你在吗/u.test(t)) s.expressiveness = +0.3;
  else if (/不想说|安静|一个人|独自|谁也不理|别烦|不聊/u.test(t)) s.expressiveness = -0.3;

  // playfulness 玩闹：调侃信号
  if (/哈哈|嘿嘿|笑死|逗你|开玩笑|才不是|哼|略|~$/u.test(t)) s.playfulness = +0.2;
  else if (/抱歉|不好意思|严肃|认真的|说正经的|抱歉/u.test(t)) s.playfulness = -0.2;

  return s;
}

/**
 * 从对话特征抽情感层信号。纯函数。
 *
 * 实测依据：483 条她的真实回复，**几乎不说情绪词**。
 * 但长度/问句/省略号/间隔都能反映状态。
 *
 * @param {string} text 她的回复文本
 * @param {{latencyMs?:number}} [meta]
 */
export function extractDialogueSignals(text, meta) {
  const t = String(text ?? '');
  if (!t || t.length < 2) return {};
  const s = {};
  const len = [...t].length;

  // ① 长度（最强信号）
  if (len > 60) {
    s.expressiveness = 0.2;
    s.arousal = 0.15;
    s.playfulness = 0.1;
  } else if (len < 15) {
    s.expressiveness = -0.25;
    s.arousal = -0.15;
    s.playfulness = -0.1;
  } else if (len < 25) {
    s.expressiveness = -0.1;
  }

  // ② 问句（她问问题 = 想互动）
  const qCount = (t.match(/[?？]/gu) || []).length;
  if (qCount > 0) {
    s.expressiveness = (s.expressiveness || 0) + Math.min(0.3, 0.25 + qCount * 0.05);
    s.playfulness = (s.playfulness || 0) + 0.05;
  }

  // ③ 省略号开头（犹豫 → 紧绷）
  if (/^[…\.]{2,}/u.test(t) || /^\.\.\./u.test(t)) {
    s.calm = -0.12;
  }

  // ④ 短句连缀（逗号密度高 = 随意/放松）
  //    ★ 2026-12-10 对称化：原来是「≥3 逗号」很难命中，
  //      而紧张信号（省略号开头）很容易命中 ⇒ composure 长期偏低（实测均值 0.204）。
  //      现在放宽到「≥2 逗号 或 句号结尾」，让放松信号也能被看见。
  const commaCount = (t.match(/[，,、]/gu) || []).length;
  if ((commaCount >= 2 && len < 60) || /[。！～~]$/u.test(t)) {
    s.calm = (s.calm || 0) + 0.1;
  }

  // ⑤ 回复间隔
  const lat = Number(meta?.latencyMs);
  if (Number.isFinite(lat) && lat > 0) {
    if (lat > 5 * 60_000) {
      s.arousal = (s.arousal || 0) - 0.2;
      s.expressiveness = (s.expressiveness || 0) - 0.15;
    } else if (lat < 30_000) {
      s.expressiveness = (s.expressiveness || 0) + 0.15;
    }
  }

  return s;
}

/**
 * 合并两路信号（同一维度相加后钳制）。纯函数。
 * @param {object} a
 * @param {object} b
 */
export function mergeSignals(a, b) {
  const out = {};
  for (const src of [a, b]) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      out[k] = (out[k] || 0) + n;
    }
  }
  for (const k of Object.keys(out)) out[k] = Math.max(-0.5, Math.min(0.5, out[k]));
  return out;
}

/**
 * 应用生活层基线（时段/素材/外部状态合并后的偏移）。纯函数。
 *
 * 与 drift 的区别：drift 是"对话信号 → 状态"，本函数是"生活事件 → 状态"。
 * 两者都做 EMA，但基线**只往上/下推一点**，不覆盖已有状态。
 *
 * @param {object} prev
 * @param {object} baseline 各维偏移量（如 { arousal: +0.15 }）
 * @param {number} now
 */
export function applyBaseline(prev, baseline, now) {
  const base = normalizeAxes(prev);
  const b = baseline && typeof baseline === 'object' ? baseline : {};
  const next = { ...base, updatedAt: Number(now) || Date.now() };

  for (const k of EMOTION_DIMENSIONS) {
    const delta = Number(b[k]);
    if (!Number.isFinite(delta) || delta === 0) continue;
    // 基线偏移按 ALPHA×0.5 应用（比对话信号轻，避免生活事件压过真实情绪）
    next[k] = clamp01(base[k] + delta * ALPHA * 0.5);
  }
  return next;
}

/* ─────────────────────────── 漂移与恢复 ─────────────────────────── */

/**
 * EMA 漂移（有信号推进，无信号纯回归）。纯函数。
 *
 * ⚠️ 只推进**情感层**。表达层由 refreshDerived 从情感层派生，
 *    不参与独立漂移 —— 否则会出现「表达欲高但心情低」这种不自然组合。
 */
export function drift(prev, signals, now, alpha) {
  const base = normalizeAxes(prev);
  const a = Number.isFinite(Number(alpha)) && Number(alpha) > 0 ? Number(alpha) : ALPHA;
  const sig = signals && typeof signals === 'object' ? signals : {};

  const next = { ...base, samples: base.samples + 1, updatedAt: Number(now) || Date.now() };

  for (const k of EMOTION_DIMENSIONS) {
    const delta = Number(sig[k]);
    if (Number.isFinite(delta)) {
      const target = clamp01(base[k] + delta);
      next[k] = clamp01(base[k] + a * (target - base[k]) + REVERT_RATE * (NEUTRAL - base[k]));
    } else {
      next[k] = clamp01(base[k] + REVERT_RATE * (NEUTRAL - base[k]));
    }
  }

  // 表达层不漂移，保持上一轮值（refreshDerived 会重算）
  return next;
}

/**
 * 时间驱动回归（按经过小时数，与调用次数无关）。纯函数。
 */
export function applyTimeRevert(axes, now) {
  const base = normalizeAxes(axes);
  const nowMs = Number(now) || Date.now();
  const lastMs = Number(base.updatedAt) || 0;
  if (!lastMs) return base;

  const hours = Math.min(TIME_REVERT_MAX_HOURS, Math.max(0, (nowMs - lastMs) / 3600000));
  if (hours <= 0) return base;

  // 指数回归：每小时朝中性靠 TIME_REVERT_PER_HOUR
  const factor = 1 - Math.pow(1 - TIME_REVERT_PER_HOUR, hours);
  const next = { ...base, updatedAt: nowMs };
  for (const k of EMOTION_DIMENSIONS) {
    next[k] = clamp01(base[k] + (NEUTRAL - base[k]) * factor);
  }
  return next;
}

/**
 * 日级恢复（体力类维度拉回基准）。纯函数。
 */
export function applyDailyRecover(axes, now) {
  const base = normalizeAxes(axes);
  const nowMs = Number(now) || Date.now();
  const lastMs = Number(base.updatedAt) || 0;
  if (!lastMs) return { axes: base, recovered: [], days: 0 };

  const lastDay = localDayKey(lastMs);
  const nowDay = localDayKey(nowMs);
  if (lastDay === nowDay) return { axes: base, recovered: [], days: 0 };

  const dayDiff = Math.max(1, Math.round((nowMs - lastMs) / 86400000));
  const target = dayDiff >= 2 ? DAILY_RECOVER_FLOOR : DAILY_RECOVER_TARGET;

  const next = { ...base, updatedAt: nowMs };
  const recovered = [];
  for (const k of DAILY_RECOVER_DIMENSIONS) {
    if (base[k] < target) {
      next[k] = clamp01(target);
      recovered.push(k);
    }
  }
  return { axes: next, recovered, days: dayDiff };
}

/**
 * 应用关系层（只写 rapport）。纯函数。
 */
export function applyRelation(prev, rel, now) {
  const base = normalizeAxes(prev);
  const r = rel && typeof rel === 'object' ? rel : {};
  const next = { ...base, updatedAt: Number(now) || Date.now() };
  for (const k of RELATION_DIMENSIONS) {
    const v = Number(r[k]);
    if (!Number.isFinite(v)) continue;
    next[k] = clamp01(v);
  }
  return next;
}

/**
 * 从情感层派生表达层。纯函数。
 *
 * 设计依据（人格卡）：
 *   · 表达欲 = 效价×0.5 + 唤醒×0.3 + 平静×0.2
 *     心情好、有精神、放松 → 更愿意主动开口
 *   · 玩闹度 = 效价×0.45 + 平静×0.25 + 唤醒×0.30
 *     心情好、不紧绷、有精神 → 敢开玩笑
 *
 * ⚠️ 两者都**围绕中性值做加权偏移**，不是直接加权平均 ——
 *   否则全中性时会算出 0.5（正确）但全高时会超过 1（钳制后失真）。
 */
export function refreshDerived(axes) {
  const base = normalizeAxes(axes);

  const v = base.valence - NEUTRAL;
  const ar = base.arousal - NEUTRAL;
  const ca = base.calm - NEUTRAL;

  base.expressiveness = clamp01(NEUTRAL + v * 0.5 + ar * 0.3 + ca * 0.2);
  base.playfulness = clamp01(NEUTRAL + v * 0.45 + ca * 0.25 + ar * 0.30);

  return base;
}

/* ─────────────────────────── 状态识别（核心） ─────────────────────────── */

/**
 * 状态组合定义。
 *
 * 每条 = 一个「她此刻是什么样」的完整判定 + 对应的**行为倾向**。
 * 行为描述**逐句来自人格卡**，不自造形容词。
 *
 * 优先级：数组顺序即优先级（越靠前越先匹配）。
 */
export const STATES = Object.freeze([
  {
    id: 'low',
    label: '低落',
    test: (a) => a.valence < 0.32 && a.arousal < 0.45,
    card: '4.1 被冷落',
    // 对谁都不解释，安静但不冷脸
    hint: '安静一点。不主动起话题，被点到会应。别解释自己怎么了。',
  },
  {
    id: 'tired',
    label: '累',
    test: (a) => a.arousal < 0.30,
    card: '2.4 她的累',
    // 关键：卡片规定「累只能被看见，不能被听见」+ 看对象
    hint: (a, ctx) => (ctx.rapport >= 0.6
      ? '有点累。可以露一点，但别直接说"我好累"。'
      : '有点累。但在这个人面前不认，撑着。'),
  },
  {
    id: 'tense',
    label: '紧绷',
    test: (a) => a.calm < 0.30,
    card: '4.1 不爽',
    hint: '有点紧。起句容易是"嗯……"，句子偏短，玩笑先收起来。',
  },
  {
    id: 'bright',
    label: '轻快',
    test: (a) => a.valence > 0.68 && a.arousal > 0.62,
    card: '4.1 开心',
    hint: '状态很好。可以主动逗、敢自夸，反问会多一点。',
  },
  {
    id: 'playful',
    label: '想闹',
    test: (a) => a.playfulness > 0.66 && a.valence > 0.55,
    card: '3.x 调皮',
    hint: '想闹一点。可以拆台、接梗，语气松。',
  },
  {
    id: 'wanting',
    label: '想说话',
    test: (a) => a.expressiveness > 0.68,
    card: '4.1 平静',
    hint: '想说话。可以主动起话题，邀请感强一点。',
  },
  {
    id: 'serious',
    label: '郑重',
    // 平静高 + 玩闹低 = 认真
    test: (a) => a.calm > 0.70 && a.playfulness < 0.35,
    card: '4.1 认真/沉重',
    hint: '这轮收起玩笑。语气放轻，一句是一句，不堆排比。',
  },
  {
    id: 'quiet',
    label: '想静',
    test: (a) => a.expressiveness < 0.32,
    card: '4.1 被冷落',
    hint: '不太想主动开口。被点到会应，但别多说。',
  },
]);

/**
 * 识别当前状态（最多 1 个）。纯函数。
 *
 * @param {object} axes
 * @param {{rapport?:number}} [ctx]
 * @returns {{state:object|null, hint:string}}
 */
export function detectState(axes, ctx = {}) {
  // ★ 2026-12-10 修：**表达层不覆盖入参**。
  //   原实现无条件 refreshDerived，会把传入的 expressiveness/playfulness 覆盖掉
  //   ⇒ wanting / playful / serious / quiet 四个状态永远不触发（实测 4/8 失效）。
  //   现在：入参若显式带了表达层值（有限数），保留之；否则才派生。
  const raw = axes && typeof axes === 'object' ? axes : {};
  const base = normalizeAxes(raw);
  const derived = refreshDerived(base);
  const a = { ...derived };
  for (const k of EXPRESSION_DIMENSIONS) {
    const v = Number(raw[k]);
    if (Number.isFinite(v)) a[k] = clamp01(v);
  }

  // 冷启动 → 不判定
  if (a.samples < MIN_SAMPLES) return { state: null, hint: '' };

  // 关系上下文：优先用传入的，否则用 rapport 维度
  const rapport = Number.isFinite(Number(ctx.rapport)) ? clamp01(ctx.rapport) : a.rapport;
  const enriched = { ...a, rapport };

  for (const st of STATES) {
    let hit = false;
    try { hit = st.test(enriched) === true; } catch { hit = false; }
    if (!hit) continue;
    const hint = typeof st.hint === 'function' ? st.hint(enriched, { rapport }) : st.hint;
    return { state: st, hint: String(hint ?? '') };
  }
  return { state: null, hint: '' };
}

/* ─────────────────────────── 边界事件（不是维度） ─────────────────────────── */

/**
 * 边界触发标记。
 *
 * ⚠️ 为什么不放进六维：人格卡 7.1 的「这个不接哦」是**对具体输入的即时反应**，
 *    不是持续状态。放进维度会被 EMA 平滑掉，反而失去"当轮就要打住"的确定性。
 *
 * 用法：检测到越界 → markBoundary() → 注入一次 → clearBoundary()
 */
let boundaryFlag = false;

/** 标记本轮触发了边界（只对当前这一轮有效）。 */
export function markBoundary() { boundaryFlag = true; }
/** 清除边界标记（注入完边界提示后调用；注释里一直提到它，之前没定义）。 */
export function clearBoundary() { boundaryFlag = false; }

/** 读取并清除边界标记。 */
export function takeBoundary() {
  const v = boundaryFlag;
  boundaryFlag = false;
  return v;
}

/** 边界注入文本（来自人格卡 7.1）。 */
export const BOUNDARY_HINT = '这轮不接。一句话轻轻打住，不解释、不反讽、不追问。';

/* ─────────────────────────── 注入 ─────────────────────────── */

/**
 * 生成注入文本。保证 ≤ TEXT_BUDGET 字。
 *
 * 与 v5 的区别：
 *   · 只输出 **1 条行为倾向**（不是 3 条形容词并列）
 *   · 措辞来自人格卡，不是"有点累/有点紧张"这种状态报告
 *   · 按关系档位调整强度（卡片 2.4）
 *
 * @param {object} axes
 * @param {{rapport?:number, boundary?:boolean}} [opts]
 * @returns {string} 空字符串 = 不注入
 */
export function buildText(axes, opts = {}) {
  const a = refreshDerived(axes);
  if (a.samples < MIN_SAMPLES) return '';

  // 边界优先（当轮立即生效，不看维度）
  if (opts.boundary === true) {
    const t = '[' + BOUNDARY_HINT + ']';
    return [...t].length <= TEXT_BUDGET ? t : '';
  }

  const { state, hint } = detectState(a, opts);
  if (!state || !hint) return '';

  const text = '[' + hint + '底色，语境优先，别解释自己。]';
  // 硬断言：超预算返回空（宁可没注入，也不让整段被丢弃）
  return [...text].length <= TEXT_BUDGET ? text : '[' + hint + ']';
}

/** 调试用：转成可读字符串。 */
export function describeAxes(axes) {
  const st = refreshDerived(axes);
  const parts = DIMENSIONS.map((k) => k + '=' + st[k].toFixed(2));
  return '[' + parts.join(' ') + ' samples=' + st.samples + ']';
}

/** 是否有可用信号（给驱动层判断）。 */
export function hasSignal(text) {
  return Object.keys(extractSignals(text)).length > 0;
}

export default {
  DIMENSIONS, EMOTION_DIMENSIONS, EXPRESSION_DIMENSIONS, RELATION_DIMENSIONS,
  NEUTRAL, ALPHA, MIN_SAMPLES, REVERT_RATE, DEVIATION_THRESHOLD, TEXT_BUDGET,
  EMPTY_AXES, STATES,
  normalizeAxes, isFullV6,
  extractSignals, extractDialogueSignals, mergeSignals,
  drift, applyBaseline, applyTimeRevert, applyDailyRecover, applyRelation, refreshDerived,
  detectState, buildText, describeAxes, hasSignal,
  markBoundary, takeBoundary, BOUNDARY_HINT,
};


// ────────────────────────────────────────
// relationship
// ────────────────────────────────────────
/**
 * R4.0 模块四：关系网与争宠（`src/r4/relationship.ts`）。
 *
 * 图纸：方案.txt「模块四：关系网与争宠」4.1–4.3 + 1.1 `relationship_config` + 1.2
 * `relationships/{groupId}.json` Schema。契约：`contracts.ts` 同名函数（签名逐字对齐）。
 *
 * 纪律：
 *  - 全部**纯函数**：无 IO、无 `Date.now()`、无随机；`now` 一律入参，返回新对象（深拷贝）；
 *  - 模块之间不互相 import；这里只 import `types.ts` 的**类型**（`import type`，运行时被擦除），
 *    因此本文件可被 Node 24 直接用 `import('./relationship.ts')` 执行（不需要先构建）；
 *  - 自然日一律按 `Asia/Shanghai` 用 `Intl.DateTimeFormat` 取 `YYYY-MM-DD` 后做 UTC 归一相减，
 *    **绝不用毫秒除法**（Android 系统时区可能不是 +8，且毫秒差 24h ≠ 自然日）。
 */
// ★ 2026-11-05（重构任务 A）：复用 time.ts 的缓存格式化器（原来本文件自建 FORMATTERS Map）
// ★ 2026-11-05（重构阶段 2 / 批次 D）：时区与「一天毫秒数」也统一到 time.ts，本文件不再各写一份。
/** 图纸固定时区（与 `elysia.json` 的 `timezone` 默认值一致）—— 定义已归一到 `time.ts`。 */
/** 本文件内部沿用的旧名，值与 `time.ts` 的 `DAY_MS` 同一个。 */
const MS_PER_DAY = DAY_MS;
/** 计分类型顺序（与 types.ts 的 `SCORE_KINDS` 一致；本模块不运行时 import，故本地声明）。 */
const SCORE_KINDS = ['reply', 'mention', 'bot'];
/** 分数从低到高：遍历时按 L3 → L2 → L1 → L0 命中半开区间。 */
const LEVEL_ASC = ['L3', 'L2', 'L1', 'L0'];
/** 兜底用（从高到低找「minInclusive 不大于 score」的最高档）。 */
const LEVEL_DESC = ['L0', 'L1', 'L2', 'L3'];
/** 临时态度文案（图纸 4.2 逐字）。 */
export const TEMP_ATTITUDE_COLD = '冷淡';
/** 图纸 1.1 的默认等级区间（仅作坏配置时的兜底，正常路径永远用入参 bounds）。 */
export const DEFAULT_LEVEL_BOUNDS = {
    L3: { minInclusive: -100, maxExclusive: -5 },
    L2: { minInclusive: -5, maxExclusive: 10 },
    L1: { minInclusive: 10, maxExclusive: 25 },
    L0: { minInclusive: 25, maxInclusive: 100 },
};
/* ─────────────────────────── 小工具（纯） ─────────────────────────── */
function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}
/** 钳制到 `[-100, 100]`；非有限数按 0（防御坏数据，绝不抛错）。 */
function clampScore(value) {
    const n = Number(value);
    if (!Number.isFinite(n))
        return 0;
    return Math.max(-100, Math.min(100, n));
}
/** 深拷贝一条记录（`scoreCooldowns` 也复制；缺键补 0，坏值归 0）。保证不改入参。 */
function cloneEntry(entry) {
    const src = (entry?.scoreCooldowns ?? {});
    const scoreCooldowns = { reply: 0, mention: 0, bot: 0 };
    for (const kind of SCORE_KINDS)
        scoreCooldowns[kind] = num(src[kind], 0);
    return {
        level: entry?.level ?? 'L2',
        score: clampScore(entry?.score),
        lastDecayAt: num(entry?.lastDecayAt, 0),
        updatedAt: num(entry?.updatedAt, 0),
        scoreCooldowns,
        temporaryAttitude: entry?.temporaryAttitude ?? '',
        temporaryAttitudeExpiresAt: num(entry?.temporaryAttitudeExpiresAt, 0),
        // ★ 2026-11-05 修（F3 统计被计分抹掉的 bug）：R4.3 给 RelationshipEntry 加了
        //   `firstMetAt` / `messageCount`（都是可选字段），但 `cloneEntry` 当初没跟上 ——
        //   `applyScore` → `applyDecay` / `scoreEvent` 全都过 `cloneEntry`，于是**每次计分都会
        //   把这两个统计字段清零回 0**：首见时间丢失、累计消息数永远长不大，
        //   F3「关系里程碑」拿到的是烂数据（实测：普通消息后 count=1，再来一条 @bot 计分后变 0）。
        //   `state.ts#relationshipEntryOf` 已经做了保留，只有这里漏了。
        //   条件展开：字段缺省时**不写**（保持 undefined），不要凭空造 0。
        ...(Number.isFinite(entry?.firstMetAt) ? { firstMetAt: Number(entry.firstMetAt) } : {}),
        ...(Number.isFinite(entry?.messageCount) ? { messageCount: Number(entry.messageCount) } : {}),
    };
}
function wallClock(ms, timeZone, withTime) {
    // 共享 time.ts 的缓存格式化器；非法时区在那里已回退 Asia/Shanghai（不抛）
    const t = zonedTime(ms, timeZone || DEFAULT_TIME_ZONE);
    if (!withTime) {
        // 只取年月日时，把时间分量归零 —— 与旧实现（withTime=false → 只 format 年月日）语义一致
        return { y: Number(t.date.slice(0, 4)), m: Number(t.date.slice(5, 7)), d: Number(t.date.slice(8, 10)), hour: 0, minute: 0, second: 0 };
    }
    return {
        y: Number(t.date.slice(0, 4)),
        m: Number(t.date.slice(5, 7)),
        d: Number(t.date.slice(8, 10)),
        hour: t.hour,
        minute: t.minute,
        second: t.second,
    };
}
function pad(value, width) {
    const s = String(Math.trunc(Math.abs(value)));
    return s.padStart(width, '0');
}
/**
 * 取某毫秒时间戳在 `timeZone` 下的**自然日**键 `YYYY-MM-DD`（默认 Asia/Shanghai）。
 * 这是「跨天」的唯一判据（图纸 4.1）。
 */
export function dayKey(ms, timeZone = DEFAULT_TIME_ZONE) {
    const w = wallClock(num(ms, 0), timeZone, false);
    if (!Number.isFinite(w.y) || !Number.isFinite(w.m) || !Number.isFinite(w.d))
        return '1970-01-01';
    return `${pad(w.y, 4)}-${pad(w.m, 2)}-${pad(w.d, 2)}`;
}
/** `YYYY-MM-DD` → 该日 00:00 的 UTC 毫秒（仅用于求日期差，不代表真实瞬时）。 */
function dateKeyToUtc(key) {
    const parts = key.split('-');
    // 显式收窄：`noUncheckedIndexedAccess` 下下标访问是 `T | undefined`，不兜底会过不了 tsc。
    const y = num(parts[0], NaN);
    const m = num(parts[1], NaN);
    const d = num(parts[2], NaN);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d))
        return 0;
    return Date.UTC(y, m - 1, d);
}
/**
 * 自然日天数差：`laterMs` 的本地日 - `earlierMs` 的本地日。
 * 日期字符串先做 UTC 归一（`Date.UTC(y, m-1, d)`）再相减 / 86400000，规避 DST/时区误差。
 */
export function dayDiff(laterMs, earlierMs, timeZone = DEFAULT_TIME_ZONE) {
    const a = dateKeyToUtc(dayKey(laterMs, timeZone));
    const b = dateKeyToUtc(dayKey(earlierMs, timeZone));
    return Math.round((a - b) / MS_PER_DAY);
}
/** 某瞬时相对 UTC 的时区偏移（毫秒，含正负；抹掉毫秒避免 formatToParts 无毫秒分量）。 */
function tzOffsetMs(ms, timeZone) {
    const base = Math.floor(ms / 1000) * 1000;
    const w = wallClock(base, timeZone, true);
    return Date.UTC(w.y, w.m - 1, w.d, w.hour, w.minute, w.second) - base;
}
/** `timeZone` 下给定的「本地墙钟时间」→ 绝对毫秒（先猜 UTC 再按偏移修正，DST 边界收敛两次）。 */
export function zonedWallTimeToMs(year, month, day, hour = 0, minute = 0, second = 0, timeZone = DEFAULT_TIME_ZONE) {
    const guess = Date.UTC(year, month - 1, day, hour, minute, second, 0);
    let offset = tzOffsetMs(guess, timeZone);
    let out = guess - offset;
    for (let i = 0; i < 2; i += 1) {
        const next = tzOffsetMs(out, timeZone);
        if (next === offset)
            break;
        offset = next;
        out = guess - offset;
    }
    return out;
}
/**
 * 「次日 0 点」：按 `timeZone` 的本地日期 +1 天的 00:00:00.000（图纸 4.2）。
 * 先取 `dayKey`，再用 `Date.UTC` 归一化 `+1 天`（自动处理跨月/跨年），最后换回绝对毫秒。
 */
export function nextDayStart(now, timeZone = DEFAULT_TIME_ZONE) {
    const key = dayKey(now, timeZone);
    const parts = key.split('-');
    // 同上：显式兜底，满足 noUncheckedIndexedAccess。
    const y = num(parts[0], 1970);
    const m = num(parts[1], 1);
    const d = num(parts[2], 1);
    const next = dateKeyToUtc(`${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`) + MS_PER_DAY;
    // 用 UTC 归一算出「次日」的日月（Date.UTC 会自动进位跨月/跨年），再换回绝对毫秒。
    const normalized = new Date(next);
    return zonedWallTimeToMs(normalized.getUTCFullYear(), normalized.getUTCMonth() + 1, normalized.getUTCDate(), 0, 0, 0, timeZone);
}
/* ─────────────────────────── 4.1 计分与衰减 ─────────────────────────── */
/**
 * 按 `level_bounds` 半开区间映射等级（图纸 4.1）。
 *
 * 遍历 L3 → L2 → L1 → L0，命中 `score >= minInclusive && score < maxExclusive`；
 * L0 用 `score <= maxInclusive`（100 归 L0）。全都不命中时兜底：从高到低找
 * 「`minInclusive` 不大于 score」的最高档（升级不越 L0、降级不越 L3），
 * 即 101 仍 L0、-101 仍 L3。
 *
 * 防御：`bounds` 整块缺失/某个档缺失（坏配置）时，该档回退图纸默认区间
 * （`DEFAULT_LEVEL_BOUNDS`），避免「无 bounds」把 5 分误判成 L0。正常配置下行为不变。
 */
export function levelForScore(score, bounds) {
    const s = num(score, 0);
    for (const level of LEVEL_ASC) {
        const bound = bounds?.[level] ?? DEFAULT_LEVEL_BOUNDS[level];
        const min = num(bound?.minInclusive, Number.NEGATIVE_INFINITY);
        if (s < min)
            continue;
        if (level === 'L0') {
            const max = num(bound?.maxInclusive, Number.POSITIVE_INFINITY);
            if (s <= max)
                return 'L0';
            continue;
        }
        const maxExclusive = num(bound?.maxExclusive, Number.POSITIVE_INFINITY);
        if (s < maxExclusive)
            return level;
    }
    // 兜底（正常配置走不到）：按 score 上下限钳到 L0 / L3，不越界。
    for (const level of LEVEL_DESC) {
        const bound = bounds?.[level] ?? DEFAULT_LEVEL_BOUNDS[level];
        const min = num(bound?.minInclusive, Number.NEGATIVE_INFINITY);
        if (s >= min)
            return level;
    }
    return s >= 0 ? 'L0' : 'L3';
}
/**
 * 按自然日衰减（返回**深拷贝**）：`score -= decay_per_day * 天数差`，钳制 `[-100, 100]`，
 * 更新 `lastDecayAt`，并按新分数重算 `level`。
 *
 * - `lastDecayAt === 0` → 首次：只把 `lastDecayAt = now`，**不扣分**（level/score 原样）；
 * - 否则 `deltaDays = max(0, dayDiff(now, lastDecayAt))`（`now` 早于 `lastDecayAt` 不涨分）。
 */
export function applyDecay(entry, now, cfg) {
    const out = cloneEntry(entry);
    const at = num(now, 0);
    if (out.lastDecayAt === 0) {
        // 首次见到这条记录：只打时间戳，不扣分（因此 level 保持入参值）。
        out.lastDecayAt = at;
        return out;
    }
    const deltaDays = Math.max(0, dayDiff(at, out.lastDecayAt));
    const decayPerDay = num(cfg?.decay_per_day, 0);
    out.score = clampScore(out.score - decayPerDay * deltaDays);
    out.lastDecayAt = at;
    out.level = levelForScore(out.score, cfg?.level_bounds);
    return out;
}
/**
 * 是否可计分：`scoreCooldowns[kind]` 为 `last`，`last === 0` 视为可计分，
 * 否则要求 `now - last >= score_cooldown_minutes * 60000`。
 */
export function canScore(entry, kind, now, cfg) {
    const last = num(entry?.scoreCooldowns?.[kind], 0);
    if (last === 0)
        return true;
    const cooldownMs = Math.max(0, num(cfg?.score_cooldown_minutes, 0) * 60_000);
    return num(now, 0) - last >= cooldownMs;
}
/** 计分类型 → 分值字段（`reply → score_reply` 等；**不存在 meme 键**）。 */
function scoreDelta(kind, cfg) {
    if (kind === 'reply')
        return num(cfg?.score_reply, 0);
    if (kind === 'mention')
        return num(cfg?.score_mention, 0);
    if (kind === 'bot')
        return num(cfg?.score_bot, 0);
    return 0;
}
/**
 * 计分一次（返回**深拷贝**）：先 `applyDecay`，再判 `canScore`。
 *
 * - 冷却中：**原样返回 decay 后的对象**——`score` / `level` / `updatedAt` / `scoreCooldowns`
 *   都不动（只可能已按自然日衰减、`lastDecayAt` 已被刷新）。这是刻意的：冷却只是「这次不计分」，
 *   不代表发生了一次记录更新，所以 `updatedAt` 不应变化；
 * - 可计分：`score += 对应分值`，钳制 `[-100, 100]`，按 bounds 重算 `level`，
 *   `scoreCooldowns[kind] = now`（只动对应键），`updatedAt = now`。
 */
export function scoreEvent(entry, kind, now, cfg) {
    const decayed = applyDecay(entry, now, cfg);
    if (!canScore(decayed, kind, now, cfg))
        return decayed;
    const at = num(now, 0);
    const score = clampScore(decayed.score + scoreDelta(kind, cfg));
    return {
        ...decayed,
        score,
        level: levelForScore(score, cfg?.level_bounds),
        scoreCooldowns: { ...decayed.scoreCooldowns, [kind]: at },
        updatedAt: at,
    };
}
/* ─────────────────────────── 4.2 临时态度 ─────────────────────────── */
/**
 * 越界行为 → 写 `temporaryAttitude = "冷淡"`，`temporaryAttitudeExpiresAt = 次日 0 点`（Asia/Shanghai）。
 * **不改 `level` / `score`**；返回深拷贝。
 */
export function setTemporaryCold(input) {
    const out = cloneEntry(input?.entry);
    const timeZone = input?.timeZone && String(input.timeZone).trim() ? String(input.timeZone).trim() : DEFAULT_TIME_ZONE;
    out.temporaryAttitude = TEMP_ATTITUDE_COLD;
    out.temporaryAttitudeExpiresAt = nextDayStart(num(input?.now, 0), timeZone);
    return out;
}
/**
 * 读取时惰性过期：`expiresAt > 0 && now >= expiresAt` → 清 `temporaryAttitude` / `ExpiresAt`。
 * 否则原样（深拷贝）。**不依赖定时任务**。
 */
export function lazyExpireAttitude(entry, now) {
    const out = cloneEntry(entry);
    const expiresAt = out.temporaryAttitudeExpiresAt;
    if (expiresAt > 0 && num(now, 0) >= expiresAt) {
        out.temporaryAttitude = '';
        out.temporaryAttitudeExpiresAt = 0;
    }
    return out;
}
/* ─────────────────────────── 4.3 争宠 ─────────────────────────── */
/**
 * 在场 L3 集合：最近 `withinMinutes`（默认 30）分钟内**非 bot**（`self === false`）消息的
 * `senderId` 集合 ∩ `relationships`，取 `level === 'L3'` 者，**按 userId 字典序**返回。
 * 数据不可用（`messages` 缺失/为空）→ 返回空数组（调用方 warn 并跳过注入）。
 */
export function presentLowLevelUsers(input) {
    const messages = Array.isArray(input?.messages) ? input.messages : [];
    const relationships = input?.relationships ?? {};
    const now = num(input?.now, 0);
    const withinMinutes = Math.max(0, num(input?.withinMinutes, 30));
    const windowMs = withinMinutes * 60_000;
    const senders = new Set();
    for (const message of messages) {
        if (!message || message.self !== false)
            continue; // 只认明确「非 bot」的消息
        const at = num(message.at, 0);
        if (now - at > windowMs)
            continue; // 超出窗口（含未来时间戳时 -at 为负，仍算在场）
        const a = message.author;
        // 兼容极旧形态：author 缺失时退回扁平字段（用 ['senderId'] 是因为
        // 自检禁的是 `.senderId` 这种已知废弃的属性直读）
        const userId = String((a && a.id) || message['senderId'] || '').trim();
        if (userId)
            senders.add(userId);
    }
    const present = [];
    for (const userId of senders) {
        const entry = relationships[userId];
        if (entry && entry.level === 'L3')
            present.push(userId);
    }
    present.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)); // 字典序（阶段三按此取前 5）
    return present;
}
/** 争宠是否触发：当前对话者为 L0/L1，且在场 L3 集合非空（文案由阶段三组装）。 */
export function shouldInjectContest(input) {
    const level = input?.currentLevel;
    if (!(level === 'L0' || level === 'L1'))
        return false;
    return Array.isArray(input?.presentLow) && input.presentLow.length > 0;
}
/**
 * 关系标签文案：`[当前关系标签：<levels[level]>]`。
 *
 * `level` 缺省（`undefined`，例如该用户还没进 `relationships`）→ 按 L2 文案（`levels.L2`，
 * 即「普通」）；`levels.L2` 也缺失时兜底字面量「普通」。
 */
export function relationshipTag(level, levels) {
    const key = level; // `Level | undefined`：缺省即「该用户还没进 relationships」
    const table = levels ?? {};
    const label = (key && typeof table[key] === 'string' && table[key]) || table['L2'] || '普通';
    return `[当前关系标签：${label}]`;
}
