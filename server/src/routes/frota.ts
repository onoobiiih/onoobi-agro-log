// Rastreador do motorista, central de frota/rastreamento (transportadora, Operador de Rastreamento, Gerente de Logística e administração)
// e a central de setores do administrador. O SDK do jogo só LÊ a telemetria: bloqueios, restrições e autorizações valem dentro do app.
import { caps, requireCap, type AuthUser } from '../auth';
import { audit } from '../audit';
import { sql, num } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { rateLimit, v, type Router, type Ctx } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings, invalidateSettings } from '../settings';
import {
  activeBlock, activeRestriction, BLOCK_MOTIVOS, canFleet, canManageDriver, cardFor, chargeExpense, CHECKLIST_ITEMS, checklistOk, createPlanForLoad, driverOrg,
  ESTAB_KINDS, fillPlanCoords, notifyManagers, fleetList, fleetScope, fleetSettings, macrosFor, networkFor, raiseRisk, registerMacro, releaseBlock, requestBlock, requireManageDriver,
  requireOrgFleet, respondMacro, RISK_KINDS, sendToCentral, sendToDriver, vehicleDetail, vehicleOf, type Scope,
} from '../services/fleet';
import { bonusFor, driverScore, tachograph } from '../services/tacografo';
import { PdfReport } from '../services/pdfreport';

const LEVELS = ['verde', 'amarelo', 'laranja', 'vermelho'] as const;
const brl = (c: number) => `${(num(c) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ONC`;
const dt = (d: any) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

async function scopeFor(ctx: Ctx): Promise<{ scope: Scope; ids: string[] | null }> {
  const scope = await fleetScope(ctx.user!);
  if (!canFleet(scope)) throw forbidden('A central de frota é da transportadora (proprietário ou gestor), do Operador de Rastreamento, do Gerente de Logística e da administração');
  const orgId = v.optUuid(ctx.query.get('org_id'), 'empresa');
  if (orgId) { await requireOrgFleet(ctx.user!, orgId); return { scope: { all: false, orgIds: [orgId] }, ids: [orgId] }; }
  return { scope, ids: scope.all ? null : scope.orgIds };
}
const orgWhere = (ids: string[] | null, col = sql`org_id`) => (ids ? sql`AND ${col} IN ${sql(ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])}` : sql``);
/** Empresa em nome da qual a central age (corpo da requisição) — o administrador pode agir pelo sistema (null). */
async function bodyOrg(ctx: Ctx, b: any, required = false): Promise<string | null> {
  const orgId = v.optUuid(b.org_id, 'empresa');
  if (orgId) { await requireOrgFleet(ctx.user!, orgId); return orgId; }
  const s = await fleetScope(ctx.user!);
  if (!canFleet(s)) throw forbidden('Somente a transportadora, a central de rastreamento/logística ou a administração');
  if (s.all && !required) return null;
  if (s.orgIds.length === 1) return s.orgIds[0];
  throw badRequest('Informe a empresa (org_id)');
}
const isCentralStaff = (u: AuthUser) => u.is_admin || caps(u).includes('rastreamento') || caps(u).includes('frota');

async function messagesFor(userId: string, limit = 60, before?: number | null) {
  const rows = await sql`
    SELECT m.id, m.batch_id, m.org_id, m.from_user, m.from_central, m.to_user, m.body, m.kind, m.priority, m.requires_ack, m.quick_replies, m.reply_to,
           m.media_id, m.macro_event_id, m.delivered_at, m.read_at, m.acked_at, m.created_at, u.name AS from_name
      FROM tracker_messages m LEFT JOIN users u ON u.id = m.from_user
     WHERE (m.to_user = ${userId} OR (m.from_user = ${userId} AND m.to_user IS NULL)) ${before ? sql`AND m.id < ${before}` : sql``}
     ORDER BY m.id DESC LIMIT ${limit}`;
  return rows.map((r: any) => ({ ...r, id: Number(r.id), reply_to: r.reply_to ? Number(r.reply_to) : null, macro_event_id: r.macro_event_id ? Number(r.macro_event_id) : null,
    media_url: r.media_id ? `/media/${r.media_id}` : null, minha: r.from_user === userId && !r.to_user })).reverse();
}

function planOut(p: any) {
  if (!p) return null;
  return { ...p, distancia_km: p.distancia_km != null ? num(p.distancia_km) : null, coordenadas: p.origem?.x != null && p.destino?.x != null ? 'conhecidas' : 'aguardando a telemetria aprender os locais' };
}

