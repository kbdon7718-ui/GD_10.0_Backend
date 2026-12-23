# Database Migrations

Ordered, re-runnable SQL migrations for the GD backend.

## Conventions

- Files are named with a zero-padded numeric prefix so they sort lexically in
  application order, e.g. `0001_core_domain.sql`, `0002_feriwala.sql`, `0003_rokadi.sql`.
- The full filename is used as the migration `version` recorded in the
  `schema_migrations` table.
- Every statement must be idempotent / re-runnable:
  `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
  `CREATE EXTENSION IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`,
  and existence-guarded constraint additions.

## Running

From `backend/`:

```
npm run migrate
```

The runner (`db/migrate.js`):

1. Ensures the `schema_migrations` table exists
   (`version text primary key`, `applied_at timestamptz default now()`).
2. Reads `*.sql` files in this folder in lexical order.
3. Applies only files whose version is not already recorded, each inside a
   transaction, recording the version on success.
4. Is safe to re-run — already-applied files are skipped.

Requires `DATABASE_URL` (and optionally `DATABASE_SSL`) in the environment.

The actual migration SQL files are authored in task 5.2.
