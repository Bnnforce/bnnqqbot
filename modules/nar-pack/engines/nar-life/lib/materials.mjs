/**
 * life-sim/materials — 生活素材读取与汇总
 *
 * 素材全部来自外部工作区（Bot/），代码不认识任何具体角色/地点：
 *   {Bot}/生活/生活设定.md    职业/最近日常/生活习惯/作息/常去的地方（LLM 生成，可手改）
 *   {Bot}/生活/配置.json      开关与节流参数（可选）
 *   {Bot}/场景/<name>/        场景描述/场所/人物（已有系统）
 *   {Bot}/事件库/<slot>.md    分时段带情绪标签的生活素材（已有系统，此前无人读取）
 *   {Bot}/人格/               人格卡压缩版 + 人生清单（只读）
 *
 * 缺素材 → 返回空，不编造；调用方据此 fail-closed。
 *
 * @module dsh-bnnqqbot/life-sim/materials
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashText, DEFAULT_TZ } from './util.mjs';
import { listScenarios, readMeta, scenarioDir } from './caps.mjs';
import { readPlaces } from './caps.mjs';
import { readAllPeople } from './caps.mjs';
import { readTaste } from './caps.mjs';

/** 默认节流/开关参数（可在 Bot/生活/配置.json 覆盖）。 */
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  /** 当前场景名；空 = 自动挑（scene.json enabled=true 优先，否则按名字序第一个）。 */
  scene: '',
  timezone: DEFAULT_TZ,
  /** 冒泡静默时段（小时，左闭右开，跨零点支持）。 */
  quietHours: { start: 23, end: 9 },
  /** 群最近多久有消息才算「活跃」（默认 3 小时）。 */
  activeWindowMs: 3 * 3600_000,
  /** 距群里最后一条消息至少多久才冒泡（默认 15 分钟，不打断正在聊的天）。 */
  minQuietMs: 15 * 60_000,
  /** 每群每天最多冒泡几次。 */
  groupDailyCap: 2,
  /** 同群两次冒泡最小间隔（默认 90 分钟）。 */
  groupMinGapMs: 90 * 60_000,
  /** 全局主动发言预算（跨功能：与 roam 的 lastProactiveAt 一起看）。 */
  globalMinGapMs: 2 * 3600_000,
  globalDailyCap: 8,
  /** 每轮被动注入字符硬上限（人格卡 30% 是外层硬约束，这里先卡 300）。 */
  maxInjectChars: 300,
  /** 计划保留天数。 */
  planKeepDays: 14,
});

/** 事件库标签 → 中文（给 prompt / 展示用）。 */
export const TAG_LABELS = Object.freeze({
  warm: '心情偏暖',
  cold: '心情偏冷',
  energetic: '精力足',
  tired: '精力乏',
  talkative: '想说话',
  quiet: '想安静',
  calm: '从容放松',
  tense: '紧张不安',
});

/** 活动类型 → 中文标签（生活流展示用；与基础层 life 兼容并扩展）。 */
export const ACTIVITY_LABELS = Object.freeze({
  rest: '歇着',
  check_time: '看时间',
  recall: '回忆',
  organize: '收拾',
  idle_think: '发呆',
  work: '忙正事',
  meal: '吃饭',
  walk: '走走',
  create: '做点东西',
  social: '见人',
  play: '玩',
  study: '看书',
  roam: '刷B站',
});

/** 允许的活动类型。 */
export const ACTIVITY_KINDS = Object.freeze(Object.keys(ACTIVITY_LABELS));

/** 允许的情绪标签。 */
export const TAG_KINDS = Object.freeze(Object.keys(TAG_LABELS));

/** 读 JSON（失败返回 fallback，不抛）。 */
function readJsonSafe(file, fallback = null) {
  try {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    return j && typeof j === 'object' ? j : fallback;
  } catch { return fallback; }
}

/** 读文本（失败返回空串）。 */
function readTextSafe(file) {
  try { return existsSync(file) ? String(readFileSync(file, 'utf8') || '') : ''; } catch { return ''; }
}

/** 生活素材根：{Bot}/生活。 */
export function lifeRoot(botRoot) {
  return join(String(botRoot || ''), '生活');
}

