// Clima SIMULADO (determinístico) usado quando o tempo está acelerado ou quando não
// há dados reais. Sempre rotulado como "simulado" na interface.
import { dayOfYear } from './agro';

export interface SimWeatherEvent { type: string; intensity: number }
export interface SimDay {
  date: string; tmin: number; tmax: number; rain_mm: number; rain_prob: number; wind_kmh: number;
  humidity: number; radiation_mj: number; kind: 'simulado';
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Probabilidade climatológica de chuva por latitude e mês (aproximação por regime). */
export function rainProbability(lat: number, month: number): number {
  const wetSeason = [10, 11, 12, 1, 2, 3, 4].includes(month);
  if (lat > -20) {
    // Cerrado / Centro-Norte: estação seca bem marcada (mai–set)
    if ([6, 7, 8].includes(month)) return 0.03;
    if ([5, 9].includes(month)) return 0.12;
    return wetSeason ? 0.6 : 0.2;
  }
  if (lat > -23) return wetSeason ? 0.45 : 0.15;  // transição
  return 0.33;                                    // Sul: chuva distribuída
}

export function simulateDay(lat: number, lon: number, date: Date, events: SimWeatherEvent[] = []): SimDay {
  const iso = date.toISOString().slice(0, 10);
  const rnd = mulberry32(hash(`${lat.toFixed(2)}|${lon.toFixed(2)}|${iso}`));
  const doy = dayOfYear(date);
  const month = date.getUTCMonth() + 1;
  const base = 26 + (lat + 15) * 0.35;
  const amp = 1 + Math.max(0, Math.abs(lat) - 5) * 0.25;
  const tmean = base + amp * Math.cos((2 * Math.PI * (doy - 15)) / 365) + (rnd() - 0.5) * 3;
  const range = 9 + rnd() * 5;
  let tmin = tmean - range / 2;
  let tmax = tmean + range / 2;
  const prob = rainProbability(lat, month);
  let rain = rnd() < prob ? -Math.log(1 - rnd() * 0.999) * 12 : 0;
  let wind = 4 + rnd() * 14;
  let humidity = rain > 0 ? 75 + rnd() * 20 : 40 + rnd() * 30;

  for (const ev of events) {
    const k = ev.intensity;
    if (ev.type === 'chuva_intensa') { rain = Math.max(rain, 35 + 60 * k); humidity = 95; }
    if (ev.type === 'seca') { rain = 0; tmax += 2 + 3 * k; humidity = Math.min(humidity, 30); }
    if (ev.type === 'geada') { tmin = Math.min(tmin, 1 - 4 * k); }
    if (ev.type === 'vento_forte') { wind = Math.max(wind, 30 + 40 * k); }
    if (ev.type === 'granizo') { rain = Math.max(rain, 20 + 30 * k); wind = Math.max(wind, 35); }
    if (ev.type === 'calor_extremo') { tmax += 4 + 4 * k; tmin += 2; }
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    date: iso, tmin: r1(tmin), tmax: r1(tmax), rain_mm: r1(rain), rain_prob: Math.round(prob * 100),
    wind_kmh: r1(wind), humidity: Math.round(humidity), radiation_mj: r1(14 + rnd() * 10 - (rain > 5 ? 6 : 0)),
    kind: 'simulado',
  };
}

/** Chuva horária simulada (mm/h) a partir do total diário: concentrada à tarde. */
export function simulatedHourlyRain(day: SimDay, hour: number): number {
  if (day.rain_mm <= 0) return 0;
  if (hour < 13 || hour > 18) return 0;
  return day.rain_mm / 6;
}
