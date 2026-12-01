// Pareamento do ONOOBI CONNECT e recepção da telemetria assinada (HMAC-SHA256).
import { audit } from '../audit';
import { decryptSecret, encryptSecret, hmacHex, randomCode, randomToken, safeEqual, sha256 } from '../crypto';
import { sql, num } from '../db';
import { AppError, badRequest, forbidden, notFound } from '../errors';
import { rateLimit, v, type Router } from '../http';
import { allSettings } from '../settings';
import { ingest } from '../services/telemetry';

const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function registerTelemetry(r: Router) {
  // 1) CONNECT pede um código (exibido na tela do PC)
  r.post('/api/connect/pairing/start', 'public', async (ctx) => {
    rateLimit(`pair-start:${ctx.ip}`, 10, 60 * 60_000);
    const b = await ctx.body();
    const name = v.str(b.device_name ?? 'PC', 'nome do computador', 1, 60);
    const code = randomCode(8);
    const poll = randomToken();
    await sql`INSERT INTO telemetry_pairing_requests (code, poll_token_hash, device_name, expires_at)
              VALUES (${code}, ${sha256(poll)}, ${name}, now() + interval '10 minutes')`;
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, poll_token: poll, expires_in_s: 600 };
  });

  // 2) Motorista digita o código no app
  r.post('/api/telemetry/pair', 'user', async (ctx) => {
    rateLimit(`pair-claim:${ctx.user!.id}`, 10, 10 * 60_000);
    const b = await ctx.body();
    const code = normCode(v.str(b.code, 'código', 8, 12));
    const [req] = await sql`
      UPDATE telemetry_pairing_requests SET claimed_by_user_id = ${ctx.user!.id}, claimed_at = now()
       WHERE code = ${code} AND claimed_at IS NULL AND expires_at > now() RETURNING id, device_name`;
    if (!req) throw notFound('Código inválido ou expirado. Gere um novo código no ONOOBI CONNECT.');
    await audit(ctx.user!.id, 'parear_dispositivo', 'telemetry_pairing_requests', req.id, null, { device: req.device_name }, ctx.ip);
    return { ok: true, device_name: req.device_name };
  });

  // 3) CONNECT consulta até ser vinculado; recebe o segredo UMA única vez
  r.post('/api/connect/pairing/poll', 'public', async (ctx) => {
    rateLimit(`pair-poll:${ctx.ip}`, 200, 10 * 60_000);
    const b = await ctx.body();
    const hash = sha256(v.str(b.poll_token, 'token', 20, 200));
    const result = await sql.begin(async (tx) => {
      const [req] = await tx`SELECT * FROM telemetry_pairing_requests WHERE poll_token_hash = ${hash} FOR UPDATE`;
      if (!req) throw notFound('Pareamento não encontrado');
      if (req.delivered_at) throw new AppError(410, 'PAREAMENTO_CONCLUIDO', 'Este pareamento já foi concluído');
      if (!req.claimed_at) {
        if (new Date(req.expires_at) < new Date()) throw new AppError(410, 'CODIGO_EXPIRADO', 'Código expirado. Gere outro.');
        return { status: 'pendente' };
      }
      const secret = randomToken(32);
      const [dev] = await tx`INSERT INTO telemetry_devices (user_id, name, secret_enc) VALUES (${req.claimed_by_user_id}, ${req.device_name}, ${encryptSecret(secret)}) RETURNING id`;
      await tx`UPDATE telemetry_pairing_requests SET device_id = ${dev.id}, delivered_at = now() WHERE id = ${req.id}`;
      const [u] = await tx`SELECT name FROM users WHERE id = ${req.claimed_by_user_id}`;
      return { status: 'vinculado', device_id: dev.id, device_secret: secret, user_name: u.name };
    });
    return result;
  });

  // Recepção da telemetria
  r.post('/api/connect/ingest', 'public', async (ctx) => {
    const deviceId = v.uuid(ctx.req.headers.get('x-onoobi-device'), 'dispositivo');
    rateLimit(`ingest:${deviceId}`, 600, 60_000);
    const ts = Number(ctx.req.headers.get('x-onoobi-timestamp'));
    const sig = ctx.req.headers.get('x-onoobi-signature') ?? '';
    const raw = await ctx.rawBody();
    const [dev] = await sql`SELECT id, user_id, secret_enc, last_seq, revoked_at FROM telemetry_devices WHERE id = ${deviceId}`;
    if (!dev || dev.revoked_at) throw forbidden('Dispositivo não autorizado');
    const expected = hmacHex(decryptSecret(dev.secret_enc), `${ts}.${raw}`);
    if (!safeEqual(expected, sig)) throw forbidden('Assinatura inválida');
    const s = await allSettings();
    if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > num(s.telemetria?.janela_timestamp_s ?? 300) * 1000) {
      throw new AppError(401, 'RELOGIO_FORA_DA_JANELA', 'Relógio do computador fora de sincronia com o servidor');
    }
    let body: any;
    try { body = JSON.parse(raw); } catch { throw badRequest('JSON inválido'); }
    const seq = v.int(body.seq, 'sequência', 1, Number.MAX_SAFE_INTEGER);
    const [ok] = await sql`UPDATE telemetry_devices SET last_seq = ${seq} WHERE id = ${deviceId} AND last_seq < ${seq} RETURNING id`;
    if (!ok) throw new AppError(409, 'PACOTE_REPETIDO', 'Sequência já recebida (possível reenvio)');
    if (!Array.isArray(body.packets)) throw badRequest('packets deve ser uma lista');
    return ingest({ id: dev.id, user_id: dev.user_id }, body.packets, { plugin: body.plugin, game: body.game });
  });

  r.get('/api/telemetry/me', 'user', async (ctx) => {
    const [st] = await sql`SELECT data, trip, updated_at FROM telemetry_state WHERE user_id = ${ctx.user!.id}`;
    const devices = await sql`SELECT id, name, last_seen_at, plugin_version, game, created_at, revoked_at FROM telemetry_devices
                               WHERE user_id = ${ctx.user!.id} ORDER BY created_at DESC`;
    const events = await sql`SELECT type, origin, at, data FROM telemetry_events WHERE user_id = ${ctx.user!.id} ORDER BY id DESC LIMIT 30`;
    const online = st && Date.now() - new Date(st.updated_at).getTime() < 120_000;
    return { online, updated_at: st?.updated_at ?? null, state: st?.data?.state ?? null, job: st?.data?.job ?? null, truck: st?.data?.truck ?? null,
             paused: !!st?.data?.paused, trip: st?.trip ?? {}, devices, events };
  });

  r.del('/api/telemetry/devices/:id', 'user', async (ctx) => {
    const [d] = await sql`UPDATE telemetry_devices SET revoked_at = now() WHERE id = ${v.uuid(ctx.params.id, 'dispositivo')} AND user_id = ${ctx.user!.id} RETURNING id`;
    if (!d) throw notFound();
    await audit(ctx.user!.id, 'revogar_dispositivo', 'telemetry_devices', d.id, null, null, ctx.ip);
    return { ok: true };
  });

  // Acompanhamento ao vivo (administração ou gestores de transportadora)
  r.get('/api/telemetry/live', 'user', async (ctx) => {
    const orgId = ctx.query.get('org_id');
    if (!ctx.user!.is_admin) {
      if (!orgId) throw forbidden();
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${ctx.user!.id} AND org_id = ${orgId} AND role IN ('gestor','proprietario')`;
      if (!m) throw forbidden();
    }
    return sql`
      SELECT u.id AS user_id, u.name, ts.updated_at, ts.data->'state' AS state, ts.data->'job' AS job, ts.trip->'drivenKm' AS driven_km,
             (SELECT jsonb_build_object('code', l.code, 'status', l.status) FROM freight_loads l WHERE l.driver_user_id = u.id AND l.status NOT IN ('entregue','cancelado')) AS load
        FROM telemetry_state ts JOIN users u ON u.id = ts.user_id
       WHERE ts.updated_at > now() - interval '30 minutes'
         ${orgId ? sql`AND u.id IN (SELECT user_id FROM memberships WHERE org_id = ${orgId})` : sql``}
       ORDER BY ts.updated_at DESC`;
  });
}
