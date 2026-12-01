// Emissão, assinatura e consulta de documentos VIRTUAIS (sem valor fiscal).
import { createHash } from 'node:crypto';
import {
  buildApolice, buildCiot, buildCnh, buildComprovanteEntrega, buildCronotacografo, buildCrlv, buildCte, buildLaudo, buildMdfe, buildNfe,
  buildOrdemCarregamento, buildOrgDoc, buildPropertyDoc, buildReceituario, buildReciboFrete, buildRntrc, buildRomaneio, buildTicket,
  buildToxicologico, buildValePedagio, DocBody, DocKind, fakeCnh, fakeIE, fakeReg, fakeRntrc, LoadDocCtx, Party, Signature, sigSlots,
} from '../../../shared/documents';
import { buildRoute } from '../../../shared/roads';
import { canonical } from '../../../shared/sha256';
import { sql, type Db } from '../db';
import { forbidden, notFound } from '../errors';
import { publish } from '../realtime';
import { allSettings } from '../settings';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const num = (x: unknown) => Number(x ?? 0);

export interface IssueOpts {
  body: DocBody; issuerOrg?: string | null; ownerUser?: string | null; ownerOrg?: string | null;
  viewerUsers?: (string | null | undefined)[]; viewerOrgs?: (string | null | undefined)[];
  refType?: string; refId?: string | null; loadId?: string | null; dedupe: string; autoSign?: string[]; simAt?: string;
}

/** Emite um documento (idempotente pela chave `dedupe`). Assina automaticamente as vagas "carimbo" pedidas. */
export async function issueDocument(db: Db, o: IssueOpts): Promise<{ id: string; created: boolean }> {
  const [ex] = await db`SELECT id FROM documents WHERE dedupe_key = ${o.dedupe}`;
  if (ex) return { id: ex.id, created: false };
  const contentHash = sha(canonical(o.body));
  const vkey = o.body.key ? o.body.key.replace(/\s+/g, '') : `ONB-${o.body.kind.toUpperCase()}-${sha(o.dedupe).slice(0, 14).toUpperCase()}`;
  const at = o.simAt ?? new Date().toISOString();
  const sigs: Record<string, Signature> = {};
  for (const slot of sigSlots(o.body)) {
    if (slot.auto && (o.autoSign ?? []).includes(slot.key)) {
      sigs[slot.key] = { at, name: slot.name, mode: 'carimbo', hash: sha(`${contentHash}|${slot.key}|${slot.name}|${at}`), user_id: null };
    }
  }
  const clean = (a?: (string | null | undefined)[]) => [...new Set((a ?? []).filter(Boolean) as string[])];
  const [row] = await db`
    INSERT INTO documents (kind, number, series, vkey, title, issuer_org_id, owner_user_id, owner_org_id, viewer_users, viewer_orgs,
                           ref_type, ref_id, load_id, body, content_hash, signatures, dedupe_key, issued_sim)
    VALUES (${o.body.kind}, ${o.body.number ?? null}, ${o.body.series ?? null}, ${vkey}, ${o.body.title}, ${o.issuerOrg ?? null},
            ${o.ownerUser ?? null}, ${o.ownerOrg ?? null}, ${clean(o.viewerUsers)}::uuid[], ${clean(o.viewerOrgs)}::uuid[],
            ${o.refType ?? null}, ${o.refId ?? null}, ${o.loadId ?? null}, ${o.body}::jsonb, ${contentHash}, ${sigs}::jsonb, ${o.dedupe},
            COALESCE(${o.simAt ?? null}::timestamptz, sim_now()))
    ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`;
  if (!row) { const [again] = await db`SELECT id FROM documents WHERE dedupe_key = ${o.dedupe}`; return { id: again.id, created: false }; }
  // Administração e gerência acompanham os documentos de todos (lista atualiza sozinha)
  staffDocsPing();
  return { id: row.id, created: true };
}

