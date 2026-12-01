import { useEffect, useMemo, useRef, useState } from 'react';
import { PiCheckCircle, PiFileText, PiMagnifyingGlass, PiPencilSimpleLine, PiPrinter, PiSealCheck, PiSignature } from 'react-icons/pi';
import { DOC_KINDS, type DocBody, type DocKind, type Signature, WATERMARK } from '../../../shared/documents';
import { api, fmt, go, useAction, useApi, useApp } from '../lib';
import { Alert, Badge, Card, Empty, Loading, Tabs } from '../ui';

/** Nome usado na assinatura cursiva: a parte do nome cadastrado antes de " — " (o nome completo aparece abaixo da linha). */
export const signName = (name: string) => name.split(' — ')[0].replace(/\s*\(demo\)\s*$/i, '').trim();

export function SignatureMark({ sig, slotName }: { sig: Signature | null | undefined; slotName: string }) {
  if (!sig) return <div className="sig-empty">aguardando assinatura</div>;
  if (sig.mode === 'carimbo') {
    return (
      <div className="sig-stamp" title={`Carimbo eletrônico simulado — ${fmt.dateTime(sig.at)}`}>
        <b>{sig.name}</b><span>{fmt.dateTime(sig.at)}</span><span>CARIMBO VIRTUAL</span>
      </div>
    );
  }
  return (
    <div className="sig-hand" title={`Assinatura eletrônica simulada — hash ${sig.hash.slice(0, 16)}…`}>
      {sig.mode === 'desenho' && sig.path ? (
        <svg viewBox="0 0 300 100" className="sig-draw"><path d={sig.path} /></svg>
      ) : (
        <span className="sig-cursive">{signName(sig.name)}<svg viewBox="0 0 120 20" className="sig-flourish"><path d="M2 14 C 30 2, 60 22, 118 6" /></svg></span>
      )}
      <div className="sig-meta">{sig.name} · {fmt.dateTime(sig.at)} (tempo simulado)</div>
    </div>
  );
}

export function DocView({ doc }: { doc: { body: DocBody; signatures: Record<string, Signature>; vkey: string; content_hash?: string; number?: string } }) {
  const b = doc.body;
  return (
    <div className="doc-paper">
      <div className="doc-wm" aria-hidden>{WATERMARK}</div>
      <div className="doc-head">
        <div><div className="doc-issuer">{b.issuer ?? '—'}</div><div className="doc-title">{b.title}</div>{b.subtitle && <div className="doc-sub">{b.subtitle}</div>}</div>
        <div className="doc-num">{b.number && <div>Nº <b className="mono">{b.number}</b></div>}{b.series && <div>Série {b.series}</div>}</div>
      </div>
      {b.header && <div className="doc-grid">{b.header.map((f, i) => <DocCell key={i} f={f} />)}</div>}
      {b.sections.map((s, i) => (
        <div key={i} className="doc-sec">
          {s.title && <div className="doc-sec-title">{s.title}</div>}
          {s.text && <div className="doc-text">{s.text}</div>}
          {s.fields && <div className="doc-grid">{s.fields.map((f, j) => <DocCell key={j} f={f} />)}</div>}
          {s.table && (
            <div className="doc-table-wrap"><table className="doc-table"><thead><tr>{s.table.cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{s.table.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className={s.table!.right?.includes(k) ? 'r' : ''}>{c}</td>)}</tr>)}</tbody></table></div>
          )}
          {s.sigs && (
            <div className="doc-sigs">{s.sigs.map((g) => (
              <div key={g.key} className="doc-sig"><SignatureMark sig={doc.signatures?.[g.key]} slotName={g.name} /><div className="doc-sig-line" /><div className="doc-sig-role">{g.role}{!g.auto && ` — ${g.name}`}</div></div>
            ))}</div>
          )}
        </div>
      ))}
      <div className="doc-foot">{b.footer}<div className="mono">Código de verificação no app: {doc.vkey}{doc.content_hash ? ` · integridade ${doc.content_hash.slice(0, 20)}…` : ''}</div></div>
    </div>
  );
}
function DocCell({ f }: { f: { l: string; v: string; w?: number; mono?: boolean; strong?: boolean } }) {
  return <div className="doc-cell" style={{ gridColumn: `span ${Math.min(12, f.w ?? 3)}` }}><span>{f.l}</span><b className={`${f.mono ? 'mono' : ''} ${f.strong ? 'strong' : ''}`}>{f.v || '—'}</b></div>;
}

