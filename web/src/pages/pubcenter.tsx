// MEDIA & ADVERTISING CENTER — Central de Publicidade e Comunicação (administração e cargo Comunicação e Marketing).
import { useState } from 'react';
import { PiBroadcast, PiCalendarBlank, PiCaretLeft, PiCaretRight, PiChartBar, PiCopy, PiEye, PiFlask, PiHandshake, PiImages, PiMegaphone, PiNewspaper, PiPause, PiPencilSimple, PiPlay, PiPlus, PiSealCheck, PiStop, PiTrash, PiBell, PiFileText, PiTrophy } from 'react-icons/pi';
import { FORMATOS, NIVEIS } from '../../../shared/campaign';
import { api, can, fmt, go, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Card, Empty, Loading, Modal, Stat } from '../ui';
import { BroadcastAdmin, ContractsAdmin, NoticesAdmin, SponsorsAdmin } from './pubmore';
import { CampaignEditor } from './pubeditor';
import { MediaLibrary } from './publib';
import { PubMetrics } from './pubmetrics';
import { askConfirm } from '../confirm';

const TABS: [string, string, JSX.Element][] = [
  ['', 'Painel', <PiChartBar key="p" />], ['campanhas', 'Campanhas', <PiMegaphone key="c" />], ['comunicados', 'Comunicados', <PiNewspaper key="o" />], ['calendario', 'Calendário', <PiCalendarBlank key="k" />],
  ['biblioteca', 'Biblioteca de mídia', <PiImages key="b" />], ['patrocinadores', 'Patrocinadores', <PiHandshake key="s" />], ['contratos', 'Contratos', <PiFileText key="k" />],
  ['notificacoes', 'Notificações', <PiBell key="n" />], ['broadcast', 'ONOOBI Broadcast', <PiBroadcast key="r" />], ['metricas', 'Relatórios', <PiChartBar key="m" />],
];
const STATUS_TONE: Record<string, string> = { ativa: 'green', agendada: 'blue', pausada: 'gold', rascunho: 'earth', encerrada: '', cancelada: 'red' };

export function PubCenterPage({ tab = '', sub }: { tab?: string; sub?: string }) {
  const { me } = useApp();
  if (!can(me, 'publicidade')) return <Alert kind="warn">A Central de Publicidade é da administração e do cargo Comunicação e Marketing.</Alert>;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiMegaphone /> Central de Publicidade e Comunicação</h1><p>MEDIA & ADVERTISING CENTER · campanhas, comunicados oficiais, patrocinadores, notificações e o ONOOBI Broadcast.</p></div></div>
      <div className="pub-tabs" role="tablist">{TABS.map(([k, l, ic]) => <a key={k} role="tab" href={`#/publicidade${k ? `/${k}` : ''}`} className={tab === k ? 'on' : ''}>{ic}<span>{l}</span></a>)}</div>
      {tab === '' && <PubHome />}
      {tab === 'campanhas' && (sub ? <CampaignEditor id={sub === 'nova' ? null : sub} tipo="publicidade" /> : <CampaignList tipo="publicidade" />)}
      {tab === 'comunicados' && (sub ? <CampaignEditor id={sub === 'novo' ? null : sub} tipo="comunicado" /> : <CampaignList tipo="comunicado" />)}
      {tab === 'calendario' && <CampaignCalendar />}
      {tab === 'biblioteca' && <MediaLibrary />}
      {tab === 'patrocinadores' && <SponsorsAdmin />}
      {tab === 'contratos' && <ContractsAdmin />}
      {tab === 'notificacoes' && <NoticesAdmin />}
      {tab === 'broadcast' && <BroadcastAdmin />}
      {tab === 'metricas' && <PubMetrics />}
    </div>
  );
}