/** Assinatura de uma pessoa (cursiva com o nome cadastrado, ou o desenho salvo por ela). */
export async function signDocument(db: Db, docId: string, userId: string, slotKey: string, simAt?: string) {
  const [d] = await db`SELECT id, body, content_hash, signatures, owner_user_id, load_id, viewer_users FROM documents WHERE id = ${docId} FOR UPDATE`;
  if (!d) throw notFound('Documento não encontrado');
  const slot = sigSlots(d.body as DocBody).find((s) => s.key === slotKey);
  if (!slot || slot.auto) throw forbidden('Este campo de assinatura não é seu');
  if (slotKey === 'motorista') {
    const [l] = d.load_id ? await db`SELECT driver_user_id FROM freight_loads WHERE id = ${d.load_id}` : [null];
    if (!l || l.driver_user_id !== userId) throw forbidden('Somente o motorista da carga assina este campo');
  } else if (slotKey === 'titular') {
    if (d.owner_user_id !== userId) throw forbidden('Somente o titular assina este documento');
  } else throw forbidden('Este campo de assinatura não é seu');
  if (d.signatures?.[slotKey]) return d.signatures[slotKey] as Signature;
  const [u] = await db`SELECT name, signature FROM users WHERE id = ${userId}`;
  const at = simAt ?? (await db`SELECT sim_now() AS t`)[0].t.toISOString();
  const sig: Signature = { at, name: u.name, mode: u.signature?.mode === 'desenho' && u.signature?.path ? 'desenho' : 'cursiva',
    path: u.signature?.mode === 'desenho' ? u.signature.path : null, hash: sha(`${d.content_hash}|${slotKey}|${userId}|${at}`), user_id: userId };
  await db`UPDATE documents SET signatures = signatures || ${{ [slotKey]: sig }}::jsonb WHERE id = ${docId}`;
  return sig;
}

export async function stampDocument(db: Db, docId: string, slotKey: string, name: string, at: string) {
  const [d] = await db`SELECT content_hash, signatures FROM documents WHERE id = ${docId}`;
  if (!d || d.signatures?.[slotKey]) return;
  const sig: Signature = { at, name, mode: 'carimbo', hash: sha(`${d.content_hash}|${slotKey}|${name}|${at}`), user_id: null };
  await db`UPDATE documents SET signatures = signatures || ${{ [slotKey]: sig }}::jsonb WHERE id = ${docId}`;
}

/** Documentos da carga que ainda esperam a assinatura do motorista. */
export async function pendingDriverSignatures(db: Db, loadId: string) {
  const docs = await db`SELECT id, kind, title, body, signatures FROM documents WHERE load_id = ${loadId} AND status = 'valido'`;
  return docs.filter((d: any) => sigSlots(d.body).some((s) => s.key === 'motorista') && !d.signatures?.motorista);
}

// ---------------------------------------------------------------------------
// Contexto da carga para os documentos
// ---------------------------------------------------------------------------
const party = (org: { id: string; name: string }, addr: string, city: string, uf: string): Party =>
  ({ name: org.name, reg: fakeReg(org.id, 'PJ'), ie: fakeIE(org.id), addr, city, uf });

