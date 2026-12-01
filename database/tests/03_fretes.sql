-- Testes do fluxo logístico completo: compra de 1.200 t de fertilizante dividida
-- entre motoristas, custódias, entregas, comissões, cancelamentos e capacidade.
\set ON_ERROR_STOP 1
BEGIN;
SET search_path = onoobi, public;

DO $$
DECLARE
  v_city uuid; forn uuid; faz uuid; transp uuid; f_forn uuid; f_dep uuid; ureia uuid;
  u1 uuid; u2 uuid; u3 uuid; v1 uuid; v2 uuid; v3 uuid; trade uuid; ord uuid; l1 uuid; l2 uuid; l3 uuid;
  ok boolean; r jsonb; o freight_orders%ROWTYPE; esc_before bigint; v_price bigint := 9000; -- 90,00 ONC/t
BEGIN
  SELECT id INTO v_city FROM cities WHERE name = 'Sorriso';
  SELECT id INTO ureia FROM products WHERE code = 'ureia';

  INSERT INTO organizations (type, name, city_id, is_npc) VALUES ('fornecedor','Fornecedor Teste',v_city,true) RETURNING id INTO forn;
  INSERT INTO organizations (type, name, city_id) VALUES ('fazenda','Fazenda Teste',v_city) RETURNING id INTO faz;
  INSERT INTO organizations (type, name, city_id) VALUES ('transportadora','Transp Teste',v_city) RETURNING id INTO transp;
  INSERT INTO facilities (org_id, type, name, city_id, capacity, infinite_source)
  VALUES (forn, 'armazem', 'Pátio do fornecedor', v_city, 1, true) RETURNING id INTO f_forn;
  INSERT INTO facilities (org_id, type, name, city_id, capacity, allowed_categories, daily_in_capacity)
  VALUES (faz, 'deposito_insumos', 'Depósito da fazenda', v_city, 1500000, '{fertilizante}', NULL) RETURNING id INTO f_dep;

  PERFORM onc_transfer(system_account('emissao'), org_wallet(faz), 500000000, 'emissao', 'teste', 'test:emissao:faz');

  INSERT INTO users (email, name, password_hash) VALUES ('m1@t','Motorista 1','x') RETURNING id INTO u1;
  INSERT INTO users (email, name, password_hash) VALUES ('m2@t','Motorista 2','x') RETURNING id INTO u2;
  INSERT INTO users (email, name, password_hash) VALUES ('m3@t','Motorista 3','x') RETURNING id INTO u3;
  INSERT INTO memberships (user_id, org_id, role, commission_pct) VALUES (u2, transp, 'motorista', 25);
  INSERT INTO vehicles (owner_user_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg)
  VALUES (u1, 'TST1A11', 'Genérico', 'LS', 'carreta_ls_6e', 'graneleira', 16500, 48500) RETURNING id INTO v1;   -- 32 t
  INSERT INTO vehicles (owner_org_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg)
  VALUES (transp, 'TST2B22', 'Genérico', 'Rodotrem', 'rodotrem_9e', 'graneleira', 25000, 74000) RETURNING id INTO v2; -- 49 t
  INSERT INTO vehicles (owner_user_id, plate, brand, model, config_code, trailer_type, tare_kg, max_gross_kg)
  VALUES (u3, 'TST3C33', 'Genérico', 'Tanque', 'carreta_5e', 'tanque', 15000, 41500) RETURNING id INTO v3;

  -- Pedido de compra: 1.200 t de ureia a 2,80 ONC/kg + frete de 90 ONC/t
  trade := trade_create('compra_insumo', faz, forn, ureia, 1200000, 2.80, f_forn, f_dep, faz, v_price, 15,
                        '{}'::jsonb, sim_now() + interval '10 days', 'alta', NULL, 'test:trade:1');
  SELECT * INTO o FROM freight_orders WHERE trade_id = trade;
  ord := o.id;
  ASSERT o.escrow_total_cents = 1200 * v_price, 'custódia do frete = 1200 t × 90';
  ASSERT (SELECT escrow_remaining_cents FROM trade_orders WHERE id = trade) = 336000000, 'custódia comercial = 3,36 M ONC';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = org_wallet(faz)) = 500000000 - 336000000 - 10800000, 'fazenda pagou as custódias';
  ASSERT stock_available(f_dep, ureia) = 0, 'nada entra no estoque antes da entrega';

  -- Requisição repetida não duplica
  ASSERT trade_create('compra_insumo', faz, forn, ureia, 1200000, 2.80, f_forn, f_dep, faz, v_price, 15,
                      '{}'::jsonb, sim_now() + interval '10 days', 'alta', NULL, 'test:trade:1') = trade, 'pedido idempotente';

  -- Capacidade do destino considera entregas já agendadas
  ok := false;
  BEGIN PERFORM freight_create_order(faz, f_forn, f_dep, ureia, 400000, v_price, 15, '{}'::jsonb, sim_now() + interval '5 days', 'normal', NULL);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'CAPACIDADE_DESTINO_INSUFICIENTE%'; END;
  ASSERT ok, 'não agenda frete acima da capacidade livre do destino';

  -- Motorista 1 (autônomo, LS 32 t): reserva automática limitada ao conjunto
  l1 := freight_reserve(ord, u1, v1, NULL, u1);
  ASSERT (SELECT quantity FROM freight_loads WHERE id = l1) = 32000, 'carga limitada a 32 t';

  ok := false;
  BEGIN PERFORM freight_reserve(ord, u1, v1, 1000, u1);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'MOTORISTA_COM_FRETE_ATIVO%'; END;
  ASSERT ok, 'um frete ativo por motorista';

  -- Motorista 2 (transportadora, rodotrem 49 t): excesso de peso é bloqueado
  ok := false;
  BEGIN PERFORM freight_reserve(ord, u2, v2, 60000, u2);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'EXCESSO_DE_PESO%'; END;
  ASSERT ok, 'reserva acima da capacidade do conjunto é bloqueada';
  l2 := freight_reserve(ord, u2, v2, 49000, u2);

  -- Motorista 3 com carreta tanque: incompatível
  ok := false;
  BEGIN PERFORM freight_reserve(ord, u3, v3, 10000, u3);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'CARRETA_INCOMPATIVEL%'; END;
  ASSERT ok, 'tipo de carreta é validado';

  SELECT * INTO o FROM freight_orders WHERE id = ord;
  ASSERT o.total_qty - o.reserved_qty - o.delivered_qty = 1119000, 'restante atualizado automaticamente (1.119 t)';

  -- Estados operacionais
  PERFORM freight_transition(l1, 'aguardando_carregamento', 'motorista', u1);
  ok := false;
  BEGIN PERFORM freight_transition(l1, 'aguardando_descarregamento', 'motorista', u1);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'TRANSICAO_INVALIDA%'; END;
  ASSERT ok, 'transição fora de ordem é rejeitada';
  PERFORM freight_transition(l1, 'em_carregamento', 'motorista', u1);
  PERFORM freight_transition(l1, 'em_transito', 'telemetria', u1, '{"cargo_mass_kg": 32000}');
  ASSERT (SELECT scale_ticket->>'origem' FROM freight_loads WHERE id = l1) = 'telemetria', 'pesagem marcada como telemetria';
  ASSERT (SELECT status FROM vehicles WHERE id = v1) = 'em_viagem', 'veículo em viagem';

  -- Entrega do motorista 1 (5% de avaria)
  r := freight_deliver(l1, 5, '{"origem":"teste"}'::jsonb, 'verificada', 'telemetria', u1, 15, 8);
  ASSERT (r->>'ok')::boolean, 'entrega 1 ok';
  ASSERT (r->>'bruto_cents')::bigint = 32 * v_price, 'frete bruto 32 t';
  ASSERT (r->>'penalidade_cents')::bigint = round(32 * v_price * 0.05), 'penalidade de avaria 5%';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = user_wallet(u1)) = 32 * v_price - round(32 * v_price * 0.05), 'motorista autônomo recebeu o líquido';
  ASSERT stock_available(f_dep, ureia) = 32000, 'estoque entrou na fazenda somente após a entrega';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = org_wallet(forn)) = round(32000 * 2.80 * 100), 'fornecedor recebeu pela carga entregue';

  ok := false;
  BEGIN PERFORM freight_deliver(l1, 0, '{}'::jsonb, 'verificada', 'telemetria', u1);
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'TRANSICAO_INVALIDA%'; END;
  ASSERT ok, 'entrega duplicada é rejeitada';

  -- Motorista 2: cancela após carregar → carga volta para a ordem
  PERFORM freight_transition(l2, 'em_transito', 'telemetria', u2);
  PERFORM freight_cancel_load(l2, 'teste', 'motorista', u2);
  SELECT * INTO o FROM freight_orders WHERE id = ord;
  ASSERT o.reserved_qty = 0, 'reserva devolvida';
  ASSERT o.total_qty - o.reserved_qty - o.delivered_qty - o.cancelled_qty = 1168000, 'restante = 1.168 t';
  ASSERT (SELECT penalty_cents FROM freight_loads WHERE id = l2) IS NOT NULL, 'multa de cancelamento registrada (pendente, sem saldo)';

  -- Motorista 2 reserva de novo e entrega → comissão de 25% da transportadora
  l2 := freight_reserve(ord, u2, v2, NULL, u2);
  PERFORM freight_transition(l2, 'em_transito', 'motorista', u2);
  r := freight_deliver(l2, 0, '{}'::jsonb, 'declarada', 'motorista', u2);
  ASSERT (r->>'comissao_cents')::bigint = round(49 * v_price * 0.25), 'comissão de 25% ao motorista';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = org_wallet(transp)) >= 49 * v_price - round(49 * v_price * 0.25) - 1, 'transportadora ficou com o restante';

  -- Destino cheio: carga fica aguardando descarregamento
  UPDATE facilities SET capacity = 81000 WHERE id = f_dep;
  l3 := freight_reserve(ord, u1, v1, NULL, u1);
  PERFORM freight_transition(l3, 'em_transito', 'telemetria', u1);
  r := freight_deliver(l3, 0, '{}'::jsonb, 'verificada', 'telemetria', u1);
  ASSERT NOT (r->>'ok')::boolean, 'entrega bloqueada por capacidade';
  ASSERT (SELECT status FROM freight_loads WHERE id = l3) = 'aguardando_descarregamento', 'aguardando descarregamento';
  ASSERT stock_available(f_dep, ureia) = 81000, 'estoque não ultrapassou a capacidade';
  UPDATE facilities SET capacity = 1500000 WHERE id = f_dep;
  PERFORM freight_transition(l3, 'em_descarregamento', 'sistema', NULL);
  r := freight_deliver(l3, 0, '{}'::jsonb, 'verificada', 'telemetria', u1);
  ASSERT (r->>'ok')::boolean, 'entrega liberada após abrir espaço';

  -- Cancelamento da ordem: estornos de frete e mercadoria
  esc_before := (SELECT balance_cents FROM accounts WHERE id = org_wallet(faz));
  PERFORM freight_cancel_order(ord, 'teste', NULL);
  SELECT * INTO o FROM freight_orders WHERE id = ord;
  ASSERT o.status = 'cancelado' AND o.escrow_remaining_cents = 0, 'ordem cancelada sem custódia pendente';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = org_wallet(faz)) > esc_before, 'fazenda recebeu estornos';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = system_account('custodia_fretes')) = 0, 'custódia de fretes zerada';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = system_account('custodia_comercial')) = 0, 'custódia comercial zerada';
  ASSERT (SELECT status FROM trade_orders WHERE id = trade) = 'entregue', 'pedido parcialmente entregue fica como entregue';

  SET CONSTRAINTS ALL IMMEDIATE;  -- valida agora todos os lançamentos da transação
  ASSERT (SELECT SUM(balance_cents) FROM accounts) = 0, 'soma global dos saldos = 0';
  RAISE NOTICE 'OK 03_fretes: todos os testes passaram';
END $$;
ROLLBACK;
