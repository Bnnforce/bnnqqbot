/**
 * roam/index — 上网逛逛的唯一对外接口（R5.7）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么只暴露这一个文件
 *   tools/ hooks/ commands/ 三层入口都只 import 这里，不直接碰内部模块。
 *   这样内部重构（换实现、拆文件）不会波及入口代码。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 对外三个能力
 *   watchManual(gid, openid, bvid, cfg)   —— 手动看（/看 命令、工具调用）
 *   handleLink(gid, openid, text, cfg)    —— 被动响（群友发链接）
 *   proactiveRoam(gid, cfg)               —— 主动逛（定时）
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { resolveConfig, nowMs } from './config.mjs';
import { parseBvid, toApiParam, shouldRoam, canRespond, dateKeyOf, isSafeTopic } from './core.mjs';
import { watch } from './watch.mjs';
import { readState, markSeen, hasSeen, hashOpenid, bumpProactive, bumpResponse, readCache, setLastWatched, diag } from './store.mjs';
import { isCircuitOpen, circuitRemainMs, recordFailure, recordSuccess } from './ratelimit.mjs';
// ⚠️ 2026-11-23 审计：buildLinkPrompt / fallbackLine 目前**无调用方**，
//   保留导出是为了开源 API 完整性（使用者可能要用），不算死代码。
import { buildWatchPrompt, buildLinkPrompt, sanitizeOutput, fallbackLine } from './narrate.mjs';
import { expandFromText } from './shortlink.mjs';
import { buildCard, sendCard, shareFromWatch } from './card.mjs';
import { isGroupActive } from './caps.mjs';

/**
 * 主动逛的候选话题（她的兴趣域）。
 *
 * ⚠️ 2026-11-23 打磨：原来只有 5 个，每天 2 次 → 3 天就重复。
 *   扩到 18 个，并按「她的人设」分组：
 *     · 米哈游系（她的世界观）
 *     · 音乐/艺术（她的爱好）
 *     · 游戏（她玩的东西）
 *     · 生活/萌宠（轻松向）
 *     · 知识（偶尔正经一下）
 */
const ROAM_TOPICS = Object.freeze([
  // 米哈游 / 崩坏系（以她自己的世界为主）
  '崩坏3 动画短片',
  '崩坏3 剧情解析',
  '崩坏星穹铁道 动画',
  '爱莉希雅 二创',
  '往世乐土 剧情',
  '米哈游 音乐',
  // 音乐 / 舞台
  '钢琴 独奏',
  '小提琴 治愈',
  '游戏 原声音乐',
  '动漫 主题曲',
  '现场 翻唱',
  // 好看的东西
  '板绘 过程',
  '水彩 教程',
  '插画 绘制过程',
  '手作 甜点',
  '烘焙 制作',
  '花艺 插花',
  '服装 搭配 设计',
  // 轻松的日常
  '猫咪 日常',
  '小狗 治愈',
  '治愈 日常 vlog',
  '一个人 做饭',
  '安静的 夜晚 音乐',
  '读书 分享',
  // 偶尔正经一下
  '科普 动画',
  'AI 绘画 教程',
]);

/**
 * 手动看一个视频。
 *
 * @param {{gid?:string, openid?:string, bvid?:string, mode?:string, cfg?:object}} input
 * @returns {Promise<object>}
 */
