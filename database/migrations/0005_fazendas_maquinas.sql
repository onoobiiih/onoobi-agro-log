-- =============================================================================
-- ONOOBI AGRO LOG — 0005 Fazendas, talhões, culturas, máquinas e operações agrícolas
--
-- Parâmetros agronômicos ficam em tabelas (crops, operation_types) para que o
-- administrador ajuste sem mexer no código. Os valores de demonstração são
-- aproximações e devem ser revisados com ZARC/MAPA, CONAB e Embrapa.
-- =============================================================================
SET search_path = onoobi, public;

CREATE TYPE onoobi.field_state AS ENUM (
  'vegetacao','preparado','arado','gradeado','corrigido','semeado','germinando',
  'desenvolvimento','maduro','em_colheita','palhada'
);
CREATE TYPE onoobi.machine_status AS ENUM (
  'disponivel','trabalhando','em_manutencao','aguardando_abastecimento','aguardando_operador','em_deslocamento','danificada'
);

-- ---------------------------------------------------------------------------
-- Culturas
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.crops (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code               text NOT NULL UNIQUE,
  name               text NOT NULL,
  product_id         uuid NOT NULL REFERENCES onoobi.products(id),     -- produto colhido
  seed_product_id    uuid REFERENCES onoobi.products(id),
  seed_rate_kg_ha    numeric(8,2) NOT NULL,
  cycle_days         integer NOT NULL CHECK (cycle_days > 0),
  gdd_maturity       numeric(8,1) NOT NULL CHECK (gdd_maturity > 0),   -- graus-dia até a maturação
  t_base_c           numeric(4,1) NOT NULL,
  t_opt_c            numeric(4,1) NOT NULL,
  t_max_c            numeric(4,1) NOT NULL,
  water_need_mm      numeric(7,1) NOT NULL,
  drought_tolerance  numeric(3,2) NOT NULL CHECK (drought_tolerance BETWEEN 0 AND 1),
  yield_ref_t_ha     numeric(6,2) NOT NULL,
  n_kg_per_t         numeric(6,2) NOT NULL DEFAULT 0,
  p2o5_kg_per_t      numeric(6,2) NOT NULL DEFAULT 0,
  k2o_kg_per_t       numeric(6,2) NOT NULL DEFAULT 0,
  harvest_moisture_pct numeric(5,2) NOT NULL DEFAULT 18,
  planting_windows   jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{uf, inicio:"MM-DD", fim:"MM-DD", fonte}]
  climate_risks      text[] NOT NULL DEFAULT '{}',
  season             text NOT NULL DEFAULT 'verao' CHECK (season IN ('verao','safrinha','inverno','perene','cobertura')),
  required_ops       text[] NOT NULL DEFAULT '{semeadura,colheita}',
  reference_note     text NOT NULL DEFAULT 'Valores aproximados de demonstração. Revisar com ZARC/MAPA, CONAB e Embrapa.',
  active             boolean NOT NULL DEFAULT true,
  is_demo            boolean NOT NULL DEFAULT false
);

