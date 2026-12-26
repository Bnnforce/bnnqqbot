/**
 * life-sim/plan — 生活设定与每日计划
 *
 * 两件由 LLM 做的事（有边界、可失败关闭）：
 *   ① 生活设定：职业/最近日常/生活习惯/作息/常去的地方 → {Bot}/生活/生活设定.md
 *      只在文件缺失或素材指纹变化时生成；用户手改过的文件不覆盖。
 *   ② 当日计划：3–6 个时段活动（起止/活动/细节/地点/同伴/情绪标签/忙碌度/冒泡窗）
 *      每天最多生成 1 次；校验不过重试 1 次，仍不过 → 回退「素材计划」。
 *
 * 素材计划不是编的：细节来自事件库原句、地点来自场所表、时间来自作息设定；
 * source 标明 'material'，不冒充 LLM。
 *
 * @module dsh-bnnqqbot/life-sim/plan
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { dayKey, shParts, hashText, clip, minutesOf, hhmmOf } from './util.mjs';
import { ACTIVITY_KINDS, ACTIVITY_LABELS, TAG_KINDS, readMaterials, parseSettings, lifeRoot } from './materials.mjs';
import { readPlan, writePlan, readState, writeState } from './store.mjs';

/** 设定文件路径。 */
export function settingsFile(botRoot) {
  return join(lifeRoot(botRoot), '生活设定.md');
}

/** 是否自动生成的文件（有标记）。 */
function isAutoSettings(raw) {
  return /<!--\s*auto-generated:\s*life-sim/.test(String(raw || ''));
}

