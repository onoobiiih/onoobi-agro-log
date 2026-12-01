// Captura respostas REAIS da API (mundo fictício de demonstração) para a
// demonstração web somente leitura (web/src/demo-setup.ts).
//
// Uso:  node scripts/capture-demo.mjs [BASE] [arquivo-de-saída]
//       BASE padrão http://localhost:8080 — rode scripts/prepare-demo.ts antes.
// Requer Playwright + Chrome (PLAYWRIGHT=/caminho/playwright/index.mjs, CHROME=/usr/bin/google-chrome).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const BASE = (process.argv[2] ?? 'http://localhost:8080').replace(/\/$/, '');
const OUT = process.argv[3] ?? 'web/demo-dist/fixtures.json';
const PASSWORD = 'onoobi123';
const USERS = ['admin', 'cooperativa', 'produtor', 'transportadora', 'motorista', 'motorista2'].map((u) => `${u}@onoobi.demo`);
const ROUTES = ['/', '/fretes', '/fretes/novo', '/motorista', '/gps', '/documentos', '/comunicacao', '/comunicacao/radio', '/fazenda', '/garagem', '/loja',
  '/terras', '/silos', '/estoque', '/comercio', '/industria', '/transportadora', '/carteira', '/mercado', '/clima', '/notificacoes'];
const ADMIN_ROUTES = ['/admin/geral', '/admin/usuarios', '/admin/organizacoes', '/admin/cadastros', '/admin/parametros', '/admin/fretes',
  '/admin/cotacoes', '/admin/integracoes', '/admin/comunicacao', '/admin/auditoria'];
const DETAIL = /^#\/(fretes|cargas|silos|documentos)\/[0-9a-f-]{36}$/;
const DB_URL = process.env.CAPTURE_DB ?? process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/onoobi_demo';
const psql = (q) => execFileSync('psql', [DB_URL, '-tAc', `SET search_path = onoobi, public; ${q}`]).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const data = {};
const users = {};
const sizes = {};
function put(email, path, status, body) {
  const value = status >= 200 && status < 300 ? body : { __status: status, ...(body ?? {}) };
  const s = JSON.stringify(value);
  const h = createHash('sha1').update(s).digest('hex').slice(0, 12);
  data[h] = value;
  (users[email] ??= {})[path] = h;
  sizes[path.replace(/[0-9a-f-]{36}/g, ':id')] = (sizes[path.replace(/[0-9a-f-]{36}/g, ':id')] ?? 0) + s.length;
}
const SKIP = (p) => p.startsWith('/api/auth/') || p.startsWith('/api/health');

async function http(path, token, body) {
  const res = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
                                        body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}

// Congela o pátio durante a captura (quem está na bica continua lá até a jornada gravada abaixo)
psql(`UPDATE dock_queue SET ends_at = now() + interval '3 hours' WHERE status = 'em_servico'`);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
let live = null;

