// Administração v0.3: cargos, vídeo-anúncio e contato de suporte.
import { useMemo, useState } from 'react';
import { PiMegaphone, PiPencilSimple, PiPlus, PiTrash, PiWhatsappLogo } from 'react-icons/pi';
import { parseVideoUrl, youtubeEmbed } from '../../../shared/video';
import { api, fmt, useAction, useApi, type Cargo } from '../lib';
import { Alert, Badge, Card, Field, Loading, Modal } from '../ui';
import { ContactButtons } from './help';
import { CargoChip, PAINEL_LABEL } from './staff';

const PAINEL_HELP: Record<string, string> = {
  motorista: 'fretes, pátio, GPS, documentos, chat e rádio (o painel normal do motorista)',
  patio: 'filas de carga e descarga de todas as unidades',
  despacho: 'todas as cargas em andamento, fretes abertos e pátio',
  moderacao: 'denúncias do chat, apagar mensagens e silenciar',
  gerencia: 'equipe, documentos de todos, cargas, pátio e moderação',
  administracao: 'acesso total de administrador',
};
const EMOJIS = ['🚚', '⭐', '🏗️', '📋', '🛡️', '💼', '👑', '🌾', '🚜', '🧭', '🔧', '🏆', '🥇', '🎖️', '📦', '🛢️'];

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
                onClick={async () => { if (confirm(`Excluir o cargo "${c.name}"? Quem tiver esse cargo volta a ser Motorista.`) && await run(() => api(`/api/admin/cargos/${c.code}`, { method: 'DELETE' }), 'Cargo excluído')) reload(); }}><PiTrash /></button>}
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

export function AdminVideo() {
  const { data, reload } = useApi<any[]>('/api/admin/announcements');
  const { run, busy } = useAction();
  const [f, setF] = useState({ url: '', title: '', message: '', skip_after_s: '5', horas: '24' });
  const info = useMemo(() => (f.url.trim().length > 8 ? parseVideoUrl(f.url) : null), [f.url]);
  const ok = info && !('erro' in info);
  const send = async () => {
    const r = await run(() => api<any>('/api/admin/announcements', { body: { ...f, skip_after_s: Number(f.skip_after_s), horas: Number(f.horas) } }), 'Vídeo publicado: já está abrindo na tela de todos');
    if (r) { setF({ ...f, url: '', title: '', message: '' }); reload(); }
  };
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Card title={<span className="ttl-ico"><PiMegaphone /> Vídeo-anúncio para todos</span>}>
        <p className="small">O vídeo abre por cima da tela de todo mundo que estiver usando o app, com som. Quem abrir o app depois também vê, enquanto o anúncio estiver ativo. Cada pessoa vê uma vez.</p>
        <div className="stack">
          <Field label="Link do vídeo" hint="YouTube (watch, youtu.be, shorts) ou o link do ARQUIVO de vídeo do Discord (cdn.discordapp.com…), ou um link direto .mp4">
            <input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://www.youtube.com/watch?v=… ou https://cdn.discordapp.com/attachments/…" inputMode="url" /></Field>
          {info && 'erro' in info && <Alert kind="error">{info.erro}</Alert>}
          {ok && info.kind === 'youtube' && <div className="ad-preview"><iframe src={youtubeEmbed(info.video_id, { start: info.start })} title="Prévia" allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen /></div>}
          {ok && info.kind === 'video' && <div className="ad-preview"><video src={f.url.trim()} controls playsInline preload="metadata" /></div>}
          {ok && info.kind === 'video' && info.discord && <Alert kind="warn">Links de arquivo do Discord param de funcionar depois de um tempo{info.expires_at ? <> — este, segundo o próprio link, vale até <b>{fmt.dateTime(info.expires_at)}</b></> : ''}. Para vídeos que vão ficar muito tempo no ar, prefira o YouTube (pode ser “não listado”).</Alert>}
          <div className="form-grid">
            <Field label="Título (opcional)"><input className="input" maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Evento de sábado" /></Field>
            <Field label="Pode fechar depois de">
              <select className="input" value={f.skip_after_s} onChange={(e) => setF({ ...f, skip_after_s: e.target.value })}>{[0, 5, 10, 15, 30, 60].map((s) => <option key={s} value={s}>{s ? `${s} segundos` : 'na hora'}</option>)}</select></Field>
            <Field label="Fica ativo por">
              <select className="input" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })}>
                {[['1', '1 hora'], ['6', '6 horas'], ['24', '24 horas'], ['72', '3 dias'], ['168', '7 dias'], ['0', 'até eu encerrar']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          </div>
          <Field label="Mensagem embaixo do vídeo (opcional)"><textarea className="input" style={{ fontFamily: 'inherit' }} maxLength={600} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
          <div><button className="btn gold" disabled={busy || !ok} onClick={send}><PiMegaphone /> Exibir agora para todos</button></div>
          <p className="tiny muted">Os celulares só deixam o vídeo tocar com som depois que a pessoa tocou na tela; se ela ainda não tocou, aparece o botão “Toque para assistir com som”. Use só vídeos que você tem direito de divulgar.</p>
        </div>
      </Card>
      <Card title="Anúncios publicados">
        {!data ? <Loading /> : !data.length ? <div className="small muted">Nenhum ainda.</div> : data.map((a) => (
          <div key={a.id} className="list-item mid">
            <div style={{ flex: 1, minWidth: 0 }}><Badge k={a.ativo ? 'disponivel' : 'cancelado'}>{a.ativo ? 'no ar' : 'encerrado'}</Badge> <b>{a.title ?? (a.kind === 'youtube' ? 'Vídeo do YouTube' : 'Vídeo')}</b>
              <div className="tiny muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fmt.dateTime(a.created_at)} · {a.vistos} viram · {a.fechados} fecharam{a.ends_at && a.ativo ? ` · até ${fmt.dateTime(a.ends_at)}` : ''} · {a.url}</div></div>
            {a.ativo ? <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/announcements/${a.id}/end`, { body: {} }), 'Anúncio encerrado e fechado na tela de todos')) reload(); }}>Encerrar</button>
              : <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/announcements/${a.id}/repeat`, { body: { horas: 24 } }), 'Publicado de novo')) reload(); }}>Exibir de novo</button>}
          </div>
        ))}
      </Card>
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
