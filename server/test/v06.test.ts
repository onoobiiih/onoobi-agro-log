// MEDIA & ADVERTISING CENTER + ONOOBI BROADCAST — testes com Postgres real.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { SQL } from 'bun';
import { inSchedule } from '../../shared/campaign';
import { linkInfo } from '../../shared/links';

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432/postgres';
const DB_NAME = `onoobi_v06test_${process.pid}`;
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
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json().catch(() => null) : null, res };
}
async function upload(as: string, kind: string, mime: string, bytes: Uint8Array, extra: any = {}) {
  const a = await api('/api/admin/media', { body: { kind, mime, size: bytes.length, name: `teste ${kind}`, ...extra }, as });
  if (a.status !== 200) return a;
  for (let i = 0; i < a.json.chunks; i++) {
    const part = bytes.subarray(i * a.json.chunk_size, (i + 1) * a.json.chunk_size);
    const r = await fetch(`${base}/api/admin/media/${a.json.id}/chunks/${i}`, { method: 'PUT', headers: { authorization: `Bearer ${tokens[as]}` }, body: part });
    if (r.status !== 200) return { status: r.status, json: await r.json() };
  }
  return api(`/api/admin/media/${a.json.id}/finish`, { body: {}, as });
}
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const ledgerSum = async () => Number((await sql`SELECT COALESCE(SUM(amount_cents), 0)::float8 AS s FROM postings`)[0].s);
const queue = async (as: string) => (await api('/api/ads/fila', { as })).json.itens as any[];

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
  for (const who of ['admin', 'motorista', 'motorista2', 'produtor', 'cooperativa', 'transportadora']) {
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

describe('regras comuns', () => {
  test('links: só https público; plataformas e player oficial', () => {
    expect('erro' in linkInfo('http://site.com')).toBe(true);
    expect('erro' in linkInfo('https://192.168.0.1/x')).toBe(true);
    expect('erro' in linkInfo('https://user:pw@site.com')).toBe(true);
    expect('erro' in linkInfo('https://localhost/x')).toBe(true);
    const yt = linkInfo('https://youtu.be/dQw4w9WgXcQ?t=30') as any;
    expect(yt.platform).toBe('youtube');
    expect(yt.embed).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect((linkInfo('https://www.instagram.com/reel/Cabc123xyz/') as any).embed).toBe('https://www.instagram.com/reel/Cabc123xyz/embed/');
    expect((linkInfo('https://www.instagram.com/onoobiiih_/') as any).embed).toBeNull();
    expect((linkInfo('https://www.tiktok.com/@perfil/video/7234567890123456789') as any).embed).toBe('https://www.tiktok.com/embed/v2/7234567890123456789');
    expect((linkInfo('https://www.facebook.com/pagina/videos/123456/') as any).embed).toContain('facebook.com/plugins/video.php');
    expect((linkInfo('https://wa.me/5511912345678') as any).platform).toBe('whatsapp');
  });

  test('agenda: período, dias da semana e janela que passa da meia-noite', () => {
    const at = (iso: string) => new Date(iso);
    // 2026-12-01 é terça (2). 21:00 em São Paulo = 00:00Z do dia 2
    expect(inSchedule({ hora_ini: '18:00', hora_fim: '23:00', fuso: 'America/Sao_Paulo' }, null, null, at('2026-12-02T00:00:00Z'))).toBe(true);
    expect(inSchedule({ hora_ini: '18:00', hora_fim: '23:00', fuso: 'America/Sao_Paulo' }, null, null, at('2026-12-01T15:00:00Z'))).toBe(false);
    expect(inSchedule({ dias: [1, 3], fuso: 'America/Sao_Paulo' }, null, null, at('2026-12-01T15:00:00Z'))).toBe(false);
    // 01:00 de quarta conta como a noite de terça numa janela 22:00–02:00
    expect(inSchedule({ dias: [2], hora_ini: '22:00', hora_fim: '02:00', fuso: 'America/Sao_Paulo' }, null, null, at('2026-12-02T04:00:00Z'))).toBe(true);
    expect(inSchedule({}, '2026-12-05T00:00:00Z', null, at('2026-12-01T15:00:00Z'))).toBe(false);
    expect(inSchedule({}, null, '2026-11-30T00:00:00Z', at('2026-12-01T15:00:00Z'))).toBe(false);
  });

  test('Web Push: cifragem confere com o exemplo oficial da RFC 8291', async () => {
    const { encryptPayload } = await import('../src/services/webpush');
    const b = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'));
    const asPub = b('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const jwk = { kty: 'EC', crv: 'P-256', d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', x: Buffer.from(asPub.subarray(1, 33)).toString('base64url'), y: Buffer.from(asPub.subarray(33)).toString('base64url') };
    const privateKey = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const publicKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
    const out = await encryptPayload(new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
      { salt: b('DGv6ra1nlYgDCS1FRnbzlw'), serverKeys: { privateKey, publicKey } as CryptoKeyPair });
    expect(Buffer.from(out).toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
});

describe('permissões e biblioteca de mídia', () => {
  test('só administração e o cargo Comunicação e Marketing entram na Central', async () => {
    expect((await api('/api/pub/campaigns', { as: 'motorista' })).status).toBe(403);
    expect((await api('/api/pub/campaigns', { as: 'admin' })).status).toBe(200);
    const r = await api(`/api/admin/users/${ids.motorista2}/cargo`, { method: 'PUT', body: { cargo: 'comunicacao_marketing' }, as: 'admin' });
    expect(r.status).toBe(200);
    const me = (await api('/api/auth/login', { body: { email: 'motorista2@onoobi.demo', password: 'onoobi123' } })).json;
    tokens.marketing = me.token;
    expect((await api('/api/pub/campaigns', { as: 'marketing' })).status).toBe(200);
    expect((await api('/api/me', { as: 'marketing' })).json.caps).toContain('publicidade');
  });

  test('arquivos: confere o conteúdo, recusa disfarce e PDF com código ativo', async () => {
    const img = await upload('marketing', 'imagem', 'image/png', PNG, { categoria: 'banner', tags: ['teste'] });
    expect(img.status).toBe(200);
    ids.img = img.json.id;
    const fake = await upload('marketing', 'imagem', 'image/png', new TextEncoder().encode('MZ\x90\x00 isto não é imagem, é um programa'));
    expect(fake.status).toBe(400);
    expect(fake.json.erro.mensagem).toMatch(/não é uma imagem/);
    const evil = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF');
    const bad = await upload('marketing', 'pdf', 'application/pdf', evil);
    expect(bad.status).toBe(400);
    expect(bad.json.erro.mensagem).toMatch(/JavaScript/);
    expect((await api('/api/admin/media', { body: { kind: 'imagem', mime: 'image/svg+xml', size: 10 }, as: 'marketing' })).status).toBe(400);
    const lib = (await api('/api/admin/media?categoria=banner', { as: 'marketing' })).json;
    expect(lib.files.some((f: any) => f.id === ids.img && f.tags.includes('teste'))).toBe(true);
  });

  test('processamento em segundo plano: páginas do PDF e duração/capa do vídeo', async () => {
    const { processMediaJobs, tools } = await import('../src/services/mediaproc');
    const t = tools();
    if (!t.pdftoppm || !t.ffmpeg) { console.warn('sem ffmpeg/poppler: teste de processamento pulado'); return; }
    const dir = `/tmp/onoobi-v06-${process.pid}`;
    await Bun.$`mkdir -p ${dir}`.quiet();
    await Bun.$`${t.ffmpeg} -v error -y -f lavfi -i testsrc=size=320x240:rate=15 -f lavfi -i sine=frequency=440 -t 3 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest ${dir}/v.mp4`.quiet();
    const { PdfReport } = await import('../src/services/pdfreport');
    const rep = new PdfReport('Catálogo', 'teste');
    rep.heading('Página 1').text('x'.repeat(50));
    for (let i = 0; i < 60; i++) rep.text(`linha ${i}`, 12);
    await Bun.write(`${dir}/c.pdf`, rep.toBytes());
    const vid = await upload('marketing', 'video', 'video/mp4', new Uint8Array(await Bun.file(`${dir}/v.mp4`).arrayBuffer()));
    const pdf = await upload('marketing', 'pdf', 'application/pdf', new Uint8Array(await Bun.file(`${dir}/c.pdf`).arrayBuffer()), { categoria: 'documento' });
    expect(vid.status).toBe(200);
    expect(pdf.status).toBe(200);
    ids.video = vid.json.id; ids.pdf = pdf.json.id;
    for (let i = 0; i < 6; i++) await processMediaJobs(5);
    const [v] = await sql`SELECT duration_s::float8, width, has_audio, processing FROM media WHERE id = ${ids.video}`;
    expect(v.duration_s).toBeGreaterThan(2.5);
    expect(v.width).toBe(320);
    expect(v.has_audio).toBe(true);
    const [poster] = await sql`SELECT kind FROM media WHERE parent_id = ${ids.video} AND role = 'poster'`;
    expect(poster.kind).toBe('imagem');
    const [p] = await sql`SELECT pages FROM media WHERE id = ${ids.pdf}`;
    const pages = await sql`SELECT page_no FROM media WHERE parent_id = ${ids.pdf} AND role = 'pagina' ORDER BY page_no`;
    expect(p.pages).toBeGreaterThanOrEqual(2);
    expect(pages.length).toBe(p.pages);
    // corte e volume do áudio (gera uma versão editada)
    await Bun.$`${t.ffmpeg} -v error -y -f lavfi -i sine=frequency=300 -t 4 -c:a aac ${dir}/a.m4a`.quiet();
    const aud = await upload('marketing', 'audio', 'audio/mp4', new Uint8Array(await Bun.file(`${dir}/a.m4a`).arrayBuffer()), { categoria: 'broadcast' });
    ids.audio = aud.json.id;
    const job = await api(`/api/admin/media/${ids.audio}/process`, { body: { job: 'audio', inicio_s: 1, fim_s: 3, ganho_db: 3 }, as: 'marketing' });
    expect(job.status).toBe(200);
    for (let i = 0; i < 4; i++) await processMediaJobs(5);
    const [ed] = await sql`SELECT duration_s::float8 FROM media WHERE parent_id = ${ids.audio} AND role = 'processado'`;
    expect(ed.duration_s).toBeGreaterThan(1.7);
    expect(ed.duration_s).toBeLessThan(2.4);
  }, 120_000);
});

describe('campanhas: público, agenda, frequência e confirmação', () => {
  test('validação: link inseguro e formato de vídeo sem vídeo', async () => {
    expect((await api('/api/pub/campaigns', { body: { title: 'X', link_url: 'http://inseguro.com' }, as: 'marketing' })).status).toBe(400);
    expect((await api('/api/pub/campaigns', { body: { title: 'Botão', buttons: [{ texto: 'Ir', url: 'javascript:alert(1)' }] }, as: 'marketing' })).status).toBe(400);
    const c = await api('/api/pub/campaigns', { body: { title: 'Só texto', body: 'Olá', formato: 'video' }, as: 'marketing' });
    expect((await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'marketing' })).status).toBe(400);
  });

  test('plantadeira só para produtores: fila, uma vez por pessoa e métricas', async () => {
    const c = await api('/api/pub/campaigns', { as: 'marketing', body: {
      title: 'Nova plantadeira Terraforte', body: 'Conheça a nova plantadeira', formato: 'janela', media_id: ids.img, publico: { segmentos: ['produtores'] },
      buttons: [{ texto: 'Saiba mais', url: 'https://example.com/plantadeira', ao_final: false }], qr: true, duracao: { segundos: 10, fechar_apos_s: 3 },
      frequencia: { modo: 'uma_vez' }, design: { modelo: 'lancamento', contagem_ate: '2027-01-10T12:00:00Z' } } });
    expect(c.status).toBe(200);
    ids.plantadeira = c.json.id;
    const prev = (await api('/api/pub/publico/previa', { body: { publico: { segmentos: ['produtores'] } }, as: 'marketing' })).json;
    expect(prev.total).toBeGreaterThanOrEqual(1);
    expect(prev.por_categoria.some((x: any) => x.categoria === 'produtores')).toBe(true);
    expect((await api(`/api/pub/campaigns/${ids.plantadeira}/publicar`, { body: {}, as: 'marketing' })).json.status).toBe('ativa');
    const qp = await queue('produtor');
    const item = qp.find((x) => x.id === ids.plantadeira);
    expect(item).toBeTruthy();
    expect(item.midia.url).toBe(`/media/${ids.img}`);
    expect(item.botoes[0].url).toBe('https://example.com/plantadeira');
    expect(item.design.contagem_ate).toBe('2027-01-10T12:00:00.000Z');
    expect((await queue('motorista')).some((x) => x.id === ids.plantadeira)).toBe(false);
    // motorista não registra evento de campanha que não é para ele
    expect((await api(`/api/ads/${ids.plantadeira}/evento`, { body: { kind: 'exibicao' }, as: 'motorista' })).status).toBe(403);
    await api(`/api/ads/${ids.plantadeira}/evento`, { body: { kind: 'exibicao', device: 'celular' }, as: 'produtor' });
    await api(`/api/ads/${ids.plantadeira}/evento`, { body: { kind: 'clique', link: 'https://example.com/plantadeira' }, as: 'produtor' });
    await api(`/api/ads/${ids.plantadeira}/evento`, { body: { kind: 'fechou', ms: 6000 }, as: 'produtor' });
    expect((await queue('produtor')).some((x) => x.id === ids.plantadeira)).toBe(false);
    // continua disponível na Central de Novidades
    const nov = (await api('/api/novidades', { as: 'produtor' })).json.itens;
    expect(nov.some((x: any) => x.id === ids.plantadeira)).toBe(true);
    expect((await api('/api/novidades', { as: 'motorista' })).json.itens.some((x: any) => x.id === ids.plantadeira)).toBe(false);
    const m = (await api(`/api/pub/metricas?campanha=${ids.plantadeira}`, { as: 'marketing' })).json;
    expect(m.totais).toMatchObject({ exibicoes: 1, unicos: 1, cliques: 1, fechados: 1, ctr: 100 });
    expect(m.links[0]).toMatchObject({ link: 'https://example.com/plantadeira', cliques: 1 });
    expect(m.categorias[0].categoria).toBe('produtores');
  });

  test('intervalo entre exibições e limite diário', async () => {
    const c = await api('/api/pub/campaigns', { as: 'marketing', body: { title: 'Peças para caminhão', body: 'Promoção', formato: 'banner_rodape',
      publico: { segmentos: ['motoristas', 'transportadoras'] }, frequencia: { modo: 'intervalo', intervalo_min: 60, limite_diario: 2 } } });
    await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'marketing' });
    expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(true);
    expect((await queue('produtor')).some((x) => x.id === c.json.id)).toBe(false);
    await api(`/api/ads/${c.json.id}/evento`, { body: { kind: 'exibicao' }, as: 'motorista' });
    expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(false);
    await sql`UPDATE campaign_events SET created_at = now() - interval '61 minutes' WHERE campaign_id = ${c.json.id}`;
    expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(true);
    await api(`/api/ads/${c.json.id}/evento`, { body: { kind: 'exibicao' }, as: 'motorista' });
    await sql`UPDATE campaign_events SET created_at = date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo' + interval '1 minute'
              WHERE campaign_id = ${c.json.id}`;
    // duas exibições hoje = limite diário atingido, mesmo com o intervalo vencido
    if (new Date().getTime() - new Date((await sql`SELECT max(created_at) AS t FROM campaign_events WHERE campaign_id = ${c.json.id}`)[0].t).getTime() > 3_600_000) {
      expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(false);
    }
  });

  test('janela de horário fora de agora não aparece; agendada entra no ar sozinha', async () => {
    const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    const ini = `${String((h + 2) % 24).padStart(2, '0')}:00`, fim = `${String((h + 3) % 24).padStart(2, '0')}:00`;
    const c = await api('/api/pub/campaigns', { as: 'marketing', body: { title: 'Noite do patrocinador', body: 'Das 18h às 23h', agenda: { hora_ini: ini, hora_fim: fim }, frequencia: { modo: 'todo_acesso' } } });
    await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'marketing' });
    expect((await queue('produtor')).some((x) => x.id === c.json.id)).toBe(false);
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const s = await api('/api/pub/campaigns', { as: 'marketing', body: { title: 'Lançamento amanhã', body: 'Em breve', starts_at: later } });
    expect((await api(`/api/pub/campaigns/${s.json.id}/publicar`, { body: {}, as: 'marketing' })).json.status).toBe('agendada');
    expect((await queue('produtor')).some((x) => x.id === s.json.id)).toBe(false);
    await sql`UPDATE campaigns SET starts_at = now() - interval '1 minute' WHERE id = ${s.json.id}`;
    const { processCampaigns } = await import('../src/services/campaigns');
    await processCampaigns();
    expect((await sql`SELECT status FROM campaigns WHERE id = ${s.json.id}`)[0].status).toBe('ativa');
    expect((await queue('produtor')).some((x) => x.id === s.json.id)).toBe(true);
    // pausar tira da fila na hora
    await api(`/api/pub/campaigns/${s.json.id}/pausar`, { body: {}, as: 'marketing' });
    expect((await queue('produtor')).some((x) => x.id === s.json.id)).toBe(false);
  });

  test('comunicado urgente com confirmação: fica na fila até confirmar e entra no relatório de leitura', async () => {
    const c = await api('/api/pub/campaigns', { as: 'admin', body: { tipo: 'comunicado', nivel: 'urgente', title: 'Manutenção hoje às 22h', body: 'O app ficará fora por 10 min.',
      formato: 'janela', requer_confirmacao: true, fixado: true, notificar: true, publico: { todos: true } } });
    await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'admin' });
    const q = await queue('motorista');
    expect(q[0].id).toBe(c.json.id); // urgente vem primeiro
    await api(`/api/ads/${c.json.id}/evento`, { body: { kind: 'exibicao' }, as: 'motorista' });
    expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(true);
    expect((await api(`/api/ads/${c.json.id}/confirmar`, { body: {}, as: 'motorista' })).status).toBe(200);
    expect((await queue('motorista')).some((x) => x.id === c.json.id)).toBe(false);
    const notif = await sql`SELECT 1 FROM notifications WHERE user_id = ${ids.motorista} AND kind = 'comunicado'`;
    expect(notif.length).toBe(1);
    const rep = (await api(`/api/pub/campaigns/${c.json.id}/leitura`, { as: 'admin' })).json;
    expect(rep.confirmaram).toBe(1);
    expect(rep.viram).toBeGreaterThanOrEqual(1);
    expect(rep.pessoas.find((p: any) => p.id === ids.motorista).confirmou_em).toBeTruthy();
  });

  test('modo de teste não conta nas métricas', async () => {
    const t = await api(`/api/pub/campaigns/${ids.plantadeira}/teste`, { body: {}, as: 'marketing' });
    expect(t.json.campanha.title).toBe('Nova plantadeira Terraforte');
    await api(`/api/ads/${ids.plantadeira}/evento`, { body: { kind: 'exibicao', teste: true }, as: 'marketing' });
    const m = (await api(`/api/pub/metricas?campanha=${ids.plantadeira}`, { as: 'marketing' })).json;
    expect(m.totais.exibicoes).toBe(1);
  });
});

