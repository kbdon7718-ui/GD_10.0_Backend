// backend/db/migrate.js
//
// Simple SQL migration runner with version tracking.
//
// - Reads *.sql files from backend/db/migrations/ in lexical (sorted) order.
// - Ensures a `schema_migrations` table exists.
// - Applies each migration not already recorded, inside a transaction, and records
//   its version (filename) in schema_migrations.
// - Skips migrations already recorded (idempotent at the runner level).
//
// Reuses the pg Pool from backend/config/db.js (which reads DATABASE_URL / DATABASE_SSL
// from the environment and handles SSL). Run via `npm run migrate`.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(__dirname, "migrations");

// --- Pure-ish helpers (unit-testable, no live DB required) --------------------

/**
 * Return only .sql filenames, sorted in lexical (ascending) order.
 * @param {string[]} files
 * @returns {string[]}
 */
export function sortMigrationFiles(files) {
  return files
    .filter((f) => f.toLowerCase().endsWith(".sql"))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Given all migration files (sorted) and the set/array of already-applied
 * versions, return the pending files in order.
 * @param {string[]} sortedFiles
 * @param {Iterable<string>} appliedVersions
 * @returns {string[]}
 */
export function getPendingMigrations(sortedFiles, appliedVersions) {
  const applied = new Set(appliedVersions);
  return sortedFiles.filter((f) => !applied.has(f));
}

/**
 * Pure ordering + selection logic (testable, no live DB required).
 *
 * Given the raw list of files on disk (any order, may include non-.sql files)
 * and the versions already applied, return the sorted list of not-yet-applied
 * .sql migration files in lexical (application) order.
 *
 * This is the canonical selection function referenced by the migration
 * idempotency property test.
 *
 * @param {string[]} allFiles - raw filenames (unsorted, may include non-.sql).
 * @param {Iterable<string>} appliedVersions - versions already recorded.
 * @returns {string[]} sorted pending migration filenames.
 */
export function pendingMigrations(allFiles, appliedVersions) {
  return getPendingMigrations(sortMigrationFiles(allFiles), appliedVersions);
}

// --- DB operations (take a client so a mock can be injected) ------------------

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
`;

/**
 * Ensure the schema_migrations tracking table exists.
 * @param {{ query: Function }} client
 */
export async function ensureMigrationsTable(client) {
  await client.query(CREATE_TABLE_SQL);
}

/**
 * Read the versions already recorded in schema_migrations.
 * @param {{ query: Function }} client
 * @returns {Promise<string[]>}
 */
export async function getAppliedVersions(client) {
  const result = await client.query(
    "SELECT version FROM schema_migrations ORDER BY version ASC"
  );
  return (result?.rows ?? []).map((r) => r.version);
}

/**
 * Apply the given (already-sorted) migration files that are not yet recorded.
 * Each pending migration runs inside its own transaction and, on success, its
 * version (filename) is recorded in schema_migrations.
 *
 * @param {{ query: Function }} client - pg client (or mock) with a query() method.
 * @param {string[]} sortedFiles - migration filenames in lexical order.
 * @param {object} [options]
 * @param {(file: string) => Promise<string>} [options.readSql] - reads a file's SQL.
 * @returns {Promise<{ applied: string[], skipped: string[] }>}
 */
export async function applyMigrations(client, migrationFiles, options = {}) {
  const readSql =
    options.readSql ||
    ((file) => readFile(path.join(MIGRATIONS_DIR, file), "utf8"));
  // Enforce the runner contract at the DB boundary too. This prevents callers
  // other than run() from accidentally applying SQL out of lexical order.
  const sortedFiles = sortMigrationFiles(migrationFiles);

  await ensureMigrationsTable(client);

  const appliedVersions = await getAppliedVersions(client);
  const appliedSet = new Set(appliedVersions);
  const pending = getPendingMigrations(sortedFiles, appliedSet);
  const skipped = sortedFiles.filter((f) => appliedSet.has(f));

  const applied = [];
  for (const file of pending) {
    const sql = await readSql(file);
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (version) VALUES ($1)",
        [file]
      );
      await client.query("COMMIT");
      applied.push(file);
    } catch (err) {
      await client.query("ROLLBACK");
      throw new Error(
        `Migration failed for "${file}": ${err?.message || err}`
      );
    }
  }

  return { applied, skipped };
}

/**
 * List migration files present on disk, sorted lexically.
 * @returns {Promise<string[]>}
 */
export async function listMigrationFiles() {
  let entries;
  try {
    entries = await readdir(MIGRATIONS_DIR);
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    throw err;
  }
  return sortMigrationFiles(entries);
}

// --- Runner -------------------------------------------------------------------

/**
 * Run all pending migrations against the shared pg pool.
 */
export async function run() {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is not set. Configure it in the environment before running migrations."
    );
  }

  // Import lazily so unit tests can exercise the pure/DB-operation functions
  // without constructing a real Pool.
  const { pool } = await import("../config/db.js");

  const files = await listMigrationFiles();
  if (files.length === 0) {
    console.log("No migration files found in", MIGRATIONS_DIR);
    return;
  }

  const client = await pool.connect();
  try {
    const { applied, skipped } = await applyMigrations(client, files);
    if (applied.length > 0) {
      console.log(`Applied ${applied.length} migration(s):`);
      for (const f of applied) console.log("  +", f);
    } else {
      console.log("No pending migrations. Database is up to date.");
    }
    if (skipped.length > 0) {
      console.log(`Skipped ${skipped.length} already-applied migration(s).`);
    }
  } finally {
    client.release();
    await pool.end();
  }
}

// Execute only when run directly (node db/migrate.js), not when imported.
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
const thisPath = fileURLToPath(import.meta.url);
if (invokedPath === thisPath) {
  run().catch((err) => {
    console.error("Migration run failed:", err?.message || err);
    process.exit(1);
  });
}
