import { geminiGenerate } from "../services/geminiGenerateService.js";
import { AppError } from "../middleware/errorHandler.js";

function serviceError(err) {
  const status = Number(err?.response?.status);
  if (status >= 400 && status < 500) {
    const message = err?.response?.data?.error?.message || err?.message || "Bad request";
    return new AppError(message, status, "AI_REQUEST_FAILED");
  }
  return err;
}

export async function postGeminiGenerate(req, res, next) {
  try {
    const body = req.body ?? {};
    const result = await geminiGenerate({
      systemPrompt: body.systemPrompt ?? body.system ?? null,
      messages: body.messages ?? [],
      image: body.image ?? null,
    });
    res.json({ success: true, data: { text: result.text } });
  } catch (err) { next(serviceError(err)); }
}

export async function postAiEntry(req, res, next) {
  try {
    const body = req.body ?? {};
    const role = String(body.role);
    const entryType = String(body.entryType);
    const fields = (Array.isArray(body.fields) ? body.fields : [])
      .filter((field) => field && typeof field === "object")
      .map((field) => ({
        key: String(field.key || ""),
        label: String(field.label || ""),
        value: field.value == null ? "" : String(field.value),
      }))
      .filter((field) => field.key || field.label);
    console.log("AI entry received", { role, entryType, fieldsCount: fields.length,
      source: body.source, image: body.image });
    res.json({ success: true, data: {
      saved: true, entryId: Date.now(), received: { role, entryType, fields },
    } });
  } catch (err) { next(err); }
}
