// Executa as migrations de database/migrations em ordem, uma vez cada, em transação.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from './db';

const DIR = process.env.MIGRATIONS_DIR ?? new URL('../../database/migrations', import.meta.url).pathname;

export async function migrate(log = true) {
  await sql`CREATE TABLE IF NOT EXISTS public.onoobi_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql`SELECT name FROM public.onoobi_migrations`).map((r: any) => r.name));
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  const pending = files.filter((f) => !done.has(f));
  if (pending.length && process.env.MIGRATE_BACKUP !== 'off') await backupBeforeMigrate(pending[0], log);
  for (const f of files) {
    if (done.has(f)) continue;
    const text = readFileSync(join(DIR, f), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`INSERT INTO public.onoobi_migrations (name) VALUES (${f})`;
    });
    if (log) console.log(`[migrate] aplicada ${f}`);
  }
}

/**
 * Cópia de segurança antes de mudar o banco: todas as tabelas do app são copiadas para um esquema
 * onoobi_backup_<data>_<migration> (menos os pedaços de arquivos de mídia e as amostras de trajeto, que são grandes).
 * Ficam as 3 cópias mais recentes. Em banco vazio (instalação nova) não há o que copiar.
 */
export async function backupBeforeMigrate(next: string, log: boolean) {
  const [has] = await sql`SELECT to_regclass('onoobi.users') AS t`;
  if (!has?.t) return;
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM onoobi.users`;
  if (!n) return;
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const schema = `onoobi_backup_${stamp}_${next.replace(/\.sql$/, '').replace(/[^a-z0-9_]/gi, '_').slice(0, 30)}`.toLowerCase();
  const skip = new Set(['media_chunks', 'telemetry_samples']);
  const tables = (await sql`SELECT tablename FROM pg_tables WHERE schemaname = 'onoobi' ORDER BY tablename`).map((r: any) => r.tablename as string).filter((t) => !skip.has(t));
  await sql.begin(async (tx) => {
    await tx.unsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    for (const t of tables) await tx.unsafe(`CREATE TABLE "${schema}"."${t}" AS TABLE onoobi."${t}"`);
  });
  const old = (await sql`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'onoobi_backup_%' ORDER BY nspname DESC`).map((r: any) => r.nspname as string);
  for (const s1 of old.slice(3)) await sql.unsafe(`DROP SCHEMA "${s1}" CASCADE`);
  if (log) console.log(`[migrate] cópia de segurança em ${schema} (${tables.length} tabelas)`);
}

if (import.meta.main) {
  await migrate();
  console.log('[migrate] banco atualizado');
  await sql.close();
}
