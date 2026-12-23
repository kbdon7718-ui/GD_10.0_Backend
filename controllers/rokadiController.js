import * as rokadiModel from "../models/rokadiModel.js";

export async function getAccounts(req, res, next) {
  try {
    const accounts = await rokadiModel.getAccounts(req.query);
    res.json({ success: true, data: { accounts } });
  } catch (err) {
    next(err);
  }
}

export async function addManualCredit(req, res, next) {
  try {
    await rokadiModel.addManualCredit(req.body);
    res.json({
      success: true,
      data: { message: "Cash credited successfully" },
    });
  } catch (err) {
    next(err);
  }
}

export async function debit(req, res, next) {
  try {
    const { accountType } = await rokadiModel.debit(req.body);
    res.json({
      success: true,
      data: { message: `₹${req.body.amount} debited from ${accountType}` },
    });
  } catch (err) {
    next(err);
  }
}

export async function addTransaction(req, res, next) {
  try {
    await rokadiModel.addTransaction(req.body);
    res.json({
      success: true,
      data: { message: "Rokadi transaction added" },
    });
  } catch (err) {
    next(err);
  }
}
async function getHistory(accountType, req, res, next) {
  try {
    const transactions = await rokadiModel.getHistory({
      ...req.query,
      accountType,
    });
    res.json({ success: true, data: { transactions } });
  } catch (err) {
    next(err);
  }
}

export function getBankHistory(req, res, next) {
  return getHistory("bank", req, res, next);
}

export function getCashHistory(req, res, next) {
  return getHistory("cash", req, res, next);
}