/** 从模型输出里抠 JSON（容忍代码围栏与前后废话）。 */
export function extractJson(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  const body = fenced ? fenced[1].trim() : s;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

/** 用模型生成文本（带一次重试；推理模型只出 reasoning 时也重试）。 */
async function ask(base, { system, user, maxTokens = 1200, source }) {
  if (!base || typeof base.generateText !== 'function') return { ok: false, error: 'NO_LLM' };
  const req = { system, user, maxTokens, source: source || 'qqbot-bnn:life-sim' };
  let r = await base.generateText(req);
  if (!r || r.ok !== true || r.degraded === 'reasoning-only' || !String(r.text || '').trim()) {
    await new Promise((res) => setTimeout(res, 400));
    r = await base.generateText(req);
  }
  if (!r || r.ok !== true) return { ok: false, error: r?.error || 'EMPTY' };
  if (r.degraded === 'reasoning-only') return { ok: false, error: 'REASONING_ONLY' };
  const text = String(r.text || '').trim();
  return text ? { ok: true, text } : { ok: false, error: 'EMPTY' };
}

/* ─────────────────────────── 生活设定 ─────────────────────────── */

/** 拼生活设定的 prompt。 */
export function buildSettingsPrompt(materials) {
  const lines = [];
  lines.push('请为下面这个角色生成一份「生活设定」，供生活模拟器长期使用。');
  lines.push('要求：');
  lines.push('- 只输出 Markdown，不要解释、不要代码围栏。');
  lines.push('- 必须包含以下二级标题，每个标题下 1–4 条以短横线开头的列表项：');
  lines.push('  ## 职业');
  lines.push('  ## 最近日常');
  lines.push('  ## 生活习惯');
  lines.push('  ## 作息时间（必须包含「- 起床：HH:MM」和「- 入睡：HH:MM」，可加「- 午休：HH:MM-HH:MM」）');
  lines.push('  ## 常去的地方（只能从下面给出的场所里选，写 3–5 个）');
  lines.push('- 职业要符合她的身份与场景，不要写「AI/机器人/助手/客服」这类现实职业。');
  lines.push('- 作息与习惯要像真人：起床、吃饭、忙正事、歇着、入睡，时间合理。');
  lines.push('- 不要编造场景里不存在的人物；不要写与角色卡矛盾的内容。');
  lines.push('');
  if (materials.sceneDesc) lines.push('【场景描述】\n' + clip(materials.sceneDesc, 900));
  const placeList = [];
  for (const arr of Object.values(materials.places || {})) for (const p of arr) if (!placeList.includes(p)) placeList.push(p);
  if (placeList.length) lines.push('【可用场所】' + placeList.join('、'));
  if (materials.people && materials.people.length) {
    lines.push('【场景人物】' + materials.people.map((p) => p.name).join('、'));
  }
  if (materials.personaText) lines.push('【角色摘要】\n' + clip(materials.personaText, 1200));
  if (materials.tasteText) lines.push('【人生清单（节选）】\n' + clip(materials.tasteText, 600));
  if (materials.interests && materials.interests.found) {
    const it = materials.interests;
    if (it.groups && it.groups.length) {
      const gs = it.groups.map((g) => g.name + '：' + g.likes.slice(0, 5).join('、'));
      lines.push('【兴趣与想做的事（可写进最近日常，不要逐条照抄）】\n' + clip(gs.join('\n'), 700));
    }
    if (it.avoid && it.avoid.length) lines.push('【她不喜欢/会避开的东西】' + it.avoid.slice(0, 16).join('、'));
  }
  const samples = [];
  for (const [slot, arr] of Object.entries(materials.events || {})) {
    for (const e of (arr || []).slice(0, 2)) samples.push('[' + slot + '] ' + e.text);
  }
  if (samples.length) lines.push('【生活素材样例】\n' + samples.slice(0, 8).join('\n'));
  return {
    system: '你是生活模拟器的设定生成器。你只输出符合格式要求的 Markdown 生活设定，不输出解释或思考过程。',
    user: lines.join('\n'),
    maxTokens: 1200,
    source: 'qqbot-bnn:life-settings',
  };
}

/**
 * 确保生活设定存在。
 *
 * 规则：
 *   · 文件存在且不是自动生成的（用户手写/手改）→ 不动；
 *   · 文件存在且是自动生成，指纹没变 → 不动；
 *   · 缺失/指纹变了 → 生成一次（失败不写假设定）。
 *
 * @returns {Promise<{ok:boolean, generated:boolean, reason?:string}>}
 */
export async function ensureSettings({ base, botRoot, cfg, materials, state, dataRoot }) {
  const file = settingsFile(botRoot);
  let raw = '';
  try { raw = existsSync(file) ? String(readFileSync(file, 'utf8') || '') : ''; } catch { raw = ''; }
  const fp = materials.fingerprint;
  const st = state || readState(dataRoot);
  if (raw.trim()) {
    const auto = isAutoSettings(raw);
    const parsed = parseSettings(raw);
    if (!auto) {
      // 用户手写：永远尊重；只记指纹避免反复判断
      if (st.settingsFingerprint !== 'user:' + fp) {
        st.settingsFingerprint = 'user:' + fp;
        st.settingsAt = st.settingsAt || Date.now();
        writeState(dataRoot, st);
      }
      return { ok: true, generated: false, reason: 'user-file' };
    }
    if (parsed.ok && st.settingsFingerprint === fp) return { ok: true, generated: false, reason: 'fresh' };
  }
  const req = buildSettingsPrompt(materials);
  const r = await ask(base, req);
  if (!r.ok) return { ok: false, generated: false, reason: r.error };
  const parsed = parseSettings(r.text);
  if (!parsed.ok) return { ok: false, generated: false, reason: 'invalid: ' + parsed.errors.join(';') };
  try {
    const header = '<!-- auto-generated: life-sim; 可手改；手改后不再被覆盖 -->\n\n';
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, header + r.text.trim() + '\n', 'utf8');
  } catch (e) {
    return { ok: false, generated: false, reason: 'write: ' + (e instanceof Error ? e.message : String(e)) };
  }
  st.settingsFingerprint = fp;
  st.settingsAt = Date.now();
  writeState(dataRoot, st);
  return { ok: true, generated: true };
}

/* ─────────────────────────── 计划校验 ─────────────────────────── */

/** 允许的 activity（计划里）→ 生活流活动类型。 */
export function normalizeActivity(a) {
  const s = String(a || '').trim();
  return ACTIVITY_KINDS.includes(s) ? s : '';
}

