import * as labourModel from "../models/labourModel.js";

export async function addLabour(req, res, next) {
  try {
    const labour = await labourModel.addLabour(req.body);
    res.status(201).json({ success: true, data: { message: "Labour added successfully", labour } });
  } catch (err) { next(err); }
}

export async function listLabour(req, res, next) {
  try {
    const labour = await labourModel.listLabour(req.query);
    res.json({ success: true, data: { labour } });
  } catch (err) { next(err); }
}

export async function markAttendance(req, res, next) {
  try {
    await labourModel.markAttendance(req.body);
    res.json({ success: true, data: { message: `Attendance marked: ${req.body.status}` } });
  } catch (err) { next(err); }
}

export async function getAttendanceByDate(req, res, next) {
  try {
    const attendance = await labourModel.getAttendanceByDate(req.query);
    res.json({ success: true, data: { attendance } });
  } catch (err) { next(err); }
}

export async function recordWithdrawal(req, res, next) {
  try {
    await labourModel.recordWithdrawal(req.body);
    res.json({ success: true, data: { message: "Withdrawal recorded successfully" } });
  } catch (err) { next(err); }
}

export async function getSalarySummary(req, res, next) {
  try {
    const summary = await labourModel.getSalarySummary(req.query);
    res.json({ success: true, data: { summary } });
  } catch (err) { next(err); }
}

export async function updateLabour(req, res, next) {
  try {
    const labour = await labourModel.updateLabour(req.params.labour_id, req.body);
    res.json({ success: true, data: { message: "Labour updated successfully", labour } });
  } catch (err) { next(err); }
}

export async function deleteLabour(req, res, next) {
  try {
    await labourModel.deleteLabour(req.params.labour_id);
    res.json({ success: true, data: { message: "Labour deleted successfully" } });
  } catch (err) { next(err); }
}

export async function getLabourHistory(req, res, next) {
  try {
    const result = await labourModel.getLabourHistory({
      labour_id: req.params.labour_id,
      company_id: req.query.company_id,
      godown_id: req.query.godown_id,
    });
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}
