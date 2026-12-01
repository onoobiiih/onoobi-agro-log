// Fazenda em 2,5D (isométrica): talhões com formato próprio, estradas internas, vegetação, sede, silos com o nível
// de enchimento, máquinas trabalhando nas linhas, caminhões, pragas/doenças visíveis e o clima (chuva, tempestade,
// vento, neblina, seca, sol, dia e noite).
// Tudo representa o estado REGISTRADO NO SERVIDOR: a área trabalhada vem de area_done_ha e só é interpolada entre
// as atualizações (ha/h × escala de tempo). A animação nunca conclui nada sozinha.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fmt, label, store } from './lib';

// ---------------------------------------------------------------------------------------------- projeção
const C = 0.866, S = 0.5;
const pr = (x: number, y: number): [number, number] => [(x - y) * C, (x + y) * S];
const ISO = `matrix(${C} ${S} ${-C} ${S} 0 0)`;
const h32 = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const bboxOf = (poly: number[][]) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};
const centroid = (poly: number[][]) => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
const inPoly = (x: number, y: number, poly: number[][]) => {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
};

export type Quality = 'alta' | 'baixa' | 'parada';
export const sceneQuality = {
  get: (): Quality => (store.get('onoobi.cena') as Quality) || (matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'parada' : 'alta'),
  set: (q: Quality) => store.set('onoobi.cena', q),
};

// ---------------------------------------------------------------------------------------------- clima e hora
export interface SceneWeather { rain: number; storm: boolean; fog: number; wind: number; drought: boolean; clouds: number; label: string }
export function sceneWeather(w: any, avgMoisture: number | null, force?: string | null): SceneWeather {
  const base: SceneWeather = { rain: 0, storm: false, fog: 0, wind: 0, drought: false, clouds: 0.2, label: 'Sol' };
  if (force) {
    const f: Record<string, Partial<SceneWeather>> = { chuva: { rain: 0.6, clouds: 0.8, label: 'Chuva' }, tempestade: { rain: 1, storm: true, wind: 0.9, clouds: 1, label: 'Tempestade' },
      neblina: { fog: 0.85, clouds: 0.5, label: 'Neblina' }, vento: { wind: 0.8, clouds: 0.4, label: 'Vento forte' }, seca: { drought: true, clouds: 0, label: 'Seca' }, sol: { label: 'Sol' } };
    return { ...base, ...(f[force] ?? {}) };
  }
  const c = w?.current ?? {};
  const rainMm = Number(c.rain_mm ?? 0), wind = Number(c.wind_kmh ?? 0), hum = Number(c.humidity_pct ?? 60);
  const rain = rainMm > 0.15 ? Math.min(1, 0.25 + rainMm / 6) : 0;
  const storm = rainMm >= 4 && wind >= 30;
  const fog = hum >= 94 && wind < 9 && rain === 0 ? Math.min(0.85, (hum - 90) / 10) : 0;
  const drought = rain === 0 && avgMoisture != null && avgMoisture < 22;
  const out: SceneWeather = { rain, storm, fog, wind: Math.min(1, wind / 45), drought, clouds: Math.min(1, rain ? 0.7 + rain * 0.3 : Math.max(0, (hum - 55) / 45)), label: 'Sol' };
  out.label = storm ? 'Tempestade' : rain ? (rain > 0.6 ? 'Chuva forte' : 'Chuva') : fog ? 'Neblina' : drought ? 'Seca' : wind >= 25 ? 'Vento forte' : out.clouds > 0.6 ? 'Nublado' : 'Sol';
  return out;
}
export function localHour(iso: string | undefined | null): number {
  if (!iso) return 12;
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(iso));
  return Number(p.find((x) => x.type === 'hour')?.value ?? 12) + Number(p.find((x) => x.type === 'minute')?.value ?? 0) / 60;
}
function sky(hour: number, wx: SceneWeather): { top: string; bottom: string; night: number; sun: 'sol' | 'lua'; sunY: number } {
  const gray = wx.rain > 0 || wx.clouds > 0.75;
  if (hour < 5 || hour >= 19.5) return { top: '#071026', bottom: gray ? '#1c2433' : '#1c2b52', night: 0.5, sun: 'lua', sunY: 0.25 };
  if (hour < 7) return { top: gray ? '#5d6878' : '#6d8fc4', bottom: gray ? '#8a8f97' : '#f4b26b', night: 0.18 * (7 - hour) / 2, sun: 'sol', sunY: 0.85 - (hour - 5) * 0.2 };
  if (hour >= 17) return { top: gray ? '#59606b' : '#5d74b2', bottom: gray ? '#8b8a8c' : '#f08a4b', night: Math.max(0, (hour - 18) / 1.5) * 0.3, sun: 'sol', sunY: 0.45 + (hour - 17) * 0.2 };
  return { top: gray ? '#6f7c89' : '#6fa7e0', bottom: gray ? '#b5bcc4' : '#d6ebf8', night: 0, sun: 'sol', sunY: 0.2 + Math.abs(12.5 - hour) * 0.04 };
}

