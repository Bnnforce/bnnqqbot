/**
 * life-sim/index — 生活模拟门面
 *
 * 一个生活环境给人格跑：
 *   runTick()       确保设定/计划 → 按真实时钟推进生活流 → 生活→情绪/八维
 *   turnText()      每轮被动注入 1–2 行（≤300 字符）
 *   detailText()    详细生活（read_life_detail 工具用）
 *   checkHeartbeat() 生活事件驱动冒泡（闸门见 heartbeat.mjs）
 *   todayLife()     /生活流 与 read_her_life 的读取入口
 *
 * 模块只通过 ctx.base.lifeSim 使用本门面；base 不 import 任何模块。
 *
 * @module dsh-bnnqqbot/life-sim
 */
import { join } from 'node:path';
import { dayKey, shParts } from './util.mjs';
import { readConfig, readMaterials, readSettings, lifeRoot, pickSceneName, ACTIVITY_LABELS, readInterests } from './materials.mjs';
import { appendLifeRow } from './caps.mjs';
import { readPlan, writePlan, readState, writeState, prunePlans, plansDir, stateFile } from './store.mjs';
import { ensureSettings, ensurePlan, materialPlan, validatePlan, buildPlanPrompt, buildSettingsPrompt } from './plan.mjs';
import { tick, todayLife, currentBlockOf, prevBlockOf, eventOfBlock, knownGroups } from './tick.mjs';
import { turnText, detailText, lifeSnapshot } from './inject.mjs';
import { checkHeartbeat, inQuietHours, bubbleCandidate, lastMessageAt, buildHeartbeatPrompt } from './heartbeat.mjs';
import { applyLifeMood, writeDayDims, dimsOf, currentAxes, moodWords, DIM_KEYS } from './mood.mjs';

