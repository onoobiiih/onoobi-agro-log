// Infraestrutura do app: API, sessão, organização ativa, tempo real, rotas e formatação.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

// ---------------------------------------------------------------------------
// Formatação (pt-BR)
// ---------------------------------------------------------------------------
const nf = (d = 0) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const fmt = {
  n: (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '—' : nf(d).format(v)),
  onc: (cents: number | null | undefined) => (cents == null ? '—' : `${nf(2).format(cents / 100)} ONC`),
  oncValue: (v: number | null | undefined, d = 2) => (v == null ? '—' : `${nf(d).format(v)} ONC`),
  t: (kg: number | null | undefined, d = 1) => (kg == null ? '—' : `${nf(d).format(kg / 1000)} t`),
  pct: (v: number | null | undefined, d = 1) => (v == null ? '—' : `${nf(d).format(v)}%`),
  qty: (v: number | null | undefined, unit: string) => (v == null ? '—' : unit === 'kg' ? (Math.abs(v) >= 1000 ? `${nf(1).format(v / 1000)} t` : `${nf(0).format(v)} kg`) : `${nf(unit === 'L' ? 0 : 0).format(v)} ${unit}`),
  date: (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—'),
  dateTime: (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'),
  rel: (d: string | Date | null | undefined, ref: Date = new Date()) => {
    if (!d) return '—';
    const ms = new Date(d).getTime() - ref.getTime();
    const abs = Math.abs(ms);
    const unit = abs < 3_600_000 ? [Math.round(ms / 60_000), 'min'] : abs < 172_800_000 ? [Math.round(ms / 3_600_000), 'h'] : [Math.round(ms / 86_400_000), 'dias'];
    return ms >= 0 ? `em ${unit[0]} ${unit[1]}` : `há ${-unit[0]} ${unit[1]}`;
  },
};

export const LABELS: Record<string, string> = {
  aguardando_motorista: 'Aguardando motorista', frete_reservado: 'Frete reservado', aguardando_carregamento: 'Aguardando carregamento',
  em_carregamento: 'Em carregamento', em_transito: 'Em trânsito', em_descanso: 'Em descanso', em_fiscalizacao: 'Em fiscalização',
  aguardando_descarregamento: 'Aguardando descarregamento', em_descarregamento: 'Em descarregamento', entregue: 'Entregue', cancelado: 'Cancelado',
  aberto: 'Aberto', em_andamento: 'Em andamento', concluido: 'Concluído', expirado: 'Expirado',
  vegetacao: 'Vegetação', preparado: 'Recém-preparado', arado: 'Arado', gradeado: 'Gradeado', corrigido: 'Corrigido (calcário)', semeado: 'Semeado',
  germinando: 'Germinando', desenvolvimento: 'Em desenvolvimento', maduro: 'Maduro', em_colheita: 'Em colheita', palhada: 'Palhada',
  disponivel: 'Disponível', trabalhando: 'Trabalhando', em_manutencao: 'Em manutenção', aguardando_abastecimento: 'Aguardando abastecimento',
  aguardando_operador: 'Aguardando operador', em_deslocamento: 'Em deslocamento', danificada: 'Danificada', em_viagem: 'Em viagem', manutencao: 'Manutenção',
  cooperativa: 'Cooperativa', fazenda: 'Fazenda', transportadora: 'Transportadora', motorista_autonomo: 'Motorista autônomo', industria: 'Indústria',
  fornecedor: 'Fornecedor', posto_combustivel: 'Posto de combustível', concessionaria: 'Concessionária', banco: 'Banco', comprador: 'Comprador',
  terminal: 'Terminal', administracao: 'Administração',
  verificada: 'Verificada', com_alertas: 'Com alertas', declarada: 'Declarada', rejeitada: 'Retida p/ análise', pendente: 'Pendente',
  em_producao: 'Em produção', parada_falta_materia_prima: 'Parada: falta matéria-prima', parada_capacidade: 'Parada: estoque cheio', concluida: 'Concluída', cancelada: 'Cancelada',
  pausada_clima: 'Pausada (clima)', aguardando_insumo: 'Aguardando insumo/espaço',
  silo: 'Silo', armazem: 'Armazém', deposito_insumos: 'Depósito de insumos', tanque_diesel: 'Tanque de diesel', patio: 'Pátio', fabrica: 'Fábrica',
  terminal_ferroviario: 'Terminal ferroviário', porto: 'Porto', normal: 'Normal', alta: 'Alta', urgente: 'Urgente',
  graneleira: 'Graneleira', basculante: 'Basculante', tanque: 'Tanque', bau: 'Baú', sider: 'Sider', prancha: 'Prancha',
  integracao_real: 'Integração real', importacao_oficial: 'Importação oficial', admin: 'Cadastrada pelo admin', simulado: 'Simulado',
  telemetria: 'Telemetria', estimado: 'Estimado', declarado: 'Declarado', sistema: 'Sistema', motorista: 'Motorista',
  carregado: 'Carregado', simulada: 'Viagem simulada (GPS do app)', patio: 'Pátio', gps_app: 'GPS do app', na_fila: 'Na fila', em_servico: 'Na doca',
};
export const label = (k: string | null | undefined) => (k ? LABELS[k] ?? k.replace(/_/g, ' ') : '—');

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
export class ApiError extends Error { constructor(public status: number, public code: string, msg: string, public details?: any) { super(msg); } }
// Armazenamento local tolerante a falhas (navegadores restritos podem bloquear o localStorage)
const memStore = new Map<string, string>();
export const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return memStore.get(k) ?? null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { memStore.set(k, v); } },
  del(k: string) { try { localStorage.removeItem(k); } catch { memStore.delete(k); } },
};
/** Modo demonstração: API local com dados capturados (ver src/demo-setup.ts). */
export const DEMO: any = typeof window !== 'undefined' ? (window as any).__ONOOBI_DEMO__ ?? null : null;

