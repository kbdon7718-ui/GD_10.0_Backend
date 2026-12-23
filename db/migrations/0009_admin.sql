-- 0009_admin.sql
-- Admin domain: an append-only audit trail of privileged user-management
-- actions (create/update/delete user).
--
-- Column names are grounded in the live queries in backend/routes/authAdmin.js
-- (writeAdminAudit insert + the audit listing query).
--
-- Every statement is idempotent / re-runnable. The route already tolerates a
-- missing table (Postgres error 42P01), so this migration simply makes the
-- audit trail durable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- admin_audit
-- Inserted columns: admin_user_id, action, target_table, target_id, details.
-- `details` is written as a JS object, so it is stored as jsonb.
-- Listing reads: id, admin_user_id, action, target_table, target_id, details,
-- created_at.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_audit (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid,
  action        text NOT NULL,
  target_table  text,
  target_id     uuid,
  details       jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created_at
  ON admin_audit(created_at);
CREATE INDEX IF NOT EXISTS idx_admin_audit_admin_user
  ON admin_audit(admin_user_id);

-- admin_user_id points at the acting profile; keep the audit row if the
-- profile is later removed.
SELECT app_add_fk('fk_admin_audit_admin_user', 'admin_audit', 'admin_user_id', 'profiles', 'id', 'SET NULL');
