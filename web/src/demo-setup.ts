// =============================================================================
// Modo demonstração do ONOOBI AGRO LOG
//
// Responde às chamadas da API com respostas REAIS capturadas do servidor
// (scripts/capture-demo.mjs) sobre o mundo fictício de demonstração.
// • O relógio da simulação continua andando no navegador.
// • Operações agrícolas em andamento continuam avançando no mapa.
// • A telemetria do caminhão em viagem é simulada localmente.
// • A jornada do motorista (fila do pátio, nota, GPS, descarga), o chat e o rádio rodam num
//   "mundo vivo" local (demo-world.ts) a partir da jornada gravada no servidor real.
// • As demais ações que alteram dados (comprar, reservar, iniciar operação...) são recusadas
//   com uma mensagem explicando que funcionam no servidor real.
// Este arquivo é importado ANTES do app (ver demo-main.tsx).
// =============================================================================
import { createWorld, DemoError } from './demo-world';

interface Fixtures {
  captured_at: string;
  clock: { sim_now: string; time_scale: number; paused: boolean };
  live?: { user_id: string; carrier_org_id: string | null; telemetry: any } | null;
  data: Record<string, unknown>;
  users: Record<string, Record<string, string>>;
  flow?: Record<string, any>;
}

const loadedAt = Date.now();
let fx: Fixtures | null = null;
const readIds = new Set<string>();
let liveState: any = null;            // último pacote de telemetria simulado
let readAllFor = new Set<string>();

let world: ReturnType<typeof createWorld> | null = null;
let currentEmail: string | null = null;
let emitFn: ((m: any) => void) | null = null;
const ready = fetch('fixtures.json')
  .then((r) => { if (!r.ok) throw new Error(`fixtures ${r.status}`); return r.json(); })
  .then((j: Fixtures) => {
    fx = j;
    demo.capturedLabel = `capturados em ${new Date(j.captured_at).toLocaleDateString('pt-BR')}`;
    world = createWorld(j, {
      lookup: (email, key) => lookup(email, key),
      clockNow: () => clockNow(),
      emit: (email, msg) => { if (email && email === currentEmail && emitFn) emitFn(msg); },
      current: () => currentEmail,
      toast: (t) => toast(t),
    });
  });

const BLOCKED = 'Modo demonstração: esta ação funciona no servidor real (comprar, reservar, iniciar operações, transferir…). Aqui os dados são somente leitura.';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const simHoursElapsed = () => (fx!.clock.paused ? 0 : ((Date.now() - loadedAt) * fx!.clock.time_scale) / 3_600_000);
function clockNow() {
  const c = fx!.clock;
  return { ...c, sim_now: new Date(new Date(c.sim_now).getTime() + simHoursElapsed() * 3_600_000).toISOString() };
}

// Respostas que não dependem de quem está logado podem vir da captura de outro perfil.
const SHARED = /^\/api\/(products|crops|cities|operation-types|machine-models|vehicle-configs|market|weather\/|land\/listings|facilities\/directory|freights\/[0-9a-f-]{36}$|freights\/summary)/;
function lookup(email: string, key: string): unknown {
  const h = fx!.users[email]?.[key];
  if (h) return fx!.data[h];
  if (!SHARED.test(key)) return undefined;
  for (const other of Object.keys(fx!.users)) {
    const h2 = fx!.users[other][key];
    if (h2 && !(fx!.data[h2] as any)?.__status) return fx!.data[h2];
  }
  return undefined;
}

function filterFreights(email: string, path: string) {
  const all = lookup(email, '/api/freights?status=todos') as any[] | undefined;
  if (!all) return undefined;
  const q = new URLSearchParams(path.split('?')[1] ?? '');
  const st = q.get('status') ?? 'aberto';
  return all.filter((f) => {
    if (st === 'ativos' ? !['aberto', 'em_andamento'].includes(f.status) : st !== 'todos' && f.status !== st) return false;
    if (q.get('uf') && f.origin_uf !== q.get('uf') && f.dest_uf !== q.get('uf')) return false;
    if (q.get('produto') && f.product_code !== q.get('produto')) return false;
    if (q.get('prioridade') && f.priority !== q.get('prioridade')) return false;
    if (q.get('max_km') && f.distance_km > Number(q.get('max_km'))) return false;
    if (q.get('min_valor_t') && f.price_per_t_cents < Number(q.get('min_valor_t')) * 100) return false;
    if (q.get('tipo_contratante') && f.contractor_type !== q.get('tipo_contratante')) return false;
    if (q.get('contratante') && f.contractor_id !== q.get('contratante')) return false;
    return true;
  });
}

/** Operações em andamento continuam avançando (rendimento × horas simuladas desde a abertura). */
function advanceFarm(farm: any) {
  const h = simHoursElapsed();
  for (const f of farm.fields ?? []) {
    const op = f.operation;
    if (op && op.status === 'em_andamento') {
      const added = Math.max(0, Math.min(op.area_total_ha - op.area_done_ha, op.rate_ha_h * h));
      op.area_done_ha += added;
      op.fuel_used_l += op.fuel_lph * (added / op.rate_ha_h);
    }
  }
  farm.clock = clockNow();
  return farm;
}

function notifications(email: string, key: string) {
  const list = clone((lookup(email, '/api/notifications') as any[]) ?? []);
  for (const n of list) if (readAllFor.has(email) || readIds.has(n.id)) n.read_at = n.read_at ?? new Date().toISOString();
  return key.includes('nao_lidas=1') ? list.filter((n) => !n.read_at) : list;
}

