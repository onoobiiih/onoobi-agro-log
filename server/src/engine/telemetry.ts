// Validação da telemetria do ETS2.
// Coordenadas do jogo (x, z em metros do mundo do jogo) NÃO são lat/lon.
// A telemetria só LÊ dados do jogo: nenhum módulo altera cargas, pesos ou empresas no jogo.

export type FieldOrigin = 'telemetria' | 'estimado' | 'simulado' | 'declarado';

export interface StateSample {
  t: number;                 // epoch ms (relógio do PC, conferido pelo servidor)
  odometer_km?: number;
  speed_kmh?: number;
  limit_kmh?: number;
  x?: number; z?: number;
  fuel_l?: number;
  paused?: boolean;
}

export interface SampleFlags { flags: string[]; drivenKm: number }

/** Compara duas amostras consecutivas e aponta inconsistências físicas. */
export function checkSamples(prev: StateSample | null, cur: StateSample, maxSpeedKmh: number, ferryOrTrain = false): SampleFlags {
  const flags: string[] = [];
  if (!prev) return { flags, drivenKm: 0 };
  const dtMs = cur.t - prev.t;
  if (dtMs <= 0) {
    // Pacotes no mesmo milissegundo são normais; só um relógio que volta é suspeito.
    if (dtMs < -2000) flags.push('relogio_invalido');
    return { flags, drivenKm: 0 };
  }
  const dtH = dtMs / 3_600_000;
  let driven = 0;
  if (prev.odometer_km != null && cur.odometer_km != null) {
    driven = cur.odometer_km - prev.odometer_km;
    if (driven < -0.05) flags.push('odometro_regrediu');
    else if (driven > maxSpeedKmh * dtH * 1.1 + 0.5 && !ferryOrTrain) flags.push('distancia_impossivel');
  }
  if (cur.speed_kmh != null && cur.speed_kmh > maxSpeedKmh * 1.3) flags.push('velocidade_impossivel');
  if (prev.x != null && prev.z != null && cur.x != null && cur.z != null && !ferryOrTrain) {
    const jumpM = Math.hypot(cur.x - prev.x, cur.z - prev.z);
    const allowedM = Math.max(800, (maxSpeedKmh / 3.6) * dtH * 3600 * 3);
    if (jumpM > allowedM) flags.push('salto_de_posicao');
  }
  return { flags, drivenKm: Math.max(0, driven) };
}

export interface OverspeedState { active: boolean; since?: number }
export function overspeed(speedKmh: number | undefined, limitKmh: number | undefined, tolerancePct: number): boolean {
  if (speedKmh == null || !limitKmh || limitKmh <= 0) return false;
  return speedKmh > limitKmh * (1 + tolerancePct / 100) + 2;
}

// ---------------------------------------------------------------------------
// Correspondência entre o trabalho aceito no jogo e a carga reservada no ONOOBI
// ---------------------------------------------------------------------------
export interface GameJob {
  cargo_id?: string; cargo?: string; cargo_mass_kg?: number;
  source_city_id?: string; source_city?: string; source_company_id?: string; source_company?: string;
  destination_city_id?: string; destination_city?: string; destination_company_id?: string; destination_company?: string;
  planned_distance_km?: number; income?: number; special_job?: boolean; job_market?: string;
}
export interface Mapping { game_company_id: string; game_city_id: string | null; facility_id: string }
export interface CargoMapping { game_cargo_id: string; product_id: string }
export interface LoadRef { origin_facility_id: string; destination_facility_id: string; product_id: string; quantity_kg: number }

export type MatchMode = 'estrito' | 'flexivel' | 'livre';

export interface MatchResult {
  accepted: boolean;
  level: 'verificada' | 'com_alertas' | 'declarada';
  checks: Record<string, boolean | null>;
  reasons: string[];
}

function mapsTo(companyId: string | undefined, cityId: string | undefined, facility: string, maps: Mapping[]): boolean | null {
  const relevant = maps.filter((m) => m.facility_id === facility);
  if (!relevant.length) return null; // sem mapeamento cadastrado
  if (!companyId) return false;
  return relevant.some((m) => m.game_company_id === companyId && (!m.game_city_id || m.game_city_id === cityId));
}

