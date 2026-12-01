import { SQL } from 'bun';
import { config } from './config';

export function createDb(url = config.databaseUrl) {
  return new SQL({
    url,
    max: 20,
    idleTimeout: 30,
    connection: { search_path: 'onoobi,public', TimeZone: 'UTC' },
  });
}

export const sql = createDb();
export type Db = typeof sql;

/** Converte números que o driver devolve como texto (numeric/bigint). */
export const num = (v: unknown): number => (v == null ? 0 : typeof v === 'number' ? v : Number(v));
export const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));

export const centsToOnc = (c: unknown) => Math.round(num(c)) / 100;
export const oncToCents = (v: number) => Math.round(v * 100);
