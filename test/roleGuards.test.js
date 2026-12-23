import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../utils/supabaseClients.js", () => ({
  getSupabasePublicClient: vi.fn(),
  getSupabaseAdminClient: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));

import { createClient } from "@supabase/supabase-js";
import {
  getSupabaseAdminClient,
  getSupabasePublicClient,
} from "../utils/supabaseClients.js";
import { requireOwnerSupabase } from "../middleware/requireOwnerSupabase.js";
import { requireVendorSupabase } from "../middleware/requireVendorSupabase.js";
import { requireAdminOrOwnerSupabase } from "../middleware/requireAdminOrOwnerSupabase.js";

const user = { id: "user-1", email: "user@example.com" };
const chainClient = (profile) => ({
  from: vi.fn(() => {
    const chain = {};
    chain.select = vi.fn(() => chain);
    chain.eq = vi.fn(() => chain);
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: profile, error: null });
    return chain;
  }),
});
const response = () => ({
  statusCode: 200,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const bearerRequest = () => ({ headers: { authorization: "Bearer token" } });

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NODE_ENV = "test";
  process.env.SUPABASE_URL = "https://example.supabase.co";
  process.env.SUPABASE_ANON_KEY = "anon-test-key";
  delete process.env.ENABLE_DEV_ADMIN_BYPASS;
  getSupabasePublicClient.mockReturnValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }) },
  });
});
describe("Supabase role guards", () => {
  it("allows Owner/Manager business access and sets auth fields before next", async () => {
    getSupabaseAdminClient.mockReturnValue(chainClient({ role: "manager" }));
    const req = bearerRequest();
    const next = vi.fn(() => {
      expect(req.authUser).toEqual(user);
      expect(req.authRole).toBe("manager");
    });

    await requireOwnerSupabase(req, response(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects an Admin account from Owner/Manager business routes", async () => {
    getSupabaseAdminClient.mockReturnValue(chainClient({ role: "admin" }));
    const res = response();
    const next = vi.fn();

    await requireOwnerSupabase(bearerRequest(), res, next);
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("sets vendor auth fields before vendor handlers", async () => {
    createClient.mockReturnValue(chainClient({
      role: "vendor",
      vendor_id: "vendor-1",
      email: user.email,
      phone: null,
    }));
    const req = bearerRequest();
    const next = vi.fn(() => {
      expect(req.authUser).toEqual(user);
      expect(req.authRole).toBe("vendor");
      expect(req.vendorProfile.vendor_id).toBe("vendor-1");
    });

    await requireVendorSupabase(req, response(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("sets admin auth fields before admin handlers", async () => {
    getSupabaseAdminClient.mockReturnValue(chainClient({ role: "admin" }));
    const req = bearerRequest();
    const next = vi.fn(() => {
      expect(req.authUser).toEqual(user);
      expect(req.authRole).toBe("admin");
    });

    await requireAdminOrOwnerSupabase(req, response(), next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("preserves the explicit development admin bypass", async () => {
    process.env.ENABLE_DEV_ADMIN_BYPASS = "true";
    const req = { headers: { "x-dev-admin": "1" } };
    const next = vi.fn(() => {
      expect(req.authUser).toEqual({ id: "dev-admin" });
      expect(req.authRole).toBe("admin");
    });

    await requireAdminOrOwnerSupabase(req, response(), next);
    expect(next).toHaveBeenCalledOnce();
    expect(getSupabasePublicClient).not.toHaveBeenCalled();
  });

  it("always disables the development bypass in production", async () => {
    process.env.NODE_ENV = "production";
    process.env.ENABLE_DEV_ADMIN_BYPASS = "true";
    const res = response();
    const next = vi.fn();

    await requireAdminOrOwnerSupabase(
      { headers: { "x-dev-admin": "1" } },
      res,
      next
    );

    expect(res.statusCode).toBe(401);
    expect(res.body.error).toMatch(/bypass is disabled/i);
    expect(next).not.toHaveBeenCalled();
    expect(getSupabasePublicClient).not.toHaveBeenCalled();
  });
});
