import { useEffect, useState, type ReactNode } from 'react';
import {
  PiBank, PiBarn, PiBell, PiBuildings, PiChartLineUp, PiCloudSun, PiFactory, PiGauge, PiGear, PiList, PiMoon, PiPackage, PiSignOut, PiSteeringWheel, PiStorefront, PiSun, PiTractor, PiTruck, PiWarehouse, PiShoppingCart, PiMapTrifold, PiDotsThreeOutline, PiCompass, PiFileText, PiChatsCircle, PiRadio, PiSpeakerHigh, PiUserCircle, PiQuestion, PiIdentificationBadge, PiBug, PiSparkle, PiBroadcast, PiHandshake, PiMegaphone,
  PiCellTower, PiMapTrifold as PiMap, PiShieldCheck, PiX,
} from 'react-icons/pi';
import { DEMO, go, setToken, useApp, useRoute, type Org } from './lib';
import { Logo } from './ui';
import { LoginPage } from './pages/login';
import { DashboardPage } from './pages/dashboard';
import { FreightDetailPage, FreightsPage, NewFreightPage } from './pages/freights';
import { DriverPage, LoadDetailPage } from './pages/driver';
import { FacilityDetailPage, StockPage, StoragePage } from './pages/storage';
import { TradePage } from './pages/trade';
import { FarmPage } from './pages/farm';
import { MonitoringPage, PropertyPage } from './pages/agronomy';
import { GaragePage, LandPage, StorePage } from './pages/machines';
import { IndustryPage } from './pages/industry';
import { CarrierPage } from './pages/carrier';
import { WalletPage } from './pages/wallet';
import { MarketPage, NotificationsPage, WeatherPage } from './pages/market';
import { AdminPage } from './pages/admin';
import { GpsPage } from './pages/gps';
import { DocumentPage, DocumentsPage } from './pages/documents';
import { CommsPage } from './pages/comms';
import { AccountPage } from './pages/account';
import { HelpPage } from './pages/help';
import { CargoChip, CargoHome } from './pages/staff';
import { CargoCelebration, Tutorial, VideoAd } from './overlays';
import { AdHost, useHomeAds } from './adhost';
import { PubCenterPage } from './pages/pubcenter';
import { BroadcastPage, HomeAds, NovidadesPage, PatrocinadoresPage } from './pages/novidades';
import { radio, useRadio } from './radio';
import { speak } from './voice';
import { YARD_LINES } from './yard';
import { RastreadorPage } from './pages/rastreador';
import { FrotaPage } from './pages/frota';
import { SectorBanner, SetorPage } from './pages/setor';
import { ConfirmHost } from './confirm';

