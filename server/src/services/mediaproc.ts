// Biblioteca de mídia: validação do conteúdo dos arquivos e processamento em segundo plano
// (duração e capa de vídeos, páginas de PDF em imagem, corte/volume de áudio, narração sobre vídeo, vídeo otimizado).
// Usa ffmpeg/ffprobe e poppler (pdftoppm/pdfinfo) quando existem no servidor; sem eles o app continua funcionando
// com o arquivo original (o processamento aparece como "indisponível").
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql, type Db } from '../db';
import { publish } from '../realtime';

export const CHUNK = 1024 * 1024;

export function tools() {
  const w = (n: string) => Bun.which(n) ?? null;
  return { ffmpeg: w('ffmpeg'), ffprobe: w('ffprobe'), pdftoppm: w('pdftoppm'), pdfinfo: w('pdfinfo'), nice: w('nice') };
}

export const MIMES: Record<string, string[]> = {
  imagem: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'],
  video: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/3gpp'],
  audio: ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm', 'audio/wav', 'audio/x-wav', 'audio/wave'],
  pdf: ['application/pdf'],
};
export const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'video/x-m4v': 'm4v', 'video/3gpp': '3gp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'application/pdf': 'pdf',
};

const ascii = (b: Uint8Array, from: number, len: number) => String.fromCharCode(...b.subarray(from, from + len));
/** Confere a "assinatura" do arquivo com o tipo declarado (impede, por exemplo, um executável com nome de imagem). */
export function sniff(kind: string, head: Uint8Array): string | null {
  const isFtyp = ascii(head, 4, 4) === 'ftyp';
  const ebml = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
  const riff = ascii(head, 0, 4) === 'RIFF';
  switch (kind) {
    case 'imagem':
      if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return null;
      if (head[0] === 0x89 && ascii(head, 1, 3) === 'PNG') return null;
      if (ascii(head, 0, 4) === 'GIF8') return null;
      if (riff && ascii(head, 8, 4) === 'WEBP') return null;
      return 'O arquivo não é uma imagem JPG, PNG, WEBP ou GIF válida';
    case 'video':
      if (isFtyp || ebml) return null;
      return 'O arquivo não é um vídeo MP4, MOV ou WEBM válido';
    case 'audio':
      if (isFtyp || ebml || ascii(head, 0, 4) === 'OggS' || ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)
          || (riff && ascii(head, 8, 4) === 'WAVE')) return null;
      return 'O arquivo não é um áudio MP3, M4A, AAC, OGG, WEBM ou WAV válido';
    case 'pdf':
      return ascii(head, 0, 5) === '%PDF-' ? null : 'O arquivo não é um PDF válido';
  }
  return 'Tipo de arquivo não aceito';
}

/** PDFs com código ativo (JavaScript, abrir programas, arquivos embutidos) são recusados. */
export function pdfThreat(bytes: Uint8Array): string | null {
  const s = Buffer.from(bytes).toString('latin1');
  const found = ['/JavaScript', '/JS ', '/JS(', '/JS<', '/Launch', '/EmbeddedFile', '/RichMedia', '/XFA'].filter((k) => s.includes(k));
  return found.length ? `PDF recusado por segurança: contém ${found.map((f) => f.replace(/[ (<]$/, '')).join(', ')} (código ativo ou arquivo embutido). Exporte o PDF de novo sem esses recursos.` : null;
}

export async function readMedia(id: string, db: Db = sql): Promise<Uint8Array> {
  const rows = await db`SELECT data FROM media_chunks WHERE media_id = ${id} ORDER BY idx`;
  return Buffer.concat(rows.map((r: any) => Buffer.from(r.data)));
}

/** Grava um arquivo pronto na biblioteca (em pedaços de 1 MB). */
export async function storeBytes(bytes: Uint8Array, meta: { kind: string; mime: string; role?: string; parent_id?: string | null; page_no?: number | null; name?: string | null;
  categoria?: string; created_by?: string | null; duration_s?: number | null; width?: number | null; height?: number | null; has_audio?: boolean | null; info?: any }): Promise<string> {
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  return sql.begin(async (tx) => {
    const [m] = await tx`INSERT INTO media (kind, mime, size_bytes, chunks, name, complete, created_by, categoria, role, parent_id, page_no, duration_s, width, height, has_audio, info)
      VALUES (${meta.kind}, ${meta.mime}, ${bytes.length}, ${chunks}, ${meta.name ?? null}, true, ${meta.created_by ?? null}, ${meta.categoria ?? 'geral'}, ${meta.role ?? 'original'},
              ${meta.parent_id ?? null}, ${meta.page_no ?? null}, ${meta.duration_s ?? null}, ${meta.width ?? null}, ${meta.height ?? null}, ${meta.has_audio ?? null}, ${meta.info ?? {}})
      RETURNING id`;
    for (let i = 0; i < chunks; i++) await tx`INSERT INTO media_chunks (media_id, idx, data) VALUES (${m.id}, ${i}, ${bytes.subarray(i * CHUNK, (i + 1) * CHUNK)})`;
    return m.id as string;
  });
}

