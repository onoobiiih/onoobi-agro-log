-- Testes de estoque, silos e beneficiamento.
\set ON_ERROR_STOP 1
BEGIN;
SET search_path = onoobi, public;

DO $$
DECLARE
  v_city uuid; org uuid; silo uuid; dep uuid; soja uuid; milho uuid; ureia uuid; lot uuid; ok boolean; r jsonb;
BEGIN
  SELECT id INTO v_city FROM cities LIMIT 1;
  SELECT id INTO soja FROM products WHERE code = 'soja';
  SELECT id INTO milho FROM products WHERE code = 'milho';
  SELECT id INTO ureia FROM products WHERE code = 'ureia';
  INSERT INTO organizations (type, name, city_id) VALUES ('cooperativa','Coop Teste',v_city) RETURNING id INTO org;
  PERFORM onc_transfer(system_account('emissao'), org_wallet(org), 10000000, 'emissao', 'teste', 'test:emissao:coop');
  INSERT INTO facilities (org_id, type, name, city_id, capacity, single_product, allowed_categories, has_dryer, has_cleaner)
  VALUES (org, 'silo', 'Silo 1', v_city, 100000, true, '{grao}', true, true) RETURNING id INTO silo;
  INSERT INTO facilities (org_id, type, name, city_id, capacity, allowed_categories)
  VALUES (org, 'deposito_insumos', 'Depósito', v_city, 50000, '{fertilizante,semente,defensivo,corretivo}') RETURNING id INTO dep;

  PERFORM stock_receive(silo, soja, 60000, 'teste');
  ASSERT facility_usage(silo) = 60000, 'ocupação 60 t';

  ok := false;
  BEGIN PERFORM stock_receive(silo, soja, 50000, 'teste');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'CAPACIDADE_EXCEDIDA%'; END;
  ASSERT ok, 'descarga acima da capacidade é bloqueada';

  ok := false;
  BEGIN PERFORM stock_receive(silo, milho, 1000, 'teste');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'SILO_COM_OUTRO_PRODUTO%'; END;
  ASSERT ok, 'silo não mistura produtos';

  ok := false;
  BEGIN PERFORM stock_receive(silo, ureia, 1000, 'teste');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'PRODUTO_INCOMPATIVEL%'; END;
  ASSERT ok, 'silo de grãos não aceita fertilizante';

  ok := false;
  BEGIN PERFORM stock_consume(silo, soja, 70000, 'teste');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'ESTOQUE_INSUFICIENTE%'; END;
  ASSERT ok, 'consumo acima do estoque é bloqueado';

  -- Reserva protege a quantidade comprometida
  PERFORM stock_reserve(silo, soja, 40000);
  ASSERT stock_available(silo, soja) = 20000, 'disponível = 20 t após reservar 40 t';
  ok := false;
  BEGIN PERFORM stock_consume(silo, soja, 30000, 'venda');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'ESTOQUE_INSUFICIENTE%'; END;
  ASSERT ok, 'reservado não pode ser vendido';
  PERFORM stock_consume(silo, soja, 30000, 'saida_frete', NULL, NULL, NULL, true);
  ASSERT facility_usage(silo) = 30000, 'consumo com reserva funciona';
  ASSERT (SELECT SUM(reserved) FROM stock_lots WHERE facility_id = silo) = 10000, 'reserva baixada junto';
  PERFORM stock_release(silo, soja, 10000);
  PERFORM stock_consume(silo, soja, 30000, 'teste');
  ASSERT facility_usage(silo) = 0, 'silo vazio';
  ASSERT (SELECT current_product_id FROM facilities WHERE id = silo) IS NULL, 'silo vazio libera troca de produto';
  PERFORM stock_receive(silo, milho, 1000, 'teste');

  -- Secagem: 50 t de milho a 18% → 14%: quebra = 50000 × 4/86 + 0,3% = 2325,58 + 150 = 2475,58 kg
  PERFORM stock_consume(silo, milho, 1000, 'teste');
  lot := stock_receive(silo, milho, 50000, 'teste', NULL, NULL, 18, 1, 'A');
  r := lot_process(lot, 'secagem', NULL, 'test:secagem:1');
  ASSERT abs((r->>'perda')::numeric - 2475.581) < 0.01, format('quebra de secagem correta (%s)', r->>'perda');
  ASSERT (SELECT moisture_pct FROM stock_lots WHERE id = lot) = 14, 'umidade padrão após secagem';
  ASSERT (r->>'custo_cents')::bigint = round(50 * 4 * 1.2 * 100), 'custo de energia cobrado';

  ok := false;
  BEGIN PERFORM lot_process(lot, 'secagem', NULL, 'test:secagem:2');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'SECAGEM_DESNECESSARIA%'; END;
  ASSERT ok, 'não seca lote já no padrão';

  -- Movimentações são imutáveis
  ok := false;
  BEGIN UPDATE stock_movements SET delta = 0 WHERE facility_id = silo;
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'REGISTRO_IMUTAVEL%'; END;
  ASSERT ok, 'histórico de movimentações é imutável';

  SET CONSTRAINTS ALL IMMEDIATE;  -- valida agora todos os lançamentos da transação
  ASSERT (SELECT SUM(balance_cents) FROM accounts) = 0, 'soma global dos saldos = 0';
  RAISE NOTICE 'OK 02_estoque_silos: todos os testes passaram';
END $$;
ROLLBACK;
