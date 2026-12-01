// Testes de integração: sobe o servidor real contra um banco PostgreSQL temporário.
// Requer Postgres acessível em TEST_DATABASE_ADMIN_URL (padrão: postgres://postgres@localhost:5432/postgres).
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { SQL } from 'bun';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_apitest_${process.pid}`;
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, `/${DB_NAME}`);

let base = '';
let server: any;
let sql: any;
let tick: any;
const tokens: Record<string, string> = {};

async function api(path: string, opts: { method?: string; body?: unknown; as?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(opts.headers ?? {}) };
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(base + path, { method: opts.method ?? (opts.body || opts.raw ? 'POST' : 'GET'), headers, body: opts.raw ?? (opts.body ? JSON.stringify(opts.body) : undefined) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

beforeAll(async () => {
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin.unsafe(`CREATE DATABASE ${DB_NAME}`);
  await admin.close();
  process.env.DATABASE_URL = DB_URL;
  process.env.WORKER = 'off';
  process.env.WEATHER_PROVIDER = 'off';
  const { migrate } = await import('../src/migrate');
  await migrate(false);
  const { seedDemo } = await import('../src/seed-demo');
  await seedDemo();
  ({ sql } = await import('../src/db'));
  ({ tick } = await import('../src/worker'));
  const { startServer } = await import('../src/app');
  server = startServer(0);
  base = `http://localhost:${server.port}`;
  for (const who of ['admin', 'cooperativa', 'produtor', 'transportadora', 'motorista', 'motorista2']) {
    const r = await api('/api/auth/login', { body: { email: `${who}@onoobi.demo`, password: 'onoobi123' } });
    expect(r.status).toBe(200);
    tokens[who] = r.json.token;
  }
}, 120_000);

afterAll(async () => {
  server?.stop(true);
  await sql?.close();
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.close();
});

const orgId = async (who: string, type: string) => (await api('/api/me', { as: who })).json.organizations.find((o: any) => o.type === type).id;

describe('autenticação e permissões', () => {
  test('login errado e acesso sem token', async () => {
    expect((await api('/api/auth/login', { body: { email: 'admin@onoobi.demo', password: 'errada' } })).status).toBe(401);
    expect((await api('/api/me')).status).toBe(401);
  });
  test('motorista não acessa silos da cooperativa nem o painel admin', async () => {
    const coop = await orgId('cooperativa', 'cooperativa');
    expect((await api(`/api/facilities?org_id=${coop}`, { as: 'motorista' })).status).toBe(403);
    expect((await api('/api/admin/users', { as: 'motorista' })).status).toBe(403);
    expect((await api(`/api/facilities?org_id=${coop}`, { as: 'cooperativa' })).status).toBe(200);
  });
  test('cadastro de motorista autônomo recebe saldo inicial', async () => {
    const r = await api('/api/auth/register', { body: { name: 'Novo Motorista', email: 'novo@teste.dev', password: 'senha-segura-1' } });
    expect(r.status).toBe(200);
    expect(r.json.user.balance_cents).toBe(500000);
  });
  test('usuário suspenso perde a sessão', async () => {
    const users = (await api('/api/admin/users', { as: 'admin' })).json;
    const u = users.find((x: any) => x.email === 'novo@teste.dev');
    const login = await api('/api/auth/login', { body: { email: 'novo@teste.dev', password: 'senha-segura-1' } });
    expect((await api(`/api/admin/users/${u.id}`, { method: 'PUT', body: { status: 'suspenso' }, as: 'admin' })).status).toBe(200);
    tokens.novo = login.json.token;
    expect((await api('/api/me', { as: 'novo' })).status).toBe(401);
  });
});

