// Mapa agrícola animado (vista superior dos talhões) e mapa de rota do ETS2.
// As animações refletem o progresso REAL das operações no servidor: a área trabalhada
// cresce conforme area_done_ha e o rendimento (ha/h) × escala de tempo da simulação.
import { useEffect, useMemo, useRef, useState } from 'react';
import { fmt, label } from './lib';

export const STATE_COLORS: Record<string, string> = {
  vegetacao: '#6b8f3a', preparado: '#9b7653', arado: '#7a5634', gradeado: '#a8805a', corrigido: '#b8a184', semeado: '#8d6a45',
  germinando: '#86a85a', desenvolvimento: '#3f8a2c', maduro: '#d4a72c', em_colheita: '#d4a72c', palhada: '#cdb27c',
};
const OP_AFTER: Record<string, string> = {
  semeadura: 'semeado', plantio_direto: 'semeado', colheita: 'palhada', aracao: 'arado', gradagem: 'gradeado', calagem: 'corrigido', gessagem: 'corrigido',
  subsolagem: 'preparado', descompactacao: 'preparado', preparo_solo: 'preparado', dessecacao: 'preparado', manejo_palhada: 'palhada',
};
const SPRAY = new Set(['herbicida', 'fungicida', 'inseticida', 'irrigacao', 'adubacao', 'adubacao_cobertura']);

function Patterns() {
  return (
    <defs>
      <pattern id="p-vegetacao" width="40" height="40" patternUnits="userSpaceOnUse"><rect width="40" height="40" fill="#6b8f3a" /><circle cx="8" cy="9" r="5" fill="#5a7d2f" /><circle cx="28" cy="25" r="6" fill="#7da447" /><circle cx="20" cy="36" r="4" fill="#557a2b" /></pattern>
      <pattern id="p-preparado" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#9b7653" /><circle cx="7" cy="7" r="2" fill="#8a6747" /><circle cx="22" cy="19" r="2" fill="#a8845f" /></pattern>
      <pattern id="p-arado" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="24" height="24" fill="#7a5634" /><rect width="24" height="8" fill="#5f4126" /></pattern>
      <pattern id="p-gradeado" width="20" height="20" patternUnits="userSpaceOnUse"><rect width="20" height="20" fill="#a8805a" /><path d="M0 0L20 20M20 0L0 20" stroke="#94704d" strokeWidth="2" /></pattern>
      <pattern id="p-corrigido" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="22" height="22" fill="#b09676" /><circle cx="5" cy="6" r="2.5" fill="#efe9dd" /><circle cx="16" cy="15" r="2" fill="#e5ddcf" /></pattern>
      <pattern id="p-semeado" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#8d6a45" /><path d="M0 12H24" stroke="#6c4f31" strokeWidth="3" strokeDasharray="3 4" /></pattern>
      <pattern id="p-germinando" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#8d6a45" /><path d="M0 12H24" stroke="#93c162" strokeWidth="5" strokeDasharray="4 3" /></pattern>
      <pattern id="p-desenvolvimento" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#4a8f30" /><path d="M0 12H24" stroke="#2f6e20" strokeWidth="9" /></pattern>
      <pattern id="p-maduro" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#d9ad35" /><path d="M0 12H24" stroke="#b88d1e" strokeWidth="8" /></pattern>
      <pattern id="p-em_colheita" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="24" height="24" fill="#d9ad35" /><path d="M0 12H24" stroke="#b88d1e" strokeWidth="8" /></pattern>
      <pattern id="p-palhada" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(-20)"><rect width="18" height="18" fill="#cdb27c" /><path d="M0 4H18M0 12H18" stroke="#b39561" strokeWidth="2" /></pattern>
      <pattern id="p-spray" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="rgba(80,150,220,.28)" /><circle cx="8" cy="8" r="2" fill="rgba(255,255,255,.5)" /></pattern>
    </defs>
  );
}

const bboxOf = (poly: number[][]) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
};
const centroid = (poly: number[][]) => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];

