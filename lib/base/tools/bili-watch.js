/**
 * bili_watch — 看一个 B站 视频（漫游核心入口）
 *
 * 与 /看 命令、主动逛共用 lib/roam 的同一套看视频能力：
 *   元数据 + 字幕 + 画面雪碧图（并行、各自降级）。
 * 图片通过 exec.deferContext 注入上下文（不然模型看不见图）。
 * share:true 时发官方图文卡片（msg_type=8），卡片由 transport/card-out.js 发。
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { createUserMessage } from '@deepseek-ai/dsh-llm';

const MAX_IMAGES = 2;

const FAIL_TEXT = {
  'no-bvid': '没在这段话里找到 BV 号。',
  'short-link': 'b23.tv 短链打不开，能不能给我完整链接？',
  'already-seen': '这个刚才看过了。',
  'circuit-open': 'B站 那边有点问题，先缓缓。',
  'risk-control': 'B站 拦了，过会儿再看。',
  'not-found': '这个视频好像没了。',
  forbidden: '这个视频看不了。',
  network: '网有点问题。',
};

const SKIP_TEXT = {
  'too-long': '这个太长了，看不完。',
  'too-short': '这个太短了，没啥可说的。',
  'low-quality': '看着像营销号，不想看。',
};

function buildHint(result, shared) {
  const hasSub = result.levels?.subs === 'ok';
  const hasImg = result.levels?.frames === 'ok';
  if (shared && shared.ok === false) {
    return '视频看完了。用一句自然的推荐语说给群友（不超过 40 字）。⚠️ 绝对不要输出任何 URL 或链接，不要提「卡片」「发送失败」这类技术词，也不要再调 share。';
  }
  if (shared?.ok) {
    return '卡片已经发出去了。现在只需要补一句你自己的感受（不超过 40 字）。不要重复标题，不要报 UP 主和播放量（卡片上都显示了），不要用 HTML，不要 @ 人，不要用 markdown 记号。也不要再调 bili_watch 的 share —— 已经发过了。';
  }
  // 去重命中：不是错误，说明这张卡刚刚发过，正常说话即可
  if (shared && shared.reason === 'duplicate') {
    return '这张卡片刚刚已经发过了，不用再发。补一句你自己的感受就好（≤40 字），不要提卡片。';
  }
  if (hasSub && hasImg) return '字幕和画面都拿到了。看完说你自己的感受，最多两句，别复述内容。';
  if (hasSub) return '只有字幕，没有画面。看完说你自己的感受，别念字幕。';
  if (hasImg) return '只有画面，没有字幕。看画面然后说你自己的感受。';
  // 字幕和画面都没有：区分「没字幕轨」和「需要登录」——后者是配置问题，
  // 不能让模型以为是视频本身的问题而反复换视频重试（实测就是这么空转的）。
  if (result.subsReason === 'login-required') {
    return '这个视频的字幕需要 B站 登录才能读，所以只拿到了标题和简介。'
      + '如实说一句（比如「只看了眼标题」），不要编视频内容，也不要换别的视频重试 —— 换哪个都一样。';
  }
  return '只拿到标题和简介。如果没什么想说的，就别说。';
}

/**
 * @param {{bilibili:object, getBot?:Function, getSendTarget?:Function, getLimiter?:Function, attachments?:object, config?:object, logger?:object}} deps
 */