describe('central de fretes e cargas', () => {
  test('lista com progresso e rentabilidade estimada do conjunto do motorista', async () => {
    const r = await api('/api/freights', { as: 'motorista2' });
    expect(r.status).toBe(200);
    const soja = r.json.find((f: any) => f.product_code === 'soja' && f.total_qty === 2_000_000);
    expect(soja.delivered_qty).toBeGreaterThan(0);
    expect(soja.rentabilidade?.estimativa).toBe(true);
    const sum = await api('/api/freights/summary', { as: 'motorista' });
    expect(sum.json.abertos).toBeGreaterThan(0);
  });

  test('pátio: fila real, nota emitida para quem carregou, assinatura, GPS com desvio ao posto, descarga e pagamento', async () => {
    const { processYard } = await import('../src/services/yard');
    const { processTrips } = await import('../src/services/trips');
    const joao = (await api('/api/loads/mine', { as: 'motorista' })).json.find((l: any) => l.status === 'em_carregamento');
    const maria = (await api('/api/loads/mine', { as: 'motorista2' })).json.find((l: any) => l.status === 'aguardando_carregamento');
    expect(joao).toBeTruthy(); expect(maria).toBeTruthy();
    // Com o pátio ativo, não dá para pular etapas pelo botão manual
    expect((await api(`/api/loads/${maria.id}/status`, { body: { to: 'em_carregamento' }, as: 'motorista2' })).json.erro.codigo).toBe('USE_O_PATIO');
    let ym = (await api(`/api/loads/${maria.id}/yard`, { as: 'motorista2' })).json;
    expect(ym.my.status).toBe('na_fila');
    expect(ym.queue.map((q: any) => q.status)).toEqual(['em_servico', 'na_fila']);
    expect(ym.my.service_s).toBeGreaterThanOrEqual(120);
    expect(ym.my.service_s).toBeLessThanOrEqual(180);
    // O tempo do João acaba: ele fica carregado (nota emitida) e a Maria entra na bica
    await sql`UPDATE dock_queue SET ends_at = now() WHERE load_id = ${joao.id}`;
    await processYard();
    const yj = (await api(`/api/loads/${joao.id}/yard`, { as: 'motorista' })).json;
    expect(yj.load.status).toBe('carregado');
    expect(yj.docs.map((d: any) => d.kind)).toEqual(expect.arrayContaining(['ordem_carregamento', 'nfe', 'ciot', 'mdfe', 'ticket_pesagem', 'romaneio']));
    expect(yj.pending_signatures).toBe(3);
    ym = (await api(`/api/loads/${maria.id}/yard`, { as: 'motorista2' })).json;
    expect(ym.my.status).toBe('em_servico');
    // A nota só aparece para quem participa da carga
    const nfeId = yj.docs.find((d: any) => d.kind === 'nfe').id;
    expect((await api(`/api/documents/${nfeId}`, { as: 'motorista2' })).status).toBe(403);
    expect((await api(`/api/loads/${joao.id}/depart`, { body: {}, as: 'motorista' })).json.erro.codigo).toBe('ASSINATURA_PENDENTE');
    expect((await api(`/api/loads/${joao.id}/sign`, { body: {}, as: 'motorista' })).json.signed).toBe(3);
    const nfe = (await api(`/api/documents/${nfeId}`, { as: 'motorista' })).json;
    expect(nfe.signatures.motorista.name).toContain('João Batista');
    expect(nfe.signatures.motorista.mode).toBe('cursiva');
    expect(nfe.signatures.expedicao.mode).toBe('carimbo');
    expect(nfe.vkey).toMatch(/ONOOBI/);
    expect(JSON.stringify(nfe.body)).toContain('SEM VALOR FISCAL');
    await expect(sql`UPDATE documents SET body = '{}'::jsonb WHERE id = ${nfeId}`).rejects.toThrow(/DOCUMENTO_IMUTAVEL/);
    expect((await api(`/api/documents/verify/${nfe.vkey}`, { as: 'produtor' })).json.encontrado).toBe(true);
    // Saída do pátio abre o GPS (viagem virtual pela malha do app)
    let trip = (await api(`/api/loads/${joao.id}/depart`, { body: {}, as: 'motorista' })).json;
    expect(trip.mode).toBe('virtual');
    expect(trip.route.km).toBeGreaterThan(400);
    expect(trip.route.steps.some((s: any) => s.kind === 'manobra' && s.road.startsWith('BR-'))).toBe(true);
    const posto = trip.pois.find((p: any) => p.type === 'posto' && p.km > 30);
    trip = (await api(`/api/trips/${joao.id}/desviar`, { body: { poi_id: posto.id }, as: 'motorista' })).json;
    expect(trip.state.legs.map((l: any) => l.k)).toEqual(['rota', 'ida', 'parada', 'volta', 'rota']);
    await sql`UPDATE trips SET state = jsonb_set(jsonb_set(state, '{sec_per_km}', '0.001'), '{since}', ${String(Date.now() - 5000)}::jsonb) WHERE load_id = ${joao.id}`;
    await processTrips();
    trip = (await api(`/api/trips/${joao.id}`, { as: 'motorista' })).json;
    expect(trip.state.stop_reason).toBe('poi');
    const bal0 = (await api('/api/me', { as: 'motorista' })).json.balance_cents;
    const fuel = (await api(`/api/trips/${joao.id}/abastecer`, { body: {}, as: 'motorista' })).json;
    expect(fuel.custo_onc).toBeGreaterThan(0);
    expect((await api('/api/me', { as: 'motorista' })).json.balance_cents).toBe(bal0 - Math.round(fuel.custo_onc * 100));
    trip = (await api(`/api/trips/${joao.id}/seguir`, { body: {}, as: 'motorista' })).json;
    expect(trip.state.legs[0].k).toBe('volta');
    await sql`UPDATE trips SET state = jsonb_set(state, '{since}', ${String(Date.now() - 10_000)}::jsonb) WHERE load_id = ${joao.id}`;
    await processTrips();
    const yd = (await api(`/api/loads/${joao.id}/yard`, { as: 'motorista' })).json;
    expect(yd.stage).toBe('destino');
    expect(['na_fila', 'em_servico']).toContain(yd.my.status);
    await sql`UPDATE dock_queue SET ends_at = now() WHERE load_id = ${joao.id} AND kind = 'descarga'`;
    await processYard();
    const done = (await api(`/api/loads/${joao.id}`, { as: 'motorista' })).json;
    expect(done.status).toBe('entregue');
    expect(done.verification_status).toBe('simulada');
    expect((await api('/api/me', { as: 'motorista' })).json.balance_cents).toBe(bal0 - Math.round(fuel.custo_onc * 100) + Number(done.net_payment_cents));
    const docs = (await api(`/api/documents?load_id=${joao.id}`, { as: 'motorista' })).json.map((d: any) => d.kind);
    expect(docs).toEqual(expect.arrayContaining(['comprovante_entrega', 'recibo_frete']));
    expect((await api(`/api/documents/${nfeId}`, { as: 'motorista' })).json.signatures.recebedor.mode).toBe('carimbo');
    // documentos de cadastro gerados para o jogo
    const mine = (await api('/api/documents', { as: 'motorista' })).json.map((d: any) => d.kind);
    expect(mine).toEqual(expect.arrayContaining(['cnh', 'rntrc', 'crlv']));
  });

  test('copiloto responde por regras com o contexto da viagem; chat e rádio PX entre jogadores', async () => {
    const a = (await api('/api/assistant/ask', { body: { question: 'como está a fila?' }, as: 'motorista2' })).json;
    expect(a.source).toBe('regras');
    expect(a.answer).toMatch(/carregar|doca|fila|Carregamento/);
    // chat
    const ch = (await api('/api/chat/channels', { as: 'motorista2' })).json.map((c: any) => c.id);
    expect(ch).toEqual(expect.arrayContaining(['geral', 'uf-MT']));
    const sent = await api('/api/chat/geral/messages', { body: { text: 'Teste do chat' }, as: 'motorista2' });
    expect(sent.status).toBe(200);
    expect((await api('/api/chat/geral/messages', { as: 'produtor' })).json.messages.at(-1).body).toBe('Teste do chat');
    const me2 = (await api('/api/me', { as: 'motorista2' })).json.id;
    const dm = (await api(`/api/chat/dm/${me2}`, { as: 'motorista' })).json.channel;
    expect((await api(`/api/chat/${dm}/messages`, { body: { text: 'oi' }, as: 'motorista' })).status).toBe(200);
    expect((await api(`/api/chat/${dm}/messages`, { as: 'produtor' })).status).toBe(403);
    const transp = await orgId('transportadora', 'transportadora');
    expect((await api(`/api/chat/org-${transp}/messages`, { as: 'produtor' })).status).toBe(403);
    // moderação: silenciado não fala
    await api(`/api/admin/users/${me2}/mute`, { body: { minutes: 5 }, as: 'admin' });
    expect((await api('/api/chat/geral/messages', { body: { text: 'oi' }, as: 'motorista2' })).json.erro.codigo).toBe('SILENCIADO');
    await api(`/api/admin/users/${me2}/mute`, { body: { minutes: 0 }, as: 'admin' });
    // rádio
    const audio = Buffer.from(new Uint8Array(2048).map((_, i) => i % 251)).toString('base64');
    expect((await api('/api/radio/19/transmit', { body: { mime: 'audio/webm;codecs=opus', duration_ms: 1800, audio_b64: audio }, as: 'motorista' })).status).toBe(200);
    expect((await api('/api/radio/19/transmit', { body: { mime: 'text/html', duration_ms: 1800, audio_b64: audio }, as: 'motorista' })).status).toBe(400);
    const rec = (await api('/api/radio/19/recent', { as: 'motorista2' })).json;
    expect((await api(`/api/radio/clip/${rec[0].id}`, { as: 'motorista2' })).json.audio_b64).toBe(audio);
  });

  test('compra de insumo gera frete com custódia (nada entra no estoque antes da entrega)', async () => {
    const faz = await orgId('produtor', 'fazenda');
    const products = (await api('/api/products', { as: 'produtor' })).json;
    const kcl = products.find((p: any) => p.code === 'kcl');
    const offers = (await api(`/api/trade/offers?product_id=${kcl.id}`, { as: 'produtor' })).json;
    expect(offers.length).toBeGreaterThan(0);
    const facs = (await api(`/api/facilities?org_id=${faz}`, { as: 'produtor' })).json;
    const dep = facs.find((f: any) => f.type === 'deposito_insumos');
    const body = { origin_facility_id: offers[0].facility_id, destination_facility_id: dep.id, product_id: kcl.id, qty: 50_000, request_key: 'teste-kcl-1' };
    const r1 = await api('/api/trade/buy', { body, as: 'produtor' });
    expect(r1.status).toBe(200);
    const r2 = await api('/api/trade/buy', { body, as: 'produtor' });
    expect(r2.json.id).toBe(r1.json.id); // idempotente
    const stock = (await api(`/api/stock?org_id=${faz}`, { as: 'produtor' })).json;
    expect(stock.find((s: any) => s.code === 'kcl')).toBeUndefined();
    const f = (await api(`/api/freights/${r1.json.freight_id}`, { as: 'motorista' })).json;
    expect(f.remaining_qty).toBe(50_000);
  });

  test('cotação de frete decompõe receita, despesas e lucro', async () => {
    const coop = await orgId('cooperativa', 'cooperativa');
    const facs = (await api(`/api/facilities?org_id=${coop}`, { as: 'cooperativa' })).json;
    const products = (await api('/api/products', { as: 'cooperativa' })).json;
    const dir = (await api('/api/facilities/directory?type=terminal_ferroviario', { as: 'cooperativa' })).json;
    const q = await api('/api/freights/quote', { body: { origin_facility_id: facs.find((f: any) => f.name.startsWith('Silo 1')).id,
      destination_facility_id: dir[0].id, product_id: products.find((p: any) => p.code === 'soja').id, qty: 100_000 }, as: 'cooperativa' });
    expect(q.status).toBe(200);
    expect(q.json.distance_origem).toBe('malha rodoviária simplificada do app');
    expect(q.json.quote.componentes.combustivel).toBeGreaterThan(0);
    expect(q.json.quote.lucroViagem).toBeCloseTo(q.json.quote.receitaBrutaViagem - q.json.quote.despesasViagem, 1);
  });
});

