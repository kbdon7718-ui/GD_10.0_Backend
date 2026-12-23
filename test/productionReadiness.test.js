import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

function request(app) {
  const build = (method, path) => {
    let body;
    let pending;
    const execute = () => {
      if (pending) return pending;
      pending = new Promise((resolve, reject) => {
        const server = app.listen(0, "127.0.0.1", async () => {
          try {
            const { port } = server.address();
            const response = await fetch(`http://127.0.0.1:${port}${path}`, {
              method,
              headers: body === undefined ? {} : { "Content-Type": "application/json" },
              body: body === undefined ? undefined : JSON.stringify(body),
            });
            resolve({ status: response.status, body: await response.json() });
          } catch (error) {
            reject(error);
          } finally {
            server.close();
          }
        });
        server.on("error", reject);
      });
      return pending;
    };
    return {
      send(payload) {
        if (method !== "GET" && method !== "HEAD") body = payload;
        return execute();
      },
      then(resolve, reject) { return execute().then(resolve, reject); },
    };
  };
  return { get: (path) => build("GET", path), post: (path) => build("POST", path) };
}

const { pool } = vi.hoisted(() => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [{ ok: 1 }], rowCount: 1 }) },
}));
vi.mock("../config/db.js", () => ({ pool }));
vi.mock("../controllers/offerController.js", () => ({
  handleOfferPost: (_req, res) => res.json({ success: true, data: { forwarded: false } }),
}));

import app, { RETAINED_ROUTE_MOUNTS } from "../app.js";

const routeProbes = [
  ["ai-command", "post", "/ai-command"],
  ["expenses", "post", "/api/expenses"],
  ["labour", "get", "/api/labour/all"],
  ["kabadiwala", "get", "/api/kabadiwala/list"],
  ["feriwala", "get", "/api/feriwala/list"],
  ["maalout", "get", "/api/maalout/list-sales"],
  ["maalin", "get", "/api/maalin/list"],
  ["dashboard", "get", "/api/dashboard/overview"],
  ["bank", "get", "/api/bank/accounts"],
  ["truck", "get", "/api/truck/all"],
  ["rokadi", "get", "/api/rokadi/accounts"],
  ["pickup", "get", "/api/pickup/nearby"],
  ["offer", "post", "/api/offer"],
  ["ai", "post", "/api/ai/generate"],
  ["rates", "get", "/api/rates/global"],
  ["admin", "get", "/api/admin/me"],
  ["vendor", "get", "/api/vendor/me"],
  ["partner", "post", "/api/partner/apply"],
];

function sourceFiles(root) {
  return readdirSync(root).flatMap((entry) => {
    const path = join(root, entry);
    return statSync(path).isDirectory() ? sourceFiles(path) : [path];
  });
}

describe("production readiness smoke", () => {
  it("serves /health with a database readiness query", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true, db: true });
    expect(pool.query).toHaveBeenCalledWith("SELECT 1");
  });

  it("registers every retained route/domain and does not fall through to 404", async () => {
    expect(RETAINED_ROUTE_MOUNTS.map(({ domain }) => domain)).toEqual(
      routeProbes.map(([domain]) => domain)
    );

    for (const [domain, method, path] of routeProbes) {
      const response = await request(app)[method](path).send({});
      expect(response.status, `${domain} ${method.toUpperCase()} ${path}`).not.toBe(404);
    }

    expect((await request(app).get("/__not-a-retained-route__")).status).toBe(404);
  });

  it("keeps service-role administration in backend code only", () => {
    const backendClient = readFileSync(
      new URL("../utils/supabaseClients.js", import.meta.url),
      "utf8"
    );
    expect(backendClient).toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(backendClient).toContain("getSupabaseAdminClient");

    const frontendRoot = fileURLToPath(new URL("../../frontend/src/", import.meta.url));
    const frontendSource = sourceFiles(frontendRoot).map((file) => readFileSync(file, "utf8"));
    expect(frontendSource.some((source) => /SUPABASE[_-]?SERVICE[_-]?ROLE/i.test(source))).toBe(false);
  });
});