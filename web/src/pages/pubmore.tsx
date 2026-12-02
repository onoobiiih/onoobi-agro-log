// Central de Publicidade — patrocinadores, contratos comerciais, notificações e ONOOBI Broadcast (administração).
import { useEffect, useRef, useState } from 'react';
import { PiArrowDown, PiArrowUp, PiBroadcast, PiFilePdf, PiImage, PiMicrophone, PiPaperPlaneTilt, PiPencilSimple, PiPlus, PiRecord, PiStop, PiTrash, PiX } from 'react-icons/pi';
import { BROADCAST_CATS, fmtDur, SEGMENTOS } from '../../../shared/campaign';
import { api, API_BASE, fmt, getToken, useAction, useApi } from '../lib';
import { canRecord, mediaSrc, recorderMime } from '../media';
import { Alert, Badge, Card, Empty, Field, Loading, Modal } from '../ui';
import { MediaPicker, MediaThumb } from './publib';
import { askConfirm } from '../confirm';

/** Escolha simples de público (todos ou segmentos). */
export function AudiencePicker({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const segs: string[] = value?.segmentos ?? [];
  return (
    <div className="stack" style={{ gap: 6 }}>
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!value?.todos} onChange={(e) => onChange({ ...value, todos: e.target.checked })} /> Todos os usuários</label>
      {!value?.todos && <div className="row wrap" style={{ gap: 6 }}>{Object.entries(SEGMENTOS).map(([k, l]) => (
        <button key={k} type="button" className={`chip ${segs.includes(k) ? 'on' : ''}`} onClick={() => onChange({ ...value, segmentos: segs.includes(k) ? segs.filter((x) => x !== k) : [...segs, k] })}>{l}</button>))}</div>}
    </div>
  );
}

// ================================================================================================= patrocinadores
const SP_EMPTY = { name: '', tier: 'parceiro', description: '', logo_id: null, banner_id: null, video_id: null, video_url: '', catalog_id: null, gallery: [], instagram: '', whatsapp: '', site: '', cupom: '', cupom_texto: '',
  starts_on: '', ends_on: '', active: true, marca_autorizada: false };