describe('fazenda, máquinas e processamento contínuo', () => {
  test('operação inválida é bloqueada e colheita progride com o tempo', async () => {
    const faz = await orgId('produtor', 'fazenda');
    const farm = (await api(`/api/farms/${faz}`, { as: 'produtor' })).json;
    const sul = farm.fields.find((f: any) => f.name === 'Talhão Sul');
    const norte = farm.fields.find((f: any) => f.name === 'Talhão Norte');
    const colhe = farm.machines.find((m: any) => m.category === 'colheitadeira');
    const plat = farm.machines.find((m: any) => m.category === 'plataforma');
    const trator = farm.machines.find((m: any) => m.model === 'T-180');
    const plantadeira = farm.machines.find((m: any) => m.category === 'plantadeira');
    // Plantadeira de 220 cv no trator de 180 cv + talhão em desenvolvimento → recusado
    const bad = await api(`/api/fields/${norte.id}/operations/preview`, { body: { op_code: 'semeadura', machine_id: trator.id, implement_id: plantadeira.id, crop_code: 'soja' }, as: 'produtor' });
    expect(bad.json.ok).toBe(false);
    expect(bad.json.errors.join(' ')).toContain('Potência insuficiente');
    const prev = await api(`/api/fields/${sul.id}/operations/preview`, { body: { op_code: 'colheita', machine_id: colhe.id, implement_id: plat.id }, as: 'produtor' });
    expect(prev.json.ok).toBe(true);
    expect(prev.json.rate_ha_h).toBeGreaterThan(2);
    // Clima simulado é determinístico por data: fixa uma tarde da estação seca para o teste não depender do dia em que roda
    const [origClock] = await sql`SELECT sim_now FROM sim_clock`;
    await sql`UPDATE sim_clock SET sim_now = '2026-07-15T15:00:00Z'`;
    const op = await api(`/api/fields/${sul.id}/operations`, { body: { op_code: 'colheita', machine_id: colhe.id, implement_id: plat.id }, as: 'produtor' });
    expect(op.status).toBe(200);
    // A mesma máquina não pode trabalhar em dois lugares
    const dup = await api(`/api/fields/${norte.id}/operations/preview`, { body: { op_code: 'colheita', machine_id: colhe.id, implement_id: plat.id }, as: 'produtor' });
    expect(dup.json.errors.join(' ')).toContain('trabalhando');
    // Avança 6 h simuladas
    await sql`UPDATE sim_clock SET last_real_tick = now() - interval '6 minutes', time_scale = 60, paused = false`;
    await tick();
    const after = (await api(`/api/farms/${faz}`, { as: 'produtor' })).json.fields.find((f: any) => f.name === 'Talhão Sul');
    expect(after.state).toBe('em_colheita');
    expect(after.operation.area_done_ha).toBeGreaterThan(5);
    const stock = (await api(`/api/stock?org_id=${faz}`, { as: 'produtor' })).json.find((s: any) => s.code === 'soja');
    expect(stock.quantity).toBeGreaterThan(400_000); // grãos colhidos entraram no armazém
    await sql`UPDATE sim_clock SET sim_now = ${origClock.sim_now}`;
  });

  test('fábrica consome matéria-prima e produz', async () => {
    const coop = await orgId('cooperativa', 'cooperativa');
    const ind = (await api(`/api/industry/${coop}`, { as: 'cooperativa' })).json;
    const racao = ind.orders.find((o: any) => o.recipe.startsWith('Ração bovina'));
    expect(racao.batches_done).toBeGreaterThan(0);
    expect(racao.produced_qty).toBeGreaterThan(0);
  });
});

