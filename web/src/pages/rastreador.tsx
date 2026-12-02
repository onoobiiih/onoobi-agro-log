// RASTREADOR — terminal embarcado do motorista, com cara de aparelho de cabine: moldura, tela, teclado numérico, setas,
// teclas de função, LEDs, relógio, identificação do veículo e botão de emergência (segure 2 s).
import { useEffect, useMemo, useRef, useState } from 'react';
import { PiCaretDown, PiCaretLeft, PiCaretRight, PiCaretUp, PiMicrophone, PiStop, PiCamera, PiFilePdf, PiInfo } from 'react-icons/pi';
import { api, fmt, useAction, useApi, useApp, useHoldAds } from '../lib';
import { askConfirm } from '../confirm';
import { canRecord, compressImage, mediaSrc, recorderMime, uploadMedia } from '../media';
import { CONN_LABEL, ESTAB_ICON, SegLegend, TacoDisc, TacoTimeline, hm, openPdf, trkBeep } from '../fleetui';
import { Alert, Loading } from '../ui';

type Screen = 'inicio' | 'msg' | 'macro' | 'mais' | 'viagem' | 'check' | 'cartao' | 'jornada' | 'disco';
const MORE: [Screen, string][] = [['viagem', 'Viagem e plano de rota'], ['check', 'Checklist de saída'], ['cartao', 'Cartão de abastecimento'], ['jornada', 'Jornada e tacógrafo']];
const COMB: Record<string, string> = { diesel_s10: 'Diesel S10', diesel_s500: 'Diesel S500', arla: 'ARLA 32', gasolina: 'Gasolina', etanol: 'Etanol' };
const gameClock = (m: number | null | undefined) => (m == null ? null : `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`);