function PubHome() {
  const { data } = useApi<any>('/api/pub/resumo', [], ['campanhas', 'leitura', 'broadcast_live']);
  if (!data) return <Loading />;
  const c = data.campanhas;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="grid g4">
        <Stat icon={<PiPlay />} label="No ar agora" value={c.ativas} sub={`${c.agendadas} agendadas · ${c.pausadas} pausadas`} />
        <Stat icon={<PiEye />} label="Exibições (7 dias)" value={fmt.n(data.exibicoes_7d)} tone="blue" />
        <Stat icon={<PiSealCheck />} label="Cliques (7 dias)" value={fmt.n(data.cliques_7d)} sub={data.exibicoes_7d ? `${fmt.n((data.cliques_7d / data.exibicoes_7d) * 100, 1)}% de cliques` : undefined} tone="gold" />
        <Stat icon={<PiBell />} label="Aparelhos com push" value={data.assinaturas_push} tone="earth" />
      </div>
      {data.ao_vivo && <Alert kind="info">🔴 Transmissão ao vivo agora: <b>{data.ao_vivo.title}</b>. <a href="#/publicidade/broadcast">Abrir o Broadcast</a></Alert>}
      {data.contratos_vencendo.length > 0 && <Alert kind="warn">Contratos de publicidade vencendo: {data.contratos_vencendo.map((k: any) => `${k.advertiser} (${fmt.date(k.data)})`).join(', ')}. <a href="#/publicidade/contratos">Ver contratos</a></Alert>}
      <div className="grid g2">
        <Card title="Criar">
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn" onClick={() => go('/publicidade/campanhas/nova')}><PiPlus /> Nova campanha</button>
            <button className="btn ghost" onClick={() => go('/publicidade/comunicados/novo')}><PiNewspaper /> Novo comunicado</button>
            <button className="btn ghost" onClick={() => go('/publicidade/notificacoes')}><PiBell /> Enviar notificação</button>
            <button className="btn ghost" onClick={() => go('/publicidade/broadcast')}><PiBroadcast /> Gravar no Broadcast</button>
          </div>
        </Card>
        <Card title="Como funciona">
          <div className="small">Os anúncios aparecem um de cada vez, com intervalo mínimo entre eles, e esperam o momento seguro: nada cobre a tela durante confirmações, carga/descarga, GPS em uso ou direção detectada pela telemetria. Comunicados urgentes passam na frente. Tudo o que for publicado fica na Central de Novidades do usuário.</div>
        </Card>
      </div>
    </div>
  );
}

function CampaignList({ tipo }: { tipo: 'publicidade' | 'comunicado' }) {
  const [st, setSt] = useState('');
  const [q, setQ] = useState('');
  const { data, reload } = useApi<any[]>(`/api/pub/campaigns?${new URLSearchParams({ tipo, ...(st ? { status: st } : {}), ...(q ? { q } : {}) })}`, [tipo, st, q], ['campanhas', 'leitura']);
  const { run, busy } = useAction();
  const [leitura, setLeitura] = useState<string | null>(null);
  const [sorteio, setSorteio] = useState<any>(null);
  const isCom = tipo === 'comunicado';
  const act = (id: string, a: string, msg: string) => run(() => api(`/api/pub/campaigns/${id}/${a}`, { body: {} }), msg).then(reload);
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn" onClick={() => go(`/publicidade/${isCom ? 'comunicados/novo' : 'campanhas/nova'}`)}><PiPlus /> {isCom ? 'Novo comunicado' : 'Nova campanha'}</button>
        <select className="input sm" value={st} onChange={(e) => setSt(e.target.value)} aria-label="Situação"><option value="">Todas</option>{['ativa', 'agendada', 'pausada', 'rascunho', 'encerrada', 'cancelada'].map((s) => <option key={s}>{s}</option>)}</select>
        <input className="input sm" placeholder="Pesquisar" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!data ? <Loading /> : !data.length ? <Empty text={isCom ? 'Nenhum comunicado ainda.' : 'Nenhuma campanha ainda.'} /> : data.map((c) => (
        <Card key={c.id} flat>
          <div className="row between wrap" style={{ gap: 8 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone={STATUS_TONE[c.status]}>{c.status}</Badge>
                {c.nivel && <span className="badge" style={{ background: NIVEIS[c.nivel as keyof typeof NIVEIS].cor, color: '#fff' }}>{NIVEIS[c.nivel as keyof typeof NIVEIS].label}</span>}
                <Badge tone="earth">{FORMATOS[c.formato as keyof typeof FORMATOS]?.label}</Badge>
                {c.fixado && <Badge tone="gold">fixado</Badge>}{c.push && <Badge tone="blue">push</Badge>}{c.promo && <Badge tone="gold">{c.promo}</Badge>}{c.patrocinador && <Badge>{c.patrocinador}</Badge>}
              </div>
              <h3 style={{ margin: '6px 0 2px' }}>{c.title}</h3>
              <div className="tiny muted">{fmt.n(c.exibicoes)} exibições · {fmt.n(c.cliques)} cliques{c.requer_confirmacao ? ` · ${c.confirmacoes} confirmaram` : ''} · prioridade {c.prioridade}
                {c.starts_at ? ` · de ${fmt.dateTime(c.starts_at)}` : ''}{c.ends_at ? ` até ${fmt.dateTime(c.ends_at)}` : ''} · {c.autor ?? '—'}</div>
            </div>
            <div className="row wrap" style={{ gap: 4 }}>
              <button className="btn ghost sm" onClick={() => go(`/publicidade/${isCom ? 'comunicados' : 'campanhas'}/${c.id}`)}><PiPencilSimple /> Editar</button>
              <button className="btn ghost sm" disabled={busy} onClick={() => act(c.id, 'teste', 'Teste enviado para a sua tela')}><PiFlask /> Testar</button>
              {['ativa', 'agendada'].includes(c.status) && <button className="btn ghost sm" disabled={busy} onClick={() => act(c.id, 'pausar', 'Pausada')}><PiPause /> Pausar</button>}
              {c.status === 'pausada' && <button className="btn ghost sm" disabled={busy} onClick={() => act(c.id, 'retomar', 'Retomada')}><PiPlay /> Retomar</button>}
              {['ativa', 'agendada', 'pausada'].includes(c.status) && <button className="btn ghost sm" disabled={busy} onClick={async () => await askConfirm('Encerrar esta campanha? Ela sai das telas e continua no histórico.') && act(c.id, 'encerrar', 'Encerrada')}><PiStop /> Encerrar</button>}
              {c.requer_confirmacao && <button className="btn ghost sm" onClick={() => setLeitura(c.id)}><PiSealCheck /> Leitura</button>}
              {c.promo === 'sorteio' && <button className="btn ghost sm" onClick={() => setSorteio(c)}><PiTrophy /> Sorteio</button>}
              <button className="btn ghost sm" disabled={busy} onClick={() => run(() => api<any>(`/api/pub/campaigns/${c.id}/duplicar`, { body: {} }), 'Cópia criada').then((r: any) => r && go(`/publicidade/${isCom ? 'comunicados' : 'campanhas'}/${r.id}`))}><PiCopy /></button>
              {c.status !== 'ativa' && <button className="btn ghost sm" disabled={busy} onClick={async () => await askConfirm('Excluir de vez esta campanha e suas métricas?') && run(() => api(`/api/pub/campaigns/${c.id}`, { method: 'DELETE' }), 'Excluída').then(reload)} aria-label="Excluir"><PiTrash /></button>}
            </div>
          </div>
        </Card>
      ))}
      {leitura && <ReadReport id={leitura} onClose={() => setLeitura(null)} />}
      {sorteio && <RaffleModal c={sorteio} onClose={() => setSorteio(null)} />}
    </div>
  );
}

