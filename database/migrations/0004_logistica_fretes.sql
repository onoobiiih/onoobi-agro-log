-- =============================================================================
-- ONOOBI AGRO LOG — 0004 Logística: veículos, pedidos comerciais, fretes e cargas
--
-- Fluxo:
--   pedido comercial (trade_order)  ──►  necessidade de transporte (freight_order)
--   freight_order de N toneladas    ──►  várias cargas (freight_loads), uma por motorista,
--                                        cada uma limitada ao conjunto veicular dele.
-- Dinheiro: o contratante deposita o valor do frete em custódia ao criar a ordem;
-- cada entrega validada libera o pagamento proporcional. O valor da mercadoria fica
-- em custódia comercial e é liberado ao vendedor conforme as entregas.
-- Nada é criado ou transferido instantaneamente: o estoque só entra no destino
-- quando a carga é entregue.
-- =============================================================================
SET search_path = onoobi, public;

CREATE TYPE onoobi.load_status AS ENUM (
  'aguardando_motorista', 'frete_reservado', 'aguardando_carregamento', 'em_carregamento',
  'em_transito', 'em_descanso', 'em_fiscalizacao', 'aguardando_descarregamento',
  'em_descarregamento', 'entregue', 'cancelado'
);
CREATE TYPE onoobi.order_status AS ENUM ('aberto', 'em_andamento', 'concluido', 'cancelado', 'expirado');

-- ---------------------------------------------------------------------------
-- Configurações veiculares (valores de referência — confira a resolução CONTRAN vigente)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.vehicle_configs (
  code             text PRIMARY KEY,
  name             text NOT NULL,
  axles            integer NOT NULL CHECK (axles BETWEEN 2 AND 12),
  max_gross_kg     numeric(10,1) NOT NULL CHECK (max_gross_kg > 0),
  typical_tare_kg  numeric(10,1) NOT NULL CHECK (typical_tare_kg > 0),
  note             text
);

CREATE TABLE onoobi.vehicles (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_org_id         uuid REFERENCES onoobi.organizations(id),
  owner_user_id        uuid REFERENCES onoobi.users(id),
  plate                text NOT NULL UNIQUE,              -- placa virtual
  brand                text NOT NULL,
  model                text NOT NULL,
  config_code          text NOT NULL REFERENCES onoobi.vehicle_configs(code),
  trailer_type         onoobi.trailer_type NOT NULL,
  tare_kg              numeric(10,1) NOT NULL CHECK (tare_kg > 0),
  max_gross_kg         numeric(10,1) NOT NULL CHECK (max_gross_kg > 0),
  capacity_kg          numeric(10,1) GENERATED ALWAYS AS (max_gross_kg - tare_kg) STORED,
  fuel_km_per_l        numeric(6,2) NOT NULL DEFAULT 2.3,
  odometer_km          numeric(12,1) NOT NULL DEFAULT 0,
  condition_pct        numeric(5,2) NOT NULL DEFAULT 100 CHECK (condition_pct BETWEEN 0 AND 100),
  status               text NOT NULL DEFAULT 'disponivel' CHECK (status IN ('disponivel','em_viagem','manutencao','vendido')),
  assigned_driver_id   uuid REFERENCES onoobi.users(id),
  purchase_value_cents bigint NOT NULL DEFAULT 0,
  is_demo              boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CHECK ((owner_org_id IS NULL) <> (owner_user_id IS NULL)),
  CHECK (max_gross_kg > tare_kg)
);

-- ---------------------------------------------------------------------------
-- Pedidos comerciais (compra de insumos, venda de produção, transferências)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.trade_orders (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                    text NOT NULL UNIQUE DEFAULT onoobi.next_code('PC'),
  kind                    text NOT NULL CHECK (kind IN ('compra_insumo','venda_producao','transferencia','industrial','equipamento')),
  buyer_org_id            uuid NOT NULL REFERENCES onoobi.organizations(id),
  seller_org_id           uuid NOT NULL REFERENCES onoobi.organizations(id),
  product_id              uuid NOT NULL REFERENCES onoobi.products(id),
  quantity                numeric(18,3) NOT NULL CHECK (quantity > 0),
  unit_price              numeric(14,4) NOT NULL CHECK (unit_price >= 0),
  total_cents             bigint NOT NULL CHECK (total_cents >= 0),
  escrow_remaining_cents  bigint NOT NULL DEFAULT 0 CHECK (escrow_remaining_cents >= 0),
  delivered_qty           numeric(18,3) NOT NULL DEFAULT 0,
  origin_facility_id      uuid NOT NULL REFERENCES onoobi.facilities(id),
  destination_facility_id uuid NOT NULL REFERENCES onoobi.facilities(id),
  freight_order_id        uuid,
  status                  text NOT NULL DEFAULT 'aguardando_transporte'
                          CHECK (status IN ('aguardando_transporte','em_transporte','entregue','cancelado')),
  request_key             text UNIQUE,
  created_by              uuid REFERENCES onoobi.users(id),
  sim_created_at          timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  created_at              timestamptz NOT NULL DEFAULT now(),
  CHECK (buyer_org_id <> seller_org_id OR kind = 'transferencia')
);

