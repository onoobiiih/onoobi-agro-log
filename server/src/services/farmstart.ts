// Produtor Rural: criar a própria fazenda (área e silo iniciais), construir silos, terras à venda geradas pelo
// sistema e a matrícula virtual do imóvel. Todos os valores são da moeda virtual do jogo (ONC), sem relação
// com preços reais de terra, silo ou máquinas.
import { buildMatricula, fakeReg } from '../../../shared/documents';
import { requireCap, requireOrg, type AuthUser } from '../auth';
import { audit } from '../audit';
import { sql, type Db } from '../db';
import { badRequest, forbidden, notFound } from '../errors';
import { v } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { ensureBaseDocuments, issueDocument } from './documents';

const INS = ['fertilizante', 'corretivo', 'semente', 'defensivo', 'inoculante', 'biologico', 'racao', 'peca', 'lubrificante'];
const num = (x: unknown, d: number) => (x == null || Number.isNaN(Number(x)) ? d : Number(x));
const rect = (ha: number) => {
  const w = Math.round(Math.sqrt(ha * 10_000 * 1.4)), h = Math.round((ha * 10_000) / w);
  return { polygon: [[100, 100], [100 + w, 100], [100 + w, 100 + h], [100, 100 + h]], area: Math.round(((w * h) / 10_000) * 100) / 100, w, h };
};
const soilFor = (region: string) => (region === 'Nordeste' ? 'arenoso' : region === 'Sul' ? 'argiloso' : Math.random() < 0.7 ? 'argiloso' : 'medio');

/** Matrícula virtual do imóvel (compra ou cessão inicial). */
export async function issueMatricula(db: Db, propertyId: string, origem: 'compra' | 'cessao', seller?: string) {
  const [p] = await db`
    SELECT p.id, p.name, p.created_at, p.purchase_cents::float8 AS price, o.id AS org_id, o.name AS owner, c.name AS city, c.uf,
           COALESCE((SELECT SUM(area_ha) FROM fields f WHERE f.property_id = p.id), 0)::float8 AS area
      FROM properties p JOIN organizations o ON o.id = p.org_id JOIN cities c ON c.id = p.city_id WHERE p.id = ${propertyId}`;
  if (!p) return;
  await issueDocument(db, {
    body: buildMatricula({ id: p.id, name: p.name, owner: p.owner, owner_reg: fakeReg(p.org_id, 'PJ'), city: p.city, uf: p.uf, area_ha: p.area,
      since: p.created_at.toISOString(), price_onc: p.price / 100, origem, seller }),
    ownerOrg: p.org_id, viewerOrgs: [p.org_id], refType: 'property', refId: p.id, dedupe: origem === "cessao" ? `property:${p.id}:matricula` : `property:${p.id}:matricula:${p.org_id}`,
  });
}

/** Mantém um mínimo de terras à venda (servidor novo não tem nenhuma). */
export async function ensureLandListings(db: Db = sql): Promise<number> {
  const s = (await allSettings()).produtor ?? {};
  const min = num(s.terras_a_venda_minimo, 8);
  const [{ n }] = await db`SELECT COUNT(*)::int AS n FROM land_listings WHERE available`;
  if (n >= min) return 0;
  const cities = await db`SELECT id, name, uf, region FROM cities
                           WHERE name NOT IN ('Santos','Paranaguá','Barcarena','São Luís','Rio Grande','Itaituba') ORDER BY random() LIMIT ${min - n}`;
  const pmin = num(s.terra_preco_ha_min_onc, 9000), pmax = num(s.terra_preco_ha_max_onc, 24000);
  let created = 0;
  for (const c of cities) {
    const size = Math.random();
    const ha = size < 0.45 ? 20 + Math.round(Math.random() * 60) : size < 0.85 ? 100 + Math.round(Math.random() * 220) : 400 + Math.round(Math.random() * 500);
    const r = rect(ha);
    const fert = 40 + Math.round(Math.random() * 40);
    const perHa = Math.round((pmin + (pmax - pmin) * (0.35 * Math.random() + 0.65 * ((fert - 40) / 40))) / 100) * 100;
    const kind = ha < 90 ? 'Sítio' : ha < 350 ? 'Lavoura' : c.region === 'Nordeste' || c.region === 'Centro-Oeste' ? 'Área de cerrado' : 'Fazenda';
    await db`INSERT INTO land_listings (city_id, title, area_ha, price_cents, soil_type, fertility, polygon)
             VALUES (${c.id}, ${`${kind} em ${c.name} — ${Math.round(r.area)} ha`}, ${r.area}, ${Math.round(perHa * r.area) * 100}, ${soilFor(c.region)}, ${fert}, ${r.polygon}::jsonb)`;
    created++;
  }
  return created;
}