/** Progresso estimado entre atualizações do servidor (ha/h × escala de tempo). */
function useLiveProgress(op: any, clock: { time_scale: number; paused: boolean } | null) {
  const [now, setNow] = useState(Date.now());
  const base = useRef({ at: Date.now(), done: op?.area_done_ha ?? 0 });
  useEffect(() => { base.current = { at: Date.now(), done: op?.area_done_ha ?? 0 }; }, [op?.area_done_ha, op?.id]);
  useEffect(() => {
    if (!op || op.status !== 'em_andamento' || clock?.paused) return;
    let raf = 0;
    const loop = () => { setNow(Date.now()); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [op?.id, op?.status, clock?.paused]);
  if (!op) return 0;
  const scale = clock?.paused ? 0 : clock?.time_scale ?? 1;
  const elapsed = Math.max(0, now - base.current.at);
  const extra = op.status === 'em_andamento' ? (op.rate_ha_h * elapsed * scale) / 3_600_000 : 0;
  return Math.max(0, Math.min(1, (base.current.done + extra) / op.area_total_ha));
}

function Machine({ x, y, heading, size, category }: { x: number; y: number; heading: number; size: number; category?: string }) {
  const harvester = category === 'colheitadeira';
  const color = harvester ? '#2e7d32' : category?.includes('pulverizador') || category === 'drone' ? '#2f6f9f' : '#c0392b';
  return (
    <g transform={`translate(${x} ${y}) rotate(${heading}) scale(${size / 40})`}>
      <ellipse cx="0" cy="0" rx="34" ry="34" fill="rgba(0,0,0,.12)" />
      {harvester && <rect x="-26" y="-12" width="10" height="24" fill="#d9a21b" stroke="#6b4e00" strokeWidth="2" />}
      <rect x="-16" y="-12" width="30" height="24" rx="4" fill={color} stroke="#fff" strokeWidth="2.5" />
      <rect x="2" y="-8" width="10" height="16" rx="2" fill="#d8eef7" />
      <rect x="-12" y="-17" width="10" height="6" rx="2" fill="#222" /><rect x="-12" y="11" width="10" height="6" rx="2" fill="#222" />
      <rect x="6" y="-15" width="7" height="4" rx="1.5" fill="#222" /><rect x="6" y="11" width="7" height="4" rx="1.5" fill="#222" />
    </g>
  );
}

function FieldShape({ f, selected, onSelect, clock, size }: { f: any; selected: boolean; onSelect: (id: string) => void; clock: any; size: number }) {
  const poly: number[][] = f.polygon;
  const d = `M${poly.map((p) => p.join(' ')).join(' L')} Z`;
  const op = f.operation;
  const progress = useLiveProgress(op, clock);
  const bb = bboxOf(poly);
  const [cx, cy] = centroid(poly);
  const clipId = `clip-${f.id}`;
  let overlay = null;
  let machine = null;
  if (op) {
    const width = bb.maxX - bb.minX, height = bb.maxY - bb.minY;
    const swath = Math.max(op.swath_m ?? 12, width / 36); // faixas ampliadas para ficarem visíveis
    const passes = Math.max(1, Math.ceil(width / swath));
    const p = Math.min(0.999999, progress) * passes;
    const pass = Math.max(0, Math.floor(p));
    const along = Math.max(0, p - pass);
    const w = width / passes;
    const after = OP_AFTER[op.op_code];
    const fill = after ? `url(#p-${after})` : SPRAY.has(op.op_code) ? 'url(#p-spray)' : null;
    const up = pass % 2 === 0;
    if (fill) {
      overlay = (
        <g clipPath={`url(#${clipId})`}>
          <rect x={bb.minX} y={bb.minY} width={pass * w} height={height} fill={fill} />
          <rect x={bb.minX + pass * w} y={up ? bb.minY : bb.maxY - along * height} width={w} height={along * height} fill={fill} />
        </g>
      );
    }
    const mx = bb.minX + (pass + 0.5) * w;
    const my = up ? bb.minY + along * height : bb.maxY - along * height;
    if (op.status === 'em_andamento' || progress > 0) machine = <Machine x={mx} y={my} heading={up ? 90 : 270} size={size} category={op.machine_category} />;
  }
  return (
    <g>
      <clipPath id={clipId}><path d={d} /></clipPath>
      <path d={d} className={`field-shape ${selected ? 'selected' : ''}`} fill={`url(#p-${f.state})`} stroke="rgba(255,255,255,.85)" strokeWidth={size / 12}
            onClick={() => onSelect(f.id)} role="button" aria-label={`${f.name}: ${label(f.state)}`} tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onSelect(f.id)} />
      {overlay}
      {machine}
      <g pointerEvents="none">
        <rect x={cx - size * 3.4} y={cy - size * 1.05} width={size * 6.8} height={size * (f.planting ? 2.45 : 1.75)} rx={size / 4} fill="rgba(13,59,46,.82)" />
        <text x={cx} y={cy - size * 0.2} textAnchor="middle" fontSize={size * 0.78} fill="#fff" fontWeight="700">{f.name}</text>
        <text x={cx} y={cy + size * 0.5} textAnchor="middle" fontSize={size * 0.52} fill="#f2d27a">
          {fmt.n(f.area_ha, 0)} ha · {op ? `${op.op_name} ${fmt.pct(progress * 100, 0)}` : label(f.state)}
        </text>
        {f.planting && <text x={cx} y={cy + size * 1.15} textAnchor="middle" fontSize={size * 0.48} fill="#d9e8df">{f.planting.crop} · {fmt.pct(f.planting.progress_pct, 0)} do ciclo</text>}
      </g>
    </g>
  );
}

export function FarmMap({ property, fields, selectedId, onSelect, clock }:
  { property: any; fields: any[]; selectedId?: string | null; onSelect: (id: string) => void; clock: any }) {
  const W = property.width_m, H = property.height_m;
  const size = Math.max(W, H) / 32;
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="farm-map" role="img" aria-label={`Mapa da propriedade ${property.name}`}>
        <Patterns />
        <rect width={W} height={H} fill="#c9bf94" />
        <path d={`M0 ${H * 0.55} C ${W * 0.3} ${H * 0.5}, ${W * 0.6} ${H * 0.62}, ${W} ${H * 0.57}`} stroke="#b7a982" strokeWidth={size * 0.9} fill="none" />
        <path d={`M ${W * 0.6} 0 C ${W * 0.58} ${H * 0.4}, ${W * 0.62} ${H * 0.7}, ${W * 0.6} ${H}`} stroke="#5b8fb0" strokeWidth={size * 0.4} fill="none" opacity=".7" />
        {fields.filter((f) => f.property_id === property.id).map((f) => <FieldShape key={f.id} f={f} selected={selectedId === f.id} onSelect={onSelect} clock={clock} size={size} />)}
        <g aria-hidden="true">
          <rect x={W - size * 4.2} y={size * 0.6} width={size * 3.6} height={size * 1.4} rx={size / 4} fill="#fff" opacity=".88" />
          <text x={W - size * 2.4} y={size * 1.55} textAnchor="middle" fontSize={size * 0.62} fill="#0d3b2e" fontWeight="700">Sede</text>
        </g>
        <g transform={`translate(${size} ${H - size})`}>
          <rect width={size * 3.2} height={size * 0.25} fill="#0d3b2e" /><rect width={size * 1.6} height={size * 0.25} fill="#fff" />
          <text y={-size * 0.3} fontSize={size * 0.5} fill="#0d3b2e">{fmt.n(size * 3.2, 0)} m</text>
        </g>
      </svg>
      <div className="legend" style={{ marginTop: 6 }}>
        {Object.entries(STATE_COLORS).filter(([k]) => k !== 'em_colheita').map(([k, c]) => <span key={k}><i style={{ background: c }} />{label(k)}</span>)}
        <span><i style={{ background: 'rgba(80,150,220,.5)' }} />Aplicação/irrigação</span>
      </div>
    </div>
  );
}

