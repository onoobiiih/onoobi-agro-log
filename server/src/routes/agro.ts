// Agribusiness Expansion — monitoramento agronômico, ficha da propriedade, mercado imobiliário rural e arrendamento.
import { audit } from '../audit';
import { requireOrg } from '../auth';
import { sql, type Db } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { v, type Router } from '../http';
import { notify } from '../notify';
import { allSettings } from '../settings';
import { farmAgronomy } from '../services/agronomist';
import { ensureBaseDocuments } from '../services/documents';
import { issueMatricula } from '../services/farmstart';

const simNowOf = async (db: Db = sql): Promise<Date> => (await db`SELECT sim_now() AS t`)[0].t;

/** Valor patrimonial (virtual) da propriedade: área cultivável × preço/ha pela fertilidade, com ajuste de pH e compactação. */
export async function propertyValue(propertyId: string, db: Db = sql): Promise<{ valor_cents: number; area_cultivavel: number; base_ha: number }> {
  const s = (await allSettings()).produtor ?? {};
  const pmin = Number(s.terra_preco_ha_min_onc ?? 9000), pmax = Number(s.terra_preco_ha_max_onc ?? 24000);
  const [r] = await db`SELECT COALESCE(SUM(area_ha), 0)::float8 AS area, COALESCE(AVG(fertility), 60)::float8 AS fert, COALESCE(AVG(ph), 5.5)::float8 AS ph,
                              COALESCE(AVG(compaction), 30)::float8 AS comp FROM fields WHERE property_id = ${propertyId}`;
  let base = pmin + (pmax - pmin) * Math.max(0, Math.min(1, (r.fert - 40) / 40));
  if (r.ph >= 5.5) base *= 1.08;
  if (r.comp > 60) base *= 0.92;
  base = Math.round(base / 100) * 100;
  return { valor_cents: Math.round(base * r.area) * 100, area_cultivavel: r.area, base_ha: base };
}

/** Garante a organização do banco que recompra terras e as revende no mercado. */
async function bankLandOrg(db: Db): Promise<string> {
  const [b] = await db`SELECT id FROM organizations WHERE is_npc AND type = 'banco' AND name = 'ONOOBI BANK — imóveis rurais' LIMIT 1`;
  if (b) return b.id;
  const [c] = await db`SELECT id FROM cities WHERE name = 'Cuiabá' LIMIT 1`;
  const [o] = await db`INSERT INTO organizations (type, name, city_id, is_npc) VALUES ('banco', 'ONOOBI BANK — imóveis rurais', ${c?.id ?? null}, true) RETURNING id`;
  return o.id;
}

const LISTING_COLS = sql`l.id, l.kind, l.price_cents::float8, l.rent_cents::float8, l.period_days, l.periods, l.description, l.status, l.created_at,
  l.property_id, p.name AS property, c.name AS city, c.uf, c.region, l.seller_org_id, so.name AS seller, so.is_npc AS seller_npc,
  (SELECT COALESCE(SUM(area_ha), 0)::float8 FROM fields f WHERE f.property_id = p.id) AS area_ha,
  (SELECT COUNT(*)::int FROM fields f WHERE f.property_id = p.id) AS talhoes,
  (SELECT COALESCE(AVG(fertility), 0)::float8 FROM fields f WHERE f.property_id = p.id) AS fertilidade,
  (SELECT COALESCE(AVG(ph), 0)::float8 FROM fields f WHERE f.property_id = p.id) AS ph`;