export async function loadDocCtx(db: Db, loadId: string) {
  const [r] = await db`
    SELECT l.id, l.code, l.quantity::float8, l.driver_user_id, l.carrier_org_id, l.vehicle_id, l.loaded_sim, l.delivered_sim, l.damage_pct::float8,
           l.net_payment_cents::float8, l.penalty_cents::float8, l.commission_cents::float8, l.verification_status, l.distance_driven_km::float8,
           o.code AS order_code, o.distance_km::float8, o.deadline_sim, o.price_per_t_cents::float8, o.contractor_org_id, o.pricing,
           p.code AS p_code, p.name AS p_name, p.unit, p.ncm, p.category::text AS category, p.density_kg_per_unit::float8 AS density,
           p.current_price::float8 AS unit_price, p.moisture_std_pct::float8 AS moist, p.impurity_std_pct::float8 AS impur,
           fo.id AS fo_id, fo.name AS fo_name, fo.type::text AS fo_type, fo.org_id AS fo_org, co.name AS co_name, co.uf AS co_uf,
           fd.id AS fd_id, fd.name AS fd_name, fd.type::text AS fd_type, fd.org_id AS fd_org, cd.name AS cd_name, cd.uf AS cd_uf,
           oo.name AS oo_name, oo.type::text AS oo_type, od.name AS od_name, od.type::text AS od_type,
           oc.name AS oc_name, oc.type::text AS oc_type, cc.name AS oc_city, cc.uf AS oc_uf,
           u.name AS driver, v.plate, v.brand, v.model, v.config_code, v.tare_kg::float8, v.max_gross_kg::float8, vc.axles, vc.name AS config_name,
           car.name AS carrier_name, ccar.name AS carrier_city, ccar.uf AS carrier_uf,
           t.code AS trade_code, t.kind AS trade_kind
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
      JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id JOIN organizations oo ON oo.id = fo.org_id
      JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id JOIN organizations od ON od.id = fd.org_id
      JOIN organizations oc ON oc.id = o.contractor_org_id LEFT JOIN cities cc ON cc.id = oc.city_id
      JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id JOIN vehicle_configs vc ON vc.code = v.config_code
      LEFT JOIN organizations car ON car.id = l.carrier_org_id LEFT JOIN cities ccar ON ccar.id = car.city_id
      LEFT JOIN trade_orders t ON t.id = o.trade_id
     WHERE l.id = ${loadId}`;
  if (!r) throw notFound('Carga não encontrada');
  const [clock] = await db`SELECT sim_now() AS t`;
  const simAt: string = (r.loaded_sim ?? clock.t).toISOString();
  const inter = r.co_uf !== r.cd_uf, pre = inter ? '6' : '5';
  const sameOrg = r.fo_org === r.fd_org;
  let cfop = '949', natureza = 'Outra saída de mercadoria (simulação)';
  const producer = r.oo_type === 'fazenda';
  if (r.trade_kind === 'transferencia' || (!r.trade_kind && sameOrg)) {
    cfop = producer ? '151' : '152'; natureza = producer ? 'Transferência de produção do estabelecimento' : 'Transferência de mercadoria adquirida de terceiros';
  } else if (r.trade_kind) {
    cfop = producer ? '101' : '102'; natureza = producer ? 'Venda de produção do estabelecimento' : 'Venda de mercadoria adquirida de terceiros';
  } else if (['silo', 'armazem'].includes(r.fd_type)) {
    cfop = '905'; natureza = 'Remessa para depósito em armazém geral';
  }
  const contractorRole = r.contractor_org_id === r.fo_org ? '0 — Por conta do remetente (CIF)' : r.contractor_org_id === r.fd_org ? '1 — Por conta do destinatário (FOB)' : '2 — Por conta de terceiros';
  const cfopT = r.fd_type === 'fabrica' ? '352' : r.od_type === 'fazenda' ? '356' : '353';
  const route = buildRoute({ key: r.fo_id, name: r.fo_name, city: r.co_name, uf: r.co_uf }, { key: r.fd_id, name: r.fd_name, city: r.cd_name, uf: r.cd_uf });
  const qtyKg = r.quantity * r.density;
  const vehicleUf = r.carrier_uf ?? r.co_uf;
  const carrier: Party | null = r.carrier_org_id ? party({ id: r.carrier_org_id, name: r.carrier_name }, `Sede — ${r.carrier_city ?? ''}`, r.carrier_city ?? '', r.carrier_uf ?? '') : null;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const grain = r.category === 'grao';
  const jitter = (seed: string, base: number, spread: number) => { let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return Math.max(0, base + ((h % 1000) / 1000 - 0.5) * spread); };
  const ctx: LoadDocCtx = {
    load: { id: r.id, code: r.code, quantity: r.quantity, qty_kg: qtyKg },
    order: { code: r.order_code, distance_km: route?.km ?? r.distance_km, deadline_sim: r.deadline_sim.toISOString(), price_per_t_onc: r.price_per_t_cents / 100,
             tolls_onc: r2(num(r.pricing?.componentes?.pedagios)),
             contractor: party({ id: r.contractor_org_id, name: r.oc_name }, 'Sede', r.oc_city ?? r.co_name, r.oc_uf ?? r.co_uf) },
    trade: r.trade_code ? { code: r.trade_code, kind: r.trade_kind } : null,
    product: { code: r.p_code, name: r.p_name, unit: r.unit, ncm: r.ncm, category: r.category, unit_price_onc: r.unit_price },
    fiscal: { cfop: `${pre}.${cfop}`, natureza, frete_modalidade: contractorRole, cfop_transporte: `${pre}.${cfopT}` },
    emitente: party({ id: r.fo_org, name: r.oo_name }, r.fo_name, r.co_name, r.co_uf),
    destinatario: party({ id: r.fd_org, name: r.od_name }, r.fd_name, r.cd_name, r.cd_uf),
    transportador: carrier,
    motorista: { id: r.driver_user_id, name: r.driver, reg: fakeReg(r.driver_user_id, 'PF'), cnh: fakeCnh(r.driver_user_id), rntrc: r.carrier_org_id ? null : fakeRntrc(r.driver_user_id) },
    veiculo: { plate: r.plate, uf: vehicleUf, brand: r.brand, model: r.model, config: r.config_name, axles: r.axles, tare_kg: r.tare_kg, max_gross_kg: r.max_gross_kg,
               rntrc: fakeRntrc(r.carrier_org_id ?? r.driver_user_id) },
    origem: { facility: r.fo_name, city: r.co_name, uf: r.co_uf, org: r.oo_name }, destino: { facility: r.fd_name, city: r.cd_name, uf: r.cd_uf, org: r.od_name },
    route_ufs: route?.ufs ?? [...new Set([r.co_uf, r.cd_uf])], sim_at: simAt, freight_value_onc: r2((r.price_per_t_cents / 100) * (qtyKg / 1000)),
    numbers: {},
    quality: grain ? { umidade: r2(jitter(`u${r.code}`, r.moist ?? 13, 1.6)), impureza: r2(jitter(`i${r.code}`, (r.impur ?? 1) * 0.8, 0.8)), avariados: r2(jitter(`a${r.code}`, 2.5, 2)) } : null,
  };
  return { ctx, row: r, route };
}

