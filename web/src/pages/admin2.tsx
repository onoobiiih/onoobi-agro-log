// Administração v0.3: cargos, vídeo-anúncio e contato de suporte.
import { useEffect, useMemo, useRef, useState } from 'react';
import { PiDeviceMobile, PiImage, PiMegaphone, PiPencilSimple, PiPlus, PiTrash, PiUploadSimple, PiWhatsappLogo, PiYoutubeLogo } from 'react-icons/pi';
import { parseVideoUrl, youtubeEmbed } from '../../../shared/video';
import { api, API_BASE, fmt, getToken, useAction, useApi, type Cargo } from '../lib';
import { Alert, Badge, Bar, Card, Field, Loading, Modal } from '../ui';
import { ContactButtons } from './help';
import { CargoChip, PAINEL_LABEL } from './staff';
import { askConfirm } from '../confirm';

const PAINEL_HELP: Record<string, string> = {
  motorista: 'fretes, pátio, GPS, documentos, chat e rádio (o painel normal do motorista)',
  produtor: 'fazenda própria: talhões e lavouras, silos, estoque, compra de terras, máquinas, vendas e documentos da fazenda',
  patio: 'filas de carga e descarga de todas as unidades',
  despacho: 'todas as cargas em andamento, fretes abertos e pátio',
  moderacao: 'denúncias do chat, apagar mensagens e silenciar',
  gerencia: 'equipe, documentos de todos, cargas, pátio e moderação',
  marketing: 'Central de Publicidade: campanhas, comunicados, patrocinadores, notificações, Broadcast e relatórios',
  administracao: 'acesso total de administrador',
};
const EMOJIS = ['🚚', '⭐', '🌾', '🏗️', '📋', '🛡️', '💼', '👑', '🚜', '🧭', '🔧', '🏆', '🥇', '🎖️', '📦', '🛢️'];

/** Seletor de cargo na lista de usuários: trocar já avisa a pessoa na tela. */
export function CargoSelect({ user, cargos, onDone }: { user: any; cargos: Cargo[]; onDone: () => void }) {
  const { run, busy } = useAction();
  return (
    <select className="input" value={user.cargo ?? 'motorista'} disabled={busy} aria-label={`Cargo de ${user.name}`}
      onChange={async (e) => {
        const to = cargos.find((c) => c.code === e.target.value);
        const r = await run(() => api<any>(`/api/admin/users/${user.id}/cargo`, { method: 'PUT', body: { cargo: e.target.value } }),
          (x: any) => (x?.promovido ? `${user.name} foi promovido(a) a ${to?.name}. O aviso apareceu na tela dele(a).` : `${user.name} agora é ${to?.name}.`));
        if (r) onDone();
      }}>
      {cargos.map((c) => <option key={c.code} value={c.code}>{c.insignia} {c.name}</option>)}
    </select>
  );
}

