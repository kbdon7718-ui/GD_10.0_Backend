import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import { generateAiSchema, captureAiEntrySchema } from "../middleware/domainSchemas/aiSchemas.js";
import { postGeminiGenerate, postAiEntry } from "../controllers/geminiController.js";

const router = express.Router();
router.use(requireOwnerSupabase);
router.post("/generate", validate(generateAiSchema), postGeminiGenerate);
router.post("/entry", validate(captureAiEntrySchema), postAiEntry);

export default router;
