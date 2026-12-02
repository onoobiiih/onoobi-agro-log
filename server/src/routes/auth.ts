import { hashPassword, issueToken, verifyPassword } from '../auth';
import { audit } from '../audit';
import { sql, num, type Db } from '../db';
import { AppError, badRequest, forbidden, unauthorized } from '../errors';
import { rateLimit, v, type Router } from '../http';
import { setting } from '../settings';
import { meCargo } from './staff';

export async function mePayload(userId: string) {
  const [u] = await sql`
    SELECT u.id, u.name, u.email, u.is_admin, u.status, u.is_demo,
           (SELECT balance_cents FROM accounts WHERE owner_user_id = u.id AND kind = 'carteira')::float8 AS balance_cents,
           (SELECT id FROM accounts WHERE owner_user_id = u.id AND kind = 'carteira') AS wallet_id
      FROM users u WHERE u.id = ${userId}`;
  const orgs = await sql`
    SELECT o.id, o.name, o.type, o.is_npc, o.is_demo, m.role, m.commission_pct::float8 AS commission_pct,
           c.name AS city, c.uf, o.parent_id
      FROM memberships m JOIN organizations o ON o.id = m.org_id LEFT JOIN cities c ON c.id = o.city_id
     WHERE m.user_id = ${userId} ORDER BY o.type, o.name`;
  const vehicles = await sql`
    SELECT v.id, v.plate, v.brand, v.model, v.config_code, v.trailer_type, v.capacity_kg::float8 AS capacity_kg, v.status
      FROM vehicles v
     WHERE v.status <> 'vendido' AND (v.owner_user_id = ${userId} OR v.assigned_driver_id = ${userId}
        OR (v.assigned_driver_id IS NULL AND v.owner_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${userId} AND role = 'motorista')))`;
  // administrador operando num setor (central de setores): a empresa escolhida entra na lista como se ele fosse o proprietário
  let setor: any = null;
  if (u?.is_admin) {
    const [s] = await sql`SELECT s.org_id, s.painel, s.motivo, s.since, o.name AS org_name, o.type AS org_type FROM admin_sector s
                           LEFT JOIN organizations o ON o.id = s.org_id WHERE s.user_id = ${userId}`;
    if (s) {
      setor = s;
      if (s.org_id && !orgs.some((o: any) => o.id === s.org_id)) {
        const [o] = await sql`SELECT o.id, o.name, o.type, o.is_npc, o.is_demo, 'proprietario' AS role, 0::float8 AS commission_pct, c.name AS city, c.uf, o.parent_id
                                FROM organizations o LEFT JOIN cities c ON c.id = o.city_id WHERE o.id = ${s.org_id}`;
        if (o) orgs.unshift({ ...o, admin_setor: true });
      }
    }
  }
  return { ...u, balance_cents: num(u.balance_cents), organizations: orgs, vehicles, setor, ...(await meCargo(userId)) };
}

/** Caminhão virtual cedido a quem se cadastra (sem ele o motorista novo não consegue aceitar fretes). */
async function starterTruck(tx: Db, userId: string, c: any) {
  if (!c?.config) return;
  const [cfg] = await tx`SELECT code, name, max_gross_kg::float8 AS pbt, typical_tare_kg::float8 AS tare FROM vehicle_configs WHERE code = ${String(c.config)}`;
  if (!cfg) { console.warn(`[cadastro] caminhao_inicial.config inválido: ${c.config}`); return; }
  const letter = () => 'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)];
  for (let i = 0; i < 8; i++) {
    const plate = `ONO${letter()}${Math.floor(Math.random() * 10)}${letter()}${String(Math.floor(Math.random() * 100)).padStart(2, '0')}`;
    const [ok] = await tx`
      INSERT INTO vehicles (owner_user_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg, purchase_value_cents)
      VALUES (${userId}, ${plate}, 'Genérico', ${String(c.modelo ?? cfg.name + ' (cedido)').slice(0, 80)}, ${cfg.code}, ${String(c.carreta ?? 'graneleira')}::trailer_type,
              ${cfg.tare}, ${cfg.pbt}, 0)
      ON CONFLICT (plate) DO NOTHING RETURNING id`;
    if (ok) return;
  }
}

