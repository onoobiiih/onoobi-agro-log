-- Testes da escrituração ONC. Executa tudo em transação e desfaz no final.
\set ON_ERROR_STOP 1
BEGIN;
SET search_path = onoobi, public;

DO $$
DECLARE
  v_city uuid; a uuid; b uuid; wa uuid; wb uuid; e1 uuid; e2 uuid; ok boolean;
BEGIN
  SELECT id INTO v_city FROM cities LIMIT 1;
  INSERT INTO organizations (type, name, city_id) VALUES ('fazenda','Teste A',v_city) RETURNING id INTO a;
  INSERT INTO organizations (type, name, city_id) VALUES ('fazenda','Teste B',v_city) RETURNING id INTO b;
  wa := org_wallet(a); wb := org_wallet(b);
  ASSERT wa IS NOT NULL AND wb IS NOT NULL, 'carteiras criadas automaticamente';

  -- Emissão e transferência
  PERFORM onc_transfer(system_account('emissao'), wa, 100000, 'emissao', 'teste', 'test:emissao:a');
  e1 := onc_transfer(wa, wb, 30000, 'transferencia', 'teste', 'test:a-b:1');
  ASSERT (SELECT balance_cents FROM accounts WHERE id = wa) = 70000, 'saldo A = 700,00';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = wb) = 30000, 'saldo B = 300,00';

  -- Idempotência: repetir a mesma chave não paga de novo
  e2 := onc_transfer(wa, wb, 30000, 'transferencia', 'teste', 'test:a-b:1');
  ASSERT e1 = e2, 'mesma chave devolve o mesmo lançamento';
  ASSERT (SELECT balance_cents FROM accounts WHERE id = wb) = 30000, 'sem pagamento duplicado';

  -- Mesma chave com outro valor é conflito
  ok := false;
  BEGIN PERFORM onc_transfer(wa, wb, 999, 'transferencia', 'teste', 'test:a-b:1');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'IDEMPOTENCIA_CONFLITO%'; END;
  ASSERT ok, 'chave reutilizada com outro valor é rejeitada';

  -- Saldo insuficiente
  ok := false;
  BEGIN PERFORM onc_transfer(wb, wa, 30001, 'transferencia', 'teste', 'test:b-a:1');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'SALDO_INSUFICIENTE%'; END;
  ASSERT ok, 'carteira não fica negativa';

  -- Valor inválido
  ok := false;
  BEGIN PERFORM onc_transfer(wa, wb, -5, 'transferencia', 'teste', 'test:neg');
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'VALOR_INVALIDO%'; END;
  ASSERT ok, 'valor negativo é rejeitado';

  -- Alteração direta de saldo é proibida
  ok := false;
  BEGIN UPDATE accounts SET balance_cents = 999999999 WHERE id = wa;
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'SALDO_DIRETO_PROIBIDO%'; END;
  ASSERT ok, 'saldo não pode ser editado diretamente';

  -- Partidas são imutáveis
  ok := false;
  BEGIN UPDATE postings SET amount_cents = 1 WHERE entry_id = e1;
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'REGISTRO_IMUTAVEL%'; END;
  ASSERT ok, 'partidas são imutáveis';

  -- Lançamento desbalanceado é rejeitado
  ok := false;
  BEGIN
    INSERT INTO journal_entries (id, kind, description, idempotency_key) VALUES (gen_random_uuid(), 'x', 'x', 'test:desbalanceado')
      RETURNING id INTO e2;
    INSERT INTO postings (entry_id, account_id, amount_cents) VALUES (e2, wa, -100);
    INSERT INTO postings (entry_id, account_id, amount_cents) VALUES (e2, wb, 50);
    SET CONSTRAINTS ALL IMMEDIATE;
  EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'LANCAMENTO_DESBALANCEADO%'; END;
  ASSERT ok, 'lançamento que não fecha em zero é rejeitado';
  SET CONSTRAINTS ALL DEFERRED;

  -- Empréstimo e juros
  PERFORM onc_transfer(system_account('emissao'), system_account('banco'), 10000000, 'emissao', 'caixa banco', 'test:banco');
  e2 := loan_create(wb, 50000, 2.0, 12, 'emprestimo', 'teste', NULL, 'test:loan:1');
  ASSERT (SELECT balance_cents FROM accounts WHERE id = wb) = 80000, 'empréstimo liberado';
  UPDATE sim_clock SET sim_now = sim_now + interval '31 days';
  PERFORM loans_accrue_interest();
  ASSERT (SELECT outstanding_cents FROM loans WHERE id = e2) = 51000, 'juros de 2% ao mês';
  PERFORM loan_pay(e2, 51000, NULL, 'test:loan:pay1');
  ASSERT (SELECT status FROM loans WHERE id = e2) = 'quitado', 'empréstimo quitado';
  ASSERT (SELECT interest_paid_cents FROM loans WHERE id = e2) = 1000, 'juros pagos contabilizados';

  -- Invariante global: a soma de todos os saldos é zero
  SET CONSTRAINTS ALL IMMEDIATE;  -- valida agora todos os lançamentos da transação
  ASSERT (SELECT SUM(balance_cents) FROM accounts) = 0, 'soma global dos saldos = 0';
  RAISE NOTICE 'OK 01_razao_onc: todos os testes passaram';
END $$;
ROLLBACK;