export function RastreadorPage() {
  const { me } = useApp();
  const { data, reload, setData } = useApi<any>('/api/rastreador', [], ['rastreador_msg', 'bloqueio', 'macro', 'risco_status', 'load_updated']);
  const { run, busy } = useAction();
  const [screen, setScreen] = useState<Screen>('inicio');
  const [sel, setSel] = useState(0);
  const [buf, setBuf] = useState('');
  const [macro, setMacro] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [openMsg, setOpenMsg] = useState<any>(null);
  const [draft, setDraft] = useState('');
  const [now, setNow] = useState(new Date());
  const [press, setPress] = useState<string | null>(null);
  const seen = useRef<Set<number>>(new Set());
  useHoldAds(true);   // o terminal é operacional: anúncios em tela cheia esperam o motorista sair dele

  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  // telemetria ao vivo: atualiza velocidade, combustível etc. sem recarregar tudo
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent).detail;
      if (m?.type !== 'telemetry' || m.user_id !== me?.id || !m.state) return;
      setData((d: any) => d && ({ ...d, estado: { ...(d.estado ?? {}), conn: m.paused ? 'pausado' : 'online', velocidade_kmh: m.state.speed_kmh, limite_kmh: m.state.limit_kmh,
        combustivel_l: m.state.fuel_l, combustivel_pct: m.state.fuel_capacity_l ? Math.round((m.state.fuel_l / m.state.fuel_capacity_l) * 1000) / 10 : null, motor: m.state.engine_on,
        hodometro_km: m.state.odometer_km, posicao: m.state.position ? { x: m.state.position.x, z: m.state.position.z } : null, nav_km: m.state.nav_km, nav_min_jogo: m.state.nav_min,
        freio_estacionamento: m.state.parking_brake, dano_carga_pct: m.state.cargo_damage_pct, direcao_continua_min_jogo: m.state.cont_game_min,
        km_viagem: m.trip?.driven_km ?? d.estado?.km_viagem, game_time: m.state.game_time_min } }));
    };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, [me?.id]);
  // alerta sonoro para mensagem nova da central
  useEffect(() => {
    if (!data) return;
    const fresh = data.mensagens.filter((m: any) => !m.minha && !m.read_at && !seen.current.has(m.id));
    if (seen.current.size && fresh.length) trkBeep(fresh.some((m: any) => m.priority === 'urgente') ? 3 : 1);
    for (const m of data.mensagens) seen.current.add(m.id);
    if (!seen.current.size) seen.current.add(-1);
  }, [data?.mensagens]);

  const pendingAck = useMemo(() => (data?.mensagens ?? []).find((m: any) => m.requires_ack && !m.acked_at), [data]);
  const inbox = useMemo(() => [...(data?.mensagens ?? [])].reverse(), [data]);
  // teclado do computador também opera o terminal (fora dos campos de texto)
  const keyRef = useRef<(k: string) => void>(() => {});
  useKeyboard((k) => keyRef.current(k));
  if (!data) return <Loading />;
  const st = data.estado ?? {};
  const conn = st.conn ?? 'sem_telemetria';
  const blk = data.bloqueio;
  const over = st.velocidade_kmh != null && st.limite_kmh > 0 && st.velocidade_kmh > st.limite_kmh * 1.1;

  const listLen = screen === 'macro' ? data.macros.length : screen === 'msg' ? inbox.length : screen === 'mais' ? MORE.length : 0;
  const go = (s: Screen) => { setScreen(s); setSel(0); setMacro(null); setOpenMsg(null); setBuf(''); };
  const tap = (k: string) => { setPress(k); setTimeout(() => setPress(null), 120); };
  const openMacro = (m: any) => {
    if (!m) return;
    setMacro(m); setForm({}); setScreen('macro');
  };
  const sendMacro = async () => {
    if (!macro) return;
    if (macro.tipo === 'emergencia' && !(await askConfirm(`Enviar "${macro.label}" para a central agora?`, { danger: true, ok: 'Enviar' }))) return;
    const r = await run(() => api('/api/rastreador/macro', { body: { macro: macro.code, data: form } }), (x: any) => `Macro ${macro.numero} enviada${x.status === 'pendente' ? ' — aguardando a central' : ''}`);
    if (r) { trkBeep(1, 980); if (r.aviso) setTimeout(() => api('/api/rastreador').then(setData), 300); setMacro(null); setForm({}); reload(); }
  };
  const openMessage = async (m: any) => {
    setOpenMsg(m);
    if (!m.minha && !m.read_at) { await api(`/api/rastreador/mensagens/${m.id}/lida`, { body: {} }).catch(() => {}); reload(); }
  };
  const ack = async (m: any) => { if (await run(() => api(`/api/rastreador/mensagens/${m.id}/confirmar`, { body: {} }), 'Leitura confirmada')) { setOpenMsg(null); reload(); } };
  const reply = async (body: string, replyTo?: number) => {
    if (!body.trim()) return;
    if (await run(() => api('/api/rastreador/mensagens', { body: { body, reply_to: replyTo } }), 'Enviada para a central')) { setDraft(''); setOpenMsg(null); reload(); }
  };
  const key = (k: string) => {
    tap(k);
    if (/^\d$/.test(k)) { setBuf((b) => (b + k).slice(-3)); if (screen !== 'macro' || macro) { setScreen('macro'); setMacro(null); } return; }
    if (k === '*') { setBuf(''); return; }
    if (k === 'up') setSel((s) => Math.max(0, s - 1));
    if (k === 'down') setSel((s) => Math.min(Math.max(0, listLen - 1), s + 1));
    if (k === 'left') { if (macro) setMacro(null); else if (openMsg) setOpenMsg(null); else if (['viagem', 'check', 'cartao', 'jornada'].includes(screen)) go('mais'); else if (screen === 'disco') go('jornada'); else go('inicio'); }
    if (k === 'ok' || k === '#' || k === 'right') {
      if (buf) { const m = data.macros.find((x: any) => String(x.numero) === String(Number(buf))); setBuf(''); if (m) openMacro(m); else trkBeep(2, 440); return; }
      if (screen === 'macro' && macro) { if (k !== 'right') sendMacro(); return; }
      if (screen === 'macro') openMacro(data.macros[sel]);
      if (screen === 'msg' && !openMsg) openMessage(inbox[sel]);
      if (screen === 'mais') go(MORE[sel][0]);
    }
  };
  keyRef.current = key;

  const soft = (['inicio', 'msg', 'macro', 'mais'] as Screen[]);
  const softOn = (s: Screen) => (s === 'mais' ? ['mais', 'viagem', 'check', 'cartao', 'jornada', 'disco'].includes(screen) : screen === s);
  const led = conn === 'online' ? 'g' : conn === 'pausado' ? 'a' : 'r';

  return (
    <div className="stack">
      <div className="page-head"><div><h1>Rastreador</h1><p>Terminal de bordo: mensagens com a central, macros, viagem, checklist, cartão e jornada.</p></div></div>
      <div className="trk-wrap">
        <div className="trk" aria-label="Terminal rastreador">
          <div className="trk-top">
            <span className="trk-brand">ONOOBI <b>TRK-7</b></span>
            <span className="trk-leds">
              <span className={`trk-led ${led}`} title={CONN_LABEL[conn]}><i />TEL</span>
              <span className={`trk-led ${data.nao_lidas ? 'a' : ''}`}><i />MSG</span>
              <span className={`trk-led ${blk ? 'r' : ''}`}><i />BLQ</span>
            </span>
            <span>{data.veiculo?.plate ?? 'SEM VEÍCULO'}</span>
          </div>

          <div className="trk-screen" role="region" aria-live="polite">
            <div className="trk-status">
              <span>{CONN_LABEL[conn]}</span>
              <span>{now.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}{(st.game_time ?? st.hora_jogo_min) != null ? ` · jogo ${gameClock(st.game_time ?? st.hora_jogo_min)}` : ''}</span>
              <span>{data.org?.name?.split(' ')[0] ?? 'AUTÔNOMO'}</span>
            </div>
            {buf && <div className="trk-buf">MACRO {buf}_</div>}

            {pendingAck && (
              <div className={`trk-overlay ${pendingAck.priority === 'urgente' || pendingAck.kind === 'bloqueio' ? 'red' : ''}`}>
                <div className="trk-title"><span>⚠ Mensagem importante</span><span>{fmt.dateTime(pendingAck.created_at)}</span></div>
                <div style={{ fontSize: '.9rem', color: '#fff', lineHeight: 1.5 }}>{pendingAck.body}</div>
                <div className="tiny" style={{ color: '#7fd99a' }}>A central pede confirmação de leitura antes de você seguir operando. Emergência continua liberada.</div>
                <div className="row" style={{ gap: 6, marginTop: 'auto' }}>
                  {(pendingAck.quick_replies ?? []).map((q: string) => <button key={q} className="trk-chip" disabled={busy} onClick={async () => { await reply(q, pendingAck.id); await ack(pendingAck); }}>{q}</button>)}
                  <button className="trk-chip" disabled={busy} onClick={() => ack(pendingAck)} style={{ marginLeft: 'auto', fontWeight: 800 }}>CONFIRMAR LEITURA</button>
                </div>
              </div>
            )}

            {screen === 'inicio' && <HomeScreen data={data} st={st} over={over} />}

            {screen === 'msg' && !openMsg && (
              <>
                <div className="trk-title"><span>Mensagens</span><span>{data.nao_lidas} nova(s)</span></div>
                <div className="trk-list">
                  {inbox.length === 0 && <div className="tiny">Nenhuma mensagem.</div>}
                  {inbox.map((m: any, i: number) => (
                    <div key={m.id} className={`trk-msg ${m.minha ? 'mine' : ''} ${m.priority === 'urgente' ? 'urgente' : ''} ${!m.minha && !m.read_at ? 'unread' : ''} ${i === sel ? 'trk-line sel' : ''}`} onClick={() => { setSel(i); openMessage(m); }}>
                      <div className="ellipsis">{m.minha ? '› ' : ''}{m.body}</div>
                      <div className="meta"><span>{m.minha ? 'enviada' : m.from_name ?? 'central'}</span><span>{fmt.dateTime(m.created_at)}</span>
                        {m.minha ? <span>{m.read_at ? '✓✓ lida' : '✓ entregue'}</span> : m.requires_ack ? <span>{m.acked_at ? 'confirmada' : 'CONFIRMAR'}</span> : null}</div>
                    </div>
                  ))}
                </div>
                <div className="row" style={{ gap: 6, marginTop: 8 }}>
                  <input className="trk-input" style={{ flex: 1 }} placeholder="Escreva para a central…" value={draft} maxLength={1000} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && reply(draft)} />
                  <button className="trk-chip" disabled={busy || !draft.trim()} onClick={() => reply(draft)}>ENVIAR</button>
                  <VoiceButton onSent={reload} />
                </div>
              </>
            )}
            {screen === 'msg' && openMsg && (
              <>
                <div className="trk-title"><span>{openMsg.minha ? 'Enviada' : `De: ${openMsg.from_name ?? 'Central'}`}</span><span>{openMsg.priority !== 'normal' ? openMsg.priority.toUpperCase() : ''}</span></div>
                <div style={{ color: '#fff', fontSize: '.88rem', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{openMsg.body}</div>
                {openMsg.media_url && <audio controls src={mediaSrc(openMsg.media_url)} style={{ width: '100%', marginTop: 8 }} />}
                <div className="trk-msg meta" style={{ marginTop: 8, border: 0 }}>
                  <span>Recebida {fmt.dateTime(openMsg.delivered_at ?? openMsg.created_at)}</span>{openMsg.read_at && <span>Lida {fmt.dateTime(openMsg.read_at)}</span>}
                  {openMsg.acked_at && <span>Confirmada {fmt.dateTime(openMsg.acked_at)}</span>}
                </div>
                {!openMsg.minha && (
                  <div className="row" style={{ gap: 6, marginTop: 8 }}>
                    {(openMsg.quick_replies?.length ? openMsg.quick_replies : ['Ciente', 'OK', 'Ligo em seguida']).map((q: string) => <button key={q} className="trk-chip" disabled={busy} onClick={() => reply(q, openMsg.id)}>{q}</button>)}
                    {openMsg.requires_ack && !openMsg.acked_at && <button className="trk-chip" onClick={() => ack(openMsg)}>CONFIRMAR LEITURA</button>}
                  </div>
                )}
                <button className="trk-chip" style={{ marginTop: 10 }} onClick={() => setOpenMsg(null)}>◀ VOLTAR</button>
              </>
            )}

            {screen === 'macro' && !macro && (
              <>
                <div className="trk-title"><span>Macros</span><span>digite o nº + OK</span></div>
                <div className="trk-list">
                  {data.macros.map((m: any, i: number) => (
                    <div key={m.code} className={`trk-line ${i === sel ? 'sel' : ''}`} onClick={() => { setSel(i); openMacro(m); }}>
                      <span className="n">{String(m.numero).padStart(2, '0')}</span><span className="lbl">{m.label}</span>
                      <span className="tag">{m.tipo === 'solicitacao' ? 'pedido' : m.tipo === 'emergencia' ? 'urgente' : m.obrigatoria ? 'obrig.' : ''}</span>
                    </div>
                  ))}
                </div>
                {data.eventos?.length > 0 && <div className="tiny" style={{ marginTop: 6, color: '#7fd99a' }}>Último: {data.eventos[0].label} · {data.eventos[0].status.replace(/_/g, ' ')} · {fmt.dateTime(data.eventos[0].created_at)}</div>}
              </>
            )}
            {screen === 'macro' && macro && (
              <>
                <div className="trk-title"><span>{String(macro.numero).padStart(2, '0')} · {macro.label}</span><span>{macro.tipo === 'solicitacao' ? 'PEDIDO' : macro.tipo === 'emergencia' ? 'URGENTE' : ''}</span></div>
                <div className="tiny" style={{ color: '#7fd99a', marginBottom: 8 }}>Vai junto: hora, posição da telemetria ({conn === 'online' ? 'agora' : 'sem sinal — sem posição'}), caminhão, viagem e motorista.</div>
                <div className="stack" style={{ gap: 6 }}>
                  {(macro.campos ?? []).map((f: any) => (
                    <label key={f.k} className="tiny" style={{ display: 'flex', flexDirection: 'column', gap: 3, color: '#b9f5c8' }}>{f.label}
                      <input className="trk-input" inputMode={f.tipo === 'numero' ? 'decimal' : 'text'} value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />
                    </label>
                  ))}
                  {macro.code === 'solicitar_abastecimento' && st.combustivel_pct != null && <div className="tiny" style={{ color: '#f5d76e' }}>Tanque agora: {fmt.n(st.combustivel_pct, 0)}% (telemetria) — vai junto no pedido.</div>}
                </div>
                <div className="row" style={{ gap: 6, marginTop: 10 }}>
                  <button className="trk-chip" onClick={() => setMacro(null)}>◀ VOLTAR</button>
                  <button className={`trk-chip ${macro.tipo === 'emergencia' ? 'red' : ''}`} disabled={busy} onClick={sendMacro} style={{ marginLeft: 'auto', fontWeight: 800 }}>ENVIAR (OK)</button>
                </div>
              </>
            )}

            {screen === 'mais' && (
              <>
                <div className="trk-title"><span>Menu</span></div>
                <div className="trk-list">
                  {MORE.map(([s, l], i) => <div key={s} className={`trk-line ${i === sel ? 'sel' : ''}`} onClick={() => go(s)}><span className="n">{i + 1}.</span><span className="lbl">{l}</span>
                    <span className="tag">{s === 'check' && data.checklist.exigido && !data.checklist.liberado ? 'pendente' : ''}</span></div>)}
                </div>
              </>
            )}
            {screen === 'viagem' && <TripScreen data={data} reload={reload} />}
            {screen === 'check' && <ChecklistScreen data={data} reload={reload} />}
            {screen === 'cartao' && <CardScreen data={data} />}
            {screen === 'jornada' && <JourneyScreen data={data} onDisc={() => setScreen('disco')} onMacro={(code) => openMacro(data.macros.find((m: any) => m.code === code))} />}
            {screen === 'disco' && <DiscScreen />}

            <div className="trk-soft">{['INÍCIO', 'MSG', 'MACRO', 'MAIS'].map((l, i) => <span key={l} className={softOn(soft[i]) ? 'on' : ''}>{l}{i === 1 && data.nao_lidas ? ` (${data.nao_lidas})` : ''}</span>)}</div>
          </div>

          <div className="trk-fkeys">
            {(['inicio', 'msg', 'macro', 'mais'] as Screen[]).map((s, i) => (
              <button key={s} className={`trk-key ${softOn(s) ? 'on' : ''} ${press === `f${i}` ? 'press' : ''}`} onClick={() => { tap(`f${i}`); go(s); }}>F{i + 1}<small>{['INÍCIO', 'MENSAGENS', 'MACROS', 'MAIS'][i]}</small></button>
            ))}
          </div>
          <div className="trk-keys">
            <div className="trk-dpad">
              <span /><button className="trk-key" aria-label="Para cima" onClick={() => key('up')}><PiCaretUp /></button><span />
              <button className="trk-key" aria-label="Voltar" onClick={() => key('left')}><PiCaretLeft /></button>
              <button className="trk-key ok" onClick={() => key('ok')}>OK</button>
              <button className="trk-key" aria-label="Avançar" onClick={() => key('right')}><PiCaretRight /></button>
              <span /><button className="trk-key" aria-label="Para baixo" onClick={() => key('down')}><PiCaretDown /></button><span />
            </div>
            <div className="trk-pad">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'].map((k) => <button key={k} className={`trk-key ${press === k ? 'press' : ''}`} onClick={() => key(k)}>{k}</button>)}
            </div>
            <SosButton onFire={async () => { const r = await run(() => api('/api/rastreador/macro', { body: { macro: 'emergencia' } }), 'EMERGÊNCIA enviada à central'); if (r) { trkBeep(3, 660); reload(); } }} />
          </div>
          <div className="trk-foot"><span>ID {data.veiculo?.plate ?? '—'} · {data.motorista.name.split(' — ')[0]}</span><span>{data.org ? data.org.name : 'Motorista autônomo'}</span></div>
        </div>
      </div>
      <Alert kind="info"><PiInfo style={{ display: 'none' }} />Os dados de posição, velocidade, combustível e jornada vêm da telemetria do jogo; sem o jogo aberto, o terminal mostra "sem telemetria" e não inventa valores.
        O SDK do jogo só lê o caminhão: bloqueios e autorizações valem dentro do app (fretes, saída do pátio, filas e entregas), nunca desligando o caminhão no jogo.</Alert>
    </div>
  );
}

