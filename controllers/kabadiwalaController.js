import * as model from "../models/kabadiwalaModel.js";

export async function addPurchase(req, res, next) {
  try { res.json({ success: true, data: await model.addPurchase(req.body) }); }
  catch (err) { next(err); }
}

export async function recordPayment(req, res, next) {
  try { await model.recordPayment(req.body); res.json({ success: true, data: {} }); }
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

export async function ownerList(req, res, next) {
  try { res.json({ success: true, data: { entries: await model.ownerList(req.query) } }); }
  catch (err) { next(err); }
}

export async function listPurchases(req, res, next) {
  try { res.json({ success: true, data: { kabadiwala: await model.listPurchases(req.query) } }); }
  catch (err) { next(err); }
}
