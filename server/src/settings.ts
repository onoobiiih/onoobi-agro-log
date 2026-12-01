import { sql } from './db';

let cache: { at: number; values: Record<string, any> } | null = null;

export async function allSettings(): Promise<Record<string, any>> {
  if (cache && Date.now() - cache.at < 10_000) return cache.values;
  const rows = await sql`SELECT key, value FROM settings`;
  const values = Object.fromEntries(rows.map((r: any) => [r.key, r.value]));
  cache = { at: Date.now(), values };
  return values;
}

export async function setting<T = any>(key: string): Promise<T> {
  return (await allSettings())[key] as T;
}

export function invalidateSettings() { cache = null; }
