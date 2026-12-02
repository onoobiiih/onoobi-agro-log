// Pátio (filas), GPS do app, copiloto e documentos virtuais.
import { sigSlots } from '../../../shared/documents';
import { caps } from '../auth';
import { sql } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { Router, v } from '../http';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { ask, copilotContext } from '../services/assistant';
import { docSummary, ensureBaseDocuments, pendingDriverSignatures, signDocument } from '../services/documents';
import { activeTripFor, getTrip, startTrip, tripAction, type TripAction } from '../services/trips';
import { assertCanDepart } from '../services/fleet';
import { enqueue, yardStatus } from '../services/yard';

const ensured = new Map<string, number>();
async function ensureDocsThrottled(userId: string) {
  const last = ensured.get(userId) ?? 0;
  if (Date.now() - last < 120_000) return;
  ensured.set(userId, Date.now());
  await ensureBaseDocuments(sql, userId).catch((e) => console.error('[documentos] cadastro', e));
}

export function registerPatio(r: Router) {
  // ------------------------------------------------------------------ pátio
  r.get('/api/loads/:id/yard', 'user', async (ctx) => yardStatus(v.uuid(ctx.params.id, 'carga'), ctx.user!.id, ctx.user!.is_admin));

  r.post('/api/loads/:id/yard/enter', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const s = await allSettings();
    if (s.patio?.ativo === false) throw conflict('O pátio está desativado pela administração', 'PATIO_DESATIVADO');
    const [l] = await sql`SELECT driver_user_id FROM freight_loads WHERE id = ${id}`;
    if (!l) throw notFound();
    if (l.driver_user_id !== ctx.user!.id && !ctx.user!.is_admin) throw forbidden('Somente o motorista da carga');
    await enqueue(id, 'carga', 'motorista');
    return yardStatus(id, ctx.user!.id, ctx.user!.is_admin);
  });

  r.get('/api/facilities/:id/yard', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'instalação');
    const [f] = await sql`SELECT id, name, org_id, docks_in, docks_out FROM facilities WHERE id = ${id}`;
    if (!f) throw notFound();
    if (!ctx.user!.is_admin) {
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${ctx.user!.id} AND org_id = ${f.org_id}`;
      if (!m) throw forbidden();
    }
    const rows = await sql`
      SELECT q.id, q.kind, q.status, q.enqueued_at, q.started_at, q.ends_at, q.service_s, q.dock_no, q.note, l.code, l.id AS load_id, u.name AS driver, v.plate
        FROM dock_queue q JOIN freight_loads l ON l.id = q.load_id JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
       WHERE q.facility_id = ${id} AND (q.status IN ('na_fila','em_servico') OR q.finished_at > now() - interval '2 hours')
       ORDER BY q.kind, (q.status = 'em_servico') DESC, (q.status = 'na_fila') DESC, q.enqueued_at LIMIT 100`;
    return { facility: f, queue: rows, now: Date.now() };
  });

  r.put('/api/facilities/:id/docks', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'instalação');
    const b = await ctx.body();
    const [f] = await sql`SELECT org_id FROM facilities WHERE id = ${id}`;
    if (!f) throw notFound();
    if (!ctx.user!.is_admin) {
      const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${ctx.user!.id} AND org_id = ${f.org_id} AND role IN ('proprietario','gestor')`;
      if (!m) throw forbidden();
    }
    await sql`UPDATE facilities SET docks_in = ${v.int(b.docks_in, 'docas de recebimento', 1, 20)}, docks_out = ${v.int(b.docks_out, 'docas de expedição', 1, 20)} WHERE id = ${id}`;
    return { ok: true };
  });

  // Assinar todos os documentos da carga que pedem a assinatura do motorista
  r.post('/api/loads/:id/sign', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const pend = await pendingDriverSignatures(sql, id);
    let signed = 0;
    for (const d of pend) { await signDocument(sql, d.id, ctx.user!.id, 'motorista'); signed++; }
    publish(`user:${ctx.user!.id}`, { type: 'documents', load_id: id, count: 0 });
    return { ok: true, signed };
  });

  // Saída do pátio: carregado → em trânsito, abre o GPS
  r.post('/api/loads/:id/depart', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'carga');
    const s = await allSettings();
    const [l] = await sql`SELECT driver_user_id, status::text AS status, pending_delivery FROM freight_loads WHERE id = ${id}`;
    if (!l) throw notFound();
    if (l.driver_user_id !== ctx.user!.id) throw forbidden('Somente o motorista da carga');
    if (l.status !== 'carregado') throw conflict('O caminhão ainda não está carregado', 'TRANSICAO_INVALIDA');
    await assertCanDepart(ctx.user!.id, id);
    if (s.patio?.exigir_assinatura_para_sair !== false && (await pendingDriverSignatures(sql, id)).length) {
      throw conflict('Assine a nota e os documentos da carga antes de sair', 'ASSINATURA_PENDENTE');
    }
    await sql`SELECT freight_transition(${id}, 'em_transito', 'motorista', ${ctx.user!.id}, ${{ saida_patio: true }}::jsonb)`;
    const trip = await startTrip(id, ctx.user!.id);
    if (l.pending_delivery) await enqueue(id, 'descarga', 'telemetria');   // já entregue no jogo
    publish(`user:${ctx.user!.id}`, { type: 'load_updated', id });
    return trip;
  });

  // ------------------------------------------------------------------ GPS
  r.get('/api/trips/active', 'user', async (ctx) => (await activeTripFor(ctx.user!.id)) ?? { none: true });
  r.get('/api/trips/:id', 'user', async (ctx) => getTrip(v.uuid(ctx.params.id, 'carga'), ctx.user!.id, ctx.user!.is_admin));
  r.post('/api/trips/:id/:action', 'user', async (ctx) => {
    const action = v.oneOf(ctx.params.action, 'ação', ['desviar', 'cancelar_desvio', 'abastecer', 'reparar', 'descansar', 'pausar', 'seguir', 'socorro'] as const);
    return tripAction(v.uuid(ctx.params.id, 'carga'), ctx.user!.id, action as TripAction, await ctx.body());
  });

  // ------------------------------------------------------------------ copiloto
  r.get('/api/assistant/context', 'user', async (ctx) => copilotContext(ctx.user!.id));
  r.post('/api/assistant/ask', 'user', async (ctx) => {
    const b = await ctx.body();
    const q = v.str(b.question, 'pergunta', 1, 500);
    return ask(ctx.user!.id, q);
  });

  // ------------------------------------------------------------------ documentos
  r.get('/api/documents', 'user', async (ctx) => {
    const uid = ctx.user!.id;
    await ensureDocsThrottled(uid);
    const orgId = ctx.query.get('org_id');
    const kind = ctx.query.get('kind');
    const loadId = ctx.query.get('load_id');
    const limit = Math.min(300, Number(ctx.query.get('limit') ?? 200) || 200);
    let where;
    if (loadId) {
      v.uuid(loadId, 'carga');
      const [l] = await sql`SELECT l.driver_user_id, l.carrier_org_id, o.contractor_org_id, fo.org_id AS oo, fd.org_id AS od FROM freight_loads l
                              JOIN freight_orders o ON o.id = l.order_id JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
                             WHERE l.id = ${loadId}`;
      if (!l) throw notFound();
      if (!ctx.user!.is_admin && l.driver_user_id !== uid) {
        const orgs = [l.carrier_org_id, l.contractor_org_id, l.oo, l.od].filter(Boolean);
        const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${uid} AND org_id IN ${sql(orgs)}`;
        if (!m) throw forbidden();
      }
      where = sql`TRUE`;
    } else if (orgId) {
      v.uuid(orgId, 'organização');
      if (!ctx.user!.is_admin) {
        const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${uid} AND org_id = ${orgId}`;
        if (!m) throw forbidden();
      }
      where = sql`(${orgId}::uuid = ANY (d.viewer_orgs) OR d.owner_org_id = ${orgId})`;
    } else {
      where = sql`(${uid}::uuid = ANY (d.viewer_users) OR d.owner_user_id = ${uid})`;
    }
    const rows = await sql`
      SELECT d.id, d.kind, d.number, d.title, d.vkey, d.issued_sim, d.status, d.load_id, d.owner_user_id, d.body, d.signatures, l.code AS load_code
        FROM documents d LEFT JOIN freight_loads l ON l.id = d.load_id
       WHERE ${where} ${kind ? sql`AND d.kind = ${kind}` : sql``} ${loadId ? sql`AND d.load_id = ${v.uuid(loadId, 'carga')}` : sql``}
       ORDER BY d.created_at DESC LIMIT ${limit}`;
    const drv = rows.length ? await sql`SELECT id FROM freight_loads WHERE driver_user_id = ${uid} AND id IN ${sql(rows.map((r: any) => r.load_id ?? '00000000-0000-0000-0000-000000000000'))}` : [];
    const mine = new Set(drv.map((x: any) => x.id));
    return rows.map((d: any) => ({ ...docSummary(d), load_code: d.load_code,
      needs_my_signature: (mine.has(d.load_id) && sigSlots(d.body).some((s) => s.key === 'motorista') && !d.signatures?.motorista)
        || (d.owner_user_id === uid && sigSlots(d.body).some((s) => s.key === 'titular') && !d.signatures?.titular) }));
  });

  r.get('/api/documents/verify/:key', 'user', async (ctx) => {
    const key = String(ctx.params.key ?? '').replace(/\s+/g, '').slice(0, 80);
    const [d] = await sql`SELECT id, kind, number, title, issued_sim, status, content_hash, signatures, body->>'issuer' AS issuer FROM documents WHERE vkey = ${key}`;
    if (!d) return { encontrado: false, aviso: 'Nenhum documento virtual do ONOOBI com este código.' };
    return { encontrado: true, id: d.id, kind: d.kind, number: d.number, title: d.title, issuer: d.issuer, issued_sim: d.issued_sim, status: d.status,
             content_hash: d.content_hash, assinaturas: Object.entries(d.signatures ?? {}).map(([k, s]: any) => ({ campo: k, nome: s.name, em: s.at, tipo: s.mode })),
             aviso: 'Documento virtual do jogo, sem valor fiscal ou jurídico.' };
  });

  r.get('/api/documents/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'documento');
    const [d] = await sql`SELECT d.*, l.code AS load_code, l.driver_user_id FROM documents d LEFT JOIN freight_loads l ON l.id = d.load_id WHERE d.id = ${id}`;
    if (!d) throw notFound('Documento não encontrado');
    const uid = ctx.user!.id;
    if (!caps(ctx.user).includes('documentos') && !(d.viewer_users ?? []).includes(uid) && d.owner_user_id !== uid && d.driver_user_id !== uid) {
      const orgs = [...(d.viewer_orgs ?? []), d.owner_org_id].filter(Boolean);
      const [m] = orgs.length ? await sql`SELECT 1 FROM memberships WHERE user_id = ${uid} AND org_id IN ${sql(orgs)}` : [];
      if (!m) throw forbidden();
    }
    const slots = sigSlots(d.body);
    const canSign = slots.filter((s) => !s.auto && !d.signatures?.[s.key] && ((s.key === 'motorista' && d.driver_user_id === uid) || (s.key === 'titular' && d.owner_user_id === uid)))
                         .map((s) => s.key);
    return { id: d.id, kind: d.kind, number: d.number, vkey: d.vkey, title: d.title, status: d.status, issued_sim: d.issued_sim, load_id: d.load_id,
             load_code: d.load_code, body: d.body, signatures: d.signatures, content_hash: d.content_hash, can_sign: canSign };
  });

  r.post('/api/documents/:id/sign', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'documento');
    const b = await ctx.body();
    const slot = v.oneOf(b.slot ?? 'motorista', 'campo', ['motorista', 'titular'] as const);
    const sig = await signDocument(sql, id, ctx.user!.id, slot);
    return { ok: true, signature: sig };
  });

  r.get('/api/me/signature', 'user', async (ctx) => {
    const [u] = await sql`SELECT name, signature FROM users WHERE id = ${ctx.user!.id}`;
    return { name: u.name, signature: u.signature ?? { mode: 'cursiva' } };
  });
  r.put('/api/me/signature', 'user', async (ctx) => {
    const b = await ctx.body();
    const mode = v.oneOf(b.mode, 'tipo', ['cursiva', 'desenho'] as const);
    let path: string | null = null;
    if (mode === 'desenho') {
      path = v.str(b.path, 'desenho', 10, 20000);
      if (!/^[MLQCZmlqcz0-9.,\s-]+$/.test(path)) throw badRequest('Desenho de assinatura inválido');
    }
    await sql`UPDATE users SET signature = ${{ mode, path, updated_at: new Date().toISOString() }}::jsonb WHERE id = ${ctx.user!.id}`;
    return { ok: true };
  });
}
