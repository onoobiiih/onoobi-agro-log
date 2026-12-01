// Comunicação entre jogadores pelo app (independente do servidor do jogo em que cada um está):
// chat por canais (geral, estado, empresa, carga, conversa privada) e rádio PX (canais 1–40, aperte para falar).
import { caps, requireCap } from '../auth';
import { sql } from '../db';
import { AppError, badRequest, forbidden, notFound } from '../errors';
import { rateLimit, Router, v } from '../http';
import { notify } from '../notify';
import { publish, radioListeners } from '../realtime';
import { allSettings } from '../settings';
import { safeFetchBytes } from '../services/safefetch';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

interface Access { topics: string[]; title: string; kind: 'geral' | 'uf' | 'org' | 'carga' | 'dm'; other?: string }

export async function channelAccess(user: { id: string; is_admin: boolean }, channel: string): Promise<Access> {
  if (channel === 'geral') return { topics: ['public'], title: 'Geral', kind: 'geral' };
  let m = channel.match(/^uf-([A-Z]{2})$/);
  if (m && UFS.includes(m[1])) return { topics: ['public'], title: `Estrada ${m[1]}`, kind: 'uf' };
  m = channel.match(new RegExp(`^org-(${UUID})$`));
  if (m) {
    const [o] = await sql`SELECT name FROM organizations WHERE id = ${m[1]}`;
    if (!o) throw notFound('Canal inexistente');
    if (!user.is_admin) { const [x] = await sql`SELECT 1 FROM memberships WHERE user_id = ${user.id} AND org_id = ${m[1]}`; if (!x) throw forbidden('Canal só para membros da empresa'); }
    return { topics: [`org:${m[1]}`], title: o.name, kind: 'org' };
  }
  m = channel.match(new RegExp(`^carga-(${UUID})$`));
  if (m) {
    const [l] = await sql`SELECT l.code, l.driver_user_id, l.carrier_org_id, o.contractor_org_id, fo.org_id AS oo, fd.org_id AS od
                            FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN facilities fo ON fo.id = o.origin_facility_id
                            JOIN facilities fd ON fd.id = o.destination_facility_id WHERE l.id = ${m[1]}`;
    if (!l) throw notFound('Canal inexistente');
    const orgs = [l.carrier_org_id, l.contractor_org_id, l.oo, l.od].filter(Boolean);
    if (!user.is_admin && l.driver_user_id !== user.id) {
      const [x] = await sql`SELECT 1 FROM memberships WHERE user_id = ${user.id} AND org_id IN ${sql(orgs)}`;
      if (!x) throw forbidden('Canal só para quem participa da carga');
    }
    return { topics: [`user:${l.driver_user_id}`, ...orgs.map((o: string) => `org:${o}`)], title: `Carga ${l.code}`, kind: 'carga' };
  }
  m = channel.match(new RegExp(`^dm-(${UUID})-(${UUID})$`));
  if (m && m[1] < m[2]) {
    if (!user.is_admin && user.id !== m[1] && user.id !== m[2]) throw forbidden('Conversa privada');
    const other = user.id === m[1] ? m[2] : m[1];
    const [o] = await sql`SELECT name, radio_callsign FROM users WHERE id = ${other}`;
    if (!o) throw notFound('Usuário inexistente');
    return { topics: [`user:${m[1]}`, `user:${m[2]}`], title: o.radio_callsign ? `${o.name} (${o.radio_callsign})` : o.name, kind: 'dm', other };
  }
  throw badRequest('Canal inválido');
}

const dmChannel = (a: string, b: string) => (a < b ? `dm-${a}-${b}` : `dm-${b}-${a}`);

function filterWords(text: string, words: string[]) {
  let out = text;
  for (const w of words ?? []) {
    if (!w) continue;
    const re = new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    out = out.replace(re, '*'.repeat(Math.max(3, w.length)));
  }
  return out;
}
async function assertCanSpeak(userId: string) {
  const [u] = await sql`SELECT muted_until FROM users WHERE id = ${userId}`;
  if (u?.muted_until && new Date(u.muted_until).getTime() > Date.now()) {
    throw new AppError(403, 'SILENCIADO', `Você está silenciado pela moderação até ${new Date(u.muted_until).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`);
  }
}

