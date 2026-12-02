// Gerenciamento logístico: escopo de frota, estado dos veículos, risco, bloqueio operacional, mensagens, macros,
// plano de viagem e cercas, rede conveniada, despesas com cartão, checklist e ganchos da telemetria do jogo.
// O SDK de telemetria do ETS2 só LÊ o jogo: nada aqui age no caminhão; bloqueios e restrições valem dentro do app.
import { caps, type AuthUser } from '../auth';
import { audit } from '../audit';
import { sql, num, type Db } from '../db';
import { conflict, forbidden } from '../errors';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';

export const BLOCK_MOTIVOS: Record<string, string> = {
  administrativo: 'Bloqueio administrativo', preventivo: 'Bloqueio preventivo', desvio_rota: 'Bloqueio por desvio de rota',
  parada_nao_autorizada: 'Bloqueio por parada não autorizada', irregularidade: 'Bloqueio por irregularidade operacional',
  jornada: 'Bloqueio por descumprimento de jornada', sem_autorizacao: 'Bloqueio por falta de autorização de viagem',
  fraude: 'Bloqueio por tentativa de fraude', emergencia: 'Bloqueio por emergência',
};
export const ESTAB_KINDS: Record<string, string> = {
  posto: 'Posto de combustível', oficina: 'Oficina mecânica', borracharia: 'Borracharia', autoeletrica: 'Autoelétrica', concessionaria: 'Concessionária',
  restaurante: 'Restaurante', estacionamento: 'Estacionamento', patio_descanso: 'Pátio de descanso', pernoite: 'Ponto de pernoite',
  centro_manutencao: 'Centro de manutenção', base_operacional: 'Base operacional',
};
export const RISK_KINDS: Record<string, string> = {
  excesso_velocidade: 'Excesso de velocidade', desvio_rota: 'Desvio de rota', parada_nao_autorizada: 'Parada não autorizada', area_restrita: 'Entrada em área restrita',
  excesso_jornada: 'Excesso de jornada', abastecimento_irregular: 'Abastecimento irregular', manutencao_irregular: 'Manutenção não autorizada',
  perda_comunicacao: 'Perda de comunicação com a telemetria', atraso_entrega: 'Atraso na entrega', acidente: 'Acidente detectado',
  manipulacao_dados: 'Suspeita de manipulação de dados', emergencia: 'Emergência', frenagem_brusca: 'Frenagem brusca', chegada_autorizada: 'Chegada a local autorizado',
  checklist_pendente: 'Checklist pendente',
};
export const CHECKLIST_ITEMS: [string, string][] = [
  ['pneus', 'Condições dos pneus'], ['freios', 'Condições dos freios'], ['iluminacao', 'Iluminação'], ['combustivel', 'Nível de combustível'],
  ['caminhao', 'Condições do caminhão'], ['implemento', 'Condições do implemento'], ['documentacao', 'Documentação virtual'], ['peso', 'Peso da carga'],
  ['engate', 'Engate do implemento'], ['autorizacao', 'Autorização de viagem'],
];
const LEVEL_RANK: Record<string, number> = { verde: 0, amarelo: 1, laranja: 2, vermelho: 3 };

// ================================================================================================== escopo
export interface Scope { all: boolean; orgIds: string[] }
/** Quem vê o quê: administração, Operador de Rastreamento e Gerente de Logística veem todas as frotas; dono/gestor vê a própria. */
export async function fleetScope(user: AuthUser, db: Db = sql): Promise<Scope> {
  const c = caps(user);
  if (user.is_admin || c.includes('rastreamento') || c.includes('frota')) return { all: true, orgIds: [] };
  const rows = await db`SELECT m.org_id FROM memberships m JOIN organizations o ON o.id = m.org_id
                         WHERE m.user_id = ${user.id} AND m.role IN ('proprietario','gestor') AND o.type IN ('transportadora','motorista_autonomo')`;
  return { all: false, orgIds: rows.map((r: any) => r.org_id) };
}
export const canFleet = (s: Scope) => s.all || s.orgIds.length > 0;

/** Empresa responsável pelo motorista agora: a da carga em andamento, a transportadora em que trabalha ou a dele (autônomo). */
export async function driverOrg(userId: string, db: Db = sql): Promise<string | null> {
  const [l] = await db`SELECT carrier_org_id FROM freight_loads WHERE driver_user_id = ${userId} AND status NOT IN ('entregue','cancelado') AND carrier_org_id IS NOT NULL LIMIT 1`;
  if (l) return l.carrier_org_id;
  const [m] = await db`SELECT m.org_id FROM memberships m JOIN organizations o ON o.id = m.org_id
                        WHERE m.user_id = ${userId} AND o.type IN ('transportadora','motorista_autonomo')
                        ORDER BY (o.type = 'transportadora') DESC, (m.role = 'motorista') DESC LIMIT 1`;
  return m?.org_id ?? null;
}
export async function canManageDriver(user: AuthUser, driverId: string, db: Db = sql): Promise<boolean> {
  const s = await fleetScope(user, db);
  if (s.all) return true;
  if (!s.orgIds.length) return false;
  const org = await driverOrg(driverId, db);
  if (org && s.orgIds.includes(org)) return true;
  const [m] = await db`SELECT 1 FROM memberships WHERE user_id = ${driverId} AND org_id IN ${db(s.orgIds)}`;
  return !!m;
}
export async function requireManageDriver(user: AuthUser, driverId: string) {
  if (!(await canManageDriver(user, driverId))) throw forbidden('Este motorista não é da sua frota');
}
export async function requireOrgFleet(user: AuthUser, orgId: string | null) {
  const s = await fleetScope(user);
  if (s.all) return;
  if (!orgId || !s.orgIds.includes(orgId)) throw forbidden('Esta empresa não é sua');
}
export async function fleetSettings(orgId: string | null, db: Db = sql): Promise<any> {
  const base = { checklist_obrigatorio: false, checklist_aprovacao: false, motorista_pode_rotear: true, somente_rede: false, corredor_m: 4000, parada_max_min: 60, risco: {}, bonus: {}, configurada: false };
  if (!orgId) return base;
  const [r] = await db`SELECT * FROM fleet_settings WHERE org_id = ${orgId}`;
  return r ? { ...r, configurada: true } : base;
}

// ================================================================================================== veículo e estado
export async function vehicleOf(userId: string, db: Db = sql) {
  const [v] = await db`
    SELECT v.id, v.plate, v.brand, v.model, v.config_code, v.trailer_type, v.capacity_kg::float8 AS capacity_kg, v.owner_org_id
      FROM vehicles v WHERE v.status <> 'vendido' AND (v.assigned_driver_id = ${userId} OR v.owner_user_id = ${userId}
        OR (v.assigned_driver_id IS NULL AND v.owner_org_id IN (SELECT org_id FROM memberships WHERE user_id = ${userId} AND role = 'motorista')))
     ORDER BY (v.assigned_driver_id = ${userId}) DESC NULLS LAST, v.created_at LIMIT 1`;
  return v ?? null;
}
export async function telemetryCfg() {
  const s = await allSettings();
  return { taco: s.tacografo ?? {}, tel: s.telemetria ?? {}, risco: s.risco ?? {} };
}
/** Conexão com a telemetria: online (dados recentes), pausado (jogo pausado), desconectado ou sem telemetria. */
export function connState(updatedAt: string | Date | null | undefined, paused: boolean, staleS = 90): 'online' | 'pausado' | 'desconectado' | 'sem_telemetria' {
  if (!updatedAt) return 'sem_telemetria';
  const age = (Date.now() - new Date(updatedAt).getTime()) / 1000;
  if (age > staleS) return 'desconectado';
  return paused ? 'pausado' : 'online';
}
export function vehicleStatus(r: { conn: string; speed: number | null; engine: boolean | null; bloqueio: string | null; emergencia: boolean }) {
  if (r.emergencia) return 'emergencia';
  if (r.bloqueio === 'ativo' || r.bloqueio === 'desbloqueio_solicitado') return 'bloqueado';
  if (r.conn === 'desconectado' || r.conn === 'sem_telemetria') return 'desconectado';
  if ((r.speed ?? 0) > 3) return 'movimento';
  return 'parado';
}

