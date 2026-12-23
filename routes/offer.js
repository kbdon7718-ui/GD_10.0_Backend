import express from "express";
import { validate } from "../middleware/validate.js";
import { forwardOfferSchema } from "../middleware/domainSchemas/offerSchemas.js";
import { handleOfferPost } from "../controllers/offerController.js";

const router = express.Router();
router.post("/", validate(forwardOfferSchema), handleOfferPost);

export default router;