export function AdminCargos() {
  const { data, reload } = useApi<any[]>('/api/cargos');
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any>(null);
  if (!data) return <Loading />;
  const save = async () => {
    const body = { name: edit.name, nivel: Number(edit.nivel), painel: edit.painel, cor: edit.cor, insignia: edit.insignia, descricao: edit.descricao || null };
    const ok = await run(() => (edit.code ? api(`/api/admin/cargos/${edit.code}`, { method: 'PUT', body }) : api('/api/admin/cargos', { body })), edit.code ? 'Cargo atualizado' : 'Cargo criado');
    if (ok) { setEdit(null); reload(); }
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Alert kind="info">Para dar um cargo a alguém, use a aba <b>Usuários</b> (coluna Cargo). Na hora aparece na tela da pessoa <b>“Parabéns, você foi promovido(a) a …”</b> — se ela estiver com o app fechado, aparece quando abrir. Cada cargo abre um painel diferente ao entrar.</Alert>
      <Card title={`Cargos (${data.length})`} actions={<button className="btn sm" onClick={() => setEdit({ name: '', nivel: 2, painel: 'motorista', cor: '#2e7d32', insignia: '🚚', descricao: '' })}><PiPlus /> Novo cargo</button>}>
        <div className="cargo-list">
          {data.map((c) => (
            <div key={c.code} className="cargo-row" style={{ ['--cc' as any]: c.cor }}>
              <span className="cargo-row-ico" aria-hidden>{c.insignia}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{c.name}</b> <Badge>nível {c.nivel}</Badge> {c.builtin && <Badge tone="earth">padrão</Badge>}
                <div className="small muted">{PAINEL_LABEL[c.painel]}: {PAINEL_HELP[c.painel]} · {c.pessoas} {c.pessoas === 1 ? 'pessoa' : 'pessoas'}</div>
              </div>
              <button className="btn ghost sm" onClick={() => setEdit({ ...c, descricao: c.descricao ?? '' })} aria-label={`Editar ${c.name}`}><PiPencilSimple /></button>
              {!c.builtin && <button className="btn ghost sm" disabled={busy} aria-label={`Excluir ${c.name}`}
                onClick={async () => { if (await askConfirm(`Excluir o cargo "${c.name}"? Quem tiver esse cargo volta a ser Motorista.`) && await run(() => api(`/api/admin/cargos/${c.code}`, { method: 'DELETE' }), 'Cargo excluído')) reload(); }}><PiTrash /></button>}
            </div>
          ))}
        </div>
        <p className="tiny muted">O nível define o que é promoção: subir de nível mostra “Parabéns, você foi promovido(a)”; descer mostra só “Seu cargo agora é…”.</p>
      </Card>
      {edit && (
        <Modal title={edit.code ? `Editar cargo — ${edit.name}` : 'Novo cargo'} onClose={() => setEdit(null)}>
          <div className="form-grid">
            <Field label="Nome do cargo"><input className="input" value={edit.name} maxLength={40} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Ex.: Líder de comboio" /></Field>
            <Field label="Nível (1 a 99)" hint="Maior = mais alto"><input className="input" type="number" min={1} max={99} value={edit.nivel} onChange={(e) => setEdit({ ...edit, nivel: e.target.value })} /></Field>
            <Field label="Painel que abre" hint={PAINEL_HELP[edit.painel]}>
              <select className="input" value={edit.painel} disabled={['administrador', 'motorista'].includes(edit.code)} onChange={(e) => setEdit({ ...edit, painel: e.target.value })}>
                {Object.entries(PAINEL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select></Field>
            <Field label="Cor"><input className="input" type="color" value={edit.cor} onChange={(e) => setEdit({ ...edit, cor: e.target.value })} style={{ padding: 2, height: 40 }} /></Field>
          </div>
          <Field label="Insígnia (emoji)">
            <div className="beep-grid">{EMOJIS.map((em) => <button key={em} type="button" className={`beep-chip ${edit.insignia === em ? 'sel' : ''}`} onClick={() => setEdit({ ...edit, insignia: em })}>{em}</button>)}
              <input className="input" style={{ width: 70 }} value={edit.insignia} maxLength={8} onChange={(e) => setEdit({ ...edit, insignia: e.target.value })} aria-label="Outro emoji" /></div>
          </Field>
          <Field label="Descrição (aparece no aviso de promoção)"><textarea className="input" style={{ fontFamily: 'inherit' }} maxLength={300} value={edit.descricao} onChange={(e) => setEdit({ ...edit, descricao: e.target.value })} /></Field>
          {edit.painel === 'administracao' && <Alert kind="warn">Este painel dá acesso total de administrador.</Alert>}
          <div className="row" style={{ marginTop: 10, alignItems: 'center' }}>
            <span className="small muted">Prévia:</span> <CargoChip cargo={{ ...edit, nivel: Number(edit.nivel) }} />
            <div className="grow" />
            <button className="btn" disabled={busy || edit.name.trim().length < 2} onClick={save}>Salvar</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;
const extMime = (name: string, kind: 'imagem' | 'video') => {
  const e = name.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', '3gp': 'video/3gpp',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
  return map[e] ?? (kind === 'video' ? 'video/mp4' : 'image/jpeg');
};

/** Reduz fotos grandes (até 1920 px, JPEG) antes de enviar; GIF vai como está para não perder a animação. */
async function compressImage(f: File): Promise<Blob> {
  if (f.type === 'image/gif') return f;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return out && out.size < f.size ? out : f;
  } catch { return f; }
}

/** Envia o arquivo em pedaços de 1 MB (aguenta internet de celular: cada pedaço tenta de novo se falhar). */
async function uploadMedia(file: Blob, kind: 'imagem' | 'video', name: string, onProgress: (p: number) => void): Promise<string> {
  const mime = (file.type || extMime(name, kind)).toLowerCase();
  const init = await api<any>('/api/admin/media', { body: { kind, mime, size: file.size, name } });
  for (let i = 0; i < init.chunks; i++) {
    const part = file.slice(i * init.chunk_size, Math.min(file.size, (i + 1) * init.chunk_size));
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetch(`${API_BASE}/api/admin/media/${init.id}/chunks/${i}`, { method: 'PUT', body: part,
          headers: { authorization: `Bearer ${getToken()}`, 'content-type': 'application/octet-stream' } });
      } catch { res = null; } // sem sinal: tenta de novo
      if (res?.ok) break;
      const j = res ? await res.json().catch(() => null) : null;
      const msg = j?.erro?.mensagem ?? (res ? `Falha no envio (${res.status})` : 'Sem conexão com o servidor');
      if ((res && res.status < 500 && res.status !== 429) || attempt >= 4) throw new Error(msg);
      await sleep(1000 * (attempt + 1));
    }
    onProgress((i + 1) / init.chunks);
  }
  await api(`/api/admin/media/${init.id}/finish`, { body: {} });
  return init.id;
}

type Tipo = 'link' | 'celular' | 'imagem';
export function AdminVideo() {
  const { data, reload } = useApi<any[]>('/api/admin/announcements');
  const { data: files, reload: reloadFiles } = useApi<any>('/api/admin/media');
  const { data: settings } = useApi<any[]>('/api/admin/settings');
  const lim = settings?.find((x) => x.key === 'anuncios')?.value ?? { video_max_mb: 80, imagem_max_mb: 8 };
  const { run, busy } = useAction();
  const [tipo, setTipo] = useState<Tipo>('link');
  const [f, setF] = useState({ url: '', title: '', message: '', skip_after_s: '5', horas: '24' });
  const [file, setFile] = useState<{ blob: Blob; name: string; preview: string; kind: 'imagem' | 'video'; warn?: string } | null>(null);
  const [imgUrl, setImgUrl] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const info = useMemo(() => (tipo === 'link' && f.url.trim().length > 8 ? parseVideoUrl(f.url) : null), [f.url, tipo]);
  const linkOk = !!info && !('erro' in info);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.preview); }, [file]);
  const reset = () => { setF({ ...f, url: '', title: '', message: '' }); setFile(null); setImgUrl(''); setProgress(null); };

  const pick = async (fl: File | undefined, kind: 'imagem' | 'video') => {
    setErr(null);
    if (!fl) return;
    const blob = kind === 'imagem' ? await compressImage(fl) : fl;
    const max = (kind === 'video' ? lim.video_max_mb : lim.imagem_max_mb) * MB;
    if (blob.size > max) {
      setErr(kind === 'video' ? `Vídeo grande demais (${(blob.size / MB).toFixed(0)} MB; máximo ${lim.video_max_mb} MB). Corte o vídeo na galeria do celular ou grave em resolução menor.`
        : `Imagem grande demais (máximo ${lim.imagem_max_mb} MB).`);
      return;
    }
    const mime = fl.type || extMime(fl.name, kind);
    const warn = kind === 'video' && /quicktime|hevc/.test(mime) ? 'Vídeos .MOV do iPhone (HEVC) podem não tocar em alguns Android. No iPhone, Ajustes → Câmera → Formatos → "Mais Compatível" grava num formato que toca em todos.' : undefined;
    setFile({ blob, name: fl.name, preview: URL.createObjectURL(blob), kind, warn });
  };

  const send = async () => {
    setErr(null);
    const base = { title: f.title, message: f.message, skip_after_s: Number(f.skip_after_s), horas: Number(f.horas) };
    let body: any;
    if (tipo === 'link') body = { ...base, url: f.url };
    else if (file) {
      try { setProgress(0); const id = await uploadMedia(file.blob, file.kind, file.name, setProgress); body = { ...base, media_id: id }; }
      catch (e) { setErr((e as Error).message); setProgress(null); return; }
    } else if (tipo === 'imagem' && imgUrl) body = { ...base, tipo: 'imagem', url: imgUrl };
    else return;
    const r = await run(() => api<any>('/api/admin/announcements', { body }), 'Anúncio publicado: já está abrindo na tela de todos');
    setProgress(null);
    if (r) { reset(); reload(); reloadFiles(); }
  };
  const ready = tipo === 'link' ? linkOk : tipo === 'celular' ? file?.kind === 'video' : (file?.kind === 'imagem' || /^https:\/\/.{6,}/.test(imgUrl));

  return (
    <div className="stack" style={{ gap: 12 }}>
      <Card title={<span className="ttl-ico"><PiMegaphone /> Anúncio para todos</span>}>
        <p className="small">Abre por cima da tela de todo mundo que estiver usando o app. Quem abrir o app depois também vê, enquanto o anúncio estiver ativo. Cada pessoa vê uma vez.</p>
        <div className="ad-types" role="tablist">
          {([['link', <PiYoutubeLogo />, 'Vídeo por link'], ['celular', <PiDeviceMobile />, 'Vídeo do celular'], ['imagem', <PiImage />, 'Imagem']] as [Tipo, React.ReactNode, string][]).map(([k, ico, t]) => (
            <button key={k} role="tab" aria-selected={tipo === k} className={`ad-type ${tipo === k ? 'sel' : ''}`} onClick={() => { setTipo(k); setFile(null); setErr(null); }}>{ico}<span>{t}</span></button>
          ))}
        </div>
        <div className="stack" style={{ marginTop: 12 }}>
          {tipo === 'link' && <>
            <Field label="Link do vídeo" hint="YouTube (watch, youtu.be, shorts) ou o link do ARQUIVO de vídeo do Discord (cdn.discordapp.com…), ou um link direto .mp4">
              <input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://www.youtube.com/watch?v=… ou https://cdn.discordapp.com/attachments/…" inputMode="url" /></Field>
            {info && 'erro' in info && <Alert kind="error">{info.erro}</Alert>}
            {linkOk && info.kind === 'youtube' && <div className="ad-preview"><iframe src={youtubeEmbed(info.video_id, { start: info.start })} title="Prévia" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen /></div>}
            {linkOk && info.kind === 'video' && <div className="ad-preview"><video src={f.url.trim()} controls playsInline preload="metadata" /></div>}
            {linkOk && info.kind === 'video' && info.discord && <Alert kind="warn">Links de arquivo do Discord param de funcionar depois de um tempo{info.expires_at ? <> — este, segundo o próprio link, vale até <b>{fmt.dateTime(info.expires_at)}</b></> : ''}. Para anúncios longos, envie o vídeo do celular ou use o YouTube.</Alert>}
          </>}
          {tipo === 'celular' && <>
            <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => { pick(e.target.files?.[0], 'video'); e.target.value = ''; }} />
            <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}><PiUploadSimple /> {file ? 'Trocar vídeo' : 'Escolher vídeo da galeria'}</button>
            <div className="tiny muted">Até {lim.video_max_mb} MB (cerca de 1 minuto em 720p). O vídeo fica guardado no servidor do app.</div>
            {file?.kind === 'video' && <>
              <div className="ad-preview"><video src={file.preview} controls playsInline preload="metadata" onError={() => setErr('Este navegador não conseguiu abrir o vídeo. Ele pode não tocar no celular de outras pessoas: prefira MP4.')} /></div>
              <div className="small muted">{file.name} · {(file.blob.size / MB).toFixed(1)} MB</div>
              {file.warn && <Alert kind="warn">{file.warn}</Alert>}
            </>}
          </>}
          {tipo === 'imagem' && <>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { pick(e.target.files?.[0], 'imagem'); e.target.value = ''; }} />
            <div className="row">
              <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}><PiUploadSimple /> {file ? 'Trocar imagem' : 'Escolher da galeria'}</button>
              <span className="small muted">ou</span>
              <input className="input" style={{ flex: 1, minWidth: 180 }} value={imgUrl} onChange={(e) => { setImgUrl(e.target.value); setFile(null); }} placeholder="cole o link da imagem (https://…)" inputMode="url" />
            </div>
            {(file?.kind === 'imagem' || /^https:\/\/.{6,}/.test(imgUrl)) && <div className="ad-preview img"><img src={file?.preview ?? imgUrl} alt="Prévia" onError={() => !file && setErr('Não consegui abrir essa imagem pelo link.')} /></div>}
            {file?.kind === 'imagem' && <div className="small muted">{file.name} · {(file.blob.size / 1024).toFixed(0)} KB (reduzida para enviar mais rápido)</div>}
          </>}
          <div className="form-grid">
            <Field label="Título (opcional)"><input className="input" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Evento de sábado" /></Field>
            <Field label="Pode fechar depois de">
              <select className="input" value={f.skip_after_s} onChange={(e) => setF({ ...f, skip_after_s: e.target.value })}>{[0, 5, 10, 15, 30, 60].map((s) => <option key={s} value={s}>{s ? `${s} segundos` : 'na hora'}</option>)}</select></Field>
            <Field label="Fica ativo por">
              <select className="input" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })}>
                {[['1', '1 hora'], ['6', '6 horas'], ['24', '24 horas'], ['72', '3 dias'], ['168', '7 dias'], ['0', 'até eu encerrar']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          </div>
          <Field label="Mensagem embaixo (opcional)"><textarea className="input" style={{ fontFamily: 'inherit' }} maxLength={600} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
          {err && <Alert kind="error">{err}</Alert>}
          {progress != null && <div><div className="small">Enviando… {Math.round(progress * 100)}% (não feche esta tela)</div><Bar pct={progress * 100} /></div>}
          <div><button className="btn gold" disabled={busy || progress != null || !ready} onClick={send}><PiMegaphone /> Exibir agora para todos</button></div>
          <p className="tiny muted">Vídeos tocam com som depois que a pessoa toca na tela (regra dos celulares); antes disso aparece “Toque para assistir com som”. Use só imagens e vídeos que você tem direito de divulgar.</p>
        </div>
      </Card>
      <Card title="Anúncios publicados">
        {!data ? <Loading /> : !data.length ? <div className="small muted">Nenhum ainda.</div> : data.map((a) => (
          <div key={a.id} className="list-item mid">
            {a.kind === 'imagem' && <img className="ad-thumb" src={a.url.startsWith('/') ? API_BASE + a.url : a.url} alt="" />}
            <div style={{ flex: 1, minWidth: 0 }}><Badge k={a.ativo ? 'disponivel' : 'cancelado'}>{a.ativo ? 'no ar' : 'encerrado'}</Badge> <b>{a.title ?? (a.kind === 'imagem' ? 'Imagem' : a.kind === 'youtube' ? 'Vídeo do YouTube' : a.media_id ? 'Vídeo do celular' : 'Vídeo')}</b>
              <div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fmt.dateTime(a.created_at)} · {a.vistos} viram · {a.fechados} fecharam{a.ends_at && a.ativo ? ` · até ${fmt.dateTime(a.ends_at)}` : ''}{a.media_id ? '' : ` · ${a.url}`}</div></div>
            {a.ativo ? <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/announcements/${a.id}/end`, { body: {} }), 'Anúncio encerrado e fechado na tela de todos')) reload(); }}>Encerrar</button>
              : <button className="btn ghost sm" disabled={busy || (a.media_id == null && a.url.startsWith('/'))} onClick={async () => { if (await run(() => api(`/api/admin/announcements/${a.id}/repeat`, { body: { horas: 24 } }), 'Publicado de novo')) reload(); }}>Exibir de novo</button>}
          </div>
        ))}
      </Card>
      {files && files.files.length > 0 && (
        <Card title="Arquivos enviados" actions={<span className="small muted">{(files.total_bytes / MB).toFixed(1)} MB usados</span>}>
          {files.files.map((m: any) => (
            <div key={m.id} className="list-item mid"><div style={{ flex: 1, minWidth: 0 }}><b>{m.kind === 'imagem' ? '🖼️' : '🎬'} {m.name ?? m.kind}</b>
              <div className="tiny muted">{(m.size / MB).toFixed(1)} MB · {fmt.dateTime(m.created_at)}{m.complete ? '' : ' · envio incompleto'}{m.anuncios ? ` · em ${m.anuncios} anúncio(s)` : ''}</div></div>
              <button className="btn ghost sm" disabled={busy} aria-label="Excluir arquivo" onClick={async () => { if (await askConfirm('Excluir este arquivo? Anúncios antigos com ele deixam de abrir.') && await run(() => api(`/api/admin/media/${m.id}`, { method: 'DELETE' }), 'Arquivo excluído')) { reloadFiles(); reload(); } }}><PiTrash /></button></div>
          ))}
          <p className="tiny muted">Os arquivos ficam no banco de dados do app. No plano gratuito do Render o banco tem 1 GB: exclua vídeos antigos para liberar espaço.</p>
        </Card>
      )}
    </div>
  );
}

export function AdminContato() {
  const { data, reload } = useApi<any[]>('/api/admin/settings');
  const { run, busy } = useAction();
  const cur = data?.find((s) => s.key === 'contato')?.value;
  const [f, setF] = useState<any>(null);
  if (!data) return <Loading />;
  const v = f ?? { whatsapp: cur?.whatsapp ?? '', instagram: cur?.instagram ?? '', texto: cur?.texto ?? 'Fale com o ONOOBI' };
  const digits = String(v.whatsapp).replace(/\D/g, '');
  const ig = String(v.instagram).replace(/^@/, '').trim();
  const preview = { whatsapp: v.whatsapp, whatsapp_link: digits.length >= 8 ? `https://wa.me/${digits}` : null, instagram: ig, instagram_link: ig ? `https://instagram.com/${ig}` : null, texto: v.texto };
  return (
    <Card title={<span className="ttl-ico"><PiWhatsappLogo /> Contato e ajuda</span>}>
      <p className="small">Aparece em <b>Como usar e ajuda</b>, nas respostas da Ajuda IA e na tela de entrada (para quem não consegue entrar).</p>
      <div className="form-grid">
        <Field label="WhatsApp (com código do país)" hint="Ex.: +1 352 356 4939 (EUA) ou +55 35 9xxxx-xxxx (Brasil)"><input className="input" value={v.whatsapp} onChange={(e) => setF({ ...v, whatsapp: e.target.value })} inputMode="tel" /></Field>
        <Field label="Instagram (usuário)"><input className="input" value={v.instagram} onChange={(e) => setF({ ...v, instagram: e.target.value })} placeholder="onoobiiih_" /></Field>
        <Field label="Título"><input className="input" value={v.texto} maxLength={60} onChange={(e) => setF({ ...v, texto: e.target.value })} /></Field>
      </div>
      <div className="small muted" style={{ margin: '8px 0' }}>Prévia (toque para testar):</div>
      <ContactButtons c={preview} />
      <div style={{ marginTop: 12 }}><button className="btn" disabled={busy || !f} onClick={async () => { if (await run(() => api('/api/admin/settings/contato', { method: 'PUT', body: { value: { whatsapp: v.whatsapp.trim(), instagram: ig, texto: v.texto.trim() || 'Fale com o ONOOBI' } } }), 'Contato salvo')) { setF(null); reload(); } }}>Salvar</button></div>
    </Card>
  );
}
