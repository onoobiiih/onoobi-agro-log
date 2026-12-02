// Mercado, clima, notificações e dashboard geral.
import { requireOrg } from '../auth';
import { audit } from '../audit';
import { sql, num } from '../db';
import { badRequest, notFound } from '../errors';
import { v, type Router } from '../http';
import { getWeather, isRealMode } from '../services/weather';

const QUOTE_KINDS = ['integracao_real', 'importacao_oficial', 'admin', 'simulado'] as const;

function parseCsv(text: string): string[][] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const sep = (lines[0]?.match(/;/g)?.length ?? 0) >= (lines[0]?.match(/,/g)?.length ?? 0) ? ';' : ',';
  return lines.map((l) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, '')));
}

export function registerInfo(r: Router) {
  // ---------------- Mercado ----------------
  r.get('/api/market', 'user', async () => {
    const products = await sql`
      SELECT p.id, p.code, p.name, p.category, p.unit, p.current_price::float8 AS price, p.ref_price::float8,
             p.attributes->>'saca_kg' AS saca_kg,
             (SELECT price FROM product_price_history h WHERE h.product_id = p.id AND h.sim_at <= sim_now() - interval '1 day' ORDER BY sim_at DESC LIMIT 1)::float8 AS p1d,
             (SELECT price FROM product_price_history h WHERE h.product_id = p.id AND h.sim_at <= sim_now() - interval '7 days' ORDER BY sim_at DESC LIMIT 1)::float8 AS p7d,
             (SELECT price FROM product_price_history h WHERE h.product_id = p.id AND h.sim_at <= sim_now() - interval '30 days' ORDER BY sim_at DESC LIMIT 1)::float8 AS p30d,
             (SELECT MAX(sim_at) FROM product_price_history h WHERE h.product_id = p.id) AS updated_sim
        FROM products p WHERE p.active AND p.category <> 'maquina' ORDER BY p.category, p.name`;
    const pct = (now: number, then: number | null) => (then ? Math.round(((now - then) / then) * 10000) / 100 : null);
    const quotes = await sql`
      SELECT DISTINCT ON (label) id, label, market_place, value::float8, unit, currency, source, kind, reference_date, collected_at, note, is_demo
        FROM market_quotes ORDER BY label, reference_date DESC, collected_at DESC`;
    const [freight] = await sql`
      SELECT COALESCE(AVG(price_per_t_cents / 100.0 / NULLIF(distance_km, 0)), 0)::float8 AS onc_t_km,
             COALESCE(AVG(price_per_t_cents / 100.0), 0)::float8 AS onc_t, COUNT(*)::int AS amostras
        FROM freight_orders WHERE sim_created_at > sim_now() - interval '30 days'`;
    return {
      moeda: 'ONC (virtual)',
      produtos: products.map((p: any) => ({ ...p, var_1d: pct(p.price, p.p1d), var_7d: pct(p.price, p.p7d), var_30d: pct(p.price, p.p30d),
        origem: 'Economia virtual ONOOBI (oferta e demanda)' })),
      cotacoes: quotes,
      frete_referencia: { ...freight, origem: 'Média das ordens de frete dos últimos 30 dias simulados' },
      aviso: 'Preços em ONC são virtuais. Cotações reais só aparecem quando cadastradas/importadas, sempre com fonte, praça, unidade e data.',
    };
  });

  r.get('/api/market/history/:productId', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.productId, 'produto');
    const days = Math.min(365, Number(ctx.query.get('dias') ?? 90));
    return sql`SELECT sim_at, price::float8, source FROM product_price_history
                WHERE product_id = ${id} AND sim_at >= sim_now() - make_interval(days => ${days}) ORDER BY sim_at`;
  });

  r.get('/api/market/quotes/:label', 'user', (ctx) => sql`
    SELECT value::float8, unit, source, kind, reference_date FROM market_quotes WHERE label = ${ctx.params.label} ORDER BY reference_date LIMIT 500`);

  r.post('/api/admin/market/quotes', 'admin', async (ctx) => {
    const b = await ctx.body();
    const kind = v.oneOf(b.kind ?? 'admin', 'natureza', QUOTE_KINDS);
    const [q] = await sql`
      INSERT INTO market_quotes (product_id, label, market_place, value, unit, currency, source, kind, reference_date, note, created_by)
      VALUES (${v.optUuid(b.product_id, 'produto')}, ${v.str(b.label, 'rótulo', 2, 80)}, ${v.optStr(b.market_place, 'praça', 80)},
              ${v.num(b.value, 'valor', 0)}, ${v.str(b.unit, 'unidade', 1, 30)}, ${v.oneOf(b.currency ?? 'BRL', 'moeda', ['BRL', 'USD', 'ONC'] as const)},
              ${v.str(b.source, 'fonte', 2, 60)}, ${kind}, ${v.str(b.reference_date, 'data de referência', 8, 10)}::date,
              ${v.optStr(b.note, 'observação', 300)}, ${ctx.user!.id})
      RETURNING id`;
    await audit(ctx.user!.id, 'cotacao', 'market_quotes', q.id, null, b, ctx.ip);
    return q;
  });

  // Importação de planilha (CSV): data;rotulo;praca;valor;unidade;produto_codigo
  r.post('/api/admin/market/import', 'admin', async (ctx) => {
    const b = await ctx.body();
    const source = v.str(b.source, 'fonte', 2, 60);
    const kind = v.oneOf(b.kind ?? 'importacao_oficial', 'natureza', QUOTE_KINDS);
    const rows = parseCsv(v.str(b.csv, 'csv', 10, 400_000));
    const header = rows[0].map((h) => h.toLowerCase());
    const idx = (n: string) => header.indexOf(n);
    for (const col of ['data', 'rotulo', 'valor', 'unidade']) if (idx(col) < 0) throw badRequest(`Coluna obrigatória ausente: ${col}`);
    const products = Object.fromEntries((await sql`SELECT code, id FROM products`).map((p: any) => [p.code, p.id]));
    let ok = 0;
    const errors: string[] = [];
    for (const [i, row] of rows.slice(1).entries()) {
      try {
        const rawDate = row[idx('data')];
        const date = /^\d{2}\/\d{2}\/\d{4}$/.test(rawDate) ? rawDate.split('/').reverse().join('-') : rawDate;
        const value = Number(row[idx('valor')].replace(/\./g, '').replace(',', '.'));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) throw new Error('data ou valor inválido');
        await sql`INSERT INTO market_quotes (product_id, label, market_place, value, unit, source, kind, reference_date, created_by)
                  VALUES (${products[row[idx('produto_codigo')] ?? ''] ?? null}, ${row[idx('rotulo')]}, ${idx('praca') >= 0 ? row[idx('praca')] : null},
                          ${value}, ${row[idx('unidade')]}, ${source}, ${kind}, ${date}::date, ${ctx.user!.id})`;
        ok++;
      } catch (e) {
        errors.push(`linha ${i + 2}: ${(e as Error).message}`);
      }
    }
    await audit(ctx.user!.id, 'importar_cotacoes', 'market_quotes', null, null, { source, kind, ok, erros: errors.length }, ctx.ip);
    return { importadas: ok, erros: errors.slice(0, 50) };
  });

  // ---------------- Clima ----------------
  r.get('/api/weather/property/:id', 'user', async (ctx) => {
    const [p] = await sql`SELECT p.org_id, p.tenant_org_id, p.lat::float8, p.lon::float8, p.name, c.name AS city, c.uf FROM properties p JOIN cities c ON c.id = p.city_id WHERE p.id = ${v.uuid(ctx.params.id, 'propriedade')}`;
    if (!p) throw notFound();
    await requireOrg(ctx.user, p.org_id).catch(async (e) => { if (!p.tenant_org_id) throw e; await requireOrg(ctx.user, p.tenant_org_id); });
    const fields = await sql`SELECT name, soil_moisture_pct::float8 AS moisture FROM fields WHERE property_id = ${ctx.params.id} ORDER BY name`;
    const forceReal = ctx.query.get('real') === '1';
    return { local: `${p.city}/${p.uf}`, propriedade: p.name, ...(await getWeather(p.lat, p.lon, forceReal)), usado_pela_simulacao: !forceReal || (await isRealMode()),
             umidade_solo_estimada: { origem: 'Estimativa do balanço hídrico ONOOBI', talhoes: fields } };
  });
  r.get('/api/weather/city/:id', 'user', async (ctx) => {
    const [c] = await sql`SELECT name, uf, lat::float8, lon::float8 FROM cities WHERE id = ${v.uuid(ctx.params.id, 'cidade')}`;
    if (!c) throw notFound();
    return { local: `${c.name}/${c.uf}`, ...(await getWeather(c.lat, c.lon, ctx.query.get('real') === '1')) };
  });
  r.get('/api/weather/mode', 'user', async () => ({ real: await isRealMode() }));

  // ---------------- Notificações ----------------
  r.get('/api/notifications', 'user', async (ctx) => {
    const unread = ctx.query.get('nao_lidas') === '1';
    return sql`
      SELECT n.id, n.kind, n.severity, n.title, n.body, n.link, n.data, n.created_at, n.read_at, o.name AS org
        FROM notifications n LEFT JOIN organizations o ON o.id = n.org_id
       WHERE (n.user_id = ${ctx.user!.id} OR n.org_id IN (SELECT org_id FROM memberships WHERE user_id = ${ctx.user!.id}))
         ${unread ? sql`AND n.read_at IS NULL` : sql``}
       ORDER BY n.created_at DESC LIMIT 100`;
  });
  r.post('/api/notifications/read', 'user', async (ctx) => {
    const b = await ctx.body();
    const ids: string[] = Array.isArray(b.ids) ? b.ids.map((x: unknown) => v.uuid(x, 'id')) : [];
    await sql`
      UPDATE notifications SET read_at = now()
       WHERE read_at IS NULL AND (user_id = ${ctx.user!.id} OR org_id IN (SELECT org_id FROM memberships WHERE user_id = ${ctx.user!.id}))
         ${ids.length ? sql`AND id IN ${sql(ids)}` : sql``}`;
    return { ok: true };
  });

  // ---------------- Dashboard ----------------
  r.get('/api/dashboard', 'user', async () => {
    const [k] = await sql`
      SELECT
        (SELECT COALESCE(SUM(harvested_qty), 0) FROM plantings WHERE status = 'colhida')::float8 AS producao_kg,
        (SELECT COALESCE(SUM(l.quantity * p.density_kg_per_unit), 0) FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
           JOIN products p ON p.id = o.product_id WHERE l.status = 'entregue')::float8 AS transportado_kg,
        (SELECT COUNT(*) FROM telemetry_state WHERE updated_at > now() - interval '2 minutes')::int AS motoristas_online,
        (SELECT COUNT(DISTINCT driver_user_id) FROM freight_loads WHERE status NOT IN ('entregue','cancelado'))::int AS motoristas_com_frete,
        (SELECT COUNT(*) FROM freight_loads WHERE status IN ('em_transito','em_descanso','em_fiscalizacao'))::int AS caminhoes_em_transito,
        (SELECT COUNT(*) FROM organizations WHERE type = 'fazenda' AND NOT is_npc)::int AS fazendas,
        (SELECT COALESCE(SUM(f.area_ha), 0) FROM fields f JOIN plantings pl ON pl.field_id = f.id AND pl.status = 'ativa')::float8 AS ha_cultivados,
        (SELECT COALESCE(SUM(f.area_ha), 0) FROM fields f JOIN plantings pl ON pl.field_id = f.id AND pl.status = 'colhida')::float8 AS ha_colhidos,
        (SELECT COALESCE(SUM(capacity), 0) FROM facilities WHERE type IN ('silo','armazem') AND NOT infinite_sink)::float8 AS capacidade_silos_kg,
        (SELECT COALESCE(SUM(facility_usage(id)), 0) FROM facilities WHERE type IN ('silo','armazem') AND NOT infinite_sink)::float8 AS ocupacao_silos_kg,
        (SELECT COALESCE(SUM(produced_qty), 0) FROM production_orders)::float8 AS producao_industrial_kg,
        (SELECT COUNT(*) FROM freight_orders WHERE status = 'aberto')::int AS fretes_disponiveis,
        (SELECT COUNT(*) FROM freight_loads WHERE status = 'entregue')::int AS cargas_entregues,
        (SELECT COUNT(*) FROM freight_orders WHERE status = 'concluido')::int AS fretes_concluidos,
        (SELECT COALESCE(SUM(abs(p.amount_cents)), 0) / 2 FROM postings p JOIN journal_entries e ON e.id = p.entry_id
           WHERE e.sim_at > sim_now() - interval '7 days')::float8 AS movimentacao_7d_cents,
        (SELECT COUNT(*) FROM trade_orders WHERE status IN ('aguardando_transporte','em_transporte'))::int AS contratos_ativos,
        (SELECT COUNT(*) FROM production_orders WHERE status = 'em_producao')::int AS producoes_ativas`;
    const estoque = await sql`
      SELECT p.category, SUM(l.quantity * p.density_kg_per_unit)::float8 / 1000 AS toneladas
        FROM stock_lots l JOIN products p ON p.id = l.product_id JOIN facilities f ON f.id = l.facility_id
       WHERE NOT f.infinite_sink AND l.quantity > 0 GROUP BY p.category ORDER BY 2 DESC`;
    const cotacoes = await sql`SELECT code, name, unit, current_price::float8 AS price, attributes->>'saca_kg' AS saca_kg FROM products WHERE code IN ('soja','milho','trigo','sorgo','diesel_s10','ureia') ORDER BY name`;
    const ranking = await sql`
      SELECT u.name, COUNT(*)::int AS entregas, SUM(l.quantity * p.density_kg_per_unit)::float8 / 1000 AS toneladas,
             COALESCE(AVG(l.damage_pct), 0)::float8 AS avaria_media,
             CASE WHEN SUM(l.fuel_used_l) > 0 THEN (SUM(l.distance_driven_km) / SUM(l.fuel_used_l))::float8 END AS km_por_litro
        FROM freight_loads l JOIN users u ON u.id = l.driver_user_id JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
       WHERE l.status = 'entregue' GROUP BY u.name ORDER BY toneladas DESC LIMIT 10`;
    const [clock] = await sql`SELECT sim_now, time_scale::float8, paused FROM sim_clock`;
    return { indicadores: k, estoque_por_categoria: estoque, cotacoes, ranking_motoristas: ranking, relogio: clock };
  });
}
