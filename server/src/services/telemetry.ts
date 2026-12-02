// Processamento da telemetria enviada pelo ONOOBI CONNECT.
// Separação de origens: cada informação registrada indica se veio da telemetria do jogo,
// se foi estimada pelo servidor, simulada pelo ONOOBI ou declarada pelo motorista.
import { sql, num } from '../db';
import { notify, type NotificationInput } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { checkSamples, detectRefuel, evaluateDelivery, matchJob, overspeed, type GameJob, type MatchMode } from '../engine/telemetry';
import { afterDelivery } from '../routes/freights';
import { pendingDriverSignatures } from './documents';
import { finishTelemetryTrip, startTrip } from './trips';
import { enqueue } from './yard';
import { activeBlock, assertCanDepart, fleetHook } from './fleet';

export interface Packet { t: number; k: 'state' | 'config' | 'gameplay' | 'session'; d: any }

const ACTIVE_PRELOAD = ['frete_reservado', 'aguardando_carregamento', 'em_carregamento', 'carregado'];
const ACTIVE_TRANSIT = ['em_transito', 'em_descanso', 'em_fiscalizacao', 'aguardando_descarregamento', 'em_descarregamento'];

function jobFromConfig(a: Record<string, any>): GameJob | null {
  if (!a || !Object.keys(a).length || !a['cargo.id']) return null;
  return {
    cargo_id: a['cargo.id'], cargo: a.cargo, cargo_mass_kg: num(a['cargo.mass']),
    source_city_id: a['source.city.id'], source_city: a['source.city'], source_company_id: a['source.company.id'], source_company: a['source.company'],
    destination_city_id: a['destination.city.id'], destination_city: a['destination.city'],
    destination_company_id: a['destination.company.id'], destination_company: a['destination.company'],
    planned_distance_km: a['planned_distance.km'] != null ? num(a['planned_distance.km']) : undefined,
    income: a.income != null ? num(a.income) : undefined, special_job: !!a['is.special.job'], job_market: a['job.market'],
  };
}

async function activeLoad(userId: string) {
  const [l] = await sql`
    SELECT l.id, l.code, l.status, l.quantity::float8, o.origin_facility_id, o.destination_facility_id, o.product_id,
           p.density_kg_per_unit::float8 AS density, o.distance_km::float8, l.carrier_org_id, o.contractor_org_id
      FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
     WHERE l.driver_user_id = ${userId} AND l.status NOT IN ('entregue','cancelado')`;
  return l ?? null;
}

