// Expense controller
//
// Orchestrates the expenses domain: reads already-validated request input,
// calls model functions, shapes the standard success envelope
// `{ success: true, data }`, and delegates any error to the central error
// handler via `next(err)`. No SQL lives here. (Req 6.1)
//
// This is the reference controller other domains copy.

import * as expenseModel from "../models/expenseModel.js";

/**
 * POST /api/expenses — record a new expense (+ side effects). 201 on success.
 */
export async function createExpense(req, res, next) {
  try {
    const { expense_id } = await expenseModel.createExpense(req.body);
    res.status(201).json({
      success: true,
      data: {
        expense_id,
        message: "Expense recorded successfully",
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/expenses/list — list expenses for a company/godown.
 */
export async function listExpenses(req, res, next) {
  try {
    const { company_id, godown_id, date } = req.query;
    const expenses = await expenseModel.listExpenses({
      company_id,
      godown_id,
      date,
    });
    res.json({ success: true, data: { expenses } });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/expenses/summary — aggregate expenses over a date range.
 */
export async function getExpenseSummary(req, res, next) {
  try {
    const { company_id, godown_id, start_date, end_date } = req.query;
    const summary = await expenseModel.getExpenseSummary({
      company_id,
      godown_id,
      start_date,
      end_date,
    });
    res.json({ success: true, data: { summary } });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /api/expenses/delete/:id — delete an expense (+ reversal txn).
 */
export async function deleteExpense(req, res, next) {
  try {
    const result = await expenseModel.deleteExpense(req.params.id);
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

/**
 * PUT /api/expenses/update/:id — update an existing expense.
 */
export async function updateExpense(req, res, next) {
  try {
    const { category, description, paid_to, amount } = req.body;
    const result = await expenseModel.updateExpense(req.params.id, {
      category,
      description,
      paid_to,
      amount,
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
}

export default {
  createExpense,
  listExpenses,
  getExpenseSummary,
  deleteExpense,
  updateExpense,
};