export function SponsorsAdmin() {
  const { data, reload } = useApi<any>('/api/pub/sponsors');
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any>(null);
  const [tier, setTier] = useState({ name: '', cor: '#2e7d32', sort: 5 });
  if (!data) return <Loading />;
  const list = data.patrocinadores;
  const move = (i: number, d: number) => {
    const ids = list.map((s: any) => s.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    run(() => api('/api/pub/sponsors-ordem', { method: 'PUT', body: { ids } })).then(reload);
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn" onClick={() => setEdit({ ...SP_EMPTY })}><PiPlus /> Novo patrocinador</button><a className="btn ghost" href="#/patrocinadores">Ver a página pública</a></div>
      {!list.length ? <Empty text="Nenhum patrocinador cadastrado." /> : list.map((s: any, i: number) => (
        <Card key={s.id} flat>
          <div className="row wrap" style={{ gap: 10 }}>
            <div className="stack" style={{ gap: 2 }}><button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Subir"><PiArrowUp /></button><button className="icon-btn" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="Descer"><PiArrowDown /></button></div>
            {s.logo ? <img src={mediaSrc(s.logo.url)} alt="" style={{ width: 56, height: 56, objectFit: 'contain' }} /> : <div className="pl-thumb icon" style={{ width: 56, height: 56 }}><PiImage /></div>}
            <div style={{ flex: 1, minWidth: 160 }}>
              <div className="row wrap" style={{ gap: 6 }}><b>{s.name}</b><span className="badge" style={{ background: s.tier_cor, color: '#fff' }}>{s.tier_name}</span>{!s.active && <Badge tone="earth">inativo</Badge>}</div>
              <div className="tiny muted">{s.starts_on ? `de ${fmt.date(s.starts_on)}` : ''}{s.ends_on ? ` até ${fmt.date(s.ends_on)}` : ''} · {s.campanhas.length} campanha(s){s.cupom ? ` · cupom ${s.cupom}` : ''}</div>
            </div>
            <button className="btn ghost sm" onClick={() => setEdit({ ...SP_EMPTY, ...s.ids, id: s.id, name: s.name, tier: s.tier, description: s.description ?? '', video_url: s.ids.video_url ?? '', instagram: s.ids.instagram_raw ?? '',
              whatsapp: s.ids.whatsapp_raw ?? '', site: s.site ?? '', cupom: s.cupom ?? '', cupom_texto: s.cupom_texto ?? '', starts_on: s.starts_on?.slice(0, 10) ?? '', ends_on: s.ends_on?.slice(0, 10) ?? '', active: s.active,
              marca_autorizada: s.ids.marca_autorizada, _media: { logo: s.logo, banner: s.banner, video: s.video, catalog: s.catalogo, gallery: s.galeria } })}><PiPencilSimple /> Editar</button>
            <button className="btn ghost sm" disabled={busy} onClick={async () => await askConfirm(`Excluir ${s.name}?`) && run(() => api(`/api/pub/sponsors/${s.id}`, { method: 'DELETE' }), 'Excluído').then(reload)} aria-label="Excluir"><PiTrash /></button>
          </div>
        </Card>
      ))}
      <Card title="Categorias de patrocínio">
        <div className="row wrap" style={{ gap: 6 }}>{data.tiers.map((t: any) => (
          <span key={t.code} className="badge" style={{ background: t.cor, color: '#fff' }}>{t.sort}. {t.name} <button className="icon-btn" style={{ color: '#fff', minHeight: 0, padding: 0 }} onClick={() => run(() => api(`/api/pub/tiers/${t.code}`, { method: 'DELETE' }), 'Categoria removida').then(reload)} aria-label="Remover"><PiX /></button></span>))}</div>
        <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
          <input className="input sm" placeholder="Nova categoria (ex.: Apoio regional)" value={tier.name} onChange={(e) => setTier({ ...tier, name: e.target.value })} />
          <input className="input sm" style={{ width: 70 }} type="number" min={1} value={tier.sort} onChange={(e) => setTier({ ...tier, sort: Number(e.target.value) })} aria-label="Ordem" />
          <input type="color" value={tier.cor} onChange={(e) => setTier({ ...tier, cor: e.target.value })} aria-label="Cor" />
          <button className="btn sm" disabled={busy || tier.name.length < 2} onClick={() => run(() => api('/api/pub/tiers', { body: tier }), 'Categoria salva').then(() => { setTier({ name: '', cor: '#2e7d32', sort: 5 }); reload(); })}>Adicionar</button>
        </div>
      </Card>
      {edit && <SponsorForm s={edit} tiers={data.tiers} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function SponsorForm({ s: initial, tiers, onClose, onSaved }: { s: any; tiers: any[]; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<any>(initial);
  const [pick, setPick] = useState<null | { k: string; kinds: any[]; cat: string }>(null);
  const [thumbs, setThumbs] = useState<Record<string, any>>({});
  const { run, busy } = useAction();
  const set = (p: any) => setS({ ...s, ...p });
  const slot = (k: string, label: string, kinds: any[], cat: string, cur: any) => (
    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
      {s[k] && (thumbs[k] ?? cur) ? <MediaThumb f={thumbs[k] ?? { id: s[k], kind: kinds[0], ...(cur ?? {}) }} size={48} /> : null}
      <button className="btn ghost sm" onClick={() => setPick({ k, kinds, cat })}>{s[k] ? `Trocar ${label}` : label}</button>
      {s[k] && <button className="icon-btn" onClick={() => set({ [k]: null })} aria-label="Remover"><PiX /></button>}
    </div>
  );
  const save = () => run(async () => {
    const body = { ...s, _media: undefined, id: undefined };
    if (s.id) await api(`/api/pub/sponsors/${s.id}`, { method: 'PUT', body }); else await api('/api/pub/sponsors', { body });
  }, 'Patrocinador salvo').then((r) => r !== null && onSaved());
  return (
    <Modal title={s.id ? `Editar ${s.name}` : 'Novo patrocinador'} onClose={onClose} wide>
      <div className="stack" style={{ gap: 10 }}>
        <div className="form-grid">
          <Field label="Nome comercial"><input className="input" maxLength={80} value={s.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="Categoria"><select className="input" value={s.tier} onChange={(e) => set({ tier: e.target.value })}>{tiers.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
          <Field label="Patrocínio de"><input className="input" type="date" value={s.starts_on} onChange={(e) => set({ starts_on: e.target.value })} /></Field>
          <Field label="até"><input className="input" type="date" value={s.ends_on} onChange={(e) => set({ ends_on: e.target.value })} /></Field>
        </div>
        <Field label="Descrição"><textarea className="input" rows={3} maxLength={2000} value={s.description} onChange={(e) => set({ description: e.target.value })} /></Field>
        <div className="form-grid">
          <Field label="Instagram (@perfil ou link)"><input className="input" value={s.instagram} onChange={(e) => set({ instagram: e.target.value })} /></Field>
          <Field label="WhatsApp (com DDI e DDD)"><input className="input" inputMode="tel" value={s.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} placeholder="55 11 91234-5678" /></Field>
          <Field label="Site oficial"><input className="input" inputMode="url" value={s.site} onChange={(e) => set({ site: e.target.value })} placeholder="https://" /></Field>
          <Field label="Vídeo institucional (link)"><input className="input" inputMode="url" value={s.video_url} onChange={(e) => set({ video_url: e.target.value })} placeholder="https://youtube.com/…" /></Field>
          <Field label="Cupom promocional"><input className="input" maxLength={60} value={s.cupom} onChange={(e) => set({ cupom: e.target.value })} /></Field>
          <Field label="Texto do cupom"><input className="input" maxLength={200} value={s.cupom_texto} onChange={(e) => set({ cupom_texto: e.target.value })} placeholder="Ex.: 10% em insumos" /></Field>
        </div>
        <div className="row wrap" style={{ gap: 12 }}>
          {slot('logo_id', 'Logomarca', ['imagem'], 'logomarca', s._media?.logo)}
          {slot('banner_id', 'Banner', ['imagem'], 'banner', s._media?.banner)}
          {slot('video_id', 'Vídeo (arquivo)', ['video'], 'patrocinador', s._media?.video)}
          {slot('catalog_id', 'Catálogo PDF', ['pdf'], 'documento', s._media?.catalog)}
        </div>
        <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
          <span className="small">Galeria:</span>
          {s.gallery.map((g: string) => <span key={g} className="row"><MediaThumb f={thumbs[g] ?? { id: g, kind: 'imagem' }} size={44} /><button className="icon-btn" onClick={() => set({ gallery: s.gallery.filter((x: string) => x !== g) })} aria-label="Remover"><PiX /></button></span>)}
          <button className="btn ghost sm" onClick={() => setPick({ k: 'gallery', kinds: ['imagem'], cat: 'patrocinador' })}><PiPlus /> Imagem</button>
        </div>
        <label className="row small" style={{ gap: 8, alignItems: 'flex-start' }}><input type="checkbox" checked={s.marca_autorizada} onChange={(e) => set({ marca_autorizada: e.target.checked })} />
          <span>O patrocinador autorizou o uso da marca, do logotipo e das imagens no ONOOBI AGRO LOG.</span></label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={s.active} onChange={(e) => set({ active: e.target.checked })} /> Ativo</label>
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}><button className="btn" disabled={busy || s.name.length < 2} onClick={save}>Salvar</button></div>
      </div>
      {pick && <MediaPicker kinds={pick.kinds} categoria={pick.cat} onClose={() => setPick(null)} onPick={(f) => {
        setThumbs((t) => ({ ...t, [pick.k === 'gallery' ? f.id : pick.k]: f }));
        if (pick.k === 'gallery') set({ gallery: [...s.gallery, f.id].slice(0, 20) }); else set({ [pick.k]: f.id });
        setPick(null);
      }} />}
    </Modal>
  );
}

// ================================================================================================= contratos
const K_EMPTY = { advertiser: '', sponsor_id: '', responsible: '', contact: '', value: '', currency: 'BRL', payment_method: '', payment_status: 'pendente', starts_on: '', ends_on: '', renew_on: '',
  campaigns_qty: '', impressions_qty: '', placement: '', contract_pdf_id: null, notes: '' };
const PAY_TONE: Record<string, string> = { pago: 'green', pendente: 'gold', parcial: 'blue', atrasado: 'red', cancelado: 'earth' };
export function ContractsAdmin() {
  const { data, reload } = useApi<any[]>('/api/pub/contracts');
  const { data: sp } = useApi<any>('/api/pub/sponsors');
  const [edit, setEdit] = useState<any>(null);
  const [pick, setPick] = useState(false);
  const { run, busy } = useAction();
  if (!data) return <Loading />;
  const money = (c: number, cur: string) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: cur });
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Alert kind="info">Valores reais dos contratos de publicidade são só registro administrativo: não entram na economia do jogo (ONOOBI COINS) nem passam pelo app.</Alert>
      <div><button className="btn" onClick={() => setEdit({ ...K_EMPTY })}><PiPlus /> Novo contrato</button></div>
      {!data.length ? <Empty text="Nenhum contrato cadastrado." /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>Anunciante</th><th>Valor</th><th>Pagamento</th><th>Período</th><th>Exibições</th><th>Vence</th><th /></tr></thead><tbody>
          {data.map((k) => (
            <tr key={k.id}>
              <td><b>{k.advertiser}</b><div className="tiny muted">{k.patrocinador ?? ''}{k.responsible ? ` · ${k.responsible}` : ''}{k.placement ? ` · ${k.placement}` : ''}</div></td>
              <td>{money(k.value_cents, k.currency)}<div className="tiny muted">{k.payment_method ?? ''}</div></td>
              <td><Badge tone={PAY_TONE[k.payment_status]}>{k.payment_status}</Badge></td>
              <td className="small">{k.starts_on ? fmt.date(k.starts_on) : '—'} – {k.ends_on ? fmt.date(k.ends_on) : '—'}</td>
              <td className="small">{fmt.n(k.exibicoes_entregues)}{k.impressions_qty ? ` / ${fmt.n(k.impressions_qty)}` : ''}</td>
              <td>{k.dias_para_vencer != null ? <Badge tone={k.dias_para_vencer < 0 ? 'earth' : k.dias_para_vencer <= 7 ? 'red' : ''}>{k.dias_para_vencer < 0 ? 'vencido' : `${k.dias_para_vencer} dias`}</Badge> : '—'}</td>
              <td className="row" style={{ gap: 4 }}>
                {k.contract_pdf_id && <a className="icon-btn" href={mediaSrc(`/media/${k.contract_pdf_id}`)} target="_blank" rel="noopener" aria-label="Contrato PDF"><PiFilePdf /></a>}
                <button className="icon-btn" onClick={() => setEdit({ ...K_EMPTY, ...k, value: k.value_cents / 100, sponsor_id: k.sponsor_id ?? '', starts_on: k.starts_on?.slice(0, 10) ?? '', ends_on: k.ends_on?.slice(0, 10) ?? '', renew_on: k.renew_on?.slice(0, 10) ?? '' })} aria-label="Editar"><PiPencilSimple /></button>
                <button className="icon-btn" disabled={busy} onClick={async () => await askConfirm('Excluir este contrato?') && run(() => api(`/api/pub/contracts/${k.id}`, { method: 'DELETE' }), 'Excluído').then(reload)} aria-label="Excluir"><PiTrash /></button>
              </td>
            </tr>
          ))}
        </tbody></table></div>
      )}
      {edit && (
        <Modal title={edit.id ? 'Editar contrato' : 'Novo contrato de publicidade'} onClose={() => setEdit(null)} wide>
          <div className="stack" style={{ gap: 10 }}>
            <div className="form-grid">
              <Field label="Anunciante"><input className="input" value={edit.advertiser} onChange={(e) => setEdit({ ...edit, advertiser: e.target.value })} /></Field>
              <Field label="Patrocinador vinculado"><select className="input" value={edit.sponsor_id} onChange={(e) => setEdit({ ...edit, sponsor_id: e.target.value })}><option value="">—</option>{(sp?.patrocinadores ?? []).map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
              <Field label="Responsável comercial"><input className="input" value={edit.responsible ?? ''} onChange={(e) => setEdit({ ...edit, responsible: e.target.value })} /></Field>
              <Field label="Contato"><input className="input" value={edit.contact ?? ''} onChange={(e) => setEdit({ ...edit, contact: e.target.value })} /></Field>
              <Field label="Valor contratado"><input className="input" inputMode="decimal" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} /></Field>
              <Field label="Moeda"><select className="input" value={edit.currency} onChange={(e) => setEdit({ ...edit, currency: e.target.value })}><option>BRL</option><option>USD</option><option>EUR</option></select></Field>
              <Field label="Forma de pagamento"><input className="input" value={edit.payment_method ?? ''} onChange={(e) => setEdit({ ...edit, payment_method: e.target.value })} placeholder="PIX, boleto, transferência…" /></Field>
              <Field label="Status do pagamento"><select className="input" value={edit.payment_status} onChange={(e) => setEdit({ ...edit, payment_status: e.target.value })}>{['pendente', 'pago', 'parcial', 'atrasado', 'cancelado'].map((x) => <option key={x}>{x}</option>)}</select></Field>
              <Field label="Início"><input className="input" type="date" value={edit.starts_on} onChange={(e) => setEdit({ ...edit, starts_on: e.target.value })} /></Field>
              <Field label="Fim"><input className="input" type="date" value={edit.ends_on} onChange={(e) => setEdit({ ...edit, ends_on: e.target.value })} /></Field>
              <Field label="Renovação"><input className="input" type="date" value={edit.renew_on} onChange={(e) => setEdit({ ...edit, renew_on: e.target.value })} /></Field>
              <Field label="Qtd. de campanhas"><input className="input" type="number" min={0} value={edit.campaigns_qty ?? ''} onChange={(e) => setEdit({ ...edit, campaigns_qty: e.target.value })} /></Field>
              <Field label="Exibições contratadas"><input className="input" type="number" min={0} value={edit.impressions_qty ?? ''} onChange={(e) => setEdit({ ...edit, impressions_qty: e.target.value })} /></Field>
              <Field label="Posicionamento"><input className="input" value={edit.placement ?? ''} onChange={(e) => setEdit({ ...edit, placement: e.target.value })} placeholder="Tela cheia, banner…" /></Field>
            </div>
            <div className="row" style={{ gap: 6 }}><button className="btn ghost sm" onClick={() => setPick(true)}><PiFilePdf /> {edit.contract_pdf_id ? 'Trocar contrato PDF' : 'Anexar contrato em PDF'}</button>{edit.contract_pdf_id && <button className="icon-btn" onClick={() => setEdit({ ...edit, contract_pdf_id: null })} aria-label="Remover"><PiX /></button>}</div>
            <Field label="Observações"><textarea className="input" rows={2} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
            <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn" disabled={busy} onClick={() => run(async () => {
              const body = { ...edit, sponsor_id: edit.sponsor_id || null, campaigns_qty: edit.campaigns_qty || null, impressions_qty: edit.impressions_qty || null };
              if (edit.id) await api(`/api/pub/contracts/${edit.id}`, { method: 'PUT', body }); else await api('/api/pub/contracts', { body });
            }, 'Contrato salvo').then((r) => { if (r !== null) { setEdit(null); reload(); } })}>Salvar</button></div>
          </div>
          {pick && <MediaPicker kinds={['pdf']} categoria="documento" onClose={() => setPick(false)} onPick={(f) => { setEdit({ ...edit, contract_pdf_id: f.id }); setPick(false); }} />}
        </Modal>
      )}
    </div>
  );
}

