import { useEffect, useState } from 'react';
import { PiArrowDown, PiArrowUp, PiBank, PiCoins } from 'react-icons/pi';
import { api, fmt, label, newKey, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, BarChart, Card, Empty, Field, Kv, LineChart, Loading, Stat, Tabs } from '../ui';

export function WalletPage() {
  const { me, reloadMe } = useApp();
  const { data: wallets, reload: reloadWallets } = useApi<any[]>('/api/wallets');
  const [acc, setAcc] = useState<string>('');
  const [tab, setTab] = useState('extrato');
  useEffect(() => { if (wallets?.length && !acc) setAcc(wallets[0].id); }, [wallets]);
  const { data: stmt, reload: reloadStmt } = useApi<any[]>(acc ? `/api/wallets/${acc}/statement` : null, [acc], ['notification']);
  const { data: summary } = useApi<any>(acc ? `/api/finance/${acc}/summary?dias=60` : null, [acc, tab]);
  const { data: loans, reload: reloadLoans } = useApi<any[]>('/api/loans');
  const { run, busy } = useAction();
  const [tf, setTf] = useState({ to: '', kind: 'email', amount: '', desc: '', key: newKey() });
  const [lf, setLf] = useState({ amount: '50000', months: '12', kind: 'custeio_safra' });
  if (!wallets) return <Loading />;
  const w = wallets.find((x) => x.id === acc);
  const canWrite = w && (w.owner_user_id === me?.id || me?.organizations.some((o) => o.id === w.owner_org_id && ['gestor', 'proprietario'].includes(o.role)));
  const refresh = () => { reloadWallets(); reloadStmt(); reloadMe(); reloadLoans(); };
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head">
        <div><h1><PiBank /> Carteira ONOOBI COINS e ONOOBI BANK</h1><p>Moeda exclusivamente virtual (ONC), sem conversão para dinheiro real. Escrituração por partidas dobradas.</p></div>
        <select className="input" style={{ maxWidth: 360 }} value={acc} onChange={(e) => setAcc(e.target.value)} aria-label="Carteira">
          {wallets.map((x) => <option key={x.id} value={x.id}>{x.name} — {fmt.onc(x.balance_cents)}</option>)}</select>
      </div>
      {w && (
        <div className="grid g4">
          <Stat icon={<PiCoins />} label="Saldo" value={fmt.onc(w.balance_cents)} sub={w.org_name ?? 'carteira pessoal'} tone="gold" />
          {summary && <>
            <Stat icon={<PiArrowUp />} label="Entradas (60 dias)" value={fmt.onc(summary.dre.receitas)} />
            <Stat icon={<PiArrowDown />} label="Saídas (60 dias)" value={fmt.onc(summary.dre.despesas)} tone="earth" />
            <Stat icon={<PiBank />} label="Patrimônio líquido (est.)" value={fmt.onc(summary.patrimonio.patrimonio_liquido)} sub={`passivos ${fmt.onc(summary.patrimonio.passivos)}`} tone="blue" />
          </>}
        </div>
      )}
      <Card>
        <Tabs tabs={[['extrato', 'Extrato'], ['dre', 'Resultado e fluxo de caixa'], ['contas', 'Contas a pagar/receber'], ['transferir', 'Transferir'], ['banco', 'ONOOBI BANK']]} value={tab} onChange={setTab} />
        {tab === 'extrato' && (!stmt ? <Loading /> : !stmt.length ? <Empty text="Sem lançamentos." /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Data (sim.)</th><th>Descrição</th><th>Contraparte</th><th>Tipo</th><th className="right">Valor</th><th className="right">Saldo</th></tr></thead>
            <tbody>{stmt.map((s) => <tr key={s.id}><td className="small">{fmt.dateTime(s.sim_at)}</td><td>{s.description}</td><td className="small muted">{s.counterparty}</td><td><Badge tone="earth">{label(s.kind)}</Badge></td>
              <td className="right" style={{ color: s.amount_cents >= 0 ? 'var(--verde)' : 'var(--vermelho)', fontWeight: 600 }}>{s.amount_cents >= 0 ? '+' : ''}{fmt.onc(s.amount_cents)}</td><td className="right">{fmt.onc(s.balance_after_cents)}</td></tr>)}</tbody></table></div>
        ))}
        {tab === 'dre' && (!summary ? <Loading /> : (
          <div className="stack">
            <div className="grid g3"><div><div className="small muted">Receitas</div><b>{fmt.onc(summary.dre.receitas)}</b></div><div><div className="small muted">Despesas</div><b>{fmt.onc(summary.dre.despesas)}</b></div>
              <div><div className="small muted">Resultado do período</div><b style={{ color: summary.dre.resultado >= 0 ? 'var(--verde)' : 'var(--vermelho)' }}>{fmt.onc(summary.dre.resultado)}</b></div></div>
            <LineChart series={[{ name: 'Saldo', color: 'var(--verde)', points: summary.fluxo_caixa.map((d: any) => ({ x: new Date(d.dia).getTime(), y: d.saldo / 100 })) }]} format={(v) => fmt.n(v, 0)} />
            <BarChart data={summary.dre.por_tipo.map((k: any) => ({ label: label(k.kind), value: ((k.entradas ?? 0) - (k.saidas ?? 0)) / 100, color: (k.entradas ?? 0) >= (k.saidas ?? 0) ? 'var(--verde)' : 'var(--laranja)' }))} format={(v) => fmt.n(v, 0)} />
            <Kv items={Object.entries(summary.patrimonio.ativos).map(([k, v]) => [label(k), fmt.onc(v as number)] as [string, string])} />
            <div className="tiny muted">{summary.patrimonio.observacao}</div>
          </div>
        ))}
        {tab === 'contas' && summary && (
          <div className="grid g2">
            <div><h3>A receber</h3>{[...summary.contas_a_receber].map((c: any, i: number) => <div key={i} className="list-item small"><span style={{ flex: 1 }}>{label(c.tipo)} {c.ref}</span><b>{fmt.onc(c.valor)}</b></div>)}{!summary.contas_a_receber.length && <div className="muted small">Nada a receber.</div>}
              <h3 style={{ marginTop: 14 }}>Em custódia (pago, aguardando entrega)</h3>{summary.custodias.map((c: any, i: number) => <div key={i} className="list-item small"><span style={{ flex: 1 }}>{label(c.tipo)} {c.ref}</span><b>{fmt.onc(c.valor)}</b></div>)}</div>
            <div><h3>A pagar</h3>{summary.contas_a_pagar.map((c: any, i: number) => <div key={i} className="list-item small"><span style={{ flex: 1 }}>{label(c.tipo)} ({label(c.ref)})</span><b>{fmt.onc(c.valor)}</b></div>)}{!summary.contas_a_pagar.length && <div className="muted small">Nada a pagar.</div>}</div>
          </div>
        )}
        {tab === 'transferir' && (!canWrite ? <Alert kind="warn">Você não pode movimentar esta carteira.</Alert> : (
          <div className="stack">
            <div className="form-grid">
              <Field label="Destino"><select className="input" value={tf.kind} onChange={(e) => setTf({ ...tf, kind: e.target.value })}><option value="email">Usuário (e-mail)</option><option value="org">Organização (ID)</option></select></Field>
              <Field label={tf.kind === 'email' ? 'E-mail' : 'ID da organização'}><input className="input" value={tf.to} onChange={(e) => setTf({ ...tf, to: e.target.value })} /></Field>
              <Field label="Valor (ONC)"><input className="input" inputMode="decimal" value={tf.amount} onChange={(e) => setTf({ ...tf, amount: e.target.value })} /></Field>
              <Field label="Descrição"><input className="input" value={tf.desc} onChange={(e) => setTf({ ...tf, desc: e.target.value })} /></Field>
            </div>
            <button className="btn" disabled={busy || !tf.to || !Number(tf.amount)} onClick={async () => {
              if (await run(() => api('/api/wallets/transfer', { body: { from_account_id: acc, [tf.kind === 'email' ? 'to_email' : 'to_org_id']: tf.to, amount: Number(tf.amount), description: tf.desc || 'Transferência', request_key: tf.key } }), 'Transferência concluída')) { setTf({ to: '', kind: tf.kind, amount: '', desc: '', key: newKey() }); refresh(); }
            }}>Transferir</button>
          </div>
        ))}
        {tab === 'banco' && (
          <div className="stack">
            {canWrite && (
              <div className="form-grid">
                <Field label="Linha"><select className="input" value={lf.kind} onChange={(e) => setLf({ ...lf, kind: e.target.value })}><option value="custeio_safra">Custeio de safra (juros 30% menores)</option><option value="emprestimo">Empréstimo</option></select></Field>
                <Field label="Valor (ONC)"><input className="input" value={lf.amount} onChange={(e) => setLf({ ...lf, amount: e.target.value })} /></Field>
                <Field label="Prazo (meses simulados)"><input className="input" value={lf.months} onChange={(e) => setLf({ ...lf, months: e.target.value })} /></Field>
                <div className="field"><label>&nbsp;</label><button className="btn" disabled={busy} onClick={async () => { if (await run(() => api('/api/loans', { body: { account_id: acc, amount: Number(lf.amount), months: Number(lf.months), kind: lf.kind } }), (r: any) => `Crédito liberado a ${r.rate_monthly_pct}% ao mês`)) refresh(); }}>Contratar</button></div>
              </div>
            )}
            {!loans?.length ? <div className="muted small">Sem empréstimos.</div> : (
              <table className="table"><thead><tr><th>Tipo</th><th>Conta</th><th className="right">Principal</th><th className="right">Saldo devedor</th><th className="right">Juros pagos</th><th>Taxa</th><th>Situação</th><th /></tr></thead>
                <tbody>{loans.map((l) => <tr key={l.id}><td>{label(l.kind)}</td><td className="small">{l.account_name}</td><td className="right">{fmt.onc(l.principal_cents)}</td><td className="right">{fmt.onc(l.outstanding_cents)}</td><td className="right">{fmt.onc(l.interest_paid_cents)}</td>
                  <td>{fmt.n(l.rate_monthly_pct, 2)}% a.m.</td><td><Badge k={l.status === 'ativo' ? 'em_andamento' : 'concluido'}>{l.status}</Badge></td>
                  <td>{l.status === 'ativo' && <button className="btn sm ghost" disabled={busy} onClick={async () => { const v = prompt('Valor a pagar (ONC):', String(l.outstanding_cents / 100)); if (v && await run(() => api(`/api/loans/${l.id}/pay`, { body: { amount: Number(v) } }), 'Pagamento registrado')) refresh(); }}>Pagar</button>}</td></tr>)}</tbody></table>
            )}
            <div className="tiny muted">Juros são cobrados a cada 30 dias simulados sobre o saldo devedor. Limite por conta definido pelo administrador.</div>
          </div>
        )}
      </Card>
    </div>
  );
}
