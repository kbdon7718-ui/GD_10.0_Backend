import { describe, expect, it, vi } from "vitest";

import {
  REQUIRED_ENV_KEYS,
  checkRequiredEnv,
  getMissingEnvKeys,
  requireEnv,
} from "../config/requireEnv.js";

const configuredEnv = Object.fromEntries(
  REQUIRED_ENV_KEYS.map((key) => [key, `configured-${key}`])
);

describe("startup environment configuration", () => {
  it("collects and reports every missing required credential by name", () => {
    const env = {
      ...configuredEnv,
      SUPABASE_ANON_KEY: "",
      GEMINI_API_KEY: "   ",
      VAPID_PRIVATE_KEY: undefined,
    };
    const expectedMissing = [
      "SUPABASE_ANON_KEY",
      "VAPID_PRIVATE_KEY",
    ];
    expect(REQUIRED_ENV_KEYS).not.toContain("GEMINI_API_KEY");
    const logger = { error: vi.fn(), warn: vi.fn() };

    expect(getMissingEnvKeys(env)).toEqual(expectedMissing);
    expect(checkRequiredEnv(env)).toEqual({ ok: false, missing: expectedMissing });
    expect(
      requireEnv({ env, optionalKeys: [], exitOnMissing: false, logger })
    ).toEqual({ ok: false, missing: expectedMissing });

    const errorOutput = logger.error.mock.calls.flat().join("\n");
    for (const key of expectedMissing) expect(errorOutput).toContain(key);
    for (const key of REQUIRED_ENV_KEYS.filter((key) => !expectedMissing.includes(key))) {
      expect(errorOutput).not.toContain(key);
    }
  });

  it("never writes configured secret values to startup logs", () => {
    const secretSentinels = Object.fromEntries(
      REQUIRED_ENV_KEYS.map((key, index) => [key, `private-sentinel-${index}-11-5`])
    );
    const env = { ...secretSentinels };
    delete env.DATABASE_URL;
    const logger = { error: vi.fn(), warn: vi.fn() };

    const result = requireEnv({ env, optionalKeys: [], exitOnMissing: false, logger });
    const output = [...logger.error.mock.calls, ...logger.warn.mock.calls].flat().join("\n");

    expect(result).toEqual({ ok: false, missing: ["DATABASE_URL"] });
    expect(output).toContain("DATABASE_URL");
    for (const value of Object.values(secretSentinels)) {
      expect(output).not.toContain(value);
    }
  });

  it("accepts a fully configured synthetic startup without logging values", () => {
    const logger = { error: vi.fn(), warn: vi.fn() };
    const result = requireEnv({
      env: configuredEnv,
      optionalKeys: [],
      exitOnMissing: false,
      logger,
    });

    expect(result).toEqual({ ok: true, missing: [] });
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
