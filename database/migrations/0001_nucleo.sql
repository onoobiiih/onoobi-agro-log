-- =============================================================================
-- ONOOBI AGRO LOG — 0001 Núcleo: usuários, organizações, cidades, auditoria,
-- relógio da simulação e parâmetros configuráveis.
--
-- Todas as tabelas ficam no schema "onoobi" (e não em "public"). Em projetos
-- Supabase isso evita que o PostgREST exponha as tabelas diretamente: o acesso
-- acontece somente pelo servidor da aplicação.
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS onoobi;
SET search_path = onoobi, public;

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------
CREATE TYPE onoobi.org_type AS ENUM (
  'administracao',        -- organização do sistema (ONOOBI)
  'cooperativa',
  'fazenda',
  'transportadora',
  'motorista_autonomo',
  'industria',
  'fornecedor',
  'posto_combustivel',
  'concessionaria',
  'banco',
  'comprador',            -- tradings, exportadores, clientes finais
  'terminal'              -- portos, terminais ferroviários, armazéns gerais
);

CREATE TYPE onoobi.member_role AS ENUM ('proprietario', 'gestor', 'operador', 'motorista', 'visualizador');
CREATE TYPE onoobi.user_status AS ENUM ('ativo', 'suspenso', 'bloqueado');

-- ---------------------------------------------------------------------------
-- Cidades e regiões (geografia REAL do Brasil — não confundir com o mapa do jogo)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.cities (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  uf          char(2) NOT NULL,
  region      text NOT NULL CHECK (region IN ('Norte','Nordeste','Centro-Oeste','Sudeste','Sul')),
  lat         double precision NOT NULL CHECK (lat BETWEEN -35 AND 6),
  lon         double precision NOT NULL CHECK (lon BETWEEN -75 AND -28),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, uf)
);

-- ---------------------------------------------------------------------------
-- Usuários
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          text NOT NULL,
  name           text NOT NULL,
  password_hash  text NOT NULL,
  is_admin       boolean NOT NULL DEFAULT false,
  status         onoobi.user_status NOT NULL DEFAULT 'ativo',
  token_version  integer NOT NULL DEFAULT 1,     -- incrementar invalida todas as sessões
  is_demo        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now(),
  last_login_at  timestamptz
);
CREATE UNIQUE INDEX users_email_uq ON onoobi.users (lower(email));

-- ---------------------------------------------------------------------------
-- Organizações (cooperativas, fazendas, transportadoras, indústrias...)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.organizations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type        onoobi.org_type NOT NULL,
  name        text NOT NULL,
  document    text,                                  -- identificador fictício
  city_id     uuid REFERENCES onoobi.cities(id),
  parent_id   uuid REFERENCES onoobi.organizations(id), -- ex.: fazenda cooperada -> cooperativa
  is_npc      boolean NOT NULL DEFAULT false,         -- agente automatizado da economia
  is_demo     boolean NOT NULL DEFAULT false,
  status      text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','suspensa')),
  settings    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organizations_type_idx ON onoobi.organizations (type);

CREATE TABLE onoobi.memberships (
  user_id         uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  org_id          uuid NOT NULL REFERENCES onoobi.organizations(id) ON DELETE CASCADE,
  role            onoobi.member_role NOT NULL,
  commission_pct  numeric(5,2) NOT NULL DEFAULT 0 CHECK (commission_pct BETWEEN 0 AND 100),
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, org_id)
);
CREATE INDEX memberships_org_idx ON onoobi.memberships (org_id);

-- ---------------------------------------------------------------------------
-- Auditoria (somente inserção)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.audit_log (
  id             bigserial PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  actor_user_id  uuid REFERENCES onoobi.users(id),
  action         text NOT NULL,
  entity         text NOT NULL,
  entity_id      text,
  before         jsonb,
  after          jsonb,
  ip             text,
  note           text
);
CREATE INDEX audit_log_at_idx ON onoobi.audit_log (at DESC);

CREATE FUNCTION onoobi.forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REGISTRO_IMUTAVEL: a tabela % aceita somente inserções', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END $$;

CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON onoobi.audit_log
  FOR EACH ROW EXECUTE FUNCTION onoobi.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Relógio da simulação (linha única). O servidor avança sim_now a cada ciclo:
--   sim_now += tempo_real_decorrido × time_scale   (se não estiver pausado)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.sim_clock (
  id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sim_now         timestamptz NOT NULL DEFAULT now(),
  time_scale      numeric(10,3) NOT NULL DEFAULT 1 CHECK (time_scale > 0 AND time_scale <= 10000),
  paused          boolean NOT NULL DEFAULT false,
  last_real_tick  timestamptz NOT NULL DEFAULT now(),
  ticks           bigint NOT NULL DEFAULT 0,
  last_sim_day    date
);
INSERT INTO onoobi.sim_clock (id) VALUES (1);

CREATE FUNCTION onoobi.sim_now() RETURNS timestamptz
LANGUAGE sql STABLE AS $$ SELECT sim_now FROM onoobi.sim_clock WHERE id = 1 $$;

-- ---------------------------------------------------------------------------
-- Parâmetros configuráveis pelo administrador (economia, fretes, telemetria...)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  description text,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  uuid REFERENCES onoobi.users(id)
);

CREATE FUNCTION onoobi.setting_num(p_key text, p_path text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT (value #>> string_to_array(p_path, '.'))::numeric FROM onoobi.settings WHERE key = p_key), p_default)
$$;

-- Sequência para códigos legíveis (FR-000123, CG-000045...)
CREATE SEQUENCE onoobi.human_code_seq START 1000;
CREATE FUNCTION onoobi.next_code(p_prefix text) RETURNS text
LANGUAGE sql AS $$ SELECT p_prefix || '-' || lpad(nextval('onoobi.human_code_seq')::text, 6, '0') $$;