function useKeyboard(fn: (k: string) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.modal-back, .confirm-back')) return;
      const map: Record<string, string> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Escape: 'left' };
      const k = map[e.key] ?? (/^[0-9*#]$/.test(e.key) ? e.key : null);
      if (!k) return;
      e.preventDefault();
      ref.current(k);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
}

function HomeScreen({ data, st, over }: { data: any; st: any; over: boolean }) {
  const blk = data.bloqueio;
  return (
    <>
      {blk && <div className="trk-alert">⛔ {blk.status === 'aguardando_parada' ? 'BLOQUEIO PROGRAMADO (aplica quando parar)' : blk.status === 'desbloqueio_solicitado' ? 'BLOQUEADO — desbloqueio solicitado' : 'VEÍCULO BLOQUEADO'}: {blk.label}{blk.note ? ` — ${blk.note}` : ''}</div>}
      {data.restricao && <div className="trk-alert warn">⚠ Reservas suspensas pela central de risco: {data.restricao.title}</div>}
      {data.checklist.exigido && data.carga && !data.checklist.liberado && <div className="trk-alert warn">☑ Checklist de saída pendente {data.checklist.ultimo?.status === 'enviado' ? '(aguardando aprovação)' : ''} — MAIS › Checklist</div>}
      {data.carga?.retida && <div className="trk-alert">📦 Entrega retida no app até o desbloqueio.</div>}
      <div className="trk-big">
        <div><b className={over ? 'over' : ''}>{st.velocidade_kmh ?? '--'}</b><span>km/h</span></div>
        <div><b>{st.limite_kmh || '--'}</b><span>limite</span></div>
        <div><b>{st.combustivel_pct != null ? Math.round(st.combustivel_pct) : '--'}</b><span>% tanque</span></div>
      </div>
      <div className="trk-rows">
        <span>Motor</span><b>{st.motor == null ? '--' : st.motor ? 'LIGADO' : 'DESLIGADO'}</b>
        <span>Hodômetro</span><b>{st.hodometro_km != null ? `${fmt.n(st.hodometro_km, 0)} km` : '--'}</b>
        <span>Km na viagem</span><b>{st.km_viagem != null ? fmt.n(st.km_viagem, 1) : '--'}</b>
        <span>GPS do jogo</span><b>{st.nav_km != null ? `${fmt.n(st.nav_km, 0)} km` : '--'}{st.nav_min_jogo != null ? ` · ${hm(st.nav_min_jogo)}` : ''}</b>
        <span>Direção contínua</span><b>{st.direcao_continua_min_jogo != null ? `${hm(st.direcao_continua_min_jogo)} (jogo)` : '--'}</b>
        <span>Perto de</span><b className="ellipsis">{st.perto_de?.nome ?? '--'}</b>
      </div>
      <div className="trk-title" style={{ marginTop: 10 }}><span>Carga</span><span>{data.carga?.code ?? ''}</span></div>
      {data.carga ? <div className="tiny" style={{ color: '#e6ffe9', lineHeight: 1.5 }}>{data.carga.product} · {data.carga.origin_city} → {data.carga.dest_city}<br />situação: {data.carga.status.replace(/_/g, ' ')} · prazo {fmt.dateTime(data.carga.deadline_sim)}</div>
        : <div className="tiny">Nenhuma carga em andamento.</div>}
    </>
  );
}

function TripScreen({ data, reload }: { data: any; reload: () => void }) {
  const p = data.plano;
  const { run, busy } = useAction();
  const [prop, setProp] = useState<{ nome: string; rodovias: string; note: string; aqui: boolean } | null>(null);
  if (!data.carga) return <><div className="trk-title"><span>Viagem</span></div><div className="tiny">Sem carga em andamento. O plano de viagem chega aqui quando você reserva um frete.</div></>;
  return (
    <>
      <div className="trk-title"><span>Plano de viagem</span><span>{p?.status === 'proposta' ? 'PROPOSTA' : data.carga.code}</span></div>
      {p ? <>
        <div className="trk-rows">
          <span>Origem</span><b className="ellipsis">{p.origem?.cidade ?? data.carga.origin_city}</b>
          <span>Destino</span><b className="ellipsis">{p.destino?.cidade ?? data.carga.dest_city}</b>
          <span>Distância</span><b>{p.distancia_km != null ? `${fmt.n(p.distancia_km, 0)} km` : '--'}</b>
          <span>Tempo estimado</span><b>{p.tempo_min != null ? hm(p.tempo_min) : '--'}</b>
          <span>Rodovias</span><b className="ellipsis">{p.rodovias?.length ? p.rodovias.join(', ') : 'livre'}</b>
          <span>GPS do jogo</span><b>{data.estado?.nav_km != null ? `${fmt.n(data.estado.nav_km, 0)} km restantes` : '--'}</b>
        </div>
        {p.paradas?.length > 0 && <><div className="trk-title" style={{ marginTop: 8 }}><span>Paradas obrigatórias</span></div>{p.paradas.map((s: any, i: number) => <div key={i} className="tiny">• {s.descricao}</div>)}</>}
        {p.pontos?.length > 0 && <><div className="trk-title" style={{ marginTop: 8 }}><span>Pontos de passagem</span></div>{p.pontos.map((s: any, i: number) => <div key={i} className="tiny">{i + 1}. {s.nome}</div>)}</>}
        <div className="trk-title" style={{ marginTop: 8 }}><span>Rede conveniada</span></div>
        <div className="trk-list" style={{ maxHeight: 110 }}>
          {Object.entries(p.poi ?? {}).flatMap(([k, list]: any) => list.slice(0, 3).map((e: any) => <div key={e.id} className="tiny">{ESTAB_ICON[k] ?? '•'} {e.nome}{e.cidade ? ` — ${e.cidade}` : ''}{e.perto_da_rota ? ' · na rota' : ''}</div>))}
          {!Object.keys(p.poi ?? {}).length && <div className="tiny">Nenhum estabelecimento cadastrado na rede da empresa.</div>}
        </div>
        <div className="tiny" style={{ color: '#7fd99a', marginTop: 4 }}>Cerca da rota: {p.coordenadas}.</div>
      </> : <div className="tiny">Plano ainda não gerado.</div>}
      {data.config.motorista_pode_rotear && !prop && <button className="trk-chip" style={{ marginTop: 8 }} onClick={() => setProp({ nome: '', rodovias: '', note: '', aqui: false })}>PROPOR OUTRA ROTA</button>}
      {prop && (
        <div className="stack" style={{ gap: 6, marginTop: 8 }}>
          <input className="trk-input" placeholder="Passar por (nome do lugar)" value={prop.nome} onChange={(e) => setProp({ ...prop, nome: e.target.value })} />
          <label className="tiny" style={{ color: '#b9f5c8' }}><input type="checkbox" checked={prop.aqui} onChange={(e) => setProp({ ...prop, aqui: e.target.checked })} /> usar minha posição atual (telemetria) para este ponto</label>
          <input className="trk-input" placeholder="Rodovias (ex.: BR-163, BR-364)" value={prop.rodovias} onChange={(e) => setProp({ ...prop, rodovias: e.target.value })} />
          <input className="trk-input" placeholder="Motivo (obras, balança, pernoite…)" value={prop.note} onChange={(e) => setProp({ ...prop, note: e.target.value })} />
          <div className="row" style={{ gap: 6 }}>
            <button className="trk-chip" onClick={() => setProp(null)}>CANCELAR</button>
            <button className="trk-chip" disabled={busy} style={{ marginLeft: 'auto' }} onClick={async () => {
              const pos = data.estado?.posicao;
              const pontos = prop.nome ? [{ nome: prop.nome, ...(prop.aqui && pos ? { x: pos.x, z: pos.z } : {}) }] : [];
              if (await run(() => api('/api/rastreador/rota', { body: { pontos, rodovias: prop.rodovias, note: prop.note } }), 'Rota enviada para aprovação')) { setProp(null); reload(); }
            }}>ENVIAR À CENTRAL</button>
          </div>
        </div>
      )}
    </>
  );
}

function ChecklistScreen({ data, reload }: { data: any; reload: () => void }) {
  const { run, busy } = useAction();
  const [it, setIt] = useState<Record<string, { ok: boolean | null; obs: string }>>(() => Object.fromEntries(data.checklist.itens.map((i: any) => [i.code, { ok: null, obs: '' }])));
  const [obs, setObs] = useState('');
  const [fotos, setFotos] = useState<string[]>([]);
  const [up, setUp] = useState(false);
  const last = data.checklist.ultimo;
  if (!data.carga) return <><div className="trk-title"><span>Checklist</span></div><div className="tiny">Sem carga em andamento.</div></>;
  return (
    <>
      <div className="trk-title"><span>Checklist de saída</span><span>{data.checklist.exigido ? 'OBRIGATÓRIO' : 'opcional'}</span></div>
      {last && <div className={`trk-alert ${last.status === 'aprovado' ? 'ok' : last.status === 'reprovado' ? '' : 'warn'}`}>Último: {last.status.toUpperCase()} em {fmt.dateTime(last.created_at)}{last.review_note ? ` — ${last.review_note}` : ''}</div>}
      <div className="trk-list" style={{ maxHeight: 190 }}>
        {data.checklist.itens.map((i: any) => (
          <div key={i.code} className="trk-line" style={{ alignItems: 'center' }}>
            <span className="lbl">{i.label}</span>
            <button className={`trk-chip`} style={it[i.code].ok === true ? { background: '#39d353', color: '#062', fontWeight: 800 } : undefined} onClick={() => setIt({ ...it, [i.code]: { ...it[i.code], ok: true } })}>OK</button>
            <button className="trk-chip red" style={it[i.code].ok === false ? { background: '#ff453a', color: '#fff', fontWeight: 800 } : undefined} onClick={() => setIt({ ...it, [i.code]: { ...it[i.code], ok: false } })}>NÃO</button>
          </div>
        ))}
      </div>
      <input className="trk-input" style={{ marginTop: 6 }} placeholder="Observações (o que está com problema)" value={obs} maxLength={1000} onChange={(e) => setObs(e.target.value)} />
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <label className="trk-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><PiCamera /> {up ? 'enviando…' : `FOTO (${fotos.length})`}
          <input type="file" accept="image/*" capture="environment" hidden disabled={up} onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            setUp(true);
            try { const blob = await compressImage(f); const id = await uploadMedia(blob, { kind: 'imagem', name: `checklist-${Date.now()}.jpg`, categoria: 'rastreador' }); setFotos((x) => [...x, id].slice(0, 8)); }
            catch (err) { dispatchEvent(new CustomEvent('onoobi:toast', { detail: { text: (err as Error).message, kind: 'erro' } })); }
            finally { setUp(false); }
          }} />
        </label>
        <button className="trk-chip" disabled={busy || up} style={{ marginLeft: 'auto', fontWeight: 800 }} onClick={async () => {
          const missing = Object.values(it).some((x) => x.ok === null);
          if (missing) { dispatchEvent(new CustomEvent('onoobi:toast', { detail: { text: 'Marque OK ou NÃO em todos os itens', kind: 'erro' } })); return; }
          const r = await run(() => api('/api/rastreador/checklist', { body: { itens: Object.entries(it).map(([code, v]) => ({ code, ok: v.ok, obs: v.obs })), fotos, observacoes: obs } }),
            (x: any) => x.status === 'aprovado' ? 'Checklist aprovado: saída liberada' : 'Checklist enviado à transportadora');
          if (r) reload();
        }}>ENVIAR CHECKLIST</button>
      </div>
      <div className="tiny" style={{ color: '#7fd99a', marginTop: 4 }}>A leitura real do jogo (combustível, desgaste e engate) vai junto, quando há telemetria.</div>
    </>
  );
}

