import axios from "axios";

function buildUrl() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY in environment");

  const model = process.env.GEMINI_MODEL || "gemini-1.5-flash";
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

function toGeminiContents(messages) {
  const arr = Array.isArray(messages) ? messages : [];
  return arr.map((m) => {
    const role = m?.role === "assistant" ? "model" : "user";
    return {
      role,
      parts: [{ text: String(m?.text ?? "") }],
    };
  });
}

function appendInlineImage(contents, image) {
  if (!image || !image.data) return contents;
  const mimeType = String(image.mimeType || "image/jpeg");
  const data = String(image.data || "");
  if (!data) return contents;

  const next = Array.isArray(contents) ? [...contents] : [];
  const last = next[next.length - 1];
  if (!last || last.role !== "user") {
    next.push({ role: "user", parts: [] });
  }
  const target = next[next.length - 1];
  target.parts = Array.isArray(target.parts) ? target.parts : [];
  target.parts.push({
    inlineData: {
      mimeType,
      data,
    },
  });
  return next;
}

function extractGeminiText(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.map((p) => p?.text).filter(Boolean).join("\n")
    : "";
  return text || "";
}

export async function geminiGenerate({ systemPrompt, messages, image }) {
  const url = buildUrl();
  const contents = appendInlineImage(toGeminiContents(messages), image);

  const body = {
    systemInstruction: systemPrompt
      ? { parts: [{ text: String(systemPrompt) }] }
      : undefined,
    contents,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 512,
    },
  };

  const res = await axios.post(url, body, {
    timeout: 20000,
    headers: { "Content-Type": "application/json" },
  });

  return {
    text: extractGeminiText(res.data),
    raw: res.data,
  };
}