// ---------------------------------------------------------------------------------------------- texturas
const CROP_TONE: Record<string, [string, string]> = {
  soja: ['#4f9a35', '#d6ab3a'], milho_1: ['#3f8a2c', '#c9a85a'], milho_2: ['#3f8a2c', '#c9a85a'], sorgo: ['#4d8f34', '#a8642f'], trigo: ['#6aa84f', '#e0bd55'],
  cevada: ['#6aa84f', '#d9bc6a'], aveia: ['#71a956', '#d8c27a'], algodao: ['#3c7f33', '#f3f1ea'], arroz: ['#5fae43', '#d4b84f'], feijao: ['#4c9638', '#b8924a'],
  cafe: ['#2e6b27', '#b3322b'], cana: ['#3a8a32', '#6f9e3c'], girassol: ['#4a8d34', '#f0c419'], milheto: ['#5a9a3c', '#b49a55'], canola: ['#5aa040', '#e9d33a'],
  amendoim: ['#4f9636', '#a8834e'], braquiaria: ['#5f9e3e', '#9fae57'],
};
function Defs({ fields }: { fields: any[] }) {
  return (
    <defs>
      <pattern id="s-vegetacao" width="60" height="60" patternUnits="userSpaceOnUse"><rect width="60" height="60" fill="#6f9440" /><circle cx="12" cy="14" r="8" fill="#5e8235" /><circle cx="42" cy="38" r="10" fill="#81a74c" /><circle cx="30" cy="54" r="6" fill="#587a2f" /><circle cx="52" cy="10" r="5" fill="#86ab52" /></pattern>
      <pattern id="s-preparado" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#9b7653" /><circle cx="9" cy="9" r="3" fill="#86643f" /><circle cx="29" cy="25" r="3.5" fill="#ab875f" /><circle cx="20" cy="36" r="2" fill="#7c5c3a" /></pattern>
      <pattern id="s-arado" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#7a5634" /><rect width="30" height="11" fill="#5c3f24" /><rect y="11" width="30" height="3" fill="#8e6741" /></pattern>
      <pattern id="s-gradeado" width="26" height="26" patternUnits="userSpaceOnUse"><rect width="26" height="26" fill="#a8805a" /><path d="M0 6H26M0 19H26" stroke="#93704c" strokeWidth="3" /></pattern>
      <pattern id="s-corrigido" width="28" height="28" patternUnits="userSpaceOnUse"><rect width="28" height="28" fill="#b29878" /><circle cx="6" cy="7" r="3" fill="#f1ebdf" /><circle cx="20" cy="18" r="2.5" fill="#e6ddcf" /><circle cx="14" cy="25" r="1.8" fill="#f5f1e8" /></pattern>
      <pattern id="s-semeado" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#8d6a45" /><path d="M0 15H30" stroke="#5f4429" strokeWidth="4" strokeDasharray="4 5" /></pattern>
      <pattern id="s-germinando" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#8d6a45" /><path d="M0 15H30" stroke="#9bd06a" strokeWidth="6" strokeDasharray="5 4" /></pattern>
      <pattern id="s-palhada" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(-20)"><rect width="24" height="24" fill="#cdb27c" /><path d="M0 5H24M0 15H24" stroke="#b39561" strokeWidth="2.5" /><path d="M4 9l6 2M15 19l5 -2" stroke="#e0c995" strokeWidth="2" /></pattern>
      <pattern id="s-spray" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="rgba(80,150,220,.28)" /><circle cx="10" cy="10" r="2.5" fill="rgba(255,255,255,.55)" /></pattern>
      <pattern id="s-agua" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="rgba(40,110,200,.25)" /></pattern>
      <pattern id="s-grama" width="70" height="70" patternUnits="userSpaceOnUse"><rect width="70" height="70" fill="#8eaa5a" /><circle cx="14" cy="18" r="9" fill="#86a352" /><circle cx="50" cy="44" r="12" fill="#97b363" /><circle cx="34" cy="62" r="6" fill="#7f9a4c" /></pattern>
      <pattern id="s-seca" width="50" height="50" patternUnits="userSpaceOnUse"><rect width="50" height="50" fill="rgba(196,160,90,.35)" /><path d="M5 10l10 6l-4 9l12 5M30 5l6 12l10 3M25 40l8-6l9 7" stroke="rgba(110,80,40,.45)" strokeWidth="1.5" fill="none" /></pattern>
      <pattern id="s-daninha" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M8 20l3-9l3 9M6 20l5-5l5 5" stroke="#2f5d1e" strokeWidth="2.4" fill="none" /><path d="M24 30l2-7l3 7" stroke="#3a7024" strokeWidth="2.4" fill="none" /></pattern>
      <pattern id="s-doenca" width="30" height="30" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="6" fill="rgba(150,95,30,.75)" /><circle cx="22" cy="21" r="4.5" fill="rgba(200,160,40,.75)" /></pattern>
      <pattern id="s-praga" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="5" cy="6" r="2.2" fill="#2b2b2b" /><circle cx="15" cy="15" r="1.8" fill="#3b2f1f" /><path d="M14 4h4" stroke="#2b2b2b" strokeWidth="1.5" /></pattern>
      {fields.filter((f) => f.planting).map((f) => {
        const [g, ripe] = CROP_TONE[f.planting.crop_code] ?? ['#4a8f30', '#d9ad35'];
        const p = Math.max(0, Math.min(100, f.planting.progress_pct)) / 100;
        const ripeMix = p > 0.82 ? (p - 0.82) / 0.18 : 0;
        const row = 6 + p * 18;
        const fill = ripeMix > 0 ? ripe : g;
        const soil = p < 0.35 ? '#8d6a45' : '#5d7d33';
        return (
          <pattern key={f.id} id={`s-crop-${f.id}`} width="30" height="30" patternUnits="userSpaceOnUse">
            <rect width="30" height="30" fill={soil} />
            <rect y={15 - row / 2} width="30" height={row} fill={fill} opacity={0.75 + p * 0.25} />
            {f.planting.crop_code === 'algodao' && ripeMix > 0 && <><circle cx="7" cy="15" r="3" fill="#fff" /><circle cx="22" cy="13" r="2.6" fill="#fff" /></>}
            {f.planting.crop_code === 'cafe' && ripeMix > 0 && <><circle cx="9" cy="14" r="2.2" fill="#c0392b" /><circle cx="21" cy="17" r="2" fill="#a52a20" /></>}
            {f.planting.crop_code === 'girassol' && p > 0.6 && <><circle cx="8" cy="15" r="4" fill="#f2c315" /><circle cx="23" cy="15" r="4" fill="#f2c315" /></>}
          </pattern>
        );
      })}
      <radialGradient id="s-luz" cx="0" cy="0" r="1"><stop offset="0" stopColor="#fff6c4" stopOpacity=".85" /><stop offset="1" stopColor="#fff6c4" stopOpacity="0" /></radialGradient>
    </defs>
  );
}
const fieldFill = (f: any) => (f.planting && ['germinando', 'desenvolvimento', 'maduro', 'em_colheita'].includes(f.state) ? `url(#s-crop-${f.id})` : `url(#s-${f.state === 'em_colheita' ? 'palhada' : f.state})`);
const OP_AFTER: Record<string, string> = {
  semeadura: 'semeado', plantio_direto: 'semeado', colheita: 'palhada', aracao: 'arado', gradagem: 'gradeado', calagem: 'corrigido', gessagem: 'corrigido',
  subsolagem: 'preparado', descompactacao: 'preparado', preparo_solo: 'preparado', dessecacao: 'preparado', manejo_palhada: 'palhada', capina_mecanica: 'preparado',
};
const SPRAY = new Set(['herbicida', 'fungicida', 'inseticida', 'dessecacao', 'adubacao', 'adubacao_cobertura', 'calagem', 'gessagem']);

