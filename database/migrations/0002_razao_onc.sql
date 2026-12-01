-- =============================================================================
-- ONOOBI AGRO LOG — 0002 ONOOBI COINS (ONC) e ONOOBI BANK
--
-- Escrituração por partidas dobradas:
--   * todo lançamento (journal_entry) tem 2+ partidas (postings) que somam ZERO;
--   * partidas e lançamentos são imutáveis (correções = novo lançamento de estorno);
--   * cada operação tem uma chave de idempotência única: repetir a mesma
--     requisição nunca paga duas vezes;
--   * carteiras não podem ficar negativas. Só a conta "emissao" (fonte da moeda)
--     pode ser negativa: seu saldo negativo é exatamente o total de ONC em circulação.
--
-- Valores em centavos de ONC (bigint). A moeda é exclusivamente virtual: não há
-- conversão para dinheiro real nem qualquer funcionalidade de criptomoeda.
-- =============================================================================
SET search_path = onoobi, public;

CREATE TYPE onoobi.account_kind AS ENUM (
  'carteira',            -- carteira de usuário ou organização
  'emissao',             -- fonte da moeda (pode ficar negativa)
  'custodia_fretes',     -- valores de frete bloqueados até a entrega
  'custodia_comercial',  -- valores de compra/venda bloqueados até a entrega
  'receita_sistema',     -- taxas, energia de secagem, serviços virtuais
  'impostos',            -- impostos virtuais
  'banco'                -- caixa do ONOOBI BANK (empréstimos)
);

CREATE TABLE onoobi.accounts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            onoobi.account_kind NOT NULL,
  owner_user_id   uuid REFERENCES onoobi.users(id) ON DELETE RESTRICT,
  owner_org_id    uuid REFERENCES onoobi.organizations(id) ON DELETE RESTRICT,
  name            text NOT NULL,
  balance_cents   bigint NOT NULL DEFAULT 0,
  allow_negative  boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (allow_negative OR balance_cents >= 0),
  CHECK (NOT (owner_user_id IS NOT NULL AND owner_org_id IS NOT NULL))
);
CREATE UNIQUE INDEX accounts_user_wallet_uq ON onoobi.accounts (owner_user_id) WHERE kind = 'carteira' AND owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX accounts_org_wallet_uq  ON onoobi.accounts (owner_org_id)  WHERE kind = 'carteira' AND owner_org_id IS NOT NULL;
CREATE UNIQUE INDEX accounts_system_uq      ON onoobi.accounts (kind) WHERE owner_user_id IS NULL AND owner_org_id IS NULL;

CREATE TABLE onoobi.journal_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at               timestamptz NOT NULL DEFAULT now(),
  sim_at           timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  kind             text NOT NULL,
  description      text NOT NULL,
  idempotency_key  text NOT NULL UNIQUE,
  ref_type         text,
  ref_id           uuid,
  created_by       uuid REFERENCES onoobi.users(id)
);
CREATE INDEX journal_entries_ref_idx ON onoobi.journal_entries (ref_type, ref_id);

CREATE TABLE onoobi.postings (
  id                   bigserial PRIMARY KEY,
  entry_id             uuid NOT NULL REFERENCES onoobi.journal_entries(id),
  account_id           uuid NOT NULL REFERENCES onoobi.accounts(id),
  amount_cents         bigint NOT NULL CHECK (amount_cents <> 0),
  balance_after_cents  bigint NOT NULL DEFAULT 0
);
CREATE INDEX postings_account_idx ON onoobi.postings (account_id, id DESC);
CREATE INDEX postings_entry_idx ON onoobi.postings (entry_id);

-- Aplica a partida no saldo, com bloqueio da linha da conta.
CREATE FUNCTION onoobi.postings_apply() RETURNS trigger
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  v_acc onoobi.accounts%ROWTYPE;
BEGIN
  SELECT * INTO v_acc FROM onoobi.accounts WHERE id = NEW.account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONTA_INEXISTENTE: conta % não encontrada', NEW.account_id USING ERRCODE = 'P0001';
  END IF;
  IF v_acc.balance_cents + NEW.amount_cents < 0 AND NOT v_acc.allow_negative THEN
    RAISE EXCEPTION 'SALDO_INSUFICIENTE: saldo insuficiente em "%" (disponível % ONC, necessário % ONC)',
      v_acc.name, round(v_acc.balance_cents / 100.0, 2), round(-NEW.amount_cents / 100.0, 2)
      USING ERRCODE = 'P0001';
  END IF;
  UPDATE onoobi.accounts SET balance_cents = balance_cents + NEW.amount_cents WHERE id = NEW.account_id;
  NEW.balance_after_cents := v_acc.balance_cents + NEW.amount_cents;
  RETURN NEW;
