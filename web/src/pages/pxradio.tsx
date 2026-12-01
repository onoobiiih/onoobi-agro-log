// Rádio PX com cara de rádio de verdade: painel com visor, botões de VOLUME e CANAL, POWER, LEDs de
// transmissão/recepção e o microfone de mão com o botão PTT (aperte e segure para falar).
import { useEffect, useRef, useState } from 'react';
import { PiPlay, PiRadio, PiUploadSimple, PiLink, PiCheck } from 'react-icons/pi';
import { api, fmt, useAction, useApi, useApp } from '../lib';
import { radio, useRadio } from '../radio';
import { Alert, Card } from '../ui';
import { BEEP_PRESETS, PttRecorder, bytesToB64, b64ToBytes, radioVolume, playPreset, squelch, unlockAudio } from '../voice';
import { decodeAudio, encodeWavClip, forgetBeep, playBeep, waveform } from '../beep';
import { playBuffer } from '../voice';

/** Botão giratório: toque do lado esquerdo diminui, do lado direito aumenta; também gira arrastando. */
function Knob({ label, value, min, max, onChange, display }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; display?: string }) {
  const st = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const angle = ((value - min) / Math.max(1, max - min)) * 270 - 135;
  const clamp = (v: number) => Math.max(min, Math.min(max, v));
  return (
    <div className="px-knob-wrap">
      <button type="button" className="px-knob" aria-label={`${label}: ${display ?? value}. Toque à esquerda para diminuir e à direita para aumentar`}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); st.current = { x: e.clientX, v: value, moved: false }; }}
        onPointerMove={(e) => {
          const s = st.current; if (!s) return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) > 8) { s.moved = true; const nv = clamp(s.v + Math.round(dx / 16)); if (nv !== value) onChange(nv); }
        }}
        onPointerUp={(e) => {
          const s = st.current; st.current = null;
          if (!s || s.moved) return;
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onChange(clamp(value + (e.clientX < r.left + r.width / 2 ? -1 : 1)));
        }}
        onPointerCancel={() => { st.current = null; }}
        onWheel={(e) => onChange(clamp(value + (e.deltaY > 0 ? -1 : 1)))}
        onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(clamp(value - 1)); } if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(clamp(value + 1)); } }}>
        <span className="px-knob-cap" style={{ transform: `rotate(${angle}deg)` }}><i /></span>
        <span className="px-knob-minus" aria-hidden>−</span><span className="px-knob-plus" aria-hidden>+</span>
      </button>
      <span className="px-knob-label">{label}</span>
    </div>
  );
}

