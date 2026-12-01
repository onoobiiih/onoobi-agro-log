import { buildRoute } from '../../../shared/roads';
import { sql, num, type Db } from '../db';
import { notFound } from '../errors';
import { estimatedRoadKm } from '../engine/geo';
import { demandFactor, quoteFreight, type FreightCostParams } from '../engine/freight-pricing';
import { allSettings } from '../settings';

export async function simNow(db: Db = sql): Promise<Date> {
  const [r] = await db`SELECT sim_now FROM sim_clock WHERE id = 1`;
  return new Date(r.sim_now);
}

export function antCargoType(trailer: string): string {
  if (trailer === 'tanque') return 'granel_liquido';
  if (trailer === 'graneleira' || trailer === 'basculante') return 'granel_solido';
  return 'carga_geral';
}

export interface RouteQuote {
  distance_km: number;
  distance_origem: 'estimada';
  price_per_t_cents: number;
  total_cents: number;
  tons: number;
  config: { code: string; name: string; axles: number; capacity_t: number };
  quote: ReturnType<typeof quoteFreight>;
  trailer_type: string;
}

/** Cotação de frete entre duas unidades, usando os parâmetros vigentes do administrador. */
export async function quoteRoute(originId: string, destId: string, productId: string, qty: number, db: Db = sql): Promise<RouteQuote> {
  const [r] = await db`
    SELECT co.lat::float8 AS olat, co.lon::float8 AS olon, cd.lat::float8 AS dlat, cd.lon::float8 AS dlon,
           co.name AS ocity, co.uf AS ouf, cd.name AS dcity, cd.uf AS duf, fo.name AS oname, fd.name AS dname,
           p.current_price::float8 AS price, p.density_kg_per_unit::float8 AS density, p.trailer_type
      FROM facilities fo JOIN cities co ON co.id = fo.city_id,
           facilities fd JOIN cities cd ON cd.id = fd.city_id,
           products p
     WHERE fo.id = ${originId} AND fd.id = ${destId} AND p.id = ${productId}`;
  if (!r) throw notFound('Origem, destino ou produto não encontrado');
  const s = await allSettings();
  const custos: FreightCostParams = s.fretes.custos;
  // Distância pela malha rodoviária simplificada do app (a mesma do GPS); fora da malha, estimativa geométrica.
  const route = buildRoute({ key: originId, name: r.oname, city: r.ocity, uf: r.ouf }, { key: destId, name: r.dname, city: r.dcity, uf: r.duf });
  const distance = route ? Math.round(route.km * 10) / 10 : estimatedRoadKm(r.olat, r.olon, r.dlat, r.dlon, custos.fator_rodoviario ?? 1.25);
  const cfgCode = custos.config_padrao ?? 'carreta_ls_6e';
  const [cfg] = await db`SELECT code, name, axles, (max_gross_kg - typical_tare_kg)::float8 AS cap FROM vehicle_configs WHERE code = ${cfgCode}`;
  const capT = cfg.cap / 1000;
  const totalT = (qty * r.density) / 1000;
  const tonsPerTrip = Math.max(0.5, Math.min(capT, totalT));
  const now = await simNow(db);
  const month = Number(now.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', month: 'numeric' }));

  const [d] = await db`
    SELECT COALESCE(SUM((o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty) * p.density_kg_per_unit), 0)::float8 / 1000 AS open_t,
           (SELECT COUNT(DISTINCT user_id) FROM telemetry_state WHERE updated_at > now() - interval '1 day')::int
         + (SELECT COUNT(*) FROM users WHERE status = 'ativo')::int / 10 AS drivers
      FROM freight_orders o JOIN products p ON p.id = o.product_id WHERE o.status = 'aberto'`;
  const antt = s.piso_antt ?? {};
  const coef = antt.tabela?.[antCargoType(r.trailer_type)]?.[String(cfg.axles)];
  const quote = quoteFreight({
    distanceKm: distance,
    tonsPerTrip,
    cargoValuePerTon: (r.price * 1000) / r.density,
    configCode: cfg.code,
    axles: cfg.axles,
    month,
    seasonality: s.economia?.sazonalidade_fretes,
    demandFactor: demandFactor(num(d.open_t), num(d.drivers)),
    backhaul: false,
    antt: antt.ativo && coef ? { active: true, ccd: num(coef.ccd), cc: num(coef.cc), onc_per_real: num(antt.fator_onc_por_real ?? 1) } : null,
  }, custos);
  const pricePerT = Math.max(1, Math.round(quote.valorTonelada * 100));
  return {
    distance_km: distance,
    distance_origem: route ? 'malha rodoviária simplificada do app' : 'estimada',
    price_per_t_cents: pricePerT,
    total_cents: Math.ceil(totalT * pricePerT),
    tons: Math.round(totalT * 1000) / 1000,
    config: { code: cfg.code, name: cfg.name, axles: cfg.axles, capacity_t: capT },
    quote,
    trailer_type: r.trailer_type,
  };
}

export async function orgOf(table: 'facilities' | 'properties' | 'machines', id: string, db: Db = sql): Promise<string> {
  const rows = table === 'facilities' ? await db`SELECT org_id FROM facilities WHERE id = ${id}`
    : table === 'properties' ? await db`SELECT org_id FROM properties WHERE id = ${id}`
    : await db`SELECT org_id FROM machines WHERE id = ${id}`;
  if (!rows.length) throw notFound();
  return rows[0].org_id;
}

export const UF_TZ = 'America/Sao_Paulo';
