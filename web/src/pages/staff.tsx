// Painéis por cargo: Operador de Pátio, Despachante, Moderador e Gerente (o Motorista e o Administrador
// continuam com os painéis que já existiam). Também a lista de documentos de todos, por nome e data.
import { useEffect, useMemo, useState } from 'react';
import { PiCaretDown, PiCaretRight, PiChatCircle, PiFileText, PiMagnifyingGlass, PiTruck, PiUsersThree, PiWarehouse, PiShieldCheck } from 'react-icons/pi';
import { DOC_KINDS, type DocKind } from '../../../shared/documents';
import { can, fmt, useApi, useApp, type Cargo } from '../lib';
import { Badge, Card, Empty, Loading, Stat, Tabs } from '../ui';
import { DashboardPage } from './dashboard';
import { Moderation } from './admin';
import { ProdutorPanel } from './produtor';
import { PubCenterPage } from './pubcenter';
import { FrotaPage } from './frota';

export const PAINEL_LABEL: Record<string, string> = {
  motorista: 'Painel do motorista', produtor: 'Painel do produtor rural', patio: 'Painel do pátio', despacho: 'Painel de despacho', moderacao: 'Painel de moderação',
  gerencia: 'Painel de gerência', marketing: 'Central de Publicidade e Comunicação', rastreamento: 'Central de rastreamento', logistica: 'Gerência de logística',
  administracao: 'Administração completa',
};

export function CargoChip({ cargo, small }: { cargo?: Cargo | null; small?: boolean }) {
  if (!cargo) return null;
  return <span className={`cargo-chip ${small ? 'sm' : ''}`} style={{ ['--cc' as any]: cargo.cor }}><span aria-hidden>{cargo.insignia}</span>{cargo.name}</span>;
}

/** O que aparece em "/" depende do cargo. */

export function CargoHome() {
  const { me } = useApp();
  switch (me?.cargo?.painel) {
    case 'produtor': return <ProdutorPanel />;
    case 'patio': return <PatioPanel />;
    case 'despacho': return <DespachoPanel />;
    case 'moderacao': return <ModeracaoPanel />;
    case 'gerencia': return <GerenciaPanel />;
    case 'marketing': return <PubCenterPage />;
    case 'rastreamento': case 'logistica': return <FrotaPage />;
    default: return <DashboardPage />;
  }
}

function PanelHead({ icon, sub }: { icon: React.ReactNode; sub: string }) {
  const { me } = useApp();
  return (
    <div className="page-head"><div>
      <h1>{icon} {PAINEL_LABEL[me?.cargo?.painel ?? 'motorista']}</h1>
      <p><CargoChip cargo={me?.cargo} small /> {sub}</p>
    </div><a className="btn ghost sm" href="#/geral">Painel geral</a></div>
  );
}

const useTick = (ms = 1000) => { const [, set] = useState(0); useEffect(() => { const i = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(i); }, [ms]); };
const secs = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}min ${String(n % 60).padStart(2, '0')}s` : `${n}s`);
const dmLink = (id: string) => `#/comunicacao?dm=${id}`;

