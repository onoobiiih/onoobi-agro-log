// GPS do app: viagem de cada carga pela malha simplificada (para TODOS os motoristas).
// Virtual: o caminhão anda sozinho no ritmo configurado; motorista escolhe postos/oficinas/descanso.
// Telemetria: a posição acompanha os km rodados no ETS2 (o GPS do jogo continua valendo dentro do jogo).
import { buildRoute, Route, RoutePoi, routePois } from '../../../shared/roads';
import {
  arriveStop, cancelDetour, leaveStop, newTrip, pause, planDetour, refuel, TripError, tripPos, TripState,
} from '../../../shared/trip';
import { sql } from '../db';
import { AppError, conflict, forbidden, notFound } from '../errors';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { enqueue } from './yard';

const num = (x: unknown) => Number(x ?? 0);
interface Loaded { route: Route; pois: RoutePoi[]; poiMap: Map<string, RoutePoi> }
const cache = new Map<string, Loaded>();

export async function routeForLoad(loadId: string): Promise<Loaded> {
  const hit = cache.get(loadId);
  if (hit) return hit;
  const [t] = await sql`SELECT route FROM trips WHERE load_id = ${loadId}`;
  let route: Route | null = t?.route ?? null;
  if (!route) {
    const [r] = await sql`
      SELECT fo.id AS o_id, fo.name AS o_name, co.name AS o_city, co.uf AS o_uf, fd.id AS d_id, fd.name AS d_name, cd.name AS d_city, cd.uf AS d_uf
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id
        JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id WHERE l.id = ${loadId}`;
    if (!r) throw notFound('Carga não encontrada');
    route = buildRoute({ key: r.o_id, name: r.o_name, city: r.o_city, uf: r.o_uf }, { key: r.d_id, name: r.d_name, city: r.d_city, uf: r.d_uf });
    if (!route) throw new AppError(422, 'ROTA_INDISPONIVEL', 'Origem ou destino fora da malha rodoviária do app');
  }
  const pois = routePois(route);
  const v = { route, pois, poiMap: new Map(pois.map((p) => [p.id, p])) };
  cache.set(loadId, v);
  return v;
}

async function telemetryOnline(userId: string, loadId: string) {
  const [t] = await sql`SELECT updated_at > now() - interval '2 minutes' AS online, trip, data FROM telemetry_state WHERE user_id = ${userId}`;
  return { online: !!t?.online && t?.trip?.load_id === loadId, plannedKm: num(t?.trip?.plannedKm ?? t?.data?.job?.planned_distance_km) || null };
}

/** Cria a viagem quando o caminhão sai carregado. */
export async function startTrip(loadId: string, userId: string) {
  const [ex] = await sql`SELECT load_id FROM trips WHERE load_id = ${loadId}`;
  if (ex) return getTrip(loadId, userId);
  const s = await allSettings();
  const [l] = await sql`SELECT l.vehicle_id, v.fuel_l::float8, v.fuel_capacity_l::float8, v.fuel_km_per_l::float8 FROM freight_loads l JOIN vehicles v ON v.id = l.vehicle_id WHERE l.id = ${loadId}`;
  const { route } = await routeForLoad(loadId);
  const tel = await telemetryOnline(userId, loadId);
  if (!tel.online && s.gps?.permitir_viagem_virtual === false) {
    throw forbidden('Viagens virtuais estão desativadas: ligue o ETS2 com o ONOOBI CONNECT para viajar com telemetria');
  }
  const state = newTrip(route, { mode: tel.online ? 'telemetria' : 'virtual', now: Date.now(), fuel_l: l.fuel_l, fuel_cap: l.fuel_capacity_l,
    km_per_l: l.fuel_km_per_l || 2.3, sec_per_km: num(s.gps?.segundos_reais_por_km ?? 2) || 2, planned_game_km: tel.plannedKm });
  await sql`INSERT INTO trips (load_id, user_id, vehicle_id, mode, route, state) VALUES (${loadId}, ${userId}, ${l.vehicle_id}, ${state.mode}, ${route}::jsonb, ${state}::jsonb)
            ON CONFLICT (load_id) DO NOTHING`;
  return getTrip(loadId, userId);
}