export async function watchManual(deps, input) {
  const gid = String(input?.gid || '');
  const cfg = input?.cfg || resolveConfig(deps, );
  const now = nowMs();

  // 熔断检查
  if (isCircuitOpen(gid, now)) {
    const remain = Math.ceil(circuitRemainMs(gid, now) / 60000);
    diag(deps, '[拒绝] ' + gid + ' 熔断中，还剩 ' + remain + ' 分钟');
    return { ok: false, reason: 'circuit-open', remainMs: circuitRemainMs(gid, now) };
  }

  // 解析 bvid（短链要先展开）
  let parsed = parseBvid(input?.bvid);
  if (parsed?.type === 'short') {
    const ex = await expandFromText(input?.bvid);
    if (ex?.ok) {
      diag(deps, '[短链] 展开成功 ' + ex.url);
      parsed = parseBvid(ex.url);
    } else {
      diag(deps, '[短链] 展开失败 reason=' + (ex?.reason || 'unknown'));
      return { ok: false, reason: 'short-link', detail: '短链展开失败' };
    }
  }
  if (!parsed) {
    return { ok: false, reason: 'no-bvid', detail: '没找到 BV 号' };
  }

  const apiParam = toApiParam(parsed);
  const bvid = parsed.type === 'bvid' ? parsed.id : '';

  // 已看过：只有「被动响应」才去重；**显式要求（/看、工具调用）永远重新看**
  //   ⚠️ 2026-11-23 真机踩坑：用户今早再 /看 同一个视频，被 already-seen 拦下 +
  //   元数据缓存已过期（TTL 1h）→ 直接回「看不了这个视频」。这是**去重策略过激**。
  //   正解：去重只用于「群里自动响应链接」（防刷屏），用户明确要看就必须给。
  const isExplicit = input?.explicit !== false;   // 默认当作显式（/看 与工具调用都是显式）
  if (bvid && !isExplicit && hasSeen(deps, gid, bvid)) {
    const cached = readCache(deps, bvid, cfg.metadataTtlMs);
    if (cached && cached.bvid) {
      diag(deps, '[缓存] ' + gid + ' 已看过 ' + bvid + '，走缓存（可发卡）');
      const cachedResult = {
        ok: true,
        skip: false,
        fromCache: true,
        bvid: cached.bvid,
        meta: {
          bvid: cached.bvid,
          title: cached.title,
          author: cached.author,
          duration: cached.duration,
          play: cached.play,
          desc: String(cached.desc || '').slice(0, 200),
          cover: cached.cover || '',
        },
        subtitle: null,
        frames: null,
        levels: { meta: 'ok', subs: 'skipped', frames: 'skipped' },
        degraded: true,
      };
      return { ...cachedResult, prompt: buildWatchPrompt(cachedResult, cfg, { reason: 'link' }) };
    }
    diag(deps, '[跳过] ' + gid + ' 已看过 ' + bvid + '（无缓存，无法复用）');
    return { ok: false, reason: 'already-seen', bvid };
  }

  // 看
  const result = await watch(deps, apiParam, cfg, { mode: input?.mode });

  if (result.ok) {
    recordSuccess(gid);
    if (bvid && !result.skip) {
      markSeen(deps, gid, bvid, cfg);
      // ★ 记住「这个群最近看的是这支」，供「把这个发卡片」指代
      setLastWatched(deps, gid, bvid);
    }
  } else {
    const { opened } = recordFailure(gid, now, cfg);
    if (opened) diag(deps, '[熔断] ' + gid + ' 连续失败达阈值');
  }

  return { ...result, prompt: buildWatchPrompt(result, cfg, { reason: 'link' }) };
}

/**
 * 被动响应：群里有人发了 B站 链接。
 *
 * @param {{gid?:string, openid?:string, text?:string, cfg?:object}} input
 * @returns {Promise<{handled:boolean, reason:string, result?:object, prompt?:string}>}
 */
