// Centralized error handling for the GD_Backend.
//
// Provides tagged error classes with HTTP status codes, a pure status-mapping
// function, a pure envelope builder, an Express 5 error-handling middleware,
// and a 404 (notFound) middleware. The pure helpers (`statusForError`,
// `buildErrorEnvelope`) are exported so they can be property-tested in
// isolation without an HTTP server (Property 9). `resolveStatus` and
// `buildErrorBody` are exported as aliases for the same helpers.

/**
 * Base class for all tagged application errors.
 * Carries an HTTP `status` and an optional machine-readable `code`.
 *
 * @param {string} message  human-readable message
 * @param {number} [status] HTTP status (defaults to 500)
 * @param {string} [code]   optional machine-readable error code
 */
export class AppError extends Error {
  constructor(message, status = 500, code) {
    super(message);
    this.name = new.target.name;
    this.status = status;
    if (code !== undefined && code !== null) this.code = code;
    // Maintains proper stack trace where available (V8).
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, new.target);
    }
  }
}

/** Invalid/failed input validation → 400. Optional `code`. */
export class ValidationError extends AppError {
  constructor(message = "Validation failed", code) {
    super(message, 400, code);
  }
}

/** Missing or invalid authentication → 401. Optional `code`. */
export class AuthError extends AppError {
  constructor(message = "Authentication required", code) {
    super(message, 401, code);
  }
}

/** Authenticated but not permitted (wrong role) → 403. Optional `code`. */
export class ForbiddenError extends AppError {
  constructor(message = "Forbidden", code) {
    super(message, 403, code);
  }
}

/** Resource or route not found → 404. Optional `code`. */
export class NotFoundError extends AppError {
  constructor(message = "Not found", code) {
    super(message, 404, code);
  }
}

// Fallback message used for 500s in production so internal details never leak.
export const GENERIC_500_MESSAGE = "Internal server error";

/**
 * Pure function: map an arbitrary thrown value to an HTTP status code.
 *
 * Rules:
 * - An explicit numeric `status` (or `statusCode`) in the 400-599 range wins.
 * - Otherwise unknown/unhandled errors default to 500.
 *
 * @param {*} err - the thrown value (Error, AppError, or anything)
 * @returns {number} HTTP status code
 */
export function statusForError(err) {
  const raw =
    err && typeof err === "object" ? err.status ?? err.statusCode : undefined;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 400 && n <= 599) {
    return n;
  }
  return 500;
}

// Alias kept for existing callers/tests.
export const resolveStatus = statusForError;

/**
 * Pure function: build the standard error envelope for a given error + status.
 *
 * - For 5xx in production, the message is replaced with a non-sensitive generic
 *   message so internal details (stack, DB strings) are never exposed to
 *   clients.
 * - For 4xx (and non-production 5xx), the real message is included.
 * - `code` is included only when present on the error.
 *
 * @param {*} err - the thrown value
 * @param {number} status - resolved HTTP status
 * @param {boolean} [isProduction] - whether NODE_ENV === 'production'
 *        (defaults to reading process.env at call time)
 * @returns {{ success: false, error: { message: string, code?: string } }}
 */
export function buildErrorEnvelope(
  err,
  status,
  isProduction = process.env.NODE_ENV === "production"
) {
  const isServerError = status >= 500;
  const rawMessage =
    err && typeof err === "object" && typeof err.message === "string"
      ? err.message
      : String(err ?? "");

  const message =
    isServerError && isProduction
      ? GENERIC_500_MESSAGE
      : rawMessage || GENERIC_500_MESSAGE;

  const error = { message };
  const code = err && typeof err === "object" ? err.code : undefined;
  if (code) error.code = code;

  return { success: false, error };
}

// Alias kept for existing callers/tests.
export const buildErrorBody = buildErrorEnvelope;

/**
 * Express 5 error-handling middleware. MUST be registered after all routes.
 *
 * Maps the error to a status, logs full details server-side, and returns the
 * standard envelope. In production, 5xx responses use a generic message so no
 * internal detail or stack leaks to the client.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  const status = statusForError(err);
  const isProduction = process.env.NODE_ENV === "production";

  // Always log full error details server-side (never sent to the client for
  // 5xx in prod).
  // eslint-disable-next-line no-console
  console.error("Unhandled error:", err);

  // If headers were already sent, delegate to Express' default handler.
  if (res.headersSent) {
    return next(err);
  }

  res.status(status).json(buildErrorEnvelope(err, status, isProduction));
}

/**
 * 404 middleware for unknown routes. Produces the standard error envelope
 * `{ success: false, error: { message } }`.
 */
export function notFound(_req, res) {
  res.status(404).json({
    success: false,
    error: { message: "Route not found" },
  });
}
