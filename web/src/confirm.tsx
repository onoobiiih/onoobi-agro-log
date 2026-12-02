// Janelas de confirmação e aviso do próprio app (no lugar do confirm()/alert() do navegador).
import { useEffect, useRef, useState } from 'react';
import { PiCheckCircle, PiInfo, PiWarningCircle } from 'react-icons/pi';
import { holdAds } from './lib';

interface Req { id: number; title: string; message: string; ok: string; cancel: string | null; tone: 'danger' | 'normal' | 'info'; resolve: (v: boolean) => void }
let push: ((r: Req) => void) | null = null;
let seq = 0;
const DANGER = /^(excluir|cancelar|vender|bloquear|revogar|encerrar|remover|apagar|descartar|reprovar)/i;

/** Pergunta antes de uma ação. Devolve true se a pessoa confirmar. */
export function askConfirm(message: string, o: { title?: string; ok?: string; cancel?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    const danger = o.danger ?? DANGER.test(message.trim());
    if (!push) { resolve(window.confirm(message)); return; }
    push({ id: ++seq, message, title: o.title ?? (danger ? 'Tem certeza?' : 'Confirmar'), ok: o.ok ?? (danger ? 'Sim, confirmar' : 'Confirmar'), cancel: o.cancel ?? 'Voltar',
           tone: danger ? 'danger' : 'normal', resolve });
  });
}
/** Aviso simples (só "Entendi"). */
export function notice(message: string, title = 'Aviso'): Promise<boolean> {
  return new Promise((resolve) => {
    if (!push) { window.alert(message); resolve(true); return; }
    push({ id: ++seq, message, title, ok: 'Entendi', cancel: null, tone: 'info', resolve });
  });
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<Req[]>([]);
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { push = (r) => setQueue((q) => [...q, r]); return () => { push = null; }; }, []);
  const cur = queue[0];
  useEffect(() => {
    if (!cur) return;
    holdAds('confirmar', true);
    okRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false); };
    addEventListener('keydown', key);
    return () => { removeEventListener('keydown', key); holdAds('confirmar', false); };
  }, [cur?.id]);
  if (!cur) return null;
  function close(v: boolean) { cur.resolve(cur.cancel === null ? true : v); setQueue((q) => q.slice(1)); }
  const Icon = cur.tone === 'danger' ? PiWarningCircle : cur.tone === 'info' ? PiInfo : PiCheckCircle;
  return (
    <div className="confirm-back" onMouseDown={(e) => e.target === e.currentTarget && close(false)} role="alertdialog" aria-modal="true" aria-labelledby={`cf-t-${cur.id}`} aria-describedby={`cf-m-${cur.id}`}>
      <div className={`confirm-box ${cur.tone}`} key={cur.id}>
        <div className="confirm-ico"><Icon /></div>
        <h2 id={`cf-t-${cur.id}`}>{cur.title}</h2>
        <p id={`cf-m-${cur.id}`}>{cur.message}</p>
        <div className="confirm-actions">
          {cur.cancel !== null && <button className="btn ghost" onClick={() => close(false)}>{cur.cancel}</button>}
          <button ref={okRef} className={`btn ${cur.tone === 'danger' ? 'danger' : ''}`} onClick={() => close(true)}>{cur.ok}</button>
        </div>
      </div>
    </div>
  );
}
