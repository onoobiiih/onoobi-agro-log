import { useEffect, useState } from 'react';
import { PiFileText, PiMapTrifold } from 'react-icons/pi';
import { PiGasPump, PiGauge, PiLinkSimple, PiPackage, PiPlugsConnected, PiSteeringWheel, PiTrash, PiTruck, PiWarning } from 'react-icons/pi';
import { api, DEMO, fmt, label, newKey, useAction, useApi, useApp } from '../lib';
import { GameRouteMap } from '../maps';
import { YardPanel } from '../yard';
import { Alert, Badge, Bar, Card, Empty, Field, Kv, Loading, Modal, Stat, Stepper } from '../ui';
import { askConfirm, notice } from '../confirm';

const NEXT: Record<string, [string, string][]> = {
  frete_reservado: [['aguardando_carregamento', 'Cheguei para carregar'], ['em_carregamento', 'Iniciar carregamento']],
  aguardando_carregamento: [['em_carregamento', 'Iniciar carregamento']],
  em_carregamento: [['em_transito', 'Carregado — iniciar viagem']],
  em_transito: [['em_descanso', 'Parar para descanso'], ['aguardando_descarregamento', 'Cheguei ao destino']],
  em_descanso: [['em_transito', 'Retomar viagem']],
  em_fiscalizacao: [['em_transito', 'Liberado na fiscalização']],
  aguardando_descarregamento: [['em_descarregamento', 'Iniciar descarga']],
};

function LiveTelemetry({ tel, onRefresh }: { tel: any; onRefresh: () => void }) {
  const { lastEvent, me } = useApp();
  const [live, setLive] = useState<any>(null);
  useEffect(() => {
    if (lastEvent?.type === 'telemetry' && lastEvent.user_id === me?.id) { setLive(lastEvent); if (lastEvent.load?.status !== live?.load?.status) onRefresh(); }
  }, [lastEvent]);
  const s = live?.state ?? tel?.state;
  const online = live ? true : tel?.online;
  if (!s) return <Empty text="Nenhum dado de telemetria ainda. Instale o plugin, abra o ONOOBI CONNECT e vincule seu PC." icon={<PiPlugsConnected />} />;
  const over = s.limit_kmh > 0 && s.speed_kmh > s.limit_kmh * 1.1 + 2;
  const fuelPct = s.fuel_capacity_l ? (s.fuel_l / s.fuel_capacity_l) * 100 : null;
  return (
    <div className="stack">
      <div className="row"><span className="live-dot" style={online ? {} : { background: '#999', animation: 'none' }} /><b>{online ? 'Ao vivo' : 'Offline'}</b>
        {(live?.paused ?? tel?.paused) && <Badge tone="earth">jogo pausado</Badge>}<span className="tiny muted">{DEMO ? 'Simulada no navegador (demonstração) — não vem do jogo' : 'Dados verificados pela telemetria do jogo'}</span></div>
      <div className="grid g4">
        <Stat icon={<PiGauge />} label="Velocidade" value={`${fmt.n(s.speed_kmh)} km/h`} sub={s.limit_kmh ? `limite ${fmt.n(s.limit_kmh)} km/h` : 'sem limite informado'} tone={over ? 'gold' : ''} />
        <Stat icon={<PiGasPump />} label="Combustível" value={`${fmt.n(s.fuel_l)} L`} sub={fuelPct != null ? `${fmt.pct(fuelPct, 0)} do tanque` : ''} tone="blue" />
        <Stat icon={<PiPackage />} label="Avaria da carga" value={fmt.pct(s.cargo_damage_pct)} sub={`reboque ${s.trailer?.connected ? 'engatado' : 'solto'}`} tone="earth" />
        <Stat icon={<PiTruck />} label="Odômetro" value={`${fmt.n(s.odometer_km, 0)} km`} sub={`viagem: ${fmt.n(live?.trip?.driven_km ?? tel?.trip?.drivenKm, 1)} km`} />
      </div>
      {over && <Alert kind="warn"><PiWarning /> Excesso de velocidade detectado pela telemetria.</Alert>}
      {(live?.trip?.flags ?? tel?.trip?.flags ?? []).length > 0 && <Alert kind="error">Inconsistências na viagem: {(live?.trip?.flags ?? tel?.trip?.flags).join(', ')}. A entrega pode ser retida para análise.</Alert>}
      {(live?.job ?? tel?.job) && <div className="small">Trabalho no jogo: <b>{(live?.job ?? tel?.job).cargo}</b> · {(live?.job ?? tel?.job).source_city} → {(live?.job ?? tel?.job).destination_city} · {fmt.t((live?.job ?? tel?.job).cargo_mass_kg)}</div>}
      <div className="tiny muted">Posição: x {fmt.n(s.position?.x, 0)} · z {fmt.n(s.position?.z, 0)} — {s.position?.sistema}</div>
    </div>
  );
}