export function registerComms(r: Router) {
  // ------------------------------------------------------------------ chat
  r.get('/api/chat/channels', 'user', async (ctx) => {
    const uid = ctx.user!.id;
    const orgs = await sql`SELECT o.id, o.name, c.uf FROM memberships m JOIN organizations o ON o.id = m.org_id LEFT JOIN cities c ON c.id = o.city_id WHERE m.user_id = ${uid}`;
    const loads = await sql`
      SELECT DISTINCT l.id, l.code, l.updated_at FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
       WHERE l.status NOT IN ('entregue','cancelado') AND (l.driver_user_id = ${uid} OR l.carrier_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${uid})
             OR o.contractor_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${uid}))
       ORDER BY l.updated_at DESC LIMIT 12`;
    const dms = await sql`SELECT DISTINCT channel FROM chat_messages WHERE channel LIKE ${`dm-%${uid}%`} LIMIT 50`;
    const list: { id: string; title: string; kind: string }[] = [{ id: 'geral', title: 'Geral', kind: 'geral' }];
    for (const uf of [...new Set(orgs.map((o: any) => o.uf).filter(Boolean))]) list.push({ id: `uf-${uf}`, title: `Estrada ${uf}`, kind: 'uf' });
    for (const o of orgs) list.push({ id: `org-${o.id}`, title: o.name, kind: 'org' });
    for (const l of loads) list.push({ id: `carga-${l.id}`, title: `Carga ${l.code}`, kind: 'carga' });
    for (const d of dms) {
      const a = await channelAccess(ctx.user!, d.channel).catch(() => null);
      if (a) list.push({ id: d.channel, title: a.title, kind: 'dm' });
    }
    const ids = list.map((c) => c.id);
    const stats = await sql`
      SELECT c.channel, (SELECT COUNT(*)::int FROM chat_messages m WHERE m.channel = c.channel AND m.deleted_at IS NULL AND m.user_id <> ${uid}
                          AND m.id > COALESCE((SELECT last_id FROM chat_reads r WHERE r.user_id = ${uid} AND r.channel = c.channel), 0)) AS unread,
             (SELECT jsonb_build_object('body', m.body, 'at', m.created_at, 'name', u.name) FROM chat_messages m JOIN users u ON u.id = m.user_id
               WHERE m.channel = c.channel AND m.deleted_at IS NULL ORDER BY m.id DESC LIMIT 1) AS last
        FROM unnest(${ids}::text[]) AS c(channel)`;
    const byId = new Map(stats.map((s: any) => [s.channel, s]));
    return list.map((c) => ({ ...c, unread: byId.get(c.id)?.unread ?? 0, last: byId.get(c.id)?.last ?? null }));
  });

  r.get('/api/chat/dm/:userId', 'user', async (ctx) => {
    const other = v.uuid(ctx.params.userId, 'usuário');
    if (other === ctx.user!.id) throw badRequest('Escolha outra pessoa');
    const [u] = await sql`SELECT name FROM users WHERE id = ${other} AND status = 'ativo'`;
    if (!u) throw notFound('Usuário não encontrado');
    return { channel: dmChannel(ctx.user!.id, other), title: u.name };
  });

  r.get('/api/chat/:channel/messages', 'user', async (ctx) => {
    const ch = String(ctx.params.channel);
    const acc = await channelAccess(ctx.user!, ch);
    const before = Number(ctx.query.get('before') ?? 0) || null;
    const rows = await sql`
      SELECT m.id, m.user_id, u.name, u.radio_callsign AS callsign, CASE WHEN m.deleted_at IS NULL THEN m.body ELSE NULL END AS body,
             m.deleted_at IS NOT NULL AS deleted, m.created_at
        FROM chat_messages m JOIN users u ON u.id = m.user_id
       WHERE m.channel = ${ch} ${before ? sql`AND m.id < ${before}` : sql``}
         AND m.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE user_id = ${ctx.user!.id})
       ORDER BY m.id DESC LIMIT 60`;
    return { channel: ch, title: acc.title, kind: acc.kind, other: acc.other ?? null, messages: rows.reverse() };
  });

  r.post('/api/chat/:channel/messages', 'user', async (ctx) => {
    const s = await allSettings();
    if (s.comunicacao?.chat_ativo === false) throw forbidden('O chat está desativado pela administração');
    const ch = String(ctx.params.channel);
    const acc = await channelAccess(ctx.user!, ch);
    await assertCanSpeak(ctx.user!.id);
    rateLimit(`chat:${ctx.user!.id}`, Number(s.comunicacao?.mensagens_por_minuto ?? 20), 60_000);
    const b = await ctx.body();
    const text = filterWords(v.str(String(b.text ?? '').trim(), 'mensagem', 1, 1000), s.comunicacao?.palavras_bloqueadas ?? []);
    if (acc.kind === 'dm' && acc.other) {
      const [blk] = await sql`SELECT 1 FROM user_blocks WHERE user_id = ${acc.other} AND blocked_id = ${ctx.user!.id}`;
      if (blk) throw forbidden('Esta pessoa não recebe suas mensagens');
    }
    const [m] = await sql`INSERT INTO chat_messages (channel, user_id, body) VALUES (${ch}, ${ctx.user!.id}, ${text}) RETURNING id, created_at`;
    const [u] = await sql`SELECT name, radio_callsign FROM users WHERE id = ${ctx.user!.id}`;
    const msg = { id: m.id, user_id: ctx.user!.id, name: u.name, callsign: u.radio_callsign, body: text, deleted: false, created_at: m.created_at };
    for (const t of acc.topics) publish(t, { type: 'chat', channel: ch, message: msg });
    await sql`INSERT INTO chat_reads (user_id, channel, last_id) VALUES (${ctx.user!.id}, ${ch}, ${m.id})
              ON CONFLICT (user_id, channel) DO UPDATE SET last_id = GREATEST(chat_reads.last_id, EXCLUDED.last_id)`;
    return msg;
  });

  r.post('/api/chat/:channel/read', 'user', async (ctx) => {
    const ch = String(ctx.params.channel);
    await channelAccess(ctx.user!, ch);
    const b = await ctx.body();
    const last = v.int(b.last_id ?? 0, 'última mensagem', 0);
    await sql`INSERT INTO chat_reads (user_id, channel, last_id) VALUES (${ctx.user!.id}, ${ch}, ${last})
              ON CONFLICT (user_id, channel) DO UPDATE SET last_id = GREATEST(chat_reads.last_id, EXCLUDED.last_id)`;
    return { ok: true };
  });

  r.del('/api/chat/messages/:id', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'mensagem', 1);
    const [m] = await sql`SELECT channel, user_id FROM chat_messages WHERE id = ${id}`;
    if (!m) throw notFound();
    if (m.user_id !== ctx.user!.id && !caps(ctx.user).includes('moderar')) throw forbidden('Só o autor ou a moderação podem apagar');
    await sql`UPDATE chat_messages SET deleted_at = now(), deleted_by = ${ctx.user!.id} WHERE id = ${id}`;
    const acc = await channelAccess({ id: m.user_id, is_admin: true }, m.channel).catch(() => null);
    for (const t of acc?.topics ?? []) publish(t, { type: 'chat_deleted', channel: m.channel, id });
    return { ok: true };
  });

  r.post('/api/chat/messages/:id/report', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'mensagem', 1);
    const b = await ctx.body();
    const [m] = await sql`SELECT channel, body, user_id FROM chat_messages WHERE id = ${id}`;
    if (!m) throw notFound();
    await channelAccess(ctx.user!, m.channel);
    await sql`INSERT INTO chat_reports (message_id, reporter, reason) VALUES (${id}, ${ctx.user!.id}, ${v.optStr(b.reason, 'motivo', 300)}) ON CONFLICT DO NOTHING`;
    const admins = await sql`SELECT id FROM users WHERE is_admin AND status = 'ativo'`;
    for (const a of admins) await notify({ userId: a.id, kind: 'denuncia_chat', severity: 'alerta', title: 'Mensagem denunciada no chat', body: String(m.body).slice(0, 140),
      link: '/admin/comunicacao', dedupeKey: `denuncia:${id}:${a.id}` });
    return { ok: true };
  });

  r.post('/api/chat/block/:userId', 'user', async (ctx) => {
    const other = v.uuid(ctx.params.userId, 'usuário');
    if (other === ctx.user!.id) throw badRequest('Você não pode bloquear a si mesmo');
    await sql`INSERT INTO user_blocks (user_id, blocked_id) VALUES (${ctx.user!.id}, ${other}) ON CONFLICT DO NOTHING`;
    return { ok: true };
  });
  r.del('/api/chat/block/:userId', 'user', async (ctx) => {
    await sql`DELETE FROM user_blocks WHERE user_id = ${ctx.user!.id} AND blocked_id = ${v.uuid(ctx.params.userId, 'usuário')}`;
    return { ok: true };
  });

  // Moderação
  r.get('/api/admin/chat/reports', 'user', async (ctx) => { requireCap(ctx.user, 'moderar'); return sql`
    SELECT r.id, r.reason, r.created_at, r.resolved_at, m.id AS message_id, m.channel, m.body, m.deleted_at, u.name AS author, u.id AS author_id, ru.name AS reporter
      FROM chat_reports r JOIN chat_messages m ON m.id = r.message_id JOIN users u ON u.id = m.user_id JOIN users ru ON ru.id = r.reporter
     ORDER BY r.resolved_at NULLS FIRST, r.created_at DESC LIMIT 200`; });
  r.post('/api/admin/chat/reports/:id/resolve', 'user', async (ctx) => {
    requireCap(ctx.user, 'moderar');
    await sql`UPDATE chat_reports SET resolved_at = now() WHERE id = ${v.int(Number(ctx.params.id), 'denúncia', 1)}`;
    return { ok: true };
  });
  r.post('/api/admin/users/:id/mute', 'user', async (ctx) => {
    requireCap(ctx.user, 'moderar');
    const id = v.uuid(ctx.params.id, 'usuário');
    const [target] = await sql`SELECT is_admin FROM users WHERE id = ${id}`;
    if (!target) throw notFound('Usuário não encontrado');
    if (target.is_admin && !ctx.user!.is_admin) throw forbidden('A moderação não pode silenciar um administrador');
    const b = await ctx.body();
    const minutes = v.int(b.minutes ?? 60, 'minutos', 0, 60 * 24 * 365);
    await sql`UPDATE users SET muted_until = ${minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : null}::timestamptz WHERE id = ${id}`;
    await sql`INSERT INTO audit_log (actor_user_id, action, entity, entity_id, after) VALUES (${ctx.user!.id}, 'silenciar_usuario', 'users', ${id}, ${{ minutos: minutes }}::jsonb)`.catch(() => {});
    return { ok: true, muted_minutes: minutes };
  });

  // ------------------------------------------------------------------ rádio PX
  r.get('/api/radio', 'user', async (ctx) => {
    const s = await allSettings();
    const labels = s.comunicacao?.canais_radio ?? {};
    const [u] = await sql`SELECT radio_callsign, name FROM users WHERE id = ${ctx.user!.id}`;
    const active = await sql`SELECT channel, COUNT(*)::int AS n, MAX(created_at) AS last FROM radio_transmissions WHERE created_at > now() - interval '30 minutes' GROUP BY channel`;
    const act = new Map(active.map((a: any) => [a.channel, a]));
    return {
      ativo: s.comunicacao?.radio_ativo !== false, max_s: Number(s.comunicacao?.duracao_max_radio_s ?? 20), callsign: u.radio_callsign, name: u.name,
      channels: Array.from({ length: 40 }, (_, i) => i + 1).map((ch) => ({ ch, label: labels[String(ch)] ?? null, listeners: radioListeners(ch),
        recent: act.get(ch)?.n ?? 0, last: act.get(ch)?.last ?? null })),
    };
  });

  r.put('/api/me/radio', 'user', async (ctx) => {
    const b = await ctx.body();
    const cs = v.optStr(b.callsign, 'apelido', 24);
    if (cs && !/^[\p{L}\p{N} ._-]{2,24}$/u.test(cs)) throw badRequest('Apelido de rádio: 2 a 24 letras, números, espaço, ponto, hífen ou sublinhado');
    await sql`UPDATE users SET radio_callsign = ${cs} WHERE id = ${ctx.user!.id}`;
    return { ok: true, callsign: cs };
  });

  r.get('/api/radio/:ch/recent', 'user', async (ctx) => {
    const ch = v.int(Number(ctx.params.ch), 'canal', 1, 40);
    return sql`SELECT t.id, t.user_id, COALESCE(t.callsign, u.name) AS who, u.name, t.mime, t.duration_ms, t.created_at, t.beep
                 FROM radio_transmissions t JOIN users u ON u.id = t.user_id
                WHERE t.channel = ${ch} AND t.user_id NOT IN (SELECT blocked_id FROM user_blocks WHERE user_id = ${ctx.user!.id})
                ORDER BY t.id DESC LIMIT 15`;
  });

  r.get('/api/radio/clip/:id', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'transmissão', 1);
    const [t] = await sql`SELECT mime, encode(audio, 'base64') AS b64, duration_ms, user_id, beep FROM radio_transmissions WHERE id = ${id}`;
    if (!t) throw notFound('Transmissão expirada');
    return { mime: t.mime, audio_b64: t.b64.replace(/\n/g, ''), duration_ms: t.duration_ms, user_id: t.user_id, beep: t.beep };
  });

  // ---- bipe (roger beep) de cada pessoa: pronto, arquivo do aparelho ou link da internet
  r.get('/api/me/radio/beep', 'user', async (ctx) => {
    const s = await allSettings();
    const [u] = await sql`SELECT radio_beep FROM users WHERE id = ${ctx.user!.id}`;
    const [c] = await sql`SELECT duration_ms, source, updated_at FROM user_beeps WHERE user_id = ${ctx.user!.id}`;
    return { beep: u.radio_beep, custom: c ?? null, presets: BEEP_PRESETS, max_s: Number(s.comunicacao?.bipe_max_s ?? 3) };
  });

  r.put('/api/me/radio/beep', 'user', async (ctx) => {
    const s = await allSettings();
    const b = await ctx.body();
    const uid = ctx.user!.id;
    if (b.tipo === 'preset') {
      const preset = v.oneOf(b.preset, 'bipe', BEEP_PRESETS);
      await sql`UPDATE users SET radio_beep = ${{ tipo: 'preset', preset }}::jsonb WHERE id = ${uid}`;
      return { ok: true, beep: { tipo: 'preset', preset } };
    }
    if (b.tipo !== 'arquivo') throw badRequest('Tipo de bipe inválido');
    if (b.audio_b64 == null) {
      const [c] = await sql`SELECT updated_at FROM user_beeps WHERE user_id = ${uid}`;
      if (!c) throw badRequest('Você ainda não enviou um bipe seu');
      const beep = { tipo: 'arquivo', v: new Date(c.updated_at).getTime() };
      await sql`UPDATE users SET radio_beep = ${beep}::jsonb WHERE id = ${uid}`;
      return { ok: true, beep };
    }
    const b64 = v.str(b.audio_b64, 'áudio', 40, 330_000);
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw badRequest('Áudio inválido');
    const bytes = Buffer.from(b64, 'base64');
    const maxMs = Number(s.comunicacao?.bipe_max_s ?? 3) * 1000;
    const wav = wavInfo(bytes);
    if (!wav) throw badRequest('O bipe precisa chegar em WAV (o app converte sozinho)');
    if (bytes.length > 240_000) throw badRequest('Bipe grande demais');
    if (wav.ms > maxMs + 150 || wav.ms < 50) throw badRequest(`O bipe deve ter até ${maxMs / 1000} segundos`);
    const source = v.optStr(b.source, 'origem', 500);
    const [row] = await sql`
      INSERT INTO user_beeps (user_id, mime, duration_ms, audio, source) VALUES (${uid}, 'audio/wav', ${Math.round(wav.ms)}, ${bytes}, ${source})
      ON CONFLICT (user_id) DO UPDATE SET mime = 'audio/wav', duration_ms = EXCLUDED.duration_ms, audio = EXCLUDED.audio, source = EXCLUDED.source, updated_at = now()
      RETURNING updated_at`;
    const beep = { tipo: 'arquivo', v: new Date(row.updated_at).getTime() };
    await sql`UPDATE users SET radio_beep = ${beep}::jsonb WHERE id = ${uid}`;
    return { ok: true, beep, duration_ms: Math.round(wav.ms) };
  });

  r.get('/api/radio/beep/:userId', 'user', async (ctx) => {
    const [c] = await sql`SELECT mime, duration_ms, updated_at, encode(audio, 'base64') AS b64 FROM user_beeps WHERE user_id = ${v.uuid(ctx.params.userId, 'usuário')}`;
    if (!c) throw notFound('Bipe não encontrado');
    return { mime: c.mime, duration_ms: c.duration_ms, v: new Date(c.updated_at).getTime(), audio_b64: c.b64.replace(/\n/g, '') };
  });

  // Baixa um áudio de um link (o navegador não consegue por causa do CORS); o app corta e converte para WAV.
  r.get('/api/radio/beep-fetch', 'user', async (ctx) => {
    const s = await allSettings();
    rateLimit(`beepfetch:${ctx.user!.id}`, 10, 60_000);
    const url = v.str(ctx.query.get('url'), 'link', 10, 1000);
    const maxKb = Number(s.comunicacao?.bipe_link_max_kb ?? 2048);
    const { bytes, mime } = await safeFetchBytes(url, { maxBytes: maxKb * 1024, timeoutMs: 8000,
      accept: (ct) => ct.startsWith('audio/') || ['video/mp4', 'video/webm', 'video/ogg', 'application/octet-stream', 'binary/octet-stream', 'application/ogg'].includes(ct) });
    return { mime, audio_b64: Buffer.from(bytes).toString('base64') };
  });

  r.post('/api/radio/:ch/transmit', 'user', async (ctx) => {
    const s = await allSettings();
    if (s.comunicacao?.radio_ativo === false) throw forbidden('O rádio está desativado pela administração');
    const ch = v.int(Number(ctx.params.ch), 'canal', 1, 40);
    await assertCanSpeak(ctx.user!.id);
    rateLimit(`radio:${ctx.user!.id}`, Number(s.comunicacao?.transmissoes_por_minuto ?? 6), 60_000);
    const b = await ctx.body();
    const mime = v.str(b.mime, 'formato', 6, 80).toLowerCase();
    if (!/^audio\/[a-z0-9.+-]+(;\s*codecs=[a-z0-9.,"' -]+)?$/.test(mime)) throw badRequest('Formato de áudio não aceito');
    const maxMs = Number(s.comunicacao?.duracao_max_radio_s ?? 20) * 1000 + 1500;
    const dur = v.int(Math.round(Number(b.duration_ms)), 'duração', 200, Math.min(30_000, maxMs));
    const b64 = v.str(b.audio_b64, 'áudio', 100, 540_000);
    if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw badRequest('Áudio inválido');
    const bytes = Buffer.from(b64, 'base64');
    if (bytes.length > 400_000) throw badRequest('Transmissão grande demais');
    const [u] = await sql`SELECT name, radio_callsign, radio_beep FROM users WHERE id = ${ctx.user!.id}`;
    const beep = u.radio_beep ?? { tipo: 'preset', preset: 'classico' };
    const [t] = await sql`INSERT INTO radio_transmissions (channel, user_id, callsign, mime, duration_ms, audio, beep) VALUES (${ch}, ${ctx.user!.id}, ${u.radio_callsign}, ${mime}, ${dur}, ${bytes}, ${beep}::jsonb)
                          RETURNING id, created_at`;
    publish(`radio:${ch}`, { type: 'radio', channel: ch, id: t.id, user_id: ctx.user!.id, who: u.radio_callsign ?? u.name, name: u.name, mime, duration_ms: dur,
                             audio_b64: b64, created_at: t.created_at, beep });
    return { ok: true, id: t.id, listeners: radioListeners(ch) };
  });
}

export const BEEP_PRESETS = ['classico', 'duplo', 'subida', 'descida', 'grave', 'trinado', 'morse_k', 'chirp', 'sem'] as const;

/** Lê o cabeçalho de um WAV (PCM) e devolve a duração. */
export function wavInfo(b: Buffer): { ms: number; channels: number; rate: number } | null {
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null;
  let off = 12, byteRate = 0, channels = 0, rate = 0, dataLen = -1;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4), size = b.readUInt32LE(off + 4);
    if (id === 'fmt ' && off + 24 <= b.length) { channels = b.readUInt16LE(off + 10); rate = b.readUInt32LE(off + 12); byteRate = b.readUInt32LE(off + 16); }
    if (id === 'data') { dataLen = Math.min(size, b.length - off - 8); break; }
    off += 8 + size + (size % 2);
  }
  if (!byteRate || dataLen < 0) return null;
  return { ms: (dataLen / byteRate) * 1000, channels, rate };
}

export async function cleanupRadio() {
  const s = await allSettings();
  const h = Number(s.comunicacao?.retencao_radio_h ?? 24);
  await sql`DELETE FROM radio_transmissions WHERE created_at < now() - make_interval(hours => ${h})`;
}
