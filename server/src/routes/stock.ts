// Silos, armazéns, estoque e comércio (compra de insumos, venda de produção).
import { requireOrg } from '../auth';
import { audit } from '../audit';
import { sql, num } from '../db';
import { badRequest, forbidden, notFound } from '../errors';
import { v, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { occupancyColor } from '../engine/silo';
import { orgOf, quoteRoute, simNow } from '../services/common';

async function facilityRows(where: any) {
  const s = await allSettings();
  const t = { amarelo: s.silos.limiar_amarelo_pct, laranja: s.silos.limiar_laranja_pct, vermelho: s.silos.limiar_vermelho_pct };
  const rows = await sql`
    SELECT f.id, f.org_id, o.name AS org_name, f.name, f.type, f.capacity::float8, f.capacity_unit, f.status, f.has_dryer, f.has_aeration,
           f.has_cleaner, f.aeration_on, f.temperature_c::float8, f.daily_in_capacity::float8, f.daily_out_capacity::float8,
           f.single_product, f.allowed_categories::text[] AS allowed_categories, f.infinite_source, f.infinite_sink, f.is_demo, c.name AS city, c.uf,
           facility_usage(f.id)::float8 AS used, facility_inbound_pending(f.id)::float8 AS inbound,
           p.name AS product_name, p.code AS product_code,
           (SELECT COALESCE(SUM(reserved), 0) FROM stock_lots WHERE facility_id = f.id)::float8 AS reserved,
           (SELECT COUNT(*) FROM stock_lots WHERE facility_id = f.id AND quantity > 0)::int AS lots,
           (SELECT COALESCE(MAX(moisture_pct), 0) FROM stock_lots WHERE facility_id = f.id AND quantity > 0)::float8 AS max_moisture,
           EXISTS (SELECT 1 FROM stock_lots WHERE facility_id = f.id AND quantity > 0 AND quality IN ('C','fora_padrao')) AS has_bad_quality,
           (SELECT COALESCE(jsonb_agg(jsonb_build_object('product', pp.name, 'code', pp.code, 'unit', pp.unit, 'qty', x.q, 'reserved', x.r)), '[]')
              FROM (SELECT product_id, SUM(quantity)::float8 AS q, SUM(reserved)::float8 AS r FROM stock_lots
                     WHERE facility_id = f.id AND quantity > 0 GROUP BY product_id) x JOIN products pp ON pp.id = x.product_id) AS products
      FROM facilities f JOIN organizations o ON o.id = f.org_id JOIN cities c ON c.id = f.city_id
      LEFT JOIN products p ON p.id = f.current_product_id
     WHERE ${where}
     ORDER BY f.type, f.name`;
  return rows.map((f: any) => {
    const pct = f.infinite_sink ? 0 : Math.round((f.used / f.capacity) * 1000) / 10;
    const critical = f.has_bad_quality || f.temperature_c > 32 || f.status !== 'operando';
    return { ...f, occupancy_pct: pct, free: Math.max(0, f.capacity - f.used), free_after_scheduled: Math.max(0, f.capacity - f.used - f.inbound),
             color: occupancyColor(pct, t, critical), critical };
  });
}

export function registerStock(r: Router) {
  r.get('/api/facilities', 'user', async (ctx) => {
    const orgId = ctx.query.get('org_id');
    if (orgId) {
      await requireOrg(ctx.user, v.uuid(orgId, 'org'));
      return facilityRows(sql`f.org_id = ${orgId}`);
    }
    if (!ctx.user!.is_admin) throw badRequest('Informe org_id');
    return facilityRows(sql`NOT f.infinite_source AND NOT f.infinite_sink`);
  });

  // Diretório mínimo para formulários (sem estoques)
  r.get('/api/facilities/directory', 'user', async (ctx) => {
    const type = ctx.query.get('type');
    return sql`
      SELECT f.id, f.name, f.type, f.org_id, o.name AS org_name, o.type AS org_type, o.is_npc, c.name AS city, c.uf,
             f.allowed_categories::text[] AS allowed_categories, f.infinite_source, f.infinite_sink, f.capacity_unit
        FROM facilities f JOIN organizations o ON o.id = f.org_id JOIN cities c ON c.id = f.city_id
       WHERE f.status = 'operando' ${type ? sql`AND f.type = ${type}::facility_type` : sql``}
       ORDER BY o.name, f.name`;
  });

  r.get('/api/facilities/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'unidade');
    const org = await orgOf('facilities', id);
    await requireOrg(ctx.user, org);
    const [f] = await facilityRows(sql`f.id = ${id}`);
    const lots = await sql`
      SELECT l.id, l.lot_code, l.quantity::float8, l.reserved::float8, (l.quantity - l.reserved)::float8 AS available,
             l.moisture_pct::float8, l.impurity_pct::float8, l.quality, l.temperature_c::float8, l.status, l.entered_sim,
             l.origin_text, o.name AS origin_org, p.name AS product, p.code AS product_code, p.unit,
             p.moisture_std_pct::float8 AS moisture_std, p.impurity_std_pct::float8 AS impurity_std
        FROM stock_lots l JOIN products p ON p.id = l.product_id LEFT JOIN organizations o ON o.id = l.origin_org_id
       WHERE l.facility_id = ${id} AND l.quantity > 0 ORDER BY l.entered_sim`;
    const movements = await sql`
      SELECT m.id, m.sim_at, m.delta::float8, m.kind, m.note, p.name AS product, p.unit, l.lot_code
        FROM stock_movements m JOIN products p ON p.id = m.product_id LEFT JOIN stock_lots l ON l.id = m.lot_id
       WHERE m.facility_id = ${id} ORDER BY m.id DESC LIMIT 80`;
    const [today] = await sql`SELECT (daily_usage_today(${id})).received_kg::float8 AS received, (daily_usage_today(${id})).shipped_kg::float8 AS shipped`;
    const queue = await sql`
      SELECT l.id, l.code, l.status, l.quantity::float8, u.name AS driver, v.plate, l.arrived_sim, l.reserved_sim,
             CASE WHEN o.destination_facility_id = ${id} THEN 'descarga' ELSE 'carga' END AS direction
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
       WHERE (o.destination_facility_id = ${id} AND l.status IN ('em_transito','em_descanso','aguardando_descarregamento','em_descarregamento'))
          OR (o.origin_facility_id = ${id} AND l.status IN ('frete_reservado','aguardando_carregamento','em_carregamento'))
       ORDER BY l.status, l.reserved_sim`;
    const history = await sql`
      SELECT date_trunc('day', sim_at) AS day, SUM(delta)::float8 AS delta FROM stock_movements
       WHERE facility_id = ${id} GROUP BY 1 ORDER BY 1 DESC LIMIT 30`;
    return { ...f, lots, movements, today, queue, history };
  });

  r.post('/api/lots/:id/process', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'lote');
    const b = await ctx.body();
    const action = v.oneOf(b.action, 'ação', ['secagem', 'limpeza', 'classificacao'] as const);
    const [l] = await sql`SELECT f.org_id FROM stock_lots l JOIN facilities f ON f.id = l.facility_id WHERE l.id = ${id}`;
    if (!l) throw notFound('Lote não encontrado');
    await requireOrg(ctx.user, l.org_id, 'operador');
    const [res] = await sql`SELECT lot_process(${id}, ${action}, ${ctx.user!.id}, ${`lote:${id}:${action}:${crypto.randomUUID()}`}) AS r`;
    publish(`org:${l.org_id}`, { type: 'stock_updated' });
    return res.r;
  });

  r.post('/api/facilities/:id/aeration', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'unidade');
    const org = await orgOf('facilities', id);
    await requireOrg(ctx.user, org, 'operador');
    const b = await ctx.body();
    const [f] = await sql`UPDATE facilities SET aeration_on = ${v.bool(b.on)} WHERE id = ${id} AND has_aeration RETURNING aeration_on`;
    if (!f) throw badRequest('Esta unidade não possui sistema de aeração');
    return f;
  });

  r.get('/api/stock', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.query.get('org_id'), 'org');
    await requireOrg(ctx.user, orgId);
    return sql`
      SELECT p.id AS product_id, p.code, p.name, p.category, p.unit, p.current_price::float8 AS price,
             SUM(l.quantity)::float8 AS quantity, SUM(l.reserved)::float8 AS reserved, SUM(l.quantity - l.reserved)::float8 AS available,
             COUNT(DISTINCT l.facility_id)::int AS facilities,
             jsonb_agg(DISTINCT jsonb_build_object('facility_id', f.id, 'facility', f.name)) AS where_stored
        FROM stock_lots l JOIN facilities f ON f.id = l.facility_id JOIN products p ON p.id = l.product_id
       WHERE f.org_id = ${orgId} AND l.quantity > 0
       GROUP BY p.id ORDER BY p.category, p.name`;
  });

  // ---------------- Comércio ----------------
  r.get('/api/trade/offers', 'user', async (ctx) => {
    const productId = v.uuid(ctx.query.get('product_id'), 'produto');
    const [p] = await sql`SELECT id, code, current_price::float8 AS price, unit FROM products WHERE id = ${productId}`;
    if (!p) throw notFound('Produto não encontrado');
    const rows = await sql`
      SELECT f.id AS facility_id, f.name AS facility, o.id AS org_id, o.name AS org, o.type, o.is_npc, c.name AS city, c.uf,
             f.infinite_source, o.settings,
             CASE WHEN f.infinite_source THEN NULL ELSE stock_available(f.id, ${productId})::float8 END AS available
        FROM facilities f JOIN organizations o ON o.id = f.org_id JOIN cities c ON c.id = f.city_id
       WHERE f.status = 'operando' AND o.status = 'ativa'
         AND ((f.infinite_source AND (o.settings->'produtos') ? ${p.code})
           OR (o.type IN ('cooperativa','fornecedor','industria') AND NOT f.infinite_source AND stock_available(f.id, ${productId}) > 0))`;
    return rows.map((x: any) => {
      const margin = x.is_npc ? num(x.settings?.margem_pct ?? 0) : num(x.settings?.margem_venda_pct ?? 5);
      return { ...x, settings: undefined, unit_price: Math.round(p.price * (1 + margin / 100) * 10000) / 10000, unit: p.unit };
    });
  });

  r.get('/api/trade/buyers', 'user', async (ctx) => {
    const productId = v.uuid(ctx.query.get('product_id'), 'produto');
    const sellerOrg = v.uuid(ctx.query.get('seller_org_id'), 'vendedor');
    const [p] = await sql`SELECT code, current_price::float8 AS price, category FROM products WHERE id = ${productId}`;
    const [seller] = await sql`SELECT parent_id FROM organizations WHERE id = ${sellerOrg}`;
    const rows = await sql`
      SELECT f.id AS facility_id, f.name AS facility, o.id AS org_id, o.name AS org, o.type, o.is_npc, c.name AS city, c.uf, o.settings,
             f.infinite_sink, (f.capacity - facility_usage(f.id) - facility_inbound_pending(f.id))::float8 AS free
        FROM facilities f JOIN organizations o ON o.id = f.org_id JOIN cities c ON c.id = f.city_id
       WHERE f.status = 'operando' AND o.id <> ${sellerOrg}
         AND ((o.is_npc AND f.infinite_sink AND (o.settings->'compra') ? ${p.code})
           OR (o.id = ${seller?.parent_id ?? null} AND f.type IN ('silo','armazem') AND (f.allowed_categories IS NULL OR ${p.category}::product_category = ANY (f.allowed_categories))
               AND (f.current_product_id IS NULL OR f.current_product_id = ${productId})))`;
    return rows.map((x: any) => {
      const discount = x.is_npc ? num(x.settings?.desconto_pct ?? 0) : num(x.settings?.desconto_cooperado_pct ?? 2);
      return { ...x, settings: undefined, unit_price: Math.round(p.price * (1 - discount / 100) * 10000) / 10000 };
    });
  });

  async function createTrade(ctx: any, kind: 'compra_insumo' | 'venda_producao') {
    const b = await ctx.body();
    const origin = v.uuid(b.origin_facility_id, 'origem');
    const dest = v.uuid(b.destination_facility_id, 'destino');
    const product = v.uuid(b.product_id, 'produto');
    const qty = v.num(b.qty, 'quantidade', 1, 1e9);
    const [fo] = await sql`SELECT f.org_id, o.is_npc, o.settings, o.type FROM facilities f JOIN organizations o ON o.id = f.org_id WHERE f.id = ${origin}`;
    const [fd] = await sql`SELECT f.org_id, o.is_npc, o.settings, o.type FROM facilities f JOIN organizations o ON o.id = f.org_id WHERE f.id = ${dest}`;
    if (!fo || !fd) throw notFound('Unidade não encontrada');
    const actingOrg = kind === 'compra_insumo' ? fd.org_id : fo.org_id;
    await requireOrg(ctx.user, actingOrg, 'gestor');
    const [p] = await sql`SELECT code, current_price::float8 AS price, name FROM products WHERE id = ${product}`;
    let unitPrice: number;
    if (kind === 'compra_insumo') {
      const margin = fo.is_npc ? num(fo.settings?.margem_pct ?? 0) : num(fo.settings?.margem_venda_pct ?? 5);
      unitPrice = p.price * (1 + margin / 100);
    } else {
      const [seller] = await sql`SELECT parent_id FROM organizations WHERE id = ${fo.org_id}`;
      if (!fd.is_npc && seller.parent_id !== fd.org_id) throw forbidden('Venda permitida para compradores automatizados ou para a sua cooperativa');
      if (fd.is_npc && !(fd.settings?.compra ?? []).includes(p.code)) throw badRequest('Este comprador não compra este produto');
      const discount = fd.is_npc ? num(fd.settings?.desconto_pct ?? 0) : num(fd.settings?.desconto_cooperado_pct ?? 2);
      unitPrice = p.price * (1 - discount / 100);
    }
    unitPrice = Math.round(unitPrice * 10000) / 10000;
    const quote = await quoteRoute(origin, dest, product, qty);
    const days = v.num(b.deadline_days ?? 10, 'prazo', 1, 90);
    const deadline = new Date((await simNow()).getTime() + days * 86_400_000);
    const priority = v.oneOf(b.priority ?? 'normal', 'prioridade', ['normal', 'alta', 'urgente'] as const);
    const freightPayer = kind === 'compra_insumo' ? fd.org_id : fo.org_id;
    const [t] = await sql`
      SELECT trade_create(${kind}, ${fd.org_id}, ${fo.org_id}, ${product}, ${qty}::numeric, ${unitPrice}::numeric, ${origin}, ${dest}, ${freightPayer},
             ${quote.price_per_t_cents}::bigint, ${quote.distance_km}::numeric, ${{ ...quote.quote, config: quote.config, distancia_origem: 'estimada' }}::jsonb,
             ${deadline.toISOString()}::timestamptz, ${priority}, ${ctx.user!.id}, ${v.optStr(b.request_key, 'chave', 120)}) AS id`;
    const [trade] = await sql`
      SELECT t.*, t.quantity::float8, t.unit_price::float8, t.total_cents::float8, o.code AS freight_code, o.id AS freight_id,
             o.price_per_t_cents::float8, o.escrow_total_cents::float8 AS freight_total_cents
        FROM trade_orders t JOIN freight_orders o ON o.id = t.freight_order_id WHERE t.id = ${t.id}`;
    await audit(ctx.user!.id, kind, 'trade_orders', t.id, null, { qty, unitPrice, product: p.code }, ctx.ip);
    await notify({ orgId: actingOrg, kind, severity: 'info',
      title: `${kind === 'compra_insumo' ? 'Compra' : 'Venda'} ${trade.code}: ${p.name} aguardando transporte`,
      body: `Frete ${trade.freight_code} publicado na central (${quote.distance_km} km estimados)`, link: `/fretes/${trade.freight_id}`,
      discord: 'fretes' });
    publish('public', { type: 'freight_created', id: trade.freight_id });
    return trade;
  }
  r.post('/api/trade/buy', 'user', (ctx) => createTrade(ctx, 'compra_insumo'));
  r.post('/api/trade/sell', 'user', (ctx) => createTrade(ctx, 'venda_producao'));

  r.get('/api/trade', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.query.get('org_id'), 'org');
    await requireOrg(ctx.user, orgId);
    return sql`
      SELECT t.id, t.code, t.kind, t.status, t.quantity::float8, t.delivered_qty::float8, t.unit_price::float8, t.total_cents::float8,
             t.escrow_remaining_cents::float8, t.sim_created_at, p.name AS product, p.unit, b.name AS buyer, s.name AS seller,
             o.code AS freight_code, o.id AS freight_id, o.status AS freight_status,
             CASE WHEN t.buyer_org_id = ${orgId} THEN 'compra' ELSE 'venda' END AS side
        FROM trade_orders t JOIN products p ON p.id = t.product_id JOIN organizations b ON b.id = t.buyer_org_id
        JOIN organizations s ON s.id = t.seller_org_id LEFT JOIN freight_orders o ON o.id = t.freight_order_id
       WHERE t.buyer_org_id = ${orgId} OR t.seller_org_id = ${orgId}
       ORDER BY t.created_at DESC LIMIT 200`;
  });
}
