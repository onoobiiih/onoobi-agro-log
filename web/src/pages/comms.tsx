// Comunicação entre jogadores pelo app: chat por canais e rádio PX (aperte para falar).
import { useEffect, useRef, useState } from 'react';
import { PiArrowLeft, PiCaretLeft, PiCaretRight, PiChatsCircle, PiFlag, PiPaperPlaneRight, PiProhibit, PiRadio, PiTrash, PiUser } from 'react-icons/pi';
import { api, fmt, useAction, useApi, useApp, useRoute, go } from '../lib';
import { radio, useRadio } from '../radio';
import { Alert, Badge, Empty, Loading, Tabs } from '../ui';
import { PttRecorder } from '../voice';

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
                  <button className="btn ghost sm" disabled={busy} onClick={async () => { if (confirm(`Bloquear ${m.name.split(' — ')[0]}? Você deixa de ver as mensagens e transmissões dessa pessoa.`) && await run(() => api(`/api/chat/block/${m.user_id}`, { body: {} }), 'Pessoa bloqueada')) { setMenu(null); setConv((c: any) => ({ ...c, messages: c.messages.filter((x: any) => x.user_id !== m.user_id) })); } }}><PiProhibit /> Bloquear</button>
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

function Radio() {
  const r = useRadio();
  const { data, reload } = useApi<any>('/api/radio', []);
  const { run, busy } = useAction();
  const [rec, setRec] = useState<PttRecorder | null>(null);
  const [talkMs, setTalkMs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [cs, setCs] = useState('');
  const t0 = useRef(0);
  const { data: recent, reload: reloadRecent } = useApi<any[]>(`/api/radio/${r.ch}/recent`, [r.ch], ['radio']);
  useEffect(() => { if (data) setCs(data.callsign ?? ''); }, [data?.callsign]);
  useEffect(() => { const t = setTimeout(reload, 400); return () => clearTimeout(t); }, [r.on, r.ch]);
  useEffect(() => { if (!rec) return; const i = setInterval(() => setTalkMs(performance.now() - t0.current), 100); return () => clearInterval(i); }, [rec]);
  const maxS = data?.max_s ?? 20;
  useEffect(() => { if (rec && talkMs > maxS * 1000) stop(); }, [talkMs]);
  const start = async () => {
    setErr(null);
    if (!r.on) radio.setOn(true);
    if (!PttRecorder.supported()) { setErr('Este navegador não permite gravar áudio.'); return; }
    const p = new PttRecorder();
    try { await p.start(); t0.current = performance.now(); setTalkMs(0); setRec(p); } catch { setErr('Microfone indisponível: permita o acesso ao microfone para transmitir.'); }
  };
  const stop = async () => {
    const p = rec; setRec(null);
    if (!p) return;
    const clip = await p.stop();
    if (!clip) return;
    const res = await run(() => api<any>(`/api/radio/${r.ch}/transmit`, { body: { mime: clip.mime, duration_ms: clip.ms, audio_b64: clip.b64 } }));
    if (res) { reloadRecent(); reload(); }
  };
  const label = data?.channels?.[r.ch - 1]?.label;
  const listeners = data?.channels?.[r.ch - 1]?.listeners ?? 0;
  return (
    <div className="radio-box">
      {data && !data.ativo && <Alert kind="warn">O rádio está desativado pela administração.</Alert>}
      <div className="radio-face">
        <div className={`radio-led ${r.receiving ? 'rx' : rec ? 'tx' : r.on ? 'on' : ''}`} />
        <div className="radio-lcd">
          <div className="radio-ch">CH {String(r.ch).padStart(2, '0')}</div>
          <div className="radio-sub">{rec ? `TRANSMITINDO ${(talkMs / 1000).toFixed(1)}s` : r.receiving ? `RECEBENDO: ${r.receiving.who}` : r.on ? `${label ?? 'canal livre'} · ${listeners} na escuta` : 'DESLIGADO'}</div>
        </div>
        <div className="radio-knobs">
          <button className="icon-btn" onClick={() => radio.setCh(r.ch - 1)} aria-label="Canal anterior"><PiCaretLeft /></button>
          <button className={`btn ${r.on ? '' : 'ghost'}`} onClick={() => radio.setOn(!r.on)}>{r.on ? 'Ligado' : 'Ligar'}</button>
          <button className="icon-btn" onClick={() => radio.setCh(r.ch + 1)} aria-label="Próximo canal"><PiCaretRight /></button>
        </div>
      </div>
      <button className={`ptt ${rec ? 'talking' : ''}`} disabled={busy || data?.ativo === false}
        onPointerDown={(e) => { e.preventDefault(); (e.target as HTMLElement).setPointerCapture?.(e.pointerId); start(); }}
        onPointerUp={() => stop()} onPointerCancel={() => stop()} onContextMenu={(e) => e.preventDefault()} aria-label="Aperte e segure para falar">
        <PiRadio /><span>{rec ? 'Solte para enviar' : 'Aperte e segure para falar'}</span>
      </button>
      {err && <Alert kind="error">{err}</Alert>}
      <div className="tiny muted">Até {maxS} s por transmissão. Quem estiver sintonizado no mesmo canal ouve na hora, em qualquer servidor do jogo — o rádio é do app. O rádio continua ligado nas outras telas (GPS, painel).</div>
      <div className="card flat" style={{ marginTop: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}><b>Últimas no CH {r.ch}</b><span className="tiny muted">guardadas por até 24 h</span></div>
        {!recent?.length ? <div className="small muted">Nenhuma transmissão recente neste canal.</div> : recent.map((x) => (
          <div key={x.id} className="list-item"><PiRadio /><div style={{ flex: 1 }}><b>{x.who}</b><div className="tiny muted">{fmt.rel(x.created_at)} · {(x.duration_ms / 1000).toFixed(1)} s</div></div>
            <button className="btn ghost sm" onClick={async () => { const c = await run(() => api<any>(`/api/radio/clip/${x.id}`)); if (c) { radio.replayClip(c.audio_b64, c.mime, x.who, c.tts); } }}>Ouvir</button></div>
        ))}
      </div>
      <form className="row" style={{ marginTop: 10 }} onSubmit={async (e) => { e.preventDefault(); if (await run(() => api('/api/me/radio', { method: 'PUT', body: { callsign: cs || null } }), 'Apelido de rádio salvo')) reload(); }}>
        <input className="input" value={cs} onChange={(e) => setCs(e.target.value)} placeholder="Seu apelido no rádio (ex.: Batista 163)" maxLength={24} aria-label="Apelido de rádio" />
        <button className="btn ghost">Salvar</button>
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
      {tab === 'chat' ? <Chat /> : <Radio />}
    </div>
  );
}
