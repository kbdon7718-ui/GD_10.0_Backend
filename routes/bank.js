import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  bankAccountsQuerySchema,
  bankStatementQuerySchema,
  bankTransactionSchema,
} from "../middleware/domainSchemas/bankSchemas.js";
import * as bankController from "../controllers/bankController.js";

const router = express.Router();

router.use(requireOwnerSupabase);

router.get(
  "/accounts",
  validate(bankAccountsQuerySchema, "query"),
  bankController.getAccounts
);
router.get(
  "/statement",
  validate(bankStatementQuerySchema, "query"),
  bankController.getStatement
);
router.post(
  "/credit",
  validate(bankTransactionSchema),
  bankController.credit
);
router.post("/debit", validate(bankTransactionSchema), bankController.debit);

export default router;
