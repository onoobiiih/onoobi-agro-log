import { useEffect, useMemo, useState } from 'react';
import { PiArrowRight, PiPlus, PiTruck, PiWarning } from 'react-icons/pi';
import { api, fmt, go, label, newKey, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Card, Empty, Field, Kv, Loading, Progress, Stat } from '../ui';
import { askConfirm } from '../confirm';

const UFS = ['MT', 'GO', 'MS', 'PR', 'RS', 'SC', 'SP', 'MG', 'BA', 'MA', 'PA'];

function FreightCard({ f }: { f: any }) {
  const t = (q: number) => (q * f.density) / 1000;
  return (
    <a className="card freight" href={`#/fretes/${f.id}`} style={{ color: 'inherit' }}>
      <div style={{ minWidth: 0 }}>
        <div className="row" style={{ gap: 6, marginBottom: 4 }}>
          <span className="mono small muted">{f.code}</span>
          {f.priority !== 'normal' && <Badge k={f.priority} />}
          <Badge k={f.status} />
          <Badge tone="earth">{label(f.trailer_type)}</Badge>
          {f.is_demo && <Badge tone="gold">demo</Badge>}
        </div>
        <div className="route">{f.origin_city}/{f.origin_uf} <PiArrowRight /> {f.dest_city}/{f.dest_uf}</div>
        <div className="small muted">{f.product_name} · {f.origin_name} → {f.dest_name} · contratante: {f.contractor_name}</div>
      </div>
      <div className="price"><b>{fmt.n(f.price_per_t_cents / 100, 2)}</b><div className="tiny muted">ONC por tonelada</div></div>
      <div style={{ gridColumn: '1 / -1' }}>
        <Progress delivered={f.delivered_qty} reserved={f.reserved_qty} total={f.total_qty} />
        <div className="row between small muted" style={{ marginTop: 4 }}>
          <span>Entregue {fmt.n(t(f.delivered_qty), 1)} t · reservado {fmt.n(t(f.reserved_qty), 1)} t · <b style={{ color: 'var(--text)' }}>restam {fmt.n(t(f.remaining_qty), 1)} t</b> de {fmt.n(t(f.total_qty), 1)} t</span>
          <span>{fmt.n(f.distance_km, 0)} km (estimada) · prazo {fmt.date(f.deadline_sim)}</span>
        </div>
        {f.rentabilidade && (
          <div className="small" style={{ marginTop: 6 }}>
            Seu conjunto ({f.rentabilidade.veiculo}, {fmt.n(f.rentabilidade.toneladas, 1)} t): receita {fmt.oncValue(f.rentabilidade.receita)} · custos {fmt.oncValue(f.rentabilidade.custos)} ·{' '}
            <b style={{ color: f.rentabilidade.lucro >= 0 ? 'var(--verde)' : 'var(--vermelho)' }}>lucro estimado {fmt.oncValue(f.rentabilidade.lucro)}</b>
          </div>
        )}
      </div>
    </a>
  );
}