function ReadReport({ id, onClose }: { id: string; onClose: () => void }) {
  const { data } = useApi<any>(`/api/pub/campaigns/${id}/leitura`, [id], ['leitura']);
  const [f, setF] = useState('');
  return (
    <Modal title="Confirmação de leitura" onClose={onClose} wide>
      {!data ? <Loading /> : (
        <div className="stack" style={{ gap: 10 }}>
          <b>{data.title}</b>
          <div className="grid g3"><Stat icon={<PiEye />} label="Público" value={data.publico} /><Stat icon={<PiEye />} label="Viram" value={data.viram} tone="blue" /><Stat icon={<PiSealCheck />} label="Confirmaram" value={data.confirmaram} tone="gold" /></div>
          <div className="row" style={{ gap: 6 }}>{[['', 'Todos'], ['sim', 'Confirmaram'], ['viu', 'Viram e não confirmaram'], ['nao', 'Não viram']].map(([k, l]) => <button key={k} className={`chip ${f === k ? 'on' : ''}`} onClick={() => setF(k)}>{l}</button>)}</div>
          <div className="table-wrap"><table className="table"><thead><tr><th>Pessoa</th><th>Cargo</th><th>Viu</th><th>Confirmou</th></tr></thead><tbody>
            {data.pessoas.filter((p: any) => !f || (f === 'sim' ? p.confirmou_em : f === 'viu' ? p.viu_em && !p.confirmou_em : !p.viu_em)).map((p: any) => (
              <tr key={p.id}><td>{p.name}</td><td>{p.cargo ?? '—'}</td><td>{p.viu_em ? fmt.dateTime(p.viu_em) : '—'}</td><td>{p.confirmou_em ? fmt.dateTime(p.confirmou_em) : '—'}</td></tr>))}
          </tbody></table></div>
        </div>
      )}
    </Modal>
  );
}