for (const email of USERS) {
  const { json: login } = await http('/api/auth/login', null, { email, password: PASSWORD });
  const token = login.token;
  const me = (await http('/api/me', token)).json;
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'pt-BR' });
  const page = await ctx.newPage();
  let inflight = 0;
  const pending = [];
  page.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) inflight++; });
  page.on('requestfailed', (r) => { if (new URL(r.url()).pathname.startsWith('/api/')) inflight--; });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (!u.pathname.startsWith('/api/')) return;
    const path = u.pathname + u.search;
    pending.push((async () => {
      try { if (r.request().method() === 'GET' && !SKIP(u.pathname)) put(email, path, r.status(), await r.json().catch(() => null)); }
      finally { inflight--; }
    })());
  });
  page.on('pageerror', (e) => errors.push(`[${email}] ${e.message}`));
  const settle = async () => {
    await page.waitForTimeout(250);
    for (let i = 0; i < 60 && inflight > 0; i++) await page.waitForTimeout(100);
    await Promise.all(pending.splice(0));
    await page.waitForTimeout(150);
  };

  await page.goto(BASE + '/');
  await page.evaluate((t) => localStorage.setItem('onoobi.token', t), token);
  const orgs = me.organizations.filter((o) => !o.is_npc);
  const seen = new Set();
  for (const org of orgs.length ? orgs : [null]) {
    await page.evaluate((id) => { if (id) localStorage.setItem('onoobi.org', id); else localStorage.removeItem('onoobi.org'); location.hash = '#/'; }, org?.id ?? null);
    await page.reload();
    await settle();
    const routes = [...ROUTES, ...(me.is_admin ? ADMIN_ROUTES : [])];
    const details = new Set();
    for (const r of routes) {
      await page.evaluate((h) => { location.hash = h; }, '#' + r);
      await settle();
      for (const href of await page.$$eval('a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')))) if (DETAIL.test(href)) details.add(href);
    }
    // um nível de detalhes (fretes, cargas, silos) a partir dos links das páginas
    for (const href of [...details].filter((h) => !seen.has(h)).slice(0, 90)) {
      seen.add(href);
      await page.evaluate((h) => { location.hash = h; }, href);
      await settle();
      for (const h2 of await page.$$eval('a[href^="#/"]', (as) => as.map((a) => a.getAttribute('href')))) {
        if (DETAIL.test(h2) && !seen.has(h2) && seen.size < 140) { seen.add(h2); await page.evaluate((h) => { location.hash = h; }, h2); await settle(); }
      }
    }
    // admin: cada cadastro genérico
    if (me.is_admin) {
      const meta = (await http('/api/admin/entities', token)).json ?? {};
      for (const ent of Object.keys(meta)) { await page.evaluate((h) => { location.hash = h; }, `#/admin/cadastros/${ent}`); await settle(); }
    }
  }
  await ctx.close();

  // Variações escolhidas por seletores (produto, cidade, conta, filtros)
  const get = async (p) => { const r = await http(p, token); put(email, p, r.status, r.json); return r.json; };
  await get('/api/freights?status=todos');
  const wallets = (await get('/api/wallets')) ?? [];
  for (const w of wallets) { await get(`/api/wallets/${w.id}/statement`); await get(`/api/finance/${w.id}/summary?dias=60`); }
  if (email === 'produtor@onoobi.demo') {
    const market = await get('/api/market');
    for (const p of market?.produtos ?? []) await get(`/api/market/history/${p.id}?dias=90`);
    for (const c of (await get('/api/cities')) ?? []) { await get(`/api/weather/city/${c.id}`); await get(`/api/weather/city/${c.id}?real=1`); }
  }
  for (const org of orgs) {
    if (org.type !== 'fazenda') continue;
    const farm = await get(`/api/farms/${org.id}`);
    for (const p of farm?.properties ?? []) { await get(`/api/weather/property/${p.id}`); await get(`/api/weather/property/${p.id}?real=1`); }
  }
  if (me.is_admin) for (const f of ['pendente', 'verificada', 'com_alertas', 'declarada', 'rejeitada']) await get(`/api/admin/loads?verificacao=${f}`);
  // comunicação e documentos
  for (const c of (await get('/api/chat/channels')) ?? []) await get(`/api/chat/${c.id}/messages`);
  await get('/api/radio'); await get('/api/me/signature');
  for (const ch of [1, 19]) await get(`/api/radio/${ch}/recent`);
  for (const org of orgs) await get(`/api/documents?org_id=${org.id}`);
  const myDocs = (await get('/api/documents')) ?? [];
  for (const d of myDocs) await get(`/api/documents/${d.id}`);
  for (const l of (await get('/api/loads/mine')) ?? []) { if (!['entregue', 'cancelado'].includes(l.status)) { await get(`/api/loads/${l.id}/yard`); await get(`/api/documents?load_id=${l.id}`); } }
  if (email === 'motorista2@onoobi.demo') {
    const tel = await get('/api/telemetry/me');
    const carrier = me.organizations.find((o) => o.type === 'transportadora');
    const active = ((await get('/api/loads/mine')) ?? []).find((l) => !['entregue', 'cancelado'].includes(l.status));
    if (tel?.state) live = { user_id: me.id, carrier_org_id: carrier?.id ?? null, telemetry: { state: tel.state, job: tel.job, trip: tel.trip,
                             load: active ? { id: active.id, code: active.code, status: active.status } : null } };
  }
  console.log(`${email}: ${Object.keys(users[email] ?? {}).length} respostas`);
}
await browser.close();

