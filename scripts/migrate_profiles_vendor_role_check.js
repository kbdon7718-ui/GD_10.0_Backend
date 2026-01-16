import dotenv from "dotenv";
import pg from "pg";

dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  console.error("Missing DATABASE_URL in environment");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: (() => {
    const connectionString = process.env.DATABASE_URL;
    const flag = String(process.env.DATABASE_SSL || "").toLowerCase();
    const shouldUseSsl = (() => {
      if (["true", "1", "yes"].includes(flag)) return true;
      if (["false", "0", "no"].includes(flag)) return false;

      if (!connectionString) return false;
      if (/sslmode=require/i.test(connectionString)) return true;
      if (/supabase\.(co|com)/i.test(connectionString)) return true;
      if (/pooler\.supabase\.com/i.test(connectionString)) return true;
      return false;
    })();

    return shouldUseSsl ? { rejectUnauthorized: false } : false;
  })(),
});

const sql = `
DO $$
BEGIN
  -- Drop old constraint (it didn't allow admin role)
  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'profiles'
      AND c.conname = 'vendor_role_check'
  ) THEN
    ALTER TABLE public.profiles DROP CONSTRAINT vendor_role_check;
  END IF;

  -- New constraint: vendors must have vendor_id; godam/admin must not have vendor_id
  ALTER TABLE public.profiles
  ADD CONSTRAINT vendor_role_check
  CHECK (
    (
      (role = 'vendor' AND vendor_id IS NOT NULL)
      OR
      (role IN ('godam','admin') AND vendor_id IS NULL)
    )
  );
END $$;
`;

try {
  await pool.query("BEGIN");
  await pool.query(sql);
  await pool.query("COMMIT");
  console.log("OK: updated public.profiles.vendor_role_check to allow admin role");
} catch (err) {
  await pool.query("ROLLBACK").catch(() => null);
  console.error("Migration failed:", err?.message || err);
  process.exit(1);
} finally {
  await pool.end().catch(() => null);
}
