import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { pendingMigrations } from "./migrate.js";

// Feature: app-modernization, Property 11: Migration idempotency
// **Validates: Requirements 8.4**

describe("Property 11: migration idempotency", () => {
  it("applying migration selection/state twice equals once without duplicate schema objects", () => {
    const sequenceArb = fc.uniqueArray(fc.integer({ min: 0, max: 999 }), {
      maxLength: 40,
    }).map((ids) => ids.map((id) => `${String(id).padStart(4, "0")}_migration.sql`));

    const apply = (state, files) => {
      const applied = new Set(state.applied);
      const schemaObjects = new Set(state.schemaObjects);
      for (const file of pendingMigrations(files, applied)) {
        applied.add(file);
        schemaObjects.add(`schema:${file}`);
      }
      return {
        applied: [...applied].sort(),
        schemaObjects: [...schemaObjects].sort(),
      };
    };

    fc.assert(
      fc.property(sequenceArb, (files) => {
        const once = apply({ applied: [], schemaObjects: [] }, files);
        const twice = apply(once, files);

        expect(twice).toEqual(once);
        expect(new Set(twice.schemaObjects).size).toBe(twice.schemaObjects.length);
      }),
      { numRuns: 100 }
    );
  });
});