function RaffleModal({ c, onClose }: { c: any; onClose: () => void }) {
  const { data, reload } = useApi<any[]>(`/api/pub/campaigns/${c.id}/participantes`, [c.id]);
  const { run, busy } = useAction();
  const [n, setN] = useState(1);
  const [res, setRes] = useState<string[] | null>(null);
  return (
    <Modal title={`Sorteio: ${c.title}`} onClose={onClose}>
      {!data ? <Loading /> : (
        <div className="stack" style={{ gap: 10 }}>
          <div>{data.length} participantes · {data.filter((p) => p.winner).length} já sorteados</div>
          <div className="row" style={{ gap: 8 }}><input className="input" style={{ width: 80 }} type="number" min={1} max={100} value={n} onChange={(e) => setN(Number(e.target.value) || 1)} />
            <button className="btn" disabled={busy || !data.length} onClick={() => run(() => api<any>(`/api/pub/campaigns/${c.id}/sortear`, { body: { ganhadores: n } }), 'Sorteio realizado').then((r: any) => { if (r) { setRes(r.ganhadores); reload(); } })}><PiTrophy /> Sortear</button></div>
          {res && <Alert kind="ok">Ganhador(es): <b>{res.join(', ')}</b>. Eles foram avisados no app. O sorteio ficou registrado na auditoria.</Alert>}
          <div className="table-wrap"><table className="table"><tbody>{data.map((p) => <tr key={p.id}><td>{p.name}</td><td>{fmt.dateTime(p.created_at)}</td><td>{p.winner ? '🏆' : ''}</td></tr>)}</tbody></table></div>
          <div className="tiny muted">A escolha usa números aleatórios criptográficos do servidor. Sorteios com prêmios comerciais devem seguir as regras legais aplicáveis.</div>
        </div>
      )}
    </Modal>
  );
}

const DOWS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
/** Calendário administrativo: o que está no ar (ou agendado) em cada dia do mês. */
function CampaignCalendar() {
  const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const { data } = useApi<any[]>('/api/pub/campaigns', [], ['campanhas']);
  const [day, setDay] = useState<number | null>(null);
  if (!data) return <Loading />;
  const first = new Date(ym.y, ym.m, 1), days = new Date(ym.y, ym.m + 1, 0).getDate();
  const live = data.filter((c) => !['rascunho', 'cancelada'].includes(c.status));
  const on = (d: number) => {
    const a = new Date(ym.y, ym.m, d).getTime(), b = a + 86_400_000;
    return live.filter((c) => {
      const ini = new Date(c.starts_at ?? c.published_at ?? c.created_at).getTime();
      const fim = c.ends_at ? new Date(c.ends_at).getTime() : c.ended_at ? new Date(c.ended_at).getTime() : Infinity;
      const dow = new Date(ym.y, ym.m, d).getDay();
      return ini < b && fim > a && (!c.agenda?.dias?.length || c.agenda.dias.includes(dow));
    });
  };
  const cells: (number | null)[] = [...Array(first.getDay()).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const move = (k: number) => { const d = new Date(ym.y, ym.m + k, 1); setYm({ y: d.getFullYear(), m: d.getMonth() }); setDay(null); };
  const sel = day ? on(day) : [];
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row between"><button className="icon-btn" onClick={() => move(-1)} aria-label="Mês anterior"><PiCaretLeft /></button>
        <b>{(() => { const t = first.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); })()}</b>
        <button className="icon-btn" onClick={() => move(1)} aria-label="Próximo mês"><PiCaretRight /></button></div>
      <div className="cal-grid">
        {DOWS.map((d) => <div key={d} className="cal-dow">{d}</div>)}
        {cells.map((d, i) => d == null ? <div key={`e${i}`} /> : (
          <button key={d} className={`cal-day ${day === d ? 'on' : ''} ${d === now.getDate() && ym.m === now.getMonth() && ym.y === now.getFullYear() ? 'today' : ''}`} onClick={() => setDay(d)}>
            <span className="cal-n">{d}</span>
            {on(d).slice(0, 3).map((c) => <i key={c.id} className={`cal-bar ${c.status}`} title={c.title}>{c.title}</i>)}
            {on(d).length > 3 && <small>+{on(d).length - 3}</small>}
          </button>
        ))}
      </div>
      {day && (
        <Card title={`${day} de ${first.toLocaleDateString('pt-BR', { month: 'long' })}`}>
          {!sel.length ? <Empty text="Nada programado neste dia." /> : sel.map((c) => (
            <a key={c.id} className="list-item mid" href={`#/publicidade/${c.tipo === 'comunicado' ? 'comunicados' : 'campanhas'}/${c.id}`}>
              <Badge tone={STATUS_TONE[c.status]}>{c.status}</Badge><div style={{ flex: 1 }}><b>{c.title}</b>
              <div className="tiny muted">{FORMATOS[c.formato as keyof typeof FORMATOS]?.label}{c.agenda?.hora_ini ? ` · ${c.agenda.hora_ini}–${c.agenda.hora_fim}` : ''} · prioridade {c.prioridade}</div></div></a>
          ))}
        </Card>
      )}
    </div>
  );
}
