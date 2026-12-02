// CENTRAL DE SETORES — o administrador opera como produtor, transportadora, motorista autônomo, cooperativa, indústria, armazém,
// loja agropecuária, concessionária, Gerente de Logística ou Operador de Rastreamento, sem outro login. Toda intervenção fica auditada.
import { useState, type ReactNode } from 'react';
import { PiBuildings, PiFactory, PiGear, PiMapTrifold, PiShieldCheck, PiSteeringWheel, PiStorefront, PiTractor, PiTruck, PiUsersThree, PiWarehouse, PiCellTower, PiSignOut } from 'react-icons/pi';
import { api, fmt, go, useAction, useApi, useApp } from '../lib';
import { askConfirm } from '../confirm';
import { Alert, Card, Empty, Field, Loading, Modal } from '../ui';

const ICON: Record<string, ReactNode> = {
  produtor: <PiTractor />, transportadora: <PiTruck />, motorista_autonomo: <PiSteeringWheel />, cooperativa: <PiUsersThree />, industria: <PiFactory />, armazem: <PiWarehouse />,
  loja: <PiStorefront />, concessionaria: <PiBuildings />, gerente_logistica: <PiMapTrifold />, operador_rastreamento: <PiCellTower />,
};
const HOME: Record<string, string> = {
  produtor: '/fazenda', transportadora: '/transportadora', motorista_autonomo: '/motorista', cooperativa: '/silos', industria: '/industria', armazem: '/silos',
  loja: '/comercio', concessionaria: '/', gerente_logistica: '/frota', operador_rastreamento: '/frota/mapa',
};
const PAINEL_CODE: Record<string, string> = { logistica: 'gerente_logistica', rastreamento: 'operador_rastreamento' };
const codeOf = (painel: string) => PAINEL_CODE[painel] ?? painel;
export const SETOR_LABEL: Record<string, string> = {
  produtor: 'Produtor rural', transportadora: 'Transportadora', motorista_autonomo: 'Motorista autônomo', cooperativa: 'Cooperativa', industria: 'Indústria', armazem: 'Armazém / terminal',
  loja: 'Loja agropecuária', concessionaria: 'Concessionária', logistica: 'Gerente de Logística', rastreamento: 'Operador de Rastreamento', gerente_logistica: 'Gerente de Logística', operador_rastreamento: 'Operador de Rastreamento',
};