export function PxRadio() {
  const { me } = useApp();
  const r = useRadio();
  const { data, reload } = useApi<any>('/api/radio', []);
  const { run, busy } = useAction();
  const [rec, setRec] = useState<PttRecorder | null>(null);
  const [talkMs, setTalkMs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [cs, setCs] = useState('');
  const [vol, setVol] = useState(Math.round(radioVolume.get() * 10));
  const t0 = useRef(0);
  const { data: recent, reload: reloadRecent } = useApi<any[]>(`/api/radio/${r.ch}/recent`, [r.ch], ['radio']);
  const { data: myBeep, reload: reloadBeep } = useApi<any>('/api/me/radio/beep', []);
  useEffect(() => { if (data) setCs(data.callsign ?? ''); }, [data?.callsign]);
  useEffect(() => { const t = setTimeout(reload, 400); return () => clearTimeout(t); }, [r.on, r.ch]);
  useEffect(() => { if (!rec) return; const i = setInterval(() => setTalkMs(performance.now() - t0.current), 100); return () => clearInterval(i); }, [rec]);
  const maxS = data?.max_s ?? 20;
  useEffect(() => { if (rec && talkMs > maxS * 1000) stop(); }, [talkMs]);

  const start = async () => {
    setErr(null);
    unlockAudio();
    if (!r.on) radio.setOn(true);
    if (data?.ativo === false) return;
    if (!PttRecorder.supported()) { setErr('Este navegador não permite gravar áudio.'); return; }
    const p = new PttRecorder();
    try { await p.start(); t0.current = performance.now(); setTalkMs(0); setRec(p); radio.setTransmitting(true); navigator.vibrate?.(30); }
    catch { setErr('Microfone indisponível: permita o acesso ao microfone para transmitir.'); }
  };
  const stop = async () => {
    const p = rec; setRec(null); radio.setTransmitting(false);
    if (!p) return;
    const clip = await p.stop();
    playBeep(myBeep?.beep, me?.id); // você também ouve o seu bipe ao soltar
    if (!clip) return;
    const res = await run(() => api<any>(`/api/radio/${r.ch}/transmit`, { body: { mime: clip.mime, duration_ms: clip.ms, audio_b64: clip.b64 } }));
    if (res) { reloadRecent(); reload(); }
  };
  const setChannel = (ch: number) => { radio.setCh(ch); squelch(); };
  const label = data?.channels?.[r.ch - 1]?.label;
  const listeners = data?.channels?.[r.ch - 1]?.listeners ?? 0;
  const tx = !!rec, rx = !!r.receiving;
  const bars = !r.on ? 0 : tx ? 10 : rx ? 8 : Math.min(10, 1 + listeners);
  const status = !r.on ? 'DESLIGADO' : tx ? `TRANSMITINDO ${(talkMs / 1000).toFixed(1)}s / ${maxS}s` : rx ? `RX ${r.receiving!.who}` : `${label ?? 'CANAL LIVRE'} · ${listeners} NA ESCUTA`;

  return (
    <div className="stack" style={{ gap: 14 }}>
      {data && !data.ativo && <Alert kind="warn">O rádio está desativado pela administração.</Alert>}
      <div className="px-wrap">
        <div className={`px-radio ${r.on ? 'is-on' : ''}`}>
          <div className="px-top"><span className="px-brand">ONOOBI <b>PX-40</b></span><span className="px-model">AM · 40 CANAIS · 4W</span></div>
          <div className="px-main">
            <div className={`px-lcd ${r.on ? 'on' : ''}`} aria-live="polite">
              <div className="px-lcd-row">
                <span className="px-flags"><span className={tx ? 'lit' : ''}>TX</span><span className={rx ? 'lit' : ''}>RX</span><span className={r.on ? 'lit' : ''}>AM</span></span>
                <span className="px-ch"><small>CH</small>{r.on ? String(r.ch).padStart(2, '0') : '--'}</span>
              </div>
              <div className="px-smeter" aria-hidden>{Array.from({ length: 10 }, (_, i) => <i key={i} className={i < bars ? (tx || rx ? 'on anim' : 'on') : ''} style={{ animationDelay: `${i * 60}ms` }} />)}<span>S</span></div>
              <div className="px-lcd-text">{status}</div>
            </div>
            <div className="px-knobs">
              <Knob label="VOLUME" value={vol} min={0} max={10} onChange={(v) => { setVol(v); radioVolume.set(v / 10); playPreset('chirp'); }} display={`${vol} de 10`} />
              <Knob label="CANAL" value={r.ch} min={1} max={40} onChange={setChannel} display={`canal ${r.ch}`} />
            </div>
          </div>
          <div className="px-bottom">
            <button type="button" className={`px-btn pwr ${r.on ? 'active' : ''}`} onClick={() => { unlockAudio(); radio.setOn(!r.on); if (!r.on) squelch(); }} aria-pressed={r.on}>POWER</button>
            <button type="button" className="px-btn" onClick={() => setChannel(r.ch - 1)} aria-label="Canal anterior">CH ▼</button>
            <button type="button" className="px-btn" onClick={() => setChannel(r.ch + 1)} aria-label="Próximo canal">CH ▲</button>
            <button type="button" className="px-btn" onClick={() => setChannel(9)}>CH 9</button>
            <button type="button" className="px-btn" onClick={() => setChannel(19)}>CH 19</button>
            <span className="px-leds"><span className={`px-led tx ${tx ? 'lit' : ''}`} title="Transmitindo" /><span className={`px-led rx ${rx ? 'lit' : ''}`} title="Recebendo" /></span>
            <span className="px-grille" aria-hidden />
          </div>
        </div>
        <svg className="px-cord" viewBox="0 0 60 70" aria-hidden><path d="M30 0 C 6 6, 54 12, 30 18 C 6 24, 54 30, 30 36 C 6 42, 54 48, 30 54 C 14 58, 30 64, 30 70" /></svg>
        <button type="button" className={`px-mic ${tx ? 'talking' : ''}`} disabled={busy || data?.ativo === false}
          onPointerDown={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); start(); }}
          onPointerUp={() => stop()} onPointerCancel={() => stop()} onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !rec) { e.preventDefault(); start(); } }}
          onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); } }}
          aria-label={tx ? 'Solte para enviar' : 'Aperte e segure para falar'}>
          <span className="px-mic-ptt" aria-hidden>PTT</span>
          <span className="px-mic-grille" aria-hidden />
          <span className="px-mic-brand" aria-hidden>ONOOBI</span>
          <span className="px-mic-label">{tx ? 'SOLTE PARA ENVIAR' : 'APERTE E SEGURE PARA FALAR'}</span>
        </button>
      </div>
      {err && <Alert kind="error">{err}</Alert>}
      <div className="tiny muted" style={{ textAlign: 'center' }}>Até {maxS} s por transmissão. Quem estiver no mesmo canal ouve na hora, em qualquer servidor do jogo. O rádio continua ligado nas outras telas.</div>

      <BeepSettings data={myBeep} reload={() => { reloadBeep(); if (me) forgetBeep(me.id); }} />

      <Card title={`Últimas no CH ${r.ch}`} actions={<span className="tiny muted">guardadas por até 24 h</span>}>
        {!recent?.length ? <div className="small muted">Nenhuma transmissão recente neste canal.</div> : recent.map((x) => (
          <div key={x.id} className="list-item"><PiRadio /><div style={{ flex: 1 }}><b>{x.who}</b><div className="tiny muted">{fmt.rel(x.created_at)} · {(x.duration_ms / 1000).toFixed(1)} s</div></div>
            <button className="btn ghost sm" onClick={async () => { const c = await run(() => api<any>(`/api/radio/clip/${x.id}`)); if (c) radio.replayClip(c.audio_b64, c.mime, x.who, c.tts, c.beep, c.user_id); }}>Ouvir</button></div>
        ))}
      </Card>
      <form className="row" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api('/api/me/radio', { method: 'PUT', body: { callsign: cs || null } }), 'Apelido de rádio salvo')) reload(); }}>
        <input className="input" value={cs} onChange={(e) => setCs(e.target.value)} placeholder="Seu apelido no rádio (ex.: Batista 163)" maxLength={24} aria-label="Apelido de rádio" />
        <button className="btn ghost">Salvar</button>
      </form>
    </div>
  );
}

