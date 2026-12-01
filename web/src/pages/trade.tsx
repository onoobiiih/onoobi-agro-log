import { useEffect, useState } from 'react';
import { PiShoppingCart } from 'react-icons/pi';
import { api, fmt, go, label, newKey, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Card, Empty, Field, Loading, Tabs } from '../ui';

function TradeForm({ side }: { side: 'compra' | 'venda' }) {
  const { org } = useApp();
  const { run, busy } = useAction();
  const { data: products } = useApi<any[]>('/api/products');
  const { data: own } = useApi<any[]>(org ? `/api/facilities?org_id=${org.id}` : null, [org?.id]);
  const [f, setF] = useState({ product: '', counterpart: '', mine: '', qty: '', priority: 'normal', days: '10', key: newKey() });
  const [quote, setQuote] = useState<any>(null);
  const prodObj = products?.find((p) => p.id === f.product);
  const offersPath = f.product ? (side === 'compra' ? `/api/trade/offers?product_id=${f.product}` : `/api/trade/buyers?product_id=${f.product}&seller_org_id=${org?.id}`) : null;
  const { data: offers } = useApi<any[]>(offersPath, [offersPath]);
  const offer = offers?.find((o) => o.facility_id === f.counterpart);
  const origin = side === 'compra' ? f.counterpart : f.mine;
  const dest = side === 'compra' ? f.mine : f.counterpart;
  useEffect(() => {
    setQuote(null);
    if (!origin || !dest || !f.product || !Number(f.qty)) return;
    const t = setTimeout(() => api('/api/freights/quote', { body: { origin_facility_id: origin, destination_facility_id: dest, product_id: f.product, qty: Number(f.qty) } }).then(setQuote).catch(() => {}), 400);
    return () => clearTimeout(t);
  }, [origin, dest, f.product, f.qty]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const mineOptions = own?.filter((x) => {
    if (!prodObj) return true;
    if (side === 'venda') return x.products?.some((p: any) => p.code === prodObj.code);
    return !x.allowed_categories || x.allowed_categories.includes(prodObj.category);
  }) ?? [];
  const goods = offer && Number(f.qty) ? Number(f.qty) * offer.unit_price : 0;
  const submit = async () => {
    const r = await run(() => api(side === 'compra' ? '/api/trade/buy' : '/api/trade/sell', { body: { origin_facility_id: origin, destination_facility_id: dest, product_id: f.product,
      qty: Number(f.qty), priority: f.priority, deadline_days: Number(f.days), request_key: f.key } }), (t: any) => `Pedido ${t.code} criado — frete ${t.freight_code} publicado`);
    if (r) go(`/fretes/${r.freight_id}`);
  };
  return (
    <div className="stack">
      <div className="form-grid">
        <Field label="Produto"><select className="input" value={f.product} onChange={(e) => setF({ ...f, product: e.target.value, counterpart: '', mine: '' })}><option value="">Selecione…</option>
          {products?.filter((p) => side === 'compra' ? p.category !== 'grao' && p.category !== 'maquina' : ['grao', 'industrializado', 'racao', 'subproduto'].includes(p.category)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        <Field label={side === 'compra' ? 'Fornecedor' : 'Comprador'}><select className="input" value={f.counterpart} onChange={set('counterpart')}><option value="">{offers ? (offers.length ? 'Selecione…' : 'Nenhum disponível') : 'Escolha o produto'}</option>
          {offers?.map((o) => <option key={o.facility_id} value={o.facility_id}>{o.org} — {o.city}/{o.uf} · {fmt.n(o.unit_price, 4)} ONC/{prodObj?.unit}{o.available != null ? ` · disp. ${fmt.qty(o.available, prodObj?.unit ?? 'kg')}` : ''}</option>)}</select></Field>
        <Field label={side === 'compra' ? 'Receber em' : 'Sair de'}><select className="input" value={f.mine} onChange={set('mine')}><option value="">Selecione…</option>{mineOptions.map((x) => <option key={x.id} value={x.id}>{x.name} (livre {fmt.qty(x.free_after_scheduled, x.capacity_unit)})</option>)}</select></Field>
        <Field label={`Quantidade (${prodObj?.unit ?? 'kg'})`}><input className="input" inputMode="decimal" value={f.qty} onChange={set('qty')} /></Field>
        <Field label="Prioridade do frete"><select className="input" value={f.priority} onChange={set('priority')}><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select></Field>
        <Field label="Prazo (dias)"><input className="input" inputMode="numeric" value={f.days} onChange={set('days')} /></Field>
      </div>
      {offer && (
        <Card flat>
          <div className="grid g4">
            <div><div className="small muted">Mercadoria</div><b>{fmt.oncValue(goods)}</b></div>
            <div><div className="small muted">Frete ({quote ? `${quote.distance_km} km est.` : '…'})</div><b>{quote ? fmt.onc(quote.total_cents) : '…'}</b><div className="tiny muted">pago por {side === 'compra' ? 'você (comprador)' : 'você (vendedor)'}</div></div>
            <div><div className="small muted">{side === 'compra' ? 'Total a pagar' : 'Você recebe (líquido do frete)'}</div><b>{quote ? fmt.oncValue(side === 'compra' ? goods + quote.total_cents / 100 : goods - quote.total_cents / 100) : '…'}</b></div>
            <div><div className="small muted">Liquidação</div><span className="small">Valores ficam em custódia e são liberados a cada entrega validada.</span></div>
          </div>
        </Card>
      )}
      <Alert kind="info">{side === 'compra' ? 'Após a compra, o produto fica aguardando transporte e só entra no seu estoque quando a carga for entregue.' : 'Venda para compradores automatizados (tradings, terminais) ou para a sua cooperativa. A quantidade fica reservada no seu silo.'}</Alert>
      <button className="btn" disabled={busy || !quote || !offer || !f.mine} onClick={submit}><PiShoppingCart /> {side === 'compra' ? 'Comprar e solicitar frete' : 'Vender e solicitar frete'}</button>
    </div>
  );
}

export function TradePage() {
  const { org } = useApp();
  const [tab, setTab] = useState('compra');
  const { data } = useApi<any[]>(org ? `/api/trade?org_id=${org.id}` : null, [org?.id], ['freight_updated']);
  if (!org) return <Empty text="Selecione uma organização." />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1>Compras e vendas</h1><p>Nenhum produto é transferido instantaneamente: todo pedido gera um frete na central.</p></div></div>
      <Card>
        <Tabs tabs={[['compra', 'Comprar insumos'], ['venda', 'Vender produção'], ['pedidos', 'Meus pedidos']]} value={tab} onChange={setTab} />
        {tab === 'compra' && <TradeForm key="c" side="compra" />}
        {tab === 'venda' && <TradeForm key="v" side="venda" />}
        {tab === 'pedidos' && (!data ? <Loading /> : !data.length ? <Empty text="Nenhum pedido." /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Pedido</th><th>Tipo</th><th>Produto</th><th className="right">Quantidade</th><th className="right">Entregue</th><th className="right">Valor</th><th>Contraparte</th><th>Situação</th><th>Frete</th></tr></thead>
            <tbody>{data.map((t) => <tr key={t.id}><td className="mono">{t.code}</td><td><Badge tone={t.side === 'compra' ? 'blue' : 'green'}>{t.side}</Badge></td><td>{t.product}</td>
              <td className="right">{fmt.qty(t.quantity, t.unit)}</td><td className="right">{fmt.pct((t.delivered_qty / t.quantity) * 100, 0)}</td><td className="right">{fmt.onc(t.total_cents)}</td>
              <td className="small">{t.side === 'compra' ? t.seller : t.buyer}</td><td><Badge k={t.status === 'entregue' ? 'entregue' : t.status === 'cancelado' ? 'cancelado' : 'em_andamento'}>{label(t.status).replace('_', ' ')}</Badge></td>
              <td>{t.freight_id && <a href={`#/fretes/${t.freight_id}`}>{t.freight_code}</a>}</td></tr>)}</tbody></table></div>
        ))}
      </Card>
    </div>
  );
}
