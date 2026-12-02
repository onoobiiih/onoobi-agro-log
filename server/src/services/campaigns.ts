// MEDIA & ADVERTISING CENTER — público, agenda, frequência, fila de exibição e montagem do anúncio para o app.
import { FORMATOS, inSchedule, localParts, NIVEIS, type Publico, type Segmento } from '../../../shared/campaign';
import { linkInfo } from '../../../shared/links';
import { sql, type Db } from '../db';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings } from '../settings';
import { sendPush } from './webpush';

// ---------------------------------------------------------------------------------------------- público
export interface Viewer {
  id: string; name?: string; painel: string | null; cargo: string | null; is_admin: boolean;
  created_at: string | Date; last_seen_at: string | Date | null;
  orgs: { org_id: string; type: string; role: string }[];
}

const VIEWER_SQL = (db: Db, where: any) => db`
  SELECT u.id, u.name, u.cargo, c.painel, u.is_admin, u.created_at, u.last_seen_at,
         COALESCE((SELECT json_agg(json_build_object('org_id', m.org_id, 'type', o.type::text, 'role', m.role::text))
                     FROM memberships m JOIN organizations o ON o.id = m.org_id WHERE m.user_id = u.id), '[]') AS orgs
    FROM users u LEFT JOIN cargos c ON c.code = u.cargo
   WHERE u.status = 'ativo' ${where}`;

export async function viewer(userId: string, db: Db = sql): Promise<Viewer | null> {
  const [v] = await VIEWER_SQL(db, db`AND u.id = ${userId}`);
  return (v as Viewer) ?? null;
}
export async function allViewers(db: Db = sql): Promise<Viewer[]> {
  return (await VIEWER_SQL(db, db``)) as Viewer[];
}

const OWNER = ['proprietario', 'gestor'];
const has = (v: Viewer, types: string[], roles?: string[]) => v.orgs.some((o) => types.includes(o.type) && (!roles || roles.includes(o.role)));

export function inSegment(s: Segmento, v: Viewer): boolean {
  switch (s) {
    case 'produtores': return v.painel === 'produtor' || has(v, ['fazenda']);
    case 'cooperativas': return has(v, ['cooperativa'], OWNER);
    case 'transportadoras': return has(v, ['transportadora']);
    case 'motoristas': return (v.painel === 'motorista' || has(v, ['motorista_autonomo'])) && !has(v, ['transportadora']);
    case 'lojistas': return has(v, ['fornecedor', 'posto_combustivel']);
    case 'industrias': return has(v, ['industria'], OWNER);
    case 'concessionarias': return has(v, ['concessionaria']);
    case 'gerentes': return v.painel === 'gerencia';
    case 'equipe': return ['patio', 'despacho', 'moderacao', 'marketing'].includes(v.painel ?? '');
  }
  return false;
}

/** Categoria principal da pessoa (métricas de alcance sem dados pessoais). */
export function categoryOf(v: Viewer): string {
  for (const s of ['produtores', 'cooperativas', 'industrias', 'transportadoras', 'concessionarias', 'lojistas', 'gerentes', 'equipe', 'motoristas'] as Segmento[]) {
    if (inSegment(s, v)) return s;
  }
  return v.is_admin ? 'administracao' : 'outros';
}

export function matchesPublico(p: Publico | null | undefined, v: Viewer, now = new Date()): boolean {
  const pub = p ?? { todos: true };
  let ok = !!pub.todos
    || (pub.segmentos ?? []).some((s) => inSegment(s, v))
    || (pub.orgs ?? []).some((id) => v.orgs.some((o) => o.org_id === id))
    || (pub.usuarios ?? []).includes(v.id);
  if (!ok) return false;
  const day = 86_400_000, t = now.getTime();
  const seen = v.last_seen_at ? new Date(v.last_seen_at).getTime() : null;
  if (pub.novos_dias) ok &&= new Date(v.created_at).getTime() >= t - pub.novos_dias * day;
  if (pub.ativos_dias) ok &&= seen != null && seen >= t - pub.ativos_dias * day;
  if (pub.inativos_dias) ok &&= seen == null || seen < t - pub.inativos_dias * day;
  return ok;
}

