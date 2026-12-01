-- =============================================================================
-- 0009 — Pátio (filas reais de carregamento/descarga), documentos virtuais com assinatura,
--        viagens do GPS do app, chat, rádio PX e copiloto.
-- =============================================================================
SET search_path = onoobi, public;

-- Novo estado: carregado (nota emitida, aguardando assinatura/saída)
ALTER TYPE onoobi.load_status ADD VALUE IF NOT EXISTS 'carregado' AFTER 'em_carregamento';

ALTER TABLE onoobi.facilities
  ADD COLUMN docks_out integer NOT NULL DEFAULT 1 CHECK (docks_out BETWEEN 1 AND 20),   -- bicas/docas de expedição
  ADD COLUMN docks_in  integer NOT NULL DEFAULT 1 CHECK (docks_in  BETWEEN 1 AND 20);   -- moegas/docas de recebimento

ALTER TABLE onoobi.vehicles
  ADD COLUMN fuel_capacity_l numeric(8,1) NOT NULL DEFAULT 700 CHECK (fuel_capacity_l > 0),
  ADD COLUMN fuel_l          numeric(8,1) NOT NULL DEFAULT 520 CHECK (fuel_l >= 0);

-- NCM de referência (conferir na tabela vigente; produtos sem NCM aparecem como "não cadastrado")
ALTER TABLE onoobi.products ADD COLUMN ncm text;
UPDATE onoobi.products SET ncm = v.ncm FROM (VALUES
  ('soja','1201.90.00'), ('milho','1005.90.10'), ('trigo','1001.99.00'), ('sorgo','1007.90.00'), ('arroz','1006.10.92'),
  ('cafe','0901.11.10'), ('oleo_soja','1507.10.00'), ('diesel_s10','2710.19.21'), ('map','3105.40.00')
) AS v(code, ncm) WHERE products.code = v.code;

ALTER TABLE onoobi.freight_loads ADD COLUMN pending_delivery jsonb;   -- entrega do jogo aguardando a descarga no pátio
ALTER TABLE onoobi.freight_loads DROP CONSTRAINT IF EXISTS freight_loads_verification_status_check;
ALTER TABLE onoobi.freight_loads ADD CONSTRAINT freight_loads_verification_status_check
  CHECK (verification_status IN ('pendente','verificada','com_alertas','declarada','rejeitada','simulada'));

ALTER TABLE onoobi.freight_load_events DROP CONSTRAINT IF EXISTS freight_load_events_source_check;
ALTER TABLE onoobi.freight_load_events ADD CONSTRAINT freight_load_events_source_check
  CHECK (source IN ('motorista','telemetria','sistema','admin','patio','gps_app'));

ALTER TABLE onoobi.users
  ADD COLUMN signature      jsonb,        -- {mode: 'cursiva'|'desenho', path?: svg path, updated_at}
  ADD COLUMN radio_callsign text CHECK (radio_callsign IS NULL OR length(radio_callsign) BETWEEN 2 AND 24),
  ADD COLUMN muted_until    timestamptz;  -- moderação do chat/rádio

-- -----------------------------------------------------------------------------
-- Fila do pátio: uma entrada ativa por carga e tipo; tempo de serviço em segundos REAIS
-- -----------------------------------------------------------------------------
CREATE TABLE onoobi.dock_queue (
  id           bigserial PRIMARY KEY,
  facility_id  uuid NOT NULL REFERENCES onoobi.facilities(id),
  load_id      uuid NOT NULL REFERENCES onoobi.freight_loads(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('carga','descarga')),
  status       text NOT NULL DEFAULT 'na_fila' CHECK (status IN ('na_fila','em_servico','concluido','cancelado')),
  enqueued_at  timestamptz NOT NULL DEFAULT now(),
  not_before   timestamptz,                -- nova tentativa (ex.: destino sem capacidade)
  started_at   timestamptz,
  ends_at      timestamptz,
  finished_at  timestamptz,
  service_s    integer NOT NULL CHECK (service_s BETWEEN 1 AND 3600),
  dock_no      integer,
  note         text
);
CREATE UNIQUE INDEX dock_queue_active_uq ON onoobi.dock_queue (load_id, kind) WHERE status IN ('na_fila','em_servico');
CREATE INDEX dock_queue_fac_idx ON onoobi.dock_queue (facility_id, kind, status, enqueued_at);

