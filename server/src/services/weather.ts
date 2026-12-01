// Clima: Open-Meteo (dados reais de modelo meteorológico, sem chave) ou simulação.
// Rótulos honestos:
//   previsao          → previsão do Open-Meteo
//   historico_modelo  → dias passados estimados por modelo (não são medições de estação)
//   simulado          → gerado pelo ONOOBI (tempo acelerado ou integração indisponível)
// Observações de estações (INMET) dependem de integração futura — ver docs/INTEGRACOES.md.
import { config } from '../config';
import { sql } from '../db';
import { simulateDay } from '../engine/weather-sim';

export interface DailyWeather {
  date: string; tmin: number; tmax: number; rain_mm: number; rain_prob: number | null; wind_max_kmh: number;
  radiation_mj: number | null; kind: 'previsao' | 'historico_modelo' | 'simulado';
}
export interface WeatherView {
  kind: 'real' | 'simulado';
  source: string;
  fetched_at: string;
  aviso?: string;
  current: { temperature_c: number; humidity_pct: number; rain_mm: number; wind_kmh: number; kind: string };
  daily: DailyWeather[];
  hourly_next24: { time: string; rain_mm: number; rain_prob: number | null; wind_kmh: number; temperature_c: number }[];
  alerts: { type: string; date: string; text: string; origem: string }[];
}

const memCache = new Map<string, { at: number; view: WeatherView }>();
const key = (lat: number, lon: number) => `${lat.toFixed(2)},${lon.toFixed(2)}`;

async function fetchOpenMeteo(lat: number, lon: number): Promise<WeatherView> {
  const params = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4),
    current: 'temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m',
    hourly: 'temperature_2m,precipitation,precipitation_probability,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,shortwave_radiation_sum',
    past_days: '7', forecast_days: '7', timezone: 'America/Sao_Paulo',
  });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${config.openMeteoUrl}?${params}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`Open-Meteo respondeu ${res.status}`);
    return mapOpenMeteo(await res.json());
  } finally {
    clearTimeout(t);
  }
}

export function mapOpenMeteo(raw: any): WeatherView {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const d = raw.daily;
  const daily: DailyWeather[] = d.time.map((date: string, i: number) => ({
    date, tmin: d.temperature_2m_min[i], tmax: d.temperature_2m_max[i], rain_mm: d.precipitation_sum[i] ?? 0,
    rain_prob: d.precipitation_probability_max?.[i] ?? null, wind_max_kmh: d.wind_speed_10m_max[i] ?? 0,
    radiation_mj: d.shortwave_radiation_sum?.[i] ?? null, kind: date < today ? 'historico_modelo' : 'previsao',
  }));
  const h = raw.hourly;
  const nowIso = new Date().toISOString().slice(0, 13);
  const start = Math.max(0, h.time.findIndex((t: string) => new Date(`${t}:00-03:00`).toISOString().slice(0, 13) >= nowIso));
  const hourly = h.time.slice(start, start + 24).map((time: string, i: number) => ({
    time, rain_mm: h.precipitation[start + i] ?? 0, rain_prob: h.precipitation_probability?.[start + i] ?? null,
    wind_kmh: h.wind_speed_10m[start + i] ?? 0, temperature_c: h.temperature_2m[start + i],
  }));
  const c = raw.current ?? {};
  const view: WeatherView = {
    kind: 'real', source: 'Open-Meteo (modelos meteorológicos)', fetched_at: new Date().toISOString(),
    current: { temperature_c: c.temperature_2m, humidity_pct: c.relative_humidity_2m, rain_mm: c.precipitation ?? 0, wind_kmh: c.wind_speed_10m, kind: 'atual (modelo)' },
    daily, hourly_next24: hourly, alerts: [],
  };
  view.alerts = deriveAlerts(view.daily.filter((x) => x.kind !== 'historico_modelo'));
  return view;
}

