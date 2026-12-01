// Pátio animado: fila, balança, bica/moega, caminhão carregando ou descarregando, vozes e documentos.
import { useEffect, useMemo, useState } from 'react';
import { PiFileText, PiMapTrifold, PiSignature, PiTimer } from 'react-icons/pi';
import { api, go, useAction, useApi } from './lib';
import { SignatureMark, signName } from './pages/documents';
import { Alert, Badge, Bar } from './ui';
import { speak } from './voice';

const first = (name: string) => signName(name).split(' ')[0];
const mmss = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;
const ord = (n: number) => `${n}º`;

export const YARD_LINES = {
  filaCarga: 'Seu caminhão está na fila para carregar.',
  vezCarga: 'Você vai carregar agora.',
  carregado: 'Você já está carregado, sua nota fiscal já está na mão. Boa viagem!',
  filaDescarga: 'Seu caminhão está na fila para descarregar.',
  vezDescarga: 'Você vai descarregar agora.',
  descarregado: 'Descarga concluída. Canhoto assinado e frete pago. Bom trabalho!',
};

type Variant = 'granel' | 'liquido' | 'volumes';
const variantOf = (load: any): Variant => (load.unit === 'L' || load.trailer_type === 'tanque' ? 'liquido' : ['bau', 'sider', 'prancha'].includes(load.trailer_type) ? 'volumes' : 'granel');

function Truck({ x, label, me, fill = 0, variant, tip = 0, color }: { x: number; label: string; me?: boolean; fill?: number; variant: Variant; tip?: number; color?: string }) {
  const body = me ? 'var(--verde)' : color ?? '#7b8a8f';
  return (
    <g className="yard-truck" style={{ transform: `translateX(${x}px)` }}>
      <g transform={`rotate(${-tip} 2 150)`}>
        {variant === 'liquido' ? (
          <g><rect x="0" y="118" width="62" height="30" rx="14" fill="#c9d2d6" stroke="#5f6d72" />
            <rect x="4" y={122 + (1 - fill) * 22} width={54} height={fill * 22} rx="8" fill="#e0a82e" opacity=".75" /></g>
        ) : variant === 'volumes' ? (
          <g><rect x="0" y="112" width="62" height="36" rx="2" fill="#e8e2d4" stroke="#6b5f4b" />
            {Array.from({ length: Math.round(fill * 6) }, (_, i) => <rect key={i} x={4 + (i % 3) * 19} y={i < 3 ? 132 : 116} width="16" height="13" fill="#b9874b" stroke="#6b4a24" />)}</g>
        ) : (
          <g><path d="M0 120 L62 120 L60 148 L2 148 Z" fill="#d7d2c6" stroke="#6b5f4b" />
            <clipPath id={`c${label}`}><path d="M1 121 L61 121 L59 147 L3 147 Z" /></clipPath>
            <rect clipPath={`url(#c${label})`} x="0" y={148 - fill * 27} width="62" height={fill * 27} fill="#e0a82e" />
            {fill > 0.02 && <path clipPath={`url(#c${label})`} d={`M4 ${148 - fill * 27} Q31 ${140 - fill * 30} 58 ${148 - fill * 27}`} fill="#e9bd52" />}
            {[12, 24, 36, 48].map((r) => <line key={r} x1={r} y1="121" x2={r} y2="147" stroke="#9c927f" strokeWidth=".6" />)}</g>
        )}
      </g>
      <rect x="64" y="122" width="20" height="26" rx="3" fill={body} />
      <rect x="74" y="126" width="8" height="9" rx="1.5" fill="#cfe8f3" />
      {[10, 26, 48, 74].map((w) => <circle key={w} cx={w} cy="151" r="5" fill="#2b2b2b" stroke="#777" strokeWidth="1.4" />)}
      <g transform="translate(42 104)">
        <rect x={-(label.length * 3.2 + 6)} y="-9" width={label.length * 6.4 + 12} height="13" rx="6.5" fill={me ? 'var(--verde)' : 'rgba(0,0,0,.55)'} />
        <text x="0" y="0.5" textAnchor="middle" fontSize="8" fill="#fff" fontWeight="700">{label}</text>
      </g>
    </g>
  );
}