-- ---------------------------------------------------------------------------
-- Propriedades e talhões (coordenadas locais em metros — desenho do talhão)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.land_listings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id      uuid NOT NULL REFERENCES onoobi.cities(id),
  title        text NOT NULL,
  area_ha      numeric(10,2) NOT NULL CHECK (area_ha > 0),
  price_cents  bigint NOT NULL CHECK (price_cents > 0),
  soil_type    text NOT NULL CHECK (soil_type IN ('argiloso','medio','arenoso')),
  fertility    numeric(5,2) NOT NULL DEFAULT 60,
  polygon      jsonb NOT NULL,
  available    boolean NOT NULL DEFAULT true,
  is_demo      boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.properties (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         uuid NOT NULL REFERENCES onoobi.organizations(id),
  name           text NOT NULL,
  city_id        uuid NOT NULL REFERENCES onoobi.cities(id),
  lat            double precision NOT NULL,
  lon            double precision NOT NULL,
  width_m        numeric(10,1) NOT NULL DEFAULT 3000,  -- extensão do mapa interno
  height_m       numeric(10,1) NOT NULL DEFAULT 2000,
  purchase_cents bigint NOT NULL DEFAULT 0,
  is_demo        boolean NOT NULL DEFAULT false,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.fields (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id        uuid NOT NULL REFERENCES onoobi.properties(id) ON DELETE CASCADE,
  name               text NOT NULL,
  polygon            jsonb NOT NULL,                     -- [[x,y], ...] em metros
  area_ha            numeric(10,2) NOT NULL CHECK (area_ha > 0),
  soil_type          text NOT NULL DEFAULT 'argiloso' CHECK (soil_type IN ('argiloso','medio','arenoso')),
  fertility          numeric(5,2) NOT NULL DEFAULT 60 CHECK (fertility BETWEEN 0 AND 100),
  compaction         numeric(5,2) NOT NULL DEFAULT 30 CHECK (compaction BETWEEN 0 AND 100),
  soil_moisture_pct  numeric(5,2) NOT NULL DEFAULT 50 CHECK (soil_moisture_pct BETWEEN 0 AND 100), -- % da água disponível
  ph                 numeric(4,2) NOT NULL DEFAULT 5.3,
  organic_matter_pct numeric(5,2) NOT NULL DEFAULT 2.5,
  n_kg_ha            numeric(7,2) NOT NULL DEFAULT 20,
  p_mg_dm3           numeric(7,2) NOT NULL DEFAULT 12,
  k_mg_dm3           numeric(7,2) NOT NULL DEFAULT 80,
  pests              numeric(5,2) NOT NULL DEFAULT 5 CHECK (pests BETWEEN 0 AND 100),
  diseases           numeric(5,2) NOT NULL DEFAULT 5 CHECK (diseases BETWEEN 0 AND 100),
  weeds              numeric(5,2) NOT NULL DEFAULT 40 CHECK (weeds BETWEEN 0 AND 100),
  state              onoobi.field_state NOT NULL DEFAULT 'vegetacao',
  management         text NOT NULL DEFAULT 'plantio_direto' CHECK (management IN ('convencional','plantio_direto')),
  recommendation     jsonb NOT NULL DEFAULT '{}'::jsonb,  -- {"adubacao": {"product":"npk_04_14_08","dose":300}, ...}
  crop_history       jsonb NOT NULL DEFAULT '[]'::jsonb,
  last_soil_analysis timestamptz,
  is_demo            boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX fields_property_idx ON onoobi.fields (property_id);

CREATE TABLE onoobi.plantings (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_id           uuid NOT NULL REFERENCES onoobi.fields(id) ON DELETE CASCADE,
  crop_id            uuid NOT NULL REFERENCES onoobi.crops(id),
  cultivar           text,
  sown_sim           timestamptz NOT NULL,
  gdd                numeric(8,1) NOT NULL DEFAULT 0,
  water_stress_acc   numeric(8,3) NOT NULL DEFAULT 0,    -- soma diária de estresse (0..1 por dia)
  days_elapsed       numeric(8,2) NOT NULL DEFAULT 0,
  nutrient_factor    numeric(4,3) NOT NULL DEFAULT 1,
  seed_factor        numeric(4,3) NOT NULL DEFAULT 1,
  yield_factors      jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_weather       jsonb NOT NULL DEFAULT '{}'::jsonb,
  stage              text NOT NULL DEFAULT 'semeado',
  progress_pct       numeric(5,2) NOT NULL DEFAULT 0,
  expected_yield_t_ha numeric(6,2),
  harvested_qty      numeric(18,3),
  harvested_sim      timestamptz,
  status             text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa','colhida','perdida')),
  in_window          boolean NOT NULL DEFAULT true,       -- semeada dentro da janela de plantio
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX plantings_field_active_uq ON onoobi.plantings (field_id) WHERE status = 'ativa';

-- ---------------------------------------------------------------------------
-- Máquinas: catálogo da concessionária e frota das fazendas
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.machine_models (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category              text NOT NULL CHECK (category IN (
                          'trator','colheitadeira','plantadeira','semeadora','pulverizador_autopropelido','pulverizador_arrasto',
                          'distribuidor_fertilizante','distribuidor_calcario','subsolador','grade','arado','carreta_graneleira',
                          'plataforma','irrigacao','drone','caminhao_agricola')),
  brand                 text NOT NULL,
  model                 text NOT NULL,
  fictional_brand       boolean NOT NULL DEFAULT true,
  self_propelled        boolean NOT NULL DEFAULT false,   -- não precisa de trator
  power_hp              numeric(6,1),                      -- potência (motrizes)
  required_power_hp     numeric(6,1),                      -- potência exigida (implementos)
  work_width_m          numeric(6,2),
  work_speed_kmh        numeric(5,2),
  field_efficiency      numeric(3,2) NOT NULL DEFAULT 0.75,
  fuel_lph              numeric(6,2) NOT NULL DEFAULT 0,   -- consumo da máquina motriz / adicional do implemento
  capacity              numeric(10,1),                     -- tanque/graneleiro (L ou kg)
  weight_kg             numeric(10,1) NOT NULL DEFAULT 5000,
  price_cents           bigint NOT NULL CHECK (price_cents > 0),
  lifespan_hours        numeric(8,1) NOT NULL DEFAULT 12000,
  maintenance_cents_per_hour bigint NOT NULL DEFAULT 0,
  operations            text[] NOT NULL DEFAULT '{}',      -- códigos de operation_types
  rental_cents_per_hour bigint,
  active                boolean NOT NULL DEFAULT true,
  is_demo               boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.machines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES onoobi.organizations(id),
  model_id         uuid NOT NULL REFERENCES onoobi.machine_models(id),
  nickname         text,
  property_id      uuid REFERENCES onoobi.properties(id),
  hour_meter       numeric(10,1) NOT NULL DEFAULT 0,
  condition_pct    numeric(5,2) NOT NULL DEFAULT 100 CHECK (condition_pct BETWEEN 0 AND 100),
  hours_since_service numeric(8,1) NOT NULL DEFAULT 0,
  status           onoobi.machine_status NOT NULL DEFAULT 'disponivel',
  ownership        text NOT NULL DEFAULT 'propria' CHECK (ownership IN ('propria','financiada','alugada')),
  rented_until_sim timestamptz,
  purchase_cents   bigint NOT NULL DEFAULT 0,
  loan_id          uuid REFERENCES onoobi.loans(id),
  is_demo          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX machines_org_idx ON onoobi.machines (org_id);
ALTER TABLE onoobi.freight_orders ADD CONSTRAINT freight_orders_machine_fk FOREIGN KEY (machine_id) REFERENCES onoobi.machines(id);

CREATE TABLE onoobi.machine_maintenance (
  id           bigserial PRIMARY KEY,
  machine_id   uuid NOT NULL REFERENCES onoobi.machines(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('preventiva','corretiva','troca_oleo','pneus','pecas')),
  cost_cents   bigint NOT NULL DEFAULT 0,
  condition_before numeric(5,2),
  condition_after  numeric(5,2),
  sim_at       timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  done_sim     timestamptz,
  created_by   uuid REFERENCES onoobi.users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Operações agrícolas
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.operation_types (
  code                 text PRIMARY KEY,
  name                 text NOT NULL,
  needs_machine        boolean NOT NULL DEFAULT true,
  implement_categories text[] NOT NULL DEFAULT '{}',    -- implementos aceitos (vazio = não usa)
  power_categories     text[] NOT NULL DEFAULT '{trator}',
  input_category       onoobi.product_category,          -- insumo consumido
  default_product_code text,
  default_dose         numeric(10,3),                    -- por hectare, na unidade do produto
  uses_crop_seed       boolean NOT NULL DEFAULT false,
  from_states          onoobi.field_state[] NOT NULL,
  to_state             onoobi.field_state,
  requires_planting    boolean NOT NULL DEFAULT false,
  max_rain_mm_h        numeric(5,2) NOT NULL DEFAULT 2,  -- acima disso a operação pausa
  max_wind_kmh         numeric(5,2),                     -- pulverizações
  labor_h_per_ha       numeric(5,3) NOT NULL DEFAULT 0.1,
  effects              jsonb NOT NULL DEFAULT '{}'::jsonb,
  sort_order           integer NOT NULL DEFAULT 100
);

CREATE TABLE onoobi.field_operations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_id         uuid NOT NULL REFERENCES onoobi.fields(id) ON DELETE CASCADE,
  op_code          text NOT NULL REFERENCES onoobi.operation_types(code),
  machine_id       uuid REFERENCES onoobi.machines(id),
  implement_id     uuid REFERENCES onoobi.machines(id),
  crop_id          uuid REFERENCES onoobi.crops(id),
  status           text NOT NULL DEFAULT 'em_andamento'
                   CHECK (status IN ('em_andamento','pausada_clima','aguardando_insumo','concluida','cancelada')),
  status_reason    text,
  area_total_ha    numeric(10,2) NOT NULL,
  area_done_ha     numeric(10,3) NOT NULL DEFAULT 0,
  rate_ha_h        numeric(8,3) NOT NULL CHECK (rate_ha_h > 0),
  fuel_lph         numeric(8,2) NOT NULL DEFAULT 0,
  fuel_used_l      numeric(10,2) NOT NULL DEFAULT 0,
  hours_worked     numeric(10,3) NOT NULL DEFAULT 0,
  fuel_facility_id uuid REFERENCES onoobi.facilities(id),
  inputs           jsonb NOT NULL DEFAULT '[]'::jsonb,  -- [{product_id, code, dose, total}]
  cost_cents       bigint NOT NULL DEFAULT 0,
  started_sim      timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  eta_sim          timestamptz,
  finished_sim     timestamptz,
  pattern_seed     integer NOT NULL DEFAULT floor(random() * 100000)::int,
  created_by       uuid REFERENCES onoobi.users(id),
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- Uma máquina não trabalha em dois lugares; um talhão recebe uma operação por vez.
CREATE UNIQUE INDEX field_ops_machine_active_uq ON onoobi.field_operations (machine_id)
  WHERE status IN ('em_andamento','pausada_clima','aguardando_insumo') AND machine_id IS NOT NULL;
CREATE UNIQUE INDEX field_ops_implement_active_uq ON onoobi.field_operations (implement_id)
  WHERE status IN ('em_andamento','pausada_clima','aguardando_insumo') AND implement_id IS NOT NULL;
CREATE UNIQUE INDEX field_ops_field_active_uq ON onoobi.field_operations (field_id)
  WHERE status IN ('em_andamento','pausada_clima','aguardando_insumo');