export async function audienceIds(p: Publico | null | undefined, db: Db = sql): Promise<string[]> {
  const now = new Date();
  return (await allViewers(db)).filter((v) => matchesPublico(p, v, now)).map((v) => v.id);
}

// ---------------------------------------------------------------------------------------------- montagem do anúncio
const mediaUrl = (id: string | null | undefined) => (id ? `/media/${id}` : null);

/** Arquivos (e derivados: capa, páginas de PDF, versão com narração, versão otimizada) de várias campanhas de uma vez. */
async function mediaMap(ids: string[], db: Db = sql) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length) return new Map<string, any>();
  const rows = await db`
    SELECT m.id, m.kind, m.mime, m.name, m.duration_s::float8, m.width, m.height, m.pages, m.has_audio, m.size_bytes::float8 AS size, m.processing,
           (SELECT p.id FROM media p WHERE p.parent_id = m.id AND p.role = 'poster' ORDER BY p.created_at DESC LIMIT 1) AS poster,
           (SELECT p.id FROM media p WHERE p.parent_id = m.id AND p.role = 'otimizado' ORDER BY p.created_at DESC LIMIT 1) AS otimizado,
           (SELECT COALESCE(json_agg(p.id ORDER BY p.page_no), '[]') FROM media p WHERE p.parent_id = m.id AND p.role = 'pagina') AS paginas
      FROM media m WHERE m.id IN ${db(uniq)} AND m.complete`;
  const map = new Map<string, any>();
  for (const m of rows) {
    map.set(m.id, {
      id: m.id, kind: m.kind, mime: m.mime, name: m.name, duration_s: m.duration_s, width: m.width, height: m.height, pages: m.pages, has_audio: m.has_audio,
      size: m.size, processing: m.processing, url: mediaUrl(m.otimizado ?? m.id), original_url: mediaUrl(m.id), poster: mediaUrl(m.poster),
      paginas: (m.paginas ?? []).map((p: string) => mediaUrl(p)),
    });
  }
  return map;
}

export interface DisplayOpts { userId?: string | null; confirmed?: Set<string>; redeemed?: Map<string, any> }

/** Converte campanhas do banco no formato que o app desenha (sem segredos: o código do cupom só sai depois do resgate). */
export async function toDisplay(rows: any[], opts: DisplayOpts = {}, db: Db = sql): Promise<any[]> {
  if (!rows.length) return [];
  const ids: string[] = [];
  for (const c of rows) {
    ids.push(c.media_id, c.narration_id, ...(c.extra_media ?? []), c.design?.logo_id, c.audio?.musica_id, c.audio?.mixado_id, c.promo?.regulamento_pdf_id);
  }
  const sponsorIds = [...new Set(rows.map((c) => c.sponsor_id).filter(Boolean))];
  const sponsors = sponsorIds.length ? await db`SELECT id, name, logo_id, tier FROM sponsors WHERE id IN ${db(sponsorIds)}` : [];
  for (const s of sponsors) ids.push(s.logo_id);
  const mm = await mediaMap(ids, db);
  const counts = new Map<string, number>();
  const promoIds = rows.filter((c) => c.promo?.tipo).map((c) => c.id);
  if (promoIds.length) {
    for (const r of await db`SELECT campaign_id, COUNT(*)::int AS n FROM promo_redemptions WHERE campaign_id IN ${db(promoIds)} GROUP BY campaign_id`) counts.set(r.campaign_id, r.n);
  }
  return rows.map((c) => {
    const sp = sponsors.find((s: any) => s.id === c.sponsor_id);
    const link = c.link_url ? linkInfo(c.link_url) : null;
    const promo = c.promo?.tipo ? {
      tipo: c.promo.tipo, texto: c.promo.texto ?? null, recompensa_onc: c.promo.recompensa_onc ?? null, limite: c.promo.limite ?? null,
      validade: c.promo.validade ?? null, regulamento: c.promo.regulamento ?? null, regulamento_pdf: mm.get(c.promo.regulamento_pdf_id) ?? null,
      sorteio_data: c.promo.sorteio_data ?? null, resgates: counts.get(c.id) ?? 0,
      meu: opts.redeemed?.get(c.id) ?? null,
    } : null;
    // o arquivo com a narração já mixada substitui o vídeo original quando o administrador escolhe
    const main = c.audio?.usar_mixado && c.audio?.mixado_id && mm.get(c.audio.mixado_id) ? mm.get(c.audio.mixado_id) : mm.get(c.media_id) ?? null;
    return {
      id: c.id, tipo: c.tipo, nivel: c.nivel, nivel_info: c.nivel ? NIVEIS[c.nivel as keyof typeof NIVEIS] : null, title: c.title, body: c.body,
      formato: c.formato, bloqueia: FORMATOS[c.formato as keyof typeof FORMATOS]?.bloqueia ?? false, status: c.status,
      midia: main, extras: (c.extra_media ?? []).map((id: string) => mm.get(id)).filter(Boolean),
      link: link && !('erro' in link) ? link : null,
      narracao: c.narration_id && mm.get(c.narration_id) ? { ...mm.get(c.narration_id), ...(c.audio ?? {}), musica: mm.get(c.audio?.musica_id) ?? null } : null,
      audio: { ...(c.audio ?? {}), musica: mm.get(c.audio?.musica_id) ?? null, usando_mixado: !!(c.audio?.usar_mixado && c.audio?.mixado_id) },
      legendas: c.captions ?? [], pdf: c.pdf ?? {}, botoes: c.buttons ?? [], qr: c.qr, design: { ...(c.design ?? {}), logo: mm.get(c.design?.logo_id)?.url ?? (sp ? mediaUrl(sp.logo_id) : null) },
      duracao: c.duracao ?? {}, prioridade: c.prioridade, requer_confirmacao: c.requer_confirmacao, fixado: c.fixado,
      confirmado: opts.confirmed?.has(c.id) ?? false, patrocinador: sp ? { id: sp.id, name: sp.name, tier: sp.tier } : null, promo,
      starts_at: c.starts_at, ends_at: c.ends_at, published_at: c.published_at,
    };
  });
}

