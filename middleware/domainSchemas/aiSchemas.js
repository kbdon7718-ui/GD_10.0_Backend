export const generateAiSchema = {
  systemPrompt: { type: "string" },
  system: { type: "string" },
};

export const captureAiEntrySchema = {
  role: { type: "string", required: true, nonEmpty: true },
  entryType: { type: "string", required: true, nonEmpty: true },
  notes: { type: "string" },
  source: { type: "string" },
};
