import { describe, expect, it } from "vitest";
import fc from "fast-check";

import {
  REQUIRED_ENV_KEYS,
  checkRequiredEnv,
} from "../config/requireEnv.js";

// Feature: app-modernization, Property 10: Startup credential check names missing keys
// **Validates: Requirements 9.4**

describe("Property 10: startup credential check names missing keys", () => {
  it("reports exactly every absent required key", () => {
    fc.assert(
      fc.property(fc.subarray([...REQUIRED_ENV_KEYS]), (absentKeys) => {
        const absent = new Set(absentKeys);
        const env = Object.fromEntries(
          REQUIRED_ENV_KEYS.filter((key) => !absent.has(key)).map((key) => [key, "configured"])
        );
        const expectedMissing = REQUIRED_ENV_KEYS.filter((key) => absent.has(key));

        expect(checkRequiredEnv(env)).toEqual({
          ok: expectedMissing.length === 0,
          missing: expectedMissing,
        });
      }),
      { numRuns: 100 }
    );
  });
});