-- ---------------------------------------------------------------------------
-- Ordens de frete (necessidades de transporte) e cargas individuais
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.freight_orders (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                    text NOT NULL UNIQUE DEFAULT onoobi.next_code('FR'),
  contractor_org_id       uuid NOT NULL REFERENCES onoobi.organizations(id),
  origin_facility_id      uuid NOT NULL REFERENCES onoobi.facilities(id),
  destination_facility_id uuid NOT NULL REFERENCES onoobi.facilities(id),
  product_id              uuid NOT NULL REFERENCES onoobi.products(id),
  total_qty               numeric(18,3) NOT NULL CHECK (total_qty > 0),
  reserved_qty            numeric(18,3) NOT NULL DEFAULT 0,
  delivered_qty           numeric(18,3) NOT NULL DEFAULT 0,
  cancelled_qty           numeric(18,3) NOT NULL DEFAULT 0,
  price_per_t_cents       bigint NOT NULL CHECK (price_per_t_cents > 0),
  distance_km             numeric(10,1) NOT NULL CHECK (distance_km > 0),
  pricing                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  trailer_type            onoobi.trailer_type NOT NULL,
  deadline_sim            timestamptz NOT NULL,
  priority                text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','alta','urgente')),
  escrow_total_cents      bigint NOT NULL DEFAULT 0,
  escrow_remaining_cents  bigint NOT NULL DEFAULT 0 CHECK (escrow_remaining_cents >= 0),
  status                  onoobi.order_status NOT NULL DEFAULT 'aberto',
  carrier_only_org_id     uuid REFERENCES onoobi.organizations(id),
  trade_id                uuid REFERENCES onoobi.trade_orders(id),
  machine_id              uuid,
  min_load_qty            numeric(18,3),
  notes                   text,
  request_key             text UNIQUE,
  is_demo                 boolean NOT NULL DEFAULT false,
  created_by              uuid REFERENCES onoobi.users(id),
  sim_created_at          timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  created_at              timestamptz NOT NULL DEFAULT now(),
  CHECK (origin_facility_id <> destination_facility_id),
  CHECK (reserved_qty >= 0 AND delivered_qty >= 0 AND cancelled_qty >= 0),
  CHECK (reserved_qty + delivered_qty + cancelled_qty <= total_qty + 0.001)
);
CREATE INDEX freight_orders_status_idx ON onoobi.freight_orders (status);
ALTER TABLE onoobi.trade_orders ADD CONSTRAINT trade_orders_freight_fk
  FOREIGN KEY (freight_order_id) REFERENCES onoobi.freight_orders(id);

CREATE TABLE onoobi.freight_loads (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                 text NOT NULL UNIQUE DEFAULT onoobi.next_code('CG'),
  order_id             uuid NOT NULL REFERENCES onoobi.freight_orders(id),
  driver_user_id       uuid NOT NULL REFERENCES onoobi.users(id),
  carrier_org_id       uuid REFERENCES onoobi.organizations(id),
  vehicle_id           uuid NOT NULL REFERENCES onoobi.vehicles(id),
  quantity             numeric(18,3) NOT NULL CHECK (quantity > 0),
  status               onoobi.load_status NOT NULL DEFAULT 'frete_reservado',
  reserved_sim         timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  loaded_sim           timestamptz,
  arrived_sim          timestamptz,
  delivered_sim        timestamptz,
  cancelled_sim        timestamptz,
  cancel_reason        text,
  scale_ticket         jsonb,
  telemetry_job        jsonb,
  verification         jsonb NOT NULL DEFAULT '{}'::jsonb,
  verification_status  text NOT NULL DEFAULT 'pendente'
                       CHECK (verification_status IN ('pendente','verificada','com_alertas','declarada','rejeitada')),
  gross_payment_cents  bigint,
  penalty_cents        bigint,
  net_payment_cents    bigint,
  commission_cents     bigint,
  damage_pct           numeric(6,3),
  distance_driven_km   numeric(10,1),
  fuel_used_l          numeric(10,1),
  docs                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX freight_loads_order_idx ON onoobi.freight_loads (order_id);
CREATE UNIQUE INDEX freight_loads_driver_active_uq ON onoobi.freight_loads (driver_user_id)
  WHERE status NOT IN ('entregue','cancelado');
CREATE UNIQUE INDEX freight_loads_vehicle_active_uq ON onoobi.freight_loads (vehicle_id)
  WHERE status NOT IN ('entregue','cancelado');

CREATE TABLE onoobi.freight_load_events (
  id           bigserial PRIMARY KEY,
  load_id      uuid NOT NULL REFERENCES onoobi.freight_loads(id),
  at           timestamptz NOT NULL DEFAULT now(),
  sim_at       timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  from_status  onoobi.load_status,
  to_status    onoobi.load_status,
  source       text NOT NULL CHECK (source IN ('motorista','telemetria','sistema','admin')),
  actor        uuid REFERENCES onoobi.users(id),
  data         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX freight_load_events_load_idx ON onoobi.freight_load_events (load_id, id);

-- ---------------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.facility_inbound_pending(p_facility uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(onoobi.qty_in_capacity_unit(p_facility, o.product_id, o.total_qty - o.delivered_qty - o.cancelled_qty)), 0)
    FROM onoobi.freight_orders o
   WHERE o.destination_facility_id = p_facility AND o.status IN ('aberto','em_andamento') AND o.machine_id IS NULL
$$;

CREATE FUNCTION onoobi.trailer_compatible(p_order onoobi.trailer_type, p_vehicle onoobi.trailer_type) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_order = p_vehicle
      OR (p_order IN ('graneleira','basculante') AND p_vehicle IN ('graneleira','basculante'))
      OR (p_order IN ('bau','sider') AND p_vehicle IN ('bau','sider'))
$$;

CREATE FUNCTION onoobi.daily_usage_add(p_facility uuid, p_in numeric, p_out numeric) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO onoobi.facility_daily_usage (facility_id, sim_date, received_kg, shipped_kg)
  VALUES (p_facility, (onoobi.sim_now() AT TIME ZONE 'America/Sao_Paulo')::date, p_in, p_out)
  ON CONFLICT (facility_id, sim_date) DO UPDATE
    SET received_kg = onoobi.facility_daily_usage.received_kg + EXCLUDED.received_kg,
        shipped_kg  = onoobi.facility_daily_usage.shipped_kg + EXCLUDED.shipped_kg
$$;

CREATE FUNCTION onoobi.daily_usage_today(p_facility uuid) RETURNS onoobi.facility_daily_usage
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT u FROM onoobi.facility_daily_usage u
      WHERE facility_id = p_facility AND sim_date = (onoobi.sim_now() AT TIME ZONE 'America/Sao_Paulo')::date),
    ROW(p_facility, (onoobi.sim_now() AT TIME ZONE 'America/Sao_Paulo')::date, 0, 0)::onoobi.facility_daily_usage)