export function registerFrota(r: Router) {
  // ============================================================================================ RASTREADOR (motorista)
  r.get('/api/rastreador', 'user', async (ctx) => {
    const u = ctx.user!;
    const orgId = await driverOrg(u.id);
    const [org] = orgId ? await sql`SELECT id, name, type FROM organizations WHERE id = ${orgId}` : [null];
    const fs = await fleetSettings(orgId);
    const [load] = await sql`
      SELECT l.id, l.code, l.status::text AS status, l.quantity::float8, p.name AS product, p.unit, o.deadline_sim, o.distance_km::float8,
             fo.name AS origin, co.name AS origin_city, fd.name AS destination, cd.name AS dest_city, (l.pending_delivery->>'retida_bloqueio')::boolean AS retida
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id
        JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id
       WHERE l.driver_user_id = ${u.id} AND l.status NOT IN ('entregue','cancelado') LIMIT 1`;
    const [plan] = load ? await sql`SELECT * FROM trip_plans WHERE load_id = ${load.id} AND status IN ('ativo','proposta') ORDER BY (status = 'ativo') DESC, created_at DESC LIMIT 1` : [null];
    const [chk] = load ? await sql`SELECT id, status, review_note, created_at FROM trip_checklists WHERE load_id = ${load.id} ORDER BY created_at DESC LIMIT 1` : [null];
    const card = await cardFor(u.id, orgId);
    const [gasto] = card ? await sql`SELECT COALESCE(SUM(amount_cents) FILTER (WHERE created_at >= date_trunc('day', now())), 0)::float8 AS hoje,
                                            COALESCE(SUM(amount_cents) FILTER (WHERE load_id = ${load?.id ?? null}), 0)::float8 AS viagem
                                       FROM card_transactions WHERE card_id = ${card.id} AND status = 'aprovada'` : [null];
    const tx = card ? await sql`SELECT t.id, t.kind, t.litros::float8, t.amount_cents::float8, t.status, t.motivo, t.comprovante, t.created_at, e.name AS estabelecimento
                                  FROM card_transactions t LEFT JOIN establishments e ON e.id = t.establishment_id WHERE t.card_id = ${card.id} ORDER BY t.created_at DESC LIMIT 5` : [];
    const msgs = await messagesFor(u.id);
    await sql`UPDATE tracker_messages SET delivered_at = now() WHERE to_user = ${u.id} AND delivered_at IS NULL`;
    const pend = await sql`SELECT id, code, label, status, data, response, created_at FROM tracker_macro_events WHERE user_id = ${u.id} ORDER BY id DESC LIMIT 8`;
    const block = await activeBlock(u.id);
    const taco = await tachograph({ userId: u.id, de: new Date(Date.now() - 24 * 3600_000).toISOString() });
    const [jor] = await sql`SELECT code, created_at FROM tracker_macro_events WHERE user_id = ${u.id} AND code IN ('inicio_jornada','fim_jornada') ORDER BY id DESC LIMIT 1`;
    return {
      motorista: { id: u.id, name: u.name }, org: org ?? null, veiculo: await vehicleOf(u.id), estado: await vehicleDetail(u.id),
      bloqueio: block ? { id: block.id, status: block.status, motivo: block.motivo, label: BLOCK_MOTIVOS[block.motivo], note: block.note, desde: block.applied_at ?? block.requested_at } : null,
      restricao: await activeRestriction(u.id),
      macros: (await macrosFor(orgId)).map((m: any) => ({ numero: m.numero, code: m.code, label: m.label, grupo: m.grupo, tipo: m.tipo, campos: m.campos, obrigatoria: m.obrigatoria })),
      mensagens: msgs, nao_lidas: msgs.filter((m: any) => !m.minha && !m.read_at).length, pendentes_confirmacao: msgs.filter((m: any) => m.requires_ack && !m.acked_at).length,
      eventos: pend.map((e: any) => ({ ...e, id: Number(e.id) })),
      carga: load ?? null, plano: planOut(plan),
      checklist: { exigido: fs.configurada && fs.checklist_obrigatorio, aprovacao: fs.configurada && fs.checklist_aprovacao, ultimo: chk ?? null,
                   liberado: load ? (fs.configurada && fs.checklist_obrigatorio ? (await checklistOk(load.id, fs)).ok : true) : null, itens: CHECKLIST_ITEMS.map(([code, label]) => ({ code, label })) },
      cartao: card ? { id: card.id, numero: card.numero, limites: card.limites, combustiveis: card.combustiveis, gasto_hoje_cents: gasto.hoje, gasto_viagem_cents: gasto.viagem, transacoes: tx } : null,
      jornada: { ultima_macro: jor ?? null, ...taco.totais, infracoes: taco.infracoes.filter((i: any) => i.tipo !== 'velocidade').slice(-5), base: taco.base, sem_dados: taco.sem_dados },
      config: { motorista_pode_rotear: fs.motorista_pode_rotear, gerenciamento_ativo: fs.configurada },
    };
  });

  r.post('/api/rastreador/macro', 'user', async (ctx) => {
    rateLimit(`macro:${ctx.user!.id}`, 40, 60_000);
    const b = await ctx.body();
    const code = v.str(String(b.macro ?? ''), 'macro', 1, 40);
    return registerMacro(ctx.user!, code, b.data && typeof b.data === 'object' ? b.data : {});
  });

  r.get('/api/rastreador/mensagens', 'user', async (ctx) => messagesFor(ctx.user!.id, 80, v.optNum(ctx.query.get('antes'), 'antes', 1)));
  r.post('/api/rastreador/mensagens', 'user', async (ctx) => {
    rateLimit(`trkmsg:${ctx.user!.id}`, 30, 60_000);
    const b = await ctx.body();
    const media = v.optUuid(b.media_id, 'anexo');
    let mkind: string | null = null;
    if (media) {
      const [m] = await sql`SELECT kind, created_by FROM media WHERE id = ${media} AND complete`;
      if (!m || m.created_by !== ctx.user!.id || !['audio', 'imagem'].includes(m.kind)) throw badRequest('Anexo inválido');
      mkind = m.kind;
    }
    const body = media && !b.body ? (mkind === 'audio' ? '🎙️ Mensagem de voz' : '📷 Foto') : v.str(b.body, 'mensagem', 1, 1000);
    const replyTo = v.optNum(b.reply_to, 'resposta', 1);
    const m = await sendToCentral(ctx.user!.id, body, { kind: mkind === 'audio' ? 'audio' : 'texto', priority: b.priority === 'alta' ? 'alta' : 'normal', reply_to: replyTo, media_id: media });
    return { ...m, id: Number(m.id) };
  });
  r.post('/api/rastreador/mensagens/:id/lida', 'user', async (ctx) => {
    await sql`UPDATE tracker_messages SET read_at = COALESCE(read_at, now()), delivered_at = COALESCE(delivered_at, now()) WHERE id = ${v.int(Number(ctx.params.id), 'mensagem', 1)} AND to_user = ${ctx.user!.id}`;
    return { ok: true };
  });
  r.post('/api/rastreador/mensagens/:id/confirmar', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'mensagem', 1);
    const [m] = await sql`UPDATE tracker_messages SET acked_at = COALESCE(acked_at, now()), read_at = COALESCE(read_at, now()), delivered_at = COALESCE(delivered_at, now())
                          WHERE id = ${id} AND to_user = ${ctx.user!.id} RETURNING org_id`;
    if (!m) throw notFound('Mensagem não encontrada');
    const ev = { type: 'msg_status', id, acked: true, user_id: ctx.user!.id };
    if (m.org_id) publish(`org:${m.org_id}`, ev);
    publish('staff', ev);
    return { ok: true };
  });

  r.post('/api/rastreador/checklist', 'user', async (ctx) => {
    const u = ctx.user!;
    const b = await ctx.body();
    const [load] = await sql`SELECT id, carrier_org_id FROM freight_loads WHERE driver_user_id = ${u.id} AND status NOT IN ('entregue','cancelado') LIMIT 1`;
    if (!load) throw conflict('Nenhuma carga em andamento para o checklist');
    const given = new Map<string, any>((Array.isArray(b.itens) ? b.itens : []).map((i: any) => [String(i.code), i]));
    const itens = CHECKLIST_ITEMS.map(([code, label]) => {
      const g = given.get(code);
      if (!g || (g.ok !== true && g.ok !== false)) throw badRequest(`Marque o item "${label}"`);
      return { code, label, ok: !!g.ok, obs: g.obs ? String(g.obs).slice(0, 200) : null };
    });
    const fotos = (Array.isArray(b.fotos) ? b.fotos : []).slice(0, 8).map((f: unknown) => v.uuid(f, 'foto'));
    if (fotos.length) {
      const ok = await sql`SELECT id FROM media WHERE id IN ${sql(fotos)} AND created_by = ${u.id} AND kind = 'imagem' AND complete`;
      if (ok.length !== fotos.length) throw badRequest('Foto inválida');
    }
    const [t] = await sql`SELECT updated_at, data FROM telemetry_state WHERE user_id = ${u.id}`;
    const st = t?.data?.state ?? null;
    const leitura = st && Date.now() - new Date(t.updated_at).getTime() < 10 * 60_000
      ? { origem: 'telemetria', combustivel_l: st.fuel_l, combustivel_pct: st.fuel_capacity_l ? Math.round((num(st.fuel_l) / num(st.fuel_capacity_l)) * 100) : null,
          desgaste: st.wear, engatado: st.trailer?.connected ?? null, freio_estacionamento: st.parking_brake, lida_em: t.updated_at }
      : { origem: 'sem_telemetria', aviso: 'Jogo desconectado: só a declaração do motorista' };
    const orgId = load.carrier_org_id ?? await driverOrg(u.id);
    const fs = await fleetSettings(orgId);
    const status = fs.configurada && fs.checklist_aprovacao ? 'enviado' : itens.every((i) => i.ok) ? 'aprovado' : 'enviado';
    const veh = await vehicleOf(u.id);
    const [c] = await sql`INSERT INTO trip_checklists (load_id, user_id, org_id, vehicle_id, itens, fotos, observacoes, telemetria, status)
                          VALUES (${load.id}, ${u.id}, ${orgId}, ${veh?.id ?? null}, ${itens}::jsonb, ${fotos}::uuid[], ${v.optStr(b.observacoes, 'observações', 1000)}, ${leitura}::jsonb, ${status})
                          RETURNING id, status, created_at`;
    const falhas = itens.filter((i) => !i.ok);
    if (orgId && (status === 'enviado' || falhas.length)) {
      await notifyManagers(orgId, { kind: 'checklist', severity: falhas.length ? 'alerta' : 'info', title: `Checklist de ${u.name}${falhas.length ? `: ${falhas.length} item(ns) com problema` : ' aguardando aprovação'}`,
        body: falhas.map((f) => f.label).join(', '), link: '/frota/checklists' });
    }
    publish('staff', { type: 'checklist', user_id: u.id, status });
    return { ...c, falhas: falhas.length, aviso: falhas.length && status === 'enviado' ? 'Itens com problema: a transportadora vai avaliar antes da saída.' : null };
  });

  r.post('/api/rastreador/rota', 'user', async (ctx) => {
    const u = ctx.user!;
    const b = await ctx.body();
    const [load] = await sql`SELECT id, carrier_org_id FROM freight_loads WHERE driver_user_id = ${u.id} AND status NOT IN ('entregue','cancelado') LIMIT 1`;
    if (!load) throw conflict('Nenhuma carga em andamento');
    const orgId = load.carrier_org_id ?? await driverOrg(u.id);
    const fs = await fleetSettings(orgId);
    if (!fs.motorista_pode_rotear) throw forbidden('A sua transportadora não autoriza o motorista a propor rotas');
    const [cur] = await sql`SELECT * FROM trip_plans WHERE load_id = ${load.id} AND status = 'ativo'`;
    const pontos = await parsePoints(b.pontos);
    const [p] = await sql`INSERT INTO trip_plans (load_id, user_id, org_id, origem, destino, pontos, rodovias, distancia_km, tempo_min, paradas, poi, corredor_m, status, proposed_by, note)
      VALUES (${load.id}, ${u.id}, ${orgId}, ${cur?.origem ?? {}}::jsonb, ${cur?.destino ?? {}}::jsonb, ${pontos}::jsonb, ${strList(b.rodovias)}::text[], ${cur?.distancia_km ?? null},
              ${cur?.tempo_min ?? null}, ${cur?.paradas ?? []}::jsonb, ${cur?.poi ?? {}}::jsonb, ${cur?.corredor_m ?? fs.corredor_m}, 'proposta', ${u.id}, ${v.optStr(b.note, 'observação', 500)}) RETURNING id`;
    if (orgId) await notifyManagers(orgId, { kind: 'rota_proposta', severity: 'alerta', title: `${u.name} propôs uma rota`, body: v.optStr(b.note, 'observação', 500) ?? '', link: '/frota/rotas' });
    publish('staff', { type: 'rota_proposta', user_id: u.id });
    return { ok: true, id: p.id, status: 'proposta' };
  });

  r.get('/api/rastreador/tacografo', 'user', async (ctx) => tachograph({ userId: ctx.user!.id, loadId: v.optUuid(ctx.query.get('load_id'), 'carga'), de: ctx.query.get('de'), ate: ctx.query.get('ate') }));
  r.get('/api/rastreador/desempenho', 'user', async (ctx) => {
    const ate = new Date(), de = new Date(Date.now() - 30 * 86400_000);
    const atual = await driverScore(ctx.user!.id, de, ate);
    const hist = await sql`SELECT periodo_ini, periodo_fim, score, bonus_cents::float8, pago, created_at FROM driver_scores WHERE user_id = ${ctx.user!.id} ORDER BY periodo_fim DESC LIMIT 12`;
    return { atual, historico: hist, periodo: { de: de.toISOString(), ate: ate.toISOString() } };
  });

  // ============================================================================================ CENTRAL DE FROTA
  r.get('/api/frota/escopo', 'user', async (ctx) => {
    const s = await fleetScope(ctx.user!);
    const orgs = s.all
      ? await sql`SELECT id, name, type FROM organizations WHERE type IN ('transportadora','motorista_autonomo') AND status = 'ativa' ORDER BY type, name LIMIT 300`
      : s.orgIds.length ? await sql`SELECT id, name, type FROM organizations WHERE id IN ${sql(s.orgIds)} ORDER BY name` : [];
    return { acesso: canFleet(s), todas: s.all, empresas: orgs, central: isCentralStaff(ctx.user!), admin: !!ctx.user!.is_admin };
  });

  r.get('/api/frota/resumo', 'user', async (ctx) => {
    const { scope, ids } = await scopeFor(ctx);
    const veh = await fleetList(scope);
    const by = (st: string) => veh.filter((x: any) => x.status === st).length;
    const [risk] = await sql`SELECT COUNT(*) FILTER (WHERE level = 'vermelho')::int AS vermelho, COUNT(*) FILTER (WHERE level = 'laranja')::int AS laranja,
                                    COUNT(*) FILTER (WHERE level = 'amarelo')::int AS amarelo, COUNT(*) FILTER (WHERE level = 'verde')::int AS verde
                               FROM risk_events WHERE status IN ('aberto','esclarecimento') ${orgWhere(ids)}`;
    const [pend] = await sql`SELECT COUNT(*)::int AS n FROM tracker_macro_events WHERE status = 'pendente' ${orgWhere(ids)}`;
    const [msg] = await sql`SELECT COUNT(*)::int AS n FROM tracker_messages WHERE to_user IS NULL AND read_at IS NULL ${orgWhere(ids)}`;
    const [chk] = await sql`SELECT COUNT(*)::int AS n FROM trip_checklists WHERE status = 'enviado' ${orgWhere(ids)}`;
    const [rot] = await sql`SELECT COUNT(*)::int AS n FROM trip_plans WHERE status = 'proposta' ${orgWhere(ids)}`;
    const [irr] = await sql`SELECT COUNT(*)::int AS n FROM card_transactions WHERE status IN ('irregular','negada') AND created_at > now() - interval '7 days' ${orgWhere(ids)}`;
    return { veiculos: veh.length, movimento: by('movimento'), parados: by('parado'), bloqueados: by('bloqueado'), desconectados: by('desconectado'), emergencia: by('emergencia'),
             risco: risk, solicitacoes_pendentes: pend.n, mensagens_nao_lidas: msg.n, checklists_pendentes: chk.n, rotas_propostas: rot.n, despesas_irregulares_7d: irr.n };
  });

  r.get('/api/frota/veiculos', 'user', async (ctx) => fleetList((await scopeFor(ctx)).scope));
  r.get('/api/frota/veiculos/:userId', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.userId, 'motorista');
    await requireManageDriver(ctx.user!, id);
    const det = await vehicleDetail(id);
    if (!det) throw notFound('Motorista não encontrado');
    const horas = v.optNum(ctx.query.get('horas'), 'horas', 1, 72) ?? 6;
    const trajeto = await sql`SELECT at, game_x, game_z, speed_kmh::float8, limit_kmh::float8, engine, paused FROM telemetry_samples
                               WHERE user_id = ${id} AND at > now() - make_interval(hours => ${horas}) AND game_x IS NOT NULL ORDER BY at LIMIT 4000`;
    const eventos = await sql`SELECT type, origin, data, at AS created_at FROM telemetry_events WHERE user_id = ${id} ORDER BY id DESC LIMIT 40`;
    const macros = await sql`SELECT id, code, label, tipo, status, data, game_x, game_z, posicao_origem, created_at FROM tracker_macro_events WHERE user_id = ${id} ORDER BY id DESC LIMIT 30`;
    const riscos = await sql`SELECT id, kind, level, title, status, origem, created_at FROM risk_events WHERE user_id = ${id} ORDER BY id DESC LIMIT 30`;
    const viagens = await sql`
      SELECT l.id, l.code, l.status::text AS status, l.delivered_sim, l.damage_pct::float8, fo.name AS origem, fd.name AS destino, l.updated_at
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
       WHERE l.driver_user_id = ${id} ORDER BY l.updated_at DESC LIMIT 10`;
    const [plan] = det.carga ? await sql`SELECT * FROM trip_plans WHERE load_id = ${det.carga.id} AND status = 'ativo'` : [null];
    const taco = await tachograph({ userId: id, de: new Date(Date.now() - 24 * 3600_000).toISOString() });
    return { ...det, trajeto, eventos, macros: macros.map((m: any) => ({ ...m, id: Number(m.id) })), riscos: riscos.map((x: any) => ({ ...x, id: Number(x.id) })), viagens,
             plano: planOut(plan), paradas: taco.segmentos.filter((s: any) => s.tipo === 'descanso' || (s.tipo === 'parado' && s.min >= 3)).slice(-10), jornada: taco.totais };
  });

  r.get('/api/frota/mapa', 'user', async (ctx) => {
    const { scope, ids } = await scopeFor(ctx);
    const veh = (await fleetList(scope)).filter((x: any) => x.posicao?.x != null);
    const lugares = await sql`SELECT id, name, kind, x, z, source, samples FROM game_places ORDER BY samples DESC LIMIT 2000`;
    const estab = await sql`SELECT id, name, kind, game_x, game_z, raio_m, org_id FROM establishments WHERE status = 'ativo' AND game_x IS NOT NULL
                             ${ids ? sql`AND (org_id IS NULL OR org_id IN ${sql(ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])})` : sql``}`;
    const cercas = await sql`SELECT id, name, kind, game_x, game_z, raio_m, org_id FROM geofences WHERE active
                              ${ids ? sql`AND (org_id IS NULL OR org_id IN ${sql(ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])})` : sql``}`;
    const planos = veh.filter((x: any) => x.carga).length
      ? await sql`SELECT load_id, origem, destino, pontos FROM trip_plans WHERE status = 'ativo' AND load_id IN ${sql(veh.filter((x: any) => x.carga).map((x: any) => x.carga.id))}` : [];
    return { veiculos: veh, lugares, estabelecimentos: estab, cercas, planos,
             aviso: 'Posições nas coordenadas do mapa do jogo (ETS2), não em latitude/longitude. Cidades e empresas aparecem quando a telemetria aprende onde ficam.' };
  });

  // ---------------- mensagens ----------------
  r.get('/api/frota/mensagens', 'user', async (ctx) => {
    const { scope, ids } = await scopeFor(ctx);
    const drivers = (await fleetList(scope)).map((x: any) => x.user_id);
    if (!drivers.length) return [];
    return sql`
      SELECT u.id AS user_id, u.name AS driver,
             (SELECT json_build_object('body', m.body, 'created_at', m.created_at, 'de_motorista', m.to_user IS NULL) FROM tracker_messages m
               WHERE m.to_user = u.id OR (m.from_user = u.id AND m.to_user IS NULL) ORDER BY m.id DESC LIMIT 1) AS ultima,
             (SELECT COUNT(*)::int FROM tracker_messages m WHERE m.from_user = u.id AND m.to_user IS NULL AND m.read_at IS NULL ${orgWhere(ids, sql`m.org_id`)}) AS nao_lidas,
             (SELECT COUNT(*)::int FROM tracker_messages m WHERE m.to_user = u.id AND m.requires_ack AND m.acked_at IS NULL) AS sem_confirmacao
        FROM users u WHERE u.id IN ${sql(drivers)}
       ORDER BY (SELECT MAX(id) FROM tracker_messages m WHERE m.to_user = u.id OR (m.from_user = u.id AND m.to_user IS NULL)) DESC NULLS LAST, u.name`;
  });
  r.get('/api/frota/mensagens/:userId', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.userId, 'motorista');
    await requireManageDriver(ctx.user!, id);
    const msgs = await messagesFor(id, 120);
    await sql`UPDATE tracker_messages SET read_at = now() WHERE from_user = ${id} AND to_user IS NULL AND read_at IS NULL`;
    return msgs.map((m: any) => ({ ...m, minha: !m.minha }));   // na central, "minha" = enviada pela central
  });
  r.post('/api/frota/mensagens', 'user', async (ctx) => {
    rateLimit(`frotamsg:${ctx.user!.id}`, 60, 60_000);
    const b = await ctx.body();
    const body = v.str(b.body, 'mensagem', 1, 1000);
    const priority = v.oneOf(b.priority ?? 'normal', 'prioridade', ['normal', 'alta', 'urgente'] as const);
    const kind = v.oneOf(b.kind ?? 'texto', 'tipo', ['texto', 'operacional', 'autorizacao'] as const);
    const quick = (Array.isArray(b.quick_replies) ? b.quick_replies : []).slice(0, 6).map((q: unknown) => v.str(q, 'resposta rápida', 1, 40));
    let targets: string[];
    let orgId: string | null = null;
    if (b.to === 'frota') {
      orgId = await bodyOrg(ctx, b);
      const list = await fleetList(orgId ? { all: false, orgIds: [orgId] } : await fleetScope(ctx.user!));
      targets = list.map((x: any) => x.user_id);
    } else {
      targets = (Array.isArray(b.to) ? b.to : [b.to]).slice(0, 200).map((t: unknown) => v.uuid(t, 'motorista'));
      for (const t of targets) await requireManageDriver(ctx.user!, t);
    }
    if (!targets.length) throw badRequest('Nenhum motorista para receber');
    const batch = targets.length > 1 ? crypto.randomUUID() : null;
    for (const t of targets) {
      await sendToDriver(ctx.user!.id, t, body, { kind, priority, requires_ack: v.bool(b.requires_ack), quick_replies: quick, org_id: orgId ?? await driverOrg(t), central: true, batch_id: batch });
    }
    await audit(ctx.user!.id, 'mensagem_rastreador', 'tracker_messages', batch, null, { destinatarios: targets.length, priority, requires_ack: v.bool(b.requires_ack) }, ctx.ip);
    return { ok: true, enviados: targets.length, batch_id: batch };
  });

  // ---------------- macros ----------------
  r.get('/api/frota/macros', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const orgId = ids?.length === 1 ? ids[0] : null;
    const rows = await sql`SELECT * FROM tracker_macros WHERE org_id IS NULL ${orgId ? sql`OR org_id = ${orgId}` : sql``} ORDER BY numero, org_id NULLS FIRST`;
    return { macros: rows, org_id: orgId };
  });
  r.post('/api/frota/macros', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b);
    if (!orgId && !ctx.user!.is_admin) throw forbidden('Somente a administração cria macros do sistema');
    const campos = (Array.isArray(b.campos) ? b.campos : []).slice(0, 8).map((c: any) => ({ k: v.str(c.k, 'campo', 1, 30).toLowerCase().replace(/[^a-z0-9_]/g, '_'), label: v.str(c.label, 'rótulo', 1, 60),
      tipo: v.oneOf(c.tipo ?? 'texto', 'tipo do campo', ['texto', 'numero'] as const) }));
    const code = v.str(b.code ?? b.label, 'código', 2, 40).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
    const [{ n }] = await sql`SELECT COALESCE(MAX(numero), 22) + 1 AS n FROM tracker_macros WHERE org_id ${orgId ? sql`= ${orgId}` : sql`IS NULL`} OR org_id IS NULL`;
    const [m] = await sql`INSERT INTO tracker_macros (org_id, numero, code, label, grupo, tipo, campos, obrigatoria)
      VALUES (${orgId}, ${v.optNum(b.numero, 'número', 1, 999) ?? Math.max(23, num(n))}, ${code}, ${v.str(b.label, 'nome', 2, 60)}, ${v.oneOf(b.grupo ?? 'personalizada', 'grupo', ['jornada', 'viagem', 'carga', 'descarga', 'parada', 'solicitacao', 'ocorrencia', 'personalizada'] as const)},
              ${v.oneOf(b.tipo ?? 'informativa', 'tipo', ['informativa', 'solicitacao'] as const)}, ${campos}::jsonb, ${v.bool(b.obrigatoria)}) RETURNING *`;
    await audit(ctx.user!.id, 'criar_macro', 'tracker_macros', m.id, null, m, ctx.ip);
    return m;
  });
  r.put('/api/frota/macros/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'macro');
    const b = await ctx.body();
    const [m] = await sql`SELECT * FROM tracker_macros WHERE id = ${id}`;
    if (!m) throw notFound('Macro não encontrada');
    if (m.org_id) await requireOrgFleet(ctx.user!, m.org_id);
    // macro do sistema: a administração edita; a transportadora cria a versão dela (mesmo código) para mudar a obrigatoriedade
    if (!m.org_id && !ctx.user!.is_admin) {
      const orgId = await bodyOrg(ctx, b, true);
      const [own] = await sql`INSERT INTO tracker_macros (org_id, numero, code, label, grupo, tipo, campos, obrigatoria, active)
        VALUES (${orgId}, ${m.numero}, ${m.code}, ${m.label}, ${m.grupo}, ${m.tipo}, ${m.campos}::jsonb, ${b.obrigatoria != null ? v.bool(b.obrigatoria) : m.obrigatoria}, ${b.active != null ? v.bool(b.active) : true})
        ON CONFLICT DO NOTHING RETURNING *`;
      if (!own) {
        const [upd] = await sql`UPDATE tracker_macros SET obrigatoria = ${b.obrigatoria != null ? v.bool(b.obrigatoria) : m.obrigatoria}, active = ${b.active != null ? v.bool(b.active) : true}
                                WHERE org_id = ${orgId} AND code = ${m.code} RETURNING *`;
        await audit(ctx.user!.id, 'editar_macro', 'tracker_macros', upd?.id ?? null, m, upd, ctx.ip);
        return upd;
      }
      await audit(ctx.user!.id, 'editar_macro', 'tracker_macros', own.id, m, own, ctx.ip);
      return own;
    }
    if (m.tipo === 'emergencia' && b.active === false) throw badRequest('As macros de emergência não podem ser desativadas');
    const [upd] = await sql`UPDATE tracker_macros SET label = ${b.label != null ? v.str(b.label, 'nome', 2, 60) : m.label}, obrigatoria = ${b.obrigatoria != null ? v.bool(b.obrigatoria) : m.obrigatoria},
                              active = ${b.active != null ? v.bool(b.active) : m.active} WHERE id = ${id} RETURNING *`;
    await audit(ctx.user!.id, 'editar_macro', 'tracker_macros', id, m, upd, ctx.ip);
    return upd;
  });
  r.get('/api/frota/macro-eventos', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const st = ctx.query.get('status');
    const user = v.optUuid(ctx.query.get('user_id'), 'motorista');
    if (user) await requireManageDriver(ctx.user!, user);
    const rows = await sql`
      SELECT e.id, e.code, e.label, e.tipo, e.status, e.data, e.response, e.game_x, e.game_z, e.speed_kmh::float8, e.fuel_pct::float8, e.game_time_min, e.posicao_origem,
             e.created_at, e.responded_at, e.user_id, u.name AS driver, l.code AS load_code, v.plate, r.name AS respondido_por
        FROM tracker_macro_events e JOIN users u ON u.id = e.user_id LEFT JOIN freight_loads l ON l.id = e.load_id LEFT JOIN vehicles v ON v.id = e.vehicle_id
        LEFT JOIN users r ON r.id = e.responded_by
       WHERE true ${orgWhere(ids, sql`e.org_id`)} ${st ? sql`AND e.status = ${st}` : sql``} ${user ? sql`AND e.user_id = ${user}` : sql``}
       ORDER BY (e.status = 'pendente') DESC, e.id DESC LIMIT 200`;
    return rows.map((x: any) => ({ ...x, id: Number(x.id) }));
  });
  r.post('/api/frota/macro-eventos/:id/responder', 'user', async (ctx) => {
    const b = await ctx.body();
    const decisao = v.oneOf(b.decisao, 'decisão', ['aprovada', 'reprovada', 'aprovada_limite'] as const);
    const limite = decisao === 'aprovada_limite' ? v.num(b.limite_onc, 'limite (ONC)', 0.01, 1e7) : v.optNum(b.limite_onc, 'limite (ONC)', 0, 1e7);
    return respondMacro(ctx.user!, v.int(Number(ctx.params.id), 'solicitação', 1), decisao, { limite_onc: limite, texto: v.optStr(b.texto, 'resposta', 300) }, ctx.ip);
  });

  // ---------------- bloqueios ----------------
  r.get('/api/frota/bloqueios', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const rows = await sql`
      SELECT b.*, u.name AS driver, rq.name AS solicitado_por, rl.name AS liberado_por, v.plate
        FROM vehicle_blocks b JOIN users u ON u.id = b.user_id LEFT JOIN users rq ON rq.id = b.requested_by LEFT JOIN users rl ON rl.id = b.released_by
        LEFT JOIN vehicles v ON v.id = b.vehicle_id
       WHERE true ${orgWhere(ids, sql`b.org_id`)} ORDER BY (b.status IN ('aguardando_parada','ativo','desbloqueio_solicitado')) DESC, b.requested_at DESC LIMIT 200`;
    return { bloqueios: rows.map((x: any) => ({ ...x, label: BLOCK_MOTIVOS[x.motivo] })), motivos: BLOCK_MOTIVOS,
             limite_sdk: 'O SDK de telemetria do ETS2 só lê o jogo: o bloqueio não desliga o caminhão. Ele vale dentro do app (reserva de frete, saída do pátio, filas e conclusão da entrega) e só é aplicado com o veículo parado.' };
  });
  r.post('/api/frota/bloqueios', 'user', async (ctx) => {
    const b = await ctx.body();
    const userId = v.uuid(b.user_id, 'motorista');
    await requireManageDriver(ctx.user!, userId);
    const motivo = v.oneOf(b.motivo, 'motivo', Object.keys(BLOCK_MOTIVOS) as string[]);
    return requestBlock(ctx.user!, userId, motivo, v.optStr(b.note, 'observação', 500), { ip: ctx.ip });
  });
  r.post('/api/frota/bloqueios/:id/liberar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'bloqueio');
    const [blk] = await sql`SELECT user_id FROM vehicle_blocks WHERE id = ${id}`;
    if (!blk) throw notFound('Bloqueio não encontrado');
    await requireManageDriver(ctx.user!, blk.user_id);
    const b = await ctx.body();
    return releaseBlock(ctx.user!, id, v.optStr(b.note, 'observação', 500), ctx.ip);
  });

  // ---------------- planos de viagem e rotas ----------------
  r.get('/api/frota/planos', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const st = ctx.query.get('status');
    const rows = await sql`
      SELECT p.*, u.name AS driver, l.code AS load_code, l.status::text AS load_status, pr.name AS proposto_por
        FROM trip_plans p JOIN users u ON u.id = p.user_id JOIN freight_loads l ON l.id = p.load_id LEFT JOIN users pr ON pr.id = p.proposed_by
       WHERE ${st ? sql`p.status = ${st}` : sql`(p.status IN ('ativo','proposta') AND l.status NOT IN ('entregue','cancelado'))`} ${orgWhere(ids, sql`p.org_id`)}
       ORDER BY (p.status = 'proposta') DESC, p.created_at DESC LIMIT 200`;
    return rows.map(planOut);
  });
  r.post('/api/frota/planos/:id/decidir', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'plano');
    const b = await ctx.body();
    const [p] = await sql`SELECT * FROM trip_plans WHERE id = ${id}`;
    if (!p) throw notFound('Rota não encontrada');
    if (p.status !== 'proposta') throw conflict('Esta rota já foi decidida');
    await requireManageDriver(ctx.user!, p.user_id);
    const aprovar = v.bool(b.aprovar);
    const note = v.optStr(b.note, 'observação', 500);
    await sql.begin(async (tx) => {
      if (aprovar) await tx`UPDATE trip_plans SET status = 'substituido' WHERE load_id = ${p.load_id} AND status = 'ativo'`;
      await tx`UPDATE trip_plans SET status = ${aprovar ? 'ativo' : 'reprovado'}, decided_by = ${ctx.user!.id}, decided_at = now(), note = COALESCE(${note}, note) WHERE id = ${id}`;
    });
    await sendToDriver(ctx.user!.id, p.user_id, `Rota proposta ${aprovar ? 'APROVADA' : 'REPROVADA'}.${note ? ` ${note}` : ''}`, { kind: 'autorizacao', priority: 'alta', org_id: p.org_id, central: true });
    await audit(ctx.user!.id, aprovar ? 'aprovar_rota' : 'reprovar_rota', 'trip_plans', id, { status: 'proposta' }, { status: aprovar ? 'ativo' : 'reprovado' }, ctx.ip, note ?? undefined);
    return { ok: true };
  });
  r.put('/api/frota/planos/carga/:loadId', 'user', async (ctx) => {
    const loadId = v.uuid(ctx.params.loadId, 'carga');
    const [l] = await sql`SELECT driver_user_id FROM freight_loads WHERE id = ${loadId} AND status NOT IN ('entregue','cancelado')`;
    if (!l) throw notFound('Carga não encontrada ou já concluída');
    await requireManageDriver(ctx.user!, l.driver_user_id);
    const b = await ctx.body();
    let [p] = await sql`SELECT * FROM trip_plans WHERE load_id = ${loadId} AND status = 'ativo'`;
    if (!p) p = await createPlanForLoad(loadId);
    const paradas = (Array.isArray(b.paradas) ? b.paradas : p.paradas ?? []).slice(0, 20).map((x: any) => ({ tipo: v.oneOf(x.tipo ?? 'obrigatoria', 'tipo de parada', ['descanso', 'pernoite', 'obrigatoria', 'pesagem', 'pedagio', 'abastecimento'] as const),
      descricao: v.str(x.descricao, 'parada', 1, 200), estabelecimento_id: v.optUuid(x.estabelecimento_id, 'estabelecimento') }));
    const [upd] = await sql`UPDATE trip_plans SET pontos = ${b.pontos !== undefined ? await parsePoints(b.pontos) : p.pontos}::jsonb, rodovias = ${b.rodovias !== undefined ? strList(b.rodovias) : p.rodovias}::text[],
                              paradas = ${paradas}::jsonb, corredor_m = ${b.corredor_m != null ? v.int(Number(b.corredor_m), 'corredor', 300, 50000) : p.corredor_m},
                              note = ${b.note !== undefined ? v.optStr(b.note, 'observação', 500) : p.note}, decided_by = ${ctx.user!.id}, decided_at = now()
                             WHERE id = ${p.id} RETURNING *`;
    await sendToDriver(ctx.user!.id, l.driver_user_id, 'A central atualizou o plano de viagem da sua carga. Confira em Viagem no rastreador.', { kind: 'operacional', priority: 'alta', requires_ack: true, org_id: p.org_id, central: true });
    await audit(ctx.user!.id, 'editar_rota', 'trip_plans', p.id, { pontos: p.pontos, rodovias: p.rodovias, paradas: p.paradas }, { pontos: upd.pontos, rodovias: upd.rodovias, paradas: upd.paradas }, ctx.ip);
    return planOut(upd);
  });
  r.post('/api/frota/planos/carga/:loadId/gerar', 'user', async (ctx) => {
    const loadId = v.uuid(ctx.params.loadId, 'carga');
    const [l] = await sql`SELECT driver_user_id FROM freight_loads WHERE id = ${loadId} AND status NOT IN ('entregue','cancelado')`;
    if (!l) throw notFound('Carga não encontrada ou já concluída');
    if (l.driver_user_id !== ctx.user!.id) await requireManageDriver(ctx.user!, l.driver_user_id);
    const p = await createPlanForLoad(loadId);
    await fillPlanCoords(loadId);
    return planOut(p);
  });

  // ---------------- cercas virtuais e lugares do mapa ----------------
  r.get('/api/frota/cercas', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    return sql`SELECT g.*, o.name AS empresa FROM geofences g LEFT JOIN organizations o ON o.id = g.org_id
                WHERE g.active ${ids ? sql`AND (g.org_id IS NULL OR g.org_id IN ${sql(ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])})` : sql``} ORDER BY g.created_at DESC`;
  });
  r.post('/api/frota/cercas', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b);
    const pos = await pointFrom(b);
    const [g] = await sql`INSERT INTO geofences (org_id, name, kind, game_x, game_z, raio_m, created_by)
      VALUES (${orgId}, ${v.str(b.name, 'nome', 2, 80)}, ${v.oneOf(b.kind, 'tipo', ['autorizado', 'restrito'] as const)}, ${pos.x}, ${pos.z}, ${v.int(Number(b.raio_m ?? 1000), 'raio', 50, 100000)}, ${ctx.user!.id}) RETURNING *`;
    await audit(ctx.user!.id, 'criar_cerca', 'geofences', g.id, null, g, ctx.ip);
    return g;
  });
  r.del('/api/frota/cercas/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'cerca');
    const [g] = await sql`SELECT * FROM geofences WHERE id = ${id}`;
    if (!g) throw notFound();
    if (g.org_id) await requireOrgFleet(ctx.user!, g.org_id); else if (!ctx.user!.is_admin) throw forbidden('Cerca do sistema: só a administração remove');
    await sql`UPDATE geofences SET active = false WHERE id = ${id}`;
    await audit(ctx.user!.id, 'remover_cerca', 'geofences', id, g, null, ctx.ip);
    return { ok: true };
  });
  r.get('/api/frota/lugares', 'user', async (ctx) => {
    await scopeFor(ctx);
    const q = ctx.query.get('q');
    return sql`SELECT id, name, kind, x, z, source, samples, game_city_id, game_company_id, updated_at FROM game_places
                ${q ? sql`WHERE name ILIKE ${'%' + q + '%'}` : sql``} ORDER BY kind, name LIMIT 500`;
  });
  r.post('/api/frota/lugares', 'user', async (ctx) => {
    await scopeFor(ctx);
    const b = await ctx.body();
    const pos = await pointFrom(b);
    const [p] = await sql`INSERT INTO game_places (name, kind, x, z, source, map_mod) VALUES (${v.str(b.name, 'nome', 1, 120)}, ${v.oneOf(b.kind ?? 'ponto', 'tipo', ['cidade', 'empresa', 'ponto'] as const)},
                          ${pos.x}, ${pos.z}, 'manual', ${v.optStr(b.map_mod, 'mapa', 60)}) RETURNING *`;
    await audit(ctx.user!.id, 'cadastrar_lugar_mapa', 'game_places', p.id, null, p, ctx.ip);
    return p;
  });

  // ---------------- rede conveniada ----------------
  r.get('/api/frota/conveniados', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const orgId = ids?.length === 1 ? ids[0] : null;
    const rows = await sql`
      SELECT e.*, e.limite_despesa_cents::float8 AS limite_despesa_cents, o.name AS empresa,
             ${orgId ? sql`(e.org_id = ${orgId} OR n.org_id IS NOT NULL)` : sql`NULL::boolean`} AS na_rede, n.limite_despesa_cents::float8 AS limite_rede_cents,
             (SELECT COUNT(*)::int FROM card_transactions t WHERE t.establishment_id = e.id ${orgId ? sql`AND t.org_id = ${orgId}` : sql``}) AS usos
        FROM establishments e LEFT JOIN organizations o ON o.id = e.org_id
        LEFT JOIN fleet_network n ON n.establishment_id = e.id AND n.org_id = ${orgId}
       WHERE e.status <> 'descredenciado' AND ${ids ? sql`(e.org_id IN ${sql(ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])}
             OR (e.org_id IS NULL AND (cardinality(e.restrito_a) = 0 OR e.restrito_a && ${ids}::uuid[])))` : sql`true`}
       ORDER BY e.kind, e.name`;
    return { estabelecimentos: rows, tipos: ESTAB_KINDS, org_id: orgId };
  });
  r.post('/api/frota/conveniados', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b);
    if (!orgId && !ctx.user!.is_admin && !caps(ctx.user!).includes('frota')) throw forbidden('O cadastro geral é da administração');
    const e = await estabFields(b);
    const [row] = await sql`INSERT INTO establishments (org_id, name, kind, cidade, rodovia, place_id, game_x, game_z, raio_m, servicos, precos, horario, limite_despesa_cents, status, restrito_a, created_by)
      VALUES (${orgId}, ${e.name}, ${e.kind}, ${e.cidade}, ${e.rodovia}, ${e.place_id}, ${e.x}, ${e.z}, ${e.raio_m}, ${e.servicos}::text[], ${e.precos}::jsonb, ${e.horario}, ${e.limite},
              ${e.status}, ${orgId ? [] : e.restrito_a}::uuid[], ${ctx.user!.id}) RETURNING *`;
    await audit(ctx.user!.id, 'cadastrar_estabelecimento', 'establishments', row.id, null, row, ctx.ip);
    return row;
  });
  r.put('/api/frota/conveniados/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'estabelecimento');
    const [old] = await sql`SELECT * FROM establishments WHERE id = ${id}`;
    if (!old) throw notFound();
    if (old.org_id) await requireOrgFleet(ctx.user!, old.org_id); else if (!ctx.user!.is_admin && !caps(ctx.user!).includes('frota')) throw forbidden('O cadastro geral é da administração');
    const e = await estabFields({ ...old, game_x: old.game_x, game_z: old.game_z, limite_despesa_onc: old.limite_despesa_cents != null ? num(old.limite_despesa_cents) / 100 : null, ...(await ctx.body()) });
    const [row] = await sql`UPDATE establishments SET name = ${e.name}, kind = ${e.kind}, cidade = ${e.cidade}, rodovia = ${e.rodovia}, place_id = ${e.place_id}, game_x = ${e.x}, game_z = ${e.z},
                              raio_m = ${e.raio_m}, servicos = ${e.servicos}::text[], precos = ${e.precos}::jsonb, horario = ${e.horario}, limite_despesa_cents = ${e.limite}, status = ${e.status},
                              restrito_a = ${old.org_id ? [] : e.restrito_a}::uuid[], updated_at = now() WHERE id = ${id} RETURNING *`;
    await audit(ctx.user!.id, 'editar_estabelecimento', 'establishments', id, old, row, ctx.ip);
    return row;
  });
  r.post('/api/frota/conveniados/:id/rede', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'estabelecimento');
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b, true);
    const [e] = await sql`SELECT org_id, restrito_a FROM establishments WHERE id = ${id} AND status = 'ativo'`;
    if (!e || e.org_id) throw badRequest('Só estabelecimentos do cadastro geral entram na rede de uma empresa');
    if (e.restrito_a?.length && !e.restrito_a.includes(orgId)) throw forbidden('Este estabelecimento é restrito a outras empresas');
    const lim = v.optNum(b.limite_despesa_onc, 'limite', 0, 1e7);
    if (v.bool(b.remover)) await sql`DELETE FROM fleet_network WHERE org_id = ${orgId} AND establishment_id = ${id}`;
    else await sql`INSERT INTO fleet_network (org_id, establishment_id, limite_despesa_cents, added_by) VALUES (${orgId}, ${id}, ${lim != null ? Math.round(lim * 100) : null}, ${ctx.user!.id})
                   ON CONFLICT (org_id, establishment_id) DO UPDATE SET limite_despesa_cents = EXCLUDED.limite_despesa_cents`;
    await audit(ctx.user!.id, v.bool(b.remover) ? 'remover_da_rede' : 'homologar_na_rede', 'establishments', id, null, { org_id: orgId, limite: lim }, ctx.ip);
    return { ok: true };
  });

  // ---------------- configuração da frota ----------------
  r.get('/api/frota/config', 'user', async (ctx) => {
    const orgId = v.uuid(ctx.query.get('org_id'), 'empresa');
    await requireOrgFleet(ctx.user!, orgId);
    const s = await allSettings();
    return { ...(await fleetSettings(orgId)), risco_padrao: s.risco ?? {}, tacografo: s.tacografo ?? {}, tipos_risco: RISK_KINDS };
  });
  r.put('/api/frota/config', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = v.uuid(b.org_id, 'empresa');
    await requireOrgFleet(ctx.user!, orgId);
    const old = await fleetSettings(orgId);
    const risco: Record<string, any> = {};
    for (const [k, x] of Object.entries(b.risco ?? {})) {
      if (!RISK_KINDS[k]) continue;
      const r1: any = x;
      risco[k] = { nivel: v.oneOf(r1.nivel ?? 'amarelo', 'nível', LEVELS), acoes: (Array.isArray(r1.acoes) ? r1.acoes : []).filter((a: string) => ['notificar', 'esclarecimento', 'restringir', 'bloquear'].includes(a)) };
    }
    const faixas = (Array.isArray(b.bonus?.faixas) ? b.bonus.faixas : []).slice(0, 6).map((f: any) => ({ min: v.int(Number(f.min), 'pontuação mínima', 0, 100), onc: v.num(f.onc, 'bônus (ONC)', 0, 1e6) }));
    const row = { checklist_obrigatorio: v.bool(b.checklist_obrigatorio ?? old.checklist_obrigatorio), checklist_aprovacao: v.bool(b.checklist_aprovacao ?? old.checklist_aprovacao),
      motorista_pode_rotear: v.bool(b.motorista_pode_rotear ?? old.motorista_pode_rotear), somente_rede: v.bool(b.somente_rede ?? old.somente_rede),
      corredor_m: v.int(Number(b.corredor_m ?? old.corredor_m), 'corredor', 300, 50000), parada_max_min: v.int(Number(b.parada_max_min ?? old.parada_max_min), 'parada máxima', 5, 1440) };
    const bonus = { ativo: v.bool(b.bonus?.ativo), faixas };
    await sql`INSERT INTO fleet_settings (org_id, checklist_obrigatorio, checklist_aprovacao, motorista_pode_rotear, somente_rede, corredor_m, parada_max_min, risco, bonus, updated_at)
              VALUES (${orgId}, ${row.checklist_obrigatorio}, ${row.checklist_aprovacao}, ${row.motorista_pode_rotear}, ${row.somente_rede}, ${row.corredor_m}, ${row.parada_max_min},
                      ${risco}::jsonb, ${bonus}::jsonb, now())
              ON CONFLICT (org_id) DO UPDATE SET checklist_obrigatorio = EXCLUDED.checklist_obrigatorio, checklist_aprovacao = EXCLUDED.checklist_aprovacao,
                motorista_pode_rotear = EXCLUDED.motorista_pode_rotear, somente_rede = EXCLUDED.somente_rede, corredor_m = EXCLUDED.corredor_m,
                parada_max_min = EXCLUDED.parada_max_min, risco = EXCLUDED.risco, bonus = EXCLUDED.bonus, updated_at = now()`;
    await audit(ctx.user!.id, 'configurar_frota', 'fleet_settings', orgId, old, { ...row, risco, bonus }, ctx.ip);
    return fleetSettings(orgId);
  });
  // regras globais (administração): tacógrafo e risco
  r.put('/api/frota/regras', 'user', async (ctx) => {
    if (!ctx.user!.is_admin && !caps(ctx.user!).includes('frota')) throw forbidden('Somente a administração ou o Gerente de Logística');
    const b = await ctx.body();
    const s = await allSettings();
    if (b.tacografo) {
      const t = b.tacografo, o = s.tacografo ?? {};
      const tac = { base_tempo: v.oneOf(t.base_tempo ?? o.base_tempo ?? 'jogo', 'base de tempo', ['jogo', 'real'] as const),
        direcao_continua_max_min: v.int(Number(t.direcao_continua_max_min ?? o.direcao_continua_max_min ?? 330), 'direção contínua', 30, 1440),
        pausa_min: v.int(Number(t.pausa_min ?? o.pausa_min ?? 30), 'pausa', 5, 600), jornada_max_min: v.int(Number(t.jornada_max_min ?? o.jornada_max_min ?? 600), 'jornada', 60, 1440),
        interjornada_min: v.int(Number(t.interjornada_min ?? o.interjornada_min ?? 660), 'interjornada', 60, 2880),
        tolerancia_velocidade_pct: v.num(t.tolerancia_velocidade_pct ?? o.tolerancia_velocidade_pct ?? 10, 'tolerância', 0, 50),
        frenagem_brusca_kmh_s: v.num(t.frenagem_brusca_kmh_s ?? o.frenagem_brusca_kmh_s ?? 25, 'frenagem brusca', 5, 100),
        parado_descanso_min: v.int(Number(t.parado_descanso_min ?? o.parado_descanso_min ?? 15), 'parado = descanso', 1, 240),
        perda_telemetria_s: v.int(Number(t.perda_telemetria_s ?? o.perda_telemetria_s ?? 90), 'perda de telemetria', 30, 3600) };
      await sql`UPDATE settings SET value = ${tac}::jsonb, updated_at = now() WHERE key = 'tacografo'`;
      await audit(ctx.user!.id, 'regras_tacografo', 'settings', 'tacografo', o, tac, ctx.ip);
    }
    if (b.risco) {
      const out: Record<string, any> = { ...(s.risco ?? {}) };
      for (const [k, x] of Object.entries(b.risco)) {
        if (!RISK_KINDS[k]) continue;
        const r1: any = x;
        out[k] = { nivel: v.oneOf(r1.nivel ?? 'amarelo', 'nível', LEVELS), acoes: (Array.isArray(r1.acoes) ? r1.acoes : []).filter((a: string) => ['notificar', 'esclarecimento', 'restringir', 'bloquear'].includes(a)) };
      }
      await sql`UPDATE settings SET value = ${out}::jsonb, updated_at = now() WHERE key = 'risco'`;
      await audit(ctx.user!.id, 'regras_risco', 'settings', 'risco', s.risco, out, ctx.ip);
    }
    invalidateSettings();
    const s2 = await allSettings();
    return { tacografo: s2.tacografo, risco: s2.risco };
  });

  // ---------------- cartões e despesas ----------------
  r.get('/api/frota/cartoes', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    return sql`
      SELECT c.*, u.name AS driver, v.plate, o.name AS empresa,
             (SELECT COALESCE(SUM(amount_cents), 0)::float8 FROM card_transactions t WHERE t.card_id = c.id AND t.status = 'aprovada' AND t.created_at >= date_trunc('day', now())) AS gasto_hoje_cents,
             (SELECT COALESCE(SUM(amount_cents), 0)::float8 FROM card_transactions t WHERE t.card_id = c.id AND t.status = 'aprovada' AND t.created_at >= date_trunc('month', now())) AS gasto_mes_cents
        FROM fuel_cards c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN vehicles v ON v.id = c.vehicle_id JOIN organizations o ON o.id = c.org_id
       WHERE true ${orgWhere(ids, sql`c.org_id`)} ORDER BY c.active DESC, c.created_at DESC`;
  });
  r.post('/api/frota/cartoes', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b, true);
    const userId = v.optUuid(b.user_id, 'motorista'), vehicleId = v.optUuid(b.vehicle_id, 'veículo');
    if (!userId && !vehicleId) throw badRequest('Escolha o motorista ou o caminhão do cartão');
    if (userId) await requireManageDriver(ctx.user!, userId);
    if (vehicleId) { const [vv] = await sql`SELECT owner_org_id FROM vehicles WHERE id = ${vehicleId}`; if (!vv || (vv.owner_org_id !== orgId && !ctx.user!.is_admin)) throw forbidden('O caminhão não é da empresa'); }
    const numero = `ONC ${Array.from({ length: 4 }, () => String(Math.floor(1000 + Math.random() * 9000))).join(' ')}`;
    const [c] = await sql`INSERT INTO fuel_cards (org_id, user_id, vehicle_id, numero, limites, combustiveis, estabelecimentos, created_by)
      VALUES (${orgId}, ${userId}, ${vehicleId}, ${numero}, ${cardLimits(b.limites)}::jsonb, ${strList(b.combustiveis, ['diesel_s10'])}::text[], ${uuidList(b.estabelecimentos)}::uuid[], ${ctx.user!.id}) RETURNING *`;
    await audit(ctx.user!.id, 'emitir_cartao', 'fuel_cards', c.id, null, c, ctx.ip);
    if (userId) await sendToDriver(ctx.user!.id, userId, `Cartão de abastecimento virtual ${numero} emitido. Limites no rastreador (Cartão).`, { kind: 'operacional', org_id: orgId, central: true });
    return c;
  });
  r.put('/api/frota/cartoes/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'cartão');
    const [c] = await sql`SELECT * FROM fuel_cards WHERE id = ${id}`;
    if (!c) throw notFound();
    await requireOrgFleet(ctx.user!, c.org_id);
    const b = await ctx.body();
    const [u] = await sql`UPDATE fuel_cards SET limites = ${b.limites ? cardLimits(b.limites) : c.limites}::jsonb, combustiveis = ${b.combustiveis ? strList(b.combustiveis, ['diesel_s10']) : c.combustiveis}::text[],
                            estabelecimentos = ${b.estabelecimentos ? uuidList(b.estabelecimentos) : c.estabelecimentos}::uuid[], active = ${b.active != null ? v.bool(b.active) : c.active} WHERE id = ${id} RETURNING *`;
    await audit(ctx.user!.id, 'editar_cartao', 'fuel_cards', id, c, u, ctx.ip);
    return u;
  });
  r.get('/api/frota/transacoes', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const st = ctx.query.get('status');
    return sql`
      SELECT t.id, t.kind, t.combustivel, t.litros::float8, t.amount_cents::float8, t.status, t.motivo, t.origem, t.comprovante, t.created_at, t.org_id,
             u.name AS driver, e.name AS estabelecimento, e.kind AS estabelecimento_tipo, c.numero AS cartao, l.code AS load_code
        FROM card_transactions t LEFT JOIN users u ON u.id = t.user_id LEFT JOIN establishments e ON e.id = t.establishment_id LEFT JOIN fuel_cards c ON c.id = t.card_id
        LEFT JOIN freight_loads l ON l.id = t.load_id
       WHERE true ${orgWhere(ids, sql`t.org_id`)} ${st ? sql`AND t.status = ${st}` : sql``} ORDER BY t.created_at DESC LIMIT 300`;
  });
  r.post('/api/frota/despesas', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b, true);
    const userId = v.optUuid(b.user_id, 'motorista');
    if (userId) await requireManageDriver(ctx.user!, userId);
    const t = await chargeExpense({ orgId: orgId!, userId, establishmentId: v.optUuid(b.establishment_id, 'estabelecimento'), kind: v.oneOf(b.kind, 'tipo', ['abastecimento', 'manutencao', 'emergencia'] as const),
      litros: v.optNum(b.litros, 'litros', 0, 5000), combustivel: v.optStr(b.combustivel, 'combustível', 30), amountCents: Math.round(v.num(b.valor_onc, 'valor (ONC)', 0.01, 1e7) * 100),
      origem: 'central', motivo: v.optStr(b.motivo, 'motivo', 300), decidedBy: ctx.user!.id, loadId: v.optUuid(b.load_id, 'carga') });
    await audit(ctx.user!.id, 'lancar_despesa_frota', 'card_transactions', t.id, null, t, ctx.ip);
    if (t.status !== 'aprovada') await raiseRisk({ kind: t.kind === 'abastecimento' ? 'abastecimento_irregular' : 'manutencao_irregular', userId, orgId, origem: 'sistema',
      title: `Despesa ${t.status}: ${t.motivo ?? ''}`, data: { transacao: t.id }, dedupe: `desp:${t.id}` });
    return t;
  });
  r.get('/api/frota/transacoes/:id/comprovante', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'transação');
    const [t] = await sql`
      SELECT t.*, t.amount_cents::float8 AS amount, t.litros::float8 AS litros, u.name AS driver, e.name AS estabelecimento, e.cidade, c.numero AS cartao, o.name AS empresa, l.code AS load_code,
             d.name AS decidido_por
        FROM card_transactions t JOIN organizations o ON o.id = t.org_id LEFT JOIN users u ON u.id = t.user_id LEFT JOIN establishments e ON e.id = t.establishment_id
        LEFT JOIN fuel_cards c ON c.id = t.card_id LEFT JOIN freight_loads l ON l.id = t.load_id LEFT JOIN users d ON d.id = t.decided_by WHERE t.id = ${id}`;
    if (!t) throw notFound();
    if (t.user_id !== ctx.user!.id) await requireOrgFleet(ctx.user!, t.org_id);
    const pdf = new PdfReport(t.comprovante ?? 'Despesa', '', 'ONOOBI AGRO LOG — CARTÃO DE FROTA VIRTUAL');
    pdf.heading(t.status === 'aprovada' ? 'Comprovante virtual de despesa' : `Registro de despesa ${t.status}`);
    pdf.text('Documento virtual do jogo, sem validade fiscal. Valores em ONOOBI COINS (ONC), moeda virtual sem conversão para dinheiro real.', 8.5, { color: '#7a5a00' });
    pdf.space(4);
    pdf.stats([['Valor', brl(t.amount)], ['Situação', t.status], ['Tipo', t.kind], ['Data', dt(t.created_at)]]);
    pdf.table(['Campo', 'Informação'], [['Comprovante', t.comprovante ?? '—'], ['Empresa', t.empresa], ['Motorista', t.driver ?? '—'], ['Cartão', t.cartao ?? '—'],
      ['Estabelecimento', t.estabelecimento ? `${t.estabelecimento}${t.cidade ? ` — ${t.cidade}` : ''}` : 'Fora da rede / não cadastrado'], ['Combustível', t.combustivel ?? '—'],
      ['Litros', t.litros != null ? `${t.litros.toLocaleString('pt-BR')} L` : '—'], ['Carga', t.load_code ?? '—'], ['Origem do registro', t.origem === 'telemetria' ? 'Detectado pela telemetria do jogo (estimado)' : t.origem],
      ['Motivo/observação', t.motivo ?? '—'], ['Autorizado por', t.decidido_por ?? (t.status === 'aprovada' ? 'Regras do cartão' : '—')]], [1, 2.4]);
    return new Response(pdf.toBytes(), { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${t.comprovante ?? 'despesa'}.pdf"` } });
  });

  // ---------------- checklists ----------------
  r.get('/api/frota/checklists', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const st = ctx.query.get('status');
    return sql`
      SELECT c.*, u.name AS driver, l.code AS load_code, v.plate, r.name AS revisado_por
        FROM trip_checklists c JOIN users u ON u.id = c.user_id JOIN freight_loads l ON l.id = c.load_id LEFT JOIN vehicles v ON v.id = c.vehicle_id LEFT JOIN users r ON r.id = c.reviewed_by
       WHERE true ${orgWhere(ids, sql`c.org_id`)} ${st ? sql`AND c.status = ${st}` : sql``} ORDER BY (c.status = 'enviado') DESC, c.created_at DESC LIMIT 200`;
  });
  r.post('/api/frota/checklists/:id/revisar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'checklist');
    const [c] = await sql`SELECT * FROM trip_checklists WHERE id = ${id}`;
    if (!c) throw notFound();
    await requireManageDriver(ctx.user!, c.user_id);
    const b = await ctx.body();
    const aprovar = v.bool(b.aprovar);
    const note = v.optStr(b.note, 'observação', 500);
    await sql`UPDATE trip_checklists SET status = ${aprovar ? 'aprovado' : 'reprovado'}, reviewed_by = ${ctx.user!.id}, reviewed_at = now(), review_note = ${note} WHERE id = ${id}`;
    await sendToDriver(ctx.user!.id, c.user_id, `Checklist ${aprovar ? 'APROVADO: saída liberada' : 'REPROVADO'}.${note ? ` ${note}` : ''}`, { kind: 'autorizacao', priority: 'alta', org_id: c.org_id, central: true });
    await audit(ctx.user!.id, aprovar ? 'aprovar_checklist' : 'reprovar_checklist', 'trip_checklists', id, { status: c.status }, { status: aprovar ? 'aprovado' : 'reprovado' }, ctx.ip, note ?? undefined);
    return { ok: true };
  });

  // ---------------- tacógrafo ----------------
  r.get('/api/frota/tacografo', 'user', async (ctx) => {
    const userId = v.uuid(ctx.query.get('user_id'), 'motorista');
    await requireManageDriver(ctx.user!, userId);
    return tachograph({ userId, loadId: v.optUuid(ctx.query.get('load_id'), 'carga'), de: ctx.query.get('de'), ate: ctx.query.get('ate') });
  });
  r.get('/api/tacografo/pdf', 'user', async (ctx) => {
    const userId = v.uuid(ctx.query.get('user_id') ?? ctx.user!.id, 'motorista');
    if (userId !== ctx.user!.id) await requireManageDriver(ctx.user!, userId);
    const t = await tachograph({ userId, loadId: v.optUuid(ctx.query.get('load_id'), 'carga'), de: ctx.query.get('de'), ate: ctx.query.get('ate') });
    return new Response(tachoPdf(t), { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="tacografo-${(t.motorista ?? 'motorista').replace(/\W+/g, '-')}.pdf"` } });
  });

  // ---------------- risco ----------------
  r.get('/api/frota/risco', 'user', async (ctx) => {
    const { ids } = await scopeFor(ctx);
    const st = ctx.query.get('status') ?? 'abertos';
    const lvl = ctx.query.get('level');
    const rows = await sql`
      SELECT r.id, r.kind, r.level, r.title, r.data, r.origem, r.status, r.acoes, r.created_at, r.resolved_at, r.resolution, r.user_id, r.org_id,
             u.name AS driver, l.code AS load_code, rs.name AS resolvido_por
        FROM risk_events r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN freight_loads l ON l.id = r.load_id LEFT JOIN users rs ON rs.id = r.resolved_by
       WHERE ${st === 'abertos' ? sql`r.status IN ('aberto','esclarecimento')` : st === 'todos' ? sql`true` : sql`r.status = ${st}`}
         ${lvl ? sql`AND r.level = ${lvl}` : sql``} ${orgWhere(ids, sql`r.org_id`)}
       ORDER BY CASE r.level WHEN 'vermelho' THEN 0 WHEN 'laranja' THEN 1 WHEN 'amarelo' THEN 2 ELSE 3 END, r.id DESC LIMIT 300`;
    return { eventos: rows.map((x: any) => ({ ...x, id: Number(x.id), label: RISK_KINDS[x.kind] ?? x.kind })), tipos: RISK_KINDS };
  });
  r.post('/api/frota/risco/:id/resolver', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'ocorrência', 1);
    const [e] = await sql`SELECT * FROM risk_events WHERE id = ${id}`;
    if (!e) throw notFound();
    if (e.user_id) await requireManageDriver(ctx.user!, e.user_id); else if (e.org_id) await requireOrgFleet(ctx.user!, e.org_id); else if (!isCentralStaff(ctx.user!)) throw forbidden();
    const b = await ctx.body();
    const status = v.oneOf(b.status ?? 'resolvido', 'situação', ['resolvido', 'descartado', 'esclarecimento'] as const);
    const note = v.optStr(b.resolution, 'resolução', 500);
    await sql`UPDATE risk_events SET status = ${status}, resolved_by = ${ctx.user!.id}, resolved_at = ${status === 'esclarecimento' ? null : new Date().toISOString()}::timestamptz, resolution = ${note} WHERE id = ${id}`;
    if (status === 'esclarecimento' && e.user_id) {
      await sendToDriver(ctx.user!.id, e.user_id, `Central de risco pede esclarecimento: ${e.title}.${note ? ` ${note}` : ''}`, { kind: 'operacional', priority: 'alta', requires_ack: true, org_id: e.org_id, central: true });
    }
    await audit(ctx.user!.id, 'tratar_ocorrencia', 'risk_events', String(id), { status: e.status }, { status }, ctx.ip, note ?? undefined);
    publish('staff', { type: 'risco_status', id, status });
    if (e.org_id) publish(`org:${e.org_id}`, { type: 'risco_status', id, status });
    return { ok: true };
  });

  // ---------------- desempenho ----------------
  r.get('/api/frota/desempenho', 'user', async (ctx) => {
    const { scope, ids } = await scopeFor(ctx);
    const ate = ctx.query.get('ate') ? new Date(String(ctx.query.get('ate'))) : new Date();
    const de = ctx.query.get('de') ? new Date(String(ctx.query.get('de'))) : new Date(ate.getTime() - 30 * 86400_000);
    if (!(de < ate)) throw badRequest('Período inválido');
    const orgId = ids?.length === 1 ? ids[0] : null;
    const fs = await fleetSettings(orgId);
    const drivers = await fleetList(scope);
    const out: any[] = [];
    for (const d of drivers.slice(0, 120)) {
      const sc = await driverScore(d.user_id, de, ate, orgId);
      out.push({ user_id: d.user_id, driver: d.driver, ...sc, bonus_cents: bonusFor(sc.score, fs.bonus) });
    }
    out.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return { periodo: { de: de.toISOString(), ate: ate.toISOString() }, motoristas: out, bonus: fs.bonus, org_id: orgId };
  });
  r.post('/api/frota/desempenho/fechar', 'user', async (ctx) => {
    const b = await ctx.body();
    const orgId = await bodyOrg(ctx, b, true);
    const de = new Date(v.str(b.de, 'início', 8, 40)), ate = new Date(v.str(b.ate, 'fim', 8, 40));
    if (!(de < ate) || ate.getTime() - de.getTime() > 93 * 86400_000) throw badRequest('Período inválido (até 3 meses)');
    const fs = await fleetSettings(orgId);
    const drivers = await fleetList({ all: false, orgIds: [orgId!] });
    const res: any[] = [];
    for (const d of drivers) {
      const sc = await driverScore(d.user_id, de, ate, orgId);
      if (sc.score == null) continue;
      const bonus = v.bool(b.pagar_bonus) ? bonusFor(sc.score, fs.bonus) : 0;
      const [row] = await sql`INSERT INTO driver_scores (user_id, org_id, periodo_ini, periodo_fim, score, componentes, bonus_cents, created_by)
        VALUES (${d.user_id}, ${orgId}, ${de.toISOString().slice(0, 10)}::date, ${ate.toISOString().slice(0, 10)}::date, ${sc.score}, ${sc.componentes}::jsonb, ${bonus}, ${ctx.user!.id})
        ON CONFLICT (user_id, org_id, periodo_ini, periodo_fim) DO NOTHING RETURNING id`;
      if (!row) { res.push({ driver: d.driver, score: sc.score, ja_fechado: true }); continue; }
      let pago = false;
      if (bonus > 0) {
        try {
          await sql`SELECT onc_transfer(org_wallet(${orgId}), user_wallet(${d.user_id}), ${bonus}::bigint, 'bonus_desempenho', ${`Bônus por desempenho (${sc.score} pontos)`},
                    ${`bonus:${row.id}`}, 'driver_score', NULL, ${ctx.user!.id})`;
          await sql`UPDATE driver_scores SET pago = true WHERE id = ${row.id}`;
          pago = true;
          await notify({ userId: d.user_id, kind: 'bonus', severity: 'sucesso', title: `Bônus por desempenho: ${brl(bonus)}`, body: `Pontuação ${sc.score} no período.`, link: '/carteira' });
        } catch (e: any) { res.push({ driver: d.driver, score: sc.score, erro: e?.message ?? 'Falha no pagamento' }); continue; }
      }
      res.push({ driver: d.driver, score: sc.score, bonus_cents: bonus, pago });
    }
    await audit(ctx.user!.id, 'fechar_desempenho', 'driver_scores', orgId, null, { de, ate, motoristas: res.length }, ctx.ip);
    return { ok: true, resultados: res };
  });

  // ============================================================================================ CENTRAL DE SETORES (administrador)
  const SETORES: Record<string, { label: string; tipo?: string; painel?: string }> = {
    produtor: { label: 'Produtor rural', tipo: 'fazenda' }, transportadora: { label: 'Proprietário de transportadora', tipo: 'transportadora' },
    motorista_autonomo: { label: 'Motorista autônomo', tipo: 'motorista_autonomo' }, cooperativa: { label: 'Cooperativa', tipo: 'cooperativa' },
    industria: { label: 'Indústria', tipo: 'industria' }, armazem: { label: 'Armazém / terminal', tipo: 'terminal' }, loja: { label: 'Loja agropecuária', tipo: 'fornecedor' },
    concessionaria: { label: 'Concessionária', tipo: 'concessionaria' }, gerente_logistica: { label: 'Gerente de Logística', painel: 'logistica' },
    operador_rastreamento: { label: 'Operador de Rastreamento', painel: 'rastreamento' },
  };
  r.get('/api/admin/setor', 'admin', async (ctx) => {
    const [cur] = await sql`SELECT s.*, o.name AS org_name, o.type AS org_type FROM admin_sector s LEFT JOIN organizations o ON o.id = s.org_id WHERE s.user_id = ${ctx.user!.id}`;
    const orgs = await sql`SELECT id, name, type, is_npc, is_demo FROM organizations WHERE status = 'ativa' AND type IN ${sql(Object.values(SETORES).filter((s) => s.tipo).map((s) => s.tipo!))}
                            ORDER BY type, is_npc, name LIMIT 1000`;
    const hist = await sql`SELECT a.action, a.note, a.after, a.at FROM audit_log a WHERE a.actor_user_id = ${ctx.user!.id} AND a.action IN ('admin_setor_entrar','admin_setor_sair') ORDER BY a.id DESC LIMIT 20`;
    return { atual: cur ?? null, setores: Object.entries(SETORES).map(([k, s]) => ({ code: k, ...s, empresas: s.tipo ? orgs.filter((o: any) => o.type === s.tipo) : [] })), historico: hist };
  });
  r.post('/api/admin/setor', 'admin', async (ctx) => {
    const b = await ctx.body();
    const setor = v.oneOf(b.setor, 'setor', Object.keys(SETORES));
    const motivo = v.str(b.motivo, 'motivo da intervenção', 3, 300);
    const def = SETORES[setor];
    let orgId: string | null = null;
    if (def.tipo) {
      orgId = v.uuid(b.org_id, 'empresa');
      const [o] = await sql`SELECT type FROM organizations WHERE id = ${orgId}`;
      if (!o || o.type !== def.tipo) throw badRequest(`Escolha uma empresa do tipo ${def.label}`);
    }
    const [before] = await sql`SELECT * FROM admin_sector WHERE user_id = ${ctx.user!.id}`;
    await sql`INSERT INTO admin_sector (user_id, org_id, painel, motivo, since) VALUES (${ctx.user!.id}, ${orgId}, ${def.painel ?? setor}, ${motivo}, now())
              ON CONFLICT (user_id) DO UPDATE SET org_id = EXCLUDED.org_id, painel = EXCLUDED.painel, motivo = EXCLUDED.motivo, since = now()`;
    await audit(ctx.user!.id, 'admin_setor_entrar', 'admin_sector', orgId, before ?? null, { setor, org_id: orgId, label: def.label }, ctx.ip, motivo);
    return { ok: true, setor, org_id: orgId };
  });
  r.del('/api/admin/setor', 'admin', async (ctx) => {
    const [before] = await sql`DELETE FROM admin_sector WHERE user_id = ${ctx.user!.id} RETURNING *`;
    if (before) await audit(ctx.user!.id, 'admin_setor_sair', 'admin_sector', before.org_id, before, null, ctx.ip, before.motivo);
    return { ok: true };
  });
  r.get('/api/admin/intervencoes', 'admin', async (ctx) => {
    const who = v.optUuid(ctx.query.get('user_id'), 'administrador');
    return sql`SELECT a.id, a.action, a.entity, a.entity_id, a.note, a.after, a.ip, a.at, u.name AS responsavel
                 FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
                WHERE (a.action IN ('admin_setor_entrar','admin_setor_sair','intervencao_admin')) ${who ? sql`AND a.actor_user_id = ${who}` : sql``}
                ORDER BY a.id DESC LIMIT 300`;
  });
}

// ------------------------------------------------------------------------------------------------ auxiliares
function strList(x: unknown, fallback: string[] = []): string[] {
  if (x == null) return fallback;
  const arr = Array.isArray(x) ? x : String(x).split(',');
  return arr.map((s) => String(s).trim()).filter(Boolean).slice(0, 20).map((s) => s.slice(0, 60));
}
function uuidList(x: unknown): string[] { return (Array.isArray(x) ? x : []).slice(0, 100).map((s) => v.uuid(s, 'estabelecimento')); }
function cardLimits(l: any) {
  const o: Record<string, number> = {};
  for (const k of ['diario_onc', 'por_viagem_onc', 'litros_max', 'manutencao_onc', 'emergencia_onc']) {
    const n = v.optNum(l?.[k], k, 0, 1e7);
    if (n != null && n > 0) o[k] = n;
  }
  return o;
}
/** Ponto no mapa do jogo: coordenadas informadas, um lugar aprendido ou a posição atual de um motorista (telemetria). */
async function pointFrom(b: any): Promise<{ x: number; z: number }> {
  if (b.place_id) {
    const [p] = await sql`SELECT x, z FROM game_places WHERE id = ${v.uuid(b.place_id, 'lugar')}`;
    if (!p) throw badRequest('Lugar não encontrado');
    return { x: p.x, z: p.z };
  }
  if (b.from_user_id) {
    const [t] = await sql`SELECT data, updated_at FROM telemetry_state WHERE user_id = ${v.uuid(b.from_user_id, 'motorista')}`;
    const pos = t?.data?.state?.position;
    if (!pos || pos.x == null) throw badRequest('Esse motorista não tem posição da telemetria');
    return { x: Number(pos.x), z: Number(pos.z) };
  }
  return { x: v.num(b.game_x ?? b.x, 'coordenada X do jogo', -1e7, 1e7), z: v.num(b.game_z ?? b.z, 'coordenada Z do jogo', -1e7, 1e7) };
}
async function parsePoints(x: unknown) {
  const arr = Array.isArray(x) ? x.slice(0, 30) : [];
  const out: any[] = [];
  for (const p of arr) {
    const nome = v.str((p as any).nome ?? (p as any).name ?? 'Ponto', 'ponto', 1, 120);
    if ((p as any).place_id || (p as any).x != null || (p as any).game_x != null) { const pt = await pointFrom(p); out.push({ nome, x: pt.x, z: pt.z }); }
    else out.push({ nome, x: null, z: null });
  }
  return out;
}
async function estabFields(b: any) {
  let x: number | null = null, z: number | null = null, placeId: string | null = v.optUuid(b.place_id, 'lugar');
  if (placeId || b.from_user_id || b.game_x != null || b.x != null) ({ x, z } = await pointFrom(b));
  const precos: Record<string, number> = {};
  for (const [k, val] of Object.entries(b.precos ?? {})) { const n = Number(val); if (/^[a-z0-9_]{2,30}$/.test(k) && Number.isFinite(n) && n >= 0 && n < 1e6) precos[k] = n; }
  const lim = v.optNum(b.limite_despesa_onc, 'limite de despesa', 0, 1e7);
  return { name: v.str(b.name, 'nome', 2, 120), kind: v.oneOf(b.kind, 'tipo', Object.keys(ESTAB_KINDS) as string[]), cidade: v.optStr(b.cidade, 'cidade', 120), rodovia: v.optStr(b.rodovia, 'rodovia', 60),
    place_id: placeId, x, z, raio_m: v.int(Number(b.raio_m ?? 600), 'raio', 50, 20000), servicos: strList(b.servicos), precos, horario: v.optStr(b.horario, 'horário', 120),
    limite: lim != null ? Math.round(lim * 100) : null, status: v.oneOf(b.status ?? 'ativo', 'situação', ['ativo', 'suspenso', 'descredenciado'] as const),
    restrito_a: (Array.isArray(b.restrito_a) ? b.restrito_a : []).slice(0, 50).map((s: unknown) => v.uuid(s, 'empresa')) };
}

// ------------------------------------------------------------------------------------------------ PDF do tacógrafo
const SEG_COLOR: Record<string, string> = { direcao: '#2e7d32', parado: '#9e9e9e', descanso: '#1565c0', pausado: '#bdbdbd', sem_sinal: '#e53935' };
const SEG_LABEL: Record<string, string> = { direcao: 'Direção', parado: 'Parado', descanso: 'Descanso', pausado: 'Jogo pausado', sem_sinal: 'Sem telemetria' };
function tachoPdf(t: any): Uint8Array {
  const pdf = new PdfReport('Tacógrafo digital', '', 'ONOOBI AGRO LOG — TACÓGRAFO DIGITAL');
  pdf.heading(`Tacógrafo — ${t.motorista ?? 'motorista'}${t.carga ? ` · carga ${t.carga}` : ''}`);
  pdf.text(`Período: ${dt(t.periodo.de)} a ${dt(t.periodo.ate)} · base de tempo: ${t.base === 'jogo' ? 'relógio do jogo (tempo acelerado)' : 'tempo real'}. Dados da telemetria do jogo; sem validade legal.`, 8.5, { color: '#555555' });
  pdf.space(4);
  if (t.sem_dados) { pdf.text('Sem telemetria no período: nada a registrar.', 11, { bold: true }); return pdf.toBytes(); }
  const T = t.totais;
  const hm = (m: number) => `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}`;
  pdf.stats([['Direção', hm(T.direcao_min)], ['Descanso', hm(T.descanso_min)], ['Parado', hm(T.parado_min)], ['Distância', `${T.km.toLocaleString('pt-BR')} km`],
             ['Vel. máxima', `${T.velocidade_max} km/h`], ['Vel. média', T.velocidade_media != null ? `${T.velocidade_media} km/h` : '—'], ['Excessos', String(T.excessos)], ['Frenagens bruscas', String(t.frenagens_bruscas)]]);
  // disco de 24 h
  const R = 118, top = pdf.block(2 * R + 30), cx = pdf.margin + pdf.width / 2, cy = top + R + 12;
  const circle = (r: number) => Array.from({ length: 97 }, (_, i) => [cx + r * Math.cos((i / 96) * 2 * Math.PI), cy + r * Math.sin((i / 96) * 2 * Math.PI)] as [number, number]);
  pdf.line(circle(R), '#1d2a1f', 1.2, true).line(circle(R * 0.36), '#9e9e9e', 0.5, true);
  for (const v0 of [40, 80, 120]) pdf.line(circle(R * 0.42 + (v0 / 140) * R * 0.52), '#e0e0e0', 0.4, true);
  const ang = (minOfDay: number) => Math.PI / 2 - (minOfDay / 1440) * 2 * Math.PI;   // 0h no topo, sentido horário
  for (let h = 0; h < 24; h++) {
    const a = ang(h * 60), r1 = R, r0 = h % 6 === 0 ? R - 10 : R - 5;
    pdf.line([[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)]], '#1d2a1f', h % 6 === 0 ? 1 : 0.5);
    if (h % 2 === 0) pdf.label(cx + (R + 9) * Math.cos(a) - 5, cy + (R + 9) * Math.sin(a) - 3, 7, String(h).padStart(2, '0'), '#555555');
  }
  const mod = (s: any, iso: string) => {
    if (t.base === 'jogo' && s != null) return ((num(s) % 1440) + 1440) % 1440;
    const d = new Date(iso);
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    return Number(p.find((x) => x.type === 'hour')?.value) * 60 + Number(p.find((x) => x.type === 'minute')?.value);
  };
  // anel de atividade
  for (const sgm of t.segmentos) {
    const a0 = mod(sgm.gt_ini, sgm.ini), a1 = a0 + Math.min(1440, Math.max(1, sgm.min));
    const pts: [number, number][] = [];
    for (let m = a0; m <= a1; m += 4) pts.push([cx + R * 0.31 * Math.cos(ang(m)), cy + R * 0.31 * Math.sin(ang(m))]);
    pts.push([cx + R * 0.31 * Math.cos(ang(a1)), cy + R * 0.31 * Math.sin(ang(a1))]);
    pdf.line(pts, SEG_COLOR[sgm.tipo], 7);
  }
  // traço de velocidade
  let seg: [number, number][] = [], lastM: number | null = null;
  for (const p of t.serie) {
    const m = mod(p.gt, p.t);
    if (lastM != null && (m < lastM || m - lastM > 10)) { pdf.line(seg, '#1d2a1f', 0.6); seg = []; }
    const r = R * 0.42 + (Math.min(140, p.v) / 140) * R * 0.52;
    seg.push([cx + r * Math.cos(ang(m)), cy + r * Math.sin(ang(m))]);
    lastM = m;
  }
  pdf.line(seg, '#1d2a1f', 0.6);
  let lx = pdf.margin;
  for (const k of Object.keys(SEG_COLOR)) { pdf.label(lx + 12, top - 4, 7.5, SEG_LABEL[k], '#333333'); pdf.line([[lx, top - 1], [lx + 9, top - 1]], SEG_COLOR[k], 5); lx += 92; }
  pdf.space(14);
  // gráfico digital: atividade ao longo do período
  const h0 = 30, base = pdf.block(h0 + 16), x0 = pdf.margin, w = pdf.width;
  const t0 = new Date(t.inicio).getTime(), t1 = Math.max(t0 + 60_000, new Date(t.fim).getTime());
  for (const sgm of t.segmentos) {
    const a = x0 + ((new Date(sgm.ini).getTime() - t0) / (t1 - t0)) * w, b2 = x0 + ((new Date(sgm.fim).getTime() - t0) / (t1 - t0)) * w;
    pdf.rect(a, base + h0 + 2, Math.max(0.6, b2 - a), 8, SEG_COLOR[sgm.tipo]);
  }
  const sp: [number, number][] = t.serie.map((p: any) => [x0 + ((new Date(p.t).getTime() - t0) / (t1 - t0)) * w, base + (Math.min(140, p.v) / 140) * h0]);
  pdf.line([[x0, base], [x0 + w, base]], '#bdbdbd', 0.5).line(sp, '#2e7d32', 0.7);
  pdf.label(x0, base - 10, 7, dt(t.inicio), '#555555').label(x0 + w - 60, base - 10, 7, dt(t.fim), '#555555');
  pdf.space(14);
  if (t.infracoes.length) {
    pdf.heading('Infrações e alertas', 12);
    pdf.table(['Quando', 'Tipo', 'Descrição'], t.infracoes.slice(0, 60).map((i: any) => [dt(i.em), i.tipo, i.descricao]), [1, 0.9, 3]);
  }
  pdf.heading('Registros', 12);
  pdf.table(['Início', 'Fim', 'Atividade', 'Duração', 'km', 'Vel. máx.'], t.segmentos.filter((s: any) => s.min >= 1).slice(-80)
    .map((s: any) => [dt(s.ini), dt(s.fim), SEG_LABEL[s.tipo], `${Math.round(s.min)} min`, s.km.toLocaleString('pt-BR'), `${s.vmax}`]), [1.1, 1.1, 1, 0.8, 0.6, 0.6]);
  if (t.interrupcoes.length) pdf.text(`Interrupções da telemetria: ${t.interrupcoes.length} (total ${Math.round(t.totais.sem_sinal_min)} min).`, 9, { color: '#b71c1c' });
  pdf.text(`Regras: direção contínua máx. ${t.regras.direcao_continua_max_min} min · pausa ${t.regras.pausa_min} min · jornada máx. ${t.regras.jornada_max_min} min · interjornada ${t.regras.interjornada_min} min · tolerância de velocidade ${t.regras.tolerancia_velocidade_pct}%. Parâmetros inspirados na Lei 13.103/2015, ajustáveis pela administração.`, 8, { color: '#555555' });
  return pdf.toBytes();
}
