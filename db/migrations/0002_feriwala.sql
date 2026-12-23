-- 0002_feriwala.sql
-- Feriwala domain: purchase records, their scrap line items, cash withdrawals
-- (payments) to feriwala vendors, and the per-day balance snapshot.
--
-- Column names are grounded in the live queries in:
--   backend/routes/feriwala.js, backend/models/expenseModel.js,
--   backend/routes/vendor.js, backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable:
--   * CREATE TABLE / INDEX IF NOT EXISTS
--   * foreign keys added through the app_add_fk() guard defined in 0001
-- Re-applying the file at its current state completes without error and creates
-- no duplicate objects.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- feriwala_records — one purchase header per vendor/day.
-- Queried columns: id, company_id, godown_id, vendor_id, date, total_amount,
-- created_at (feriwala.js /add, /list, /ledger; dashboard.js counts).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriwala_records (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   uuid NOT NULL,
  godown_id    uuid NOT NULL,
  vendor_id    uuid NOT NULL,
  date         date NOT NULL DEFAULT CURRENT_DATE,
  total_amount numeric NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feriwala_records_scope
  ON feriwala_records(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_feriwala_records_vendor
  ON feriwala_records(vendor_id);
CREATE INDEX IF NOT EXISTS idx_feriwala_records_date
  ON feriwala_records(date);

SELECT app_add_fk('fk_feriwala_records_company', 'feriwala_records', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_feriwala_records_godown',  'feriwala_records', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_feriwala_records_vendor',  'feriwala_records', 'vendor_id',  'vendors',   'id');

-- ---------------------------------------------------------------------------
-- feriwala_scraps — scrap line items belonging to a feriwala record.
-- Queried columns: id, feriwala_id, material, weight, rate, amount.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriwala_scraps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feriwala_id uuid NOT NULL,
  material    text NOT NULL,
  weight      numeric NOT NULL DEFAULT 0,
  rate        numeric NOT NULL DEFAULT 0,
  amount      numeric NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_feriwala_scraps_feriwala
  ON feriwala_scraps(feriwala_id);

-- ON DELETE CASCADE: removing a purchase removes its line items.
SELECT app_add_fk('fk_feriwala_scraps_record', 'feriwala_scraps', 'feriwala_id', 'feriwala_records', 'id', 'CASCADE');

-- ---------------------------------------------------------------------------
-- feriwala_withdrawals — cash paid to a feriwala vendor.
-- Queried columns: id, company_id, godown_id, vendor_id, amount, date, note,
-- created_at (feriwala.js /withdrawal; expenseModel Feriwala hisab; maalIn).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriwala_withdrawals (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  godown_id  uuid NOT NULL,
  vendor_id  uuid NOT NULL,
  amount     numeric NOT NULL,
  date       date NOT NULL DEFAULT CURRENT_DATE,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feriwala_withdrawals_scope
  ON feriwala_withdrawals(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_feriwala_withdrawals_vendor
  ON feriwala_withdrawals(vendor_id);
CREATE INDEX IF NOT EXISTS idx_feriwala_withdrawals_date
  ON feriwala_withdrawals(date);

SELECT app_add_fk('fk_feriwala_withdrawals_company', 'feriwala_withdrawals', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_feriwala_withdrawals_godown',  'feriwala_withdrawals', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_feriwala_withdrawals_vendor',  'feriwala_withdrawals', 'vendor_id',  'vendors',   'id');

-- ---------------------------------------------------------------------------
-- feriwala_daily_balances — per (company, godown, vendor, date) snapshot.
-- Queried columns: id, company_id, godown_id, vendor_id, date,
-- previous_balance, purchase_amount, paid_amount, current_balance, balance,
-- created_at (feriwala.js upsertDailyBalance). Uniqueness on the scope+date
-- backs the manual existence-check upsert.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS feriwala_daily_balances (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL,
  godown_id        uuid NOT NULL,
  vendor_id        uuid NOT NULL,
  date             date NOT NULL,
  previous_balance numeric NOT NULL DEFAULT 0,
  purchase_amount  numeric NOT NULL DEFAULT 0,
  paid_amount      numeric NOT NULL DEFAULT 0,
  current_balance  numeric NOT NULL DEFAULT 0,
  balance          numeric NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_feriwala_daily_balances_scope_date
  ON feriwala_daily_balances(company_id, godown_id, vendor_id, date);

SELECT app_add_fk('fk_feriwala_daily_balances_company', 'feriwala_daily_balances', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_feriwala_daily_balances_godown',  'feriwala_daily_balances', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_feriwala_daily_balances_vendor',  'feriwala_daily_balances', 'vendor_id',  'vendors',   'id');
