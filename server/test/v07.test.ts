// Gerenciamento logístico, rastreamento, terminal embarcado e central de setores — testes com Postgres real.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_v07test_${process.pid}`;
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, `/${DB_NAME}`);
let base = '';
let server: any;
let sql: any;
let ingest: any;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};
const dev: Record<string, string> = {};
let transp = '';
let clock = Date.now();
let odo = 10000;

async function api(path: string, opts: { method?: string; body?: unknown; as?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(base + path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json().catch(() => null) : null, res };
}
/** Leitura de telemetria do jogo (como o plugin manda): velocidade em m/s, coordenadas do mapa do jogo. */
function state(o: { kmh?: number; x?: number; z?: number; fuel?: number; gt?: number; engine?: boolean; wear?: number; dt?: number; limit?: number }) {
  clock += o.dt ?? 1000;
  odo += ((o.kmh ?? 0) * (o.dt ?? 1000)) / 3_600_000;
  return { t: clock, k: 'state', d: { speed: (o.kmh ?? 0) / 3.6, limit: (o.limit ?? 80) / 3.6, x: o.x ?? 1000, y: 0, z: o.z ?? 2000, fuel: o.fuel ?? 400, fuel_cap: 800, fuel_avg: 0.35,
    odo, engine: o.engine ?? true, pbrake: (o.kmh ?? 0) < 1, wear: { engine: o.wear ?? 0.1, transmission: 0.05, cabin: 0.02, chassis: 0.03, wheels: 0.04 },
    trailer: { connected: true, cargo_damage: 0 }, job_cargo_damage: 0, game_time: o.gt ?? 600, rest_stop: 500, local_scale: 19, paused: false } };
}
const send = (who: string, packets: any[]) => ingest({ id: dev[who], user_id: ids[who] }, packets, { plugin: 'teste', game: 'eut2' });
const ledgerSum = async () => Number((await sql`SELECT COALESCE(SUM(amount_cents), 0)::float8 AS s FROM postings`)[0].s);
const orgBalance = async (org: string) => Number((await sql`SELECT balance_cents::float8 AS b FROM accounts WHERE id = org_wallet(${org})`)[0].b);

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
  ({ ingest } = await import('../src/services/telemetry'));
  const { startServer } = await import('../src/app');
  server = startServer(0);
  base = `http://localhost:${server.port}`;
  for (const who of ['admin', 'motorista', 'motorista2', 'produtor', 'transportadora']) {
    const r = await api('/api/auth/login', { body: { email: `${who}@onoobi.demo`, password: 'onoobi123' } });
    tokens[who] = r.json.token;
    ids[who] = (await api('/api/me', { as: who })).json.id;
  }
  const { encryptSecret } = await import('../src/crypto');
  for (const who of ['motorista', 'motorista2']) {
    const [d] = await sql`INSERT INTO telemetry_devices (user_id, name, secret_enc) VALUES (${ids[who]}, 'PC de teste', ${encryptSecret('x')}) RETURNING id`;
    dev[who] = d.id;
  }
  [{ id: transp }] = await sql`SELECT id FROM organizations WHERE type = 'transportadora' AND name LIKE 'TransCerrado%'`;
}, 120_000);
afterAll(async () => {
  server?.stop(true);
  await sql?.close();
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`).catch(() => {});
  await admin.close();
});

describe('banco e permissões', () => {
  test('migração 0015: macros padrão, cargos novos, regras e nada apagado', async () => {
    const [v] = await sql`SELECT value FROM schema_info WHERE key = 'schema_version'`;
    expect(Number(v.value)).toBeGreaterThanOrEqual(15);
    const macros = await sql`SELECT numero, code FROM tracker_macros WHERE org_id IS NULL ORDER BY numero`;
    expect(macros.length).toBe(22);
    expect(macros[0].code).toBe('inicio_jornada');
    expect(macros[21].code).toBe('emergencia');
    const cargos = await sql`SELECT code, painel FROM cargos WHERE code IN ('operador_rastreamento','gerente_logistica') ORDER BY code`;
    expect(cargos.map((c: any) => c.painel)).toEqual(['logistica', 'rastreamento']);
    const [s] = await sql`SELECT value FROM settings WHERE key = 'tacografo'`;
    expect(s.value.base_tempo).toBe('jogo');
    expect(await ledgerSum()).toBe(0);
  });

  test('cópia de segurança antes de mudar o banco', async () => {
    const { backupBeforeMigrate } = await import('../src/migrate');
    await backupBeforeMigrate('9999_teste.sql', false);
    const [b] = await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'onoobi_backup_%9999_teste' LIMIT 1`;
    expect(b).toBeTruthy();
    const [{ n }] = await sql.unsafe(`SELECT COUNT(*)::int AS n FROM "${b.nspname}".users`);
    const [{ m }] = await sql`SELECT COUNT(*)::int AS m FROM users`;
    expect(n).toBe(m);
    const [{ j }] = await sql.unsafe(`SELECT COUNT(*)::int AS j FROM "${b.nspname}".postings`);
    expect(j).toBeGreaterThan(0);
    await sql.unsafe(`DROP SCHEMA "${b.nspname}" CASCADE`);
  });

  test('central de frota: motorista não entra; transportadora vê a frota dela; administração vê todas', async () => {
    expect((await api('/api/frota/resumo', { as: 'motorista' })).status).toBe(403);
    expect((await api('/api/frota/resumo', { as: 'produtor' })).status).toBe(403);
    const t = await api('/api/frota/veiculos', { as: 'transportadora' });
    expect(t.status).toBe(200);
    expect(t.json.map((x: any) => x.user_id)).toContain(ids.motorista2);
    expect(t.json.map((x: any) => x.user_id)).not.toContain(ids.motorista);
    const a = await api('/api/frota/veiculos', { as: 'admin' });
    expect(a.json.map((x: any) => x.user_id)).toEqual(expect.arrayContaining([ids.motorista, ids.motorista2]));
    // sem telemetria: desconectado, sem dado inventado
    const m = a.json.find((x: any) => x.user_id === ids.motorista);
    expect(m.status).toBe('desconectado');
    expect(m.velocidade_kmh).toBeNull();
    expect(m.origem_dados).toBe('sem telemetria');
    // outra empresa: proibido
    const [coop] = await sql`SELECT id FROM organizations WHERE type = 'cooperativa' LIMIT 1`;
    expect((await api(`/api/frota/veiculos?org_id=${coop.id}`, { as: 'transportadora' })).status).toBe(403);
    expect((await api(`/api/frota/veiculos/${ids.motorista}`, { as: 'transportadora' })).status).toBe(403);
  });

  test('Operador de Rastreamento (cargo) acessa todas as frotas', async () => {
    const [{ cargo }] = await sql`SELECT cargo FROM users WHERE id = ${ids.produtor}`;
    await sql`UPDATE users SET cargo = 'operador_rastreamento' WHERE id = ${ids.produtor}`;
    const r = await api('/api/frota/veiculos', { as: 'produtor' });
    expect(r.status).toBe(200);
    expect(r.json.map((x: any) => x.user_id)).toContain(ids.motorista);
    await sql`UPDATE users SET cargo = ${cargo} WHERE id = ${ids.produtor}`;
  });
});

