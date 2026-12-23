-- 0006_labour.sql
-- Labour domain: workers/contractors, attendance, auto-accrued salary, and
-- salary withdrawals.
--
-- Column names are grounded in the live queries in:
--   backend/routes/labour.js, backend/routes/dashboard.js
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- labour — a worker or contractor.
-- Queried columns: id, company_id, godown_id, name, contact, role,
-- worker_type, daily_wage, monthly_salary, per_kg_rate, status, created_by,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS labour (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     uuid NOT NULL,
  godown_id      uuid NOT NULL,
  name           text NOT NULL,
  contact        text,
  role           text,
  worker_type    text NOT NULL DEFAULT 'Labour',
  daily_wage     numeric NOT NULL DEFAULT 0,
  monthly_salary numeric NOT NULL DEFAULT 0,
  per_kg_rate    numeric NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'Active',
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_labour_scope
  ON labour(company_id, godown_id);

SELECT app_add_fk('fk_labour_company', 'labour', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_labour_godown',  'labour', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_labour_creator', 'labour', 'created_by', 'profiles',  'id', 'SET NULL');

-- ---------------------------------------------------------------------------
-- attendance — present-day marks (absent is not persisted, per the route).
-- Queried columns: id, company_id, godown_id, labour_id, date, status,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  godown_id  uuid NOT NULL,
  labour_id  uuid NOT NULL,
  date       date NOT NULL,
  status     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attendance_scope
  ON attendance(company_id, godown_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_labour_date
  ON attendance(labour_id, date);

SELECT app_add_fk('fk_attendance_company', 'attendance', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_attendance_godown',  'attendance', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_attendance_labour',  'attendance', 'labour_id',  'labour',    'id', 'CASCADE');

-- ---------------------------------------------------------------------------
-- labour_salary — daily wage accrued when attendance is marked present.
-- Queried columns: id, company_id, godown_id, labour_id, date, amount, paid,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS labour_salary (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  godown_id  uuid NOT NULL,
  labour_id  uuid NOT NULL,
  date       date NOT NULL,
  amount     numeric NOT NULL DEFAULT 0,
  paid       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_labour_salary_labour
  ON labour_salary(labour_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_labour_salary_labour_date
  ON labour_salary(labour_id, date);

SELECT app_add_fk('fk_labour_salary_company', 'labour_salary', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_labour_salary_godown',  'labour_salary', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_labour_salary_labour',  'labour_salary', 'labour_id',  'labour',    'id', 'CASCADE');

-- ---------------------------------------------------------------------------
-- labour_withdrawals — salary paid out to a worker.
-- Queried columns: id, company_id, godown_id, labour_id, date, amount, mode,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS labour_withdrawals (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  godown_id  uuid NOT NULL,
  labour_id  uuid NOT NULL,
  date       date NOT NULL,
  amount     numeric NOT NULL,
  mode       text NOT NULL DEFAULT 'cash',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_labour_withdrawals_labour
  ON labour_withdrawals(labour_id);

SELECT app_add_fk('fk_labour_withdrawals_company', 'labour_withdrawals', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_labour_withdrawals_godown',  'labour_withdrawals', 'godown_id',  'godowns',   'id');
SELECT app_add_fk('fk_labour_withdrawals_labour',  'labour_withdrawals', 'labour_id',  'labour',    'id', 'CASCADE');