function CardScreen({ data }: { data: any }) {
  const c = data.cartao;
  if (!c) return <><div className="trk-title"><span>Cartão de abastecimento</span></div><div className="tiny">Nenhum cartão emitido para você ou para o seu caminhão. Despesas fora da rede não são aprovadas automaticamente: use a macro 11 ou 12 para pedir autorização.</div></>;
  const L = c.limites ?? {};
  return (
    <>
      <div className="trk-title"><span>Cartão virtual</span><span>{c.numero}</span></div>
      <div className="trk-rows">
        <span>Limite diário</span><b>{L.diario_onc ? `${fmt.n(L.diario_onc, 0)} ONC` : 'sem limite'}</b>
        <span>Gasto hoje</span><b>{fmt.onc(c.gasto_hoje_cents)}</b>
        <span>Por viagem</span><b>{L.por_viagem_onc ? `${fmt.n(L.por_viagem_onc, 0)} ONC` : 'sem limite'}</b>
        <span>Gasto na viagem</span><b>{fmt.onc(c.gasto_viagem_cents)}</b>
        <span>Litros por abastecimento</span><b>{L.litros_max ? `${L.litros_max} L` : 'sem limite'}</b>
        <span>Manutenção / emergência</span><b>{L.manutencao_onc ? fmt.n(L.manutencao_onc, 0) : '—'} / {L.emergencia_onc ? fmt.n(L.emergencia_onc, 0) : '—'}</b>
        <span>Combustíveis</span><b className="ellipsis">{(c.combustiveis ?? []).map((x: string) => COMB[x] ?? x).join(', ')}</b>
      </div>
      <div className="trk-title" style={{ marginTop: 8 }}><span>Últimos lançamentos</span></div>
      {c.transacoes.length === 0 && <div className="tiny">Nenhum ainda.</div>}
      {c.transacoes.map((t: any) => (
        <div key={t.id} className="trk-line" onClick={() => t.comprovante && openPdf(`/api/frota/transacoes/${t.id}/comprovante`, `${t.comprovante}.pdf`)}>
          <span className="lbl ellipsis">{t.kind === 'abastecimento' ? `⛽ ${t.litros ? `${fmt.n(t.litros, 0)} L` : ''}` : '🔧'} {t.estabelecimento ?? 'fora da rede'}</span>
          <span>{fmt.onc(t.amount_cents)}</span><span className="tag">{t.status}</span>
        </div>
      ))}
      <div className="tiny" style={{ color: '#7fd99a', marginTop: 4 }}>Toque num lançamento aprovado para abrir o comprovante virtual (sem validade fiscal).</div>
    </>
  );
}

