// Processamento contínuo da simulação. Roda em ciclos curtos (padrão 5 s) e usa um
// advisory lock do Postgres: se houver mais de uma instância do servidor, só uma processa.
import { cleanupRadio } from './routes/comms';
import { processLeases } from './routes/agro';
import { processTrips } from './services/trips';
import { processYard } from './services/yard';
import { sql, num, type Db } from './db';
import { Outbox } from './notify';
import { publish } from './realtime';
import { allSettings } from './settings';
import { namedProblems, PROBLEM_BY_CODE } from '../../shared/agro-problems';
import { cropKc, dailyGdd, dayOfYear, et0Hargreaves, expectedYield, soilWaterStep, stageFor, waterStress } from './engine/agro';
import { nextPrice, realToOncIndex } from './engine/economy';
import { wearAfterHours } from './engine/operations';
import { deteriorationRisk, nextQuality } from './engine/silo';
import { dayWeatherFor, fieldConditionsNow, getWeather, isRealMode } from './services/weather';

const LOCK_ID = 7_242_421;
const GROWING_STATES = ['semeado', 'germinando', 'desenvolvimento', 'maduro'];

export interface TickResult { simHours: number; simNow: Date; newDay: boolean; skipped?: boolean }

export async function tick(outbox = new Outbox()): Promise<TickResult> {
  const result = await sql.begin(async (tx) => {
    const [lock] = await tx`SELECT pg_try_advisory_xact_lock(${LOCK_ID}) AS ok`;
    if (!lock.ok) return { simHours: 0, simNow: new Date(), newDay: false, skipped: true };
    const [c] = await tx`SELECT sim_now, time_scale::float8 AS scale, paused, last_real_tick, last_sim_day FROM sim_clock WHERE id = 1 FOR UPDATE`;
    const realMs = Math.max(0, Date.now() - new Date(c.last_real_tick).getTime());
    const simMs = c.paused ? 0 : Math.min(realMs * c.scale, 30 * 86_400_000); // no máximo 30 dias por ciclo
    const simNow = new Date(new Date(c.sim_now).getTime() + simMs);
    const today = simNow.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const newDay = c.last_sim_day == null || String(c.last_sim_day instanceof Date ? c.last_sim_day.toISOString().slice(0, 10) : c.last_sim_day) !== today;
    await tx`UPDATE sim_clock SET sim_now = ${simNow.toISOString()}::timestamptz, last_real_tick = now(), ticks = ticks + 1,
             last_sim_day = ${today}::date WHERE id = 1`;
    return { simHours: simMs / 3_600_000, simNow, newDay, prevSim: new Date(c.sim_now) };
  });
  if (result.skipped || result.simHours <= 0) return result;
  const realMode = await isRealMode();
  await runStep('operações', () => processOperations(result.simHours, result.simNow, realMode, outbox));
  await runStep('lavouras', () => processCrops(result.simHours, result.simNow, realMode, outbox));
  await runStep('indústria', () => processIndustry(result.simHours, outbox));
  await runStep('manutenção', () => processMaintenance(outbox));
  await runStep('arrendamentos', () => processLeases(result.simNow));
  if (result.newDay) {
    await runStep('mercado', () => processMarket(Math.max(1, result.simHours / 24), outbox));
    await runStep('rotinas diárias', () => dailyRoutines(result.simNow, realMode, outbox));
  }
  await outbox.flush();
  publish('public', { type: 'tick', sim_now: result.simNow, sim_hours: result.simHours });
  return result;
}

async function runStep(name: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { console.error(`[worker] falha em ${name}:`, e); }
}

