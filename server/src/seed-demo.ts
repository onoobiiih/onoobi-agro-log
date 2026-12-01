// Dados DEMONSTRATIVOS e FICTÍCIOS para testar o sistema.
// Uso: bun run seed:demo   (executar uma única vez num banco novo)
// Todas as contas demo usam a senha "onoobi123" — NÃO use em produção.
import { hashPassword } from './auth';
import { sql } from './db';
import { polygonAreaHa } from './engine/geo';
import { quoteRoute } from './services/common';
import { enqueue } from './services/yard';

const PASSWORD = 'onoobi123';
type Id = string;

async function city(name: string): Promise<Id> {
  const [c] = await sql`SELECT id FROM cities WHERE name = ${name}`;
  if (!c) throw new Error(`cidade ${name} ausente`);
  return c.id;
}
async function product(code: string): Promise<Id> {
  const [p] = await sql`SELECT id FROM products WHERE code = ${code}`;
  if (!p) throw new Error(`produto ${code} ausente`);
  return p.id;
}
async function model(modelName: string): Promise<Id> {
  const [m] = await sql`SELECT id FROM machine_models WHERE model = ${modelName}`;
  if (!m) throw new Error(`modelo ${modelName} ausente`);
  return m.id;
}
async function user(email: string, name: string, isAdmin = false): Promise<Id> {
  const [u] = await sql`INSERT INTO users (email, name, password_hash, is_admin, is_demo) VALUES (${email}, ${name}, ${await hashPassword(PASSWORD)}, ${isAdmin}, true) RETURNING id`;
  return u.id;
}
async function org(type: string, name: string, cityName: string, opts: { npc?: boolean; parent?: Id; settings?: object } = {}): Promise<Id> {
  const [o] = await sql`INSERT INTO organizations (type, name, city_id, is_npc, is_demo, parent_id, settings, document)
                        VALUES (${type}::org_type, ${name}, ${await city(cityName)}, ${!!opts.npc}, true, ${opts.parent ?? null}, ${opts.settings ?? {}}::jsonb,
                                ${'DEMO-' + Math.floor(Math.random() * 1e6)}) RETURNING id`;
  return o.id;
}
async function member(u: Id, o: Id, role: string, pct = 0) {
  await sql`INSERT INTO memberships (user_id, org_id, role, commission_pct) VALUES (${u}, ${o}, ${role}::member_role, ${pct})`;
}
async function fund(account: 'org' | 'user', id: Id, onc: number, why: string) {
  const to = account === 'org' ? sql`org_wallet(${id})` : sql`user_wallet(${id})`;
  await sql`SELECT onc_transfer(system_account('emissao'), ${to}, ${Math.round(onc * 100)}::bigint, 'emissao_demo', ${'Saldo inicial demonstrativo: ' + why},
            ${'demo:fund:' + id}, 'demo', NULL, NULL)`;
}
async function facility(orgId: Id, type: string, name: string, cityName: string, capacity: number, o: Record<string, any> = {}): Promise<Id> {
  const [f] = await sql`
    INSERT INTO facilities (org_id, type, name, city_id, capacity, capacity_unit, allowed_categories, single_product, has_dryer, has_aeration,
                            has_cleaner, daily_in_capacity, daily_out_capacity, infinite_source, infinite_sink, is_demo, temperature_c)
    VALUES (${orgId}, ${type}::facility_type, ${name}, ${await city(cityName)}, ${capacity}, ${o.unit ?? 'kg'}, ${o.cats ?? null}::text[]::product_category[],
            ${!!o.single}, ${!!o.dryer}, ${!!o.aeration}, ${!!o.cleaner}, ${o.dailyIn ?? null}, ${o.dailyOut ?? null}, ${!!o.source}, ${!!o.sink}, true, ${o.temp ?? 23})
    RETURNING id`;
  return f.id;
}
async function stock(fac: Id, code: string, qty: number, moisture?: number, originText = 'Estoque inicial (demo)') {
  await sql`SELECT stock_receive(${fac}, ${await product(code)}, ${qty}::numeric, 'estoque_inicial_demo', 'demo', NULL, ${moisture ?? null}::numeric, NULL, 'A', NULL, ${originText})`;
}
async function machine(orgId: Id, modelName: string, nickname: string | null, hours: number, cond: number, prop?: Id): Promise<Id> {
  const [m] = await sql`INSERT INTO machines (org_id, model_id, nickname, hour_meter, condition_pct, hours_since_service, property_id, is_demo, purchase_cents)
                        SELECT ${orgId}, id, ${nickname}, ${hours}, ${cond}, ${hours % 300}, ${prop ?? null}, true, price_cents FROM machine_models WHERE model = ${modelName}
                        RETURNING id`;
  return m.id;
}
async function field(prop: Id, name: string, poly: [number, number][], soil: string, extra: Record<string, any> = {}): Promise<Id> {
  const [f] = await sql`
    INSERT INTO fields (property_id, name, polygon, area_ha, soil_type, fertility, compaction, soil_moisture_pct, ph, weeds, pests, diseases, state, management, is_demo)
    VALUES (${prop}, ${name}, ${poly}::jsonb, ${polygonAreaHa(poly)}, ${soil}, ${extra.fertility ?? 65}, ${extra.compaction ?? 30}, ${extra.moisture ?? 55},
            ${extra.ph ?? 5.6}, ${extra.weeds ?? 20}, ${extra.pests ?? 8}, ${extra.diseases ?? 6}, ${extra.state ?? 'vegetacao'}::field_state, 'plantio_direto', true)
    RETURNING id`;
  return f.id;
}
async function planting(fieldId: Id, cropCode: string, progress: number, daysAgo: number) {
  const [c] = await sql`SELECT id, gdd_maturity::float8 AS g, yield_ref_t_ha::float8 AS y FROM crops WHERE code = ${cropCode}`;
  const stage = progress >= 100 ? 'maturação' : progress < 12 ? 'emergência' : progress < 45 ? 'vegetativo' : progress < 75 ? 'florescimento' : 'enchimento de grãos';
  await sql`INSERT INTO plantings (field_id, crop_id, cultivar, sown_sim, gdd, days_elapsed, progress_pct, stage, expected_yield_t_ha, water_stress_acc)
            VALUES (${fieldId}, ${c.id}, 'Semente certificada (demo)', sim_now() - make_interval(days => ${daysAgo}), ${(c.g * progress) / 100},
                    ${daysAgo}, ${progress}, ${stage}, ${Math.round(c.y * 0.97 * 100) / 100}, ${daysAgo * 0.04})`;
}

