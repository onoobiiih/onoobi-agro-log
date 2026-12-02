import { createHmac } from 'node:crypto';
import { config } from './config';
import { safeEqual } from './crypto';
import { sql } from './db';
import { forbidden, unauthorized } from './errors';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  is_admin: boolean;
  status: string;
  token_version: number;
  cargo?: string;
  painel?: Painel;
  nivel?: number;
}

// ---------------------------------------------------------------------------
// Cargos: cada cargo abre um painel, e cada painel libera permissões no servidor.
// ---------------------------------------------------------------------------
export type Painel = 'motorista' | 'produtor' | 'patio' | 'despacho' | 'moderacao' | 'gerencia' | 'marketing' | 'rastreamento' | 'logistica' | 'administracao';
export type Cap = 'patio' | 'fretes' | 'moderar' | 'documentos' | 'equipe' | 'fazenda' | 'publicidade' | 'rastreamento' | 'frota';
export const PAINEIS: Painel[] = ['motorista', 'produtor', 'patio', 'despacho', 'moderacao', 'gerencia', 'marketing', 'rastreamento', 'logistica', 'administracao'];
export const PAINEL_CAPS: Record<Painel, Cap[]> = {
  motorista: [],
  produtor: ['fazenda'],
  patio: ['patio'],
  despacho: ['patio', 'fretes'],
  moderacao: ['moderar'],
  gerencia: ['patio', 'fretes', 'moderar', 'documentos', 'equipe'],
  marketing: ['publicidade'],
  rastreamento: ['rastreamento'],
  logistica: ['frota', 'rastreamento', 'patio', 'fretes'],
  administracao: ['patio', 'fretes', 'moderar', 'documentos', 'equipe', 'fazenda', 'publicidade', 'rastreamento', 'frota'],
};
export function caps(u: Pick<AuthUser, 'is_admin' | 'painel'> | undefined): Cap[] {
  if (!u) return [];
  if (u.is_admin) return PAINEL_CAPS.administracao;
  return PAINEL_CAPS[(u.painel ?? 'motorista') as Painel] ?? [];
}
/** Garante que o cargo da pessoa libera a permissão (administrador passa sempre). */
export function requireCap(u: AuthUser | undefined, cap: Cap) {
  if (!u) throw unauthorized();
  if (!caps(u).includes(cap)) throw forbidden('Seu cargo não tem acesso a esta área');
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

export function signJwt(payload: Record<string, unknown>, ttl = config.jwtTtlSeconds): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64url(JSON.stringify({ ...payload, iat: now, exp: now + ttl }));
  const sig = createHmac('sha256', config.jwtSecret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string): Record<string, any> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = createHmac('sha256', config.jwtSecret).update(`${parts[0]}.${parts[1]}`).digest('base64url');
  if (!safeEqual(expected, parts[2])) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    if (header.alg !== 'HS256') return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (typeof payload.exp !== 'number' || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

export const hashPassword = (pw: string) => Bun.password.hash(pw, { algorithm: 'argon2id' });
export const verifyPassword = (pw: string, hash: string) => Bun.password.verify(pw, hash).catch(() => false);

export function issueToken(u: AuthUser): string {
  return signJwt({ sub: u.id, tv: u.token_version, adm: u.is_admin });
}

/** Lê o token (cabeçalho Authorization ou ?token= para WebSocket) e confere o usuário no banco. */
const seenAt = new Map<string, number>();
export async function authenticate(token: string | null): Promise<AuthUser | null> {
  if (!token) return null;
  const payload = verifyJwt(token);
  if (!payload?.sub) return null;
  const [u] = await sql`SELECT u.id, u.name, u.email, u.is_admin, u.status, u.token_version, u.cargo, c.painel, c.nivel
                          FROM users u LEFT JOIN cargos c ON c.code = u.cargo WHERE u.id = ${payload.sub}`;
  if (!u || u.status !== 'ativo' || u.token_version !== payload.tv) return null;
  // última atividade (segmentação de público: usuários ativos/inativos) — no máximo uma gravação a cada 5 min
  const last = seenAt.get(u.id) ?? 0;
  if (Date.now() - last > 5 * 60_000) {
    seenAt.set(u.id, Date.now());
    sql`UPDATE users SET last_seen_at = now() WHERE id = ${u.id}`.catch(() => {});
  }
  return u as AuthUser;
}

export function tokenFromRequest(req: Request): string | null {
  const h = req.headers.get('authorization');
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return null;
}

export type OrgRole = 'proprietario' | 'gestor' | 'operador' | 'motorista' | 'visualizador';
const ROLE_RANK: Record<OrgRole, number> = { visualizador: 1, motorista: 2, operador: 3, gestor: 4, proprietario: 5 };

/** Garante que o usuário pertence à organização com, no mínimo, o papel indicado (admin passa sempre). */
export async function requireOrg(user: AuthUser | undefined, orgId: string, minRole: OrgRole = 'visualizador'): Promise<OrgRole | 'admin'> {
  if (!user) throw unauthorized();
  if (user.is_admin) return 'admin';
  const [m] = await sql`SELECT role FROM memberships WHERE user_id = ${user.id} AND org_id = ${orgId}`;
  if (!m) throw forbidden('Você não faz parte desta organização');
  if (ROLE_RANK[m.role as OrgRole] < ROLE_RANK[minRole]) throw forbidden(`Ação exige papel de ${minRole} ou superior`);
  return m.role as OrgRole;
}

export async function userOrgIds(userId: string): Promise<string[]> {
  const rows = await sql`SELECT org_id FROM memberships WHERE user_id = ${userId}`;
  return rows.map((r: any) => r.org_id);
}
