// Configuração via variáveis de ambiente (veja .env.example na raiz do projeto).
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name: string, devDefault: string): string {
  const v = env[name];
  if (v) return v;
  if (isProd) throw new Error(`Variável de ambiente obrigatória ausente: ${name}`);
  return devDefault;
}

const jwtSecret = required('JWT_SECRET', 'dev-only-jwt-secret-troque-em-producao');
const dataKeyRaw = required('DATA_ENCRYPTION_KEY', 'dev-only-data-key-troque-em-producao');

export const config = {
  isProd,
  port: Number(env.PORT ?? 8080),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/onoobi',
  jwtSecret,
  // Chave AES-256 derivada (aceita qualquer texto; em produção use 32+ caracteres aleatórios)
  dataKey: createHash('sha256').update(dataKeyRaw).digest(),
  jwtTtlSeconds: Number(env.JWT_TTL_SECONDS ?? 60 * 60 * 12),
  webDist: resolve(env.WEB_DIST ?? new URL('../../web/dist', import.meta.url).pathname), // absoluto e normalizado (aceita caminhos com ..)
  workerEnabled: env.WORKER !== 'off',
  weatherProvider: (env.WEATHER_PROVIDER ?? 'open-meteo') as 'open-meteo' | 'off',
  openMeteoUrl: env.OPEN_METEO_URL ?? 'https://api.open-meteo.com/v1/forecast',
  corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  maxBodyBytes: 512 * 1024,
};

if (!isProd && (!env.JWT_SECRET || !env.DATA_ENCRYPTION_KEY)) {
  console.warn('[config] Usando segredos de desenvolvimento. Defina JWT_SECRET e DATA_ENCRYPTION_KEY em produção.');
}