describe('rastreamento pela telemetria', () => {
  test('posição, velocidade e estado vêm da telemetria; o terminal do motorista recebe tudo', async () => {
    await send('motorista2', [state({ kmh: 62, x: 1000, z: 2000 }), state({ kmh: 64, x: 1010, z: 2000 })]);
    const v = (await api('/api/frota/veiculos', { as: 'transportadora' })).json.find((x: any) => x.user_id === ids.motorista2);
    expect(v.status).toBe('movimento');
    expect(v.velocidade_kmh).toBe(64);
    expect(v.posicao).toEqual({ x: 1010, z: 2000 });
    expect(v.combustivel_pct).toBe(50);
    expect(v.origem_dados).toBe('telemetria');
    expect(v.carga?.code).toBeTruthy();
    const t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.status).toBe(200);
    expect(t.json.macros.length).toBe(22);
    expect(t.json.estado.conn).toBe('online');
    expect(t.json.org.id).toBe(transp);
    const det = await api(`/api/frota/veiculos/${ids.motorista2}`, { as: 'transportadora' });
    expect(det.status).toBe(200);
    expect(det.json.velocidade_kmh).toBe(64);
  });

  test('frenagem brusca medida entre leituras próximas vira ocorrência', async () => {
    await send('motorista2', [state({ kmh: 80, dt: 250 }), state({ kmh: 55, dt: 250 })]);
    const [r] = await sql`SELECT level, data FROM risk_events WHERE user_id = ${ids.motorista2} AND kind = 'frenagem_brusca'`;
    expect(r).toBeTruthy();
    expect(r.data.desaceleracao_kmh_s).toBeGreaterThanOrEqual(90);
  });

  test('perda de comunicação durante a viagem é detectada', async () => {
    const [l] = await sql`SELECT id FROM freight_loads WHERE driver_user_id = ${ids.motorista2} AND status NOT IN ('entregue','cancelado')`;
    const old = await sql`SELECT status::text AS s FROM freight_loads WHERE id = ${l.id}`;
    await sql`UPDATE freight_loads SET status = 'em_transito' WHERE id = ${l.id}`;
    await sql`UPDATE telemetry_state SET updated_at = now() - interval '10 minutes' WHERE user_id = ${ids.motorista2}`;
    const { processFleet } = await import('../src/services/fleet');
    await processFleet();
    const [r] = await sql`SELECT kind, level FROM risk_events WHERE user_id = ${ids.motorista2} AND kind = 'perda_comunicacao'`;
    expect(r?.level).toBe('amarelo');
    await sql`UPDATE freight_loads SET status = ${old[0].s}::load_status WHERE id = ${l.id}`;
    await send('motorista2', [state({ kmh: 0 })]);
  });
});