// ---------------------------------------------------------------------------
// Operações agrícolas em andamento
// ---------------------------------------------------------------------------
async function processOperations(hours: number, simNow: Date, realMode: boolean, outbox: Outbox) {
  const ops = await sql`
    SELECT o.*, o.area_total_ha::float8 AS total, o.area_done_ha::float8 AS done, o.rate_ha_h::float8 AS rate, o.fuel_lph::float8 AS lph,
           ot.name AS op_name, ot.max_rain_mm_h::float8 AS max_rain, ot.max_wind_kmh::float8 AS max_wind, ot.effects, ot.to_state,
           f.name AS field_name, f.property_id, COALESCE(p.tenant_org_id, p.org_id) AS org_id, p.lat::float8 AS lat, p.lon::float8 AS lon
      FROM field_operations o JOIN operation_types ot ON ot.code = o.op_code JOIN fields f ON f.id = o.field_id
      JOIN properties p ON p.id = f.property_id
     WHERE o.status IN ('em_andamento','pausada_clima','aguardando_insumo')`;
  const diesel = (await sql`SELECT id FROM products WHERE code = 'diesel_s10'`)[0]?.id;
  for (const o of ops) {
    try {
      await sql.begin(async (tx) => {
        const cond = await fieldConditionsNow(o.lat, o.lon, simNow, realMode);
        const blockedRain = cond.rain_mm_h > o.max_rain;
        const blockedWind = o.max_wind != null && cond.wind_kmh > o.max_wind;
        if (blockedRain || blockedWind) {
          if (o.status !== 'pausada_clima') {
            const reason = blockedRain ? `Chuva (${cond.rain_mm_h.toFixed(1)} mm/h, ${cond.kind})` : `Vento forte (${cond.wind_kmh.toFixed(0)} km/h, ${cond.kind})`;
            await tx`UPDATE field_operations SET status = 'pausada_clima', status_reason = ${reason} WHERE id = ${o.id}`;
            outbox.add({ orgId: o.org_id, kind: 'operacao_pausada', severity: 'alerta', title: `${o.op_name} pausada em ${o.field_name}`, body: reason,
                         dedupeKey: `pausa:${o.id}:${simNow.toISOString().slice(0, 13)}` });
          }
          return;
        }
        let workHours = Math.min(hours, (o.total - o.done) / o.rate);
        // Diesel consumido proporcionalmente
        if (o.lph > 0 && o.fuel_facility_id && diesel) {
          const need = o.lph * workHours;
          const [av] = await tx`SELECT stock_available(${o.fuel_facility_id}, ${diesel})::float8 AS a`;
          if (av.a < need) {
            workHours = av.a / o.lph;
            if (workHours < 0.01) {
              if (o.status !== 'aguardando_insumo') {
                await tx`UPDATE field_operations SET status = 'aguardando_insumo', status_reason = 'Sem diesel no tanque' WHERE id = ${o.id}`;
                await tx`UPDATE machines SET status = 'aguardando_abastecimento' WHERE id = ${o.machine_id}`;
                outbox.add({ orgId: o.org_id, kind: 'sem_diesel', severity: 'critico', title: `Máquina parada sem diesel em ${o.field_name}`,
                             body: 'Compre diesel S10 para o tanque da fazenda.', link: '/insumos', dedupeKey: `sem_diesel:${o.id}` });
              }
              return;
            }
          }
          if (workHours * o.lph > 0.01) {
            await tx`SELECT stock_consume(${o.fuel_facility_id}, ${diesel}, ${Math.round(workHours * o.lph * 1000) / 1000}::numeric, 'consumo_operacao', 'field_operation', ${o.id}, ${`Diesel: ${o.op_name}`})`;
          }
        }
        let area = workHours * o.rate;
        // Colheita: grãos entram no armazém à medida que a área é colhida
        if (o.op_code === 'colheita') {
          const harvested = await harvestStep(tx, o, area, simNow);
          if (harvested.stopped) {
            area = harvested.area;
            if (o.status !== 'aguardando_insumo') {
              await tx`UPDATE field_operations SET status = 'aguardando_insumo', status_reason = 'Armazenagem cheia' WHERE id = ${o.id}`;
              outbox.add({ orgId: o.org_id, kind: 'armazem_cheio', severity: 'critico', title: `Colheita parada: sem espaço de armazenagem`,
                           body: `Talhão ${o.field_name}. Venda ou transporte grãos para liberar espaço.`, dedupeKey: `armazem_cheio:${o.id}` });
            }
            workHours = area / o.rate;
          }
        }
        const done = Math.min(o.total, o.done + area);
        await tx`UPDATE field_operations SET area_done_ha = ${done}, hours_worked = hours_worked + ${workHours},
                 fuel_used_l = fuel_used_l + ${workHours * o.lph},
                 status = CASE WHEN status = 'aguardando_insumo' AND ${area} > 0 THEN 'em_andamento' WHEN status = 'pausada_clima' THEN 'em_andamento' ELSE status END,
                 status_reason = CASE WHEN ${area} > 0 THEN NULL ELSE status_reason END,
                 eta_sim = ${new Date(simNow.getTime() + ((o.total - done) / o.rate) * 3_600_000).toISOString()}::timestamptz
                 WHERE id = ${o.id}`;
        for (const mid of [o.machine_id, o.implement_id].filter(Boolean)) {
          const [m] = await tx`SELECT m.condition_pct::float8 AS c, mm.lifespan_hours::float8 AS l, mm.maintenance_cents_per_hour::float8 AS mc
                                 FROM machines m JOIN machine_models mm ON mm.id = m.model_id WHERE m.id = ${mid}`;
          if (!m) continue;
          await tx`UPDATE machines SET hour_meter = hour_meter + ${workHours}, hours_since_service = hours_since_service + ${workHours},
                   condition_pct = ${wearAfterHours(m.c, workHours, m.l)},
                   status = CASE WHEN status = 'aguardando_abastecimento' THEN 'trabalhando'::machine_status ELSE status END WHERE id = ${mid}`;
        }
        if (done >= o.total - 0.0005) await completeOperation(tx, o, simNow, outbox);
      });
    } catch (e) {
      console.error('[worker] operação', o.id, e);
    }
  }
}

async function harvestStep(tx: Db, o: any, area: number, simNow: Date): Promise<{ stopped: boolean; area: number }> {
  if (area <= 0) return { stopped: false, area: 0 };
  const [pl] = await tx`SELECT pl.id, pl.expected_yield_t_ha::float8 AS y, cr.product_id, cr.harvest_moisture_pct::float8 AS hm, cr.name
                          FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id WHERE pl.field_id = ${o.field_id} AND pl.status = 'ativa'`;
  if (!pl) return { stopped: false, area };
  const s = await allSettings();
  const lossPct = num(s.fazendas?.perda_colheita_pct ?? 2);
  let remaining = Math.round(pl.y * area * 1000 * (1 - lossPct / 100) * 1000) / 1000;
  const total = remaining;
  const stores = await tx`
    SELECT id, (capacity - facility_usage(id) - facility_inbound_pending(id))::float8 AS free FROM facilities
     WHERE org_id = ${o.org_id} AND type IN ('silo','armazem') AND status = 'operando'
       AND (allowed_categories IS NULL OR 'grao' = ANY (allowed_categories))
       AND (current_product_id IS NULL OR current_product_id = ${pl.product_id} OR facility_usage(id) = 0)
     ORDER BY type = 'silo' DESC, 2 DESC`;
  for (const st of stores) {
    if (remaining <= 0) break;
    const q = Math.min(remaining, Math.floor(st.free));
    if (q <= 0) continue;
    await tx`SELECT stock_receive(${st.id}, ${pl.product_id}, ${q}::numeric, 'colheita', 'planting', ${pl.id}, ${pl.hm}::numeric, 2, 'A', ${o.org_id}, ${`Colheita: ${o.field_name}`})`;
    await tx`UPDATE plantings SET harvested_qty = COALESCE(harvested_qty, 0) + ${q} WHERE id = ${pl.id}`;
    remaining -= q;
  }
  if (remaining > 0.5) return { stopped: true, area: area * ((total - remaining) / total) };
  return { stopped: false, area };
}