END $$;
CREATE TRIGGER postings_apply BEFORE INSERT ON onoobi.postings
  FOR EACH ROW EXECUTE FUNCTION onoobi.postings_apply();

-- Cada lançamento precisa fechar em zero (verificado no COMMIT).
CREATE FUNCTION onoobi.postings_check_balanced() RETURNS trigger
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE v_sum bigint; v_n int;
BEGIN
  SELECT COALESCE(SUM(amount_cents), 0), COUNT(*) INTO v_sum, v_n FROM onoobi.postings WHERE entry_id = NEW.entry_id;
  IF v_sum <> 0 OR v_n < 2 THEN
    RAISE EXCEPTION 'LANCAMENTO_DESBALANCEADO: lançamento % soma % com % partidas', NEW.entry_id, v_sum, v_n
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER postings_balanced AFTER INSERT ON onoobi.postings
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION onoobi.postings_check_balanced();

CREATE TRIGGER postings_immutable BEFORE UPDATE OR DELETE ON onoobi.postings
  FOR EACH ROW EXECUTE FUNCTION onoobi.forbid_mutation();
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON onoobi.journal_entries
  FOR EACH ROW EXECUTE FUNCTION onoobi.forbid_mutation();

-- Saldo de contas só muda através de partidas.
CREATE FUNCTION onoobi.accounts_guard_balance() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.balance_cents <> 0 THEN
    RAISE EXCEPTION 'SALDO_DIRETO_PROIBIDO: contas nascem com saldo zero' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.balance_cents <> OLD.balance_cents AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'SALDO_DIRETO_PROIBIDO: saldos só mudam por lançamentos contábeis' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER accounts_guard_balance BEFORE INSERT OR UPDATE ON onoobi.accounts
  FOR EACH ROW EXECUTE FUNCTION onoobi.accounts_guard_balance();

-- ---------------------------------------------------------------------------
-- Contas do sistema e carteiras automáticas
-- ---------------------------------------------------------------------------
INSERT INTO onoobi.accounts (kind, name, allow_negative) VALUES
  ('emissao', 'ONOOBI BANK — Emissão de ONC', true),
  ('custodia_fretes', 'Custódia de fretes', false),
  ('custodia_comercial', 'Custódia comercial (compra e venda)', false),
  ('receita_sistema', 'Receitas do sistema (serviços virtuais)', false),
  ('impostos', 'Impostos virtuais', false),
  ('banco', 'ONOOBI BANK — Caixa de crédito', false);

CREATE FUNCTION onoobi.system_account(p_kind onoobi.account_kind) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT id FROM onoobi.accounts WHERE kind = p_kind AND owner_user_id IS NULL AND owner_org_id IS NULL
$$;