export function deriveAlerts(days: DailyWeather[]) {
  const alerts: WeatherView['alerts'] = [];
  const origem = 'Calculado pelo ONOOBI a partir da previsão — não é alerta oficial do INMET';
  for (const x of days) {
    if (x.rain_mm >= 40) alerts.push({ type: 'chuva_intensa', date: x.date, text: `Chuva intensa prevista (${x.rain_mm.toFixed(0)} mm): operações de campo podem parar`, origem });
    if (x.wind_max_kmh >= 40) alerts.push({ type: 'vento_forte', date: x.date, text: `Ventos de até ${x.wind_max_kmh.toFixed(0)} km/h: pulverizações bloqueadas`, origem });
    if (x.tmin <= 3) alerts.push({ type: 'geada', date: x.date, text: `Risco de geada (mínima ${x.tmin.toFixed(1)} °C)`, origem });
    if (x.tmax >= 38) alerts.push({ type: 'calor', date: x.date, text: `Calor extremo (máxima ${x.tmax.toFixed(1)} °C)`, origem });
  }
  return alerts;
}

async function activeEvents(lat: number, lon: number, date: Date) {
  const rows = await sql`
    SELECT e.type, e.intensity::float8 AS intensity FROM weather_events e LEFT JOIN cities c ON c.id = e.city_id
     WHERE ${date.toISOString()}::timestamptz BETWEEN e.starts_sim AND e.ends_sim
       AND (e.city_id IS NULL AND e.uf IS NULL
            OR (c.id IS NOT NULL AND abs(c.lat - ${lat}) < 0.6 AND abs(c.lon - ${lon}) < 0.6)
            OR e.uf = (SELECT uf FROM cities ORDER BY (lat - ${lat})^2 + (lon - ${lon})^2 LIMIT 1))`;
  return rows as { type: string; intensity: number }[];
}

export async function simulatedView(lat: number, lon: number, simNow: Date, aviso?: string): Promise<WeatherView> {
  const daily: DailyWeather[] = [];
  for (let i = -7; i < 7; i++) {
    const date = new Date(simNow.getTime() + i * 86_400_000);
    const s = simulateDay(lat, lon, date, await activeEvents(lat, lon, date));
    daily.push({ date: s.date, tmin: s.tmin, tmax: s.tmax, rain_mm: s.rain_mm, rain_prob: s.rain_prob, wind_max_kmh: s.wind_kmh,
                 radiation_mj: s.radiation_mj, kind: 'simulado' });
  }
  const today = daily[7];
  const hour = Number(simNow.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }));
  const rainingNow = today.rain_mm > 0 && hour >= 13 && hour <= 18;
  return {
    kind: 'simulado', source: 'Simulador climático ONOOBI', fetched_at: new Date().toISOString(), aviso,
    current: { temperature_c: Math.round((today.tmin + (today.tmax - today.tmin) * Math.sin(Math.PI * Math.max(0, Math.min(1, (hour - 6) / 14)))) * 10) / 10,
               humidity_pct: today.rain_mm > 0 ? 85 : 55, rain_mm: rainingNow ? Math.round(today.rain_mm / 6 * 10) / 10 : 0, wind_kmh: today.wind_max_kmh * 0.6, kind: 'simulado' },
    daily,
    hourly_next24: Array.from({ length: 24 }, (_, i) => {
      const t = new Date(simNow.getTime() + i * 3_600_000);
      const hh = (hour + i) % 24;
      const day = i + hour >= 24 ? daily[8] : today;
      return { time: t.toISOString().slice(0, 13) + ':00', rain_mm: day.rain_mm > 0 && hh >= 13 && hh <= 18 ? day.rain_mm / 6 : 0,
               rain_prob: day.rain_prob, wind_kmh: day.wind_max_kmh * 0.6, temperature_c: day.tmin + (day.tmax - day.tmin) * 0.5 };
    }),
    alerts: deriveAlerts(daily.slice(7)),
  };
}

