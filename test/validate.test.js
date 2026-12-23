import { describe, it, expect } from "vitest";
import { validatePayload, formatErrors, validate } from "../middleware/validate.js";
import {
  createExpenseSchema,
  listExpensesQuerySchema,
} from "../middleware/schemas.js";

const COMPANY_ID = "2f762c5e-5274-4a65-aa66-15a7642a1608";
const GODOWN_ID = "fbf61954-4d32-4cb4-92ea-d0fe3be01311";

describe("validatePayload() - real expense schema", () => {
  const validPayload = {
    company_id: COMPANY_ID,
    godown_id: GODOWN_ID,
    category: "Feriwala",
    amount: 500,
    payment_mode: "cash",
  };

  it("accepts valid variants and rejects representative domain violations", () => {
    const cases = [
      { payload: validPayload, valid: true },
      { payload: { ...validPayload, date: "2024-01-31" }, valid: true },
      { payload: { amount: 500 }, valid: false },
      { payload: { ...validPayload, amount: 0 }, valid: false },
      { payload: { ...validPayload, company_id: "not-a-uuid" }, valid: false },
      { payload: { ...validPayload, date: "not-a-date" }, valid: false },
    ];

    for (const { payload, valid: expectedValid } of cases) {
      const { valid, errors } = validatePayload(createExpenseSchema, payload);
      expect(valid).toBe(expectedValid);
      if (!expectedValid) expect(formatErrors(errors).length).toBeGreaterThan(0);
    }
  });
});

describe("validate() - Express middleware factory", () => {
  const validPayload = {
    company_id: COMPANY_ID,
    godown_id: GODOWN_ID,
    category: "Feriwala",
    amount: 500,
  };

  it("accepts valid body/query input and forwards invalid input as a 400", () => {
    let bodyError;
    validate(createExpenseSchema)({ body: validPayload }, {}, (err) => {
      bodyError = err;
    });
    expect(bodyError).toBeUndefined();

    let queryError;
    validate(listExpensesQuerySchema, "query")(
      { query: { company_id: COMPANY_ID, godown_id: GODOWN_ID } },
      {},
      (err) => {
        queryError = err;
      }
    );
    expect(queryError).toBeUndefined();

    let forwarded;
    validate(createExpenseSchema)({ body: { amount: -1 } }, {}, (err) => {
      forwarded = err;
    });
    expect(forwarded).toBeInstanceOf(Error);
    expect(forwarded).toMatchObject({ status: 400 });
    expect(forwarded.message.length).toBeGreaterThan(0);
  });
});