/** Progresso estimado entre as atualizações do servidor (ha/h × escala do tempo). */
function useLiveProgress(op: any, clock: any, animate: boolean) {
  const [now, setNow] = useState(Date.now());
  const base = useRef({ at: Date.now(), done: op?.area_done_ha ?? 0 });
  useEffect(() => { base.current = { at: Date.now(), done: op?.area_done_ha ?? 0 }; }, [op?.area_done_ha, op?.id]);
  useEffect(() => {
    if (!op || op.status !== 'em_andamento' || clock?.paused || !animate) return;
    let raf = 0, last = 0;
    const loop = (t: number) => { if (t - last > 33) { last = t; setNow(Date.now()); } raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [op?.id, op?.status, clock?.paused, animate]);
  if (!op) return 0;
  const scale = clock?.paused ? 0 : clock?.time_scale ?? 1;
  const extra = op.status === 'em_andamento' ? (op.rate_ha_h * Math.max(0, now - base.current.at) * scale) / 3_600_000 : 0;
  return Math.max(0, Math.min(1, (base.current.done + extra) / op.area_total_ha));
}

// ---------------------------------------------------------------------------------------------- caixas 2,5D
/** Caixa com altura: base em coordenadas do mundo (centro, direção, comprimento, largura) e altura na tela. */
function Box({ x, y, dx, dy, L, W, H, top, side, side2, z = 0, stroke = 'rgba(0,0,0,.35)' }:
  { x: number; y: number; dx: number; dy: number; L: number; W: number; H: number; top: string; side: string; side2?: string; z?: number; stroke?: string }) {
  const nx = -dy, ny = dx;
  const c = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => pr(x + dx * (L / 2) * a + nx * (W / 2) * b, y + dy * (L / 2) * a + ny * (W / 2) * b))
    .map(([px, py]) => [px, py - z] as [number, number]);
  const t = c.map(([px, py]) => [px, py - H] as [number, number]);
  const faces = [0, 1, 2, 3].map((i) => { const j = (i + 1) % 4; return { pts: [c[i], c[j], t[j], t[i]], depth: (c[i][1] + c[j][1]) / 2, i }; })
    .sort((a, b) => a.depth - b.depth);
  const P = (pts: [number, number][]) => pts.map((p) => p.join(',')).join(' ');
  return (
    <g>
      {faces.map((f) => <polygon key={f.i} points={P(f.pts)} fill={f.i % 2 ? side : side2 ?? side} stroke={stroke} strokeWidth={0.6} />)}
      <polygon points={P(t)} fill={top} stroke={stroke} strokeWidth={0.6} />
    </g>
  );
}

function Wheel({ x, y, r }: { x: number; y: number; r: number }) {
  const [px, py] = pr(x, y);
  return <ellipse cx={px} cy={py - r * 0.6} rx={r * 0.75} ry={r} fill="#1d1d1d" stroke="#000" strokeWidth={0.6} />;
}

interface MProps { x: number; y: number; dx: number; dy: number; u: number; cat: string; op: string; swath: number; night: boolean; q: Quality; dry: boolean; brand?: string }
/** Máquina na posição do mundo, andando na direção (dx, dy). */
function MachineSprite({ x, y, dx, dy, u, cat, op, swath, night, q, dry }: MProps) {
  const k = u / 22;
  const [sx, sy] = pr(x, y);
  const back = (d: number) => [x - dx * d, y - dy * d] as const;
  const fx = (d: number) => [x + dx * d, y + dy * d] as const;
  const parts: ReactNode[] = [];
  const parts2: ReactNode[] = [];
  const particles = q === 'alta';
  const impW = Math.max(26 * k, Math.min(70 * k, swath));
  if (cat === 'colheitadeira') {
    const [hx, hy] = fx(24 * k);
    parts.push(<Box key="hdr" x={hx} y={hy} dx={dx} dy={dy} L={7 * k} W={impW} H={7 * k} top="#e3b52b" side="#b98a14" />);
    parts.push(<Box key="body" x={x} y={y} dx={dx} dy={dy} L={36 * k} W={22 * k} H={20 * k} top="#4c9a3a" side="#2f7a25" side2="#3b8a2e" />);
    const [cx2, cy2] = fx(9 * k);
    parts.push(<Box key="cab" x={cx2} y={cy2} dx={dx} dy={dy} L={11 * k} W={13 * k} H={10 * k} z={20 * k} top="#cfe9f5" side="#9bc7dc" />);
    const [tx, ty] = back(12 * k);
    parts.push(<Box key="tank" x={tx} y={ty} dx={dx} dy={dy} L={12 * k} W={16 * k} H={7 * k} z={20 * k} top="#e9cf6a" side="#c5a43d" />);
    if (particles) parts2.push(<g key="chaff" className="scene-chaff">{[0, 1, 2, 3].map((i) => { const [bx, by] = pr(...back(26 * k + i * 6 * k)); return <circle key={i} cx={bx} cy={by - 6 * k} r={2.5 * k} fill="#e8d59a" opacity={0.7 - i * 0.15} style={{ animationDelay: `${i * 0.15}s` }} />; })}</g>);
  } else if (cat === 'pulverizador_autopropelido') {
    parts.push(<Box key="body" x={x} y={y} dx={dx} dy={dy} L={28 * k} W={14 * k} H={10 * k} z={8 * k} top="#2f6f9f" side="#1f4f74" />);
    parts.push(<Box key="tank" x={back(4 * k)[0]} y={back(4 * k)[1]} dx={dx} dy={dy} L={12 * k} W={12 * k} H={9 * k} z={18 * k} top="#e9eef2" side="#b9c3cb" />);
    parts.push(<Box key="boom" x={back(16 * k)[0]} y={back(16 * k)[1]} dx={dx} dy={dy} L={2 * k} W={impW * 1.4} H={2 * k} z={10 * k} top="#444" side="#222" />);
    for (const s of [-1, 1]) for (const d of [-9, 9]) { const nx = -dy, ny = dx; parts.push(<Wheel key={`w${s}${d}`} x={x + dx * d * k + nx * s * 8 * k} y={y + dy * d * k + ny * s * 8 * k} r={5 * k} />); }
  } else if (cat === 'drone') {
    const z = 26 * k;
    parts.push(<ellipse key="sh" cx={sx} cy={sy} rx={8 * k} ry={4 * k} fill="rgba(0,0,0,.25)" />);
    parts.push(<g key="dr" transform={`translate(${sx} ${sy - z})`} className="scene-hover"><rect x={-6 * k} y={-3 * k} width={12 * k} height={6 * k} rx={2 * k} fill="#2f6f9f" />
      {[-1, 1].map((a) => [-1, 1].map((b) => <ellipse key={`${a}${b}`} cx={a * 9 * k} cy={b * 4 * k} rx={5 * k} ry={1.6 * k} fill="rgba(220,230,240,.8)" className="scene-rotor" />))}</g>);
  } else {
    // trator + implemento atrás
    const [ix, iy] = back(24 * k);
    const implColor: Record<string, [string, string]> = {
      aracao: ['#8b8f93', '#5c6064'], subsolagem: ['#a33a2a', '#6e2318'], descompactacao: ['#a33a2a', '#6e2318'], gradagem: ['#c98d1a', '#8d6110'], preparo_solo: ['#c98d1a', '#8d6110'],
      manejo_palhada: ['#c98d1a', '#8d6110'], calagem: ['#e07b24', '#a5551a'], gessagem: ['#e07b24', '#a5551a'], adubacao: ['#2f6f9f', '#1f4f74'], adubacao_cobertura: ['#2f6f9f', '#1f4f74'],
      semeadura: ['#d9a21b', '#9a720d'], plantio_direto: ['#d9a21b', '#9a720d'], herbicida: ['#e9eef2', '#a9b3bb'], fungicida: ['#e9eef2', '#a9b3bb'], inseticida: ['#e9eef2', '#a9b3bb'],
      dessecacao: ['#e9eef2', '#a9b3bb'], capina_mecanica: ['#6aa84f', '#3f7a2c'],
    };
    const [it, isd] = implColor[op] ?? ['#8b8f93', '#5c6064'];
    const wide = ['semeadura', 'plantio_direto', 'gradagem', 'preparo_solo', 'manejo_palhada', 'capina_mecanica', 'aracao', 'subsolagem', 'descompactacao'].includes(op);
    const spray = ['herbicida', 'fungicida', 'inseticida', 'dessecacao'].includes(op);
    const spread = ['calagem', 'gessagem', 'adubacao', 'adubacao_cobertura'].includes(op);
    if (wide) parts.push(<Box key="impl" x={ix} y={iy} dx={dx} dy={dy} L={9 * k} W={impW} H={op === 'subsolagem' || op === 'descompactacao' ? 9 * k : 5 * k} top={it} side={isd} />);
    if (spray) {
      parts.push(<Box key="tank" x={ix} y={iy} dx={dx} dy={dy} L={12 * k} W={11 * k} H={10 * k} top={it} side={isd} />);
      parts.push(<Box key="boom" x={back(31 * k)[0]} y={back(31 * k)[1]} dx={dx} dy={dy} L={1.6 * k} W={impW * 1.3} H={1.6 * k} z={6 * k} top="#444" side="#222" />);
    }
    if (spread) parts.push(<Box key="hop" x={ix} y={iy} dx={dx} dy={dy} L={10 * k} W={11 * k} H={11 * k} top={it} side={isd} />);
    if (particles && (spray || spread)) {
      const col = spray ? 'rgba(190,225,255,.7)' : op === 'calagem' || op === 'gessagem' ? 'rgba(245,242,235,.9)' : 'rgba(230,240,255,.85)';
      const [bx, by] = pr(...back(34 * k));
      parts2.push(<g key="mist" className="scene-mist">{Array.from({ length: 7 }, (_, i) => <circle key={i} cx={bx + (i - 3) * impW * 0.18} cy={by - 2 * k} r={(spray ? 4.5 : 3) * k} fill={col} style={{ animationDelay: `${i * 0.11}s` }} />)}</g>);
    }
    if (particles && dry && wide) {
      const [bx, by] = pr(...back(34 * k));
      parts2.push(<g key="dust" className="scene-dust">{[0, 1, 2].map((i) => <circle key={i} cx={bx + (i - 1) * impW * 0.3} cy={by - 4 * k} r={7 * k} fill="rgba(180,150,105,.45)" style={{ animationDelay: `${i * 0.3}s` }} />)}</g>);
    }
    const nx = -dy, ny = dx;
    parts.push(<Wheel key="wr1" x={x - dx * 5 * k + nx * 8 * k} y={y - dy * 5 * k + ny * 8 * k} r={6 * k} />);
    parts.push(<Wheel key="wr2" x={x - dx * 5 * k - nx * 8 * k} y={y - dy * 5 * k - ny * 8 * k} r={6 * k} />);
    parts.push(<Box key="body" x={x} y={y} dx={dx} dy={dy} L={22 * k} W={11 * k} H={8 * k} z={3 * k} top="#c0392b" side="#8e2a1f" side2="#a83226" />);
    parts.push(<Box key="cab" x={back(4 * k)[0]} y={back(4 * k)[1]} dx={dx} dy={dy} L={9 * k} W={10 * k} H={10 * k} z={11 * k} top="#e74c3c" side="#bfe3f2" />);
    parts.push(<Wheel key="wf1" x={x + dx * 8 * k + nx * 7 * k} y={y + dy * 8 * k + ny * 7 * k} r={3.8 * k} />);
    parts.push(<Wheel key="wf2" x={x + dx * 8 * k - nx * 7 * k} y={y + dy * 8 * k - ny * 7 * k} r={3.8 * k} />);
  }
  const [lx, ly] = pr(...fx(30 * k));
  return (
    <g className="scene-machine">
      <ellipse cx={sx} cy={sy} rx={20 * k} ry={10 * k} fill="rgba(0,0,0,.22)" />
      {night && <ellipse cx={lx} cy={ly} rx={18 * k} ry={9 * k} fill="url(#s-luz)" />}
      {parts}
      {parts2}
    </g>
  );
}

/** Caminhão (cavalo + carreta) na posição do mundo. */
function Truck({ x, y, dx, dy, u, color = '#d9a21b', night }: { x: number; y: number; dx: number; dy: number; u: number; color?: string; night: boolean }) {
  const k = u / 22;
  const [sx, sy] = pr(x, y);
  const [lx, ly] = pr(x + dx * 26 * k, y + dy * 26 * k);
  return (
    <g>
      <ellipse cx={sx} cy={sy} rx={24 * k} ry={10 * k} fill="rgba(0,0,0,.22)" />
      {night && <ellipse cx={lx} cy={ly} rx={16 * k} ry={8 * k} fill="url(#s-luz)" />}
      <Box x={x - dx * 6 * k} y={y - dy * 6 * k} dx={dx} dy={dy} L={26 * k} W={10 * k} H={10 * k} z={3 * k} top={color} side="#8f6a12" />
      <Box x={x + dx * 12 * k} y={y + dy * 12 * k} dx={dx} dy={dy} L={8 * k} W={10 * k} H={12 * k} z={3 * k} top="#e9eef2" side="#2f6f9f" />
    </g>
  );
}

function Tree({ x, y, s, sway }: { x: number; y: number; s: number; sway: boolean }) {
  const [px, py] = pr(x, y);
  return (
    <g transform={`translate(${px} ${py})`}>
      <ellipse cx={0} cy={0} rx={s * 0.7} ry={s * 0.3} fill="rgba(0,0,0,.18)" />
      <rect x={-s * 0.08} y={-s * 0.9} width={s * 0.16} height={s * 0.9} fill="#6b4b2a" />
      <g className={sway ? 'scene-sway' : undefined} style={{ transformOrigin: `0px ${-s * 0.6}px` }}>
        <circle cx={0} cy={-s * 1.2} r={s * 0.55} fill="#3f7a2c" /><circle cx={-s * 0.25} cy={-s * 1.05} r={s * 0.38} fill="#4f8f34" /><circle cx={s * 0.22} cy={-s * 1.38} r={s * 0.3} fill="#5a9c3c" />
      </g>
    </g>
  );
}

/** Silo cilíndrico com o nível de enchimento e a cor da ocupação (verde/amarelo/laranja/vermelho). */
function Silo({ x, y, r, h, pct, name }: { x: number; y: number; r: number; h: number; pct: number; name: string }) {
  const [px, py] = pr(x, y);
  const col = pct >= 100 ? '#c0392b' : pct >= 90 ? '#e07b24' : pct >= 70 ? '#e5b825' : '#3c9a46';
  const lvl = Math.max(0, Math.min(1, pct / 100)) * h;
  return (
    <g transform={`translate(${px} ${py})`}>
      <title>{`${name}: ${fmt.pct(pct, 0)} ocupado`}</title>
      <ellipse cx={0} cy={0} rx={r * 1.15} ry={r * 0.55} fill="rgba(0,0,0,.2)" />
      <rect x={-r} y={-h} width={r * 2} height={h} fill="#cfd6db" stroke="#8a959c" strokeWidth={0.8} />
      <rect x={-r} y={-lvl} width={r * 2} height={lvl} fill={col} opacity={0.85} />
      {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={-r} x2={r} y1={-h * f} y2={-h * f} stroke="#9aa5ac" strokeWidth={0.6} />)}
      <ellipse cx={0} cy={0} rx={r} ry={r * 0.45} fill={lvl > 0 ? col : '#bfc7cc'} opacity={0.6} />
      <path d={`M${-r} ${-h} L0 ${-h - r * 0.9} L${r} ${-h} Z`} fill="#aab4ba" stroke="#8a959c" strokeWidth={0.8} />
      <ellipse cx={0} cy={-h} rx={r} ry={r * 0.45} fill="#dde3e7" stroke="#8a959c" strokeWidth={0.6} />
      <text x={0} y={-h * 0.45} textAnchor="middle" fontSize={r * 0.55} fontWeight={800} fill="#0d3b2e">{fmt.n(pct, 0)}%</text>
    </g>
  );
}