export async function handleLink(deps, input) {
  const gid = String(input?.gid || '');
  const openid = String(input?.openid || '');
  const text = String(input?.text || '');
  const cfg = input?.cfg || resolveConfig(deps, );
  const now = nowMs();

  if (!cfg.enabled) return { handled: false, reason: 'disabled' };

  let parsed = parseBvid(text);
  if (parsed?.type === 'short') {
    const ex = await expandFromText(text);
    if (!ex?.ok) {
      diag(deps, '[短链] 被动展开失败 reason=' + (ex?.reason || 'unknown'));
      return { handled: false, reason: 'short-link' };
    }
    parsed = parseBvid(ex.url);
  }
  if (!parsed) return { handled: false, reason: 'no-bvid' };

  const bvid = parsed.type === 'bvid' ? parsed.id : '';

  if (bvid && hasSeen(deps, gid, bvid)) return { handled: false, reason: 'already-seen' };

  const state = readState(deps, gid);
  const userKey = hashOpenid(openid);
  const gate = canRespond(state, userKey, cfg, now);
  if (!gate.yes) {
    diag(deps, '[限流] ' + gid + ' reason=' + gate.reason);
    return { handled: false, reason: gate.reason };
  }

  if (isCircuitOpen(gid, now)) return { handled: false, reason: 'circuit-open' };

  const result = await watch(deps, toApiParam(parsed), cfg);

  if (!result.ok) {
    recordFailure(gid, now, cfg);
    return { handled: false, reason: result.reason };
  }
  recordSuccess(gid);

  if (result.skip) return { handled: false, reason: result.reason, result };

  if (bvid) markSeen(deps, gid, bvid, cfg);
  bumpResponse(deps, gid, userKey, now, dateKeyOf(now, cfg.timezone));

  return { handled: true, reason: 'ok', result, prompt: buildWatchPrompt(result, cfg, { reason: 'link' }) };
}

/**
 * 主动逛一次。
 *
 * ⚠️ 这里不搜视频——搜索要走插件的 bilibili_search，而 hook 拿不到 agent。
 *    所以由 hook 调 caps.wakeTo(prompt)，让她自己决定搜什么、看什么。
 *
 * @param {{gid?:string, cfg?:object, pick?:number}} input
 * @returns {Promise<{roamed:boolean, reason:string, prompt?:string, topic?:string}>}
 */
