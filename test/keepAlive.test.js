import { describe, expect, test, vi } from "vitest";
import { keepAliveIntervalMs, keepAliveTargets, pingOnce, startKeepAlive } from "../utils/keepAlive.js";

describe("keep-alive", () => {
  test("does nothing outside Render (local dev and tests)", () => {
    expect(keepAliveTargets({})).toEqual([]);
    expect(startKeepAlive({ env: {}, fetchImpl: vi.fn() })).toBeNull();
  });

  test("on Render it pings itself and the sibling service", () => {
    const targets = keepAliveTargets({ RENDER_EXTERNAL_URL: "https://gd-10-0-backend-2.onrender.com/" });
    expect(targets).toEqual(["https://gd-10-0-backend-2.onrender.com/health", "https://scrapco-web-backend.onrender.com/health"]);
  });

  test("KEEP_ALIVE=0 turns it off and KEEP_ALIVE_URLS replaces the sibling", () => {
    expect(keepAliveTargets({ RENDER_EXTERNAL_URL: "https://a.onrender.com", KEEP_ALIVE: "0" })).toEqual([]);
    expect(keepAliveTargets({ RENDER_EXTERNAL_URL: "https://a.onrender.com", KEEP_ALIVE_URLS: "https://b.example.com/health, not-a-url" })).toEqual([
      "https://a.onrender.com/health",
      "https://b.example.com/health",
    ]);
  });

  test("interval stays under Render's 15 minute sleep limit", () => {
    expect(keepAliveIntervalMs({})).toBe(8 * 60 * 1000);
    expect(keepAliveIntervalMs({ KEEP_ALIVE_MS: String(60 * 60 * 1000) })).toBe(14 * 60 * 1000);
    expect(keepAliveIntervalMs({ KEEP_ALIVE_MS: "abc" })).toBe(8 * 60 * 1000);
  });

  test("a failed ping is reported, not thrown", async () => {
    const bad = await pingOnce("https://x.example/health", vi.fn(async () => { throw new Error("down"); }));
    expect(bad).toMatchObject({ ok: false, status: 0, error: "down" });
    const good = await pingOnce("https://x.example/health", vi.fn(async () => ({ ok: true, status: 200 })));
    expect(good).toMatchObject({ ok: true, status: 200 });
  });

  test("pings on a schedule and can be stopped", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const stop = startKeepAlive({
      env: { RENDER_EXTERNAL_URL: "https://a.onrender.com", KEEP_ALIVE_URLS: "" },
      fetchImpl,
      logger: { log: vi.fn(), warn: vi.fn() },
    });
    await vi.advanceTimersByTimeAsync(61 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(8 * 60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});