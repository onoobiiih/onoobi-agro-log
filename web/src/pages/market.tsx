import { useEffect, useState } from 'react';
import { PiBell, PiChartLineUp, PiCloudRain, PiCloudSun, PiThermometer, PiWarning, PiWind } from 'react-icons/pi';
import { api, fmt, label, useApi, useApp } from '../lib';
import { Alert, Badge, BarChart, Card, Empty, LineChart, Loading, Sparkline } from '../ui';
import { openLink } from '../adview';
import { mediaSrc } from '../media';
import { PushToggle } from './novidades';

const pctCell = (v: number | null) => <td className="right" style={{ color: v == null ? undefined : v > 0 ? 'var(--verde)' : v < 0 ? 'var(--vermelho)' : undefined }}>{v == null ? '—' : `${v > 0 ? '+' : ''}${fmt.n(v, 2)}%`}</td>;

export function MarketPage() {
  const { data } = useApi<any>('/api/market', [], ['tick']);
  const [sel, setSel] = useState<string>('');
  const prod = data?.produtos.find((p: any) => p.id === sel) ?? data?.produtos.find((p: any) => p.code === 'soja');
  const { data: hist } = useApi<any[]>(prod ? `/api/market/history/${prod.id}?dias=90` : null, [prod?.id]);
  if (!data) return <Loading />;
  const groups = ['grao', 'fertilizante', 'corretivo', 'semente', 'defensivo', 'combustivel', 'racao', 'industrializado', 'subproduto'];
  const perSack = (p: any) => (p.saca_kg ? `${fmt.n(p.price * Number(p.saca_kg), 2)} / sc ${p.saca_kg} kg` : `${fmt.n(p.price, p.price < 10 ? 4 : 2)} / ${p.unit}`);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiChartLineUp /> Mercado agrícola</h1><p>{data.aviso}</p></div></div>
      <Card title={`Histórico: ${prod?.name}`} actions={<select className="input" value={prod?.id ?? ''} onChange={(e) => setSel(e.target.value)} aria-label="Produto">{data.produtos.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}>
        <LineChart series={[{ name: prod?.name ?? '', color: 'var(--verde)', points: (hist ?? []).map((h) => ({ x: new Date(h.sim_at).getTime(), y: h.price })) }]} format={(v) => fmt.n(v, 3)} />
        <div className="tiny muted">Preço virtual em ONC por {prod?.unit}. Origem: {prod?.origem}. Atualizado em {fmt.dateTime(prod?.updated_sim)} (tempo simulado).</div>
      </Card>
      <Card title="Cotações cadastradas (fontes externas)">
        {!data.cotacoes.length ? <Alert kind="info">Nenhuma cotação real cadastrada. O administrador pode importar arquivos oficiais (CONAB, ANP) ou cadastrar valores de fontes autorizadas (CEPEA/ESALQ, B3).</Alert> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Indicador</th><th>Praça</th><th className="right">Valor</th><th>Unidade</th><th>Fonte</th><th>Natureza</th><th>Referência</th></tr></thead>
            <tbody>{data.cotacoes.map((q: any) => <tr key={q.id}><td><b>{q.label}</b>{q.note && <div className="tiny muted">{q.note}</div>}</td><td>{q.market_place ?? '—'}</td><td className="right">{fmt.n(q.value, 2)}</td><td>{q.unit}</td><td>{q.source}</td>
              <td><Badge k={q.kind} />{q.is_demo && <Badge tone="red">fictício (demo)</Badge>}</td><td className="small">{fmt.date(q.reference_date)}</td></tr>)}</tbody></table></div>
        )}
      </Card>
      {groups.map((g) => {
        const items = data.produtos.filter((p: any) => p.category === g);
        if (!items.length) return null;
        return (
          <Card key={g} title={label(g)}>
            <div className="table-wrap"><table className="table"><thead><tr><th>Produto</th><th className="right">Preço virtual (ONC)</th><th className="right">Dia</th><th className="right">Semana</th><th className="right">Mês</th><th className="right">Referência</th></tr></thead>
              <tbody>{items.map((p: any) => <tr key={p.id} onClick={() => setSel(p.id)} style={{ cursor: 'pointer' }}><td>{p.name}</td><td className="right"><b>{perSack(p)}</b></td>{pctCell(p.var_1d)}{pctCell(p.var_7d)}{pctCell(p.var_30d)}<td className="right small muted">{fmt.n(p.ref_price, 4)}</td></tr>)}</tbody></table></div>
          </Card>
        );
      })}
      <Card title="Valor de referência dos fretes"><div className="small">Média: <b>{fmt.n(data.frete_referencia.onc_t_km, 3)} ONC por tonelada·km</b> · {fmt.n(data.frete_referencia.onc_t, 2)} ONC/t · {data.frete_referencia.amostras} ordens. {data.frete_referencia.origem}.</div></Card>
    </div>
  );
}

