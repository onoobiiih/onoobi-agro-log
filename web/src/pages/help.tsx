// "Como usar e ajuda": tutorial, Ajuda IA, guia completo e contato do suporte (WhatsApp e Instagram).
import { useEffect, useRef, useState } from 'react';
import { PiCaretDown, PiCaretRight, PiInstagramLogo, PiPaperPlaneRight, PiPlayCircle, PiQuestion, PiRobot, PiWhatsappLogo } from 'react-icons/pi';
import { HELP, HELP_TOPICS, searchHelp, fold } from '../../../shared/help';
import { api, useApi, useApp } from '../lib';
import { Card } from '../ui';

export interface Contato { whatsapp: string | null; whatsapp_link: string | null; instagram: string | null; instagram_link: string | null; texto: string }

export function ContactButtons({ c, compact }: { c: Contato | null | undefined; compact?: boolean }) {
  if (!c || (!c.whatsapp_link && !c.instagram_link)) return null;
  return (
    <div className={`contact-btns ${compact ? 'compact' : ''}`}>
      {c.whatsapp_link && <a className="btn wa" href={c.whatsapp_link} target="_blank" rel="noopener noreferrer"><PiWhatsappLogo /> WhatsApp{compact ? '' : ` ${c.whatsapp}`}</a>}
      {c.instagram_link && <a className="btn ig" href={c.instagram_link} target="_blank" rel="noopener noreferrer"><PiInstagramLogo /> {compact ? 'Instagram' : `@${c.instagram}`}</a>}
    </div>
  );
}

const SUGGEST = ['Como pego um frete?', 'Como funciona a fila do pátio?', 'Como falo no rádio PX?', 'Como troco meu bipe?', 'Como assino a nota fiscal?', 'O que é ONC?'];

function AskAI({ contato }: { contato: Contato | null }) {
  const { me } = useApp();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ q: string; a: string; source: string; related?: { id: string; q: string }[]; note?: string }[]>([]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [log.length]);
  const ask = async (question: string) => {
    const text = question.trim();
    if (text.length < 2 || busy) return;
    setBusy(true); setQ('');
    try {
      const r = await api<any>('/api/help/ask', { body: { question: text } });
      setLog((l) => [...l, { q: text, a: r.answer, source: r.source, related: r.related, note: r.note }]);
    } catch {
      // sem servidor (demonstração/offline): procura no guia aqui mesmo
      const f = searchHelp(text, { admin: me?.is_admin });
      setLog((l) => [...l, { q: text, a: f[0]?.a ?? 'Não encontrei essa resposta no guia. Fale com o suporte pelo WhatsApp ou Instagram.', source: 'guia', related: f.slice(1).map((e) => ({ id: e.id, q: e.q })) }]);
    } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="ttl-ico"><PiRobot /> Ajuda IA</span>} actions={<span className="tiny muted">pergunte do seu jeito</span>}>
      <div className="ai-log" aria-live="polite">
        {!log.length && <div className="small muted">Exemplos:</div>}
        {!log.length && <div className="beep-grid">{SUGGEST.map((s) => <button key={s} className="beep-chip" onClick={() => ask(s)}>{s}</button>)}</div>}
        {log.map((m, i) => (
          <div key={i} className="ai-turn">
            <div className="ai-q">{m.q}</div>
            <div className="ai-a">{m.a}
              <div className="tiny muted" style={{ marginTop: 4 }}>{m.source === 'ia' ? 'Resposta da IA com base no guia do app (pode errar).' : 'Resposta do guia do app.'}{m.note ? ` ${m.note}` : ''}</div>
              {!!m.related?.length && <div className="beep-grid" style={{ marginTop: 6 }}>{m.related.map((r) => <button key={r.id} className="beep-chip" onClick={() => ask(r.q)}>{r.q}</button>)}</div>}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="row" style={{ marginTop: 10, flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input className="input" style={{ flex: 1, minWidth: 0 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ex.: como eu falo no rádio?" maxLength={400} aria-label="Sua pergunta" />
        <button className="btn" disabled={busy || q.trim().length < 2} aria-label="Perguntar"><PiPaperPlaneRight /></button>
      </form>
      {!!log.length && contato && <div className="small muted" style={{ marginTop: 8 }}>Não resolveu? Fale com o suporte: <ContactButtons c={contato} compact /></div>}
    </Card>
  );
}

function Guide() {
  const { me } = useApp();
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const items = HELP.filter((e) => me?.is_admin || !e.admin).filter((e) => !filter || fold(`${e.q} ${e.a} ${e.k.join(' ')}`).includes(fold(filter)));
  return (
    <Card title={<span className="ttl-ico"><PiQuestion /> Como usar — guia completo</span>}>
      <input className="input" placeholder="Filtrar o guia (ex.: rádio, fila, nota)" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ marginBottom: 10 }} />
      {HELP_TOPICS.map((t) => {
        const list = items.filter((e) => e.topic === t);
        if (!list.length) return null;
        return (
          <div key={t} className="guide-topic">
            <div className="guide-topic-title">{t}</div>
            {list.map((e) => (
              <div key={e.id} className="guide-item">
                <button className="guide-q" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id || !!filter}>
                  {open === e.id || filter ? <PiCaretDown /> : <PiCaretRight />} {e.q}
                </button>
                {(open === e.id || !!filter) && <div className="guide-a">{e.a}</div>}
              </div>
            ))}
          </div>
        );
      })}
      {!items.length && <div className="small muted">Nada encontrado. Tente a Ajuda IA acima.</div>}
    </Card>
  );
}

export function HelpPage() {
  const { data: info } = useApi<any>('/api/public-info');
  const contato: Contato | null = info?.contato ?? null;
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="page-head"><div><h1><PiQuestion /> Como usar e ajuda</h1><p>Tutorial, perguntas e respostas, Ajuda IA e contato do suporte.</p></div></div>
      <div className="grid g2">
        <Card title="Tutorial">
          <p className="small">O passo a passo rápido do app, do jeito do seu cargo.</p>
          <button className="btn" onClick={() => dispatchEvent(new Event('onoobi:tutorial'))}><PiPlayCircle /> Ver o tutorial de novo</button>
        </Card>
        <Card title={contato?.texto ?? 'Fale com o suporte'}>
          <p className="small">Dúvida, problema ou sugestão? Chame no WhatsApp ou no Instagram.</p>
          {contato ? <ContactButtons c={contato} /> : <div className="small muted">Contato não configurado.</div>}
        </Card>
      </div>
      <AskAI contato={contato} />
      <Guide />
    </div>
  );
}
