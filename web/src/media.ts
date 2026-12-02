// Envio de arquivos da biblioteca (imagem, GIF, vídeo, áudio, PDF): compressão de fotos, leitura de duração/tamanho,
// envio em pedaços de 1 MB com novas tentativas (internet de celular) e gravação de voz pelo microfone.
import { api, API_BASE, getToken } from './lib';

export type MediaKind = 'imagem' | 'video' | 'audio' | 'pdf';
export const MB = 1024 * 1024;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const EXT_MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', pdf: 'application/pdf',
};
export function mimeOf(f: { name?: string; type?: string }, kind?: MediaKind): string {
  const t = (f.type ?? '').toLowerCase().split(';')[0];
  if (t && t !== 'application/octet-stream') return t === 'audio/x-m4a' ? 'audio/mp4' : t;
  const e = (f.name ?? '').toLowerCase().split('.').pop() ?? '';
  return EXT_MIME[e] ?? (kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : kind === 'pdf' ? 'application/pdf' : 'image/jpeg');
}
export function kindOf(f: { name?: string; type?: string }): MediaKind | null {
  const m = mimeOf(f);
  if (m.startsWith('image/')) return m === 'image/svg+xml' ? null : 'imagem';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m === 'application/pdf') return 'pdf';
  return null;
}
export const mediaSrc = (u: string | null | undefined) => (!u ? '' : u.startsWith('/') ? API_BASE + u : u);

/** Fotos grandes ficam com até 1920 px (JPEG ou WEBP com transparência). GIF vai como está para não perder a animação. */
export async function compressImage(f: Blob & { name?: string }): Promise<Blob> {
  if (f.type === 'image/gif') return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const type = f.type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, type, 0.86));
    return out && out.size < f.size && out.type === type ? out : f;
  } catch { return f; }
}

/** Duração e tamanho (vídeo/áudio/imagem), lidos no próprio aparelho antes do envio. */
export async function readMeta(f: Blob, kind: MediaKind): Promise<{ duration_s?: number; width?: number; height?: number }> {
  if (kind === 'imagem') {
    try { const b = await createImageBitmap(f); return { width: b.width, height: b.height }; } catch { return {}; }
  }
  if (kind !== 'video' && kind !== 'audio') return {};
  const url = URL.createObjectURL(f);
  try {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio') as HTMLVideoElement;
    el.preload = 'metadata';
    el.muted = true;
    el.src = url;
    await new Promise<void>((ok) => { el.onloadedmetadata = () => ok(); el.onerror = () => ok(); setTimeout(ok, 8000); });
    let d = el.duration;
    if (d === Infinity) { // gravações WEBM: o navegador só descobre a duração indo até o fim
      el.currentTime = 1e9;
      await new Promise<void>((ok) => { el.ondurationchange = () => ok(); setTimeout(ok, 3000); });
      d = el.duration;
    }
    return { duration_s: Number.isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : undefined, width: (el as HTMLVideoElement).videoWidth || undefined, height: (el as HTMLVideoElement).videoHeight || undefined };
  } finally { URL.revokeObjectURL(url); }
}

export interface UploadOpts { kind: MediaKind; name: string; categoria?: string; tags?: string[]; onProgress?: (p: number) => void; meta?: { duration_s?: number; width?: number; height?: number } }

/** Envia o arquivo em pedaços de 1 MB (cada pedaço tenta de novo se a internet cair). Devolve o id na biblioteca. */
export async function uploadMedia(file: Blob, o: UploadOpts): Promise<string> {
  const mime = mimeOf({ name: o.name, type: file.type }, o.kind);
  const meta = o.meta ?? (await readMeta(file, o.kind).catch(() => ({})));
  const init = await api<any>('/api/admin/media', { body: { kind: o.kind, mime, size: file.size, name: o.name.replace(/\.[a-z0-9]{2,5}$/i, ''), categoria: o.categoria, tags: o.tags, ...meta } });
  for (let i = 0; i < init.chunks; i++) {
    const part = file.slice(i * init.chunk_size, Math.min(file.size, (i + 1) * init.chunk_size));
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(`${API_BASE}/api/admin/media/${init.id}/chunks/${i}`, { method: 'PUT', body: part,
          headers: { authorization: `Bearer ${getToken()}`, 'content-type': 'application/octet-stream' } });
      } catch { res = null; }
      if (res?.ok) break;
      const j = res ? await res.json().catch(() => null) : null;
      const msg = j?.erro?.mensagem ?? (res ? `Falha no envio (${res.status})` : 'Sem conexão com o servidor');
      if ((res && res.status < 500 && res.status !== 429) || attempt >= 4) throw new Error(msg);
      await sleep(1000 * (attempt + 1));
    }
    o.onProgress?.((i + 1) / init.chunks);
  }
  await api(`/api/admin/media/${init.id}/finish`, { body: {} });
  return init.id;
}

// ------------------------------------------------------------------------------------------------ gravação de voz
/** Formato que o navegador grava (Chrome/Android: WEBM/Opus; iPhone: MP4/AAC). */
export function recorderMime(): string {
  const MR = (window as any).MediaRecorder;
  if (!MR) return '';
  for (const t of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm']) if (MR.isTypeSupported?.(t)) return t;
  return '';
}
export const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!(window as any).MediaRecorder;

/** Legendas automáticas pelo reconhecimento de fala do próprio navegador, quando existe (Chrome/Android). */
export function speechRecognizer(): any | null {
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
  if (!SR) return null;
  const r = new SR();
  r.lang = 'pt-BR';
  r.continuous = true;
  r.interimResults = false;
  return r;
}

/** Converte um trecho do áudio (corte + volume) em WAV no próprio aparelho — usado quando o servidor não tem ffmpeg. */
export async function trimToWav(blob: Blob, ini: number, fim: number | null, gainDb: number): Promise<Blob> {
  const ctx = new (window.AudioContext ?? (window as any).webkitAudioContext)();
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const sr = buf.sampleRate, from = Math.floor(ini * sr), to = Math.min(buf.length, fim ? Math.floor(fim * sr) : buf.length);
  const n = Math.max(1, to - from), g = Math.pow(10, gainDb / 20);
  const mono = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[from + i] / buf.numberOfChannels; }
  const fade = Math.min(n / 4, sr * 0.25);
  for (let i = 0; i < n; i++) { const f = Math.min(1, i / fade, (n - 1 - i) / fade); mono[i] = Math.max(-1, Math.min(1, mono[i] * g * f)); }
  ctx.close?.();
  const out = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) out.setInt16(44 + i * 2, mono[i] < 0 ? mono[i] * 0x8000 : mono[i] * 0x7fff, true);
  return new Blob([out.buffer], { type: 'audio/wav' });
}

/** Forma de onda (picos) para desenhar o corte do áudio. */
export async function waveform(blob: Blob, bars = 120): Promise<{ peaks: number[]; duration: number }> {
  const ctx = new (window.AudioContext ?? (window as any).webkitAudioContext)();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const d = buf.getChannelData(0), step = Math.max(1, Math.floor(d.length / bars));
    const peaks: number[] = [];
    for (let i = 0; i < bars; i++) { let m = 0; for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j++) m = Math.max(m, Math.abs(d[j])); peaks.push(m); }
    const top = Math.max(0.01, ...peaks);
    return { peaks: peaks.map((p) => p / top), duration: buf.duration };
  } finally { ctx.close?.(); }
}