let authToken: string | null = store.get('onoobi.token');
export const API_BASE = (store.get('onoobi.api') ?? '').replace(/\/$/, '');

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  if (DEMO) {
    try { return await DEMO.api(path, opts, authToken); } catch (e: any) { throw new ApiError(e.status ?? 400, e.code ?? 'DEMO', e.message); }
  }
  const res = await fetch(API_BASE + path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers: { 'content-type': 'application/json', ...(authToken ? { authorization: `Bearer ${authToken}` } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && authToken && !path.startsWith('/api/auth/')) { setToken(null); go('/login'); }
    throw new ApiError(res.status, json?.erro?.codigo ?? 'ERRO', json?.erro?.mensagem ?? `Erro ${res.status}`, json?.erro?.detalhes);
  }
  return json as T;
}
export function setToken(t: string | null) {
  authToken = t;
  if (t) store.set('onoobi.token', t); else store.del('onoobi.token');
}
export const getToken = () => authToken;
export const newKey = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Busca dados e recarrega quando chegam eventos em tempo real relevantes. */
export function useApi<T = any>(path: string | null, deps: unknown[] = [], refreshOn: string[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { lastEvent } = useApp();
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try { setData(await api<T>(path)); setError(null); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [path, ...deps]);
  useEffect(() => { load(); }, [load]);
  // Recarrega a cada mensagem em tempo real relevante (evento de janela: nenhuma se perde quando chegam juntas)
  useEffect(() => {
    if (!refreshOn.length) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => { if (refreshOn.includes((e as CustomEvent).detail?.type)) { clearTimeout(t); t = setTimeout(load, 300); } };
    addEventListener('onoobi:msg', on);
    return () => { removeEventListener('onoobi:msg', on); clearTimeout(t); };
  }, [load, refreshOn.join(',')]);
  void lastEvent;
  return { data, error, loading, reload: load, setData };
}

// ---------------------------------------------------------------------------
// Rotas (hash)
// ---------------------------------------------------------------------------
// No modo demonstração a rota fica em memória (a página roda num quadro que não repassa #/caminho).
let memRoute = '#/';
export function useRoute() {
  const read = () => (DEMO ? memRoute : location.hash || '#/');
  const [hash, setHash] = useState(read());
  useEffect(() => {
    const on = () => setHash(read());
    addEventListener(DEMO ? 'onoobi:route' : 'hashchange', on);
    return () => removeEventListener(DEMO ? 'onoobi:route' : 'hashchange', on);
  }, []);
  const path = hash.replace(/^#/, '').split('?')[0] || '/';
  const query = new URLSearchParams(hash.split('?')[1] ?? '');
  return { path, parts: path.split('/').filter(Boolean), query };
}
export const go = (to: string) => {
  if (DEMO) { memRoute = `#${to}`; dispatchEvent(new Event('onoobi:route')); scrollTo?.(0, 0); return; }
  location.hash = `#${to}`;
};
if (DEMO && typeof document !== 'undefined') {
  // Links internos (#/...) navegam pela rota em memória
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement)?.closest?.('a');
    const href = a?.getAttribute('href');
    if (href && href.startsWith('#')) { e.preventDefault(); if (href.length > 1) go(href.slice(1)); }
  });
}