const FLEET_SQL = (db: Db, where: any) => db`
  SELECT u.id AS user_id, u.name AS driver, u.cargo, ts.updated_at, ts.data, ts.trip,
         l.id AS load_id, l.code AS load_code, l.status::text AS load_status, l.carrier_org_id, l.quantity::float8 AS quantity,
         p.name AS product, p.density_kg_per_unit::float8 AS density, o.deadline_sim, o.distance_km::float8 AS distance_km,
         fo.name AS origin, co.name AS origin_city, fd.name AS destination, cd.name AS dest_city,
         vb.id AS block_id, vb.status AS block_status, vb.motivo AS block_motivo,
         (SELECT MAX(CASE re.level WHEN 'vermelho' THEN 3 WHEN 'laranja' THEN 2 WHEN 'amarelo' THEN 1 ELSE 0 END)
            FROM risk_events re WHERE re.user_id = u.id AND re.status IN ('aberto','esclarecimento')) AS risk_rank,
         EXISTS (SELECT 1 FROM risk_events re WHERE re.user_id = u.id AND re.status IN ('aberto','esclarecimento') AND re.kind IN ('emergencia','acidente')
                   AND re.created_at > now() - interval '12 hours') AS emergencia
    FROM users u
    LEFT JOIN telemetry_state ts ON ts.user_id = u.id
    LEFT JOIN freight_loads l ON l.driver_user_id = u.id AND l.status NOT IN ('entregue','cancelado')
    LEFT JOIN freight_orders o ON o.id = l.order_id LEFT JOIN products p ON p.id = o.product_id
    LEFT JOIN facilities fo ON fo.id = o.origin_facility_id LEFT JOIN cities co ON co.id = fo.city_id
    LEFT JOIN facilities fd ON fd.id = o.destination_facility_id LEFT JOIN cities cd ON cd.id = fd.city_id
    LEFT JOIN vehicle_blocks vb ON vb.user_id = u.id AND vb.status IN ('aguardando_parada','ativo','desbloqueio_solicitado')
   WHERE u.status = 'ativo' ${where}`;

function rowToVehicle(r: any, staleS: number) {
  const st = r.data?.state ?? {};
  const conn = connState(r.updated_at, !!r.data?.paused, staleS);
  const speed = conn === 'online' ? num(st.speed_kmh) : null;
  const emergencia = !!r.emergencia;
  const fuelPct = st.fuel_capacity_l ? Math.round((num(st.fuel_l) / num(st.fuel_capacity_l)) * 1000) / 10 : null;
  return {
    user_id: r.user_id, driver: r.driver, conn, status: vehicleStatus({ conn, speed, engine: st.engine_on ?? null, bloqueio: r.block_status, emergencia }),
    atualizado_em: r.updated_at, posicao: st.position ? { x: st.position.x, z: st.position.z } : null, perto_de: r.data?.perto_de ?? null,
    velocidade_kmh: st.speed_kmh ?? null, limite_kmh: st.limit_kmh ?? null, motor: st.engine_on ?? null, freio_estacionamento: st.parking_brake ?? null,
    combustivel_l: st.fuel_l ?? null, combustivel_pct: fuelPct, hodometro_km: st.odometer_km ?? null, km_viagem: r.trip?.drivenKm != null ? Math.round(num(r.trip.drivenKm) * 10) / 10 : null,
    caminhao_jogo: r.data?.truck ?? null, implemento_jogo: r.data?.trailer_cfg ?? null, trabalho_jogo: r.data?.job ?? null, engatado: st.trailer?.connected ?? null,
    dano_carga_pct: st.cargo_damage_pct ?? null, desgaste: st.wear ?? null, nav_km: st.nav_km ?? null, nav_min_jogo: st.nav_min ?? null, escala_tempo: st.time_scale ?? null, hora_jogo_min: st.game_time_min ?? null, direcao_continua_min_jogo: st.cont_game_min ?? null,
    carga: r.load_id ? { id: r.load_id, code: r.load_code, status: r.load_status, produto: r.product, peso_kg: r.quantity && r.density ? Math.round(r.quantity * r.density) : null,
      origem: `${r.origin} (${r.origin_city})`, destino: `${r.destination} (${r.dest_city})`, prazo_sim: r.deadline_sim, distancia_km: r.distance_km } : null,
    org_id: r.carrier_org_id ?? null, bloqueio: r.block_id ? { id: r.block_id, status: r.block_status, motivo: r.block_motivo, label: BLOCK_MOTIVOS[r.block_motivo] } : null,
    risco: ['verde', 'amarelo', 'laranja', 'vermelho'][num(r.risk_rank)] ?? 'verde', emergencia,
    origem_dados: conn === 'online' || conn === 'pausado' ? 'telemetria' : conn === 'desconectado' ? 'telemetria (último dado recebido)' : 'sem telemetria',
  };
}

/** Veículos/motoristas visíveis no escopo (administração: todos os que têm caminhão, carga ou telemetria). */
export async function fleetList(scope: Scope, db: Db = sql) {
  const { taco } = await telemetryCfg();
  const staleS = num(taco.perda_telemetria_s ?? 90);
  const where = scope.all
    ? db`AND (ts.user_id IS NOT NULL OR l.id IS NOT NULL OR EXISTS (SELECT 1 FROM vehicles v WHERE v.assigned_driver_id = u.id OR v.owner_user_id = u.id))`
    : scope.orgIds.length ? db`AND (l.carrier_org_id IN ${db(scope.orgIds)} OR u.id IN (SELECT m.user_id FROM memberships m WHERE m.org_id IN ${db(scope.orgIds)} AND m.role IN ('motorista','operador'))
                              OR u.id IN (SELECT v.assigned_driver_id FROM vehicles v WHERE v.owner_org_id IN ${db(scope.orgIds)} AND v.assigned_driver_id IS NOT NULL))`
    : db`AND false`;
  const rows = await FLEET_SQL(db, where);
  const seen = new Set<string>();
  const out: any[] = [];
  for (const r of rows) { if (seen.has(r.user_id)) continue; seen.add(r.user_id); out.push(rowToVehicle(r, staleS)); }
  const vids = await db`SELECT DISTINCT ON (u) u, plate, brand, model FROM (
                          SELECT COALESCE(v.assigned_driver_id, v.owner_user_id) AS u, v.plate, v.brand, v.model, v.created_at FROM vehicles v WHERE v.status <> 'vendido') x
                         WHERE u IS NOT NULL ORDER BY u, created_at`;
  const byU = new Map(vids.map((v: any) => [v.u, v]));
  const order: Record<string, number> = { emergencia: 0, bloqueado: 1, movimento: 2, parado: 3, desconectado: 4 };
  return out.map((v) => ({ ...v, veiculo_app: byU.get(v.user_id) ?? null })).sort((a, b) => order[a.status] - order[b.status] || a.driver.localeCompare(b.driver));
}
export async function vehicleDetail(userId: string, db: Db = sql) {
  const { taco } = await telemetryCfg();
  const rows = await FLEET_SQL(db, db`AND u.id = ${userId}`);
  if (!rows.length) return null;
  const v = rowToVehicle(rows[0], num(taco.perda_telemetria_s ?? 90));
  return { ...v, veiculo_app: await vehicleOf(userId, db) };
}

// ================================================================================================== risco
export interface RiskInput { kind: string; userId?: string | null; orgId?: string | null; loadId?: string | null; vehicleId?: string | null; title?: string; data?: any;
  origem?: 'telemetria' | 'estimado' | 'sistema' | 'motorista'; dedupe?: string | null; level?: string }
/** Registra a ocorrência, classifica (verde/amarelo/laranja/vermelho) e executa as ações automáticas configuradas. */
export async function raiseRisk(r: RiskInput, db: Db = sql): Promise<any | null> {
  const { risco } = await telemetryCfg();
  const orgId = r.orgId !== undefined ? r.orgId : r.userId ? await driverOrg(r.userId, db) : null;
  const fs = await fleetSettings(orgId, db);
  const rule = { ...(risco[r.kind] ?? {}), ...(fs.risco?.[r.kind] ?? {}) };
  const level = r.level ?? rule.nivel ?? 'amarelo';
  const acoes: string[] = Array.isArray(rule.acoes) ? rule.acoes : [];
  const title = r.title ?? RISK_KINDS[r.kind] ?? r.kind;
  const [ev] = await db`INSERT INTO risk_events (org_id, user_id, vehicle_id, load_id, kind, level, title, data, origem, dedupe_key, acoes)
                        VALUES (${orgId}, ${r.userId ?? null}, ${r.vehicleId ?? null}, ${r.loadId ?? null}, ${r.kind}, ${level}, ${title}, ${r.data ?? {}}::jsonb,
                                ${r.origem ?? 'telemetria'}, ${r.dedupe ?? null}, ${acoes}::jsonb)
                        ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`;
  if (!ev) return null;
  const driverName = r.userId ? (await db`SELECT name FROM users WHERE id = ${r.userId}`)[0]?.name : null;
  const msg = { type: 'risco', event: { id: Number(ev.id), kind: ev.kind, level, title, user_id: r.userId, driver: driverName, org_id: orgId, created_at: ev.created_at } };
  publish('admin', msg); publish('staff', msg);
  if (orgId) publish(`org:${orgId}`, msg);
  if (acoes.includes('notificar')) {
    const sev = level === 'vermelho' ? 'critico' : level === 'laranja' ? 'alerta' : 'info';
    await notifyManagers(orgId, { kind: 'risco', severity: sev, title: `${level.toUpperCase()}: ${title}${driverName ? ` — ${driverName}` : ''}`, body: r.data?.resumo ?? '', link: '/frota/risco', dedupeKey: `risco:${ev.id}` }, db);
    if (level === 'vermelho') {
      for (const a of await db`SELECT u.id FROM users u LEFT JOIN cargos c ON c.code = u.cargo WHERE u.status = 'ativo' AND (u.is_admin OR c.painel IN ('rastreamento','logistica'))`) {
        await notify({ userId: a.id, kind: 'risco', severity: 'critico', title: `VERMELHO: ${title}${driverName ? ` — ${driverName}` : ''}`, link: '/frota/risco', dedupeKey: `risco:${ev.id}:${a.id}` }, db);
      }
    }
  }
  if (acoes.includes('esclarecimento') && r.userId) {
    await sendToDriver(null, r.userId, `Central de risco: ${title}. Explique o que aconteceu respondendo esta mensagem.`, {
      kind: 'operacional', priority: level === 'vermelho' ? 'urgente' : 'alta', requires_ack: true, quick_replies: ['Parada para descanso', 'Problema mecânico', 'Desvio por obras', 'Trânsito', 'Ligo em seguida'],
      org_id: orgId, central: true }, db);
    await db`UPDATE risk_events SET status = 'esclarecimento' WHERE id = ${ev.id}`;
  }
  if (acoes.includes('bloquear') && r.userId) {
    const motivo = ({ desvio_rota: 'desvio_rota', parada_nao_autorizada: 'parada_nao_autorizada', excesso_jornada: 'jornada', manipulacao_dados: 'fraude', area_restrita: 'irregularidade',
      emergencia: 'emergencia' } as Record<string, string>)[r.kind] ?? 'irregularidade';
    await requestBlock(null, r.userId, motivo, `Automático: ${title}`, { automatico: true, orgId }, db).catch(() => {});
  }
  return ev;
}

