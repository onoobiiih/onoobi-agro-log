// Comunicação entre jogadores pelo app: chat por canais e rádio PX (aperte para falar).
import { useEffect, useRef, useState } from 'react';
import { PiArrowLeft, PiChatsCircle, PiFlag, PiPaperPlaneRight, PiProhibit, PiTrash, PiUser } from 'react-icons/pi';
import { api, fmt, useAction, useApi, useApp, useRoute, go } from '../lib';
import { Alert, Badge, Empty, Loading, Tabs } from '../ui';
import { PxRadio } from './pxradio';
import { askConfirm } from '../confirm';

function Chat() {
  const { me } = useApp();
  const { query } = useRoute();
  const { data: channels, reload: reloadCh, setData: setCh } = useApi<any[]>('/api/chat/channels', [], []);
  const [cur, setCur] = useState<string | null>(query.get('canal'));
  const { data: conv, setData: setConv } = useApi<any>(cur ? `/api/chat/${cur}/messages` : null, [cur]);
  const [text, setText] = useState('');
  const [menu, setMenu] = useState<number | null>(null);
  const { run, busy } = useAction();
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [conv?.messages?.length, cur]);
  const curRef = useRef(cur);
  curRef.current = cur;
  const chRef = useRef(channels);
  chRef.current = channels;
  useEffect(() => {
    const on = (e: Event) => {
      const ev = (e as CustomEvent).detail;
      const c0 = curRef.current;
      if (ev?.type === 'chat') {
        if (ev.channel === c0) {
          setConv((c: any) => (c && !c.messages.some((m: any) => m.id === ev.message.id) ? { ...c, messages: [...c.messages, ev.message] } : c));
          api(`/api/chat/${c0}/read`, { body: { last_id: ev.message.id } }).catch(() => {});
        } else {
          setCh((cs) => cs?.map((c) => (c.id === ev.channel && ev.message.user_id !== me?.id ? { ...c, unread: c.unread + 1, last: { body: ev.message.body, name: ev.message.name } } : c)) ?? cs);
          if (!chRef.current?.some((c) => c.id === ev.channel)) reloadCh();
        }
      }
      if (ev?.type === 'chat_deleted' && ev.channel === c0) setConv((c: any) => c && { ...c, messages: c.messages.map((m: any) => (m.id === ev.id ? { ...m, deleted: true, body: null } : m)) });
    };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, [me?.id]);
  useEffect(() => {
    if (!cur || !conv?.messages?.length) return;
    const last = conv.messages.at(-1).id;
    api(`/api/chat/${cur}/read`, { body: { last_id: last } }).catch(() => {});
    setCh((cs) => cs?.map((c) => (c.id === cur ? { ...c, unread: 0 } : c)) ?? cs);
  }, [cur, conv?.messages?.length]);
  const send = async () => {
    const t = text.trim();
    if (!t || !cur) return;
    const m = await run(() => api<any>(`/api/chat/${cur}/messages`, { body: { text: t } }));
    if (m) { setText(''); setConv((c: any) => (c && !c.messages.some((x: any) => x.id === m.id) ? { ...c, messages: [...c.messages, m] } : c)); }
  };
  const openDm = async (userId: string) => { const r = await run(() => api<any>(`/api/chat/dm/${userId}`)); if (r) { setMenu(null); await reloadCh(); setCur(r.channel); } };
  // #/comunicacao?dm=<id> abre a conversa privada (usado pelos painéis de pátio, despacho e gerência)
  const dmParam = query.get('dm');
  useEffect(() => { if (dmParam && dmParam !== me?.id) openDm(dmParam); }, [dmParam]);
  if (!channels) return <Loading />;
  if (!cur) {
    return (
      <div className="stack" style={{ gap: 8 }}>
        {channels.map((c) => (
          <button key={c.id} className="list-item chat-ch" onClick={() => setCur(c.id)}>
            <span className={`ch-ico ${c.kind}`}>{c.kind === 'dm' ? <PiUser /> : '#'}</span>
            <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}><b>{c.title}</b><div className="small muted ellipsis">{c.last ? `${c.last.name.split(' — ')[0]}: ${c.last.body}` : 'Sem mensagens ainda'}</div></div>
            {c.unread > 0 && <Badge tone="gold">{c.unread}</Badge>}
          </button>
        ))}
        <div className="tiny muted">Canais: geral (todos), estrada do seu estado, sua empresa e cada carga ativa. Toque no nome de alguém para conversar em particular. Seja respeitoso: mensagens podem ser denunciadas e moderadas.</div>
      </div>
    );
  }
  return (
    <div className="chat-box">
      <div className="chat-head"><button className="icon-btn" onClick={() => setCur(null)} aria-label="Voltar aos canais"><PiArrowLeft /></button><b>{conv?.title ?? '…'}</b></div>
      <div className="chat-msgs">
        {!conv ? <Loading /> : !conv.messages.length ? <Empty text="Nenhuma mensagem. Diga olá!" icon={<PiChatsCircle />} /> : conv.messages.map((m: any) => {
          const mine = m.user_id === me?.id;
          return (
            <div key={m.id} className={`chat-msg ${mine ? 'mine' : ''}`}>
              {!mine && <button className="chat-name link" onClick={() => setMenu(menu === m.id ? null : m.id)}>{m.callsign ?? m.name.split(' — ')[0]}</button>}
              <div className="chat-bubble">{m.deleted ? <i className="muted">mensagem removida</i> : m.body}</div>
              <div className="tiny muted">{fmt.rel(m.created_at)}{mine && !m.deleted && <button className="link" onClick={async () => { if (await run(() => api(`/api/chat/messages/${m.id}`, { method: 'DELETE' }), 'Mensagem apagada')) setConv((c: any) => ({ ...c, messages: c.messages.map((x: any) => (x.id === m.id ? { ...x, deleted: true, body: null } : x)) })); }}><PiTrash /> apagar</button>}</div>
              {menu === m.id && (
                <div className="chat-menu">
                  <button className="btn ghost sm" onClick={() => openDm(m.user_id)}><PiUser /> Mensagem privada</button>
                  <button className="btn ghost sm" disabled={busy} onClick={async () => { const reason = prompt('Motivo da denúncia (opcional):'); if (reason !== null && await run(() => api(`/api/chat/messages/${m.id}/report`, { body: { reason } }), 'Denúncia enviada à moderação')) setMenu(null); }}><PiFlag /> Denunciar</button>
                  <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await askConfirm(`Bloquear ${m.name.split(' — ')[0]}? Você deixa de ver as mensagens e transmissões dessa pessoa.`) && await run(() => api(`/api/chat/block/${m.user_id}`, { body: {} }), 'Pessoa bloqueada')) { setMenu(null); setConv((c: any) => ({ ...c, messages: c.messages.filter((x: any) => x.user_id !== m.user_id) })); } }}><PiProhibit /> Bloquear</button>
                </div>
              )}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input className="input" value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} placeholder="Escreva uma mensagem…" aria-label="Mensagem" />
        <button className="btn" disabled={busy || !text.trim()} aria-label="Enviar"><PiPaperPlaneRight /></button>
      </form>
    </div>
  );
}

export function CommsPage() {
  const { parts } = useRoute();
  const tab = parts[1] === 'radio' ? 'radio' : 'chat';
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiChatsCircle /> Comunicação</h1><p>Chat e rádio PX entre jogadores do app, mesmo em servidores diferentes do jogo.</p></div></div>
      <Tabs tabs={[['chat', 'Chat'], ['radio', 'Rádio PX']]} value={tab} onChange={(v) => go(v === 'radio' ? '/comunicacao/radio' : '/comunicacao')} />
      {tab === 'chat' ? <Chat /> : <PxRadio />}
    </div>
  );
}
