// Central de Publicidade — biblioteca de mídia: enviar (celular ou computador), gravar voz, cortar/ajustar áudio,
// narrar vídeo, otimizar vídeo, páginas de PDF, pesquisa e filtros, e o seletor usado pelo editor de campanhas.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PiFilePdf, PiFilmStrip, PiImage, PiMicrophone, PiMusicNotes, PiPause, PiPlay, PiRecord, PiScissors, PiSpeakerHigh, PiStop, PiTrash, PiUploadSimple, PiWaveform } from 'react-icons/pi';
import { fmtDur } from '../../../shared/campaign';
import { api, fmt, useAction, useApi } from '../lib';
import { canRecord, compressImage, kindOf, MB, mediaSrc, recorderMime, speechRecognizer, trimToWav, uploadMedia, waveform, type MediaKind } from '../media';
import { Alert, Badge, Bar, Card, Empty, Field, Loading, Modal, Tabs } from '../ui';
import { askConfirm } from '../confirm';

export const CATEGORIAS: [string, string][] = [['geral', 'Geral'], ['banner', 'Banners'], ['logomarca', 'Logomarcas'], ['patrocinador', 'Patrocinadores'], ['campanha', 'Campanhas'],
  ['comunicado', 'Comunicados'], ['broadcast', 'Broadcast'], ['musica', 'Músicas autorizadas'], ['documento', 'Documentos']];
const KIND_ICON: Record<string, JSX.Element> = { imagem: <PiImage />, video: <PiFilmStrip />, audio: <PiWaveform />, pdf: <PiFilePdf /> };
const KIND_LABEL: Record<string, string> = { imagem: 'Imagem', video: 'Vídeo', audio: 'Áudio', pdf: 'PDF' };
const PROC: Record<string, [string, string]> = { pendente: ['na fila', 'gold'], processando: ['processando…', 'blue'], falhou: ['falhou', 'red'], indisponivel: ['sem processamento no servidor', 'earth'] };

export function MediaThumb({ f, size = 72 }: { f: any; size?: number }) {
  const st = { width: size, height: size };
  if (f.kind === 'imagem') return <img className="pl-thumb" style={st} src={mediaSrc(`/media/${f.id}`)} alt="" loading="lazy" />;
  if (f.kind === 'video' && f.poster_id) return <div className="pl-thumb vid" style={st}><img src={mediaSrc(`/media/${f.poster_id}`)} alt="" loading="lazy" /><PiPlay /></div>;
  if (f.kind === 'pdf' && f.capa_pdf_id) return <div className="pl-thumb pdf" style={st}><img src={mediaSrc(`/media/${f.capa_pdf_id}`)} alt="" loading="lazy" /><span>PDF</span></div>;
  return <div className="pl-thumb icon" style={st}>{KIND_ICON[f.kind]}</div>;
}

/** Envio de arquivos (vários de uma vez), com compressão de fotos e barra de progresso. */
export function Uploader({ accept, categoria, onDone, label = 'Enviar arquivos' }: { accept?: MediaKind[]; categoria?: string; onDone?: (ids: string[]) => void; label?: string }) {
  const inp = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ name: string; p: number; erro?: string }[]>([]);
  const acc = (accept ?? ['imagem', 'video', 'audio', 'pdf']).map((k) => ({ imagem: 'image/jpeg,image/png,image/webp,image/gif', video: 'video/*', audio: 'audio/*', pdf: 'application/pdf' }[k])).join(',');
  const send = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    setState(list.map((f) => ({ name: f.name, p: 0 })));
    const ids: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const kind = kindOf(f);
      const upd = (x: any) => setState((s) => s.map((it, j) => (j === i ? { ...it, ...x } : it)));
      if (!kind || (accept && !accept.includes(kind))) { upd({ erro: 'Tipo de arquivo não aceito aqui' }); continue; }
      try {
        const blob = kind === 'imagem' ? await compressImage(f) : f;
        const name = kind === 'imagem' && blob !== f ? f.name.replace(/\.[a-z0-9]+$/i, blob.type === 'image/webp' ? '.webp' : '.jpg') : f.name;
        ids.push(await uploadMedia(blob, { kind, name, categoria, onProgress: (p) => upd({ p }) }));
        upd({ p: 1 });
      } catch (e: any) { upd({ erro: e.message }); }
    }
    if (ids.length) onDone?.(ids);
    if (inp.current) inp.current.value = '';
    setTimeout(() => setState((s) => s.filter((x) => x.erro)), 2500);
  };
  return (
    <div className="stack" style={{ gap: 6 }}>
      <input ref={inp} type="file" accept={acc} multiple hidden onChange={(e) => send(e.target.files)} />
      <button className="btn" type="button" onClick={() => inp.current?.click()}><PiUploadSimple /> {label}</button>
      {state.map((s, i) => (
        <div key={i} className="small">{s.name} {s.erro ? <span style={{ color: 'var(--vermelho)' }}>— {s.erro}</span> : <Bar pct={s.p * 100} />}</div>
      ))}
    </div>
  );
}

