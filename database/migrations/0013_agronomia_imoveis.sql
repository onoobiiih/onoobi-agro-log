-- ONOOBI AGRO LOG — Agribusiness Expansion, etapas 2 e 3:
--  * pragas, doenças e daninhas com nome por talhão + capina mecânica (cultivador);
--  * mercado imobiliário rural (vender/comprar propriedades entre jogadores) e arrendamento de terras.

-- ---------------------------------------------------------------------------
-- Monitoramento agronômico
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.fields ADD COLUMN problems jsonb NOT NULL DEFAULT '[]'::jsonb;  -- [{code, nivel}] calculado pelo processamento contínuo

INSERT INTO onoobi.operation_types (code, name, needs_machine, implement_categories, power_categories, input_category, default_product_code, default_dose,
                                    uses_crop_seed, from_states, to_state, requires_planting, max_rain_mm_h, max_wind_kmh, labor_h_per_ha, effects, sort_order)
VALUES ('capina_mecanica', 'Capina mecânica (cultivador)', true, ARRAY['cultivador'], ARRAY['trator'], NULL, NULL, NULL,
        false, ARRAY['germinando','desenvolvimento']::onoobi.field_state[], NULL, true, 1.0, NULL, 0.10, '{"weeds": -55, "carga_motor": 0.6}'::jsonb, 72)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE onoobi.machine_models DROP CONSTRAINT machine_models_category_check;
ALTER TABLE onoobi.machine_models ADD CONSTRAINT machine_models_category_check CHECK (category IN (
  'trator','colheitadeira','plantadeira','semeadora','pulverizador_autopropelido','pulverizador_arrasto',
  'distribuidor_fertilizante','distribuidor_calcario','subsolador','grade','arado','carreta_graneleira',
  'plataforma','irrigacao','drone','caminhao_agricola','cultivador'));

INSERT INTO onoobi.machine_models (category, brand, model, fictional_brand, self_propelled, power_hp, required_power_hp, work_width_m, work_speed_kmh,
                                   field_efficiency, fuel_lph, capacity, weight_kg, price_cents, lifespan_hours, maintenance_cents_per_hour, operations, rental_cents_per_hour)
SELECT 'cultivador', 'Terraforte', 'CV-9 (9 linhas)', true, false, NULL, 90, 4.5, 7, 0.8, 0, NULL, 900, 9500000, 5000, 400, ARRAY['capina_mecanica'], 4500
 WHERE NOT EXISTS (SELECT 1 FROM onoobi.machine_models WHERE category = 'cultivador');

-- ---------------------------------------------------------------------------
-- Mercado imobiliário rural e arrendamento
-- ---------------------------------------------------------------------------
ALTER TABLE onoobi.properties ADD COLUMN tenant_org_id uuid REFERENCES onoobi.organizations(id);  -- quem está arrendando (opera os talhões)

CREATE TABLE onoobi.property_listings (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     uuid NOT NULL REFERENCES onoobi.properties(id) ON DELETE CASCADE,
  seller_org_id   uuid NOT NULL REFERENCES onoobi.organizations(id),
  kind            text NOT NULL CHECK (kind IN ('venda','arrendamento')),
  price_cents     bigint CHECK (price_cents > 0),                -- venda
  rent_cents      bigint CHECK (rent_cents > 0),                 -- arrendamento: valor por período
  period_days     integer NOT NULL DEFAULT 30 CHECK (period_days BETWEEN 7 AND 365),
  periods         integer NOT NULL DEFAULT 6 CHECK (periods BETWEEN 1 AND 60),
  description     text CHECK (length(description) <= 600),
  status          text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','vendido','arrendado','cancelado')),
  buyer_org_id    uuid REFERENCES onoobi.organizations(id),
  created_by      uuid REFERENCES onoobi.users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  closed_at       timestamptz,
  CHECK ((kind = 'venda' AND price_cents IS NOT NULL) OR (kind = 'arrendamento' AND rent_cents IS NOT NULL))
);
CREATE UNIQUE INDEX property_listings_active_uq ON onoobi.property_listings (property_id) WHERE status = 'ativo';

CREATE TABLE onoobi.property_leases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     uuid NOT NULL REFERENCES onoobi.properties(id) ON DELETE CASCADE,
  owner_org_id    uuid NOT NULL REFERENCES onoobi.organizations(id),
  tenant_org_id   uuid NOT NULL REFERENCES onoobi.organizations(id),
  listing_id      uuid REFERENCES onoobi.property_listings(id),
  rent_cents      bigint NOT NULL CHECK (rent_cents > 0),
  period_days     integer NOT NULL,
  periods_total   integer NOT NULL,
  periods_paid    integer NOT NULL DEFAULT 0,
  started_sim     timestamptz NOT NULL,
  next_due_sim    timestamptz NOT NULL,
  status          text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado','inadimplente')),
  ended_at        timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX property_leases_active_uq ON onoobi.property_leases (property_id) WHERE status = 'ativo';

INSERT INTO onoobi.settings (key, value, description) VALUES
('imoveis', '{"recompra_banco_pct": 80, "taxa_corretagem_pct": 2, "arrendamento_multa_periodos": 1}',
 'Mercado de terras: quanto o ONOOBI BANK paga para recomprar uma propriedade (% do valor patrimonial), taxa da venda entre jogadores e multa por encerrar arrendamento antes do prazo (em períodos de aluguel)')
ON CONFLICT (key) DO NOTHING;

UPDATE onoobi.schema_info SET value = '13' WHERE key = 'schema_version';