function JourneyScreen({ data, onDisc, onMacro }: { data: any; onDisc: () => void; onMacro: (code: string) => void }) {
  const j = data.jornada;
  return (
    <>
      <div className="trk-title"><span>Jornada (24 h)</span><span>base: {j.base === 'jogo' ? 'hora do jogo' : 'hora real'}</span></div>
      {j.sem_dados ? <div className="tiny">Sem telemetria nas últimas 24 h.</div> : (
        <div className="trk-rows">
          <span>Direção</span><b>{hm(j.direcao_min)}</b><span>Descanso</span><b>{hm(j.descanso_min)}</b>
          <span>Parado</span><b>{hm(j.parado_min)}</b><span>Distância</span><b>{fmt.n(j.km, 1)} km</b>
          <span>Vel. máxima</span><b>{j.velocidade_max} km/h</b><span>Direção contínua máx.</span><b>{hm(j.direcao_continua_max_min)}</b>
          <span>Sem telemetria</span><b>{hm(j.sem_sinal_min)}</b><span>Excessos</span><b>{j.excessos}</b>
        </div>
      )}
      {j.infracoes?.length > 0 && <div className="trk-alert warn" style={{ marginTop: 8 }}>{j.infracoes.map((i: any, k: number) => <div key={k}>• {i.descricao}</div>)}</div>}
      <div className="tiny" style={{ marginTop: 6, color: '#7fd99a' }}>Última marcação: {j.ultima_macro ? `${j.ultima_macro.code === 'inicio_jornada' ? 'início' : 'fim'} de jornada · ${fmt.dateTime(j.ultima_macro.created_at)}` : 'nenhuma'}</div>
      <div className="row" style={{ gap: 6, marginTop: 8 }}>
        <button className="trk-chip" onClick={() => onMacro('inicio_jornada')}>01 INÍCIO JORNADA</button>
        <button className="trk-chip" onClick={() => onMacro('fim_jornada')}>02 FIM JORNADA</button>
        <button className="trk-chip" onClick={onDisc}>VER DISCO</button>
        <button className="trk-chip" onClick={() => openPdf('/api/tacografo/pdf', 'tacografo.pdf')}><PiFilePdf /> PDF</button>
      </div>
    </>
  );
}

