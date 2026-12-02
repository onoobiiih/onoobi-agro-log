// Componentes de interface reutilizáveis: cartões, indicadores, gráficos SVG e silos animados.
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PiX, PiWarning, PiInfo, PiCheckCircle, PiTray, PiCaretDown } from 'react-icons/pi';
import { fmt, label, useHoldAds } from './lib';

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#0d3b2e" />
      <path d="M14 46 L14 26 Q14 18 22 18 L22 46 Z" fill="#d9a21b" />
      <path d="M26 46 L26 22 Q26 14 34 14 L34 46 Z" fill="#f2d27a" />
      <path d="M38 46 L38 28 Q38 21 45 21 L45 46 Z" fill="#6aa84f" />
      <rect x="10" y="46" width="44" height="5" rx="2" fill="#c9b08a" />
    </svg>
  );
}

// Celular: os cartões com título viram categorias recolhíveis (o primeiro da página abre sozinho; a escolha fica guardada na sessão).
const mobileMq = typeof matchMedia !== 'undefined' ? matchMedia('(max-width: 900px)') : null;
export function useMobile() {
  const [m, setM] = useState(() => mobileMq?.matches ?? false);
  useEffect(() => {
    if (!mobileMq) return;
    const on = () => setM(mobileMq.matches);
    mobileMq.addEventListener?.('change', on);
    return () => mobileMq.removeEventListener?.('change', on);
  }, []);
  return m;
}
const ssGet = (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const ssSet = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* sem armazenamento */ } };

export function Card({ title, actions, children, className = '', flat, open, fixed, icon }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flat?: boolean;
  /** começa aberto no celular */ open?: boolean; /** nunca recolhe */ fixed?: boolean; icon?: ReactNode }) {
  const mobile = useMobile();
  const ref = useRef<HTMLElement>(null);
  const key = typeof title === 'string' ? `card:${(typeof location !== 'undefined' ? location.hash : '').split('?')[0]}:${title}` : null;
  const [chosen, setChosen] = useState<boolean | null>(() => { const v = key ? ssGet(key) : null; return v == null ? null : v === '1'; });
  const [auto, setAuto] = useState(true);
  const [inModal, setInModal] = useState(false);
  const collapsible = mobile && !fixed && !!title && !inModal;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !mobile) return;
    if (el.closest('.modal, .confirm-box, .no-collapse')) { setInModal(true); return; }
    if (open) { setAuto(true); return; }
    setAuto(document.querySelector('.content .card.can-collapse') === el);
  }, [mobile]);
  const isOpen = !collapsible || (chosen ?? auto);
  const toggle = (e: { target: EventTarget | null }) => {
    if ((e.target as HTMLElement | null)?.closest?.('button, a, input, select, textarea, label')) return;
    const n = !isOpen;
    setChosen(n);
    if (key) ssSet(key, n ? '1' : '0');
  };
  return (
    <section ref={ref} className={`card ${flat ? 'flat' : ''} ${className} ${collapsible ? 'can-collapse' : ''} ${collapsible && !isOpen ? 'collapsed' : ''}`}>
      {(title || actions) && (
        <div className="card-head" onClick={collapsible ? toggle : undefined} role={collapsible ? 'button' : undefined} tabIndex={collapsible ? 0 : undefined} aria-expanded={collapsible ? isOpen : undefined}
             onKeyDown={collapsible ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } } : undefined}>
          {icon && <span className="card-ico">{icon}</span>}
          {typeof title === 'string' ? <h2>{title}</h2> : title}
          <div className="row">{actions}</div>
          {collapsible && <PiCaretDown className="card-caret" aria-hidden />}
        </div>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Stat({ icon, label: l, value, sub, tone = '' }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; tone?: '' | 'gold' | 'earth' | 'blue' }) {
  return (
    <div className="card stat">
      <div className={`ico ${tone}`}>{icon}</div>
      <div style={{ minWidth: 0 }}><div className="label">{l}</div><div className="value">{value}</div>{sub && <div className="sub">{sub}</div>}</div>
    </div>
  );
}

