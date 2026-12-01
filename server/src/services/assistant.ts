// Copiloto do motorista. Por padrão responde por regras (sem custo, sem internet).
// Com assistente.provedor = "anthropic" e a variável ANTHROPIC_API_KEY no servidor, perguntas livres vão
// para a API da Anthropic com o contexto da viagem; se a chamada falhar, a resposta por regras é usada.
import { copilotAnswer, copilotAlerts, type CopilotCtx } from '../../../shared/copilot';
import { nextStep, roadAt } from '../../../shared/roads';
import { tripPos } from '../../../shared/trip';
import { sql } from '../db';
import { allSettings } from '../settings';
import { routeForLoad } from './trips';

const num = (x: unknown) => Number(x ?? 0);

export async function copilotContext(userId: string): Promise<CopilotCtx> {
  const [u] = await sql`SELECT name FROM users WHERE id = ${userId}`;
  const [clock] = await sql`SELECT sim_now, time_scale::float8 AS scale FROM sim_clock`;
  const [diesel] = await sql`SELECT current_price::float8 AS p FROM products WHERE code = 'diesel_s10'`;
  const ctx: CopilotCtx = { driver: u?.name, sim_now: clock.sim_now.toISOString(), time_scale: clock.scale, diesel_price: diesel?.p ?? null };
  const [l] = await sql`
    SELECT l.id, l.code, l.status::text AS status, l.quantity::float8 * p.density_kg_per_unit::float8 / 1000 AS qty_t, p.name AS product,
           fo.name AS origin, fd.name AS destination, o.deadline_sim
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
      JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
     WHERE l.driver_user_id = ${userId} AND l.status NOT IN ('entregue','cancelado') ORDER BY l.updated_at DESC LIMIT 1`;
  const [tel] = await sql`SELECT updated_at > now() - interval '2 minutes' AS online, data, trip FROM telemetry_state WHERE user_id = ${userId}`;
  if (tel?.data?.state) {
    const st = tel.data.state;
    ctx.telemetry = { online: !!tel.online, speed_kmh: num(st.speed_kmh), limit_kmh: st.limit_kmh || null, nav_km: st.nav_km ?? null, nav_min: st.nav_min ?? null,
                      rest_min: st.rest_stop_min ?? null, fuel_l: st.fuel_l ?? null, fuel_cap: st.fuel_capacity_l ?? null };
  }
  if (!l) return { ...ctx, load: null };
  ctx.load = { code: l.code, product: l.product, qty_t: Math.round(l.qty_t * 10) / 10, origin: l.origin, destination: l.destination, status: l.status,
               deadline_sim: l.deadline_sim.toISOString() };
  const [q] = await sql`SELECT id, kind, status, facility_id, enqueued_at, ends_at, service_s FROM dock_queue WHERE load_id = ${l.id} AND status IN ('na_fila','em_servico') ORDER BY id DESC LIMIT 1`;
  if (q) {
    const ahead = await sql`SELECT status, ends_at, service_s FROM dock_queue WHERE facility_id = ${q.facility_id} AND kind = ${q.kind} AND status IN ('na_fila','em_servico')
                             AND (status = 'em_servico' OR enqueued_at < ${q.enqueued_at}) AND id <> ${q.id}`;
    const eta = q.status === 'em_servico' ? Math.max(0, (new Date(q.ends_at).getTime() - Date.now()) / 1000)
      : ahead.reduce((s: number, a: any) => s + (a.status === 'em_servico' ? Math.max(0, (new Date(a.ends_at).getTime() - Date.now()) / 1000) : num(a.service_s)), 0);
    const [f] = await sql`SELECT name FROM facilities WHERE id = ${q.facility_id}`;
    ctx.yard = { stage: q.kind === 'carga' ? 'origem' : 'destino', status: q.status, position: q.status === 'em_servico' ? 0 : ahead.length + 1, eta_s: eta, facility: f.name };
  }
  const docs = await sql`SELECT kind, number, signatures, body FROM documents WHERE load_id = ${l.id}`;
  const nfe = docs.find((d: any) => d.kind === 'nfe');
  ctx.docs = { nfe: nfe?.number ?? null, pending_signatures: docs.filter((d: any) => (d.body?.sections ?? []).some((s: any) => (s.sigs ?? []).some((g: any) => g.key === 'motorista')) && !d.signatures?.motorista).length };
  const [t] = await sql`SELECT mode, state FROM trips WHERE load_id = ${l.id} AND finished_at IS NULL`;
  if (t) {
    const { route, pois, poiMap } = await routeForLoad(l.id);
    const pos = tripPos(t.state, route, poiMap, Date.now(), tel?.trip?.drivenKm ?? null, ctx.telemetry?.fuel_l ?? null);
    const nx = nextStep(route, pos.main_km);
    const roads = [...new Set(route.roads.map((r) => r.road).filter((r) => r !== 'acesso local'))];
    ctx.route = { km: route.km, main_km: pos.main_km, remaining_km: pos.remaining_km, roads, ufs: route.ufs, next: nx ? { ...nx, in_km: nx.km - pos.main_km } : null };
    ctx.trip = { mode: t.mode, moving: t.state.moving, stop_reason: t.state.stop_reason, fuel_l: pos.fuel_l, fuel_cap: t.state.fuel_cap, km_per_l: t.state.km_per_l,
                 eta_real_s: pos.eta_s, eta_sim_h: (pos.eta_s * clock.scale) / 3600 };
    ctx.pois_ahead = pois.filter((p) => p.km > pos.main_km + 0.2).slice(0, 8).map((p) => ({ id: p.id, type: p.type, name: p.name, km: p.km, route_side: p.route_side,
      near: p.near, price_factor: p.price_factor, in_km: p.km - pos.main_km }));
    void roadAt;
  }
  return ctx;
}