/** Restrição operacional ativa: ocorrência aberta com a ação "restringir" impede reservar fretes novos. */
export async function activeRestriction(userId: string, db: Db = sql) {
  const [r] = await db`SELECT id, title FROM risk_events WHERE user_id = ${userId} AND status IN ('aberto','esclarecimento') AND acoes @> '["restringir"]'::jsonb ORDER BY id DESC LIMIT 1`;
  return r ?? null;
}

// ================================================================================================== bloqueio operacional
export async function activeBlock(userId: string, db: Db = sql) {
  const [b] = await db`SELECT * FROM vehicle_blocks WHERE user_id = ${userId} AND status IN ('aguardando_parada','ativo','desbloqueio_solicitado')`;
  return b ?? null;
}
/** Impede reservar frete, validar viagem e concluir entrega com o veículo bloqueado. */
export async function assertNotBlocked(userId: string, acao: string, db: Db = sql) {
  const b = await activeBlock(userId, db);
  if (b && b.status !== 'aguardando_parada') throw conflict(`Veículo bloqueado (${BLOCK_MOTIVOS[b.motivo]}): não é possível ${acao}. Solicite o desbloqueio pela macro 21 do rastreador.`, 'VEICULO_BLOQUEADO');
}
/** Saída do pátio (carregado → em trânsito): exige veículo liberado e, se a empresa exigir, checklist enviado/aprovado. */
export async function assertCanDepart(userId: string, loadId: string, db: Db = sql) {
  await assertNotBlocked(userId, 'liberar a saída do carregamento', db);
  const [l] = await db`SELECT carrier_org_id FROM freight_loads WHERE id = ${loadId}`;
  const orgId = l?.carrier_org_id ?? await driverOrg(userId, db);
  const fs = await fleetSettings(orgId, db);
  if (fs.configurada && fs.checklist_obrigatorio) {
    const ok = await checklistOk(loadId, fs, db);
    if (!ok.ok) throw conflict(ok.motivo!, 'CHECKLIST_PENDENTE');
  }
}
export async function isStoppedNow(userId: string, db: Db = sql): Promise<{ parado: boolean; conn: string }> {
  const [t] = await db`SELECT updated_at, data FROM telemetry_state WHERE user_id = ${userId}`;
  const { taco } = await telemetryCfg();
  const conn = connState(t?.updated_at, !!t?.data?.paused, num(taco.perda_telemetria_s ?? 90));
  if (conn !== 'online') return { parado: true, conn }; // jogo fechado ou pausado: ninguém está dirigindo
  return { parado: num(t.data?.state?.speed_kmh) < 3, conn };
}
export async function requestBlock(actor: AuthUser | null, userId: string, motivo: string, note: string | null, o: { automatico?: boolean; orgId?: string | null; ip?: string } = {}, db: Db = sql) {
  if (!BLOCK_MOTIVOS[motivo]) throw conflict('Motivo de bloqueio inválido');
  const open = await activeBlock(userId, db);
  if (open) throw conflict('Este veículo já tem um bloqueio em aberto');
  const veh = await vehicleOf(userId, db);
  const orgId = o.orgId !== undefined ? o.orgId : await driverOrg(userId, db);
  const { parado } = await isStoppedNow(userId, db);
  const status = parado ? 'ativo' : 'aguardando_parada';
  const [b] = await db`INSERT INTO vehicle_blocks (user_id, vehicle_id, org_id, motivo, note, status, requested_by, applied_at, automatico)
                       VALUES (${userId}, ${veh?.id ?? null}, ${orgId}, ${motivo}, ${note}, ${status}, ${actor?.id ?? null}, ${parado ? new Date().toISOString() : null}::timestamptz, ${!!o.automatico})
                       RETURNING *`;
  await audit(actor?.id ?? null, 'bloqueio_veiculo', 'vehicle_blocks', b.id, null, { motorista: userId, motivo, status, automatico: !!o.automatico }, o.ip, note ?? undefined, db);
  await sendToDriver(null, userId, parado
    ? `VEÍCULO BLOQUEADO — ${BLOCK_MOTIVOS[motivo]}.${note ? ` ${note}` : ''} Para pedir a liberação, use a macro 21 (Solicitação de desbloqueio).`
    : `BLOQUEIO PROGRAMADO — ${BLOCK_MOTIVOS[motivo]}. Será aplicado quando o caminhão parar com segurança. Procure um local seguro.`,
  { kind: 'bloqueio', priority: 'urgente', requires_ack: true, org_id: orgId, central: true }, db);
  publish(`user:${userId}`, { type: 'bloqueio', status, motivo });
  publish('staff', { type: 'bloqueio', user_id: userId, status });
  if (orgId) publish(`org:${orgId}`, { type: 'bloqueio', user_id: userId, status });
  return b;
}
/** Aplica bloqueios que esperavam o caminhão parar (chamado pela telemetria e pelo processamento contínuo). */
export async function applyPendingBlock(userId: string, stopped: boolean, db: Db = sql) {
  if (!stopped) return;
  const [b] = await db`UPDATE vehicle_blocks SET status = 'ativo', applied_at = now() WHERE user_id = ${userId} AND status = 'aguardando_parada' RETURNING *`;
  if (!b) return;
  await sendToDriver(null, userId, `VEÍCULO BLOQUEADO — ${BLOCK_MOTIVOS[b.motivo]}. Bloqueio aplicado com o caminhão parado. Use a macro 21 para pedir a liberação.`,
    { kind: 'bloqueio', priority: 'urgente', requires_ack: true, org_id: b.org_id, central: true }, db);
  publish(`user:${userId}`, { type: 'bloqueio', status: 'ativo', motivo: b.motivo });
  publish('staff', { type: 'bloqueio', user_id: userId, status: 'ativo' });
}
export async function releaseBlock(actor: AuthUser | null, blockId: string, note: string | null, ip?: string, db: Db = sql) {
  const [b] = await db`UPDATE vehicle_blocks SET status = 'liberado', released_by = ${actor?.id ?? null}, released_at = now(), release_note = ${note}
                        WHERE id = ${blockId} AND status IN ('aguardando_parada','ativo','desbloqueio_solicitado') RETURNING *`;
  if (!b) throw conflict('Bloqueio já liberado');
  await audit(actor?.id ?? null, 'desbloqueio_veiculo', 'vehicle_blocks', b.id, { status: 'ativo' }, { status: 'liberado' }, ip, note ?? undefined, db);
  await sendToDriver(null, b.user_id, `VEÍCULO LIBERADO.${note ? ` ${note}` : ''} Boa viagem!`, { kind: 'bloqueio', priority: 'alta', org_id: b.org_id, central: true }, db);
  await resumeHeld(b.user_id, db).catch((e) => console.error('[frota] retomada após desbloqueio', e));
  publish(`user:${b.user_id}`, { type: 'bloqueio', status: 'liberado' });
  publish('staff', { type: 'bloqueio', user_id: b.user_id, status: 'liberado' });
  return b;
}

