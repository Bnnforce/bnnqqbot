/**
 * roam/card — 发 B站 视频图文卡片（R5.7）
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 为什么单独一个文件
 *   发卡片是「输出」能力，与「看懂视频」的取数能力正交。
 *   拆开之后：watch.mjs 只管拿数据，card.mjs 只管发出去。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 官方契约（extension-contract.md:253）
 *   `await env.card({ title, description, url, pic_url })`
 *     · title      ≤ 50 字（必需）
 *     · description ≤ 200 字
 *     · url        必须 https（必需）
 *     · pic_url    封面，https
 *   → 走官方 msg_type=8 图文卡片；发不出去**自动降级**成 markdown + 封面
 *
 * ⚠️ 官方卡片格式是 `card.type` + `card.content.{...}`，
 *    少包一层 content 会被拒（40011021）—— 这条来自 bili-share 的实测记录。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠️ 最大的坑：QQ 主动消息窗口
 *   被动回复窗口只有几分钟。窗口过期时卡片必被拒 → 降级 markdown。
 *   所以「主动分享」（冷场时她开口）大概率只能拿到 markdown 降级形态。
 *   这不是 bug，是平台行为。我们不因此放弃，因为降级形态**也带封面图**。
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { diag } from './store.mjs';

/** 官方硬限制。 */
export const LIMITS = Object.freeze({
  title: 50,
  description: 200,
  url: 1024,
  picUrl: 1024,
});

/** 默认描述（拿不到更好文案时用）。 */
const DEFAULT_DESC = 'B站上看到的，觉得还不错。';

/**
 * 同群同视频的卡片去重窗口。
 *
 * 事故：一次主动逛里，roam 的提示词让 agent「用 bili_watch share:true 发卡片」，
 * 而 agent 自己又会为另一个视频再发一次 —— 同一个群连收两张卡；
 * 更糟的是同一条视频在窗口内被重复分享。
 * 这里按「群 + bvid」记住最近发过的时间，TTL 内直接跳过。
 */
const RECENT_CARD_TTL_MS = 30 * 60 * 1000;
/** 进程内去重表：key = gid|bvid → 上次发送时间 */
const recentCards = new Map();

/** 去重判定：是否需要跳过。 */
function shouldSkipDuplicate(gid, bvid) {
  const key = String(gid || '') + '|' + String(bvid || '');
  if (!gid || !bvid) return false;
  const at = recentCards.get(key);
  if (at !== undefined && Date.now() - at < RECENT_CARD_TTL_MS) return true;
  // 顺手清理过期项，避免长跑泄漏
  if (recentCards.size > 200) {
    const cut = Date.now() - RECENT_CARD_TTL_MS;
    for (const [k, v] of recentCards) if (v < cut) recentCards.delete(k);
  }
  return false;
}

/** 记一次发送。 */
function markCardSent(gid, bvid) {
  if (!gid || !bvid) return;
  recentCards.set(String(gid) + '|' + String(bvid), Date.now());
}

/**
 * B站封面转缩略图 URL。
 *
 * ⚠️ 为什么必须缩：实测原始封面 948KB（i2.hdslb.com），QQ 的 msg_type=8
 *    图文卡在「图片转存」这一步直接失败（返回"图片转存失败，请重试"）。
 *    B站图片 CDN 支持 `@宽w_高h_裁切.jpg` 后缀压缩，加上后 948KB → 28KB，
 *    转存就能过。
 *
 * @param {string} url 原始封面地址（http/https 均可）
 * @param {string} [suffix] 压缩参数，默认 480x270 裁切
 * @returns {string} 压缩后的 https 地址
 */
export function biliThumbUrl(url, suffix = '@480w_270h_1c.jpg') {
  const https = normalizeHttpsUrl(url);
  if (!https) return '';
  // 已经带 @ 压缩参数的不重复加
  if (/@[0-9]+w_[0-9]+h/.test(https)) return https;
  // 只对 B站 CDN 域名加后缀（其它域名加 @ 会 404）
  if (!/hdslb\.com/.test(https)) return https;
  // B站封面可能是 .jpg/.png/.webp，@ 参数要放在扩展名之后
  return https + suffix;
}

