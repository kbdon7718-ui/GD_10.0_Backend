import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  createSaleSchema, updateSaleSchema, listMaalOutSchema,
  createPaymentSchema, updatePaymentSchema,
} from "../middleware/domainSchemas/maalOutSchemas.js";
import * as controller from "../controllers/maalOutController.js";

const router = express.Router();
router.use(requireOwnerSupabase);

router.post("/add-sale", validate(createSaleSchema), controller.createSale);
router.put("/update-sale/:id", validate(updateSaleSchema), controller.updateSale);
router.delete("/delete-sale/:id", controller.deleteSale);
router.get("/list-sales", validate(listMaalOutSchema, "query"), controller.listSales);
router.post("/add-payment", validate(createPaymentSchema), controller.createPayment);
router.put("/update-payment/:id", validate(updatePaymentSchema), controller.updatePayment);
router.delete("/delete-payment/:id", controller.deletePayment);
router.get("/list-payments", validate(listMaalOutSchema, "query"), controller.listPayments);

export default router;
