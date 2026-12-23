import { runAiCommand } from "../services/aiCommandService.js";
import { ValidationError } from "../middleware/errorHandler.js";

export async function postAiCommand(req, res, next) {
  try {
    const payload = req.body ?? {};
    const commandText = payload.commandText ?? payload.command ?? payload.text ??
      payload.message ?? payload.prompt;
    if (!commandText || !String(commandText).trim()) {
      throw new ValidationError("commandText is required");
    }
    const result = await runAiCommand(payload);
    res.json({ success: true, data: result });
  } catch (err) { next(err); }
}