function Scene({ kind, variant, slots, fill, active, exiting }: { kind: 'carga' | 'descarga'; variant: Variant; slots: { label: string; me: boolean; fill: number }[];
  fill: number; active: { label: string; me: boolean } | null; exiting: boolean }) {
  const dockX = 168;
  const tip = kind === 'descarga' && active && variant === 'granel' ? 16 : 0;
  return (
    <svg viewBox="0 0 400 200" className="yard-scene" role="img" aria-label={`Pátio: ${kind === 'carga' ? 'carregamento' : 'descarga'}`}>
      <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#bfe3f5" /><stop offset="1" stopColor="#eef6f0" /></linearGradient></defs>
      <rect width="400" height="200" fill="url(#sky)" />
      <rect y="156" width="400" height="44" fill="#9a8a6a" />
      <rect y="160" width="400" height="18" fill="#5d5d5d" />
      <line x1="0" y1="169" x2="400" y2="169" stroke="#eee" strokeDasharray="10 8" strokeWidth="1.2" />
      {/* balança */}
      <rect x="22" y="155" width="70" height="4" fill="#bbb" stroke="#777" /><rect x="6" y="128" width="16" height="27" fill="#efe9dc" stroke="#8a7c62" />
      <text x="14" y="124" fontSize="6.5" textAnchor="middle" fill="#4a3f2c">balança</text>
      {/* instalação */}
      {variant === 'liquido' ? (
        <g><rect x="270" y="70" width="80" height="80" rx="6" fill="#d9dee0" stroke="#6b777b" /><text x="310" y="114" fontSize="9" textAnchor="middle" fill="#445">TANQUES</text>
          <path d={`M270 96 H${dockX + 30} V112`} stroke="#5d6b70" strokeWidth="4" fill="none" />
          {active && <path d={`M${dockX + 30} 112 V120`} className="yard-flow liquid" />}</g>
      ) : variant === 'volumes' ? (
        <g><rect x="250" y="60" width="120" height="90" fill="#e7e0d0" stroke="#7a6b50" /><rect x="262" y="96" width="44" height="54" fill="#5c5446" />
          <text x="310" y="78" fontSize="9" textAnchor="middle" fill="#4a3f2c">ARMAZÉM</text>
          {active && <g className="yard-forklift"><rect x="0" y="134" width="16" height="12" fill="#e0a82e" /><rect x="16" y="140" width="10" height="3" fill="#333" /><rect x="17" y="130" width="12" height="10" fill="#b9874b" /></g>}</g>
      ) : kind === 'carga' ? (
        <g>
          <rect x="262" y="22" width="56" height="128" rx="5" fill="#cdd5d8" stroke="#6b777b" /><path d="M262 26 Q290 4 318 26" fill="#b7c0c4" stroke="#6b777b" />
          <rect x="322" y="52" width="40" height="98" rx="5" fill="#d6dde0" stroke="#6b777b" /><path d="M322 55 Q342 40 362 55" fill="#bcc5c9" stroke="#6b777b" />
          <text x="290" y="96" fontSize="8" textAnchor="middle" fill="#445">SILO</text>
          <path d={`M266 70 L${dockX + 40} 92 L${dockX + 40} 104`} stroke="#6b777b" strokeWidth="5" fill="none" />
          <text x={dockX + 52} y="98" fontSize="6.5" fill="#445">bica</text>
          {active && <path d={`M${dockX + 40} 104 L${dockX + 40} 122`} className="yard-flow grain" />}
        </g>
      ) : (
        <g>
          <rect x="268" y="40" width="70" height="110" rx="5" fill="#cdd5d8" stroke="#6b777b" /><path d="M268 44 Q303 18 338 44" fill="#b7c0c4" stroke="#6b777b" />
          <text x="303" y="98" fontSize="8" textAnchor="middle" fill="#445">ARMAZÉM</text>
          <rect x={dockX - 22} y="159" width="40" height="5" fill="#2e2e2e" /><text x={dockX - 2} y="186" fontSize="6.5" textAnchor="middle" fill="#fff">moega</text>
          {active && variant === 'granel' && <path d={`M${dockX - 2} 150 L${dockX - 2} 160`} className="yard-flow grain" />}
        </g>
      )}
      {/* fila (até 3 à esquerda da doca) */}
      {slots.map((s, i) => <Truck key={`q${i}`} x={dockX - 96 - i * 92} label={s.label} me={s.me} fill={s.fill} variant={variant} />)}
      {active && <g className={exiting ? 'yard-exit' : 'yard-in'}><Truck x={dockX - 4} label={active.label} me={active.me} fill={fill} variant={variant} tip={tip} /></g>}
    </svg>
  );
}

/** Calcula a previsão de chamada simulando as docas livres. */
function etaFor(queue: any[], docks: number, now: number, myIdx: number): number {
  const free = Array.from({ length: Math.max(1, docks) }, () => 0);
  let k = 0;
  for (const q of queue) {
    if (q.status === 'em_servico') { const rem = Math.max(0, (new Date(q.ends_at).getTime() - now) / 1000); free[k % free.length] = Math.max(free[k % free.length], rem); k++; }
  }
  const waiting = queue.filter((q) => q.status === 'na_fila');
  for (let i = 0; i < waiting.length; i++) {
    const j = free.indexOf(Math.min(...free));
    if (waiting[i] === queue[myIdx]) return free[j];
    free[j] += Number(waiting[i].service_s);
  }
  return 0;
}

