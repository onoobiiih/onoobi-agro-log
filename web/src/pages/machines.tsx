import { useState } from 'react';
import { PiBarn, PiMapTrifold, PiStorefront, PiWrench } from 'react-icons/pi';
import { api, fmt, label, newKey, useAction, useApi, useApp, useRoute } from '../lib';
import { MyProperties, RealEstateMarket } from './agronomy';
import { Alert, Badge, Bar, Card, Empty, Field, Loading, Modal, Tabs } from '../ui';
import { askConfirm } from '../confirm';

const CATS: Record<string, string> = {
  trator: 'Tratores', colheitadeira: 'Colheitadeiras', plataforma: 'Plataformas de colheita', plantadeira: 'Plantadeiras', semeadora: 'Semeadoras',
  pulverizador_autopropelido: 'Pulverizadores autopropelidos', pulverizador_arrasto: 'Pulverizadores de arrasto', distribuidor_fertilizante: 'Distribuidores de fertilizante',
  distribuidor_calcario: 'Distribuidores de calcário', subsolador: 'Subsoladores', grade: 'Grades', arado: 'Arados', carreta_graneleira: 'Carretas graneleiras',
  irrigacao: 'Irrigação', drone: 'Drones agrícolas', caminhao_agricola: 'Caminhões agrícolas', cultivador: 'Cultivadores',
};

export function GaragePage() {
  const { org } = useApp();
  const { data, reload } = useApi<any[]>(org ? `/api/machines?org_id=${org.id}` : null, [org?.id], ['farm_updated', 'tick']);
  const { run, busy } = useAction();
  if (!org) return <Empty text="Selecione uma organização." />;
  if (!data) return <Loading />;
  const counts = data.reduce((a: any, m) => ((a[m.status] = (a[m.status] ?? 0) + 1), a), {});
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiBarn /> Garagem agrícola</h1><p>{data.length} máquinas · {Object.entries(counts).map(([k, v]) => `${v} ${label(k).toLowerCase()}`).join(' · ')}</p></div><a className="btn" href="#/loja">Concessionária</a></div>
      {!data.length ? <Empty text="Nenhuma máquina." /> : (
        <div className="grid auto">
          {data.map((m) => (
            <Card key={m.id} flat>
              <div className="row between"><Badge tone="earth">{CATS[m.category] ?? m.category}</Badge><Badge k={m.status} /></div>
              <h3 style={{ marginTop: 8 }}>{m.brand} {m.model}</h3>
              <div className="small muted">{m.nickname ?? (m.ownership !== 'propria' ? label(m.ownership) : ' ')}{m.power_hp ? ` · ${m.power_hp} cv` : m.required_power_hp ? ` · exige ${m.required_power_hp} cv` : ''}</div>
              {m.current_job && <div className="small" style={{ marginTop: 4 }}>Trabalhando: {m.current_job.op} em {m.current_job.field}</div>}
              <div className="small" style={{ marginTop: 8 }}>Conservação {fmt.pct(m.condition_pct, 0)}</div>
              <Bar pct={m.condition_pct} color={m.condition_pct > 60 ? 'var(--verde)' : m.condition_pct > 35 ? 'var(--amarelo)' : 'var(--vermelho)'} />
              <div className="small muted" style={{ marginTop: 6 }}>Horímetro {fmt.n(m.hour_meter, 0)} h · {fmt.n(m.hours_since_service, 0)} h desde a revisão · vida útil {fmt.n(m.lifespan_hours, 0)} h</div>
              <div className="small muted">Revenda estimada: {fmt.onc(m.resale_cents)}</div>
              <div className="row" style={{ marginTop: 10 }}>
                <select className="input" style={{ flex: 1, minWidth: 120 }} defaultValue="" disabled={busy || !['disponivel', 'danificada'].includes(m.status)} onChange={async (e) => {
                  const kind = e.target.value; e.target.value = '';
                  if (kind && await run(() => api(`/api/machines/${m.id}/maintenance`, { body: { kind } }), (r: any) => `Manutenção agendada: ${fmt.onc(r.cost_cents)}`)) reload();
                }} aria-label="Manutenção">
                  <option value="">Manutenção…</option><option value="troca_oleo">Troca de óleo</option><option value="preventiva">Preventiva</option><option value="pneus">Pneus</option><option value="pecas">Substituir peças</option><option value="corretiva">Corretiva (recupera até 95%)</option>
                </select>
                {m.ownership !== 'alugada' && <button className="btn ghost sm" disabled={busy || m.status !== 'disponivel'} onClick={async () => { if (await askConfirm(`Vender por ${fmt.onc(m.resale_cents)}?`) && await run(() => api(`/api/machines/${m.id}/sell`, { body: {} }), 'Máquina vendida')) reload(); }}>Vender</button>}
              </div>
            </Card>
          ))}
        </div>
      )}
      <Alert kind="info"><PiWrench /> Cada operação consome horas de vida útil e diesel; máquinas gastas rendem menos. Uma máquina nunca trabalha em dois talhões ao mesmo tempo.</Alert>
    </div>
  );
}

