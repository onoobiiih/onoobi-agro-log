import { useEffect, useMemo, useRef, useState } from 'react';
import { PiBug, PiCloudRain, PiHouseLine, PiPencilSimple, PiPlant, PiPlay, PiStop, PiTractor, PiWarning, PiPackage, PiCurrencyCircleDollar, PiUsers, PiGrains } from 'react-icons/pi';
import { api, fmt, go, label, useAction, useApi, useApp, useRoute } from '../lib';
import { STATE_COLORS } from '../maps';
import { FarmScene, localHour, sceneQuality, sceneWeather, type Quality } from '../farmscene';
import { Alert, Badge, Bar, Card, Empty, Field, Kv, Loading, useMobile } from '../ui';
import { OrgTeam } from './team';
import { PROBLEM_BY_CODE } from '../../../shared/agro-problems';
import { ProblemChips } from './agronomy';
import { askConfirm } from '../confirm';

function OperationForm({ field, machines, opTypes, crops, onDone, initialOp }: { field: any; machines: any[]; opTypes: any[]; crops: any[]; onDone: () => void; initialOp?: string | null }) {
  const { run, busy } = useAction();
  const { data: products } = useApi<any[]>('/api/products');
  const allowed = opTypes.filter((o) => o.from_states.includes(field.state) && (!o.requires_planting || field.planting));
  const [f, setF] = useState({ op_code: (allowed.find((o) => o.code === initialOp) ?? allowed[0])?.code ?? '', machine_id: '', implement_id: '', crop_code: '', product_code: '', dose: '' });
  const [prev, setPrev] = useState<any>(null);
  const op = opTypes.find((o) => o.code === f.op_code);
  const powers = machines.filter((m) => op && op.power_categories.includes(m.category));
  const implementsList = machines.filter((m) => op && op.implement_categories.includes(m.category));
  const inputOptions = products?.filter((p) => (op?.uses_crop_seed ? p.category === 'semente' : op?.input_category && p.category === op.input_category)) ?? [];
  useEffect(() => {
    setPrev(null);
    if (!f.op_code) return;
    const body: any = { op_code: f.op_code, machine_id: f.machine_id || undefined, implement_id: f.implement_id || undefined, crop_code: f.crop_code || undefined,
                        product_code: f.product_code || undefined, dose: f.dose ? Number(f.dose) : undefined };
    const t = setTimeout(() => api(`/api/fields/${field.id}/operations/preview`, { body }).then(setPrev).catch((e) => setPrev({ ok: false, errors: [e.message] })), 300);
    return () => clearTimeout(t);
  }, [JSON.stringify(f), field.id]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  if (!allowed.length) return <Alert kind="info">Nenhuma operação disponível para um talhão em “{label(field.state)}”.</Alert>;
  return (
    <div className="stack">
      <div className="form-grid">
        <Field label="Operação"><select className="input" value={f.op_code} onChange={(e) => setF({ ...f, op_code: e.target.value, implement_id: '', product_code: '', dose: '' })}>
          {allowed.map((o) => <option key={o.code} value={o.code}>{o.name}</option>)}</select></Field>
        {op?.needs_machine && <Field label="Máquina motriz"><select className="input" value={f.machine_id} onChange={set('machine_id')}><option value="">Selecione…</option>
          {powers.map((m) => <option key={m.id} value={m.id} disabled={m.status !== 'disponivel'}>{m.brand} {m.model}{m.power_hp ? ` (${m.power_hp} cv)` : ''} — {label(m.status)}</option>)}</select></Field>}
        {op?.needs_machine && op.implement_categories.length > 0 && <Field label="Implemento"><select className="input" value={f.implement_id} onChange={set('implement_id')}><option value="">{implementsList.length ? 'Selecione…' : 'Nenhum compatível'}</option>
          {implementsList.map((m) => <option key={m.id} value={m.id} disabled={m.status !== 'disponivel'}>{m.brand} {m.model}{m.required_power_hp ? ` (exige ${m.required_power_hp} cv)` : ''}</option>)}</select></Field>}
        {op?.uses_crop_seed && <Field label="Cultura"><select className="input" value={f.crop_code} onChange={set('crop_code')}><option value="">Selecione…</option>{crops.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>}
        {(op?.uses_crop_seed || op?.input_category) && <Field label={op.uses_crop_seed ? 'Semente' : 'Insumo'}><select className="input" value={f.product_code} onChange={set('product_code')}><option value="">Padrão da recomendação</option>{inputOptions.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>}
        {(op?.uses_crop_seed || op?.input_category) && <Field label="Dose por hectare" hint="Vazio = recomendação agronômica configurada"><input className="input" inputMode="decimal" value={f.dose} onChange={set('dose')} placeholder={op?.default_dose ? String(op.default_dose) : ''} /></Field>}
      </div>
      {prev && (
        <div className="stack">
          {prev.errors?.map((e: string) => <Alert key={e} kind="error">{e}</Alert>)}
          {prev.warnings?.map((w: string) => <Alert key={w} kind="warn">{w}</Alert>)}
          {prev.rate_ha_h > 0 && (
            <div className="grid g4">
              <div><div className="small muted">Rendimento</div><b>{fmt.n(prev.rate_ha_h, 2)} ha/h</b><div className="tiny muted">{prev.work_source}</div></div>
              <div><div className="small muted">Duração estimada</div><b>{fmt.n(prev.hours, 1)} h simuladas</b></div>
              <div><div className="small muted">Diesel</div><b>{fmt.n(prev.fuel_needed_l)} L</b><div className="tiny muted">{fmt.n(prev.fuel_lph, 1)} L/h</div></div>
              <div><div className="small muted">Mão de obra</div><b>{fmt.onc(prev.labor_cents)}</b></div>
            </div>
          )}
          {prev.inputs?.map((i: any) => <div key={i.code} className="small">{i.name}: {fmt.n(i.dose, 2)} {i.unit}/ha × {fmt.n(field.area_ha, 1)} ha = <b>{fmt.qty(i.total, i.unit)}</b> (disponível {fmt.qty(i.available, i.unit)})</div>)}
        </div>
      )}
      <button className="btn" disabled={busy || !prev?.ok} onClick={async () => {
        const r = await run(() => api(`/api/fields/${field.id}/operations`, { body: { ...f, machine_id: f.machine_id || undefined, implement_id: f.implement_id || undefined, crop_code: f.crop_code || undefined,
          product_code: f.product_code || undefined, dose: f.dose ? Number(f.dose) : undefined } }), 'Operação iniciada');
        if (r) onDone();
      }}><PiPlay /> Iniciar operação</button>
    </div>
  );
}

function PolygonEditor({ property, fields, editing, onCancel, onSave }: { property: any; fields: any[]; editing: any | null; onCancel: () => void; onSave: (pts: number[][], name: string) => void }) {
  const [pts, setPts] = useState<number[][]>(editing?.polygon ?? []);
  const [name, setName] = useState(editing?.name ?? 'Novo talhão');
  const ref = useRef<SVGSVGElement>(null);
  const add = (e: React.MouseEvent) => {
    const svg = ref.current!;
    const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
    const t = p.matrixTransform(svg.getScreenCTM()!.inverse());
    setPts([...pts, [Math.round(t.x), Math.round(t.y)]]);
  };
  const area = useMemo(() => {
    if (pts.length < 3) return 0;
    let s = 0; for (let i = 0; i < pts.length; i++) { const [a, b] = pts[i], [c, d] = pts[(i + 1) % pts.length]; s += a * d - c * b; }
    return Math.abs(s) / 2 / 10000;
  }, [pts]);
  return (
    <Card title={editing ? `Redesenhar ${editing.name}` : 'Desenhar novo talhão'}>
      <p className="small muted" style={{ marginTop: 0 }}>Clique no mapa para adicionar os vértices do contorno, em ordem. Área calculada: <b>{fmt.n(area, 1)} ha</b></p>
      <svg ref={ref} viewBox={`0 0 ${property.width_m} ${property.height_m}`} className="farm-map" onClick={add} style={{ cursor: 'crosshair' }}>
        <rect width={property.width_m} height={property.height_m} fill="#c9bf94" />
        {fields.filter((f) => f.property_id === property.id && f.id !== editing?.id).map((f) => <polygon key={f.id} points={f.polygon.map((p: number[]) => p.join(',')).join(' ')} fill={STATE_COLORS[f.state]} opacity=".55" />)}
        {pts.length > 0 && <polygon points={pts.map((p) => p.join(',')).join(' ')} fill="rgba(217,162,27,.35)" stroke="#d9a21b" strokeWidth={property.width_m / 300} />}
        {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={property.width_m / 120} fill="#0d3b2e" />)}
      </svg>
      <div className="row" style={{ marginTop: 10 }}>
        <input className="input" style={{ maxWidth: 220 }} value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome do talhão" />
        <button className="btn ghost" onClick={() => setPts(pts.slice(0, -1))} disabled={!pts.length}>Desfazer ponto</button>
        <button className="btn ghost" onClick={() => setPts([])}>Limpar</button>
        <button className="btn" disabled={pts.length < 3} onClick={() => onSave(pts, name)}>Salvar talhão</button>
        <button className="btn ghost" onClick={onCancel}>Cancelar</button>
      </div>
    </Card>
  );
}

function WeatherMini({ propertyId }: { propertyId: string }) {
  const { data: w } = useApi<any>(`/api/weather/property/${propertyId}`, [propertyId]);
  if (!w) return null;
  const today = w.daily.find((d: any) => d.kind !== 'historico_modelo') ?? w.daily[7];
  return (
    <div className="row small" style={{ gap: 14 }}>
      <Badge k={w.kind === 'real' ? 'previsao' : 'simulado'}>{w.kind === 'real' ? 'clima real (Open-Meteo)' : 'clima simulado'}</Badge>
      <span>{fmt.n(w.current.temperature_c, 1)} °C</span><span><PiCloudRain /> {fmt.n(today?.rain_mm, 1)} mm hoje ({today?.rain_prob ?? '—'}%)</span>
      <span>vento {fmt.n(w.current.wind_kmh, 0)} km/h</span>{w.alerts?.length > 0 && <Badge k="alerta"><PiWarning /> {w.alerts.length} alerta(s)</Badge>}
      <a href="#/clima">previsão completa</a>
    </div>
  );
}

/** Cena 2,5D + controles de qualidade gráfica, mapa de focos e (para administradores) prévia de clima/hora. */
function SceneCard({ property, data, sel, setSel, clock }: { property: any; data: any; sel: string | null; setSel: (id: string) => void; clock: any }) {
  const { me } = useApp();
  const { query } = useRoute();
  const { data: w } = useApi<any>(`/api/weather/property/${property.id}`, [property.id]);
  const [q, setQ] = useState<Quality>(sceneQuality.get());
  const [heat, setHeat] = useState(false);
  const [force, setForce] = useState<string | null>(query.get('clima'));
  const [hora, setHora] = useState<number | null>(query.get('hora') != null ? Number(query.get('hora')) : null);
  const qs = query.toString();
  useEffect(() => { setForce(query.get('clima')); setHora(query.get('hora') != null ? Number(query.get('hora')) : null); }, [qs]);
  const fields = data.fields.filter((f: any) => f.property_id === property.id);
  const avg = fields.length ? fields.reduce((s: number, f: any) => s + Number(f.soil_moisture_pct ?? 50), 0) / fields.length : null;
  const wx = sceneWeather(w, avg, force);
  const h = hora ?? localHour(clock?.sim_now);
  return (
    <Card className="scene-card">
      <div className="scene-bar">
        <span className="badge">{wx.label} · {String(Math.floor(h)).padStart(2, '0')}h{force || hora != null ? ' (prévia)' : ''}</span>
        {w && !force && <span className="tiny muted">{w.kind === 'real' ? 'clima real (Open-Meteo)' : 'clima simulado'}</span>}
        <div className="grow" />
        <label className="scene-toggle"><input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} /> mapa de focos</label>
        <select className="input sm" value={q} aria-label="Qualidade gráfica" onChange={(e) => { const v = e.target.value as Quality; setQ(v); sceneQuality.set(v); }}>
          <option value="alta">Gráficos: alta</option><option value="baixa">Gráficos: leve</option><option value="parada">Sem animação</option>
        </select>
      </div>
      <FarmScene property={property} fields={data.fields} facilities={data.facilities} machines={data.machines} loads={data.loads} weather={w} clock={clock}
        selectedId={sel} onSelect={setSel} quality={q} force={force} hourOverride={hora} heat={heat} />
      {heat && <div className="legend" style={{ marginTop: 6 }}><span><i style={{ background: '#2e7d32' }} />plantas daninhas</span><span><i style={{ background: '#c0392b' }} />doenças</span><span><i style={{ background: '#6a1b9a' }} />pragas</span>
        <span className="tiny muted">focos distribuídos a partir do nível medido em cada talhão</span></div>}
      {me?.is_admin && (
        <div className="scene-bar" style={{ marginTop: 8 }}>
          <span className="tiny muted">Prévia (só administrador):</span>
          <select className="input sm" value={force ?? ''} onChange={(e) => setForce(e.target.value || null)} aria-label="Prévia de clima">
            <option value="">clima registrado</option>{['sol', 'chuva', 'tempestade', 'neblina', 'vento', 'seca'].map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <select className="input sm" value={hora ?? ''} onChange={(e) => setHora(e.target.value === '' ? null : Number(e.target.value))} aria-label="Prévia de hora">
            <option value="">hora do jogo</option>{[6, 9, 12, 15, 18, 21, 0].map((x) => <option key={x} value={x}>{x}h</option>)}</select>
        </div>
      )}
    </Card>
  );
}

function OpStats({ op, clock }: { op: any; clock: any }) {
  const pct = (op.area_done_ha / op.area_total_ha) * 100;
  const leftSim = op.eta_sim && clock?.sim_now ? new Date(op.eta_sim).getTime() - new Date(clock.sim_now).getTime() : null;
  const leftReal = leftSim != null && clock?.time_scale ? leftSim / clock.time_scale : null;
  const dur = (ms: number) => (ms <= 0 ? 'concluindo' : ms < 3_600_000 ? `${Math.ceil(ms / 60_000)} min` : `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min`);
  return (
    <div className="op-stats">
      <div><small>Concluído</small><b>{fmt.pct(pct, 0)}</b></div>
      <div><small>Tempo restante</small><b>{leftReal == null ? '—' : dur(leftReal)}</b>{clock?.time_scale > 1 && leftSim != null && <span className="tiny muted">{dur(leftSim)} no jogo</span>}</div>
      <div><small>Área trabalhada</small><b>{fmt.n(op.area_done_ha, 1)} de {fmt.n(op.area_total_ha, 1)} ha</b></div>
      <div><small>Diesel</small><b>{fmt.n(op.fuel_used_l)} L</b><span className="tiny muted">{fmt.n(op.fuel_lph, 1)} L/h</span></div>
      <div><small>Custo operacional</small><b>{fmt.onc(op.cost_cents)}</b></div>
      <div><small>Máquina</small><b>{`${op.machine_brand ?? ''} ${op.machine ?? 'equipe'}`.trim()}{op.implement ? ` + ${op.implement}` : ''}</b></div>
    </div>
  );
}

export function FarmPage() {
  const { org, clock } = useApp();
  const { data, reload } = useApi<any>(org ? `/api/farms/${org.id}` : null, [org?.id], ['farm_updated', 'tick']);
  const { data: opTypes } = useApi<any[]>('/api/operation-types');
  const { data: crops } = useApi<any[]>('/api/crops');
  const { run, busy } = useAction();
  const { query } = useRoute();
  const [propId, setPropId] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(query.get('talhao'));
  const wantOp = query.get('talhao') === sel ? query.get('op') : null;
  useEffect(() => { if (query.get('talhao')) { setSel(query.get('talhao')); setPropId(null); } }, [query.toString()]);
  const [drawing, setDrawing] = useState<'novo' | 'editar' | null>(null);
  const mobile = useMobile();
  const [cat, setCatState] = useState<string | null>(() => (query.get('talhao') ? 'plantacao' : sessionStorage.getItem('onoobi.farm.cat') ?? (mobile ? null : 'plantacao')));
  const setCat = (c: string | null) => { setCatState(c); if (c) sessionStorage.setItem('onoobi.farm.cat', c); else sessionStorage.removeItem('onoobi.farm.cat'); };
  useEffect(() => { if (query.get('talhao')) setCatState('plantacao'); }, [query.toString()]);
  if (!org || org.type !== 'fazenda') return <Empty text="Selecione uma fazenda no seletor de organização (topo da página)." />;
  if (!data || !opTypes || !crops) return <Loading />;
  if (!data.properties.length) return <Empty text="Esta fazenda ainda não tem propriedades. Compre terras em “Compra de terras”." />;
  const selField = data.fields.find((f: any) => f.id === sel);
  const property = data.properties.find((p: any) => p.id === (propId ?? selField?.property_id)) ?? data.properties[0];
  const fields = data.fields.filter((f: any) => f.property_id === property.id);
  const field = fields.find((f: any) => f.id === sel);
  const canManage = ['gestor', 'proprietario'].includes(org.role);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiTractor /> {property.name}</h1><p>{property.city}/{property.uf} · {fmt.n(fields.reduce((s: number, f: any) => s + f.area_ha, 0), 1)} ha em {fields.length} talhões
          {property.posse === 'arrendada_de_terceiro' ? <> · <Badge tone="gold">arrendada de {property.owner_name}</Badge></> : property.posse === 'arrendada_a_terceiro' ? <> · <Badge tone="blue">arrendada para {property.tenant_name}</Badge></> : null}</p></div>
        <div className="row">
          {data.properties.length > 1 && <select className="input" value={property.id} onChange={(e) => { setPropId(e.target.value); setSel(null); }}>{data.properties.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          <button className="btn ghost" onClick={() => go('/fazenda/monitoramento')}><PiBug /> Monitoramento</button>
          <button className="btn ghost" onClick={() => go(`/fazenda/propriedade/${property.id}`)}><PiHouseLine /> Ficha</button>
          {canManage && <button className="btn ghost" onClick={() => setDrawing('novo')}><PiPencilSimple /> Desenhar talhão</button>}
        </div>
      </div>
      <div className="cat-grid">
        {([['plantacao', 'Plantação', <PiPlant key="p" />, `${fields.length} talhões`], ['producao', 'Produção', <PiGrains key="g" />, 'colheitas e estimativas'],
           ['estoque', 'Estoque', <PiPackage key="e" />, 'silos e insumos'], ['financeiro', 'Financeiro', <PiCurrencyCircleDollar key="f" />, 'carteira ONC e banco'],
           ['maquinas', 'Máquinas', <PiTractor key="m" />, `${data.machines.length} na garagem`], ['equipe', 'Funcionários', <PiUsers key="u" />, 'equipe da fazenda']] as [string, string, any, string][])
          .map(([k, l, ic, sub]) => (
            <button key={k} className={`cat-tile ${cat === k ? 'on' : ''}`} onClick={() => (k === 'estoque' ? go('/estoque') : k === 'financeiro' ? go('/carteira') : k === 'maquinas' ? go('/garagem') : setCat(cat === k && mobile ? null : k))}>
              {ic}<b>{l}</b><small>{sub}</small>
            </button>
          ))}
      </div>
      {cat === 'producao' && <FarmProduction orgId={org.id} />}
      {cat === 'equipe' && <OrgTeam org={org} />}
      {cat === 'plantacao' && <WeatherMini propertyId={property.id} />}
      {cat !== 'plantacao' ? null : drawing ? (
        <PolygonEditor property={property} fields={data.fields} editing={drawing === 'editar' ? field : null} onCancel={() => setDrawing(null)} onSave={async (pts, name) => {
          const ok = drawing === 'editar'
            ? await run(() => api(`/api/fields/${field.id}/polygon`, { method: 'PUT', body: { polygon: pts, name } }), 'Talhão redesenhado')
            : await run(() => api(`/api/properties/${property.id}/fields`, { body: { polygon: pts, name } }), 'Talhão criado');
          if (ok) { setDrawing(null); reload(); }
        }} />
      ) : (
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.6fr) minmax(0, 1fr)' }}>
          <SceneCard property={property} data={data} sel={sel} setSel={setSel} clock={clock} />
          <div className="stack">
            {!field ? (
              <Card title="Talhões">
                {fields.map((f: any) => (
                  <button key={f.id} className="list-item" style={{ width: '100%', background: 'none', border: 0, borderBottom: '1px solid var(--border)', textAlign: 'left', cursor: 'pointer' }} onClick={() => setSel(f.id)}>
                    <i style={{ width: 14, height: 14, borderRadius: 4, background: STATE_COLORS[f.state], flex: 'none', marginTop: 4 }} />
                    <div style={{ flex: 1 }}><b>{f.name}</b> · {fmt.n(f.area_ha, 1)} ha<div className="small muted">{label(f.state)}{f.planting ? ` · ${f.planting.crop} ${fmt.pct(f.planting.progress_pct, 0)}` : ''}</div>
                      {f.operation && <div className="small">{f.operation.op_name}: {fmt.pct((f.operation.area_done_ha / f.operation.area_total_ha) * 100, 0)} <Badge k={f.operation.status} /></div>}</div>
                  </button>
                ))}
                <div className="tiny muted" style={{ marginTop: 8 }}>Toque em um talhão no mapa para ver detalhes e iniciar operações.</div>
              </Card>
            ) : (
              <>
                <Card title={field.name} actions={<><button className="btn ghost sm" onClick={() => setSel(null)}>Voltar</button>{canManage && !field.operation && <button className="btn ghost sm" onClick={() => setDrawing('editar')}><PiPencilSimple /> Redesenhar</button>}</>}>
                  <div className="row" style={{ marginBottom: 8 }}><Badge tone="earth">{label(field.state)}</Badge><span className="small muted">{fmt.n(field.area_ha, 2)} ha · solo {field.soil_type} · {field.management.replace('_', ' ')}</span></div>
                  {field.planting && (
                    <div className="stack" style={{ marginBottom: 10 }}>
                      <div className="row between"><b><PiPlant /> {field.planting.crop}</b><span className="small">{field.planting.stage}</span></div>
                      <Bar pct={field.planting.progress_pct} color="var(--verde-claro)" />
                      <div className="small">Ciclo {fmt.pct(field.planting.progress_pct, 0)} · produtividade prevista <b>{fmt.n(field.planting.expected_yield_t_ha, 2)} t/ha</b> (estimativa){!field.planting.in_window && <> · <Badge k="alerta">fora da janela</Badge></>}</div>
                    </div>
                  )}
                  {field.operation && (
                    <div className="stack" style={{ marginBottom: 10 }}>
                      <div className="row between"><b>{field.operation.op_name}</b><Badge k={field.operation.status} /></div>
                      <Bar pct={(field.operation.area_done_ha / field.operation.area_total_ha) * 100} color="var(--dourado)" />
                      <OpStats op={field.operation} clock={clock} />
                      <div className="tiny muted">Rendimento {fmt.n(field.operation.rate_ha_h, 2)} ha/h · conclusão estimada {fmt.dateTime(field.operation.eta_sim)} (tempo do jogo). A operação continua no servidor mesmo com o app fechado.</div>
                      {field.operation.status_reason && <Alert kind="warn">{field.operation.status_reason}</Alert>}
                      <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await askConfirm('Cancelar a operação? Insumos já aplicados não voltam.') && await run(() => api(`/api/operations/${field.operation.id}/cancel`, { body: {} }), 'Operação cancelada')) reload(); }}><PiStop /> Cancelar</button>
                    </div>
                  )}
                  {property.posse === 'arrendada_a_terceiro' && <Alert kind="info">Esta propriedade está arrendada: quem opera os talhões é {property.tenant_name}.</Alert>}
                  <div style={{ marginBottom: 8 }}><ProblemChips problems={(field.problems ?? []).map((p: any) => ({ ...p, name: PROBLEM_BY_CODE[p.code]?.name, kind: PROBLEM_BY_CODE[p.code]?.kind }))} /></div>
                  <Kv items={[['Fertilidade', fmt.n(field.fertility, 0)], ['pH', fmt.n(field.ph, 2)], ['Compactação', fmt.n(field.compaction, 0)], ['Umidade do solo (estimada)', fmt.pct(field.soil_moisture_pct, 0)],
                              ['Plantas daninhas', fmt.n(field.weeds, 0)], ['Pragas', fmt.n(field.pests, 0)], ['Doenças', fmt.n(field.diseases, 0)]]} />
                </Card>
                {!field.operation && property.posse !== 'arrendada_a_terceiro' && <Card title="Nova operação"><OperationForm key={`${field.id}:${wantOp ?? ''}`} field={field} machines={data.machines} opTypes={opTypes} crops={crops} onDone={reload} initialOp={wantOp} /></Card>}
              </>
            )}
          </div>
        </div>
      )}
      <style>{`@media (max-width: 1000px) { .content .grid[style*="1.6fr"] { grid-template-columns: 1fr !important; } }`}</style>
    </div>
  );
}