/** Documentos emitidos ao fim do carregamento (quem carregou recebe a nota). */
export async function issueLoadingDocs(db: Db, loadId: string, queue?: { position: number; dock: number; service_min: number }) {
  const s = await allSettings();
  if (s.documentos?.emitir_nf_no_carregamento === false) return [];
  const { ctx, row } = await loadDocCtx(db, loadId);
  const viewers = { viewerUsers: [row.driver_user_id], viewerOrgs: [row.fo_org, row.fd_org, row.contractor_org_id, row.carrier_org_id] };
  const ids: string[] = [];
  const n = async (scope: string, kind: DocKind) => Number((await db`SELECT doc_next_number(${scope}, ${kind}) AS n`)[0].n);
  const [already] = await db`SELECT body FROM documents WHERE dedupe_key = ${`load:${loadId}:nfe`}`;
  ctx.numbers.nfe = already ? Number(String(already.body.number).replace(/\D/g, '')) : await n(`org:${row.fo_org}`, 'nfe');
  if (ctx.transportador) ctx.numbers.cte = await n(`org:${row.carrier_org_id}`, 'cte');
  ctx.numbers.mdfe = await n(`org:${row.carrier_org_id ?? row.fo_org}`, 'mdfe');
  if (queue) ctx.queue = queue;
  const put = async (body: DocBody, key: string, issuer: string, auto: string[]) => {
    const r = await issueDocument(db, { body, issuerOrg: issuer, ownerUser: row.driver_user_id, ...viewers, refType: 'freight_load', refId: loadId, loadId,
                                        dedupe: `load:${loadId}:${key}`, autoSign: auto, simAt: ctx.sim_at });
    ids.push(r.id);
  };
  await put(buildNfe(ctx), 'nfe', row.fo_org, ['expedicao']);
  if (ctx.transportador) await put(buildCte(ctx), 'cte', row.carrier_org_id, []);
  else await put(buildCiot(ctx), 'ciot', row.contractor_org_id, []);
  await put(buildMdfe(ctx), 'mdfe', row.carrier_org_id ?? row.fo_org, []);
  if (ctx.order.tolls_onc > 0) await put(buildValePedagio(ctx), 'vale_pedagio', row.contractor_org_id, []);
  await put(buildTicket(ctx, 'carregamento'), 'ticket_carga', row.fo_org, ['balanceiro']);
  if (ctx.quality) await put(buildLaudo(ctx, 'carregamento'), 'laudo_carga', row.fo_org, ['classificador']);
  await put(buildRomaneio(ctx), 'romaneio', row.fo_org, ['conferente']);
  return ids;
}

