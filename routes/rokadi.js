import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  addManualRokadiSchema,
  addRokadiTransactionSchema,
  debitRokadiSchema,
  rokadiScopeQuerySchema,
} from "../middleware/domainSchemas/rokadiSchemas.js";
import * as rokadiController from "../controllers/rokadiController.js";

const router = express.Router();

router.use(requireOwnerSupabase);

router.get(
  "/accounts",
  validate(rokadiScopeQuerySchema, "query"),
  rokadiController.getAccounts
);
router.post(
  "/add-manual",
  validate(addManualRokadiSchema),
  rokadiController.addManualCredit
);
router.post("/debit", validate(debitRokadiSchema), rokadiController.debit);
router.post(
  "/add",
  validate(addRokadiTransactionSchema),
  rokadiController.addTransaction
);
router.get(
  "/history/bank",
  validate(rokadiScopeQuerySchema, "query"),
  rokadiController.getBankHistory
);
router.get(
  "/history/cash",
  validate(rokadiScopeQuerySchema, "query"),
  rokadiController.getCashHistory
);

export default router;