export async function getTrip(loadId: string, userId: string, isAdmin = false) {
  const [t] = await sql`SELECT t.load_id, t.user_id, t.mode, t.state, t.started_at, t.finished_at, t.log, l.code, l.status::text AS status, o.deadline_sim,
                               p.name AS product, l.quantity::float8 AS qty, p.density_kg_per_unit::float8 AS density, l.carrier_org_id
                          FROM trips t JOIN freight_loads l ON l.id = t.load_id JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
                         WHERE t.load_id = ${loadId}`;
  if (!t) throw notFound('Viagem ainda não iniciada');
  if (!isAdmin && t.user_id !== userId) {
    const [m] = t.carrier_org_id ? await sql`SELECT 1 FROM memberships WHERE user_id = ${userId} AND org_id = ${t.carrier_org_id}` : [];
    if (!m) throw forbidden();
  }
  const { route, pois } = await routeForLoad(loadId);
  const [d] = await sql`SELECT current_price::float8 AS p FROM products WHERE code = 'diesel_s10'`;
  const [clock] = await sql`SELECT sim_now, time_scale::float8 AS scale FROM sim_clock`;
  return { load_id: loadId, code: t.code, status: t.status, product: t.product, qty_t: (t.qty * t.density) / 1000, deadline_sim: t.deadline_sim, mode: t.mode,
           state: t.state as TripState, started_at: t.started_at, finished_at: t.finished_at, log: t.log, route, pois, server_now: Date.now(),
           diesel_price: d?.p ?? null, sim_now: clock.sim_now, time_scale: clock.scale };
}

export async function activeTripFor(userId: string) {
  const [t] = await sql`SELECT load_id FROM trips WHERE user_id = ${userId} AND finished_at IS NULL ORDER BY started_at DESC LIMIT 1`;
  return t ? getTrip(t.load_id, userId) : null;
}

async function save(loadId: string, st: TripState, logEntry?: Record<string, unknown>) {
  await sql`UPDATE trips SET state = ${st}::jsonb, updated_at = now(),
              log = CASE WHEN ${logEntry ? 1 : 0} = 1 THEN log || ${[{ at: new Date().toISOString(), ...(logEntry ?? {}) }]}::jsonb ELSE log END
            WHERE load_id = ${loadId}`;
}
function tripEvent(userId: string, loadId: string, event: string, extra: Record<string, unknown> = {}) {
  publish(`user:${userId}`, { type: 'trip', load_id: loadId, event, ...extra });
}

/** Ciclo rápido (2 s): chegadas em postos/destino, pane seca e fim do descanso. */
export async function processTrips() {
  const rows = await sql`SELECT t.load_id, t.user_id, t.vehicle_id, t.state, l.status::text AS status FROM trips t JOIN freight_loads l ON l.id = t.load_id
                          WHERE t.finished_at IS NULL AND t.mode = 'virtual'`;
  const now = Date.now();
  for (const r of rows) {
    try {
      let st = r.state as TripState;
      if (['entregue', 'cancelado'].includes(r.status)) { await sql`UPDATE trips SET finished_at = now() WHERE load_id = ${r.load_id}`; continue; }
      const { route, poiMap } = await routeForLoad(r.load_id);
      if (!st.moving && st.stop_reason === 'descanso' && st.resume_at && now >= st.resume_at) {
        st = leaveStop(st, now);
        await save(r.load_id, st, { evento: 'descanso_concluido' });
        if (r.status === 'em_descanso') await sql`SELECT freight_transition(${r.load_id}, 'em_transito', 'gps_app', ${r.user_id}, '{}'::jsonb)`;
        tripEvent(r.user_id, r.load_id, 'retomada', { motivo: 'descanso' });
        continue;
      }
      if (!st.moving) continue;
      const pos = tripPos(st, route, poiMap, now);
      if (!pos.at_stop) continue;
      st = arriveStop(st, route, poiMap, now);
      if (pos.at_stop === 'destino') {
        await save(r.load_id, st, { evento: 'chegada_destino' });
        await sql`UPDATE trips SET finished_at = now() WHERE load_id = ${r.load_id}`;
        await vehicleAfterTrip(r.vehicle_id, st.d_since, st.fuel_since);
        tripEvent(r.user_id, r.load_id, 'chegada');
        await enqueue(r.load_id, 'descarga', 'gps_app').catch((e) => console.error('[gps] fila descarga', e));
      } else if (pos.at_stop === 'poi') {
        const poi = poiMap.get(pos.poi ?? '');
        await save(r.load_id, st, { evento: 'chegada_poi', poi: poi?.name });
        tripEvent(r.user_id, r.load_id, 'poi', { poi: poi?.id, name: poi?.name, poi_type: poi?.type });
      } else if (pos.at_stop === 'combustivel') {
        await save(r.load_id, st, { evento: 'pane_seca' });
        tripEvent(r.user_id, r.load_id, 'pane_seca');
        await notify({ userId: r.user_id, kind: 'pane_seca', severity: 'critico', title: 'Pane seca: o caminhão parou sem diesel',
          body: 'Chame o socorro no GPS (custa mais caro que abastecer no posto).', link: '/gps', dedupeKey: `pane:${r.load_id}:${Math.round(st.d_since)}` });
      }
    } catch (e) { console.error('[gps] viagem', r.load_id, e); }
  }
}

