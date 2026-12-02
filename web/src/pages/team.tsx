// Equipe (funcionários) de uma organização: quem participa e com qual função. Proprietário e gestor adicionam pessoas já cadastradas.
import { useState } from 'react';
import { PiUserPlus, PiUsers } from 'react-icons/pi';
import { api, fmt, useAction, useApi, type Org } from '../lib';
import { askConfirm } from '../confirm';
import { Badge, Card, Empty, Field, Loading } from '../ui';

const ROLE: Record<string, string> = { proprietario: 'Proprietário', gestor: 'Gestor', operador: 'Operador', motorista: 'Motorista', visualizador: 'Visualizador' };
const ROLE_HINT: Record<string, string> = { gestor: 'administra o dia a dia', operador: 'opera máquinas, estoque e operações', motorista: 'dirige os caminhões da empresa', visualizador: 'só consulta' };

export function OrgTeam({ org }: { org: Org }) {
  const { data, reload } = useApi<any[]>(`/api/orgs/${org.id}/equipe`, [org.id]);
  const { run, busy } = useAction();
  const [f, setF] = useState({ email: '', role: 'operador' });
  const canManage = ['proprietario', 'gestor', 'admin'].includes(org.role) || (org as any).admin_setor;
  const owner = org.role === 'proprietario' || (org as any).admin_setor;
  return (
    <Card title="Funcionários e equipe" icon={<PiUsers />} open>
      {!data ? <Loading /> : data.length === 0 ? <Empty text="Ninguém na equipe." /> : data.map((m) => (
        <div key={m.user_id} className="list-item" style={{ alignItems: 'center' }}>
          <div style={{ flex: 1 }}><b>{m.name.split(' — ')[0]}</b> {m.online && <span className="live-dot" title="online agora" />}<div className="tiny muted">desde {fmt.date(m.created_at)}{ROLE_HINT[m.role] ? ` · ${ROLE_HINT[m.role]}` : ''}</div></div>
          {owner && m.role !== 'proprietario' ? (
            <select className="input" style={{ width: 'auto' }} value={m.role} disabled={busy} onChange={async (e) => { if (await run(() => api(`/api/orgs/${org.id}/equipe/${m.user_id}`, { method: 'PUT', body: { role: e.target.value } }), 'Função atualizada')) reload(); }}>
              {['gestor', 'operador', 'motorista', 'visualizador'].map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select>
          ) : <Badge tone={m.role === 'proprietario' ? 'gold' : 'green'}>{ROLE[m.role] ?? m.role}</Badge>}
          {canManage && m.role !== 'proprietario' && <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await askConfirm(`Remover ${m.name.split(' — ')[0]} da equipe?`) && await run(() => api(`/api/orgs/${org.id}/equipe/${m.user_id}`, { method: 'DELETE' }), 'Removido da equipe')) reload(); }}>Remover</button>}
        </div>
      ))}
      {canManage && (
        <div className="row" style={{ gap: 8, marginTop: 12, alignItems: 'flex-end' }}>
          <Field label="E-mail da pessoa (já cadastrada no app)"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Função"><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{['gestor', 'operador', 'motorista', 'visualizador'].map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></Field>
          <button className="btn" disabled={busy || !f.email.includes('@')} onClick={async () => { if (await run(() => api(`/api/orgs/${org.id}/equipe`, { body: f }), (r: any) => `${r.name.split(' — ')[0]} entrou na equipe`)) { setF({ ...f, email: '' }); reload(); } }}><PiUserPlus /> Adicionar</button>
        </div>
      )}
    </Card>
  );
}