export async function proactiveRoam(deps, input) {
  const gid = String(input?.gid || '');
  const cfg = input?.cfg || resolveConfig(deps, );
  const now = nowMs();

  const state = readState(deps, gid);

  // ★ 2026-12-02（B）：算一次群活跃度传进门里。
  //   为什么在这里算而不是 core 里：core 是纯函数层，不该读盘。
  let activeAgeMs = null;
  try {
    const dataRoot = String(input?.dataRoot || '');
    if (dataRoot && gid) {
      const r = isGroupActive({ dataRoot, gid, now });
      // 没有任何消息时 lastAt=0 ⇒ 用 Infinity 表示「一直很安静」
      activeAgeMs = r.lastAt ? r.ageMs : Number.MAX_SAFE_INTEGER;
    }
  } catch { /* 判不出来就走原逻辑 */ }

  const gate = shouldRoam(state, cfg, now, {
    activeAgeMs,
    force: input?.force === true,
    ignoreSleepWindow: input?.ignoreSleepWindow === true,
  });
  if (!gate.yes) return { roamed: false, reason: gate.reason, activeAgeMs };

  // 熔断是防「被 B 站封禁」的保护；强制触发时跳过它（主人明确要试一次）
  if (input?.force !== true && isCircuitOpen(gid, now)) return { roamed: false, reason: 'circuit-open' };

  const seed = Number.isFinite(input?.pick) ? input.pick : Math.floor(now / 3600000);
  // 话题池：优先用生活流基础设施里她自己的兴趣清单（Bot/生活/兴趣.md），没有才回退内置池
  const lifeSim = input?.lifeSim || null;
  let pool = Array.from(ROAM_TOPICS);
  let avoid = [];
  let lifeContext = null;
  try {
    const it = lifeSim && typeof lifeSim.interests === 'function' ? lifeSim.interests() : null;
    if (it && it.found && Array.isArray(it.likes) && it.likes.length) {
      const likes = it.likes.filter((x) => isSafeTopic(x));
      if (likes.length) pool = likes;
    }
    if (it && Array.isArray(it.avoid)) avoid = it.avoid;
    if (lifeSim && typeof lifeSim.nowContext === 'function') lifeContext = lifeSim.nowContext({ now });
  } catch { /* 生活流不可用就回退内置池 */ }
  // 避开配置里主人追加的屏蔽词
  const cfgAvoid = Array.isArray(cfg.blockedWords) ? cfg.blockedWords : [];
  const allAvoid = avoid.concat(cfgAvoid);
  if (allAvoid.length) {
    const filtered = pool.filter((t) => !allAvoid.some((w) => w && String(t).includes(String(w))));
    if (filtered.length) pool = filtered;
  }
  // 优先挑她当下生活里的活动/兴趣方向（若有）
  const topic = pool[Math.abs(Math.floor(seed)) % pool.length];

  const L = [];
  L.push('【系统提示 · 不是群友说的话】');
  L.push('');
  L.push('你现在有点空闲，想刷刷 B站 看看有什么。');
  L.push('');
  // 生活流基础设施：把「此刻在做什么/心情」带进逛B站的动机里
  if (lifeContext && lifeContext.hasPlan) {
    const cur = lifeContext.now || lifeContext.prev || lifeContext.next;
    if (cur && cur.detail) {
      L.push('你现在' + (lifeContext.now ? '正在' : lifeContext.prev ? '刚做完' : '接下来要') + '：' + String(cur.detail).slice(0, 60) + (cur.place ? '（' + cur.place + '）' : ''));
      L.push('趁着这会儿的空，想打开 B站 刷一会儿。');
      L.push('');
    }
    if (lifeContext.moodWords && lifeContext.moodWords.length) {
      L.push('你此刻的状态：' + lifeContext.moodWords.join('、') + '。');
      L.push('');
    }
  }
  L.push('可以这样：');
  L.push('1. 用 bilibili_search 搜「' + topic + '」——只搜这一个词，不要自己改成别的关键词，也不要一次搜好几个');
  // ⚠️ 2026-11-23 打磨：加时长提示 —— 实测她会挑到 42 秒的然后被过滤，白跑一次
  L.push('2. 看搜索结果：先读标题/UP主/简介，把不合适的跳过，再挑一条你觉得有意思的（优先挑 1 分钟以上、标题和简介干净、不是营销号或搬运的；太短的没啥可说）');
  L.push('3. 用 bili_watch 看一下');
  L.push('');
  L.push('【怎么挑视频（必须遵守）】');
  L.push('- 只从搜索结果里挑，不要凭想象编 BV 号。');
  L.push('- 跳过这些：擦边/软色情/福利/热舞/颜值区/走光/诱惑/性感/穿搭擦边/标题党/营销号/搬运/合集/盘点/排行榜/引战/抽象整活。');
  L.push('- 优先这些：她自己的世界（崩坏/米哈游/动画/剧情/音乐/手书/绘画/甜点/花艺/猫狗/治愈日常/科普/编程/读书）。');
  L.push('- 如果这一页全是擦边或无关内容，不要硬选，也不要反复换关键词，直接输出「。」。');
  // ★ 按 proactiveShareMode 决定说法（2026-11-23 主人定：默认 always）
  //
  // ⚠️ 2026-12-16 修正架构：卡片必须由** agent 用 bili_watch 的 share:true 发**。
  //
  //    之前的错误设计：提示词写「不要加 share，卡片由系统统一发」，
  //    但模块层根本发不出来 —— 逛的时候还没看视频，拿不到卡片需要的
  //    标题/封面/BV 号。结果就是「文字发出去了，卡片一次都没有」。
  //
  //    真正能拿到视频元数据的只有 agent 调 bili_watch 的那一刻，
  //    所以发卡必须回到工具里。重复发卡用 card.mjs 的 gid|bvid 去重挡住
  //    （30 分钟内同群同视频只发一次）。
  const mode = cfg.proactiveShareMode || 'always';
  if (mode === 'always') {
    L.push('4. 用 bili_watch 看一下，并加 share:true（这样卡片会带封面发到群里）');
    L.push('5. 然后补一句你自己的感受（≤40字，不要重复标题，不要提卡片）');
  } else if (mode === 'sometimes') {
    L.push('4. 觉得值得分享就加 share:true 发卡片；不想发就只说话');
    L.push('5. 无论发不发卡，都要说一句你自己的感受');
  } else {
    L.push('4. 用 bili_watch 看一下（不用发卡片）');
    L.push('5. 然后说一句你自己的感受（≤40字）');
  }
  L.push('');
  // ★ 2026-11-23 打磨：B站风控应对（实测连续搜索会被 ban，等 10-30 分钟恢复）
  L.push('【搜索被风控怎么办】');
  L.push('- 如果 bilibili_search 报 risk control / banned / 风控：');
  L.push('  ① 先换一个不同方向的关键词再试一次（把范围放宽，别用原词）');
  L.push('  ② 还是被 ban 就不要再试了，直接输出「。」（越试封得越久）');
  L.push('- 如果搜到了但 bili_watch 报太短/太长/看不了：');
  L.push('  → 从搜索结果里换一条再试（最多再试 2 条），都失败就输出「。」');
  L.push('');
  L.push('【硬约束】');
  L.push('- 只说你自己的感受，不复述内容、不列要点。');
  L.push('- 最多三句，不超过 ' + (cfg.promptMaxChars || 70) + ' 字。');
  L.push('- 没看到有意思的：只输出一个「。」就好（不要解释为什么不说）。');
  L.push('- 不许说「我查了一下」「我刚看到」。');
  L.push('- 不要输出 HTML 标签（<p> 等），不要 @ 人。');
  // ⚠️ 这句原来写"不要自己假装发卡片"，与上面的 share:true 指令矛盾 ——
  //    模型会理解成"卡片这事别管"，于是永远不传 share。
  //    真正要禁止的是"用文字假装卡片发出来了"，而不是"不许发卡"。
  L.push('- 卡片只能通过 bili_watch 的 share:true 发；不要用文字假装卡片已经发了。');
  L.push('');
  L.push('按你的人格说话。只输出消息正文。');

  bumpProactive(deps, gid, now, dateKeyOf(now, cfg.timezone));
  diag(deps, '[主动逛] ' + gid + ' topic=' + topic);

  // 卡片不在这一步构造：逛的时候还没看视频（看视频是 agent 收到 prompt 之后的事）。
  // 调用方拿到 roamed 后把 prompt 交给 agent，agent 用 bili_watch 看完，
  // 再由 agent 自己决定要不要分享 —— 这样卡片里带的是**它真的看过的那条**。
  return { roamed: true, reason: 'ok', prompt: L.join(String.fromCharCode(10)), topic };
}

