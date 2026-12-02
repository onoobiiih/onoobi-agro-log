import { useEffect, useState } from 'react';
import { PiGear, PiPause, PiPlay } from 'react-icons/pi';
import { api, fmt, go, label, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Card, Empty, Field, Loading, Modal, Tabs } from '../ui';
import { AdminCargos, AdminContato, AdminVideo, CargoSelect } from './admin2';
import { StaffDocuments } from './staff';
import { askConfirm, notice } from '../confirm';

const TABS: [string, string][] = [['geral', 'Visão geral'], ['usuarios', 'Usuários'], ['cargos', 'Cargos'], ['documentos', 'Documentos'], ['video', 'Anúncios'],
  ['organizacoes', 'Organizações'], ['cadastros', 'Cadastros'], ['parametros', 'Economia e parâmetros'], ['fretes', 'Monitor de fretes'], ['cotacoes', 'Cotações'],
  ['integracoes', 'Integrações'], ['comunicacao', 'Moderação'], ['contato', 'Contato e ajuda'], ['auditoria', 'Auditoria']];

function Overview() {
  const { clock } = useApp();
  const { run, busy } = useAction();
  const { data: accounts } = useApi<any[]>('/api/admin/accounts');
  const [scale, setScale] = useState('');
  const [msg, setMsg] = useState({ title: '', body: '', discord: false });
  const [grant, setGrant] = useState({ email: '', amount: '', reason: '' });
  const setClock = (body: any) => run(() => api('/api/admin/clock', { method: 'PUT', body }), 'Relógio atualizado');
  const system = accounts?.filter((a) => !a.owner_org_id && !a.owner_user_id) ?? [];
  return (
    <div className="grid g2">
      <Card title="Relógio da simulação">
        {clock && <p>Data simulada: <b>{fmt.dateTime(clock.sim_now)}</b> · escala {clock.time_scale}× · {clock.paused ? 'pausado' : 'rodando'}</p>}
        <div className="row">
          <button className="btn ghost" disabled={busy} onClick={() => setClock({ paused: !clock?.paused })}>{clock?.paused ? <><PiPlay /> Retomar</> : <><PiPause /> Pausar servidor</>}</button>
          {[1, 60, 360, 1440].map((s) => <button key={s} className="btn ghost sm" disabled={busy} onClick={() => setClock({ time_scale: s })}>{s === 1 ? 'Tempo real' : `${s}×`}</button>)}
          <input className="input" style={{ width: 90 }} placeholder="escala" value={scale} onChange={(e) => setScale(e.target.value)} />
          <button className="btn sm" disabled={busy || !Number(scale)} onClick={() => setClock({ time_scale: Number(scale) })}>Aplicar</button>
        </div>
        <p className="tiny muted">Em tempo real (1×) e na data atual, a simulação usa o clima real (Open-Meteo). Acelerado: clima simulado, sempre identificado.</p>
      </Card>
      <Card title="Contas do sistema">
        <table className="table"><tbody>{system.map((a) => <tr key={a.id}><td>{a.name}</td><td className="right">{fmt.onc(a.balance_cents)}</td></tr>)}</tbody></table>
        <p className="tiny muted">A conta de emissão é negativa: seu valor absoluto é o total de ONC em circulação. A soma de todas as contas é sempre zero.</p>
      </Card>
      <Card title="Comunicado geral">
        <div className="stack"><input className="input" placeholder="Título" value={msg.title} onChange={(e) => setMsg({ ...msg, title: e.target.value })} />
          <textarea className="input" style={{ fontFamily: 'inherit' }} placeholder="Mensagem" value={msg.body} onChange={(e) => setMsg({ ...msg, body: e.target.value })} />
          <label className="small"><input type="checkbox" checked={msg.discord} onChange={(e) => setMsg({ ...msg, discord: e.target.checked })} /> Enviar também ao canal de comunicados do Discord</label>
          <button className="btn" disabled={busy || msg.title.length < 3} onClick={() => run(() => api('/api/admin/broadcast', { body: msg }), (r: any) => `Enviado para ${r.enviados} destinatários`)}>Enviar</button></div>
      </Card>
      <Card title="Bonificação / ajuste de saldo (auditado)">
        <div className="stack"><input className="input" placeholder="E-mail do usuário" value={grant.email} onChange={(e) => setGrant({ ...grant, email: e.target.value })} />
          <input className="input" placeholder="Valor em ONC (negativo = multa/recolhimento)" value={grant.amount} onChange={(e) => setGrant({ ...grant, amount: e.target.value })} />
          <input className="input" placeholder="Motivo" value={grant.reason} onChange={(e) => setGrant({ ...grant, reason: e.target.value })} />
          <button className="btn gold" disabled={busy} onClick={async () => {
            const users = await api<any[]>('/api/admin/users');
            const u = users.find((x) => x.email === grant.email.toLowerCase());
            if (!u) return notice('Usuário não encontrado');
            await run(() => api('/api/admin/wallet/grant', { body: { user_id: u.id, amount: Number(grant.amount), reason: grant.reason } }), 'Lançamento registrado');
          }}>Lançar</button></div>
      </Card>
    </div>
  );
}

