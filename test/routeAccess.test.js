import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../middleware/requireVendorSupabase.js", () => ({
  requireVendorSupabase: vi.fn((_req, _res, next) => next()),
}));

import { requireVendorSupabase } from "../middleware/requireVendorSupabase.js";
import {
  requirePickupRouteAccess,
  requireVendorRouteAccess,
} from "../middleware/routeAccess.js";

const run = (guard, method, path) => {
  const next = vi.fn();
  guard({ method, path }, {}, next);
  return next;
};

describe("route access placement", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps only intentional callbacks/config public and guards every vendor operation", () => {
    for (const [method, path] of [
      ["POST", "/offer"],
      ["GET", "/push/public-key"],
    ]) expect(run(requireVendorRouteAccess, method, path)).toHaveBeenCalledOnce();
    expect(requireVendorSupabase).not.toHaveBeenCalled();

    const protectedRoutes = [
      ["GET", "/events"], ["GET", "/pending-offers"],
      ["POST", "/push/subscribe"], ["POST", "/live-location"],
      ["POST", "/accept"], ["POST", "/reject"],
      ["POST", "/on-the-way"], ["POST", "/pickup-done"],
      ["POST", "/complete"], ["POST", "/availability"],
    ];
    for (const [method, path] of protectedRoutes) {
      run(requireVendorRouteAccess, method, path);
    }
    expect(requireVendorSupabase).toHaveBeenCalledTimes(protectedRoutes.length);
  });

  it("keeps pickup receive public and guards every pickup vendor operation", () => {
    expect(run(requirePickupRouteAccess, "POST", "/receive")).toHaveBeenCalledOnce();
    expect(requireVendorSupabase).not.toHaveBeenCalled();

    const protectedRoutes = [
      ["POST", "/vendor-location"],
      ["GET", "/nearby"],
      ["POST", "/accept"],
    ];
    for (const [method, path] of protectedRoutes) {
      run(requirePickupRouteAccess, method, path);
    }
    expect(requireVendorSupabase).toHaveBeenCalledTimes(protectedRoutes.length);
  });

  it("does not stack a mount guard on directly guarded vendor routes", () => {
    for (const path of ["/me", "/ledger", "/rates"]) {
      expect(run(requireVendorRouteAccess, "GET", path)).toHaveBeenCalledOnce();
    }
    expect(requireVendorSupabase).not.toHaveBeenCalled();
  });
});