/** Produção da fazenda: colheitas concluídas e estimativa das lavouras em andamento (simulação agronômica). */
function FarmProduction({ orgId }: { orgId: string }) {
  const { data } = useApi<any>(`/api/farms/${orgId}/producao`, [orgId], ['farm_updated']);
  if (!data) return <Loading />;
  const est = data.ativas.reduce((s: number, a: any) => s + (a.t_estimadas ?? 0), 0);
  const tot = data.por_cultura.reduce((s: number, c: any) => s + c.t, 0);
  return (
    <>
      <div className="fleet-kpis" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
        <div className="kpi"><span>Colhido (total)</span><b>{fmt.n(tot, 1)} t</b></div>
        <div className="kpi"><span>Lavouras em andamento</span><b>{data.ativas.length}</b></div>
        <div className="kpi"><span>Produção estimada</span><b>{fmt.n(est, 1)} t</b></div>
      </div>
      <Card title="Lavouras em andamento" icon={<PiPlant />} open>
        {data.ativas.length === 0 ? <Empty text="Nenhuma lavoura plantada agora." /> : data.ativas.map((a: any) => (
          <div key={a.id} className="list-item"><div style={{ flex: 1 }}><b>{a.cultura}</b> · {a.talhao} · {fmt.n(a.area_ha, 1)} ha<Bar pct={a.progresso} color="var(--verde-claro)" />
            <div className="tiny muted">{a.stage} · {fmt.pct(a.progresso, 0)} do ciclo{a.t_ha_estimado != null ? ` · ${fmt.n(a.t_ha_estimado, 2)} t/ha → ${fmt.n(a.t_estimadas, 1)} t (estimativa)` : ''}</div></div></div>
        ))}
      </Card>
      <Card title="Colheitas" icon={<PiGrains />}>
        {data.colheitas.length === 0 ? <Empty text="Nenhuma colheita registrada ainda." /> : <div className="table-wrap"><table className="table"><thead><tr><th>Quando</th><th>Talhão</th><th>Cultura</th><th className="right">Colhido</th><th className="right">t/ha</th></tr></thead>
          <tbody>{data.colheitas.map((c: any) => <tr key={c.id}><td className="tiny">{fmt.date(c.harvested_sim)}</td><td>{c.talhao}</td><td>{c.cultura}</td><td className="right">{fmt.n(c.kg / 1000, 1)} t</td><td className="right">{fmt.n(c.t_ha, 2)}</td></tr>)}</tbody></table></div>}
        <div className="tiny muted" style={{ marginTop: 6 }}>{data.origem}</div>
      </Card>
    </>
  );
}
