import { authenticate, tokenFromRequest, type AuthUser } from './auth';
import { config } from './config';
import { AppError, badRequest, forbidden, fromDbError, unauthorized } from './errors';

export interface Ctx {
  req: Request;
  url: URL;
  params: Record<string, string>;
  query: URLSearchParams;
  user?: AuthUser;
  ip: string;
  body<T = any>(): Promise<T>;
  rawBody(): Promise<string>;
}

type Access = 'public' | 'user' | 'admin';
type Handler = (ctx: Ctx) => Promise<unknown> | unknown;

interface Route { method: string; parts: string[]; handler: Handler; access: Access }

export class Router {
  private routes: Route[] = [];
  /** Chamado depois de cada escrita bem-sucedida (POST/PUT/DELETE) — usado para auditar intervenções do administrador. */
  afterWrite: ((ctx: Ctx, method: string, path: string) => Promise<void>) | null = null;

  add(method: string, path: string, access: Access, handler: Handler) {
    this.routes.push({ method, parts: path.split('/').filter(Boolean), handler, access });
  }
  get(path: string, access: Access, h: Handler) { this.add('GET', path, access, h); }
  post(path: string, access: Access, h: Handler) { this.add('POST', path, access, h); }
  put(path: string, access: Access, h: Handler) { this.add('PUT', path, access, h); }
  del(path: string, access: Access, h: Handler) { this.add('DELETE', path, access, h); }

  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
    const parts = pathname.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const rp = route.parts[i];
        if (rp.startsWith(':')) params[rp.slice(1)] = decodeURIComponent(parts[i]);
        else if (rp !== parts[i]) { ok = false; break; }
      }
      if (ok) return { route, params };
    }
    return null;
  }

  async handle(req: Request, ip: string): Promise<Response | null> {
    const url = new URL(req.url);
    const m = this.match(req.method, url.pathname);
    if (!m) return null;
    let bodyText: string | null = null;
    const rawBody = async () => {
      if (bodyText !== null) return bodyText;
      const len = Number(req.headers.get('content-length') ?? 0);
      if (len > config.maxBodyBytes) throw badRequest('Corpo da requisição muito grande');
      bodyText = await req.text();
      if (bodyText.length > config.maxBodyBytes) throw badRequest('Corpo da requisição muito grande');
      return bodyText;
    };
    const ctx: Ctx = {
      req, url, params: m.params, query: url.searchParams, ip,
      rawBody,
      async body() {
        const t = await rawBody();
        if (!t) return {} as any;
        try { return JSON.parse(t); } catch { throw badRequest('JSON inválido'); }
      },
    };
    try {
      if (m.route.access !== 'public' || req.headers.get('authorization')) {
        ctx.user = (await authenticate(tokenFromRequest(req))) ?? undefined;
      }
      if (m.route.access !== 'public' && !ctx.user) throw unauthorized();
      if (m.route.access === 'admin' && !ctx.user!.is_admin) throw forbidden('Somente administradores');
      const result = await m.route.handler(ctx);
      if (this.afterWrite && req.method !== 'GET' && ctx.user) await this.afterWrite(ctx, req.method, url.pathname).catch((e) => console.error('[auditoria]', e));
      if (result instanceof Response) return result;
      return json(result ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function errorResponse(e: unknown): Response {
  const app = e instanceof AppError ? e : fromDbError(e);
  if (app) return json({ erro: { codigo: app.code, mensagem: app.message, detalhes: app.details } }, app.status);
  console.error('[erro interno]', e);
  return json({ erro: { codigo: 'ERRO_INTERNO', mensagem: 'Erro interno do servidor' } }, 500);
}

// ---------------------------------------------------------------------------
// Validação simples de entrada
// ---------------------------------------------------------------------------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const v = {
  uuid(x: unknown, field: string): string {
    if (typeof x !== 'string' || !UUID_RE.test(x)) throw badRequest(`Campo "${field}" inválido`);
    return x;
  },
  optUuid(x: unknown, field: string): string | null {
    return x == null || x === '' ? null : v.uuid(x, field);
  },
  str(x: unknown, field: string, min = 1, max = 200): string {
    if (typeof x !== 'string') throw badRequest(`Campo "${field}" é obrigatório`);
    const s = x.trim();
    if (s.length < min || s.length > max) throw badRequest(`Campo "${field}" deve ter entre ${min} e ${max} caracteres`);
    return s;
  },
  optStr(x: unknown, field: string, max = 500): string | null {
    if (x == null || x === '') return null;
    return v.str(x, field, 0, max);
  },
  num(x: unknown, field: string, min = -Infinity, max = Infinity): number {
    const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : x;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw badRequest(`Campo "${field}" deve ser numérico`);
    if (n < min || n > max) throw badRequest(`Campo "${field}" deve estar entre ${min} e ${max}`);
    return n;
  },
  optNum(x: unknown, field: string, min = -Infinity, max = Infinity): number | null {
    return x == null || x === '' ? null : v.num(x, field, min, max);
  },
  int(x: unknown, field: string, min = -Infinity, max = Infinity): number {
    const n = v.num(x, field, min, max);
    if (!Number.isInteger(n)) throw badRequest(`Campo "${field}" deve ser inteiro`);
    return n;
  },
  oneOf<T extends string>(x: unknown, field: string, options: readonly T[]): T {
    if (typeof x !== 'string' || !options.includes(x as T)) throw badRequest(`Campo "${field}" deve ser: ${options.join(', ')}`);
    return x as T;
  },
  bool(x: unknown): boolean {
    return x === true || x === 'true' || x === 1 || x === '1';
  },
  email(x: unknown): string {
    const s = v.str(x, 'email', 3, 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw badRequest('E-mail inválido');
    return s;
  },
};

// ---------------------------------------------------------------------------
// Limite de requisições em memória (por IP e chave)
// ---------------------------------------------------------------------------
const buckets = new Map<string, { count: number; reset: number }>();
export function rateLimit(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { count: 1, reset: now + windowMs }); return; }
  b.count++;
  if (b.count > max) throw new AppError(429, 'MUITAS_TENTATIVAS', 'Muitas tentativas. Aguarde um pouco e tente novamente.');
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref?.();
