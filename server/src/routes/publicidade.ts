// MEDIA & ADVERTISING CENTER + ONOOBI BROADCAST — rotas.
// Administração e o cargo "Comunicação e Marketing" (permissão 'publicidade') gerenciam; todos os usuários recebem.
import { audit } from '../audit';
import { requireCap, type AuthUser } from '../auth';
import { ANIMACOES, FORMATOS, MODELOS, NIVEIS, SEGMENTOS, validHHMM, type Publico } from '../../../shared/campaign';
import { instagramLink, linkInfo, whatsappLink } from '../../../shared/links';
import { sql, type Db } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { v, type Ctx, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { allViewers, audienceIds, categoryOf, matchesPublico, onActivated, onBroadcastPublished, toDisplay, userQueue, viewer } from '../services/campaigns';
import { sniff, storeBytes } from '../services/mediaproc';
import { PdfReport } from '../services/pdfreport';
import { sendPush, validPushEndpoint, vapidKeys } from '../services/webpush';

const pub = (ctx: Ctx) => { requireCap(ctx.user, 'publicidade'); return ctx.user!; };
const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (x: unknown, field: string, def: string) => (x == null || x === '' ? def : HEX.test(String(x)) ? String(x) : (() => { throw badRequest(`Cor "${field}" inválida`); })());
const optIso = (x: unknown, field: string): string | null => {
  if (x == null || x === '') return null;
  const d = new Date(String(x));
  if (Number.isNaN(d.getTime())) throw badRequest(`Data "${field}" inválida`);
  return d.toISOString();
};
const optInt = (x: unknown, field: string, min: number, max: number) => (x == null || x === '' ? null : v.int(Number(x), field, min, max));
const uuids = (x: unknown, field: string, max: number) => (Array.isArray(x) ? x.slice(0, max).map((i) => v.uuid(i, field)) : []);
const fmtN = (n: number) => Math.round(n).toLocaleString('pt-BR');
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

async function mediaOf(id: string | null, kinds: string[], field: string, db: Db = sql) {
  if (!id) return null;
  const [m] = await db`SELECT id, kind FROM media WHERE id = ${id} AND complete`;
  if (!m) throw badRequest(`Arquivo de "${field}" não encontrado na biblioteca`);
  if (!kinds.includes(m.kind)) throw badRequest(`O arquivo de "${field}" precisa ser: ${kinds.join(' ou ')}`);
  return m;
}

function parsePublico(x: any): Publico {
  const p = x ?? { todos: true };
  const segs = Array.isArray(p.segmentos) ? p.segmentos.filter((s: string) => s in SEGMENTOS) : [];
  return {
    todos: v.bool(p.todos), segmentos: segs, orgs: uuids(p.orgs, 'empresa', 200), usuarios: uuids(p.usuarios, 'usuário', 500),
    novos_dias: optInt(p.novos_dias, 'novos (dias)', 1, 365), ativos_dias: optInt(p.ativos_dias, 'ativos (dias)', 1, 365), inativos_dias: optInt(p.inativos_dias, 'inativos (dias)', 1, 3650),
  };
}

function parseButtons(x: any): any[] {
  if (!Array.isArray(x)) return [];
  if (x.length > 6) throw badRequest('No máximo 6 botões por publicação');
  return x.map((b: any, i: number) => {
    const texto = v.str(b.texto, `texto do botão ${i + 1}`, 1, 40);
    const acao = b.acao ? v.oneOf(b.acao, 'ação do botão', ['link', 'resgatar', 'participar', 'pdf'] as const) : 'link';
    let url: string | null = null;
    if (acao === 'link') {
      const li = linkInfo(String(b.url ?? ''));
      if ('erro' in li) throw badRequest(`Botão "${texto}": ${li.erro}`);
      url = li.url;
    }
    return { texto, acao, url, estilo: b.estilo ? v.oneOf(b.estilo, 'estilo', ['primario', 'secundario', 'contorno', 'claro'] as const) : 'primario',
             cor: b.cor ? hex(b.cor, 'botão', '#2e7d32') : null, posicao: b.posicao ? v.oneOf(b.posicao, 'posição', ['abaixo', 'sobre', 'lado'] as const) : 'abaixo',
             ao_final: v.bool(b.ao_final) };
  });
}

async function parseCampaign(b: any, user: AuthUser, db: Db = sql) {
  const s = (await allSettings()).publicidade ?? {};
  const tipo = v.oneOf(b.tipo ?? 'publicidade', 'tipo', ['publicidade', 'comunicado'] as const);
  const formato = v.oneOf(b.formato ?? 'janela', 'formato', Object.keys(FORMATOS) as (keyof typeof FORMATOS)[]);
  const media_id = v.optUuid(b.media_id, 'arquivo principal');
  await mediaOf(media_id, ['imagem', 'video', 'pdf', 'audio'], 'arquivo principal', db);
  const extra_media = uuids(b.extra_media, 'arquivo extra', 10);
  for (const id of extra_media) await mediaOf(id, ['imagem', 'video', 'pdf'], 'arquivo extra', db);
  const narration_id = v.optUuid(b.narration_id, 'narração');
  await mediaOf(narration_id, ['audio'], 'narração', db);
  let link_url: string | null = null;
  if (b.link_url) {
    const li = linkInfo(String(b.link_url));
    if ('erro' in li) throw badRequest(li.erro);
    link_url = li.url;
  }
  const a = b.audio ?? {};
  const musica_id = v.optUuid(a.musica_id, 'música');
  await mediaOf(musica_id, ['audio'], 'música', db);
  const mixado_id = v.optUuid(a.mixado_id, 'vídeo com narração');
  await mediaOf(mixado_id, ['video'], 'vídeo com narração', db);
  if (musica_id && !v.bool(a.musica_autorizada)) throw badRequest('Confirme que a música de fundo é autorizada (licença ou obra própria).');
  const audio = {
    volume_narracao: v.num(a.volume_narracao ?? 1, 'volume da narração', 0, 2), volume_video: v.num(a.volume_video ?? 0.25, 'volume do vídeo durante a narração', 0, 1),
    modo: a.modo ? v.oneOf(a.modo, 'modo do áudio', ['abaixar', 'substituir', 'misturar'] as const) : 'abaixar',
    atraso_s: v.num(a.atraso_s ?? 0, 'atraso da narração', 0, 600), musica_id, musica_autorizada: !!musica_id, volume_musica: v.num(a.volume_musica ?? 0.15, 'volume da música', 0, 1),
    usar_mixado: v.bool(a.usar_mixado) && !!mixado_id, mixado_id,
  };
  const captions = Array.isArray(b.captions) ? b.captions.slice(0, 300).map((c: any) => ({
    ini: v.num(c.ini, 'legenda (início)', 0, 86400), fim: v.num(c.fim, 'legenda (fim)', 0, 86400), texto: v.str(c.texto, 'legenda', 1, 200),
  })).filter((c: any) => c.fim > c.ini) : [];
  const p = b.pdf ?? {};
  const pdf = { pagina: optInt(p.pagina, 'página do PDF', 1, 999), sequencia: v.bool(p.sequencia), segundos_pagina: v.num(p.segundos_pagina ?? 8, 'segundos por página', 2, 300),
                ate_pagina: optInt(p.ate_pagina, 'até a página', 1, 999), download: p.download == null ? true : v.bool(p.download), compartilhar: v.bool(p.compartilhar) };
  const d = b.design ?? {};
  const modelo = d.modelo && d.modelo in MODELOS ? d.modelo : tipo === 'comunicado' ? 'comunicado' : 'comercial';
  const M = MODELOS[modelo as keyof typeof MODELOS];
  const logo_id = v.optUuid(d.logo_id, 'logomarca');
  await mediaOf(logo_id, ['imagem'], 'logomarca', db);
  const ORDEM = ['logo', 'midia', 'titulo', 'texto', 'contagem', 'botoes', 'qr'];
  const design = {
    modelo, fundo: hex(d.fundo, 'fundo', M.fundo), fundo2: hex(d.fundo2, 'fundo 2', M.fundo2), texto: hex(d.texto, 'texto', M.texto), destaque: hex(d.destaque, 'destaque', M.destaque),
    animacao: d.animacao && d.animacao in ANIMACOES ? d.animacao : M.animacao, saida: d.saida && d.saida in ANIMACOES ? d.saida : 'suave',
    layout: d.layout ? v.oneOf(d.layout, 'layout', ['midia_topo', 'midia_fundo', 'midia_lado', 'so_texto'] as const) : 'midia_topo',
    orientacao: d.orientacao ? v.oneOf(d.orientacao, 'orientação', ['auto', 'vertical', 'horizontal'] as const) : 'auto',
    alinhamento: d.alinhamento ? v.oneOf(d.alinhamento, 'alinhamento', ['esquerda', 'centro', 'direita'] as const) : 'centro',
    transparencia: v.int(Number(d.transparencia ?? 0), 'transparência', 0, 90), escurecer: v.int(Number(d.escurecer ?? 35), 'escurecer a imagem de fundo', 0, 90),
    tamanho_titulo: v.int(Number(d.tamanho_titulo ?? 28), 'tamanho do título', 14, 72), logo_id,
    contagem_ate: optIso(d.contagem_ate, 'contagem regressiva'), contagem_texto: v.optStr(d.contagem_texto, 'texto da contagem', 60),
    ordem: Array.isArray(d.ordem) ? d.ordem.filter((k: string) => ORDEM.includes(k)).concat(ORDEM.filter((k) => !d.ordem.includes(k))) : ORDEM,
  };
  const du = b.duracao ?? {};
  const duracao = {
    segundos: v.num(du.segundos ?? 10, 'tempo na tela', 1, 3600), video_modo: du.video_modo ? v.oneOf(du.video_modo, 'reprodução do vídeo', ['completo', 'trecho'] as const) : 'completo',
    trecho_ini: v.num(du.trecho_ini ?? 0, 'início do trecho', 0, 86400), trecho_fim: du.trecho_fim == null || du.trecho_fim === '' ? null : v.num(du.trecho_fim, 'fim do trecho', 0.5, 86400),
    fechar_apos_s: v.num(du.fechar_apos_s ?? 5, 'fechar depois de', 0, 600), autoplay: du.autoplay == null ? true : v.bool(du.autoplay), repetir: v.bool(du.repetir),
    som_inicial: du.som_inicial ? v.oneOf(du.som_inicial, 'som', ['ligado', 'mudo'] as const) : 'ligado',
  };
  if (duracao.video_modo === 'trecho' && duracao.trecho_fim != null && duracao.trecho_fim <= duracao.trecho_ini) throw badRequest('O fim do trecho do vídeo precisa ser depois do início');
  const f = b.frequencia ?? {};
  const frequencia = {
    modo: f.modo ? v.oneOf(f.modo, 'frequência', ['uma_vez', 'todo_acesso', 'intervalo'] as const) : 'uma_vez',
    intervalo_min: optInt(f.intervalo_min, 'intervalo (min)', 1, 43200), limite_diario: optInt(f.limite_diario, 'limite diário', 1, 100), limite_total: optInt(f.limite_total, 'limite total', 1, 10000),
  };
  if (frequencia.modo === 'intervalo' && !frequencia.intervalo_min) throw badRequest('Informe o intervalo entre exibições (minutos)');
  const ag = b.agenda ?? {};
  let fuso = String(ag.fuso ?? 'America/Sao_Paulo');
  try { new Intl.DateTimeFormat('pt-BR', { timeZone: fuso }); } catch { throw badRequest('Fuso horário inválido'); }
  const agenda = {
    dias: Array.isArray(ag.dias) ? [...new Set(ag.dias.map((x: any) => v.int(Number(x), 'dia da semana', 0, 6)))].sort() : [],
    hora_ini: ag.hora_ini ? (validHHMM(ag.hora_ini) ? ag.hora_ini : (() => { throw badRequest('Horário inicial inválido (use HH:MM)'); })()) : null,
    hora_fim: ag.hora_fim ? (validHHMM(ag.hora_fim) ? ag.hora_fim : (() => { throw badRequest('Horário final inválido (use HH:MM)'); })()) : null,
    fuso,
  };
  if (!!agenda.hora_ini !== !!agenda.hora_fim) throw badRequest('Informe os dois horários (início e fim) ou nenhum');
  const pr = b.promo ?? {};
  let promo: any = {};
  if (pr.tipo) {
    const ptipo = v.oneOf(pr.tipo, 'tipo de promoção', ['cupom', 'codigo', 'beneficio', 'recompensa', 'sorteio', 'participacao'] as const);
    const regpdf = v.optUuid(pr.regulamento_pdf_id, 'regulamento (PDF)');
    await mediaOf(regpdf, ['pdf'], 'regulamento', db);
    promo = {
      tipo: ptipo, texto: v.optStr(pr.texto, 'texto da promoção', 600), codigo: ['cupom', 'codigo', 'beneficio'].includes(ptipo) ? v.str(pr.codigo, 'código/cupom', 2, 40) : null,
      recompensa_onc: ptipo === 'recompensa' ? v.num(pr.recompensa_onc, 'recompensa (ONC)', 1, Number(s.recompensa_max_total_onc ?? 50000)) : null,
      limite: optInt(pr.limite, 'limite de resgates', 1, 100000), validade: optIso(pr.validade, 'validade'), regulamento: v.optStr(pr.regulamento, 'regulamento', 6000),
      regulamento_pdf_id: regpdf, sorteio_data: ptipo === 'sorteio' ? optIso(pr.sorteio_data, 'data do sorteio') : null,
    };
    if (ptipo === 'recompensa' && !promo.limite) throw badRequest('Recompensa em ONC precisa de limite de resgates (para autorizar o orçamento)');
    if (ptipo === 'sorteio' && !promo.regulamento && !regpdf) throw badRequest('Sorteio precisa de regulamento (texto ou PDF)');
  }
  const starts_at = optIso(b.starts_at, 'início'), ends_at = optIso(b.ends_at, 'fim');
  if (starts_at && ends_at && ends_at <= starts_at) throw badRequest('O fim precisa ser depois do início');
  const sponsor_id = v.optUuid(b.sponsor_id, 'patrocinador'), contract_id = v.optUuid(b.contract_id, 'contrato');
  if (sponsor_id && !(await db`SELECT 1 FROM sponsors WHERE id = ${sponsor_id}`).length) throw badRequest('Patrocinador não encontrado');
  if (contract_id && !(await db`SELECT 1 FROM ad_contracts WHERE id = ${contract_id}`).length) throw badRequest('Contrato não encontrado');
  return {
    tipo, nivel: tipo === 'comunicado' ? v.oneOf(b.nivel ?? 'informativo', 'nível', Object.keys(NIVEIS) as (keyof typeof NIVEIS)[]) : null,
    title: v.str(b.title, 'título', 2, 140), body: v.optStr(b.body, 'texto', 4000), formato, push: v.bool(b.push), notificar: v.bool(b.notificar),
    na_central: b.na_central == null ? true : v.bool(b.na_central), media_id, extra_media, link_url, narration_id, audio, captions, pdf,
    buttons: parseButtons(b.buttons), qr: v.bool(b.qr), design, duracao, frequencia, agenda, publico: parsePublico(b.publico), promo,
    starts_at, ends_at, prioridade: v.int(Number(b.prioridade ?? 5), 'prioridade', 1, 10),
    requer_confirmacao: tipo === 'comunicado' && v.bool(b.requer_confirmacao), fixado: v.bool(b.fixado), sponsor_id, contract_id,
  };
}

const CAMPAIGN_FIELDS = ['tipo', 'nivel', 'title', 'body', 'formato', 'push', 'notificar', 'na_central', 'media_id', 'extra_media', 'link_url', 'narration_id', 'audio', 'captions',
  'pdf', 'buttons', 'qr', 'design', 'duracao', 'frequencia', 'agenda', 'publico', 'promo', 'starts_at', 'ends_at', 'prioridade', 'requer_confirmacao', 'fixado', 'sponsor_id', 'contract_id'] as const;

async function loadCampaign(id: string, db: Db = sql) {
  const [c] = await db`SELECT * FROM campaigns WHERE id = ${id}`;
  if (!c) throw notFound('Campanha não encontrada');
  return c;
}

/** Métricas agregadas (sem dados pessoais). */
async function metrics(from: string, to: string, campaignId: string | null, sponsorId: string | null = null) {
  const f = sql`e.created_at >= ${from}::timestamptz AND e.created_at < ${to}::timestamptz AND e.kind <> 'teste'
                ${campaignId ? sql`AND e.campaign_id = ${campaignId}` : sql``}
                ${sponsorId ? sql`AND e.campaign_id IN (SELECT id FROM campaigns WHERE sponsor_id = ${sponsorId})` : sql``}`;
  const [t] = await sql`
    SELECT COUNT(*) FILTER (WHERE kind = 'exibicao')::int AS exibicoes, COUNT(DISTINCT user_id) FILTER (WHERE kind = 'exibicao')::int AS unicos,
           COUNT(*) FILTER (WHERE kind = 'clique')::int AS cliques, COUNT(*) FILTER (WHERE kind = 'fechou')::int AS fechados,
           COUNT(*) FILTER (WHERE kind = 'concluiu')::int AS concluidos, COUNT(*) FILTER (WHERE kind = 'confirmou')::int AS confirmacoes,
           COUNT(*) FILTER (WHERE kind = 'central')::int AS aberturas_central,
           COALESCE(AVG(ms) FILTER (WHERE kind IN ('fechou','concluiu') AND ms IS NOT NULL), 0)::float8 AS ms_medio,
           COUNT(*) FILTER (WHERE kind = 'exibicao' AND e.campaign_id IN (SELECT id FROM campaigns WHERE formato = 'video' OR media_id IN (SELECT id FROM media WHERE kind = 'video')))::int AS exib_video,
           COUNT(*) FILTER (WHERE kind = 'concluiu' AND e.campaign_id IN (SELECT id FROM campaigns WHERE formato = 'video' OR media_id IN (SELECT id FROM media WHERE kind = 'video')))::int AS videos_concluidos,
           COALESCE(AVG(pct) FILTER (WHERE kind IN ('fechou','concluiu') AND pct IS NOT NULL
             AND e.campaign_id IN (SELECT id FROM campaigns WHERE formato = 'video' OR media_id IN (SELECT id FROM media WHERE kind = 'video'))), 0)::float8 AS pct_medio_video
      FROM campaign_events e WHERE ${f}`;
  const por_campanha = await sql`
    SELECT c.id, c.title, c.tipo, c.formato, c.status, s.name AS patrocinador,
           COUNT(*) FILTER (WHERE e.kind = 'exibicao')::int AS exibicoes, COUNT(DISTINCT e.user_id) FILTER (WHERE e.kind = 'exibicao')::int AS unicos,
           COUNT(*) FILTER (WHERE e.kind = 'clique')::int AS cliques, COUNT(*) FILTER (WHERE e.kind = 'concluiu')::int AS concluidos,
           COUNT(*) FILTER (WHERE e.kind = 'fechou')::int AS fechados, COALESCE(AVG(e.ms) FILTER (WHERE e.kind IN ('fechou','concluiu')), 0)::float8 AS ms_medio
      FROM campaign_events e JOIN campaigns c ON c.id = e.campaign_id LEFT JOIN sponsors s ON s.id = c.sponsor_id
     WHERE ${f} GROUP BY c.id, s.name ORDER BY COUNT(*) FILTER (WHERE e.kind = 'clique') DESC, COUNT(*) FILTER (WHERE e.kind = 'exibicao') DESC LIMIT 100`;
  const links = await sql`SELECT e.link, COUNT(*)::int AS cliques FROM campaign_events e WHERE ${f} AND e.kind = 'clique' AND e.link IS NOT NULL
                          GROUP BY e.link ORDER BY cliques DESC LIMIT 15`;
  const categorias = await sql`SELECT COALESCE(e.painel, 'outros') AS categoria, COUNT(*) FILTER (WHERE e.kind = 'exibicao')::int AS exibicoes,
                                      COUNT(DISTINCT e.user_id) FILTER (WHERE e.kind = 'exibicao')::int AS unicos, COUNT(*) FILTER (WHERE e.kind = 'clique')::int AS cliques
                                 FROM campaign_events e WHERE ${f} GROUP BY 1 ORDER BY 2 DESC`;
  const dias = await sql`SELECT to_char(e.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia, COUNT(*) FILTER (WHERE e.kind = 'exibicao')::int AS exibicoes,
                                COUNT(*) FILTER (WHERE e.kind = 'clique')::int AS cliques FROM campaign_events e WHERE ${f} GROUP BY 1 ORDER BY 1`;
  const horas = await sql`SELECT EXTRACT(dow FROM e.created_at AT TIME ZONE 'America/Sao_Paulo')::int AS dow, EXTRACT(hour FROM e.created_at AT TIME ZONE 'America/Sao_Paulo')::int AS hora,
                                 COUNT(*)::int AS exibicoes FROM campaign_events e WHERE ${f} AND e.kind = 'exibicao' GROUP BY 1, 2`;
  const dispositivos = await sql`SELECT COALESCE(device, 'desconhecido') AS device, COUNT(*)::int AS exibicoes FROM campaign_events e WHERE ${f} AND e.kind = 'exibicao' GROUP BY 1 ORDER BY 2 DESC`;
  return {
    de: from, ate: to,
    totais: { ...t, ctr: pct(t.cliques, t.exibicoes), tempo_medio_s: Math.round(t.ms_medio / 100) / 10, conclusao_video_pct: pct(t.videos_concluidos, t.exib_video),
              pct_medio_video: Math.round(t.pct_medio_video) },
    por_campanha: por_campanha.map((c: any) => ({ ...c, ctr: pct(c.cliques, c.exibicoes), tempo_medio_s: Math.round(c.ms_medio / 100) / 10 })),
    links, categorias, dias, horas, dispositivos,
  };
}
function period(ctx: Ctx) {
  const de = ctx.query.get('de'), ate = ctx.query.get('ate');
  const to = ate ? new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 86_400_000) : new Date(Date.now() + 60_000);
  const from = de ? new Date(`${de}T00:00:00-03:00`) : new Date(to.getTime() - 30 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw badRequest('Período inválido');
  return { from: from.toISOString(), to: to.toISOString() };
}
const SEG_LABEL: Record<string, string> = { ...SEGMENTOS, administracao: 'Administração', outros: 'Outros' };
const csvCell = (x: unknown) => { const s = String(x ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const dBR = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

function reportPdf(m: any, title: string, sub: string) {
  const r = new PdfReport(title, `Gerado em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} · dados agregados, sem dados pessoais`);
  r.heading(title).text(sub, 10, { color: '#555555' }).text(`Período: ${dBR(m.de)} a ${dBR(new Date(new Date(m.ate).getTime() - 1).toISOString())}`, 10, { color: '#555555' }).space();
  const t = m.totais;
  r.stats([['Exibições', fmtN(t.exibicoes)], ['Pessoas alcançadas', fmtN(t.unicos)], ['Cliques', fmtN(t.cliques)], ['Taxa de cliques', `${t.ctr.toLocaleString('pt-BR')}%`],
           ['Tempo médio na tela', `${t.tempo_medio_s.toLocaleString('pt-BR')} s`], ['Vídeos até o fim', fmtN(t.videos_concluidos)], ['Conclusão dos vídeos', `${t.conclusao_video_pct.toLocaleString('pt-BR')}%`],
           ['Anúncios fechados', fmtN(t.fechados)]]);
  if (m.por_campanha.length) {
    r.heading('Campanhas', 12).table(['Campanha', 'Exibições', 'Pessoas', 'Cliques', 'CTR', 'Tempo médio'],
      m.por_campanha.map((c: any) => [c.title, c.exibicoes, c.unicos, c.cliques, `${c.ctr.toLocaleString('pt-BR')}%`, `${c.tempo_medio_s.toLocaleString('pt-BR')} s`]), [5, 1.2, 1.2, 1, 1, 1.3]);
  }
  if (m.dias.length) r.heading('Exibições por dia', 12).bars(m.dias.slice(-31).map((d: any) => ({ label: d.dia.split('-').reverse().slice(0, 2).join('/'), value: d.exibicoes })));
  if (m.categorias.length) r.heading('Alcance por categoria de usuário', 12).table(['Categoria', 'Exibições', 'Pessoas', 'Cliques'],
    m.categorias.map((c: any) => [SEG_LABEL[c.categoria] ?? c.categoria, c.exibicoes, c.unicos, c.cliques]), [4, 1, 1, 1]);
  if (m.links.length) r.heading('Links mais acessados', 12).table(['Link', 'Cliques'], m.links.map((l: any) => [l.link, l.cliques]), [6, 1]);
  r.space(10).text('Valores de exibição e clique contados pelo aplicativo ONOOBI AGRO LOG. O relatório não contém nomes, e-mails ou outros dados pessoais dos usuários.', 8, { color: '#777777' });
  return r.toBytes();
}

export function registerPublicidade(r: Router) {
  // ================================================================== campanhas (administração)
  r.get('/api/pub/resumo', 'user', async (ctx) => {
    pub(ctx);
    const [c] = await sql`SELECT COUNT(*) FILTER (WHERE status = 'ativa')::int AS ativas, COUNT(*) FILTER (WHERE status = 'agendada')::int AS agendadas,
                                 COUNT(*) FILTER (WHERE status = 'rascunho')::int AS rascunhos, COUNT(*) FILTER (WHERE status = 'pausada')::int AS pausadas FROM campaigns`;
    const [e] = await sql`SELECT COUNT(*) FILTER (WHERE kind = 'exibicao')::int AS exibicoes_7d, COUNT(*) FILTER (WHERE kind = 'clique')::int AS cliques_7d
                            FROM campaign_events WHERE created_at > now() - interval '7 days' AND kind <> 'teste'`;
    const [p] = await sql`SELECT COUNT(*)::int AS n FROM push_subscriptions`;
    const contratos = await sql`SELECT id, advertiser, COALESCE(renew_on, ends_on) AS data FROM ad_contracts WHERE payment_status <> 'cancelado'
                                  AND COALESCE(renew_on, ends_on) BETWEEN current_date AND current_date + 15 ORDER BY 3`;
    const [live] = await sql`SELECT id, title FROM broadcasts WHERE live AND live_ended_at IS NULL ORDER BY live_started_at DESC LIMIT 1`;
    return { campanhas: c, ...e, assinaturas_push: p.n, contratos_vencendo: contratos, ao_vivo: live ?? null };
  });

  r.get('/api/pub/campaigns', 'user', async (ctx) => {
    pub(ctx);
    const st = ctx.query.get('status'), tipo = ctx.query.get('tipo'), q = ctx.query.get('q');
    return sql`
      SELECT c.id, c.tipo, c.nivel, c.title, c.status, c.formato, c.prioridade, c.starts_at, c.ends_at, c.published_at, c.ended_at, c.agenda, c.created_at, c.updated_at, c.fixado,
             c.requer_confirmacao, c.push, c.media_id, c.promo->>'tipo' AS promo, s.name AS patrocinador, u.name AS autor,
             (SELECT m.kind FROM media m WHERE m.id = c.media_id) AS media_kind,
             (SELECT COUNT(*) FROM campaign_events e WHERE e.campaign_id = c.id AND e.kind = 'exibicao')::int AS exibicoes,
             (SELECT COUNT(*) FROM campaign_events e WHERE e.campaign_id = c.id AND e.kind = 'clique')::int AS cliques,
             (SELECT COUNT(*) FROM campaign_acks a WHERE a.campaign_id = c.id)::int AS confirmacoes
        FROM campaigns c LEFT JOIN sponsors s ON s.id = c.sponsor_id LEFT JOIN users u ON u.id = c.created_by
       WHERE TRUE ${st ? sql`AND c.status = ${st}` : sql``} ${tipo ? sql`AND c.tipo = ${tipo}` : sql``} ${q ? sql`AND c.title ILIKE ${'%' + q + '%'}` : sql``}
       ORDER BY CASE c.status WHEN 'ativa' THEN 0 WHEN 'agendada' THEN 1 WHEN 'pausada' THEN 2 WHEN 'rascunho' THEN 3 ELSE 4 END, c.prioridade DESC, c.updated_at DESC LIMIT 300`;
  });

  r.get('/api/pub/campaigns/:id', 'user', async (ctx) => {
    pub(ctx);
    const c = await loadCampaign(v.uuid(ctx.params.id, 'campanha'));
    const [preview] = await toDisplay([c]);
    return { ...c, preview };
  });

  r.post('/api/pub/campaigns', 'user', async (ctx) => {
    const user = pub(ctx);
    const d = await parseCampaign(await ctx.body(), user);
    const [c] = await sql`INSERT INTO campaigns ${sql({ ...d, status: 'rascunho', created_by: user.id, updated_by: user.id } as any)} RETURNING id`;
    await audit(user.id, 'criar_campanha', 'campaigns', c.id, null, { title: d.title, tipo: d.tipo, formato: d.formato }, ctx.ip);
    return { id: c.id };
  });

  r.put('/api/pub/campaigns/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'campanha');
    const old = await loadCampaign(id);
    if (['cancelada'].includes(old.status)) throw badRequest('Campanha cancelada não pode ser editada. Duplique para usar de novo.');
    const d = await parseCampaign(await ctx.body(), user);
    if (old.promo?.tipo === 'recompensa' && old.orcamento_onc_cents > 0 && JSON.stringify(old.promo) !== JSON.stringify(d.promo)) {
      throw badRequest('A recompensa em ONC já foi autorizada. Encerre esta campanha e crie outra para mudar a recompensa.');
    }
    const upd: any = {};
    for (const k of CAMPAIGN_FIELDS) upd[k] = (d as any)[k];
    await sql`UPDATE campaigns SET ${sql({ ...upd, updated_by: user.id, updated_at: new Date() } as any)} WHERE id = ${id}`;
    if (old.status === 'ativa') publish('public', { type: 'campanhas', id });
    await audit(user.id, 'editar_campanha', 'campaigns', id, { title: old.title, status: old.status }, { title: d.title }, ctx.ip);
    return { ok: true };
  });

  r.post('/api/pub/campaigns/:id/publicar', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'campanha');
    const b = await ctx.body();
    const c = await loadCampaign(id);
    if (!['rascunho', 'pausada', 'encerrada'].includes(c.status)) throw badRequest(`A campanha está "${c.status}"`);
    if (!c.media_id && !c.body && !c.link_url && !c.narration_id && !(c.extra_media ?? []).length) throw badRequest('Adicione imagem, vídeo, PDF, áudio, texto ou link antes de publicar');
    if (c.formato === 'video') {
      const [m] = c.media_id ? await sql`SELECT kind FROM media WHERE id = ${c.media_id}` : [null];
      const li = c.link_url ? linkInfo(c.link_url) : null;
      if (m?.kind !== 'video' && !(li && !('erro' in li) && (li.embed || li.platform === 'video'))) throw badRequest('O formato "Vídeo publicitário" precisa de um vídeo enviado ou de um link de vídeo incorporável');
    }
    if (c.ends_at && new Date(c.ends_at) <= new Date()) throw badRequest('A data de encerramento já passou');
    let orcamento = Number(c.orcamento_onc_cents);
    if (c.promo?.tipo === 'recompensa' && !orcamento) {
      if (!v.bool(b.autorizo_recompensa)) throw badRequest('Confirme a autorização do orçamento de recompensas em ONC');
      const s = (await allSettings()).publicidade ?? {};
      orcamento = Math.round(Number(c.promo.recompensa_onc) * Number(c.promo.limite) * 100);
      if (orcamento > Number(s.recompensa_max_total_onc ?? 50000) * 100) {
        throw badRequest(`Orçamento de recompensas acima do teto (${fmtN(Number(s.recompensa_max_total_onc ?? 50000))} ONC). Ajuste o limite ou o valor, ou o teto em Configurações.`);
      }
    }
    const status = c.starts_at && new Date(c.starts_at) > new Date() ? 'agendada' : 'ativa';
    const [row] = await sql`UPDATE campaigns SET status = ${status}, published_at = COALESCE(published_at, now()), ended_at = NULL, orcamento_onc_cents = ${orcamento},
                                    updated_by = ${user.id}, updated_at = now() WHERE id = ${id} RETURNING *`;
    if (status === 'ativa') await onActivated(row);
    await audit(user.id, 'publicar_campanha', 'campaigns', id, { status: c.status }, { status, orcamento_onc_cents: orcamento }, ctx.ip);
    return { ok: true, status };
  });

  const setStatus = (path: string, to: string, from: string[], action: string) =>
    r.post(`/api/pub/campaigns/:id/${path}`, 'user', async (ctx) => {
      const user = pub(ctx);
      const id = v.uuid(ctx.params.id, 'campanha');
      const c = await loadCampaign(id);
      if (!from.includes(c.status)) throw badRequest(`Não dá para ${action} uma campanha "${c.status}"`);
      const next = to === 'retomar' ? (c.starts_at && new Date(c.starts_at) > new Date() ? 'agendada' : 'ativa') : to;
      const [row] = await sql`UPDATE campaigns SET status = ${next}, ended_at = ${['encerrada', 'cancelada'].includes(next) ? new Date().toISOString() : null}::timestamptz,
                                      updated_by = ${user.id}, updated_at = now() WHERE id = ${id} RETURNING *`;
      if (next === 'ativa') await onActivated(row); else publish('public', { type: 'campanhas', id });
      await audit(user.id, `${path}_campanha`, 'campaigns', id, { status: c.status }, { status: next }, ctx.ip);
      return { ok: true, status: next };
    });
  setStatus('pausar', 'pausada', ['ativa', 'agendada'], 'pausar');
  setStatus('retomar', 'retomar', ['pausada'], 'retomar');
  setStatus('encerrar', 'encerrada', ['ativa', 'agendada', 'pausada'], 'encerrar');
  setStatus('cancelar', 'cancelada', ['rascunho', 'ativa', 'agendada', 'pausada'], 'cancelar');

  r.del('/api/pub/campaigns/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'campanha');
    const c = await loadCampaign(id);
    if (c.promo?.tipo === 'recompensa' && (await sql`SELECT 1 FROM promo_redemptions WHERE campaign_id = ${id} LIMIT 1`).length) {
      throw badRequest('Esta campanha já pagou recompensas em ONC e fica guardada para auditoria. Use "Encerrar".');
    }
    await sql`DELETE FROM campaigns WHERE id = ${id}`;
    publish('public', { type: 'campanhas', id });
    await audit(user.id, 'excluir_campanha', 'campaigns', id, { title: c.title, status: c.status }, null, ctx.ip);
    return { ok: true };
  });

  r.post('/api/pub/campaigns/:id/duplicar', 'user', async (ctx) => {
    const user = pub(ctx);
    const c = await loadCampaign(v.uuid(ctx.params.id, 'campanha'));
    const copy: any = {};
    for (const k of CAMPAIGN_FIELDS) copy[k] = c[k];
    copy.title = `${c.title} (cópia)`.slice(0, 140);
    const [n] = await sql`INSERT INTO campaigns ${sql({ ...copy, status: 'rascunho', created_by: user.id, updated_by: user.id })} RETURNING id`;
    await audit(user.id, 'duplicar_campanha', 'campaigns', n.id, null, { de: c.id }, ctx.ip);
    return { id: n.id };
  });

  // Modo de teste: mostra a campanha agora, só na tela de quem pediu (não conta nas métricas)
  r.post('/api/pub/campaigns/:id/teste', 'user', async (ctx) => {
    const user = pub(ctx);
    const c = await loadCampaign(v.uuid(ctx.params.id, 'campanha'));
    const [d] = await toDisplay([c]);
    publish(`user:${user.id}`, { type: 'campanha_teste', campanha: { ...d, teste: true } });
    return { ok: true, campanha: d };
  });

  r.post('/api/pub/publico/previa', 'user', async (ctx) => {
    pub(ctx);
    const p = parsePublico((await ctx.body()).publico);
    const vs = await allViewers();
    const now = new Date();
    const hit = vs.filter((x) => matchesPublico(p, x, now));
    const porCat: Record<string, number> = {};
    for (const x of hit) porCat[categoryOf(x)] = (porCat[categoryOf(x)] ?? 0) + 1;
    const [push] = hit.length ? await sql`SELECT COUNT(DISTINCT user_id)::int AS n FROM push_subscriptions WHERE user_id IN ${sql(hit.map((x) => x.id))}` : [{ n: 0 }];
    return { total: hit.length, de: vs.length, com_push: push.n, por_categoria: Object.entries(porCat).map(([k, n]) => ({ categoria: k, label: SEG_LABEL[k] ?? k, n })) };
  });

  // Busca de pessoas e empresas para escolher o público
  r.get('/api/pub/alvos', 'user', async (ctx) => {
    pub(ctx);
    const q = `%${(ctx.query.get('q') ?? '').trim()}%`;
    const users = await sql`SELECT u.id, u.name, c.name AS cargo FROM users u LEFT JOIN cargos c ON c.code = u.cargo WHERE u.status = 'ativo' AND u.name ILIKE ${q} ORDER BY u.name LIMIT 20`;
    const orgs = await sql`SELECT id, name, type::text AS type FROM organizations WHERE NOT is_npc AND name ILIKE ${q} ORDER BY name LIMIT 20`;
    return { usuarios: users, empresas: orgs };
  });

  // Confirmação de leitura: quem viu e quem confirmou (uso interno da administração)
  r.get('/api/pub/campaigns/:id/leitura', 'user', async (ctx) => {
    pub(ctx);
    const c = await loadCampaign(v.uuid(ctx.params.id, 'campanha'));
    const ids = await audienceIds(c.publico);
    const rows = ids.length ? await sql`
      SELECT u.id, u.name, cg.name AS cargo,
             (SELECT MIN(e.created_at) FROM campaign_events e WHERE e.campaign_id = ${c.id} AND e.user_id = u.id AND e.kind IN ('exibicao','central')) AS viu_em,
             (SELECT a.confirmed_at FROM campaign_acks a WHERE a.campaign_id = ${c.id} AND a.user_id = u.id) AS confirmou_em
        FROM users u LEFT JOIN cargos cg ON cg.code = u.cargo WHERE u.id IN ${sql(ids)} ORDER BY confirmou_em NULLS LAST, viu_em NULLS LAST, u.name` : [];
    return { title: c.title, requer_confirmacao: c.requer_confirmacao, publico: rows.length, viram: rows.filter((x: any) => x.viu_em).length,
             confirmaram: rows.filter((x: any) => x.confirmou_em).length, pessoas: rows };
  });

  // Sorteio: participantes e escolha dos ganhadores (aleatório criptográfico, registrado na auditoria)
  r.get('/api/pub/campaigns/:id/participantes', 'user', async (ctx) => {
    pub(ctx);
    const id = v.uuid(ctx.params.id, 'campanha');
    return sql`SELECT p.id, p.kind, p.winner, p.created_at, p.reward_cents::float8, u.name FROM promo_redemptions p JOIN users u ON u.id = p.user_id
                WHERE p.campaign_id = ${id} ORDER BY p.winner DESC, p.created_at`;
  });
  r.post('/api/pub/campaigns/:id/sortear', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'campanha');
    const n = v.int(Number((await ctx.body()).ganhadores ?? 1), 'ganhadores', 1, 100);
    const c = await loadCampaign(id);
    if (c.promo?.tipo !== 'sorteio') throw badRequest('Esta campanha não é um sorteio');
    const winners = await sql.begin(async (tx) => {
      await tx`SELECT id FROM campaigns WHERE id = ${id} FOR UPDATE`;
      const pool = await tx`SELECT id, user_id FROM promo_redemptions WHERE campaign_id = ${id} AND kind = 'sorteio' AND NOT winner`;
      if (!pool.length) throw badRequest('Ninguém participando (ou todos já foram sorteados)');
      const chosen: any[] = [];
      const left = [...pool];
      while (chosen.length < n && left.length) {
        const r32 = crypto.getRandomValues(new Uint32Array(1))[0];
        chosen.push(left.splice(r32 % left.length, 1)[0]);
      }
      await tx`UPDATE promo_redemptions SET winner = true WHERE id IN ${tx(chosen.map((x) => x.id))}`;
      return chosen;
    });
    for (const w of winners) {
      await notify({ userId: w.user_id, kind: 'sorteio_ganhador', severity: 'sucesso', title: `Você foi sorteado(a): ${c.title}`, body: 'A organização vai entrar em contato com as instruções.', link: `/novidades/${id}` });
    }
    const names = await sql`SELECT name FROM users WHERE id IN ${sql(winners.map((w: any) => w.user_id))}`;
    await audit(user.id, 'sorteio', 'campaigns', id, null, { ganhadores: winners.map((w: any) => w.user_id), total_participantes: (await sql`SELECT COUNT(*)::int AS n FROM promo_redemptions WHERE campaign_id = ${id} AND kind = 'sorteio'`)[0].n }, ctx.ip);
    return { ganhadores: names.map((x: any) => x.name) };
  });

  // ================================================================== métricas e relatórios
  r.get('/api/pub/metricas', 'user', async (ctx) => {
    pub(ctx);
    const { from, to } = period(ctx);
    return metrics(from, to, v.optUuid(ctx.query.get('campanha'), 'campanha'), v.optUuid(ctx.query.get('patrocinador'), 'patrocinador'));
  });
  r.get('/api/pub/metricas.csv', 'user', async (ctx) => {
    pub(ctx);
    const { from, to } = period(ctx);
    const m = await metrics(from, to, v.optUuid(ctx.query.get('campanha'), 'campanha'), v.optUuid(ctx.query.get('patrocinador'), 'patrocinador'));
    const lines = [['campanha', 'tipo', 'formato', 'status', 'patrocinador', 'exibicoes', 'pessoas', 'cliques', 'ctr_pct', 'tempo_medio_s', 'videos_concluidos', 'fechados'].join(';')];
    for (const c of m.por_campanha) lines.push([c.title, c.tipo, c.formato, c.status, c.patrocinador ?? '', c.exibicoes, c.unicos, c.cliques, String(c.ctr).replace('.', ','), String(c.tempo_medio_s).replace('.', ','), c.concluidos, c.fechados].map(csvCell).join(';'));
    lines.push('', ['dia', 'exibicoes', 'cliques'].join(';'), ...m.dias.map((d: any) => [d.dia, d.exibicoes, d.cliques].join(';')));
    lines.push('', ['categoria', 'exibicoes', 'pessoas', 'cliques'].join(';'), ...m.categorias.map((c: any) => [SEG_LABEL[c.categoria] ?? c.categoria, c.exibicoes, c.unicos, c.cliques].map(csvCell).join(';')));
    return new Response('﻿' + lines.join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="publicidade-${from.slice(0, 10)}-${to.slice(0, 10)}.csv"` } });
  });
  r.get('/api/pub/metricas.pdf', 'user', async (ctx) => {
    pub(ctx);
    const { from, to } = period(ctx);
    const cid = v.optUuid(ctx.query.get('campanha'), 'campanha'), sid = v.optUuid(ctx.query.get('patrocinador'), 'patrocinador');
    const m = await metrics(from, to, cid, sid);
    let title = 'Relatório de publicidade', sub = 'Todas as campanhas';
    if (cid) { const c = await loadCampaign(cid); title = 'Relatório da campanha'; sub = c.title; }
    if (sid) { const [s] = await sql`SELECT name FROM sponsors WHERE id = ${sid}`; title = 'Relatório para o patrocinador'; sub = s?.name ?? ''; }
    return new Response(reportPdf(m, title, sub), { headers: { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="relatorio-publicidade-${from.slice(0, 10)}.pdf"` } });
  });

  // ================================================================== patrocinadores
  const sponsorPublic = async (onlyActive: boolean, id: string | null = null) => {
    const rows = await sql`
      SELECT s.*, t.name AS tier_name, t.sort AS tier_sort, t.cor AS tier_cor FROM sponsors s JOIN sponsor_tiers t ON t.code = s.tier
       WHERE TRUE ${onlyActive ? sql`AND s.active AND (s.starts_on IS NULL OR s.starts_on <= current_date) AND (s.ends_on IS NULL OR s.ends_on >= current_date)` : sql``}
             ${id ? sql`AND s.id = ${id}` : sql``}
       ORDER BY t.sort, s.sort, s.name`;
    const mids = rows.flatMap((s: any) => [s.logo_id, s.banner_id, s.video_id, s.catalog_id, ...(s.gallery ?? [])]).filter(Boolean);
    const media = mids.length ? await sql`SELECT m.id, m.kind, m.duration_s::float8, (SELECT COALESCE(json_agg('/media/' || p.id ORDER BY p.page_no), '[]') FROM media p WHERE p.parent_id = m.id AND p.role = 'pagina') AS paginas,
                                                 (SELECT '/media/' || p.id FROM media p WHERE p.parent_id = m.id AND p.role = 'poster' LIMIT 1) AS poster
                                            FROM media m WHERE m.id IN ${sql(mids)}` : [];
    const mm = new Map(media.map((m: any) => [m.id, { ...m, url: `/media/${m.id}` }]));
    const camps = rows.length ? await sql`SELECT id, title, sponsor_id, formato FROM campaigns WHERE sponsor_id IN ${sql(rows.map((s: any) => s.id))} AND status IN ('ativa','encerrada') AND na_central
                                           ORDER BY published_at DESC NULLS LAST LIMIT 200` : [];
    return rows.map((s: any) => ({
      id: s.id, name: s.name, tier: s.tier, tier_name: s.tier_name, tier_cor: s.tier_cor, description: s.description, sort: s.sort, active: s.active,
      starts_on: s.starts_on, ends_on: s.ends_on, logo: mm.get(s.logo_id) ?? null, banner: mm.get(s.banner_id) ?? null, video: mm.get(s.video_id) ?? null,
      video_link: s.video_url ? linkInfo(s.video_url) : null, catalogo: mm.get(s.catalog_id) ?? null, galeria: (s.gallery ?? []).map((g: string) => mm.get(g)).filter(Boolean),
      instagram: s.instagram ? instagramLink(s.instagram) : null, whatsapp: s.whatsapp ? whatsappLink(s.whatsapp, `Olá! Vim pelo ONOOBI AGRO LOG.`) : null, site: s.site,
      cupom: s.cupom, cupom_texto: s.cupom_texto, campanhas: camps.filter((c: any) => c.sponsor_id === s.id),
      ids: { logo_id: s.logo_id, banner_id: s.banner_id, video_id: s.video_id, catalog_id: s.catalog_id, gallery: s.gallery, video_url: s.video_url, instagram_raw: s.instagram, whatsapp_raw: s.whatsapp, marca_autorizada: s.marca_autorizada },
    }));
  };
  r.get('/api/patrocinadores', 'user', async () => {
    const tiers = await sql`SELECT code, name, sort, cor FROM sponsor_tiers ORDER BY sort`;
    const list = (await sponsorPublic(true)).map(({ ids, ...s }: any) => s);
    return { tiers, patrocinadores: list };
  });
  r.get('/api/pub/sponsors', 'user', async (ctx) => {
    pub(ctx);
    return { tiers: await sql`SELECT code, name, sort, cor FROM sponsor_tiers ORDER BY sort`, patrocinadores: await sponsorPublic(false) };
  });
  const parseSponsor = async (b: any) => {
    const ids: any = {};
    for (const [k, kinds] of [['logo_id', ['imagem']], ['banner_id', ['imagem']], ['video_id', ['video']], ['catalog_id', ['pdf']]] as [string, string[]][]) {
      ids[k] = v.optUuid(b[k], k);
      await mediaOf(ids[k], kinds, k === 'logo_id' ? 'logomarca' : k === 'banner_id' ? 'banner' : k === 'video_id' ? 'vídeo institucional' : 'catálogo');
    }
    const gallery = uuids(b.gallery, 'galeria', 20);
    for (const g of gallery) await mediaOf(g, ['imagem'], 'galeria');
    if ((ids.logo_id || ids.banner_id || gallery.length) && !v.bool(b.marca_autorizada)) throw badRequest('Confirme que o patrocinador autorizou o uso da marca e das imagens.');
    const tier = v.str(b.tier ?? 'parceiro', 'categoria', 2, 30);
    if (!(await sql`SELECT 1 FROM sponsor_tiers WHERE code = ${tier}`).length) throw badRequest('Categoria de patrocínio não encontrada');
    let video_url: string | null = null, site: string | null = null;
    if (b.video_url) { const li = linkInfo(b.video_url); if ('erro' in li) throw badRequest(`Vídeo: ${li.erro}`); video_url = li.url; }
    if (b.site) { const li = linkInfo(b.site); if ('erro' in li) throw badRequest(`Site: ${li.erro}`); site = li.url; }
    const instagram = v.optStr(b.instagram, 'Instagram', 200);
    if (instagram && !instagramLink(instagram)) throw badRequest('Instagram: use @perfil ou o link https://instagram.com/…');
    const whatsapp = v.optStr(b.whatsapp, 'WhatsApp', 40);
    if (whatsapp && !whatsappLink(whatsapp)) throw badRequest('WhatsApp: informe o número com DDI e DDD (ex.: 55 11 91234-5678)');
    const starts_on = b.starts_on ? String(b.starts_on).slice(0, 10) : null, ends_on = b.ends_on ? String(b.ends_on).slice(0, 10) : null;
    if (starts_on && ends_on && ends_on < starts_on) throw badRequest('O fim do patrocínio precisa ser depois do início');
    return { name: v.str(b.name, 'nome comercial', 2, 80), tier, description: v.optStr(b.description, 'descrição', 2000), ...ids, gallery, video_url, site, instagram, whatsapp,
             cupom: v.optStr(b.cupom, 'cupom', 60), cupom_texto: v.optStr(b.cupom_texto, 'texto do cupom', 200), starts_on, ends_on,
             active: b.active == null ? true : v.bool(b.active), marca_autorizada: v.bool(b.marca_autorizada) };
  };
  r.post('/api/pub/sponsors', 'user', async (ctx) => {
    const user = pub(ctx);
    const d = await parseSponsor(await ctx.body());
    const [{ s }] = await sql`SELECT COALESCE(MAX(sort), 0) + 10 AS s FROM sponsors`;
    const [row] = await sql`INSERT INTO sponsors ${sql({ ...d, sort: s, created_by: user.id } as any)} RETURNING id`;
    await audit(user.id, 'criar_patrocinador', 'sponsors', row.id, null, { name: d.name, tier: d.tier }, ctx.ip);
    return { id: row.id };
  });
  r.put('/api/pub/sponsors/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'patrocinador');
    const d = await parseSponsor(await ctx.body());
    const [row] = await sql`UPDATE sponsors SET ${sql({ ...d, updated_at: new Date() } as any)} WHERE id = ${id} RETURNING id`;
    if (!row) throw notFound('Patrocinador não encontrado');
    await audit(user.id, 'editar_patrocinador', 'sponsors', id, null, { name: d.name }, ctx.ip);
    return { ok: true };
  });
  r.del('/api/pub/sponsors/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'patrocinador');
    await sql`DELETE FROM sponsors WHERE id = ${id}`;
    await audit(user.id, 'excluir_patrocinador', 'sponsors', id, null, null, ctx.ip);
    return { ok: true };
  });
  r.put('/api/pub/sponsors-ordem', 'user', async (ctx) => {
    const user = pub(ctx);
    const ids = uuids((await ctx.body()).ids, 'patrocinador', 500);
    await sql.begin(async (tx) => { for (let i = 0; i < ids.length; i++) await tx`UPDATE sponsors SET sort = ${(i + 1) * 10} WHERE id = ${ids[i]}`; });
    await audit(user.id, 'ordenar_patrocinadores', 'sponsors', null, null, { ids }, ctx.ip);
    return { ok: true };
  });
  r.post('/api/pub/tiers', 'user', async (ctx) => {
    const user = pub(ctx);
    const b = await ctx.body();
    const name = v.str(b.name, 'nome da categoria', 2, 60);
    const code = String(b.code ?? name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
    if (code.length < 2) throw badRequest('Nome da categoria inválido');
    await sql`INSERT INTO sponsor_tiers (code, name, sort, cor) VALUES (${code}, ${name}, ${v.int(Number(b.sort ?? 10), 'ordem', 1, 999)}, ${hex(b.cor, 'cor', '#2e7d32')})
              ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort, cor = EXCLUDED.cor`;
    await audit(user.id, 'categoria_patrocinio', 'sponsor_tiers', null, null, { code, name }, ctx.ip);
    return { code };
  });
  r.del('/api/pub/tiers/:code', 'user', async (ctx) => {
    const user = pub(ctx);
    const code = v.str(ctx.params.code, 'categoria', 2, 30);
    if ((await sql`SELECT 1 FROM sponsors WHERE tier = ${code} LIMIT 1`).length) throw badRequest('Há patrocinadores nesta categoria. Mude-os de categoria antes.');
    await sql`DELETE FROM sponsor_tiers WHERE code = ${code}`;
    await audit(user.id, 'excluir_categoria_patrocinio', 'sponsor_tiers', null, { code }, null, ctx.ip);
    return { ok: true };
  });

  // ================================================================== contratos comerciais (valores reais; não usam ONC)
  r.get('/api/pub/contracts', 'user', async (ctx) => {
    pub(ctx);
    return sql`
      SELECT k.*, k.value_cents::float8 AS value_cents, s.name AS patrocinador,
             (SELECT COUNT(*) FROM campaigns c WHERE c.contract_id = k.id)::int AS campanhas,
             (SELECT COUNT(*) FROM campaign_events e JOIN campaigns c ON c.id = e.campaign_id WHERE c.contract_id = k.id AND e.kind = 'exibicao')::int AS exibicoes_entregues,
             COALESCE(k.renew_on, k.ends_on) - current_date AS dias_para_vencer
        FROM ad_contracts k LEFT JOIN sponsors s ON s.id = k.sponsor_id ORDER BY (k.payment_status = 'cancelado'), COALESCE(k.renew_on, k.ends_on) NULLS LAST, k.created_at DESC`;
  });
  const parseContract = async (b: any) => {
    const sponsor_id = v.optUuid(b.sponsor_id, 'patrocinador');
    const contract_pdf_id = v.optUuid(b.contract_pdf_id, 'contrato em PDF');
    await mediaOf(contract_pdf_id, ['pdf'], 'contrato');
    const day = (x: unknown) => (x ? String(x).slice(0, 10) : null);
    const d = { advertiser: v.str(b.advertiser, 'anunciante', 2, 120), sponsor_id, responsible: v.optStr(b.responsible, 'responsável', 120), contact: v.optStr(b.contact, 'contato', 200),
      value_cents: Math.round(v.num(b.value ?? 0, 'valor contratado', 0, 1e10) * 100), currency: v.oneOf(b.currency ?? 'BRL', 'moeda', ['BRL', 'USD', 'EUR'] as const),
      payment_method: v.optStr(b.payment_method, 'forma de pagamento', 60), payment_status: v.oneOf(b.payment_status ?? 'pendente', 'status do pagamento', ['pendente', 'pago', 'parcial', 'atrasado', 'cancelado'] as const),
      starts_on: day(b.starts_on), ends_on: day(b.ends_on), renew_on: day(b.renew_on), campaigns_qty: optInt(b.campaigns_qty, 'quantidade de campanhas', 0, 10000),
      impressions_qty: optInt(b.impressions_qty, 'exibições contratadas', 0, 1e9), placement: v.optStr(b.placement, 'posicionamento', 200), contract_pdf_id, notes: v.optStr(b.notes, 'observações', 2000) };
    if (d.starts_on && d.ends_on && d.ends_on < d.starts_on) throw badRequest('O fim do contrato precisa ser depois do início');
    return d;
  };
  r.post('/api/pub/contracts', 'user', async (ctx) => {
    const user = pub(ctx);
    const d = await parseContract(await ctx.body());
    const [row] = await sql`INSERT INTO ad_contracts ${sql({ ...d, created_by: user.id } as any)} RETURNING id`;
    await audit(user.id, 'criar_contrato_publicidade', 'ad_contracts', row.id, null, { advertiser: d.advertiser, value_cents: d.value_cents, currency: d.currency }, ctx.ip);
    return { id: row.id };
  });
  r.put('/api/pub/contracts/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'contrato');
    const d = await parseContract(await ctx.body());
    const [old] = await sql`SELECT payment_status, value_cents::float8 FROM ad_contracts WHERE id = ${id}`;
    if (!old) throw notFound('Contrato não encontrado');
    await sql`UPDATE ad_contracts SET ${sql({ ...d, updated_at: new Date() } as any)} WHERE id = ${id}`;
    await audit(user.id, 'editar_contrato_publicidade', 'ad_contracts', id, old, { payment_status: d.payment_status, value_cents: d.value_cents }, ctx.ip);
    return { ok: true };
  });
  r.del('/api/pub/contracts/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'contrato');
    await sql`DELETE FROM ad_contracts WHERE id = ${id}`;
    await audit(user.id, 'excluir_contrato_publicidade', 'ad_contracts', id, null, null, ctx.ip);
    return { ok: true };
  });

  // ================================================================== central de notificações
  r.get('/api/pub/notices', 'user', async (ctx) => {
    pub(ctx);
    return sql`SELECT n.*, u.name AS autor FROM admin_notices n LEFT JOIN users u ON u.id = n.created_by ORDER BY n.created_at DESC LIMIT 100`;
  });
  r.post('/api/pub/notices', 'user', async (ctx) => {
    const user = pub(ctx);
    const b = await ctx.body();
    const image_id = v.optUuid(b.image_id, 'imagem');
    await mediaOf(image_id, ['imagem'], 'imagem');
    let link: string | null = null;
    if (b.link) {
      if (String(b.link).startsWith('/')) { if (!/^\/[a-z0-9/_-]{1,80}$/i.test(b.link)) throw badRequest('Link interno inválido'); link = b.link; }
      else { const li = linkInfo(b.link); if ('erro' in li) throw badRequest(li.erro); link = li.url; }
    }
    const publico = parsePublico(b.publico);
    const d = { title: v.str(b.title, 'título', 2, 140), body: v.optStr(b.body, 'descrição', 1000), image_id, link, button: v.optStr(b.button, 'texto do botão', 40), publico, push: v.bool(b.push) };
    const ids = await audienceIds(publico);
    const [row] = await sql`INSERT INTO admin_notices ${sql({ ...d, recipients: ids.length, created_by: user.id } as any)} RETURNING id`;
    for (const uid of ids) {
      await notify({ userId: uid, kind: 'aviso_admin', title: d.title, body: d.body ?? '', link: link && link.startsWith('/') ? link : `/novidades`,
                     data: { imagem: image_id ? `/media/${image_id}` : null, url: link, botao: d.button }, dedupeKey: `aviso:${row.id}:${uid}` });
    }
    let push = { enviados: 0, falhas: 0, removidos: 0 };
    if (d.push) {
      push = await sendPush(ids, { title: d.title, body: d.body ?? '', url: link && link.startsWith('/') ? `#${link}` : '#/notificacoes', image: image_id ? `/media/${image_id}` : undefined, tag: `aviso-${row.id}` });
      await sql`UPDATE admin_notices SET push_sent = ${push.enviados} WHERE id = ${row.id}`;
    }
    await audit(user.id, 'enviar_notificacao', 'admin_notices', row.id, null, { title: d.title, recipients: ids.length, push: push.enviados }, ctx.ip);
    return { id: row.id, destinatarios: ids.length, push };
  });

  // ================================================================== Web Push
  r.get('/api/push/chave', 'user', async () => ({ public_key: (await vapidKeys()).publicKey }));
  r.post('/api/push/assinar', 'user', async (ctx) => {
    const b = await ctx.body();
    const endpoint = v.str(b.endpoint, 'endereço', 10, 1000);
    if (!validPushEndpoint(endpoint)) throw badRequest('Serviço de notificação do navegador não reconhecido');
    const p256dh = v.str(b.keys?.p256dh, 'chave', 40, 200), auth = v.str(b.keys?.auth, 'chave', 10, 100);
    await sql`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES (${ctx.user!.id}, ${endpoint}, ${p256dh}, ${auth}, ${(ctx.req.headers.get('user-agent') ?? '').slice(0, 300)})
              ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, fail_count = 0`;
    return { ok: true };
  });
  r.post('/api/push/cancelar', 'user', async (ctx) => {
    const b = await ctx.body();
    await sql`DELETE FROM push_subscriptions WHERE user_id = ${ctx.user!.id} AND endpoint = ${String(b.endpoint ?? '')}`;
    return { ok: true };
  });
  r.post('/api/push/teste', 'user', async (ctx) => {
    rateLimitUser(ctx.user!.id);
    return sendPush([ctx.user!.id], { title: 'ONOOBI AGRO LOG', body: 'As notificações estão funcionando neste aparelho. ✅', url: '#/novidades', tag: 'teste' });
  });

  // ================================================================== app do usuário: fila, eventos, central de novidades
  r.get('/api/ads/fila', 'user', async (ctx) => userQueue(ctx.user!.id));

  r.post('/api/ads/:id/evento', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campanha');
    const b = await ctx.body();
    const kind = v.oneOf(b.kind, 'evento', ['exibicao', 'clique', 'fechou', 'concluiu', 'central', 'teste'] as const);
    const vw = await viewer(ctx.user!.id);
    const [c] = await sql`SELECT id, status, publico FROM campaigns WHERE id = ${id}`;
    if (!c) throw notFound('Campanha não encontrada');
    const isStaff = !!ctx.user!.is_admin || ctx.user!.painel === 'marketing';
    if (kind !== 'teste' && (!vw || (!matchesPublico(c.publico, vw) && !isStaff))) throw forbidden('Campanha não destinada a você');
    let link: string | null = null;
    if (kind === 'clique' && b.link) { const li = linkInfo(String(b.link)); link = 'erro' in li ? String(b.link).slice(0, 200) : li.url; }
    await sql`INSERT INTO campaign_events (campaign_id, user_id, kind, ms, pct, link, device, painel)
              VALUES (${id}, ${ctx.user!.id}, ${b.teste ? 'teste' : kind}, ${optInt(b.ms, 'tempo', 0, 86_400_000)}, ${optInt(b.pct == null ? null : Math.round(Number(b.pct)), 'percentual', 0, 100)},
                      ${link}, ${b.device && ['celular', 'tablet', 'computador'].includes(b.device) ? b.device : null}, ${vw ? categoryOf(vw) : null})`;
    return { ok: true };
  });

  r.post('/api/ads/:id/confirmar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campanha');
    const [c] = await sql`SELECT id, requer_confirmacao, publico, title FROM campaigns WHERE id = ${id}`;
    if (!c) throw notFound('Comunicado não encontrado');
    const vw = await viewer(ctx.user!.id);
    if (!vw || !matchesPublico(c.publico, vw)) throw forbidden('Comunicado não destinado a você');
    const [ins] = await sql`INSERT INTO campaign_acks (campaign_id, user_id) VALUES (${id}, ${ctx.user!.id}) ON CONFLICT DO NOTHING RETURNING confirmed_at`;
    if (ins) await sql`INSERT INTO campaign_events (campaign_id, user_id, kind, painel) VALUES (${id}, ${ctx.user!.id}, 'confirmou', ${categoryOf(vw)})`;
    publish('staff', { type: 'leitura', campaign_id: id });
    return { ok: true };
  });

  // Resgatar cupom/código/benefício/recompensa ou participar de sorteio
  r.post('/api/ads/:id/resgatar', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'campanha');
    const uid = ctx.user!.id;
    const vw = await viewer(uid);
    const res = await sql.begin(async (tx) => {
      const [c] = await tx`SELECT * FROM campaigns WHERE id = ${id} FOR UPDATE`;
      if (!c || !c.promo?.tipo) throw notFound('Promoção não encontrada');
      if (!vw || !matchesPublico(c.publico, vw)) throw forbidden('Promoção não destinada a você');
      if (c.status !== 'ativa') throw badRequest('Esta promoção não está ativa');
      const p = c.promo;
      if (p.validade && new Date(p.validade) < new Date()) throw badRequest('Promoção vencida');
      const kind = p.tipo === 'sorteio' || p.tipo === 'participacao' ? 'sorteio' : p.tipo === 'recompensa' ? 'recompensa' : 'cupom';
      const [mine] = await tx`SELECT kind, reward_cents::float8, winner, created_at FROM promo_redemptions WHERE campaign_id = ${id} AND user_id = ${uid}`;
      if (mine) return { ja: true, kind, codigo: kind === 'cupom' ? p.codigo : null, ...mine };
      const [{ n }] = await tx`SELECT COUNT(*)::int AS n FROM promo_redemptions WHERE campaign_id = ${id}`;
      if (p.limite && n >= p.limite) throw conflict('Limite de resgates atingido');
      let reward: number | null = null;
      if (kind === 'recompensa') {
        reward = Math.round(Number(p.recompensa_onc) * 100);
        const [{ pago }] = await tx`SELECT COALESCE(SUM(reward_cents), 0)::float8 AS pago FROM promo_redemptions WHERE campaign_id = ${id}`;
        if (pago + reward > Number(c.orcamento_onc_cents)) throw conflict('O orçamento de recompensas desta campanha acabou');
        await tx`SELECT onc_transfer(system_account('emissao'), user_wallet(${uid}), ${reward}::bigint, 'recompensa_promocional', ${`Recompensa: ${c.title}`},
                 ${`promo:${id}:${uid}`}, 'campaign', ${id}, ${uid})`;
      }
      await tx`INSERT INTO promo_redemptions (campaign_id, user_id, kind, reward_cents) VALUES (${id}, ${uid}, ${kind}, ${reward})`;
      await tx`INSERT INTO campaign_events (campaign_id, user_id, kind, painel, link) VALUES (${id}, ${uid}, 'clique', ${categoryOf(vw)}, ${`promo:${kind}`})`;
      return { ja: false, kind, codigo: kind === 'cupom' ? p.codigo : null, reward_cents: reward, title: c.title };
    });
    if (!res.ja) await audit(uid, `promo_${res.kind}`, 'campaigns', id, null, { reward_cents: res.reward_cents ?? null }, ctx.ip);
    return res;
  });

  r.get('/api/novidades', 'user', async (ctx) => {
    const uid = ctx.user!.id;
    const vw = await viewer(uid);
    if (!vw) return { itens: [] };
    const rows = await sql`SELECT * FROM campaigns WHERE na_central AND status IN ('ativa','encerrada') AND (published_at IS NOT NULL)
                            ORDER BY fixado DESC, published_at DESC LIMIT 200`;
    const now = new Date();
    const mine = rows.filter((c: any) => matchesPublico(c.publico, vw, now));
    const ids = mine.map((c: any) => c.id);
    const acks = new Set<string>(ids.length ? (await sql`SELECT campaign_id FROM campaign_acks WHERE user_id = ${uid} AND campaign_id IN ${sql(ids)}`).map((r: any) => r.campaign_id) : []);
    const red = new Map<string, any>(ids.length ? (await sql`SELECT campaign_id, kind, winner, reward_cents::float8, created_at FROM promo_redemptions WHERE user_id = ${uid} AND campaign_id IN ${sql(ids)}`)
      .map((r: any) => [r.campaign_id, r]) : []);
    const itens = await toDisplay(mine, { userId: uid, confirmed: acks, redeemed: red });
    // o código do cupom só aparece para quem resgatou
    for (const it of itens) if (it.promo?.meu && it.promo.tipo !== 'sorteio' && it.promo.tipo !== 'participacao') it.promo.meu.codigo = mine.find((c: any) => c.id === it.id)?.promo?.codigo;
    return { itens };
  });
  r.get('/api/novidades/:id', 'user', async (ctx) => {
    const uid = ctx.user!.id;
    const id = v.uuid(ctx.params.id, 'publicação');
    const [c] = await sql`SELECT * FROM campaigns WHERE id = ${id} AND status IN ('ativa','encerrada','pausada')`;
    const vw = await viewer(uid);
    const staff = !!ctx.user!.is_admin || ctx.user!.painel === 'marketing';
    if (!c || !vw || (!matchesPublico(c.publico, vw) && !staff)) throw notFound('Publicação não encontrada');
    const [ack] = await sql`SELECT 1 FROM campaign_acks WHERE campaign_id = ${id} AND user_id = ${uid}`;
    const [red] = await sql`SELECT kind, winner, reward_cents::float8, created_at FROM promo_redemptions WHERE campaign_id = ${id} AND user_id = ${uid}`;
    const [d] = await toDisplay([c], { userId: uid, confirmed: new Set(ack ? [id] : []), redeemed: new Map(red ? [[id, red]] : []) });
    if (d.promo?.meu && ['cupom', 'codigo', 'beneficio'].includes(c.promo.tipo)) d.promo.meu.codigo = c.promo.codigo;
    return d;
  });

  // ================================================================== ONOOBI BROADCAST
  const bcCols = sql`b.id, b.title, b.categoria, b.description, b.media_id, b.image_id, b.captions, b.status, b.publish_at, b.published_at, b.live, b.live_started_at, b.live_ended_at,
                     b.publico, b.notify, b.push, b.created_at, (SELECT m.duration_s::float8 FROM media m WHERE m.id = b.media_id) AS duration_s,
                     (SELECT COUNT(*) FROM broadcast_segments s WHERE s.broadcast_id = b.id)::int AS trechos,
                     (SELECT COALESCE(SUM(s.duration_s), 0)::float8 FROM broadcast_segments s WHERE s.broadcast_id = b.id) AS trechos_s`;
  r.get('/api/pub/broadcasts', 'user', async (ctx) => {
    pub(ctx);
    return sql`SELECT ${bcCols}, (SELECT COUNT(*) FROM broadcast_listens l WHERE l.broadcast_id = b.id)::int AS ouvintes,
                      (SELECT COUNT(*) FROM broadcast_listens l WHERE l.broadcast_id = b.id AND l.completed)::int AS ouviram_tudo
                 FROM broadcasts b ORDER BY b.created_at DESC LIMIT 100`;
  });
  const parseBroadcast = async (b: any) => {
    const media_id = v.optUuid(b.media_id, 'áudio'), image_id = v.optUuid(b.image_id, 'imagem');
    await mediaOf(media_id, ['audio'], 'áudio');
    await mediaOf(image_id, ['imagem'], 'imagem');
    return {
      title: v.str(b.title, 'título', 2, 140), categoria: v.oneOf(b.categoria ?? 'comunicado', 'categoria', ['comunicado', 'boas_vindas', 'evento', 'patrocinador', 'mercado', 'noticias', 'atualizacao', 'boletim'] as const),
      description: v.optStr(b.description, 'descrição', 2000), media_id, image_id, publico: parsePublico(b.publico), notify: b.notify == null ? true : v.bool(b.notify), push: v.bool(b.push),
      publish_at: optIso(b.publish_at, 'data de publicação'),
      captions: Array.isArray(b.captions) ? b.captions.slice(0, 300).map((c: any) => ({ ini: v.num(c.ini, 'legenda', 0, 86400), fim: v.num(c.fim, 'legenda', 0, 86400), texto: v.str(c.texto, 'legenda', 1, 200) })) : [],
    };
  };
  r.post('/api/pub/broadcasts', 'user', async (ctx) => {
    const user = pub(ctx);
    const d = await parseBroadcast(await ctx.body());
    const [row] = await sql`INSERT INTO broadcasts ${sql({ ...d, created_by: user.id } as any)} RETURNING id`;
    await audit(user.id, 'criar_broadcast', 'broadcasts', row.id, null, { title: d.title }, ctx.ip);
    return { id: row.id };
  });
  r.put('/api/pub/broadcasts/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    const d = await parseBroadcast(await ctx.body());
    const [row] = await sql`UPDATE broadcasts SET ${sql(d as any)} WHERE id = ${id} AND NOT live RETURNING id`;
    if (!row) throw notFound('Broadcast não encontrado');
    await audit(user.id, 'editar_broadcast', 'broadcasts', id, null, { title: d.title }, ctx.ip);
    return { ok: true };
  });
  r.post('/api/pub/broadcasts/:id/publicar', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    const [b] = await sql`SELECT * FROM broadcasts WHERE id = ${id}`;
    if (!b) throw notFound('Broadcast não encontrado');
    if (!b.media_id) throw badRequest('Grave ou envie o áudio antes de publicar');
    const scheduled = b.publish_at && new Date(b.publish_at) > new Date();
    const [row] = await sql`UPDATE broadcasts SET status = ${scheduled ? 'agendado' : 'publicado'}, published_at = ${scheduled ? null : new Date().toISOString()}::timestamptz WHERE id = ${id} RETURNING *`;
    if (!scheduled) await onBroadcastPublished(row);
    await audit(user.id, 'publicar_broadcast', 'broadcasts', id, null, { agendado: !!scheduled }, ctx.ip);
    return { ok: true, status: row.status };
  });
  r.post('/api/pub/broadcasts/:id/arquivar', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    await sql`UPDATE broadcasts SET status = 'arquivado', live_ended_at = COALESCE(live_ended_at, CASE WHEN live THEN now() END) WHERE id = ${id}`;
    publish('public', { type: 'broadcast', id });
    await audit(user.id, 'arquivar_broadcast', 'broadcasts', id, null, null, ctx.ip);
    return { ok: true };
  });
  r.del('/api/pub/broadcasts/:id', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    const segs = await sql`SELECT media_id FROM broadcast_segments WHERE broadcast_id = ${id}`;
    await sql`DELETE FROM broadcasts WHERE id = ${id}`;
    if (segs.length) await sql`DELETE FROM media WHERE id IN ${sql(segs.map((s: any) => s.media_id))}`;
    publish('public', { type: 'broadcast', id });
    await audit(user.id, 'excluir_broadcast', 'broadcasts', id, null, null, ctx.ip);
    return { ok: true };
  });
  // Ao vivo: o microfone do administrador é enviado em trechos curtos; os ouvintes recebem o aviso e tocam em sequência
  r.post('/api/pub/broadcasts/ao-vivo', 'user', async (ctx) => {
    const user = pub(ctx);
    const b = await ctx.body();
    const [open] = await sql`SELECT id FROM broadcasts WHERE live AND live_ended_at IS NULL`;
    if (open) throw conflict('Já existe uma transmissão ao vivo. Encerre antes de começar outra.');
    const d = await parseBroadcast({ ...b, media_id: null, publish_at: null });
    const [row] = await sql`INSERT INTO broadcasts ${sql({ ...d, live: true, status: 'publicado', published_at: new Date(), live_started_at: new Date(), created_by: user.id } as any)} RETURNING *`;
    await onBroadcastPublished(row);
    publish('public', { type: 'broadcast_live', id: row.id, title: row.title, on: true });
    await audit(user.id, 'broadcast_ao_vivo', 'broadcasts', row.id, null, { title: row.title }, ctx.ip);
    return { id: row.id };
  });
  r.put('/api/pub/broadcasts/:id/trecho/:seq', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    const seq = v.int(Number(ctx.params.seq), 'trecho', 0, 100000);
    const [b] = await sql`SELECT id, live_ended_at, live FROM broadcasts WHERE id = ${id}`;
    if (!b?.live || b.live_ended_at) throw badRequest('A transmissão não está no ar');
    if (Number(ctx.req.headers.get('content-length') ?? 0) > 1024 * 1024) throw badRequest('Trecho grande demais');
    const data = new Uint8Array(await ctx.req.arrayBuffer());
    if (data.length < 50 || data.length > 1024 * 1024) throw badRequest('Trecho de áudio inválido');
    const mime = (ctx.req.headers.get('content-type') ?? 'audio/webm').split(';')[0].trim().toLowerCase();
    if (!['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac'].includes(mime)) throw badRequest('Formato de áudio não aceito');
    const bad = sniff('audio', data.subarray(0, 32));
    if (bad) throw badRequest(bad);
    const dur = Math.max(0, Math.min(60, Number(ctx.query.get('dur') ?? 0))) || null;
    const mid = await storeBytes(data, { kind: 'audio', mime, role: 'segmento', categoria: 'broadcast', name: `Ao vivo — trecho ${seq}`, created_by: user.id, duration_s: dur, has_audio: true });
    const [ins] = await sql`INSERT INTO broadcast_segments (broadcast_id, seq, media_id, duration_s) VALUES (${id}, ${seq}, ${mid}, ${dur}) ON CONFLICT DO NOTHING RETURNING seq`;
    if (!ins) { await sql`DELETE FROM media WHERE id = ${mid}`; return { ok: true, repetido: true }; }
    publish('public', { type: 'broadcast_trecho', id, seq, url: `/media/${mid}`, dur });
    return { ok: true };
  });
  r.post('/api/pub/broadcasts/:id/encerrar', 'user', async (ctx) => {
    const user = pub(ctx);
    const id = v.uuid(ctx.params.id, 'broadcast');
    const [row] = await sql`UPDATE broadcasts SET live_ended_at = now() WHERE id = ${id} AND live AND live_ended_at IS NULL RETURNING id`;
    if (!row) throw badRequest('Transmissão já encerrada');
    publish('public', { type: 'broadcast_live', id, on: false });
    await audit(user.id, 'broadcast_encerrado', 'broadcasts', id, null, null, ctx.ip);
    return { ok: true };
  });

  r.get('/api/broadcast', 'user', async (ctx) => {
    const vw = await viewer(ctx.user!.id);
    if (!vw) return [];
    const rows = await sql`SELECT ${bcCols}, (SELECT l.completed FROM broadcast_listens l WHERE l.broadcast_id = b.id AND l.user_id = ${ctx.user!.id}) AS ouvido
                             FROM broadcasts b WHERE b.status = 'publicado' ORDER BY COALESCE(b.live_started_at, b.published_at) DESC LIMIT 100`;
    return rows.filter((b: any) => matchesPublico(b.publico, vw)).map(({ publico, notify: _n, push: _p, ...b }: any) => ({
      ...b, audio: b.media_id ? `/media/${b.media_id}` : null, imagem: b.image_id ? `/media/${b.image_id}` : null, ao_vivo: b.live && !b.live_ended_at }));
  });
  r.get('/api/broadcast/:id', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'broadcast');
    const [b] = await sql`SELECT ${bcCols} FROM broadcasts b WHERE b.id = ${id} AND b.status IN ('publicado','arquivado')`;
    const vw = await viewer(ctx.user!.id);
    if (!b || !vw || !matchesPublico(b.publico, vw)) throw notFound('Broadcast não encontrado');
    const segs = await sql`SELECT seq, '/media/' || media_id AS url, duration_s::float8 AS dur FROM broadcast_segments WHERE broadcast_id = ${id} ORDER BY seq`;
    const { publico, notify: _n, push: _p, ...rest } = b;
    return { ...rest, audio: b.media_id ? `/media/${b.media_id}` : null, imagem: b.image_id ? `/media/${b.image_id}` : null, ao_vivo: b.live && !b.live_ended_at, trechos: segs };
  });
  r.post('/api/broadcast/:id/ouvir', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'broadcast');
    const b = await ctx.body();
    const ms = v.int(Math.round(Number(b.ms ?? 0)), 'tempo', 0, 86_400_000);
    await sql`INSERT INTO broadcast_listens (broadcast_id, user_id, ms, completed) VALUES (${id}, ${ctx.user!.id}, ${ms}, ${v.bool(b.completed)})
              ON CONFLICT (broadcast_id, user_id) DO UPDATE SET ms = GREATEST(broadcast_listens.ms, EXCLUDED.ms), completed = broadcast_listens.completed OR EXCLUDED.completed, last_at = now()`
      .catch(() => { throw notFound('Broadcast não encontrado'); });
    return { ok: true };
  });

  // ================================================================== permissão individual (administrador autoriza pessoas)
  r.get('/api/pub/equipe', 'user', async (ctx) => {
    pub(ctx);
    return sql`SELECT u.id, u.name, u.email, c.name AS cargo, c.painel, u.is_admin FROM users u LEFT JOIN cargos c ON c.code = u.cargo
                WHERE u.status = 'ativo' AND (u.is_admin OR c.painel = 'marketing') ORDER BY u.is_admin DESC, u.name`;
  });
}

const pushTests = new Map<string, number>();
function rateLimitUser(id: string) {
  const last = pushTests.get(id) ?? 0;
  if (Date.now() - last < 20_000) throw badRequest('Aguarde alguns segundos para testar de novo');
  pushTests.set(id, Date.now());
}