export function registerAgro(r: Router) {
  // ---------------- produção da fazenda (colheitas reais e estimativa das lavouras em andamento) ----------------
  r.get('/api/farms/:orgId/producao', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'fazenda');
    await requireOrg(ctx.user, orgId);
    const colheitas = await sql`
      SELECT pl.id, f.name AS talhao, cr.name AS cultura, f.area_ha::float8 AS area_ha, pl.harvested_qty::float8 AS kg, pl.harvested_sim,
             CASE WHEN f.area_ha > 0 THEN round((pl.harvested_qty / 1000 / f.area_ha)::numeric, 2)::float8 END AS t_ha
        FROM plantings pl JOIN fields f ON f.id = pl.field_id JOIN properties p ON p.id = f.property_id JOIN crops cr ON cr.id = pl.crop_id
       WHERE p.org_id = ${orgId} AND pl.status = 'colhida' ORDER BY pl.harvested_sim DESC NULLS LAST LIMIT 30`;
    const ativas = await sql`
      SELECT pl.id, f.name AS talhao, cr.name AS cultura, f.area_ha::float8 AS area_ha, pl.stage, pl.progress_pct::float8 AS progresso, pl.expected_yield_t_ha::float8 AS t_ha_estimado,
             CASE WHEN pl.expected_yield_t_ha IS NOT NULL THEN round((pl.expected_yield_t_ha * f.area_ha)::numeric, 1)::float8 END AS t_estimadas
        FROM plantings pl JOIN fields f ON f.id = pl.field_id JOIN properties p ON p.id = f.property_id JOIN crops cr ON cr.id = pl.crop_id
       WHERE p.org_id = ${orgId} AND pl.status = 'ativa' ORDER BY f.name`;
    const porCultura = await sql`
      SELECT cr.name AS cultura, COALESCE(SUM(pl.harvested_qty), 0)::float8 / 1000 AS t, COUNT(*)::int AS colheitas
        FROM plantings pl JOIN fields f ON f.id = pl.field_id JOIN properties p ON p.id = f.property_id JOIN crops cr ON cr.id = pl.crop_id
       WHERE p.org_id = ${orgId} AND pl.status = 'colhida' GROUP BY cr.name ORDER BY t DESC`;
    return { colheitas, ativas, por_cultura: porCultura, origem: 'Simulação agronômica do ONOOBI (clima, solo e manejo); valores estimados quando a lavoura ainda não foi colhida.' };
  });

  // ---------------- equipe (funcionários) de uma organização ----------------
  r.get('/api/orgs/:id/equipe', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.id, 'organização');
    await requireOrg(ctx.user, orgId);
    return sql`SELECT m.user_id, u.name, m.role::text AS role, m.created_at, (u.last_seen_at > now() - interval '15 minutes') AS online
                 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ${orgId} ORDER BY m.role, u.name`;
  });
  r.post('/api/orgs/:id/equipe', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.id, 'organização');
    await requireOrg(ctx.user, orgId, 'gestor');
    const b = await ctx.body();
    const role = v.oneOf(b.role ?? 'operador', 'função', ['gestor', 'operador', 'visualizador', 'motorista'] as const);
    const email = v.str(b.email, 'e-mail', 3, 200).toLowerCase();
    const [u] = await sql`SELECT id, name FROM users WHERE lower(email) = ${email} AND status = 'ativo'`;
    if (!u) throw notFound('Nenhuma conta ativa com este e-mail. A pessoa precisa se cadastrar no app primeiro.');
    const [ex] = await sql`SELECT role FROM memberships WHERE user_id = ${u.id} AND org_id = ${orgId}`;
    if (ex) throw conflict(`${u.name} já faz parte da equipe (${ex.role})`);
    await sql`INSERT INTO memberships (user_id, org_id, role) VALUES (${u.id}, ${orgId}, ${role}::member_role)`;
    await audit(ctx.user!.id, 'equipe_adicionar', 'memberships', u.id, null, { org_id: orgId, role }, ctx.ip);
    await notify({ userId: u.id, kind: 'equipe', title: 'Você entrou numa equipe', body: `Função: ${role}`, link: '/' });
    return { ok: true, user_id: u.id, name: u.name, role };
  });
  r.put('/api/orgs/:id/equipe/:userId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.id, 'organização'), uid = v.uuid(ctx.params.userId, 'pessoa');
    await requireOrg(ctx.user, orgId, 'proprietario');
    const b = await ctx.body();
    const role = v.oneOf(b.role, 'função', ['gestor', 'operador', 'visualizador', 'motorista'] as const);
    const [m] = await sql`SELECT role FROM memberships WHERE user_id = ${uid} AND org_id = ${orgId}`;
    if (!m) throw notFound();
    if (m.role === 'proprietario') throw forbidden('O proprietário não muda de função por aqui');
    await sql`UPDATE memberships SET role = ${role}::member_role WHERE user_id = ${uid} AND org_id = ${orgId}`;
    await audit(ctx.user!.id, 'equipe_funcao', 'memberships', uid, { role: m.role }, { role }, ctx.ip);
    return { ok: true };
  });
  r.del('/api/orgs/:id/equipe/:userId', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.id, 'organização'), uid = v.uuid(ctx.params.userId, 'pessoa');
    await requireOrg(ctx.user, orgId, 'gestor');
    const [m] = await sql`SELECT role FROM memberships WHERE user_id = ${uid} AND org_id = ${orgId}`;
    if (!m) throw notFound();
    if (m.role === 'proprietario') throw forbidden('O proprietário não pode ser removido da equipe');
    const [busy] = await sql`SELECT 1 FROM freight_loads WHERE driver_user_id = ${uid} AND carrier_org_id = ${orgId} AND status NOT IN ('entregue','cancelado') LIMIT 1`;
    if (busy) throw conflict('Esta pessoa tem uma carga em andamento pela empresa');
    await sql`DELETE FROM memberships WHERE user_id = ${uid} AND org_id = ${orgId}`;
    await audit(ctx.user!.id, 'equipe_remover', 'memberships', uid, { role: m.role, org_id: orgId }, null, ctx.ip);
    return { ok: true };
  });

  // ------------------------------------------------------------------ monitoramento e assistente agronômico
  r.get('/api/farms/:orgId/agronomia', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.params.orgId, 'fazenda');
    await requireOrg(ctx.user, orgId);
    return farmAgronomy(orgId, await simNowOf());
  });

  // ------------------------------------------------------------------ ficha da propriedade
  r.get('/api/properties/:id/ficha', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'propriedade');
    const [p] = await sql`
      SELECT p.id, p.name, p.org_id, p.tenant_org_id, p.cedida, p.purchase_cents::float8, p.width_m::float8, p.height_m::float8, p.lat::float8, p.lon::float8, p.created_at,
             c.name AS city, c.uf, c.region, o.name AS owner, t.name AS tenant
        FROM properties p JOIN cities c ON c.id = p.city_id JOIN organizations o ON o.id = p.org_id LEFT JOIN organizations t ON t.id = p.tenant_org_id WHERE p.id = ${id}`;
    if (!p) throw notFound('Propriedade não encontrada');
    const role = await requireOrg(ctx.user, p.org_id).catch(async (e) => { if (!p.tenant_org_id) throw e; await requireOrg(ctx.user, p.tenant_org_id); return 'arrendatario'; });
    const fields = await sql`
      SELECT id, name, area_ha::float8, state::text AS state, fertility::float8, soil_moisture_pct::float8 AS moisture, ph::float8, n_kg_ha::float8 AS n, p_mg_dm3::float8 AS p,
             k_mg_dm3::float8 AS k, organic_matter_pct::float8 AS mo, compaction::float8, soil_type, crop_history FROM fields WHERE property_id = ${id} ORDER BY name`;
    const avg = (k: string) => (fields.length ? fields.reduce((s: number, f: any) => s + Number(f[k] ?? 0) * f.area_ha, 0) / Math.max(1, fields.reduce((s: number, f: any) => s + f.area_ha, 0)) : null);
    const history = fields.flatMap((f: any) => (f.crop_history ?? []).map((h: any) => ({ talhao: f.name, ...h }))).sort((a: any, b: any) => String(b.colhido).localeCompare(String(a.colhido)));
    const operator = p.tenant_org_id ?? p.org_id;
    const infra = await sql`SELECT f.id, f.name, f.type::text AS type, f.capacity::float8, f.capacity_unit, facility_usage(f.id)::float8 AS used FROM facilities f
                             WHERE f.org_id = ${operator} AND f.type IN ('silo','armazem','deposito_insumos','tanque_diesel','patio') ORDER BY f.type, f.name`;
    const [mach] = await sql`SELECT COUNT(*)::int AS n FROM machines WHERE org_id = ${operator}`;
    const value = await propertyValue(id);
    const [listing] = await sql`SELECT ${LISTING_COLS} FROM property_listings l JOIN properties p ON p.id = l.property_id JOIN cities c ON c.id = p.city_id
                                JOIN organizations so ON so.id = l.seller_org_id WHERE l.property_id = ${id} AND l.status = 'ativo'`;
    const [lease] = await sql`SELECT id, rent_cents::float8, period_days, periods_total, periods_paid, started_sim, next_due_sim, status, owner_org_id, tenant_org_id
                                FROM property_leases WHERE property_id = ${id} AND status = 'ativo'`;
    const s = (await allSettings()).imoveis ?? {};
    const ph = avg('ph');
    return {
      ...p, papel: role, posse: p.tenant_org_id ? (role === 'arrendatario' ? 'arrendada_de_terceiro' : 'arrendada_a_terceiro') : 'propria',
      area_total_ha: Math.round((p.width_m * p.height_m) / 100) / 100, area_cultivavel_ha: value.area_cultivavel, talhoes: fields.length,
      valor_patrimonial_cents: value.valor_cents, preco_ha_referencia: value.base_ha, recompra_banco_cents: p.cedida ? 0 : Math.round(value.valor_cents * Number(s.recompra_banco_pct ?? 80) / 100),
      solo: { fertilidade: avg('fertility'), umidade: avg('moisture'), ph, n: avg('n'), p: avg('p'), k: avg('k'), mo: avg('mo'), compactacao: avg('compaction'),
              calagem_t: ph != null && ph < 5.5 ? Math.round(Math.max(0.5, (6 - ph) * 2.2) * value.area_cultivavel * 10) / 10 : 0 },
      fields, historico: history.slice(0, 40),
      produtividade_media_t_ha: history.length ? Math.round((history.reduce((s2: number, h: any) => s2 + Number(h.produtividade_t_ha ?? 0), 0) / history.length) * 100) / 100 : null,
      infraestrutura: { unidades: infra, maquinas: mach.n }, anuncio: listing ?? null, arrendamento: lease ?? null,
      aviso: 'Valores virtuais (ONC), calculados pelo jogo a partir da área, fertilidade e correção do solo. Sem relação com preços reais de terra.',
    };
  });

  // ------------------------------------------------------------------ mercado imobiliário
  r.get('/api/imoveis', 'user', async () => sql`
    SELECT ${LISTING_COLS} FROM property_listings l JOIN properties p ON p.id = l.property_id JOIN cities c ON c.id = p.city_id
      JOIN organizations so ON so.id = l.seller_org_id WHERE l.status = 'ativo' ORDER BY l.created_at DESC LIMIT 100`);

  r.post('/api/imoveis', 'user', async (ctx) => {
    const b = await ctx.body();
    const pid = v.uuid(b.property_id, 'propriedade');
    const [p] = await sql`SELECT id, org_id, tenant_org_id, cedida, name FROM properties WHERE id = ${pid}`;
    if (!p) throw notFound('Propriedade não encontrada');
    await requireOrg(ctx.user, p.org_id, 'gestor');
    if (p.cedida) throw badRequest('A área cedida no início da fazenda não pode ser vendida nem arrendada');
    if (p.tenant_org_id) throw badRequest('A propriedade está arrendada: espere o fim do arrendamento');
    const kind = v.oneOf(b.kind, 'tipo', ['venda', 'arrendamento'] as const);
    const [op] = await sql`SELECT 1 FROM field_operations o JOIN fields f ON f.id = o.field_id WHERE f.property_id = ${pid} AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo') LIMIT 1`;
    if (op) throw badRequest('Há operação agrícola em andamento nesta propriedade');
    const price = kind === 'venda' ? Math.round(v.num(b.price_onc, 'preço', 1000, 1e10) * 100) : null;
    const rent = kind === 'arrendamento' ? Math.round(v.num(b.rent_onc, 'aluguel', 100, 1e9) * 100) : null;
    const [l] = await sql`INSERT INTO property_listings (property_id, seller_org_id, kind, price_cents, rent_cents, period_days, periods, description, created_by)
      VALUES (${pid}, ${p.org_id}, ${kind}, ${price}, ${rent}, ${v.int(Number(b.period_days ?? 30), 'período', 7, 365)}, ${v.int(Number(b.periods ?? 6), 'períodos', 1, 60)},
              ${v.optStr(b.description, 'descrição', 600)}, ${ctx.user!.id})
      ON CONFLICT DO NOTHING RETURNING id`;
    if (!l) throw conflict('Esta propriedade já está anunciada');
    await audit(ctx.user!.id, 'anunciar_imovel', 'property_listings', l.id, null, { property: pid, kind, price, rent }, ctx.ip);
    return { id: l.id };
  });

  r.del('/api/imoveis/:id', 'user', async (ctx) => {
    const [l] = await sql`SELECT id, seller_org_id, status FROM property_listings WHERE id = ${v.uuid(ctx.params.id, 'anúncio')}`;
    if (!l || l.status !== 'ativo') throw notFound('Anúncio não encontrado');
    await requireOrg(ctx.user, l.seller_org_id, 'gestor');
    await sql`UPDATE property_listings SET status = 'cancelado', closed_at = now() WHERE id = ${l.id}`;
    return { ok: true };
  });

  // Comprar propriedade de outro jogador (ou do banco)
  r.post('/api/imoveis/:id/comprar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'anúncio');
    const b = await ctx.body();
    const buyer = v.uuid(b.org_id, 'fazenda compradora');
    await requireOrg(ctx.user, buyer, 'gestor');
    const [bo] = await sql`SELECT type FROM organizations WHERE id = ${buyer}`;
    if (bo?.type !== 'fazenda') throw badRequest('Compre a propriedade em nome de uma fazenda');
    const s = (await allSettings()).imoveis ?? {};
    const res = await sql.begin(async (tx) => {
      const [l] = await tx`SELECT l.*, p.name AS property FROM property_listings l JOIN properties p ON p.id = l.property_id WHERE l.id = ${id} FOR UPDATE OF l`;
      if (!l || l.status !== 'ativo' || l.kind !== 'venda') throw notFound('Anúncio indisponível');
      if (l.seller_org_id === buyer) throw badRequest('A propriedade já é sua');
      const [op] = await tx`SELECT 1 FROM field_operations o JOIN fields f ON f.id = o.field_id WHERE f.property_id = ${l.property_id} AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo') LIMIT 1`;
      if (op) throw conflict('Há uma operação em andamento na propriedade; tente mais tarde');
      const price = Number(l.price_cents), fee = Math.round(price * Number(s.taxa_corretagem_pct ?? 2) / 100);
      // terra retomada pelo banco: o pagamento volta para o caixa do banco (não cria nem some com ONC)
      const [so] = await tx`SELECT is_npc AND type = 'banco' AS bank FROM organizations WHERE id = ${l.seller_org_id}`;
      const [dest] = so?.bank ? await tx`SELECT system_account('banco') AS a` : await tx`SELECT org_wallet(${l.seller_org_id}) AS a`;
      await tx`SELECT onc_transfer(org_wallet(${buyer}), ${dest.a}::uuid, ${price - fee}::bigint, 'venda_imovel', ${`Compra da propriedade ${l.property}`},
               ${'imovel:' + id}, 'property', ${l.property_id}, ${ctx.user!.id})`;
      if (fee > 0) await tx`SELECT onc_transfer(org_wallet(${buyer}), system_account('receita_sistema'), ${fee}::bigint, 'taxa_imovel', ${`Taxa de corretagem: ${l.property}`},
               ${'imovel-taxa:' + id}, 'property', ${l.property_id}, ${ctx.user!.id})`;
      await tx`UPDATE properties SET org_id = ${buyer}, tenant_org_id = NULL, purchase_cents = ${price} WHERE id = ${l.property_id}`;
      await tx`UPDATE property_listings SET status = 'vendido', buyer_org_id = ${buyer}, closed_at = now() WHERE id = ${id}`;
      const [seller] = await tx`SELECT name FROM organizations WHERE id = ${l.seller_org_id}`;
      return { property_id: l.property_id, seller_org: l.seller_org_id, seller: seller?.name, price, name: l.property };
    });
    await issueMatricula(sql, res.property_id, 'compra', res.seller).catch((e) => console.error('[matrícula]', e));
    await ensureBaseDocuments(sql, ctx.user!.id).catch(() => {});
    await notify({ orgId: res.seller_org, kind: 'imovel_vendido', severity: 'sucesso', title: `Propriedade vendida: ${res.name}`, body: `Valor: ${(res.price / 100).toLocaleString('pt-BR')} ONC (menos a taxa).` });
    await notify({ orgId: buyer, kind: 'imovel_comprado', severity: 'sucesso', title: `Nova propriedade: ${res.name}`, link: '/fazenda' });
    await audit(ctx.user!.id, 'comprar_imovel', 'properties', res.property_id, null, { listing: id, price: res.price }, ctx.ip);
    return res;
  });

  // Arrendar (o arrendatário paga o primeiro período na hora; os demais são cobrados pelo processamento contínuo)
  r.post('/api/imoveis/:id/arrendar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'anúncio');
    const b = await ctx.body();
    const tenant = v.uuid(b.org_id, 'fazenda arrendatária');
    await requireOrg(ctx.user, tenant, 'gestor');
    const [to] = await sql`SELECT type FROM organizations WHERE id = ${tenant}`;
    if (to?.type !== 'fazenda') throw badRequest('Arrende em nome de uma fazenda');
    const now = await simNowOf();
    const res = await sql.begin(async (tx) => {
      const [l] = await tx`SELECT l.*, p.name AS property, p.tenant_org_id FROM property_listings l JOIN properties p ON p.id = l.property_id WHERE l.id = ${id} FOR UPDATE OF l`;
      if (!l || l.status !== 'ativo' || l.kind !== 'arrendamento') throw notFound('Anúncio indisponível');
      if (l.seller_org_id === tenant) throw badRequest('A propriedade já é sua');
      if (l.tenant_org_id) throw conflict('Propriedade já arrendada');
      const [lease] = await tx`INSERT INTO property_leases (property_id, owner_org_id, tenant_org_id, listing_id, rent_cents, period_days, periods_total, periods_paid, started_sim, next_due_sim)
        VALUES (${l.property_id}, ${l.seller_org_id}, ${tenant}, ${id}, ${l.rent_cents}, ${l.period_days}, ${l.periods}, 1, ${now.toISOString()}::timestamptz,
                ${new Date(now.getTime() + l.period_days * 86_400_000).toISOString()}::timestamptz) RETURNING id`;
      await tx`SELECT onc_transfer(org_wallet(${tenant}), org_wallet(${l.seller_org_id}), ${l.rent_cents}::bigint, 'arrendamento', ${`Arrendamento (1/${l.periods}): ${l.property}`},
               ${`arrend:${lease.id}:1`}, 'property_lease', ${lease.id}, ${ctx.user!.id})`;
      await tx`UPDATE properties SET tenant_org_id = ${tenant} WHERE id = ${l.property_id}`;
      await tx`UPDATE property_listings SET status = 'arrendado', buyer_org_id = ${tenant}, closed_at = now() WHERE id = ${id}`;
      return { lease_id: lease.id, property_id: l.property_id, owner: l.seller_org_id, name: l.property };
    });
    await notify({ orgId: res.owner, kind: 'imovel_arrendado', severity: 'sucesso', title: `Propriedade arrendada: ${res.name}` });
    await notify({ orgId: tenant, kind: 'arrendamento_iniciado', severity: 'sucesso', title: `Você arrendou ${res.name}`, body: 'Os talhões já aparecem na sua fazenda.', link: '/fazenda' });
    await audit(ctx.user!.id, 'arrendar_imovel', 'property_leases', res.lease_id, null, { listing: id }, ctx.ip);
    return res;
  });

  // Arrendamentos da fazenda (como dona da terra ou como arrendatária)
  r.get('/api/arrendamentos', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.query.get('org_id'), 'fazenda');
    await requireOrg(ctx.user, orgId);
    return sql`
      SELECT l.id, l.property_id, p.name AS property, c.name AS city, c.uf, l.rent_cents::float8, l.period_days, l.periods_total, l.periods_paid, l.started_sim, l.next_due_sim,
             l.status, l.ended_at, l.owner_org_id, oo.name AS owner, l.tenant_org_id, t.name AS tenant, (l.tenant_org_id = ${orgId}) AS sou_arrendatario,
             (SELECT COALESCE(SUM(area_ha), 0)::float8 FROM fields f WHERE f.property_id = p.id) AS area_ha
        FROM property_leases l JOIN properties p ON p.id = l.property_id JOIN cities c ON c.id = p.city_id
        JOIN organizations oo ON oo.id = l.owner_org_id JOIN organizations t ON t.id = l.tenant_org_id
       WHERE l.owner_org_id = ${orgId} OR l.tenant_org_id = ${orgId} ORDER BY (l.status = 'ativo') DESC, l.created_at DESC LIMIT 50`;
  });

  // Encerrar arrendamento antes do prazo (o arrendatário paga a multa combinada)
  r.post('/api/arrendamentos/:id/encerrar', 'user', async (ctx) => {
    const [l] = await sql`SELECT * FROM property_leases WHERE id = ${v.uuid(ctx.params.id, 'arrendamento')}`;
    if (!l || l.status !== 'ativo') throw notFound('Arrendamento não encontrado');
    if (!ctx.user!.is_admin) {
      await requireOrg(ctx.user, l.tenant_org_id, 'gestor').catch(() => { throw forbidden('Só o arrendatário (ou a administração) encerra antes do prazo'); });
    }
    const s = (await allSettings()).imoveis ?? {};
    const fine = ctx.user!.is_admin ? 0 : Math.round(Number(l.rent_cents) * Number(s.arrendamento_multa_periodos ?? 1));
    await sql.begin(async (tx) => {
      if (fine > 0) await tx`SELECT onc_transfer(org_wallet(${l.tenant_org_id}), org_wallet(${l.owner_org_id}), ${fine}::bigint, 'multa_arrendamento',
                               'Multa por encerrar o arrendamento antes do prazo', ${`arrend-multa:${l.id}`}, 'property_lease', ${l.id}, ${ctx.user!.id})`;
      await tx`UPDATE property_leases SET status = 'encerrado', ended_at = now() WHERE id = ${l.id}`;
      await tx`UPDATE properties SET tenant_org_id = NULL WHERE id = ${l.property_id}`;
    });
    await notify({ orgId: l.owner_org_id, kind: 'arrendamento_encerrado', severity: 'info', title: 'Arrendamento encerrado antes do prazo', body: fine ? `Multa recebida: ${(fine / 100).toLocaleString('pt-BR')} ONC.` : '' });
    return { ok: true, multa_cents: fine };
  });

  // Vender a propriedade ao ONOOBI BANK (liquidez imediata, abaixo do valor patrimonial); o banco revende no mercado
  r.post('/api/properties/:id/vender-banco', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'propriedade');
    const [p] = await sql`SELECT id, org_id, tenant_org_id, cedida, name FROM properties WHERE id = ${id}`;
    if (!p) throw notFound('Propriedade não encontrada');
    await requireOrg(ctx.user, p.org_id, 'proprietario');
    if (p.cedida) throw badRequest('A área cedida no início da fazenda não pode ser vendida');
    if (p.tenant_org_id) throw badRequest('A propriedade está arrendada');
    const [op] = await sql`SELECT 1 FROM field_operations o JOIN fields f ON f.id = o.field_id WHERE f.property_id = ${id} AND o.status IN ('em_andamento','pausada_clima','aguardando_insumo') LIMIT 1`;
    if (op) throw badRequest('Há operação agrícola em andamento nesta propriedade');
    const s = (await allSettings()).imoveis ?? {};
    const value = await propertyValue(id);
    const pay = Math.round(value.valor_cents * Number(s.recompra_banco_pct ?? 80) / 100);
    await sql.begin(async (tx) => {
      const bank = await bankLandOrg(tx);
      await tx`UPDATE property_listings SET status = 'cancelado', closed_at = now() WHERE property_id = ${id} AND status = 'ativo'`;
      await tx`SELECT onc_transfer(system_account('banco'), org_wallet(${p.org_id}), ${pay}::bigint, 'recompra_imovel', ${`ONOOBI BANK comprou: ${p.name}`},
               ${`recompra:${id}:${Date.now()}`}, 'property', ${id}, ${ctx.user!.id})`;
      await tx`UPDATE properties SET org_id = ${bank}, purchase_cents = ${pay} WHERE id = ${id}`;
      await tx`INSERT INTO property_listings (property_id, seller_org_id, kind, price_cents, description)
               VALUES (${id}, ${bank}, 'venda', ${value.valor_cents}, 'Propriedade retomada pelo ONOOBI BANK, à venda pelo valor patrimonial.')`;
    });
    await audit(ctx.user!.id, 'vender_imovel_banco', 'properties', id, null, { pago: pay, valor: value.valor_cents }, ctx.ip);
    return { ok: true, pago_cents: pay };
  });
}

