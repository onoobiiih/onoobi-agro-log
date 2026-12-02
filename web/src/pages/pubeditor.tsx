// Central de Publicidade — editor de campanhas e comunicados: conteúdo, narração, duração, botões, editor visual
// com modelos, agenda, público, promoção e pré-visualização em celular, tablet e computador (+ teste na própria tela).
import { useEffect, useMemo, useState } from 'react';
import { PiArrowDown, PiArrowUp, PiDesktop, PiDeviceMobile, PiDeviceTablet, PiFloppyDisk, PiFlask, PiImage, PiMicrophone, PiMusicNotes, PiPaperPlaneTilt, PiPlay, PiPlus, PiStop, PiTrash, PiX } from 'react-icons/pi';
import { ANIMACOES, FORMATOS, MODELOS, NIVEIS, SEGMENTOS, fmtDur } from '../../../shared/campaign';
import { linkInfo, PLATFORM_LABEL } from '../../../shared/links';
import { AdView, adTotal } from '../adview';
import { api, go, useAction, useApi } from '../lib';
import { mediaSrc } from '../media';
import { Alert, Badge, Card, Field, Loading, Modal } from '../ui';
import { MediaPicker, MediaThumb } from './publib';

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const ELEMENTOS: Record<string, string> = { logo: 'Logomarca', midia: 'Mídia (imagem, vídeo, PDF ou link)', titulo: 'Título', texto: 'Texto', contagem: 'Contagem regressiva', botoes: 'Promoção e botões', qr: 'QR Code' };
const BOTOES_PRONTOS: [string, string][] = [['Acessar Instagram', 'https://www.instagram.com/'], ['Conhecer patrocinador', 'https://'], ['Acessar site oficial', 'https://'], ['Assistir vídeo completo', 'https://www.youtube.com/'],
  ['Entrar no Discord', 'https://discord.gg/'], ['Falar pelo WhatsApp', 'https://wa.me/55'], ['Comprar agora', 'https://'], ['Participar do sorteio', ''], ['Baixar arquivo', ''], ['Saiba mais', 'https://'],
  ['Acessar promoção', 'https://'], ['Resgatar benefício', '']];

export const EMPTY = (tipo: 'publicidade' | 'comunicado' = 'publicidade'): any => ({
  tipo, nivel: tipo === 'comunicado' ? 'informativo' : null, title: '', body: '', formato: 'janela', push: false, notificar: tipo === 'comunicado', na_central: true,
  media_id: null, extra_media: [], link_url: '', narration_id: null,
  audio: { volume_narracao: 1, volume_video: 0.25, modo: 'abaixar', atraso_s: 0, musica_id: null, musica_autorizada: false, volume_musica: 0.15, usar_mixado: false, mixado_id: null },
  captions: [], pdf: { pagina: null, sequencia: false, segundos_pagina: 8, ate_pagina: null, download: true, compartilhar: false }, buttons: [], qr: false,
  design: { modelo: tipo === 'comunicado' ? 'comunicado' : 'comercial', ...MODELOS[tipo === 'comunicado' ? 'comunicado' : 'comercial'], saida: 'suave', layout: 'midia_topo', orientacao: 'auto', alinhamento: 'centro',
            transparencia: 0, escurecer: 35, tamanho_titulo: 28, logo_id: null, contagem_ate: null, contagem_texto: '', ordem: ['logo', 'midia', 'titulo', 'texto', 'contagem', 'botoes', 'qr'] },
  duracao: { segundos: 10, video_modo: 'completo', trecho_ini: 0, trecho_fim: null, fechar_apos_s: 5, autoplay: true, repetir: false, som_inicial: 'ligado' },
  frequencia: { modo: 'uma_vez', intervalo_min: null, limite_diario: null, limite_total: null },
  agenda: { dias: [], hora_ini: null, hora_fim: null, fuso: 'America/Sao_Paulo' }, publico: { todos: true, segmentos: [], orgs: [], usuarios: [] },
  promo: {}, starts_at: null, ends_at: null, prioridade: tipo === 'comunicado' ? 7 : 5, requer_confirmacao: false, fixado: false, sponsor_id: null, contract_id: null,
});

const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);

/** Monta o formato de exibição a partir do que está no editor (para a pré-visualização). */
function localDisplay(s: any, cache: Record<string, any>): any {
  const md = (id: string | null) => {
    const f = id ? cache[id] : null;
    if (!f) return null;
    const pages = (f.derivados ?? []).filter((x: any) => x.role === 'pagina').sort((a: any, b: any) => a.page_no - b.page_no).map((x: any) => `/media/${x.id}`);
    const poster = (f.derivados ?? []).find((x: any) => x.role === 'poster')?.id ?? f.poster_id;
    return { id: f.id, kind: f.kind, url: `/media/${f.id}`, original_url: `/media/${f.id}`, poster: poster ? `/media/${poster}` : null, duration_s: f.duration_s, paginas: pages, processing: f.processing, name: f.name };
  };
  const li = s.link_url ? linkInfo(s.link_url) : null;
  const main = s.audio?.usar_mixado && s.audio?.mixado_id ? md(s.audio.mixado_id) : md(s.media_id);
  return {
    id: s.id ?? 'previa', tipo: s.tipo, nivel: s.nivel, nivel_info: s.nivel ? NIVEIS[s.nivel as keyof typeof NIVEIS] : null, title: s.title || 'Título da publicação', body: s.body,
    formato: s.formato, bloqueia: FORMATOS[s.formato as keyof typeof FORMATOS]?.bloqueia, midia: main, extras: (s.extra_media ?? []).map(md).filter(Boolean),
    link: li && !('erro' in li) ? li : null, narracao: s.narration_id ? { ...md(s.narration_id), ...s.audio } : null,
    audio: { ...s.audio, musica: md(s.audio?.musica_id), usando_mixado: !!(s.audio?.usar_mixado && s.audio?.mixado_id) }, legendas: s.captions, pdf: s.pdf, botoes: s.buttons, qr: s.qr,
    design: { ...s.design, logo: s.design?.logo_id ? `/media/${s.design.logo_id}` : null }, duracao: s.duracao, requer_confirmacao: s.requer_confirmacao, fixado: s.fixado,
    promo: s.promo?.tipo ? { ...s.promo, resgates: 0 } : null, patrocinador: null, teste: true,
  };
}

