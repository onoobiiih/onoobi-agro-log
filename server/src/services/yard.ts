// Pátio: fila REAL de carregamento e descarga. Cada caminhão ocupa uma doca por 2–3 minutos (tempo real,
// configurável); quem chega depois espera quem está na frente. Ao fim do carregamento a nota e os
// demais documentos são emitidos para quem carregou; ao fim da descarga a entrega é confirmada e paga.
import { sql } from '../db';
import { conflict, forbidden, notFound } from '../errors';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { issueLoadingDocs, issueQueueOrder, issueUnloadingDocs, notifyDocs, pendingDriverSignatures } from './documents';
import { assertNotBlocked } from './fleet';

const num = (x: unknown) => Number(x ?? 0);
export type DockKind = 'carga' | 'descarga';

export function serviceSeconds(qtyKg: number, s: Record<string, any>): number {
  const min = num(s.patio?.tempo_min_s ?? 120), max = Math.max(min, num(s.patio?.tempo_max_s ?? 180));
  const ref = num(s.patio?.massa_referencia_kg ?? 50000) || 50000;
  return Math.round(min + (max - min) * Math.min(1, Math.max(0, qtyKg / ref)));
}

let afterDeliveryHook: ((loadId: string, res: any) => Promise<void>) | null = null;
export function setAfterDelivery(fn: (loadId: string, res: any) => Promise<void>) { afterDeliveryHook = fn; }

async function loadInfo(loadId: string) {
  const [l] = await sql`
    SELECT l.id, l.code, l.status::text AS status, l.driver_user_id, l.carrier_org_id, l.quantity::float8, p.density_kg_per_unit::float8 AS density,
           o.origin_facility_id, o.destination_facility_id, o.contractor_org_id, fo.org_id AS origin_org, fd.org_id AS dest_org,
           fo.name AS origin_name, fd.name AS dest_name, u.name AS driver, p.name AS product, p.unit, p.category::text AS category,
           o.trailer_type::text AS trailer_type, v.plate
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
      JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id JOIN users u ON u.id = l.driver_user_id
      JOIN vehicles v ON v.id = l.vehicle_id
     WHERE l.id = ${loadId}`;
  if (!l) throw notFound('Carga não encontrada');
  return l;
}

function yardEvent(userId: string, payload: Record<string, unknown>) { publish(`user:${userId}`, { type: 'yard', ...payload }); }

/** Coloca a carga na fila de carregamento (origem) ou descarga (destino). Idempotente. */
export async function enqueue(loadId: string, kind: DockKind, source = 'motorista') {
  const s = await allSettings();
  const l = await loadInfo(loadId);
  const facility = kind === 'carga' ? l.origin_facility_id : l.destination_facility_id;
  const [ex] = await sql`SELECT id FROM dock_queue WHERE load_id = ${loadId} AND kind = ${kind} AND status IN ('na_fila','em_servico')`;
  if (ex) return ex.id;
  if (l.driver_user_id) await assertNotBlocked(l.driver_user_id, kind === 'carga' ? 'entrar na fila de carregamento' : 'entrar na fila de descarga');
  if (kind === 'carga' && !['frete_reservado', 'aguardando_carregamento'].includes(l.status)) {
    throw conflict(`A carga ${l.code} não está aguardando carregamento (situação: ${l.status.replace(/_/g, ' ')})`, 'TRANSICAO_INVALIDA');
  }
  if (kind === 'descarga' && !['em_transito', 'em_descanso', 'em_fiscalizacao', 'aguardando_descarregamento'].includes(l.status)) {
    throw conflict(`A carga ${l.code} não está em viagem para descarregar`, 'TRANSICAO_INVALIDA');
  }
  const service = serviceSeconds(l.quantity * l.density, s);
  const id = await sql.begin(async (tx) => {
    if (kind === 'carga' && l.status === 'frete_reservado') {
      await tx`SELECT freight_transition(${loadId}, 'aguardando_carregamento', ${source}, ${l.driver_user_id}, ${{ fila: true }}::jsonb)`;
    }
    if (kind === 'descarga' && l.status !== 'aguardando_descarregamento') {
      if (l.status === 'em_fiscalizacao') await tx`SELECT freight_transition(${loadId}, 'em_transito', ${source}, NULL, '{}'::jsonb)`;
      await tx`SELECT freight_transition(${loadId}, 'aguardando_descarregamento', ${source}, NULL, ${{ fila: true }}::jsonb)`;
    }
    const [q] = await tx`INSERT INTO dock_queue (facility_id, load_id, kind, service_s) VALUES (${facility}, ${loadId}, ${kind}, ${service}) RETURNING id`;
    return q.id;
  });
  const pos = await queuePosition(id);
  if (kind === 'carga') {
    const [f] = await sql`SELECT docks_out FROM facilities WHERE id = ${facility}`;
    await issueQueueOrder(sql, loadId, { position: pos.position, dock: Math.min(pos.position, num(f?.docks_out ?? 1)), service_min: service / 60 }).catch((e) => console.error('[pátio] ordem', e));
  }
  yardEvent(l.driver_user_id, { event: 'fila', kind, load_id: loadId, position: pos.position, ahead: pos.ahead });
  await processYard();
  return id;
}

