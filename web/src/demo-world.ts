// =============================================================================
// Mundo vivo da demonstração: reproduz no navegador a jornada do motorista gravada no servidor real
// (scripts/capture-demo.mjs → fixtures.flow): fila do pátio com tempos reais de 2–3 min, nota e
// documentos idênticos aos emitidos pelo sistema (assinados com o nome do perfil), GPS com voz e
// desvios, descarga e pagamento; chat e rádio PX locais com respostas de exemplo.
// Usa os mesmos módulos compartilhados do servidor (shared/*).
// =============================================================================
import { copilotAnswer, type CopilotCtx } from '../../shared/copilot';
import { sigSlots, type Signature } from '../../shared/documents';
import { nextStep, type Route, type RoutePoi } from '../../shared/roads';
import { sha256Hex } from '../../shared/sha256';
import { arriveStop, cancelDetour, leaveStop, newTrip, pause, planDetour, refuel, TripError, tripPos, type TripState } from '../../shared/trip';

export class DemoError extends Error { constructor(public status: number, public code: string, msg: string) { super(msg); } }
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

interface Flow { email: string; yard0: any; loading_docs: any[]; unloading_docs: any[]; trip: any; trip_state0: TripState; recebedor: Signature | null; delivered: any }
interface Q { id: string; load_id: string | null; email: string | null; driver: string; plate: string; code: string; kind: 'carga' | 'descarga'; facility: any;
  status: 'na_fila' | 'em_servico' | 'concluido'; enqueued_at: number; started_at: number | null; ends_at: number | null; service_s: number; dock_no: number | null }
interface WLoad { id: string; code: string; email: string; driver: string; userId: string; status: string; flow: Flow; docs: Map<string, any>; trip: TripState | null;
  tripDone: boolean; departAt: number | null; poiMap: Map<string, RoutePoi> }

export interface WorldHooks {
  lookup: (email: string, key: string) => any;
  clockNow: () => { sim_now: string; time_scale: number };
  emit: (email: string | null, msg: any) => void;     // entrega ao perfil logado, se for o destinatário
  current: () => string | null;
  toast: (text: string) => void;
}

const NPC_LINES = ['Copiado! Boa viagem.', 'Valeu pela informação 👍', 'Aqui na BR-163 o movimento está tranquilo.', 'Combinado, me avisa quando descarregar.',
  'Fila andando bem no pátio hoje.', 'Atenção com a chuva perto de Sinop.'];
const RADIO_LINES: [string, string][] = [
  ['Batista 163', 'Batista 163 na escuta. BR 163 tranquila sentido Cuiabá, câmbio.'],
  ['Base TransCerrado', 'Base TransCerrado chamando. Motoristas, confirmem a saída do pátio pelo aplicativo, câmbio.'],
  ['Graneleiro do Norte', 'Atenção, colegas: posto Graneleiro com diesel em conta, depois de Lucas, câmbio.'],
  ['Maria TC', 'Maria na escuta. Fila do Silo 1 com uns três minutos por caminhão, câmbio.'],
];

