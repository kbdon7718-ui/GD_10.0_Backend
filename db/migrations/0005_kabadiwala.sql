-- 0005_kabadiwala.sql
-- Kabadiwala domain: purchase records, scrap line items, payments, and the
-- per-day balance snapshot. Structurally parallel to feriwala but with an
-- explicit payments table (feriwala uses withdrawals).
--
-- Column names are grounded in the live queries in:
--   backend/routes/kabadiwala.js, backend/models/expenseModel.js,
--   backend/routes/maalIn.js, backend/routes/vendor.js,
--   backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- kabadiwala_records — one purchase header per vendor/day.
-- Queried columns: id, company_id, godown_id, vendor_id, kabadiwala_name,
-- date, total_amount, payment_mode, payment_status, created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kabadiwala_records (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      uuid NOT NULL,
  godown_id       uuid NOT NULL,
  vendor_id       uuid NOT NULL,
  kabadiwala_name text,
  date            date NOT NULL DEFAULT CURRENT_DATE,
  total_amount    numeric NOT NULL DEFAULT 0,
  payment_mode    text,
  payment_status  text NOT NULL DEFAULT 'pending',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_kabadiwala_records_scope
  ON kabadiwala_records(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_kabadiwala_records_vendor
  ON kabadiwala_records(vendor_id);
CREATE INDEX IF NOT EXISTS idx_kabadiwala_records_date
  ON kabadiwala_records(date);

SELECT app_add_fk('fk_kabadiwala_records_company', 'kabadiwala_records', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_kabadiwala_records_godown',  'kabadiwala_records', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_kabadiwala_records_vendor',  'kabadiwala_records', 'vendor_id',  'vendors',   'id');

-- ---------------------------------------------------------------------------
-- kabadiwala_scraps — scrap line items belonging to a kabadiwala record.
-- Queried columns: id, kabadiwala_id, scrap_type_id, material, weight, rate,
-- amount. scrap_type_id is NULL when the client supplies a new material name.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kabadiwala_scraps (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kabadiwala_id uuid NOT NULL,
  scrap_type_id uuid,
  material      text NOT NULL,
  weight        numeric NOT NULL DEFAULT 0,
  rate          numeric NOT NULL DEFAULT 0,
  amount        numeric NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_kabadiwala_scraps_record
  ON kabadiwala_scraps(kabadiwala_id);

SELECT app_add_fk('fk_kabadiwala_scraps_record',     'kabadiwala_scraps', 'kabadiwala_id', 'kabadiwala_records', 'id', 'CASCADE');
SELECT app_add_fk('fk_kabadiwala_scraps_scrap_type', 'kabadiwala_scraps', 'scrap_type_id', 'scrap_types',        'id');

-- ---------------------------------------------------------------------------
-- kabadiwala_payments — cash/bank paid to a kabadiwala vendor.
-- Inserted two ways:
--   * kabadiwala.js: (id, kabadiwala_id, amount, mode, note, date, created_at)
--   * expenseModel Kabadiwala hisab & maalIn: (id, vendor_id, amount, mode,
--     note, date, created_at)  -- kabadiwala_id is absent there.
-- Ledger reads join p.kabadiwala_id -> kabadiwala_records.id. Both foreign
-- keys are therefore nullable.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kabadiwala_payments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kabadiwala_id uuid,
  vendor_id     uuid,
  amount        numeric NOT NULL,
  mode          text,
  note          text,
  date          date NOT NULL DEFAULT CURRENT_DATE,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Reconcile a payments table created ad hoc with only one of the keys.
ALTER TABLE kabadiwala_payments ADD COLUMN IF NOT EXISTS kabadiwala_id uuid;
ALTER TABLE kabadiwala_payments ADD COLUMN IF NOT EXISTS vendor_id uuid;

CREATE INDEX IF NOT EXISTS idx_kabadiwala_payments_record
  ON kabadiwala_payments(kabadiwala_id);
CREATE INDEX IF NOT EXISTS idx_kabadiwala_payments_vendor
  ON kabadiwala_payments(vendor_id);
CREATE INDEX IF NOT EXISTS idx_kabadiwala_payments_date
  ON kabadiwala_payments(date);

SELECT app_add_fk('fk_kabadiwala_payments_record', 'kabadiwala_payments', 'kabadiwala_id', 'kabadiwala_records', 'id', 'CASCADE');
SELECT app_add_fk('fk_kabadiwala_payments_vendor', 'kabadiwala_payments', 'vendor_id',     'vendors',            'id');

-- ---------------------------------------------------------------------------
-- kabadiwala_daily_balance — per (company, godown, vendor, date) snapshot.
-- NOTE: singular table name, matching the live query in kabadiwala.js.
-- Queried columns: id, company_id, godown_id, vendor_id, date,
-- previous_balance, purchase_amount, paid_amount, current_balance,
-- created_at, updated_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kabadiwala_daily_balance (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       uuid NOT NULL,
  godown_id        uuid NOT NULL,
  vendor_id        uuid NOT NULL,
  date             date NOT NULL,
  previous_balance numeric NOT NULL DEFAULT 0,
  purchase_amount  numeric NOT NULL DEFAULT 0,
  paid_amount      numeric NOT NULL DEFAULT 0,
  current_balance  numeric NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_kabadiwala_daily_balance_scope_date
  ON kabadiwala_daily_balance(company_id, godown_id, vendor_id, date);

SELECT app_add_fk('fk_kabadiwala_daily_balance_company', 'kabadiwala_daily_balance', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_kabadiwala_daily_balance_godown',  'kabadiwala_daily_balance', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_kabadiwala_daily_balance_vendor',  'kabadiwala_daily_balance', 'vendor_id',  'vendors',   'id');
