// Agribusiness Expansion — monitoramento agronômico (pragas, doenças e daninhas com nome, mapa de focos, assistente),
// ficha da propriedade e mercado imobiliário rural (venda, arrendamento, recompra pelo banco).
import { useMemo, useState } from 'react';
import { PiArrowLeft, PiBank, PiBug, PiFirstAidKit, PiHandshake, PiHouseLine, PiLeaf, PiMapTrifold, PiPlant, PiPlay, PiShoppingCart, PiTag, PiWarning } from 'react-icons/pi';
import { api, fmt, go, label, useAction, useApi, useApp, useRoute } from '../lib';
import { Alert, Badge, Bar, Card, Empty, Field, Kv, Loading, Modal, Stat, Tabs } from '../ui';
import { askConfirm } from '../confirm';

const KIND: Record<string, { label: string; color: string; ink: string; icon: JSX.Element }> = {
  doenca: { label: 'Doença', color: '#e0642a', ink: '#b4471a', icon: <PiFirstAidKit /> },
  praga: { label: 'Praga', color: '#9b4dca', ink: '#7a3a99', icon: <PiBug /> },
  daninha: { label: 'Daninha', color: '#b5d300', ink: '#5d7a0c', icon: <PiLeaf /> },
};
/** Valores grandes de forma compacta para caber nos cartões do celular. */
const big = (cents: number) => (Math.abs(cents) >= 1e8 ? `${fmt.n(cents / 1e8, 2)} mi ONC` : fmt.oncValue(cents / 100, 0));
const PRIO: Record<string, string> = { alta: 'red', media: 'orange', baixa: 'earth' };
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 10000) / 10000; };
function inside(pt: number[], poly: number[][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Mapa de focos do talhão: o contorno real do talhão com manchas por problema (posição estável por talhão). */
export function FocusMap({ field, size = 180 }: { field: any; size?: number }) {
  const poly: number[][] = field.polygon ?? [];
  const geo = useMemo(() => {
    if (poly.length < 3) return null;
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1, h = Math.max(...ys) - y0 || 1;
    const k = (size - 8) / Math.max(w, h);
    const pts = poly.map((p) => [4 + (p[0] - x0) * k, 4 + (p[1] - y0) * k]);
    const spots: { x: number; y: number; r: number; color: string; key: string }[] = [];
    for (const pr of field.problems ?? []) {
      const n = Math.max(1, Math.ceil(pr.nivel / 20));
      for (let i = 0; i < n * 6 && spots.filter((s) => s.key.startsWith(pr.code)).length < n; i++) {
        const cand = [4 + hash(`${field.id}${pr.code}x${i}`) * w * k, 4 + hash(`${field.id}${pr.code}y${i}`) * h * k];
        if (inside(cand, pts)) spots.push({ x: cand[0], y: cand[1], r: (10 + pr.nivel / 3.5) * (size / 150), color: KIND[pr.kind]?.color ?? '#c00', key: `${pr.code}${i}` });
      }
    }
    return { pts, spots, W: w * k + 8, H: h * k + 8 };
  }, [field.id, JSON.stringify(field.problems), size]);
  if (!geo) return null;
  const clip = `fm-${field.id}`;
  return (
    <svg viewBox={`0 0 ${geo.W} ${geo.H}`} width={geo.W} height={geo.H} style={{ maxWidth: '100%', flex: 'none' }} aria-label={`Mapa de focos de ${field.name}`}>
      <defs>
        <clipPath id={clip}><polygon points={geo.pts.map((p) => p.join(',')).join(' ')} /></clipPath>
        {Object.entries(KIND).map(([k, v]) => (
          <radialGradient key={k} id={`g-${clip}-${k}`}><stop offset="0" stopColor={v.color} stopOpacity=".95" /><stop offset=".45" stopColor={v.color} stopOpacity=".7" /><stop offset="1" stopColor={v.color} stopOpacity="0" /></radialGradient>
        ))}
      </defs>
      <polygon points={geo.pts.map((p) => p.join(',')).join(' ')} fill={field.crop_code ? '#5f8f3a' : '#9a7b54'} stroke="var(--text)" strokeOpacity=".5" strokeWidth="1.2" />
      <g clipPath={`url(#${clip})`}>
        {field.crop_code && Array.from({ length: Math.ceil(geo.H / 6) }, (_, i) => <line key={i} x1="0" x2={geo.W} y1={i * 6} y2={i * 6} stroke="#3e6b22" strokeOpacity=".35" />)}
        {geo.spots.map((s) => {
          const kind = Object.entries(KIND).find(([, v]) => v.color === s.color)?.[0] ?? 'doenca';
          return <circle key={s.key} cx={s.x} cy={s.y} r={s.r} fill={`url(#g-${clip}-${kind})`} />;
        })}
      </g>
    </svg>
  );
}

export function ProblemChips({ problems }: { problems: any[] }) {
  if (!problems?.length) return <span className="small muted">Sem focos relevantes</span>;
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {problems.map((p) => (
        <span key={p.code} className="badge" style={{ background: `${KIND[p.kind]?.color}22`, color: KIND[p.kind]?.ink, borderColor: `${KIND[p.kind]?.color}55` }} title={`${KIND[p.kind]?.label} · nível ${p.nivel}/100`}>
          {KIND[p.kind]?.icon} {p.name ?? p.code} {p.nivel}
        </span>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ monitoramento
export function MonitoringPage() {
  const { org } = useApp();
  const { data } = useApi<any>(org?.type === 'fazenda' ? `/api/farms/${org.id}/agronomia` : null, [org?.id], ['farm_updated', 'tick']);
  const [filtro, setFiltro] = useState('todos');
  if (!org || org.type !== 'fazenda') return <Empty text="Selecione uma fazenda no seletor de organização (topo da página)." />;
  if (!data) return <Loading />;
  const fields = data.fields.filter((f: any) => filtro === 'todos' || (filtro === 'alerta' ? f.recomendacoes.some((r: any) => r.prioridade === 'alta') : f.problems.some((p: any) => p.kind === filtro)));
  const all = data.fields.flatMap((f: any) => f.problems.map((p: any) => ({ ...p, talhao: f.name })));
  const top = Object.values(all.reduce((m: any, p: any) => { (m[p.code] ??= { ...p, talhoes: [] as string[], max: 0 }).talhoes.push(p.talhao); m[p.code].max = Math.max(m[p.code].max, p.nivel); return m; }, {})) as any[];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiBug /> Monitoramento agronômico</h1><p>Pragas, doenças e plantas daninhas por talhão, mapa de focos e recomendações do assistente. Os níveis são calculados pelo servidor a partir do clima, da cultura e do manejo.</p></div>
        <button className="btn ghost" onClick={() => go('/fazenda')}><PiArrowLeft /> Fazenda</button>
      </div>
      <div className="grid g4">
        <Stat icon={<PiPlant />} label="Talhões monitorados" value={data.resumo.talhoes} />
        <Stat icon={<PiWarning />} label="Com prioridade alta" value={data.resumo.com_alerta} tone={data.resumo.com_alerta ? 'gold' : ''} />
        <Stat icon={<PiBug />} label="Focos fortes (≥ 50)" value={data.resumo.problemas} tone="earth" />
        <Stat icon={<PiLeaf />} label="Problemas diferentes" value={top.length} tone="blue" />
      </div>
      {top.length > 0 && (
        <Card title="Problemas na fazenda agora">
          <div className="grid auto">
            {top.sort((a, b) => b.max - a.max).map((p) => (
              <div key={p.code} className="stack" style={{ gap: 4 }}>
                <div className="row between"><b style={{ color: KIND[p.kind].ink }}>{KIND[p.kind].icon} {p.name}</b><span className="small muted">{KIND[p.kind].label}</span></div>
                <Bar pct={p.max} color={KIND[p.kind].color} />
                <div className="tiny muted">Nível máximo {p.max}/100 · {p.talhoes.join(', ')}</div>
              </div>
            ))}
          </div>
        </Card>
      )}
      <Tabs tabs={[['todos', 'Todos'], ['alerta', 'Prioridade alta'], ['doenca', 'Doenças'], ['praga', 'Pragas'], ['daninha', 'Daninhas']]} value={filtro} onChange={setFiltro} />
      {!fields.length ? <Empty text="Nenhum talhão neste filtro." /> : fields.map((f: any) => <FieldAgronomy key={f.id} f={f} />)}
      <Alert kind="info">{data.aviso}</Alert>
    </div>
  );
}

function FieldAgronomy({ f }: { f: any }) {
  return (
    <Card title={<span className="ttl-ico"><PiPlant /> {f.name} <span className="small muted">· {f.property} · {fmt.n(f.area_ha, 1)} ha</span></span>}
          actions={<button className="btn ghost sm" onClick={() => go(`/fazenda?talhao=${f.id}`)}>Abrir talhão</button>}>
      <div className="row wrap" style={{ gap: 16, alignItems: 'flex-start' }}>
        <div className="stack" style={{ gap: 6, alignItems: 'center' }}>
          <FocusMap field={f} />
          <div className="tiny muted" style={{ textAlign: 'center' }}>{Object.entries(KIND).map(([k, v]) => <span key={k} style={{ color: v.ink, marginRight: 8 }}>● {v.label}</span>)}</div>
        </div>
        <div className="stack" style={{ flex: 1, minWidth: 240, gap: 10 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <Badge tone="earth">{label(f.state)}</Badge>
            {f.crop && <Badge tone="green">{f.crop} · {fmt.pct(f.progress, 0)}</Badge>}
            {f.op_running && <Badge k="em_andamento">{label(f.op_running)} em andamento</Badge>}
          </div>
          {f.problems.filter((p: any) => p.nivel >= 15).map((p: any) => (
            <div key={p.code} className="stack" style={{ gap: 2 }}>
              <div className="row between"><b style={{ color: KIND[p.kind].ink }}>{KIND[p.kind].icon} {p.name}</b><span className="small">{p.nivel}/100 · perda até {fmt.pct(p.perda_estimada_pct, 1)}</span></div>
              <Bar pct={p.nivel} color={KIND[p.kind].color} />
              <div className="tiny muted">{p.damage}</div>
            </div>
          ))}
          {f.problems.some((p: any) => p.nivel < 15) && <div className="small muted">Focos leves: {f.problems.filter((p: any) => p.nivel < 15).map((p: any) => `${p.name} (${p.nivel})`).join(', ')}</div>}
          {!f.problems.length && <div className="small muted">Sem focos relevantes de pragas, doenças ou daninhas.</div>}
          <Kv items={[['pH', fmt.n(f.solo.ph, 1)], ['Fertilidade', fmt.n(f.solo.fertilidade, 0)], ['N · P · K', `${fmt.n(f.solo.n, 0)} · ${fmt.n(f.solo.p, 1)} · ${fmt.n(f.solo.k, 0)}`],
                      ['Matéria orgânica', fmt.pct(f.solo.mo, 1)], ['Compactação', fmt.n(f.solo.compactacao, 0)], ['Umidade', fmt.pct(f.solo.umidade, 0)],
                      ['Calagem indicada', f.solo.calagem_t_ha ? `${fmt.n(f.solo.calagem_t_ha, 1)} t/ha` : 'não precisa'],
                      ['Produtividade média', f.produtividade_media_t_ha != null ? `${fmt.n(f.produtividade_media_t_ha, 2)} t/ha (${f.colheitas} colheitas)` : 'sem histórico'],
                      ...(f.receita_prevista ? [['Receita prevista (virtual)', fmt.oncValue(f.receita_prevista, 0)] as [string, string]] : [])]} />
        </div>
      </div>
      {f.recomendacoes.length > 0 && (
        <div className="stack" style={{ marginTop: 12, gap: 8 }}>
          <b className="small">Assistente agronômico</b>
          {f.recomendacoes.map((r: any, i: number) => (
            <div key={i} className="rec-item">
              <div>
                <Badge tone={PRIO[r.prioridade]}>{r.prioridade === 'media' ? 'média' : r.prioridade}</Badge> <b>{r.titulo}</b>
                <div className="small muted">{r.detalhe}</div>
                {r.custo_total != null && <div className="small">Custo estimado do insumo: {fmt.oncValue(r.custo_ha, 0)}/ha · <b>{fmt.oncValue(r.custo_total, 0)}</b> no talhão (preço virtual)</div>}
              </div>
              <div className="row" style={{ gap: 6 }}>
                {r.op && !f.op_running && <button className="btn sm" onClick={() => go(`/fazenda?talhao=${f.id}&op=${r.op}`)}><PiPlay /> Iniciar</button>}
                {r.produto && <button className="btn ghost sm" onClick={() => go('/comercio')}><PiShoppingCart /> Insumo</button>}
              </div>
            </div>
          ))}
          {f.sugestoes?.length > 0 && (
            <div className="small">Margem indicativa por hectare: {f.sugestoes.map((s: any) => `${s.name} ${fmt.oncValue(s.margem_indicativa_ha, 0)}`).join(' · ')}</div>
          )}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------ ficha da propriedade
export function PropertyPage({ id }: { id: string }) {
  const { org } = useApp();
  const { data, reload, error } = useApi<any>(`/api/properties/${id}/ficha`, [id], ['farm_updated']);
  const { run, busy } = useAction();
  const [anuncio, setAnuncio] = useState<'venda' | 'arrendamento' | null>(null);
  if (error) return <Empty text={error} />;
  if (!data) return <Loading />;
  const dono = data.papel !== 'arrendatario' && (data.papel === 'admin' || ['gestor', 'proprietario'].includes(data.papel));
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiHouseLine /> {data.name}</h1><p>{data.city}/{data.uf} · {data.region} · dona: {data.owner}{data.tenant ? ` · arrendada para ${data.tenant}` : ''}</p></div>
        <button className="btn ghost" onClick={() => go('/fazenda')}><PiArrowLeft /> Fazenda</button>
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <Badge tone={data.posse === 'propria' ? 'green' : 'gold'}>{data.posse === 'propria' ? 'Própria' : data.posse === 'arrendada_de_terceiro' ? 'Arrendada (você é arrendatário)' : 'Arrendada a terceiro'}</Badge>
        {data.cedida && <Badge tone="earth">Área cedida no início</Badge>}
        {data.anuncio && <Badge tone="blue">Anunciada para {data.anuncio.kind}</Badge>}
      </div>
      <div className="grid g4">
        <Stat icon={<PiMapTrifold />} label="Área total" value={`${fmt.n(data.area_total_ha, 1)} ha`} sub={`${fmt.n(data.area_cultivavel_ha, 1)} ha cultiváveis em ${data.talhoes} talhões`} />
        <Stat icon={<PiTag />} label="Valor patrimonial (virtual)" value={big(data.valor_patrimonial_cents)} sub={`${fmt.oncValue(data.preco_ha_referencia, 0)}/ha de referência`} tone="gold" />
        <Stat icon={<PiPlant />} label="Produtividade média" value={data.produtividade_media_t_ha != null ? `${fmt.n(data.produtividade_media_t_ha, 2)} t/ha` : '—'} sub={`${data.historico.length} colheitas registradas`} tone="earth" />
        <Stat icon={<PiHouseLine />} label="Infraestrutura" value={data.infraestrutura.unidades.length} sub={`unidades · ${data.infraestrutura.maquinas} máquinas`} tone="blue" />
      </div>
      <div className="grid g2">
        <Card title="Solo (média ponderada pela área)">
          <Kv items={[['Fertilidade', fmt.n(data.solo.fertilidade, 0)], ['pH', fmt.n(data.solo.ph, 2)], ['Nitrogênio', `${fmt.n(data.solo.n, 0)} kg/ha`], ['Fósforo', `${fmt.n(data.solo.p, 1)} mg/dm³`],
                      ['Potássio', `${fmt.n(data.solo.k, 0)} mg/dm³`], ['Matéria orgânica', fmt.pct(data.solo.mo, 1)], ['Compactação', fmt.n(data.solo.compactacao, 0)], ['Umidade', fmt.pct(data.solo.umidade, 0)],
                      ['Calcário para corrigir', data.solo.calagem_t ? `${fmt.n(data.solo.calagem_t, 1)} t no total` : 'não precisa']]} />
        </Card>
        <Card title="Infraestrutura">
          {data.infraestrutura.unidades.length ? data.infraestrutura.unidades.map((u: any) => (
            <div key={u.id} className="list-item mid"><div style={{ flex: 1 }}><b>{u.name}</b><div className="small muted">{label(u.type)}</div></div>
              {u.capacity ? <span className="small">{u.capacity_unit === 'kg' ? fmt.t(u.used) : fmt.n(u.used)} / {u.capacity_unit === 'kg' ? fmt.t(u.capacity) : `${fmt.n(u.capacity)} ${u.capacity_unit}`}</span> : null}</div>
          )) : <Empty text="Sem unidades cadastradas." />}
        </Card>
      </div>
      <Card title="Talhões">
        {data.fields.map((f: any) => (
          <div key={f.id} className="list-item mid"><div style={{ flex: 1 }}><b>{f.name}</b> · {fmt.n(f.area_ha, 1)} ha<div className="small muted">{label(f.state)} · solo {f.soil_type} · pH {fmt.n(f.ph, 1)} · fertilidade {fmt.n(f.fertility, 0)}</div></div></div>
        ))}
      </Card>
      {data.historico.length > 0 && (
        <Card title="Histórico de colheitas">
          {data.historico.map((h: any, i: number) => (
            <div key={i} className="list-item mid"><div style={{ flex: 1 }}><b>{h.cultura ?? h.crop ?? 'Cultura'}</b> · {h.talhao}<div className="small muted">{fmt.date(h.colhido)}</div></div><b>{fmt.n(h.produtividade_t_ha, 2)} t/ha</b></div>
          ))}
        </Card>
      )}
      {data.arrendamento && (
        <Card title={<span className="ttl-ico"><PiHandshake /> Arrendamento</span>}>
          <Kv items={[['Aluguel', `${fmt.onc(data.arrendamento.rent_cents)} a cada ${data.arrendamento.period_days} dias`], ['Pagos', `${data.arrendamento.periods_paid} de ${data.arrendamento.periods_total}`],
                      ['Próxima cobrança', fmt.dateTime(data.arrendamento.next_due_sim)]]} />
          {data.papel === 'arrendatario' || data.papel === 'admin' ? (
            <button className="btn ghost sm" style={{ marginTop: 8 }} disabled={busy} onClick={async () => {
              if (await askConfirm('Encerrar o arrendamento antes do prazo? Há multa de um período.') && await run(() => api(`/api/arrendamentos/${data.arrendamento.id}/encerrar`, { body: {} }), 'Arrendamento encerrado')) go('/fazenda');
            }}>Encerrar antes do prazo</button>
          ) : null}
        </Card>
      )}
      {dono && (
        <Card title="Negociar esta propriedade">
          {data.cedida ? <Alert kind="info">A área cedida no início da fazenda não pode ser vendida nem arrendada.</Alert>
            : data.tenant_org_id ? <Alert kind="info">Espere o fim do arrendamento para vender ou arrendar de novo.</Alert>
            : data.anuncio ? (
              <div className="row between wrap">
                <span>Anunciada para <b>{data.anuncio.kind}</b> por <b>{data.anuncio.kind === 'venda' ? fmt.onc(data.anuncio.price_cents) : `${fmt.onc(data.anuncio.rent_cents)} / ${data.anuncio.period_days} dias`}</b></span>
                <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/imoveis/${data.anuncio.id}`, { method: 'DELETE' }), 'Anúncio retirado')) reload(); }}>Retirar anúncio</button>
              </div>
            ) : (
              <div className="row wrap" style={{ gap: 8 }}>
                <button className="btn" onClick={() => setAnuncio('venda')}><PiTag /> Anunciar venda</button>
                <button className="btn ghost" onClick={() => setAnuncio('arrendamento')}><PiHandshake /> Oferecer para arrendar</button>
                <button className="btn ghost" disabled={busy} onClick={async () => {
                  if (await askConfirm(`Vender agora ao ONOOBI BANK por ${fmt.onc(data.recompra_banco_cents)} (abaixo do valor patrimonial)? A propriedade e as lavouras saem da sua fazenda.`)
                      && await run(() => api(`/api/properties/${id}/vender-banco`, { body: {} }), 'Propriedade vendida ao banco')) go('/fazenda');
                }}><PiBank /> Vender ao banco ({fmt.onc(data.recompra_banco_cents)})</button>
              </div>
            )}
          <div className="tiny muted" style={{ marginTop: 8 }}>A venda inclui talhões e lavouras (porteira fechada). Máquinas, silos e estoques continuam com a fazenda. Taxa de corretagem de 2% paga pelo comprador.</div>
        </Card>
      )}
      <Alert kind="info">{data.aviso}</Alert>
      {anuncio && <ListingModal kind={anuncio} property={data} onClose={() => setAnuncio(null)} onDone={() => { setAnuncio(null); reload(); }} />}
    </div>
  );
}

function ListingModal({ kind, property, onClose, onDone }: { kind: 'venda' | 'arrendamento'; property: any; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const sug = Math.round(property.valor_patrimonial_cents / 100);
  const [f, setF] = useState({ price: String(sug), rent: String(Math.round(sug * 0.012)), period: '30', periods: '6', description: '' });
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title={kind === 'venda' ? `Anunciar venda: ${property.name}` : `Oferecer para arrendar: ${property.name}`} onClose={onClose}>
      <div className="stack">
        {kind === 'venda'
          ? <Field label="Preço (ONC)" hint={`Valor patrimonial: ${fmt.onc(property.valor_patrimonial_cents)}`}><input className="input" inputMode="numeric" value={f.price} onChange={set('price')} /></Field>
          : <div className="form-grid">
              <Field label="Aluguel por período (ONC)"><input className="input" inputMode="numeric" value={f.rent} onChange={set('rent')} /></Field>
              <Field label="Período (dias do jogo)"><input className="input" inputMode="numeric" value={f.period} onChange={set('period')} /></Field>
              <Field label="Quantidade de períodos"><input className="input" inputMode="numeric" value={f.periods} onChange={set('periods')} /></Field>
            </div>}
        <Field label="Descrição (opcional)"><textarea className="input" rows={3} maxLength={600} value={f.description} onChange={set('description')} /></Field>
        <button className="btn" disabled={busy} onClick={async () => {
          const body = kind === 'venda' ? { property_id: property.id, kind, price_onc: Number(f.price), description: f.description || undefined }
            : { property_id: property.id, kind, rent_onc: Number(f.rent), period_days: Number(f.period), periods: Number(f.periods), description: f.description || undefined };
          if (await run(() => api('/api/imoveis', { body }), 'Anúncio publicado')) onDone();
        }}>Publicar anúncio</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------ mercado imobiliário (abas extras da página de terras)
export function RealEstateMarket() {
  const { org } = useApp();
  const { data, reload } = useApi<any[]>('/api/imoveis', [], ['farm_updated']);
  const { run, busy } = useAction();
  const isFarm = org?.type === 'fazenda';
  if (!data) return <Loading />;
  const others = data.filter((l) => l.seller_org_id !== org?.id);
  if (!others.length) return <Empty text="Nenhuma propriedade anunciada por outros jogadores ou pelo banco agora. Para anunciar a sua, abra a ficha da propriedade na página da fazenda." />;
  return (
    <div className="grid auto">
      {others.map((l) => (
        <Card key={l.id} flat>
          <div className="row" style={{ gap: 6 }}><Badge tone={l.kind === 'venda' ? 'gold' : 'blue'}>{l.kind === 'venda' ? 'Venda' : 'Arrendamento'}</Badge><Badge tone="earth">{l.region} · {l.uf}</Badge>{l.seller_npc && <Badge tone="green">Banco</Badge>}</div>
          <h3 style={{ marginTop: 8 }}>{l.property}</h3>
          <div className="small">{l.city}/{l.uf} · {fmt.n(l.area_ha, 0)} ha em {l.talhoes} talhões · fertilidade {fmt.n(l.fertilidade, 0)} · pH {fmt.n(l.ph, 1)}</div>
          <div className="small muted">Anunciante: {l.seller}</div>
          {l.description && <div className="small" style={{ marginTop: 4 }}>{l.description}</div>}
          <div className="row between" style={{ marginTop: 10 }}>
            <b>{l.kind === 'venda' ? fmt.onc(l.price_cents) : `${fmt.onc(l.rent_cents)} / ${l.period_days} dias × ${l.periods}`}</b>
            {isFarm && (l.kind === 'venda'
              ? <button className="btn sm" disabled={busy} onClick={async () => { if (await askConfirm(`Comprar ${l.property} por ${fmt.onc(l.price_cents)} + 2% de corretagem?`) && await run(() => api(`/api/imoveis/${l.id}/comprar`, { body: { org_id: org!.id } }), 'Propriedade comprada!')) reload(); }}>Comprar</button>
              : <button className="btn sm" disabled={busy} onClick={async () => { if (await askConfirm(`Arrendar ${l.property}? O primeiro aluguel (${fmt.onc(l.rent_cents)}) é pago agora; os demais, a cada ${l.period_days} dias do jogo.`) && await run(() => api(`/api/imoveis/${l.id}/arrendar`, { body: { org_id: org!.id } }), 'Terra arrendada!')) reload(); }}>Arrendar</button>)}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function MyProperties() {
  const { org } = useApp();
  const { data } = useApi<any>(org?.type === 'fazenda' ? `/api/farms/${org.id}` : null, [org?.id]);
  const { data: leases } = useApi<any[]>(org?.type === 'fazenda' ? `/api/arrendamentos?org_id=${org.id}` : null, [org?.id], ['farm_updated']);
  const { data: market } = useApi<any[]>('/api/imoveis', [], ['farm_updated']);
  if (org?.type !== 'fazenda') return <Empty text="Selecione uma fazenda." />;
  if (!data || !leases || !market) return <Loading />;
  const mine = (pid: string) => market.find((l) => l.property_id === pid);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Card title="Minhas propriedades">
        {data.properties.map((p: any) => {
          const l = mine(p.id);
          return (
            <button key={p.id} className="list-item mid" style={{ width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--border)', textAlign: 'left', cursor: 'pointer' }} onClick={() => go(`/fazenda/propriedade/${p.id}`)}>
              <div style={{ flex: 1 }}><b>{p.name}</b><div className="small muted">{p.city}/{p.uf}{p.posse === 'arrendada_de_terceiro' ? ` · arrendada de ${p.owner_name}` : p.posse === 'arrendada_a_terceiro' ? ` · arrendada para ${p.tenant_name}` : ''}</div></div>
              {l ? <Badge tone="blue">anunciada ({l.kind})</Badge> : <Badge tone={p.posse === 'propria' ? 'green' : 'gold'}>{p.posse === 'propria' ? 'própria' : 'arrendamento'}</Badge>}
            </button>
          );
        })}
        <div className="tiny muted" style={{ marginTop: 8 }}>Toque numa propriedade para ver a ficha completa, anunciar, arrendar ou vender ao banco.</div>
      </Card>
      <Card title="Arrendamentos">
        {!leases.length ? <Empty text="Nenhum arrendamento ainda." /> : leases.map((l) => (
          <div key={l.id} className="list-item mid">
            <div style={{ flex: 1 }}><b>{l.property}</b> · {fmt.n(l.area_ha, 0)} ha<div className="small muted">{l.sou_arrendatario ? `Você arrenda de ${l.owner}` : `${l.tenant} arrenda de você`} · {fmt.onc(l.rent_cents)} a cada {l.period_days} dias · {l.periods_paid}/{l.periods_total} pagos</div></div>
            <Badge k={l.status === 'ativo' ? 'ativo' : l.status === 'inadimplente' ? 'critico' : 'encerrado'}>{l.status}</Badge>
          </div>
        ))}
      </Card>
    </div>
  );
}