export async function enqueue(mediaId: string, kind: string, params: any = {}, userId: string | null = null, db: Db = sql): Promise<number | null> {
  const t = tools();
  const need = kind === 'paginas_pdf' ? t.pdftoppm : kind === 'analisar' ? (t.ffprobe || t.pdfinfo) : t.ffmpeg;
  if (!need) { await db`UPDATE media SET processing = 'indisponivel' WHERE id = ${mediaId}`; return null; }
  const [j] = await db`INSERT INTO media_jobs (media_id, kind, params, created_by) VALUES (${mediaId}, ${kind}, ${params}, ${userId}) RETURNING id`;
  await db`UPDATE media SET processing = 'pendente' WHERE id = ${mediaId} AND processing <> 'processando'`;
  return j.id;
}

async function run(cmd: string[], timeoutMs = 10 * 60_000): Promise<{ code: number; out: string; err: string }> {
  const t = tools();
  const full = t.nice ? [t.nice, '-n', '10', ...cmd] : cmd;
  const p = Bun.spawn(full, { stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => p.kill(), timeoutMs);
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  const code = await p.exited;
  clearTimeout(timer);
  return { code, out, err };
}

async function probe(file: string): Promise<{ duration: number | null; width: number | null; height: number | null; has_audio: boolean; has_video: boolean }> {
  const t = tools();
  const r = await run([t.ffprobe!, '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 60_000);
  const j = JSON.parse(r.out || '{}');
  const v = (j.streams ?? []).find((s: any) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const a = (j.streams ?? []).find((s: any) => s.codec_type === 'audio');
  let duration = Number(j.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    // gravações do navegador (WEBM) às vezes não trazem a duração: mede decodificando
    const d = await run([t.ffmpeg!, '-hide_banner', '-i', file, '-f', 'null', '-'], 5 * 60_000);
    const all = [...d.err.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const last = all[all.length - 1];
    duration = last ? Number(last[1]) * 3600 + Number(last[2]) * 60 + Number(last[3]) : NaN;
  }
  return { duration: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 100) / 100 : null, width: v?.width ?? null, height: v?.height ?? null,
           has_audio: !!a, has_video: !!v };
}

async function writeTemp(dir: string, id: string, mime: string, db: Db = sql): Promise<string> {
  const f = join(dir, `${id}.${EXT[mime] ?? 'bin'}`);
  await Bun.write(f, await readMedia(id, db));
  return f;
}

const progress = (media_id: string, status: string, extra: any = {}) => publish('staff', { type: 'media_job', media_id, status, ...extra });

async function runJob(job: any) {
  const t = tools();
  const [m] = await sql`SELECT id, kind, mime, name, categoria, created_by, has_audio, duration_s::float8 FROM media WHERE id = ${job.media_id}`;
  if (!m) throw new Error('arquivo não existe mais');
  const dir = await mkdtemp(join(tmpdir(), 'onoobi-media-'));
  try {
    const src = await writeTemp(dir, m.id, m.mime);
    const p = job.params ?? {};
    if (job.kind === 'analisar') {
      if (m.kind === 'pdf') {
        const r = await run([t.pdfinfo!, src], 60_000);
        const pages = Number(r.out.match(/Pages:\s+(\d+)/)?.[1] ?? 0) || null;
        await sql`UPDATE media SET pages = ${pages} WHERE id = ${m.id}`;
        if (pages && t.pdftoppm) await enqueue(m.id, 'paginas_pdf', {}, job.created_by);
        return { pages };
      }
      const info = await probe(src);
      await sql`UPDATE media SET duration_s = COALESCE(${info.duration}, duration_s), width = COALESCE(${info.width}, width), height = COALESCE(${info.height}, height),
                                 has_audio = ${info.has_audio} WHERE id = ${m.id}`;
      if (m.kind === 'video' && info.has_video) {
        const out = join(dir, 'poster.jpg');
        const at = Math.min(1, (info.duration ?? 2) / 2);
        const r = await run([t.ffmpeg!, '-y', '-v', 'error', '-ss', String(at), '-i', src, '-frames:v', '1', '-vf', "scale='min(960,iw)':-2", '-q:v', '4', out], 120_000);
        if (r.code === 0) {
          await sql`DELETE FROM media WHERE parent_id = ${m.id} AND role = 'poster'`;
          await storeBytes(new Uint8Array(await Bun.file(out).arrayBuffer()), { kind: 'imagem', mime: 'image/jpeg', role: 'poster', parent_id: m.id, name: `${m.name ?? 'vídeo'} (capa)`, created_by: m.created_by });
        }
      }
      return info;
    }
    if (job.kind === 'paginas_pdf') {
      const max = Number(p.max_paginas ?? 60);
      const prefix = join(dir, 'pg');
      const r = await run([t.pdftoppm!, '-jpeg', '-jpegopt', 'quality=82', '-scale-to', '1400', '-f', '1', '-l', String(max), src, prefix], 10 * 60_000);
      if (r.code !== 0) throw new Error(`pdftoppm: ${r.err.slice(0, 200)}`);
      const files = (await readdir(dir)).filter((f) => f.startsWith('pg-') && f.endsWith('.jpg')).sort();
      await sql`DELETE FROM media WHERE parent_id = ${m.id} AND role = 'pagina'`;
      for (const f of files) {
        const n = Number(f.match(/pg-0*(\d+)\.jpg$/)?.[1] ?? 0);
        await storeBytes(new Uint8Array(await Bun.file(join(dir, f)).arrayBuffer()), { kind: 'imagem', mime: 'image/jpeg', role: 'pagina', parent_id: m.id, page_no: n, name: `${m.name ?? 'PDF'} — página ${n}`, created_by: m.created_by });
      }
      return { paginas: files.length };
    }
    if (job.kind === 'audio') {
      // corte, volume e suavização; saída AAC (toca em iPhone, Android e computador)
      const ini = Math.max(0, Number(p.inicio_s ?? 0)), fim = p.fim_s != null ? Number(p.fim_s) : null;
      const gain = Math.max(-20, Math.min(20, Number(p.ganho_db ?? 0)));
      const fade = Math.max(0, Math.min(3, Number(p.fade_s ?? 0.3)));
      const len = fim != null ? Math.max(0.5, fim - ini) : null;
      const af = [`volume=${gain}dB`, fade ? `afade=t=in:d=${fade}` : null, fade && len ? `afade=t=out:st=${Math.max(0, len - fade)}:d=${fade}` : null].filter(Boolean).join(',');
      const out = join(dir, 'out.m4a');
      const r = await run([t.ffmpeg!, '-y', '-v', 'error', '-ss', String(ini), ...(len ? ['-t', String(len)] : []), '-i', src, '-vn', '-af', af, '-ac', '1', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out]);
      if (r.code !== 0) throw new Error(`ffmpeg: ${r.err.slice(0, 300)}`);
      const info = await probe(out);
      await sql`DELETE FROM media WHERE parent_id = ${m.id} AND role = 'processado'`;
      const id = await storeBytes(new Uint8Array(await Bun.file(out).arrayBuffer()), { kind: 'audio', mime: 'audio/mp4', role: 'processado', parent_id: m.id, name: `${m.name ?? 'áudio'} (editado)`,
        created_by: m.created_by, duration_s: info.duration, has_audio: true, info: { inicio_s: ini, fim_s: fim, ganho_db: gain } });
      return { id, duration_s: info.duration };
    }
    if (job.kind === 'mixar') {
      // narração sobre o vídeo: abaixa ou substitui o som original; música de fundo opcional
      const [nar] = await sql`SELECT id, mime FROM media WHERE id = ${p.narracao_id} AND kind = 'audio' AND complete`;
      if (!nar) throw new Error('narração não encontrada');
      const narF = await writeTemp(dir, nar.id, nar.mime);
      const inputs = ['-i', src, '-i', narF];
      let musF: string | null = null;
      if (p.musica_id) {
        const [mus] = await sql`SELECT id, mime FROM media WHERE id = ${p.musica_id} AND kind = 'audio' AND complete`;
        if (mus) { musF = await writeTemp(dir, mus.id, mus.mime); inputs.push('-stream_loop', '-1', '-i', musF); }
      }
      const delay = Math.max(0, Math.round(Number(p.atraso_s ?? 0) * 1000));
      const vNar = Math.max(0, Math.min(2, Number(p.volume_narracao ?? 1)));
      const vVid = p.modo === 'substituir' ? 0 : Math.max(0, Math.min(1, Number(p.volume_video ?? 0.25)));
      const vMus = Math.max(0, Math.min(1, Number(p.volume_musica ?? 0.15)));
      const parts = [`[1:a]adelay=${delay}|${delay},volume=${vNar}[n]`];
      const mixIn = ['[n]'];
      if (m.has_audio && vVid > 0) { parts.push(`[0:a]volume=${vVid}[v]`); mixIn.push('[v]'); }
      if (musF) { parts.push(`[2:a]volume=${vMus}[m]`); mixIn.push('[m]'); }
      parts.push(`${mixIn.join('')}amix=inputs=${mixIn.length}:duration=first:normalize=0[a]`);
      const out = join(dir, 'out.mp4');
      const r = await run([t.ffmpeg!, '-y', '-v', 'error', ...inputs, '-filter_complex', parts.join(';'), '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k',
        '-shortest', '-movflags', '+faststart', out]);
      if (r.code !== 0) throw new Error(`ffmpeg: ${r.err.slice(0, 300)}`);
      const info = await probe(out);
      const id = await storeBytes(new Uint8Array(await Bun.file(out).arrayBuffer()), { kind: 'video', mime: 'video/mp4', role: 'mixado', parent_id: m.id, name: `${m.name ?? 'vídeo'} (com narração)`,
        created_by: job.created_by ?? m.created_by, duration_s: info.duration, width: info.width, height: info.height, has_audio: true, info: { modo: p.modo ?? 'abaixar', narracao_id: nar.id } });
      return { id, duration_s: info.duration };
    }
    if (job.kind === 'otimizar_video') {
      const out = join(dir, 'out.mp4');
      const r = await run([t.ffmpeg!, '-y', '-v', 'error', '-i', src, '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out], 30 * 60_000);
      if (r.code !== 0) throw new Error(`ffmpeg: ${r.err.slice(0, 300)}`);
      const info = await probe(out);
      await sql`DELETE FROM media WHERE parent_id = ${m.id} AND role = 'otimizado'`;
      const id = await storeBytes(new Uint8Array(await Bun.file(out).arrayBuffer()), { kind: 'video', mime: 'video/mp4', role: 'otimizado', parent_id: m.id, name: `${m.name ?? 'vídeo'} (otimizado)`,
        created_by: m.created_by, duration_s: info.duration, width: info.width, height: info.height, has_audio: info.has_audio });
      return { id };
    }
    throw new Error(`tarefa desconhecida: ${job.kind}`);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

let busy = false;
/** Processa as tarefas pendentes, uma de cada vez (chamado a cada poucos segundos e pelos testes). */
export async function processMediaJobs(max = 3): Promise<number> {
  if (busy) return 0;
  busy = true;
  let done = 0;
  try {
    for (; done < max; done++) {
      const [job] = await sql`UPDATE media_jobs SET status = 'processando', started_at = now()
                               WHERE id = (SELECT id FROM media_jobs WHERE status = 'pendente' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
      if (!job) break;
      await sql`UPDATE media SET processing = 'processando' WHERE id = ${job.media_id}`;
      progress(job.media_id, 'processando', { job: job.kind });
      try {
        const result = await runJob(job);
        await sql`UPDATE media_jobs SET status = 'pronto', result = ${result ?? {}}, finished_at = now() WHERE id = ${job.id}`;
        const [left] = await sql`SELECT COUNT(*)::int AS n FROM media_jobs WHERE media_id = ${job.media_id} AND status IN ('pendente','processando')`;
        if (!left.n) await sql`UPDATE media SET processing = 'pronto' WHERE id = ${job.media_id}`;
        progress(job.media_id, 'pronto', { job: job.kind, result });
      } catch (e: any) {
        await sql`UPDATE media_jobs SET status = 'falhou', error = ${String(e?.message ?? e).slice(0, 500)}, finished_at = now() WHERE id = ${job.id}`;
        await sql`UPDATE media SET processing = 'falhou' WHERE id = ${job.media_id}`;
        progress(job.media_id, 'falhou', { job: job.kind, error: String(e?.message ?? e).slice(0, 200) });
      }
    }
  } finally { busy = false; }
  return done;
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startMediaLoop(ms = 4000) {
  if (timer) return;
  // tarefas que ficaram "processando" quando o servidor reiniciou voltam para a fila
  sql`UPDATE media_jobs SET status = 'pendente' WHERE status = 'processando'`.catch(() => {});
  timer = setInterval(() => { processMediaJobs().catch((e) => console.error('[mídia]', e)); }, ms);
  (timer as any).unref?.();
}
