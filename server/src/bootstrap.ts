// Primeira inicialização de um servidor novo (Render, VPS, Docker...).
// Roda a cada início, mas só cria o que estiver faltando — nunca apaga nem sobrescreve nada.
//
//  1. Administrador: se ADMIN_EMAIL e ADMIN_PASSWORD estiverem definidos e a conta não existir,
//     ela é criada já como administradora. Se existir, só é promovida (a senha NÃO é trocada).
//  2. Mundo base: se ainda não houver nenhum agente automatizado (NPC), cria fornecedores,
//     compradores, a concessionária e as unidades deles, para a economia funcionar desde o
//     primeiro dia. Nada de contas de demonstração e nada de senha conhecida.
//     Desligue com BASE_WORLD=off.
//  3. Fretes iniciais: com o mundo base recém-criado, publica alguns fretes dos agentes para os
//     primeiros motoristas já encontrarem trabalho.
import { hashPassword } from './auth';
import { sql, type Db } from './db';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function ensureAdmin(env = process.env): Promise<'criado' | 'promovido' | 'existente' | 'sem_config' | 'senha_curta'> {
  const email = String(env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const password = String(env.ADMIN_PASSWORD ?? '');
  if (!email) {
    const [any] = await sql`SELECT 1 FROM users WHERE is_admin AND NOT is_demo AND status = 'ativo' LIMIT 1`;
    if (!any) console.warn('[início] Ainda não há administrador. Defina ADMIN_EMAIL e ADMIN_PASSWORD e reinicie (ou rode: bun src/create-admin.ts email "Nome").');
    return 'sem_config';
  }
  if (!EMAIL_RE.test(email)) { console.error(`[início] ADMIN_EMAIL inválido: ${email}`); return 'sem_config'; }
  const [u] = await sql`SELECT id, is_admin FROM users WHERE lower(email) = ${email}`;
  if (u) {
    if (u.is_admin) return 'existente';
    await sql`UPDATE users SET is_admin = true, status = 'ativo' WHERE id = ${u.id}`;
    console.log(`[início] ${email} agora é administrador (senha mantida).`);
    return 'promovido';
  }
  if (password.length < 10) {
    console.error('[início] ADMIN_PASSWORD precisa ter pelo menos 10 caracteres — administrador NÃO criado.');
    return 'senha_curta';
  }
  const name = String(env.ADMIN_NAME ?? '').trim() || 'Administrador';
  await sql.begin(async (tx) => {
    const [nu] = await tx`INSERT INTO users (email, name, password_hash, is_admin) VALUES (${email}, ${name}, ${await hashPassword(password)}, true) RETURNING id`;
    let [adm] = await tx`SELECT id FROM organizations WHERE type = 'administracao' ORDER BY created_at LIMIT 1`;
    if (!adm) [adm] = await tx`INSERT INTO organizations (type, name, city_id) VALUES ('administracao', 'ONOOBI — Administração', (SELECT id FROM cities WHERE name = 'Cuiabá' LIMIT 1)) RETURNING id`;
    await tx`INSERT INTO memberships (user_id, org_id, role) VALUES (${nu.id}, ${adm.id}, 'proprietario') ON CONFLICT DO NOTHING`;
  });
  console.log(`[início] administrador criado: ${email}. Entre no site com esse e-mail e a senha de ADMIN_PASSWORD.`);
  return 'criado';
}

type FacOpts = { unit?: string; cats?: string[]; source?: boolean; sink?: boolean };
type NpcDef = { type: string; name: string; city: string; settings?: object; cash: number;
                fac?: { type: string; name: string } & FacOpts };

// Agentes automatizados do mundo base (todos fictícios). "produtos" = o que vendem/expedem;
// "compra" = o que recebem. Os fretes automáticos ligam cada produto a quem compra aquele produto.
const FERTILIZANTES = ['ureia', 'npk_04_14_08', 'kcl', 'map', 'dap', 'superfosfato_simples', 'calcario', 'gesso_agricola', 'micronutrientes', 'fertilizante_organico'];
const SEMENTES_DEF = ['semente_soja_conv', 'semente_soja_cert', 'semente_soja_prem', 'semente_milho_hibrido', 'semente_cereais_inverno', 'semente_generica',
  'herbicida_dessecante', 'herbicida_seletivo', 'fungicida', 'inseticida', 'inoculante', 'biofertilizante', 'nucleo_nutricional', 'suplemento_mineral'];
export const BASE_WORLD: NpcDef[] = [
  { type: 'fornecedor', name: 'Fertilizantes Horizonte (agente automatizado)', city: 'Rondonópolis', cash: 1_000_000,
    settings: { produtos: FERTILIZANTES, margem_pct: 0 }, fac: { type: 'armazem', name: 'Pátio de expedição Horizonte', source: true } },
  { type: 'fornecedor', name: 'AgroSementes Planalto (agente automatizado)', city: 'Primavera do Leste', cash: 1_000_000,
    settings: { produtos: SEMENTES_DEF, margem_pct: 0 }, fac: { type: 'armazem', name: 'Centro de distribuição Planalto', source: true } },
  { type: 'posto_combustivel', name: 'Distribuidora de Combustíveis Cerrado (agente automatizado)', city: 'Cuiabá', cash: 1_000_000,
    settings: { produtos: ['diesel_s10', 'lubrificante', 'pecas_agricolas'], margem_pct: 0 }, fac: { type: 'tanque_diesel', name: 'Base de distribuição Cerrado', unit: 'L', source: true } },
  { type: 'fornecedor', name: 'Armazéns Gerais Nortão (agente automatizado)', city: 'Sorriso', cash: 1_000_000,
    settings: { produtos: ['soja', 'milho', 'sorgo'], margem_pct: 0 }, fac: { type: 'silo', name: 'Armazém graneleiro Nortão', source: true } },
  { type: 'comprador', name: 'Trading Exportadora Atlântico (agente automatizado)', city: 'Rondonópolis', cash: 100_000_000,
    settings: { compra: ['soja', 'milho', 'algodao_caroco', 'farelo_soja', 'oleo_soja', 'sorgo', 'trigo'], desconto_pct: 1 },
    fac: { type: 'terminal_ferroviario', name: 'Terminal Ferroviário de Rondonópolis', sink: true } },
  { type: 'terminal', name: 'Estação de Transbordo de Miritituba (agente automatizado)', city: 'Itaituba', cash: 100_000_000,
    settings: { compra: ['soja', 'milho'], desconto_pct: 0 }, fac: { type: 'porto', name: 'Estação de Transbordo de Cargas — Miritituba', sink: true } },
  { type: 'comprador', name: 'Confinamento Boi Gordo (agente automatizado)', city: 'Primavera do Leste', cash: 100_000_000,
    settings: { compra: ['racao_bovina', 'milho_processado', 'farelo_milho', 'suplemento_mineral', 'milho', 'sorgo'], desconto_pct: 0 },
    fac: { type: 'armazem', name: 'Recebimento do Confinamento', sink: true } },
  { type: 'comprador', name: 'Revenda Agrícola Teles Pires (agente automatizado)', city: 'Sinop', cash: 50_000_000,
    settings: { compra: [...FERTILIZANTES, ...SEMENTES_DEF], desconto_pct: 3 }, fac: { type: 'deposito_insumos', name: 'Depósito da Revenda Teles Pires', sink: true } },
  { type: 'comprador', name: 'Rede de Postos da BR-163 (agente automatizado)', city: 'Lucas do Rio Verde', cash: 20_000_000,
    settings: { compra: ['diesel_s10', 'lubrificante'], desconto_pct: 2 }, fac: { type: 'tanque_diesel', name: 'Tanques da Rede BR-163', unit: 'L', sink: true } },
  { type: 'concessionaria', name: 'Concessionária Agro Center (agente automatizado)', city: 'Sorriso', cash: 50_000_000,
    fac: { type: 'patio', name: 'Pátio da Concessionária Agro Center', source: true } },
];

async function createNpc(tx: Db, d: NpcDef) {
  const [c] = await tx`SELECT id FROM cities WHERE name = ${d.city} LIMIT 1`;
  if (!c) throw new Error(`cidade ${d.city} ausente nos dados de referência`);
  const [o] = await tx`INSERT INTO organizations (type, name, city_id, is_npc, settings)
                       VALUES (${d.type}::org_type, ${d.name}, ${c.id}, true, ${d.settings ?? {}}::jsonb) RETURNING id`;
  await tx`SELECT onc_transfer(system_account('emissao'), org_wallet(${o.id}), ${Math.round(d.cash * 100)}::bigint, 'emissao_npc',
           'Caixa inicial do agente automatizado (mundo base)', ${'base:fund:' + o.id}, 'organization', ${o.id}, NULL)`;
  if (d.fac) {
    const f = d.fac;
    await tx`INSERT INTO facilities (org_id, type, name, city_id, capacity, capacity_unit, allowed_categories, infinite_source, infinite_sink)
             VALUES (${o.id}, ${f.type}::facility_type, ${f.name}, ${c.id}, 1, ${f.unit ?? 'kg'}, ${f.cats ?? null}::text[]::product_category[], ${!!f.source}, ${!!f.sink})`;
  }
}

/** Cria o mundo base se ainda não houver nenhum agente automatizado. Devolve true se criou. */
export async function ensureBaseWorld(env = process.env): Promise<boolean> {
  if (env.BASE_WORLD === 'off') return false;
  const [npc] = await sql`SELECT 1 FROM organizations WHERE is_npc LIMIT 1`;
  if (npc) return false;
  await sql.begin(async (tx) => {
    for (const d of BASE_WORLD) await createNpc(tx, d);
    // Caixa do ONOOBI BANK para os empréstimos virtuais
    await tx`SELECT onc_transfer(system_account('emissao'), system_account('banco'), 20000000000::bigint, 'emissao_npc',
             'Caixa inicial do ONOOBI BANK (mundo base)', 'base:banco', NULL, NULL, NULL)`;
    // O relógio da simulação começa hoje
    await tx`UPDATE sim_clock SET sim_now = now(), last_real_tick = now() WHERE id = 1`;
  });
  console.log(`[início] mundo base criado: ${BASE_WORLD.length} agentes automatizados (fornecedores, compradores e concessionária).`);
  return true;
}

/** Tudo o que um servidor novo precisa, na ordem certa. Erros aqui não derrubam o servidor. */
export async function bootstrap(env = process.env) {
  try { await ensureAdmin(env); } catch (e) { console.error('[início] falha ao criar o administrador', e); }
  try {
    if (await ensureBaseWorld(env)) {
      const { primeNpcFreights } = await import('./worker');
      const n = await primeNpcFreights(4);
      if (n) console.log(`[início] ${n} fretes iniciais publicados pelos agentes automatizados.`);
    }
  } catch (e) { console.error('[início] falha ao criar o mundo base', e); }
  try {
    const { ensureLandListings } = await import('./services/farmstart');
    const n = await ensureLandListings();
    if (n) console.log(`[início] ${n} terras à venda publicadas (valores virtuais).`);
  } catch (e) { console.error('[início] falha ao publicar terras à venda', e); }
}
