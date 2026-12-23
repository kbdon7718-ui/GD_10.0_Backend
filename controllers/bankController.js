import * as bankModel from "../models/bankModel.js";

export async function getAccounts(req, res, next) {
  try {
    const accounts = await bankModel.getAccounts(req.query);
    res.json({ success: true, data: { accounts } });
  } catch (err) {
    next(err);
  }
}

export async function getStatement(req, res, next) {
  try {
    const transactions = await bankModel.getStatement(req.query);
    res.json({ success: true, data: { transactions } });
  } catch (err) {
    next(err);
  }
}

export async function credit(req, res, next) {
  try {
    await bankModel.addTransaction("credit", req.body);
    res.json({
      success: true,
      data: { message: "Bank credited successfully" },
    });
  } catch (err) {
    next(err);
  }
}

export async function debit(req, res, next) {
  try {
    await bankModel.addTransaction("debit", req.body);
    res.json({
      success: true,
      data: { message: "Bank debited successfully" },
    });
  } catch (err) {
    next(err);
  }
}