function DiscScreen() {
  const { data: t } = useApi<any>('/api/rastreador/tacografo');
  if (!t) return <div className="tiny">Carregando…</div>;
  return (
    <div style={{ background: '#f6f9f7', borderRadius: 8, padding: 6, color: '#1f2d25', fontFamily: 'system-ui' }}>
      {t.sem_dados ? <div className="tiny" style={{ padding: 10 }}>Sem telemetria no período.</div> : <><TacoDisc t={t} size={260} /><SegLegend /><TacoTimeline t={t} /></>}
    </div>
  );
}

function VoiceButton({ onSent }: { onSent: () => void }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const [busy, setBusy] = useState(false);
  if (!canRecord()) return null;
  const start = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = recorderMime();
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    chunks.current = [];
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks.current, { type: r.mimeType || 'audio/webm' });
      if (blob.size < 800) return;
      setBusy(true);
      try {
        const id = await uploadMedia(blob, { kind: 'audio', name: `voz-${Date.now()}.${(r.mimeType || 'audio/webm').includes('mp4') ? 'm4a' : 'webm'}`, categoria: 'rastreador' });
        await api('/api/rastreador/mensagens', { body: { media_id: id } });
        onSent();
      } catch (e) { dispatchEvent(new CustomEvent('onoobi:toast', { detail: { text: (e as Error).message, kind: 'erro' } })); }
      finally { setBusy(false); }
    };
    r.start();
    setRec(r);
    setTimeout(() => r.state === 'recording' && r.stop(), 60_000);
  };
  return rec
    ? <button className="trk-chip red" onClick={() => { rec.stop(); setRec(null); }} aria-label="Parar gravação"><PiStop /> GRAVANDO</button>
    : <button className="trk-chip" disabled={busy} onClick={() => start().catch(() => dispatchEvent(new CustomEvent('onoobi:toast', { detail: { text: 'Microfone indisponível', kind: 'erro' } })))} aria-label="Gravar mensagem de voz"><PiMicrophone /> {busy ? '…' : 'VOZ'}</button>;
}

