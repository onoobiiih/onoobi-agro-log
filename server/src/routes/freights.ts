// Central de fretes, ordens, reservas e cargas.
import { requireOrg } from '../auth';
import { audit } from '../audit';
import { sql, num } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { rateLimit, v, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { driverProfitEstimate } from '../engine/freight-pricing';
import { quoteRoute, simNow } from '../services/common';
import { enqueue, setAfterDelivery } from '../services/yard';
import { activeRestriction, assertAcked, assertNotBlocked, createPlanForLoad } from '../services/fleet';

export const ORDER_SELECT = () => sql`
  SELECT o.id, o.code, o.status, o.priority, o.total_qty::float8, o.reserved_qty::float8, o.delivered_qty::float8,
         o.cancelled_qty::float8, (o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty)::float8 AS remaining_qty,
         o.price_per_t_cents::float8, o.distance_km::float8, o.trailer_type, o.deadline_sim, o.sim_created_at,
         o.escrow_total_cents::float8, o.escrow_remaining_cents::float8, o.carrier_only_org_id, o.min_load_qty::float8,
         o.machine_id, o.notes, o.is_demo, o.pricing, o.trade_id,
         p.id AS product_id, p.code AS product_code, p.name AS product_name, p.unit, p.density_kg_per_unit::float8 AS density,
         p.category, p.current_price::float8 AS product_price,
         fo.id AS origin_id, fo.name AS origin_name, co.name AS origin_city, co.uf AS origin_uf, fo.org_id AS origin_org_id,
         fd.id AS dest_id, fd.name AS dest_name, cd.name AS dest_city, cd.uf AS dest_uf, fd.org_id AS dest_org_id,
         org.id AS contractor_id, org.name AS contractor_name, org.type AS contractor_type, org.parent_id AS contractor_parent_id
    FROM freight_orders o
    JOIN products p ON p.id = o.product_id
    JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id
    JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id
    JOIN organizations org ON org.id = o.contractor_org_id`;

async function driverVehicle(userId: string, vehicleId?: string | null) {
  const rows = await sql`
    SELECT v.id, v.plate, v.config_code, v.trailer_type, v.capacity_kg::float8 AS capacity_kg, c.axles
      FROM vehicles v JOIN vehicle_configs c ON c.code = v.config_code
     WHERE v.status = 'disponivel' AND (v.owner_user_id = ${userId} OR v.assigned_driver_id = ${userId}
        OR (v.assigned_driver_id IS NULL AND v.owner_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${userId} AND role IN ('motorista','proprietario','gestor'))))
       ${vehicleId ? sql`AND v.id = ${vehicleId}` : sql``}
     ORDER BY v.capacity_kg DESC LIMIT 1`;
  return rows[0] ?? null;
}

export function registerFreights(r: Router) {
  // ---------------- Central pública de fretes ----------------
  r.get('/api/freights', 'user', async (ctx) => {
    const q = ctx.query;
    const status = q.get('status') ?? 'aberto';
    const uf = q.get('uf');
    const product = q.get('produto');
    const priority = q.get('prioridade');
    const maxKm = q.get('max_km') ? Number(q.get('max_km')) : null;
    const minValue = q.get('min_valor_t') ? Math.round(Number(q.get('min_valor_t')) * 100) : null;
    const contractorType = q.get('tipo_contratante');
    const contractor = q.get('contratante');
    const rows = await sql`
      ${ORDER_SELECT()}
      WHERE ${status === 'todos' ? sql`true` : status === 'ativos' ? sql`o.status IN ('aberto','em_andamento')` : sql`o.status = ${status}::order_status`}
        ${uf ? sql`AND (co.uf = ${uf} OR cd.uf = ${uf})` : sql``}
        ${product ? sql`AND p.code = ${product}` : sql``}
        ${priority ? sql`AND o.priority = ${priority}` : sql``}
        ${maxKm ? sql`AND o.distance_km <= ${maxKm}` : sql``}
        ${minValue ? sql`AND o.price_per_t_cents >= ${minValue}` : sql``}
        ${contractorType ? sql`AND org.type = ${contractorType}::org_type` : sql``}
        ${contractor ? sql`AND o.contractor_org_id = ${contractor}` : sql``}
      ORDER BY CASE o.priority WHEN 'urgente' THEN 0 WHEN 'alta' THEN 1 ELSE 2 END, o.deadline_sim
      LIMIT 200`;
    // Rentabilidade estimada para o conjunto do motorista logado
    const veh = await driverVehicle(ctx.user!.id);
    const s = await allSettings();
    return rows.map((o: any) => {
      let rentabilidade = null;
      if (veh) {
        const tons = Math.min(veh.capacity_kg, o.remaining_qty * o.density) / 1000;
        if (tons > 0) {
          rentabilidade = {
            veiculo: veh.plate,
            toneladas: Math.round(tons * 100) / 100,
            ...driverProfitEstimate(s.fretes.custos, o.price_per_t_cents / 100, o.distance_km, veh.config_code, veh.axles, tons,
                                    (o.product_price * 1000) / o.density),
            estimativa: true,
          };
        }
      }
      return { ...o, total_t: (o.total_qty * o.density) / 1000, remaining_t: (o.remaining_qty * o.density) / 1000,
               delivered_t: (o.delivered_qty * o.density) / 1000, rentabilidade };
    });
  });

  r.get('/api/freights/summary', 'user', async () => {
    const [s] = await sql`
      SELECT COUNT(*) FILTER (WHERE o.status = 'aberto')::int AS abertos,
             COUNT(*) FILTER (WHERE o.status = 'aberto' AND o.priority = 'urgente')::int AS urgentes,
             COALESCE(SUM((o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty) * p.density_kg_per_unit) FILTER (WHERE o.status IN ('aberto','em_andamento')), 0)::float8 / 1000 AS toneladas_restantes,
             COALESCE(SUM(o.total_qty * p.density_kg_per_unit) FILTER (WHERE o.status IN ('aberto','em_andamento')), 0)::float8 / 1000 AS toneladas_total,
             COALESCE(SUM(o.delivered_qty * p.density_kg_per_unit), 0)::float8 / 1000 AS toneladas_entregues,
             COUNT(*) FILTER (WHERE o.status = 'concluido')::int AS concluidos
        FROM freight_orders o JOIN products p ON p.id = o.product_id`;
    const emFalta = await sql`
      SELECT p.name, p.code, SUM(sr.qty_needed)::float8 AS qty, p.unit
        FROM supply_requests sr JOIN products p ON p.id = sr.product_id WHERE sr.status = 'aberta'
       GROUP BY p.name, p.code, p.unit ORDER BY 3 DESC LIMIT 8`;
    return { ...s, produtos_em_falta: emFalta };
  });

  r.get('/api/freights/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'frete');
    const [o] = await sql`${ORDER_SELECT()} WHERE o.id = ${id}`;
    if (!o) throw notFound('Frete não encontrado');
    const loads = await sql`
      SELECT l.id, l.code, l.status, l.quantity::float8, l.reserved_sim, l.loaded_sim, l.delivered_sim, l.verification_status,
             l.net_payment_cents::float8, l.damage_pct::float8, u.name AS driver, v.plate, v.config_code,
             (SELECT name FROM organizations WHERE id = l.carrier_org_id) AS carrier
        FROM freight_loads l JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
       WHERE l.order_id = ${id} ORDER BY l.created_at`;
    // Fila na origem: cargas aguardando carregamento nesta unidade
    const queue = await sql`
      SELECT l.code, l.status, l.reserved_sim FROM freight_loads l JOIN freight_orders o2 ON o2.id = l.order_id
       WHERE o2.origin_facility_id = ${o.origin_id} AND l.status IN ('aguardando_carregamento','em_carregamento')
       ORDER BY l.reserved_sim`;
    const veh = await driverVehicle(ctx.user!.id);
    return { ...o, loads, fila_origem: queue, meu_veiculo: veh };
  });

  // ---------------- Cotação e criação ----------------
  r.post('/api/freights/quote', 'user', async (ctx) => {
    const b = await ctx.body();
    return quoteRoute(v.uuid(b.origin_facility_id, 'origem'), v.uuid(b.destination_facility_id, 'destino'),
                      v.uuid(b.product_id, 'produto'), v.num(b.qty, 'quantidade', 0.001, 1e9));
  });

  r.post('/api/freights', 'user', async (ctx) => {
    const b = await ctx.body();
    const contractor = v.uuid(b.contractor_org_id, 'contratante');
    await requireOrg(ctx.user, contractor, 'gestor');
    const origin = v.uuid(b.origin_facility_id, 'origem');
    const dest = v.uuid(b.destination_facility_id, 'destino');
    const product = v.uuid(b.product_id, 'produto');
    const qty = v.num(b.qty, 'quantidade', 1, 1e9);
    const [own] = await sql`SELECT (SELECT org_id FROM facilities WHERE id = ${origin}) AS o, (SELECT org_id FROM facilities WHERE id = ${dest}) AS d`;
    if (!ctx.user!.is_admin && own.o !== contractor && own.d !== contractor) {
      throw forbidden('O contratante precisa ser dono da origem ou do destino');
    }
    const quote = await quoteRoute(origin, dest, product, qty);
    let price = quote.price_per_t_cents;
    if (b.price_per_t != null) {
      const custom = Math.round(v.num(b.price_per_t, 'valor por tonelada', 0.01, 100000) * 100);
      if (custom < quote.price_per_t_cents * 0.8) throw badRequest(`Valor mínimo aceito: ${(quote.price_per_t_cents * 0.8 / 100).toFixed(2)} ONC/t (80% da cotação)`);
      price = custom;
    }
    const days = v.num(b.deadline_days ?? 7, 'prazo', 0.5, 90);
    const now = await simNow();
    const deadline = new Date(now.getTime() + days * 86_400_000);
    const priority = v.oneOf(b.priority ?? 'normal', 'prioridade', ['normal', 'alta', 'urgente'] as const);
    const [r1] = await sql`
      SELECT freight_create_order(${contractor}, ${origin}, ${dest}, ${product}, ${qty}::numeric, ${price}::bigint, ${quote.distance_km}::numeric,
        ${{ ...quote.quote, config: quote.config, distancia_origem: 'estimada' }}::jsonb, ${deadline.toISOString()}::timestamptz, ${priority},
        ${ctx.user!.id}, ${v.optStr(b.request_key, 'chave', 120)}, NULL, ${v.optUuid(b.carrier_only_org_id, 'transportadora')},
        ${v.optNum(b.min_load_qty, 'carga mínima', 0)}::numeric, NULL, ${v.optStr(b.notes, 'observações', 300)}) AS id`;
    const [o] = await sql`${ORDER_SELECT()} WHERE o.id = ${r1.id}`;
    publish('public', { type: 'freight_created', id: o.id });
    await notify({ orgId: contractor, kind: 'frete_criado', severity: priority === 'urgente' ? 'alerta' : 'info',
      title: `${priority === 'urgente' ? 'Frete URGENTE' : 'Novo frete'} ${o.code}: ${(o.total_qty * o.density / 1000).toFixed(1)} t de ${o.product_name}`,
      body: `${o.origin_city}/${o.origin_uf} → ${o.dest_city}/${o.dest_uf} · ${(o.price_per_t_cents / 100).toFixed(2)} ONC/t`,
      link: `/fretes/${o.id}`, discord: priority === 'urgente' ? 'urgentes' : 'fretes' });
    return o;
  });

  r.post('/api/freights/:id/cancel', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'frete');
    const [o] = await sql`SELECT contractor_org_id, code FROM freight_orders WHERE id = ${id}`;
    if (!o) throw notFound();
    await requireOrg(ctx.user, o.contractor_org_id, 'gestor');
    const b = await ctx.body();
    await sql`SELECT freight_cancel_order(${id}, ${v.optStr(b.motivo, 'motivo', 200) ?? 'Cancelado pelo contratante'}, ${ctx.user!.id})`;
    await audit(ctx.user!.id, 'cancelar_frete', 'freight_orders', id, null, { motivo: b.motivo }, ctx.ip);
    publish('public', { type: 'freight_updated', id });
    return { ok: true };
  });

  // ---------------- Reserva pelo motorista ----------------
  r.post('/api/freights/:id/reserve', 'user', async (ctx) => {
    rateLimit(`reserve:${ctx.user!.id}`, 20, 60_000);
    const id = v.uuid(ctx.params.id, 'frete');
    const b = await ctx.body();
    const veh = await driverVehicle(ctx.user!.id, v.optUuid(b.vehicle_id, 'veículo'));
    if (!veh) throw badRequest('Nenhum veículo disponível vinculado a você');
    await assertNotBlocked(ctx.user!.id, 'reservar fretes');
    await assertAcked(ctx.user!.id);
    const restr = await activeRestriction(ctx.user!.id);
    if (restr) throw conflict(`Reservas suspensas pela central de risco: ${restr.title}. Fale com a sua transportadora pelo rastreador.`, 'RESTRICAO_OPERACIONAL');
    const [r1] = await sql`SELECT freight_reserve(${id}, ${ctx.user!.id}, ${veh.id}, ${v.optNum(b.qty, 'quantidade', 1)}::numeric, ${ctx.user!.id}) AS load_id`;
    const [l] = await sql`
      SELECT l.id, l.code, l.quantity::float8, o.code AS order_code, o.contractor_org_id, p.name AS product
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id WHERE l.id = ${r1.load_id}`;
    publish('public', { type: 'freight_updated', id });
    await createPlanForLoad(l.id).catch((e) => console.error('[frota] plano de viagem', e));
    await notify({ orgId: l.contractor_org_id, kind: 'frete_reservado', title: `Carga ${l.code} reservada por ${ctx.user!.name}`,
      body: `${l.product}: ${l.quantity.toLocaleString('pt-BR')} (${veh.plate})`, link: `/fretes/${id}` });
    return l;
  });

  // ---------------- Cargas ----------------
  r.get('/api/loads/mine', 'user', async (ctx) => sql`
    SELECT l.id, l.code, l.status, l.quantity::float8, l.reserved_sim, l.loaded_sim, l.delivered_sim, l.verification_status,
           l.net_payment_cents::float8, l.commission_cents::float8, l.damage_pct::float8, l.docs, l.scale_ticket,
           o.id AS order_id, o.code AS order_code, o.deadline_sim, o.distance_km::float8, o.price_per_t_cents::float8,
           p.name AS product, p.unit, p.density_kg_per_unit::float8 AS density,
           fo.name AS origin, co.name AS origin_city, co.uf AS origin_uf, fd.name AS destination, cd.name AS dest_city, cd.uf AS dest_uf,
           v.plate
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
      JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id
      JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id
      JOIN vehicles v ON v.id = l.vehicle_id
     WHERE l.driver_user_id = ${ctx.user!.id}
     ORDER BY (l.status NOT IN ('entregue','cancelado')) DESC, l.updated_at DESC LIMIT 100`);

  r.get('/api/loads/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const [l] = await sql`
      SELECT l.*, l.quantity::float8 AS quantity, o.contractor_org_id, o.code AS order_code, o.id AS order_id, o.deadline_sim,
             o.distance_km::float8, p.name AS product, p.unit, u.name AS driver, v.plate, v.brand, v.model, v.config_code,
             fo.name AS origin, fd.name AS destination, fo.org_id AS origin_org, fd.org_id AS dest_org
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
       WHERE l.id = ${id}`;
    if (!l) throw notFound();
    if (!ctx.user!.is_admin && l.driver_user_id !== ctx.user!.id) {
      const orgIds = [l.contractor_org_id, l.carrier_org_id, l.origin_org, l.dest_org].filter(Boolean);
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${ctx.user!.id} AND org_id IN ${sql(orgIds)}`;
      if (!m) throw forbidden();
    }
    const events = await sql`SELECT from_status, to_status, source, sim_at, at, data FROM freight_load_events WHERE load_id = ${id} ORDER BY id`;
    const samples = await sql`SELECT game_x, game_z, speed_kmh::float8, at FROM telemetry_samples WHERE load_id = ${id} ORDER BY id LIMIT 2000`;
    return { ...l, events, samples };
  });

  r.post('/api/loads/:id/status', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const b = await ctx.body();
    const to = v.oneOf(b.to, 'status', ['aguardando_carregamento', 'em_carregamento', 'em_transito', 'em_descanso', 'em_fiscalizacao',
      'aguardando_descarregamento', 'em_descarregamento'] as const);
    const [l] = await sql`SELECT driver_user_id, status::text AS status FROM freight_loads WHERE id = ${id}`;
    if (!l) throw notFound();
    if (l.driver_user_id !== ctx.user!.id && !ctx.user!.is_admin) throw forbidden('Somente o motorista da carga');
    const st = await allSettings();
    if (st.patio?.ativo !== false && !ctx.user!.is_admin) {
      const okManual = to === 'em_descanso' || to === 'em_fiscalizacao' || (to === 'em_transito' && ['em_descanso', 'em_fiscalizacao'].includes(l.status));
      if (!okManual) throw conflict('Com o pátio ativo, o carregamento e a descarga passam pela fila: use "Entrar na fila" e o GPS do app', 'USE_O_PATIO');
    }
    await sql`SELECT freight_transition(${id}, ${to}::load_status, 'motorista', ${ctx.user!.id}, ${{ declarado: true }}::jsonb)`;
    publish(`user:${l.driver_user_id}`, { type: 'load_updated', id });
    return { ok: true, status: to };
  });

  r.post('/api/loads/:id/deliver', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const s = await allSettings();
    if (!s.telemetria?.permitir_entrega_declarada && !ctx.user!.is_admin) {
      throw forbidden('Entregas declaradas estão desativadas: a entrega precisa ser confirmada pela telemetria do jogo');
    }
    const [l] = await sql`SELECT l.driver_user_id, l.code, o.contractor_org_id FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id WHERE l.id = ${id}`;
    if (!l) throw notFound();
    if (l.driver_user_id !== ctx.user!.id && !ctx.user!.is_admin) throw forbidden('Somente o motorista da carga');
    await assertNotBlocked(l.driver_user_id, 'concluir a entrega');
    if (s.patio?.ativo !== false) {
      // Com pátio: a entrega declarada também passa pela fila de descarga no destino.
      await sql`UPDATE freight_loads SET pending_delivery = ${{ damage_pct: 0, status: 'declarada', verification: { origem: 'declarado pelo motorista',
                aviso: 'Entrega sem confirmação da telemetria' } }}::jsonb WHERE id = ${id}`;
      await sql`UPDATE trips SET finished_at = COALESCE(finished_at, now()) WHERE load_id = ${id}`;
      await enqueue(id, 'descarga', 'motorista');
      return { ok: true, fila: true, mensagem: 'Seu caminhão está na fila para descarregar.' };
    }
    const [res] = await sql`SELECT freight_deliver(${id}, 0, ${{ origem: 'declarado pelo motorista', aviso: 'Entrega sem confirmação da telemetria' }}::jsonb,
                                                  'declarada', 'motorista', ${ctx.user!.id}) AS r`;
    await afterDelivery(id, res.r);
    return res.r;
  });

  r.post('/api/loads/:id/cancel', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const b = await ctx.body();
    const [l] = await sql`SELECT l.driver_user_id, l.carrier_org_id, l.code, o.contractor_org_id, o.id AS order_id
                            FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id WHERE l.id = ${id}`;
    if (!l) throw notFound();
    let isCarrierManager = false;
    if (l.carrier_org_id) {
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${ctx.user!.id} AND org_id = ${l.carrier_org_id} AND role IN ('gestor','proprietario')`;
      isCarrierManager = !!m;
    }
    if (l.driver_user_id !== ctx.user!.id && !isCarrierManager && !ctx.user!.is_admin) throw forbidden();
    await sql`SELECT freight_cancel_load(${id}, ${v.optStr(b.motivo, 'motivo', 200) ?? 'Cancelada pelo motorista'}, 'motorista', ${ctx.user!.id})`;
    await notify({ orgId: l.contractor_org_id, kind: 'carga_cancelada', severity: 'alerta', title: `Carga ${l.code} cancelada`,
      body: b.motivo ?? '', link: `/fretes/${l.order_id}` });
    publish('public', { type: 'freight_updated', id: l.order_id });
    return { ok: true };
  });
}

/** Notificações após uma entrega (chamado pela API declarada e pela telemetria). */
export async function afterDelivery(loadId: string, result: any) {
  const [l] = await sql`
    SELECT l.code, l.driver_user_id, l.carrier_org_id, l.quantity::float8, l.verification_status, o.contractor_org_id, o.id AS order_id,
           o.code AS order_code, o.destination_facility_id, p.name AS product, fd.org_id AS dest_org, fd.name AS dest_name, u.name AS driver
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
      JOIN facilities fd ON fd.id = o.destination_facility_id JOIN users u ON u.id = l.driver_user_id WHERE l.id = ${loadId}`;
  if (!result?.ok) {
    await notify({ userId: l.driver_user_id, kind: 'descarga_bloqueada', severity: 'alerta', title: `Descarga da carga ${l.code} em espera`,
      body: String(result?.motivo ?? '').replace(/^[A-Z_]+: /, ''), link: `/motorista` });
    await notify({ orgId: l.dest_org, kind: 'descarga_bloqueada', severity: 'critico', title: `Caminhão aguardando descarga em ${l.dest_name}`,
      body: String(result?.motivo ?? '').replace(/^[A-Z_]+: /, ''), dedupeKey: `descarga_bloq:${loadId}` });
    return;
  }
  const net = num(result.liquido_cents) / 100;
  await notify({ userId: l.driver_user_id, kind: 'entrega_paga', severity: 'sucesso',
    title: `Entrega ${l.code} concluída — ${net.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} ONC`,
    body: l.carrier_org_id ? `Comissão: ${(num(result.comissao_cents) / 100).toFixed(2)} ONC` : `Verificação: ${l.verification_status}`, link: '/motorista' });
  await notify({ orgId: l.contractor_org_id, kind: 'entrega_concluida', severity: 'sucesso',
    title: `${l.driver} entregou ${(l.quantity / 1000).toFixed(1)} t de ${l.product}`, body: `Frete ${l.order_code} · ${l.verification_status}`,
    link: `/fretes/${l.order_id}`, discord: 'entregas' });
  if (l.dest_org !== l.contractor_org_id) {
    await notify({ orgId: l.dest_org, kind: 'recebimento', severity: 'info', title: `${l.product} recebido em ${l.dest_name}`,
      body: `${(l.quantity / 1000).toFixed(1)} t · carga ${l.code}` });
  }
  publish('public', { type: 'freight_updated', id: l.order_id });
}

setAfterDelivery(afterDelivery);