/**
 * 把她看过的视频分享成卡片。
 *
 * @param {{caps:object, gid?:string, bvid?:string, herWord?:string, cfg?:object}} input
 * @returns {Promise<{ok:boolean, form:string, reason?:string}>}
 */
export async function shareVideo(deps, input) {
  const cfg = input?.cfg || resolveConfig(deps, );
  const caps = input?.caps;

  if (!caps) return { ok: false, form: 'none', reason: 'no-caps' };
  if (!cfg.enabled) return { ok: false, form: 'none', reason: 'disabled' };

  // 先看一遍（拿元数据）
  const looked = await watchManual({
    gid: String(input?.gid || ''),
    bvid: input?.bvid,
    cfg,
  });

  if (!looked.ok) return { ok: false, form: 'none', reason: looked.reason };
  if (looked.skip) return { ok: false, form: 'none', reason: looked.reason };

  return shareFromWatch(deps, caps, looked, input?.herWord);
}

export {
  resolveConfig,
  nowMs,
  buildCard,
  sendCard,
  shareFromWatch,
  sanitizeOutput,
  fallbackLine,
  buildWatchPrompt,
  buildLinkPrompt,
  parseBvid,
  ROAM_TOPICS,
};

export default {
  watchManual,
  handleLink,
  proactiveRoam,
  shareVideo,
  buildCard,
  sendCard,
  resolveConfig,
  parseBvid,
  sanitizeOutput,
  fallbackLine,
};