const TONE: Record<string, string> = {
  entregue: 'green', concluido: 'green', concluida: 'green', verificada: 'green', disponivel: 'green', operando: 'green', ativo: 'green', sucesso: 'green',
  em_transito: 'blue', em_andamento: 'blue', trabalhando: 'blue', em_producao: 'blue', em_viagem: 'blue', aberto: 'blue', info: 'blue',
  frete_reservado: 'gold', aguardando_carregamento: 'gold', em_carregamento: 'gold', aguardando_descarregamento: 'orange', em_descarregamento: 'gold',
  em_descanso: 'earth', em_fiscalizacao: 'orange', com_alertas: 'orange', declarada: 'earth', alta: 'orange', alerta: 'orange', pausada_clima: 'orange',
  urgente: 'red', cancelado: 'red', cancelada: 'red', rejeitada: 'red', expirado: 'red', danificada: 'red', critico: 'red', parada_falta_materia_prima: 'red', parada_capacidade: 'red',
  aguardando_abastecimento: 'red', aguardando_insumo: 'orange', em_manutencao: 'earth', simulado: 'earth', admin: 'gold', integracao_real: 'green', importacao_oficial: 'green',
  telemetria: 'green', estimado: 'gold', previsao: 'blue', historico_modelo: 'earth',
};
export function Badge({ k, children, tone }: { k?: string; children?: ReactNode; tone?: string }) {
  return <span className={`badge ${tone ?? (k ? TONE[k] ?? '' : '')}`}>{children ?? label(k)}</span>;
}

export function Progress({ delivered, reserved = 0, total }: { delivered: number; reserved?: number; total: number }) {
  const d = total > 0 ? Math.min(100, (delivered / total) * 100) : 0;
  const r = total > 0 ? Math.min(100 - d, (reserved / total) * 100) : 0;
  return (
    <div className="progress" role="progressbar" aria-valuenow={Math.round(d)} aria-valuemin={0} aria-valuemax={100}
         title={`Entregue ${d.toFixed(1)}% · reservado ${r.toFixed(1)}%`}>
      <span className="delivered" style={{ width: `${d}%` }} />
      <span className="reserved" style={{ left: `${d}%`, width: `${r}%` }} />
    </div>
  );
}

export function Bar({ pct, color = 'var(--verde)' }: { pct: number; color?: string }) {
  return <div className="progress"><span style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: color }} /></div>;
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useHoldAds();
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`modal${wide ? ' wide' : ''}`}>
        <div className="row between" style={{ marginBottom: 12 }}><h2 style={{ margin: 0 }}>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Fechar"><PiX /></button></div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label: l, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return <div className="field"><label>{l}</label>{children}{hint && <span className="tiny muted">{hint}</span>}</div>;
}

export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'active' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}

