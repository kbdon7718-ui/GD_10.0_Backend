import * as maalOutModel from "../models/maalOutModel.js";
import { ValidationError } from "../middleware/errorHandler.js";

function assertFiniteFields(input, fields) {
  for (const field of fields) {
    if (!Number.isFinite(Number(input[field]))) {
      throw new ValidationError(`${field} must be a valid number`);
    }
  }
}

function validateSale(input) {
  assertFiniteFields(input, [
    "weight", "bill_rate", "original_rate", "gst_percent", "freight",
  ]);
}

export async function createSale(req, res, next) {
  try {
    validateSale(req.body);
    const sale = await maalOutModel.createSale(req.body);
    res.status(201).json({ success: true, data: { sale } });
  } catch (err) { next(err); }
}

export async function updateSale(req, res, next) {
  try {
    validateSale(req.body);
    const sale = await maalOutModel.updateSale(req.params.id, req.body);
    res.json({ success: true, data: { sale } });
  } catch (err) { next(err); }
}

export async function deleteSale(req, res, next) {
  try {
    const result = await maalOutModel.deleteSale(req.params.id);
    res.json({ success: true, data: { ...result, message: "Sale deleted" } });
  } catch (err) { next(err); }
}

export async function listSales(req, res, next) {
  try {
    const sales = await maalOutModel.listSales(req.query);
    res.json({ success: true, data: { sales } });
  } catch (err) { next(err); }
}
export async function createPayment(req, res, next) {
  try {
    assertFiniteFields(req.body, ["amount"]);
    const result = await maalOutModel.createPayment(req.body);
    res.status(201).json({ success: true, data: result });
  } catch (err) { next(err); }
}

export async function updatePayment(req, res, next) {
  try {
    assertFiniteFields(req.body, ["amount"]);
    const payment = await maalOutModel.updatePayment(req.params.id, req.body);
    res.json({ success: true, data: { payment } });
  } catch (err) { next(err); }
}

export async function deletePayment(req, res, next) {
  try {
    const result = await maalOutModel.deletePayment(req.params.id);
    res.json({ success: true, data: { ...result, message: "Payment deleted" } });
  } catch (err) { next(err); }
}

export async function listPayments(req, res, next) {
  try {
    const payments = await maalOutModel.listPayments(req.query);
    res.json({ success: true, data: { payments } });
  } catch (err) { next(err); }
}
