import * as model from "../models/feriwalaModel.js";

export async function addPurchase(req, res, next) {
  try { res.json({ success: true, data: await model.addPurchase(req.body) }); }
  catch (err) { next(err); }
}

export async function listPurchases(req, res, next) {
  try { res.json({ success: true, data: { records: await model.listPurchases(req.query) } }); }
  catch (err) { next(err); }
}

export async function recordWithdrawal(req, res, next) {
  try { await model.recordWithdrawal(req.body); res.json({ success: true, data: { message: "Withdrawal recorded" } }); }
  catch (err) { next(err); }
}

export async function getBalance(req, res, next) {
  try { res.json({ success: true, data: { balance: await model.getBalance(req.query) } }); }
  catch (err) { next(err); }
}

export async function listBalances(req, res, next) {
  try { res.json({ success: true, data: { balances: await model.listBalances(req.query) } }); }
  catch (err) { next(err); }
}

export async function getLedger(req, res, next) {
  try { res.json({ success: true, data: await model.getLedger(req.query) }); }
  catch (err) { next(err); }
}
