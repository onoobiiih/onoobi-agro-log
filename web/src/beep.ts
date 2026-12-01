// Bipe (roger beep) do rádio PX: tocar o bipe de quem transmitiu e preparar o bipe personalizado
// (qualquer áudio do celular ou de um link → recorte de até N segundos → WAV mono pequeno).
import { api } from './lib';
import { audioCtx, b64ToBytes, playBuffer, playPreset } from './voice';

export type Beep = { tipo: 'preset'; preset: string } | { tipo: 'arquivo'; v: number } | null | undefined;

const cache = new Map<string, Promise<AudioBuffer | null>>();
function customBuffer(userId: string, v: number): Promise<AudioBuffer | null> {
  const key = `${userId}:${v}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      try {
        const c = audioCtx();
        if (!c) return null;
        const r = await api<any>(`/api/radio/beep/${userId}`);
        return await c.decodeAudioData(b64ToBytes(r.audio_b64).buffer as ArrayBuffer);
      } catch { return null; }
    })());
  }
  return cache.get(key)!;
}
export function forgetBeep(userId: string) { for (const k of [...cache.keys()]) if (k.startsWith(`${userId}:`)) cache.delete(k); }

/** Toca o bipe de quem falou (ou o clássico, se não houver). */
export async function playBeep(beep: Beep, userId?: string | null) {
  if (beep?.tipo === 'arquivo' && userId) {
    const buf = await customBuffer(userId, beep.v);
    if (buf) return playBuffer(buf);
  }
  return playPreset(beep?.tipo === 'preset' ? beep.preset : 'classico');
}

/** Decodifica qualquer áudio que o navegador entenda (mp3, m4a, ogg, wav, webm…). */
export async function decodeAudio(bytes: ArrayBuffer): Promise<AudioBuffer> {
  const c = audioCtx();
  if (!c) throw new Error('Este navegador não toca áudio');
  try { return await c.decodeAudioData(bytes.slice(0)); } catch { throw new Error('Não consegui ler esse áudio. Tente um arquivo .mp3, .wav, .m4a ou .ogg.'); }
}

/** Recorta [start, start+dur] em mono, 22 kHz, 16 bits, com fade curto e volume normalizado → WAV. */
export function encodeWavClip(src: AudioBuffer, start: number, dur: number, rate = 22050): { wav: Uint8Array; ms: number } {
  const s0 = Math.max(0, Math.floor(start * src.sampleRate));
  const s1 = Math.min(src.length, Math.floor((start + dur) * src.sampleRate));
  const n = Math.max(1, s1 - s0);
  const mono = new Float32Array(n);
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const d = src.getChannelData(ch);
    for (let i = 0; i < n; i++) mono[i] += d[s0 + i] / src.numberOfChannels;
  }
  const outLen = Math.max(1, Math.round((n * rate) / src.sampleRate));
  const out = new Float32Array(outLen);
  const k = src.sampleRate / rate;
  let peak = 0;
  for (let i = 0; i < outLen; i++) {
    const x = i * k, i0 = Math.floor(x), f = x - i0;
    const v = (mono[i0] ?? 0) * (1 - f) + (mono[i0 + 1] ?? mono[i0] ?? 0) * f;
    out[i] = v; peak = Math.max(peak, Math.abs(v));
  }
  const norm = peak > 0.01 ? Math.min(4, 0.9 / peak) : 1;
  const fade = Math.min(outLen / 4, Math.round(rate * 0.008));
  const buf = new ArrayBuffer(44 + outLen * 2);
  const dv = new DataView(buf);
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) dv.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + outLen * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, outLen * 2, true);
  for (let i = 0; i < outLen; i++) {
    let v = out[i] * norm;
    if (i < fade) v *= i / fade; else if (i > outLen - fade) v *= (outLen - i) / fade;
    dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true);
  }
  return { wav: new Uint8Array(buf), ms: Math.round((outLen / rate) * 1000) };
}

/** Pequena forma de onda para mostrar o trecho escolhido. */
export function waveform(buf: AudioBuffer, bars = 80): number[] {
  const d = buf.getChannelData(0);
  const step = Math.max(1, Math.floor(d.length / bars));
  const out: number[] = [];
  for (let b = 0; b < bars; b++) {
    let m = 0;
    for (let i = b * step; i < Math.min(d.length, (b + 1) * step); i += 4) m = Math.max(m, Math.abs(d[i]));
    out.push(m);
  }
  const peak = Math.max(0.01, ...out);
  return out.map((x) => x / peak);
}