function Users() {
  const { data, reload } = useApi<any[]>('/api/admin/users');
  const { data: cargos } = useApi<any[]>('/api/cargos');
  const [q, setQ] = useState('');
  const { run, busy } = useAction();
  const [nu, setNu] = useState<any>(null);
  if (!data) return <Loading />;
  return (
    <Card title={`Usuários (${data.length})`} actions={<div className="row"><input className="input" style={{ maxWidth: 180 }} placeholder="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
      <button className="btn sm" onClick={() => setNu({ name: '', email: '', password: '', is_admin: false })}>Novo usuário</button></div>}>
      <p className="small muted" style={{ marginTop: 0 }}>Troque o <b>cargo</b> na coluna Cargo: a pessoa recebe na hora o aviso “Parabéns, você foi promovido(a)…” e passa a ver o painel do novo cargo.</p>
      <div className="table-wrap"><table className="table"><thead><tr><th>Nome</th><th>Cargo</th><th>E-mail</th><th>Organizações</th><th className="right">Saldo</th><th>Situação</th><th /></tr></thead>
        <tbody>{data.filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q.toLowerCase())).map((u) => <tr key={u.id}><td>{u.name} {u.is_demo && <Badge>demo</Badge>}</td>
          <td style={{ minWidth: 170 }}>{cargos ? <CargoSelect user={u} cargos={cargos} onDone={reload} /> : '…'}</td><td className="small">{u.email}</td>
          <td className="small">{u.orgs.map((o: any) => `${o.org} (${o.role})`).join(', ') || '—'}</td><td className="right">{fmt.onc(u.balance_cents)}</td><td><Badge k={u.status === 'ativo' ? 'disponivel' : 'cancelado'}>{u.status}</Badge></td>
          <td><select className="input" value="" disabled={busy} onChange={async (e) => { const st = e.target.value; if (st && await run(() => api(`/api/admin/users/${u.id}`, { method: 'PUT', body: { status: st } }), `Usuário ${st}`)) reload(); }}>
            <option value="">Alterar…</option><option value="ativo">Ativar</option><option value="suspenso">Suspender</option><option value="bloqueado">Bloquear</option></select></td></tr>)}</tbody></table></div>
      {nu && <Modal title="Novo usuário" onClose={() => setNu(null)}>
        <div className="form-grid">{['name', 'email', 'password'].map((k) => <Field key={k} label={k === 'name' ? 'Nome' : k === 'email' ? 'E-mail' : 'Senha (mín. 8)'}><input className="input" type={k === 'password' ? 'password' : 'text'} value={nu[k]} onChange={(e) => setNu({ ...nu, [k]: e.target.value })} /></Field>)}</div>
        <label className="small"><input type="checkbox" checked={nu.is_admin} onChange={(e) => setNu({ ...nu, is_admin: e.target.checked })} /> Administrador</label>
        <div><button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await run(() => api('/api/admin/users', { body: nu }), 'Usuário criado')) { setNu(null); reload(); } }}>Criar</button></div>
      </Modal>}
    </Card>
  );
}

