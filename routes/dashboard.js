import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import { dashboardOverviewSchema } from "../middleware/domainSchemas/dashboardSchemas.js";
import { getOverview } from "../controllers/dashboardController.js";

const router = express.Router();
router.use(requireOwnerSupabase);
router.get("/overview", validate(dashboardOverviewSchema, "query"), getOverview);

export default router;