export function registerAuth(r: Router) {
  r.post('/api/auth/login', 'public', async (ctx) => {
    rateLimit(`login:${ctx.ip}`, 10, 60_000);
    const b = await ctx.body();
    const email = v.email(b.email);
    const password = v.str(b.password, 'senha', 1, 200);
    const [u] = await sql`SELECT * FROM users WHERE lower(email) = ${email}`;
    // Mesmo tempo de resposta para usuário inexistente (evita enumeração)
    const ok = u ? await verifyPassword(password, u.password_hash) : (await Bun.password.hash('x'), false);
    if (!u || !ok) throw unauthorized('E-mail ou senha incorretos');
    if (u.status !== 'ativo') throw forbidden(`Conta ${u.status}. Fale com o administrador.`);
    await sql`UPDATE users SET last_login_at = now() WHERE id = ${u.id}`;
    return { token: issueToken(u), user: await mePayload(u.id) };
  });

  r.post('/api/auth/register', 'public', async (ctx) => {
    rateLimit(`register:${ctx.ip}`, 5, 60 * 60_000);
    const cfg = await setting('cadastro');
    if (!cfg?.auto_cadastro_motorista) throw forbidden('Cadastro aberto desativado. Peça um convite ao administrador.');
    const b = await ctx.body();
    const name = v.str(b.name, 'nome', 2, 80);
    const email = v.email(b.email);
    const password = v.str(b.password, 'senha', 8, 200);
    const [exists] = await sql`SELECT 1 FROM users WHERE lower(email) = ${email}`;
    if (exists) throw new AppError(409, 'EMAIL_EM_USO', 'Este e-mail já está cadastrado');
    const hash = await hashPassword(password);
    const user = await sql.begin(async (tx) => {
      const [u] = await tx`INSERT INTO users (email, name, password_hash) VALUES (${email}, ${name}, ${hash}) RETURNING *`;
      const initial = Math.round(num(cfg.saldo_inicial_motorista_onc) * 100);
      if (initial > 0) {
        await tx`SELECT onc_transfer(system_account('emissao'), user_wallet(${u.id}), ${initial}::bigint, 'saldo_inicial',
                 'Saldo inicial de boas-vindas', ${'cadastro:' + u.id}, 'user', ${u.id}, NULL)`;
      }
      await starterTruck(tx, u.id, cfg.caminhao_inicial);
      return u;
    });
    await audit(user.id, 'cadastro', 'user', user.id, null, { email, name }, ctx.ip);
    return { token: issueToken(user), user: await mePayload(user.id) };
  });

  r.get('/api/me', 'user', async (ctx) => mePayload(ctx.user!.id));

  r.post('/api/auth/change-password', 'user', async (ctx) => {
    const b = await ctx.body();
    const [u] = await sql`SELECT * FROM users WHERE id = ${ctx.user!.id}`;
    if (!(await verifyPassword(v.str(b.current, 'senha atual', 1, 200), u.password_hash))) throw badRequest('Senha atual incorreta');
    const hash = await hashPassword(v.str(b.next, 'nova senha', 8, 200));
    const [nu] = await sql`UPDATE users SET password_hash = ${hash}, token_version = token_version + 1 WHERE id = ${u.id} RETURNING *`;
    await audit(u.id, 'troca_senha', 'user', u.id, null, null, ctx.ip);
    return { token: issueToken(nu) };
  });

  // Diretórios simples usados em formulários
  r.get('/api/cities', 'user', async () => sql`SELECT id, name, uf, region, lat::float8, lon::float8 FROM cities ORDER BY uf, name`);
  r.get('/api/orgs', 'user', async (ctx) => {
    const type = ctx.query.get('type');
    return sql`
      SELECT o.id, o.name, o.type, o.is_npc, o.is_demo, o.parent_id, c.name AS city, c.uf
        FROM organizations o LEFT JOIN cities c ON c.id = o.city_id
       WHERE o.status = 'ativa' ${type ? sql`AND o.type = ${type}::org_type` : sql``}
       ORDER BY o.name`;
  });
  r.get('/api/products', 'user', async () => sql`
    SELECT id, code, name, category, unit, density_kg_per_unit::float8 AS density, trailer_type,
           ref_price::float8, current_price::float8, moisture_std_pct::float8, impurity_std_pct::float8, attributes, active, is_demo
      FROM products WHERE active ORDER BY category, name`);
  r.get('/api/vehicle-configs', 'user', async () => sql`
    SELECT code, name, axles, max_gross_kg::float8, typical_tare_kg::float8, note FROM vehicle_configs ORDER BY axles`);
}