/** Trajeto da viagem em coordenadas do mundo do ETS2 (não geográficas). */
export function GameRouteMap({ samples, current }: { samples: { game_x: number; game_z: number }[]; current?: { x?: number; z?: number } | null }) {
  const pts = samples.filter((s) => s.game_x != null).map((s) => [s.game_x, s.game_z]);
  if (current?.x != null && current?.z != null) pts.push([current.x, current.z]);
  if (pts.length < 1) return <div className="empty small">Sem posições recebidas ainda.</div>;
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const span = Math.max(maxX - minX, maxZ - minZ, 500);
  const pad = span * 0.1;
  const vb = `${minX - pad} ${minZ - pad} ${span + pad * 2} ${span + pad * 2}`;
  const last = pts[pts.length - 1];
  return (
    <div>
      <svg viewBox={vb} style={{ width: '100%', maxHeight: 260, background: 'var(--surface-2)', borderRadius: 10 }} role="img" aria-label="Trajeto no mapa do jogo">
        {Array.from({ length: 6 }, (_, i) => <line key={i} x1={minX - pad + (i * (span + 2 * pad)) / 5} x2={minX - pad + (i * (span + 2 * pad)) / 5} y1={minZ - pad} y2={minZ + span + pad} stroke="var(--border)" strokeWidth={span / 400} />)}
        {Array.from({ length: 6 }, (_, i) => <line key={`h${i}`} y1={minZ - pad + (i * (span + 2 * pad)) / 5} y2={minZ - pad + (i * (span + 2 * pad)) / 5} x1={minX - pad} x2={minX + span + pad} stroke="var(--border)" strokeWidth={span / 400} />)}
        <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--verde)" strokeWidth={span / 120} strokeLinejoin="round" />
        <circle cx={pts[0][0]} cy={pts[0][1]} r={span / 60} fill="var(--dourado)" />
        <circle cx={last[0]} cy={last[1]} r={span / 45} fill="var(--vermelho)" stroke="#fff" strokeWidth={span / 250} />
      </svg>
      <div className="tiny muted">Coordenadas do mapa do ETS2 (x, z em metros do mundo do jogo) — não são latitude/longitude.</div>
    </div>
  );
}

export function useFieldStateColors() { return useMemo(() => STATE_COLORS, []); }