export async function seedDemo() {
  const [exists] = await sql`SELECT 1 FROM users WHERE is_demo LIMIT 1`;
  if (exists) { console.log('[seed] dados demonstrativos já existem — nada a fazer'); return; }
  console.log('[seed] criando mundo demonstrativo (fictício)...');

  // Relógio: data real de hoje, tempo acelerado 60× (1 min real = 1 h simulada)
  await sql`UPDATE sim_clock SET sim_now = now(), time_scale = 60, paused = false, last_real_tick = now() WHERE id = 1`;
  await sql`SELECT onc_transfer(system_account('emissao'), system_account('banco'), 20000000000::bigint, 'emissao_demo', 'Caixa inicial do ONOOBI BANK (demo)', 'demo:banco', 'demo', NULL, NULL)`;

  // ---- Usuários ----
  const admin = await user('admin@onoobi.demo', 'Administrador (demo)', true);
  const coopU = await user('cooperativa@onoobi.demo', 'Ana Ribeiro — Cooperativa (demo)');
  const prodU = await user('produtor@onoobi.demo', 'Carlos Menezes — Produtor (demo)');
  await sql`UPDATE users SET cargo = 'produtor_rural' WHERE id = ${prodU}`;
  const transU = await user('transportadora@onoobi.demo', 'Paulo Lima — TransCerrado (demo)');
  const joao = await user('motorista@onoobi.demo', 'João Batista — Motorista autônomo (demo)');
  const maria = await user('motorista2@onoobi.demo', 'Maria Souza — Motorista TransCerrado (demo)');

  // ---- Organizações ----
  const adm = await org('administracao', 'ONOOBI — Administração', 'Cuiabá');
  await member(admin, adm, 'proprietario');
  const coop = await org('cooperativa', 'Cooperativa Agroindustrial Vale Verde (fictícia)', 'Lucas do Rio Verde', { settings: { margem_venda_pct: 4, desconto_cooperado_pct: 2 } });
  const faz1 = await org('fazenda', 'Fazenda Santa Aurora (fictícia)', 'Sorriso', { parent: coop });
  const faz2 = await org('fazenda', 'Fazenda Boa Esperança (fictícia)', 'Sinop', { parent: coop });
  const transp = await org('transportadora', 'TransCerrado Logística (fictícia)', 'Rondonópolis');
  const fert = await org('fornecedor', 'Fertilizantes Horizonte (agente automatizado)', 'Rondonópolis', { npc: true,
    settings: { produtos: ['ureia', 'npk_04_14_08', 'kcl', 'map', 'dap', 'superfosfato_simples', 'calcario', 'gesso_agricola', 'micronutrientes', 'fertilizante_organico'], margem_pct: 0 } });
  const sementes = await org('fornecedor', 'AgroSementes Planalto (agente automatizado)', 'Primavera do Leste', { npc: true,
    settings: { produtos: ['semente_soja_conv', 'semente_soja_cert', 'semente_soja_prem', 'semente_milho_hibrido', 'semente_cereais_inverno', 'semente_generica',
      'herbicida_dessecante', 'herbicida_seletivo', 'fungicida', 'inseticida', 'inoculante', 'biofertilizante', 'nucleo_nutricional', 'suplemento_mineral'], margem_pct: 0 } });
  const combust = await org('posto_combustivel', 'Distribuidora de Combustíveis Cerrado (agente automatizado)', 'Cuiabá', { npc: true,
    settings: { produtos: ['diesel_s10', 'lubrificante', 'pecas_agricolas'], margem_pct: 0 } });
  const trading = await org('comprador', 'Trading Exportadora Atlântico (agente automatizado)', 'Rondonópolis', { npc: true,
    settings: { compra: ['soja', 'milho', 'algodao_caroco', 'farelo_soja', 'oleo_soja', 'sorgo', 'trigo'], desconto_pct: 1 } });
  const porto = await org('terminal', 'Estação de Transbordo de Miritituba (agente automatizado)', 'Itaituba', { npc: true,
    settings: { compra: ['soja', 'milho'], desconto_pct: 0 } });
  const confin = await org('comprador', 'Confinamento Boi Gordo (agente automatizado)', 'Primavera do Leste', { npc: true,
    settings: { compra: ['racao_bovina', 'milho_processado', 'farelo_milho', 'suplemento_mineral'], desconto_pct: 0 } });
  const conc = await org('concessionaria', 'Concessionária Agro Center (agente automatizado)', 'Sorriso', { npc: true });

  await member(coopU, coop, 'proprietario');
  await member(coopU, faz2, 'gestor');            // a cooperativa administra a fazenda cooperada
  await member(prodU, faz1, 'proprietario');
  await member(transU, transp, 'proprietario');
  await member(maria, transp, 'motorista', 25);

  // ---- Saldos iniciais (emissão auditável) ----
  await fund('org', coop, 25_000_000, 'cooperativa');
  await fund('org', faz1, 4_000_000, 'fazenda');
  await fund('org', faz2, 1_500_000, 'fazenda');
  await fund('org', transp, 2_000_000, 'transportadora');
  await fund('user', joao, 150_000, 'motorista');
  await fund('user', maria, 20_000, 'motorista');
  for (const n of [trading, porto, confin]) await fund('org', n, 100_000_000, 'agente comprador');
  for (const n of [fert, sementes, combust]) await fund('org', n, 1_000_000, 'agente fornecedor');
  await fund('org', conc, 50_000_000, 'concessionária');

  // ---- Unidades ----
  const G = ['grao'];
  const INS = ['fertilizante', 'corretivo', 'semente', 'defensivo', 'inoculante', 'biologico', 'racao', 'peca', 'lubrificante'];
  const silo1 = await facility(coop, 'silo', 'Silo 1 — Soja', 'Lucas do Rio Verde', 12_000_000, { cats: G, single: true, dryer: true, aeration: true, cleaner: true, dailyIn: 2_500_000, dailyOut: 3_000_000 });
  const silo2 = await facility(coop, 'silo', 'Silo 2 — Milho', 'Lucas do Rio Verde', 8_000_000, { cats: G, single: true, dryer: true, aeration: true, dailyIn: 2_000_000, dailyOut: 2_500_000, temp: 27 });
  const coopIns = await facility(coop, 'deposito_insumos', 'Armazém de Insumos da Cooperativa', 'Lucas do Rio Verde', 3_000_000, { cats: INS });
  const fabRacao = await facility(coop, 'fabrica', 'Fábrica de Rações Vale Verde', 'Lucas do Rio Verde', 1);
  const fabMp = await facility(coop, 'armazem', 'Armazém de matéria-prima da fábrica', 'Lucas do Rio Verde', 2_000_000, { cats: ['grao', 'industrializado', 'racao', 'subproduto'] });
  const fabExp = await facility(coop, 'armazem', 'Expedição de rações', 'Lucas do Rio Verde', 1_500_000, { cats: ['racao', 'industrializado', 'subproduto'] });
  const esmag = await facility(coop, 'fabrica', 'Esmagadora de Soja Vale Verde', 'Lucas do Rio Verde', 1);
  const esmagOut = await facility(coop, 'armazem', 'Armazém de farelo e óleo', 'Lucas do Rio Verde', 3_000_000, { cats: ['industrializado', 'subproduto'] });
  const fabFert = await facility(coop, 'fabrica', 'Misturadora de Fertilizantes', 'Lucas do Rio Verde', 1);
  await facility(coop, 'tanque_diesel', 'Tanque de diesel da cooperativa', 'Lucas do Rio Verde', 30_000, { unit: 'L', cats: ['combustivel', 'lubrificante'] });

  const f1Silo = await facility(faz1, 'silo', 'Silo da Fazenda Santa Aurora', 'Sorriso', 2_500_000, { cats: G, single: true, dryer: true, aeration: true });
  const f1Bolsa = await facility(faz1, 'armazem', 'Silo-bolsa (armazenamento temporário)', 'Sorriso', 1_500_000, { cats: G });
  const f1Dep = await facility(faz1, 'deposito_insumos', 'Depósito de insumos Santa Aurora', 'Sorriso', 2_000_000, { cats: INS });
  const f1Tank = await facility(faz1, 'tanque_diesel', 'Tanque de diesel Santa Aurora', 'Sorriso', 20_000, { unit: 'L', cats: ['combustivel', 'lubrificante'] });
  const f1Patio = await facility(faz1, 'patio', 'Pátio de máquinas Santa Aurora', 'Sorriso', 500_000_000);
  const f2Arm = await facility(faz2, 'armazem', 'Armazém da Fazenda Boa Esperança', 'Sinop', 1_200_000, { cats: G });
  const f2Dep = await facility(faz2, 'deposito_insumos', 'Depósito Boa Esperança', 'Sinop', 400_000, { cats: INS });
  const f2Tank = await facility(faz2, 'tanque_diesel', 'Tanque de diesel Boa Esperança', 'Sinop', 10_000, { unit: 'L', cats: ['combustivel', 'lubrificante'] });
  await facility(faz2, 'patio', 'Pátio Boa Esperança', 'Sinop', 500_000_000);

  const fertF = await facility(fert, 'armazem', 'Pátio de expedição Horizonte', 'Rondonópolis', 1, { source: true });
  const semF = await facility(sementes, 'armazem', 'Centro de distribuição Planalto', 'Primavera do Leste', 1, { source: true });
  const combF = await facility(combust, 'tanque_diesel', 'Base de distribuição Cerrado', 'Cuiabá', 1, { unit: 'L', source: true });
  const tradF = await facility(trading, 'terminal_ferroviario', 'Terminal Ferroviário de Rondonópolis', 'Rondonópolis', 1, { sink: true });
  await facility(porto, 'porto', 'Estação de Transbordo de Cargas — Miritituba', 'Itaituba', 1, { sink: true });
  await facility(confin, 'armazem', 'Recebimento do Confinamento', 'Primavera do Leste', 1, { sink: true });
  await facility(conc, 'patio', 'Pátio da Concessionária Agro Center', 'Sorriso', 1, { source: true });

  // ---- Estoques ----
  await stock(silo1, 'soja', 7_800_000, 13.5, 'Safra anterior dos cooperados (demo)');
  await stock(silo2, 'milho', 7_100_000, 15.5, 'Safrinha dos cooperados (demo)');
  for (const [c, q] of [['ureia', 400_000], ['npk_04_14_08', 600_000], ['kcl', 200_000], ['calcario', 300_000], ['map', 120_000], ['superfosfato_simples', 150_000]] as const) await stock(coopIns, c, q);
  for (const [c, q] of [['milho', 300_000], ['farelo_soja', 120_000], ['nucleo_nutricional', 12_000]] as const) await stock(fabMp, c, q);
  await stock(fabExp, 'racao_bovina', 80_000);
  await stock(esmagOut, 'farelo_soja', 200_000);
  await stock(esmagOut, 'oleo_soja', 40_000);
  await stock(f1Silo, 'soja', 400_000, 16.2, 'Colheita antecipada — lote úmido (demo)');
  for (const [c, q] of [['semente_soja_cert', 9_500], ['semente_milho_hibrido', 4_000], ['npk_04_14_08', 60_000], ['ureia', 25_000], ['calcario', 100_000],
                        ['herbicida_dessecante', 600], ['herbicida_seletivo', 400], ['fungicida', 150], ['inseticida', 100], ['inoculante', 40]] as const) await stock(f1Dep, c, q);
  await stock(f1Tank, 'diesel_s10', 12_000);
  await stock(f2Tank, 'diesel_s10', 4_000);
  for (const [c, q] of [['npk_04_14_08', 20_000], ['herbicida_seletivo', 120], ['fungicida', 60]] as const) await stock(f2Dep, c, q);
  await stock(f2Arm, 'soja', 180_000, 14);

  // ---- Receitas industriais ----
  const P = async (c: string) => product(c);
  const recipes: [Id, string, string, number, [string, number][], [string, number][], number, number, number][] = [
    [fabRacao, 'Ração bovina (engorda)', 'racao_bovina', 1000, [['milho', 650], ['farelo_soja', 300], ['nucleo_nutricional', 50]], [], 0.5, 4000, 1],
    [fabRacao, 'Ração suína (terminação)', 'racao_suina', 1000, [['milho', 680], ['farelo_soja', 280], ['nucleo_nutricional', 40]], [], 0.6, 4500, 1],
    [fabRacao, 'Ração para aves (corte)', 'racao_aves', 1000, [['milho', 600], ['farelo_soja', 330], ['nucleo_nutricional', 70]], [], 0.6, 4800, 1],
    [fabRacao, 'Milho flocado', 'milho_processado', 970, [['milho', 1000]], [], 0.4, 2500, 0],
    [esmag, 'Esmagamento de soja', 'farelo_soja', 770, [['soja', 1000]], [['oleo_soja', 190], ['casca_soja', 30]], 0.25, 2500, 1],
    [fabFert, 'Blend NPK (mistura)', 'fertilizante_mistura', 1000, [['map', 300], ['kcl', 200], ['ureia', 150], ['superfosfato_simples', 350]], [], 0.3, 3000, 0.5],
  ];
  const recipeIds: Record<string, Id> = {};
  for (const [fac, name, out, oq, ins, bys, bh, cost, loss] of recipes) {
    const inputs = await Promise.all(ins.map(async ([c, q]) => ({ product_id: await P(c), qty: q })));
    const byproducts = await Promise.all(bys.map(async ([c, q]) => ({ product_id: await P(c), qty: q })));
    const [r] = await sql`INSERT INTO recipes (factory_id, name, output_product_id, output_qty, inputs, byproducts, batch_hours, energy_kwh, cost_cents, loss_pct, is_demo)
                          VALUES (${fac}, ${name}, ${await P(out)}, ${oq}, ${inputs}::jsonb, ${byproducts}::jsonb, ${bh}, ${oq * 0.03}, ${cost}, ${loss}, true) RETURNING id`;
    recipeIds[name] = r.id;
  }
  await sql`INSERT INTO production_orders (recipe_id, input_facility_id, output_facility_id, batches_total, created_by)
            VALUES (${recipeIds['Ração bovina (engorda)']}, ${fabMp}, ${fabExp}, 120, ${coopU}),
                   (${recipeIds['Esmagamento de soja']}, ${silo1}, ${esmagOut}, 400, ${coopU}),
                   (${recipeIds['Ração para aves (corte)']}, ${fabMp}, ${fabExp}, 400, ${coopU})`;

  // ---- Fazenda Santa Aurora: propriedade, talhões e culturas ----
  const [p1] = await sql`INSERT INTO properties (org_id, name, city_id, lat, lon, width_m, height_m, is_demo, purchase_cents)
                         VALUES (${faz1}, 'Sede Santa Aurora', ${await city('Sorriso')}, -12.48, -55.82, 3000, 2000, true, 2800000000) RETURNING id`;
  const t1 = await field(p1.id, 'Talhão Norte', [[200, 200], [1500, 150], [1600, 900], [300, 1000]], 'argiloso', { state: 'desenvolvimento', fertility: 72, weeds: 35, pests: 25 });
  const t2 = await field(p1.id, 'Talhão Sul', [[300, 1150], [1550, 1050], [1650, 1800], [250, 1850]], 'argiloso', { state: 'maduro', fertility: 68, moisture: 40 });
  await field(p1.id, 'Talhão Leste', [[1750, 200], [2800, 250], [2750, 1100], [1800, 1000]], 'medio', { state: 'palhada', fertility: 60, weeds: 15 });
  await field(p1.id, 'Talhão do Córrego', [[1800, 1200], [2700, 1250], [2650, 1850], [1850, 1800]], 'arenoso', { state: 'vegetacao', fertility: 45, ph: 4.9, weeds: 70, compaction: 55 });
  await planting(t1, 'soja', 55, 62);
  await planting(t2, 'soja', 100, 118);

  const tr260 = await machine(faz1, '4x4 260', 'Trator principal', 3120, 86, p1.id);
  await machine(faz1, 'T-180', null, 5400, 71, p1.id);
  await machine(faz1, 'PL-24 (24 linhas)', null, 1850, 88, p1.id);
  await machine(faz1, 'PA-2000 (24 m)', null, 2200, 80, p1.id);
  await machine(faz1, 'DF-12 (lanço 18 m)', null, 900, 92, p1.id);
  await machine(faz1, 'DC-8 (10 m)', null, 700, 90, p1.id);
  await machine(faz1, 'GN-60 niveladora', null, 1500, 84, p1.id);
  await machine(faz1, 'SB-7 (7 hastes)', null, 400, 95, p1.id);
  await machine(faz1, 'C-7 Axial', 'Colheitadeira', 2600, 83, p1.id);
  await machine(faz1, 'Draper 30 pés', null, 2600, 85, p1.id);
  await machine(faz1, 'D-40 pulverizador', 'Drone', 180, 97, p1.id);
  void tr260;

  // ---- Fazenda Boa Esperança ----
  const [p2] = await sql`INSERT INTO properties (org_id, name, city_id, lat, lon, width_m, height_m, is_demo, purchase_cents)
                         VALUES (${faz2}, 'Sítio Boa Esperança', ${await city('Sinop')}, -11.93, -55.42, 2200, 1600, true, 900000000) RETURNING id`;
  const t5 = await field(p2.id, 'Gleba 1', [[150, 150], [1100, 120], [1150, 750], [180, 800]], 'argiloso', { state: 'germinando' });
  await field(p2.id, 'Gleba 2', [[1250, 150], [2000, 200], [1950, 1350], [1300, 1300]], 'medio', { state: 'palhada' });
  await planting(t5, 'soja', 9, 10);
  await machine(faz2, 'TX-110', null, 7800, 64, p2.id);
  await machine(faz2, 'PL-12 (12 linhas)', null, 4100, 70, p2.id);

  // ---- Terras à venda ----
  for (const [title, c, area, price, soil, fert1] of [
    ['Área de cerrado aberto — 320 ha', 'Primavera do Leste', 320, 5_200_000_00, 'argiloso', 55],
    ['Fazenda em Rio Verde — 210 ha', 'Rio Verde', 210, 4_600_000_00, 'argiloso', 70],
    ['Lavoura no oeste do Paraná — 95 ha', 'Cascavel', 95, 3_100_000_00, 'argiloso', 78],
    ['Área no MATOPIBA — 600 ha', 'Luís Eduardo Magalhães', 600, 4_800_000_00, 'arenoso', 40],
  ] as const) {
    const side = Math.sqrt(area * 10_000);
    await sql`INSERT INTO land_listings (city_id, title, area_ha, price_cents, soil_type, fertility, polygon, is_demo)
              VALUES (${await city(c)}, ${title + ' (demo)'}, ${area}, ${price}, ${soil}, ${fert1}, ${[[100, 100], [100 + side, 100], [100 + side, 100 + side], [100, 100 + side]]}::jsonb, true)`;
  }

  // ---- Frota rodoviária ----
  const [vJoao] = await sql`INSERT INTO vehicles (owner_user_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg, odometer_km, condition_pct, purchase_value_cents, is_demo)
                            VALUES (${joao}, 'ONO1A23', 'Genérico', 'Cavalo 6x2 + carreta LS graneleira', 'carreta_ls_6e', 'graneleira', 16500, 48500, 412300, 82, 92000000, true) RETURNING id`;
  const [vMaria] = await sql`INSERT INTO vehicles (owner_org_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg, odometer_km, condition_pct, assigned_driver_id, purchase_value_cents, is_demo)
                             VALUES (${transp}, 'ONO2B34', 'Genérico', 'Rodotrem graneleiro', 'rodotrem_9e', 'graneleira', 25000, 74000, 188900, 90, ${maria}, 145000000, true) RETURNING id`;
  await sql`INSERT INTO vehicles (owner_org_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg, odometer_km, purchase_value_cents, is_demo) VALUES
            (${transp}, 'ONO3C45', 'Genérico', 'Bitrem graneleiro', 'bitrem_7e', 'graneleira', 19500, 57000, 254000, 115000000, true),
            (${transp}, 'ONO4D56', 'Genérico', 'Carreta tanque 5 eixos', 'carreta_5e', 'tanque', 15000, 41500, 301000, 78000000, true)`;

  // ---- Pedidos, fretes e cargas ----
  const mkTrade = async (kind: string, buyer: Id, seller: Id, code: string, qty: number, price: number, origin: Id, dest: Id, payer: Id, days: number, prio: string, actor: Id) => {
    const pid = await product(code);
    const q = await quoteRoute(origin, dest, pid, qty);
    const [t] = await sql`SELECT trade_create(${kind}, ${buyer}, ${seller}, ${pid}, ${qty}::numeric, ${price}::numeric, ${origin}, ${dest}, ${payer}, ${q.price_per_t_cents}::bigint,
                           ${q.distance_km}::numeric, ${{ ...q.quote, config: q.config, distancia_origem: 'estimada' }}::jsonb, sim_now() + make_interval(days => ${days}), ${prio}, ${actor},
                           ${'demo:' + kind + ':' + code + ':' + qty}, true) AS id`;
    const [o] = await sql`SELECT freight_order_id AS id FROM trade_orders WHERE id = ${t.id}`;
    await sql`UPDATE freight_orders SET is_demo = true WHERE id = ${o.id}`;
    return o.id as Id;
  };
  const priceOf = async (code: string) => Number((await sql`SELECT current_price FROM products WHERE code = ${code}`)[0].current_price);

  // 1) Exemplo do documento: fazenda precisa receber 1.200 t de fertilizante
  const frUreia = await mkTrade('compra_insumo', faz1, fert, 'ureia', 1_200_000, await priceOf('ureia'), fertF, f1Dep, faz1, 12, 'alta', prodU);
  // 2) Cooperativa vende soja para o terminal ferroviário
  const frSoja = await mkTrade('venda_producao', trading, coop, 'soja', 2_000_000, Math.round(await priceOf('soja') * 0.99 * 10000) / 10000, silo1, tradF, coop, 15, 'alta', coopU);
  // 3) Produtor vende soja para a cooperativa (cooperado)
  await mkTrade('venda_producao', coop, faz1, 'soja', 300_000, Math.round(await priceOf('soja') * 0.98 * 10000) / 10000, f1Silo, silo1, faz1, 10, 'normal', prodU);
  // 4) Diesel urgente para a fazenda
  await mkTrade('compra_insumo', faz1, combust, 'diesel_s10', 7_000, await priceOf('diesel_s10'), combF, f1Tank, faz1, 3, 'urgente', prodU);
  // 5) Sementes para a fazenda cooperada
  await mkTrade('compra_insumo', faz2, sementes, 'semente_soja_cert', 8_000, await priceOf('semente_soja_cert'), semF, f2Dep, faz2, 8, 'normal', coopU);
  // 6) Transferência interna: milho do silo para a fábrica de ração
  {
    const pid = await product('milho');
    const q = await quoteRoute(silo2, fabMp, pid, 500_000);
    await sql`SELECT freight_create_order(${coop}, ${silo2}, ${fabMp}, ${pid}, 500000, ${q.price_per_t_cents}::bigint, ${q.distance_km}::numeric,
              ${{ ...q.quote, config: q.config }}::jsonb, sim_now() + interval '6 days', 'normal', ${coopU}, 'demo:transf:milho', NULL, NULL, NULL, NULL,
              'Abastecimento da fábrica de ração', true)`;
  }

  // Histórico: entregas já realizadas (declaradas — dados demonstrativos)
  for (const [driver, veh] of [[joao, vJoao.id], [maria, vMaria.id], [joao, vJoao.id]] as const) {
    const [l] = await sql`SELECT freight_reserve(${frSoja}, ${driver}, ${veh}, NULL, ${driver}) AS id`;
    await sql`SELECT freight_transition(${l.id}, 'em_transito', 'sistema', ${driver}, '{"demo": true}'::jsonb)`;
    await sql`SELECT freight_deliver(${l.id}, ${Math.round(Math.random() * 30) / 10}::numeric, '{"origem": "dados demonstrativos"}'::jsonb, 'declarada', 'sistema', ${driver},
              ${380 + Math.round(Math.random() * 40)}::numeric, ${170 + Math.round(Math.random() * 25)}::numeric)`;
  }
  // Situação atual no pátio do Silo 1 (uma bica de expedição): João carregando, Maria na fila atrás dele.
  const [lj] = await sql`SELECT freight_reserve(${frSoja}, ${joao}, ${vJoao.id}, NULL, ${joao}) AS id`;
  const [lm] = await sql`SELECT freight_reserve(${frSoja}, ${maria}, ${vMaria.id}, NULL, ${maria}) AS id`;
  await enqueue(lj.id, 'carga', 'sistema');
  await enqueue(lm.id, 'carga', 'sistema');
  void frUreia;

  // ---- Comunicação: apelidos de rádio e algumas mensagens de exemplo ----
  await sql`UPDATE users SET radio_callsign = 'Batista 163' WHERE id = ${joao}`;
  await sql`UPDATE users SET radio_callsign = 'Maria TC' WHERE id = ${maria}`;
  await sql`UPDATE users SET radio_callsign = 'Base TransCerrado' WHERE id = ${transU}`;
  const chat: [string, string, string][] = [
    [joao, 'geral', 'Bom dia, pessoal! Fila do Silo 1 em Lucas andando bem hoje.'],
    [maria, 'geral', 'Bom dia! Tô logo atrás de você, João. Uns 3 minutinhos e é minha vez.'],
    [prodU, 'geral', 'Colheita começando no Talhão Sul aqui em Sorriso. Vai ter soja pra puxar essa semana.'],
    [transU, `org-${transp}`, 'Maria, depois do terminal de Rondonópolis tem carga de volta. Me avisa quando descarregar.'],
    [maria, `org-${transp}`, 'Combinado! Saio do pátio assim que assinar a nota.'],
    [joao, 'uf-MT', 'Atenção na BR-163 depois de Lucas: o Posto Graneleiro está com o diesel em conta.'],
  ];
  for (const [u, ch, body] of chat) await sql`INSERT INTO chat_messages (channel, user_id, body) VALUES (${ch}, ${u}, ${body})`;

  // ---- Mercado: histórico virtual e um exemplo de cotação claramente fictícia ----
  const prods = await sql`SELECT id, current_price::float8 AS p FROM products WHERE category IN ('grao','fertilizante','combustivel','racao','industrializado','semente')`;
  for (const p of prods) {
    // passeio aleatório gerado de trás para frente, terminando perto do preço atual (sem salto no gráfico)
    let price = p.p;
    for (let d = 1; d <= 60; d++) {
      price = Math.max(p.p * 0.85, Math.min(p.p * 1.15, price / (1 + (Math.random() - 0.48) * 0.02)));
      await sql`INSERT INTO product_price_history (product_id, sim_at, price, source, note) VALUES (${p.id}, sim_now() - make_interval(days => ${d}), ${Math.round(price * 10000) / 10000}, 'dinamico', 'Histórico gerado para demonstração')`;
    }
  }
  await sql`INSERT INTO market_quotes (product_id, label, market_place, value, unit, currency, source, kind, reference_date, note, is_demo)
            VALUES ((SELECT id FROM products WHERE code = 'soja'), 'Soja — EXEMPLO FICTÍCIO', 'Praça fictícia', 123.45, 'R$/sc 60 kg', 'BRL', 'EXEMPLO (não é cotação real)', 'admin',
                    current_date, 'Valor inventado apenas para demonstrar a tela. Cadastre ou importe cotações reais autorizadas.', true)`;

  // ---- Clima simulado: evento de chuva intensa em Sinop daqui a 2 dias ----
  await sql`INSERT INTO weather_events (city_id, type, intensity, starts_sim, ends_sim, note, created_by)
            VALUES (${await city('Sinop')}, 'chuva_intensa', 0.7, sim_now() + interval '2 days', sim_now() + interval '3 days', 'Evento simulado de demonstração', ${admin})`;

  // ---- Mapeamentos de exemplo para o ETS2 (substituir pelos IDs reais do seu mapa) ----
  await sql`INSERT INTO game_company_map (game, map_mod, game_company_id, game_city_id, label, facility_id, is_example) VALUES
            ('ets2', 'EXEMPLO', 'exemplo_fornecedor_fertilizante', NULL, 'Substitua pelo ID da empresa no seu mapa', ${fertF}, true),
            ('ets2', 'EXEMPLO', 'exemplo_fazenda_santa_aurora', NULL, 'Substitua pelo ID da empresa no seu mapa', ${f1Dep}, true)`;
  await sql`INSERT INTO game_cargo_map (game, map_mod, game_cargo_id, product_id, label, is_example) VALUES
            ('ets2', 'EXEMPLO', 'exemplo_fertilizante', ${await product('ureia')}, 'Substitua pelo ID da carga no seu mapa', true)`;

  await sql`INSERT INTO notifications (org_id, kind, severity, title, body) VALUES
            (${coop}, 'boas_vindas', 'info', 'Bem-vindo ao ONOOBI AGRO LOG', 'Todos os dados desta organização são fictícios (demonstração).')`;
  console.log('[seed] pronto. Logins (senha onoobi123): admin@, cooperativa@, produtor@, transportadora@, motorista@, motorista2@ — domínio onoobi.demo');
}

if (import.meta.main) {
  const { migrate } = await import('./migrate');
  await migrate();
  await seedDemo();
  await sql.close();
}
