// Central de Publicidade — relatórios: exibições, alcance, cliques, tempo de visualização, conclusão de vídeos,
// links mais acessados, melhores campanhas, alcance por categoria, por dia e por horário; exportação CSV e PDF.
import { useMemo, useState } from 'react';
import { PiCursorClick, PiDownloadSimple, PiEye, PiFilePdf, PiPlayCircle, PiTimer, PiUsers, PiX } from 'react-icons/pi';
import { SEGMENTOS } from '../../../shared/campaign';
import { API_BASE, fmt, getToken, useApi } from '../lib';
import { Card, Empty, Loading, Stat } from '../ui';
import { notice } from '../confirm';

const CAT: Record<string, string> = { ...SEGMENTOS, administracao: 'Administração', outros: 'Outros' };
const DOW = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function download(path: string, name: string) {
  const r = await fetch(API_BASE + path, { headers: { authorization: `Bearer ${getToken()}` } });
  if (!r.ok) { notice('Não foi possível gerar o arquivo.'); return; }
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Barras verticais de um único indicador por dia, com dica ao passar o dedo/mouse. */
function DayBars({ rows: raw, de, ate }: { rows: { dia: string; exibicoes: number; cliques: number }[]; de: string; ate: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // todos os dias do período (dias sem exibição aparecem como zero)
  const rows = useMemo(() => {
    const out: { dia: string; exibicoes: number; cliques: number }[] = [];
    const by = new Map(raw.map((r) => [r.dia, r]));
    for (let d = new Date(`${de}T12:00:00`), n = 0; ymd(d) <= ate && n < 400; d = new Date(d.getTime() + 86_400_000), n++) out.push(by.get(ymd(d)) ?? { dia: ymd(d), exibicoes: 0, cliques: 0 });
    return out.length ? out : raw;
  }, [raw, de, ate]);
  if (!raw.length) return <Empty text="Sem exibições no período" />;
  const W = 640, H = 190, P = { l: 36, r: 8, t: 12, b: 26 };
  const max = Math.max(1, ...rows.map((r) => r.exibicoes));
  const bw = (W - P.l - P.r) / rows.length;
  const ticks = [0, Math.round(max / 2), max];
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b);
  const step = Math.ceil(rows.length / 8);
  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Exibições por dia" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => <g key={t}><line x1={P.l} x2={W - P.r} y1={y(t)} y2={y(t)} stroke="var(--border)" /><text x={P.l - 6} y={y(t) + 3} fontSize="10" textAnchor="end" fill="var(--muted)">{fmt.n(t)}</text></g>)}
        {rows.map((r, i) => {
          const h = Math.max(r.exibicoes ? 2 : 0, H - P.b - y(r.exibicoes));
          const x = P.l + i * bw;
          return (
            <g key={r.dia} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
              <rect x={x} y={P.t} width={bw} height={H - P.t - P.b} fill="transparent" />
              <path d={`M${x + bw * 0.15},${H - P.b} v${-(h - 4)} q0,-4 4,-4 h${Math.max(0, bw * 0.7 - 8)} q4,0 4,4 v${h - 4} z`} fill="var(--verde)" opacity={hover == null || hover === i ? 1 : 0.55} />
              {i % step === 0 && <text x={x + bw / 2} y={H - 8} fontSize="10" textAnchor="middle" fill="var(--muted)">{r.dia.slice(8, 10)}/{r.dia.slice(5, 7)}</text>}
            </g>
          );
        })}
      </svg>
      {hover != null && rows[hover] && (
        <div className="chart-tip" style={{ left: `${((P.l + (hover + 0.5) * bw) / W) * 100}%`, top: `${(y(rows[hover].exibicoes) / H) * 100}%` }}>
          {rows[hover].dia.split('-').reverse().join('/')} · {fmt.n(rows[hover].exibicoes)} exibições · {fmt.n(rows[hover].cliques)} cliques
        </div>
      )}
    </div>
  );
}