export function WeatherPage() {
  const { org } = useApp();
  const { data: farm } = useApi<any>(org?.type === 'fazenda' ? `/api/farms/${org.id}` : null, [org?.id]);
  const { data: cities } = useApi<any[]>('/api/cities');
  const [real, setReal] = useState(false);
  const [cityId, setCityId] = useState('');
  const prop = farm?.properties?.[0];
  useEffect(() => { if (!prop && cities?.length && !cityId) setCityId(cities.find((c) => c.name === 'Lucas do Rio Verde')?.id ?? cities[0].id); }, [cities, prop]);
  const path = prop ? `/api/weather/property/${prop.id}${real ? '?real=1' : ''}` : cityId ? `/api/weather/city/${cityId}${real ? '?real=1' : ''}` : null;
  const { data: w, loading } = useApi<any>(path, [path]);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiCloudSun /> Clima</h1><p>{w?.local ?? ''} {w?.propriedade ? `· ${w.propriedade}` : ''}</p></div>
        <div className="row">
          {!prop && <select className="input" value={cityId} onChange={(e) => setCityId(e.target.value)} aria-label="Cidade">{cities?.map((c) => <option key={c.id} value={c.id}>{c.name}/{c.uf}</option>)}</select>}
          <button className={`btn ${real ? '' : 'ghost'}`} onClick={() => setReal(!real)}>{real ? 'Ver clima usado pela simulação' : 'Ver previsão real agora'}</button>
        </div>
      </div>
      {loading && !w ? <Loading /> : !w ? <Empty text="Sem dados." /> : (
        <>
          <Alert kind={w.kind === 'real' ? 'ok' : 'info'}>
            <b>{w.kind === 'real' ? `Dados reais: ${w.source}` : `Clima simulado: ${w.source}`}</b>{w.aviso ? ` — ${w.aviso}` : ''}
            {real && w.usado_pela_simulacao === false && ' Esta previsão real não está sendo usada pela simulação, porque o tempo está acelerado.'}
          </Alert>
          <div className="grid g4">
            <Card flat><div className="small muted"><PiThermometer /> Temperatura ({w.current.kind})</div><b style={{ fontSize: '1.6rem' }}>{fmt.n(w.current.temperature_c, 1)} °C</b></Card>
            <Card flat><div className="small muted"><PiCloudRain /> Chuva agora</div><b style={{ fontSize: '1.6rem' }}>{fmt.n(w.current.rain_mm, 1)} mm</b></Card>
            <Card flat><div className="small muted">Umidade do ar</div><b style={{ fontSize: '1.6rem' }}>{fmt.pct(w.current.humidity_pct, 0)}</b></Card>
            <Card flat><div className="small muted"><PiWind /> Vento</div><b style={{ fontSize: '1.6rem' }}>{fmt.n(w.current.wind_kmh, 0)} km/h</b></Card>
          </div>
          {w.alerts?.length > 0 && <Card title="Alertas">{w.alerts.map((a: any, i: number) => <Alert key={i} kind="warn"><PiWarning /> {fmt.date(a.date + 'T12:00:00')}: {a.text}<div className="tiny muted">{a.origem}</div></Alert>)}</Card>}
          <Card title="Previsão e histórico (14 dias)">
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))' }}>
              {w.daily.map((d: any) => (
                <div key={d.date} className="card flat" style={{ padding: 10, textAlign: 'center' }}>
                  <div className="small"><b>{new Date(d.date + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</b></div>
                  <Badge k={d.kind}>{d.kind === 'historico_modelo' ? 'histórico (modelo)' : d.kind === 'previsao' ? 'previsão' : 'simulado'}</Badge>
                  <div style={{ marginTop: 6 }}>{fmt.n(d.tmax, 0)}° / {fmt.n(d.tmin, 0)}°</div>
                  <div className="small" style={{ color: 'var(--azul)' }}><PiCloudRain /> {fmt.n(d.rain_mm, 1)} mm{d.rain_prob != null ? ` · ${d.rain_prob}%` : ''}</div>
                  <div className="tiny muted">vento até {fmt.n(d.wind_max_kmh, 0)} km/h{d.radiation_mj ? ` · ${fmt.n(d.radiation_mj, 0)} MJ/m²` : ''}</div>
                </div>
              ))}
            </div>
          </Card>
          <div className="grid g2">
            <Card title="Precipitação diária (mm)"><BarChart data={w.daily.map((d: any) => ({ label: d.date.slice(8, 10) + '/' + d.date.slice(5, 7), value: d.rain_mm, color: d.kind === 'historico_modelo' ? 'var(--terra-claro)' : 'var(--azul)' }))} format={(v) => fmt.n(v, 0)} /></Card>
            {w.umidade_solo_estimada ? (
              <Card title="Umidade do solo estimada"><BarChart data={w.umidade_solo_estimada.talhoes.map((t: any) => ({ label: t.name, value: t.moisture, color: t.moisture < 35 ? 'var(--laranja)' : 'var(--verde)' }))} format={(v) => `${fmt.n(v, 0)}%`} />
                <div className="tiny muted">{w.umidade_solo_estimada.origem} (% da água disponível no perfil).</div></Card>
            ) : <Card title="Próximas 24 h"><BarChart data={w.hourly_next24.filter((_: any, i: number) => i % 2 === 0).map((h: any) => ({ label: h.time.slice(11, 16), value: h.rain_mm, color: 'var(--azul)' }))} format={(v) => fmt.n(v, 1)} /></Card>}
          </div>
          <div className="tiny muted">O clima influencia as operações: chuva acima do limite pausa operações de campo, vento forte bloqueia pulverizações e secas reduzem a produtividade. Observações oficiais de estações (INMET) e alertas oficiais dependem de integração futura.</div>
        </>
      )}
    </div>
  );
}

