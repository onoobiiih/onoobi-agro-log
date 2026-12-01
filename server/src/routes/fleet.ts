// Concessionária de máquinas, garagem agrícola, transportadoras (frota e motoristas) e indústrias.
import { requireOrg } from '../auth';
import { audit } from '../audit';
import { randomCode } from '../crypto';
import { sql, num } from '../db';
import { badRequest, notFound } from '../errors';
import { v, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { resaleValueCents } from '../engine/operations';
import { quoteRoute, simNow } from '../services/common';

async function dealerWallet(tx = sql) {
  const [d] = await tx`SELECT org_wallet(id) AS w FROM organizations WHERE type = 'concessionaria' AND status = 'ativa' ORDER BY is_npc DESC, created_at LIMIT 1`;
  return d?.w ?? (await tx`SELECT system_account('receita_sistema') AS w`)[0].w;
}

export function registerFleet(r: Router) {
  // ---------------- Concessionária ----------------
  r.get('/api/machine-models', 'user', (ctx) => {
    const cat = ctx.query.get('category');
    return sql`
      SELECT id, category, brand, model, fictional_brand, self_propelled, power_hp::float8, required_power_hp::float8, work_width_m::float8,
             work_speed_kmh::float8, field_efficiency::float8, fuel_lph::float8, capacity::float8, weight_kg::float8, price_cents::float8,
             lifespan_hours::float8, maintenance_cents_per_hour::float8, operations, rental_cents_per_hour::float8,
             CASE WHEN work_width_m IS NOT NULL AND (work_speed_kmh IS NOT NULL) THEN round((work_width_m * work_speed_kmh * field_efficiency / 10)::numeric, 2)::float8 END AS ha_per_hour
        FROM machine_models WHERE active ${cat ? sql`AND category = ${cat}` : sql``}
       ORDER BY category, price_cents`;
  });

  r.get('/api/machines', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.query.get('org_id'), 'org');
    await requireOrg(ctx.user, orgId);
    const rows = await sql`
      SELECT m.id, m.nickname, m.status, m.condition_pct::float8, m.hour_meter::float8, m.hours_since_service::float8, m.ownership,
             m.rented_until_sim, m.purchase_cents::float8, m.loan_id, mm.category, mm.brand, mm.model, mm.price_cents::float8,
             mm.lifespan_hours::float8, mm.power_hp::float8, mm.required_power_hp::float8, mm.operations, mm.self_propelled,
             (SELECT jsonb_build_object('op', ot.name, 'field', f.name) FROM field_operations o JOIN operation_types ot ON ot.code = o.op_code
                JOIN fields f ON f.id = o.field_id WHERE (o.machine_id = m.id OR o.implement_id = m.id)
                 AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo') LIMIT 1) AS current_job,
             (SELECT jsonb_agg(jsonb_build_object('kind', kind, 'cost', cost_cents, 'sim_at', sim_at) ORDER BY id DESC)
                FROM machine_maintenance WHERE machine_id = m.id) AS maintenance
        FROM machines m JOIN machine_models mm ON mm.id = m.model_id WHERE m.org_id = ${orgId} ORDER BY mm.category, mm.model`;
    return rows.map((m: any) => ({ ...m, resale_cents: resaleValueCents(m.price_cents, m.hour_meter, m.lifespan_hours, m.condition_pct) }));
  });

  r.post('/api/machines/buy', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = v.uuid(b.org_id, 'fazenda');
    await requireOrg(ctx.user, orgId, 'gestor');
    const [model] = await sql`SELECT *, price_cents::float8 AS price, weight_kg::float8 AS weight FROM machine_models WHERE id = ${v.uuid(b.model_id, 'modelo')} AND active`;
    if (!model) throw notFound('Modelo não encontrado');
    const payment = v.oneOf(b.payment ?? 'avista', 'pagamento', ['avista', 'financiado'] as const);
    const delivery = v.oneOf(b.delivery ?? 'retirada', 'entrega', ['retirada', 'frete'] as const);
    const key = v.str(b.request_key ?? crypto.randomUUID(), 'chave', 6, 120);
    const s = await allSettings();
    const machine = await sql.begin(async (tx) => {
      let loanId: string | null = null;
      if (payment === 'financiado') {
        const months = v.int(b.months ?? 36, 'meses', 6, num(s.banco?.prazo_max_meses ?? 60));
        const principal = Math.round(model.price * 0.8);
        const [l] = await tx`SELECT loan_create(org_wallet(${orgId}), ${principal}::bigint, ${num(s.banco?.juros_mensal_pct ?? 1.5)}::numeric, ${months}::int,
                              'financiamento_maquina', ${`${model.brand} ${model.model}`}, ${ctx.user!.id}, ${`maquina:${key}:financiamento`}) AS id`;
        loanId = l.id;
      }
      const dealer = await dealerWallet(tx);
      await tx`SELECT onc_transfer(org_wallet(${orgId}), ${dealer}, ${model.price}::bigint, 'compra_maquina', ${`Compra: ${model.brand} ${model.model}`},
               ${`maquina:${key}:pagamento`}, 'machine_model', ${model.id}, ${ctx.user!.id})`;
      const [m] = await tx`
        INSERT INTO machines (org_id, model_id, nickname, status, ownership, purchase_cents, loan_id, property_id)
        VALUES (${orgId}, ${model.id}, ${v.optStr(b.nickname, 'apelido', 40)}, ${delivery === 'frete' ? 'em_deslocamento' : 'disponivel'}::machine_status,
                ${payment === 'financiado' ? 'financiada' : 'propria'}, ${model.price}, ${loanId}, ${v.optUuid(b.property_id, 'propriedade')})
        RETURNING id`;
      return m;
    });
    let freight = null;
    if (delivery === 'frete') {
      const [dealerPatio] = await sql`SELECT f.id FROM facilities f JOIN organizations o ON o.id = f.org_id WHERE o.type = 'concessionaria' AND f.type = 'patio' LIMIT 1`;
      const [farmPatio] = await sql`SELECT id FROM facilities WHERE org_id = ${orgId} AND type = 'patio' LIMIT 1`;
      const [prod] = await sql`SELECT id FROM products WHERE code = 'maquina_transporte'`;
      if (dealerPatio && farmPatio) {
        const quote = await quoteRoute(dealerPatio.id, farmPatio.id, prod.id, model.weight);
        const deadline = new Date((await simNow()).getTime() + 7 * 86_400_000);
        const [f] = await sql`SELECT freight_create_order(${orgId}, ${dealerPatio.id}, ${farmPatio.id}, ${prod.id}, ${model.weight}::numeric, ${quote.price_per_t_cents}::bigint,
                                ${quote.distance_km}::numeric, ${{ ...quote.quote, tipo: 'equipamento' }}::jsonb, ${deadline.toISOString()}::timestamptz, 'normal', ${ctx.user!.id},
                                ${`maquina:${key}:frete`}, NULL, NULL, NULL, ${machine.id}, ${`Transporte de ${model.brand} ${model.model}`}) AS id`;
        freight = f.id;
        publish('public', { type: 'freight_created', id: f.id });
      } else {
        await sql`UPDATE machines SET status = 'disponivel' WHERE id = ${machine.id}`;
      }
    }
    await audit(ctx.user!.id, 'comprar_maquina', 'machines', machine.id, null, { model: model.model, payment, delivery }, ctx.ip);
    await notify({ orgId, kind: 'maquina_comprada', severity: 'sucesso', title: `${model.brand} ${model.model} adquirido`,
      body: freight ? 'Aguardando frete de transporte do equipamento' : 'Disponível na garagem', link: '/garagem' });
    return { id: machine.id, freight_id: freight };
  });

  r.post('/api/machines/rent', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = v.uuid(b.org_id, 'fazenda');
    await requireOrg(ctx.user, orgId, 'gestor');
    const [model] = await sql`SELECT *, rental_cents_per_hour::float8 AS rent FROM machine_models WHERE id = ${v.uuid(b.model_id, 'modelo')} AND active`;
    if (!model?.rent) throw badRequest('Modelo não disponível para aluguel');
    const days = v.int(b.days ?? 7, 'dias', 1, 90);
    const cost = Math.round(model.rent * 10 * days);
    const now = await simNow();
    const until = new Date(now.getTime() + days * 86_400_000);
    const m = await sql.begin(async (tx) => {
      const [m] = await tx`INSERT INTO machines (org_id, model_id, ownership, rented_until_sim) VALUES (${orgId}, ${model.id}, 'alugada', ${until.toISOString()}::timestamptz) RETURNING id`;
      await tx`SELECT onc_transfer(org_wallet(${orgId}), ${await dealerWallet(tx)}, ${cost}::bigint, 'aluguel_maquina',
               ${`Aluguel ${days} dias: ${model.brand} ${model.model}`}, ${`aluguel:${m.id}`}, 'machine', ${m.id}, ${ctx.user!.id})`;
      return m;
    });
    return { id: m.id, cost_cents: cost, until };
  });

  r.post('/api/machines/:id/sell', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'máquina');
    const [m] = await sql`SELECT m.*, mm.price_cents::float8 AS price, mm.lifespan_hours::float8 AS life, mm.model, l.status AS loan_status
                            FROM machines m JOIN machine_models mm ON mm.id = m.model_id LEFT JOIN loans l ON l.id = m.loan_id WHERE m.id = ${id}`;
    if (!m) throw notFound();
    await requireOrg(ctx.user, m.org_id, 'gestor');
    if (m.ownership === 'alugada') throw badRequest('Máquina alugada não pode ser vendida');
    if (m.status !== 'disponivel') throw badRequest('A máquina precisa estar disponível');
    if (m.loan_id && m.loan_status === 'ativo') throw badRequest('Quite o financiamento antes de vender');
    const value = resaleValueCents(m.price, num(m.hour_meter), m.life, num(m.condition_pct));
    await sql.begin(async (tx) => {
      await tx`SELECT onc_transfer(${await dealerWallet(tx)}, org_wallet(${m.org_id}), ${value}::bigint, 'venda_maquina', ${`Venda: ${m.model}`},
               ${`venda_maquina:${id}`}, 'machine', ${id}, ${ctx.user!.id})`;
      await tx`DELETE FROM machine_maintenance WHERE machine_id = ${id}`;
      await tx`UPDATE field_operations SET machine_id = NULL WHERE machine_id = ${id}`;
      await tx`UPDATE field_operations SET implement_id = NULL WHERE implement_id = ${id}`;
      await tx`DELETE FROM machines WHERE id = ${id}`;
    });
    await audit(ctx.user!.id, 'vender_maquina', 'machines', id, { model: m.model }, { value }, ctx.ip);
    return { value_cents: value };
  });

  r.post('/api/machines/:id/maintenance', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'máquina');
    const b = await ctx.body();
    const kind = v.oneOf(b.kind, 'tipo', ['preventiva', 'corretiva', 'troca_oleo', 'pneus', 'pecas'] as const);
    const [m] = await sql`SELECT m.*, m.condition_pct::float8 AS cond, mm.price_cents::float8 AS price, mm.model FROM machines m
                            JOIN machine_models mm ON mm.id = m.model_id WHERE m.id = ${id}`;
    if (!m) throw notFound();
    await requireOrg(ctx.user, m.org_id, 'operador');
    if (!['disponivel', 'danificada', 'aguardando_operador'].includes(m.status)) throw badRequest('A máquina precisa estar parada');
    const costs: Record<string, [number, number, number]> = { // [custo, condição restaurada até, horas]
      troca_oleo: [m.price * 0.0008, m.cond, 2], preventiva: [m.price * 0.003, Math.min(100, m.cond + 8), 6],
      pneus: [m.price * 0.006, Math.min(100, m.cond + 5), 4], pecas: [m.price * 0.01, Math.min(100, m.cond + 15), 10],
      corretiva: [m.price * 0.0006 * (100 - m.cond), 95, 24],
    };
    const [cost, after, hours] = costs[kind];
    const done = new Date((await simNow()).getTime() + hours * 3_600_000);
    await sql.begin(async (tx) => {
      const [mm] = await tx`INSERT INTO machine_maintenance (machine_id, kind, cost_cents, condition_before, condition_after, done_sim, created_by)
                            VALUES (${id}, ${kind}, ${Math.round(cost)}, ${m.cond}, ${after}, ${done.toISOString()}::timestamptz, ${ctx.user!.id}) RETURNING id`;
      await tx`SELECT onc_transfer(org_wallet(${m.org_id}), system_account('receita_sistema'), ${Math.round(cost)}::bigint, 'manutencao_maquina',
               ${`Manutenção ${kind}: ${m.model}`}, ${`manutencao:${mm.id}`}, 'machine', ${id}, ${ctx.user!.id})`;
      await tx`UPDATE machines SET status = 'em_manutencao' WHERE id = ${id}`;
    });
    return { cost_cents: Math.round(cost), done_sim: done, condition_after: after };
  });

  // ---------------- Transportadoras ----------------
  r.get('/api/carrier/:orgId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'transportadora');
    await requireOrg(ctx.user, orgId);
    const s = await allSettings();
    const costKm = num(s.fretes?.custos?.manutencao_onc_km) + num(s.fretes?.custos?.depreciacao_onc_km) + num(s.fretes?.custos?.diesel_onc_l) / 2.4;
    const vehicles = await sql`
      SELECT v.id, v.plate, v.brand, v.model, v.config_code, v.trailer_type, v.capacity_kg::float8, v.odometer_km::float8,
             v.condition_pct::float8, v.status, v.assigned_driver_id, u.name AS assigned_driver, v.purchase_value_cents::float8,
             (SELECT jsonb_build_object('id', l.id, 'code', l.code, 'status', l.status, 'driver', du.name)
                FROM freight_loads l JOIN users du ON du.id = l.driver_user_id WHERE l.vehicle_id = v.id AND l.status NOT IN ('entregue','cancelado')) AS active_load,
             COALESCE((SELECT SUM(gross_payment_cents - COALESCE(penalty_cents,0)) FROM freight_loads WHERE vehicle_id = v.id AND status = 'entregue'), 0)::float8 AS revenue_cents,
             COALESCE((SELECT SUM(commission_cents) FROM freight_loads WHERE vehicle_id = v.id AND status = 'entregue'), 0)::float8 AS commission_cents,
             COALESCE((SELECT SUM(COALESCE(distance_driven_km, o.distance_km)) FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
                        WHERE l.vehicle_id = v.id AND l.status = 'entregue'), 0)::float8 AS km
        FROM vehicles v LEFT JOIN users u ON u.id = v.assigned_driver_id WHERE v.owner_org_id = ${orgId} AND v.status <> 'vendido' ORDER BY v.plate`;
    const drivers = await sql`
      SELECT u.id, u.name, u.email, m.role, m.commission_pct::float8,
             COUNT(l.id) FILTER (WHERE l.status = 'entregue')::int AS deliveries,
             COALESCE(SUM(l.quantity * p.density_kg_per_unit) FILTER (WHERE l.status = 'entregue'), 0)::float8 / 1000 AS tons,
             COALESCE(SUM(l.net_payment_cents - l.commission_cents) FILTER (WHERE l.status = 'entregue'), 0)::float8 AS company_net_cents,
             COALESCE(SUM(l.commission_cents) FILTER (WHERE l.status = 'entregue'), 0)::float8 AS commission_cents,
             COALESCE(AVG(l.damage_pct) FILTER (WHERE l.status = 'entregue'), 0)::float8 AS avg_damage,
             (SELECT updated_at FROM telemetry_state WHERE user_id = u.id) AS telemetry_seen
        FROM memberships m JOIN users u ON u.id = m.user_id
        LEFT JOIN freight_loads l ON l.driver_user_id = u.id AND l.carrier_org_id = ${orgId}
        LEFT JOIN freight_orders o ON o.id = l.order_id LEFT JOIN products p ON p.id = o.product_id
       WHERE m.org_id = ${orgId} AND m.role = 'motorista' GROUP BY u.id, m.role, m.commission_pct ORDER BY u.name`;
    const loads = await sql`
      SELECT l.id, l.code, l.status, l.quantity::float8, l.net_payment_cents::float8, l.commission_cents::float8, l.delivered_sim, l.reserved_sim,
             l.verification_status, u.name AS driver, v.plate, o.code AS order_code, p.name AS product, fo.name AS origin, fd.name AS destination
        FROM freight_loads l JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id JOIN freight_orders o ON o.id = l.order_id
        JOIN products p ON p.id = o.product_id JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
       WHERE l.carrier_org_id = ${orgId} ORDER BY l.updated_at DESC LIMIT 100`;
    return {
      vehicles: vehicles.map((x: any) => ({ ...x, est_cost_cents: Math.round(x.km * costKm * 100),
        profit_cents: x.revenue_cents - x.commission_cents - Math.round(x.km * costKm * 100), profit_estimado: true })),
      drivers, loads, custo_km_estimado: Math.round(costKm * 100) / 100,
    };
  });

  r.post('/api/vehicles/buy', 'user', async (ctx) => {
    const b = await ctx.body();
    const ownerOrg = v.optUuid(b.owner_org_id, 'empresa');
    if (ownerOrg) await requireOrg(ctx.user, ownerOrg, 'gestor');
    const [cfg] = await sql`SELECT * , max_gross_kg::float8 AS pbt, typical_tare_kg::float8 AS tare FROM vehicle_configs WHERE code = ${v.str(b.config_code, 'configuração', 2, 40)}`;
    if (!cfg) throw badRequest('Configuração veicular inválida');
    const s = await allSettings();
    const price = Math.round(num(s.veiculos?.precos_onc?.[cfg.code] ?? 800000) * 100);
    const trailer = v.oneOf(b.trailer_type ?? 'graneleira', 'carreta', ['graneleira', 'basculante', 'tanque', 'bau', 'sider', 'prancha', 'silo_pressurizado'] as const);
    const plate = `ONO${randomCode(1).replace(/[^A-Z]/, 'A')}${Math.floor(Math.random() * 10)}${randomCode(1).replace(/[^A-Z]/, 'B')}${String(Math.floor(Math.random() * 100)).padStart(2, '0')}`;
    const key = v.str(b.request_key ?? crypto.randomUUID(), 'chave', 6, 120);
    const veh = await sql.begin(async (tx) => {
      const [vv] = await tx`
        INSERT INTO vehicles (owner_org_id, owner_user_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg, purchase_value_cents)
        VALUES (${ownerOrg}, ${ownerOrg ? null : ctx.user!.id}, ${plate}, ${v.str(b.brand ?? 'Genérico', 'marca', 1, 40)}, ${v.str(b.model ?? cfg.name, 'modelo', 1, 80)},
                ${cfg.code}, ${trailer}::trailer_type, ${cfg.tare}, ${cfg.pbt}, ${price}) RETURNING id, plate`;
      const payer = ownerOrg ? tx`org_wallet(${ownerOrg})` : tx`user_wallet(${ctx.user!.id})`;
      await tx`SELECT onc_transfer(${payer}, ${await dealerWallet(tx)}, ${price}::bigint, 'compra_caminhao', ${`Compra de caminhão ${cfg.name} (${vv.plate})`},
               ${`caminhao:${key}`}, 'vehicle', ${vv.id}, ${ctx.user!.id})`;
      return vv;
    });
    await audit(ctx.user!.id, 'comprar_caminhao', 'vehicles', veh.id, null, { config: cfg.code, price }, ctx.ip);
    return veh;
  });

  r.post('/api/vehicles/:id/sell', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'veículo');
    const [veh] = await sql`SELECT * , condition_pct::float8 AS cond, purchase_value_cents::float8 AS pv FROM vehicles WHERE id = ${id}`;
    if (!veh) throw notFound();
    if (veh.owner_org_id) await requireOrg(ctx.user, veh.owner_org_id, 'gestor');
    else if (veh.owner_user_id !== ctx.user!.id) throw badRequest('Veículo de outro motorista');
    if (veh.status !== 'disponivel') throw badRequest('O veículo precisa estar disponível');
    if (!veh.owner_org_id && !(veh.pv > 0)) throw badRequest('Este é o caminhão cedido no seu cadastro: ele não pode ser vendido');
    const s = await allSettings();
    const value = Math.round(veh.pv * num(s.veiculos?.revenda_pct ?? 70) / 100 * (0.5 + veh.cond / 200));
    await sql.begin(async (tx) => {
      const to = veh.owner_org_id ? tx`org_wallet(${veh.owner_org_id})` : tx`user_wallet(${veh.owner_user_id})`;
      if (value > 0) await tx`SELECT onc_transfer(${await dealerWallet(tx)}, ${to}, ${value}::bigint, 'venda_caminhao', ${`Venda do caminhão ${veh.plate}`},
                              ${`venda_caminhao:${id}`}, 'vehicle', ${id}, ${ctx.user!.id})`;
      await tx`UPDATE vehicles SET status = 'vendido', assigned_driver_id = NULL WHERE id = ${id}`;
    });
    return { value_cents: value };
  });

  r.put('/api/vehicles/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'veículo');
    const [veh] = await sql`SELECT owner_org_id FROM vehicles WHERE id = ${id}`;
    if (!veh?.owner_org_id) throw badRequest('Somente veículos de empresas podem ser atribuídos');
    await requireOrg(ctx.user, veh.owner_org_id, 'gestor');
    const b = await ctx.body();
    const driver = v.optUuid(b.assigned_driver_id, 'motorista');
    if (driver) {
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${driver} AND org_id = ${veh.owner_org_id}`;
      if (!m) throw badRequest('Motorista não pertence à empresa');
    }
    await sql`UPDATE vehicles SET assigned_driver_id = ${driver} WHERE id = ${id}`;
    return { ok: true };
  });

  r.post('/api/carrier/:orgId/drivers', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'transportadora');
    await requireOrg(ctx.user, orgId, 'gestor');
    const b = await ctx.body();
    const [u] = await sql`SELECT id, name FROM users WHERE lower(email) = ${v.email(b.email)}`;
    if (!u) throw notFound('Nenhum usuário com este e-mail. Peça para o motorista se cadastrar primeiro.');
    const pct = v.num(b.commission_pct ?? 20, 'comissão', 0, 100);
    await sql`INSERT INTO memberships (user_id, org_id, role, commission_pct) VALUES (${u.id}, ${orgId}, 'motorista', ${pct})
              ON CONFLICT (user_id, org_id) DO UPDATE SET commission_pct = EXCLUDED.commission_pct`;
    await audit(ctx.user!.id, 'vincular_motorista', 'organizations', orgId, null, { user: u.id, pct }, ctx.ip);
    await notify({ userId: u.id, kind: 'vinculo', title: 'Você foi vinculado a uma transportadora', body: `Comissão: ${pct}%`, link: '/motorista' });
    return { ok: true, name: u.name };
  });

  r.put('/api/carrier/:orgId/drivers/:userId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'transportadora');
    await requireOrg(ctx.user, orgId, 'gestor');
    const b = await ctx.body();
    const pct = v.num(b.commission_pct, 'comissão', 0, 100);
    await sql`UPDATE memberships SET commission_pct = ${pct} WHERE org_id = ${orgId} AND user_id = ${v.uuid(ctx.params.userId, 'motorista')}`;
    await audit(ctx.user!.id, 'comissao', 'memberships', ctx.params.userId, null, { pct }, ctx.ip);
    return { ok: true };
  });

  // ---------------- Indústrias ----------------
  r.get('/api/industry/:orgId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'organização');
    await requireOrg(ctx.user, orgId);
    const factories = await sql`
      SELECT f.id, f.name, f.status, c.name AS city, c.uf FROM facilities f JOIN cities c ON c.id = f.city_id
       WHERE f.org_id = ${orgId} AND f.type = 'fabrica' ORDER BY f.name`;
    const recipes = await sql`
      SELECT r.id, r.factory_id, r.name, r.output_qty::float8, r.batch_hours::float8, r.energy_kwh::float8, r.cost_cents::float8, r.loss_pct::float8,
             r.max_batches_day, r.active, p.name AS output, p.code AS output_code, p.unit AS output_unit, p.current_price::float8 AS output_price,
             (SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'qty', i.qty, 'name', ip.name, 'unit', ip.unit, 'price', ip.current_price))
                FROM jsonb_to_recordset(r.inputs) AS i(product_id uuid, qty numeric) JOIN products ip ON ip.id = i.product_id) AS inputs,
             (SELECT jsonb_agg(jsonb_build_object('product_id', i.product_id, 'qty', i.qty, 'name', ip.name, 'unit', ip.unit))
                FROM jsonb_to_recordset(r.byproducts) AS i(product_id uuid, qty numeric) JOIN products ip ON ip.id = i.product_id) AS byproducts
        FROM recipes r JOIN products p ON p.id = r.output_product_id JOIN facilities f ON f.id = r.factory_id WHERE f.org_id = ${orgId} ORDER BY r.name`;
    const orders = await sql`
      SELECT po.id, po.code, po.status, po.status_reason, po.batches_total, po.batches_done, po.batch_progress_h::float8, po.produced_qty::float8,
             po.cost_cents::float8, po.started_sim, po.finished_sim, r.name AS recipe, r.batch_hours::float8, p.name AS output, p.unit,
             fi.name AS input_facility, fo.name AS output_facility
        FROM production_orders po JOIN recipes r ON r.id = po.recipe_id JOIN products p ON p.id = r.output_product_id
        JOIN facilities fi ON fi.id = po.input_facility_id JOIN facilities fo ON fo.id = po.output_facility_id
       WHERE fi.org_id = ${orgId} ORDER BY po.created_at DESC LIMIT 50`;
    const requests = await sql`
      SELECT sr.id, sr.status, sr.qty_needed::float8, sr.reason, sr.sim_created_at, p.name AS product, p.id AS product_id, p.unit, f.name AS facility, f.id AS facility_id
        FROM supply_requests sr JOIN products p ON p.id = sr.product_id JOIN facilities f ON f.id = sr.facility_id
       WHERE sr.org_id = ${orgId} ORDER BY sr.status = 'aberta' DESC, sr.created_at DESC LIMIT 50`;
    return { factories, recipes, orders, supply_requests: requests };
  });

  r.post('/api/production-orders', 'user', async (ctx) => {
    const b = await ctx.body();
    const [rc] = await sql`SELECT r.*, f.org_id FROM recipes r JOIN facilities f ON f.id = r.factory_id WHERE r.id = ${v.uuid(b.recipe_id, 'receita')} AND r.active`;
    if (!rc) throw notFound('Receita não encontrada');
    await requireOrg(ctx.user, rc.org_id, 'operador');
    const inF = v.uuid(b.input_facility_id, 'estoque de matéria-prima');
    const outF = v.uuid(b.output_facility_id, 'estoque de produto');
    const [own] = await sql`SELECT COUNT(*)::int AS n FROM facilities WHERE id IN (${inF}, ${outF}) AND org_id = ${rc.org_id}`;
    if (own.n < (inF === outF ? 1 : 2)) throw badRequest('Os estoques precisam pertencer à mesma organização da fábrica');
    const [po] = await sql`
      INSERT INTO production_orders (recipe_id, input_facility_id, output_facility_id, batches_total, created_by)
      VALUES (${rc.id}, ${inF}, ${outF}, ${v.int(b.batches, 'bateladas', 1, 1000)}, ${ctx.user!.id}) RETURNING id, code`;
    await audit(ctx.user!.id, 'ordem_producao', 'production_orders', po.id, null, { recipe: rc.name, batches: b.batches }, ctx.ip);
    publish(`org:${rc.org_id}`, { type: 'industry_updated' });
    return po;
  });

  r.post('/api/production-orders/:id/cancel', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'ordem');
    const [po] = await sql`SELECT po.*, f.org_id FROM production_orders po JOIN facilities f ON f.id = po.input_facility_id WHERE po.id = ${id}`;
    if (!po) throw notFound();
    await requireOrg(ctx.user, po.org_id, 'operador');
    await sql`UPDATE production_orders SET status = 'cancelada', finished_sim = sim_now() WHERE id = ${id} AND status NOT IN ('concluida','cancelada')`;
    return { ok: true };
  });
}