interface NavItem { to: string; label: string; icon: ReactNode; section: string; show: (o: Org | null, isAdmin: boolean, isDriver: boolean, staff: boolean, caps: string[]) => boolean }
const is = (...types: string[]) => (o: Org | null) => !!o && types.includes(o.type);
const NAV: NavItem[] = [
  { to: '/', label: 'Painel geral', icon: <PiGauge />, section: 'Geral', show: (_o, _a, _d, st) => !st },
  { to: '/', label: 'Meu painel', icon: <PiIdentificationBadge />, section: 'Geral', show: (_o, _a, _d, st) => st },
  { to: '/geral', label: 'Painel geral', icon: <PiGauge />, section: 'Geral', show: (_o, _a, _d, st) => st },
  { to: '/fretes', label: 'Central de fretes', icon: <PiTruck />, section: 'Geral', show: () => true },
  { to: '/motorista', label: 'Painel do motorista', icon: <PiSteeringWheel />, section: 'Geral', show: (_o, _a, d) => d },
  { to: '/rastreador', label: 'Rastreador', icon: <PiCellTower />, section: 'Geral', show: (_o, _a, d) => d },
  { to: '/gps', label: 'GPS e copiloto', icon: <PiCompass />, section: 'Geral', show: (_o, _a, d) => d },
  { to: '/documentos', label: 'Documentos', icon: <PiFileText />, section: 'Geral', show: () => true },
  { to: '/comunicacao', label: 'Chat e rádio PX', icon: <PiChatsCircle />, section: 'Geral', show: () => true },
  { to: '/novidades', label: 'Novidades e ofertas', icon: <PiSparkle />, section: 'Geral', show: () => true },
  { to: '/broadcast', label: 'ONOOBI Broadcast', icon: <PiBroadcast />, section: 'Geral', show: () => true },
  { to: '/patrocinadores', label: 'Patrocinadores', icon: <PiHandshake />, section: 'Geral', show: () => true },
  { to: '/fazenda', label: 'Fazenda e talhões', icon: <PiTractor />, section: 'Produção', show: is('fazenda') },
  { to: '/garagem', label: 'Garagem agrícola', icon: <PiBarn />, section: 'Produção', show: is('fazenda', 'cooperativa') },
  { to: '/loja', label: 'Concessionária', icon: <PiStorefront />, section: 'Produção', show: is('fazenda', 'cooperativa') },
  { to: '/fazenda/monitoramento', label: 'Monitoramento agronômico', icon: <PiBug />, section: 'Produção', show: is('fazenda') },
  { to: '/terras', label: 'Terras e imóveis', icon: <PiMapTrifold />, section: 'Produção', show: is('fazenda') },
  { to: '/silos', label: 'Silos e armazéns', icon: <PiWarehouse />, section: 'Armazenagem', show: is('fazenda', 'cooperativa', 'industria') },
  { to: '/estoque', label: 'Estoque', icon: <PiPackage />, section: 'Armazenagem', show: is('fazenda', 'cooperativa', 'industria') },
  { to: '/comercio', label: 'Compras e vendas', icon: <PiShoppingCart />, section: 'Armazenagem', show: is('fazenda', 'cooperativa', 'industria') },
  { to: '/industria', label: 'Indústrias', icon: <PiFactory />, section: 'Armazenagem', show: is('cooperativa', 'industria') },
  { to: '/transportadora', label: 'Transportadora', icon: <PiBuildings />, section: 'Logística', show: is('transportadora') },
  { to: '/frota', label: 'Central de frota', icon: <PiMap />, section: 'Logística',
    show: (o, a, _d, _s, caps) => a || caps.includes('rastreamento') || caps.includes('frota') || (!!o && ['transportadora', 'motorista_autonomo'].includes(o.type) && ['proprietario', 'gestor'].includes(o.role)) },
  { to: '/carteira', label: 'Carteira ONC e banco', icon: <PiBank />, section: 'Finanças', show: () => true },
  { to: '/mercado', label: 'Mercado agrícola', icon: <PiChartLineUp />, section: 'Finanças', show: () => true },
  { to: '/clima', label: 'Clima', icon: <PiCloudSun />, section: 'Finanças', show: is('fazenda', 'cooperativa') },
  { to: '/publicidade', label: 'Central de Publicidade', icon: <PiMegaphone />, section: 'Sistema', show: (_o, a, _d, _s, caps) => a || caps.includes('publicidade') },
  { to: '/setores', label: 'Central de setores', icon: <PiShieldCheck />, section: 'Sistema', show: (_o, a) => a },
  { to: '/admin', label: 'Administração', icon: <PiGear />, section: 'Sistema', show: (_o, a) => a },
  { to: '/conta', label: 'Minha conta', icon: <PiUserCircle />, section: 'Sistema', show: () => true },
  { to: '/ajuda', label: 'Como usar e ajuda', icon: <PiQuestion />, section: 'Sistema', show: () => true },
];

function HomeAdsSlot() {
  const items = useHomeAds();
  return items.length ? <div style={{ marginBottom: 14 }}><HomeAds items={items} /></div> : null;
}

function Router() {
  const { parts } = useRoute();
  const [a, b, c] = parts;
  if (!a) return <><HomeAdsSlot /><CargoHome /></>;
  switch (a) {
    case 'fretes': return b === 'novo' ? <NewFreightPage /> : b ? <FreightDetailPage id={b} /> : <FreightsPage />;
    case 'motorista': return <DriverPage />;
    case 'cargas': return <LoadDetailPage id={b} />;
    case 'silos': return b ? <FacilityDetailPage id={b} /> : <StoragePage />;
    case 'estoque': return <StockPage />;
    case 'comercio': case 'insumos': return <TradePage />;
    case 'fazenda': return b === 'monitoramento' ? <MonitoringPage /> : b === 'propriedade' && c ? <PropertyPage id={c} /> : <FarmPage />;
    case 'garagem': return <GaragePage />;
    case 'loja': return <StorePage />;
    case 'terras': return <LandPage />;
    case 'industria': return <IndustryPage />;
    case 'transportadora': return <CarrierPage />;
    case 'carteira': return <WalletPage />;
    case 'mercado': return <MarketPage />;
    case 'clima': return <WeatherPage />;
    case 'notificacoes': return <NotificationsPage />;
    case 'admin': return <AdminPage tab={b} sub={c} />;
    case 'gps': return <GpsPage />;
    case 'rastreador': return <RastreadorPage />;
    case 'frota': return <FrotaPage tab={b} sub={c} />;
    case 'setores': return <SetorPage />;
    case 'documentos': return b ? <DocumentPage id={b} /> : <DocumentsPage />;
    case 'comunicacao': return <CommsPage />;
    case 'conta': return <AccountPage />;
    case 'ajuda': return <HelpPage />;
    case 'geral': return <DashboardPage />;
    case 'publicidade': return <PubCenterPage tab={b ?? ''} sub={c} />;
    case 'novidades': return <NovidadesPage id={b} />;
    case 'patrocinadores': return <PatrocinadoresPage />;
    case 'broadcast': return <BroadcastPage id={b} />;
    default: return <DashboardPage />;
  }
}