describe('mensagens, macros e autorizações', () => {
  test('mensagem importante exige confirmação antes de operar; emergência nunca é barrada', async () => {
    const m = await api('/api/frota/mensagens', { as: 'transportadora', body: { to: [ids.motorista2], body: 'Atenção: pesagem obrigatória em Rondonópolis', priority: 'urgente', requires_ack: true, quick_replies: ['Ciente'] } });
    expect(m.status).toBe(200);
    const blocked = await api('/api/rastreador/macro', { as: 'motorista2', body: { macro: 1 } });
    expect(blocked.status).toBe(409);
    expect(blocked.json.erro.codigo).toBe('CONFIRMACAO_PENDENTE');
    const t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.json.pendentes_confirmacao).toBe(1);
    const msg = t.json.mensagens.find((x: any) => x.requires_ack);
    expect(msg.delivered_at === null || typeof msg.delivered_at === 'string').toBe(true);
    const [d] = await sql`SELECT delivered_at FROM tracker_messages WHERE id = ${msg.id}`;
    expect(d.delivered_at).toBeTruthy();   // o terminal recebeu
    expect((await api(`/api/rastreador/mensagens/${msg.id}/confirmar`, { as: 'motorista2', body: {} })).status).toBe(200);
    const ok = await api('/api/rastreador/macro', { as: 'motorista2', body: { macro: 'inicio_jornada' } });
    expect(ok.status).toBe(200);
    expect(ok.json.posicao_origem).toBe('telemetria');
    expect(ok.json.game_x).toBe(1000);
    // resposta do motorista chega à central
    const rep = await api('/api/rastreador/mensagens', { as: 'motorista2', body: { body: 'Ciente', reply_to: msg.id } });
    expect(rep.status).toBe(200);
    const threads = await api('/api/frota/mensagens', { as: 'transportadora' });
    expect(threads.json.find((x: any) => x.user_id === ids.motorista2).nao_lidas).toBe(1);
    const conv = await api(`/api/frota/mensagens/${ids.motorista2}`, { as: 'transportadora' });
    expect(conv.json.some((x: any) => x.body === 'Ciente')).toBe(true);
    // motorista de outra empresa: a transportadora não manda mensagem
    expect((await api('/api/frota/mensagens', { as: 'transportadora', body: { to: [ids.motorista], body: 'oi' } })).status).toBe(403);
  });

  test('solicitação de abastecimento: a central aprova com limite e a empresa paga em ONC', async () => {
    const before = await orgBalance(transp);
    const sum0 = await ledgerSum();
    const r = await api('/api/rastreador/macro', { as: 'motorista2', body: { macro: 11, data: { posto: 'Posto da BR', litros: 300, valor: 1800, motivo: 'combustível 12%' } } });
    expect(r.json.status).toBe('pendente');
    expect(r.json.data.litros).toBe(300);
    const pend = await api('/api/frota/macro-eventos?status=pendente', { as: 'transportadora' });
    expect(pend.json.some((e: any) => e.id === r.json.id)).toBe(true);
    // motorista não aprova o próprio pedido
    expect((await api(`/api/frota/macro-eventos/${r.json.id}/responder`, { as: 'motorista2', body: { decisao: 'aprovada' } })).status).toBe(403);
    const resp = await api(`/api/frota/macro-eventos/${r.json.id}/responder`, { as: 'transportadora', body: { decisao: 'aprovada_limite', limite_onc: 1000, texto: 'Só até 1.000 ONC' } });
    expect(resp.status).toBe(200);
    expect(resp.json.transacao.status).toBe('aprovada');
    expect(Number(resp.json.transacao.amount_cents)).toBe(100000);
    expect(await orgBalance(transp)).toBe(before - 100000);
    expect(await ledgerSum()).toBe(sum0);
    const again = await api(`/api/frota/macro-eventos/${r.json.id}/responder`, { as: 'transportadora', body: { decisao: 'aprovada' } });
    expect(again.status).toBe(409);
    const t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.json.mensagens.some((m: any) => m.kind === 'autorizacao' && m.body.includes('APROVADA COM LIMITE'))).toBe(true);
    const pdf = await fetch(`${base}/api/frota/transacoes/${resp.json.transacao.id}/comprovante`, { headers: { authorization: `Bearer ${tokens.transportadora}` } });
    expect(pdf.status).toBe(200);
    expect(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
  });

  test('macro personalizada e obrigatoriedade por empresa', async () => {
    const c = await api('/api/frota/macros', { as: 'transportadora', body: { org_id: transp, label: 'Chegada à balança', tipo: 'informativa' } });
    expect(c.status).toBe(200);
    expect(c.json.numero).toBeGreaterThanOrEqual(23);
    const [sys] = await sql`SELECT id FROM tracker_macros WHERE org_id IS NULL AND code = 'parada_alimentacao'`;
    const e = await api(`/api/frota/macros/${sys.id}`, { method: 'PUT', as: 'transportadora', body: { org_id: transp, obrigatoria: true } });
    expect(e.status).toBe(200);
    expect(e.json.org_id).toBe(transp);
    const t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.json.macros.find((m: any) => m.code === 'chegada_a_balanca')).toBeTruthy();
    expect(t.json.macros.find((m: any) => m.code === 'parada_alimentacao').obrigatoria).toBe(true);
    // o autônomo continua com as macros do sistema
    const j = await api('/api/rastreador', { as: 'motorista' });
    expect(j.json.macros.find((m: any) => m.code === 'chegada_a_balanca')).toBeFalsy();
    expect((await api('/api/frota/macros', { as: 'transportadora', body: { label: 'Sistema' } })).status).toBe(200); // a única empresa dele
    expect((await api(`/api/frota/macros/${sys.id}`, { method: 'PUT', as: 'motorista2', body: { obrigatoria: false } })).status).toBe(403);
  });
});

