// v0.3: cargos e painéis, aviso de promoção em tempo real, documentos de todos, bipes do rádio,
// vídeo-anúncio, tutorial e ajuda.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_v03test_${process.pid}`;
const DB_URL = ADMIN_URL.replace(/\/[^/]*$/, `/${DB_NAME}`);

let base = '';
let server: any;
let sql: any;
let files: any;
const tokens: Record<string, string> = {};
const ids: Record<string, string> = {};

async function api(path: string, opts: { method?: string; body?: unknown; as?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.as) headers.authorization = `Bearer ${tokens[opts.as]}`;
  const res = await fetch(base + path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
function listen(who: string) {
  const msgs: any[] = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?token=${tokens[who]}`);
  ws.onmessage = (e) => { try { msgs.push(JSON.parse(String(e.data))); } catch { /* pong */ } };
  const ready = new Promise<void>((r) => { ws.onopen = () => r(); });
  return { msgs, ws, ready, wait: async (type: string, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const m = msgs.find((x) => x.type === type); if (m) return m; await Bun.sleep(25); }
    return null;
  } };
}
function wav(seconds: number, rate = 8000) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 3) * 8000), 44 + i * 2);
  return b;
}

beforeAll(async () => {
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME}`);
  await admin.unsafe(`CREATE DATABASE ${DB_NAME}`);
  await admin.close();
  process.env.DATABASE_URL = DB_URL;
  process.env.WORKER = 'off';
  process.env.FAST_LOOP = 'off';
  process.env.WEATHER_PROVIDER = 'off';
  const { migrate } = await import('../src/migrate');
  await migrate(false);
  const { seedDemo } = await import('../src/seed-demo');
  await seedDemo();
  ({ sql } = await import('../src/db'));
  const { startServer } = await import('../src/app');
  server = startServer(0);
  base = `http://localhost:${server.port}`;
  for (const who of ['admin', 'motorista', 'motorista2', 'cooperativa']) {
    const r = await api('/api/auth/login', { body: { email: `${who}@onoobi.demo`, password: 'onoobi123' } });
    expect(r.status).toBe(200);
    tokens[who] = r.json.token;
    ids[who] = r.json.user?.id ?? (await api('/api/me', { as: who })).json.id;
  }
  // servidor de arquivos local para testar o "bipe por link"
  files = Bun.serve({ port: 0, fetch(req) {
    const p = new URL(req.url).pathname;
    if (p === '/bipe.wav') return new Response(wav(1), { headers: { 'content-type': 'audio/wav' } });
    if (p === '/pagina') return new Response('<html>oi</html>', { headers: { 'content-type': 'text/html' } });
    if (p === '/grande.mp3') return new Response(new Uint8Array(3 * 1024 * 1024), { headers: { 'content-type': 'audio/mpeg' } });
    if (p === '/redir') return Response.redirect('/bipe.wav', 302);
    return new Response('nada', { status: 404 });
  } });
}, 120_000);

afterAll(async () => {
  server?.stop(true); files?.stop(true);
  await sql?.close();
  const admin = new SQL(ADMIN_URL);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.close();
});

