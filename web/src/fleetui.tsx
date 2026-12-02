// Peças comuns ao rastreador do motorista e à central de frota: situação do veículo, nível de risco, tacógrafo (disco + gráfico),
// alerta sonoro e abertura de PDFs com autorização.
import { PiWarningOctagon } from 'react-icons/pi';
import { API_BASE, fmt, getToken } from './lib';
import { notice } from './confirm';

export const VST_LABEL: Record<string, string> = { movimento: 'Em movimento', parado: 'Parado', bloqueado: 'Bloqueado', desconectado: 'Desconectado', emergencia: 'EMERGÊNCIA' };
export const CONN_LABEL: Record<string, string> = { online: 'Online', pausado: 'Jogo pausado', desconectado: 'Sem sinal', sem_telemetria: 'Sem telemetria' };
export const LEVEL_LABEL: Record<string, string> = { verde: 'Verde', amarelo: 'Amarelo', laranja: 'Laranja', vermelho: 'Vermelho' };
export const SEG_COLOR: Record<string, string> = { direcao: '#3f9b5f', parado: '#a7b2ab', descanso: '#2f6f9f', pausado: '#d3d9d5', sem_sinal: '#e53935' };
export const SEG_LABEL: Record<string, string> = { direcao: 'Direção', parado: 'Parado', descanso: 'Descanso', pausado: 'Jogo pausado', sem_sinal: 'Sem telemetria' };
export const ESTAB_ICON: Record<string, string> = { posto: '⛽', oficina: '🔧', borracharia: '🛞', autoeletrica: '⚡', concessionaria: '🏢', restaurante: '🍽️', estacionamento: '🅿️',
  patio_descanso: '🛏️', pernoite: '🌙', centro_manutencao: '🛠️', base_operacional: '🏁' };