async function completeOperation(tx: Db, o: any, simNow: Date, outbox: Outbox) {
  const eff = o.effects ?? {};
  const [f] = await tx`SELECT * FROM fields WHERE id = ${o.field_id} FOR UPDATE`;
  const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
  const upd: Record<string, number> = {};
  for (const k of ['compaction', 'weeds', 'pests', 'diseases', 'soil_moisture_pct']) if (eff[k] != null) upd[k] = clamp(num(f[k]) + num(eff[k]));
  if (eff.organic_matter_pct != null) upd.organic_matter_pct = clamp(num(f.organic_matter_pct) + num(eff.organic_matter_pct), 0.3, 10);
  const inputs: any[] = o.inputs ?? [];
  const doseOf = (code?: string) => num(inputs.find((i) => !code || i.code === code)?.dose);
  if (eff.ph_por_t) upd.ph = Math.min(7, num(f.ph) + (doseOf() / 1000) * num(eff.ph_por_t));
  if (eff.fertility_por_100kg) upd.fertility = clamp(num(f.fertility) + (doseOf() / 100) * num(eff.fertility_por_100kg));
  if (eff.n_por_100kg_produto) upd.n_kg_ha = num(f.n_kg_ha) + (doseOf() / 100) * num(eff.n_por_100kg_produto);
  const u = (k: string) => (upd[k] == null ? null : upd[k]);
  await tx`UPDATE fields SET compaction = COALESCE(${u('compaction')}, compaction), weeds = COALESCE(${u('weeds')}, weeds),
           pests = COALESCE(${u('pests')}, pests), diseases = COALESCE(${u('diseases')}, diseases),
           soil_moisture_pct = COALESCE(${u('soil_moisture_pct')}, soil_moisture_pct), organic_matter_pct = COALESCE(${u('organic_matter_pct')}, organic_matter_pct),
           ph = COALESCE(${u('ph')}, ph), fertility = COALESCE(${u('fertility')}, fertility), n_kg_ha = COALESCE(${u('n_kg_ha')}, n_kg_ha)
           WHERE id = ${f.id}`;
  if (eff.analise) await tx`UPDATE fields SET last_soil_analysis = ${simNow.toISOString()}::timestamptz WHERE id = ${f.id}`;
  if (o.op_code === 'adubacao_cobertura') await tx`UPDATE plantings SET nutrient_factor = LEAST(1.1, nutrient_factor + 0.1) WHERE field_id = ${f.id} AND status = 'ativa'`;

  if (o.op_code === 'semeadura' || o.op_code === 'plantio_direto') {
    const [crop] = await tx`SELECT c.*, c.planting_windows FROM crops c WHERE c.id = ${o.crop_id}`;
    const [city] = await tx`SELECT c.uf FROM properties p JOIN cities c ON c.id = p.city_id WHERE p.id = ${o.property_id}`;
    const { inPlantingWindow } = await import('./engine/agro');
    const win = inPlantingWindow(crop.planting_windows, city.uf, new Date(o.started_sim));
    const seedFactor = num((await tx`SELECT attributes->>'fator_produtividade' AS f FROM products WHERE id = ${inputs[0]?.product_id ?? null}`)[0]?.f ?? 1) || 1;
    const nutrient = Math.min(1.05, 0.75 + num(f.fertility) / 300 + Math.min(0.1, num(f.n_kg_ha) / 600));
    await tx`INSERT INTO plantings (field_id, crop_id, cultivar, sown_sim, in_window, seed_factor, nutrient_factor, expected_yield_t_ha)
             VALUES (${f.id}, ${crop.id}, ${inputs[0]?.name ?? null}, ${simNow.toISOString()}::timestamptz, ${win.ok}, ${seedFactor}, ${nutrient}, ${num(crop.yield_ref_t_ha)})`;
  }
  let newState = o.to_state;
  if (o.op_code === 'colheita') {
    const [pl] = await tx`SELECT pl.*, cr.season, cr.name AS crop_name, cr.code AS crop_code, cr.product_id FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id
                          WHERE pl.field_id = ${f.id} AND pl.status = 'ativa'`;
    if (pl) {
      const entry = { cultura: pl.crop_name, colhido_kg: num(pl.harvested_qty), area_ha: num(f.area_ha), produtividade_t_ha: num(pl.harvested_qty) / 1000 / num(f.area_ha),
                      semeado: pl.sown_sim, colhido: simNow.toISOString() };
      await tx`UPDATE fields SET crop_history = crop_history || ${[entry]}::jsonb WHERE id = ${f.id}`;
      if (pl.season === 'perene') {
        await tx`UPDATE plantings SET gdd = 0, progress_pct = 0, days_elapsed = 0, water_stress_acc = 0, stage = 'vegetativo' WHERE id = ${pl.id}`;
        newState = 'desenvolvimento';
      } else {
        await tx`UPDATE plantings SET status = 'colhida', harvested_sim = ${simNow.toISOString()}::timestamptz WHERE id = ${pl.id}`;
      }
      outbox.add({ orgId: o.org_id, kind: 'colheita_concluida', severity: 'sucesso',
        title: `Colheita concluída: ${(num(pl.harvested_qty) / 1000).toFixed(1)} t de ${pl.crop_name}`,
        body: `${o.field_name} · ${(entry.produtividade_t_ha).toFixed(2)} t/ha`, link: '/silos', discord: 'producao' });
    }
  }
  if (newState) await tx`UPDATE fields SET state = ${newState}::field_state WHERE id = ${f.id}`;
  const [mc] = await tx`
    SELECT COALESCE(SUM(mm.maintenance_cents_per_hour), 0)::float8 AS c FROM machines m JOIN machine_models mm ON mm.id = m.model_id
     WHERE m.id IN (${o.machine_id}, ${o.implement_id})`;
  const [hw] = await tx`SELECT hours_worked::float8 AS h FROM field_operations WHERE id = ${o.id}`;
  const maint = Math.round(mc.c * hw.h);
  if (maint > 0) {
    await tx`SELECT onc_transfer(org_wallet(${o.org_id}), system_account('receita_sistema'), ${maint}::bigint, 'custo_maquinas',
             ${`Custo de manutenção por hora: ${o.op_name} em ${o.field_name}`}, ${`op:${o.id}:manutencao_horaria`}, 'field_operation', ${o.id}, NULL)`
      .catch(() => {});
  }
  await tx`UPDATE field_operations SET status = 'concluida', finished_sim = ${simNow.toISOString()}::timestamptz, cost_cents = cost_cents + ${maint}, status_reason = NULL WHERE id = ${o.id}`;
  await tx`UPDATE machines SET status = 'disponivel' WHERE id IN (${o.machine_id}, ${o.implement_id})`;
  outbox.add({ orgId: o.org_id, kind: 'operacao_concluida', severity: 'sucesso', title: `${o.op_name} concluída em ${o.field_name}`, link: '/fazenda' });
  publish(`org:${o.org_id}`, { type: 'farm_updated', field_id: o.field_id });
}

