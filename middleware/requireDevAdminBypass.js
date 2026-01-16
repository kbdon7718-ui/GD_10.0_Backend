export function requireDevAdminBypass(req) {
  const enabled = String(process.env.ENABLE_DEV_ADMIN_BYPASS || "").toLowerCase();
  if (enabled !== "true") return false;

  const header = String(req.headers["x-dev-admin"] || "").trim();
  if (header !== "1") return false;

  return true;
}