function PairCard({ tel, reload }: { tel: any; reload: () => void }) {
  const { run, busy } = useAction();
  const [code, setCode] = useState('');
  return (
    <Card title={<h2><PiLinkSimple /> Vincular computador (ONOOBI CONNECT)</h2>}>
      <ol className="small" style={{ paddingLeft: 18, marginTop: 0 }}>
        <li>Copie o plugin <span className="mono">onoobi_telemetry.dll</span> para <span className="mono">bin/win_x64/plugins</span> do ETS2.</li>
        <li>Abra o ONOOBI CONNECT no PC: ele mostra um código de 8 caracteres.</li>
        <li>Digite o código abaixo. O segredo de assinatura fica só no seu PC.</li>
      </ol>
      <div className="row">
        <input className="input mono" style={{ maxWidth: 180, textTransform: 'uppercase' }} placeholder="ABCD-1234" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Código de pareamento" />
        <button className="btn" disabled={busy || code.replace(/[^a-z0-9]/gi, '').length !== 8} onClick={async () => {
          if (await run(() => api('/api/telemetry/pair', { body: { code } }), (r: any) => `Computador "${r.device_name}" vinculado`)) { setCode(''); setTimeout(reload, 4000); }
        }}>Vincular</button>
      </div>
      {tel?.devices?.length > 0 && (
        <table className="table" style={{ marginTop: 12 }}><tbody>
          {tel.devices.map((d: any) => (
            <tr key={d.id}><td>{d.name}<div className="tiny muted">visto {d.last_seen_at ? fmt.rel(d.last_seen_at) : 'nunca'} · plugin {d.plugin_version ?? '—'}</div></td>
              <td>{d.revoked_at ? <Badge k="cancelado">revogado</Badge> : <Badge k="ativo">ativo</Badge>}</td>
              <td className="right">{!d.revoked_at && <button className="icon-btn" aria-label="Revogar" onClick={async () => { if (await askConfirm('Revogar este computador?') && await run(() => api(`/api/telemetry/devices/${d.id}`, { method: 'DELETE' }), 'Dispositivo revogado')) reload(); }}><PiTrash /></button>}</td></tr>
          ))}
        </tbody></table>
      )}
    </Card>
  );
}

