// v0.4: Produtor Rural (criar fazenda, silos, terras, documentos da fazenda) e anúncios com imagem e vídeo enviados.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_v04test_${process.pid}`;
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
const put = (path: string, bytes: Uint8Array, as = 'admin') =>
  fetch(base + path, { method: 'PUT', headers: { authorization: `Bearer ${tokens[as]}`, 'content-type': 'application/octet-stream' }, body: bytes });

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
}, 120_000);
afterAll(async () => {
  server?.stop(true);
  await sql?.close();
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.close();
});

describe('Produtor Rural', () => {
  test('cargo e painel do produtor; o produtor da demonstração já vem com ele', async () => {
    const cargos = (await api('/api/cargos', { as: 'admin' })).json;
    expect(cargos.find((c: any) => c.code === 'produtor_rural')).toMatchObject({ painel: 'produtor', insignia: '🌾' });
    const me = (await api('/api/me', { as: 'produtor' })).json;
    expect(me.cargo.code).toBe('produtor_rural');
    expect(me.caps).toEqual(['fazenda']);
    const r = (await api('/api/produtor/resumo', { as: 'produtor' })).json;
    expect(r.farms.length).toBeGreaterThan(0);
    expect(r.fields.length).toBeGreaterThan(0);
  });

  test('criar a própria fazenda: área, silo, depósito, capital e documentos; só uma por pessoa', async () => {
    expect((await api('/api/produtor/fazenda', { body: { name: 'Fazenda X', city_id: '00000000-0000-0000-0000-000000000000' }, as: 'motorista2' })).status).toBe(403);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'produtor_rural' }, as: 'admin' });
    const before = (await api('/api/produtor/resumo', { as: 'motorista2' })).json;
    expect(before.farms).toEqual([]);
    expect(before.pode_criar).toBe(true);
    const city = (await api('/api/cities', { as: 'motorista2' })).json.find((c: any) => c.name === 'Rio Verde');
    const c = await api('/api/produtor/fazenda', { body: { name: 'Fazenda Maria', city_id: city.id }, as: 'motorista2' });
    expect(c.status).toBe(200);
    ids.farm = c.json.org_id;
    const r = (await api('/api/produtor/resumo', { as: 'motorista2' })).json;
    expect(r.pode_criar).toBe(false);
    const farm = r.farms[0];
    expect(farm).toMatchObject({ name: 'Fazenda Maria', role: 'proprietario', criada_por_mim: true, saldo_cents: 200_000_000 });
    expect(farm.area_ha).toBeGreaterThan(49);
    expect(r.silos.map((x: any) => x.type).sort()).toEqual(['deposito_insumos', 'silo', 'tanque_diesel']);
    expect(r.silos.find((x: any) => x.type === 'silo').capacity).toBe(1_000_000);
    const kinds = r.docs.map((d: any) => d.kind);
    for (const k of ['matricula', 'ie_produtor', 'car', 'ccir', 'itr', 'alvara', 'licenca_operacao']) expect(kinds).toContain(k);
    const again = await api('/api/produtor/fazenda', { body: { name: 'Fazenda Maria 2', city_id: city.id }, as: 'motorista2' });
    expect(again.status).toBe(400);
    expect((await api(`/api/farms/${ids.farm}`, { as: 'motorista2' })).json.properties.length).toBe(1);
    expect((await api(`/api/farms/${ids.farm}`, { as: 'motorista' })).status).toBe(403);
  });

  test('construir silo cobra da fazenda e gera os documentos do silo', async () => {
    expect((await api('/api/produtor/silos', { body: { org_id: ids.farm, capacity_t: 50 }, as: 'motorista2' })).status).toBe(400);
    expect((await api('/api/produtor/silos', { body: { org_id: ids.farm, capacity_t: 2000 }, as: 'motorista' })).status).toBe(403);
    const s = await api('/api/produtor/silos', { body: { org_id: ids.farm, capacity_t: 2000, idempotency_key: 'k1' }, as: 'motorista2' });
    expect(s.status).toBe(200);
    expect(s.json.price_onc).toBe(300_000);
    const r = (await api('/api/produtor/resumo', { as: 'motorista2' })).json;
    expect(r.farms[0].saldo_cents).toBe(170_000_000);
    expect(r.silos.filter((x: any) => x.type === 'silo').length).toBe(2);
    const [d] = await sql`SELECT COUNT(*)::int AS n FROM documents WHERE ref_id = ${s.json.id} AND kind IN ('alvara','licenca_operacao','avcb')`;
    expect(d.n).toBe(3);
    const big = await api('/api/produtor/silos', { body: { org_id: ids.farm, capacity_t: 50_000 }, as: 'motorista2' });
    expect(big.status).toBeGreaterThanOrEqual(400);
  });

  test('terras à venda são repostas e a compra gera matrícula, CAR, CCIR e ITR', async () => {
    const list = (await api('/api/land/listings', { as: 'motorista2' })).json;
    expect(list.length).toBeGreaterThanOrEqual(8);
    // os preços das áreas são sorteados: garante uma que caiba no capital inicial da fazenda
    const cheap = [...list].sort((a: any, b: any) => a.price_cents - b.price_cents)[0];
    if (cheap.price_cents > 170_000_000) await sql`UPDATE land_listings SET price_cents = 150000000 WHERE id = ${cheap.id}`;
    const b = await api(`/api/land/${cheap.id}/buy`, { body: { org_id: ids.farm }, as: 'motorista2' });
    expect(b.status).toBe(200);
    const docs = await sql`SELECT kind FROM documents WHERE ref_id = ${b.json.id} ORDER BY kind`;
    expect(docs.map((x: any) => x.kind)).toEqual(['car', 'ccir', 'itr', 'matricula']);
    const [m] = await sql`SELECT body FROM documents WHERE ref_id = ${b.json.id} AND kind = 'matricula'`;
    expect(JSON.stringify(m.body)).toContain('Compra e venda');
    const [sum] = await sql`SELECT SUM(balance_cents)::text AS s FROM accounts`;
    expect(sum.s).toBe('0');
  });
});