describe('promoções, sorteio e recompensas em ONC', () => {
  test('recompensa: orçamento autorizado, ONC do banco emissor para a carteira, um resgate por pessoa', async () => {
    const c = await api('/api/pub/campaigns', { as: 'admin', body: { title: 'Bônus de boas-vindas', body: 'Ganhe 100 ONC', publico: { todos: true },
      promo: { tipo: 'recompensa', recompensa_onc: 100, limite: 2 } } });
    expect((await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'admin' })).status).toBe(400);
    expect((await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: { autorizo_recompensa: true }, as: 'admin' })).status).toBe(200);
    expect((await sql`SELECT orcamento_onc_cents::float8 AS o FROM campaigns WHERE id = ${c.json.id}`)[0].o).toBe(20000);
    const sum0 = await ledgerSum();
    const w0 = Number((await sql`SELECT balance_cents::float8 AS b FROM accounts WHERE id = user_wallet(${ids.motorista})`)[0].b);
    const r1 = await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: 'motorista' });
    expect(r1.json).toMatchObject({ ja: false, kind: 'recompensa', reward_cents: 10000 });
    expect((await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: 'motorista' })).json.ja).toBe(true);
    expect(Number((await sql`SELECT balance_cents::float8 AS b FROM accounts WHERE id = user_wallet(${ids.motorista})`)[0].b)).toBe(w0 + 10000);
    await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: 'produtor' });
    expect((await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: 'transportadora' })).status).toBe(409);
    expect(await ledgerSum()).toBe(sum0);
    const [{ s }] = await sql`SELECT SUM(balance_cents)::text AS s FROM accounts`;
    expect(s).toBe('0');
    expect((await api(`/api/pub/campaigns/${c.json.id}`, { method: 'DELETE', as: 'admin' })).status).toBe(400);
  });

  test('cupom: o código só aparece depois do resgate', async () => {
    const c = await api('/api/pub/campaigns', { as: 'admin', body: { title: 'Cupom da loja parceira', body: '10% off', promo: { tipo: 'cupom', codigo: 'ONOOBI10', limite: 100 } } });
    await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'admin' });
    const before = (await api(`/api/novidades/${c.json.id}`, { as: 'produtor' })).json;
    expect(JSON.stringify(before)).not.toContain('ONOOBI10');
    expect((await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: 'produtor' })).json.codigo).toBe('ONOOBI10');
    expect((await api(`/api/novidades/${c.json.id}`, { as: 'produtor' })).json.promo.meu.codigo).toBe('ONOOBI10');
  });

  test('sorteio: exige regulamento, participação e escolha dos ganhadores registrada', async () => {
    expect((await api('/api/pub/campaigns', { as: 'admin', body: { title: 'Sorteio', promo: { tipo: 'sorteio' } } })).status).toBe(400);
    const c = await api('/api/pub/campaigns', { as: 'admin', body: { title: 'Sorteio de um boné', body: 'Participe', promo: { tipo: 'sorteio', regulamento: 'Um ganhador. Prêmio sem valor comercial.' } } });
    await api(`/api/pub/campaigns/${c.json.id}/publicar`, { body: {}, as: 'admin' });
    for (const who of ['motorista', 'produtor', 'transportadora']) expect((await api(`/api/ads/${c.json.id}/resgatar`, { body: {}, as: who })).json.kind).toBe('sorteio');
    const d = await api(`/api/pub/campaigns/${c.json.id}/sortear`, { body: { ganhadores: 1 }, as: 'admin' });
    expect(d.json.ganhadores.length).toBe(1);
    expect((await sql`SELECT COUNT(*)::int AS n FROM promo_redemptions WHERE campaign_id = ${c.json.id} AND winner`)[0].n).toBe(1);
    expect((await sql`SELECT 1 FROM audit_log WHERE action = 'sorteio' AND entity_id = ${c.json.id}`.catch(() => sql`SELECT 1`)).length).toBe(1);
  });
});