/**
 * 把 http 图片地址升级成 https（官方要求 https）。
 *
 * @param {string} raw
 * @returns {string} 合法 https 地址；不合法返回空串
 */
export function normalizeHttpsUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('https://')) return s;
  if (s.startsWith('http://')) return 'https://' + s.slice('http://'.length);
  return '';
}

/**
 * 构造卡片载荷（纯函数，可单测）。
 *
 * @param {{bvid?:string,title?:string,author?:string,duration?:number,cover?:string,desc?:string}} meta
 * @param {{text?:string}} [narr] 她想说的话（作为 description 的前缀）
 * @returns {{ok:true,card:object}|{ok:false,reason:string}}
 */
export function buildCard(meta, narr) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const bvid = String(m.bvid || '').trim();
  if (!bvid) return { ok: false, reason: 'no-bvid' };

  const rawTitle = String(m.title || '').trim();
  const title = (rawTitle || ('B站视频 ' + bvid)).slice(0, LIMITS.title);

  const url = normalizeHttpsUrl('https://www.bilibili.com/video/' + bvid);
  if (!url) return { ok: false, reason: 'bad-url' };

  // description：优先用她的话，其次用视频简介，最后用兜底句
  const herWord = String(narr?.text || '').trim();
  const videoDesc = String(m.desc || '').replace(/\s+/g, ' ').trim();

  let desc;
  if (herWord) {
    // 她说的话在前，后面补 UP 主/时长，不塞简介（太长且像搬运）
    const extra = [];
    if (m.author) extra.push('UP：' + String(m.author).slice(0, 20));
    if (Number.isFinite(m.duration) && m.duration > 0) {
      const min = Math.floor(m.duration / 60);
      if (min > 0) extra.push(min + ' 分钟');
    }
    desc = extra.length > 0 ? herWord + ' · ' + extra.join(' · ') : herWord;
  } else if (videoDesc) {
    desc = videoDesc;
  } else {
    desc = DEFAULT_DESC;
  }
  desc = desc.slice(0, LIMITS.description);

  // 封面必须转缩略图：原始 B站 封面近 1MB，QQ 图文卡的图片转存会失败
  const picUrl = biliThumbUrl(m.cover);

  return {
    ok: true,
    card: {
      title,
      description: desc,
      url: url.slice(0, LIMITS.url),
      // pic_url 可空（官方要求"封面必填"，但空了也让它降级而不是整体失败）
      pic_url: picUrl.slice(0, LIMITS.picUrl),
    },
  };
}

/**
 * 发卡片。失败自动降级 markdown（官方 env.card 内部已做，这里再加一层兜底）。
 *
 * @param {object} caps 扩展 caps（含 card / markdown）
 * @param {object} card buildCard 的产物
 * @returns {Promise<{ok:boolean, form:string, reason?:string}>}
 *   form: 'card' | 'markdown' | 'none'
 */
