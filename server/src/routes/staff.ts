// v0.3 — cargos e painéis, documentos de todos para a administração, vídeo-anúncio, tutorial e ajuda.
import { HELP, helpAsText, searchHelp } from '../../../shared/help';
import { parseVideoUrl } from '../../../shared/video';
import { audit } from '../audit';
import { caps, PAINEIS, requireCap, type AuthUser } from '../auth';
import { sql, num } from '../db';
import { badRequest, notFound } from '../errors';
import { rateLimit, v, type Router } from '../http';
import { notify } from '../notify';
import { publish } from '../realtime';
import { allSettings, setting } from '../settings';

const CARGO_COLS = sql`c.code, c.name, c.nivel, c.painel, c.cor, c.insignia, c.descricao, c.builtin`;
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);

/** Dados de cargo que vão no /api/me. */
export async function meCargo(userId: string) {
  const [c] = await sql`SELECT ${CARGO_COLS}, u.is_admin, u.tutorial_done_at, u.radio_beep FROM users u JOIN cargos c ON c.code = u.cargo WHERE u.id = ${userId}`;
  if (!c) return {};
  const [news] = await sql`
    SELECT h.id, h.promovido, h.created_at, h.from_cargo, ${CARGO_COLS}
      FROM cargo_history h JOIN cargos c ON c.code = h.to_cargo
     WHERE h.user_id = ${userId} AND h.seen_at IS NULL ORDER BY h.id DESC LIMIT 1`;
  const { is_admin, tutorial_done_at, radio_beep, ...cargo } = c;
  return { cargo, caps: caps({ is_admin, painel: c.painel }), tutorial_done: !!tutorial_done_at, radio_beep, cargo_news: news ?? null };
}