export async function ingest(device: { id: string; user_id: string }, packets: Packet[], meta: { plugin?: string; game?: string }) {
  const s = await allSettings();
  const tcfg = s.telemetria ?? {};
  const maxSpeed = num(tcfg.velocidade_max_plausivel_kmh ?? 150);
  const outbox: NotificationInput[] = [];
  const events: { type: string; origin: string; data: any; load_id?: string | null }[] = [];
  const [st] = await sql`SELECT data, trip FROM telemetry_state WHERE user_id = ${device.user_id}`;
  const data: any = st?.data ?? {};
  const trip: any = st?.trip ?? {};
  let load = await activeLoad(device.user_id);
  const userId = device.user_id;
  const samples: any[] = [];
  const patio = s.patio?.ativo !== false;
  const after: (() => Promise<unknown>)[] = [];   // ações que dependem do estado já gravado
  // entradas das regras de frota/risco (aplicadas uma vez por lote)
  const taco = s.tacografo ?? {};
  const hook = { harsh: [] as number[], refuelL: 0, wearDrop: 0, accident: false, overspeedStart: null as any, jobStarted: null as any, pickedUp: null as any, delivered: null as any };
  const block = await activeBlock(device.user_id);
  const blocked = !!block && block.status !== 'aguardando_parada';

  for (const p of packets.slice(0, 500)) {
    if (!p || typeof p !== 'object') continue;
    const t = Number(p.t) || Date.now();

    if (p.k === 'session') {
      data.paused = p.d?.event === 'paused';
      data.session = p.d?.event;
      continue;
    }

    if (p.k === 'config') {
      const id = String(p.d?.id ?? '');
      const attrs = p.d?.attrs ?? {};
      if (id === 'truck') data.truck = { brand: attrs.brand, name: attrs.name, id: attrs.id, plate: attrs['license.plate'], fuel_capacity: attrs['fuel.capacity'] };
      if (id === 'trailer' || id === 'trailer.0') data.trailer_cfg = { name: attrs.name, id: attrs.id, body: attrs['body.type'] };
      if (id === 'job') {
        const job = jobFromConfig(attrs);
        const prevKey = data.job ? `${data.job.cargo_id}|${data.job.source_company_id}|${data.job.destination_company_id}` : null;
        const key = job ? `${job.cargo_id}|${job.source_company_id}|${job.destination_company_id}` : null;
        data.job = job;
        if (job && key !== prevKey) {
          hook.jobStarted = job;
          data.pickedUpKey = null;
          events.push({ type: 'trabalho_iniciado', origin: 'telemetria', data: job, load_id: load?.id });
          if (load && ACTIVE_PRELOAD.includes(load.status)) {
            const [maps, cargos] = await Promise.all([
              sql`SELECT game_company_id, game_city_id, facility_id FROM game_company_map WHERE facility_id IN (${load.origin_facility_id}, ${load.destination_facility_id})`,
              sql`SELECT game_cargo_id, product_id FROM game_cargo_map WHERE product_id = ${load.product_id}`,
            ]);
            const m = matchJob(job, { origin_facility_id: load.origin_facility_id, destination_facility_id: load.destination_facility_id,
              product_id: load.product_id, quantity_kg: load.quantity * load.density }, maps as any, cargos as any, (tcfg.modo_correspondencia ?? 'flexivel') as MatchMode);
            if (m.accepted && patio) {
              // Pátio ativo: o caminhão passa pela fila e pelo carregamento no app antes de sair (a nota sai no fim do carregamento).
              Object.assign(trip, { load_id: load.id, startedAt: t, drivenKm: 0, fuelUsedL: 0, flags: [], overspeedEvents: 0, maxSpeedKmh: 0,
                ferryOrTrain: false, match: m, plannedKm: job.planned_distance_km ?? null, drivingMs: 0, notified: {} });
              const lid = load.id, code = load.code, st0 = load.status;
              if (st0 === 'carregado') {
                after.push(async () => {
                  const gate = await assertCanDepart(userId, lid).then(() => null, (e: any) => e?.message ?? 'Saída não liberada');
                  if (gate) {
                    await notify({ userId, kind: 'saida_retida', severity: 'alerta', title: `Saída da carga ${code} retida`, body: gate, link: '/rastreador' });
                    return;
                  }
                  const pend = await pendingDriverSignatures(sql, lid);
                  if (pend.length) {
                    await notify({ userId, kind: 'assinar_documentos', severity: 'alerta', title: `Assine os documentos da carga ${code}`,
                      body: 'O trabalho do jogo foi aceito. Assine a nota no app para liberar a saída.', link: '/motorista' });
                    return;
                  }
                  await sql`SELECT freight_transition(${lid}, 'em_transito', 'telemetria', ${userId}, ${{ cargo_mass_kg: job.cargo_mass_kg, telemetry_job: job, correspondencia: m }}::jsonb)`;
                  await startTrip(lid, userId);
                });
              } else {
                if (st0 === 'frete_reservado') after.push(() => enqueue(lid, 'carga', 'telemetria'));
                outbox.push({ userId, kind: 'fila_patio', severity: 'info', title: `Trabalho do jogo aceito — carga ${code}`,
                  body: 'Seu caminhão está na fila do pátio para carregar. A nota fiscal virtual sai quando o carregamento terminar.', link: '/motorista' });
              }
            } else if (m.accepted) {
              await sql`SELECT freight_transition(${load.id}, 'em_transito', 'telemetria', ${userId},
                        ${{ cargo_mass_kg: job.cargo_mass_kg, telemetry_job: job, correspondencia: m }}::jsonb)`;
              Object.assign(trip, { load_id: load.id, startedAt: t, drivenKm: 0, fuelUsedL: 0, flags: [], overspeedEvents: 0, maxSpeedKmh: 0,
                ferryOrTrain: false, match: m, plannedKm: job.planned_distance_km ?? null, drivingMs: 0, notified: {} });
              load = await activeLoad(userId);
              outbox.push({ userId, kind: 'viagem_iniciada', severity: 'info', title: `Carga ${load!.code} em trânsito`,
                body: `Trabalho do jogo ${m.level === 'verificada' ? 'verificado' : 'aceito com alertas'}: ${job.source_city} → ${job.destination_city}`, link: '/motorista' });
            } else {
              events.push({ type: 'trabalho_nao_corresponde', origin: 'sistema', data: m, load_id: load.id });
              outbox.push({ userId, kind: 'trabalho_nao_corresponde', severity: 'alerta', title: 'O trabalho aceito no jogo não corresponde ao frete reservado',
                body: m.reasons.join('; '), link: '/motorista', dedupeKey: `nao_corresponde:${load.id}:${key}` });
            }
          }
        }
      }
      continue;
    }

    if (p.k === 'state') {
      const d = p.d ?? {};
      const cur = {
        t, speed_kmh: Math.abs(num(d.speed)) * 3.6, limit_kmh: num(d.limit) * 3.6, x: d.x, z: d.z, odometer_km: d.odo != null ? num(d.odo) : undefined,
        fuel_l: d.fuel != null ? num(d.fuel) : undefined,
      };
      const prev = data.last ?? null;
      // frenagem brusca: queda de velocidade por segundo entre leituras próximas (~4 por segundo)
      if (prev && !d.paused && cur.speed_kmh >= 0) {
        const dt = (t - prev.t) / 1000;
        if (dt >= 0.1 && dt <= 3 && prev.speed_kmh > 20) {
          const dec = (prev.speed_kmh - cur.speed_kmh) / dt;
          if (dec >= num(taco.frenagem_brusca_kmh_s ?? 25) && (!data.lastHarshAt || t - data.lastHarshAt > 20_000)) {
            hook.harsh.push(dec); data.lastHarshAt = t;
            events.push({ type: 'frenagem_brusca', origin: 'telemetria', data: { desaceleracao_kmh_s: Math.round(dec), de: Math.round(prev.speed_kmh), para: Math.round(cur.speed_kmh) }, load_id: load?.id });
          }
        }
      }
      // direção contínua em tempo de jogo (a pausa conta a partir de N minutos de jogo parado)
      const gt = d.game_time != null ? num(d.game_time) : null;
      if (gt != null && !d.paused) {
        const moving0 = cur.speed_kmh > 3;
        if (moving0) {
          if (data.stopGameStart != null && gt - data.stopGameStart >= num(taco.pausa_min ?? 30)) data.cont_game_min = 0;
          data.stopGameStart = null;
          if (data.lastGt != null && gt >= data.lastGt) data.cont_game_min = num(data.cont_game_min) + Math.min(30, gt - data.lastGt);
        } else if (data.stopGameStart == null) data.stopGameStart = gt;
        data.lastGt = gt;
      }
      // coleta no implemento: o caminhão está na empresa de origem do trabalho
      if (d.trailer?.connected && data.job && !data.pickedUpKey && !data.trailerWasConnected) {
        hook.pickedUp = { job: data.job, x: cur.x, z: cur.z };
        data.pickedUpKey = `${data.job.cargo_id}|${data.job.source_company_id}`;
      }
      data.trailerWasConnected = !!d.trailer?.connected;
      // manutenção: queda do desgaste total com o caminhão parado (reparo na oficina)
      const wearSum = ['engine', 'transmission', 'cabin', 'chassis', 'wheels'].reduce((a, k) => a + num(d.wear?.[k]), 0);
      if (data.lastWearSum != null && cur.speed_kmh < 1 && data.lastWearSum - wearSum > 0.02) hook.wearDrop = Math.max(hook.wearDrop, data.lastWearSum - wearSum);
      if (d.wear) data.lastWearSum = wearSum;
      const inTrip = !!(load && trip.load_id === load.id && (ACTIVE_TRANSIT.includes(load.status) || (patio && ACTIVE_PRELOAD.includes(load.status))));
      const chk = checkSamples(prev, cur, maxSpeed, !!trip.ferryOrTrain);
      if (inTrip) {
        trip.drivenKm = num(trip.drivenKm) + chk.drivenKm;
        trip.flags = [...new Set([...(trip.flags ?? []), ...chk.flags])];
        trip.maxSpeedKmh = Math.max(num(trip.maxSpeedKmh), cur.speed_kmh);
        if (prev?.fuel_l != null && cur.fuel_l != null && cur.fuel_l < prev.fuel_l) trip.fuelUsedL = num(trip.fuelUsedL) + (prev.fuel_l - cur.fuel_l);
        if (chk.flags.length) events.push({ type: 'inconsistencia_telemetria', origin: 'sistema', data: { flags: chk.flags, prev, cur }, load_id: load!.id });
        trip.ferryOrTrain = false;
      }
      // Excesso de velocidade
      const over = overspeed(cur.speed_kmh, cur.limit_kmh, num(tcfg.tolerancia_excesso_velocidade_pct ?? 10));
      if (over && !data.overspeed) {
        hook.overspeedStart ??= { speed: cur.speed_kmh, limit: cur.limit_kmh, x: cur.x ?? null, z: cur.z ?? null };
        events.push({ type: 'excesso_velocidade', origin: 'telemetria', data: { speed: cur.speed_kmh, limit: cur.limit_kmh }, load_id: load?.id });
        if (inTrip) trip.overspeedEvents = num(trip.overspeedEvents) + 1;
        if (!data.lastOverspeedNotify || t - data.lastOverspeedNotify > 5 * 60_000) {
          outbox.push({ userId, kind: 'excesso_velocidade', severity: 'alerta',
            title: `Excesso de velocidade: ${cur.speed_kmh.toFixed(0)} km/h (limite ${cur.limit_kmh.toFixed(0)} km/h)`, body: 'Dado da telemetria do jogo.' });
          data.lastOverspeedNotify = t;
        }
      }
      data.overspeed = over;
      // Abastecimento (estimado pela variação do tanque)
      const refuel = detectRefuel(prev?.fuel_l, cur.fuel_l, cur.speed_kmh);
      if (refuel > 0) { events.push({ type: 'abastecimento', origin: 'estimado', data: { litros: Math.round(refuel) }, load_id: load?.id }); hook.refuelL += refuel; }
      // Combustível baixo
      if (d.fuel_warning && !data.fuelWarned) {
        outbox.push({ userId, kind: 'combustivel_baixo', severity: 'alerta', title: 'Combustível baixo no caminhão', body: `${(cur.fuel_l ?? 0).toFixed(0)} L restantes` });
        data.fuelWarned = true;
      }
      if (!d.fuel_warning) data.fuelWarned = false;
      // Danos
      const cargoDamage = num(d.trailer?.cargo_damage ?? d.job_cargo_damage);
      if (inTrip && cargoDamage - num(trip.lastDamageNotified) >= 0.05) {
        outbox.push({ userId, kind: 'dano_carga', severity: 'alerta', title: `Avaria na carga: ${(cargoDamage * 100).toFixed(1)}%`, body: 'A avaria reduz o valor do frete.' });
        trip.lastDamageNotified = cargoDamage;
      }
      const chassis = num(d.wear?.chassis) + num(d.wear?.cabin);
      if (prev && data.lastChassis != null && chassis - num(data.lastChassis) > 0.03) {
        hook.accident = true;
        events.push({ type: 'possivel_acidente', origin: 'estimado', data: { aumento_desgaste: chassis - num(data.lastChassis) }, load_id: load?.id });
        outbox.push({ userId, kind: 'possivel_acidente', severity: 'critico', title: 'Possível acidente detectado', body: 'Aumento brusco de danos no caminhão (estimativa).' });
      }
      data.lastChassis = chassis;
      // Descanso e tempo de direção
      if (inTrip) {
        const moving = cur.speed_kmh > 5;
        if (moving) {
          trip.stoppedSince = null;
          if (prev) trip.drivingMs = num(trip.drivingMs) + Math.min(60_000, Math.max(0, t - prev.t));
          if (load!.status === 'em_descanso') {
            await sql`SELECT freight_transition(${load!.id}, 'em_transito', 'telemetria', ${userId}, ${{ origem: 'estimado' }}::jsonb)`;
            load!.status = 'em_transito';
          }
        } else {
          trip.stoppedSince = trip.stoppedSince ?? t;
          const minutes = (t - trip.stoppedSince) / 60_000;
          if (minutes >= num(tcfg.minutos_parado_para_descanso ?? 5) && !d.engine && load!.status === 'em_transito') {
            await sql`SELECT freight_transition(${load!.id}, 'em_descanso', 'telemetria', ${userId}, ${{ origem: 'estimado', parado_min: Math.round(minutes) }}::jsonb)`;
            load!.status = 'em_descanso';
            trip.drivingMs = 0;
          }
        }
        trip.notified = trip.notified ?? {};
        if (num(trip.drivingMs) > num(tcfg.horas_direcao_alerta ?? 5.5) * 3_600_000 && !trip.notified.direcao) {
          outbox.push({ userId, kind: 'tempo_direcao', severity: 'alerta', title: 'Tempo de direção excessivo', body: 'Faça uma pausa para descanso.' });
          trip.notified.direcao = true;
        }
        if (d.rest_stop != null && num(d.rest_stop) > 0 && num(d.rest_stop) < 30 && !trip.notified.descanso) {
          outbox.push({ userId, kind: 'necessidade_descanso', severity: 'alerta', title: 'O jogo indica necessidade de descanso em breve',
            body: `Próxima parada obrigatória em ${num(d.rest_stop)} min de jogo.` });
          trip.notified.descanso = true;
        }
      }
      // Amostras de trajeto (coordenadas do JOGO)
      const interval = num(tcfg.intervalo_amostra_s ?? 10) * 1000;
      if (!data.lastSampleAt || t - data.lastSampleAt >= interval) {
        samples.push({ load_id: inTrip ? load!.id : null, x: cur.x ?? null, z: cur.z ?? null, speed: cur.speed_kmh, limit: cur.limit_kmh || null,
                       odo: cur.odometer_km ?? null, fuel: cur.fuel_l ?? null, at: new Date(Math.min(t, Date.now())).toISOString(),
                       gt: d.game_time != null ? Math.round(num(d.game_time)) : null, engine: !!d.engine, paused: !!d.paused,
                       fuel_pct: d.fuel_cap ? Math.round((num(d.fuel) / num(d.fuel_cap)) * 1000) / 10 : null });
        data.lastSampleAt = t;
      }
      data.last = cur;
      data.state = {
        speed_kmh: Math.round(cur.speed_kmh), limit_kmh: Math.round(cur.limit_kmh), fuel_l: cur.fuel_l, fuel_capacity_l: d.fuel_cap,
        fuel_avg_l_100km: d.fuel_avg != null ? Math.round(num(d.fuel_avg) * 1000) / 10 : null, odometer_km: cur.odometer_km,
        position: { x: cur.x, y: d.y, z: cur.z, sistema: 'coordenadas do mapa do ETS2 (não geográficas)' },
        engine_on: !!d.engine, parking_brake: !!d.pbrake, game_time_min: d.game_time, rest_stop_min: d.rest_stop,
        nav_km: d.nav_dist != null ? Math.round(num(d.nav_dist) / 100) / 10 : null, nav_min: d.nav_time != null ? Math.round(num(d.nav_time) / 6) / 10 : null,
        wear: d.wear, trailer: d.trailer, cargo_damage_pct: Math.round(cargoDamage * 1000) / 10, paused: !!d.paused,
        time_scale: d.local_scale != null ? Math.round(num(d.local_scale) * 10) / 10 : null, cont_game_min: Math.round(num(data.cont_game_min)),
      };
      continue;
    }

    if (p.k === 'gameplay') {
      const id = String(p.d?.id ?? '');
      const a = p.d?.attrs ?? {};
      events.push({ type: `jogo:${id}`, origin: 'telemetria', data: a, load_id: load?.id });
      if (id === 'player.use.ferry' || id === 'player.use.train') trip.ferryOrTrain = true;
      if (id === 'player.tollgate.paid') trip.tolls = num(trip.tolls) + num(a['pay.amount']);
      if (id === 'player.fined') {
        outbox.push({ userId, kind: 'multa_jogo', severity: 'alerta', title: `Multa no jogo: ${a['fine.offence'] ?? 'infração'}`,
          body: tcfg.aplicar_multas_do_jogo ? 'Valor convertido em ONC e debitado da sua carteira.' : 'Registrada no histórico (sem cobrança em ONC).' });
        if (tcfg.aplicar_multas_do_jogo && num(a['fine.amount']) > 0) {
          await sql`SELECT onc_transfer(user_wallet(${userId}), system_account('impostos'), ${Math.round(num(a['fine.amount']) * 100)}::bigint, 'multa_transito',
                    ${`Multa (jogo): ${a['fine.offence'] ?? ''}`}, ${`multa:${device.id}:${t}`}, NULL, NULL, ${userId})`.catch(() => {});
        }
      }
      if (id === 'job.cancelled' && load && trip.load_id === load.id && ACTIVE_TRANSIT.includes(load.status)) {
        await sql`SELECT freight_cancel_load(${load.id}, 'Trabalho cancelado no jogo', 'telemetria', ${userId})`;
        outbox.push({ userId, kind: 'carga_cancelada', severity: 'alerta', title: `Carga ${load.code} cancelada no jogo`, body: 'Multa de cancelamento aplicada conforme as regras do frete.' });
        outbox.push({ orgId: load.contractor_org_id, kind: 'carga_cancelada', severity: 'alerta', title: `Carga ${load.code} cancelada pelo motorista (telemetria)` });
        Object.assign(trip, { load_id: null });
        load = null;
      }
      if (id === 'job.delivered') hook.delivered = { job: data.job, x: data.last?.x, z: data.last?.z };
      if (id === 'job.delivered' && load && trip.load_id === load.id && (ACTIVE_TRANSIT.includes(load.status) || (patio && ACTIVE_PRELOAD.includes(load.status)))) {
        const planned = a['distance.km'] != null ? num(a['distance.km']) : trip.plannedKm;
        const damage = a['cargo.damage'] != null ? num(a['cargo.damage']) : null;
        const ev = evaluateDelivery({ drivenKm: num(trip.drivenKm), flags: trip.flags ?? [], startedAt: trip.startedAt, overspeedEvents: num(trip.overspeedEvents),
          maxSpeedKmh: num(trip.maxSpeedKmh), fuelUsedL: num(trip.fuelUsedL), ferryOrTrain: !!trip.ferryOrTrain },
          planned, damage, trip.match?.level ?? 'com_alertas', num(tcfg.razao_distancia_minima ?? 0), t, num(tcfg.duracao_minima_viagem_s ?? 60) * 1000);
        const verification = {
          origem: 'telemetria', avaliacao: ev, correspondencia: trip.match ?? null, receita_jogo: a.revenue ?? null,
          tempo_entrega_jogo: a['delivery.time'] ?? null, auto_estacionar: a['auto.park.used'] ?? null, auto_carregar: a['auto.load.used'] ?? null,
          excessos_velocidade: num(trip.overspeedEvents), velocidade_maxima_kmh: Math.round(num(trip.maxSpeedKmh)), pedagios_jogo: trip.tolls ?? 0,
        };
        if (ev.status === 'rejeitada') {
          await sql`UPDATE freight_loads SET verification_status = 'rejeitada', verification = verification || ${verification}::jsonb WHERE id = ${load.id}`;
          events.push({ type: 'entrega_rejeitada', origin: 'sistema', data: ev, load_id: load.id });
          outbox.push({ userId, kind: 'entrega_rejeitada', severity: 'critico', title: `Entrega ${load.code} retida para análise`,
            body: `Inconsistências: ${ev.flags.join(', ')}. A administração vai revisar.` });
          const admins = await sql`SELECT id FROM users WHERE is_admin AND status = 'ativo'`;
          for (const ad of admins) outbox.push({ userId: ad.id, kind: 'revisao_necessaria', severity: 'alerta', title: `Revisar entrega ${load.code}`, body: ev.flags.join(', '), link: '/admin/fretes' });
        } else if (blocked) {
          // Veículo bloqueado: a entrega do jogo fica retida no app até a central liberar (o SDK não impede a entrega no jogo).
          const pd = { damage_pct: ev.damagePct, verification, status: ev.status, distance_km: ev.distanceKm, fuel_l: trip.fuelUsedL ? Math.round(num(trip.fuelUsedL)) : null,
                       retida_bloqueio: true, patio };
          await sql`UPDATE freight_loads SET pending_delivery = ${pd}::jsonb WHERE id = ${load.id}`;
          events.push({ type: 'entrega_retida_bloqueio', origin: 'sistema', data: { bloqueio: block.id, motivo: block.motivo }, load_id: load.id });
          outbox.push({ userId, kind: 'entrega_retida', severity: 'critico', title: `Entrega ${load.code} retida: veículo bloqueado`,
            body: 'A conclusão no app fica suspensa até a central liberar o veículo. Use a macro 21 para pedir o desbloqueio.', link: '/rastreador' });
          if (load.carrier_org_id) outbox.push({ orgId: load.carrier_org_id, kind: 'entrega_retida', severity: 'alerta', title: `Entrega ${load.code} retida por bloqueio`, link: '/frota/bloqueios' });
          Object.assign(trip, { load_id: null });
        } else if (patio) {
          // Pátio ativo: a entrega do jogo fica pendente até a descarga (fila no destino).
          const pd = { damage_pct: ev.damagePct, verification, status: ev.status, distance_km: ev.distanceKm, fuel_l: trip.fuelUsedL ? Math.round(num(trip.fuelUsedL)) : null };
          await sql`UPDATE freight_loads SET pending_delivery = ${pd}::jsonb WHERE id = ${load.id}`;
          const lid = load.id;
          if (ACTIVE_PRELOAD.includes(load.status)) {
            outbox.push({ userId, kind: 'saida_pendente', severity: 'alerta', title: `Carga ${load.code} entregue no jogo antes da liberação`,
              body: 'Termine o carregamento e assine os documentos no app; a descarga começa logo depois.', link: '/motorista' });
          } else {
            after.push(async () => { await finishTelemetryTrip(lid); await enqueue(lid, 'descarga', 'telemetria'); });
            outbox.push({ userId, kind: 'fila_descarga', severity: 'info', title: `Carga ${load.code} entregue no jogo`, body: 'Seu caminhão está na fila para descarregar no app.', link: '/motorista' });
          }
          Object.assign(trip, { load_id: null });
        } else {
          const [res] = await sql`SELECT freight_deliver(${load.id}, ${ev.damagePct}::numeric, ${verification}::jsonb, ${ev.status}, 'telemetria', ${userId},
                                   ${ev.distanceKm}::numeric, ${trip.fuelUsedL ? Math.round(num(trip.fuelUsedL)) : null}::numeric) AS r`;
          await afterDelivery(load.id, res.r);
          if (res.r.ok) { Object.assign(trip, { load_id: null }); load = null; }
        }
      }
    }
  }

  // Regras de frota e risco (rastreamento, cercas, desvio, paradas, jornada, despesas, bloqueio programado)
  try {
    await fleetHook({ userId, data, trip, load, cur: data.last ?? null, prev: null, d: null, t: Date.now(), harsh: hook.harsh, refuelL: hook.refuelL, wearDrop: hook.wearDrop,
      accident: hook.accident, overspeedStart: hook.overspeedStart, jobStarted: hook.jobStarted, pickedUp: hook.pickedUp, delivered: hook.delivered });
  } catch (e) { console.error('[telemetria] regras de frota', e); }

  // Persistência
  await sql`
    INSERT INTO telemetry_state (user_id, device_id, updated_at, data, trip) VALUES (${userId}, ${device.id}, now(), ${data}::jsonb, ${trip}::jsonb)
    ON CONFLICT (user_id) DO UPDATE SET device_id = EXCLUDED.device_id, updated_at = now(), data = EXCLUDED.data, trip = EXCLUDED.trip`;
  await sql`UPDATE telemetry_devices SET last_seen_at = now(), plugin_version = COALESCE(${meta.plugin ?? null}, plugin_version),
            game = COALESCE(${meta.game ?? null}, game) WHERE id = ${device.id}`;
  for (const e of events) {
    await sql`INSERT INTO telemetry_events (device_id, user_id, load_id, type, origin, data) VALUES (${device.id}, ${userId}, ${e.load_id ?? null}, ${e.type}, ${e.origin}, ${e.data ?? {}}::jsonb)`;
  }
  for (const s1 of samples) {
    await sql`INSERT INTO telemetry_samples (user_id, load_id, at, game_x, game_z, speed_kmh, limit_kmh, odometer_km, fuel_l, game_time_min, engine, paused, fuel_pct)
              VALUES (${userId}, ${s1.load_id}, ${s1.at}::timestamptz, ${s1.x}, ${s1.z}, ${s1.speed}, ${s1.limit}, ${s1.odo}, ${s1.fuel}, ${s1.gt}, ${s1.engine}, ${s1.paused}, ${s1.fuel_pct})`;
  }
  for (const n of outbox) await notify(n);
  for (const fn of after) { try { await fn(); } catch (e) { console.error('[telemetria] ação pós-ingestão', e); } }
  if (after.length) load = await activeLoad(userId);

  const live = { type: 'telemetry', user_id: userId, state: data.state ?? null, job: data.job ?? null, paused: !!data.paused,
                 load: load ? { id: load.id, code: load.code, status: load.status } : null,
                 trip: { driven_km: Math.round(num(trip.drivenKm) * 10) / 10, flags: trip.flags ?? [], match: trip.match?.level ?? null } };
  publish(`user:${userId}`, live);
  if (load?.carrier_org_id) publish(`org:${load.carrier_org_id}`, live);
  publish('admin', live);
  return { processed: packets.length, events: events.length, load: live.load };
}