export async function queuePosition(queueId: number | string) {
  const [q] = await sql`SELECT facility_id, kind, enqueued_at, status FROM dock_queue WHERE id = ${queueId}`;
  if (!q) return { position: 0, ahead: 0 };
  const [r] = await sql`SELECT COUNT(*)::int AS ahead FROM dock_queue WHERE facility_id = ${q.facility_id} AND kind = ${q.kind}
                          AND status IN ('na_fila','em_servico') AND (status = 'em_servico' OR enqueued_at < ${q.enqueued_at}) AND id <> ${queueId}`;
  return { position: q.status === 'em_servico' ? 0 : r.ahead + 1, ahead: r.ahead };
}

let running = false;
/** Inicia e conclui serviços nas docas. Chamado pelo ciclo rápido do worker (2 s) e após cada entrada na fila. */
export async function processYard() {
  if (running) return;
  running = true;
  try {
    const due = await sql`SELECT id, load_id, kind, facility_id, dock_no, service_s FROM dock_queue WHERE status = 'em_servico' AND ends_at <= now() ORDER BY ends_at`;
    for (const q of due) await finishService(q).catch((e) => console.error('[pátio] concluir', e));
    const groups = await sql`SELECT DISTINCT q.facility_id, q.kind, f.docks_in, f.docks_out FROM dock_queue q JOIN facilities f ON f.id = q.facility_id WHERE q.status = 'na_fila'`;
    for (const g of groups) {
      const docks = g.kind === 'carga' ? num(g.docks_out) : num(g.docks_in);
      const busy = await sql`SELECT dock_no FROM dock_queue WHERE facility_id = ${g.facility_id} AND kind = ${g.kind} AND status = 'em_servico'`;
      const used = new Set(busy.map((b: any) => num(b.dock_no)));
      let free = docks - busy.length;
      if (free <= 0) continue;
      const waiting = await sql`SELECT id, load_id, kind, facility_id, service_s FROM dock_queue WHERE facility_id = ${g.facility_id} AND kind = ${g.kind}
                                  AND status = 'na_fila' AND (not_before IS NULL OR not_before <= now()) ORDER BY enqueued_at LIMIT ${free}`;
      for (const q of waiting) {
        let dock = 1;
        while (used.has(dock)) dock++;
        if (await startService(q, dock)) { used.add(dock); free--; }
      }
      await announceMoves(g.facility_id, g.kind);
    }
  } finally { running = false; }
}

async function startService(q: any, dock: number): Promise<boolean> {
  const l = await loadInfo(q.load_id);
  try {
    await sql.begin(async (tx) => {
      const target = q.kind === 'carga' ? 'em_carregamento' : 'em_descarregamento';
      await tx`SELECT freight_transition(${q.load_id}, ${target}::load_status, 'patio', NULL, ${{ doca: dock }}::jsonb)`;
      await tx`UPDATE dock_queue SET status = 'em_servico', started_at = now(), ends_at = now() + make_interval(secs => service_s), dock_no = ${dock}, note = NULL
                WHERE id = ${q.id}`;
    });
  } catch (e: any) {
    const msg = String(e?.message ?? e).replace(/^[A-Z_]+: /, '');
    await sql`UPDATE dock_queue SET not_before = now() + interval '60 seconds', note = ${msg} WHERE id = ${q.id}`;
    yardEvent(l.driver_user_id, { event: 'espera', kind: q.kind, load_id: q.load_id, note: msg });
    return false;
  }
  const [row] = await sql`SELECT ends_at FROM dock_queue WHERE id = ${q.id}`;
  yardEvent(l.driver_user_id, { event: 'inicio', kind: q.kind, load_id: q.load_id, dock, ends_at: row.ends_at, service_s: q.service_s });
  publish(`org:${q.kind === 'carga' ? l.origin_org : l.dest_org}`, { type: 'yard', event: 'inicio', facility_id: q.facility_id, load_id: q.load_id });
  return true;
}

async function announceMoves(facilityId: string, kind: DockKind) {
  const rows = await sql`SELECT q.id, l.driver_user_id, q.load_id FROM dock_queue q JOIN freight_loads l ON l.id = q.load_id
                          WHERE q.facility_id = ${facilityId} AND q.kind = ${kind} AND q.status = 'na_fila' ORDER BY q.enqueued_at`;
  rows.forEach((r: any, i: number) => yardEvent(r.driver_user_id, { event: 'posicao', kind, load_id: r.load_id, position: i + 1 }));
}