// ---------------------------------------------------------------------------
// Crescimento das lavouras (graus-dia, balanço hídrico, pragas e produtividade)
// ---------------------------------------------------------------------------
async function processCrops(hours: number, simNow: Date, realMode: boolean, outbox: Outbox) {
  const days = hours / 24;
  const rows = await sql`
    SELECT pl.id, pl.field_id, pl.gdd::float8, pl.water_stress_acc::float8 AS wsa, pl.days_elapsed::float8 AS de, pl.progress_pct::float8 AS prog,
           pl.nutrient_factor::float8 AS nf, pl.seed_factor::float8 AS sf, pl.in_window, pl.stage,
           cr.name AS crop, cr.t_base_c::float8 AS tb, cr.t_opt_c::float8 AS topt, cr.t_max_c::float8 AS tmax, cr.gdd_maturity::float8 AS gddm,
           cr.drought_tolerance::float8 AS dt, cr.yield_ref_t_ha::float8 AS yref, cr.season,
           f.name AS field_name, f.state, f.soil_type, f.soil_moisture_pct::float8 AS sm, f.fertility::float8 AS fert, f.ph::float8 AS ph,
           f.compaction::float8 AS comp, f.weeds::float8 AS weeds, f.pests::float8 AS pests, f.diseases::float8 AS dis, f.problems AS prev_problems, cr.code AS crop_code,
           COALESCE(p.tenant_org_id, p.org_id) AS org_id, p.lat::float8 AS lat, p.lon::float8 AS lon
      FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id JOIN fields f ON f.id = pl.field_id JOIN properties p ON p.id = f.property_id
     WHERE pl.status = 'ativa'`;
  for (const r of rows) {
    let { gdd, wsa, de, sm, weeds, pests, dis } = r;
    let remaining = days;
    let cursor = new Date(simNow.getTime() - hours * 3_600_000);
    let lastW: any = null;
    while (remaining > 1e-6) {
      const frac = Math.min(1, remaining);
      const w = await dayWeatherFor(r.lat, r.lon, cursor, realMode);
      lastW = w;
      const progress = Math.min(1, gdd / r.gddm);
      gdd += dailyGdd(w.tmin, w.tmax, r.tb, r.topt, r.tmax) * frac;
      const et = et0Hargreaves(w.tmin, w.tmax, r.lat, dayOfYear(cursor)) * cropKc(progress);
      sm = soilWaterStep(sm, w.rain_mm * frac, et * frac, r.soil_type);
      wsa += waterStress(sm, r.dt) * frac;
      if (w.tmin < 2 && progress > 0.1 && progress < 0.95) wsa += 0.5 * frac; // geada
      weeds = Math.min(100, weeds + 0.35 * frac);
      pests = Math.min(100, pests + (w.tmax > 28 ? 0.25 : 0.1) * frac);
      dis = Math.min(100, dis + (w.rain_mm > 10 ? 0.35 : 0.08) * frac);
      de += frac;
      remaining -= frac;
      cursor = new Date(cursor.getTime() + frac * 86_400_000);
    }
    const progressPct = Math.min(100, (gdd / r.gddm) * 100);
    const st = stageFor(progressPct, r.season === 'perene');
    const y = expectedYield(r.yref, { fertility: r.fert, ph: r.ph, compaction: r.comp, weeds, pests, diseases: dis,
      avgWaterStress: de > 0 ? wsa / de : 0, nutrientFactor: r.nf, seedFactor: r.sf, inWindow: r.in_window, droughtTolerance: r.dt });
    await sql`UPDATE plantings SET gdd = ${gdd}, water_stress_acc = ${wsa}, days_elapsed = ${de}, progress_pct = ${progressPct}, stage = ${st.stage},
              expected_yield_t_ha = ${y.tHa}, yield_factors = ${y.fatores}::jsonb, last_weather = ${lastW ?? {}}::jsonb WHERE id = ${r.id}`;
    const newFieldState = GROWING_STATES.includes(r.state) ? st.fieldState : r.state;
    // pragas, doenças e daninhas com nome (repartindo os níveis do talhão conforme a cultura e o clima)
    const problems = namedProblems(r.field_id, r.crop_code, { weeds, pests, diseases: dis }, { rain_mm: lastW?.rain_mm ?? 0, tmax: lastW?.tmax ?? 28, tmin: lastW?.tmin ?? 18 }, progressPct / 100);
    await sql`UPDATE fields SET soil_moisture_pct = ${sm}, weeds = ${weeds}, pests = ${pests}, diseases = ${dis}, state = ${newFieldState}::field_state,
              problems = ${problems}::jsonb WHERE id = ${r.field_id}`;
    alertProblems(outbox, r.org_id, r.field_id, r.field_name, r.prev_problems ?? [], problems, de);
    if (progressPct >= 100 && r.prog < 100) {
      outbox.add({ orgId: r.org_id, kind: 'pronta_colheita', severity: 'sucesso', title: `Sua plantação de ${r.crop} está pronta para colheita`,
                   body: `${r.field_name} · produtividade prevista ${y.tHa} t/ha (estimativa)`, link: '/fazenda', dedupeKey: `pronta:${r.id}:${simNow.getUTCFullYear()}` });
    }
    // (alertas de pragas/doenças agora saem com o nome do problema — ver alertProblems)
  }
  // Talhões sem cultura: só o balanço hídrico (evaporação do solo descoberto)
  const fallow = await sql`
    SELECT f.id, f.soil_type, f.soil_moisture_pct::float8 AS sm, f.weeds::float8 AS weeds, p.lat::float8 AS lat, p.lon::float8 AS lon FROM fields f JOIN properties p ON p.id = f.property_id
     WHERE NOT EXISTS (SELECT 1 FROM plantings pl WHERE pl.field_id = f.id AND pl.status = 'ativa')`;
  for (const f of fallow) {
    const w = await dayWeatherFor(f.lat, f.lon, simNow, realMode);
    const et = et0Hargreaves(w.tmin, w.tmax, f.lat, dayOfYear(simNow)) * 0.3;
    const sm = soilWaterStep(f.sm, w.rain_mm * Math.min(1, days), et * Math.min(1, days), f.soil_type);
    const problems = namedProblems(f.id, null, { weeds: f.weeds, pests: 0, diseases: 0 }, w);
    await sql`UPDATE fields SET soil_moisture_pct = ${sm}, problems = ${problems}::jsonb WHERE id = ${f.id}`;
  }
}

/** Alerta quando uma praga/doença/daninha com nome passa de 50 (nível de dano) no talhão. */
function alertProblems(outbox: Outbox, orgId: string, fieldId: string, fieldName: string, prev: { code: string; nivel: number }[], now: { code: string; nivel: number }[], day: number) {
  const before = new Map(prev.map((p) => [p.code, p.nivel]));
  for (const p of now) {
    if (p.nivel < 50 || (before.get(p.code) ?? 0) >= 50) continue;
    const info = PROBLEM_BY_CODE[p.code];
    if (!info) continue;
    outbox.add({ orgId, kind: 'praga_doenca', severity: 'alerta', title: `${info.name} em ${fieldName} (nível ${p.nivel})`,
      body: `${info.damage} Manejo: ${info.control.note}`, link: '/fazenda/monitoramento', dedupeKey: `prob:${fieldId}:${p.code}:${Math.floor(day / 10)}` });
  }
}

