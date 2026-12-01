// Painel do Produtor Rural: criar a fazenda, talhões e lavouras, silos, terras, máquinas, vendas e documentos da fazenda.
import { useEffect, useMemo, useState } from 'react';
import { PiBarn, PiCloudSun, PiFarm, PiFileText, PiGrains, PiMapTrifold, PiPackage, PiPlant, PiPlus, PiShoppingCart, PiStorefront, PiTractor, PiTruck, PiWarehouse } from 'react-icons/pi';
import { DOC_KINDS, type DocKind } from '../../../shared/documents';
import { api, fmt, label, newKey, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Bar, Card, Empty, Field, Loading, Modal, Stat } from '../ui';
import { CargoChip } from './staff';

function CreateFarm({ kit, onDone }: { kit: any; onDone: (orgId: string) => void }) {
  const { me } = useApp();
  const { data: cities } = useApi<any[]>('/api/cities');
  const { run, busy } = useAction();
  const [f, setF] = useState({ name: me ? `Fazenda ${me.name.split(' ')[0]}` : '', city_id: '' });
  const regions = useMemo(() => {
    const g = new Map<string, any[]>();
    for (const c of cities ?? []) if (!['Santos', 'Paranaguá', 'Barcarena', 'São Luís', 'Rio Grande'].includes(c.name)) (g.get(c.region) ?? g.set(c.region, []).get(c.region)!).push(c);
    return [...g.entries()];
  }, [cities]);
  return (
    <Card title={<span className="ttl-ico"><PiFarm /> Crie a sua fazenda</span>}>
      <p>Você é <b>Produtor Rural</b>. Crie a sua fazenda e comece a plantar, colher, armazenar e vender. Ela já vem com:</p>
      <ul className="farm-kit">
        <li>🌱 <b>{fmt.n(kit.propriedade_inicial_ha)} ha</b> cedidos com o <b>Talhão 1</b> pronto para preparar o solo</li>
        <li>🏭 <b>Silo de {fmt.n(kit.silo_inicial_t)} t</b> com aeração, depósito de insumos, tanque de diesel e pátio de máquinas</li>
        <li>💰 Capital inicial de <b>{fmt.n(kit.capital_inicial_onc)} ONC</b> (moeda virtual do jogo) para máquinas, sementes e terras</li>
        <li>📄 Documentos da fazenda: matrícula do imóvel, CAR, CCIR, ITR, inscrição estadual de produtor e licenças das unidades (todos virtuais)</li>
      </ul>
      <div className="form-grid">
        <Field label="Nome da fazenda"><input className="input" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Cidade">
          <select className="input" value={f.city_id} onChange={(e) => setF({ ...f, city_id: e.target.value })}>
            <option value="">Escolha…</option>
            {regions.map(([r, cs]) => <optgroup key={r} label={r}>{cs.map((c) => <option key={c.id} value={c.id}>{c.name}/{c.uf}</option>)}</optgroup>)}
          </select></Field>
      </div>
      <button className="btn" style={{ marginTop: 12 }} disabled={busy || f.name.trim().length < 3 || !f.city_id}
        onClick={async () => { const r = await run(() => api<any>('/api/produtor/fazenda', { body: f }), `${f.name.trim()} está pronta!`); if (r) onDone(r.org_id); }}>
        <PiPlus /> Criar minha fazenda</button>
    </Card>
  );
}

function BuildSilo({ farm, kit, onClose, onDone }: { farm: any; kit: any; onClose: () => void; onDone: () => void }) {
  const { run, busy } = useAction();
  const [t, setT] = useState(1000);
  const [dryer, setDryer] = useState(false);
  const [key] = useState(newKey());
  const price = t * kit.silo_preco_onc_por_t * (dryer ? 1.25 : 1);
  const saldo = (farm.saldo_cents ?? 0) / 100;
  return (
    <Modal title={`Construir silo — ${farm.name}`} onClose={onClose}>
      <Field label={`Capacidade: ${fmt.n(t)} toneladas`}>
        <input type="range" min={100} max={Math.min(kit.silo_max_t, 20000)} step={100} value={t} onChange={(e) => setT(Number(e.target.value))} style={{ width: '100%' }} />
      </Field>
      <label className="small"><input type="checkbox" checked={dryer} onChange={(e) => setDryer(e.target.checked)} /> Com secador de grãos (+25%)</label>
      <div className="silo-quote">
        <div>Custo: <b>{fmt.oncValue(price)}</b></div>
        <div className="small muted">Saldo da fazenda: {fmt.oncValue(saldo)}</div>
      </div>
      {price > saldo && <Alert kind="warn">Saldo insuficiente. Venda produção, peça um empréstimo virtual na Carteira ou escolha um silo menor.</Alert>}
      <p className="tiny muted">O silo fica pronto na hora, com alvará, licença de operação e vistoria virtuais em Documentos. Valores da moeda virtual do jogo.</p>
      <button className="btn" disabled={busy || price > saldo} onClick={async () => {
        if (await run(() => api('/api/produtor/silos', { body: { org_id: farm.id, capacity_t: t, secador: dryer, idempotency_key: key } }), `Silo de ${fmt.n(t)} t construído!`)) onDone();
      }}><PiWarehouse /> Construir por {fmt.oncValue(price)}</button>
    </Modal>
  );
}

