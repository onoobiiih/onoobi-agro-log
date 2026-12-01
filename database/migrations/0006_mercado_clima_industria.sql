-- =============================================================================
-- ONOOBI AGRO LOG — 0006 Mercado, clima e indústrias
-- =============================================================================
SET search_path = onoobi, public;

-- ---------------------------------------------------------------------------
-- Cotações de mercado. Cada registro informa a natureza do dado:
--   integracao_real    → obtido automaticamente de uma fonte autorizada
--   importacao_oficial → arquivo oficial importado pelo administrador (ex.: planilha ANP)
--   admin              → valor digitado pelo administrador
--   simulado           → gerado pela economia virtual
-- Nunca apresentar valores simulados como cotações reais.
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.market_quotes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id      uuid REFERENCES onoobi.products(id),
  label           text NOT NULL,
  market_place    text,                 -- praça/região
  value           numeric(14,4) NOT NULL,
  unit            text NOT NULL,        -- 'R$/sc 60 kg', 'R$/t', 'R$/L'...
  currency        text NOT NULL DEFAULT 'BRL' CHECK (currency IN ('BRL','USD','ONC')),
  source          text NOT NULL,        -- 'CEPEA/ESALQ', 'CONAB', 'ANP', 'B3', 'ANTT', 'ADMIN', 'ONOOBI'
  kind            text NOT NULL CHECK (kind IN ('integracao_real','importacao_oficial','admin','simulado')),
  reference_date  date NOT NULL,
  collected_at    timestamptz NOT NULL DEFAULT now(),
  note            text,
  created_by      uuid REFERENCES onoobi.users(id),
  is_demo         boolean NOT NULL DEFAULT false
);
CREATE INDEX market_quotes_idx ON onoobi.market_quotes (label, reference_date DESC);

-- ---------------------------------------------------------------------------
-- Clima: instantâneos com a natureza explícita (observado, previsão, simulado)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.weather_snapshots (
  id           bigserial PRIMARY KEY,
  lat          numeric(7,3) NOT NULL,
  lon          numeric(7,3) NOT NULL,
  source       text NOT NULL,           -- 'open-meteo', 'inmet', 'simulador'
  kind         text NOT NULL CHECK (kind IN ('observado_previsao','simulado')),
  fetched_at   timestamptz NOT NULL DEFAULT now(),
  data         jsonb NOT NULL
);
CREATE INDEX weather_snapshots_loc_idx ON onoobi.weather_snapshots (lat, lon, fetched_at DESC);

CREATE TABLE onoobi.weather_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id     uuid REFERENCES onoobi.cities(id),   -- NULL = todas as regiões
  uf          char(2),
  type        text NOT NULL CHECK (type IN ('chuva_intensa','seca','geada','vento_forte','granizo','calor_extremo')),
  intensity   numeric(3,2) NOT NULL DEFAULT 0.5 CHECK (intensity BETWEEN 0 AND 1),
  starts_sim  timestamptz NOT NULL,
  ends_sim    timestamptz NOT NULL CHECK (ends_sim > starts_sim),
  note        text,
  created_by  uuid REFERENCES onoobi.users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indústrias: receitas configuráveis e ordens de produção
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.recipes (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id         uuid NOT NULL REFERENCES onoobi.facilities(id),
  name               text NOT NULL,
  output_product_id  uuid NOT NULL REFERENCES onoobi.products(id),
  output_qty         numeric(14,3) NOT NULL CHECK (output_qty > 0),      -- por lote (batelada)
  inputs             jsonb NOT NULL,     -- [{product_id, qty}]
  byproducts         jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{product_id, qty}]
  batch_hours        numeric(8,2) NOT NULL CHECK (batch_hours > 0),
  energy_kwh         numeric(10,2) NOT NULL DEFAULT 0,
  cost_cents         bigint NOT NULL DEFAULT 0,          -- custo de processamento por lote
  loss_pct           numeric(5,2) NOT NULL DEFAULT 0,
  max_batches_day    integer NOT NULL DEFAULT 10,
  active             boolean NOT NULL DEFAULT true,
  is_demo            boolean NOT NULL DEFAULT false
);

CREATE TABLE onoobi.production_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                text NOT NULL UNIQUE DEFAULT onoobi.next_code('OP'),
  recipe_id           uuid NOT NULL REFERENCES onoobi.recipes(id),
  input_facility_id   uuid NOT NULL REFERENCES onoobi.facilities(id),
  output_facility_id  uuid NOT NULL REFERENCES onoobi.facilities(id),
  batches_total       integer NOT NULL CHECK (batches_total > 0),
  batches_done        integer NOT NULL DEFAULT 0,
  batch_progress_h    numeric(8,3) NOT NULL DEFAULT 0,
  batch_inputs_taken  boolean NOT NULL DEFAULT false,
  status              text NOT NULL DEFAULT 'em_producao'
                      CHECK (status IN ('em_producao','parada_falta_materia_prima','parada_capacidade','concluida','cancelada')),
  status_reason       text,
  produced_qty        numeric(18,3) NOT NULL DEFAULT 0,
  cost_cents          bigint NOT NULL DEFAULT 0,
  started_sim         timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  finished_sim        timestamptz,
  created_by          uuid REFERENCES onoobi.users(id),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.supply_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES onoobi.organizations(id),
  facility_id   uuid NOT NULL REFERENCES onoobi.facilities(id),
  product_id    uuid NOT NULL REFERENCES onoobi.products(id),
  qty_needed    numeric(18,3) NOT NULL CHECK (qty_needed > 0),
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta','atendida','cancelada')),
  ref_type      text,
  ref_id        uuid,
  trade_id      uuid REFERENCES onoobi.trade_orders(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  sim_created_at timestamptz NOT NULL DEFAULT onoobi.sim_now()
);
CREATE UNIQUE INDEX supply_requests_open_uq ON onoobi.supply_requests (facility_id, product_id) WHERE status = 'aberta';
