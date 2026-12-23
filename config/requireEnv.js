// backend/config/requireEnv.js
//
// Startup configuration check for GD_Backend (Req 9.4, 10.1).
//
// Exposes a PURE, testable function `getMissingEnvKeys(env, requiredKeys)` that
// collects ALL missing required environment keys from a plain env object (it never
// short-circuits on the first miss and never touches `process.env`), plus a thin
// side-effecting wrapper `requireEnv()` that reads `process.env`, logs a descriptive
// error naming EACH missing credential by name, warns about absent optional keys, and
// returns the list of missing required keys.
//
// Design intent: fail loudly on credentials required by the retained database,
// Supabase, and web-push capabilities. Gemini remains optional at startup and is checked
// lazily when an AI request is made. Runtime settings with safe defaults (PORT,
// DATABASE_SSL, model/subject overrides, and dev flags) remain non-fatal warnings. In
// development we log clearly but do NOT hard-crash so the developer can see every
// problem; in production a missing required credential aborts startup (fail fast).

/**
 * Environment keys the backend cannot run correctly without.
 * Mirrors the "Required" set in backend/.env.example.
 * @type {ReadonlyArray<string>}
 */
export const REQUIRED_ENV_KEYS = Object.freeze([
  "SUPABASE_URL",
  "SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "DATABASE_URL",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
]);

/**
 * Environment keys that configure optional behavior or have safe defaults. Absence is
 * warned about, never fatal.
 * @type {ReadonlyArray<string>}
 */
export const OPTIONAL_ENV_KEYS = Object.freeze([
  "PORT",
  "DATABASE_SSL",
  "GEMINI_API_KEY",
  "GEMINI_MODEL",
  "VAPID_SUBJECT",
  "ENABLE_DEV_ADMIN_BYPASS",
  "NODE_ENV",
]);

/**
 * Returns true when an env value is considered "present". Treats `undefined`,
 * `null`, and empty/whitespace-only strings as absent.
 * @param {unknown} value
 * @returns {boolean}
 */
function isPresent(value) {
  return typeof value === "string" ? value.trim() !== "" : value != null;
}

/**
 * PURE FUNCTION — no I/O, no `process` access.
 *
 * Given an environment object and the list of required keys, returns the array of keys
 * that are missing (absent or empty). Collects ALL missing keys in the order they appear
 * in `requiredKeys` (does not stop at the first) so callers can report every problem at
 * once. This is the unit-/property-testable core (Property 10) — pass any plain object as
 * `env` to exercise it without touching `process.env`.
 *
 * @param {Record<string, unknown>} [env] - The environment map (e.g. process.env).
 * @param {ReadonlyArray<string>} [requiredKeys] - Keys that must be present & non-empty.
 * @returns {string[]} The missing keys, by name.
 */
export function getMissingEnvKeys(env = {}, requiredKeys = REQUIRED_ENV_KEYS) {
  const source = env || {};
  const keys = Array.isArray(requiredKeys) ? requiredKeys : [];
  return keys.filter((key) => !isPresent(source[key]));
}

/**
 * PURE convenience wrapper around {@link getMissingEnvKeys} that also reports `ok`.
 *
 * @param {Record<string, unknown>} [env]
 * @param {ReadonlyArray<string>} [requiredKeys]
 * @returns {{ ok: boolean, missing: string[] }}
 */
export function checkRequiredEnv(env = {}, requiredKeys = REQUIRED_ENV_KEYS) {
  const missing = getMissingEnvKeys(env, requiredKeys);
  return { ok: missing.length === 0, missing };
}

/**
 * Thin, side-effecting wrapper around {@link getMissingEnvKeys}.
 *
 * Reads the environment, logs a descriptive configuration error naming EACH missing
 * required credential by name, warns about absent optional keys, and returns the list of
 * missing required keys. Exit behavior:
 *   - `exitOnMissing` explicitly provided → honored as-is.
 *   - otherwise → exit only when `NODE_ENV === "production"` (fail fast on deploys);
 *     in development we log clearly but keep the process alive so the developer can see
 *     the full picture without a hard crash.
 *
 * @param {object} [options]
 * @param {Record<string, unknown>} [options.env] - Environment source (defaults to process.env).
 * @param {ReadonlyArray<string>} [options.requiredKeys] - Required keys (defaults to REQUIRED_ENV_KEYS).
 * @param {ReadonlyArray<string>} [options.optionalKeys] - Optional keys to warn about (defaults to OPTIONAL_ENV_KEYS).
 * @param {boolean} [options.exitOnMissing] - Force exit behavior; defaults to production-only.
 * @param {Console} [options.logger=console] - Logger with `.error` and `.warn`.
 * @returns {{ ok: boolean, missing: string[] }}
 */
export function requireEnv({
  env = process.env,
  requiredKeys = REQUIRED_ENV_KEYS,
  optionalKeys = OPTIONAL_ENV_KEYS,
  exitOnMissing,
  logger = console,
} = {}) {
  const source = env || {};
  const missing = getMissingEnvKeys(source, requiredKeys);
  const result = { ok: missing.length === 0, missing };

  // Warn (non-fatal) about optional integrations that are not configured.
  const optionalMissing = getMissingEnvKeys(source, optionalKeys);
  if (optionalMissing.length > 0) {
    logger.warn(
      `⚠️  Optional environment keys not set (related features may be disabled): ${optionalMissing.join(
        ", "
      )}`
    );
  }

  if (!result.ok) {
    logger.error(
      `❌ Startup configuration error: missing ${result.missing.length} required environment ` +
        `credential(s): ${result.missing.join(", ")}.`
    );
    for (const key of result.missing) {
      logger.error(`   • ${key} is required but was not provided.`);
    }
    logger.error(
      "   Set the missing key(s) in your environment or backend/.env (see backend/.env.example)."
    );

    const isProduction =
      String(source.NODE_ENV || "").toLowerCase() === "production";
    const shouldExit =
      exitOnMissing === undefined ? isProduction : Boolean(exitOnMissing);
    if (shouldExit) {
      process.exit(1);
    }
  }

  return result;
}

export default requireEnv;
