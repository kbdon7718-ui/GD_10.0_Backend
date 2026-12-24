import { requireVendorSupabase } from "./requireVendorSupabase.js";

// Public integration endpoints are an explicit allow-list. Everything else under
// /api/vendor or /api/pickup must establish req.authUser/req.authRole first.
const PUBLIC_VENDOR_ROUTES = new Set([
  "GET /push/public-key",
  "POST /offer",
  // Called by the customer system; checks VENDOR_API_TOKEN itself when configured.
  "POST /offer/withdraw",
  "POST /notify",
]);

// These routes already attach requireVendorSupabase in routes/vendor.js. Keeping
// them here prevents a second guard while the mount-level policy protects every
// other vendor operation.
const DIRECTLY_GUARDED_VENDOR_ROUTES = new Set([
  "GET /me",
  "GET /ledger",
  "GET /rates",
]);

function routeKey(req) {
  return `${String(req.method || "").toUpperCase()} ${req.path}`;
}

export function requireVendorRouteAccess(req, res, next) {
  const key = routeKey(req);
  if (PUBLIC_VENDOR_ROUTES.has(key) || DIRECTLY_GUARDED_VENDOR_ROUTES.has(key)) {
    return next();
  }
  return requireVendorSupabase(req, res, next);
}

export function requirePickupRouteAccess(req, res, next) {
  // Customer-system webhook; all other pickup endpoints are vendor operations.
  if (routeKey(req) === "POST /receive") return next();
  return requireVendorSupabase(req, res, next);
}