export function matchJob(job: GameJob, load: LoadRef, companyMaps: Mapping[], cargoMaps: CargoMapping[], mode: MatchMode): MatchResult {
  const reasons: string[] = [];
  const origem = mapsTo(job.source_company_id, job.source_city_id, load.origin_facility_id, companyMaps);
  const destino = mapsTo(job.destination_company_id, job.destination_city_id, load.destination_facility_id, companyMaps);
  const cargoRel = cargoMaps.filter((c) => c.product_id === load.product_id);
  const carga = cargoRel.length ? cargoRel.some((c) => c.game_cargo_id === job.cargo_id) : null;
  const massa = job.cargo_mass_kg != null && load.quantity_kg > 0
    ? Math.abs(job.cargo_mass_kg - load.quantity_kg) / load.quantity_kg <= 0.35 : null;

  const checks = { origem, destino, carga, massa };
  const label: Record<string, string> = { origem: 'empresa de origem', destino: 'empresa de destino', carga: 'tipo de carga', massa: 'peso da carga' };
  for (const [k, v] of Object.entries(checks)) {
    if (v === false) reasons.push(`${label[k]} do jogo não corresponde ao frete`);
    if (v === null) reasons.push(`${label[k]}: sem mapeamento/telemetria — não verificado`);
  }

  if (mode === 'livre') return { accepted: true, level: 'declarada', checks, reasons };
  if (mode === 'estrito') {
    const ok = origem === true && destino === true && carga === true;
    return { accepted: ok, level: ok ? (massa === false ? 'com_alertas' : 'verificada') : 'com_alertas', checks, reasons };
  }
  // flexível: precisa bater o destino OU a carga; o restante vira alerta
  const ok = destino !== false && (destino === true || carga === true || (destino === null && carga === null));
  const allTrue = origem === true && destino === true && carga === true && massa !== false;
  return { accepted: ok, level: allTrue ? 'verificada' : ok ? 'com_alertas' : 'com_alertas', checks, reasons };
}

// ---------------------------------------------------------------------------
// Avaliação final de uma entrega informada pela telemetria
// ---------------------------------------------------------------------------
export interface TripSummary {
  drivenKm: number; flags: string[]; startedAt?: number; overspeedEvents: number; maxSpeedKmh: number;
  fuelUsedL: number; ferryOrTrain: boolean;
}
export interface DeliveryEval {
  status: 'verificada' | 'com_alertas' | 'rejeitada';
  flags: string[];
  campos: Record<string, FieldOrigin>;
  damagePct: number;
  distanceKm: number | null;
}

export function evaluateDelivery(trip: TripSummary, plannedKm: number | null, cargoDamage01: number | null,
                                 matchLevel: MatchResult['level'], minDistanceRatio: number, now: number, minDurationMs = 60_000): DeliveryEval {
  const flags = [...new Set(trip.flags)];
  if (plannedKm && minDistanceRatio > 0 && trip.drivenKm < plannedKm * minDistanceRatio && !trip.ferryOrTrain) {
    flags.push('distancia_percorrida_insuficiente');
  }
  if (trip.startedAt && minDurationMs > 0 && now - trip.startedAt < minDurationMs) flags.push('viagem_curta_demais');
  const severe = flags.some((f) => ['odometro_regrediu', 'distancia_impossivel', 'relogio_invalido', 'viagem_curta_demais'].includes(f));
  const status: DeliveryEval['status'] = severe ? 'rejeitada' : (flags.length || matchLevel !== 'verificada') ? 'com_alertas' : 'verificada';
  return {
    status,
    flags,
    campos: {
      distancia: trip.drivenKm > 0 ? 'telemetria' : 'estimado',
      avaria_carga: cargoDamage01 != null ? 'telemetria' : 'estimado',
      combustivel: trip.fuelUsedL > 0 ? 'telemetria' : 'estimado',
      peso: 'simulado',
    },
    damagePct: Math.round(Math.max(0, Math.min(1, cargoDamage01 ?? 0)) * 10000) / 100,
    distanceKm: trip.drivenKm > 0 ? Math.round(trip.drivenKm * 10) / 10 : null,
  };
}

/** Refuel detectado pela variação do tanque parado (o SDK 1.14 não emite evento de abastecimento). */
export function detectRefuel(prevFuel: number | undefined, curFuel: number | undefined, speedKmh: number | undefined): number {
  if (prevFuel == null || curFuel == null) return 0;
  const delta = curFuel - prevFuel;
  return delta > 5 && (speedKmh ?? 0) < 3 ? delta : 0;
}
