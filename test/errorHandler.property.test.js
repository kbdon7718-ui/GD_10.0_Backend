import { describe, it, expect, afterEach } from "vitest";
import fc from "fast-check";
import {
  ValidationError,
  AuthError,
  ForbiddenError,
  NotFoundError,
  GENERIC_500_MESSAGE,
  statusForError,
  buildErrorEnvelope,
} from "../middleware/errorHandler.js";

// Feature: app-modernization, Property 9: Error-to-status mapping. For any
// tagged error surfaced to the central handler, the response status matches the
// category class (ValidationError->400, AuthError->401, ForbiddenError->403,
// NotFoundError->404, uncategorized/unexpected->500) and the response body
// carries a non-sensitive message (no stack/internal detail in production for
// 5xx).
//
// Validates: Requirements 6.4, 6.5, 14.3

// Maps each tagged error class to its expected category status. Each factory is
// paired with the status the class must resolve to.
const TAGGED_ERRORS = [
  { ctor: ValidationError, status: 400 },
  { ctor: AuthError, status: 401 },
  { ctor: ForbiddenError, status: 403 },
  { ctor: NotFoundError, status: 404 },
];

// Non-empty message arbitrary. An empty message is a degenerate input: the
// builder intentionally falls back to a generic non-sensitive message when the
// error carries no message (`rawMessage || GENERIC_500_MESSAGE`), so we
// constrain to non-empty strings to keep the "4xx message preserved verbatim"
// assertion meaningful.
const messageArb = fc.string({ minLength: 1 });

// Arbitrary that yields a tagged error instance plus its expected status.
const taggedErrorArb = fc
  .tuple(fc.constantFrom(...TAGGED_ERRORS), messageArb)
  .map(([{ ctor, status }, message]) => ({
    err: new ctor(message),
    expectedStatus: status,
    message,
  }));

// Arbitrary plain Error objects (uncategorized) -> must resolve to 500.
const plainErrorArb = messageArb.map((m) => new Error(m));

// Arbitrary non-error values (null, undefined, primitives, plain objects
// without a valid status) -> must resolve to 500.
const nonErrorArb = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.string(),
  fc.integer(),
  fc.boolean(),
  // plain objects whose status (if any) is outside the 400-599 range
  fc.record({ status: fc.integer({ min: -1000, max: 399 }) }),
  fc.record({ status: fc.integer({ min: 600, max: 2000 }) }),
  fc.constant({})
);

describe("Property 9: error-to-status mapping", () => {
  const originalEnv = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  it("maps tagged error classes to their category status", () => {
    fc.assert(
      fc.property(taggedErrorArb, ({ err, expectedStatus }) => {
        expect(statusForError(err)).toBe(expectedStatus);
      }),
      { numRuns: 200 }
    );
  });

  it("maps uncategorized/unexpected values to 500", () => {
    fc.assert(
      fc.property(fc.oneof(plainErrorArb, nonErrorArb), (value) => {
        expect(statusForError(value)).toBe(500);
      }),
      { numRuns: 200 }
    );
  });

  it("preserves 4xx messages in production for tagged errors", () => {
    process.env.NODE_ENV = "production";
    fc.assert(
      fc.property(taggedErrorArb, ({ err, expectedStatus, message }) => {
        const status = statusForError(err);
        expect(status).toBe(expectedStatus);
        const body = buildErrorEnvelope(err, status, true);

        // Envelope shape is always { success: false, error: { message } }.
        expect(body.success).toBe(false);
        expect(typeof body.error.message).toBe("string");

        // 4xx: the real (client-facing) message is preserved. Tagged classes
        // fall back to their default message when given an empty string.
        const expectedMessage = message || err.message;
        expect(body.error.message).toBe(expectedMessage);
      }),
      { numRuns: 200 }
    );
  });

  it("hides 5xx detail in production (generic, non-sensitive message)", () => {
    process.env.NODE_ENV = "production";
    fc.assert(
      fc.property(fc.oneof(plainErrorArb, nonErrorArb), (value) => {
        const status = statusForError(value);
        expect(status).toBe(500);
        const body = buildErrorEnvelope(value, status, true);

        // 5xx in production must never leak internal detail: the message is the
        // fixed generic message regardless of the underlying error content.
        expect(body.success).toBe(false);
        expect(body.error.message).toBe(GENERIC_500_MESSAGE);
      }),
      { numRuns: 200 }
    );
  });
});
