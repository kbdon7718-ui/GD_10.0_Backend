import express from "express";
import cors from "cors";
import bodyParser from "body-parser";

import expenseRoutes from "./routes/expenses.js";
import labourRoutes from "./routes/labour.js";
import kabadiwalaRoutes from "./routes/kabadiwala.js";
import feriwalaRoutes from "./routes/feriwala.js";
import maalOutRoutes from "./routes/maalOut.js";
import maalInRoutes from "./routes/maalIn.js";
import truckRoutes from "./routes/truck.js";
import dashboardRoutes from "./routes/dashboard.js";
import bankRoutes from "./routes/bank.js";
import rokadiRoutes from "./routes/rokadi.js";
import authAdminRoutes from "./routes/authAdmin.js";
import vendorRoutes from "./routes/vendor.js";
import partnerRoutes from "./routes/partner.js";
import pickupRoutes, { startPickupSync } from "./routes/pickup.js";
import offerRoutes from "./routes/offer.js";
import aiRoutes from "./routes/ai.js";
import ratesRoutes from "./routes/rates.js";
import aiCommandRoutes from "./routes/aiCommand.js";

import { errorHandler, notFound } from "./middleware/errorHandler.js";
import {
  requirePickupRouteAccess,
  requireVendorRouteAccess,
} from "./middleware/routeAccess.js";
import { pool } from "./config/db.js";

const routeMounts = Object.freeze([
  { domain: "ai-command", path: "/", handlers: [aiCommandRoutes] },
  { domain: "expenses", path: "/api/expenses", handlers: [expenseRoutes] },
  { domain: "labour", path: "/api/labour", handlers: [labourRoutes] },
  { domain: "kabadiwala", path: "/api/kabadiwala", handlers: [kabadiwalaRoutes] },
  { domain: "feriwala", path: "/api/feriwala", handlers: [feriwalaRoutes] },
  { domain: "maalout", path: "/api/maalout", handlers: [maalOutRoutes] },
  { domain: "maalin", path: "/api/maalin", handlers: [maalInRoutes] },
  { domain: "dashboard", path: "/api/dashboard", handlers: [dashboardRoutes] },
  { domain: "bank", path: "/api/bank", handlers: [bankRoutes] },
  { domain: "truck", path: "/api/truck", handlers: [truckRoutes] },
  { domain: "rokadi", path: "/api/rokadi", handlers: [rokadiRoutes] },
  { domain: "pickup", path: "/api/pickup", handlers: [requirePickupRouteAccess, pickupRoutes] },
  { domain: "offer", path: "/api/offer", handlers: [offerRoutes] },
  { domain: "ai", path: "/api/ai", handlers: [aiRoutes] },
  { domain: "rates", path: "/api/rates", handlers: [ratesRoutes] },
  { domain: "admin", path: "/api/admin", handlers: [authAdminRoutes] },
  { domain: "vendor", path: "/api/vendor", handlers: [requireVendorRouteAccess, vendorRoutes] },
  // Public vendor sign-up; staff review routes check PARTNER_ADMIN_SECRET.
  { domain: "partner", path: "/api/partner", handlers: [partnerRoutes] },
]);

export const RETAINED_ROUTE_MOUNTS = Object.freeze(
  routeMounts.map(({ domain, path }) => Object.freeze({ domain, path }))
);

const corsOptions = {
  origin: true,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-dev-admin"],
};

export function createApp({ healthPool = pool } = {}) {
  const app = express();

  app.use(cors(corsOptions));
  app.options(/.*/, cors(corsOptions));
  app.use(
    bodyParser.json({
      limit: "15mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(bodyParser.urlencoded({ extended: true, limit: "15mb" }));

  app.get("/", (_req, res) => {
    res.json({ ok: true, service: "scrapco-backend" });
  });
  app.get("/health", async (_req, res, next) => {
    try {
      await healthPool.query("SELECT 1");
      res.json({ ok: true, db: true });
    } catch (error) {
      next(error);
    }
  });

  for (const { path, handlers } of routeMounts) {
    app.use(path, ...handlers);
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

export function startBackgroundServices({ logger = console } = {}) {
  try {
    return startPickupSync();
  } catch (error) {
    logger.error("Failed to start pickup sync", error);
    return undefined;
  }
}

const app = createApp();
export default app;