/** O produtor cria a própria fazenda: organização, capital inicial, área cedida com um talhão, silo, depósito, tanque e pátio. */
export async function createFarm(user: AuthUser, b: any, ip: string) {
  requireCap(user, 'fazenda');
  const s = (await allSettings()).produtor ?? {};
  if (s.permitir_criar_fazenda === false && !user.is_admin) throw forbidden('A criação de fazendas está desligada pela administração');
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM organizations WHERE created_by_user = ${user.id} AND type = 'fazenda'`;
  const limit = num(s.fazendas_por_pessoa, 1);
  if (n >= limit && !user.is_admin) throw badRequest(`Você já criou ${n} fazenda(s); o limite é ${limit}. Para crescer, compre terras para a sua fazenda.`);
  const name = v.str(b.name, 'nome da fazenda', 3, 80);
  const [c] = await sql`SELECT id, name, uf, region, lat::float8, lon::float8 FROM cities WHERE id = ${v.uuid(b.city_id, 'cidade')}`;
  if (!c) throw notFound('Cidade não encontrada');
  const ha = num(s.propriedade_inicial_ha, 50), siloT = num(s.silo_inicial_t, 1000), capital = Math.round(num(s.capital_inicial_onc, 2_000_000) * 100);
  const r = rect(ha);
  const res = await sql.begin(async (tx) => {
    const [o] = await tx`INSERT INTO organizations (type, name, city_id, created_by_user) VALUES ('fazenda', ${name}, ${c.id}, ${user.id}) RETURNING id`;
    await tx`INSERT INTO memberships (user_id, org_id, role) VALUES (${user.id}, ${o.id}, 'proprietario')`;
    if (capital > 0) await tx`SELECT onc_transfer(system_account('emissao'), org_wallet(${o.id}), ${capital}::bigint, 'saldo_inicial',
                              ${`Capital inicial da fazenda ${name}`}, ${'fazenda:capital:' + o.id}, 'organization', ${o.id}, ${user.id})`;
    let prop: any = null;
    if (ha > 0) {
      [prop] = await tx`INSERT INTO properties (org_id, name, city_id, lat, lon, width_m, height_m, purchase_cents, cedida)
                        VALUES (${o.id}, ${`Sede ${name}`}, ${c.id}, ${c.lat}, ${c.lon}, ${r.w + 400}, ${r.h + 400}, 0, true) RETURNING id`;
      await tx`INSERT INTO fields (property_id, name, polygon, area_ha, soil_type, fertility)
               VALUES (${prop.id}, 'Talhão 1', ${r.polygon}::jsonb, ${r.area}, ${soilFor(c.region)}, 60)`;
    }
    const fac = (type: string, fname: string, cap: number, unit: string, cats: string[] | null, extra: { single?: boolean; aeration?: boolean } = {}) => tx`
      INSERT INTO facilities (org_id, type, name, city_id, capacity, capacity_unit, allowed_categories, single_product, has_aeration)
      VALUES (${o.id}, ${type}::facility_type, ${fname}, ${c.id}, ${cap}, ${unit}, ${cats}::text[]::product_category[], ${!!extra.single}, ${!!extra.aeration})`;
    if (siloT > 0) await fac('silo', `Silo da ${name}`, siloT * 1000, 'kg', ['grao'], { single: true, aeration: true });
    await fac('deposito_insumos', `Depósito de insumos — ${name}`, 300_000, 'kg', INS);
    await fac('tanque_diesel', `Tanque de diesel — ${name}`, 10_000, 'L', ['combustivel', 'lubrificante']);
    await fac('patio', `Pátio de máquinas — ${name}`, 500_000_000, 'kg', null);
    return { org_id: o.id, property_id: prop?.id ?? null };
  });
  if (res.property_id) await issueMatricula(sql, res.property_id, 'cessao');
  await ensureBaseDocuments(sql, user.id); // inscrição estadual, CAR, CCIR, ITR, alvarás e licenças das unidades
  await audit(user.id, 'criar_fazenda', 'organizations', res.org_id, null, { name, city: c.name, ha, silo_t: siloT, capital_onc: capital / 100 }, ip);
  await notify({ userId: user.id, kind: 'fazenda_criada', severity: 'sucesso', title: `${name} está pronta`,
                 body: `${ha} ha cedidos, silo de ${siloT} t e capital inicial de ${(capital / 100).toLocaleString('pt-BR')} ONC (moeda virtual).`, link: '#/' });
  publish(`user:${user.id}`, { type: 'cargo_atualizado' }); // reconecta para entrar no canal da nova organização
  return res;
}

/** Construir um silo novo na fazenda (pago em ONC da fazenda). */
export async function buildSilo(user: AuthUser, b: any, ip: string) {
  const orgId = v.uuid(b.org_id, 'fazenda');
  await requireOrg(user, orgId, 'gestor');
  const s = (await allSettings()).produtor ?? {};
  const t = v.int(Number(b.capacity_t), 'capacidade (t)', 100, num(s.silo_max_t, 50_000));
  const price = Math.round(t * num(s.silo_preco_onc_por_t, 150) * (b.secador ? 1.25 : 1) * 100); // secador: +25%
  const [o] = await sql`SELECT o.name, o.type, o.city_id FROM organizations o WHERE o.id = ${orgId}`;
  if (!o || o.type !== 'fazenda') throw badRequest('Silos novos são construídos em fazendas');
  const fname = v.optStr(b.name, 'nome', 60) ?? `Silo ${t.toLocaleString('pt-BR')} t — ${o.name}`;
  const key = typeof b.idempotency_key === 'string' ? b.idempotency_key.slice(0, 80) : `${orgId}:${Date.now()}`;
  const [f] = await sql.begin(async (tx) => {
    await tx`SELECT onc_transfer(org_wallet(${orgId}), system_account('receita_sistema'), ${price}::bigint, 'construcao_silo',
             ${`Construção de silo de ${t} t`}, ${'silo:' + key}, 'organization', ${orgId}, ${user.id})`;
    return tx`INSERT INTO facilities (org_id, type, name, city_id, capacity, capacity_unit, allowed_categories, single_product, has_aeration, has_dryer)
              VALUES (${orgId}, 'silo', ${fname}, ${o.city_id}, ${t * 1000}, 'kg', ${['grao']}::text[]::product_category[], true, true, ${!!b.secador})
              RETURNING id`;
  });
  await ensureBaseDocuments(sql, user.id); // alvará, licença de operação e vistoria do silo novo
  await audit(user.id, 'construir_silo', 'facilities', f.id, null, { capacity_t: t, price_onc: price / 100 }, ip);
  await notify({ orgId, kind: 'silo_construido', severity: 'sucesso', title: `Silo de ${t.toLocaleString('pt-BR')} t pronto`, link: `#/silos/${f.id}` });
  return { id: f.id, price_onc: price / 100 };
}
