-- 0007_truck.sql
-- Truck driver / vehicle ledger domain.
--
-- Column names are grounded in the live queries in:
--   backend/routes/truck.js, backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- truck_transactions — one trip/cost record.
-- Queried columns: id, company_id, godown_id, date, driver_name,
-- vehicle_number, trip_details, cost, fuel_cost, miscellaneous, amount_paid,
-- return_amount, created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS truck_transactions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  godown_id      uuid NOT NULL,
  date           date NOT NULL DEFAULT CURRENT_DATE,
  driver_name    text,
  vehicle_number text,
  trip_details   text,
  cost           numeric NOT NULL DEFAULT 0,
  fuel_cost      numeric NOT NULL DEFAULT 0,
  miscellaneous  numeric NOT NULL DEFAULT 0,
  amount_paid    numeric NOT NULL DEFAULT 0,
  return_amount  numeric NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_truck_transactions_scope
  ON truck_transactions(company_id, godown_id);
CREATE INDEX IF NOT EXISTS idx_truck_transactions_date
  ON truck_transactions(date);

SELECT app_add_fk('fk_truck_transactions_company', 'truck_transactions', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_truck_transactions_godown',  'truck_transactions', 'godown_id',  'godowns',   'id');