/** 生活配置：默认值 ← Bot/生活/配置.json。 */
export function readConfig(botRoot) {
  const raw = readJsonSafe(join(lifeRoot(botRoot), '配置.json'), {}) || {};
  const cfg = { ...DEFAULT_CONFIG, ...raw };
  // 嵌套字段合并
  if (raw.quietHours && typeof raw.quietHours === 'object') {
    cfg.quietHours = {
      start: Number.isFinite(Number(raw.quietHours.start)) ? Number(raw.quietHours.start) : DEFAULT_CONFIG.quietHours.start,
      end: Number.isFinite(Number(raw.quietHours.end)) ? Number(raw.quietHours.end) : DEFAULT_CONFIG.quietHours.end,
    };
  }
  // 数值字段校验（坏值回落默认）
  for (const k of Object.keys(DEFAULT_CONFIG)) {
    if (typeof DEFAULT_CONFIG[k] === 'number' && !Number.isFinite(Number(cfg[k]))) cfg[k] = DEFAULT_CONFIG[k];
  }
  cfg.enabled = cfg.enabled !== false;
  cfg.timezone = String(cfg.timezone || DEFAULT_TZ);
  cfg.scene = String(cfg.scene || '');
  return cfg;
}

/**
 * 选当前场景：配置指定 > scene.json 里 enabled=true 的 > 按名字序第一个。
 * 场景不存在返回空串。
 */
export function pickSceneName(cfg = {}) {
  let names = [];
  try { names = listScenarios(); } catch { names = []; }
  if (!Array.isArray(names) || names.length === 0) return '';
  const want = String(cfg.scene || '').trim();
  if (want && names.includes(want)) return want;
  for (const n of names) {
    const meta = readMeta(n);
    if (meta && meta.enabled === true) return n;
  }
  return names[0];
}

/** 时段 id → 事件库文件名（事件库没有 small_hours，归到 late_night）。 */
export function eventFileOfSlot(slotId) {
  const s = String(slotId || '');
  if (s === 'small_hours') return 'late_night';
  return ['morning', 'afternoon', 'evening', 'late_night'].includes(s) ? s : '';
}

/** 小时 → 时段 id（用场景 slots，缺省用默认表）。 */
export function slotOfHour(hour, slots) {
  const h = Number(hour);
  if (!Number.isFinite(h)) return '';
  const table = Array.isArray(slots) && slots.length ? slots : [
    { id: 'morning', from: 6, to: 11 },
    { id: 'afternoon', from: 11, to: 17 },
    { id: 'evening', from: 17, to: 22 },
    { id: 'late_night', from: 22, to: 2 },
    { id: 'small_hours', from: 2, to: 6 },
  ];
  for (const s of table) {
    const from = Number(s?.from);
    const to = Number(s?.to);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const hit = from <= to ? (h >= from && h < to) : (h >= from || h < to);
    if (hit) return String(s.id || '');
  }
  return '';
}

/** 标题 → 标签（按关键词，不依赖固定文案）。 */
export function tagsOfHeading(heading) {
  const h = String(heading || '');
  const tags = [];
  if (/偏暖|开心|满足|期待|高兴|愉快/.test(h)) tags.push('warm');
  if (/偏冷|低落|烦闷|疲惫|难过|失落/.test(h)) tags.push('cold');
  if (/精力足|精神好|清醒|活力/.test(h)) tags.push('energetic');
  if (/精力乏|困|累|没睡好/.test(h)) tags.push('tired');
  if (/想说话|联系感高/.test(h)) tags.push('talkative');
  if (/想安静|联系感低/.test(h)) tags.push('quiet');
  if (/从容|放松|composure 高/.test(h)) tags.push('calm');
  if (/紧张|不安|composure 低/.test(h)) tags.push('tense');
  return tags;
}

/**
 * 解析事件库文件：二级标题分段，列表行是素材。
 *
 * @param {string} raw
 * @returns {Array<{text:string, tags:string[], section:string}>}
 */
