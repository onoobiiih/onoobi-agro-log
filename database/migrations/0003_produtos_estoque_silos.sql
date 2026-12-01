-- =============================================================================
-- ONOOBI AGRO LOG — 0003 Produtos, unidades de armazenagem, silos e estoque
--
-- Regras garantidas pelo banco:
--   * nenhuma descarga ultrapassa a capacidade da unidade;
--   * silos guardam um único produto por vez;
--   * consumo de estoque nunca deixa lote negativo (FIFO por data de entrada);
--   * quantidade reservada (contratos/fretes) não pode ser vendida ou consumida;
--   * toda movimentação é registrada em stock_movements (imutável).
-- =============================================================================
SET search_path = onoobi, public;

CREATE TYPE onoobi.product_category AS ENUM (
  'grao','semente','fertilizante','corretivo','defensivo','inoculante','biologico',
  'combustivel','lubrificante','peca','racao','industrializado','subproduto','maquina','outro'
);
CREATE TYPE onoobi.trailer_type AS ENUM (
  'graneleira','basculante','tanque','bau','sider','prancha','silo_pressurizado'
);
CREATE TYPE onoobi.facility_type AS ENUM (
  'silo','armazem','deposito_insumos','tanque_diesel','patio','fabrica',
  'terminal_ferroviario','porto','centro_distribuicao','loja'
);