export function FreightsPage() {
  const { org } = useApp();
  const [flt, setFlt] = useState({ status: 'aberto', uf: '', produto: '', prioridade: '', max_km: '', min_valor_t: '', tipo_contratante: '' });
  const qs = new URLSearchParams(Object.entries(flt).filter(([, v]) => v)).toString();
  const { data, loading } = useApi<any[]>(`/api/freights?${qs}`, [qs], ['freight_created', 'freight_updated']);
  const { data: sum } = useApi<any>('/api/freights/summary', [], ['freight_created', 'freight_updated']);
  const { data: products } = useApi<any[]>('/api/products');
  const canCreate = org && ['cooperativa', 'fazenda', 'industria', 'transportadora'].includes(org.type) && ['gestor', 'proprietario'].includes(org.role);
  const set = (k: string) => (e: any) => setFlt({ ...flt, [k]: e.target.value });
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1>Central geral de fretes</h1><p>Necessidades logísticas de todo o sistema. Cada transferência física gera um frete.</p></div>
        {canCreate && <a className="btn" href="#/fretes/novo"><PiPlus /> Solicitar frete</a>}
      </div>
      {sum && (
        <div className="grid g4">
          <Stat icon={<PiTruck />} label="Fretes disponíveis" value={sum.abertos} sub={`${sum.urgentes} urgentes`} />
          <Stat icon={<PiTruck />} label="Toneladas a transportar" value={`${fmt.n(sum.toneladas_total, 0)} t`} sub={`${fmt.n(sum.toneladas_restantes, 0)} t sem motorista`} tone="gold" />
          <Stat icon={<PiTruck />} label="Toneladas já entregues" value={`${fmt.n(sum.toneladas_entregues, 0)} t`} sub={`${sum.concluidos} fretes concluídos`} tone="blue" />
          <Stat icon={<PiWarning />} label="Produtos em falta" value={sum.produtos_em_falta.length} sub={sum.produtos_em_falta.map((p: any) => p.name).slice(0, 2).join(', ') || 'nenhum'} tone="earth" />
        </div>
      )}
      <Card flat>
        <div className="form-grid">
          <Field label="Situação"><select className="input" value={flt.status} onChange={set('status')}><option value="aberto">Disponíveis</option><option value="ativos">Disponíveis e em andamento</option><option value="em_andamento">Em andamento</option><option value="concluido">Concluídos</option><option value="todos">Todos</option></select></Field>
          <Field label="Região (UF de origem ou destino)"><select className="input" value={flt.uf} onChange={set('uf')}><option value="">Todas</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select></Field>
          <Field label="Produto"><select className="input" value={flt.produto} onChange={set('produto')}><option value="">Todos</option>{products?.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></Field>
          <Field label="Prioridade"><select className="input" value={flt.prioridade} onChange={set('prioridade')}><option value="">Todas</option><option value="urgente">Urgente</option><option value="alta">Alta</option><option value="normal">Normal</option></select></Field>
          <Field label="Distância máxima (km)"><input className="input" inputMode="numeric" value={flt.max_km} onChange={set('max_km')} placeholder="ex.: 600" /></Field>
          <Field label="Valor mínimo (ONC/t)"><input className="input" inputMode="decimal" value={flt.min_valor_t} onChange={set('min_valor_t')} placeholder="ex.: 100" /></Field>
          <Field label="Contratante"><select className="input" value={flt.tipo_contratante} onChange={set('tipo_contratante')}><option value="">Todos</option>{['cooperativa', 'fazenda', 'transportadora', 'industria', 'comprador', 'terminal'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
        </div>
      </Card>
      {loading && !data ? <Loading /> : !data?.length ? <Empty text="Nenhum frete com esses filtros." icon={<PiTruck />} /> :
        <div className="stack">{data.map((f) => <FreightCard key={f.id} f={f} />)}</div>}
    </div>
  );
}

export function FreightDetailPage({ id }: { id: string }) {
  const { me, org, reloadMe } = useApp();
  const { data: f, reload } = useApi<any>(`/api/freights/${id}`, [id], ['freight_updated']);
  const { run, busy } = useAction();
  const [qty, setQty] = useState('');
  if (!f) return <Loading />;
  const t = (q: number) => (q * f.density) / 1000;
  const isContractor = me?.organizations.some((o) => o.id === f.contractor_id && ['gestor', 'proprietario'].includes(o.role)) || me?.is_admin;
  const veh = f.meu_veiculo;
  const maxQty = veh ? Math.min(f.remaining_qty, Math.floor(veh.capacity_kg / f.density)) : 0;
  const reserve = async () => {
    const r = await run(() => api(`/api/freights/${id}/reserve`, { body: { qty: qty ? Number(qty) : undefined, vehicle_id: veh?.id } }), (x: any) => `Carga ${x.code} reservada!`);
    if (r) { reload(); reloadMe(); go('/motorista'); }
  };
  const p = f.pricing ?? {};
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div>
          <div className="row" style={{ gap: 6 }}><span className="mono muted">{f.code}</span><Badge k={f.status} />{f.priority !== 'normal' && <Badge k={f.priority} />}{f.is_demo && <Badge tone="gold">dados demonstrativos</Badge>}</div>
          <h1>{f.product_name}: {f.origin_city}/{f.origin_uf} → {f.dest_city}/{f.dest_uf}</h1>
          <p>{f.origin_name} → {f.dest_name} · contratante {f.contractor_name}{f.notes ? ` · ${f.notes}` : ''}</p>
        </div>
        {isContractor && ['aberto', 'em_andamento'].includes(f.status) && (
          <button className="btn danger" disabled={busy} onClick={async () => {
            if (!await askConfirm('Cancelar o frete? O saldo de custódia não utilizado volta para o contratante.')) return;
            if (await run(() => api(`/api/freights/${id}/cancel`, { body: { motivo: 'Cancelado pelo contratante' } }), 'Frete cancelado')) reload();
          }}>Cancelar frete</button>
        )}
      </div>
      <Card>
        <Progress delivered={f.delivered_qty} reserved={f.reserved_qty} total={f.total_qty} />
        <div className="grid g4" style={{ marginTop: 12 }}>
          <div><div className="small muted">Total</div><b>{fmt.n(t(f.total_qty), 1)} t</b></div>
          <div><div className="small muted">Entregue</div><b style={{ color: 'var(--verde)' }}>{fmt.n(t(f.delivered_qty), 1)} t</b></div>
          <div><div className="small muted">Reservado (em viagem)</div><b style={{ color: '#a87b0c' }}>{fmt.n(t(f.reserved_qty), 1)} t</b></div>
          <div><div className="small muted">Restante</div><b>{fmt.n(t(f.remaining_qty), 1)} t</b></div>
        </div>
      </Card>
      <div className="grid g2">
        <Card title="Reservar carga">
          {f.status !== 'aberto' ? <Alert kind="info">Este frete não está aberto para reservas.</Alert> : !veh ? (
            <Alert kind="warn">Você não tem um caminhão disponível vinculado. Compre um na <a href="#/carteira">carteira</a>/transportadora ou peça para sua transportadora atribuir um.</Alert>
          ) : (
            <div className="stack">
              <div className="small">Seu conjunto: <b>{veh.plate}</b> · {label(veh.trailer_type)} · capacidade líquida {fmt.t(veh.capacity_kg)}</div>
              {!['graneleira', 'basculante'].includes(veh.trailer_type) && veh.trailer_type !== f.trailer_type && <Alert kind="warn">O frete exige carreta {label(f.trailer_type)}.</Alert>}
              <Field label={`Quantidade (${f.unit}) — máximo para o seu conjunto: ${fmt.n(maxQty)}`} hint="Deixe em branco para levar o máximo permitido.">
                <input className="input" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} placeholder={String(maxQty)} />
              </Field>
              <div className="small">Receita estimada: <b>{fmt.onc((Number(qty || maxQty) * f.density / 1000) * f.price_per_t_cents)}</b> (antes de avarias e atrasos)</div>
              <button className="btn" disabled={busy || maxQty <= 0} onClick={reserve}>Reservar frete</button>
            </div>
          )}
          <div className="tiny muted" style={{ marginTop: 10 }}>No jogo, aceite um trabalho compatível. A telemetria do ONOOBI CONNECT confirma o carregamento e a entrega. Sem o jogo, é possível declarar as etapas no painel do motorista (fica marcado como “declarado”).</div>
        </Card>
        <Card title="Composição do valor (por viagem de referência)">
          {p.componentes ? (
            <>
              <Kv items={[
                ...Object.entries(p.componentes as Record<string, number>).map(([k, v]) => [label(k).replace('maoDeObra', 'mão de obra'), fmt.oncValue(v)] as [string, string]),
                ['Despesas operacionais', <b>{fmt.oncValue(p.despesasViagem)}</b>],
                ['Receita bruta', fmt.oncValue(p.receitaBrutaViagem)], ['Lucro líquido', fmt.oncValue(p.lucroViagem)],
                ['Valor por km', fmt.oncValue(p.valorKm)], ['Valor por tonelada', fmt.oncValue(p.valorTonelada)], ['Margem', fmt.pct(p.margemPct)],
              ]} />
              <div className="tiny muted" style={{ marginTop: 8 }}>
                Conjunto de referência: {p.config?.name ?? '—'} · sazonalidade ×{p.fatores?.sazonalidade} · demanda ×{p.fatores?.demanda} · retorno vazio {fmt.n(p.fatores?.retornoVazioKm)} km
                {p.pisoAntt?.aplicado ? ' · piso ANTT aplicado' : p.pisoAntt?.aviso ? ` · ${p.pisoAntt.aviso}` : ''}. Distância estimada (linha reta × fator rodoviário).
              </div>
            </>
          ) : <div className="muted small">Sem detalhamento.</div>}
        </Card>
      </div>
      <Card title={`Cargas deste frete (${f.loads.length})`}>
        {!f.loads.length ? <div className="muted small">Nenhum motorista reservou ainda.</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Carga</th><th>Motorista</th><th>Veículo</th><th className="right">Quantidade</th><th>Situação</th><th>Verificação</th><th className="right">Pago</th></tr></thead>
            <tbody>{f.loads.map((l: any) => (
              <tr key={l.id}><td className="mono"><a href={`#/cargas/${l.id}`}>{l.code}</a></td><td>{l.driver}{l.carrier ? <div className="tiny muted">{l.carrier}</div> : null}</td>
                <td>{l.plate}</td><td className="right">{fmt.qty(l.quantity, f.unit)}</td><td><Badge k={l.status} /></td><td><Badge k={l.verification_status} /></td>
                <td className="right">{l.net_payment_cents != null ? fmt.onc(l.net_payment_cents) : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
        {f.fila_origem?.length > 0 && <div className="small muted" style={{ marginTop: 10 }}>Fila de carregamento em {f.origin_name}: {f.fila_origem.map((q: any) => q.code).join(', ')}</div>}
      </Card>
      {me?.is_admin && <div className="tiny muted">Custódia: {fmt.onc(f.escrow_remaining_cents)} de {fmt.onc(f.escrow_total_cents)} ainda bloqueados para pagamento.</div>}
    </div>
  );
}

export function NewFreightPage() {
  const { org } = useApp();
  const { run, busy } = useAction();
  const { data: own } = useApi<any[]>(org ? `/api/facilities?org_id=${org.id}` : null, [org?.id]);
  const { data: dir } = useApi<any[]>('/api/facilities/directory');
  const { data: products } = useApi<any[]>('/api/products');
  const [f, setF] = useState({ origin: '', dest: '', product: '', qty: '', days: '7', priority: 'normal', key: newKey() });
  const [quote, setQuote] = useState<any>(null);
  const originFac = own?.find((x) => x.id === f.origin);
  const productsHere = useMemo(() => {
    if (!originFac || !products) return products ?? [];
    const codes = new Set((originFac.products ?? []).map((p: any) => p.code));
    return products.filter((p) => codes.has(p.code));
  }, [originFac, products]);
  useEffect(() => {
    setQuote(null);
    if (!f.origin || !f.dest || !f.product || !Number(f.qty)) return;
    const t = setTimeout(() => api('/api/freights/quote', { body: { origin_facility_id: f.origin, destination_facility_id: f.dest, product_id: f.product, qty: Number(f.qty) } })
      .then(setQuote).catch(() => setQuote(null)), 400);
    return () => clearTimeout(t);
  }, [f.origin, f.dest, f.product, f.qty]);
  if (!org) return <Empty text="Selecione uma organização." />;
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    const r = await run(() => api('/api/freights', { body: { contractor_org_id: org.id, origin_facility_id: f.origin, destination_facility_id: f.dest, product_id: f.product,
      qty: Number(f.qty), deadline_days: Number(f.days), priority: f.priority, request_key: f.key } }), (x: any) => `Frete ${x.code} publicado na central`);
    if (r) go(`/fretes/${r.id}`);
  };
  const unit = products?.find((p) => p.id === f.product)?.unit ?? 'kg';
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1>Solicitar frete</h1><p>Transferência física entre unidades. O valor fica em custódia e é pago a cada entrega validada.</p></div></div>
      <Card>
        <div className="form-grid">
          <Field label="Origem (unidade da sua organização)"><select className="input" value={f.origin} onChange={set('origin')}><option value="">Selecione…</option>{own?.filter((x) => !x.infinite_source).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label="Produto"><select className="input" value={f.product} onChange={set('product')}><option value="">Selecione…</option>{productsHere.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Destino"><select className="input" value={f.dest} onChange={set('dest')}><option value="">Selecione…</option>{dir?.filter((x) => x.id !== f.origin && !x.infinite_source).map((x) => <option key={x.id} value={x.id}>{x.org_name} — {x.name} ({x.city}/{x.uf})</option>)}</select></Field>
          <Field label={`Quantidade (${unit})`}><input className="input" inputMode="decimal" value={f.qty} onChange={set('qty')} placeholder="ex.: 1200000 = 1.200 t" /></Field>
          <Field label="Prazo (dias simulados)"><input className="input" inputMode="numeric" value={f.days} onChange={set('days')} /></Field>
          <Field label="Prioridade"><select className="input" value={f.priority} onChange={set('priority')}><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select></Field>
        </div>
        {originFac && f.product && <div className="small muted" style={{ marginTop: 8 }}>Disponível na origem: {fmt.n(originFac.products.find((p: any) => products?.find((x) => x.id === f.product)?.code === p.code)?.qty - originFac.products.find((p: any) => products?.find((x) => x.id === f.product)?.code === p.code)?.reserved)} {unit}</div>}
      </Card>
      {quote && (
        <Card title="Cotação">
          <div className="grid g4">
            <div><div className="small muted">Distância estimada</div><b>{quote.distance_km} km</b></div>
            <div><div className="small muted">Valor por tonelada</div><b>{fmt.onc(quote.price_per_t_cents)}</b></div>
            <div><div className="small muted">Total em custódia</div><b>{fmt.onc(quote.total_cents)}</b></div>
            <div><div className="small muted">Viagens estimadas ({quote.config.name})</div><b>{Math.ceil(quote.tons / quote.config.capacity_t)}</b></div>
          </div>
        </Card>
      )}
      <div className="row"><button className="btn" disabled={busy || !quote} onClick={submit}>Publicar frete</button><a className="btn ghost" href="#/fretes">Voltar</a></div>
    </div>
  );
}