export function makeBiliWatchTool(deps) {
  return defineTool({
    name: 'bili_watch',
    description: '看一个 B站 视频：拿到标题/UP主/时长，读字幕（知道说了什么），抽画面帧（看到长什么样）。看完用你自己的话说一句感受，不要复述内容、不要念字幕。参数给 BV 号、视频链接或 b23.tv 短链。想分享给群友看，加 share:true（会发图文卡片，然后你只需补一句感受）。',
    timeoutMs: 120000,
    parameters: {
      bvid: { type: 'string', required: true, description: 'BV 号或 B站 视频链接（支持 b23.tv 短链）；也可以写「这个」「最近」指向本群最近看过的视频' },
      mode: { type: 'string', enum: ['auto', 'subtitle', 'frames'], description: '可选：auto（默认）| subtitle（只读字幕）| frames（只看画面）' },
      share: { type: 'boolean', description: '可选：true=看完后发一张图文卡片到群里（默认 false）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          ok: { type: 'boolean' },
          bvid: { type: 'string' },
          title: { type: 'string' },
          author: { type: 'string' },
          duration: { type: 'integer' },
          images: { type: 'integer' },
          hint: { type: 'string' },
          message: { type: 'string' },
          skip: { type: 'boolean' },
          reason: { type: 'string' },
          shared: { type: 'object', additionalProperties: true },
        },
      },
      render(_args, value) {
        if (!value.ok) return [{ type: 'text', text: value.message || '看不了这个视频。' }];
        if (value.skip) return [{ type: 'text', text: value.message || '这个不想看。' }];
        return [{ type: 'text', text: (value.title || value.bvid || '') + '\n' + (value.hint || '') }];
      },
    },
    async execute(args, exec) {
      const bili = deps.bilibili;
      const cfg = bili.config();
      // 目标：当前 agent 对应的 QQ 会话
      const agent = exec?.agent;
      const target = deps.getSendTarget?.(agent) || null;
      const gid = target?.scope === 'group' ? target.targetId : (target?.targetId || '');
      if (!gid) {
        return { ok: false, reason: 'no-target', message: '当前会话拿不到群/用户地址。' };
      }
      let raw = String(args?.bvid ?? '').trim();
      if (!raw || raw === 'last' || raw === '这个' || raw === '最近') {
        const last = deps.getLastWatched?.(gid) || '';
        if (!last) return { ok: false, reason: 'no-bvid', message: '要给我一个 BV 号呀，或者先用 /看 看一个。' };
        raw = last;
      }
      let result;
      try {
        result = await bili.watchManual({ gid, bvid: raw, mode: args?.mode, cfg });
      } catch (e) {
        return { ok: false, reason: 'error', message: '看不了这个视频' };
      }
      if (!result || result.ok === false) {
        return { ok: false, reason: result?.reason || 'error', message: FAIL_TEXT[result?.reason] || '看不了这个视频。' };
      }
      if (result.skip) {
        return { ok: true, skip: true, reason: result.reason, title: result.meta?.title || '', message: SKIP_TEXT[result.reason] || '这个不想看。' };
      }

      /* 画面注入上下文：必须 deferContext，否则模型看不见图 */
      let imageCount = 0;
      if (result.frames?.sheets?.length > 0 && typeof exec?.deferContext === 'function') {
        try {
          const refs = [];
          for (const s of result.frames.sheets.slice(0, MAX_IMAGES)) {
            const data = typeof s?.data === 'string' ? Buffer.from(s.data, 'base64') : s?.data;
            if (!data) continue;
            const attachments = deps.getAttachments?.() || deps.attachments;
            if (!attachments || typeof attachments.saveImage !== 'function') { imageCount = 0; break; }
            const ref = await attachments.saveImage({
              data,
              mediaType: s.mediaType || 'image/jpeg',
              name: result.bvid + '-frame.jpg',
            });
            refs.push(ref);
          }
          if (refs.length > 0) {
            imageCount = refs.length;
            exec.deferContext(createUserMessage({
              content: [
                { type: 'text', text: result.frames.text || '视频画面采样（雪碧图）' },
                ...refs.map((r) => ({ type: 'image', attachment: r })),
              ],
              source: { kind: 'schedule', form: 'notice', summary: 'bili_watch frames' },
            }));
          }
        } catch (e) {
          deps.logger?.debug?.('bili_watch 图片注入失败：' + (e instanceof Error ? e.message : String(e)));
          imageCount = 0;
        }
      }

      /* share:true → 发图文卡片 */
      let shared = null;
      if (args?.share === true) {
        try {
          const built = bili.buildCard(result.meta, { text: '' });
          if (built.ok) {
            const bot = deps.getBot?.() || null;
            shared = await bili.sendCard(null, { bot, target, gid, config: deps.config, limiter: deps.getLimiter?.() }, built.card);
          } else {
            shared = { ok: false, form: 'none', reason: built.reason };
          }
        } catch (e) {
          shared = { ok: false, form: 'none', reason: e instanceof Error ? e.message : String(e) };
        }
      }

      // 返回值必须字段齐全、类型稳定：模型常直接把它整个 return / JSON.stringify，
      // 缺字段或混入 undefined 都会让 run_code 判「不是无损 JSON」。
      return {
        ok: true,
        bvid: String(result.bvid || raw || ''),
        title: String(result.meta?.title || ''),
        author: String(result.meta?.author || ''),
        duration: Number(result.meta?.duration) || 0,
        images: Number(imageCount) || 0,
        hint: String(buildHint(result, shared) || ''),
        hasSubtitle: Boolean(result.subtitle?.text),
        hasFrames: Boolean(result.frames?.sheets?.length),
        subsReason: String(result.subsReason || ''),
        ...(shared ? {
          shared: {
            ok: shared.ok === true,
            form: String(shared.form || ''),
            reason: String(shared.reason || ''),
          },
        } : {}),
      };
    },
  });
}

export default { makeBiliWatchTool };