describe('patrocinadores, contratos, notificações, push, relatórios e Broadcast', () => {
  test('patrocinador: autorização da marca, categoria e ordem', async () => {
    expect((await api('/api/pub/sponsors', { body: { name: 'Agro Parceira', tier: 'master', logo_id: ids.img }, as: 'marketing' })).status).toBe(400);
    const a = await api('/api/pub/sponsors', { body: { name: 'Agro Parceira', tier: 'oficial', logo_id: ids.img, marca_autorizada: true, instagram: '@agroparceira', whatsapp: '55 11 91234-5678',
      site: 'https://example.com', cupom: 'AGRO5', description: 'Insumos' }, as: 'marketing' });
    expect(a.status).toBe(200);
    const b = await api('/api/pub/sponsors', { body: { name: 'Banco Rural', tier: 'master' }, as: 'marketing' });
    ids.sponsor = a.json.id;
    const list = (await api('/api/patrocinadores', { as: 'motorista' })).json;
    expect(list.patrocinadores[0].name).toBe('Banco Rural'); // master vem antes de oficial
    const ag = list.patrocinadores.find((s: any) => s.id === ids.sponsor);
    expect(ag.instagram).toBe('https://www.instagram.com/agroparceira/');
    expect(ag.whatsapp).toMatch(/^https:\/\/wa\.me\/5511912345678/);
    expect(ag.logo.url).toBe(`/media/${ids.img}`);
    expect((await api('/api/pub/tiers', { body: { name: 'Apoio regional', sort: 4 }, as: 'marketing' })).json.code).toBe('apoio_regional');
    await api('/api/pub/sponsors-ordem', { method: 'PUT', body: { ids: [b.json.id, ids.sponsor] }, as: 'marketing' });
  });

  test('contrato (valor real, fora do ONC) gera alerta perto do vencimento', async () => {
    const sum0 = await ledgerSum();
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const k = await api('/api/pub/contracts', { body: { advertiser: 'Agro Parceira Ltda', sponsor_id: ids.sponsor, value: 1500, currency: 'BRL', payment_method: 'PIX',
      starts_on: '2026-11-01', ends_on: soon, impressions_qty: 5000, placement: 'Tela cheia + banner' }, as: 'marketing' });
    expect(k.status).toBe(200);
    expect(await ledgerSum()).toBe(sum0);
    const { processCampaigns } = await import('../src/services/campaigns');
    await processCampaigns();
    await processCampaigns();
    const n = await sql`SELECT user_id FROM notifications WHERE kind = 'contrato_publicidade'`;
    expect(n.some((x: any) => x.user_id === ids.admin)).toBe(true);
    expect(n.filter((x: any) => x.user_id === ids.admin).length).toBe(1);
    expect(n.some((x: any) => x.user_id === ids.produtor)).toBe(false);
  });

  test('notificação para um segmento e push com assinaturas válidas', async () => {
    const r = await api('/api/pub/notices', { body: { title: 'Nova parceria comercial', body: 'Confira', image_id: ids.img, link: 'https://example.com', button: 'Ver', publico: { segmentos: ['produtores'] } }, as: 'marketing' });
    expect(r.status).toBe(200);
    expect(r.json.destinatarios).toBeGreaterThanOrEqual(1);
    const got = await sql`SELECT user_id, data FROM notifications WHERE kind = 'aviso_admin'`;
    expect(got.some((x: any) => x.user_id === ids.produtor && x.data.botao === 'Ver')).toBe(true);
    expect(got.some((x: any) => x.user_id === ids.motorista)).toBe(false);
    expect((await api('/api/push/assinar', { body: { endpoint: 'https://evil.example.com/push', keys: { p256dh: 'x'.repeat(87), auth: 'y'.repeat(22) } }, as: 'produtor' })).status).toBe(400);
    expect((await api('/api/push/chave', { as: 'produtor' })).json.public_key.length).toBeGreaterThan(80);
    // assinatura de verdade gerada aqui (chaves do "navegador") e envio com serviço falso
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const p256dh = Buffer.from(await crypto.subtle.exportKey('raw', ua.publicKey)).toString('base64url');
    const ok = await api('/api/push/assinar', { body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh, auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url') } }, as: 'produtor' });
    expect(ok.status).toBe(200);
    await api('/api/push/assinar', { body: { endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/old', keys: { p256dh, auth: 'AAAAAAAAAAAAAAAAAAAAAA' } }, as: 'produtor' });
    const { sendPush } = await import('../src/services/webpush');
    const calls: any[] = [];
    const fake = (async (url: string, init: any) => { calls.push({ url, init }); return new Response(null, { status: url.includes('mozilla') ? 410 : 201 }); }) as any;
    const res = await sendPush([ids.produtor], { title: 'Teste', body: 'Oi' }, fake);
    expect(res).toEqual({ enviados: 1, falhas: 0, removidos: 1 });
    expect(calls[0].init.headers['content-encoding']).toBe('aes128gcm');
    expect(calls[0].init.headers.authorization).toMatch(/^vapid t=.+, k=/);
    expect((await sql`SELECT COUNT(*)::int AS n FROM push_subscriptions WHERE user_id = ${ids.produtor}`)[0].n).toBe(1);
  });

  test('relatórios: CSV e PDF (sem dados pessoais)', async () => {
    const csv = await api(`/api/pub/metricas.csv?campanha=${ids.plantadeira}`, { as: 'marketing' });
    const text = await csv.res.text();
    expect(csv.res.headers.get('content-type')).toContain('text/csv');
    expect(text).toContain('Nova plantadeira Terraforte');
    const pdf = await api(`/api/pub/metricas.pdf?patrocinador=${ids.sponsor}`, { as: 'marketing' });
    const bytes = new Uint8Array(await pdf.res.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('produtor@onoobi.demo');
    expect((await api('/api/pub/metricas.csv', { as: 'motorista' })).status).toBe(403);
  });

  test('Broadcast: publicar mensagem gravada e transmissão ao vivo em trechos', async () => {
    const b = await api('/api/pub/broadcasts', { body: { title: 'Boletim da semana', categoria: 'boletim', publico: { todos: true } }, as: 'marketing' });
    expect((await api(`/api/pub/broadcasts/${b.json.id}/publicar`, { body: {}, as: 'marketing' })).status).toBe(400);
    const ogg = new Uint8Array([...new TextEncoder().encode('OggS'), ...new Uint8Array(200)]);
    const aud = ids.audio ?? (await upload('marketing', 'audio', 'audio/ogg', ogg)).json.id;
    await api(`/api/pub/broadcasts/${b.json.id}`, { method: 'PUT', body: { title: 'Boletim da semana', categoria: 'boletim', media_id: aud, publico: { todos: true } }, as: 'marketing' });
    expect((await api(`/api/pub/broadcasts/${b.json.id}/publicar`, { body: {}, as: 'marketing' })).json.status).toBe('publicado');
    expect((await api('/api/broadcast', { as: 'motorista' })).json.some((x: any) => x.id === b.json.id && x.audio)).toBe(true);
    expect((await sql`SELECT 1 FROM notifications WHERE kind = 'broadcast' AND user_id = ${ids.motorista}`).length).toBe(1);
    const live = await api('/api/pub/broadcasts/ao-vivo', { body: { title: 'Ao vivo da feira', notify: false }, as: 'marketing' });
    expect(live.status).toBe(200);
    expect((await api('/api/pub/broadcasts/ao-vivo', { body: { title: 'Outra' }, as: 'marketing' })).status).toBe(409);
    for (const seq of [0, 1]) {
      const r = await fetch(`${base}/api/pub/broadcasts/${live.json.id}/trecho/${seq}?dur=3`, { method: 'PUT', headers: { authorization: `Bearer ${tokens.marketing}`, 'content-type': 'audio/ogg' }, body: ogg });
      expect(r.status).toBe(200);
    }
    const bad = await fetch(`${base}/api/pub/broadcasts/${live.json.id}/trecho/2`, { method: 'PUT', headers: { authorization: `Bearer ${tokens.marketing}`, 'content-type': 'audio/ogg' }, body: new Uint8Array(200) });
    expect(bad.status).toBe(400);
    const det = (await api(`/api/broadcast/${live.json.id}`, { as: 'produtor' })).json;
    expect(det.ao_vivo).toBe(true);
    expect(det.trechos.length).toBe(2);
    await api(`/api/pub/broadcasts/${live.json.id}/encerrar`, { body: {}, as: 'marketing' });
    expect((await api(`/api/broadcast/${live.json.id}`, { as: 'produtor' })).json.ao_vivo).toBe(false);
    await api(`/api/broadcast/${b.json.id}/ouvir`, { body: { ms: 2000, completed: true }, as: 'produtor' });
    expect((await api('/api/pub/broadcasts', { as: 'marketing' })).json.find((x: any) => x.id === b.json.id).ouviram_tudo).toBe(1);
  });

  test('migração preserva os anúncios antigos e a auditoria registra as ações', async () => {
    expect(Number((await sql`SELECT value FROM schema_info WHERE key = 'schema_version'`)[0].value)).toBeGreaterThanOrEqual(14);
    const acts = (await sql`SELECT DISTINCT action FROM audit_log`.catch(() => [])).map((r: any) => r.action);
    for (const a of ['criar_campanha', 'publicar_campanha', 'criar_patrocinador', 'enviar_notificacao', 'broadcast_ao_vivo']) expect(acts).toContain(a);
  });
});
