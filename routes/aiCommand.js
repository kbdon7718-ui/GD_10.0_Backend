import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import { aiCommandSchema } from "../middleware/domainSchemas/aiCommandSchemas.js";
import { postAiCommand } from "../controllers/aiCommandController.js";

const router = express.Router();
router.post("/ai-command", requireOwnerSupabase, validate(aiCommandSchema), postAiCommand);

export default router;
