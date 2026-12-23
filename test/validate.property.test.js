import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { validatePayload, validate } from "../middleware/validate.js";

// Feature: app-modernization, Property 8: For any request payload, the endpoint
// validator accepts it if and only if it satisfies the endpoint schema (required
// fields present, correct types, domain constraints such as amount > 0); an
// invalid payload is rejected before processing and yields a 400 response whose
// body contains a descriptive, non-empty error message.
//
// Validates: Requirements 6.2, 6.3

// Representative schema exercising every rule kind used by the real domain
// schemas: a required uuid, a required strictly-positive number, an optional
// enum, and an optional non-empty string.
const MODES = ["cash", "bank", "upi"];
const schema = {
  id: { type: "uuid", required: true },
  amount: { type: "number", required: true, min: 0, exclusiveMin: true },
  mode: { type: "enum", enum: MODES },
  note: { type: "string", nonEmpty: true },
};

// --- Per-field generators -------------------------------------------------
// Each generator yields { include, value, ok } where:
//   include -> whether the field appears in the payload
//   value   -> the field value (when included)
//   ok      -> whether this field, on its own, satisfies the schema
// Expected overall validity is the conjunction of every field's `ok`, computed
// independently from the generation intent (not from the validator's output).

// Required uuid: valid uuid | non-uuid string | wrong type | absent(->required).
const idField = fc.oneof(
  fc.uuid().map((v) => ({ include: true, value: v, ok: true })),
  // "x" + s can never satisfy the anchored uuid regex ("x" is not a hex digit).
  fc.string().map((s) => ({ include: true, value: "x" + s, ok: false })),
  fc.integer().map((n) => ({ include: true, value: n, ok: false })),
  fc.constant({ include: false, value: undefined, ok: false })
);

// Required number > 0: valid positive | <= 0 | NaN | wrong type | absent.
const amountField = fc.oneof(
  fc
    .double({ min: 0.0001, max: 1e9, noNaN: true, noDefaultInfinity: true })
    .map((v) => ({ include: true, value: v, ok: true })),
  fc
    .double({ min: -1e9, max: 0, noNaN: true, noDefaultInfinity: true })
    .map((v) => ({ include: true, value: v, ok: false })),
  fc.constant({ include: true, value: NaN, ok: false }),
  fc.string().map((s) => ({ include: true, value: s, ok: false })),
  fc.constant({ include: false, value: undefined, ok: false })
);

// Optional enum: valid member | absent(ok) | non-member string | wrong type.
const modeField = fc.oneof(
  fc.constantFrom(...MODES).map((v) => ({ include: true, value: v, ok: true })),
  fc.constant({ include: false, value: undefined, ok: true }),
  fc
    .string()
    .filter((s) => !MODES.includes(s))
    .map((v) => ({ include: true, value: v, ok: false })),
  fc.integer().map((v) => ({ include: true, value: v, ok: false }))
);

// Optional non-empty string: valid non-empty | absent(ok) | whitespace | wrong type.
const noteField = fc.oneof(
  fc
    .string()
    .filter((s) => s.trim() !== "")
    .map((v) => ({ include: true, value: v, ok: true })),
  fc.constant({ include: false, value: undefined, ok: true }),
  fc
    .constantFrom("", " ", "   ", "\t", "\n")
    .map((v) => ({ include: true, value: v, ok: false })),
  fc.integer().map((v) => ({ include: true, value: v, ok: false }))
);

const payloadArb = fc
  .record({ id: idField, amount: amountField, mode: modeField, note: noteField })
  .map((fields) => {
    const payload = {};
    for (const [name, f] of Object.entries(fields)) {
      if (f.include) payload[name] = f.value;
    }
    const expectedValid = Object.values(fields).every((f) => f.ok);
    return { payload, expectedValid };
  });

describe("Property 8: payload validation and 400 response", () => {
  it("accepts a payload iff it satisfies the schema, else yields a 400 with a message", () => {
    fc.assert(
      fc.property(payloadArb, ({ payload, expectedValid }) => {
        // Pure validator: acceptance is the accept-iff-valid biconditional.
        const { valid, errors } = validatePayload(schema, payload);
        expect(valid).toBe(expectedValid);
        if (!valid) {
          expect(Array.isArray(errors)).toBe(true);
          expect(errors.length).toBeGreaterThan(0);
        } else {
          expect(errors).toEqual([]);
        }

        // Express middleware: valid -> next() with no error; invalid -> a
        // ValidationError forwarded to next() with status 400 and a non-empty message.
        const mw = validate(schema);
        let forwarded;
        mw({ body: payload }, {}, (err) => {
          forwarded = err;
        });

        if (expectedValid) {
          expect(forwarded).toBeUndefined();
        } else {
          expect(forwarded).toBeInstanceOf(Error);
          expect(forwarded.status).toBe(400);
          expect(typeof forwarded.message).toBe("string");
          expect(forwarded.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 200 }
    );
  });
});