async function finishService(q: any) {
  const l = await loadInfo(q.load_id);
  if (q.kind === 'carga') {
    const [tel] = await sql`SELECT trip FROM telemetry_state WHERE user_id = ${l.driver_user_id} AND (trip->>'load_id') = ${q.load_id}`;
    const job = tel?.trip?.match ? (await sql`SELECT data->'job' AS job FROM telemetry_state WHERE user_id = ${l.driver_user_id}`)[0]?.job : null;
    await sql.begin(async (tx) => {
      await tx`SELECT freight_transition(${q.load_id}, 'carregado', 'patio', NULL,
                ${job ? { cargo_mass_kg: job.cargo_mass_kg, telemetry_job: job } : { doca: q.dock_no }}::jsonb)`;
      await tx`UPDATE dock_queue SET status = 'concluido', finished_at = now() WHERE id = ${q.id}`;
    });
    const pos = { position: 1, dock: num(q.dock_no), service_min: num(q.service_s) / 60 };
    await issueLoadingDocs(sql, q.load_id, pos).catch((e) => console.error('[pátio] documentos', e));
    const pend = await pendingDriverSignatures(sql, q.load_id);
    notifyDocs(l.driver_user_id, q.load_id, pend.length);
    yardEvent(l.driver_user_id, { event: 'concluido', kind: 'carga', load_id: q.load_id, pending_signatures: pend.length });
    await notify({ userId: l.driver_user_id, kind: 'carregado', severity: 'sucesso', title: `Carga ${l.code} carregada`,
      body: 'Sua nota fiscal virtual está pronta. Assine os documentos e inicie a viagem no GPS.', link: '/motorista' });
    publish(`org:${l.origin_org}`, { type: 'yard', event: 'concluido', facility_id: q.facility_id, load_id: q.load_id });
    return;
  }
  // descarga → confirma a entrega (telemetria, viagem virtual ou declarada) e paga
  const res = await deliverAfterUnloading(q.load_id);
  if (!res?.ok) {
    const s = await allSettings();
    await sql.begin(async (tx) => {
      await tx`SELECT freight_transition(${q.load_id}, 'aguardando_descarregamento', 'patio', NULL, ${{ motivo: res?.motivo ?? 'destino indisponível' }}::jsonb)`;
      await tx`UPDATE dock_queue SET status = 'na_fila', started_at = NULL, ends_at = NULL, dock_no = NULL,
                  not_before = now() + make_interval(secs => ${num(s.patio?.reentrada_descarga_s ?? 60)}), note = ${String(res?.motivo ?? '').replace(/^[A-Z_]+: /, '')}
                WHERE id = ${q.id}`;
    });
    yardEvent(l.driver_user_id, { event: 'espera', kind: 'descarga', load_id: q.load_id, note: String(res?.motivo ?? '').replace(/^[A-Z_]+: /, '') });
    if (afterDeliveryHook) await afterDeliveryHook(q.load_id, res);
    return;
  }
  await sql`UPDATE dock_queue SET status = 'concluido', finished_at = now() WHERE id = ${q.id}`;
  await sql`UPDATE trips SET finished_at = COALESCE(finished_at, now()) WHERE load_id = ${q.load_id}`;
  const [v] = await sql`SELECT verification_status FROM freight_loads WHERE id = ${q.load_id}`;
  const label: Record<string, string> = { verificada: 'Verificada pela telemetria do jogo', com_alertas: 'Telemetria com alertas', simulada: 'Viagem simulada pelo GPS do app',
    declarada: 'Declarada pelo motorista', pendente: 'Pendente' };
  await issueUnloadingDocs(sql, q.load_id, label[v?.verification_status] ?? v?.verification_status ?? '—').catch((e) => console.error('[pátio] documentos descarga', e));
  yardEvent(l.driver_user_id, { event: 'concluido', kind: 'descarga', load_id: q.load_id, liquido_cents: res.liquido_cents ?? null });
  publish(`org:${l.dest_org}`, { type: 'yard', event: 'concluido', facility_id: q.facility_id, load_id: q.load_id });
  if (afterDeliveryHook) await afterDeliveryHook(q.load_id, res);
}