export function StorePage() {
  const { org } = useApp();
  const { data } = useApi<any[]>('/api/machine-models');
  const [cat, setCat] = useState('trator');
  const [buy, setBuy] = useState<any>(null);
  if (!data) return <Loading />;
  const cats = [...new Set(data.map((m) => m.category))];
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiStorefront /> Concessionária virtual</h1><p>Compra, financiamento pelo ONOOBI BANK, aluguel e entrega com frete de equipamento.</p></div></div>
      <Alert kind="info">As marcas do catálogo inicial são fictícias. O administrador pode cadastrar outras marcas e modelos — sem usar logotipos ou imagens sem autorização.</Alert>
      <Tabs tabs={cats.map((c) => [c, CATS[c] ?? c])} value={cat} onChange={setCat} />
      <div className="grid auto">
        {data.filter((m) => m.category === cat).map((m) => (
          <Card key={m.id} flat>
            <div className="row between"><b>{m.brand}</b>{m.fictional_brand && <Badge tone="gold">marca fictícia</Badge>}</div>
            <h3 style={{ margin: '4px 0' }}>{m.model}</h3>
            <div className="small">
              {m.power_hp && <div>Potência: <b>{m.power_hp} cv</b></div>}
              {m.required_power_hp && <div>Potência exigida: <b>{m.required_power_hp} cv</b></div>}
              {m.work_width_m && <div>Largura de trabalho: <b>{fmt.n(m.work_width_m, 1)} m</b>{m.work_speed_kmh ? ` · ${fmt.n(m.work_speed_kmh, 1)} km/h` : ''}</div>}
              {m.ha_per_hour && <div>Capacidade operacional: <b>{fmt.n(m.ha_per_hour, 1)} ha/h</b></div>}
              {m.fuel_lph > 0 && <div>Consumo: {fmt.n(m.fuel_lph, 1)} L/h</div>}
              <div>Vida útil: {fmt.n(m.lifespan_hours, 0)} h · manutenção {fmt.onc(m.maintenance_cents_per_hour)}/h</div>
              {m.operations.length > 0 && <div className="muted">Operações: {m.operations.map(label).join(', ')}</div>}
            </div>
            <div className="row between" style={{ marginTop: 10 }}><b style={{ fontSize: '1.1rem' }}>{fmt.onc(m.price_cents)}</b>{org && <button className="btn sm" onClick={() => setBuy(m)}>Adquirir</button>}</div>
          </Card>
        ))}
      </div>
      {buy && org && <BuyMachine model={buy} orgId={org.id} onClose={() => setBuy(null)} />}
    </div>
  );
}