export async function issueQueueOrder(db: Db, loadId: string, queue: { position: number; dock: number; service_min: number }) {
  const { ctx, row } = await loadDocCtx(db, loadId);
  ctx.queue = queue;
  return issueDocument(db, { body: buildOrdemCarregamento(ctx), issuerOrg: row.fo_org, ownerUser: row.driver_user_id, viewerUsers: [row.driver_user_id],
    viewerOrgs: [row.fo_org, row.carrier_org_id], refType: 'freight_load', refId: loadId, loadId, dedupe: `load:${loadId}:ordem`, simAt: ctx.sim_at });
}

/** Documentos do recebimento (canhoto assinado pelo recebedor, ticket e laudo do destino, recibo do frete). */
export async function issueUnloadingDocs(db: Db, loadId: string, verificationLabel: string) {
  const { ctx, row } = await loadDocCtx(db, loadId);
  const [clock] = await db`SELECT sim_now() AS t`;
  const at = (row.delivered_sim ?? clock.t).toISOString();
  const [nfe] = await db`SELECT id, body FROM documents WHERE dedupe_key = ${`load:${loadId}:nfe`}`;
  ctx.numbers.nfe = nfe ? Number(String(nfe.body.number).replace(/\D/g, '')) : 0;
  const payee = row.carrier_name ?? row.driver;
  ctx.received = { sim_at: at, qty_kg: ctx.load.qty_kg * (1 - num(row.damage_pct) / 100), damage_pct: num(row.damage_pct),
    net_payment_onc: row.net_payment_cents != null ? row.net_payment_cents / 100 : null, penalty_onc: row.penalty_cents != null ? row.penalty_cents / 100 : 0,
    commission_onc: row.commission_cents != null ? row.commission_cents / 100 : 0, payee, payer: row.oc_name, verification: verificationLabel };
  const viewers = { viewerUsers: [row.driver_user_id], viewerOrgs: [row.fo_org, row.fd_org, row.contractor_org_id, row.carrier_org_id] };
  const put = (body: DocBody, key: string, issuer: string, auto: string[]) => issueDocument(db, { body, issuerOrg: issuer, ownerUser: row.driver_user_id, ...viewers,
    refType: 'freight_load', refId: loadId, loadId, dedupe: `load:${loadId}:${key}`, autoSign: auto, simAt: at });
  await put(buildTicket(ctx, 'descarga'), 'ticket_descarga', row.fd_org, ['balanceiro']);
  if (ctx.quality) await put(buildLaudo(ctx, 'descarga'), 'laudo_descarga', row.fd_org, ['classificador']);
  await put(buildComprovanteEntrega(ctx), 'canhoto', row.fd_org, ['recebedor']);
  await put(buildReciboFrete(ctx), 'recibo', row.contractor_org_id, []);
  if (nfe) await stampDocument(db, nfe.id, 'recebedor', row.od_name, at);
}