/** Menu administrativo secundário (atalhos do administrador). */
function AdminMenu() {
  const [open, setOpen] = useState(false);
  const { path } = useRoute();
  useEffect(() => setOpen(false), [path]);
  const items: [string, string, ReactNode][] = [
    ['/setores', 'Central de setores', <PiShieldCheck key="s" />], ['/frota', 'Central de frota', <PiMap key="f" />], ['/frota/mapa', 'Mapa de rastreamento', <PiCellTower key="m" />],
    ['/frota/risco', 'Central de risco', <PiBug key="r" />], ['/publicidade', 'Central de Publicidade', <PiMegaphone key="p" />], ['/admin', 'Administração', <PiGear key="a" />],
  ];
  return (
    <>
      <button className={`icon-btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-label="Menu administrativo" aria-expanded={open} title="Menu administrativo"><PiShieldCheck /></button>
      {open && (
        <div className="admin-sheet" role="menu">
          <div className="row between" style={{ padding: '2px 6px 6px' }}><b className="small">Administração</b><button className="icon-btn" onClick={() => setOpen(false)} aria-label="Fechar"><PiX /></button></div>
          {items.map(([to, l, ic]) => <a key={to} href={`#${to}`} role="menuitem">{ic}{l}</a>)}
        </div>
      )}
    </>
  );
}

function Clock() {
  const { clock, online } = useApp();
  if (!clock) return null;
  const d = new Date(clock.sim_now);
  return (
    <div className="clock" title="Data e hora da simulação">
      <span className="row" style={{ gap: 6 }}><span className="live-dot" style={{ background: online ? undefined : '#999', animation: online ? undefined : 'none' }} />
        <b>{d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })}<span className="hide-mobile">/{d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric' })}</span> {d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })}</b></span>
      <span>{clock.paused ? 'pausada' : clock.time_scale === 1 ? 'tempo real' : <><span className="hide-mobile">tempo acelerado </span>{clock.time_scale}×</>}</span>
    </div>
  );
}