const TILES: [string, string, React.ReactNode, string][] = [
  ['/fazenda', 'Talhões e lavouras', <PiPlant />, 'preparar, plantar, tratar e colher'],
  ['/silos', 'Silos e armazéns', <PiWarehouse />, 'secagem, aeração e qualidade'],
  ['/estoque', 'Estoque', <PiPackage />, 'grãos, insumos e diesel'],
  ['/terras', 'Comprar terras', <PiMapTrifold />, 'áreas à venda no Brasil'],
  ['/garagem', 'Garagem', <PiBarn />, 'tratores, plantadeiras, colheitadeiras'],
  ['/loja', 'Concessionária', <PiStorefront />, 'comprar, financiar ou alugar'],
  ['/comercio', 'Compras e vendas', <PiShoppingCart />, 'vender a safra, comprar insumos'],
  ['/fretes/novo', 'Pedir frete', <PiTruck />, 'levar a produção ou trazer insumos'],
  ['/clima', 'Clima', <PiCloudSun />, 'chuva e janela de plantio'],
  ['/documentos', 'Documentos da fazenda', <PiFileText />, 'matrícula, CAR, CCIR, ITR, licenças'],
];

export function ProdutorPanel() {
  const { me, org, setOrgId, reloadMe } = useApp();
  const { data, reload } = useApi<any>('/api/produtor/resumo', [], ['farm_updated', 'documents', 'notification']);
  const [silo, setSilo] = useState(false);
  const farms = data?.farms ?? [];
  const farm = farms.find((f: any) => f.id === org?.id) ?? farms[0];
  // deixa a fazenda como organização ativa (as telas de talhões, silos e estoque usam ela)
  useEffect(() => { if (farm && org?.id !== farm.id) setOrgId(farm.id); }, [farm?.id]);
  if (!data) return <Loading />;
  const fields = data.fields.filter((x: any) => x.org_id === farm?.id);
  const silos = data.silos.filter((x: any) => x.org_id === farm?.id);
  const docs = data.docs.filter((x: any) => x.org_id === farm?.id).slice(0, 12);
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiGrains /> Painel do produtor rural</h1><p><CargoChip cargo={me?.cargo} small /> Fazenda, lavouras, silos, terras, máquinas, vendas e documentos.</p></div>
        <a className="btn ghost sm" href="#/geral">Painel geral</a></div>
      {!farm ? (data.pode_criar ? <CreateFarm kit={data.kit} onDone={async (id) => { await reloadMe(); setOrgId(id); reload(); }} />
        : <Card><Empty text="Você ainda não tem fazenda. Peça ao administrador para vincular você a uma fazenda (Administração → Organizações → Vincular membro)." /></Card>) : (
        <>
          {farms.length > 1 && <div className="row">{farms.map((f: any) => <button key={f.id} className={`beep-chip ${f.id === farm.id ? 'sel' : ''}`} onClick={() => setOrgId(f.id)}>{f.name}</button>)}</div>}
          <div className="farm-hero">
            <div><div className="farm-hero-name">🌾 {farm.name}</div><div className="small">{farm.city}/{farm.uf} · você é {({ proprietario: 'proprietário(a)', gestor: 'gestor(a)', operador: 'operador(a)' } as Record<string, string>)[farm.role] ?? farm.role}</div></div>
            <div className="farm-hero-saldo"><small>Saldo da fazenda</small><b>{fmt.onc(farm.saldo_cents)}</b></div>
          </div>
          <div className="grid g4">
            <Stat icon={<PiMapTrifold />} label="Área" value={`${fmt.n(farm.area_ha, 1)} ha`} sub={`${farm.propriedades} propriedade(s)`} />
            <Stat icon={<PiPlant />} label="Talhões" value={fields.length} sub={`${farm.operacoes} operação(ões) em andamento`} tone="gold" />
            <Stat icon={<PiWarehouse />} label="Silos e armazéns" value={silos.filter((s: any) => ['silo', 'armazem'].includes(s.type)).length} tone="earth" />
            <Stat icon={<PiTractor />} label="Máquinas" value={farm.maquinas} sub={farm.maquinas ? '' : 'compre ou alugue na Concessionária'} tone="blue" />
          </div>
          <div className="farm-tiles">
            {TILES.map(([to, t, ico, sub]) => (
              <a key={to} className="farm-tile" href={`#${to}`}><span className="farm-tile-ico">{ico}</span><b>{t}</b><span className="tiny muted">{sub}</span>
                {to === '/terras' && data.terras_a_venda > 0 && <Badge tone="gold">{data.terras_a_venda} à venda</Badge>}</a>
            ))}
            <button className="farm-tile" onClick={() => setSilo(true)}><span className="farm-tile-ico"><PiPlus /></span><b>Construir silo</b><span className="tiny muted">mais espaço para a safra</span></button>
          </div>
          {!farm.maquinas && <Alert kind="info">Para trabalhar nos talhões você precisa de máquinas: um trator e o implemento de cada operação (ex.: plantadeira). Compre, financie ou alugue na <a href="#/loja">Concessionária</a>.</Alert>}
          <div className="grid g2">
            <Card title="Talhões e lavouras" actions={<a className="btn ghost sm" href="#/fazenda">Abrir</a>}>
              {!fields.length ? <Empty text="Nenhum talhão. Compre terras para ganhar talhões novos." /> : fields.map((x: any) => (
                <div key={x.id} className="list-item mid"><div style={{ flex: 1, minWidth: 0 }}><b>{x.name}</b> <span className="small muted">· {fmt.n(x.area_ha, 1)} ha · {x.property}</span>
                  <div className="small"><Badge>{label(x.state)}</Badge>{x.crop ? ` ${x.crop}` : ''}</div>
                  {x.progress != null && <Bar pct={x.progress} />}</div></div>
              ))}
            </Card>
            <Card title="Silos, depósito e diesel" actions={<button className="btn ghost sm" onClick={() => setSilo(true)}><PiPlus /> Silo</button>}>
              {silos.map((x: any) => {
                const pct = x.capacity ? (x.used / x.capacity) * 100 : 0;
                return <a key={x.id} className="silo-row" href={`#/silos/${x.id}`}><div style={{ flex: 1, minWidth: 0 }}><b>{x.name}</b>
                  <div className="tiny muted">{label(x.type)} · {fmt.qty(x.used, x.capacity_unit)} de {fmt.qty(x.capacity, x.capacity_unit)}{x.product ? ` · ${x.product}` : ''}</div>
                  <Bar pct={pct} color={pct > 90 ? 'var(--vermelho)' : pct > 70 ? 'var(--laranja)' : 'var(--verde)'} /></div><span className="small">{fmt.pct(pct, 0)}</span></a>;
              })}
            </Card>
          </div>
          <Card title="Documentos da fazenda" actions={<a className="btn ghost sm" href="#/documentos">Ver todos</a>}>
            {!docs.length ? <Empty text="Os documentos aparecem aqui assim que a fazenda é criada (pode levar alguns segundos)." /> : docs.map((d: any) => (
              <a key={d.id} className="docs-row" href={`#/documentos/${d.id}`}><PiFileText /><span style={{ flex: 1, minWidth: 0 }}><b>{DOC_KINDS[d.kind as DocKind]?.name ?? d.title}</b>
                <span className="tiny muted" style={{ display: 'block' }}>{d.number ? `nº ${d.number} · ` : ''}{fmt.dateTime(d.created_at)}</span></span><span className="small muted">abrir</span></a>
            ))}
            <p className="tiny muted">Documentos virtuais do jogo, sem valor fiscal ou jurídico.</p>
          </Card>
          {silo && <BuildSilo farm={farm} kit={data.kit} onClose={() => setSilo(false)} onDone={() => { setSilo(false); reload(); }} />}
        </>
      )}
    </div>
  );
}