/** Usa clima real só quando o tempo da simulação acompanha o tempo real (escala 1 e mesma data). */
export async function isRealMode(): Promise<boolean> {
  if (config.weatherProvider === 'off') return false;
  const [c] = await sql`SELECT time_scale::float8, sim_now FROM sim_clock WHERE id = 1`;
  const [s] = await sql`SELECT value FROM settings WHERE key = 'simulacao'`;
  if (s?.value?.usar_clima_real_quando_escala_1 === false) return false;
  return c.time_scale === 1 && Math.abs(new Date(c.sim_now).getTime() - Date.now()) < 36 * 3_600_000;
}

export async function getWeather(lat: number, lon: number, forceReal = false): Promise<WeatherView> {
  const [c] = await sql`SELECT sim_now FROM sim_clock WHERE id = 1`;
  const simNow = new Date(c.sim_now);
  if (forceReal && config.weatherProvider === 'off') return simulatedView(lat, lon, simNow, 'Integração meteorológica desativada (WEATHER_PROVIDER=off).');
  if (!forceReal && !(await isRealMode())) return simulatedView(lat, lon, simNow, 'Tempo da simulação acelerado ou fora da data real: clima simulado.');
  const k = key(lat, lon);
  const cached = memCache.get(k);
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.view;
  const [db] = await sql`SELECT data, fetched_at FROM weather_snapshots WHERE lat = ${Number(lat.toFixed(2))} AND lon = ${Number(lon.toFixed(2))}
                          AND kind = 'observado_previsao' AND fetched_at > now() - interval '30 minutes' ORDER BY fetched_at DESC LIMIT 1`;
  if (db) { memCache.set(k, { at: new Date(db.fetched_at).getTime(), view: db.data }); return db.data; }
  try {
    const view = await fetchOpenMeteo(lat, lon);
    memCache.set(k, { at: Date.now(), view });
    await sql`INSERT INTO weather_snapshots (lat, lon, source, kind, data) VALUES (${Number(lat.toFixed(2))}, ${Number(lon.toFixed(2))}, 'open-meteo', 'observado_previsao', ${view}::jsonb)`;
    return view;
  } catch (e) {
    const stale = memCache.get(k);
    if (stale) return { ...stale.view, aviso: `Integração indisponível agora; exibindo último dado válido de ${new Date(stale.at).toLocaleString('pt-BR')}` };
    return simulatedView(lat, lon, simNow, `Integração meteorológica indisponível (${(e as Error).message}); exibindo clima simulado.`);
  }
}

/** Clima de um dia para o modelo de crescimento (real quando disponível no cache, senão simulado). */
export async function dayWeatherFor(lat: number, lon: number, date: Date, realMode: boolean) {
  if (realMode) {
    const cached = memCache.get(key(lat, lon));
    const iso = date.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const d = cached?.view.daily.find((x) => x.date === iso);
    if (d) return { tmin: d.tmin, tmax: d.tmax, rain_mm: d.rain_mm, wind_kmh: d.wind_max_kmh, kind: d.kind as string };
  }
  const s = simulateDay(lat, lon, date, await activeEvents(lat, lon, date));
  return { tmin: s.tmin, tmax: s.tmax, rain_mm: s.rain_mm, wind_kmh: s.wind_kmh, kind: 'simulado' };
}

/** Condição "agora" para liberar ou pausar operações de campo (chuva mm/h e vento). */
export async function fieldConditionsNow(lat: number, lon: number, simNow: Date, realMode: boolean) {
  if (realMode) {
    const cached = memCache.get(key(lat, lon));
    if (cached) return { rain_mm_h: cached.view.current.rain_mm, wind_kmh: cached.view.current.wind_kmh, kind: 'real' };
  }
  const view = await simulatedView(lat, lon, simNow);
  return { rain_mm_h: view.current.rain_mm, wind_kmh: view.current.wind_kmh, kind: 'simulado' };
}