// ---------------------------------------------------------------------------
// Documentos de cadastro (gerados sob demanda, idempotentes)
// ---------------------------------------------------------------------------
export async function ensureBaseDocuments(db: Db, userId: string) {
  const s = await allSettings();
  if (s.documentos?.emitir_documentos_de_cadastro === false) return;
  const [clock] = await db`SELECT sim_now() AS t`;
  const now: string = clock.t.toISOString();
  const [u] = await db`SELECT id, name, created_at FROM users WHERE id = ${userId}`;
  if (!u) return;
  const since = u.created_at.toISOString();
  const memberships = await db`
    SELECT o.id, o.name, o.type::text AS type, o.created_at, m.role::text AS role, c.name AS city, c.uf
      FROM memberships m JOIN organizations o ON o.id = m.org_id LEFT JOIN cities c ON c.id = o.city_id WHERE m.user_id = ${userId}`;
  const [drives] = await db`SELECT (EXISTS (SELECT 1 FROM vehicles WHERE owner_user_id = ${userId} OR assigned_driver_id = ${userId})
                                  OR EXISTS (SELECT 1 FROM freight_loads WHERE driver_user_id = ${userId})
                                  OR EXISTS (SELECT 1 FROM memberships WHERE user_id = ${userId} AND role = 'motorista')) AS d`;
  if (drives.d) {
    await issueDocument(db, { body: buildCnh({ id: u.id, name: u.name, since }, now), ownerUser: u.id, viewerUsers: [u.id], dedupe: `user:${u.id}:cnh`, refType: 'user', refId: u.id });
    await issueDocument(db, { body: buildToxicologico({ id: u.id, name: u.name, since }), ownerUser: u.id, viewerUsers: [u.id], dedupe: `user:${u.id}:tox`, refType: 'user', refId: u.id });
    const own = await db`SELECT id FROM vehicles WHERE owner_user_id = ${userId} LIMIT 1`;
    if (own.length) {
      const [c] = await db`SELECT c.name, c.uf FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN facilities f ON f.id = o.origin_facility_id
                            JOIN cities c ON c.id = f.city_id WHERE l.driver_user_id = ${userId} ORDER BY l.created_at LIMIT 1`;
      await issueDocument(db, { body: buildRntrc({ id: u.id, name: u.name, tipo: 'TAC', city: c?.name ?? '—', uf: c?.uf ?? '—', since }), ownerUser: u.id, viewerUsers: [u.id],
        dedupe: `user:${u.id}:rntrc`, refType: 'user', refId: u.id });
    }
  }
  const vehicles = await db`
    SELECT v.id, v.plate, v.brand, v.model, v.tare_kg::float8, v.max_gross_kg::float8, v.created_at, v.owner_org_id, v.owner_user_id, vc.name AS config, vc.axles,
           COALESCE(o.name, uu.name) AS owner, oc.name AS city, oc.uf
      FROM vehicles v JOIN vehicle_configs vc ON vc.code = v.config_code LEFT JOIN organizations o ON o.id = v.owner_org_id LEFT JOIN users uu ON uu.id = v.owner_user_id
      LEFT JOIN cities oc ON oc.id = o.city_id
     WHERE v.owner_user_id = ${userId} OR v.assigned_driver_id = ${userId}
        OR v.owner_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${userId} AND role IN ('proprietario','gestor'))`;
  for (const v of vehicles) {
    const ownerReg = v.owner_org_id ? fakeReg(v.owner_org_id, 'PJ') : fakeReg(v.owner_user_id, 'PF');
    const common = { ownerUser: v.owner_user_id, ownerOrg: v.owner_org_id, viewerUsers: [v.owner_user_id, userId], viewerOrgs: [v.owner_org_id], refType: 'vehicle', refId: v.id };
    await issueDocument(db, { ...common, body: buildCrlv({ id: v.id, plate: v.plate, brand: v.brand, model: v.model, config: v.config, axles: v.axles, max_gross_kg: v.max_gross_kg,
      tare_kg: v.tare_kg, owner: v.owner, owner_reg: ownerReg, city: v.city ?? '—', uf: v.uf ?? '—', year: new Date(now).getUTCFullYear() }), dedupe: `vehicle:${v.id}:crlv:${new Date(now).getUTCFullYear()}` });
    await issueDocument(db, { ...common, body: buildCronotacografo({ id: v.id, plate: v.plate, since: v.created_at.toISOString() }), dedupe: `vehicle:${v.id}:crono` });
  }
  for (const m of memberships) {
    if (!['proprietario', 'gestor'].includes(m.role)) continue;
    const reg = fakeReg(m.id, 'PJ');
    const osince = m.created_at.toISOString();
    const common = { issuerOrg: null, ownerOrg: m.id, viewerOrgs: [m.id], refType: 'organization', refId: m.id };
    if (m.type === 'transportadora') {
      await issueDocument(db, { ...common, body: buildRntrc({ id: m.id, name: m.name, tipo: 'ETC', city: m.city ?? '—', uf: m.uf ?? '—', since: osince }), dedupe: `org:${m.id}:rntrc` });
      await issueDocument(db, { ...common, body: buildApolice({ id: m.id, name: m.name, reg, since: osince }), dedupe: `org:${m.id}:apolice` });
      await issueDocument(db, { ...common, body: buildOrgDoc('alvara', { id: m.id, name: m.name, reg, unit: 'Sede', city: m.city ?? '—', uf: m.uf ?? '—', since: osince, activity: 'Transporte rodoviário de cargas' }), dedupe: `org:${m.id}:alvara` });
    }
    if (m.type === 'fazenda') {
      await issueDocument(db, { ...common, body: buildOrgDoc('ie_produtor', { id: m.id, name: m.name, reg, unit: 'Estabelecimento rural', city: m.city ?? '—', uf: m.uf ?? '—', since: osince, activity: 'Cultivo de grãos (simulação)' }), dedupe: `org:${m.id}:ie` });
      const props = await db`
        SELECT p.id, p.name, p.created_at, c.name AS city, c.uf, COALESCE((SELECT SUM(area_ha) FROM fields f WHERE f.property_id = p.id), 0)::float8 AS area
          FROM properties p JOIN cities c ON c.id = p.city_id WHERE p.org_id = ${m.id}`;
      for (const p of props) {
        for (const k of ['car', 'ccir', 'itr'] as const) {
          await issueDocument(db, { ...common, refType: 'property', refId: p.id, dedupe: `property:${p.id}:${k}${k === 'car' ? '' : ':' + new Date(now).getUTCFullYear()}`,
            body: buildPropertyDoc(k, { id: p.id, name: p.name, owner: m.name, owner_reg: reg, city: p.city, uf: p.uf, area_ha: p.area, since: p.created_at.toISOString(), year: new Date(now).getUTCFullYear() }) });
        }
      }
    }
    const facs = await db`
      SELECT f.id, f.name, f.type::text AS type, f.capacity::float8, f.capacity_unit, c.name AS city, c.uf FROM facilities f JOIN cities c ON c.id = f.city_id
       WHERE f.org_id = ${m.id} AND f.type IN ('silo','armazem','fabrica','deposito_insumos','tanque_diesel')`;
    for (const f of facs) {
      const base = { id: m.id, name: m.name, reg, unit: f.name, city: f.city, uf: f.uf, since: osince };
      const storage = ['silo', 'armazem'].includes(f.type);
      const activity = storage ? 'Armazenagem de grãos' : f.type === 'fabrica' ? 'Indústria de processamento' : 'Depósito de insumos';
      const kinds: ('alvara' | 'licenca_operacao' | 'avcb' | 'certificado_armazem')[] = ['alvara', 'licenca_operacao', 'avcb', ...(storage && m.type !== 'fazenda' ? ['certificado_armazem' as const] : [])];
      for (const k of kinds) {
        await issueDocument(db, { ...common, refType: 'facility', refId: f.id, dedupe: `facility:${f.id}:${k}`,
          body: buildOrgDoc(k, { ...base, activity, capacity_t: f.capacity_unit === 'kg' ? f.capacity / 1000 : null }) });
      }
    }
  }
}

