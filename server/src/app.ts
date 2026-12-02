// Montagem do servidor HTTP + WebSocket (Bun.serve) e entrega do app web (PWA).
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import type { Server, ServerWebSocket } from 'bun';
import { authenticate, userOrgIds } from './auth';
import { config } from './config';
import { sql } from './db';
import { json, Router } from './http';
import { radioTune, setServer } from './realtime';
import { registerAdmin } from './routes/admin';
import { registerAuth } from './routes/auth';
import { registerComms } from './routes/comms';
import { publicContact, registerStaff } from './routes/staff';
import { registerProdutor, serveMedia } from './routes/produtor';
import { registerFarms } from './routes/farms';
import { registerAgro } from './routes/agro';
import { registerPublicidade } from './routes/publicidade';
import { registerFinance } from './routes/finance';
import { setting } from './settings';
import { registerFleet } from './routes/fleet';
import { registerFreights } from './routes/freights';
import { registerInfo } from './routes/info';
import { registerPatio } from './routes/patio';
import { registerStock } from './routes/stock';
import { registerTelemetry } from './routes/telemetry';
import { registerFrota } from './routes/frota';
import { audit } from './audit';

export function buildRouter() {
  const r = new Router();
  r.get('/api/health', 'public', async () => {
    const [db] = await sql`SELECT value FROM schema_info WHERE key = 'schema_version'`;
    return { ok: true, app: 'ONOOBI AGRO LOG', schema: db?.value, time: new Date().toISOString() };
  });
  // O que a tela de entrada precisa saber antes do login (cadastro aberto? há contas de demonstração?)
  r.get('/api/public-info', 'public', async () => {
    const cfg = await setting('cadastro');
    const [demo] = await sql`SELECT 1 FROM users WHERE is_demo AND status = 'ativo' LIMIT 1`;
    return { cadastro_aberto: !!cfg?.auto_cadastro_motorista, contas_demo: !!demo, caminhao_inicial: !!cfg?.caminhao_inicial?.config, contato: await publicContact() };
  });
  registerAuth(r);
  registerAdmin(r);
  registerFreights(r);
  registerStock(r);
  registerFarms(r);
  registerFleet(r);
  registerFinance(r);
  registerInfo(r);
  registerTelemetry(r);
  registerPatio(r);
  registerComms(r);
  registerStaff(r);
  registerProdutor(r);
  registerAgro(r);
  registerPublicidade(r);
  registerFrota(r);
  // administrador operando num setor (sem trocar de conta): toda escrita fica registrada com data, hora, responsável e motivo
  r.afterWrite = async (ctx, method, path) => {
    if (!ctx.user!.is_admin || /\/chunks\/|^\/api\/admin\/setor$|\/lida$|\/evento$/.test(path)) return;
    const [s] = await sql`SELECT org_id, painel, motivo FROM admin_sector WHERE user_id = ${ctx.user!.id}`;
    if (!s) return;
    await audit(ctx.user!.id, 'intervencao_admin', 'rota', `${method} ${path}`, null, { setor: s.painel, org_id: s.org_id }, ctx.ip, s.motivo);
  };
  return r;
}

interface WsData { userId: string; topics: string[]; connId?: string; radio?: number | null }

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
};

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin');
  if (!origin || !config.corsOrigins.includes(origin)) return {};
  return { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type',
           'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', vary: 'origin' };
}

// Arquivos de texto do app saem comprimidos (gzip) — o app.js cai de ~470 KB para ~140 KB no celular.
const GZIP_RE = /\.(js|css|html|svg|json|webmanifest)$/;
const gzCache = new Map<string, { mtime: number; body: Uint8Array }>();
async function gzipped(file: string): Promise<Uint8Array> {
  const f = Bun.file(file);
  const mtime = f.lastModified;
  const hit = gzCache.get(file);
  if (hit && hit.mtime === mtime) return hit.body;
  const body = Bun.gzipSync(new Uint8Array(await f.arrayBuffer()));
  gzCache.set(file, { mtime, body });
  return body;
}

