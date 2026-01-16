import { getSupabasePublicClient, getSupabaseAdminClient } from "../utils/supabaseClients.js";
import { requireDevAdminBypass } from "./requireDevAdminBypass.js";

async function fetchRoleByUserId(userId) {
  const supabaseAdmin = getSupabaseAdminClient();

  // Support both common schemas: profiles.id == auth.users.id OR profiles.user_id == auth.users.id
  const byId = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  if (byId.error) throw byId.error;
  if (byId.data?.role) return byId.data.role;

  const byUserId = await supabaseAdmin
    .from("profiles")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();

  if (byUserId.error) throw byUserId.error;
  return byUserId.data?.role || null;
}

export async function requireAdminOrOwnerSupabase(req, res, next) {
  try {
    const devAdminHeader = String(req.headers["x-dev-admin"] || "").trim();
    if (devAdminHeader === "1" && !requireDevAdminBypass(req)) {
      // Make the failure mode explicit; otherwise the UI sees "Missing Bearer token"
      // even though it attempted the dev-bypass path.
      return res.status(401).json({ success: false, error: "Dev admin bypass is disabled on server" });
    }

    if (requireDevAdminBypass(req)) {
      req.authUser = { id: "dev-admin" };
      req.authRole = "admin";
      return next();
    }

    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;

    if (!token) {
      return res.status(401).json({ success: false, error: "Missing Bearer token" });
    }

    const supabasePublic = getSupabasePublicClient();
    const { data, error } = await supabasePublic.auth.getUser(token);

    if (error || !data?.user) {
      return res.status(401).json({ success: false, error: "Invalid or expired token" });
    }

    const user = data.user;
    const roleRaw = await fetchRoleByUserId(user.id);
    const role = String(roleRaw || "").toLowerCase();

    // Support schemas where owner is called 'godam'
    const effectiveRole = role === "godam" ? "owner" : role;

    if (effectiveRole !== "owner" && effectiveRole !== "admin") {
      return res.status(403).json({ success: false, error: "Admin/Owner access required" });
    }

    req.authUser = user;
    req.authRole = effectiveRole;
    next();
  } catch (err) {
    console.error("❌ requireAdminOrOwnerSupabase error:", err?.message || err);
    res.status(500).json({ success: false, error: "Auth check failed" });
  }
}