describe('plano de viagem, checklist, rede e cartão', () => {
  test('plano de viagem gerado para a carga; o motorista propõe rota e a transportadora aprova', async () => {
    const [l] = await sql`SELECT id FROM freight_loads WHERE driver_user_id = ${ids.motorista2} AND status NOT IN ('entregue','cancelado')`;
    const g = await api(`/api/frota/planos/carga/${l.id}/gerar`, { as: 'transportadora', body: {} });
    expect(g.status).toBe(200);
    expect(g.json.status).toBe('ativo');
    expect(g.json.distancia_km).toBeGreaterThan(0);
    expect(g.json.coordenadas).toBe('aguardando a telemetria aprender os locais');
    const prop = await api('/api/rastreador/rota', { as: 'motorista2', body: { pontos: [{ nome: 'Posto Graneleiro', x: 1500, z: 2500 }], rodovias: 'BR-163, BR-364', note: 'Desvio por obras' } });
    expect(prop.json.status).toBe('proposta');
    const list = await api('/api/frota/planos', { as: 'transportadora' });
    expect(list.json.some((p: any) => p.id === prop.json.id && p.status === 'proposta')).toBe(true);
    expect((await api(`/api/frota/planos/${prop.json.id}/decidir`, { as: 'transportadora', body: { aprovar: true } })).status).toBe(200);
    const [act] = await sql`SELECT id, rodovias, pontos FROM trip_plans WHERE load_id = ${l.id} AND status = 'ativo'`;
    expect(act.id).toBe(prop.json.id);
    expect(act.rodovias).toEqual(['BR-163', 'BR-364']);
  });

  test('checklist obrigatório com aprovação da transportadora libera a saída', async () => {
    const cfg = await api('/api/frota/config', { method: 'PUT', as: 'transportadora', body: { org_id: transp, checklist_obrigatorio: true, checklist_aprovacao: true, somente_rede: true, parada_max_min: 60 } });
    expect(cfg.status).toBe(200);
    expect(cfg.json.configurada).toBe(true);
    let t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.json.checklist.exigido).toBe(true);
    expect(t.json.checklist.liberado).toBe(false);
    const { assertCanDepart } = await import('../src/services/fleet');
    const [l] = await sql`SELECT id FROM freight_loads WHERE driver_user_id = ${ids.motorista2} AND status NOT IN ('entregue','cancelado')`;
    await expect(assertCanDepart(ids.motorista2, l.id)).rejects.toThrow('checklist');
    const incompleto = await api('/api/rastreador/checklist', { as: 'motorista2', body: { itens: [{ code: 'pneus', ok: true }] } });
    expect(incompleto.status).toBe(400);
    const itens = ['pneus', 'freios', 'iluminacao', 'combustivel', 'caminhao', 'implemento', 'documentacao', 'peso', 'engate', 'autorizacao'].map((code) => ({ code, ok: code !== 'iluminacao', obs: code === 'iluminacao' ? 'Lanterna traseira queimada' : null }));
    const c = await api('/api/rastreador/checklist', { as: 'motorista2', body: { itens, observacoes: 'Trocar lanterna no posto' } });
    expect(c.status).toBe(200);
    expect(c.json.status).toBe('enviado');
    expect(c.json.falhas).toBe(1);
    const [row] = await sql`SELECT telemetria FROM trip_checklists WHERE id = ${c.json.id}`;
    expect(row.telemetria.origem).toBe('telemetria');
    const pend = await api('/api/frota/checklists?status=enviado', { as: 'transportadora' });
    expect(pend.json.length).toBe(1);
    expect((await api(`/api/frota/checklists/${c.json.id}/revisar`, { as: 'transportadora', body: { aprovar: true, note: 'Pode sair; troque a lanterna' } })).status).toBe(200);
    t = await api('/api/rastreador', { as: 'motorista2' });
    expect(t.json.checklist.liberado).toBe(true);
    await assertCanDepart(ids.motorista2, l.id);
  });

  test('rede conveniada + cartão: abastecimento no posto da rede é aprovado; fora da rede fica irregular e restringe reservas', async () => {
    const e = await api('/api/frota/conveniados', { as: 'transportadora', body: { org_id: transp, name: 'Posto Graneleiro BR-163', kind: 'posto', cidade: 'Lucas do Rio Verde',
      game_x: 5000, game_z: 5000, raio_m: 300, precos: { diesel_s10: 6 }, servicos: ['diesel', 'arla'], horario: '24h' } });
    expect(e.status).toBe(200);
    const card = await api('/api/frota/cartoes', { as: 'transportadora', body: { org_id: transp, user_id: ids.motorista2, limites: { litros_max: 300, diario_onc: 5000 } } });
    expect(card.status).toBe(200);
    expect(card.json.numero).toMatch(/^ONC \d{4} \d{4} \d{4} \d{4}$/);
    const bal = await orgBalance(transp);
    // o primeiro abastecimento é o da autorização excepcional (já paga na aprovação): não cobra de novo
    await send('motorista2', [state({ kmh: 0, x: 5010, z: 5005, fuel: 300 }), state({ kmh: 0, x: 5010, z: 5005, fuel: 400 })]);
    expect((await sql`SELECT COUNT(*)::int AS n FROM card_transactions WHERE origem = 'telemetria'`)[0].n).toBe(0);
    const [aut] = await sql`SELECT response FROM tracker_macro_events WHERE code = 'solicitar_abastecimento' AND user_id = ${ids.motorista2}`;
    expect(aut.response.consumida).toBe(true);
    expect(await orgBalance(transp)).toBe(bal);
    // no posto da rede: tanque sobe 100 L parado
    await send('motorista2', [state({ kmh: 0, x: 5010, z: 5005, fuel: 300 }), state({ kmh: 0, x: 5010, z: 5005, fuel: 400 })]);
    const [ok] = await sql`SELECT status, amount_cents::float8 AS v, litros::float8, establishment_id, origem FROM card_transactions WHERE origem = 'telemetria' ORDER BY created_at LIMIT 1`;
    expect(ok.status).toBe('aprovada');
    expect(ok.v).toBe(60000);   // 100 L × 6 ONC (preço do posto)
    expect(ok.establishment_id).toBe(e.json.id);
    expect(await orgBalance(transp)).toBe(bal - 60000);
    expect(await ledgerSum()).toBe(0);
    // fora da rede: irregular, sem cobrança, ocorrência e restrição
    await send('motorista2', [state({ kmh: 0, x: 9000, z: 9000, fuel: 300 }), state({ kmh: 0, x: 9000, z: 9000, fuel: 420 })]);
    const [irr] = await sql`SELECT status, motivo FROM card_transactions WHERE origem = 'telemetria' AND status <> 'aprovada'`;
    expect(irr.status).toBe('irregular');
    expect(await orgBalance(transp)).toBe(bal - 60000);
    const [risk] = await sql`SELECT level, acoes FROM risk_events WHERE user_id = ${ids.motorista2} AND kind = 'abastecimento_irregular'`;
    expect(risk.level).toBe('laranja');
    const [fr] = await sql`SELECT id FROM freight_orders WHERE status IN ('aberto','em_andamento') LIMIT 1`;
    const res = await api(`/api/freights/${fr.id}/reserve`, { as: 'motorista2', body: {} });
    expect(res.status).toBe(409);
    expect(res.json.erro.codigo).toBe('RESTRICAO_OPERACIONAL');
    // a central trata a ocorrência e a restrição cai
    const [rid] = await sql`SELECT id FROM risk_events WHERE user_id = ${ids.motorista2} AND kind = 'abastecimento_irregular'`;
    expect((await api(`/api/frota/risco/${rid.id}/resolver`, { as: 'transportadora', body: { status: 'resolvido', resolution: 'Posto homologado depois' } })).status).toBe(200);
    const res2 = await api(`/api/freights/${fr.id}/reserve`, { as: 'motorista2', body: {} });
    expect(res2.json?.erro?.codigo).not.toBe('RESTRICAO_OPERACIONAL');
  });
});

