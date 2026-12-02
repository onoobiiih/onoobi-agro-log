// Desenho de uma publicação da Central de Publicidade (anúncio na tela, banner, pré-visualização do editor e
// página da Central de Novidades): imagem/GIF, vídeo (completo ou trecho), PDF página a página, player oficial
// das redes, narração sincronizada (com o vídeo mais baixo ou mudo), música, legendas, botões, QR Code,
// contagem regressiva, promoções e confirmação de leitura.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { PiArrowSquareOut, PiCaretLeft, PiCaretRight, PiCheckCircle, PiClosedCaptioning, PiCopy, PiDownloadSimple, PiFacebookLogo, PiFilePdf, PiGift, PiGlobe,
  PiInstagramLogo, PiMagnifyingGlassPlus, PiPlayFill, PiShareNetwork, PiSpeakerHigh, PiSpeakerSlash, PiTiktokLogo, PiWhatsappLogo, PiX, PiYoutubeLogo, PiDiscordLogo } from 'react-icons/pi';
import { qrSvg } from '../../shared/qr';
import { api, fmt } from './lib';
import { mediaSrc } from './media';

export type AdMode = 'overlay' | 'banner' | 'page' | 'preview' | 'card';
export type Track = (kind: 'clique' | 'fechou' | 'concluiu', extra?: { ms?: number; pct?: number; link?: string }) => void;

const ICONS: Record<string, ReactNode> = { youtube: <PiYoutubeLogo />, instagram: <PiInstagramLogo />, facebook: <PiFacebookLogo />, tiktok: <PiTiktokLogo />,
  whatsapp: <PiWhatsappLogo />, discord: <PiDiscordLogo />, pdf: <PiFilePdf />, site: <PiGlobe /> };