// ---------------------------------------------------------------------------------------------- pátio
export function YardBoard() {
  const { data, reload } = useApi<any>('/api/staff/yard', [], ['yard']);
  useTick();
  useEffect(() => { const i = setInterval(reload, 6000); return () => clearInterval(i); }, [reload]);
  if (!data) return <Loading />;
  const byFac = new Map<string, any[]>();
  for (const q of data.queue) (byFac.get(q.facility_id) ?? byFac.set(q.facility_id, []).get(q.facility_id)!).push(q);
  const active = data.queue.filter((q: any) => q.status !== 'concluido');
  const left = (q: any) => Math.max(0, Math.round((new Date(q.ends_at).getTime() - Date.now()) / 1000));
  const waited = (q: any) => Math.max(0, Math.round((Date.now() - new Date(q.enqueued_at).getTime()) / 1000));
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="grid g3">
        <Stat icon={<PiWarehouse />} label="Na doca agora" value={active.filter((q: any) => q.status === 'em_servico').length} />
        <Stat icon={<PiTruck />} label="Na fila" value={active.filter((q: any) => q.status === 'na_fila').length} tone="gold" />
        <Stat icon={<PiWarehouse />} label="Unidades com movimento" value={byFac.size} tone="earth" />
      </div>
      {!byFac.size ? <Card><Empty text="Nenhum caminhão nos pátios agora. A lista atualiza sozinha." /></Card> : [...byFac.values()].map((rows) => {
        const f = rows[0];
        return (
          <Card key={f.facility_id} title={<>{f.facility} <span className="small muted">· {f.city}/{f.uf}</span></>} actions={<span className="small muted">{f.docks_out} bica(s) · {f.docks_in} moega(s)</span>}>
            {rows.map((q) => (
              <div key={q.id} className="list-item mid">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <Badge k={q.status} /> <b>{q.driver}</b> <span className="mono small">{q.plate}</span> · <span className="small">{q.kind === 'carga' ? 'carregando' : 'descarregando'} {fmt.qty(q.quantity, q.unit)} de {q.product}</span>
                  <div className="tiny muted">{q.code} · {q.status === 'em_servico' ? `doca ${q.dock_no ?? '—'} · termina em ${secs(left(q))}` : q.status === 'na_fila' ? `esperando há ${secs(waited(q))}${q.note ? ` · ${q.note}` : ''}` : `concluído ${fmt.rel(q.finished_at ?? q.ends_at)}`}</div>
                </div>
                <a className="btn ghost sm" href={dmLink(q.driver_id)} aria-label={`Mensagem para ${q.driver}`}><PiChatCircle /></a>
              </div>
            ))}
          </Card>
        );
      })}
    </div>
  );
}
export function PatioPanel() {
  return <div className="stack" style={{ gap: 14 }}><PanelHead icon={<PiWarehouse />} sub="Filas de carga e descarga de todas as unidades, em tempo real." /><YardBoard /></div>;
}