async function vehicleAfterTrip(vehicleId: string, km: number, fuel: number) {
  const s = await allSettings();
  const wear = (km / 100) * num(s.gps?.desgaste_pct_por_100km ?? 0.25);
  await sql`UPDATE vehicles SET fuel_l = ${Math.max(0, fuel)}::numeric, odometer_km = odometer_km + ${km}::numeric,
              condition_pct = GREATEST(0, condition_pct - ${wear}::numeric) WHERE id = ${vehicleId}`;
}

/** Conta que paga diesel/oficina/socorro: a transportadora (se houver) ou o próprio motorista autônomo. */
async function payer(loadId: string): Promise<string> {
  const [l] = await sql`SELECT CASE WHEN carrier_org_id IS NOT NULL THEN org_wallet(carrier_org_id) ELSE user_wallet(driver_user_id) END AS acc
                          FROM freight_loads WHERE id = ${loadId}`;
  return l.acc;
}

export type TripAction = 'desviar' | 'cancelar_desvio' | 'abastecer' | 'reparar' | 'descansar' | 'pausar' | 'seguir' | 'socorro';

export async function tripAction(loadId: string, userId: string, action: TripAction, body: Record<string, any> = {}) {
  const [t] = await sql`SELECT user_id, mode, state, vehicle_id, finished_at FROM trips WHERE load_id = ${loadId} FOR UPDATE`;
  if (!t) throw notFound('Viagem ainda não iniciada');
  if (t.user_id !== userId) throw forbidden('Somente o motorista da carga');
  if (t.finished_at) throw conflict('Esta viagem já terminou', 'VIAGEM_CONCLUIDA');
  const { route, poiMap } = await routeForLoad(loadId);
  const s = await allSettings();
  const now = Date.now();
  let st = t.state as TripState;
  try {
    const pos = tripPos(st, route, poiMap, now);
    const atPoi = !st.moving && st.stop_reason === 'poi' ? poiMap.get(st.stop_poi ?? '') : null;
    const [diesel] = await sql`SELECT current_price::float8 AS p FROM products WHERE code = 'diesel_s10'`;
    switch (action) {
      case 'desviar': {
        const poi = poiMap.get(String(body.poi_id ?? ''));
        st = planDetour(st, route, poiMap, now, String(body.poi_id ?? ''));
        await save(loadId, st, { evento: 'desvio', poi: poi?.name });
        tripEvent(userId, loadId, 'desvio', { poi: poi?.id, name: poi?.name });
        break;
      }
      case 'cancelar_desvio':
        st = cancelDetour(st, route, poiMap, now);
        await save(loadId, st, { evento: 'desvio_cancelado' });
        break;
      case 'abastecer': {
        if (!atPoi || atPoi.type !== 'posto') throw new TripError('FORA_DO_POSTO', 'Você precisa estar parado num posto para abastecer');
        const liters = Math.max(0, Math.min(st.fuel_cap - st.fuel_since, num(body.litros) || st.fuel_cap));
        if (liters < 1) throw new TripError('TANQUE_CHEIO', 'O tanque já está cheio');
        const price = num(diesel?.p ?? 6) * atPoi.price_factor;
        const cents = Math.round(liters * price * 100);
        await sql`SELECT onc_transfer(${await payer(loadId)}::uuid, system_account('receita_sistema'), ${cents}::bigint, 'combustivel_posto',
                  ${`Diesel ${liters.toFixed(0)} L — ${atPoi.name} (GPS do app)`}, ${`fuel:${loadId}:${atPoi.id}:${now}`}, 'freight_load', ${loadId}, ${userId})`;
        st = refuel(st, liters);
        await save(loadId, st, { evento: 'abastecimento', litros: Math.round(liters), onc: cents / 100, poi: atPoi.name });
        tripEvent(userId, loadId, 'abastecido', { litros: Math.round(liters), onc: cents / 100 });
        return { ok: true, litros: liters, custo_onc: cents / 100, ...(await getTrip(loadId, userId)) };
      }
      case 'reparar': {
        if (!atPoi || atPoi.type !== 'oficina') throw new TripError('FORA_DA_OFICINA', 'Você precisa estar parado numa oficina');
        const [v] = await sql`SELECT condition_pct::float8 AS c FROM vehicles WHERE id = ${t.vehicle_id}`;
        const pts = Math.max(0, 100 - num(v?.c));
        if (pts < 0.5) throw new TripError('SEM_REPARO', 'O caminhão já está 100%');
        const cents = Math.round(pts * num(s.gps?.reparo_onc_por_ponto ?? 120) * 100);
        await sql`SELECT onc_transfer(${await payer(loadId)}::uuid, system_account('receita_sistema'), ${cents}::bigint, 'oficina',
                  ${`Reparo ${pts.toFixed(1)} pontos — ${atPoi.name} (GPS do app)`}, ${`repair:${loadId}:${atPoi.id}:${now}`}, 'freight_load', ${loadId}, ${userId})`;
        await sql`UPDATE vehicles SET condition_pct = 100 WHERE id = ${t.vehicle_id}`;
        st = { ...st, served: [...st.served, 'reparar'] };
        await save(loadId, st, { evento: 'reparo', onc: cents / 100, poi: atPoi.name });
        return { ok: true, custo_onc: cents / 100, ...(await getTrip(loadId, userId)) };
      }
      case 'descansar': {
        const [clock] = await sql`SELECT time_scale::float8 AS scale FROM sim_clock`;
        const restMs = (num(s.gps?.descanso_min_simulados ?? 30) * 60_000) / Math.max(1, num(clock.scale));
        if (atPoi) st = { ...st, stop_reason: 'descanso', resume_at: now + restMs, served: [...st.served, 'descansar'] };
        else st = pause(st, route, poiMap, now, 'descanso', restMs);
        await save(loadId, st, { evento: 'descanso' });
        await sql`SELECT freight_transition(${loadId}, 'em_descanso', 'gps_app', ${userId}, '{}'::jsonb)`.catch(() => {});
        break;
      }
      case 'pausar':
        st = pause(st, route, poiMap, now, 'pausa');
        await save(loadId, st, { evento: 'pausa' });
        break;
      case 'socorro': {
        if (st.moving || st.stop_reason !== 'combustivel') throw new TripError('SEM_PANE', 'O socorro é para pane seca');
        const liters = Math.min(st.fuel_cap, num(s.gps?.socorro_litros ?? 120));
        const cents = Math.round((liters * num(diesel?.p ?? 6) * num(s.gps?.socorro_fator_preco ?? 1.6) + num(s.gps?.socorro_taxa_onc ?? 350)) * 100);
        await sql`SELECT onc_transfer(${await payer(loadId)}::uuid, system_account('receita_sistema'), ${cents}::bigint, 'socorro_mecanico',
                  ${`Socorro: ${liters} L de diesel na estrada (GPS do app)`}, ${`rescue:${loadId}:${now}`}, 'freight_load', ${loadId}, ${userId})`;
        st = { ...refuel(st, liters) };
        await save(loadId, st, { evento: 'socorro', litros: liters, onc: cents / 100 });
        return { ok: true, custo_onc: cents / 100, ...(await getTrip(loadId, userId)) };
      }
      case 'seguir': {
        const wasRest = st.stop_reason === 'descanso';
        st = leaveStop(st, now);
        await save(loadId, st, { evento: 'seguir' });
        if (wasRest) await sql`SELECT freight_transition(${loadId}, 'em_transito', 'gps_app', ${userId}, '{}'::jsonb)`.catch(() => {});
        tripEvent(userId, loadId, 'retomada', { motivo: pos.at_stop ?? 'pausa' });
        break;
      }
    }
  } catch (e) {
    if (e instanceof TripError) throw new AppError(409, e.code, e.message);
    throw e;
  }
  return getTrip(loadId, userId);
}

/** Viagem com telemetria: o jogo entregou → fim da viagem do GPS. */
export async function finishTelemetryTrip(loadId: string) {
  await sql`UPDATE trips SET finished_at = COALESCE(finished_at, now()) WHERE load_id = ${loadId} AND mode = 'telemetria'`;
}