/** Depois do desbloqueio: conclui no app a entrega que o jogo já fez e que ficou retida. */
export async function resumeHeld(userId: string, db: Db = sql) {
  const [l] = await db`SELECT id, code, status::text AS status, pending_delivery FROM freight_loads
                        WHERE driver_user_id = ${userId} AND status NOT IN ('entregue','cancelado') AND (pending_delivery->>'retida_bloqueio')::boolean IS TRUE LIMIT 1`;
  if (!l) return null;
  const pd = { ...l.pending_delivery };
  delete pd.retida_bloqueio;
  const usePatio = pd.patio !== false;
  delete pd.patio;
  if (usePatio) {
    await db`UPDATE freight_loads SET pending_delivery = ${pd}::jsonb WHERE id = ${l.id}`;
    const { finishTelemetryTrip } = await import('./trips');
    const { enqueue } = await import('./yard');
    await finishTelemetryTrip(l.id).catch(() => {});
    if (['em_transito', 'em_descanso', 'em_fiscalizacao', 'aguardando_descarregamento'].includes(l.status)) await enqueue(l.id, 'descarga', 'telemetria');
    await notify({ userId, kind: 'fila_descarga', severity: 'info', title: `Carga ${l.code}: entrega liberada`, body: 'Seu caminhão entrou na fila para descarregar no app.', link: '/motorista' }, db);
    return { fila: true };
  }
  await db`UPDATE freight_loads SET pending_delivery = NULL WHERE id = ${l.id}`;
  const [res] = await db`SELECT freight_deliver(${l.id}, ${num(pd.damage_pct)}::numeric, ${pd.verification ?? {}}::jsonb, ${pd.status ?? 'com_alertas'}, 'telemetria', ${userId},
                          ${pd.distance_km ?? null}::numeric, ${pd.fuel_l ?? null}::numeric) AS r`;
  const { afterDelivery } = await import('../routes/freights');
  await afterDelivery(l.id, res.r);
  return res.r;
}

// ================================================================================================== mensagens
export interface MsgOpts { kind?: string; priority?: string; requires_ack?: boolean; quick_replies?: string[]; org_id?: string | null; central?: boolean; reply_to?: number | null;
  media_id?: string | null; macro_event_id?: number | null; batch_id?: string | null }
/** Mensagem da central (ou de alguém da central) para o terminal do motorista. */
export async function sendToDriver(from: string | null, toUser: string, body: string, o: MsgOpts = {}, db: Db = sql) {
  const [m] = await db`INSERT INTO tracker_messages (batch_id, org_id, from_user, from_central, to_user, body, kind, priority, requires_ack, quick_replies, reply_to, media_id, macro_event_id)
                       VALUES (${o.batch_id ?? null}, ${o.org_id ?? null}, ${from}, ${o.central ?? true}, ${toUser}, ${body.slice(0, 1000)}, ${o.kind ?? 'texto'}, ${o.priority ?? 'normal'},
                               ${!!o.requires_ack}, ${o.quick_replies ?? []}, ${o.reply_to ?? null}, ${o.media_id ?? null}, ${o.macro_event_id ?? null}) RETURNING *`;
  publish(`user:${toUser}`, { type: 'rastreador_msg', message: { ...m, id: Number(m.id) } });
  return m;
}
/** Mensagem do motorista para a central da empresa (e para a administração). */
export async function sendToCentral(from: string, body: string, o: MsgOpts = {}, db: Db = sql) {
  const orgId = o.org_id !== undefined ? o.org_id : await driverOrg(from, db);
  const [m] = await db`INSERT INTO tracker_messages (org_id, from_user, from_central, to_user, body, kind, priority, requires_ack, reply_to, media_id, macro_event_id)
                       VALUES (${orgId}, ${from}, false, NULL, ${body.slice(0, 1000)}, ${o.kind ?? 'texto'}, ${o.priority ?? 'normal'}, false, ${o.reply_to ?? null},
                               ${o.media_id ?? null}, ${o.macro_event_id ?? null}) RETURNING *`;
  const msg = { type: 'central_msg', message: { ...m, id: Number(m.id) } };
  if (orgId) publish(`org:${orgId}`, msg);
  publish('admin', msg); publish('staff', msg);
  if (o.reply_to) await db`UPDATE tracker_messages SET read_at = COALESCE(read_at, now()) WHERE id = ${o.reply_to} AND to_user = ${from}`;
  return m;
}

/** Mensagem importante da central exige confirmação de leitura antes de seguir operando (emergência nunca é barrada). */
export async function assertAcked(userId: string, db: Db = sql) {
  const [m] = await db`SELECT id, body FROM tracker_messages WHERE to_user = ${userId} AND requires_ack AND acked_at IS NULL ORDER BY id LIMIT 1`;
  if (m) throw conflict('Confirme a leitura da mensagem importante da central no rastreador antes de continuar.', 'CONFIRMACAO_PENDENTE');
}