// ---------------------------------------------------------------------------------------------- talhão
function heatCells(f: any, kind: 'weeds' | 'pests' | 'diseases', n = 6) {
  const lvl = Number(f[kind] ?? 0) / 100;
  if (lvl < 0.15) return [];
  const bb = bboxOf(f.polygon);
  const r = rng(h32(`${f.id}:${kind}`));
  const cx0 = r(), cy0 = r(); // foco principal
  const out: { x: number; y: number; w: number; h: number; a: number }[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const d = Math.hypot(i / (n - 1) - cx0, j / (n - 1) - cy0);
    const a = Math.max(0, Math.min(1, lvl * 1.6 - d * 0.9 + (r() - 0.5) * 0.3));
    if (a > 0.12) out.push({ x: bb.minX + (i / n) * (bb.maxX - bb.minX), y: bb.minY + (j / n) * (bb.maxY - bb.minY), w: (bb.maxX - bb.minX) / n, h: (bb.maxY - bb.minY) / n, a });
  }
  return out;
}

interface FieldProps { f: any; selected: boolean; onSelect: (id: string) => void; clock: any; u: number; q: Quality; night: boolean; dry: boolean; showHeat: boolean }
function FieldGround({ f, selected, onSelect, clock, u, q, showHeat }: FieldProps) {
  const poly: number[][] = f.polygon;
  const d = `M${poly.map((p) => p.join(' ')).join(' L')} Z`;
  const op = f.operation;
  const progress = useLiveProgress(op, clock, q !== 'parada');
  const bb = bboxOf(poly);
  const clip = `sc-${f.id}`;
  let overlay: ReactNode = null;
  if (op && op.op_code !== 'irrigacao') {
    const width = bb.maxX - bb.minX, height = bb.maxY - bb.minY;
    const swath = Math.max(op.swath_m ?? 12, width / 30);
    const passes = Math.max(1, Math.ceil(width / swath));
    const p = Math.min(0.999999, progress) * passes;
    const pass = Math.floor(p), along = p - pass, w = width / passes, up = pass % 2 === 0;
    const after = OP_AFTER[op.op_code];
    const fill = after ? `url(#s-${after})` : SPRAY.has(op.op_code) ? 'url(#s-spray)' : null;
    if (fill) overlay = (
      <g clipPath={`url(#${clip})`}>
        <rect x={bb.minX} y={bb.minY} width={pass * w} height={height} fill={fill} />
        <rect x={bb.minX + pass * w} y={up ? bb.minY : bb.maxY - along * height} width={w} height={along * height} fill={fill} />
        {after && SPRAY.has(op.op_code) && <rect x={bb.minX} y={bb.minY} width={pass * w} height={height} fill="url(#s-spray)" />}
      </g>
    );
  }
  if (op?.op_code === 'irrigacao') {
    const [cx, cy] = centroid(poly);
    const R = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.48;
    const a = progress * Math.PI * 2;
    const large = progress > 0.5 ? 1 : 0;
    overlay = <g clipPath={`url(#${clip})`}><path d={`M${cx} ${cy} L${cx + R} ${cy} A${R} ${R} 0 ${large} 1 ${cx + R * Math.cos(a)} ${cy + R * Math.sin(a)} Z`} fill="url(#s-agua)" /></g>;
  }
  return (
    <g>
      <clipPath id={clip}><path d={d} /></clipPath>
      <path d={d} fill={fieldFill(f)} stroke={selected ? '#f2d27a' : 'rgba(255,255,255,.8)'} strokeWidth={selected ? u / 5 : u / 14}
        onClick={() => onSelect(f.id)} style={{ cursor: 'pointer' }} role="button" tabIndex={0} aria-label={`${f.name}: ${label(f.state)}`}
        onKeyDown={(e) => e.key === 'Enter' && onSelect(f.id)} />
      {overlay}
      {(showHeat || q === 'alta') && (['weeds', 'diseases', 'pests'] as const).map((k) => (
        <g key={k} clipPath={`url(#${clip})`} pointerEvents="none">
          {heatCells(f, k).map((c, i) => <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} fill={showHeat ? (k === 'weeds' ? '#2e7d32' : k === 'diseases' ? '#c0392b' : '#6a1b9a') : `url(#s-${k === 'weeds' ? 'daninha' : k === 'diseases' ? 'doenca' : 'praga'})`}
            opacity={showHeat ? c.a * 0.55 : c.a} />)}
        </g>
      ))}
    </g>
  );
}