/** Mapa de calor dia × hora (uma cor, do claro ao escuro). */
function HourHeat({ rows }: { rows: { dow: number; hora: number; exibicoes: number }[] }) {
  const [hover, setHover] = useState<{ d: number; h: number; v: number } | null>(null);
  const grid = useMemo(() => { const g = Array.from({ length: 7 }, () => new Array(24).fill(0)); for (const r of rows) g[r.dow][r.hora] = r.exibicoes; return g; }, [rows]);
  const max = Math.max(1, ...grid.flat());
  if (!rows.length) return <Empty text="Sem exibições no período" />;
  const cw = 22, ch = 18, L = 34, T = 16;
  return (
    <div style={{ position: 'relative', overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${L + cw * 24 + 4} ${T + ch * 7 + 4}`} width="100%" style={{ minWidth: 520 }} role="img" aria-label="Exibições por dia da semana e hora" onMouseLeave={() => setHover(null)}>
        {Array.from({ length: 24 }, (_, h) => h % 3 === 0 && <text key={h} x={L + h * cw + cw / 2} y={10} fontSize="9" textAnchor="middle" fill="var(--muted)">{h}h</text>)}
        {grid.map((row, d) => (
          <g key={d}>
            <text x={L - 6} y={T + d * ch + ch / 2 + 3} fontSize="9" textAnchor="end" fill="var(--muted)">{DOW[d]}</text>
            {row.map((v, h) => (
              <rect key={h} x={L + h * cw + 1} y={T + d * ch + 1} width={cw - 2} height={ch - 2} rx="3" fill="var(--verde)" fillOpacity={v ? 0.12 + 0.88 * (v / max) : 0.04}
                stroke={hover?.d === d && hover?.h === h ? 'var(--text)' : 'none'} onMouseEnter={() => setHover({ d, h, v })} onClick={() => setHover({ d, h, v })} />
            ))}
          </g>
        ))}
      </svg>
      {hover && <div className="small muted" style={{ marginTop: 4 }}>{DOW[hover.d]}, {hover.h}h–{hover.h + 1}h: <b>{fmt.n(hover.v)}</b> exibições</div>}
    </div>
  );
}

function HBars({ rows }: { rows: { label: string; value: number; sub?: string }[] }) {
  if (!rows.length) return <Empty text="Sem dados" />;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map((r) => (
        <div key={r.label} title={`${r.label}: ${fmt.n(r.value)}${r.sub ? ` · ${r.sub}` : ''}`}>
          <div className="row between small"><span>{r.label}</span><span>{fmt.n(r.value)}{r.sub ? <span className="muted"> · {r.sub}</span> : null}</span></div>
          <div className="hbar"><i style={{ width: `${(r.value / max) * 100}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export function PubMetrics() {
  const today = new Date();
  const [de, setDe] = useState(ymd(new Date(today.getTime() - 29 * 86_400_000)));
  const [ate, setAte] = useState(ymd(today));
  const [camp, setCamp] = useState('');
  const [spon, setSpon] = useState('');
  const q = new URLSearchParams({ de, ate, ...(camp ? { campanha: camp } : {}), ...(spon ? { patrocinador: spon } : {}) }).toString();
  const { data } = useApi<any>(`/api/pub/metricas?${q}`, [q], ['campanhas']);
  const { data: camps } = useApi<any[]>('/api/pub/campaigns');
  const { data: sp } = useApi<any>('/api/pub/sponsors');
  const preset = (n: number) => { setDe(ymd(new Date(Date.now() - (n - 1) * 86_400_000))); setAte(ymd(new Date())); };
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="filters row wrap" style={{ gap: 8 }}>
        {[7, 30, 90].map((n) => <button key={n} className="chip" onClick={() => preset(n)}>{n} dias</button>)}
        <input className="input sm" type="date" value={de} onChange={(e) => setDe(e.target.value)} aria-label="De" />
        <input className="input sm" type="date" value={ate} onChange={(e) => setAte(e.target.value)} aria-label="Até" />
        <select className="input sm" value={camp} onChange={(e) => setCamp(e.target.value)} aria-label="Campanha"><option value="">Todas as campanhas</option>{(camps ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
        <select className="input sm" value={spon} onChange={(e) => setSpon(e.target.value)} aria-label="Patrocinador"><option value="">Todos os patrocinadores</option>{(sp?.patrocinadores ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {(camp || spon) && <button className="icon-btn" onClick={() => { setCamp(''); setSpon(''); }} aria-label="Limpar filtros"><PiX /></button>}
        <div className="grow" />
        <button className="btn ghost sm" onClick={() => download(`/api/pub/metricas.csv?${q}`, `publicidade-${de}-${ate}.csv`)}><PiDownloadSimple /> CSV</button>
        <button className="btn ghost sm" onClick={() => download(`/api/pub/metricas.pdf?${q}`, `relatorio-publicidade-${de}-${ate}.pdf`)}><PiFilePdf /> PDF{spon ? ' para o patrocinador' : ''}</button>
      </div>
      {!data ? <Loading /> : (
        <>
          <div className="grid g4">
            <Stat icon={<PiEye />} label="Exibições" value={fmt.n(data.totais.exibicoes)} sub={`${fmt.n(data.totais.fechados)} fechadas pela pessoa`} />
            <Stat icon={<PiUsers />} label="Pessoas alcançadas" value={fmt.n(data.totais.unicos)} tone="blue" />
            <Stat icon={<PiCursorClick />} label="Cliques" value={fmt.n(data.totais.cliques)} sub={`${fmt.n(data.totais.ctr, 1)}% de cliques`} tone="gold" />
            <Stat icon={<PiTimer />} label="Tempo médio na tela" value={`${fmt.n(data.totais.tempo_medio_s, 1)} s`} tone="earth" />
          </div>
          <div className="grid g3">
            <Stat icon={<PiPlayCircle />} label="Vídeos assistidos até o fim" value={fmt.n(data.totais.videos_concluidos)} sub={`${fmt.n(data.totais.conclusao_video_pct, 1)}% das exibições de vídeo`} />
            <Stat icon={<PiPlayCircle />} label="Média assistida dos vídeos" value={`${fmt.n(data.totais.pct_medio_video)}%`} tone="blue" />
            <Stat icon={<PiEye />} label="Confirmações de leitura" value={fmt.n(data.totais.confirmacoes)} tone="gold" />
          </div>
          <Card title="Exibições por dia"><DayBars rows={data.dias} de={de} ate={ate} /></Card>
          <div className="grid g2">
            <Card title="Desempenho por dia e horário"><HourHeat rows={data.horas} /></Card>
            <Card title="Alcance por categoria de usuário"><HBars rows={data.categorias.map((c: any) => ({ label: CAT[c.categoria] ?? c.categoria, value: c.exibicoes, sub: `${fmt.n(c.unicos)} pessoas · ${fmt.n(c.cliques)} cliques` }))} /></Card>
          </div>
          <Card title="Campanhas (melhor desempenho primeiro)">
            {!data.por_campanha.length ? <Empty text="Sem dados no período" /> : (
              <div className="table-wrap"><table className="table"><thead><tr><th>Campanha</th><th>Exibições</th><th>Pessoas</th><th>Cliques</th><th>Taxa</th><th>Tempo médio</th><th>Vídeo até o fim</th></tr></thead><tbody>
                {data.por_campanha.map((c: any) => <tr key={c.id}><td><b>{c.title}</b><div className="tiny muted">{c.status}{c.patrocinador ? ` · ${c.patrocinador}` : ''}</div></td><td>{fmt.n(c.exibicoes)}</td><td>{fmt.n(c.unicos)}</td><td>{fmt.n(c.cliques)}</td>
                  <td>{fmt.n(c.ctr, 1)}%</td><td>{fmt.n(c.tempo_medio_s, 1)} s</td><td>{fmt.n(c.concluidos)}</td></tr>)}
              </tbody></table></div>
            )}
          </Card>
          <div className="grid g2">
            <Card title="Links mais acessados">
              {!data.links.length ? <Empty text="Nenhum clique em link" /> : <HBars rows={data.links.map((l: any) => ({ label: l.link.replace(/^https:\/\/(www\.)?/, '').slice(0, 60), value: l.cliques }))} />}
            </Card>
            <Card title="Aparelhos"><HBars rows={data.dispositivos.map((d: any) => ({ label: d.device, value: d.exibicoes }))} /></Card>
          </div>
          <div className="tiny muted">Os relatórios trazem só números agregados (sem nomes, e-mails ou dados pessoais) e podem ser enviados aos patrocinadores. Testes do administrador não entram na conta.</div>
        </>
      )}
    </div>
  );
}