export function DocumentPage({ id }: { id: string }) {
  const { data: d, reload } = useApi<any>(`/api/documents/${id}`, [id]);
  const { run, busy } = useAction();
  if (!d) return <Loading />;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head no-print">
        <div><h1><PiFileText /> {DOC_KINDS[d.kind as DocKind]?.name ?? d.title}</h1><p>{d.load_code ? <>Carga <a href={`#/cargas/${d.load_id}`}>{d.load_code}</a> · </> : null}emitido em {fmt.dateTime(d.issued_sim)} (tempo simulado)</p></div>
        <div className="row">
          {d.can_sign.map((slot: string) => (
            <button key={slot} className="btn" disabled={busy} onClick={async () => { if (await run(() => api(`/api/documents/${id}/sign`, { body: { slot } }), 'Documento assinado')) reload(); }}>
              <PiSignature /> Assinar {slot === 'motorista' ? 'como motorista' : ''}</button>
          ))}
          <button className="btn ghost" onClick={() => print()}><PiPrinter /> Imprimir / PDF</button>
          <button className="btn ghost" onClick={() => go('/documentos')}>Voltar</button>
        </div>
      </div>
      <Alert kind="warn"><b>Documento virtual de simulação, sem valor fiscal ou jurídico.</b> {DOC_KINDS[d.kind as DocKind]?.about}</Alert>
      <DocView doc={d} />
    </div>
  );
}

function SignaturePad({ onSaved }: { onSaved: () => void }) {
  const { me } = useApp();
  const { data, reload } = useApi<any>('/api/me/signature');
  const { run, busy } = useAction();
  const cv = useRef<HTMLCanvasElement>(null);
  const pathRef = useRef<string[]>([]);
  const drawing = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const pt = (e: React.PointerEvent) => {
    const r = cv.current!.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * 300 * 10) / 10, Math.round(((e.clientY - r.top) / r.height) * 100 * 10) / 10];
  };
  const clear = () => { const c = cv.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); pathRef.current = []; setHasInk(false); };
  useEffect(() => { const c = cv.current; if (c) { c.width = 600; c.height = 200; } }, []);
  const ctx = () => { const c = cv.current!.getContext('2d')!; c.lineWidth = 3.2; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#1a2f6b'; return c; };
  return (
    <Card title={<h2><PiPencilSimpleLine /> Minha assinatura</h2>}>
      <p className="small muted" style={{ marginTop: 0 }}>Por padrão, os documentos recebem uma assinatura <b>fictícia</b> com o seu nome cadastrado (<b>{me?.name}</b>) em letra cursiva. Se preferir, desenhe a sua com o dedo.</p>
      <div className="grid g2">
        <div>
          <div className="small muted">Assinatura cursiva (padrão)</div>
          <div className="sig-preview"><SignatureMark sig={{ at: new Date().toISOString(), name: me?.name ?? '', mode: 'cursiva', hash: '' }} slotName="" /></div>
        </div>
        <div>
          <div className="small muted">Desenhar assinatura</div>
          <canvas ref={cv} className="sig-canvas" aria-label="Área para desenhar a assinatura"
            onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drawing.current = true; const [x, y] = pt(e); pathRef.current.push(`M${x} ${y}`); const c = ctx(); c.beginPath(); c.moveTo(x * 2, y * 2); }}
            onPointerMove={(e) => { if (!drawing.current) return; const [x, y] = pt(e); pathRef.current.push(`L${x} ${y}`); const c = ctx(); c.lineTo(x * 2, y * 2); c.stroke(); setHasInk(true); }}
            onPointerUp={() => { drawing.current = false; }} />
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn ghost sm" onClick={clear}>Limpar</button>
            <button className="btn sm" disabled={busy || !hasInk} onClick={async () => { if (await run(() => api('/api/me/signature', { method: 'PUT', body: { mode: 'desenho', path: pathRef.current.join(' ') } }), 'Assinatura desenhada salva')) { reload(); onSaved(); } }}>Usar este desenho</button>
            {data?.signature?.mode === 'desenho' && <button className="btn ghost sm" disabled={busy} onClick={async () => { if (await run(() => api('/api/me/signature', { method: 'PUT', body: { mode: 'cursiva' } }), 'Voltou para a assinatura cursiva')) reload(); }}>Voltar para a cursiva</button>}
          </div>
        </div>
      </div>
      <div className="tiny muted" style={{ marginTop: 8 }}>Atual: {data?.signature?.mode === 'desenho' ? 'desenho salvo' : 'cursiva com o nome cadastrado'}. Assinaturas eletrônicas simuladas, só para o jogo.</div>
    </Card>
  );
}