describe('bloqueio operacional e risco', () => {
  test('bloqueio pedido em movimento espera o caminhão parar; bloqueado não reserva; macro 21 pede liberação', async () => {
    await send('motorista2', [state({ kmh: 70, x: 6000, z: 6000 })]);
    const b = await api('/api/frota/bloqueios', { as: 'transportadora', body: { user_id: ids.motorista2, motivo: 'preventivo', note: 'Conferência de documentos' } });
    expect(b.status).toBe(200);
    expect(b.json.status).toBe('aguardando_parada');
    expect((await api('/api/frota/bloqueios', { as: 'transportadora', body: { user_id: ids.motorista2, motivo: 'preventivo' } })).status).toBe(409);
    await send('motorista2', [state({ kmh: 30, x: 6010, z: 6000 }), state({ kmh: 0, x: 6012, z: 6000 })]);
    const [blk] = await sql`SELECT status FROM vehicle_blocks WHERE id = ${b.json.id}`;
    expect(blk.status).toBe('ativo');
    const v = (await api('/api/frota/veiculos', { as: 'transportadora' })).json.find((x: any) => x.user_id === ids.motorista2);
    expect(v.status).toBe('bloqueado');
    const [fr] = await sql`SELECT id FROM freight_orders WHERE status IN ('aberto','em_andamento') LIMIT 1`;
    const res = await api(`/api/freights/${fr.id}/reserve`, { as: 'motorista2', body: {} });
    expect(res.json.erro.codigo).toBe('VEICULO_BLOQUEADO');
    // confirma as mensagens de bloqueio e pede desbloqueio
    for (const m of (await api('/api/rastreador', { as: 'motorista2' })).json.mensagens.filter((x: any) => x.requires_ack && !x.acked_at)) {
      await api(`/api/rastreador/mensagens/${m.id}/confirmar`, { as: 'motorista2', body: {} });
    }
    const mac = await api('/api/rastreador/macro', { as: 'motorista2', body: { macro: 21, data: { motivo: 'Documentos conferidos' } } });
    expect(mac.json.status).toBe('pendente');
    expect((await sql`SELECT status FROM vehicle_blocks WHERE id = ${b.json.id}`)[0].status).toBe('desbloqueio_solicitado');
    await api(`/api/frota/macro-eventos/${mac.json.id}/responder`, { as: 'transportadora', body: { decisao: 'aprovada', texto: 'Liberado' } });
    const [rel] = await sql`SELECT status, released_by FROM vehicle_blocks WHERE id = ${b.json.id}`;
    expect(rel.status).toBe('liberado');
    expect(rel.released_by).toBe(ids.transportadora);
    const [au] = await sql`SELECT COUNT(*)::int AS n FROM audit_log WHERE action IN ('bloqueio_veiculo','desbloqueio_veiculo') AND entity_id = ${b.json.id}`;
    expect(au.n).toBe(2);
  });

  test('entrada em área restrita: ocorrência vermelha e bloqueio automático com o caminhão parado', async () => {
    const c = await api('/api/frota/cercas', { as: 'transportadora', body: { org_id: transp, name: 'Área de risco', kind: 'restrito', game_x: 7000, game_z: 7000, raio_m: 500 } });
    expect(c.status).toBe(200);
    await send('motorista2', [state({ kmh: 0, x: 7100, z: 7050 })]);
    const [r] = await sql`SELECT level, acoes FROM risk_events WHERE user_id = ${ids.motorista2} AND kind = 'area_restrita'`;
    expect(r.level).toBe('vermelho');
    const [blk] = await sql`SELECT status, motivo, automatico FROM vehicle_blocks WHERE user_id = ${ids.motorista2} AND status IN ('ativo','aguardando_parada')`;
    expect(blk.automatico).toBe(true);
    expect(blk.motivo).toBe('irregularidade');
    expect(blk.status).toBe('ativo');
    const risco = await api('/api/frota/risco', { as: 'transportadora' });
    expect(risco.json.eventos[0].level).toBe('vermelho');
    const [open] = await sql`SELECT id FROM vehicle_blocks WHERE user_id = ${ids.motorista2} AND status = 'ativo'`;
    expect((await api(`/api/frota/bloqueios/${open.id}/liberar`, { as: 'admin', body: { note: 'Verificado' } })).status).toBe(200);
  });

  test('emergência do motorista vira ocorrência vermelha para a central', async () => {
    const e = await api('/api/rastreador/macro', { as: 'motorista', body: { macro: 22 } });
    expect(e.status).toBe(200);
    const [r] = await sql`SELECT level, origem FROM risk_events WHERE user_id = ${ids.motorista} AND kind = 'emergencia'`;
    expect(r.level).toBe('vermelho');
    expect(r.origem).toBe('motorista');
    const v = (await api('/api/frota/veiculos', { as: 'admin' })).json.find((x: any) => x.user_id === ids.motorista);
    expect(v.status).toBe('emergencia');
  });
});

