// The controller enforces that at least one compatibility command alias is present.
export const aiCommandSchema = {
  commandText: { type: "string" },
  command: { type: "string" },
  text: { type: "string" },
  message: { type: "string" },
  prompt: { type: "string" },
};