function BuyTruck({ onClose }: { onClose: () => void }) {
  const { reloadMe } = useApp();
  const { data: cfgs } = useApi<any[]>('/api/vehicle-configs');
  const { run, busy } = useAction();
  const [f, setF] = useState({ config_code: 'carreta_ls_6e', trailer_type: 'graneleira', key: newKey() });
  return (
    <Modal title="Comprar caminhão" onClose={onClose}>
      <div className="form-grid">
        <Field label="Configuração"><select className="input" value={f.config_code} onChange={(e) => setF({ ...f, config_code: e.target.value })}>{cfgs?.map((c) => <option key={c.code} value={c.code}>{c.name} — PBT {fmt.t(c.max_gross_kg, 1)}</option>)}</select></Field>
        <Field label="Carreta"><select className="input" value={f.trailer_type} onChange={(e) => setF({ ...f, trailer_type: e.target.value })}>{['graneleira', 'basculante', 'tanque', 'bau', 'sider', 'prancha'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
      </div>
      <p className="tiny muted">Preço virtual definido pelo administrador. PBTC de referência — confira a resolução CONTRAN vigente.</p>
      <button className="btn" disabled={busy} onClick={async () => { if (await run(() => api('/api/vehicles/buy', { body: { ...f, request_key: f.key } }), (v: any) => `Caminhão ${v.plate} comprado`)) { reloadMe(); onClose(); } }}>Comprar</button>
    </Modal>
  );
}

export function DriverPage() {
  const { me, reloadMe } = useApp();
  const { data: loads, reload } = useApi<any[]>('/api/loads/mine', [], ['load_updated', 'freight_updated']);
  const { data: tel, reload: reloadTel } = useApi<any>('/api/telemetry/me');
  const { run, busy } = useAction();
  const [buy, setBuy] = useState(false);
  const active0 = loads?.find((l) => !['entregue', 'cancelado'].includes(l.status));
  const yardInfo = useApi<any>(active0 ? `/api/loads/${active0.id}/yard` : null, [active0?.id]).data;
  if (!loads) return <Loading />;
  const active = active0;
  const history = loads.filter((l) => l !== active);
  const act = async (to: string) => { if (await run(() => api(`/api/loads/${active.id}/status`, { body: { to } }), `Situação: ${label(to)}`)) reload(); };
  const patio = yardInfo ? yardInfo.patio_ativo !== false : true;
  const inTrip = active && ['em_transito', 'em_descanso', 'em_fiscalizacao'].includes(active.status);
  const manual = patio ? (active?.status === 'em_fiscalizacao' ? NEXT.em_fiscalizacao : []) : NEXT[active?.status] ?? [];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiSteeringWheel /> Painel do motorista</h1><p>Saldo pessoal: <b>{fmt.onc(me?.balance_cents)}</b> · {me?.vehicles.length ?? 0} veículo(s)</p></div>
        <div className="row"><a className="btn" href="#/fretes">Procurar fretes</a><button className="btn ghost" onClick={() => setBuy(true)}>Comprar caminhão</button></div>
      </div>
      {active ? (
        <Card title={<div><span className="mono muted small">{active.code}</span><h2>{active.product}: {active.origin_city}/{active.origin_uf} → {active.dest_city}/{active.dest_uf}</h2></div>} actions={<Badge k={active.status} />}>
          <Stepper status={active.status} />
          <div className="grid g3" style={{ marginTop: 12 }}>
            <Kv items={[['Quantidade', fmt.qty(active.quantity, active.unit)], ['Peso', fmt.t(active.quantity * active.density)], ['Veículo', active.plate]]} />
            <Kv items={[['Origem', active.origin], ['Destino', active.destination], ['Distância', `${fmt.n(active.distance_km)} km (malha do app)`]]} />
            <Kv items={[['Prazo', fmt.dateTime(active.deadline_sim)], ['Frete', <a href={`#/fretes/${active.order_id}`}>{active.order_code}</a>],
                        ['Receita estimada', fmt.onc(active.quantity * active.density / 1000 * active.price_per_t_cents)]]} />
          </div>
          {patio && !inTrip && <div style={{ marginTop: 12 }}><YardPanel loadId={active.id} onChanged={() => { reload(); reloadMe(); }} /></div>}
          {inTrip && <div className="yard-status now" style={{ marginTop: 12 }}><div style={{ flex: 1 }}><b>Em viagem para {active.destination}.</b> O GPS fala as curvas, mostra postos e oficinas e leva você de volta à rota depois de um desvio.</div>
            <a className="btn gold" href="#/gps"><PiMapTrifold /> Abrir GPS</a></div>}
          <div className="row" style={{ marginTop: 14 }}>
            {manual.map(([to, l]) => <button key={to} className="btn ghost" disabled={busy} onClick={() => act(to)}>{l}</button>)}
            {(patio ? ['em_transito', 'em_descanso', 'em_fiscalizacao'] : ['em_transito', 'em_descanso', 'aguardando_descarregamento', 'em_descarregamento', 'em_fiscalizacao']).includes(active.status) && (
              <button className="btn gold" disabled={busy} onClick={async () => {
                if (!await askConfirm('Confirmar a entrega SEM telemetria? Ela ficará marcada como “declarada pelo motorista”.')) return;
                const r = await run(() => api(`/api/loads/${active.id}/deliver`, { body: {} }));
                if (r) { r.fila ? notice(r.mensagem) : r.ok ? notice(`Entrega concluída. Líquido: ${fmt.onc(r.liquido_cents)}`) : notice(String(r.motivo).replace(/^[A-Z_]+: /, '')); reload(); reloadMe(); }
              }}>Declarar entrega</button>
            )}
            <button className="btn danger" disabled={busy} onClick={async () => {
              const motivo = prompt('Motivo do cancelamento (pode gerar multa):');
              if (motivo != null && await run(() => api(`/api/loads/${active.id}/cancel`, { body: { motivo } }), 'Carga cancelada')) { reload(); reloadMe(); }
            }}>Cancelar carga</button>
            <a className="btn ghost" href={`#/cargas/${active.id}`}>Detalhes da carga</a>
            <a className="btn ghost" href="#/documentos"><PiFileText /> Documentos</a>
          </div>
          <div className="tiny muted" style={{ marginTop: 8 }}>{patio
            ? 'Com o ONOOBI CONNECT ativo: aceitar o trabalho no jogo coloca você na fila do pátio; depois de carregar e assinar, a viagem segue pela telemetria e a entrega no jogo leva à fila de descarga.'
            : 'Com o ONOOBI CONNECT ativo, as etapas mudam sozinhas: aceitar o trabalho no jogo coloca a carga em trânsito e entregar no jogo confirma a entrega.'}</div>
        </Card>
      ) : <Alert kind="info">Você não tem carga ativa. <a href="#/fretes">Reserve um frete</a> compatível com o seu conjunto.</Alert>}
      <Card title="Telemetria do Euro Truck Simulator 2"><LiveTelemetry tel={tel} onRefresh={() => { reload(); reloadTel(); }} /></Card>
      <div className="grid g2">
        <PairCard tel={tel} reload={reloadTel} />
        <Card title="Meus veículos">
          {!me?.vehicles.length ? <div className="muted small">Nenhum veículo. Compre um caminhão ou peça à transportadora.</div> : me.vehicles.map((v) => (
            <div key={v.id} className="list-item"><PiTruck style={{ fontSize: 26, color: 'var(--verde)' }} /><div style={{ flex: 1 }}><b>{v.plate}</b> · {v.model}<div className="small muted">{label(v.trailer_type)} · {fmt.t(v.capacity_kg)} de carga líquida</div></div><Badge k={v.status} /></div>
          ))}
        </Card>
      </div>
      <Card title="Histórico de cargas">
        {!history.length ? <div className="muted small">Sem histórico.</div> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Carga</th><th>Produto</th><th>Rota</th><th>Situação</th><th>Verificação</th><th className="right">Avaria</th><th className="right">Recebido</th></tr></thead>
            <tbody>{history.map((l) => <tr key={l.id}><td className="mono"><a href={`#/cargas/${l.id}`}>{l.code}</a></td><td>{l.product}</td><td className="small">{l.origin_city} → {l.dest_city}</td><td><Badge k={l.status} /></td><td><Badge k={l.verification_status} /></td><td className="right">{fmt.pct(l.damage_pct)}</td><td className="right">{fmt.onc(l.commission_cents ?? l.net_payment_cents)}</td></tr>)}</tbody></table></div>
        )}
      </Card>
      {buy && <BuyTruck onClose={() => setBuy(false)} />}
    </div>
  );
}

