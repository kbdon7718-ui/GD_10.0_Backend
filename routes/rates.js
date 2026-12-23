import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  addMaterialSchema,
  addRateVendorSchema,
  scrapTypeIdParamSchema,
  setVendorRateSchema,
  updateGlobalRateSchema,
  updateVendorRateSchema,
  vendorIdParamSchema,
} from "../middleware/domainSchemas/ratesSchemas.js";
import * as ratesController from "../controllers/ratesController.js";

const router = express.Router();

router.use(requireOwnerSupabase);

router.post(
  "/add-material",
  validate(addMaterialSchema),
  ratesController.addMaterial
);
router.get("/global", ratesController.getGlobalRates);
router.post(
  "/update-global",
  validate(updateGlobalRateSchema),
  ratesController.updateGlobalRate
);
router.post(
  "/add-vendor",
  validate(addRateVendorSchema),
  ratesController.addVendor
);
router.post(
  "/set-vendor-rate",
  validate(setVendorRateSchema),
  ratesController.setVendorRate
);
router.post(
  "/update-vendor",
  validate(updateVendorRateSchema),
  ratesController.updateVendorRate
);
router.get("/vendors-with-rates", ratesController.getVendorsWithRates);
router.delete(
  "/delete-material/:scrap_type_id",
  validate(scrapTypeIdParamSchema, "params"),
  ratesController.deleteMaterial
);
router.delete(
  "/delete-vendor/:vendor_id",
  validate(vendorIdParamSchema, "params"),
  ratesController.deleteVendor
);

export default router;
