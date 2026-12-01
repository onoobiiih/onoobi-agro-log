// Executa as migrations de database/migrations em ordem, uma vez cada, em transação.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from './db';

const DIR = process.env.MIGRATIONS_DIR ?? new URL('../../database/migrations', import.meta.url).pathname;

export async function migrate(log = true) {
  await sql`CREATE TABLE IF NOT EXISTS public.onoobi_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql`SELECT name FROM public.onoobi_migrations`).map((r: any) => r.name));
  const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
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

if (import.meta.main) {
  await migrate();
  console.log('[migrate] banco atualizado');
  await sql.close();
}
