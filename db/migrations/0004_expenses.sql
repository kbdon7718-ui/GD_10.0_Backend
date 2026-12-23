-- 0004_expenses.sql
-- Expenses domain: the manager's single entry point for all payments. Each
-- expense posts a matching debit into rokadi_transactions and (for Feriwala /
-- Kabadiwala categories) mirrors a withdrawal/payment.
--
-- Column names are grounded in the live queries in:
--   backend/models/expenseModel.js, backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- expenses
-- Queried columns: id, company_id, godown_id, date, category, description,
-- amount, payment_mode, paid_to, account_id, created_at.
-- account_id is written NULL on create and read back on delete, so it is
-- nullable but still enforced as a FK to rokadi_accounts when present.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expenses (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL,
  godown_id    uuid NOT NULL,
  date         date NOT NULL DEFAULT CURRENT_DATE,
  category     text NOT NULL,
  description  text,
  amount       numeric NOT NULL,
  payment_mode text NOT NULL DEFAULT 'cash',
  paid_to      text,
  account_id   uuid,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expenses_scope
  ON expenses(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date
  ON expenses(date);
CREATE INDEX IF NOT EXISTS idx_expenses_category
  ON expenses(category);

SELECT app_add_fk('fk_expenses_company', 'expenses', 'company_id', 'companies',       'id');
SELECT app_add_fk('fk_expenses_godown',  'expenses', 'godown_id',  'godowns',         'id');
-- ON DELETE SET NULL: keep the expense row if its funding account is removed.
SELECT app_add_fk('fk_expenses_account', 'expenses', 'account_id', 'rokadi_accounts', 'id', 'SET NULL');
