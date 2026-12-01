import { useState } from 'react';
import { PiFactory } from 'react-icons/pi';
import { api, fmt, label, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Bar, Card, Empty, Field, Loading, Modal } from '../ui';

export function IndustryPage() {
  const { org } = useApp();
  const { data, reload } = useApi<any>(org ? `/api/industry/${org.id}` : null, [org?.id], ['industry_updated', 'tick']);
  const { data: facs } = useApi<any[]>(org ? `/api/facilities?org_id=${org.id}` : null, [org?.id]);
  const { run, busy } = useAction();
  const [start, setStart] = useState<any>(null);
  const [form, setForm] = useState({ batches: '50', input: '', output: '' });
  if (!org) return <Empty text="Selecione uma organização." />;
  if (!data) return <Loading />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiFactory /> Indústrias</h1><p>Receitas configuráveis transformam matérias-primas em novos produtos. Sem matéria-prima, a produção para e gera uma solicitação de abastecimento.</p></div></div>
      {data.supply_requests.filter((s: any) => s.status === 'aberta').map((s: any) => (
        <Alert key={s.id} kind="error"><b>Falta de {s.product}</b> em {s.facility}: precisa de {fmt.qty(s.qty_needed, s.unit)}. {s.reason}. <a href="#/comercio">Comprar</a> ou <a href="#/fretes/novo">solicitar transferência</a>.</Alert>
      ))}
      <Card title="Ordens de produção">
        {!data.orders.length ? <div className="muted small">Nenhuma ordem.</div> : data.orders.map((o: any) => (
          <div key={o.id} className="list-item">
            <div style={{ flex: 1 }}>
              <div className="row between"><b>{o.recipe}</b><Badge k={o.status} /></div>
              <Bar pct={((o.batches_done + o.batch_progress_h / o.batch_hours) / o.batches_total) * 100} color="var(--dourado)" />
              <div className="small muted">{o.code} · {o.batches_done}/{o.batches_total} bateladas · produzido {fmt.qty(o.produced_qty, o.unit)} de {o.output} · custo {fmt.onc(o.cost_cents)} · {o.input_facility} → {o.output_facility}</div>
              {o.status_reason && <div className="small" style={{ color: 'var(--vermelho)' }}>{o.status_reason}</div>}
            </div>
            {['em_producao', 'parada_falta_materia_prima', 'parada_capacidade'].includes(o.status) && <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/production-orders/${o.id}/cancel`, { body: {} }), 'Ordem cancelada')) reload(); }}>Cancelar</button>}
          </div>
        ))}
      </Card>
      {data.factories.map((fac: any) => (
        <Card key={fac.id} title={fac.name} actions={<Badge k={fac.status === 'operando' ? 'disponivel' : 'cancelado'}>{fac.status}</Badge>}>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Receita</th><th>Matérias-primas (por batelada)</th><th>Produto e subprodutos</th><th className="right">Tempo</th><th className="right">Custo</th><th className="right">Margem estimada</th><th /></tr></thead>
            <tbody>{data.recipes.filter((r: any) => r.factory_id === fac.id).map((r: any) => {
              const inCost = (r.inputs ?? []).reduce((s: number, i: any) => s + i.qty * i.price, 0) + r.cost_cents / 100;
              const outVal = r.output_qty * (1 - r.loss_pct / 100) * r.output_price;
              return (
                <tr key={r.id}><td><b>{r.name}</b><div className="tiny muted">perdas {fmt.pct(r.loss_pct)} · {fmt.n(r.energy_kwh, 0)} kWh · até {r.max_batches_day}/dia</div></td>
                  <td className="small">{(r.inputs ?? []).map((i: any) => <div key={i.product_id}>{fmt.qty(i.qty, i.unit)} {i.name}</div>)}</td>
                  <td className="small"><b>{fmt.qty(r.output_qty, r.output_unit)} {r.output}</b>{(r.byproducts ?? []).map((b: any) => <div key={b.product_id} className="muted">+ {fmt.qty(b.qty, b.unit)} {b.name}</div>)}</td>
                  <td className="right">{fmt.n(r.batch_hours, 2)} h</td><td className="right">{fmt.onc(r.cost_cents)}</td>
                  <td className="right" style={{ color: outVal - inCost >= 0 ? 'var(--verde)' : 'var(--vermelho)' }}>{fmt.oncValue(outVal - inCost)}</td>
                  <td><button className="btn sm" onClick={() => setStart(r)}>Produzir</button></td></tr>
              );
            })}</tbody>
          </table></div>
        </Card>
      ))}
      {start && (
        <Modal title={`Produzir: ${start.name}`} onClose={() => setStart(null)}>
          <div className="form-grid">
            <Field label="Bateladas"><input className="input" value={form.batches} onChange={(e) => setForm({ ...form, batches: e.target.value })} /></Field>
            <Field label="Estoque de matéria-prima"><select className="input" value={form.input} onChange={(e) => setForm({ ...form, input: e.target.value })}><option value="">Selecione…</option>{facs?.filter((f) => !['fabrica', 'patio'].includes(f.type)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
            <Field label="Estoque de produto final"><select className="input" value={form.output} onChange={(e) => setForm({ ...form, output: e.target.value })}><option value="">Selecione…</option>{facs?.filter((f) => !['fabrica', 'patio', 'silo'].includes(f.type)).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
          </div>
          <p className="small muted">A produção consome os estoques a cada batelada, inclusive com os usuários offline.</p>
          <button className="btn" disabled={busy || !form.input || !form.output} onClick={async () => {
            if (await run(() => api('/api/production-orders', { body: { recipe_id: start.id, batches: Number(form.batches), input_facility_id: form.input, output_facility_id: form.output } }), (p: any) => `Ordem ${p.code} iniciada`)) { setStart(null); reload(); }
          }}>Iniciar produção</button>
        </Modal>
      )}
      <div className="tiny muted">Os produtos industrializados geram novos fretes ao serem vendidos ou transferidos ({label('fazenda')}, distribuidores e compradores).</div>
    </div>
  );
}