describe('tacógrafo e desempenho', () => {
  test('cálculo: direção contínua acima do limite, descanso e interrupção da telemetria', async () => {
    const { computeTacho } = await import('../src/services/tacografo');
    const rows: any[] = [];
    // relógio do jogo acelerado: cada amostra (10 s reais) avança 1 minuto de jogo
    let at = Date.parse('2026-11-30T08:00:00Z'), gt = 480, km0 = 1000;
    const push = (kmh: number, n: number) => {
      for (let i = 0; i < n; i++) { at += 10_000; gt += 1; km0 += (kmh * 10_000) / 3_600_000; rows.push({ at: new Date(at).toISOString(), speed_kmh: kmh, limit_kmh: 80, odometer_km: km0, game_time_min: gt, paused: false, game_x: 0, game_z: 0 }); }
    };
    push(70, 400);            // 400 min de jogo dirigindo
    push(0, 50);              // 50 min parado (descanso)
    push(95, 30);             // excesso (> 80 + 10%)
    at += 5 * 60_000;         // 5 min sem telemetria
    push(60, 10);
    const t = computeTacho(rows, { base_tempo: 'jogo', direcao_continua_max_min: 330, pausa_min: 30, tolerancia_velocidade_pct: 10, parado_descanso_min: 15, jornada_max_min: 600, interjornada_min: 660 });
    expect(t.sem_dados).toBe(false);
    expect(t.totais.direcao_min).toBeGreaterThan(400);
    expect(t.totais.descanso_min).toBeGreaterThanOrEqual(49);
    expect(t.infracoes.some((i: any) => i.tipo === 'direcao_continua')).toBe(true);
    expect(t.infracoes.some((i: any) => i.tipo === 'velocidade')).toBe(true);
    expect(t.interrupcoes.length).toBe(1);
    expect(t.totais.excessos).toBe(1);
    // base em tempo real: as mesmas amostras dão 6× menos minutos (10 s reais por minuto de jogo) e nenhuma infração de direção contínua
    const real = computeTacho(rows, { base_tempo: 'real', direcao_continua_max_min: 330 });
    expect(real.base).toBe('real');
    expect(real.totais.direcao_min).toBeLessThan(t.totais.direcao_min / 4);
    expect(real.infracoes.some((i: any) => i.tipo === 'direcao_continua')).toBe(false);
    expect(computeTacho([], {}).sem_dados).toBe(true);
  });

  test('tacógrafo pela API, em PDF, e pontuação do motorista', async () => {
    // um trecho dirigido (amostras de trajeto a cada 10 s)
    const pk: any[] = [];
    for (let i = 0; i < 15; i++) pk.push(state({ kmh: 60, x: 7600 + i * 170, z: 8000, dt: 10_000 }));
    await send('motorista2', pk);
    const t = await api(`/api/frota/tacografo?user_id=${ids.motorista2}`, { as: 'transportadora' });
    expect(t.status).toBe(200);
    expect(t.json.sem_dados).toBe(false);
    expect(t.json.origem).toContain('telemetria');
    expect((await api(`/api/frota/tacografo?user_id=${ids.motorista2}`, { as: 'motorista' })).status).toBe(403);
    const mine = await api('/api/rastreador/tacografo', { as: 'motorista2' });
    expect(mine.status).toBe(200);
    const pdf = await fetch(`${base}/api/tacografo/pdf?user_id=${ids.motorista2}`, { headers: { authorization: `Bearer ${tokens.transportadora}` } });
    expect(pdf.status).toBe(200);
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
    const d = await api('/api/frota/desempenho', { as: 'transportadora' });
    expect(d.status).toBe(200);
    const m2 = d.json.motoristas.find((x: any) => x.user_id === ids.motorista2);
    expect(m2.score).toBeGreaterThanOrEqual(0);
    expect(m2.score).toBeLessThanOrEqual(100);
    expect(m2.componentes.velocidade.valor).toBeLessThan(100);   // frenagem brusca registrada
    // bonificação configurável, paga da carteira da empresa
    await api('/api/frota/config', { method: 'PUT', as: 'transportadora', body: { org_id: transp, bonus: { ativo: true, faixas: [{ min: 0, onc: 50 }] } } });
    const bal = await orgBalance(transp);
    const ate = new Date(Date.now() + 60_000).toISOString(), de = new Date(Date.now() - 7 * 86400_000).toISOString();
    const f = await api('/api/frota/desempenho/fechar', { as: 'transportadora', body: { org_id: transp, de, ate, pagar_bonus: true } });
    expect(f.status).toBe(200);
    const paid = f.json.resultados.find((r: any) => r.pago);
    expect(paid?.bonus_cents).toBe(5000);
    expect(await orgBalance(transp)).toBe(bal - 5000 * f.json.resultados.filter((r: any) => r.pago).length);
    expect(await ledgerSum()).toBe(0);
    const again = await api('/api/frota/desempenho/fechar', { as: 'transportadora', body: { org_id: transp, de, ate, pagar_bonus: true } });
    expect(again.json.resultados.every((r: any) => r.ja_fechado)).toBe(true);
  });
});

