// Para todos os usuários: Central de Novidades e Ofertas, patrocinadores, ONOOBI Broadcast e notificações push.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PiBellRinging, PiBroadcast, PiCopy, PiFilePdf, PiGift, PiGlobe, PiHandshake, PiInstagramLogo, PiNewspaper, PiPause, PiPlay, PiPushPin, PiSealCheck, PiSparkle, PiWhatsappLogo } from 'react-icons/pi';
import { BROADCAST_CATS, fmtDur } from '../../../shared/campaign';
import { AdView, openLink, PdfPages } from '../adview';
import { event } from '../adhost';
import { api, DEMO, fmt, go, useApi, useApp } from '../lib';
import { mediaSrc } from '../media';
import { Alert, Badge, Card, Empty, Loading, Tabs } from '../ui';

// ------------------------------------------------------------------------------------------------ notificações push
const b64 = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
export function PushToggle({ compact }: { compact?: boolean }) {
  const [state, setState] = useState<'carregando' | 'sem_suporte' | 'ativo' | 'inativo' | 'bloqueado' | 'ios'>('carregando');
  const [msg, setMsg] = useState('');
  const [sub, setSub] = useState<PushSubscription | null>(null);
  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !(navigator as any).standalone && !matchMedia('(display-mode: standalone)').matches;
      if (DEMO || !('serviceWorker' in navigator) || !('PushManager' in window)) { setState(ios ? 'ios' : 'sem_suporte'); return; }
      if (Notification.permission === 'denied') { setState('bloqueado'); return; }
      const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.getSubscription();
      setSub(s);
      setState(s ? 'ativo' : 'inativo');
    })().catch(() => setState('sem_suporte'));
  }, []);
  const enable = async () => {
    setMsg('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'bloqueado' : 'inativo'); return; }
      const reg = await navigator.serviceWorker.ready;
      const { public_key } = await api<any>('/api/push/chave');
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(public_key) });
      await api('/api/push/assinar', { body: s.toJSON() });
      setSub(s); setState('ativo');
    } catch (e: any) { setMsg(e?.message ?? 'Não foi possível ativar.'); }
  };
  const disable = async () => {
    if (sub) { await api('/api/push/cancelar', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
    setSub(null); setState('inativo');
  };
  const test = async () => { setMsg(''); try { const r = await api<any>('/api/push/teste', { body: {} }); setMsg(r.enviados ? 'Enviada! Confira a notificação do aparelho.' : 'O serviço de push não confirmou o envio.'); } catch (e: any) { setMsg(e.message); } };
  if (state === 'carregando') return null;
  return (
    <div className={compact ? 'row wrap' : 'stack'} style={{ gap: 6 }}>
      {state === 'ativo' ? <div className="row wrap" style={{ gap: 6 }}><Badge tone="green">Push ativo neste aparelho</Badge><button className="btn ghost sm" onClick={test}>Testar</button><button className="btn ghost sm" onClick={disable}>Desativar</button></div>
        : state === 'inativo' ? <button className="btn ghost sm" onClick={enable}><PiBellRinging /> Receber notificações mesmo com o app fechado</button>
        : state === 'bloqueado' ? <span className="tiny muted">As notificações estão bloqueadas nas configurações do navegador para este site.</span>
        : state === 'ios' ? <span className="tiny muted">No iPhone, adicione o app à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá para ativar as notificações.</span>
        : <span className="tiny muted">Este navegador não recebe notificações push.</span>}
      {msg && <span className="tiny muted">{msg}</span>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ cartões
function thumbOf(it: any): string | null {
  const m = it.midia;
  if (!m) return it.link?.platform === 'youtube' && it.link.embed ? `https://i.ytimg.com/vi/${it.link.embed.split('/embed/')[1]?.split('?')[0]}/hqdefault.jpg` : it.design?.logo ?? null;
  if (m.kind === 'imagem') return m.url;
  if (m.kind === 'video') return m.poster;
  if (m.kind === 'pdf') return m.paginas?.[0] ?? null;
  return null;
}
export function FeedCard({ it, onOpen }: { it: any; onOpen: () => void }) {
  const t = thumbOf(it);
  const d = it.design ?? {};
  return (
    <button className="nv-card" onClick={onOpen} style={!t ? { background: `linear-gradient(160deg, ${d.fundo ?? '#0f3d2e'}, ${d.fundo2 ?? '#1f6b3a'})`, color: d.texto ?? '#fff' } : undefined}>
      {t ? <img src={mediaSrc(t)} alt="" loading="lazy" /> : <div className="nv-ph">{it.tipo === 'comunicado' ? <PiNewspaper size={32} /> : it.promo ? <PiGift size={32} /> : <PiSparkle size={32} />}</div>}
      <div className="nv-txt">
        <div className="row wrap" style={{ gap: 4 }}>
          {it.fixado && <Badge tone="gold"><PiPushPin /> fixado</Badge>}
          {it.tipo === 'comunicado' && it.nivel_info && <span className="badge" style={{ background: it.nivel_info.cor, color: '#fff' }}>{it.nivel_info.label}</span>}
          {it.promo && <Badge tone="gold">{{ cupom: 'cupom', codigo: 'código', beneficio: 'benefício', recompensa: 'recompensa', sorteio: 'sorteio', participacao: 'participação' }[it.promo.tipo as string]}</Badge>}
          {it.requer_confirmacao && !it.confirmado && <Badge tone="red">confirmar leitura</Badge>}
          {it.midia?.kind === 'video' && <Badge tone="blue">vídeo</Badge>}{it.midia?.kind === 'pdf' && <Badge tone="earth">PDF</Badge>}
        </div>
        <b>{it.title}</b>
        {it.body && <span className="small muted nv-body">{it.body}</span>}
        <span className="tiny muted">{it.patrocinador ? `${it.patrocinador.name} · ` : ''}{it.published_at ? fmt.date(it.published_at) : ''}</span>
      </div>
    </button>
  );
}

/** Publicações da página inicial (fixadas, carrossel e destaques) — mostradas no topo do painel. */
export function HomeAds({ items }: { items: any[] }) {
  const fix = items.filter((x) => x.formato === 'fixada' || x.fixado);
  const car = items.filter((x) => x.formato === 'carrossel' && !x.fixado);
  const ini = items.filter((x) => x.formato === 'inicio' && !x.fixado);
  if (!items.length) return null;
  return (
    <div className="stack" style={{ gap: 10 }}>
      {fix.map((x) => <FeedCard key={x.id} it={x} onOpen={() => go(`/novidades/${x.id}`)} />)}
      {car.length > 0 && <div className="nv-carousel">{car.map((x) => <FeedCard key={x.id} it={x} onOpen={() => go(`/novidades/${x.id}`)} />)}</div>}
      {ini.map((x) => <FeedCard key={x.id} it={x} onOpen={() => go(`/novidades/${x.id}`)} />)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ Central de Novidades
export function NovidadesPage({ id }: { id?: string }) {
  return id ? <NovidadeDetail id={id} /> : <NovidadesList />;
}
function NovidadesList() {
  const [f, setF] = useState('todos');
  const { data } = useApi<any>('/api/novidades', [], ['campanhas']);
  if (!data) return <Loading />;
  const it = data.itens.filter((x: any) => f === 'todos' || (f === 'comunicados' ? x.tipo === 'comunicado' : f === 'ofertas' ? !!x.promo : f === 'videos' ? x.midia?.kind === 'video' || x.link?.embed : f === 'documentos' ? x.midia?.kind === 'pdf' : true));
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiSparkle /> Novidades e ofertas</h1><p>Tudo o que a administração publicou para você: comunicados, vídeos, promoções, cupons, sorteios e parceiros. Mesmo o que você fechou fica aqui.</p></div>
        <a className="btn ghost sm" href="#/patrocinadores"><PiHandshake /> Patrocinadores</a></div>
      <PushToggle compact />
      <Tabs tabs={[['todos', 'Tudo'], ['comunicados', 'Comunicados'], ['ofertas', 'Ofertas e cupons'], ['videos', 'Vídeos'], ['documentos', 'Documentos']]} value={f} onChange={setF} />
      {!it.length ? <Empty text="Nada por aqui ainda." /> : <div className="nv-grid">{it.map((x: any) => <FeedCard key={x.id} it={x} onOpen={() => go(`/novidades/${x.id}`)} />)}</div>}
    </div>
  );
}

function NovidadeDetail({ id }: { id: string }) {
  const { data, error } = useApi<any>(`/api/novidades/${id}`, [id]);
  const sent = useRef(false);
  useEffect(() => { if (data && !sent.current) { sent.current = true; event(id, 'central'); } }, [data]);
  if (error) return <Empty text="Esta publicação não está mais disponível." />;
  if (!data) return <Loading />;
  const track = (kind: any, extra: any = {}) => event(id, kind, extra);
  return (
    <div className="stack" style={{ gap: 12, maxWidth: 820, margin: '0 auto', width: '100%' }}>
      <a className="small" href="#/novidades">← Novidades e ofertas</a>
      <AdView ad={data} mode="page" track={track} />
      {data.extras?.length > 0 && (
        <Card title="Galeria">
          <div className="nv-gallery">{data.extras.map((m: any) => m.kind === 'imagem' ? <img key={m.id} src={mediaSrc(m.url)} alt="" onClick={() => openLink(mediaSrc(m.url))} />
            : m.kind === 'video' ? <video key={m.id} src={mediaSrc(m.url)} poster={mediaSrc(m.poster)} controls playsInline preload="metadata" />
            : <PdfPages key={m.id} media={m} title={data.title} />)}</div>
        </Card>
      )}
      {data.narracao && <Card title="Narração"><audio src={mediaSrc(data.narracao.url)} controls style={{ width: '100%' }} /></Card>}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ patrocinadores
export function PatrocinadoresPage() {
  const { data } = useApi<any>('/api/patrocinadores');
  const [copied, setCopied] = useState('');
  if (!data) return <Loading />;
  const byTier = data.tiers.map((t: any) => ({ ...t, list: data.patrocinadores.filter((s: any) => s.tier === t.code) })).filter((t: any) => t.list.length);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiHandshake /> Patrocinadores e parceiros</h1><p>Empresas que apoiam a comunidade ONOOBI AGRO LOG.</p></div></div>
      {!byTier.length ? <Empty text="Nenhum patrocinador no momento." /> : byTier.map((t: any) => (
        <div key={t.code} className="stack" style={{ gap: 10 }}>
          <h2 className="sp-tier" style={{ borderColor: t.cor }}>{t.name}</h2>
          <div className={`sp-grid ${t.sort <= 1 ? 'big' : ''}`}>
            {t.list.map((s: any) => (
              <Card key={s.id} className="sp-card">
                {s.banner && <img className="sp-banner" src={mediaSrc(s.banner.url)} alt="" />}
                <div className="row" style={{ gap: 10, alignItems: 'center' }}>
                  {s.logo && <img className="sp-logo" src={mediaSrc(s.logo.url)} alt={s.name} />}
                  <div><h3 style={{ margin: 0 }}>{s.name}</h3>{s.ends_on && <span className="tiny muted">Patrocínio até {fmt.date(s.ends_on)}</span>}</div>
                </div>
                {s.description && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{s.description}</p>}
                {s.video ? <video src={mediaSrc(s.video.url)} poster={mediaSrc(s.video.poster)} controls playsInline preload="none" className="sp-video" />
                  : s.video_link?.embed ? <div className="adv-embed" style={{ aspectRatio: String(s.video_link.aspect) }}><iframe src={s.video_link.embed} title={s.name} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" /></div> : null}
                {s.galeria.length > 0 && <div className="nv-gallery small-g">{s.galeria.map((g: any) => <img key={g.id} src={mediaSrc(g.url)} alt="" loading="lazy" onClick={() => openLink(mediaSrc(g.url))} />)}</div>}
                {s.cupom && (
                  <button className="adv-code" onClick={() => { navigator.clipboard?.writeText(s.cupom); setCopied(s.id); }}><PiGift /> <span>{s.cupom}</span> <PiCopy /> {copied === s.id && <small>copiado</small>}</button>
                )}
                {s.cupom_texto && <div className="tiny muted">{s.cupom_texto}</div>}
                <div className="row wrap" style={{ gap: 6 }}>
                  {s.site && <button className="btn sm" onClick={() => openLink(s.site)}><PiGlobe /> Site oficial</button>}
                  {s.instagram && <button className="btn ghost sm" onClick={() => openLink(s.instagram)}><PiInstagramLogo /> Instagram</button>}
                  {s.whatsapp && <button className="btn ghost sm" onClick={() => openLink(s.whatsapp)}><PiWhatsappLogo /> WhatsApp</button>}
                  {s.catalogo && <button className="btn ghost sm" onClick={() => openLink(mediaSrc(s.catalogo.url))}><PiFilePdf /> Catálogo</button>}
                  {s.video_link && !s.video_link.embed && <button className="btn ghost sm" onClick={() => openLink(s.video_link.url)}><PiPlay /> Vídeo</button>}
                </div>
                {s.campanhas.length > 0 && <div className="tiny">Campanhas: {s.campanhas.map((c: any) => <a key={c.id} href={`#/novidades/${c.id}`} style={{ marginRight: 8 }}>{c.title}</a>)}</div>}
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ ONOOBI BROADCAST
export function BroadcastPage({ id }: { id?: string }) {
  const { data } = useApi<any[]>('/api/broadcast', [], ['broadcast', 'broadcast_live']);
  if (id) return <BroadcastPlayer id={id} />;
  if (!data) return <Loading />;
  const live = data.filter((b) => b.ao_vivo);
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiBroadcast /> ONOOBI Broadcast</h1><p>Mensagens de voz da administração: comunicados narrados, boletins, eventos e notícias da comunidade.</p></div></div>
      <PushToggle compact />
      {live.map((b) => <button key={b.id} className="bc-live" onClick={() => go(`/broadcast/${b.id}`)}><span className="pl-recdot" /> <b>AO VIVO</b> {b.title} — toque para ouvir</button>)}
      {!data.length ? <Empty text="Nenhuma mensagem ainda." /> : data.filter((b) => !b.ao_vivo).map((b) => (
        <button key={b.id} className="bc-item" onClick={() => go(`/broadcast/${b.id}`)}>
          {b.imagem ? <img src={mediaSrc(b.imagem)} alt="" /> : <div className="bc-ico"><PiBroadcast /></div>}
          <div style={{ flex: 1, textAlign: 'left' }}>
            <div className="row wrap" style={{ gap: 4 }}><Badge tone="earth">{BROADCAST_CATS[b.categoria as keyof typeof BROADCAST_CATS]}</Badge>{b.live && <Badge>gravação ao vivo</Badge>}{b.ouvido && <Badge tone="green"><PiSealCheck /> ouvido</Badge>}</div>
            <b>{b.title}</b>
            <div className="tiny muted">{fmt.date(b.live_started_at ?? b.published_at)} · {fmtDur(b.live ? b.trechos_s : b.duration_s)}</div>
          </div>
          <PiPlay />
        </button>
      ))}
    </div>
  );
}

function BroadcastPlayer({ id }: { id: string }) {
  const { data, reload } = useApi<any>(`/api/broadcast/${id}`, [id], ['broadcast_live']);
  const audio = useRef<HTMLAudioElement>(null);
  const [queue, setQueue] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [cc, setCc] = useState(true);
  const [fromStart, setFromStart] = useState(false);
  const maxMs = useRef(0);
  // trechos ao vivo chegando pelo tempo real
  useEffect(() => {
    if (!data) return;
    const segs = data.trechos.map((x: any) => x.url);
    setQueue(segs);
    setIdx(data.ao_vivo && !fromStart ? Math.max(0, segs.length - 1) : 0);
  }, [data?.id, fromStart]);
  useEffect(() => {
    const on = (e: Event) => { const m = (e as CustomEvent).detail; if (m?.type === 'broadcast_trecho' && m.id === id) setQueue((q) => (q.includes(m.url) ? q : [...q, m.url])); };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, [id]);
  const report = (completed = false) => api(`/api/broadcast/${id}/ouvir`, { body: { ms: Math.round(maxMs.current), completed } }).catch(() => {});
  useEffect(() => () => { if (maxMs.current) report(); }, []);
  const isSegments = !!data && (data.live || !data.audio);
  const src = isSegments ? queue[idx] : data?.audio;
  // ao terminar um trecho, toca o próximo (se ainda não chegou, espera)
  useEffect(() => { const a = audio.current; if (a && playing && src) a.play().catch(() => setPlaying(false)); }, [src]);
  const cap = useMemo(() => (cc ? (data?.captions ?? []).find((c: any) => t >= c.ini && t < c.fim)?.texto : null), [t, cc, data?.captions]);
  if (!data) return <Loading />;
  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (playing) { a.pause(); setPlaying(false); report(); } else { a.play().then(() => setPlaying(true)).catch(() => {}); }
  };
  return (
    <div className="stack" style={{ gap: 12, maxWidth: 680, margin: '0 auto', width: '100%' }}>
      <a className="small" href="#/broadcast">← ONOOBI Broadcast</a>
      <Card>
        <div className="bc-player">
          {data.imagem ? <img src={mediaSrc(data.imagem)} alt="" /> : <div className="bc-art"><PiBroadcast size={56} /></div>}
          <div className="row wrap" style={{ gap: 6, justifyContent: 'center' }}>{data.ao_vivo && <Badge tone="red">🔴 AO VIVO</Badge>}<Badge tone="earth">{BROADCAST_CATS[data.categoria as keyof typeof BROADCAST_CATS]}</Badge></div>
          <h2 style={{ margin: 0, textAlign: 'center' }}>{data.title}</h2>
          {data.description && <p className="small muted" style={{ textAlign: 'center' }}>{data.description}</p>}
          {isSegments && <button className="bc-play" onClick={toggle} aria-label={playing ? 'Pausar' : 'Ouvir'}>{playing ? <PiPause /> : <PiPlay />}</button>}
          {src ? <audio ref={audio} src={mediaSrc(src)} preload="auto" controls={!isSegments} style={{ width: '100%' }}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={(e) => { const a = e.target as HTMLAudioElement; setT(a.currentTime); if (!isSegments) maxMs.current = Math.max(maxMs.current, a.currentTime * 1000); }}
            onEnded={() => { if (isSegments) { maxMs.current += 4000; if (idx < queue.length - 1) setIdx(idx + 1); else if (!data.ao_vivo) { setPlaying(false); report(true); } else setIdx(idx + 1); } else { setPlaying(false); report(true); } }} />
            : data.ao_vivo ? <div className="small muted">Aguardando o próximo trecho…</div> : <div className="small muted">Áudio indisponível.</div>}
          {isSegments && <div className="tiny muted">{data.ao_vivo ? `Trecho ${Math.min(idx + 1, queue.length)} de ${queue.length} · atraso de alguns segundos` : `Gravação da transmissão: ${queue.length} trechos`}
            {data.ao_vivo && !fromStart && queue.length > 1 && <> · <button className="link" onClick={() => setFromStart(true)}>ouvir do começo</button></>}</div>}
          {cap && <div className="adv-cap static">{cap}</div>}
          {data.captions?.length > 0 && <label className="row tiny" style={{ gap: 4 }}><input type="checkbox" checked={cc} onChange={(e) => setCc(e.target.checked)} /> Legendas</label>}
        </div>
      </Card>
      {data.ao_vivo && <Alert kind="info">Para ouvir com a tela apagada, mantenha o app aberto em primeiro plano (alguns celulares pausam o som em segundo plano). <button className="link" onClick={reload}>Atualizar</button></Alert>}
    </div>
  );
}
