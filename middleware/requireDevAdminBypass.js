export function requireDevAdminBypass(req) {
  // Never permit header-based identity impersonation in production, even if an
  // environment variable is accidentally carried over from development.
  if (String(process.env.NODE_ENV || "").toLowerCase() === "production") return false;

  const enabled = String(process.env.ENABLE_DEV_ADMIN_BYPASS || "").toLowerCase();
  if (enabled !== "true") return false;

  const header = String(req.headers["x-dev-admin"] || "").trim();
  if (header !== "1") return false;

  return true;
}
