import express from "express";
import { handleOfferPost } from "../controllers/offerController.js";

const router = express.Router();

// Minimal POST /api/offer that logs the incoming pickup offer payload.
router.post("/", handleOfferPost);

export default router;