function BuyMachine({ model, orgId, onClose }: { model: any; orgId: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ mode: 'avista', delivery: 'frete', months: '36', days: '7', key: newKey() });
  return (
    <Modal title={`${model.brand} ${model.model}`} onClose={onClose}>
      <div className="form-grid">
        <Field label="Modalidade"><select className="input" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}><option value="avista">À vista</option><option value="financiado">Financiar 80% (ONOOBI BANK)</option>{model.rental_cents_per_hour && <option value="aluguel">Alugar</option>}</select></Field>
        {f.mode === 'financiado' && <Field label="Prazo (meses)"><input className="input" value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /></Field>}
        {f.mode === 'aluguel' && <Field label="Dias de aluguel"><input className="input" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>}
        {f.mode !== 'aluguel' && <Field label="Entrega"><select className="input" value={f.delivery} onChange={(e) => setF({ ...f, delivery: e.target.value })}><option value="frete">Frete de equipamento (gera carga na central)</option><option value="retirada">Retirada imediata</option></select></Field>}
      </div>
      <p className="small">{f.mode === 'aluguel' ? `Custo: ${fmt.onc((model.rental_cents_per_hour ?? 0) * 10 * Number(f.days || 0))} (10 h/dia)` : `Preço: ${fmt.onc(model.price_cents)}`}</p>
      <button className="btn" disabled={busy} onClick={async () => {
        const r = f.mode === 'aluguel'
          ? await run(() => api('/api/machines/rent', { body: { org_id: orgId, model_id: model.id, days: Number(f.days) } }), 'Máquina alugada')
          : await run(() => api('/api/machines/buy', { body: { org_id: orgId, model_id: model.id, payment: f.mode, months: Number(f.months), delivery: f.delivery, request_key: f.key } }),
              (x: any) => (x.freight_id ? 'Compra concluída — frete de transporte publicado' : 'Compra concluída'));
        if (r) onClose();
      }}>Confirmar</button>
    </Modal>
  );
}

export function LandPage() {
  const { query } = useRoute();
  const [tab, setTab] = useState(query.get('aba') ?? 'sistema');
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiMapTrifold /> Terras e imóveis rurais</h1><p>Compre áreas novas do sistema, negocie propriedades com outros jogadores (venda ou arrendamento) e acompanhe os seus contratos. Tudo em ONC, a moeda virtual do jogo.</p></div></div>
      <Tabs tabs={[['sistema', 'Terras novas'], ['jogadores', 'Mercado de imóveis'], ['minhas', 'Minhas']]} value={tab} onChange={setTab} />
      {tab === 'sistema' ? <SystemLand /> : tab === 'jogadores' ? <RealEstateMarket /> : <MyProperties />}
    </div>
  );
}

function SystemLand() {
  const { org, me } = useApp();
  const { data, reload } = useApi<any[]>('/api/land/listings');
  const { run, busy } = useAction();
  if (!data) return <Loading />;
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="small muted">Áreas em diferentes regiões do Brasil. Cada compra cria uma propriedade com o primeiro talhão desenhado e os documentos da terra (matrícula, CAR, CCIR, ITR).</div>
      {org?.type !== 'fazenda' && <Alert kind="info">Para comprar terras você precisa de uma fazenda. {me?.cargo?.painel === 'produtor' ? <>Crie a sua no <a href="#/">seu painel</a>.</> : 'Peça ao administrador o cargo de Produtor Rural ou o vínculo com uma fazenda.'}</Alert>}
      {org?.type === 'fazenda' && <div className="small muted">Saldo disponível para comprar: veja em <a href="#/">seu painel</a> ou na <a href="#/carteira">Carteira</a>.</div>}
      {!data.length ? <Empty text="Nenhuma área à venda." /> : (
        <div className="grid auto">
          {data.map((l) => (
            <Card key={l.id} flat>
              <Badge tone="earth">{l.region} · {l.uf}</Badge>
              <h3 style={{ marginTop: 8 }}>{l.title}</h3>
              <div className="small">{l.city}/{l.uf} · {fmt.n(l.area_ha, 0)} ha · solo {l.soil_type} · fertilidade {fmt.n(l.fertility, 0)}</div>
              <div className="small muted">{fmt.onc(l.price_cents / l.area_ha)} por hectare</div>
              <div className="row between" style={{ marginTop: 10 }}><b>{fmt.onc(l.price_cents)}</b>
                {org?.type === 'fazenda' && <button className="btn sm" disabled={busy} onClick={async () => { if (await askConfirm(`Comprar por ${fmt.onc(l.price_cents)}?`) && await run(() => api(`/api/land/${l.id}/buy`, { body: { org_id: org.id } }), 'Terra comprada!')) reload(); }}>Comprar</button>}</div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
