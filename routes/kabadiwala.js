import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  addKabadiwalaSchema,
  kabadiwalaBalancesQuerySchema,
  kabadiwalaLedgerQuerySchema,
  kabadiwalaPaymentSchema,
  kabadiwalaScopeQuerySchema,
} from "../middleware/domainSchemas/kabadiwalaSchemas.js";
import * as controller from "../controllers/kabadiwalaController.js";

const router = express.Router();

router.post("/add", requireOwnerSupabase, validate(addKabadiwalaSchema), controller.addPurchase);
router.post("/withdrawal", requireOwnerSupabase, validate(kabadiwalaPaymentSchema), controller.recordPayment);
router.get("/balances", requireOwnerSupabase, validate(kabadiwalaBalancesQuerySchema, "query"), controller.listBalances);
router.get("/ledger", requireOwnerSupabase, validate(kabadiwalaLedgerQuerySchema, "query"), controller.getLedger);
router.get("/owner-list", requireOwnerSupabase, validate(kabadiwalaScopeQuerySchema, "query"), controller.ownerList);
router.get("/list", requireOwnerSupabase, validate(kabadiwalaScopeQuerySchema, "query"), controller.listPurchases);

export default router;