export function SetorPage() {
  const { reloadMe, setOrgId } = useApp();
  const { data, reload } = useApi<any>('/api/admin/setor');
  const { data: iv } = useApi<any[]>('/api/admin/intervencoes');
  const { run, busy } = useAction();
  const [pick, setPick] = useState<any>(null);
  if (!data) return <Loading />;
  const cur = data.atual;
  const leave = async () => {
    if (!(await askConfirm('Sair do setor e voltar à visão de administrador?', { ok: 'Sair do setor' }))) return;
    if (await run(() => api('/api/admin/setor', { method: 'DELETE' }), 'Você voltou à administração')) { await reloadMe(); reload(); }
  };
  return (
    <div className="stack">
      <div className="page-head"><div><h1>Central de setores</h1><p>Opere qualquer setor do sistema sem trocar de conta. Cada entrada e cada alteração ficam registradas com data, hora, responsável e motivo.</p></div></div>
      {cur ? (
        <Card title="Setor em operação" icon={<PiShieldCheck />} open fixed actions={<button className="btn sm ghost" disabled={busy} onClick={leave}><PiSignOut /> Sair do setor</button>}>
          <div className="row" style={{ gap: 10 }}>
            <div className="cat-tile on" style={{ cursor: 'default', flex: '0 0 auto' }}>{ICON[codeOf(cur.painel)] ?? <PiShieldCheck />}<b>{SETOR_LABEL[cur.painel] ?? cur.painel}</b></div>
            <div className="stack" style={{ gap: 4 }}>
              {cur.org_name && <div><b>{cur.org_name}</b></div>}
              <div className="small muted">Desde {fmt.dateTime(cur.since)} · motivo: {cur.motivo}</div>
              <div className="row" style={{ gap: 6 }}><button className="btn sm" onClick={() => { if (cur.org_id) setOrgId(cur.org_id); go(HOME[codeOf(cur.painel)] ?? '/'); }}>Ir para o painel do setor</button></div>
            </div>
          </div>
        </Card>
      ) : <Alert kind="info">Você está na visão de administrador. Escolha um setor para operar como ele.</Alert>}
      <div className="cat-grid">
        {data.setores.map((s: any) => (
          <button key={s.code} className={`cat-tile ${cur && (cur.painel === s.code || cur.painel === s.painel) ? 'on' : ''}`} onClick={() => setPick({ ...s, org_id: s.empresas[0]?.id ?? '', motivo: '' })}>
            {ICON[s.code]}<b>{s.label}</b><small>{s.tipo ? `${s.empresas.length} empresa(s)` : 'painel do cargo'}</small>
          </button>
        ))}
      </div>
      <Card title="Intervenções registradas" icon={<PiGear />}>
        {!iv ? <Loading /> : iv.length === 0 ? <Empty text="Nenhuma intervenção ainda." /> : (
          <div className="stack" style={{ gap: 0 }}>
            {iv.slice(0, 80).map((a) => (
              <div key={a.id} className="list-item">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b className="small">{a.action === 'admin_setor_entrar' ? `Entrou no setor ${a.after?.label ?? ''}` : a.action === 'admin_setor_sair' ? 'Saiu do setor' : a.entity_id}</b>
                  <div className="tiny muted">{fmt.dateTime(a.at)} · {a.responsavel}{a.ip ? ` · ${a.ip}` : ''}</div>
                  {a.note && <div className="tiny">Motivo: {a.note}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
      {pick && (
        <Modal title={`Operar como ${pick.label}`} onClose={() => setPick(null)}>
          <div className="stack">
            {pick.tipo && (pick.empresas.length ? (
              <Field label="Empresa"><select className="input" value={pick.org_id} onChange={(e) => setPick({ ...pick, org_id: e.target.value })}>{pick.empresas.map((o: any) => <option key={o.id} value={o.id}>{o.name}{o.is_npc ? ' (agente)' : ''}{o.is_demo ? ' (demo)' : ''}</option>)}</select></Field>
            ) : <Alert kind="warn">Não há empresa deste tipo cadastrada. Crie uma em Administração › Organizações.</Alert>)}
            <Field label="Motivo da intervenção" hint="Obrigatório. Fica no registro de auditoria de tudo o que você fizer neste setor."><textarea className="input" style={{ fontFamily: 'inherit', minHeight: 70 }} maxLength={300} value={pick.motivo} onChange={(e) => setPick({ ...pick, motivo: e.target.value })} /></Field>
            <button className="btn" disabled={busy || pick.motivo.trim().length < 3 || (pick.tipo && !pick.org_id)} onClick={async () => {
              const r = await run(() => api('/api/admin/setor', { body: { setor: pick.code, org_id: pick.tipo ? pick.org_id : undefined, motivo: pick.motivo } }), `Operando como ${pick.label}`);
              if (!r) return;
              await reloadMe();
              if (pick.tipo) setOrgId(pick.org_id);
              setPick(null); reload();
              go(HOME[pick.code] ?? '/');
            }}>Entrar no setor</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Faixa no topo enquanto o administrador opera um setor. */
export function SectorBanner() {
  const { me, reloadMe } = useApp();
  const { run } = useAction();
  const s = (me as any)?.setor;
  if (!s) return null;
  return (
    <div className="sector-banner" role="status">
      <PiShieldCheck />
      <span>Operando como <b>{SETOR_LABEL[s.painel] ?? s.painel}</b>{s.org_name ? <> — <b>{s.org_name}</b></> : null} · <span className="muted">{s.motivo}</span></span>
      <span className="grow" style={{ flex: 1 }} />
      <a className="btn sm ghost" href="#/setores">Trocar</a>
      <button className="btn sm ghost" onClick={async () => { if (await run(() => api('/api/admin/setor', { method: 'DELETE' }), 'Você voltou à administração')) reloadMe(); }}>Sair</button>
    </div>
  );
}
