// Viagem do GPS do app (módulo puro, servidor e navegador).
// Modo "virtual": o caminhão avança sozinho pela rota no ritmo configurado (segundos reais por km),
//   com paradas em postos/oficinas/descanso, consumo de diesel e pane seca.
// Modo "telemetria": a posição na rota acompanha os km rodados no ETS2 (proporcional ao trabalho do jogo).
import { LatLon, pointAt, Route, RoutePoi } from './roads';

export type Leg =
  | { k: 'rota'; a: number; b: number }
  | { k: 'ida' | 'volta'; poi: string; len: number }
  | { k: 'parada'; poi: string };
export type StopReason = 'destino' | 'poi' | 'combustivel' | 'pausa' | 'descanso' | null;

export interface TripState {
  mode: 'virtual' | 'telemetria';
  legs: Leg[];            // plano a partir de d0
  d0: number;             // distância da viagem (km) no início do plano
  moving: boolean;
  since: number;          // epoch ms do último ponto de controle
  d_since: number;        // km da viagem no ponto de controle
  fuel_since: number;     // litros no ponto de controle
  fuel_cap: number;
  km_per_l: number;
  sec_per_km: number;     // ritmo da viagem virtual (segundos reais por km)
  stop_reason: StopReason;
  stop_poi: string | null;
  resume_at: number | null;   // fim do descanso obrigatório (epoch ms)
  detour_poi: string | null;
  scale: number;          // telemetria: km da rota por km rodado no jogo
  served: string[];       // serviços já feitos na parada atual
}

export interface TripPos {
  d: number; main_km: number; p: LatLon; heading: number; on_detour: boolean; leg: Leg['k'] | null;
  at_stop: StopReason; poi: string | null; fuel_l: number; remaining_km: number; eta_s: number; next_stop_d: number;
}

export const legLen = (l: Leg) => (l.k === 'rota' ? Math.max(0, l.b - l.a) : l.k === 'parada' ? 0 : l.len);

export function newTrip(route: Route, o: { mode: 'virtual' | 'telemetria'; now: number; fuel_l: number; fuel_cap: number; km_per_l: number;
  sec_per_km: number; planned_game_km?: number | null }): TripState {
  return {
    mode: o.mode, legs: [{ k: 'rota', a: 0, b: route.km }], d0: 0, moving: o.mode === 'virtual', since: o.now, d_since: 0,
    fuel_since: o.fuel_l, fuel_cap: o.fuel_cap, km_per_l: o.km_per_l, sec_per_km: o.sec_per_km, stop_reason: null, stop_poi: null,
    resume_at: null, detour_poi: null, scale: o.planned_game_km ? route.km / o.planned_game_km : 1, served: [],
  };
}

/** Distância (km da viagem) da próxima parada obrigatória do plano: POI escolhido ou destino. */
export function nextStopD(t: TripState): { d: number; reason: 'poi' | 'destino'; poi: string | null } {
  let acc = t.d0;
  for (const l of t.legs) {
    if (l.k === 'parada' && acc >= t.d_since - 1e-6) return { d: acc, reason: 'poi', poi: l.poi };
    acc += legLen(l);
  }
  return { d: acc, reason: 'destino', poi: null };
}
export function planEnd(t: TripState): number { return t.legs.reduce((s, l) => s + legLen(l), t.d0); }

/** Distância percorrida na viagem em `now` (sem passar da próxima parada nem do tanque vazio). */
export function distanceAt(t: TripState, now: number, telemetryKm?: number | null): number {
  if (t.mode === 'telemetria') return Math.min(planEnd(t) - 0.05, Math.max(0, (telemetryKm ?? 0) * t.scale));
  if (!t.moving) return t.d_since;
  const free = t.d_since + Math.max(0, now - t.since) / 1000 / t.sec_per_km;
  const empty = t.d_since + t.fuel_since * t.km_per_l;
  return Math.min(free, nextStopD(t).d, empty);
}

export function tripPos(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number, telemetryKm?: number | null, telemetryFuel?: number | null): TripPos {
  const d = distanceAt(t, now, telemetryKm);
  const fuel = t.mode === 'telemetria' ? (telemetryFuel ?? t.fuel_since) : Math.max(0, t.fuel_since - (d - t.d_since) / t.km_per_l);
  let acc = t.d0, main = 0, p: LatLon = route.pts[0], heading = 0, legK: Leg['k'] | null = null, onDetour = false;
  let placed = false;
  for (const l of t.legs) {
    const len = legLen(l);
    if (!placed && d <= acc + len + 1e-9 && l.k !== 'parada') {
      const x = d - acc;
      legK = l.k;
      if (l.k === 'rota') {
        main = l.a + x;
        const pt = pointAt(route, main); p = pt.p; heading = pt.heading;
      } else {
        const poi = pois.get(l.poi);
        onDetour = true;
        if (poi) {
          main = poi.km;
          const f = len > 0 ? x / len : 1;
          const [from, to]: LatLon[] = l.k === 'ida' ? [poi.attach, [poi.lat, poi.lon]] : [[poi.lat, poi.lon], poi.attach];
          p = [from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f];
          const kx = Math.cos((p[0] * Math.PI) / 180);
          heading = (Math.atan2((to[1] - from[1]) * kx, to[0] - from[0]) * 180) / Math.PI;
        }
      }
      placed = true;
    }
    acc += len;
  }
  if (!placed) { main = route.km; const pt = pointAt(route, route.km); p = pt.p; heading = pt.heading; }
  const stop = nextStopD(t);
  let atStop: StopReason = null, poi: string | null = null;
  if (t.mode === 'virtual') {
    if (!t.moving) { atStop = t.stop_reason; poi = t.stop_poi; }
    else if (fuel <= 1e-6) atStop = 'combustivel';
    else if (d >= stop.d - 1e-6) { atStop = stop.reason; poi = stop.poi; }
  }
  const remaining = Math.max(0, planEnd(t) - d);
  return { d, main_km: main, p, heading, on_detour: onDetour, leg: legK, at_stop: atStop, poi, fuel_l: fuel, remaining_km: remaining,
           eta_s: remaining * t.sec_per_km, next_stop_d: stop.d };
}