export function Empty({ text, icon }: { text: string; icon?: ReactNode }) {
  return <div className="empty">{icon ?? <PiTray />}<div>{text}</div></div>;
}
export function Loading() { return <div className="empty">Carregando…</div>; }
export function Alert({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const Icon = kind === 'ok' ? PiCheckCircle : kind === 'info' ? PiInfo : PiWarning;
  return <div className={`alert ${kind}`}><Icon style={{ flex: 'none', marginTop: 2 }} /><div>{children}</div></div>;
}

export function Kv({ items }: { items: [ReactNode, ReactNode][] }) {
  return <dl className="kv">{items.map(([k, v], i) => <Fragment key={i}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl>;
}

export const LOAD_STEPS = ['frete_reservado', 'aguardando_carregamento', 'em_carregamento', 'carregado', 'em_transito', 'aguardando_descarregamento', 'em_descarregamento', 'entregue'];
export function Stepper({ status }: { status: string }) {
  const mapped = ['em_descanso', 'em_fiscalizacao'].includes(status) ? 'em_transito' : status;
  const idx = LOAD_STEPS.indexOf(mapped);
  return (
    <div className="stepper">
      {LOAD_STEPS.map((s, i) => <div key={s} className={`s ${i < idx || mapped === 'entregue' ? 'done' : i === idx ? 'now' : ''}`}><i />{label(s)}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gráficos SVG
// ---------------------------------------------------------------------------
export function LineChart({ series, height = 200, format = (v: number) => fmt.n(v, 2), xFormat = (x: number) => fmt.date(new Date(x)) }:
  { series: { name: string; color: string; points: { x: number; y: number }[] }[]; height?: number; format?: (v: number) => string; xFormat?: (x: number) => string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<{ x: number; px: number; py: number; items: { name: string; color: string; y: number }[] } | null>(null);
  const all = series.flatMap((s) => s.points);
  const W = 640, H = height, P = { l: 52, r: 12, t: 10, b: 24 };
  if (!all.length) return <Empty text="Sem dados para o gráfico" />;
  const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1;
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y0 === y1) { y0 -= 1; y1 += 1; }
  const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
  const sx = (x: number) => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
  const sy = (y: number) => P.t + (1 - (y - y0) / (y1 - y0)) * (H - P.t - P.b);
  const ticks = Array.from({ length: 4 }, (_, i) => y0 + ((y1 - y0) * i) / 3);
  const onMove = (e: React.MouseEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    const tx = x0 + ((vx - P.l) / (W - P.l - P.r)) * (x1 - x0);
    const items = series.map((s) => {
      const p = s.points.reduce((best, q) => (Math.abs(q.x - tx) < Math.abs(best.x - tx) ? q : best), s.points[0]);
      return { name: s.name, color: s.color, y: p?.y, x: p?.x };
    }).filter((i) => i.y != null);
    if (!items.length) return;
    setHover({ x: items[0].x!, px: (sx(items[0].x!) / W) * 100, py: (sy(items[0].y) / H) * 100, items });
  };
  return (
    <div style={{ position: 'relative' }}>
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Gráfico de linhas" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t, i) => <g key={i}><line x1={P.l} x2={W - P.r} y1={sy(t)} y2={sy(t)} stroke="var(--border)" /><text x={P.l - 6} y={sy(t) + 4} fontSize="10" textAnchor="end" fill="var(--muted)">{format(t)}</text></g>)}
        <text x={P.l} y={H - 6} fontSize="10" fill="var(--muted)">{xFormat(x0)}</text>
        <text x={W - P.r} y={H - 6} fontSize="10" fill="var(--muted)" textAnchor="end">{xFormat(x1)}</text>
        {series.map((s) => <polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinejoin="round" points={s.points.map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} />)}
        {hover && <line x1={sx(hover.x)} x2={sx(hover.x)} y1={P.t} y2={H - P.b} stroke="var(--dourado)" strokeDasharray="3 3" />}
      </svg>
      {hover && <div className="chart-tip" style={{ left: `${hover.px}%`, top: `${hover.py}%` }}>{xFormat(hover.x)} · {hover.items.map((i) => `${i.name}: ${format(i.y)}`).join(' · ')}</div>}
      {series.length > 1 && <div className="legend" style={{ marginTop: 4 }}>{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
    </div>
  );
}

export function BarChart({ data, format = (v: number) => fmt.n(v), height = 180, color = 'var(--verde)' }:
  { data: { label: string; value: number; color?: string }[]; format?: (v: number) => string; height?: number; color?: string }) {
  if (!data.length) return <Empty text="Sem dados" />;
  const max = Math.max(...data.map((d) => Math.abs(d.value)), 1);
  const W = 640, H = height, bw = (W - 20) / data.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Gráfico de barras">
      {data.map((d, i) => {
        const h = (Math.abs(d.value) / max) * (H - 44);
        return (
          <g key={d.label}>
            <title>{`${d.label}: ${format(d.value)}`}</title>
            <rect x={10 + i * bw + bw * 0.15} y={H - 24 - h} width={bw * 0.7} height={h} rx="4" fill={d.color ?? color} />
            <text x={10 + i * bw + bw / 2} y={H - 28 - h} fontSize="10" textAnchor="middle" fill="var(--text)">{format(d.value)}</text>
            <text x={10 + i * bw + bw / 2} y={H - 8} fontSize="10" textAnchor="middle" fill="var(--muted)">{d.label.length > 14 ? d.label.slice(0, 13) + '…' : d.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function Sparkline({ values, color = 'var(--verde)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values) || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / (max - min || 1)) * 26}`).join(' ');
  return <svg viewBox="0 0 100 30" width="90" height="28" aria-hidden="true"><polyline points={pts} fill="none" stroke={color} strokeWidth="2" /></svg>;
}

// ---------------------------------------------------------------------------
// Silo animado (preenchimento/esvaziamento com transição)
// ---------------------------------------------------------------------------
const SILO_COLORS: Record<string, string> = { verde: '#2e7d32', amarelo: '#e5b825', laranja: '#e07b24', vermelho: '#c0392b' };
export function SiloGraphic({ pct, color, product, type, reservedPct = 0 }: { pct: number; color: string; product?: string | null; type: string; reservedPct?: number }) {
  const id = useMemo(() => `s${Math.random().toString(36).slice(2, 8)}`, []);
  const isSilo = type === 'silo';
  const fillH = 140 * Math.min(1, pct / 100);
  const grain = product?.toLowerCase().includes('milho') ? '#e8b931' : product?.toLowerCase().includes('soja') ? '#d8b56a' : '#c9a86b';
  return (
    <div className="silo">
      <svg viewBox="0 0 160 230" role="img" aria-label={`Ocupação ${pct.toFixed(1)}%`}>
        <defs>
          <clipPath id={`${id}c`}>{isSilo ? <rect x="30" y="60" width="100" height="140" rx="4" /> : <rect x="15" y="80" width="130" height="120" rx="4" />}</clipPath>
          <linearGradient id={`${id}m`} x1="0" x2="1"><stop offset="0" stopColor="#a9b3ad" /><stop offset=".5" stopColor="#e7ecea" /><stop offset="1" stopColor="#97a29b" /></linearGradient>
          <pattern id={`${id}g`} width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" fill={grain} /><circle cx="2" cy="2" r="1.1" fill="rgba(0,0,0,.12)" /><circle cx="5" cy="5" r="1" fill="rgba(255,255,255,.25)" /></pattern>
        </defs>
        {isSilo ? (
          <>
            <path d="M24 60 L80 18 L136 60 Z" fill="#7f8b85" />
            <rect x="30" y="60" width="100" height="140" rx="4" fill={`url(#${id}m)`} />
          </>
        ) : (
          <>
            <path d="M8 80 L80 40 L152 80 Z" fill="#8a6a47" />
            <rect x="15" y="80" width="130" height="120" rx="4" fill={`url(#${id}m)`} />
          </>
        )}
        <g clipPath={`url(#${id}c)`}>
          <rect x="0" y={200 - fillH} width="160" height={fillH} fill={`url(#${id}g)`} style={{ transition: 'y 1.2s ease, height 1.2s ease' }} />
          {reservedPct > 0 && <rect x="0" y={200 - fillH} width="160" height={140 * Math.min(1, reservedPct / 100)} fill="rgba(217,162,27,.25)" />}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <line key={i} x1="0" x2="160" y1={70 + i * 20} y2={70 + i * 20} stroke="rgba(0,0,0,.08)" />)}
        </g>
        <rect x={isSilo ? 30 : 15} y="200" width={isSilo ? 100 : 130} height="8" fill="#5d6a63" />
        <circle cx="140" cy="30" r="13" fill={SILO_COLORS[color] ?? '#999'} stroke="#fff" strokeWidth="3" />
        <text x="80" y="224" textAnchor="middle" fontSize="15" fontWeight="700" fill="var(--text)">{fmt.pct(pct)}</text>
      </svg>
    </div>
  );
}
