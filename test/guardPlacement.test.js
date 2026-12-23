import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RETAINED_ROUTE_MOUNTS } from "../app.js";

const businessRoutes = [
  "ai.js", "bank.js", "dashboard.js", "expenses.js", "feriwala.js",
  "kabadiwala.js", "labour.js", "maalIn.js", "maalOut.js", "rates.js",
  "rokadi.js", "truck.js",
];
const readRoute = (file) => readFileSync(new URL(`../routes/${file}`, import.meta.url), "utf8");

describe("protected route guard placement", () => {
  it("places the Owner/Manager guard before every core business handler", () => {
    for (const file of businessRoutes) {
      const source = readRoute(file);
      const firstHandler = source.search(/router\.(get|post|put|patch|delete)\(/);
      const globalGuard = source.indexOf("router.use(requireOwnerSupabase)");
      if (globalGuard >= 0) {
        expect(globalGuard, file).toBeLessThan(firstHandler);
      } else {
        const handlers = source.match(/router\.(?:get|post|put|patch|delete)\(/g) || [];
        const guarded = source.match(
          /router\.(?:get|post|put|patch|delete)\([^\n]*requireOwnerSupabase/g
        ) || [];
        expect(guarded, file).toHaveLength(handlers.length);
      }
    }
  });

  it("guards the standalone AI command and every admin handler", () => {
    const source = readRoute("aiCommand.js");
    expect(source).toContain('router.post("/ai-command"');
    expect(source).toContain("requireOwnerSupabase");
    expect(source).toContain("validate(aiCommandSchema)");
    expect(source).toContain("postAiCommand");
    const admin = readRoute("authAdmin.js");
    const handlers = admin.match(/router\.(get|post|put|patch|delete)\(/g) || [];
    const guardedHandlers = admin.match(
      /router\.(?:get|post|put|patch|delete)\([^,\n]+,\s*requireAdminOrOwnerSupabase,/g
    ) || [];
    expect(handlers).toHaveLength(7);
    expect(guardedHandlers).toHaveLength(handlers.length);
  });

  it("mounts every audited router with explicit public/protected policy", () => {
    expect(RETAINED_ROUTE_MOUNTS).toEqual([
      { domain: "ai-command", path: "/" },
      { domain: "expenses", path: "/api/expenses" },
      { domain: "labour", path: "/api/labour" },
      { domain: "kabadiwala", path: "/api/kabadiwala" },
      { domain: "feriwala", path: "/api/feriwala" },
      { domain: "maalout", path: "/api/maalout" },
      { domain: "maalin", path: "/api/maalin" },
      { domain: "dashboard", path: "/api/dashboard" },
      { domain: "bank", path: "/api/bank" },
      { domain: "truck", path: "/api/truck" },
      { domain: "rokadi", path: "/api/rokadi" },
      { domain: "pickup", path: "/api/pickup" },
      { domain: "offer", path: "/api/offer" },
      { domain: "ai", path: "/api/ai" },
      { domain: "rates", path: "/api/rates" },
      { domain: "admin", path: "/api/admin" },
      { domain: "vendor", path: "/api/vendor" },
      { domain: "partner", path: "/api/partner" },
    ]);
  });
});