export async function sendCard(deps, caps, card) {
  if (!card || !card.title || !card.url) {
    return { ok: false, form: 'none', reason: 'invalid-card' };
  }

  // 同群同视频 30 分钟内只发一张（防止 roam 与 bili_watch(share) 双重发卡）
  const gid = String(caps?.gid || caps?.target?.targetId || '');
  const bvid = String(card.bvid || (card.url.match(/\/video\/(BV[0-9A-Za-z]+)/) || [])[1] || '');
  if (shouldSkipDuplicate(gid, bvid)) {
    return { ok: false, form: 'none', reason: 'duplicate' };
  }

  // ① 官方 msg_type=8 图文卡片（本插件自己实现；旧版 caps.card 协议已不存在）
  const sendOfficial = async (payload) => {
    try {
      const { sendCardMessage } = await import('../transport/card-out.js');
      const r = await sendCardMessage({
        bot: caps?.bot ?? null,
        target: caps?.target ?? null,
        card: payload,
        limiter: caps?.limiter,
        tag: caps?.tag ?? 'roam-card',
      });
      return r?.ok === true;
    } catch (e) {
      diag(deps, '[卡片] 官方 msg_type=8 抛错: ' + (e instanceof Error ? e.message : String(e)));
      return false;
    }
  };
  if (caps?.bot && caps?.target) {
    const ok = await sendOfficial({
      title: card.title,
      description: card.description,
      url: card.url,
      pic_url: card.pic_url,
    });
    if (ok) { markCardSent(gid, bvid); return { ok: true, form: 'card' }; }
    diag(deps, '[卡片] msg_type=8 返回失败（多为被动窗口过期/参数被拒），转 markdown');
  }

  // ② 兼容旧 caps.card（扩展包/旧宿主提供时）
  if (typeof caps?.card === 'function') {
    try {
      const ok = await caps.card({
        title: card.title,
        description: card.description,
        url: card.url,
        pic_url: card.pic_url,
      });
      if (ok) { markCardSent(gid, bvid); return { ok: true, form: 'card' }; }
      diag(deps, '[卡片] 官方 card 返回 false（多为主动消息窗口过期）');
    } catch (e) {
      diag(deps, '[卡片] 官方 card 抛错: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  // ③ 降级：**纯文本 + 链接**，绝不发裸 markdown。
  //
  // 踩过的坑：原来这里拼 `![](pic_url)` 再走 sendOutgoing，而 replyFormat 默认
  // 是 text（msgType=0）—— QQ 会把 `![图片](url)` 当字面文本原样显示，
  // 群里就出现一串看不懂的 markdown 源码。
  //
  // 现在的做法：卡片发不出去就退成「标题 + 一句描述 + 视频链接」三行纯文本，
  // 不带任何 markdown 语法（不加粗、不插图片）。封面 URL 也只在能发 markdown
  // 消息类型时才有意义，文本模式下它是噪音，直接省略。
  const plain = [
    String(card.title || '').trim(),
    String(card.description || '').trim(),
    String(card.url || '').trim(),
  ].filter(Boolean).join(String.fromCharCode(10));
  if (caps?.bot && caps?.target) {
    try {
      const { sendOutgoing } = await import('../transport/send-out.js');
      const r = await sendOutgoing({
        bot: caps.bot,
        target: { ...caps.target, forceProactive: true },
        text: plain,
        // 强制文本模式：这里不能再赌 replyFormat，卡片的降级路径必须是纯文本
        config: { ...(caps.config || {}), replyFormat: 'text' },
        tag: 'roam-card-md',
      });
      if (r && !r.error) { markCardSent(gid, bvid); return { ok: true, form: 'text' }; }
    } catch (e) {
      diag(deps, '[卡片] sendOutgoing 降级失败: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  if (typeof caps?.markdown === 'function') {
    try {
      // ⚠️ 这里原来写 caps.markdown(md)，但 md 从来没定义过 ——
      //    运行到这一行必然抛 ReferenceError，被 catch 吞掉，
      //    等于这条兜底路径从来没生效。现在用 plain 构造成 markdown。
      const md = '**' + String(card.title || '') + '**' + String.fromCharCode(10)
        + String(card.description || '') + String.fromCharCode(10)
        + String(card.url || '');
      const ok = await caps.markdown(md);
      if (ok) {
        // ⚠️ 降级成功：form=markdown（不是卡片），调用方可据此决定要不要说明
        return { ok: true, form: 'markdown' };
      }
    } catch (e) {
      diag(deps, '[卡片] markdown 兜底也失败: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return { ok: false, form: 'none', reason: 'all-failed' };
}

/**
 * 一步到位：从 watch() 结果构造并发卡片。
 *
 * @param {object} caps
 * @param {object} result watch() 的返回
 * @param {string} [herWord] 她想说的话
 * @returns {Promise<{ok:boolean, form:string, reason?:string}>}
 */
export async function shareFromWatch(deps, caps, result, herWord) {
  if (!result?.ok || !result?.meta) {
    return { ok: false, form: 'none', reason: 'no-meta' };
  }
  const built = buildCard(result.meta, { text: herWord });
  if (!built.ok) return { ok: false, form: 'none', reason: built.reason };
  return sendCard(deps, caps, built.card);
}

export default { buildCard, sendCard, shareFromWatch, normalizeHttpsUrl, LIMITS };