// ---------------------------------------------------------------------------
// Indústria: bateladas consomem matéria-prima e geram produto final
// ---------------------------------------------------------------------------
async function processIndustry(hours: number, outbox: Outbox) {
  const orders = await sql`
    SELECT po.*, po.batch_progress_h::float8 AS bp, r.name AS recipe, r.inputs, r.byproducts, r.output_product_id, r.output_qty::float8 AS oq,
           r.batch_hours::float8 AS bh, r.cost_cents::float8 AS cost, r.loss_pct::float8 AS loss, f.org_id, p.name AS output
      FROM production_orders po JOIN recipes r ON r.id = po.recipe_id JOIN facilities f ON f.id = po.input_facility_id
      JOIN products p ON p.id = r.output_product_id
     WHERE po.status IN ('em_producao','parada_falta_materia_prima','parada_capacidade')`;
  for (const po of orders) {
    let left = hours;
    let progress = po.bp;
    let done = po.batches_done;
    let taken = po.batch_inputs_taken;
    let status = 'em_producao';
    let reason: string | null = null;
    try {
      await sql.begin(async (tx) => {
        while (left > 1e-6 && done < po.batches_total) {
          if (!taken) {
            const missing: { product_id: string; need: number; have: number }[] = [];
            for (const i of po.inputs) {
              const [a] = await tx`SELECT stock_available(${po.input_facility_id}, ${i.product_id})::float8 AS a`;
              if (a.a < num(i.qty)) missing.push({ product_id: i.product_id, need: num(i.qty) * (po.batches_total - done), have: a.a });
            }
            if (missing.length) {
              status = 'parada_falta_materia_prima';
              reason = 'Falta de matéria-prima';
              for (const m of missing) {
                await tx`INSERT INTO supply_requests (org_id, facility_id, product_id, qty_needed, reason, ref_type, ref_id)
                         VALUES (${po.org_id}, ${po.input_facility_id}, ${m.product_id}, ${Math.max(1, m.need - m.have)}, ${`Ordem ${po.code}: ${po.recipe}`}, 'production_order', ${po.id})
                         ON CONFLICT (facility_id, product_id) WHERE status = 'aberta' DO UPDATE SET qty_needed = EXCLUDED.qty_needed`;
              }
              if (po.status !== 'parada_falta_materia_prima') {
                outbox.add({ orgId: po.org_id, kind: 'falta_materia_prima', severity: 'critico', title: `A fábrica está sem matéria-prima (${po.recipe})`,
                             body: 'Uma solicitação de abastecimento foi gerada.', link: '/industria', discord: 'producao', dedupeKey: `falta_mp:${po.id}:${done}` });
              }
              break;
            }
            for (const i of po.inputs) {
              await tx`SELECT stock_consume(${po.input_facility_id}, ${i.product_id}, ${num(i.qty)}::numeric, 'consumo_industrial', 'production_order', ${po.id}, ${`Batelada ${done + 1} — ${po.code}`})`;
            }
            if (po.cost > 0) {
              await tx`SELECT onc_transfer(org_wallet(${po.org_id}), system_account('receita_sistema'), ${po.cost}::bigint, 'custo_industrial',
                       ${`Energia e processamento: ${po.recipe} (batelada ${done + 1})`}, ${`producao:${po.id}:${done + 1}`}, 'production_order', ${po.id}, NULL)`;
            }
            taken = true;
            await tx`UPDATE supply_requests SET status = 'atendida' WHERE ref_id = ${po.id} AND status = 'aberta'`;
          }
          const step = Math.min(left, po.bh - progress);
          progress += step;
          left -= step;
          if (progress >= po.bh - 1e-6) {
            const out = Math.round(po.oq * (1 - po.loss / 100) * 1000) / 1000;
            try {
              await tx.savepoint(async (sp) => {
                await sp`SELECT stock_receive(${po.output_facility_id}, ${po.output_product_id}, ${out}::numeric, 'producao_industrial', 'production_order', ${po.id},
                         NULL, NULL, 'A', ${po.org_id}, ${`Batelada ${done + 1} — ${po.code}`})`;
                for (const bp of po.byproducts ?? []) {
                  await sp`SELECT stock_receive(${po.output_facility_id}, ${bp.product_id}, ${num(bp.qty)}::numeric, 'subproduto_industrial', 'production_order', ${po.id})`;
                }
              });
            } catch (e) {
              status = 'parada_capacidade';
              reason = String((e as Error).message).replace(/^[A-Z_]+: /, '');
              outbox.add({ orgId: po.org_id, kind: 'fabrica_lotada', severity: 'critico', title: `Produção parada: estoque de saída cheio (${po.recipe})`,
                           body: reason, link: '/industria', dedupeKey: `fab_lotada:${po.id}:${done}` });
              progress = po.bh;
              break;
            }
            done++;
            progress = 0;
            taken = false;
            await tx`UPDATE production_orders SET produced_qty = produced_qty + ${out}, cost_cents = cost_cents + ${po.cost} WHERE id = ${po.id}`;
          }
        }
        const finished = done >= po.batches_total;
        await tx`UPDATE production_orders SET batches_done = ${done}, batch_progress_h = ${progress}, batch_inputs_taken = ${taken},
                 status = ${finished ? 'concluida' : status}, status_reason = ${finished ? null : reason},
                 finished_sim = CASE WHEN ${finished} THEN sim_now() ELSE NULL END WHERE id = ${po.id}`;
        if (finished) outbox.add({ orgId: po.org_id, kind: 'producao_concluida', severity: 'sucesso', title: `Produção concluída: ${po.recipe}`,
                                   body: `${po.batches_total} bateladas de ${po.output}`, link: '/industria', discord: 'producao' });
      });
    } catch (e) {
      console.error('[worker] produção', po.id, e);
    }
  }
}

async function processMaintenance(outbox: Outbox) {
  const done = await sql`
    SELECT DISTINCT ON (mm.machine_id) mm.machine_id, mm.kind, mm.condition_after::float8 FROM machine_maintenance mm
      JOIN machines m ON m.id = mm.machine_id
     WHERE m.status = 'em_manutencao' AND mm.done_sim <= sim_now() ORDER BY mm.machine_id, mm.id DESC`;
  for (const d of done) {
    const [m] = await sql`UPDATE machines SET status = 'disponivel', condition_pct = GREATEST(condition_pct, ${d.condition_after}),
                            hours_since_service = CASE WHEN ${d.kind} IN ('troca_oleo','preventiva') THEN 0 ELSE hours_since_service END
                           WHERE id = ${d.machine_id} AND status = 'em_manutencao' RETURNING org_id`;
    if (m) outbox.add({ orgId: m.org_id, kind: 'manutencao_concluida', severity: 'sucesso', title: 'Manutenção concluída', link: '/garagem' });
  }
  // Aluguéis vencidos
  await sql`DELETE FROM machines WHERE ownership = 'alugada' AND rented_until_sim < sim_now() AND status = 'disponivel'`;
}

