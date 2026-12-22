/**
 * media/tts — 语音合成（走宿主 textToSpeech 服务；不引新依赖、不造假音频）
 *
 * 宿主（DSH）提供 `ctx.get('textToSpeech')` 单例服务：
 *   snapshot() → { providers:[{id, audio:{encoding,sampleRate}, voices, ...}], selected }
 *   resolve({text, voice?}) → spec
 *   synthesize(spec, signal) → AsyncIterable<Uint8Array>（PCM s16le）
 * 这里把 PCM 包装成 WAV（44 字节头，单声道 16-bit）后落盘，交给发送层走语音消息。
 */

/** 把 PCM s16le 数据包装成 WAV 文件 Buffer（单声道） */
export function pcmToWav(pcm, sampleRate = 24000) {
  const data = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm || []);
  const rate = Number.isFinite(Number(sampleRate)) && Number(sampleRate) > 0 ? Math.floor(Number(sampleRate)) : 24000;
  const body = data.length % 2 === 0 ? data : data.subarray(0, data.length - 1);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + body.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);        // PCM
  header.writeUInt16LE(1, 22);        // 单声道
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28); // byteRate = rate * blockAlign(2)
  header.writeUInt16LE(2, 32);        // blockAlign
  header.writeUInt16LE(16, 34);       // bitsPerSample
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(body.length, 40);
  return Buffer.concat([header, body]);
}

/** 读服务当前选中的合成 provider（缺失返回 null） */
export function selectedTtsProvider(svc) {
  try {
    const snap = svc && typeof svc.snapshot === 'function' ? svc.snapshot() : null;
    const list = Array.isArray(snap && snap.providers) ? snap.providers : [];
    if (!list.length) return null;
    const sel = snap && snap.selected !== undefined ? String(snap.selected) : '';
    const hit = list.find((p) => String(p && p.id) === sel) || list[0];
    return hit || null;
  } catch { return null; }
}

/**
 * 合成语音（返回 WAV 字节与元数据；失败返回可读 error，不抛）。
 * @param {{svc:object, text:string, voice?:string, signal?:AbortSignal, maxChars?:number}} p
 * @returns {Promise<{ok:boolean, buffer?:Buffer, sampleRate?:number, providerId?:string, voice?:string, bytes?:number, error?:string}>}
 */
export async function synthesizeSpeech({ svc, text, voice = '', signal = undefined, maxChars = 500 } = {}) {
  if (!svc || typeof svc.resolve !== 'function' || typeof svc.synthesize !== 'function') {
    return { ok: false, error: '宿主未加载语音合成服务（textToSpeech）' };
  }
  const s = String(text ?? '').trim();
  if (!s) return { ok: false, error: '朗读文本不能为空' };
  const provider = selectedTtsProvider(svc);
  if (!provider) return { ok: false, error: '没有可用的语音合成 provider（检查语音设置）' };
  const cap = Number(provider.maxCharacters);
  if (Number.isFinite(cap) && cap > 0 && s.length > cap) {
    return { ok: false, error: '文本超过所选语音 provider 上限 ' + cap + ' 字（当前 ' + s.length + ' 字）' };
  }
  if (s.length > Math.max(1, Number(maxChars) || 500)) {
    return { ok: false, error: '文本过长（朗读上限 ' + maxChars + ' 字）' };
  }
  const sampleRate = Number(provider?.audio?.sampleRate) || 24000;
  const providerId = String(provider.id || '');
  try {
    const spec = svc.resolve({ text: s, ...(voice ? { voice: String(voice) } : {}) });
    const chunks = [];
    for await (const chunk of svc.synthesize(spec, signal)) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const pcm = Buffer.concat(chunks);
    if (pcm.length === 0) return { ok: false, error: '语音合成返回空音频' };
    const buffer = pcmToWav(pcm, sampleRate);
    return { ok: true, buffer, sampleRate, providerId, voice: String(spec?.voice ?? voice), bytes: buffer.length };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export default { pcmToWav, selectedTtsProvider, synthesizeSpeech };