// ---------------------------------------------------------------------------------------------- fila do usuário
/** A pessoa está dirigindo agora (telemetria recente com velocidade)? Anúncios que cobrem a tela esperam. */
export async function isDriving(userId: string, db: Db = sql): Promise<boolean> {
  const [t] = await db`SELECT updated_at > now() - interval '45 seconds' AND COALESCE((data->'last'->>'speed_kmh')::float8, 0) > 5 AS d
                         FROM telemetry_state WHERE user_id = ${userId}`;
  return !!t?.d;
}

/** Campanhas que a pessoa deve ver agora, já na ordem da fila (comunicado urgente primeiro, depois prioridade). */
export async function userQueue(userId: string, db: Db = sql): Promise<{ itens: any[]; dirigindo: boolean; intervalo_s: number; max_por_hora: number }> {
  const v = await viewer(userId, db);
  const s = (await allSettings()).publicidade ?? {};
  const base = { intervalo_s: Number(s.intervalo_entre_campanhas_s ?? 90), max_por_hora: Number(s.max_bloqueantes_por_hora ?? 4) };
  if (!v) return { itens: [], dirigindo: false, ...base };
  const now = new Date();
  const live = await db`SELECT * FROM campaigns WHERE status = 'ativa' AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())`;
  const cand = live.filter((c: any) => matchesPublico(c.publico, v, now) && inSchedule(c.agenda, c.starts_at, c.ends_at, now));
  if (!cand.length) return { itens: [], dirigindo: await isDriving(userId, db), ...base };
  const ids = cand.map((c: any) => c.id);
  const hist = await db`SELECT campaign_id, COUNT(*)::int AS total, MAX(created_at) AS ultima,
                               array_agg(created_at ORDER BY created_at DESC) FILTER (WHERE created_at > now() - interval '2 days') AS recentes
                          FROM campaign_events WHERE user_id = ${userId} AND kind = 'exibicao' AND campaign_id IN ${db(ids)} GROUP BY campaign_id`;
  const acks = new Set<string>((await db`SELECT campaign_id FROM campaign_acks WHERE user_id = ${userId} AND campaign_id IN ${db(ids)}`).map((r: any) => r.campaign_id));
  const hourly = (await db`SELECT COUNT(*)::int AS n FROM campaign_events e JOIN campaigns c ON c.id = e.campaign_id
                            WHERE e.user_id = ${userId} AND e.kind = 'exibicao' AND e.created_at > now() - interval '1 hour'
                              AND c.formato IN ('tela_cheia','janela','video')`)[0].n;
  const out: any[] = [];
  for (const c of cand) {
    const h = hist.find((x: any) => x.campaign_id === c.id);
    const f = c.frequencia ?? {};
    const pinnedAck = c.requer_confirmacao && !acks.has(c.id);
    if (!pinnedAck && h) {
      if ((f.modo ?? 'uma_vez') === 'uma_vez') continue;
      if (f.limite_total && h.total >= f.limite_total) continue;
      if (f.modo === 'intervalo' && f.intervalo_min && now.getTime() - new Date(h.ultima).getTime() < f.intervalo_min * 60_000) continue;
      if (f.limite_diario) {
        const today = localParts(now, c.agenda?.fuso).ymd;
        const n = (h.recentes ?? []).filter((t: any) => localParts(new Date(t), c.agenda?.fuso).ymd === today).length;
        if (n >= f.limite_diario) continue;
      }
    }
    const urgent = c.tipo === 'comunicado' && (NIVEIS[c.nivel as keyof typeof NIVEIS]?.peso ?? 1) >= 5;
    // limite por hora vale só para publicidade que cobre a tela; comunicado urgente passa na frente
    if (!urgent && !pinnedAck && FORMATOS[c.formato as keyof typeof FORMATOS]?.bloqueia && hourly >= base.max_por_hora) continue;
    out.push({ c, urgent, rank: (urgent ? 1000 : 0) + (c.tipo === 'comunicado' ? 100 : 0) + c.prioridade * 10 });
  }
  out.sort((a, b) => b.rank - a.rank || new Date(a.c.published_at ?? a.c.created_at).getTime() - new Date(b.c.published_at ?? b.c.created_at).getTime());
  const itens = await toDisplay(out.map((x) => x.c), { userId, confirmed: acks }, db);
  return { itens, dirigindo: await isDriving(userId, db), ...base };
}

