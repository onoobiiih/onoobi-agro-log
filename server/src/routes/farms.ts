// Fazendas: propriedades, talhões, culturas e operações agrícolas.
import { requireOrg } from '../auth';
import { audit } from '../audit';
import { ensureBaseDocuments, issueReceituario } from '../services/documents';
import { ensureLandListings, issueMatricula } from '../services/farmstart';
import { sql, num } from '../db';
import { badRequest, notFound } from '../errors';
import { v, type Ctx, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { inPlantingWindow } from '../engine/agro';
import { polygonAreaHa, validatePolygon } from '../engine/geo';
import { checkOperation, operationHours, type MachineModel, type OperationType } from '../engine/operations';
import { simNow } from '../services/common';

const MODEL_COLS = sql`mm.id AS model_id, mm.category, mm.brand, mm.model, mm.self_propelled, mm.power_hp::float8, mm.required_power_hp::float8,
  mm.work_width_m::float8, mm.work_speed_kmh::float8, mm.field_efficiency::float8, mm.fuel_lph::float8, mm.operations,
  mm.lifespan_hours::float8, mm.maintenance_cents_per_hour::float8, mm.price_cents::float8, mm.fictional_brand`;

async function fieldContext(fieldId: string) {
  const [f] = await sql`
    SELECT f.*, f.area_ha::float8, f.fertility::float8, f.compaction::float8, f.soil_moisture_pct::float8, f.ph::float8,
           f.organic_matter_pct::float8, f.n_kg_ha::float8, f.p_mg_dm3::float8, f.k_mg_dm3::float8, f.pests::float8,
           f.diseases::float8, f.weeds::float8, COALESCE(p.tenant_org_id, p.org_id) AS org_id, p.name AS property_name, p.lat::float8, p.lon::float8, c.uf, c.name AS city
      FROM fields f JOIN properties p ON p.id = f.property_id JOIN cities c ON c.id = p.city_id WHERE f.id = ${fieldId}`;
  if (!f) throw notFound('Talhão não encontrado');
  return f;
}

async function opType(code: string): Promise<OperationType & Record<string, any>> {
  const [o] = await sql`SELECT *, from_states::text[] AS from_states, to_state::text AS to_state, input_category::text AS input_category, default_dose::float8, max_rain_mm_h::float8, max_wind_kmh::float8, labor_h_per_ha::float8
                          FROM operation_types WHERE code = ${code}`;
  if (!o) throw badRequest('Operação desconhecida');
  return o;
}

async function machineWithModel(id: string | null, orgId: string) {
  if (!id) return null;
  const [m] = await sql`SELECT m.id AS machine_id, m.status, m.condition_pct::float8, m.hour_meter::float8, m.org_id, m.nickname,
                               m.rented_until_sim, ${MODEL_COLS}
                          FROM machines m JOIN machine_models mm ON mm.id = m.model_id WHERE m.id = ${id}`;
  if (!m || m.org_id !== orgId) throw badRequest('Máquina não pertence a esta fazenda');
  return m;
}

/** Planeja a operação (validação + insumos + duração) sem gravar nada. */
async function planOperation(ctx: Ctx, fieldId: string, b: any) {
  const f = await fieldContext(fieldId);
  await requireOrg(ctx.user, f.org_id, 'operador');
  const op = await opType(v.str(b.op_code, 'operação', 2, 40));
  const [planting] = await sql`SELECT pl.*, cr.code AS crop_code FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id
                                WHERE pl.field_id = ${fieldId} AND pl.status = 'ativa'`;
  const power = await machineWithModel(v.optUuid(b.machine_id, 'máquina'), f.org_id);
  const implement = await machineWithModel(v.optUuid(b.implement_id, 'implemento'), f.org_id);
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const m of [power, implement]) {
    if (m && m.status !== 'disponivel') errors.push(`${m.brand} ${m.model} está "${m.status}"`);
  }
  const check = checkOperation(op, f.state, !!planting, power as MachineModel | null, implement as MachineModel | null, power?.condition_pct ?? 100);
  errors.push(...check.errors);

  // Insumos
  const inputs: { product_id: string; code: string; name: string; unit: string; dose: number; total: number; available: number; facility_id: string | null }[] = [];
  let crop: any = null;
  if (op.uses_crop_seed) {
    if (planting) errors.push('O talhão já tem uma cultura ativa');
    [crop] = await sql`SELECT *, seed_rate_kg_ha::float8, yield_ref_t_ha::float8 FROM crops WHERE code = ${v.str(b.crop_code ?? '', 'cultura', 1, 40)} AND active`;
    if (!crop) throw badRequest('Escolha a cultura a ser semeada');
    const now = await simNow();
    const w = inPlantingWindow(crop.planting_windows, f.uf, now);
    if (!w.ok) warnings.push(w.janela ? `Fora da janela de plantio indicada para ${f.uf} (${w.janela}). A produtividade esperada cai 20%.`
                                      : `Sem janela de plantio cadastrada para ${crop.name} em ${f.uf}. A produtividade esperada cai 20%.`);
    const seedCode = b.product_code ?? null;
    const [seed] = seedCode
      ? await sql`SELECT id, code, name, unit, attributes FROM products WHERE code = ${seedCode} AND category = 'semente'`
      : await sql`SELECT id, code, name, unit, attributes FROM products WHERE id = ${crop.seed_product_id}`;
    if (!seed) throw badRequest('Semente não encontrada');
    const para: string[] = seed.attributes?.semente_para ?? [];
    if (para.length && !para.includes(crop.code)) errors.push(`${seed.name} não serve para ${crop.name}`);
    const dose = b.dose != null ? v.num(b.dose, 'dose', crop.seed_rate_kg_ha * 0.5, crop.seed_rate_kg_ha * 2) : crop.seed_rate_kg_ha;
    inputs.push({ product_id: seed.id, code: seed.code, name: seed.name, unit: seed.unit, dose, total: Math.round(dose * f.area_ha * 1000) / 1000, available: 0, facility_id: null });
  } else if (op.input_category) {
    const rec = f.recommendation?.[op.code] ?? {};
    const code = b.product_code ?? rec.product ?? op.default_product_code;
    const [prod] = await sql`SELECT id, code, name, unit, category FROM products WHERE code = ${code}`;
    if (!prod) throw badRequest('Insumo não encontrado');
    if (prod.category !== op.input_category) errors.push(`${prod.name} não é ${op.input_category}`);
    const dose = b.dose != null ? v.num(b.dose, 'dose', 0.01, 100000) : num(rec.dose ?? op.default_dose);
    inputs.push({ product_id: prod.id, code: prod.code, name: prod.name, unit: prod.unit, dose, total: Math.round(dose * f.area_ha * 1000) / 1000, available: 0, facility_id: null });
  }
  // Onde estão os insumos e o diesel?
  for (const inp of inputs) {
    const rows = await sql`SELECT f.id, stock_available(f.id, ${inp.product_id})::float8 AS available FROM facilities f
                            WHERE f.org_id = ${f.org_id} ORDER BY 2 DESC LIMIT 1`;
    inp.available = rows[0]?.available ?? 0;
    inp.facility_id = rows[0]?.id ?? null;
    if (inp.available < inp.total) errors.push(`Insumo insuficiente: ${inp.name} — necessário ${inp.total.toLocaleString('pt-BR')} ${inp.unit}, disponível ${inp.available.toLocaleString('pt-BR')} ${inp.unit}`);
  }
  const hours = operationHours(f.area_ha, check.rateHaH);
  const fuelNeeded = Math.round(check.fuelLph * (Number.isFinite(hours) ? hours : 0) * 10) / 10;
  const [diesel] = await sql`SELECT f.id, stock_available(f.id, (SELECT id FROM products WHERE code = 'diesel_s10'))::float8 AS available
                               FROM facilities f WHERE f.org_id = ${f.org_id} AND f.type = 'tanque_diesel' ORDER BY 2 DESC LIMIT 1`;
  if (fuelNeeded > 0) {
    if (!diesel) errors.push('A fazenda não possui tanque de diesel');
    else if (diesel.available < Math.min(fuelNeeded, check.fuelLph)) errors.push(`Diesel insuficiente para iniciar (tanque: ${diesel.available.toFixed(0)} L)`);
    else if (diesel.available < fuelNeeded) warnings.push(`O diesel do tanque (${diesel.available.toFixed(0)} L) não cobre a operação inteira (${fuelNeeded} L). A máquina vai parar aguardando abastecimento.`);
  }
  const s = await allSettings();
  const laborCents = Math.round(op.labor_h_per_ha * f.area_ha * num(s.fazendas?.mao_de_obra_onc_hora ?? 32) * 100);
  if (op.code === 'colheita') {
    const [store] = await sql`SELECT COALESCE(SUM(capacity - facility_usage(id) - facility_inbound_pending(id)), 0)::float8 AS free
                               FROM facilities WHERE org_id = ${f.org_id} AND type IN ('silo','armazem') AND status = 'operando'`;
    const expected = num(planting?.expected_yield_t_ha) * f.area_ha * 1000;
    if (store.free < expected) warnings.push(`Espaço de armazenagem livre (${(store.free / 1000).toFixed(1)} t) menor que a colheita prevista (${(expected / 1000).toFixed(1)} t). A colheitadeira vai parar quando lotar.`);
  }
  return {
    field: f, op, planting, crop, power, implement, inputs, errors, warnings,
    rate_ha_h: check.rateHaH, fuel_lph: check.fuelLph, hours: Number.isFinite(hours) ? Math.round(hours * 100) / 100 : null,
    fuel_needed_l: fuelNeeded, fuel_facility_id: diesel?.id ?? null, labor_cents: laborCents, work_source: check.workSource,
  };
}

