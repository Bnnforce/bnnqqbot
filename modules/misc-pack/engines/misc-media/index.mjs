/**
 * misc-media — 媒体能力：TTS 朗读 / OCR 识屏 / 表情包管理
 *
 * 依赖基础层 media 门面（宿主 textToSpeech / llm+attachments 服务；不引新依赖）：
 *   · /朗读 <文本>   → TTS 合成 WAV → sendMedia 发语音；
 *   · /识屏 [提示]    → 当前消息或引用里的图片 → OCR 文本；
 *   · /表情包 添加 <关键词> | /表情包 <关键词> | /表情包 列表 | /表情包 删除 <关键词>；
 *   · 工具 ocr_image / list_stickers（只读）。
 * 数据：content/modules/misc-media/stickers.json + stickers/（隔离、有界）。
 */
import { copyFileSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join, basename, dirname, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MAX_STICKERS = 200;
export const STICKER_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
export const MAX_STICKER_BYTES = 5 * 1024 * 1024;

/** 从命令上下文/工具上下文里找当前消息的图片支持（返回可传入 ocrImage 的本地路径或 URL） */
/** 是否图片附件：兼容裸值 'image' 与 MIME 'image/png'，以及带扩展名的文件名 */
export function isImageLike(att) {
  const ct = String(att?.contentType ?? att?.content_type ?? '').toLowerCase().trim();
  if (ct === 'image' || ct.startsWith('image/')) return true;
  const name = String(att?.filename ?? '').toLowerCase();
  return /\.(png|jpe?g|gif|webp|bmp)$/.test(name);
}

/** 从已下载列表里取第一张图片的本地路径 */
export function pickImagePath(list) {
  for (const f of Array.isArray(list) ? list : []) {
    if (f && f.localPath && isImageLike(f)) return String(f.localPath);
  }
  return '';
}

export function imageFromState(state) {
  try {
    return pickImagePath(state?.downloadedFiles) || pickImagePath(state?.downloadedQuoteFiles);
  } catch { return ''; }
}

/**
 * 按目录向上找 lib/middleware/recent-media.js（模块被拷到 Bot/modules 下时相对深度不固定）。
 * 找不到返回 null：最近图片只是加分项，不影响主链。
 */
let recentMediaPromise = null;
function loadRecentMedia() {
  if (recentMediaPromise) return recentMediaPromise;
  recentMediaPromise = (async () => {
    try {
      const { existsSync: ex } = await import('node:fs');
      let dir = dirname(fileURLToPath(import.meta.url));
      for (let i = 0; i < 8; i += 1) {
        const cand = join(dir, 'lib', 'middleware', 'recent-media.js');
        if (ex(cand)) {
          const mod = await import(pathToFileURL(cand).href);
          if (mod && typeof mod.nearbyImages === 'function') return mod;
        }
        const parent = dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    } catch { /* ignore */ }
    return null;
  })();
  return recentMediaPromise;
}

/** 把文件名压成安全片段（只留字母数字下划线连字符与中文，最长 40） */
export function safeKey(text) {
  const s = String(text ?? '').trim().replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
  return s || '';
}

export default {
  id: 'misc-media',
  name: '媒体能力',
  version: '1.0.0',

  register(ctx) {
    ctx.defineConfig({
      title: '媒体能力',
      fields: [
        { key: 'ttsMaxChars', type: 'number', label: '朗读字数上限', default: 300, min: 1, max: 2000, help: '单次 /朗读 的文本上限（超出请分段）' },
        { key: 'stickerMaxKB', type: 'number', label: '表情包单文件上限(KB)', default: 4096, min: 64, max: 20480, help: '保存表情包时的大小上限' },
        { key: 'drawMaxPerDay', type: 'number', label: '每群每天画图次数上限', default: 10, min: 0, max: 100, help: '0 表示不限制；按群/私聊计数，次日重置' },
      ],
    });
    const cfgOf = () => { try { return ctx.config || {}; } catch { return {}; } };
    const depsOf = () => ctx.base.deps || {};
    const stickerDir = () => join(ctx.data.dir, 'stickers');
    const loadStickers = () => {
      const all = ctx.data.json('stickers.json', {});
      return all && typeof all === 'object' ? all : {};
    };
    const mutateStickers = (fn) => ctx.data.update('stickers.json', (cur) => fn(cur && typeof cur === 'object' ? { ...cur } : {}));

    /**
     * 取当前消息里可用的图片（本地路径，或 QQ 附件对象）。
     *
     * 2026-12-22 真机根因：斜杠命令中间件排在 attachmentProcessor 之前，
     * 命令执行时 state.downloadedFiles 还没有值；引用消息的附件在 state.quote.attachments
     * （字段是 contentType），裸 contentType='image' 也会被旧正则漏掉。
     * 这里按「已下载 → 当前消息附件 → 引用消息附件 → 最近消息图片」的顺序补齐下载。
     */
    async function currentImage(c) {
      const local = imageFromState(c?.state);
      if (local) return local;
      const toRaw = (list) => (Array.isArray(list) ? list : [])
        .filter((a) => a && a.url && isImageLike(a))
        .map((a) => ({ content_type: String(a.content_type ?? a.contentType ?? 'image'), filename: String(a.filename ?? 'image.png'), size: 0, url: String(a.url) }));
      const raw = [
        ...toRaw(c?.message?.attachments),
        ...toRaw(c?.raw?.message?.attachments),
        ...toRaw(c?.state?.quote?.attachments),
      ];
      if (raw.length > 0 && ctx.base.media?.downloadAttachments) {
        const files = await ctx.base.media.downloadAttachments(depsOf(), raw);
        const hit = pickImagePath(files);
        if (hit) return hit;
      }
      // 最近消息缓冲：刚发了一张图，下一条命令直接用（同发送者 120 秒内）。
      // 模块可能被拷到任意安装目录，拿不准相对深度，按当前文件向上逐层找。
      try {
        const rm = await loadRecentMedia();
        const nearby = typeof rm?.nearbyImages === 'function' ? rm.nearbyImages(c) : [];
        const rawNearby = toRaw(nearby);
        if (rawNearby.length > 0 && ctx.base.media?.downloadAttachments) {
          const files = await ctx.base.media.downloadAttachments(depsOf(), rawNearby);
          const hit = pickImagePath(files);
          if (hit) return hit;
        }
      } catch { /* 缓冲不可用不影响主链路 */ }
      return '';
    }

    /* ── /朗读 ── */
    ctx.command({
      name: ['朗读', 'tts'],
      description: '把文字合成语音发出来：/朗读 <文本>（空则朗读引用消息）',
      async run(c) {
        if (!ctx.base.media?.synthesizeToFile) return '媒体能力未就绪（缺少 media 门面）。';
        let text = String(c.args ?? '').trim();
        if (!text) text = String(c.state?.quote?.text ?? '').trim();
        if (!text) return '格式：/朗读 <文本>（或引用一条文字消息再发 /朗读）';
        const maxChars = Math.max(1, Number(cfgOf().ttsMaxChars) || 300);
        const sliced = text.slice(0, maxChars);
        const task = c.exec?.signal || c.signal || undefined;
        const r = await ctx.base.media.synthesizeToFile(depsOf(), { text: sliced, signal: task });
        if (!r || r.ok !== true) return '语音合成失败：' + String((r && r.error) || '未知原因');
        const sent = await ctx.card.sendMedia(c, r.path);
        if (sent && sent.ok === true) return { kind: 'noop' };
        return '语音发不出去：' + String((sent && sent.error) || '未知原因');
      },
    });

    /* ── /识屏 ── */
    ctx.command({
      name: ['识屏', 'ocr'],
      description: '识别图片里的文字：发图后 /识屏（或引用图片消息 /识屏 [提示]）',
      async run(c) {
        if (!ctx.base.media?.ocrImage) return '媒体能力未就绪（缺少 media 门面）。';
        const image = await currentImage(c);
        if (!image) return '没找到图片：请在发图时带 /识屏，或引用一条图片消息再发 /识屏。';
        const extra = String(c.args ?? '').trim();
        const prompt = extra ? ('按这个要求处理图片：' + extra.slice(0, 200) + '。尽量只输出有用的文字结果。') : '';
        const r = await ctx.base.media.ocrImage(depsOf(), { image, prompt });
        if (!r || r.ok !== true) return '识屏失败：' + String((r && r.error) || '未知原因');
        const body = String(r.text ?? '').trim();
        if (!body) return '图片里没有识别到文字。';
        const out = body.length > 1800 ? body.slice(0, 1800) + String.fromCharCode(10) + '…（已截断）' : body;
        return '🖼️ **识屏结果**' + String.fromCharCode(10) + String.fromCharCode(10) + out;
      },
    });

    /* ── /表情包 ── */
    ctx.command({
      name: ['表情包', 'sticker'],
      description: '表情包：/表情包 添加 <关键词>（配图/引用图）· /表情包 <关键词> · /表情包 列表 · /表情包 删除 <关键词>',
      async run(c) {
        const raw = String(c.args ?? '').trim();
        const stickers = loadStickers();
        const keywords = Object.keys(stickers);
        if (!raw || raw === '列表' || raw === 'list') {
          if (!keywords.length) return '还没有表情包（/表情包 添加 关键词，配一张图一起发）。';
          return '🎨 **表情包**（' + keywords.length + ' 个）' + String.fromCharCode(10) + keywords.map((k, i) => (i + 1) + '. ' + k).join(String.fromCharCode(10));
        }
        if (raw.startsWith('添加 ') || raw.startsWith('add ')) {
          const key = safeKey(raw.slice(raw.indexOf(' ') + 1));
          if (!key) return '格式：/表情包 添加 <关键词>（同时带图或引用图片消息）';
          // 已有表情包不能被其他人随手覆盖（新关键词谁都能加；覆盖要主人/管理员/原添加者）
          const oldSticker = stickers[key];
          if (oldSticker) {
            const sidNow = String(c.senderId || '');
            const pfSticker = String(c.platform || c.replyTarget?.platform || '');
            const mayReplace = (() => { try { return ctx.isOwner(sidNow, pfSticker) === true || (typeof ctx.canManage === 'function' && ctx.canManage(sidNow, pfSticker) === true); } catch { return false; } })() || String(oldSticker.by || '') === sidNow;
            if (!mayReplace) return '表情包「' + key + '」是别人加的，只有主人或添加者能覆盖（换个关键词，或让主人删掉）。';
          }
          const image = await currentImage(c);
          if (!image) return '没找到图片：把图片和「/表情包 添加 ' + key + '」一起发，或引用一条图片消息。';
          let info;
          try { info = statSync(image); } catch { return '图片读不到：' + image; }
          if (!info.isFile()) return '不是文件：' + image;
          const maxKB = Math.max(64, Number(cfgOf().stickerMaxKB) || 4096);
          if (info.size > maxKB * 1024) return '图片太大（' + Math.round(info.size / 1024) + 'KB，上限 ' + maxKB + 'KB）。';
          const ext = extname(image).toLowerCase();
          if (!STICKER_EXTS.includes(ext)) return '不支持的表情包格式（只收 png/jpg/gif/webp）：' + ext;
          try { mkdirSync(stickerDir(), { recursive: true }); } catch (e) { return '创建表情包目录失败：' + (e instanceof Error ? e.message : String(e)); }
          const file = key + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + ext;
          try { copyFileSync(image, join(stickerDir(), file)); } catch (e) { return '保存表情包失败：' + (e instanceof Error ? e.message : String(e)); }
          let count = 0;
          await mutateStickers((cur) => { const old = cur[key]; if (old && old.file) { try { unlinkSync(join(stickerDir(), basename(String(old.file)))); } catch { /* ignore */ } } cur[key] = { file, at: Date.now(), by: String(c.senderId || '') }; const keys = Object.keys(cur); if (keys.length > MAX_STICKERS) for (const k of keys.slice(0, keys.length - MAX_STICKERS)) { try { unlinkSync(join(stickerDir(), basename(String(cur[k]?.file || '')))); } catch { /* ignore */ } delete cur[k]; } count = Object.keys(cur).length; return cur; });
          return '🎨 已保存表情包「' + key + '」（共 ' + count + ' 个）。发 /表情包 ' + key + ' 即可发送。';
        }
        if (raw.startsWith('删除 ') || raw.startsWith('del ') || raw.startsWith('remove ')) {
          const key = safeKey(raw.slice(raw.indexOf(' ') + 1));
          if (!key) return '格式：/表情包 删除 <关键词>';
          const hit = stickers[key];
          if (!hit) return '没有这个表情包：' + key;
          const pfStickerDel = String(c.platform || c.replyTarget?.platform || '');
          const canManage = ctx.isOwner(String(c.senderId || ''), pfStickerDel) || (typeof ctx.canManage === 'function' && ctx.canManage(String(c.senderId || ''), pfStickerDel)) || String(hit.by || '') === String(c.senderId || '');
          if (!canManage) return '只有主人或添加者能删除表情包。';
          try { unlinkSync(join(stickerDir(), basename(String(hit.file)))); } catch { /* ignore */ }
          await mutateStickers((cur) => { delete cur[key]; return cur; });
          return '🗑️ 已删除表情包「' + key + '」。';
        }
        // 发送：/表情包 <关键词>
        const key = safeKey(raw);
        const hit = stickers[key];
        if (!hit) return '没有表情包「' + raw + '」（/表情包 列表 可看全部）。';
        const path = join(stickerDir(), basename(String(hit.file || '')));
        if (!existsSync(path)) return '表情包文件丢失了：' + key + '（重新 /表情包 添加 ' + key + '）';
        const sent = await ctx.card.image(c, path);
        if (sent && sent.ok === true) return { kind: 'noop' };
        return '表情包发送失败：' + String((sent && sent.error) || '未知原因');
      },
    });

    /* ── /画图 ── */
    ctx.command({
      name: ['画图', 'draw'],
      description: '生成图片：/画图 <画面描述>（需先在配置里启用图像生成）',
      async run(c) {
        const ig = ctx.base.imageGen;
        if (!ig || typeof ig.generate !== 'function') return '图像生成能力未就绪（缺少 imageGen 门面）。';
        const prompt = String(c.args ?? '').trim();
        if (!prompt) return '格式：/画图 <画面描述>（如：/画图 一只戴墨镜的橘猫在夕阳下的海边）';
        // 每日次数上限（按群/私聊计数；0 = 不限制）
        const maxPerDay = Math.max(0, Number(cfgOf().drawMaxPerDay ?? 10));
        const key = 'imagegen-' + String(c.groupId || c.peerId || 'direct');
        if (maxPerDay > 0) {
          const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
          const cur = ctx.data.json('imagegen-usage.json', {});
          const box = cur && typeof cur === 'object' ? cur : {};
          if (String(box[key]?.day || '') !== today) box[key] = { day: today, count: 0 };
          if (Number(box[key].count || 0) >= maxPerDay) return '今天的画图次数用完了（每群每天 ' + maxPerDay + ' 次），明天再来。';
          box[key].count = Number(box[key].count || 0) + 1;
          try { ctx.data.writeJson('imagegen-usage.json', box); } catch { /* 计数失败不阻断生成 */ }
        }
        const r = await ig.generate({ prompt: prompt.slice(0, 2000) });
        if (!r || r.ok !== true) return '画图失败：' + String((r && r.error) || '未知原因');
        const sent = await ctx.card.sendMedia(c, r.path);
        if (sent && sent.ok === true) return { kind: 'noop' };
        return '图片发送失败：' + String((sent && sent.error) || '未知原因');
      },
    });

    /* ── 只读工具 ── */
    ctx.tool({
      name: 'ocr_image',
      description: '识别图片文字（OCR，需要先配置识屏模型）。仅当图片以本地路径或 http(s) URL 提供、且当前对话里没有直接附带图片（你看不到图）时才用；如果消息里已附带图片（你能直接看到），请直接阅读图片内容，不要调用本工具。',
      parameters: { type: 'object', properties: { image: { type: 'string', description: '绝对路径或 http(s) URL' }, prompt: { type: 'string', description: '可选：额外要求（如只取表格/翻译）' } }, required: ['image'] },
      run: async (args) => {
        if (!ctx.base.media?.ocrImage) return { ok: false, error: '媒体能力未就绪' };
        const r = await ctx.base.media.ocrImage(depsOf(), { image: String(args?.image ?? ''), prompt: String(args?.prompt ?? '') });
        return r && r.ok === true ? { ok: true, text: r.text, model: r.model, mimeType: r.mimeType, bytes: r.bytes } : { ok: false, error: String((r && r.error) || '识屏失败') };
      },
    });
    ctx.tool({
      name: 'image_gen',
      description: '生成图片（OpenAI 兼容图像接口，需配置启用）。传画面描述，返回生成图片的本地路径；成功后可在回复里用 /画图 或发送图片。',
      parameters: { type: 'object', properties: { prompt: { type: 'string', description: '画面描述（越具体越好，≤2000 字）' } }, required: ['prompt'] },
      run: async (args) => {
        if (!ctx.base.imageGen || typeof ctx.base.imageGen.generate !== 'function') return { ok: false, error: '图像生成未就绪' };
        const r = await ctx.base.imageGen.generate({ prompt: String(args?.prompt ?? '').slice(0, 2000) });
        return r && r.ok === true ? { ok: true, path: r.path, bytes: r.bytes, model: r.model } : { ok: false, error: String((r && r.error) || '画图失败') };
      },
    });
    ctx.tool({
      name: 'list_stickers',
      description: '列出本群已保存的表情包关键词（发 /表情包 <关键词> 可发图）。',
      parameters: { type: 'object', properties: {} },
      run: async () => {
        const stickers = loadStickers();
        return { ok: true, keywords: Object.keys(stickers).slice(0, MAX_STICKERS), count: Object.keys(stickers).length };
      },
    });

    ctx.prompt({
      name: 'misc-media:hint',
      text: '媒体能力：/朗读 <文本>（TTS 语音）、/识屏（识别图片文字）、/画图 <描述>（图像生成，需配置）、/表情包 添加/发送/列表/删除。消息里已附带图片时优先直接看图回答，不要调用 ocr_image；只有图片只有路径/URL 且你看不到图时才用 ocr_image（需配置 vision.provider/model，未配置就照实说明）；语音合成未配置时照实说明原因。',
    });
  },
};