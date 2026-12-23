import { describe, it, expect, vi } from "vitest";
import {
  AppError, ValidationError, ForbiddenError,
  resolveStatus, buildErrorBody, errorHandler, notFound,
} from "../middleware/errorHandler.js";

function makeRes(headersSent = false) {
  return {
    headersSent, statusCode: undefined, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

describe("central error handling", () => {
  it("preserves client details, hides server details, and delegates late errors", () => {
    const validationError = new ValidationError("bad", "INVALID");
    expect(validationError).toBeInstanceOf(AppError);
    expect(resolveStatus({ statusCode: 418 })).toBe(418);
    expect(buildErrorBody(validationError, 400, true)).toEqual({
      success: false, error: { message: "bad", code: "INVALID" },
    });
    expect(buildErrorBody(new Error("secret"), 500, true)).toEqual({
      success: false, error: { message: "Internal server error" },
    });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = makeRes();
    errorHandler(new ForbiddenError("no access"), {}, res, vi.fn());
    expect([res.statusCode, res.body]).toEqual([
      403,
      { success: false, error: { message: "no access" } },
    ]);

    const next = vi.fn();
    const lateError = new Error("late");
    errorHandler(lateError, {}, makeRes(true), next);
    expect(next).toHaveBeenCalledWith(lateError);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it("returns the standard 404 envelope for an unknown route", () => {
    const res = makeRes();
    notFound({}, res);
    expect([res.statusCode, res.body]).toEqual([404, {
      success: false, error: { message: "Route not found" },
    }]);
  });
});