// ---------------------------------------------------------------------------
// Mercado: oferta × demanda com limites de variação
// ---------------------------------------------------------------------------
export async function processMarket(days: number, outbox: Outbox) {
  const s = await allSettings();
  const e = s.economia ?? {};
  const rows = await sql`
    SELECT p.id, p.code, p.name, p.unit, p.current_price::float8 AS cur, p.ref_price::float8 AS ref, p.price_floor_pct::float8 AS floor,
           p.price_ceiling_pct::float8 AS ceil,
           (SELECT COALESCE(SUM(l.quantity - l.reserved), 0) FROM stock_lots l JOIN facilities f ON f.id = l.facility_id
             WHERE l.product_id = p.id AND NOT f.infinite_sink)::float8 AS supply,
           ((SELECT COALESCE(SUM(o.total_qty - o.delivered_qty - o.cancelled_qty), 0) FROM freight_orders o WHERE o.product_id = p.id AND o.status IN ('aberto','em_andamento'))
            + (SELECT COALESCE(SUM(qty_needed), 0) FROM supply_requests WHERE product_id = p.id AND status = 'aberta'))::float8 AS demand,
           (SELECT jsonb_build_object('value', q.value, 'unit', q.unit) FROM market_quotes q WHERE q.product_id = p.id AND q.kind <> 'simulado'
             AND q.reference_date > (sim_now() - interval '30 days')::date ORDER BY q.reference_date DESC LIMIT 1) AS real_quote
      FROM products p WHERE p.active AND p.category NOT IN ('maquina')`;
  for (const p of rows) {
    if (p.supply === 0 && p.demand === 0 && !p.real_quote) continue;
    const realRef = p.real_quote ? realToOncIndex(num(p.real_quote.value), p.real_quote.unit, num(e.fator_indice_onc_por_real ?? 1)) : null;
    const res = nextPrice({ current: p.cur, ref: p.ref, floorPct: p.floor, ceilingPct: p.ceil, supply: p.supply, demand: p.demand,
      sensitivity: num(e.sensibilidade_oferta_demanda ?? 0.5), maxDailyPct: num(e.variacao_diaria_max_pct ?? 3), days, realRef, realWeight: num(e.peso_mercado_real ?? 0.3) });
    if (Math.abs(res.price - p.cur) < 0.00005) continue;
    await sql`UPDATE products SET current_price = ${res.price} WHERE id = ${p.id}`;
    await sql`INSERT INTO product_price_history (product_id, price, source, supply, demand) VALUES (${p.id}, ${res.price}, 'dinamico', ${p.supply}, ${p.demand})`;
    if (Math.abs(res.pctChange) >= 2 && ['soja', 'milho', 'trigo', 'diesel_s10'].includes(p.code)) {
      const holders = await sql`SELECT DISTINCT f.org_id FROM stock_lots l JOIN facilities f ON f.id = l.facility_id WHERE l.product_id = ${p.id} AND l.quantity > 0 AND NOT f.infinite_sink`;
      for (const h of holders) outbox.add({ orgId: h.org_id, kind: 'preco', severity: 'info',
        title: `O preço ${p.code === 'diesel_s10' ? 'do diesel' : `da ${p.name.toLowerCase()}`} ${res.pctChange > 0 ? 'subiu' : 'caiu'} ${Math.abs(res.pctChange).toFixed(1)}%`,
        body: `Agora ${res.price.toFixed(4)} ONC/${p.unit} (economia virtual)`, link: '/mercado', dedupeKey: `preco:${p.id}:${new Date().toISOString().slice(0, 10)}` });
    }
  }
}

