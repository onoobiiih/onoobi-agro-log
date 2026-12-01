// Voz do app (síntese de fala do próprio aparelho, pt-BR), legendas na tela e efeitos sonoros.
// Navegadores de celular só liberam áudio depois de um toque do usuário: unlockAudio() é chamado no
// primeiro toque em qualquer lugar do app.
import { store } from './lib';

let enabled = store.get('onoobi.voz') !== '0';
let ctx: AudioContext | null = null;
const listeners = new Set<() => void>();

export const voice = {
  get enabled() { return enabled; },
  set(on: boolean) { enabled = on; store.set('onoobi.voz', on ? '1' : '0'); listeners.forEach((f) => f()); if (!on) try { speechSynthesis.cancel(); } catch { /* */ } },
  subscribe(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
};

export function audioCtx(): AudioContext | null {
  try {
    if (!ctx) ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  } catch { return null; }
}

let unlocked = false;
export function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  audioCtx();
  try { const u = new SpeechSynthesisUtterance(''); u.volume = 0; speechSynthesis.speak(u); } catch { /* sem suporte */ }
}
if (typeof document !== 'undefined') {
  const once = () => { unlockAudio(); document.removeEventListener('pointerdown', once); document.removeEventListener('keydown', once); };
  document.addEventListener('pointerdown', once);
  document.addEventListener('keydown', once);
}

function ptVoice(): SpeechSynthesisVoice | null {
  try {
    const vs = speechSynthesis.getVoices();
    return vs.find((v) => /pt[-_]br/i.test(v.lang)) ?? vs.find((v) => /^pt/i.test(v.lang)) ?? null;
  } catch { return null; }
}

/** Fala o texto (e mostra a legenda). `key` evita repetir o mesmo aviso. */
const spoken = new Set<string>();
export function speak(text: string, opts: { key?: string; interrupt?: boolean; kind?: 'info' | 'alerta' | 'ok' } = {}) {
  if (opts.key) { if (spoken.has(opts.key)) return; spoken.add(opts.key); }
  dispatchEvent(new CustomEvent('onoobi:voice', { detail: { text, kind: opts.kind ?? 'info' } }));
  if (!enabled) return;
  chime(opts.kind ?? 'info');
  if (!voice.supported) return;
  try {
    if (opts.interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR';
    const v = ptVoice();
    if (v) u.voice = v;
    u.rate = 1.02;
    setTimeout(() => speechSynthesis.speak(u), 220);
  } catch { /* sem síntese de voz */ }
}
/** Fala e resolve quando termina (usado pelo rádio para vozes sintetizadas de exemplo). */
export function speakAsync(text: string): Promise<void> {
  return new Promise((res) => {
    if (!enabled || !voice.supported) { setTimeout(res, 1500); return; }
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-BR'; const v = ptVoice(); if (v) u.voice = v; u.rate = 1.05; u.pitch = 0.9;
      u.onend = () => res(); u.onerror = () => res();
      speechSynthesis.speak(u);
      setTimeout(res, 4000 + text.length * 90);
    } catch { res(); }
  });
}
export const alreadySpoken = (key: string) => spoken.has(key);
export const markSpoken = (key: string) => spoken.add(key);

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.08) {
  const c = audioCtx();
  if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start); o.stop(c.currentTime + start + dur + 0.02);
}
export function chime(kind: 'info' | 'alerta' | 'ok' = 'info') {
  if (!enabled) return;
  if (kind === 'alerta') { tone(660, 0, 0.18, 'square', 0.05); tone(660, 0.24, 0.18, 'square', 0.05); }
  else if (kind === 'ok') { tone(784, 0, 0.12); tone(1046, 0.12, 0.2); }
  else { tone(880, 0, 0.12); tone(1175, 0.11, 0.16); }
}

// ---------------------------------------------------------------------------
// Rádio PX: chiado de abertura, voz filtrada (faixa de rádio) e "roger beep"
// ---------------------------------------------------------------------------
function noise(c: AudioContext, start: number, dur: number, gain = 0.05) {
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
  f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.7;
  s.buffer = buf; g.gain.value = gain;
  s.connect(f).connect(g).connect(c.destination);
  s.start(c.currentTime + start);
}
export function squelch() { const c = audioCtx(); if (c) noise(c, 0, 0.18, 0.06 * radioVolume.get() * 1.4); }
export function rogerBeep() { playPreset('classico'); }

// Volume do rádio (botão VOLUME do rádio PX), de 0 a 1
let rvol = Math.min(1, Math.max(0, Number(store.get('onoobi.radio.vol') ?? 0.7)));
export const radioVolume = { get: () => rvol, set(v: number) { rvol = Math.min(1, Math.max(0, v)); store.set('onoobi.radio.vol', String(rvol)); } };

function sweep(f0: number, f1: number, start: number, dur: number, type: OscillatorType = 'square', gain = 0.03) {
  const c = audioCtx();
  if (!c) return;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, c.currentTime + start);
  o.frequency.exponentialRampToValueAtTime(f1, c.currentTime + start + dur);
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.008);
  g.gain.setValueAtTime(gain, c.currentTime + start + dur - 0.02);
  g.gain.linearRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start); o.stop(c.currentTime + start + dur + 0.02);
}