/** Gravação de voz do administrador: grava, mostra legendas automáticas (quando o navegador oferece), escuta, regrava, corta e ajusta o volume. */
export function VoiceRecorder({ categoria = 'campanha', onSaved, hasFfmpeg }: { categoria?: string; onSaved: (r: { id: string; duration_s: number | null; captions: any[] }) => void; hasFfmpeg?: boolean }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [secs, setSecs] = useState(0);
  const [wave, setWave] = useState<{ peaks: number[]; duration: number } | null>(null);
  const [cut, setCut] = useState<[number, number]>([0, 0]);
  const [gain, setGain] = useState(0);
  const [caps, setCaps] = useState<{ ini: number; fim: number; texto: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const t0 = useRef(0);
  const sr = useRef<any>(null);
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : ''), [blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => { if (!rec) return; const t = setInterval(() => setSecs((Date.now() - t0.current) / 1000), 200); return () => clearInterval(t); }, [rec]);

  const start = async () => {
    setErr(''); setBlob(null); setWave(null); setCaps([]);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = recorderMime();
      const r = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 64000 } : undefined);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && parts.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const b = new Blob(parts, { type: (r.mimeType || mime || 'audio/webm').split(';')[0] });
        setBlob(b);
        const w = await waveform(b).catch(() => null);
        setWave(w);
        setCut([0, w?.duration ?? (Date.now() - t0.current) / 1000]);
      };
      // legendas automáticas: reconhecimento de fala do navegador, com o tempo de cada frase
      const rc = speechRecognizer();
      if (rc) {
        let last = 0;
        rc.onresult = (ev: any) => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            if (!ev.results[i].isFinal) continue;
            const now = (Date.now() - t0.current) / 1000;
            const texto = String(ev.results[i][0].transcript ?? '').trim();
            if (texto) setCaps((c) => [...c, { ini: Math.max(0, last), fim: now, texto: texto.slice(0, 200) }]);
            last = now;
          }
        };
        rc.onerror = () => {};
        try { rc.start(); sr.current = rc; } catch { sr.current = null; }
      }
      t0.current = Date.now();
      r.start(1000);
      setRec(r);
    } catch (e: any) {
      setErr(e?.name === 'NotAllowedError' ? 'O navegador não liberou o microfone. Permita o acesso ao microfone nas configurações do site.' : 'Não foi possível usar o microfone neste aparelho.');
    }
  };
  const stop = () => { rec?.stop(); setRec(null); try { sr.current?.stop(); } catch { /* ok */ } };
  const play = () => {
    const a = audio.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); return; }
    a.currentTime = cut[0];
    a.volume = Math.min(1, Math.pow(10, gain / 20));
    a.play().then(() => setPlaying(true)).catch(() => {});
  };
  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const on = () => { if (a.currentTime >= cut[1]) { a.pause(); setPlaying(false); } };
    a.addEventListener('timeupdate', on);
    return () => a.removeEventListener('timeupdate', on);
  }, [cut, url]);
  const save = async () => {
    if (!blob) return;
    setBusy(true); setErr('');
    try {
      const full = wave?.duration ?? secs;
      const trimmed = cut[0] > 0.05 || cut[1] < full - 0.05 || gain !== 0;
      const shifted = caps.map((c) => ({ ...c, ini: Math.max(0, c.ini - cut[0]), fim: Math.max(0.2, Math.min(cut[1], c.fim) - cut[0]) })).filter((c) => c.ini < cut[1] - cut[0]);
      let id: string;
      if (trimmed && !hasFfmpeg) {
        // sem ffmpeg no servidor: o próprio aparelho corta e ajusta (WAV)
        const wav = await trimToWav(blob, cut[0], cut[1], gain);
        id = await uploadMedia(wav, { kind: 'audio', name: `Gravação ${new Date().toLocaleString('pt-BR')}.wav`, categoria });
      } else {
        id = await uploadMedia(blob, { kind: 'audio', name: `Gravação ${new Date().toLocaleString('pt-BR')}`, categoria, meta: { duration_s: full } });
        if (trimmed) await api(`/api/admin/media/${id}/process`, { body: { job: 'audio', inicio_s: cut[0], fim_s: cut[1], ganho_db: gain } });
      }
      onSaved({ id, duration_s: cut[1] - cut[0], captions: shifted });
      setBlob(null); setWave(null); setCaps([]);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!canRecord()) return <Alert kind="warn">Este navegador não grava áudio. Use “Enviar arquivos” para importar um áudio gravado no celular.</Alert>;
  const dur = wave?.duration ?? secs;
  return (
    <div className="pl-rec">
      {!blob && (
        rec ? (
          <div className="row" style={{ gap: 10 }}>
            <span className="pl-recdot" /> <b>Gravando {fmtDur(secs)}</b>
            <button className="btn" onClick={stop}><PiStop /> Parar</button>
          </div>
        ) : <button className="btn" onClick={start}><PiMicrophone /> Gravar com o microfone</button>
      )}
      {rec && caps.length > 0 && <div className="small muted">“{caps[caps.length - 1].texto}”</div>}
      {blob && (
        <div className="stack" style={{ gap: 8 }}>
          <audio ref={audio} src={url} preload="auto" onEnded={() => setPlaying(false)} />
          {wave && (
            <svg className="pl-wave" viewBox={`0 0 ${wave.peaks.length} 40`} preserveAspectRatio="none" role="img" aria-label="Forma de onda">
              <rect x={(cut[0] / dur) * wave.peaks.length} y={0} width={((cut[1] - cut[0]) / dur) * wave.peaks.length} height={40} fill="var(--verde)" opacity=".12" />
              {wave.peaks.map((p, i) => <rect key={i} x={i + 0.15} y={20 - p * 18} width={0.7} height={Math.max(0.5, p * 36)} fill={(i / wave.peaks.length) * dur >= cut[0] && (i / wave.peaks.length) * dur <= cut[1] ? 'var(--verde)' : 'var(--muted)'} />)}
            </svg>
          )}
          <div className="form-grid">
            <Field label={`Início do corte: ${cut[0].toFixed(1)} s`}><input type="range" min={0} max={dur} step={0.1} value={cut[0]} onChange={(e) => setCut([Math.min(Number(e.target.value), cut[1] - 0.5), cut[1]])} /></Field>
            <Field label={`Fim do corte: ${cut[1].toFixed(1)} s`}><input type="range" min={0} max={dur} step={0.1} value={cut[1]} onChange={(e) => setCut([cut[0], Math.max(Number(e.target.value), cut[0] + 0.5)])} /></Field>
            <Field label={`Volume: ${gain > 0 ? '+' : ''}${gain} dB`}><input type="range" min={-12} max={12} step={1} value={gain} onChange={(e) => setGain(Number(e.target.value))} /></Field>
          </div>
          {caps.length > 0 && (
            <details><summary className="small">Legendas automáticas ({caps.length}) — toque para revisar</summary>
              {caps.map((c, i) => <input key={i} className="input sm" style={{ marginTop: 4 }} value={c.texto} onChange={(e) => setCaps(caps.map((x, j) => (j === i ? { ...x, texto: e.target.value } : x)))} />)}
            </details>
          )}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn ghost" onClick={play}>{playing ? <PiPause /> : <PiPlay />} Escutar</button>
            <button className="btn ghost" onClick={start}><PiRecord /> Regravar</button>
            <button className="btn" onClick={save} disabled={busy}><PiScissors /> {busy ? 'Salvando…' : 'Usar esta gravação'}</button>
          </div>
        </div>
      )}
      {err && <Alert kind="warn">{err}</Alert>}
      {!speechRecognizer() && <div className="tiny muted">Legendas automáticas: disponíveis quando o navegador reconhece fala (ex.: Chrome no Android). Você também pode escrever as legendas no editor.</div>}
    </div>
  );
}

