import { useEffect, useState } from 'react';
import { ContactButtons, type Contato } from './help';
import { api, DEMO, go, setToken, useAction, useApp } from '../lib';
import { Alert, Field, Logo } from '../ui';

const DEMO_ACCOUNTS = [
  ['admin@onoobi.demo', 'Administrador'], ['cooperativa@onoobi.demo', 'Cooperativa'], ['produtor@onoobi.demo', 'Produtor rural'],
  ['transportadora@onoobi.demo', 'Transportadora'], ['motorista@onoobi.demo', 'Motorista autônomo'], ['motorista2@onoobi.demo', 'Motorista de transportadora'],
];

export function LoginPage() {
  const { setMe } = useApp();
  const { run, busy } = useAction();
  const [mode, setMode] = useState<'login' | 'cadastro'>('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  // Servidor real: só mostra o cadastro se estiver aberto e só mostra contas demo se existirem.
  const [info, setInfo] = useState<{ cadastro_aberto: boolean; contas_demo: boolean; caminhao_inicial: boolean; contato?: Contato } | null>(null);
  useEffect(() => { if (!DEMO) api('/api/public-info').then(setInfo).catch(() => setInfo(null)); }, []);
  const submit = async (e?: React.FormEvent, override?: { email: string; password: string }) => {
    e?.preventDefault();
    const body = override ?? (mode === 'login' ? { email: f.email, password: f.password } : f);
    const r = await run(() => api(mode === 'login' || override ? '/api/auth/login' : '/api/auth/register', { body }));
    if (r) { setToken(r.token); setMe(r.user); go('/'); }
  };
  const form = (
    <form className="stack" onSubmit={submit}>
      {mode === 'cadastro' && <Field label="Nome"><input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></Field>}
      <Field label="E-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></Field>
      <Field label="Senha"><input className="input" type="password" required minLength={mode === 'cadastro' ? 8 : 1} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></Field>
      <button className="btn" disabled={busy}>{mode === 'login' ? 'Entrar' : 'Criar conta de motorista'}</button>
      {mode === 'cadastro' && <p className="muted small" style={{ margin: 0 }}>Você recebe um saldo inicial em ONC (moeda virtual do jogo){info?.caminhao_inicial ? ' e um caminhão virtual cedido para começar a puxar fretes' : ''}. Cooperativas, fazendas e transportadoras são cadastradas pelo administrador.</p>}
      {(info?.cadastro_aberto || mode === 'cadastro') && <button type="button" className="btn ghost" onClick={() => setMode(mode === 'login' ? 'cadastro' : 'login')}>{mode === 'login' ? 'Sou motorista e quero me cadastrar' : 'Já tenho conta'}</button>}
      {info && !info.cadastro_aberto && <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>Cadastro por convite: peça seu acesso ao administrador.</p>}
      {info?.contato && (info.contato.whatsapp_link || info.contato.instagram_link) && (
        <div className="login-help"><span className="small muted">Precisa de ajuda?</span><ContactButtons c={info.contato} compact /></div>
      )}
    </form>
  );
  return (
    <div className="login-wrap">
      <div className="card login">
        <div className="brand" style={{ color: 'var(--text)' }}><Logo size={44} /><div><b style={{ fontSize: '1.2rem' }}>ONOOBI AGRO LOG</b><small style={{ color: 'var(--terra)' }}>AGRONEGÓCIO · ECONOMIA · LOGÍSTICA</small></div></div>
        <p className="muted small" style={{ textAlign: 'center', marginTop: 0 }}>Gestão integrada da cooperativa virtual, das fazendas e dos fretes do Euro Truck Simulator 2.</p>
        {DEMO && (
          <div className="stack" style={{ gap: 8 }}>
            <Alert kind="info">Demonstração navegável com dados fictícios. Para viver a fila do pátio, a nota fiscal, o GPS com voz e o rádio, entre como motorista:</Alert>
            {[...DEMO_ACCOUNTS].sort((a, b) => Number(b[0].startsWith('motorista')) - Number(a[0].startsWith('motorista'))).map(([email, l]) => (
              <button key={email} className={`btn ${email.startsWith('motorista') ? '' : 'ghost'}`} disabled={busy} onClick={() => submit(undefined, { email, password: 'onoobi123' })}>
                {l}{email === 'motorista2@onoobi.demo' ? ' — na fila do pátio' : email === 'motorista@onoobi.demo' ? ' — carregando agora' : ''}</button>))}
          </div>
        )}
        {!DEMO && form}
        {!DEMO && info?.contas_demo && (
          <div style={{ marginTop: 16 }}>
            <Alert kind="info">Contas de demonstração (dados fictícios, senha <b>onoobi123</b>):</Alert>
            <div className="row" style={{ marginTop: 8 }}>
              {DEMO_ACCOUNTS.map(([email, l]) => <button key={email} className="btn ghost sm" disabled={busy} onClick={() => submit(undefined, { email, password: 'onoobi123' })}>{l}</button>)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
