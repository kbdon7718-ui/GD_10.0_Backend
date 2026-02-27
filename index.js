// backend/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";

// ✅ Import route files
import expenseRoutes from "./routes/expenses.js";
import labourRoutes from "./routes/labour.js";
import kabadiwalaRoutes from "./routes/kabadiwala.js";
import feriwalaRoutes from "./routes/feriwala.js";
import maalOutRoutes from "./routes/maalOut.js";
import maalInRoutes from "./routes/maalIn.js";
import truckRoutes from "./routes/truck.js";
import dashboardRoutes from "./routes/dashboard.js";
//import bankRoutes from "./routes/bank.js";
import rokadiRoutes from "./routes/rokadi.js";
import authAdminRoutes from "./routes/authAdmin.js";
import vendorRoutes from "./routes/vendor.js";
import pickupRoutes, { startPickupSync } from "./routes/pickup.js";
import offerRoutes from "./routes/offer.js";
import aiRoutes from "./routes/ai.js";



import ratesRoutes from "./routes/rates.js";
// DB Connection
import { pool } from "./config/db.js";

dotenv.config();

const app = express();
const corsOptions = {
  origin: true,
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-dev-admin"],
};

app.use(cors(corsOptions));

// Express 5 (path-to-regexp v6) does not accept "*" as a path.
// Use a regex to match all paths for preflight requests.
app.options(/.*/, cors(corsOptions));
app.use(
  express.json({
    verify: (req, _res, buf) => {
      // Keep a copy of the raw request bytes for webhook/signature debugging.
      // (Do not mutate buf; Express will continue parsing as normal.)
      req.rawBody = buf;
    },
  })
);

// 🟢 Root Test (does not depend on DB)
app.get("/", (req, res) => {
  res.json({ ok: true, service: "scrapco-backend" });
});

// 🩺 Health check (includes DB status)
app.get("/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ ok: true, db: true });
  } catch (err) {
    console.error("❌ Database connection error:", err.message);
    res.status(500).json({ ok: false, db: false, error: err.message });
  }
});

// 🟢 Register Routes
app.use("/api/expenses", expenseRoutes);
app.use("/api/labour", labourRoutes);
app.use("/api/kabadiwala", kabadiwalaRoutes);
app.use("/api/feriwala", feriwalaRoutes);
app.use("/api/maalout", maalOutRoutes);
app.use("/api/maalin", maalInRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/truck", truckRoutes);
app.use("/api/rokadi", rokadiRoutes);
//app.use("/api/bank", bankRoutes);
app.use("/api/pickup", pickupRoutes);
app.use("/api/offer", offerRoutes);
app.use("/api/ai", aiRoutes);

// Start optional background sync from customer Supabase if configured in .env
try {
  startPickupSync();
} catch (e) {
  console.error('Failed to start pickup sync', e);
}

app.use("/api/rates", ratesRoutes);

// 🔐 Supabase Admin user management (owner-only)
app.use("/api/admin", authAdminRoutes);

// 🧾 Vendor portal (vendor-only)
app.use("/api/vendor", vendorRoutes);

// 🟠 404 Handler
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// 🔵 Start Server
// Default to 3000 for local development to match frontend VITE_API_URL
const PORT = process.env.PORT || 3000;
app.listen(PORT, "0.0.0.0", () =>
  console.log(`🚀 ScrapCo Backend running on port ${PORT}`)
);
