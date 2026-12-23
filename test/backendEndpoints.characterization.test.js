// Characterization baselines for preserved backend business outcomes.
// PostgreSQL and Supabase guards are mocked; no live credentials are used.
// _Requirements: 5.3_
import express from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Exercise real Express routing over an ephemeral loopback server without relying
// on optional HTTP-test packages removed by the streamlined install.
function request(app) {
  const build = (method, path) => {
    const headers = {};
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
              headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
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
    const chain = {
      set(name, value) { headers[name] = value; return chain; },
      send(payload) { body = payload; return execute(); },
      then(resolve, reject) { return execute().then(resolve, reject); },
    };
    return chain;
  };
  return { get: (path) => build("GET", path), post: (path) => build("POST", path) };
}

const { pool, client, ownerAuth, vendorAuth } = vi.hoisted(() => {
  const client = { query: vi.fn(), release: vi.fn() };
  return {
    client,
    pool: { connect: vi.fn(), query: vi.fn() },
    ownerAuth: vi.fn((req, _res, next) => {
      req.authUser = { id: "owner-user" };
      req.authRole = "owner";
      next();
    }),
    vendorAuth: vi.fn((req, _res, next) => {
      req.authUser = { id: "vendor-user" };
      req.vendorProfile = { role: "vendor", vendor_id: "vendor-1" };
      next();
    }),
  };
});

vi.mock("../config/db.js", () => ({ pool }));
vi.mock("../middleware/requireOwnerSupabase.js", () => ({
  requireOwnerSupabase: (...args) => ownerAuth(...args),
}));
vi.mock("../middleware/requireVendorSupabase.js", () => ({
  requireVendorSupabase: (...args) => vendorAuth(...args),
}));
vi.mock("../utils/pushNotifications.js", () => ({
  getVapidPublicKey: vi.fn(),
  sendPushToVendor: vi.fn(),
  upsertVendorPushSubscription: vi.fn(),
}));

import expenseRoutes from "../routes/expenses.js";
import feriwalaRoutes from "../routes/feriwala.js";
import vendorRoutes from "../routes/vendor.js";

const COMPANY_ID = "2f762c5e-5274-4a65-aa66-15a7642a1608";
const GODOWN_ID = "fbf61954-4d32-4cb4-92ea-d0fe3be01311";
const VENDOR_ID = "a4ab1138-c0d8-4d2a-a958-f810c6435976";
const normalizedSql = (sql) => String(sql).replace(/\s+/g, " ").trim();

function findClientCall(fragment) {
  return client.query.mock.calls.find(([sql]) => normalizedSql(sql).includes(fragment));
}

const app = express();
app.use(express.json());
app.use("/api/expenses", expenseRoutes);
app.use("/api/feriwala", feriwalaRoutes);
app.use("/api/vendor", vendorRoutes);

beforeEach(() => {
  vi.clearAllMocks();
  pool.connect.mockResolvedValue(client);
});