async function deliverAfterUnloading(loadId: string): Promise<any> {
  const [l] = await sql`SELECT l.pending_delivery, l.driver_user_id, l.vehicle_id, v.fuel_km_per_l::float8 AS kmpl
                          FROM freight_loads l JOIN vehicles v ON v.id = l.vehicle_id WHERE l.id = ${loadId}`;
  const [trip] = await sql`SELECT mode, state, route->>'km' AS km FROM trips WHERE load_id = ${loadId}`;
  let r: any;
  if (l.pending_delivery) {
    const pd = l.pending_delivery;
    [r] = await sql`SELECT freight_deliver(${loadId}, ${num(pd.damage_pct)}::numeric, ${pd.verification}::jsonb, ${pd.status}, 'telemetria', ${l.driver_user_id},
                                           ${pd.distance_km ?? null}::numeric, ${pd.fuel_l ?? null}::numeric) AS r`;
  } else if (trip?.mode === 'virtual') {
    const km = num(trip.state?.d_since) || num(trip.km);
    [r] = await sql`SELECT freight_deliver(${loadId}, 0, ${{ origem: 'viagem_virtual', rota_km: Math.round(num(trip.km)), percorrido_km: Math.round(km),
                                           aviso: 'Viagem simulada pelo GPS do app (sem telemetria do jogo).' }}::jsonb, 'simulada', 'gps_app', ${l.driver_user_id},
                                           ${Math.round(km)}::numeric, ${Math.round(km / (num(l.kmpl) || 2.3))}::numeric) AS r`;
  } else {
    [r] = await sql`SELECT freight_deliver(${loadId}, 0, ${{ origem: 'declarado pelo motorista', aviso: 'Entrega sem confirmação da telemetria' }}::jsonb,
                                           'declarada', 'motorista', ${l.driver_user_id}) AS r`;
  }
  if (r.r?.ok) await sql`UPDATE freight_loads SET pending_delivery = NULL WHERE id = ${loadId}`;
  return r.r;
}

/** Estado do pátio para a carga do motorista (fila, docas, documentos). */
export async function yardStatus(loadId: string, userId: string, isAdmin = false) {
  const l = await loadInfo(loadId);
  if (!isAdmin && l.driver_user_id !== userId) {
    const [m] = await sql`SELECT 1 FROM memberships WHERE user_id = ${userId} AND org_id IN ${sql([l.origin_org, l.dest_org, l.carrier_org_id ?? l.origin_org, l.contractor_org_id])}`;
    if (!m) throw forbidden();
  }
  const [mine] = await sql`SELECT id, kind, status, facility_id, enqueued_at, started_at, ends_at, service_s, dock_no, note, not_before
                             FROM dock_queue WHERE load_id = ${loadId} ORDER BY id DESC LIMIT 1`;
  const stage: 'origem' | 'destino' = mine?.kind === 'descarga' || ['em_transito', 'em_descanso', 'aguardando_descarregamento', 'em_descarregamento', 'entregue'].includes(l.status) ? 'destino' : 'origem';
  const facilityId = stage === 'origem' ? l.origin_facility_id : l.destination_facility_id;
  const kind = stage === 'origem' ? 'carga' : 'descarga';
  const [fac] = await sql`SELECT id, name, type::text AS type, docks_in, docks_out FROM facilities WHERE id = ${facilityId}`;
  const queue = await sql`
    SELECT q.id, q.status, q.enqueued_at, q.started_at, q.ends_at, q.service_s, q.dock_no, l.code, l.id AS load_id, u.name AS driver, v.plate,
           (l.driver_user_id = ${userId}) AS is_me
      FROM dock_queue q JOIN freight_loads l ON l.id = q.load_id JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
     WHERE q.facility_id = ${facilityId} AND q.kind = ${kind} AND (q.status IN ('na_fila','em_servico') OR (q.load_id = ${loadId} AND q.status = 'concluido'))
     ORDER BY (q.status = 'em_servico') DESC, q.enqueued_at LIMIT 30`;
  const docs = await sql`SELECT id, kind, number, title, signatures, body FROM documents WHERE load_id = ${loadId} ORDER BY created_at`;
  const pend = docs.filter((d: any) => (d.body?.sections ?? []).some((s: any) => (s.sigs ?? []).some((g: any) => g.key === 'motorista')) && !d.signatures?.motorista);
  const s = await allSettings();
  return {
    load: { id: l.id, code: l.code, status: l.status, origin: l.origin_name, destination: l.dest_name, driver: l.driver, product: l.product, unit: l.unit,
            category: l.category, trailer_type: l.trailer_type, plate: l.plate, qty_kg: l.quantity * l.density },
    stage, kind, facility: fac, my: mine && mine.kind === kind ? mine : null, now: Date.now(),
    queue: queue.map((q: any) => ({ ...q, enqueued_at: q.enqueued_at, is_me: !!q.is_me })),
    docs: docs.map((d: any) => ({ id: d.id, kind: d.kind, number: d.number, title: d.title, signed: !!d.signatures?.motorista })),
    pending_signatures: pend.length, require_signature: s.patio?.exigir_assinatura_para_sair !== false, patio_ativo: s.patio?.ativo !== false,
  };
}