export const VehicleStatus = ({ s }: { s: string }) => <span className={`vst ${s}`}>{s === 'emergencia' && <PiWarningOctagon />}{VST_LABEL[s] ?? s}</span>;
export const Level = ({ l }: { l: string }) => <span className={`lvl ${l}`}>{LEVEL_LABEL[l] ?? l}</span>;
export const hm = (m: number | null | undefined) => (m == null ? '—' : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}`);

/** Abre um PDF do servidor (com o token) numa aba nova; no celular, baixa. */
export async function openPdf(path: string, name = 'documento.pdf') {
  const w = window.open('', '_blank');
  try {
    const r = await fetch(API_BASE + path, { headers: { authorization: `Bearer ${getToken()}` } });
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.erro?.mensagem ?? `Falha (${r.status})`);
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url;
    else { const a = document.createElement('a'); a.href = url; a.download = name; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) { w?.close(); notice((e as Error).message, 'Não foi possível abrir o PDF'); }
}

let actx: AudioContext | null = null;
/** Bipe do terminal (1 = normal, 3 = urgente). */
export function trkBeep(n = 1, freq = 1320) {
  try {
    actx ??= new (window.AudioContext ?? (window as any).webkitAudioContext)();
    const ctx = actx!;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'square'; o.frequency.value = freq;
      const t0 = ctx.currentTime + i * 0.22;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
      o.connect(g).connect(ctx.destination); o.start(t0); o.stop(t0 + 0.18);
    }
    navigator.vibrate?.(n > 1 ? [120, 80, 120, 80, 120] : 80);
  } catch { /* sem áudio */ }
}

/** Disco de tacógrafo de 24 h: anel de atividade + traço de velocidade (relógio do jogo ou real, conforme a regra). */
export function TacoDisc({ t, size = 320 }: { t: any; size?: number }) {
  const R = size / 2 - 22, c = size / 2;
  const ang = (m: number) => -Math.PI / 2 + (m / 1440) * 2 * Math.PI;
  const minOf = (gt: number | null, iso: string) => {
    if (t.base === 'jogo' && gt != null) return ((gt % 1440) + 1440) % 1440;
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
    return Number(p.find((x) => x.type === 'hour')?.value) * 60 + Number(p.find((x) => x.type === 'minute')?.value);
  };
  const pt = (m: number, r: number) => `${(c + r * Math.cos(ang(m))).toFixed(1)},${(c + r * Math.sin(ang(m))).toFixed(1)}`;
  const arcs = (t.segmentos ?? []).map((s: any, i: number) => {
    const a0 = minOf(s.gt_ini, s.ini), len = Math.min(1440, Math.max(1, s.min));
    const pts: string[] = [];
    for (let m = a0; m <= a0 + len; m += 4) pts.push(pt(m, R * 0.3));
    pts.push(pt(a0 + len, R * 0.3));
    return <polyline key={i} points={pts.join(' ')} fill="none" stroke={SEG_COLOR[s.tipo]} strokeWidth={R * 0.11} strokeLinecap="butt" />;
  });
  const traces: string[][] = [[]];
  let last: number | null = null;
  for (const p of t.serie ?? []) {
    const m = minOf(p.gt, p.t);
    if (last != null && (m < last || m - last > 10)) traces.push([]);
    traces[traces.length - 1].push(pt(m, R * 0.42 + (Math.min(140, p.v) / 140) * R * 0.55));
    last = m;
  }
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="taco-disc" role="img" aria-label="Disco do tacógrafo de 24 horas">
      <circle cx={c} cy={c} r={R} fill="var(--surface)" stroke="var(--text)" strokeWidth="1.5" />
      {[40, 80, 120].map((v) => <circle key={v} cx={c} cy={c} r={R * 0.42 + (v / 140) * R * 0.55} fill="none" stroke="var(--border)" strokeWidth="1" />)}
      <circle cx={c} cy={c} r={R * 0.36} fill="none" stroke="var(--border)" />
      {Array.from({ length: 24 }, (_, h) => {
        const a = ang(h * 60), r0 = h % 6 === 0 ? R - 12 : R - 6;
        return <g key={h}>
          <line x1={c + r0 * Math.cos(a)} y1={c + r0 * Math.sin(a)} x2={c + R * Math.cos(a)} y2={c + R * Math.sin(a)} stroke="var(--text)" strokeWidth={h % 6 === 0 ? 1.4 : 0.7} />
          {h % 3 === 0 && <text x={c + (R + 12) * Math.cos(a)} y={c + (R + 12) * Math.sin(a) + 4} textAnchor="middle" fontSize="10" fill="var(--muted)">{String(h).padStart(2, '0')}</text>}
        </g>;
      })}
      {arcs}
      {traces.filter((x) => x.length > 1).map((x, i) => <polyline key={i} points={x.join(' ')} fill="none" stroke="var(--text)" strokeWidth="1" />)}
      <text x={c} y={c - 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--text)">{t.base === 'jogo' ? 'hora do jogo' : 'hora real'}</text>
      <text x={c} y={c + 11} textAnchor="middle" fontSize="10" fill="var(--muted)">{fmt.n(t.totais?.km, 1)} km</text>
    </svg>
  );
}

/** Gráfico digital: barra de atividade no período e velocidade. */
export function TacoTimeline({ t }: { t: any }) {
  if (!t?.inicio) return null;
  const t0 = new Date(t.inicio).getTime(), t1 = Math.max(t0 + 60_000, new Date(t.fim).getTime());
  const W = 600, H = 70;
  const x = (iso: string) => ((new Date(iso).getTime() - t0) / (t1 - t0)) * W;
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} width="100%" role="img" aria-label="Gráfico de atividade e velocidade">
      {(t.segmentos ?? []).map((s: any, i: number) => <rect key={i} x={x(s.ini)} y={0} width={Math.max(0.8, x(s.fim) - x(s.ini))} height={10} fill={SEG_COLOR[s.tipo]} rx="2" />)}
      <line x1="0" y1={H + 4} x2={W} y2={H + 4} stroke="var(--border)" />
      <polyline points={(t.serie ?? []).map((p: any) => `${x(p.t).toFixed(1)},${(H + 4 - (Math.min(140, p.v) / 140) * (H - 16)).toFixed(1)}`).join(' ')} fill="none" stroke="var(--verde)" strokeWidth="1.5" />
      <text x="0" y={H + 20} fontSize="10" fill="var(--muted)">{fmt.dateTime(t.inicio)}</text>
      <text x={W} y={H + 20} fontSize="10" fill="var(--muted)" textAnchor="end">{fmt.dateTime(t.fim)}</text>
    </svg>
  );
}
export const SegLegend = () => <div>{Object.keys(SEG_COLOR).map((k) => <span key={k} className="legend-dot"><i style={{ background: SEG_COLOR[k] }} />{SEG_LABEL[k]}</span>)}</div>;

/** Anel de pontuação 0–100. */
export function ScoreRing({ v, size = 84 }: { v: number | null; size?: number }) {
  const r = size / 2 - 7, L = 2 * Math.PI * r;
  const col = v == null ? '#a7b2ab' : v >= 85 ? '#3f9b5f' : v >= 70 ? '#e0a82e' : v >= 50 ? '#e07b24' : '#d32f2f';
  return (
    <svg width={size} height={size} className="score-ring" role="img" aria-label={`Pontuação ${v ?? 'sem dados'}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--pastel)" strokeWidth="8" />
      {v != null && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={col} strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(v / 100) * L} ${L}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
      <text x="50%" y="54%" textAnchor="middle" fontSize={size * 0.28} fontWeight="800" fill="var(--text)">{v ?? '—'}</text>
    </svg>
  );
}