CREATE FUNCTION onoobi.org_wallet(p_org uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT id FROM onoobi.accounts WHERE kind = 'carteira' AND owner_org_id = p_org $$;

CREATE FUNCTION onoobi.user_wallet(p_user uuid) RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT id FROM onoobi.accounts WHERE kind = 'carteira' AND owner_user_id = p_user $$;

CREATE FUNCTION onoobi.create_org_wallet() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO onoobi.accounts (kind, owner_org_id, name) VALUES ('carteira', NEW.id, 'Carteira — ' || NEW.name);
  RETURN NEW;
END $$;
CREATE TRIGGER organizations_wallet AFTER INSERT ON onoobi.organizations
  FOR EACH ROW EXECUTE FUNCTION onoobi.create_org_wallet();

CREATE FUNCTION onoobi.create_user_wallet() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO onoobi.accounts (kind, owner_user_id, name) VALUES ('carteira', NEW.id, 'Carteira — ' || NEW.name);
  RETURN NEW;
END $$;
CREATE TRIGGER users_wallet AFTER INSERT ON onoobi.users
  FOR EACH ROW EXECUTE FUNCTION onoobi.create_user_wallet();

-- ---------------------------------------------------------------------------
-- Transferência idempotente entre duas contas
-- ---------------------------------------------------------------------------
CREATE FUNCTION onoobi.onc_transfer(
  p_from uuid, p_to uuid, p_amount_cents bigint, p_kind text, p_description text,
  p_idempotency_key text, p_ref_type text DEFAULT NULL, p_ref_id uuid DEFAULT NULL, p_actor uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE
  v_entry uuid;
  v_existing_amount bigint;
BEGIN
  IF p_amount_cents IS NULL OR p_amount_cents <= 0 THEN
    RAISE EXCEPTION 'VALOR_INVALIDO: o valor da transferência deve ser positivo' USING ERRCODE = 'P0001';
  END IF;
  IF p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION 'CONTA_INEXISTENTE: conta de origem ou destino ausente' USING ERRCODE = 'P0001';
  END IF;
  IF p_from = p_to THEN
    RAISE EXCEPTION 'TRANSFERENCIA_INVALIDA: origem e destino são a mesma conta' USING ERRCODE = 'P0001';
  END IF;
  IF p_idempotency_key IS NULL OR length(p_idempotency_key) < 6 THEN
    RAISE EXCEPTION 'IDEMPOTENCIA_OBRIGATORIA: informe uma chave de idempotência' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO onoobi.journal_entries (kind, description, idempotency_key, ref_type, ref_id, created_by)
  VALUES (p_kind, p_description, p_idempotency_key, p_ref_type, p_ref_id, p_actor)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_entry;

  IF v_entry IS NULL THEN
    -- Operação já registrada: devolve o lançamento original (não paga de novo).
    SELECT e.id, abs(p.amount_cents) INTO v_entry, v_existing_amount
      FROM onoobi.journal_entries e JOIN onoobi.postings p ON p.entry_id = e.id
     WHERE e.idempotency_key = p_idempotency_key AND p.account_id = p_to;
    IF v_existing_amount IS DISTINCT FROM p_amount_cents THEN
      RAISE EXCEPTION 'IDEMPOTENCIA_CONFLITO: a chave % já foi usada com outros dados', p_idempotency_key
        USING ERRCODE = 'P0001';
    END IF;
    RETURN v_entry;
  END IF;

  -- Ordem determinística de bloqueio evita deadlocks entre transferências cruzadas.
  IF p_from < p_to THEN
    INSERT INTO onoobi.postings (entry_id, account_id, amount_cents) VALUES (v_entry, p_from, -p_amount_cents);
    INSERT INTO onoobi.postings (entry_id, account_id, amount_cents) VALUES (v_entry, p_to, p_amount_cents);
  ELSE
    INSERT INTO onoobi.postings (entry_id, account_id, amount_cents) VALUES (v_entry, p_to, p_amount_cents);
    INSERT INTO onoobi.postings (entry_id, account_id, amount_cents) VALUES (v_entry, p_from, -p_amount_cents);
  END IF;
  RETURN v_entry;
END $$;

-- Extrato: cada partida com a contraparte principal.
CREATE VIEW onoobi.account_statement AS
SELECT p.id, p.account_id, e.id AS entry_id, e.at, e.sim_at, e.kind, e.description,
       p.amount_cents, p.balance_after_cents, e.ref_type, e.ref_id,
       (SELECT a2.name FROM onoobi.postings p2 JOIN onoobi.accounts a2 ON a2.id = p2.account_id
         WHERE p2.entry_id = e.id AND p2.account_id <> p.account_id ORDER BY p2.id LIMIT 1) AS counterparty
  FROM onoobi.postings p
  JOIN onoobi.journal_entries e ON e.id = p.entry_id;

-- ---------------------------------------------------------------------------
-- ONOOBI BANK — empréstimos e financiamentos
-- ---------------------------------------------------------------------------
CREATE TABLE onoobi.loans (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  borrower_account_id uuid NOT NULL REFERENCES onoobi.accounts(id),
  kind                text NOT NULL DEFAULT 'emprestimo' CHECK (kind IN ('emprestimo','financiamento_maquina','financiamento_terra','custeio_safra')),
  principal_cents     bigint NOT NULL CHECK (principal_cents > 0),
  rate_monthly_pct    numeric(6,3) NOT NULL CHECK (rate_monthly_pct >= 0),
  term_months         integer NOT NULL CHECK (term_months BETWEEN 1 AND 240),
  outstanding_cents   bigint NOT NULL CHECK (outstanding_cents >= 0),
  principal_paid_cents bigint NOT NULL DEFAULT 0,
  interest_paid_cents bigint NOT NULL DEFAULT 0,
  status              text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','quitado','inadimplente')),
  purpose             text,
  ref_id              uuid,
  sim_created_at      timestamptz NOT NULL DEFAULT onoobi.sim_now(),
  next_interest_sim   timestamptz NOT NULL DEFAULT onoobi.sim_now() + interval '30 days',
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION onoobi.loan_create(p_borrower_account uuid, p_principal bigint, p_rate numeric, p_term int,
                                   p_kind text, p_purpose text, p_actor uuid, p_idem text)
RETURNS uuid LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE v_loan uuid; v_max numeric; v_open bigint;
BEGIN
  v_max := onoobi.setting_num('banco', 'limite_por_conta_onc', 500000) * 100;
  SELECT COALESCE(SUM(outstanding_cents), 0) INTO v_open FROM onoobi.loans
   WHERE borrower_account_id = p_borrower_account AND status = 'ativo';
  IF v_open + p_principal > v_max THEN
    RAISE EXCEPTION 'LIMITE_DE_CREDITO: limite de crédito excedido (em aberto % ONC, limite % ONC)',
      round(v_open / 100.0, 2), round(v_max / 100.0, 2) USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO onoobi.loans (borrower_account_id, kind, principal_cents, rate_monthly_pct, term_months, outstanding_cents, purpose)
  VALUES (p_borrower_account, p_kind, p_principal, p_rate, p_term, p_principal, p_purpose)
  RETURNING id INTO v_loan;
  PERFORM onoobi.onc_transfer(onoobi.system_account('banco'), p_borrower_account, p_principal, 'emprestimo',
    'ONOOBI BANK — liberação de ' || p_kind, p_idem, 'loan', v_loan, p_actor);
  RETURN v_loan;
END $$;

CREATE FUNCTION onoobi.loan_pay(p_loan uuid, p_amount bigint, p_actor uuid, p_idem text)
RETURNS bigint LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE v onoobi.loans%ROWTYPE; v_pay bigint; v_interest_due bigint; v_interest_part bigint;
BEGIN
  SELECT * INTO v FROM onoobi.loans WHERE id = p_loan FOR UPDATE;
  IF NOT FOUND OR v.status <> 'ativo' THEN
    RAISE EXCEPTION 'EMPRESTIMO_INVALIDO: empréstimo inexistente ou já quitado' USING ERRCODE = 'P0001';
  END IF;
  v_pay := LEAST(p_amount, v.outstanding_cents);
  -- O pagamento quita primeiro os juros acumulados e depois o principal.
  v_interest_due := v.outstanding_cents - (v.principal_cents - v.principal_paid_cents);
  v_interest_part := LEAST(v_pay, GREATEST(v_interest_due, 0));
  PERFORM onoobi.onc_transfer(v.borrower_account_id, onoobi.system_account('banco'), v_pay, 'pagamento_emprestimo',
    'ONOOBI BANK — pagamento de parcela', p_idem, 'loan_payment', p_loan, p_actor);
  UPDATE onoobi.loans
     SET outstanding_cents    = outstanding_cents - v_pay,
         interest_paid_cents  = interest_paid_cents + v_interest_part,
         principal_paid_cents = principal_paid_cents + (v_pay - v_interest_part),
         status = CASE WHEN outstanding_cents - v_pay = 0 THEN 'quitado' ELSE status END
   WHERE id = p_loan;
  RETURN v_pay;
END $$;

-- Juros mensais (tempo simulado): aumentam a dívida; viram receita do banco ao serem pagos.
CREATE FUNCTION onoobi.loans_accrue_interest() RETURNS integer
LANGUAGE plpgsql SET search_path = onoobi, pg_temp AS $$
DECLARE v_n integer := 0; v record;
BEGIN
  FOR v IN SELECT * FROM onoobi.loans WHERE status = 'ativo' AND next_interest_sim <= onoobi.sim_now() FOR UPDATE LOOP
    UPDATE onoobi.loans
       SET outstanding_cents = outstanding_cents + round(outstanding_cents * rate_monthly_pct / 100.0)::bigint,
           next_interest_sim = next_interest_sim + interval '30 days'
     WHERE id = v.id;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END $$;