describe('fazenda por categorias: produção e funcionários', () => {
  test('produção (colheitas e estimativa) e equipe com permissões', async () => {
    const me = (await api('/api/me', { as: 'produtor' })).json;
    const farm = me.organizations.find((o: any) => o.type === 'fazenda');
    const p = await api(`/api/farms/${farm.id}/producao`, { as: 'produtor' });
    expect(p.status).toBe(200);
    expect(Array.isArray(p.json.ativas)).toBe(true);
    expect(p.json.origem).toContain('Simulação');
    expect((await api(`/api/farms/${farm.id}/producao`, { as: 'motorista' })).status).toBe(403);
    const eq = await api(`/api/orgs/${farm.id}/equipe`, { as: 'produtor' });
    expect(eq.json.some((m: any) => m.role === 'proprietario')).toBe(true);
    const add = await api(`/api/orgs/${farm.id}/equipe`, { as: 'produtor', body: { email: 'motorista@onoobi.demo', role: 'operador' } });
    expect(add.status).toBe(200);
    expect((await api(`/api/orgs/${farm.id}/equipe`, { as: 'produtor', body: { email: 'motorista@onoobi.demo' } })).status).toBe(409);
    expect((await api(`/api/orgs/${farm.id}/equipe`, { as: 'produtor', body: { email: 'ninguem@x.y' } })).status).toBe(404);
    // operador não gerencia a equipe
    expect((await api(`/api/orgs/${farm.id}/equipe`, { as: 'motorista', body: { email: 'motorista2@onoobi.demo' } })).status).toBe(403);
    expect((await api(`/api/orgs/${farm.id}/equipe/${ids.motorista}`, { method: 'PUT', as: 'produtor', body: { role: 'visualizador' } })).status).toBe(200);
    expect((await api(`/api/orgs/${farm.id}/equipe/${ids.produtor}`, { method: 'DELETE', as: 'produtor' })).status).toBe(403);
    expect((await api(`/api/orgs/${farm.id}/equipe/${ids.motorista}`, { method: 'DELETE', as: 'produtor' })).status).toBe(200);
    const [au] = await sql`SELECT COUNT(*)::int AS n FROM audit_log WHERE action LIKE 'equipe_%'`;
    expect(au.n).toBe(3);
  });
});