/** Receituário agronômico para operações com defensivo (chamado ao iniciar a operação). */
export async function issueReceituario(db: Db, opId: string) {
  const [r] = await db`
    SELECT fo.id, fo.area_total_ha::float8 AS area, ot.name AS op, f.name AS field, pr.name AS farm_name, o.id AS org_id, o.name AS org_name, c.name AS city, c.uf,
           COALESCE(cr.name, '—') AS crop, fo.inputs
      FROM field_operations fo JOIN operation_types ot ON ot.code = fo.op_code JOIN fields f ON f.id = fo.field_id JOIN properties pr ON pr.id = f.property_id
      JOIN organizations o ON o.id = pr.org_id JOIN cities c ON c.id = pr.city_id
      LEFT JOIN plantings pl ON pl.field_id = f.id AND pl.status = 'ativa' LEFT JOIN crops cr ON cr.id = pl.crop_id
     WHERE fo.id = ${opId}`;
  if (!r) return null;
  const inputs: any[] = Array.isArray(r.inputs) ? r.inputs : [];
  const codes = inputs.map((i) => String(i.code));
  const cats = codes.length ? await db`SELECT code FROM products WHERE code IN ${db(codes)} AND category = 'defensivo'` : [];
  const def = inputs.find((i) => cats.some((c: any) => c.code === i.code));
  if (!def) return null;
  const [clock] = await db`SELECT sim_now() AS t`;
  return issueDocument(db, { ownerOrg: r.org_id, viewerOrgs: [r.org_id], refType: 'field_operation', refId: r.id, dedupe: `op:${r.id}:receituario`, simAt: clock.t.toISOString(),
    autoSign: ['responsavel', 'produtor'],
    body: buildReceituario({ id: r.id, farm: `${r.org_name} — ${r.farm_name}`, owner_reg: fakeReg(r.org_id, 'PJ'), field: r.field, city: r.city, uf: r.uf, crop: r.crop,
      area_ha: r.area, product: def?.name ?? def?.product ?? 'Defensivo genérico', dose: def?.dose ? `${def.dose} ${def.unit ?? ''}/ha` : 'conforme bula (simulado)',
      total: def?.total != null ? `${def.total} ${def.unit ?? ''}` : '—', op: r.op, sim_at: clock.t.toISOString() }) });
}

export function docSummary(d: any) {
  const slots = sigSlots(d.body);
  return { id: d.id, kind: d.kind, number: d.number, title: d.title, vkey: d.vkey, issued_sim: d.issued_sim, status: d.status, load_id: d.load_id,
    issuer: d.body?.issuer ?? null, signatures_total: slots.length, signatures_done: slots.filter((s) => d.signatures?.[s.key]).length,
    needs_my_signature: false };
}
let pingTimer: ReturnType<typeof setTimeout> | null = null;
function staffDocsPing() {
  if (pingTimer) return;
  pingTimer = setTimeout(() => { pingTimer = null; publish('staff', { type: 'docs_admin' }); }, 1500);
}

export function notifyDocs(userId: string, loadId: string | null, count: number) {
  publish(`user:${userId}`, { type: 'documents', load_id: loadId, count });
}