export function parseEventFile(raw) {
  const out = [];
  let tags = [];
  let section = '';
  for (const line of String(raw || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    if (/^#{1,6}\s+/.test(t)) {
      const h = t.replace(/^#{1,6}\s+/, '').trim();
      if (h) {
        section = h;
        tags = tagsOfHeading(h);
      }
      continue;
    }
    if (/^>/.test(t) || /^\|/.test(t) || /^```/.test(t) || /^([-*_])\1{2,}\s*$/.test(t)) continue;
    const item = t.replace(/^(?:[-*+]\s+|\d+\.\s+)/, '').trim();
    if (!item) continue;
    if (!tags.length) continue; // 只收带情绪倾向的素材（事件库格式要求每条都有）
    out.push({ text: item, tags: tags.slice(), section });
  }
  // 去重（同句不重复占位）
  const seen = new Set();
  return out.filter((e) => {
    if (seen.has(e.text)) return false;
    seen.add(e.text);
    return true;
  });
}

/** 读事件库（按 slot 分组）。 */
export function readEvents(botRoot) {
  const dir = join(String(botRoot || ''), '事件库');
  const bySlot = { morning: [], afternoon: [], evening: [], late_night: [] };
  for (const slot of Object.keys(bySlot)) {
    const raw = readTextSafe(join(dir, slot + '.md'));
    if (raw) bySlot[slot] = parseEventFile(raw);
  }
  return bySlot;
}

/**
 * 解析生活设定 markdown。
 *
 * 固定小节名（手改也认）：职业 / 最近日常 / 生活习惯 / 作息时间 / 常去的地方。
 * 作息时间行：起床：07:30 / 入睡：23:30 / 午休：13:00-13:30
 *
 * @param {string} raw
 * @returns {{ok:boolean, settings:object, errors:string[]}}
 */
export function parseSettings(raw) {
  const text = String(raw || '');
  const errors = [];
  if (!text.trim()) return { ok: false, settings: null, errors: ['生活设定为空'] };
  const sections = {};
  let cur = '';
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const h = /^#{2,3}\s+(.+?)\s*$/.exec(t);
    if (h) { cur = h[1].trim(); if (!sections[cur]) sections[cur] = []; continue; }
    if (/^#\s+/.test(t)) continue;
    if (/^>/.test(t)) continue;
    if (!cur) continue;
    const item = /^[-*]\s+(.+?)\s*$/.exec(t);
    if (item) { sections[cur].push(item[1].trim()); continue; }
    if (!/^[-*]/.test(t)) sections[cur].push(t);
  }
  const pick = (...names) => {
    for (const n of names) if (Array.isArray(sections[n]) && sections[n].length) return sections[n];
    return [];
  };
  const job = pick('职业', '工作').join('；');
  const recent = pick('最近日常', '最近');
  const habits = pick('生活习惯', '习惯');
  const places = pick('常去的地方', '常去地点', '地点');
  const timeLines = pick('作息时间', '作息');
  const time = { wake: '', sleep: '', nap: '' };
  for (const line of timeLines) {
    const m = /^(起床|入睡|睡觉|午休|休息)[:：]\s*(.+)$/.exec(line);
    if (!m) continue;
    if (m[1] === '起床') time.wake = m[2].trim();
    else if (m[1] === '入睡' || m[1] === '睡觉') time.sleep = m[2].trim();
    else time.nap = m[2].trim();
  }
  if (!job) errors.push('缺「职业」');
  if (!time.wake || !time.sleep) errors.push('作息时间缺起床/入睡');
  if (!places.length) errors.push('缺「常去的地方」');
  const settings = { job, recent, habits, places, time, sections };
  return { ok: errors.length === 0, settings, errors };
}

/** 读生活设定（Bot/生活/生活设定.md）。 */
export function readSettings(botRoot) {
  const raw = readTextSafe(join(lifeRoot(botRoot), '生活设定.md'));
  const parsed = parseSettings(raw);
  return { ...parsed, raw, found: !!raw.trim() };
}

/**
 * 解析兴趣清单（Bot/生活/兴趣.md）。
 *
 * 格式：
 *   ## 喜欢
 *   ### 分类名
 *   - 话题
 *   ## 避开
 *   - 过滤词
 *
 * @param {string} raw
 * @returns {{likes:string[], avoid:string[], groups:Array<{name:string, likes:string[]}>}}
 */
export function parseInterests(raw) {
  const likes = [];
  const avoid = [];
  const groups = [];
  let mode = '';
  let group = null;
  for (const line of String(raw || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || /^>/.test(t)) continue;
    const h2 = /^##\s+(.+?)\s*$/.exec(t);
    if (h2) {
      const title = h2[1];
      if (/避开|不要|避开词|屏蔽/.test(title)) mode = 'avoid';
      else if (/喜欢|话题|兴趣/.test(title)) mode = 'likes';
      else mode = '';
      group = null;
      continue;
    }
    const h3 = /^###\s+(.+?)\s*$/.exec(t);
    if (h3) {
      if (mode === 'likes') { group = { name: h3[1].trim(), likes: [] }; groups.push(group); }
      continue;
    }
    const item = /^[-*]\s+(.+?)\s*$/.exec(t);
    if (!item) continue;
    const text = item[1].trim();
    if (!text) continue;
    if (mode === 'avoid') { if (!avoid.includes(text)) avoid.push(text); continue; }
    if (mode === 'likes') {
      if (!likes.includes(text)) likes.push(text);
      if (group && !group.likes.includes(text)) group.likes.push(text);
    }
  }
  return { likes, avoid, groups };
}

/** 读兴趣清单（缺失返回空，不编造）。 */
export function readInterests(botRoot) {
  const raw = readTextSafe(join(lifeRoot(botRoot), '兴趣.md'));
  if (!raw.trim()) return { found: false, likes: [], avoid: [], groups: [], raw: '' };
  const parsed = parseInterests(raw);
  return { found: parsed.likes.length > 0 || parsed.avoid.length > 0, ...parsed, raw };
}

/**
 * 读素材快照：场景/人物/场所/事件库/生活设定/人格摘要/人生清单。
 *
 * @param {{botRoot:string, cfg?:object, base?:object}} p
 */
export function readMaterials({ botRoot, cfg = {}, base = null } = {}) {
  const sceneName = pickSceneName(cfg);
  let sceneMeta = null;
  let places = {};
  let people = [];
  let sceneDesc = '';
  let sceneDir = '';
  if (sceneName) {
    try {
      sceneMeta = readMeta(sceneName);
      sceneDir = scenarioDir(sceneName);
      places = readPlaces(sceneName);
      people = readAllPeople(sceneName);
      sceneDesc = readTextSafe(join(sceneDir, '场景描述.md'));
    } catch { /* 场景不可用就只用其余素材 */ }
  }
  const events = readEvents(botRoot);
  const settings = readSettings(botRoot);
  const interests = readInterests(botRoot);
  let personaText = '';
  try {
    if (base && typeof base.personaCompact === 'function') personaText = String(base.personaCompact() || '');
  } catch { personaText = ''; }
  let tasteText = '';
  try {
    if (base && base.kinds && base.kinds.taste && base.deps) {
      const t = readTaste(base.deps, {});
      if (t && t.found) tasteText = String(t.text || '');
    }
  } catch { tasteText = ''; }

  const material = {
    sceneName,
    sceneMeta,
    sceneDesc,
    places,
    people,
    events,
    settings,
    interests,
    personaText,
    tasteText,
  };
  // 素材指纹：用于判断生活设定是否需要重新生成（不含时间）
  const fp = hashText(JSON.stringify({
    sceneName,
    sceneDesc: sceneDesc.slice(0, 2000),
    places,
    people: people.map((p) => ({ n: p.name, r: (p.sections && p.sections['近况']) || [] })),
    eventCount: Object.fromEntries(Object.entries(events).map(([k, v]) => [k, v.length])),
    settings: settings.raw.slice(0, 1000),
    persona: personaText.slice(0, 500),
    taste: tasteText.slice(0, 800),
  }));
  return { ...material, fingerprint: fp };
}

export default {
  DEFAULT_CONFIG, TAG_LABELS, ACTIVITY_LABELS, ACTIVITY_KINDS, TAG_KINDS,
  lifeRoot, readConfig, pickSceneName, eventFileOfSlot, slotOfHour,
  tagsOfHeading, parseEventFile, readEvents, parseInterests, readInterests, parseSettings, readSettings, readMaterials,
};
