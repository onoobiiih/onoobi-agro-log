import { PiChartBar, PiCoins, PiFactory, PiFarm, PiGrains, PiPlant, PiSteeringWheel, PiTruck, PiWarehouse, PiHandshake, PiPackage } from 'react-icons/pi';
import { fmt, label, useApi, useApp } from '../lib';
import { Badge, BarChart, Card, Loading, Stat } from '../ui';

export function DashboardPage() {
  const { me, org } = useApp();
  const { data } = useApi<any>('/api/dashboard', [], ['tick', 'freight_updated']);
  const { data: fr } = useApi<any[]>('/api/freights?prioridade=urgente', [], ['freight_created', 'freight_updated']);
  if (!data) return <Loading />;
  const k = data.indicadores;
  const occ = k.capacidade_silos_kg > 0 ? (k.ocupacao_silos_kg / k.capacidade_silos_kg) * 100 : 0;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1>Olá, {me?.name.split(' ')[0]}</h1><p>{org ? `${org.name} · ${label(org.type)}` : 'Motorista'} — visão geral da economia ONOOBI</p></div>
        <a className="btn gold" href="#/fretes">Ver fretes disponíveis</a>
      </div>
      <div className="grid g4">
        <Stat icon={<PiGrains />} label="Produção agrícola colhida" value={fmt.t(k.producao_kg, 0)} sub={`${fmt.n(k.ha_colhidos, 0)} ha colhidos`} tone="gold" />
        <Stat icon={<PiTruck />} label="Toneladas transportadas" value={fmt.t(k.transportado_kg, 0)} sub={`${k.cargas_entregues} cargas entregues`} />
        <Stat icon={<PiSteeringWheel />} label="Motoristas ativos" value={k.motoristas_com_frete} sub={`${k.motoristas_online} com telemetria online · ${k.caminhoes_em_transito} em trânsito`} tone="blue" />
        <Stat icon={<PiFarm />} label="Fazendas cadastradas" value={k.fazendas} sub={`${fmt.n(k.ha_cultivados, 0)} ha cultivados agora`} tone="earth" />
        <Stat icon={<PiWarehouse />} label="Capacidade dos silos" value={fmt.t(k.capacidade_silos_kg, 0)} sub={`${fmt.pct(occ)} ocupada`} />
        <Stat icon={<PiFactory />} label="Produção industrial" value={fmt.t(k.producao_industrial_kg, 1)} sub={`${k.producoes_ativas} ordens em produção`} tone="earth" />
        <Stat icon={<PiPackage />} label="Fretes disponíveis" value={k.fretes_disponiveis} sub={`${k.fretes_concluidos} concluídos`} tone="gold" />
        <Stat icon={<PiCoins />} label="Movimentação financeira (7 dias)" value={fmt.onc(k.movimentacao_7d_cents)} sub={`${k.contratos_ativos} pedidos comerciais ativos`} tone="blue" />
      </div>
      <div className="grid g2">
        <Card title="Estoque geral por categoria (t)"><BarChart data={data.estoque_por_categoria.map((e: any) => ({ label: label(e.category), value: e.toneladas }))} format={(v) => fmt.n(v, 0)} /></Card>
        <Card title="Cotações virtuais (ONC)" actions={<a className="small" href="#/mercado">Mercado completo</a>}>
          <table className="table"><tbody>
            {data.cotacoes.map((c: any) => <tr key={c.code}><td>{c.name}</td><td className="right"><b>{c.saca_kg ? `${fmt.n(c.price * Number(c.saca_kg), 2)} / sc` : `${fmt.n(c.price, 2)} / ${c.unit}`}</b></td></tr>)}
          </tbody></table>
          <div className="tiny muted" style={{ marginTop: 6 }}>Preços da economia virtual (oferta × demanda). Não são cotações reais.</div>
        </Card>
      </div>
      <div className="grid g2">
        <Card title="Fretes urgentes">
          {!fr?.length ? <div className="muted small">Nenhum frete urgente agora.</div> : fr.slice(0, 5).map((f) => (
            <a key={f.id} href={`#/fretes/${f.id}`} className="list-item" style={{ color: 'inherit' }}>
              <div style={{ flex: 1 }}><b>{f.product_name}</b> · {fmt.t(f.remaining_t * 1000)} restantes<div className="small muted">{f.origin_city}/{f.origin_uf} → {f.dest_city}/{f.dest_uf}</div></div>
              <Badge k="urgente" />
            </a>
          ))}
        </Card>
        <Card title={<h2><PiChartBar /> Ranking de motoristas</h2>}>
          {!data.ranking_motoristas.length ? <div className="muted small">Sem entregas ainda.</div> : (
            <table className="table"><thead><tr><th>Motorista</th><th className="right">Toneladas</th><th className="right">Avaria média</th><th className="right hide-mobile">km/L</th></tr></thead>
              <tbody>{data.ranking_motoristas.map((r: any, i: number) => <tr key={r.name}><td>{i + 1}. {r.name}</td><td className="right">{fmt.n(r.toneladas, 1)}</td><td className="right">{fmt.pct(r.avaria_media)}</td><td className="right hide-mobile">{fmt.n(r.km_por_litro, 2)}</td></tr>)}</tbody></table>
          )}
          <div className="tiny muted" style={{ marginTop: 6 }}><PiPlant /> Ranking opcional de produtividade, eficiência logística e qualidade das entregas.</div>
        </Card>
      </div>
      <Card flat><div className="small muted"><PiHandshake /> Clima e operações da sua fazenda: <a href="#/clima">previsão</a> · <a href="#/fazenda">mapa dos talhões</a>. Moeda ONC é exclusivamente virtual, sem conversão para dinheiro real.</div></Card>
    </div>
  );
}