export function createWorld(fx: any, h: WorldHooks) {
  const flows: Record<string, Flow> = fx.flow ?? {};
  const now = () => Date.now();
  const loads = new Map<string, WLoad>();
  const queue: Q[] = [];
  const balance: Record<string, number> = {};
  const chat = new Map<string, any[]>();       // canal → mensagens (por perfil logado: chave email|canal)
  const reads = new Map<string, number>();
  const radioLog: any[] = [];
  const callsigns: Record<string, string> = {};
  let tuned: number | null = null;
  const meOf = (email: string) => h.lookup(email, '/api/me');

  // ---------------------------------------------------------------- estado inicial (rebaseado para agora)
  const t0 = now();
  for (const [loadId, f] of Object.entries(flows)) {
    const me = meOf(f.email);
    const y = f.yard0;
    const docs = new Map<string, any>();
    for (const d of f.loading_docs.filter((d: any) => d.kind === 'ordem_carregamento')) docs.set(d.id, stripDriver(d));
    loads.set(loadId, { id: loadId, code: y.load.code, email: f.email, driver: y.load.driver, userId: me?.id, status: y.load.status, flow: f, docs, trip: null,
      tripDone: false, departAt: null, poiMap: new Map((f.trip.pois as RoutePoi[]).map((p) => [p.id, p])) });
  }
  // fila de carregamento do Silo 1 a partir do retrato capturado (quem estava na bica começou há 35 s)
  const anyFlow = Object.values(flows).sort((a, b) => (b.yard0?.queue?.length ?? 0) - (a.yard0?.queue?.length ?? 0))[0];
  if (anyFlow) {
    let seq = 0;
    for (const q of anyFlow.yard0.queue.filter((x: any) => x.status !== 'concluido')) {
      const wl = loads.get(q.load_id);
      const started = q.status === 'em_servico' ? t0 - 35_000 : null;
      queue.push({ id: `q${++seq}`, load_id: q.load_id, email: wl?.email ?? null, driver: q.driver, plate: q.plate, code: q.code, kind: 'carga', facility: anyFlow.yard0.facility,
        status: q.status, enqueued_at: t0 - 120_000 + seq * 1000, started_at: started, ends_at: started ? started + q.service_s * 1000 : null, service_s: q.service_s, dock_no: started ? 1 : null });
    }
  }

  function stripDriver(d: any) {
    const c = clone(d);
    if (c.signatures) { delete c.signatures.motorista; delete c.signatures.recebedor; delete c.signatures.titular; }
    return c;
  }
  const summary = (d: any, wl?: WLoad) => {
    const slots = sigSlots(d.body);
    return { id: d.id, kind: d.kind, number: d.number, title: d.title, vkey: d.vkey, issued_sim: d.issued_sim, status: d.status ?? 'valido', load_id: d.load_id,
      issuer: d.body?.issuer ?? null, signatures_total: slots.length, signatures_done: slots.filter((s) => d.signatures?.[s.key]).length, load_code: wl?.code ?? d.load_code,
      needs_my_signature: !!wl && slots.some((s) => s.key === 'motorista') && !d.signatures?.motorista };
  };
  const pendingSigs = (wl: WLoad) => [...wl.docs.values()].filter((d) => sigSlots(d.body).some((s) => s.key === 'motorista') && !d.signatures?.motorista);
  const signAll = (wl: WLoad) => {
    const at = h.clockNow().sim_now;
    let n = 0;
    for (const d of pendingSigs(wl)) {
      d.signatures = { ...(d.signatures ?? {}), motorista: { at, name: wl.driver, mode: 'cursiva', path: null, user_id: wl.userId,
        hash: sha256Hex(`${d.content_hash}|motorista|${wl.userId}|${at}`) } };
      n++;
    }
    return n;
  };
  const loadFor = (email: string) => [...loads.values()].find((l) => l.email === email && !['entregue', 'cancelado'].includes(l.status))
    ?? [...loads.values()].find((l) => l.email === email);

  // ---------------------------------------------------------------- pátio
  const facilityOf = (wl: WLoad, kind: 'carga' | 'descarga') => (kind === 'carga' ? wl.flow.yard0.facility : { id: 'destino', name: wl.flow.trip.route.destination, docks_in: 1, docks_out: 1 });
  function startService(q: Q, t: number) {
    q.status = 'em_servico'; q.started_at = t; q.ends_at = t + q.service_s * 1000; q.dock_no = 1;
    const wl = q.load_id ? loads.get(q.load_id) : null;
    if (wl) { wl.status = q.kind === 'carga' ? 'em_carregamento' : 'em_descarregamento'; h.emit(wl.email, { type: 'yard', event: 'inicio', kind: q.kind, load_id: wl.id, dock: 1 }); }
    queue.filter((x) => x.kind === q.kind && x.status === 'na_fila' && x.load_id).forEach((x, i) => {
      const l2 = loads.get(x.load_id!); if (l2) h.emit(l2.email, { type: 'yard', event: 'posicao', kind: x.kind, load_id: l2.id, position: i + 1 });
    });
  }
  function finishService(q: Q, t: number) {
    q.status = 'concluido';
    const wl = q.load_id ? loads.get(q.load_id) : null;
    if (!wl) return;
    if (q.kind === 'carga') {
      wl.status = 'carregado';
      for (const d of wl.flow.loading_docs) if (!wl.docs.has(d.id)) wl.docs.set(d.id, stripDriver(d));
      h.emit(wl.email, { type: 'yard', event: 'concluido', kind: 'carga', load_id: wl.id, pending_signatures: pendingSigs(wl).length });
      h.emit(wl.email, { type: 'documents', load_id: wl.id });
      if (wl.email !== h.current()) wl.departAt = t + 6000;      // o outro motorista assina e sai sozinho
    } else {
      wl.status = 'entregue';
      for (const d of wl.flow.unloading_docs) if (!wl.docs.has(d.id)) wl.docs.set(d.id, stripDriver(d));
      const nfe = [...wl.docs.values()].find((d) => d.kind === 'nfe');
      if (nfe && wl.flow.recebedor) nfe.signatures = { ...nfe.signatures, recebedor: { ...wl.flow.recebedor, at: h.clockNow().sim_now } };
      const del = wl.flow.delivered;
      balance[wl.email] = (balance[wl.email] ?? 0) + Number(del.commission_cents ?? del.net_payment_cents ?? 0);
      h.emit(wl.email, { type: 'yard', event: 'concluido', kind: 'descarga', load_id: wl.id, liquido_cents: del.net_payment_cents });
      h.emit(wl.email, { type: 'notification', notification: { id: `n${t}`, kind: 'entrega_paga', severity: 'sucesso', title: `Entrega ${wl.code} concluída`,
        body: 'Frete pago em ONC (demonstração).', created_at: new Date().toISOString() } });
    }
  }
  function enqueueUnload(wl: WLoad, t: number) {
    if (queue.some((q) => q.load_id === wl.id && q.kind === 'descarga')) return;
    const fac = facilityOf(wl, 'descarga');
    queue.push({ id: `npc${t}`, load_id: null, email: null, driver: 'Carlos Pereira (outro motorista)', plate: 'ONO7C81', code: '—', kind: 'descarga', facility: fac,
      status: 'em_servico', enqueued_at: t - 60_000, started_at: t - 40_000, ends_at: t - 40_000 + 150_000, service_s: 150, dock_no: 1 });
    queue.push({ id: `d${t}`, load_id: wl.id, email: wl.email, driver: wl.driver, plate: wl.flow.yard0.load.plate, code: wl.code, kind: 'descarga', facility: fac,
      status: 'na_fila', enqueued_at: t, started_at: null, ends_at: null, service_s: wl.flow.yard0.my?.service_s ?? 170, dock_no: null });
    wl.status = 'aguardando_descarregamento';
    h.emit(wl.email, { type: 'yard', event: 'fila', kind: 'descarga', load_id: wl.id, position: 1 });
  }

  // ---------------------------------------------------------------- relógio do mundo (500 ms)
  function tick() {
    const t = now();
    for (const q of queue) if (q.status === 'em_servico' && q.ends_at! <= t) finishService(q, t);
    for (const kind of ['carga', 'descarga'] as const) {
      const facs = new Set(queue.filter((q) => q.kind === kind).map((q) => q.facility?.id));
      for (const f of facs) {
        const here = queue.filter((q) => q.kind === kind && q.facility?.id === f);
        if (!here.some((q) => q.status === 'em_servico')) { const next = here.find((q) => q.status === 'na_fila'); if (next) startService(next, t); }
      }
    }
    for (const wl of loads.values()) {
      if (wl.departAt && t >= wl.departAt && wl.status === 'carregado') {
        // o outro motorista assina e sai; a viagem dele segue em segundo plano (aparece se você trocar de perfil)
        signAll(wl); wl.status = 'em_transito'; wl.departAt = null;
        const s0 = wl.flow.trip_state0;
        wl.trip = newTrip(wl.flow.trip.route, { mode: 'virtual', now: t, fuel_l: s0?.fuel_since ?? 500, fuel_cap: s0?.fuel_cap ?? 700, km_per_l: s0?.km_per_l ?? 2.3, sec_per_km: 2 });
      }
      const st = wl.trip;
      if (!st || wl.tripDone) continue;
      const route: Route = wl.flow.trip.route;
      if (!st.moving && st.stop_reason === 'descanso' && st.resume_at && t >= st.resume_at) {
        wl.trip = leaveStop(st, t); wl.status = 'em_transito';
        h.emit(wl.email, { type: 'trip', load_id: wl.id, event: 'retomada', motivo: 'descanso' });
        continue;
      }
      if (!st.moving) continue;
      const pos = tripPos(st, route, wl.poiMap, t);
      if (!pos.at_stop) continue;
      wl.trip = arriveStop(st, route, wl.poiMap, t);
      if (pos.at_stop === 'destino') {
        wl.tripDone = true;
        h.emit(wl.email, { type: 'trip', load_id: wl.id, event: 'chegada' });
        enqueueUnload(wl, t);
      } else if (pos.at_stop === 'poi') {
        const p = wl.poiMap.get(pos.poi ?? '');
        h.emit(wl.email, { type: 'trip', load_id: wl.id, event: 'poi', poi: p?.id, name: p?.name, poi_type: p?.type });
      } else if (pos.at_stop === 'combustivel') h.emit(wl.email, { type: 'trip', load_id: wl.id, event: 'pane_seca' });
    }
  }
  const ticker = setInterval(tick, 500);

  // ---------------------------------------------------------------- respostas
  function yardStatus(wl: WLoad) {
    const t = now();
    const destStage = ['em_transito', 'em_descanso', 'aguardando_descarregamento', 'em_descarregamento', 'entregue'].includes(wl.status);
    const kind: 'carga' | 'descarga' = destStage ? 'descarga' : 'carga';
    const mine = [...queue].reverse().find((q) => q.load_id === wl.id && q.kind === kind) ?? null;
    const fac = facilityOf(wl, kind);
    const q = queue.filter((x) => x.kind === kind && x.facility?.id === fac.id && (x.status !== 'concluido' || x.load_id === wl.id))
      .sort((a, b) => Number(b.status === 'em_servico') - Number(a.status === 'em_servico') || a.enqueued_at - b.enqueued_at)
      .map((x) => ({ id: x.id, status: x.status, enqueued_at: new Date(x.enqueued_at).toISOString(), started_at: x.started_at ? new Date(x.started_at).toISOString() : null,
        ends_at: x.ends_at ? new Date(x.ends_at).toISOString() : null, service_s: x.service_s, dock_no: x.dock_no, code: x.code, load_id: x.load_id, driver: x.driver, plate: x.plate,
        is_me: x.load_id === wl.id }));
    const docs = [...wl.docs.values()];
    return {
      load: { ...wl.flow.yard0.load, status: wl.status }, stage: destStage ? 'destino' : 'origem', kind, facility: fac, now: t,
      my: mine ? { id: mine.id, kind: mine.kind, status: mine.status, enqueued_at: new Date(mine.enqueued_at).toISOString(), started_at: mine.started_at ? new Date(mine.started_at).toISOString() : null,
        ends_at: mine.ends_at ? new Date(mine.ends_at).toISOString() : null, service_s: mine.service_s, dock_no: mine.dock_no } : null,
      queue: q, docs: docs.map((d) => ({ id: d.id, kind: d.kind, number: d.number, title: d.title, signed: !!d.signatures?.motorista })),
      pending_signatures: pendingSigs(wl).length, require_signature: true, patio_ativo: true,
    };
  }
  function tripResp(wl: WLoad) {
    const c = h.clockNow();
    return { ...clone(wl.flow.trip), load_id: wl.id, status: wl.status, mode: 'virtual', state: clone(wl.trip), server_now: now(), sim_now: c.sim_now, time_scale: c.time_scale,
             started_at: new Date().toISOString(), finished_at: wl.tripDone ? new Date().toISOString() : null, log: [] };
  }
  function patchLoad(l: any) {
    const wl = loads.get(l.id);
    if (!wl) return l;
    const out = { ...l, status: wl.status };
    if (wl.status === 'entregue') Object.assign(out, wl.flow.delivered, { delivered_sim: h.clockNow().sim_now });
    return out;
  }
  function copilotCtx(email: string): CopilotCtx {
    const c = h.clockNow();
    const wl = loadFor(email);
    const ctx: CopilotCtx = { sim_now: c.sim_now, time_scale: c.time_scale, diesel_price: wl?.flow.trip.diesel_price ?? null };
    if (!wl || wl.status === 'entregue') return { ...ctx, load: null };
    const f = wl.flow;
    ctx.load = { code: wl.code, product: f.yard0.load.product, qty_t: Math.round((f.yard0.load.qty_kg ?? 0) / 100) / 10, origin: f.yard0.load.origin, destination: f.yard0.load.destination,
      status: wl.status, deadline_sim: f.trip.deadline_sim };
    const y = yardStatus(wl);
    if (y.my && y.my.status !== 'concluido') {
      const ahead = y.queue.filter((q: any) => q.status === 'em_servico' && !q.is_me);
      const eta = y.my.status === 'em_servico' ? (new Date(y.my.ends_at!).getTime() - now()) / 1000 : ahead.reduce((s: number, a: any) => s + Math.max(0, (new Date(a.ends_at).getTime() - now()) / 1000), 0);
      ctx.yard = { stage: y.stage as any, status: y.my.status as any, position: y.my.status === 'em_servico' ? 0 : 1 + y.queue.filter((q: any) => q.status === 'na_fila' && !q.is_me && new Date(q.enqueued_at) < new Date(y.my!.enqueued_at)).length,
        eta_s: eta, facility: y.facility.name };
    }
    const nfe = [...wl.docs.values()].find((d) => d.kind === 'nfe');
    ctx.docs = { nfe: nfe?.number ?? null, pending_signatures: pendingSigs(wl).length };
    if (wl.trip && !wl.tripDone) {
      const route: Route = f.trip.route;
      const pos = tripPos(wl.trip, route, wl.poiMap, now());
      const nx = nextStep(route, pos.main_km);
      ctx.route = { km: route.km, main_km: pos.main_km, remaining_km: pos.remaining_km, ufs: route.ufs, next: nx ? { ...nx, in_km: nx.km - pos.main_km } : null,
        roads: [...new Set(route.roads.map((r) => r.road).filter((r) => r !== 'acesso local'))] };
      ctx.trip = { mode: 'virtual', moving: wl.trip.moving, stop_reason: wl.trip.stop_reason, fuel_l: pos.fuel_l, fuel_cap: wl.trip.fuel_cap, km_per_l: wl.trip.km_per_l,
        eta_real_s: pos.eta_s, eta_sim_h: (pos.eta_s * c.time_scale) / 3600 };
      ctx.pois_ahead = (f.trip.pois as RoutePoi[]).filter((p) => p.km > pos.main_km + 0.2).slice(0, 8).map((p) => ({ ...p, in_km: p.km - pos.main_km }));
    }
    return ctx;
  }

  // chat local
  const chatKey = (email: string, ch: string) => `${email}|${ch}`;
  function messages(email: string, ch: string) {
    const k = chatKey(email, ch);
    if (!chat.has(k)) chat.set(k, clone(h.lookup(email, `/api/chat/${ch}/messages`)?.messages ?? []));
    return chat.get(k)!;
  }
  function npcReply(email: string, ch: string) {
    const me = meOf(email);
    const pool = Object.keys(fx.users).filter((e) => e !== email && !e.startsWith('admin')).map(meOf).filter(Boolean);
    const who = pool[Math.floor(Math.random() * pool.length)];
    if (!who) return;
    setTimeout(() => {
      const msg = { id: Date.now(), user_id: who.id, name: who.name, callsign: callsigns[who.id] ?? null, body: NPC_LINES[Math.floor(Math.random() * NPC_LINES.length)],
        deleted: false, created_at: new Date().toISOString() };
      messages(email, ch).push(msg);
      if (h.current() === email) h.emit(email, { type: 'chat', channel: ch, message: msg });
      void me;
    }, 3500 + Math.random() * 2500);
  }
  // rádio: transmissões de exemplo com voz sintetizada enquanto o rádio estiver ligado
  setInterval(() => {
    if (tuned == null || !h.current()) return;
    const [who, text] = RADIO_LINES[Math.floor(Math.random() * RADIO_LINES.length)];
    const id = `r${Date.now()}`;
    radioLog.unshift({ id, channel: tuned, who, tts: text, created_at: new Date().toISOString(), duration_ms: 3000 + text.length * 40, user_id: 'npc' });
    h.emit(h.current(), { type: 'radio', channel: tuned, id, user_id: 'npc', who, tts: text, mime: 'text/tts', audio_b64: '' });
  }, 70_000);

  // ---------------------------------------------------------------- roteador
  function handle(email: string, method: string, path: string, body: any): { hit: boolean; value?: any } {
    const [p, qs] = path.split('?');
    const q = new URLSearchParams(qs ?? '');
    const me = meOf(email);
    const hit = (value: any) => ({ hit: true, value });
    let m: RegExpMatchArray | null;

    if (method === 'GET' && p === '/api/me' && me) return hit({ ...clone(me), balance_cents: Number(me.balance_cents) + (balance[email] ?? 0) });
    if (method === 'GET' && p === '/api/loads/mine') { const base = h.lookup(email, path); return base ? hit(base.map(patchLoad)) : { hit: false }; }
    if ((m = p.match(/^\/api\/loads\/([0-9a-f-]{36})$/)) && method === 'GET' && loads.has(m[1])) { const base = h.lookup(email, path); return base ? hit(patchLoad(base)) : { hit: false }; }
    if ((m = p.match(/^\/api\/loads\/([0-9a-f-]{36})\/(yard|yard\/enter|sign|depart)$/))) {
      const wl = loads.get(m[1]);
      if (!wl) return { hit: false };
      if (m[2] === 'yard' || m[2] === 'yard/enter') return hit(yardStatus(wl));
      if (wl.email !== email) throw new DemoError(403, 'SEM_PERMISSAO', 'Somente o motorista da carga');
      if (m[2] === 'sign') { const n = signAll(wl); h.emit(email, { type: 'documents', load_id: wl.id }); return hit({ ok: true, signed: n }); }
      if (wl.status !== 'carregado') throw new DemoError(409, 'TRANSICAO_INVALIDA', 'O caminhão ainda não está carregado');
      if (pendingSigs(wl).length) throw new DemoError(409, 'ASSINATURA_PENDENTE', 'Assine a nota e os documentos da carga antes de sair');
      const s0 = wl.flow.trip_state0;
      wl.trip = newTrip(wl.flow.trip.route, { mode: 'virtual', now: now(), fuel_l: s0?.fuel_since ?? 500, fuel_cap: s0?.fuel_cap ?? 700, km_per_l: s0?.km_per_l ?? 2.3, sec_per_km: 2 });
      wl.status = 'em_transito';
      return hit(tripResp(wl));
    }
    if (p === '/api/trips/active' && method === 'GET') {
      const wl = loadFor(email);
      return hit(wl && wl.trip && !wl.tripDone ? tripResp(wl) : { none: true });
    }
    if ((m = p.match(/^\/api\/trips\/([0-9a-f-]{36})(?:\/([a-z_]+))?$/))) {
      const wl = loads.get(m[1]);
      if (!wl || !wl.trip) throw new DemoError(404, 'NAO_ENCONTRADO', 'Viagem ainda não iniciada');
      if (!m[2]) return hit(tripResp(wl));
      const route: Route = wl.flow.trip.route, t = now();
      try {
        let st = wl.trip;
        const atPoi = !st.moving && st.stop_reason === 'poi' ? wl.poiMap.get(st.stop_poi ?? '') : null;
        const diesel = Number(wl.flow.trip.diesel_price ?? 6);
        const carrierPays = !!wl.flow.yard0?.load && wl.flow.loading_docs.some((d: any) => d.kind === 'cte');
        const charge = (onc: number, what: string) => { if (!carrierPays) balance[email] = (balance[email] ?? 0) - Math.round(onc * 100);
          h.toast(`${what}: ${onc.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ONC ${carrierPays ? '(pago pela transportadora)' : 'debitados da sua carteira'}`); };
        switch (m[2]) {
          case 'desviar': { const poi = wl.poiMap.get(String(body?.poi_id)); st = planDetour(st, route, wl.poiMap, t, String(body?.poi_id)); wl.trip = st;
            h.emit(email, { type: 'trip', load_id: wl.id, event: 'desvio', poi: poi?.id, name: poi?.name }); break; }
          case 'cancelar_desvio': wl.trip = cancelDetour(st, route, wl.poiMap, t); break;
          case 'abastecer': {
            if (!atPoi || atPoi.type !== 'posto') throw new TripError('FORA_DO_POSTO', 'Você precisa estar parado num posto para abastecer');
            const liters = Math.max(0, st.fuel_cap - st.fuel_since);
            if (liters < 1) throw new TripError('TANQUE_CHEIO', 'O tanque já está cheio');
            const onc = liters * diesel * atPoi.price_factor;
            charge(onc, `Diesel ${Math.round(liters)} L`);
            wl.trip = refuel(st, liters);
            h.emit(email, { type: 'trip', load_id: wl.id, event: 'abastecido', litros: Math.round(liters), onc });
            return hit({ ok: true, litros: liters, custo_onc: onc, ...tripResp(wl) });
          }
          case 'reparar': {
            if (!atPoi || atPoi.type !== 'oficina') throw new TripError('FORA_DA_OFICINA', 'Você precisa estar parado numa oficina');
            charge(480, 'Revisão do caminhão');
            wl.trip = { ...st, served: [...st.served, 'reparar'] };
            return hit({ ok: true, custo_onc: 480, ...tripResp(wl) });
          }
          case 'descansar': {
            const restMs = (30 * 60_000) / Math.max(1, h.clockNow().time_scale);
            wl.trip = atPoi ? { ...st, stop_reason: 'descanso', resume_at: t + restMs, served: [...st.served, 'descansar'] } : pause(st, route, wl.poiMap, t, 'descanso', restMs);
            wl.status = 'em_descanso';
            break;
          }
          case 'pausar': wl.trip = pause(st, route, wl.poiMap, t, 'pausa'); break;
          case 'socorro': {
            if (st.moving || st.stop_reason !== 'combustivel') throw new TripError('SEM_PANE', 'O socorro é para pane seca');
            charge(120 * diesel * 1.6 + 350, 'Socorro com 120 L de diesel');
            wl.trip = refuel(st, 120);
            break;
          }
          case 'seguir': { const rest = st.stop_reason === 'descanso'; wl.trip = leaveStop(st, t); if (rest) wl.status = 'em_transito';
            h.emit(email, { type: 'trip', load_id: wl.id, event: 'retomada' }); break; }
          default: throw new DemoError(400, 'REQUISICAO_INVALIDA', 'Ação inválida');
        }
      } catch (e) {
        if (e instanceof TripError) throw new DemoError(409, e.code, e.message);
        throw e;
      }
      return hit(tripResp(wl));
    }
    // documentos
    if (p === '/api/documents' && method === 'GET') {
      const lid = q.get('load_id');
      if (lid && loads.has(lid)) { const wl = loads.get(lid)!; return hit([...wl.docs.values()].map((d) => summary(d, wl.email === email ? wl : undefined))); }
      if (q.get('org_id') || lid) return { hit: false };
      const base: any[] = clone(h.lookup(email, '/api/documents') ?? []);
      const mineLoads = [...loads.values()].filter((l) => l.email === email);
      const ids = new Set<string>();
      const extra = mineLoads.flatMap((wl) => [...wl.docs.values()].map((d) => { ids.add(d.id); return summary(d, wl); }));
      return hit([...extra.reverse(), ...base.filter((d) => !ids.has(d.id))]);
    }
    if ((m = p.match(/^\/api\/documents\/([0-9a-f-]{36})(\/sign)?$/))) {
      for (const wl of loads.values()) {
        const d = wl.docs.get(m[1]);
        if (!d) continue;
        if (m[2]) { if (wl.email !== email) throw new DemoError(403, 'SEM_PERMISSAO', 'Este campo de assinatura não é seu'); signAll(wl); return hit({ ok: true, signature: d.signatures?.motorista }); }
        const canSign = wl.email === email && sigSlots(d.body).some((s) => s.key === 'motorista') && !d.signatures?.motorista ? ['motorista'] : [];
        return hit({ ...clone(d), load_code: wl.code, can_sign: canSign });
      }
      return { hit: false };
    }
    if ((m = p.match(/^\/api\/documents\/verify\/(.+)$/))) {
      const key = decodeURIComponent(m[1]).replace(/\s+/g, '');
      for (const wl of loads.values()) for (const d of wl.docs.values()) if (d.vkey === key) {
        return hit({ encontrado: true, id: d.id, kind: d.kind, number: d.number, title: d.title, issuer: d.body?.issuer, issued_sim: d.issued_sim, status: 'valido',
          assinaturas: Object.entries(d.signatures ?? {}).map(([k, s]: any) => ({ campo: k, nome: s.name, em: s.at, tipo: s.mode })), aviso: 'Documento virtual do jogo, sem valor fiscal ou jurídico.' });
      }
      return hit({ encontrado: false, aviso: 'Na demonstração, só os documentos das cargas em andamento podem ser verificados.' });
    }
    // copiloto
    if (p === '/api/assistant/context') return hit(copilotCtx(email));
    if (p === '/api/assistant/ask') return hit({ answer: copilotAnswer(String(body?.question ?? ''), copilotCtx(email)), source: 'regras', alerts: [] });
    // chat
    if (p === '/api/chat/channels' && method === 'GET') {
      const base: any[] = clone(h.lookup(email, p) ?? []);
      return hit(base.map((c) => { const msgs = messages(email, c.id); const last = msgs.at(-1); const read = reads.get(chatKey(email, c.id)) ?? 0;
        return { ...c, unread: read ? msgs.filter((x) => x.id > read && x.user_id !== me?.id).length : c.unread, last: last ? { body: last.body, name: last.name, at: last.created_at } : c.last }; }));
    }
    if ((m = p.match(/^\/api\/chat\/dm\/([0-9a-f-]{36})$/))) {
      const other = Object.keys(fx.users).map(meOf).find((u: any) => u?.id === m![1]);
      const [a, b] = [me.id, m[1]].sort();
      return hit({ channel: `dm-${a}-${b}`, title: other?.name ?? 'Conversa' });
    }
    if ((m = p.match(/^\/api\/chat\/([^/]+)\/(messages|read)$/))) {
      const ch = m[1];
      if (m[2] === 'read') { reads.set(chatKey(email, ch), Number(body?.last_id ?? 0)); return hit({ ok: true }); }
      if (method === 'GET') {
        const base = h.lookup(email, p);
        const dm = ch.startsWith('dm-');
        return hit({ channel: ch, title: base?.title ?? (dm ? 'Conversa privada' : ch), kind: base?.kind ?? (dm ? 'dm' : 'geral'), other: null, messages: clone(messages(email, ch)) });
      }
      const text = String(body?.text ?? '').trim().slice(0, 1000);
      if (!text) throw new DemoError(400, 'REQUISICAO_INVALIDA', 'Mensagem vazia');
      const msg = { id: Date.now(), user_id: me.id, name: me.name, callsign: callsigns[me.id] ?? null, body: text, deleted: false, created_at: new Date().toISOString() };
      messages(email, ch).push(msg);
      npcReply(email, ch);
      return hit(msg);
    }
    if ((m = p.match(/^\/api\/chat\/messages\/(\d+)(\/report)?$/))) {
      for (const [k, list] of chat) if (k.startsWith(`${email}|`)) { const x = list.find((y) => y.id === Number(m![1])); if (x && !m[2]) { x.deleted = true; x.body = null; } }
      return hit({ ok: true });
    }
    if (p.startsWith('/api/chat/block/')) return hit({ ok: true });
    // rádio
    if (p === '/api/radio' && method === 'GET') {
      const base = clone(h.lookup(email, p) ?? { ativo: true, max_s: 20, channels: [] });
      if (callsigns[me.id] !== undefined) base.callsign = callsigns[me.id];
      if (tuned) base.channels = base.channels.map((c: any) => (c.ch === tuned ? { ...c, listeners: c.listeners + 3 } : c));
      return hit(base);
    }
    if (p === '/api/me/radio') { callsigns[me.id] = body?.callsign ?? null; return hit({ ok: true, callsign: callsigns[me.id] }); }
    if ((m = p.match(/^\/api\/radio\/(\d+)\/recent$/))) {
      const ch = Number(m[1]);
      const local = radioLog.filter((r) => r.channel === ch).map((r) => ({ id: r.id, user_id: r.user_id, who: r.who, name: r.who, mime: r.mime ?? 'text/tts', duration_ms: r.duration_ms, created_at: r.created_at }));
      return hit([...local, ...(h.lookup(email, p) ?? [])].slice(0, 15));
    }
    if ((m = p.match(/^\/api\/radio\/clip\/(.+)$/))) {
      const r = radioLog.find((x) => String(x.id) === m![1]);
      if (!r) throw new DemoError(404, 'NAO_ENCONTRADO', 'Transmissão expirada');
      return hit({ mime: r.mime ?? 'text/tts', audio_b64: r.audio_b64 ?? '', tts: r.tts ?? null, duration_ms: r.duration_ms });
    }
    if ((m = p.match(/^\/api\/radio\/(\d+)\/transmit$/))) {
      const ch = Number(m[1]);
      const id = `t${Date.now()}`;
      const who = callsigns[me.id] ?? h.lookup(email, '/api/radio')?.callsign ?? me.name;
      radioLog.unshift({ id, channel: ch, who, user_id: me.id, mime: body?.mime, audio_b64: body?.audio_b64, duration_ms: body?.duration_ms, created_at: new Date().toISOString() });
      h.emit(email, { type: 'radio', channel: ch, id, user_id: me.id, who, mime: body?.mime, audio_b64: body?.audio_b64, duration_ms: body?.duration_ms });
      return hit({ ok: true, id, listeners: 3 });
    }
    return { hit: false };
  }

  /** Botão "Pular espera" da demonstração: adianta a etapa atual do perfil logado. */
  function skip(email: string | null) {
    if (!email) return;
    const t = now();
    const wl = loadFor(email);
    if (!wl) { h.toast('Nada para adiantar neste perfil.'); return; }
    const kind = ['em_transito', 'em_descanso', 'aguardando_descarregamento', 'em_descarregamento'].includes(wl.status) ? 'descarga' : 'carga';
    const mine = queue.find((q) => q.load_id === wl.id && q.kind === kind && q.status !== 'concluido');
    if (mine) {
      const target = mine.status === 'em_servico' ? mine : queue.find((q) => q.kind === kind && q.facility?.id === mine.facility?.id && q.status === 'em_servico');
      if (target) { target.ends_at = Math.min(target.ends_at!, t + 2500); h.toast('Adiantando o pátio…'); h.emit(email, { type: 'yard', event: 'ajuste', load_id: wl.id }); return; }
    }
    if (wl.trip && !wl.tripDone && wl.trip.moving) {
      const st = wl.trip;
      const pos = tripPos(st, wl.flow.trip.route, wl.poiMap, t);
      const target = pos.next_stop_d - 4;
      if (target > pos.d) {
        wl.trip = { ...st, since: t - (target - st.d_since) * st.sec_per_km * 1000 };
        h.toast('Adiantando a viagem até perto da próxima parada…');
        h.emit(email, { type: 'trip', load_id: wl.id, event: 'ajuste' });
        return;
      }
    }
    h.toast('Nada para adiantar agora.');
  }

  return { handle, skip, tune: (ch: number | null) => { tuned = ch; }, stop: () => clearInterval(ticker), hasLoads: loads.size > 0 };
}
