// Unit tests for the expenses controller orchestration layer.
//
// These verify task 3.5's deliverable: the controller reads validated input,
// calls the model, shapes the standard success envelope `{ success, data }`,
// and delegates errors to the central handler via `next(err)`. The model is
// mocked so no database/pg pool is required.
//
// _Requirements: 6.1, 5.3_

import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the model module before importing the controller.
vi.mock("../models/expenseModel.js", () => ({
  createExpense: vi.fn(),
  listExpenses: vi.fn(),
  getExpenseSummary: vi.fn(),
  deleteExpense: vi.fn(),
  updateExpense: vi.fn(),
}));

import * as expenseModel from "../models/expenseModel.js";
import * as expenseController from "../controllers/expenseController.js";
import { NotFoundError } from "../middleware/errorHandler.js";

const COMPANY_ID = "2f762c5e-5274-4a65-aa66-15a7642a1608";
const GODOWN_ID = "fbf61954-4d32-4cb4-92ea-d0fe3be01311";

/** Build a minimal Express-like res double capturing status + json body. */
function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("expense controllers", () => {
  it("passes inputs to models and returns standard success envelopes", async () => {
    const query = { company_id: COMPANY_ID, godown_id: GODOWN_ID };
    const createBody = { company_id: COMPANY_ID, godown_id: GODOWN_ID };
    const updateBody = {
      category: "Misc",
      description: "note",
      paid_to: "someone",
      amount: 42,
      company_id: COMPANY_ID,
    };
    const cases = [
      {
        controller: expenseController.createExpense,
        model: expenseModel.createExpense,
        req: { body: createBody },
        result: { expense_id: "exp-1" },
        args: [createBody],
        status: 201,
        body: {
          success: true,
          data: { expense_id: "exp-1", message: "Expense recorded successfully" },
        },
      },
      {
        controller: expenseController.listExpenses,
        model: expenseModel.listExpenses,
        req: { query },
        result: [{ id: "e1", amount: 10 }],
        args: [{ ...query, date: undefined }],
        status: 200,
        body: { success: true, data: { expenses: [{ id: "e1", amount: 10 }] } },
      },
      {
        controller: expenseController.getExpenseSummary,
        model: expenseModel.getExpenseSummary,
        req: { query },
        result: { total_entries: "2", total_amount: "50" },
        args: [query],
        status: 200,
        body: { success: true, data: { summary: { total_entries: "2", total_amount: "50" } } },
      },
      {
        controller: expenseController.deleteExpense,
        model: expenseModel.deleteExpense,
        req: { params: { id: "e1" } },
        result: { id: "e1" },
        args: ["e1"],
        status: 200,
        body: { success: true, data: { id: "e1" } },
      },
      {
        controller: expenseController.updateExpense,
        model: expenseModel.updateExpense,
        req: { params: { id: "e1" }, body: updateBody },
        result: { id: "e1" },
        args: ["e1", { category: "Misc", description: "note", paid_to: "someone", amount: 42 }],
        status: 200,
        body: { success: true, data: { id: "e1" } },
      },
    ];

    for (const testCase of cases) {
      testCase.model.mockResolvedValue(testCase.result);
      const res = makeRes();
      const next = vi.fn();
      await testCase.controller(testCase.req, res, next);
      expect(testCase.model).toHaveBeenLastCalledWith(...testCase.args);
      expect(res.statusCode).toBe(testCase.status);
      expect(res.body).toEqual(testCase.body);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("forwards model errors to the central handler", async () => {
    const err = new NotFoundError("Expense not found");
    expenseModel.deleteExpense.mockRejectedValue(err);
    const next = vi.fn();

    await expenseController.deleteExpense({ params: { id: "missing" } }, makeRes(), next);

    expect(next).toHaveBeenCalledWith(err);
    expect(next.mock.calls[0][0].status).toBe(404);
  });
});