$$;

-- ---------------------------------------------------------------------------
-- Criação de ordem de frete com custódia do valor e reserva da carga na origem
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_create_order(
  p_contractor uuid, p_origin uuid, p_destination uuid, p_product uuid, p_qty numeric,
  p_price_per_t_cents bigint, p_distance_km numeric, p_pricing jsonb, p_deadline timestamptz,
  p_priority text, p_actor uuid, p_request_key text DEFAULT NULL, p_trade uuid DEFAULT NULL,
  p_carrier_only uuid DEFAULT NULL, p_min_load numeric DEFAULT NULL, p_machine uuid DEFAULT NULL,
  p_notes text DEFAULT NULL, p_is_demo boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  v_id uuid; fo onoobi.facilities%ROWTYPE; fd onoobi.facilities%ROWTYPE; p onoobi.products%ROWTYPE;
  v_need numeric; v_free numeric; v_escrow bigint; v_code text;
BEGIN
  IF p_request_key IS NOT NULL THEN
    SELECT id INTO v_id FROM onoobi.freight_orders WHERE request_key = p_request_key;
    IF FOUND THEN RETURN v_id; END IF;   -- requisição repetida: não duplica o frete
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'QUANTIDADE_INVALIDA: quantidade deve ser positiva' USING ERRCODE = 'P0001'; END IF;
  IF p_price_per_t_cents IS NULL OR p_price_per_t_cents <= 0 THEN RAISE EXCEPTION 'VALOR_INVALIDO: valor do frete por tonelada inválido' USING ERRCODE = 'P0001'; END IF;
  IF p_deadline <= onoobi.sim_now() THEN RAISE EXCEPTION 'PRAZO_INVALIDO: o prazo precisa estar no futuro' USING ERRCODE = 'P0001'; END IF;

  SELECT * INTO p FROM onoobi.products WHERE id = p_product;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUTO_INEXISTENTE: produto não encontrado' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO fo FROM onoobi.facilities WHERE id = p_origin;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNIDADE_INEXISTENTE: origem não encontrada' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO fd FROM onoobi.facilities WHERE id = p_destination FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNIDADE_INEXISTENTE: destino não encontrado' USING ERRCODE = 'P0001'; END IF;

  IF p_machine IS NULL AND NOT fd.infinite_sink THEN
    IF fd.allowed_categories IS NOT NULL AND NOT (p.category = ANY (fd.allowed_categories)) THEN
      RAISE EXCEPTION 'PRODUTO_INCOMPATIVEL: "%" não recebe produtos da categoria %', fd.name, p.category USING ERRCODE = 'P0001';
    END IF;
    IF fd.single_product AND EXISTS (
         SELECT 1 FROM onoobi.stock_lots WHERE facility_id = fd.id AND product_id <> p_product AND quantity > 0
         UNION ALL
         SELECT 1 FROM onoobi.freight_orders WHERE destination_facility_id = fd.id AND product_id <> p_product
            AND status IN ('aberto','em_andamento')) THEN
      RAISE EXCEPTION 'SILO_COM_OUTRO_PRODUTO: "%" armazena ou aguarda outro produto', fd.name USING ERRCODE = 'P0001';
    END IF;
    v_need := onoobi.qty_in_capacity_unit(fd.id, p_product, p_qty);
    v_free := fd.capacity - onoobi.facility_usage(fd.id) - onoobi.facility_inbound_pending(fd.id);
    IF v_need > v_free THEN
      RAISE EXCEPTION 'CAPACIDADE_DESTINO_INSUFICIENTE: "%" tem % % livres (já descontadas as entregas agendadas) e o frete exige % %',
        fd.name, round(GREATEST(v_free, 0), 1), fd.capacity_unit, round(v_need, 1), fd.capacity_unit USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF p_machine IS NULL THEN
    PERFORM onoobi.stock_reserve(p_origin, p_product, p_qty);
  END IF;

  v_escrow := ceil(p_qty * p.density_kg_per_unit / 1000.0 * p_price_per_t_cents)::bigint;
  v_code := onoobi.next_code('FR');
  INSERT INTO onoobi.freight_orders (code, contractor_org_id, origin_facility_id, destination_facility_id, product_id,
      total_qty, price_per_t_cents, distance_km, pricing, trailer_type, deadline_sim, priority, escrow_total_cents,
      escrow_remaining_cents, carrier_only_org_id, trade_id, machine_id, min_load_qty, notes, request_key, is_demo, created_by)
  VALUES (v_code, p_contractor, p_origin, p_destination, p_product, p_qty, p_price_per_t_cents, p_distance_km,
      COALESCE(p_pricing, '{}'::jsonb), p.trailer_type, p_deadline, COALESCE(p_priority, 'normal'), v_escrow, v_escrow,
      p_carrier_only, p_trade, p_machine, p_min_load, p_notes, p_request_key, p_is_demo, p_actor)
  RETURNING id INTO v_id;

  PERFORM onoobi.onc_transfer(onoobi.org_wallet(p_contractor), onoobi.system_account('custodia_fretes'), v_escrow,
    'custodia_frete', 'Custódia do frete ' || v_code, 'frete:' || v_id || ':custodia', 'freight_order', v_id, p_actor);
  RETURN v_id;
END $$;

-- ---------------------------------------------------------------------------
-- Reserva de carga por um motorista (divide a ordem conforme o conjunto veicular)
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_reserve(p_order uuid, p_driver uuid, p_vehicle uuid, p_qty numeric, p_actor uuid)
RETURNS uuid
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  o onoobi.freight_orders%ROWTYPE; v onoobi.vehicles%ROWTYPE; p onoobi.products%ROWTYPE;
  v_remaining numeric; v_max numeric; v_qty numeric; v_carrier uuid; v_load uuid; v_owner_type onoobi.org_type;
BEGIN
  SELECT * INTO o FROM onoobi.freight_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FRETE_INEXISTENTE: frete não encontrado' USING ERRCODE = 'P0001'; END IF;
  IF o.status NOT IN ('aberto') THEN
    RAISE EXCEPTION 'FRETE_INDISPONIVEL: o frete % não está aberto para reservas (%)', o.code, o.status USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM onoobi.freight_loads WHERE driver_user_id = p_driver AND status NOT IN ('entregue','cancelado')) THEN
    RAISE EXCEPTION 'MOTORISTA_COM_FRETE_ATIVO: conclua ou cancele seu frete atual antes de reservar outro' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO p FROM onoobi.products WHERE id = o.product_id;
  SELECT * INTO v FROM onoobi.vehicles WHERE id = p_vehicle FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VEICULO_INEXISTENTE: veículo não encontrado' USING ERRCODE = 'P0001'; END IF;
  IF v.status <> 'disponivel' THEN
    RAISE EXCEPTION 'VEICULO_INDISPONIVEL: o veículo % está %', v.plate, v.status USING ERRCODE = 'P0001';
  END IF;

  -- O motorista precisa ter direito de uso do veículo.
  IF v.owner_user_id IS NOT NULL THEN
    IF v.owner_user_id <> p_driver THEN
      RAISE EXCEPTION 'VEICULO_DE_OUTRO_MOTORISTA: o veículo % pertence a outro motorista', v.plate USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM onoobi.memberships WHERE user_id = p_driver AND org_id = v.owner_org_id) THEN
      RAISE EXCEPTION 'SEM_VINCULO: você não está vinculado à empresa dona do veículo %', v.plate USING ERRCODE = 'P0001';
    END IF;
    IF v.assigned_driver_id IS NOT NULL AND v.assigned_driver_id <> p_driver THEN
      RAISE EXCEPTION 'VEICULO_ATRIBUIDO: o veículo % está atribuído a outro motorista', v.plate USING ERRCODE = 'P0001';
    END IF;
    SELECT type INTO v_owner_type FROM onoobi.organizations WHERE id = v.owner_org_id;
    IF v_owner_type IN ('transportadora','cooperativa','fazenda','industria') THEN v_carrier := v.owner_org_id; END IF;
  END IF;

  IF o.carrier_only_org_id IS NOT NULL AND v_carrier IS DISTINCT FROM o.carrier_only_org_id THEN
    RAISE EXCEPTION 'FRETE_EXCLUSIVO: este frete é exclusivo de outra transportadora' USING ERRCODE = 'P0001';
  END IF;
  IF NOT onoobi.trailer_compatible(o.trailer_type, v.trailer_type) THEN
    RAISE EXCEPTION 'CARRETA_INCOMPATIVEL: o frete exige carreta % e o veículo % usa %', o.trailer_type, v.plate, v.trailer_type
      USING ERRCODE = 'P0001';
  END IF;

  v_remaining := o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty;
  IF v_remaining <= 0 THEN RAISE EXCEPTION 'FRETE_ESGOTADO: não há mais carga disponível neste frete' USING ERRCODE = 'P0001'; END IF;
  v_max := floor(v.capacity_kg / p.density_kg_per_unit);
  v_qty := COALESCE(p_qty, LEAST(v_remaining, v_max));
  IF v_qty <= 0 THEN RAISE EXCEPTION 'QUANTIDADE_INVALIDA: quantidade deve ser positiva' USING ERRCODE = 'P0001'; END IF;
  IF v_qty * p.density_kg_per_unit > v.capacity_kg + 0.5 THEN
    RAISE EXCEPTION 'EXCESSO_DE_PESO: o conjunto % suporta % kg de carga líquida; a reserva pede % kg',
      v.plate, v.capacity_kg, round(v_qty * p.density_kg_per_unit) USING ERRCODE = 'P0001';
  END IF;
  IF v_qty > v_remaining + 0.001 THEN
    RAISE EXCEPTION 'QUANTIDADE_INDISPONIVEL: restam % neste frete', round(v_remaining, 3) USING ERRCODE = 'P0001';
  END IF;
  IF o.min_load_qty IS NOT NULL AND v_qty < o.min_load_qty AND v_qty < v_remaining THEN
    RAISE EXCEPTION 'CARGA_MINIMA: a carga mínima deste frete é %', o.min_load_qty USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO onoobi.freight_loads (order_id, driver_user_id, carrier_org_id, vehicle_id, quantity)
  VALUES (o.id, p_driver, v_carrier, v.id, v_qty) RETURNING id INTO v_load;

  UPDATE onoobi.freight_orders
     SET reserved_qty = reserved_qty + v_qty,
         status = CASE WHEN total_qty - (reserved_qty + v_qty) - delivered_qty - cancelled_qty <= 0.001
                       THEN 'em_andamento'::onoobi.order_status ELSE status END
   WHERE id = o.id;

  INSERT INTO onoobi.freight_load_events (load_id, from_status, to_status, source, actor, data)
  VALUES (v_load, NULL, 'frete_reservado', 'motorista', p_actor, jsonb_build_object('quantidade', v_qty, 'veiculo', v.plate));
  RETURN v_load;