/** Botão de emergência: segure por 2 segundos (evita toque acidental). */
function SosButton({ onFire }: { onFire: () => void }) {
  const [p, setP] = useState(0);
  const t = useRef<{ start: number; raf: number } | null>(null);
  const stop = () => { if (t.current) cancelAnimationFrame(t.current.raf); t.current = null; setP(0); };
  const startHold = () => {
    t.current = { start: performance.now(), raf: 0 };
    const step = () => {
      if (!t.current) return;
      const v = Math.min(1, (performance.now() - t.current.start) / 2000);
      setP(v);
      if (v >= 1) { stop(); onFire(); return; }
      t.current.raf = requestAnimationFrame(step);
    };
    t.current.raf = requestAnimationFrame(step);
  };
  const L = 2 * Math.PI * 52;
  return (
    <div className="trk-sos">
      <button className={p > 0 ? 'hold' : ''} onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); startHold(); }} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
        onContextMenu={(e) => e.preventDefault()} aria-label="Emergência: segure por 2 segundos">
        <svg className="ring" viewBox="0 0 112 112"><circle cx="56" cy="56" r="52" strokeDasharray={`${p * L} ${L}`} /></svg>
        SOS
      </button>
      <small>SEGURE 2 s<br />EMERGÊNCIA</small>
    </div>
  );
}