// ================================================================================================== macros
export async function macrosFor(orgId: string | null, db: Db = sql) {
  // as da empresa substituem as do sistema com o mesmo código
  const rows = await db`SELECT * FROM tracker_macros WHERE active AND (org_id IS NULL ${orgId ? db`OR org_id = ${orgId}` : db``}) ORDER BY numero`;
  const byCode = new Map<string, any>();
  for (const r of rows) if (!byCode.has(r.code) || r.org_id) byCode.set(r.code, r);
  return [...byCode.values()].sort((a, b) => a.numero - b.numero);
}
async function positionOf(userId: string, db: Db = sql) {
  const [t] = await db`SELECT updated_at, data FROM telemetry_state WHERE user_id = ${userId}`;
  const { taco } = await telemetryCfg();
  const fresh = connState(t?.updated_at, !!t?.data?.paused, num(taco.perda_telemetria_s ?? 90)) !== 'desconectado' && !!t;
  const st = t?.data?.state ?? {};
  return fresh ? { x: st.position?.x ?? null, z: st.position?.z ?? null, speed: st.speed_kmh ?? null,
                   fuel_pct: st.fuel_capacity_l ? (num(st.fuel_l) / num(st.fuel_capacity_l)) * 100 : null, game_time: st.game_time_min ?? null, origem: 'telemetria' }
    : { x: null, z: null, speed: null, fuel_pct: null, game_time: null, origem: 'sem_telemetria' };
}
async function managersOf(orgId: string | null, db: Db = sql): Promise<string[]> {
  if (!orgId) return [];
  return (await db`SELECT user_id FROM memberships WHERE org_id = ${orgId} AND role IN ('proprietario','gestor')`).map((r: any) => r.user_id);
}
/** Aviso para a central da empresa (proprietário e gestores), não para os motoristas. */
export async function notifyManagers(orgId: string | null, n: { kind: string; severity?: string; title: string; body?: string; link?: string; dedupeKey?: string }, db: Db = sql) {
  for (const uid of await managersOf(orgId, db)) await notify({ ...n, userId: uid, dedupeKey: n.dedupeKey ? `${n.dedupeKey}:${uid}` : undefined } as any, db);
}
/** Motorista envia uma macro pelo rastreador: registra hora, posição (telemetria), veículo, viagem e motorista. */
export async function registerMacro(user: AuthUser, codeOrNum: string, data: Record<string, any>, db: Db = sql) {
  const orgId = await driverOrg(user.id, db);
  const macros = await macrosFor(orgId, db);
  const m = macros.find((x) => x.code === codeOrNum || String(x.numero) === String(codeOrNum));
  if (!m) throw conflict('Macro não encontrada');
  if (m.tipo !== 'emergencia' && m.code !== 'solicitar_desbloqueio') await assertAcked(user.id, db);
  const pos = await positionOf(user.id, db);
  const veh = await vehicleOf(user.id, db);
  const [load] = await db`SELECT id, code FROM freight_loads WHERE driver_user_id = ${user.id} AND status NOT IN ('entregue','cancelado') LIMIT 1`;
  const clean: Record<string, any> = {};
  for (const f of (m.campos ?? []) as any[]) {
    const val = data?.[f.k];
    if (val == null || val === '') continue;
    clean[f.k] = f.tipo === 'numero' ? Math.max(0, Math.min(1e9, Number(val) || 0)) : String(val).slice(0, 300);
  }
  if (data?.obs) clean.obs = String(data.obs).slice(0, 300);
  if (m.code === 'solicitar_abastecimento' && pos.fuel_pct != null) clean.combustivel_restante_pct = Math.round(pos.fuel_pct * 10) / 10;
  const status = m.tipo === 'solicitacao' ? 'pendente' : 'registrada';
  const [ev] = await db`INSERT INTO tracker_macro_events (macro_id, code, label, tipo, user_id, org_id, vehicle_id, load_id, game_x, game_z, speed_kmh, fuel_pct, game_time_min,
                                                         posicao_origem, data, status)
                        VALUES (${m.id}, ${m.code}, ${m.label}, ${m.tipo}, ${user.id}, ${orgId}, ${veh?.id ?? null}, ${load?.id ?? null}, ${pos.x}, ${pos.z}, ${pos.speed},
                                ${pos.fuel_pct}, ${pos.game_time}, ${pos.origem}, ${clean}, ${status}) RETURNING *`;
  const out = { ...ev, id: Number(ev.id) };
  const pub = { type: 'macro', event: { id: out.id, code: m.code, label: m.label, tipo: m.tipo, status, user_id: user.id, driver: user.name, org_id: orgId, created_at: ev.created_at } };
  publish('admin', pub); publish('staff', pub);
  if (orgId) publish(`org:${orgId}`, pub);
  if (m.tipo === 'solicitacao') {
    for (const uid of await managersOf(orgId, db)) {
      await notify({ userId: uid, kind: 'macro_solicitacao', severity: 'alerta', title: `${user.name}: ${m.label}`, body: Object.entries(clean).map(([k, v]) => `${k}: ${v}`).join(' · '),
        link: '/frota/macros', dedupeKey: `macro:${ev.id}:${uid}` }, db);
    }
  }
  if (m.code === 'solicitar_desbloqueio') {
    await db`UPDATE vehicle_blocks SET status = 'desbloqueio_solicitado', release_requested_at = now() WHERE user_id = ${user.id} AND status = 'ativo'`;
  }
  if (m.tipo === 'emergencia') {
    await raiseRisk({ kind: m.code === 'acidente' ? 'acidente' : 'emergencia', userId: user.id, orgId, loadId: load?.id, vehicleId: veh?.id, origem: 'motorista',
      title: m.code === 'acidente' ? 'Acidente informado pelo motorista' : 'EMERGÊNCIA acionada pelo motorista', level: 'vermelho',
      data: { macro: out.id, posicao: pos, ...clean, resumo: clean.descricao ?? '' }, dedupe: `macro:${ev.id}` }, db);
  }
  if (m.code === 'inicio_viagem' || m.code === 'saida_carregamento') {
    const fs = await fleetSettings(orgId, db);
    if (load && fs.configurada && fs.checklist_obrigatorio) {
      const ok = await checklistOk(load.id, fs, db);
      if (!ok.ok) out.aviso = ok.motivo;
    }
  }
  return out;
}
/** Central responde a uma solicitação (aprovar, reprovar ou aprovar com limite). */
export async function respondMacro(actor: AuthUser, eventId: number, decisao: 'aprovada' | 'reprovada' | 'aprovada_limite', resposta: { limite_onc?: number | null; texto?: string | null },
                                   ip?: string, db: Db = sql) {
  const [ev] = await db`SELECT * FROM tracker_macro_events WHERE id = ${eventId}`;
  if (!ev) throw conflict('Solicitação não encontrada');
  if (ev.status !== 'pendente') throw conflict('Solicitação já respondida');
  if (!(await canManageDriver(actor, ev.user_id, db))) throw forbidden('Este motorista não é da sua frota');
  const limite = resposta.limite_onc != null ? Math.round(Number(resposta.limite_onc) * 100) : null;
  const resp = { texto: resposta.texto ?? null, limite_cents: limite };
  await db`UPDATE tracker_macro_events SET status = ${decisao}, response = ${resp}, responded_by = ${actor.id}, responded_at = now() WHERE id = ${eventId}`;
  let tx: any = null;
  if (decisao !== 'reprovada' && ['solicitar_abastecimento', 'solicitar_manutencao'].includes(ev.code) && ev.org_id) {
    // autorização excepcional: a despesa é lançada agora, no limite aprovado, e debitada da empresa em ONC
    const pedido = Math.round(num(ev.data?.valor) * 100);
    const valor = limite != null ? (pedido ? Math.min(pedido, limite) : limite) : pedido;
    if (valor > 0) {
      tx = await chargeExpense({ orgId: ev.org_id, userId: ev.user_id, vehicleId: ev.vehicle_id, loadId: ev.load_id, establishmentId: null,
        kind: ev.code === 'solicitar_abastecimento' ? 'abastecimento' : 'manutencao', litros: num(ev.data?.litros) || null, amountCents: valor, origem: 'central',
        motivo: `Autorização excepcional: ${ev.data?.motivo ?? ev.label}`, macroEventId: Number(ev.id), decidedBy: actor.id, forcar: true }, db);
    }
  }
  if (ev.code === 'solicitar_desbloqueio' && decisao !== 'reprovada') {
    const b = await activeBlock(ev.user_id, db);
    if (b) await releaseBlock(actor, b.id, resposta.texto ?? 'Desbloqueio autorizado pela central', ip, db);
  }
  if (ev.code === 'solicitar_desbloqueio' && decisao === 'reprovada') {
    await db`UPDATE vehicle_blocks SET status = 'ativo' WHERE user_id = ${ev.user_id} AND status = 'desbloqueio_solicitado'`;
  }
  const verbo = decisao === 'reprovada' ? 'REPROVADA' : decisao === 'aprovada_limite' ? `APROVADA COM LIMITE de ${((limite ?? 0) / 100).toLocaleString('pt-BR')} ONC` : 'APROVADA';
  await sendToDriver(actor.id, ev.user_id, `${ev.label}: ${verbo}.${resposta.texto ? ` ${resposta.texto}` : ''}${tx?.comprovante ? ` Comprovante ${tx.comprovante}.` : ''}`,
    { kind: 'autorizacao', priority: 'alta', org_id: ev.org_id, central: true, macro_event_id: Number(ev.id) }, db);
  await audit(actor.id, 'responder_macro', 'tracker_macro_events', String(eventId), { status: 'pendente' }, { status: decisao, ...resp }, ip, resposta.texto ?? undefined, db);
  return { ok: true, transacao: tx };
}

