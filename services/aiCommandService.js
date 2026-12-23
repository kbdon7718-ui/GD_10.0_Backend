import { processScrapCommand } from "./geminiService.js";

export async function runAiCommand(payload) {
  const p = payload && typeof payload === "object" ? payload : {};
  const commandText =
    p.commandText ?? p.command ?? p.text ?? p.message ?? p.prompt ?? null;

  if (!commandText || !String(commandText).trim()) {
    const err = new Error("commandText is required");
    err.statusCode = 400;
    throw err;
  }

  const data = await processScrapCommand(String(commandText));
  return { data };
}