function hexA(hex: string, alpha: number) {
  const n = parseInt((hex || '#000000').slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
const userActivated = () => (navigator as any).userActivation?.hasBeenActive ?? true;
export function openLink(url: string) {
  if (url.startsWith('#/') || url.startsWith('/')) { location.hash = url.replace(/^#?/, '#').replace('##', '#'); return; }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Tempo total da publicação na tela (segundos). */
export function adTotal(ad: any, videoDur?: number | null): number {
  const d = ad.duracao ?? {}, m = ad.midia;
  let t = Number(d.segundos ?? 10);
  if (m?.kind === 'video') {
    const full = videoDur ?? m.duration_s ?? t;
    t = d.video_modo === 'trecho' ? Math.max(0.5, (d.trecho_fim ?? full) - (d.trecho_ini ?? 0)) : full;
  } else if (m?.kind === 'pdf' && ad.pdf?.sequencia && m.paginas?.length) {
    const ini = (ad.pdf.pagina ?? 1) - 1, fim = Math.min(m.paginas.length, ad.pdf.ate_pagina ?? m.paginas.length);
    t = Math.max(1, fim - ini) * Number(ad.pdf.segundos_pagina ?? 8);
  }
  if (ad.narracao && !ad.audio?.usando_mixado && ad.narracao.duration_s) t = Math.max(t, Number(ad.audio?.atraso_s ?? 0) + ad.narracao.duration_s);
  return Math.max(1, t);
}

export function Countdown({ until, label, color }: { until: string; label?: string | null; color?: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  const d = Math.floor(left / 86_400_000), h = Math.floor(left / 3_600_000) % 24, m = Math.floor(left / 60_000) % 60, s = Math.floor(left / 1000) % 60;
  return (
    <div className="adv-count" style={{ borderColor: color }}>
      {label && <span className="tiny">{label}</span>}
      <div className="row" style={{ gap: 8, justifyContent: 'center' }}>
        {([[d, 'dias'], [h, 'h'], [m, 'min'], [s, 's']] as [number, string][]).map(([v, l]) => <span key={l}><b>{String(v).padStart(2, '0')}</b><small>{l}</small></span>)}
      </div>
    </div>
  );
}

export function Qr({ text, size = 120 }: { text: string; size?: number }) {
  const svg = useMemo(() => { try { return qrSvg(text, { px: size }); } catch { return ''; } }, [text, size]);
  if (!svg) return null;
  return <div className="adv-qr" title={`QR Code: ${text}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Visualizador de PDF: páginas (geradas no servidor) com navegação, zoom, download e compartilhamento. */
export function PdfPages({ media, start = 1, end, auto, seconds = 8, allowDownload = true, allowShare = false, title, onEnd }: {
  media: any; start?: number; end?: number | null; auto?: boolean; seconds?: number; allowDownload?: boolean; allowShare?: boolean; title?: string; onEnd?: () => void;
}) {
  const pages: string[] = media?.paginas ?? [];
  const first = Math.max(0, start - 1), last = Math.min(pages.length, end ?? pages.length) - 1;
  const [i, setI] = useState(first);
  const [zoom, setZoom] = useState(false);
  useEffect(() => setI(first), [media?.id, first]);
  useEffect(() => {
    if (!auto || pages.length < 2) return;
    const t = setTimeout(() => { if (i < last) setI(i + 1); else onEnd?.(); }, seconds * 1000);
    return () => clearTimeout(t);
  }, [auto, i, last, seconds, pages.length]);
  const share = async () => {
    const url = location.origin + mediaSrc(media.original_url ?? media.url);
    if ((navigator as any).share) await (navigator as any).share({ title: title ?? 'Documento', url }).catch(() => {});
    else { await navigator.clipboard?.writeText(url); }
  };
  if (!pages.length) {
    return (
      <div className="adv-pdf-empty">
        <PiFilePdf size={42} />
        <div className="small">{media?.processing === 'processando' || media?.processing === 'pendente' ? 'Preparando as páginas do documento…' : 'Documento PDF'}</div>
        <a className="btn sm" href={mediaSrc(media.original_url ?? media.url)} target="_blank" rel="noopener">Abrir o PDF</a>
      </div>
    );
  }
  return (
    <div className="adv-pdf">
      <img src={mediaSrc(pages[i])} alt={`${title ?? 'Documento'} — página ${i + 1}`} onClick={() => setZoom(true)} />
      <div className="adv-pdf-bar">
        <button className="icon-btn" disabled={i <= 0} onClick={() => setI(i - 1)} aria-label="Página anterior"><PiCaretLeft /></button>
        <span className="small">{i + 1} / {pages.length}</span>
        <button className="icon-btn" disabled={i >= pages.length - 1} onClick={() => setI(i + 1)} aria-label="Próxima página"><PiCaretRight /></button>
        <button className="icon-btn" onClick={() => setZoom(true)} aria-label="Ampliar"><PiMagnifyingGlassPlus /></button>
        {allowDownload && <a className="icon-btn" href={`${mediaSrc(media.original_url ?? media.url)}?download=1`} aria-label="Baixar PDF"><PiDownloadSimple /></a>}
        {allowShare && <button className="icon-btn" onClick={share} aria-label="Compartilhar"><PiShareNetwork /></button>}
      </div>
      {zoom && (
        <div className="adv-zoom" role="dialog" aria-label="Página ampliada">
          <div className="adv-zoom-bar">
            <button className="icon-btn" disabled={i <= 0} onClick={() => setI(i - 1)} aria-label="Página anterior"><PiCaretLeft /></button>
            <span>{i + 1} / {pages.length}</span>
            <button className="icon-btn" disabled={i >= pages.length - 1} onClick={() => setI(i + 1)} aria-label="Próxima página"><PiCaretRight /></button>
            <div className="grow" />
            <button className="icon-btn" onClick={() => setZoom(false)} aria-label="Fechar"><PiX /></button>
          </div>
          <div className="adv-zoom-body"><img src={mediaSrc(pages[i])} alt={`Página ${i + 1}`} /></div>
        </div>
      )}
    </div>
  );
}

function LinkPreview({ link, onOpen }: { link: any; onOpen: () => void }) {
  return (
    <div className="adv-linkcard">
      <span className="adv-linkicon">{ICONS[link.platform] ?? <PiGlobe />}</span>
      <div style={{ flex: 1, minWidth: 0 }}><b>{link.label}</b><div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{link.url}</div></div>
      <button className="btn sm" onClick={onOpen}><PiArrowSquareOut /> Abrir{link.platform !== 'site' ? ` no ${link.label}` : ''}</button>
    </div>
  );
}

export function AdView({ ad, mode, device, onClose, track, active = true, onDone }: {
  ad: any; mode: AdMode; device?: 'celular' | 'tablet' | 'computador'; onClose?: (info: { ms: number; pct: number }) => void; track?: Track; active?: boolean; onDone?: () => void;
}) {
  const d = ad.design ?? {}, du = ad.duracao ?? {}, au = ad.audio ?? {};
  const live = mode === 'overlay' || mode === 'banner' || (mode === 'preview' && active);
  const timed = mode === 'overlay' || mode === 'banner' || mode === 'preview';
  const vref = useRef<HTMLVideoElement>(null), nref = useRef<HTMLAudioElement>(null), mref = useRef<HTMLAudioElement>(null);
  const [videoDur, setVideoDur] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [done, setDone] = useState(false);
  const [broken, setBroken] = useState(false);
  const [sound, setSound] = useState(du.som_inicial !== 'mudo' && (mode !== 'overlay' || userActivated()));
  const [vol, setVol] = useState(1);
  const [cc, setCc] = useState(true);
  const [capT, setCapT] = useState(0);
  const [narrating, setNarrating] = useState(false);
  const [confirmed, setConfirmed] = useState(!!ad.confirmado);
  const [promo, setPromo] = useState<any>(ad.promo?.meu ?? null);
  const [resg, setResg] = useState<number>(ad.promo?.resgates ?? 0);
  const [leaving, setLeaving] = useState(false);
  const [showSoundTip, setShowSoundTip] = useState(false);
  const t0 = useRef(Date.now());
  const total = adTotal(ad, videoDur);
  const m = ad.midia;
  const isVideo = m?.kind === 'video';
  const ini = du.video_modo === 'trecho' ? Number(du.trecho_ini ?? 0) : 0;
  const fim = du.video_modo === 'trecho' && du.trecho_fim ? Number(du.trecho_fim) : null;
  const narration = ad.narracao && !au.usando_mixado ? ad.narracao : null;

  // relógio da publicação (o vídeo manda no tempo quando existe)
  useEffect(() => {
    if (!live) return;
    t0.current = Date.now();
    setElapsed(0); setDone(false); setBroken(false);
    const t = setInterval(() => {
      if (isVideo && vref.current && !broken) setElapsed(Math.max(0, vref.current.currentTime - ini));
      else setElapsed((Date.now() - t0.current) / 1000);
    }, 200);
    return () => clearInterval(t);
  }, [ad.id, live]);
  useEffect(() => {
    if (!live || done || !timed) return;
    if (elapsed >= total - 0.05) {
      if (du.repetir && mode !== 'preview') { t0.current = Date.now(); setElapsed(0); if (vref.current) { vref.current.currentTime = ini; vref.current.play().catch(() => {}); } return; }
      setDone(true);
      track?.('concluiu', { ms: Math.round(total * 1000), pct: 100 });
      onDone?.();
    }
  }, [elapsed, total, live, done]);

  // vídeo: trecho, som e volume (mais baixo durante a narração, ou mudo quando a narração substitui o som)
  useEffect(() => {
    const v = vref.current;
    if (!v || !isVideo) return;
    const onTime = () => { if (fim != null && v.currentTime >= fim) { if (du.repetir && mode !== 'preview') v.currentTime = ini; else v.pause(); } };
    v.addEventListener('timeupdate', onTime);
    return () => v.removeEventListener('timeupdate', onTime);
  }, [m?.id, ini, fim]);
  useEffect(() => {
    const v = vref.current;
    if (!v) return;
    const duck = narration && narrating ? (au.modo === 'substituir' ? 0 : au.modo === 'misturar' ? 1 : Number(au.volume_video ?? 0.25)) : 1;
    const replace = narration && au.modo === 'substituir';
    v.muted = !sound || !!replace;
    v.volume = Math.max(0, Math.min(1, vol * duck));
    if (nref.current) { nref.current.muted = !sound; nref.current.volume = Math.max(0, Math.min(1, vol * Number(au.volume_narracao ?? 1))); }
    if (mref.current) { mref.current.muted = !sound; mref.current.volume = Math.max(0, Math.min(1, vol * Number(au.volume_musica ?? 0.15))); }
  }, [sound, vol, narrating, m?.id]);
  useEffect(() => {
    if (!live) return;
    const v = vref.current;
    if (v && isVideo && (du.autoplay !== false || mode === 'overlay')) {
      v.currentTime = ini;
      v.play().catch(() => { v.muted = true; setSound(false); setShowSoundTip(true); v.play().catch(() => {}); });
    }
    mref.current?.play().catch(() => {});
  }, [ad.id, live]);
  // narração começa no atraso configurado, sincronizada com o relógio da publicação
  useEffect(() => {
    const n = nref.current;
    if (!n || !live) return;
    const delay = Number(au.atraso_s ?? 0);
    if (!narrating && elapsed >= delay && !done && n.paused && n.currentTime === 0) {
      n.play().then(() => setNarrating(true)).catch(() => { setShowSoundTip(true); });
    }
  }, [elapsed, live]);
  useEffect(() => { if (!sound) return; nref.current?.play().catch(() => {}); mref.current?.play().catch(() => {}); }, [sound]);
  useEffect(() => () => { vref.current?.pause(); nref.current?.pause(); mref.current?.pause(); }, []);
  useEffect(() => {
    if (!ad.legendas?.length) return;
    const t = setInterval(() => {
      if (nref.current && narration) setCapT(nref.current.currentTime);
      else if (vref.current) setCapT(vref.current.currentTime - (au.usando_mixado ? Number(au.atraso_s ?? 0) : 0));
      else setCapT((Date.now() - t0.current) / 1000 - Number(au.atraso_s ?? 0));
    }, 150);
    return () => clearInterval(t);
  }, [ad.id]);

  const closeIn = Math.max(0, Math.ceil(Number(du.fechar_apos_s ?? 0) - elapsed));
  const canClose = !timed || done || broken || closeIn <= 0;
  const close = () => {
    if (!canClose) return;
    const info = { ms: Math.round(Math.min(elapsed, total) * 1000), pct: Math.round(Math.min(100, (elapsed / total) * 100)) };
    vref.current?.pause(); nref.current?.pause(); mref.current?.pause();
    if (mode === 'overlay' || mode === 'banner') { setLeaving(true); setTimeout(() => onClose?.(info), 260); } else onClose?.(info);
  };
  // sem botões para o fim e sem nada para confirmar: o anúncio sai sozinho quando o tempo acaba
  const endButtons = (ad.botoes ?? []).some((b: any) => b.ao_final);
  useEffect(() => {
    if (!done || (mode !== 'overlay' && mode !== 'banner')) return;
    if (endButtons || ad.promo || (ad.requer_confirmacao && !confirmed)) return;
    const t = setTimeout(close, mode === 'banner' ? 400 : 1600);
    return () => clearTimeout(t);
  }, [done]);

  const click = (b: any) => {
    if (b.acao === 'resgatar' || b.acao === 'participar') return redeem();
    if (b.acao === 'pdf') { const pdf = m?.kind === 'pdf' ? m : ad.extras?.find((x: any) => x.kind === 'pdf') ?? ad.promo?.regulamento_pdf; if (pdf) openLink(mediaSrc(pdf.original_url ?? pdf.url)); track?.('clique', { link: 'pdf' }); return; }
    if (!b.url) return;
    track?.('clique', { link: b.url });
    if (mode !== 'preview') openLink(b.url);
  };
  const redeem = async () => {
    if (mode === 'preview' || ad.teste) { setPromo({ kind: ad.promo?.tipo, codigo: 'CÓDIGO-DE-TESTE', ja: false }); return; }
    try { const r = await api<any>(`/api/ads/${ad.id}/resgatar`, { body: {} }); setPromo(r); if (!r.ja) setResg((n) => n + 1); }
    catch (e: any) { setPromo({ erro: e.message }); }
  };
  const confirm = async () => {
    if (mode !== 'preview' && !ad.teste) await api(`/api/ads/${ad.id}/confirmar`, { body: {} }).catch(() => {});
    setConfirmed(true);
  };

  const qrText = ad.qr ? ((ad.botoes ?? []).find((b: any) => b.url)?.url ?? ad.link?.url ?? `${location.origin}${location.pathname}#/novidades/${ad.id}`) : null;
  const cap = cc && ad.legendas?.length ? ad.legendas.find((c: any) => capT >= c.ini && capT < c.fim)?.texto : null;
  const layout = mode === 'banner' ? 'banner' : !m && !ad.link ? 'so_texto' : d.layout ?? 'midia_topo';
  const wide = device ? device !== 'celular' : typeof innerWidth !== 'undefined' && innerWidth >= 760;
  const horizontal = d.orientacao === 'horizontal' || (d.orientacao !== 'vertical' && wide && layout === 'midia_lado');
  const alpha = 1 - Number(d.transparencia ?? 0) / 100;
  const style: CSSProperties = {
    '--adv-fg': d.texto ?? '#fff', '--adv-accent': d.destaque ?? '#f2b705', '--adv-title': `${d.tamanho_titulo ?? 28}px`,
    background: `linear-gradient(160deg, ${hexA(d.fundo ?? '#0f3d2e', alpha)}, ${hexA(d.fundo2 ?? d.fundo ?? '#1f6b3a', alpha)})`,
    textAlign: d.alinhamento === 'esquerda' ? 'left' : d.alinhamento === 'direita' ? 'right' : 'center',
  } as any;

  const mediaEl = (() => {
    if (m) {
      if (m.kind === 'imagem') return broken ? <div className="adv-broken">Imagem indisponível</div> : <img className="adv-img" src={mediaSrc(m.url)} alt={ad.title} onError={() => setBroken(true)} />;
      if (m.kind === 'video') return (
        <div className="adv-video">
          <video ref={vref} src={mediaSrc(m.url)} poster={mediaSrc(m.poster)} playsInline preload="metadata" loop={!!du.repetir && fim == null && mode !== 'preview'}
            controls={mode === 'page'} onLoadedMetadata={(e) => setVideoDur((e.target as HTMLVideoElement).duration || null)} onError={() => setBroken(true)} />
          {broken && <div className="adv-broken">Vídeo indisponível</div>}
          {cap && <div className="adv-cap">{cap}</div>}
        </div>
      );
      if (m.kind === 'pdf') return <PdfPages media={m} start={ad.pdf?.pagina ?? 1} end={ad.pdf?.ate_pagina} auto={live && !!ad.pdf?.sequencia} seconds={ad.pdf?.segundos_pagina ?? 8}
        allowDownload={ad.pdf?.download !== false} allowShare={!!ad.pdf?.compartilhar} title={ad.title} />;
      if (m.kind === 'audio') return <div className="adv-audioonly"><PiSpeakerHigh size={40} /><audio src={mediaSrc(m.url)} controls autoPlay={live} /></div>;
    }
    if (ad.link) {
      if (ad.link.embed && mode !== 'card' && mode !== 'banner') {
        return (
          <div className="adv-embed" style={{ aspectRatio: String(ad.link.aspect ?? 16 / 9), maxHeight: ad.link.aspect < 1 ? '62vh' : undefined }}>
            <iframe src={ad.link.embed + (ad.link.platform === 'youtube' && live ? `${ad.link.embed.includes('?') ? '&' : '?'}autoplay=1&mute=${sound ? 0 : 1}` : '')} title={ad.title}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" loading="lazy" />
          </div>
        );
      }
      return <LinkPreview link={ad.link} onOpen={() => { track?.('clique', { link: ad.link.url }); if (mode !== 'preview') openLink(ad.link.url); }} />;
    }
    return null;
  })();

  const buttons = (ad.botoes ?? []).filter((b: any) => !b.ao_final || done || mode === 'page' || mode === 'card');
  const btnEl = buttons.length > 0 && (
    <div className="adv-btns">
      {buttons.map((b: any, i: number) => (
        <button key={i} className={`adv-btn ${b.estilo ?? 'primario'}`} style={b.cor ? { background: b.estilo === 'contorno' ? 'transparent' : b.cor, borderColor: b.cor, color: b.estilo === 'contorno' ? b.cor : undefined } : undefined}
          onClick={() => click(b)}>{b.url ? ICONS[(ad.link && b.url === ad.link.url ? ad.link.platform : null) ?? ''] ?? null : null}{b.texto}</button>
      ))}
    </div>
  );
  const promoEl = ad.promo && (
    <div className="adv-promo">
      <div className="row" style={{ gap: 8, justifyContent: 'center' }}><PiGift /> <b>{{ cupom: 'Cupom', codigo: 'Código promocional', beneficio: 'Benefício', recompensa: `Recompensa: ${fmt.n(ad.promo.recompensa_onc ?? 0)} ONC`, sorteio: 'Sorteio', participacao: 'Participe' }[ad.promo.tipo as string]}</b></div>
      {ad.promo.texto && <div className="small">{ad.promo.texto}</div>}
      {promo?.erro ? <div className="small adv-err">{promo.erro}</div>
        : promo ? (promo.codigo ? (
          <button className="adv-code" onClick={() => navigator.clipboard?.writeText(promo.codigo)} title="Copiar"><span>{promo.codigo}</span> <PiCopy /></button>
        ) : <div className="small"><PiCheckCircle /> {promo.kind === 'sorteio' ? (promo.winner ? 'Você foi sorteado(a)! 🎉' : 'Você está participando.') : promo.reward_cents ? `${fmt.n(promo.reward_cents / 100)} ONC na sua carteira.` : 'Resgatado.'}</div>)
        : (ad.botoes ?? []).some((b: any) => b.acao === 'resgatar' || b.acao === 'participar') ? null
        : <button className="adv-btn primario" onClick={redeem}>{['sorteio', 'participacao'].includes(ad.promo.tipo) ? 'Quero participar' : ad.promo.tipo === 'recompensa' ? 'Resgatar recompensa' : 'Pegar cupom'}</button>}
      <div className="tiny" style={{ opacity: 0.8 }}>
        {ad.promo.limite ? `${Math.max(0, ad.promo.limite - resg)} de ${ad.promo.limite} disponíveis` : null}
        {ad.promo.validade ? ` · válido até ${new Date(ad.promo.validade).toLocaleDateString('pt-BR')}` : null}
        {ad.promo.sorteio_data ? ` · sorteio em ${new Date(ad.promo.sorteio_data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : null}
      </div>
      {(ad.promo.regulamento || ad.promo.regulamento_pdf) && (
        <details className="tiny"><summary>Regulamento</summary>{ad.promo.regulamento && <p style={{ whiteSpace: 'pre-wrap', textAlign: 'left' }}>{ad.promo.regulamento}</p>}
          {ad.promo.regulamento_pdf && <a href={mediaSrc(ad.promo.regulamento_pdf.original_url ?? ad.promo.regulamento_pdf.url)} target="_blank" rel="noopener">Abrir regulamento (PDF)</a>}</details>
      )}
    </div>
  );
  const parts: Record<string, ReactNode> = {
    logo: d.logo ? <img className="adv-logo" src={mediaSrc(d.logo)} alt={ad.patrocinador?.name ?? 'Logomarca'} /> : null,
    midia: layout === 'midia_fundo' || layout === 'so_texto' || layout === 'midia_lado' ? null : mediaEl,
    titulo: <h2 className="adv-title">{ad.title}</h2>,
    texto: ad.body ? <p className="adv-body">{ad.body}</p> : null,
    contagem: d.contagem_ate && new Date(d.contagem_ate) > new Date() ? <Countdown until={d.contagem_ate} label={d.contagem_texto} color={d.destaque} /> : null,
    botoes: <>{promoEl}{btnEl}</>,
    qr: qrText ? <div className="adv-qrwrap"><Qr text={qrText} size={mode === 'card' ? 84 : 110} /><span className="tiny">Aponte a câmera</span></div> : null,
  };
  const ordem: string[] = d.ordem ?? ['logo', 'midia', 'titulo', 'texto', 'contagem', 'botoes', 'qr'];

  if (mode === 'banner') {
    return (
      <div className={`adv-banner ${leaving ? 'out' : ''}`} style={style} role="complementary" aria-label={ad.title}>
        {d.logo ? <img className="adv-banner-thumb" src={mediaSrc(d.logo)} alt="" /> : m?.kind === 'imagem' ? <img className="adv-banner-thumb" src={mediaSrc(m.url)} alt="" /> : null}
        <div className="adv-banner-txt"><b>{ad.title}</b>{ad.body && <span>{ad.body}</span>}</div>
        {(ad.botoes ?? [])[0] && <button className="adv-btn primario sm" onClick={() => click(ad.botoes[0])}>{ad.botoes[0].texto}</button>}
        <button className="adv-x" onClick={close} disabled={!canClose} aria-label="Fechar">{canClose ? <PiX /> : closeIn}</button>
        <div className="adv-progress"><i style={{ width: `${Math.min(100, (elapsed / total) * 100)}%` }} /></div>
        {narration && <audio ref={nref} src={mediaSrc(narration.url)} preload="auto" onEnded={() => setNarrating(false)} />}
      </div>
    );
  }

  const body = (
    <div className={`adv ${layout} ${horizontal ? 'horiz' : ''} ${mode} ${ad.tipo === 'comunicado' ? 'comunicado' : ''}`} style={style}>
      {layout === 'midia_fundo' && m?.kind === 'imagem' && <div className="adv-bg" style={{ backgroundImage: `url(${mediaSrc(m.url)})` }}><i style={{ background: `rgba(0,0,0,${(d.escurecer ?? 35) / 100})` }} /></div>}
      {layout === 'midia_fundo' && m?.kind === 'video' && <div className="adv-bg">{mediaEl}<i style={{ background: `rgba(0,0,0,${(d.escurecer ?? 35) / 100})` }} /></div>}
      {ad.tipo === 'comunicado' && ad.nivel_info && <div className="adv-nivel" style={{ background: ad.nivel_info.cor }}>{ad.nivel_info.label}{ad.fixado ? ' · fixado' : ''}</div>}
      {ad.patrocinador && mode !== 'card' && <div className="adv-spons tiny">Patrocínio: {ad.patrocinador.name}</div>}
      {layout === 'midia_lado' && <div className="adv-side">{mediaEl}</div>}
      <div className="adv-main">
        {ordem.map((k) => parts[k] ? <div key={k} className={`adv-part adv-p-${k}`}>{parts[k]}</div> : null)}
        {ad.requer_confirmacao && mode !== 'card' && (
          confirmed ? <div className="adv-ok small"><PiCheckCircle /> Leitura confirmada</div>
            : <button className="adv-btn primario" onClick={confirm}><PiCheckCircle /> Li e confirmo</button>
        )}
      </div>
      {cap && !isVideo && <div className="adv-cap">{cap}</div>}
      {narration && <audio ref={nref} src={mediaSrc(narration.url)} preload="auto" onEnded={() => setNarrating(false)} />}
      {au.musica && <audio ref={mref} src={mediaSrc(au.musica.url)} loop preload="auto" />}
    </div>
  );
  if (mode === 'card' || mode === 'page') return body;

  const hasSound = isVideo || narration || au.musica || (m?.kind === 'audio');
  const sizeCls = ad.formato === 'tela_cheia' ? 'full' : ad.formato === 'video' ? 'videof' : 'win';
  const frame = (
    <div className={`adv-frame ${sizeCls} anim-${d.animacao ?? 'suave'} ${leaving ? `leave-${d.saida ?? 'suave'}` : ''}`}>
      <div className="adv-top">
        <span className="adv-tag">{ad.teste ? '🧪 TESTE' : ad.tipo === 'comunicado' ? '📢 COMUNICADO' : '📣 PUBLICIDADE'}</span>
        <div className="grow" />
        {ad.legendas?.length > 0 && <button className={`icon-btn adv-ctl ${cc ? 'on' : ''}`} onClick={() => setCc(!cc)} aria-label="Legendas"><PiClosedCaptioning /></button>}
        {hasSound && <button className="icon-btn adv-ctl" onClick={() => { setSound(!sound); setShowSoundTip(false); }} aria-label={sound ? 'Desligar o som' : 'Ligar o som'}>{sound ? <PiSpeakerHigh /> : <PiSpeakerSlash />}</button>}
        {hasSound && sound && <input className="adv-vol" type="range" min={0} max={1} step={0.05} value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volume" />}
        <button className="adv-close" onClick={close} disabled={!canClose} aria-label="Fechar">{canClose ? <PiX /> : `${closeIn}s`}</button>
      </div>
      {showSoundTip && !sound && hasSound && <button className="adv-soundtip" onClick={() => { setSound(true); setShowSoundTip(false); }}><PiPlayFill /> Toque para ouvir com som</button>}
      <div className="adv-scroll">{body}</div>
      {timed && <div className="adv-progress" title={`${Math.max(0, Math.ceil(total - elapsed))} s restantes`}><i style={{ width: `${Math.min(100, (elapsed / total) * 100)}%` }} /></div>}
    </div>
  );
  if (mode === 'preview') return frame;
  return <div className={`adv-back ${sizeCls} ${leaving ? 'leaving' : ''}`} role="dialog" aria-modal="true" aria-label={ad.title}>{frame}</div>;
}
