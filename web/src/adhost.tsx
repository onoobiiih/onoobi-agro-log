// Fila de publicidade no aparelho: busca as campanhas do usuário, mostra uma de cada vez nos momentos seguros
// (nada por cima de confirmações, janelas, carregamento/descarga ou direção detectada pela telemetria) e registra
// exibição, clique, conclusão e fechamento. Comunicados urgentes passam na frente. O modo de teste do administrador
// mostra a campanha na hora, só para ele.
import { useEffect, useRef, useState } from 'react';
import { deviceOf } from '../../shared/campaign';
import { AdView, type Track } from './adview';
import { adsHeld, api, DEMO, holdAds, useApp, useRoute } from './lib';

const SESSION_KEY = 'onoobi.ads.sessao';
const LAST_KEY = 'onoobi.ads.ultimo';
const seenThisSession = (): Set<string> => { try { return new Set(JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? '[]')); } catch { return new Set(); } };
const markSession = (id: string) => { try { const s = seenThisSession(); s.add(id); sessionStorage.setItem(SESSION_KEY, JSON.stringify([...s])); } catch { /* sem armazenamento */ } };
const lastBlocking = () => Number((() => { try { return localStorage.getItem(LAST_KEY); } catch { return null; } })() ?? 0);
const setLastBlocking = () => { try { localStorage.setItem(LAST_KEY, String(Date.now())); } catch { /* ok */ } };
const device = () => deviceOf(innerWidth);
// telas onde nada deve cobrir a tela (GPS em uso e detalhe da carga, onde se confirma carga e descarga)
const CRITICAL = [/^\/gps/, /^\/cargas\//];

export function event(id: string, kind: string, extra: any = {}) {
  return api(`/api/ads/${id}/evento`, { body: { kind, device: device(), ...extra } }).catch(() => {});
}

let homeCache: any[] = [];
const homeSubs = new Set<(x: any[]) => void>();
/** Publicações da página inicial, carrossel e fixadas (usadas no painel). */
export function useHomeAds(): any[] {
  const [list, setList] = useState(homeCache);
  useEffect(() => { homeSubs.add(setList); return () => { homeSubs.delete(setList); }; }, []);
  return list;
}

export function AdHost() {
  const { me, toast } = useApp();
  const { path } = useRoute();
  const [queue, setQueue] = useState<any[]>([]);
  const [cfg, setCfg] = useState({ dirigindo: false, intervalo_s: 90, max_por_hora: 4 });
  const [current, setCurrent] = useState<any>(null);
  const [banners, setBanners] = useState<{ topo: any; rodape: any }>({ topo: null, rodape: null });
  const [tick, setTick] = useState(0);
  const yardBusy = useRef(new Set<string>());
  const loading = useRef(false);

  const load = async () => {
    if (!me || DEMO || loading.current) return;
    loading.current = true;
    try {
      const r = await api<any>('/api/ads/fila');
      setCfg({ dirigindo: r.dirigindo, intervalo_s: r.intervalo_s, max_por_hora: r.max_por_hora });
      const sess = seenThisSession();
      setQueue(r.itens.filter((x: any) => !sess.has(x.id) || (x.requer_confirmacao && !x.confirmado)));
      homeCache = r.itens.filter((x: any) => ['inicio', 'carrossel', 'fixada'].includes(x.formato));
      homeSubs.forEach((f) => f(homeCache));
    } catch { /* sem conexão: tenta na próxima */ } finally { loading.current = false; }
  };
  useEffect(() => {
    if (!me) return;
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => clearInterval(t);
  }, [me?.id]);
  useEffect(() => {
    let timer: any;
    const on = (e: Event) => {
      const msg = (e as CustomEvent).detail;
      if (msg?.type === 'campanhas') { clearTimeout(timer); timer = setTimeout(load, 300 + Math.random() * 2500); }
      if (msg?.type === 'campanha_teste' && msg.campanha) {
        const c = { ...msg.campanha, teste: true };
        if (c.formato === 'banner_topo' || c.formato === 'banner_rodape') setBanners((b) => ({ ...b, [c.formato === 'banner_topo' ? 'topo' : 'rodape']: c }));
        else if (c.formato === 'notificacao') toast(`🧪 ${c.title}`);
        else setCurrent(c);
      }
      // carga/descarga em andamento segura os anúncios até terminar
      if (msg?.type === 'yard' && msg.load_id) {
        const k = `${msg.load_id}:${msg.kind}`;
        if (msg.event === 'inicio') { yardBusy.current.add(k); holdAds(`patio:${k}`, true); }
        if (msg.event === 'concluido' || msg.event === 'cancelado') { yardBusy.current.delete(k); holdAds(`patio:${k}`, false); }
      }
    };
    const onHold = () => setTick((n) => n + 1);
    addEventListener('onoobi:msg', on);
    addEventListener('onoobi:holds', onHold);
    const t = setInterval(onHold, 5000);
    return () => { removeEventListener('onoobi:msg', on); removeEventListener('onoobi:holds', onHold); clearInterval(t); clearTimeout(timer); };
  }, []);

  // escolhe o próximo anúncio quando for um momento seguro
  useEffect(() => {
    if (!queue.length) return;
    const sess = seenThisSession();
    // banners não cobrem a tela: um em cima e um embaixo
    for (const pos of ['topo', 'rodape'] as const) {
      if (banners[pos]) continue;
      const b = queue.find((x) => x.formato === `banner_${pos}` && !sess.has(x.id));
      if (b && !cfg.dirigindo) { setBanners((s) => ({ ...s, [pos]: b })); markSession(b.id); event(b.id, 'exibicao'); }
    }
    // notificações internas: um aviso discreto
    for (const n of queue.filter((x) => x.formato === 'notificacao' && !sess.has(x.id))) {
      markSession(n.id); event(n.id, 'exibicao'); toast(`📣 ${n.title}`);
    }
    // publicações da página inicial contam como exibição quando o painel aparece
    if (path === '/' || path === '') {
      for (const h of queue.filter((x) => ['inicio', 'carrossel', 'fixada'].includes(x.formato) && !sess.has(x.id))) { markSession(h.id); event(h.id, 'exibicao'); }
    }
    if (current) return;
    const blocking = queue.filter((x) => x.bloqueia && !sess.has(x.id) || (x.bloqueia && x.requer_confirmacao && !x.confirmado && !sess.has(`${x.id}:ok`)));
    if (!blocking.length) return;
    const next = blocking[0];
    const urgent = next.tipo === 'comunicado' && (next.nivel_info?.peso ?? 1) >= 5;
    if (cfg.dirigindo || adsHeld() || CRITICAL.some((r) => r.test(path))) return;
    if (!urgent && Date.now() - lastBlocking() < cfg.intervalo_s * 1000) {
      const wait = cfg.intervalo_s * 1000 - (Date.now() - lastBlocking());
      const t = setTimeout(() => setTick((n) => n + 1), Math.min(wait + 200, 60_000));
      return () => clearTimeout(t);
    }
    setCurrent(next);
    markSession(next.id);
    if (next.requer_confirmacao) markSession(`${next.id}:ok`);
    setLastBlocking();
    event(next.id, 'exibicao');
  }, [queue, tick, path, current, banners.topo, banners.rodape, cfg.dirigindo]);

  const trackFor = (ad: any): Track => (kind, extra = {}) => { event(ad.id, ad.teste ? 'teste' : kind, { ...extra, teste: !!ad.teste }); };
  const closed = (ad: any, info: { ms: number; pct: number }) => {
    if (!ad.teste) event(ad.id, 'fechou', info);
    setQueue((q) => q.filter((x) => x.id !== ad.id || (x.requer_confirmacao && !x.confirmado)));
  };

  return (
    <>
      {banners.topo && <div className="adv-slot topo"><AdView key={banners.topo.id} ad={banners.topo} mode="banner" track={trackFor(banners.topo)}
        onClose={(i) => { closed(banners.topo, i); setBanners((b) => ({ ...b, topo: null })); }} /></div>}
      {banners.rodape && <div className="adv-slot rodape"><AdView key={banners.rodape.id} ad={banners.rodape} mode="banner" track={trackFor(banners.rodape)}
        onClose={(i) => { closed(banners.rodape, i); setBanners((b) => ({ ...b, rodape: null })); }} /></div>}
      {current && <AdView key={current.id + (current.teste ? ':t' : '')} ad={current} mode="overlay" track={trackFor(current)}
        onClose={(i) => { closed(current, i); setCurrent(null); }} />}
    </>
  );
}
