-- 0008_maal.sql
-- Maal In (scrap received) and Maal Out (sales to mills / parties) domains,
-- including sale line items, sales orders, and mill payments.
--
-- Column names are grounded in the live queries in:
--   backend/routes/maalIn.js, backend/routes/maalOut.js,
--   backend/routes/dashboard.js
--
-- The canonical maal_in shape follows the active route (routes/maalIn.js).
-- The older controllers/maalIn.js form (feriwala_name, scrap_details, ...)
-- is reconciled with nullable guarded columns so either code path can write.
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- maal_in — scrap-received header.
-- Queried columns (routes/maalIn.js): id, company_id, godown_id, date,
-- supplier_name, source, vehicle_number, notes, created_by, total_amount,
-- status, approved_by, approved_at, created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS maal_in (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  godown_id      uuid NOT NULL,
  date           date NOT NULL,
  supplier_name  text,
  source         text NOT NULL DEFAULT 'kabadiwala',
  vehicle_number text,
  notes          text,
  created_by     text,
  total_amount   numeric NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'pending',
  approved_by    text,
  approved_at    timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Legacy controllers/maalIn.js columns — added nullable for compatibility.
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS feriwala_name text;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS scrap_details text;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS total_weight numeric;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS total_price numeric;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS payment_mode text;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS amount_paid numeric;
ALTER TABLE maal_in ADD COLUMN IF NOT EXISTS balance numeric;

CREATE INDEX IF NOT EXISTS idx_maal_in_scope
  ON maal_in(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_maal_in_date
  ON maal_in(date);

SELECT app_add_fk('fk_maal_in_company', 'maal_in', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_maal_in_godown',  'maal_in', 'godown_id',  'godowns',   'id');

-- ---------------------------------------------------------------------------
-- maal_in_items — scrap line items of a maal_in header.
-- Queried columns: id, maal_in_id, material, weight, rate, amount.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS maal_in_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  maal_in_id uuid NOT NULL,
  material   text NOT NULL,
  weight     numeric NOT NULL DEFAULT 0,
  rate       numeric NOT NULL DEFAULT 0,
  amount     numeric NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_maal_in_items_header
  ON maal_in_items(maal_in_id);

SELECT app_add_fk('fk_maal_in_items_header', 'maal_in_items', 'maal_in_id', 'maal_in', 'id', 'CASCADE');

-- ---------------------------------------------------------------------------
-- maal_out — a sale/invoice to a mill or party.
-- Queried columns: id, company_id, godown_id, firm_name, bill_to, ship_to,
-- date, weight, bill_rate, bill_amount, original_rate, original_amount,
-- gst_percent, gst_amount, freight, freight_payment_status, vehicle_no,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS maal_out (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id             uuid NOT NULL,
  godown_id              uuid NOT NULL,
  firm_name              text,
  bill_to                text,
  ship_to                text,
  date                   date NOT NULL,
  weight                 numeric NOT NULL DEFAULT 0,
  bill_rate              numeric NOT NULL DEFAULT 0,
  bill_amount            numeric NOT NULL DEFAULT 0,
  original_rate          numeric NOT NULL DEFAULT 0,
  original_amount        numeric NOT NULL DEFAULT 0,
  gst_percent            numeric NOT NULL DEFAULT 0,
  gst_amount             numeric NOT NULL DEFAULT 0,
  freight                numeric NOT NULL DEFAULT 0,
  freight_payment_status text,
  vehicle_no             text,
  created_at             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_maal_out_scope
  ON maal_out(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_maal_out_date
  ON maal_out(date);

SELECT app_add_fk('fk_maal_out_company', 'maal_out', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_maal_out_godown',  'maal_out', 'godown_id',  'godowns',   'id');

-- ---------------------------------------------------------------------------
-- maal_out_payments — mill/party payments received (credited to bank rokadi).
-- Queried columns: id, firm_name, amount, date, company_id, godown_id,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS maal_out_payments (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  godown_id  uuid NOT NULL,
  firm_name  text,
  amount     numeric NOT NULL,
  date       date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_maal_out_payments_scope
  ON maal_out_payments(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_maal_out_payments_date
  ON maal_out_payments(date);

SELECT app_add_fk('fk_maal_out_payments_company', 'maal_out_payments', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_maal_out_payments_godown',  'maal_out_payments', 'godown_id',  'godowns',   'id');
