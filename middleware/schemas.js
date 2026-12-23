// Shared, per-endpoint validation schemas for GD_Backend domains.
//
// These schemas are consumed by the `validate(schema, source)` middleware
// factory in `./validate.js` and by the pure `validatePayload(schema, payload)`
// function. They describe the expected request payloads so each endpoint can
// validate before its controller runs (task 3.5 wires these onto the expenses
// routes).
//
// Field rule keys are documented in `./validate.js`. Scope keys
// (`company_id`, `godown_id`) and `vendor_id` are UUIDs in this system (see the
// hard-coded ids in the frontend and the `uuid`-typed columns in db/pickup.sql).
//
// _Requirements: 6.2, 6.3_

/** Recognized payment modes for expense entries. */
export const PAYMENT_MODES = [
  "cash",
  "bank",
  "upi",
  "online",
  "card",
  "cheque",
];

/**
 * POST /api/expenses  — record a new expense.
 *
 * Reference schema (per db/pickup.sql conventions and routes/expenses.js):
 * company_id, godown_id, category and a strictly positive amount are mandatory;
 * payment_mode is constrained to the known set; date/description/paid_to and the
 * optional vendor_id (feriwala/kabadiwala) are accepted when well-formed.
 */
export const createExpenseSchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  category: { type: "string", required: true, nonEmpty: true },
  amount: { type: "number", required: true, min: 0, exclusiveMin: true },
  payment_mode: { type: "enum", enum: PAYMENT_MODES },
  date: { type: "date" },
  description: { type: "string" },
  paid_to: { type: "string" },
  vendor_id: { type: "uuid" },
};

/**
 * PUT /api/expenses/update/:id — update an existing expense.
 * All fields optional, but when present they must be well-formed; a supplied
 * amount must still be strictly positive.
 */
export const updateExpenseSchema = {
  category: { type: "string", nonEmpty: true },
  description: { type: "string" },
  paid_to: { type: "string" },
  amount: { type: "number", min: 0, exclusiveMin: true },
};

/**
 * GET /api/expenses/list — list expenses for a company/godown, optionally by date.
 */
export const listExpensesQuerySchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  date: { type: "date" },
};

/**
 * GET /api/expenses/summary — aggregate expenses over a date range.
 */
export const expenseSummaryQuerySchema = {
  company_id: { type: "uuid", required: true },
  godown_id: { type: "uuid", required: true },
  start_date: { type: "date" },
  end_date: { type: "date" },
};

export default {
  createExpenseSchema,
  updateExpenseSchema,
  listExpensesQuerySchema,
  expenseSummaryQuerySchema,
  PAYMENT_MODES,
};