// ================================================================================================= notificações
export function NoticesAdmin() {
  const { data, reload } = useApi<any[]>('/api/pub/notices');
  const { run, busy } = useAction();
  const [n, setN] = useState<any>({ title: '', body: '', image_id: null, link: '', button: '', publico: { todos: true }, push: false });
  const [pick, setPick] = useState(false);
  const [img, setImg] = useState<any>(null);
  const PRONTOS = ['Nova parceria comercial', 'Novo patrocinador', 'Sorteio disponível', 'Atualização do sistema', 'Novas funcionalidades', 'Evento especial', 'Promoções', 'Manutenção programada'];
  return (
    <div className="grid g2">
      <Card title="Enviar notificação">
        <div className="stack" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 4 }}>{PRONTOS.map((p) => <button key={p} className="chip" onClick={() => setN({ ...n, title: p })}>{p}</button>)}</div>
          <Field label="Título"><input className="input" maxLength={140} value={n.title} onChange={(e) => setN({ ...n, title: e.target.value })} /></Field>
          <Field label="Descrição"><textarea className="input" rows={3} maxLength={1000} value={n.body} onChange={(e) => setN({ ...n, body: e.target.value })} /></Field>
          <div className="row" style={{ gap: 6, alignItems: 'center' }}>{img && <MediaThumb f={img} size={44} />}<button className="btn ghost sm" onClick={() => setPick(true)}><PiImage /> {n.image_id ? 'Trocar imagem' : 'Imagem'}</button>{n.image_id && <button className="icon-btn" onClick={() => { setN({ ...n, image_id: null }); setImg(null); }} aria-label="Remover"><PiX /></button>}</div>
          <div className="form-grid">
            <Field label="Link (https:// ou página do app, ex.: /novidades)"><input className="input" value={n.link} onChange={(e) => setN({ ...n, link: e.target.value.trim() })} /></Field>
            <Field label="Texto do botão"><input className="input" maxLength={40} value={n.button} onChange={(e) => setN({ ...n, button: e.target.value })} placeholder="Ver agora" /></Field>
          </div>
          <Field label="Para quem"><AudiencePicker value={n.publico} onChange={(p) => setN({ ...n, publico: p })} /></Field>
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={n.push} onChange={(e) => setN({ ...n, push: e.target.checked })} /> Também por notificação push (aparelhos que autorizaram, mesmo com o app fechado)</label>
          <button className="btn" disabled={busy || n.title.length < 2} onClick={() => run(() => api<any>('/api/pub/notices', { body: { ...n, link: n.link || null } }), (r: any) => `Enviada para ${r.destinatarios} pessoas${n.push ? ` · push: ${r.push.enviados}` : ''}`).then((r) => { if (r) { setN({ ...n, title: '', body: '' }); reload(); } })}><PiPaperPlaneTilt /> Enviar</button>
        </div>
        {pick && <MediaPicker kinds={['imagem']} categoria="campanha" onClose={() => setPick(false)} onPick={(f) => { setN({ ...n, image_id: f.id }); setImg(f); setPick(false); }} />}
      </Card>
      <Card title="Enviadas">
        {!data ? <Loading /> : !data.length ? <Empty text="Nenhuma notificação enviada." /> : data.map((x) => (
          <div key={x.id} className="list-item"><div style={{ flex: 1 }}><b>{x.title}</b><div className="tiny muted">{fmt.dateTime(x.created_at)} · {x.recipients} pessoas{x.push ? ` · push ${x.push_sent}` : ''} · {x.autor ?? ''}</div></div></div>
        ))}
      </Card>
    </div>
  );
}

