// GPS do app: rota na malha simplificada, curva a curva com voz, desvio para posto/oficina/descanso e copiloto.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  PiArrowBendUpLeft, PiArrowBendUpRight, PiArrowUp, PiBed, PiChatCircleDots, PiCrosshair, PiGasPump, PiMagnifyingGlassMinus, PiMagnifyingGlassPlus,
  PiMapPin, PiMicrophone, PiPause, PiPlay, PiSpeakerHigh, PiSpeakerSlash, PiWrench, PiX, PiFlagCheckered, PiCompass,
} from 'react-icons/pi';
import { copilotAlerts, type CopilotCtx } from '../../../shared/copilot';
import { EDGES, fmtKm, type LatLon, nextStep, NODES, project, roadAt, type Route, type RoutePoi, type Step } from '../../../shared/roads';
import { tripPos, type TripState } from '../../../shared/trip';
import { api, fmt, useAction, useApi, useApp } from '../lib';
import { Alert, Bar, Empty, Loading, Modal } from '../ui';
import { YardPanel } from '../yard';
import { speak, voice } from '../voice';

const EDGE_PATHS = EDGES.map((e) => ({ road: e.road, d: e.pts.map((p, i) => { const [x, y] = project(p); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join('') }));
const CITY_NODES = NODES.map((n) => ({ ...n, xy: project([n.lat, n.lon]) }));
const POI_ICON: Record<string, string> = { posto: '⛽', oficina: '🔧', descanso: '🛏' };
const POI_LABEL: Record<string, string> = { posto: 'Posto', oficina: 'Oficina', descanso: 'Ponto de descanso' };
const ZOOMS = [6, 3, 1.4, 0.6, 0.25];
const realT = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.max(0, Math.round(s))} s`);
const simT = (h: number) => (h >= 24 ? `${Math.floor(h / 24)} d ${Math.round(h % 24)} h` : h >= 1 ? `${Math.floor(h)} h ${Math.round((h % 1) * 60)} min` : `${Math.round(h * 60)} min`);

function DirIcon({ dir, kind }: { dir: Step['dir']; kind: Step['kind'] }) {
  if (kind === 'chegada') return <PiFlagCheckered />;
  if (dir === 'direita') return <PiArrowBendUpRight />;
  if (dir === 'esquerda') return <PiArrowBendUpLeft />;
  return <PiArrowUp />;
}
const Shield = ({ road }: { road: string }) => <span className={`shield ${road.startsWith('BR') ? 'br' : road === 'acesso local' ? 'local' : 'est'}`}>{road}</span>;

function GpsMap({ route, pois, pos, zoom, headingUp, doneKm }: { route: Route | null; pois: RoutePoi[]; pos: { p: LatLon; heading: number } | null; zoom: number; headingUp: boolean; doneKm: number }) {
  const W = 400, H = 520;
  const routeXY = useMemo(() => route?.pts.map((p) => project(p)) ?? [], [route]);
  const center = pos ? project(pos.p) : routeXY.length ? routeXY[Math.floor(routeXY.length / 2)] : project([-15.6, -53]);
  const s = zoom, rot = headingUp && pos ? -pos.heading : 0;
  const view = Math.max(W, H) / s / 1.2;
  const near = (xy: [number, number]) => Math.abs(xy[0] - center[0]) < view && Math.abs(xy[1] - center[1]) < view;
  let split = 0;
  if (route) { while (split < route.cum.length - 1 && route.cum[split + 1] <= doneKm) split++; }
  const cur = pos ? project(pos.p) : null;
  const toPath = (pts: [number, number][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
  const done = route && cur ? toPath([...routeXY.slice(0, split + 1), cur]) : '';
  const todo = route && cur ? toPath([cur, ...routeXY.slice(split + 1)]) : route ? toPath(routeXY) : '';
  const label = (xy: [number, number], text: string, size = 11, cls = 'gps-label') => (
    <g transform={`translate(${xy[0]} ${xy[1]}) rotate(${-rot}) scale(${1 / s})`}><text className={cls} y={-8} fontSize={size} textAnchor="middle">{text}</text></g>
  );
  const end = routeXY.at(-1);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="gps-map" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Mapa do GPS">
      <rect width={W} height={H} className="gps-bg" />
      <g transform={`translate(${W / 2} ${H * 0.62}) rotate(${rot}) scale(${s}) translate(${-center[0]} ${-center[1]})`}>
        {EDGE_PATHS.map((e, i) => <path key={i} d={e.d} className="gps-road" strokeWidth={Math.max(1.4, 3.2 / Math.sqrt(s)) / s * 1.6} />)}
        {route && <path d={done} className="gps-route-done" strokeWidth={7 / s} />}
        {route && <path d={todo} className="gps-route" strokeWidth={7 / s} />}
        {CITY_NODES.filter((n) => near(n.xy)).map((n) => (
          <g key={n.id}><circle cx={n.xy[0]} cy={n.xy[1]} r={3.2 / s} className="gps-city" />{s >= 0.5 && label(n.xy, n.name, 11)}</g>
        ))}
        {pois.filter((p) => near(project([p.lat, p.lon]))).map((p) => {
          const xy = project([p.lat, p.lon]);
          return (
            <g key={p.id} transform={`translate(${xy[0]} ${xy[1]}) rotate(${-rot}) scale(${1 / s})`}>
              <circle r="10" className={`gps-poi ${p.type}`} /><text y="4" fontSize="11" textAnchor="middle">{POI_ICON[p.type]}</text>
              {s >= 2.5 && <text y="22" fontSize="9" textAnchor="middle" className="gps-label small">{p.name}</text>}
            </g>
          );
        })}
        {end && <g transform={`translate(${end[0]} ${end[1]}) rotate(${-rot}) scale(${1 / s})`}><circle r="9" fill="#c62828" /><text y="4" fontSize="11" textAnchor="middle">🏁</text></g>}
      </g>
      {pos && (
        <g transform={`translate(${W / 2} ${H * 0.62}) rotate(${headingUp ? 0 : pos.heading})`}>
          <circle r="22" className="gps-me-halo" /><path d="M0 -15 L11 12 L0 6 L-11 12 Z" className="gps-me" />
        </g>
      )}
    </svg>
  );
}

function Copilot({ onClose, loadCode }: { onClose: () => void; loadCode?: string }) {
  const [q, setQ] = useState('');
  const [log, setLog] = useState<{ q: string; a: string; src?: string; note?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const ask = async (question: string) => {
    if (!question.trim()) return;
    setBusy(true);
    try {
      const r = await api<any>('/api/assistant/ask', { body: { question } });
      setLog((l) => [{ q: question, a: r.answer, src: r.source, note: r.note }, ...l].slice(0, 8));
      speak(r.answer, { interrupt: true });
    } catch (e) { setLog((l) => [{ q: question, a: (e as Error).message }, ...l]); } finally { setBusy(false); setQ(''); }
  };
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const listen = () => {
    if (!SR) return;
    const r = new SR(); r.lang = 'pt-BR'; r.interimResults = false; r.maxAlternatives = 1;
    r.onresult = (e: any) => { const t = e.results[0][0].transcript; setQ(t); ask(t); };
    r.onend = () => setListening(false);
    setListening(true); r.start();
  };
  return (
    <Modal title="Copiloto" onClose={onClose}>
      <div className="small muted" style={{ marginBottom: 8 }}>Responde pela rota, fila, documentos, diesel, prazo e telemetria{loadCode ? ` da carga ${loadCode}` : ''}. Sem chave de IA configurada, usa respostas por regras (sem custo).</div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        {['Qual a rota?', 'Quanto falta?', 'Onde abastecer?', 'Vou chegar no prazo?', 'Onde descansar?', 'Como está a fila?', 'Minha nota está assinada?'].map((x) => (
          <button key={x} className="chip" disabled={busy} onClick={() => ask(x)}>{x}</button>
        ))}
      </div>
      <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pergunte ao copiloto…" aria-label="Pergunta ao copiloto" />
        {SR && <button type="button" className={`icon-btn ${listening ? 'rec' : ''}`} onClick={listen} aria-label="Falar a pergunta"><PiMicrophone /></button>}
        <button className="btn" disabled={busy || !q.trim()}>Perguntar</button>
      </form>
      <div className="stack" style={{ gap: 8, marginTop: 12 }}>
        {log.map((m, i) => (
          <div key={i} className="copilot-msg"><div className="small muted">Você: {m.q}</div><div>{m.a}</div>
            <div className="tiny muted">{m.src === 'ia' ? 'resposta da IA generativa' : 'resposta por regras'}{m.note ? ` · ${m.note}` : ''}</div></div>
        ))}
      </div>
    </Modal>
  );
}

export function GpsPage() {
  const { me, lastEvent } = useApp();
  const { data: t, setData, reload } = useApi<any>('/api/trips/active', [], ['trip', 'load_updated']);
  const { data: loads } = useApi<any[]>(t?.none ? '/api/loads/mine' : null, [t?.none], ['yard', 'load_updated']);
  const { run, busy } = useAction();
  const [offset, setOffset] = useState(0);
  const [, setTick] = useState(0);
  const [zoomI, setZoomI] = useState(1);
  const [headingUp, setHeadingUp] = useState(true);
  const [sheet, setSheet] = useState<null | 'posto' | 'oficina' | 'descanso'>(null);
  const [copilot, setCopilot] = useState(false);
  const [voiceOn, setVoiceOn] = useState(voice.enabled);
  const [telem, setTelem] = useState<any>(null);
  const lastSpoke = useRef(0);
  const speedRef = useRef<{ km: number; at: number; v: number }>({ km: 0, at: 0, v: 0 });
  useEffect(() => voice.subscribe(() => setVoiceOn(voice.enabled)), []);
  useEffect(() => { const i = setInterval(() => setTick((n) => n + 1), 200); return () => clearInterval(i); }, []);
  useEffect(() => { if (t?.server_now) setOffset(t.server_now - Date.now()); }, [t?.server_now]);
  useEffect(() => { if (lastEvent?.type === 'telemetry' && lastEvent.user_id === me?.id) setTelem(lastEvent); }, [lastEvent]);
  useEffect(() => { const i = setInterval(reload, 15000); return () => clearInterval(i); }, [reload]);

  const active = !!t && !t.none;
  const route: Route | null = active ? t.route : null;
  const pois: RoutePoi[] = active ? t.pois : [];
  const poiMap = useMemo(() => new Map(pois.map((p) => [p.id, p])), [t?.load_id, pois.length]);
  const now = Date.now() + offset;
  const st: TripState | null = active ? t.state : null;
  const pos = active && route && st ? tripPos(st, route, poiMap, now, telem?.trip?.driven_km ?? null, telem?.state?.fuel_l ?? null) : null;
  const next = route && pos ? nextStep(route, pos.main_km) : null;
  const passing = route && pos ? nextStep(route, pos.main_km, ['passagem']) : null;

  // ritmo (km da rota por segundo) para os avisos de voz
  if (pos) {
    const r = speedRef.current;
    if (st?.mode === 'virtual') r.v = st.moving && !pos.at_stop ? 1 / st.sec_per_km : 0;
    else if (now - r.at > 1500) { r.v = r.at ? Math.max(0, (pos.main_km - r.km) / ((now - r.at) / 1000)) : 0; r.km = pos.main_km; r.at = now; }
  }
  // avisos de manobra
  useEffect(() => {
    if (!route || !pos || !next || !t) return;
    const v = speedRef.current.v;
    const dist = next.km - pos.main_km;
    const eta = v > 0 ? dist / v : Infinity;
    const idx = route.steps.indexOf(next);
    const key = `${t.load_id}:step:${idx}`;
    const sinceLast = Date.now() - lastSpoke.current;
    if (next.kind === 'chegada') {
      if (eta <= 12 && dist > 0.05) { speak(`Em ${fmtKm(dist)}, você chega ao destino: ${route.destination}.`, { key: `${key}:pre` }); lastSpoke.current = Date.now(); }
      return;
    }
    const verb = next.dir === 'frente' ? 'siga em frente' : next.dir === 'direita' ? 'vire à direita' : 'vire à esquerda';
    const where = next.road === 'acesso local' ? `e pegue o acesso local até ${next.toward}` : `na ${next.road.replace('BR-', 'BR ')}, sentido ${next.toward}`;
    if (eta <= 4.5 || dist <= 0.4) { speak(`${verb[0].toUpperCase()}${verb.slice(1)} agora ${where}.`, { key: `${key}:now`, interrupt: true }); lastSpoke.current = Date.now(); }
    else if (eta <= 25 && sinceLast > 3000) { speak(`Em ${fmtKm(dist)}, ${verb} ${where}.`, { key: `${key}:pre` }); lastSpoke.current = Date.now(); }
    if (passing && passing.km < next.km && v > 0 && (passing.km - pos.main_km) / v <= 2.5 && sinceLast > 6000) {
      speak(`Passando por ${passing.at}.`, { key: `${t.load_id}:pass:${route.steps.indexOf(passing)}` });
    }
  });
  // alertas do copiloto (diesel, velocidade)
  useEffect(() => {
    if (!pos || !st || !t) return;
    const ctx: CopilotCtx = {
      route: route ? { km: route.km, main_km: pos.main_km, remaining_km: pos.remaining_km, roads: [], ufs: route.ufs, next: null } : null,
      trip: { mode: st.mode, moving: st.moving, stop_reason: st.stop_reason, fuel_l: pos.fuel_l, fuel_cap: st.fuel_cap, km_per_l: st.km_per_l, eta_real_s: pos.eta_s, eta_sim_h: 0 },
      pois_ahead: pois.filter((p) => p.km > pos.main_km).slice(0, 5).map((p) => ({ ...p, in_km: p.km - pos.main_km })),
      telemetry: telem?.state ? { online: true, speed_kmh: telem.state.speed_kmh, limit_kmh: telem.state.limit_kmh, nav_km: telem.state.nav_km ?? null, nav_min: telem.state.nav_min ?? null,
        rest_min: telem.state.rest_stop_min ?? null, fuel_l: telem.state.fuel_l ?? null, fuel_cap: telem.state.fuel_capacity_l ?? null } : null,
    };
    for (const a of copilotAlerts(ctx)) speak(a.text, { key: `${t.load_id}:alert:${a.key}:${a.key === 'speed' ? Math.floor(Date.now() / 60000) : ''}`, kind: a.level === 'alerta' ? 'alerta' : 'info' });
  });

  if (!t) return <Loading />;
  if (!active) {
    const al = loads?.find((l) => !['entregue', 'cancelado'].includes(l.status));
    return (
      <div className="stack" style={{ gap: 14 }}>
        <div className="page-head"><div><h1><PiCompass /> GPS</h1><p>Rotas na malha rodoviária simplificada do app, com voz curva a curva.</p></div></div>
        {al ? <><Alert kind="info">A carga <b>{al.code}</b> ainda não está em viagem ({al.status.replace(/_/g, ' ')}). O GPS abre quando você sai do pátio carregado.</Alert><YardPanel loadId={al.id} onChanged={reload} /></>
          : <Empty text="Sem viagem ativa. Reserve um frete, carregue no pátio e inicie a viagem para ligar o GPS." icon={<PiMapPin />} />}
        <div className="gps-wrap small-map"><GpsMap route={null} pois={[]} pos={null} zoom={0.25} headingUp={false} doneKm={0} /></div>
        <div className="tiny muted">Mapa esquemático com cidades e rodovias reais em posições aproximadas; postos e oficinas são fictícios. Não use para navegação real.</div>
      </div>
    );
  }
  const L = t;
  const stop = pos?.at_stop;
  const atPoi = st && !st.moving && st.stop_reason === 'poi' ? poiMap.get(st.stop_poi ?? '') : null;
  const restLeft = st?.stop_reason === 'descanso' && st.resume_at ? (st.resume_at - now) / 1000 : 0;
  const range = pos && st ? pos.fuel_l * st.km_per_l : 0;
  const act = async (a: string, body: any = {}, msg?: string) => { const r = await run(() => api<any>(`/api/trips/${L.load_id}/${a}`, { body }), msg); if (r) setData(r); return r; };
  const detourPoi = st?.detour_poi ? poiMap.get(st.detour_poi) : null;
  const road = route && pos ? roadAt(route, pos.main_km) : '';
  const ahead = (type: string) => pois.filter((p) => p.type === type && pos && p.km > pos.main_km + 0.3);
  return (
    <div className="gps-page">
      <div className="gps-banner">
        {next && pos ? (
          <>
            <div className="gps-turn"><DirIcon dir={next.dir} kind={next.kind} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="gps-dist">{fmtKm(Math.max(0, next.km - pos.main_km)).replace(' quilômetros', ' km').replace(' metros', ' m')}</div>
              <div className="gps-text">{next.text}</div>
            </div>
          </>
        ) : <div className="gps-text">Rota concluída</div>}
      </div>
      {detourPoi && <div className="gps-detour">Desvio para <b>{detourPoi.name}</b> — depois o GPS volta para a rota{st?.moving && <button className="link" onClick={() => act('cancelar_desvio', {}, 'Desvio cancelado')}>cancelar</button>}</div>}
      <div className="gps-wrap">
        <GpsMap route={route} pois={pois} pos={pos} zoom={ZOOMS[zoomI]} headingUp={headingUp} doneKm={pos?.main_km ?? 0} />
        <div className="gps-ctrls">
          <button className="icon-btn" onClick={() => setZoomI((z) => Math.max(0, z - 1))} aria-label="Aproximar"><PiMagnifyingGlassPlus /></button>
          <button className="icon-btn" onClick={() => setZoomI((z) => Math.min(ZOOMS.length - 1, z + 1))} aria-label="Afastar"><PiMagnifyingGlassMinus /></button>
          <button className={`icon-btn ${headingUp ? 'on' : ''}`} onClick={() => setHeadingUp((h) => !h)} aria-label="Mapa na direção do caminhão"><PiCrosshair /></button>
          <button className="icon-btn" onClick={() => voice.set(!voiceOn)} aria-label={voiceOn ? 'Desligar voz' : 'Ligar voz'}>{voiceOn ? <PiSpeakerHigh /> : <PiSpeakerSlash />}</button>
        </div>
        {road && <div className="gps-road-now"><Shield road={road} /></div>}
        <div className="gps-mode">{L.mode === 'telemetria' ? 'acompanhando o ETS2' : 'viagem virtual'}</div>
      </div>
      <div className="gps-panel">
        <div className="gps-stats">
          <div><span>Faltam</span><b>{fmt.n(pos?.remaining_km ?? 0, 0)} km</b></div>
          <div><span>Chegada</span><b>{L.mode === 'virtual' ? realT(pos?.eta_s ?? 0) : telem?.state?.nav_min != null ? `${fmt.n(telem.state.nav_min, 0)} min (jogo)` : '—'}</b>
            {L.mode === 'virtual' && <small>≈ {simT(((pos?.eta_s ?? 0) * (L.time_scale ?? 60)) / 3600)} simuladas</small>}</div>
          <div><span>Diesel</span><b>{fmt.n(pos?.fuel_l ?? 0, 0)} L</b><small>~{fmt.n(range, 0)} km</small></div>
        </div>
        {st && <Bar pct={(pos!.fuel_l / st.fuel_cap) * 100} color={pos!.fuel_l / st.fuel_cap < 0.15 ? 'var(--erro, #c62828)' : 'var(--azul, #2f6fb0)'} />}
        {stop === 'combustivel' && <Alert kind="error">Pane seca: o caminhão parou sem diesel. <button className="btn sm" disabled={busy} onClick={() => act('socorro', {}, 'Socorro a caminho: diesel entregue')}>Chamar socorro</button></Alert>}
        {atPoi && (
          <div className="gps-stop">
            <b>{POI_ICON[atPoi.type]} {atPoi.name}</b> <span className="small muted">({POI_LABEL[atPoi.type]} fictício · {atPoi.road} perto de {atPoi.near})</span>
            <div className="row" style={{ marginTop: 8, flexWrap: 'wrap' }}>
              {atPoi.type === 'posto' && <button className="btn" disabled={busy || st!.served.includes('abastecer')} onClick={() => act('abastecer', {}, )}>
                <PiGasPump /> Abastecer {fmt.n(st!.fuel_cap - st!.fuel_since, 0)} L · {fmt.onc(((st!.fuel_cap - st!.fuel_since) * (L.diesel_price ?? 6) * atPoi.price_factor) * 100)}</button>}
              {atPoi.type === 'oficina' && <button className="btn" disabled={busy || st!.served.includes('reparar')} onClick={() => act('reparar', {}, 'Caminhão revisado')}><PiWrench /> Revisar o caminhão</button>}
              {(atPoi.type === 'descanso' || atPoi.type === 'posto') && <button className="btn ghost" disabled={busy || st!.served.includes('descansar')} onClick={() => act('descansar', {}, 'Descanso iniciado')}><PiBed /> Descansar 30 min</button>}
              <button className="btn gold" disabled={busy} onClick={() => act('seguir', {}, 'Voltando para a rota')}><PiPlay /> Seguir viagem</button>
            </div>
          </div>
        )}
        {st?.stop_reason === 'descanso' && <Alert kind="info"><PiBed /> Descansando — {realT(restLeft)} (30 min no relógio da simulação). {restLeft <= 0 && <button className="btn sm" onClick={() => act('seguir')}>Seguir</button>}</Alert>}
        {st?.stop_reason === 'pausa' && <Alert kind="info">Viagem pausada. <button className="btn sm" disabled={busy} onClick={() => act('seguir', {}, 'Viagem retomada')}>Seguir</button></Alert>}
        <div className="gps-actions">
          <button className="btn ghost" onClick={() => setSheet('posto')}><PiGasPump /> Postos</button>
          <button className="btn ghost" onClick={() => setSheet('oficina')}><PiWrench /> Oficinas</button>
          <button className="btn ghost" onClick={() => setSheet('descanso')}><PiBed /> Descanso</button>
          <button className="btn" onClick={() => setCopilot(true)}><PiChatCircleDots /> Copiloto</button>
          {L.mode === 'virtual' && st?.moving && <button className="btn ghost" disabled={busy} onClick={() => act('pausar', {}, 'Viagem pausada')}><PiPause /> Pausar</button>}
        </div>
        <div className="tiny muted">{L.code} · {L.product} · {fmt.n(L.qty_t, 1)} t · {route?.origin} → {route?.destination} · prazo {fmt.dateTime(L.deadline_sim)}.
          {L.mode === 'telemetria' ? ' No ETS2, as curvas do jogo seguem o GPS do próprio jogo; aqui a posição acompanha os km rodados (proporcional).' : ' Viagem virtual: 1 km a cada ' + fmt.n(st?.sec_per_km ?? 2, 1) + ' s reais.'} Malha simplificada; postos e oficinas fictícios.</div>
      </div>
      {sheet && (
        <Modal title={`${POI_LABEL[sheet]}s à frente`} onClose={() => setSheet(null)}>
          {!ahead(sheet).length ? <Empty text="Nenhum no resto da rota." /> : ahead(sheet).map((p) => (
            <div key={p.id} className="list-item">
              <span style={{ fontSize: 22 }}>{POI_ICON[p.type]}</span>
              <div style={{ flex: 1 }}><b>{p.name}</b><div className="small muted">em {fmt.n(p.km - (pos?.main_km ?? 0), 0)} km · à {p.route_side} · {p.road} perto de {p.near}{p.type === 'posto' && L.diesel_price ? ` · diesel ${fmt.n(L.diesel_price * p.price_factor, 2)} ONC/L` : ''}</div></div>
              {L.mode === 'virtual' ? <button className="btn sm" disabled={busy || !!st?.detour_poi} onClick={async () => { if (await act('desviar', { poi_id: p.id })) { setSheet(null); } }}>Ir</button>
                : <span className="tiny muted">use o GPS do jogo</span>}
            </div>
          ))}
          {st?.detour_poi && <div className="tiny muted">Conclua o desvio atual antes de escolher outro ponto.</div>}
        </Modal>
      )}
      {copilot && <Copilot onClose={() => setCopilot(false)} loadCode={L.code} />}
      <a className="gps-close" href="#/motorista" aria-label="Fechar o GPS"><PiX /></a>
    </div>
  );
}
