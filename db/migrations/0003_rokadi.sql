-- 0003_rokadi.sql
-- Rokadi (cash/bank ledger) domain: accounts and their transactions. This is
-- the money spine every other domain posts into (feriwala/kabadiwala/expense
-- payments, bank credit/debit, mill payments).
--
-- Column names are grounded in the live queries in:
--   backend/routes/rokadi.js, backend/routes/bank.js,
--   backend/models/expenseModel.js, backend/routes/feriwala.js,
--   backend/routes/kabadiwala.js, backend/routes/maalOut.js,
--   backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable (CREATE ... IF NOT EXISTS,
-- guarded ALTER ... ADD COLUMN IF NOT EXISTS, app_add_fk() from 0001).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- rokadi_accounts — one cash + one bank account per (company, godown).
-- Queried columns: id, company_id, godown_id, account_name, account_type
-- ('cash' | 'bank'), balance, created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rokadi_accounts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL,
  godown_id    uuid NOT NULL,
  account_name text,
  account_type text NOT NULL,
  balance      numeric NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- Reconcile accounts tables that the running app may have created ad hoc.
ALTER TABLE rokadi_accounts ADD COLUMN IF NOT EXISTS account_name text;
ALTER TABLE rokadi_accounts ADD COLUMN IF NOT EXISTS balance numeric NOT NULL DEFAULT 0;
ALTER TABLE rokadi_accounts ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_rokadi_accounts_scope
  ON rokadi_accounts(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_rokadi_accounts_type
  ON rokadi_accounts(company_id, godown_id, account_type);

SELECT app_add_fk('fk_rokadi_accounts_company', 'rokadi_accounts', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_rokadi_accounts_godown',  'rokadi_accounts', 'godown_id',  'godowns',   'id');

-- ---------------------------------------------------------------------------
-- rokadi_transactions — credit | debit | transfer ledger entries.
-- Queried columns: id, account_id, related_account_id, company_id, godown_id,
-- type, amount, category, reference, metadata (jsonb), created_by, created_at.
-- Bank/cash history read metadata->>'note'.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rokadi_transactions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id         uuid NOT NULL,
  related_account_id uuid,
  company_id         uuid NOT NULL,
  godown_id          uuid NOT NULL,
  type               text NOT NULL,
  amount             numeric NOT NULL,
  category           text,
  reference          text,
  metadata           jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by         uuid,
  created_at         timestamptz NOT NULL DEFAULT now()
);

-- Reconcile columns added to this table over time.
ALTER TABLE rokadi_transactions ADD COLUMN IF NOT EXISTS related_account_id uuid;
ALTER TABLE rokadi_transactions ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE rokadi_transactions ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE rokadi_transactions ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE rokadi_transactions ADD COLUMN IF NOT EXISTS created_by uuid;

CREATE INDEX IF NOT EXISTS idx_rokadi_transactions_account
  ON rokadi_transactions(account_id);
CREATE INDEX IF NOT EXISTS idx_rokadi_transactions_scope
  ON rokadi_transactions(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_rokadi_transactions_created_at
  ON rokadi_transactions(created_at);

SELECT app_add_fk('fk_rokadi_transactions_account',  'rokadi_transactions', 'account_id',         'rokadi_accounts', 'id', 'CASCADE');
SELECT app_add_fk('fk_rokadi_transactions_related',  'rokadi_transactions', 'related_account_id', 'rokadi_accounts', 'id');
SELECT app_add_fk('fk_rokadi_transactions_company',  'rokadi_transactions', 'company_id',         'companies',       'id');
SELECT app_add_fk('fk_rokadi_transactions_godown',   'rokadi_transactions', 'godown_id',          'godowns',         'id');
SELECT app_add_fk('fk_rokadi_transactions_creator',  'rokadi_transactions', 'created_by',         'profiles',        'id', 'SET NULL');

-- Used by Maal Out payments to resolve the scoped bank ledger account.
-- The function is read-only and raises a descriptive error rather than
-- allowing a payment to be recorded without its required account reference.
CREATE OR REPLACE FUNCTION get_bank_rokadi_account(
  p_company_id uuid,
  p_godown_id uuid
) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE
  v_account_id uuid;
BEGIN
  SELECT id INTO v_account_id
  FROM rokadi_accounts
  WHERE company_id = p_company_id
    AND godown_id = p_godown_id
    AND account_type = 'bank'
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Bank rokadi account not found for company % and godown %',
      p_company_id, p_godown_id;
  END IF;

  RETURN v_account_id;
END;
$$;