const SYSTEM = `Você é o Copiloto do ONOOBI AGRO LOG, um jogo/simulação de agronegócio e logística no Brasil.
Responda em português do Brasil, em no máximo 3 frases curtas e naturais, próprias para serem lidas em voz alta para um motorista.
Use somente os dados do contexto JSON. Se faltar um dado, diga que não sabe. A malha rodoviária, os postos e as oficinas do app são
simplificados ou fictícios, e os valores estão em ONC (moeda virtual sem conversão); nunca apresente algo da simulação como real.
Para quem joga o ETS2, as curvas e o caminho dentro do jogo são os do GPS do próprio jogo. Nunca incentive excesso de velocidade,
dirigir cansado ou qualquer infração; lembre do descanso quando fizer sentido.`;

const buckets = new Map<string, number[]>();
function allow(userId: string, perMin: number) {
  const now = Date.now();
  const arr = (buckets.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (arr.length >= perMin) return false;
  arr.push(now); buckets.set(userId, arr);
  return true;
}

export async function ask(userId: string, question: string): Promise<{ answer: string; source: 'regras' | 'ia'; note?: string; alerts: ReturnType<typeof copilotAlerts> }> {
  const s = await allSettings();
  const cfg = s.assistente ?? {};
  const ctx = await copilotContext(userId);
  const alerts = copilotAlerts(ctx);
  const rules = copilotAnswer(question, ctx);
  if (cfg.provedor !== 'anthropic') return { answer: rules, source: 'regras', alerts };
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return { answer: rules, source: 'regras', note: 'IA generativa não configurada no servidor (ANTHROPIC_API_KEY ausente).', alerts };
  if (!allow(userId, num(cfg.perguntas_por_minuto ?? 10))) return { answer: rules, source: 'regras', note: 'Limite de perguntas à IA por minuto atingido.', alerts };
  try {
    const res = await fetch(process.env.ANTHROPIC_API_URL ?? 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.modelo ?? 'claude-haiku-5-5', max_tokens: num(cfg.max_tokens ?? 350), system: SYSTEM,
        messages: [{ role: 'user', content: `Contexto (JSON): ${JSON.stringify(ctx)}\n\nResposta por regras (pode usar como base): ${rules}\n\nPergunta do motorista: ${question}` }] }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j: any = await res.json();
    const text = (j.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('').trim();
    if (!text) throw new Error('resposta vazia');
    return { answer: text, source: 'ia', alerts };
  } catch (e) {
    console.error('[copiloto] IA indisponível', e);
    return { answer: rules, source: 'regras', note: 'IA indisponível no momento; resposta por regras.', alerts };
  }
}
