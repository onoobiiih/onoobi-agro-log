import { useEffect, useState } from 'react';
import { PiDrop, PiFan, PiThermometer, PiWarehouse } from 'react-icons/pi';
import { api, fmt, label, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, BarChart, Card, Empty, Kv, Loading, SiloGraphic, Stat } from '../ui';
import { notice } from '../confirm';

const unitOf = (f: any) => (f.capacity_unit === 'L' ? 'L' : 'kg');
const showQty = (v: number, f: any) => (unitOf(f) === 'L' ? `${fmt.n(v)} L` : fmt.t(v, 1));

export function StoragePage() {
  const { org } = useApp();
  const { data } = useApi<any[]>(org ? `/api/facilities?org_id=${org.id}` : null, [org?.id], ['stock_updated', 'tick', 'freight_updated']);
  if (!org) return <Empty text="Selecione uma organização." />;
  if (!data) return <Loading />;
  const storages = data.filter((f) => !['fabrica', 'patio'].includes(f.type));
  const silos = storages.filter((f) => ['silo', 'armazem'].includes(f.type));
  const cap = silos.reduce((s, f) => s + f.capacity, 0), used = silos.reduce((s, f) => s + f.used, 0);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiWarehouse /> Silos e armazéns</h1><p>{org.name} · cores: verde disponível, amarelo atenção, laranja próximo do limite, vermelho cheio ou condição crítica.</p></div></div>
      <div className="grid g4">
        <Stat icon={<PiWarehouse />} label="Capacidade de grãos" value={fmt.t(cap, 0)} sub={`${silos.length} silos/armazéns`} />
        <Stat icon={<PiWarehouse />} label="Armazenado" value={fmt.t(used, 0)} sub={fmt.pct(cap ? (used / cap) * 100 : 0)} tone="gold" />
        <Stat icon={<PiWarehouse />} label="Espaço livre" value={fmt.t(cap - used, 0)} sub="descontando o que já está armazenado" tone="earth" />
        <Stat icon={<PiWarehouse />} label="Entregas agendadas" value={fmt.t(silos.reduce((s, f) => s + f.inbound, 0), 0)} sub="fretes a caminho" tone="blue" />
      </div>
      <div className="grid auto">
        {storages.map((f) => (
          <a key={f.id} href={`#/silos/${f.id}`} className="card silo-card" style={{ color: 'inherit' }}>
            <SiloGraphic pct={f.occupancy_pct} color={f.color} product={f.product_name ?? f.products[0]?.product} type={f.type} reservedPct={f.capacity ? (f.reserved / f.capacity) * 100 : 0} />
            <b>{f.name}</b>
            <div className="small muted">{label(f.type)} · {f.product_name ?? (f.products.length ? f.products.map((p: any) => p.product).slice(0, 2).join(', ') : 'vazio')}</div>
            <div className="small">{showQty(f.used, f)} de {showQty(f.capacity, f)}</div>
            <div className="row" style={{ justifyContent: 'center', marginTop: 4 }}>
              {f.critical && <Badge k="critico">atenção</Badge>}{f.has_dryer && <Badge tone="earth">secador</Badge>}{f.aeration_on && <Badge tone="blue">aeração</Badge>}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}

export function FacilityDetailPage({ id }: { id: string }) {
  const { data: f, reload } = useApi<any>(`/api/facilities/${id}`, [id], ['stock_updated', 'freight_updated', 'tick']);
  const { run, busy } = useAction();
  if (!f) return <Loading />;
  const process = async (lotId: string, action: string) => {
    const r = await run(() => api(`/api/lots/${lotId}/process`, { body: { action } }));
    if (r) { notice(`${label(action)} concluída: perda de ${fmt.n(r.perda, 1)} kg, custo ${fmt.onc(r.custo_cents)}, qualidade ${r.qualidade}.`); reload(); }
  };
  const reservedPct = f.capacity ? (f.reserved / f.capacity) * 100 : 0;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1>{f.name}</h1><p>{label(f.type)} · {f.city}/{f.uf} · {f.org_name}</p></div>
        <div className="row"><Badge k={f.status === 'operando' ? 'disponivel' : 'cancelado'}>{f.status}</Badge>{f.critical && <Badge k="critico">condição crítica</Badge>}</div></div>
      <FacilityYard id={id} />
      <div className="grid g3">
        <Card><SiloGraphic pct={f.occupancy_pct} color={f.color} product={f.product_name} type={f.type} reservedPct={reservedPct} />
          <div className="tiny muted" style={{ textAlign: 'center' }}>Faixa dourada: quantidade reservada para contratos/fretes</div></Card>
        <Card title="Ocupação">
          <Kv items={[['Capacidade máxima', showQty(f.capacity, f)], ['Armazenado', showQty(f.used, f)], ['Ocupação', fmt.pct(f.occupancy_pct)],
                      ['Espaço disponível', showQty(f.free, f)], ['Livre após entregas agendadas', showQty(f.free_after_scheduled, f)],
                      ['Reservado (contratos)', showQty(f.reserved, f)], ['Disponível para venda', showQty(f.used - f.reserved, f)],
                      ['Produto', f.product_name ?? (f.single_product ? 'vazio' : 'vários')]]} />
        </Card>
        <Card title="Condições e operação">
          <Kv items={[[<><PiThermometer /> Temperatura</>, `${fmt.n(f.temperature_c, 1)} °C`], [<><PiDrop /> Umidade máx. dos lotes</>, fmt.pct(f.max_moisture)],
                      ['Recebido hoje', `${fmt.t(f.today.received)}${f.daily_in_capacity ? ` de ${fmt.t(f.daily_in_capacity, 0)}/dia` : ''}`],
                      ['Expedido hoje', `${fmt.t(f.today.shipped)}${f.daily_out_capacity ? ` de ${fmt.t(f.daily_out_capacity, 0)}/dia` : ''}`],
                      ['Equipamentos', [f.has_dryer && 'secador', f.has_cleaner && 'pré-limpeza', f.has_aeration && 'aeração'].filter(Boolean).join(', ') || '—']]} />
          {f.has_aeration && (
            <button className="btn ghost" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await run(() => api(`/api/facilities/${id}/aeration`, { body: { on: !f.aeration_on } }), f.aeration_on ? 'Aeração desligada' : 'Aeração ligada')) reload(); }}>
              <PiFan /> {f.aeration_on ? 'Desligar aeração' : 'Ligar aeração'}
            </button>
          )}
        </Card>
      </div>
      <Card title={`Lotes (${f.lots.length})`}>
        {!f.lots.length ? <div className="muted small">Unidade vazia.</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Lote</th><th>Produto</th><th className="right">Quantidade</th><th className="right">Reservado</th><th className="right">Umidade</th><th className="right">Impureza</th><th>Qualidade</th><th>Entrada · origem</th><th>Beneficiamento</th></tr></thead>
            <tbody>{f.lots.map((l: any) => (
              <tr key={l.id}>
                <td className="mono small">{l.lot_code}</td><td>{l.product}</td><td className="right">{fmt.qty(l.quantity, l.unit)}</td><td className="right">{fmt.qty(l.reserved, l.unit)}</td>
                <td className="right" style={{ color: l.moisture_std && l.moisture_pct > l.moisture_std ? 'var(--laranja)' : undefined }}>{fmt.pct(l.moisture_pct)}</td>
                <td className="right">{fmt.pct(l.impurity_pct)}</td><td><Badge k={l.quality === 'A' ? 'disponivel' : l.quality === 'fora_padrao' ? 'critico' : 'alerta'}>{l.quality === 'fora_padrao' ? 'fora do padrão' : `Tipo ${l.quality}`}</Badge></td>
                <td className="small">{fmt.date(l.entered_sim)}<div className="tiny muted">{l.origin_org ?? l.origin_text}</div></td>
                <td><div className="row" style={{ gap: 4 }}>
                  {f.has_dryer && l.moisture_std && l.moisture_pct > l.moisture_std && <button className="btn sm gold" disabled={busy} onClick={() => process(l.id, 'secagem')}>Secar</button>}
                  {f.has_cleaner && l.impurity_std && l.impurity_pct > l.impurity_std && <button className="btn sm ghost" disabled={busy} onClick={() => process(l.id, 'limpeza')}>Limpar</button>}
                  <button className="btn sm ghost" disabled={busy} onClick={() => process(l.id, 'classificacao')}>Classificar</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <div className="tiny muted" style={{ marginTop: 8 }}>Secagem: quebra = Q × (Ui − Uf) / (100 − Uf) + quebra técnica configurável. Grão úmido e quente perde qualidade com o tempo; ligue a aeração.</div>
      </Card>
      <div className="grid g2">
        <Card title="Fila de carga e descarga">
          {!f.queue.length ? <div className="muted small">Sem caminhões na fila.</div> : f.queue.map((q: any) => (
            <div key={q.id} className="list-item"><div style={{ flex: 1 }}><b>{q.code}</b> · {q.driver} ({q.plate})<div className="small muted">{q.direction} · {fmt.qty(q.quantity, 'kg')}</div></div><Badge k={q.status} /></div>
          ))}
        </Card>
        <Card title="Movimentação diária (saldo)"><BarChart data={[...f.history].reverse().map((h: any) => ({ label: fmt.date(h.day).slice(0, 5), value: h.delta / 1000, color: h.delta >= 0 ? 'var(--verde)' : 'var(--laranja)' }))} format={(v) => `${fmt.n(v, 1)} t`} /></Card>
      </div>
      <Card title="Histórico de movimentações">
        <div className="table-wrap"><table className="table"><thead><tr><th>Data</th><th>Tipo</th><th>Produto</th><th className="right">Quantidade</th><th>Observação</th></tr></thead>
          <tbody>{f.movements.map((m: any) => <tr key={m.id}><td className="small">{fmt.dateTime(m.sim_at)}</td><td><Badge tone={m.delta >= 0 ? 'green' : 'orange'}>{label(m.kind)}</Badge></td><td>{m.product}</td>
            <td className="right" style={{ color: m.delta >= 0 ? 'var(--verde)' : 'var(--laranja)' }}>{m.delta >= 0 ? '+' : ''}{fmt.qty(m.delta, m.unit)}</td><td className="small muted">{m.note}{m.lot_code ? ` · ${m.lot_code}` : ''}</td></tr>)}</tbody></table></div>
      </Card>
      <Alert kind="info">O banco de dados impede descargas acima da capacidade: caminhões ficam “aguardando descarregamento” até haver espaço.</Alert>
    </div>
  );
}

export function StockPage() {
  const { org } = useApp();
  const { data } = useApi<any[]>(org ? `/api/stock?org_id=${org.id}` : null, [org?.id], ['stock_updated', 'tick']);
  if (!org) return <Empty text="Selecione uma organização." />;
  if (!data) return <Loading />;
  const total = data.reduce((s, p) => s + p.quantity * p.price, 0);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1>Estoque</h1><p>{org.name} · valor estimado pelo preço virtual vigente: <b>{fmt.oncValue(total)}</b></p></div><a className="btn" href="#/comercio">Comprar insumos</a></div>
      <Card>
        {!data.length ? <Empty text="Sem estoque." /> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Produto</th><th>Categoria</th><th className="right">Quantidade</th><th className="right">Reservado</th><th className="right">Disponível</th><th className="right">Valor (ONC)</th><th>Onde</th></tr></thead>
            <tbody>{data.map((p) => <tr key={p.product_id}><td><b>{p.name}</b></td><td><Badge tone="earth">{label(p.category)}</Badge></td><td className="right">{fmt.qty(p.quantity, p.unit)}</td>
              <td className="right">{fmt.qty(p.reserved, p.unit)}</td><td className="right">{fmt.qty(p.available, p.unit)}</td><td className="right">{fmt.n(p.quantity * p.price, 2)}</td>
              <td className="small">{p.where_stored.map((w: any) => <a key={w.facility_id} href={`#/silos/${w.facility_id}`} style={{ display: 'block' }}>{w.facility}</a>)}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}

/** Fila do pátio da instalação (carga e descarga, tempo real). */
function FacilityYard({ id }: { id: string }) {
  const { data, reload } = useApi<any>(`/api/facilities/${id}/yard`, [id], ['yard']);
  const { run, busy } = useAction();
  const [, setT] = useState(0);
  useEffect(() => { const i = setInterval(() => setT((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  useEffect(() => { const i = setInterval(reload, 8000); return () => clearInterval(i); }, [reload]);
  if (!data) return null;
  const active = data.queue.filter((q: any) => q.status !== 'concluido');
  const left = (q: any) => Math.max(0, Math.round((new Date(q.ends_at).getTime() - Date.now()) / 1000));
  return (
    <Card title="Pátio: fila de carga e descarga" actions={<span className="small muted">{data.facility.docks_out} bica(s) · {data.facility.docks_in} moega(s)</span>}>
      {!active.length ? <div className="small muted">Nenhum caminhão no pátio agora.</div> : active.map((q: any) => (
        <div key={q.id} className="list-item"><Badge k={q.status} /><div style={{ flex: 1 }}><b>{q.driver}</b> <span className="mono small">{q.plate}</span>
          <div className="small muted">{q.kind === 'carga' ? 'Carregamento' : 'Descarga'} · carga <a href={`#/cargas/${q.load_id}`}>{q.code}</a>{q.note ? ` · ${q.note}` : ''}</div></div>
          {q.status === 'em_servico' && <span className="mono small">{Math.floor(left(q) / 60)}:{String(left(q) % 60).padStart(2, '0')}</span>}</div>
      ))}
      <div className="row" style={{ marginTop: 8 }}>
        <span className="small muted">Mais docas reduzem a fila:</span>
        <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/facilities/${id}/docks`, { method: 'PUT', body: { docks_out: Math.min(20, data.facility.docks_out + 1), docks_in: data.facility.docks_in } }), 'Bica adicionada')) reload(); }}>+1 bica</button>
        <button className="btn ghost sm" disabled={busy || data.facility.docks_out <= 1} onClick={async () => { if (await run(() => api(`/api/facilities/${id}/docks`, { method: 'PUT', body: { docks_out: data.facility.docks_out - 1, docks_in: data.facility.docks_in } }), 'Bica removida')) reload(); }}>−1 bica</button>
      </div>
    </Card>
  );
}
