-- =============================================================================
-- ONOOBI AGRO LOG — 0007 Telemetria (ONOOBI CONNECT), mapeamento do jogo,
-- notificações e integrações (Discord)
--
-- Coordenadas do jogo (x, z do ETS2) NÃO são coordenadas geográficas: ficam em
-- colunas próprias (game_x, game_z) e nunca são misturadas com lat/lon.
-- =============================================================================
SET search_path = onoobi, public;

-- ---------------------------------------------------------------------------
-- Pareamento por código (fluxo de dispositivo):
-- 1) o ONOOBI CONNECT pede um código ao servidor e o mostra na tela do PC;
-- 2) o motorista digita o código no app (autenticado);
-- 3) o CONNECT recebe um segredo de dispositivo e passa a assinar cada envio (HMAC).
-- O segredo nunca passa pelo celular.
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.telemetry_pairing_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL,
  poll_token_hash    text NOT NULL UNIQUE,
  device_name        text NOT NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  claimed_by_user_id uuid REFERENCES onoobi.users(id),
  claimed_at         timestamptz,
  device_id          uuid,
  delivered_at       timestamptz,
  failed_attempts    integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX pairing_code_active_uq ON onoobi.telemetry_pairing_requests (code) WHERE claimed_at IS NULL;

CREATE TABLE onoobi.telemetry_devices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  name           text NOT NULL,
  secret_enc     text NOT NULL,          -- segredo cifrado com AES-256-GCM (chave do servidor)
  last_seq       bigint NOT NULL DEFAULT 0,
  last_seen_at   timestamptz,
  plugin_version text,
  game           text,
  revoked_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.telemetry_state (
  user_id      uuid PRIMARY KEY REFERENCES onoobi.users(id) ON DELETE CASCADE,
  device_id    uuid REFERENCES onoobi.telemetry_devices(id) ON DELETE SET NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  data         jsonb NOT NULL DEFAULT '{}'::jsonb,
  trip         jsonb NOT NULL DEFAULT '{}'::jsonb      -- acumuladores da viagem ativa
);

CREATE TABLE onoobi.telemetry_events (
  id         bigserial PRIMARY KEY,
  device_id  uuid REFERENCES onoobi.telemetry_devices(id) ON DELETE SET NULL,
  user_id    uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  load_id    uuid REFERENCES onoobi.freight_loads(id),
  at         timestamptz NOT NULL DEFAULT now(),
  type       text NOT NULL,
  origin     text NOT NULL DEFAULT 'telemetria' CHECK (origin IN ('telemetria','estimado','declarado','sistema')),
  data       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX telemetry_events_user_idx ON onoobi.telemetry_events (user_id, id DESC);

CREATE TABLE onoobi.telemetry_samples (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  load_id     uuid REFERENCES onoobi.freight_loads(id),
  at          timestamptz NOT NULL DEFAULT now(),
  game_x      double precision,
  game_z      double precision,
  speed_kmh   numeric(6,1),
  limit_kmh   numeric(6,1),
  odometer_km numeric(12,2),
  fuel_l      numeric(8,1)
);
CREATE INDEX telemetry_samples_load_idx ON onoobi.telemetry_samples (load_id, id);

-- Correspondência entre empresas/cargas/cidades do jogo (inclusive mods de mapas
-- brasileiros) e as unidades/produtos simulados no ONOOBI.
CREATE TABLE onoobi.game_company_map (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game             text NOT NULL DEFAULT 'ets2' CHECK (game IN ('ets2','ats')),
  map_mod          text NOT NULL DEFAULT 'base',
  game_company_id  text NOT NULL,
  game_city_id     text,                 -- NULL = qualquer cidade
  label            text,
  facility_id      uuid NOT NULL REFERENCES onoobi.facilities(id) ON DELETE CASCADE,
  is_example       boolean NOT NULL DEFAULT false,
  UNIQUE (game, map_mod, game_company_id, game_city_id, facility_id)
);
CREATE TABLE onoobi.game_cargo_map (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game           text NOT NULL DEFAULT 'ets2' CHECK (game IN ('ets2','ats')),
  map_mod        text NOT NULL DEFAULT 'base',
  game_cargo_id  text NOT NULL,
  product_id     uuid NOT NULL REFERENCES onoobi.products(id) ON DELETE CASCADE,
  label          text,
  is_example     boolean NOT NULL DEFAULT false,
  UNIQUE (game, map_mod, game_cargo_id, product_id)
);

-- ---------------------------------------------------------------------------
-- Notificações e integrações
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id      uuid REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  kind        text NOT NULL,
  severity    text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','sucesso','alerta','critico')),
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  link        text,
  data        jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz,
  CHECK (user_id IS NOT NULL OR org_id IS NOT NULL)
);
CREATE INDEX notifications_user_idx ON onoobi.notifications (user_id, created_at DESC);
CREATE INDEX notifications_org_idx ON onoobi.notifications (org_id, created_at DESC);
CREATE UNIQUE INDEX notifications_dedupe_uq ON onoobi.notifications (dedupe_key) WHERE dedupe_key IS NOT NULL;

CREATE TABLE onoobi.discord_webhooks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid REFERENCES onoobi.organizations(id) ON DELETE CASCADE,  -- NULL = canal global
  channel     text NOT NULL CHECK (channel IN ('fretes','entregas','producao','comunicados','urgentes')),
  url_enc     text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.schema_info (
  key   text PRIMARY KEY,
  value text NOT NULL
);
INSERT INTO onoobi.schema_info VALUES ('app', 'ONOOBI AGRO LOG'), ('schema_version', '7');
