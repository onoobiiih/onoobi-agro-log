// CENTRAL DE FROTA E RASTREAMENTO — transportadora (a própria frota), Operador de Rastreamento, Gerente de Logística e administração (todas).
// No celular a central abre por categorias; cada categoria mostra só o que importa e carrega os dados quando é aberta.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  PiArrowLeft, PiBroadcast, PiCards, PiChatCircleText, PiChartBar, PiCheckSquareOffset, PiClockCountdown, PiGasPump, PiGearSix, PiLock, PiLockOpen, PiMapPin, PiMapTrifold,
  PiMinus, PiPlus, PiPath, PiShieldWarning, PiSteeringWheel, PiTruck, PiFilePdf, PiPaperPlaneRight, PiArrowsOutSimple,
} from 'react-icons/pi';
import { api, fmt, go, store, useAction, useApi, useApp } from '../lib';
import { askConfirm } from '../confirm';
import { mediaSrc } from '../media';
import { Alert, Badge, Card, Empty, Field, Kv, Loading, Modal, useMobile } from '../ui';
import { CONN_LABEL, ESTAB_ICON, Level, ScoreRing, SegLegend, TacoDisc, TacoTimeline, VehicleStatus, hm, openPdf } from '../fleetui';

const TABS: { k: string; label: string; icon: ReactNode; desc: string; count?: (r: any) => [number, string?] | null }[] = [
  { k: 'mapa', label: 'Mapa', icon: <PiMapTrifold />, desc: 'Posição da frota no mapa do jogo' },
  { k: 'mensagens', label: 'Mensagens', icon: <PiChatCircleText />, desc: 'Conversa com os terminais', count: (r) => (r.mensagens_nao_lidas ? [r.mensagens_nao_lidas] : null) },
  { k: 'macros', label: 'Macros e pedidos', icon: <PiCards />, desc: 'Abastecimento, manutenção, desvio, desbloqueio', count: (r) => (r.solicitacoes_pendentes ? [r.solicitacoes_pendentes, 'orange'] : null) },
  { k: 'risco', label: 'Central de risco', icon: <PiShieldWarning />, desc: 'Ocorrências por nível', count: (r) => { const n = r.risco.vermelho + r.risco.laranja + r.risco.amarelo; return n ? [n, r.risco.vermelho ? 'red' : 'orange'] : null; } },
  { k: 'bloqueios', label: 'Bloqueios', icon: <PiLock />, desc: 'Bloqueio operacional seguro', count: (r) => (r.bloqueados ? [r.bloqueados, 'red'] : null) },
  { k: 'rotas', label: 'Rotas e cercas', icon: <PiPath />, desc: 'Planos de viagem e áreas', count: (r) => (r.rotas_propostas ? [r.rotas_propostas, 'orange'] : null) },
  { k: 'checklists', label: 'Checklists', icon: <PiCheckSquareOffset />, desc: 'Inspeção antes da saída', count: (r) => (r.checklists_pendentes ? [r.checklists_pendentes, 'orange'] : null) },
  { k: 'conveniados', label: 'Rede conveniada', icon: <PiMapPin />, desc: 'Postos, oficinas, pátios…' },
  { k: 'cartoes', label: 'Cartões e despesas', icon: <PiGasPump />, desc: 'Limites e comprovantes', count: (r) => (r.despesas_irregulares_7d ? [r.despesas_irregulares_7d, 'red'] : null) },
  { k: 'tacografo', label: 'Tacógrafo', icon: <PiClockCountdown />, desc: 'Disco, jornada e PDF' },
  { k: 'desempenho', label: 'Desempenho', icon: <PiChartBar />, desc: 'Pontuação 0–100 e bônus' },
  { k: 'config', label: 'Regras', icon: <PiGearSix />, desc: 'Checklist, risco, bônus, jornada' },
];
const MOTIVOS: Record<string, string> = {
  administrativo: 'Administrativo', preventivo: 'Preventivo', desvio_rota: 'Desvio de rota', parada_nao_autorizada: 'Parada não autorizada', irregularidade: 'Irregularidade operacional',
  jornada: 'Descumprimento de jornada', sem_autorizacao: 'Falta de autorização de viagem', fraude: 'Tentativa de fraude', emergencia: 'Emergência',
};
const ACOES: [string, string][] = [['notificar', 'Notificar'], ['esclarecimento', 'Pedir esclarecimento'], ['restringir', 'Restringir reservas'], ['bloquear', 'Bloqueio seguro']];