END $$;

-- ---------------------------------------------------------------------------
-- Cancelamento de uma carga (devolve a quantidade para a ordem)
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_cancel_load(p_load uuid, p_reason text, p_source text, p_actor uuid, p_apply_penalty boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  l onoobi.freight_loads%ROWTYPE; o onoobi.freight_orders%ROWTYPE; p onoobi.products%ROWTYPE;
  v_pen bigint; v_payer uuid; v_old onoobi.load_status;
BEGIN
  SELECT * INTO l FROM onoobi.freight_loads WHERE id = p_load FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CARGA_INEXISTENTE: carga não encontrada' USING ERRCODE = 'P0001'; END IF;
  IF l.status IN ('entregue','cancelado') THEN
    RAISE EXCEPTION 'TRANSICAO_INVALIDA: a carga % já está %', l.code, l.status USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO o FROM onoobi.freight_orders WHERE id = l.order_id FOR UPDATE;
  SELECT * INTO p FROM onoobi.products WHERE id = o.product_id;
  v_old := l.status;

  IF l.loaded_sim IS NOT NULL AND o.machine_id IS NULL THEN
    -- A carga volta para a origem e fica novamente reservada para a ordem.
    IF NOT (SELECT infinite_source FROM onoobi.facilities WHERE id = o.origin_facility_id) THEN
      PERFORM onoobi.stock_receive(o.origin_facility_id, o.product_id, l.quantity, 'retorno_cancelamento',
                                   'freight_load', l.id, NULL, NULL, 'A', NULL, 'Retorno da carga ' || l.code);
      PERFORM onoobi.stock_reserve(o.origin_facility_id, o.product_id, l.quantity);
    END IF;
  END IF;

  UPDATE onoobi.freight_orders
     SET reserved_qty = reserved_qty - l.quantity,
         status = CASE WHEN status = 'em_andamento' THEN 'aberto'::onoobi.order_status ELSE status END
   WHERE id = o.id;
  UPDATE onoobi.vehicles SET status = 'disponivel' WHERE id = l.vehicle_id AND status = 'em_viagem';

  v_pen := 0;
  IF p_apply_penalty AND p_source IN ('motorista','telemetria') THEN
    v_pen := round(l.quantity * p.density_kg_per_unit / 1000.0 * o.price_per_t_cents
                   * onoobi.setting_num('fretes', 'multa_cancelamento_pct', 5) / 100.0)::bigint;
    IF v_pen > 0 THEN
      v_payer := COALESCE(onoobi.org_wallet(l.carrier_org_id), onoobi.user_wallet(l.driver_user_id));
      BEGIN
        PERFORM onoobi.onc_transfer(v_payer, onoobi.org_wallet(o.contractor_org_id), v_pen, 'multa_cancelamento',
          'Multa por cancelamento da carga ' || l.code, 'frete:' || l.id || ':multa_cancelamento', 'freight_load', l.id, p_actor);
      EXCEPTION WHEN raise_exception THEN
        v_pen := -v_pen; -- multa registrada como pendente (sem saldo)
      END;
    END IF;
  END IF;

  UPDATE onoobi.freight_loads
     SET status = 'cancelado', cancelled_sim = onoobi.sim_now(), cancel_reason = p_reason, updated_at = now(),
         penalty_cents = NULLIF(abs(v_pen), 0),
         verification = verification || CASE WHEN v_pen < 0 THEN '{"multa_pendente": true}'::jsonb ELSE '{}'::jsonb END
   WHERE id = l.id;
  INSERT INTO onoobi.freight_load_events (load_id, from_status, to_status, source, actor, data)
  VALUES (l.id, v_old, 'cancelado', p_source, p_actor, jsonb_build_object('motivo', p_reason, 'multa_cents', abs(v_pen)));
END $$;

-- ---------------------------------------------------------------------------
-- Mudança de estado operacional (com efeitos de carregamento)
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_transition(p_load uuid, p_to onoobi.load_status, p_source text, p_actor uuid,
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

  v_allowed := CASE l.status
    WHEN 'frete_reservado'            THEN ARRAY['aguardando_carregamento','em_carregamento','em_transito']::onoobi.load_status[]
    WHEN 'aguardando_carregamento'    THEN ARRAY['em_carregamento','em_transito']::onoobi.load_status[]
    WHEN 'em_carregamento'            THEN ARRAY['em_transito']::onoobi.load_status[]
    WHEN 'em_transito'                THEN ARRAY['em_descanso','em_fiscalizacao','aguardando_descarregamento','em_descarregamento']::onoobi.load_status[]
    WHEN 'em_descanso'                THEN ARRAY['em_transito','em_fiscalizacao','aguardando_descarregamento']::onoobi.load_status[]
    WHEN 'em_fiscalizacao'            THEN ARRAY['em_transito','em_descanso']::onoobi.load_status[]
    WHEN 'aguardando_descarregamento' THEN ARRAY['em_descarregamento']::onoobi.load_status[]
    WHEN 'em_descarregamento'         THEN ARRAY['aguardando_descarregamento']::onoobi.load_status[]
    ELSE ARRAY[]::onoobi.load_status[] END;
  IF l.status = p_to THEN RETURN l.status; END IF;
  IF NOT (p_to = ANY (v_allowed)) THEN
    RAISE EXCEPTION 'TRANSICAO_INVALIDA: a carga % não pode ir de "%" para "%"', l.code, l.status, p_to USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO o FROM onoobi.freight_orders WHERE id = l.order_id FOR UPDATE;
  SELECT * INTO p FROM onoobi.products WHERE id = o.product_id;

  -- Carregamento: respeita a capacidade diária de expedição e baixa o estoque da origem.
  IF p_to IN ('em_carregamento','em_transito') AND l.loaded_sim IS NULL THEN
    SELECT * INTO fo FROM onoobi.facilities WHERE id = o.origin_facility_id;
    v_kg := l.quantity * p.density_kg_per_unit;
    v_usage := onoobi.daily_usage_today(fo.id);
    IF fo.daily_out_capacity IS NOT NULL AND v_usage.shipped_kg + v_kg > fo.daily_out_capacity THEN
      RAISE EXCEPTION 'FILA_CARREGAMENTO: "%" atingiu a capacidade diária de expedição (% t de % t); aguarde a próxima janela',
        fo.name, round(v_usage.shipped_kg / 1000, 1), round(fo.daily_out_capacity / 1000, 1) USING ERRCODE = 'P0001';
    END IF;
  END IF;
  IF p_to = 'em_transito' AND l.loaded_sim IS NULL THEN
    SELECT * INTO v FROM onoobi.vehicles WHERE id = l.vehicle_id FOR UPDATE;
    IF o.machine_id IS NULL THEN
      PERFORM onoobi.stock_consume(o.origin_facility_id, o.product_id, l.quantity, 'saida_frete', 'freight_load', l.id,
                                   'Carregamento ' || l.code, true);
    END IF;
    PERFORM onoobi.daily_usage_add(o.origin_facility_id, 0, v_kg);
    UPDATE onoobi.vehicles SET status = 'em_viagem' WHERE id = v.id;
    UPDATE onoobi.freight_loads
       SET loaded_sim = onoobi.sim_now(),
           scale_ticket = jsonb_build_object(
             'tara_kg', v.tare_kg, 'liquido_kg', round(v_kg), 'bruto_kg', round(v.tare_kg + v_kg),
             'pbt_maximo_kg', v.max_gross_kg,
             'origem', CASE WHEN p_data ? 'cargo_mass_kg' THEN 'telemetria' ELSE 'simulado' END,
             'massa_telemetria_kg', p_data->'cargo_mass_kg'),
           docs = docs || jsonb_build_object(
             'ordem_carregamento', 'OC-' || l.code, 'nota_fiscal_virtual', 'NFV-' || l.code,
             'cte_virtual', 'CTEV-' || l.code, 'mdfe_virtual', 'MDFEV-' || l.code, 'romaneio', 'ROM-' || l.code,
             'aviso', 'Documentos exclusivamente virtuais, sem validade fiscal ou jurídica.')
     WHERE id = l.id;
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

-- ---------------------------------------------------------------------------
-- Confirmação de entrega: estoque no destino + pagamentos + liquidação comercial
-- Retorna {ok:false, motivo} quando o destino não pode receber (fila/capacidade).
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_deliver(p_load uuid, p_damage_pct numeric, p_verification jsonb,
                                       p_verification_status text, p_source text, p_actor uuid,
                                       p_distance_km numeric DEFAULT NULL, p_fuel_l numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  l onoobi.freight_loads%ROWTYPE; o onoobi.freight_orders%ROWTYPE; p onoobi.products%ROWTYPE;
  fd onoobi.facilities%ROWTYPE; fo onoobi.facilities%ROWTYPE; t onoobi.trade_orders%ROWTYPE;
  v_kg numeric; v_usage onoobi.facility_daily_usage; v_gross bigint; v_pen_damage bigint; v_pen_late bigint;
  v_pen bigint; v_net bigint; v_payee uuid; v_comm bigint := 0; v_pct numeric; v_goods bigint; v_refund bigint;
  v_msg text;
BEGIN
  SELECT * INTO l FROM onoobi.freight_loads WHERE id = p_load FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'CARGA_INEXISTENTE: carga não encontrada' USING ERRCODE = 'P0001'; END IF;
  IF l.status NOT IN ('em_transito','em_descanso','em_fiscalizacao','aguardando_descarregamento','em_descarregamento') THEN
    RAISE EXCEPTION 'TRANSICAO_INVALIDA: a carga % está "%" e não pode ser entregue', l.code, l.status USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO o FROM onoobi.freight_orders WHERE id = l.order_id FOR UPDATE;
  SELECT * INTO p FROM onoobi.products WHERE id = o.product_id;
  SELECT * INTO fd FROM onoobi.facilities WHERE id = o.destination_facility_id;
  SELECT * INTO fo FROM onoobi.facilities WHERE id = o.origin_facility_id;
  v_kg := l.quantity * p.density_kg_per_unit;

  -- Fila de descarga: capacidade diária de recebimento
  v_usage := onoobi.daily_usage_today(fd.id);
  IF fd.daily_in_capacity IS NOT NULL AND v_usage.received_kg + v_kg > fd.daily_in_capacity THEN
    v_msg := format('FILA_DESCARGA: "%s" atingiu a capacidade diária de recebimento', fd.name);
  ELSIF o.machine_id IS NULL THEN
    BEGIN
      PERFORM onoobi.stock_receive(fd.id, o.product_id, l.quantity, 'entrada_frete', 'freight_load', l.id,
        NULLIF(p_verification->>'umidade_pct', '')::numeric, NULL, 'A', fo.org_id, 'Frete ' || o.code || ' / carga ' || l.code);
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM LIKE 'CAPACIDADE_EXCEDIDA%' OR SQLERRM LIKE 'UNIDADE_INDISPONIVEL%' OR SQLERRM LIKE 'SILO_COM_OUTRO_PRODUTO%' THEN
        v_msg := SQLERRM;
      ELSE
        RAISE;
      END IF;
    END;
  END IF;

  IF v_msg IS NOT NULL THEN
    UPDATE onoobi.freight_loads SET status = 'aguardando_descarregamento', arrived_sim = COALESCE(arrived_sim, onoobi.sim_now()),
           verification = verification || COALESCE(p_verification, '{}'::jsonb), updated_at = now()
     WHERE id = l.id;
    INSERT INTO onoobi.freight_load_events (load_id, from_status, to_status, source, actor, data)
    VALUES (l.id, l.status, 'aguardando_descarregamento', p_source, p_actor, jsonb_build_object('motivo', v_msg));
    RETURN jsonb_build_object('ok', false, 'motivo', v_msg);
  END IF;

  PERFORM onoobi.daily_usage_add(fd.id, v_kg, 0);
  IF o.machine_id IS NOT NULL THEN
    EXECUTE 'UPDATE onoobi.machines SET status = ''disponivel'' WHERE id = $1' USING o.machine_id;
  END IF;

  -- Pagamento do frete (liberado da custódia)
  v_gross := LEAST(round(v_kg / 1000.0 * o.price_per_t_cents)::bigint, o.escrow_remaining_cents);
  v_pen_damage := round(v_gross * LEAST(COALESCE(p_damage_pct, 0), 100) / 100.0
                        * onoobi.setting_num('fretes', 'fator_penalidade_avaria', 1))::bigint;
  v_pen_late := CASE WHEN onoobi.sim_now() > o.deadline_sim
                     THEN round(v_gross * onoobi.setting_num('fretes', 'multa_atraso_pct', 10) / 100.0)::bigint ELSE 0 END;
  v_pen := LEAST(v_gross, v_pen_damage + v_pen_late);
  v_net := v_gross - v_pen;
  v_payee := COALESCE(onoobi.org_wallet(l.carrier_org_id), onoobi.user_wallet(l.driver_user_id));

  IF v_net > 0 THEN
    PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_fretes'), v_payee, v_net, 'frete_pagamento',
      'Pagamento do frete ' || o.code || ' / carga ' || l.code, 'frete:' || l.id || ':pagamento', 'freight_load', l.id, p_actor);
  END IF;
  IF v_pen > 0 THEN
    PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_fretes'), onoobi.org_wallet(o.contractor_org_id), v_pen,
      'frete_penalidade', 'Penalidade (avaria/atraso) da carga ' || l.code, 'frete:' || l.id || ':penalidade', 'freight_load', l.id, p_actor);
  END IF;
  IF l.carrier_org_id IS NOT NULL AND v_net > 0 THEN
    SELECT commission_pct INTO v_pct FROM onoobi.memberships WHERE user_id = l.driver_user_id AND org_id = l.carrier_org_id;
    v_comm := round(v_net * COALESCE(v_pct, 0) / 100.0)::bigint;
    IF v_comm > 0 THEN
      PERFORM onoobi.onc_transfer(v_payee, onoobi.user_wallet(l.driver_user_id), v_comm, 'comissao_motorista',
        'Comissão da carga ' || l.code, 'frete:' || l.id || ':comissao', 'freight_load', l.id, p_actor);
    END IF;
  END IF;

  UPDATE onoobi.freight_orders
     SET reserved_qty = reserved_qty - l.quantity,
         delivered_qty = delivered_qty + l.quantity,
         escrow_remaining_cents = escrow_remaining_cents - v_gross
   WHERE id = o.id RETURNING * INTO o;
  IF o.delivered_qty + o.cancelled_qty >= o.total_qty - 0.001 THEN
    UPDATE onoobi.freight_orders SET status = 'concluido' WHERE id = o.id;
    IF o.escrow_remaining_cents > 0 THEN
      PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_fretes'), onoobi.org_wallet(o.contractor_org_id),
        o.escrow_remaining_cents, 'custodia_estorno', 'Sobra de custódia do frete ' || o.code,
        'frete:' || o.id || ':estorno_final', 'freight_order', o.id, p_actor);
      UPDATE onoobi.freight_orders SET escrow_remaining_cents = 0 WHERE id = o.id;
    END IF;
  END IF;

  -- Liquidação comercial proporcional à entrega
  IF o.trade_id IS NOT NULL THEN
    SELECT * INTO t FROM onoobi.trade_orders WHERE id = o.trade_id FOR UPDATE;
    v_goods := LEAST(round(l.quantity * t.unit_price * 100)::bigint, t.escrow_remaining_cents);
    IF v_goods > 0 THEN
      PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_comercial'), onoobi.org_wallet(t.seller_org_id), v_goods,
        'liquidacao_comercial', 'Liquidação do pedido ' || t.code || ' (carga ' || l.code || ')',
        'comercial:' || l.id, 'trade_order', t.id, p_actor);
    END IF;
    UPDATE onoobi.trade_orders
       SET delivered_qty = delivered_qty + l.quantity, escrow_remaining_cents = escrow_remaining_cents - v_goods,
           status = CASE WHEN delivered_qty + l.quantity >= quantity - 0.001 THEN 'entregue' ELSE 'em_transporte' END
     WHERE id = t.id RETURNING * INTO t;
    IF t.status = 'entregue' AND t.escrow_remaining_cents > 0 THEN
      v_refund := t.escrow_remaining_cents;
      PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_comercial'), onoobi.org_wallet(t.buyer_org_id), v_refund,
        'custodia_estorno', 'Sobra de custódia do pedido ' || t.code, 'comercial:' || t.id || ':estorno_final', 'trade_order', t.id, p_actor);
      UPDATE onoobi.trade_orders SET escrow_remaining_cents = 0 WHERE id = t.id;
    END IF;
  END IF;

  UPDATE onoobi.vehicles SET status = 'disponivel',
         odometer_km = odometer_km + COALESCE(p_distance_km, o.distance_km)
   WHERE id = l.vehicle_id;

  UPDATE onoobi.freight_loads
     SET status = 'entregue', delivered_sim = onoobi.sim_now(), arrived_sim = COALESCE(arrived_sim, onoobi.sim_now()),
         gross_payment_cents = v_gross, penalty_cents = v_pen, net_payment_cents = v_net, commission_cents = v_comm,
         damage_pct = p_damage_pct, verification = verification || COALESCE(p_verification, '{}'::jsonb),
         verification_status = COALESCE(p_verification_status, 'pendente'),
         distance_driven_km = COALESCE(p_distance_km, distance_driven_km), fuel_used_l = COALESCE(p_fuel_l, fuel_used_l),
         docs = docs || jsonb_build_object('comprovante_entrega', 'CE-' || l.code, 'comprovante_pesagem', 'PS-' || l.code),
         updated_at = now()
   WHERE id = l.id;
  INSERT INTO onoobi.freight_load_events (load_id, from_status, to_status, source, actor, data)
  VALUES (l.id, l.status, 'entregue', p_source, p_actor,
          jsonb_build_object('bruto_cents', v_gross, 'penalidade_cents', v_pen, 'liquido_cents', v_net, 'comissao_cents', v_comm));

  RETURN jsonb_build_object('ok', true, 'bruto_cents', v_gross, 'penalidade_cents', v_pen,
                            'liquido_cents', v_net, 'comissao_cents', v_comm, 'ordem_status', o.status);