// Bipes prontos do rádio PX (roger beep). Cada um devolve a duração em segundos.
export const BEEP_PRESETS: Record<string, { name: string; play: (g: number) => number }> = {
  classico: { name: 'Clássico', play: (g) => { tone(1250, 0, 0.09, 'square', g); tone(1650, 0.09, 0.09, 'square', g); return 0.2; } },
  duplo: { name: 'Duplo', play: (g) => { tone(1000, 0, 0.08, 'square', g); tone(1000, 0.14, 0.08, 'square', g); return 0.24; } },
  subida: { name: 'Subida', play: (g) => { sweep(600, 1900, 0, 0.26, 'square', g); return 0.28; } },
  descida: { name: 'Descida', play: (g) => { sweep(1900, 600, 0, 0.26, 'square', g); return 0.28; } },
  grave: { name: 'Grave', play: (g) => { tone(520, 0, 0.12, 'square', g * 1.2); tone(390, 0.12, 0.16, 'square', g * 1.2); return 0.3; } },
  trinado: { name: 'Trinado', play: (g) => { for (let i = 0; i < 6; i++) tone(i % 2 ? 1800 : 1400, i * 0.045, 0.045, 'square', g); return 0.28; } },
  morse_k: { name: 'Morse "K"', play: (g) => { tone(900, 0, 0.18, 'sine', g * 2); tone(900, 0.24, 0.06, 'sine', g * 2); tone(900, 0.36, 0.18, 'sine', g * 2); return 0.56; } },
  chirp: { name: 'Chirp', play: (g) => { sweep(2400, 3300, 0, 0.06, 'sine', g * 2); sweep(2400, 3300, 0.09, 0.06, 'sine', g * 2); return 0.16; } },
  sem: { name: 'Sem bipe', play: () => 0 },
};
export function playPreset(code: string): Promise<void> {
  const p = BEEP_PRESETS[code] ?? BEEP_PRESETS.classico;
  const secs = p.play(0.03 * Math.max(0.15, radioVolume.get()) * 1.4);
  return new Promise((r) => setTimeout(r, secs * 1000 + 40));
}

/** Toca um áudio já decodificado (bipe personalizado), no volume do rádio. */
export function playBuffer(buf: AudioBuffer, gain = 0.9): Promise<void> {
  const c = audioCtx();
  if (!c) return Promise.resolve();
  const src = c.createBufferSource(), g = c.createGain();
  g.gain.value = gain * radioVolume.get();
  src.buffer = buf;
  src.connect(g).connect(c.destination);
  return new Promise((res) => { src.onended = () => res(); src.start(); setTimeout(res, buf.duration * 1000 + 500); });
}
export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToB64(buf: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
/** Toca uma transmissão com efeito de rádio. Resolve quando termina. */
export async function playRadioClip(b64: string, mime: string): Promise<void> {
  const c = audioCtx();
  if (!c) return;
  squelch();
  try {
    const buf = await c.decodeAudioData(b64ToBuf(b64));
    const src = c.createBufferSource();
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 320;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000;
    const sh = c.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = (i / 128) - 1; curve[i] = Math.tanh(2.2 * x); }
    sh.curve = curve;
    const g = c.createGain(); g.gain.value = 0.9 * radioVolume.get() / 0.7;
    src.buffer = buf;
    src.connect(hp).connect(lp).connect(sh).connect(g).connect(c.destination);
    await new Promise<void>((res) => { src.onended = () => res(); src.start(c.currentTime + 0.2); });
  } catch {
    // formato não suportado pelo decodificador: tenta o elemento <audio>
    await new Promise<void>((res) => {
      const a = new Audio(`data:${mime.split(';')[0]};base64,${b64}`);
      a.volume = radioVolume.get();
      a.onended = () => res(); a.onerror = () => res();
      a.play().catch(() => res());
    });
  }
}

/** Gravador do "aperte para falar". */
export class PttRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private t0 = 0;
  private stream: MediaStream | null = null;
  static supported() { return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia; }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '';
    this.rec = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 24000 } : undefined);
    this.chunks = [];
    this.rec.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
    this.rec.start(250);
    this.t0 = performance.now();
    squelch();
  }
  async stop(): Promise<{ b64: string; mime: string; ms: number } | null> {
    if (!this.rec) return null;
    const rec = this.rec;
    const done = new Promise<void>((r) => { rec.onstop = () => r(); });
    rec.stop();
    await done;
    this.stream?.getTracks().forEach((t) => t.stop());
    const ms = performance.now() - this.t0;
    const blob = new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' });
    this.rec = null;
    if (ms < 300 || !blob.size) return null;
    const buf = new Uint8Array(await blob.arrayBuffer());
    return { b64: bytesToB64(buf), mime: (rec.mimeType || 'audio/webm').toLowerCase(), ms: Math.round(ms) };
  }
  cancel() { try { this.rec?.stop(); } catch { /* */ } this.stream?.getTracks().forEach((t) => t.stop()); this.rec = null; }
}