/**
 * 校验并规范化计划。
 *
 * @param {object} obj 模型返回的 JSON
 * @param {{date:string, materials:object}} p
 * @returns {{ok:boolean, plan?:object, errors:string[], warnings:string[]}}
 */
export function validatePlan(obj, { date, materials } = {}) {
  const errors = [];
  const warnings = [];
  if (!obj || typeof obj !== 'object') return { ok: false, errors: ['不是对象'], warnings };
  const rawBlocks = Array.isArray(obj.blocks) ? obj.blocks : [];
  if (rawBlocks.length < 3) errors.push('时段活动少于 3 个');
  if (rawBlocks.length > 8) errors.push('时段活动多于 8 个');

  const scenePlaces = new Set();
  for (const arr of Object.values(materials?.places || {})) for (const p of arr) scenePlaces.add(p);
  for (const p of (materials?.settings?.settings?.places || [])) scenePlaces.add(p);
  const scenePeople = new Set((materials?.people || []).map((p) => p.name));

  const blocks = [];
  for (const b of rawBlocks) {
    if (!b || typeof b !== 'object') { errors.push('块不是对象'); continue; }
    const start = minutesOf(b.start);
    const end = minutesOf(b.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) { errors.push('时间格式错：' + b.start + '-' + b.end); continue; }
    if (end <= start) { errors.push('结束不晚于开始：' + b.start + '-' + b.end); continue; }
    const activity = normalizeActivity(b.activity);
    if (!activity) { errors.push('未知活动：' + b.activity); continue; }
    const detail = clip(String(b.detail || '').trim(), 80);
    if (!detail) { errors.push('活动缺细节：' + activity); continue; }
    let place = String(b.place || '').trim().slice(0, 30);
    if (place && !scenePlaces.has(place)) { warnings.push('地点不在素材里，已丢弃：' + place); place = ''; }
    let people = Array.isArray(b.people) ? b.people.map((x) => String(x || '').trim()).filter(Boolean).slice(0, 3) : [];
    const badPeople = people.filter((x) => !scenePeople.has(x));
    if (badPeople.length) warnings.push('人物不在场景里，已丢弃：' + badPeople.join('、'));
    people = people.filter((x) => scenePeople.has(x));
    let tags = Array.isArray(b.tags) ? b.tags.map((x) => String(x || '').trim()).filter((x) => TAG_KINDS.includes(x)) : [];
    tags = Array.from(new Set(tags));
    const busy = Math.min(1, Math.max(0, Number.isFinite(Number(b.busy)) ? Number(b.busy) : 0.4));
    const bubble = b.bubble === true;
    blocks.push({ start: hhmmOf(start), end: hhmmOf(end), activity, detail, place, people, tags, busy, bubble, _s: start, _e: end });
  }
  if (errors.length) return { ok: false, errors, warnings };

  blocks.sort((x, y) => x._s - y._s);
  for (let i = 1; i < blocks.length; i += 1) {
    if (blocks[i]._s < blocks[i - 1]._e) { errors.push('时段重叠：' + blocks[i - 1].start + '-' + blocks[i - 1].end + ' / ' + blocks[i].start + '-' + blocks[i].end); }
  }
  if (errors.length) return { ok: false, errors, warnings };
  const clean = blocks.map((b, i) => ({
    id: 'b' + (i + 1),
    start: b.start, end: b.end, activity: b.activity, detail: b.detail,
    place: b.place, people: b.people, tags: b.tags, busy: b.busy, bubble: b.bubble,
  }));
  const summary = clip(String(obj.summary || '').trim(), 80);
  const mood = ['warm', 'cold', 'neutral'].includes(obj.mood) ? obj.mood : 'neutral';
  const energy = ['high', 'low', 'normal'].includes(obj.energy) ? obj.energy : 'normal';
  return {
    ok: true,
    warnings,
    plan: {
      date: String(date || ''),
      source: 'llm',
      generatedAt: Date.now(),
      fingerprint: materials?.fingerprint || '',
      summary,
      mood,
      energy,
      blocks: clean,
    },
  };
}

