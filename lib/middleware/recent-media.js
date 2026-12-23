/**
 * middleware/recent-media — 最近消息媒体缓冲
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 解决什么问题
 *
 * 群友可能先发一张图，再 @ 她问「这个是什么」。等消息走到 agent 时，
 * 附件早就处理完了，模型只看得到「这个是什么」—— 图没了。
 *
 * 这个缓冲记下**每条入站消息的媒体元数据**（只存元数据，不下载），
 * 供识图兜底时回看「刚才附近有没有图」。
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * 规则
 *
 *   同群 + 同发送者 + 120 秒内 + 最多回看 10 条 + 最多 3 张图
 *
 * 进程内 Map，重启即清空。
 *
 * @module dsh-bnnqqbot/middleware/recent-media
 */

const MAX_ENTRIES_PER_PEER = 20;
const MAX_PEERS = 200;
export let MAX_AGE_MS = 120_000;
export const MAX_SCAN_MESSAGES = 10;
export let MAX_NEARBY_IMAGES = 3;
/** 应用面板配置（默认 120 秒 / 3 张；非法值忽略） */
export function configureRecentMedia(cfg = {}) {
  const sec = Number(cfg.windowSec);
  if (Number.isFinite(sec) && sec >= 30 && sec <= 600) MAX_AGE_MS = sec * 1000;
  const imgs = Number(cfg.maxImages);
  if (Number.isFinite(imgs) && imgs >= 1 && imgs <= 6) MAX_NEARBY_IMAGES = Math.floor(imgs);
}

/** 环形缓冲：peerKey → [{ at, senderId, msgId, images }] */
const buffer = new Map();

/** 拼 peer key */
function peerKey(ctx) {
  const m = ctx?.message ?? {};
  const scope = String(m.kind ?? (m.groupOpenid ? 'group' : 'c2c'));
  const peer = scope === 'group'
    ? (m.groupOpenid ?? ctx?.replyTarget?.targetId ?? '')
    : (m.author?.id ?? ctx?.replyTarget?.targetId ?? '');
  return scope + ':' + String(peer);
}

/** 发送者 */
function senderOf(ctx) {
  const m = ctx?.message ?? {};
  // 官方消息形状是 `author.id`
  return String(m.author?.id ?? '');
}

/** 判断附件是不是图片 */
export function isImageAttachment(att) {
  const ct = String(att?.content_type ?? att?.contentType ?? '').toLowerCase().trim();
  if (ct === 'image' || ct.startsWith('image/')) return true;
  const name = String(att?.filename ?? '').toLowerCase();
  if (/\.(png|jpe?g|gif|webp|bmp)$/.test(name)) return true;
  return false;
}

/**
 * 记一条消息的媒体元数据。
 *
 * @param {object} ctx
 */
export function remember(ctx) {
  try {
    const key = peerKey(ctx);
    if (!key || key === 'group:' || key === 'c2c:') return;

    const m = ctx?.message ?? {};
    const atts = Array.isArray(m.attachments) ? m.attachments : [];
    const images = atts
      .filter(isImageAttachment)
      .map((a) => ({
        url: String(a?.url ?? ''),
        contentType: String(a?.content_type ?? 'image'),
        filename: String(a?.filename ?? ''),
        width: a?.width,
        height: a?.height,
      }));

    const entry = {
      at: Date.now(),
      senderId: senderOf(ctx),
      msgId: String(m.id ?? m.msgId ?? ''),
      images,
    };

    let list = buffer.get(key);
    if (!list) {
      list = [];
      buffer.set(key, list);
      // 超量清理最旧的对
      if (buffer.size > MAX_PEERS) {
        const oldest = buffer.keys().next().value;
        if (oldest && oldest !== key) buffer.delete(oldest);
      }
    }
    list.push(entry);
    if (list.length > MAX_ENTRIES_PER_PEER) list.splice(0, list.length - MAX_ENTRIES_PER_PEER);
  }
  catch { /* 缓冲失败不影响主链 */ }
}

/**
 * 找「刚才附近」的图。
 *
 * @param {object} ctx 当前消息
 * @returns {object[]} 图片元数据（最多 3 张）
 */
export function nearbyImages(ctx) {
  try {
    const key = peerKey(ctx);
    const list = buffer.get(key);
    if (!Array.isArray(list) || list.length === 0) return [];

    const me = senderOf(ctx);
    const now = Date.now();
    const out = [];

    // 从最新往回看，最多 10 条
    for (let i = list.length - 1; i >= 0 && out.length < MAX_NEARBY_IMAGES; i -= 1) {
      const e = list[i];
      if (!e) continue;
      if (now - e.at > MAX_AGE_MS) break;
      if (me && e.senderId && e.senderId !== me) continue;   // 只认同一个人发的
      if (e.images && e.images.length) out.push(...e.images);
    }
    return out.slice(0, MAX_NEARBY_IMAGES);
  }
  catch { return []; }
}

/**
 * 中间件：记每条入站的媒体。
 */
export function recentMedia() {
  return async (ctx, next) => {
    remember(ctx);
    return next();
  };
}

/** 清空（测试用） */
export function clear() {
  buffer.clear();
}

/** 最近图片缓存规模（压测/诊断用）。 */
export function recentMediaStats() {
    let entries = 0;
    for (const list of buffer.values()) entries += list.length;
    return { peers: buffer.size, entries };
}
export default { recentMedia, remember, nearbyImages, isImageAttachment, clear, recentMediaStats, MAX_AGE_MS };