// ---------------------------------------------------------------------------
// Jornada gravada: percorre no servidor REAL a fila, a nota, a viagem do GPS e a descarga dos dois
// motoristas, para a demonstração reproduzir documentos e rota idênticos aos do sistema.
// ---------------------------------------------------------------------------
const flow = {};
async function waitFor(fn, ms = 30_000) { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await sleep(700); } throw new Error('tempo esgotado'); }
for (const email of ['motorista@onoobi.demo', 'motorista2@onoobi.demo']) {
  const token = (await http('/api/auth/login', null, { email, password: PASSWORD })).json.token;
  const g = async (p) => (await http(p, token)).json;
  const post = async (p, b = {}) => (await http(p, token, b)).json;
  const load = ((await g('/api/loads/mine')) ?? []).find((l) => !['entregue', 'cancelado'].includes(l.status));
  if (!load) continue;
  const yard0 = await g(`/api/loads/${load.id}/yard`);
  await waitFor(async () => (await g(`/api/loads/${load.id}/yard`)).my?.status === 'em_servico');
  psql(`UPDATE dock_queue SET ends_at = now() WHERE load_id = '${load.id}' AND status = 'em_servico'`);
  await waitFor(async () => (await g(`/api/loads/${load.id}/yard`)).load.status === 'carregado');
  const list1 = await g(`/api/documents?load_id=${load.id}`);
  const loading_docs = [];
  for (const d of list1) loading_docs.push(await g(`/api/documents/${d.id}`));
  await post(`/api/loads/${load.id}/sign`);
  const trip = await post(`/api/loads/${load.id}/depart`);
  psql(`UPDATE trips SET state = jsonb_set(jsonb_set(state, '{sec_per_km}', '0.002'), '{since}', '${Date.now() - 5000}'::jsonb) WHERE load_id = '${load.id}'`);
  await waitFor(async () => (await g(`/api/loads/${load.id}/yard`)).my?.kind === 'descarga');
  await waitFor(async () => (await g(`/api/loads/${load.id}/yard`)).my?.status === 'em_servico');
  psql(`UPDATE dock_queue SET ends_at = now() WHERE load_id = '${load.id}' AND kind = 'descarga' AND status = 'em_servico'`);
  await waitFor(async () => (await g(`/api/loads/${load.id}`)).status === 'entregue');
  const list2 = await g(`/api/documents?load_id=${load.id}`);
  const before = new Set(list1.map((d) => d.id));
  const unloading_docs = [];
  for (const d of list2) if (!before.has(d.id)) unloading_docs.push(await g(`/api/documents/${d.id}`));
  const nfe = list2.find((d) => d.kind === 'nfe');
  const nfeFinal = nfe ? await g(`/api/documents/${nfe.id}`) : null;
  const done = await g(`/api/loads/${load.id}`);
  flow[load.id] = { email, yard0, loading_docs, unloading_docs, trip: { ...trip, state: undefined }, trip_state0: trip.state,
    recebedor: nfeFinal?.signatures?.recebedor ?? null,
    delivered: { net_payment_cents: done.net_payment_cents, gross_payment_cents: done.gross_payment_cents, commission_cents: done.commission_cents,
                 penalty_cents: done.penalty_cents, verification_status: done.verification_status, damage_pct: done.damage_pct } };
  console.log(`jornada gravada: ${email} carga ${load.code} — ${loading_docs.length} documentos no carregamento, ${unloading_docs.length} na descarga`);
}

const adminToken = (await http('/api/auth/login', null, { email: USERS[0], password: PASSWORD })).json.token;
const clock = (await http('/api/clock', adminToken)).json;
const out = { captured_at: new Date().toISOString(), clock, live, data, users, flow };
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out));
const total = JSON.stringify(out).length;
console.log(`fixtures: ${Object.keys(data).length} respostas únicas, ${(total / 1024).toFixed(0)} KB → ${OUT}`);
console.log('maiores:', Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}KB`).join(' · '));
if (errors.length) { console.log('ERROS NA PÁGINA:'); for (const e of errors) console.log(' ', e); }