-- ---------------------------------------------------------------------------
-- Produtos (o administrador cria novos produtos sem alterar código)
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.products (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code                 text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_]+$'),
  name                 text NOT NULL,
  category             onoobi.product_category NOT NULL,
  unit                 text NOT NULL CHECK (unit IN ('kg','L','un')),
  density_kg_per_unit  numeric(12,4) NOT NULL DEFAULT 1 CHECK (density_kg_per_unit > 0),
  trailer_type         onoobi.trailer_type NOT NULL,
  ref_price            numeric(14,4) NOT NULL CHECK (ref_price >= 0),   -- ONC por unidade (definido pelo admin)
  current_price        numeric(14,4) NOT NULL CHECK (current_price >= 0), -- preço virtual vigente
  price_floor_pct      numeric(6,2) NOT NULL DEFAULT 50,   -- piso em % do preço de referência
  price_ceiling_pct    numeric(6,2) NOT NULL DEFAULT 200,  -- teto em % do preço de referência
  moisture_std_pct     numeric(5,2),
  impurity_std_pct     numeric(5,2),
  perishable           boolean NOT NULL DEFAULT false,
  attributes           jsonb NOT NULL DEFAULT '{}'::jsonb,
  active               boolean NOT NULL DEFAULT true,
  is_demo              boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE onoobi.product_price_history (
  id          bigserial PRIMARY KEY,
  product_id  uuid NOT NULL REFERENCES onoobi.products(id) ON DELETE CASCADE,
  sim_at      timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  price       numeric(14,4) NOT NULL,
  source      text NOT NULL CHECK (source IN ('inicial','dinamico','admin')),
  supply      numeric,
  demand      numeric,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_price_history_idx ON onoobi.product_price_history (product_id, sim_at DESC);

-- ---------------------------------------------------------------------------
-- Unidades físicas: silos, armazéns, depósitos, tanques, pátios, fábricas, portos
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.facilities (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES onoobi.organizations(id),
  type                onoobi.facility_type NOT NULL,
  name                text NOT NULL,
  city_id             uuid NOT NULL REFERENCES onoobi.cities(id),
  capacity            numeric(18,3) NOT NULL CHECK (capacity > 0),
  capacity_unit       text NOT NULL DEFAULT 'kg' CHECK (capacity_unit IN ('kg','L')),
  allowed_categories  onoobi.product_category[],       -- NULL = qualquer categoria
  single_product      boolean NOT NULL DEFAULT false,   -- silos: um produto por vez
  current_product_id  uuid REFERENCES onoobi.products(id),
  has_dryer           boolean NOT NULL DEFAULT false,
  has_aeration        boolean NOT NULL DEFAULT false,
  has_cleaner         boolean NOT NULL DEFAULT false,
  aeration_on         boolean NOT NULL DEFAULT false,
  temperature_c       numeric(5,2) NOT NULL DEFAULT 24,
  daily_in_capacity   numeric(18,3),                    -- kg/dia (NULL = ilimitado)
  daily_out_capacity  numeric(18,3),
  infinite_source     boolean NOT NULL DEFAULT false,   -- fornecedor automatizado (estoque ilimitado)
  infinite_sink       boolean NOT NULL DEFAULT false,   -- comprador automatizado (capacidade ilimitada)
  status              text NOT NULL DEFAULT 'operando' CHECK (status IN ('operando','manutencao','interditado')),
  map_x               numeric, map_y numeric,           -- posição no mapa interno da propriedade
  is_demo             boolean NOT NULL DEFAULT false,
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX facilities_org_idx ON onoobi.facilities (org_id);

CREATE TABLE onoobi.facility_daily_usage (
  facility_id  uuid NOT NULL REFERENCES onoobi.facilities(id) ON DELETE CASCADE,
  sim_date     date NOT NULL,
  received_kg  numeric(18,3) NOT NULL DEFAULT 0,
  shipped_kg   numeric(18,3) NOT NULL DEFAULT 0,
  PRIMARY KEY (facility_id, sim_date)
);

CREATE TABLE onoobi.stock_lots (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id    uuid NOT NULL REFERENCES onoobi.facilities(id),
  product_id     uuid NOT NULL REFERENCES onoobi.products(id),
  lot_code       text NOT NULL,
  quantity       numeric(18,3) NOT NULL CHECK (quantity >= 0),
  reserved       numeric(18,3) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  moisture_pct   numeric(5,2),
  impurity_pct   numeric(5,2),
  quality        text NOT NULL DEFAULT 'A' CHECK (quality IN ('A','B','C','fora_padrao')),
  temperature_c  numeric(5,2),
  origin_org_id  uuid REFERENCES onoobi.organizations(id),
  origin_text    text,
  status         text NOT NULL DEFAULT 'normal' CHECK (status IN ('normal','em_secagem','bloqueado')),
  entered_sim    timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (reserved <= quantity)
);
CREATE INDEX stock_lots_fac_prod_idx ON onoobi.stock_lots (facility_id, product_id) WHERE quantity > 0;

CREATE TABLE onoobi.stock_movements (
  id             bigserial PRIMARY KEY,
  at             timestamptz NOT NULL DEFAULT now(),
  sim_at         timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  facility_id    uuid NOT NULL REFERENCES onoobi.facilities(id),
  lot_id         uuid REFERENCES onoobi.stock_lots(id),
  product_id     uuid NOT NULL REFERENCES onoobi.products(id),
  delta          numeric(18,3) NOT NULL,
  kind           text NOT NULL,   -- entrada_frete, saida_frete, colheita, consumo_operacao, producao_industrial, ...
  ref_type       text,
  ref_id         uuid,
  note           text
);
CREATE INDEX stock_movements_fac_idx ON onoobi.stock_movements (facility_id, id DESC);
CREATE TRIGGER stock_movements_immutable BEFORE UPDATE OR DELETE ON onoobi.stock_movements
  FOR EACH ROW EXECUTE FUNCTION onoobi.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Funções de estoque
-- ---------------------------------------------------------------------------

-- Ocupação atual na unidade de capacidade da instalação (kg ou L).
CREATE FUNCTION onoobi.facility_usage(p_facility uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(CASE WHEN f.capacity_unit = 'kg' THEN l.quantity * p.density_kg_per_unit ELSE l.quantity END), 0)
    FROM onoobi.stock_lots l
    JOIN onoobi.products p ON p.id = l.product_id
    JOIN onoobi.facilities f ON f.id = l.facility_id
   WHERE l.facility_id = p_facility
$$;

-- Quantidade em unidades do produto convertida para a unidade de capacidade.
CREATE FUNCTION onoobi.qty_in_capacity_unit(p_facility uuid, p_product uuid, p_qty numeric) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN f.capacity_unit = 'kg' THEN p_qty * p.density_kg_per_unit ELSE p_qty END
    FROM onoobi.facilities f, onoobi.products p WHERE f.id = p_facility AND p.id = p_product
$$;

CREATE FUNCTION onoobi.stock_available(p_facility uuid, p_product uuid) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(quantity - reserved), 0) FROM onoobi.stock_lots
   WHERE facility_id = p_facility AND product_id = p_product AND status <> 'bloqueado'
$$;

CREATE FUNCTION onoobi.stock_receive(
  p_facility uuid, p_product uuid, p_qty numeric, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id uuid DEFAULT NULL,
  p_moisture numeric DEFAULT NULL, p_impurity numeric DEFAULT NULL, p_quality text DEFAULT 'A',
  p_origin_org uuid DEFAULT NULL, p_origin_text text DEFAULT NULL, p_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  f onoobi.facilities%ROWTYPE;
  p onoobi.products%ROWTYPE;
  v_used numeric; v_add numeric; v_lot uuid;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'QUANTIDADE_INVALIDA: quantidade deve ser positiva' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO f FROM onoobi.facilities WHERE id = p_facility FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNIDADE_INEXISTENTE: unidade % não encontrada', p_facility USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO p FROM onoobi.products WHERE id = p_product;
  IF NOT FOUND THEN RAISE EXCEPTION 'PRODUTO_INEXISTENTE: produto % não encontrado', p_product USING ERRCODE = 'P0001'; END IF;
  IF f.status <> 'operando' THEN
    RAISE EXCEPTION 'UNIDADE_INDISPONIVEL: "%" está em %', f.name, f.status USING ERRCODE = 'P0001';
  END IF;
  IF f.allowed_categories IS NOT NULL AND NOT (p.category = ANY (f.allowed_categories)) THEN
    RAISE EXCEPTION 'PRODUTO_INCOMPATIVEL: "%" não aceita produtos da categoria %', f.name, p.category USING ERRCODE = 'P0001';
  END IF;
  IF f.capacity_unit = 'L' AND p.unit <> 'L' THEN
    RAISE EXCEPTION 'PRODUTO_INCOMPATIVEL: "%" armazena apenas líquidos', f.name USING ERRCODE = 'P0001';
  END IF;

  v_used := onoobi.facility_usage(f.id);
  IF f.single_product THEN
    IF f.current_product_id IS NOT NULL AND f.current_product_id <> p_product AND v_used > 0 THEN
      RAISE EXCEPTION 'SILO_COM_OUTRO_PRODUTO: "%" já armazena outro produto; esvazie antes de trocar', f.name USING ERRCODE = 'P0001';
    END IF;
    UPDATE onoobi.facilities SET current_product_id = p_product WHERE id = f.id;
  END IF;

  IF NOT f.infinite_sink THEN
    v_add := onoobi.qty_in_capacity_unit(f.id, p_product, p_qty);
    IF v_used + v_add > f.capacity THEN
      RAISE EXCEPTION 'CAPACIDADE_EXCEDIDA: "%" tem % % livres e a descarga exige % %',
        f.name, round(f.capacity - v_used, 1), f.capacity_unit, round(v_add, 1), f.capacity_unit
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  INSERT INTO onoobi.stock_lots (facility_id, product_id, lot_code, quantity, moisture_pct, impurity_pct, quality,
                                 temperature_c, origin_org_id, origin_text)
  VALUES (f.id, p_product, onoobi.next_code('LT'), p_qty, COALESCE(p_moisture, p.moisture_std_pct),
          COALESCE(p_impurity, p.impurity_std_pct), COALESCE(p_quality, 'A'), f.temperature_c, p_origin_org, p_origin_text)
  RETURNING id INTO v_lot;

  INSERT INTO onoobi.stock_movements (facility_id, lot_id, product_id, delta, kind, ref_type, ref_id, note)
  VALUES (f.id, v_lot, p_product, p_qty, p_kind, p_ref_type, p_ref_id, p_note);
  RETURN v_lot;
END $$;

-- Consome estoque em ordem FIFO. p_use_reserved = true consome primeiro a parcela reservada
-- (usado quando um frete carrega o que estava reservado para ele).
CREATE FUNCTION onoobi.stock_consume(
  p_facility uuid, p_product uuid, p_qty numeric, p_kind text,
  p_ref_type text DEFAULT NULL, p_ref_id uuid DEFAULT NULL, p_note text DEFAULT NULL,
  p_use_reserved boolean DEFAULT false
) RETURNS numeric
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  f onoobi.facilities%ROWTYPE;
  v_avail numeric; v_left numeric := p_qty; v_take numeric; v_take_res numeric; l record;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RAISE EXCEPTION 'QUANTIDADE_INVALIDA: quantidade deve ser positiva' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO f FROM onoobi.facilities WHERE id = p_facility FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'UNIDADE_INEXISTENTE: unidade % não encontrada', p_facility USING ERRCODE = 'P0001'; END IF;

  IF f.infinite_source THEN
    INSERT INTO onoobi.stock_movements (facility_id, product_id, delta, kind, ref_type, ref_id, note)
    VALUES (f.id, p_product, -p_qty, p_kind, p_ref_type, p_ref_id, COALESCE(p_note, 'fornecedor automatizado'));
    RETURN p_qty;
  END IF;

  SELECT COALESCE(SUM(CASE WHEN p_use_reserved THEN quantity ELSE quantity - reserved END), 0) INTO v_avail
    FROM onoobi.stock_lots WHERE facility_id = f.id AND product_id = p_product AND status <> 'bloqueado';
  IF v_avail < p_qty THEN
    RAISE EXCEPTION 'ESTOQUE_INSUFICIENTE: "%" tem % disponível e a operação exige %',
      f.name, round(v_avail, 3), round(p_qty, 3) USING ERRCODE = 'P0001';
  END IF;

  FOR l IN SELECT * FROM onoobi.stock_lots
            WHERE facility_id = f.id AND product_id = p_product AND status <> 'bloqueado' AND quantity > 0
            ORDER BY entered_sim, created_at FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    IF p_use_reserved THEN
      v_take := LEAST(l.quantity, v_left);
      v_take_res := LEAST(l.reserved, v_take);
    ELSE
      v_take := LEAST(l.quantity - l.reserved, v_left);
      v_take_res := 0;
    END IF;
    CONTINUE WHEN v_take <= 0;
    UPDATE onoobi.stock_lots SET quantity = quantity - v_take, reserved = reserved - v_take_res WHERE id = l.id;
    INSERT INTO onoobi.stock_movements (facility_id, lot_id, product_id, delta, kind, ref_type, ref_id, note)
    VALUES (f.id, l.id, p_product, -v_take, p_kind, p_ref_type, p_ref_id, p_note);
    v_left := v_left - v_take;
  END LOOP;

  IF f.single_product AND onoobi.facility_usage(f.id) = 0 THEN
    UPDATE onoobi.facilities SET current_product_id = NULL WHERE id = f.id;
  END IF;
  RETURN p_qty;
END $$;

CREATE FUNCTION onoobi.stock_reserve(p_facility uuid, p_product uuid, p_qty numeric) RETURNS void
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE f onoobi.facilities%ROWTYPE; v_left numeric := p_qty; v_take numeric; l record;
BEGIN
  SELECT * INTO f FROM onoobi.facilities WHERE id = p_facility FOR UPDATE;
  IF f.infinite_source THEN RETURN; END IF;
  IF onoobi.stock_available(p_facility, p_product) < p_qty THEN
    RAISE EXCEPTION 'ESTOQUE_INSUFICIENTE: "%" tem % disponível para reserva e foram solicitados %',
      f.name, round(onoobi.stock_available(p_facility, p_product), 3), round(p_qty, 3) USING ERRCODE = 'P0001';
  END IF;
  FOR l IN SELECT * FROM onoobi.stock_lots
            WHERE facility_id = p_facility AND product_id = p_product AND status <> 'bloqueado' AND quantity > reserved
            ORDER BY entered_sim, created_at FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := LEAST(l.quantity - l.reserved, v_left);
    UPDATE onoobi.stock_lots SET reserved = reserved + v_take WHERE id = l.id;
    v_left := v_left - v_take;
  END LOOP;
END $$;

CREATE FUNCTION onoobi.stock_release(p_facility uuid, p_product uuid, p_qty numeric) RETURNS void
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE f onoobi.facilities%ROWTYPE; v_left numeric := p_qty; v_take numeric; l record;
BEGIN
  SELECT * INTO f FROM onoobi.facilities WHERE id = p_facility FOR UPDATE;
  IF f.infinite_source OR p_qty <= 0 THEN RETURN; END IF;
  FOR l IN SELECT * FROM onoobi.stock_lots
            WHERE facility_id = p_facility AND product_id = p_product AND reserved > 0
            ORDER BY entered_sim DESC, created_at DESC FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := LEAST(l.reserved, v_left);
    UPDATE onoobi.stock_lots SET reserved = reserved - v_take WHERE id = l.id;
    v_left := v_left - v_take;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Beneficiamento de grãos: secagem, limpeza e classificação de um lote.
-- Quebra de secagem (fórmula usual): Q × (Ui − Uf) / (100 − Uf), mais a quebra
-- técnica configurável. Custo de energia cobrado da carteira do dono da unidade.
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.lot_process(p_lot uuid, p_action text, p_actor uuid, p_idem text)
RETURNS jsonb
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  l onoobi.stock_lots%ROWTYPE; f onoobi.facilities%ROWTYPE; p onoobi.products%ROWTYPE;
  v_loss numeric := 0; v_new_moist numeric; v_new_imp numeric; v_cost bigint := 0; v_quality text;
  v_tech numeric; v_cost_rate numeric;
BEGIN
  SELECT * INTO l FROM onoobi.stock_lots WHERE id = p_lot FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'LOTE_INEXISTENTE: lote não encontrado' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO f FROM onoobi.facilities WHERE id = l.facility_id FOR UPDATE;
  SELECT * INTO p FROM onoobi.products WHERE id = l.product_id;
  IF l.quantity - l.reserved <= 0 THEN
    RAISE EXCEPTION 'LOTE_RESERVADO: o lote está totalmente reservado' USING ERRCODE = 'P0001';
  END IF;
  v_new_moist := l.moisture_pct; v_new_imp := l.impurity_pct;

  IF p_action = 'secagem' THEN
    IF NOT f.has_dryer THEN RAISE EXCEPTION 'SEM_SECADOR: "%" não possui secador', f.name USING ERRCODE = 'P0001'; END IF;
    IF p.moisture_std_pct IS NULL OR l.moisture_pct IS NULL OR l.moisture_pct <= p.moisture_std_pct THEN
      RAISE EXCEPTION 'SECAGEM_DESNECESSARIA: o lote já está na umidade padrão' USING ERRCODE = 'P0001';
    END IF;
    v_tech := onoobi.setting_num('silos', 'quebra_tecnica_secagem_pct', 0.3);
    v_loss := l.quantity * (l.moisture_pct - p.moisture_std_pct) / (100 - p.moisture_std_pct)
              + l.quantity * v_tech / 100;
    v_new_moist := p.moisture_std_pct;
    v_cost_rate := onoobi.setting_num('silos', 'custo_secagem_onc_por_t_ponto', 1.2);
    v_cost := round(l.quantity * p.density_kg_per_unit / 1000 * (l.moisture_pct - p.moisture_std_pct) * v_cost_rate * 100)::bigint;
  ELSIF p_action = 'limpeza' THEN
    IF NOT f.has_cleaner THEN RAISE EXCEPTION 'SEM_MAQUINA_LIMPEZA: "%" não possui máquina de pré-limpeza', f.name USING ERRCODE = 'P0001'; END IF;
    IF p.impurity_std_pct IS NULL OR l.impurity_pct IS NULL OR l.impurity_pct <= p.impurity_std_pct THEN
      RAISE EXCEPTION 'LIMPEZA_DESNECESSARIA: impureza já está no padrão' USING ERRCODE = 'P0001';
    END IF;
    v_loss := l.quantity * (l.impurity_pct - p.impurity_std_pct) / 100;
    v_new_imp := p.impurity_std_pct;
    v_cost := round(l.quantity * p.density_kg_per_unit / 1000 * onoobi.setting_num('silos', 'custo_limpeza_onc_por_t', 0.8) * 100)::bigint;
  ELSIF p_action <> 'classificacao' THEN
    RAISE EXCEPTION 'ACAO_INVALIDA: use secagem, limpeza ou classificacao' USING ERRCODE = 'P0001';
  END IF;

  -- Classificação simplificada (configurável no futuro por produto).
  v_quality := CASE
    WHEN v_new_moist IS NULL THEN l.quality
    WHEN v_new_moist <= COALESCE(p.moisture_std_pct, 99) AND COALESCE(v_new_imp, 0) <= COALESCE(p.impurity_std_pct, 99) THEN 'A'
    WHEN v_new_moist <= COALESCE(p.moisture_std_pct, 99) + 2 AND COALESCE(v_new_imp, 0) <= COALESCE(p.impurity_std_pct, 99) + 1 THEN 'B'
    WHEN v_new_moist <= COALESCE(p.moisture_std_pct, 99) + 5 THEN 'C'
    ELSE 'fora_padrao' END;

  v_loss := round(LEAST(v_loss, l.quantity - l.reserved), 3);
  UPDATE onoobi.stock_lots SET quantity = quantity - v_loss, moisture_pct = v_new_moist, impurity_pct = v_new_imp,
         quality = v_quality WHERE id = l.id;
  IF v_loss > 0 THEN
    INSERT INTO onoobi.stock_movements (facility_id, lot_id, product_id, delta, kind, ref_type, ref_id, note)
    VALUES (f.id, l.id, l.product_id, -v_loss, p_action || '_quebra', 'lot', l.id,
            format('%s: umidade %s%% → %s%%', p_action, l.moisture_pct, v_new_moist));
  END IF;
  IF v_cost > 0 THEN
    PERFORM onoobi.onc_transfer(onoobi.org_wallet(f.org_id), onoobi.system_account('receita_sistema'), v_cost,
      'servico_' || p_action, format('%s do lote %s', initcap(p_action), l.lot_code), p_idem, 'lot', l.id, p_actor);
  END IF;
  RETURN jsonb_build_object('lot_id', l.id, 'perda', v_loss, 'umidade', v_new_moist, 'impureza', v_new_imp,
                            'qualidade', v_quality, 'custo_cents', v_cost);
END $$;