export function registerFarms(r: Router) {
  r.get('/api/operation-types', 'user', () => sql`SELECT *, from_states::text[] AS from_states FROM operation_types ORDER BY sort_order`);
  r.get('/api/crops', 'user', () => sql`
    SELECT c.*, c.seed_rate_kg_ha::float8, c.gdd_maturity::float8, c.yield_ref_t_ha::float8, c.water_need_mm::float8,
           c.drought_tolerance::float8, c.t_base_c::float8, c.t_opt_c::float8, p.name AS product_name, p.current_price::float8 AS price
      FROM crops c JOIN products p ON p.id = c.product_id WHERE c.active ORDER BY c.name`);

  r.get('/api/farms/:orgId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'fazenda');
    await requireOrg(ctx.user, orgId);
    const properties = await sql`
      SELECT p.id, p.name, p.lat::float8, p.lon::float8, p.width_m::float8, p.height_m::float8, c.name AS city, c.uf, c.id AS city_id,
             p.org_id AS owner_org_id, p.tenant_org_id, ot.name AS tenant_name, oo.name AS owner_name,
             CASE WHEN p.tenant_org_id IS NULL THEN 'propria' WHEN p.tenant_org_id = ${orgId} THEN 'arrendada_de_terceiro' ELSE 'arrendada_a_terceiro' END AS posse
        FROM properties p JOIN cities c ON c.id = p.city_id LEFT JOIN organizations ot ON ot.id = p.tenant_org_id JOIN organizations oo ON oo.id = p.org_id
       WHERE p.org_id = ${orgId} OR p.tenant_org_id = ${orgId} ORDER BY (p.tenant_org_id IS NOT NULL AND p.tenant_org_id <> ${orgId}), p.name`;
    const fields = await sql`
      SELECT f.id, f.property_id, f.name, f.polygon, f.area_ha::float8, f.state, f.soil_type, f.fertility::float8, f.soil_moisture_pct::float8,
             f.weeds::float8, f.pests::float8, f.diseases::float8, f.ph::float8, f.compaction::float8, f.management, f.problems,
             f.n_kg_ha::float8, f.p_mg_dm3::float8, f.k_mg_dm3::float8, f.organic_matter_pct::float8,
             (SELECT to_jsonb(x) FROM (SELECT pl.id, cr.name AS crop, cr.code AS crop_code, pl.stage, pl.progress_pct::float8,
                     pl.expected_yield_t_ha::float8, pl.sown_sim, pl.in_window FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id
                    WHERE pl.field_id = f.id AND pl.status = 'ativa') x) AS planting,
             (SELECT to_jsonb(x) FROM (SELECT o.id, o.op_code, ot.name AS op_name, o.status, o.status_reason, o.area_total_ha::float8,
                     o.area_done_ha::float8, o.rate_ha_h::float8, o.fuel_lph::float8, o.fuel_used_l::float8, o.started_sim, o.eta_sim, o.cost_cents::float8 AS cost_cents, o.hours_worked::float8 AS hours_worked,
                     o.pattern_seed, mm.model AS machine, mm.category AS machine_category, mm.brand AS machine_brand,
                     COALESCE(im.work_width_m, mm.work_width_m)::float8 AS swath_m, im.model AS implement
                    FROM field_operations o JOIN operation_types ot ON ot.code = o.op_code
                    LEFT JOIN machines m ON m.id = o.machine_id LEFT JOIN machine_models mm ON mm.id = m.model_id
                    LEFT JOIN machines i ON i.id = o.implement_id LEFT JOIN machine_models im ON im.id = i.model_id
                   WHERE o.field_id = f.id AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo')) x) AS operation
        FROM fields f JOIN properties p ON p.id = f.property_id WHERE p.org_id = ${orgId} OR p.tenant_org_id = ${orgId} ORDER BY f.name`;
    const machines = await sql`
      SELECT m.id, m.nickname, m.status, m.condition_pct::float8, m.hour_meter::float8, m.hours_since_service::float8, m.ownership,
             m.rented_until_sim, ${MODEL_COLS}
        FROM machines m JOIN machine_models mm ON mm.id = m.model_id WHERE m.org_id = ${orgId} ORDER BY mm.category, mm.model`;
    const [sim] = await sql`SELECT sim_now, time_scale::float8, paused FROM sim_clock`;
    // Para a cena animada: silos/armazéns da fazenda (nível de enchimento) e caminhões chegando/saindo
    const facilities = await sql`
      SELECT f.id, f.name, f.type::text AS type, f.capacity::float8, f.capacity_unit, facility_usage(f.id)::float8 AS used
        FROM facilities f WHERE f.org_id = ${orgId} AND f.type IN ('silo','armazem','deposito_insumos','tanque_diesel') ORDER BY f.type, f.name`;
    const loads = await sql`
      SELECT l.id, l.code, l.status::text AS status, v.plate, v.trailer_type::text AS trailer, l.updated_at,
             (fo.org_id = ${orgId}) AS saindo, p.name AS product
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id JOIN vehicles v ON v.id = l.vehicle_id
       WHERE (fo.org_id = ${orgId} OR fd.org_id = ${orgId})
         AND (l.status NOT IN ('entregue','cancelado') OR l.updated_at > now() - interval '20 minutes')
       ORDER BY l.updated_at DESC LIMIT 12`;
    return { properties, fields, machines, clock: sim, facilities, loads };
  });

  r.get('/api/fields/:id', 'user', async (ctx) => {
    const f = await fieldContext(v.uuid(ctx.params.id, 'talhão'));
    await requireOrg(ctx.user, f.org_id);
    const plantings = await sql`
      SELECT pl.*, pl.gdd::float8, pl.progress_pct::float8, pl.expected_yield_t_ha::float8, pl.harvested_qty::float8,
             pl.water_stress_acc::float8, pl.days_elapsed::float8, cr.name AS crop, cr.code AS crop_code, cr.gdd_maturity::float8,
             cr.yield_ref_t_ha::float8, cr.cycle_days, cr.reference_note
        FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id WHERE pl.field_id = ${f.id} ORDER BY pl.sown_sim DESC LIMIT 10`;
    const ops = await sql`
      SELECT o.id, o.op_code, ot.name AS op_name, o.status, o.status_reason, o.area_total_ha::float8, o.area_done_ha::float8,
             o.rate_ha_h::float8, o.fuel_used_l::float8, o.hours_worked::float8, o.started_sim, o.finished_sim, o.eta_sim, o.inputs,
             o.cost_cents::float8, mm.model AS machine, im.model AS implement
        FROM field_operations o JOIN operation_types ot ON ot.code = o.op_code
        LEFT JOIN machines m ON m.id = o.machine_id LEFT JOIN machine_models mm ON mm.id = m.model_id
        LEFT JOIN machines i ON i.id = o.implement_id LEFT JOIN machine_models im ON im.id = i.model_id
       WHERE o.field_id = ${f.id} ORDER BY o.created_at DESC LIMIT 30`;
    return { ...f, plantings, operations: ops };
  });

  r.post('/api/fields/:id/operations/preview', 'user', async (ctx) => {
    const plan = await planOperation(ctx, v.uuid(ctx.params.id, 'talhão'), await ctx.body());
    return { ok: plan.errors.length === 0, errors: plan.errors, warnings: plan.warnings, inputs: plan.inputs, rate_ha_h: plan.rate_ha_h,
             fuel_lph: plan.fuel_lph, hours: plan.hours, fuel_needed_l: plan.fuel_needed_l, labor_cents: plan.labor_cents, work_source: plan.work_source };
  });

  r.post('/api/fields/:id/operations', 'user', async (ctx) => {
    const fieldId = v.uuid(ctx.params.id, 'talhão');
    const b = await ctx.body();
    const plan = await planOperation(ctx, fieldId, b);
    if (plan.errors.length) throw Object.assign(badRequest(plan.errors[0], 'OPERACAO_INVALIDA'), { details: plan.errors });
    const now = await simNow();
    const eta = plan.hours != null ? new Date(now.getTime() + plan.hours * 3_600_000) : null;
    const op = await sql.begin(async (tx) => {
      const [o] = await tx`
        INSERT INTO field_operations (field_id, op_code, machine_id, implement_id, crop_id, area_total_ha, rate_ha_h, fuel_lph,
                                      fuel_facility_id, inputs, eta_sim, created_by, cost_cents)
        VALUES (${fieldId}, ${plan.op.code}, ${plan.power?.machine_id ?? null}, ${plan.implement?.machine_id ?? null}, ${plan.crop?.id ?? null},
                ${plan.field.area_ha}, ${plan.rate_ha_h}, ${plan.fuel_lph}, ${plan.fuel_facility_id},
                ${plan.inputs.map((i) => ({ product_id: i.product_id, code: i.code, name: i.name, unit: i.unit, dose: i.dose, total: i.total, facility_id: i.facility_id }))}::jsonb,
                ${eta?.toISOString() ?? null}::timestamptz, ${ctx.user!.id}, ${plan.labor_cents})
        RETURNING id`;
      for (const i of plan.inputs) {
        await tx`SELECT stock_consume(${i.facility_id}, ${i.product_id}, ${i.total}::numeric, 'consumo_operacao', 'field_operation', ${o.id},
                                      ${`${plan.op.name} — ${plan.field.name}`})`;
      }
      for (const m of [plan.power, plan.implement]) {
        if (m) await tx`UPDATE machines SET status = 'trabalhando', property_id = ${plan.field.property_id} WHERE id = ${m.machine_id}`;
      }
      if (plan.op.code === 'colheita') await tx`UPDATE fields SET state = 'em_colheita' WHERE id = ${fieldId}`;
      if (plan.labor_cents > 0) {
        await tx`SELECT onc_transfer(org_wallet(${plan.field.org_id}), system_account('receita_sistema'), ${plan.labor_cents}::bigint,
                 'mao_de_obra', ${`Mão de obra: ${plan.op.name} em ${plan.field.name}`}, ${`op:${o.id}:mao_de_obra`}, 'field_operation', ${o.id}, ${ctx.user!.id})`;
      }
      return o;
    });
    publish(`org:${plan.field.org_id}`, { type: 'farm_updated', field_id: fieldId });
    await issueReceituario(sql, op.id).catch((e) => console.error('[documentos] receituário', e));
    return { id: op.id, hours: plan.hours, eta_sim: eta, warnings: plan.warnings };
  });

  r.post('/api/operations/:id/cancel', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'operação');
    const [o] = await sql`SELECT o.*, COALESCE(p.tenant_org_id, p.org_id) AS org_id FROM field_operations o JOIN fields f ON f.id = o.field_id JOIN properties p ON p.id = f.property_id
                           WHERE o.id = ${id} AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo')`;
    if (!o) throw notFound('Operação ativa não encontrada');
    await requireOrg(ctx.user, o.org_id, 'operador');
    await sql.begin(async (tx) => {
      await tx`UPDATE field_operations SET status = 'cancelada', finished_sim = sim_now(), status_reason = 'Cancelada pelo usuário' WHERE id = ${id}`;
      await tx`UPDATE machines SET status = 'disponivel' WHERE id IN (${o.machine_id}, ${o.implement_id}) AND status = 'trabalhando'`;
      if (o.op_code === 'colheita') await tx`UPDATE fields SET state = 'maduro' WHERE id = ${o.field_id} AND state = 'em_colheita'`;
    });
    publish(`org:${o.org_id}`, { type: 'farm_updated', field_id: o.field_id });
    return { ok: true, aviso: 'Insumos já aplicados não retornam ao estoque.' };
  });

  // Desenho/edição de talhões (dono da fazenda ou administrador)
  r.put('/api/fields/:id/polygon', 'user', async (ctx) => {
    const f = await fieldContext(v.uuid(ctx.params.id, 'talhão'));
    await requireOrg(ctx.user, f.org_id, 'gestor');
    const b = await ctx.body();
    const err = validatePolygon(b.polygon);
    if (err) throw badRequest(err);
    const area = polygonAreaHa(b.polygon);
    const [busy] = await sql`SELECT 1 FROM field_operations WHERE field_id = ${f.id} AND status IN ('em_andamento','pausada_clima','aguardando_insumo')`;
    if (busy) throw badRequest('Não é possível redesenhar um talhão com operação em andamento');
    await sql`UPDATE fields SET polygon = ${b.polygon}::jsonb, area_ha = ${area}, name = ${b.name ? v.str(b.name, 'nome', 1, 60) : f.name} WHERE id = ${f.id}`;
    await audit(ctx.user!.id, 'redesenhar_talhao', 'fields', f.id, { polygon: f.polygon, area: f.area_ha }, { polygon: b.polygon, area }, ctx.ip);
    return { area_ha: area };
  });

  r.post('/api/properties/:id/fields', 'user', async (ctx) => {
    const propId = v.uuid(ctx.params.id, 'propriedade');
    const [p] = await sql`SELECT COALESCE(tenant_org_id, org_id) AS org_id FROM properties WHERE id = ${propId}`;
    if (!p) throw notFound();
    await requireOrg(ctx.user, p.org_id, 'gestor');
    const b = await ctx.body();
    const err = validatePolygon(b.polygon);
    if (err) throw badRequest(err);
    const area = polygonAreaHa(b.polygon);
    const [f] = await sql`INSERT INTO fields (property_id, name, polygon, area_ha, soil_type)
                          VALUES (${propId}, ${v.str(b.name, 'nome', 1, 60)}, ${b.polygon}::jsonb, ${area},
                                  ${v.oneOf(b.soil_type ?? 'argiloso', 'solo', ['argiloso', 'medio', 'arenoso'] as const)}) RETURNING id`;
    await audit(ctx.user!.id, 'criar_talhao', 'fields', f.id, null, { area }, ctx.ip);
    return { id: f.id, area_ha: area };
  });

  // Compra de terras
  r.get('/api/land/listings', 'user', async () => { await ensureLandListings().catch((e) => console.error('[terras]', e)); return sql`
    SELECT l.id, l.title, l.area_ha::float8, l.price_cents::float8, l.soil_type, l.fertility::float8, l.polygon, c.name AS city, c.uf, c.region
      FROM land_listings l JOIN cities c ON c.id = l.city_id WHERE l.available ORDER BY l.price_cents`; });

  r.post('/api/land/:id/buy', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = v.uuid(b.org_id, 'fazenda');
    await requireOrg(ctx.user, orgId, 'gestor');
    const id = v.uuid(ctx.params.id, 'anúncio');
    const result = await sql.begin(async (tx) => {
      const [l] = await tx`SELECT l.*, c.lat::float8, c.lon::float8 FROM land_listings l JOIN cities c ON c.id = l.city_id WHERE l.id = ${id} AND l.available FOR UPDATE`;
      if (!l) throw notFound('Terra indisponível');
      await tx`SELECT onc_transfer(org_wallet(${orgId}), system_account('receita_sistema'), ${l.price_cents}::bigint, 'compra_terra',
               ${`Compra de terra: ${l.title}`}, ${`terra:${id}`}, 'land_listing', ${id}, ${ctx.user!.id})`;
      const xs = (l.polygon as number[][]).map((p) => p[0]);
      const ys = (l.polygon as number[][]).map((p) => p[1]);
      const [prop] = await tx`INSERT INTO properties (org_id, name, city_id, lat, lon, width_m, height_m, purchase_cents)
                              VALUES (${orgId}, ${l.title}, ${l.city_id}, ${l.lat}, ${l.lon}, ${Math.max(...xs) + 200}, ${Math.max(...ys) + 200}, ${l.price_cents})
                              RETURNING id`;
      await tx`INSERT INTO fields (property_id, name, polygon, area_ha, soil_type, fertility)
               VALUES (${prop.id}, 'Talhão 1', ${l.polygon}::jsonb, ${l.area_ha}, ${l.soil_type}, ${l.fertility})`;
      await tx`UPDATE land_listings SET available = false WHERE id = ${id}`;
      return prop;
    });
    await audit(ctx.user!.id, 'comprar_terra', 'properties', result.id, null, { listing: id }, ctx.ip);
    // documentos da terra nova: matrícula (compra), CAR, CCIR e ITR
    await issueMatricula(sql, result.id, 'compra').catch((e) => console.error('[matrícula]', e));
    await ensureBaseDocuments(sql, ctx.user!.id).catch((e) => console.error('[documentos]', e));
    await notify({ orgId, kind: 'terra_comprada', severity: 'sucesso', title: 'Nova propriedade adquirida', link: '/fazenda' });
    return result;
  });
}
