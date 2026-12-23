import express from "express";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { validate } from "../middleware/validate.js";
import {
  createMaalInSchema, addMaalInItemsSchema, listMaalInSchema,
  approveMaalInSchema,
} from "../middleware/domainSchemas/maalInSchemas.js";
import * as controller from "../controllers/maalIn.js";

const router = express.Router();
router.use(requireOwnerSupabase);

router.post("/", validate(createMaalInSchema), controller.createMaalIn);
router.post("/:id/items", validate(addMaalInItemsSchema), controller.addMaalInItems);
router.get("/list", validate(listMaalInSchema, "query"), controller.listMaalIn);
router.get("/:id", controller.getMaalIn);
router.post("/:id/approve", validate(approveMaalInSchema), controller.approveMaalIn);

export default router;