-- -----------------------------------------------------------------------------
-- Documentos virtuais (corpo renderizável + assinaturas + hash de integridade)
-- -----------------------------------------------------------------------------
CREATE TABLE onoobi.documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind           text NOT NULL,
  number         text,
  series         text,
  vkey           text NOT NULL UNIQUE,     -- código para verificação dentro do app
  title          text NOT NULL,
  issuer_org_id  uuid REFERENCES onoobi.organizations(id),
  owner_user_id  uuid REFERENCES onoobi.users(id),
  owner_org_id   uuid REFERENCES onoobi.organizations(id),
  viewer_users   uuid[] NOT NULL DEFAULT '{}',
  viewer_orgs    uuid[] NOT NULL DEFAULT '{}',
  ref_type       text,
  ref_id         uuid,
  load_id        uuid REFERENCES onoobi.freight_loads(id),
  body           jsonb NOT NULL,
  content_hash   text NOT NULL,
  signatures     jsonb NOT NULL DEFAULT '{}'::jsonb,
  status         text NOT NULL DEFAULT 'valido' CHECK (status IN ('valido','cancelado')),
  issued_sim     timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  dedupe_key     text UNIQUE
);
CREATE INDEX documents_viewer_users_idx ON onoobi.documents USING gin (viewer_users);
CREATE INDEX documents_viewer_orgs_idx ON onoobi.documents USING gin (viewer_orgs);
CREATE INDEX documents_load_idx ON onoobi.documents (load_id);
CREATE INDEX documents_kind_idx ON onoobi.documents (kind, created_at DESC);

-- O conteúdo do documento não muda depois de emitido; só assinaturas e situação.
CREATE FUNCTION onoobi.documents_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body OR NEW.content_hash IS DISTINCT FROM OLD.content_hash OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.number IS DISTINCT FROM OLD.number OR NEW.vkey IS DISTINCT FROM OLD.vkey THEN
    RAISE EXCEPTION 'DOCUMENTO_IMUTAVEL: o conteúdo de um documento emitido não pode ser alterado' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER documents_guard BEFORE UPDATE ON onoobi.documents FOR EACH ROW EXECUTE FUNCTION onoobi.documents_guard();

CREATE TABLE onoobi.doc_counters (scope text NOT NULL, kind text NOT NULL, last bigint NOT NULL DEFAULT 0, PRIMARY KEY (scope, kind));
CREATE FUNCTION onoobi.doc_next_number(p_scope text, p_kind text) RETURNS bigint
LANGUAGE sql AS $$
  INSERT INTO onoobi.doc_counters (scope, kind, last) VALUES (p_scope, p_kind, 1)
  ON CONFLICT (scope, kind) DO UPDATE SET last = onoobi.doc_counters.last + 1
  RETURNING last;
$$;

-- -----------------------------------------------------------------------------
-- Viagens do GPS do app (rota calculada na malha simplificada + estado da viagem)
-- -----------------------------------------------------------------------------
CREATE TABLE onoobi.trips (
  load_id      uuid PRIMARY KEY REFERENCES onoobi.freight_loads(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES onoobi.users(id),
  vehicle_id   uuid REFERENCES onoobi.vehicles(id),
  mode         text NOT NULL CHECK (mode IN ('virtual','telemetria')),
  route        jsonb NOT NULL,
  state        jsonb NOT NULL,
  log          jsonb NOT NULL DEFAULT '[]'::jsonb,
  started_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX trips_active_idx ON onoobi.trips (user_id) WHERE finished_at IS NULL;

-- -----------------------------------------------------------------------------
-- Comunicação: chat e rádio PX (entre jogadores do app, independente do servidor do jogo)
-- -----------------------------------------------------------------------------
CREATE TABLE onoobi.chat_messages (
  id          bigserial PRIMARY KEY,
  channel     text NOT NULL CHECK (length(channel) BETWEEN 3 AND 120),
  user_id     uuid NOT NULL REFERENCES onoobi.users(id),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  deleted_by  uuid REFERENCES onoobi.users(id)
);
CREATE INDEX chat_messages_ch_idx ON onoobi.chat_messages (channel, id DESC);
CREATE TABLE onoobi.chat_reads (
  user_id uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE, channel text NOT NULL, last_id bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, channel)
);
CREATE TABLE onoobi.chat_reports (
  id bigserial PRIMARY KEY, message_id bigint NOT NULL REFERENCES onoobi.chat_messages(id) ON DELETE CASCADE,
  reporter uuid NOT NULL REFERENCES onoobi.users(id), reason text, created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz,
  UNIQUE (message_id, reporter)
);
CREATE TABLE onoobi.user_blocks (
  user_id uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE, blocked_id uuid NOT NULL REFERENCES onoobi.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, blocked_id), CHECK (user_id <> blocked_id)
);
CREATE TABLE onoobi.radio_transmissions (
  id           bigserial PRIMARY KEY,
  channel      integer NOT NULL CHECK (channel BETWEEN 1 AND 40),
  user_id      uuid NOT NULL REFERENCES onoobi.users(id),
  callsign     text,
  mime         text NOT NULL CHECK (mime ~ '^audio/[a-z0-9.+-]+(;.*)?$'),
  duration_ms  integer NOT NULL CHECK (duration_ms BETWEEN 200 AND 30000),
  audio        bytea NOT NULL CHECK (octet_length(audio) <= 400000),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX radio_transmissions_ch_idx ON onoobi.radio_transmissions (channel, id DESC);

-- -----------------------------------------------------------------------------
-- Parâmetros (editáveis em Administração → Parâmetros)
-- -----------------------------------------------------------------------------
INSERT INTO onoobi.settings (key, value, description) VALUES
('patio', '{"ativo": true, "tempo_min_s": 120, "tempo_max_s": 180, "massa_referencia_kg": 50000,
            "exigir_assinatura_para_sair": true, "reentrada_descarga_s": 60}',
 'Pátio: fila de carregamento/descarga com tempo REAL por caminhão (2 a 3 minutos por padrão)'),
