-- 0011_vendor_applications.sql
-- Self-service vendor sign-up. An applicant gets a login (auth.users) right
-- away, but no profile/vendor record until staff approve the application in
-- the ScrapCo admin panel. On approval the backend creates the vendors row and
-- the vendor profile in one transaction.
--
-- Only the backend (direct Postgres connection) reads or writes this table.
-- RLS is enabled with no policies, so the public Supabase API cannot see it.
--
-- Idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS vendor_applications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id     uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  email            text NOT NULL,
  full_name        text NOT NULL,
  business_name    text,
  phone            text NOT NULL,
  vendor_type      text NOT NULL CHECK (vendor_type IN ('kabadiwala', 'feriwala')),
  city             text NOT NULL,
  area             text,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason text,
  vendor_id        uuid REFERENCES vendors(id),
  reviewed_by      text,
  reviewed_at      timestamptz,
  decision_email_sent_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_vendor_applications_email ON vendor_applications (lower(email));
CREATE INDEX IF NOT EXISTS idx_vendor_applications_status ON vendor_applications (status, created_at DESC);

ALTER TABLE vendor_applications ENABLE ROW LEVEL SECURITY;
