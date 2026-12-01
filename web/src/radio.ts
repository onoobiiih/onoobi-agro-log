// Rádio PX global: continua tocando em qualquer tela (GPS, painel…) enquanto estiver ligado.
import { useEffect, useState } from 'react';
import { store, wsSend } from './lib';
import { playRadioClip, speakAsync, squelch } from './voice';
import { playBeep } from './beep';

type Listener = () => void;
const state = {
  on: store.get('onoobi.radio.on') === '1',
  ch: Number(store.get('onoobi.radio.ch') ?? 1) || 1,
  receiving: null as null | { who: string; ch: number },
  log: [] as { id: number | string; who: string; ch: number; at: number; mime: string; b64: string; mine?: boolean; beep?: any; user_id?: string }[],
  transmitting: false,
};
const subs = new Set<Listener>();
let myId: string | null = null;
const emit = () => subs.forEach((f) => f());
const queue: any[] = [];
let playing = false;

function tune() { wsSend({ op: 'radio', ch: state.on ? state.ch : null }); }
async function pump() {
  if (playing) return;
  const m = queue.shift();
  if (!m) return;
  playing = true;
  state.receiving = { who: m.who, ch: m.channel };
  emit();
  try {
    if (m.tts) {
      dispatchEvent(new CustomEvent('onoobi:voice', { detail: { text: `📻 ${m.who}: ${m.tts}`, kind: 'info' } }));
      squelch(); await speakAsync(m.tts);
    } else await playRadioClip(m.audio_b64, m.mime);
    await playBeep(m.beep, m.user_id); // bipe de quem falou
  } finally {
    playing = false; state.receiving = null; emit(); pump();
  }
}
if (typeof window !== 'undefined') {
  addEventListener('onoobi:ws-open', tune);
  addEventListener('onoobi:msg', (e) => {
    const m = (e as CustomEvent).detail;
    if (m?.type !== 'radio' || !state.on || m.channel !== state.ch) return;
    state.log = [{ id: m.id, who: m.who, ch: m.channel, at: Date.now(), mime: m.mime, b64: m.audio_b64, mine: m.mine, beep: m.beep, user_id: m.user_id }, ...state.log].slice(0, 30);
    const mine = m.user_id && m.user_id === myId;
    state.log[0].mine = !!mine;
    if (!mine) { queue.push(m); pump(); }
    emit();
  });
}

export const radio = {
  get: () => state,
  setOn(on: boolean) { state.on = on; store.set('onoobi.radio.on', on ? '1' : '0'); tune(); emit(); },
  setCh(ch: number) { state.ch = ((ch - 1 + 40) % 40) + 1; store.set('onoobi.radio.ch', String(state.ch)); tune(); emit(); },
  replay(id: number | string) { const m = state.log.find((x) => x.id === id); if (m) { queue.push({ ...m, audio_b64: m.b64, channel: m.ch }); pump(); } },
  replayClip(b64: string, mime: string, who: string, tts?: string | null, beep?: any, userId?: string) { queue.push({ who, channel: state.ch, mime, audio_b64: b64, tts: tts ?? null, beep, user_id: userId }); pump(); },
  setTransmitting(on: boolean) { state.transmitting = on; emit(); },
  retune: tune,
  setUser(id: string | null) { myId = id; },
};
export function useRadio() {
  const [, set] = useState(0);
  useEffect(() => { const f = () => set((n) => n + 1); subs.add(f); return () => { subs.delete(f); }; }, []);
  return state;
}
