// Modelo agronômico simplificado: graus-dia, balanço hídrico, estádios e produtividade.
// É uma SIMULAÇÃO para jogo, não um modelo agronômico validado.

export interface CropParams {
  code: string;
  t_base_c: number;
  t_opt_c: number;
  t_max_c: number;
  gdd_maturity: number;
  water_need_mm: number;
  drought_tolerance: number;   // 0..1
  yield_ref_t_ha: number;
  cycle_days: number;
  season: string;
  planting_windows: { uf: string; inicio: string; fim: string }[];
}

export interface DayWeather {
  tmin: number; tmax: number; rain_mm: number; wind_kmh: number; radiation_mj?: number | null;
  kind: 'observado' | 'previsao' | 'simulado';
}

/** Graus-dia com corte superior: acima da ótima o acúmulo cai até zero na máxima. */
export function dailyGdd(tmin: number, tmax: number, tBase: number, tOpt: number, tMax: number): number {
  const t = (tmin + tmax) / 2;
  if (t <= tBase) return 0;
  if (t <= tOpt) return t - tBase;
  if (t >= tMax) return 0;
  return (tOpt - tBase) * (tMax - t) / (tMax - tOpt);
}

/** Radiação extraterrestre Ra (MJ m⁻² dia⁻¹), FAO-56. */
export function extraterrestrialRadiation(latDeg: number, dayOfYear: number): number {
  const phi = (latDeg * Math.PI) / 180;
  const dr = 1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365);
  const delta = 0.409 * Math.sin((2 * Math.PI * dayOfYear) / 365 - 1.39);
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(delta))));
  return ((24 * 60) / Math.PI) * 0.082 * dr * (ws * Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.sin(ws));
}

/** Evapotranspiração de referência (Hargreaves), mm/dia. */
export function et0Hargreaves(tmin: number, tmax: number, latDeg: number, dayOfYear: number): number {
  const ra = extraterrestrialRadiation(latDeg, dayOfYear) * 0.408; // mm/dia equivalentes
  const tmean = (tmin + tmax) / 2;
  return Math.max(0, 0.0023 * ra * (tmean + 17.8) * Math.sqrt(Math.max(0, tmax - tmin)));
}

/** Coeficiente de cultura pelo progresso do ciclo (0..1). */
export function cropKc(progress: number): number {
  if (progress < 0.15) return 0.4;
  if (progress < 0.4) return 0.4 + ((progress - 0.15) / 0.25) * 0.7;
  if (progress < 0.8) return 1.1;
  return 1.1 - ((progress - 0.8) / 0.2) * 0.45;
}

const AVAILABLE_WATER_MM: Record<string, number> = { argiloso: 150, medio: 110, arenoso: 70 };

/** Balanço hídrico em balde: devolve nova umidade (% da água disponível no perfil). */
export function soilWaterStep(moisturePct: number, rainMm: number, etcMm: number, soilType: string, irrigationMm = 0): number {
  const cap = AVAILABLE_WATER_MM[soilType] ?? 110;
  const effectiveRain = rainMm > 5 ? rainMm * 0.85 : rainMm * 0.5; // escoamento/interceptação
  const water = (moisturePct / 100) * cap + effectiveRain + irrigationMm - etcMm;
  return Math.max(0, Math.min(100, (water / cap) * 100));
}

/** Estresse hídrico diário 0..1 (0 = sem estresse). Começa abaixo de 50% da água disponível. */
export function waterStress(moisturePct: number, droughtTolerance: number): number {
  if (moisturePct >= 50) return 0;
  const raw = (50 - moisturePct) / 50;
  return Math.max(0, Math.min(1, raw * (1 - droughtTolerance * 0.6)));
}

export function stageFor(progressPct: number, perennial = false): { stage: string; fieldState: string } {
  if (progressPct >= 100) return { stage: 'maturação', fieldState: 'maduro' };
  if (!perennial && progressPct < 4) return { stage: 'semeado', fieldState: 'semeado' };
  if (!perennial && progressPct < 12) return { stage: 'emergência', fieldState: 'germinando' };
  if (progressPct < 45) return { stage: 'vegetativo', fieldState: 'desenvolvimento' };
  if (progressPct < 75) return { stage: 'florescimento', fieldState: 'desenvolvimento' };
  return { stage: 'enchimento de grãos', fieldState: 'desenvolvimento' };
}

export interface YieldFactors {
  fertility: number;          // 0..100
  ph: number;
  compaction: number;         // 0..100
  weeds: number; pests: number; diseases: number; // 0..100
  avgWaterStress: number;     // 0..1
  nutrientFactor: number;     // 0.5..1.1
  seedFactor: number;         // 0.95..1.05
  inWindow: boolean;
  droughtTolerance: number;
}

/** Produtividade esperada (t/ha) a partir da referência regional e dos fatores de manejo. */
export function expectedYield(refTHa: number, f: YieldFactors): { tHa: number; fatores: Record<string, number> } {
  const fatores = {
    fertilidade: 0.6 + 0.4 * Math.min(1, f.fertility / 75),
    ph: f.ph < 5.0 ? 0.8 : f.ph < 5.5 ? 0.92 : f.ph <= 6.5 ? 1 : 0.95,
    compactacao: 1 - Math.max(0, f.compaction - 40) / 200,
    plantas_daninhas: 1 - (f.weeds / 100) * 0.35,
    pragas: 1 - (f.pests / 100) * 0.3,
    doencas: 1 - (f.diseases / 100) * 0.35,
    agua: 1 - Math.min(1, f.avgWaterStress) * 0.7,
    nutrientes: Math.max(0.5, Math.min(1.1, f.nutrientFactor)),
    semente: f.seedFactor,
    janela_plantio: f.inWindow ? 1 : 0.8,
  };
  const product = Object.values(fatores).reduce((a, b) => a * b, 1);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { tHa: Math.round(refTHa * product * 100) / 100, fatores: Object.fromEntries(Object.entries(fatores).map(([k, v]) => [k, r(v)])) };
}

function mmdd(d: Date): string {
  const tz = new Date(d.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return `${String(tz.getMonth() + 1).padStart(2, '0')}-${String(tz.getDate()).padStart(2, '0')}`;
}

/** A data está dentro da janela de plantio para a UF? Janelas podem virar o ano (ex.: 11-01 a 01-31). */
export function inPlantingWindow(windows: CropParams['planting_windows'], uf: string, date: Date): { ok: boolean; janela?: string } {
  const w = windows.filter((x) => x.uf === uf);
  if (!w.length) return { ok: false };
  const d = mmdd(date);
  for (const x of w) {
    const inside = x.inicio <= x.fim ? d >= x.inicio && d <= x.fim : d >= x.inicio || d <= x.fim;
    if (inside) return { ok: true, janela: `${x.inicio} a ${x.fim}` };
  }
  return { ok: false, janela: w.map((x) => `${x.inicio} a ${x.fim}`).join(', ') };
}

export function dayOfYear(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.floor((d.getTime() - start) / 86_400_000);
}