async function serveStatic(pathname: string, acceptEncoding = ''): Promise<Response | null> {
  if (!existsSync(config.webDist)) return null;
  const clean = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(config.webDist, clean);
  if (!file.startsWith(config.webDist)) return null;
  if (!existsSync(file) || clean === '/' || !clean.includes('.')) file = join(config.webDist, 'index.html');
  const f = Bun.file(file);
  const cache = file.endsWith('index.html') || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=86400';
  if (GZIP_RE.test(file) && /\bgzip\b/.test(acceptEncoding)) {
    return new Response(await gzipped(file), { headers: { 'content-type': f.type, 'content-encoding': 'gzip', vary: 'accept-encoding', 'cache-control': cache, ...SECURITY_HEADERS } });
  }
  return new Response(f, { headers: { 'cache-control': cache, ...SECURITY_HEADERS } });
}

export function startServer(port = config.port): Server {
  const router = buildRouter();
  const server = Bun.serve<WsData, undefined>({
    port,
    async fetch(req, srv) {
      const url = new URL(req.url);
      const ip = srv.requestIP(req)?.address ?? 'desconhecido';
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });
      if (url.pathname === '/ws') {
        const user = await authenticate(url.searchParams.get('token'));
        if (!user) return new Response('Não autenticado', { status: 401 });
        const orgs = await userOrgIds(user.id);
        const topics = ['public', `user:${user.id}`, ...orgs.map((o) => `org:${o}`), ...(user.is_admin ? ['admin'] : []),
                        ...(user.is_admin || (user.painel && user.painel !== 'motorista') ? ['staff'] : [])];
        if (srv.upgrade(req, { data: { userId: user.id, topics } })) return undefined;
        return new Response('Falha no WebSocket', { status: 400 });
      }
      // imagens e vídeos dos anúncios (endereço aleatório; o conteúdo é mostrado a todos os usuários)
      if (url.pathname.startsWith('/media/') && (req.method === 'GET' || req.method === 'HEAD')) {
        return serveMedia(req, url.pathname.slice(7)).catch(() => new Response('Erro', { status: 500 }));
      }
      if (url.pathname.startsWith('/api/')) {
        const res = (await router.handle(req, ip)) ?? json({ erro: { codigo: 'ROTA_INEXISTENTE', mensagem: 'Rota não encontrada' } }, 404);
        for (const [k, v] of Object.entries({ ...corsHeaders(req), ...SECURITY_HEADERS })) res.headers.set(k, v);
        return res;
      }
      return (await serveStatic(url.pathname, req.headers.get('accept-encoding') ?? '')) ?? new Response('App web não compilado. Rode: cd web && bun run build', { status: 404 });
    },
    websocket: {
      open(ws: ServerWebSocket<WsData>) {
        for (const t of ws.data.topics) ws.subscribe(t);
        ws.data.connId = crypto.randomUUID();
        ws.send(JSON.stringify({ type: 'hello', topics: ws.data.topics.length }));
      },
      message(ws, msg) {
        if (msg === 'ping') { ws.send('pong'); return; }
        // {"op":"radio","ch":19} sintoniza o rádio PX (null = desligar)
        try {
          const m = JSON.parse(String(msg));
          if (m?.op === 'radio') {
            const ch = m.ch == null ? null : Number(m.ch);
            if (ch != null && !(Number.isInteger(ch) && ch >= 1 && ch <= 40)) return;
            const prev = ws.data.radio ?? null;
            if (prev != null) ws.unsubscribe(`radio:${prev}`);
            if (ch != null) ws.subscribe(`radio:${ch}`);
            radioTune(ws.data.connId!, prev, ch);
            ws.data.radio = ch;
            ws.send(JSON.stringify({ type: 'radio_tuned', ch }));
          }
        } catch { /* ignora mensagens inválidas */ }
      },
      close(ws: ServerWebSocket<WsData>) {
        if (ws.data.radio != null) radioTune(ws.data.connId!, ws.data.radio, null);
      },
    },
  });
  setServer(server);
  return server;
}
