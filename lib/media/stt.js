/**
 * media/stt — 语音转文字（走宿主 speechToText 服务；不引依赖、不造假）
 *
 * 宿主协议（@deepseek-ai/dsh-experimental-speech-to-text）：
 *   const svc = ctx.get('speechToText');
 *   const spec = svc.resolve({ providerId? , audio: Uint8Array, language? });
 *   const result = await svc.transcribe(spec, signal);
 *
 * 输入要求：16kHz mono PCM16 WAV 字节。QQ/OneBot 语音多为 silk/amr/ogg，
 * 无 ffmpeg 时无法转码 —— 这里只接受 WAV；其它格式明确返回「需 WAV」，不伪装成功。
 * QQ 官方语音若已带 asr_refer_text（平台转写），inbound 会优先用它，不会重复调用。
 *
 * @module dsh-bnnqqbot/media/stt
 */
import { readFileSync, statSync } from 'node:fs';

export const MAX_STT_BYTES = 10 * 1024 * 1024;

/** 是否标准 RIFF/WAVE（WAV）字节 */
export function isWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return false;
  if (buf.subarray(0, 4).toString('latin1') !== 'RIFF') return false;
  return buf.subarray(8, 12).toString('latin1') === 'WAVE';
}

/** 读本地 WAV 文件为 Uint8Array；不存在/太大返回 { ok:false } */
export function loadWavFile(path) {
  try {
    const st = statSync(path);
    if (!st.isFile()) return { ok: false, error: '不是文件：' + path };
    if (st.size > MAX_STT_BYTES) return { ok: false, error: '音频过大（' + Math.round(st.size / 1024) + 'KB，上限 ' + Math.round(MAX_STT_BYTES / 1024) + 'KB）' };
    const buf = readFileSync(path);
    if (!isWav(buf)) return { ok: false, error: '语音格式不是 WAV（无 ffmpeg 无法转码；需 16kHz 单声道 WAV）' };
    return { ok: true, audio: new Uint8Array(buf) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 用宿主 speechToText 转写一段 WAV。
 *
 * @param {object} ctx cordis ctx（可 get('speechToText')）
 * @param {{audio:Uint8Array, language?:string, providerId?:string, signal?:AbortSignal}} p
 * @returns {Promise<{ok:boolean, text?:string, provider?:string, error?:string}>}
 */
export async function transcribeAudio(ctx, p = {}) {
  const svc = (() => { try { return ctx?.get?.('speechToText') ?? null; } catch { return null; } })();
  if (!svc || typeof svc.resolve !== 'function' || typeof svc.transcribe !== 'function') {
    return { ok: false, error: '宿主未加载语音转文字服务（speechToText）' };
  }
  if (!p.audio || !(p.audio instanceof Uint8Array) || p.audio.byteLength === 0) return { ok: false, error: '缺少音频数据' };
  try {
    const request = { audio: p.audio };
    if (p.providerId) request.providerId = String(p.providerId);
    if (p.language) request.language = String(p.language);
    const spec = svc.resolve(request);
    const result = await svc.transcribe(spec, p.signal || new AbortController().signal);
    const text = String(result?.text ?? result?.transcript ?? '').trim();
    if (!text) return { ok: false, error: '转写结果为空' };
    return { ok: true, text, provider: String(spec?.provider?.info?.id || '') };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 便捷：本地 WAV 文件 → 转写文本。
 */
export async function transcribeFile(ctx, path, opts = {}) {
  const loaded = loadWavFile(path);
  if (!loaded.ok) return loaded;
  return transcribeAudio(ctx, { ...opts, audio: loaded.audio });
}

export default { MAX_STT_BYTES, isWav, loadWavFile, transcribeAudio, transcribeFile };
