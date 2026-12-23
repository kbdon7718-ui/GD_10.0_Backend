// backend/routes/expenses.js
//
// THIN routing layer for the expenses domain: declares HTTP method + path,
// attaches the role guard and the per-endpoint validation middleware, then
// delegates to the controller. No SQL, no orchestration here. (Req 6.1, 5.3)
//
// This is the reference route module other domains copy.

import express from "express";

import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";

import { validate } from "../middleware/validate.js";
import {
  createExpenseSchema,
  updateExpenseSchema,
  listExpensesQuerySchema,
  expenseSummaryQuerySchema,
} from "../middleware/schemas.js";
import * as expenseController from "../controllers/expenseController.js";

const router = express.Router();

// Every expenses route is a protected Owner/Manager business operation.
router.use(requireOwnerSupabase);

/* MANAGER — SINGLE ENTRY POINT FOR ALL PAYMENTS */
router.post("/", validate(createExpenseSchema), expenseController.createExpense);

/* LIST */
router.get(
  "/list",
  validate(listExpensesQuerySchema, "query"),
  expenseController.listExpenses
);

/* SUMMARY */
router.get(
  "/summary",
  validate(expenseSummaryQuerySchema, "query"),
  expenseController.getExpenseSummary
);

/* DELETE EXPENSE (SAFE) */
router.delete("/delete/:id", expenseController.deleteExpense);

/* UPDATE EXPENSE (SAFE) */
router.put(
  "/update/:id",
  validate(updateExpenseSchema),
  expenseController.updateExpense
);

export default router;
