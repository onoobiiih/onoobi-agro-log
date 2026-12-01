// v0.4 — Produtor Rural (painel da fazenda) e arquivos dos anúncios (imagens e vídeos enviados do celular).
import { audit } from '../audit';
import { caps, requireCap } from '../auth';
import { sql } from '../db';
import { badRequest, notFound } from '../errors';
import { v, type Router } from '../http';
import { allSettings } from '../settings';
import { buildSilo, createFarm, ensureLandListings } from '../services/farmstart';

export const CHUNK = 1024 * 1024; // 1 MB por pedaço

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

  // ------------------------------------------------------------------ arquivos dos anúncios (envio em pedaços de 1 MB)
  r.post('/api/admin/media', 'admin', async (ctx) => {
    const b = await ctx.body();
    const s = (await allSettings()).anuncios ?? {};
    const kind = v.oneOf(b.kind, 'tipo', ['imagem', 'video'] as const);
    const mime = v.str(b.mime, 'formato', 6, 80).toLowerCase();
    if (!new RegExp(`^${kind === 'imagem' ? 'image' : 'video'}/[a-z0-9.+-]+$`).test(mime)) throw badRequest('Formato de arquivo não aceito');
    if (kind === 'imagem' && !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) throw badRequest('Imagem: use JPG, PNG, WEBP ou GIF');
    const maxMb = Number(kind === 'video' ? s.video_max_mb ?? 80 : s.imagem_max_mb ?? 8);
    const size = v.int(Number(b.size), 'tamanho', 1, maxMb * 1024 * 1024);
    // limpa envios que ficaram pela metade há mais de 1 dia
    await sql`DELETE FROM media WHERE NOT complete AND created_at < now() - interval '1 day'`;
    const [m] = await sql`INSERT INTO media (kind, mime, size_bytes, chunks, name, created_by)
                          VALUES (${kind}, ${mime}, ${size}, ${Math.ceil(size / CHUNK)}, ${v.optStr(b.name, 'nome', 200)}, ${ctx.user!.id}) RETURNING id, chunks`;
    return { id: m.id, chunks: m.chunks, chunk_size: CHUNK };
  });

  r.put('/api/admin/media/:id/chunks/:idx', 'admin', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'arquivo');
    const idx = v.int(Number(ctx.params.idx), 'pedaço', 0, 1999);
    const [m] = await sql`SELECT size_bytes::float8 AS size, chunks, complete FROM media WHERE id = ${id}`;
    if (!m) throw notFound('Envio não encontrado');
    if (m.complete) throw badRequest('Este arquivo já foi concluído');
    if (idx >= m.chunks) throw badRequest('Pedaço fora do arquivo');
    const expected = idx === m.chunks - 1 ? m.size - CHUNK * (m.chunks - 1) : CHUNK;
    if (Number(ctx.req.headers.get('content-length') ?? expected) > CHUNK) throw badRequest('Pedaço grande demais');
    const data = new Uint8Array(await ctx.req.arrayBuffer());
    if (data.length !== expected) throw badRequest(`Pedaço com tamanho errado (${data.length} de ${expected})`);
    await sql`INSERT INTO media_chunks (media_id, idx, data) VALUES (${id}, ${idx}, ${data}) ON CONFLICT (media_id, idx) DO UPDATE SET data = EXCLUDED.data`;
    return { ok: true };
  });

  r.post('/api/admin/media/:id/finish', 'admin', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'arquivo');
    const [m] = await sql`SELECT size_bytes::float8 AS size, chunks, kind FROM media WHERE id = ${id}`;
    if (!m) throw notFound('Envio não encontrado');
    const [c] = await sql`SELECT COUNT(*)::int AS n, COALESCE(SUM(octet_length(data)), 0)::float8 AS bytes FROM media_chunks WHERE media_id = ${id}`;
    if (c.n !== m.chunks || c.bytes !== m.size) throw badRequest(`Envio incompleto (${c.n} de ${m.chunks} pedaços). Tente de novo.`);
    await sql`UPDATE media SET complete = true WHERE id = ${id}`;
    await audit(ctx.user!.id, 'enviar_arquivo', 'media', id, null, { kind: m.kind, bytes: m.size }, ctx.ip);
    return { ok: true, id, url: `/media/${id}` };
  });

  r.get('/api/admin/media', 'admin', async () => {
    const rows = await sql`SELECT m.id, m.kind, m.mime, m.size_bytes::float8 AS size, m.name, m.complete, m.created_at,
                                  (SELECT COUNT(*)::int FROM announcements a WHERE a.media_id = m.id) AS anuncios
                             FROM media m ORDER BY m.created_at DESC LIMIT 100`;
    const [t] = await sql`SELECT COALESCE(SUM(size_bytes), 0)::float8 AS bytes FROM media`;
    return { files: rows, total_bytes: t.bytes };
  });
  r.del('/api/admin/media/:id', 'admin', async (ctx) => {
    const id = v.uuid(ctx.params.id, 'arquivo');
    const [a] = await sql`SELECT 1 FROM announcements a WHERE a.media_id = ${id} AND a.ended_at IS NULL AND (a.ends_at IS NULL OR a.ends_at > now())`;
    if (a) throw badRequest('Este arquivo está num anúncio no ar. Encerre o anúncio antes de excluir.');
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
  const [m] = await sql`SELECT mime, size_bytes::float8 AS size, chunks FROM media WHERE id = ${id} AND complete`;
  if (!m) return new Response('Não encontrado', { status: 404 });
  const size: number = m.size;
  const base = { 'content-type': m.mime, 'accept-ranges': 'bytes', 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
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