// ---------------------------------------------------------------------------------------------- despacho
export function LoadsBoard() {
  const { data, reload } = useApi<any>('/api/staff/loads', [], ['load', 'yard', 'trip', 'freight']);
  const [tab, setTab] = useState('andamento');
  useEffect(() => { const i = setInterval(reload, 15000); return () => clearInterval(i); }, [reload]);
  if (!data) return <Loading />;
  const active = data.loads.filter((l: any) => !['entregue', 'cancelado'].includes(l.status));
  const done = data.loads.filter((l: any) => ['entregue', 'cancelado'].includes(l.status));
  const list = tab === 'andamento' ? active : done;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="grid g4">
        <Stat icon={<PiTruck />} label="Cargas em andamento" value={active.length} />
        <Stat icon={<PiTruck />} label="Em trânsito" value={active.filter((l: any) => l.status === 'em_transito').length} tone="gold" />
        <Stat icon={<PiWarehouse />} label="No pátio" value={active.filter((l: any) => ['em_carregamento', 'aguardando_carregamento', 'aguardando_descarregamento', 'em_descarregamento'].includes(l.status)).length} tone="earth" />
        <Stat icon={<PiFileText />} label="Fretes abertos" value={data.open.length} />
      </div>
      <Tabs tabs={[['andamento', `Em andamento (${active.length})`], ['abertos', `Fretes abertos (${data.open.length})`], ['concluidas', `Últimas 24 h (${done.length})`]]} value={tab} onChange={setTab} />
      {tab === 'abertos' ? (
        <Card>{!data.open.length ? <Empty text="Nenhum frete aberto." /> : data.open.map((o: any) => (
          <div key={o.id} className="list-item mid"><div style={{ flex: 1, minWidth: 0 }}><Badge k={o.priority} /> <b>{o.product}</b> · {fmt.qty(o.remaining, o.unit)} restantes
            <div className="tiny muted">{o.code} · {o.origin_city} → {o.dest_city} · publicado {fmt.rel(o.created_at)}</div></div>
            <a className="btn ghost sm" href={`#/fretes/${o.id}`}>Abrir</a></div>))}</Card>
      ) : (
        <Card>{!list.length ? <Empty text={tab === 'andamento' ? 'Nenhuma carga em andamento.' : 'Nenhuma carga concluída nas últimas 24 h.'} /> : list.map((l: any) => (
          <div key={l.id} className="list-item mid">
            <div style={{ flex: 1, minWidth: 0 }}><Badge k={l.status} /> <b>{l.driver}</b> <span className="mono small">{l.plate}</span> · {fmt.qty(l.quantity, l.unit)} de {l.product}
              <div className="tiny muted">{l.code} · {l.origin_city} → {l.dest_city}{l.trip_mode ? ` · ${l.trip_mode === 'telemetria' ? 'telemetria do jogo' : 'viagem simulada no app'}` : ''} · {fmt.rel(l.updated_at)}</div></div>
            <a className="btn ghost sm" href={dmLink(l.driver_id)} aria-label={`Mensagem para ${l.driver}`}><PiChatCircle /></a>
            <a className="btn ghost sm" href={`#/cargas/${l.id}`}>Abrir</a></div>))}</Card>
      )}
    </div>
  );
}
export function DespachoPanel() {
  const [tab, setTab] = useState('cargas');
  return (
    <div className="stack" style={{ gap: 14 }}>
      <PanelHead icon={<PiTruck />} sub="Cargas em andamento, fretes abertos e pátio." />
      <Tabs tabs={[['cargas', 'Cargas e fretes'], ['patio', 'Pátio']]} value={tab} onChange={setTab} />
      {tab === 'cargas' ? <LoadsBoard /> : <YardBoard />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- moderação
export function ModeracaoPanel() {
  return <div className="stack" style={{ gap: 14 }}><PanelHead icon={<PiShieldCheck />} sub="Denúncias do chat: apague mensagens e silencie quem passar dos limites." /><Moderation /></div>;
}

// ---------------------------------------------------------------------------------------------- gerência
function Team() {
  const { data } = useApi<any[]>('/api/staff/team');
  const [q, setQ] = useState('');
  if (!data) return <Loading />;
  const rows = data.filter((u) => !q || `${u.name} ${u.cargo_name}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Card title={`Equipe (${data.length})`} actions={<input className="input" style={{ maxWidth: 200 }} placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />}>
      <div className="table-wrap"><table className="table"><thead><tr><th>Nome</th><th>Cargo</th><th className="right">Entregas</th><th>Carga ativa</th><th>Último acesso</th><th /></tr></thead>
        <tbody>{rows.map((u) => <tr key={u.id}><td>{u.name}{u.status !== 'ativo' && <> <Badge k="cancelado">{u.status}</Badge></>}</td>
          <td><CargoChip cargo={{ code: u.cargo, name: u.cargo_name, insignia: u.insignia, cor: u.cor, nivel: u.nivel, painel: 'motorista' }} small /></td>
          <td className="right">{u.entregues}</td><td className="mono small">{u.carga_ativa ?? '—'}</td><td className="small">{u.last_login_at ? fmt.rel(u.last_login_at) : 'nunca'}</td>
          <td><a className="btn ghost sm" href={dmLink(u.id)} aria-label={`Mensagem para ${u.name}`}><PiChatCircle /></a></td></tr>)}</tbody></table></div>
    </Card>
  );
}
export function GerenciaPanel() {
  const [tab, setTab] = useState('equipe');
  return (
    <div className="stack" style={{ gap: 14 }}>
      <PanelHead icon={<PiUsersThree />} sub="Equipe, documentos de todos, cargas, pátio e moderação." />
      <Tabs tabs={[['equipe', 'Equipe'], ['documentos', 'Documentos'], ['cargas', 'Cargas'], ['patio', 'Pátio'], ['moderacao', 'Moderação']]} value={tab} onChange={setTab} />
      {tab === 'equipe' && <Team />}
      {tab === 'documentos' && <StaffDocuments />}
      {tab === 'cargas' && <LoadsBoard />}
      {tab === 'patio' && <YardBoard />}
      {tab === 'moderacao' && <Moderation />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- documentos de todos
const dayLabel = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, dd, 12));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const yest = new Date(Date.now() - 86400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const base = dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  return d === today ? `Hoje · ${base}` : d === yest ? `Ontem · ${base}` : base;
};

export function StaffDocuments() {
  const { me } = useApp();
  const [f, setF] = useState({ q: '', kind: '', from: '', to: '', pessoas: '1' });
  const [qDeb, setQDeb] = useState('');
  useEffect(() => { const t = setTimeout(() => setQDeb(f.q), 350); return () => clearTimeout(t); }, [f.q]);
  const qs = new URLSearchParams({ ...(qDeb ? { q: qDeb } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), pessoas: f.pessoas });
  const { data, error } = useApi<any>(can(me, 'documentos') ? `/api/staff/documents?${qs}` : null, [qs.toString()], ['docs_admin', 'documents']);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const g = new Map<string, { key: string; name: string; sub: string | null; docs: any[] }>();
    for (const d of data?.docs ?? []) {
      const key = d.person_id ?? `org:${d.org_id ?? 'sem'}`;
      if (!g.has(key)) g.set(key, { key, name: d.person_name ?? d.org_name ?? 'Sem dono', sub: d.person_id ? (d.cargo_name ? `${d.insignia ?? ''} ${d.cargo_name}` : null) : 'organização', docs: [] });
      g.get(key)!.docs.push(d);
    }
    return [...g.values()].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [data]);
  if (!can(me, 'documentos')) return <Empty text="Seu cargo não tem acesso aos documentos de todos." />;
  const toggle = (k: string) => setOpen((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const allOpen = groups.length > 0 && groups.every((g) => open.has(g.key));
  return (
    <div className="stack" style={{ gap: 12 }}>
      <Card>
        <div className="docs-filters">
          <label className="docs-search"><PiMagnifyingGlass /><input className="input" placeholder="Buscar por nome, carga ou número" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></label>
          <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Tipo de documento">
            <option value="">Todos os tipos</option>
            {(data?.kinds ?? []).map((k: any) => <option key={k.kind} value={k.kind}>{DOC_KINDS[k.kind as DocKind]?.name ?? k.kind} ({k.n})</option>)}
          </select>
          <label className="small">De <input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label className="small">Até <input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          <label className="small"><input type="checkbox" checked={f.pessoas === '0'} onChange={(e) => setF({ ...f, pessoas: e.target.checked ? '0' : '1' })} /> incluir documentos só de organizações</label>
        </div>
        {data && <div className="small muted" style={{ marginTop: 8 }}>{data.total} documentos no sistema · {data.hoje} emitidos hoje · {data.docs.length} na busca, de {groups.length} {groups.length === 1 ? 'pessoa' : 'pessoas'}{data.truncado ? ' (mostrando os primeiros 1.500: use os filtros)' : ''}</div>}
      </Card>
      {error && <Card><Empty text={error} /></Card>}
      {!data ? <Loading /> : !groups.length ? <Card><Empty text="Nenhum documento encontrado com esses filtros." /></Card> : (
        <>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn ghost sm" onClick={() => setOpen(allOpen ? new Set() : new Set(groups.map((g) => g.key)))}>{allOpen ? 'Recolher todos' : 'Abrir todos'}</button></div>
          {groups.map((g) => {
            const days = new Map<string, any[]>();
            for (const d of g.docs) (days.get(d.dia) ?? days.set(d.dia, []).get(d.dia)!).push(d);
            const isOpen = open.has(g.key) || groups.length === 1;
            return (
              <div key={g.key} className="card docs-person">
                <button className="docs-person-head" onClick={() => toggle(g.key)} aria-expanded={isOpen}>
                  {isOpen ? <PiCaretDown /> : <PiCaretRight />}
                  <span className="docs-avatar" aria-hidden>{g.name.trim().charAt(0).toUpperCase()}</span>
                  <span style={{ flex: 1, textAlign: 'left' }}><b>{g.name}</b>{g.sub && <span className="small muted"> · {g.sub}</span>}
                    <span className="tiny muted" style={{ display: 'block' }}>{g.docs.length} documento(s) · último em {fmt.dateTime(g.docs[0].created_at)}</span></span>
                  <Badge tone="gold">{g.docs.length}</Badge>
                </button>
                {isOpen && [...days.entries()].map(([dia, docs]) => (
                  <div key={dia} className="docs-day">
                    <div className="docs-day-head">{dayLabel(dia)} <span className="muted">· {docs.length}</span></div>
                    {docs.map((d) => (
                      <a key={d.id} className="docs-row" href={`#/documentos/${d.id}`}>
                        <PiFileText />
                        <span style={{ flex: 1, minWidth: 0 }}><b>{DOC_KINDS[d.kind as DocKind]?.name ?? d.title}</b>{d.number ? <span className="mono small"> nº {d.number}</span> : null}
                          <span className="tiny muted" style={{ display: 'block' }}>{new Date(d.created_at).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}
                            {d.load_code ? ` · carga ${d.load_code}` : ''}{d.assinaturas ? ` · ${d.assinaturas} assinatura(s)` : ''}{d.status !== 'valido' ? ` · ${d.status}` : ''}</span></span>
                        <span className="small muted">abrir</span>
                      </a>
                    ))}
                  </div>
                ))}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
