import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import * as schemas from "../middleware/domainSchemas/truckSchemas.js";
import * as truckController from "../controllers/truckController.js";

const router = express.Router();
router.use(requireOwnerSupabase);

router.post("/add", validate(schemas.addTruckSchema), truckController.addTruck);
router.get("/all", validate(schemas.listTrucksQuerySchema, "query"), truckController.listTrucks);
router.put("/update/:id", validate(schemas.truckIdParamsSchema, "params"), validate(schemas.updateTruckSchema), truckController.updateTruck);
router.delete("/delete/:id", validate(schemas.truckIdParamsSchema, "params"), truckController.deleteTruck);

export default router;