// ---------------------------------------------------------------------------------------------- publicação
/** Efeitos de quando a campanha entra no ar: avisa os apps conectados, cria notificações e envia push (uma vez). */
export async function onActivated(c: any, db: Db = sql) {
  publish('public', { type: 'campanhas', id: c.id });
  const wantsNotice = c.notificar || c.formato === 'notificacao';
  if (!wantsNotice && !c.push) return;
  const ids = await audienceIds(c.publico, db);
  if (wantsNotice && !c.notified_at) {
    const [upd] = await db`UPDATE campaigns SET notified_at = now() WHERE id = ${c.id} AND notified_at IS NULL RETURNING id`;
    if (upd) {
      for (const uid of ids) {
        await notify({ userId: uid, kind: c.tipo === 'comunicado' ? 'comunicado' : 'campanha', severity: c.nivel === 'urgente' ? 'alerta' : 'info',
          title: c.title, body: (c.body ?? '').slice(0, 280), link: `/novidades/${c.id}`, data: { campanha: c.id }, dedupeKey: `campanha:${c.id}:${uid}` }, db);
      }
    }
  }
  if (c.push && !c.push_sent_at) {
    const [upd] = await db`UPDATE campaigns SET push_sent_at = now() WHERE id = ${c.id} AND push_sent_at IS NULL RETURNING id`;
    if (upd) {
      const img = c.media_id ? (await db`SELECT kind FROM media WHERE id = ${c.media_id}`)[0] : null;
      sendPush(ids, { title: c.title, body: (c.body ?? '').slice(0, 200), url: `#/novidades/${c.id}`, image: img?.kind === 'imagem' ? `/media/${c.media_id}` : undefined, tag: `campanha-${c.id}` })
        .then((r) => console.log('[push] campanha', c.id, r)).catch((e) => console.error('[push]', e));
    }
  }
}

