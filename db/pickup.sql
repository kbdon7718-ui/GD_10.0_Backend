-- pickup.sql
-- SQL to create tables for the Vendor Portal "Scrap Pickup Requests" feature.
-- This module is isolated from existing godown/hisab tables and stores NO customer PII.

-- NOTE: Supabase/Postgres may require the pgcrypto extension for gen_random_uuid().
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Stores only latest vendor location (one row per vendor)
CREATE TABLE IF NOT EXISTS vendor_current_location (
  vendor_id uuid PRIMARY KEY,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  last_updated timestamptz NOT NULL DEFAULT now()
);

-- Mirror of customer pickup requests visible to vendors.
-- customer_request_id is the id coming from customer backend (do NOT store customer PII)
CREATE TABLE IF NOT EXISTS pickup_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_request_id text UNIQUE NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  scrap_type text NOT NULL,
  estimated_weight double precision,
  status text NOT NULL DEFAULT 'open', -- open | accepted | in_progress | completed
  assigned_vendor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Index to help lookups by status and assigned vendor
CREATE INDEX IF NOT EXISTS idx_pickup_orders_status ON pickup_orders(status);
CREATE INDEX IF NOT EXISTS idx_pickup_orders_assigned ON pickup_orders(assigned_vendor_id);

-- IMPORTANT: This module must not contain customer PII and is isolated from existing schema.
