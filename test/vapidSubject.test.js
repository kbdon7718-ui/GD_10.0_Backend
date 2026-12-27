import { describe, expect, test } from "vitest";
import { resolveVapidSubject } from "../utils/pushNotifications.js";

describe("VAPID subject", () => {
  test("keeps a real mailto or https address", () => {
    expect(resolveVapidSubject("mailto:owner@gmail.com")).toBe("mailto:owner@gmail.com");
    expect(resolveVapidSubject("https://www.scrapco.app")).toBe("https://www.scrapco.app");
  });
  test("replaces made-up domains that Apple rejects", () => {
    expect(resolveVapidSubject("mailto:admin@scrapco.local")).toBe("https://www.scrapco.app");
    expect(resolveVapidSubject("mailto:a@localhost")).toBe("https://www.scrapco.app");
    expect(resolveVapidSubject("")).toBe("https://www.scrapco.app");
    expect(resolveVapidSubject("not a url")).toBe("https://www.scrapco.app");
  });
});