describe('cargos e painéis', () => {
  test('todos começam como Motorista (admin como Administrador) e veem o tutorial', async () => {
    const c = await api('/api/cargos', { as: 'motorista' });
    expect(c.json.map((x: any) => x.code)).toEqual(['motorista', 'motorista_senior', 'operador_patio', 'produtor_rural', 'despachante', 'moderador', 'operador_rastreamento', 'comunicacao_marketing', 'gerente', 'gerente_logistica', 'administrador']);
    const me = (await api('/api/me', { as: 'motorista' })).json;
    expect(me.cargo.code).toBe('motorista');
    expect(me.caps).toEqual([]);
    expect(me.tutorial_done).toBe(false);
    expect((await api('/api/me', { as: 'admin' })).json.cargo.code).toBe('administrador');
    expect((await api('/api/staff/yard', { as: 'motorista' })).status).toBe(403);
    await api('/api/me/tutorial', { body: { done: true }, as: 'motorista' });
    expect((await api('/api/me', { as: 'motorista' })).json.tutorial_done).toBe(true);
  });

  test('promoção chega na hora pela conexão em tempo real e libera o painel do cargo', async () => {
    const l = listen('motorista');
    await l.ready;
    const r = await api(`/api/admin/users/${ids.motorista}/cargo`, { method: 'PUT', body: { cargo: 'operador_patio' }, as: 'admin' });
    expect(r.status).toBe(200);
    expect(r.json.promovido).toBe(true);
    const m = await l.wait('cargo');
    expect(m?.promovido).toBe(true);
    expect(m?.cargo?.name).toBe('Operador de Pátio');
    l.ws.close();
    const me = (await api('/api/me', { as: 'motorista' })).json;
    expect(me.cargo_news?.name).toBe('Operador de Pátio');
    expect(me.caps).toEqual(['patio']);
    expect((await api('/api/staff/yard', { as: 'motorista' })).status).toBe(200);
    expect((await api('/api/staff/loads', { as: 'motorista' })).status).toBe(403);
    await api(`/api/me/cargo-news/${me.cargo_news.id}/seen`, { body: {}, as: 'motorista' });
    expect((await api('/api/me', { as: 'motorista' })).json.cargo_news).toBeNull();
    const notes = (await api('/api/notifications', { as: 'motorista' })).json;
    expect(notes.some((n: any) => n.title.includes('promovido(a) a Operador de Pátio'))).toBe(true);
  });

  test('gerente vê documentos de todos agrupáveis por pessoa e data; rebaixar não é "promoção"', async () => {
    await api('/api/documents', { as: 'motorista2' }); // garante CNH/CRLV virtuais
    await api(`/api/admin/users/${ids.motorista}/cargo`, { method: 'PUT', body: { cargo: 'gerente' }, as: 'admin' });
    const d = await api('/api/staff/documents', { as: 'motorista' });
    expect(d.status).toBe(200);
    expect(d.json.total).toBeGreaterThan(0);
    const mine = d.json.docs.filter((x: any) => x.person_id === ids.motorista2);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0].person_name).toBeTruthy();
    expect(mine[0].dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const one = await api(`/api/documents/${mine[0].id}`, { as: 'motorista' });
    expect(one.status).toBe(200);
    const filtered = await api(`/api/staff/documents?user_id=${ids.motorista2}&q=${encodeURIComponent('xyz-nao-existe')}`, { as: 'motorista' });
    expect(filtered.json.docs.length).toBe(0);
    expect((await api('/api/staff/documents?from=01-12-2026', { as: 'motorista' })).status).toBe(400);
    expect((await api('/api/staff/team', { as: 'motorista' })).json.length).toBeGreaterThan(3);
    expect((await api('/api/staff/documents', { as: 'motorista2' })).status).toBe(403);
    const down = await api(`/api/admin/users/${ids.motorista}/cargo`, { method: 'PUT', body: { cargo: 'motorista_senior' }, as: 'admin' });
    expect(down.json.promovido).toBe(false);
  });

  test('cargo de administrador liga/desliga o acesso de admin; ninguém tira o próprio admin', async () => {
    expect((await api(`/api/admin/users/${ids.admin}/cargo`, { method: 'PUT', body: { cargo: 'gerente' }, as: 'admin' })).status).toBe(400);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'administrador' }, as: 'admin' });
    expect((await api('/api/admin/users', { as: 'motorista2' })).status).toBe(200);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'motorista' }, as: 'admin' });
    expect((await api('/api/admin/users', { as: 'motorista2' })).status).toBe(403);
    // a rota antiga (is_admin) continua coerente com o cargo
    await api(`/api/admin/users/${ids.motorista2}`, { method: 'PUT', body: { is_admin: true }, as: 'admin' });
    expect((await api('/api/me', { as: 'motorista2' })).json.cargo.code).toBe('administrador');
    await api(`/api/admin/users/${ids.motorista2}`, { method: 'PUT', body: { is_admin: false }, as: 'admin' });
    expect((await api('/api/me', { as: 'motorista2' })).json.cargo.code).toBe('motorista');
  });

  test('cargos personalizados: criar, editar, excluir (quem tinha volta a Motorista)', async () => {
    const c = await api('/api/admin/cargos', { body: { name: 'Líder de Comboio', nivel: 3, painel: 'despacho', cor: '#123456', insignia: '🧭', descricao: 'Coordena comboios' }, as: 'admin' });
    expect(c.status).toBe(200);
    expect(c.json.code).toBe('lider_de_comboio');
    expect((await api('/api/admin/cargos', { body: { name: 'X', nivel: 3, painel: 'patio' }, as: 'admin' })).status).toBe(400);
    expect((await api('/api/admin/cargos', { body: { name: 'Ruim', painel: 'chefao' }, as: 'admin' })).status).toBe(400);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'lider_de_comboio' }, as: 'admin' });
    expect((await api('/api/staff/loads', { as: 'motorista2' })).status).toBe(200);
    expect((await api('/api/admin/cargos/administrador', { method: 'PUT', body: { painel: 'motorista' }, as: 'admin' })).status).toBe(400);
    expect((await api('/api/admin/cargos/motorista', { method: 'DELETE', as: 'admin' })).status).toBe(400);
    const del = await api('/api/admin/cargos/lider_de_comboio', { method: 'DELETE', as: 'admin' });
    expect(del.json.pessoas_movidas).toBe(1);
    expect((await api('/api/me', { as: 'motorista2' })).json.cargo.code).toBe('motorista');
    expect((await api('/api/admin/cargos', { body: { name: 'Y', nivel: 3 }, as: 'motorista2' })).status).toBe(403);
  });

  test('moderador modera o chat, mas não silencia administrador', async () => {
    expect((await api('/api/admin/chat/reports', { as: 'motorista2' })).status).toBe(403);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'moderador' }, as: 'admin' });
    expect((await api('/api/admin/chat/reports', { as: 'motorista2' })).status).toBe(200);
    expect((await api(`/api/admin/users/${ids.admin}/mute`, { body: { minutes: 10 }, as: 'motorista2' })).status).toBe(403);
    expect((await api(`/api/admin/users/${ids.cooperativa}/mute`, { body: { minutes: 0 }, as: 'motorista2' })).status).toBe(200);
    await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'motorista' }, as: 'admin' });
  });
});

