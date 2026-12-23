-- 0001_core_domain.sql
-- Core domain: extensions, shared helpers, and the foundational entities that
-- everything else references (companies, godowns, profiles, vendors,
-- scrap_types, vendor_rates).
--
-- Every statement in this file is idempotent / re-runnable:
--   * CREATE EXTENSION IF NOT EXISTS
--   * CREATE TABLE IF NOT EXISTS
--   * CREATE INDEX / UNIQUE INDEX IF NOT EXISTS
--   * guarded ALTER TABLE ... ADD COLUMN IF NOT EXISTS
--   * foreign keys added through the app_add_fk() existence guard
-- Re-applying the file at its current state completes without error and creates
-- no duplicate objects.

-- ---------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------
-- pgcrypto provides gen_random_uuid() (used as the canonical PK default).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
-- uuid-ossp provides uuid_generate_v4(), which the existing route SQL calls
-- inline on INSERT (feriwala/kabadiwala/labour/truck/maal_in). Keep it enabled
-- so that code keeps working unchanged.
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ---------------------------------------------------------------------------
-- Helper: add a foreign key only if it does not already exist.
-- Using a helper keeps every FK addition idempotent without repeating a DO
-- block per constraint. It is a no-op when either table is missing or when the
-- named constraint already exists on the target table.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_add_fk(
  p_constraint text,
  p_table      text,
  p_column     text,
  p_ref_table  text,
  p_ref_column text,
  p_on_delete  text DEFAULT 'NO ACTION'
) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF to_regclass(p_table) IS NULL OR to_regclass(p_ref_table) IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = p_constraint
      AND conrelid = to_regclass(p_table)
  ) THEN
    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s(%I) ON DELETE %s',
      p_table, p_constraint, p_column, p_ref_table, p_ref_column, p_on_delete
    );
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- companies / godowns — the company_id / godown_id scope used by every table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companies (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS godowns (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_godowns_company ON godowns(company_id);
SELECT app_add_fk('fk_godowns_company', 'godowns', 'company_id', 'companies', 'id');

-- ---------------------------------------------------------------------------
-- vendors — feriwala / kabadiwala suppliers
-- (queries read v.name and v.vendor_type)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendors (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  vendor_type text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Reconcile pre-existing vendors tables created ad hoc by the running app.
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS vendor_type text;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------------------------
-- scrap_types — global material catalogue
-- (rates routes: id, material_type, global_rate, last_updated)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS scrap_types (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  material_type text NOT NULL,
  global_rate   numeric NOT NULL DEFAULT 0,
  last_updated  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE scrap_types ADD COLUMN IF NOT EXISTS global_rate numeric NOT NULL DEFAULT 0;
ALTER TABLE scrap_types ADD COLUMN IF NOT EXISTS last_updated timestamptz NOT NULL DEFAULT now();
UPDATE scrap_types SET global_rate = 0 WHERE global_rate IS NULL;
ALTER TABLE scrap_types ALTER COLUMN global_rate SET DEFAULT 0;
ALTER TABLE scrap_types ALTER COLUMN global_rate SET NOT NULL;

-- ---------------------------------------------------------------------------
-- vendor_rates — per-vendor rate for a scrap type
-- FKs: vendor_id -> vendors.id, scrap_type_id -> scrap_types.id
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendor_rates (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id     uuid NOT NULL,
  scrap_type_id uuid NOT NULL,
  vendor_rate   numeric NOT NULL DEFAULT 0,
  rate_offset   numeric NOT NULL DEFAULT 0
);

ALTER TABLE vendor_rates ADD COLUMN IF NOT EXISTS vendor_rate numeric NOT NULL DEFAULT 0;
ALTER TABLE vendor_rates ADD COLUMN IF NOT EXISTS rate_offset numeric NOT NULL DEFAULT 0;
UPDATE vendor_rates SET vendor_rate = 0 WHERE vendor_rate IS NULL;
UPDATE vendor_rates SET rate_offset = 0 WHERE rate_offset IS NULL;
ALTER TABLE vendor_rates ALTER COLUMN vendor_rate SET DEFAULT 0;
ALTER TABLE vendor_rates ALTER COLUMN vendor_rate SET NOT NULL;
ALTER TABLE vendor_rates ALTER COLUMN rate_offset SET DEFAULT 0;
ALTER TABLE vendor_rates ALTER COLUMN rate_offset SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_vendor_rates_vendor ON vendor_rates(vendor_id);
CREATE INDEX IF NOT EXISTS idx_vendor_rates_scrap_type ON vendor_rates(scrap_type_id);

SELECT app_add_fk('fk_vendor_rates_vendor', 'vendor_rates', 'vendor_id', 'vendors', 'id', 'CASCADE');
SELECT app_add_fk('fk_vendor_rates_scrap_type', 'vendor_rates', 'scrap_type_id', 'scrap_types', 'id', 'CASCADE');

-- ---------------------------------------------------------------------------
-- profiles — links Supabase auth.users to a role and optional vendor.
-- This table often pre-exists in Supabase, so key columns are reconciled with
-- guarded ADD COLUMN statements (added nullable to avoid failing on existing
-- rows). role is NOT NULL on a fresh create.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id         uuid PRIMARY KEY,
  email      text,
  phone      text,
  role       text NOT NULL,
  vendor_id  uuid,
  company_id uuid,
  godown_id  uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email text;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role text;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS vendor_id uuid;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS company_id uuid;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS godown_id uuid;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

SELECT app_add_fk('fk_profiles_vendor',  'profiles', 'vendor_id',  'vendors',   'id');
SELECT app_add_fk('fk_profiles_company', 'profiles', 'company_id', 'companies', 'id');
SELECT app_add_fk('fk_profiles_godown',  'profiles', 'godown_id',  'godowns',   'id');
