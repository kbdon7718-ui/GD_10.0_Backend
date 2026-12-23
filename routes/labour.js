import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import * as schemas from "../middleware/domainSchemas/labourSchemas.js";
import * as labourController from "../controllers/labourController.js";

const router = express.Router();
router.use(requireOwnerSupabase);

router.post("/add", validate(schemas.addLabourSchema), labourController.addLabour);
router.get("/all", validate(schemas.labourScopeQuerySchema, "query"), labourController.listLabour);
router.post("/attendance/mark", validate(schemas.markAttendanceSchema), labourController.markAttendance);
router.get("/attendance/by-date", validate(schemas.attendanceByDateQuerySchema, "query"), labourController.getAttendanceByDate);
router.post("/withdraw", validate(schemas.withdrawLabourSchema), labourController.recordWithdrawal);
router.get("/salary/summary", validate(schemas.labourScopeQuerySchema, "query"), labourController.getSalarySummary);
router.put("/:labour_id", validate(schemas.labourIdParamsSchema, "params"), validate(schemas.updateLabourSchema), labourController.updateLabour);
router.delete("/:labour_id", validate(schemas.labourIdParamsSchema, "params"), labourController.deleteLabour);
router.get("/history/:labour_id", validate(schemas.labourIdParamsSchema, "params"), validate(schemas.labourHistoryQuerySchema, "query"), labourController.getLabourHistory);

export default router;