END $$;

-- ---------------------------------------------------------------------------
-- Cancelamento/expiração de uma ordem inteira (devolve custódias e reservas)
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.freight_cancel_order(p_order uuid, p_reason text, p_actor uuid, p_final_status onoobi.order_status DEFAULT 'cancelado')
RETURNS void
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  o onoobi.freight_orders%ROWTYPE; t onoobi.trade_orders%ROWTYPE; l record; v_left numeric;
BEGIN
  SELECT * INTO o FROM onoobi.freight_orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'FRETE_INEXISTENTE: frete não encontrado' USING ERRCODE = 'P0001'; END IF;
  IF o.status IN ('concluido','cancelado','expirado') THEN
    RAISE EXCEPTION 'FRETE_ENCERRADO: o frete % já está %', o.code, o.status USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM onoobi.freight_loads WHERE order_id = o.id AND loaded_sim IS NOT NULL
               AND status NOT IN ('entregue','cancelado')) THEN
    RAISE EXCEPTION 'FRETE_EM_TRANSITO: há cargas já carregadas; aguarde as entregas antes de cancelar' USING ERRCODE = 'P0001';
  END IF;
  FOR l IN SELECT id FROM onoobi.freight_loads WHERE order_id = o.id AND status NOT IN ('entregue','cancelado') LOOP
    PERFORM onoobi.freight_cancel_load(l.id, 'Ordem cancelada pelo contratante', 'sistema', p_actor, false);
  END LOOP;
  SELECT * INTO o FROM onoobi.freight_orders WHERE id = p_order;
  v_left := o.total_qty - o.delivered_qty - o.cancelled_qty;
  IF v_left > 0 AND o.machine_id IS NULL THEN
    PERFORM onoobi.stock_release(o.origin_facility_id, o.product_id, v_left);
  END IF;
  IF o.escrow_remaining_cents > 0 THEN
    PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_fretes'), onoobi.org_wallet(o.contractor_org_id),
      o.escrow_remaining_cents, 'custodia_estorno', 'Estorno do frete ' || o.code || ' (' || p_reason || ')',
      'frete:' || o.id || ':estorno_cancelamento', 'freight_order', o.id, p_actor);
  END IF;
  UPDATE onoobi.freight_orders SET status = p_final_status, cancelled_qty = cancelled_qty + v_left,
         escrow_remaining_cents = 0, notes = COALESCE(notes || ' | ', '') || p_reason
   WHERE id = o.id;

  IF o.trade_id IS NOT NULL THEN
    SELECT * INTO t FROM onoobi.trade_orders WHERE id = o.trade_id FOR UPDATE;
    IF t.escrow_remaining_cents > 0 THEN
      PERFORM onoobi.onc_transfer(onoobi.system_account('custodia_comercial'), onoobi.org_wallet(t.buyer_org_id),
        t.escrow_remaining_cents, 'custodia_estorno', 'Estorno do pedido ' || t.code,
        'comercial:' || t.id || ':estorno_cancelamento', 'trade_order', t.id, p_actor);
    END IF;
    UPDATE onoobi.trade_orders SET status = CASE WHEN delivered_qty > 0 THEN 'entregue' ELSE 'cancelado' END,
           escrow_remaining_cents = 0 WHERE id = t.id;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Pedido comercial completo: custódia do valor da mercadoria + ordem de frete
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.trade_create(
  p_kind text, p_buyer uuid, p_seller uuid, p_product uuid, p_qty numeric, p_unit_price numeric,
  p_origin uuid, p_destination uuid, p_freight_payer uuid, p_freight_price_per_t_cents bigint,
  p_distance_km numeric, p_pricing jsonb, p_deadline timestamptz, p_priority text, p_actor uuid,
  p_request_key text DEFAULT NULL, p_is_demo boolean DEFAULT false
) RETURNS uuid
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE v_trade uuid; v_total bigint; v_code text; v_freight uuid;
BEGIN
  IF p_request_key IS NOT NULL THEN
    SELECT id INTO v_trade FROM onoobi.trade_orders WHERE request_key = p_request_key;
    IF FOUND THEN RETURN v_trade; END IF;
  END IF;
  IF p_qty IS NULL OR p_qty <= 0 THEN RAISE EXCEPTION 'QUANTIDADE_INVALIDA: quantidade deve ser positiva' USING ERRCODE = 'P0001'; END IF;
  IF (SELECT org_id FROM onoobi.facilities WHERE id = p_origin) <> p_seller THEN
    RAISE EXCEPTION 'ORIGEM_INVALIDA: a origem precisa pertencer ao vendedor' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT org_id FROM onoobi.facilities WHERE id = p_destination) <> p_buyer THEN
    RAISE EXCEPTION 'DESTINO_INVALIDO: o destino precisa pertencer ao comprador' USING ERRCODE = 'P0001';
  END IF;
  v_total := round(p_qty * p_unit_price * 100)::bigint;
  v_code := onoobi.next_code('PC');
  INSERT INTO onoobi.trade_orders (code, kind, buyer_org_id, seller_org_id, product_id, quantity, unit_price, total_cents,
      escrow_remaining_cents, origin_facility_id, destination_facility_id, request_key, created_by)
  VALUES (v_code, p_kind, p_buyer, p_seller, p_product, p_qty, p_unit_price, v_total, v_total, p_origin, p_destination,
      p_request_key, p_actor)
  RETURNING id INTO v_trade;
  IF v_total > 0 THEN
    PERFORM onoobi.onc_transfer(onoobi.org_wallet(p_buyer), onoobi.system_account('custodia_comercial'), v_total,
      'custodia_comercial', 'Custódia do pedido ' || v_code, 'comercial:' || v_trade || ':custodia', 'trade_order', v_trade, p_actor);
  END IF;
  v_freight := onoobi.freight_create_order(p_freight_payer, p_origin, p_destination, p_product, p_qty,
      p_freight_price_per_t_cents, p_distance_km, p_pricing, p_deadline, p_priority, p_actor,
      CASE WHEN p_request_key IS NULL THEN NULL ELSE p_request_key || ':frete' END, v_trade,
      NULL, NULL, NULL, 'Gerado pelo pedido ' || v_code, p_is_demo);
  UPDATE onoobi.trade_orders SET freight_order_id = v_freight WHERE id = v_trade;
  RETURN v_trade;
END $$;
