import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  addFeriwalaSchema,
  feriwalaBalanceQuerySchema,
  feriwalaBalancesQuerySchema,
  feriwalaLedgerQuerySchema,
  feriwalaScopeQuerySchema,
  feriwalaWithdrawalSchema,
} from "../middleware/domainSchemas/feriwalaSchemas.js";
import * as controller from "../controllers/feriwalaController.js";

const router = express.Router();

router.post("/add", requireOwnerSupabase, validate(addFeriwalaSchema), controller.addPurchase);
router.get("/list", requireOwnerSupabase, validate(feriwalaScopeQuerySchema, "query"), controller.listPurchases);
router.post("/withdrawal", requireOwnerSupabase, validate(feriwalaWithdrawalSchema), controller.recordWithdrawal);
router.get("/balance", requireOwnerSupabase, validate(feriwalaBalanceQuerySchema, "query"), controller.getBalance);
router.get("/balances", requireOwnerSupabase, validate(feriwalaBalancesQuerySchema, "query"), controller.listBalances);
router.get("/ledger", requireOwnerSupabase, validate(feriwalaLedgerQuerySchema, "query"), controller.getLedger);

export default router;
