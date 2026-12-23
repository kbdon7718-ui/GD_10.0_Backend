// Lightweight, dependency-free validation layer for GD_Backend.
//
// Provides:
//   - a PURE `validatePayload(schema, payload) -> { valid, errors }` function
//     (errors is a string[] of descriptive messages) with NO dependency on
//     Express, so it can be unit- and property-tested directly (tasks 3.3 / 3.4,
//     Property 8).
//   - an Express middleware factory `validate(schema, source = 'body')` that
//     runs the validator against `req.body` / `req.query` (or any request
//     property) BEFORE the controller runs and, on failure, throws a
//     `ValidationError` (-> 400) with a descriptive message. On success it calls
//     `next()`.
//
// Supported per-field rule keys:
//   {
//     type:         'string' | 'number' | 'boolean' | 'uuid' | 'date' | 'enum',
//     required:     boolean,       // field must be present (not undefined/null)
//     nonEmpty:     boolean,       // for strings: value.trim() must be non-empty
//     min:          number,        // numeric lower bound
//     exclusiveMin: boolean,       // when true, value must be strictly > min
//                                  //   (lets `amount > 0` be expressed as
//                                  //    { min: 0, exclusiveMin: true })
//     max:          number,        // numeric upper bound (inclusive)
//     exclusiveMax: boolean,       // when true, value must be strictly < max
//     enum:         Array<any>,    // value must be one of these members
//                                  //   (required when type === 'enum')
//   }
//
// _Requirements: 6.2, 6.3_

import { ValidationError } from "./errorHandler.js";

// Canonical RFC-4122-style UUID matcher (any version, case-insensitive).
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Determine whether a value satisfies a given primitive/domain type.
 * @param {string} type
 * @param {*} value
 * @returns {boolean}
 */
function matchesType(type, value) {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "uuid":
      return typeof value === "string" && UUID_RE.test(value);
    case "date": {
      if (value instanceof Date) return !Number.isNaN(value.getTime());
      if (typeof value === "string" && value.trim() !== "") {
        return !Number.isNaN(new Date(value).getTime());
      }
      return false;
    }
    case "enum":
      // Membership is enforced separately via the `enum` rule.
      return true;
    default:
      // Unknown declared type: cannot validate, treat as mismatch.
      return false;
  }
}

/**
 * Pure validation function. Checks a payload object against a schema and
 * returns a structured result. Never throws for ordinary invalid input.
 *
 * @param {Record<string, object>} schema - field -> rule map
 * @param {Record<string, any>} payload - the object to validate
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePayload(schema, payload) {
  const errors = [];

  if (schema === null || typeof schema !== "object" || Array.isArray(schema)) {
    return { valid: false, errors: ["Invalid validation schema"] };
  }

  // Treat a missing/non-object payload as an empty object so required rules
  // produce descriptive per-field errors rather than one opaque message.
  const data =
    payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? payload
      : {};

  for (const field of Object.keys(schema)) {
    const rules = schema[field] || {};
    const value = data[field];
    const present = value !== undefined && value !== null;

    if (!present) {
      if (rules.required) {
        errors.push(`${field} is required`);
      }
      // Optional and absent -> nothing more to check.
      continue;
    }

    // Type check (string / number / boolean / uuid / date / enum).
    if (rules.type && !matchesType(rules.type, value)) {
      errors.push(`${field} must be a valid ${rules.type}`);
      // Skip value-specific constraints when the type is already wrong.
      continue;
    }

    // Non-empty string constraint.
    if (rules.nonEmpty && typeof value === "string" && value.trim() === "") {
      errors.push(`${field} must not be empty`);
    }

    // Numeric bounds (only meaningful for real numbers).
    if (typeof value === "number" && !Number.isNaN(value)) {
      if (typeof rules.min === "number") {
        if (rules.exclusiveMin) {
          if (!(value > rules.min)) {
            errors.push(`${field} must be greater than ${rules.min}`);
          }
        } else if (!(value >= rules.min)) {
          errors.push(`${field} must be at least ${rules.min}`);
        }
      }
      if (typeof rules.max === "number") {
        if (rules.exclusiveMax) {
          if (!(value < rules.max)) {
            errors.push(`${field} must be less than ${rules.max}`);
          }
        } else if (!(value <= rules.max)) {
          errors.push(`${field} must be at most ${rules.max}`);
        }
      }
    }

    // Enum membership (for `type: 'enum'` or any field with an `enum` rule).
    if (Array.isArray(rules.enum) && !rules.enum.includes(value)) {
      errors.push(`${field} must be one of: ${rules.enum.join(", ")}`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Build a single descriptive, non-empty message from a list of error strings.
 * @param {string[]} errors
 * @returns {string}
 */
export function formatErrors(errors) {
  if (!Array.isArray(errors) || errors.length === 0) {
    return "Validation failed";
  }
  return `Validation failed: ${errors.join("; ")}`;
}

/**
 * Express middleware factory. Validates a request payload against `schema`
 * BEFORE the controller runs. On success calls `next()`; on failure throws a
 * `ValidationError` (-> 400) carrying a descriptive message.
 *
 * @param {Record<string, object>} schema - field -> rule map
 * @param {'body'|'query'|'params'} [source='body'] - request property to check
 * @returns {import('express').RequestHandler}
 */
export function validate(schema, source = "body") {
  return function validationMiddleware(req, _res, next) {
    const { valid, errors } = validatePayload(schema, req[source] ?? {});
    if (valid) {
      return next();
    }
    return next(new ValidationError(formatErrors(errors)));
  };
}

export default validate;