// ---------------------------------------------------------------------------
// Rotinas diárias: juros, armazenagem, prazos, alertas e agentes automatizados
// ---------------------------------------------------------------------------
async function dailyRoutines(simNow: Date, realMode: boolean, outbox: Outbox) {
  const s = await allSettings();
  const day = simNow.toISOString().slice(0, 10);
  await sql`SELECT loans_accrue_interest()`;

  // Silos: aeração esfria; sem aeração a temperatura sobe com grão úmido; qualidade pode cair
  const facs = await sql`SELECT f.id, f.org_id, f.name, f.aeration_on, f.temperature_c::float8 AS t, f.capacity::float8 AS cap, facility_usage(f.id)::float8 AS used
                           FROM facilities f WHERE f.type IN ('silo','armazem') AND NOT f.infinite_sink`;
  for (const f of facs) {
    const [m] = await sql`SELECT COALESCE(MAX(l.moisture_pct - COALESCE(p.moisture_std_pct, l.moisture_pct)), 0)::float8 AS excess
                            FROM stock_lots l JOIN products p ON p.id = l.product_id WHERE l.facility_id = ${f.id} AND l.quantity > 0`;
    const target = f.aeration_on ? 18 : 24 + Math.min(10, m.excess * 1.5);
    const t = Math.round((f.t + (target - f.t) * 0.3) * 10) / 10;
    await sql`UPDATE facilities SET temperature_c = ${t} WHERE id = ${f.id}`;
    const lots = await sql`SELECT l.id, l.quality, l.moisture_pct::float8 AS mo, COALESCE(p.moisture_std_pct, 99)::float8 AS std FROM stock_lots l
                            JOIN products p ON p.id = l.product_id WHERE l.facility_id = ${f.id} AND l.quantity > 0 AND p.category = 'grao'`;
    for (const l of lots) {
      const q = nextQuality(l.quality, deteriorationRisk(l.mo, l.std, t), Math.random());
      if (q !== l.quality) {
        await sql`UPDATE stock_lots SET quality = ${q}, temperature_c = ${t} WHERE id = ${l.id}`;
        outbox.add({ orgId: f.org_id, kind: 'deterioracao', severity: 'critico', title: `Grãos perdendo qualidade em ${f.name}`,
                     body: `Lote rebaixado para ${q}. Seque o lote e ligue a aeração.`, link: '/silos', dedupeKey: `deter:${l.id}:${q}` });
      }
    }
    const pct = f.cap > 0 ? (f.used / f.cap) * 100 : 0;
    if (pct >= 90) outbox.add({ orgId: f.org_id, kind: 'silo_cheio', severity: 'alerta', title: `${f.name} atingiu ${pct.toFixed(0)}% da capacidade`,
                                link: '/silos', dedupeKey: `silo90:${f.id}:${day}` });
  }

  // Compradores automatizados (portos/tradings) escoam o que recebem
  const sinks = await sql`SELECT l.id, l.facility_id, l.product_id, l.quantity::float8 AS q FROM stock_lots l JOIN facilities f ON f.id = l.facility_id
                           WHERE f.infinite_sink AND l.quantity > 0`;
  for (const l of sinks) await sql`SELECT stock_consume(${l.facility_id}, ${l.product_id}, ${l.q}::numeric, 'expedicao_automatizada', NULL, NULL, 'Escoamento do comprador automatizado')`.catch(() => {});

  // Prazos de fretes
  const expired = await sql`
    SELECT o.id, o.code, o.contractor_org_id FROM freight_orders o
     WHERE o.status IN ('aberto','em_andamento') AND o.deadline_sim < sim_now()
       AND NOT EXISTS (SELECT 1 FROM freight_loads l WHERE l.order_id = o.id AND l.status NOT IN ('entregue','cancelado'))`;
  for (const o of expired) {
    await sql`SELECT freight_cancel_order(${o.id}, 'Prazo expirado', NULL, 'expirado')`.catch((e) => console.error('[worker] expirar', e));
    outbox.add({ orgId: o.contractor_org_id, kind: 'frete_expirado', severity: 'alerta', title: `Frete ${o.code} expirou`, body: 'Saldo não utilizado devolvido.', link: `/fretes/${o.id}` });
  }
  const late = await sql`
    SELECT l.id, l.code, l.driver_user_id FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
     WHERE l.status NOT IN ('entregue','cancelado') AND o.deadline_sim < sim_now()`;
  for (const l of late) outbox.add({ userId: l.driver_user_id, kind: 'atraso', severity: 'alerta', title: `Carga ${l.code} está atrasada`,
                                     body: 'A entrega após o prazo sofre multa por atraso.', dedupeKey: `atraso:${l.id}` });
  const soon = await sql`
    SELECT o.id, o.code, o.contractor_org_id FROM freight_orders o
     WHERE o.status IN ('aberto','em_andamento') AND o.deadline_sim BETWEEN sim_now() AND sim_now() + interval '2 days'`;
  for (const o of soon) outbox.add({ orgId: o.contractor_org_id, kind: 'prazo_proximo', severity: 'alerta', title: `Frete ${o.code} vence em menos de 2 dias`,
                                     link: `/fretes/${o.id}`, dedupeKey: `prazo:${o.id}` });

  // Estoque baixo de insumos e manutenção de máquinas
  const lowKg = num(s.fazendas?.estoque_baixo_kg ?? 2000);
  const lowL = num(s.fazendas?.estoque_baixo_l ?? 100);
  const low = await sql`
    SELECT f.org_id, p.name, p.unit, SUM(l.quantity - l.reserved)::float8 AS a FROM stock_lots l JOIN facilities f ON f.id = l.facility_id
      JOIN products p ON p.id = l.product_id JOIN organizations o ON o.id = f.org_id
     WHERE o.type = 'fazenda' AND p.category IN ('fertilizante','semente','defensivo','combustivel','corretivo')
     GROUP BY f.org_id, p.name, p.unit HAVING SUM(l.quantity - l.reserved) < CASE WHEN p.unit = 'L' THEN ${lowL} ELSE ${lowKg} END`;
  for (const x of low) outbox.add({ orgId: x.org_id, kind: 'estoque_baixo', severity: 'alerta', title: `Seu estoque de ${x.name.toLowerCase()} está acabando`,
                                    body: `Restam ${x.a.toLocaleString('pt-BR')} ${x.unit}`, link: '/insumos', dedupeKey: `baixo:${x.org_id}:${x.name}:${day}` });
  const service = num(s.fazendas?.horas_revisao ?? 250);
  const machines = await sql`SELECT m.id, m.org_id, mm.model, m.hours_since_service::float8 AS h, m.condition_pct::float8 AS c FROM machines m
                              JOIN machine_models mm ON mm.id = m.model_id WHERE m.hours_since_service > ${service} OR m.condition_pct < 40`;
  for (const m of machines) outbox.add({ orgId: m.org_id, kind: 'manutencao', severity: 'alerta', title: `${m.model} precisa de manutenção`,
    body: m.c < 40 ? `Conservação em ${m.c.toFixed(0)}%` : `${m.h.toFixed(0)} h desde a última revisão`, link: '/garagem', dedupeKey: `manut:${m.id}:${Math.floor(m.h / service)}:${m.c < 40}` });

  // Alertas de chuva intensa para as fazendas
  const props = await sql`SELECT p.id, p.org_id, p.name, p.lat::float8, p.lon::float8 FROM properties p`;
  for (const p of props) {
    const w = realMode ? await getWeather(p.lat, p.lon) : null;
    const tomorrow = new Date(simNow.getTime() + 86_400_000);
    const d = w ? w.daily.find((x) => x.date === tomorrow.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })) : await dayWeatherFor(p.lat, p.lon, tomorrow, false);
    if (d && (d as any).rain_mm >= 40) outbox.add({ orgId: p.org_id, kind: 'chuva_intensa', severity: 'alerta', title: `Previsão de chuva intensa em ${p.name}`,
      body: `${(d as any).rain_mm.toFixed(0)} mm para amanhã (${w ? 'previsão Open-Meteo' : 'clima simulado'})`, dedupeKey: `chuva:${p.id}:${day}` });
  }

  // Agentes automatizados: mantêm fretes disponíveis quando há poucos jogadores
  if (s.economia?.npc?.gerar_fretes) await npcFreights(s, outbox);
}

/** Publica até `times` fretes dos agentes logo após criar o mundo base (o ciclo diário cuida do resto). */
export async function primeNpcFreights(times = 4): Promise<number> {
  const s = await allSettings();
  if (!s.economia?.npc?.gerar_fretes) return 0;
  // Metade dos fretes iniciais cabe no caminhão cedido no cadastro, para o motorista novo ter trabalho na hora.
  const starter = String(s.cadastro?.caminhao_inicial?.carreta ?? 'graneleira');
  const outbox = new Outbox();
  let n = 0;
  for (let i = 0; i < times; i++) if (await npcFreights(s, outbox, { priming: true, trailer: i < Math.ceil(times / 2) ? starter : null })) n++;
  await outbox.flush();
  return n;
}