export function NotificationsPage() {
  const { setUnread } = useApp();
  const { data, reload } = useApi<any[]>('/api/notifications', [], ['notification']);
  if (!data) return <Loading />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiBell /> Notificações</h1></div>
        <div className="row">
          <PushToggle compact />
          <button className="btn" onClick={async () => { await api('/api/notifications/read', { body: {} }); setUnread(0); reload(); }}>Marcar todas como lidas</button>
        </div></div>
      <Card>
        {!data.length ? <Empty text="Nenhuma notificação." /> : data.map((n) => (
          <div key={n.id} className="list-item" style={{ opacity: n.read_at ? 0.65 : 1 }}>
            <Badge k={n.severity}>{n.severity}</Badge>
            <div style={{ flex: 1 }}><b>{n.title}</b>{n.body && <div className="small muted">{n.body}</div>}
              {n.data?.imagem && <img src={mediaSrc(n.data.imagem)} alt="" style={{ maxWidth: '100%', maxHeight: 180, borderRadius: 8, marginTop: 6 }} />}
              <div className="tiny muted">{fmt.dateTime(n.created_at)}{n.org ? ` · ${n.org}` : ''}</div></div>
            {n.data?.url && n.data?.botao ? <button className="btn sm" onClick={() => openLink(n.data.url)}>{n.data.botao}</button>
              : n.link && <a className="small" href={`#${n.link}`}>abrir</a>}
          </div>
        ))}
      </Card>
      <div className="tiny muted">Com as notificações push ativas neste aparelho, os avisos chegam mesmo com o app fechado (no iPhone, com o app adicionado à Tela de Início).</div>
    </div>
  );
}

export { Sparkline };