/** Posição da máquina no talhão (mesma lógica das faixas trabalhadas). */
function machinePose(f: any, progress: number) {
  const op = f.operation;
  const bb = bboxOf(f.polygon);
  const width = bb.maxX - bb.minX, height = bb.maxY - bb.minY;
  const swath = Math.max(op.swath_m ?? 12, width / 30);
  const passes = Math.max(1, Math.ceil(width / swath));
  const p = Math.min(0.999999, progress) * passes;
  const pass = Math.floor(p), along = p - pass, w = width / passes, up = pass % 2 === 0;
  return { x: bb.minX + (pass + 0.5) * w, y: up ? bb.minY + along * height : bb.maxY - along * height, dx: 0, dy: up ? 1 : -1, swath: w };
}

function FieldActors({ f, clock, u, q, night, dry, sede }: FieldProps & { sede: [number, number] }) {
  const op = f.operation;
  const progress = useLiveProgress(op, clock, q !== 'parada');
  if (!op) return null;
  const k = u / 22;
  if (op.op_code === 'irrigacao') {
    const bb = bboxOf(f.polygon);
    const [cx, cy] = centroid(f.polygon);
    const R = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.48;
    const a = progress * Math.PI * 2;
    const [px, py] = pr(cx, cy), [ex, ey] = pr(cx + R * Math.cos(a), cy + R * Math.sin(a));
    const segs = 6;
    return (
      <g>
        <line x1={px} y1={py - 14 * k} x2={ex} y2={ey - 10 * k} stroke="#9aa5ac" strokeWidth={3 * k} />
        {Array.from({ length: segs }, (_, i) => { const t = (i + 1) / segs; const [tx, ty] = pr(cx + R * t * Math.cos(a), cy + R * t * Math.sin(a));
          return <g key={i}><line x1={tx} y1={ty} x2={tx} y2={ty - 12 * k} stroke="#7d878d" strokeWidth={1.6 * k} />
            {q === 'alta' && <circle cx={tx} cy={ty - 4 * k} r={5 * k} fill="rgba(150,200,255,.55)" className="scene-mist" style={{ animationDelay: `${i * 0.12}s` }} />}</g>; })}
        <rect x={px - 4 * k} y={py - 18 * k} width={8 * k} height={18 * k} fill="#5c6670" />
      </g>
    );
  }
  const m = machinePose(f, progress);
  const nodes: ReactNode[] = [<MachineSprite key="m" x={m.x} y={m.y} dx={m.dx} dy={m.dy} u={u} cat={op.machine_category ?? 'trator'} op={op.op_code} swath={m.swath * 0.9} night={night} q={q} dry={dry} />];
  if (op.op_code === 'colheita') {
    // trator com carreta graneleira ao lado da colheitadeira e caminhão recebendo na beira do talhão
    nodes.push(<g key="cart"><Box x={m.x + 34 * k} y={m.y - m.dy * 6 * k} dx={m.dx} dy={m.dy} L={16 * k} W={12 * k} H={8 * k} top="#e3b52b" side="#b98a14" />
      <Box x={m.x + 34 * k} y={m.y + m.dy * 14 * k} dx={m.dx} dy={m.dy} L={12 * k} W={9 * k} H={9 * k} top="#c0392b" side="#8e2a1f" /></g>);
    const bb = bboxOf(f.polygon);
    const ty = Math.min(bb.maxY + 30 * k, sede[1]);
    if (progress > 0.03) nodes.push(<Truck key="tr" x={bb.maxX - 20 * k} y={ty} dx={-1} dy={0} u={u} night={night} />);
  }
  return <g>{nodes}</g>;
}

