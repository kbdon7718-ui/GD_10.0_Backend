// backend/db/migrate.test.js
import { describe, expect, it } from "vitest";
import { applyMigrations, pendingMigrations } from "./migrate.js";

function makeMockClient(alreadyApplied = [], failOnSql = null) {
  const calls = [];
  return {
    calls,
    async query(text, params) {
      const normalized = String(text).trim();
      calls.push({ text: normalized, params });
      if (/^SELECT version FROM schema_migrations/i.test(normalized)) {
        return { rows: alreadyApplied.map((version) => ({ version })) };
      }
      if (normalized === failOnSql) throw new Error("boom");
      return { rows: [] };
    },
  };
}

function summarizeCalls(calls) {
  return calls.map(({ text, params }) => {
    if (/^CREATE TABLE IF NOT EXISTS schema_migrations/i.test(text)) {
      return "CREATE_TRACKING_TABLE";
    }
    if (/^SELECT version FROM schema_migrations/i.test(text)) {
      return "SELECT_APPLIED";
    }
    if (/^INSERT INTO schema_migrations/i.test(text)) {
      return `RECORD:${params[0]}`;
    }
    return text;
  });
}

describe("migration runner", () => {
  it("selects pending SQL migrations purely in lexical order", () => {
    const files = [
      "0003_rokadi.sql",
      "README.md",
      "0001_core_domain.sql",
      "0002_feriwala.sql",
    ];

    expect(pendingMigrations(files, ["0001_core_domain.sql"])).toEqual([
      "0002_feriwala.sql",
      "0003_rokadi.sql",
    ]);
    expect(
      pendingMigrations(files, [
        "0001_core_domain.sql",
        "0002_feriwala.sql",
        "0003_rokadi.sql",
      ])
    ).toEqual([]);
  });

  it("creates version tracking, skips applied versions, and transacts each pending migration", async () => {
    const files = ["0001_a.sql", "0002_b.sql", "0003_c.sql"];
    const client = makeMockClient(["0001_a.sql"]);
    const readSql = async (file) => `-- sql for ${file}`;

    await expect(applyMigrations(client, files, { readSql })).resolves.toEqual({
      applied: ["0002_b.sql", "0003_c.sql"],
      skipped: ["0001_a.sql"],
    });
    expect(summarizeCalls(client.calls)).toEqual([
      "CREATE_TRACKING_TABLE",
      "SELECT_APPLIED",
      "BEGIN",
      "-- sql for 0002_b.sql",
      "RECORD:0002_b.sql",
      "COMMIT",
      "BEGIN",
      "-- sql for 0003_c.sql",
      "RECORD:0003_c.sql",
      "COMMIT",
    ]);
  });

  it("rolls back the current migration and does not record it when SQL fails", async () => {
    const client = makeMockClient([], "-- sql for 0001_a.sql");
    const readSql = async (file) => `-- sql for ${file}`;

    await expect(
      applyMigrations(client, ["0001_a.sql"], { readSql })
    ).rejects.toThrow('Migration failed for "0001_a.sql": boom');
    expect(summarizeCalls(client.calls)).toEqual([
      "CREATE_TRACKING_TABLE",
      "SELECT_APPLIED",
      "BEGIN",
      "-- sql for 0001_a.sql",
      "ROLLBACK",
    ]);
  });
});