/** 拼当日计划 prompt。 */
export function buildPlanPrompt(materials, { date, weekday, nowMinutes }) {
  const lines = [];
  lines.push('请为下面这个角色规划「今天」的生活安排。');
  lines.push('今天是 ' + date + '（' + (weekday || '') + '），现在是 ' + hhmmOf(nowMinutes || 0) + '。');
  lines.push('要求：');
  lines.push('- 只输出 JSON，不要解释、不要代码围栏。格式：');
  lines.push('  {"summary":"一句话概括今天","mood":"warm|cold|neutral","energy":"high|normal|low","blocks":[...]}');
  lines.push('- blocks 3–6 个，按时间顺序、不重叠，覆盖从起床到入睡之间的主要时段；每段 30–180 分钟；时间用 24 小时制 HH:MM。');
  lines.push('- 每个 block：{"start":"HH:MM","end":"HH:MM","activity":"...","detail":"...","place":"...","people":["..."],"tags":["..."],"busy":0.0,"bubble":true/false}');
  lines.push('- activity 只能从这些里选：' + ACTIVITY_KINDS.join('、'));
  lines.push('- detail：一句具体、自然、有生活感的话（≤60 字），写她实际做了什么/看到什么，不要写「进行中」这种空话；用贴近她人格的语气，别像客服或日程表。');
  lines.push('- 她刷 B站的时候 activity 用 roam，detail 写她看了什么、有什么感受（这类块可以 bubble=true）。');
  lines.push('- place：只能从给出的场所里选（或留空）。people：只能从场景人物里选（或空数组）。');
  lines.push('- tags 只能从这些里选：' + TAG_KINDS.join('、') + '（可多个，也可空）。');
  lines.push('- busy：0 到 1，忙碌程度（吃饭/发呆 0.2，忙正事 0.8）。');
  lines.push('- bubble：她会不会在这段前后想打开手机看看群（1–2 个为 true，忙正事/睡觉不要 true）。');
  lines.push('');
  const st = materials.settings?.settings;
  if (st) {
    lines.push('【生活设定】');
    lines.push('职业：' + (st.job || ''));
    if (st.recent && st.recent.length) lines.push('最近日常：' + st.recent.join('；'));
    if (st.habits && st.habits.length) lines.push('生活习惯：' + st.habits.join('；'));
    if (st.time) lines.push('作息：起床 ' + (st.time.wake || '') + '，入睡 ' + (st.time.sleep || '') + (st.time.nap ? '，午休 ' + st.time.nap : ''));
    if (st.places && st.places.length) lines.push('常去的地方：' + st.places.join('、'));
  }
  if (materials.sceneDesc) lines.push('【场景描述】\n' + clip(materials.sceneDesc, 600));
  const placeList = [];
  for (const arr of Object.values(materials.places || {})) for (const p of arr) if (!placeList.includes(p)) placeList.push(p);
  if (placeList.length) lines.push('【可用场所】' + placeList.join('、'));
  if (materials.people && materials.people.length) {
    const ppl = materials.people.map((p) => p.name + '：' + clip(((p.sections && (p.sections['近况'] || p.sections['关系'])) || []).join('；'), 60));
    lines.push('【场景人物】\n' + ppl.slice(0, 8).join('\n'));
  }
  if (materials.personaText) lines.push('【角色摘要】\n' + clip(materials.personaText, 1000));
  if (materials.tasteText) lines.push('【人生清单（节选）】\n' + clip(materials.tasteText, 500));
  if (materials.interests && materials.interests.found && materials.interests.likes.length) {
    lines.push('【她自己的兴趣（安排活动时可参考，不要生硬塞进日程）】\n' + clip(materials.interests.likes.slice(0, 24).join('、'), 600));
  }
  const ev = [];
  for (const [slot, arr] of Object.entries(materials.events || {})) {
    for (const e of (arr || []).slice(0, 4)) ev.push('[' + slot + '/' + e.tags.join(',') + '] ' + e.text);
  }
  if (ev.length) lines.push('【生活素材（可参考/改写，不要逐条照抄）】\n' + ev.slice(0, 16).join('\n'));
  return {
    system: '你是生活模拟器的日程规划器。你只输出一个合法 JSON 对象，不输出解释或思考过程。',
    user: lines.join('\n'),
    maxTokens: 1400,
    source: 'qqbot-bnn:life-plan',
  };
}