describe('anúncios com imagem e vídeo do celular', () => {
  test('envio em pedaços, entrega com Range (iPhone) e anúncio com o arquivo', async () => {
    const size = 2 * 1024 * 1024 + 12345;
    const bytes = new Uint8Array(size).map((_, i) => (i * 7) % 251);
    bytes.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70], 0); // cabeçalho MP4 ("ftyp"): o servidor confere o conteúdo do arquivo
    expect((await api('/api/admin/media', { body: { kind: 'video', mime: 'video/mp4', size }, as: 'motorista' })).status).toBe(403);
    expect((await api('/api/admin/media', { body: { kind: 'imagem', mime: 'image/bmp', size: 10 }, as: 'admin' })).status).toBe(400);
    expect((await api('/api/admin/media', { body: { kind: 'video', mime: 'video/mp4', size: 500 * 1024 * 1024 }, as: 'admin' })).status).toBe(400);
    const init = await api('/api/admin/media', { body: { kind: 'video', mime: 'video/mp4', size, name: 'evento.mp4' }, as: 'admin' });
    expect(init.json.chunks).toBe(3);
    const CH = init.json.chunk_size;
    expect((await put(`/api/admin/media/${init.json.id}/chunks/0`, bytes.subarray(0, 100))).status).toBe(400);
    expect((await api(`/api/admin/media/${init.json.id}/finish`, { body: {}, as: 'admin' })).status).toBe(400);
    for (let i = 0; i < 3; i++) expect((await put(`/api/admin/media/${init.json.id}/chunks/${i}`, bytes.subarray(i * CH, Math.min(size, (i + 1) * CH)))).status).toBe(200);
    const fin = await api(`/api/admin/media/${init.json.id}/finish`, { body: {}, as: 'admin' });
    expect(fin.json.url).toBe(`/media/${init.json.id}`);
    const full = await fetch(base + fin.json.url);
    expect(full.status).toBe(200);
    expect(full.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.compare(Buffer.from(await full.arrayBuffer()), Buffer.from(bytes))).toBe(0);
    const part = await fetch(base + fin.json.url, { headers: { range: `bytes=${CH - 10}-${CH + 9}` } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes ${CH - 10}-${CH + 9}/${size}`);
    expect(Buffer.compare(Buffer.from(await part.arrayBuffer()), Buffer.from(bytes.subarray(CH - 10, CH + 10)))).toBe(0);
    const tail = await fetch(base + fin.json.url, { headers: { range: 'bytes=-500' } });
    expect((await tail.arrayBuffer()).byteLength).toBe(500);
    expect((await fetch(base + fin.json.url, { headers: { range: `bytes=${size + 5}-` } })).status).toBe(416);
    const ann = await api('/api/admin/announcements', { body: { media_id: init.json.id, title: 'Vídeo do evento' }, as: 'admin' });
    expect(ann.json).toMatchObject({ kind: 'video', url: `/media/${init.json.id}` });
    expect((await api(`/api/admin/media/${init.json.id}`, { method: 'DELETE', as: 'admin' })).status).toBe(400); // no ar
    const pend = (await api('/api/announcements/pending', { as: 'motorista' })).json;
    expect(pend[0].url).toBe(`/media/${init.json.id}`);
    await api(`/api/admin/announcements/${ann.json.id}/end`, { body: {}, as: 'admin' });
    expect((await api(`/api/admin/media/${init.json.id}`, { method: 'DELETE', as: 'admin' })).status).toBe(200);
    expect((await fetch(base + fin.json.url)).status).toBe(404);
  });

  test('imagem por link (só https) e imagem enviada', async () => {
    expect((await api('/api/admin/announcements', { body: { tipo: 'imagem', url: 'http://exemplo.com/a.png' }, as: 'admin' })).status).toBe(400);
    const a = await api('/api/admin/announcements', { body: { tipo: 'imagem', url: 'https://exemplo.com/cartaz.jpg', title: 'Cartaz' }, as: 'admin' });
    expect(a.json.kind).toBe('imagem');
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const init = await api('/api/admin/media', { body: { kind: 'imagem', mime: 'image/png', size: png.length, name: 'cartaz.png' }, as: 'admin' });
    await put(`/api/admin/media/${init.json.id}/chunks/0`, png);
    await api(`/api/admin/media/${init.json.id}/finish`, { body: {}, as: 'admin' });
    const b = await api('/api/admin/announcements', { body: { media_id: init.json.id }, as: 'admin' });
    expect(b.json.kind).toBe('imagem');
    const img = await fetch(base + `/media/${init.json.id}`);
    expect(img.headers.get('content-type')).toBe('image/png');
    const list = (await api('/api/admin/media', { as: 'admin' })).json;
    expect(list.files[0]).toMatchObject({ kind: 'imagem', anuncios: 1 });
    expect((await api('/api/help/ask', { body: { question: 'como coloco uma imagem como anúncio?' }, as: 'admin' })).json.match).toBe('adm_video');
    expect((await api('/api/help/ask', { body: { question: 'quero criar a minha fazenda' }, as: 'motorista2' })).json.match).toBe('fazenda_criar');
  });
});