('documentos', '{"emitir_nf_no_carregamento": true, "emitir_documentos_de_cadastro": true}',
 'Documentos virtuais (sem valor fiscal): nota no carregamento e documentos de cadastro'),
('gps', '{"permitir_viagem_virtual": true, "segundos_reais_por_km": 2.0, "socorro_litros": 120, "socorro_taxa_onc": 350, "socorro_fator_preco": 1.6,
          "reparo_onc_por_ponto": 120, "descanso_min_simulados": 30, "desgaste_pct_por_100km": 0.25}',
 'GPS do app: ritmo da viagem virtual, socorro, oficina e descanso'),
('comunicacao', '{"chat_ativo": true, "radio_ativo": true, "mensagens_por_minuto": 20, "transmissoes_por_minuto": 6,
                  "duracao_max_radio_s": 20, "retencao_radio_h": 24, "palavras_bloqueadas": [],
                  "canais_radio": {"1": "Geral ONOOBI"}}',
 'Chat e rádio PX do app (moderação e limites)'),
('assistente', '{"provedor": "regras", "modelo": "claude-haiku-5-5", "perguntas_por_minuto": 10, "max_tokens": 350}',
 'Copiloto: "regras" (sem custo) ou "anthropic" (exige ANTHROPIC_API_KEY no servidor)')