async function npcFreights(s: any, outbox: Outbox, opts: { priming?: boolean; trailer?: string | null } = {}): Promise<boolean> {
  const [open] = await sql`SELECT COALESCE(SUM((o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty) * p.density_kg_per_unit), 0)::float8 / 1000 AS t,
                                  COUNT(*)::int AS n FROM freight_orders o JOIN products p ON p.id = o.product_id WHERE o.status = 'aberto'`;
  // Na primeira carga do mundo base ignora o mínimo de toneladas (queremos variedade), mas respeita o máximo de ordens.
  if ((!opts.priming && open.t >= num(s.economia.npc.toneladas_abertas_minimas ?? 300)) || open.n >= num(s.economia.npc.max_ordens_abertas ?? 6)) return false;
  const sources = await sql`SELECT f.id, o.id AS org_id, o.settings FROM facilities f JOIN organizations o ON o.id = f.org_id
                             WHERE f.infinite_source AND o.is_npc AND o.status = 'ativa' AND jsonb_array_length(COALESCE(o.settings->'produtos', '[]'::jsonb)) > 0`;
  const sinks = await sql`SELECT f.id, o.id AS org_id, o.settings FROM facilities f JOIN organizations o ON o.id = f.org_id WHERE f.infinite_sink AND o.is_npc AND o.status = 'ativa'`;
  // Só pares coerentes: um agente que expede o produto e outro que COMPRA esse produto (soja → trading/porto, diesel → postos...)
  let pairs: { src: any; code: string; buyers: any[] }[] = [];
  for (const src of sources) for (const code of (src.settings?.produtos ?? []) as string[]) {
    const buyers = sinks.filter((k: any) => k.org_id !== src.org_id && (k.settings?.compra ?? []).includes(code));
    if (buyers.length) pairs.push({ src, code, buyers });
  }
  if (opts.trailer) {
    const fits = new Set((await sql`SELECT code FROM products WHERE trailer_compatible(trailer_type, ${opts.trailer}::trailer_type)`).map((r: any) => r.code));
    pairs = pairs.filter((x) => fits.has(x.code));
  }
  if (!pairs.length) return false;
  // Sorteia primeiro o fornecedor (grãos, fertilizantes, sementes e diesel com a mesma chance), depois o produto
  const srcIds = [...new Set(pairs.map((x) => x.src.id))];
  const srcId = srcIds[Math.floor(Math.random() * srcIds.length)];
  const mine = pairs.filter((x) => x.src.id === srcId);
  const pick = mine[Math.floor(Math.random() * mine.length)];
  const { src, code } = pick;
  const dst = pick.buyers[Math.floor(Math.random() * pick.buyers.length)];
  const [p] = await sql`SELECT id, name, unit, COALESCE(density_kg_per_unit, 1)::float8 AS d FROM products WHERE code = ${code}`;
  if (!p) return false;
  const { quoteRoute } = await import('./services/common');
  // 3 a 10 carretas de ~37 t, convertidas para a unidade do produto (kg, L, sacas...)
  const kg = (Math.floor(Math.random() * 8) + 3) * 37_000;
  const qty = Math.max(1, Math.round(kg / (p.d > 0 ? p.d : 1)));
  const q = await quoteRoute(src.id, dst.id, p.id, qty);
  const [bal] = await sql`SELECT balance_cents::float8 AS b FROM accounts WHERE id = org_wallet(${dst.org_id})`;
  if (bal.b < q.total_cents) {
    await sql`SELECT onc_transfer(system_account('emissao'), org_wallet(${dst.org_id}), ${q.total_cents * 5}::bigint, 'emissao_npc',
              'Recomposição de caixa do agente automatizado', ${`npc:${dst.org_id}:${Date.now()}`}, 'organization', ${dst.org_id}, NULL)`;
  }
  const [sim] = await sql`SELECT sim_now FROM sim_clock`;
  const deadline = new Date(new Date(sim.sim_now).getTime() + 10 * 86_400_000);
  const [o] = await sql`SELECT freight_create_order(${dst.org_id}, ${src.id}, ${dst.id}, ${p.id}, ${qty}::numeric, ${q.price_per_t_cents}::bigint, ${q.distance_km}::numeric,
                         ${{ ...q.quote, gerado_por: 'agente automatizado' }}::jsonb, ${deadline.toISOString()}::timestamptz, ${Math.random() < 0.2 ? 'urgente' : 'normal'},
                         NULL, NULL, NULL, NULL, NULL, NULL, 'Frete gerado por agente automatizado da economia') AS id`;
  publish('public', { type: 'freight_created', id: o.id });
  outbox.add({ orgId: dst.org_id, kind: 'frete_npc', title: `Novo frete disponível: ${(kg / 1000).toFixed(0)} t de ${p.name}`, discord: 'fretes',
               dedupeKey: `npc_frete:${o.id}` });
  return true;
}

// Ciclo rápido (2 s, tempo REAL): docas do pátio e viagens do GPS. Uma instância por banco
// (para várias instâncias, rode o worker em só uma — ver docs/ARQUITETURA.md).
let fastTimer: Timer | null = null;
let lastRadioCleanup = 0;
export async function fastTick() {
  await runStep('pátio', () => processYard());
  await runStep('gps', () => processTrips());
  if (Date.now() - lastRadioCleanup > 600_000) { lastRadioCleanup = Date.now(); await runStep('rádio', () => cleanupRadio()); }
}
export function startFastLoop(intervalMs = 2000) {
  if (fastTimer) return;
  const loop = async () => { try { await fastTick(); } catch (e) { console.error('[worker rápido]', e); } fastTimer = setTimeout(loop, intervalMs); };
  fastTimer = setTimeout(loop, 500);
}

let timer: Timer | null = null;
export function startWorker(intervalMs = 5000) {
  if (timer) return;
  startFastLoop();
  const loop = async () => {
    try { await tick(); } catch (e) { console.error('[worker]', e); }
    timer = setTimeout(loop, intervalMs);
  };
  timer = setTimeout(loop, 1000);
  console.log(`[worker] processamento contínuo a cada ${intervalMs / 1000}s`);
}
export function stopWorker() { if (timer) clearTimeout(timer); timer = null; if (fastTimer) clearTimeout(fastTimer); fastTimer = null; }
