import * as maalInModel from "../models/maalInModel.js";
import { ValidationError } from "../middleware/errorHandler.js";

function normalizeItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new ValidationError("Items array required");
  }
  return items.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new ValidationError(`items[${index}] must be an object`);
    }
    const material = String(item.material ?? "").trim();
    const weight = Number(item.weight);
    const rate = Number(item.rate);
    const amount = Number(item.amount);
    if (!material || ![weight, rate, amount].every(Number.isFinite)) {
      throw new ValidationError(
        `items[${index}] requires material and numeric weight, rate, amount`
      );
    }
    return { material, weight, rate, amount };
  });
}

export async function createMaalIn(req, res, next) {
  try {
    const maal_in = await maalInModel.createMaalIn(req.body);
    res.status(201).json({ success: true, data: { maal_in } });
  } catch (err) { next(err); }
}

export async function addMaalInItems(req, res, next) {
  try {
    const result = await maalInModel.addItems(req.params.id, normalizeItems(req.body?.items));
    res.json({ success: true, data: {
      ...result, message: "Items added, total updated & hisab adjusted",
    } });
  } catch (err) { next(err); }
}

export async function listMaalIn(req, res, next) {
  try {
    const maal_in = await maalInModel.listMaalIn(req.query);
    res.json({ success: true, data: { maal_in } });
  } catch (err) { next(err); }
}
export async function getMaalIn(req, res, next) {
  try {
    const result = await maalInModel.getMaalIn(req.params.id);
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}

export async function approveMaalIn(req, res, next) {
  try {
    const maal_in = await maalInModel.approveMaalIn(req.params.id, req.body);
    res.json({ success: true, data: { maal_in } });
  } catch (err) { next(err); }
}