async function api(path: string, opts: { method?: string; body?: any } = {}, token?: string | null) {
  await ready;
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  if (path === '/api/auth/login') {
    const email = String(opts.body?.email ?? '').toLowerCase();
    if (!fx!.users[email]) throw new DemoError(401, 'NAO_AUTENTICADO', 'Na demonstração, entre por um dos perfis abaixo.');
    currentEmail = email;
    return { token: `demo:${email}`, user: clone(lookup(email, '/api/me')) };
  }
  if (path === '/api/auth/register') throw new DemoError(403, 'DEMO', 'Cadastro desativado na demonstração. Escolha um dos perfis abaixo.');
  const email = token?.startsWith('demo:') ? token.slice(5) : null;
  if (!email || !fx!.users[email]) throw new DemoError(401, 'NAO_AUTENTICADO', 'Escolha um perfil para entrar.');
  currentEmail = email;
  const w = world?.handle(email, method, path, opts.body);
  if (w?.hit) return w.value;
  if (method !== 'GET') {
    if (path === '/api/notifications/read') {
      const ids: string[] = opts.body?.ids ?? [];
      if (ids.length) ids.forEach((i) => readIds.add(i)); else readAllFor.add(email);
      return { ok: true };
    }
    throw new DemoError(403, 'DEMO', BLOCKED);
  }
  if (path === '/api/clock') return clockNow();
  if (path.startsWith('/api/notifications')) return notifications(email, path);
  let v = lookup(email, path);
  if (v === undefined && path.startsWith('/api/freights?')) v = filterFreights(email, path);
  if (v === undefined) throw new DemoError(404, 'DEMO_SEM_DADOS', 'Esta consulta não foi incluída na demonstração.');
  const err = (v as any)?.__status;
  if (err) throw new DemoError(err, (v as any).erro?.codigo ?? 'ERRO', (v as any).erro?.mensagem ?? `Erro ${err}`);
  const out: any = clone(v);
  if (liveState && fx!.live) {                          // telemetria simulada também aparece nas consultas
    if (path === '/api/telemetry/me' && (lookup(email, '/api/me') as any)?.id === fx!.live.user_id && out.state) { out.state = clone(liveState.state); out.online = true; out.updated_at = new Date().toISOString(); out.trip = { ...out.trip, drivenKm: liveState.trip.driven_km }; }
    if (path.startsWith('/api/telemetry/live') && Array.isArray(out)) for (const r of out) if (r.user_id === fx!.live.user_id) { r.state = clone(liveState.state); r.updated_at = new Date().toISOString(); r.driven_km = liveState.trip.driven_km; }
  }
  if (/^\/api\/farms\/[^/?]+$/.test(path)) return advanceFarm(out);
  return out;
}

/** Eventos "ao vivo": relógio e telemetria do caminhão em viagem (simulados no navegador). */
function startRealtime(me: any, emit: (m: any) => void) {
  const timers: ReturnType<typeof setInterval>[] = [];
  emitFn = emit;
  timers.push(setInterval(() => emit({ type: 'tick', sim_now: clockNow().sim_now }), 10_000));
  const live = fx?.live;
  const watcher = live && (me.id === live.user_id || me.is_admin || me.organizations?.some((o: any) => o.id === live.carrier_org_id));
  if (live && watcher && live.telemetry?.state) {
    const st = clone(live.telemetry.state);
    let driven = Number(live.telemetry.trip?.drivenKm ?? 0);
    if (st.position) st.position = { ...st.position };
    let t = 0;
    timers.push(setInterval(() => {
      t += 2;
      const limit = 80;
      const speed = Math.max(0, 74 + 10 * Math.sin(t / 9) + 4 * Math.sin(t / 2.3) + (t % 60 > 52 ? 12 : 0));
      const km = (speed * 2) / 3600;              // 2 s de condução real (o jogo roda em tempo próprio)
      driven += km;
      st.speed_kmh = Math.round(speed);
      st.limit_kmh = limit;
      st.odometer_km = Math.round((Number(st.odometer_km ?? 0) + km) * 10) / 10;
      st.fuel_l = Math.max(30, Math.round((Number(st.fuel_l ?? 600) - km * 0.36) * 10) / 10);
      if (st.position) { st.position.x = Number(st.position.x ?? 0) + km * 1000; }
      liveState = { type: 'telemetry', user_id: live.user_id, state: clone(st), job: live.telemetry.job, paused: false,
                    load: live.telemetry.load ?? null, trip: { driven_km: Math.round(driven * 10) / 10, flags: [], match: live.telemetry.trip?.match?.level ?? null } };
      emit(liveState);
    }, 2000));
  }
  return () => { timers.forEach(clearInterval); if (emitFn === emit) emitFn = null; };
}

// Diálogos nativos são bloqueados no visualizador: substituídos por avisos na própria página
const toast = (text: string) => dispatchEvent(new CustomEvent('onoobi:toast', { detail: { text } }));
window.alert = (m?: unknown) => toast(String(m ?? ''));
window.confirm = () => true;
window.prompt = (_m?: string, d?: string) => d ?? 'Demonstração';

const demo = {
  api, startRealtime, capturedLabel: '',
  wsSend: (m: any) => { if (m?.op === 'radio') world?.tune(m.ch ?? null); },
  skip: () => world?.skip(currentEmail),
};
(window as any).__ONOOBI_DEMO__ = demo;
export {};