// ================================================================================================= ONOOBI BROADCAST
const BC_EMPTY = { title: '', categoria: 'comunicado', description: '', media_id: null, image_id: null, captions: [], publico: { todos: true }, notify: true, push: false, publish_at: '' };
export function BroadcastAdmin() {
  const { data, reload } = useApi<any[]>('/api/pub/broadcasts', [], ['broadcast', 'broadcast_live']);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any>(null);
  const [pick, setPick] = useState<null | 'audio' | 'imagem'>(null);
  const live = data?.find((b) => b.live && !b.live_ended_at);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row wrap" style={{ gap: 8 }}><button className="btn" onClick={() => setEdit({ ...BC_EMPTY })}><PiMicrophone /> Nova mensagem de voz</button><a className="btn ghost" href="#/broadcast">Abrir como ouvinte</a></div>
      <LiveStudio live={live} onChange={reload} />
      {!data ? <Loading /> : !data.length ? <Empty text="Nenhuma mensagem ainda." /> : data.map((b) => (
        <Card key={b.id} flat>
          <div className="row between wrap" style={{ gap: 8 }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div className="row wrap" style={{ gap: 6 }}><Badge tone={b.status === 'publicado' ? 'green' : b.status === 'agendado' ? 'blue' : 'earth'}>{b.live ? (b.live_ended_at ? 'ao vivo (encerrado)' : '🔴 ao vivo') : b.status}</Badge>
                <Badge tone="earth">{BROADCAST_CATS[b.categoria as keyof typeof BROADCAST_CATS]}</Badge></div>
              <h3 style={{ margin: '6px 0 2px' }}>{b.title}</h3>
              <div className="tiny muted">{b.live ? `${b.trechos} trechos · ${fmtDur(b.trechos_s)}` : fmtDur(b.duration_s)} · {b.ouvintes} ouvintes · {b.ouviram_tudo} até o fim{b.publish_at && b.status === 'agendado' ? ` · publica em ${fmt.dateTime(b.publish_at)}` : ''}</div>
            </div>
            {b.media_id && <audio src={mediaSrc(`/media/${b.media_id}`)} controls preload="none" style={{ height: 34, maxWidth: 260 }} />}
            <div className="row" style={{ gap: 4 }}>
              {!b.live && b.status === 'rascunho' && <button className="btn sm" disabled={busy} onClick={() => run(() => api<any>(`/api/pub/broadcasts/${b.id}/publicar`, { body: {} }), (r: any) => (r.status === 'agendado' ? 'Agendado' : 'Publicado')).then(reload)}><PiPaperPlaneTilt /> Publicar</button>}
              {!b.live && <button className="btn ghost sm" onClick={() => setEdit({ ...BC_EMPTY, ...b, publish_at: b.publish_at ? b.publish_at.slice(0, 16) : '', description: b.description ?? '' })}><PiPencilSimple /></button>}
              {b.status === 'publicado' && <button className="btn ghost sm" disabled={busy} onClick={() => run(() => api(`/api/pub/broadcasts/${b.id}/arquivar`, { body: {} }), 'Arquivado').then(reload)}>Arquivar</button>}
              <button className="btn ghost sm" disabled={busy} onClick={async () => await askConfirm('Excluir esta mensagem?') && run(() => api(`/api/pub/broadcasts/${b.id}`, { method: 'DELETE' }), 'Excluída').then(reload)} aria-label="Excluir"><PiTrash /></button>
            </div>
          </div>
        </Card>
      ))}
      {edit && (
        <Modal title={edit.id ? 'Editar mensagem' : 'Nova mensagem do ONOOBI Broadcast'} onClose={() => setEdit(null)} wide>
          <div className="stack" style={{ gap: 10 }}>
            <div className="form-grid">
              <Field label="Título"><input className="input" maxLength={140} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></Field>
              <Field label="Tipo"><select className="input" value={edit.categoria} onChange={(e) => setEdit({ ...edit, categoria: e.target.value })}>{Object.entries(BROADCAST_CATS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Publicar em (vazio = agora)"><input className="input" type="datetime-local" value={edit.publish_at ?? ''} onChange={(e) => setEdit({ ...edit, publish_at: e.target.value })} /></Field>
            </div>
            <Field label="Descrição"><textarea className="input" rows={2} maxLength={2000} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
              <button className="btn ghost sm" onClick={() => setPick('audio')}><PiMicrophone /> {edit.media_id ? 'Trocar áudio' : 'Gravar ou escolher o áudio'}</button>
              {edit.media_id && <audio src={mediaSrc(`/media/${edit.media_id}`)} controls style={{ height: 34 }} />}
              <button className="btn ghost sm" onClick={() => setPick('imagem')}><PiImage /> {edit.image_id ? 'Trocar imagem' : 'Imagem de capa'}</button>
            </div>
            {edit.captions?.length > 0 && <div className="tiny muted">Legendas: {edit.captions.length} trechos (gerados na gravação)</div>}
            <Field label="Para quem"><AudiencePicker value={edit.publico} onChange={(p) => setEdit({ ...edit, publico: p })} /></Field>
            <div className="row wrap" style={{ gap: 14 }}>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={edit.notify} onChange={(e) => setEdit({ ...edit, notify: e.target.checked })} /> Avisar no app</label>
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={edit.push} onChange={(e) => setEdit({ ...edit, push: e.target.checked })} /> Notificação push</label>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn" disabled={busy || edit.title.length < 2} onClick={() => run(async () => {
                const body = { ...edit, publish_at: edit.publish_at ? new Date(edit.publish_at).toISOString() : null };
                if (edit.id) await api(`/api/pub/broadcasts/${edit.id}`, { method: 'PUT', body }); else { const r = await api<any>('/api/pub/broadcasts', { body }); edit.id = r.id; }
              }, 'Salvo como rascunho — toque em Publicar quando quiser').then((r) => { if (r !== null) { setEdit(null); reload(); } })}>Salvar</button>
            </div>
          </div>
          {pick && <MediaPicker kinds={[pick]} categoria="broadcast" onClose={() => setPick(null)} onPick={(f) => { setEdit({ ...edit, [pick === 'audio' ? 'media_id' : 'image_id']: f.id, ...(pick === 'audio' && f.captions?.length ? { captions: f.captions } : {}) }); setPick(null); }} />}
        </Modal>
      )}
    </div>
  );
}