ON CONFLICT (key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- Transições da carga com o novo estado "carregado"
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION onoobi.freight_transition(p_load uuid, p_to onoobi.load_status, p_source text, p_actor uuid,
                                                     p_data jsonb DEFAULT '{}'::jsonb)
RETURNS onoobi.load_status
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  l onoobi.freight_loads%ROWTYPE; o onoobi.freight_orders%ROWTYPE; p onoobi.products%ROWTYPE;
  v onoobi.vehicles%ROWTYPE; fo onoobi.facilities%ROWTYPE;
  v_allowed onoobi.load_status[]; v_kg numeric; v_usage onoobi.facility_daily_usage;
BEGIN
  IF p_to = 'cancelado' THEN
    PERFORM onoobi.freight_cancel_load(p_load, COALESCE(p_data->>'motivo', 'cancelado'), p_source, p_actor);
    RETURN 'cancelado';
  END IF;
  IF p_to = 'entregue' THEN
    RAISE EXCEPTION 'TRANSICAO_INVALIDA: use a confirmação de entrega' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO l FROM onoobi.freight_loads WHERE id = p_load FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CARGA_INEXISTENTE: carga não encontrada' USING ERRCODE = 'P0001'; END IF;

  v_allowed := CASE l.status::text
    WHEN 'frete_reservado'            THEN ARRAY['aguardando_carregamento','em_carregamento','em_transito']
    WHEN 'aguardando_carregamento'    THEN ARRAY['em_carregamento','em_transito']
    WHEN 'em_carregamento'            THEN ARRAY['carregado','em_transito']
    WHEN 'carregado'                  THEN ARRAY['em_transito']
    WHEN 'em_transito'                THEN ARRAY['em_descanso','em_fiscalizacao','aguardando_descarregamento','em_descarregamento']
    WHEN 'em_descanso'                THEN ARRAY['em_transito','em_fiscalizacao','aguardando_descarregamento']
    WHEN 'em_fiscalizacao'            THEN ARRAY['em_transito','em_descanso']
    WHEN 'aguardando_descarregamento' THEN ARRAY['em_descarregamento']
    WHEN 'em_descarregamento'         THEN ARRAY['aguardando_descarregamento']
    ELSE ARRAY[]::text[] END::onoobi.load_status[];
  IF l.status = p_to THEN RETURN l.status; END IF;
  IF NOT (p_to = ANY (v_allowed)) THEN
    RAISE EXCEPTION 'TRANSICAO_INVALIDA: a carga % não pode ir de "%" para "%"', l.code, l.status, p_to USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO o FROM onoobi.freight_orders WHERE id = l.order_id FOR UPDATE;
  SELECT * INTO p FROM onoobi.products WHERE id = o.product_id;

  -- Carregamento: respeita a capacidade diária de expedição e baixa o estoque da origem.
  IF p_to::text IN ('em_carregamento','carregado','em_transito') AND l.loaded_sim IS NULL THEN
    SELECT * INTO fo FROM onoobi.facilities WHERE id = o.origin_facility_id;
    v_kg := l.quantity * p.density_kg_per_unit;
    v_usage := onoobi.daily_usage_today(fo.id);
    IF fo.daily_out_capacity IS NOT NULL AND v_usage.shipped_kg + v_kg > fo.daily_out_capacity THEN
      RAISE EXCEPTION 'FILA_CARREGAMENTO: "%" atingiu a capacidade diária de expedição (% t de % t); aguarde a próxima janela',
        fo.name, round(v_usage.shipped_kg / 1000, 1), round(fo.daily_out_capacity / 1000, 1) USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF p_to::text IN ('carregado','em_transito') AND l.loaded_sim IS NULL THEN
    SELECT * INTO v FROM onoobi.vehicles WHERE id = l.vehicle_id FOR UPDATE;
    IF o.machine_id IS NULL THEN
      PERFORM onoobi.stock_consume(o.origin_facility_id, o.product_id, l.quantity, 'saida_frete', 'freight_load', l.id,
                                   'Carregamento ' || l.code, true);
    END IF;
    PERFORM onoobi.daily_usage_add(o.origin_facility_id, 0, v_kg);
    UPDATE onoobi.freight_loads
       SET loaded_sim = onoobi.sim_now(),
           scale_ticket = jsonb_build_object(
             'tara_kg', v.tare_kg, 'liquido_kg', round(v_kg), 'bruto_kg', round(v.tare_kg + v_kg),
             'pbt_maximo_kg', v.max_gross_kg,
             'origem', CASE WHEN p_data ? 'cargo_mass_kg' THEN 'telemetria' ELSE 'simulado' END,
             'massa_telemetria_kg', p_data->'cargo_mass_kg'),
           docs = docs || jsonb_build_object('aviso', 'Documentos exclusivamente virtuais, sem validade fiscal ou jurídica.')
     WHERE id = l.id;
  END IF;
  IF p_to = 'em_transito' THEN
    UPDATE onoobi.vehicles SET status = 'em_viagem' WHERE id = l.vehicle_id;
  END IF;

  IF p_to IN ('aguardando_descarregamento','em_descarregamento') THEN
    UPDATE onoobi.freight_loads SET arrived_sim = COALESCE(arrived_sim, onoobi.sim_now()) WHERE id = l.id;
  END IF;
  IF p_data ? 'telemetry_job' THEN
    UPDATE onoobi.freight_loads SET telemetry_job = p_data->'telemetry_job' WHERE id = l.id;
  END IF;

  UPDATE onoobi.freight_loads SET status = p_to, updated_at = now() WHERE id = l.id;
  INSERT INTO onoobi.freight_load_events (load_id, from_status, to_status, source, actor, data)
  VALUES (l.id, l.status, p_to, p_source, p_actor, p_data - 'telemetry_job');
  RETURN p_to;
END $$;

UPDATE onoobi.schema_info SET value = '9' WHERE key = 'schema_version';