export function registerStaff(r: Router) {
  // ------------------------------------------------------------------ cargos
  r.get('/api/cargos', 'user', async () => sql`
    SELECT ${CARGO_COLS}, (SELECT COUNT(*)::int FROM users u WHERE u.cargo = c.code AND u.status = 'ativo') AS pessoas
      FROM cargos c ORDER BY c.nivel, c.name`);

  const readCargo = (b: any, partial = false) => {
    const out: any = {};
    if (!partial || b.name != null) out.name = v.str(b.name, 'nome do cargo', 2, 40);
    if (!partial || b.nivel != null) out.nivel = v.int(Number(b.nivel ?? 1), 'nível', 1, 99);
    if (!partial || b.painel != null) out.painel = v.oneOf(b.painel ?? 'motorista', 'painel', PAINEIS);
    if (!partial || b.cor != null) { out.cor = String(b.cor ?? '#2e7d32'); if (!/^#[0-9a-fA-F]{6}$/.test(out.cor)) throw badRequest('Cor inválida (use #RRGGBB)'); }
    if (!partial || b.insignia != null) out.insignia = v.str(b.insignia ?? '🚚', 'insígnia', 1, 8);
    if (!partial || b.descricao !== undefined) out.descricao = v.optStr(b.descricao, 'descrição', 300);
    return out;
  };

  r.post('/api/admin/cargos', 'admin', async (ctx) => {
    const c = readCargo(await ctx.body());
    let code = slug(c.name) || 'cargo';
    if (code.length < 2) code = `cargo_${code}`;
    for (let i = 2; (await sql`SELECT 1 FROM cargos WHERE code = ${code}`).length; i++) code = `${slug(c.name).slice(0, 28)}_${i}`;
    const [row] = await sql`INSERT INTO cargos (code, name, nivel, painel, cor, insignia, descricao)
                            VALUES (${code}, ${c.name}, ${c.nivel}, ${c.painel}, ${c.cor}, ${c.insignia}, ${c.descricao}) RETURNING *`;
    await audit(ctx.user!.id, 'criar', 'cargos', null, null, row, ctx.ip);
    return row;
  });

  r.put('/api/admin/cargos/:code', 'admin', async (ctx) => {
    const code = v.str(ctx.params.code, 'cargo', 2, 40);
    const [before] = await sql`SELECT * FROM cargos WHERE code = ${code}`;
    if (!before) throw notFound('Cargo não encontrado');
    const c = readCargo(await ctx.body(), true);
    if (c.painel && c.painel !== before.painel && ['administrador', 'motorista'].includes(code)) throw badRequest('O painel deste cargo não pode ser trocado');
    if (c.painel && c.painel !== before.painel && before.painel === 'administracao') {
      const [o] = await sql`SELECT COUNT(*)::int AS n FROM users WHERE is_admin AND status = 'ativo' AND cargo <> ${code}`;
      if (!o.n) throw badRequest('Ficaria sem nenhum administrador');
    }
    const m = { ...before, ...c };
    const [row] = await sql`UPDATE cargos SET name = ${m.name}, nivel = ${m.nivel}, painel = ${m.painel}, cor = ${m.cor}, insignia = ${m.insignia}, descricao = ${m.descricao}
                             WHERE code = ${code} RETURNING *`;
    // o painel mudou: atualiza o is_admin de quem tem o cargo (o gatilho recalcula)
    if (m.painel !== before.painel) await sql`UPDATE users SET cargo = cargo WHERE cargo = ${code}`;
    await audit(ctx.user!.id, 'editar', 'cargos', null, before, row, ctx.ip);
    const people = await sql`SELECT id FROM users WHERE cargo = ${code}`;
    for (const p of people) publish(`user:${p.id}`, { type: 'cargo_atualizado' });
    return row;
  });

  r.del('/api/admin/cargos/:code', 'admin', async (ctx) => {
    const code = v.str(ctx.params.code, 'cargo', 2, 40);
    const [c] = await sql`SELECT * FROM cargos WHERE code = ${code}`;
    if (!c) throw notFound('Cargo não encontrado');
    if (c.builtin) throw badRequest('Os cargos padrão não podem ser excluídos (você pode renomear)');
    const people = await sql`SELECT id FROM users WHERE cargo = ${code}`;
    await sql`DELETE FROM cargos WHERE code = ${code}`; // quem tinha o cargo volta a Motorista
    for (const p of people) publish(`user:${p.id}`, { type: 'cargo_atualizado' });
    await audit(ctx.user!.id, 'excluir', 'cargos', null, c, { pessoas_movidas_para_motorista: people.length }, ctx.ip);
    return { ok: true, pessoas_movidas: people.length };
  });

  // Dar um cargo a alguém → aviso de "Parabéns, você foi promovido(a)" na tela da pessoa
  r.put('/api/admin/users/:id/cargo', 'admin', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'usuário');
    const b = await ctx.body();
    const code = v.str(b.cargo, 'cargo', 2, 40);
    const [to] = await sql`SELECT * FROM cargos WHERE code = ${code}`;
    if (!to) throw notFound('Cargo não encontrado');
    const [u] = await sql`SELECT u.id, u.name, u.cargo, u.is_admin, c.nivel, c.name AS cargo_name FROM users u JOIN cargos c ON c.code = u.cargo WHERE u.id = ${id}`;
    if (!u) throw notFound('Usuário não encontrado');
    if (u.cargo === code) return { ok: true, sem_mudanca: true };
    if (id === ctx.user!.id && to.painel !== 'administracao') throw badRequest('Você não pode tirar o seu próprio cargo de administrador');
    if (u.is_admin && to.painel !== 'administracao') {
      const [o] = await sql`SELECT COUNT(*)::int AS n FROM users WHERE is_admin AND status = 'ativo' AND id <> ${id}`;
      if (!o.n) throw badRequest('Ficaria sem nenhum administrador');
    }
    const promovido = to.nivel > u.nivel;
    const [h] = await sql.begin(async (tx) => {
      await tx`UPDATE users SET cargo = ${code} WHERE id = ${id}`;
      return tx`INSERT INTO cargo_history (user_id, from_cargo, to_cargo, promovido, by_user_id) VALUES (${id}, ${u.cargo}, ${code}, ${promovido}, ${ctx.user!.id}) RETURNING id, created_at`;
    });
    const cargo = { code: to.code, name: to.name, nivel: to.nivel, painel: to.painel, cor: to.cor, insignia: to.insignia, descricao: to.descricao };
    publish(`user:${id}`, { type: 'cargo', id: h.id, promovido, cargo, from: u.cargo_name });
    await notify({ userId: id, kind: 'cargo', severity: 'info', title: promovido ? `Parabéns! Você foi promovido(a) a ${to.name}` : `Seu cargo agora é ${to.name}`,
                   body: to.descricao ?? '', link: '#/' });
    await audit(ctx.user!.id, promovido ? 'promover' : 'alterar_cargo', 'users', id, { cargo: u.cargo }, { cargo: code }, ctx.ip);
    return { ok: true, promovido, cargo };
  });

  r.post('/api/me/cargo-news/:id/seen', 'user', async (ctx) => {
    await sql`UPDATE cargo_history SET seen_at = now() WHERE user_id = ${ctx.user!.id} AND id <= ${v.int(Number(ctx.params.id), 'aviso', 1)} AND seen_at IS NULL`;
    return { ok: true };
  });

  r.post('/api/me/tutorial', 'user', async (ctx) => {
    const b = await ctx.body();
    await sql`UPDATE users SET tutorial_done_at = ${b.done === false ? null : new Date().toISOString()}::timestamptz WHERE id = ${ctx.user!.id}`;
    return { ok: true };
  });

  // ------------------------------------------------------------------ painéis por cargo
  r.get('/api/staff/yard', 'user', async (ctx) => {
    requireCap(ctx.user, 'patio');
    const rows = await sql`
      SELECT q.id, q.kind, q.status, q.enqueued_at, q.started_at, q.ends_at, q.finished_at, q.service_s, q.dock_no, q.note, q.facility_id,
             f.name AS facility, ci.name AS city, ci.uf, f.docks_in, f.docks_out, l.code, l.id AS load_id, u.id AS driver_id, u.name AS driver, v.plate,
             p.name AS product, l.quantity::float8 AS quantity, p.unit
        FROM dock_queue q JOIN facilities f ON f.id = q.facility_id LEFT JOIN cities ci ON ci.id = f.city_id
        JOIN freight_loads l ON l.id = q.load_id JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
       WHERE q.status IN ('na_fila','em_servico') OR q.finished_at > now() - interval '30 minutes'
       ORDER BY f.name, q.kind, (q.status = 'em_servico') DESC, (q.status = 'na_fila') DESC, q.enqueued_at LIMIT 300`;
    return { queue: rows, now: Date.now() };
  });

  r.get('/api/staff/loads', 'user', async (ctx) => {
    requireCap(ctx.user, 'fretes');
    const loads = await sql`
      SELECT l.id, l.code, l.status, l.quantity::float8 AS quantity, l.verification_status, l.updated_at, l.reserved_sim, l.delivered_sim,
             p.name AS product, p.unit, u.id AS driver_id, u.name AS driver, v.plate, fo.name AS origin, co.name AS origin_city, fd.name AS destination, cd.name AS dest_city,
             (SELECT t.mode FROM trips t WHERE t.load_id = l.id) AS trip_mode
        FROM freight_loads l JOIN freight_orders o ON o.id = l.order_id JOIN products p ON p.id = o.product_id
        JOIN users u ON u.id = l.driver_user_id JOIN vehicles v ON v.id = l.vehicle_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
        LEFT JOIN cities co ON co.id = fo.city_id LEFT JOIN cities cd ON cd.id = fd.city_id
       WHERE l.status NOT IN ('entregue','cancelado') OR l.updated_at > now() - interval '24 hours'
       ORDER BY (l.status IN ('entregue','cancelado')), l.updated_at DESC LIMIT 200`;
    const open = await sql`
      SELECT o.id, o.code, o.priority, p.name AS product, p.unit, fo.name AS origin, co.name AS origin_city, fd.name AS destination, cd.name AS dest_city,
             (o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty)::float8 AS remaining, o.created_at
        FROM freight_orders o JOIN products p ON p.id = o.product_id
        JOIN facilities fo ON fo.id = o.origin_facility_id JOIN facilities fd ON fd.id = o.destination_facility_id
        LEFT JOIN cities co ON co.id = fo.city_id LEFT JOIN cities cd ON cd.id = fd.city_id
       WHERE o.status = 'aberto' ORDER BY (o.priority = 'urgente') DESC, o.created_at LIMIT 50`;
    return { loads, open };
  });

  r.get('/api/staff/team', 'user', async (ctx) => {
    requireCap(ctx.user, 'equipe');
    return sql`
      SELECT u.id, u.name, u.email, u.status, u.last_login_at, u.created_at, u.cargo, c.name AS cargo_name, c.insignia, c.cor, c.nivel,
             (SELECT COUNT(*)::int FROM freight_loads l WHERE l.driver_user_id = u.id AND l.status = 'entregue') AS entregues,
             (SELECT l.code FROM freight_loads l WHERE l.driver_user_id = u.id AND l.status NOT IN ('entregue','cancelado') ORDER BY l.updated_at DESC LIMIT 1) AS carga_ativa
        FROM users u JOIN cargos c ON c.code = u.cargo
       WHERE NOT u.is_demo OR EXISTS (SELECT 1 FROM users d WHERE d.is_demo AND d.id = ${ctx.user!.id})
       ORDER BY c.nivel DESC, u.name LIMIT 1000`;
  });

  // ------------------------------------------------------------------ documentos de todos (por nome e data)
  r.get('/api/staff/documents', 'user', async (ctx) => {
    requireCap(ctx.user, 'documentos');
    const q = (ctx.query.get('q') ?? '').trim().slice(0, 60);
    const kind = ctx.query.get('kind');
    const person = v.optUuid(ctx.query.get('user_id'), 'pessoa');
    const from = ctx.query.get('from'); const to = ctx.query.get('to');
    const dateRe = /^\d{4}-\d{2}-\d{2}$/;
    if ((from && !dateRe.test(from)) || (to && !dateRe.test(to))) throw badRequest('Datas no formato AAAA-MM-DD');
    const onlyPeople = ctx.query.get('pessoas') !== '0';
    const rows = await sql`
      WITH d AS (
        SELECT d.id, d.kind, d.number, d.title, d.status, d.issued_sim, d.created_at, d.vkey, l.code AS load_code,
               (SELECT COUNT(*)::int FROM jsonb_object_keys(d.signatures)) AS assinaturas,
               COALESCE(l.driver_user_id, d.owner_user_id, d.viewer_users[1]) AS person_id, COALESCE(d.owner_org_id, d.issuer_org_id) AS org_id
          FROM documents d LEFT JOIN freight_loads l ON l.id = d.load_id)
      SELECT d.*, u.name AS person_name, c.name AS cargo_name, c.insignia, o.name AS org_name,
             to_char(d.created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS dia
        FROM d LEFT JOIN users u ON u.id = d.person_id LEFT JOIN cargos c ON c.code = u.cargo LEFT JOIN organizations o ON o.id = d.org_id
       WHERE TRUE
         ${onlyPeople ? sql`AND d.person_id IS NOT NULL` : sql``}
         ${person ? sql`AND d.person_id = ${person}` : sql``}
         ${kind ? sql`AND d.kind = ${kind}` : sql``}
         ${from ? sql`AND d.created_at >= (${from}::date AT TIME ZONE 'America/Sao_Paulo')` : sql``}
         ${to ? sql`AND d.created_at < ((${to}::date + 1) AT TIME ZONE 'America/Sao_Paulo')` : sql``}
         ${q ? sql`AND (u.name ILIKE ${'%' + q + '%'} OR o.name ILIKE ${'%' + q + '%'} OR d.title ILIKE ${'%' + q + '%'} OR d.number ILIKE ${'%' + q + '%'} OR d.load_code ILIKE ${'%' + q + '%'})` : sql``}
       ORDER BY COALESCE(u.name, o.name), d.created_at DESC LIMIT 1500`;
    const [tot] = await sql`SELECT COUNT(*)::int AS total,
                                   COUNT(*) FILTER (WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')::int AS hoje
                              FROM documents`;
    const kinds = await sql`SELECT kind, COUNT(*)::int AS n FROM documents GROUP BY kind ORDER BY kind`;
    return { docs: rows, total: tot.total, hoje: tot.hoje, kinds, truncado: rows.length >= 1500 };
  });

  // ------------------------------------------------------------------ vídeo-anúncio
  const annCols = sql`a.id, a.kind, a.url, a.video_id, a.title, a.message, a.skip_after_s, a.created_at, a.ends_at, a.ended_at, a.media_id`;
  const activeAnn = sql`a.ended_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > now())`;
  const toPublic = (a: any) => ({ id: a.id, kind: a.kind, url: a.url, video_id: a.video_id, title: a.title, message: a.message,
                                  skip_after_s: a.skip_after_s, created_at: a.created_at, start: a.start ?? 0 });

  r.get('/api/admin/announcements', 'admin', () => sql`
    SELECT ${annCols}, u.name AS created_by_name, ${activeAnn} AS ativo,
           (SELECT COUNT(*)::int FROM announcement_views x WHERE x.announcement_id = a.id) AS vistos,
           (SELECT COUNT(*)::int FROM announcement_views x WHERE x.announcement_id = a.id AND x.closed_at IS NOT NULL) AS fechados
      FROM announcements a LEFT JOIN users u ON u.id = a.created_by ORDER BY a.id DESC LIMIT 50`);

  const createAnn = async (user: AuthUser, b: any, ip: string) => {
    // Três origens: arquivo enviado do celular (imagem ou vídeo), link de imagem, ou link de vídeo (YouTube/Discord/.mp4)
    let url: string, info: any, mediaId: string | null = null;
    if (b.media_id) {
      mediaId = v.uuid(b.media_id, 'arquivo');
      const [m] = await sql`SELECT kind, complete FROM media WHERE id = ${mediaId}`;
      if (!m || !m.complete) throw badRequest('Arquivo não encontrado ou envio incompleto');
      url = `/media/${mediaId}`;
      info = { kind: m.kind === 'imagem' ? 'imagem' : 'video', start: 0, expires_at: null };
    } else if (b.tipo === 'imagem') {
      url = v.str(b.url, 'link da imagem', 10, 2000);
      let u: URL;
      try { u = new URL(url); } catch { throw badRequest('Cole o link completo da imagem, começando com https://'); }
      if (u.protocol !== 'https:') throw badRequest('Use um link https:// (seguro).');
      info = { kind: 'imagem', start: 0, expires_at: null };
    } else {
      url = v.str(b.url, 'link do vídeo', 10, 2000);
      info = parseVideoUrl(url);
      if ('erro' in info) throw badRequest(info.erro);
    }
    const hours = b.horas == null ? 24 : v.int(Number(b.horas), 'duração', 0, 24 * 30); // 0 = até encerrar
    const skip = v.int(Number(b.skip_after_s ?? 5), 'fechar depois de', 0, 120);
    const [a] = await sql.begin(async (tx) => {
      // só um anúncio ativo por vez: o novo substitui o anterior
      const old = await tx`UPDATE announcements a SET ended_at = now() WHERE ${activeAnn} RETURNING id`;
      for (const o of old) publish('public', { type: 'anuncio_fim', id: o.id });
      return tx`INSERT INTO announcements (kind, url, video_id, title, message, skip_after_s, created_by, ends_at, media_id)
                VALUES (${info.kind}, ${url}, ${info.kind === 'youtube' ? info.video_id : null}, ${v.optStr(b.title, 'título', 120)}, ${v.optStr(b.message, 'mensagem', 600)},
                        ${skip}, ${user.id}, ${hours ? new Date(Date.now() + hours * 3600_000).toISOString() : null}::timestamptz, ${mediaId})
                RETURNING *`;
    });
    const pub = { ...toPublic(a), start: info.kind === 'youtube' ? info.start : 0 };
    publish('public', { type: 'anuncio', anuncio: pub });
    await audit(user.id, 'video_anuncio', 'announcements', null, null, { id: a.id, url, kind: info.kind }, ip);
    return { ...a, start: pub.start, expira_link: 'expires_at' in info ? info.expires_at : null };
  };
  r.post('/api/admin/announcements', 'admin', async (ctx) => createAnn(ctx.user!, await ctx.body(), ctx.ip));
  r.post('/api/admin/announcements/:id/repeat', 'admin', async (ctx) => {
    const [a] = await sql`SELECT * FROM announcements WHERE id = ${v.int(Number(ctx.params.id), 'anúncio', 1)}`;
    if (!a) throw notFound('Anúncio não encontrado');
    const b = await ctx.body();
    return createAnn(ctx.user!, { url: a.url, media_id: a.media_id, tipo: a.kind === 'imagem' ? 'imagem' : undefined, title: a.title, message: a.message,
                                  skip_after_s: a.skip_after_s, horas: b.horas ?? 24 }, ctx.ip);
  });
  r.post('/api/admin/announcements/:id/end', 'admin', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'anúncio', 1);
    await sql`UPDATE announcements SET ended_at = COALESCE(ended_at, now()) WHERE id = ${id}`;
    publish('public', { type: 'anuncio_fim', id });
    await audit(ctx.user!.id, 'encerrar_video_anuncio', 'announcements', null, null, { id }, ctx.ip);
    return { ok: true };
  });

  r.get('/api/announcements/pending', 'user', async (ctx) => {
    const rows = await sql`
      SELECT ${annCols} FROM announcements a
       WHERE ${activeAnn} AND NOT EXISTS (SELECT 1 FROM announcement_views x WHERE x.announcement_id = a.id AND x.user_id = ${ctx.user!.id} AND x.closed_at IS NOT NULL)
       ORDER BY a.id DESC LIMIT 1`;
    return rows.map((a: any) => {
      const info = a.kind === 'youtube' ? parseVideoUrl(a.url) : null;
      return { ...toPublic(a), start: info && !('erro' in info) && info.kind === 'youtube' ? info.start : 0 };
    });
  });
  r.post('/api/announcements/:id/seen', 'user', async (ctx) => {
    const id = v.int(Number(ctx.params.id), 'anúncio', 1);
    const b = await ctx.body();
    await sql`INSERT INTO announcement_views (announcement_id, user_id, closed_at) VALUES (${id}, ${ctx.user!.id}, ${b.closed ? new Date().toISOString() : null}::timestamptz)
              ON CONFLICT (announcement_id, user_id) DO UPDATE SET closed_at = COALESCE(announcement_views.closed_at, EXCLUDED.closed_at)`
      .catch(() => { throw notFound('Anúncio não encontrado'); });
    return { ok: true };
  });

  // ------------------------------------------------------------------ ajuda (guia + IA opcional)
  r.post('/api/help/ask', 'user', async (ctx) => {
    const b = await ctx.body();
    const question = v.str(b.question, 'pergunta', 2, 400);
    rateLimit(`help:${ctx.user!.id}`, 20, 60_000);
    const isStaff = ctx.user!.is_admin;
    const found = searchHelp(question, { admin: isStaff });
    const contato = await setting('contato');
    const fallback = found.length
      ? found[0].a
      : 'Não encontrei essa resposta no guia. Tente perguntar de outro jeito (ex.: "como falo no rádio", "como pego frete") ou fale com o suporte pelo WhatsApp ou Instagram aqui embaixo.';
    const related = found.slice(found.length ? 1 : 0, 3).map((e) => ({ id: e.id, q: e.q }));
    const s = await allSettings();
    const cfg = s.assistente ?? {};
    const key = process.env.ANTHROPIC_API_KEY;
    if (cfg.provedor !== 'anthropic' || !key) return { answer: fallback, source: 'guia', match: found[0]?.id ?? null, related, contato };
    try {
      rateLimit(`help-ia:${ctx.user!.id}`, num(cfg.perguntas_por_minuto ?? 10), 60_000);
      const res = await fetch(process.env.ANTHROPIC_API_URL ?? 'https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: cfg.modelo ?? 'claude-haiku-5-5', max_tokens: num(cfg.max_tokens ?? 350),
          system: 'Você é a "Ajuda IA" do app ONOOBI AGRO LOG (agronegócio, fretes e logística virtuais ligados ao Euro Truck Simulator 2). '
            + 'Responda em português do Brasil, curto e prático, em passos quando ajudar. Use SOMENTE o guia abaixo; se a resposta não estiver nele, diga que não sabe e indique o suporte por WhatsApp/Instagram. '
            + 'Nunca diga que a moeda ONC vale dinheiro real nem que os documentos têm valor fiscal.\n\nGUIA:\n' + helpAsText(isStaff),
          messages: [{ role: 'user', content: question }] }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j: any = await res.json();
      const text = (j.content ?? []).filter((x: any) => x.type === 'text').map((x: any) => x.text).join('').trim();
      if (!text) throw new Error('resposta vazia');
      return { answer: text, source: 'ia', match: found[0]?.id ?? null, related, contato };
    } catch (e) {
      console.error('[ajuda] IA indisponível', e);
      return { answer: fallback, source: 'guia', note: 'IA indisponível agora; resposta do guia.', match: found[0]?.id ?? null, related, contato };
    }
  });
  r.get('/api/help/count', 'public', () => ({ perguntas: HELP.length }));

  // Documento aberto por gerência (o administrador já tinha acesso)
  r.get('/api/staff/can', 'user', (ctx) => ({ caps: caps(ctx.user) }));
}

/** Contato público (tela de entrada e ajuda). */
export async function publicContact() {
  const c = (await setting('contato')) ?? {};
  const digits = String(c.whatsapp ?? '').replace(/\D/g, '');
  const ig = String(c.instagram ?? '').replace(/^@/, '').trim();
  return { whatsapp: c.whatsapp || null, whatsapp_link: digits.length >= 8 ? `https://wa.me/${digits}` : null,
           instagram: ig || null, instagram_link: ig ? `https://instagram.com/${encodeURIComponent(ig)}` : null, texto: c.texto ?? 'Fale com o ONOOBI' };
}