/** Estúdio ao vivo: o microfone vai em trechos de ~4 s; cada trecho fica salvo para ouvir depois. */
function LiveStudio({ live, onChange }: { live: any; onChange: () => void }) {
  const { run, busy } = useAction();
  const [title, setTitle] = useState('');
  const [publico, setPublico] = useState<any>({ todos: true });
  const [push, setPush] = useState(false);
  const [on, setOn] = useState(false);
  const [sent, setSent] = useState(0);
  const [err, setErr] = useState('');
  const stream = useRef<MediaStream | null>(null);
  const active = useRef(false);
  const seq = useRef(0);
  const bid = useRef<string | null>(null);
  useEffect(() => () => { active.current = false; stream.current?.getTracks().forEach((t) => t.stop()); }, []);
  const segment = () => {
    if (!active.current || !stream.current) return;
    const mime = recorderMime();
    const r = new MediaRecorder(stream.current, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
    const parts: Blob[] = [];
    const t0 = Date.now();
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = () => {
      const type = (r.mimeType || mime || 'audio/webm').split(';')[0];
      const blob = new Blob(parts, { type });
      const n = seq.current++;
      fetch(`${API_BASE}/api/pub/broadcasts/${bid.current}/trecho/${n}?dur=${((Date.now() - t0) / 1000).toFixed(1)}`, { method: 'PUT', body: blob, headers: { authorization: `Bearer ${getToken()}`, 'content-type': type } })
        .then((res) => { if (res.ok) setSent((x) => x + 1); else res.json().then((j) => setErr(j?.erro?.mensagem ?? 'Falha no envio de um trecho')).catch(() => {}); }).catch(() => setErr('Sem conexão: um trecho não foi enviado'));
      segment();
    };
    r.start();
    setTimeout(() => { if (r.state === 'recording') r.stop(); }, 4000);
  };
  const start = async () => {
    setErr('');
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch { setErr('O navegador não liberou o microfone.'); return; }
    const r = await run(() => api<any>('/api/pub/broadcasts/ao-vivo', { body: { title: title || 'Transmissão ao vivo', publico, push, notify: true } }), 'Você está ao vivo');
    if (!r) { stream.current.getTracks().forEach((t) => t.stop()); return; }
    bid.current = r.id; seq.current = 0; active.current = true; setOn(true); setSent(0);
    segment();
    onChange();
  };
  const stop = async (id?: string) => {
    active.current = false; setOn(false);
    stream.current?.getTracks().forEach((t) => t.stop());
    setTimeout(() => run(() => api(`/api/pub/broadcasts/${id ?? bid.current}/encerrar`, { body: {} }), 'Transmissão encerrada').then(onChange), 600);
  };
  if (!canRecord()) return null;
  return (
    <Card title={<span className="ttl-ico"><PiBroadcast /> Ao vivo</span>}>
      {on ? (
        <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
          <span className="pl-recdot" /> <b>No ar</b> · {sent} trechos enviados (atraso de ~5 s para quem ouve)
          <button className="btn" onClick={() => stop()}><PiStop /> Encerrar transmissão</button>
        </div>
      ) : live ? (
        <div className="row wrap" style={{ gap: 10 }}>Há uma transmissão aberta: <b>{live.title}</b><button className="btn ghost sm" disabled={busy} onClick={() => stop(live.id)}>Encerrar</button></div>
      ) : (
        <div className="stack" style={{ gap: 8 }}>
          <div className="form-grid"><Field label="Título da transmissão"><input className="input" maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Abertura da feira virtual" /></Field></div>
          <AudiencePicker value={publico} onChange={setPublico} />
          <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} /> Avisar também por push</label>
          <div><button className="btn" disabled={busy} onClick={start}><PiRecord /> Entrar ao vivo</button></div>
          <div className="tiny muted">As pessoas recebem o aviso e escolhem ouvir. O áudio vai em trechos curtos pelo próprio servidor do app (sem serviço externo de streaming) — bom para comunicados e eventos da comunidade.</div>
        </div>
      )}
      {err && <Alert kind="warn">{err}</Alert>}
    </Card>
  );
}