// ---------------------------------------------------------------------------------------------- cena
export interface FarmSceneProps {
  property: any; fields: any[]; facilities?: any[]; machines?: any[]; loads?: any[]; weather?: any; clock: any;
  selectedId?: string | null; onSelect: (id: string) => void; quality: Quality; force?: string | null; hourOverride?: number | null; heat?: boolean;
}
export function FarmScene({ property, fields, facilities = [], machines = [], loads = [], weather, clock, selectedId, onSelect, quality: q, force, hourOverride, heat }: FarmSceneProps) {
  const W = Number(property.width_m), H = Number(property.height_m);
  const u = Math.max(W, H) / 32;
  const myFields = fields.filter((f) => f.property_id === property.id);
  const avgMoist = myFields.length ? myFields.reduce((s, f) => s + Number(f.soil_moisture_pct ?? 50), 0) / myFields.length : null;
  const wx = sceneWeather(weather, avgMoist, force);
  const hour = hourOverride ?? localHour(clock?.sim_now);
  const sk = sky(hour, wx);
  const night = sk.night >= 0.3;
  const sede: [number, number] = [W - Math.max(W * 0.06, 2.5 * u), H - Math.max(H * 0.08, 2.5 * u)];
  const minX = -H * C, maxX = W * C, maxY = (W + H) * S;
  const skyH = (W + H) * 0.16, pad = u * 1.2;
  const vb = { x: minX - pad, y: -skyH, w: maxX - minX + pad * 2, h: maxY + skyH + pad };
  // vegetação: árvores fora dos talhões (bordas, beira do rio, sede)
  const trees = useMemo(() => {
    const r = rng(h32(property.id));
    const n = q === 'alta' ? 70 : q === 'baixa' ? 30 : 30;
    const out: { x: number; y: number; s: number }[] = [];
    for (let i = 0; i < n * 4 && out.length < n; i++) {
      const edge = r();
      const x = edge < 0.5 ? r() * W : (r() < 0.5 ? r() * 0.05 : 0.95 + r() * 0.05) * W;
      const y = edge < 0.5 ? (r() < 0.5 ? r() * 0.05 : 0.95 + r() * 0.05) * H : r() * H;
      const riverY = H * 0.55 + Math.sin((x / W) * Math.PI) * H * 0.03;
      const nearRiver = Math.abs(y - riverY) < H * 0.04 && r() < 0.5;
      const xx = nearRiver ? x : x, yy = nearRiver ? riverY + (r() - 0.5) * H * 0.06 : y;
      if (myFields.some((f) => inPoly(xx, yy, f.polygon))) continue;
      if (Math.hypot(xx - sede[0], yy - sede[1]) < 3 * u) continue;
      out.push({ x: xx, y: yy, s: u * (0.7 + r() * 0.6) });
    }
    return out;
  }, [property.id, W, H, q, myFields.length]);
  const silos = facilities.filter((f) => ['silo', 'armazem'].includes(f.type));
  const parked = machines.filter((m) => m.status !== 'trabalhando').slice(0, 4);
  // caminhões da logística real: na sede (carregando/descarregando) ou saindo pela estrada
  const trucks = loads.slice(0, 4);
  const [tick, setTick] = useState(0);
  useEffect(() => { if (q === 'parada' || !trucks.length) return; const i = setInterval(() => setTick((t) => t + 1), 120); return () => clearInterval(i); }, [q, trucks.length]);
  const rainDrops = useMemo(() => {
    const r = rng(7);
    const n = q === 'alta' ? 90 : 35;
    return Array.from({ length: n }, () => ({ x: vb.x + r() * vb.w, y: vb.y + r() * vb.h, d: r() }));
  }, [q, vb.x, vb.w, vb.h, vb.y]);
  const moving = q !== 'parada';
  const roadsTo = myFields.map((f) => { const bb = bboxOf(f.polygon); return [Math.min(bb.maxX + u * 0.6, W), Math.min(bb.maxY + u * 0.6, H)] as [number, number]; });
  const ground = (
    <g transform={ISO}>
      <rect width={W} height={H} fill="url(#s-grama)" />
      {wx.drought && <rect width={W} height={H} fill="url(#s-seca)" />}
      <rect width={W} height={H} fill="none" stroke="#6b4b2a" strokeWidth={u / 8} strokeDasharray={`${u / 2} ${u / 3}`} />
      <path d={`M0 ${H * 0.55} C ${W * 0.3} ${H * 0.52}, ${W * 0.65} ${H * 0.6}, ${W} ${H * 0.56}`} stroke={wx.drought ? '#7fa3b8' : '#4f8fbf'} strokeWidth={wx.drought ? u * 0.25 : u * 0.45} fill="none" opacity=".85" />
      <path d={`M0 ${H} L${W} ${H}`} stroke="#8d8d8d" strokeWidth={u * 0.9} />
      <path d={`M${sede[0]} ${sede[1]} L${sede[0]} ${H}`} stroke="#c2a676" strokeWidth={u * 0.5} />
      {roadsTo.map(([rx, ry], i) => <path key={i} d={`M${sede[0]} ${sede[1]} L${rx} ${sede[1]} L${rx} ${ry}`} stroke="#c2a676" strokeWidth={u * 0.32} fill="none" strokeLinejoin="round" />)}
      {myFields.map((f) => <FieldGround key={f.id} f={f} selected={selectedId === f.id} onSelect={onSelect} clock={clock} u={u} q={q} night={night} dry={wx.drought} showHeat={!!heat} />)}
    </g>
  );
  // atores com profundidade (ordenados pela posição na tela)
  const actors: { y: number; node: ReactNode }[] = [];
  for (const t of trees) actors.push({ y: pr(t.x, t.y)[1], node: <Tree key={`t${t.x}-${t.y}`} x={t.x} y={t.y} s={t.s} sway={moving && wx.wind > 0.35} /> });
  const [hx, hy] = sede;
  actors.push({ y: pr(hx, hy)[1], node: <g key="sede"><Box x={hx} y={hy} dx={1} dy={0} L={2.2 * u} W={1.6 * u} H={0.9 * u} top="#b4553a" side="#f1e6cf" side2="#e3d4b5" />
    <Box x={hx - 2.2 * u} y={hy + 0.2 * u} dx={1} dy={0} L={2.4 * u} W={1.4 * u} H={1.1 * u} top="#8e9aa1" side="#c9cfd3" side2="#b6bec3" /></g> });
  silos.forEach((s, i) => {
    const x = hx - 1.2 * u - i * 1.3 * u, y = hy - 2.2 * u;
    actors.push({ y: pr(x, y)[1], node: <Silo key={s.id} x={x} y={y} r={0.55 * u} h={(s.type === 'silo' ? 2.2 : 1.4) * u} pct={s.capacity ? (s.used / s.capacity) * 100 : 0} name={s.name} /> });
  });
  parked.forEach((m, i) => {
    const x = hx - 4.4 * u - (i % 2) * 1.2 * u, y = hy + 0.6 * u + Math.floor(i / 2) * 1.1 * u;
    const cat = m.category === 'colheitadeira' ? 'colheitadeira' : m.category === 'pulverizador_autopropelido' ? 'pulverizador_autopropelido' : 'trator';
    actors.push({ y: pr(x, y)[1], node: <g key={m.id} opacity={0.95}><MachineSprite x={x} y={y} dx={1} dy={0} u={u * 0.8} cat={cat} op="" swath={u} night={false} q="parada" dry={false} /></g> });
  });
  trucks.forEach((l, i) => {
    let x: number, y: number, dx = 0, dy = 1;
    if (l.status === 'em_transito' || l.status === 'entregue') {
      // saindo/chegando pela estrada
      const t = ((tick * 0.012 + i * 0.37) % 1);
      const goingOut = l.saindo;
      x = hx; y = goingOut ? hy + t * (H - hy) : H - t * (H - hy); dy = goingOut ? 1 : -1;
      if ((goingOut && y > H - u) || (!goingOut && y < hy + u)) { x = hx + (goingOut ? 1 : -1) * t * W * 0.3; y = H; dx = goingOut ? 1 : -1; dy = 0; }
    } else { x = hx - 1.2 * u - i * 1.4 * u; y = hy - 0.7 * u; dx = 1; dy = 0; }
    actors.push({ y: pr(x, y)[1] + 1, node: <g key={l.id}><title>{`${l.code} · ${l.plate} · ${label(l.status)}${l.product ? ` · ${l.product}` : ''}`}</title><Truck x={x} y={y} dx={dx} dy={dy} u={u} night={night} /></g> });
  });
  for (const f of myFields) if (f.operation) {
    const [cx, cy] = centroid(f.polygon);
    actors.push({ y: pr(cx, cy)[1], node: <FieldActors key={`a${f.id}`} f={f} selected={false} onSelect={onSelect} clock={clock} u={u} q={q} night={night} dry={wx.drought} showHeat={false} sede={sede} /> });
  }
  actors.sort((a, b) => a.y - b.y);
  const labels = myFields.map((f) => {
    const [cx, cy] = centroid(f.polygon);
    const [lx, ly] = pr(cx, cy);
    const op = f.operation;
    return (
      <g key={`l${f.id}`} pointerEvents="none" transform={`translate(${lx} ${ly - u * 1.6})`}>
        <rect x={-u * 4.4} y={-u * 1.05} width={u * 8.8} height={u * (op ? 2.9 : 2.1)} rx={u / 3} fill="rgba(13,59,46,.86)" />
        <text x={0} y={-u * 0.1} textAnchor="middle" fontSize={u * 0.9} fill="#fff" fontWeight="700">{f.name} · {fmt.n(f.area_ha, 0)} ha</text>
        <text x={0} y={u * 0.75} textAnchor="middle" fontSize={u * 0.68} fill="#f2d27a">{f.planting ? `${f.planting.crop} ${fmt.pct(f.planting.progress_pct, 0)}` : label(f.state)}</text>
        {op && <text x={0} y={u * 1.55} textAnchor="middle" fontSize={u * 0.64} fill="#d9e8df">{op.op_name} {fmt.pct((op.area_done_ha / op.area_total_ha) * 100, 0)}</text>}
      </g>
    );
  });
  return (
    <div className={`farm-scene q-${q}`}>
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} role="img" aria-label={`Fazenda ${property.name}: ${wx.label}, ${Math.floor(hour)}h`}>
        <Defs fields={myFields} />
        <defs>
          <linearGradient id="s-ceu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={sk.top} /><stop offset="1" stopColor={sk.bottom} /></linearGradient>
          <filter id="s-blur"><feGaussianBlur stdDeviation={u * 0.8} /></filter>
        </defs>
        <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="url(#s-ceu)" />
        {sk.night >= 0.3 && q !== 'parada' && Array.from({ length: 30 }, (_, i) => { const r = rng(i + 99); return <circle key={i} cx={vb.x + r() * vb.w} cy={vb.y + r() * skyH * 0.9} r={u * 0.06} fill="#fff" opacity={0.4 + r() * 0.6} />; })}
        {wx.clouds < 0.85 && <circle cx={vb.x + vb.w * 0.82} cy={vb.y + skyH * sk.sunY} r={u * (sk.sun === 'sol' ? 1.4 : 1)} fill={sk.sun === 'sol' ? '#ffd65a' : '#e9eef7'} opacity={sk.sun === 'sol' ? 0.95 : 0.85} />}
        {Array.from({ length: Math.round(2 + wx.clouds * 5) }, (_, i) => {
          const r = rng(i * 13 + 5);
          const cy = vb.y + skyH * (0.15 + r() * 0.6), w = u * (4 + r() * 5);
          const col = wx.rain > 0 || wx.storm ? '#7d858f' : night ? '#3a4560' : '#ffffff';
          return <g key={i} className={moving ? 'scene-cloud' : undefined} style={{ animationDuration: `${40 + r() * 40 - wx.wind * 25}s`, animationDelay: `${-r() * 60}s` }}>
            <ellipse cx={vb.x + r() * vb.w} cy={cy} rx={w} ry={w * 0.32} fill={col} opacity={0.85} /><ellipse cx={vb.x + r() * vb.w} cy={cy - w * 0.15} rx={w * 0.6} ry={w * 0.3} fill={col} opacity={0.8} /></g>;
        })}
        {ground}
        {actors.map((a) => a.node)}
        {labels}
        {sk.night > 0 && <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="#0b1640" opacity={sk.night} pointerEvents="none" style={{ mixBlendMode: 'multiply' }} />}
        {night && actors.length > 0 && <g pointerEvents="none">{silos.map((s, i) => { const [px, py] = pr(hx - 1.2 * u - i * 1.3 * u, hy - 2.2 * u); return <circle key={s.id} cx={px} cy={py - 2.4 * u} r={u * 0.18} fill="#ffe27a" />; })}</g>}
        {wx.drought && <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="#d9a55a" opacity={0.12} pointerEvents="none" />}
        {wx.fog > 0 && <g pointerEvents="none" filter={q === 'alta' ? 'url(#s-blur)' : undefined} opacity={wx.fog}>
          {[0.35, 0.55, 0.75].map((f, i) => <ellipse key={i} className={moving ? 'scene-fog' : undefined} cx={vb.x + vb.w * (0.3 + i * 0.2)} cy={vb.y + vb.h * f} rx={vb.w * 0.55} ry={u * 2.2} fill="#eef2f4" opacity={0.75} style={{ animationDelay: `${-i * 7}s` }} />)}
          <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="#e8edf0" opacity={0.25} /></g>}
        {wx.rain > 0 && q !== 'parada' && <g pointerEvents="none" className="scene-rain" stroke={night ? 'rgba(200,215,240,.55)' : 'rgba(225,235,250,.75)'} strokeWidth={u * 0.05}>
          {rainDrops.slice(0, Math.round(rainDrops.length * wx.rain)).map((r, i) => <line key={i} x1={r.x} y1={r.y} x2={r.x - u * (0.25 + wx.wind * 0.5)} y2={r.y + u * 0.9} style={{ animationDelay: `${-r.d * 0.6}s` }} />)}</g>}
        {wx.rain > 0 && <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="#5a6a7a" opacity={0.12 + wx.rain * 0.12} pointerEvents="none" />}
        {wx.storm && q !== 'parada' && <rect x={vb.x} y={vb.y} width={vb.w} height={vb.h} fill="#ffffff" className="scene-flash" pointerEvents="none" />}
      </svg>
    </div>
  );
}