/* ─────────────────────────── 素材计划（无 LLM 回退） ─────────────────────────── */

/** 活动映射（按标签猜一个合理活动）。 */
function activityOfTags(tags) {
  const t = new Set(tags || []);
  if (t.has('tired')) return 'rest';
  if (t.has('quiet')) return 'study';
  if (t.has('talkative')) return 'social';
  if (t.has('energetic')) return 'walk';
  if (t.has('cold')) return 'idle_think';
  if (t.has('calm')) return 'create';
  if (t.has('warm')) return 'create';
  if (t.has('tense')) return 'idle_think';
  return 'idle_think';
}

/**
 * 素材计划：完全由已有素材拼成（事件库原句 + 场所表 + 作息）。
 * 素材不足（没事件也没场所）返回 null —— 不编。
 */
export function materialPlan(materials, { date, weekday, cfg } = {}) {
  const events = materials?.events || {};
  const hasAnyEvent = Object.values(events).some((arr) => Array.isArray(arr) && arr.length);
  const placeList = [];
  for (const arr of Object.values(materials?.places || {})) for (const p of arr) if (!placeList.includes(p)) placeList.push(p);
  const st = materials?.settings?.settings || null;
  if (!hasAnyEvent && !placeList.length) return null;
  const wake = minutesOf(st?.time?.wake) || 7 * 60 + 30;
  const sleep = minutesOf(st?.time?.sleep) || 23 * 60;
  const slots = Array.isArray(materials?.sceneMeta?.slots) && materials.sceneMeta.slots.length
    ? materials.sceneMeta.slots
    : [
      { id: 'morning', from: 6, to: 11 },
      { id: 'afternoon', from: 11, to: 17 },
      { id: 'evening', from: 17, to: 22 },
      { id: 'late_night', from: 22, to: 2 },
    ];
  const blocks = [];
  for (const slot of slots) {
    const slotId = String(slot.id || '');
    const from = Number(slot.from);
    const to = Number(slot.to);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    let startMin = from * 60;
    let endMin = (to <= from ? 24 + to : to) * 60;
    startMin = Math.max(startMin, wake);
    endMin = Math.min(endMin, sleep);
    if (endMin - startMin < 30) continue;
    const file = slotId === 'small_hours' ? 'late_night' : slotId;
    const pool = Array.isArray(events[file]) ? events[file] : [];
    if (!pool.length) continue;
    const h = hashText(date + '|' + slotId);
    const baseIdx = parseInt(h.slice(0, 4), 16) % pool.length;
    const placeIdx = parseInt(h.slice(4, 8), 16);
    const peopleList = Array.isArray(materials?.people) ? materials.people.map((x) => x.name).filter(Boolean) : [];
    const span = endMin - startMin;
    const parts = span > 240 ? 2 : 1;
    // 同一个时段拆成两段时，第二段换一条素材、换一个活动、换一个地点，避免两段一模一样
    for (let i = 0; i < parts; i += 1) {
      const pick = pool[(baseIdx + i * 7) % pool.length];
      const tags = pick.tags.slice();
      const activity = activityOfTags(tags);
      const s = startMin + Math.floor((span * i) / parts);
      const e = startMin + Math.floor((span * (i + 1)) / parts);
      const place = placeList.length ? placeList[(placeIdx + i) % placeList.length] : '';
      // 「见人」要有具体的人（只能从场景人物里挑），否则改回「发呆」
      let people = [];
      let act = activity;
      if (act === 'social') {
        if (peopleList.length) people = [peopleList[(placeIdx + i) % peopleList.length]];
        else act = 'idle_think';
      }
      blocks.push({
        id: 'b' + (blocks.length + 1),
        start: hhmmOf(s), end: hhmmOf(e),
        activity: act,
        detail: pick.text,
        place,
        people,
        tags,
        busy: act === 'work' || act === 'study' ? 0.75 : act === 'rest' ? 0.15 : 0.4,
        bubble: false,
      });
    }
  }
  if (blocks.length < 2) return null;
  const order = blocks
    .map((b, i) => ({ i, score: (b.tags.includes('talkative') ? 3 : 0) + (b.tags.includes('warm') ? 2 : 0) + (b.tags.includes('tired') ? 1 : 0) + (1 - b.busy) }))
    .sort((a, b) => b.score - a.score);
  for (const o of order.slice(0, Math.min(2, blocks.length))) blocks[o.i].bubble = true;
  return {
    date: String(date || ''),
    source: 'material',
    generatedAt: Date.now(),
    fingerprint: materials?.fingerprint || '',
    summary: clip('今天的安排：' + blocks.map((b) => ACTIVITY_LABELS[b.activity] || b.activity).join(' → '), 80),
    mood: blocks.some((b) => b.tags.includes('warm')) ? 'warm' : blocks.some((b) => b.tags.includes('cold')) ? 'cold' : 'neutral',
    energy: blocks.some((b) => b.tags.includes('energetic')) ? 'high' : blocks.some((b) => b.tags.includes('tired')) ? 'low' : 'normal',
    blocks,
  };
}

