// Minha conta: dados do usuário, troca de senha, como instalar no celular e sair.
import { useState } from 'react';
import { PiUserCircle } from 'react-icons/pi';
import { api, DEMO, fmt, go, setToken, useAction, useApp } from '../lib';
import { Alert, Card, Field } from '../ui';

export function AccountPage() {
  const { me, setMe } = useApp();
  const { run, busy } = useAction();
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  if (!me) return null;
  const logout = () => { setToken(null); setMe(null); go('/login'); };
  const change = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pw.next !== pw.again) { await run(async () => { throw new Error('A confirmação não confere com a nova senha'); }); return; }
    const r = await run(() => api('/api/auth/change-password', { body: { current: pw.current, next: pw.next } }), 'Senha alterada. As outras sessões foram encerradas.');
    if (r?.token) { setToken(r.token); setPw({ current: '', next: '', again: '' }); }
  };
  return (
    <div className="stack">
      <div className="page-head"><div><h1><PiUserCircle /> Minha conta</h1><p>{me.name} · {me.email}{me.is_admin ? ' · administrador' : ''}</p></div></div>
      <div className="grid g2">
        <Card title="Resumo">
          <div className="stack" style={{ gap: 6 }}>
            <div>Saldo: <b>{fmt.onc(me.balance_cents)}</b> <span className="muted small">(moeda virtual, sem valor real)</span></div>
            <div>Caminhões: {me.vehicles.length ? me.vehicles.map((v: any) => `${v.plate} — ${v.model}`).join(' · ') : 'nenhum'}</div>
            <div>Organizações: {me.organizations.length ? me.organizations.map((o: any) => `${o.name} (${o.role})`).join(' · ') : 'nenhuma — motorista autônomo'}</div>
          </div>
        </Card>
        <Card title="Trocar senha">
          {DEMO ? <Alert kind="info">Na demonstração a senha não pode ser trocada.</Alert> : (
            <form className="stack" onSubmit={change}>
              <Field label="Senha atual"><input className="input" type="password" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
              <Field label="Nova senha" hint="Mínimo de 8 caracteres"><input className="input" type="password" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
              <Field label="Repita a nova senha"><input className="input" type="password" required minLength={8} autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} /></Field>
              <button className="btn" disabled={busy}>Trocar senha</button>
            </form>
          )}
        </Card>
        <Card title="Instalar no celular">
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li><b>Android (Chrome):</b> menu ⋮ → <i>Instalar app</i> ou <i>Adicionar à tela inicial</i>.</li>
            <li><b>iPhone (Safari):</b> botão Compartilhar → <i>Adicionar à Tela de Início</i>.</li>
            <li>Permita o microfone para usar o rádio PX e deixe o som ligado para ouvir as vozes do pátio e do GPS.</li>
          </ul>
        </Card>
        <Card title="Sessão">
          <button className="btn ghost" onClick={logout}>Sair desta conta</button>
        </Card>
      </div>
    </div>
  );
}