function Orgs() {
  const { data, reload } = useApi<any[]>('/api/admin/entities/organizations');
  const { run, busy } = useAction();
  const [m, setM] = useState<any>(null);
  if (!data) return <Loading />;
  return (
    <Card title={`Organizações (${data.length})`} actions={<button className="btn sm" onClick={() => go('/admin/cadastros/organizations')}>Cadastrar organização</button>}>
      <div className="table-wrap"><table className="table"><thead><tr><th>Nome</th><th>Tipo</th><th>Agente automático</th><th>Situação</th><th /></tr></thead>
        <tbody>{data.map((o) => <tr key={o.id}><td>{o.name}{o.is_demo && <Badge>demo</Badge>}</td><td>{label(o.type)}</td><td>{o.is_npc ? 'sim' : 'não'}</td><td>{o.status}</td>
          <td><button className="btn ghost sm" onClick={() => setM({ org: o, email: '', role: 'gestor', commission_pct: 0 })}>Vincular membro</button></td></tr>)}</tbody></table></div>
      {m && <Modal title={`Vincular membro — ${m.org.name}`} onClose={() => setM(null)}>
        <div className="form-grid"><Field label="E-mail"><input className="input" value={m.email} onChange={(e) => setM({ ...m, email: e.target.value })} /></Field>
          <Field label="Papel"><select className="input" value={m.role} onChange={(e) => setM({ ...m, role: e.target.value })}>{['proprietario', 'gestor', 'operador', 'motorista', 'visualizador'].map((r) => <option key={r}>{r}</option>)}</select></Field>
          <Field label="Comissão (%)"><input className="input" value={m.commission_pct} onChange={(e) => setM({ ...m, commission_pct: e.target.value })} /></Field></div>
        <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/orgs/${m.org.id}/members`, { body: { email: m.email, role: m.role, commission_pct: Number(m.commission_pct) } }), 'Membro vinculado')) { setM(null); reload(); } }}>Salvar</button>
      </Modal>}
    </Card>
  );
}

const ENTITY_LABELS: Record<string, string> = {
  organizations: 'Organizações', products: 'Produtos', facilities: 'Unidades (silos, armazéns…)', cities: 'Cidades', machine_models: 'Máquinas e implementos',
  crops: 'Culturas', recipes: 'Receitas industriais', operation_types: 'Operações agrícolas', land_listings: 'Terras à venda', weather_events: 'Eventos climáticos simulados',
  game_company_map: 'Mapa: empresas do jogo ↔ unidades', game_cargo_map: 'Mapa: cargas do jogo ↔ produtos', vehicle_configs: 'Configurações veiculares',
};

function Entities({ name }: { name?: string }) {
  const { data: meta } = useApi<any>('/api/admin/entities');
  const ent = name && meta?.[name] ? name : 'products';
  const { data, reload } = useApi<any[]>(`/api/admin/entities/${ent}`, [ent]);
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<any>(null);
  if (!meta || !data) return <Loading />;
  const fields = meta[ent].fields as Record<string, string>;
  const pk = ['vehicle_configs', 'operation_types'].includes(ent) ? 'code' : 'id';
  const cols = Object.keys(fields).slice(0, 5);
  const show = (v: any) => (v == null ? '—' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));
  const save = async () => {
    const body: any = {};
    for (const [k, t] of Object.entries(fields)) {
      if (!(k in edit.values)) continue;
      let v = edit.values[k];
      if (t === 'json' && typeof v === 'string') { try { v = JSON.parse(v); } catch { return notice(`JSON inválido em ${k}`); } }
      body[k] = v;
    }
    if (!edit.id && pk === 'code') body.code = edit.values.code;
    const ok = edit.id ? await run(() => api(`/api/admin/entities/${ent}/${edit.id}`, { method: 'PUT', body }), 'Salvo') : await run(() => api(`/api/admin/entities/${ent}`, { body }), 'Criado');
    if (ok) { setEdit(null); reload(); }
  };
  return (
    <Card title={ENTITY_LABELS[ent] ?? ent} actions={<>
      <select className="input" value={ent} onChange={(e) => go(`/admin/cadastros/${e.target.value}`)} aria-label="Cadastro">{Object.keys(meta).map((k) => <option key={k} value={k}>{ENTITY_LABELS[k] ?? k}</option>)}</select>
      {ent !== 'operation_types' && <button className="btn sm" onClick={() => setEdit({ id: null, values: {} })}>Novo</button>}</>}>
      <Alert kind="info">Alterações entram em vigor sem modificar o código e ficam registradas na auditoria. Campos JSON/listas aceitam texto JSON.</Alert>
      <div className="table-wrap" style={{ marginTop: 10 }}><table className="table"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
        <tbody>{data.map((row) => <tr key={row[pk]}>{cols.map((c) => <td key={c} className="small">{show(row[c])}</td>)}
          <td><button className="btn ghost sm" onClick={() => setEdit({ id: row[pk], values: Object.fromEntries(Object.keys(fields).map((k) => [k, fields[k] === 'json' ? JSON.stringify(row[k] ?? null) : row[k]])) })}>Editar</button>
            {['weather_events', 'game_company_map', 'game_cargo_map', 'land_listings'].includes(ent) && <button className="btn ghost sm" onClick={async () => { if (await askConfirm('Excluir?') && await run(() => api(`/api/admin/entities/${ent}/${row.id}`, { method: 'DELETE' }), 'Excluído')) reload(); }}>Excluir</button>}</td></tr>)}</tbody></table></div>
      {edit && <Modal title={edit.id ? 'Editar' : 'Novo registro'} onClose={() => setEdit(null)}>
        <div className="form-grid">
          {!edit.id && pk === 'code' && <Field label="code"><input className="input" value={edit.values.code ?? ''} onChange={(e) => setEdit({ ...edit, values: { ...edit.values, code: e.target.value } })} /></Field>}
          {Object.entries(fields).map(([k, t]) => (
            <Field key={k} label={`${k} (${t})`}>
              {t === 'bool' ? <select className="input" value={String(edit.values[k] ?? '')} onChange={(e) => setEdit({ ...edit, values: { ...edit.values, [k]: e.target.value === 'true' } })}><option value="">—</option><option value="true">sim</option><option value="false">não</option></select>
                : t === 'json' ? <textarea className="input" value={edit.values[k] ?? ''} onChange={(e) => setEdit({ ...edit, values: { ...edit.values, [k]: e.target.value } })} />
                : <input className="input" value={Array.isArray(edit.values[k]) ? edit.values[k].join(',') : edit.values[k] ?? ''} onChange={(e) => setEdit({ ...edit, values: { ...edit.values, [k]: e.target.value } })} />}
            </Field>
          ))}
        </div>
        <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={save}>Salvar</button>
      </Modal>}
    </Card>
  );
}

function Settings() {
  const { data, reload } = useApi<any[]>('/api/admin/settings');
  const { run, busy } = useAction();
  const [txt, setTxt] = useState<Record<string, string>>({});
  useEffect(() => { if (data) setTxt(Object.fromEntries(data.map((s) => [s.key, JSON.stringify(s.value, null, 2)]))); }, [data]);
  if (!data) return <Loading />;
  return (
    <div className="stack">
      <Alert kind="info">Limites de variação de preços, custos de frete, piso ANTT, regras de telemetria, juros do banco e mais. Mudanças são auditadas.</Alert>
      {data.map((s) => (
        <Card key={s.key} title={s.key} actions={<button className="btn sm" disabled={busy} onClick={async () => {
          let value; try { value = JSON.parse(txt[s.key]); } catch { return notice('JSON inválido'); }
          if (await run(() => api(`/api/admin/settings/${s.key}`, { method: 'PUT', body: { value } }), 'Parâmetro salvo')) reload();
        }}>Salvar</button>}>
          <p className="small muted" style={{ marginTop: 0 }}>{s.description}</p>
          <textarea className="input" style={{ minHeight: 160 }} value={txt[s.key] ?? ''} onChange={(e) => setTxt({ ...txt, [s.key]: e.target.value })} aria-label={s.key} />
        </Card>
      ))}
    </div>
  );
}

function FreightMonitor() {
  const [flt, setFlt] = useState('');
  const { data, reload } = useApi<any[]>(`/api/admin/loads${flt ? `?verificacao=${flt}` : ''}`, [flt], ['freight_updated']);
  const { run, busy } = useAction();
  if (!data) return <Loading />;
  return (
    <Card title="Todas as cargas" actions={<select className="input" value={flt} onChange={(e) => setFlt(e.target.value)}><option value="">Todas</option>{['pendente', 'verificada', 'com_alertas', 'declarada', 'rejeitada'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>}>
      <div className="table-wrap"><table className="table"><thead><tr><th>Carga</th><th>Motorista</th><th>Produto / rota</th><th>Situação</th><th>Verificação</th><th className="right">Pago</th><th>Ação</th></tr></thead>
        <tbody>{data.map((l) => <tr key={l.id}><td className="mono"><a href={`#/cargas/${l.id}`}>{l.code}</a></td><td>{l.driver}<div className="tiny muted">{l.plate}</div></td><td className="small">{l.product}<div className="muted">{l.origin} → {l.destination}</div></td>
          <td><Badge k={l.status} /></td><td><Badge k={l.verification_status} />{l.verification?.avaliacao?.flags?.length > 0 && <div className="tiny muted">{l.verification.avaliacao.flags.join(', ')}</div>}</td><td className="right">{fmt.onc(l.net_payment_cents)}</td>
          <td>{l.verification_status === 'rejeitada' && l.status !== 'entregue' && <button className="btn sm gold" disabled={busy} onClick={async () => { const note = prompt('Justificativa para liberar a entrega:'); if (note && await run(() => api(`/api/admin/loads/${l.id}/force-deliver`, { body: { note } }), 'Entrega liberada')) reload(); }}>Liberar entrega</button>}
            {l.status === 'entregue' && ['com_alertas', 'declarada'].includes(l.verification_status) && <button className="btn sm ghost" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/loads/${l.id}/review`, { body: { decision: 'verificada', note: 'Revisado' } }), 'Marcada como verificada')) reload(); }}>Validar</button>}</td></tr>)}</tbody></table></div>
    </Card>
  );
}

function Quotes() {
  const { run, busy } = useAction();
  const { data: products } = useApi<any[]>('/api/products');
  const [q, setQ] = useState({ label: '', product_id: '', market_place: '', value: '', unit: 'R$/sc 60 kg', source: '', kind: 'admin', reference_date: new Date().toISOString().slice(0, 10), note: '' });
  const [csv, setCsv] = useState({ text: 'data;rotulo;praca;valor;unidade;produto_codigo\n', source: '', kind: 'importacao_oficial' });
  return (
    <div className="grid g2">
      <Card title="Cadastrar cotação">
        <Alert kind="warn">Cadastre apenas valores de fontes que você tem autorização para usar, com fonte, praça, unidade e data corretas. Não invente cotações reais.</Alert>
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Rótulo"><input className="input" value={q.label} onChange={(e) => setQ({ ...q, label: e.target.value })} placeholder="Soja — Paranaguá" /></Field>
          <Field label="Produto (para influenciar a economia)"><select className="input" value={q.product_id} onChange={(e) => setQ({ ...q, product_id: e.target.value })}><option value="">—</option>{products?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          <Field label="Praça"><input className="input" value={q.market_place} onChange={(e) => setQ({ ...q, market_place: e.target.value })} /></Field>
          <Field label="Valor"><input className="input" value={q.value} onChange={(e) => setQ({ ...q, value: e.target.value })} /></Field>
          <Field label="Unidade"><select className="input" value={q.unit} onChange={(e) => setQ({ ...q, unit: e.target.value })}>{['R$/sc 60 kg', 'R$/sc 50 kg', 'R$/t', 'R$/kg', 'R$/L', 'R$/@', 'US$/bu'].map((u) => <option key={u}>{u}</option>)}</select></Field>
          <Field label="Fonte"><input className="input" value={q.source} onChange={(e) => setQ({ ...q, source: e.target.value })} placeholder="CEPEA/ESALQ, CONAB, ANP…" /></Field>
          <Field label="Natureza"><select className="input" value={q.kind} onChange={(e) => setQ({ ...q, kind: e.target.value })}><option value="admin">Cadastrada pelo admin</option><option value="importacao_oficial">Importação oficial</option></select></Field>
          <Field label="Data de referência"><input className="input" type="date" value={q.reference_date} onChange={(e) => setQ({ ...q, reference_date: e.target.value })} /></Field>
        </div>
        <button className="btn" style={{ marginTop: 10 }} disabled={busy} onClick={() => run(() => api('/api/admin/market/quotes', { body: { ...q, value: Number(q.value.replace(',', '.')), product_id: q.product_id || null } }), 'Cotação cadastrada')}>Salvar</button>
      </Card>
      <Card title="Importar planilha (CSV)">
        <p className="small muted" style={{ marginTop: 0 }}>Colunas: data;rotulo;praca;valor;unidade;produto_codigo. Datas em AAAA-MM-DD ou DD/MM/AAAA.</p>
        <div className="form-grid"><Field label="Fonte"><input className="input" value={csv.source} onChange={(e) => setCsv({ ...csv, source: e.target.value })} placeholder="ANP — levantamento semanal" /></Field>
          <Field label="Natureza"><select className="input" value={csv.kind} onChange={(e) => setCsv({ ...csv, kind: e.target.value })}><option value="importacao_oficial">Importação oficial</option><option value="admin">Cadastrada pelo admin</option></select></Field></div>
        <textarea className="input" style={{ marginTop: 8 }} value={csv.text} onChange={(e) => setCsv({ ...csv, text: e.target.value })} aria-label="CSV" />
        <button className="btn" style={{ marginTop: 10 }} disabled={busy || !csv.source} onClick={async () => { const r = await run(() => api('/api/admin/market/import', { body: { csv: csv.text, source: csv.source, kind: csv.kind } })); if (r) notice(`Importadas: ${r.importadas}${r.erros.length ? `\nErros:\n${r.erros.join('\n')}` : ''}`); }}>Importar</button>
      </Card>
    </div>
  );
}

function Integrations() {
  const { data: hooks, reload } = useApi<any[]>('/api/admin/discord');
  const { data: seen } = useApi<any[]>('/api/admin/game/seen');
  const { run, busy } = useAction();
  const [h, setH] = useState({ url: '', channel: 'fretes' });
  return (
    <div className="stack">
      <Card title="Discord (webhooks)">
        <div className="row"><input className="input" style={{ flex: 1, minWidth: 220 }} placeholder="https://discord.com/api/webhooks/…" value={h.url} onChange={(e) => setH({ ...h, url: e.target.value })} />
          <select className="input" style={{ width: 160 }} value={h.channel} onChange={(e) => setH({ ...h, channel: e.target.value })}>{['fretes', 'entregas', 'producao', 'comunicados', 'urgentes'].map((c) => <option key={c}>{c}</option>)}</select>
          <button className="btn" disabled={busy} onClick={async () => { if (await run(() => api('/api/admin/discord', { body: h }), 'Webhook salvo (cifrado)')) { setH({ url: '', channel: h.channel }); reload(); } }}>Adicionar</button></div>
        {hooks?.map((x) => <div key={x.id} className="list-item small"><span style={{ flex: 1 }}>#{x.channel} {x.org ? `· ${x.org}` : '· global'}</span><button className="btn ghost sm" onClick={async () => { if (await run(() => api(`/api/admin/discord/${x.id}`, { method: 'DELETE' }), 'Removido')) reload(); }}>Remover</button></div>)}
        <p className="tiny muted">As URLs ficam cifradas no banco. Notificações de fretes, entregas, produção, comunicados e urgências são enviadas automaticamente.</p>
      </Card>
      <Card title="Empresas e cargas vistas na telemetria" actions={<a className="btn sm ghost" href="#/admin/cadastros/game_company_map">Cadastrar correspondências</a>}>
        <p className="small muted" style={{ marginTop: 0 }}>Use estes IDs (do mapa base ou de mods brasileiros) para ligar empresas do jogo às unidades do ONOOBI e cargas do jogo aos produtos.</p>
        {!seen?.length ? <Empty text="Nenhum trabalho do jogo recebido ainda." /> : (
          <div className="table-wrap"><table className="table"><thead><tr><th>Origem (empresa/cidade)</th><th>Destino (empresa/cidade)</th><th>Carga</th><th className="right">Vezes</th></tr></thead>
            <tbody>{seen.map((s, i) => <tr key={i}><td className="mono small">{s.source_company_id} / {s.source_city_id}</td><td className="mono small">{s.destination_company_id} / {s.destination_city_id}</td><td className="mono small">{s.cargo_id} ({s.cargo})</td><td className="right">{s.vezes}</td></tr>)}</tbody></table></div>
        )}
      </Card>
    </div>
  );
}

function Audit() {
  const { data } = useApi<any[]>('/api/admin/audit');
  if (!data) return <Loading />;
  return (
    <Card title="Histórico de alterações administrativas">
      <div className="table-wrap"><table className="table"><thead><tr><th>Quando</th><th>Quem</th><th>Ação</th><th>Entidade</th><th>Detalhes</th></tr></thead>
        <tbody>{data.map((a) => <tr key={a.id}><td className="small">{fmt.dateTime(a.at)}</td><td className="small">{a.actor_name ?? 'sistema'}</td><td><Badge tone="earth">{a.action}</Badge></td><td className="small">{a.entity}</td>
          <td className="small mono" style={{ maxWidth: 380, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={JSON.stringify(a.after)}>{a.note ?? JSON.stringify(a.after)?.slice(0, 120)}</td></tr>)}</tbody></table></div>
    </Card>
  );
}

export function AdminPage({ tab, sub }: { tab?: string; sub?: string }) {
  const { me } = useApp();
  if (!me?.is_admin) return <Empty text="Acesso restrito a administradores." />;
  const t = tab ?? 'geral';
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiGear /> Administração</h1><p>Controle total da economia virtual, cadastros, integrações e auditoria.</p></div></div>
      <Tabs tabs={TABS} value={t} onChange={(v) => go(`/admin/${v}`)} />
      {t === 'geral' && <Overview />}
      {t === 'usuarios' && <Users />}
      {t === 'organizacoes' && <Orgs />}
      {t === 'cadastros' && <Entities name={sub} />}
      {t === 'parametros' && <Settings />}
      {t === 'fretes' && <FreightMonitor />}
      {t === 'cotacoes' && <Quotes />}
      {t === 'integracoes' && <Integrations />}
      {t === 'auditoria' && <Audit />}
      {t === 'comunicacao' && <Moderation />}
      {t === 'cargos' && <AdminCargos />}
      {t === 'documentos' && <StaffDocuments />}
      {t === 'video' && <><div className="alert info" style={{ marginBottom: 12 }}><div>Os anúncios agora ficam na <a href="#/publicidade"><b>Central de Publicidade e Comunicação</b></a> (campanhas com agenda, público, narração, botões, métricas e mais). O vídeo-anúncio rápido abaixo continua funcionando.</div></div><AdminVideo /></>}
      {t === 'contato' && <AdminContato />}
    </div>
  );
}

export function Moderation() {
  const { data, reload } = useApi<any[]>('/api/admin/chat/reports');
  const { run, busy } = useAction();
  if (!data) return <Loading />;
  return (
    <Card title="Denúncias do chat">
      {!data.length ? <div className="small muted">Nenhuma denúncia.</div> : data.map((r) => (
        <div key={r.id} className="list-item"><div style={{ flex: 1 }}><b>{r.author}</b> em <span className="mono small">{r.channel}</span>: “{r.body}”
          <div className="small muted">denunciado por {r.reporter}{r.reason ? ` — ${r.reason}` : ''} · {fmt.dateTime(r.created_at)}{r.resolved_at ? ' · resolvida' : ''}</div></div>
          <div className="row">
            {!r.deleted_at && <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/chat/messages/${r.message_id}`, { method: 'DELETE' }), 'Mensagem removida')) reload(); }}>Apagar</button>}
            <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/users/${r.author_id}/mute`, { body: { minutes: 60 * 24 } }), 'Usuário silenciado por 24 h')) reload(); }}>Silenciar 24 h</button>
            {!r.resolved_at && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => api(`/api/admin/chat/reports/${r.id}/resolve`, { body: {} }), 'Denúncia resolvida')) reload(); }}>Resolver</button>}
          </div></div>
      ))}
    </Card>
  );
}