export function App() {
  const { me, org, setOrgId, unread, theme, toggleTheme, setMe } = useApp();
  const { path } = useRoute();
  const [menu, setMenu] = useState(false);
  useEffect(() => setMenu(false), [path]);
  useEffect(() => {
    if (!DEMO && 'serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
      // toque numa notificação push com o app já aberto: vai para a página certa
      navigator.serviceWorker.addEventListener('message', (e) => { const u = e.data?.url; if (e.data?.type === 'open' && typeof u === 'string' && u.startsWith('#/')) location.hash = u; });
    }
  }, []);
  useEffect(() => { radio.setUser(me?.id ?? null); if (me) radio.retune(); }, [me?.id]);
  if (!me) return <LoginPage />;
  const isDriver = me.vehicles.length > 0 || me.organizations.some((o) => o.role === 'motorista') || me.organizations.length === 0;
  const painel = me.cargo?.painel ?? 'motorista';
  const staff = !['motorista', 'administracao'].includes(painel);
  const items = NAV.filter((n) => n.show(org, me.is_admin, isDriver, staff, me.caps ?? []));
  const sections = [...new Set(items.map((i) => i.section))];
  const hit = (to: string) => path === to || path.startsWith(to + '/');
  const best = Math.max(0, ...NAV.filter((n) => n.to !== '/' && hit(n.to)).map((n) => n.to.length));
  const active = (to: string) => (to === '/' ? path === '/' : hit(to) && (to.length === best || !NAV.some((n) => n.to === to)));
  const effPainel = me.is_admin && ['rastreamento', 'logistica'].includes((me as any).setor?.painel) ? (me as any).setor.painel : painel;
  const bottom = (['rastreamento', 'logistica'].includes(effPainel) ? ['/', '/frota', '/comunicacao', '/ajuda'] : painel === 'produtor' ? (org?.type === 'fazenda' ? ['/', '/fazenda', '/silos', '/terras'] : ['/', '/fretes', '/comunicacao', '/ajuda'])
    : painel === 'marketing' ? ['/', '/publicidade', '/novidades', '/comunicacao'] : staff ? ['/', '/comunicacao', '/documentos', '/ajuda'] : isDriver && (!org || org.role === 'motorista') ? ['/motorista', '/rastreador', '/gps', '/fretes'] : org?.type === 'fazenda' ? ['/', '/fazenda', '/fretes', '/carteira']
    : org?.type === 'cooperativa' ? ['/', '/silos', '/fretes', '/carteira'] : org?.type === 'transportadora' ? ['/', '/transportadora', '/frota', '/carteira']
    : ['/', '/fretes', isDriver ? '/motorista' : '/mercado', '/carteira']).map((to) => items.find((n) => n.to === to) ?? NAV.find((n) => n.to === to)!).filter(Boolean);
  const logout = () => { setToken(null); setMe(null); go('/login'); };

  return (
    <div className="app">
      <aside className={`sidebar ${menu ? 'open' : ''}`} aria-label="Navegação principal">
        <div className="brand"><Logo /><div><b>ONOOBI AGRO LOG</b><small>COOPERATIVA DIGITAL</small></div></div>
        {me.cargo && <div className="side-cargo"><span className="small">{me.name.split(' ')[0]}</span><CargoChip cargo={me.cargo} small /></div>}
        <nav className="nav">
          {sections.map((s) => (
            <div key={s}>
              <div className="nav-section">{s}</div>
              {items.filter((i) => i.section === s).map((i) => <a key={i.to + i.label} href={`#${i.to}`} className={active(i.to) ? 'active' : ''}>{i.icon}{i.label}</a>)}
            </div>
          ))}
        </nav>
        {me.is_demo && <div className="demo-ribbon" style={{ margin: '18px 6px 0', color: '#f2d27a' }}>Conta de demonstração — dados fictícios</div>}
      </aside>
      <div className="main">
        <header className="topbar">
          <button className="icon-btn show-mobile" onClick={() => setMenu(!menu)} aria-label="Abrir menu"><PiList /></button>
          {me.organizations.length > 0 && (
            <select className="input" style={{ maxWidth: 300, minHeight: 34 }} value={org?.id ?? ''} onChange={(e) => setOrgId(e.target.value)} aria-label="Organização ativa">
              {me.organizations.map((o) => <option key={o.id} value={o.id}>{o.name} · {o.role}</option>)}
            </select>
          )}
          <div className="grow" />
          <Clock />
          {me.is_admin && <AdminMenu />}
          <a className="icon-btn" href="#/ajuda" aria-label="Como usar e ajuda" title="Como usar e ajuda"><PiQuestion /></a>
          <a className="icon-btn" href="#/notificacoes" aria-label={`Notificações (${unread} não lidas)`}><PiBell />{unread > 0 && <span className="dot">{unread > 99 ? '99+' : unread}</span>}</a>
          <button className="icon-btn" onClick={toggleTheme} aria-label="Alternar tema claro/escuro">{theme === 'dark' ? <PiSun /> : <PiMoon />}</button>
          <button className={`icon-btn ${DEMO ? '' : 'hide-mobile'}`} onClick={logout} aria-label="Sair" title={`Sair (${me.name})`}><PiSignOut /></button>
        </header>
        <main className="content">
          {DEMO && <div className="demo-ribbon row" style={{ marginBottom: 14, justifyContent: 'space-between' }}>
            <span><b>Demonstração</b> · dados fictícios ({DEMO.capturedLabel}) · jornada do motorista simulada no navegador</span>
            <span className="row" style={{ gap: 6 }}><button className="btn ghost sm" onClick={() => DEMO.skip()}>⏩ Pular espera</button>
            <button className="btn ghost sm" onClick={logout}>Trocar perfil</button></span></div>}
          <SectorBanner />
          <div key={path} className="page-anim"><Router /></div>
        </main>
        <ConfirmHost />
        <VoiceCaption />
        <RadioPill />
        <VoiceEvents />
        <Tutorial />
        <CargoCelebration />
        <VideoAd />
        <AdHost />
      </div>
      <nav className="bottom-nav" aria-label="Navegação rápida">
        {bottom.slice(0, 4).map((i) => <a key={i.to} href={`#${i.to}`} className={active(i.to) ? 'active' : ''}>{i.icon}<span>{({ 'Meu painel': 'Painel', 'Como usar e ajuda': 'Ajuda', 'Compra de terras': 'Terras', 'Silos e armazéns': 'Silos', 'Central de Publicidade': 'Publicidade', 'Novidades e ofertas': 'Novidades', 'Central de frota': 'Frota', 'Central de setores': 'Setores' } as Record<string, string>)[i.label] ?? i.label.split(' ')[0]}</span></a>)}
        <a href="#" onClick={(e) => { e.preventDefault(); setMenu(true); }}><PiDotsThreeOutline /><span>Mais</span></a>
      </nav>
    </div>
  );
}

