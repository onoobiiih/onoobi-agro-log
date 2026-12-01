// Agribusiness Expansion — etapa 2 (pragas, doenças e daninhas com nome + assistente agronômico)
// e etapa 3 (mercado imobiliário rural, arrendamento com cobrança periódica, venda ao banco, ficha da propriedade).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { namedProblems, PROBLEM_BY_CODE } from '../../shared/agro-problems';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_v05test_${process.pid}`;
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, `/${DB_NAME}`);
let base = '';
let server: any;
let sql: any;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

async function api(path: string, opts: { method?: string; body?: unknown; as?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(base + path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const balance = async (orgId: string) => Number((await sql`SELECT COALESCE(SUM(p.amount_cents), 0)::float8 AS b FROM postings p WHERE p.account_id = org_wallet(${orgId})`)[0].b);
const sysBalance = async (code: string) => Number((await sql`SELECT COALESCE(SUM(p.amount_cents), 0)::float8 AS b FROM postings p WHERE p.account_id = system_account(${code})`)[0].b);
const ledgerSum = async () => Number((await sql`SELECT COALESCE(SUM(amount_cents), 0)::float8 AS s FROM postings`)[0].s);

beforeAll(async () => {
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin.unsafe(`CREATE DATABASE ${DB_NAME}`);
  await admin.close();
  process.env.DATABASE_URL = DB_URL;
  process.env.WORKER = 'off'; process.env.FAST_LOOP = 'off'; process.env.WEATHER_PROVIDER = 'off';
  const { migrate } = await import('../src/migrate');
  await migrate(false);
  const { seedDemo } = await import('../src/seed-demo');
  await seedDemo();
  ({ sql } = await import('../src/db'));
  const { startServer } = await import('../src/app');
  server = startServer(0);
  base = `http://localhost:${server.port}`;
  for (const who of ['admin', 'motorista', 'motorista2', 'produtor']) {
    const r = await api('/api/auth/login', { body: { email: `${who}@onoobi.demo`, password: 'onoobi123' } });
    tokens[who] = r.json.token;
    ids[who] = (await api('/api/me', { as: who })).json.id;
  }
  ids.farmA = (await api('/api/produtor/resumo', { as: 'produtor' })).json.farms[0].id;
}, 120_000);
afterAll(async () => {
  server?.stop(true);
  await sql?.close();
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.close();
});

describe('Pragas, doenças e daninhas com nome', () => {
  test('migração 13 aplicada: capina mecânica, cultivador e tabelas de imóveis', async () => {
    const [{ v }] = await sql`SELECT count(*)::int AS v FROM public.onoobi_migrations WHERE name LIKE '0013%'`;
    expect(v).toBe(1);
    expect((await sql`SELECT code FROM operation_types WHERE code = 'capina_mecanica'`).length).toBe(1);
    expect((await sql`SELECT 1 FROM machine_models WHERE category = 'cultivador'`).length).toBe(1);
    expect((await sql`SELECT to_regclass('onoobi.property_listings') AS t`)[0].t).not.toBeNull();
  });

  test('catálogo: problemas só aparecem para a cultura certa e acima do limiar', () => {
    const soja = namedProblems('f1', 'soja', { weeds: 40, pests: 60, diseases: 70 }, { rain_mm: 12, tmax: 27, tmin: 19 }, 0.6);
    expect(soja.length).toBeGreaterThan(0);
    for (const p of soja) {
      const def = PROBLEM_BY_CODE[p.code];
      expect(def.crops === '*' || def.crops.includes('soja')).toBe(true);
      expect(p.nivel).toBeGreaterThanOrEqual(8);
    }
    expect(soja.some((p) => p.code === 'ferrugem_asiatica' || p.code === 'mancha_alvo' || p.code === 'mofo_branco')).toBe(true);
    // sem cultura: só daninhas; nível baixo: nada
    expect(namedProblems('f1', null, { weeds: 50, pests: 80, diseases: 80 }, { rain_mm: 0, tmax: 30, tmin: 20 }).every((p) => PROBLEM_BY_CODE[p.code].kind === 'daninha')).toBe(true);
    expect(namedProblems('f1', 'soja', { weeds: 5, pests: 5, diseases: 5 }, { rain_mm: 0, tmax: 30, tmin: 20 })).toEqual([]);
    // determinístico para o mesmo talhão e clima
    expect(namedProblems('abc', 'milho_1', { weeds: 30, pests: 50, diseases: 30 }, { rain_mm: 2, tmax: 30, tmin: 20 }, 0.3))
      .toEqual(namedProblems('abc', 'milho_1', { weeds: 30, pests: 50, diseases: 30 }, { rain_mm: 2, tmax: 30, tmin: 20 }, 0.3));
  });

  test('o processamento contínuo grava os problemas por talhão (lavoura e área em pousio)', async () => {
    await sql`UPDATE fields SET pests = 60, diseases = 55 WHERE name = 'Talhão Norte' AND property_id IN (SELECT id FROM properties WHERE org_id = ${ids.farmA})`;
    await sql`UPDATE sim_clock SET last_real_tick = now() - interval '3 minutes', paused = false WHERE id = 1`;
    const { tick } = await import('../src/worker');
    await tick();
    const rows = await sql`SELECT f.name, f.problems FROM fields f JOIN properties p ON p.id = f.property_id WHERE p.org_id = ${ids.farmA} ORDER BY f.name`;
    const norte = rows.find((r: any) => r.name === 'Talhão Norte');
    const corrego = rows.find((r: any) => r.name === 'Talhão do Córrego');
    expect(Array.isArray(norte.problems) && norte.problems.length).toBeTruthy();
    expect(norte.problems.some((p: any) => PROBLEM_BY_CODE[p.code].kind !== 'daninha')).toBe(true);
    expect(corrego.problems.length).toBeGreaterThan(0);
    expect(corrego.problems.every((p: any) => PROBLEM_BY_CODE[p.code].kind === 'daninha')).toBe(true);
  });

  test('assistente agronômico: problemas com nome, solo e recomendações com custo; só para quem é da fazenda', async () => {
    expect((await api(`/api/farms/${ids.farmA}/agronomia`, { as: 'motorista' })).status).toBe(403);
    const r = await api(`/api/farms/${ids.farmA}/agronomia`, { as: 'produtor' });
    expect(r.status).toBe(200);
    expect(r.json.aviso).toMatch(/simula/i);
    const corrego = r.json.fields.find((f: any) => f.name === 'Talhão do Córrego');
    expect(corrego.solo.ph).toBeLessThan(5.5);
    expect(corrego.solo.calagem_t_ha).toBeGreaterThan(0);
    expect(corrego.recomendacoes.some((x: any) => x.op === 'calagem')).toBe(true);
    expect(corrego.problems[0]).toMatchObject({ kind: 'daninha' });
    expect(corrego.problems[0].name.length).toBeGreaterThan(2);
    const norte = r.json.fields.find((f: any) => f.name === 'Talhão Norte');
    expect(norte.crop_code).toBe('soja');
    const ctl = norte.recomendacoes.find((x: any) => ['fungicida', 'inseticida', 'herbicida'].includes(x.op));
    expect(ctl).toBeTruthy();
    expect(ctl.custo_total).toBeGreaterThan(0);
    const sul = r.json.fields.find((f: any) => f.name === 'Talhão Sul');
    expect(sul.recomendacoes.some((x: any) => x.op === 'colheita')).toBe(true);
  });
});

describe('Mercado imobiliário rural e arrendamento', () => {
  test('preparar: segunda fazenda (Maria) e propriedade sem operação em andamento', async () => {
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'produtor_rural' }, as: 'admin' });
    const city = (await api('/api/cities', { as: 'motorista2' })).json.find((c: any) => c.name === 'Rio Verde');
    const c = await api('/api/produtor/fazenda', { body: { name: 'Fazenda Maria', city_id: city.id }, as: 'motorista2' });
    expect(c.status).toBe(200);
    ids.farmB = c.json.org_id;
    const [p] = await sql`SELECT id FROM properties WHERE org_id = ${ids.farmA} AND NOT cedida ORDER BY created_at DESC LIMIT 1`;
    ids.prop = p.id;
    await sql`UPDATE field_operations SET status = 'cancelada' WHERE field_id IN (SELECT id FROM fields WHERE property_id = ${ids.prop}) AND status IN ('em_andamento','pausada_clima','aguardando_insumo')`;
    const [ced] = await sql`SELECT id FROM properties WHERE org_id = ${ids.farmB} AND cedida`;
    ids.cedida = ced.id;
  });

  test('ficha da propriedade: área, valor patrimonial, solo e infraestrutura; só dono vê', async () => {
    expect((await api(`/api/properties/${ids.prop}/ficha`, { as: 'motorista' })).status).toBe(403);
    const f = (await api(`/api/properties/${ids.prop}/ficha`, { as: 'produtor' })).json;
    expect(f.posse).toBe('propria');
    expect(f.area_cultivavel_ha).toBeGreaterThan(0);
    expect(f.area_total_ha).toBeGreaterThanOrEqual(f.area_cultivavel_ha * 0.5);
    expect(f.valor_patrimonial_cents).toBeGreaterThan(0);
    expect(f.recompra_banco_cents).toBe(Math.round(f.valor_patrimonial_cents * 0.8));
    expect(f.solo.ph).toBeGreaterThan(0);
    expect(f.infraestrutura.maquinas).toBeGreaterThan(0);
    expect(f.aviso).toMatch(/virtuais/);
  });

  test('regras do anúncio: área cedida não vende, preço obrigatório, só um anúncio ativo', async () => {
    expect((await api('/api/imoveis', { body: { property_id: ids.cedida, kind: 'venda', price_onc: 100000 }, as: 'motorista2' })).status).toBe(400);
    expect((await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'venda', price_onc: 100000 }, as: 'motorista2' })).status).toBe(403);
    expect((await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'venda' }, as: 'produtor' })).status).toBe(400);
    const a = await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'venda', price_onc: 150000, description: 'Porteira fechada' }, as: 'produtor' });
    expect(a.status).toBe(200);
    ids.listing = a.json.id;
    expect((await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'arrendamento', rent_onc: 1000 }, as: 'produtor' })).status).toBe(409);
    const list = (await api('/api/imoveis', { as: 'motorista2' })).json;
    expect(list.find((l: any) => l.id === ids.listing)).toMatchObject({ kind: 'venda', price_cents: 15_000_000, seller: expect.any(String) });
  });

  test('compra entre jogadores: ONC sai do comprador, vai ao vendedor menos a taxa; propriedade e matrícula mudam de dono', async () => {
    const sum0 = await ledgerSum();
    const a0 = await balance(ids.farmA), b0 = await balance(ids.farmB), fee0 = await sysBalance('receita_sistema');
    expect((await api(`/api/imoveis/${ids.listing}/comprar`, { body: { org_id: ids.farmA }, as: 'produtor' })).status).toBe(400);
    const r = await api(`/api/imoveis/${ids.listing}/comprar`, { body: { org_id: ids.farmB }, as: 'motorista2' });
    expect(r.status).toBe(200);
    expect(await balance(ids.farmB)).toBe(b0 - 15_000_000);
    expect(await balance(ids.farmA)).toBe(a0 + 15_000_000 - 300_000);
    expect(await sysBalance('receita_sistema')).toBe(fee0 + 300_000);
    expect(await ledgerSum()).toBe(sum0);
    expect((await sql`SELECT org_id FROM properties WHERE id = ${ids.prop}`)[0].org_id).toBe(ids.farmB);
    const docs = await sql`SELECT owner_org_id FROM documents WHERE ref_type = 'property' AND ref_id = ${ids.prop} AND kind = 'matricula'`;
    expect(docs.some((d: any) => d.owner_org_id === ids.farmB)).toBe(true);
    // segunda compra do mesmo anúncio não acontece
    expect((await api(`/api/imoveis/${ids.listing}/comprar`, { body: { org_id: ids.farmB }, as: 'motorista2' })).status).toBe(404);
    // os talhões agora aparecem na fazenda da Maria
    const farmB = (await api(`/api/farms/${ids.farmB}`, { as: 'motorista2' })).json;
    expect(farmB.properties.some((p: any) => p.id === ids.prop && p.posse === 'propria')).toBe(true);
  });

  test('arrendamento: 1º período pago na hora, talhões passam ao arrendatário, cobrança periódica e fim do contrato', async () => {
    const l = await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'arrendamento', rent_onc: 2000, period_days: 30, periods: 2 }, as: 'motorista2' });
    expect(l.status).toBe(200);
    const sum0 = await ledgerSum();
    const a0 = await balance(ids.farmA), b0 = await balance(ids.farmB);
    const r = await api(`/api/imoveis/${l.json.id}/arrendar`, { body: { org_id: ids.farmA }, as: 'produtor' });
    expect(r.status).toBe(200);
    ids.lease = r.json.lease_id;
    expect(await balance(ids.farmA)).toBe(a0 - 200_000);
    expect(await balance(ids.farmB)).toBe(b0 + 200_000);
    const tenantView = (await api(`/api/farms/${ids.farmA}`, { as: 'produtor' })).json;
    expect(tenantView.properties.find((p: any) => p.id === ids.prop)).toMatchObject({ posse: 'arrendada_de_terceiro' });
    expect(tenantView.fields.some((f: any) => f.property_id === ids.prop)).toBe(true);
    const ownerView = (await api(`/api/farms/${ids.farmB}`, { as: 'motorista2' })).json;
    expect(ownerView.properties.find((p: any) => p.id === ids.prop)).toMatchObject({ posse: 'arrendada_a_terceiro' });
    // o dono não pode vender/anunciar enquanto arrendada
    expect((await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'venda', price_onc: 1000 }, as: 'motorista2' })).status).toBe(400);

    const { processLeases } = await import('../src/routes/agro');
    const now = (await sql`SELECT sim_now() AS t`)[0].t;
    await sql`UPDATE property_leases SET next_due_sim = sim_now() - interval '1 hour' WHERE id = ${ids.lease}`;
    await processLeases(now);
    await processLeases(now); // idempotente: não cobra duas vezes
    let [ls] = await sql`SELECT periods_paid, status FROM property_leases WHERE id = ${ids.lease}`;
    expect(ls).toMatchObject({ periods_paid: 2, status: 'ativo' });
    expect(await balance(ids.farmA)).toBe(a0 - 400_000);
    await sql`UPDATE property_leases SET next_due_sim = sim_now() - interval '1 hour' WHERE id = ${ids.lease}`;
    await processLeases(now);
    [ls] = await sql`SELECT periods_paid, status FROM property_leases WHERE id = ${ids.lease}`;
    expect(ls.status).toBe('encerrado');
    expect((await sql`SELECT tenant_org_id FROM properties WHERE id = ${ids.prop}`)[0].tenant_org_id).toBeNull();
    expect(await ledgerSum()).toBe(sum0);
  });

  test('aluguel sem saldo: contrato rescindido e a terra volta ao dono', async () => {
    const l = await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'arrendamento', rent_onc: 100, period_days: 30, periods: 5 }, as: 'motorista2' });
    const r = await api(`/api/imoveis/${l.json.id}/arrendar`, { body: { org_id: ids.farmA }, as: 'produtor' });
    expect(r.status).toBe(200);
    await sql`UPDATE property_leases SET rent_cents = 999999999999999, next_due_sim = sim_now() - interval '1 hour' WHERE id = ${r.json.lease_id}`;
    const { processLeases } = await import('../src/routes/agro');
    await processLeases((await sql`SELECT sim_now() AS t`)[0].t);
    expect((await sql`SELECT status FROM property_leases WHERE id = ${r.json.lease_id}`)[0].status).toBe('inadimplente');
    expect((await sql`SELECT tenant_org_id FROM properties WHERE id = ${ids.prop}`)[0].tenant_org_id).toBeNull();
  });

  test('encerrar antes do prazo: arrendatário paga multa', async () => {
    const l = await api('/api/imoveis', { body: { property_id: ids.prop, kind: 'arrendamento', rent_onc: 500, period_days: 30, periods: 6 }, as: 'motorista2' });
    const r = await api(`/api/imoveis/${l.json.id}/arrendar`, { body: { org_id: ids.farmA }, as: 'produtor' });
    expect((await api(`/api/arrendamentos/${r.json.lease_id}/encerrar`, { method: 'POST', body: {}, as: 'motorista2' })).status).toBe(403);
    const b0 = await balance(ids.farmB);
    const e = await api(`/api/arrendamentos/${r.json.lease_id}/encerrar`, { method: 'POST', body: {}, as: 'produtor' });
    expect(e.status).toBe(200);
    expect(e.json.multa_cents).toBe(50_000);
    expect(await balance(ids.farmB)).toBe(b0 + 50_000);
  });

  test('vender ao ONOOBI BANK (80% do valor) e recomprar do banco: o dinheiro volta ao caixa do banco', async () => {
    const sum0 = await ledgerSum();
    const ficha = (await api(`/api/properties/${ids.prop}/ficha`, { as: 'motorista2' })).json;
    const bank0 = await sysBalance('banco'), b0 = await balance(ids.farmB);
    const s = await api(`/api/properties/${ids.prop}/vender-banco`, { method: 'POST', body: {}, as: 'motorista2' });
    expect(s.status).toBe(200);
    expect(s.json.pago_cents).toBe(ficha.recompra_banco_cents);
    expect(await balance(ids.farmB)).toBe(b0 + s.json.pago_cents);
    expect(await sysBalance('banco')).toBe(bank0 - s.json.pago_cents);
    const bankListing = (await api('/api/imoveis', { as: 'produtor' })).json.find((l: any) => l.property_id === ids.prop);
    expect(bankListing).toMatchObject({ kind: 'venda', seller_npc: true, price_cents: ficha.valor_patrimonial_cents });
    // sem saldo: nada muda (transação atômica)
    const poor = await api(`/api/imoveis/${bankListing.id}/comprar`, { body: { org_id: ids.farmA }, as: 'produtor' });
    expect(poor.status).toBe(409);
    expect(poor.json.erro.codigo).toBe('SALDO_INSUFICIENTE');
    expect((await sql`SELECT status FROM property_listings WHERE id = ${bankListing.id}`)[0].status).toBe('ativo');
    const buy = await api(`/api/imoveis/${bankListing.id}/comprar`, { body: { org_id: ids.farmB }, as: 'motorista2' });
    expect(buy.status).toBe(200);
    const fee = Math.round(ficha.valor_patrimonial_cents * 0.02);
    expect(await sysBalance('banco')).toBe(bank0 - s.json.pago_cents + ficha.valor_patrimonial_cents - fee);
    expect((await sql`SELECT org_id FROM properties WHERE id = ${ids.prop}`)[0].org_id).toBe(ids.farmB);
    expect(await ledgerSum()).toBe(sum0);
    const [{ s: cached }] = await sql`SELECT SUM(balance_cents)::text AS s FROM accounts`;
    expect(cached).toBe('0');
  });
});