// WebSocket atual (para comandos como sintonizar o rádio PX)
let wsCurrent: WebSocket | null = null;
export function wsSend(msg: unknown) {
  if (DEMO) { DEMO.wsSend?.(msg); return; }
  if (wsCurrent?.readyState === 1) wsCurrent.send(JSON.stringify(msg));
}

// ---------------------------------------------------------------------------
// Contexto global
// ---------------------------------------------------------------------------
export interface Org { id: string; name: string; type: string; role: string; city?: string; uf?: string; is_npc?: boolean; is_demo?: boolean; parent_id?: string }
export interface Cargo { code: string; name: string; nivel: number; painel: 'motorista' | 'patio' | 'despacho' | 'moderacao' | 'gerencia' | 'administracao'; cor: string; insignia: string; descricao?: string | null }
export interface Me { id: string; name: string; email: string; is_admin: boolean; is_demo: boolean; balance_cents: number; wallet_id: string; organizations: Org[]; vehicles: any[];
  cargo?: Cargo; caps?: string[]; tutorial_done?: boolean; radio_beep?: any; cargo_news?: (Cargo & { id: number; promovido: boolean }) | null }
// ---------------------------------------------------------------------------------------------------------------------
// Momentos seguros para publicidade: janelas, confirmações e operações em andamento seguram os anúncios que cobrem a tela.
const adHolds = new Set<string>();
export function holdAds(key: string, on: boolean) {
  if (on) adHolds.add(key); else adHolds.delete(key);
  dispatchEvent(new Event('onoobi:holds'));
}
export const adsHeld = () => adHolds.size > 0;
let holdSeq = 0;
export function useHoldAds(active = true) {
  useEffect(() => {
    if (!active) return;
    const k = `h${++holdSeq}`;
    holdAds(k, true);
    return () => holdAds(k, false);
  }, [active]);
}
export const can = (me: Me | null | undefined, cap: string) => !!me && (me.is_admin || (me.caps ?? []).includes(cap));
interface Toast { id: number; text: string; kind: 'ok' | 'erro' }
interface AppCtx {
  me: Me | null; setMe: (m: Me | null) => void; reloadMe: () => Promise<void>;
  org: Org | null; setOrgId: (id: string) => void;
  clock: { sim_now: string; time_scale: number; paused: boolean } | null;
  lastEvent: any; unread: number; setUnread: (n: number) => void;
  toast: (text: string, kind?: 'ok' | 'erro') => void;
  theme: string; toggleTheme: () => void; online: boolean;
}
const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [orgId, setOrgIdState] = useState<string | null>(store.get('onoobi.org'));
  const [clock, setClock] = useState<AppCtx['clock']>(null);
  const [lastEvent, setLastEvent] = useState<any>(null);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setTheme] = useState(store.get('onoobi.theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [online, setOnline] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => { document.documentElement.dataset.theme = theme; store.set('onoobi.theme', theme); }, [theme]);
  const toast = useCallback((text: string, kind: 'ok' | 'erro' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'erro' ? 7000 : 4500);
  }, []);
  const reloadMe = useCallback(async () => {
    if (!getToken()) { setMe(null); return; }
    try { setMe(await api<Me>('/api/me')); } catch { setMe(null); }
  }, []);
  useEffect(() => { reloadMe(); }, [reloadMe]);

  const org = useMemo(() => {
    if (!me) return null;
    return me.organizations.find((o) => o.id === orgId) ?? me.organizations.find((o) => !o.is_npc && o.type !== 'administracao') ?? me.organizations[0] ?? null;
  }, [me, orgId]);
  const setOrgId = (id: string) => { store.set('onoobi.org', id); setOrgIdState(id); };

  // Relógio da simulação + contador de notificações
  useEffect(() => {
    if (!me) return;
    let stop = false;
    const poll = async () => {
      try {
        setClock(await api('/api/clock'));
        const n = await api<any[]>('/api/notifications?nao_lidas=1');
        if (!stop) setUnread(n.length);
      } catch { /* offline */ }
    };
    poll();
    const t = setInterval(poll, 30_000);
    return () => { stop = true; clearInterval(t); };
  }, [me?.id]);

  // Mensagens em tempo real (WebSocket ou simulação local no modo demonstração)
  const handleMsg = (msg: any) => {
    setLastEvent({ ...msg, _at: Date.now() });
    dispatchEvent(new CustomEvent('onoobi:msg', { detail: msg }));
    if (msg.type === 'notification') {
      setUnread((u) => u + 1);
      // a mudança de cargo já aparece em tela cheia (com voz); não repete em aviso pequeno
      if (!['cargo', 'fazenda_criada', 'silo_construido'].includes(msg.notification.kind)) toast(msg.notification.title, msg.notification.severity === 'critico' ? 'erro' : 'ok');
      showSystemNotification(msg.notification.title, msg.notification.body);
    }
    if (msg.type === 'tick' && msg.sim_now) setClock((c) => (c ? { ...c, sim_now: msg.sim_now } : c));
    // Cargo mudou: recarrega o perfil e reconecta (para receber os canais do novo cargo)
    if (msg.type === 'cargo' || msg.type === 'cargo_atualizado') { reloadMe(); setTimeout(() => wsRef.current?.close(), 300); }
    if (msg.type === 'clock') setClock(msg.clock);
  };
  useEffect(() => {
    const on = (e: Event) => toast((e as CustomEvent).detail.text, (e as CustomEvent).detail.kind ?? 'ok');
    addEventListener('onoobi:toast', on);
    return () => removeEventListener('onoobi:toast', on);
  }, [toast]);
  useEffect(() => {
    if (!me || !DEMO) return;
    setOnline(true);
    return DEMO.startRealtime(me, handleMsg);
  }, [me?.id]);

  // WebSocket com reconexão
  useEffect(() => {
    if (!me || DEMO) return;
    let closed = false;
    let retry = 1000;
    const connect = () => {
      const base = API_BASE || location.origin;
      const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?token=${encodeURIComponent(getToken() ?? '')}`);
      wsRef.current = ws;
      wsCurrent = ws;
      ws.onopen = () => { setOnline(true); retry = 1000; dispatchEvent(new Event('onoobi:ws-open')); };
      ws.onclose = () => { setOnline(false); if (!closed) setTimeout(connect, (retry = Math.min(30_000, retry * 2))); };
      ws.onmessage = (ev) => {
        let msg: any;
        try { msg = JSON.parse(ev.data); } catch { return; }
        handleMsg(msg);
      };
    };
    connect();
    const ping = setInterval(() => wsRef.current?.readyState === 1 && wsRef.current.send('ping'), 25_000);
    return () => { closed = true; clearInterval(ping); wsRef.current?.close(); };
  }, [me?.id]);

  const value: AppCtx = { me, setMe, reloadMe, org, setOrgId, clock, lastEvent, unread, setUnread, toast, theme,
    toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), online };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  );
}

/** Notificação do sistema operacional (quando permitido). Push com o app fechado exige Web Push — ver docs. */
function showSystemNotification(title: string, body?: string) {
  if (DEMO || typeof Notification === 'undefined' || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  navigator.serviceWorker?.ready.then((reg) => reg.showNotification(title, { body, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' })).catch(() => {});
}

/** Executa uma ação com aviso de sucesso/erro. */
export function useAction() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, okMsg?: string | ((r: T) => string)): Promise<T | null> => {
    setBusy(true);
    const hk = `acao${++holdSeq}`;
    holdAds(hk, true);
    try {
      const r = await fn();
      if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      return r;
    } catch (e) {
      const err = e as ApiError;
      toast(err.details && Array.isArray(err.details) ? err.details.join(' • ') : err.message, 'erro');
      return null;
    } finally { setBusy(false); holdAds(hk, false); }
  }, [toast]);
  return { run, busy };
}