const inWindow = new Map<string, boolean>();
/** Processamento contínuo: liga/desliga campanhas pela agenda, publica Broadcasts agendados e avisa contratos perto do fim. */
export async function processCampaigns(db: Db = sql) {
  const start = await db`UPDATE campaigns SET status = 'ativa', updated_at = now()
                           WHERE status = 'agendada' AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) RETURNING *`;
  for (const c of start) await onActivated(c, db);
  const end = await db`UPDATE campaigns SET status = 'encerrada', ended_at = now(), updated_at = now()
                         WHERE status IN ('ativa','agendada') AND ends_at IS NOT NULL AND ends_at <= now() RETURNING id`;
  if (end.length) publish('public', { type: 'campanhas' });
  // janelas de horário (ex.: 18h–23h): avisa os apps quando a campanha entra na janela
  const now = new Date();
  for (const c of await db`SELECT id, agenda, starts_at, ends_at FROM campaigns WHERE status = 'ativa'`) {
    const ok = inSchedule(c.agenda, c.starts_at, c.ends_at, now);
    if (ok && inWindow.get(c.id) === false) publish('public', { type: 'campanhas', id: c.id });
    inWindow.set(c.id, ok);
  }
  // Broadcasts agendados
  const bc = await db`UPDATE broadcasts SET status = 'publicado', published_at = now() WHERE status = 'agendado' AND publish_at <= now() RETURNING *`;
  for (const b of bc) await onBroadcastPublished(b, db);
  // contratos de publicidade perto do fim ou da renovação
  const s = (await allSettings()).publicidade ?? {};
  const dias = Number(s.alerta_contrato_dias ?? 7);
  const due = await db`SELECT id, advertiser, ends_on, renew_on FROM ad_contracts
                        WHERE payment_status <> 'cancelado'
                          AND ((ends_on BETWEEN current_date AND current_date + ${dias}::int) OR (renew_on BETWEEN current_date AND current_date + ${dias}::int))`;
  if (due.length) {
    const staff = await db`SELECT u.id FROM users u LEFT JOIN cargos c ON c.code = u.cargo WHERE u.status = 'ativo' AND (u.is_admin OR c.painel = 'marketing')`;
    for (const k of due) {
      const quando = k.renew_on ?? k.ends_on;
      for (const u of staff) {
        await notify({ userId: u.id, kind: 'contrato_publicidade', severity: 'alerta', title: `Contrato de publicidade vence em breve: ${k.advertiser}`,
          body: `${k.renew_on ? 'Renovação' : 'Fim'} em ${new Date(quando).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}.`, link: '/publicidade/contratos',
          dedupeKey: `adcontrato:${k.id}:${new Date(quando).toISOString().slice(0, 10)}:${u.id}` }, db);
      }
    }
  }
}

export async function onBroadcastPublished(b: any, db: Db = sql) {
  publish('public', { type: 'broadcast', id: b.id, live: b.live });
  if (!b.notify && !b.push) return;
  const ids = await audienceIds(b.publico, db);
  const title = b.live ? `🔴 ONOOBI Broadcast ao vivo: ${b.title}` : `🎙️ ONOOBI Broadcast: ${b.title}`;
  if (b.notify) {
    for (const uid of ids) await notify({ userId: uid, kind: 'broadcast', title, body: b.live ? 'Toque para ouvir agora.' : (b.description ?? '').slice(0, 200),
      link: `/broadcast/${b.id}`, dedupeKey: `broadcast:${b.id}:${uid}` }, db);
  }
  if (b.push) sendPush(ids, { title, body: b.live ? 'Toque para ouvir agora.' : (b.description ?? '').slice(0, 200), url: `#/broadcast/${b.id}`, tag: `broadcast-${b.id}` }).catch(() => {});
}

let loop: ReturnType<typeof setInterval> | null = null;
/** Agenda das campanhas, Broadcasts agendados e alertas de contrato (roda mesmo sem a simulação econômica). */
export function startCampaignLoop(ms = 15_000) {
  if (loop) return;
  let running = false;
  loop = setInterval(async () => {
    if (running) return;
    running = true;
    try { await processCampaigns(); } catch (e) { console.error('[publicidade]', e); } finally { running = false; }
  }, ms);
  (loop as any).unref?.();
}