describe('telemetria (ONOOBI CONNECT)', () => {
  let device = { id: '', secret: '' };
  let seq = 0;
  const send = (packets: any[], opts: { badSig?: boolean; seq?: number; ts?: number } = {}) => {
    const body = JSON.stringify({ seq: opts.seq ?? ++seq, plugin: 'teste', game: 'eut2', packets });
    const ts = opts.ts ?? Date.now();
    const sig = createHmac('sha256', device.secret).update(`${ts}.${body}`).digest('hex');
    return api('/api/connect/ingest', { raw: body, headers: { 'x-onoobi-device': device.id, 'x-onoobi-timestamp': String(ts), 'x-onoobi-signature': opts.badSig ? (sig[0] === '0' ? '1' : '0') + sig.slice(1) : sig } });
  };

  test('pareamento por código: o segredo só é entregue uma vez', async () => {
    const start = await api('/api/connect/pairing/start', { body: { device_name: 'PC de teste' } });
    expect(start.json.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect((await api('/api/connect/pairing/poll', { body: { poll_token: start.json.poll_token } })).json.status).toBe('pendente');
    expect((await api('/api/telemetry/pair', { body: { code: 'XXXX-XXXX' }, as: 'motorista2' })).status).toBe(404);
    expect((await api('/api/telemetry/pair', { body: { code: start.json.code.toLowerCase() }, as: 'motorista2' })).status).toBe(200);
    const done = await api('/api/connect/pairing/poll', { body: { poll_token: start.json.poll_token } });
    expect(done.json.status).toBe('vinculado');
    device = { id: done.json.device_id, secret: done.json.device_secret };
    expect((await api('/api/connect/pairing/poll', { body: { poll_token: start.json.poll_token } })).status).toBe(410);
  });

  test('assinatura inválida, reenvio e relógio fora da janela são rejeitados', async () => {
    expect((await send([], { badSig: true })).status).toBe(403);
    expect((await send([])).status).toBe(200);
    expect((await send([], { seq })).status).toBe(409);
    expect((await send([], { ts: Date.now() - 3_600_000 })).status).toBe(401);
  });

  test('viagem completa com pátio: trabalho do jogo → fila → nota → trânsito → entrega no jogo → descarga → pagamento', async () => {
    const { processYard } = await import('../src/services/yard');
    // Maria sai da fila do seed e pega um frete de milho só para este teste
    const mine = (await api('/api/loads/mine', { as: 'motorista2' })).json;
    const old = mine.find((l: any) => !['entregue', 'cancelado'].includes(l.status));
    if (old) await api(`/api/loads/${old.id}/cancel`, { body: { motivo: 'teste' }, as: 'motorista2' });
    await sql`UPDATE settings SET value = jsonb_set(value, '{modo_correspondencia}', '"livre"') WHERE key = 'telemetria'`;
    (await import('../src/settings')).invalidateSettings();
    const list = (await api('/api/freights', { as: 'motorista2' })).json;
    const order = list.find((f: any) => f.product_code === 'milho' && f.trailer_type === 'graneleira');
    const res = await api(`/api/freights/${order.id}/reserve`, { body: {}, as: 'motorista2' });
    expect(res.status).toBe(200);
    const t0 = Date.now() - 20 * 60_000;
    const job = { 'cargo.id': 'grain', cargo: 'Grãos', 'cargo.mass': 49000, 'source.city.id': 'lucas', 'source.city': 'Lucas do Rio Verde',
                  'source.company.id': 'coop_vv', 'destination.city.id': 'lucas', 'destination.city': 'Lucas do Rio Verde', 'destination.company.id': 'fabrica_vv',
                  'planned_distance.km': 15 };
    let r = await send([{ t: t0, k: 'config', d: { id: 'job', attrs: job } },
                        { t: t0, k: 'state', d: { speed: 0, limit: 22.2, x: 1000, z: 1000, odo: 412300, fuel: 600, engine: true, nav_dist: 15000, nav_time: 900 } }]);
    expect(r.status).toBe(200);
    expect(['aguardando_carregamento', 'em_carregamento']).toContain(r.json.load.status);   // foi para a fila do pátio
    await sql`UPDATE dock_queue SET ends_at = now() WHERE load_id = ${res.json.id}`;
    await processYard();
    await api(`/api/loads/${res.json.id}/sign`, { body: {}, as: 'motorista2' });
    const trip = (await api(`/api/loads/${res.json.id}/depart`, { body: {}, as: 'motorista2' })).json;
    expect(trip.mode).toBe('telemetria');
    expect((await api(`/api/documents?load_id=${res.json.id}`, { as: 'motorista2' })).json.map((d: any) => d.kind)).toContain('cte');   // transportadora emite CT-e
    // excesso de velocidade
    r = await send([{ t: t0 + 60_000, k: 'state', d: { speed: 30, limit: 22.2, x: 2700, z: 1000, odo: 412301.6, fuel: 599, engine: true } }]);
    for (let i = 2; i <= 12; i++) {
      await send([{ t: t0 + i * 60_000, k: 'state', d: { speed: 22, limit: 22.2, x: 1000 + i * 1300, z: 1000, odo: 412300 + i * 1.3, fuel: 600 - i, engine: true,
                                                         trailer: { cargo_damage: 0.02 }, nav_dist: 15000 - i * 1300, nav_time: 900 - i * 60 } }]);
    }
    const tm = (await api('/api/telemetry/me', { as: 'motorista2' })).json;
    expect(tm.online).toBe(true);
    expect(tm.state.position.sistema).toContain('ETS2');
    expect(tm.state.nav_km).toBeCloseTo(-0.6, 0);
    expect(tm.events.some((e: any) => e.type === 'excesso_velocidade')).toBe(true);
    const before = (await api('/api/me', { as: 'motorista2' })).json.balance_cents;
    r = await send([{ t: t0 + 13 * 60_000, k: 'gameplay', d: { id: 'job.delivered', attrs: { 'cargo.damage': 0.02, 'distance.km': 15, revenue: 1200 } } }]);
    let load = (await api('/api/loads/mine', { as: 'motorista2' })).json.find((l: any) => l.id === res.json.id);
    expect(['aguardando_descarregamento', 'em_descarregamento']).toContain(load.status);   // fila de descarga no destino
    await sql`UPDATE dock_queue SET ends_at = now() WHERE load_id = ${res.json.id} AND kind = 'descarga'`;
    await processYard();
    load = (await api('/api/loads/mine', { as: 'motorista2' })).json.find((l: any) => l.id === res.json.id);
    expect(load.status).toBe('entregue');
    expect(['verificada', 'com_alertas']).toContain(load.verification_status);
    expect(load.damage_pct).toBe(2);
    const after = (await api('/api/me', { as: 'motorista2' })).json.balance_cents;
    expect(after).toBeGreaterThan(before); // comissão da transportadora
  });

  test('odômetro regredindo faz a entrega ser retida para análise', async () => {
    const list = (await api('/api/freights', { as: 'motorista2' })).json;
    const order = list.find((f: any) => f.product_code === 'milho' && f.remaining_qty > 0);
    const res = await api(`/api/freights/${order.id}/reserve`, { body: {}, as: 'motorista2' });
    const t0 = Date.now() - 10 * 60_000;
    await send([{ t: t0, k: 'config', d: { id: 'job', attrs: { 'cargo.id': 'grain2', 'cargo.mass': 49000, 'source.company.id': 'x', 'destination.company.id': 'y' } } },
                { t: t0, k: 'state', d: { speed: 10, x: 0, z: 0, odo: 500000, engine: true } }]);
    await send([{ t: t0 + 120_000, k: 'state', d: { speed: 10, x: 100, z: 0, odo: 499000, engine: true } }]);
    const r = await send([{ t: t0 + 300_000, k: 'gameplay', d: { id: 'job.delivered', attrs: { 'cargo.damage': 0 } } }]);
    expect(r.status).toBe(200);
    const load = (await api('/api/loads/mine', { as: 'motorista2' })).json.find((l: any) => l.id === res.json.id);
    expect(load.status).not.toBe('entregue');
    expect(load.verification_status).toBe('rejeitada');
  });
});

describe('finanças, mercado, clima, administração', () => {
  test('transferência idempotente entre carteiras', async () => {
    const wallets = (await api('/api/wallets', { as: 'motorista' })).json;
    const body = { from_account_id: wallets[0].id, to_email: 'motorista2@onoobi.demo', amount: 10, description: 'Teste', request_key: 'transf-teste-1' };
    const a = await api('/api/wallets/transfer', { body, as: 'motorista' });
    const b = await api('/api/wallets/transfer', { body, as: 'motorista' });
    expect(a.status).toBe(200);
    expect(b.json.entry_id).toBe(a.json.entry_id);
    const st = (await api(`/api/wallets/${wallets[0].id}/statement`, { as: 'motorista' })).json;
    expect(st.filter((x: any) => x.description === 'Teste').length).toBe(1);
    expect((await api('/api/wallets/transfer', { body: { ...body, request_key: 'transf-teste-2', amount: 1e8 }, as: 'motorista' })).json.erro.codigo).toBe('SALDO_INSUFICIENTE');
  });

  test('demonstrativo financeiro e empréstimo', async () => {
    const wallets = (await api('/api/wallets', { as: 'produtor' })).json;
    const w = wallets.find((x: any) => x.org_type === 'fazenda');
    const loan = await api('/api/loans', { body: { account_id: w.id, amount: 10000, months: 12, kind: 'custeio_safra' }, as: 'produtor' });
    expect(loan.status).toBe(200);
    const s = (await api(`/api/finance/${w.id}/summary`, { as: 'produtor' })).json;
    expect(s.patrimonio.ativos.maquinas).toBeGreaterThan(0);
    expect(s.contas_a_pagar.length).toBe(1);
  });

  test('mercado separa preços virtuais de cotações e sinaliza exemplo fictício', async () => {
    const m = (await api('/api/market', { as: 'produtor' })).json;
    expect(m.produtos.find((p: any) => p.code === 'soja').var_30d).not.toBeNull();
    const ex = m.cotacoes.find((q: any) => q.is_demo);
    expect(ex.source).toContain('EXEMPLO');
  });

  test('clima simulado é rotulado quando o tempo está acelerado', async () => {
    const faz = await orgId('produtor', 'fazenda');
    const farm = (await api(`/api/farms/${faz}`, { as: 'produtor' })).json;
    const w = (await api(`/api/weather/property/${farm.properties[0].id}`, { as: 'produtor' })).json;
    expect(w.kind).toBe('simulado');
    expect(w.daily.length).toBe(14);
    expect(w.umidade_solo_estimada.origem).toContain('Estimativa');
  });

  test('admin altera parâmetros e relógio com auditoria; cadastros genéricos', async () => {
    expect((await api('/api/admin/clock', { method: 'PUT', body: { paused: true, time_scale: 120 }, as: 'admin' })).json.paused).toBe(true);
    const p = await api('/api/admin/entities/products', { body: { code: 'teste_produto', name: 'Produto de teste', category: 'outro', unit: 'kg', trailer_type: 'bau', ref_price: 1.5 }, as: 'admin' });
    expect(p.status).toBe(200);
    const fac = await api('/api/admin/entities/facilities', { body: { org_id: await orgId('cooperativa', 'cooperativa'), type: 'silo', name: 'Silo novo',
      city_id: (await api('/api/cities', { as: 'admin' })).json[0].id, capacity: 1000, allowed_categories: ['grao'], single_product: true }, as: 'admin' });
    expect(fac.status).toBe(200);
    expect(fac.json.allowed_categories).toEqual(['grao']);
    const audit = (await api('/api/admin/audit', { as: 'admin' })).json;
    expect(audit.some((a: any) => a.action === 'relogio')).toBe(true);
    expect(audit.some((a: any) => a.entity === 'products' && a.action === 'criar')).toBe(true);
    const g = await api('/api/admin/wallet/grant', { body: { org_id: await orgId('transportadora', 'transportadora'), amount: 1000, reason: 'Bônus de teste' }, as: 'admin' });
    expect(g.status).toBe(200);
  });

  test('dashboard e invariante contábil global', async () => {
    const d = (await api('/api/dashboard', { as: 'cooperativa' })).json;
    expect(d.indicadores.cargas_entregues).toBeGreaterThan(3);
    expect(d.indicadores.capacidade_silos_kg).toBeGreaterThan(0);
    const [s] = await sql`SELECT SUM(balance_cents)::text AS s FROM accounts`;
    expect(s.s).toBe('0');
  });
});
