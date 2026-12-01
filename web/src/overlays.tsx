// Telas que aparecem por cima do app: aviso de promoção de cargo, tutorial e vídeo-anúncio do administrador.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PiArrowLeft, PiArrowRight, PiCompass, PiFileText, PiGear, PiList, PiQuestion, PiShieldCheck, PiSpeakerHigh,
  PiTruck, PiUsersThree, PiWarehouse, PiX, PiPlayFill, PiRadio, PiSteeringWheel } from 'react-icons/pi';
import { youtubeEmbed } from '../../shared/video';
import { api, API_BASE, DEMO, go, useApp, type Cargo } from './lib';
import { chime, speak } from './voice';

// ------------------------------------------------------------------------------------------ promoção de cargo
export function CargoCelebration() {
  const { me } = useApp();
  const [show, setShow] = useState<null | { id: number; promovido: boolean; cargo: Cargo }>(null);
  const done = useRef(new Set<number>());
  const open = (id: number, promovido: boolean, cargo: Cargo) => {
    if (done.current.has(id)) return;
    setShow({ id, promovido, cargo });
    chime('ok');
    setTimeout(() => speak(promovido ? `Parabéns! Você foi promovido a ${cargo.name}.` : `Seu cargo agora é ${cargo.name}.`, { key: `cargo:${id}`, kind: 'ok' }), 400);
  };
  useEffect(() => { const n = me?.cargo_news; if (n) open(n.id, n.promovido, n); }, [me?.cargo_news?.id]);
  useEffect(() => {
    const on = (e: Event) => { const m = (e as CustomEvent).detail; if (m?.type === 'cargo' && m.cargo) open(m.id, !!m.promovido, m.cargo); };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, []);
  if (!show) return null;
  const close = (toPanel: boolean) => {
    done.current.add(show.id);
    api(`/api/me/cargo-news/${show.id}/seen`, { body: {} }).catch(() => {});
    setShow(null);
    if (toPanel) go('/');
  };
  const c = show.cargo;
  return (
    <div className="ovl-back cargo-ovl" role="dialog" aria-modal="true" aria-labelledby="cargo-title">
      {show.promovido && <div className="confetti" aria-hidden>{Array.from({ length: 46 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 12) * 0.12}s`, background: ['#f2d27a', '#6aa84f', '#e07b24', '#2f6f9f', '#c0392b', c.cor][i % 6] }} />)}</div>}
      <div className="cargo-card" style={{ ['--cc' as any]: c.cor }}>
        <div className="cargo-badge" aria-hidden>{c.insignia}</div>
        <h2 id="cargo-title">{show.promovido ? 'Parabéns!' : 'Seu cargo mudou'}</h2>
        <p className="cargo-line">{show.promovido ? 'Você foi promovido(a) a' : 'Seu cargo agora é'}</p>
        <div className="cargo-name">{c.name}</div>
        {c.descricao && <p className="small muted">{c.descricao}</p>}
        <div className="row" style={{ justifyContent: 'center', marginTop: 14 }}>
          <button className="btn" onClick={() => close(true)} autoFocus>Ver meu painel</button>
          <button className="btn ghost" onClick={() => close(false)}>Fechar</button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ tutorial
interface Step { icon: ReactNode; title: string; text: ReactNode }
function stepsFor(painel: string, name: string, cargo?: Cargo): Step[] {
  const first = name.split(' ')[0];
  const s: Step[] = [
    { icon: <span style={{ fontSize: 44 }}>{cargo?.insignia ?? '🚚'}</span>, title: `Bem-vindo(a), ${first}!`,
      text: <>Seu cargo: <b>{cargo?.name ?? 'Motorista'}</b>. Em menos de um minuto mostramos o principal do ONOOBI AGRO LOG. Se preferir, toque em <b>Pular tutorial</b>.</> },
    { icon: <PiList />, title: 'Menu e atalhos', text: <>Toque em <b>☰</b> no canto de cima para abrir o menu com todas as áreas. No celular, a barra de baixo tem os atalhos mais usados e o botão <b>Mais</b>.</> },
  ];
  if (painel === 'motorista' || painel === 'administracao') s.push(
    { icon: <PiTruck />, title: 'Pegue um frete', text: <>Abra a <b>Central de fretes</b>, escolha um frete que sirva para a sua carreta e toque em <b>Reservar</b>. Você já começa com um caminhão cedido.</> },
    { icon: <PiSteeringWheel />, title: 'Fila do pátio e nota fiscal', text: <>No <b>Painel do motorista</b>, ao chegar na origem toque em <b>"Cheguei na origem — entrar na fila"</b>. A voz avisa a sua vez; cada caminhão leva de 2 a 3 minutos para carregar. No fim, assine a nota fiscal (fictícia).</> },
    { icon: <PiCompass />, title: 'GPS com voz', text: <>Toque em <b>Iniciar viagem no GPS</b>. A voz avisa onde virar e você pode desviar para <b>posto</b> ou <b>oficina</b> — depois o GPS volta para a rota.</> },
  );
  if (painel === 'produtor') s.push(
    { icon: <span style={{ fontSize: 40 }}>🌾</span>, title: 'Sua fazenda', text: <>No seu painel, toque em <b>Criar minha fazenda</b>: você ganha uma área com o primeiro talhão, um silo, depósito, tanque de diesel, capital inicial em ONC e os documentos da fazenda.</> },
    { icon: <PiTruck />, title: 'Plantar, colher e vender', text: <>Em <b>Talhões e lavouras</b> você prepara o solo, planta e colhe (precisa de máquinas: compre ou alugue na <b>Concessionária</b>). A colheita vai para o <b>silo</b>; venda em <b>Compras e vendas</b> e peça o <b>frete</b>.</> },
    { icon: <PiFileText />, title: 'Terras, silos e documentos', text: <>Compre mais área em <b>Comprar terras</b> e construa silos no painel. Cada terra comprada gera matrícula, CAR, CCIR e ITR virtuais em <b>Documentos</b>.</> },
  );
  if (painel === 'patio') s.push({ icon: <PiWarehouse />, title: 'Seu painel do pátio', text: <>Ao entrar você vê as filas de carga e descarga de <b>todas as unidades</b>, com o tempo de cada caminhão. Toque no balão para mandar mensagem ao motorista.</> });
  if (painel === 'despacho') s.push({ icon: <PiTruck />, title: 'Seu painel de despacho', text: <>Ao entrar você vê <b>todas as cargas em andamento</b>, os <b>fretes abertos</b> e o pátio. Fale com qualquer motorista pelo balão de mensagem.</> });
  if (painel === 'moderacao') s.push({ icon: <PiShieldCheck />, title: 'Seu painel de moderação', text: <>Ao entrar você vê as <b>denúncias do chat</b>. Você pode apagar mensagens e silenciar quem passar dos limites.</> });
  if (painel === 'gerencia') s.push({ icon: <PiUsersThree />, title: 'Seu painel de gerência', text: <>Equipe com cargos, <b>documentos de todos</b> (por nome e data), cargas, pátio e moderação, tudo num lugar só.</> });
  if (painel === 'administracao') s.push({ icon: <PiGear />, title: 'Administração', text: <>Em <b>Administração</b>: dê <b>cargos</b> na aba Usuários, veja os <b>documentos</b> de todos, publique um <b>vídeo-anúncio</b> para todo mundo e troque o WhatsApp/Instagram em <b>Contato e ajuda</b>.</> });
  s.push(
    { icon: <PiRadio />, title: 'Rádio PX e chat', text: <>Em <b>Chat e rádio PX</b>: ligue o rádio no <b>POWER</b>, escolha o canal e <b>aperte e segure o microfone</b> para falar. Escolha também o seu <b>bipe</b>. Funciona mesmo em servidores diferentes do jogo.</> },
    { icon: <PiFileText />, title: 'Documentos', text: <>Notas, CT-e, CNH virtual e outros ficam em <b>Documentos</b>, com data. Tudo é simulação do jogo, sem valor fiscal. A moeda ONC também é só do jogo.</> },
    { icon: <PiQuestion />, title: 'Precisa de ajuda?', text: <>Toque no <b>?</b> no topo da tela: lá tem <b>Como usar</b>, a <b>Ajuda IA</b> e o WhatsApp e o Instagram do suporte. Boa estrada!</> },
  );
  return s;
}

export function Tutorial() {
  const { me, setMe } = useApp();
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  useEffect(() => { if (me && me.tutorial_done === false && !DEMO) { setI(0); setOpen(true); } }, [me?.id]);
  useEffect(() => {
    const on = () => { setI(0); setOpen(true); };
    addEventListener('onoobi:tutorial', on);
    return () => removeEventListener('onoobi:tutorial', on);
  }, []);
  if (!open || !me) return null;
  const steps = stepsFor(me.cargo?.painel ?? 'motorista', me.name, me.cargo);
  const step = steps[Math.min(i, steps.length - 1)];
  const finish = () => {
    setOpen(false);
    if (me.tutorial_done === false) setMe({ ...me, tutorial_done: true });
    if (!DEMO) api('/api/me/tutorial', { body: { done: true } }).catch(() => {});
  };
  const last = i >= steps.length - 1;
  return (
    <div className="ovl-back tut-ovl" role="dialog" aria-modal="true" aria-labelledby="tut-title">
      <div className="tut-card">
        <button className="tut-skip" onClick={finish}>Pular tutorial</button>
        <div className="tut-icon" aria-hidden>{step.icon}</div>
        <h2 id="tut-title">{step.title}</h2>
        <p>{step.text}</p>
        <div className="tut-dots" aria-label={`Passo ${i + 1} de ${steps.length}`}>{steps.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button className="btn ghost" disabled={i === 0} onClick={() => setI(i - 1)}><PiArrowLeft /> Voltar</button>
          {last ? <button className="btn" onClick={finish} autoFocus>Começar a usar</button> : <button className="btn" onClick={() => setI(i + 1)} autoFocus>Próximo <PiArrowRight /></button>}
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ vídeo-anúncio
export function VideoAd() {
  const { me } = useApp();
  const [ad, setAd] = useState<any>(null);
  const [left, setLeft] = useState(0);
  const [needTap, setNeedTap] = useState(false);
  const [muted, setMuted] = useState(false);
  const [broken, setBroken] = useState(false);
  const vid = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!me || DEMO) return;
    api<any[]>('/api/announcements/pending').then((r) => { if (r?.[0]) setAd(r[0]); }).catch(() => {});
  }, [me?.id]);
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent).detail;
      if (m?.type === 'anuncio' && m.anuncio) setAd(m.anuncio);
      if (m?.type === 'anuncio_fim') setAd((a: any) => (a && a.id === m.id ? null : a));
    };
    addEventListener('onoobi:msg', on);
    return () => removeEventListener('onoobi:msg', on);
  }, []);
  useEffect(() => {
    if (!ad) return;
    setBroken(false); setMuted(false);
    // Celulares só deixam tocar com som depois de um toque na página
    const active = (navigator as any).userActivation?.hasBeenActive ?? true;
    setNeedTap(!active && ad.kind !== 'imagem');
    setLeft(ad.skip_after_s ?? 0);
    api(`/api/announcements/${ad.id}/seen`, { body: {} }).catch(() => {});
    const t = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(t);
  }, [ad?.id]);
  // vídeo direto (Discord/mp4): tenta com som; se o navegador bloquear, toca mudo com o botão "Ativar som"
  useEffect(() => {
    const v = vid.current;
    if (!ad || ad.kind !== 'video' || needTap || !v) return;
    v.muted = false;
    v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => {}); });
  }, [ad?.id, needTap]);
  if (!ad) return null;
  const src = typeof ad.url === 'string' && ad.url.startsWith('/') ? API_BASE + ad.url : ad.url;
  const close = () => {
    if (left > 0 && !broken) return;
    api(`/api/announcements/${ad.id}/seen`, { body: { closed: true } }).catch(() => {});
    vid.current?.pause();
    setAd(null);
  };
  return (
    <div className="ovl-back ad-ovl" role="dialog" aria-modal="true" aria-label={ad.title ?? 'Anúncio do administrador'}>
      <div className="ad-card">
        <div className="ad-head">
          <span className="ad-tag">📣 ANÚNCIO</span>
          <b className="ad-title">{ad.title ?? 'Recado do administrador'}</b>
          <button className="ad-close" onClick={close} disabled={left > 0 && !broken} aria-label="Fechar vídeo">{left > 0 && !broken ? `${left}s` : <PiX />}</button>
        </div>
        {ad.kind === 'imagem' ? (
          <div className="ad-image">{broken ? <div className="ad-broken">Não foi possível carregar a imagem. Você já pode fechar.</div>
            : <img src={src} alt={ad.title ?? 'Anúncio'} onError={() => setBroken(true)} />}</div>
        ) : <div className="ad-video">
          {needTap ? (
            <button className="ad-tap" onClick={() => setNeedTap(false)} style={ad.kind === 'youtube' ? { backgroundImage: `url(https://i.ytimg.com/vi/${ad.video_id}/hqdefault.jpg)` } : undefined}>
              <span><PiPlayFill /> Toque para assistir com som</span>
            </button>
          ) : ad.kind === 'youtube' ? (
            <iframe src={youtubeEmbed(ad.video_id, { autoplay: true, start: ad.start })} title={ad.title ?? 'Vídeo'} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
          ) : broken ? (
            <div className="ad-broken">Não foi possível carregar este vídeo (o link pode ter expirado). Você já pode fechar.</div>
          ) : (
            <video ref={vid} src={src} playsInline controls autoPlay onError={() => setBroken(true)} />
          )}
          {muted && !needTap && ad.kind === 'video' && !broken && (
            <button className="ad-unmute" onClick={() => { const v = vid.current; if (v) { v.muted = false; v.play().catch(() => {}); } setMuted(false); }}><PiSpeakerHigh /> Ativar som</button>
          )}
        </div>}
        {ad.message && <p className="ad-msg">{ad.message}</p>}
        <div className="tiny muted ad-foot">{ad.kind === 'youtube' ? <>Se o vídeo não começar sozinho, toque no ▶ do player. </> : null}{left > 0 && !broken ? `Você pode fechar em ${left}s.` : 'Pode fechar quando quiser.'}</div>
      </div>
    </div>
  );
}
