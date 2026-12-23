import axios from "axios";

const REQUIRED_FIELDS = [
  "action",
  "vendor_name",
  "scrap_type",
  "weight_kg",
  "rate_per_kg",
  "payment_mode",
];

function buildPrompt(commandText) {
  return [
    "You are an information extraction engine.",
    "Extract the user's intent into a single JSON object with EXACTLY these keys:",
    REQUIRED_FIELDS.map((k) => `- ${k}`).join("\n"),
    "",
    "Rules:",
    "- Return ONLY valid JSON. No markdown. No code fences. No extra text.",
    "- If a field is missing/unknown, set its value to null.",
    "- action must be one of: add, update, delete (or null if unclear).",
    "- weight_kg and rate_per_kg must be numbers (or null).",
    "- payment_mode should be a short string like: cash, upi, bank, card (or null).",
    "",
    "User command:",
    commandText,
  ].join("\n");
}

function extractJsonText(text) {
  if (typeof text !== "string") return null;

  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) return trimmed;

  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) return null;
  return trimmed.slice(first, last + 1);
}

function normalizeResult(parsed) {
  const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};

  const normalized = {};
  for (const key of REQUIRED_FIELDS) normalized[key] = obj[key] ?? null;

  if (typeof normalized.action === "string") {
    const action = normalized.action.toLowerCase().trim();
    normalized.action = ["add", "update", "delete"].includes(action) ? action : null;
  } else {
    normalized.action = null;
  }

  const toNumberOrNull = (value) => {
    if (value == null) return null;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const n = Number(value.trim());
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };

  normalized.weight_kg = toNumberOrNull(normalized.weight_kg);
  normalized.rate_per_kg = toNumberOrNull(normalized.rate_per_kg);

  for (const k of ["vendor_name", "scrap_type", "payment_mode"]) {
    if (normalized[k] == null) continue;
    if (typeof normalized[k] !== "string") normalized[k] = String(normalized[k]);
    normalized[k] = normalized[k].trim() || null;
  }

  return normalized;
}

/**
 * Calls Gemini to extract a structured JSON object from a free-form command.
 * @param {string} commandText
 * @returns {Promise<object>} Parsed JSON with required keys.
 */
export async function processScrapCommand(commandText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY in environment");
  }

  const userText = String(commandText ?? "").trim();
  if (!userText) {
    throw new Error("commandText is required");
  }

  const model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const response = await axios.post(
      url,
      {
        contents: [
          {
            role: "user",
            parts: [{ text: buildPrompt(userText) }],
          },
        ],
        generationConfig: {
          temperature: 0,
          topP: 0.1,
          maxOutputTokens: 512,
        },
      },
      {
        timeout: 15000,
        headers: {
          "Content-Type": "application/json",
        },
      }
    );

    const text =
      response?.data?.candidates?.[0]?.content?.parts
        ?.map((p) => p?.text)
        .filter(Boolean)
        .join("\n") ||
      response?.data?.candidates?.[0]?.content?.text ||
      "";

    const jsonText = extractJsonText(text);
    if (!jsonText) {
      throw new Error("Gemini response did not contain JSON");
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (e) {
      throw new Error("Failed to parse Gemini JSON");
    }

    return normalizeResult(parsed);
  } catch (err) {
    const status = err?.response?.status;
    const statusText = err?.response?.statusText;
    const details = err?.response?.data;

    if (status) {
      const message = `Gemini API error: ${status}${statusText ? ` ${statusText}` : ""}`;
      const error = new Error(message);
      error.cause = details;
      throw error;
    }

    throw err;
  }
}