export function FrotaPage({ tab, sub }: { tab?: string; sub?: string }) {
  const { data: esc } = useApi<any>('/api/frota/escopo');
  const [orgF, setOrgF] = useState<string>(() => store.get('onoobi.frota.org') ?? '');
  const mobile = useMobile();
  useEffect(() => { store.set('onoobi.frota.org', orgF); }, [orgF]);
  if (!esc) return <Loading />;
  if (!esc.acesso) return <Alert kind="warn">A central de frota é da transportadora (proprietário ou gestor), do Operador de Rastreamento, do Gerente de Logística e da administração.</Alert>;
  const orgId = esc.todas ? orgF : orgF && esc.empresas.some((o: any) => o.id === orgF) ? orgF : esc.empresas[0]?.id ?? '';
  const q = orgId ? `org_id=${orgId}` : '';
  const ctx: FCtx = { q, orgId, esc };
  const cur = TABS.find((t) => t.k === tab);
  return (
    <div className="stack">
      <div className="page-head">
        <div>
          {tab && <button className="back-link" onClick={() => go(tab === 'veiculo' ? '/frota' : '/frota')}><PiArrowLeft /> Central de frota</button>}
          <h1>{tab === 'veiculo' ? 'Veículo e motorista' : cur?.label ?? 'Central de frota e rastreamento'}</h1>
          <p>{tab ? cur?.desc ?? 'Telemetria, viagem, ocorrências e ações' : 'Veículos, mensagens, macros, risco, bloqueios, rotas, rede, cartões, tacógrafo e desempenho.'}</p>
        </div>
        {(esc.todas || esc.empresas.length > 1) && (
          <select className="input" style={{ maxWidth: 280 }} value={orgId} onChange={(e) => setOrgF(e.target.value)} aria-label="Empresa">
            {esc.todas && <option value="">Todas as frotas</option>}
            {esc.empresas.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </div>
      {tab && tab !== 'veiculo' && !mobile && (
        <div className="seg" role="tablist">{TABS.map((t) => <button key={t.k} className={t.k === tab ? 'on' : ''} onClick={() => go(`/frota/${t.k}`)}>{t.label}</button>)}</div>
      )}
      {!tab && <Overview ctx={ctx} />}
      {tab === 'veiculo' && sub && <VehicleDetail ctx={ctx} id={sub} />}
      {tab === 'mapa' && <MapTab ctx={ctx} />}
      {tab === 'mensagens' && <MessagesTab ctx={ctx} initial={sub} />}
      {tab === 'macros' && <MacrosTab ctx={ctx} />}
      {tab === 'risco' && <RiskTab ctx={ctx} />}
      {tab === 'bloqueios' && <BlocksTab ctx={ctx} />}
      {tab === 'rotas' && <RoutesTab ctx={ctx} />}
      {tab === 'checklists' && <ChecklistsTab ctx={ctx} />}
      {tab === 'conveniados' && <NetworkTab ctx={ctx} />}
      {tab === 'cartoes' && <CardsTab ctx={ctx} />}
      {tab === 'tacografo' && <TachoTab ctx={ctx} initial={sub} />}
      {tab === 'desempenho' && <ScoresTab ctx={ctx} />}
      {tab === 'config' && <ConfigTab ctx={ctx} />}
    </div>
  );
}
interface FCtx { q: string; orgId: string; esc: any }
const withQ = (path: string, q: string, extra = '') => `${path}${q || extra ? '?' : ''}${[q, extra].filter(Boolean).join('&')}`;
function useFleet(ctx: FCtx) {
  const r = useApi<any[]>(withQ('/api/frota/veiculos', ctx.q), [ctx.q], ['bloqueio', 'risco', 'risco_status']);
  useEffect(() => { const t = setInterval(r.reload, 15_000); return () => clearInterval(t); }, [r.reload]);
  return r;
}

// ------------------------------------------------------------------------------------------------ visão geral
function Overview({ ctx }: { ctx: FCtx }) {
  const { data: r, reload } = useApi<any>(withQ('/api/frota/resumo', ctx.q), [ctx.q], ['risco', 'macro', 'bloqueio', 'central_msg', 'checklist', 'rota_proposta', 'risco_status']);
  const { data: veh } = useFleet(ctx);
  useEffect(() => { const t = setInterval(reload, 20_000); return () => clearInterval(t); }, [reload]);
  const [f, setF] = useState('todos');
  if (!r) return <Loading />;
  const list = (veh ?? []).filter((v: any) => f === 'todos' || v.status === f);
  return (
    <>
      <div className="fleet-kpis">
        <div className="kpi"><span>Veículos</span><b>{r.veiculos}</b></div>
        <div className="kpi"><span>Em movimento</span><b>{r.movimento}</b></div>
        <div className="kpi"><span>Parados</span><b>{r.parados}</b></div>
        <div className={`kpi ${r.bloqueados ? 'alert-red' : ''}`}><span>Bloqueados</span><b>{r.bloqueados}</b></div>
        <div className="kpi"><span>Sem sinal</span><b>{r.desconectados}</b></div>
        <div className={`kpi ${r.emergencia ? 'alert-red' : ''}`}><span>Emergência</span><b>{r.emergencia}</b></div>
      </div>
      <div className="cat-grid">
        {TABS.map((t) => {
          const c = t.count?.(r);
          return <button key={t.k} className="cat-tile" onClick={() => go(`/frota/${t.k}`)}>{t.icon}<b>{t.label}</b><small>{t.desc}</small>{c && <span className={`cat-count ${c[1] ?? ''}`}>{c[0]}</span>}</button>;
        })}
      </div>
      <Card title="Veículos" icon={<PiTruck />} open actions={
        <div className="seg">{['todos', 'movimento', 'parado', 'bloqueado', 'desconectado', 'emergencia'].map((k) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{k === 'todos' ? 'Todos' : k === 'desconectado' ? 'Sem sinal' : k[0].toUpperCase() + k.slice(1)}</button>)}</div>}>
        {!veh ? <Loading /> : list.length === 0 ? <Empty text="Nenhum veículo nesta situação." /> : <VehicleList list={list} />}
      </Card>
    </>
  );
}
function VehicleList({ list }: { list: any[] }) {
  return (
    <div className="veh-list">
      {list.map((v) => (
        <button key={v.user_id} className="veh" onClick={() => go(`/frota/veiculo/${v.user_id}`)}>
          <span className={`veh-ico ${v.status}`}><PiTruck /></span>
          <span style={{ minWidth: 0 }}>
            <b className="ellipsis" style={{ display: 'block' }}>{v.driver.split(' — ')[0]} {v.veiculo_app?.plate && <span className="muted small">· {v.veiculo_app.plate}</span>}</b>
            <span className="row" style={{ gap: 6 }}><VehicleStatus s={v.status} />{v.risco !== 'verde' && <Level l={v.risco} />}
              <span className="tiny muted ellipsis">{v.carga ? `${v.carga.code} · ${v.carga.destino}` : 'sem carga'}{v.perto_de ? ` · perto de ${v.perto_de.nome}` : ''}</span></span>
          </span>
          <span className="spd">{v.velocidade_kmh ?? '--'}<small>{v.conn === 'online' ? 'km/h' : CONN_LABEL[v.conn]}</small></span>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ detalhe do veículo
function VehicleDetail({ ctx, id }: { ctx: FCtx; id: string }) {
  const { data: v, reload } = useApi<any>(`/api/frota/veiculos/${id}`, [id], ['bloqueio', 'risco', 'macro', 'central_msg']);
  const { run, busy } = useAction();
  const [blk, setBlk] = useState(false);
  const [msg, setMsg] = useState(false);
  useEffect(() => { const t = setInterval(reload, 10_000); return () => clearInterval(t); }, [reload]);
  if (!v) return <Loading />;
  return (
    <>
      <Card title={v.driver.split(' — ')[0]} icon={<PiSteeringWheel />} open fixed actions={<VehicleStatus s={v.status} />}>
        <div className="row" style={{ gap: 8, marginBottom: 10 }}>
          <button className="btn sm" onClick={() => setMsg(true)}><PiPaperPlaneRight /> Mensagem</button>
          {v.bloqueio ? <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm(`Liberar o veículo de ${v.driver.split(' — ')[0]}?`, { ok: 'Liberar' }) && await run(() => api(`/api/frota/bloqueios/${v.bloqueio.id}/liberar`, { body: {} }), 'Veículo liberado')) reload(); }}><PiLockOpen /> Desbloquear</button>
            : <button className="btn sm danger" onClick={() => setBlk(true)}><PiLock /> Bloquear</button>}
          <button className="btn sm ghost" onClick={() => go(`/frota/tacografo/${id}`)}><PiClockCountdown /> Tacógrafo</button>
          <button className="btn sm ghost" onClick={() => go(`/frota/mensagens/${id}`)}><PiChatCircleText /> Conversa</button>
        </div>
        {v.bloqueio && <Alert kind="error">{v.bloqueio.label} — {v.bloqueio.status === 'aguardando_parada' ? 'aguardando o caminhão parar' : v.bloqueio.status === 'desbloqueio_solicitado' ? 'o motorista pediu desbloqueio' : 'ativo'}</Alert>}
        <div className="grid g2" style={{ marginTop: 10 }}>
          <Kv items={[['Conexão', CONN_LABEL[v.conn]], ['Atualizado', fmt.dateTime(v.atualizado_em)], ['Velocidade', v.velocidade_kmh != null ? `${v.velocidade_kmh} km/h (limite ${v.limite_kmh || '—'})` : '—'],
            ['Motor', v.motor == null ? '—' : v.motor ? 'ligado' : 'desligado'], ['Combustível', v.combustivel_l != null ? `${fmt.n(v.combustivel_l, 0)} L (${fmt.n(v.combustivel_pct, 0)}%)` : '—'],
            ['Hodômetro', v.hodometro_km != null ? `${fmt.n(v.hodometro_km, 0)} km` : '—'], ['Km na viagem', v.km_viagem != null ? `${fmt.n(v.km_viagem, 1)} km` : '—']]} />
          <Kv items={[['Caminhão (jogo)', v.caminhao_jogo ? `${v.caminhao_jogo.brand ?? ''} ${v.caminhao_jogo.name ?? ''}` : '—'], ['Implemento (jogo)', v.implemento_jogo?.name ?? '—'],
            ['Veículo no app', v.veiculo_app ? `${v.veiculo_app.plate} · ${v.veiculo_app.model}` : '—'], ['Perto de', v.perto_de?.nome ?? '—'],
            ['Posição (mapa do jogo)', v.posicao ? `x ${fmt.n(v.posicao.x, 0)} · z ${fmt.n(v.posicao.z, 0)}` : '—'], ['Avaria da carga', v.dano_carga_pct != null ? `${v.dano_carga_pct}%` : '—'],
            ['Origem dos dados', v.origem_dados]]} />
        </div>
      </Card>
      {v.carga && (
        <Card title={`Carga ${v.carga.code}`} icon={<PiTruck />}>
          <Kv items={[['Produto', v.carga.produto], ['Peso', v.carga.peso_kg ? fmt.t(v.carga.peso_kg) : '—'], ['Origem', v.carga.origem], ['Destino', v.carga.destino],
            ['Prazo (simulação)', fmt.dateTime(v.carga.prazo_sim)], ['GPS do jogo', v.nav_km != null ? `${fmt.n(v.nav_km, 0)} km · ${hm(v.nav_min_jogo)} (jogo)` : '—'],
            ['Trabalho no jogo', v.trabalho_jogo ? `${v.trabalho_jogo.source_city} → ${v.trabalho_jogo.destination_city}` : '—']]} />
          {v.plano && <div className="small muted" style={{ marginTop: 8 }}>Plano: {fmt.n(v.plano.distancia_km, 0)} km{v.plano.rodovias?.length ? ` · ${v.plano.rodovias.join(', ')}` : ''} · cerca da rota: {v.plano.coordenadas}</div>}
        </Card>
      )}
      <Card title="Trajeto (últimas 6 h)" icon={<PiMapTrifold />}>
        {v.trajeto.length < 2 ? <Empty text="Sem trajeto registrado pela telemetria nas últimas horas." /> : <GameMap vehicles={[v]} trail={v.trajeto} />}
      </Card>
      <Card title="Paradas e jornada (24 h)" icon={<PiClockCountdown />}>
        <Kv items={[['Direção', hm(v.jornada.direcao_min)], ['Descanso', hm(v.jornada.descanso_min)], ['Parado', hm(v.jornada.parado_min)], ['Distância', `${fmt.n(v.jornada.km, 1)} km`]]} />
        {v.paradas.length > 0 && <table className="table" style={{ marginTop: 8 }}><thead><tr><th>Início</th><th>Duração</th><th>Tipo</th></tr></thead>
          <tbody>{v.paradas.map((p: any, i: number) => <tr key={i}><td>{fmt.dateTime(p.ini)}</td><td>{Math.round(p.min)} min</td><td>{p.tipo}</td></tr>)}</tbody></table>}
      </Card>
      <Card title="Macros recentes" icon={<PiCards />}>
        {v.macros.length === 0 ? <Empty text="Nenhuma macro." /> : v.macros.map((m: any) => <div key={m.id} className="list-item"><div style={{ flex: 1 }}><b>{m.label}</b><div className="tiny muted">{fmt.dateTime(m.created_at)} · {m.posicao_origem === 'telemetria' ? `x ${fmt.n(m.game_x, 0)} z ${fmt.n(m.game_z, 0)}` : 'sem posição (jogo desconectado)'}</div></div><Badge k={m.status} /></div>)}
      </Card>
      <Card title="Ocorrências" icon={<PiShieldWarning />}>
        {v.riscos.length === 0 ? <Empty text="Nenhuma ocorrência." /> : v.riscos.map((r: any) => <div key={r.id} className="list-item"><Level l={r.level} /><div style={{ flex: 1 }}><b>{r.title}</b><div className="tiny muted">{fmt.dateTime(r.created_at)} · {r.origem} · {r.status}</div></div></div>)}
      </Card>
      <Card title="Eventos da telemetria" icon={<PiBroadcast />}>
        {v.eventos.length === 0 ? <Empty text="Sem eventos." /> : <div className="table-wrap"><table className="table"><tbody>{v.eventos.slice(0, 20).map((e: any, i: number) => <tr key={i}><td className="tiny">{fmt.dateTime(e.created_at)}</td><td>{e.type.replace(/^jogo:/, 'jogo: ').replace(/_/g, ' ')}</td><td className="tiny muted">{e.origin}</td></tr>)}</tbody></table></div>}
      </Card>
      {blk && <BlockModal userId={id} name={v.driver} onClose={() => setBlk(false)} onDone={reload} />}
      {msg && <SendModal to={[id]} name={v.driver} onClose={() => setMsg(false)} />}
    </>
  );
}

function BlockModal({ userId, name, onClose, onDone, drivers }: { userId?: string; name?: string; onClose: () => void; onDone: () => void; drivers?: any[] }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ user_id: userId ?? '', motivo: 'preventivo', note: '' });
  return (
    <Modal title={`Bloquear ${name ? name.split(' — ')[0] : 'veículo'}`} onClose={onClose}>
      <div className="stack">
        {!userId && <Field label="Motorista"><select className="input" value={f.user_id} onChange={(e) => setF({ ...f, user_id: e.target.value })}><option value="">Escolha…</option>{(drivers ?? []).map((d) => <option key={d.user_id} value={d.user_id}>{d.driver}</option>)}</select></Field>}
        <Field label="Motivo"><select className="input" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })}>{Object.entries(MOTIVOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Observação para o motorista"><input className="input" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Alert kind="info">Se o caminhão estiver em movimento, o bloqueio fica programado e só vale quando ele parar. O jogo não é desligado: o bloqueio impede, no app, reservar frete, sair do pátio, entrar nas filas e concluir entregas.</Alert>
        <button className="btn danger" disabled={busy || !f.user_id} onClick={async () => { if (await run(() => api('/api/frota/bloqueios', { body: f }), (b: any) => (b.status === 'ativo' ? 'Veículo bloqueado' : 'Bloqueio programado: aplica quando parar'))) { onDone(); onClose(); } }}><PiLock /> Bloquear</button>
      </div>
    </Modal>
  );
}
function SendModal({ to, name, orgId, onClose }: { to: string[] | 'frota'; name?: string; orgId?: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ body: '', priority: 'normal', requires_ack: false, quick: 'Ciente, OK' });
  return (
    <Modal title={to === 'frota' ? 'Mensagem para toda a frota' : `Mensagem para ${name?.split(' — ')[0] ?? 'motorista'}`} onClose={onClose}>
      <div className="stack">
        <Field label="Mensagem"><textarea className="input" style={{ fontFamily: 'inherit', minHeight: 90 }} maxLength={1000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div className="form-grid">
          <Field label="Prioridade"><select className="input" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente (som triplo)</option></select></Field>
          <Field label="Respostas rápidas (vírgula)"><input className="input" value={f.quick} onChange={(e) => setF({ ...f, quick: e.target.value })} /></Field>
        </div>
        <label className="row small"><input type="checkbox" checked={f.requires_ack} onChange={(e) => setF({ ...f, requires_ack: e.target.checked })} /> Exigir confirmação de leitura antes de o motorista seguir operando</label>
        <button className="btn" disabled={busy || !f.body.trim()} onClick={async () => {
          const r = await run(() => api('/api/frota/mensagens', { body: { to, org_id: orgId || undefined, body: f.body, priority: f.priority, requires_ack: f.requires_ack, quick_replies: f.quick.split(',').map((x) => x.trim()).filter(Boolean) } }), (x: any) => `Enviada para ${x.enviados} terminal(is)`);
          if (r) onClose();
        }}><PiPaperPlaneRight /> Enviar</button>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ mapa (coordenadas do jogo)
const VCOLOR: Record<string, string> = { movimento: '#3f9b5f', parado: '#7d8a82', bloqueado: '#c62828', desconectado: '#b0b7b3', emergencia: '#ff1744' };
export function GameMap({ vehicles = [], places = [], estabs = [], fences = [], plans = [], trail }: { vehicles?: any[]; places?: any[]; estabs?: any[]; fences?: any[]; plans?: any[]; trail?: any[] }) {
  const pts: [number, number][] = [
    ...vehicles.filter((v) => v.posicao?.x != null).map((v) => [v.posicao.x, v.posicao.z] as [number, number]),
    ...(trail ?? []).map((s) => [s.game_x, s.game_z] as [number, number]),
    ...estabs.map((e) => [e.game_x, e.game_z] as [number, number]), ...fences.map((f) => [f.game_x, f.game_z] as [number, number]),
    ...(vehicles.length + estabs.length + fences.length + (trail?.length ?? 0) ? [] : places.map((p) => [p.x, p.z] as [number, number])),
  ];
  const base = useMemo(() => {
    if (!pts.length) return { x: -1000, z: -1000, w: 2000, h: 2000 };
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    let x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const pad = Math.max(800, (x1 - x0) * 0.12, (z1 - z0) * 0.12);
    x0 -= pad; x1 += pad; z0 -= pad; z1 += pad;
    const w = Math.max(x1 - x0, (z1 - z0) * 1.6), h = w / 1.6;
    return { x: (x0 + x1) / 2 - w / 2, z: (z0 + z1) / 2 - h / 2, w, h };
  }, [JSON.stringify(pts.slice(0, 50))]);
  const [view, setView] = useState(base);
  useEffect(() => setView(base), [base]);
  const drag = useRef<{ x: number; y: number; v: typeof view } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const k = view.w / 1000;   // unidades do mapa por pixel lógico
  const zoom = (f: number) => setView((v) => ({ x: v.x + (v.w * (1 - f)) / 2, z: v.z + (v.h * (1 - f)) / 2, w: v.w * f, h: v.h * f }));
  return (
    <div style={{ position: 'relative' }}>
      <svg ref={svgRef} className="gmap" viewBox={`${view.x} ${view.z} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet"
        onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, v: view }; }}
        onPointerMove={(e) => { const d = drag.current; if (!d || !svgRef.current) return; const r = svgRef.current.getBoundingClientRect(); const s = d.v.w / r.width; setView({ ...d.v, x: d.v.x - (e.clientX - d.x) * s, z: d.v.z - (e.clientY - d.y) * s }); }}
        onPointerUp={() => { drag.current = null; }} onWheel={(e) => zoom(e.deltaY > 0 ? 1.15 : 0.87)} role="img" aria-label="Mapa da frota em coordenadas do jogo">
        {fences.map((f) => <circle key={f.id} cx={f.game_x} cy={f.game_z} r={f.raio_m} className={f.kind === 'restrito' ? 'fence-bad' : 'fence-ok'} strokeWidth={2 * k} />)}
        {plans.map((p, i) => { const line = [p.origem, ...(p.pontos ?? []), p.destino].filter((q: any) => q?.x != null); return line.length > 1 ? <polyline key={i} className="route" points={line.map((q: any) => `${q.x},${q.z}`).join(' ')} strokeWidth={3 * k} strokeDasharray={`${2 * k} ${6 * k}`} /> : null; })}
        {trail && trail.length > 1 && <polyline className="trail" points={trail.map((s) => `${s.game_x},${s.game_z}`).join(' ')} strokeWidth={2.5 * k} />}
        {places.map((p) => <g key={p.id}><circle cx={p.x} cy={p.z} r={3 * k} className="place" />{p.kind === 'cidade' && <text x={p.x + 5 * k} y={p.z + 4 * k} className="place-label" style={{ fontSize: 11 * k, strokeWidth: 3 * k }}>{p.name}</text>}</g>)}
        {estabs.map((e) => <g key={e.id}><circle cx={e.game_x} cy={e.game_z} r={7 * k} className="estab" strokeWidth={2 * k} /><text x={e.game_x} y={e.game_z + 4 * k} textAnchor="middle" style={{ fontSize: 9 * k }}>{ESTAB_ICON[e.kind] ?? '•'}</text></g>)}
        {vehicles.filter((v) => v.posicao?.x != null).map((v) => (
          <g key={v.user_id} style={{ cursor: 'pointer' }} onClick={() => go(`/frota/veiculo/${v.user_id}`)}>
            <circle cx={v.posicao.x} cy={v.posicao.z} r={8 * k} fill={VCOLOR[v.status] ?? '#3f9b5f'} className="veh-dot" strokeWidth={3 * k} />
            <text x={v.posicao.x + 11 * k} y={v.posicao.z + 4 * k} className="veh-label" style={{ fontSize: 12 * k, strokeWidth: 4 * k }}>{v.driver?.split(' — ')[0]?.split(' ')[0]}{v.velocidade_kmh != null ? ` ${v.velocidade_kmh}` : ''}</text>
          </g>
        ))}
      </svg>
      <div className="gps-ctrls">
        <button className="icon-btn" onClick={() => zoom(0.7)} aria-label="Aproximar"><PiPlus /></button>
        <button className="icon-btn" onClick={() => zoom(1.4)} aria-label="Afastar"><PiMinus /></button>
        <button className="icon-btn" onClick={() => setView(base)} aria-label="Enquadrar"><PiArrowsOutSimple /></button>
      </div>
    </div>
  );
}
function MapTab({ ctx }: { ctx: FCtx }) {
  const { data, reload } = useApi<any>(withQ('/api/frota/mapa', ctx.q), [ctx.q]);
  useEffect(() => { const t = setInterval(reload, 8_000); return () => clearInterval(t); }, [reload]);
  if (!data) return <Loading />;
  return (
    <Card title="Mapa da frota" icon={<PiMapTrifold />} open fixed>
      <GameMap vehicles={data.veiculos} places={data.lugares} estabs={data.estabelecimentos} fences={data.cercas} plans={data.planos} />
      <div className="tiny muted" style={{ marginTop: 6 }}>{data.aviso} {data.veiculos.length === 0 && 'Nenhum veículo com posição recebida da telemetria.'}</div>
      <div className="row tiny" style={{ marginTop: 4 }}>{Object.entries(VCOLOR).map(([k, c]) => <span key={k} className="legend-dot"><i style={{ background: c, borderRadius: '50%' }} />{k}</span>)}</div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ mensagens
function MessagesTab({ ctx, initial }: { ctx: FCtx; initial?: string }) {
  const { data: threads, reload } = useApi<any[]>(withQ('/api/frota/mensagens', ctx.q), [ctx.q], ['central_msg', 'msg_status']);
  const [cur, setCur] = useState<string | null>(initial ?? null);
  const [all, setAll] = useState(false);
  if (!threads) return <Loading />;
  return (
    <Card title="Mensagens dos terminais" icon={<PiChatCircleText />} open fixed actions={<button className="btn sm" onClick={() => setAll(true)}><PiBroadcast /> Para toda a frota</button>}>
      {threads.length === 0 ? <Empty text="Nenhum motorista na frota." /> : (
        <div className="thread">
          <div className="thread-list">
            {threads.map((t) => (
              <button key={t.user_id} className={`thread-item ${cur === t.user_id ? 'on' : ''}`} onClick={() => setCur(t.user_id)}>
                <div className="row between"><b className="ellipsis">{t.driver.split(' — ')[0]}</b>{t.nao_lidas > 0 && <span className="badge red">{t.nao_lidas}</span>}</div>
                <div className="tiny muted ellipsis">{t.ultima ? `${t.ultima.de_motorista ? '' : 'Você: '}${t.ultima.body}` : 'sem mensagens'}</div>
                {t.sem_confirmacao > 0 && <div className="tiny" style={{ color: '#b85b0e' }}>{t.sem_confirmacao} aguardando confirmação</div>}
              </button>
            ))}
          </div>
          {cur ? <Conversation userId={cur} onChange={reload} /> : <Empty text="Escolha um motorista para ver a conversa." />}
        </div>
      )}
      {all && <SendModal to="frota" orgId={ctx.orgId} onClose={() => setAll(false)} />}
    </Card>
  );
}
function Conversation({ userId, onChange }: { userId: string; onChange: () => void }) {
  const { data: msgs, reload } = useApi<any[]>(`/api/frota/mensagens/${userId}`, [userId], ['central_msg', 'msg_status']);
  const { run, busy } = useAction();
  const [f, setF] = useState({ body: '', priority: 'normal', requires_ack: false });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); onChange(); }, [msgs?.length]);
  if (!msgs) return <Loading />;
  return (
    <div className="stack">
      <div className="msg-list" ref={box}>
        {msgs.length === 0 && <Empty text="Nenhuma mensagem ainda." />}
        {msgs.map((m) => (
          <div key={m.id} className={`msg ${m.minha ? 'mine' : ''} ${m.priority === 'urgente' ? 'urgente' : ''}`}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            {m.media_url && <audio controls src={mediaSrc(m.media_url)} style={{ width: '100%', marginTop: 4 }} />}
            <div className="meta"><span>{m.minha ? m.from_name ?? 'central' : 'motorista'}</span><span>{fmt.dateTime(m.created_at)}</span>
              {m.minha && <span>{m.acked_at ? '✓ confirmada' : m.read_at ? '✓✓ lida' : m.delivered_at ? '✓ entregue' : 'enviada'}</span>}
              {m.requires_ack && !m.acked_at && <span style={{ color: '#b85b0e' }}>exige confirmação</span>}{m.priority !== 'normal' && <span>{m.priority}</span>}</div>
          </div>
        ))}
      </div>
      <div className="row" style={{ gap: 6 }}>
        <input className="input" style={{ flex: 1 }} placeholder="Mensagem para o terminal…" maxLength={1000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })}
          onKeyDown={async (e) => { if (e.key === 'Enter' && f.body.trim() && await run(() => api('/api/frota/mensagens', { body: { to: [userId], ...f } }))) { setF({ ...f, body: '' }); reload(); } }} />
        <select className="input" style={{ width: 'auto' }} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })} aria-label="Prioridade"><option value="normal">Normal</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select>
        <button className="btn" disabled={busy || !f.body.trim()} onClick={async () => { if (await run(() => api('/api/frota/mensagens', { body: { to: [userId], ...f } }))) { setF({ ...f, body: '' }); reload(); } }} aria-label="Enviar"><PiPaperPlaneRight /></button>
      </div>
      <label className="row tiny muted"><input type="checkbox" checked={f.requires_ack} onChange={(e) => setF({ ...f, requires_ack: e.target.checked })} /> exigir confirmação de leitura</label>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ macros e pedidos
function MacrosTab({ ctx }: { ctx: FCtx }) {
  const [view, setView] = useState<'pendentes' | 'historico' | 'cadastro'>('pendentes');
  const { data: evs, reload } = useApi<any[]>(withQ('/api/frota/macro-eventos', ctx.q, view === 'pendentes' ? 'status=pendente' : ''), [ctx.q, view], ['macro']);
  const { data: defs, reload: reloadDefs } = useApi<any>(view === 'cadastro' ? withQ('/api/frota/macros', ctx.q) : null, [ctx.q, view]);
  const { run, busy } = useAction();
  const [resp, setResp] = useState<any>(null);
  const [nova, setNova] = useState<any>(null);
  return (
    <>
      <div className="seg">{(['pendentes', 'historico', 'cadastro'] as const).map((k) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{k === 'pendentes' ? 'Pedidos pendentes' : k === 'historico' ? 'Histórico' : 'Macros da empresa'}</button>)}</div>
      {view !== 'cadastro' && (!evs ? <Loading /> : evs.length === 0 ? <Empty text={view === 'pendentes' ? 'Nenhum pedido aguardando a central.' : 'Nenhuma macro registrada.'} /> : (
        <div className="stack">{evs.map((e) => (
          <Card key={e.id} fixed>
            <div className="row between"><b>{e.label}</b><Badge k={e.status} /></div>
            <div className="small muted">{e.driver.split(' — ')[0]}{e.plate ? ` · ${e.plate}` : ''}{e.load_code ? ` · carga ${e.load_code}` : ''} · {fmt.dateTime(e.created_at)}</div>
            <div className="tiny muted">Posição: {e.posicao_origem === 'telemetria' ? `x ${fmt.n(e.game_x, 0)} · z ${fmt.n(e.game_z, 0)} · ${e.speed_kmh ?? 0} km/h${e.fuel_pct != null ? ` · tanque ${fmt.n(e.fuel_pct, 0)}%` : ''}` : 'sem telemetria no momento'}</div>
            {Object.keys(e.data ?? {}).length > 0 && <div className="row" style={{ gap: 6, marginTop: 6 }}>{Object.entries(e.data).map(([k, v]) => <span key={k} className="chip">{k.replace(/_/g, ' ')}: <b>{String(v)}</b></span>)}</div>}
            {e.response && <div className="tiny muted" style={{ marginTop: 4 }}>Resposta: {e.response.texto ?? ''}{e.response.limite_cents ? ` · limite ${fmt.onc(e.response.limite_cents)}` : ''}{e.respondido_por ? ` — ${e.respondido_por}` : ''}{e.response.consumida ? ' · usada' : ''}</div>}
            {e.status === 'pendente' && <div className="row" style={{ gap: 6, marginTop: 8 }}>
              <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/frota/macro-eventos/${e.id}/responder`, { body: { decisao: 'aprovada' } }), 'Aprovado')) reload(); }}>Aprovar</button>
              {['solicitar_abastecimento', 'solicitar_manutencao'].includes(e.code) && <button className="btn sm ghost" onClick={() => setResp(e)}>Aprovar com limite</button>}
              <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm('Reprovar este pedido?') && await run(() => api(`/api/frota/macro-eventos/${e.id}/responder`, { body: { decisao: 'reprovada' } }), 'Reprovado')) reload(); }}>Reprovar</button>
            </div>}
          </Card>
        ))}</div>
      ))}
      {view === 'cadastro' && (!defs ? <Loading /> : (
        <Card title="Macros" icon={<PiCards />} open fixed actions={defs.org_id && <button className="btn sm" onClick={() => setNova({ label: '', tipo: 'informativa', obrigatoria: false, campos: '' })}><PiPlus /> Nova macro</button>}>
          {!defs.org_id && <Alert kind="info">Escolha uma empresa no topo para personalizar a obrigatoriedade das macros dela.{' '}As da lista abaixo valem para todos.</Alert>}
          <div className="table-wrap"><table className="table"><thead><tr><th>Nº</th><th>Macro</th><th>Tipo</th><th>Obrigatória</th><th>Ativa</th><th>Origem</th></tr></thead><tbody>
            {defs.macros.map((m: any) => (
              <tr key={m.id}><td className="mono">{m.numero}</td><td>{m.label}</td><td>{m.tipo}</td>
                <td><input type="checkbox" checked={m.obrigatoria} disabled={busy || (!m.org_id && !defs.org_id && !ctx.esc.admin)} onChange={async (e) => { if (await run(() => api(`/api/frota/macros/${m.id}`, { method: 'PUT', body: { obrigatoria: e.target.checked, org_id: defs.org_id ?? undefined } }), 'Atualizada')) reloadDefs(); }} /></td>
                <td><input type="checkbox" checked={m.active} disabled={busy || m.tipo === 'emergencia' || (!m.org_id && !defs.org_id && !ctx.esc.admin)} onChange={async (e) => { if (await run(() => api(`/api/frota/macros/${m.id}`, { method: 'PUT', body: { active: e.target.checked, org_id: defs.org_id ?? undefined } }), 'Atualizada')) reloadDefs(); }} /></td>
                <td className="tiny muted">{m.org_id ? 'empresa' : 'sistema'}</td></tr>
            ))}
          </tbody></table></div>
        </Card>
      ))}
      {resp && (
        <Modal title={`Aprovar com limite — ${resp.label}`} onClose={() => setResp(null)}>
          <ResponseForm ev={resp} onDone={() => { setResp(null); reload(); }} />
        </Modal>
      )}
      {nova && (
        <Modal title="Nova macro da empresa" onClose={() => setNova(null)}>
          <div className="stack">
            <Field label="Nome"><input className="input" maxLength={60} value={nova.label} onChange={(e) => setNova({ ...nova, label: e.target.value })} /></Field>
            <Field label="Tipo"><select className="input" value={nova.tipo} onChange={(e) => setNova({ ...nova, tipo: e.target.value })}><option value="informativa">Informativa (só registra)</option><option value="solicitacao">Solicitação (a central responde)</option></select></Field>
            <Field label="Campos que o motorista preenche (vírgula)" hint="Ex.: Número do lacre, Peso na balança"><input className="input" value={nova.campos} onChange={(e) => setNova({ ...nova, campos: e.target.value })} /></Field>
            <label className="row small"><input type="checkbox" checked={nova.obrigatoria} onChange={(e) => setNova({ ...nova, obrigatoria: e.target.checked })} /> Obrigatória em toda viagem</label>
            <button className="btn" disabled={busy || nova.label.trim().length < 2} onClick={async () => {
              const campos = nova.campos.split(',').map((x: string) => x.trim()).filter(Boolean).map((l: string) => ({ k: l.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').slice(0, 30) || 'campo', label: l, tipo: /n[uú]mero|peso|valor|litros|km/i.test(l) ? 'numero' : 'texto' }));
              if (await run(() => api('/api/frota/macros', { body: { org_id: defs.org_id, label: nova.label, tipo: nova.tipo, obrigatoria: nova.obrigatoria, campos } }), 'Macro criada')) { setNova(null); reloadDefs(); }
            }}>Criar macro</button>
          </div>
        </Modal>
      )}
    </>
  );
}
function ResponseForm({ ev, onDone }: { ev: any; onDone: () => void }) {
  const { run, busy } = useAction();
  const [lim, setLim] = useState(String(ev.data?.valor ?? ''));
  const [txt, setTxt] = useState('');
  return (
    <div className="stack">
      <div className="small muted">{ev.driver.split(' — ')[0]} pediu {ev.data?.litros ? `${ev.data.litros} L` : ''}{ev.data?.valor ? ` (estimado ${fmt.n(Number(ev.data.valor), 2)} ONC)` : ''}{ev.data?.motivo ? ` — ${ev.data.motivo}` : ''}.</div>
      <Field label="Limite aprovado (ONC)"><input className="input" inputMode="decimal" value={lim} onChange={(e) => setLim(e.target.value)} /></Field>
      <Field label="Mensagem ao motorista"><input className="input" maxLength={300} value={txt} onChange={(e) => setTxt(e.target.value)} /></Field>
      <Alert kind="info">O valor aprovado é debitado agora da carteira da empresa (ONC) e gera comprovante virtual. O próximo abastecimento/manutenção detectado pela telemetria fica coberto por esta autorização.</Alert>
      <button className="btn" disabled={busy || !(Number(lim) > 0)} onClick={async () => { if (await run(() => api(`/api/frota/macro-eventos/${ev.id}/responder`, { body: { decisao: 'aprovada_limite', limite_onc: Number(lim), texto: txt } }), 'Aprovado com limite')) onDone(); }}>Aprovar com limite</button>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ risco
function RiskTab({ ctx }: { ctx: FCtx }) {
  const [st, setSt] = useState('abertos');
  const [lvl, setLvl] = useState('');
  const { data, reload } = useApi<any>(withQ('/api/frota/risco', ctx.q, `status=${st}${lvl ? `&level=${lvl}` : ''}`), [ctx.q, st, lvl], ['risco', 'risco_status']);
  const { run, busy } = useAction();
  const act = async (id: number, status: string) => {
    const resolution = status === 'descartado' ? 'Descartada pela central' : status === 'esclarecimento' ? 'Explique o que aconteceu' : 'Tratada pela central';
    if (await run(() => api(`/api/frota/risco/${id}/resolver`, { body: { status, resolution } }), 'Ocorrência atualizada')) reload();
  };
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <div className="seg">{[['abertos', 'Abertas'], ['resolvido', 'Resolvidas'], ['descartado', 'Descartadas'], ['todos', 'Todas']].map(([k, l]) => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{l}</button>)}</div>
        <div className="seg">{['', 'vermelho', 'laranja', 'amarelo', 'verde'].map((k) => <button key={k} className={lvl === k ? 'on' : ''} onClick={() => setLvl(k)}>{k ? k[0].toUpperCase() + k.slice(1) : 'Todos os níveis'}</button>)}</div>
      </div>
      {!data ? <Loading /> : data.eventos.length === 0 ? <Empty text="Nenhuma ocorrência aqui." /> : (
        <div className="stack">{data.eventos.map((e: any) => (
          <Card key={e.id} fixed>
            <div className="row between"><div className="row" style={{ gap: 8 }}><Level l={e.level} /><b>{e.title}</b></div><Badge k={e.status} /></div>
            <div className="small muted">{e.driver ? `${e.driver.split(' — ')[0]} · ` : ''}{e.load_code ? `carga ${e.load_code} · ` : ''}{fmt.dateTime(e.created_at)} · origem: {e.origem === 'estimado' ? 'estimado pela telemetria' : e.origem}</div>
            {(e.acoes ?? []).length > 0 && <div className="tiny muted">Ações automáticas: {(e.acoes as string[]).map((a) => ACOES.find((x) => x[0] === a)?.[1] ?? a).join(', ')}</div>}
            {e.resolution && <div className="tiny muted">Tratamento: {e.resolution}{e.resolvido_por ? ` — ${e.resolvido_por}` : ''}</div>}
            {['aberto', 'esclarecimento'].includes(e.status) && <div className="row" style={{ gap: 6, marginTop: 8 }}>
              <button className="btn sm" disabled={busy} onClick={() => act(e.id, 'resolvido')}>Resolver</button>
              {e.user_id && e.status !== 'esclarecimento' && <button className="btn sm ghost" disabled={busy} onClick={() => act(e.id, 'esclarecimento')}>Pedir esclarecimento</button>}
              <button className="btn sm ghost" disabled={busy} onClick={() => act(e.id, 'descartado')}>Descartar</button>
              {e.user_id && <button className="btn sm ghost" onClick={() => go(`/frota/veiculo/${e.user_id}`)}>Ver veículo</button>}
            </div>}
          </Card>
        ))}</div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ bloqueios
function BlocksTab({ ctx }: { ctx: FCtx }) {
  const { data, reload } = useApi<any>(withQ('/api/frota/bloqueios', ctx.q), [ctx.q], ['bloqueio']);
  const { data: veh } = useFleet(ctx);
  const { run, busy } = useAction();
  const [nb, setNb] = useState(false);
  if (!data) return <Loading />;
  return (
    <Card title="Bloqueios" icon={<PiLock />} open fixed actions={<button className="btn sm danger" onClick={() => setNb(true)}><PiLock /> Novo bloqueio</button>}>
      <Alert kind="info">{data.limite_sdk}</Alert>
      <div className="stack" style={{ marginTop: 10 }}>
        {data.bloqueios.length === 0 && <Empty text="Nenhum bloqueio registrado." />}
        {data.bloqueios.map((b: any) => (
          <div key={b.id} className="list-item">
            <div style={{ flex: 1 }}>
              <b>{b.driver.split(' — ')[0]}</b> {b.plate && <span className="muted small">· {b.plate}</span>}
              <div className="small">{b.label}{b.note ? ` — ${b.note}` : ''}{b.automatico ? ' · automático' : ''}</div>
              <div className="tiny muted">Pedido {fmt.dateTime(b.requested_at)}{b.solicitado_por ? ` por ${b.solicitado_por}` : ''}{b.applied_at ? ` · aplicado ${fmt.dateTime(b.applied_at)}` : ''}{b.released_at ? ` · liberado ${fmt.dateTime(b.released_at)}${b.liberado_por ? ` por ${b.liberado_por}` : ''}` : ''}</div>
            </div>
            <div className="stack" style={{ alignItems: 'flex-end', gap: 6 }}>
              <Badge k={b.status} tone={['ativo', 'desbloqueio_solicitado'].includes(b.status) ? 'red' : b.status === 'aguardando_parada' ? 'orange' : 'green'}>{b.status.replace(/_/g, ' ')}</Badge>
              {['aguardando_parada', 'ativo', 'desbloqueio_solicitado'].includes(b.status) && <button className="btn sm" disabled={busy} onClick={async () => { if (await askConfirm(`Liberar o veículo de ${b.driver.split(' — ')[0]}?`, { ok: 'Liberar' }) && await run(() => api(`/api/frota/bloqueios/${b.id}/liberar`, { body: {} }), 'Veículo liberado')) reload(); }}><PiLockOpen /> Liberar</button>}
            </div>
          </div>
        ))}
      </div>
      {nb && <BlockModal drivers={veh ?? []} onClose={() => setNb(false)} onDone={reload} />}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ rotas, cercas e lugares
function PointInput({ value, onChange, drivers, places }: { value: any; onChange: (v: any) => void; drivers: any[]; places: any[] }) {
  return (
    <div className="form-grid">
      <Field label="De onde vem a posição"><select className="input" value={value.modo} onChange={(e) => onChange({ ...value, modo: e.target.value })}>
        <option value="motorista">Posição atual de um motorista (telemetria)</option><option value="lugar">Lugar aprendido do mapa</option><option value="coord">Coordenadas do jogo (x, z)</option></select></Field>
      {value.modo === 'motorista' && <Field label="Motorista"><select className="input" value={value.from_user_id ?? ''} onChange={(e) => onChange({ ...value, from_user_id: e.target.value })}><option value="">Escolha…</option>{drivers.filter((d) => d.posicao).map((d) => <option key={d.user_id} value={d.user_id}>{d.driver.split(' — ')[0]}</option>)}</select></Field>}
      {value.modo === 'lugar' && <Field label="Lugar"><select className="input" value={value.place_id ?? ''} onChange={(e) => onChange({ ...value, place_id: e.target.value })}><option value="">Escolha…</option>{places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
      {value.modo === 'coord' && <><Field label="X"><input className="input" inputMode="decimal" value={value.game_x ?? ''} onChange={(e) => onChange({ ...value, game_x: e.target.value })} /></Field>
        <Field label="Z"><input className="input" inputMode="decimal" value={value.game_z ?? ''} onChange={(e) => onChange({ ...value, game_z: e.target.value })} /></Field></>}
    </div>
  );
}
const pointBody = (p: any) => (p.modo === 'motorista' ? { from_user_id: p.from_user_id } : p.modo === 'lugar' ? { place_id: p.place_id } : { game_x: Number(p.game_x), game_z: Number(p.game_z) });
function RoutesTab({ ctx }: { ctx: FCtx }) {
  const { data: plans, reload } = useApi<any[]>(withQ('/api/frota/planos', ctx.q), [ctx.q], ['rota_proposta']);
  const { data: fences, reload: reloadF } = useApi<any[]>(withQ('/api/frota/cercas', ctx.q), [ctx.q]);
  const { data: places, reload: reloadP } = useApi<any[]>(withQ('/api/frota/lugares', ctx.q), [ctx.q]);
  const { data: veh } = useFleet(ctx);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any>(null);
  const [fence, setFence] = useState<any>(null);
  const [place, setPlace] = useState<any>(null);
  return (
    <>
      <Card title="Planos de viagem" icon={<PiPath />} open>
        {!plans ? <Loading /> : plans.length === 0 ? <Empty text="Nenhuma viagem em andamento." /> : plans.map((p) => (
          <div key={p.id} className="list-item">
            <div style={{ flex: 1 }}>
              <b>{p.driver.split(' — ')[0]}</b> · carga {p.load_code} <Badge k={p.status} tone={p.status === 'proposta' ? 'orange' : 'green'}>{p.status}</Badge>
              <div className="small">{p.origem?.cidade ?? '—'} → {p.destino?.cidade ?? '—'} · {fmt.n(p.distancia_km, 0)} km · {p.tempo_min ? hm(p.tempo_min) : '—'}</div>
              <div className="tiny muted">{p.rodovias?.length ? `Rodovias: ${p.rodovias.join(', ')} · ` : ''}{p.pontos?.length ? `${p.pontos.length} ponto(s) de passagem · ` : ''}corredor {fmt.n(p.corredor_m, 0)} (mapa) · coordenadas {p.coordenadas}{p.note ? ` · ${p.note}` : ''}{p.proposto_por ? ` · proposta de ${p.proposto_por}` : ''}</div>
            </div>
            <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
              {p.status === 'proposta' ? <>
                <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/frota/planos/${p.id}/decidir`, { body: { aprovar: true } }), 'Rota aprovada')) reload(); }}>Aprovar</button>
                <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm('Reprovar a rota proposta?') && await run(() => api(`/api/frota/planos/${p.id}/decidir`, { body: { aprovar: false } }), 'Rota reprovada')) reload(); }}>Reprovar</button>
              </> : <button className="btn sm ghost" onClick={() => setEdit({ load_id: p.load_id, rodovias: (p.rodovias ?? []).join(', '), corredor_m: p.corredor_m, note: p.note ?? '', paradas: p.paradas ?? [], pontos: p.pontos ?? [], novo: '' })}>Editar rota</button>}
            </div>
          </div>
        ))}
      </Card>
      <Card title="Cercas virtuais" icon={<PiMapPin />} actions={<button className="btn sm" onClick={() => setFence({ name: '', kind: 'autorizado', raio_m: 1000, modo: 'motorista' })}><PiPlus /> Nova cerca</button>}>
        {!fences ? <Loading /> : fences.length === 0 ? <Empty text="Nenhuma cerca. Cercas avisam a chegada a locais autorizados e a entrada em áreas restritas (com base nas coordenadas do jogo)." /> : fences.map((f) => (
          <div key={f.id} className="list-item"><div style={{ flex: 1 }}><b>{f.name}</b> <Badge tone={f.kind === 'restrito' ? 'red' : 'green'}>{f.kind}</Badge><div className="tiny muted">raio {fmt.n(f.raio_m, 0)} · x {fmt.n(f.game_x, 0)} z {fmt.n(f.game_z, 0)} · {f.empresa ?? 'todas as frotas'}</div></div>
            <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm(`Remover a cerca ${f.name}?`) && await run(() => api(`/api/frota/cercas/${f.id}`, { method: 'DELETE' }), 'Cerca removida')) reloadF(); }}>Remover</button></div>
        ))}
      </Card>
      <Card title="Lugares do mapa do jogo" icon={<PiMapTrifold />} actions={<button className="btn sm ghost" onClick={() => setPlace({ name: '', kind: 'ponto', modo: 'motorista' })}><PiPlus /> Cadastrar lugar</button>}>
        <div className="small muted" style={{ marginBottom: 8 }}>A telemetria aprende onde ficam as cidades e empresas (inclusive de mapas modificados) quando os motoristas engatam e entregam cargas. Esses pontos alimentam o plano de viagem, o desvio de rota e o mapa.</div>
        {!places ? <Loading /> : places.length === 0 ? <Empty text="Nenhum lugar aprendido ainda." /> : <div className="table-wrap"><table className="table"><thead><tr><th>Nome</th><th>Tipo</th><th>Posição</th><th>Origem</th></tr></thead>
          <tbody>{places.slice(0, 100).map((p) => <tr key={p.id}><td>{p.name}</td><td>{p.kind}</td><td className="tiny mono">{fmt.n(p.x, 0)}, {fmt.n(p.z, 0)}</td><td className="tiny muted">{p.source === 'telemetria' ? `telemetria (${p.samples})` : 'manual'}</td></tr>)}</tbody></table></div>}
      </Card>
      {edit && (
        <Modal title="Editar rota autorizada" onClose={() => setEdit(null)}>
          <div className="stack">
            <Field label="Rodovias autorizadas (vírgula)"><input className="input" value={edit.rodovias} onChange={(e) => setEdit({ ...edit, rodovias: e.target.value })} /></Field>
            <Field label="Pontos de passagem" hint="Com pontos de passagem com posição, o desvio do corredor da rota é verificado pela telemetria.">
              <div className="stack" style={{ gap: 4 }}>{edit.pontos.map((p: any, i: number) => <div key={i} className="row between small"><span>{i + 1}. {p.nome}{p.x == null ? ' (sem posição)' : ''}</span><button className="link" onClick={() => setEdit({ ...edit, pontos: edit.pontos.filter((_: any, j: number) => j !== i) })}>remover</button></div>)}
                <div className="row" style={{ gap: 6 }}><select className="input" value={edit.novo} onChange={(e) => setEdit({ ...edit, novo: e.target.value })}><option value="">Adicionar lugar aprendido…</option>{(places ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  <button className="btn sm ghost" disabled={!edit.novo} onClick={() => { const p = places!.find((x) => x.id === edit.novo); setEdit({ ...edit, novo: '', pontos: [...edit.pontos, { nome: p.name, place_id: p.id, x: p.x, z: p.z }] }); }}>Adicionar</button></div></div>
            </Field>
            <Field label="Largura do corredor (unidades do mapa do jogo)"><input className="input" inputMode="numeric" value={edit.corredor_m} onChange={(e) => setEdit({ ...edit, corredor_m: e.target.value })} /></Field>
            <Field label="Paradas obrigatórias (uma por linha)"><textarea className="input" style={{ fontFamily: 'inherit', minHeight: 70 }} value={edit.paradas.map((p: any) => p.descricao).join('\n')}
              onChange={(e) => setEdit({ ...edit, paradas: e.target.value.split('\n').filter((x) => x.trim()).map((d) => ({ tipo: /pernoit/i.test(d) ? 'pernoite' : /descans/i.test(d) ? 'descanso' : /pesag|balan/i.test(d) ? 'pesagem' : /ped[aá]gio/i.test(d) ? 'pedagio' : 'obrigatoria', descricao: d.trim() })) })} /></Field>
            <Field label="Observação"><input className="input" maxLength={500} value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
            <button className="btn" disabled={busy} onClick={async () => {
              const body = { rodovias: edit.rodovias, corredor_m: Number(edit.corredor_m), note: edit.note, paradas: edit.paradas,
                pontos: edit.pontos.map((p: any) => (p.place_id ? { nome: p.nome, place_id: p.place_id } : p.x != null ? { nome: p.nome, x: p.x, z: p.z } : { nome: p.nome })) };
              if (await run(() => api(`/api/frota/planos/carga/${edit.load_id}`, { method: 'PUT', body }), 'Rota atualizada e enviada ao terminal')) { setEdit(null); reload(); }
            }}>Salvar e enviar ao motorista</button>
          </div>
        </Modal>
      )}
      {fence && (
        <Modal title="Nova cerca virtual" onClose={() => setFence(null)}>
          <div className="stack">
            <div className="form-grid"><Field label="Nome"><input className="input" value={fence.name} onChange={(e) => setFence({ ...fence, name: e.target.value })} /></Field>
              <Field label="Tipo"><select className="input" value={fence.kind} onChange={(e) => setFence({ ...fence, kind: e.target.value })}><option value="autorizado">Local autorizado</option><option value="restrito">Área restrita</option></select></Field>
              <Field label="Raio (mapa)"><input className="input" inputMode="numeric" value={fence.raio_m} onChange={(e) => setFence({ ...fence, raio_m: e.target.value })} /></Field></div>
            <PointInput value={fence} onChange={setFence} drivers={veh ?? []} places={places ?? []} />
            <button className="btn" disabled={busy || fence.name.trim().length < 2} onClick={async () => { if (await run(() => api('/api/frota/cercas', { body: { org_id: ctx.orgId || undefined, name: fence.name, kind: fence.kind, raio_m: Number(fence.raio_m), ...pointBody(fence) } }), 'Cerca criada')) { setFence(null); reloadF(); } }}>Criar cerca</button>
          </div>
        </Modal>
      )}
      {place && (
        <Modal title="Cadastrar lugar do mapa" onClose={() => setPlace(null)}>
          <div className="stack">
            <div className="form-grid"><Field label="Nome"><input className="input" value={place.name} onChange={(e) => setPlace({ ...place, name: e.target.value })} /></Field>
              <Field label="Tipo"><select className="input" value={place.kind} onChange={(e) => setPlace({ ...place, kind: e.target.value })}><option value="ponto">Ponto</option><option value="cidade">Cidade</option><option value="empresa">Empresa</option></select></Field>
              <Field label="Mapa/mod (opcional)"><input className="input" value={place.map_mod ?? ''} onChange={(e) => setPlace({ ...place, map_mod: e.target.value })} /></Field></div>
            <PointInput value={place} onChange={setPlace} drivers={veh ?? []} places={[]} />
            <button className="btn" disabled={busy || !place.name.trim()} onClick={async () => { if (await run(() => api(withQ('/api/frota/lugares', ctx.q), { body: { name: place.name, kind: place.kind, map_mod: place.map_mod, ...pointBody(place) } }), 'Lugar cadastrado')) { setPlace(null); reloadP(); } }}>Cadastrar</button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ checklists
function ChecklistsTab({ ctx }: { ctx: FCtx }) {
  const [st, setSt] = useState('enviado');
  const { data, reload } = useApi<any[]>(withQ('/api/frota/checklists', ctx.q, st ? `status=${st}` : ''), [ctx.q, st], ['checklist']);
  const { run, busy } = useAction();
  return (
    <>
      <div className="seg">{[['enviado', 'Aguardando'], ['aprovado', 'Aprovados'], ['reprovado', 'Reprovados'], ['', 'Todos']].map(([k, l]) => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{l}</button>)}</div>
      {!data ? <Loading /> : data.length === 0 ? <Empty text="Nenhum checklist." /> : data.map((c) => (
        <Card key={c.id} fixed>
          <div className="row between"><b>{c.driver.split(' — ')[0]} · carga {c.load_code}</b><Badge k={c.status} /></div>
          <div className="tiny muted">{fmt.dateTime(c.created_at)}{c.plate ? ` · ${c.plate}` : ''}{c.revisado_por ? ` · revisado por ${c.revisado_por}` : ''}</div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>{c.itens.map((i: any) => <span key={i.code} className={`badge ${i.ok ? 'green' : 'red'}`}>{i.ok ? '✓' : '✗'} {i.label}{i.obs ? `: ${i.obs}` : ''}</span>)}</div>
          {c.observacoes && <div className="small" style={{ marginTop: 6 }}>“{c.observacoes}”</div>}
          {c.telemetria && <div className="tiny muted" style={{ marginTop: 4 }}>{c.telemetria.origem === 'telemetria' ? `Leitura da telemetria: tanque ${c.telemetria.combustivel_pct ?? '—'}% · implemento ${c.telemetria.engatado ? 'engatado' : 'não engatado'}` : 'Sem telemetria no envio: só a declaração do motorista.'}</div>}
          {c.fotos?.length > 0 && <div className="row" style={{ gap: 6, marginTop: 6 }}>{c.fotos.map((f: string) => <a key={f} href={mediaSrc(`/media/${f}`)} target="_blank" rel="noreferrer"><img src={mediaSrc(`/media/${f}`)} alt="Foto do checklist" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 10 }} /></a>)}</div>}
          {c.status === 'enviado' && <div className="row" style={{ gap: 6, marginTop: 8 }}>
            <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/frota/checklists/${c.id}/revisar`, { body: { aprovar: true } }), 'Checklist aprovado: saída liberada')) reload(); }}>Aprovar saída</button>
            <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm('Reprovar o checklist? O motorista precisa corrigir e enviar de novo.') && await run(() => api(`/api/frota/checklists/${c.id}/revisar`, { body: { aprovar: false, note: 'Corrija os itens marcados' } }), 'Checklist reprovado')) reload(); }}>Reprovar</button>
          </div>}
        </Card>
      ))}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ rede conveniada
const KINDS: Record<string, string> = { posto: 'Posto de combustível', oficina: 'Oficina mecânica', borracharia: 'Borracharia', autoeletrica: 'Autoelétrica', concessionaria: 'Concessionária', restaurante: 'Restaurante',
  estacionamento: 'Estacionamento', patio_descanso: 'Pátio de descanso', pernoite: 'Ponto de pernoite', centro_manutencao: 'Centro de manutenção', base_operacional: 'Base operacional' };
function NetworkTab({ ctx }: { ctx: FCtx }) {
  const { data, reload } = useApi<any>(withQ('/api/frota/conveniados', ctx.q), [ctx.q]);
  const { data: veh } = useFleet(ctx);
  const { data: places } = useApi<any[]>(withQ('/api/frota/lugares', ctx.q), [ctx.q]);
  const { run, busy } = useAction();
  const [k, setK] = useState('');
  const [ed, setEd] = useState<any>(null);
  if (!data) return <Loading />;
  const list = data.estabelecimentos.filter((e: any) => !k || e.kind === k);
  return (
    <Card title="Rede de estabelecimentos" icon={<PiMapPin />} open fixed actions={<button className="btn sm" onClick={() => setEd({ name: '', kind: 'posto', cidade: '', rodovia: '', raio_m: 600, servicos: '', diesel: '', horario: '', limite: '', status: 'ativo', modo: 'motorista', geral: !ctx.orgId })}><PiPlus /> Cadastrar</button>}>
      <div className="seg" style={{ marginBottom: 10 }}><button className={!k ? 'on' : ''} onClick={() => setK('')}>Todos</button>{Object.entries(KINDS).map(([kk, l]) => <button key={kk} className={k === kk ? 'on' : ''} onClick={() => setK(kk)}>{ESTAB_ICON[kk]} {l.split(' ')[0]}</button>)}</div>
      {list.length === 0 ? <Empty text="Nenhum estabelecimento. Abastecimentos e manutenções fora da rede ficam como irregulares e não são aprovados automaticamente." /> : list.map((e: any) => (
        <div key={e.id} className="list-item">
          <div style={{ fontSize: '1.4rem' }}>{ESTAB_ICON[e.kind]}</div>
          <div style={{ flex: 1 }}>
            <b>{e.name}</b> <Badge tone={e.status === 'ativo' ? 'green' : 'orange'}>{e.status}</Badge> {e.org_id ? <Badge>{e.empresa}</Badge> : <Badge tone="blue">cadastro geral{e.restrito_a?.length ? ' · restrito' : ''}</Badge>}
            <div className="small muted">{KINDS[e.kind]}{e.cidade ? ` · ${e.cidade}` : ''}{e.rodovia ? ` · ${e.rodovia}` : ''}{e.horario ? ` · ${e.horario}` : ''}</div>
            <div className="tiny muted">{e.game_x != null ? `posição no jogo x ${fmt.n(e.game_x, 0)} z ${fmt.n(e.game_z, 0)} (raio ${e.raio_m})` : 'sem posição no mapa: a telemetria não consegue reconhecer o local'}{e.precos?.diesel_s10 ? ` · diesel ${fmt.n(e.precos.diesel_s10, 2)} ONC/L` : ''}{e.limite_despesa_cents ? ` · limite ${fmt.onc(e.limite_despesa_cents)}` : ''}{e.servicos?.length ? ` · ${e.servicos.join(', ')}` : ''} · {e.usos} uso(s)</div>
          </div>
          <div className="stack" style={{ gap: 6, alignItems: 'flex-end' }}>
            {!e.org_id && ctx.orgId && (e.na_rede
              ? <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await run(() => api(`/api/frota/conveniados/${e.id}/rede`, { body: { org_id: ctx.orgId, remover: true } }), 'Removido da rede')) reload(); }}>Tirar da rede</button>
              : <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/frota/conveniados/${e.id}/rede`, { body: { org_id: ctx.orgId } }), 'Homologado na rede da empresa')) reload(); }}>Pôr na rede</button>)}
            {(e.org_id || ctx.esc.admin || ctx.esc.central) && <button className="btn sm ghost" onClick={() => setEd({ id: e.id, name: e.name, kind: e.kind, cidade: e.cidade ?? '', rodovia: e.rodovia ?? '', raio_m: e.raio_m, servicos: (e.servicos ?? []).join(', '), diesel: e.precos?.diesel_s10 ?? '', horario: e.horario ?? '', limite: e.limite_despesa_cents ? e.limite_despesa_cents / 100 : '', status: e.status, modo: 'manter' })}>Editar</button>}
          </div>
        </div>
      ))}
      {ed && (
        <Modal title={ed.id ? 'Editar estabelecimento' : 'Cadastrar estabelecimento'} onClose={() => setEd(null)}>
          <div className="stack">
            <div className="form-grid">
              <Field label="Nome"><input className="input" value={ed.name} onChange={(e) => setEd({ ...ed, name: e.target.value })} /></Field>
              <Field label="Tipo"><select className="input" value={ed.kind} onChange={(e) => setEd({ ...ed, kind: e.target.value })}>{Object.entries(KINDS).map(([kk, l]) => <option key={kk} value={kk}>{l}</option>)}</select></Field>
              <Field label="Cidade"><input className="input" value={ed.cidade} onChange={(e) => setEd({ ...ed, cidade: e.target.value })} /></Field>
              <Field label="Rodovia"><input className="input" value={ed.rodovia} onChange={(e) => setEd({ ...ed, rodovia: e.target.value })} /></Field>
              <Field label="Serviços (vírgula)"><input className="input" value={ed.servicos} onChange={(e) => setEd({ ...ed, servicos: e.target.value })} /></Field>
              <Field label="Diesel S10 (ONC/L)"><input className="input" inputMode="decimal" value={ed.diesel} onChange={(e) => setEd({ ...ed, diesel: e.target.value })} /></Field>
              <Field label="Horário"><input className="input" value={ed.horario} onChange={(e) => setEd({ ...ed, horario: e.target.value })} /></Field>
              <Field label="Limite de despesa (ONC)"><input className="input" inputMode="decimal" value={ed.limite} onChange={(e) => setEd({ ...ed, limite: e.target.value })} /></Field>
              <Field label="Raio de reconhecimento (mapa)"><input className="input" inputMode="numeric" value={ed.raio_m} onChange={(e) => setEd({ ...ed, raio_m: e.target.value })} /></Field>
              <Field label="Situação"><select className="input" value={ed.status} onChange={(e) => setEd({ ...ed, status: e.target.value })}><option value="ativo">Ativo</option><option value="suspenso">Suspenso</option><option value="descredenciado">Descredenciado</option></select></Field>
            </div>
            {ed.id && <label className="row small"><input type="checkbox" checked={ed.modo !== 'manter'} onChange={(e) => setEd({ ...ed, modo: e.target.checked ? 'motorista' : 'manter' })} /> Atualizar a posição no mapa</label>}
            {ed.modo !== 'manter' && <PointInput value={ed} onChange={setEd} drivers={veh ?? []} places={places ?? []} />}
            {!ed.id && (ctx.esc.admin || ctx.esc.central) && <label className="row small"><input type="checkbox" checked={!!ed.geral} onChange={(e) => setEd({ ...ed, geral: e.target.checked })} /> Cadastro geral (disponível para as empresas homologarem)</label>}
            <button className="btn" disabled={busy || ed.name.trim().length < 2} onClick={async () => {
              const body: any = { name: ed.name, kind: ed.kind, cidade: ed.cidade, rodovia: ed.rodovia, raio_m: Number(ed.raio_m), servicos: ed.servicos, horario: ed.horario, status: ed.status,
                precos: ed.diesel !== '' ? { diesel_s10: Number(ed.diesel) } : {}, limite_despesa_onc: ed.limite === '' ? null : Number(ed.limite), ...(ed.modo !== 'manter' ? pointBody(ed) : {}) };
              if (!ed.id && !ed.geral && ctx.orgId) body.org_id = ctx.orgId;
              const ok = ed.id ? await run(() => api(`/api/frota/conveniados/${ed.id}`, { method: 'PUT', body }), 'Atualizado') : await run(() => api('/api/frota/conveniados', { body }), 'Cadastrado');
              if (ok) { setEd(null); reload(); }
            }}>Salvar</button>
          </div>
        </Modal>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ cartões e despesas
function CardsTab({ ctx }: { ctx: FCtx }) {
  const { data: cards, reload } = useApi<any[]>(withQ('/api/frota/cartoes', ctx.q), [ctx.q]);
  const [st, setSt] = useState('');
  const { data: tx, reload: reloadTx } = useApi<any[]>(withQ('/api/frota/transacoes', ctx.q, st ? `status=${st}` : ''), [ctx.q, st]);
  const { data: veh } = useFleet(ctx);
  const { data: net } = useApi<any>(withQ('/api/frota/conveniados', ctx.q), [ctx.q]);
  const { run, busy } = useAction();
  const [ed, setEd] = useState<any>(null);
  const [desp, setDesp] = useState<any>(null);
  return (
    <>
      {!ctx.orgId && <Alert kind="info">Escolha uma empresa no topo para emitir cartões e lançar despesas.</Alert>}
      <Card title="Cartões de abastecimento" icon={<PiGasPump />} open actions={ctx.orgId && <button className="btn sm" onClick={() => setEd({ user_id: '', diario_onc: '', por_viagem_onc: '', litros_max: '', manutencao_onc: '', emergencia_onc: '', combustiveis: 'diesel_s10' })}><PiPlus /> Emitir cartão</button>}>
        {!cards ? <Loading /> : cards.length === 0 ? <Empty text="Nenhum cartão emitido." /> : cards.map((c) => (
          <div key={c.id} className="list-item">
            <div style={{ flex: 1 }}>
              <b className="mono">{c.numero}</b> {!c.active && <Badge tone="red">bloqueado</Badge>}
              <div className="small">{c.driver ? c.driver.split(' — ')[0] : ''}{c.plate ? ` · ${c.plate}` : ''} · {c.empresa}</div>
              <div className="tiny muted">Hoje {fmt.onc(c.gasto_hoje_cents)}{c.limites?.diario_onc ? ` de ${fmt.n(c.limites.diario_onc, 0)} ONC` : ''} · mês {fmt.onc(c.gasto_mes_cents)}{c.limites?.litros_max ? ` · até ${c.limites.litros_max} L` : ''}{c.limites?.por_viagem_onc ? ` · ${fmt.n(c.limites.por_viagem_onc, 0)} ONC/viagem` : ''}</div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn sm ghost" onClick={() => setEd({ id: c.id, ...Object.fromEntries(['diario_onc', 'por_viagem_onc', 'litros_max', 'manutencao_onc', 'emergencia_onc'].map((k) => [k, c.limites?.[k] ?? ''])), combustiveis: (c.combustiveis ?? []).join(', ') })}>Limites</button>
              <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm(c.active ? `Bloquear o cartão ${c.numero}?` : `Reativar o cartão ${c.numero}?`) && await run(() => api(`/api/frota/cartoes/${c.id}`, { method: 'PUT', body: { active: !c.active } }), 'Atualizado')) reload(); }}>{c.active ? 'Bloquear' : 'Reativar'}</button>
            </div>
          </div>
        ))}
      </Card>
      <Card title="Despesas e movimentações" icon={<PiGasPump />} actions={<>
        <div className="seg">{[['', 'Todas'], ['aprovada', 'Aprovadas'], ['irregular', 'Irregulares'], ['negada', 'Negadas']].map(([k, l]) => <button key={k} className={st === k ? 'on' : ''} onClick={() => setSt(k)}>{l}</button>)}</div>
        {ctx.orgId && <button className="btn sm ghost" onClick={() => setDesp({ kind: 'abastecimento', user_id: '', establishment_id: '', valor_onc: '', litros: '', motivo: '' })}><PiPlus /> Lançar</button>}</>}>
        {!tx ? <Loading /> : tx.length === 0 ? <Empty text="Nenhuma despesa." /> : <div className="table-wrap"><table className="table"><thead><tr><th>Quando</th><th>Motorista</th><th>Tipo</th><th>Local</th><th className="right">Valor</th><th>Situação</th><th /></tr></thead><tbody>
          {tx.map((t) => <tr key={t.id}><td className="tiny">{fmt.dateTime(t.created_at)}</td><td>{t.driver?.split(' — ')[0] ?? '—'}</td><td>{t.kind}{t.litros ? ` · ${fmt.n(t.litros, 0)} L` : ''}<div className="tiny muted">{t.origem === 'telemetria' ? 'detectado pela telemetria' : t.origem}</div></td>
            <td className="small">{t.estabelecimento ?? <span className="muted">fora da rede</span>}</td><td className="right">{fmt.onc(t.amount_cents)}</td>
            <td><Badge tone={t.status === 'aprovada' ? 'green' : t.status === 'irregular' ? 'red' : 'orange'}>{t.status}</Badge>{t.motivo && <div className="tiny muted">{t.motivo}</div>}</td>
            <td>{t.comprovante && <button className="icon-btn" aria-label="Comprovante" onClick={() => openPdf(`/api/frota/transacoes/${t.id}/comprovante`, `${t.comprovante}.pdf`)}><PiFilePdf /></button>}</td></tr>)}
        </tbody></table></div>}
      </Card>
      {ed && (
        <Modal title={ed.id ? 'Limites do cartão' : 'Emitir cartão virtual'} onClose={() => setEd(null)}>
          <div className="stack">
            {!ed.id && <Field label="Motorista"><select className="input" value={ed.user_id} onChange={(e) => setEd({ ...ed, user_id: e.target.value })}><option value="">Escolha…</option>{(veh ?? []).map((d) => <option key={d.user_id} value={d.user_id}>{d.driver}</option>)}</select></Field>}
            <div className="form-grid">
              {[['diario_onc', 'Diário (ONC)'], ['por_viagem_onc', 'Por viagem (ONC)'], ['litros_max', 'Litros por abastecimento'], ['manutencao_onc', 'Manutenção (ONC)'], ['emergencia_onc', 'Emergência (ONC)']].map(([k, l]) =>
                <Field key={k} label={l}><input className="input" inputMode="decimal" value={ed[k]} onChange={(e) => setEd({ ...ed, [k]: e.target.value })} /></Field>)}
              <Field label="Combustíveis (vírgula)" hint="diesel_s10, diesel_s500, arla"><input className="input" value={ed.combustiveis} onChange={(e) => setEd({ ...ed, combustiveis: e.target.value })} /></Field>
            </div>
            <button className="btn" disabled={busy || (!ed.id && !ed.user_id)} onClick={async () => {
              const limites = Object.fromEntries(['diario_onc', 'por_viagem_onc', 'litros_max', 'manutencao_onc', 'emergencia_onc'].filter((k) => ed[k] !== '').map((k) => [k, Number(ed[k])]));
              const body = { limites, combustiveis: String(ed.combustiveis).split(',').map((x) => x.trim()).filter(Boolean) };
              const ok = ed.id ? await run(() => api(`/api/frota/cartoes/${ed.id}`, { method: 'PUT', body }), 'Limites atualizados')
                : await run(() => api('/api/frota/cartoes', { body: { ...body, org_id: ctx.orgId, user_id: ed.user_id } }), 'Cartão emitido');
              if (ok) { setEd(null); reload(); }
            }}>Salvar</button>
          </div>
        </Modal>
      )}
      {desp && (
        <Modal title="Lançar despesa" onClose={() => setDesp(null)}>
          <div className="stack">
            <div className="form-grid">
              <Field label="Tipo"><select className="input" value={desp.kind} onChange={(e) => setDesp({ ...desp, kind: e.target.value })}><option value="abastecimento">Abastecimento</option><option value="manutencao">Manutenção</option><option value="emergencia">Emergência</option></select></Field>
              <Field label="Motorista"><select className="input" value={desp.user_id} onChange={(e) => setDesp({ ...desp, user_id: e.target.value })}><option value="">—</option>{(veh ?? []).map((d) => <option key={d.user_id} value={d.user_id}>{d.driver.split(' — ')[0]}</option>)}</select></Field>
              <Field label="Estabelecimento"><select className="input" value={desp.establishment_id} onChange={(e) => setDesp({ ...desp, establishment_id: e.target.value })}><option value="">Fora da rede</option>{(net?.estabelecimentos ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
              <Field label="Valor (ONC)"><input className="input" inputMode="decimal" value={desp.valor_onc} onChange={(e) => setDesp({ ...desp, valor_onc: e.target.value })} /></Field>
              {desp.kind === 'abastecimento' && <Field label="Litros"><input className="input" inputMode="decimal" value={desp.litros} onChange={(e) => setDesp({ ...desp, litros: e.target.value })} /></Field>}
              <Field label="Motivo"><input className="input" value={desp.motivo} onChange={(e) => setDesp({ ...desp, motivo: e.target.value })} /></Field>
            </div>
            <Alert kind="info">A despesa passa pelas mesmas regras do cartão e da rede. Aprovada, é debitada da carteira da empresa em ONC com comprovante virtual; fora das regras, fica registrada como irregular.</Alert>
            <button className="btn" disabled={busy || !(Number(desp.valor_onc) > 0)} onClick={async () => {
              const r = await run(() => api('/api/frota/despesas', { body: { org_id: ctx.orgId, kind: desp.kind, user_id: desp.user_id || null, establishment_id: desp.establishment_id || null, valor_onc: Number(desp.valor_onc), litros: desp.litros === '' ? null : Number(desp.litros), combustivel: desp.kind === 'abastecimento' ? 'diesel_s10' : null, motivo: desp.motivo } }), (t: any) => `Despesa ${t.status}`);
              if (r) { setDesp(null); reloadTx(); reload(); }
            }}>Lançar</button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ tacógrafo
function TachoTab({ ctx, initial }: { ctx: FCtx; initial?: string }) {
  const { data: veh } = useFleet(ctx);
  const [user, setUser] = useState(initial ?? '');
  const [per, setPer] = useState('24');
  const [carga, setCarga] = useState('');
  const range = useMemo(() => { const ate = new Date(); return { de: new Date(ate.getTime() - Number(per) * 3600_000).toISOString(), ate: ate.toISOString() }; }, [per, user]);
  const qs = user ? (carga ? `user_id=${user}&load_id=${carga}` : `user_id=${user}&de=${encodeURIComponent(range.de)}&ate=${encodeURIComponent(range.ate)}`) : '';
  const { data: t } = useApi<any>(user ? `/api/frota/tacografo?${qs}` : null, [qs]);
  const { data: det } = useApi<any>(user ? `/api/frota/veiculos/${user}` : null, [user]);
  return (
    <>
      <Card title="Consulta" icon={<PiClockCountdown />} open fixed>
        <div className="form-grid">
          <Field label="Motorista"><select className="input" value={user} onChange={(e) => { setUser(e.target.value); setCarga(''); }}><option value="">Escolha…</option>{(veh ?? []).map((d) => <option key={d.user_id} value={d.user_id}>{d.driver}</option>)}</select></Field>
          <Field label="Período"><select className="input" value={per} disabled={!!carga} onChange={(e) => setPer(e.target.value)}><option value="24">Últimas 24 h</option><option value="72">Últimos 3 dias</option><option value="168">Últimos 7 dias</option><option value="720">Últimos 30 dias</option></select></Field>
          <Field label="Viagem (carga)"><select className="input" value={carga} onChange={(e) => setCarga(e.target.value)}><option value="">Pelo período</option>{(det?.viagens ?? []).map((v: any) => <option key={v.id} value={v.id}>{v.code} · {v.origem} → {v.destino}</option>)}</select></Field>
        </div>
      </Card>
      {!user ? <Empty text="Escolha um motorista para ver o tacógrafo." /> : !t ? <Loading /> : t.sem_dados ? <Empty text="Sem telemetria neste período: não há registro de tacógrafo." /> : (
        <>
          <div className="fleet-kpis">
            <div className="kpi"><span>Direção</span><b>{hm(t.totais.direcao_min)}</b></div><div className="kpi"><span>Descanso</span><b>{hm(t.totais.descanso_min)}</b></div>
            <div className="kpi"><span>Parado</span><b>{hm(t.totais.parado_min)}</b></div><div className="kpi"><span>Distância</span><b>{fmt.n(t.totais.km, 1)} km</b></div>
            <div className={`kpi ${t.totais.excessos ? 'alert-orange' : ''}`}><span>Excessos</span><b>{t.totais.excessos}</b></div><div className={`kpi ${t.frenagens_bruscas ? 'alert-orange' : ''}`}><span>Frenagens bruscas</span><b>{t.frenagens_bruscas}</b></div>
          </div>
          <Card title="Disco (24 h)" icon={<PiClockCountdown />} open actions={<button className="btn sm ghost" onClick={() => openPdf(`/api/tacografo/pdf?${qs}`, 'tacografo.pdf')}><PiFilePdf /> PDF</button>}>
            <div className="grid g2" style={{ alignItems: 'center' }}>
              <TacoDisc t={t} />
              <div className="stack">
                <SegLegend />
                <Kv items={[['Base de tempo', t.base === 'jogo' ? 'relógio do jogo (acelerado)' : 'tempo real'], ['Vel. máxima', `${t.totais.velocidade_max} km/h`], ['Vel. média', t.totais.velocidade_media ? `${t.totais.velocidade_media} km/h` : '—'],
                  ['Direção contínua máx.', hm(t.totais.direcao_continua_max_min)], ['Sem telemetria', hm(t.totais.sem_sinal_min)], ['Jornadas', String(t.jornadas.length)]]} />
                <div className="tiny muted">{t.origem}</div>
              </div>
            </div>
          </Card>
          <Card title="Gráfico digital" icon={<PiChartBar />}><TacoTimeline t={t} /></Card>
          <Card title={`Infrações (${t.infracoes.length})`} icon={<PiShieldWarning />}>
            {t.infracoes.length === 0 ? <Empty text="Nenhuma infração pelas regras configuradas." /> : t.infracoes.map((i: any, k: number) => <div key={k} className="list-item"><Badge tone={i.tipo === 'velocidade' ? 'orange' : 'red'}>{i.tipo.replace('_', ' ')}</Badge><div style={{ flex: 1 }}>{i.descricao}<div className="tiny muted">{fmt.dateTime(i.em)}</div></div></div>)}
          </Card>
          <Card title="Registros" icon={<PiClockCountdown />}>
            <div className="table-wrap"><table className="table"><thead><tr><th>Início</th><th>Fim</th><th>Atividade</th><th className="right">Duração</th><th className="right">km</th><th className="right">Vel. máx.</th></tr></thead>
              <tbody>{t.segmentos.filter((s: any) => s.min >= 1).slice(-60).reverse().map((s: any, i: number) => <tr key={i}><td className="tiny">{fmt.dateTime(s.ini)}</td><td className="tiny">{fmt.dateTime(s.fim)}</td><td>{({ direcao: 'Direção', parado: 'Parado', descanso: 'Descanso', pausado: 'Jogo pausado', sem_sinal: 'Sem telemetria' } as any)[s.tipo]}</td><td className="right">{Math.round(s.min)} min</td><td className="right">{fmt.n(s.km, 1)}</td><td className="right">{s.vmax}</td></tr>)}</tbody></table></div>
          </Card>
        </>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ desempenho
function ScoresTab({ ctx }: { ctx: FCtx }) {
  const { data, reload } = useApi<any>(withQ('/api/frota/desempenho', ctx.q), [ctx.q]);
  const { run, busy } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading />;
  return (
    <Card title="Pontuação dos motoristas (30 dias)" icon={<PiChartBar />} open fixed actions={ctx.orgId && <button className="btn sm" disabled={busy} onClick={async () => {
      if (!(await askConfirm(`Fechar o período ${fmt.date(data.periodo.de)} a ${fmt.date(data.periodo.ate)}? A pontuação fica no histórico${data.bonus?.ativo ? ' e o bônus configurado é pago da carteira da empresa em ONC' : ''}.`, { ok: 'Fechar período' }))) return;
      const r = await run(() => api('/api/frota/desempenho/fechar', { body: { org_id: ctx.orgId, de: data.periodo.de, ate: data.periodo.ate, pagar_bonus: !!data.bonus?.ativo } }), (x: any) => `Período fechado: ${x.resultados.length} motorista(s)`);
      if (r) reload();
    }}>Fechar período</button>}>
      <div className="small muted" style={{ marginBottom: 10 }}>Calculada só com dados reais (telemetria, entregas, macros e ocorrências). Componentes sem dados ficam de fora e o peso é redistribuído.</div>
      {data.motoristas.length === 0 ? <Empty text="Nenhum motorista." /> : data.motoristas.map((m: any) => (
        <div key={m.user_id} className="list-item" style={{ cursor: 'pointer' }} onClick={() => setOpen(open === m.user_id ? null : m.user_id)}>
          <ScoreRing v={m.score} size={64} />
          <div style={{ flex: 1 }}>
            <b>{m.driver.split(' — ')[0]}</b><div className="small muted">{m.entregas} entrega(s) · {fmt.n(m.km, 0)} km{m.bonus_cents ? ` · bônus previsto ${fmt.onc(m.bonus_cents)}` : ''}{m.sem_dados ? ' · sem dados no período' : ''}</div>
            {open === m.user_id && <div className="stack" style={{ gap: 4, marginTop: 8 }}>{Object.entries(m.componentes).map(([k, c]: any) => (
              <div key={k} className="row between small"><span>{c.label} <span className="tiny muted">(peso {c.peso})</span></span><span><b>{c.valor ?? '—'}</b> <span className="tiny muted">{c.detalhe}</span></span></div>
            ))}</div>}
          </div>
        </div>
      ))}
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ regras
function ConfigTab({ ctx }: { ctx: FCtx }) {
  const { data: cfg, reload } = useApi<any>(ctx.orgId ? `/api/frota/config?org_id=${ctx.orgId}` : null, [ctx.orgId]);
  const { run, busy } = useAction();
  const [f, setF] = useState<any>(null);
  const [glob, setGlob] = useState<any>(null);
  useEffect(() => { if (cfg) setF({ ...cfg, faixas: cfg.bonus?.faixas ?? [], bonus_ativo: !!cfg.bonus?.ativo, risco: cfg.risco ?? {} }); }, [cfg]);
  useEffect(() => { if (cfg && !glob) setGlob({ tacografo: cfg.tacografo, risco: cfg.risco_padrao }); }, [cfg]);
  if (!ctx.orgId) return <Alert kind="info">Escolha uma empresa no topo para configurar as regras da frota dela.</Alert>;
  if (!cfg || !f) return <Loading />;
  const kinds = Object.keys(cfg.tipos_risco).filter((k) => !['chegada_autorizada', 'checklist_pendente'].includes(k));
  const rule = (k: string) => f.risco[k] ?? cfg.risco_padrao[k] ?? { nivel: 'amarelo', acoes: [] };
  return (
    <>
      {!cfg.configurada && <Alert kind="warn">O gerenciamento de frota desta empresa ainda não foi ativado. Ao salvar, passam a valer: checklist, rede conveniada (despesas fora dela ficam irregulares), paradas não autorizadas e jornada.</Alert>}
      <Card title="Operação" icon={<PiGearSix />} open>
        <div className="stack">
          {[['checklist_obrigatorio', 'Checklist obrigatório antes da saída'], ['checklist_aprovacao', 'A transportadora aprova o checklist antes de liberar'], ['motorista_pode_rotear', 'Motorista pode propor rotas'],
            ['somente_rede', 'Despesas só na rede conveniada (fora dela: irregular)']].map(([k, l]) => <label key={k} className="row small"><input type="checkbox" checked={!!f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {l}</label>)}
          <div className="form-grid">
            <Field label="Parada máxima sem justificativa (min)"><input className="input" inputMode="numeric" value={f.parada_max_min} onChange={(e) => setF({ ...f, parada_max_min: e.target.value })} /></Field>
            <Field label="Corredor da rota (mapa do jogo)"><input className="input" inputMode="numeric" value={f.corredor_m} onChange={(e) => setF({ ...f, corredor_m: e.target.value })} /></Field>
          </div>
        </div>
      </Card>
      <Card title="Gerenciamento de risco" icon={<PiShieldWarning />}>
        <div className="table-wrap"><table className="table"><thead><tr><th>Ocorrência</th><th>Nível</th>{ACOES.map(([, l]) => <th key={l}>{l}</th>)}</tr></thead><tbody>
          {kinds.map((k) => { const r = rule(k); return (
            <tr key={k}><td>{cfg.tipos_risco[k]}</td>
              <td><select className="input" value={r.nivel} onChange={(e) => setF({ ...f, risco: { ...f.risco, [k]: { ...r, nivel: e.target.value } } })}>{['verde', 'amarelo', 'laranja', 'vermelho'].map((l) => <option key={l} value={l}>{l}</option>)}</select></td>
              {ACOES.map(([a]) => <td key={a}><input type="checkbox" checked={(r.acoes ?? []).includes(a)} onChange={(e) => setF({ ...f, risco: { ...f.risco, [k]: { ...r, acoes: e.target.checked ? [...(r.acoes ?? []), a] : (r.acoes ?? []).filter((x: string) => x !== a) } } })} /></td>)}
            </tr>); })}
        </tbody></table></div>
        <div className="tiny muted">"Bloqueio seguro" só é aplicado com o caminhão parado. "Restringir" impede novas reservas até a ocorrência ser tratada.</div>
      </Card>
      <Card title="Bonificação por desempenho" icon={<PiChartBar />}>
        <label className="row small"><input type="checkbox" checked={f.bonus_ativo} onChange={(e) => setF({ ...f, bonus_ativo: e.target.checked })} /> Pagar bônus em ONC ao fechar o período</label>
        {f.faixas.map((x: any, i: number) => <div key={i} className="row" style={{ gap: 6, marginTop: 6 }}><span className="small">A partir de</span><input className="input" style={{ width: 80 }} inputMode="numeric" value={x.min} onChange={(e) => setF({ ...f, faixas: f.faixas.map((y: any, j: number) => (j === i ? { ...y, min: e.target.value } : y)) })} />
          <span className="small">pontos:</span><input className="input" style={{ width: 110 }} inputMode="decimal" value={x.onc} onChange={(e) => setF({ ...f, faixas: f.faixas.map((y: any, j: number) => (j === i ? { ...y, onc: e.target.value } : y)) })} /><span className="small">ONC</span>
          <button className="link" onClick={() => setF({ ...f, faixas: f.faixas.filter((_: any, j: number) => j !== i) })}>remover</button></div>)}
        <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={() => setF({ ...f, faixas: [...f.faixas, { min: 90, onc: 100 }] })}><PiPlus /> Faixa</button>
      </Card>
      <button className="btn" disabled={busy} onClick={async () => {
        const body = { org_id: ctx.orgId, checklist_obrigatorio: f.checklist_obrigatorio, checklist_aprovacao: f.checklist_aprovacao, motorista_pode_rotear: f.motorista_pode_rotear, somente_rede: f.somente_rede,
          corredor_m: Number(f.corredor_m), parada_max_min: Number(f.parada_max_min), risco: f.risco, bonus: { ativo: f.bonus_ativo, faixas: f.faixas.map((x: any) => ({ min: Number(x.min), onc: Number(x.onc) })) } };
        if (await run(() => api('/api/frota/config', { method: 'PUT', body }), 'Regras da frota salvas')) reload();
      }}>Salvar regras da empresa</button>
      {(ctx.esc.admin || ctx.esc.central) && glob && (
        <Card title="Regras gerais do sistema (tacógrafo)" icon={<PiClockCountdown />}>
          <div className="small muted" style={{ marginBottom: 8 }}>Inspiradas na Lei 13.103/2015 e no CTB, ajustáveis. A base "jogo" usa o relógio acelerado do ETS2; "real" usa o tempo de verdade.</div>
          <div className="form-grid">
            <Field label="Base de tempo"><select className="input" value={glob.tacografo.base_tempo} onChange={(e) => setGlob({ ...glob, tacografo: { ...glob.tacografo, base_tempo: e.target.value } })}><option value="jogo">Relógio do jogo</option><option value="real">Tempo real</option></select></Field>
            {[['direcao_continua_max_min', 'Direção contínua máx. (min)'], ['pausa_min', 'Pausa mínima (min)'], ['jornada_max_min', 'Jornada máx. (min)'], ['interjornada_min', 'Interjornada (min)'],
              ['tolerancia_velocidade_pct', 'Tolerância de velocidade (%)'], ['frenagem_brusca_kmh_s', 'Frenagem brusca (km/h por s)'], ['parado_descanso_min', 'Parado vira descanso após (min)'], ['perda_telemetria_s', 'Perda de telemetria após (s)']]
              .map(([k, l]) => <Field key={k} label={l}><input className="input" inputMode="decimal" value={glob.tacografo[k] ?? ''} onChange={(e) => setGlob({ ...glob, tacografo: { ...glob.tacografo, [k]: e.target.value } })} /></Field>)}
          </div>
          <button className="btn sm" style={{ marginTop: 10 }} disabled={busy} onClick={async () => {
            const t = Object.fromEntries(Object.entries(glob.tacografo).map(([k, v]) => [k, k === 'base_tempo' ? v : Number(v)]));
            if (await run(() => api('/api/frota/regras', { method: 'PUT', body: { tacografo: t } }), 'Regras do tacógrafo salvas')) reload();
          }}>Salvar regras gerais</button>
        </Card>
      )}
    </>
  );
}
