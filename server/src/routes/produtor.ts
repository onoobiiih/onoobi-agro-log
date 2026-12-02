// v0.4 — Produtor Rural (painel da fazenda) e arquivos dos anúncios (imagens e vídeos enviados do celular).
import { audit } from '../audit';
import { caps, requireCap } from '../auth';
import { sql } from '../db';
import { badRequest, notFound } from '../errors';
import { rateLimit, v, type Router } from '../http';
import { allSettings } from '../settings';
import { buildSilo, createFarm, ensureLandListings } from '../services/farmstart';

import { CHUNK, enqueue, EXT, MIMES, pdfThreat, readMedia, sniff, tools } from '../services/mediaproc';
export { CHUNK };

export function registerProdutor(r: Router) {
  // ------------------------------------------------------------------ painel do produtor
  r.get('/api/produtor/resumo', 'user', async (ctx) => {
    const uid = ctx.user!.id;
    const s = (await allSettings()).produtor ?? {};
    const farms = await sql`
      SELECT o.id, o.name, c.name AS city, c.uf, m.role::text AS role, (o.created_by_user = ${uid}) AS criada_por_mim,
             (SELECT balance_cents::float8 FROM accounts WHERE id = org_wallet(o.id)) AS saldo_cents,
             (SELECT COUNT(*)::int FROM properties p WHERE p.org_id = o.id) AS propriedades,
             (SELECT COALESCE(SUM(f.area_ha), 0)::float8 FROM fields f JOIN properties p ON p.id = f.property_id WHERE p.org_id = o.id) AS area_ha,
             (SELECT COUNT(*)::int FROM machines mm WHERE mm.org_id = o.id) AS maquinas,
             (SELECT COUNT(*)::int FROM field_operations fo JOIN fields f ON f.id = fo.field_id JOIN properties p ON p.id = f.property_id
               WHERE p.org_id = o.id AND fo.status IN ('em_andamento','pausada_clima','aguardando_insumo')) AS operacoes,
             (SELECT COUNT(*)::int FROM documents d WHERE d.owner_org_id = o.id OR o.id = ANY(d.viewer_orgs)) AS documentos
        FROM memberships m JOIN organizations o ON o.id = m.org_id LEFT JOIN cities c ON c.id = o.city_id
       WHERE m.user_id = ${uid} AND o.type = 'fazenda' ORDER BY o.name`;
    const ids = farms.map((f: any) => f.id);
    const fields = ids.length ? await sql`
      SELECT f.id, f.name, f.state::text AS state, f.area_ha::float8, p.org_id, p.name AS property,
             (SELECT cr.name FROM plantings pl JOIN crops cr ON cr.id = pl.crop_id WHERE pl.field_id = f.id AND pl.status = 'ativa' LIMIT 1) AS crop,
             (SELECT pl.progress_pct::float8 FROM plantings pl WHERE pl.field_id = f.id AND pl.status = 'ativa' LIMIT 1) AS progress
        FROM fields f JOIN properties p ON p.id = f.property_id WHERE p.org_id IN ${sql(ids)} ORDER BY p.name, f.name` : [];
    const silos = ids.length ? await sql`
      SELECT f.id, f.org_id, f.name, f.type::text AS type, f.capacity::float8, f.capacity_unit, facility_usage(f.id)::float8 AS used,
             (SELECT p.name FROM stock_lots sl JOIN products p ON p.id = sl.product_id WHERE sl.facility_id = f.id AND sl.quantity > 0 ORDER BY sl.quantity DESC LIMIT 1) AS product
        FROM facilities f WHERE f.org_id IN ${sql(ids)} AND f.type IN ('silo','armazem','deposito_insumos','tanque_diesel') ORDER BY f.type, f.name` : [];
    const docs = ids.length ? await sql`
      SELECT d.id, d.kind, d.title, d.number, d.created_at, COALESCE(d.owner_org_id, d.viewer_orgs[1]) AS org_id
        FROM documents d WHERE d.owner_org_id IN ${sql(ids)} OR d.viewer_orgs && ${ids}::uuid[] ORDER BY d.created_at DESC LIMIT 60` : [];
    const [{ n: terras }] = await sql`SELECT COUNT(*)::int AS n FROM land_listings WHERE available`;
    const [{ n: criadas }] = await sql`SELECT COUNT(*)::int AS n FROM organizations WHERE created_by_user = ${uid} AND type = 'fazenda'`;
    const limit = Number(s.fazendas_por_pessoa ?? 1);
    return {
      farms, fields, silos, docs, terras_a_venda: terras,
      pode_criar: caps(ctx.user).includes('fazenda') && s.permitir_criar_fazenda !== false && (ctx.user!.is_admin || criadas < limit),
      kit: { capital_inicial_onc: Number(s.capital_inicial_onc ?? 2_000_000), propriedade_inicial_ha: Number(s.propriedade_inicial_ha ?? 50),
             silo_inicial_t: Number(s.silo_inicial_t ?? 1000), silo_preco_onc_por_t: Number(s.silo_preco_onc_por_t ?? 150), silo_max_t: Number(s.silo_max_t ?? 50_000) },
    };
  });

  r.post('/api/produtor/fazenda', 'user', async (ctx) => createFarm(ctx.user!, await ctx.body(), ctx.ip));
  r.post('/api/produtor/silos', 'user', async (ctx) => buildSilo(ctx.user!, await ctx.body(), ctx.ip));

  // ------------------------------------------------------------------ biblioteca de mídia (envio em pedaços de 1 MB)
  // Imagens, GIFs, vídeos, áudios e PDFs. Só administração e o cargo de Comunicação e Marketing enviam.
  r.post('/api/admin/media', 'user', async (ctx) => {
    const b = await ctx.body();
    // fotos do checklist e áudios do rastreador: qualquer motorista pode enviar (só imagem/áudio, limite menor)
    const tracker = b.categoria === 'rastreador';
    if (tracker) { if (!['imagem', 'audio'].includes(b.kind)) throw badRequest('No rastreador, envie só foto ou áudio'); rateLimit(`upl:${ctx.user!.id}`, 30, 600_000); }
    else requireCap(ctx.user, 'publicidade');
    const s = await allSettings();
    const an = s.anuncios ?? {}, pub = s.publicidade ?? {};
    const kind = v.oneOf(b.kind, 'tipo', ['imagem', 'video', 'audio', 'pdf'] as const);
    const mime = v.str(b.mime, 'formato', 6, 80).toLowerCase().split(';')[0].trim();
    if (!MIMES[kind].includes(mime)) {
      throw badRequest(kind === 'imagem' ? 'Imagem: use JPG, PNG, WEBP ou GIF' : kind === 'video' ? 'Vídeo: use MP4, MOV ou WEBM'
        : kind === 'audio' ? 'Áudio: use MP3, M4A, AAC, OGG, WEBM ou WAV' : 'Documento: use PDF');
    }
    const maxMb = tracker ? (kind === 'audio' ? 5 : 8) : Number(kind === 'video' ? an.video_max_mb ?? 80 : kind === 'imagem' ? an.imagem_max_mb ?? 8 : kind === 'audio' ? pub.audio_max_mb ?? 20 : pub.pdf_max_mb ?? 25);
    const size = v.int(Number(b.size), 'tamanho', 1, maxMb * 1024 * 1024);
    const categoria = b.categoria ? v.oneOf(b.categoria, 'categoria', ['geral', 'banner', 'logomarca', 'patrocinador', 'campanha', 'comunicado', 'broadcast', 'musica', 'documento', 'rastreador'] as const) : 'geral';
    const tags = Array.isArray(b.tags) ? b.tags.slice(0, 10).map((t: unknown) => v.str(t, 'etiqueta', 1, 30).toLowerCase()) : [];
    const dur = b.duration_s != null && Number.isFinite(Number(b.duration_s)) ? Math.max(0, Math.min(86400, Number(b.duration_s))) : null;
    const w = b.width ? v.int(Number(b.width), 'largura', 1, 20000) : null, h = b.height ? v.int(Number(b.height), 'altura', 1, 20000) : null;
    // limpa envios que ficaram pela metade há mais de 1 dia
    await sql`DELETE FROM media WHERE NOT complete AND created_at < now() - interval '1 day'`;
    const [m] = await sql`INSERT INTO media (kind, mime, size_bytes, chunks, name, created_by, categoria, tags, duration_s, width, height)
                          VALUES (${kind}, ${mime}, ${size}, ${Math.ceil(size / CHUNK)}, ${v.optStr(b.name, 'nome', 200)}, ${ctx.user!.id}, ${categoria}, ${tags},
                                  ${dur}, ${w}, ${h}) RETURNING id, chunks`;
    return { id: m.id, chunks: m.chunks, chunk_size: CHUNK };
  });

  r.put('/api/admin/media/:id/chunks/:idx', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'arquivo');
    const idx = v.int(Number(ctx.params.idx), 'pedaço', 0, 1999);
    const [m] = await sql`SELECT size_bytes::float8 AS size, chunks, complete, categoria, created_by FROM media WHERE id = ${id}`;
    if (!m) throw notFound('Envio não encontrado');
    if (!(m.categoria === 'rastreador' && m.created_by === ctx.user!.id)) requireCap(ctx.user, 'publicidade');
    if (m.complete) throw badRequest('Este arquivo já foi concluído');
    if (idx >= m.chunks) throw badRequest('Pedaço fora do arquivo');
    const expected = idx === m.chunks - 1 ? m.size - CHUNK * (m.chunks - 1) : CHUNK;
    if (Number(ctx.req.headers.get('content-length') ?? expected) > CHUNK) throw badRequest('Pedaço grande demais');
    const data = new Uint8Array(await ctx.req.arrayBuffer());
    if (data.length !== expected) throw badRequest(`Pedaço com tamanho errado (${data.length} de ${expected})`);
    await sql`INSERT INTO media_chunks (media_id, idx, data) VALUES (${id}, ${idx}, ${data}) ON CONFLICT (media_id, idx) DO UPDATE SET data = EXCLUDED.data`;
    return { ok: true };
  });

  r.post('/api/admin/media/:id/finish', 'user', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'arquivo');
    const [m] = await sql`SELECT size_bytes::float8 AS size, chunks, kind, mime, categoria, created_by FROM media WHERE id = ${id}`;
    if (!m) throw notFound('Envio não encontrado');
    if (!(m.categoria === 'rastreador' && m.created_by === ctx.user!.id)) requireCap(ctx.user, 'publicidade');
    const [c] = await sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(octet_length(data)), 0)::float8 AS bytes FROM media_chunks WHERE media_id = ${id}`;
    if (c.n !== m.chunks || c.bytes !== m.size) throw badRequest(`Envio incompleto (${c.n} de ${m.chunks} pedaços). Tente de novo.`);
    // o conteúdo precisa ser do tipo declarado; PDFs com código ativo são recusados
    const [first] = await sql`SELECT substring(data from 1 for 32) AS head FROM media_chunks WHERE media_id = ${id} AND idx = 0`;
    const bad = sniff(m.kind, new Uint8Array(first.head)) ?? (m.kind === 'pdf' ? pdfThreat(await readMedia(id)) : null);
    if (bad) {
      await sql`DELETE FROM media WHERE id = ${id}`;
      await audit(ctx.user!.id, 'arquivo_recusado', 'media', id, null, { motivo: bad, mime: m.mime }, ctx.ip);
      throw badRequest(bad);
    }
    await sql`UPDATE media SET complete = true WHERE id = ${id}`;
    if (m.kind !== 'imagem' || m.mime === 'image/gif') await enqueue(id, 'analisar', { max_paginas: (await allSettings()).publicidade?.pdf_max_paginas ?? 60 }, ctx.user!.id);
    await audit(ctx.user!.id, 'enviar_arquivo', 'media', id, null, { kind: m.kind, bytes: m.size }, ctx.ip);
    return { ok: true, id, url: `/media/${id}` };
  });

  r.get('/api/admin/media', 'user', async (ctx) => {
    requireCap(ctx.user, 'publicidade');
    const kind = ctx.query.get('kind'), cat = ctx.query.get('categoria'), q = ctx.query.get('q');
    const rows = await sql`
      SELECT m.id, m.kind, m.mime, m.size_bytes::float8 AS size, m.name, m.complete, m.created_at, m.categoria, m.tags, m.duration_s::float8, m.width, m.height,
             m.pages, m.processing, m.has_audio, u.name AS enviado_por,
             (SELECT id FROM media p WHERE p.parent_id = m.id AND p.role = 'poster' LIMIT 1) AS poster_id,
             (SELECT id FROM media p WHERE p.parent_id = m.id AND p.role = 'pagina' AND p.page_no = 1 LIMIT 1) AS capa_pdf_id,
             (SELECT COUNT(*)::int FROM media p WHERE p.parent_id = m.id AND p.role = 'pagina') AS paginas_prontas,
             (SELECT json_agg(json_build_object('id', p.id, 'role', p.role, 'duration_s', p.duration_s, 'size', p.size_bytes) ORDER BY p.created_at DESC)
                FROM media p WHERE p.parent_id = m.id AND p.role IN ('processado','mixado','otimizado')) AS derivados,
             (SELECT COUNT(*)::int FROM announcements a WHERE a.media_id = m.id)
               + (SELECT COUNT(*)::int FROM campaigns c WHERE m.id IN (c.media_id, c.narration_id) OR m.id = ANY(c.extra_media)) AS anuncios
        FROM media m LEFT JOIN users u ON u.id = m.created_by
       WHERE m.parent_id IS NULL AND m.complete
         ${kind ? sql`AND m.kind = ${kind}` : sql``} ${cat ? sql`AND m.categoria = ${cat}` : sql`AND m.categoria <> 'rastreador'`}
         ${q ? sql`AND (m.name ILIKE ${'%' + q + '%'} OR ${q.toLowerCase()} = ANY(m.tags))` : sql``}
       ORDER BY m.created_at DESC LIMIT 200`;
    const [t] = await sql`SELECT COALESCE(SUM(size_bytes), 0)::float8 AS bytes, COUNT(*)::int AS n FROM media`;
    return { files: rows, total_bytes: t.bytes, ferramentas: Object.fromEntries(Object.entries(tools()).map(([k, x]) => [k, !!x])) };
  });
  r.get('/api/admin/media/:id', 'user', async (ctx) => {
    requireCap(ctx.user, 'publicidade');
    const id = v.uuid(ctx.params.id, 'arquivo');
    const [m] = await sql`SELECT id, kind, mime, size_bytes::float8 AS size, name, categoria, tags, duration_s::float8, width, height, pages, processing, has_audio, created_at, parent_id, role
                            FROM media WHERE id = ${id}`;
    if (!m) throw notFound('Arquivo não encontrado');
    const children = await sql`SELECT id, kind, role, page_no, duration_s::float8, size_bytes::float8 AS size, created_at FROM media WHERE parent_id = ${id} ORDER BY role, page_no NULLS LAST, created_at`;
    const jobs = await sql`SELECT id, kind, status, error, result, created_at, finished_at FROM media_jobs WHERE media_id = ${id} ORDER BY id DESC LIMIT 20`;
    return { ...m, derivados: children, tarefas: jobs };
  });
  r.put('/api/admin/media/:id', 'user', async (ctx) => {
    requireCap(ctx.user, 'publicidade');
    const id = v.uuid(ctx.params.id, 'arquivo');
    const b = await ctx.body();
    const tags = Array.isArray(b.tags) ? b.tags.slice(0, 10).map((t: unknown) => v.str(t, 'etiqueta', 1, 30).toLowerCase()) : null;
    await sql`UPDATE media SET name = COALESCE(${v.optStr(b.name, 'nome', 200)}, name),
                               categoria = COALESCE(${b.categoria ? v.oneOf(b.categoria, 'categoria', ['geral', 'banner', 'logomarca', 'patrocinador', 'campanha', 'comunicado', 'broadcast', 'musica', 'documento'] as const) : null}, categoria),
                               tags = COALESCE(${tags}, tags) WHERE id = ${id}`;
    return { ok: true };
  });
  // Processamento sob demanda: cortar/ajustar áudio, narrar vídeo, otimizar vídeo, gerar páginas do PDF
  r.post('/api/admin/media/:id/process', 'user', async (ctx) => {
    requireCap(ctx.user, 'publicidade');
    const id = v.uuid(ctx.params.id, 'arquivo');
    const b = await ctx.body();
    const [m] = await sql`SELECT kind FROM media WHERE id = ${id} AND complete`;
    if (!m) throw notFound('Arquivo não encontrado');
    const job = v.oneOf(b.job, 'tarefa', ['analisar', 'paginas_pdf', 'audio', 'mixar', 'otimizar_video'] as const);
    const okKind = { analisar: ['video', 'audio', 'pdf', 'imagem'], paginas_pdf: ['pdf'], audio: ['audio'], mixar: ['video'], otimizar_video: ['video'] }[job];
    if (!okKind.includes(m.kind)) throw badRequest('Essa tarefa não serve para este tipo de arquivo');
    const params: any = {};
    if (job === 'audio') {
      params.inicio_s = v.num(b.inicio_s ?? 0, 'início', 0, 86400);
      params.fim_s = b.fim_s == null || b.fim_s === '' ? null : v.num(b.fim_s, 'fim', 0.5, 86400);
      if (params.fim_s != null && params.fim_s <= params.inicio_s) throw badRequest('O fim do corte precisa ser depois do início');
      params.ganho_db = v.num(b.ganho_db ?? 0, 'volume', -20, 20);
      params.fade_s = v.num(b.fade_s ?? 0.3, 'suavização', 0, 3);
    }
    if (job === 'mixar') {
      params.narracao_id = v.uuid(b.narracao_id, 'narração');
      params.musica_id = v.optUuid(b.musica_id, 'música');
      params.modo = v.oneOf(b.modo ?? 'abaixar', 'modo', ['abaixar', 'substituir'] as const);
      params.volume_video = v.num(b.volume_video ?? 0.25, 'volume do vídeo', 0, 1);
      params.volume_narracao = v.num(b.volume_narracao ?? 1, 'volume da narração', 0, 2);
      params.volume_musica = v.num(b.volume_musica ?? 0.15, 'volume da música', 0, 1);
      params.atraso_s = v.num(b.atraso_s ?? 0, 'atraso', 0, 600);
    }
    if (job === 'paginas_pdf') params.max_paginas = Number((await allSettings()).publicidade?.pdf_max_paginas ?? 60);
    const jid = await enqueue(id, job, params, ctx.user!.id);
    if (!jid) throw badRequest('Este servidor não tem as ferramentas de processamento (ffmpeg/poppler). O arquivo original continua disponível.');
    await audit(ctx.user!.id, 'processar_arquivo', 'media', id, null, { job, params }, ctx.ip);
    return { ok: true, job_id: jid };
  });
  r.del('/api/admin/media/:id', 'user', async (ctx) => {
    requireCap(ctx.user, 'publicidade');
    const id = v.uuid(ctx.params.id, 'arquivo');
    const [a] = await sql`SELECT 1 FROM announcements a WHERE a.media_id = ${id} AND a.ended_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > now())`;
    if (a) throw badRequest('Este arquivo está num anúncio no ar. Encerre o anúncio antes de excluir.');
    const [c] = await sql`SELECT title FROM campaigns c WHERE c.status IN ('ativa','agendada','pausada') AND (${id} IN (c.media_id, c.narration_id) OR ${id} = ANY(c.extra_media)) LIMIT 1`;
    if (c) throw badRequest(`Este arquivo está na campanha "${c.title}". Encerre ou troque o arquivo antes de excluir.`);
    const [sp] = await sql`SELECT name FROM sponsors WHERE ${id} IN (logo_id, banner_id, video_id, catalog_id) OR ${id} = ANY(gallery) LIMIT 1`;
    if (sp) throw badRequest(`Este arquivo é usado pelo patrocinador "${sp.name}".`);
    await sql`DELETE FROM media WHERE id = ${id}`;
    await audit(ctx.user!.id, 'excluir_arquivo', 'media', id, null, null, ctx.ip);
    return { ok: true };
  });

  // Terras à venda: garante o mínimo quando alguém abre a página
  r.post('/api/land/refresh', 'user', async (ctx) => { requireCap(ctx.user, 'fazenda'); return { criadas: await ensureLandListings() }; });
}

/** Entrega um arquivo dos anúncios em /media/<id>, com suporte a trechos (Range) — o iPhone exige para vídeo. */
export async function serveMedia(req: Request, id: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response('Não encontrado', { status: 404 });
  const [m] = await sql`SELECT mime, size_bytes::float8 AS size, chunks, name FROM media WHERE id = ${id} AND complete`;
  if (!m) return new Response('Não encontrado', { status: 404 });
  const size: number = m.size;
  const base: Record<string, string> = { 'content-type': m.mime, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
  if (new URL(req.url).searchParams.get('download')) {
    const file = `${String(m.name ?? 'arquivo').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'arquivo'}.${EXT[m.mime] ?? 'bin'}`.replace(/(\.[a-z0-9]+)\.\1$/i, '$1');
    base['content-disposition'] = `attachment; filename="${file.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file)}`;
  }
  if (m.mime === 'application/pdf') base['content-security-policy'] = "sandbox; default-src 'none'";
  const range = req.headers.get('range');
  let start = 0, end = size - 1, partial = false;
  if (range) {
    const mm = range.match(/^bytes=(\d*)-(\d*)$/);
    if (!mm || (mm[1] === '' && mm[2] === '')) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    if (mm[1] === '') { start = Math.max(0, size - Number(mm[2])); } else { start = Number(mm[1]); if (mm[2] !== '') end = Math.min(size - 1, Number(mm[2])); }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    end = Math.min(end, start + 4 * CHUNK - 1); // no máximo 4 MB por resposta
    partial = true;
  }
  if (req.method === 'HEAD') return new Response(null, { status: partial ? 206 : 200, headers: { ...base, 'content-length': String(end - start + 1), ...(partial ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
  const first = Math.floor(start / CHUNK), last = Math.floor(end / CHUNK);
  let i = first;
  const body = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      if (i > last) { ctrl.close(); return; }
      const [c] = await sql`SELECT data FROM media_chunks WHERE media_id = ${id} AND idx = ${i}`;
      if (!c) { ctrl.error(new Error('pedaço ausente')); return; }
      const buf: Uint8Array = c.data;
      const from = i === first ? start - i * CHUNK : 0;
      const to = i === last ? end - i * CHUNK + 1 : buf.length;
      ctrl.enqueue(buf.subarray(from, to));
      i++;
    },
  });
  return new Response(body, { status: partial ? 206 : 200,
    headers: { ...base, 'content-length': String(end - start + 1), ...(partial ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
}