export function YardPanel({ loadId, onChanged }: { loadId: string; onChanged: () => void }) {
  const { data: y, reload } = useApi<any>(`/api/loads/${loadId}/yard`, [loadId], ['yard', 'documents', 'load_updated', 'trip']);
  const { run, busy } = useAction();
  const [tick, setTick] = useState(0);
  const [offset, setOffset] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 250); return () => clearInterval(t); }, []);
  useEffect(() => { if (y?.now) setOffset(y.now - Date.now()); }, [y?.now]);
  useEffect(() => { const t = setInterval(reload, 6000); return () => clearInterval(t); }, [reload]);
  const now = Date.now() + offset;
  void tick;

  const kind: 'carga' | 'descarga' = y?.kind ?? 'carga';
  const my = y?.my;
  const loaded = y?.load?.status === 'carregado';
  const delivered = y?.load?.status === 'entregue';
  // vozes ao abrir a tela (as mesmas chaves dos avisos em tempo real, para não repetir)
  useEffect(() => {
    if (!y) return;
    const id = y.load.id;
    if (my?.status === 'na_fila') speak(kind === 'carga' ? YARD_LINES.filaCarga : YARD_LINES.filaDescarga, { key: `${id}:${kind}:fila` });
    if (my?.status === 'em_servico') speak(kind === 'carga' ? YARD_LINES.vezCarga : YARD_LINES.vezDescarga, { key: `${id}:${kind}:inicio`, kind: 'ok' });
    if (kind === 'carga' && loaded) speak(YARD_LINES.carregado, { key: `${id}:carga:concluido`, kind: 'ok' });
  }, [y?.load?.status, my?.status, kind]);

  const variant = useMemo(() => (y ? variantOf(y.load) : 'granel'), [y?.load?.unit, y?.load?.trailer_type]);
  if (!y) return <div className="yard-box muted small">Carregando o pátio…</div>;
  if (y.patio_ativo === false) return null;

  const queue: any[] = y.queue ?? [];
  const docks = kind === 'carga' ? y.facility?.docks_out ?? 1 : y.facility?.docks_in ?? 1;
  const inService = queue.find((q) => q.status === 'em_servico');
  const waiting = queue.filter((q) => q.status === 'na_fila');
  const myIdx = queue.findIndex((q) => q.is_me && q.status !== 'concluido');
  const myQ = myIdx >= 0 ? queue[myIdx] : null;
  const myPos = myQ?.status === 'na_fila' ? waiting.indexOf(myQ) + 1 : 0;
  const eta = myQ?.status === 'na_fila' ? etaFor(queue, docks, now, myIdx) : 0;
  const prog = (q: any) => (q?.started_at ? Math.min(1, Math.max(0, (now - new Date(q.started_at).getTime()) / (Number(q.service_s) * 1000))) : 0);
  const serviceFill = inService ? (kind === 'carga' ? prog(inService) : 1 - prog(inService)) : 0;
  const myDone = kind === 'carga' ? loaded : delivered;
  const active = myDone && !inService ? { label: first(y.load.driver), me: true } : inService ? { label: inService.is_me ? 'você' : first(inService.driver), me: !!inService.is_me } : null;
  const slots = waiting.slice(0, 3).map((q) => ({ label: q.is_me ? 'você' : first(q.driver), me: !!q.is_me, fill: kind === 'carga' ? 0 : 1 }));
  const remaining = inService ? (new Date(inService.ends_at).getTime() - now) / 1000 : 0;
  if (inService && remaining < -2 && remaining > -2.3) setTimeout(reload, 0);

  return (
    <div className="yard-box">
      <div className="yard-title">
        <b>{kind === 'carga' ? 'Pátio de carregamento' : 'Pátio de descarga'} — {y.facility?.name}</b>
        <span className="small muted">{docks} {kind === 'carga' ? 'bica(s) de expedição' : 'moega(s)/doca(s)'} · 2 a 3 min por caminhão</span>
      </div>
      <Scene kind={kind} variant={variant} slots={slots} fill={myDone && !inService ? (kind === 'carga' ? 1 : 0) : serviceFill} active={active} exiting={!!(myDone && !inService)} />
      {waiting.length > 3 && <div className="tiny muted">+{waiting.length - 3} caminhão(ões) mais atrás na fila</div>}

      {y.load.status === 'frete_reservado' && (
        <div className="yard-status wait"><div style={{ flex: 1 }}><b>Frete reservado.</b> Ao chegar em {y.load.origin}, entre na fila do pátio: a nota fiscal sai para quem carregar.
          <div style={{ marginTop: 8 }}><button className="btn" disabled={busy} onClick={async () => { if (await run(() => api(`/api/loads/${loadId}/yard/enter`, { body: {} }))) { reload(); onChanged(); } }}>Cheguei na origem — entrar na fila</button></div></div></div>
      )}
      {myQ?.status === 'na_fila' && (
        <div className="yard-status wait"><PiTimer /> <div><b>Você é o {ord(myPos)} da fila {kind === 'carga' ? 'para carregar' : 'para descarregar'}.</b>
          <div className="small">{inService ? `${inService.is_me ? 'Você' : first(inService.driver)} está ${kind === 'carga' ? 'carregando' : 'descarregando'} agora (${mmss(remaining)} restantes). ` : ''}Chamada prevista em <b>{mmss(eta)}</b>.</div>
          {myQ.note && <div className="small">Aguardando: {myQ.note}</div>}</div></div>
      )}
      {myQ?.status === 'em_servico' && remaining <= 0 && (
        <div className="yard-status now"><div style={{ flex: 1 }}><b>{kind === 'carga' ? 'Finalizando: pesagem de saída e emissão da nota fiscal…' : 'Finalizando: canhoto e pagamento do frete…'}</b></div></div>
      )}
      {myQ?.status === 'em_servico' && remaining > 0 && (
        <div className="yard-status now"><div style={{ flex: 1 }}><b>{kind === 'carga' ? `Carregando na bica ${myQ.dock_no ?? 1}` : `Descarregando na moega ${myQ.dock_no ?? 1}`} — {mmss(remaining)}</b>
          <Bar pct={prog(myQ) * 100} color="var(--dourado)" /><div className="small muted">{kind === 'carga' ? 'Pesagem, enchimento e classificação. A nota fiscal está sendo preenchida.' : 'Pesagem, amostragem e descarga.'}</div></div></div>
      )}
      {!myQ && !myDone && inService && <div className="small muted">{first(inService.driver)} está {kind === 'carga' ? 'carregando' : 'descarregando'} ({mmss(remaining)}).</div>}

      {kind === 'carga' && loaded && (
        <div className="stack" style={{ gap: 10, marginTop: 10 }}>
          <Alert kind="ok"><b>Carregado!</b> Sua nota fiscal virtual já está na mão. {y.pending_signatures > 0 ? 'Assine os documentos para liberar a saída.' : 'Documentos assinados — boa viagem!'}</Alert>
          <div className="yard-docs">
            {y.docs.map((d: any) => <a key={d.id} href={`#/documentos/${d.id}`} className="chip"><PiFileText /> {d.title.replace(/\s*\(virtual\)/i, '')}{d.number ? ` ${d.number}` : ''}{d.signed ? ' ✓' : ''}</a>)}
          </div>
          {y.pending_signatures > 0 && (
            <div className="sign-box">
              <div className="small muted">Sua assinatura (fictícia, com o nome cadastrado):</div>
              <SignatureMark sig={{ at: new Date().toISOString(), name: y.load.driver, mode: 'cursiva', hash: '' }} slotName="" />
              <button className="btn" disabled={busy} onClick={async () => { if (await run(() => api(`/api/loads/${loadId}/sign`, { body: {} }), (r: any) => `${r.signed} documento(s) assinado(s)`)) reload(); }}>
                <PiSignature /> Assinar nota e documentos ({y.pending_signatures})</button>
            </div>
          )}
          <button className="btn gold" disabled={busy || (y.require_signature && y.pending_signatures > 0)} onClick={async () => {
            if (await run(() => api(`/api/loads/${loadId}/depart`, { body: {} }))) { onChanged(); go('/gps'); }
          }}><PiMapTrifold /> Iniciar viagem no GPS</button>
        </div>
      )}
      {kind === 'descarga' && !myQ && !delivered && ['em_transito', 'em_descanso'].includes(y.load.status) && <div className="small muted">Em viagem para {y.load.destination}.</div>}
      {queue.length > 0 && (
        <details className="yard-queue"><summary>Fila completa ({queue.filter((q) => q.status !== 'concluido').length})</summary>
          {queue.filter((q) => q.status !== 'concluido').map((q, i) => (
            <div key={q.id} className="list-item"><b style={{ width: 26 }}>{q.status === 'em_servico' ? '▶' : `${i + (inService ? 0 : 1)}º`}</b>
              <div style={{ flex: 1 }}>{q.is_me ? <b>Você</b> : q.driver} <span className="mono small muted">{q.plate}</span></div>
              <Badge k={q.status} />{q.status === 'em_servico' && <span className="small mono">{mmss((new Date(q.ends_at).getTime() - now) / 1000)}</span>}</div>
          ))}</details>
      )}
      <div className="tiny muted" style={{ marginTop: 6 }}>Tempos reais: cada caminhão ocupa a doca de 2 a 3 minutos, conforme a carga. Configurável pela administração.</div>
    </div>
  );
}