function Section({ title, children, open = false }: { title: string; children: any; open?: boolean }) {
  return <details className="pe-sec" open={open}><summary>{title}</summary><div className="pe-body">{children}</div></details>;
}
function Num({ v, on, min, max, step = 1, w = 90 }: { v: any; on: (n: number | null) => void; min?: number; max?: number; step?: number; w?: number }) {
  return <input className="input" style={{ width: w }} type="number" inputMode="decimal" min={min} max={max} step={step} value={v ?? ''} onChange={(e) => on(e.target.value === '' ? null : Number(e.target.value))} />;
}

export function CampaignEditor({ id, tipo = 'publicidade' }: { id: string | null; tipo?: 'publicidade' | 'comunicado' }) {
  const [s, setS] = useState<any>(null);
  const [cache, setCache] = useState<Record<string, any>>({});
  const [pick, setPick] = useState<null | { field: string; kinds: any[]; title: string; categoria?: string }>(null);
  const [device, setDevice] = useState<'celular' | 'tablet' | 'computador'>('celular');
  const [playing, setPlaying] = useState(false);
  const [publishAsk, setPublishAsk] = useState(false);
  const [aud, setAud] = useState<any>(null);
  const [alvoQ, setAlvoQ] = useState('');
  const { run, busy } = useAction();
  const { data: sp } = useApi<any>('/api/pub/sponsors');
  const { data: contracts } = useApi<any[]>('/api/pub/contracts');
  const { data: alvos } = useApi<any>(alvoQ.length >= 2 ? `/api/pub/alvos?q=${encodeURIComponent(alvoQ)}` : null, [alvoQ]);
  const [names, setNames] = useState<Record<string, string>>({});

  const loadMedia = async (ids: (string | null | undefined)[]) => {
    const want = [...new Set(ids.filter(Boolean) as string[])].filter((x) => !cache[x]);
    if (!want.length) return;
    const got = await Promise.all(want.map((x) => api<any>(`/api/admin/media/${x}`).catch(() => null)));
    setCache((c) => ({ ...c, ...Object.fromEntries(got.filter(Boolean).map((f: any) => [f.id, f])) }));
  };
  useEffect(() => {
    (async () => {
      if (!id) { setS(EMPTY(tipo)); return; }
      const c = await api<any>(`/api/pub/campaigns/${id}`);
      const base = EMPTY(c.tipo);
      const st = { ...base, ...c, link_url: c.link_url ?? '', audio: { ...base.audio, ...c.audio }, pdf: { ...base.pdf, ...c.pdf }, design: { ...base.design, ...c.design },
                   duracao: { ...base.duracao, ...c.duracao }, frequencia: { ...base.frequencia, ...c.frequencia }, agenda: { ...base.agenda, ...c.agenda }, publico: { ...base.publico, ...c.publico }, promo: c.promo ?? {} };
      setS(st);
      loadMedia([c.media_id, c.narration_id, c.design?.logo_id, c.audio?.musica_id, c.audio?.mixado_id, c.promo?.regulamento_pdf_id, ...(c.extra_media ?? [])]);
    })().catch(() => setS(EMPTY(tipo)));
  }, [id]);
  // páginas de PDF e capas de vídeo chegam depois (processamento em segundo plano)
  useEffect(() => {
    const on = (e: Event) => { const m = (e as CustomEvent).detail; if (m?.type === 'media_job' && m.status === 'pronto' && cache[m.media_id]) api<any>(`/api/admin/media/${m.media_id}`).then((f) => setCache((c) => ({ ...c, [f.id]: f }))).catch(() => {}); };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, [cache]);
  const preview = useMemo(() => (s ? localDisplay(s, cache) : null), [s, cache]);
  if (!s) return <Loading />;

  const set = (patch: any) => setS((x: any) => ({ ...x, ...patch }));
  const sub = (k: string, patch: any) => setS((x: any) => ({ ...x, [k]: { ...x[k], ...patch } }));
  const li = s.link_url ? linkInfo(s.link_url) : null;
  const main = s.media_id ? cache[s.media_id] : null;
  const mixados = (main?.derivados ?? []).filter((x: any) => x.role === 'mixado');
  const isCom = s.tipo === 'comunicado';
  const body = () => ({ ...s, link_url: s.link_url || null, id: undefined, status: undefined, preview: undefined });
  const save = async () => {
    if (s.id) { await api(`/api/pub/campaigns/${s.id}`, { method: 'PUT', body: body() }); return s.id as string; }
    const r = await api<any>('/api/pub/campaigns', { body: body() });
    set({ id: r.id, status: 'rascunho' });
    history.replaceState(null, '', `#/publicidade/${isCom ? 'comunicados' : 'campanhas'}/${r.id}`);
    return r.id as string;
  };
  const picked = (f: any) => {
    if (!pick) return;
    setCache((c) => ({ ...c, [f.id]: f }));
    loadMedia([f.id]);
    const [k, sk] = pick.field.split('.');
    if (k === 'extra_media') set({ extra_media: [...s.extra_media, f.id].slice(0, 10) });
    else if (sk) sub(k, { [sk]: f.id });
    else set({ [k]: f.id, ...(k === 'narration_id' && f.captions?.length ? { captions: f.captions } : {}) });
    setPick(null);
  };
  const total = preview ? adTotal(preview, main?.duration_s) : 10;
  const ordem: string[] = s.design.ordem;
  const move = (i: number, d: number) => { const o = [...ordem]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; sub('design', { ordem: o }); };
  const pubList = s.publico;
  const preAud = () => run(() => api<any>('/api/pub/publico/previa', { body: { publico: s.publico } })).then((r) => r && setAud(r));

  return (
    <div className="pe">
      <div className="pe-form">
        <div className="row between wrap" style={{ gap: 8 }}>
          <h2 style={{ margin: 0 }}>{s.id ? 'Editar' : 'Nova'} {isCom ? 'comunicado oficial' : 'campanha'}</h2>
          {s.status && <Badge k={s.status === 'ativa' ? 'ativo' : undefined}>{s.status}</Badge>}
        </div>

        <Section title="1. Tipo, formato e texto" open>
          <div className="form-grid">
            <Field label="Tipo"><select className="input" value={s.tipo} onChange={(e) => set({ tipo: e.target.value, nivel: e.target.value === 'comunicado' ? s.nivel ?? 'informativo' : null })}>
              <option value="publicidade">Publicidade comercial</option><option value="comunicado">Comunicado oficial</option></select></Field>
            {isCom && <Field label="Importância"><select className="input" value={s.nivel ?? 'informativo'} onChange={(e) => set({ nivel: e.target.value })}>{Object.entries(NIVEIS).map(([k, n]) => <option key={k} value={k}>{n.label}</option>)}</select></Field>}
            <Field label="Prioridade na fila (1–10)"><Num v={s.prioridade} min={1} max={10} on={(n) => set({ prioridade: n ?? 5 })} /></Field>
          </div>
          <Field label="Como aparece">
            <div className="pe-formats">{Object.entries(FORMATOS).map(([k, f]) => (
              <button key={k} type="button" className={`pe-fmt ${s.formato === k ? 'on' : ''}`} onClick={() => set({ formato: k })}><i className={`ic-${k}`} /><span>{f.label}</span></button>))}</div>
          </Field>
          <Field label="Título"><input className="input" maxLength={140} value={s.title} onChange={(e) => set({ title: e.target.value })} placeholder={isCom ? 'Ex.: Manutenção programada hoje às 22h' : 'Ex.: Nova plantadeira com 10% de desconto'} /></Field>
          <Field label="Texto"><textarea className="input" rows={3} maxLength={4000} value={s.body ?? ''} onChange={(e) => set({ body: e.target.value })} /></Field>
          <div className="row wrap" style={{ gap: 14 }}>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.notificar} onChange={(e) => set({ notificar: e.target.checked })} /> Notificação interna (sininho)</label>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.push} onChange={(e) => set({ push: e.target.checked })} /> Notificação push no celular</label>
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.na_central} onChange={(e) => set({ na_central: e.target.checked })} /> Fica na Central de Novidades</label>
            {isCom && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.requer_confirmacao} onChange={(e) => set({ requer_confirmacao: e.target.checked })} /> Pedir confirmação de leitura</label>}
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.fixado} onChange={(e) => set({ fixado: e.target.checked })} /> Fixar no topo</label>
          </div>
        </Section>

        <Section title="2. Conteúdo: imagem, vídeo, PDF ou link" open>
          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
            {main ? <><MediaThumb f={{ ...main, poster_id: (main.derivados ?? []).find((x: any) => x.role === 'poster')?.id, capa_pdf_id: (main.derivados ?? []).find((x: any) => x.role === 'pagina' && x.page_no === 1)?.id }} />
              <span className="small">{main.name}{main.duration_s ? ` · ${fmtDur(main.duration_s)}` : ''}{main.pages ? ` · ${main.pages} páginas` : ''}</span>
              <button className="icon-btn" onClick={() => set({ media_id: null })} aria-label="Remover"><PiX /></button></> : null}
            <button className="btn ghost sm" onClick={() => setPick({ field: 'media_id', kinds: ['imagem', 'video', 'pdf', 'audio'], title: 'Mídia principal', categoria: 'campanha' })}><PiImage /> {main ? 'Trocar' : 'Foto, GIF, vídeo, PDF ou áudio'}</button>
          </div>
          <Field label="Ou link (YouTube, Instagram, Facebook, TikTok ou site)" hint={li ? ('erro' in li ? <span style={{ color: 'var(--vermelho)' }}>{li.erro}</span>
            : <>{PLATFORM_LABEL[li.platform]} · {li.embed ? 'toca dentro do app pelo player oficial' : 'aparece como prévia com botão para abrir o original'}</>) : 'Com mídia e link, o link vira prévia/botão.'}>
            <input className="input" value={s.link_url} onChange={(e) => set({ link_url: e.target.value.trim() })} placeholder="https://" inputMode="url" />
          </Field>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <span className="small">Mais mídias (galeria):</span>
            {s.extra_media.map((x: string) => cache[x] ? <span key={x} className="row" style={{ gap: 2 }}><MediaThumb f={cache[x]} size={44} /><button className="icon-btn" onClick={() => set({ extra_media: s.extra_media.filter((y: string) => y !== x) })} aria-label="Remover"><PiX /></button></span> : null)}
            <button className="btn ghost sm" onClick={() => setPick({ field: 'extra_media', kinds: ['imagem', 'video', 'pdf'], title: 'Adicionar à galeria', categoria: 'campanha' })}><PiPlus /> Adicionar</button>
          </div>
          {main?.kind === 'pdf' && (
            <div className="form-grid">
              <Field label="Mostrar a partir da página"><Num v={s.pdf.pagina} min={1} on={(n) => sub('pdf', { pagina: n })} /></Field>
              <Field label="Até a página"><Num v={s.pdf.ate_pagina} min={1} on={(n) => sub('pdf', { ate_pagina: n })} /></Field>
              <Field label="Passar as páginas sozinho"><select className="input" value={s.pdf.sequencia ? '1' : ''} onChange={(e) => sub('pdf', { sequencia: !!e.target.value })}><option value="">Não (pessoa navega)</option><option value="1">Sim</option></select></Field>
              {s.pdf.sequencia && <Field label="Segundos por página"><Num v={s.pdf.segundos_pagina} min={2} max={300} on={(n) => sub('pdf', { segundos_pagina: n ?? 8 })} /></Field>}
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.pdf.download} onChange={(e) => sub('pdf', { download: e.target.checked })} /> Permitir baixar</label>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.pdf.compartilhar} onChange={(e) => sub('pdf', { compartilhar: e.target.checked })} /> Permitir compartilhar</label>
            </div>
          )}
        </Section>

        <Section title="3. Narração, música e legendas">
          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
            <button className="btn ghost sm" onClick={() => setPick({ field: 'narration_id', kinds: ['audio'], title: 'Narração (gravar ou escolher)', categoria: 'campanha' })}><PiMicrophone /> {s.narration_id ? 'Trocar narração' : 'Gravar ou escolher narração'}</button>
            {s.narration_id && cache[s.narration_id] && <><audio src={mediaSrc(`/media/${s.narration_id}`)} controls style={{ height: 34 }} /><button className="icon-btn" onClick={() => set({ narration_id: null })} aria-label="Remover"><PiX /></button></>}
          </div>
          {s.narration_id && (
            <div className="form-grid">
              <Field label="Começar a narração em (s)"><Num v={s.audio.atraso_s} min={0} step={0.5} on={(n) => sub('audio', { atraso_s: n ?? 0 })} /></Field>
              <Field label={`Volume da narração: ${Math.round(s.audio.volume_narracao * 100)}%`}><input type="range" min={0} max={2} step={0.05} value={s.audio.volume_narracao} onChange={(e) => sub('audio', { volume_narracao: Number(e.target.value) })} /></Field>
              {main?.kind === 'video' && <Field label="Som original do vídeo"><select className="input" value={s.audio.modo} onChange={(e) => sub('audio', { modo: e.target.value })}>
                <option value="abaixar">Abaixar durante a narração</option><option value="substituir">Substituir (vídeo mudo)</option><option value="misturar">Manter no mesmo volume</option></select></Field>}
              {main?.kind === 'video' && s.audio.modo === 'abaixar' && <Field label={`Volume do vídeo durante a narração: ${Math.round(s.audio.volume_video * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={s.audio.volume_video} onChange={(e) => sub('audio', { volume_video: Number(e.target.value) })} /></Field>}
            </div>
          )}
          {mixados.length > 0 && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.audio.usar_mixado} onChange={(e) => sub('audio', { usar_mixado: e.target.checked, mixado_id: e.target.checked ? mixados[0].id : null })} /> Usar a versão do vídeo já narrada (gerada na biblioteca)</label>}
          <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
            <button className="btn ghost sm" onClick={() => setPick({ field: 'audio.musica_id', kinds: ['audio'], title: 'Música de fundo autorizada', categoria: 'musica' })}><PiMusicNotes /> {s.audio.musica_id ? 'Trocar música' : 'Música de fundo'}</button>
            {s.audio.musica_id && <>
              <Field label={`Volume da música: ${Math.round(s.audio.volume_musica * 100)}%`}><input type="range" min={0} max={1} step={0.05} value={s.audio.volume_musica} onChange={(e) => sub('audio', { volume_musica: Number(e.target.value) })} /></Field>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.audio.musica_autorizada} onChange={(e) => sub('audio', { musica_autorizada: e.target.checked })} /> Tenho autorização para usar esta música</label>
              <button className="icon-btn" onClick={() => sub('audio', { musica_id: null, musica_autorizada: false })} aria-label="Remover música"><PiX /></button></>}
          </div>
          <Field label={`Legendas (${s.captions.length})`} hint="Geradas na gravação (quando o navegador reconhece fala) ou escritas aqui. Tempo em segundos a partir do início da narração.">
            <div className="stack" style={{ gap: 4 }}>
              {s.captions.map((c: any, i: number) => (
                <div key={i} className="row" style={{ gap: 4 }}>
                  <Num w={64} v={c.ini} step={0.1} on={(n) => set({ captions: s.captions.map((x: any, j: number) => (j === i ? { ...x, ini: n ?? 0 } : x)) })} />
                  <Num w={64} v={c.fim} step={0.1} on={(n) => set({ captions: s.captions.map((x: any, j: number) => (j === i ? { ...x, fim: n ?? 0 } : x)) })} />
                  <input className="input" style={{ flex: 1 }} value={c.texto} maxLength={200} onChange={(e) => set({ captions: s.captions.map((x: any, j: number) => (j === i ? { ...x, texto: e.target.value } : x)) })} />
                  <button className="icon-btn" onClick={() => set({ captions: s.captions.filter((_: any, j: number) => j !== i) })} aria-label="Remover"><PiTrash /></button>
                </div>
              ))}
              <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => { const last = s.captions[s.captions.length - 1]; set({ captions: [...s.captions, { ini: last?.fim ?? 0, fim: (last?.fim ?? 0) + 3, texto: '' }] }); }}><PiPlus /> Legenda</button>
            </div>
          </Field>
        </Section>

        <Section title="4. Tempo na tela e vídeo">
          <Field label="Tempo na tela (imagem, texto e PDF)">
            <div className="row wrap" style={{ gap: 6 }}>{[5, 10, 15, 30, 60].map((n) => <button key={n} type="button" className={`chip ${s.duracao.segundos === n ? 'on' : ''}`} onClick={() => sub('duracao', { segundos: n })}>{n} s</button>)}
              <Num v={s.duracao.segundos} min={1} max={3600} on={(n) => sub('duracao', { segundos: n ?? 10 })} /> <span className="small">s</span></div>
          </Field>
          {main?.kind === 'video' && (
            <div className="form-grid">
              <Field label={`Vídeo (${fmtDur(main.duration_s)} detectados)`}><select className="input" value={s.duracao.video_modo} onChange={(e) => sub('duracao', { video_modo: e.target.value })}><option value="completo">Reproduzir completo</option><option value="trecho">Só um trecho</option></select></Field>
              {s.duracao.video_modo === 'trecho' && <><Field label="Do segundo"><Num v={s.duracao.trecho_ini} min={0} step={0.5} on={(n) => sub('duracao', { trecho_ini: n ?? 0 })} /></Field>
                <Field label="Até o segundo"><Num v={s.duracao.trecho_fim} min={0.5} step={0.5} on={(n) => sub('duracao', { trecho_fim: n })} /></Field></>}
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.duracao.autoplay} onChange={(e) => sub('duracao', { autoplay: e.target.checked })} /> Tocar sozinho</label>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.duracao.repetir} onChange={(e) => sub('duracao', { repetir: e.target.checked })} /> Repetir</label>
            </div>
          )}
          <div className="form-grid">
            <Field label="Liberar o botão de fechar depois de (s)"><Num v={s.duracao.fechar_apos_s} min={0} max={600} on={(n) => sub('duracao', { fechar_apos_s: n ?? 0 })} /></Field>
            <Field label="Som ao abrir"><select className="input" value={s.duracao.som_inicial} onChange={(e) => sub('duracao', { som_inicial: e.target.value })}><option value="ligado">Ligado (se o aparelho permitir)</option><option value="mudo">Começar mudo</option></select></Field>
          </div>
          <div className="small muted">Tempo total desta publicação: <b>{fmtDur(total)}</b>. Links externos seguem as regras de cada plataforma (alguns vídeos só tocam depois de um toque).</div>
        </Section>

        <Section title="5. Botões, links e QR Code">
          <div className="stack" style={{ gap: 8 }}>
            {s.buttons.map((b: any, i: number) => {
              const upd = (p: any) => set({ buttons: s.buttons.map((x: any, j: number) => (j === i ? { ...x, ...p } : x)) });
              const bl = b.acao === 'link' && b.url ? linkInfo(b.url) : null;
              return (
                <div key={i} className="pe-btnrow">
                  <input className="input" placeholder="Texto do botão" maxLength={40} value={b.texto} onChange={(e) => upd({ texto: e.target.value })} />
                  <select className="input" value={b.acao} onChange={(e) => upd({ acao: e.target.value })}><option value="link">Abrir link</option><option value="resgatar">Resgatar promoção</option><option value="participar">Participar do sorteio</option><option value="pdf">Abrir/baixar PDF</option></select>
                  {b.acao === 'link' && <input className="input" placeholder="https://" value={b.url ?? ''} onChange={(e) => upd({ url: e.target.value.trim() })} inputMode="url" />}
                  <select className="input" value={b.estilo} onChange={(e) => upd({ estilo: e.target.value })}><option value="primario">Destaque</option><option value="secundario">Secundário</option><option value="contorno">Contorno</option><option value="claro">Claro</option></select>
                  <input type="color" value={b.cor ?? s.design.destaque} onChange={(e) => upd({ cor: e.target.value })} aria-label="Cor do botão" />
                  <label className="row tiny" style={{ gap: 4 }}><input type="checkbox" checked={b.ao_final} onChange={(e) => upd({ ao_final: e.target.checked })} /> só no fim</label>
                  <button className="icon-btn" onClick={() => set({ buttons: s.buttons.filter((_: any, j: number) => j !== i) })} aria-label="Remover"><PiTrash /></button>
                  {bl && 'erro' in bl && <span className="tiny" style={{ color: 'var(--vermelho)' }}>{bl.erro}</span>}
                </div>
              );
            })}
            {s.buttons.length < 6 && (
              <div className="row wrap" style={{ gap: 6 }}>
                <select className="input sm" value="" onChange={(e) => { const p = BOTOES_PRONTOS[Number(e.target.value)]; if (!p) return; const acao = p[0].includes('sorteio') ? 'participar' : p[0].includes('benefício') ? 'resgatar' : p[0] === 'Baixar arquivo' ? 'pdf' : 'link';
                  set({ buttons: [...s.buttons, { texto: p[0], url: p[1], acao, estilo: 'primario', cor: null, posicao: 'abaixo', ao_final: false }] }); }}>
                  <option value="">+ Botão pronto…</option>{BOTOES_PRONTOS.map(([t], i) => <option key={t} value={i}>{t}</option>)}</select>
                <button className="btn ghost sm" onClick={() => set({ buttons: [...s.buttons, { texto: 'Saiba mais', url: 'https://', acao: 'link', estilo: 'primario', cor: null, posicao: 'abaixo', ao_final: false }] })}><PiPlus /> Botão</button>
              </div>
            )}
            <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={s.qr} onChange={(e) => set({ qr: e.target.checked })} /> Mostrar QR Code do link (para abrir no celular a partir do computador)</label>
          </div>
        </Section>

        <Section title="6. Visual (editor)">
          <Field label="Modelo pronto">
            <div className="pe-models">{Object.entries(MODELOS).map(([k, m]) => (
              <button key={k} type="button" className={`pe-model ${s.design.modelo === k ? 'on' : ''}`} style={{ background: `linear-gradient(160deg, ${m.fundo}, ${m.fundo2})`, color: m.texto }}
                onClick={() => sub('design', { modelo: k, fundo: m.fundo, fundo2: m.fundo2, texto: m.texto, destaque: m.destaque, animacao: m.animacao })}><b>{m.label}</b><i style={{ background: m.destaque }} /></button>))}</div>
          </Field>
          <div className="form-grid">
            {([['fundo', 'Fundo'], ['fundo2', 'Fundo (degradê)'], ['texto', 'Texto'], ['destaque', 'Destaque']] as [string, string][]).map(([k, l]) => (
              <Field key={k} label={l}><input type="color" value={s.design[k]} onChange={(e) => sub('design', { [k]: e.target.value })} /></Field>))}
            <Field label="Layout"><select className="input" value={s.design.layout} onChange={(e) => sub('design', { layout: e.target.value })}><option value="midia_topo">Mídia em cima</option><option value="midia_fundo">Mídia no fundo</option><option value="midia_lado">Mídia ao lado (telas largas)</option><option value="so_texto">Só texto</option></select></Field>
            <Field label="Formato"><select className="input" value={s.design.orientacao} onChange={(e) => sub('design', { orientacao: e.target.value })}><option value="auto">Automático</option><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select></Field>
            <Field label="Alinhamento"><select className="input" value={s.design.alinhamento} onChange={(e) => sub('design', { alinhamento: e.target.value })}><option value="esquerda">Esquerda</option><option value="centro">Centro</option><option value="direita">Direita</option></select></Field>
            <Field label={`Tamanho do título: ${s.design.tamanho_titulo}px`}><input type="range" min={14} max={72} value={s.design.tamanho_titulo} onChange={(e) => sub('design', { tamanho_titulo: Number(e.target.value) })} /></Field>
            <Field label={`Transparência do fundo: ${s.design.transparencia}%`}><input type="range" min={0} max={90} value={s.design.transparencia} onChange={(e) => sub('design', { transparencia: Number(e.target.value) })} /></Field>
            {s.design.layout === 'midia_fundo' && <Field label={`Escurecer a imagem: ${s.design.escurecer}%`}><input type="range" min={0} max={90} value={s.design.escurecer} onChange={(e) => sub('design', { escurecer: Number(e.target.value) })} /></Field>}
            <Field label="Animação de entrada"><select className="input" value={s.design.animacao} onChange={(e) => sub('design', { animacao: e.target.value })}>{Object.entries(ANIMACOES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Animação de saída"><select className="input" value={s.design.saida} onChange={(e) => sub('design', { saida: e.target.value })}>{Object.entries(ANIMACOES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Contagem regressiva até"><input className="input" type="datetime-local" value={toLocal(s.design.contagem_ate)} onChange={(e) => sub('design', { contagem_ate: fromLocal(e.target.value) })} /></Field>
            {s.design.contagem_ate && <Field label="Texto da contagem"><input className="input" maxLength={60} value={s.design.contagem_texto ?? ''} onChange={(e) => sub('design', { contagem_texto: e.target.value })} placeholder="Ex.: A promoção termina em" /></Field>}
          </div>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <button className="btn ghost sm" onClick={() => setPick({ field: 'design.logo_id', kinds: ['imagem'], title: 'Logomarca', categoria: 'logomarca' })}><PiImage /> {s.design.logo_id ? 'Trocar logomarca' : 'Logomarca'}</button>
            {s.design.logo_id && <><img src={mediaSrc(`/media/${s.design.logo_id}`)} alt="" style={{ height: 34 }} /><button className="icon-btn" onClick={() => sub('design', { logo_id: null })} aria-label="Remover"><PiX /></button></>}
          </div>
          <Field label="Posição dos elementos">
            <div className="stack" style={{ gap: 2 }}>{ordem.map((k, i) => (
              <div key={k} className="row small" style={{ gap: 6 }}><button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir"><PiArrowUp /></button>
                <button className="icon-btn" disabled={i === ordem.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><PiArrowDown /></button>{ELEMENTOS[k]}</div>))}</div>
          </Field>
        </Section>

        <Section title="7. Agenda e frequência">
          <div className="form-grid">
            <Field label="Começa em (vazio = ao publicar)"><input className="input" type="datetime-local" value={toLocal(s.starts_at)} onChange={(e) => set({ starts_at: fromLocal(e.target.value) })} /></Field>
            <Field label="Termina em (vazio = até encerrar)"><input className="input" type="datetime-local" value={toLocal(s.ends_at)} onChange={(e) => set({ ends_at: fromLocal(e.target.value) })} /></Field>
            <Field label="Das (hora)"><input className="input" type="time" value={s.agenda.hora_ini ?? ''} onChange={(e) => sub('agenda', { hora_ini: e.target.value || null })} /></Field>
            <Field label="Até (hora)"><input className="input" type="time" value={s.agenda.hora_fim ?? ''} onChange={(e) => sub('agenda', { hora_fim: e.target.value || null })} /></Field>
            <Field label="Fuso horário"><select className="input" value={s.agenda.fuso} onChange={(e) => sub('agenda', { fuso: e.target.value })}>
              {['America/Sao_Paulo', 'America/Manaus', 'America/Cuiaba', 'America/Rio_Branco', 'America/Noronha', 'America/New_York', 'Europe/Lisbon', 'UTC'].map((z) => <option key={z}>{z}</option>)}</select></Field>
          </div>
          <Field label="Dias da semana (nenhum marcado = todos)">
            <div className="row wrap" style={{ gap: 6 }}>{DIAS.map((d, i) => <button key={d} type="button" className={`chip ${s.agenda.dias.includes(i) ? 'on' : ''}`} onClick={() => sub('agenda', { dias: s.agenda.dias.includes(i) ? s.agenda.dias.filter((x: number) => x !== i) : [...s.agenda.dias, i] })}>{d}</button>)}</div>
          </Field>
          <div className="form-grid">
            <Field label="Frequência por pessoa"><select className="input" value={s.frequencia.modo} onChange={(e) => sub('frequencia', { modo: e.target.value })}><option value="uma_vez">Uma vez só</option><option value="todo_acesso">Em todo acesso ao app</option><option value="intervalo">A cada intervalo</option></select></Field>
            {s.frequencia.modo === 'intervalo' && <Field label="Intervalo (minutos)"><Num v={s.frequencia.intervalo_min} min={1} on={(n) => sub('frequencia', { intervalo_min: n })} /></Field>}
            {s.frequencia.modo !== 'uma_vez' && <Field label="Limite por dia (por pessoa)"><Num v={s.frequencia.limite_diario} min={1} max={100} on={(n) => sub('frequencia', { limite_diario: n })} /></Field>}
            {s.frequencia.modo !== 'uma_vez' && <Field label="Limite total (por pessoa)"><Num v={s.frequencia.limite_total} min={1} on={(n) => sub('frequencia', { limite_total: n })} /></Field>}
          </div>
          <div className="tiny muted">Exemplo: patrocinador todos os dias das 18:00 às 23:00 por 15 dias, até 2 vezes por dia por pessoa → início/fim de 15 dias, horário 18:00–23:00, “A cada intervalo” de 60 min e limite por dia 2.</div>
        </Section>

        <Section title="8. Público">
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!pubList.todos} onChange={(e) => sub('publico', { todos: e.target.checked })} /> Todos os usuários</label>
          {!pubList.todos && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row wrap" style={{ gap: 6 }}>{Object.entries(SEGMENTOS).map(([k, l]) => (
                <button key={k} type="button" className={`chip ${(pubList.segmentos ?? []).includes(k) ? 'on' : ''}`} onClick={() => sub('publico', { segmentos: (pubList.segmentos ?? []).includes(k) ? pubList.segmentos.filter((x: string) => x !== k) : [...(pubList.segmentos ?? []), k] })}>{l}</button>))}</div>
              <Field label="Empresas ou pessoas específicas">
                <input className="input" placeholder="Digite um nome (2 letras ou mais)" value={alvoQ} onChange={(e) => setAlvoQ(e.target.value)} />
                {alvos && (
                  <div className="row wrap" style={{ gap: 4, marginTop: 4 }}>
                    {alvos.empresas.map((o: any) => <button key={o.id} type="button" className="chip" onClick={() => { setNames((n) => ({ ...n, [o.id]: o.name })); sub('publico', { orgs: [...new Set([...(pubList.orgs ?? []), o.id])] }); }}>🏢 {o.name}</button>)}
                    {alvos.usuarios.map((u: any) => <button key={u.id} type="button" className="chip" onClick={() => { setNames((n) => ({ ...n, [u.id]: u.name })); sub('publico', { usuarios: [...new Set([...(pubList.usuarios ?? []), u.id])] }); }}>👤 {u.name}</button>)}
                  </div>
                )}
              </Field>
              <div className="row wrap" style={{ gap: 4 }}>
                {(pubList.orgs ?? []).map((x: string) => <span key={x} className="chip on" onClick={() => sub('publico', { orgs: pubList.orgs.filter((y: string) => y !== x) })}>🏢 {names[x] ?? 'empresa'} ✕</span>)}
                {(pubList.usuarios ?? []).map((x: string) => <span key={x} className="chip on" onClick={() => sub('publico', { usuarios: pubList.usuarios.filter((y: string) => y !== x) })}>👤 {names[x] ?? 'pessoa'} ✕</span>)}
              </div>
            </div>
          )}
          <div className="form-grid">
            <Field label="Só novos usuários (cadastro nos últimos N dias)"><Num v={pubList.novos_dias} min={1} on={(n) => sub('publico', { novos_dias: n })} /></Field>
            <Field label="Só ativos (usaram nos últimos N dias)"><Num v={pubList.ativos_dias} min={1} on={(n) => sub('publico', { ativos_dias: n })} /></Field>
            <Field label="Só inativos (sem usar há N dias)"><Num v={pubList.inativos_dias} min={1} on={(n) => sub('publico', { inativos_dias: n })} /></Field>
          </div>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <button className="btn ghost sm" onClick={preAud} disabled={busy}>Quantas pessoas recebem?</button>
            {aud && <span className="small"><b>{aud.total}</b> de {aud.de} pessoas · {aud.com_push} com push ativo · {aud.por_categoria.map((c: any) => `${c.label}: ${c.n}`).join(', ')}</span>}
          </div>
        </Section>

        <Section title="9. Promoção, patrocinador e contrato">
          <div className="form-grid">
            <Field label="Promoção"><select className="input" value={s.promo?.tipo ?? ''} onChange={(e) => set({ promo: e.target.value ? { ...s.promo, tipo: e.target.value } : {} })}>
              <option value="">Nenhuma</option><option value="cupom">Cupom de desconto</option><option value="codigo">Código promocional</option><option value="beneficio">Benefício</option>
              <option value="recompensa">Recompensa em ONC</option><option value="sorteio">Sorteio</option><option value="participacao">Campanha de participação</option></select></Field>
            {['cupom', 'codigo', 'beneficio'].includes(s.promo?.tipo) && <Field label="Código / cupom"><input className="input" maxLength={40} value={s.promo.codigo ?? ''} onChange={(e) => sub('promo', { codigo: e.target.value })} /></Field>}
            {s.promo?.tipo === 'recompensa' && <Field label="ONC por pessoa"><Num v={s.promo.recompensa_onc} min={1} on={(n) => sub('promo', { recompensa_onc: n })} /></Field>}
            {s.promo?.tipo && <Field label="Limite de resgates/participações"><Num v={s.promo.limite} min={1} on={(n) => sub('promo', { limite: n })} /></Field>}
            {s.promo?.tipo && <Field label="Válido até"><input className="input" type="datetime-local" value={toLocal(s.promo.validade ?? null)} onChange={(e) => sub('promo', { validade: fromLocal(e.target.value) })} /></Field>}
            {s.promo?.tipo === 'sorteio' && <Field label="Data do sorteio"><input className="input" type="datetime-local" value={toLocal(s.promo.sorteio_data ?? null)} onChange={(e) => sub('promo', { sorteio_data: fromLocal(e.target.value) })} /></Field>}
          </div>
          {s.promo?.tipo && <Field label="Texto da promoção"><input className="input" maxLength={600} value={s.promo.texto ?? ''} onChange={(e) => sub('promo', { texto: e.target.value })} /></Field>}
          {s.promo?.tipo && (
            <Field label="Regulamento" hint="Sorteios e promoções comerciais com prêmios precisam seguir as regras legais aplicáveis (no Brasil, sorteios comerciais podem exigir autorização prévia). Confira com quem cuida da parte jurídica.">
              <textarea className="input" rows={3} maxLength={6000} value={s.promo.regulamento ?? ''} onChange={(e) => sub('promo', { regulamento: e.target.value })} />
              <div className="row" style={{ gap: 6, marginTop: 4 }}><button className="btn ghost sm" onClick={() => setPick({ field: 'promo.regulamento_pdf_id', kinds: ['pdf'], title: 'Regulamento em PDF', categoria: 'documento' })}>{s.promo.regulamento_pdf_id ? 'Trocar PDF do regulamento' : 'Anexar regulamento em PDF'}</button>
                {s.promo.regulamento_pdf_id && <button className="icon-btn" onClick={() => sub('promo', { regulamento_pdf_id: null })} aria-label="Remover"><PiX /></button>}</div>
            </Field>
          )}
          {s.promo?.tipo === 'recompensa' && <Alert kind="info">Recompensas são ONOOBI COINS (moeda virtual do jogo), saem do ONOOBI BANK e ficam registradas no razão. O orçamento (valor × limite) é autorizado ao publicar.</Alert>}
          <div className="form-grid">
            <Field label="Patrocinador"><select className="input" value={s.sponsor_id ?? ''} onChange={(e) => set({ sponsor_id: e.target.value || null })}><option value="">—</option>{(sp?.patrocinadores ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
            <Field label="Contrato de publicidade"><select className="input" value={s.contract_id ?? ''} onChange={(e) => set({ contract_id: e.target.value || null })}><option value="">—</option>{(contracts ?? []).map((k: any) => <option key={k.id} value={k.id}>{k.advertiser}</option>)}</select></Field>
          </div>
        </Section>

        <div className="pe-actions">
          <button className="btn ghost show-mobile-flex" onClick={() => { document.querySelector('.pe-preview')?.scrollIntoView({ behavior: 'smooth' }); setPlaying(true); }}><PiPlay /> Pré-visualizar</button>
          <button className="btn ghost" disabled={busy || !s.title} onClick={() => run(save, 'Salvo')}><PiFloppyDisk /> Salvar</button>
          <button className="btn ghost" disabled={busy || !s.title} onClick={() => run(async () => { const cid = await save(); await api(`/api/pub/campaigns/${cid}/teste`, { body: {} }); }, 'Teste enviado para a sua tela')}><PiFlask /> Testar na minha tela</button>
          {(!s.status || ['rascunho', 'pausada', 'encerrada'].includes(s.status)) && <button className="btn" disabled={busy || !s.title} onClick={() => setPublishAsk(true)}><PiPaperPlaneTilt /> Publicar</button>}
        </div>
      </div>

      <div className="pe-preview">
        <div className="row between" style={{ marginBottom: 8 }}>
          <div className="seg">{([['celular', <PiDeviceMobile key="m" />], ['tablet', <PiDeviceTablet key="t" />], ['computador', <PiDesktop key="d" />]] as [any, any][]).map(([k, ic]) => (
            <button key={k} className={device === k ? 'on' : ''} onClick={() => setDevice(k)} aria-label={k}>{ic}</button>))}</div>
          <button className="btn ghost sm" onClick={() => setPlaying(!playing)}>{playing ? <><PiStop /> Parar</> : <><PiPlay /> Ver como fica</>}</button>
        </div>
        <div className={`pe-device ${device}`}>
          <div className="pe-screen">
            {preview && (s.formato === 'banner_topo' || s.formato === 'banner_rodape'
              ? <div className={`pe-bannerwrap ${s.formato}`}><AdView key={`${playing}`} ad={preview} mode="banner" active={playing} /></div>
              : ['inicio', 'carrossel', 'fixada', 'notificacao'].includes(s.formato) ? <div className="pe-cardwrap"><AdView ad={preview} mode="card" device={device} /></div>
              : <div className={`pe-ovl ${s.formato}`}><AdView key={`${playing}:${s.formato}`} ad={preview} mode="preview" device={device} active={playing} onClose={() => setPlaying(false)} /></div>)}
          </div>
        </div>
        <div className="tiny muted" style={{ marginTop: 6 }}>Pré-visualização aproximada. “Testar na minha tela” mostra exatamente como as pessoas vão ver, sem contar nas métricas.</div>
      </div>

      {pick && <MediaPicker kinds={pick.kinds} title={pick.title} categoria={pick.categoria} onClose={() => setPick(null)} onPick={picked} />}
      {publishAsk && <PublishModal s={s} onClose={() => setPublishAsk(false)} onPublish={async (autorizo) => {
        const ok = await run(async () => { const cid = await save(); return api<any>(`/api/pub/campaigns/${cid}/publicar`, { body: { autorizo_recompensa: autorizo } }); },
          (r: any) => (r.status === 'agendada' ? 'Campanha agendada' : 'Campanha no ar'));
        if (ok) { setPublishAsk(false); go(`/publicidade/${isCom ? 'comunicados' : 'campanhas'}`); }
      }} />}
    </div>
  );
}

function PublishModal({ s, onClose, onPublish }: { s: any; onClose: () => void; onPublish: (autorizo: boolean) => void }) {
  const [ok, setOk] = useState(false);
  const rec = s.promo?.tipo === 'recompensa';
  const later = s.starts_at && new Date(s.starts_at) > new Date();
  return (
    <Modal title="Publicar" onClose={onClose}>
      <div className="stack" style={{ gap: 10 }}>
        <div>{later ? <>A campanha fica <b>agendada</b> e entra no ar sozinha em {new Date(s.starts_at).toLocaleString('pt-BR')}.</> : <>A campanha entra no ar <b>agora</b> e aparece para as pessoas conectadas (e para as outras quando abrirem o app).</>}</div>
        {s.push && <Alert kind="info">Vai também uma notificação push para quem ativou as notificações no aparelho.</Alert>}
        {rec && (
          <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
            <span>Autorizo o orçamento de até <b>{((s.promo.recompensa_onc ?? 0) * (s.promo.limite ?? 0)).toLocaleString('pt-BR')} ONC</b> em recompensas ({s.promo.recompensa_onc} ONC × {s.promo.limite} resgates), emitidos pelo ONOOBI BANK e registrados no razão.</span></label>
        )}
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><button className="btn ghost" onClick={onClose}>Voltar</button><button className="btn" disabled={rec && !ok} onClick={() => onPublish(ok)}><PiPaperPlaneTilt /> Publicar</button></div>
      </div>
    </Modal>
  );
}
