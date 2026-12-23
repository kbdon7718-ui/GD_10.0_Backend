import { getSupabasePublicClient, getSupabaseAdminClient } from "../utils/supabaseClients.js";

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

export async function requireOwnerSupabase(req, res, next) {
  try {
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
    const effectiveRole = role === "godam" ? "owner" : role;

    // This is the business-operation guard. Managers have the same business
    // section access as owners, while admin and vendor accounts do not.
    if (effectiveRole !== "owner" && effectiveRole !== "manager") {
      return res.status(403).json({
        success: false,
        error: "Owner/Manager access required",
      });
    }

    req.authUser = user;
    req.authRole = effectiveRole;
    next();
  } catch (err) {
    console.error("❌ requireOwnerSupabase error:", err?.message || err);
    res.status(500).json({ success: false, error: "Auth check failed" });
  }
}