const cases = [
  {
    name: "expenses create preserves the expense, Feriwala, and cash-ledger outcome",
    path: "/api/expenses",
    body: {
      company_id: COMPANY_ID,
      godown_id: GODOWN_ID,
      vendor_id: VENDOR_ID,
      date: "2026-02-10",
      category: "Feriwala",
      description: "weekly payment",
      amount: 125,
      payment_mode: "cash",
      paid_to: "Ravi",
    },
    arrange() {
      client.query.mockImplementation(async (sql) => {
        const text = normalizedSql(sql);
        if (text.includes("SELECT id FROM rokadi_accounts")) {
          return { rowCount: 1, rows: [{ id: "cash-account" }] };
        }
        if (text.includes("INSERT INTO expenses")) {
          return { rowCount: 1, rows: [{ id: "expense-1" }] };
        }
        return { rowCount: 1, rows: [] };
      });
    },
    async send() {
      return request(app).post(this.path).set("Authorization", "Bearer mocked-owner").send(this.body);
    },
    assert(response) {
      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        success: true,
        data: { expense_id: "expense-1", message: "Expense recorded successfully" },
      });
      expect(ownerAuth).toHaveBeenCalledOnce();
      expect(findClientCall("INSERT INTO feriwala_withdrawals")[1]).toEqual([
        COMPANY_ID, GODOWN_ID, VENDOR_ID, 125, "2026-02-10", "weekly payment",
      ]);
      const ledgerParams = findClientCall("INSERT INTO rokadi_transactions")[1];
      expect(ledgerParams.slice(1, 6)).toEqual([
        "cash-account", COMPANY_ID, GODOWN_ID, 125, "expense:expense-1",
      ]);
      expect(JSON.parse(ledgerParams[6])).toEqual({
        source: "expense", expense_id: "expense-1", note: "Feriwala: Ravi",
      });
      expect(client.query.mock.calls.map(([sql]) => normalizedSql(sql))).toEqual(
        expect.arrayContaining(["BEGIN", "COMMIT"])
      );
    },
  },

  {
    name: "feriwala add preserves calculated totals and daily balance effects",
    path: "/api/feriwala/add",
    body: {
      company_id: COMPANY_ID,
      godown_id: GODOWN_ID,
      vendor_id: VENDOR_ID,
      account_id: "cash-account",
      scraps: [{ material: "Copper", weight: 4, rate: 12.5 }],
    },
    arrange() {
      client.query.mockImplementation(async (sql) => {
        const text = normalizedSql(sql);
        if (text.includes("SELECT name AS vendor_name FROM vendors")) {
          return { rowCount: 1, rows: [{ vendor_name: "Ravi" }] };
        }
        if (text.includes("AS prev_purchase")) return { rows: [{ prev_purchase: "0" }] };
        if (text.includes("AS prev_paid")) return { rows: [{ prev_paid: "0" }] };
        if (text.includes("AS today_purchase")) return { rows: [{ today_purchase: "50" }] };
        if (text.includes("AS today_paid")) return { rows: [{ today_paid: "0" }] };
        if (text.includes("FROM feriwala_daily_balances")) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [] };
      });
    },
    async send() {
      return request(app).post(this.path).set("Authorization", "Bearer mocked-owner").send(this.body);
    },
    assert(response) {
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        data: {
          feriwala_id: expect.any(String),
          totalAmount: 50,
          vendor: "Ravi",
          message: "Feriwala purchase added successfully",
        },
      });
      const feriwalaId = response.body.data.feriwala_id;
      const scrapParams = findClientCall("INSERT INTO feriwala_scraps")[1];
      expect(scrapParams.slice(1)).toEqual([
        feriwalaId, "Copper", 4, 12.5, 50,
      ]);
      expect(findClientCall("UPDATE feriwala_records")[1]).toEqual([
        50, feriwalaId,
      ]);
      expect(findClientCall("INSERT INTO feriwala_daily_balances")[1].slice(5)).toEqual([
        0, 50, 0, 50,
      ]);
      expect(client.query.mock.calls.map(([sql]) => normalizedSql(sql))).toEqual(
        expect.arrayContaining(["BEGIN", "COMMIT"])
      );
    },
  },

  {
    name: "vendor ledger read remains auth-scoped, chronological, and balance-bearing",
    path: `/api/vendor/ledger?company_id=${COMPANY_ID}&godown_id=${GODOWN_ID}`,
    arrange() {
      pool.query.mockImplementation(async (sql) => {
        const text = normalizedSql(sql);
        if (text.includes("FROM vendors WHERE id")) {
          return {
            rowCount: 1,
            rows: [{ vendor_id: "vendor-1", vendor_name: "Ravi", vendor_type: "feriwala" }],
          };
        }
        if (text.includes("FROM feriwala_records")) {
          return {
            rows: [{ date: "2026-02-02", type: "purchase", description: "Iron", amount: "100" }],
          };
        }
        if (text.includes("FROM feriwala_withdrawals")) {
          return {
            rows: [{ date: "2026-02-01", type: "payment", description: "Advance", amount: "40" }],
          };
        }
        throw new Error(`Unexpected query: ${text}`);
      });
    },
    async send() {
      return request(app).get(this.path).set("Authorization", "Bearer mocked-vendor");
    },
    assert(response) {
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        vendor: { vendor_id: "vendor-1", vendor_name: "Ravi", vendor_type: "feriwala" },
        ledger: [
          { date: "2026-02-01", type: "payment", description: "Advance", amount: "40", balance: 40 },
          { date: "2026-02-02", type: "purchase", description: "Iron", amount: "100", balance: -60 },
        ],
        outstanding: -60,
      });
      expect(vendorAuth).toHaveBeenCalledOnce();
      expect(vendorAuth.mock.calls[0][0].headers.authorization).toBe("Bearer mocked-vendor");
      expect(pool.query.mock.calls.every(([, params]) => params?.at(-1) === "vendor-1")).toBe(true);
    },
  },
];

describe("key backend endpoint characterization", () => {
  it.each(cases)("$name", async (testCase) => {
    testCase.arrange();
    const response = await testCase.send();
    testCase.assert(response);
  });
});