/** 构造门面（base 注入 deps/base 引用）。 */
export function createLifeSim({ deps, base }) {
  const botRoot = () => String(deps?.paths?.bot || '');
  const dataRoot = () => String(deps?.dataRoot || deps?.paths?.userData || '');
  const cfgOf = () => readConfig(botRoot());

  /** 素材快照。 */
  function materials(cfg) {
    return readMaterials({ botRoot: botRoot(), cfg: cfg || cfgOf(), base });
  }

  /**
   * 推进一次（调度任务调用）。
   *
   * 顺序：配置开关 → 素材 → 确保设定 → 确保计划 → tick → 清理旧计划。
   * 任何一步失败都返回原因，不抛。
   */
  async function runTick({ now = Date.now(), forcePlan = false, writeGroups = true } = {}) {
    try {
      const cfg = cfgOf();
      if (!cfg.enabled) return { ok: true, detail: '生活模拟已关闭', skipped: true };
      const dr = dataRoot();
      const br = botRoot();
      const mat = materials(cfg);
      const st = readState(dr);
      const date = dayKey(now, cfg.timezone);

      // ① 生活设定（缺失/素材变化才生成）
      const setR = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: st, dataRoot: dr });
      // ② 当日计划
      const planR = await ensurePlan({ base, botRoot: br, dataRoot: dr, date, now, cfg, materials: mat, state: st, force: forcePlan });
      // ③ 推进生活流（tick 内部会读最新 state 再写，所以重新读一次）
      const st2 = readState(dr);
      const tk = planR.ok && planR.plan
        ? tick({ base, deps, dataRoot: dr, cfg, now, plan: planR.plan, state: st2, writeGroups })
        : { ok: false, date, wrote: false, reason: planR.reason || 'no-plan' };
      // ④ 清理旧计划
      try { prunePlans(dr, cfg.planKeepDays, date); } catch { /* ignore */ }
      const detail = '生活：' + (tk.event ? '推进到「' + (ACTIVITY_LABELS[tk.event?.activity] || tk.event?.activity || '?') + '」' : '无新事件（' + (tk.reason || '?') + '）')
        + '｜计划 ' + (planR.generated ? '新生成(' + planR.source + ')' : (planR.ok ? '沿用' : '无:' + planR.reason))
        + '｜设定 ' + (setR.generated ? '新生成' : (setR.ok ? '沿用' : '无:' + setR.reason));
      return { ok: true, detail, date, wrote: !!tk.wrote, event: tk.event || null, planSource: planR.source || '', settingsGenerated: !!setR.generated };
    } catch (e) {
      return { ok: false, detail: '生活推进失败：' + (e instanceof Error ? e.message : String(e)) };
    }
  }

  /**
   * 每轮注入文本（失败返回空串，绝不抛）。
   *
   * 硬约束：注入字符数 ≤ 人格卡运行时字符数的 30%（且 ≤ cfg.maxInjectChars，默认 300）。
   * 人格卡很小时按 30% 收紧；人格卡不可用时退回 300 字符上限。
   */
  function turnTextOf(scope, peerId, now = Date.now()) {
    try {
      const cfg = cfgOf();
      if (!cfg.enabled) return '';
      let maxByPersona = 300;
      try {
        const card = base && base.persona && typeof base.persona.text === 'function'
          ? String(base.persona.text({ workspace: deps?.workspace, scope: 'group' }) || '')
          : '';
        if (card.length > 0) maxByPersona = Math.max(40, Math.floor(card.length * 0.3));
      } catch { maxByPersona = 300; }
      const cap = Math.min(Number(cfg.maxInjectChars) || 300, maxByPersona, 300);
      return turnText({ dataRoot: dataRoot(), cfg: { ...cfg, maxInjectChars: cap }, deps, now });
    } catch { return ''; }
  }

  /** 详细生活文本。 */
  function detailOf({ groupId = '', date = '', now = Date.now() } = {}) {
    try {
      const cfg = cfgOf();
      return detailText({ dataRoot: dataRoot(), cfg, deps, groupId, date, now });
    } catch (e) {
      return '生活详情读取失败：' + (e instanceof Error ? e.message : String(e));
    }
  }

  /** 今日生活流（/生活流 与 read_her_life 用）。 */
  function todayOf({ groupId = '', limit = 15, now = Date.now() } = {}) {
    try {
      const cfg = cfgOf();
      return todayLife({ base, deps, dataRoot: dataRoot(), cfg, groupId, limit, now });
    } catch { return { found: false, count: 0, items: [], source: 'global' }; }
  }

  /** 今日计划（/生活计划 用）。 */
  function planOf({ date = '', now = Date.now() } = {}) {
    try {
      const cfg = cfgOf();
      const day = String(date || dayKey(now, cfg.timezone));
      const plan = readPlan(dataRoot(), day);
      return { found: !!plan, date: day, plan, snapshot: lifeSnapshot({ dataRoot: dataRoot(), cfg, now }) };
    } catch { return { found: false, date: '', plan: null, snapshot: null }; }
  }

  /** 冒泡检查（任务/手动 /主动 用）。 */
  async function heartbeat({ now = Date.now(), manual = false, force = false, ignoreSleepWindow = false, groupId = '' } = {}) {
    try {
      const cfg = cfgOf();
      if (!cfg.enabled) return { ok: true, sent: 0, detail: '生活模拟已关闭' };
      return await checkHeartbeat({ base, deps, dataRoot: dataRoot(), cfg, now, manual, force, ignoreSleepWindow, groupId });
    } catch (e) {
      return { ok: false, sent: 0, detail: '心跳失败：' + (e instanceof Error ? e.message : String(e)) };
    }
  }

  /** 兴趣清单（B站/心跳/计划共用；缺失返回空，不编造）。 */
  function interestsOf() {
    try {
      return readInterests(botRoot());
    } catch {
      return { found: false, likes: [], avoid: [], groups: [], raw: '' };
    }
  }

  /**
   * 此刻的生活上下文（基础设施：B站逛、心跳等主动能力共用）。
   *
   * @param {{now?:number, groupId?:string}} p
   * @returns {{hasPlan:boolean, date:string, now:object|null, prev:object|null, next:object|null, moodWords:string[], interests:object}}
   */
  function nowContext({ now = Date.now() } = {}) {
    try {
      const cfg = cfgOf();
      const snap = lifeSnapshot({ dataRoot: dataRoot(), cfg, now });
      let words = [];
      try { words = moodWords(currentAxes(deps).axes); } catch { words = []; }
      return {
        hasPlan: snap.hasPlan === true,
        date: snap.date || dayKey(now, cfg.timezone),
        now: snap.now || null,
        prev: snap.prev || null,
        next: snap.next || null,
        moodWords: words,
        interests: interestsOf(),
      };
    } catch {
      return { hasPlan: false, date: '', now: null, prev: null, next: null, moodWords: [], interests: { found: false, likes: [], avoid: [], groups: [] } };
    }
  }

  /**
   * 记一次「她自己的活动」（不是计划里的块，但也要进生活流与最近事件）。
   *
   * 例如刷 B站 看完一个视频：写一条 activity='roam' 的生活流，
   * 同时清空 lastTick 之外的最近事件记录只追加 recent；不覆盖计划块的去重键。
   *
   * @param {{gid?:string, activity:string, detail:string, place?:string, tags?:string[], now?:number, key?:string}} p
   * @returns {{ok:boolean, groups:number}}
   */
  function recordActivity({ gid = '', activity = 'roam', detail = '', place = '', tags = [], now = Date.now(), key = '' } = {}) {
    try {
      const cfg = cfgOf();
      const dr = dataRoot();
      const text = String(detail || '').trim().slice(0, 100);
      if (!text) return { ok: false, groups: 0 };
      const date = dayKey(now, cfg.timezone);
      const time = shParts(now, cfg.timezone);
      const groups = gid ? [String(gid)] : knownGroups(base);
      let wrote = 0;
      // 先读 state，用已知群 + 已写过的群一起落生活流（未指定 gid 时尽量不漏群）
      const st = readState(dr);
      for (const g of groups) {
        try {
          const w = appendLifeRow(deps, g, { at: now, hour: time.hour, activity, detail: text, dayKey: date });
          if (w && w.ok) wrote += 1;
        } catch { /* 单群失败不影响其它群 */ }
      }
      const recent = Array.isArray(st.recent) ? st.recent.slice() : [];
      const evKey = String(key || (date + '|' + activity + '|' + now));
      if (!recent.some((x) => x && x.key === evKey)) {
        recent.unshift({
          key: evKey, date, blockId: '', start: String(time.hour).padStart(2, '0') + ':' + String(time.minute).padStart(2, '0'), end: '',
          activity: String(activity || 'roam'), detail: text,
          place: String(place || ''), people: [], tags: Array.isArray(tags) ? tags.slice(0, 4) : [],
          busy: 0.2, bubble: false, source: 'activity', at: now,
        });
      }
      st.recent = recent.slice(0, 12);
      writeState(dr, st);
      return { ok: true, groups: wrote };
    } catch {
      return { ok: false, groups: 0 };
    }
  }

  /** 生活设定（只读）。 */
  function settingsOf() {
    try {
      const cfg = cfgOf();
      const s = readSettings(botRoot());
      return { ...s, cfg, sceneName: pickSceneName(cfg), botRoot: botRoot(), lifeRoot: lifeRoot(botRoot()) };
    } catch { return { found: false, ok: false, settings: null, errors: ['读取失败'], cfg: {}, sceneName: '' }; }
  }

  /** 强制重生成设定/计划（/生活计划 重生成 或 force）。 */
  async function regenerate({ now = Date.now(), settings = false } = {}) {
    try {
      const cfg = cfgOf();
      if (!cfg.enabled) return { ok: false, error: '生活模拟已关闭' };
      const dr = dataRoot();
      const br = botRoot();
      const mat = materials(cfg);
      let setR = { ok: true, generated: false };
      if (settings) {
        // 清掉自动生成的设定文件，让 ensureSettings 重生成
        try {
          const { unlinkSync } = await import('node:fs');
          const f = join(lifeRoot(br), '生活设定.md');
          const { existsSync } = await import('node:fs');
          if (existsSync(f)) {
            const { readFileSync } = await import('node:fs');
            if (/<!--\s*auto-generated:\s*life-sim/.test(readFileSync(f, 'utf8'))) unlinkSync(f);
          }
        } catch { /* ignore */ }
        const st = readState(dr);
        st.settingsFingerprint = '';
        writeState(dr, st);
        setR = await ensureSettings({ base, botRoot: br, cfg, materials: mat, state: readState(dr), dataRoot: dr });
      }
      const planR = await ensurePlan({ base, botRoot: br, dataRoot: dr, date: dayKey(now, cfg.timezone), now, cfg, materials: mat, state: readState(dr), force: true });
      return { ok: planR.ok, settings: setR, plan: planR };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  return {
    runTick, turnText: turnTextOf, detailText: detailOf, todayLife: todayOf,
    plan: planOf, heartbeat, settings: settingsOf, regenerate,
    interests: interestsOf, nowContext, recordActivity,
    // 供测试与高级调用
    _internals: {
      cfgOf, materials, readPlan, readState, writeState, writePlan,
      tick, checkHeartbeat, bubbleCandidate, inQuietHours, lastMessageAt, buildHeartbeatPrompt,
      ensureSettings, ensurePlan, materialPlan, validatePlan, buildPlanPrompt, buildSettingsPrompt,
      applyLifeMood, writeDayDims, dimsOf, currentAxes, moodWords, DIM_KEYS,
      interestsOf, nowContext, recordActivity,
      todayLife, currentBlockOf, prevBlockOf, eventOfBlock, knownGroups, plansDir, stateFile,
    },
  };
}

export default { createLifeSim };
