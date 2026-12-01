import { useState } from 'react';
import { PiBuildings, PiTruck, PiUserPlus } from 'react-icons/pi';
import { api, fmt, label, newKey, useAction, useApi, useApp } from '../lib';
import { Badge, Bar, Card, Empty, Field, Loading, Modal, Stat } from '../ui';

export function CarrierPage() {
  const { org } = useApp();
  const { data, reload } = useApi<any>(org ? `/api/carrier/${org.id}` : null, [org?.id], ['freight_updated', 'telemetry']);
  const { data: live } = useApi<any[]>(org ? `/api/telemetry/live?org_id=${org.id}` : null, [org?.id], ['telemetry']);
  const { data: cfgs } = useApi<any[]>('/api/vehicle-configs');
  const { run, busy } = useAction();
  const [addDriver, setAddDriver] = useState(false);
  const [buy, setBuy] = useState(false);
  const [f, setF] = useState({ email: '', pct: '25', config: 'bitrem_7e', trailer: 'graneleira', key: newKey() });
  if (!org || org.type !== 'transportadora') return <Empty text="Selecione uma transportadora." />;
  if (!data) return <Loading />;
  const revenue = data.vehicles.reduce((s: number, v: any) => s + v.revenue_cents, 0);
  const profit = data.vehicles.reduce((s: number, v: any) => s + v.profit_cents, 0);
  const manager = ['gestor', 'proprietario'].includes(org.role);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiBuildings /> {org.name}</h1><p>Frota, motoristas, comissões e resultado por caminhão.</p></div>
        {manager && <div className="row"><button className="btn ghost" onClick={() => setAddDriver(true)}><PiUserPlus /> Vincular motorista</button><button className="btn" onClick={() => setBuy(true)}><PiTruck /> Comprar caminhão</button></div>}</div>
      <div className="grid g4">
        <Stat icon={<PiTruck />} label="Frota" value={data.vehicles.length} sub={`${data.vehicles.filter((v: any) => v.active_load).length} em operação`} />
        <Stat icon={<PiTruck />} label="Motoristas" value={data.drivers.length} sub={`${live?.length ?? 0} com telemetria recente`} tone="blue" />
        <Stat icon={<PiTruck />} label="Receita de fretes" value={fmt.onc(revenue)} sub="após penalidades" tone="gold" />
        <Stat icon={<PiTruck />} label="Lucro estimado" value={fmt.onc(profit)} sub={`custo estimado ${fmt.n(data.custo_km_estimado, 2)} ONC/km`} tone="earth" />
      </div>
      <Card title="Caminhões">
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Placa</th><th>Conjunto</th><th className="right">Capacidade</th><th>Motorista</th><th>Situação</th><th className="right">Receita</th><th className="right">Lucro (est.)</th><th>Conservação</th></tr></thead>
          <tbody>{data.vehicles.map((v: any) => (
            <tr key={v.id}><td className="mono">{v.plate}</td><td className="small">{v.model}<div className="tiny muted">{label(v.trailer_type)} · {fmt.n(v.odometer_km, 0)} km</div></td>
              <td className="right">{fmt.t(v.capacity_kg)}</td>
              <td>{manager ? (
                <select className="input" style={{ minWidth: 150 }} value={v.assigned_driver_id ?? ''} disabled={busy} onChange={async (e) => { if (await run(() => api(`/api/vehicles/${v.id}`, { method: 'PUT', body: { assigned_driver_id: e.target.value || null } }), 'Motorista atribuído')) reload(); }}>
                  <option value="">Qualquer motorista</option>{data.drivers.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>) : v.assigned_driver ?? '—'}</td>
              <td>{v.active_load ? <a href={`#/cargas/${v.active_load.id}`}><Badge k={v.active_load.status}>{v.active_load.code}</Badge></a> : <Badge k={v.status} />}</td>
              <td className="right">{fmt.onc(v.revenue_cents)}</td><td className="right" style={{ color: v.profit_cents >= 0 ? 'var(--verde)' : 'var(--vermelho)' }}>{fmt.onc(v.profit_cents)}</td>
              <td style={{ minWidth: 90 }}><Bar pct={v.condition_pct} /></td></tr>
          ))}</tbody>
        </table></div>
      </Card>
      <div className="grid g2">
        <Card title="Motoristas e comissões">
          {!data.drivers.length ? <div className="muted small">Nenhum motorista vinculado.</div> : data.drivers.map((d: any) => (
            <div key={d.id} className="list-item"><div style={{ flex: 1 }}><b>{d.name}</b><div className="small muted">{d.deliveries} entregas · {fmt.n(d.tons, 1)} t · avaria média {fmt.pct(d.avg_damage)} · empresa {fmt.onc(d.company_net_cents)} · comissões {fmt.onc(d.commission_cents)}</div></div>
              {manager ? <input className="input" style={{ width: 80 }} defaultValue={d.commission_pct} aria-label="Comissão %" onBlur={async (e) => { if (Number(e.target.value) !== d.commission_pct && await run(() => api(`/api/carrier/${org.id}/drivers/${d.id}`, { method: 'PUT', body: { commission_pct: Number(e.target.value) } }), 'Comissão atualizada')) reload(); }} /> : <b>{d.commission_pct}%</b>}
            </div>
          ))}
        </Card>
        <Card title="Acompanhamento ao vivo">
          {!live?.length ? <div className="muted small">Nenhum motorista com telemetria nos últimos 30 minutos.</div> : live.map((l: any) => (
            <div key={l.user_id} className="list-item"><span className="live-dot" style={{ marginTop: 6 }} /><div style={{ flex: 1 }}><b>{l.name}</b>
              <div className="small muted">{l.state ? `${l.state.speed_kmh} km/h · ${fmt.n(l.state.fuel_l)} L` : 'sem estado'}{l.job ? ` · ${l.job.cargo}: ${l.job.source_city} → ${l.job.destination_city}` : ''}</div></div>
              {l.load && <Badge k={l.load.status}>{l.load.code}</Badge>}</div>
          ))}
        </Card>
      </div>
      <Card title="Cargas da empresa">
        {!data.loads.length ? <div className="muted small">Sem cargas.</div> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Carga</th><th>Motorista</th><th>Produto</th><th>Rota</th><th>Situação</th><th className="right">Líquido</th><th className="right">Comissão</th></tr></thead>
            <tbody>{data.loads.map((l: any) => <tr key={l.id}><td className="mono"><a href={`#/cargas/${l.id}`}>{l.code}</a></td><td>{l.driver}<div className="tiny muted">{l.plate}</div></td><td>{l.product}</td><td className="small">{l.origin} → {l.destination}</td>
              <td><Badge k={l.status} /></td><td className="right">{fmt.onc(l.net_payment_cents)}</td><td className="right">{fmt.onc(l.commission_cents)}</td></tr>)}</tbody></table></div>
        )}
      </Card>
      {addDriver && (
        <Modal title="Vincular motorista" onClose={() => setAddDriver(false)}>
          <div className="form-grid"><Field label="E-mail do motorista (já cadastrado)"><input className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
            <Field label="Comissão (%)"><input className="input" value={f.pct} onChange={(e) => setF({ ...f, pct: e.target.value })} /></Field></div>
          <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await run(() => api(`/api/carrier/${org.id}/drivers`, { body: { email: f.email, commission_pct: Number(f.pct) } }), (r: any) => `${r.name} vinculado`)) { setAddDriver(false); reload(); } }}>Vincular</button>
        </Modal>
      )}
      {buy && (
        <Modal title="Comprar caminhão para a frota" onClose={() => setBuy(false)}>
          <div className="form-grid">
            <Field label="Configuração"><select className="input" value={f.config} onChange={(e) => setF({ ...f, config: e.target.value })}>{cfgs?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
            <Field label="Carreta"><select className="input" value={f.trailer} onChange={(e) => setF({ ...f, trailer: e.target.value })}>{['graneleira', 'basculante', 'tanque', 'bau', 'sider', 'prancha'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
          </div>
          <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await run(() => api('/api/vehicles/buy', { body: { owner_org_id: org.id, config_code: f.config, trailer_type: f.trailer, request_key: f.key } }), (v: any) => `Caminhão ${v.plate} adicionado à frota`)) { setBuy(false); setF({ ...f, key: newKey() }); reload(); } }}>Comprar</button>
        </Modal>
      )}
    </div>
  );
}
