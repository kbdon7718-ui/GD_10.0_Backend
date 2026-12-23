-- 0010_pickup.sql
-- Vendor Portal "Scrap Pickup Requests" module. Adapted from the standalone
-- backend/db/pickup.sql and slotted into the ordered migration sequence.
--
-- Design note: this module is intentionally ISOLATED from the godown/hisab
-- schema and stores NO customer PII. `customer_request_id` originates from a
-- separate customer backend, and `vendor_id` / `assigned_vendor_id` may be
-- populated by the pickup-sync process before a matching godown vendor row
-- exists. To preserve that isolation (and match the original pickup.sql, which
-- declared no cross-schema foreign keys), no FK is added here; the ER diagram
-- in the design does not include the pickup module.
--
-- Every statement is idempotent / re-runnable.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- vendor_current_location — latest known location, one row per vendor.
-- Upserted via ON CONFLICT (vendor_id) in routes/pickup.js.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS vendor_current_location (
  vendor_id    uuid PRIMARY KEY,
  latitude     double precision NOT NULL,
  longitude    double precision NOT NULL,
  last_updated timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- pickup_orders — mirror of customer pickup requests visible to vendors.
-- customer_request_id is UNIQUE (backs ON CONFLICT (customer_request_id)).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pickup_orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_request_id text NOT NULL,
  latitude            double precision NOT NULL,
  longitude           double precision NOT NULL,
  scrap_type          text NOT NULL,
  estimated_weight    double precision,
  status              text NOT NULL DEFAULT 'open', -- open | accepted | in_progress | completed
  assigned_vendor_id  uuid,
  created_at          timestamptz NOT NULL DEFAULT now()
);

-- Uniqueness of customer_request_id as a guarded index so the constraint is
-- present even on a pickup_orders table created before this migration.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pickup_orders_customer_request
  ON pickup_orders(customer_request_id);

CREATE INDEX IF NOT EXISTS idx_pickup_orders_status
  ON pickup_orders(status);
CREATE INDEX IF NOT EXISTS idx_pickup_orders_assigned
  ON pickup_orders(assigned_vendor_id);