/** "Meu bipe": prontos, arquivo do celular ou link da internet (o app corta e converte). */
function BeepSettings({ data, reload }: { data: any; reload: () => void }) {
  const { run, busy } = useAction();
  const [src, setSrc] = useState<{ buf: AudioBuffer; name: string; source: string | null } | null>(null);
  const [startS, setStartS] = useState(0);
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const maxS = data?.max_s ?? 3;
  const current = data?.beep;
  const dur = src ? Math.min(maxS, src.buf.duration) : 0;
  const wave = src ? waveform(src.buf, 90) : [];

  const load = async (bytes: ArrayBuffer, name: string, source: string | null) => {
    setErr(null);
    try { unlockAudio(); const buf = await decodeAudio(bytes); setSrc({ buf, name, source }); setStartS(0); }
    catch (e) { setErr((e as Error).message); }
  };
  const fromFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) { setErr('Arquivo grande demais (máximo 15 MB). Use um trecho menor.'); return; }
    await load(await f.arrayBuffer(), f.name, null);
  };
  const fromUrl = async () => {
    setErr(null); setLoading(true);
    try {
      const r = await api<any>(`/api/radio/beep-fetch?url=${encodeURIComponent(url.trim())}`);
      const bytes = b64ToBytes(r.audio_b64);
      await load(bytes.buffer as ArrayBuffer, url.trim().split('/').pop()?.split('?')[0] || 'áudio da internet', url.trim());
    } catch (e) { setErr((e as Error).message); } finally { setLoading(false); }
  };
  const clip = () => (src ? encodeWavClip(src.buf, startS, dur) : null);
  const preview = async () => { const c = clip(); if (!c) return; const b = await decodeAudio(c.wav.buffer as ArrayBuffer); await playBuffer(b); };
  const save = async () => {
    const c = clip(); if (!c) return;
    const ok = await run(() => api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo', audio_b64: bytesToB64(c.wav), duration_ms: c.ms, source: src?.source ?? src?.name ?? null } }), 'Bipe salvo! Todo mundo no canal vai ouvir quando você terminar de falar.');
    if (ok) { setSrc(null); reload(); }
  };
  const choosePreset = async (p: string) => {
    playPreset(p);
    if (await run(() => api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'preset', preset: p } }), `Bipe "${BEEP_PRESETS[p]?.name}" escolhido`)) reload();
  };

  return (
    <Card title="Meu bipe do rádio" actions={<span className="tiny muted">toca quando você solta o microfone</span>}>
      <div className="beep-grid">
        {Object.entries(BEEP_PRESETS).map(([k, p]) => {
          const sel = current?.tipo === 'preset' && current.preset === k;
          return <button key={k} type="button" className={`beep-chip ${sel ? 'sel' : ''}`} disabled={busy} onClick={() => choosePreset(k)} aria-pressed={sel}>
            {sel ? <PiCheck /> : <PiPlay />} {p.name}</button>;
        })}
        {data?.custom && <button type="button" className={`beep-chip ${current?.tipo === 'arquivo' ? 'sel' : ''}`} disabled={busy}
          onClick={async () => { if (await run(() => api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo' } }), 'Usando o seu bipe')) reload(); }}>
          {current?.tipo === 'arquivo' ? <PiCheck /> : <PiPlay />} Meu bipe ({(data.custom.duration_ms / 1000).toFixed(1)} s)</button>}
      </div>
      <div className="beep-sources">
        <div>
          <div className="small"><b>Do meu celular</b> — qualquer áudio (mp3, m4a, wav, ogg…)</div>
          <input ref={fileRef} type="file" accept="audio/*,video/mp4,.mp3,.m4a,.wav,.ogg,.aac,.opus,.webm" hidden onChange={(e) => { fromFile(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="btn ghost sm" onClick={() => fileRef.current?.click()}><PiUploadSimple /> Escolher arquivo</button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (url.trim()) fromUrl(); }}>
          <div className="small"><b>Da internet</b> — cole o link direto do áudio</div>
          <div className="row" style={{ flexWrap: 'nowrap' }}><input className="input" style={{ flex: 1, minWidth: 0 }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…/bipe.mp3" inputMode="url" aria-label="Link do áudio" />
            <button className="btn ghost sm" disabled={loading || url.trim().length < 10}><PiLink /> {loading ? 'Baixando…' : 'Baixar'}</button></div>
        </form>
      </div>
      {err && <Alert kind="error">{err}</Alert>}
      {src && (
        <div className="beep-editor">
          <div className="small"><b>{src.name}</b> · {src.buf.duration.toFixed(1)} s{src.buf.duration > maxS ? ` — o bipe usa ${maxS} s; arraste para escolher o trecho` : ''}</div>
          <div className="beep-wave" aria-hidden>
            {wave.map((h, i) => { const t = (i / wave.length) * src.buf.duration; const inSel = t >= startS && t <= startS + dur;
              return <i key={i} style={{ height: `${8 + h * 92}%` }} className={inSel ? 'in' : ''} />; })}
          </div>
          {src.buf.duration > maxS && (
            <input type="range" min={0} max={Math.max(0, src.buf.duration - dur)} step={0.05} value={startS} onChange={(e) => setStartS(Number(e.target.value))}
              aria-label="Início do trecho" style={{ width: '100%' }} />
          )}
          <div className="row">
            <button type="button" className="btn ghost sm" onClick={preview}><PiPlay /> Ouvir trecho ({dur.toFixed(1)} s)</button>
            <button type="button" className="btn sm" disabled={busy} onClick={save}><PiCheck /> Usar como meu bipe</button>
            <button type="button" className="btn ghost sm" onClick={() => setSrc(null)}>Cancelar</button>
          </div>
          <div className="tiny muted">Use só áudios que você pode usar. O app guarda um trecho curto e todo mundo no canal ouve.</div>
        </div>
      )}
    </Card>
  );
}