// ================================================================================================== rede, cartão e despesas
/** Estabelecimentos que a empresa pode usar: os próprios + os do cadastro geral homologados por ela. */
export async function networkFor(orgId: string | null, db: Db = sql) {
  if (!orgId) return db`SELECT e.*, NULL::bigint AS limite_rede FROM establishments e WHERE e.org_id IS NULL AND e.status = 'ativo' AND cardinality(e.restrito_a) = 0`;
  return db`SELECT e.*, n.limite_despesa_cents AS limite_rede FROM establishments e LEFT JOIN fleet_network n ON n.establishment_id = e.id AND n.org_id = ${orgId}
             WHERE e.status = 'ativo' AND (e.org_id = ${orgId} OR (e.org_id IS NULL AND n.org_id IS NOT NULL AND (cardinality(e.restrito_a) = 0 OR ${orgId} = ANY(e.restrito_a))))`;
}
const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
/** Estabelecimento (qualquer um com posição) onde o caminhão está agora, e se faz parte da rede da empresa. */
export async function establishmentAt(orgId: string | null, x: number, z: number, kinds: string[], db: Db = sql) {
  const all = await db`SELECT id, org_id, name, kind, game_x, game_z, raio_m, precos, limite_despesa_cents::float8, restrito_a FROM establishments
                        WHERE status = 'ativo' AND kind IN ${db(kinds)} AND game_x IS NOT NULL`;
  const here = all.map((e: any) => ({ ...e, d: dist(x, z, e.game_x, e.game_z) })).filter((e: any) => e.d <= e.raio_m).sort((a: any, b: any) => a.d - b.d)[0];
  if (!here) return null;
  const net = await networkFor(orgId, db);
  const inNet = net.find((n: any) => n.id === here.id);
  return { ...here, na_rede: !!inNet, limite_rede: inNet?.limite_rede ?? null };
}
export async function cardFor(userId: string, orgId: string | null, db: Db = sql) {
  if (!orgId) return null;
  const veh = await vehicleOf(userId, db);
  const [c] = await db`SELECT * FROM fuel_cards WHERE org_id = ${orgId} AND active AND (user_id = ${userId} ${veh ? db`OR vehicle_id = ${veh.id}` : db``})
                       ORDER BY (user_id = ${userId}) DESC LIMIT 1`;
  return c ?? null;
}
/** Lança uma despesa da frota: confere cartão, rede e limites; aprovada debita a empresa em ONC e gera comprovante. */
export async function chargeExpense(e: { orgId: string; userId: string | null; vehicleId?: string | null; loadId?: string | null; establishmentId: string | null;
  kind: 'abastecimento' | 'manutencao' | 'emergencia'; litros?: number | null; combustivel?: string | null; amountCents: number; origem: 'telemetria' | 'motorista' | 'central';
  motivo?: string | null; macroEventId?: number | null; decidedBy?: string | null; forcar?: boolean }, db: Db = sql) {
  const card = e.userId ? await cardFor(e.userId, e.orgId, db) : null;
  const lim = card?.limites ?? {};
  let status: 'aprovada' | 'negada' | 'irregular' = 'aprovada';
  let motivo = e.motivo ?? null;
  if (!e.forcar) {
    const fs = await fleetSettings(e.orgId, db);
    const net = e.establishmentId ? (await networkFor(e.orgId, db)).find((n: any) => n.id === e.establishmentId) : null;
    if (!e.establishmentId || (!net && fs.somente_rede)) { status = 'irregular'; motivo = 'Estabelecimento fora da rede conveniada da empresa'; }
    else if (card && card.estabelecimentos?.length && !card.estabelecimentos.includes(e.establishmentId)) { status = 'irregular'; motivo = 'Estabelecimento não autorizado neste cartão'; }
    else if (card && e.kind === 'abastecimento' && e.combustivel && card.combustiveis?.length && !card.combustiveis.includes(e.combustivel)) { status = 'negada'; motivo = 'Combustível não autorizado no cartão'; }
    if (status === 'aprovada' && card) {
      const [{ hoje }] = await db`SELECT COALESCE(SUM(amount_cents), 0)::float8 AS hoje FROM card_transactions WHERE card_id = ${card.id} AND status = 'aprovada'
                                   AND kind = 'abastecimento' AND created_at >= date_trunc('day', now())`;
      const [{ viagem }] = e.loadId ? await db`SELECT COALESCE(SUM(amount_cents), 0)::float8 AS viagem FROM card_transactions WHERE card_id = ${card.id} AND status = 'aprovada' AND load_id = ${e.loadId}`
        : [{ viagem: 0 }];
      if (e.kind === 'abastecimento' && lim.litros_max && num(e.litros) > num(lim.litros_max)) { status = 'negada'; motivo = `Acima do limite de ${lim.litros_max} L por abastecimento`; }
      else if (e.kind === 'abastecimento' && lim.diario_onc && hoje + e.amountCents > num(lim.diario_onc) * 100) { status = 'negada'; motivo = 'Limite diário de abastecimento do cartão'; }
      else if (lim.por_viagem_onc && e.loadId && viagem + e.amountCents > num(lim.por_viagem_onc) * 100) { status = 'negada'; motivo = 'Limite por viagem do cartão'; }
      else if (e.kind === 'manutencao' && lim.manutencao_onc && e.amountCents > num(lim.manutencao_onc) * 100) { status = 'negada'; motivo = 'Acima do limite de manutenção do cartão'; }
      else if (e.kind === 'emergencia' && lim.emergencia_onc && e.amountCents > num(lim.emergencia_onc) * 100) { status = 'negada'; motivo = 'Acima do limite emergencial do cartão'; }
    }
    if (status === 'aprovada' && net?.limite_rede && e.amountCents > num(net.limite_rede)) { status = 'negada'; motivo = 'Acima do limite de despesa deste estabelecimento'; }
  }
  if (status === 'aprovada' && e.amountCents > 0) {
    const [w] = await db`SELECT balance_cents::float8 AS b, allow_negative FROM accounts WHERE id = org_wallet(${e.orgId})`;
    if (w && !w.allow_negative && num(w.b) < e.amountCents) { status = 'negada'; motivo = 'Saldo insuficiente na carteira da empresa'; }
  }
  const comprovante = `ONB-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  return db.begin(async (tx) => {
    const [t] = await tx`INSERT INTO card_transactions (card_id, org_id, user_id, vehicle_id, load_id, establishment_id, kind, combustivel, litros, amount_cents, status, motivo, origem,
                                                        macro_event_id, comprovante, decided_by)
                         VALUES (${card?.id ?? null}, ${e.orgId}, ${e.userId}, ${e.vehicleId ?? null}, ${e.loadId ?? null}, ${e.establishmentId}, ${e.kind}, ${e.combustivel ?? null},
                                 ${e.litros ?? null}, ${e.amountCents}, ${status}, ${motivo}, ${e.origem}, ${e.macroEventId ?? null}, ${status === 'aprovada' ? comprovante : null},
                                 ${e.decidedBy ?? null}) RETURNING *`;
    if (status === 'aprovada' && e.amountCents > 0) {
      await tx`SELECT onc_transfer(org_wallet(${e.orgId}), system_account('receita_sistema'), ${e.amountCents}::bigint, ${e.kind === 'abastecimento' ? 'abastecimento_frota' : 'manutencao_frota'},
               ${`${e.kind === 'abastecimento' ? 'Abastecimento' : e.kind === 'manutencao' ? 'Manutenção' : 'Despesa emergencial'} — comprovante ${comprovante}`},
               ${`cartao:${t.id}`}, 'card_transaction', ${t.id}, ${e.decidedBy ?? e.userId})`;
    }
    return t;
  });
}

// ================================================================================================== checklist
export async function checklistOk(loadId: string, fs: any, db: Db = sql): Promise<{ ok: boolean; motivo?: string; status?: string }> {
  const [c] = await db`SELECT status FROM trip_checklists WHERE load_id = ${loadId} ORDER BY created_at DESC LIMIT 1`;
  if (!c) return { ok: false, motivo: 'Preencha o checklist de viagem no rastreador antes de sair.' };
  if (c.status === 'reprovado') return { ok: false, motivo: 'O checklist foi reprovado: corrija e envie de novo.', status: c.status };
  if (fs.checklist_aprovacao && c.status !== 'aprovado') return { ok: false, motivo: 'Aguardando a transportadora aprovar o checklist.', status: c.status };
  return { ok: true, status: c.status };
}

// ================================================================================================== plano de viagem
async function placeForFacility(facilityId: string, db: Db = sql) {
  const [p] = await db`SELECT gp.id, gp.name, gp.x, gp.z FROM game_company_map m
                        JOIN game_places gp ON gp.game_company_id = m.game_company_id AND (m.game_city_id IS NULL OR gp.game_city_id = m.game_city_id)
                       WHERE m.facility_id = ${facilityId} ORDER BY gp.samples DESC LIMIT 1`;
  return p ?? null;
}
/** Ao reservar o frete, o motorista recebe o plano de viagem no rastreador. */
export async function createPlanForLoad(loadId: string, db: Db = sql) {
  const [l] = await db`
    SELECT l.id, l.code, l.driver_user_id, l.carrier_org_id, o.distance_km::float8, o.deadline_sim, o.origin_facility_id, o.destination_facility_id,
           fo.name AS origem, co.name AS origem_cidade, co.uf AS origem_uf, fd.name AS destino, cd.name AS destino_cidade, cd.uf AS destino_uf
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
      JOIN facilities fo ON fo.id = o.origin_facility_id JOIN cities co ON co.id = fo.city_id
      JOIN facilities fd ON fd.id = o.destination_facility_id JOIN cities cd ON cd.id = fd.city_id WHERE l.id = ${loadId}`;
  if (!l) return null;
  const orgId = l.carrier_org_id ?? await driverOrg(l.driver_user_id, db);
  const fs = await fleetSettings(orgId, db);
  const po = await placeForFacility(l.origin_facility_id, db), pd = await placeForFacility(l.destination_facility_id, db);
  const net = await networkFor(orgId, db);
  const cities = [l.origem_cidade, l.destino_cidade].map((c: string) => c.toLowerCase());
  const poi: Record<string, any[]> = {};
  for (const e of net) {
    const near = (e.game_x != null && [po, pd].some((p) => p && dist(p.x, p.z, e.game_x, e.game_z) < 30_000)) || (e.cidade && cities.includes(String(e.cidade).toLowerCase()));
    (poi[e.kind] ??= []).push({ id: e.id, nome: e.name, cidade: e.cidade, rodovia: e.rodovia, x: e.game_x, z: e.game_z, perto_da_rota: !!near, precos: e.precos });
  }
  for (const k of Object.keys(poi)) poi[k].sort((a, b) => Number(b.perto_da_rota) - Number(a.perto_da_rota));
  const horas = l.distance_km ? l.distance_km / 65 : null;
  const paradas = horas && horas > 5 ? [{ tipo: 'descanso', descricao: 'Pausa de 30 min a cada 5h30 de direção (regra configurável do tacógrafo)' }] : [];
  if (horas && horas > 10) paradas.push({ tipo: 'pernoite', descricao: 'Pernoite: descanso de 11 h entre jornadas' });
  await db`UPDATE trip_plans SET status = 'substituido' WHERE load_id = ${loadId} AND status = 'ativo'`;
  const [p] = await db`INSERT INTO trip_plans (load_id, user_id, org_id, origem, destino, pontos, rodovias, distancia_km, tempo_min, paradas, poi, corredor_m, status)
    VALUES (${loadId}, ${l.driver_user_id}, ${orgId}, ${{ nome: l.origem, cidade: `${l.origem_cidade}/${l.origem_uf}`, x: po?.x ?? null, z: po?.z ?? null }},
            ${{ nome: l.destino, cidade: `${l.destino_cidade}/${l.destino_uf}`, x: pd?.x ?? null, z: pd?.z ?? null, prazo_sim: l.deadline_sim }}, '[]'::jsonb, '{}',
            ${l.distance_km}, ${horas ? Math.round(horas * 60) : null}, ${paradas}::jsonb, ${poi}, ${fs.corredor_m ?? 4000}, 'ativo') RETURNING *`;
  await sendToDriver(null, l.driver_user_id, `Plano de viagem da carga ${l.code}: ${l.origem_cidade} → ${l.destino_cidade} (${l.distance_km ? `${Math.round(l.distance_km)} km` : 'distância a confirmar'}). Veja em Viagem no rastreador.`,
    { kind: 'operacional', priority: 'normal', org_id: orgId, central: true }, db);
  return p;
}
export async function fillPlanCoords(loadId: string, db: Db = sql) {
  const [p] = await db`SELECT tp.id, tp.origem, tp.destino, o.origin_facility_id, o.destination_facility_id FROM trip_plans tp
                        JOIN freight_loads l ON l.id = tp.load_id JOIN freight_orders o ON o.id = l.order_id WHERE tp.load_id = ${loadId} AND tp.status = 'ativo'`;
  if (!p || (p.origem?.x != null && p.destino?.x != null)) return;
  const po = p.origem?.x == null ? await placeForFacility(p.origin_facility_id, db) : null;
  const pd = p.destino?.x == null ? await placeForFacility(p.destination_facility_id, db) : null;
  if (!po && !pd) return;
  const origem = po ? { ...p.origem, x: po.x, z: po.z, coord: 'aprendida pela telemetria' } : p.origem;
  const destino = pd ? { ...p.destino, x: pd.x, z: pd.z, coord: 'aprendida pela telemetria' } : p.destino;
  await db`UPDATE trip_plans SET origem = ${origem}::jsonb, destino = ${destino}::jsonb WHERE id = ${p.id}`;
}
/** Linha da rota com coordenadas conhecidas do mapa do jogo (origem, pontos e destino). */
export function planLine(p: any): { x: number; z: number }[] {
  const pts = [p.origem, ...(p.pontos ?? []), p.destino].filter((q: any) => q && q.x != null && q.z != null).map((q: any) => ({ x: Number(q.x), z: Number(q.z) }));
  return pts;
}
export function distToLine(x: number, z: number, line: { x: number; z: number }[]): number {
  if (!line.length) return Infinity;
  if (line.length === 1) return dist(x, z, line[0].x, line[0].z);
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / len2));
    best = Math.min(best, dist(x, z, a.x + t * dx, a.z + t * dz));
  }
  return best;
}

// ================================================================================================== ganchos da telemetria
/** Aprende a posição das cidades/empresas do jogo (inclusive mapas modificados) a partir das viagens reais. */
export async function learnPlace(p: { game_city_id?: string | null; game_company_id?: string | null; name: string; kind: 'cidade' | 'empresa'; x: number; z: number }, db: Db = sql) {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return;
  const [e] = await db`SELECT id, x, z, samples FROM game_places WHERE source = 'telemetria' AND kind = ${p.kind}
                        AND COALESCE(game_city_id, '') = ${p.game_city_id ?? ''} AND COALESCE(game_company_id, '') = ${p.game_company_id ?? ''}`;
  if (e) {
    const n = Math.min(e.samples, 20);
    await db`UPDATE game_places SET x = ${(e.x * n + p.x) / (n + 1)}, z = ${(e.z * n + p.z) / (n + 1)}, samples = samples + 1, updated_at = now() WHERE id = ${e.id}`;
  } else {
    await db`INSERT INTO game_places (game_city_id, game_company_id, name, kind, x, z) VALUES (${p.game_city_id ?? null}, ${p.game_company_id ?? null}, ${p.name.slice(0, 120)}, ${p.kind}, ${p.x}, ${p.z})`;
  }
}
export async function nearestPlace(x: number, z: number, db: Db = sql) {
  const rows = await db`SELECT name, kind, x, z FROM game_places WHERE kind = 'cidade'`;
  const best = rows.map((r: any) => ({ ...r, d: dist(x, z, r.x, r.z) })).sort((a: any, b: any) => a.d - b.d)[0];
  return best && best.d < 25_000 ? { nome: best.name, distancia_m: Math.round(best.d) } : null;
}

export interface HookCtx {
  userId: string; data: any; trip: any; load: any | null; cur: any; prev: any | null; d: any; t: number; harsh: number[]; refuelL: number; wearDrop: number; accident: boolean;
  overspeedStart: { speed: number; limit: number; x: number | null; z: number | null } | null; jobStarted: any | null; pickedUp: { job: any; x: number; z: number } | null; delivered: { job: any; x: number; z: number } | null;
}
/** Regras de frota e risco aplicadas a cada lote de telemetria recebido. */
export async function fleetHook(h: HookCtx, db: Db = sql) {
  const { taco } = await telemetryCfg();
  const orgId = h.load?.carrier_org_id ?? await driverOrg(h.userId, db);
  const fs = await fleetSettings(orgId, db);
  const loadId = h.load?.id ?? null;
  const x = num(h.cur?.x), z = num(h.cur?.z);
  const hasPos = h.cur && h.cur.x != null && h.cur.z != null;
  const stopped = !h.cur || num(h.cur.speed_kmh) < 3;
  // lugares do mapa do jogo: a empresa de origem (onde o implemento foi engatado) e a de destino (onde o trabalho foi entregue)
  for (const [ev, side] of [[h.pickedUp, 'source'], [h.delivered, 'destination']] as const) {
    const j = ev?.job;
    if (!ev || !j || ev.x == null || ev.z == null || !j[`${side}_city_id`]) continue;
    await learnPlace({ game_city_id: j[`${side}_city_id`], name: j[`${side}_city`] ?? j[`${side}_city_id`], kind: 'cidade', x: num(ev.x), z: num(ev.z) }, db);
    if (j[`${side}_company_id`]) await learnPlace({ game_city_id: j[`${side}_city_id`], game_company_id: j[`${side}_company_id`],
      name: `${j[`${side}_company`] ?? j[`${side}_company_id`]} (${j[`${side}_city`] ?? ''})`, kind: 'empresa', x: num(ev.x), z: num(ev.z) }, db);
  }
  // plano de viagem: completa as coordenadas da origem e do destino quando o lugar já é conhecido
  if (loadId && (h.pickedUp || h.delivered || !h.data.planCheckAt || h.t - h.data.planCheckAt > 300_000)) {
    h.data.planCheckAt = h.t;
    await fillPlanCoords(loadId, db);
  }
  if (hasPos && (!h.data.pertoAt || h.t - h.data.pertoAt > 60_000)) { h.data.perto_de = await nearestPlace(x, z, db); h.data.pertoAt = h.t; }
  // bloqueio programado: aplica só com o caminhão parado
  await applyPendingBlock(h.userId, stopped, db);
  // excesso de velocidade e frenagem brusca
  if (h.overspeedStart) { const o = h.overspeedStart; await raiseRisk({ kind: 'excesso_velocidade', userId: h.userId, orgId, loadId, title: `Excesso de velocidade: ${Math.round(num(o.speed))} km/h (limite ${Math.round(num(o.limit))})`,
    data: { velocidade: Math.round(num(o.speed)), limite: Math.round(num(o.limit)), x: o.x, z: o.z }, dedupe: `vel:${h.userId}:${Math.floor(h.t / 600_000)}` }, db); }
  for (const dv of h.harsh) await raiseRisk({ kind: 'frenagem_brusca', userId: h.userId, orgId, loadId, title: `Frenagem brusca (${Math.round(dv)} km/h por segundo)`, data: { desaceleracao_kmh_s: Math.round(dv), x, z },
    dedupe: `freio:${h.userId}:${Math.floor(h.t / 120_000)}` }, db);
  if (h.accident) await raiseRisk({ kind: 'acidente', userId: h.userId, orgId, loadId, origem: 'estimado', title: 'Possível acidente (aumento brusco de danos)', data: { x, z }, dedupe: `acid:${h.userId}:${Math.floor(h.t / 600_000)}` }, db);
  // cercas virtuais
  if (hasPos) {
    const fences = await db`SELECT id, name, kind, game_x, game_z, raio_m FROM geofences WHERE active AND (org_id IS NULL ${orgId ? db`OR org_id = ${orgId}` : db``})`;
    const inside: string[] = [];
    for (const f of fences) if (dist(x, z, f.game_x, f.game_z) <= f.raio_m) inside.push(f.id);
    const before: string[] = h.data.fences ?? [];
    for (const f of fences.filter((f: any) => inside.includes(f.id) && !before.includes(f.id))) {
      if (f.kind === 'restrito') await raiseRisk({ kind: 'area_restrita', userId: h.userId, orgId, loadId, title: `Entrada em área restrita: ${f.name}`, data: { cerca: f.id, x, z }, dedupe: `cerca:${h.userId}:${f.id}:${Math.floor(h.t / 1_800_000)}` }, db);
      else await raiseRisk({ kind: 'chegada_autorizada', userId: h.userId, orgId, loadId, level: 'verde', title: `Chegada a local autorizado: ${f.name}`, data: { cerca: f.id, x, z }, dedupe: `cerca:${h.userId}:${f.id}:${Math.floor(h.t / 1_800_000)}` }, db);
    }
    h.data.fences = inside;
  }
  // desvio de rota: (1) fora do corredor da rota autorizada com pontos de passagem; (2) afastando-se do destino.
  // As distâncias são em unidades do mapa do jogo (metros do mundo do ETS2), não em km do hodômetro.
  if (hasPos && loadId && num(h.cur.speed_kmh) > 10) {
    const [plan] = await db`SELECT origem, destino, pontos, corredor_m FROM trip_plans WHERE load_id = ${loadId} AND status = 'ativo'`;
    if (plan) {
      const line = planLine(plan);
      if ((plan.pontos?.length ?? 0) > 0 && line.length >= 2) {
        const dm = distToLine(x, z, line);
        if (dm > num(plan.corredor_m)) await raiseRisk({ kind: 'desvio_rota', userId: h.userId, orgId, loadId, title: `Desvio de rota: fora do corredor autorizado (${Math.round(dm)} m do mapa)`,
          data: { distancia_mapa: Math.round(dm), corredor_m: plan.corredor_m, x, z, regra: 'corredor' }, dedupe: `desvio:${loadId}:${Math.floor(h.t / 900_000)}` }, db);
      }
      const dest = plan.destino?.x != null ? plan.destino : null;
      if (dest) {
        const dd = dist(x, z, num(dest.x), num(dest.z));
        if (h.data.destMinLoad !== loadId) { h.data.destMinLoad = loadId; h.data.destMin = dd; }
        h.data.destMin = Math.min(num(h.data.destMin), dd);
        const tol = Math.max(3000, num(plan.corredor_m));
        if (dd - num(h.data.destMin) > tol) {
          await raiseRisk({ kind: 'desvio_rota', userId: h.userId, orgId, loadId, title: 'Desvio de rota: o caminhão está se afastando do destino',
            data: { afastamento_mapa: Math.round(dd - num(h.data.destMin)), x, z, regra: 'afastamento' }, dedupe: `desvio:${loadId}:${Math.floor(h.t / 900_000)}` }, db);
          h.data.destMin = dd;
        }
      }
    }
  }
  // regras que dependem da política da empresa: só valem com o gerenciamento de frota ativado (configuração salva)
  if (!fs.configurada) return;
  // parada não autorizada (em viagem, parado além do permitido, fora da rede e sem macro de parada)
  if (loadId && h.trip?.stoppedSince && ['em_transito', 'em_descanso'].includes(h.load?.status)) {
    const min = (h.t - h.trip.stoppedSince) / 60_000;
    if (min >= num(fs.parada_max_min ?? 60)) {
      const [mac] = await db`SELECT 1 FROM tracker_macro_events WHERE user_id = ${h.userId} AND code IN ('parada_alimentacao','parada_descanso','pernoite','fiscalizacao','problema_mecanico')
                               AND created_at > now() - interval '12 hours' LIMIT 1`;
      const at = hasPos ? await establishmentAt(orgId, x, z, Object.keys(ESTAB_KINDS), db) : null;
      if (!mac && !(at?.na_rede)) await raiseRisk({ kind: 'parada_nao_autorizada', userId: h.userId, orgId, loadId, title: `Parada não autorizada há ${Math.round(min)} min`,
        data: { minutos: Math.round(min), x, z, local: at?.name ?? null }, dedupe: `parada:${loadId}:${Math.floor(h.trip.stoppedSince / 60_000)}` }, db);
    }
  }
  // direção contínua (tacógrafo em tempo de jogo ou real)
  const contMax = num(taco.direcao_continua_max_min ?? 330);
  const contMin = taco.base_tempo === 'real' ? num(h.trip?.drivingMs) / 60_000 : num(h.data.cont_game_min);
  if (loadId && contMin > contMax) await raiseRisk({ kind: 'excesso_jornada', userId: h.userId, orgId, loadId, title: `Direção contínua de ${Math.round(contMin)} min (máximo ${contMax})`,
    data: { minutos: Math.round(contMin), base: taco.base_tempo ?? 'jogo' }, dedupe: `jornada:${h.userId}:${Math.floor(h.t / 3_600_000)}` }, db);
  // abastecimento (estimado pela variação do tanque) e manutenção (estimada pela queda do desgaste)
  if (h.refuelL > 0 && orgId) await handleExpense(h, orgId, 'abastecimento', h.refuelL, db);
  if (h.wearDrop > 0.02 && orgId) await handleExpense(h, orgId, 'manutencao', h.wearDrop, db);
}

async function handleExpense(h: HookCtx, orgId: string, kind: 'abastecimento' | 'manutencao', qty: number, db: Db) {
  const s = await allSettings();
  const x = num(h.cur?.x), z = num(h.cur?.z);
  const kinds = kind === 'abastecimento' ? ['posto'] : ['oficina', 'centro_manutencao', 'concessionaria', 'autoeletrica', 'borracharia'];
  const est = h.cur?.x != null ? await establishmentAt(orgId, x, z, kinds, db) : null;
  // autorização excepcional aprovada nas últimas horas (já debitada na aprovação) cobre UMA operação
  const [auth] = await db`SELECT id FROM tracker_macro_events WHERE user_id = ${h.userId} AND code = ${kind === 'abastecimento' ? 'solicitar_abastecimento' : 'solicitar_manutencao'}
                           AND status IN ('aprovada','aprovada_limite') AND responded_at > now() - interval '6 hours'
                           AND NOT COALESCE((response->>'consumida')::boolean, false) ORDER BY id DESC LIMIT 1`;
  if (auth) {
    await db`UPDATE tracker_macro_events SET response = COALESCE(response, '{}'::jsonb) || ${{ consumida: true, consumida_em: new Date().toISOString(), quantidade: Math.round(qty * 100) / 100 }}::jsonb WHERE id = ${auth.id}`;
    return;
  }
  if (s.frota?.cobrar_despesas_telemetria === false) return;
  const [diesel] = kind === 'abastecimento' ? await db`SELECT current_price::float8 AS p FROM products WHERE code = 'diesel_s10'` : [null];
  const price = kind === 'abastecimento' ? num(est?.precos?.diesel_s10 ?? diesel?.p ?? 6.2) : num(s.frota?.manutencao_onc_por_pct ?? 120);
  const amount = Math.round(qty * (kind === 'abastecimento' ? price : price * 100) * 100);
  const t = await chargeExpense({ orgId, userId: h.userId, loadId: h.load?.id ?? null, establishmentId: est ? est.id : null, kind,
    litros: kind === 'abastecimento' ? Math.round(qty) : null, combustivel: kind === 'abastecimento' ? 'diesel_s10' : null, amountCents: amount, origem: 'telemetria',
    motivo: est ? null : 'Nenhum estabelecimento cadastrado neste local' }, db);
  if (t.status !== 'aprovada') {
    await raiseRisk({ kind: kind === 'abastecimento' ? 'abastecimento_irregular' : 'manutencao_irregular', userId: h.userId, orgId, loadId: h.load?.id ?? null, origem: 'estimado',
      title: `${kind === 'abastecimento' ? `Abastecimento de ${Math.round(qty)} L` : 'Manutenção'} ${t.status === 'negada' ? 'negada' : 'fora da rede'}${est ? `: ${est.name}` : ''}`,
      data: { transacao: t.id, motivo: t.motivo, valor_estimado_cents: amount, x, z, resumo: t.motivo }, dedupe: `desp:${t.id}` }, db);
  }
}

// ================================================================================================== processamento contínuo
/** Perda de comunicação, atraso de entrega e bloqueios que esperavam parada com o jogo desligado. */
export async function processFleet(db: Db = sql) {
  const { taco } = await telemetryCfg();
  const stale = num(taco.perda_telemetria_s ?? 90);
  const lost = await db`SELECT l.id, l.code, l.driver_user_id, l.carrier_org_id, ts.updated_at FROM freight_loads l JOIN telemetry_state ts ON ts.user_id = l.driver_user_id
                         WHERE l.status IN ('em_transito','em_descanso','em_fiscalizacao') AND ts.updated_at < now() - make_interval(secs => ${stale})
                           AND ts.updated_at > now() - interval '24 hours' AND COALESCE((ts.data->>'paused')::boolean, false) = false`;
  for (const l of lost) {
    await raiseRisk({ kind: 'perda_comunicacao', userId: l.driver_user_id, orgId: l.carrier_org_id, loadId: l.id, origem: 'sistema',
      title: `Sem telemetria desde ${new Date(l.updated_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (carga ${l.code})`,
      data: { ultimo: l.updated_at }, dedupe: `perda:${l.id}:${new Date(l.updated_at).toISOString().slice(0, 16)}` }, db);
  }
  const late = await db`SELECT l.id, l.code, l.driver_user_id, l.carrier_org_id FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id
                         WHERE l.status NOT IN ('entregue','cancelado','frete_reservado') AND o.deadline_sim IS NOT NULL AND o.deadline_sim < sim_now()`;
  for (const l of late) await raiseRisk({ kind: 'atraso_entrega', userId: l.driver_user_id, orgId: l.carrier_org_id, loadId: l.id, origem: 'sistema', title: `Entrega atrasada: carga ${l.code}`, dedupe: `atraso:${l.id}` }, db);
  // sem telemetria recente, ninguém está dirigindo no jogo: o bloqueio programado pode valer
  const pend = await db`SELECT b.user_id FROM vehicle_blocks b LEFT JOIN telemetry_state ts ON ts.user_id = b.user_id
                         WHERE b.status = 'aguardando_parada' AND (ts.user_id IS NULL OR ts.updated_at < now() - make_interval(secs => ${stale}) OR COALESCE((ts.data->>'paused')::boolean, false))`;
  for (const b of pend) await applyPendingBlock(b.user_id, true, db);
}

let fleetTimer: ReturnType<typeof setInterval> | null = null;
export function startFleetLoop(ms = 30_000) {
  if (fleetTimer) return;
  let running = false;
  fleetTimer = setInterval(async () => { if (running) return; running = true; try { await processFleet(); } catch (e) { console.error('[frota]', e); } finally { running = false; } }, ms);
  (fleetTimer as any).unref?.();
}
export { LEVEL_RANK };