/** Vozes dos eventos em tempo real (pátio e viagem), em qualquer tela. */
function VoiceEvents() {
  useEffect(() => {
    const on = (ev: Event) => handle((ev as CustomEvent).detail);
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, []);
  return null;
}
function handle(e: any) {
  {
    if (!e) return;
    if (e.type === 'yard' && e.load_id) {
      const k = `${e.load_id}:${e.kind}`;
      if (e.event === 'fila') speak(e.kind === 'carga' ? YARD_LINES.filaCarga : YARD_LINES.filaDescarga, { key: `${k}:fila` });
      if (e.event === 'posicao' && e.position === 1) speak('Você é o próximo da fila.', { key: `${k}:proximo` });
      if (e.event === 'inicio') speak(e.kind === 'carga' ? YARD_LINES.vezCarga : YARD_LINES.vezDescarga, { key: `${k}:inicio`, kind: 'ok' });
      if (e.event === 'concluido') speak(e.kind === 'carga' ? YARD_LINES.carregado : YARD_LINES.descarregado, { key: `${k}:concluido`, kind: 'ok' });
      if (e.event === 'espera' && e.note) speak(`Aguarde: ${e.note}`, { key: `${k}:espera:${e.note}`, kind: 'alerta' });
    }
    if (e.type === 'trip' && e.load_id) {
      const k = `${e.load_id}:trip:${e.event}:${e.poi ?? ''}:${Math.floor(Date.now() / 20000)}`;
      if (e.event === 'desvio') speak(`Rota alterada para ${e.name}. Depois voltamos para a rota.`, { key: k });
      if (e.event === 'poi') speak(`Você chegou: ${e.name}.`, { key: k, kind: 'ok' });
      if (e.event === 'retomada') speak('Retornando à rota.', { key: k });
      if (e.event === 'chegada') speak('Você chegou ao destino.', { key: `${e.load_id}:chegada`, kind: 'ok' });
      if (e.event === 'pane_seca') speak('Atenção: o caminhão ficou sem diesel. Chame o socorro no GPS.', { key: k, kind: 'alerta' });
      if (e.event === 'abastecido') speak(`Abastecido com ${e.litros} litros.`, { key: k, kind: 'ok' });
    }
  }
}

/** Legenda das falas (também aparece com a voz desligada). */
function VoiceCaption() {
  const [cap, setCap] = useState<{ text: string; kind: string; id: number } | null>(null);
  useEffect(() => {
    let t: any;
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      const id = Date.now();
      setCap({ ...d, id });
      clearTimeout(t);
      t = setTimeout(() => setCap((c) => (c?.id === id ? null : c)), Math.min(9000, 2500 + d.text.length * 55));
    };
    addEventListener('onoobi:voice', on);
    return () => { removeEventListener('onoobi:voice', on); clearTimeout(t); };
  }, []);
  if (!cap) return null;
  return <div className={`voice-cap ${cap.kind}`} role="status" aria-live="assertive" onClick={() => setCap(null)}><PiSpeakerHigh /> {cap.text}</div>;
}

function RadioPill() {
  const r = useRadio();
  const { path } = useRoute();
  if (!r.on || path.startsWith('/comunicacao/radio')) return null;
  return <a className={`radio-pill ${r.receiving ? 'rx' : ''}`} href="#/comunicacao/radio"><PiRadio /> CH {r.ch}{r.receiving ? ` · ${r.receiving.who}` : ''}</a>;
}