describe('rádio PX: bipes', () => {
  test('bipe pronto, bipe enviado em WAV e o bipe vai junto da transmissão', async () => {
    const g = (await api('/api/me/radio/beep', { as: 'motorista2' })).json;
    expect(g.beep).toEqual({ tipo: 'preset', preset: 'classico' });
    expect(g.max_s).toBe(3);
    expect((await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'preset', preset: 'buzina' }, as: 'motorista2' })).status).toBe(400);
    expect((await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'preset', preset: 'trinado' }, as: 'motorista2' })).status).toBe(200);
    expect((await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo' }, as: 'motorista2' })).status).toBe(400); // ainda não tem
    expect((await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo', audio_b64: wav(5).toString('base64') }, as: 'motorista2' })).status).toBe(400);
    expect((await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo', audio_b64: Buffer.from('não é wav, é texto qualquer com tamanho suficiente').toString('base64') }, as: 'motorista2' })).status).toBe(400);
    const up = await api('/api/me/radio/beep', { method: 'PUT', body: { tipo: 'arquivo', audio_b64: wav(1.5).toString('base64'), source: 'teste.mp3' }, as: 'motorista2' });
    expect(up.status).toBe(200);
    expect(up.json.duration_ms).toBe(1500);
    const b = (await api(`/api/radio/beep/${ids.motorista2}`, { as: 'motorista' })).json;
    expect(Buffer.from(b.audio_b64, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
    const l = listen('motorista');
    await l.ready;
    l.ws.send(JSON.stringify({ op: 'radio', ch: 7 }));
    await l.wait('radio_tuned');
    const t = await api('/api/radio/7/transmit', { body: { mime: 'audio/webm;codecs=opus', duration_ms: 1200, audio_b64: Buffer.alloc(400, 7).toString('base64') }, as: 'motorista2' });
    expect(t.status).toBe(200);
    const m = await l.wait('radio');
    expect(m?.beep?.tipo).toBe('arquivo');
    l.ws.close();
    const recent = (await api('/api/radio/7/recent', { as: 'motorista' })).json;
    expect(recent[0].beep.tipo).toBe('arquivo');
    expect((await api(`/api/radio/clip/${t.json.id}`, { as: 'motorista' })).json.user_id).toBe(ids.motorista2);
  });

  test('bipe por link: bloqueia rede interna e páginas; baixa áudio direto', async () => {
    const local = `http://localhost:${files.port}`;
    const q = (u: string) => api(`/api/radio/beep-fetch?url=${encodeURIComponent(u)}`, { as: 'motorista' });
    expect((await q(`${local}/bipe.wav`)).status).toBe(400); // http e rede local
    const priv = await q('https://127.0.0.1/bipe.mp3');
    expect(priv.status).toBe(400);
    expect(priv.json.erro.mensagem).toContain('não é permitido');
    expect((await q('https://10.1.2.3/x.mp3')).status).toBe(400);
    process.env.SAFE_FETCH_ALLOW_PRIVATE = '1';
    try {
      const ok = await q(`${local}/bipe.wav`);
      expect(ok.status).toBe(200);
      expect(ok.json.mime).toBe('audio/wav');
      expect((await q(`${local}/redir`)).status).toBe(200);
      const page = await q(`${local}/pagina`);
      expect(page.status).toBe(400);
      expect(page.json.erro.mensagem).toContain('abre uma página');
      expect((await q(`${local}/grande.mp3`)).json.erro.mensagem).toContain('grande demais');
    } finally { delete process.env.SAFE_FETCH_ALLOW_PRIVATE; }
  });
});

describe('vídeo-anúncio', () => {
  test('aceita YouTube e arquivo do Discord; recusa link de mensagem do Discord', async () => {
    const bad = await api('/api/admin/announcements', { body: { url: 'https://discord.com/channels/1/2/3' }, as: 'admin' });
    expect(bad.status).toBe(400);
    expect(bad.json.erro.mensagem).toContain('ARQUIVO');
    expect((await api('/api/admin/announcements', { body: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, as: 'motorista' })).status).toBe(403);
    const l = listen('motorista');
    await l.ready;
    const a = await api('/api/admin/announcements', { body: { url: 'https://youtu.be/dQw4w9WgXcQ?t=1m5s', title: 'Evento de sábado', skip_after_s: 5, horas: 24 }, as: 'admin' });
    expect(a.status).toBe(200);
    expect(a.json.video_id).toBe('dQw4w9WgXcQ');
    expect(a.json.start).toBe(65);
    const m = await l.wait('anuncio');
    expect(m?.anuncio?.title).toBe('Evento de sábado');
    const p = (await api('/api/announcements/pending', { as: 'motorista2' })).json;
    expect(p.length).toBe(1);
    expect(p[0].start).toBe(65);
    await api(`/api/announcements/${a.json.id}/seen`, { body: {}, as: 'motorista2' });
    await api(`/api/announcements/${a.json.id}/seen`, { body: { closed: true }, as: 'motorista2' });
    expect((await api('/api/announcements/pending', { as: 'motorista2' })).json.length).toBe(0);
    expect((await api('/api/announcements/pending', { as: 'motorista' })).json.length).toBe(1);
    // um novo anúncio substitui o anterior (que fecha na tela de todos)
    const ex = Math.floor(Date.now() / 1000 + 3600).toString(16);
    const d = await api('/api/admin/announcements', { body: { url: `https://cdn.discordapp.com/attachments/1/2/video.mp4?ex=${ex}&is=0&hm=abc` }, as: 'admin' });
    expect(d.status).toBe(200);
    expect(d.json.kind).toBe('video');
    expect(new Date(d.json.expira_link).getTime()).toBeGreaterThan(Date.now());
    expect((await l.wait('anuncio_fim'))?.id).toBe(a.json.id);
    const list = (await api('/api/admin/announcements', { as: 'admin' })).json;
    expect(list.find((x: any) => x.id === a.json.id)).toMatchObject({ ativo: false, vistos: 1, fechados: 1 });
    await api(`/api/admin/announcements/${d.json.id}/end`, { body: {}, as: 'admin' });
    expect((await api('/api/announcements/pending', { as: 'motorista' })).json.length).toBe(0);
    l.ws.close();
  });
});

describe('ajuda e contato', () => {
  test('contato público com links do WhatsApp e do Instagram', async () => {
    const i = (await api('/api/public-info')).json;
    expect(i.contato.whatsapp_link).toBe('https://wa.me/13523564939');
    expect(i.contato.instagram_link).toBe('https://instagram.com/onoobiiih_');
  });
  test('Ajuda IA responde pelo guia (sem chave de IA) e indica o suporte quando não sabe', async () => {
    const r = (await api('/api/help/ask', { body: { question: 'como eu falo no rádio PX?' }, as: 'motorista' })).json;
    expect(r.source).toBe('guia');
    expect(r.match).toBe('radio');
    expect(r.answer).toContain('POWER');
    const b = (await api('/api/help/ask', { body: { question: 'quero mudar meu bipe' }, as: 'motorista' })).json;
    expect(b.match).toBe('bipe');
    const f = (await api('/api/help/ask', { body: { question: 'qual a capital da Mongólia?' }, as: 'motorista' })).json;
    expect(f.match).toBeNull();
    expect(f.answer).toContain('WhatsApp');
    const adm = (await api('/api/help/ask', { body: { question: 'como dou cargo para alguém' }, as: 'admin' })).json;
    expect(adm.match).toBe('adm_cargo');
  });
});