/** Ponto de controle: congela a posição atual (para pausar, mudar plano ou abastecer). */
export function checkpoint(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number): TripState {
  const pos = tripPos(t, route, pois, now);
  return { ...t, since: now, d_since: pos.d, fuel_since: pos.fuel_l };
}

export class TripError extends Error { constructor(public code: string, msg: string) { super(msg); } }

/** Desvio para um posto/oficina/ponto de descanso à frente; depois a rota volta ao normal. */
export function planDetour(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number, poiId: string): TripState {
  if (t.mode !== 'virtual') throw new TripError('MODO_TELEMETRIA', 'No ETS2, use o GPS do jogo para entrar no posto; o app acompanha pela telemetria.');
  const poi = pois.get(poiId);
  if (!poi) throw new TripError('POI_INEXISTENTE', 'Ponto não encontrado nesta rota');
  const c = checkpoint(t, route, pois, now);
  const pos = tripPos(c, route, pois, now);
  if (pos.on_detour || t.detour_poi) throw new TripError('JA_EM_DESVIO', 'Conclua o desvio atual antes de escolher outro ponto');
  if (pos.at_stop === 'destino') throw new TripError('VIAGEM_CONCLUIDA', 'Você já chegou ao destino');
  if (poi.km < pos.main_km + 0.3) throw new TripError('POI_PARA_TRAS', 'Esse ponto já ficou para trás; escolha um à frente');
  const legs: Leg[] = [
    { k: 'rota', a: pos.main_km, b: poi.km }, { k: 'ida', poi: poi.id, len: poi.spur_km }, { k: 'parada', poi: poi.id },
    { k: 'volta', poi: poi.id, len: poi.spur_km }, { k: 'rota', a: poi.km, b: route.km },
  ];
  const moving = c.stop_reason === 'pausa' || c.stop_reason === 'descanso' ? c.moving : true;
  return { ...c, legs, d0: pos.d, detour_poi: poi.id, moving: c.fuel_since > 0 ? moving : false, served: [] };
}

/** Cancela o desvio enquanto ainda não chegou ao ponto. */
export function cancelDetour(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number): TripState {
  const c = checkpoint(t, route, pois, now);
  const pos = tripPos(c, route, pois, now);
  if (!t.detour_poi) return c;
  if (pos.leg !== 'rota' || pos.on_detour || (!t.moving && t.stop_reason === 'poi')) {
    throw new TripError('DESVIO_EM_CURSO', 'Você já está saindo da rota; conclua a parada e o GPS volta para a rota');
  }
  return { ...c, legs: [{ k: 'rota', a: pos.main_km, b: route.km }], d0: pos.d, detour_poi: null, served: [] };
}

/** Marca chegada numa parada (chamado pelo servidor quando a posição alcança o ponto/destino). */
export function arriveStop(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number): TripState {
  const pos = tripPos(t, route, pois, now);
  return { ...t, moving: false, since: now, d_since: pos.d, fuel_since: pos.fuel_l, stop_reason: pos.at_stop, stop_poi: pos.poi };
}

/** Sai da parada do POI (depois de abastecer/reparar/descansar) e volta para a rota. */
export function leaveStop(t: TripState, now: number): TripState {
  if (t.stop_reason !== 'poi' && t.stop_reason !== 'pausa' && t.stop_reason !== 'descanso' && t.stop_reason !== 'combustivel') return t;
  if (t.stop_reason === 'descanso' && t.resume_at && now < t.resume_at) {
    throw new TripError('DESCANSO_EM_CURSO', 'O descanso ainda não terminou');
  }
  if (t.fuel_since <= 1e-6) throw new TripError('SEM_COMBUSTIVEL', 'Tanque vazio: abasteça ou chame o socorro');
  let legs = t.legs, d0 = t.d0;
  if (t.stop_reason === 'poi') {
    // remove o marcador de parada já atendido (o plano passa a começar na volta para a rota)
    let acc = t.d0;
    const i = legs.findIndex((l) => { const hit = l.k === 'parada' && Math.abs(acc - t.d_since) < 1e-3; acc += legLen(l); return hit; });
    if (i >= 0) { legs = legs.slice(i + 1); d0 = t.d_since; }
  }
  const backOnRoute = t.stop_reason === 'poi';
  return { ...t, legs, d0, moving: true, since: now, stop_reason: null, stop_poi: null, resume_at: null,
           detour_poi: backOnRoute ? null : t.detour_poi, served: [] };
}

export function pause(t: TripState, route: Route, pois: Map<string, RoutePoi>, now: number, reason: 'pausa' | 'descanso', restMs = 0): TripState {
  if (!t.moving) return t;
  const c = checkpoint(t, route, pois, now);
  return { ...c, moving: false, stop_reason: reason, resume_at: reason === 'descanso' ? now + restMs : null };
}

export function refuel(t: TripState, liters: number): TripState {
  return { ...t, fuel_since: Math.min(t.fuel_cap, t.fuel_since + liters), served: [...t.served, 'abastecer'] };
}
