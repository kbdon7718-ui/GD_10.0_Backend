import express from "express";

const router = express.Router();

// Generic AI entry capture endpoint.
// For now it just validates basic shape and echoes back.
router.post("/entry", async (req, res) => {
  try {
    const body = req.body || {};
    const role = String(body.role || "");
    const entryType = String(body.entryType || "");
    const fields = Array.isArray(body.fields) ? body.fields : [];

    if (!role || !entryType) {
      return res.status(400).json({ ok: false, error: "role and entryType are required" });
    }

    // Minimal normalization; real mapping to your DB tables will come later.
    const normalizedFields = fields
      .filter((f) => f && typeof f === "object")
      .map((f) => ({
        key: String(f.key || ""),
        label: String(f.label || ""),
        value: f.value == null ? "" : String(f.value),
      }))
      .filter((f) => f.key || f.label);

    // eslint-disable-next-line no-console
    console.log("AI entry received", {
      role,
      entryType,
      fieldsCount: normalizedFields.length,
      source: body.source,
      image: body.image,
    });

    return res.json({ ok: true, saved: true, entryId: Date.now(), received: { role, entryType, fields: normalizedFields } });
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("AI entry error", e);
    return res.status(500).json({ ok: false, error: "Internal server error" });
  }
});

export default router;