function Verify() {
  const [k, setK] = useState('');
  const [r, setR] = useState<any>(null);
  const { run, busy } = useAction();
  return (
    <Card title={<h2><PiSealCheck /> Verificar documento</h2>}>
      <p className="small muted" style={{ marginTop: 0 }}>Digite o código de verificação impresso no rodapé do documento (ou a chave virtual da nota).</p>
      <div className="row"><input className="input mono" value={k} onChange={(e) => setK(e.target.value)} placeholder="ONB-NFE-… ou chave virtual" aria-label="Código de verificação" />
        <button className="btn" disabled={busy || k.trim().length < 6} onClick={async () => setR(await run(() => api(`/api/documents/verify/${encodeURIComponent(k.replace(/\s+/g, ''))}`)))}><PiMagnifyingGlass /> Verificar</button></div>
      {r && (r.encontrado ? (
        <Alert kind="ok"><b>{r.title}</b> nº {r.number ?? '—'} — emitido por {r.issuer ?? '—'} em {fmt.dateTime(r.issued_sim)} · situação {r.status}.
          <div className="small">Assinaturas: {r.assinaturas.map((a: any) => `${a.nome} (${a.tipo})`).join(', ') || 'nenhuma'} · {r.aviso}</div></Alert>
      ) : <Alert kind="error">{r.aviso}</Alert>)}
    </Card>
  );
}

const GROUPS = ['Fiscais', 'Transporte', 'Pátio', 'Motorista', 'Veículo', 'Empresa', 'Propriedade', 'Agronômico'];

export function DocumentsPage() {
  const { org, me } = useApp();
  const [tab, setTab] = useState('meus');
  const [q, setQ] = useState('');
  const path = tab === 'meus' ? '/api/documents' : tab === 'empresa' && org ? `/api/documents?org_id=${org.id}` : null;
  const { data, reload } = useApi<any[]>(path, [path], ['documents', 'yard']);
  const list = useMemo(() => (data ?? []).filter((d) => !q || `${d.title} ${d.number ?? ''} ${d.load_code ?? ''} ${DOC_KINDS[d.kind as DocKind]?.name ?? ''}`.toLowerCase().includes(q.toLowerCase())), [data, q]);
  const pend = (data ?? []).filter((d) => d.needs_my_signature);
  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="page-head"><div><h1><PiFileText /> Documentos</h1><p>Notas, conhecimentos, manifestos, tickets, laudos e documentos de cadastro — todos <b>virtuais, sem valor fiscal</b>.</p></div></div>
      <Tabs tabs={[['meus', 'Meus documentos'], ...(org ? [['empresa', org.name.replace(/\s*\(.*\)$/, '')] as [string, string]] : []), ['verificar', 'Verificar'], ['assinatura', 'Minha assinatura']]} value={tab} onChange={setTab} />
      {tab === 'verificar' ? <Verify /> : tab === 'assinatura' ? <SignaturePad onSaved={reload} /> : !data ? <Loading /> : (
        <>
          {pend.length > 0 && <Alert kind="warn"><PiSignature /> {pend.length} documento(s) aguardando a sua assinatura.</Alert>}
          <input className="input" placeholder="Buscar por tipo, número ou carga…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar documentos" />
          {!list.length ? <Empty text={tab === 'meus' ? 'Nenhum documento ainda. A nota fiscal sai quando você termina de carregar.' : 'Nenhum documento desta empresa.'} icon={<PiFileText />} /> :
            GROUPS.map((g) => {
              const items = list.filter((d) => DOC_KINDS[d.kind as DocKind]?.group === g);
              if (!items.length) return null;
              return (
                <Card key={g} title={g}>
                  {items.map((d) => (
                    <a key={d.id} className="list-item doc-row" href={`#/documentos/${d.id}`}>
                      <PiFileText style={{ fontSize: 22, color: 'var(--verde)' }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <b>{DOC_KINDS[d.kind as DocKind]?.name ?? d.title}</b>{d.number && <span className="mono small"> · {d.number}</span>}
                        <div className="small muted">{d.issuer ?? ''}{d.load_code ? ` · carga ${d.load_code}` : ''} · {fmt.dateTime(d.issued_sim)}</div>
                      </div>
                      {d.needs_my_signature ? <Badge tone="gold">assinar</Badge> : d.signatures_total > 0 && d.signatures_done === d.signatures_total ? <PiCheckCircle style={{ color: 'var(--verde)', fontSize: 20 }} aria-label="assinado" /> : null}
                    </a>
                  ))}
                </Card>
              );
            })}
          <div className="tiny muted">Logado como {me?.name}. Os documentos de cadastro (CNH, CRLV, RNTRC, CAR…) são gerados automaticamente para o jogo.</div>
        </>
      )}
    </div>
  );
}