/** Cobrança periódica dos arrendamentos (chamada pelo processamento contínuo). */
export async function processLeases(simNow: Date) {
  const due = await sql`SELECT l.*, p.name FROM property_leases l JOIN properties p ON p.id = l.property_id WHERE l.status = 'ativo' AND l.next_due_sim <= ${simNow.toISOString()}::timestamptz`;
  for (const l of due) {
    try {
      if (l.periods_paid >= l.periods_total) {
        await sql.begin(async (tx) => {
          await tx`UPDATE property_leases SET status = 'encerrado', ended_at = now() WHERE id = ${l.id}`;
          await tx`UPDATE properties SET tenant_org_id = NULL WHERE id = ${l.property_id}`;
        });
        for (const o of [l.owner_org_id, l.tenant_org_id]) await notify({ orgId: o, kind: 'arrendamento_fim', severity: 'info', title: `Arrendamento terminou: ${l.name}`, dedupeKey: `arrend-fim:${l.id}:${o}` });
        continue;
      }
      const n = l.periods_paid + 1;
      await sql.begin(async (tx) => {
        await tx`SELECT onc_transfer(org_wallet(${l.tenant_org_id}), org_wallet(${l.owner_org_id}), ${l.rent_cents}::bigint, 'arrendamento', ${`Arrendamento (${n}/${l.periods_total}): ${l.name}`},
                 ${`arrend:${l.id}:${n}`}, 'property_lease', ${l.id}, NULL)`;
        await tx`UPDATE property_leases SET periods_paid = ${n}, next_due_sim = next_due_sim + make_interval(days => ${l.period_days}) WHERE id = ${l.id}`;
      });
    } catch (e: any) {
      // sem saldo: arrendamento rescindido e a terra volta ao dono
      await sql.begin(async (tx) => {
        await tx`UPDATE property_leases SET status = 'inadimplente', ended_at = now() WHERE id = ${l.id}`;
        await tx`UPDATE properties SET tenant_org_id = NULL WHERE id = ${l.property_id}`;
      });
      await notify({ orgId: l.tenant_org_id, kind: 'arrendamento_inadimplente', severity: 'critico', title: `Arrendamento rescindido por falta de pagamento: ${l.name}`, dedupeKey: `arrend-inad:${l.id}` });
      await notify({ orgId: l.owner_org_id, kind: 'arrendamento_inadimplente', severity: 'alerta', title: `A terra ${l.name} voltou para você (aluguel não pago)`, dedupeKey: `arrend-inad-o:${l.id}` });
      console.warn('[arrendamento] rescindido', l.id, e?.message);
    }
  }
}