describe('central de setores do administrador e uploads do rastreador', () => {
  test('administrador opera como transportadora sem novo login; cada intervenção fica auditada com motivo', async () => {
    expect((await api('/api/admin/setor', { as: 'transportadora' })).status).toBe(403);
    const list = await api('/api/admin/setor', { as: 'admin' });
    expect(list.json.setores.find((s: any) => s.code === 'transportadora').empresas.some((o: any) => o.id === transp)).toBe(true);
    expect((await api('/api/admin/setor', { as: 'admin', body: { setor: 'transportadora', org_id: transp } })).status).toBe(400);   // motivo obrigatório
    const [coop] = await sql`SELECT id FROM organizations WHERE type = 'cooperativa' LIMIT 1`;
    expect((await api('/api/admin/setor', { as: 'admin', body: { setor: 'transportadora', org_id: coop.id, motivo: 'teste' } })).status).toBe(400);
    const s = await api('/api/admin/setor', { as: 'admin', body: { setor: 'transportadora', org_id: transp, motivo: 'Suporte: ajustar regras da frota a pedido do dono' } });
    expect(s.status).toBe(200);
    const me = (await api('/api/me', { as: 'admin' })).json;
    expect(me.setor.org_id).toBe(transp);
    expect(me.organizations[0].id).toBe(transp);
    expect(me.organizations[0].admin_setor).toBe(true);
    expect((await api('/api/frota/config', { method: 'PUT', as: 'admin', body: { org_id: transp, parada_max_min: 90 } })).status).toBe(200);
    const [a] = await sql`SELECT note, entity_id, after FROM audit_log WHERE action = 'intervencao_admin' ORDER BY id DESC LIMIT 1`;
    expect(a.note).toBe('Suporte: ajustar regras da frota a pedido do dono');
    expect(a.entity_id).toBe('PUT /api/frota/config');
    expect(a.after.org_id).toBe(transp);
    const iv = await api('/api/admin/intervencoes', { as: 'admin' });
    expect(iv.json.some((x: any) => x.action === 'admin_setor_entrar')).toBe(true);
    // painel de cargo (sem empresa)
    expect((await api('/api/admin/setor', { as: 'admin', body: { setor: 'operador_rastreamento', motivo: 'Plantão da central' } })).status).toBe(200);
    expect((await api('/api/me', { as: 'admin' })).json.setor.painel).toBe('rastreamento');
    expect((await api('/api/admin/setor', { method: 'DELETE', as: 'admin' })).status).toBe(200);
    const me2 = (await api('/api/me', { as: 'admin' })).json;
    expect(me2.setor).toBeNull();
    expect(me2.organizations.some((o: any) => o.admin_setor)).toBe(false);
  });

  test('motorista envia foto do checklist (categoria rastreador); outros tipos e categorias continuam restritos', async () => {
    const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const a = await api('/api/admin/media', { as: 'motorista2', body: { kind: 'imagem', mime: 'image/png', size: PNG.length, name: 'pneu', categoria: 'rastreador' } });
    expect(a.status).toBe(200);
    const put = await fetch(`${base}/api/admin/media/${a.json.id}/chunks/0`, { method: 'PUT', headers: { authorization: `Bearer ${tokens.motorista2}` }, body: PNG });
    expect(put.status).toBe(200);
    expect((await api(`/api/admin/media/${a.json.id}/finish`, { as: 'motorista2', body: {} })).status).toBe(200);
    // outro motorista não mexe no envio
    expect((await fetch(`${base}/api/admin/media/${a.json.id}/chunks/0`, { method: 'PUT', headers: { authorization: `Bearer ${tokens.motorista}` }, body: PNG })).status).toBe(403);
    expect((await api('/api/admin/media', { as: 'motorista2', body: { kind: 'video', mime: 'video/mp4', size: 100, name: 'x', categoria: 'rastreador' } })).status).toBe(400);
    expect((await api('/api/admin/media', { as: 'motorista2', body: { kind: 'imagem', mime: 'image/png', size: 100, name: 'x' } })).status).toBe(403);
    // a biblioteca da publicidade não mostra as fotos do rastreador
    const lib = await api('/api/admin/media', { as: 'admin' });
    expect(lib.json.files.some((f: any) => f.id === a.json.id)).toBe(false);
    // áudio para a central
    const msg = await api('/api/rastreador/mensagens', { as: 'motorista2', body: { media_id: a.json.id } });
    expect(msg.status).toBe(200);
  });
});