/* ─────────────────────────── 确保当日计划 ─────────────────────────── */

/**
 * 确保某天计划存在；没有就生成（LLM 优先，失败回退素材计划）。
 *
 * 每天最多尝试一次 LLM（state.planAttemptDate / planAttemptAt），
 * 避免 LLM 故障时每轮任务都打一次。
 *
 * @returns {Promise<{ok:boolean, plan?:object, generated:boolean, source?:string, reason?:string}>}
 */
export async function ensurePlan({ base, botRoot, dataRoot, date, now = Date.now(), cfg, materials, state, force = false } = {}) {
  const day = String(date || dayKey(now, cfg?.timezone));
  const existing = readPlan(dataRoot, day);
  if (existing && !force) return { ok: true, plan: existing, generated: false, source: existing.source };
  const st = state || readState(dataRoot);
  const mat = materials || readMaterials({ botRoot, cfg, base });
  const p = shParts(now, cfg?.timezone);
  if (!force && st.planAttemptDate === day) {
    const mp = materialPlan(mat, { date: day, weekday: p.weekday, cfg });
    if (mp) {
      writePlan(dataRoot, day, mp);
      return { ok: true, plan: mp, generated: true, source: 'material', reason: 'llm-already-tried' };
    }
    return { ok: false, generated: false, reason: 'no-material' };
  }
  st.planAttemptDate = day;
  st.planAttemptAt = Date.now();
  writeState(dataRoot, st);

  let plan = null;
  let reason = '';
  if (base && typeof base.generateText === 'function') {
    const req = buildPlanPrompt(mat, { date: day, weekday: p.weekday, nowMinutes: p.minutes });
    const r = await ask(base, req);
    if (r.ok) {
      const v = validatePlan(extractJson(r.text), { date: day, materials: mat });
      if (v.ok) {
        plan = v.plan;
        if (v.warnings.length) base.diag?.('life.plan.warn', { date: day, warnings: v.warnings.slice(0, 3) });
      } else {
        reason = 'invalid: ' + v.errors.slice(0, 2).join('; ');
      }
    } else {
      reason = r.error;
    }
  } else {
    reason = 'NO_LLM';
  }
  if (!plan) {
    const mp = materialPlan(mat, { date: day, weekday: p.weekday, cfg });
    if (mp) {
      plan = mp;
      if (reason) base?.diag?.('life.plan.fallback', { date: day, reason });
    }
  }
  if (!plan) return { ok: false, generated: false, reason: reason || 'no-material' };
  writePlan(dataRoot, day, plan);
  base?.diag?.('life.plan.ok', { date: day, source: plan.source, blocks: plan.blocks.length, reason: reason || undefined });
  return { ok: true, plan, generated: true, source: plan.source };
}

export default {
  settingsFile, extractJson, buildSettingsPrompt, ensureSettings,
  normalizeActivity, validatePlan, buildPlanPrompt, materialPlan, ensurePlan,
};