/** Seletor da biblioteca (com envio e gravação). */
export function MediaPicker({ kinds, onPick, onClose, title = 'Escolher da biblioteca', categoria }: { kinds: MediaKind[]; onPick: (f: any) => void; onClose: () => void; title?: string; categoria?: string }) {
  const [kind, setKind] = useState<string>(kinds.length === 1 ? kinds[0] : '');
  const [q, setQ] = useState('');
  const { data, reload } = useApi<any>(`/api/admin/media?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(q ? { q } : {}) })}`, [kind, q], ['media_job']);
  const files = (data?.files ?? []).filter((f: any) => kinds.includes(f.kind));
  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="stack" style={{ gap: 10 }}>
        <div className="row wrap" style={{ gap: 8 }}>
          <Uploader accept={kinds} categoria={categoria} label="Enviar do aparelho" onDone={async (ids) => { await reload(); const f = (await api<any>(`/api/admin/media/${ids[0]}`)); onPick({ ...f, id: ids[0] }); }} />
          {kinds.includes('audio') && <VoiceRecorder categoria={categoria} hasFfmpeg={data?.ferramentas?.ffmpeg} onSaved={async (r) => { const f = await api<any>(`/api/admin/media/${r.id}`); onPick({ ...f, captions: r.captions }); }} />}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {kinds.length > 1 && <select className="input sm" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Todos</option>{kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>}
          <input className="input sm" placeholder="Pesquisar por nome ou etiqueta" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        </div>
        {!data ? <Loading /> : !files.length ? <Empty text="Nada na biblioteca ainda. Envie um arquivo." /> : (
          <div className="pl-grid">
            {files.map((f: any) => (
              <button key={f.id} className="pl-pick" onClick={() => onPick(f)}>
                <MediaThumb f={f} size={96} />
                <span className="tiny">{f.name ?? KIND_LABEL[f.kind]}</span>
                <span className="tiny muted">{KIND_LABEL[f.kind]}{f.duration_s ? ` · ${fmtDur(f.duration_s)}` : ''}{f.pages ? ` · ${f.pages} pág.` : ''}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Página da biblioteca de mídia. */
export function MediaLibrary() {
  const [kind, setKind] = useState('');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useApi<any>(`/api/admin/media?${new URLSearchParams({ ...(kind ? { kind } : {}), ...(cat ? { categoria: cat } : {}), ...(q ? { q } : {}) })}`, [kind, cat, q], ['media_job']);
  const [open, setOpen] = useState<any>(null);
  if (!data) return <Loading />;
  const t = data.ferramentas ?? {};
  return (
    <div className="stack" style={{ gap: 14 }}>
      <Card title="Enviar e gravar">
        <div className="row wrap" style={{ gap: 12, alignItems: 'flex-start' }}>
          <Uploader categoria={cat || undefined} onDone={() => reload()} label="Enviar fotos, GIFs, vídeos, áudios ou PDFs" />
          <VoiceRecorder categoria={cat || 'campanha'} hasFfmpeg={t.ffmpeg} onSaved={() => reload()} />
        </div>
        <div className="tiny muted" style={{ marginTop: 8 }}>
          Fotos grandes são reduzidas no aparelho antes do envio. Arquivos são conferidos pelo conteúdo (um programa com nome de imagem é recusado) e PDFs com código ativo não entram.
          {' '}Processamento no servidor: {t.ffmpeg ? 'vídeo e áudio ✓' : 'vídeo/áudio indisponível'} · {t.pdftoppm ? 'páginas de PDF ✓' : 'páginas de PDF indisponíveis'}.
          {' '}Usado: {fmt.n((data.total_bytes ?? 0) / MB, 1)} MB.
        </div>
      </Card>
      <div className="row wrap" style={{ gap: 8 }}>
        <Tabs tabs={[['', 'Todos'], ['imagem', 'Imagens'], ['video', 'Vídeos'], ['audio', 'Áudios'], ['pdf', 'PDFs']]} value={kind} onChange={setKind} />
        <select className="input sm" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{CATEGORIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <input className="input sm" placeholder="Pesquisar" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!data.files.length ? <Empty text="Nenhum arquivo neste filtro." /> : (
        <div className="pl-grid">
          {data.files.map((f: any) => (
            <button key={f.id} className="pl-pick" onClick={() => setOpen(f)}>
              <MediaThumb f={f} size={110} />
              <span className="tiny">{f.name ?? KIND_LABEL[f.kind]}</span>
              <span className="tiny muted">{fmt.n(f.size / MB, 1)} MB{f.duration_s ? ` · ${fmtDur(f.duration_s)}` : ''}{f.pages ? ` · ${f.pages} pág.` : ''} · {fmt.date(f.created_at)}</span>
              {PROC[f.processing] && <Badge tone={PROC[f.processing][1]}>{PROC[f.processing][0]}</Badge>}
              {f.anuncios > 0 && <span className="tiny muted">em {f.anuncios} publicação(ões)</span>}
            </button>
          ))}
        </div>
      )}
      {open && <MediaDetail id={open.id} tools={t} onClose={() => setOpen(null)} onChange={reload} />}
    </div>
  );
}

function MediaDetail({ id, tools, onClose, onChange }: { id: string; tools: any; onClose: () => void; onChange: () => void }) {
  const { data, reload } = useApi<any>(`/api/admin/media/${id}`, [id], ['media_job']);
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [tags, setTags] = useState('');
  const [cat, setCat] = useState('geral');
  const [mix, setMix] = useState<{ narr: any; modo: string; vv: number; atraso: number } | null>(null);
  const [pick, setPick] = useState(false);
  useEffect(() => { if (data) { setName(data.name ?? ''); setTags((data.tags ?? []).join(', ')); setCat(data.categoria); } }, [data?.id]);
  if (!data) return <Modal title="Arquivo" onClose={onClose}><Loading /></Modal>;
  const src = mediaSrc(`/media/${id}`);
  const job = (body: any, msg: string) => run(() => api(`/api/admin/media/${id}/process`, { body }), msg).then(() => { reload(); onChange(); });
  return (
    <Modal title={data.name ?? KIND_LABEL[data.kind]} onClose={onClose} wide>
      <div className="stack" style={{ gap: 12 }}>
        {data.kind === 'imagem' && <img src={src} alt="" style={{ maxWidth: '100%', maxHeight: '50vh', objectFit: 'contain', borderRadius: 8 }} />}
        {data.kind === 'video' && <video src={src} controls playsInline style={{ width: '100%', maxHeight: '50vh', borderRadius: 8, background: '#000' }} />}
        {data.kind === 'audio' && <audio src={src} controls style={{ width: '100%' }} />}
        {data.kind === 'pdf' && (
          <div className="pl-pages">{data.derivados.filter((x: any) => x.role === 'pagina').slice(0, 12).map((p: any) => <img key={p.id} src={mediaSrc(`/media/${p.id}`)} alt={`Página ${p.page_no}`} />)}
            {!data.derivados.some((x: any) => x.role === 'pagina') && <a className="btn sm" href={src} target="_blank" rel="noopener">Abrir o PDF</a>}</div>
        )}
        <div className="small muted">{KIND_LABEL[data.kind]} · {data.mime} · {fmt.n(data.size / MB, 2)} MB{data.duration_s ? ` · ${fmtDur(data.duration_s)}` : ''}{data.width ? ` · ${data.width}×${data.height}` : ''}{data.pages ? ` · ${data.pages} páginas` : ''}
          {data.has_audio === false && data.kind === 'video' ? ' · sem som' : ''}</div>
        <div className="form-grid">
          <Field label="Nome"><input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} /></Field>
          <Field label="Categoria"><select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Etiquetas (separadas por vírgula)"><input className="input" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button className="btn sm" disabled={busy} onClick={() => run(() => api(`/api/admin/media/${id}`, { method: 'PUT', body: { name, categoria: cat, tags: tags.split(',').map((x) => x.trim()).filter(Boolean) } }), 'Arquivo atualizado').then(onChange)}>Salvar</button>
          <a className="btn ghost sm" href={`${src}?download=1`}>Baixar</a>
          {data.kind === 'video' && tools.ffmpeg && <button className="btn ghost sm" disabled={busy} onClick={() => job({ job: 'otimizar_video' }, 'Otimização do vídeo na fila')}>Otimizar para celular (até 1280 px)</button>}
          {data.kind === 'video' && tools.ffmpeg && <button className="btn ghost sm" onClick={() => setMix({ narr: null, modo: 'abaixar', vv: 0.25, atraso: 0 })}><PiMicrophone /> Narrar este vídeo</button>}
          {data.kind === 'pdf' && tools.pdftoppm && <button className="btn ghost sm" disabled={busy} onClick={() => job({ job: 'paginas_pdf' }, 'Páginas em preparação')}>Gerar as páginas de novo</button>}
          <button className="btn ghost sm danger" disabled={busy} onClick={async () => { if (await askConfirm('Excluir este arquivo da biblioteca?') && await run(() => api(`/api/admin/media/${id}`, { method: 'DELETE' }), 'Arquivo excluído')) { onChange(); onClose(); } }}><PiTrash /> Excluir</button>
        </div>
        {data.kind === 'audio' && tools.ffmpeg && <AudioEditServer id={id} duration={data.duration_s} onDone={() => { reload(); onChange(); }} />}
        {mix && (
          <Card flat title="Narração sobre o vídeo">
            <div className="stack" style={{ gap: 8 }}>
              <div className="row" style={{ gap: 8 }}><button className="btn ghost sm" onClick={() => setPick(true)}><PiSpeakerHigh /> {mix.narr ? mix.narr.name ?? 'Narração escolhida' : 'Escolher ou gravar a narração'}</button></div>
              <div className="form-grid">
                <Field label="Som original do vídeo"><select className="input" value={mix.modo} onChange={(e) => setMix({ ...mix, modo: e.target.value })}><option value="abaixar">Abaixar durante a narração</option><option value="substituir">Substituir pelo da narração</option></select></Field>
                {mix.modo === 'abaixar' && <Field label={`Volume do vídeo: ${Math.round(mix.vv * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={mix.vv} onChange={(e) => setMix({ ...mix, vv: Number(e.target.value) })} /></Field>}
                <Field label="Começar a narração em (s)"><input className="input" inputMode="decimal" value={mix.atraso} onChange={(e) => setMix({ ...mix, atraso: Number(e.target.value) || 0 })} /></Field>
              </div>
              <button className="btn sm" disabled={!mix.narr || busy} onClick={() => job({ job: 'mixar', narracao_id: mix.narr.id, modo: mix.modo, volume_video: mix.vv, atraso_s: mix.atraso }, 'Vídeo com narração em preparação').then(() => setMix(null))}>Gerar vídeo narrado</button>
              <div className="tiny muted">Gera uma nova versão do vídeo com a narração já misturada (o original continua na biblioteca). Para narração sem gerar arquivo novo, use a narração direto no editor da campanha.</div>
            </div>
            {pick && <MediaPicker kinds={['audio']} onClose={() => setPick(false)} onPick={(f) => { setMix({ ...mix, narr: f }); setPick(false); }} />}
          </Card>
        )}
        {data.derivados.filter((x: any) => ['processado', 'mixado', 'otimizado', 'poster'].includes(x.role)).length > 0 && (
          <div className="small">Versões geradas: {data.derivados.filter((x: any) => ['processado', 'mixado', 'otimizado', 'poster'].includes(x.role)).map((x: any) => (
            <a key={x.id} href={mediaSrc(`/media/${x.id}`)} target="_blank" rel="noopener" style={{ marginRight: 8 }}>{{ processado: 'áudio editado', mixado: 'vídeo narrado', otimizado: 'vídeo otimizado', poster: 'capa' }[x.role as string]}{x.duration_s ? ` (${fmtDur(x.duration_s)})` : ''}</a>))}</div>
        )}
        {data.tarefas.length > 0 && <div className="tiny muted">Últimas tarefas: {data.tarefas.slice(0, 4).map((t: any) => `${t.kind} ${t.status}${t.error ? ` (${t.error.slice(0, 80)})` : ''}`).join(' · ')}</div>}
      </div>
    </Modal>
  );
}

function AudioEditServer({ id, duration, onDone }: { id: string; duration: number | null; onDone: () => void }) {
  const { run, busy } = useAction();
  const [a, setA] = useState({ ini: 0, fim: duration ?? 0, gain: 0 });
  return (
    <Card flat title={<span className="ttl-ico"><PiScissors /> Cortar e ajustar o volume</span>}>
      <div className="form-grid">
        <Field label="Início (s)"><input className="input" inputMode="decimal" value={a.ini} onChange={(e) => setA({ ...a, ini: Number(e.target.value) || 0 })} /></Field>
        <Field label="Fim (s)"><input className="input" inputMode="decimal" value={a.fim} onChange={(e) => setA({ ...a, fim: Number(e.target.value) || 0 })} /></Field>
        <Field label={`Volume: ${a.gain > 0 ? '+' : ''}${a.gain} dB`}><input type="range" min={-12} max={12} value={a.gain} onChange={(e) => setA({ ...a, gain: Number(e.target.value) })} /></Field>
      </div>
      <button className="btn sm" disabled={busy} onClick={() => run(() => api(`/api/admin/media/${id}/process`, { body: { job: 'audio', inicio_s: a.ini, fim_s: a.fim || null, ganho_db: a.gain } }), 'Áudio em preparação').then(onDone)}><PiMusicNotes /> Gerar versão editada</button>
    </Card>
  );
}
