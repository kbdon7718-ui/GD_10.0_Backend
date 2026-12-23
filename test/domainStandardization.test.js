import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("../services/geminiGenerateService.js", () => ({
  geminiGenerate: vi.fn(async () => ({ text: "mocked answer" })),
}));
vi.mock("../services/aiCommandService.js", () => ({
  runAiCommand: vi.fn(async () => ({ data: { action: "add" } })),
}));

import { postGeminiGenerate } from "../controllers/geminiController.js";
import { postAiCommand } from "../controllers/aiCommandController.js";

const domains = ["feriwala", "kabadiwala", "labour", "truck", "rokadi",
  "maalIn", "maalOut", "bank", "rates", "dashboard", "ai", "aiCommand", "offer"];
const read = (folder, name) => readFileSync(
  new URL(`../${folder}/${name}.js`, import.meta.url), "utf8"
);
const response = () => ({ body: null, statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; } });

describe("task 3.7 domain boundaries", () => {
  it("keeps every migrated route thin and delegated", () => {
    for (const domain of domains) {
      const source = read("routes", domain);
      expect(source, domain).not.toMatch(/config\/db|pool\.|client\.query|\bSELECT\b|\bINSERT\b/);
      expect(source, domain).toContain("controller");
      expect(source, domain).toContain("validate");
    }
  });

  it("uses mocked AI services and standard envelopes without a Gemini key", async () => {
    const oldKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const geminiRes = response();
    const commandRes = response();
    await postGeminiGenerate({ body: { messages: [] } }, geminiRes, vi.fn());
    await postAiCommand({ body: { commandText: "add iron" } }, commandRes, vi.fn());
    expect(geminiRes.body).toEqual({ success: true, data: { text: "mocked answer" } });
    expect(commandRes.body).toEqual({ success: true, data: { data: { action: "add" } } });
    if (oldKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = oldKey;
  });
});