export function LoadDetailPage({ id }: { id: string }) {
  const { data: l } = useApi<any>(`/api/loads/${id}`, [id], ['telemetry', 'freight_updated']);
  const { data: ldocs } = useApi<any[]>(`/api/documents?load_id=${id}`, [id], ['documents', 'yard']);
  if (!l) return <Loading />;
  const v = l.verification ?? {};
  const docs = Object.entries(l.docs ?? {}).filter(([k]) => k !== 'aviso');
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><span className="mono muted">{l.code}</span><h1>{l.product}: {l.origin} → {l.destination}</h1><p>Motorista {l.driver} · {l.plate} ({l.brand} {l.model})</p></div>
        <div className="row"><Badge k={l.status} /><Badge k={l.verification_status} /></div></div>
      <Stepper status={l.status} />
      <div className="grid g2">
        <Card title="Pagamento e verificação">
          <Kv items={[['Frete bruto', fmt.onc(l.gross_payment_cents)], ['Penalidades (avaria/atraso)', fmt.onc(l.penalty_cents)], ['Líquido', fmt.onc(l.net_payment_cents)],
                      ['Comissão do motorista', fmt.onc(l.commission_cents)], ['Avaria da carga', `${fmt.pct(l.damage_pct)} ${l.damage_pct != null ? `(${v.avaliacao?.campos?.avaria_carga ?? 'declarado'})` : ''}`],
                      ['Distância percorrida', l.distance_driven_km ? `${fmt.n(l.distance_driven_km, 1)} km (${v.avaliacao?.campos?.distancia ?? 'estimado'})` : '—'],
                      ['Origem dos dados', v.origem ?? '—']]} />
          {v.avaliacao?.flags?.length > 0 && <Alert kind="warn">Alertas: {v.avaliacao.flags.join(', ')}</Alert>}
        </Card>
        <Card title="Documentos virtuais">
          <Alert kind="info">Documentos exclusivamente virtuais, sem validade fiscal ou jurídica.</Alert>
          {ldocs?.length ? ldocs.map((d: any) => <a key={d.id} className="list-item" href={`#/documentos/${d.id}`}><PiFileText /><div style={{ flex: 1 }}>{d.title}{d.number ? <span className="mono small"> · {d.number}</span> : null}</div>
            <span className="tiny muted">{d.signatures_done}/{d.signatures_total} assin.</span></a>)
            : docs.length ? <Kv items={docs.map(([k, val]) => [label(k), <span className="mono">{String(val)}</span>])} /> : <div className="muted small" style={{ marginTop: 8 }}>Emitidos no carregamento.</div>}
          {l.scale_ticket && <div className="small" style={{ marginTop: 10 }}>Pesagem: bruto {fmt.t(l.scale_ticket.bruto_kg)} · tara {fmt.t(l.scale_ticket.tara_kg)} · líquido {fmt.t(l.scale_ticket.liquido_kg)} · PBT máx. {fmt.t(l.scale_ticket.pbt_maximo_kg)} <Badge k={l.scale_ticket.origem} /></div>}
        </Card>
      </div>
      <Card title="Trajeto (telemetria)"><GameRouteMap samples={l.samples ?? []} /></Card>
      <Card title="Linha do tempo">
        {l.events.map((e: any, i: number) => (
          <div key={i} className="list-item"><div style={{ width: 120 }} className="small muted">{fmt.dateTime(e.sim_at)}</div>
            <div style={{ flex: 1 }}>{e.from_status ? `${label(e.from_status)} → ` : ''}<b>{label(e.to_status)}</b>{e.data?.motivo && <div className="small muted">{String(e.data.motivo).replace(/^[A-Z_]+: /, '')}</div>}</div>
            <Badge k={e.source} /></div>
        ))}
      </Card>
    </div>
  );
}

export { Bar };
